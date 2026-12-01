import { compileText, countText } from "@theatre/director";

type Json = Record<string, unknown>;

/** Each removal can reveal a mistake that depended on it, such as giving something away. */
const MOST_PASSES = 12;
/** Removing more than this much of what happens would leave a different story. */
const MOST_REMOVED = 0.3;

export interface Repair {
  text: string;
  /** How many actions couldn't be fixed, so were removed. */
  removed: number;
}

/**
 * Fixes a script that has mistakes in some of its actions, by changing or removing only those
 * actions. It never removes anything that's said. Returns undefined if that isn't enough.
 *
 * This is a last resort for when a model has run out of tries. In a long script, one small mistake
 * would otherwise waste everything else.
 */
export function repair(text: string): Repair | undefined {
  let script: { shots?: { actions?: Json[]; camera?: unknown; transition?: unknown }[] };
  try {
    script = JSON.parse(text) as typeof script;
  } catch {
    return undefined;
  }
  if (!Array.isArray(script?.shots)) return undefined;
  const total = script.shots.reduce((sum, shot) => sum + (shot?.actions?.length ?? 0), 0);
  let removed = 0;

  for (let pass = 0; pass < MOST_PASSES; pass++) {
    const current = JSON.stringify(script);
    const { timeline, issues } = compileText(current, {}, { timingOnly: true });
    if (timeline) return { text: current, removed };

    let changed = false;
    const broken = new Map<number, Set<number>>();
    for (const { path, message } of issues.filter(({ severity }) => severity === "error")) {
      const [list, shotIndex, part, actionIndex, key] = path;
      const shot = script.shots[Number(shotIndex)];
      if (list !== "shots" || !shot) return undefined;
      if (part === "camera" || part === "transition") {
        // Both have good defaults.
        delete shot[part];
        changed = true;
        continue;
      }
      const action = shot.actions?.[Number(actionIndex)];
      if (part !== "actions" || !action) return undefined;

      const extra = /Unrecognized keys?: (.+)/.exec(message)?.[1]?.match(/[A-Za-z_]+/g) ?? [];
      const unneeded = extra.filter((name) => name in action);
      if (unneeded.length > 0) {
        for (const name of unneeded) delete action[name];
      } else if ((key === "t" || key === "parallel") && key in action) {
        delete action[key];
      } else if (action.do === "say") {
        // Everything else about a line is optional, but what's said and who says it aren't.
        const optional = ["style", "gesture", "voice", "parallel", "t"].find(
          (name) => name === key && name in action,
        );
        if (!optional) return undefined;
        delete action[optional];
      } else if (action.do === "count" && action.aloud !== false) {
        // If they can't use their fingers, such as when their hands are full, they still say it.
        const { actor, from, to, text: custom } = action;
        const isNumber = (n: unknown): n is number => typeof n === "number" && n >= 1 && n <= 10;
        const first = isNumber(from) ? from : 1;
        const last = isNumber(to) ? Math.max(first, to) : first;
        const said = typeof custom === "string" && custom.trim() ? custom : undefined;
        const line = countText({ from: first, to: last, text: said });
        shot.actions![Number(actionIndex)] = { do: "say", actor, text: line };
      } else {
        const found = broken.get(Number(shotIndex)) ?? new Set<number>();
        broken.set(Number(shotIndex), found.add(Number(actionIndex)));
      }
      changed = true;
    }
    for (const [index, actions] of broken) {
      const shot = script.shots[index]!;
      shot.actions = shot.actions!.filter((_, i) => !actions.has(i));
      removed += actions.size;
    }
    if (!changed || removed > total * MOST_REMOVED) return undefined;
  }
  return undefined;
}
