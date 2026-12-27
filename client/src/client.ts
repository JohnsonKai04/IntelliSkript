import { ExtensionContext, FileSystemError, FileType, RelativePattern, TextDocumentContentProvider, Uri, window, workspace } from 'vscode';
import { BaseLanguageClient, FileChangeType, LanguageClientOptions, RevealOutputChannelOn } from 'vscode-languageclient';
import { resourceFiles } from './assets/resource-files';

const intelliskriptScheme = 'intelliskript';
const resourceFolderString = '/resources';
export async function startClient(creationFunction: (context: ExtensionContext, clientOptions: LanguageClientOptions) => BaseLanguageClient, context: ExtensionContext): Promise<void> {
	console.log('intelliskript activated!');
	const documentSelector = [{ language: 'skript' }];

	// Options to control the language client
	const clientOptions: LanguageClientOptions = {
		documentSelector,
		synchronize: {
			fileEvents: [
				workspace.createFileSystemWatcher('**/*.sk', true, false, true),
				//when a folder gets created, moved or deleted, vs code only tells us about the folder itself
				workspace.createFileSystemWatcher('**/*', false, true, false)
			]
		},
		middleware: {
			workspace: {
				didChangeWatchedFile: async (event, next) => {
					if (event.type == FileChangeType.Created && !event.uri.endsWith('.sk') && !await isFolder(Uri.parse(event.uri))) {
						return;
					}
					return next(event);
				}
			}
		},
		initializationOptions: {},
		revealOutputChannelOn: RevealOutputChannelOn.Error
	};
	const myProvider = new (class implements TextDocumentContentProvider {
		provideTextDocumentContent(uri: Uri): string {
			//remove the '\'
			return resourceFiles.get(uri.path.substring((resourceFolderString + '/').length)) ?? "#document could not be opened";
		}
	})();
	context.subscriptions.push(workspace.registerTextDocumentContentProvider(intelliskriptScheme, myProvider));

	client = creationFunction(context, clientOptions);
	return activateClient(context, client);
}


async function isFolder(uri: Uri): Promise<boolean> {
	try {
		return ((await workspace.fs.stat(uri)).type & FileType.Directory) != 0;
	}
	catch {
		//it's gone already
		return false;
	}
}

export async function activateClient(context: ExtensionContext, client: BaseLanguageClient) {
	//make the server able to read and list files
	const decoder = new TextDecoder('utf-8');
	const readFileListener = client.onRequest('custom/readFile', async (params: { uri: string }) => {
		try {
			return decoder.decode(await workspace.fs.readFile(Uri.parse(params.uri)));
		}
		catch (error) {
			if (error instanceof FileSystemError && error.code == 'FileNotFound') {
				return null;
			}
			throw error;
		}
	});

	//this listener just sends the skript contents of an entire folder to the server
	const getDocumentsListener = client.onRequest('custom/getDocuments', async (params: { folderUri: string }) => {
		const folderUri = Uri.parse(params.folderUri);
		if (folderUri.scheme == intelliskriptScheme) {
			//just return all files
			const fileList: { uri: string, content: string }[] = [];
			for (const file of resourceFiles) {
				fileList.push({ uri: Uri.from({ scheme: intelliskriptScheme, path: resourceFolderString + '/' + file[0] }).toString(), content: file[1] });
			}
			return fileList;
		}
		const files = await workspace.findFiles(new RelativePattern(folderUri, '**/*.sk'));

		//read all files at once:
		return Promise.all(
			files.map(
				async file => ({
					uri: file.toString(),
					//convert bytes to string
					content: decoder.decode(await workspace.fs.readFile(file))
				})));
	});
	const getStartDataListener = client.onRequest('custom/getStartData', () => ({
		addonPath: Uri.from({ scheme: intelliskriptScheme, path: resourceFolderString }).toString()
	}));
	// Listen for active text editor changes
	context.subscriptions.push(window.onDidChangeActiveTextEditor(editor => {
		if (editor && editor.document) {
			void client.sendNotification('custom/onDidChangeActiveTextEditor', { uri: editor.document.uri.toString() });
		}
	}));
	context.subscriptions.push(readFileListener, getDocumentsListener, getStartDataListener);

	//start after registering the request handlers above, because the server uses them immediately
	await client.start();
	console.log('intelliskript is ready');
}

let client: BaseLanguageClient | undefined;
export async function deactivate(): Promise<void> {
	if (client !== undefined) {
		await client.stop();
	}
}