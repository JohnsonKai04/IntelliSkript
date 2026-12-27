import { sortedIndex } from '../sorted-array';

export class NestHierarchy<t extends NestHierarchy<t>> {
	start = 0;
	end = 0;

	/**a list of child hierarchy nodes */
	children: t[] = [];

	//returns the child node which doesn't have an end yet
	getActiveChildNode() : t | undefined {
		if (this.children.length > 0 && (this.children[this.children.length - 1] as NestHierarchy<t>).end == 0) {
			return this.children[this.children.length - 1];
		}
		return undefined;
	}
	getActiveNode(): t {
		return this.getActiveChildNode()?.getActiveNode() ?? this as unknown as t;
	}


	constructor(start = 0, end = 0) {
		this.start = start;
		this.end = end;
	}

	getChildNodeStartAt(pos: number): t | undefined {
		for (const child of this.children) {
			if (child.start == pos) {
				return child;
			}
		}
		return undefined;
	}

	getChildNodeAt(pos: number): t | undefined {
		for (const child of this.children) {
			if (pos >= child.start && pos < child.end) {
				return child;
			}
		}
		return undefined;
	}

	getDeepestChildNodeAt(pos: number): t {
		const child = this.getChildNodeAt(pos);
		return child ? child.getDeepestChildNodeAt(pos) : this as unknown as t;
	}

	addChild(child: t) {
		//find a place to insert
		const firstChildIndex = sortedIndex(this.children, child, (a, b): boolean => a.start < b.start);
		//see how many children will become children of this child:
		//find the last child to become grandchild
		const lastChildIndex = sortedIndex(this.children, child, (a, b): boolean => a.end < b.end, firstChildIndex);
		child.children = this.children.splice(firstChildIndex, lastChildIndex + 1 - firstChildIndex, child);
	}
	addNestedChild(child: t) {
		const parent = this.getChildNodeAt(child.start);
		if (parent && parent.end >= child.end) {
			parent.addNestedChild(child);
		}
		else {
			//insert at the right place
			this.addChild(child);
		}
	}
}
