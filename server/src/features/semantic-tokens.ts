import { LSPErrorCodes, ResponseError, SemanticTokensLegend, SemanticTokensRegistrationType } from 'vscode-languageserver';
import { URI } from 'vscode-uri';
import type { Server } from '../server';
import { TokenModifiers } from '../token-modifiers';
import { TokenTypes } from '../token-types';

/**all names of an enum which ends with 'length', ordered by value */
const getNames = (names: Record<number, string>, length: number): string[] => Array.from({ length }, (_, value) => names[value]);

/**the client uses this to convert the numbers we send to types and modifiers */
const legend: SemanticTokensLegend = {
	tokenTypes: getNames(TokenTypes, TokenTypes.length),
	tokenModifiers: getNames(TokenModifiers, TokenModifiers.length)
};

/**should be called when the client is ready */
export function enableSemanticTokens(server: Server): void {
	void server.connection.client.register(SemanticTokensRegistrationType.type, {
		//compatible with other skript extensions, which use another language id
		documentSelector: [{ pattern: '**/*.sk' }],
		legend,
		range: false,
		full: { delta: true }
	});
}

export function registerSemanticTokens(server: Server): void {
	const { connection, documents } = server;

	/**
	 * waits until the workspace is available to build tokens.
	 * when the document changed in the meantime, the tokens would end up at the wrong place. the client will request them again.
	 */
	const runWhenUpToDate = async <T>(uri: string, action: () => T): Promise<T> => {
		const version = documents.get(uri)?.version;
		return server.currentWorkSpace.mutex.runExclusive(() => {
			if (documents.get(uri)?.version != version) {
				throw new ResponseError(LSPErrorCodes.ContentModified, 'the document changed');
			}
			return action();
		});
	};

	connection.languages.semanticTokens.on(({ textDocument: { uri } }) => runWhenUpToDate(uri, () =>
		//the file is unknown in a changes preview. todo: add support for changes preview
		server.currentWorkSpace.getSkriptFileByUri(URI.parse(uri))?.builder.build() ?? { data: [] }
	));

	//this file was modified while the tokens were already built
	connection.languages.semanticTokens.onDelta(({ textDocument: { uri }, previousResultId }) => runWhenUpToDate(uri, () => {
		const file = server.currentWorkSpace.getSkriptFileByUri(URI.parse(uri));
		if (!file) {
			return { edits: [] };
		}
		file.builder.previousResult(previousResultId);
		return file.builder.buildEdits();
	}));
}
