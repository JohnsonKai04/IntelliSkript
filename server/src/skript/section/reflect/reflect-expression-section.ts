import { TokenTypes } from '../../../token-types';
import { SkriptContext } from '../../validation/skript-context';
import { SkriptSection } from '../skript-section/skript-section';
import { ReflectPatternContainerSection } from './reflect-pattern-container-section';
/**the sections an expression can have, except for the patterns */
const expressionSections = ["get", "set", "add", "delete", "reset", "remove", "remove all", "usable in", "parse"];

export class ReflectExpressionSection extends ReflectPatternContainerSection {
	/**wether a line which uses this expression can have a section below it, like: set {_x} to a potion effect of speed: */
	isSectionExpression = false;
	createSection(context: SkriptContext): SkriptSection | undefined {
		const isSetter = context.currentString.startsWith("set ");
		if (!isSetter && !expressionSections.includes(context.currentString)) {
			return super.createSection(context);
		}
		//set %type%
		if (isSetter) {
			this.parseType(context, "set ".length);
		}
		context.addToken(TokenTypes.keyword, 0, isSetter ? "set ".length : undefined);
		return new SkriptSection(this, context);
	}
	processLine(context: SkriptContext): void {
		if (context.currentString.startsWith("return type: ")) {
			context.addToken(TokenTypes.keyword, 0, "return type: ".length);
			const parsedType = this.parseType(context, "return type: ".length) ?? this.getTypeData("object");
			if (parsedType) {
				context.whenAccepted(() => this.returnType.possibleTypes.push(parsedType));
			}
		}
		else if (context.currentString.startsWith("loop of: ")) {
			context.addToken(TokenTypes.keyword, 0, "loop of: ".length);
			//TODO: incorporate loop type
			this.parseType(context, "loop of: ".length);
		}
		else if (context.currentString == "section: true") {
			context.addToken(TokenTypes.keyword);
			context.whenAccepted(() => this.isSectionExpression = true);
		}
		else {
			super.processLine(context);
		}

	}
	override addPattern(context: SkriptContext): void {
		const p = this.parsePattern(context);
		if (p) {
			context.whenAccepted(() => this.patterns.push(p));
		}
	}
	override finish(context: SkriptContext): void {
		if (this.returnType.possibleTypes.length == 0) {
			const unknownData = this.getTypeData("unknown");
			if (unknownData) {
				this.returnType.possibleTypes.push(unknownData);
			}
		}
		super.finish(context);
	}
}