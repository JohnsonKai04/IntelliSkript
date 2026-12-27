//the features which show something at the position of the cursor
import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { applyEdits, serverTest } from './language-server.mjs';

const uri = 'file:///workspace/a.sk';
const text = [
	'expression:',
	'	patterns: quuxvalue of %player%',
	'	return type: number',
	'	get:',
	'		stop',
	'',
	'function addOne(n: number) :: number:',
	'	return {_n} + 1',
	'',
	'on join:',
	'	set {_total} to quuxvalue of player',
	'	set {_total} to addOne({_total})',
	''
].join('\n');

/**@returns the position of the cursor in the middle of this text */
function positionOf(toFind, line) {
	return { line, character: text.split('\n')[line].indexOf(toFind) + 1 };
}
const getText = range => text.split('\n')[range.start.line].substring(range.start.character, range.end.character);

describe('features', { concurrency: 4 }, () => {
	serverTest('hover', {}, {}, async server => {
		assert.deepEqual(await server.open(uri, text), []);
		const hover = async position => (await server.request('textDocument/hover', { textDocument: { uri }, position }))?.contents.value;
		assert.equal(await hover(positionOf('quux', 10)), '**quuxvalue of %player%**\n\nreturns: num\\[ber\\]\\[s\\]');
		assert.match(await hover(positionOf('{_total}', 11)), /a variable named `_total`/);
		assert.match(await hover(positionOf('{_n}', 7)), /^\(parameter\) /);
		assert.equal(await hover({ line: 10, character: 0 }), undefined);
	});

	serverTest('go to definition', {}, {}, async server => {
		await server.open(uri, text);
		const define = async position => (await server.request('textDocument/definition', { textDocument: { uri }, position }))
			.map(({ targetUri, targetSelectionRange }) => [targetUri, targetSelectionRange.start.line, getText(targetSelectionRange)]);
		assert.deepEqual(await define(positionOf('addOne', 11)), [[uri, 6, 'addOne']]);
		assert.deepEqual(await define(positionOf('{_total}', 11)), [[uri, 10, '_total']]);
		assert.deepEqual(await define(positionOf('quux', 10)), [[uri, 1, 'quuxvalue of %player%']]);
	});

	serverTest('quick fixes', {}, {}, async server => {
		const fix = async brokenText => {
			const diagnostics = server.diagnostics.has(uri) ? await server.edit(uri, brokenText) : await server.open(uri, brokenText);
			const actions = [];
			for (const diagnostic of diagnostics) {
				for (const { title, edit } of await server.request('textDocument/codeAction', { textDocument: { uri }, range: diagnostic.range, context: { diagnostics: [diagnostic] } })) {
					actions.push([title, applyEdits(brokenText, edit.documentChanges[0].edits)]);
				}
			}
			return actions;
		};
		assert.deepEqual(await fix('on join:\n\tsend "a ## b" to player\n'), [['Remove Hashtag', 'on join:\n\tsend "a # b" to player\n']]);
		assert.deepEqual(await fix('on join:\n\tsend "a" to player\n    send "b" to player\n'), [['Fix Indentation', 'on join:\n\tsend "a" to player\n\tsend "b" to player\n']]);
	});

	serverTest('completion', {}, {}, async server => {
		const complete = async (newText, position) => {
			await (server.diagnostics.has(uri) ? server.edit(uri, newText) : server.open(uri, newText));
			return (await server.request('textDocument/completion', { textDocument: { uri }, position })).map(item => item.label);
		};
		assert.ok((await complete(text + '\tset {_x} to quuxv', { line: 12, character: 19 })).some(label => label.startsWith('quuxvalue of')));
		assert.ok((await complete('f', { line: 0, character: 1 })).includes('function'));
	});

	serverTest('highlighting changes', {}, {}, async server => {
		await server.open(uri, text);
		const full = await server.request('textDocument/semanticTokens/full', { textDocument: { uri } });
		await server.edit(uri, text + '\tstop\n');
		const { edits } = await server.request('textDocument/semanticTokens/full/delta', { textDocument: { uri }, previousResultId: full.resultId });
		const data = [...full.data];
		for (const { start, deleteCount, data: inserted = [] } of [...edits].reverse()) {
			data.splice(start, deleteCount, ...inserted);
		}
		assert.deepEqual(data, (await server.request('textDocument/semanticTokens/full', { textDocument: { uri } })).data);
	});
});
