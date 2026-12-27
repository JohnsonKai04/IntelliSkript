import { Range } from 'vscode-languageserver/browser';
import { PatternData } from '../../pattern/data/pattern-data';
import { SkriptVariable } from '../storage/skript-variable';

export interface WordInfo {
	wordRange?: Range;
	variable?: SkriptVariable;
	pattern?: PatternData;
}