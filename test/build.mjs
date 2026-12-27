//compiles everything the tests need. the output folders are ignored by git
import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');

const run = async (cwd, ...args) => {
	try {
		await promisify(execFile)(process.execPath, args, { cwd });
	}
	catch (error) {
		//typescript writes its errors to stdout
		console.error(error.stdout, error.stderr || error.message);
		process.exit(1);
	}
};

const buildAddonFiles = async () => {
	await run(root, tsc, '-p', 'addon-parser');
	await run(path.join(root, 'addon-parser'), 'out/index.js');
	await run(root, tsc, 'client/src/assets/resource-files.ts', '--target', 'es2020', '--module', 'commonjs', '--outDir', 'server/out/resources');
};

await Promise.all([
	//inside the server folder, so the compiled server can find its node_modules
	run(root, tsc, '-p', 'server', '--outDir', 'server/out/src'),
	buildAddonFiles()
]);
