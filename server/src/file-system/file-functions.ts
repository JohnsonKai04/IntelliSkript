import { URI, Utils } from 'vscode-uri';
//https://en.wikipedia.org/wiki/Uniform_Resource_Identifier#Syntax

export const URISeparator = '/';
export function addToUri(uri: URI, add: string): URI {
	return Utils.joinPath(uri, add);
}


/**wether the child is the base folder itself, or somewhere in it */
export function isRelativeURI(base: URI, child: URI): boolean {
	if (base.scheme != child.scheme || base.authority != child.authority) {
		return false;
	}
	//compare whole folder names: 'utils2/a.sk' isn't in the folder 'utils'
	const folderPath = base.path.endsWith(URISeparator) ? base.path : base.path + URISeparator;
	return child.path == base.path || child.path.startsWith(folderPath);
}
/**
 * caution! no checking is done to see if this is a relative uri!
 * @param base the uri of a folder
 * @param child the uri of a file or folder within that folder
 * @returns a string containing the part of the uri without the base uri, without a slash at the start
 */
export function getRelativePathPart(base: URI, child: URI): string {

	return child.path.substring(child.path[base.path.length] == URISeparator ? base.path.length + URISeparator.length : base.path.length);
}