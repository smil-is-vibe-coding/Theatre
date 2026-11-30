import type { Position, Street, World } from "./timeline";

/** Every room is the same size, in meters. The engine builds it, and the camera stays inside. */
export const ROOM = { halfWidth: 5.6, back: -4, front: 16, height: 3.5 };

/**
 * The street goes from side to side, and crossroads have a second one from back to front. The
 * engine draws them, and vehicles drive on them. Sizes are in meters.
 */
export const STREET = {
  /** The middle of the main street, and of the one that crosses it. */
  z: -6,
  crossX: 6,
  halfWidth: 3.5,
  /** From the middle of the road to the middle of a lane. */
  lane: 1.65,
  length: 60,
  /** How far the crossing street comes toward the audience. */
  front: 15,
  pavement: 2.8,
};

/**
 * The street's lamps and traffic lights. The engine draws them, people walk around them, and
 * cameras keep them out of the way.
 */
export function streetPosts(
  street: Street,
): (Position & { kind: "lamp" | "light"; height: number })[] {
  if (street === "none") return [];
  const { z, crossX, halfWidth, pavement } = STREET;
  const crossing = street === "crossroads";
  const back = z - halfWidth - pavement + 0.2;
  const lamps = [-27, -18, -9, 0, 9, 18, 27]
    .filter((x) => !crossing || Math.abs(x - crossX) > halfWidth + 1)
    .map((x) => ({ x, z: back, kind: "lamp", height: 4.2 }) as const);
  const lights = [-1, 1].map((side) => {
    const corner = { x: crossX + side * (halfWidth + 0.4), z: z - halfWidth - 0.4 };
    return { ...corner, kind: "light", height: 3.9 } as const;
  });
  return crossing ? [...lamps, ...lights] : lamps;
}

/** Whether a point is on the road or within a margin of it. */
export function isOnStreet(street: Street, { x, z }: Position, margin = 0): boolean {
  const reach = STREET.halfWidth + margin;
  if (street !== "none" && Math.abs(z - STREET.z) < reach) return true;
  return street === "crossroads" && Math.abs(x - STREET.crossX) < reach;
}

/** Places to drive to or meet at. Each street adds its own, unless the script uses the name. */
export function streetSpots(street: Street): Record<string, Position> {
  const { z, crossX, halfWidth, lane } = STREET;
  const pavement = z + halfWidth + 1.3;
  const main = {
    street_left: { x: -18, z },
    street_right: { x: 18, z },
    pavement: { x: 0, z: pavement },
    far_pavement: { x: 0, z: z - halfWidth - 1.3 },
  };
  if (street === "none") return {};
  if (street === "straight") return main;
  return {
    ...main,
    junction: { x: crossX, z: z + lane },
    cross_back: { x: crossX, z: -24 },
    cross_front: { x: crossX, z: 6 },
  };
}

type Indoors = Extract<World, { environment: "indoor" }>;

/** The rooms, what their floors sound like, and what they already have. */
export const ROOMS: Record<Indoors["room"], { ground: Indoors["ground"]; has: string }> = {
  cafe: { ground: "wood", has: "a counter, cups, a menu board, a window and hanging lamps" },
  classroom: { ground: "wood", has: "a blackboard, a clock, posters, books and a window" },
  office: { ground: "wood", has: "windows with a city view, a whiteboard, cabinets and a plant" },
  living_room: { ground: "wood", has: "a window, curtains, a painting, a bookcase and a rug" },
  bedroom: { ground: "wood", has: "a window, curtains, pictures, fairy lights and a rug" },
  kitchen: { ground: "stone", has: "counters, a sink, cupboards, a fridge and a window" },
  library: { ground: "wood", has: "walls of books, a ladder and warm lamps" },
};
export const ROOM_NAMES = Object.keys(ROOMS) as Indoors["room"][];

export const BACKDROPS = ["none", "hills", "mountains", "forest", "city", "sea"] as const;

/** A place to choose for a new video. Its world must match, except for the sky. */
export interface PlaceChoice {
  label: string;
  world: {
    environment: World["environment"];
    room?: Indoors["room"];
    ground?: string;
    backdrop?: (typeof BACKDROPS)[number];
    street?: string;
    biome?: string;
  };
  /** What to add, for the AI. */
  details: string;
}

const room = (label: string, name: Indoors["room"], details: string): PlaceChoice => ({
  label,
  world: { environment: "indoor", room: name },
  details,
});

const outdoors = (
  label: string,
  ground: string,
  backdrop: (typeof BACKDROPS)[number],
  details: string,
): PlaceChoice => ({ label, world: { environment: "outdoor", ground, backdrop }, details });

const blocks = (label: string, biome: string): PlaceChoice => ({
  label,
  world: { environment: "outdoor", biome },
  details: "something to build, and a few objects such as a chest, a crate or an animal",
});

/** The places in the studio's menu. The server also suggests some of them to the AI. */
export const PLACES: Record<string, PlaceChoice> = {
  cafe: room("Café", "cafe", "a small table, chairs or stools, mugs and flowers"),
  classroom: room("Classroom", "classroom", "a desk, chairs and books"),
  office: room("Office", "office", "a desk, chairs, a computer or laptop and a lamp"),
  living_room: room("Living room", "living_room", "a sofa, a floor lamp and a small table"),
  bedroom: room("Bedroom", "bedroom", "a bed, a lamp and a few personal things"),
  kitchen: room("Kitchen", "kitchen", "a table, chairs, plates and food"),
  library: room("Library", "library", "a desk, chairs, books and a lamp"),
  park: outdoors("Park", "grass", "hills", "a bench, trees, bushes and flowers"),
  beach: outdoors("Beach", "sand", "sea", "palm trees, rocks, and a ball or umbrella"),
  city: outdoors(
    "City street",
    "stone",
    "city",
    "street lamps, a bench, a bin, and a shop or cafe",
  ),
  street: {
    label: "City road",
    world: { environment: "outdoor", ground: "stone", backdrop: "city", street: "crossroads" },
    details: "a car or two on the street, street lamps, a bench, traffic and a crowd",
  },
  mountains: outdoors("Mountains", "grass", "mountains", "rocks, pine trees, flowers and a fence"),
  forest: outdoors("Forest", "dirt", "forest", "trees, mushrooms, bushes, logs and rocks"),
  snow: outdoors("Snowy mountains", "snow", "mountains", "pine trees, rocks, and a lantern"),
  desert: outdoors("Desert", "sand", "hills", "cactuses, rocks, and a barrel or crate"),
  village: outdoors(
    "Village",
    "grass",
    "hills",
    "small houses, a well, a fence, barrels and trees",
  ),
  campsite: outdoors("Campsite", "dirt", "forest", "a tent, a campfire, logs to sit on and trees"),
  blocks_plains: blocks("Block meadow", "plains"),
  blocks_forest: blocks("Block forest", "forest"),
  blocks_desert: blocks("Block desert", "desert"),
  blocks_snow: blocks("Block mountains", "snow"),
  blocks_ocean: blocks("Block beach", "ocean"),
  blocks_cave: blocks("Block cave", "cave"),
  stage: { label: "Theatre stage", world: { environment: "stage" }, details: "only a few objects" },
};
