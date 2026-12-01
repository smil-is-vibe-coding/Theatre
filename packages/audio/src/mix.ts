import {
  FrameClock,
  laughterOf,
  positionAt,
  sampleTimeline,
  type ActorTrack,
  type Ground,
  type Timeline,
} from "@theatre/director";
import { playLaugh } from "./laugh";
import { soundEvents, type SoundName } from "./events";
import {
  SAMPLE_RATE,
  synthesize,
  synthesizeAmbience,
  synthesizeFire,
  synthesizeRain,
  synthesizeTraffic,
} from "./synth";

export interface Mix {
  sampleRate: number;
  left: Float32Array<ArrayBuffer>;
  right: Float32Array<ArrayBuffer>;
}

/** The samples for each recorded line, by the line's key. */
export type Voices = ReadonlyMap<string, Float32Array>;

/** How loud each sound is at full volume, next to the others. */
const LEVELS: Record<SoundName, number> = {
  footstep: 0.34,
  clap: 0.5,
  jump: 0.3,
  land: 0.55,
  swish: 0.1,
  whoosh: 0.35,
  applause: 0.55,
  drum_roll: 0.5,
  cymbal: 0.4,
  chime: 0.35,
  magic: 0.35,
  thud: 0.7,
  door_knock: 0.5,
  sip: 0.22,
  keyboard: 0.2,
  page_turn: 0.22,
  bounce: 0.5,
  boom: 0.95,
  door_creak: 0.2,
  engine: 0.2,
  car_horn: 0.3,
  block_place: 0.42,
  block_break: 0.45,
};
const AMBIENCE_LEVEL = 0.16;
/** Raises everything to a comfortable level. The limiter catches any peaks. */
const MASTER_LEVEL = 1.6;
/** Compressing to AAC can make peaks a little louder, so this leaves room for that. */
const CEILING = 0.89;
const AMBIENCE_LOOP = 12;
const TRAFFIC_LEVEL = 0.13;
const TRAFFIC_LOOP = 13;
const RAIN_LEVEL = 0.15;
const RAIN_LOOP = 7;
const FIRE_LEVEL = 0.2;
/** Not a multiple of the other loop, so that they don't repeat together. */
const FIRE_LOOP = 11;

const SPEECH_LEVEL = 1;
const LAUGH_LEVEL = 0.9;
/** Everything else drops to this while someone speaks, so that they're easy to hear. */
const DUCKED = 0.45;
/** How long the change takes, in seconds. */
const DUCK_TIME = 0.25;

/** Each sound has several versions, so repeated footsteps don't sound mechanical. */
const VARIATIONS = 6;

const cache = new Map<string, Float32Array>();
function cached(key: string, make: () => Float32Array): Float32Array {
  let sound = cache.get(key);
  if (!sound) {
    sound = make();
    cache.set(key, sound);
  }
  return sound;
}

/** Turns a name into a number (FNV-1a), to give each sound its own random seed. */
function hash(text: string): number {
  let value = 2166136261;
  for (let i = 0; i < text.length; i++) {
    value = Math.imul(value ^ text.charCodeAt(i), 16777619);
  }
  return value >>> 0;
}

function version(sound: SoundName, index: number, ground: Ground): Float32Array {
  const key = `${sound} ${ground} ${index}`;
  return cached(key, () => synthesize(sound, hash(key), ground));
}

/**
 * Makes the soundtrack for a video. It is exactly as long as the picture, and depends only on
 * the timeline, so the studio and the renderer always get the same one.
 */
export function mixTimeline(timeline: Timeline, voices: Voices = new Map()): Mix {
  const { frameCount, fps } = new FrameClock(timeline.fps, timeline.duration);
  const length = Math.round((frameCount / fps) * SAMPLE_RATE);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const { audio, world, seed } = timeline;

  if (audio.effects > 0) {
    const used = new Map<SoundName, number>();
    for (const { time, sound, volume, pan } of soundEvents(timeline)) {
      const count = used.get(sound) ?? 0;
      used.set(sound, count + 1);
      // Taking versions in turn means the same one never plays twice in a row.
      const index = (((count + seed) % VARIATIONS) + VARIATIONS) % VARIATIONS;
      const samples = version(sound, index, world.ground);

      // Equal-power panning keeps the loudness the same from side to side.
      const angle = ((pan + 1) * Math.PI) / 4;
      const gain = LEVELS[sound] * volume * audio.effects * Math.SQRT2;
      const gainLeft = gain * Math.cos(angle);
      const gainRight = gain * Math.sin(angle);
      const start = Math.round(time * SAMPLE_RATE);
      const end = Math.min(samples.length, length - start);
      for (let i = 0; i < end; i++) {
        left[start + i]! += samples[i]! * gainLeft;
        right[start + i]! += samples[i]! * gainRight;
      }
    }
    if (world.environment === "stage") {
      // Slightly different room sizes for each ear make the hall sound wide.
      addReverb(left, 1);
      addReverb(right, 1.06);
    }
  }

  if (world.environment === "outdoor" && audio.ambience > 0) {
    const { sky } = world;
    const loop = cached(`ambience ${sky}`, () => synthesizeAmbience(sky, AMBIENCE_LOOP, hash(sky)));
    const gain = AMBIENCE_LEVEL * audio.ambience;
    // Each ear starts at a different point, so the background surrounds the listener.
    const offset = Math.round(loop.length * 0.37);
    for (let i = 0; i < length; i++) {
      left[i]! += loop[i % loop.length]! * gain;
      right[i]! += loop[(i + offset) % loop.length]! * gain;
    }
  }

  const { traffic = "none" } = world.environment === "outdoor" ? world : {};
  if (traffic !== "none" && audio.ambience > 0) {
    const loop = cached("traffic", () => synthesizeTraffic(TRAFFIC_LOOP, hash("traffic")));
    const gain = TRAFFIC_LEVEL * audio.ambience * (traffic === "busy" ? 1 : 0.6);
    const offset = Math.round(loop.length * 0.43);
    for (let i = 0; i < length; i++) {
      left[i]! += loop[i % loop.length]! * gain;
      right[i]! += loop[(i + offset) % loop.length]! * gain;
    }
  }

  if (world.environment === "outdoor" && world.weather === "rain" && audio.ambience > 0) {
    const loop = cached("rain", () => synthesizeRain(RAIN_LOOP, hash("rain")));
    const gain = RAIN_LEVEL * audio.ambience;
    const offset = Math.round(loop.length * 0.41);
    for (let i = 0; i < length; i++) {
      left[i]! += loop[i % loop.length]! * gain;
      right[i]! += loop[(i + offset) % loop.length]! * gain;
    }
  }

  const fire = Math.max(0, ...timeline.props.map(({ life }) => life.flame?.size ?? 0));
  if (fire > 0.3 && audio.ambience > 0) {
    const loop = cached("fire", () => synthesizeFire(FIRE_LOOP, hash("fire")));
    const gain = FIRE_LEVEL * fire * audio.ambience;
    for (let i = 0; i < length; i++) {
      left[i]! += loop[i % loop.length]! * gain;
      right[i]! += loop[(i + 900) % loop.length]! * gain * 0.94;
    }
  }

  if (audio.speech > 0) {
    // Before speech, so that laughs get quieter while someone else talks.
    addLaughs(timeline, left, right);
    addSpeech(timeline, voices, left, right);
  }

  for (const channel of [left, right]) finish(channel);
  return { sampleRate: SAMPLE_RATE, left, right };
}

/** How far each side someone's voice comes from, given their place and the camera's. */
function voicePan(timeline: Timeline, actor: ActorTrack | undefined, time: number): number {
  const camera = sampleTimeline(timeline, time).camera.position[0];
  // Voices stay close to the middle, where they're easiest to understand.
  const offset = actor ? (positionAt(actor, time).x - camera) / 12 : 0;
  return ((Math.max(-0.3, Math.min(0.3, offset)) + 1) * Math.PI) / 4;
}

/**
 * Adds everyone's laughter. It's there with any voices, because it doesn't use them. It still
 * follows the speech volume, because it comes from someone's mouth.
 */
function addLaughs(timeline: Timeline, left: Float32Array, right: Float32Array): void {
  const gain = LAUGH_LEVEL * timeline.audio.speech * Math.SQRT2;
  for (const actor of timeline.actors) {
    for (const play of laughterOf(actor)) {
      const samples = playLaugh(play);
      const angle = voicePan(timeline, actor, play.start);
      const from = Math.round(play.start * SAMPLE_RATE);
      const count = Math.min(samples.length, left.length - from);
      for (let i = 0; i < count; i++) {
        left[from + i]! += samples[i]! * gain * Math.cos(angle);
        right[from + i]! += samples[i]! * gain * Math.sin(angle);
      }
    }
  }
}

/** Adds the lines that have been recorded, and turns down everything else under them. */
function addSpeech(
  timeline: Timeline,
  voices: Voices,
  left: Float32Array,
  right: Float32Array,
): void {
  const lines = timeline.speech.flatMap((line) => {
    const samples = voices.get(line.key);
    return samples ? [{ ...line, samples }] : [];
  });
  if (lines.length === 0) return;

  const duck = new Float32Array(left.length).fill(1);
  const ramp = DUCK_TIME * SAMPLE_RATE;
  for (const { start, end } of lines) {
    const first = start * SAMPLE_RATE;
    const last = end * SAMPLE_RATE;
    const to = Math.min(duck.length, Math.ceil(last + ramp));
    for (let i = Math.max(0, Math.floor(first - ramp)); i < to; i++) {
      const away = Math.max(0, first - i, i - last) / ramp;
      duck[i] = Math.min(duck[i]!, DUCKED + (1 - DUCKED) * Math.min(1, away));
    }
  }
  for (let i = 0; i < left.length; i++) {
    left[i]! *= duck[i]!;
    right[i]! *= duck[i]!;
  }

  for (const { start, end, samples, actor: id } of lines) {
    const actor = timeline.actors.find((track) => track.id === id);
    const angle = voicePan(timeline, actor, start);
    const gain = SPEECH_LEVEL * timeline.audio.speech * Math.SQRT2;
    const from = Math.round(start * SAMPLE_RATE);
    const count = Math.min(
      samples.length,
      left.length - from,
      Math.round((end - start) * SAMPLE_RATE),
    );
    for (let i = 0; i < count; i++) {
      // Fades out quickly if the shot cuts it off.
      const value = samples[i]! * gain * Math.min(1, (count - i) / 400);
      left[from + i]! += value * Math.cos(angle);
      right[from + i]! += value * Math.sin(angle);
    }
  }
}

/** Adds the sound of a small hall (a Schroeder reverb). */
function addReverb(channel: Float32Array, size: number): void {
  const wet = new Float32Array(channel.length);
  for (const [seconds, feedback] of [
    [0.0297, 0.76],
    [0.0371, 0.74],
    [0.0411, 0.72],
    [0.0437, 0.7],
  ] as const) {
    const delay = new Float32Array(Math.round(seconds * size * SAMPLE_RATE));
    let position = 0;
    let smooth = 0;
    for (let i = 0; i < channel.length; i++) {
      const delayed = delay[position]!;
      smooth += (delayed - smooth) * 0.45; // soft walls absorb high notes first
      delay[position] = channel[i]! + smooth * feedback;
      position = (position + 1) % delay.length;
      wet[i]! += delayed * 0.25;
    }
  }
  for (const seconds of [0.005, 0.0017]) {
    const delay = new Float32Array(Math.round(seconds * size * SAMPLE_RATE));
    let position = 0;
    for (let i = 0; i < wet.length; i++) {
      const delayed = delay[position]!;
      const value = wet[i]! + delayed * 0.7;
      delay[position] = value;
      wet[i] = delayed - value * 0.7;
      position = (position + 1) % delay.length;
    }
  }
  for (let i = 0; i < channel.length; i++) channel[i]! += wet[i]! * 0.3;
}

/** Rounds off peaks that are too loud, and fades the ends so they don't click. */
function finish(channel: Float32Array): void {
  const knee = 0.7;
  const fade = Math.min(Math.round(0.02 * SAMPLE_RATE), Math.floor(channel.length / 2));
  for (let i = 0; i < channel.length; i++) {
    const value = channel[i]! * MASTER_LEVEL;
    const size = Math.abs(value);
    const limited =
      size <= knee
        ? value
        : Math.sign(value) * (knee + (1 - knee) * Math.tanh((size - knee) / (1 - knee)));
    channel[i] = CEILING * limited * Math.min(1, i / fade, (channel.length - 1 - i) / fade);
  }
}

/** Encodes a mix as a 16-bit stereo WAV file. */
export function encodeWav({ sampleRate, left, right }: Mix): Uint8Array<ArrayBuffer> {
  const bytes = left.length * 4;
  const view = new DataView(new ArrayBuffer(44 + bytes));
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + bytes, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // uncompressed
  view.setUint16(22, 2, true); // channels
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, bytes, true);
  for (let i = 0; i < left.length; i++) {
    view.setInt16(44 + i * 4, Math.round(left[i]! * 32767), true);
    view.setInt16(46 + i * 4, Math.round(right[i]! * 32767), true);
  }
  return new Uint8Array(view.buffer);
}
