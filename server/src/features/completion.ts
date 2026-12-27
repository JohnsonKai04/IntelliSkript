import { CompletionItem, CompletionItemKind, InsertTextFormat, Position } from 'vscode-languageserver';
import { URI } from 'vscode-uri';
import { MatchProgress } from '../pattern/match/match-progress';
import { PatternTreeNode } from '../pattern/pattern-tree-node/pattern-tree-node';
import { removeDuplicates } from '../pattern/remove-duplicates';
import { createStepFilter, maxMatchSteps } from '../pattern/scope';
import { SkriptPatternCall } from '../pattern/skript-pattern';
import type { Server } from '../server';
import { SkriptFile } from '../skript/section/skript-file';
import { IndentData } from '../skript/validation/indent-data';
import { SkriptContext } from '../skript/validation/skript-context';

const maxCompletions = 20;

/**sections which can be completed after typing the first character of a line */
const startSnippets: { label: string, insertText: string }[] = [
	{ label: 'function', insertText: 'function ${1:name}(${2:arguments}) :: ${3:return type}:' },
	{ label: 'command', insertText: 'command /${1:name} ${2:arguments}:\n\tdescription: ${3:description}\n\tpermission: ${4:permission}\n\ttrigger:' },
	{ label: 'condition', insertText: 'condition:\n\tpatterns: ${1:pattern}\n\ttrigger:' },
	{ label: 'expression', insertText: 'expression:\n\treturn type: ${1:return type}\n\tpatterns: ${2:pattern}' },
	{ label: 'effect', insertText: 'effect:\n\tpatterns: ${1:pattern}\n\ttrigger:' },
	{ label: 'import', insertText: 'import:\n\t' },
	{ label: 'looparray', insertText: 'loop {${1:loop variable}::*}:' },
	{ label: 'multi line comment', insertText: '###\n${1:your comment here}\n###' }
];

/**@returns the texts which could be added at the end of this call, the most used texts first */
function getPossibleCompletions(context: SkriptContext, patternCall: SkriptPatternCall): string[] {
	const scope = context.currentSection.getScope();
	if (!scope) {
		return [];
	}

	interface ExpandNode {
		node: PatternTreeNode, pattern: string, weight: number
	};
	const matrix = context.currentSkriptFile.parseResult.frequencyMatrix;
	/**the nodes which are reached at the end of the text */
	const nodesToExpandFrom: ExpandNode[] = [];

	//the last array elements will be processed first
	const nodesToFollow: MatchProgress[] = scope.getStartNodes(patternCall);
	/**these start matching all over again, which is costly. so they're only followed when there's nothing else to follow */
	const rootNodes: MatchProgress[] = [];
	const isNewStep = createStepFilter();
	let stepsLeft = maxMatchSteps;
	let currentProgress: MatchProgress | undefined;
	while ((currentProgress = nodesToFollow.pop() ?? rootNodes.pop())) {
		if (!isNewStep(currentProgress)) {
			continue;
		}
		//use the completions we found already, instead of blocking everything else
		if (stepsLeft-- <= 0) {
			break;
		}
		for (const nextStep of scope.stepTreeNode(currentProgress)) {
			if (nextStep.index >= patternCall.pattern.length) {
				nodesToExpandFrom.push({ node: nextStep.currentNode, pattern: '', weight: matrix.getFrequency(currentProgress.currentNode, nextStep.currentNode) });
			}
			else if (nextStep.currentNode == nextStep.rootNode && nextStep.rootNode != currentProgress.rootNode) {
				rootNodes.push(nextStep);
			}
			else {
				nodesToFollow.push(nextStep);
			}
		}
	}

	const completions: string[] = [];
	//the elements checked first are at the end
	nodesToExpandFrom.reverse();
	nodesToExpandFrom.sort((a, b) => a.weight - b.weight);
	let expandNode: ExpandNode | undefined;
	while ((expandNode = nodesToExpandFrom.pop())) {
		const { node, pattern } = expandNode;
		if (node.staticTypeChildren.size || node.regExpOrderedChildren.size || node.patternsEndedHere.length) {
			completions.push(pattern);
			if (completions.length >= maxCompletions) {
				break;
			}
		}
		if (node.stringOrderedChildren.size) {
			for (const [key, childNode] of node.stringOrderedChildren) {
				nodesToExpandFrom.push({ weight: matrix.getFrequency(node, childNode), node: childNode, pattern: pattern + key });
			}
			nodesToExpandFrom.sort((a, b) => a.weight - b.weight);
		}
	}
	return removeDuplicates(completions);
}

function getCompletions(file: SkriptFile, position: Position): CompletionItem[] {
	const results: CompletionItem[] = [];
	const offset = file.document.offsetAt(position);

	if (position.character == 1) {
		for (const snippet of startSnippets) {
			if (file.text[offset - 1] == snippet.label[0]) {
				results.push({ kind: CompletionItemKind.Snippet, insertTextFormat: InsertTextFormat.Snippet, ...snippet });
			}
		}
	}

	//todo: check if we're not typing behind comments
	const lineContext = file.getLineContext(position.line);
	const indentData = IndentData.getIndentData(lineContext.currentString);
	const { trimmedLine } = SkriptFile.trimLineWithoutComments(lineContext.currentString);
	const trimmedContext = lineContext.push(indentData.endIndex, trimmedLine.length);
	const section = file.getExactSectionAtLine(Math.max(position.line - 1, 0));
	const parsedContext = SkriptFile.validateCodeLine(trimmedContext, section, indentData);

	const callAtCursor = parsedContext.parseResult.patternsParsed.find(([, node]) => node.end == offset);
	if (callAtCursor) {
		const line = trimmedContext.currentString;
		const wordToComplete = line.substring(line.lastIndexOf(' ') + 1, offset - trimmedContext.currentPosition);
		getPossibleCompletions(parsedContext, callAtCursor[0]).forEach((completion, index) => results.push({
			textEdit: { range: { start: position, end: position }, newText: completion },
			label: wordToComplete + completion,
			filterText: '#',
			//gets sorted alphabetically: '10' would end up before '2'
			sortText: index.toString().padStart(2, '0')
		}));
	}
	return results;
}

export function registerCompletion({ connection, currentWorkSpace }: Server): void {
	connection.onCompletion(({ textDocument, position }) => currentWorkSpace.mutex.runExclusive(() => {
		const file = currentWorkSpace.getSkriptFileByUri(URI.parse(textDocument.uri));
		return file ? getCompletions(file, position) : [];
	}));
}
