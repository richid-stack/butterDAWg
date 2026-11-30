import { test } from "node:test";
import assert from "node:assert/strict";
import { classify, mapKit, padName, rootFromName, MAX_PADS } from "../src/library/kit";

const file = (name: string) => ({ name, path: "/lib/" + name });

test("classify: the usual names of drum sounds", () => {
    const cases: Array<[string, string]> = [
        ["Kick_01.wav", "kick"],
        ["BassDrum_3.wav", "kick"],
        ["BD hard.wav", "kick"],
        ["Snare Tight.wav", "snare"],
        ["clap_fat.wav", "clap"],
        ["Closed Hat 2.wav", "hat-closed"],
        ["hihat_closed.wav", "hat-closed"],
        ["OpenHat.wav", "hat-open"],
        ["open_hat_long.wav", "hat-open"],
        ["OH_03.wav", "hat-open"],
        ["hat 04.wav", "hat-closed"],
        ["Rimshot.wav", "rim"],
        ["Crash_Big.wav", "cymbal"],
        ["tom low.wav", "tom"],
        ["perc_conga.wav", "perc"],
        ["808 F#1.wav", "808"],
        ["Sub_Bass.wav", "808"],
        ["riser_long.wav", "fx"],
        ["something.wav", "other"],
    ];
    for (const [name, want] of cases) assert.equal(classify(name), want, name);
});

test("rootFromName: a note in the name tunes an 808, and plain words are not notes", () => {
    assert.equal(rootFromName("808 F#1.wav"), 30);
    assert.equal(rootFromName("Bass_C2.wav"), 36);
    assert.equal(rootFromName("808 G.wav"), 31); // no octave: assumed 1
    assert.equal(rootFromName("808 Bb3.wav"), 58);
    assert.equal(rootFromName("808 12.wav"), null, "a number is not a note");
    assert.equal(rootFromName("808 long.wav"), null);
});

test("padName: no extension, underscores as spaces, not too long", () => {
    assert.equal(padName("Kick_Hard_02.wav"), "Kick Hard 02");
    assert.equal(padName("x".repeat(40) + ".wav").length, 26);
});

test("mapKit: kinds in beat-maker order, hats choke each other, 808 is held and tuned", () => {
    const pads = mapKit([file("OpenHat.wav"), file("808 F#1.wav"), file("Snare.wav"), file("Kick.wav"), file("ClosedHat.wav"), file("Clap.wav")]);
    assert.deepEqual(pads.map((p) => p.category), ["kick", "snare", "clap", "hat-closed", "hat-open", "808"]);
    assert.deepEqual(pads.map((p) => p.pad), [0, 1, 2, 3, 4, 5]);
    const closed = pads[3];
    const open = pads[4];
    assert.ok(closed.chokeGroup > 0 && closed.chokeGroup === open.chokeGroup);
    assert.equal(pads[0].chokeGroup, 0);
    assert.equal(pads[5].mode, "gate");
    assert.equal(pads[5].rootKey, 30);
    assert.equal(pads[0].mode, "oneshot");
});

test("mapKit: more than sixteen files are dealt out by kind, so thirty kicks do not fill the kit", () => {
    const files = [];
    for (let i = 1; i <= 30; i++) files.push(file("Kick_" + String(i).padStart(2, "0") + ".wav"));
    for (const s of ["Snare_1.wav", "Snare_2.wav", "Clap_1.wav", "Hat_1.wav", "OpenHat_1.wav"]) files.push(file(s));
    const pads = mapKit(files);
    assert.equal(pads.length, MAX_PADS);
    const kinds = pads.map((p) => p.category);
    assert.ok(kinds.includes("snare") && kinds.includes("clap") && kinds.includes("hat-open"));
    // every kind gets its pads first (2 snares, a clap and two hats), the kicks have the rest
    assert.equal(kinds.filter((k) => k === "snare").length, 2);
    assert.equal(kinds.filter((k) => k === "kick").length, MAX_PADS - 5);
});

test("mapKit: numbers sort as numbers, and an empty folder is an empty kit", () => {
    const pads = mapKit([file("Kick_10.wav"), file("Kick_2.wav"), file("Kick_1.wav")]);
    assert.deepEqual(pads.map((p) => p.name), ["Kick 1", "Kick 2", "Kick 10"]);
    assert.deepEqual(mapKit([]), []);
});

test("mapKit: every pad starts below full scale, with the low end and snare up front and hats behind", () => {
    const pads = mapKit(
        ["Kick.wav", "Snare.wav", "Clap.wav", "Closed Hat.wav", "Open Hat.wav", "808 F1.wav", "Crash.wav", "Mystery.wav"].map((name) => ({ name, path: "/k/" + name })),
    );
    for (const p of pads) assert.ok(p.volume > 0 && p.volume < 1, p.name + " starts at " + p.volume);
    const level = (name: string) => pads.find((p) => p.name === name)!.volume;
    assert.ok(level("Kick") > level("Closed Hat") && level("Snare") > level("Closed Hat") && level("808 F1") > level("Closed Hat"));
    // the sum of the loudest hits of a typical beat (kick, 808, snare, hat) must leave room under full scale
    assert.ok(level("Kick") + level("808 F1") + level("Snare") + level("Closed Hat") < 2);
});
