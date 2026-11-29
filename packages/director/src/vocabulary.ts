import { CATALOG, HUMANOID_CLIPS, resolveModel } from "@theatre/assets";
import { COLORS, MAX_DURATION, PACKS, SFX } from "@theatre/schema";
import { AREAS, GROUNDS, SKIES, SUPPORTED } from "./compile";

/**
 * Describes everything a script can use so far, as compact text for a language model. It is
 * built from the same data that checks scripts, so the two can't disagree.
 */
export function describeVocabulary(): string {
  const clips = Object.entries(HUMANOID_CLIPS)
    .filter(([, info]) => info.strideLength === undefined)
    .map(([name, info]) => `${name} (${info.duration}s${info.loop ? ", loopable" : ""})`);

  const groups = new Map<string, string[]>();
  for (const { id, category, packs } of CATALOG.values()) {
    const { min, max } = resolveModel(id, undefined)!.bounds;
    const [w, h, d] = [0, 1, 2].map((i) => Number((max[i]! - min[i]!).toFixed(1)));
    const where = packs === "all" ? "" : ` only:${packs.join("+")}`;
    const entry = `${id} ${w}x${h}x${d}${where}`;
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
    `Sounds for "sfx": ${SFX.join(", ")}`,
    `Colors (or any "#rrggbb"): ${Object.keys(COLORS).join(", ")}`,
    `Packs (visual styles): ${PACKS.join(", ")}`,
    `Grounds: ${GROUNDS.join(", ")}`,
    `Skies: ${SKIES.join(", ")}`,
    `Longest video: ${MAX_DURATION}s`,
    "Where things can be placed:",
    ...areas.map((area) => `- ${area}`),
    "Object archetypes, with width x height x depth in meters. " +
      '"only:" lists the packs that have it. With no pack, every archetype is available:',
    ...[...groups].map(([category, entries]) => `- ${category}: ${entries.join("; ")}`),
  ].join("\n");
}
