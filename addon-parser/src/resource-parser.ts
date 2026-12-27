import { Parser } from './parser';
import * as path from 'path';

export class ResourceParser extends Parser {
	static override idDirectory: string = path.join(this.parserDirectory, 'files');
}