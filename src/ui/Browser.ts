import { globals } from "../globals";
import { Item } from "../PaletteItem";
import { libraries, Library } from "../platform/libraries";
import { forgetLibrary, indexLibrary, IndexedFile, search } from "../library";
import { loadKit } from "../library/loadKit";
import * as beatEdit from "../beat/edit";
import { showDialog } from "./Dialog";
import { h } from "./dom";
import { showMenu } from "./Menus";
import { toast } from "./toast";

// The sidebar's library part: the folders the user added (read where they are), a search over all of them, and
// the right-click menus on folders and sounds (load a folder as a drum kit, make an instrument of a sound).

let results!: HTMLElement;
let libraryRows: Array<Item | HTMLElement> = [];
let heading!: HTMLElement;
let input!: HTMLInputElement;
let searchTimer: number | null = null;
let searchToken = 0;
const known = new Map<string, Library>();

function basename(path: string) {
    return path.replace(/^.*[\\/]/, "");
}

/** a sound in the search results: draggable like any in the tree, with the folder it lives in */
function resultItem(file: IndexedFile): HTMLElement {
    const item = new Item(file.name, file.path, false, 0);
    item.element.title = (known.get(file.library)?.name ?? "") + (file.folder ? "/" + file.folder : "") + "/" + file.name;
    const where = h("div", { className: "sidebar_result_where" }, file.folder || known.get(file.library)?.name || "");
    item.element.appendChild(where);
    return item.element;
}

async function runSearch(query: string): Promise<void> {
    const token = ++searchToken;
    if (query.trim() === "") {
        results.replaceChildren();
        results.style.display = "none";
        return;
    }
    results.style.display = "block";
    results.replaceChildren(h("div", { className: "sidebar_note" }, "Searching…"));
    const all: IndexedFile[] = [];
    for (const lib of known.values()) {
        if (lib.missing) continue;
        try {
            all.push(...(await indexLibrary(lib)));
        } catch (err) {
            console.error("could not read " + lib.name, err);
        }
    }
    if (token !== searchToken) return; // a newer search is running
    const hits = search(all, query);
    results.replaceChildren(
        h("div", { className: "sidebar_note" }, hits.length === 0 ? "Nothing found." : hits.length >= 200 ? "First 200 matches" : hits.length + " found"),
        ...hits.map(resultItem),
    );
}

async function addLibrary(): Promise<void> {
    try {
        const lib = await libraries.add();
        if (lib) {
            await refreshLibraries();
            toast("Added " + lib.name + ". It stays where it is; nothing is copied.");
        }
    } catch (err) {
        toast("Could not add that folder: " + (err instanceof Error ? err.message : String(err)), "error");
    }
}

async function removeLibrary(lib: Library): Promise<void> {
    const answer = await showDialog({
        title: "Remove library",
        message: "Remove “" + lib.name + "” from the browser? The files stay on your computer, and projects that use them keep working while they are there.",
        buttons: [{ label: "Cancel", cancel: true }, { label: "Remove", primary: true }],
    });
    if (answer !== 1) return;
    await libraries.remove(lib.id);
    forgetLibrary(lib.id);
    await refreshLibraries();
}

async function allowBundling(lib: Library): Promise<void> {
    if (lib.bundle) {
        await libraries.setBundle(lib.id, false);
        await refreshLibraries();
        return;
    }
    const answer = await showDialog({
        title: "Ship this library with the app?",
        message:
            "“" + lib.name + "” would be allowed to be packaged inside the app for other people to use. Only say yes if you made these sounds or have the rights to give them to others. Nothing is shipped until you build a release; this only marks the library.",
        buttons: [{ label: "Cancel", cancel: true }, { label: "I have the rights", primary: true }],
    });
    if (answer === 1) {
        await libraries.setBundle(lib.id, true);
        await refreshLibraries();
    }
}

function libraryMenu(lib: Library, x: number, y: number): void {
    showMenu(x, y, [
        { label: "Load as drum kit", action: () => void loadKit(lib.path, lib.name), disabled: lib.missing },
        { separator: true },
        { label: lib.bundle ? "Not allowed to ship with the app" : "Allow shipping with the app…", action: () => void allowBundling(lib) },
        { label: "Look for new files", action: () => { forgetLibrary(lib.id); toast("The next search looks at the folder again."); } },
        { label: "Remove from the browser", action: () => void removeLibrary(lib) },
    ]);
}

/** called by the sidebar rows when one is right-clicked */
function itemMenu(item: Item, x: number, y: number): void {
    if (item.isDirectory) {
        showMenu(x, y, [{ label: "Load as drum kit", action: () => void loadKit(item.path, item.title) }]);
    } else if (item.isAudio) {
        const make = (mode: "oneshot" | "gate") => () => {
            if (!globals.beat.activePattern()) beatEdit.addPattern();
            const instrument = beatEdit.addInstrument({ name: item.title.replace(/\.[^.]+$/, ""), paths: [item.path], mode });
            globals.beat.selectInstrument(instrument.id);
        };
        showMenu(x, y, [
            { label: "Make an instrument (drum hit)", action: make("oneshot") },
            { label: "Make an instrument (held notes: bass, keys)", action: make("gate") },
        ]);
    }
}

async function refreshLibraries(): Promise<void> {
    // what a library had open goes with it
    for (const row of libraryRows) {
        if (row instanceof Item) row.close();
        row.remove();
    }
    libraryRows = [];
    known.clear();
    let list: Library[] = [];
    try {
        list = await libraries.list();
    } catch (err) {
        console.error("could not read the library list", err);
    }
    let previous: HTMLElement = heading;
    for (const lib of list) {
        known.set(lib.id, lib);
        const item = new Item(lib.name, lib.path, true, 0, true);
        item.element.title = lib.path + (lib.missing ? " (not found)" : "");
        item.element.classList.add("sidebar_library");
        if (lib.missing) item.element.classList.add("missing");
        item.contextHandler = (x, y) => libraryMenu(lib, x, y);
        item.appendAfter(previous);
        previous = item.element;
        libraryRows.push(item);
    }
    if (list.length === 0) {
        const hint = h("div", { className: "sidebar_note" }, "Add a folder of samples to browse and search it here. It is read where it is; nothing is copied.");
        previous.after(hint);
        libraryRows.push(hint);
    }
    if (input.value.trim() !== "") void runSearch(input.value);
}

export function initBrowser(): void {
    const sidebar = globals.sidebar;
    const add = h("div", { className: "sidebar_add", title: "Add a folder of samples" }, "+ Add");
    add.addEventListener("click", () => void addLibrary());
    heading = h("div", { className: "sidebar_heading" }, h("span", {}, "Libraries"), add);
    input = h("input", { type: "text", className: "sidebar_search_input", placeholder: "Search your libraries…", spellcheck: false }) as HTMLInputElement;
    input.addEventListener("keydown", (e) => e.stopPropagation());
    input.addEventListener("input", () => {
        if (searchTimer) clearTimeout(searchTimer);
        searchTimer = window.setTimeout(() => { void runSearch(input.value); }, 150);
    });
    results = h("div", { className: "sidebar_results" });
    results.style.display = "none";
    const bar = h("div", { className: "sidebar_search_bar" }, input);

    const header = sidebar.querySelector(".sidebar_header");
    header?.after(bar);
    bar.after(results);
    // the app's own folder comes first in the list; libraries go at the end
    sidebar.appendChild(heading);
    document.getElementById("sidebar_search")?.addEventListener("click", () => input.focus());

    Item.onContextMenu = itemMenu;
    void refreshLibraries();
}
