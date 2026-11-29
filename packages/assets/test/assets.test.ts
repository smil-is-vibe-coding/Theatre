import { PACKS } from "@theatre/schema";
import { describe, expect, it } from "vitest";
import { boundsOf, buildManifest, CATALOG, ManifestSchema, resolveModel } from "../src/index";

describe("catalog", () => {
  it.each([...CATALOG.values()])("$id rests on the ground and has solid parts", ({ id, parts }) => {
    const { min, max } = boundsOf(parts);
    if (id !== "cloud") expect(Math.abs(min[1])).toBeLessThan(0.03);
    for (const axis of [0, 1, 2] as const) expect(max[axis]).toBeGreaterThan(min[axis]);
    for (const part of parts) {
      expect(Math.min(...part.size)).toBeGreaterThan(0);
      expect(part.color).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("gives every building its named spots", () => {
    const buildings = [...CATALOG.values()].filter((a) => a.category === "building");
    for (const { attach } of buildings) {
      expect(Object.keys(attach)).toEqual(
        expect.arrayContaining(["door_front", "entrance_inside", "window_front", "roof"]),
      );
    }
  });
});

describe("boundsOf", () => {
  it("allows for turned parts", () => {
    const bounds = boundsOf([
      {
        shape: "box",
        size: [2, 1, 1],
        at: [0, 1, 0],
        color: "#000000",
        turn: { axis: "z", angle: 90 },
      },
    ]);
    expect(bounds).toEqual({ min: [-0.5, 0, -0.5], max: [0.5, 2, 0.5] });
  });
});

describe("manifest", () => {
  it("is valid, has unique ids, and gives every pack the common archetypes", () => {
    const manifest = ManifestSchema.parse(buildManifest());
    expect(new Set(manifest.map((asset) => asset.id)).size).toBe(manifest.length);
    for (const pack of PACKS) {
      const provided = manifest.filter((a) => a.pack === pack).map((a) => a.archetype);
      for (const id of ["dog", "chair", "house_small", "tree_oak"]) expect(provided).toContain(id);
    }
  });
});

describe("resolveModel", () => {
  it("uses the pack's own model, then a similar one, then a plain box", () => {
    expect(resolveModel("car_police", "urban")!.fallback).toBeUndefined();
    expect(resolveModel("car_police", "realism")!.fallback).toContain('"car_sedan"');
    expect(resolveModel("car_police", "voxel")!.fallback).toContain("plain box");
    expect(resolveModel("car_police", undefined)!.fallback).toBeUndefined();
    expect(resolveModel("no_such_thing", "voxel")).toBeUndefined();
  });

  it("applies color and size variants without changing the original", () => {
    const before = JSON.stringify(CATALOG.get("dog"));
    const normal = resolveModel("dog", undefined)!;
    const small = resolveModel("dog", undefined, "small")!;
    const red = resolveModel("dog", undefined, "red")!;
    expect(small.bounds.max[1]).toBeCloseTo(normal.bounds.max[1] * 0.7, 2);
    expect(red.parts[0]!.color).not.toBe(normal.parts[0]!.color);
    expect(JSON.stringify(CATALOG.get("dog"))).toBe(before);
  });
});
