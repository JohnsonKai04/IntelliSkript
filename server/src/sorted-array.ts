//https://stackoverflow.com/questions/1344500/efficient-way-to-insert-a-number-into-a-sorted-array-of-numbers
/**
 * 
 * @param array 
 * @param value 
 * @param compare should return a < b
 * @returns 
 */
export function sortedIndex<tArr, tComp>(array: tArr[], value: tComp, compare: (a: tArr, b: tComp) => boolean, low = 0, high: number = array.length) {
	while (low < high) {
		const mid = (low + high) >>> 1;
		//array[mid] < value
		if (compare(array[mid], value)) {
			low = mid + 1;
		}
		else {
			high = mid;
		}
	}
	return low;
}
