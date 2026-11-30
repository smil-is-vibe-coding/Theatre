import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { didYouMean, formatIssue, parseScript } from "../src/index";

const base = { version: 1, meta: { title: "Test" }, shots: [{ id: "s1", duration: 2 }] };
const problems = (script: unknown) =>
  parseScript(script).issues.map((issue) => formatIssue(script, issue));
const withAction = (action: object) =>
  problems({ ...base, shots: [{ id: "s1", duration: 2, actions: [action] }] });

describe("parseScript", () => {
  it("accepts the example in PLAN.md", () => {
    const plan = readFileSync(new URL("../../../PLAN.md", import.meta.url), "utf8");
    const example: unknown = JSON.parse(/```json\n([\s\S]*?)```/.exec(plan)![1]!);
    expect(problems(example)).toEqual([]);
  });

  it("fills in defaults", () => {
    const { script } = parseScript(base);
    expect(script).toMatchObject({
      meta: { fps: 30, resolution: [1920, 1080], seed: 0 },
      world: { environment: "stage" },
      entities: [],
      shots: [{ camera: { type: "auto", move: "none" }, transition: "cut", actions: [] }],
    });
  });

  it("says where a problem is, and suggests a fix", () => {
    expect(withAction({ do: "wlak_to", actor: "a", target: "b" })).toEqual([
      'shot s1, action 1, do: Unknown action "wlak_to". Did you mean "walk_to"?',
    ]);
    expect(withAction({ actor: "a" })[0]).toMatch(/^shot s1, action 1, do: Missing "do"/);
    expect(withAction({ do: "stand_up", actor: "a", sped: 1 })[0]).toMatch(/"sped"/);
  });

  it("rejects settings that contradict each other", () => {
    expect(withAction({ do: "play", actor: "a", clip: "x", loop: true, times: 2 })[0]).toMatch(
      /"loop" or "times", not both/,
    );
    expect(withAction({ do: "face", actor: "a" })[0]).toMatch(/either "target" or "angle"/);
    expect(withAction({ do: "face", actor: "a", angle: 0, target: "b" })).toHaveLength(1);

    const spot = (relation: object) => problems({ ...base, spots: [{ id: "a", relation }] });
    expect(spot({ type: "at", x: 1 })).toHaveLength(1);
    expect(spot({ type: "at", x: 1, z: 1, target: "b", spot: "door" })).toHaveLength(1);
    expect(spot({ type: "at", target: "b", spot: "door" })).toEqual([]);
  });

  it("accepts named and hex colors only", () => {
    const color = (top_color: string) =>
      problems({
        ...base,
        entities: [
          { id: "a", archetype: "character", place: { type: "center" }, look: { top_color } },
        ],
      });
    expect(color("teal")).toEqual([]);
    expect(color("#12aBcd")).toEqual([]);
    expect(color("teel")[0]).toMatch(/Did you mean "teal"/);
    expect(color("toString")).toHaveLength(1);
  });

  it("needs video dimensions to be even", () => {
    const script = { ...base, meta: { title: "x", resolution: [1921, 1080] } };
    expect(parseScript(script).issues[0]!.path).toEqual(["meta", "resolution", 0]);
  });

  it.each([null, undefined, 5, "text", [], {}])("reports %j instead of crashing", (input) => {
    expect(parseScript(input).issues.length).toBeGreaterThan(0);
  });
});

describe("didYouMean", () => {
  it("catches likely typos, including swapped letters", () => {
    expect(didYouMean("jmup", ["jump", "bow"])).toContain('"jump"');
    expect(didYouMean("Wave", ["wave"])).toContain('"wave"');
  });

  it("stays quiet when nothing is close", () => {
    expect(didYouMean("explode", ["jump", "bow"])).toBe("");
  });
});
