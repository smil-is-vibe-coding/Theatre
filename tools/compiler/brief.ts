import { compileText, PLACES, quietSpans, type Timeline } from "@theatre/director";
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
  /** Fixes or removes actions that don't work, instead of reporting them. */
  repair?: boolean;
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
/** Any slower than this, and people sound sleepy. */
const SLOWEST = 0.93;
/** Any faster than this, and people sound rushed. */
const FASTEST = 1.2;

/** The longest time with nothing happening, in seconds. Any more feels like the video has stopped. */
const LONGEST_QUIET = 2;
/** How much of a longer silence to keep, because a short pause can be part of the story. */
const KEPT_QUIET = 1.1;
/** The longest that a script can wait, or show a place without any action, in seconds. */
const LONGEST_WAIT = 0.8;
const LONGEST_HUG = 3;
const LONGEST_EMPTY_SHOT = 3;

interface Draft {
  audio?: { pace?: number };
  shots: {
    duration?: number;
    actions?: {
      do?: string;
      t?: number;
      duration?: number;
      clip?: string;
      times?: number;
      loop?: boolean;
    }[];
  }[];
}

/** Compiles a script without its cameras, which is much faster. */
const timingOf = (text: string) => compileText(text, {}, { timingOnly: true });

/**
 * Removes times when nothing happens, without changing the story. Models add them to make a video
 * the right length, but it looks as if it has stopped.
 */
export function tighten(text: string): string {
  const { input, timeline } = timingOf(text);
  if (!timeline) return text;
  // This is a copy. goja doesn't have structuredClone.
  const script = JSON.parse(JSON.stringify(input)) as Draft;
  for (const shot of script.shots) {
    const { actions = [] } = shot;
    // Without a set length, a shot only lasts as long as it needs, whichever voices are used.
    if (actions.length > 0) delete shot.duration;
    else shot.duration = Math.min(shot.duration ?? LONGEST_EMPTY_SHOT, LONGEST_EMPTY_SHOT);
    // Standing still isn't worth watching, but other actions may be timed to follow it.
    for (const action of actions) {
      if (action.do === "play" && action.clip === "idle") {
        action.do = "wait";
        action.duration = LONGEST_WAIT;
        for (const key of ["clip", "times", "loop"] as const) delete action[key];
      }
    }
    for (const action of actions) {
      if (action.do === "hug" && action.duration !== undefined) {
        action.duration = Math.min(action.duration, LONGEST_HUG);
      }
      if (action.do === "wait") action.duration = Math.min(action.duration ?? 1, LONGEST_WAIT);
    }
  }
  let best = text;
  let next = JSON.stringify(script);
  // Moving one thing earlier can leave a gap somewhere else.
  for (let pass = 0; pass < 4; pass++) {
    const result = timingOf(next);
    if (!result.timeline) return best;
    best = next;
    const { shots } = result.timeline;
    let changed = false;
    // Starts from the end, so that earlier times stay right.
    for (const { start, end } of quietSpans(result.timeline, LONGEST_QUIET).reverse()) {
      const index = shots.findIndex((shot) => start < shot.end && end <= shot.end + 0.01);
      const from = shots[index]?.start ?? 0;
      if (index < 0 || start < from - 0.01) continue;
      for (const action of script.shots[index]!.actions ?? []) {
        if (action.t === undefined || from + action.t < end - 0.3) continue;
        const earlier = action.t - (end - start - KEPT_QUIET);
        action.t = Math.max(0, Math.round(earlier * 100) / 100);
        changed = true;
      }
    }
    if (!changed) return best;
    next = JSON.stringify(script);
  }
  return timingOf(next).timeline ? next : best;
}

/**
 * Brings a script closer to a length in seconds by changing how fast people talk. It never adds
 * time with nothing happening. If there isn't enough story, the video is shorter.
 */
export function fit(text: string, target: number): string {
  const { input, timeline } = timingOf(text);
  if (!timeline) return text;
  const { duration, speech, audio } = timeline;
  const spoken = speech.reduce((sum, { start, end }) => sum + end - start, 0);
  const isLong = duration > target * (1 + TOLERANCE / 2);
  const isShort = duration < target * (1 - TOLERANCE / 2);
  if (spoken === 0 || (!isLong && !isShort)) return text;

  const wanted = (audio.pace * spoken) / Math.max(1, spoken + target - duration);
  const limited = Math.min(FASTEST, Math.max(SLOWEST, wanted));
  const pace = Math.round(limited * 100) / 100;
  if (isLong ? pace <= audio.pace : pace >= audio.pace) return text;
  const script = JSON.parse(JSON.stringify(input)) as Draft;
  script.audio = { ...script.audio, pace };
  const fitted = JSON.stringify(script);
  return timingOf(fitted).timeline ? fitted : text;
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

/** Young animals, in English, Hindi, and Hindi in English letters. */
const YOUNG: Record<string, RegExp> = {
  dog: /\b(pupp(y|ies)|pups?|pilla)\b|पिल्ल/iu,
  cat: /\b(kittens?|kitty)\b|बिल्ली का बच्चा/iu,
};

/**
 * Makes puppies and kittens small, if that's what the request asks for. Models often use a
 * full-size animal, which can be as big as the child who's carrying it.
 */
export function shrinkYoung(text: string, prompt = ""): string {
  let script: { entities?: unknown };
  try {
    script = JSON.parse(text) as typeof script;
  } catch {
    return text; // the usual checks explain what's wrong
  }
  if (!Array.isArray(script?.entities)) return text;
  for (const entity of script.entities as (Record<string, unknown> | null)[]) {
    const young = YOUNG[String(entity?.archetype)];
    if (entity && young?.test(prompt) && entity.variant !== "large") entity.variant = "small";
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

  const quiet = isNew ? quietSpans(timeline, LONGEST_QUIET + 0.5) : [];
  if (quiet.length > 0) {
    const times = quiet.map(({ start, end }) => `${start.toFixed(1)}s to ${end.toFixed(1)}s`);
    problems.push(
      `Nothing happens at these times, so the video seems to stop: ${times.join(", ")}. Move the ` +
        `next actions earlier, or add something that matters to the story. Don't use "wait".`,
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
        `${about} Add ${short.toFixed(1)}s of new story: things people do, use, try and react ` +
          `to. Don't add pauses, waits, or longer shots, because empty time is removed. If the request doesn't give the exact dialogue, you can also add up to ` +
          `${words(short)} spoken words. Each new line has to be something that only this person would ` +
          `say, to get what they want. Don't explain, repeat or agree with what we already know.`,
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
