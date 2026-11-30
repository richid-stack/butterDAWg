// The index of the user's libraries: every audio file in them, found by walking the folders once and kept in memory,
// so a search is instant even over tens of thousands of samples. The files stay where they are.

import { DirEntry, files } from "../platform/files";
import { isAudioFile } from "../engine/AudioLoader";
import type { Library } from "../platform/libraries";

export interface IndexedFile {
    name: string;
    /** absolute path */
    path: string;
    /** the library it is in */
    library: string;
    /** the folder it is in, relative to the library ("Kicks/808") */
    folder: string;
}

const MAX_DEPTH = 12;
const MAX_FILES = 200_000;
const PARALLEL = 8;

const cache = new Map<string, Promise<IndexedFile[]>>();

/** All the audio files of a library (the first call walks the folder, later calls reuse the result). */
export function indexLibrary(library: Library): Promise<IndexedFile[]> {
    let result = cache.get(library.id);
    if (!result) {
        result = walk(library);
        cache.set(library.id, result);
        // a failed walk is not kept: the drive may be back next time
        result.catch(() => cache.delete(library.id));
    }
    return result;
}

export function forgetLibrary(id: string): void {
    cache.delete(id);
}

async function walk(library: Library): Promise<IndexedFile[]> {
    const found: IndexedFile[] = [];
    // breadth first, a few folders at a time
    let level: Array<{ dir: string; rel: string }> = [{ dir: library.path, rel: "" }];
    for (let depth = 0; depth <= MAX_DEPTH && level.length > 0 && found.length < MAX_FILES; depth++) {
        const next: Array<{ dir: string; rel: string }> = [];
        for (let i = 0; i < level.length; i += PARALLEL) {
            const batch = level.slice(i, i + PARALLEL);
            const listed = await Promise.all(batch.map((b) => files.list(b.dir).catch((): DirEntry[] => [])));
            listed.forEach((entries, k) => {
                const { dir, rel } = batch[k];
                for (const entry of entries) {
                    if (entry.name[0] === ".") continue;
                    if (entry.isDirectory) next.push({ dir: dir + "/" + entry.name, rel: rel ? rel + "/" + entry.name : entry.name });
                    else if (isAudioFile(entry.name) && found.length < MAX_FILES) {
                        found.push({ name: entry.name, path: dir + "/" + entry.name, library: library.id, folder: rel });
                    }
                }
            });
        }
        level = next;
    }
    return found;
}

/** the words of a search, lower case */
export function queryWords(query: string): string[] {
    return query.toLowerCase().split(/\s+/).filter(Boolean);
}

/** The files whose folder and name contain every word of the query. */
export function search(index: IndexedFile[], query: string, limit = 200): IndexedFile[] {
    const words = queryWords(query);
    if (words.length === 0) return [];
    const out: IndexedFile[] = [];
    for (const file of index) {
        const text = (file.folder + "/" + file.name).toLowerCase();
        if (words.every((w) => text.includes(w))) {
            out.push(file);
            if (out.length >= limit) break;
        }
    }
    return out;
}
