import { LEVELS_PER_SECOND, type SpeechClip } from "@theatre/director";
import { SAMPLE_RATE } from "./synth";

/** A recorded line, ready to be mixed. */
export interface Recording {
  /** At the mixer's sample rate. */
  samples: Float32Array;
  clip: SpeechClip;
}

/** How loud speech should be on average. This matches different voices to each other. */
const TARGET_LOUDNESS = 0.1;
/** The loudest that any part can be, which leaves room for other sounds. */
const MAX_PEAK = 0.55;
/** Anything quieter than this, compared with the speech, counts as silence. */
const SILENCE = 0.06;

/**
 * Reads a WAV file of someone speaking. Cuts the silence from each end, evens out the volume,
 * and measures how loud it is over time.
 */
export function decodeSpeech(wav: ArrayBuffer): Recording {
  const { samples: raw, sampleRate } = readWav(wav);
  const original = resample(raw, sampleRate);

  const frame = SAMPLE_RATE / LEVELS_PER_SECOND;
  const loudness = measure(original, frame);
  const sorted = [...loudness].sort((a, b) => a - b);
  // A high percentile, rather than the peak, so that one loud syllable doesn't decide it.
  const typical = sorted[Math.floor(sorted.length * 0.9)] ?? 0;
  if (typical < 1e-4) throw new Error("The recording is silent");

  const audible = (level: number) => level > typical * SILENCE;
  const first = Math.max(0, loudness.findIndex(audible) - 2);
  const last = Math.min(loudness.length, loudness.findLastIndex(audible) + 5);
  const cut = original.slice(first * frame, last * frame);

  const heard = loudness.filter(audible);
  const average = Math.sqrt(heard.reduce((sum, level) => sum + level * level, 0) / heard.length);
  const peak = cut.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
  const gain = Math.min(TARGET_LOUDNESS / average, MAX_PEAK / peak);
  const fade = Math.round(SAMPLE_RATE * 0.008);
  const samples = cut.map(
    (value, i) => value * gain * Math.min(1, i / fade, (cut.length - 1 - i) / fade),
  );

  // Rounded, because these go into the timeline, which is sent around as JSON.
  const levels = loudness
    .slice(first, last)
    .map((level) => Math.round(Math.min(1, level / typical) * 100) / 100);
  return { samples, clip: { duration: samples.length / SAMPLE_RATE, levels } };
}

/** The average level of each frame. */
function measure(samples: Float32Array, frame: number): number[] {
  const levels: number[] = [];
  for (let start = 0; start < samples.length; start += frame) {
    const end = Math.min(samples.length, start + frame);
    let sum = 0;
    for (let i = start; i < end; i++) sum += samples[i]! ** 2;
    levels.push(Math.sqrt(sum / (end - start)));
  }
  return levels;
}

function readWav(buffer: ArrayBuffer): { samples: Float32Array; sampleRate: number } {
  const view = new DataView(buffer);
  const name = (at: number) =>
    String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(at + i)));
  if (buffer.byteLength < 44 || name(0) !== "RIFF" || name(8) !== "WAVE") {
    throw new Error("The recording isn't a WAV file");
  }
  let format: { channels: number; sampleRate: number; float: boolean } | undefined;
  for (let at = 12; at + 8 <= buffer.byteLength;) {
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (name(at) === "fmt ") {
      // Kokoro makes 32-bit floating point files, and Gemini makes 16-bit ones.
      const kind = `${view.getUint16(body, true)} ${view.getUint16(body + 14, true)}`;
      if (kind !== "1 16" && kind !== "3 32") {
        throw new Error("The recording isn't 16-bit PCM or 32-bit floating point");
      }
      format = {
        float: kind === "3 32",
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
      };
    } else if (name(at) === "data" && format) {
      const { channels, sampleRate, float } = format;
      const bytesEach = float ? 4 : 2;
      // Files that were streamed can give the wrong size, so also stop at the end.
      const bytes = Math.min(size, buffer.byteLength - body);
      const samples = new Float32Array(Math.floor(bytes / (bytesEach * channels)));
      for (let i = 0; i < samples.length; i++) {
        let sum = 0;
        for (let c = 0; c < channels; c++) {
          const offset = body + (i * channels + c) * bytesEach;
          sum += float ? view.getFloat32(offset, true) : view.getInt16(offset, true) / 32768;
        }
        samples[i] = sum / channels;
      }
      return { samples, sampleRate };
    }
    at = body + size + (size % 2); // chunks are padded to an even size
  }
  throw new Error("The recording has no sound in it");
}

/** Converts to the mixer's sample rate, using smooth curves between samples. */
function resample(input: Float32Array, rate: number): Float32Array {
  if (rate === SAMPLE_RATE) return input;
  const step = rate / SAMPLE_RATE;
  const output = new Float32Array(Math.floor(input.length / step));
  for (let i = 0; i < output.length; i++) {
    const at = i * step;
    const k = Math.floor(at);
    const t = at - k;
    const a = input[k - 1] ?? 0;
    const b = input[k] ?? 0;
    const c = input[k + 1] ?? 0;
    const d = input[k + 2] ?? 0;
    output[i] = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  }
  return output;
}
