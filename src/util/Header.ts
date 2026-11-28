import { globals } from "../globals";
import { PlaylistWindow } from "../ui/windows/PlaylistWindow";
import { MixerWindow } from "../ui/windows/MixerWindow";
import { WindowType } from "../ui/misc/window";
import { AudioGraphWindow } from "../ui/windows/AudioGraphWindow";
import { msToTime } from "./time";
import { session } from "../project/session";
import * as edit from "../project/edit";
import { watchBeat } from "../beat/watch";
import { newPattern, patternItems, showMenu } from "../ui/Menus";
import { openChannelRack } from "../ui/windows/ChannelRackWindow";
import { openPianoRoll } from "../ui/windows/PianoRollWindow";

// bpm count drag functionality
var bpm_count = document.querySelector(".bpm");
var bpm_count_text = document.getElementById("bpm_count");
function showBpm() {
	bpm_count_text.textContent = Math.round(globals.bpm).toString();
}
function bpm_drag(e: MouseEvent) {
	// the engine keeps the music in beats, so a tempo change moves the sound but not the clips
	globals.bpm = Math.min(999, Math.max(1, globals.bpm - e.movementY / 4));
	showBpm();
}
bpm_count.addEventListener("mousedown", () => {
	// one drag is one undo step
	const drag = edit.tempoGesture();
	document.addEventListener("mousemove", bpm_drag);
	document.addEventListener("mouseup", () => {
		document.removeEventListener("mousemove", bpm_drag);
		drag.end();
	}, { once: true });
});
showBpm();
// undo, redo and opening a project can change the tempo
session.onRefresh(showBpm);
session.onLoaded(showBpm);

// play and stop buttons
const playButton = document.querySelector(".play");
const stopButton = document.querySelector(".reset");
playButton.addEventListener("click", () => {
	globals.engine.toggle().catch((err) => console.error("could not start playback", err));
});
stopButton.addEventListener("click", () => {
	globals.engine.stop();
});

// the time label under the header, and the play button, follow the engine
const timeLabel = document.querySelector(".header_time > label");
const playIcon = playButton.querySelector("i");
let shownTime = "";
let shownPlaying: boolean | null = null;
function frame() {
	const engine = globals.engine;
	const position = engine.transport.isPlaying ? engine.displayPosition() : engine.transport.position;
	const text = msToTime(Math.max(0, engine.transport.tempo.secondsAt(position)) * 1000);
	if (text !== shownTime) {
		shownTime = text;
		timeLabel.textContent = text;
	}
	if (engine.transport.isPlaying !== shownPlaying) {
		shownPlaying = engine.transport.isPlaying;
		playIcon.classList.toggle("fa-play", !shownPlaying);
		playIcon.classList.toggle("fa-pause", shownPlaying);
	}
	requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// PAT / SONG: play the open pattern in a loop, or the playlist
const scope_pat = document.querySelector(".scope_pat") as HTMLElement;
const scope_song = document.querySelector(".scope_song") as HTMLElement;
scope_pat.addEventListener("click", () => globals.beat.setScope("pattern"));
scope_song.addEventListener("click", () => globals.beat.setScope("song"));

// the pattern selector: the name of the open pattern; click for the list, wheel or the arrows for the next and the
// previous one, drag up and down to go through them
const patternName = document.querySelector(".header_pattern_selector > p") as HTMLElement;
const patternSelector = document.querySelector(".header_pattern_selector") as HTMLElement;
function stepPattern(by: number) {
	const beat = globals.beat;
	if (beat.patterns.length === 0) return;
	const at = beat.patterns.findIndex((p) => p.id === beat.activePatternId);
	const next = Math.max(0, Math.min(beat.patterns.length - 1, (at === -1 ? 0 : at) + by));
	beat.setActivePattern(beat.patterns[next].id);
}
patternSelector.querySelector("#bpm_add")!.addEventListener("click", (e) => { e.stopPropagation(); stepPattern(-1); });
patternSelector.querySelector("#bpm_sub")!.addEventListener("click", (e) => { e.stopPropagation(); stepPattern(1); });
patternSelector.addEventListener("wheel", (e) => { e.preventDefault(); stepPattern((e as WheelEvent).deltaY > 0 ? 1 : -1); }, { passive: false });
patternName.addEventListener("click", (e) => {
	const box = patternSelector.getBoundingClientRect();
	showMenu(box.left, box.bottom, patternItems());
	e.stopPropagation();
});
document.getElementById("header_pattern_plus")!.addEventListener("click", () => newPattern());

// the buttons and the selector show what is true now
watchBeat(() => {
	const beat = globals.beat;
	scope_pat.classList.toggle("scope_pat_clicked", beat.scope === "pattern");
	scope_song.classList.toggle("scope_song_clicked", beat.scope === "song");
	if (!patternName.querySelector("input")) patternName.textContent = beat.activePattern()?.name ?? "No pattern";
});

// channel rack and piano roll
document.querySelector(".header_rack").addEventListener("click", () => openChannelRack());
document.querySelector(".header_pianoroll").addEventListener("click", () => openPianoRoll());

// mixer
document.querySelector(".header_mixer").addEventListener("click", () => {
  if (windowTypeOpen(WindowType.Mixer)) {
    console.log("mixer window already open");
  } else {
    console.log("open mixer window");
    new MixerWindow();
  }
});

// playlist
document.querySelector(".header_playlist").addEventListener("click", () => {
  if (windowTypeOpen(WindowType.Playlist)) {
    console.log("playlist window already open");
  } else {
    console.log("open playlist window");
    new PlaylistWindow();
  }
});

// audio graph
document.querySelector(".header_audio_graph").addEventListener("click", () => {
    new AudioGraphWindow();
});

export function windowTypeOpen(windowType: WindowType): boolean {
  for (let i = 0; i < globals.windows.length; i++) {
    const type = globals.windows[i].getType();
    if (type !== undefined && type == windowType) {
      return true;
    }
  }
  return false;
}