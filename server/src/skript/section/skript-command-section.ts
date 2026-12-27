import { PatternData } from "../../pattern/data/pattern-data";
import { PatternType } from "../../pattern/pattern-type";
import { Scope } from '../../pattern/scope';
import { SkriptPatternCall } from "../../pattern/skript-pattern";
import { TokenTypes } from '../../token-types';
import { SkriptTypeState } from '../storage/type/skript-type-state';
import { SkriptContext } from '../validation/skript-context';
import { SkriptSection } from "./skript-section/skript-section";

const sectionRegExp = /(aliases|executable by|prefix|usage|description|permission(?: message|)|cooldown(?: (?:message|bypass|storage))?)/;
export class SkriptCommandSection extends SkriptSection {
	scope: Scope;
	name = "";
	//context.currentString should be 'command /test <string> :: string' for example
	constructor(parent: SkriptSection, context: SkriptContext) {
		super(parent, context);
		this.scope = new Scope(parent.getScope());

		//get the "player" type, not the entity literal
		const playerType = super.getTypeData("player");
		const commandSenderData = this.getScope()?.getPatternMatch(new SkriptPatternCall("command sender", [PatternType.expression]))?.fullMatch.matchedPattern;
		if (playerType && commandSenderData) {
			this.scope.addPattern(new PatternData("[the] player", "(the )?player", commandSenderData.definitionLocation, PatternType.expression, undefined, [], [], new SkriptTypeState(playerType)));
		}

		//valid commands:
		// /?
		// //worldeditsizer [<integer>] [<integer>]
		const validCommandRegex = /^command \/*([^\s]+)( ((?! ).){1,})*$/;
		const result = validCommandRegex.exec(context.currentString);
		//extract arguments and their types from the current string

		const typeRegex = /<(.+?)>/g;
		let previousIndex = "command ".length;
		let argumentIndex = 1;
		for (const m of context.currentString.matchAll(typeRegex)) {
			const typeStart = m.index + 1;
			const typeEnd = typeStart + m[1].length;
			context.addToken(TokenTypes.pattern, previousIndex, typeStart - previousIndex);
			//parse types
			const parsedTypes = this.parseTypes(context, typeStart, m[1].length);
			this.scope.addPattern(new PatternData("arg[ument]( |-)" + argumentIndex, "arg(ument)?( |-)" + argumentIndex, context.getLocation(typeStart, m[1].length), PatternType.expression, undefined, [], [], parsedTypes));
			previousIndex = typeEnd;
			argumentIndex++;
		}
		context.addToken(TokenTypes.pattern, previousIndex);

		if (result == null) {
			context.addDiagnostic(0, context.currentString.length, "cannot recognize this command");
		}
		else {
			this.name = result[1];
		}
	}
	createSection(context: SkriptContext): SkriptSection | undefined {
		const regex = new RegExp(`^${sectionRegExp.source}$`);
		const result = regex.exec(context.currentString);

		if (result == null) {
			if (context.currentString == "trigger") {
				context.addToken(TokenTypes.keyword, 0, context.currentString.length);
			}
			else {
				context.addDiagnostic(0, context.currentString.length, "cannot recognize this section. make sure to put your code for the command in triggers");
				return undefined;
			}
		}
		else {
			context.addDiagnostic(0, context.currentString.length, "the " + context.currentString + " section has to be in one line. for example " + context.currentString + ": blahblahblah");
		}

		return new SkriptSection(this, context);
	}
	processLine(context: SkriptContext): void {
		const regex = new RegExp(`^${sectionRegExp.source}`);
		const result = regex.exec(context.currentString);
		if (result == null) {
			context.addDiagnostic(0, context.currentString.length, "make sure to put your code for the command in triggers");
		}
		else {
			context.addToken(TokenTypes.keyword, 0, result[0].length);
		}
	}
}
