import type { LaughPlay } from "@theatre/director";
import recorded from "../../../assets/shared/laughs/sounds.json";
import { SAMPLE_RATE } from "./synth";

/* Plays recordings of real people laughing. `pnpm gen:laughs` makes the files. */

const { rate: RECORDED_RATE, sounds } = recorded as {
  rate: number;
  sounds: Record<string, string>;
};
/** How quickly a laugh fades out if it's cut off, in seconds. */
const FADE = 0.06;

const decoded = new Map<string, Float32Array>();

/** Unpacks a recording. They're stored as 8-bit samples (μ-law), in base64. */
function recording(id: string): Float32Array {
  let samples = decoded.get(id);
  if (!samples) {
    const packed = sounds[id];
    if (packed === undefined) throw new Error(`There's no recording called ${id}`);
    const bytes = atob(packed);
    samples = Float32Array.from({ length: bytes.length }, (_, i) => {
      const value = bytes.charCodeAt(i) / 127.5 - 1;
      return (Math.sign(value) * (256 ** Math.abs(value) - 1)) / 255;
    });
    decoded.set(id, samples);
  }
  return samples;
}

/** A laugh at the mixer's sample rate, and as long as it's heard for. */
export function playLaugh({ recording: id, start, end, rate }: LaughPlay): Float32Array {
  const input = recording(id);
  const step = (RECORDED_RATE / SAMPLE_RATE) * rate;
  const length = Math.round((end - start) * SAMPLE_RATE);
  const output = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    // Smooth curves between samples.
    const at = i * step;
    const k = Math.floor(at);
    const t = at - k;
    const a = input[k - 1] ?? 0;
    const b = input[k] ?? 0;
    const c = input[k + 1] ?? 0;
    const d = input[k + 2] ?? 0;
    const value =
      b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
    output[i] = value * Math.min(1, (length - 1 - i) / (FADE * SAMPLE_RATE));
  }
  return output;
}
