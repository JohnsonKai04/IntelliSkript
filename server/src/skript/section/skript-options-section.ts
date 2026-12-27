import { TokenModifiers } from '../../token-modifiers';
import { TokenTypes } from '../../token-types';
import { SkriptContext } from '../validation/skript-context';
import { SkriptSection } from './skript-section/skript-section';
export class SkriptOptionsSection extends SkriptSection {
	processLine(context: SkriptContext): void {
		const colonIndex = context.currentString.indexOf(": ");
		if (colonIndex == -1) {
			context.addDiagnostic(0, context.currentString.length, "this is not an option");
		} else {
			context.addToken(TokenTypes.variable, 0, colonIndex, TokenModifiers.readonly, TokenModifiers.static, TokenModifiers.definition);
		}
	}
}