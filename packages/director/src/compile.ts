import { CATALOG, resolveModel, variantsOf } from "@theatre/assets";
import {
  COLORS,
  didYouMean,
  MAX_DURATION,
  MAX_SHOT,
  parseScript,
  type Entity,
  type Issue,
  type Look,
  type Script,
  type Shot,
  type Subtitles,
  type VoiceName,
} from "@theatre/schema";
import { bodyOf, isChild, type BodyType } from "@theatre/rig";
import { laughVoiceOf } from "./laughter";
import { planCity } from "./city";
import { planCamera } from "./camera";
import { gripOf } from "./grip";
import { hashText } from "./random";
import { PERSON_BOUNDS, solveLayout, type Area, type LayoutItem } from "./layout";
import {
  AUDIENCE,
  isCarryable,
  scheduleShot,
  speaks,
  startHolding,
  startRiding,
  startSeated,
  type Context,
} from "./schedule";
import { Scene } from "./scene";
import { CLEARING } from "./voxels";
import { BACKDROPS, ROOM_NAMES, ROOMS, streetSpots } from "./places";
import { splitCaptions, timeWords, type SpeechLibrary, type SpeechRequest } from "./speech";
import { checkStaging } from "./staging";
import type {
  ActorLook,
  ActorShape,
  ActorTrack,
  Caption,
  PropPlan,
  ShotPlan,
  Sky,
  SpeechLine,
  Timeline,
  World,
} from "./timeline";

export interface Compiled {
  /** Present when there are no errors. Warnings don't prevent it. */
  timeline?: Timeline;
  issues: Issue[];
}

export interface CompileOptions {
  /**
   * Only works out when everything happens, which is much faster. The timeline has no cameras, so
   * it can't be played.
   */
  timingOnly?: boolean;
}

const SKIN_TONES = ["#f6d3b8", "#e8b48c", "#d99a6c", "#b47647", "#8a5532", "#5c3822"];

/** Voices for characters that don't have one, in order. They alternate, to sound different. */
const DEFAULT_VOICES: readonly VoiceName[] = [
  "female_warm",
  "male_friendly",
  "female_bright",
  "male_upbeat",
  "female_gentle",
  "male_gravelly",
  "female_breezy",
];

/** Picks a voice that suits someone. Each person with the same kind of voice gets the next one. */
function defaultVoice({ body, outfit }: Entity, used: readonly VoiceName[]): VoiceName {
  const next = (voices: readonly VoiceName[]) => {
    const count = (voice: VoiceName) => used.filter((other) => other === voice).length;
    return voices.reduce((best, voice) => (count(voice) < count(best) ? voice : best));
  };
  // Boys are often voiced by women too, because an adult man's voice is too deep.
  if (body && isChild(body)) return next(["female_bright", "female_breezy", "female_gentle"]);
  const gender = body?.gender ?? (outfit === "dress" ? "female" : undefined);
  if (!gender) return DEFAULT_VOICES[used.length % DEFAULT_VOICES.length]!;
  const voices = DEFAULT_VOICES.filter((voice) => voice.startsWith(`${gender}_`));
  if (body?.age === "elderly") voices.reverse(); // the calmer, deeper ones come last
  return next(voices);
}

/**
 * Where things can go and still be lit and filmed. On stage, that's in front of the curtain.
 * Outdoors, scenery can go much farther back than people.
 */
export const AREAS: Record<World["environment"], { people: Area; props: Area }> = {
  stage: {
    people: { minX: -5, maxX: 5, minZ: -2, maxZ: 3 },
    props: { minX: -5.5, maxX: 5.5, minZ: -2.2, maxZ: 3 },
  },
  indoor: {
    people: { minX: -4.8, maxX: 4.8, minZ: -2.6, maxZ: 3 },
    // Leaves room for what is already along the back wall.
    props: { minX: -5.2, maxX: 5.2, minZ: -3.1, maxZ: 3 },
  },
  outdoor: {
    people: { minX: -8, maxX: 8, minZ: -6, maxZ: 4 },
    props: { minX: -25, maxX: 25, minZ: -35, maxZ: 4 },
  },
};

/** What the ground in each biome sounds like. */
const BIOME_GROUND = {
  plains: "grass",
  forest: "grass",
  desert: "sand",
  snow: "snow",
  ocean: "sand",
  cave: "stone",
} as const;

/** Beside the sea, everything has to stay on the beach. Streets have a pavement on the far side. */
function areasFor(world: World): (typeof AREAS)[World["environment"]] {
  const { people, props } = AREAS[world.environment];
  if (world.environment !== "outdoor") return { people, props };
  if (world.biome !== "none") {
    // Beyond this, there are hills made of blocks.
    const { halfWidth, back } = CLEARING;
    return {
      people,
      props: { minX: 1 - halfWidth, maxX: halfWidth - 1, minZ: back + 1, maxZ: 4 },
    };
  }
  return {
    people: world.street === "none" ? people : { ...people, minZ: -13 },
    props: world.backdrop === "sea" ? { ...props, minZ: -14 } : props,
  };
}

/** Parts of the script format that can be used so far. */
export const GROUNDS = ["grass", "dirt", "sand", "snow", "stone", "road_asphalt", "water"] as const;
export const WEATHER = ["none", "rain", "snow"] as const;
export const SKIES = ["day_clear", "day_cloudy", "sunrise", "sunset", "night"] as const;

/** A shot with no set duration is at least this long, and ends with a short pause. */
const SHORTEST_SHOT = 2;
const SHOT_PAUSE = 0.5;

/**
 * Checks a script and turns it into a timeline. Accepts any parsed JSON. Lines that are in
 * `library` use their real timing, and the rest are estimated.
 */
export function compileScript(
  input: unknown,
  library: SpeechLibrary = {},
  options: CompileOptions = {},
): Compiled {
  const { script, issues } = parseScript(input);
  return script ? new Compiler(script, library, options).run() : { issues };
}

/** Like `compileScript`, but for JSON text. Also returns the parsed value, if it is JSON. */
export function compileText(
  text: string,
  library: SpeechLibrary = {},
  options: CompileOptions = {},
): Compiled & { input?: unknown } {
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch (error) {
    const message = `This isn't valid JSON: ${(error as Error).message}`;
    return { issues: [{ severity: "error", path: [], message }] };
  }
  return { input, ...compileScript(input, library, options) };
}

/** The lines in a timeline that still need to be recorded. Each is listed once. */
export function missingSpeech({ speech, audio }: Timeline): (SpeechRequest & { key: string })[] {
  const missing = new Map<string, SpeechRequest & { key: string }>();
  for (const { key, text, voice, style, levels } of speech) {
    if (levels) continue;
    // Left out at the normal pace.
    const pace = audio.pace === 1 ? {} : { pace: audio.pace };
    missing.set(key, { key, text, voice, style, ...pace });
  }
  return [...missing.values()];
}

type Path = Issue["path"];

/** An entity from the script. `around` and `scatter` can make several copies of one. */
interface Member {
  entity: Entity;
  path: Path;
  copy: number;
  copies: number;
}

class Compiler {
  private readonly issues: Issue[] = [];
  private readonly scene = new Scene();
  private readonly members: Member[];
  private readonly ids: { entities: Set<string>; spots: Set<string> };
  /** Turned off during a trial run, which would repeat every problem. */
  private reporting = true;

  constructor(
    private readonly script: Script,
    private readonly library: SpeechLibrary,
    private readonly options: CompileOptions,
  ) {
    this.members = script.entities.flatMap((entity, i) => expand(entity, ["entities", i]));
    this.ids = {
      entities: new Set(this.members.map(({ entity }) => entity.id)),
      spots: new Set(script.spots.map(({ id }) => id)),
    };
  }

  run(): Compiled {
    const { meta, audio, narrator, shots } = this.script;
    this.checkIds();
    // Streets have their own places. A script can use the same names for something else.
    for (const id of Object.keys(streetSpots(this.script.world.street ?? "none"))) {
      if (!this.ids.entities.has(id)) this.ids.spots.add(id);
    }
    const world = this.resolveWorld();
    this.placeEverything(world);

    const context: Context = {
      scene: this.scene,
      library: this.library,
      world,
      seed: meta.seed,
      narrator,
      pace: audio.pace,
      checkId: (id, kind, path) => this.checkId(id, kind, path),
      report: (severity, path, message) => this.report(severity, path, message),
    };
    let start = 0;
    const spans: { shot: Shot; start: number; end: number }[] = [];
    shots.forEach((shot, i) => {
      const path = ["shots", i];
      this.checkCamera(shot, path);
      // Recordings can be longer than expected, so a shot with speech always has room for them.
      const hasSpeech = shot.actions.some(speaks);
      const duration =
        shot.duration === undefined || hasSpeech
          ? Math.max(shot.duration ?? 0, this.measure(context, shot, start, path))
          : shot.duration;
      const end = start + duration;
      scheduleShot(context, shot, start, duration, path);
      spans.push({ shot, start, end });
      start = end;
    });
    if (start > MAX_DURATION) {
      this.error(
        ["shots"],
        `A video can be up to ${MAX_DURATION} seconds long, and this is ${Math.round(start)}.`,
      );
    }
    if (this.issues.some((issue) => issue.severity === "error")) return { issues: this.issues };

    const speech = this.scene.speech.sort((a, b) => a.start - b.start);
    const actors = [...this.scene.actors.values()];
    planAttention(actors, speech);
    // Cameras come last, because they depend on where everyone is and what they're looking at.
    const filming = {
      actors,
      props: [...this.scene.props.values()],
      speech,
      effects: this.scene.effects,
      blocks: this.scene.blocks,
      world,
      resolution: meta.resolution,
    };
    const plans = spans.map(({ shot, ...span }): ShotPlan => ({
      id: shot.id,
      ...span,
      cuts: this.options.timingOnly ? [] : planCamera(shot.camera, span, filming),
      fadeIn: shot.transition !== "cut",
      fadeOut: shot.fade_out,
    }));
    const subtitles = resolveSubtitles(this.script.subtitles);
    const timeline: Timeline = {
      fps: meta.fps,
      duration: start,
      resolution: meta.resolution,
      seed: meta.seed,
      pack: meta.pack,
      world,
      audio,
      subtitles,
      captions: planCaptions(speech, subtitles, meta.resolution),
      effects: this.scene.effects.sort((a, b) => a.start - b.start),
      blocks: this.scene.blocks,
      titles: this.scene.titles.sort((a, b) => a.start - b.start),
      speech,
      props: [...this.scene.props.values()].map(
        ({
          id,
          parts,
          bounds,
          obstacle,
          life,
          facesHolder,
          gripHeight,
          history,
          swings,
          turning,
          travel,
          kite,
          stringHeight,
          grip,
          readings,
        }): PropPlan => ({
          id,
          parts,
          bounds,
          obstacle,
          life,
          facesHolder,
          gripHeight,
          grip,
          history,
          swings,
          turning,
          travel,
          ...(readings && { readings }),
          ...(kite && { kite, stringHeight }),
        }),
      ),
      sfx: this.scene.sfx.sort((a, b) => a.time - b.time),
      // Tape belongs on a stage, not on grass.
      marks: world.environment === "stage" ? [...this.scene.spots.values()] : [],
      actors: [...this.scene.actors.values()],
      extras: planCity({
        world,
        seed: meta.seed,
        pack: meta.pack,
        duration: start,
        actors,
        props: [...this.scene.props.values()],
        skinTones: SKIN_TONES,
      }),
      shots: plans,
    };
    if (this.options.timingOnly) return { timeline, issues: this.issues };
    checkStaging(timeline, {
      areas: areasFor(world),
      contacts: this.scene.contacts,
      warn: (id, message) => {
        const member = this.members.find(({ entity }) => entity.id === id);
        this.report("warning", member?.path ?? ["entities"], message);
      },
    });
    return { timeline, issues: this.issues };
  }

  /** Tries a shot with plenty of time, to see how much it needs. Then undoes everything. */
  private measure(context: Context, shot: Shot, start: number, path: Path): number {
    const restore = this.scene.save();
    this.reporting = false;
    const needed = scheduleShot(context, shot, start, MAX_SHOT, path);
    this.reporting = true;
    restore();
    const duration = Math.max(SHORTEST_SHOT, Math.ceil((needed + SHOT_PAUSE) * 10) / 10);
    return Math.min(MAX_SHOT, duration);
  }

  // --- Reporting --------------------------------------------------------------------------

  private report(severity: Issue["severity"], path: Path, message: string): void {
    if (this.reporting) this.issues.push({ severity, path, message });
  }

  private error(path: Path, message: string): void {
    this.report("error", path, message);
  }

  private warn(path: Path, message: string): void {
    this.report("warning", path, message);
  }

  private checkIds(): void {
    const { spots, shots } = this.script;
    const check = (items: { id: string; path: Path }[], seen = new Set<string>()) => {
      for (const { id, path } of items) {
        if (seen.has(id)) this.error([...path, "id"], `The id "${id}" is already in use`);
        if (id === AUDIENCE) this.error([...path, "id"], `"${id}" always means the audience`);
        seen.add(id);
      }
    };
    // Actions can target both spots and entities, so those share one set of names.
    check([
      ...spots.map(({ id }, i) => ({ id, path: ["spots", i] })),
      ...this.members.map(({ entity, path }) => ({ id: entity.id, path })),
    ]);
    check(shots.map(({ id }, i) => ({ id, path: ["shots", i] })));
  }

  /** Reports an id that doesn't exist or is the wrong kind, suggesting a similar one. */
  private checkId(id: string, kind: "actor" | "target" | "prop", path: Path): boolean {
    const actors = this.members
      .filter(({ entity }) => entity.archetype === "character")
      .map(({ entity }) => entity.id);
    const props = [...this.ids.entities].filter((other) => !actors.includes(other));
    if (kind === "actor" && props.includes(id)) {
      this.error(path, `"${id}" can't do anything yet. Only characters can.`);
      return false;
    }
    if (kind === "prop" && (actors.includes(id) || this.ids.spots.has(id))) {
      this.error(path, `This needs an object, and "${id}" isn't one.`);
      return false;
    }
    const known = { actor: actors, prop: props, target: [...this.ids.entities, ...this.ids.spots] }[
      kind
    ];
    if (known.includes(id)) return true;
    const noun = { actor: "character", prop: "object", target: "character, object or spot" }[kind];
    const copies = known.filter((other) => other.startsWith(`${id}_`));
    const hint = copies.length
      ? ` There are several copies. Use one of: ${copies.join(", ")}`
      : didYouMean(id, known) || (known.length ? ` Known: ${known.join(", ")}` : "");
    this.error(path, `There is no ${noun} called "${id}".${hint}`);
    return false;
  }

  private checkCamera({ camera, transition }: Shot, path: Path): void {
    for (const key of ["subject", "other", "a", "b"] as const) {
      const id = (camera as Partial<Record<typeof key, string>>)[key];
      if (id !== undefined) this.checkId(id, "target", [...path, "camera", key]);
    }
    if (camera.type === "static_at" && typeof camera.look_at === "string") {
      this.checkId(camera.look_at, "target", [...path, "camera", "look_at"]);
    }
    if (transition === "dissolve") {
      this.warn(
        [...path, "transition"],
        `"dissolve" isn't ready yet, so this shot fades in from black instead.`,
      );
    }
  }

  // --- The world --------------------------------------------------------------------------

  private resolveWorld(): World {
    const { environment, ground, backdrop, room, terrain, sky, weather, time_of_day } =
      this.script.world;
    const { street, traffic, crowd, biome } = this.script.world;
    if (terrain !== undefined && terrain !== "flat") {
      this.error(["world", "terrain"], 'Only "flat" terrain is supported for now.');
    }
    if (time_of_day !== undefined) {
      this.error(["world", "time_of_day"], 'Use "sky" instead. It sets the time of day too.');
    }

    if (environment === "stage") {
      for (const [key, value] of Object.entries({
        ...{ ground, sky, backdrop, room, weather },
        ...{ street, traffic, crowd, biome },
      })) {
        if (value === undefined) continue;
        const better = key === "room" ? "indoor" : "outdoor";
        this.error(["world", key], `The stage has no ${key}. Set "environment" to "${better}".`);
      }
      return { environment: "stage", ground: "wood" };
    }
    if (environment === "indoor") {
      for (const [key, value] of Object.entries({
        ...{ ground, backdrop, weather },
        ...{ street, traffic, crowd, biome },
      })) {
        if (value === undefined) continue;
        const own = key === "ground" || key === "backdrop";
        const problem = own ? "choose their own" : "have no";
        this.error(["world", key], `Rooms ${problem} ${key}. Leave this out.`);
      }
      if (room === undefined) {
        this.error(["world", "room"], `Choose a room: ${ROOM_NAMES.join(", ")}.`);
      }
      const chosen = room ?? "living_room";
      return {
        environment: "indoor",
        room: chosen,
        ground: ROOMS[chosen].ground,
        sky: this.chooseWorld<Sky>("sky", sky, SKIES),
      };
    }
    if (room !== undefined) {
      this.error(["world", "room"], 'Only indoor scenes have a room. Use "environment": "indoor".');
    }
    if (environment !== "outdoor") {
      const hint = didYouMean(environment, Object.keys(AREAS));
      this.error(
        ["world", "environment"],
        `"${environment}" isn't supported yet.${hint || ' Use "stage", "indoor" or "outdoor".'}`,
      );
    }
    for (const [key, value] of Object.entries({ traffic, crowd })) {
      if (value === undefined || value === "none" || (street ?? "none") !== "none") continue;
      this.error(["world", key], `This needs a "street", such as "straight" or "crossroads".`);
    }
    if (biome !== undefined && biome !== "none") {
      for (const [key, value] of Object.entries({ ground, backdrop, street })) {
        if (value === undefined || value === "none") continue;
        this.error(["world", key], `Block worlds have their own ${key}. Leave this out.`);
      }
      return {
        environment: "outdoor",
        biome,
        ground: BIOME_GROUND[biome],
        sky: this.chooseWorld<Sky>("sky", sky, SKIES),
        weather: this.chooseWorld("weather", weather, WEATHER),
        ...({ backdrop: "none", street: "none", traffic: "none", crowd: "none" } as const),
      };
    }
    return {
      environment: "outdoor",
      biome: "none",
      street: street ?? "none",
      traffic: traffic ?? "none",
      crowd: crowd ?? "none",
      ground: this.chooseWorld("ground", ground, GROUNDS),
      sky: this.chooseWorld<Sky>("sky", sky, SKIES),
      backdrop: this.chooseWorld("backdrop", backdrop, BACKDROPS),
      weather: this.chooseWorld("weather", weather, WEATHER),
    };
  }

  /** Uses the first option if none was chosen, and reports one that can't be used yet. */
  private chooseWorld<T extends string>(
    key: string,
    value: string | undefined,
    all: readonly T[],
  ): T {
    if (value === undefined) return all[0]!;
    if (all.includes(value as T)) return value as T;
    this.error(["world", key], `"${value}" isn't supported yet. Use ${all.join(", ")}.`);
    return all[0]!;
  }

  // --- Setting the scene ------------------------------------------------------------------

  private placeEverything(world: World): void {
    const { environment } = world;
    const { meta, spots } = this.script;
    const items: LayoutItem[] = [];
    spots.forEach(({ id, relation }, i) => {
      const path = ["spots", i, "relation"];
      if (relation.type === "around" || relation.type === "scatter") {
        this.error([...path, "type"], `"${relation.type}" is for entities, not spots.`);
        return;
      }
      items.push({
        id,
        kind: "spot",
        place: relation,
        path,
        // Leaves enough room for someone to stand there.
        bounds: PERSON_BOUNDS,
        obstacle: true,
        attach: {},
        copy: 0,
        copies: 1,
      });
    });
    const models = new Map<string, ReturnType<typeof resolveModel>>();
    for (const { entity, path, copy, copies } of this.members) {
      const { id, archetype, place, facing } = entity;
      const person = archetype === "character";
      const model = person ? undefined : this.checkProp(entity, path);
      if (person) this.checkActor(entity, path);
      models.set(id, model);
      if (facing === id) this.error([...path, "facing"], `"${id}" can't face itself`);
      else if (typeof facing === "string" && facing !== AUDIENCE) {
        this.checkId(facing, "target", [...path, "facing"]);
      }
      items.push({
        id,
        kind: person ? "actor" : "prop",
        place,
        path: [...path, "place"],
        facing: facing === AUDIENCE ? 0 : facing,
        bounds: person ? PERSON_BOUNDS : (model?.bounds ?? NO_BOUNDS),
        archetype: person ? undefined : archetype,
        obstacle: person || (model?.obstacle ?? false),
        attach: model?.attach ?? {},
        copy,
        copies,
      });
    }

    const placed = solveLayout(items, {
      seed: meta.seed,
      environment,
      areas: areasFor(world),
      street: world.environment === "outdoor" ? world.street : "none",
      fenced: world.environment === "outdoor" && world.biome !== "none",
      report: (severity, path, message) => this.report(severity, path, message),
    });
    if (world.environment === "outdoor") {
      for (const [id, place] of Object.entries(streetSpots(world.street))) {
        this.scene.spots.set(id, place);
      }
    }
    for (const { id } of spots) {
      const spot = placed.get(id);
      if (spot) this.scene.spots.set(id, { x: spot.x, z: spot.z });
    }
    // Vehicles might be listed after the people in them, so this happens at the end.
    const riders: { id: string; prop: string; seat: string }[] = [];
    for (const { entity } of this.members) {
      const { id, archetype, look, voice } = entity;
      const type = entity.body ?? {};
      const { x, y, z, yaw, seat, ride } = placed.get(id)!;
      if (archetype === "character") {
        const index = this.scene.actors.size;
        const chosen = voice ?? defaultVoice(entity, [...this.scene.voices.values()]);
        this.scene.voices.set(id, chosen);
        this.scene.actors.set(id, {
          id,
          look: resolveLook(look, type),
          shape: resolveShape(entity),
          body: bodyOf(type),
          start: { x, z, yaw },
          moves: [],
          turns: [],
          clips: [],
          gestures: [],
          seats: [],
          parts: {},
          faces: [],
          lines: [],
          attention: [],
          sips: [],
          falls: [],
          rides: [],
          laugh: laughVoiceOf(
            id,
            resolveShape(entity).type,
            chosen,
            [...this.scene.actors.values()].flatMap((other) => other.laugh ?? []),
          ),
          idleOffset: index * 0.7,
        });
        if (seat) startSeated(this.scene, this.scene.actors.get(id)!, seat);
        if (ride) riders.push({ id, ...ride });
        continue;
      }
      const model = models.get(id);
      const bounds = model?.bounds ?? NO_BOUNDS;
      const attach = model?.attach ?? {};
      const parts = model?.parts ?? [];
      const isBook = parts.some(({ leaf }) => leaf);
      this.scene.props.set(id, {
        id,
        parts,
        bounds,
        // Small things can be stepped around or picked up, and never block the way.
        obstacle:
          (model?.obstacle ?? false) &&
          y === 0 &&
          !(isCarryable({ bounds, attach }) && this.isCarried(id)),
        life: model?.life ?? {},
        facesHolder: attach.keyboard !== undefined || isBook,
        gripHeight: attach.grip?.[1] ?? (bounds.min[1] + bounds.max[1]) / 2,
        grip: gripOf(parts, attach.grip, attach.string !== undefined),
        attach,
        ...(isBook && { readings: [] }),
        history: [{ start: 0, x, y, z, yaw }],
        swings: [],
        loose: model?.loose ?? false,
        turning: model?.turning,
        travel: model?.travel ?? "road",
        ...(attach.string && { kite: [], stringHeight: attach.string[1] }),
      });
    }
    for (const { id, prop, seat } of riders) {
      startRiding(this.scene, this.scene.actors.get(id)!, this.scene.props.get(prop)!, seat);
    }
    for (const member of this.members) this.placeInHands(member);
  }

  private placeInHands({ entity: { id, place }, path }: Member): void {
    if (place.type !== "held_by") return;
    const targetPath = [...path, "place", "target"];
    const prop = this.scene.props.get(id);
    const actor = this.scene.actors.get(place.target);
    const held = this.scene.holding.get(place.target);
    if (!prop) this.error([...path, "place", "type"], "Only objects can be held.");
    else if (!actor) this.error(targetPath, `Only characters can hold things.`);
    else if (!isCarryable(prop)) this.error(targetPath, `"${id}" is too big to hold.`);
    else if (held) this.error(targetPath, `${actor.id} is already holding "${held.prop}".`);
    else startHolding(this.scene, actor, prop);
  }

  private isCarried(id: string): boolean {
    const member = this.members.find(({ entity }) => entity.id === id);
    if (member?.entity.place.type === "held_by") return true;
    return this.script.shots.some((shot) =>
      shot.actions.some((action) => action.do === "pick_up" && action.target === id),
    );
  }

  private checkProp(
    { archetype, variant, ...entity }: Entity,
    path: Path,
  ): ReturnType<typeof resolveModel> {
    for (const key of ["body", "outfit", "look", "voice"] as const) {
      if (entity[key] === undefined) continue;
      const fix = key === "look" ? 'Use "variant" to change its color.' : "Remove this line.";
      this.error([...path, key], `Only characters have this. ${fix}`);
    }
    const model = resolveModel(archetype, this.script.meta.pack, variant);
    if (!model) {
      const hint = didYouMean(archetype, ["character", ...CATALOG.keys()]);
      this.error([...path, "archetype"], `There is no "${archetype}".${hint}`);
      return undefined;
    }
    if (model.fallback) this.warn([...path, "archetype"], model.fallback);
    const variants = variantsOf(CATALOG.get(archetype)!);
    if (variant !== undefined && !variants.includes(variant)) {
      const options = variants.length
        ? didYouMean(variant, variants) || ` Use one of: ${variants.join(", ")}`
        : " It only comes in one form.";
      this.error([...path, "variant"], `"${archetype}" has no "${variant}" variant.${options}`);
    }
    return model;
  }

  private checkActor({ body, variant, look }: Entity, path: Path): void {
    if (variant) {
      const fix = 'Use "body", "outfit" and "look" to change how they look.';
      this.error([...path, "variant"], `Characters don't have variants. ${fix}`);
    }
    if (look?.beard && body && isChild(body)) {
      const message = "Children can't have beards. Remove this line, or change their age.";
      this.warn([...path, "look", "beard"], message);
    }
  }
}

const NO_BOUNDS: LayoutItem["bounds"] = { min: [0, 0, 0], max: [0, 0, 0] };

/** Makes the copies for `around` and `scatter`, named tree_1, tree_2 and so on. */
function expand(entity: Entity, path: Path): Member[] {
  const { place, id } = entity;
  const copies =
    place.type === "scatter" ? place.count : place.type === "around" ? (place.count ?? 1) : 1;
  if (copies === 1) return [{ entity, path, copy: 0, copies }];
  return Array.from({ length: copies }, (_, copy) => ({
    entity: { ...entity, id: `${id}_${copy + 1}` },
    path,
    copy,
    copies,
  }));
}

function toHex(color: string): string {
  return Object.hasOwn(COLORS, color) ? COLORS[color as keyof typeof COLORS] : color;
}

function resolveShape({ body = {}, outfit, look }: Entity): ActorShape {
  return {
    type: body,
    hairstyle: look?.hair ?? (body.gender === "female" ? "long" : "short"),
    outfit: outfit ?? "casual",
    beard: !isChild(body) && (look?.beard ?? false),
    glasses: look?.glasses ?? false,
  };
}

function resolveLook(look: Look = {}, { age }: BodyType = {}): ActorLook {
  const hex = (color?: string) => color && toHex(color);
  return {
    skin: look.skin_tone === undefined ? undefined : SKIN_TONES[look.skin_tone - 1],
    hair: hex(look.hair_color) ?? (age === "elderly" ? "#c9c7c2" : undefined),
    top: hex(look.top_color),
    bottom: hex(look.bottom_color),
    shoes: hex(look.shoe_color),
  };
}

function resolveSubtitles(subtitles: Subtitles): Subtitles {
  return {
    ...subtitles,
    color: toHex(subtitles.color),
    highlight: toHex(subtitles.highlight),
  };
}

/**
 * Makes people look at whoever is talking, and makes the speaker look at whoever spoke before
 * them. Anything that the script says about where to look comes first.
 */
function planAttention(actors: readonly ActorTrack[], speech: readonly SpeechLine[]): void {
  const spoken = speech.filter((line) => line.actor !== undefined);
  for (const actor of actors) {
    let previous: string | undefined;
    for (const [i, { actor: speaker, start, end }] of spoken.entries()) {
      const other = actors.find(({ id }) => id !== actor.id)?.id;
      const of = speaker === actor.id ? (previous ?? other) : speaker;
      // Each person reacts at a slightly different time.
      const delay = speaker === actor.id ? 0 : 0.15 + (hashText(`${actor.id} ${i}`) % 35) / 100;
      if (of) actor.attention.push({ start: start + delay, of });
      const next = spoken[i + 1];
      if (!next || next.start > end + 2.5) {
        actor.attention.push({ start: Math.max(end + 0.8, start + delay + 0.7), of: null });
      }
      if (speaker !== actor.id) previous = speaker;
    }
  }
}

/** Splits what people say into subtitles. Only one is on screen at a time. */
function planCaptions(
  speech: readonly SpeechLine[],
  { style }: Subtitles,
  [width, height]: [number, number],
): Caption[] {
  if (style === "none") return [];
  const tall = height > width;
  const limits =
    style === "classic"
      ? { maxWords: 9, maxLetters: tall ? 34 : 48 }
      : { maxWords: 4, maxLetters: tall ? 18 : 28 };
  const captions: Caption[] = [];
  for (const { text, start, end, levels } of speech) {
    const words = timeWords(text, end - start, levels).map((word) => ({
      ...word,
      start: word.start + start,
      end: word.end + start,
    }));
    const pieces = splitCaptions(words, limits);
    pieces.forEach((piece, i) => {
      const first = piece[0]!.start;
      const last = piece[piece.length - 1]!.end;
      const previous = captions[captions.length - 1];
      if (previous) previous.end = Math.min(previous.end, first);
      // Stays up through short pauses, so that the subtitles don't flicker.
      const next = pieces[i + 1]?.[0]?.start;
      captions.push({ start: first, end: next ?? last + 0.25, words: piece });
    });
  }
  return captions;
}
