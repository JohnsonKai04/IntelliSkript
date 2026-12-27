/**the settings of the user, as declared in package.json */
export interface IntelliSkriptSettings {
	ErrorExempts: string;
}
/**used when the client doesn't support the `workspace/configuration` request, or doesn't know our settings */
export const defaultSettings: IntelliSkriptSettings = {
	ErrorExempts: ''
};
