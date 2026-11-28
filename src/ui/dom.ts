// A tiny helper for building elements in code: h("div", { className: "x", onclick: ... }, "text", child).
// (The windows that came with the app use the JSX stand-in in globals.ts; the beat tools use this, which
// type-checks the properties of each element.)

type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    props: Partial<Omit<HTMLElementTagNameMap[K], "style">> & { style?: string; title?: string } = {},
    ...children: Child[]
): HTMLElementTagNameMap[K] {
    const element = document.createElement(tag);
    const { style, ...rest } = props as { style?: string };
    Object.assign(element, rest);
    if (style) element.style.cssText = style;
    for (const child of children) {
        if (child === null || child === undefined || child === false) continue;
        element.append(child);
    }
    return element;
}

/** an icon from the bundled Font Awesome set */
export function icon(name: string): HTMLElement {
    return h("i", { className: "fa-solid fa-" + name });
}

/** Calls `callback` at most once per animation frame, however often it is asked for. */
export function frameThrottle(callback: () => void): () => void {
    let queued = false;
    return () => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => {
            queued = false;
            callback();
        });
    };
}
