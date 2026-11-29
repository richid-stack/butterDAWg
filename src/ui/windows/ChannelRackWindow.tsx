import { Window, WindowType } from "../misc/window";
import { globals } from "../../globals";
import { Item } from "../../PaletteItem";
import { Instrument } from "../../instruments/Instrument";
import { audition } from "../../beat/audition";
import * as beatEdit from "../../beat/edit";
import { DEFAULT_PITCH, NoteData, PatternData, STEP_BEATS, STEPS_PER_BEAT } from "../../beat/data";
import { watchBeat } from "../../beat/watch";
import { patternPosition } from "../../beat/position";
import { session } from "../../project/session";
import { Gesture } from "../../project/edit";
import { led, slider } from "../controls";
import { frameThrottle, h } from "../dom";
import { showMenu } from "../Menus";
import { editText } from "../misc/editText";
import { openInstrumentWindow } from "./InstrumentWindow";
import { openPianoRoll } from "./PianoRollWindow";

// The channel rack: one row for each instrument, and the step sequencer on the right of it. A step is a note that
// sits on the grid (a sixteenth long); the piano roll shows the same notes. Under the rows, a graph shows one
// property of the steps of the selected instrument (how hard, how likely, how many hits, which pitch, where in
// the stereo field) and drawing in it changes them.

type StepProperty = "velocity" | "probability" | "ratchet" | "pitch" | "pan";

const PROPERTIES: Array<{ id: StepProperty; label: string }> = [
    { id: "velocity", label: "Velocity" },
    { id: "probability", label: "Chance" },
    { id: "ratchet", label: "Ratchet" },
    { id: "pitch", label: "Pitch" },
    { id: "pan", label: "Pan" },
];

const DEFAULT_STEP_VELOCITY = 0.8;
const STEP_COUNTS = [16, 32, 48, 64];
const PITCH_RANGE = { low: 36, high: 84 };
const COLOURS = ["#c77d5a", "#8aa05a", "#5a8fc7", "#b0689a", "#c7b35a", "#5ac7b0", "#8f7ac7", "#c75a6b"];

const EPS = 1e-6;

/** the notes of an instrument that start inside step `i` */
function notesInStep(pattern: PatternData, instrument: string, i: number): NoteData[] {
    const start = i * STEP_BEATS;
    return pattern.notes.filter((n) => n.instrument === instrument && n.start >= start - EPS && n.start < start + STEP_BEATS - EPS);
}

/** the value of a step property for display and for painting, from a note */
function valueOf(note: NoteData, property: StepProperty): number {
    switch (property) {
        case "velocity":
            return note.velocity;
        case "probability":
            return note.probability ?? 1;
        case "ratchet":
            return note.ratchet ?? 1;
        case "pitch":
            return note.pitch;
        case "pan":
            return note.pan ?? 0;
    }
}

/** from the height of the mouse in the graph (0 bottom .. 1 top) to the value of the property */
function fromHeight(property: StepProperty, v: number): number {
    v = Math.max(0, Math.min(1, v));
    switch (property) {
        case "velocity":
            return Math.max(0.02, Math.round(v * 100) / 100);
        case "probability":
            return Math.max(0.05, Math.round(v * 20) / 20);
        case "ratchet":
            return 1 + Math.round(v * 7);
        case "pitch":
            return PITCH_RANGE.low + Math.round(v * (PITCH_RANGE.high - PITCH_RANGE.low));
        case "pan":
            return Math.round((v * 2 - 1) * 20) / 20;
    }
}

function setValue(note: NoteData, property: StepProperty, value: number): void {
    switch (property) {
        case "velocity":
            note.velocity = value;
            break;
        case "probability":
            if (value >= 1) delete note.probability;
            else note.probability = value;
            break;
        case "ratchet":
            if (value <= 1) delete note.ratchet;
            else note.ratchet = value;
            break;
        case "pitch":
            note.pitch = value;
            break;
        case "pan":
            if (value === 0) delete note.pan;
            else note.pan = value;
            break;
    }
}

/** the height (0..1) a value is drawn at, and where the bar starts (pan draws from the middle) */
function barOf(property: StepProperty, value: number): { from: number; to: number } {
    switch (property) {
        case "velocity":
        case "probability":
            return { from: 0, to: value };
        case "ratchet":
            return { from: 0, to: (value - 1) / 7 + 0.08 };
        case "pitch":
            return { from: 0, to: Math.max(0.04, Math.min(1, (value - PITCH_RANGE.low) / (PITCH_RANGE.high - PITCH_RANGE.low))) };
        case "pan":
            return value >= 0 ? { from: 0.5, to: 0.5 + value / 2 } : { from: 0.5 + value / 2, to: 0.5 };
    }
}

export class ChannelRackWindow extends Window {
    private unsubscribe: Array<() => void> = [];
    private rows!: HTMLElement;
    private graph!: HTMLElement;
    private info!: HTMLElement;
    private stepsBox!: HTMLElement;
    private swingBox!: HTMLElement;
    private playhead!: HTMLElement;
    private property: StepProperty = "velocity";
    private lastPitch = new Map<string, number>();
    private paint: { instrument: string; on: boolean; gesture: Gesture } | null = null;
    private graphPaint: { gesture: Gesture } | null = null;
    private draw = frameThrottle(() => this.render());

    constructor() {
        super(false);
        this.type = WindowType.ChannelRack;
        this.initialiseContent();
        this.unsubscribe.push(watchBeat(() => this.draw()));
        this.unsubscribe.push(session.onRefresh(() => this.draw()));

        // a sample dragged from the browser onto a row, or onto the empty part of the rack
        const take = (item: Item, x: number, y: number): boolean => this.takeDrop(item, x, y);
        globals.dropTargets.push(take);
        this.unsubscribe.push(() => {
            const i = globals.dropTargets.indexOf(take);
            if (i !== -1) globals.dropTargets.splice(i, 1);
        });
        requestAnimationFrame(() => this.followTransport());
    }

    onClose() {
        this.unsubscribe.forEach((u) => u());
    }

    initialiseContent(): void {
        this.info = h("div", { className: "rack_info" });
        this.stepsBox = h("div", { className: "rack_steps_select" });
        this.swingBox = h("div", { className: "rack_swing" });
        this.rows = h("div", { className: "rack_rows" });
        this.graph = h("div", { className: "rack_graph" });
        this.playhead = h("div", { className: "rack_playhead" });
        this.playhead.style.display = "none";

        const add = h("div", { className: "rack_button", title: "Add an instrument" }, "+ Instrument");
        add.addEventListener("click", () => {
            const box = add.getBoundingClientRect();
            showMenu(box.left, box.bottom, [
                { label: "Empty sampler (drop a sample on it)", action: () => this.addEmptyInstrument() },
                { label: "Gate sampler (for basses and keys)", action: () => this.addEmptyInstrument("gate") },
            ]);
        });
        const roll = h("div", { className: "rack_button", title: "Open the piano roll for the selected instrument" }, "Piano roll");
        roll.addEventListener("click", () => openPianoRoll());

        const toolbar = h("div", { className: "rack_toolbar" }, this.info, this.stepsBox, this.swingBox, h("div", { className: "rack_spacer" }), add, roll);
        const scroll = h("div", { className: "rack_scroll" }, this.rows, this.playhead, this.graph);
        this.get(".content").appendChild(h("div", { className: "rack_wrapper" }, toolbar, scroll));

        this.get(".content").addEventListener("mousedown", (e) => this.onMouseDown(e as MouseEvent));
        this.get(".content").addEventListener("contextmenu", (e) => this.onContextMenu(e as MouseEvent));
        document.addEventListener("mouseup", this.onMouseUp);
        this.unsubscribe.push(() => document.removeEventListener("mouseup", this.onMouseUp));
        document.addEventListener("mousemove", this.onMouseMove);
        this.unsubscribe.push(() => document.removeEventListener("mousemove", this.onMouseMove));

        this.setContentSize(940, 430);
        this.setMinWindowSize(430, 180);
        this.setPosition(Math.max(220, document.getElementById("sidebar")?.clientWidth ?? 200) + 10, (document.querySelector("header")?.clientHeight ?? 60) + 12);
        this.render();
    }

    // ---- drawing ------------------------------------------------------------------------

    private render(): void {
        const beat = globals.beat;
        if (!beat) return;
        const pattern = beat.activePattern();
        const selected = beat.selectedInstrument();

        // the toolbar
        this.info.textContent = pattern ? pattern.name : "No pattern";
        this.stepsBox.replaceChildren(
            ...STEP_COUNTS.map((n) => {
                const steps = pattern ? Math.round(pattern.length * STEPS_PER_BEAT) : 0;
                const b = h("div", { className: "rack_chip" + (steps === n ? " on" : ""), title: n + " steps" }, String(n));
                b.addEventListener("click", () => pattern && beatEdit.setPattern(pattern, "length", n / STEPS_PER_BEAT, "Change pattern length"));
                return b;
            }),
        );
        this.swingBox.replaceChildren(
            h("span", {}, "Swing"),
            pattern
                ? slider({
                      min: 0.5,
                      max: 0.75,
                      step: 0.005,
                      value: pattern.swing ?? 0.5,
                      reset: 0.5,
                      title: "Swing: how late the off-beat sixteenths are (double click for none)",
                      begin: () => beatEdit.swingGesture(pattern),
                      input: (v) => {
                          pattern.swing = v;
                          beat.version++; // the notes move; no window needs to draw again while the slider is being dragged
                      },
                  })
                : null,
        );

        // the rows
        if (!pattern || beat.instruments.length === 0) {
            this.rows.replaceChildren(
                h(
                    "div",
                    { className: "rack_empty" },
                    !pattern ? "Add a pattern with the + next to the pattern name above." : "Drag a sample from the browser onto this window to make an instrument, or use + Instrument.",
                ),
            );
            this.graph.replaceChildren();
            return;
        }
        const steps = Math.max(1, Math.round(pattern.length * STEPS_PER_BEAT));
        this.rows.replaceChildren(...beat.instruments.map((i) => this.row(i, pattern, steps, i === selected)));
        this.drawGraph(pattern, selected, steps);
    }

    private row(instrument: Instrument, pattern: PatternData, steps: number, selected: boolean): HTMLElement {
        const mixer = globals.mixer;
        const channel = instrument.channel === null ? undefined : mixer.getChannels()[instrument.channel];
        const name = h("div", { className: "rack_name", title: "Click to select, double click for the sample and envelope, right click for more" }, instrument.name);
        name.addEventListener("click", () => globals.beat.selectInstrument(instrument.id));
        name.addEventListener("dblclick", () => openInstrumentWindow(instrument));

        const route = h("div", { className: "rack_route", title: "The mixer channel it plays into" }, channel ? String(instrument.channel! + 1) : "–");
        route.addEventListener("click", () => this.routeMenu(instrument, route));

        const head = h(
            "div",
            { className: "rack_head" },
            led(!instrument.isMuted(), instrument.isMuted() ? "Unmute" : "Mute", () => beatEdit.setInstrumentMuted(instrument, !instrument.isMuted())),
            h("div", { className: "rack_swatch", style: "background:" + instrument.color }),
            name,
            slider({
                min: 0,
                max: 1.25,
                step: 0.01,
                value: instrument.getVolume(),
                reset: 1,
                className: "rack_vol",
                title: "Volume",
                begin: () => beatEdit.instrumentVolumeGesture(instrument),
                input: (v) => instrument.setVolume(v),
            }),
            slider({
                min: -1,
                max: 1,
                step: 0.01,
                value: instrument.getPan(),
                reset: 0,
                className: "rack_pan",
                title: "Pan",
                begin: () => beatEdit.instrumentPanGesture(instrument),
                input: (v) => instrument.setPan(v),
            }),
            route,
        );

        const cells = h("div", { className: "rack_cells" });
        for (let i = 0; i < steps; i++) {
            const notes = notesInStep(pattern, instrument.id, i);
            const on = notes.length > 0;
            const step = h("div", { className: "rack_step" + (on ? " on" : "") + (Math.floor(i / 4) % 2 === 1 ? " alt" : "") });
            step.dataset.i = String(i);
            if (on) step.style.setProperty("--v", String(0.45 + 0.55 * Math.max(...notes.map((n) => n.velocity))));
            cells.append(step);
        }
        const row = h("div", { className: "rack_row" + (selected ? " selected" : "") }, head, cells);
        row.dataset.instrument = instrument.id;
        return row;
    }

    private drawGraph(pattern: PatternData, selected: Instrument | undefined, steps: number): void {
        const tabs = h(
            "div",
            { className: "rack_graph_head" },
            ...PROPERTIES.map((p) => {
                const tab = h("div", { className: "rack_tab" + (p.id === this.property ? " on" : "") }, p.label);
                tab.addEventListener("click", () => {
                    this.property = p.id;
                    this.draw();
                });
                return tab;
            }),
            h("div", { className: "rack_graph_for" }, selected ? selected.name : ""),
        );
        const cols = h("div", { className: "rack_graph_cols" });
        for (let i = 0; i < steps; i++) {
            const col = h("div", { className: "rack_col" + (Math.floor(i / 4) % 2 === 1 ? " alt" : "") });
            col.dataset.i = String(i);
            const notes = selected ? notesInStep(pattern, selected.id, i) : [];
            if (notes.length > 0) {
                const { from, to } = barOf(this.property, valueOf(notes[0], this.property));
                col.append(h("div", { className: "rack_bar", style: `bottom:${from * 100}%;height:${Math.max(0.02, to - from) * 100}%;background:${selected!.color}` }));
                if (this.property === "ratchet" || this.property === "pitch") {
                    col.append(h("div", { className: "rack_bar_label" }, String(valueOf(notes[0], this.property))));
                }
            }
            cols.append(col);
        }
        this.graph.replaceChildren(tabs, cols);
    }

    // ---- the playhead -------------------------------------------------------------------

    private followTransport(): void {
        if (!this.element.isConnected) return;
        const pattern = globals.beat?.activePattern();
        const position = patternPosition();
        const step = pattern && position !== null ? Math.floor(position * STEPS_PER_BEAT) : -1;
        const first = this.rows.querySelector(".rack_cells") as HTMLElement | null;
        const target = first && step >= 0 ? (first.children[step] as HTMLElement | undefined) : undefined;
        if (!target) {
            this.playhead.style.display = "none";
        } else {
            const scroller = this.playhead.parentElement!;
            const base = scroller.getBoundingClientRect();
            const box = target.getBoundingClientRect();
            this.playhead.style.display = "block";
            this.playhead.style.left = box.left - base.left + scroller.scrollLeft + "px";
            this.playhead.style.width = box.width + "px";
        }
        requestAnimationFrame(() => this.followTransport());
    }

    // ---- the mouse ----------------------------------------------------------------------

    private pattern(): PatternData | undefined {
        return globals.beat.activePattern();
    }

    private stepAt(target: EventTarget | null): { instrument: string; i: number } | null {
        const el = target as HTMLElement | null;
        const step = el?.closest?.(".rack_step") as HTMLElement | null;
        const row = el?.closest?.(".rack_row") as HTMLElement | null;
        if (!step || !row) return null;
        return { instrument: row.dataset.instrument!, i: parseInt(step.dataset.i!, 10) };
    }

    private setStep(pattern: PatternData, instrumentId: string, i: number, on: boolean): void {
        const start = i * STEP_BEATS;
        const inStep = (n: NoteData) => n.instrument === instrumentId && n.start >= start - EPS && n.start < start + STEP_BEATS - EPS;
        const has = pattern.notes.some(inStep);
        if (on && !has) {
            const instrument = globals.beat.instrument(instrumentId);
            // a step plays the sample at the pitch it was recorded at, unless the pitch graph has said otherwise
            const pitch = this.lastPitch.get(instrumentId) ?? instrument?.zones[0]?.settings.rootKey ?? DEFAULT_PITCH;
            pattern.notes.push({ instrument: instrumentId, start, length: STEP_BEATS, pitch, velocity: DEFAULT_STEP_VELOCITY });
            if (instrument) audition(instrument, pitch, DEFAULT_STEP_VELOCITY);
        } else if (!on && has) {
            pattern.notes = pattern.notes.filter((n) => !inStep(n));
        } else {
            return;
        }
        globals.beat.touch();
    }

    private onMouseDown(e: MouseEvent): void {
        const pattern = this.pattern();
        if (!pattern) return;
        const target = e.target as HTMLElement;

        // the graph under the rows
        const col = target.closest(".rack_col") as HTMLElement | null;
        if (col && e.button === 0) {
            this.graphPaint = { gesture: beatEdit.noteGesture(pattern, "Edit step " + this.property) };
            this.paintGraph(col, e.clientY);
            return;
        }

        const hit = this.stepAt(target);
        if (!hit) return;
        globals.beat.selectInstrument(hit.instrument);
        if (e.button === 2) {
            // right click clears the step (and drags clear more)
            this.paint = { instrument: hit.instrument, on: false, gesture: beatEdit.noteGesture(pattern, "Edit steps") };
            this.setStep(pattern, hit.instrument, hit.i, false);
            return;
        }
        if (e.button !== 0) return;
        const on = notesInStep(pattern, hit.instrument, hit.i).length === 0;
        this.paint = { instrument: hit.instrument, on, gesture: beatEdit.noteGesture(pattern, "Edit steps") };
        this.setStep(pattern, hit.instrument, hit.i, on);
    }

    private onMouseMove = (e: MouseEvent): void => {
        const pattern = this.pattern();
        if (!pattern) return;
        if (this.paint) {
            const hit = this.stepAt(document.elementFromPoint(e.clientX, e.clientY));
            // painting stays in the row it started in
            if (hit && hit.instrument === this.paint.instrument) this.setStep(pattern, hit.instrument, hit.i, this.paint.on);
        } else if (this.graphPaint) {
            const col = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest(".rack_col") as HTMLElement | null;
            if (col) this.paintGraph(col, e.clientY);
        }
    };

    private onMouseUp = (): void => {
        this.paint?.gesture.end();
        this.paint = null;
        this.graphPaint?.gesture.end();
        this.graphPaint = null;
    };

    private paintGraph(col: HTMLElement, clientY: number): void {
        const pattern = this.pattern();
        const instrument = globals.beat.selectedInstrument();
        if (!pattern || !instrument) return;
        const box = col.getBoundingClientRect();
        const value = fromHeight(this.property, 1 - (clientY - box.top) / box.height);
        const notes = notesInStep(pattern, instrument.id, parseInt(col.dataset.i!, 10));
        if (notes.length === 0) return;
        let changed = false;
        for (const note of notes) {
            if (valueOf(note, this.property) !== value) {
                setValue(note, this.property, value);
                changed = true;
            }
        }
        if (this.property === "pitch") this.lastPitch.set(instrument.id, value);
        if (changed) globals.beat.touch();
    }

    private onContextMenu(e: MouseEvent): void {
        e.preventDefault();
        const row = (e.target as HTMLElement).closest(".rack_row") as HTMLElement | null;
        const nameEl = (e.target as HTMLElement).closest(".rack_name") as HTMLElement | null;
        if (!row || !nameEl) return;
        const instrument = globals.beat.instrument(row.dataset.instrument!);
        if (!instrument) return;
        globals.beat.selectInstrument(instrument.id);
        showMenu(e.clientX, e.clientY, [
            { label: "Piano roll", action: () => openPianoRoll() },
            { label: "Sample and envelope…", action: () => openInstrumentWindow(instrument) },
            { separator: true },
            { label: "Rename", action: () => editText(nameEl, instrument.name, (n) => beatEdit.renameInstrument(instrument, n)) },
            {
                label: "Colour",
                sub: COLOURS.map((c) => ({ label: "■ " + c, action: () => beatEdit.setInstrumentColor(instrument, c) })),
            },
            { label: "Route to", sub: this.routeItems(instrument) },
            { separator: true },
            { label: "Remove", action: () => beatEdit.removeInstrument(instrument) },
        ]);
    }

    private routeItems(instrument: Instrument) {
        const channels = globals.mixer.getChannels();
        return [
            { label: "None", action: () => beatEdit.routeInstrument(instrument, null) },
            ...channels.map((c, i) => ({ label: i + 1 + "  " + c.getName(), action: () => beatEdit.routeInstrument(instrument, i) })),
        ];
    }

    private routeMenu(instrument: Instrument, anchor: HTMLElement): void {
        const box = anchor.getBoundingClientRect();
        showMenu(box.left, box.bottom, this.routeItems(instrument));
    }

    private addEmptyInstrument(mode: "oneshot" | "gate" = "oneshot"): void {
        const beat = globals.beat;
        const instrument = beatEdit.addInstrument({ name: "Instrument " + (beat.instruments.length + 1), mode });
        beat.selectInstrument(instrument.id);
        if (!beat.activePattern()) beatEdit.addPattern();
    }

    // ---- a sample dropped from the browser -----------------------------------------------------

    private takeDrop(item: Item, x: number, y: number): boolean {
        const box = this.element.getBoundingClientRect();
        if (x < box.left || x > box.right || y < box.top || y > box.bottom) return false;
        const beat = globals.beat;
        const base = item.title.replace(/\.[^.]+$/, "");
        const row = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest(".rack_row") as HTMLElement | null;
        const target = row ? beat.instrument(row.dataset.instrument!) : undefined;
        if (target) {
            beatEdit.replaceSample(target, item.path);
        } else {
            const instrument = beatEdit.addInstrument({ name: base, paths: [item.path] });
            beat.selectInstrument(instrument.id);
        }
        if (!beat.activePattern()) beatEdit.addPattern();
        return true;
    }
}

let open: ChannelRackWindow | null = null;

/** Shows the channel rack; it is the same window if it is already open. */
export function openChannelRack(): ChannelRackWindow {
    const existing = globals.windows.find((w) => w.getType() === WindowType.ChannelRack) as ChannelRackWindow | undefined;
    if (existing) {
        existing.toFront();
        return existing;
    }
    open = new ChannelRackWindow();
    return open;
}
