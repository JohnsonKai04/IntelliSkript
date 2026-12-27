import { SkriptTypeSection } from '../../skript/section/custom/skript-type-section';
import { PatternTreeNode } from './pattern-tree-node';

export class TypeNode extends PatternTreeNode {
	type: SkriptTypeSection;
	constructor(type: SkriptTypeSection) {
		super();
		this.type = type;
	}
}