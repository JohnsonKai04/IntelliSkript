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
			for (const valueString of valueStrings) {
				const eventValueType = this.parseType(context, currentPosition, valueString.length);
				if (eventValueType) {
					const eventValue = new PatternData("[the] [event( |-)]" + valueString, "(the )?(event( |-))?" + valueString, context.getLocation(currentPosition, valueString.length), PatternType.expression, this, [], [], new SkriptTypeState(eventValueType));
					context.whenAccepted(() => this.eventValues.push(eventValue));
				}
				currentPosition += valueString.length + ", ".length;
			}
		}
		else {
			return super.processLine(context);
		}
	}
}