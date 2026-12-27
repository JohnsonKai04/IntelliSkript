import { DiagnosticSeverity, Location } from 'vscode-languageserver/browser';
import { PatternData, TypeData } from '../../pattern/data/pattern-data';
import { PatternType } from '../../pattern/pattern-type';
import { Scope } from '../../pattern/scope';
import { TokenModifiers } from '../../token-modifiers';
import { TokenTypes } from '../../token-types';
import { SkriptVariable } from '../storage/skript-variable';
import { SkriptTypeState } from '../storage/type/skript-type-state';
import { SkriptContext } from '../validation/skript-context';
import { setMissingEventValues } from './missing-event-values';
import {
	SkriptSection
} from "./skript-section/skript-section";
export class SkriptFunction extends SkriptSection {
	//the name of this function
	name: string;
	/**local functions can only be used in the file they're defined in */
	isLocal: boolean;
	pattern: PatternData | undefined = undefined;
	scope: Scope;
	//context.currentString should be 'function example(a: string, b: number) :: string' for example
	constructor(parent: SkriptSection, context: SkriptContext) {
		super(parent, context);
		this.scope = new Scope(parent.getScope());
		setMissingEventValues(this, ["player", "victim", "attacker"], text =>
			`there is no '${text}' in a function, because functions don't have an event. add an argument to the function and use that instead, for example {_p}`);
		this.isLocal = context.currentString.startsWith("local ");
		const keywordLength = this.isLocal ? "local function ".length : "function ".length;
		const regex = /^(?:local )?function ([a-zA-Z0-9_]{1,})\((.*)\)(?:(?: *:: *| {1,}returns {1,})(.*?))?$/; // /function ([a-zA-Z0-9]{1,})\(.*)\) :: (.*)/;
		//(,|and|)){1,}\)
		const result = regex.exec(context.currentString);
		if (result == null) {
			context.addDiagnostic(0, context.currentString.length, "cannot recognize function", DiagnosticSeverity.Error, "IntelliSkript->Function->Unrecognized");
			this.name = "";
		}
		else {
			const argumentTypes: SkriptTypeState[] = [];
			const argumentPositions: Location[] = [];
			this.name = result[1];
			context.addToken(TokenTypes.function, keywordLength, this.name.length, TokenModifiers.definition);
			let regexPattern = this.name + '\\(';
			if (result[2].trim().length > 0) {
				const argumentIndex = keywordLength + result[1].length + "(".length;
				const specializedContext = context.push(argumentIndex, result[2].length);
				specializedContext.getHierarchy();
				const argumentStrings = specializedContext.splitHierarchically(/( )?,( )?/g); //result[2].split(/,|and/);


				for (const currentArgumentString of argumentStrings) {
					const variableDefinitionParts = currentArgumentString.text.split(":");
					if (variableDefinitionParts.length == 2) {
						const variableName = "_" + variableDefinitionParts[0].trim();
						const noSpaceResult = /(?! )/.exec(variableDefinitionParts[1]);
						if (noSpaceResult) {
							const typeStartPosition = currentArgumentString.index + variableDefinitionParts[0].length + ":".length + noSpaceResult.index;
							/**where the arguments are located */
							const loc = specializedContext.getLocation(currentArgumentString.index, variableDefinitionParts[0].trim().length);
							const initialType = this.parseTypes(specializedContext, typeStartPosition, variableDefinitionParts[1].trim().length);
							if (argumentTypes.length) regexPattern += ','
							argumentTypes.push(initialType);
							argumentPositions.push(loc);
							regexPattern += '%'
							this.definedVariables.push(new SkriptVariable(loc, variableName, true));
							specializedContext.addToken(TokenTypes.parameter, currentArgumentString.index, variableDefinitionParts[0].trim().length);
						}
					}
					else {
						specializedContext.addDiagnostic(currentArgumentString.index, currentArgumentString.text.length, "unrecognized function argument (no \":\" found)");
					}
				}
			}
			let returnTypes: TypeData[] = [];
			if (result[3]) {
				const returnTypeIndex = context.currentString.length - result[3].length;
				const returnType = this.parseType(context, returnTypeIndex);
				if (returnType) returnTypes.push(returnType);
			}
			regexPattern += '\\)';
			this.parent?.scope?.functions.set(this.name, this);
			this.pattern = new PatternData(regexPattern, regexPattern, context.getLocation(), returnTypes.length ? PatternType.expression : PatternType.effect, undefined, argumentTypes, argumentPositions, new SkriptTypeState(...returnTypes));
		}
	}
}
