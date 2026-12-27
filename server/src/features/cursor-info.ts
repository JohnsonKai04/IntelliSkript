//hover and go to definition
import { DefinitionLink, Hover, MarkupKind, Position, Range, TextDocumentPositionParams } from 'vscode-languageserver';
import { URI } from 'vscode-uri';
import type { Server } from '../server';
import type { SkriptFile } from '../skript/section/skript-file';
import { IndentData } from '../skript/validation/indent-data';
import { WordInfo } from '../skript/validation/word-info';

const escapeMarkdown = (text: string): string => text.replace(/[[\]*]/g, '\\$&');

/**@returns the name of the function when the position is on the name of a function call or definition, like name(argument) */
function getFunctionNameAt(file: SkriptFile, position: Position): { name: string, range: Range } | undefined {
	const line = file.text.split(/\r?\n/)[position.line] ?? '';
	//the name of a java method (object.name()) isn't a skript function
	for (const { index, 0: name } of line.matchAll(/(?<![\p{L}\p{N}_.])[\p{L}\p{N}_]+(?=\()/gu)) {
		const end = index + name.length;
		if (position.character >= index && position.character <= end) {
			return { name, range: { start: { line: position.line, character: index }, end: { line: position.line, character: end } } };
		}
	}
	return undefined;
}

/**@returns the variable or pattern at this position */
function getWordInfo(file: SkriptFile, position: Position): WordInfo {
	const line = file.text.split('\n')[position.line] ?? '';
	//clicked on indentation
	if (position.character < IndentData.getIndentationEndIndex(line)) {
		return {};
	}

	for (const { index, 0: text, 1: name } of line.matchAll(/\{(.*?)\}/g)) {
		if (position.character < index || position.character >= index + text.length) {
			continue;
		}
		const variable = file.getExactSectionAtLine(position.line).getVariableByName(name);
		if (variable) {
			return {
				variable,
				wordRange: {
					start: { line: position.line, character: index },
					end: { line: position.line, character: index + text.length }
				}
			};
		}
	}

	const match = file.matches.getDeepestChildNodeAt(file.document.offsetAt(position));
	return match.matchedPattern ? {
		pattern: match.matchedPattern,
		wordRange: { start: file.document.positionAt(match.start), end: file.document.positionAt(match.end) }
	} : {};
}

function getHover(file: SkriptFile, position: Position): Hover | undefined {
	const { variable, pattern } = getWordInfo(file, position);
	let value: string;
	if (variable) {
		value = `${variable.isParameter ? '(parameter) ' : ''}{**${variable.namePattern}**}\n\na variable named \`${variable.namePattern}\``;
	}
	else if (pattern) {
		value = `**${escapeMarkdown(pattern.skriptPatternString)}**`;
		const [returnType] = pattern.returnType.possibleTypes;
		if (returnType) {
			value += '\n\nreturns: ' + escapeMarkdown(returnType.skriptPatternString);
		}
	}
	else {
		return undefined;
	}
	return { contents: { kind: MarkupKind.Markdown, value } };
}

function getDefinitions(server: Server, file: SkriptFile, position: Position): DefinitionLink[] {
	const functionCall = getFunctionNameAt(file, position);
	if (functionCall) {
		const definitions = server.currentWorkSpace.getFunctionDefinitions(functionCall.name, file);
		if (definitions.length) {
			return definitions.map(definition => ({
				targetUri: definition.uri,
				targetRange: definition.lineRange,
				targetSelectionRange: definition.nameRange,
				originSelectionRange: functionCall.range
			}));
		}
	}

	const { variable, pattern, wordRange } = getWordInfo(file, position);
	if (variable) {
		const { uri, range } = variable.firstReferenceLocation;
		const { line } = range.start;
		const lineText = file.text.split('\n')[line];
		return [{
			targetUri: uri,
			targetRange: {
				start: { line, character: IndentData.getIndentationEndIndex(lineText) },
				end: { line, character: lineText.length }
			},
			targetSelectionRange: range,
			originSelectionRange: wordRange
		}];
	}
	if (pattern) {
		const { uri, range } = pattern.definitionLocation;
		return [{ targetUri: uri, targetRange: range, targetSelectionRange: range, originSelectionRange: wordRange }];
	}
	return [];
}

export function registerCursorInfo(server: Server): void {
	/**waits until the last changes are processed */
	const runWithFile = <T>({ textDocument }: TextDocumentPositionParams, action: (file: SkriptFile) => T): Promise<T | undefined> =>
		server.currentWorkSpace.mutex.runExclusive(() => {
			const file = server.currentWorkSpace.getSkriptFileByUri(URI.parse(textDocument.uri));
			return file && action(file);
		});

	server.connection.onHover(params => runWithFile(params, file => getHover(file, params.position)));
	server.connection.onDefinition(async params => await runWithFile(params, file => getDefinitions(server, file, params.position)) ?? []);
}
