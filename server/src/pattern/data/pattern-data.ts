import type { Location } from 'vscode-languageserver/browser';
import type { ReflectPatternContainerSection } from '../../skript/section/reflect/reflect-pattern-container-section';
import { SkriptTypeState } from "../../skript/storage/type/skript-type-state";
import { PatternType } from '../pattern-type';

export class PatternData {
	definitionLocation: Location;
	section?: ReflectPatternContainerSection;
	skriptPatternString: string;
	regexPatternString: string;
	expressionArguments: SkriptTypeState[];
	returnType: SkriptTypeState;
	argumentPositions: Location[] = [];
	patternType: PatternType = PatternType.effect;
	/**wether this is an event value, like 'player', at a place where no event provides it. using it is an error */
	isMissingEventValue = false;
	/**
	 *
	 * @param skriptPatternString
	 * @param regexPatternString
	 * @param definitionLocation
	 * @param patternType
	 * @param section
	 * @param expressionArguments
	 * @param argumentPositions
	 * @param resultType passed by reference!
	 */
	constructor(skriptPatternString: string, regexPatternString: string, definitionLocation: Location, patternType: PatternType, section?: ReflectPatternContainerSection, expressionArguments?: SkriptTypeState[], argumentPositions?: Location[], resultType?: SkriptTypeState) {
		this.skriptPatternString = skriptPatternString;
		this.regexPatternString = regexPatternString;
		this.definitionLocation = definitionLocation;
		this.section = section;
		this.expressionArguments = expressionArguments ?? [];
		this.argumentPositions = argumentPositions ?? [];
		this.patternType = patternType;
		this.returnType = resultType ?? new SkriptTypeState();
	}
}
/**
 * caution! typedata is just a patterndata
 */
export type TypeData = PatternData;