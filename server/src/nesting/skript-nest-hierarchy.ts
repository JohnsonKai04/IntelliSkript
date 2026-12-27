import { NestHierarchy } from './nest-hierarchy';

export class SkriptNestHierarchy extends NestHierarchy<SkriptNestHierarchy> {
	delimiter = '';

	override children: SkriptNestHierarchy[] = [];

	constructor(start: number, character: string, end = 0) {
		super(start, end);
		this.delimiter = character;
	}
	cloneWithOffset(offset: number): SkriptNestHierarchy {
		const clone: SkriptNestHierarchy = new SkriptNestHierarchy(this.start + offset, this.delimiter, this.end + offset);
		for (const child of this.children) {
			clone.children.push(child.cloneWithOffset(offset));
		}
		return clone;
	}
}