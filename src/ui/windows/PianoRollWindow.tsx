import { Window, WindowType } from "../misc/window";
import { globals } from "../../globals";
import { Instrument } from "../../instruments/Instrument";
import { audition, release } from "../../beat/audition";
import * as beatEdit from "../../beat/edit";
import { cloneNote, MAX_PITCH, MIN_PITCH, NoteData, PatternData, pitchName } from "../../beat/data";
import { GRID_CHOICES, inScale, KEYBOARD_PIANO, NOTE_ROOTS, quantize, ROLL_CHOICES, RollRamp, rollNote, SCALES, snap, snapDown } from "../../beat/tools";
import { patternPosition } from "../../beat/position";
import { watchBeat } from "../../beat/watch";
import { session } from "../../project/session";
import { Gesture } from "../../project/edit";
import { NoteVoice } from "../../engine/NoteHost";
import { frameThrottle, h } from "../dom";
import { showMenu } from "../Menus";

// The piano roll: the notes of one instrument in the open pattern, drawn on a canvas. The notes of the other
// instruments are shown faintly behind them. Below the notes, the velocity of each one.
//
//   click on an empty place   a note (drag to the right to make it longer)
//   click and drag a note     moves it; drag its right edge to resize; the round handle of a selected note glides its pitch (a slide)
//   right click               deletes (drag to sweep)
//   ctrl/shift + drag         selects a rectangle of notes (or use the Select tool)
//   wheel / shift / ctrl      scrolls up and down / sideways / zooms in time; alt zooms the rows
//   delete, ctrl+A/C/V/D      delete, select all, copy, paste, duplicate; arrows move the selection
//   the computer keyboard (Z S X D C ... and Q 2 W 3 E ...) plays the instrument; with the record button on, it records

const KEYS_WIDTH = 58;
const LANE_HEIGHT = 86;
const EDGE = 6;
/** the glide handle is shown for a few selected notes, not for a whole roll of them */
const MAX_HANDLES = 4;
const BLACK = new Set([1, 3, 6, 8, 10]);

type Tool = "draw" | "select";

type Hit = { note: NoteData; part: "body" | "end" | "slide" };

type Drag =
    | { kind: "move"; gesture: Gesture; orig: Map<NoteData, { start: number; pitch: number }>; downBeat: number; downPitch: number; primary: NoteData; pitch: number }
    | { kind: "resize"; gesture: Gesture; orig: Map<NoteData, { length: number }>; primary: NoteData; downEnd: number; downBeat: number }
    | { kind: "slide"; gesture: Gesture; note: NoteData }
    | { kind: "marquee"; x0: number; y0: number; x1: number; y1: number; base: Set<NoteData> }
    | { kind: "erase"; gesture: Gesture }
    | { kind: "velocity"; gesture: Gesture };

let clipboard: NoteData[] = [];

function saved(key: string, fallback: string): string {
    try {
        return localStorage.getItem("bdp.roll." + key) ?? fallback;
    } catch {
        return fallback;
    }
}
function save(key: string, value: string): void {
    try {
        localStorage.setItem("bdp.roll." + key, value);
    } catch {
        // storage can be unavailable; the setting then lasts until the window closes
    }
}

function rgba(hex: string, alpha: number): string {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
    if (!m) return hex;
    return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${alpha})`;
}

export class PianoRollWindow extends Window {
    private unsubscribe: Array<() => void> = [];
    private ppb = 72; // pixels in a beat
    private rowH = 15; // pixels in a semitone
    private scrollX = 0;
    private scrollY = 0;
    private tool: Tool = "draw";
    private grid = parseFloat(saved("grid", "0.25"));
    private scaleRoot = parseInt(saved("root", "0"), 10) || 0;
    private scaleId = saved("scale", "chromatic");
    private ghosts = saved("ghosts", "1") === "1";
    private recording = false;
    private lastLength = 0;
    private selection = new Set<NoteData>();
    private drag: Drag | null = null;
    private hover = false;
    private mouse = { x: 0, y: 0, in: false };
    private centred: string | null = null;
    private held = new Map<string, { voices: NoteVoice[]; pitch: number; start: number | null }>();
    private heldPitches = new Set<number>();

    private toolbar2!: HTMLElement;
    private gridBox!: HTMLElement;
    private gridCanvas!: HTMLCanvasElement;
    private overlay!: HTMLCanvasElement;
    private keysCanvas!: HTMLCanvasElement;
    private laneCanvas!: HTMLCanvasElement;
    private area!: HTMLElement;
    private areaSize = { w: 0, h: 0 };
    private colours!: { dark: string; darker: string; medium: string; light: string; accent: string; text: string };
    private draw = frameThrottle(() => this.refresh());
    private drawOverlay = frameThrottle(() => this.paintOverlay());
    private lastPlayhead: number | null = null;
    private zoomed = false;

    constructor() {
        super(false);
        this.type = WindowType.PianoRoll;
        this.initialiseContent();
        this.unsubscribe.push(watchBeat(() => this.draw()));
        this.unsubscribe.push(session.onRefresh(() => this.draw()));
        requestAnimationFrame(() => this.followTransport());
        this.connectMidi();
    }

    onClose() {
        this.unsubscribe.forEach((u) => u());
        for (const { voices } of this.held.values()) release(voices);
        this.held.clear();
    }

    onResizeContent(): void {
        if (!this.area) return;
        this.fit();
    }

    // ---- building the window ------------------------------------------------------------

    initialiseContent(): void {
        const style = getComputedStyle(document.documentElement);
        const token = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
        this.colours = {
            dark: token("--bg-dark", "#242f35"),
            darker: token("--bg-darker", "#181e22"),
            medium: token("--bg-medium", "#434c51"),
            light: token("--bg-light", "#646b73"),
            accent: token("--accent-orange", "#f76708"),
            text: "#d2d8dc",
        };

        this.toolbar2 = h("div", { className: "roll_toolbar" });
        this.gridCanvas = h("canvas", { className: "roll_canvas" });
        this.overlay = h("canvas", { className: "roll_canvas roll_overlay" });
        this.keysCanvas = h("canvas", { className: "roll_canvas" });
        this.laneCanvas = h("canvas", { className: "roll_canvas" });
        this.gridBox = h("div", { className: "roll_grid" }, this.gridCanvas, this.overlay);
        const keysBox = h("div", { className: "roll_keys" }, this.keysCanvas);
        const laneLabel = h("div", { className: "roll_lane_label" }, "Velocity");
        const laneBox = h("div", { className: "roll_lane" }, this.laneCanvas);
        this.area = h("div", { className: "roll_area" }, keysBox, this.gridBox, laneLabel, laneBox);
        this.get(".content").appendChild(h("div", { className: "roll_wrapper" }, this.toolbar2, this.area));

        this.gridBox.addEventListener("mousedown", (e) => this.onGridDown(e));
        this.gridBox.addEventListener("contextmenu", (e) => e.preventDefault());
        this.gridBox.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
        laneBox.addEventListener("mousedown", (e) => this.onLaneDown(e));
        laneBox.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
        keysBox.addEventListener("mousedown", (e) => this.onKeysDown(e));
        keysBox.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
        const move = (e: MouseEvent) => this.onMove(e);
        const up = () => this.onUp();
        document.addEventListener("mousemove", move);
        document.addEventListener("mouseup", up);
        this.unsubscribe.push(() => {
            document.removeEventListener("mousemove", move);
            document.removeEventListener("mouseup", up);
        });
        this.element.addEventListener("mouseenter", () => (this.hover = true));
        this.element.addEventListener("mouseleave", () => (this.hover = false));
        this.addEventListener("keydown", (e) => this.onKeyDown(e as KeyboardEvent));
        this.addEventListener("keyup", (e) => this.onKeyUp(e as KeyboardEvent));

        const observer = new ResizeObserver(() => this.fit());
        observer.observe(this.area);
        this.unsubscribe.push(() => observer.disconnect());

        this.setContentSize(1080, 520);
        this.setMinWindowSize(520, 260);
        this.setPosition(Math.max(240, document.getElementById("sidebar")?.clientWidth ?? 200) + 40, (document.querySelector("header")?.clientHeight ?? 60) + 40);
        this.fit();
    }

    private buildToolbar(): void {
        const beat = globals.beat;
        const pattern = beat.activePattern();
        const instrument = beat.selectedInstrument();

        const chip = (label: string, on: boolean, title: string, click: () => void) => {
            const c = h("div", { className: "rack_chip wide" + (on ? " on" : ""), title }, label);
            c.addEventListener("click", click);
            return c;
        };
        const button = (label: string, title: string, click: (e: MouseEvent) => void) => {
            const b = h("div", { className: "rack_button", title }, label);
            b.addEventListener("click", click);
            return b;
        };

        // which instrument
        const who = h("div", { className: "roll_who", title: "The instrument whose notes are edited. Click to change." }, h("span", { className: "rack_swatch", style: "background:" + (instrument?.color ?? "#808080") }), instrument?.name ?? "No instrument");
        who.addEventListener("click", () => {
            const box = who.getBoundingClientRect();
            showMenu(box.left, box.bottom, beat.instruments.map((i) => ({ label: i.name, action: () => beat.selectInstrument(i.id) })));
        });

        // the grid
        const gridSelect = h("select", { className: "inst_select", title: "Snap to this grid" });
        for (const g of GRID_CHOICES) gridSelect.append(h("option", { value: String(g.beats), selected: g.beats === this.grid }, g.label));
        gridSelect.addEventListener("change", () => {
            this.grid = parseFloat(gridSelect.value);
            save("grid", String(this.grid));
            this.draw();
        });
        gridSelect.addEventListener("keydown", (e) => e.stopPropagation());

        // the length of the pattern, in bars
        const bars = pattern ? pattern.length / 4 : 0;
        const lengths = [1, 2, 4, 8].map((n) =>
            chip(String(n), bars === n, n + (n === 1 ? " bar" : " bars") + " long", () => pattern && beatEdit.setPattern(pattern, "length", n * 4, "Change pattern length")),
        );

        // the scale shown behind the notes
        const root = h("select", { className: "inst_select", title: "Root of the scale" });
        NOTE_ROOTS.forEach((n, i) => root.append(h("option", { value: String(i), selected: i === this.scaleRoot }, n)));
        root.addEventListener("change", () => {
            this.scaleRoot = parseInt(root.value, 10);
            save("root", String(this.scaleRoot));
            this.draw();
        });
        const scales = h("select", { className: "inst_select", title: "Highlight the notes of a scale" });
        for (const s of SCALES) scales.append(h("option", { value: s.id, selected: s.id === this.scaleId }, s.label));
        scales.addEventListener("change", () => {
            this.scaleId = scales.value;
            save("scale", this.scaleId);
            this.draw();
        });
        for (const s of [root, scales]) s.addEventListener("keydown", (e) => e.stopPropagation());

        const roll = button("Roll ▾", "Fill the selected notes with hits (hi-hat rolls)", (e) => {
            const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
            const ramp = (r: RollRamp, label: string) =>
                ROLL_CHOICES.map((c) => ({ label: c.label + " " + label, action: () => this.rollSelected(c.perBeat, r) }));
            showMenu(box.left, box.bottom, [
                { label: "Even hits", sub: ramp("flat", "") },
                { label: "Getting louder", sub: ramp("up", "") },
                { label: "Getting quieter", sub: ramp("down", "") },
            ]);
        });

        this.toolbar2.replaceChildren(
            chip("Draw", this.tool === "draw", "Click to add notes", () => this.setTool("draw")),
            chip("Select", this.tool === "select", "Drag a rectangle to select notes", () => this.setTool("select")),
            who,
            h("span", { className: "roll_label" }, "Snap"),
            gridSelect,
            h("span", { className: "roll_label" }, "Bars"),
            ...lengths,
            h("span", { className: "roll_label" }, "Scale"),
            root,
            scales,
            h("div", { className: "rack_spacer" }),
            button("Quantize", "Move the selected notes (or all of them) onto the grid", () => this.quantizeSelected()),
            roll,
            chip("Ghosts", this.ghosts, "Show the notes of the other instruments", () => {
                this.ghosts = !this.ghosts;
                save("ghosts", this.ghosts ? "1" : "0");
                this.draw();
            }),
            chip("Rec", this.recording, "Record the keyboard while the song plays", () => {
                this.recording = !this.recording;
                this.draw();
            }),
        );
        this.toolbar2.querySelector(".roll_who")?.classList.toggle("empty", !instrument);
    }

    private setTool(tool: Tool): void {
        this.tool = tool;
        this.draw();
    }

    // ---- coordinates --------------------------------------------------------------------

    private xOf(beat: number): number {
        return beat * this.ppb - this.scrollX;
    }
    private beatAt(x: number): number {
        return (x + this.scrollX) / this.ppb;
    }
    private yOf(pitch: number): number {
        return (MAX_PITCH - pitch) * this.rowH - this.scrollY;
    }
    private pitchAt(y: number): number {
        return Math.max(MIN_PITCH, Math.min(MAX_PITCH, MAX_PITCH - Math.floor((y + this.scrollY) / this.rowH)));
    }
    private gridHeight(): number {
        return Math.max(0, this.areaSize.h - LANE_HEIGHT);
    }
    private clampScroll(): void {
        const pattern = globals.beat.activePattern();
        const width = Math.max(0, this.areaSize.w - KEYS_WIDTH);
        const total = ((pattern?.length ?? 4) + 2) * this.ppb;
        this.scrollX = Math.max(0, Math.min(this.scrollX, Math.max(0, total - width)));
        this.scrollY = Math.max(0, Math.min(this.scrollY, Math.max(0, (MAX_PITCH + 1) * this.rowH - this.gridHeight())));
    }

    /** the position of the mouse in the grid, from an event */
    private local(e: MouseEvent, box: HTMLElement): { x: number; y: number } {
        const r = box.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top };
    }

    // ---- sizes ----------------------------------------------------------------------------

    private fit(): void {
        const box = this.area.getBoundingClientRect();
        this.areaSize = { w: Math.floor(box.width), h: Math.floor(box.height) };
        const dpr = window.devicePixelRatio || 1;
        const setup = (canvas: HTMLCanvasElement, w: number, h: number) => {
            canvas.style.width = w + "px";
            canvas.style.height = h + "px";
            canvas.width = Math.max(1, Math.floor(w * dpr));
            canvas.height = Math.max(1, Math.floor(h * dpr));
            const ctx = canvas.getContext("2d")!;
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        };
        const gridW = Math.max(1, this.areaSize.w - KEYS_WIDTH);
        setup(this.gridCanvas, gridW, this.gridHeight());
        setup(this.overlay, gridW, this.gridHeight());
        setup(this.keysCanvas, KEYS_WIDTH, this.gridHeight());
        setup(this.laneCanvas, gridW, LANE_HEIGHT);
        this.refresh();
    }

    // ---- what is shown ---------------------------------------------------------------------

    private pattern(): PatternData | undefined {
        return globals.beat.activePattern();
    }

    private instrument(): Instrument | undefined {
        return globals.beat.selectedInstrument();
    }

    /** the notes that are edited here: the selected instrument's in the open pattern */
    private notes(): NoteData[] {
        const pattern = this.pattern();
        const instrument = this.instrument();
        if (!pattern || !instrument) return [];
        return pattern.notes.filter((n) => n.instrument === instrument.id);
    }

    private refresh(): void {
        if (!globals.beat || !this.element.isConnected) return;
        const pattern = this.pattern();
        const instrument = this.instrument();
        // the first time, the pattern fills the window
        if (!this.zoomed && pattern && this.areaSize.w > KEYS_WIDTH + 100) {
            this.zoomed = true;
            this.ppb = Math.max(20, Math.min(140, (this.areaSize.w - KEYS_WIDTH - 24) / pattern.length));
        }
        // what was selected but is gone (deleted, or undone) is not selected any more
        if (pattern) for (const n of [...this.selection]) if (!pattern.notes.includes(n)) this.selection.delete(n);

        // when another instrument is shown, move to where its notes are
        if (instrument && this.centred !== instrument.id) {
            this.centred = instrument.id;
            const mine = this.notes();
            // where its notes are; with none yet, around the note its sample is tuned to (an 808's is low down)
            const centre = mine.length > 0 ? mine.map((n) => n.pitch).sort((a, b) => a - b)[Math.floor(mine.length / 2)] : (instrument.zones[0]?.settings.rootKey ?? 60);
            this.scrollY = (MAX_PITCH - centre) * this.rowH - this.gridHeight() / 2;
            this.scrollX = 0;
        }
        this.clampScroll();
        this.buildToolbar();
        this.paintGrid();
        this.paintKeys();
        this.paintLane();
        this.paintOverlay();
    }

    private paintGrid(): void {
        const ctx = this.gridCanvas.getContext("2d")!;
        const w = parseFloat(this.gridCanvas.style.width);
        const hgt = parseFloat(this.gridCanvas.style.height);
        const c = this.colours;
        const pattern = this.pattern();
        ctx.clearRect(0, 0, w, hgt);

        // the rows
        const top = this.pitchAt(0);
        const bottom = this.pitchAt(hgt);
        for (let p = top; p >= bottom; p--) {
            const y = this.yOf(p);
            const black = BLACK.has(p % 12);
            const inKey = inScale(p, this.scaleRoot, this.scaleId);
            ctx.fillStyle = black ? c.darker : c.dark;
            ctx.fillRect(0, y, w, this.rowH);
            if (this.scaleId !== "chromatic") {
                if (inKey) {
                    ctx.fillStyle = (p - this.scaleRoot) % 12 === 0 ? "rgba(247,103,8,0.22)" : "rgba(123,206,253,0.10)";
                    ctx.fillRect(0, y, w, this.rowH);
                } else {
                    ctx.fillStyle = "rgba(0,0,0,0.28)";
                    ctx.fillRect(0, y, w, this.rowH);
                }
            }
            ctx.fillStyle = "rgba(1,1,2,0.55)";
            ctx.fillRect(0, y + this.rowH - 1, w, 1);
            if (p % 12 === 0) {
                ctx.fillStyle = "rgba(210,216,220,0.18)";
                ctx.fillRect(0, y + this.rowH - 1, w, 1);
            }
        }

        // the time lines: bars, beats, and the grid
        const length = pattern?.length ?? 4;
        const stepBeats = this.grid > 0 ? this.grid : 0.25;
        const first = Math.floor(this.beatAt(0) / stepBeats) * stepBeats;
        const last = this.beatAt(w);
        const drawSteps = stepBeats * this.ppb >= 7;
        for (let b = first; b <= last + 1e-6; b += stepBeats) {
            const x = Math.round(this.xOf(b)) + 0.5;
            const onBar = Math.abs(b / 4 - Math.round(b / 4)) < 1e-6;
            const onBeat = Math.abs(b - Math.round(b)) < 1e-6;
            if (!onBar && !onBeat && !drawSteps) continue;
            ctx.fillStyle = onBar ? "rgba(1,1,2,0.95)" : onBeat ? "rgba(1,1,2,0.7)" : "rgba(1,1,2,0.35)";
            ctx.fillRect(x - 0.5, 0, 1, hgt);
        }
        // past the end of the pattern
        const end = this.xOf(length);
        if (end < w) {
            ctx.fillStyle = "rgba(0,0,0,0.5)";
            ctx.fillRect(Math.max(0, end), 0, w - Math.max(0, end), hgt);
            ctx.fillStyle = c.accent;
            ctx.fillRect(end, 0, 2, hgt);
        }

        // the notes of the other instruments, faintly
        const instrument = this.instrument();
        if (this.ghosts && pattern) {
            for (const n of pattern.notes) {
                if (instrument && n.instrument === instrument.id) continue;
                const other = globals.beat.instrument(n.instrument);
                this.paintNote(ctx, n, rgba(other?.color ?? "#808080", 0.28), false, false);
            }
        }
        // the notes
        for (const n of this.notes()) {
            const alpha = 0.5 + 0.5 * n.velocity;
            this.paintNote(ctx, n, rgba(instrument!.color, alpha), this.selection.has(n), true);
        }
    }

    private paintNote(ctx: CanvasRenderingContext2D, n: NoteData, fill: string, selected: boolean, own: boolean): void {
        const x = this.xOf(n.start);
        const w = Math.max(3, n.length * this.ppb - 1);
        const y = this.yOf(n.pitch) + 1;
        const hgt = this.rowH - 2;
        if (x + w < 0 || x > parseFloat(this.gridCanvas.style.width)) return;
        ctx.fillStyle = fill;
        ctx.fillRect(x, y, w, hgt);
        if (!own) return;
        ctx.strokeStyle = selected ? "#ffffff" : "rgba(0,0,0,0.6)";
        ctx.lineWidth = selected ? 1.5 : 1;
        ctx.strokeRect(x + 0.5, y + 0.5, w - 1, hgt - 1);
        // the hits of a ratchet
        if (n.ratchet && n.ratchet > 1) {
            ctx.fillStyle = "rgba(0,0,0,0.55)";
            for (let i = 1; i < n.ratchet; i++) ctx.fillRect(x + (w * i) / n.ratchet, y, 1, hgt);
        }
        if (w > 30 && this.rowH >= 12) {
            ctx.fillStyle = "rgba(0,0,0,0.75)";
            ctx.font = "9px sans-serif";
            ctx.textBaseline = "middle";
            ctx.fillText(pitchName(n.pitch), x + 3, y + hgt / 2 + 0.5);
        }
        // the glide of a slide note
        if (n.slide) {
            const from = x + (n.slide.at ?? 0) * w;
            const y0 = y + hgt / 2;
            const y1 = this.yOf(n.slide.to) + this.rowH / 2;
            ctx.strokeStyle = "#ffffff";
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(from, y0);
            ctx.lineTo(x + w, y1);
            ctx.stroke();
            ctx.fillStyle = rgba(this.instrument()?.color ?? "#808080", 0.85);
            ctx.fillRect(x + w - 2, y1 - this.rowH / 2 + 1, 2 + 4, this.rowH - 2);
        }
        if (selected && this.selection.size <= MAX_HANDLES) {
            // the handle that glides the pitch
            const hy = n.slide ? this.yOf(n.slide.to) + this.rowH / 2 : y + hgt / 2;
            ctx.fillStyle = "#ffffff";
            ctx.beginPath();
            ctx.arc(x + w, hy, 3.5, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    private paintKeys(): void {
        const ctx = this.keysCanvas.getContext("2d")!;
        const w = KEYS_WIDTH;
        const hgt = parseFloat(this.keysCanvas.style.height);
        ctx.clearRect(0, 0, w, hgt);
        const top = this.pitchAt(0);
        const bottom = this.pitchAt(hgt);
        for (let p = top; p >= bottom; p--) {
            const y = this.yOf(p);
            const black = BLACK.has(p % 12);
            const down = this.heldPitches.has(p);
            ctx.fillStyle = down ? this.colours.accent : black ? "#2a3138" : "#c9d1d6";
            ctx.fillRect(0, y, black ? w * 0.62 : w, this.rowH);
            ctx.fillStyle = "rgba(1,1,2,0.6)";
            ctx.fillRect(0, y + this.rowH - 1, w, 1);
            if (p % 12 === 0 || down) {
                ctx.fillStyle = down ? "#111" : "#3a444b";
                ctx.font = "9px sans-serif";
                ctx.textBaseline = "middle";
                ctx.fillText(pitchName(p), w - 26, y + this.rowH / 2);
            }
        }
    }

    private paintLane(): void {
        const ctx = this.laneCanvas.getContext("2d")!;
        const w = parseFloat(this.laneCanvas.style.width);
        const hgt = LANE_HEIGHT;
        ctx.clearRect(0, 0, w, hgt);
        ctx.fillStyle = this.colours.darker;
        ctx.fillRect(0, 0, w, hgt);
        const stepBeats = this.grid > 0 ? this.grid : 0.25;
        for (let b = Math.floor(this.beatAt(0) / stepBeats) * stepBeats; b <= this.beatAt(w); b += stepBeats) {
            const onBar = Math.abs(b / 4 - Math.round(b / 4)) < 1e-6;
            const onBeat = Math.abs(b - Math.round(b)) < 1e-6;
            if (!onBar && !onBeat) continue;
            ctx.fillStyle = onBar ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.06)";
            ctx.fillRect(Math.round(this.xOf(b)), 0, 1, hgt);
        }
        const instrument = this.instrument();
        if (!instrument) return;
        const usable = hgt - 12;
        for (const n of this.notes()) {
            const x = Math.round(this.xOf(n.start));
            if (x < -4 || x > w + 4) continue;
            const barHeight = Math.max(2, n.velocity * usable);
            const selected = this.selection.has(n);
            ctx.fillStyle = selected ? "#ffffff" : rgba(instrument.color, 0.9);
            ctx.fillRect(x, hgt - barHeight, 3, barHeight);
            ctx.beginPath();
            ctx.arc(x + 1.5, hgt - barHeight, 3.5, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    private paintOverlay(): void {
        const ctx = this.overlay.getContext("2d")!;
        const w = parseFloat(this.overlay.style.width);
        const hgt = parseFloat(this.overlay.style.height);
        ctx.clearRect(0, 0, w, hgt);
        const position = this.lastPlayhead;
        if (position !== null) {
            const x = Math.round(this.xOf(position));
            ctx.fillStyle = this.colours.accent;
            ctx.fillRect(x, 0, 2, hgt);
        }
        const d = this.drag;
        if (d && d.kind === "marquee") {
            const x = Math.min(d.x0, d.x1);
            const y = Math.min(d.y0, d.y1);
            ctx.fillStyle = "rgba(123,206,253,0.14)";
            ctx.fillRect(x, y, Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0));
            ctx.strokeStyle = "rgba(123,206,253,0.9)";
            ctx.setLineDash([4, 3]);
            ctx.strokeRect(x + 0.5, y + 0.5, Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0));
            ctx.setLineDash([]);
        }
    }

    private followTransport(): void {
        if (!this.element.isConnected) return;
        const now = patternPosition();
        if (now !== this.lastPlayhead) {
            this.lastPlayhead = now;
            this.paintOverlay();
        }
        requestAnimationFrame(() => this.followTransport());
    }

    // ---- hit tests -------------------------------------------------------------------------------

    private hit(x: number, y: number): Hit | null {
        const notes = this.notes();
        // the handle of a selected note first: it sticks out of the note
        for (let i = this.selection.size > MAX_HANDLES ? -1 : notes.length - 1; i >= 0; i--) {
            const n = notes[i];
            if (!this.selection.has(n)) continue;
            const hx = this.xOf(n.start + n.length) - 1;
            const hy = n.slide ? this.yOf(n.slide.to) + this.rowH / 2 : this.yOf(n.pitch) + this.rowH / 2;
            if (Math.hypot(x - hx, y - hy) <= 6) return { note: n, part: "slide" };
        }
        for (let i = notes.length - 1; i >= 0; i--) {
            const n = notes[i];
            const left = this.xOf(n.start);
            const right = this.xOf(n.start + n.length);
            const top = this.yOf(n.pitch);
            if (x >= left - 1 && x <= right + 1 && y >= top && y < top + this.rowH) {
                const edge = Math.min(EDGE, Math.max(2, (right - left) / 3));
                return { note: n, part: x >= right - edge ? "end" : "body" };
            }
        }
        return null;
    }

    // ---- the mouse in the grid ---------------------------------------------------------------------

    private onGridDown(e: MouseEvent): void {
        const pattern = this.pattern();
        const instrument = this.instrument();
        if (!pattern || !instrument) return;
        e.preventDefault();
        const { x, y } = this.local(e, this.gridBox);
        const hit = this.hit(x, y);
        const additive = e.shiftKey || e.ctrlKey || e.metaKey;

        if (e.button === 2) {
            // erase: this note and any the mouse sweeps over
            const gesture = beatEdit.noteGesture(pattern, "Delete notes");
            this.drag = { kind: "erase", gesture };
            if (hit) this.erase(hit.note);
            return;
        }
        if (e.button !== 0) return;

        if (hit && hit.part === "slide") {
            this.drag = { kind: "slide", gesture: beatEdit.noteGesture(pattern, "Slide note"), note: hit.note };
            return;
        }
        if (hit) {
            if (additive) {
                if (this.selection.has(hit.note)) this.selection.delete(hit.note);
                else this.selection.add(hit.note);
            } else if (!this.selection.has(hit.note)) {
                this.selection = new Set([hit.note]);
            }
            if (!this.selection.has(hit.note)) {
                this.draw();
                return;
            }
            if (hit.part === "end") {
                const orig = new Map<NoteData, { length: number }>();
                for (const n of this.selection) orig.set(n, { length: n.length });
                this.drag = {
                    kind: "resize",
                    gesture: beatEdit.noteGesture(pattern, "Resize notes"),
                    orig,
                    primary: hit.note,
                    downEnd: hit.note.start + hit.note.length,
                    downBeat: this.beatAt(x),
                };
            } else {
                const orig = new Map<NoteData, { start: number; pitch: number }>();
                for (const n of this.selection) orig.set(n, { start: n.start, pitch: n.pitch });
                this.drag = {
                    kind: "move",
                    gesture: beatEdit.noteGesture(pattern, "Move notes"),
                    orig,
                    downBeat: this.beatAt(x),
                    downPitch: this.pitchAt(y),
                    primary: hit.note,
                    pitch: hit.note.pitch,
                };
                audition(instrument, hit.note.pitch, hit.note.velocity, 0.25);
            }
            this.draw();
            return;
        }

        // an empty place
        if (this.tool === "select" || additive) {
            this.drag = { kind: "marquee", x0: x, y0: y, x1: x, y1: y, base: additive ? new Set(this.selection) : new Set() };
            if (!additive) this.selection.clear();
            this.draw();
            return;
        }
        const grid = this.grid;
        const start = Math.max(0, Math.min(pattern.length - (grid > 0 ? grid : 0.0625), snapDown(this.beatAt(x), grid)));
        const length = this.lastLength > 0 ? this.lastLength : grid > 0 ? grid : 0.25;
        const pitch = this.pitchAt(y);
        const gesture = beatEdit.noteGesture(pattern, "Add note");
        const note: NoteData = { instrument: instrument.id, start, length, pitch, velocity: 0.8 };
        pattern.notes.push(note);
        this.selection = new Set([note]);
        globals.beat.touch();
        audition(instrument, pitch, note.velocity, 0.3);
        this.drag = {
            kind: "resize",
            gesture,
            orig: new Map([[note, { length }]]),
            primary: note,
            downEnd: start + length,
            downBeat: this.beatAt(x),
        };
    }

    private erase(note: NoteData): void {
        const pattern = this.pattern();
        if (!pattern) return;
        const i = pattern.notes.indexOf(note);
        if (i === -1) return;
        pattern.notes.splice(i, 1);
        this.selection.delete(note);
        globals.beat.touch();
    }

    private onMove(e: MouseEvent): void {
        const d = this.drag;
        const pattern = this.pattern();
        const instrument = this.instrument();
        const rect = this.gridBox.getBoundingClientRect();
        this.mouse = { x: e.clientX - rect.left, y: e.clientY - rect.top, in: true };
        if (!d || !pattern || !instrument) return;
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        const free = e.altKey; // alt: no snapping
        const grid = free ? 0 : this.grid;

        if (d.kind === "move") {
            const delta = this.beatAt(x) - d.downBeat;
            const o = d.orig.get(d.primary)!;
            let shift = snap(o.start + delta, grid) - o.start;
            let pitchShift = this.pitchAt(y) - d.downPitch;
            // keep every selected note inside the pattern and the keyboard
            for (const [, v] of d.orig) {
                shift = Math.max(shift, -v.start);
                pitchShift = Math.max(MIN_PITCH - v.pitch, Math.min(MAX_PITCH - v.pitch, pitchShift));
            }
            for (const n of this.selection) {
                const from = d.orig.get(n);
                if (!from) continue;
                n.start = Math.min(Math.max(0, from.start + shift), Math.max(0, pattern.length - 0.0625));
                n.pitch = from.pitch + pitchShift;
                if (n.slide) n.slide = { ...n.slide };
            }
            if (d.primary.pitch !== d.pitch) {
                d.pitch = d.primary.pitch;
                audition(instrument, d.primary.pitch, d.primary.velocity, 0.2);
            }
            globals.beat.touch();
        } else if (d.kind === "resize") {
            const minimum = grid > 0 ? grid : 0.0625;
            const end = snap(d.downEnd + (this.beatAt(x) - d.downBeat), grid);
            const change = Math.max(minimum, end - d.primary.start) - d.orig.get(d.primary)!.length;
            for (const n of this.selection) {
                const from = d.orig.get(n);
                if (from) n.length = Math.max(minimum, from.length + change);
            }
            globals.beat.touch();
        } else if (d.kind === "slide") {
            const target = this.pitchAt(y);
            const n = d.note;
            if (target === n.pitch) delete n.slide;
            else n.slide = { to: target, at: n.slide?.at };
            globals.beat.touch();
        } else if (d.kind === "marquee") {
            d.x1 = x;
            d.y1 = y;
            const x0 = Math.min(d.x0, d.x1);
            const x1 = Math.max(d.x0, d.x1);
            const y0 = Math.min(d.y0, d.y1);
            const y1 = Math.max(d.y0, d.y1);
            const picked = new Set(d.base);
            for (const n of this.notes()) {
                const nx0 = this.xOf(n.start);
                const nx1 = this.xOf(n.start + n.length);
                const ny = this.yOf(n.pitch);
                if (nx1 >= x0 && nx0 <= x1 && ny + this.rowH >= y0 && ny <= y1) picked.add(n);
            }
            this.selection = picked;
            this.draw();
            this.drawOverlay();
        } else if (d.kind === "erase") {
            const hit = this.hit(x, y);
            if (hit) this.erase(hit.note);
        } else if (d.kind === "velocity") {
            this.paintVelocity(e);
        }
    }

    private onUp(): void {
        const d = this.drag;
        if (!d) return;
        this.drag = null;
        if ("gesture" in d) d.gesture.end();
        if (d.kind === "resize") {
            // the next note drawn is as long as this one
            this.lastLength = d.primary.length;
        }
        this.draw();
        this.drawOverlay();
    }

    private onWheel(e: WheelEvent): void {
        e.preventDefault();
        const box = this.gridBox.getBoundingClientRect();
        const x = Math.max(0, e.clientX - box.left);
        if (e.ctrlKey || e.metaKey) {
            // zoom in time around the mouse
            const before = this.beatAt(x);
            this.ppb = Math.max(8, Math.min(600, this.ppb * Math.exp(-e.deltaY / 300)));
            this.scrollX = before * this.ppb - x;
        } else if (e.altKey) {
            const before = (this.scrollY + (e.clientY - box.top)) / this.rowH;
            this.rowH = Math.max(8, Math.min(32, this.rowH * Math.exp(-e.deltaY / 400)));
            this.scrollY = before * this.rowH - (e.clientY - box.top);
        } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
            this.scrollX += e.shiftKey ? e.deltaY : e.deltaX;
        } else {
            this.scrollY += e.deltaY;
        }
        this.clampScroll();
        this.paintGrid();
        this.paintKeys();
        this.paintLane();
        this.paintOverlay();
    }

    // ---- the velocity lane --------------------------------------------------------------------------

    private onLaneDown(e: MouseEvent): void {
        const pattern = this.pattern();
        if (!pattern || e.button !== 0) return;
        e.preventDefault();
        this.drag = { kind: "velocity", gesture: beatEdit.noteGesture(pattern, "Change velocity") };
        this.paintVelocity(e);
    }

    private paintVelocity(e: MouseEvent): void {
        const box = this.laneCanvas.getBoundingClientRect();
        const x = e.clientX - box.left;
        const y = e.clientY - box.top;
        const velocity = Math.max(0.02, Math.min(1, Math.round((1 - (y - 6) / (LANE_HEIGHT - 12)) * 100) / 100));
        let best: NoteData | null = null;
        let bestDistance = 7;
        for (const n of this.notes()) {
            const d = Math.abs(this.xOf(n.start) + 1.5 - x);
            if (d <= bestDistance && (d < bestDistance || this.selection.has(n))) {
                best = n;
                bestDistance = d;
            }
        }
        if (best && best.velocity !== velocity) {
            best.velocity = velocity;
            globals.beat.touch();
        }
    }

    // ---- the keys on the left -----------------------------------------------------------------------

    private onKeysDown(e: MouseEvent): void {
        const instrument = this.instrument();
        if (!instrument || e.button !== 0) return;
        const box = this.keysCanvas.getBoundingClientRect();
        const pitch = this.pitchAt(e.clientY - box.top);
        this.press("mouse", pitch, 0.8);
        const up = () => {
            this.lift("mouse");
            document.removeEventListener("mouseup", up);
        };
        document.addEventListener("mouseup", up);
    }

    // ---- editing the selection ----------------------------------------------------------------------

    private chosen(): NoteData[] {
        return this.notes().filter((n) => this.selection.has(n));
    }

    private quantizeSelected(): void {
        const pattern = this.pattern();
        if (!pattern) return;
        const chosen = this.chosen();
        const targets = chosen.length > 0 ? chosen : this.notes();
        beatEdit.editNotes(pattern, "Quantize", () => {
            quantize(targets, this.grid > 0 ? this.grid : 0.25);
        });
    }

    private rollSelected(perBeat: number, ramp: RollRamp): void {
        const pattern = this.pattern();
        const chosen = this.chosen();
        if (!pattern || chosen.length === 0) return;
        const made: NoteData[] = [];
        beatEdit.editNotes(pattern, "Roll", (notes) => {
            for (const note of chosen) {
                const hits = rollNote(note, perBeat, ramp);
                if (hits.length < 2) continue;
                const at = notes.indexOf(note);
                if (at !== -1) notes.splice(at, 1);
                notes.push(...hits);
                made.push(...hits);
            }
        });
        if (made.length > 0) this.selection = new Set(made);
        this.draw();
    }

    private deleteSelected(): void {
        const pattern = this.pattern();
        const chosen = new Set(this.chosen());
        if (!pattern || chosen.size === 0) return;
        beatEdit.editNotes(pattern, "Delete notes", (notes) => {
            for (let i = notes.length - 1; i >= 0; i--) if (chosen.has(notes[i])) notes.splice(i, 1);
        });
        this.selection.clear();
        this.draw();
    }

    private copy(): void {
        clipboard = this.chosen().map(cloneNote);
    }

    private paste(): void {
        const pattern = this.pattern();
        const instrument = this.instrument();
        if (!pattern || !instrument || clipboard.length === 0) return;
        const first = Math.min(...clipboard.map((n) => n.start));
        const target = this.mouse.in ? Math.max(0, snapDown(this.beatAt(this.mouse.x), this.grid)) : 0;
        const made = clipboard.map((n) => ({ ...cloneNote(n), instrument: instrument.id, start: n.start - first + target }));
        beatEdit.editNotes(pattern, "Paste notes", (notes) => notes.push(...made));
        this.selection = new Set(made);
        this.draw();
    }

    private duplicate(): void {
        const pattern = this.pattern();
        const chosen = this.chosen();
        if (!pattern || chosen.length === 0) return;
        const first = Math.min(...chosen.map((n) => n.start));
        const last = Math.max(...chosen.map((n) => n.start + n.length));
        const unit = this.grid > 0 ? this.grid : 0.25;
        const span = Math.max(unit, Math.ceil((last - first) / unit - 1e-9) * unit);
        const made = chosen.map((n) => ({ ...cloneNote(n), start: n.start + span }));
        beatEdit.editNotes(pattern, "Duplicate notes", (notes) => notes.push(...made));
        this.selection = new Set(made);
        this.draw();
    }

    private nudge(beats: number, semitones: number): void {
        const pattern = this.pattern();
        const instrument = this.instrument();
        const chosen = this.chosen();
        if (!pattern || chosen.length === 0) return;
        const low = Math.min(...chosen.map((n) => n.pitch));
        const high = Math.max(...chosen.map((n) => n.pitch));
        const earliest = Math.min(...chosen.map((n) => n.start));
        const pitchShift = Math.max(MIN_PITCH - low, Math.min(MAX_PITCH - high, semitones));
        const timeShift = Math.max(-earliest, beats);
        beatEdit.editNotes(pattern, "Move notes", () => {
            for (const n of chosen) {
                n.start += timeShift;
                n.pitch += pitchShift;
            }
        });
        if (instrument && pitchShift !== 0) audition(instrument, chosen[0].pitch, chosen[0].velocity, 0.2);
        this.draw();
    }

    // ---- the computer keyboard and MIDI ------------------------------------------------------------------

    private octave = 3; // the octave that Z..M play, in the C3 = 48 numbering used by the keys

    private typing(target: EventTarget | null): boolean {
        const tag = (target as HTMLElement | null)?.tagName;
        return tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA";
    }

    private onKeyDown(e: KeyboardEvent): void {
        if (!this.hover || this.typing(e.target) || e.repeat) return;
        const command = e.ctrlKey || e.metaKey;
        if (command) {
            const key = e.key.toLowerCase();
            if (key === "a") this.selection = new Set(this.notes());
            else if (key === "c") this.copy();
            else if (key === "v") this.paste();
            else if (key === "d") this.duplicate();
            else if (key === "x") {
                this.copy();
                this.deleteSelected();
            } else return;
            e.preventDefault();
            this.draw();
            return;
        }
        if (e.key === "Delete" || e.key === "Backspace") {
            this.deleteSelected();
            e.preventDefault();
            return;
        }
        const step = this.grid > 0 ? this.grid : 0.0625;
        const arrows: Record<string, [number, number]> = {
            ArrowLeft: [-step, 0],
            ArrowRight: [step, 0],
            ArrowUp: [0, e.shiftKey ? 12 : 1],
            ArrowDown: [0, e.shiftKey ? -12 : -1],
        };
        if (arrows[e.key] && this.selection.size > 0) {
            this.nudge(...arrows[e.key]);
            e.preventDefault();
            return;
        }
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") return;
        if (e.code === "Minus" || e.code === "Equal") {
            this.octave = Math.max(0, Math.min(8, this.octave + (e.code === "Equal" ? 1 : -1)));
            return;
        }
        const offset = KEYBOARD_PIANO[e.code];
        if (offset !== undefined && !e.altKey) {
            const pitch = Math.min(MAX_PITCH, (this.octave + 1) * 12 + offset);
            this.press(e.code, pitch, 0.8);
            e.preventDefault();
        }
    }

    private onKeyUp(e: KeyboardEvent): void {
        if (this.held.has(e.code)) this.lift(e.code);
    }

    /** a key goes down (keyboard, MIDI or the keys on the left): the instrument sounds, and a recording takes it */
    private press(id: string, pitch: number, velocity: number): void {
        const instrument = this.instrument();
        if (!instrument || this.held.has(id)) return;
        const voices = audition(instrument, pitch, velocity, 8);
        const at = this.recording ? patternPosition() : null;
        this.held.set(id, { voices, pitch, start: at });
        this.heldVelocity.set(id, velocity);
        this.heldPitches.add(pitch);
        this.paintKeys();
    }

    private heldVelocity = new Map<string, number>();

    private lift(id: string): void {
        const key = this.held.get(id);
        if (!key) return;
        this.held.delete(id);
        const velocity = this.heldVelocity.get(id) ?? 0.8;
        this.heldVelocity.delete(id);
        release(key.voices);
        this.heldPitches.delete(key.pitch);
        const pattern = this.pattern();
        const instrument = this.instrument();
        if (pattern && instrument && key.start !== null) {
            const now = patternPosition();
            const grid = this.grid > 0 ? this.grid : 0.25;
            let length = now === null ? grid : now >= key.start ? now - key.start : pattern.length - key.start;
            // a drum hit is one step; a held note is as long as it was held, on the grid
            length = instrument.sampler.mode === "oneshot" ? grid : Math.max(grid, snap(length, grid));
            const start = Math.min(Math.max(0, snap(key.start, this.grid)), pattern.length - 0.0625);
            const note: NoteData = { instrument: instrument.id, start, length, pitch: key.pitch, velocity };
            beatEdit.editNotes(pattern, "Record note", (notes) => notes.push(note));
        }
        this.paintKeys();
    }

    private connectMidi(): void {
        const request = (navigator as Navigator & { requestMIDIAccess?: (o?: object) => Promise<MIDIAccess> }).requestMIDIAccess;
        if (!request) return;
        let access: MIDIAccess | null = null;
        const onMessage = (event: MIDIMessageEvent) => {
            const data = event.data;
            if (!data || data.length < 3) return;
            const status = data[0] & 0xf0;
            const id = "midi" + data[1];
            if (status === 0x90 && data[2] > 0) this.press(id, data[1], Math.max(0.02, data[2] / 127));
            else if (status === 0x80 || (status === 0x90 && data[2] === 0)) this.lift(id);
        };
        const attach = () => {
            if (!access) return;
            access.inputs.forEach((input) => (input.onmidimessage = onMessage));
        };
        request
            .call(navigator)
            .then((a) => {
                if (!this.element.isConnected) return;
                access = a;
                a.onstatechange = attach;
                attach();
                this.unsubscribe.push(() => {
                    a.inputs.forEach((input) => (input.onmidimessage = null));
                    a.onstatechange = null;
                });
            })
            .catch(() => {
                // no MIDI, or it is not allowed: the computer keyboard still works
            });
    }
}

/** Opens the piano roll for the selected instrument (the same window if it is open already). */
export function openPianoRoll(): PianoRollWindow {
    const existing = globals.windows.find((w) => w.getType() === WindowType.PianoRoll) as PianoRollWindow | undefined;
    if (existing) {
        existing.toFront();
        return existing;
    }
    const w = new PianoRollWindow();
    w.toFront();
    return w;
}
