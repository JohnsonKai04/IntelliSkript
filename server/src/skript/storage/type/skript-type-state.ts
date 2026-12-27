import { TypeData } from '../../../pattern/data/pattern-data';

export class SkriptTypeState {
	//can be multiple types, like %string/number%
	possibleTypes: TypeData[] = [];
	isArray = false;
	constructor(...possibleTypes: TypeData[]) {
		this.possibleTypes = possibleTypes;
	}
}
