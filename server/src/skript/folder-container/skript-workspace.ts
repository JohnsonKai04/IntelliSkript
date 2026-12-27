import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';
import { isRelativeURI } from '../../file-system/file-functions';
import { Scope } from '../../pattern/scope';
import Mutex from '../../thread';
import { FunctionDefinition, SkriptFile } from '../section/skript-file';
import { SkriptFolder } from './skript-folder';
import { SkriptFolderContainer } from './skript-foldercontainer';

export class SkriptWorkSpace extends SkriptFolderContainer {
	mutex = new Mutex();
	//the 'childsections' variable is not used here. TODO somehow merge the childsections and files variable
	//
	looseFiles: SkriptFile[] = [];

	//a workspace doesn't have a parent.
	override parent: undefined;
	addonFolder: SkriptFolder;

	//the constructor will be used before the debugger is launched. caution!
	constructor() {
		super();
		//the addon folder will not use itself as parent pattern container, because when it calls getpatterncontainer(), this.addonFolder is still undefined
		this.children.push(this.addonFolder = new SkriptFolder(this, URI.from({ scheme: "internal" })));
	}

	getSkriptFileByUri(uri: URI): SkriptFile | undefined {
		const f = this.getFolderByUri(uri);
		if (f) {
			return f.getSkriptFileByUri(uri);
		}
		else {
			return this.looseFiles.find(val => val.uri.toString() == uri.toString()) ?? this.addonFolder.getSkriptFileByUri(uri);
		}
	}

	/**
	 * finds the places where a function is defined, no matter in which order the files are validated.
	 * the closest definitions win: first this file, then the workspace folder of this file, then everything else.
	 */
	getFunctionDefinitions(name: string, usedIn: SkriptFile): FunctionDefinition[] {
		const ownDefinitions = usedIn.getFunctionDefinitions(name, true);
		if (ownDefinitions.length) {
			return ownDefinitions;
		}

		const ownFolder = this.getSubFolderByUri(usedIn.uri);
		const otherFolders = this.children.filter(folder => folder != ownFolder && folder != this.addonFolder);
		const otherFiles = [...otherFolders.flatMap(folder => folder.getAllFiles()), ...this.looseFiles];
		for (const files of [ownFolder?.getAllFiles() ?? [], otherFiles]) {
			const definitions = files.flatMap(file => file.getFunctionDefinitions(name, false));
			if (definitions.length) {
				return definitions;
			}
		}
		return [];
	}

	invalidateDependents(file: SkriptFile) {
		// the document has changed
		// all files validated 'after' this file need to be updated.
		if (file.parent instanceof SkriptFolder) {
			let fileFound = false;
			for (const folderFile of file.parent.files) {
				if (folderFile == file) {
					fileFound = true;
				}
				if (fileFound) {
					folderFile.invalidate();
				}
			}
			//invalidate all parent subfolders which come after the parent folder of this file
			//'aunts and uncles'
			let currentParent: SkriptFolderContainer = file.parent;
			while (currentParent instanceof SkriptFolder) {
				let folderFound = false;
				if (currentParent != file.parent) {
					for (const parentFile of currentParent.files) {
						parentFile.invalidate();
					}
				}

				for (const uncleFolder of currentParent.parent.children) {
					if (folderFound) {
						uncleFolder.invalidate();
					}
					//don't invalidate the found folder
					if (uncleFolder == currentParent) {
						folderFound = true;
					}
				}
				currentParent = currentParent.parent;
			}

			if (file.parent == this.addonFolder) {
				//this is the addon folder, all files in the workspace depend on this
				for (const folder of this.children) {
					folder.invalidate();
				}
				for (const looseFile of this.looseFiles) {
					looseFile.invalidate();
				}

			}
		}
		else {
			file.invalidate();
		}
	}

	/**
	 * adds a file, or updates the text when it exists already
	 * @returns wether something changed
	 */
	updateFile(document: TextDocument): boolean {
		const uri = URI.parse(document.uri);
		const existingFile = this.getSkriptFileByUri(uri);
		if (existingFile) {
			const isChanged = existingFile.updateContent(document);
			if (isChanged) {
				this.invalidateDependents(existingFile);
			}
			return isChanged;
		}
		const folder = this.getSubFolderByUri(uri)?.createFoldersForUri(uri);
		const file = new SkriptFile(folder ?? this, document);
		if (folder) {
			folder.addFile(file);
			//the files after this file can use its patterns
			this.invalidateDependents(file);
		}
		else {
			this.looseFiles.push(file);
		}
		return true;
	}

	/**
	 * removes a file, or all files in a folder
	 * @param canRemove when passed, only the files which pass this test are removed
	 * @returns the removed files
	 */
	removeFiles(uri: URI, canRemove: (file: SkriptFile) => boolean = () => true): SkriptFile[] {
		const allFiles = [...this.children.filter(folder => folder != this.addonFolder).flatMap(folder => folder.getAllFiles()), ...this.looseFiles];
		const filesToRemove = allFiles.filter(file => isRelativeURI(uri, file.uri) && canRemove(file));
		for (const file of filesToRemove) {
			this.invalidateDependents(file);
			const siblings = file.parent instanceof SkriptFolder ? file.parent.files : this.looseFiles;
			siblings.splice(siblings.indexOf(file), 1);
		}
		return filesToRemove;
	}

	validateTextDocument(document: TextDocument, couldBeChanged = true): void {
		const uri: URI = URI.parse(document.uri);
		if (couldBeChanged || !this.getSkriptFileByUri(uri)) {
			this.updateFile(document);
		}
		const file = this.getSkriptFileByUri(uri);
		if (!file || file.validated) {
			return;
		}

		//the workspace folder which is associated with this file
		const mainSubFolder = this.getSubFolderByUri(uri);

		//every file can use the patterns of the addons
		if (mainSubFolder != this.addonFolder) {
			this.addonFolder.validateRecursively();
		}

		if (mainSubFolder) {
			mainSubFolder.validateRecursively(file);
		}
		//this is a loose file
		else {
			file.validate();
		}
	}
	override getScope(): Scope | undefined {
		//get patterndata from the skript extension folder
		//don't call the getPatternData from the folder, because that will call this workspace again
		//todo:
		//we're checking twice for the addon folder patterns when compiling the addon folder
		//it isn't that bad, because all files in the addon folder should be able to find their patterns
		return this.addonFolder?.scope;
	}

}