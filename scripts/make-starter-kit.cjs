// Makes the starter drum kit in files/starter-kit: sixteen sounds that are synthesised here, from nothing but sine
// waves and noise, so they belong to the project and can ship with the app and be used in any music.
// The output is the same every time (the noise is seeded). Run: node scripts/make-starter-kit.cjs
const fs = require("node:fs");
const path = require("node:path");

const RATE = 44100;
const out = path.join(__dirname, "..", "files", "starter-kit");

// ---- tools -----------------------------------------------------------------------------

function rng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0; // a simple generator is enough for noise
        return s / 4294967296 * 2 - 1;
    };
}
const samples = (seconds) => new Float64Array(Math.ceil(seconds * RATE));
const decay = (t, tau) => Math.exp(-t / tau);

/** one-pole high-pass and low-pass, in place */
function highpass(buf, hz) {
    const a = Math.exp(-2 * Math.PI * hz / RATE);
    let y = 0, xPrev = 0;
    for (let i = 0; i < buf.length; i++) {
        y = a * (y + buf[i] - xPrev);
        xPrev = buf[i];
        buf[i] = y;
    }
    return buf;
}
function lowpass(buf, hz) {
    const a = 1 - Math.exp(-2 * Math.PI * hz / RATE);
    let y = 0;
    for (let i = 0; i < buf.length; i++) {
        y += a * (buf[i] - y);
        buf[i] = y;
    }
    return buf;
}
const mix = (a, b, gain = 1) => { for (let i = 0; i < a.length && i < b.length; i++) a[i] += b[i] * gain; return a; };
const normalise = (buf, peak = 0.92) => {
    let max = 0;
    for (const v of buf) max = Math.max(max, Math.abs(v));
    if (max > 0) for (let i = 0; i < buf.length; i++) buf[i] *= peak / max;
    return buf;
};
const fadeEnd = (buf, seconds = 0.01) => {
    const n = Math.floor(seconds * RATE);
    for (let i = 0; i < n && i < buf.length; i++) buf[buf.length - 1 - i] *= i / n;
    return buf;
};

function sweep(seconds, from, to, tau, bend) {
    const buf = samples(seconds);
    let phase = 0;
    for (let i = 0; i < buf.length; i++) {
        const t = i / RATE;
        const f = to + (from - to) * Math.exp(-t / bend);
        phase += 2 * Math.PI * f / RATE;
        buf[i] = Math.sin(phase) * decay(t, tau);
    }
    return buf;
}
function noise(seconds, tau, seed) {
    const r = rng(seed);
    const buf = samples(seconds);
    for (let i = 0; i < buf.length; i++) buf[i] = r() * decay(i / RATE, tau);
    return buf;
}
/** the six inharmonic squares that make a metallic hat */
function metal(seconds, tau) {
    const buf = samples(seconds);
    for (const f of [205.3, 304.4, 369.6, 522.7, 540, 800]) {
        let phase = 0;
        for (let i = 0; i < buf.length; i++) {
            phase += f * 2 * 1.5 / RATE;
            buf[i] += (phase % 1 < 0.5 ? 1 : -1) * decay(i / RATE, tau);
        }
    }
    return buf;
}
const softClip = (buf, drive) => { for (let i = 0; i < buf.length; i++) buf[i] = Math.tanh(buf[i] * drive); return buf; };

// ---- the sounds ------------------------------------------------------------------------

const sounds = {};

sounds["Kick"] = () => {
    const body = sweep(0.55, 160, 48, 0.22, 0.03);
    const click = noise(0.01, 0.002, 1); lowpass(click, 4000);
    return normalise(softClip(mix(body, click, 0.25), 1.6));
};
sounds["Kick Deep"] = () => {
    const body = sweep(0.9, 120, 40, 0.42, 0.05);
    return normalise(softClip(body, 1.3));
};
sounds["Snare"] = () => {
    const tone = sweep(0.2, 230, 175, 0.05, 0.02);
    const n = noise(0.3, 0.07, 2); highpass(n, 900);
    return normalise(mix(n, tone, 0.8));
};
sounds["Clap"] = () => {
    const buf = samples(0.35);
    const r = rng(3);
    for (const [t0, tau] of [[0, 0.006], [0.011, 0.006], [0.023, 0.006], [0.036, 0.09]]) {
        for (let i = Math.floor(t0 * RATE); i < buf.length; i++) buf[i] += r() * decay((i - t0 * RATE) / RATE, tau);
    }
    highpass(buf, 700); lowpass(buf, 6500);
    return normalise(buf);
};
sounds["Rim"] = () => {
    const tone = sweep(0.05, 1900, 1600, 0.008, 0.01);
    const n = noise(0.04, 0.006, 4); highpass(n, 2500);
    return normalise(mix(tone, n, 0.5));
};
sounds["Closed Hat"] = () => {
    const m = metal(0.12, 0.018); highpass(m, 7000);
    return normalise(fadeEnd(m));
};
sounds["Open Hat"] = () => {
    const m = metal(0.7, 0.16); highpass(m, 6500);
    return normalise(fadeEnd(m, 0.05));
};
sounds["Shaker"] = () => {
    const n = noise(0.2, 0.05, 5); highpass(n, 4500);
    for (let i = 0; i < n.length; i++) n[i] *= Math.min(1, (i / RATE) / 0.03); // a soft start
    return normalise(fadeEnd(n));
};
sounds["Tom"] = () => normalise(sweep(0.45, 190, 95, 0.16, 0.04));
sounds["Conga"] = () => normalise(sweep(0.3, 340, 260, 0.08, 0.02));
sounds["Cowbell"] = () => {
    const a = sweep(0.4, 560, 560, 0.09, 1), b = sweep(0.4, 845, 845, 0.09, 1);
    return normalise(softClip(mix(a, b), 2));
};
sounds["Crash"] = () => {
    const m = metal(1.8, 0.6); const n = noise(1.8, 0.5, 6);
    highpass(mix(m, n, 1.2), 4500);
    return normalise(fadeEnd(m, 0.1));
};
sounds["Riser"] = () => {
    const seconds = 2, buf = samples(seconds), r = rng(7);
    let lp = 0;
    for (let i = 0; i < buf.length; i++) {
        const t = i / RATE / seconds;
        const a = 1 - Math.exp(-2 * Math.PI * (300 + 7000 * t * t) / RATE);
        lp += a * (r() - lp);
        buf[i] = lp * t;
    }
    return normalise(fadeEnd(buf, 0.02));
};
// the 808s are tuned: the note is in the name, and the app reads it
function bass808(hz, seconds, tau) {
    const buf = samples(seconds);
    let phase = 0;
    for (let i = 0; i < buf.length; i++) {
        const t = i / RATE;
        const f = hz * (1 + 2.2 * Math.exp(-t / 0.018));
        phase += 2 * Math.PI * f / RATE;
        buf[i] = Math.sin(phase) * decay(t, tau) * Math.min(1, t / 0.003);
    }
    return normalise(softClip(buf, 2.2), 0.9);
}
const note = (midi) => 440 * Math.pow(2, (midi - 69) / 12);
sounds["808 F1"] = () => bass808(note(29), 1.6, 0.7);
sounds["808 C2"] = () => bass808(note(36), 1.4, 0.6);

// ---- writing -----------------------------------------------------------------------------

function wav16(buf) {
    const data = Buffer.alloc(44 + buf.length * 2);
    data.write("RIFF", 0); data.writeUInt32LE(36 + buf.length * 2, 4); data.write("WAVE", 8);
    data.write("fmt ", 12); data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22);
    data.writeUInt32LE(RATE, 24); data.writeUInt32LE(RATE * 2, 28); data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34);
    data.write("data", 36); data.writeUInt32LE(buf.length * 2, 40);
    for (let i = 0; i < buf.length; i++) data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(buf[i] * 32767))), 44 + i * 2);
    return data;
}

fs.mkdirSync(out, { recursive: true });
let count = 0;
for (const [name, make] of Object.entries(sounds)) {
    fs.writeFileSync(path.join(out, name + ".wav"), wav16(make()));
    count++;
}
console.log("wrote " + count + " sounds to " + out);
