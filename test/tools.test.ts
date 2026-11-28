import { test } from "node:test";
import assert from "node:assert/strict";
import { inScale, KEYBOARD_PIANO, quantize, rollNote, scale, snap, snapDown } from "../src/beat/tools";
import { NoteData } from "../src/beat/data";

const note = (start: number, length = 0.25, over: Partial<NoteData> = {}): NoteData => ({ instrument: "i1", start, length, pitch: 60, velocity: 0.8, ...over });
const near = (a: number, b: number, msg = "") => assert.ok(Math.abs(a - b) < 1e-9, `${msg} ${a} is not ${b}`);

test("snap: nearest grid line, and none for no grid", () => {
    near(snap(0.3, 0.25), 0.25);
    near(snap(0.38, 0.25), 0.5);
    near(snap(0.125, 0.25), 0.25); // halfway goes up
    near(snap(1.01, 0), 1.01);
    near(snap(0.34, 1 / 3), 1 / 3);
    near(snapDown(0.49, 0.25), 0.25);
    near(snapDown(0.5, 0.25), 0.5);
    near(snapDown(0.7, 0), 0.7);
});

test("quantize: starts move to the grid, lengths stay, nothing goes below zero", () => {
    const notes = [note(0.1, 0.5), note(0.6), note(1.0)];
    assert.equal(quantize(notes, 0.25), 2);
    near(notes[0].start, 0);
    near(notes[0].length, 0.5);
    near(notes[1].start, 0.5);
    near(notes[2].start, 1);
    assert.equal(quantize(notes, 0), 0, "no grid, no change");
});

test("quantize: partial strength moves part of the way", () => {
    const notes = [note(0.1)];
    quantize(notes, 0.25, 0.5);
    near(notes[0].start, 0.05);
});

test("roll: a beat at 1/32 is eight even hits", () => {
    const hits = rollNote(note(2, 1, { velocity: 0.8, pan: 0.2 }), 8, "flat");
    assert.equal(hits.length, 8);
    hits.forEach((h, i) => {
        near(h.start, 2 + i / 8);
        near(h.length, 1 / 8);
        near(h.velocity, 0.8);
        assert.equal(h.pan, 0.2);
        assert.equal(h.pitch, 60);
    });
});

test("roll: ramps go up and down between the floor and the full velocity", () => {
    const up = rollNote(note(0, 1, { velocity: 1 }), 4, "up").map((h) => h.velocity);
    const down = rollNote(note(0, 1, { velocity: 1 }), 4, "down").map((h) => h.velocity);
    assert.deepEqual(up, [0.4, 0.6, 0.8, 1]);
    assert.deepEqual(down, [1, 0.8, 0.6, 0.4]);
});

test("roll: a note too short for two hits stays as it is, and a roll drops ratchet and slide", () => {
    assert.equal(rollNote(note(0, 0.25), 4).length, 1);
    const hits = rollNote(note(0, 0.5, { ratchet: 3, slide: { to: 64 } }), 8);
    assert.equal(hits.length, 4);
    for (const h of hits) {
        assert.equal(h.ratchet, undefined);
        assert.equal(h.slide, undefined);
    }
});

test("roll: the original note is not changed", () => {
    const original = note(0, 1);
    rollNote(original, 8);
    near(original.length, 1);
});

test("scales: the notes of C minor, and every note when there is no scale", () => {
    const minor = [0, 2, 3, 5, 7, 8, 10];
    for (let p = 48; p < 60; p++) assert.equal(inScale(p, 0, "minor"), minor.includes(p - 48), "pitch " + p);
    for (let p = 48; p < 60; p++) assert.ok(inScale(p, 0, "chromatic"));
    // the root moves the scale: A minor is the white keys
    for (const p of [57, 59, 60, 62, 64, 65, 67]) assert.ok(inScale(p, 9, "minor"), "pitch " + p);
    assert.ok(!inScale(61, 9, "minor"));
    assert.equal(scale("no such scale").id, "chromatic");
});

test("keyboard piano: Z is C, S is C#, and the Q row is an octave above", () => {
    assert.equal(KEYBOARD_PIANO.KeyZ, 0);
    assert.equal(KEYBOARD_PIANO.KeyS, 1);
    assert.equal(KEYBOARD_PIANO.KeyM, 11);
    assert.equal(KEYBOARD_PIANO.KeyQ, 12);
    assert.equal(KEYBOARD_PIANO.Digit2, 13);
});
