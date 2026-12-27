export function Sleep(ms: number) {
	return new Promise(resolve => setTimeout(resolve, ms));
}

//from https://github.com/jagi/mutex/blob/master/src/Mutex.ts
export default class Mutex {
	private _locking: Promise<void>;

	constructor() {
		this._locking = Promise.resolve();
	}

	lock() {
		let unlockNext: () => void;

		const willLock = new Promise<void>(resolve => unlockNext = resolve);

		const willUnlock = this._locking.then(() => unlockNext);

		this._locking = this._locking.then(() => willLock);

		return willUnlock;
	}

	/**waits until everything which was locked before is done, then executes this action while nothing else can */
	async runExclusive<T>(action: () => T | Promise<T>): Promise<T> {
		const unlock = await this.lock();
		try {
			return await action();
		}
		finally {
			unlock();
		}
	}
}
