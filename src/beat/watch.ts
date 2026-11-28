import { globals } from "../globals";
import { session } from "../project/session";

/**
 * Calls `callback` now and whenever the beat changes: an edit, an undo, or a different project being opened (which
 * replaces the beat). Returns what stops it.
 */
export function watchBeat(callback: () => void): () => void {
    let stop: (() => void) | null = null;
    const attach = () => {
        stop?.();
        stop = globals.beat ? globals.beat.onChange(callback) : null;
        // (the page starts before the first project is made, so there may be no beat yet)
        if (globals.beat) callback();
    };
    const unload = session.onLoaded(attach);
    attach();
    return () => {
        stop?.();
        unload();
    };
}
