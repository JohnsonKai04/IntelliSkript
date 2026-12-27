import { PatternData } from "../../../pattern/data/pattern-data";
import { PatternType } from "../../../pattern/pattern-type";
import { TokenTypes } from '../../../token-types';
import { SkriptTypeState } from '../../storage/type/skript-type-state';
import { SkriptContext } from '../../validation/skript-context';
import { SkriptSectionGroup } from '../skript-section-group';
import { SkriptSection } from '../skript-section/skript-section';
import { ReflectPatternContainerSection } from './reflect-pattern-container-section';

export class ReflectEventSection extends ReflectPatternContainerSection {
	eventValues: PatternData[] = [];
	/**for example: damage, in 'event "damage":' */
	id: string;
	static override patternType: PatternType = PatternType.event;

	constructor(parent: SkriptSectionGroup, context: SkriptContext) {
		super(parent, context);
		this.id = /^event "(.*)"/.exec(context.currentString)?.[1] ?? "";
	}

	createSection(context: SkriptContext): SkriptSection | undefined {
		switch (context.currentString) {
			case "parse":
			case "check":
				return new SkriptSection(this, context);
		}

		return super.createSection(context);
	}
	processLine(context: SkriptContext): void {
		if (context.currentString.startsWith("event-values: ")) {
			let currentPosition = "event-values: ".length;
			context.addToken(TokenTypes.keyword, 0, "event-values: ".length);
			const valueStrings = context.currentString.substring(currentPosition).split(", ");
			//const unknownType = this.getTypeData("unknown");
			for (let i = 0; i < valueStrings.length; i++) {
				const eventValueType = this.parseType(context, currentPosition, valueStrings[i].length);
				if (eventValueType) {
					this.eventValues.push(new PatternData("[the] [event( |-)]]" + valueStrings[i], "(the )?(event( |-))?" + valueStrings[i], context.getLocation(currentPosition, valueStrings[i].length), PatternType.expression, this, [], [], new SkriptTypeState(eventValueType)));
				}
				currentPosition += valueStrings[i].length + ", ".length;
			}
		}
		else {
			return super.processLine(context);
		}
	}
}