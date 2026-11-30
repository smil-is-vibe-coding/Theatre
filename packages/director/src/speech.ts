import type { VoiceName } from "@theatre/schema";

/** A recording's length, and how loud it is over time. The sound itself is kept elsewhere. */
export interface SpeechClip {
  /** Seconds. */
  duration: number;
  /** Loudness from 0 to 1, with `LEVELS_PER_SECOND` values for each second. */
  levels: number[];
}

/** The recordings that have been made, by `speechKey`. */
export type SpeechLibrary = Readonly<Record<string, SpeechClip>>;

export const LEVELS_PER_SECOND = 50;

export interface SpeechRequest {
  text: string;
  voice: VoiceName;
  style: string;
  /** How fast to talk, where 1, the default, is normal. */
  pace?: number;
}

/** Identifies a recording. Lines that should sound the same share one. */
export function speechKey({ text, voice, style, pace = 1 }: SpeechRequest): string {
  return JSON.stringify(pace === 1 ? [voice, style, text] : [voice, style, text, pace]);
}

export interface Word {
  text: string;
  /** Seconds from the start of the line. */
  start: number;
  end: number;
}

/** Removes voice directions, such as <laugh>, which are performed and not shown. */
export function visibleText(text: string): string {
  return text
    .replace(/<[^<>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Roughly how long a word takes to say, including any pause after it. */
function weigh(word: string): number {
  const letters = [...word].filter((c) => /[\p{L}\p{M}\p{N}]/u.test(c)).length;
  const pause = /[.!?…।]["'”’)]*$/u.test(word) ? 1.5 : /[,;:—–-]["'”’)]*$/u.test(word) ? 1 : 0;
  // Symbols are read out as whole words, as in "C++".
  const symbols = word.match(/[+%&$#=@]/g)?.length ?? 0;
  return 2 + letters + pause + symbols * 4;
}

/**
 * Guesses how long a line takes to say. Used until it has been recorded. This
 * was matched to the HD voices, which take a little longer over some lines than others.
 */
export function estimateDuration(text: string, pace = 1): number {
  const words = visibleText(text).split(" ").filter(Boolean);
  const total = words.reduce((sum, word) => sum + weigh(word), 0);
  const directions = text.match(/<[^<>]*>/g)?.length ?? 0;
  return Math.max(0.8, 0.2 + total / 18.2 / pace + directions * 0.5);
}

/**
 * Works out when each word is said. Recordings don't come with word times, so this shares out
 * the parts with sound by the length of each word. Nothing is given to the silent parts, so
 * pauses in the speech become pauses in the subtitles.
 */
export function timeWords(text: string, duration: number, levels?: readonly number[]): Word[] {
  const words = visibleText(text).split(" ").filter(Boolean);
  // A little weight for silence keeps the times increasing.
  const frames = levels?.length ? levels.map((level) => (level > 0.08 ? 1 : 0.02)) : [1];
  const heard = frames.reduce((sum, weight) => sum + weight, 0);
  const frameLength = duration / frames.length;

  let frame = 0;
  let before = 0;
  const timeAt = (amount: number) => {
    while (frame < frames.length - 1 && before + frames[frame]! < amount) {
      before += frames[frame]!;
      frame++;
    }
    return Math.min(duration, (frame + (amount - before) / frames[frame]!) * frameLength);
  };

  const total = words.reduce((sum, word) => sum + weigh(word), 0);
  let spoken = 0;
  let start = timeAt(0);
  return words.map((word) => {
    spoken += weigh(word);
    const end = timeAt((spoken / total) * heard);
    const timed = { text: word, start, end };
    start = end;
    return timed;
  });
}

/** Splits a line into short pieces that fit on screen, preferring to split at punctuation. */
export function splitCaptions(
  words: readonly Word[],
  { maxWords, maxLetters }: { maxWords: number; maxLetters: number },
): Word[][] {
  const pieces: Word[][] = [];
  let piece: Word[] = [];
  let letters = 0;
  for (const word of words) {
    const length = [...word.text].length;
    if (piece.length > 0 && (piece.length >= maxWords || letters + 1 + length > maxLetters)) {
      pieces.push(piece);
      piece = [];
      letters = 0;
    }
    piece.push(word);
    letters += length + (piece.length > 1 ? 1 : 0);
    if (/[.!?…।,;:]["'”’)]*$/u.test(word.text)) {
      pieces.push(piece);
      piece = [];
      letters = 0;
    }
  }
  if (piece.length > 0) pieces.push(piece);
  return pieces;
}

/** How open the mouth is while a line is being said, from 0 to 1. */
export function mouthAt(seconds: number, levels?: readonly number[]): number {
  if (levels) {
    const at = seconds * LEVELS_PER_SECOND - 0.5;
    const i = Math.floor(at);
    const a = levels[i] ?? 0;
    const b = levels[i + 1] ?? 0;
    return Math.min(1, (a + (b - a) * (at - i)) * 1.1);
  }
  // Before a line is recorded, the mouth opens about as often as someone says a syllable.
  const syllable = Math.abs(Math.sin(seconds * Math.PI * 4.6));
  return syllable * (0.55 + 0.35 * Math.sin(seconds * 7.3));
}
