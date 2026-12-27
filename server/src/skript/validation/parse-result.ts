import { Diagnostic } from 'vscode-languageserver/browser';
import { SkriptNestHierarchy } from '../../nesting/skript-nest-hierarchy';
import { FrequencyMatrix } from '../../pattern/frequency-matrix';
import { SkriptPatternCall } from '../../pattern/skript-pattern';
import { SkriptSection } from '../section/skript-section/skript-section';
import { semanticTokenContainer, SemanticTokenLine } from '../section/unordered-semantic-tokens-builder';

export class ParseResult {

	/**	diagnostics will be added to this list.
	 * normally it'll be collected to the currentSkriptFile, but sometimes we need to try something and see if it works.
	 * if it doesn't work, we don't add the diagnostics.
	*/

	diagnostics: Diagnostic[] = [];
	tokens: semanticTokenContainer;
	newSection?: SkriptSection;
	/**patterns parsed per hierarchy member */
	patternsParsed: [SkriptPatternCall, SkriptNestHierarchy][] = [];
	/**
	 * everything that has to change outside of this result, like adding a variable to a section.
	 * a line can be parsed in multiple ways, so these only get executed for the result which is used.
	 */
	acceptActions: (() => void)[] = [];
	constructor(tokens: semanticTokenContainer = new SemanticTokenLine()) {
		this.tokens = tokens;
	}
	//frequency [from][to]
	frequencyMatrix = new FrequencyMatrix();
}