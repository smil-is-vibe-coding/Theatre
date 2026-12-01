import { CATALOG, resolveModel, type Category } from "@theatre/assets";
import type { Pack } from "@theatre/schema";
import { seatsOf } from "./layout";
import { isCarryable, isKickable, type SUPPORTED } from "./schedule";

/*
 * What people can use in their videos, for the studio. Like the AI's vocabulary, it uses the same
 * data and checks as the director, so it's always up to date.
 */

/** What people can do with an object. */
export const USES = {
  carry: "Pick up",
  physics: "Physics",
  kick: "Kick",
  sit: "Sit on",
  open: "Open",
  drive: "Drive",
  sail: "Sail",
  fly: "Fly",
  rails: "Drive on rails",
  climb: "Climb",
  kite: "Fly on a string",
  type: "Type on",
  pages: "Turn its pages",
} as const;
export type Use = keyof typeof USES;

export interface GuideObject {
  /** Its name in scripts. */
  id: string;
  label: string;
  category: Category;
  uses: Use[];
}

/** Words that describe what comes after them, such as "house_small" for a small house. */
const KINDS = /^(tree|house|rock|box|car|boat|plane|block|cup)_(.+)$/;

/** Better names for ids whose words are in an unusual order, or that would share a name. */
const NAMES: Readonly<Record<string, string>> = {
  lamp_floor: "floor lamp",
  sword_generic: "plain sword",
  tool_hammer: "hammer",
  tool_pickaxe: "metal pickaxe",
  tool_axe: "metal axe",
  food_item: "snack",
  water_plane: "flat pool of water",
  bridge_small: "small bridge",
  shrine_small: "small shrine",
  bicycle_city: "city bicycle",
  boat_speed: "speedboat",
  train_car: "train carriage",
  palm_tree_street: "street palm tree",
  kitchen_modern: "modern kitchen",
  forest_dense: "dense forest",
  block_wood_log: "wood log block",
  block_obsidian_dark: "dark obsidian block",
  block_ore_coal: "coal ore block",
  block_ore_iron: "iron ore block",
  block_ore_gold: "gold ore block",
  block_ore_gem: "gem ore block",
  plate_flat: "flat plate",
  platform_static: "still platform",
  platform_moving: "striped platform",
  kill_brick: "glowing red pad",
  gem_pickup: "gem",
  road_straight: "straight road",
  road_curve: "curved road",
  road_intersection: "crossroads",
  road_t_junction: "T junction road",
};

/** Turns an id into a name, such as "tree_oak" into "Oak tree". */
export function labelFor(id: string): string {
  const name = (Object.hasOwn(NAMES, id) ? NAMES[id]! : id)
    .replace(/^mob_/, "")
    .replace(/^room_(.+)$/, (_, kind: string) => (kind.endsWith("room") ? kind : `${kind} room`))
    .replace(/_generic$/, "")
    .replace(/_jp$/, "_(japanese)")
    .replace(KINDS, "$2 $1")
    .replace(/_/g, " ")
    .replace("(japanese)", "(Japanese)")
    .replace(/\b(atm|tnt|tv|suv)\b/g, (word) => word.toUpperCase());
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** Every object in a style. Without a style, that's all of them. */
export function listObjects(pack?: Pack): GuideObject[] {
  return [...CATALOG.values()]
    .filter(({ packs }) => pack === undefined || packs === "all" || packs.includes(pack))
    .map(({ id, category }) => {
      const { parts, bounds, attach, loose, turning, travel } = resolveModel(id, pack)!;
      const can: Record<Use, boolean> = {
        carry: isCarryable({ bounds, attach }),
        physics: loose,
        kick: isKickable({ bounds, loose }),
        sit: category !== "vehicle" && seatsOf(attach).length > 0,
        open: parts.some(({ hinge }) => hinge && hinge.seat === undefined),
        drive: turning !== undefined && travel === "road",
        sail: turning !== undefined && travel === "water",
        fly: turning !== undefined && travel === "air",
        rails: turning !== undefined && travel === "rails",
        climb: attach.top !== undefined && attach.bottom !== undefined,
        kite: attach.string !== undefined,
        type: attach.keyboard !== undefined,
        pages: parts.some(({ leaf }) => leaf === "page"),
      };
      const uses = (Object.keys(USES) as Use[]).filter((use) => can[use]);
      return { id, label: labelFor(id), category, uses };
    });
}

/** Every action, in groups that are easy to understand. A test checks that none are missing. */
export const ACTION_GROUPS: readonly {
  title: string;
  does: string;
  actions: readonly (typeof SUPPORTED)[number][];
}[] = [
  {
    title: "Move around",
    does: "Walk, run, follow someone, and go around things in the way.",
    actions: ["walk_to", "run_to", "follow", "face", "wait"],
  },
  {
    title: "Talk and show feelings",
    does:
      "Speak with subtitles, laugh out loud, change faces, count on their fingers, and use gestures, hand signs " +
      "or exact poses.",
    actions: ["say", "count", "hand_sign", "emote", "look_at", "play", "pose", "relax"],
  },
  {
    title: "Be together",
    does: "Hug, hold hands, shake hands, high-five, or reach out to touch someone.",
    actions: ["hug", "hold_hands", "handshake", "high_five", "reach"],
  },
  {
    title: "Use things",
    does:
      "Sit, carry, put down, give, eat, drink, type, turn the pages of a book, and open or close " +
      "things.",
    actions: [
      ...(["sit_on", "stand_up", "pick_up", "place_on", "drop", "give", "eat", "drink"] as const),
      ...(["read", "type", "open", "close", "interact"] as const),
    ],
  },
  {
    title: "Play and fall over",
    does: "Throw, catch, kick and push things, fly a kite, or get knocked down.",
    actions: ["throw", "kick", "push", "fly_kite", "knock_down"],
  },
  {
    title: "Travel and climb",
    does: "Get in and out of vehicles, drive, sail or fly them, and climb stairs or blocks.",
    actions: ["enter_vehicle", "exit_vehicle", "drive_to", "climb"],
  },
  {
    title: "Build with blocks",
    does: "Place or break one block, or build a whole house, tower, wall, stairs, pyramid or bridge.",
    actions: ["place_block", "break_block", "build"],
  },
  {
    title: "Sound and effects",
    does: "Add sound effects, words on screen, smoke, sparkles or a cartoon explosion.",
    actions: ["sfx", "show_text", "effect"],
  },
];
