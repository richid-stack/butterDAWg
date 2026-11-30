# Beats

How a beat is made: patterns, the channel rack, the piano roll, samplers, libraries, the playlist and the
export. The model is in `src/beat/`, the samplers in `src/instruments/`, the windows in `src/ui/windows/`
(`ChannelRackWindow`, `PianoRollWindow`, `InstrumentWindow`, `patternClips`), the user libraries in
`src/library/` and `libraries-main.js` (main process).

## The one idea: notes are the data

A pattern is a list of notes. The step sequencer and the piano roll are two views of the same list, so a beat
started in the rack can be finished in the roll and the other way round, with nothing converted.

```ts
interface NoteData {
  instrument: string;   // which instrument plays it
  start: number;        // in beats from the start of the pattern
  length: number;       // in beats
  pitch: number;        // MIDI note; 60 is middle C
  velocity: number;     // 0..1
  pan?: number;         // -1..1
  chance?: number;      // 0..1, default 1
  ratchet?: number;     // 1..8 hits inside the step
  slide?: { to: number; at?: number };  // the pitch glides to `to`, starting `at` (0..1) into the note
}
```

- **Steps.** A step is a sixteenth, a quarter of a beat (`STEP_BEATS`). A pattern is 16, 32, 48 or 64 steps
  long in the rack; the roll sets the length in bars (1, 2, 4 or 8). A pattern can be as short as a step.
- **Chance** is decided by a hash of the pattern, the note and its place, so the same note in the same place
  always makes the same decision. What you hear, what you export and what you hear after reopening are the same.
- **Swing** is a setting of the pattern (50 % to 75 %). It moves every second sixteenth later by warping time,
  not by editing the notes, so turning it off puts everything back.
- **Ratchets** divide a step into up to eight equal hits.
- `src/beat/flatten.ts` turns the patterns and where the playlist places them into a list of timed notes. Live
  playback and the export both read that list, which is why they agree.

Everything above is validated when a project is opened (`src/beat/validate.ts`): a pitch outside 0..127, a ratchet
of 20 or a pattern longer than the limit is refused with the path of the first wrong value, as the rest of the
project is.

## Samplers

An instrument is a sampler: one or more **zones**, a mode, an envelope and a choke group
(`src/instruments/Instrument.ts`).

- A **zone** is one sample with a key range, a root key (the key at which it plays as recorded), a velocity range,
  tuning, a level, an optional loop, a round-robin group, and how much it follows the keyboard (`keytrack`, 100 =
  normal, 0 = every key plays the sample's own pitch) and the velocity (`veltrack`).
- **One-shot** plays the whole sample once; **Gate** holds the note and releases it with the envelope, which is
  what an 808 needs.
- The envelope is attack, decay, sustain and release, computed analytically (`envelope.ts`), so a note that is
  cut short releases from the level it had reached, in the live engine and in the export alike.
- **Choke groups:** a note in a group cuts the others in the same group. A closed hat cuts an open one.
- **Slides** glide the pitch of a held note, from the note's own pitch to `slide.to`.
- **SFZ import** (`sfz.ts`, `zones.ts`) reads the part of the format that free libraries use: regions with key and
  velocity ranges, loops, envelopes, round robin, choke groups, key switches. What it does not understand is
  listed in `warnings` and is never dropped silently.

Double-click an instrument's name in the rack to open its window: mode, envelope, choke group, key-switch range
and the zones (drop a sample on it to add one).

## The channel rack

*Header → the keyboard button.* Each row is an instrument: mute light, colour, name, volume, pan and the mixer
channel it plays into. Click a name to select the instrument, double-click for its window, right-click for the
rest (piano roll, rename, colour, route to a channel, remove).

- Click a step to put a note there; click it again, or right-click, to take it away. Drag along a row to paint.
  A step gets the pitch the instrument last used there, or the sample's own pitch (an 808 steps in at its F1).
- The graph under the rack edits one property of the selected instrument's steps by painting bars:
  **Velocity, Chance, Ratchet, Pitch, Pan.**
- **+ Instrument** adds an empty sampler, or drop a sample from the browser on the rack. A sample dropped on a
  row replaces that row's sample.
- A drag is one undo step, however many steps it paints.

## The piano roll

*Header → the notes button, or "Piano roll" in the rack.* It shows the selected instrument's notes in the open
pattern, drawn on a canvas, with the other instruments' notes faint behind them (**Ghosts**) and a velocity lane
below.

| Do | To |
| --- | --- |
| click an empty place | draw a note as long as the last one; drag right to make it longer |
| drag a note, or its right edge | move it, or resize it (snapped to the grid) |
| the round handle of a selected note | glide its pitch (a slide) |
| right-click, or drag with the right button | delete, or sweep |
| Select tool, or ctrl/shift + drag | pick a rectangle of notes |
| delete, ctrl+A, C, V, X, D, arrows | delete, select all, copy, cut, paste, duplicate, nudge |
| wheel, shift+wheel, ctrl+wheel, alt+wheel | scroll, scroll sideways, zoom time, zoom the rows |
| the velocity lane | click or drag to set velocity |
| **Quantize** | move the selected notes (or all) onto the grid |
| **Roll ▾** | fill the selected notes with hits: even, getting louder or quieter, at 1/16, 1/24, 1/32, 1/48 or 1/64 |
| **Scale** | highlight a scale (not a restriction) |
| the computer keyboard (Z S X D C …, Q 2 W 3 E …) | play the instrument; with **Rec** on and the song playing, record it |
| a MIDI keyboard | the same (Web MIDI; note on and off) |

The roll opens on the part of the keyboard where the instrument is: around its notes, or, with none, around the
root key of its sample (an 808 opens in the bass).

**Hi-hat rolls.** Draw a note a beat long, choose **Roll ▾ → Getting louder → 1/32**: eight hits that rise from
40 % to full velocity. Use a ratchet in the rack for a quick one and the roll tool for a rolled one that you can
still edit note by note.

## Patterns on the playlist

*The pattern selector in the header, the Patterns menu.* **New**, **Duplicate**, **Rename**, **Delete**. A
copy is a pattern of its own: changing it does not change the first.

With a pattern open, click an empty place on a playlist track to put it there (as long as the pattern), or drag
to stretch it. Drag a clip to move it, drag its right edge to resize it (a clip longer than its pattern loops the
pattern; a shorter one cuts it), right-click to delete. Each of those is one undo step.

**PAT / SONG.** SONG plays the playlist. PAT loops the open pattern and the playlist is silent, so you can work
on one pattern without the rest of the song. Export follows the same switch: SONG exports the whole song, PAT
exports the open pattern once.

## Libraries and drum kits

*The browser on the left → LIBRARIES → + Add.* Pick a folder; it is **indexed in place**. Nothing is copied into
the app, the repository or an installer. The folder is listed with its sounds (only audio is shown), searchable
(every word has to match), and you can drag a sound onto the rack, the playlist or an instrument.

Right-click a folder → **Load as drum kit** makes a kit from the files in it (or the folders one level below):

1. Each file is sorted into a kind from its name: kick, snare, clap, rim, closed hat, open hat, perc, tom, shaker,
   cymbal, 808, fx or other (`Kick_Hard 02.wav`, `closedHat`, `OH`, `bd` and so on are understood).
2. The kinds go in the order a beat maker expects: kicks, snare, clap, hats, rim, percussion, toms, shakers,
   cymbals, 808s, fx. With more than sixteen files the kinds are dealt out in turn, so thirty kicks do not fill
   the kit.
3. Each pad becomes an instrument in its own mixer channel, named after the file. Closed and open hats share a
   choke group. 808s are held notes, tuned to the note in their name (`808 F#1`); if the name says none they are
   tuned to middle C, and the root key can be changed in the instrument window.
4. Pads start at a level for their kind (kick, 808, snare and clap up front, hats and cymbals behind) so a
   whole beat has room to add up. Samples are usually normalised to full scale; at unity, a kick, an 808 and a hat
   that land together add up to twice full scale. A master limiter and the mixer's own metering come with the mixer
   work in Phase 6.
5. A pattern is made if there is none. One undo takes the whole kit away, and gives the mixer channels their old
   names back.

A library can be marked **bundleable** (right-click → *Allow shipping with the app…*) only after you confirm that
you have the rights. The mark is a record; nothing is shipped until a release is built. *Look for new files* makes
the next search read the folder again; *Remove from the browser* forgets the folder (the files stay where they are).

**What the app can read.** The window reads files only through the bridge, and the main process answers only for
the app's own folders, the `assets/` folder of the open project, and the library folders you added. Adding a
folder is a native dialog; the page cannot add one by itself. The gate test checks that a library cannot be read
before it is added, that it can after, and that the folder above it still cannot.

`files/starter-kit/` is a small kit made by `scripts/make-starter-kit.cjs` from sine waves and noise (CC0). It
exists so the app and the tests have a kit that belongs to the project.

## Export

*File → Export WAV… → 24-bit, 16-bit or 32-bit float*, or Ctrl+E (24-bit). The project is rendered offline the
way it plays (`src/core/renderProject.ts`, the offline path from Phase 2), written next to a `.part` file and
moved into place, so a failed export never leaves half a file. The renderer can write only to the one path you
picked in the save dialog.

The file is the length of the music plus a 1.5 s tail for delays and reverbs.

## Live and exported are the same sound

- Playback starts on a 128-frame boundary of the audio clock, so a slide or an envelope has the same phase in
  playback as in the export. The null test (`scripts/beat-test.cjs`) records the live output and subtracts the
  export.
- **Two renders of a project can differ in the last bit.** The browser adds the channels of the mixer up in an
  order that can change from one render to the next, and adding floats in another order can differ in the last
  place of the 32-bit number. After 24-bit rounding that is at most one step (−138 dB) on a few percent of the
  samples. A project with a few channels renders identically every time; the gate's 15-channel kit does not.
  Tests that compare two renders say what they allow; the *saved project data* is compared exactly.

## Tests

| Command | What it proves |
| --- | --- |
| `npm test` | Pattern maths, flattening (swing, ratchets, chance, slides, pattern clips), the envelope, SFZ and zone selection, the piano roll's pure tools (snap, quantize, roll, scales), kit mapping and pad levels. |
| `npm run test:beat` | The real app with a beat: instruments and zones, the notes of a pattern, choke groups, 808 tuning, patterns on the playlist, a loaded and a round-robin kit, live playback against the render (null test), save and reopen, library permissions, export. |
| `npm run test:gate` | **The Phase 4 gate.** With the mouse and the keyboard: a library (and that the page can read it only once it is added), a drum kit, a two-bar pattern in the rack, the graph, a hat roll and a sliding 808 in the roll, a copy of the pattern, both on the playlist, play, save, quit, start again, reopen, export. Then the WAV is read back: 24-bit stereo, eight bars plus the tail, a sound on every beat, the first sound on the first beat, 808 energy at 43.65 Hz (F1) and not a fourth above, eight hits in the roll, headroom, the same as the render and as a second export, and the reopened project data identical. |

The gate was checked by breaking things on purpose (the roll at 1/16, the 808 a tone high, a one-beat variation,
pads at full level, a kit undo that forgets the channel names) and seeing the right check fail.

Set `GATE_SHOTS=folder` to have the gate write a screenshot of each step. Like the other app tests it runs the
last build, so run `npm run build` first.

## Not built yet

- A master strip, a limiter and metering (Phase 6). Until then the starting levels above keep a beat under full
  scale, and the faders do the rest.
- Pattern clips are silent in PAT mode by design; there is no "solo this clip".
- The roll has no horizontal scrollbar (wheel and shift+wheel scroll), and the rack redraws whole rows while a
  roll is edited.
- MIDI input is written against the Web MIDI interface and has been run without a device; try it with a keyboard
  before relying on it.
- Where a slide starts (`slide.at`) is in the data and played, but the roll has no handle for it: a slide starts
  with the note.
- The instrument window's drag-and-drop of samples onto a zone is not covered by a test.
- A library is not watched for changes; use *Look for new files* after adding sounds to the folder.
