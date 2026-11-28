// The pure parts of the piano roll: snapping, quantising, hi-hat rolls and scales. No browser types here, so
// they can be tested on their own.

import { cloneNote, NoteData } from "./data";

// ---- the grid ---------------------------------------------------------------------

export interface GridChoice {
    id: string;
    label: string;
    /** in beats; 0 for no snapping */
    beats: number;
}

export const GRID_CHOICES: GridChoice[] = [
    { id: "bar", label: "Bar", beats: 4 },
    { id: "1/2", label: "1/2 note", beats: 2 },
    { id: "1/4", label: "1/4 note (beat)", beats: 1 },
    { id: "1/8", label: "1/8 note", beats: 0.5 },
    { id: "1/8t", label: "1/8 triplet", beats: 1 / 3 },
    { id: "1/16", label: "1/16 note", beats: 0.25 },
    { id: "1/16t", label: "1/16 triplet", beats: 1 / 6 },
    { id: "1/32", label: "1/32 note", beats: 0.125 },
    { id: "1/32t", label: "1/32 triplet", beats: 1 / 12 },
    { id: "off", label: "No snap", beats: 0 },
];

/** the nearest grid line (the position itself with no grid) */
export function snap(beat: number, grid: number): number {
    if (grid <= 0) return beat;
    return Math.round(beat / grid + 1e-9) * grid;
}

/** the grid line at or before the position */
export function snapDown(beat: number, grid: number): number {
    if (grid <= 0) return beat;
    return Math.floor(beat / grid + 1e-9) * grid;
}

/** Moves the start of each note to the nearest grid line (the end moves with it; lengths stay). Returns how many moved. */
export function quantize(notes: NoteData[], grid: number, strength = 1): number {
    if (grid <= 0) return 0;
    let moved = 0;
    for (const note of notes) {
        const target = snap(note.start, grid);
        const start = note.start + (target - note.start) * strength;
        if (Math.abs(start - note.start) > 1e-9) {
            note.start = Math.max(0, start);
            moved++;
        }
    }
    return moved;
}

// ---- rolls ------------------------------------------------------------------------

export type RollRamp = "flat" | "up" | "down";

export interface RollChoice {
    id: string;
    label: string;
    /** hits in one beat */
    perBeat: number;
}

export const ROLL_CHOICES: RollChoice[] = [
    { id: "16", label: "1/16", perBeat: 4 },
    { id: "24", label: "1/24 (triplet sixteenths)", perBeat: 6 },
    { id: "32", label: "1/32", perBeat: 8 },
    { id: "48", label: "1/48", perBeat: 12 },
    { id: "64", label: "1/64", perBeat: 16 },
];

/** the quietest hit of a rolling ramp, as a part of the loudest */
export const RAMP_FLOOR = 0.4;

/**
 * Fills a note with evenly spaced hits (a hi-hat roll): the note becomes `perBeat` hits in each beat of its length.
 * The hits keep the note's pitch, pan and chance; a ramp makes them swell or fade over the roll. A note too short
 * for two hits is left alone.
 */
export function rollNote(note: NoteData, perBeat: number, ramp: RollRamp = "flat"): NoteData[] {
    const count = Math.round(note.length * perBeat + 1e-9);
    if (count < 2) return [cloneNote(note)];
    const spacing = note.length / count;
    const hits: NoteData[] = [];
    for (let i = 0; i < count; i++) {
        const hit = cloneNote(note);
        delete hit.ratchet;
        delete hit.slide;
        hit.start = note.start + i * spacing;
        hit.length = spacing;
        const t = count === 1 ? 1 : i / (count - 1);
        const level = ramp === "flat" ? 1 : ramp === "up" ? RAMP_FLOOR + (1 - RAMP_FLOOR) * t : 1 - (1 - RAMP_FLOOR) * t;
        hit.velocity = Math.max(0.02, Math.min(1, Math.round(note.velocity * level * 100) / 100));
        hits.push(hit);
    }
    return hits;
}

// ---- scales -----------------------------------------------------------------------

export interface ScaleChoice {
    id: string;
    label: string;
    /** the semitones above the root that belong to it */
    intervals: number[];
}

export const SCALES: ScaleChoice[] = [
    { id: "chromatic", label: "No scale", intervals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
    { id: "minor", label: "Minor", intervals: [0, 2, 3, 5, 7, 8, 10] },
    { id: "major", label: "Major", intervals: [0, 2, 4, 5, 7, 9, 11] },
    { id: "harmonic-minor", label: "Harmonic minor", intervals: [0, 2, 3, 5, 7, 8, 11] },
    { id: "phrygian", label: "Phrygian", intervals: [0, 1, 3, 5, 7, 8, 10] },
    { id: "phrygian-dominant", label: "Phrygian dominant", intervals: [0, 1, 4, 5, 7, 8, 10] },
    { id: "dorian", label: "Dorian", intervals: [0, 2, 3, 5, 7, 9, 10] },
    { id: "minor-pentatonic", label: "Minor pentatonic", intervals: [0, 3, 5, 7, 10] },
    { id: "major-pentatonic", label: "Major pentatonic", intervals: [0, 2, 4, 7, 9] },
    { id: "blues", label: "Blues", intervals: [0, 3, 5, 6, 7, 10] },
];

export const NOTE_ROOTS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export function scale(id: string): ScaleChoice {
    return SCALES.find((s) => s.id === id) ?? SCALES[0];
}

export function inScale(pitch: number, root: number, id: string): boolean {
    const interval = (((pitch - root) % 12) + 12) % 12;
    return scale(id).intervals.includes(interval);
}

// ---- the computer keyboard as a piano ------------------------------------------------

/** the semitones above the octave's C for each key (the two rows of a piano on a QWERTY keyboard) */
export const KEYBOARD_PIANO: Record<string, number> = {
    KeyZ: 0, KeyS: 1, KeyX: 2, KeyD: 3, KeyC: 4, KeyV: 5, KeyG: 6, KeyB: 7, KeyH: 8, KeyN: 9, KeyJ: 10, KeyM: 11,
    Comma: 12, KeyL: 13, Period: 14, Semicolon: 15, Slash: 16,
    KeyQ: 12, Digit2: 13, KeyW: 14, Digit3: 15, KeyE: 16, KeyR: 17, Digit5: 18, KeyT: 19, Digit6: 20, KeyY: 21, Digit7: 22, KeyU: 23,
    KeyI: 24, Digit9: 25, KeyO: 26, Digit0: 27, KeyP: 28,
};
