// The Phase 4 gate: build an eight-bar trap beat with an 808 and hi-hat rolls, save it, and export it.
//
// Everything is done the way a person does it, with the mouse and the keyboard on the real window: add a sample
// library, load its folder as a drum kit, paint steps in the channel rack, draw the 808 and a hi-hat roll in the
// piano roll, put the patterns on the playlist, save, quit, start the app again, open the project, and export a
// WAV file. Then the exported file is read back and checked: its length, that every beat has sound, that the 808
// is there at its note, that the hi-hat roll has eight hits, and that the file matches what the project renders.
//
// Run: xvfb-run -a node scripts/beat-gate.cjs   (npm run test:gate)
// Set GATE_SHOTS=dir to keep screenshots of each step.

const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const root = path.join(__dirname, "..");

let _electron;
try {
  ({ _electron } = require("playwright-core"));
} catch {
  ({ _electron } = require("playwright"));
}

const shots = process.env.GATE_SHOTS || "";
if (shots) fs.mkdirSync(shots, { recursive: true });
const results = [];
function check(name, ok, detail = "") {
  console.log((ok ? "PASS  " : "FAIL  ") + name + (detail ? "  (" + detail + ")" : ""));
  results.push(ok);
}

// ---- reading the exported file ---------------------------------------------------------

function readWav(file) {
  const b = fs.readFileSync(file);
  if (b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WAVE") throw new Error("not a WAV file");
  let pos = 12, fmt = null, data = null;
  while (pos + 8 <= b.length) {
    const id = b.toString("ascii", pos, pos + 4), size = b.readUInt32LE(pos + 4);
    if (id === "fmt ") fmt = { tag: b.readUInt16LE(pos + 8), channels: b.readUInt16LE(pos + 10), rate: b.readUInt32LE(pos + 12), bits: b.readUInt16LE(pos + 22) };
    if (id === "data") data = b.subarray(pos + 8, pos + 8 + size);
    pos += 8 + size + (size & 1);
  }
  const bytes = fmt.bits / 8, frames = data.length / bytes / fmt.channels;
  const ch = [new Float32Array(frames), new Float32Array(frames)];
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < 2; c++) {
      const o = (i * fmt.channels + Math.min(c, fmt.channels - 1)) * bytes;
      ch[c][i] = fmt.bits === 24 ? data.readIntLE(o, 3) / 8388608 : fmt.bits === 16 ? data.readInt16LE(o) / 32768 : data.readFloatLE(o);
    }
  }
  return { ...fmt, frames, ch, bytes: b };
}
const mono = (w) => Float32Array.from(w.ch[0], (v, i) => (v + w.ch[1][i]) / 2);
/** the level of a frequency in a stretch of the signal (Goertzel) */
function tone(signal, rate, hz, from, to) {
  const w = (2 * Math.PI * hz) / rate, c = 2 * Math.cos(w);
  let s1 = 0, s2 = 0;
  for (let i = from; i < to; i++) { const s = signal[i] + c * s1 - s2; s2 = s1; s1 = s; }
  return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - c * s1 * s2)) / ((to - from) / 2);
}
/** a one-pole high-pass, for looking at the hats on their own */
function highpass(sig, rate, hz) {
  const a = Math.exp((-2 * Math.PI * hz) / rate), out = new Float32Array(sig.length);
  let y = 0, x1 = 0;
  for (let i = 0; i < sig.length; i++) { y = a * (y + sig[i] - x1); x1 = sig[i]; out[i] = y; }
  return out;
}

// ---- the app -----------------------------------------------------------------------------

async function launch(env) {
  const e = { ...process.env, BDP_TEST: "1", ...env };
  delete e.NODE_OPTIONS;
  const app = await _electron.launch({ executablePath: require(path.join(root, "node_modules", "electron")), args: [root, "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"], cwd: root, env: e });
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1500, height: 900 }).catch(() => {});
  const problems = [];
  page.on("console", (m) => { if (m.type() === "error") problems.push("console: " + m.text()); });
  page.on("pageerror", (err) => problems.push("uncaught: " + err.message));
  await page.waitForFunction(() => !!window.__bdp, null, { timeout: 30000 });
  await page.waitForSelector(".sidebar_heading", { timeout: 15000 });
  return { app, page, problems };
}
const dialogs = (app, d) => app.evaluate((_, x) => { globalThis.__bdpTestDialogs = x; }, d);

(async () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "bdp-gate-"));
  const userData = path.join(scratch, "ud");
  fs.mkdirSync(userData, { recursive: true });
  // the user's library: a folder outside the app
  const lib = path.join(scratch, "Trap Drums");
  fs.mkdirSync(path.join(lib, "Kit 1"), { recursive: true });
  for (const f of fs.readdirSync(path.join(root, "files", "starter-kit"))) fs.copyFileSync(path.join(root, "files", "starter-kit", f), path.join(lib, "Kit 1", f));
  fs.writeFileSync(path.join(lib, "Kit 1", "notes.txt"), "not a sound");
  const projectDir = path.join(scratch, "projects", "Eight bar trap");
  const wavA = path.join(scratch, "trap-a.wav");
  const wavB = path.join(scratch, "trap-b.wav");

  let { app, page, problems } = await launch({ BDP_USER_DATA: userData });
  const snap = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png") }); };

  // small helpers for finding things on the screen
  const g = (fn, arg) => page.evaluate(fn, arg);
  const notesOf = (pattern) => g((p) => window.__bdp.globals.beat.pattern(p).notes.map((n) => ({ ...n, name: window.__bdp.globals.beat.instrument(n.instrument).name })), pattern);
  const roll = () => `window.__bdp.globals.windows.find((w) => w.getType() === 3)`;
  const spot = (beat, pitch) => g(([b, p]) => {
    const r = window.__bdp.globals.windows.find((w) => w.getType() === 3);
    const box = r.gridBox.getBoundingClientRect();
    return { x: box.left + r.xOf(b), y: box.top + r.yOf(p) + r.rowH / 2 };
  }, [beat, pitch]);
  // the rack builds its rows again after each change, so a step is looked up fresh each time, scrolled into
  // the part of the window that is not under the graph, and then clicked where it is on the screen
  const clickStep = async (name, step) => {
    for (let tries = 0; tries < 8; tries++) {
      const pt = await g(([n, i]) => {
        const row = [...document.querySelectorAll(".rack_row")].find((r) => r.querySelector(".rack_name")?.textContent === n);
        const el = row && row.querySelector(`.rack_step[data-i="${i}"]`);
        if (!el) return null;
        const scroll = document.querySelector(".rack_scroll");
        // the part of the window the cells can be seen in: not under the scroll bars or the graph
        const box = scroll.getBoundingClientRect();
        const view = { left: box.left + 4, top: box.top, right: box.left + scroll.clientWidth, bottom: box.top + scroll.clientHeight };
        const graph = document.querySelector(".rack_graph").getBoundingClientRect();
        const bottom = Math.min(view.bottom, graph.top > view.top ? graph.top : view.bottom);
        let r = el.getBoundingClientRect();
        if (r.top < view.top) scroll.scrollTop -= view.top - r.top + 4;
        else if (r.bottom > bottom) scroll.scrollTop += r.bottom - bottom + 4;
        if (r.left < view.left) scroll.scrollLeft -= view.left - r.left + 4;
        else if (r.right > view.right) scroll.scrollLeft += r.right - view.right + 4;
        r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, ok: r.top >= view.top && r.bottom <= bottom && r.left >= view.left && r.right <= view.right };
      }, [name, step]);
      if (pt && pt.ok) { await page.mouse.click(pt.x, pt.y); return; }
      await page.waitForTimeout(60);
    }
    throw new Error("could not reach the step " + step + " of " + name);
  };

  const mixerNames = () => g(() => window.__bdp.globals.mixer.getChannels().map((c) => c.getName()));
  const namesBefore = await mixerNames();

  // ---- 1. a library, and a drum kit from it
  // the page can read a library only once the person has added it with the native dialog
  const readable = (p) => g((x) => window.bridge.fs.list(x).then(() => "read", () => "refused"), p);
  check("a library cannot be read before it is added", (await readable(path.join(lib, "Kit 1"))) === "refused");
  await dialogs(app, { library: [lib] });
  await page.click(".sidebar_add");
  await page.waitForSelector(".sidebar_library");
  check("after adding it, it can be read", (await readable(path.join(lib, "Kit 1"))) === "read");
  check("the folder above it still cannot", (await readable(scratch)) === "refused");
  await page.click(".sidebar_library");
  await page.waitForSelector("text=Kit 1");
  await page.click("text=Kit 1");
  await page.waitForSelector("text=Closed Hat.wav");
  check("the folder lists its sounds and not the text file", (await page.locator("text=notes.txt").count()) === 0);
  await page.fill(".sidebar_search_input", "hat");
  await page.waitForSelector(".sidebar_results .sidebar_result_where");
  const found = await page.locator(".sidebar_results .sidebar_item_lvl1_text").allTextContents();
  check("searching the library for a word finds the sounds with it", found.length === 2 && found.every((n) => /hat/i.test(n)), found.join(" | "));
  await page.fill(".sidebar_search_input", "");
  await page.waitForSelector("text=Closed Hat.wav");
  await page.click(".sidebar_item_lvl1:has(.sidebar_item_lvl1_text:text-is('Kit 1'))", { button: "right" });
  await page.click(".context_menu >> text=Load as drum kit");
  await page.waitForFunction(() => window.__bdp.globals.beat.instruments.length === 15 && window.__bdp.globals.beat.instruments.every((i) => !i.hasUnloaded()), null, { timeout: 15000 });
  check("a drum kit is loaded from the library", true, "15 pads");
  const channelNames = () => g(() => { const { globals } = window.__bdp; return globals.beat.instruments.map((i) => globals.mixer.getChannels()[i.channel].getName() === i.name); });
  check("each pad's mixer channel is named after it", (await channelNames()).every(Boolean));
  // one undo takes the whole kit away, and gives the mixer its old names back; redo brings it all again
  await page.keyboard.press("Control+z");
  const undone = { n: await g(() => window.__bdp.globals.beat.instruments.length), names: (await mixerNames()).slice(0, namesBefore.length) };
  await page.keyboard.press("Control+Shift+z");
  await page.waitForFunction(() => window.__bdp.globals.beat.instruments.length === 15 && window.__bdp.globals.beat.instruments.every((i) => !i.hasUnloaded()), null, { timeout: 15000 });
  check("one undo takes the kit away and one redo brings it back, names and all", undone.n === 0 && JSON.stringify(undone.names) === JSON.stringify(namesBefore) && (await channelNames()).every(Boolean), JSON.stringify(undone));

  // ---- 2. the tempo, by dragging the number
  const bpmBox = await (await page.$(".bpm")).boundingBox();
  await page.mouse.move(bpmBox.x + bpmBox.width / 2, bpmBox.y + bpmBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(bpmBox.x + bpmBox.width / 2, bpmBox.y + bpmBox.height / 2 + 40, { steps: 10 });
  await page.mouse.up();
  const bpm = await g(() => window.__bdp.globals.bpm);
  check("the tempo is set by dragging", bpm > 138 && bpm < 142, bpm.toFixed(2));

  // ---- 3. the main pattern in the channel rack: two bars, 32 steps
  await page.click(".header_rack");
  await page.waitForSelector(".rack_row");
  await page.click(".rack_chip[title='32 steps']");
  const main = await g(() => window.__bdp.globals.beat.activePatternId);
  const patternName = await g(() => window.__bdp.globals.beat.activePattern().name);
  const steps32 = await g(() => Math.round(window.__bdp.globals.beat.activePattern().length * 4));
  check("the pattern is two bars (32 steps)", steps32 === 32, patternName);
  for (const s of [0, 10, 16, 20, 26]) await clickStep("Kick", s);
  for (const s of [8, 24]) { await clickStep("Snare", s); await clickStep("Clap", s); }
  for (let s = 0; s < 32; s += 2) if (s !== 28 && s !== 30) await clickStep("Closed Hat", s);
  await clickStep("Open Hat", 14);
  await snap("1-rack");
  let notes = await notesOf(main);
  const count = (n) => notes.filter((x) => x.name === n).length;
  check("the steps are notes in the pattern", count("Kick") === 5 && count("Snare") === 2 && count("Clap") === 2 && count("Closed Hat") === 14 && count("Open Hat") === 1, JSON.stringify({ kick: count("Kick"), hat: count("Closed Hat") }));

  // a step's velocity from the graph under the rack: drop the clap a little
  await page.click(".rack_row:has(.rack_name:text-is('Clap')) .rack_name");
  // a column of the graph is found again each time, as the rack builds it again after a change
  let col = null;
  for (let tries = 0; tries < 20 && !col; tries++) {
    col = await g(() => {
      const el = document.querySelector('.rack_graph .rack_col[data-i="8"]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, width: r.width, height: r.height } : null;
    });
    if (!col) await page.waitForTimeout(50);
  }
  await page.mouse.move(col.x + col.width / 2, col.y + col.height * 0.45);
  await page.mouse.down(); await page.mouse.up();
  notes = await notesOf(main);
  const clap8 = notes.find((n) => n.name === "Clap" && n.start === 2);
  check("the graph under the rack sets a step's velocity", clap8 && clap8.velocity > 0.45 && clap8.velocity < 0.65, clap8 && clap8.velocity.toFixed(2));

  // ---- 4. the hat roll and the 808, in the piano roll
  // the hat roll first: open the roll for the closed hat, drag out one beat at the end of bar two, roll it at
  // 1/32, getting louder (a note is as long as the last one drawn, plus how far it is dragged)
  await page.click(".rack_row:has(.rack_name:text-is('Closed Hat')) .rack_name");
  await page.click(".header_pianoroll");
  await page.waitForSelector(".roll_grid");
  await page.waitForTimeout(300);
  const draw = async (from, to, pitch) => { const a = await spot(from, pitch), b = await spot(to, pitch); await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 6 }); await page.mouse.up(); };
  const tap = async (beat, pitch) => { const p = await spot(beat, pitch); await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.up(); };
  await draw(7, 7.75, 60);
  const one = (await notesOf(main)).filter((n) => n.name === "Closed Hat" && n.start >= 6.9);
  check("a hat note a beat long is drawn at the end of bar two", one.length === 1 && one[0].start === 7 && Math.abs(one[0].length - 1) < 0.01, JSON.stringify(one));
  await page.click(".roll_toolbar .rack_button:text-is('Roll ▾')");
  await page.hover(".context_menu >> text=Getting louder");
  await page.click(".menu_sub:visible >> text=1/32");
  await page.waitForTimeout(200);
  notes = await notesOf(main);
  const roll8 = notes.filter((n) => n.name === "Closed Hat" && n.start >= 7).sort((a, b) => a.start - b.start);
  check("the hat roll is eight hits that get louder", roll8.length === 8 && roll8[7].velocity > roll8[0].velocity + 0.3 && roll8.every((n, i) => i === 0 || n.velocity > roll8[i - 1].velocity), roll8.map((n) => n.velocity.toFixed(2)).join(" "));
  await snap("3-roll-hats");

  // then the 808: pick it in the roll, and put notes in at its own pitch (F1); the last one glides down
  await page.click(".roll_who");
  await page.click(".context_menu >> text=808 F1");
  await page.waitForTimeout(250);
  await tap(0, 29);
  const first = (await notesOf(main)).find((n) => n.name === "808 F1");
  check("an 808 note is drawn in the roll, in the bass range at its sample's own note (F1)", first && first.pitch === 29 && first.start === 0 && first.length === 1, JSON.stringify(first));
  for (const [beat, pitch] of [[2.5, 29], [4.5, 29], [6, 34]]) await tap(beat, pitch);
  // the last note glides down to F1: it is selected, so its handle is at its end: pull it down
  {
    const r = await g(([beat]) => {
      const win = window.__bdp.globals.windows.find((w) => w.getType() === 3);
      const n = win.notes().find((x) => x.start === beat);
      const box = win.gridBox.getBoundingClientRect();
      return { x: box.left + win.xOf(n.start + n.length) - 1, y: box.top + win.yOf(n.pitch) + win.rowH / 2 };
    }, [6]);
    const to = await spot(7, 29);
    await page.mouse.move(r.x, r.y); await page.mouse.down(); await page.mouse.move(r.x, to.y, { steps: 8 }); await page.mouse.up();
  }
  notes = await notesOf(main);
  const bass = notes.filter((n) => n.name === "808 F1").sort((a, b) => a.start - b.start);
  check("the 808 line has four notes and the last one slides down", bass.length === 4 && bass[3].slide && bass[3].slide.to === 29, JSON.stringify(bass.map((n) => [n.start, n.pitch, n.slide && n.slide.to])));
  await snap("2-roll-808");

  await g(() => window.__bdp.globals.windows.find((w) => w.getType() === 3).close());

  // ---- 5. a variation: copy the pattern from the pattern menu, add kicks, and rename it
  await page.click("#header_menu_patterns");
  await page.click(".context_menu >> text=Duplicate");
  await page.waitForFunction(() => window.__bdp.globals.beat.patterns.length === 2);
  await page.click(".rack_row:has(.rack_name:text-is('Kick')) .rack_name");
  for (const s of [3, 28]) await clickStep("Kick", s);
  const second = await g(() => window.__bdp.globals.beat.activePatternId);
  check("the copy is a pattern of its own, and the first was not touched", second !== main && (await notesOf(main)).filter((n) => n.name === "Kick").length === 5 && (await notesOf(second)).filter((n) => n.name === "Kick").length === 7, JSON.stringify({ main, second, a: (await notesOf(main)).filter((n) => n.name === "Kick").length, b: (await notesOf(second)).filter((n) => n.name === "Kick").length }));

  // ---- 6. the playlist: the main pattern three times (six bars), then the variation (two bars)
  await page.click(".header_playlist");
  await page.waitForSelector(".tracks_canvas");
  await page.waitForTimeout(300);
  const lane = (beat) => g((b) => {
    const gl = window.__bdp.globals;
    const win = gl.windows.find((w) => w.getType() === 0);
    const r = win.get(".tracks_canvas").getBoundingClientRect();
    return { x: r.left + b * gl.xsnap - win.scroll + 2, y: r.top + 30 - win.get(".tracks").scrollTop };
  }, beat);
  await g((id) => window.__bdp.globals.beat.setActivePattern(id), main);
  { const a = await lane(0), b = await lane(24); await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 10 }); await page.mouse.up(); }
  await g((id) => window.__bdp.globals.beat.setActivePattern(id), second);
  { const a = await lane(24), b = await lane(32); await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 6 }); await page.mouse.up(); }
  const clips = await g(() => window.__bdp.globals.playlist.getTracks().flatMap((t) => t.getPatternClips().map((c) => ({ ...c }))));
  check("the playlist holds the main pattern for six bars and the variation for two", clips.length === 2 && clips[0].pattern === main && clips[0].startBeat === 0 && clips[0].length === 24 && clips[1].pattern === second && clips[1].startBeat === 24 && clips[1].length === 8, JSON.stringify(clips));
  await snap("4-playlist");

  // ---- 7. play it with the space bar
  await g(() => window.__bdp.globals.beat.setScope("song"));
  await page.keyboard.press("Space");
  await page.waitForTimeout(1500);
  const playing = await g(() => window.__bdp.globals.engine.transport.isPlaying);
  const position = await g(() => window.__bdp.globals.engine.displayPosition());
  await page.keyboard.press("Space");
  const stopped = await g(() => !window.__bdp.globals.engine.transport.isPlaying);
  check("space plays the song and pauses it", playing && stopped && position > 1, "got to beat " + position.toFixed(1));

  // ---- 8. save the project (a folder), and quit
  await dialogs(app, { save: [projectDir], open: [projectDir] });
  await page.keyboard.press("Control+s");
  await page.waitForFunction(() => !window.__bdp.session.isDirty(), null, { timeout: 15000 });
  check("the project is saved to a folder", fs.existsSync(path.join(projectDir, "project.json")));
  const saved = JSON.parse(fs.readFileSync(path.join(projectDir, "project.json"), "utf8"));
  check("the file holds the rack, the patterns and where they sit", saved.beat && saved.beat.rack.instruments.length === 15 && saved.beat.patterns.length === 2 && saved.tracks.some((t) => (t.patternClips || []).length === 2), JSON.stringify({ i: saved.beat && saved.beat.rack.instruments.length, p: saved.beat && saved.beat.patterns.length }));
  await snap("5-saved");
  // the project as the app holds it, without the time it was taken at
  const heldProject = () => g(() => { const d = window.__bdp.session.capture(); delete d.savedAt; return JSON.stringify(d); });
  const dataBefore = await heldProject();
  // what the project renders to, in the page, before it is closed
  const live = await g(async () => {
    const { globals, renderProject, encodeWav } = window.__bdp;
    const audio = await renderProject(globals.mixer, globals.playlist, { sampleRate: 44100, tailSeconds: 1.5 });
    const bytes = encodeWav([audio.getChannelData(0), audio.getChannelData(1)], 44100, { format: "pcm24" });
    let peak = 0;
    for (let c = 0; c < 2; c++) for (const v of audio.getChannelData(c)) peak = Math.max(peak, Math.abs(v));
    let bin = ""; for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return { b64: btoa(bin), peak };
  });
  const wavLive = path.join(scratch, "live.wav");
  fs.writeFileSync(wavLive, Buffer.from(live.b64, "base64"));
  await app.close();

  // ---- 9. start again, open the project, export
  ({ app, page, problems: problemsAgain } = await launch({ BDP_USER_DATA: userData }));
  problems = problems.concat(problemsAgain);
  await dialogs(app, { open: [projectDir], export: [wavA] });
  await page.keyboard.press("Control+o");
  await page.waitForFunction(() => window.__bdp.globals.beat.instruments.length === 15, null, { timeout: 20000 });
  await page.waitForFunction(() => window.__bdp.globals.beat.instruments.every((i) => !i.hasUnloaded() && !i.zones.some((z) => z.hasFailed())), null, { timeout: 20000 });
  check("the project opens in a fresh start of the app, with its samples", true);
  const dataAfter = await heldProject();
  // the first place where two pieces of project data differ, to say what changed
  const firstDifference = (a, b, at = "") => {
    if (a === b) return null;
    if (typeof a !== "object" || typeof b !== "object" || !a || !b) return `${at}: ${JSON.stringify(a)} became ${JSON.stringify(b)}`;
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = firstDifference(a[k], b[k], at + "/" + k); if (d) return d; }
    return null;
  };
  check("what is open is exactly what was saved (every note, setting and clip)", dataAfter === dataBefore, dataAfter === dataBefore ? dataAfter.length + " bytes of project data" : firstDifference(JSON.parse(dataBefore), JSON.parse(dataAfter)));
  await page.click("#header_menu_file");
  await page.hover(".context_menu >> text=Export WAV");
  await page.click(".menu_sub:visible >> text=24-bit");
  await page.waitForFunction((f) => !!document.querySelector(".toast"), null, { timeout: 30000 });
  await page.waitForFunction(() => /Exported|Could not/.test(document.querySelector(".toast")?.textContent || ""), null, { timeout: 30000 });
  const toast = await g(() => document.querySelector(".toast").textContent);
  check("the export says it is done", /^Exported/.test(toast), toast);
  await snap("6-exported");

  // export again to a second file: same project, same bytes
  await dialogs(app, { export: [wavB] });
  await page.click("#header_menu_file");
  await page.hover(".context_menu >> text=Export WAV");
  await page.click(".menu_sub:visible >> text=24-bit");
  for (let i = 0; i < 300 && !fs.existsSync(wavB); i++) await new Promise((r) => setTimeout(r, 100));
  await page.waitForTimeout(300);
  await app.close();

  // ---- 10. read the exported file back
  const w = readWav(wavA);
  check("the file is a 24-bit stereo WAV at 44.1 kHz", w.tag === 1 && w.bits === 24 && w.channels === 2 && w.rate === 44100, JSON.stringify({ tag: w.tag, bits: w.bits, ch: w.channels, rate: w.rate }));
  const beatSec = 60 / bpm;
  const musicSec = 32 * beatSec;
  const seconds = w.frames / w.rate;
  check("it is eight bars long, and a little more for the tail of the last sounds", seconds > musicSec && seconds < musicSec + 4, `${seconds.toFixed(2)} s for ${musicSec.toFixed(2)} s of music`);
  const m = mono(w);
  let peak = 0, bad = 0;
  for (let i = 0; i < m.length; i++) { const a = Math.abs(m[i]); if (a > peak) peak = a; if (!Number.isFinite(m[i])) bad++; }
  check("it has no gaps in the numbers and keeps some headroom (the peak is under -0.4 dBFS)", bad === 0 && peak > 0.2 && peak <= 0.955, `peak ${peak.toFixed(3)}`);
  const at = (beat) => Math.round(beat * beatSec * w.rate);
  // every beat of the song has sound in it
  const silent = [];
  for (let b = 0; b < 32; b++) { let e = 0; for (let i = at(b); i < at(b + 1); i++) e += m[i] * m[i]; if (Math.sqrt(e / (at(b + 1) - at(b))) < 0.003) silent.push(b); }
  check("every beat of the eight bars has sound", silent.length === 0, silent.length ? "silent beats: " + silent.join(",") : "");
  // the first kick lands on the first beat
  let first1 = 0; while (first1 < m.length && Math.abs(m[first1]) < 0.02) first1++;
  check("the first sound is on the first beat", first1 / w.rate < 0.02, (first1 / w.rate * 1000).toFixed(1) + " ms");
  // the 808 is at F1 (43.65 Hz): strong there while it plays, and there is more of it than of a note a fourth above
  const f1 = tone(m, w.rate, 43.65, at(0.3), at(1.3)), off = tone(m, w.rate, 58.3, at(0.3), at(1.3));
  check("the 808 plays at its note (F1, 43.65 Hz)", f1 > 0.05 && f1 > off * 2, `F1 ${f1.toFixed(3)}, a fourth above ${off.toFixed(3)}`);
  // the hat roll: eight hits in the beat before the end of bar two, found in the high frequencies
  const hats = highpass(m, w.rate, 6000);
  const frame = Math.round(0.002 * w.rate);
  const env = [];
  for (let i = at(7) - frame; i < at(8) - frame; i += 1) env.push(Math.abs(hats[i]));
  // the start of each hit is a rise in the envelope after a stretch of quiet
  const smooth = (a, n) => a.map((_, i) => { let s = 0, c = 0; for (let k = Math.max(0, i - n); k <= i; k++) { s += a[k]; c++; } return s / c; });
  const e2 = smooth(env, Math.round(0.0015 * w.rate));
  const top = Math.max(...e2);
  let hits = 0, last = -1e9;
  for (let i = 1; i < e2.length - 1; i++) {
    if (e2[i] > top * 0.18 && e2[i] >= e2[i - 1] && e2[i] > e2[i + 1] && i - last > 0.035 * w.rate) { hits++; last = i; }
  }
  check("the hat roll has eight hits in the beat", hits === 8, hits + " hits found");

  // the file is exactly what the project renders (the same render, in the page, before the project was closed)
  // Two renders of the same project agree to within the last bit of 24-bit audio, not always to the last bit of
  // the 32-bit float: the browser adds the channels of the mixer up in an order that can change from one render
  // to the next, and adding floats in another order can differ in the last place. So the files are compared
  // sample by sample, and may differ by a few steps of 24-bit audio (-138 dB) and no more.
  const compare = (x, y) => {
    const a = readWav(x), b = readWav(y);
    if (a.frames !== b.frames) return { ok: false, text: a.frames + " frames against " + b.frames };
    const lsb = 1 / 8388608;
    let n = 0, worst = 0, first = -1;
    for (let i = 0; i < a.frames; i++) for (let c = 0; c < 2; c++) { const d = Math.abs(a.ch[c][i] - b.ch[c][i]); if (d > 0) { n++; if (first < 0) first = i; if (d > worst) worst = d; } }
    return { ok: worst <= 4 * lsb, text: n === 0 ? "identical" : `${n} of ${a.frames * 2} samples differ, by ${(worst / lsb).toFixed(1)} steps of 24-bit audio at most` };
  };
  const live2file = compare(wavLive, wavA);
  check("the exported file is what the project renders (to within 4 steps of 24-bit audio)", live2file.ok, live2file.text);
  const file2file = compare(wavA, wavB);
  check("exporting again gives the same sound (to within 4 steps of 24-bit audio)", file2file.ok, file2file.text);

  check("no console errors or uncaught exceptions", problems.length === 0, problems.slice(0, 3).join(" | "));
  const failed = results.filter((r) => !r).length;
  console.log(failed === 0 ? "\nthe gate passes: " + results.length + " checks" : "\n" + failed + " check(s) failed");
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
