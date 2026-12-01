import { HUMANOID_CLIPS, LAUGHERS, type LaughRecording } from "@theatre/assets";
import type { BodyType } from "@theatre/rig";
import type { VoiceName } from "@theatre/schema";
import { smoothstep } from "./easing";
import { hashText } from "./random";
import { LEVELS_PER_SECOND } from "./speech";
import type { ActorTrack, ClipSegment } from "./timeline";

/*
 * Who each person laughs like, and when. Laughs are recordings of real people. The sound and the
 * face both use this plan, so they always match. `packages/audio` plays the recordings.
 */

/** Whose laugh someone has. */
export interface LaughVoice {
  /** The id of the real person in the recordings. */
  person: string;
  /** How fast to play them, which also changes the pitch. 1 is the same as the recording. */
  rate: number;
  seed: number;
}

/** A recording that's played. Times are from the start of the video. */
export interface LaughPlay {
  recording: string;
  start: number;
  /** When it finishes, or is cut off. */
  end: number;
  rate: number;
}

type Age = NonNullable<BodyType["age"]>;

/**
 * The most that a recording's speed can change. Any more, and it stops sounding like a real person,
 * so nobody's laugh is ever made by changing a very different voice.
 */
const MOST_CHANGE = 0.07;

/** Who to try if nobody has been recorded at that age. */
const NEAREST: Record<Age, readonly Age[]> = {
  small_kid: ["small_kid", "kid"],
  kid: ["kid", "small_kid"],
  teen: ["teen", "adult"],
  adult: ["adult"],
  elderly: ["elderly", "adult"],
};

/**
 * Chooses someone's laugh. Their gender comes from their voice if it isn't given. `used` is
 * everyone's so far, so that people in the same scene sound different if possible.
 */
export function laughVoiceOf(
  id: string,
  type: BodyType,
  voice: VoiceName,
  used: readonly LaughVoice[] = [],
): LaughVoice {
  const { age = "adult", build, height } = type;
  const gender = type.gender ?? (voice.startsWith("female") ? "female" : "male");
  const seed = hashText(`laugh ${id}`);
  const same = LAUGHERS.filter((person) => person.gender === gender);
  const found = NEAREST[age]
    .map((nearest) => same.filter((person) => person.age === nearest))
    .find((people) => people.length > 0)!;

  const big = build === "heavy" || build === "muscular";
  const deep = big || voice === "male_deep" || voice === "male_gravelly";
  const suited = found.filter((person) => (person.deep ?? false) === deep);
  const people = suited.length > 0 ? suited : found;
  const count = (person: string) => used.filter((other) => other.person === person).length;
  const fewest = Math.min(...people.map((person) => count(person.id)));
  const choices = people.filter((person) => count(person.id) === fewest);
  const chosen = choices[seed % choices.length]!;

  // Bigger and older people sound slightly deeper, and everyone is slightly different.
  const tall = height === "tall" ? 1 : height === "short" ? -1 : 0;
  const older = age === "elderly" && chosen.age !== "elderly" ? 1 : 0;
  const vary = (((seed >>> 8) % 100) / 100 - 0.5) * 0.03;
  const change = vary - 0.015 * tall - 0.02 * (big ? 1 : 0) - 0.05 * older;
  return {
    person: chosen.id,
    rate: 1 + Math.min(MOST_CHANGE, Math.max(-MOST_CHANGE, change)),
    seed,
  };
}

/** When the sound starts, after someone has begun to lean back. */
const DELAY = 0.18;
/** Anything shorter than this, such as one that's cut off, isn't worth hearing. */
const SHORTEST = 0.35;
/** How long before and after their own lines people stop laughing. */
const PAUSE = 0.05;

type Laughing = Pick<ActorTrack, "laugh" | "clips" | "gestures" | "lines">;

const isLaugh = ({ clip }: ClipSegment) => clip === "laugh";

/** Everything that's recorded, by its id. */
const RECORDINGS = new Map<string, LaughRecording>(
  LAUGHERS.flatMap(({ laughs }) => laughs.map((laugh) => [laugh.id, laugh] as const)),
);

/** What's heard while the clip plays once. Long laughs play it several times. */
function playOf(
  { laugh, lines }: Laughing,
  segment: ClipSegment,
  index: number,
): LaughPlay | undefined {
  const person = laugh && LAUGHERS.find(({ id }) => id === laugh.person);
  if (!laugh || !person) return undefined;
  const { laughs } = person;
  // Takes turns, so the same recording isn't played twice in a row if there are others.
  const first = hashText(`${laugh.seed} ${segment.start.toFixed(2)}`);
  const recording = laughs[(first + index) % laughs.length]!;
  const start = segment.start + index * HUMANOID_CLIPS.laugh!.duration + DELAY;
  let end = Math.min(segment.end, start + recording.duration / laugh.rate);
  for (const line of lines) {
    // They only have one mouth.
    if (line.end + PAUSE <= start || line.start - PAUSE >= end) continue;
    end = line.start - PAUSE;
  }
  if (end - start < SHORTEST) return undefined;
  return { recording: recording.id, start, end, rate: laugh.rate };
}

/** All of someone's laughs, in time order. */
export function laughterOf(track: Laughing): LaughPlay[] {
  const { duration } = HUMANOID_CLIPS.laugh!;
  return [...track.clips, ...track.gestures]
    .filter(isLaugh)
    .flatMap((segment) => {
      const times = Math.ceil((segment.end - segment.start) / duration - 1e-6);
      return Array.from({ length: times }, (_, i) => playOf(track, segment, i) ?? []).flat();
    })
    .sort((a, b) => a.start - b.start);
}

/** What laughing does to someone's face. Both amounts are from 0 to 1. */
export interface LaughFace {
  /** How open it makes their mouth. */
  open: number;
  /** How much the rest of their face is laughing, which is steadier. */
  amount: number;
}

/** How someone's laughter changes their face at a moment. */
export function laughFaceAt(track: Laughing, t: number): LaughFace {
  const face: LaughFace = { open: 0, amount: 0 };
  if (!track.laugh) return face;
  const { duration } = HUMANOID_CLIPS.laugh!;
  for (const segment of [...track.clips, ...track.gestures]) {
    if (!isLaugh(segment) || t < segment.start || t >= segment.end) continue;
    const play = playOf(track, segment, Math.floor((t - segment.start) / duration));
    if (!play) continue;
    const { start, end, rate } = play;
    const amount = smoothstep(start - 0.15, start + 0.05, t) * (1 - smoothstep(end, end + 0.15, t));
    face.amount = Math.max(face.amount, amount);
    if (t < start || t > end) continue;
    const levels = RECORDINGS.get(play.recording)!.levels;
    const at = (t - start) * rate * LEVELS_PER_SECOND;
    const i = Math.floor(at);
    const [a, b] = [levels[i] ?? 0, levels[i + 1] ?? 0];
    face.open = Math.max(face.open, Math.sqrt(a + (b - a) * (at - i)) * amount);
  }
  return face;
}
