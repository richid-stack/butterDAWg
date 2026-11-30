import { Beat } from "../../beat/Beat";
import { PatternClipData } from "../../beat/data";
import { beats_to_px } from "../../globals";

// How a pattern placed on the playlist looks: a coloured block with the pattern's name, and the notes of the
// pattern drawn small inside it, repeated for as long as the block lasts.

export const CLIP_TITLE_HEIGHT = 15;

function rgba(hex: string, alpha: number): string {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
    if (!m) return hex;
    return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${alpha})`;
}

export function drawPatternClips(
    ctx: CanvasRenderingContext2D,
    beat: Beat,
    clips: readonly PatternClipData[],
    top: number,
    height: number,
    scroll: number,
    width: number,
    selected: ReadonlySet<PatternClipData>,
): void {
    for (const clip of clips) {
        const pattern = beat.pattern(clip.pattern);
        const x = beats_to_px(clip.startBeat) - scroll;
        const w = Math.max(2, beats_to_px(clip.length));
        if (x + w < 0 || x > width) continue;
        const colour = pattern?.color ?? "#808080";
        const isSelected = selected.has(clip);

        ctx.save();
        ctx.beginPath();
        ctx.rect(x, top, w, height);
        ctx.clip();
        ctx.fillStyle = rgba(colour, isSelected ? 0.8 : 0.55);
        ctx.fillRect(x, top, w, height);
        ctx.fillStyle = rgba(colour, 1);
        ctx.fillRect(x, top, w, CLIP_TITLE_HEIGHT);

        // the notes, small, repeated for the length of the block
        if (pattern && pattern.notes.length > 0 && pattern.length > 0) {
            let low = 127;
            let high = 0;
            for (const n of pattern.notes) {
                low = Math.min(low, n.pitch);
                high = Math.max(high, n.pitch);
            }
            const range = Math.max(high - low, 11);
            const centre = (high + low) / 2;
            const areaTop = top + CLIP_TITLE_HEIGHT + 2;
            const areaHeight = Math.max(4, height - CLIP_TITLE_HEIGHT - 4);
            const rowHeight = Math.max(1.5, Math.min(4, areaHeight / (range + 1)));
            ctx.fillStyle = "rgba(255,255,255,0.85)";
            for (let repeat = 0; repeat * pattern.length < clip.length - 1e-9; repeat++) {
                const offset = repeat * pattern.length;
                if (repeat > 0) {
                    ctx.fillStyle = "rgba(0,0,0,0.35)";
                    ctx.fillRect(x + beats_to_px(offset), top + CLIP_TITLE_HEIGHT, 1, height - CLIP_TITLE_HEIGHT);
                    ctx.fillStyle = "rgba(255,255,255,0.85)";
                }
                for (const n of pattern.notes) {
                    const start = offset + n.start;
                    if (start >= clip.length) continue;
                    const end = Math.min(clip.length, start + n.length);
                    const y = areaTop + areaHeight / 2 - ((n.pitch - centre) / (range + 1)) * areaHeight - rowHeight / 2;
                    ctx.fillRect(x + beats_to_px(start), y, Math.max(1, beats_to_px(end - start) - 0.5), rowHeight - 0.5);
                }
            }
        }

        ctx.font = "11px sans-serif";
        ctx.textBaseline = "alphabetic";
        ctx.fillStyle = "#ffffff";
        ctx.fillText(pattern?.name ?? "(missing pattern)", x + 4, top + 11);
        ctx.restore();

        ctx.strokeStyle = isSelected ? "#ffffff" : rgba(colour, 1);
        ctx.lineWidth = isSelected ? 1.5 : 1;
        ctx.strokeRect(x + 0.5, top + 0.5, w - 1, height - 1);
        ctx.lineWidth = 1;
    }
}
