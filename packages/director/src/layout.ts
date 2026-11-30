import { CATALOG, type Bounds } from "@theatre/assets";
import { didYouMean, type Issue, type Placement } from "@theatre/schema";
import { covers, overlap, toWorld, type Footprint, type Position } from "./footprint";
import { heading } from "./nav";
import { hashText, random } from "./random";
import { isOnStreet, STREET } from "./places";
import type { Street, World } from "./timeline";

/* Works out where everything goes, from descriptions such as "to the left of the house". */

export interface Area {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Something to place: a character, an object, or a spot to stand on. */
export interface LayoutItem {
  id: string;
  kind: "actor" | "prop" | "spot";
  place: Placement;
  path: Issue["path"];
  /** Something to face, or an angle in degrees. */
  facing?: string | number;
  bounds: Bounds;
  archetype?: string;
  /** Whether other things have to keep clear of it. */
  obstacle: boolean;
  /** Named points on an object, relative to its base. */
  attach: Record<string, readonly [number, number, number]>;
  /** For one of several copies: which one it is, starting at 0, and how many there are. */
  copy: number;
  copies: number;
}

export interface Placed extends Position {
  y: number;
  yaw: number;
  /** For someone who starts out sitting. */
  seat?: { prop: string; index: number; height: number };
  /** For someone who starts out in a vehicle: which seat they're in. */
  ride?: { prop: string; seat: string };
}

/** How far in front of a seat the feet go. This matches the sitting clips. */
export const SEAT_TO_FEET = 0.4;

/** The seats on an object, as points relative to its base. */
export function seatsOf(attach: LayoutItem["attach"]): (readonly [number, number, number])[] {
  return Object.entries(attach)
    .filter(([name]) => /^seat(_\d+)?$/.test(name))
    .map(([, point]) => point);
}

/** The seats in a vehicle, starting with the driver's. Their names leave out "seat_". */
export function ridesIn(attach: LayoutItem["attach"]): string[] {
  return ["driver", "passenger", "back_right", "back_left"].filter(
    (name) => attach[`seat_${name}`],
  );
}

/** Where other road pieces can join this one, relative to its middle. */
export function roadEnds(attach: LayoutItem["attach"]): Position[] {
  return Object.entries(attach)
    .filter(([name]) => /^road_\d$/.test(name))
    .map(([, [x, , z]]) => ({ x, z }));
}

interface Surroundings {
  seed: number;
  environment: World["environment"];
  areas: { people: Area; props: Area };
  street: Street;
  /** Whether scenery has to stay inside the area for objects, because of hills around it. */
  fenced: boolean;
  report(severity: Issue["severity"], path: Issue["path"], message: string): void;
}

/** The space that a standing person needs. */
export const PERSON_BOUNDS: Bounds = { min: [-0.28, 0, -0.28], max: [0.28, 1.75, 0.28] };

const DEFAULT_GAP = 0.5;

const SCATTER: Record<
  Surroundings["environment"],
  Record<"background" | "left" | "right", Area>
> = {
  stage: {
    background: { minX: -5, maxX: 5, minZ: -2.1, maxZ: -1.5 },
    left: { minX: -5.2, maxX: -3.4, minZ: -1.9, maxZ: 0.5 },
    right: { minX: 3.4, maxX: 5.2, minZ: -1.9, maxZ: 0.5 },
  },
  // Only along the walls, so that the middle stays clear.
  indoor: {
    background: { minX: -4.8, maxX: 4.8, minZ: -3, maxZ: -2.2 },
    left: { minX: -5, maxX: -3.6, minZ: -2.6, maxZ: 0 },
    right: { minX: 3.6, maxX: 5, minZ: -2.6, maxZ: 0 },
  },
  outdoor: {
    background: { minX: -16, maxX: 16, minZ: -24, maxZ: -8 },
    left: { minX: -14, maxX: -5, minZ: -9, maxZ: -1 },
    right: { minX: 5, maxX: 14, minZ: -9, maxZ: -1 },
  },
};

const BEHIND_STREET = STREET.z - STREET.halfWidth - STREET.pavement - 1;

/** Places everything. The same script and seed always give the same result. */
export function solveLayout(
  items: readonly LayoutItem[],
  surroundings: Surroundings,
): Map<string, Placed> {
  return new LayoutSolver(items, surroundings).solve();
}

class LayoutSolver {
  private readonly items: Map<string, LayoutItem>;
  private readonly placed = new Map<string, Placed>();
  /** Items being placed at the moment, to catch ones that depend on each other. */
  private readonly active = new Set<string>();
  /** How many things are already on top of, or along, each object. */
  private readonly used = new Map<string, number>();

  constructor(
    private readonly all: readonly LayoutItem[],
    private readonly surroundings: Surroundings,
  ) {
    this.items = new Map(all.map((item) => [item.id, item]));
  }

  solve(): Map<string, Placed> {
    // Exact positions come first, so that everything else can keep clear of them.
    const exact = this.all.filter(({ place }) => isExact(place));
    const relative = this.all.filter(({ place }) => !isExact(place));
    for (const item of [...exact, ...relative]) this.position(item);
    for (const item of this.all) this.yaw(item);
    return this.placed;
  }

  private position(item: LayoutItem): Placed {
    const done = this.placed.get(item.id);
    if (done) return done;
    if (this.active.has(item.id)) {
      const names = [...this.active].join(", ");
      this.error(item.path, `These are placed relative to each other in a circle: ${names}`);
      return { x: 0, y: 0, z: 0, yaw: 0 };
    }
    this.active.add(item.id);
    const result = { y: 0, yaw: 0, ...this.resolve(item) };
    this.active.delete(item.id);
    this.placed.set(item.id, result);
    return result;
  }

  /** The direction something faces. If that depends on itself, it faces the audience. */
  private yaw(item: LayoutItem): number {
    const { facing, place } = item;
    const self = this.position(item);
    // Seats, lanes and road ends decide for themselves.
    if (self.seat || self.ride || /^(on_street|connected_to)$/.test(place.type)) return self.yaw;
    const set = (yaw: number) => (self.yaw = yaw);
    if (typeof facing === "number") return set((facing * Math.PI) / 180);
    const target = facing ?? (place.type === "around" ? place.target : undefined);
    const other = target === undefined ? undefined : this.items.get(target);
    if (!other || other === item || this.active.has(other.id)) return self.yaw;
    return set(heading(self, this.position(other)) ?? 0);
  }

  private resolve(item: LayoutItem): Partial<Placed> & Position {
    const { place, path } = item;
    switch (place.type) {
      case "center":
        return { x: 0, z: 0 };
      case "at":
        return place.x !== undefined && place.z !== undefined
          ? { x: place.x, z: place.z }
          : this.atNamedSpot(item, place.target!, place.spot!);
      case "at_spot": {
        const spot = this.find(place.spot, [...path, "spot"], "spot");
        return spot ? pick(this.position(spot)) : { x: 0, z: 0 };
      }
      case "near":
      case "left_of":
      case "right_of":
      case "in_front_of":
      case "behind": {
        const target = this.find(place.target, [...path, "target"]);
        return target ? this.beside(item, target, place.type, place.distance) : { x: 0, z: 0 };
      }
      case "between": {
        const a = this.find(place.a, [...path, "a"]);
        const b = this.find(place.b, [...path, "b"]);
        if (!a || !b) return { x: 0, z: 0 };
        const [p, q] = [this.position(a), this.position(b)];
        return this.findRoom(item, [{ x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 }]);
      }
      case "on_top_of":
        return this.onTop(item, place.target);
      case "inside":
        return this.inside(item, place.target);
      case "seated_on":
        return this.onSeat(item, place.target);
      case "on_street": {
        if (this.surroundings.street === "none") {
          this.error([...path, "type"], 'Add a "street" to "world" first.');
        }
        // Traffic keeps to the left, so each lane only goes one way.
        const far = place.lane === "far";
        const z = STREET.z + (far ? -STREET.lane : STREET.lane);
        return { x: place.x, z, yaw: far ? Math.PI / 2 : -Math.PI / 2 };
      }
      case "connected_to":
        return this.connected(item, place.target, place.side);
      case "in_vehicle":
        return this.inVehicle(item, place.target, place.seat);
      case "held_by": {
        // The compiler checks this, and puts it in the character's hands.
        const target = this.find(place.target, [...path, "target"]);
        return target ? pick(this.position(target)) : { x: 0, z: 0 };
      }
      case "around": {
        const target = this.find(place.target, [...path, "target"]);
        if (!target) return { x: 0, z: 0 };
        const center = this.position(target);
        // Starts at the back, so that a few things never hide what they're around.
        const angle = Math.PI + (item.copy / item.copies) * Math.PI * 2;
        return {
          x: center.x + Math.sin(angle) * place.radius,
          z: center.z + Math.cos(angle) * place.radius,
        };
      }
      case "along": {
        const target = this.find(place.target, [...path, "target"]);
        return target ? this.along(item, target, place.distance) : { x: 0, z: 0 };
      }
      case "scatter":
        return this.scatter(item, place.area);
    }
  }

  // --- Each kind of placement ---------------------------------------------------------------

  private beside(
    item: LayoutItem,
    target: LayoutItem,
    type: "near" | "left_of" | "right_of" | "in_front_of" | "behind",
    distance = DEFAULT_GAP,
  ): Position {
    const center = this.position(target);
    const yaw = this.yaw(target);
    // Left and right are as you see them when you look at the front of the target.
    const angles = {
      in_front_of: [0],
      right_of: [90],
      left_of: [-90],
      behind: [180],
      // Places in front come first, because they're the easiest to see.
      near: [...shuffle([0, 45, -45, 90, -90], this.random(item)), 135, -135, 180],
    }[type];

    const options: Position[] = [];
    for (let extra = 0; extra <= 4; extra += 0.4) {
      for (const degrees of angles) {
        const angle = yaw + (degrees * Math.PI) / 180;
        const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
        // The distance is the gap between their edges, so nothing overlaps.
        const reach =
          extent({ ...center, yaw, bounds: target.bounds }, angle) +
          extent({ x: 0, z: 0, yaw: 0, bounds: item.bounds }, angle + Math.PI) +
          distance +
          extra;
        for (const slide of type === "near" ? [0] : [0, 0.7, -0.7, 1.4, -1.4]) {
          options.push({
            x: center.x + sin * reach + cos * slide,
            z: center.z + cos * reach - sin * slide,
          });
        }
      }
    }
    return this.findRoom(item, options);
  }

  private atNamedSpot(item: LayoutItem, targetId: string, name: string): Position {
    const target = this.find(targetId, [...item.path, "target"]);
    if (!target) return { x: 0, z: 0 };
    const point = Object.hasOwn(target.attach, name) ? target.attach[name] : undefined;
    if (!point) {
      const names = Object.keys(target.attach);
      const hint = names.length
        ? didYouMean(name, names) || ` Use one of: ${names.join(", ")}`
        : " It doesn't have any.";
      this.error([...item.path, "spot"], `"${targetId}" has no spot called "${name}".${hint}`);
      return { x: 0, z: 0 };
    }
    const center = { ...this.position(target), yaw: this.yaw(target) };
    return toWorld(center, { x: point[0], z: point[2] });
  }

  private onTop(item: LayoutItem, targetId: string): Partial<Placed> & Position {
    const target = this.find(targetId, [...item.path, "target"]);
    if (!target) return { x: 0, z: 0 };
    if (item.kind !== "prop" || target.kind !== "prop") {
      this.error(
        [...item.path, "type"],
        item.kind === "prop"
          ? `Objects can only go on top of other objects. If a character has it, use "held_by".`
          : `Only objects can go on top of things. For someone on a seat, use "sit_on".`,
      );
      return { x: 0, z: 0 };
    }
    const center = { ...this.position(target), yaw: this.yaw(target) };
    const { y, spots } = surface(target, item.bounds);
    const index = this.count(targetId);
    if (index >= spots.length) {
      this.warn(item.path, `There isn't enough room on "${targetId}" for everything on it.`);
    }
    return {
      ...toWorld(center, spots[index % spots.length]!),
      y: center.y + y,
      yaw: center.yaw,
    };
  }

  private onSeat(item: LayoutItem, targetId: string): Partial<Placed> & Position {
    const target = this.find(targetId, [...item.path, "target"]);
    if (!target) return { x: 0, z: 0 };
    const path = [...item.path, "target"];
    const seats = seatsOf(target.attach);
    if (item.kind !== "actor" || seats.length === 0) {
      this.error(
        path,
        item.kind === "actor"
          ? `"${targetId}" has no seats.`
          : `Only characters can sit. For objects, use "on_top_of".`,
      );
      return { x: 0, z: 0 };
    }
    const seat = this.count(`${targetId} seats`);
    if (seat >= seats.length) {
      this.error(path, `"${targetId}" only has ${seats.length} seats. Add something to sit on.`);
      return { x: 0, z: 0 };
    }
    const center = { ...this.position(target), yaw: this.yaw(target) };
    const [x, height, z] = seats[seat]!;
    return {
      ...toWorld(center, { x, z: z + SEAT_TO_FEET }),
      yaw: center.yaw,
      seat: { prop: targetId, index: seat, height },
    };
  }

  /** Turns and moves a road piece so that one of its ends meets one of another piece's. */
  private connected(
    item: LayoutItem,
    targetId: string,
    side: "left" | "right" | "front" | "back" | undefined,
  ): Partial<Placed> & Position {
    const target = this.find(targetId, [...item.path, "target"]);
    if (!target) return { x: 0, z: 0 };
    const [mine] = roadEnds(item.attach);
    const ends = roadEnds(target.attach);
    if (!mine || ends.length === 0) {
      this.error(
        [...item.path, "type"],
        "Only road pieces can be connected, such as road_straight and road_intersection.",
      );
      return { x: 0, z: 0 };
    }
    const center = { ...this.position(target), yaw: this.yaw(target) };
    const choices = ends
      .map((end, index) => {
        const { x, z } = toWorld(center, end);
        return { x, z, name: `${targetId} road ${index}`, out: [x - center.x, z - center.z] };
      })
      .filter(({ name }) => !this.used.has(name));
    const want = { left: [-1, 0], right: [1, 0], back: [0, -1], front: [0, 1] };
    const score = ({ out: [x, z] }: { out: number[] }) => {
      const length = Math.hypot(x!, z!);
      return side ? (x! * want[side][0]! + z! * want[side][1]!) / length : 0;
    };
    const best = choices.sort((a, b) => score(b) - score(a))[0];
    if (!best || (side && score(best) < 0.5)) {
      const where = side ? ` on its ${side} side` : "";
      this.error([...item.path, "target"], `"${targetId}" has no free end to join${where}.`);
      return { x: center.x, z: center.z };
    }
    this.used.set(best.name, 1);
    this.used.set(`${item.id} road 0`, 1);
    // The two ends have to point straight at each other.
    const facing = Math.atan2(-best.out[0]!, -best.out[1]!);
    const yaw = facing - Math.atan2(mine.x, mine.z);
    const offset = toWorld({ x: 0, z: 0, yaw }, mine);
    return { x: best.x - offset.x, z: best.z - offset.z, yaw };
  }

  private inVehicle(
    item: LayoutItem,
    targetId: string,
    wanted: string | undefined,
  ): Partial<Placed> & Position {
    const target = this.find(targetId, [...item.path, "target"]);
    if (!target) return { x: 0, z: 0 };
    const seats = ridesIn(target.attach);
    if (item.kind !== "actor" || seats.length === 0) {
      this.error(
        [...item.path, "target"],
        item.kind === "actor" ? `"${targetId}" isn't a vehicle.` : "Only characters can ride.",
      );
      return { x: 0, z: 0 };
    }
    if (wanted !== undefined && !seats.includes(wanted)) {
      this.error([...item.path, "seat"], `"${targetId}" has these seats: ${seats.join(", ")}.`);
      return { x: 0, z: 0 };
    }
    const free = (name: string) => !this.used.has(`${targetId} ${name}`);
    // Anyone who wants a certain seat gets it, whatever order they're listed in.
    const asked = this.all.flatMap(({ place }) =>
      place.type === "in_vehicle" && place.target === targetId && place.seat ? [place.seat] : [],
    );
    const seat = wanted ?? seats.find((name) => free(name) && !asked.includes(name));
    if (seat === undefined || !free(seat)) {
      const reason = seat === undefined ? `"${targetId}" is full.` : `That seat is taken.`;
      this.error([...item.path, seat === undefined ? "target" : "seat"], reason);
      return { x: 0, z: 0 };
    }
    this.used.set(`${targetId} ${seat}`, 1);
    const center = { ...this.position(target), yaw: this.yaw(target) };
    return { x: center.x, z: center.z, yaw: center.yaw, ride: { prop: targetId, seat } };
  }

  private inside(item: LayoutItem, targetId: string): Position {
    const target = this.find(targetId, [...item.path, "target"]);
    if (!target) return { x: 0, z: 0 };
    if (target.archetype === undefined || CATALOG.get(target.archetype)?.category !== "room") {
      this.error(
        [...item.path, "target"],
        `You can't see inside "${targetId}". Use a room, such as room_living, or a spot such as ` +
          `{ "type": "at", "target": "${targetId}", "spot": "door_front" }.`,
      );
      return { x: 0, z: 0 };
    }
    const center = { ...this.position(target), yaw: this.yaw(target) };
    const { min, max } = target.bounds;
    const rand = this.random(item);
    // Furniture is along the back wall, so use the middle and the front.
    const options = Array.from({ length: 40 }, () => ({
      x: min[0] + 1 + rand() * (max[0] - min[0] - 2),
      z: 0.2 + rand() * (max[2] - 0.9),
    })).map((local) => toWorld(center, local));
    return this.findRoom(item, options);
  }

  private along(item: LayoutItem, target: LayoutItem, distance = 0.3): Position {
    const center = { ...this.position(target), yaw: this.yaw(target) };
    const { min, max } = target.bounds;
    const size: [number, number] = [max[0] - min[0], max[2] - min[2]];
    const index = this.count(target.id);
    // Works outward from the middle: 0, 1, -1, 2, -2 and so on.
    const step = (index % 2 === 0 ? -1 : 1) * Math.ceil(index / 2);
    const gap = Math.max(1.2, item.bounds.max[0] - item.bounds.min[0] + 0.6) * step;
    // Follows the longer side, and stays on the far side of it from the audience.
    const half = Math.max(item.bounds.max[0], item.bounds.max[2]);
    const local =
      size[1] > size[0]
        ? { x: max[0] + distance + half, z: gap }
        : { x: gap, z: min[2] - distance - half };
    return this.findRoom(item, [toWorld(center, local)]);
  }

  private scatter(item: LayoutItem, area: "background" | "left" | "right" | "all"): Position {
    const areas = SCATTER[this.surroundings.environment];
    const rand = this.random(item);
    const choices = area === "all" ? [areas.background, areas.left, areas.right] : [areas[area]];
    const { street } = this.surroundings;
    const chosen = choices[item.copy % choices.length]!;
    // A street goes through the usual places, so things go behind its far pavement instead.
    const { fenced, areas: limits } = this.surroundings;
    const places: Area = fenced
      ? {
          minX: Math.max(chosen.minX, limits.props.minX + 0.8),
          maxX: Math.min(chosen.maxX, limits.props.maxX - 0.8),
          minZ: limits.props.minZ + 0.5,
          maxZ: Math.max(chosen.maxZ, -5.5),
        }
      : street === "none"
        ? chosen
        : { ...chosen, minZ: -27, maxZ: BEHIND_STREET };
    const { minX, maxX, minZ: farthest, maxZ } = places;
    // Some places are less deep. A beach stops at the sea, for example.
    const minZ = Math.max(farthest, this.surroundings.areas.props.minZ);
    const options = Array.from({ length: 60 }, () => ({
      x: minX + rand() * (maxX - minX),
      z: minZ + rand() * (maxZ - minZ),
    })).filter((place) => !isOnStreet(street, place, 2.2));
    return this.findRoom(item, options, false);
  }

  // --- Finding room -------------------------------------------------------------------------

  /** Uses the first option that has enough room. If none do, it tries close to them. */
  private findRoom(item: LayoutItem, options: Position[], nudge = true): Position {
    const nearby = nudge
      ? options.slice(0, 5).flatMap(({ x, z }) =>
          [0.5, 1, 1.5, 2, 3].flatMap((distance) =>
            [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({
              x: x + Math.sin((i * Math.PI) / 4) * distance,
              z: z + Math.cos((i * Math.PI) / 4) * distance,
            })),
          ),
        )
      : [];
    const found = [...options, ...nearby].find((option) => this.hasRoom(item, option));
    if (found) return found;
    this.warn(item.path, `There isn't enough room for "${item.id}" here, so it may overlap.`);
    return options[0]!;
  }

  private hasRoom(item: LayoutItem, { x, z }: Position): boolean {
    const { people, props } = this.surroundings.areas;
    const area = item.kind === "prop" ? props : people;
    if (x < area.minX || x > area.maxX || z < area.minZ || z > area.maxZ) return false;
    const yaw = typeof item.facing === "number" ? (item.facing * Math.PI) / 180 : 0;
    const shape: Footprint = { x, z, yaw, bounds: item.bounds };
    for (const [id, placed] of this.placed) {
      const other = this.items.get(id)!;
      // Spots don't take up space. Neither do flat things, such as roads and flowers.
      if (other.kind === "spot" || !other.obstacle || placed.y > 0) continue;
      if (/^(held_by|seated_on|in_vehicle)$/.test(other.place.type)) continue;
      const taken: Footprint = { ...placed, bounds: other.bounds };
      const people = item.kind !== "prop" && other.kind === "actor";
      if (item.obstacle ? overlap(shape, taken, people ? 0.15 : 0.1) : covers(taken, shape)) {
        return false;
      }
    }
    return true;
  }

  // --- Helpers ------------------------------------------------------------------------------

  private find(id: string, path: Issue["path"], kind?: "spot"): LayoutItem | undefined {
    const item = this.items.get(id);
    if (item && (!kind || item.kind === kind)) return item;
    const known = this.all.filter((i) => !kind || i.kind === kind).map((i) => i.id);
    const hint = didYouMean(id, known) || (known.length ? ` Known: ${known.join(", ")}` : "");
    this.error(path, `There is no ${kind ?? "character, object or spot"} called "${id}".${hint}`);
    return undefined;
  }

  private count(target: string): number {
    const index = this.used.get(target) ?? 0;
    this.used.set(target, index + 1);
    return index;
  }

  private random(item: LayoutItem): () => number {
    return random(hashText(`${item.id} ${this.surroundings.seed}`));
  }

  private error(path: Issue["path"], message: string): void {
    this.surroundings.report("error", path, message);
  }

  private warn(path: Issue["path"], message: string): void {
    this.surroundings.report("warning", path, message);
  }
}

const pick = ({ x, z }: Position): Position => ({ x, z });

function isExact({ type }: Placement): boolean {
  return type === "center" || type === "at" || type === "at_spot";
}

/** How far a footprint reaches from its centre in one direction. */
function extent({ yaw, bounds: { min, max } }: Footprint, angle: number): number {
  const local = angle - yaw;
  const [x, z] = [Math.sin(local), Math.cos(local)];
  return Math.max(min[0] * x, max[0] * x) + Math.max(min[2] * z, max[2] * z);
}

function shuffle<T>(list: T[], rand: () => number): T[] {
  return list
    .map((value) => ({ value, order: rand() }))
    .sort((a, b) => a.order - b.order)
    .map(({ value }) => value);
}

/** Where things can go on top of an object. Seats count, and not the backs of chairs. */
export function surface(
  { bounds, attach }: Pick<LayoutItem, "bounds" | "attach">,
  item: Bounds,
): { y: number; spots: Position[] } {
  const { seat } = attach;
  if (seat) return { y: seat[1], spots: [{ x: seat[0], z: seat[2] }] };
  const width = bounds.max[0] - bounds.min[0];
  const each = item.max[0] - item.min[0] + 0.1;
  const count = Math.max(1, Math.floor(width / each));
  const middle = (bounds.min[0] + bounds.max[0]) / 2;
  const spots = Array.from({ length: count }, (_, i) => ({
    x: middle + (i % 2 === 0 ? -1 : 1) * Math.ceil(i / 2) * each,
    z: (bounds.min[2] + bounds.max[2]) / 2,
  })).filter(
    ({ x }) => x - each / 2 >= bounds.min[0] - 0.06 && x + each / 2 <= bounds.max[0] + 0.06,
  );
  return {
    y: bounds.max[1],
    spots: spots.length > 0 ? spots : [{ x: middle, z: 0 }],
  };
}
