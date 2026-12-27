import { Connection, DidChangeConfigurationNotification, InitializeParams, InitializeResult, RequestType, TextDocuments, TextDocumentSyncKind } from 'vscode-languageserver';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';
import { registerCodeActions } from './features/code-actions';
import { registerCompletion } from './features/completion';
import { registerCursorInfo } from './features/cursor-info';
import { enableSemanticTokens, registerSemanticTokens } from './features/semantic-tokens';
import { loadFolder, registerWorkspaceFiles, registerWorkspaceFolderChanges } from './features/workspace-files';
import { IsDebugMode } from './intelliskript-constants';
import { defaultSettings, IntelliSkriptSettings } from './settings';
import { SkriptFolder } from './skript/folder-container/skript-folder';
import { SkriptWorkSpace } from './skript/folder-container/skript-workspace';
import { Sleep } from './thread';

/**wait this many milliseconds for more changes before validating, so we don't validate text which is outdated already */
const validationDelay = 15;

/**returns where the files are located which define the syntax of skript and its addons */
const getStartDataRequest = new RequestType<object, { addonPath: string }, void>('custom/getStartData');

export class Server {
	/**all opened documents */
	documents = new TextDocuments(TextDocument);
	currentWorkSpace = new SkriptWorkSpace();
	/**wether the client is able to request all highlighting again */
	canRefreshTokens = false;
	/**matches the codes of the errors which the user doesn't want to see */
	private errorFilter: Promise<RegExp | undefined> = Promise.resolve(undefined);
	private hasConfigurationCapability = false;
	private hasWorkspaceFolderCapability = false;
	/**unlocks the workspace when it finished loading */
	private unlockWorkSpace?: () => void;

	constructor(public connection: Connection) {
		connection.onInitialize(params => this.initialize(params));
		connection.onInitialized(() => this.loadWorkSpace());

		connection.onDidChangeConfiguration(async () => {
			if (!this.hasConfigurationCapability) {
				return;
			}
			this.errorFilter = this.getErrorFilter();
			//the settings only decide which errors are visible, so nothing has to be validated again
			await this.currentWorkSpace.mutex.runExclusive(async () => {
				for (const document of this.documents.all()) {
					await this.sendDiagnostics(document);
				}
			});
		});

		//validate a file when switching to it. the files which depend on a changed file only get updated when you switch to them.
		connection.onNotification('custom/onDidChangeActiveTextEditor', async ({ uri }: { uri: string }) => {
			const document = this.documents.get(uri);
			if (document) {
				await this.validateTextDocument(document, false);
			}
		});
		//this event is also sent when a document gets opened
		this.documents.onDidChangeContent(({ document }) => this.validateTextDocument(document));

		connection.onDocumentFormatting(({ textDocument }) => this.currentWorkSpace.mutex.runExclusive(() =>
			this.currentWorkSpace.getSkriptFileByUri(URI.parse(textDocument.uri))?.format() ?? []));

		registerWorkspaceFiles(this);
		registerSemanticTokens(this);
		registerCodeActions(this);
		registerCompletion(this);
		registerCursorInfo(this);

		this.documents.listen(connection);
		connection.listen();
	}

	private async initialize({ capabilities, workspaceFolders }: InitializeParams): Promise<InitializeResult> {
		//lock the workspace until it's loaded, so other functions can't do anything with it
		this.unlockWorkSpace = await this.currentWorkSpace.mutex.lock();
		if (IsDebugMode) {//give the debugger time to start
			await Sleep(5000);
		}

		for (const { uri } of workspaceFolders ?? []) {
			this.currentWorkSpace.children.push(new SkriptFolder(this.currentWorkSpace, URI.parse(uri)));
		}

		this.hasConfigurationCapability = capabilities.workspace?.configuration === true;
		this.hasWorkspaceFolderCapability = capabilities.workspace?.workspaceFolders === true;
		this.canRefreshTokens = capabilities.workspace?.semanticTokens?.refreshSupport === true;

		return {
			capabilities: {
				textDocumentSync: TextDocumentSyncKind.Incremental,
				completionProvider: {},
				definitionProvider: true,
				codeActionProvider: true,
				hoverProvider: true,
				documentFormattingProvider: true,
				workspace: this.hasWorkspaceFolderCapability ? { workspaceFolders: { supported: true } } : undefined
			}
		};
	}

	/**the client is ready now, so we can send requests to it */
	private async loadWorkSpace(): Promise<void> {
		try {
			if (this.hasConfigurationCapability) {
				this.errorFilter = this.getErrorFilter();
				//only our own settings. vs code would notify us about every other setting too
				void this.connection.client.register(DidChangeConfigurationNotification.type, { section: 'IntelliSkript' });
			}
			if (this.hasWorkspaceFolderCapability) {
				registerWorkspaceFolderChanges(this);
			}
			enableSemanticTokens(this);

			const { addonPath } = await this.connection.sendRequest(getStartDataRequest, {});
			this.currentWorkSpace.addonFolder.uri = URI.parse(addonPath);
			for (const folder of this.currentWorkSpace.children) {
				await loadFolder(this, folder.uri.toString());
			}
		}
		finally {
			//always unlock, otherwise nothing would ever get highlighted
			this.unlockWorkSpace?.();
		}
	}

	/**
	 * validates an opened document and sends its errors to the client
	 * @param couldBeChanged wether the text could be different from the last time
	 */
	async validateTextDocument(document: TextDocument, couldBeChanged = true): Promise<void> {
		//the document gets updated in place, so remember which version we're validating
		const { version } = document;
		const isValidated = await this.currentWorkSpace.mutex.runExclusive(async () => {
			if (couldBeChanged) {
				//when typing fast, only validate the newest version. every newer version has its own validation queued.
				if (document.version != version) {
					return false;
				}
				await Sleep(validationDelay);
				if (document.version != version) {
					return false;
				}
			}
			//closed while waiting
			if (this.documents.get(document.uri) !== document) {
				return false;
			}
			try {
				this.currentWorkSpace.validateTextDocument(document, couldBeChanged);
				return true;
			}
			catch (error) {
				this.logError(`could not validate ${document.uri}`, error);
				return false;
			}
		});
		if (isValidated) {
			await this.sendDiagnostics(document);
		}
	}

	/**sends the errors of a validated file to the client, except for the errors the user doesn't want to see */
	private async sendDiagnostics({ uri }: TextDocument): Promise<void> {
		const file = this.currentWorkSpace.getSkriptFileByUri(URI.parse(uri));
		if (!file) {
			return;
		}
		const { diagnostics } = file.parseResult;
		const filter = await this.errorFilter;
		void this.connection.sendDiagnostics({
			uri,
			diagnostics: filter ? diagnostics.filter(({ code }) => !filter.test(String(code))) : diagnostics
		});
	}

	private async getErrorFilter(): Promise<RegExp | undefined> {
		const settings: IntelliSkriptSettings = await this.connection.workspace.getConfiguration('IntelliSkript') ?? defaultSettings;
		if (!settings.ErrorExempts) {
			return undefined;
		}
		try {
			return new RegExp(settings.ErrorExempts);
		}
		catch {
			this.connection.window.showErrorMessage(`the setting IntelliSkript.ErrorExempts isn't a valid regular expression: ${settings.ErrorExempts}`);
			return undefined;
		}
	}

	logError(description: string, error: unknown): void {
		this.connection.console.error(`${description}: ${error instanceof Error ? error.stack : String(error)}`);
	}
}

export function startServer(connection: Connection): Server {
	return new Server(connection);
}
