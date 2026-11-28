import { Window, WindowType } from "../misc/window";
import { globals } from "../../globals";
import { Instrument, Zone } from "../../instruments/Instrument";
import * as beatEdit from "../../beat/edit";
import { pitchName, parsePitch, SamplerMode } from "../../beat/data";
import { watchBeat } from "../../beat/watch";
import { session } from "../../project/session";
import { slider } from "../controls";
import { frameThrottle, h } from "../dom";
import { Item } from "../../PaletteItem";

// The settings of one instrument: how a note is played (a drum hit, or held like a bass), the envelope, the choke
// group, and the samples with the keys and velocities they answer to.

const basename = (path: string) => path.replace(/^.*[\\/]/, "");

export class InstrumentWindow extends Window {
    private unsubscribe: Array<() => void> = [];
    private target: Instrument | null = null;
    private body!: HTMLElement;
    private draw = frameThrottle(() => this.render());

    constructor(instrument: Instrument) {
        super(false);
        this.type = WindowType.Instrument;
        this.target = instrument;
        this.initialiseContent();
        this.unsubscribe.push(watchBeat(() => this.draw()));
        this.unsubscribe.push(session.onRefresh(() => this.draw()));
        const take = (item: Item, x: number, y: number): boolean => {
            const box = this.element.getBoundingClientRect();
            if (x < box.left || x > box.right || y < box.top || y > box.bottom || !this.target) return false;
            beatEdit.addZone(this.target, item.path);
            return true;
        };
        globals.dropTargets.unshift(take);
        this.unsubscribe.push(() => {
            const i = globals.dropTargets.indexOf(take);
            if (i !== -1) globals.dropTargets.splice(i, 1);
        });
    }

    onClose() {
        this.unsubscribe.forEach((u) => u());
    }

    show(instrument: Instrument): void {
        this.target = instrument;
        this.render();
    }

    initialiseContent(): void {
        this.body = h("div", { className: "inst_body" });
        this.get(".content").appendChild(h("div", { className: "inst_wrapper" }, this.body));
        this.setContentSize(560, 420);
        this.setMinWindowSize(360, 200);
        this.setPosition(Math.max(260, document.getElementById("sidebar")?.clientWidth ?? 200) + 70, (document.querySelector("header")?.clientHeight ?? 60) + 60);
        this.render();
    }

    private render(): void {
        const instrument = this.target;
        if (!instrument || !globals.beat.instruments.includes(instrument)) {
            this.target = globals.beat?.selectedInstrument() ?? null;
            if (!this.target) {
                this.body.replaceChildren(h("div", { className: "rack_empty" }, "No instrument."));
                return;
            }
        }
        const inst = this.target!;
        const s = inst.sampler;

        const mode = (id: SamplerMode, label: string, title: string) => {
            const chip = h("div", { className: "rack_chip wide" + (s.mode === id ? " on" : ""), title }, label);
            chip.addEventListener("click", () => beatEdit.setSampler(inst, { mode: id }, "Change mode"));
            return chip;
        };

        const env = (label: string, key: "attack" | "decay" | "sustain" | "release", max: number, unit: string) => {
            const readout = h("span", { className: "inst_value" }, format(s[key], unit));
            const input = slider({
                min: 0,
                max,
                step: max / 400,
                value: s[key],
                title: label,
                begin: () => beatEdit.samplerGesture(inst, "Change envelope"),
                input: (v) => {
                    inst.sampler = { ...inst.sampler, [key]: v };
                    readout.textContent = format(v, unit);
                },
            });
            return h("label", { className: "inst_row" }, h("span", { className: "inst_label" }, label), input, readout);
        };

        const choke = h("select", { className: "inst_select", title: "Instruments in the same choke group cut each other off" });
        for (let g = 0; g <= 8; g++) choke.append(h("option", { value: String(g), selected: s.chokeGroup === g }, g === 0 ? "None" : "Group " + g));
        choke.addEventListener("change", () => beatEdit.setSampler(inst, { chokeGroup: parseInt(choke.value, 10) }, "Change choke group"));

        const keySwitch = s.keySwitch;
        const ks = h("div", { className: "inst_keyswitch" });
        const ksOn = h("input", { type: "checkbox", checked: !!keySwitch });
        ksOn.addEventListener("change", () =>
            beatEdit.setSampler(inst, { keySwitch: ksOn.checked ? { low: 24, high: 35, default: 24 } : undefined }, "Change key switches"),
        );
        ks.append(h("label", {}, ksOn, " Key switches"));
        if (keySwitch) {
            ks.append(
                pitchInput("From", keySwitch.low, (v) => beatEdit.setSampler(inst, { keySwitch: { ...keySwitch, low: v } }, "Change key switches")),
                pitchInput("To", keySwitch.high, (v) => beatEdit.setSampler(inst, { keySwitch: { ...keySwitch, high: v } }, "Change key switches")),
                pitchInput("Start with", keySwitch.default ?? keySwitch.low, (v) => beatEdit.setSampler(inst, { keySwitch: { ...keySwitch, default: v } }, "Change key switches")),
            );
        }

        const zones = h("div", { className: "inst_zones" });
        if (inst.zones.length === 0) zones.append(h("div", { className: "rack_empty" }, "No sample yet. Drag one here from the browser."));
        for (const zone of inst.zones) zones.append(this.zoneRow(inst, zone));

        this.body.replaceChildren(
            h(
                "div",
                { className: "inst_head" },
                h("div", { className: "rack_swatch", style: "background:" + inst.color }),
                h("div", { className: "inst_name" }, inst.name),
                mode("oneshot", "One-shot", "Plays the whole sample, however short the note (drums)"),
                mode("gate", "Gate", "Held as long as the note, then released (basses, keys)"),
            ),
            h("div", { className: "inst_section" }, "Envelope"),
            env("Attack", "attack", 2, "s"),
            env("Decay", "decay", 4, "s"),
            env("Sustain", "sustain", 1, ""),
            env("Release", "release", 4, "s"),
            h("div", { className: "inst_section" }, "Voice"),
            h("label", { className: "inst_row" }, h("span", { className: "inst_label" }, "Choke"), choke),
            ks,
            h("div", { className: "inst_section" }, "Samples"),
            zones,
        );
    }

    private zoneRow(inst: Instrument, zone: Zone): HTMLElement {
        const z = zone.settings;
        const set = (patch: Partial<typeof z>, label?: string) => beatEdit.setZone(zone, patch, label);
        const num = (label: string, value: number, apply: (v: number) => void, step = 1, min?: number, max?: number) => {
            const input = h("input", { type: "number", className: "inst_num", value: String(value), step: String(step), title: label });
            if (min !== undefined) input.min = String(min);
            if (max !== undefined) input.max = String(max);
            input.addEventListener("keydown", (e) => e.stopPropagation());
            input.addEventListener("change", () => {
                const v = parseFloat(input.value);
                if (Number.isFinite(v)) apply(v);
            });
            return h("label", { className: "inst_field" }, h("span", {}, label), input);
        };
        const volume = slider({
            min: 0,
            max: 2,
            step: 0.01,
            value: z.volume,
            reset: 1,
            title: "Sample volume",
            begin: () => beatEdit.zoneGesture(zone, "Change sample volume"),
            input: (v) => (zone.settings = { ...zone.settings, volume: v }),
        });
        const loop = h("input", { type: "checkbox", checked: z.loop !== null, title: "Loop the whole sample while a note is held (gate mode)" });
        loop.addEventListener("change", () => {
            const length = zone.buffer?.duration ?? 0;
            set({ loop: loop.checked && length > 0 ? { start: 0, end: length } : null }, "Change loop");
        });
        const remove = h("div", { className: "rack_button small", title: "Remove this sample" }, "Remove");
        remove.addEventListener("click", () => beatEdit.removeZone(inst, zone));

        return h(
            "div",
            { className: "inst_zone" + (zone.hasFailed() ? " failed" : "") },
            h(
                "div",
                { className: "inst_zone_head" },
                h("div", { className: "inst_zone_name", title: zone.path }, basename(zone.path) + (zone.hasFailed() ? " (could not be read)" : "")),
                remove,
            ),
            h(
                "div",
                { className: "inst_zone_grid" },
                pitchInput("Keys from", z.keyLow, (v) => set({ keyLow: Math.min(v, z.keyHigh) }, "Change key range")),
                pitchInput("to", z.keyHigh, (v) => set({ keyHigh: Math.max(v, z.keyLow) }, "Change key range")),
                pitchInput("Plays at", z.rootKey, (v) => set({ rootKey: v }, "Change root key")),
                num("Vel from", z.velLow, (v) => set({ velLow: Math.max(1, Math.min(v, z.velHigh)) }, "Change velocity range"), 1, 1, 127),
                num("to", z.velHigh, (v) => set({ velHigh: Math.min(127, Math.max(v, z.velLow)) }, "Change velocity range"), 1, 1, 127),
                num("Tune (cents)", z.tune, (v) => set({ tune: v }, "Change tuning"), 1, -1200, 1200),
                num("Round robin of", z.seqLength ?? 0, (v) => set({ seqLength: v >= 2 ? Math.round(v) : undefined }, "Change round robin"), 1, 0, 16),
                num("Turn", z.seqPosition ?? 0, (v) => set({ seqPosition: Math.max(0, Math.round(v)) }, "Change round robin"), 1, 0, 15),
                num("Follows keys %", z.keytrack ?? 100, (v) => set({ keytrack: v === 100 ? undefined : v }, "Change key tracking"), 5, 0, 100),
                num("Velocity %", Math.round((z.veltrack ?? 1) * 100), (v) => set({ veltrack: v === 100 ? undefined : v / 100 }, "Change velocity tracking"), 5, 0, 100),
                h("label", { className: "inst_field" }, h("span", {}, "Volume"), volume),
                h("label", { className: "inst_field" }, h("span", {}, "Loop"), loop),
            ),
        );
    }
}

function format(v: number, unit: string): string {
    if (unit === "s") return v < 1 ? Math.round(v * 1000) + " ms" : v.toFixed(2) + " s";
    return Math.round(v * 100) + " %";
}

/** a note field that takes "C3", "F#2" or a number */
function pitchInput(label: string, value: number, apply: (v: number) => void): HTMLElement {
    const input = h("input", { type: "text", className: "inst_num pitch", value: pitchName(value), title: label });
    input.addEventListener("keydown", (e) => e.stopPropagation());
    input.addEventListener("change", () => {
        const text = input.value.trim();
        const v = parsePitch(text) ?? (/^\d+$/.test(text) ? Math.min(127, parseInt(text, 10)) : null);
        if (v === null) input.value = pitchName(value);
        else apply(v);
    });
    return h("label", { className: "inst_field" }, h("span", {}, label), input);
}

/** Opens the instrument's settings (the same window is reused). */
export function openInstrumentWindow(instrument: Instrument): InstrumentWindow {
    const existing = globals.windows.find((w) => w.getType() === WindowType.Instrument) as InstrumentWindow | undefined;
    if (existing) {
        existing.show(instrument);
        existing.toFront();
        return existing;
    }
    const w = new InstrumentWindow(instrument);
    w.toFront();
    return w;
}
