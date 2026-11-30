import type { World } from "./timeline";

/** Every room is the same size, in meters. The engine builds it, and the camera stays inside. */
export const ROOM = { halfWidth: 5.6, back: -4, front: 16, height: 3.5 };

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
  stage: { label: "Theatre stage", world: { environment: "stage" }, details: "only a few objects" },
};
