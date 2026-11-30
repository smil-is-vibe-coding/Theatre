import { describe, expect, it } from "vitest";
import {
  BIOMES,
  blockName,
  BLOCKS,
  changesAt,
  CHUNK,
  CLEARING,
  columnsAt,
  EXTENT,
  isClear,
  Landscape,
  meshBlocks,
  planStructure,
  STRUCTURE_SIZES,
  STRUCTURES,
  type Cell,
  type Quad,
} from "../src/voxels";

describe("landscapes", () => {
  it.each(BIOMES)("%s is flat where the story happens, and the same every time", (biome) => {
    const land = new Landscape(biome, 3);
    const again = new Landscape(biome, 3);
    for (let x = -CLEARING.halfWidth; x <= CLEARING.halfWidth; x++) {
      for (let z = CLEARING.back; z <= 24; z++) {
        expect(land.height(x, z)).toBe(0);
        expect(land.block(x, -1, z)).toBeDefined();
        for (let y = 0; y < 9; y++) expect(land.block(x, y, z)).toBeUndefined();
      }
    }
    for (let x = -40; x < 40; x += 7) {
      for (let z = -60; z < 0; z += 7) {
        expect(land.height(x, z)).toBe(again.height(x, z));
        expect(land.block(x, 4, z)).toBe(again.block(x, 4, z));
      }
    }
  });

  it("has hills that rise gently and fit in the world, and a sea beside the beach", () => {
    for (const biome of BIOMES) {
      const land = new Landscape(biome, 1);
      let highest = 0;
      for (let x = EXTENT.minX; x < EXTENT.maxX - 1; x++) {
        for (let z = EXTENT.minZ; z < EXTENT.maxZ - 1; z++) {
          const height = land.height(x, z);
          highest = Math.max(highest, height);
          expect(height).toBeGreaterThan(EXTENT.minY);
          expect(height + 8).toBeLessThan(EXTENT.maxY + 1);
          expect(Math.abs(land.height(x + 1, z) - height)).toBeLessThan(6);
        }
      }
      if (biome === "ocean") {
        expect(highest).toBe(0);
        expect(land.block(0, -3, -40)).toBe("water");
      } else {
        expect(highest).toBeGreaterThan(2);
      }
    }
    expect(new Landscape("plains", 1).height(30, -40)).toBeDefined();
    const heights = (seed: number) => {
      const land = new Landscape("snow", seed);
      return Array.from({ length: 30 }, (_, i) => land.height(i * 2 - 30, -40)).join();
    };
    expect(heights(1)).not.toBe(heights(2));
  });

  it("grows trees in forests, but never in front of the story", () => {
    const land = new Landscape("forest", 5);
    let logs = 0;
    for (let x = -50; x < 50; x++) {
      for (let z = -70; z < 20; z++) {
        if (land.block(x, land.height(x, z), z) !== "wood_log") continue;
        logs++;
        expect(Math.abs(x) > CLEARING.halfWidth || z < CLEARING.back).toBe(true);
      }
    }
    expect(logs).toBeGreaterThan(15);
  });
});

describe("meshing", () => {
  type Get = (x: number, y: number, z: number) => string | undefined;

  /** Every face that can be seen, one block at a time. It's slow, but can't go wrong. */
  function simpleFaces(get: Get, min: Cell, size: Cell): string[] {
    const faces: string[] = [];
    for (let x = min[0]; x < min[0] + size[0]; x++) {
      for (let y = min[1]; y < min[1] + size[1]; y++) {
        for (let z = min[2]; z < min[2] + size[2]; z++) {
          const here = get(x, y, z);
          if (here === undefined) continue;
          for (const axis of [0, 1, 2]) {
            for (const direction of [1, -1]) {
              const beside: Cell = [x, y, z];
              beside[axis]! += direction;
              const next = get(...beside);
              if (next !== undefined && (!isClear(next) || next === here)) continue;
              faces.push(`${here} ${axis} ${direction} ${[x, y, z].join()}`);
            }
          }
        }
      }
    }
    return faces.sort();
  }

  /** Splits rectangles back into the faces that they cover. */
  function facesOf(quads: readonly Quad[]): string[] {
    return quads
      .flatMap(({ block, axis, direction, corner, size: [across, up] }) =>
        Array.from({ length: across * up }, (_, i) => {
          const cell: Cell = [...corner];
          if (direction === 1) cell[axis] -= 1;
          cell[(axis + 1) % 3]! += i % across;
          cell[(axis + 2) % 3]! += Math.floor(i / across);
          return `${block} ${axis} ${direction} ${cell.join()}`;
        }),
      )
      .sort();
  }

  it("covers exactly the faces that can be seen, for any mix of blocks", () => {
    for (let seed = 1; seed <= 6; seed++) {
      const names = [undefined, undefined, "stone", "grass", "glass", "water"];
      const get: Get = (x, y, z) => {
        if (Math.min(x, y, z) < -1 || Math.max(x, y, z) > 6) return undefined;
        const n = Math.sin(x * 12.9 + y * 78.2 + z * 37.7 + seed * 11.3) * 43758.5;
        return names[Math.floor((n - Math.floor(n)) * names.length)];
      };
      const quads = meshBlocks(get, [0, 0, 0], [6, 5, 6]);
      expect(facesOf(quads)).toEqual(simpleFaces(get, [0, 0, 0], [6, 5, 6]));
    }
  });

  it("covers a real landscape with far fewer rectangles", () => {
    const land = new Landscape("forest", 2);
    const get: Get = (x, y, z) => land.block(x, y, z);
    const min: Cell = [-32, EXTENT.minY + 1, -48];
    const size: Cell = [CHUNK, 24, CHUNK];
    const quads = meshBlocks(get, min, size);
    const faces = simpleFaces(get, min, size);
    expect(facesOf(quads)).toEqual(faces);
    expect(quads.length).toBeLessThan(faces.length / 2);
    const floor = meshBlocks((_x, y) => (y === 0 ? "stone" : undefined), [0, 0, 0], [16, 1, 16]);
    expect(floor.filter(({ axis }) => axis === 1)).toHaveLength(2);
  });
});

describe("buildings", () => {
  const plan = (structure: (typeof STRUCTURES)[number], size = STRUCTURE_SIZES[structure]) =>
    planStructure(structure, [0, 0, -3], size, "planks", "wood_log");

  it.each(STRUCTURES)("a %s has no repeats, and is built from the ground up", (structure) => {
    const blocks = plan(structure);
    expect(blocks.length).toBeGreaterThan(8);
    expect(blocks.length).toBeLessThan(150);
    expect(new Set(blocks.map(({ at }) => at.join())).size).toBe(blocks.length);
    let lowest = 0;
    for (const { at, block } of blocks) {
      expect(BLOCKS[block]).toBeDefined();
      expect(at[1]).toBeGreaterThanOrEqual(lowest);
      lowest = at[1];
    }
    expect(blocks[0]!.at[1]).toBe(0);
  });

  it("puts a doorway in a house that people fit through, with windows and a closed roof", () => {
    for (const size of [STRUCTURE_SIZES.house, [7, 4, 5], [6, 3, 4], [4, 3, 3]] as Cell[]) {
      const blocks = new Map(plan("house", size).map(({ at, block }) => [at.join(), block]));
      const door = [...Array(9).keys()]
        .map((i) => i - 4)
        .filter((x) => !blocks.has(`${x},0,-3`) && blocks.has(`${x - 1},0,-3`));
      expect(door.length).toBeGreaterThan(0);
      const [x] = door;
      expect(blocks.has(`${x},1,-3`)).toBe(false);
      expect(blocks.has(`${x},2,-3`)).toBe(true);
      expect([...blocks.values()]).toContain("glass");
      // Nothing can be seen from above.
      const [left, right] = [-Math.floor((size[0] - 1) / 2), Math.ceil((size[0] - 1) / 2)];
      for (let column = left; column <= right; column++) {
        for (let z = -3 - size[2] + 1; z <= -3; z++) {
          const covered = [...Array(6).keys()].some((y) =>
            blocks.has(`${column},${size[1] + y},${z}`),
          );
          expect(covered).toBe(true);
        }
      }
    }
  });
});

describe("changes", () => {
  const changes = [
    { time: 1, at: [0, 0, 0] as Cell, block: "stone" },
    { time: 2, at: [0, 1, 0] as Cell, block: "brick" },
    { time: 3, at: [0, 3, 0] as Cell, block: "brick" },
    { time: 4, at: [0, 0, 0] as Cell, block: null },
  ];

  it("can be worked out for any moment", () => {
    expect(changesAt(changes, 0).size).toBe(0);
    expect(changesAt(changes, 2).get("0,1,0")).toBe("brick");
    expect(changesAt(changes, 5).get("0,0,0")).toBeNull();
  });

  it("joins blocks into columns", () => {
    expect(columnsAt(changes, 3)).toEqual([
      { x: 0, z: 0, base: 0, top: 2 },
      { x: 0, z: 0, base: 3, top: 4 },
    ]);
    expect(columnsAt(changes, 4)[0]).toEqual({ x: 0, z: 0, base: 1, top: 2 });
  });

  it("knows blocks by either name", () => {
    expect(blockName("block_planks")).toBe("planks");
    expect(blockName("planks")).toBe("planks");
    expect(blockName("cheese")).toBeUndefined();
    expect(blockName("toString")).toBeUndefined();
  });
});
