import { FileChangeType, FileEvent, RequestType } from 'vscode-languageserver';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';
import { isRelativeURI } from '../file-system/file-functions';
import type { Server } from '../server';
import { SkriptFolder } from '../skript/folder-container/skript-folder';

/**returns the contents of all skript files in a folder */
const getDocumentsRequest = new RequestType<{ folderUri: string }, { uri: string, content: string }[], void>('custom/getDocuments');
/**returns the content of a file, or null when it doesn't exist */
const readFileRequest = new RequestType<{ uri: string }, string | null, void>('custom/readFile');

/**
 * loads all files in a folder. the workspace has to be locked
 * @returns wether something changed
 */
export async function loadFolder(server: Server, folderUri: string): Promise<boolean> {
	let isChanged = false;
	for (const { uri, content } of await server.connection.sendRequest(getDocumentsRequest, { folderUri })) {
		//the text of an opened file comes from the editor
		if (server.currentWorkSpace.updateFile(server.documents.get(uri) ?? TextDocument.create(uri, 'skript', 0, content))) {
			isChanged = true;
		}
	}
	return isChanged;
}

/**
 * removes a file, or all files in a folder, except for opened files. the workspace has to be locked
 * @returns wether something changed
 */
function removeFiles(server: Server, uri: string): boolean {
	const removedFiles = server.currentWorkSpace.removeFiles(URI.parse(uri), file => !server.documents.get(file.document.uri));
	//otherwise, the errors would stay visible
	for (const file of removedFiles) {
		void server.connection.sendDiagnostics({ uri: file.document.uri, diagnostics: [] });
	}
	return removedFiles.length > 0;
}

/**
 * updates a file which isn't opened to the content it has on the disk. the workspace has to be locked
 * @returns wether something changed
 */
async function reloadFile(server: Server, uri: string): Promise<boolean> {
	if (server.documents.get(uri)) {
		return false;
	}
	const content = await server.connection.sendRequest(readFileRequest, { uri });
	return content === null ?
		removeFiles(server, uri) :
		server.currentWorkSpace.updateFile(TextDocument.create(uri, 'skript', 0, content));
}

/**wether one of the folders around this file or folder is in this set */
function isInFolderOf(uri: string, folderUris: Set<string>): boolean {
	for (let end = uri.lastIndexOf('/'); end > 0; end = uri.lastIndexOf('/', end - 1)) {
		if (folderUris.has(uri.substring(0, end))) {
			return true;
		}
	}
	return false;
}

/**validates all opened files again, because functions can be used in every file, no matter where they're defined */
async function validateOpenDocuments(server: Server): Promise<void> {
	const documents = server.documents.all();
	await server.currentWorkSpace.mutex.runExclusive(() => {
		for (const { uri } of documents) {
			server.currentWorkSpace.getSkriptFileByUri(URI.parse(uri))?.invalidate();
		}
	});
	await Promise.all(documents.map(document => server.validateTextDocument(document, false)));
	if (server.canRefreshTokens) {
		server.connection.languages.semanticTokens.refresh();
	}
}

/**keeps the workspace up to date with everything that happens outside of the editor, like switching to another git branch */
export function registerWorkspaceFiles(server: Server): void {
	const { connection, documents, currentWorkSpace } = server;

	/**@returns wether something changed */
	const applyChange = async ({ uri, type }: FileEvent): Promise<boolean> => {
		try {
			if (type == FileChangeType.Deleted) {
				//this could be a folder too
				return removeFiles(server, uri);
			}
			//vs code only tells us about the folder itself when a folder gets moved
			return await (uri.endsWith('.sk') ? reloadFile(server, uri) : loadFolder(server, uri));
		}
		catch (error) {
			//the other changes can still be applied
			server.logError(`could not load ${uri}`, error);
			//a part of the folder could be loaded
			return true;
		}
	};

	connection.onDidChangeWatchedFiles(async ({ changes }) => {
		const createdUris = new Set(changes.filter(({ type }) => type == FileChangeType.Created).map(({ uri }) => uri));
		const isChanged = await currentWorkSpace.mutex.runExclusive(async () => {
			let isChanged = false;
			for (const change of changes) {
				//loading a folder loads everything in it. programs can create thousands of nested folders at once
				if (change.type == FileChangeType.Created && isInFolderOf(change.uri, createdUris)) {
					continue;
				}
				if (await applyChange(change)) {
					isChanged = true;
				}
			}
			return isChanged;
		});
		if (isChanged) {
			await validateOpenDocuments(server);
		}
	});

	documents.onDidClose(async ({ document: { uri } }) => {
		const isChanged = await currentWorkSpace.mutex.runExclusive(async () => {
			const file = currentWorkSpace.getSkriptFileByUri(URI.parse(uri));
			//it could be opened again in the meantime
			if (documents.get(uri) || !file || file.isAddonFile()) {
				return false;
			}
			//the changes which weren't saved are gone now
			return currentWorkSpace.looseFiles.includes(file) ? removeFiles(server, uri) : applyChange({ uri, type: FileChangeType.Changed });
		});
		if (isChanged) {
			await validateOpenDocuments(server);
		}
	});
}

/**should only be called when the client supports multiple workspace folders */
export function registerWorkspaceFolderChanges(server: Server): void {
	const workSpace = server.currentWorkSpace;
	server.connection.workspace.onDidChangeWorkspaceFolders(async ({ added, removed }) => {
		await workSpace.mutex.runExclusive(async () => {
			const removedUris = removed.map(({ uri }) => URI.parse(uri).toString());
			workSpace.children = workSpace.children.filter(folder => folder == workSpace.addonFolder || !removedUris.includes(folder.uri.toString()));
			for (const { uri } of added) {
				const folder = new SkriptFolder(workSpace, URI.parse(uri));
				workSpace.children.push(folder);
				workSpace.looseFiles = workSpace.looseFiles.filter(file => !isRelativeURI(folder.uri, file.uri));
				try {
					await loadFolder(server, uri);
				}
				catch (error) {
					server.logError(`could not load ${uri}`, error);
				}
			}
		});
		await validateOpenDocuments(server);
	});
}
