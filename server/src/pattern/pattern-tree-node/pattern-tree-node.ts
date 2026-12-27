import { PatternData } from '../data/pattern-data';

/**shared by all nodes without children. most nodes don't have children in every group, so creating a map for each of them would take a lot of memory. never add anything to this map! */
const noChildren: ReadonlyMap<string, PatternTreeNode> = new Map<string, PatternTreeNode>();

export type ChildGroupName = 'stringOrderedChildren' | 'instanceTypeChildren' | 'staticTypeChildren' | 'regExpOrderedChildren';

export class PatternTreeNode {
	parentGroups: Map<string, PatternTreeNode>[] = [];
	//a list of children, mapped from a - z etc.
	/**each child is just a normal node, for example the 'a' in 'say %'*/
	stringOrderedChildren = noChildren;

	//when the string doesn't continue, we will check the type nodes.
	/**children which are instances: 'the player', 'a creeper'*/
	instanceTypeChildren = noChildren;
	/**children which are static 'player', 'creeper'*/
	staticTypeChildren = noChildren;

	/**could as well be an array, but to make things more simple, lets keep the same data type */
	regExpOrderedChildren = noChildren;
	//when this can be an end node of a certain pattern, the end node is set. sometimes another pattern continues after this
	//for example:
	//say % <- end node
	//say % to % <- another end node
	patternsEndedHere: PatternData[] = [];

	// cloning and merging aren't implemented anymore, because when a pattern clones, the efficiency is gone because nodes aren't linked anymore.
	// so all options would be cloned separately.
	// we'll just copy the pattern datas instead when merging the pattern trees.

	/**@returns a group which children can be added to */
	getEditableGroup(name: ChildGroupName): Map<string, PatternTreeNode> {
		if (this[name] === noChildren) {
			this[name] = new Map<string, PatternTreeNode>();
		}
		return this[name] as Map<string, PatternTreeNode>;
	}
}
