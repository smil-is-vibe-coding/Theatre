import type { Vec3 } from "./math";
import { lerp, smoothstep } from "./math";
import { BONE_NAMES, restPosition } from "./skeleton";

/** Bone influences for a vertex: up to four [bone name, weight] pairs summing to 1. */
export type Weights = [string, number][];
type WeightFn = (p: Vec3) => Weights;

export class MeshBuilder {
  readonly positions: number[] = [];
  readonly indices: number[] = [];
  readonly joints: number[] = [];
  readonly weights: number[] = [];

  private vertex(p: Vec3, weights: Weights): number {
    this.positions.push(...p);
    for (let i = 0; i < 4; i++) {
      const [name, weight] = weights[i] ?? ["Hips", 0];
      this.joints.push(BONE_NAMES.indexOf(name));
      this.weights.push(weight);
    }
    return this.positions.length / 3 - 1;
  }

  /**
   * Lofts elliptical rings along an axis and closes both ends.
   * Each ring gives its centre and its two radii, perpendicular to the axis.
   */
  loft(
    axis: "x" | "y" | "z",
    rings: { c: Vec3; r: [number, number] }[],
    weightFn: WeightFn,
    segments = 20,
  ): this {
    const first = rings[0]!;
    const last = rings[rings.length - 1]!;
    const k = axis === "x" ? 0 : axis === "y" ? 1 : 2;
    // u × v points along +axis, which fixes the winding below.
    const u = (k + 1) % 3;
    const v = (k + 2) % 3;
    const forward = last.c[k]! > first.c[k]!;

    const start = this.vertex(first.c, weightFn(first.c));
    const ringStart: number[] = [];
    for (const ring of rings) {
      ringStart.push(this.positions.length / 3);
      for (let s = 0; s < segments; s++) {
        const a = (s / segments) * Math.PI * 2;
        const p: Vec3 = [...ring.c];
        p[u]! += Math.cos(a) * ring.r[0];
        p[v]! += Math.sin(a) * ring.r[1];
        this.vertex(p, weightFn(p));
      }
    }
    const end = this.vertex(last.c, weightFn(last.c));

    const tri = (a: number, b: number, c: number) =>
      forward ? this.indices.push(a, b, c) : this.indices.push(a, c, b);
    for (let s = 0; s < segments; s++) {
      const n = (s + 1) % segments;
      tri(start, ringStart[0]! + n, ringStart[0]! + s);
      for (let i = 0; i + 1 < rings.length; i++) {
        const a = ringStart[i]!;
        const b = ringStart[i + 1]!;
        tri(a + s, a + n, b + n);
        tri(a + s, b + n, b + s);
      }
      const tail = ringStart[rings.length - 1]!;
      tri(end, tail + s, tail + n);
    }
    return this;
  }

  /** An ellipsoid fixed to one bone, centred at an offset from that bone. */
  ellipsoid(bone: string, offset: Vec3, r: Vec3, rings = 10, segments = 16): this {
    const o = restPosition(bone);
    const c: Vec3 = [o[0] + offset[0], o[1] + offset[1], o[2] + offset[2]];
    const list = [];
    for (let i = 1; i < rings; i++) {
      const a = (i / rings) * Math.PI;
      const s = Math.sin(a);
      list.push({
        c: [c[0], c[1] - Math.cos(a) * r[1], c[2]] as Vec3,
        r: [s * r[2], s * r[0]] as [number, number],
      });
    }
    // Pole caps are flat discs; at this ring count they are too small to notice.
    return this.loft("y", list, () => [[bone, 1]], segments);
  }

  /** Smooth normals, weighted by face area. */
  normals(): number[] {
    const { positions: p, indices } = this;
    const n = new Array<number>(p.length).fill(0);
    const at = (i: number): Vec3 => [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!];
    for (let t = 0; t < indices.length; t += 3) {
      const [i, j, k] = [indices[t]!, indices[t + 1]!, indices[t + 2]!];
      const [a, b, c] = [at(i), at(j), at(k)];
      const e: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const f: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const cross: Vec3 = [
        e[1] * f[2] - e[2] * f[1],
        e[2] * f[0] - e[0] * f[2],
        e[0] * f[1] - e[1] * f[0],
      ];
      for (const q of [i, j, k]) cross.forEach((x, d) => (n[q * 3 + d]! += x));
    }
    for (let i = 0; i < n.length; i += 3) {
      const len = Math.hypot(n[i]!, n[i + 1]!, n[i + 2]!) || 1;
      for (let d = 0; d < 3; d++) n[i + d]! /= len;
    }
    return n;
  }
}

/** Blends along a bone chain; `stops` gives the coordinate of each joint and the blend width. */
function chain(
  axis: 0 | 1,
  names: string[],
  joints: { at: number; width: number }[],
  sign: number,
): WeightFn {
  return (p) => {
    let weights: Weights = [[names[0]!, 1]];
    joints.forEach(({ at, width }, i) => {
      const d = (p[axis]! - at) * sign;
      const t = smoothstep(-width, width, d);
      if (t > 0) {
        weights = [
          ...weights.map(([n, w]): [string, number] => [n, w * (1 - t)]),
          [names[i + 1]!, t],
        ];
      }
    });
    return weights.filter(([, w]) => w > 1e-4).slice(-4);
  };
}

const side = (s: 1 | -1) => (s === 1 ? "Left" : "Right");
const SIDES = [1, -1] as const;

/** A tube from `from` to `to`, with the radius interpolated between evenly spaced stops. */
function tube(
  from: Vec3,
  to: Vec3,
  radii: number[],
  steps = 18,
): { c: Vec3; r: [number, number] }[] {
  const rings = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = t * (radii.length - 1);
    const k = Math.min(Math.floor(x), radii.length - 2);
    const r = lerp(radii[k]!, radii[k + 1]!, smoothstep(0, 1, x - k));
    rings.push({
      c: [lerp(from[0], to[0], t), lerp(from[1], to[1], t), lerp(from[2], to[2], t)] as Vec3,
      r: [r, r] as [number, number],
    });
  }
  return rings;
}

export interface Part {
  name: string;
  color: string;
  roughness: number;
  mesh: MeshBuilder;
}

export function buildParts(): Part[] {
  const skin = new MeshBuilder();
  const hair = new MeshBuilder();
  const hoodie = new MeshBuilder();
  const trim = new MeshBuilder();
  const trousers = new MeshBuilder();
  const shoes = new MeshBuilder();
  const soles = new MeshBuilder();
  const dark = new MeshBuilder();
  const glint = new MeshBuilder();
  const blush = new MeshBuilder();

  // Head. Offsets are from the Head bone, at the top of the neck.
  skin.ellipsoid("Head", [0, 0.135, 0.005], [0.15, 0.168, 0.152], 18, 28);
  skin.ellipsoid("Head", [0, 0.115, 0.158], [0.02, 0.018, 0.02]);
  skin.loft("y", tube([0, 1.28, 0], [0, 1.47, 0], [0.06, 0.054, 0.056], 6), () => [["Neck", 1]]);
  for (const s of SIDES) {
    skin.ellipsoid("Head", [s * 0.15, 0.125, 0], [0.02, 0.036, 0.027]);
    dark.ellipsoid("Head", [s * 0.056, 0.148, 0.14], [0.017, 0.025, 0.014]);
    glint.ellipsoid("Head", [s * 0.056 + 0.006, 0.158, 0.152], [0.0055, 0.0065, 0.004]);
    hair.ellipsoid("Head", [s * 0.056, 0.196, 0.142], [0.026, 0.006, 0.01]);
    blush.ellipsoid("Head", [s * 0.088, 0.097, 0.121], [0.02, 0.012, 0.01]);
  }
  // A smile, as a row of beads on the face.
  for (let i = -6; i <= 6; i++) {
    const u = i / 6;
    dark.ellipsoid(
      "Head",
      [u * 0.036, 0.062 + 0.016 * u * u, 0.1395 - 0.005 * u * u],
      [0.0065, 0.0048, 0.006],
      6,
      8,
    );
  }

  // Hair: a cap set back from the face, and a swept fringe.
  hair.ellipsoid("Head", [0, 0.172, -0.026], [0.163, 0.158, 0.153], 18, 28);
  hair.ellipsoid("Head", [0.05, 0.262, 0.078], [0.095, 0.04, 0.07]);
  hair.ellipsoid("Head", [-0.062, 0.256, 0.072], [0.075, 0.038, 0.065]);
  hair.ellipsoid("Head", [0.01, 0.322, -0.01], [0.09, 0.035, 0.09]);

  // Torso.
  const spine = chain(
    1,
    ["Hips", "Spine", "Spine1", "Spine2"],
    ["Spine", "Spine1", "Spine2"].map((n) => ({ at: restPosition(n)[1], width: 0.06 })),
    1,
  );
  // Loft radii along y are [z, x]: depth first, then width.
  const torso: [y: number, depth: number, width: number][] = [
    [0.8, 0.108, 0.148],
    [0.81, 0.122, 0.162],
    [0.85, 0.128, 0.168],
    [0.92, 0.124, 0.163],
    [1.0, 0.122, 0.162],
    [1.08, 0.124, 0.168],
    [1.16, 0.125, 0.175],
    [1.22, 0.12, 0.176],
    [1.27, 0.108, 0.166],
    [1.31, 0.09, 0.135],
    [1.34, 0.075, 0.095],
    [1.355, 0.06, 0.065],
  ];
  hoodie.loft(
    "y",
    torso.map(([y, d, w]) => ({ c: [0, y, 0] as Vec3, r: [d, w] as [number, number] })),
    spine,
    28,
  );
  trim.loft(
    "y",
    [
      [0.79, 0.112, 0.152],
      [0.795, 0.129, 0.169],
      [0.825, 0.131, 0.171],
      [0.83, 0.12, 0.16],
    ].map(([y, d, w]) => ({ c: [0, y!, 0] as Vec3, r: [d!, w!] as [number, number] })),
    () => [["Hips", 1]],
    28,
  );
  // The hood, resting behind the neck, and a front pocket.
  hoodie.ellipsoid("Spine2", [0, 0.135, -0.075], [0.12, 0.06, 0.075]);
  trim.ellipsoid("Spine", [0, -0.015, 0.1], [0.085, 0.045, 0.035]);

  for (const s of SIDES) {
    const shoulder = restPosition(`${side(s)}Arm`);
    const elbow = restPosition(`${side(s)}ForeArm`);
    const wrist = restPosition(`${side(s)}Hand`);
    const [, y, z] = shoulder;

    const armWeights = chain(
      0,
      [`${side(s)}Shoulder`, `${side(s)}Arm`, `${side(s)}ForeArm`],
      [
        { at: shoulder[0], width: 0.045 },
        { at: elbow[0], width: 0.05 },
      ],
      s,
    );
    hoodie.loft(
      "x",
      tube(
        [shoulder[0] - s * 0.07, y, z],
        [wrist[0] - s * 0.02, y, z],
        [0.055, 0.067, 0.062, 0.058, 0.056, 0.052],
      ),
      armWeights,
    );
    trim.loft(
      "x",
      tube([wrist[0] - s * 0.04, y, z], [wrist[0], y, z], [0.044, 0.055, 0.044], 6),
      () => [[`${side(s)}ForeArm`, 1]],
    );

    // Mitten hand. In T-pose the palm faces down and the thumb points forward.
    const hand = `${side(s)}Hand`;
    skin.ellipsoid(hand, [s * 0.055, 0, 0], [0.068, 0.03, 0.045]);
    skin.ellipsoid(hand, [s * 0.04, -0.004, 0.044], [0.024, 0.017, 0.032]);

    const hip = restPosition(`${side(s)}UpLeg`);
    const knee = restPosition(`${side(s)}Leg`);
    const ankle = restPosition(`${side(s)}Foot`);
    const legWeights = chain(
      1,
      ["Hips", `${side(s)}UpLeg`, `${side(s)}Leg`],
      [
        { at: hip[1], width: 0.06 },
        { at: knee[1], width: 0.06 },
      ],
      -1,
    );
    trousers.loft(
      "y",
      tube(
        [hip[0] * 0.8, hip[1] + 0.07, 0],
        [ankle[0], ankle[1] + 0.015, 0],
        [0.07, 0.092, 0.086, 0.076, 0.07, 0.066, 0.064],
      ),
      legWeights,
    );

    const foot = `${side(s)}Foot`;
    shoes.ellipsoid(foot, [0, -0.015, 0.02], [0.052, 0.052, 0.075]);
    shoes.ellipsoid(foot, [0, -0.028, 0.075], [0.054, 0.036, 0.1]);
    soles.loft(
      "y",
      [
        [-0.07, 0.126, 0.05],
        [-0.066, 0.132, 0.056],
        [-0.048, 0.132, 0.056],
        [-0.044, 0.126, 0.05],
      ].map(([dy, d, w]) => ({
        c: [ankle[0], ankle[1] + dy!, 0.05] as Vec3,
        r: [d!, w!] as [number, number],
      })),
      () => [[foot, 1]],
    );
  }

  // Pelvis, joining the two legs.
  trousers.ellipsoid("Hips", [0, -0.045, 0], [0.152, 0.09, 0.108]);

  return [
    { name: "skin", color: "#d99a6c", roughness: 0.75, mesh: skin },
    { name: "hair", color: "#3a2318", roughness: 0.8, mesh: hair },
    { name: "hoodie", color: "#f0a92b", roughness: 0.9, mesh: hoodie },
    { name: "trim", color: "#d18a17", roughness: 0.9, mesh: trim },
    { name: "trousers", color: "#2f4470", roughness: 0.9, mesh: trousers },
    { name: "shoes", color: "#c8402f", roughness: 0.6, mesh: shoes },
    { name: "soles", color: "#f3eee4", roughness: 0.7, mesh: soles },
    { name: "dark", color: "#1d1412", roughness: 0.35, mesh: dark },
    { name: "glint", color: "#ffffff", roughness: 0.3, mesh: glint },
    { name: "blush", color: "#d9825f", roughness: 0.9, mesh: blush },
  ];
}
