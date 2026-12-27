//starts the real language server in its own process, and talks to it like vs code does
import { fork } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'server', 'package.json'));
const rpc = require('vscode-jsonrpc/node');
const { resourceFiles } = require('./out/resources/resource-files.js');
const { TokenTypes } = require('./out/src/token-types.js');
const { TokenModifiers } = require('./out/src/token-modifiers.js');

const addonFolder = 'intelliskript:/resources';
const responseTimeout = 15000;

function withTimeout(promise, description) {
	let timer;
	const timeout = new Promise((_resolve, reject) => {
		timer = setTimeout(() => reject(new Error(`the server didn't respond in time: ${description}`)), responseTimeout);
	});
	return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export class LanguageServer {
	/**the latest diagnostics by uri */
	diagnostics = new Map();
	settings = { ErrorExempts: '' };
	#versions = new Map();
	#waiting = [];

	/**
	 * @param files the skript files in the workspace: { [uri]: content }
	 * @param folders the uris of the workspace folders
	 */
	static async start(files = {}, folders = ['file:///workspace']) {
		const server = new LanguageServer();
		await server.#start(files, folders);
		return server;
	}

	async #start(files, folders) {
		this.process = fork(path.join(root, 'server/out/src/nodeServerMain.js'), ['--node-ipc'], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
		this.errorOutput = '';
		this.process.stderr.on('data', data => this.errorOutput += data);
		this.connection = rpc.createMessageConnection(new rpc.IPCMessageReader(this.process), new rpc.IPCMessageWriter(this.process));
		this.connection.onNotification('textDocument/publishDiagnostics', ({ uri, diagnostics }) => {
			this.diagnostics.set(uri, diagnostics);
			this.#waiting = this.#waiting.filter(waiting => {
				if (waiting.uri == uri) {waiting.resolve();}
				return waiting.uri != uri;
			});
		});
		this.connection.onNotification(() => { });
		this.connection.onRequest('custom/getStartData', () => ({ addonPath: addonFolder }));
		this.connection.onRequest('custom/getDocuments', ({ folderUri }) => folderUri.startsWith('intelliskript') ?
			[...resourceFiles].map(([name, content]) => ({ uri: `${addonFolder}/${encodeURIComponent(name)}`, content })) :
			Object.entries(files).filter(([uri]) => uri.startsWith(folderUri + '/')).map(([uri, content]) => ({ uri, content })));
		this.connection.onRequest('workspace/configuration', ({ items }) => items.map(() => this.settings));
		this.connection.onRequest('client/registerCapability', () => null);
		this.connection.listen();
		await this.request('initialize', {
			processId: process.pid, rootUri: null,
			workspaceFolders: folders.map(uri => ({ uri, name: uri })),
			capabilities: {
				workspace: { configuration: true, workspaceFolders: true },
				textDocument: { semanticTokens: { tokenTypes: [], tokenModifiers: [], requests: {}, formats: [] } }
			}
		});
		this.notify('initialized', {});
	}

	request(method, params) {
		return withTimeout(this.connection.sendRequest(method, params), method);
	}
	notify(method, params) {
		void this.connection.sendNotification(method, params);
	}
	#nextDiagnostics(uri) {
		return withTimeout(new Promise(resolve => this.#waiting.push({ uri, resolve })), `diagnostics of ${uri}`);
	}

	/**opens a file and waits until it's validated */
	async open(uri, text) {
		this.#versions.set(uri, 1);
		const validated = this.#nextDiagnostics(uri);
		this.notify('textDocument/didOpen', { textDocument: { uri, languageId: 'skript', version: 1, text } });
		await validated;
		return this.diagnostics.get(uri);
	}
	/**replaces the text of an opened file and waits until it's validated */
	async edit(uri, text) {
		const version = this.#versions.get(uri) + 1;
		this.#versions.set(uri, version);
		const validated = this.#nextDiagnostics(uri);
		this.notify('textDocument/didChange', { textDocument: { uri, version }, contentChanges: [{ text }] });
		await validated;
		return this.diagnostics.get(uri);
	}
	close(uri) {
		this.notify('textDocument/didClose', { textDocument: { uri } });
	}

	/**@returns the tokens as { line, start, length, type, modifiers } */
	async getTokens(uri) {
		const { data } = await this.request('textDocument/semanticTokens/full', { textDocument: { uri } });
		const tokens = [];
		let line = 0, start = 0;
		for (let i = 0; i < data.length; i += 5) {
			if (data[i]) {start = 0;}
			line += data[i];
			start += data[i + 1];
			const modifiers = [];
			for (let bit = 0; bit < TokenModifiers.length; bit++)
				{if (data[i + 4] & (1 << bit)) {modifiers.push(TokenModifiers[bit]);}}
			tokens.push({ line, start, length: data[i + 2], type: TokenTypes[data[i + 3]], modifiers });
		}
		return tokens;
	}

	/**@returns the text after formatting */
	async format(uri, text) {
		const edits = await this.request('textDocument/formatting', { textDocument: { uri }, options: { tabSize: 4, insertSpaces: false } });
		return applyEdits(text, edits);
	}

	stop() {
		this.connection.dispose();
		//a frozen server doesn't listen to anything else
		this.process.kill('SIGKILL');
	}
}

export function applyEdits(text, edits) {
	const lines = text.split('\n');
	const lastFirst = [...edits].sort((a, b) => b.range.start.line - a.range.start.line || b.range.start.character - a.range.start.character);
	for (const { range, newText } of lastFirst) {
		const line = lines[range.start.line];
		lines[range.start.line] = line.substring(0, range.start.character) + newText + line.substring(range.end.character);
	}
	return lines.join('\n');
}
