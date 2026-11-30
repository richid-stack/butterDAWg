// Loads a folder of drum sounds as a kit: one instrument for each of the first sixteen pads.

import { DirEntry, files } from "../platform/files";
import { isAudioFile } from "../engine/AudioLoader";
import * as beatEdit from "../beat/edit";
import { globals } from "../globals";
import { KitFile, mapKit, Pad } from "./kit";
import { toast } from "../ui/toast";

/** the audio files in a folder; when it has none of its own, those in the folders just below it */
export async function kitFiles(folder: string): Promise<KitFile[]> {
    const entries = await files.list(folder);
    const own = entries.filter((e) => !e.isDirectory && e.name[0] !== "." && isAudioFile(e.name));
    if (own.length > 0) return own.map((e) => ({ name: e.name, path: folder + "/" + e.name }));
    const found: KitFile[] = [];
    for (const dir of entries.filter((e) => e.isDirectory && e.name[0] !== ".")) {
        const inside = await files.list(folder + "/" + dir.name).catch((): DirEntry[] => []);
        for (const e of inside) {
            if (!e.isDirectory && e.name[0] !== "." && isAudioFile(e.name)) found.push({ name: e.name, path: folder + "/" + dir.name + "/" + e.name });
        }
    }
    return found;
}

export function addKit(pads: Pad[], label: string) {
    // the pattern first, so that undoing the kit is one step
    if (!globals.beat.activePattern()) beatEdit.addPattern();
    const made = beatEdit.addInstruments(
        pads.map((p) => ({ name: p.name, paths: [p.path], mode: p.mode, color: p.color, chokeGroup: p.chokeGroup, rootKey: p.rootKey, volume: p.volume })),
        label,
    );
    if (made.length > 0) globals.beat.selectInstrument(made[0].id);
    return made;
}

/** Makes instruments of the sounds in a folder. Returns the pads, empty when the folder has no audio. */
export async function loadKit(folder: string, name?: string): Promise<Pad[]> {
    try {
        const pads = mapKit(await kitFiles(folder));
        if (pads.length === 0) {
            toast("There are no audio files in that folder.", "error");
            return [];
        }
        addKit(pads, "Load kit " + (name ?? folder.replace(/^.*[\\/]/, "")));
        toast("Loaded " + pads.length + " sounds as a kit.");
        return pads;
    } catch (err) {
        console.error("could not load the kit", err);
        toast("Could not load the kit: " + (err instanceof Error ? err.message : String(err)), "error");
        return [];
    }
}
