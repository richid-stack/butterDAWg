// File > Export: renders the song (or the open pattern, in PAT mode) the way it plays and writes a WAV file.

import { globals } from "../globals";
import { renderProject } from "../core/renderProject";
import { encodeWav, WavFormat } from "../engine/Wav";
import { exportStore } from "../platform/exports";
import { session } from "./session";
import { toast } from "../ui/toast";

/** the silence added after the last sound, for the tails of reverbs and delays */
const TAIL_SECONDS = 1.5;

export interface ExportResult {
    path: string;
    seconds: number;
    bytes: number;
}

let running = false;

export async function exportWav(format: WavFormat = "pcm24"): Promise<ExportResult | null> {
    if (running) return null;
    running = true;
    try {
        const picked = await exportStore.pickFile(session.name, "wav");
        if (!picked) return null;
        toast("Rendering…", "info", 60000);
        const sampleRate = 44100;
        const audio = await renderProject(globals.mixer, globals.playlist, { sampleRate, tailSeconds: TAIL_SECONDS });
        const channels = [audio.getChannelData(0), audio.numberOfChannels > 1 ? audio.getChannelData(1) : audio.getChannelData(0)];
        const bytes = encodeWav(channels, audio.sampleRate, { format });
        await exportStore.writeFile(picked, bytes);
        const result = { path: picked, seconds: audio.duration, bytes: bytes.byteLength };
        toast("Exported " + picked + " (" + audio.duration.toFixed(1) + " s)");
        return result;
    } catch (err) {
        console.error("could not export", err);
        toast("Could not export: " + (err instanceof Error ? err.message : String(err)), "error");
        return null;
    } finally {
        running = false;
    }
}
