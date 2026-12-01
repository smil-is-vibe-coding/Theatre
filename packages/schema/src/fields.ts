import { z } from "zod";
import { ScriptSchema } from "./script";

/*
 * Describes every field that a script can have, in a short form that people and language models can
 * read. It's made from the schema, so the two can't disagree.
 */

/** The parts of JSON Schema that the script's schema uses. */
interface Node {
  $ref?: string;
  type?: string;
  const?: unknown;
  enum?: unknown[];
  pattern?: string;
  minimum?: number;
  exclusiveMinimum?: number;
  maximum?: number;
  maxLength?: number;
  properties?: Record<string, Node>;
  required?: string[];
  items?: Node | false;
  prefixItems?: Node[];
  anyOf?: Node[];
  oneOf?: Node[];
  allOf?: Node[];
}

const options = (node: Node | undefined): Node[] => node?.oneOf ?? node?.anyOf ?? [];
/** Anything beyond this is only there because JSON can't store larger whole numbers. */
const HUGE = 1e9;

function describe(node: Node): string {
  if (node.const !== undefined) return JSON.stringify(node.const);
  if (node.enum) return node.enum.map((value) => JSON.stringify(value)).join(" | ");
  const choices = options(node);
  if (choices.length > 0) return [...new Set(choices.map(describe))].join(" | ");
  if (node.allOf) return node.allOf.map(describe).join(" & ");
  if (node.properties) return describeObject(node);
  if (node.prefixItems) return `[${node.prefixItems.map(describe).join(", ")}]`;
  if (node.type === "array") return `[${node.items ? describe(node.items) : ""}, ...]`;
  if (node.type === "boolean") return "true | false";
  if (node.type === "string") {
    if (node.pattern?.startsWith("^[A-Za-z0-9_-]+")) return "id";
    return node.maxLength ? `text (up to ${node.maxLength} characters)` : "text";
  }
  if (node.type === "number" || node.type === "integer") {
    const kind = node.type === "integer" ? "whole number" : "number";
    const low = node.minimum ?? node.exclusiveMinimum ?? -Infinity;
    const high = node.maximum ?? Infinity;
    const above = node.exclusiveMinimum !== undefined && node.minimum === undefined;
    if (low > -HUGE && high < HUGE) return `${kind} ${above ? "above " : ""}${low} to ${high}`;
    if (low > -HUGE) return above ? `${kind} above ${low}` : `${kind}, at least ${low}`;
    return high < HUGE ? `${kind}, at most ${high}` : kind;
  }
  return "any";
}

function describeObject({ properties = {}, required = [] }: Node, hide: string[] = []): string {
  const fields = Object.entries(properties)
    .filter(([name]) => !hide.includes(name))
    .map(([name, field]) => `"${name}"${required.includes(name) ? "" : "?"}: ${describe(field)}`);
  return `{${fields.join(", ")}}`;
}

const list = (nodes: Node[], hide?: string[]) =>
  nodes.map((node) => `- ${describeObject(node, hide)}`).join("\n");

/** Describes everything in a script, with only the actions that can be used. */
export function describeFields(supported: readonly string[]): {
  script: string;
  places: string;
  cameras: string;
  actions: string;
} {
  const schema = z.toJSONSchema(ScriptSchema, {
    io: "input",
    unrepresentable: "any",
    reused: "inline",
  }) as Node;
  const root = schema.properties!;
  const itemOf = (node: Node | undefined) => (node?.items || {}) as Node;
  const entity = itemOf(root.entities);
  const shot = itemOf(root.shots);

  const actions = options(itemOf(shot.properties!.actions)).flatMap((action): Node[] => {
    const name = String(action.properties?.do?.const);
    if (!supported.includes(name)) return [];
    if (name === "drop") {
      // People use "place_on" to put something on something else.
      const { target: _, ...properties } = action.properties!;
      return [{ ...action, properties }];
    }
    if (name !== "effect") return [action];
    // The schema also has some that can't be shown yet.
    const type: Node = { enum: ["smoke", "sparkle", "explosion_cartoon"] };
    return [{ ...action, properties: { ...action.properties, type } }];
  });
  const cameras = options(shot.properties!.camera);
  const shotFields = { ...shot.properties, transition: { enum: ["cut", "fade"] } as Node };
  return {
    script: [
      `- The scene: {"version": 1, "meta": {...}, "world"?: {...}, "audio"?: {...}, ` +
        `"subtitles"?: {...}, "narrator"?, "spots"?: [...], "entities"?: [...], "shots": [...]}`,
      `- "meta": ${describe(root.meta!)}`,
      `- "audio": ${describe(root.audio!)}`,
      `- "subtitles": ${describe(root.subtitles!)}`,
      `- "narrator": ${describe(root.narrator!)}`,
      `- Each spot: {"id": id, "relation": one of the places below}`,
      `- Each entity: ${describeObject(entity, ["place"])}, and also "place": one of the places below`,
      `- Each shot: ${describeObject({ ...shot, properties: shotFields }, ["camera", "actions"])}, ` +
        `and also "camera"?: one of the cameras below, and "actions"?: [...]`,
    ].join("\n"),
    places: list(options(entity.properties!.place)),
    cameras: [
      `Every camera can also have "move"?: ${describe(cameras[0]!.properties!.move!)}, and "hold"?: ` +
        `true | false. "hold" stays on this view, even if someone speaks or walks outside it.`,
      "",
      list(cameras, ["move", "hold"]),
    ].join("\n"),
    actions: list(actions, ["t", "parallel"]),
  };
}
