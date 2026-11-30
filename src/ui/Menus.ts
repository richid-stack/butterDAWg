// The FILE and EDIT menus in the header, and the keyboard shortcuts that go with
// them. Menus are built when they are opened, so they always show what is true
// now: whether there is anything to undo, and the recent projects.

import { projects } from "../platform/projects";
import * as edit from "../project/edit";
import { session } from "../project/session";
import { globals } from "../globals";
import * as beatEdit from "../beat/edit";
import { editText } from "./misc/editText";
import { exportWav } from "../project/exportAudio";

export interface MenuItem {
    label?: string;
    shortcut?: string;
    disabled?: boolean;
    action?: () => void;
    sub?: MenuItem[];
    separator?: boolean;
}

const mac = navigator.platform.toLowerCase().includes("mac");
const MOD = mac ? "Cmd+" : "Ctrl+";

async function fileItems(): Promise<MenuItem[]> {
    let recent: Awaited<ReturnType<typeof projects.recent>> = [];
    try {
        recent = await projects.recent();
    } catch (err) {
        console.error("could not read the recent projects", err);
    }
    return [
        { label: "New project", shortcut: MOD + "N", action: () => void session.newProject() },
        { label: "Open…", shortcut: MOD + "O", action: () => void session.openProject() },
        {
            label: "Open recent",
            sub: recent.length
                ? recent.slice(0, 10).map((r) => ({ label: r.name, action: () => void session.openRecent(r.dir) }))
                : [{ label: "(none yet)", disabled: true }],
        },
        { separator: true },
        { label: "Save", shortcut: MOD + "S", action: () => void session.save() },
        { label: "Save as…", shortcut: MOD + "Shift+S", action: () => void session.saveAs() },
        { label: "Collect and save", action: () => void session.collectAndSave() },
        { separator: true },
        {
            label: "Export WAV…",
            shortcut: MOD + "E",
            sub: [
                { label: "24-bit", action: () => void exportWav("pcm24") },
                { label: "16-bit", action: () => void exportWav("pcm16") },
                { label: "32-bit float", action: () => void exportWav("float32") },
            ],
        },
    ];
}

async function editItems(): Promise<MenuItem[]> {
    const h = session.history;
    return [
        { label: h.canUndo() ? "Undo " + h.undoLabel() : "Undo", shortcut: MOD + "Z", disabled: !h.canUndo(), action: () => void edit.undo() },
        { label: h.canRedo() ? "Redo " + h.redoLabel() : "Redo", shortcut: MOD + "Shift+Z", disabled: !h.canRedo(), action: () => void edit.redo() },
    ];
}

function buildItems(items: MenuItem[], close: () => void): HTMLElement[] {
    return items.map((item) => {
        const row = document.createElement("div");
        if (item.separator) {
            row.className = "context_spacer";
            return row;
        }
        row.className = "context_item" + (item.disabled ? " disabled" : "") + (item.sub ? " has_sub" : "");
        const label = document.createElement("span");
        label.textContent = item.label ?? "";
        row.append(label);
        if (item.shortcut) {
            const hint = document.createElement("span");
            hint.className = "shortcut";
            hint.textContent = item.shortcut;
            row.append(hint);
        }
        if (item.sub) {
            const sub = document.createElement("div");
            sub.className = "menu_sub";
            sub.append(...buildItems(item.sub, close));
            row.append(sub);
        } else if (item.action && !item.disabled) {
            row.addEventListener("click", (e) => {
                e.stopPropagation();
                close();
                item.action!();
            });
        }
        return row;
    });
}

/** Shows a menu of items at a place on the screen (a right-click menu); it goes away when something is chosen or the user clicks elsewhere. */
export function showMenu(x: number, y: number, items: MenuItem[]): void {
    const menu = document.createElement("div");
    menu.className = "context_menu menu_dropdown";
    const close = () => {
        menu.remove();
        document.removeEventListener("mousedown", onOutside, true);
        document.removeEventListener("keydown", onKey, true);
    };
    const onOutside = (e: MouseEvent) => {
        if (!menu.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") close();
    };
    menu.append(...buildItems(items, close));
    menu.style.left = x + "px";
    menu.style.top = y + "px";
    document.body.append(menu);
    // keep it on the screen
    const box = menu.getBoundingClientRect();
    if (box.right > window.innerWidth) menu.style.left = Math.max(0, window.innerWidth - box.width - 4) + "px";
    if (box.bottom > window.innerHeight) menu.style.top = Math.max(0, window.innerHeight - box.height - 4) + "px";
    document.addEventListener("mousedown", onOutside, true);
    document.addEventListener("keydown", onKey, true);
}

/** the patterns of the project, and what can be done with the open one: the PATTERNS menu and the selector's menu */
export function patternItems(): MenuItem[] {
    const beat = globals.beat;
    const open = beat.activePattern();
    const items: MenuItem[] = beat.patterns.map((p) => ({
        label: (p.id === beat.activePatternId ? "● " : "   ") + p.name,
        action: () => beat.setActivePattern(p.id),
    }));
    if (items.length > 0) items.push({ separator: true });
    items.push(
        { label: "New pattern", action: () => newPattern() },
        { label: "Duplicate", disabled: !open, action: () => open && beatEdit.duplicatePattern(open) },
        {
            label: "Rename…",
            disabled: !open,
            action: () => {
                const label = document.querySelector(".header_pattern_selector > p") as HTMLElement | null;
                if (open && label) editText(label, open.name, (name) => beatEdit.setPattern(open, "name", name, "Rename pattern"));
            },
        },
        { label: "Delete", disabled: !open, action: () => open && beatEdit.deletePattern(open) },
    );
    return items;
}

/** A new pattern. The first one in a project that has nothing in its playlist yet switches to PAT, so that play is not silent. */
export function newPattern(): void {
    const beat = globals.beat;
    const playlistEmpty = globals.playlist.getTracks().every((t) => t.getSamples().length === 0 && t.getPatternClips().length === 0);
    beatEdit.addPattern();
    if (beat.patterns.length === 1 && playlistEmpty) beat.setScope("pattern");
}

function attach(headerId: string, items: () => Promise<MenuItem[]>): void {
    const header = document.getElementById(headerId)!;
    let open: HTMLElement | null = null;
    const close = () => {
        open?.remove();
        open = null;
        header.classList.remove("menu_open");
        document.removeEventListener("mousedown", onOutside, true);
        document.removeEventListener("keydown", onKey, true);
    };
    const onOutside = (e: MouseEvent) => {
        if (open && !open.contains(e.target as Node) && !header.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") close();
    };
    header.addEventListener("click", async () => {
        if (open) return close();
        const menu = document.createElement("div");
        menu.className = "context_menu menu_dropdown";
        menu.id = headerId + "_dropdown";
        menu.append(...buildItems(await items(), close));
        const box = header.getBoundingClientRect();
        menu.style.left = box.left + "px";
        menu.style.top = box.bottom + "px";
        document.body.append(menu);
        open = menu;
        header.classList.add("menu_open");
        document.addEventListener("mousedown", onOutside, true);
        document.addEventListener("keydown", onKey, true);
    });
}

function isTyping(target: EventTarget | null): boolean {
    const el = target as HTMLElement | null;
    return !!el && (el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA" || el.isContentEditable);
}

export function installMenus(): void {
    attach("header_menu_file", fileItems);
    attach("header_menu_edit", editItems);
    attach("header_menu_patterns", async () => patternItems());
    attach("header_pattern_caret", async () => patternItems());

    // space starts and pauses playback, whichever window is in front
    document.addEventListener("keydown", (e) => {
        if (e.code !== "Space" || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.repeat || isTyping(e.target)) return;
        e.preventDefault();
        globals.engine.toggle().catch((err) => console.error("could not start playback", err));
    });

    document.addEventListener("keydown", (e) => {
        if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
        const key = e.key.toLowerCase();
        // in a text box, Ctrl+Z belongs to the text box
        if ((key === "z" || key === "y") && isTyping(e.target)) return;
        let handled = true;
        if (key === "z" && !e.shiftKey) edit.undo();
        else if ((key === "z" && e.shiftKey) || key === "y") edit.redo();
        else if (key === "s" && !e.shiftKey) void session.save();
        else if (key === "s" && e.shiftKey) void session.saveAs();
        else if (key === "e") void exportWav("pcm24");
        else if (key === "o") void session.openProject();
        else if (key === "n") void session.newProject();
        else handled = false;
        if (handled) e.preventDefault();
    });
}
