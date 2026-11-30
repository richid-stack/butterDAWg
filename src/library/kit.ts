// Turns the files of a folder into a drum kit: each file is sorted into a kind of sound from its name (kick,
// snare, hat ...), the kinds are put in the order a beat maker expects, and the first sixteen become pads.
// No browser types here, so it can be tested on its own.

import { parsePitch, SamplerMode } from "../beat/data";

export type PadCategory = "kick" | "snare" | "clap" | "rim" | "hat-closed" | "hat-open" | "perc" | "tom" | "shaker" | "cymbal" | "808" | "fx" | "other";

/** the order of the pads: the drums that hold a beat together first */
export const CATEGORY_ORDER: PadCategory[] = ["kick", "snare", "clap", "hat-closed", "hat-open", "rim", "perc", "tom", "shaker", "cymbal", "808", "fx", "other"];

export const CATEGORY_COLOURS: Record<PadCategory, string> = {
    kick: "#c77d5a",
    snare: "#5a8fc7",
    clap: "#b0689a",
    rim: "#8f7ac7",
    "hat-closed": "#c7b35a",
    "hat-open": "#c7a05a",
    perc: "#8aa05a",
    tom: "#7aa0c7",
    shaker: "#9ac75a",
    cymbal: "#c7c75a",
    "808": "#8f5ac7",
    fx: "#5ac7b0",
    other: "#808a90",
};

/**
 * How loud each kind of pad starts, so a whole beat has room to add up. Samples are usually normalised to the top,
 * so a kick, an 808 and a hat that land together would add up to twice full scale at unity. These levels keep a
 * typical beat under it; the order is the one a mix has: low end and snare up front, hats and cymbals behind.
 */
export const PAD_LEVELS: Record<PadCategory, number> = {
    kick: 0.55,
    snare: 0.55,
    clap: 0.5,
    rim: 0.45,
    "hat-closed": 0.35,
    "hat-open": 0.35,
    perc: 0.45,
    tom: 0.5,
    shaker: 0.3,
    cymbal: 0.3,
    "808": 0.5,
    fx: 0.4,
    other: 0.5,
};

export const MAX_PADS = 16;
/** the choke group that open and closed hats share, so a closed hat cuts an open one off */
export const HAT_CHOKE_GROUP = 1;

/** the words of a file name: "Kick_Hard 02.wav" is ["kick", "hard", "02"]; "closedHat" is ["closed", "hat"] */
function words(name: string): string[] {
    return name
        .replace(/\.[a-z0-9]{2,4}$/i, "")
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .toLowerCase()
        .split(/[^a-z0-9#]+/)
        .filter(Boolean);
}

/** which kind of sound a file is, from its name */
export function classify(name: string): PadCategory {
    const w = words(name);
    const has = (...list: string[]) => list.some((x) => w.includes(x));
    const text = w.join(" ");
    if (has("kick", "kik", "bd") || /bass ?drum/.test(text)) return "kick";
    if (has("snare", "snr", "sn", "sd")) return "snare";
    if (has("clap", "cp", "claps")) return "clap";
    if (has("rim", "rimshot", "snap", "stick")) return "rim";
    const hat = has("hat", "hats", "hihat", "hh", "chh", "ohh", "oh", "ch", "chat", "ohat", "closedhat", "openhat") || /hi ?hat/.test(text);
    if (hat) {
        if (has("open", "oh", "ohh", "ohat", "openhat") || /open/.test(text)) return "hat-open";
        return "hat-closed";
    }
    if (has("crash", "ride", "cymbal", "splash", "cym")) return "cymbal";
    if (has("tom", "toms")) return "tom";
    if (has("shaker", "shk", "egg", "tambourine", "tamb")) return "shaker";
    if (has("perc", "conga", "bongo", "cowbell", "clave", "block", "woodblock", "triangle", "timbale", "percussion")) return "perc";
    if (has("808", "sub", "bass", "boom")) return "808";
    if (has("fx", "riser", "sweep", "impact", "vox", "vocal", "chant", "adlib", "shout", "noise", "downlifter", "uplifter")) return "fx";
    return "other";
}

/** the note a tuned sample is in, if its name says ("808 F#1.wav", "Bass_C2"); an octave is assumed when there is none */
export function rootFromName(name: string, defaultOctave = 1): number | null {
    for (const word of words(name)) {
        const m = /^([a-g])(#|b)?(-?\d)?$/.exec(word);
        if (!m) continue;
        const pitch = parsePitch(m[1].toUpperCase() + (m[2] ?? "") + (m[3] ?? String(defaultOctave)));
        if (pitch !== null) return pitch;
    }
    return null;
}

/** a name to show for a pad: the file's name without its extension, "_" and "-" as spaces */
export function padName(fileName: string): string {
    const stem = fileName.replace(/\.[a-z0-9]{2,4}$/i, "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
    return stem.length > 26 ? stem.slice(0, 25).trimEnd() + "…" : stem;
}

export interface KitFile {
    name: string;
    path: string;
}

export interface Pad {
    /** 0..15, in the order the pads are laid out */
    pad: number;
    name: string;
    path: string;
    category: PadCategory;
    mode: SamplerMode;
    chokeGroup: number;
    rootKey: number;
    color: string;
    /** the level the instrument starts at (0..1) */
    volume: number;
}

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/**
 * Makes the pads of a kit from its files. With more than sixteen files the pads go to the kinds in turn (the first
 * kick, the first snare ... then the second kick ...) so a folder of thirty kicks does not take the whole kit.
 * Hats choke each other; 808s are held notes, tuned to the note in their name (middle C when it does not say).
 */
export function mapKit(files: KitFile[], maxPads = MAX_PADS): Pad[] {
    const groups = new Map<PadCategory, KitFile[]>();
    for (const file of [...files].sort((a, b) => natural(a.name, b.name))) {
        const category = classify(file.name);
        (groups.get(category) ?? groups.set(category, []).get(category)!).push(file);
    }
    // deal the files out kind by kind until the pads are full
    const chosen: Array<{ file: KitFile; category: PadCategory }> = [];
    for (let round = 0; chosen.length < maxPads; round++) {
        let any = false;
        for (const category of CATEGORY_ORDER) {
            const file = groups.get(category)?.[round];
            if (!file) continue;
            any = true;
            if (chosen.length < maxPads) chosen.push({ file, category });
        }
        if (!any) break;
    }
    // laid out by kind again, so the kicks sit together
    chosen.sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category));
    return chosen.map(({ file, category }, pad) => ({
        pad,
        name: padName(file.name),
        path: file.path,
        category,
        mode: category === "808" ? "gate" : "oneshot",
        chokeGroup: category === "hat-closed" || category === "hat-open" ? HAT_CHOKE_GROUP : 0,
        rootKey: category === "808" ? (rootFromName(file.name) ?? 60) : 60,
        color: CATEGORY_COLOURS[category],
        volume: PAD_LEVELS[category],
    }));
}
