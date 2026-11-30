import { globals, Draggable, sidebar_folder_colors, insertAfter } from "./globals";
import { files } from "./platform/files";
import { isAudioFile } from "./engine/AudioLoader";
import { Sample, SampleSource } from "./core/Sample";
import * as edit from "./project/edit";

// One row of the sidebar: a folder, an audio file or some other file. Folders
// list their contents when they are opened, so a big library costs nothing
// until you look inside it. Audio files can be dragged onto the playlist.

export class Item extends Draggable implements SampleSource {
	/** where the file or folder is */
	readonly path: string;
	readonly isDirectory: boolean;
	readonly isAudio: boolean;
	active: boolean;
	indent: number;
	children: Array<Item>;
	title: string;
	private opening = false;
	/** set by the browser: what a right click on a row does */
	static onContextMenu: ((item: Item, x: number, y: number) => void) | null = null;
	/** what a right click on this row does, when it is not the usual (a library's own menu) */
	contextHandler: ((x: number, y: number) => void) | null = null;
	/** a folder of a library lists only the folders and the audio in it: libraries are full of files that are not sounds */
	readonly audioOnly: boolean;

	constructor(title: string, path: string, isDirectory: boolean, indent = 0, audioOnly = false) {
		super();
		this.audioOnly = audioOnly;
		this.path = path;
		this.isDirectory = isDirectory;
		this.isAudio = !isDirectory && isAudioFile(title);
		this.active = false;
		this.indent = indent;
		this.children = [];
		this.title = title;

		// construct container
		var a = document.createElement("div");
		a.classList.add("sidebar_item_lvl1");
		var dedicated_color = sidebar_folder_colors[title];
		a.style.color = dedicated_color === undefined ? "var(--bg-light)" : dedicated_color;
		a.style.paddingLeft = indent * globals.palette_indent_width + "px";
		this.element = a;
		// add icon
		var type_icon = document.createElement("i");
		if (this.isAudio) {
			type_icon.classList.add("fa-solid");
			type_icon.classList.add("fa-file-audio");
			this.initializeDragListener();
			// start reading and decoding the file when the mouse goes down on it,
			// so that it is ready by the time it is dropped on the playlist
			a.addEventListener("mousedown", () => {
				globals.engine.samples.load(this.path).catch((err) => console.error("could not load " + this.path, err));
			});
		} else if (isDirectory) {
			type_icon.classList.add("fa-regular");
			type_icon.classList.add("fa-folder");
		} else {
			type_icon.classList.add("fa-solid");
			type_icon.classList.add("fa-file");
		}
		a.appendChild(type_icon);
		// add text object
		var b = document.createElement("div");
		b.classList.add("sidebar_item_lvl1_text");
		b.textContent = title;
		a.appendChild(b);

		this.initializeEventListeners();
	}

	initializeEventListeners() {
		this.element.addEventListener("contextmenu", (e) => {
			if (this.contextHandler) {
				e.preventDefault();
				this.contextHandler(e.clientX, e.clientY);
				return;
			}
			if (!Item.onContextMenu || !(this.isDirectory || this.isAudio)) { return; }
			e.preventDefault();
			Item.onContextMenu(this, e.clientX, e.clientY);
		});
		this.element.addEventListener("click", () => {
			if (!this.isDirectory) { return; }
			if (this.active) {
				this.active = false;
				this.close();
			} else {
				this.active = true;
				this.open();
			}
		});
	}

	getDragElement() {
		return this.element.children[1];
	}

	/** the mouse was let go: a clip that was being dragged onto the playlist stays there, and it can be undone */
	onDragEnd() {
		// a window may take the file (the channel rack makes an instrument of it)
		if (this.isAudio) {
			for (const take of globals.dropTargets) {
				if (!take(this, globals.lastMouse.x, globals.lastMouse.y)) continue;
				// the mouse may have passed over the playlist on its way: the preview clip it left there is not wanted
				const left = globals.current_drag_element_preview;
				if (left instanceof Sample && left.track) left.track.removeSample(left);
				return;
			}
		}
		const preview = globals.current_drag_element_preview;
		if (preview instanceof Sample && preview.track) {
			edit.recordAddClip(preview);
		}
	}

	close() {
		this.children.forEach(item => {
			item.close();
			item.remove();
		});
		this.children = [];
	}

	/** lists the folder and adds a row for each file in it that is worth showing */
	async open() {
		if (!this.isDirectory || this.opening) { return; }
		this.opening = true;
		try {
			const entries = await files.list(this.path);
			// the folder may have been closed again while it was being listed
			if (!this.active) { return; }
			// each row goes after the previous one, so the folder's order is kept
			let previous = this.element;
			for (const entry of entries) {
				// hidden files (".DS_Store", ".gitkeep") are not for the user
				if (entry.name[0] === ".") { continue; }
				if (this.audioOnly && !entry.isDirectory && !isAudioFile(entry.name)) { continue; }
				const item = new Item(entry.name, this.path + "/" + entry.name, entry.isDirectory, this.indent + 1, this.audioOnly);
				item.appendAfter(previous);
				previous = item.element;
				this.children.push(item);
			}
		} catch (err) {
			console.error("could not open " + this.path, err);
		} finally {
			this.opening = false;
		}
	}

	remove() {
		this.element.remove();
	}

	appendToSidebar() {
		globals.sidebar.appendChild(this.element);
	}

	appendAfter(element: HTMLElement) {
		this.element.style.color = element.style.color;
		insertAfter(this.element, element);
	}
}
