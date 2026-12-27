import { Hierarchy } from '../../hierarchy';
import { Scope } from '../../pattern/scope';
import { SkriptVariable } from '../storage/skript-variable';

export class SkriptSectionGroup extends Hierarchy<SkriptSectionGroup> {
	scope?: Scope;
	definedVariables: SkriptVariable[] = [];
	override children: SkriptSectionGroup[] = [];
	constructor(parent?: SkriptSectionGroup) {
		super(parent);
	}

	getVariableByName(_name: string): SkriptVariable | undefined {
		return undefined;
	}


	/**
	 * returns the pattern tree of this pattern matcher, which should be set as the parent of any pattern tree of children.
	 */
	getScope(): Scope | undefined {
		return this.scope ?? this.parent?.getScope();
	}
}