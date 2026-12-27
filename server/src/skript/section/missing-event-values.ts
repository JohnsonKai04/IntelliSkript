import { PatternData } from '../../pattern/data/pattern-data';
import { PatternType } from '../../pattern/pattern-type';
import { SkriptTypeState } from '../storage/type/skript-type-state';
import type { SkriptSection } from './skript-section/skript-section';

/**expressions which only exist in certain events */
const eventValues = {
	player: { type: "player", pattern: "[the] [event-]player", regExp: "(the )?(event( |-))?player" },
	victim: { type: "entity", pattern: "[the] (attacked|damaged|victim) [(player|entity)]", regExp: "(the )?(attacked|damaged|victim)( (player|entity))?" },
	attacker: { type: "entity", pattern: "[the] (attacker|damager)", regExp: "(the )?(attacker|damager)" }
};

export interface MissingEventValues {
	/**matches the text of every missing event value */
	regExp: RegExp;
	getMessage: (text: string) => string;
}

/**
 * using these event values in this section will be an error.
 * they get added to the scope of the section, because they could be seen as something else otherwise. 'player' is an entity type too, for example.
 */
export function setMissingEventValues(section: SkriptSection, names: (keyof typeof eventValues)[], getMessage: (text: string) => string): void {
	if (!names.length) {
		return;
	}
	for (const name of names) {
		const { type, pattern, regExp } = eventValues[name];
		const typeData = section.getTypeData(type);
		if (!typeData) {
			continue;
		}
		const patternData = new PatternData(pattern, regExp, typeData.definitionLocation, PatternType.expression, undefined, [], [], new SkriptTypeState(typeData));
		patternData.isMissingEventValue = true;
		section.scope?.addPattern(patternData);
	}
	section.missingEventValues = {
		regExp: new RegExp(`(?<![\\w-])(?:${names.map(name => eventValues[name].regExp).join('|')})(?![\\w-])`, 'g'),
		getMessage
	};
}
