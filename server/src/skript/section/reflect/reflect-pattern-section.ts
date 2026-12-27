import { SkriptContext } from '../../validation/skript-context';
import { SkriptSection } from '../skript-section/skript-section';
import { ReflectPatternContainerSection } from './reflect-pattern-container-section';

export class ReflectPatternSection extends SkriptSection {

	override processLine(context: SkriptContext): void {
		(this.parent as ReflectPatternContainerSection).addPattern(context);
	}
}