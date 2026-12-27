import { ChangeAnnotation, CodeAction, CodeActionKind, Diagnostic, TextEditChange, WorkspaceChange } from 'vscode-languageserver';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import type { Server } from '../server';
import { IndentData } from '../skript/validation/indent-data';

/**adds the solution of this problem to the change, and returns how to show it. returns undefined when there is no known solution */
function fixDiagnostic({ code, data, range }: Diagnostic, document: TextDocument, change: TextEditChange): Partial<CodeAction> & { title: string } | undefined {
	const codeString = String(code);
	//not every indentation problem has a known solution, like an empty section
	if (codeString.startsWith('IntelliSkript->Indent') && typeof data == 'string') {
		const { line } = range.start;
		const lineText = document.getText({ start: { line, character: 0 }, end: { line: line + 1, character: 0 } });
		change.replace({ start: { line, character: 0 }, end: { line, character: IndentData.getIndentationEndIndex(lineText) } }, data,
			ChangeAnnotation.create('Insert the expected amount of spaces and tabs', true));
		return { title: 'Fix Indentation' };
	}
	if (codeString.startsWith('IntelliSkript->Performance->Braces')) {
		change.insert(range.start, '(');
		change.insert(range.end, ')', ChangeAnnotation.create('Insert braces to improve performance', true));
		return { title: 'Add Braces', isPreferred: true };
	}
	if (codeString.startsWith('IntelliSkript->Nest->Double Hashtags')) {
		change.delete({ start: range.start, end: { line: range.start.line, character: range.start.character + 1 } });
		//maybe they just want double hashtags
		return { title: 'Remove Hashtag', isPreferred: false };
	}
	return undefined;
}

export function registerCodeActions({ connection, documents }: Server): void {
	connection.onCodeAction(({ textDocument, context }): CodeAction[] => {
		const document = documents.get(textDocument.uri);
		if (!document) {
			return [];
		}
		return context.diagnostics.flatMap(diagnostic => {
			const change = new WorkspaceChange();
			const action = fixDiagnostic(diagnostic, document, change.getTextEditChange(document));
			return action ? [{ ...action, kind: CodeActionKind.QuickFix, diagnostics: [diagnostic], edit: change.edit }] : [];
		});
	});
}
