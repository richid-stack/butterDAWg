import { globals } from "../globals";

/**
 * Where the playhead is in the open pattern, in beats from its start: in PAT the transport loops the pattern, in SONG
 * it is inside a placement of the pattern on the playlist. null when stopped or when the playhead is somewhere else.
 */
export function patternPosition(): number | null {
    const beat = globals.beat;
    const pattern = beat?.activePattern();
    const engine = globals.engine;
    if (!pattern || !engine.transport.isPlaying || pattern.length <= 0) return null;
    const position = engine.displayPosition();
    if (beat.scope === "pattern") return ((position % pattern.length) + pattern.length) % pattern.length;
    for (const track of globals.playlist.getTracks()) {
        for (const clip of track.getPatternClips()) {
            if (clip.pattern === pattern.id && position >= clip.startBeat && position < clip.startBeat + clip.length) {
                return (position - clip.startBeat) % pattern.length;
            }
        }
    }
    return null;
}
