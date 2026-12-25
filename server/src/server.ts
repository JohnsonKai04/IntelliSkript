import { ChangeAnnotation, CodeAction, CodeActionKind, CompletionItem, CompletionItemKind, CompletionParams, Connection, DefinitionLink, Diagnostic, DidChangeConfigurationNotification, DocumentFormattingParams, DocumentSelector, Hover, InitializeParams, InitializeResult, InsertTextFormat, LSPErrorCodes, MarkupContent, MarkupKind, Position, Range, RequestType, ResponseError, SemanticTokensClientCapabilities, SemanticTokensLegend, SemanticTokensRegistrationOptions, SemanticTokensRegistrationType, SignatureHelp, SymbolInformation, SymbolKind, TextDocumentPositionParams, TextDocuments, TextDocumentSyncKind, WorkspaceChange } from 'vscode-languageserver';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';
import { IsDebugMode } from './intelliskript-constants';
import { MatchProgress } from './pattern/match/match-progress';
import { PatternTreeNode } from './pattern/pattern-tree-node/pattern-tree-node';
import { removeDuplicates } from './pattern/remove-duplicates';
import { SkriptPatternCall } from './pattern/skript-pattern';
import { SkriptFolder } from './skript/folder-container/skript-folder';
import { SkriptWorkSpace } from './skript/folder-container/skript-workspace';
import { SkriptFile } from './skript/section/skript-file';
import { IndentData } from './skript/validation/indent-data';
import { SkriptContext } from './skript/validation/skript-context';
import { WordInfo } from './skript/validation/word-info';
import { Deferred, Sleep } from './thread';
import { TokenModifiers } from './token-modifiers';
import { TokenTypes } from './token-types';

/**wait this many milliseconds for more changes before validating, so we don't validate text which is outdated already */
const validationDelay = 15;

export class Server {
	initialized = new Deferred<void>();
	globalSettings: Thenable<IntelliSkriptSettings> = this.getGlobalSettings();
	connection: Connection;
	// Cache the settings of all open documents
	documentSettings: Map<string, Thenable<IntelliSkriptSettings>> = new Map();
	//workspaces
	currentWorkSpace = new SkriptWorkSpace();
	constructor(connection: Connection) {
		this.connection = connection;
		// Create a simple text document manager.
		const documents: TextDocuments<TextDocument> = new TextDocuments(TextDocument);

		//this function will unlock the workspace when it finished loading
		let unlockWorkSpace: () => void;

		let hasConfigurationCapability = false;
		let hasWorkspaceFolderCapability = true;
		//let hasDiagnosticRelatedInformationCapability = false;

		//function resolveUri(uri: string) : string
		//{
		//	return uri.substring('file:///'.length).replace('%3A', ':');
		//}

		let semanticTokensLegend: SemanticTokensLegend | undefined;
		function computeLegend(capability: SemanticTokensClientCapabilities): SemanticTokensLegend {

			const clientTokenTypes = new Set<string>(capability.tokenTypes);
			//const _clientTokenModifiers = new Set<string>(capability.tokenModifiers);

			const tokenTypes: string[] = [];
			//compute a token legend.
			//the client provides a list of token type strings it can understand. for example:
			//"string", "comment", "function". we need to 'translate' our tokens to these tokens.
			for (let i = 0; i < TokenTypes.length; i++) {
				const str = TokenTypes[i];
				if (clientTokenTypes.has(str)) {
					tokenTypes.push(str);
				} else {
					//for now, still add the token as-is
					tokenTypes.push(str);
				}
			}

			const tokenModifiers: string[] = [];
			for (let i = 0; i < TokenModifiers.length; i++) {
				tokenModifiers.push(TokenModifiers[i]);
				//const str = tokenModifiers[i];
				//if (clientTokenModifiers.has(str)) {
				//	tokenModifiers.push(str);
				//}
			}

			return { tokenTypes, tokenModifiers };
		}

		//const ReadFileRequest = new RequestType<{ uri: string }, string, void>('custom/readFile');
		//const ListFilesRequest = new RequestType<{ folderUri: string }, string[], void>('custom/listFiles');
		const getDocumentsRequest = new RequestType<{ folderUri: string }, { uri: string, content: string }[], void>('custom/getDocuments');
		const getStartDataRequest = new RequestType<{}, { addonPath: string }, void>('custom/getStartData');

		async function processWorkspaceFolder(folder: SkriptFolder) {
			const folderUri = folder.uri.toString();
			const documents = await connection.sendRequest(getDocumentsRequest, { folderUri: folderUri });
			console.log('received files for ' + folderUri + ': ' + documents)

			//the client will send us a list of files. we will create the folders for them ourselves.
			for (const { uri, content } of documents) {
				console.log('reading file from' + uri)

				//currentWorkSpace.validateTextDocument()
				//create folders until we're at the files level
				const parentFolder = folder.createFoldersForUri(URI.parse(uri));
				const document = TextDocument.create(uri, "skript", 0, content)
				parentFolder.addFile(new SkriptFile(parentFolder, document));
			}
		}

		connection.onInitialize(async (params: InitializeParams) => {
			//lock the workspace, so other functions can't do anything with it
			unlockWorkSpace = await this.currentWorkSpace.mutex.lock();

			//works for the client only
			//const myExtDir = vscode.extensions.getExtension ("JohnHeikens.IntelliSkript").extensionPath;
			if (IsDebugMode) {
				await Sleep(5000);//give the debugger time to start
			}

			//currentWorkSpaces.push(new SkriptWorkSpace());
			if (params.workspaceFolders != null) {
				console.log(params.workspaceFolders);
				for (const folder of params.workspaceFolders) {
					this.currentWorkSpace.children.push(new SkriptFolder(this.currentWorkSpace, URI.parse(folder.uri)));
					//const f = new SkriptFolder(currentWorkSpace, folder.uri);
					//currentWorkSpace.children.push(f);
					//currentWorkSpace.addFolder(f);
				}
			}

			const capabilities = params.capabilities;

			// Does the client support the `workspace/configuration` request?
			// If not, we fall back using global settings.
			hasConfigurationCapability = !!(
				capabilities.workspace && !!capabilities.workspace.configuration
			);
			hasWorkspaceFolderCapability = !!(
				capabilities.workspace && !!capabilities.workspace.workspaceFolders
			);
			//hasDiagnosticRelatedInformationCapability = !!(
			//	capabilities.textDocument &&
			//	capabilities.textDocument.publishDiagnostics &&
			//	capabilities.textDocument.publishDiagnostics.relatedInformation
			//);


			semanticTokensLegend = computeLegend(params.capabilities.textDocument!.semanticTokens!);
			//return result;
			return new Promise((resolve) => {
				const result: InitializeResult = {
					capabilities: {
						textDocumentSync: TextDocumentSyncKind.Incremental,

						// Tell the client that this server supports code completion.
						completionProvider: {
							//the charachter to type to request a completion
							//triggerCharacters: [' '],
							//the charachter to type to complete the completion
							//allCommitCharacters: [';'],
							//we will provide additional information for each completion
							resolveProvider: true,
						},
						//we will show where symbols are defined
						definitionProvider: true,
						codeActionProvider: true,
						//textDocumentSync: TextDocumentSyncKind.Full,
						hoverProvider: true,
						signatureHelpProvider: {
							triggerCharacters: ['(', ',']
						},
						//referencesProvider: { workDoneProgress: true },
						//documentHighlightProvider: true,
						//documentSymbolProvider: true,
						//workspaceSymbolProvider: true,
						//codeActionProvider: {
						//	codeActionKinds: [CodeActionKind.Refactor],//, CodeActionKind.Source, CodeActionKind.SourceOrganizeImports],
						//	resolveProvider: true
						//},
						//codeLensProvider: {
						//	resolveProvider: true
						//},
						documentFormattingProvider: true,
						//documentRangeFormattingProvider: true,
						//documentOnTypeFormattingProvider: {
						//	firstTriggerCharacter: ';',
						//	moreTriggerCharacter: ['{', '\n']
						//},
						//renameProvider: true,
						//workspace: {
						//	workspaceFolders: {
						//		supported: true,
						//		changeNotifications: true
						//	}
						//},
						//implementationProvider: {
						//	id: 'AStaticImplementationID',
						//	documentSelector: ['bat']
						//},
						//typeDefinitionProvider: true,
						//declarationProvider: { workDoneProgress: true },
						//executeCommandProvider: {
						//	commands: ['testbed.helloWorld']
						//},
						//callHierarchyProvider: true,
						//selectionRangeProvider: { workDoneProgress: true },
						//diagnosticProvider: {
						//	identifier: 'testbed',
						//	interFileDependencies: true,
						//	workspaceDiagnostics: false
						//},
						//notebookDocumentSync: {
						//	notebookSelector: [{
						//		cells: [{ language: 'bat'}]
						//	}]
						//}
					}
				};
				if (hasWorkspaceFolderCapability) {
					result.capabilities.workspace = {
						workspaceFolders: {
							supported: true
						}
					};
				}
				resolve(result);
			});
		});

		connection.onInitialized(async () => {
			//the client is ready now.
			this.initialized.resolve();

			if (hasConfigurationCapability) {
				// Register for all configuration changes.
				connection.client.register(DidChangeConfigurationNotification.type, undefined);
			}
			if (hasWorkspaceFolderCapability) {
				connection.workspace.onDidChangeWorkspaceFolders(_event => {
					connection.console.log('Workspace folder change event received.');
				});
			}

			//compatibility with all main vscode plugins
			const sel: DocumentSelector = [
				{ pattern: '**/*.sk' }
				//{ language: 'skript' },
				//{ language: 'Sk-VSC' },
				//{ language: 'sk' },
				//{ language: 'skriptlang' }
			];


			if (semanticTokensLegend) {
				const registrationOptions: SemanticTokensRegistrationOptions = {
					documentSelector: sel,
					legend: semanticTokensLegend,
					range: false,
					full: {
						delta: true
					}
				};
				void connection.client.register(SemanticTokensRegistrationType.type, registrationOptions);
			}

			try {
				//add addon folder URI to addon folder
				const startData = await connection.sendRequest(getStartDataRequest, {});
				this.currentWorkSpace.addonFolder.uri = URI.parse(startData.addonPath);
				console.log('reading folders: ' + this.currentWorkSpace.children);

				//loop over folders and read them
				for (const f of this.currentWorkSpace.children) {
					console.log('reading folder: ' + f.uri.toString());
					await processWorkspaceFolder(f);
				}
			}
			finally {
				//always unlock, otherwise nothing would ever get highlighted
				unlockWorkSpace();
			}
		});

		connection.onDocumentFormatting(async (params: DocumentFormattingParams) => {
			const { textDocument } = params;
			//wait until the last changes are processed
			const unlock = await this.currentWorkSpace.mutex.lock();
			unlock();
			const file = this.currentWorkSpace.getSkriptFileByUri(URI.parse(textDocument.uri));
			if (file)
				return file.format();

			return [];
		});

		connection.onDidChangeConfiguration(async () => {
			if (hasConfigurationCapability) {
				// Reset all cached document settings
				this.documentSettings.clear();
				this.globalSettings = this.getGlobalSettings();
				//invalidate everything
				currentServer.currentWorkSpace.children.forEach((child) => child.invalidate());
			} else {
			}

			// Revalidate all open text documents

			//for(document)
			//documents.all().forEach(validateTextDocument, true);
			//if (change.settings != null) {
			//	if (hasConfigurationCapability) {
			//		// Reset all cached document settings
			//		documentSettings.clear();
			//	}// else {
			//	//}
			//	globalSettings = <IntelliSkriptSettings>(
			//		(change.settings.intelliSkript || defaultSettings)
			//	);
			//
			//	// Revalidate all open text documents
			//	documents.all().forEach(validateTextDocument);
			//}
		});

		// Only keep settings for open documents
		documents.onDidClose(async (e) => {
			this.documentSettings.delete(e.document.uri);
			//todo: handle closing of files properly
			const looseFileIndex = this.currentWorkSpace.looseFiles.findIndex(file => file.document.uri == e.document.uri);
			if (looseFileIndex != -1) {
				this.currentWorkSpace.looseFiles[looseFileIndex].invalidate();
				this.currentWorkSpace.looseFiles.splice(looseFileIndex, 1);
			}
		});
		// Handle custom notification for active text editor change
		connection.onNotification('custom/onDidChangeActiveTextEditor', async (params) => {
			//validate this file when switching to it
			//this boosts performance; this way, when you are editing a file, for each word you write, we can update the file.
			//their dependencies will only be updated when you switch to them.
			const document = documents.get(params.uri);
			if (document) {
				validateTextDocument(document, false);
			}
		});

		// The content of a text document has changed. This event is emitted
		// when the text document first opened or when its content has changed.
		documents.onDidChangeContent(async (change) => {
			validateTextDocument(change.document);
		});

		const validateTextDocument = async (textDocument: TextDocument, couldBeChanged: boolean = true): Promise<void> => {
			//retrieve settings while validating
			const settingsRequest = this.globalSettings;// this.getDocumentSettings(textDocument.uri);
			//the document gets updated in place, so remember which version we're validating
			const version = textDocument.version;
			const unlock = await this.currentWorkSpace.mutex.lock();
			let validatedDocument: SkriptFile | undefined;
			try {
				if (couldBeChanged) {
					//when typing fast, only validate the newest version. every newer version has its own validation queued.
					if (textDocument.version != version) return;
					await Sleep(validationDelay);
					if (textDocument.version != version) return;
				}
				await this.currentWorkSpace.validateTextDocument(textDocument, couldBeChanged);
				validatedDocument = this.currentWorkSpace.getSkriptFileByUri(URI.parse(textDocument.uri));
			}
			catch (error) {
				connection.console.error(`could not validate ${textDocument.uri}: ${error instanceof Error ? error.stack : String(error)}`);
			}
			finally {
				unlock();
			}
			if (validatedDocument) {
				const diagnostics: Diagnostic[] = validatedDocument.parseResult.diagnostics;

				//filter diagnostics based on the filter

				// Send the computed diagnostics to VSCode.
				const settings = await settingsRequest;
				let filteredDiagnostics: Diagnostic[] = [];
				let excemptRegex: RegExp | undefined;
				if (settings.ErrorExempts == "") {
					filteredDiagnostics = diagnostics;
				} else {
					try {
						excemptRegex = new RegExp(settings.ErrorExempts);

					}
					catch {
						connection.window.showErrorMessage('this regex is invalid');
					}
					for (const diagnostic of diagnostics) {
						if (!excemptRegex?.test(diagnostic.code as string)) {
							filteredDiagnostics.push(diagnostic);
						}
					}
				}


				connection.sendDiagnostics({ uri: textDocument.uri, diagnostics: filteredDiagnostics });
			}
		}





		connection.onHover(async (params: TextDocumentPositionParams): Promise<Hover | undefined> => {
			//wait until the last changes are processed
			const unlock = await this.currentWorkSpace.mutex.lock();
			unlock();
			const info = this.getWordInfo(params);
			let hoverContent: MarkupContent | undefined;
			if (info.variable) {
				const parameterStr = info.variable.isParameter ? '(parameter) ' : '';
				hoverContent = {
					kind: MarkupKind.Markdown,
					value: `${parameterStr}{**${info.variable.namePattern}**}\n\na variable named \`${info.variable.namePattern}\``
				};
			}
			else if (info.pattern) {
				function convert(toConvert: string): string {
					return toConvert.replace(/(\[|\]|\*)/g, '\\$1');
				}
				hoverContent = {
					kind: MarkupKind.Markdown,
					value: `**${convert(info.pattern.skriptPatternString)}**`
				};
				if (info.pattern.returnType.possibleTypes.length) {
					hoverContent.value += '\n\nreturns: ' + convert(info.pattern.returnType.possibleTypes[0].skriptPatternString);
				}
			}
			if (hoverContent) {
				return {
					contents: hoverContent
				};
			}
			return undefined;
		});

		//examples:
		//https://github.com/microsoft/vscode-languageserver-node/blob/main/testbed/server/src/server.ts

		connection.onDefinition(async (params): Promise<DefinitionLink[]> => {
			//wait until the workspace is loaded and the last changes are processed
			const unlock = await this.currentWorkSpace.mutex.lock();
			unlock();
			const f = this.currentWorkSpace.getSkriptFileByUri(URI.parse(params.textDocument.uri));
			if (f) {
				const functionCall = this.getFunctionNameAt(f, params.position);
				if (functionCall) {
					const definitions = this.currentWorkSpace.getFunctionDefinitions(functionCall.name, f);
					if (definitions.length) {
						return definitions.map(definition => ({
							targetUri: definition.uri,
							targetRange: definition.lineRange,
							targetSelectionRange: definition.nameRange,
							originSelectionRange: functionCall.range
						}));
					}
				}
				const info = this.getWordInfo(params);
				if (info.variable) {

					//return all reference locations
					const targetLineIndex = info.variable.firstReferenceLocation.range.start.line;
					const targetLine = f.document.getText().split('\n')[targetLineIndex];


					const targetLineRange = {
						start: { line: targetLineIndex, character: IndentData.getIndentationEndIndex(targetLine) },
						end: { line: targetLineIndex, character: targetLine.length }
					};
					return [{
						targetUri: info.variable.firstReferenceLocation.uri,
						targetRange: targetLineRange,
						targetSelectionRange: info.variable.firstReferenceLocation.range,
						originSelectionRange: info.wordRange
					}];
				}
				else if (info.pattern) {

					return [{
						targetUri: info.pattern.definitionLocation.uri,
						targetRange: info.pattern.definitionLocation.range,
						targetSelectionRange: info.pattern.definitionLocation.range,
						originSelectionRange: info.wordRange
					}];
				}
			}
			return [];
		});

		connection.onDidChangeWatchedFiles(async (_change) => {
			// Monitored files have change in VSCode
			connection.console.log('We received an file change event');
			//TODO: update skriptfiles
			//validateTextDocument(new TextDocument(_change.changes[0].uri));
		});

		connection.onDocumentSymbol(async (identifier) => {
			return [
				SymbolInformation.create('Item 1', SymbolKind.Function, {
					start: { line: 0, character: 0 },
					end: { line: 0, character: 10 }
				}, identifier.textDocument.uri),
				SymbolInformation.create('Item 2', SymbolKind.Function, {
					start: { line: 1, character: 0 },
					end: { line: 1, character: 10 }
				}, identifier.textDocument.uri)
			];
		});

		/**
		 * waits until the workspace is available to build tokens.
		 * when the document changed in the meantime, the tokens would end up at the wrong place. the client will request them again.
		 */
		const lockForTokens = async (uri: string): Promise<() => void> => {
			const version = documents.get(uri)?.version;
			const unlock = await this.currentWorkSpace.mutex.lock();
			if (documents.get(uri)?.version != version) {
				unlock();
				throw new ResponseError(LSPErrorCodes.ContentModified, 'the document changed');
			}
			return unlock;
		}

		//this file will build its tokens for the first time
		connection.languages.semanticTokens.on(async (params) => {
			//const settings = getDocumentSettings(params.textDocument.uri);
			const unlock = await lockForTokens(params.textDocument.uri);
			try {
				//search the file after locking: while the workspace is still loading, the file isn't known yet
				const file = this.currentWorkSpace.getSkriptFileByUri(URI.parse(params.textDocument.uri));
				if (file == undefined) {
					//this happens in a changes preview. todo: add support for changes preview
					return { data: [] };
				}
				return file.builder.build();
			}
			finally {
				unlock();
			}

		});

		//this file was modified while the tokens were already built
		connection.languages.semanticTokens.onDelta(async (params) => {
			//wait until validation is done, so we don't send the tokens of a half validated file
			const unlock = await lockForTokens(params.textDocument.uri);
			try {
				const file = this.currentWorkSpace.getSkriptFileByUri(URI.parse(params.textDocument.uri));
				if (file == undefined) {
					return { edits: [] };
				}
				file.builder.previousResult(params.previousResultId);
				return file.builder.buildEdits();
			}
			finally {
				unlock();
			}
			// const document = documents.get(params.textDocument.uri);
			// //return { edits: [] };
			// if (document === undefined) {
			// 	return { edits: [] };
			// }
			// const builder = getTokenBuilder(document);
			// builder.previousResult(params.previousResultId);
			// buildTokens(builder, document);
			// return builder.buildEdits();
		});

		connection.languages.semanticTokens.onRange(() => {
			return { data: [] };
		});



		//connection.

		connection.onCodeAction(async (params) => {
			const document = documents.get(params.textDocument.uri);
			const change: WorkspaceChange = new WorkspaceChange();
			const diagnosticsAssociated = params.context.diagnostics;
			if (diagnosticsAssociated.length > 0 && document) {
				const a = change.getTextEditChange(document);
				const currentDiagnostic = params.context.diagnostics[0];
				if (currentDiagnostic.code != undefined) {
					const codeAction: CodeAction = {
						title: 'Action not recognized',
						kind: CodeActionKind.QuickFix,
						data: params.textDocument.uri
					};
					const codeString = currentDiagnostic.code as string;
					if (codeString.startsWith("IntelliSkript->Indent")) {
						const data = currentDiagnostic.data;
						const indentString = data as string;
						//change.createFile(`${folder}/newFile.bat`, { overwrite: true });
						a.replace({
							start: {
								line: params.range.start.line,
								character: 0
							}, end:
							{
								line: params.range.start.line,
								character: IndentData.getIndentationEndIndex(document.getText().split("\n")[params.range.start.line])
							}
						}, indentString, ChangeAnnotation.create('Insert the expected amount of spaces and tabs', true));

						codeAction.title = "Fix Indentation";
						codeAction.edit = change.edit;
						return [codeAction];
					}
					else if (codeString.startsWith("IntelliSkript->Performance->Braces")) {


						//change.createFile(`${folder}/newFile.bat`, { overwrite: true });
						a.insert(
							currentDiagnostic.range.start, "(");
						a.insert(
							currentDiagnostic.range.end, ")",
							ChangeAnnotation.create('Insert braces to improve performance', true));
						//const b = change.getTextEditChange({ uri: `${folder}/newFile.bat`, version: null });
						//b.insert({ line: 0, character: 0 }, 'The initial content', ChangeAnnotation.create('Add additional content', true));

						codeAction.isPreferred = true;
						codeAction.title = "Add Braces";
						codeAction.edit = change.edit;
						return [codeAction];
					}
					else if (codeString.startsWith("IntelliSkript->Nest->Double Hashtags")) {
						a.delete({ start: currentDiagnostic.range.start, end: { line: currentDiagnostic.range.start.line, character: currentDiagnostic.range.start.character + 1 } })
						//maybe they just want double hashtags
						codeAction.isPreferred = false;
						codeAction.title = "Remove Hashtag";
						codeAction.edit = change.edit;
						return [codeAction];
					}
				}
			}
			return [];
		});

		//		// This handler provides the initial list of the completion items.
		connection.onCompletion(
			async (completionParams: CompletionParams): Promise<CompletionItem[]> => {
				let results: CompletionItem[] = [];
				// The pass parameter contains the position of the text document in
				// which code complete got requested. For the example we ignore this
				// info and always provide the same completion items.
				const unlock = await this.currentWorkSpace.mutex.lock();
				try {
					const file = this.currentWorkSpace.getSkriptFileByUri(URI.parse(completionParams.textDocument.uri));
					if (file) {
						let result: CompletionItem = { kind: CompletionItemKind.Snippet, insertTextFormat: InsertTextFormat.Snippet, label: 'no label' };
						const startPos = file.document.offsetAt(completionParams.position);

						if (completionParams.position.character == 1) {
							const startSnippets = [
								{
									label: 'function',
									insertText: [
										"function ${1:name}(${2:arguments}) :: ${3:return type}:"
									].join("\n")
								},
								{
									label: 'command',
									insertText: [
										"command /${1:name} ${2:arguments}:",
										"\tdescription: ${3:description}",
										"\tpermission: ${4:permission}",
										"\ttrigger:"
									].join("\n")
								},
								{
									label: 'condition',
									insertText: [
										"condition:",
										"\tpatterns: ${1:pattern}",
										"\ttrigger:"
									].join("\n")
								},
								{
									label: 'expression',
									insertText: [
										"expression:",
										"\treturn type: ${1:return type}",
										"\tpatterns: ${2:pattern}"
									].join("\n")
								},
								{
									label: 'effect',
									insertText: [
										"effect:",
										"\tpatterns: ${1:pattern}",
										"\ttrigger:"
									].join("\n")
								},
								{
									label: 'import',
									insertText: [
										"import:",
										"\t"
									].join("\n")
								},
								{
									label: 'looparray',
									insertText: [
										"loop {${1:loop variable}::*}:"
									].join("\n")
								},
								{
									label: 'multi line comment',
									insertText: [
										"###",
										"${1:your comment here}",
										"###"
									].join("\n")
								}
							];
							//start of line
							for (const startSnippet of startSnippets) {
								if (file.text.substring(startPos - 1, startPos) == startSnippet.label[0]) {
									results.push({
										...result,
										...startSnippet
									},)
								}
							}
						}
						const editPos = file.document.offsetAt(completionParams.position);

						//todo: check if we're not typing behind comments

						const lineContext = file.getLineContext(completionParams.position.line);
						const indentData = IndentData.getIndentData(lineContext.currentString);
						const trimInfo = SkriptFile.trimLineWithoutComments(lineContext.currentString);
						const trimmedContext = lineContext.push(indentData.endIndex, trimInfo.trimmedLine.length);
						//get previous section
						const section = file.getExactSectionAtLine(completionParams.position.line ? completionParams.position.line - 1 : 0);
						const parsedContext = SkriptFile.validateCodeLine(trimmedContext, section, indentData);
						for (const [patternCall, node] of parsedContext.parseResult.patternsParsed) {
							if (node.end == editPos) {
								const wordToComplete = trimmedContext.currentString.substring(trimmedContext.currentString.lastIndexOf(' ') + 1, editPos - trimmedContext.currentPosition);
								const completions = removeDuplicates(await this.getPossibleCompletions(parsedContext, patternCall));
								let sortNumber = 0;
								for (const completion of completions) {
									results.push({ textEdit: { range: { start: completionParams.position, end: completionParams.position }, newText: completion }, label: wordToComplete + completion, filterText: '#', sortText: sortNumber.toString() })
									sortNumber++;
								}
								break;
							}
						}

					}
				}
				finally {
					unlock();
				}
				return results;
			}
		);

		// This handler resolves additional information for the item selected in
		// the completion list.
		connection.onCompletionResolve(
			(item: CompletionItem): CompletionItem => {
				//use item.data and give more information
				item.detail = 'intelliskript';
				item.documentation = 'completion by IntelliSkript';
				return item;
			}
		);

		connection.onSignatureHelp(async (item): Promise<SignatureHelp> => {
			const unlock = await this.currentWorkSpace.mutex.lock();
			const file = this.currentWorkSpace.getSkriptFileByUri(URI.parse(item.textDocument.uri));
			if (file) {
				//file.getScope()?.functions.
			}
			unlock();
			return { signatures: [
				//{ label: 'Hello World Signature' }
			], activeSignature: 0, activeParameter: 0 };
		});

		// Make the text document manager listen on the connection
		// for open, change and close text document events
		documents.listen(connection);

		// Listen on the connection
		connection.listen();


	}
	getGlobalSettings(): Thenable<IntelliSkriptSettings> {
		return this.initialized.promise.then(() => this.connection.workspace.getConfiguration("IntelliSkript")).then((result) => {
			return result ?? defaultSettings
		});
	}
	getDocumentSettings(resource: string): Thenable<IntelliSkriptSettings> {
		let result = this.documentSettings.get(resource);
		if (!result) {
			result = this.connection.workspace.getConfiguration({
				scopeUri: resource,
				section: 'intelliSkript'
			});
			this.documentSettings.set(resource, result);
		}
		return result;
	}
	/**returns the name of the function when the position is on the name of a function call or definition, like name(argument) */
	getFunctionNameAt(file: SkriptFile, position: Position): { name: string, range: Range } | undefined {
		const line = file.text.split(/\r?\n/)[position.line] ?? '';
		//the name of a java method (object.name()) isn't a skript function
		for (const match of line.matchAll(/(?<![\p{L}\p{N}_.])[\p{L}\p{N}_]+(?=\()/gu)) {
			const end = match.index + match[0].length;
			if (position.character >= match.index && position.character <= end) {
				return {
					name: match[0],
					range: { start: { line: position.line, character: match.index }, end: { line: position.line, character: end } }
				};
			}
		}
		return undefined;
	}
	getWordInfo(params: TextDocumentPositionParams): WordInfo {

		//check the line
		const f = this.currentWorkSpace.getSkriptFileByUri(URI.parse(params.textDocument.uri));
		if (f) {
			const lines = f.document.getText().split('\n');
			const clickedLineText = lines[params.position.line];
			const indentationEndIndex = IndentData.getIndentationEndIndex(clickedLineText);
			if (params.position.character < indentationEndIndex) {
				return {
					variable: undefined
				};//clicked on indentation
			}

			const variableRegex = /\{(.*?)\}/g;
			let match;
			const exactSection = f.getExactSectionAtLine(params.position.line);
			while ((match = variableRegex.exec(clickedLineText))) {
				if (params.position.character >= match.index && params.position.character < match.index + match[0].length) {
					//clicked on a variable
					const variable = exactSection.getVariableByName(match[1]);


					if (variable != undefined) {
						return {
							variable: variable,
							wordRange: {
								start: { line: params.position.line, character: match.index },
								end: { line: params.position.line, character: match.index + match[0].length }
							}
						};
					}
				}
			}

			//check for patterns
			const patternReference = f.matches.getDeepestChildNodeAt(f.document.offsetAt(params.position));
			if (patternReference) {
				if (patternReference.matchedPattern) {
					const pattern = patternReference.matchedPattern;
					return {
						pattern: pattern,
						wordRange: {
							start: f.document.positionAt(patternReference.start),
							end: f.document.positionAt(patternReference.end)
						}
					};
				}
			}
		}
		//const currentDocumentText = params.textDocument.getText();
		return {
			variable: undefined
		};
	}
	async getPossibleCompletions(context: SkriptContext, patternCall: SkriptPatternCall): Promise<string[]> {
		const completions: string[] = [];

		//check if there are any possible patterns
		//calculate patterns
		const sectionContainer = context.currentSection.getScope();
		if (sectionContainer) {
			const matrix = context.currentSkriptFile.parseResult.frequencyMatrix;
			let rootNodes: MatchProgress[] = [];
			let nodesToFollow: MatchProgress[] = sectionContainer.getStartNodes(patternCall);
			interface ExpandNode {
				node: PatternTreeNode, pattern: string, weight: number
			};

			let nodesToExpandFrom: ExpandNode[] = [];
			let currentProgress: MatchProgress | undefined;
			//the last array elements will be processed first
			while (currentProgress = nodesToFollow.pop() || (currentProgress = rootNodes.pop())) {
				const nextSteps = sectionContainer.stepTreeNode(currentProgress);
				if (currentProgress.result) {
					//as it turns out, the line is correct as it is.
				}
				for (const nextStep of nextSteps) {
					if (nextStep.index >= patternCall.pattern.length) {
						nodesToExpandFrom.push({ node: nextStep.currentNode, pattern: '', weight: matrix.getFrequency(currentProgress.currentNode, nextStep.currentNode) });
					}
					else {
						if (nextStep.currentNode == nextStep.rootNode && nextStep.rootNode != currentProgress.rootNode) {
							rootNodes.push(nextStep);
							//we substituted. this is costly! we basically start matching again.
						}
						else {
							nodesToFollow.push(nextStep);
						}
					}
				}
			}
			//the elements checked first are at the end
			nodesToExpandFrom.reverse();
			let nextStep: ExpandNode | undefined;
			nodesToExpandFrom.sort((a, b) => a.weight - b.weight);
			//now check if there are any string nodes which could fit here
			while (nextStep = nodesToExpandFrom.pop()) {
				if (nextStep.node.staticTypeChildren.size || nextStep.node.regExpOrderedChildren.size || nextStep.node.patternsEndedHere.length) {
					completions.push(nextStep.pattern);
					if (completions.length >= 20) break;
				}
				if (nextStep.node.stringOrderedChildren.size) {
					//explore nodes
					for (let [key, childNode] of nextStep.node.stringOrderedChildren) {
						nodesToExpandFrom.push({ weight: context.currentSkriptFile.parseResult.frequencyMatrix.getFrequency(nextStep.node, childNode), node: childNode, pattern: nextStep.pattern + key });
					}
					nodesToExpandFrom.sort((a, b) => a.weight - b.weight);
				}
			}
		}

		//we tested all possibilities without matching a pattern
		return completions;
	}
}
//run server.ts
export let currentServer: Server;
export function startServer(connection: Connection) {
	console.log("initializing");
	currentServer = new Server(connection);

}