import { PatternData } from '../../pattern/data/pattern-data';
import { PatternType } from '../../pattern/pattern-type';
import { Scope } from '../../pattern/scope';
import { SkriptTypeState } from '../storage/type/skript-type-state';
import { SkriptContext } from '../validation/skript-context';
import { SkriptSection } from './skript-section/skript-section';

export class SkriptLoopSection extends SkriptSection {
	constructor(parent: SkriptSection, context: SkriptContext) {
		super(parent, context);
		//const loopValueContext = context.push("loop ".length);
		const pattern = this.detectPatternsRecursively(context, [PatternType.expression]);
		let result = pattern.detectedPattern?.returnType;
		if (!result) {
			const unknownData = this.getTypeData('unknown');
			result = unknownData ? new SkriptTypeState(unknownData) : new SkriptTypeState();
		}
		this.scope = new Scope(parent.getScope());
		this.scope.addPattern(new PatternData("[the] loop-value", "(the )?loop-value", context.getLocation(), PatternType.expression, undefined, [], [], result));

		//loop-index, loop-player, loop-value-2 etc. these could be anything.
		//'loop-value' itself is excluded, because regular expressions are tried first and the pattern above knows its type
		const unknownType = this.getTypeData('unknown');
		this.scope.addPattern(new PatternData("[the] [current|next|previous] loop-<.+>", "^(?:(?:the|current|next|previous) )*loop-(?!value(?![a-z-]))[a-z]+(?:-\\d+)?", context.getLocation(), PatternType.expression, undefined, [], [], unknownType ? new SkriptTypeState(unknownType) : new SkriptTypeState()), true);
	}

}