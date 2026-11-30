import { blocks, covers, overlap, type Footprint, type Position } from "./footprint";
import type { Area } from "./layout";
import { columnsAt } from "./voxels";
import { firstStay, heightAt, positionAt, propAt, sampleTimeline, type Timeline } from "./timeline";

/** Things shorter than this don't hide anyone's face. */
const BLOCKING_HEIGHT = 1.1;
/** Closer than this, two people would overlap. A hug is a little farther apart. */
const BUMP = 0.34;

/** How far vehicles can go outdoors. */
const ROADS: Area = { minX: -60, maxX: 60, minZ: -60, maxZ: 16 };

const secs = (t: number) => `${Number(t.toFixed(2))}s`;

interface Options {
  areas: { people: Area; props: Area };
  /** Pairs of people and objects that are meant to touch, as "actor prop". */
  contacts: ReadonlySet<string>;
  /** Reports a problem with an entity. */
  warn(id: string, message: string): void;
}

/** Looks for things that would play but look wrong. Each one is reported once. */
export function checkStaging(timeline: Timeline, { areas, contacts, warn }: Options): void {
  const { actors, props, duration, shots } = timeline;
  const reported = new Set<string>();
  const once = (key: string, id: string, message: string) => {
    if (reported.has(key)) return;
    reported.add(key);
    warn(id, message);
  };
  const checkArea = (id: string, { x, z }: Position, area: Area, when: string) => {
    if (x >= area.minX && x <= area.maxX && z >= area.minZ && z <= area.maxZ) return;
    once(
      `${id} area`,
      id,
      `${id} is outside the set${when}. Keep x between ${area.minX} and ${area.maxX}, ` +
        `and z between ${area.minZ} and ${area.maxZ}.`,
    );
  };

  // Things that get picked up move around, so only check the ones that stay put.
  const obstacles = props
    .filter((prop) => prop.obstacle && prop.history.length === 1 && firstStay(prop).y === 0)
    .map((prop): Footprint & { id: string; plan: typeof prop } => ({
      plan: prop,
      ...firstStay(prop),
      id: prop.id,
      bounds: prop.bounds,
    }));
  for (const prop of props) checkArea(prop.id, firstStay(prop), areas.props, "");
  obstacles.forEach((a, i) => {
    for (const b of obstacles.slice(i + 1)) {
      if (overlap(a, b)) once(`${a.id} ${b.id}`, b.id, `${b.id} overlaps ${a.id}.`);
    }
  });

  for (let t = 0; t <= duration; t += 0.1) {
    const positions = actors.map((actor) => positionAt(actor, t));
    const columns = timeline.blocks.length > 0 ? columnsAt(timeline.blocks, t) : [];
    actors.forEach(({ id }, i) => {
      const a = positions[i]!;
      // Vehicles can go much farther than people can walk, and even out of sight.
      const riding = actors[i]!.rides.some((ride) => t >= ride.start && t <= ride.end);
      const area = !riding
        ? areas.people
        : timeline.world.environment === "outdoor"
          ? ROADS
          : areas.props;
      checkArea(id, a, area, ` at ${secs(t)}`);
      for (const prop of obstacles) {
        if (contacts.has(`${id} ${prop.id}`) || !covers(prop, a, 0.1)) continue;
        // People can walk through an open door.
        if (Math.abs(propAt(prop.plan, t).open) > 0.5) continue;
        once(`${id} ${prop.id}`, id, `${id} walks into ${prop.id} at ${secs(t)}.`);
      }
      const { world } = timeline;
      if (!riding && world.environment === "outdoor" && world.ground === "water") {
        once(
          `${id} water`,
          id,
          `${id} is standing on water at ${secs(t)}. Put them in a boat, or use another ground.`,
        );
      }
      const block = columns.find(({ x, z, base, top }) => {
        // Someone who has climbed up can be on top of blocks, but not inside them.
        const feet = heightAt(actors[i]!, t);
        if (base >= feet + 1.5 || top <= feet + 0.1) return false;
        return Math.hypot(a.x - x, a.z - z) < 0.45;
      });
      if (block) once(`${id} blocks`, id, `${id} walks into a block at ${secs(t)}.`);
      for (let j = i + 1; j < actors.length; j++) {
        const b = positions[j]!;
        const shared = actors[i]!.rides.some((ride) => {
          return actors[j]!.rides.some(({ vehicle }) => vehicle === ride.vehicle);
        });
        if (shared && riding) continue;
        const size = (actors[i]!.body.scale + actors[j]!.body.scale) / 2;
        if (Math.hypot(a.x - b.x, a.z - b.z) > BUMP * size) continue;
        if (Math.abs(heightAt(actors[i]!, t) - heightAt(actors[j]!, t)) > 1.5) continue;
        const other = actors[j]!.id;
        once(`${id} ${other}`, other, `${other} bumps into ${id} at ${secs(t)}.`);
      }
    });
  }

  const tall = obstacles.filter((prop) => prop.bounds.max[1] > BLOCKING_HEIGHT);
  for (const cut of shots.flatMap((shot) => shot.cuts)) {
    const t = (cut.start + cut.end) / 2;
    const { position } = sampleTimeline(timeline, t).camera;
    // From high up, the camera can see over things.
    if (position[1] > 3) continue;
    for (const actor of actors) {
      // Only matters for the people who are meant to be in the picture.
      if (!cut.people.includes(actor.id)) continue;
      const place = positionAt(actor, t);
      const blocker = tall.find(
        (prop) =>
          !contacts.has(`${actor.id} ${prop.id}`) &&
          blocks(prop, { x: position[0], z: position[2] }, place),
      );
      if (!blocker) continue;
      once(
        `${blocker.id} view`,
        blocker.id,
        `${blocker.id} hides ${actor.id} from the camera at ${secs(t)}. ` +
          `Move it to the side, or behind everyone (a smaller z).`,
      );
    }
  }
}
