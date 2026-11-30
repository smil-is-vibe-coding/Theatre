import { CATALOG } from "@theatre/assets";
import { PACKS } from "@theatre/schema";
import { describe, expect, it } from "vitest";
import { ACTION_GROUPS, compileScript, listObjects, SUPPORTED_ACTIONS } from "../src/index";

describe("the guide", () => {
  it("covers every action once", () => {
    const listed = ACTION_GROUPS.flatMap(({ actions }) => actions);
    expect([...listed].sort()).toEqual([...SUPPORTED_ACTIONS].sort());
  });

  it("lists every object, and only the ones that each style has", () => {
    expect(listObjects().length).toBe(CATALOG.size);
    for (const pack of PACKS) {
      for (const { id } of listObjects(pack)) {
        const { packs } = CATALOG.get(id)!;
        expect(packs === "all" || packs.includes(pack)).toBe(true);
      }
    }
    expect(listObjects("voxel").some(({ id }) => id === "car_taxi")).toBe(false);
    expect(listObjects("urban").some(({ id }) => id === "car_taxi")).toBe(true);
  });

  it("gives each object its own clear name", () => {
    for (const pack of [undefined, ...PACKS]) {
      const labels = listObjects(pack).map(({ label }) => label);
      expect(labels.filter((label, i) => labels.indexOf(label) !== i)).toEqual([]);
      for (const label of labels) expect(label).toMatch(/^[A-Z0-9][A-Za-z0-9 ()]*$/);
    }
    const names = new Map(listObjects().map(({ id, label }) => [id, label]));
    expect(names.get("tree_oak")).toBe("Oak tree");
    expect(names.get("room_bedroom")).toBe("Bedroom");
    expect(names.get("room_shop")).toBe("Shop room");
  });

  it("only says that people can do things that work", () => {
    const uses = (id: string) => listObjects().find((object) => object.id === id)!.uses;
    expect(uses("ball")).toEqual(expect.arrayContaining(["carry", "physics", "kick"]));
    expect(uses("sofa")).toEqual(["sit"]);
    expect(uses("helicopter")).toContain("fly");
    expect(uses("kite")).toContain("kite");
    expect(uses("car_sedan")).not.toContain("open"); // its doors open by themselves

    // Tries every object, so the list can't disagree with what really happens.
    for (const { id, uses: can } of listObjects()) {
      const works = (action: object) => {
        const { issues } = compileScript({
          version: 1,
          meta: { title: "Test" },
          world: { environment: "outdoor" },
          spots: [{ id: "far", relation: { type: "at", x: 7, z: 3 } }],
          entities: [
            { id: "a", archetype: "character", place: { type: "at", x: -6, z: 3 } },
            { id: "thing", archetype: id, place: { type: "at", x: 0, z: 0 } },
          ],
          shots: [{ id: "s", actions: [{ actor: "a", ...action }] }],
        });
        const message = issues.map((issue) => issue.message).join(" ");
        return !/too big to pick up|too heavy to push|can't be kicked|has no seats|doesn't open/.test(
          message,
        );
      };
      expect([id, works({ do: "pick_up", target: "thing" })]).toEqual([id, can.includes("carry")]);
      expect([id, works({ do: "push", target: "thing" })]).toEqual([id, can.includes("physics")]);
      expect([id, works({ do: "kick", item: "thing", at: "far" })]).toEqual([
        id,
        can.includes("kick"),
      ]);
      expect([id, works({ do: "open", target: "thing" })]).toEqual([id, can.includes("open")]);
      if (CATALOG.get(id)!.category !== "vehicle") {
        expect([id, works({ do: "sit_on", target: "thing" })]).toEqual([id, can.includes("sit")]);
      }
    }
  });
});
