import { PatternData } from "../../pattern/data/pattern-data";
import { Scope } from '../../pattern/scope';
import { currentServer } from '../../server';
import { SkriptContext } from '../validation/skript-context';
import { ReflectEventSection } from './reflect/reflect-event-section';
import { setMissingEventValues } from './missing-event-values';
import type { SkriptFile } from './skript-file';
import { SkriptSection } from './skript-section/skript-section';

/**the events of skript itself in which 'attacker' can be used */
const attackerEvents = ["damage", "death", "vehicle_damage", "vehicle_destroy", "attempt_attack"];
/**the events of skript itself in which 'victim' can be used */
const victimEvents = [...attackerEvents, "projectile_hit"];
/**we don't know exactly which events of addons have a victim, so be careful with everything that sounds like it */
const possibleVictimEventRegExp = /damag|death|kill|attack|hit|destr/i;

export class SkriptEventListenerSection extends SkriptSection {
	scope: Scope;
	eventPattern: PatternData;
	constructor(context: SkriptContext, eventPattern: PatternData) {
		super(context.currentSkriptFile, context);
		this.eventPattern = eventPattern;
		this.scope = new Scope(context.currentSkriptFile.scope);
		const s = this.eventPattern.section as ReflectEventSection;
		if (s.eventValues)
			for (let i = 0; i < s.eventValues.length; i++) {
				this.scope.addPattern(s.eventValues[i]);
			}
		if (this.isKnownEvent(s)) {
			setMissingEventValues(this, victimEvents.includes(s.id) ? ["attacker"] : ["victim", "attacker"], text =>
				`there is no '${text}' in this event. it can only be used in events like damage and death`);
		}
	}

	/**wether we're sure that this event doesn't have both a victim and an attacker */
	private isKnownEvent(event: ReflectEventSection): boolean {
		const file = event.parent as SkriptFile;
		//events which are defined in a script could be anything
		if (attackerEvents.includes(event.id) || file.parent != currentServer.currentWorkSpace.addonFolder) return false;
		const fileName = decodeURIComponent(file.uri.path.substring(file.uri.path.lastIndexOf('/') + 1));
		if (fileName == "1 (preload) - Skript.sk") return true;
		//skript-reflect can listen to every java event
		return fileName != "skript-reflect.sk" && !possibleVictimEventRegExp.test(event.id);
	}
}