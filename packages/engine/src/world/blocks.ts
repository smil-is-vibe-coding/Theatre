import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Scene } from "@babylonjs/core/scene";
import {
  BLOCKS,
  changesAt,
  CHUNK,
  EXTENT,
  isClear,
  Landscape,
  meshBlocks,
  type Cell,
  type Quad,
  type Timeline,
} from "@theatre/director";
import { hash, paintTexture } from "../materials/textures";
import type { SetDesign } from "./set";

type Kind = "solid" | "clear" | "glow";
const KINDS: readonly Kind[] = ["solid", "clear", "glow"];

/** How long a block takes to drop into place, in seconds. */
const DROP = 0.22;
/** How high it drops from, in meters. */
const DROP_HEIGHT = 0.9;

interface Chunk {
  min: Cell;
  size: Cell;
  /** The changes that its meshes include. */
  key: string | undefined;
  meshes: Mesh[];
}

const kindOf = (block: string): Kind =>
  BLOCKS[block]?.glow ? "glow" : isClear(block) ? "clear" : "solid";

/**
 * Everything that's made of blocks. It's split into chunks, and only the ones with changes are
 * built again. What it looks like only depends on the time, so frames can be drawn in any order.
 */
export class BlockWorld {
  private readonly chunks: Chunk[] = [];
  private readonly land: Landscape | undefined;
  private readonly materials: Record<Kind, StandardMaterial>;
  private readonly texture: Texture;
  /** Blocks that are still dropping into place. */
  private falling: { key: string; meshes: Mesh[] } = { key: "", meshes: [] };

  constructor(
    private readonly scene: Scene,
    { world, seed, blocks }: Pick<Timeline, "world" | "seed" | "blocks">,
    private readonly set: SetDesign,
  ) {
    this.changes = blocks;
    this.land =
      world.environment === "outdoor" && world.biome !== "none"
        ? new Landscape(world.biome, seed)
        : undefined;

    // Each block gets 8 by 8 large pixels, with a slightly darker edge along two of its sides.
    this.texture = paintTexture(
      scene,
      8,
      8,
      (x, y) => {
        const edge = x === 0 || y === 0 ? 0.07 : 0;
        const patch = hash(Math.floor(x / 2) * 5 + Math.floor(y / 2) * 37 + 3) * 0.09;
        const shade = 1 - edge - patch - hash(x * 13 + y * 71) * 0.07;
        return [shade, shade, shade];
      },
      true,
    );
    const make = (kind: Kind) => {
      const material = new StandardMaterial(`blocks ${kind}`, scene);
      material.diffuseTexture = this.texture;
      material.specularColor = Color3.Black();
      if (kind === "clear") material.alpha = 0.6;
      if (kind === "glow") material.emissiveColor = new Color3(0.75, 0.75, 0.75);
      return material;
    };
    this.materials = { solid: make("solid"), clear: make("clear"), glow: make("glow") };

    const { minX, maxX, minY, maxY, minZ, maxZ } = this.land ? EXTENT : BUILDING_AREA;
    for (let x = minX; x < maxX; x += CHUNK) {
      for (let z = minZ; z < maxZ; z += CHUNK) {
        const size: Cell = [CHUNK, maxY - minY, CHUNK];
        this.chunks.push({ min: [x, minY, z], size, key: undefined, meshes: [] });
      }
    }
    this.update(0);
  }

  private readonly changes: Timeline["blocks"];

  /** Shows what has been built by a moment. */
  update(time: number): void {
    // Blocks that are still dropping are drawn separately.
    const recent = this.changes.filter(
      ({ time: start, block }) => block !== null && start <= time && time < start + DROP,
    );
    const dropping = new Set(recent.map(({ at }) => String(at)));
    const now = changesAt(this.changes, time);
    const block = (x: number, y: number, z: number): string | undefined => {
      if (now.size > 0) {
        const key = `${x},${y},${z}`;
        const changed = now.get(key);
        if (changed !== undefined && !dropping.has(key)) return changed ?? undefined;
      }
      return this.land?.block(x, y, z);
    };

    for (const chunk of this.chunks) {
      const { min, size } = chunk;
      const inside = [...now].filter(([key]) => {
        if (dropping.has(key)) return false;
        const [x, , z] = key.split(",").map(Number) as Cell;
        // Includes neighbors, because they decide which of this chunk's faces can be seen.
        return x >= min[0] - 1 && x <= min[0] + size[0] && z >= min[2] - 1 && z <= min[2] + size[2];
      });
      const key = JSON.stringify(inside);
      if (chunk.key === key) continue;
      chunk.key = key;
      for (const mesh of chunk.meshes) mesh.dispose();
      const quads = this.land || inside.length > 0 ? meshBlocks(block, min, size) : [];
      chunk.meshes = this.build(quads, inside.length > 0);
    }

    const key = [...dropping].join(" ");
    if (key !== this.falling.key) {
      for (const mesh of this.falling.meshes) mesh.dispose();
      const meshes = recent.map(({ at: [x, y, z], block: name }) => {
        const only = (bx: number, by: number, bz: number) =>
          bx === x && by === y && bz === z ? name! : undefined;
        return this.build(meshBlocks(only, [x, y, z], [1, 1, 1]), true)[0]!;
      });
      this.falling = { key, meshes };
    }
    recent.forEach(({ time: start }, i) => {
      const u = (time - start) / DROP;
      this.falling.meshes[i]!.position.y = DROP_HEIGHT * (1 - u) ** 2;
    });
  }

  private build(quads: readonly Quad[], shadows: boolean): Mesh[] {
    return KINDS.flatMap((kind) => {
      const chosen = quads.filter(({ block }) => kindOf(block) === kind);
      if (chosen.length === 0) return [];
      const mesh = new Mesh(`blocks ${kind}`, this.scene);
      toVertices(chosen).applyToMesh(mesh);
      mesh.material = this.materials[kind];
      mesh.isPickable = false;
      if (kind === "solid") {
        // The landscape is too big to cast shadows, but buildings do.
        if (shadows) this.set.castShadow(mesh);
        else mesh.receiveShadows = true;
      }
      return [mesh];
    });
  }

  dispose(): void {
    for (const { meshes } of [...this.chunks, this.falling]) {
      for (const mesh of meshes) mesh.dispose();
    }
    for (const material of Object.values(this.materials)) material.dispose();
    this.texture.dispose();
  }
}

/** Without a landscape, blocks can only be near the middle. */
const BUILDING_AREA = { minX: -16, maxX: 16, minZ: -16, maxZ: 16, minY: -1, maxY: 26 };

function toVertices(quads: readonly Quad[]): VertexData {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (const { block, axis, direction, corner, size } of quads) {
    const [u, v] = [(axis + 1) % 3, (axis + 2) % 3] as [0 | 1 | 2, 0 | 1 | 2];
    const { side, top = side } = BLOCKS[block]!;
    const hex = axis === 1 && direction === 1 ? top : side;
    const { r, g, b } = Color3.FromHexString(hex);
    const first = positions.length / 3;
    for (const [a, c] of [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ] as const) {
      const point: Cell = [...corner];
      point[u] += a * size[0];
      point[v] += c * size[1];
      // Blocks are centred on x and z.
      positions.push(point[0] - 0.5, point[1], point[2] - 0.5);
      const normal = [0, 0, 0];
      normal[axis] = direction;
      normals.push(...normal);
      colors.push(r, g, b, 1);
      // Repeats once for each block, the right way up on every side.
      uvs.push(...(v === 1 ? [a * size[0], c * size[1]] : [c * size[1], a * size[0]]));
    }
    // Only the front of each triangle is drawn, and this order decides which side that is.
    const order = direction === 1 ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
    indices.push(...order.map((i) => first + i));
  }
  const data = new VertexData();
  Object.assign(data, { positions, normals, colors, uvs, indices });
  return data;
}
