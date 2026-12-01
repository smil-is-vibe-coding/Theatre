import type { Ground, Sky } from "@theatre/director";
import type { SoundName } from "./events";

/*
 * Makes every sound from scratch, except for speech and laughs (`laugh.ts`). Randomness is always
 * seeded, so a sound comes out the same every time.
 */

export const SAMPLE_RATE = 48_000;

export type Random = () => number;

/** A seeded random number generator (mulberry32). Returns values from 0 up to 1. */
export function random(seed: number): Random {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const buffer = (seconds: number) => new Float32Array(Math.ceil(seconds * SAMPLE_RATE));

/** Adds to a sound, sample by sample. `wave` is given the time since `start`. */
function add(out: Float32Array, start: number, length: number, wave: (t: number) => number): void {
  const first = Math.round(start * SAMPLE_RATE);
  const count = Math.min(Math.round(length * SAMPLE_RATE), out.length - first);
  for (let i = 0; i < count; i++) out[first + i]! += wave(i / SAMPLE_RATE);
}

/** A falling note that dies away, like the body of a knock or a drum. */
function thump(
  out: Float32Array,
  start: number,
  level: number,
  from: number,
  to: number,
  decay: number,
): void {
  let phase = 0;
  add(out, start, decay * 7, (t) => {
    const pitch = to + (from - to) * Math.exp(-t / (decay * 0.5));
    phase += (2 * Math.PI * pitch) / SAMPLE_RATE;
    // The short ramp at the start avoids a click.
    return level * Math.sin(phase) * Math.exp(-t / decay) * Math.min(1, t * 1500);
  });
}

type Band = "low" | "band" | "high";

/** A state-variable filter. Its frequency can change on every sample. */
function filter(type: Band, q: number): (input: number, frequency: number) => number {
  let a = 0;
  let b = 0;
  return (input, frequency) => {
    const g = Math.tan((Math.PI * Math.min(frequency, SAMPLE_RATE * 0.45)) / SAMPLE_RATE);
    const k = 1 / q;
    const v1 = (a + g * (input - b)) / (1 + g * (g + k));
    const v2 = b + g * v1;
    a = 2 * v1 - a;
    b = 2 * v2 - b;
    if (type === "low") return v2;
    return type === "band" ? v1 * k : input - k * v1 - v2;
  };
}

interface Noise {
  start?: number;
  length: number;
  level: number;
  type?: Band;
  q?: number;
  frequency: number | ((t: number) => number);
  envelope: (t: number) => number;
}

function noise(
  out: Float32Array,
  rand: Random,
  { start = 0, length, level, type = "band", q = 1, frequency, envelope }: Noise,
): void {
  const apply = filter(type, q);
  add(out, start, length, (t) => {
    const pitch = typeof frequency === "number" ? frequency : frequency(t);
    return level * envelope(t) * apply(rand() * 2 - 1, pitch);
  });
}

const decay = (seconds: number) => (t: number) => Math.exp(-t / seconds) * Math.min(1, t * 3000);

/** A bell-like tone. `partials` are [frequency ratio, level] pairs. */
function tone(
  out: Float32Array,
  start: number,
  pitch: number,
  level: number,
  seconds: number,
  partials: [number, number][],
): void {
  for (const [ratio, amount] of partials) {
    const step = 2 * Math.PI * pitch * ratio;
    const fade = decay(seconds / ratio);
    add(out, start, (seconds / ratio) * 6, (t) => level * amount * Math.sin(step * t) * fade(t));
  }
}

// --- Footsteps --------------------------------------------------------------------------------

interface Surface {
  /** The weight of the foot: how loud, and how low. */
  thump: number;
  pitch: number;
  /** The texture of the ground. */
  texture: number;
  frequency: number;
  q: number;
  length: number;
  /** How broken-up the texture is, like crunching snow, from 0 to 1. */
  crunch: number;
  /** How much the ground itself rings. */
  ring: number;
}

const SURFACES: Record<Ground, Surface> = {
  wood: {
    thump: 0.8,
    pitch: 95,
    texture: 0.5,
    frequency: 950,
    q: 1.2,
    length: 0.016,
    crunch: 0,
    ring: 0.35,
  },
  stone: {
    thump: 0.4,
    pitch: 85,
    texture: 0.8,
    frequency: 2600,
    q: 0.9,
    length: 0.012,
    crunch: 0,
    ring: 0.08,
  },
  road_asphalt: {
    thump: 0.5,
    pitch: 80,
    texture: 0.7,
    frequency: 1700,
    q: 0.7,
    length: 0.02,
    crunch: 0.2,
    ring: 0,
  },
  water: {
    thump: 0.3,
    pitch: 70,
    texture: 0.9,
    frequency: 900,
    q: 0.6,
    length: 0.05,
    crunch: 0,
    ring: 0,
  },
  dirt: {
    thump: 0.6,
    pitch: 72,
    texture: 0.7,
    frequency: 700,
    q: 0.6,
    length: 0.05,
    crunch: 0.4,
    ring: 0,
  },
  grass: {
    thump: 0.3,
    pitch: 68,
    texture: 0.8,
    frequency: 2300,
    q: 0.5,
    length: 0.07,
    crunch: 0.5,
    ring: 0,
  },
  sand: {
    thump: 0.25,
    pitch: 62,
    texture: 0.8,
    frequency: 1300,
    q: 0.5,
    length: 0.1,
    crunch: 0.3,
    ring: 0,
  },
  snow: {
    thump: 0.25,
    pitch: 64,
    texture: 1,
    frequency: 3000,
    q: 0.8,
    length: 0.11,
    crunch: 0.95,
    ring: 0,
  },
};

/** One part of the foot touching the ground. */
function contact(
  out: Float32Array,
  rand: Random,
  ground: Ground,
  start: number,
  level: number,
  weight = 1,
): void {
  const s = SURFACES[ground];
  const vary = 0.9 + rand() * 0.2;
  const pitch = (s.pitch * vary) / weight;
  thump(out, start, level * s.thump * weight, pitch * 1.6, pitch, 0.035 * weight);
  if (s.ring > 0) thump(out, start, level * s.ring, 245 * vary, 230 * vary, 0.03);

  let grain = 1;
  let remaining = 0;
  noise(out, rand, {
    start,
    length: s.length * 7,
    level: level * s.texture * 2,
    frequency: s.frequency * vary,
    q: s.q,
    envelope: (t) => {
      // Every few milliseconds, the crunch gets randomly louder or softer.
      if (remaining-- <= 0) {
        grain = 1 - s.crunch * rand();
        remaining = Math.round(SAMPLE_RATE * (0.002 + rand() * 0.006));
      }
      return grain * grain * decay(s.length)(t);
    },
  });
}

function footstep(rand: Random, ground: Ground): Float32Array {
  const out = buffer(0.9);
  contact(out, rand, ground, 0, 1);
  // The toe follows the heel, more gently.
  contact(out, rand, ground, 0.07 + rand() * 0.025, 0.45);
  return out;
}

// --- Other sounds -----------------------------------------------------------------------------

function clapInto(out: Float32Array, rand: Random, start: number, level: number): void {
  const pitch = 1100 + rand() * 700;
  // Hands never meet all at once, so a clap is a few tiny bursts and then a short tail.
  for (const [delay, amount, length] of [
    [0, 0.7, 0.003],
    [0.007 + rand() * 0.003, 0.6, 0.003],
    [0.014 + rand() * 0.004, 1, 0.026],
  ] as const) {
    noise(out, rand, {
      start: start + delay,
      length: length * 7,
      level: level * amount,
      frequency: pitch,
      q: 1.3,
      envelope: decay(length),
    });
  }
}

function swish(rand: Random, length: number, low: number, high: number): Float32Array {
  const out = buffer(length);
  const base = low * (0.9 + rand() * 0.2);
  noise(out, rand, {
    length,
    level: 1,
    frequency: (t) => base + (high - base) * Math.sin((Math.PI * t) / length),
    q: 1.1,
    envelope: (t) => Math.sin((Math.PI * Math.min(t, length)) / length) ** 2,
  });
  return out;
}

const BELL: [number, number][] = [
  [1, 1],
  [2.76, 0.35],
  [5.4, 0.12],
];

const SOUNDS: Record<SoundName, (rand: Random, ground: Ground) => Float32Array> = {
  footstep,

  clap(rand) {
    const out = buffer(0.25);
    clapInto(out, rand, 0, 1);
    return out;
  },

  jump(rand, ground) {
    const out = buffer(0.9);
    contact(out, rand, ground, 0, 0.6);
    swish(rand, 0.32, 350, 1100).forEach((value, i) => (out[i]! += value * 0.8));
    return out;
  },

  land(rand, ground) {
    const out = buffer(1.2);
    // Both feet land at nearly the same time, with the whole body's weight.
    contact(out, rand, ground, 0, 1, 1.5);
    contact(out, rand, ground, 0.018 + rand() * 0.012, 0.8, 1.35);
    return out;
  },

  swish: (rand) => swish(rand, 0.3, 450, 1500),
  whoosh: (rand) => swish(rand, 0.75, 220, 2400),

  applause(rand) {
    const length = 4.5;
    const out = buffer(length + 0.3);
    for (let i = 0; i < 420; i++) {
      const t = rand() * length;
      const swell = Math.min(1, t / 0.6) * Math.min(1, (length - t) / 1.8);
      clapInto(out, rand, t, (0.15 + rand() * 0.5) * swell);
    }
    return out;
  },

  drum_roll(rand) {
    const out = buffer(3);
    for (let t = 0; t < 2.2; t += 0.042) {
      const level = 0.2 + 0.5 * (t / 2.2) ** 1.5;
      const start = t + rand() * 0.004;
      noise(out, rand, {
        start,
        length: 0.12,
        level: level * 1.2,
        frequency: 2400,
        q: 0.6,
        envelope: decay(0.03),
      });
      thump(out, start, level * 0.5, 230, 180, 0.03);
    }
    thump(out, 2.25, 1, 190, 120, 0.09);
    noise(out, rand, {
      start: 2.25,
      length: 0.5,
      level: 1.6,
      frequency: 2000,
      q: 0.5,
      envelope: decay(0.09),
    });
    return out;
  },

  cymbal(rand) {
    const out = buffer(2.8);
    noise(out, rand, {
      length: 2.8,
      level: 0.6,
      type: "high",
      frequency: 5200,
      envelope: decay(0.55),
    });
    // Unrelated pitches give the metallic sound.
    for (const pitch of [3170, 4210, 5390, 6830, 8120]) {
      tone(out, 0, pitch * (0.99 + rand() * 0.02), 0.07, 0.6, [[1, 1]]);
    }
    return out;
  },

  chime() {
    const out = buffer(2.8);
    [1046.5, 1318.5, 1568].forEach((pitch, i) => tone(out, i * 0.13, pitch, 0.4, 0.5, BELL));
    return out;
  },

  magic(rand) {
    const out = buffer(2.8);
    [784, 988, 1175, 1568, 1976, 2349].forEach((pitch, i) =>
      tone(out, i * 0.075, pitch, 0.3, 0.4, BELL),
    );
    noise(out, rand, {
      length: 1.2,
      level: 0.12,
      type: "high",
      frequency: 7000,
      envelope: (t) => Math.sin((Math.PI * Math.min(t, 1.2)) / 1.2) ** 2,
    });
    return out;
  },

  bounce(rand) {
    const out = buffer(0.35);
    const pitch = 150 + rand() * 30;
    thump(out, 0, 1, pitch * 1.7, pitch, 0.045);
    noise(out, rand, {
      length: 0.04,
      level: 0.3,
      frequency: 900 + rand() * 300,
      q: 0.9,
      envelope: decay(0.008),
    });
    return out;
  },

  boom(rand) {
    const out = buffer(1.9);
    thump(out, 0, 1, 130, 34, 0.32);
    noise(out, rand, {
      length: 1.8,
      level: 0.8,
      type: "low",
      q: 0.6,
      frequency: (t) => 180 + 2600 * Math.exp(-t * 7),
      envelope: (t) => Math.min(1, t / 0.004) * Math.exp(-t * 3.4) * (1 - t / 1.8),
    });
    return out;
  },

  door_creak(rand) {
    const out = buffer(0.95);
    // Lots of tiny clicks, which speed up and slow down as the hinge turns.
    for (let t = 0.04; t < 0.8; t += 0.006 + 0.011 * Math.abs(Math.sin(t * 5)) + rand() * 0.002) {
      noise(out, rand, {
        start: t,
        length: 0.012,
        level: 0.6 * Math.sin((Math.PI * t) / 0.84),
        frequency: 700 + 500 * Math.sin(t * 4),
        q: 6,
        envelope: decay(0.004),
      });
    }
    thump(out, 0.8, 0.5, 170, 110, 0.02);
    return out;
  },

  engine(rand) {
    const out = buffer(1.5);
    const pitch = 52 + rand() * 3;
    let phase = 0;
    add(out, 0, 1.5, (t) => {
      phase += (2 * Math.PI * pitch) / SAMPLE_RATE;
      // Each one fades into the next, so that a drive sounds like one long hum.
      const fade = Math.min(1, t / 0.4, (1.5 - t) / 0.6);
      const buzz = 0.5 * Math.sin(2 * phase + 0.6) + 0.28 * Math.sin(3 * phase);
      const rumble = Math.sin(phase) + buzz + 0.16 * Math.sin(5 * phase + 1);
      return 0.5 * fade * rumble * (1 + 0.12 * Math.sin(2 * Math.PI * 13 * t));
    });
    return out;
  },

  car_horn() {
    const out = buffer(0.75);
    const phases = [0, 0, 0, 0];
    add(out, 0, 0.6, (t) => {
      const fade = Math.min(1, t / 0.015, (0.6 - t) / 0.06);
      const tone = [392, 494, 784, 988].reduce((sum, pitch, i) => {
        phases[i]! += (2 * Math.PI * pitch) / SAMPLE_RATE;
        return sum + Math.sin(phases[i]!) * (i < 2 ? 0.34 : 0.14);
      }, 0);
      return fade * tone;
    });
    return out;
  },

  block_place(rand) {
    const out = buffer(0.2);
    const pitch = 190 + rand() * 60;
    thump(out, 0, 0.9, pitch, pitch * 0.7, 0.022);
    noise(out, rand, {
      length: 0.05,
      level: 0.45,
      frequency: 750 + rand() * 450,
      q: 1.4,
      envelope: decay(0.012),
    });
    return out;
  },

  block_break(rand) {
    const out = buffer(0.5);
    thump(out, 0, 0.8, 150, 85, 0.04);
    // A handful of small pieces that fall just after it breaks.
    for (let i = 0; i < 9; i++) {
      noise(out, rand, {
        start: i * 0.028 + rand() * 0.02,
        length: 0.06,
        level: 0.6 * (1 - i / 11),
        frequency: 500 + rand() * 1500,
        q: 1.8,
        envelope: decay(0.012),
      });
    }
    return out;
  },

  sip(rand) {
    const out = buffer(0.7);
    noise(out, rand, {
      length: 0.42,
      level: 1,
      frequency: (t) => 1500 + 2600 * t + 250 * Math.sin(t * 160),
      q: 2.4,
      envelope: (t) => Math.sin((Math.PI * Math.min(t, 0.42)) / 0.42) ** 1.5,
    });
    thump(out, 0.5, 0.5, 260, 150, 0.018);
    return out;
  },

  keyboard(rand) {
    const out = buffer(1.35);
    for (let t = 0; t < 1.1; t += 0.07 + rand() * 0.1) {
      const level = 0.45 + rand() * 0.5;
      noise(out, rand, {
        start: t,
        length: 0.03,
        level,
        frequency: 2300 + rand() * 1800,
        q: 1.2,
        envelope: decay(0.003),
      });
      thump(out, t, level * 0.35, 420, 300, 0.006);
    }
    return out;
  },

  page_turn(rand) {
    const out = buffer(0.5);
    noise(out, rand, {
      length: 0.4,
      level: 1,
      type: "high",
      frequency: (t) => 2600 + 1800 * Math.sin(t * 9),
      envelope: (t) =>
        Math.sin((Math.PI * Math.min(t, 0.4)) / 0.4) * (0.6 + 0.4 * Math.sin(t * 70)),
    });
    return out;
  },

  thud(rand) {
    const out = buffer(1.2);
    thump(out, 0, 1, 120, 48, 0.12);
    noise(out, rand, {
      length: 0.3,
      level: 0.8,
      type: "low",
      frequency: 420,
      envelope: decay(0.04),
    });
    return out;
  },

  door_knock(rand) {
    const out = buffer(1.2);
    for (const start of [0, 0.2, 0.4]) {
      const at = start + rand() * 0.012;
      thump(out, at, 0.8, 330, 210, 0.035);
      noise(out, rand, {
        start: at,
        length: 0.08,
        level: 0.8,
        frequency: 1300,
        q: 1.5,
        envelope: decay(0.009),
      });
    }
    return out;
  },
};

/** Makes one sound, with its loudest point at 1. */
export function synthesize(sound: SoundName, seed: number, ground: Ground): Float32Array {
  const out = SOUNDS[sound](random(seed), ground);
  let peak = 0;
  for (const value of out) peak = Math.max(peak, Math.abs(value));
  return peak > 0 ? out.map((value) => value / peak) : out;
}

// --- Ambience ---------------------------------------------------------------------------------

/** The distant hum of a city street, with cars that slowly come and go. */
export function synthesizeTraffic(seconds: number, seed: number): Float32Array {
  const rand = random(seed);
  const long = buffer(seconds + LOOP_OVERLAP);
  noise(long, rand, {
    length: seconds + LOOP_OVERLAP,
    level: 0.5,
    type: "low",
    q: 0.5,
    frequency: (t) => 150 + 40 * Math.sin(t * 0.7),
    envelope: (t) => 0.75 + 0.25 * Math.sin(t * 0.9),
  });
  for (let t = 0.3; t < seconds - 3; t += 2 + rand() * 1.6) {
    const pitch = 380 + rand() * 260;
    const length = 2.6 + rand() * 0.6;
    noise(long, rand, {
      start: t,
      length,
      level: 0.35 + rand() * 0.3,
      q: 0.8,
      // It sounds a little lower once it has gone past.
      frequency: (u) => pitch * (1.15 - 0.3 * Math.min(1, u / length)),
      envelope: (u) => Math.sin((Math.PI * Math.min(u, length)) / length) ** 2,
    });
  }
  return loopSeamlessly(long, seconds);
}

/** Steady rain, made of a soft hiss and lots of separate drops. */
export function synthesizeRain(seconds: number, seed: number): Float32Array {
  const rand = random(seed);
  const long = buffer(seconds + LOOP_OVERLAP);
  noise(long, rand, {
    length: seconds + LOOP_OVERLAP,
    level: 0.75,
    type: "high",
    q: 0.5,
    frequency: (t) => 1500 + 250 * Math.sin(t * 0.8),
    envelope: (t) => 0.85 + 0.15 * Math.sin(t * 1.3),
  });
  for (let t = 0; t < seconds + LOOP_OVERLAP - 0.05; t += 0.008 + rand() * 0.03) {
    noise(long, rand, {
      start: t,
      length: 0.02,
      level: 0.15 + rand() * 0.4,
      frequency: 1800 + rand() * 3200,
      q: 2.5,
      envelope: decay(0.004),
    });
  }
  return loopSeamlessly(long, seconds);
}

/** A crackling fire: a low, uneven rumble with random pops. It repeats without a gap. */
export function synthesizeFire(seconds: number, seed: number): Float32Array {
  const rand = random(seed);
  const long = buffer(seconds + LOOP_OVERLAP);
  noise(long, rand, {
    length: seconds + LOOP_OVERLAP,
    level: 0.34,
    type: "low",
    q: 0.6,
    frequency: (t) => 190 + 60 * Math.sin(t * 5.1) + 40 * Math.sin(t * 11.3),
    envelope: (t) => 0.75 + 0.15 * Math.sin(t * 3.7) + 0.1 * Math.sin(t * 8.9),
  });
  // Pops come in small bursts. Most are tiny, and a few are loud.
  for (let t = 0.1; t < seconds; t += 0.05 + rand() ** 2 * 0.5) {
    const loud = 0.12 + rand() ** 5 * 0.9;
    const pops = 1 + Math.floor(rand() * 3);
    for (let i = 0; i < pops; i++) {
      const length = 0.0015 + rand() * 0.005;
      noise(long, rand, {
        start: t + i * (0.008 + rand() * 0.03),
        length: length * 7,
        level: loud * (1 - i * 0.25),
        frequency: 1400 + rand() * 3600,
        q: 1.6,
        envelope: decay(length),
      });
    }
  }
  return loopSeamlessly(long, seconds);
}

/** Background sound for a sky, made to repeat without a gap. */
export function synthesizeAmbience(sky: Sky, seconds: number, seed: number): Float32Array {
  const rand = random(seed);
  const long = buffer(seconds + LOOP_OVERLAP);

  const windy = { day_clear: 0.45, day_cloudy: 1, sunrise: 0.3, sunset: 0.4, night: 0.3 }[sky];
  noise(long, rand, {
    length: seconds + LOOP_OVERLAP,
    level: windy,
    q: 0.5,
    type: "low",
    frequency: (t) => 320 + 140 * Math.sin(t * 0.9) + 70 * Math.sin(t * 2.3),
    envelope: (t) => 0.7 + 0.3 * Math.sin(t * 0.7 + 1),
  });

  if (sky === "day_clear" || sky === "sunrise" || sky === "sunset") {
    // Birds chirp in short runs, with rests in between.
    for (let t = 0.8; t < seconds - 1; t += 1.6 + rand() * 2.6) {
      const pitch = 2600 + rand() * 1500;
      const level = 0.05 + rand() * 0.07;
      const notes = 2 + Math.floor(rand() * 3);
      for (let i = 0; i < notes; i++) {
        let phase = 0;
        add(long, t + i * 0.13, 0.09, (u) => {
          const bend = Math.sin((Math.PI * u) / 0.09);
          phase += (2 * Math.PI * (pitch + 700 * bend)) / SAMPLE_RATE;
          return level * Math.sin(phase) * bend;
        });
      }
    }
  }
  if (sky === "night" || sky === "sunset") {
    const level = sky === "night" ? 0.07 : 0.035;
    for (const [pitch, rate, offset] of [
      [4300, 0.62, 0],
      [4750, 0.81, 0.3],
    ] as const) {
      for (let t = offset; t < seconds - 0.4; t += rate) {
        // Each chirp is a few quick pulses.
        add(long, t, 0.18, (u) => {
          const pulse = Math.max(0, Math.sin(2 * Math.PI * 17 * u));
          return level * pulse * Math.sin(2 * Math.PI * pitch * u);
        });
      }
    }
  }

  return loopSeamlessly(long, seconds);
}

/** How much extra sound loops need, in seconds, to hide where they repeat. */
const LOOP_OVERLAP = 1;

/** Fades the extra sound at the end into the start, so that the loop has no seam. */
function loopSeamlessly(long: Float32Array, seconds: number): Float32Array {
  const out = long.slice(0, Math.round(seconds * SAMPLE_RATE));
  const fade = Math.round(LOOP_OVERLAP * SAMPLE_RATE);
  for (let i = 0; i < fade; i++) {
    const angle = ((i / fade) * Math.PI) / 2;
    out[i] = out[i]! * Math.sin(angle) + (long[out.length + i] ?? 0) * Math.cos(angle);
  }
  return out;
}
