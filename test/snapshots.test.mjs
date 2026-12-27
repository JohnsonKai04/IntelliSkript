//compares the highlighting and errors of every file in test-data with the saved snapshots.
//when a change is intended, run 'npm run test:update' and review the changed snapshots.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { LanguageServer, root } from './language-server.mjs';

const testDataFolder = path.join(root, 'test-data');
const snapshotFolder = path.join(root, 'test', 'snapshots');
const shouldUpdate = process.env.UPDATE_SNAPSHOTS == '1';
const severities = ['', 'error', 'warning', 'info', 'hint'];

const files = fs.readdirSync(testDataFolder, { recursive: true })
	.filter(file => file.endsWith('.sk'))
	.map(file => file.replaceAll('\\', '/'))
	.sort();
const getSnapshotName = file => file.replaceAll('/', '__') + '.txt';

function toSnapshot(text, tokens, diagnostics) {
	const sections = text.split('\n').map((line, index) => ({ line, index, details: [] }));
	for (const { line, start, length, type, modifiers } of tokens) {
		sections[line].details.push(`\t${[type, ...modifiers].join('.')}: ${JSON.stringify(sections[line].line.substring(start, start + length))} @${start}`);
	}
	for (const { range, severity, code, message } of diagnostics) {
		sections[range.start.line].details.push(`\t!${severities[severity]} ${range.start.character}-${range.end.character} [${code}] ${message}`);
	}
	return sections.filter(({ details }) => details.length)
		.map(({ line, index, details }) => [`${index + 1}| ${line.trim()}`, ...details].join('\n')).join('\n') + '\n';
}

let server;
before(async () => server = await LanguageServer.start());
after(() => server.stop());

for (const file of files) {
	test(`snapshot of ${file}`, async () => {
		const text = fs.readFileSync(path.join(testDataFolder, file), 'utf8').replaceAll('\r\n', '\n');
		//outside of the workspace folder, so the files can't influence each other
		const uri = 'file:///loose/' + file.split('/').map(encodeURIComponent).join('/');
		const diagnostics = await server.open(uri, text);
		const snapshot = toSnapshot(text, await server.getTokens(uri), diagnostics);
		server.close(uri);

		const snapshotPath = path.join(snapshotFolder, getSnapshotName(file));
		if (shouldUpdate) {
			fs.writeFileSync(snapshotPath, snapshot);
		}
		else {
			assert.equal(snapshot, fs.readFileSync(snapshotPath, 'utf8').replaceAll('\r\n', '\n'));
		}
	});
}

test('every snapshot belongs to a file', () => {
	assert.deepEqual(fs.readdirSync(snapshotFolder).sort(), files.map(getSnapshotName).sort());
});
