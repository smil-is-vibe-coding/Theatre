import type { VoiceName } from "@theatre/schema";
import { isHindi } from "./hindi";

/** Part of each recording's name. Change it when the same line would sound different. */
export const HD_VERSION = "kokoro-1";

/** Roughly how much has to be downloaded, once. */
export const HD_DOWNLOAD_MB = 92;

/**
 * Kokoro's voice for each script voice. In its names, the first letter is the accent (American,
 * British or Hindi), and the second is f or m. These are the ones that its makers grade highest.
 * There are only four Hindi voices, so some script voices share one.
 */
const KOKORO: Record<VoiceName, { english: string; hindi: string }> = {
  female_warm: { english: "af_heart", hindi: "hf_alpha" },
  female_bright: { english: "af_bella", hindi: "hf_beta" },
  female_breezy: { english: "bf_emma", hindi: "hf_beta" },
  female_gentle: { english: "af_nicole", hindi: "hf_alpha" },
  male_upbeat: { english: "am_puck", hindi: "hm_psi" },
  male_deep: { english: "am_michael", hindi: "hm_omega" },
  male_friendly: { english: "am_fenrir", hindi: "hm_psi" },
  male_gravelly: { english: "bm_george", hindi: "hm_omega" },
};

export function kokoroVoice(name: VoiceName, text: string): string {
  return KOKORO[name][isHindi(text) ? "hindi" : "english"];
}

/**
 * Kokoro can't act out a style, but it can change speed. This looks for words about speed or
 * mood that usually go with one.
 */
export function speedFor(style: string): number {
  if (/\b(slow|slowly|spooky|sad|tired|solemn|sleepy)\b/i.test(style)) return 0.88;
  if (/\b(soft|softly|gentle|tender|nervous|shy)\b/i.test(style)) return 0.94;
  if (/\b(fast|quick|quickly|excited|overjoyed|urgent|panicked)\b/i.test(style)) return 1.08;
  return 1;
}

/** Turns pauses into punctuation, and removes other directions, which Kokoro can't perform. */
export function speakableText(text: string): string {
  return text
    .replace(/<(short|long) pause>/gi, " ... ")
    .replace(/<[^<>]*>/g, " ")
    .replace(/(\.{3}|…)\s*\.{3}/g, "...")
    .replace(/\s+/g, " ")
    .trim();
}

/** Explains why Kokoro can't read some text. Returns undefined if it can. */
export function unsupportedReason(text: string): string | undefined {
  const spoken = speakableText(text);
  if (!/[\p{L}\p{N}]/u.test(spoken)) return "There is nothing to say.";
  const other = [...spoken].some(
    (c) => /\p{L}/u.test(c) && !/[\p{Script=Latin}\p{Script=Devanagari}]/u.test(c),
  );
  return other ? `HD voices can only read English and Hindi, not "${spoken}".` : undefined;
}
