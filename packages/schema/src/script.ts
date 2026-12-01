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
  /** What can be seen far away, outdoors. */
  backdrop: z.enum(["none", "hills", "mountains", "forest", "city", "sea"]).optional(),
  /** Makes the whole landscape out of blocks, outdoors. */
  biome: z.enum(["none", "plains", "forest", "desert", "snow", "ocean", "cave"]).optional(),
  /** A road across the set, outdoors. Crossroads have a second one. */
  street: z.enum(["none", "straight", "crossroads"]).optional(),
  /** Cars that drive past in the background, if there's a street. */
  traffic: z.enum(["none", "light", "busy"]).optional(),
  /** People who walk past in the background, if there's a street. */
  crowd: z.enum(["none", "light", "busy"]).optional(),
  /** Which room it is, indoors. */
  room: z
    .enum(["cafe", "classroom", "office", "living_room", "bedroom", "kitchen", "library"])
    .optional(),
  terrain: z.string().optional(),
  sky: z
    .enum(["day_clear", "day_cloudy", "sunrise", "sunset", "night", "rain", "storm", "snow"])
    .optional(),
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
  speech: volume,
  /** How fast everyone talks, where 1 is normal. */
  pace: z.number().min(0.8).max(1.25).default(1),
});

/** Voices that can read lines. Each voice provider matches these to its own voices. */
export const VOICES = {
  female_warm: "Warm",
  female_bright: "Bright and youthful",
  female_breezy: "Light and relaxed",
  female_gentle: "Soft and gentle",
  male_upbeat: "Upbeat",
  male_deep: "Deep, good for narration",
  male_friendly: "Friendly",
  male_gravelly: "Gravelly",
} as const;
export type VoiceName = keyof typeof VOICES;
export const VOICE_NAMES = Object.keys(VOICES) as [VoiceName, ...VoiceName[]];
const voice = z.enum(VOICE_NAMES);

export const SUBTITLE_STYLES = ["reel", "box", "classic", "none"] as const;
export const SUBTITLE_POSITIONS = ["bottom", "middle", "top"] as const;
export const SUBTITLE_SIZES = ["small", "medium", "large"] as const;
export const SubtitlesSchema = z.strictObject({
  /**
   * `reel` shows a few bold words at a time and colors the one being said. `box` puts a
   * colored box behind that word instead. `classic` shows plain lines.
   */
  style: z.enum(SUBTITLE_STYLES).default("reel"),
  position: z.enum(SUBTITLE_POSITIONS).default("bottom"),
  size: z.enum(SUBTITLE_SIZES).default("medium"),
  color: z.lazy(() => color).default("white"),
  /** The color that marks the word being said. */
  highlight: z.lazy(() => color).default("yellow"),
  uppercase: z.boolean().default(false),
});
export type Subtitles = z.infer<typeof SubtitlesSchema>;

// --- Placement ----------------------------------------------------------------------------

const relative = (type: "near" | "left_of" | "right_of" | "in_front_of" | "behind") =>
  z.strictObject({ type: z.literal(type), target: id, distance: distance.optional() });

/** Where `scatter` can put things. None of these areas block the view. */
export const SCATTER_AREAS = ["background", "left", "right", "all"] as const;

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
  /** A character is already sitting here when the video starts. */
  z.strictObject({ type: z.literal("seated_on"), target: id }),
  /** A character is already in a vehicle. Without a seat, the driver's seat fills up first. */
  z.strictObject({ type: z.literal("in_vehicle"), target: id, seat: z.string().optional() }),
  /** A character has this from the start. */
  z.strictObject({ type: z.literal("held_by"), target: id }),
  /** A vehicle in a lane of the street, facing the way that traffic goes. */
  z.strictObject({
    type: z.literal("on_street"),
    x: z.number(),
    lane: z.enum(["near", "far"]).default("near"),
  }),
  /** A road piece that joins another one. `side` is as the audience sees it. */
  z.strictObject({
    type: z.literal("connected_to"),
    target: id,
    side: z.enum(["left", "right", "front", "back"]).optional(),
  }),
  z.strictObject({ type: z.literal("between"), a: id, b: id }),
  z.strictObject({
    type: z.literal("around"),
    target: id,
    radius: distance,
    count: z.int().min(1).max(20).optional(),
  }),
  z.strictObject({ type: z.literal("along"), target: id, distance: distance.optional() }),
  z.strictObject({
    type: z.literal("scatter"),
    area: z.enum(SCATTER_AREAS),
    count: z.int().min(1).max(40),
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
  "seated_on",
  "in_vehicle",
  "on_street",
  "connected_to",
  "held_by",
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

export const HAIRSTYLES = [
  "short",
  "buzz",
  "spiky",
  "curly",
  "bob",
  "long",
  "ponytail",
  "pigtails",
  "bun",
  "bald",
] as const;
export const OUTFITS = ["casual", "tshirt", "shorts", "sporty", "dress", "suit"] as const;

/** Anything left out is average. */
export const BodySchema = z.strictObject({
  age: z.enum(["small_kid", "kid", "teen", "adult", "elderly"]).optional(),
  gender: z.enum(["male", "female"]).optional(),
  build: z.enum(["thin", "average", "heavy", "muscular"]).optional(),
  height: z.enum(["short", "average", "tall"]).optional(),
});

export const LookSchema = z.strictObject({
  hair: z.enum(HAIRSTYLES).optional(),
  beard: z.boolean().optional(),
  glasses: z.boolean().optional(),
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
  body: BodySchema.optional(),
  outfit: z.enum(OUTFITS).optional(),
  look: LookSchema.optional(),
  /** How a character sounds. */
  voice: voice.optional(),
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

// --- Body parts ---------------------------------------------------------------------------

/** An angle in degrees, within what a person can comfortably do. */
const angle = (min: number, max: number) => z.number().min(min).max(max).optional();
/** How long a movement takes. */
const moveTime = z.number().min(0.1).max(20).optional();

const armPose = z.strictObject({
  /** Swings the arm forward. 90 points straight ahead, and 180 straight up. */
  forward: angle(-50, 180),
  /** Lifts the arm out to the side. 90 is level with the shoulder. */
  out: angle(-30, 170),
  /** Bends the elbow. */
  bend: angle(0, 145),
  /** Turns the whole arm, which changes where the forearm goes when the elbow is bent. */
  twist: angle(-90, 90),
});
const handPose = z.strictObject({ bend: angle(-70, 70), turn: angle(-90, 90) });
/** How far each finger is curled, from 0 (straight) to 1 (folded). Others stay relaxed. */
const fingersPose = z.strictObject({
  thumb: angle(0, 1),
  index: angle(0, 1),
  middle: angle(0, 1),
  ring: angle(0, 1),
  pinky: angle(0, 1),
  /** From 0 (together) to 1 (wide apart). */
  spread: angle(0, 1),
});
const legPose = z.strictObject({
  forward: angle(-40, 100),
  out: angle(-10, 60),
  bend: angle(0, 130),
});

/** Every part that can be posed. "Right" is always the character's own right. */
const PART_SHAPES = {
  /** `turn` is to the right, `nod` is down, and `tilt` is toward the right shoulder. */
  head: z.strictObject({ turn: angle(-75, 75), nod: angle(-40, 45), tilt: angle(-35, 35) }),
  /** `lean` is forward, and both `side` and `turn` are to the right. */
  torso: z.strictObject({ lean: angle(-25, 80), side: angle(-35, 35), turn: angle(-50, 50) }),
  /** In meters. `crouch` lowers the hips, and `sway` moves them to the right. */
  body: z.strictObject({ crouch: angle(0, 0.4), sway: angle(-0.15, 0.15) }),
  left_arm: armPose,
  right_arm: armPose,
  left_hand: handPose,
  right_hand: handPose,
  left_fingers: fingersPose,
  right_fingers: fingersPose,
  left_leg: legPose,
  right_leg: legPose,
};
export const PART_NAMES = Object.keys(PART_SHAPES) as [
  keyof typeof PART_SHAPES,
  ...(keyof typeof PART_SHAPES)[],
];
const partPoses = Object.fromEntries(
  Object.entries(PART_SHAPES).map(([name, shape]) => [name, shape.optional()]),
) as { [P in keyof typeof PART_SHAPES]: z.ZodOptional<(typeof PART_SHAPES)[P]> };

/** Places on a character that others can touch. */
export const TOUCH_POINTS = [
  "head",
  "left_cheek",
  "right_cheek",
  "left_shoulder",
  "right_shoulder",
  "left_hand",
  "right_hand",
  "left_back",
  "right_back",
] as const;

export const FACES = [
  "neutral",
  "happy",
  "loving",
  "shy",
  "sad",
  "angry",
  "surprised",
  "scared",
  "worried",
  "smirk",
  "thoughtful",
] as const;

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
  "sip",
  "keyboard",
  "page_turn",
  "magic",
  "bounce",
  "boom",
  "door_creak",
  "engine",
  "car_horn",
  "block_place",
  "block_break",
] as const;

/** Signs that someone can make with one hand. The numbers hold up that many fingers. */
export const HAND_SIGNS = [
  "one",
  "two",
  "three",
  "four",
  "five",
  "fist",
  "thumbs_up",
  "ok",
] as const;

const ACTIONS = [
  act("walk_to", travel),
  act("run_to", travel),
  act("follow", { target: id, distance: distance.optional(), duration: moveTime }),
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
  /** Counts on their fingers, with one more finger for each number. */
  act("count", {
    to: z.int().min(1).max(10),
    from: z.int().min(1).max(10).optional(),
    /** Past 5, they use both hands. */
    hand: z.enum(["left", "right"]).optional(),
    /** Says each number. Set this to false to count in silence. */
    aloud: z.boolean().optional(),
    /** What to say instead of English numbers, with one word for each number. */
    text: z.string().trim().min(1).max(120).optional(),
    style: z.string().trim().max(100).optional(),
  }).refine((a) => (a.from ?? 1) <= a.to, { error: '"from" can\'t be more than "to"' }),
  act("hand_sign", {
    sign: z.enum(HAND_SIGNS),
    hand: z.enum(["left", "right"]).optional(),
    /** How long they hold it up. */
    duration: moveTime,
  }),
  act("emote", { face: z.enum(FACES) }),
  event("say", {
    text: z.string().trim().min(1).max(300),
    /** Replaces the character's usual voice for this line. */
    voice: z.string().optional(),
    /** How to say it, such as "softly, a little nervous". */
    style: z.string().trim().max(100).optional(),
    /** Set this to false to keep the speaker's hands still. */
    gesture: z.boolean().optional(),
  }),
  act("pose", { duration: moveTime, ...partPoses }).refine(
    (a) => PART_NAMES.some((part) => a[part] !== undefined),
    { error: `Include at least one part: ${PART_NAMES.join(", ")}` },
  ),
  act("relax", { parts: z.array(z.enum(PART_NAMES)).min(1).optional(), duration: moveTime }),
  act("reach", { target: id, point: z.enum(TOUCH_POINTS).optional(), hand, duration: moveTime }),
  act("hold_hands", { target: id, duration: moveTime }),
  act("hug", { target: id, duration: moveTime }),
  act("handshake", { target: id }),
  act("high_five", { target: id }),
  act("pick_up", { target: id, hand }),
  act("drop", {
    target: id.optional(),
    /** Lets go of it, instead of putting it down. */
    fall: z.boolean().optional(),
  }),
  act("place_on", { target: id }),
  act("give", { item: id, to: id }),
  /** `duration` is how long it stays up. Without it, it stays up until they need that hand. */
  act("fly_kite", { duration: moveTime }),
  act("drink", { times: z.int().min(1).max(5).optional() }),
  act("eat", { times: z.int().min(1).max(5).optional() }),
  act("type", { target: id, duration: moveTime }),
  act("read", { duration: moveTime }),
  act("throw", {
    item: id,
    at: id,
    /** What happens if it's thrown at a person. They catch it if their hands are free. */
    on_hit: z.enum(["catch", "bounce", "knock_down"]).optional(),
  }),
  act("kick", { item: id, at: id }),
  act("push", { target: id }),
  /** Climbs stairs, or onto the block at `pos`. */
  act("climb", { target: id.optional(), pos: gridPosition.optional() }),
  act("sit_on", { target: id, seat: z.int().min(1).optional() }),
  act("stand_up", {}),
  act("lie_on", { target: id }),
  act("open", { target: id }),
  act("close", { target: id }),
  act("enter_vehicle", { vehicle: id, seat: z.string().optional() }),
  act("exit_vehicle", { vehicle: id.optional(), seat: z.string().optional() }),
  act("drive_to", { target: id, speed: speed.optional() }),
  act("interact", { target: id, clip: z.string().optional() }),
  act("fight", { target: id, style: z.string().optional() }),
  /** `duration` is how long they stay on the ground. */
  act("knock_down", { duration: moveTime }),
  act("wait", { duration: seconds }),
  // Without an actor, these happen by themselves.
  event("place_block", { pos: gridPosition, block: z.string() }),
  event("break_block", { pos: gridPosition }),
  act("build", {
    structure: z.enum(["house", "tower", "wall", "stairs", "pyramid", "bridge"]),
    /** The middle of its front edge, at the bottom. */
    pos: gridPosition,
    /** How wide, tall and deep it is, in blocks. A roof is extra. */
    size: z.tuple([z.int().positive(), z.int().positive(), z.int().positive()]).optional(),
    block: z.string().optional(),
    /** For corners, edges and roofs. */
    trim: z.string().optional(),
    duration: moveTime,
  }),
  event("spawn", { entity: id, effect: z.string().optional() }),
  event("despawn", { entity: id, effect: z.string().optional() }),
  event("sfx", { sound: z.enum(SFX), volume: z.number().min(0).max(1).optional() }),
  event("show_text", {
    /** Use " · " between words or phrases to show them one at a time. */
    text: z.string().trim().min(1).max(120),
    duration: moveTime,
    position: z.enum(["top", "middle"]).optional(),
  }),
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
  z.strictObject({
    type: z.literal(type),
    move,
    /** Stays exactly as it is, even if someone speaks or walks outside the picture. */
    hold: z.boolean().optional(),
    ...shape,
  });

const CAMERAS = [
  /** Edits by itself: shows the group, then whoever is talking, sometimes with a listener. */
  camera("auto", {}),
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

/** The longest that one shot can be, in seconds. */
export const MAX_SHOT = 120;

export const ShotSchema = z.strictObject({
  id,
  /** Left out, the shot lasts as long as its actions need. */
  duration: z.number().min(0.1).max(MAX_SHOT).optional(),
  camera: CameraSchema.default({ type: "auto", move: "none" }),
  /** How this shot begins. */
  transition: z.enum(["cut", "fade", "dissolve"]).default("cut"),
  /** Ends by fading to black. */
  fade_out: z.boolean().default(false),
  actions: z.array(ActionSchema).default([]),
});

/** Sound is mixed in memory, and long videos take a long time to render. */
export const MAX_DURATION = 300;

export const ScriptSchema = z.strictObject({
  version: z.literal(1),
  meta: MetaSchema,
  world: WorldSchema.default({ environment: "stage" }),
  audio: AudioSchema.default({ effects: 1, ambience: 1, speech: 1, pace: 1 }),
  subtitles: SubtitlesSchema.default({
    style: "reel",
    position: "bottom",
    size: "medium",
    color: "white",
    highlight: "yellow",
    uppercase: false,
  }),
  /** The voice for lines that no character says. */
  narrator: voice.default("male_deep"),
  spots: z.array(SpotSchema).default([]),
  entities: z.array(EntitySchema).max(50).default([]),
  shots: z.array(ShotSchema).min(1).max(60),
});

export type Script = z.infer<typeof ScriptSchema>;
export type Shot = z.infer<typeof ShotSchema>;
export type Action = z.infer<typeof ActionSchema>;
export type Entity = z.infer<typeof EntitySchema>;
export type Look = z.infer<typeof LookSchema>;
export type Placement = z.infer<typeof PlacementSchema>;
export type Camera = z.infer<typeof CameraSchema>;
