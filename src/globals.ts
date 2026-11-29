import { ContextMenu } from "./ui/Components/ContextMenu"
import { Window } from "./ui/misc/window";
import { Mixer } from "./core/Mixer";
import { Playlist } from "./core/Playlist";
import { Track } from "./core/Track";
import { TrackComponent } from "./Track";
import { Channel } from "./core/Channel";
import { Engine } from "./engine/Engine";
import { Beat } from "./beat/Beat";
import { files } from "./platform/files";

class Globals {
	mixer: Mixer;
	playlist: Playlist;
	// the instruments of the channel rack and the patterns made for them
	beat: Beat;
	// where the mouse last was while something was being dragged from the sidebar, and who wants to take a drop of it
	lastMouse = { x: 0, y: 0 };
	dropTargets: Array<(item: import("./PaletteItem").Item, x: number, y: number) => boolean> = [];

	tracks: Array<TrackComponent> = [];
	channels: Array<Channel> = [];
	context_menus: Array<ContextMenu> = []; // all open context menus
	windows: Array<Window> = [];
	//audio_graph_nodes: Array<AudioGraphNode> = [];
	plugins: string[] = [];

	deactivate_space_to_play: boolean = false;

	// contains the currently dragged element
	current_drag_element: Draggable | null = null;
	// contains the preview object for the drag element
	// without clearing the drag element holder variable
	current_drag_element_preview: any = null;

	// the track that the current context menu, if any,
	// was opened on
	current_context_track: Track;

	// pixels per beat on the playlist (this changes with the zoom)
	xsnap: number = 20;

	// the audio engine: the audio context, the transport (position, tempo, loop),
	// the scheduler that starts clips on time, and the cache of decoded samples
	engine: Engine = new Engine({ bpm: 150, readBytes: (path) => files.readBytes(path) });

	get audiocontext(): AudioContext {
		return this.engine.ctx;
	}

	get bpm(): number {
		return this.engine.transport.tempo.bpm;
	}

	set bpm(bpm: number) {
		this.engine.setBpm(bpm);
	}

	get is_playing(): boolean {
		return this.engine.transport.isPlaying;
	}

	header_help_text: HTMLElement = document.getElementById("header_help_text");

	// description width (93px) + half of line cursor width (16px)
	line_cursor_offset: number = 93 - 6;

	palette_indent_width: number = 25;
	sidebar: HTMLElement = document.getElementById("sidebar");

	// toggle button colors
	green: string = "rgb(50, 255, 32)"; // #32ff17
	grey: string = "rgb(126, 135, 125)"; // #7e877d
}

export var globals = new Globals();

//const wavefile = require("wavefile");
//const Speaker = require("speaker");
//const stream = require("stream");
//var {Howl, Howler} = require("howler");
//const { WaveFile } = require("wavefile");

export var cumulativeOffset = function (element: HTMLElement) {
	var top = 0, left = 0;
	do {
		top += element.offsetTop || 0;
		left += element.offsetLeft || 0;
		element = <HTMLElement>element.offsetParent;
	} while (element);

	return {
		top: top,
		left: left
	};
};

// draggable class for objects that will be draggable
export class Draggable {

	element: HTMLElement;

	initializeDragListener() {
		this.element.addEventListener("mousedown", (e) => {
			// only the main button drags; a right click opens a menu
			if (e.button !== 0) { return; }
			globals.current_drag_element = this;
		});
	}

	getDragElement() {
		throw "Abstract function of Draggable is not implemented";
	}

	onDragEnd() {

	}
}

var drag_container = document.getElementById("drag_container");
document.addEventListener("mouseup", () => {
	if (globals.current_drag_element !== null) {
		globals.current_drag_element.onDragEnd();
		drag_container.style.display = "none";
		// a click that never moved has not made the dragged copy yet
		drag_container.firstChild?.remove();
		globals.current_drag_element = null;
		globals.current_drag_element_preview = null;
	}
});


// cheaty hacky stuff for using tsx
// (tsc compiles the tsx code to js by replacing every html element with Reacts
//  createElement function, but i don't use React. So i have to emulate the React
//  module with this class and give it a (!) createElement method)
class ReactSubstitution {
	createElement(tagName: any, attrs = {}, ...children: any) {
		const elem = Object.assign(document.createElement(tagName), attrs)
		for (const child of children) {
			if (Array.isArray(child)) elem.append(...child)
			else elem.append(child)
		}
		return elem
	}
}
export const React = new ReactSubstitution();

// conversion functions: the playlist is laid out in beats, xsnap pixels to a beat
export function beats_to_px(beats: number) { return beats * globals.xsnap; }

export function px_to_beats(px: number) { return px / globals.xsnap; }

export function snap(x: number) {
	let space = globals.xsnap;
	while (space > 80) {
		space /= 2;
	}
	return x - (x % space);
}

// cheaty stuff
export function sleep(milliseconds: number) {
	const date = Date.now();
	let currentDate = 0;
	do {
		currentDate = Date.now();
	} while (currentDate! - date < milliseconds);
}

export function createElement(HTML: string) {
	let a = document.createElement("div");
	a.innerHTML = HTML;
	return <HTMLElement>a.firstChild;
}

export function setPixel(imageData: ImageData, x:number, y:number, r:number, g:number, b:number, a:number) {
    var index = 4 * (x + y * imageData.width);
    imageData.data[index+0] = r;
    imageData.data[index+1] = g;
    imageData.data[index+2] = b;
    imageData.data[index+3] = a;
}


// Audio stuff
//globals.audiocontext.audioWorklet.addModule("built/AudioNodes/passthrough.js").then(() => { console.log("loaded passthrough module"); });
//audiocontext.suspend();
/*const plugin_src_folder = "./AudioNodes";
const delay = (ms: number) => new Promise(res => setTimeout(res, ms));
readdirSync(plugin_src_folder, {withFileTypes: true}).forEach((file) => {
	console.log(plugin_src_folder + "/" + file.name)
	globals.audiocontext.audioWorklet.addModule(plugin_src_folder + "/" + file.name).then(() => {
		console.log("successfully loaded " + file.name.split(".")[0] + "-plugin");
	});
});*/

// temp
/*export class PassthroughNode extends AudioWorkletNode {
	constructor(context: BaseAudioContext, options: AudioWorkletNodeOptions, callback: Function) {
		// set options here
		super(context, 'passthrough', options);

		// configure port for communication with the audioprocessor
		this.port.addEventListener("message", (m) => {
			callback(m.data.volume);
		});
		this.port.start();
	}
}*/

export var sidebar_folder_colors: { [name: string]: string } = {
	"0Current project": "#aa8070",
	"1Recent files": "#7ca366",
	"2Plugin database": "#6781a4",
	"3Plugin presets": "#8f6080",
	"4Channel presets": "#8f6080",
	"5Mixer presets": "#8f6080",
	"6Scores": "#8f6080",
	"Backup": "#7ca366",
	"Clipboard files": "#6b818d",
	"Demo projects": "#689880",
	"Envelopes": "#6b818d",
	"IL shared data": "#689880",
	"Impulses": "#6b818d",
	"Misc": "#6b818d",
	"My projects": "#689880",
	"Packs": "#6781a4",
	"Project bones": "#aa8070",
	"Recorded": "#6b818d",
	"Rendered": "#6b818d",
	"Sliced audio": "#6b818d",
	"Soundfonts": "#6b818d",
	"Speech": "#689880",
	"Templates": "#689880"
};

export function insertAfter(newNode: Node, existingNode: Node) {
	existingNode.parentNode.insertBefore(newNode, existingNode.nextSibling);
}

export function currently_hovered_track() {
	let t: TrackComponent = null;
	globals.tracks.forEach(track => {
		if (track.getElement().matches(":hover")) {
			t = track;
		}
	});
	return t;
}

export interface Connectable {
	// return the audio node !preceeding! Audio objects should connect to
    getAudioNode(): AudioNode;
}

export function addDragListener(element: HTMLElement, listener: (event: MouseEvent) => any, documentWide: boolean = false) {
	element.addEventListener("mousedown", () => {
		if (documentWide) {
			document.addEventListener("mousemove", listener);
		} else {
			element.addEventListener("mousemove", listener);
		}
	})
	if (documentWide) {
		document.addEventListener("mouseup", () => {
			document.removeEventListener("mousemove", listener)
		});
	} else {
		element.addEventListener("mouseup", () => {
			element.removeEventListener("mousemove", listener);
		});
	}
}