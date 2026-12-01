import { bodyOf, isChild, type BodyType } from "@theatre/rig";
import { resolveModel } from "@theatre/assets";
import { COLORS, type Pack } from "@theatre/schema";
import type { DriveSegment } from "./drive";
import { walkDuration } from "./easing";
import { covers, type Position } from "./footprint";
import { STREET } from "./places";
import { hashText } from "./random";
import {
  positionAt,
  propAt,
  type ActorLook,
  type ActorTrack,
  type MoveSegment,
  type PropPlan,
  type Timeline,
  type World,
} from "./timeline";

/*
 * Cars and people that pass by in the background. They use the same data as everything else, so
 * they're the same in every render. Anything that would run into the story is left out.
 */

interface CityContext {
  world: World;
  seed: number;
  pack: Pack | undefined;
  duration: number;
  actors: readonly ActorTrack[];
  props: readonly PropPlan[];
  skinTones: readonly string[];
}

const CARS = ["car_sedan", "car_taxi", "car_suv", "van", "car_sports", "bus"];
const CAR_COLORS = ["red", "teal", "blue", "yellow", "white", "gray", "green", "orange"];
const CLOTHES = ["red", "orange", "yellow", "green", "teal", "blue", "navy", "purple", "pink"];
const HAIR = ["black", "brown", "auburn", "blonde", "gray"];

/** How far to the side cars appear and disappear, in meters. The camera can't see that far. */
const CAR_REACH = 52;
const CAR_SPEED = 7.5;
/** How many seconds there are between cars in each lane. */
const CAR_GAP = { light: [6, 12], busy: [2.6, 5] } as const;
const PEOPLE = { light: 3, busy: 6 };
const PERSON_REACH = 17;

export function planCity(context: CityContext): Timeline["extras"] {
  const { world, seed } = context;
  if (world.environment !== "outdoor" || world.street === "none") return { props: [], actors: [] };
  const random = (name: string) => (hashText(`${seed} ${name}`) % 100_000) / 100_000;
  return {
    props: world.traffic === "none" ? [] : planTraffic(context, world.traffic, random),
    actors: world.crowd === "none" ? [] : planCrowd(context, world.crowd, random),
  };
}

type Random = (name: string) => number;
const pick = <T>(list: readonly T[], value: number): T =>
  list[Math.min(list.length - 1, Math.floor(value * list.length))]!;

function planTraffic(
  { pack, duration, actors, props }: CityContext,
  amount: "light" | "busy",
  random: Random,
): PropPlan[] {
  const cars: PropPlan[] = [];
  const distance = CAR_REACH * 2;
  const time = distance / CAR_SPEED;
  const [least, most] = CAR_GAP[amount];
  for (const lane of [1, -1]) {
    // Traffic keeps to the left, so cars in the nearer lane go from right to left.
    const z = STREET.z + lane * STREET.lane;
    const [from, to] = [
      { x: lane * CAR_REACH, z },
      { x: -lane * CAR_REACH, z },
    ];
    let start = -time + random(`${lane} first`) * least;
    for (let i = 0; start < duration; i++) {
      const name = `${lane} ${i}`;
      const drive: DriveSegment = {
        start,
        end: start + time,
        path: [from, to],
        distance,
        speed: CAR_SPEED,
        steady: true,
      };
      start += least + random(`${name} gap`) * (most - least);
      const archetype = pick(CARS, random(`${name} model`) ** 1.4);
      const color =
        archetype === "car_taxi" ? undefined : pick(CAR_COLORS, random(`${name} color`));
      const model = resolveModel(archetype, pack, color);
      if (!model || model.fallback?.includes("plain box")) continue;
      const car: PropPlan = {
        id: `traffic ${name}`,
        // Nobody is inside, so the windows are dark.
        parts: model.parts.map((part) =>
          part.alpha === undefined ? part : { ...part, color: "#39434e", alpha: undefined },
        ),
        bounds: model.bounds,
        obstacle: true,
        life: {},
        facesHolder: false,
        gripHeight: 0,
        grip: { type: "palm" },
        history: [{ start: -1000, ...from, y: 0, yaw: (-lane * Math.PI) / 2 }, drive],
        swings: [],
        travel: "road",
      };
      if (!meetsStory(car, drive, duration, actors, props)) cars.push(car);
    }
  }
  return cars;
}

/** Whether a car would get too close to anyone or anything in the story. */
function meetsStory(
  car: PropPlan,
  { start, end }: DriveSegment,
  duration: number,
  actors: readonly ActorTrack[],
  props: readonly PropPlan[],
): boolean {
  const reach = car.bounds.max[2];
  for (let t = Math.max(0, start); t <= Math.min(duration, end); t += 0.2) {
    const place = propAt(car, t);
    if (place.held) return false;
    const away = ({ x, z }: Position) => Math.hypot((x - place.x) / reach, (z - place.z) / 1.6);
    if (actors.some((actor) => away(positionAt(actor, t)) < 1.5)) return true;
    for (const prop of props) {
      const state = propAt(prop, t);
      if (state.held || (!prop.obstacle && prop.turning === undefined)) continue;
      const size = Math.max(prop.bounds.max[0], prop.bounds.max[2]);
      const near = Math.hypot(state.x - place.x, state.z - place.z) < size + reach + 1.5;
      if (near && Math.abs(state.z - place.z) < size + 1.2) return true;
    }
  }
  return false;
}

function planCrowd(
  { duration, props, skinTones }: CityContext,
  amount: "light" | "busy",
  random: Random,
): ActorTrack[] {
  const people: ActorTrack[] = [];
  const edge = STREET.z - STREET.halfWidth;
  for (let i = 0; i < PEOPLE[amount]; i++) {
    const name = `person ${i}`;
    // Each person has their own line along the far pavement, so they never bump into each other.
    const z = edge - 0.55 - (i / Math.max(1, PEOPLE[amount] - 1)) * (STREET.pavement - 1);
    const blocked = props.some((prop) => {
      const state = propAt(prop, 0);
      if (state.held || !prop.obstacle) return false;
      const shape = { ...state, bounds: prop.bounds };
      for (let x = -PERSON_REACH; x <= PERSON_REACH; x += 0.4) {
        if (covers(shape, { x, z }, 0.35)) return true;
      }
      return false;
    });
    if (blocked) continue;

    const speed = 1 + random(`${name} speed`) * 0.45;
    const distance = PERSON_REACH * 2;
    const time = walkDuration(distance, speed);
    let way = random(`${name} way`) < 0.5 ? 1 : -1;
    // They're already partway along at the start, and turn around at the ends, out of sight.
    let start = -random(`${name} start`) * time;
    const first = { x: -way * PERSON_REACH, z, yaw: (way * Math.PI) / 2 };
    const moves: MoveSegment[] = [];
    while (start < duration) {
      const path = [
        { x: -way * PERSON_REACH, z },
        { x: way * PERSON_REACH, z },
      ];
      const fromYaw = (way * Math.PI) / 2;
      moves.push({ start, end: start + time, path, fromYaw, distance, speed });
      start += time;
      way = -way;
    }
    const look: ActorLook = {
      skin: pick(skinTones, random(`${name} skin`)),
      hair: COLORS[pick(HAIR, random(`${name} hair`)) as keyof typeof COLORS],
      top: COLORS[pick(CLOTHES, random(`${name} top`)) as keyof typeof COLORS],
      bottom: COLORS[pick(["navy", "gray", "brown", "black"], random(`${name} bottom`)) as "navy"],
    };
    const type: BodyType = {
      age: pick(["adult", "adult", "adult", "teen", "elderly", "kid"], random(`${name} age`)),
      gender: pick(["female", "male"], random(`${name} gender`)),
      build: pick(["average", "thin", "heavy", "muscular"], random(`${name} build`)),
      height: pick(["average", "short", "tall"], random(`${name} height`)),
    };
    if (isChild(type) && type.build === "muscular") type.build = "average";
    const hairstyles =
      type.gender === "female"
        ? (["long", "bob", "ponytail", "bun", "curly"] as const)
        : (["short", "buzz", "spiky", "curly", "bald"] as const);
    const grownUp = type.age === "adult" || type.age === "elderly";
    const hairstyle = pick(grownUp ? hairstyles : hairstyles.slice(0, 4), random(`${name} style`));
    if (type.age === "elderly") look.hair = COLORS.gray;
    people.push({
      id: `crowd ${i}`,
      look,
      shape: {
        type,
        hairstyle,
        outfit: pick(
          type.gender === "female"
            ? (["casual", "tshirt", "dress", "shorts"] as const)
            : (["casual", "tshirt", "suit", "shorts"] as const),
          random(`${name} outfit`),
        ),
        beard: type.gender === "male" && grownUp && random(`${name} beard`) < 0.3,
        glasses: random(`${name} glasses`) < 0.2,
      },
      body: bodyOf(type),
      start: first,
      moves,
      turns: [],
      clips: moves.map((move) => ({ clip: "walk", start: move.start, end: move.end, move })),
      gestures: [],
      seats: [],
      parts: {},
      faces: [],
      lines: [],
      attention: [],
      sips: [],
      falls: [],
      rides: [],
      idleOffset: i * 0.83,
    });
  }
  return people;
}
