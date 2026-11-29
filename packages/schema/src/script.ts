import { z } from "zod";
import { didYouMean } from "./issues";

/*
 * Scene script v1 (PLAN.md section 8). Units are meters, seconds and degrees, and Y is up.
 * This describes the whole language. The director decides which parts can be played so far.
 */

const id = z.string().regex(/^[A-Za-z0-9_-]+$/, "Use only letters, numbers, _ and -");
const seconds = z.number().min(0);
const distance = z.number().min(0);

/** Explains a bad discriminator, such as an unknown action, instead of "Invalid input". */
const unknownKind = (noun: string, key: string, options: () => readonly string[]) => ({
  error: (issue: { code?: string; input?: unknown }) => {
    if (issue.code !== "invalid_union") return undefined;
    const value = (issue.input as Record<string, unknown> | null)?.[key];
    if (value === undefined) return `Missing "${key}". Use one of: ${options().join(", ")}`;
    const hint = didYouMean(String(value), options());
    return `Unknown ${noun} "${String(value)}".${hint || ` Use one of: ${options().join(", ")}`}`;
  },
});

// --- Meta and world -----------------------------------------------------------------------

/** Visual styles. A script without one uses the plain default look. */
export const PACKS = ["voxel", "brick", "urban", "realism", "anime"] as const;
export type Pack = (typeof PACKS)[number];

// yuv420p video needs even dimensions.
const dimension = z.int().min(16).max(4096).multipleOf(2);

export const MetaSchema = z.strictObject({
  title: z.string().min(1),
  description: z.string().optional(),
  pack: z.enum(PACKS).optional(),
  fps: z.int().min(1).max(120).default(30),
  /** [width, height] in pixels. */
  resolution: z.tuple([dimension, dimension]).default([1920, 1080]),
  seed: z.int().default(0),
});

export const WorldSchema = z.strictObject({
  environment: z.string().default("stage"),
  ground: z.enum(["grass", "dirt", "sand", "snow", "stone", "road_asphalt", "water"]).optional(),
  terrain: z.string().optional(),
  sky: z.enum(["day_clear", "day_cloudy", "sunset", "night", "rain", "storm", "snow"]).optional(),
  weather: z.enum(["none", "rain", "snow", "fog", "leaves"]).optional(),
  time_of_day: z.string().optional(),
});

/** How loud each kind of sound is, from 0 (off) to 1. */
const volume = z.number().min(0).max(1).default(1);
export const AudioSchema = z.strictObject({
  /** Footsteps, claps and other sounds that people make, and the `sfx` action. */
  effects: volume,
  /** Background sound, such as wind or crickets. */
  ambience: volume,
});

// --- Placement ----------------------------------------------------------------------------

const relative = (type: "near" | "left_of" | "right_of" | "in_front_of" | "behind") =>
  z.strictObject({ type: z.literal(type), target: id, distance: distance.optional() });

const PLACEMENTS = [
  z.strictObject({ type: z.literal("center") }),
  z
    .strictObject({
      type: z.literal("at"),
      x: z.number().optional(),
      z: z.number().optional(),
      target: id.optional(),
      spot: z.string().optional(),
    })
    .refine(
      (p) => {
        const coordinates = p.x !== undefined && p.z !== undefined;
        const named = p.target !== undefined && p.spot !== undefined;
        const mixed = (p.x ?? p.z) !== undefined && (p.target ?? p.spot) !== undefined;
        return !mixed && (coordinates || named);
      },
      { error: 'Give either "x" and "z", or "target" and "spot"' },
    ),
  z.strictObject({ type: z.literal("at_spot"), spot: id }),
  relative("near"),
  relative("left_of"),
  relative("right_of"),
  relative("in_front_of"),
  relative("behind"),
  z.strictObject({ type: z.literal("on_top_of"), target: id }),
  z.strictObject({ type: z.literal("inside"), target: id }),
  z.strictObject({ type: z.literal("between"), a: id, b: id }),
  z.strictObject({
    type: z.literal("around"),
    target: id,
    radius: distance,
    count: z.int().min(1).optional(),
  }),
  z.strictObject({ type: z.literal("along"), target: id }),
  z.strictObject({
    type: z.literal("scatter"),
    area: z.string(),
    count: z.int().min(1),
    archetype: z.string().optional(),
  }),
] as const;

export const PLACEMENT_TYPES = [
  "center",
  "at",
  "at_spot",
  "near",
  "left_of",
  "right_of",
  "in_front_of",
  "behind",
  "on_top_of",
  "inside",
  "between",
  "around",
  "along",
  "scatter",
] as const;

export const PlacementSchema = z.discriminatedUnion(
  "type",
  PLACEMENTS,
  unknownKind("placement", "type", () => PLACEMENT_TYPES),
);

// --- Spots and entities -------------------------------------------------------------------

export const SpotSchema = z.strictObject({ id, relation: PlacementSchema });

/** Named colours, so scripts can say "teal" rather than a hex code. */
export const COLORS = {
  red: "#c8402f",
  orange: "#e8742c",
  yellow: "#f0a92b",
  green: "#4f9a4a",
  teal: "#2a9d8f",
  blue: "#3c78c8",
  navy: "#2f4470",
  purple: "#7a4fa3",
  pink: "#e07a9b",
  brown: "#3a2318",
  auburn: "#7d3420",
  blonde: "#d9ac55",
  black: "#1d1a1c",
  gray: "#82838a",
  white: "#f3eee4",
} as const;

const color = z.string().superRefine((value, ctx) => {
  if (Object.hasOwn(COLORS, value) || /^#[0-9a-fA-F]{6}$/.test(value)) return;
  const names = Object.keys(COLORS);
  const hint = didYouMean(value, names) || ` Use one of: ${names.join(", ")}`;
  ctx.addIssue(`Unknown color "${value}".${hint} (or a hex color like "#2a9d8f")`);
});

export const LookSchema = z.strictObject({
  hair: z.string().optional(),
  hair_color: color.optional(),
  /** 1 is lightest, 6 is darkest. */
  skin_tone: z.int().min(1).max(6).optional(),
  top_color: color.optional(),
  bottom_color: color.optional(),
  shoe_color: color.optional(),
});

export const EntitySchema = z.strictObject({
  id,
  archetype: z.string(),
  variant: z.string().optional(),
  body: z.enum(["adult_male", "adult_female", "teen", "kid", "elderly", "large_build"]).optional(),
  outfit: z.string().optional(),
  look: LookSchema.optional(),
  place: PlacementSchema,
  /** An entity or spot to face, or an angle: 0 faces the audience, 90 faces stage +X. */
  facing: z.union([id, z.number()], { error: "Use an id or an angle in degrees" }).optional(),
});

// --- Actions ------------------------------------------------------------------------------

/** Walking speeds by name, in meters per second. */
export const SPEEDS = { slow: 0.8, walk: 1.25, brisk: 1.6, run: 3, sprint: 5 } as const;

const speed = z.union(
  [z.enum(Object.keys(SPEEDS) as (keyof typeof SPEEDS)[]), z.number().positive()],
  { error: `Use ${Object.keys(SPEEDS).join(", ")}, or a speed in meters per second` },
);

const timing = {
  /** Seconds from the start of the shot. Left out, it follows the actor's previous action. */
  t: seconds.optional(),
  /** Runs alongside the actor's other actions instead of after them. */
  parallel: z.boolean().optional(),
};

const act = <K extends string, S extends z.ZodRawShape>(kind: K, shape: S) =>
  z.strictObject({ ...timing, do: z.literal(kind), actor: id, ...shape });

/** An action that does not need anyone to perform it. */
const event = <K extends string, S extends z.ZodRawShape>(kind: K, shape: S) =>
  z.strictObject({ ...timing, do: z.literal(kind), actor: id.optional(), ...shape });

const travel = {
  target: id,
  speed: speed.optional(),
  stop_distance: distance.optional(),
};
const hand = z.enum(["left", "right", "both"]).optional();
const gridPosition = z.tuple([z.int(), z.int(), z.int()]);

/** Sounds that a script can play at any time. */
export const SFX = [
  "applause",
  "drum_roll",
  "cymbal",
  "chime",
  "whoosh",
  "thud",
  "door_knock",
  "magic",
] as const;

const ACTIONS = [
  act("walk_to", travel),
  act("run_to", travel),
  act("follow", { target: id, distance: distance.optional() }),
  act("face", { target: id.optional(), angle: z.number().optional() }).refine(
    (a) => (a.target === undefined) !== (a.angle === undefined),
    { error: 'Give either "target" or "angle"' },
  ),
  act("look_at", { target: id }),
  act("play", {
    clip: z.string(),
    /** Repeats until the actor's next timed action, or the end of the shot. */
    loop: z.boolean().optional(),
    times: z.int().min(1).max(100).optional(),
  }).refine((a) => !(a.loop && a.times !== undefined), {
    error: 'Use "loop" or "times", not both',
  }),
  act("emote", { face: z.enum(["neutral", "happy", "sad", "angry", "surprised", "scared"]) }),
  act("say", { text: z.string().min(1), voice: z.string().optional() }),
  act("pick_up", { target: id, hand }),
  act("drop", { target: id.optional() }),
  act("place_on", { target: id }),
  act("give", { item: id, to: id }),
  act("throw", { item: id, at: id }),
  act("sit_on", { target: id }),
  act("stand_up", {}),
  act("lie_on", { target: id }),
  act("open", { target: id }),
  act("close", { target: id }),
  act("enter_vehicle", { vehicle: id, seat: z.string().optional() }),
  act("exit_vehicle", { vehicle: id.optional(), seat: z.string().optional() }),
  act("drive_to", { target: id, speed: speed.optional(), route: z.string().optional() }),
  act("interact", { target: id, clip: z.string().optional() }),
  act("fight", { target: id, style: z.string().optional() }),
  act("knock_down", {}),
  act("wait", { duration: seconds }),
  event("place_block", { pos: gridPosition, block: z.string() }),
  event("break_block", { pos: gridPosition }),
  event("spawn", { entity: id, effect: z.string().optional() }),
  event("despawn", { entity: id, effect: z.string().optional() }),
  event("sfx", { sound: z.enum(SFX), volume: z.number().min(0).max(1).optional() }),
  event("effect", {
    type: z.enum(["smoke", "sparkle", "explosion_cartoon", "rain", "speed_lines"]),
    target: id.optional(),
  }),
] as const;

export const ACTION_TYPES: readonly string[] = ACTIONS.map((a) => a.shape.do.value);

export const ActionSchema = z.discriminatedUnion(
  "do",
  ACTIONS,
  unknownKind("action", "do", () => ACTION_TYPES),
);

// --- Cameras and shots --------------------------------------------------------------------

const move = z
  .enum([
    "none",
    "slow_push_in",
    "pull_out",
    "pan_left",
    "pan_right",
    "tilt_up",
    "tilt_down",
    "orbit_slow",
    "shake",
  ])
  .default("none");
const point = z.tuple([z.number(), z.number(), z.number()]);

const camera = <K extends string, S extends z.ZodRawShape>(type: K, shape: S) =>
  z.strictObject({ type: z.literal(type), move, ...shape });

const CAMERAS = [
  camera("wide", { subject: id.optional() }),
  camera("establishing", { subject: id.optional() }),
  camera("top_down", { subject: id.optional() }),
  camera("medium", { subject: id }),
  camera("close_up", { subject: id }),
  camera("extreme_close_up", { subject: id }),
  camera("pov", { subject: id }),
  camera("orbit", { subject: id }),
  camera("low_angle", { subject: id }),
  camera("high_angle", { subject: id }),
  camera("tracking", { subject: id }),
  camera("follow", { subject: id, side: z.enum(["behind", "side", "front"]).optional() }),
  camera("over_shoulder", { subject: id, other: id }),
  camera("two_shot", { a: id, b: id }),
  camera("static_at", { position: point, look_at: z.union([id, point]) }),
] as const;

export const CAMERA_TYPES: readonly string[] = CAMERAS.map((c) => c.shape.type.value);

export const CameraSchema = z.discriminatedUnion(
  "type",
  CAMERAS,
  unknownKind("camera", "type", () => CAMERA_TYPES),
);

export const ShotSchema = z.strictObject({
  id,
  duration: z.number().min(0.1).max(120),
  camera: CameraSchema.default({ type: "wide", move: "none" }),
  /** How this shot begins. */
  transition: z.enum(["cut", "fade", "dissolve"]).default("cut"),
  actions: z.array(ActionSchema).default([]),
});

/** Sound is mixed in memory, and long videos take a long time to render. */
export const MAX_DURATION = 300;

export const ScriptSchema = z.strictObject({
  version: z.literal(1),
  meta: MetaSchema,
  world: WorldSchema.default({ environment: "stage" }),
  audio: AudioSchema.default({ effects: 1, ambience: 1 }),
  spots: z.array(SpotSchema).default([]),
  entities: z.array(EntitySchema).max(50).default([]),
  shots: z
    .array(ShotSchema)
    .min(1)
    .refine((shots) => shots.reduce((sum, shot) => sum + shot.duration, 0) <= MAX_DURATION, {
      error: `A video can be up to ${MAX_DURATION} seconds long in total`,
    }),
});

export type Script = z.infer<typeof ScriptSchema>;
export type Shot = z.infer<typeof ShotSchema>;
export type Action = z.infer<typeof ActionSchema>;
export type Entity = z.infer<typeof EntitySchema>;
export type Look = z.infer<typeof LookSchema>;
export type Placement = z.infer<typeof PlacementSchema>;
export type Camera = z.infer<typeof CameraSchema>;
