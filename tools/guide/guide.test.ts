import { readFileSync } from "node:fs";
import { compileText, SUPPORTED_ACTIONS } from "@theatre/director";
import { CAMERA_TYPES, PLACEMENT_TYPES } from "@theatre/schema";
import { expect, it } from "vitest";
import { buildGuide } from "./guide";

const guide = buildGuide();
const section = (from: string, to: string) =>
  guide.slice(guide.indexOf(`\n${from}\n`), guide.indexOf(`\n${to}\n`));

it("lists every action, camera and place that works, and nothing else", () => {
  const names = (text: string, key: string) =>
    [...text.matchAll(new RegExp(`^- \\{"${key}": "(\\w+)"`, "gm"))].map((match) => match[1]!);
  const actions = section("## Actions", "# Format");
  const cameras = section("## Cameras", "## Actions");
  const places = section('## "place", and the "relation" of a spot', "## Cameras");
  expect(names(actions, "do").sort()).toEqual([...SUPPORTED_ACTIONS].sort());
  expect(names(cameras, "type").sort()).toEqual([...CAMERA_TYPES].sort());
  expect(names(places, "type").sort()).toEqual([...PLACEMENT_TYPES].sort());
});

it("has real limits, and no gaps left to fill in", () => {
  expect(guide).toContain('"text": text (up to 300 characters)');
  expect(guide).toContain('"pace"?: number 0.8 to 1.25');
  for (const bad of ["{{", "undefined", "9007199254740991", "[object", ": any,", ": any}"]) {
    expect(guide).not.toContain(bad);
  }
  // These are in the schema, but can't be used yet.
  for (const bad of ['"speed_lines"', '"dissolve"', '"do": "fight"']) {
    expect(section("# Every field", "# Format")).not.toContain(bad);
  }
});

it("says what can be picked up", () => {
  const carry = /- \*\*Pick up\*\*: (.+)/.exec(guide)![1]!.split(", ");
  expect(carry).toEqual(expect.arrayContaining(["ball", "tool_hammer", "kite"]));
  expect(carry).not.toContain("crate");
});

it("has an example that works, without any warnings", () => {
  const file = new URL("../../examples/gemini-example.json", import.meta.url);
  const example = readFileSync(file, "utf8");
  expect(compileText(example).issues).toEqual([]);
  expect(guide).toContain(example.trim());
});
