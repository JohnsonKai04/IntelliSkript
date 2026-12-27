//one test for each known bug. a bug which isn't fixed yet is marked as todo: it's allowed to fail.
//remove the todo in the same change that fixes the bug.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { LanguageServer, root } from './language-server.mjs';

const listener = 'on join:\n\tsend "hi" to player\n';
const workspace = 'file:///workspace';

/**runs a test with its own server, which always gets stopped */
function serverTest(name, options, files, run) {
	test(name, options, async () => {
		const server = await LanguageServer.start(files);
		try {
			await run(server);
		}
		finally {
			server.stop();
		}
	});
}

/**
 * the fastest of a few edits, because other programs can only make an edit slower.
 * @param beforeEdit gets called before each edit
 */
async function getEditTime(server, uri, beforeEdit = () => { }) {
	let fastest = Infinity;
	for (let i = 0; i < 5; i++) {
		beforeEdit();
		const start = performance.now();
		await server.edit(uri, `${listener}#${i}`);
		fastest = Math.min(fastest, performance.now() - start);
	}
	return fastest;
}
/**parsing all addons again takes about 20 times as long as a normal edit */
const maxSlowdown = 6;

describe('known bugs', { concurrency: 4 }, () => {
	serverTest('completion of a long line does not freeze the server', { todo: 'stage 2' }, {}, async server => {
		const uri = `${workspace}/a.sk`;
		const line = '\tset {_x} to 1 + 2 * {_y} - 4 / {_z} + the health of the pl';
		await server.open(uri, 'on join:\n' + line);
		const items = await server.request('textDocument/completion', { textDocument: { uri }, position: { line: 1, character: line.length } });
		assert.ok(items.length > 0);
	});

	serverTest('folders of which the names start the same are kept apart', { todo: 'stage 2' }, {
		[`${workspace}/utils/a.sk`]: listener,
		[`${workspace}/utils2/b.sk`]: listener
	}, async server => {
		const uri = `${workspace}/utils2/b.sk`;
		await server.open(uri, listener);
		assert.ok((await server.getTokens(uri)).length > 0);
	});

	serverTest('a new file in a subfolder updates when editing it', { todo: 'stage 2' }, {}, async server => {
		const uri = `${workspace}/new/a.sk`;
		await server.open(uri, listener);
		const { length } = await server.getTokens(uri);
		await server.edit(uri, listener + listener);
		assert.equal((await server.getTokens(uri)).length, length * 2);
	});

	serverTest('editing a file in a subfolder does not parse all addons again', { todo: 'stage 2' }, {
		[`${workspace}/a.sk`]: listener,
		[`${workspace}/sub/b.sk`]: listener
	}, async server => {
		await server.open(`${workspace}/a.sk`, listener);
		await server.open(`${workspace}/sub/b.sk`, listener);
		const normalTime = await getEditTime(server, `${workspace}/a.sk`);
		const nestedTime = await getEditTime(server, `${workspace}/sub/b.sk`);
		assert.ok(nestedTime < normalTime * maxSlowdown, `${nestedTime} ms instead of ${normalTime} ms`);
	});

	serverTest('folders are validated in alphabetical order', { todo: 'stage 2' }, {
		[`${workspace}/a/a.sk`]: 'expression:\n\tpatterns: quuxvalue\n\tget:\n\t\tstop\n',
		[`${workspace}/b/b.sk`]: 'on join:\n\tset {_x} to quuxvalue\n'
	}, async server => {
		assert.deepEqual(await server.open(`${workspace}/b/b.sk`, 'on join:\n\tset {_x} to quuxvalue\n'), []);
	});

	serverTest('the formatter does not change block comments', { todo: 'stage 2' }, {}, async server => {
		const uri = `${workspace}/a.sk`;
		const text = `###\nblock comment\n  indented #text\n###\n${listener}`;
		await server.open(uri, text);
		assert.equal(await server.format(uri, text), text);
	});

	serverTest('property expressions can be used', { todo: 'stage 2' }, {}, async server => {
		const diagnostics = await server.open(`${workspace}/a.sk`,
			'player property zorbvalue:\n\tget:\n\t\tstop\n\non join:\n\tset {_a} to zorbvalue of player\n\tset {_b} to player\'s zorbvalue\n');
		assert.deepEqual(diagnostics, []);
	});

	serverTest('every indentation quick fix contains the new indentation', { todo: 'stage 2' }, {}, async server => {
		const uri = `${workspace}/a.sk`;
		const diagnostics = await server.open(uri, 'on join:\n\tsend "a" to player\n\t\t\tsend "b" to player\n');
		assert.ok(diagnostics.length > 0);
		for (const diagnostic of diagnostics) {
			const actions = await server.request('textDocument/codeAction', { textDocument: { uri }, range: diagnostic.range, context: { diagnostics: [diagnostic] } });
			for (const action of actions)
				{for (const change of action.edit.documentChanges)
					{for (const edit of change.edits)
						{assert.equal(edit.newText, '\t', diagnostic.message);}}}
		}
	});

	serverTest('an unfinished line in a variables section does not throw', { todo: 'stage 2' }, {}, async server => {
		await server.open(`${workspace}/a.sk`, 'variables:\n\t{x}\n');
		assert.doesNotMatch(server.errorOutput, /while validating line/);
	});

	test('every color and format code has its own token modifier', { todo: 'stage 2' }, () => {
		const { contributes } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
		const ids = contributes.semanticTokenModifiers.map(modifier => modifier.id).sort();
		assert.deepEqual(ids, [...'0123456789abcdeflmno'].map(code => `bukkit_${code}`));
	});

	serverTest('changing a setting does not parse all addons again', { todo: 'stage 3' }, {}, async server => {
		const uri = `${workspace}/a.sk`;
		await server.open(uri, listener);
		const normalTime = await getEditTime(server, uri);
		const time = await getEditTime(server, uri, () => server.notify('workspace/didChangeConfiguration', { settings: null }));
		assert.ok(time < normalTime * maxSlowdown, `${time} ms instead of ${normalTime} ms`);
	});

	serverTest('functions of a deleted file are not known anymore', { todo: 'stage 4' }, {
		[`${workspace}/a.sk`]: 'function deletedFunction():\n\tstop\n'
	}, async server => {
		const uri = `${workspace}/b.sk`;
		const text = 'on join:\n\tdeletedFunction()\n';
		assert.deepEqual(await server.open(uri, text), []);
		server.notify('workspace/didChangeWatchedFiles', { changes: [{ uri: `${workspace}/a.sk`, type: 3 }] });
		assert.equal((await server.edit(uri, text + '\tstop\n')).length, 1);
	});
});
