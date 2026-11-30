import type { SpeechLine, Timeline } from "@theatre/director";
import { isHindi, speakableText, speedFor } from "@theatre/tts/text";

/*
 * Reads lines aloud with the browser's own voices. This is free and instant, but the voices are
 * different on each computer. Browsers don't allow them to be saved, so videos can't use them.
 */

const FEMALE =
  /female|woman|zira|samantha|victoria|karen|moira|tessa|fiona|susan|hazel|jenny|aria|sonia|heera|swara|lekha|kalpana/i;
const MALE =
  /\bmale|\bman\b|david|mark|alex\b|daniel|fred|george|james|ryan|guy|ravi|hemant|madhur|rishi/i;

/** Past this point in a line, it's too late to start reading it. */
const LATE = 0.35;

export class BrowserVoice {
  private current?: SpeechLine;

  static get supported(): boolean {
    return "speechSynthesis" in window;
  }

  /** Call this for every frame, while playing. It starts each line at the right time. */
  update(timeline: Timeline, time: number): void {
    const line = timeline.speech.find(({ start, end }) => time >= start && time < end);
    if (line === this.current) return;
    if (line) this.stop();
    this.current = line;
    // After jumping into the middle of a line, wait for the next one.
    if (line && time - line.start < LATE) speak(line, timeline.audio);
  }

  stop(): void {
    if (this.current && BrowserVoice.supported) speechSynthesis.cancel();
    this.current = undefined;
  }
}

function speak(
  { text, voice, style }: SpeechLine,
  { speech: volume, pace }: Timeline["audio"],
): void {
  const words = speakableText(text);
  if (volume === 0 || !words || !BrowserVoice.supported) return;
  const language = isHindi(words) ? "hi" : "en";
  const female = voice.startsWith("female");
  const speech = new SpeechSynthesisUtterance(words);
  speech.lang = language === "hi" ? "hi-IN" : "en-US";
  speech.rate = 1.05 * speedFor(style) * pace;
  speech.volume = volume;

  const available = speechSynthesis.getVoices().filter(({ lang }) => lang.startsWith(language));
  const wanted = available.filter(({ name }) =>
    female ? FEMALE.test(name) : MALE.test(name) && !FEMALE.test(name),
  );
  // Different characters get different voices, if there are enough.
  const choices = wanted.length > 0 ? wanted : available;
  const index = [...voice].reduce((sum, c) => sum + c.charCodeAt(0), 0);
  speech.voice = choices[index % Math.max(1, choices.length)] ?? null;
  // If there's no voice of the right kind, changing the pitch at least gives a hint.
  if (wanted.length === 0) speech.pitch = female ? 1.2 : 0.75;
  speechSynthesis.speak(speech);
}
