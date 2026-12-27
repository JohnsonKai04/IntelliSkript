import * as path from 'path';
import * as fs from 'fs';
import { AddonParser } from './addon-parser';
import { idParser } from './id-parser';
import { RepoDirectory } from './parser';
import { ResourceParser } from './resource-parser';

let totalString = AddonParser.ParseFiles();
totalString += idParser.ParseFiles();
totalString += ResourceParser.ParseFiles();
const targetPath = path.join(RepoDirectory, "client", "src", "assets", "resource-files.ts");
//git ignores the generated file, so this folder does not exist in a new clone
fs.mkdirSync(path.dirname(targetPath), { recursive: true });
fs.writeFileSync(targetPath, `export let resourceFiles: Map<string, string> = new Map(([${totalString}] as [string, string][])     // ← assert as tuple-array
	  .sort((a, b) => a[0].localeCompare(b[0])));`);