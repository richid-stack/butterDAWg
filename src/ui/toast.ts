import { h } from "./dom";

// A short message at the bottom of the window that goes away by itself ("Exported ...", "Could not ...").

let current: HTMLElement | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

export function toast(message: string, kind: "info" | "error" = "info", ms = 4500): void {
    current?.remove();
    if (timer) clearTimeout(timer);
    current = h("div", { className: "toast toast_" + kind, role: "status" }, message);
    document.body.appendChild(current);
    timer = setTimeout(() => {
        current?.remove();
        current = null;
    }, kind === "error" ? Math.max(ms, 8000) : ms);
}
