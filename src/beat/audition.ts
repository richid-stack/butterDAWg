import { globals } from "../globals";
import { Instrument } from "../instruments/Instrument";
import { NoteVoice } from "../engine/NoteHost";

/** Plays a note right now (a step turned on, a key pressed); returns what sounds so a held key can be released. */
export function audition(instrument: Instrument, pitch: number, velocity: number, seconds = 0.4): NoteVoice[] {
    const engine = globals.engine;
    if (engine.ctx.state !== "running") void engine.ctx.resume();
    return engine.notes.playNow(instrument, { duration: seconds, pitch, velocity, pan: 0, slideTo: null, slideAt: 0 });
}

/** lets go of a note that was held with `audition` (a key was released) */
export function release(voices: NoteVoice[]): void {
    const now = globals.engine.ctx.currentTime;
    for (const voice of voices) voice.cut(now + 0.001, 0.08);
}
