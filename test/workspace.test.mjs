//changes to files and folders which happen outside of the editor
import assert from 'node:assert/strict';
import { describe } from 'node:test';
import { serverTest } from './language-server.mjs';

const workspace = 'file:///workspace';
const opened = `${workspace}/b.sk`;
const definition = 'function someFunction():\n\tstop\n';
const usage = 'on join:\n\tsomeFunction()\n';

describe('workspace changes', { concurrency: 4 }, () => {
	for (const name of ['a.sk', 'c.sk']) {
		const uri = `${workspace}/${name}`;
		serverTest(`${name} gets created, changed and deleted`, {}, {}, async server => {
			assert.equal((await server.open(opened, usage)).length, 1);
			assert.equal((await server.changeFiles({ [uri]: definition }, opened)).length, 0);
			assert.equal((await server.changeFiles({ [uri]: definition.replace('some', 'another') }, opened)).length, 1);
			assert.equal((await server.changeFiles({ [uri]: definition }, opened)).length, 0);
			assert.equal((await server.changeFiles({ [uri]: undefined }, opened)).length, 1);
		});
	}

	serverTest('a folder gets created and deleted', {}, {}, async server => {
		const uri = `${workspace}/sub/a.sk`;
		await server.open(opened, usage);
		assert.equal((await server.changeFiles({ [uri]: definition }, opened, [`${workspace}/sub`])).length, 0);
		assert.equal((await server.changeFiles({ [uri]: undefined }, opened, [`${workspace}/sub`])).length, 1);
	});

	serverTest('only the outermost folder is loaded when nested folders are created', {}, {}, async server => {
		const uri = `${workspace}/sub/deep/a.sk`;
		await server.open(opened, usage);
		const folders = [`${workspace}/sub`, `${workspace}/sub/deep`, uri];
		server.loadedFolders = [];
		assert.equal((await server.changeFiles({ [uri]: definition }, opened, folders)).length, 0);
		assert.deepEqual(server.loadedFolders, [folders[0]]);
	});

	serverTest('the text of an opened file comes from the editor', {}, { [opened]: usage }, async server => {
		await server.open(opened, 'on join:\n\tstop\n');
		for (const type of [2, 3]) {
			server.notify('workspace/didChangeWatchedFiles', { changes: [{ uri: opened, type }] });
			assert.equal((await server.edit(opened, `on join:\n\tstop\n#${type}`)).length, 0);
		}
	});

	serverTest('closing a file without saving undoes the changes', {}, { [`${workspace}/a.sk`]: definition }, async server => {
		await server.open(`${workspace}/a.sk`, 'on join:\n\tstop\n');
		assert.equal((await server.open(opened, usage)).length, 1);
		assert.equal((await server.waitForUpdate(opened, () => server.close(`${workspace}/a.sk`))).length, 0);
	});

	for (const isClosedFirst of [false, true]) {
		serverTest(`an opened file gets deleted, and closed ${isClosedFirst ? 'before' : 'after'} the notification`, {}, { [`${workspace}/a.sk`]: definition }, async server => {
			const uri = `${workspace}/a.sk`;
			assert.equal((await server.open(uri, definition + '\tsomeUnknownFunction()\n')).length, 1);
			assert.equal((await server.open(opened, usage)).length, 0);
			const steps = [() => server.notify('workspace/didChangeWatchedFiles', { changes: [{ uri, type: 3 }] }), () => server.close(uri)];
			delete server.files[uri];
			const diagnostics = await server.waitForUpdate(opened, () => (isClosedFirst ? steps.reverse() : steps).forEach(step => step()));
			assert.equal(diagnostics.length, 1);
			//the errors of the deleted file shouldn't stay visible
			assert.deepEqual(server.diagnostics.get(uri), []);
		});
	}

	serverTest('a file which can\'t be read doesn\'t stop the other changes', {}, {}, async server => {
		const broken = `${workspace}/0.sk`;
		await server.open(opened, usage);
		server.unreadableFiles.add(broken);
		assert.equal((await server.changeFiles({ [broken]: '', [`${workspace}/a.sk`]: definition }, opened)).length, 0);
		assert.match(server.log.join(), /could not load .*0\.sk/);
	});

	serverTest('closing an addon file keeps its syntax', {}, {}, async server => {
		const listener = 'on join:\n\tsend "hi" to player\n';
		await server.open(opened, listener);
		const [{ targetUri }] = await server.request('textDocument/definition', { textDocument: { uri: opened }, position: { line: 1, character: 2 } });
		assert.match(targetUri, /^intelliskript:/);
		await server.open(targetUri, server.getAddonText(targetUri));
		server.close(targetUri);
		assert.deepEqual(await server.edit(opened, listener + listener), []);
	});

	serverTest('a workspace folder gets added and removed', {}, { 'file:///other/a.sk': definition }, async server => {
		assert.equal((await server.open(opened, usage)).length, 1);
		assert.equal((await server.changeFolders(['file:///other'], [], opened)).length, 0);
		assert.equal((await server.changeFolders([], ['file:///other'], opened)).length, 1);
	});
});
