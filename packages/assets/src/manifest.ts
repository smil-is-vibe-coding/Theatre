import { COLORS, PACKS, type Pack } from "@theatre/schema";
import { z } from "zod";
import { CATALOG, type Archetype, type Category } from "./catalog";
import { boundsOf, type Bounds, type Part, type Vec3 } from "./parts";

const vec3 = z.tuple([z.number(), z.number(), z.number()]);

/** One model in one pack (PLAN.md section 7). */
export const AssetSchema = z.strictObject({
  id: z.string(),
  archetype: z.string(),
  pack: z.enum(PACKS),
  rig: z.enum(["humanoid", "quadruped", "bird", "vehicle", "none"]),
  /** A GLB under assets/packs, or null for a placeholder built in code. */
  file: z.string().nullable(),
  bounds: z.strictObject({ min: vec3, max: vec3 }),
  pivot: z.literal("bottom_center"),
  tags: z.array(z.string()),
  attachPoints: z.record(z.string(), vec3),
  physics: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("none") }),
    z.strictObject({ type: z.literal("static"), collider: z.literal("box") }),
    z.strictObject({
      type: z.literal("dynamic"),
      collider: z.literal("box"),
      /** Kilograms. */
      mass: z.number().positive(),
    }),
  ]),
  navObstacle: z.boolean(),
  variants: z.array(z.string()),
});
export type Asset = z.infer<typeof AssetSchema>;
export const ManifestSchema = z.array(AssetSchema);

/** Small enough to be picked up or knocked over. */
const DYNAMIC = new Set<Category>(["handheld", "item"]);
/** Bigger or heavier things that still move when something hits them. */
const LOOSE_IDS = new Set([
  ..."crate barrel bin stool chair cone plate cup bottle pan lantern candle lamp".split(" "),
  ..."mushroom coin gem_pickup trophy".split(" "),
]);

/** Whether something moves when it's hit. */
export function isLoose({ id, category }: Archetype): boolean {
  return DYNAMIC.has(category) || LOOSE_IDS.has(id);
}

/** How tightly a vehicle can turn, in meters. A train can't turn at all. */
export function turningOf({ id, category, attach }: Archetype): number | undefined {
  if (category !== "vehicle" || !attach.seat_driver) return undefined;
  if (/train/.test(id)) return 0; // it only goes straight
  if (/boat/.test(id)) return 3.5;
  if (/plane|helicopter/.test(id)) return /plane/.test(id) ? 5 : 2;
  if (/bicycle|motorbike/.test(id)) return 1.5;
  return /bus|truck/.test(id) ? 5.5 : id === "kart" ? 2 : 3.2;
}

export type Travel = "road" | "water" | "rails" | "air";

/** What a vehicle moves on or through. */
export function travelOf({ id }: Archetype): Travel {
  if (/plane|helicopter/.test(id)) return "air";
  return /boat/.test(id) ? "water" : /train/.test(id) ? "rails" : "road";
}

/** Flat, or meant to be walked on or into. */
const WALKABLE = new Set<Category>(["road", "room", "set", "platform"]);
const WALKABLE_IDS = new Set(["cloud", "flower_patch", "grass_patch", "water_plane", "gate"]);

/** Sizes that animals come in, as multiples of the normal size. */
const SIZES: Record<string, number> = { small: 0.7, large: 1.3 };

/** Whether walking through something would look wrong. Low things can be stepped over. */
export function isObstacle({ id, category }: Archetype, { max }: Bounds): boolean {
  return max[1] > 0.3 && !DYNAMIC.has(category) && !WALKABLE.has(category) && !WALKABLE_IDS.has(id);
}

export function variantsOf({ category, parts }: Archetype): string[] {
  return [
    ...(category === "animal" ? Object.keys(SIZES) : []),
    ...(parts.some((part) => part.paint) ? Object.keys(COLORS) : []),
  ];
}

function describe(archetype: Archetype, pack: Pack): Asset {
  const bounds = boundsOf(archetype.parts);
  const size = bounds.max.map((max, i) => max - bounds.min[i]!);
  const obstacle = isObstacle(archetype, bounds);
  return {
    id: `${pack}/${archetype.category}/${archetype.id}`,
    archetype: archetype.id,
    pack,
    rig: archetype.rig,
    file: null,
    bounds,
    pivot: "bottom_center",
    tags: [archetype.category, "placeholder"],
    attachPoints: archetype.attach,
    physics: DYNAMIC.has(archetype.category)
      ? {
          type: "dynamic",
          collider: "box",
          // Roughly the density of packed household things, in kg per cubic meter.
          mass: Math.max(0.05, Math.round(size[0]! * size[1]! * size[2]! * 15000) / 100),
        }
      : obstacle
        ? { type: "static", collider: "box" }
        : { type: "none" },
    navObstacle: obstacle,
    variants: variantsOf(archetype),
  };
}

/** Lists every asset. Real models will replace placeholders here as they are made. */
export function buildManifest(): Asset[] {
  return PACKS.flatMap((pack) =>
    [...CATALOG.values()]
      .filter(({ packs }) => packs === "all" || packs.includes(pack))
      .map((archetype) => describe(archetype, pack)),
  );
}

/** Small movements that make things look alive. */
export interface Life {
  /** Where its flame is, and how big it is, where 1 is a campfire. */
  flame?: { at: Vec3; size: number };
  /** Sways in the wind. */
  sways?: boolean;
  /** Petals fall from it. */
  petals?: boolean;
}

function lifeOf({ id, category }: Archetype, parts: readonly Part[], bounds: Bounds): Life {
  const flames = parts.filter((part) => part.flame);
  const biggest = flames.reduce((max, part) => Math.max(max, part.size[1]), 0);
  return {
    flame:
      biggest > 0 ? { at: flames[0]!.at, size: Math.min(1, (biggest / 0.6) ** 1.2) } : undefined,
    sways: (category === "nature" && bounds.max[1] > 0.8 && id !== "cloud") || undefined,
    petals: id === "cherry_blossom_tree" || undefined,
  };
}

export interface ResolvedModel {
  life: Life;
  parts: Part[];
  bounds: Bounds;
  attach: Record<string, Vec3>;
  obstacle: boolean;
  /** Moves when something hits it. */
  loose: boolean;
  /** How tightly it can turn, in meters, if it can be driven. */
  turning?: number;
  travel: Travel;
  /** Explains why a substitute was used, if one was. */
  fallback?: string;
}

/** Stands in for anything that has no model at all. */
const NEUTRAL: Archetype = {
  id: "placeholder",
  category: "outdoor",
  packs: "all",
  rig: "none",
  attach: {},
  parts: [{ shape: "box", size: [1, 1, 1], at: [0, 0.5, 0], color: "#a7a9ac" }],
};

/**
 * Finds the model for an archetype: the pack's own, then the closest one the pack has, then a
 * plain box. The default look isn't a pack, so it can use everything.
 */
export function resolveModel(
  id: string,
  pack: Pack | undefined,
  variant?: string,
): ResolvedModel | undefined {
  const wanted = CATALOG.get(id);
  if (!wanted) return undefined;
  const has = ({ packs }: Archetype) =>
    pack === undefined || packs === "all" || packs.includes(pack);

  let model = wanted;
  let fallback: string | undefined;
  if (!has(wanted)) {
    const similar = wanted.similar ? CATALOG.get(wanted.similar) : undefined;
    model = similar && has(similar) ? similar : NEUTRAL;
    const substitute = model === NEUTRAL ? "a plain box" : `"${model.id}"`;
    fallback = `The ${pack} style has no "${id}", so this uses ${substitute}.`;
  }

  const scale = (variant && SIZES[variant]) || 1;
  const paint = variant && Object.hasOwn(COLORS, variant) ? variant : undefined;
  const resize = (v: Vec3): Vec3 => [v[0] * scale, v[1] * scale, v[2] * scale];
  const parts = model.parts.map((part) => ({
    ...part,
    size: resize(part.size),
    at: resize(part.at),
    ...(part.hinge && { hinge: { ...part.hinge, at: resize(part.hinge.at) } }),
    color: paint && part.paint ? COLORS[paint as keyof typeof COLORS] : part.color,
  }));
  const bounds = boundsOf(parts);
  const attach = Object.fromEntries(
    Object.entries(model.attach).map(([name, point]) => [name, resize(point)]),
  );
  return {
    parts,
    bounds,
    attach,
    obstacle: isObstacle(model, bounds),
    loose: isLoose(model),
    turning: turningOf(model),
    travel: travelOf(model),
    life: lifeOf(model, parts, bounds),
    fallback,
  };
}
