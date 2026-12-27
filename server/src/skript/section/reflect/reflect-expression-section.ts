import { TokenTypes } from '../../../token-types';
import { SkriptContext } from '../../validation/skript-context';
import { SkriptSection } from '../skript-section/skript-section';
import { ReflectPatternContainerSection } from './reflect-pattern-container-section';
export class ReflectExpressionSection extends ReflectPatternContainerSection {
	//set y to x
	hasGet = false;
	//set x to y
	hasSet = false;
	//add y to x
	hasAdd = false;
	//remove y from x
	hasRemove = false;
	//delete x
	hasDelete = false;
	//reset x
	hasReset = false;
	//delete x::*
	hasRemoveAll = false;
	/**wether a line which uses this expression can have a section below it, like: set {_x} to a potion effect of speed: */
	isSectionExpression = false;
	createSection(context: SkriptContext): SkriptSection | undefined {
		let recognized = true;
		let keywordEnd = context.currentString.length;
		switch (context.currentString) {
			case "get": this.hasGet = true; break;
			case "set": this.hasSet = true; break;
			case "add": this.hasAdd = true; break;
			case "delete": this.hasDelete = true; break;
			case "reset": this.hasReset = true; break;
			case "remove": this.hasRemove = true; break;
			case "remove all": this.hasRemoveAll = true; break;
			//TODO: parse
			case "usable in": break;
			case "parse": break;
			//set %type%
			default: if (context.currentString.startsWith("set ")) {
				this.parseType(context, 'set '.length);
				this.hasSet = true;
				keywordEnd = 'set '.length;
			}
			else recognized = false;
		}

		if (recognized) {
			context.addToken(TokenTypes.keyword, 0, keywordEnd);
			return new SkriptSection(this, context);
		}
		else
			return super.createSection(context);
	}
	processLine(context: SkriptContext): void {
		if (context.currentString.startsWith("return type: ")) {
			context.addToken(TokenTypes.keyword, 0, "return type: ".length);
			let parsedType = this.parseType(context, "return type: ".length) ?? this.getTypeData("object");
			if (parsedType) {
				this.returnType.possibleTypes.push(parsedType);
			}
		}
		else if (context.currentString.startsWith("loop of: ")) {
			context.addToken(TokenTypes.keyword, 0, "loop of: ".length);
			let parsedType = this.parseType(context, "loop of: ".length) ?? this.getTypeData("object");
			//TODO: incorporate loop type
		}
		else if (context.currentString == "section: true") {
			context.addToken(TokenTypes.keyword);
			this.isSectionExpression = true;
		}
		else super.processLine(context);

	}
	override addPattern(context: SkriptContext): void {
		const p = this.parsePattern(context);
		if (p) {
			this.patterns.push(p);
			//add delete, set,
		}
	}
	override finish(context: SkriptContext): void {
		if (this.returnType.possibleTypes.length == 0) {
			const unknownData = this.getTypeData("unknown");
			if (unknownData)
				this.returnType.possibleTypes.push(unknownData);
		}
		super.finish(context);
	}
}