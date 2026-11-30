import { CATALOG, HUMANOID_CLIPS, resolveModel } from "@theatre/assets";
import { COLORS, FACES, MAX_DURATION, PACKS, SFX, TOUCH_POINTS, VOICES } from "@theatre/schema";
import { AREAS, GROUNDS, SKIES, WEATHER } from "./compile";
import { ridesIn } from "./layout";
import { BACKDROPS, ROOM_NAMES, ROOMS, streetSpots } from "./places";
import { gestureNames, SUPPORTED } from "./schedule";
import { BIOMES, BLOCKS, STRUCTURES, STRUCTURE_SIZES } from "./voxels";

/**
 * Describes everything a script can use so far, as compact text for a language model. It is
 * built from the same data that checks scripts, so the two can't disagree.
 */
export function describeVocabulary(): string {
  const clips = gestureNames().map((name) => {
    const { duration, loop, legs } = HUMANOID_CLIPS[name]!;
    return `${name} (${duration}s${loop ? ", loopable" : ""}${legs ? ", standing only" : ""})`;
  });

  const groups = new Map<string, string[]>();
  for (const { id, category, packs, attach } of CATALOG.values()) {
    const { bounds, parts, loose, turning, travel } = resolveModel(id, undefined)!;
    const { min, max } = bounds;
    const [w, h, d] = [0, 1, 2].map((i) => Number((max[i]! - min[i]!).toFixed(1)));
    const where = packs === "all" ? "" : ` only:${packs.join("+")}`;
    const seats = Object.keys(attach).filter((name) => name.startsWith("seat")).length;
    const spots = Object.keys(attach).filter(
      (name) => !/^(seat|grip|top|bottom|floor|string)/.test(name),
    );
    const rides = ridesIn(attach);
    const extra =
      (seats > 0 && category !== "vehicle" ? ` seats:${seats}` : "") +
      (spots.includes("keyboard") ? " keyboard" : "") +
      (rides.length > 0 ? ` rides:${rides.length}` : "") +
      (turning !== undefined
        ? { road: " drives", water: " sails", rails: " rails", air: " flies" }[travel]
        : "") +
      (attach.top ? " climbs" : "") +
      (attach.string ? " fly_kite" : "") +
      (loose ? " loose" : "") +
      (parts.some(({ hinge }) => hinge && !hinge.seat) ? " opens" : "") +
      (category === "building" ? ` spots:${spots.join("+")}` : "");
    const entry = `${id} ${w}x${h}x${d}${extra}${where}`;
    groups.set(category, [...(groups.get(category) ?? []), entry]);
  }
  const areas = Object.entries(AREAS).map(
    ([name, { people, props }]) =>
      `${name}: characters x ${people.minX}..${people.maxX}, z ${people.minZ}..${people.maxZ}; ` +
      `objects x ${props.minX}..${props.maxX}, z ${props.minZ}..${props.maxZ}`,
  );

  return [
    `Actions: ${SUPPORTED.join(", ")}`,
    `Clips for "play": ${clips.join(", ")}`,
    `Faces for "emote": ${FACES.join(", ")}`,
    `Points for "reach": ${TOUCH_POINTS.join(", ")}`,
    `Voices: ${Object.entries(VOICES)
      .map(([name, description]) => `${name} (${description.toLowerCase()})`)
      .join(", ")}`,
    `Sounds for "sfx": ${SFX.join(", ")}`,
    `Colors (or any "#rrggbb"): ${Object.keys(COLORS).join(", ")}`,
    `Packs (visual styles): ${PACKS.join(", ")}`,
    `Grounds: ${GROUNDS.join(", ")}`,
    `Skies: ${SKIES.join(", ")}`,
    `Weather (outdoors only): ${WEATHER.join(", ")}`,
    `Biomes for worlds made of blocks: ${BIOMES.join(", ")}`,
    `Blocks: ${Object.keys(BLOCKS).join(", ")}`,
    `Buildings for "build", with their usual width, height and depth: ${STRUCTURES.map(
      (name) => `${name} ${STRUCTURE_SIZES[name].join("x")}`,
    ).join(", ")}`,
    `Streets: straight (${Object.keys(streetSpots("straight")).join(", ")}) or crossroads ` +
      `(also ${Object.keys(streetSpots("crossroads")).slice(4).join(", ")}). The names in ` +
      `brackets are spots that each one adds.`,
    `Backdrops (outdoors only): ${BACKDROPS.join(", ")}`,
    "Rooms (indoors only), and what each one already has along its back wall:",
    ...ROOM_NAMES.map((name) => `- ${name}: ${ROOMS[name].has}`),
    `Longest video: ${MAX_DURATION}s`,
    "Where things can be placed:",
    ...areas.map((area) => `- ${area}`),
    "Object archetypes, with width x height x depth in meters. " +
      '"only:" lists the packs that have it. With no pack, every archetype is available:',
    ...[...groups].map(([category, entries]) => `- ${category}: ${entries.join("; ")}`),
  ].join("\n");
}
