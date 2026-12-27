import { DiagnosticSeverity } from 'vscode-languageserver';
import { Location } from 'vscode-languageserver/browser';
import { SkriptNestHierarchy } from '../nesting/skript-nest-hierarchy';
import type { ReflectPatternContainerSection } from '../skript/section/reflect/reflect-pattern-container-section';
import { SkriptTypeState } from "../skript/storage/type/skript-type-state";
import { SkriptContext } from '../skript/validation/skript-context';
import { TokenTypes } from '../token-types';
import { PatternData } from './data/pattern-data';
import { ChildGroupName, PatternTreeNode } from './pattern-tree-node/pattern-tree-node';
import { PatternType } from './pattern-type';
import { RegExpTreeError } from './regexp-tree-error';
import { removeDuplicates } from "./remove-duplicates";

import { SkriptTypeSection } from '../skript/section/custom/skript-type-section';
import { TokenModifiers } from '../token-modifiers';
import { RegExpNode } from './pattern-tree-node/regexp-node';
import { StringNode } from './pattern-tree-node/string-node';
import { TypeNode } from './pattern-tree-node/type-node';

//flags: U -> ungreedy, g -> global. percentages are escapable with a slash.
const argumentRegExp = /(?<!\\)%(.*?)(?<!\\)%/g;

function convertSkriptPatternToRegExp(pattern: string, hierarchy: SkriptNestHierarchy): string {
	function convertString(input: string): string {
		const replaceRegex = /\?|\+|\*|\/|\./g;
		return input.replace(replaceRegex, "\\$&").replace(/\(|\)/g, '(\\$&)?');
	}
	let currentPosition = hierarchy.start;
	let fixedString = '';
	for (const child of hierarchy.children) {
		if (child.start - 1 > currentPosition) {
			fixedString += convertString(pattern.substring(currentPosition, child.start - 1));
		}
		if (child.delimiter == '[') {
			fixedString += '(';
		}
		else if (child.delimiter == '(') {
			fixedString += child.delimiter;
		}
		else if (child.delimiter == '|') {
			if (child.start > hierarchy.start) {
				fixedString += child.delimiter;
			}
		}
		if (child.delimiter == '<') {
			fixedString += pattern.substring(child.start, child.end);
		}
		else {
			fixedString += convertSkriptPatternToRegExp(pattern, child);
		}
		if (child.delimiter == '[') {
			fixedString += ')?';
		}
		else if (child.delimiter == '(') {
			fixedString += ')';
		}
		currentPosition = child.end + 1;
	}
	if (currentPosition < hierarchy.end) {
		fixedString += convertString(pattern.substring(currentPosition, hierarchy.end));
	}
	fixedString = fixedString.replace(/ ?\.\+ ?/g, (match) => {
		return `(${match})?`;
	});

	return fixedString;
}

/**
 * finds the brackets and options in a pattern or regular expression
 * @param isRegExp wether this is a regular expression, instead of a skript pattern
 * @returns the hierarchy, and the node which isn't closed, if any
 */
function findBrackets(text: string, isRegExp: boolean): { hierarchy: SkriptNestHierarchy, unclosedNode?: SkriptNestHierarchy } {
	const openBraces = "([<";//< starts a regular expression, we don't have to create a hierarchy in there
	const closingBraces = ")]>";
	/**everything between these brackets is taken literally: [a-z] in a regular expression, <.+> in a pattern */
	const [literalStart, literalEnd] = isRegExp ? '[]' : '<>';
	const hierarchy = new SkriptNestHierarchy(0, '');

	for (let i = 0; i < text.length; i++) {
		const char = text[i];
		let node = hierarchy.getActiveNode();
		if (node.delimiter == literalStart && char != literalEnd) {
			continue;
		}

		if (closingBraces.includes(char)) {
			//this is a literal brace
			if (char == ')' && node.delimiter == '[') {
				continue;
			}
			node.end = i; //pop
			if (node.delimiter == openBraces[closingBraces.indexOf(char)]) {
				continue;
			}

			const oldNode = node;
			node = hierarchy.getActiveNode();
			if (!isRegExp && oldNode.delimiter == '(') {//this was a literal brace
				node.children.pop();
				node.children.push(...oldNode.children);
			}
			if (node != hierarchy) { //pop twice (needed for pipes and if a brace was placed incorrectly)
				node.end = i;
			}
		}
		else if (openBraces.includes(char)) {
			node.children.push(new SkriptNestHierarchy(i + 1, char));
		}
		else if (char == '|') {
			if (node.delimiter == '|') {
				node.end = i;//pop
				node = hierarchy.getActiveNode();
			}
			else {
				//everything up to here is the first option
				const firstOption = new SkriptNestHierarchy(node.start, '|', i);
				firstOption.children = node.children;
				node.children = [firstOption];
			}
			node.children.push(new SkriptNestHierarchy(i + 1, '|'));
		}
		else if (char == '\\') {
			i++;
		}
	}

	let lastActiveNode = hierarchy.getActiveNode();
	if (lastActiveNode.delimiter == '|') {
		lastActiveNode.end = text.length;//pop
		lastActiveNode = hierarchy.getActiveNode();
	}
	hierarchy.end = text.length;
	return { hierarchy, unclosedNode: lastActiveNode == hierarchy ? undefined : lastActiveNode };
}

function createRegExpHierarchy(regExString: string): SkriptNestHierarchy {
	const { hierarchy, unclosedNode } = findBrackets(regExString, true);
	if (unclosedNode) {
		throw new RegExpTreeError("no matching closing character found", unclosedNode.start);
	}
	return hierarchy;
}

export class PatternTree {
	root: PatternTreeNode | undefined;
	compatiblePatterns: PatternData[] = [];
	/**the nodes from which the pattern that's being added has to continue later on. when one of these nodes gets separated, the pattern has to continue from both nodes */
	private pendingNodes: PatternTreeNode[][] = [];

	merge(other: PatternTree): void {
		this.compatiblePatterns.push(...other.compatiblePatterns);
		if (this.root) {
			for (const p of other.compatiblePatterns) {
				this.addToTree(p);
			}
		}
	}

	separateNodeChildren(mergedNode: PatternTreeNode, newNode: PatternTreeNode, group: ChildGroupName) {
		if (!mergedNode[group].size) {
			return;
		}
		const newChildren = newNode.getEditableGroup(group);
		for (const [key, child] of mergedNode[group]) {
			newChildren.set(key, child);
			child.parentGroups.push(newChildren);
		}
	}

	/**clones the merged node onto the new node and assigns the new node as parent to the cloned child references */
	separateNode(mergedNode: PatternTreeNode, newNode: PatternTreeNode) {
		this.separateNodeChildren(mergedNode, newNode, 'stringOrderedChildren');
		this.separateNodeChildren(mergedNode, newNode, 'instanceTypeChildren');
		this.separateNodeChildren(mergedNode, newNode, 'staticTypeChildren');
		this.separateNodeChildren(mergedNode, newNode, 'regExpOrderedChildren');
		newNode.patternsEndedHere = [...mergedNode.patternsEndedHere];
	}


	//returns endnodes of the pattern parts
	//for example, this pattern has two endnodes:
	//send [the | % to the] player
	addPatternPart(data: PatternData, currentNodes: PatternTreeNode[], Hierarchy: SkriptNestHierarchy): PatternTreeNode[] {
		const pattern = data.regexPatternString;
		if (Hierarchy.children.length && Hierarchy.children[0].delimiter == '|') {
			//divide in [ | ]
			const allOptionEnds: PatternTreeNode[] = [];
			this.pendingNodes.push(allOptionEnds);
			for (const child of Hierarchy.children) {
				allOptionEnds.push(...this.addPatternPart(data, currentNodes, child));
			}
			this.pendingNodes.pop();
			return allOptionEnds;
		}
		//loop over all charachters in this member of the hierarchy
		//for example, when we are processing the [] of "send [the | % to the] player", we would loop over "the | % to the".
		for (let i = Hierarchy.start; i < Hierarchy.end; i++) {
			let newNodes: PatternTreeNode[];
			let char = pattern[i];
			if (char == '(') {
				//required segment, needed for pipes. for example, a(b|c) != ab|c
				const node = Hierarchy.getChildNodeStartAt(i + 1);
				if (node != undefined) {
					//copy the nodes, because nodes can be added while adding this segment
					currentNodes = [...currentNodes];
					this.pendingNodes.push(currentNodes);
					const optionEnds = this.addPatternPart(data, [...currentNodes], node);
					this.pendingNodes.pop();
					if (pattern[node.end + 1] == '?') {
						//optional segment
						newNodes = currentNodes.concat(optionEnds);
						i = node.end + 1; //+1 but the +1 gets added in the loop already
					}
					else {
						newNodes = optionEnds;
						i = node.end; //+1 but the +1 gets added in the loop already
					}
				}
				else {
					newNodes = currentNodes;
				}
			}
			else {
				newNodes = [];

				interface MergedNodeData {
					/**the parent groups which referenced this node */
					newParentGroups: Map<string, PatternTreeNode>[];
					/**the key used to access the node in the parent groups. only one key, because the node always has the same key*/
					patternKey: string;
					/**creates a node which can replace the merged node */
					createNode: () => PatternTreeNode;
				};

				/** store the data of each merged node, in case conflicts arise, for example when the newly merged node doesn't have the same parents*/

				const dataByMergedNode: Map<PatternTreeNode, MergedNodeData> = new Map<PatternTreeNode, MergedNodeData>();

				/**only merge new nodes. */
				let mergedNode: PatternTreeNode | undefined = undefined;
				//for each possibility of this pattern, loop over the letters
				for (const currentNode of currentNodes) {
					const currentSplitNode = currentNode as StringNode;

					/**checks if a node is present with this key. if not, and there's no merged node available, it creates a new node. */
					const addNode = (group: ChildGroupName, key: string, nodeFunc: () => PatternTreeNode) => {
						/**the node already present with the correct key */
						const existingNode = currentSplitNode[group].get(key);
						const children = currentSplitNode.getEditableGroup(group);
						if (existingNode == undefined) {
							//create a new node. we'll only create one new node, since everything that comes after this will connect.
							if (mergedNode == undefined) {
								mergedNode = nodeFunc();
								newNodes.push(mergedNode);
							}
							children.set(key, mergedNode);
							//add the current split node to the parents so:
							// when we use this node in another pattern, we can check if we're using the same parents.
							// and we can reorganize nodes later.
							mergedNode.parentGroups.push(children);
						}
						else {
							//use the existing node. when it has different parents than the new ones, a clone will be created
							let nodeData = dataByMergedNode.get(existingNode);
							if (!nodeData) {
								nodeData = { newParentGroups: [], patternKey: key, createNode: nodeFunc };
								dataByMergedNode.set(existingNode, nodeData);
								/**only add to newNodes if the node wasn't added yet */
								newNodes.push(existingNode);
							}
							nodeData.newParentGroups.push(children);
						}
					};

					//no double spaces
					if ((char == ' ') && ((currentSplitNode.patternKey == ' ')
						// or spaces at the start of the pattern
						//(we're not comparing index because then optional elements would possibly add spaces)
						|| currentSplitNode == this.root)) {
						//skip
						newNodes.push(currentSplitNode);
					}
					else if (char == '%') {
						//check which type this is

						let argumentIndex = 0;
						//find the argument index. this is also safe for if we want to access elements earlier
						//like when we first process the second %, then the first one
						let match;
						//declare regexp outside scope so it remembers lastindex
						const argumentRegexp = /(?<!\\)%/g;
						while ((match = argumentRegexp.exec(data.regexPatternString))) {
							if (match.index >= i) {
								break;
							}
							argumentIndex++;

						}
						if (argumentIndex < data.expressionArguments.length) {
							const typeState = data.expressionArguments[argumentIndex];
							for (const possibleType of typeState.possibleTypes) {
								//for debugger
								if (possibleType.section) {

									//'%*type%' only accepts literals, but literals like 'stone' are defined as expressions, so we need to accept expressions there too
									addNode('instanceTypeChildren', possibleType.skriptPatternString, () => new TypeNode(possibleType.section as SkriptTypeSection));
									addNode('staticTypeChildren', possibleType.skriptPatternString, () => new TypeNode(possibleType.section as SkriptTypeSection));
								}
							}
						}
					}
					//string node
					else {
						if (char == '\\') {
							//we can skip all checking and directly add this as string node
							i++;
							char = pattern[i];
						}
						const key = char;
						addNode('stringOrderedChildren', key, () => new StringNode(key));
					}
				}
				//fix up the clutter
				//check if there are any nodes which have different parent nodes
				for (const [mergedNode, mergedNodeData] of dataByMergedNode) {
					const oldParentGroups = mergedNode.parentGroups;
					const newParentGroups = mergedNodeData.newParentGroups;
					// check if the nodes have the same parents. when they don't, they get split into 2 groups:

					let separatedNode = undefined;
					// the non-overlapping nodes get merged into one group. the new non overlapping nodes got taken care of already.
					// the overlapping nodes will not be edited except that some of their parent groups will get removed.
					//copy the array, because it's modified while looping over it
					for (const oldParentGroup of [...oldParentGroups]) {
						//old parent might not be in the new parents
						//all new parents are in the old parents, because that's how they got these child nodes, from their old parents.
						if (!newParentGroups.includes(oldParentGroup)) {
							if (!separatedNode) {
								separatedNode = mergedNodeData.createNode();
								//the separated node only belongs to the other patterns, so this pattern shouldn't continue from there
								//clone the node and keep all children
								this.separateNode(mergedNode, separatedNode);
								for (const nodes of this.pendingNodes) {
									if (nodes.includes(mergedNode)) {
										nodes.push(separatedNode);
									}
								}
							}
							//replace the shared node with the new node
							oldParentGroup.set(mergedNodeData.patternKey, separatedNode);
							separatedNode.parentGroups.push(oldParentGroup);
							oldParentGroups.splice(oldParentGroups.indexOf(oldParentGroup), 1);
						}
					}
				}
			}
			if (newNodes) {
				currentNodes = removeDuplicates(newNodes);
			}
		}
		return currentNodes;
	}

	static isRegexPattern(pattern: PatternData): boolean {
		return /\\d\+|(?<!\\)(\+|\*|\.)/.exec(pattern.regexPatternString) !== null;
	}

	//add a pattern to the tree
	private addToTree(pattern: PatternData): void {
		//for debugger
		if (this.root) {
			if (PatternTree.isRegexPattern(pattern)) {
				const node = new RegExpNode(new RegExp(pattern.regexPatternString));
				node.patternsEndedHere.push(pattern);
				this.root.getEditableGroup('regExpOrderedChildren').set(pattern.regexPatternString, node);
			}
			else {
				const regExpHierarchy = createRegExpHierarchy(pattern.regexPatternString);
				const endNodes = this.addPatternPart(pattern, [this.root], regExpHierarchy);
				for (const node of endNodes) {
					node.patternsEndedHere.push(pattern);
				}
			}
		}
	}
	compileAndGetRoot(): PatternTreeNode {
		if (!this.root) {
			this.root = new PatternTreeNode();
			for (const p of this.compatiblePatterns) {
				this.addToTree(p);
			}
		}
		return this.root;
	}

	static createHierarchy(context: SkriptContext): SkriptNestHierarchy {
		const { hierarchy, unclosedNode } = findBrackets(context.currentString, false);
		if (unclosedNode) {
			context.addDiagnostic(unclosedNode.start, hierarchy.end - unclosedNode.start, "no matching closing character found", DiagnosticSeverity.Error, "IntelliSkript->Nest->No Matching");
		}
		return hierarchy;
	}

	/**
	 * wether the space on the left of an optional group can be moved into that group.
	 * when text follows directly after the group, like in ' (score|fast)?board', the space is always needed.
	 */
	private static canLendSpaceLeft(currentString: string, groupEnd: number): boolean {
		let index = groupEnd + ')?'.length;
		if (currentString[index] == ' ') {
			return true;
		}
		//skip other optional groups which directly follow this group
		while (currentString[index] == '(') {
			let depth = 0;
			for (; index < currentString.length; index++) {
				if (currentString[index] == '\\') {
					index++;
				}
				else if (currentString[index] == '(') {
					depth++;
				}
				else if (currentString[index] == ')' && --depth == 0) {
					break;
				}
			}
			if (currentString[index + 1] != '?') {
				return false;
			}
			index += ')?'.length;
		}
		return index >= currentString.length || ')|'.includes(currentString[index]);
	}

	/**@param canLendAtStart wether there is a space, or nothing at all, on the left of this hierarchy */
	static fixRegExpHierarchically(currentString: string, hierarchy: SkriptNestHierarchy, canLendAtStart = true): string {
		//wether the current expression NEEDS a space to the right or it can 'lend' it to a child
		let canLendSpaceRight = canLendAtStart;
		let lastLendCheck = hierarchy.start - 1;
		let lastFixIndex = hierarchy.start;
		let fixedString = '';
		for (const node of hierarchy.children) {
			let fixedNode = false;
			const canChildLendAtStart = node.delimiter == '|' ? canLendAtStart :
				node.start - 1 == hierarchy.start ? canLendAtStart : currentString[node.start - 2] == ' ';
			if (node.delimiter == '(') {
				if (currentString[node.end + ')'.length] == '?') {
					const spaceCheckPosition = node.start - 2;
					const hasSpaceLeft = currentString[spaceCheckPosition] == ' ';
					let childResult = this.fixRegExpHierarchically(currentString, node, canChildLendAtStart);
					//a|b -> (a|b), else the space would only belong to the first or the last option
					if (node.children[0]?.delimiter == '|') {
						childResult = '(' + childResult + ')';
					}

					if (hasSpaceLeft && !this.canLendSpaceLeft(currentString, node.end)) {
						//the space is mandatory, keep the group as is
					}
					else if (hasSpaceLeft) {
						fixedString += currentString.substring(lastFixIndex, node.start - ' ('.length) + '( ';
						fixedNode = true;
						fixedString += childResult;
						lastFixIndex = node.end;
						lastLendCheck = node.end + ')'.length;
						canLendSpaceRight = true;
					}
					else {
						const hasSpaceRight = currentString[node.end + ')?'.length] == ' '; //not correct, it could be that there is another child to the right of here
						if (hasSpaceRight) {
							if (lastLendCheck != spaceCheckPosition) {//update
								canLendSpaceRight = hasSpaceLeft;
							}
							if (canLendSpaceRight) {
								fixedNode = true;
								fixedString += currentString.substring(lastFixIndex, node.start);
								fixedString += childResult + ' )?';
								lastFixIndex = node.end + ')? '.length;
								//canLendSpaceRight will already be true
								lastLendCheck = node.end + ' )'.length;
							}
						}
					}
				}
			}
			if (!fixedNode) {
				fixedString += currentString.substring(lastFixIndex, node.start);
				const childResult = this.fixRegExpHierarchically(currentString, node, canChildLendAtStart);
				fixedString += childResult;
				lastFixIndex = node.end;
			}
		}
		fixedString += currentString.substring(lastFixIndex, hierarchy.end);
		return fixedString;
	}

	static parsePattern(context: SkriptContext, patternSection: ReflectPatternContainerSection, type: PatternType): PatternData | undefined {
		const Hierarchy = this.createHierarchy(context);
		if (!context.parseResult.diagnostics.length) {
			let m: RegExpMatchArray | null;
			const expressionArguments: SkriptTypeState[] = [];
			let shouldReturn = false;
			const argumentPositions: Location[] = [];
			let previousTokenEndPos = 0;
			while ((m = argumentRegExp.exec(context.currentString))) {
				//for debugger
				if (m.index != undefined) {
					const typeStart = m.index + 1;
					const typeString = m[1];
					context.addToken(TokenTypes.pattern, previousTokenEndPos, typeStart - previousTokenEndPos, TokenModifiers.definition);
					const result = context.currentSection.parseTypes(context, typeStart, typeString.length);
					if (result) {
						expressionArguments.push(result);
					}
					else {
						context.addDiagnostic(typeStart, typeString.length, "this type is not recognized", DiagnosticSeverity.Error, "IntelliSkript->Type->Not Recognized");
						const obj = context.currentSection.getTypeData('object');
						if (obj) {//we expect the 'object' type to always be available
							expressionArguments.push(new SkriptTypeState(obj));
						}
						else {
							shouldReturn = true;
						}
					}
					previousTokenEndPos = typeStart + typeString.length;
					argumentPositions.push(context.getLocation(typeStart, typeString.length));
				}
			}
			context.addToken(TokenTypes.pattern, previousTokenEndPos, undefined, TokenModifiers.definition);
			if (shouldReturn) {
				return;
			}

			let fixedString = convertSkriptPatternToRegExp(context.currentString, Hierarchy);

			try {
				fixedString = fixedString.trim();

				let regExpHierarchy: SkriptNestHierarchy;


				fixedString = fixedString.replace(argumentRegExp, '%').toLowerCase();

				regExpHierarchy = createRegExpHierarchy(fixedString);
				fixedString = this.fixRegExpHierarchically(fixedString, regExpHierarchy);
				regExpHierarchy = createRegExpHierarchy(fixedString);

				//throws an error when the regular expression isn't valid
				new RegExp(fixedString);

				const data = new PatternData(context.currentString, fixedString, context.getLocation(0, context.currentString.length), type, patternSection, expressionArguments, argumentPositions);
				return data;
			}
			catch (e) {
				const message = e instanceof SyntaxError ? "regex syntax error: " + e.message : String(e instanceof Error ? e.message : e);
				context.addDiagnostic(0, context.currentString.length, message);
			}
		}
		return undefined;
	}

	/**@param isTrusted wether this pattern is safe to use, even when it contains a regular expression */
	addPattern(pattern: PatternData, isTrusted = false) {
		//these patterns are not compatible with the tree
		//these patterns are roughly always patterns which we don't need anyways, because they don't provide intelligent support.
		//for example: expr-1 shouldn't be available in each context
		//the loop-value shouldn't be available in each context either
		//etc.
		if (isTrusted || !PatternTree.isRegexPattern(pattern)
			//when defined by intelliskript, the pattern should be safe to use
			|| pattern.definitionLocation.uri.includes('IntelliSkript.sk')) {
			this.compatiblePatterns.push(pattern);
			if (this.root) {
				this.addToTree(pattern);
			}
		}
	}
}