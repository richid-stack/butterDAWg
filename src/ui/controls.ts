import { Gesture } from "../project/edit";
import { h } from "./dom";

// Small controls the beat windows share: a slider whose drag is one undo step, a knob-like number, a toggle.

export interface SliderOptions {
    min: number;
    max: number;
    step?: number;
    value: number;
    /** the undo step of a drag: called when the mouse goes down, and `end()` is called when it is let go */
    begin?: () => Gesture;
    /** the new value, while dragging */
    input: (value: number) => void;
    title?: string;
    className?: string;
    /** a double click puts this value back */
    reset?: number;
}

export function slider(o: SliderOptions): HTMLInputElement {
    const input = h("input", {
        type: "range",
        min: String(o.min),
        max: String(o.max),
        step: String(o.step ?? (o.max - o.min) / 200),
        value: String(o.value),
        className: "bdp_slider " + (o.className ?? ""),
        title: o.title ?? "",
    });
    let gesture: Gesture | null = null;
    input.addEventListener("pointerdown", () => {
        gesture = o.begin ? o.begin() : null;
    });
    input.addEventListener("input", () => o.input(parseFloat(input.value)));
    const finish = () => {
        gesture?.end();
        gesture = null;
    };
    input.addEventListener("change", finish);
    input.addEventListener("pointerup", finish);
    if (o.reset !== undefined) {
        input.addEventListener("dblclick", () => {
            const g = o.begin ? o.begin() : null;
            input.value = String(o.reset);
            o.input(o.reset as number);
            g?.end();
        });
    }
    // keys that belong to the slider are not shortcuts
    input.addEventListener("keydown", (e) => e.stopPropagation());
    return input;
}

/** a lamp that is on or off (the mute LED of a row) */
export function led(on: boolean, title: string, toggle: () => void): HTMLElement {
    const el = h("div", { className: "bdp_led" + (on ? " on" : ""), title });
    el.addEventListener("click", (e) => {
        e.stopPropagation();
        toggle();
    });
    return el;
}
