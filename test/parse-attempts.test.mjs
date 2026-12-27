//the parser tries multiple ways to understand a line. attempts which aren't used, and completion requests, shouldn't change anything.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { before, describe, test } from 'node:test';
import { root } from './language-server.mjs';

const require = createRequire(path.join(root, 'server', 'package.json'));
const { TextDocument } = require('vscode-languageserver-textdocument');
const { URI } = require('vscode-uri');
const { resourceFiles } = require('./out/resources/resource-files.js');
const { SkriptWorkSpace } = require('./out/src/skript/folder-container/skript-workspace.js');
const { SkriptFile } = require('./out/src/skript/section/skript-file.js');
const { IndentData } = require('./out/src/skript/validation/indent-data.js');

const countMatches = match => 1 + match.children.reduce((total, child) => total + countMatches(child), 0);

/**everything in a section which a line could change */
function getSectionState(section) {
	return {
		type: section.constructor.name,
		variables: section.definedVariables.map(variable => variable.namePattern),
		patterns: section.patterns?.map(pattern => pattern.skriptPatternString),
		returnTypes: section.returnType?.possibleTypes.map(type => type.skriptPatternString),
		eventValues: section.eventValues?.length,
		baseClasses: section.baseClasses?.length,
		isSectionExpression: section.isSectionExpression,
		children: section.children.map(getSectionState)
	};
}
const getState = file => ({
	section: getSectionState(file),
	matches: countMatches(file.matches),
	functions: [...file.scope.functions.values()].map(({ startLine }) => startLine),
	patterns: file.scope.trees.map(tree => tree.compatiblePatterns.length)
});

const text = `function add(n: number) :: number:
	set {_x} to {_n} + 1
	return {_x}
type zorb:
	patterns: zorb[s]
	inherits: entity
expression:
	patterns: quuxvalue of %player%
	return type: number
	section: true
player property zorbvalue:
	return type: number
condition:
	patterns: %player% is quux
	check:
		stop
event "quux":
	patterns: quux happens
	event-values: player, number
options:
	a: b
on join:
	set {_y} to quuxvalue of player
	if {_y} is 5:
		loop all players:
			send "%{_y}%" to player
`;

describe('parse attempts', () => {
	const workSpace = new SkriptWorkSpace();
	let file;
	before(() => {
		workSpace.addonFolder.uri = URI.parse('intelliskript:/resources');
		for (const [name, content] of resourceFiles) {
			workSpace.updateFile(TextDocument.create(URI.from({ scheme: 'intelliskript', path: `/resources/${name}` }).toString(), 'skript', 0, content));
		}
		const document = TextDocument.create('file:///a.sk', 'skript', 0, text);
		workSpace.validateTextDocument(document);
		file = workSpace.getSkriptFileByUri(URI.parse(document.uri));
	});

	text.trimEnd().split('\n').forEach((line, index) => {
		test(`an attempt of line ${index + 1} changes nothing: ${line.trim()}`, () => {
			const context = file.getLineContext(index);
			const indentData = IndentData.getIndentData(context.currentString);
			const state = getState(file);
			SkriptFile.validateCodeLine(context.push(indentData.endIndex), file.getExactSectionAtLine(Math.max(index - 1, 0)), indentData);
			assert.deepEqual(getState(file), state);
		});
	});

	test('the state contains everything', () => {
		const { section, matches, functions } = getState(file);
		assert.ok(matches > 20);
		assert.deepEqual(functions, [0]);
		assert.deepEqual(section.children[0].variables, ['_n', '_x']);
		assert.equal(section.children[4].returnTypes.length, 1);
	});
});
