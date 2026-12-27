import { DiagnosticSeverity, integer, Location } from 'vscode-languageserver/browser';
import { SkriptNestHierarchy } from '../../../nesting/skript-nest-hierarchy';
import { PatternData, TypeData } from '../../../pattern/data/pattern-data';
import { PatternType } from "../../../pattern/pattern-type";
import { SkriptPatternCall } from '../../../pattern/skript-pattern';
import { TokenModifiers } from '../../../token-modifiers';
import { TokenTypes } from '../../../token-types';
import type { ReflectExpressionSection } from '../reflect/reflect-expression-section';
import { SkriptVariable } from '../../storage/skript-variable';
import { SkriptTypeState } from '../../storage/type/skript-type-state';
import { SkriptContext } from '../../validation/skript-context';
import type { MissingEventValues } from '../missing-event-values';
import { SkriptSectionGroup } from '../skript-section-group';
import { TransformedPattern } from './pattern-to-line-transform';
/**the code of the error which is shown when an event value is used at a place without an event */
export const missingEventValueCode = "IntelliSkript->Event Value->Missing";
/**sections which run in the same event as the code around them. other sections, like click callbacks, could provide their own player */
const sameEventSectionRegExp = /^(?:(?:else|then|filter|catch|loop|case|switch)\b|\(for |\(default |\[do\] while|while |\[parse\] if|\[async\] \(run\|execute\)|<\.\+>)/;
/**the text in front of a type which something gets compared with or converted to, like in: {_entity} is a zombie or player*/
const comparedTypeStartRegExp = /(?:\b(?:is|are)(?:n't)?(?: not| neither)?|=|\bparsed as)(?: (?:.*(?:,| or| nor| and) )?(?:an? )?)$/;
//const variablePattern = /\{(.*)\}/g;
//IMPORT BELOW TO AVOID CIRCULAR DEPENDENCIES

//declare class SkriptConditionSection extends SkriptSection {
//	constructor(parent: SkriptSection, context: SkriptContext);
//}
//declare function createBasicSection(context: SkriptContext, parentSection: SkriptSection): SkriptSection;
export class SkriptSection extends SkriptSectionGroup {
	static readonly patternType: PatternType = PatternType.condition;
	startLine: number;
	endLine: number;
	override children: SkriptSection[] = [];
	/**wether the code in this section could run in another event than the code around it */
	canHaveOwnEvent = false;
	/**the event values which can't be used in this section, like 'player' in a function */
	missingEventValues?: MissingEventValues;

	constructor(parent: SkriptSectionGroup, context?: SkriptContext) {
		super(parent);
		this.startLine = context?.currentLine ?? 0;
		this.endLine = this.startLine;
	}

	/**
	 * this function will be called when the full section is parsed. it's used to add the patterns of pattern container sections, for example
	 */
	finish(_context: SkriptContext) {

	}

	//go up first, then iterate downwards
	override getVariableByName(name: string): SkriptVariable | undefined {
		for (const variable of this.definedVariables) {
			if (variable.overlap(name))//regexes overlap, could be the same variable
			{
				return variable;
			}
		}
		if (this.parent != undefined) {
			return this.parent.getVariableByName(name);
		}
		return undefined;
	}

	addVariableReference(referenceLocation: Location, name: string): SkriptVariable {
		const existingVariable = this.getVariableByName(name);
		if (existingVariable) {
			return existingVariable;
		}
		else {
			const newVariable = new SkriptVariable(referenceLocation, name);
			this.definedVariables.push(newVariable);
			return newVariable;
		}
	}

	getTypeData(typeName: string): TypeData | undefined {
		return this.getScope()?.getPatternMatch(new SkriptPatternCall(typeName, [PatternType.type]))?.fullMatch.matchedPattern;
	}
	getParentSection(): SkriptSection | undefined {
		return this.parent && this.parent instanceof SkriptSection ?
			this.parent :
			undefined;
	}

	/**expects start and length! */
	parseType(context: SkriptContext, start = 0, length = context.currentString.length - start): TypeData | undefined {
		const data = this.getTypeData(context.currentString.substring(start, start + length));
		if (data) {
			context.addPatternMatch(data, start, start + length);
		}
		else {
			context.addDiagnostic(start, length, "cannot recognize type", DiagnosticSeverity.Error);
		}
		context.addToken(TokenTypes.type, start, length, ...(data ? [] : [TokenModifiers.deprecated]));
		return data;
	}

	/**will add a type token! */
	parseTypes(context: SkriptContext, start = 0, length = context.currentString.length - start): SkriptTypeState {
		const str = context.currentString.substring(start, start + length);
		const result = new SkriptTypeState();
		let parts: string[];
		let currentPosition = start;
		if (str[0] == '*') {
			result.staticOnly = true;
			currentPosition++;
			parts = str.substring(1).split('/');
		}
		else if (str[0] == '-') {
			result.canBeEmpty = true;
			currentPosition++;
			parts = str.substring(1).split('/');
		}
		else {
			parts = str.split('/');
		}
		for (let i = 0; i < parts.length; currentPosition += (parts[i].length + '/'.length), i++) {
			const modifiers: TokenModifiers[] = [];
			let typePattern: TypeData | undefined;
			if (parts[i].endsWith('s')) {
				const singleType = parts[i].substring(0, parts[i].length - 1);
				typePattern = this.getTypeData(singleType);
				if (typePattern) {
					result.isArray = true;
				}
			}
			if (!typePattern)
				typePattern = this.getTypeData(parts[i]);
			//error 'type not recognized' has been added by the getPatternData function already

			if (typePattern) {
				result.possibleTypes.push(typePattern);
				context.addPatternMatch(typePattern, currentPosition, currentPosition + parts[i].length);
			} else
				modifiers.push(TokenModifiers.deprecated);

			context.addToken(TokenTypes.type, currentPosition, parts[i].length, ...modifiers);
			//else {
			//	//error 'type not recognized' has been added by the getPatternData function already
			//	return undefined;
			//}
		}
		return result;
	}

	/**
	 *
	 * @param context
	 * @param pattern
	 * @param match
	 * @param matchPatternStart the start of the match, relative to the pattern
	 * @param matchPatternEnd the end of the match, relative to the pattern
	 */
	private tokenizeMatch(context: SkriptContext, pattern: TransformedPattern, match: PatternData, matchPatternStart: integer = 0, matchPatternEnd: integer = pattern.pattern.length) {
		//a comparison, like 'a is b', can be used as expression too, but it should look the same everywhere
		const patternType = match.skriptPatternString == '%object% (is|=) %object%' ? PatternType.condition :
			//sections look like effects
			match.patternType == PatternType.section ? PatternType.effect : match.patternType;
		const tokenType: TokenTypes = TokenTypes[PatternType[patternType] as keyof typeof TokenTypes];//match.section instanceof SkriptPropertySection ?

		/**the point in the pattern to start tokenizing from. will move to the end of submatches if there are any*/
		let tokenizeFrom = matchPatternStart;
		/**the last found position of a '%' */
		let subMatchPatternPos = -1;

		while (true) {
			// send % to % parsed as % <-- match for '% parsed as %'
			// add tokens for each part of the pattern that wasn't replaced already (aka passed as '%')
			// tokenize ' parsed as '
			// start = 10

			//we can't just use the keypoints, because we'll never know if we will replace something else using keypoints, or if a submatch was of length 1.
			//so instead, let's tokenize everything which isn't a '%'
			subMatchPatternPos = pattern.pattern.indexOf('%', subMatchPatternPos + 1);
			//there is no new submatch within our reach
			if (subMatchPatternPos == -1 || subMatchPatternPos > matchPatternEnd) break;
			const tokenLength = subMatchPatternPos - tokenizeFrom;
			if (tokenLength >= 0) {
				const subMatchLinePos = pattern.getLinePos(subMatchPatternPos);
				if (context.currentString[subMatchLinePos] != '%') {
					//this is not a real, but a replaced '%'
					if (tokenLength > 0) {
						//tokenize the submatch
						context.addToken(tokenType, pattern.getLinePos(tokenizeFrom), tokenLength);
					}
					tokenizeFrom = subMatchPatternPos + 1;
				}
			}
		}
		if (matchPatternEnd > tokenizeFrom)
			//finally, tokenize the part of the match that wasn't tokenized yet
			context.addToken(tokenType, pattern.getLinePos(tokenizeFrom), matchPatternEnd - tokenizeFrom);
	}

	/**the event values which don't exist here */
	private getMissingEventValues(): MissingEventValues | undefined {
		if (this.canHaveOwnEvent) return undefined;
		return this.missingEventValues ?? this.getParentSection()?.getMissingEventValues();
	}

	/**
	 * adds an error for every event value which doesn't exist here, like 'player' in a function.
	 * 'player' is a type too, and types are accepted everywhere. so we check for each 'player' if the text can be matched using it as event value.
	 * @param offset the start of the text of this call, relative to the pattern
	 */
	private checkEventValues(context: SkriptContext, pattern: TransformedPattern, call: SkriptPatternCall, offset = 0) {
		const missingEventValues = this.getMissingEventValues();
		if (!missingEventValues) return;
		for (const { index, 0: text } of call.pattern.matchAll(missingEventValues.regExp)) {
			//in '{_entity} is player' or '"name" parsed as player', player is a type. in '{_entity} is player's pet' it isn't
			const isType = comparedTypeStartRegExp.test(call.pattern.substring(0, index)) && call.pattern[index + text.length] != "'";
			if (isType && text == 'player') continue;
			//'the' can be a part of the pattern around the event value
			const isEventValue = (match: PatternMatch) => match.matchedPattern.isMissingEventValue && match.start >= index && match.end == index + text.length;
			const usesEventValue = (match: PatternMatch): boolean => isEventValue(match) || match.children.some(usesEventValue);
			if (!this.getScope()?.getPatternMatch(call, usesEventValue)) continue;
			context.addDiagnostic(pattern.getLinePos(offset + index), text.length, missingEventValues.getMessage(text), DiagnosticSeverity.Error, missingEventValueCode);
		}
	}

	/**visualizes matches recursively */
	private visualizeMatch(context: SkriptContext, pattern: TransformedPattern, currentMatch: PatternMatch) {
		let currentPatternPos = currentMatch.start;
		//don't include the space next to a submatch in the token
		const getSeparatorWidth = (position: number) => pattern.pattern[position] == ' ' ? 1 : 0;
		for (const subMatch of currentMatch.children) {
			const segmentEnd = subMatch.start - getSeparatorWidth(subMatch.start - 1);
			const distance = segmentEnd - currentPatternPos;
			if (distance > 0) {
				this.tokenizeMatch(context, pattern, currentMatch.matchedPattern, currentPatternPos, segmentEnd);
			}
			this.visualizeMatch(context, pattern, subMatch);
			currentPatternPos = subMatch.end + getSeparatorWidth(subMatch.end);
		}
		const distance = currentMatch.end - currentPatternPos;
		if (distance > 0) {
			this.tokenizeMatch(context, pattern, currentMatch.matchedPattern, currentPatternPos, currentMatch.end);
		}
		context.addPatternMatch(currentMatch.matchedPattern, pattern.getLinePos(currentMatch.start), pattern.getLinePos(currentMatch.end));
	}

	/**
	 * every argument of a function call is an expression by itself.
	 * the first argument is a part of the '(' node, the other arguments have their own ',' node.
	 */
	private detectFunctionArgument(context: SkriptContext, pattern: TransformedPattern, patternArguments: SkriptTypeState[]) {
		const argument = pattern.pattern.split(',')[0];
		const text = argument.trim();
		//strings, variables and other functions are tokenized already
		if (!text || text == '%') return;
		const call = new SkriptPatternCall(text, [PatternType.expression], patternArguments);
		const matchResult = this.getScope()?.getPatternMatch(call);
		if (matchResult) {
			this.visualizeMatch(context, pattern, matchResult.fullMatch.cloneWithOffset(argument.indexOf(text)));
			this.checkEventValues(context, pattern, call, argument.indexOf(text));
		}
	}

	/**wether an expression which can have a section below it, like 'a potion effect of speed', is used somewhere in this match */
	private usesSectionExpression(match: PatternMatch): boolean {
		return (match.matchedPattern.section as ReflectExpressionSection | undefined)?.isSectionExpression === true ||
			match.children.some(child => this.usesSectionExpression(child));
	}

	//detect patterns like a [b | c]
	//return value: a type. basically, it will convert each subpattern into a result type (a %)
	detectPatternsRecursively(context: SkriptContext, mainPatternTypes: PatternType[] = [PatternType.section, PatternType.effect, PatternType.condition], isTopNode = true, currentNode: SkriptNestHierarchy = context.getHierarchy(true), isFunctionCall = false): { detectedPattern: PatternData | undefined } {
		let foundPattern: PatternData | undefined;
		const mergedPatternArguments: Map<number, SkriptTypeState> = new Map<number, SkriptTypeState>();
		//const currentNode = isTopNode ? context.createHierarchy(isTopNode) : context.hierarchy;

		//this transform will make errors and go-to-definition links appear at the right place
		const pattern = new TransformedPattern(context.currentString);

		//number types are defined too and just return 'number'. the only thing we're doing here is coloring the numbers differently.
		//detect numbers (like '2') and convert them to types (%)
		//const convertLiteralsToSymbols = ((lineStart: number, lineEnd: number) => {
		//	let m: RegExpMatchArray | null;
		//	const numberGlobalRegExp = new RegExp(IntelliSkriptConstants.NumberRegExp, "g");
		//	//let outString = '';
		//	//let lastPosition: integer = 0;
		//	while ((m = numberGlobalRegExp.exec(context.currentString.substring(lineStart, lineEnd)))) {
		//		//for the debugger
		//		if (m.index !== undefined) {
		//
		//			const numberData = this.getTypeData("number");
		//			if (numberData) {
		//				mergedPatternArguments.set(m.index, new SkriptTypeState(numberData));
		//				context.addToken(TokenTypes.number, pattern.getLinePos(lineStart + m.index), m[0].length);
		//			}
		//			pattern.replace(lineStart + m.index, lineStart + m.index + m[0].length);
		//			//replace with '%'
		//			//outString += input.substring(lastPosition, m.index) + '%';
		//			//pattern.keypoints.push({ patternPos: outString.length + m.index, linePos: start + m.index })
		//		}
		//	}
		//	//const booleanGlobalRegExp = new RegExp(IntelliSkriptConstants.BooleanRegExp, "g");
		//	//while ((m = booleanGlobalRegExp.exec(input))) {
		//	//	patternArguments.set(m.index, new SkriptTypeState(this.getTypeData("boolean")));
		//	//	context.addToken(TokenTypes.enum, start + m.index, m[0].length);
		//	//}
		//
		//	//const result = input.replace(numberGlobalRegExp, '%');
		//	//result = result.replace(booleanGlobalRegExp, '%');
		//	//return result;
		//});

		//loop over sentence and try to replace as much as possible
		//add the change value to {_test} -> add the change value to % -> add % to %

		//const results: TypeData[] = [];
		const childResultList: PatternData[] = new Array(currentNode.children.length);

		//first: process all child nodes
		for (let i = 0; i < currentNode.children.length; i++) {
			//for (const currentChild of currentNode.children) {
			const nodeToClone = currentNode.children[i];
			//make the hierarchy relative to the node
			const offsetNode = nodeToClone.cloneWithOffset(-nodeToClone.start);

			const childResults = this.detectPatternsRecursively(context.push(nodeToClone.start, nodeToClone.end - nodeToClone.start), [PatternType.expression], false, offsetNode,
				//name(argument, argument)
				nodeToClone.delimiter == ',' ? isFunctionCall :
					nodeToClone.delimiter == '(' && /[a-zA-Z0-9_]/.test(context.currentString[nodeToClone.start - 2] ?? ''));
			if (childResults.detectedPattern)
				childResultList[i] = childResults.detectedPattern;

		}
		//then process main node
		//will also return true if currentNode.character is ''
		if ('%(,'.includes(currentNode.delimiter)) {
			//let mergedPattern = '';
			//the position in the pattern
			//let currentPosition = currentNode.start;

			//pattern = pattern.replace(/\{.*\}/g, '%');

			for (let i = 0; i < currentNode.children.length; i++) {
				const child = currentNode.children[i];
				if ('"{('.includes(child.delimiter)) {//string or variable
					let typeToReplace: SkriptTypeState | undefined;
					if (child.delimiter == '(') {
						//check if this is a function first: the argument of 'round(5)' is a valid expression by itself too
						//search to the left (to where the name would end)
						const functionNameRegex = /(?:([a-zA-Z_]{1,})\.)?([a-zA-Z_][a-zA-Z0-9_]{1,})$/g;
						const functionNameEnd = child.start - 1;
						let match;
						if (match = functionNameRegex.exec(context.currentString.substring(0, functionNameEnd))) {
							const javaClass = match[1];
							const functionName = match[2];
							let functionPatternData = undefined;
							let returnTypeData = new SkriptTypeState();
							const functionCallStart = functionNameEnd - functionName.length;
							let isKnownFunction = true;
							//TODO: search for functions
							if (javaClass) {
								context.addToken(TokenTypes.namespace, match.index, javaClass.length);

								let unKnownData = this.getTypeData("javaobject");
								if (unKnownData) returnTypeData.possibleTypes.push(unKnownData);
							}
							else {
								let matchingFunction = this.getScope()?.getMatchingFunction(functionName);
								functionPatternData = matchingFunction?.pattern;
								if (functionPatternData) {
									returnTypeData = functionPatternData.returnType;
									context.addPatternMatch(functionPatternData, functionCallStart, child.end + 1);
								}
								else {
									//the function is probably defined later on, or in a file which gets validated after this one.
									//it could return anything.
									const unknownData = this.getTypeData("unknown");
									if (unknownData) returnTypeData = new SkriptTypeState(unknownData);
									//methods, java constructors and names we only matched partially (because of special characters) aren't skript functions
									if (!/(?:[\p{L}\p{N}_.]|\bnew )$/u.test(context.currentString.substring(0, functionCallStart))
										&& !context.currentSkriptFile.canUseFunction(functionName)) {
										isKnownFunction = false;
										context.addDiagnostic(functionCallStart, functionName.length, `can't find a function named '${functionName}'`, DiagnosticSeverity.Hint, "IntelliSkript->Function->Not Found");
									}
								}
							}
							//don't make functions which don't exist look like real functions
							if (isKnownFunction)
								context.addToken(TokenTypes.function, functionCallStart, functionName.length);
							pattern.replace(match.index, child.end + 1);
							mergedPatternArguments.set(child.start, returnTypeData);
							continue;
						}
						if (childResultList[i])
							typeToReplace = childResultList[i].returnType;
					}
					else if (child.delimiter == '{') {
						//variable
						this.addVariableReference(context.getLocation(child.start, child.end - child.start), context.currentString.substring(child.start, child.end));
						//context.addToken(variable.isParameter ? TokenTypes.parameter : TokenTypes.variable, child.start, child.end - child.start);

					}
					else if (child.delimiter == '"') {
						const stringData = this.getTypeData("string");
						if (stringData)
							typeToReplace = new SkriptTypeState(stringData);
					}
					if (!typeToReplace) {
						const objectData = this.getTypeData("unknown");
						if (objectData) {
							typeToReplace = new SkriptTypeState(objectData);
						}
					}
					if (typeToReplace)
						mergedPatternArguments.set(child.start, typeToReplace);

					//convertLiteralsToSymbols(currentPosition, child.start);
					pattern.replace(child.start - 1, child.end + 1);
					//currentPosition = child.end + 1;
				}
			}
			//convertLiteralsToSymbols(currentPosition, currentNode.end);
			//now the merged pattern is complete.
			// example:
			// set {_belowLocation} to location of event-block
			// becomes:
			// set % to location of event-block



			//pattern arguments sorted by key (their offset)
			let currentPatternArguments = Array.from(mergedPatternArguments.entries()).
				sort(([keyA], [keyB]) => keyA - keyB).//sort
				map(([, value]) => value);//erase keys

			if (currentNode.delimiter == ',' || (isFunctionCall && pattern.pattern.includes(','))) {
				if (isFunctionCall)
					this.detectFunctionArgument(context, pattern, currentPatternArguments);
			}
			else if (
				((currentPatternArguments.length == 1 && pattern.pattern.length == 1) ||
					//a list of values, like in: loop "a", "b" and "c":
					(isTopNode && mainPatternTypes[0] == PatternType.expression && /^%(?:(?:,? (?:and|or|nor) |, ?)%)+$/.test(pattern.pattern))) &&
				//this pattern is just '%'
				(!isTopNode //we should pass it to the pattern detector above
					|| mainPatternTypes.includes(PatternType.effect) || mainPatternTypes.includes(PatternType.expression))//we don't have to evaluate anything
			) {

			}
			else {
				let doubleSpacesRegex = /(?:\s{2,}|[^\S ])/g;
				let nonWhiteSpaceMatchArray;
				while (nonWhiteSpaceMatchArray = doubleSpacesRegex.exec(pattern.pattern)) {
					let start = pattern.getLinePos(nonWhiteSpaceMatchArray.index);
					context.addDiagnostic(start, pattern.getLinePos(nonWhiteSpaceMatchArray.index + nonWhiteSpaceMatchArray[0].length) - start, 'Expected a single space here', DiagnosticSeverity.Warning, "IntelliSkript->Pattern->WhiteSpace");
				}
				let matchResult = undefined;
				const call = new SkriptPatternCall(pattern.pattern, mainPatternTypes, currentPatternArguments);
				context.parseResult.patternsParsed.push([call, currentNode.cloneWithOffset(context.currentPosition)]);

				//pass pattern by reference
				matchResult = this.getScope()?.getPatternMatch(call);// context, mainPatternType, pattern, currentPatternArguments);

				if (!matchResult && isTopNode && mainPatternTypes.includes(PatternType.section) && !mainPatternTypes.includes(PatternType.effect)) {
					//an effect can only have a colon behind it when it uses a section expression
					matchResult = this.getScope()?.getPatternMatch(new SkriptPatternCall(pattern.pattern, [PatternType.effect], currentPatternArguments),
						match => this.usesSectionExpression(match));
				}

				if (matchResult) {
					foundPattern = matchResult.fullMatch.matchedPattern;
					this.visualizeMatch(context, pattern, matchResult.fullMatch);
					this.checkEventValues(context, pattern, matchResult.patternCall);
					context.parseResult.frequencyMatrix.addPassedNodes(matchResult.nodesPassed);
				}
				if (!matchResult && isTopNode) {
					context.addDiagnostic(currentNode.start, currentNode.end - currentNode.start, "can't understand this line (pattern detection is a work in progress. please report on discord)", DiagnosticSeverity.Hint, "IntelliSkript->Pattern");
				}
			}
		}
		//won't pass for '' because it's being handled above
		else if ('"{'.includes(currentNode.delimiter)) {
			const borderSize = currentNode.delimiter == '"' ? 1 : 0;
			const tokenType = currentNode.delimiter == '"' ? TokenTypes.string : TokenTypes.variable;
			let formatCodes: TokenModifiers[] = [];
			let colorCode: TokenModifiers[] = [];

			//just tokenize around the already processed child nodes
			let currentPosition = currentNode.start - borderSize;

			/**start to end!*/
			const tokenize = (start: integer, end: integer) => {
				if (currentNode.delimiter == '{') {
					context.addToken(tokenType, start, end - start);
				}
				else {
					//string
					//process string and read all bukkit color / format codes
					let lastIndex = start;
					for (let index = start; index < end; index++) {
						const currentChar = context.currentString[index];
						if (currentChar == '&' && index + 1 < end) {
							let nextChar = context.currentString[index + 1];
							if (/[0-9a-fl-or]/.test(nextChar)) {
								if (index > lastIndex) {
									context.addToken(tokenType, lastIndex, index - lastIndex, ...formatCodes, ...colorCode);
									lastIndex = index;
								}
								if (nextChar == 'r') {
									formatCodes = [];
									colorCode = [];
								}
								else {
									//we guarantee the compiler that it's one of the token modifiers
									const newModifier = TokenModifiers[("bukkit_" + nextChar) as keyof typeof TokenModifiers];
									if (/[0-9a-f]/.test(nextChar)) {
										//reset format codes, like in minecraft java edition.
										formatCodes = [];
										//prevent multiple color code modifiers
										colorCode = [newModifier];
									}
									else {
										if (!formatCodes.includes(newModifier)) {
											//prevent duplicate format codes
											formatCodes.push(newModifier);
										}
									}
								}
							}
						}
						//double #
						else if (currentChar == "#" && context.currentString[index + 1] == "#") {
							context.addDiagnostic(index, 2, "double #s don't get replaced to single #s anymore", DiagnosticSeverity.Warning, "IntelliSkript->Nest->Double Hashtags");
						}
					}
					//we can guarantee there will be something to tokenize here, at least 3 tokens (when the string ends with &c" )
					context.addToken(tokenType, lastIndex, end - lastIndex, ...formatCodes, ...colorCode);
				}
			}

			for (let i = 0; i < currentNode.children.length; i++) {
				{
					//we don't have to do anything with the results of the children (the %%'es)
					const child = currentNode.children[i];
					tokenize(currentPosition, child.start);
					currentPosition = child.end;
				}
			}
			tokenize(currentPosition, currentNode.end + borderSize);
		}
		return { detectedPattern: foundPattern };
	}

	processLine(context: SkriptContext): void {

		//let p: RegExpExecArray | null;
		//detect all variables in this line and create a hierarchy of for example opening and closing braces:
		// hi[er(ar|ch)]y
		this.detectPatternsRecursively(context);
		//const results = this.detectPatternsRecursively(context, context.hierarchy);
		////start fitting all the results in a hierarchy
		//if (results.length) {
		//	const h = new SkriptPatternMatchHierarchy(0, context.currentString.length);
		//	for (const result of results) {
		//		//this method assumes that nodes don't overlap
		//		const parentNode = h.getDeepestChildNodeAt(result.start);
		//		parentNode.children.push(result);
		//	}
		//	context.currentSkriptFile?.matches.children.push(h);
		//}


	}
	createSection(context: SkriptContext): SkriptSection | undefined {
		const checkPattern = /check \[(?!\()/g;
		let p: RegExpExecArray | null;
		//let isIfStatement = false;
		while ((p = checkPattern.exec(context.currentString))) {
			const braceEndIndex = p.index + "check [".length;
			const node = context.hierarchy?.getChildNodeAt(braceEndIndex); // without the brace because we need to check the brace
			if (node && node.start == braceEndIndex) {
				context.addDiagnostic(
					p.index + "check [".length,
					node.end - node.start,
					`add braces around here to increase skript(re) load performance`, DiagnosticSeverity.Information, "IntelliSkript->Performance->Braces->Lambda");
				//isIfStatement = true;
			}
		}


		if (context.currentString.startsWith("loop ")) {
			context.addToken(TokenTypes.keyword, 0, "loop ".length);
			return new SkriptLoopSection(this, context.push("loop ".length));
		}
		let section = new SkriptConditionSection(this, context);
		const ifStatementStartPatterns: string[] = ['if ', 'else if ', 'parse if ', 'else parse if ', 'while ', 'do while '];
		for (const pattern of ifStatementStartPatterns) {
			if (context.currentString.startsWith(pattern)) {
				context.addToken(TokenTypes.keyword, 0, pattern.length);
				section.detectPatternsRecursively(context.push(pattern.length), [PatternType.condition]);
				return section;
			}
		}
		if (context.currentString == 'else') {
			context.addToken(TokenTypes.keyword, 0, 'else'.length);
		}
		else {
			//effects can't have a colon behind them, unless they use a section expression.
			//effects which can, like 'spawn', are defined as section too
			const result = section.detectPatternsRecursively(context, [PatternType.section, PatternType.condition]);
			if (!result.detectedPattern) return undefined;
			section.canHaveOwnEvent = result.detectedPattern.patternType == PatternType.section && !sameEventSectionRegExp.test(result.detectedPattern.skriptPatternString);
		}
		//try to find a (condition) pattern
		return section;

	}
	getExactSectionAtLine(line: number): SkriptSection {
		const childSection = this.getChildSectionAtLine(line);
		return childSection == undefined ? this : childSection.getExactSectionAtLine(line);
	}
	getChildSectionAtLine(line: number): SkriptSection | undefined {
		for (let i = 0; i < this.children.length; i++) {
			if (line >= this.children[i].startLine && line <= this.children[i].endLine) {
				return this.children[i];
			}
		}
		return undefined;
	}
}

import { PatternMatch } from '../../../pattern/match/pattern-match';
import { SkriptLoopSection } from '../skript-loop-section';

export class SkriptConditionSection extends SkriptSection {
	constructor(parent: SkriptSection, context: SkriptContext) {
		super(parent, context);
	}

}