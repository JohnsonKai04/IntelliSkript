
import { PatternData } from '../../../pattern/data/pattern-data';
import { PatternTree } from '../../../pattern/pattern-tree';
import { PatternType } from "../../../pattern/pattern-type";
import { TokenTypes } from '../../../token-types';
import { SkriptContext } from '../../validation/skript-context';
import { ReflectPatternContainerSection } from '../reflect/reflect-pattern-container-section';
import { SkriptSectionGroup } from '../skript-section-group';
export class SkriptTypeSection extends ReflectPatternContainerSection {
    baseClasses: SkriptTypeSection[] = [];
    patterns: PatternData[] = [];

    constructor(parent: SkriptSectionGroup, context: SkriptContext) {
        super(parent, context);
    }
    override processLine(context: SkriptContext): void {
        if (context.currentString.startsWith('inherits: ')) {
            let currentPosition = "inherits: ".length;
            context.addToken(TokenTypes.keyword, 0, currentPosition);
            const baseClassNames = context.currentString.substring(currentPosition).split(", ");
            for (const currentBaseClassName of baseClassNames) {
                const pattern = this.parseType(context, currentPosition, currentBaseClassName.length);
                if (pattern) {
                    context.whenAccepted(() => this.baseClasses.push(pattern.section as SkriptTypeSection));
                }

                currentPosition += currentBaseClassName.length + ", ".length;
            }
        }
        else {
            return super.processLine(context);
        }
    }
    override addPattern(context: SkriptContext): void {
        const pattern = PatternTree.parsePattern(context, this, PatternType.type);
        if (pattern) {
            context.whenAccepted(() => {
                this.patterns.push(pattern);
                //the lines below this type can use it already
                context.currentSkriptFile.addPattern(pattern);
            });
        }
    }
    /**the patterns are added to the file already */
    override finish(_context: SkriptContext): void { }
    getKey(): string {
        return this.patterns[0]?.skriptPatternString ?? "";
    }
    instanceOf(otherType: PatternData): boolean {
        if (otherType.regexPatternString == "object(s)?") {
            return true;//everything inherits from object
        }
        else if (otherType.section == this) {
            return true;
        }
        else {
            for (const baseClass of this.baseClasses) {
                //direct inheritance

                if (baseClass.instanceOf(otherType)) {
                    return true;
                }

            }
            return false;
        }
    }
    testBaseClasses(testFunction: (testKey: string) => void, testedTypes: Set<string> = new Set<string>()): boolean {
        if (!testedTypes.has(this.patterns[0]?.skriptPatternString)) {
            testFunction(this.getKey());
            testedTypes.add(this.patterns[0]?.skriptPatternString);

            for (const baseClass of this.baseClasses) {
                baseClass.testBaseClasses(testFunction, testedTypes);
            }
        }
        return false;
    }
}