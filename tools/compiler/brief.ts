import { compileText, PLACES, type Timeline } from "@theatre/director";
import { EntitySchema } from "@theatre/schema";

/** What the user asked for, apart from the story itself. Everything is optional. */
export interface Brief {
  /** The visual style, where "" is the default one. */
  pack?: string;
  /** How long the video should be, in seconds. */
  duration?: number;
  resolution?: [number, number];
  /** Which of `PLACES` it must use. */
  place?: string;
  /** The user's request. Anything they put in quotes must be said or shown. */
  prompt?: string;
  /** Whether this is a new scene, rather than a change to one. */
  isNew?: boolean;
  /** The characters in the planned story. */
  cast?: CastMember[];
  /** The objects that the planned story needs. */
  objects?: string[];
  /** What the planned story's characters say. */
  lines?: string[];
}

interface CastMember {
  id: string;
  body?: unknown;
  outfit?: unknown;
  look?: unknown;
  voice?: unknown;
}

/** How much of a planned story's dialogue can be cut to make it fit. */
const CUTTABLE = 0.2;

/** How far the length can be from what was asked for, as a fraction of it. */
const TOLERANCE = 0.08;
/** Scenes that are a little short get slightly longer pauses, instead of being written again. */
const STRETCH = 0.18;
/** Any faster than this, and people sound rushed. */
const FASTEST = 1.2;

interface Draft {
  audio?: { pace?: number };
  shots: { duration?: number }[];
}

/**
 * Brings a script closer to a length in seconds, without changing what happens in it. People
 * talk a little faster, or each shot lasts a little longer.
 */
export function fit(text: string, target: number): string {
  const { input, timeline } = compileText(text, {}, { timingOnly: true });
  if (!timeline) return text;
  // This is a copy. goja doesn't have structuredClone.
  const script = JSON.parse(JSON.stringify(input)) as Draft;
  const { duration, speech, shots, audio } = timeline;

  if (duration > target * (1 + TOLERANCE / 2)) {
    const spoken = speech.reduce((sum, { start, end }) => sum + end - start, 0);
    const wanted = spoken / Math.max(1, spoken - (duration - target));
    const pace = Math.round(Math.min(FASTEST, audio.pace * wanted) * 100) / 100;
    if (spoken === 0 || pace <= audio.pace) return text;
    script.audio = { ...script.audio, pace };
  } else if (duration < target && duration >= target * (1 - STRETCH)) {
    shots.forEach(({ start, end }, i) => {
      script.shots[i]!.duration = Math.round(((end - start) * target * 100) / duration) / 100;
    });
  } else {
    return text;
  }
  const fitted = JSON.stringify(script);
  return compileText(fitted, {}, { timingOnly: true }).timeline ? fitted : text;
}

/**
 * Gives the characters the bodies, clothes, looks and voices from the planned story. Models often
 * leave these out, which makes everyone look the same. Settings that don't exist are ignored.
 */
export function applyCast(text: string, cast: readonly CastMember[]): string {
  let script: { entities?: unknown };
  try {
    script = JSON.parse(text) as typeof script;
  } catch {
    return text; // the usual checks explain what's wrong
  }
  if (!Array.isArray(script?.entities)) return text;
  for (const entity of script.entities as (Record<string, unknown> | null)[]) {
    if (entity?.archetype !== "character") continue;
    const planned = cast.find(({ id }) => id === entity.id);
    if (!planned) continue;
    for (const key of ["body", "outfit", "look", "voice"] as const) {
      const value = planned[key];
      if (value && EntitySchema.shape[key].safeParse(value).success) entity[key] = value;
    }
  }
  return JSON.stringify(script);
}

/** Words for fires and camping, in English, Hindi, and Hindi in English letters. */
const FIRE =
  /\b(camp(s|ed|ing|ers?|sites?|fires?|grounds?)?|bonfires?|fires?|firesides?|firelight|flames?|marshmallows?|aag|alaa?v)\b|आग|अलाव|कैंप|कैम्प|बोनफायर/iu;

/**
 * Models put almost any quiet talk at night around a campfire, whatever their instructions say.
 * Returns whether a new scene has one that nobody asked for.
 */
export function hasUnwantedFire(input: unknown, { prompt = "", place, isNew }: Brief): boolean {
  if (!isNew || place || FIRE.test(prompt)) return false;
  const { entities = [] } = input as { entities?: { archetype?: string }[] };
  return entities.some(({ archetype }) => archetype === "campfire");
}

/** Asks for any objects that the planned story needs, but the script doesn't have. */
export function missingObjects(input: unknown, { objects = [] }: Brief): string[] {
  const { entities = [] } = input as { entities?: { archetype?: string }[] };
  const missing = objects.filter((id) => !entities.some(({ archetype }) => archetype === id));
  if (missing.length === 0) return [];
  return [
    `entities: The story needs these objects, so add them and use them as it says: ` +
      missing.join(", "),
  ];
}

/** Lists the ways in which a working script doesn't match what the user asked for. */
export function compare(timeline: Timeline, brief: Brief): string[] {
  const problems: string[] = [];
  const { duration, resolution, place, prompt = "", isNew = false } = brief;

  const missing = isNew ? missingQuotes(timeline, prompt) : [];
  for (const quote of missing) {
    problems.push(
      `The request has this line, but the script doesn't. Add it word for word: "${quote}"`,
    );
  }

  const { lines = [], cast = [] } = brief;
  const said = spokenText(timeline);
  const unsaid = lines.filter((line) => !said.includes(` ${simplify(line)} `));
  if (unsaid.length > lines.length * CUTTABLE) {
    problems.push(
      `The script leaves out or changes ${unsaid.length} of the story's lines. Put them back word ` +
        `for word, in the right places: ${unsaid.map((line) => `"${line}"`).join(", ")}`,
    );
  }
  const absent = cast.filter(({ id }) => !timeline.actors.some((actor) => actor.id === id));
  if (absent.length > 0) {
    problems.push(
      `entities: Add the story's characters, with exactly these ids: ` +
        absent.map(({ id }) => id).join(", "),
    );
  }

  if (duration !== undefined) {
    const actual = timeline.duration;
    const { shots } = timeline;
    const spoken = timeline.speech.reduce((sum, { start, end }) => sum + end - start, 0);
    const about = `The video lasts ${actual.toFixed(1)}s, but it should last ${duration}s.`;
    const words = (seconds: number) => Math.max(3, Math.round(seconds * 2.2));
    if (actual < duration * (1 - TOLERANCE)) {
      const short = duration - actual;
      problems.push(
        `${about} Add ${short.toFixed(1)}s. Add story beats, reactions, pauses and use of ` +
          `objects. If the request doesn't give the exact dialogue, you can also add up to ` +
          `${words(short)} spoken words.`,
      );
    } else if (actual > duration * (1 + TOLERANCE)) {
      const quoted = quotes(prompt).length > 0;
      // The user's own lines can't be cut. If they fill the time, only the rest can be shorter.
      if (!quoted || actual > Math.max(duration, spoken + shots.length * 1.5) * 1.05) {
        problems.push(
          `${about} Remove ${(actual - duration).toFixed(1)}s. Make waits and silent actions ` +
            `shorter, do them at the same time as the speech, and use fewer of them. ` +
            (quoted
              ? "Keep all of the dialogue from the request."
              : `You can also remove about ${words(actual - duration)} spoken words.`),
        );
      }
    }
  }

  const wanted = place ? PLACES[place] : undefined;
  if (wanted) {
    const world: Record<string, string> = { ...timeline.world };
    const wrong = Object.entries(wanted.world).some(([key, value]) => world[key] !== value);
    if (wrong) {
      problems.push(
        `world: The place must be "${wanted.label}". Use ${JSON.stringify(wanted.world)}, ` +
          `with any sky.`,
      );
    }
  }

  if (resolution && String(resolution) !== String(timeline.resolution)) {
    problems.push(`meta, resolution: This must be [${resolution.join(", ")}].`);
  }
  return problems;
}

/** The parts of a request in double quotes that are long enough to be dialogue. */
export function quotes(prompt: string): string[] {
  return [...prompt.matchAll(/"([^"\n]+)"|“([^”\n]+)”/g)]
    .map((match) => (match[1] ?? match[2]!).trim())
    .filter((quote) => simplify(quote).split(" ").length >= 3);
}

function missingQuotes(timeline: Timeline, prompt: string): string[] {
  const all = spokenText(timeline);
  return quotes(prompt).filter((quote) => !all.includes(` ${simplify(quote)} `));
}

/**
 * Everything that's said, then everything shown on screen. One quote can be split between
 * several lines, so this joins them all together.
 */
function spokenText(timeline: Timeline): string {
  const said = [...timeline.speech]
    .sort((a, b) => a.start - b.start)
    .map(({ text }) => text.replace(/<[^<>]*>/g, " "));
  const shown = timeline.titles.flatMap(({ lines }) => lines);
  return ` ${simplify([...said, ...shown].join(" "))} `;
}

/** Ignores capitals, punctuation and spacing. */
function simplify(text: string): string {
  return text
    .replace(/<[^<>]*>/g, " ")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{M}\p{N}+#]+/gu, " ")
    .trim();
}
