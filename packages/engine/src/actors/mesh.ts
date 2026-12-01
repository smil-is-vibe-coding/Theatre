import type { ActorShape } from "@theatre/director";
import {
  add,
  BONE_NAMES,
  FINGER_SIZES,
  fingerBone,
  FINGERS,
  isChild,
  lerp,
  mul,
  restPosition,
  rotate,
  rotY,
  rotZ,
  smoothstep,
  type Quat,
  type Vec3,
} from "@theatre/rig";

/** Bone influences for a vertex: up to four [bone name, weight] pairs summing to 1. */
export type Weights = [string, number][];
type WeightFn = (p: Vec3) => Weights;

export class MeshBuilder {
  readonly positions: number[] = [];
  readonly indices: number[] = [];
  readonly joints: number[] = [];
  readonly weights: number[] = [];
  /** Texture coordinates, in meters. Only the boxy body has these. */
  readonly uvs: number[] = [];

  protected vertex(p: Vec3, weights: Weights): number {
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

  /** Turns and then moves everything that `build` adds. */
  placed(rotation: Quat, at: Vec3, build: () => void): this {
    const first = this.positions.length;
    build();
    for (let i = first; i < this.positions.length; i += 3) {
      const p: Vec3 = [this.positions[i]!, this.positions[i + 1]!, this.positions[i + 2]!];
      add(rotate(rotation, p), at).forEach((v, d) => (this.positions[i + d] = v));
    }
    return this;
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

/** Builds the same shapes out of flat-sided boxes, for the voxel style. */
class BoxyMeshBuilder extends MeshBuilder {
  override loft(
    axis: "x" | "y" | "z",
    rings: { c: Vec3; r: [number, number] }[],
    weightFn: WeightFn,
  ): this {
    const k = axis === "x" ? 0 : axis === "y" ? 1 : 2;
    const u = (k + 1) % 3;
    const v = (k + 2) % 3;
    const forward = rings[rings.length - 1]!.c[k]! > rings[0]!.c[k]!;
    // Straight sides: every ring is as wide as the widest, a little slimmer than a round shape.
    const ru = Math.max(...rings.map((ring) => ring.r[0])) * 0.92;
    const rv = Math.max(...rings.map((ring) => ring.r[1])) * 0.92;
    const corner = (c: Vec3, i: number): Vec3 => {
      const p: Vec3 = [...c];
      p[u]! += (i === 0 || i === 3 ? 1 : -1) * ru;
      p[v]! += (i < 2 ? 1 : -1) * rv;
      return p;
    };
    const point = (p: Vec3, weights: Weights, s: number, t: number) => {
      this.uvs.push(s, t);
      return this.vertex(p, weights);
    };
    const quad = (a: number, b: number, c: number, d: number) => {
      if (forward) this.indices.push(a, b, c, a, c, d);
      else this.indices.push(a, c, b, a, d, c);
    };

    // Each side has its own corners, so its edges stay sharp. Weights come from the middle of
    // each ring, so all four corners of a limb move together.
    for (let side = 0; side < 4; side++) {
      const width = side % 2 === 0 ? ru * 2 : rv * 2;
      let previous: [number, number] | undefined;
      for (const { c } of rings) {
        const weights = weightFn(c);
        const pair: [number, number] = [
          point(corner(c, side), weights, 0, c[k]!),
          point(corner(c, (side + 1) % 4), weights, width, c[k]!),
        ];
        if (previous) quad(previous[0], previous[1], pair[1], pair[0]);
        previous = pair;
      }
    }
    for (const [ring, order] of [
      [rings[0]!, [3, 2, 1, 0]],
      [rings[rings.length - 1]!, [0, 1, 2, 3]],
    ] as const) {
      const weights = weightFn(ring.c);
      const [a, b, c, d] = order.map((i) =>
        point(corner(ring.c, i), weights, i === 0 || i === 3 ? ru * 2 : 0, i < 2 ? rv * 2 : 0),
      );
      quad(a!, b!, c!, d!);
    }
    return this;
  }

  override ellipsoid(bone: string, offset: Vec3, r: Vec3): this {
    const o = restPosition(bone);
    const c: Vec3 = [o[0] + offset[0], o[1] + offset[1], o[2] + offset[2]];
    const half = r[1] * 0.92;
    return this.loft(
      "y",
      [-half, half].map((y) => ({ c: [c[0], c[1] + y, c[2]] as Vec3, r: [r[2], r[0]] })),
      () => [[bone, 1]],
    );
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

/** How a build changes the thickness of the body. */
const BUILD_SHAPES = {
  thin: { torso: 0.84, belly: 0, chest: -0.005, arm: 0.8, bicep: 0, leg: 0.84 },
  average: { torso: 1, belly: 0, chest: 0, arm: 1, bicep: 0, leg: 1 },
  heavy: { torso: 1.12, belly: 1, chest: 0.018, arm: 1.22, bicep: 0, leg: 1.26 },
  muscular: { torso: 1.02, belly: 0, chest: 0.05, arm: 1.16, bicep: 0.026, leg: 1.16 },
};

/** A smooth bump that is 1 in the middle and fades to 0 at `width` away. */
const bump = (at: number, middle: number, width: number) =>
  1 - smoothstep(0, width, Math.abs(at - middle));

type Ring = { c: Vec3; r: [number, number] };

/**
 * Builds someone's body, hair and clothes as separately coloured parts. They're all made for the
 * standard skeleton. When a body's joints are wider apart, the parts attached to them move too.
 */
export function buildParts(shape: ActorShape, boxy: boolean): Part[] {
  const { type, outfit, hairstyle } = shape;
  const build = BUILD_SHAPES[type.build ?? "average"];
  const child = isChild(type);
  const curves = type.gender === "female" && !child ? (type.age === "teen" ? 0.6 : 1) : 0;
  const builder = () => (boxy ? new BoxyMeshBuilder() : new MeshBuilder());
  // A flat face sits farther forward than a round one, so details must too.
  const flat = (round: number, boxed: number) => (boxy ? boxed : round);
  const [skin, hair, top, trim, trousers, shoes, soles] = Array.from({ length: 7 }, builder) as [
    MeshBuilder,
    MeshBuilder,
    MeshBuilder,
    MeshBuilder,
    MeshBuilder,
    MeshBuilder,
    MeshBuilder,
  ];
  const [dark, glint, blush, brows, tongue, shirt, tie, frames] = Array.from(
    { length: 8 },
    builder,
  ) as [
    MeshBuilder,
    MeshBuilder,
    MeshBuilder,
    MeshBuilder,
    MeshBuilder,
    MeshBuilder,
    MeshBuilder,
    MeshBuilder,
  ];

  // Head. Offsets are from the Head bone, at the top of the neck.
  skin.ellipsoid("Head", [0, 0.135, 0.005], [0.15, 0.168, 0.152], 18, 28);
  skin.ellipsoid("Head", [0, 0.115, 0.158], [0.02, 0.018, 0.02]);
  const neck = type.build === "muscular" ? 1.25 : type.build === "heavy" ? 1.15 : 1;
  skin.loft(
    "y",
    tube([0, 1.28, 0], [0, 1.47, 0], [0.06 * neck, 0.054 * neck, 0.056 * neck], 6),
    () => [["Neck", 1]],
  );
  for (const s of SIDES) {
    skin.ellipsoid("Head", [s * 0.15, 0.125, 0], [0.02, 0.036, 0.027]);
    dark.ellipsoid(`${side(s)}Eye`, [0, 0, 0], [0.017, 0.025, 0.014]);
    glint.ellipsoid(`${side(s)}Eye`, [0.006, 0.01, 0.012], [0.0055, 0.0065, 0.004]);
    if (type.gender === "female") {
      dark.ellipsoid(`${side(s)}Eye`, [s * 0.016, 0.017, 0], [0.013, 0.005, 0.01]);
    }
    brows.ellipsoid(`${side(s)}Brow`, [0, 0, 0], [0.026, 0.006, 0.01]);
    blush.ellipsoid(`${side(s)}Cheek`, [0, 0, flat(0, 0.018)], [0.02, 0.012, 0.01]);
  }
  // Each mouth shape is a row of beads on its own bone. Expressions show one and hide the rest.
  for (const [bone, middle, curve] of [
    ["MouthSmile", -0.004, 0.016],
    ["MouthFlat", 0, 0],
    ["MouthSad", 0.006, -0.015],
  ] as const) {
    for (let i = -6; i <= 6; i++) {
      const u = i / 6;
      dark.ellipsoid(
        bone,
        [u * 0.036, middle + curve * u * u, flat(0.0005 - 0.005 * u * u, 0.0055)],
        [0.0065, 0.0048, 0.006],
        6,
        8,
      );
    }
  }
  dark.ellipsoid("MouthOpen", [0, 0, flat(0.002, 0.007)], [0.024, 0.024, 0.008]);
  tongue.ellipsoid("MouthOpen", [0, -0.01, flat(0.007, 0.0115)], [0.015, 0.01, 0.0045]);

  addHair(hair, trim, hairstyle, boxy);
  if (shape.beard) {
    hair.ellipsoid("Head", [0, -0.002, flat(0.07, 0.085)], [0.108, 0.05, 0.086], 12, 24);
    for (const s of SIDES) {
      hair.ellipsoid("Head", [s * 0.128, 0.07, 0.03], [0.026, 0.075, 0.045]);
      hair.ellipsoid("Head", [s * 0.026, 0.089, flat(0.149, 0.152)], [0.03, 0.009, 0.013]);
    }
  }
  if (shape.glasses) {
    const z = flat(0.162, 0.166);
    for (const s of SIDES) {
      for (let i = 0; i < 32; i++) {
        const a = (i / 32) * Math.PI * 2;
        const at: Vec3 = [s * 0.056 + Math.cos(a) * 0.039, 0.146 + Math.sin(a) * 0.036, z];
        frames.ellipsoid("Head", at, [0.0058, 0.0058, 0.005], 6, 8);
      }
      const [hx, hy, hz] = restPosition("Head");
      const arm = (dz: number): Vec3 => [hx + s * 0.148, hy + 0.15, hz + dz];
      frames.ellipsoid("Head", [s * 0.118, 0.15, z - 0.02], [0.03, 0.005, 0.022], 6, 8);
      frames.loft("z", tube(arm(0), arm(z - 0.02), [0.005, 0.005], 2), () => [["Head", 1]], 8);
    }
    frames.ellipsoid("Head", [0, 0.152, z], [0.02, 0.005, 0.005], 6, 8);
  }

  // Torso.
  const spine = chain(
    1,
    ["Hips", "Spine", "Spine1", "Spine2"],
    ["Spine", "Spine1", "Spine2"].map((n) => ({ at: restPosition(n)[1], width: 0.06 })),
    1,
  );
  /** Makes one ring of the torso fit their build. `y` is how high it is. */
  const fitted = (y: number, depth: number, width: number): Ring => {
    // Nothing changes at the neck, so that it always fits.
    const lower = 1 - smoothstep(1.27, 1.355, y);
    const scaled = 1 + (build.torso - 1) * lower;
    const belly = build.belly * bump(y, 0.98, 0.26);
    const chest = build.chest * bump(y, 1.2, 0.16);
    const waist = curves * (0.02 * bump(y, 1.04, 0.13) - 0.012 * bump(y, 0.85, 0.12));
    const bust = curves * 0.016 * bump(y, 1.18, 0.09);
    return {
      c: [0, y, belly * 0.035 + chest * 0.2 + bust * 0.8],
      r: [
        depth * scaled + belly * 0.07 + chest * 0.5 + bust,
        width * scaled + belly * 0.04 + chest - waist,
      ],
    };
  };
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
  const body = torso.map(([y, d, w]) => fitted(y, d, w));
  // A boxy torso is as deep as its deepest ring all the way up.
  const deepest = Math.max(...body.map(({ r }) => r[0])) * 0.92;
  const front = (y: number) => {
    if (boxy) return deepest;
    const i = Math.max(
      1,
      torso.findIndex(([at]) => at >= y),
    );
    const [a, b] = [body[i - 1]!, body[i]!];
    const u = (y - a.c[1]) / (b.c[1] - a.c[1]);
    return lerp(a.c[2] + a.r[0], b.c[2] + b.r[0], u);
  };
  top.loft("y", body, spine, 28);

  const hem = (rings: [y: number, depth: number, width: number][], mesh: MeshBuilder) =>
    mesh.loft(
      "y",
      rings.map(([y, d, w]) => fitted(y, d, w)),
      () => [["Hips", 1]],
      28,
    );
  if (outfit === "casual" || outfit === "sporty") {
    hem(
      [
        [0.79, 0.112, 0.152],
        [0.795, 0.129, 0.169],
        [0.825, 0.131, 0.171],
        [0.83, 0.12, 0.16],
      ],
      trim,
    );
  }
  if (outfit === "casual") {
    // The hood, resting behind the neck, and a front pocket.
    top.ellipsoid("Spine2", [0, 0.135, -0.075], [0.12, 0.06, 0.075]);
    trim.ellipsoid("Spine", [0, -0.015, front(0.945) - 0.025], [0.085, 0.045, 0.035]);
  }
  if (outfit === "suit") {
    hem(
      [
        [0.73, 0.125, 0.165],
        [0.74, 0.134, 0.174],
        [0.86, 0.134, 0.174],
        [0.87, 0.126, 0.166],
      ],
      top,
    );
    // A shirt and tie, in pieces that follow the curve of the chest.
    const panel = (bottom: number, depth: number, width: (u: number) => number): Ring[] =>
      Array.from({ length: 9 }, (_, i) => {
        const u = i / 8;
        const y = lerp(bottom, 1.335, u);
        return { c: [0, y, front(y) - 0.01], r: [depth, width(u)] };
      });
    const fixed: WeightFn = () => [["Spine2", 1]];
    shirt.loft(
      "y",
      panel(1.1, 0.015, (u) => 0.006 + 0.05 * u),
      fixed,
      16,
    );
    tie.loft(
      "y",
      panel(1.09, 0.021, (u) => (u < 0.1 ? 0.008 : 0.021 - 0.009 * u)),
      fixed,
      12,
    );
    shirt.loft("y", tube([0, 1.335, 0], [0, 1.375, 0], [0.068 * neck, 0.072 * neck], 2), () => [
      ["Spine2", 1],
    ]);
    for (const y of [0.95, 1.03]) {
      trim.ellipsoid("Spine", [0, y - restPosition("Spine")[1], front(y)], [0.011, 0.011, 0.008]);
    }
  }
  if (outfit === "dress") {
    const hip = restPosition("LeftUpLeg")[1];
    const skirt: [y: number, depth: number, width: number][] = [
      [1.0, 0.115, 0.155],
      [0.92, 0.135, 0.175],
      [0.8, 0.165, 0.21],
      [0.65, 0.195, 0.24],
      [0.5, 0.215, 0.262],
      [0.495, 0.2, 0.25],
    ];
    // It follows both legs, so that it bends when they walk or sit.
    top.loft(
      "y",
      skirt.map(([y, d, w]) => fitted(y, d, w)),
      ([x, y]) => {
        const legs = 1 - smoothstep(hip - 0.2, hip + 0.06, y);
        const left = smoothstep(-0.16, 0.16, x);
        const weights: Weights = [
          ["Hips", 1 - legs],
          ["LeftUpLeg", legs * left],
          ["RightUpLeg", legs * (1 - left)],
        ];
        return weights.filter(([, w]) => w > 1e-4);
      },
      32,
    );
    trim.loft(
      "y",
      [
        [1.0, 0.118, 0.158],
        [1.005, 0.126, 0.166],
        [1.035, 0.126, 0.168],
        [1.04, 0.118, 0.16],
      ].map(([y, d, w]) => fitted(y!, d!, w!)),
      spine,
      28,
    );
  }

  const longSleeves = outfit === "casual" || outfit === "suit";
  const bareLegs = outfit === "shorts" || outfit === "sporty" || outfit === "dress";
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
    const { arm, bicep } = build;
    const inner = shoulder[0] - s * 0.07;
    const outer = wrist[0] - s * 0.02;
    const sleeve = [0.055, 0.067 + bicep, 0.062 + bicep, 0.058, 0.056 + bicep * 0.4, 0.052];
    if (longSleeves) {
      top.loft(
        "x",
        tube(
          [inner, y, z],
          [outer, y, z],
          sleeve.map((r) => r * arm),
        ),
        armWeights,
      );
      const cuff = outfit === "suit" ? shirt : trim;
      const cuffs = [0.044, 0.055, 0.044].map((r) => r * Math.max(1, arm));
      cuff.loft("x", tube([wrist[0] - s * 0.04, y, z], [wrist[0], y, z], cuffs, 6), () => [
        [`${side(s)}ForeArm`, 1],
      ]);
    } else {
      const bare = [0.05, 0.053 + bicep, 0.049 + bicep, 0.045, 0.043 + bicep * 0.4, 0.034];
      const rings = tube(
        [inner, y, z],
        [wrist[0] + s * 0.005, y, z],
        bare.map((r) => r * arm),
        24,
      );
      skin.loft("x", rings, armWeights);
      // Short sleeves follow the arm, a little outside it.
      const length = outfit === "sporty" ? 0.07 : 0.2;
      const covered = rings.filter(({ c }) => Math.abs(c[0] - inner) <= length);
      top.loft(
        "x",
        covered.map(({ c, r }) => ({ c, r: [r[0] + 0.011, r[1] + 0.011] })),
        armWeights,
      );
    }

    addHand(skin, s, boxy);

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
    const legTop: Vec3 = [hip[0] * 0.8, hip[1] + 0.07, 0];
    const leg = (radii: number[]) => radii.map((r) => r * build.leg);
    if (bareLegs) {
      skin.loft(
        "y",
        tube(legTop, [ankle[0], ankle[1], 0], leg([0.06, 0.075, 0.07, 0.056, 0.054, 0.05, 0.04])),
        legWeights,
      );
      shirt.loft(
        "y",
        tube([ankle[0], ankle[1], 0], [ankle[0], ankle[1] + 0.07, 0], leg([0.05, 0.052]), 3),
        () => [[`${side(s)}Leg`, 1]],
      );
      if (outfit !== "dress") {
        const end: Vec3 = [knee[0], knee[1] + (outfit === "sporty" ? 0.13 : 0.06), 0];
        trousers.loft("y", tube(legTop, end, leg([0.07, 0.093, 0.094, 0.092]), 12), legWeights);
      }
    } else {
      trousers.loft(
        "y",
        tube(
          legTop,
          [ankle[0], ankle[1] + 0.015, 0],
          leg([0.07, 0.092, 0.086, 0.076, 0.07, 0.066, 0.064]),
        ),
        legWeights,
      );
    }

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
  const wide = build.leg > 1.2 ? 1.18 : 1;
  trousers.ellipsoid("Hips", [0, -0.045, 0], [0.152 * wide, 0.09, 0.108 * wide]);

  const parts: Part[] = [
    { name: "skin", color: "#d99a6c", roughness: 0.75, mesh: skin },
    { name: "hair", color: "#3a2318", roughness: 0.8, mesh: hair },
    { name: "hoodie", color: "#f0a92b", roughness: 0.9, mesh: top },
    { name: "trim", color: "#d18a17", roughness: 0.9, mesh: trim },
    { name: "trousers", color: "#2f4470", roughness: 0.9, mesh: trousers },
    { name: "shoes", color: "#c8402f", roughness: 0.6, mesh: shoes },
    { name: "soles", color: "#f3eee4", roughness: 0.7, mesh: soles },
    { name: "dark", color: "#1d1412", roughness: 0.35, mesh: dark },
    { name: "glint", color: "#ffffff", roughness: 0.3, mesh: glint },
    { name: "blush", color: "#d9825f", roughness: 0.9, mesh: blush },
    { name: "brows", color: "#3a2318", roughness: 0.8, mesh: brows },
    { name: "tongue", color: "#c95f63", roughness: 0.7, mesh: tongue },
    { name: "shirt", color: "#f4f1ea", roughness: 0.9, mesh: shirt },
    { name: "tie", color: "#a3283a", roughness: 0.7, mesh: tie },
    { name: "frames", color: "#22252e", roughness: 0.4, mesh: frames },
  ];
  return parts.filter(({ mesh }) => mesh.indices.length > 0);
}

/** Adds a hand with five fingers. In T-pose the palm faces down and the thumb points forward. */
function addHand(skin: MeshBuilder, s: 1 | -1, boxy: boolean): void {
  const bone = `${side(s)}Hand`;
  const [wx, wy, wz] = restPosition(bone);
  const palm: [x: number, height: number, width: number][] = [
    [-0.004, 0.018, 0.022],
    [0.004, 0.024, 0.031],
    [0.026, 0.026, 0.042],
    [0.055, 0.0245, 0.0485],
    [0.078, 0.02, 0.0485],
    [0.09, 0.016, 0.045],
    [0.095, 0.009, 0.037],
  ];
  skin.loft(
    "x",
    palm.map(([x, h, w]) => ({ c: [wx + s * x, wy, wz], r: [h, w] })),
    () => [[bone, 1]],
  );
  if (!boxy) skin.ellipsoid(bone, [s * 0.036, -0.008, 0.03], [0.028, 0.0175, 0.022], 8, 12);

  for (const finger of FINGERS) {
    const { along, lengths, radius } = FINGER_SIZES[finger];
    const [first, second] = [fingerBone(side(s), finger, 1), fingerBone(side(s), finger, 2)];
    const [knuckle, length] = [lengths[0], lengths[0] + lengths[1]];
    // Built pointing straight out from the body, and then turned to point along the finger.
    const turn = mul(rotY(-s * Math.atan2(along[2], along[0])), rotZ(s * Math.asin(along[1])));
    skin.placed(turn, restPosition(first), () => {
      if (boxy) {
        // Each part is its own block, and they overlap where they bend.
        for (const [bones, from, to] of [
          [first, -0.008, knuckle + radius * 0.5],
          [second, knuckle - radius * 0.5, length],
        ] as const) {
          const rings = [from, to].map((x): Ring => ({ c: [s * x, 0, 0], r: [radius, radius] }));
          skin.loft("x", rings, () => [[bones, 1]]);
        }
        return;
      }
      const rings: Ring[] = [];
      const ring = (x: number, r: number) => rings.push({ c: [s * x, 0, 0], r: [r, r] });
      const steps = 9;
      const round = length - radius * 0.9;
      ring(-radius, radius * 0.5);
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        ring(lerp(-radius * 0.5, round, u), radius * lerp(1, 0.9, u));
      }
      for (const a of [0.4, 0.8, 1.15, 1.4]) {
        ring(round + Math.sin(a) * radius * 0.9, Math.cos(a) * radius * 0.9);
      }
      skin.loft(
        "x",
        rings,
        ([x]) => {
          const bent = smoothstep(knuckle - 0.009, knuckle + 0.009, Math.abs(x));
          const weights: Weights = [
            [first, 1 - bent],
            [second, bent],
          ];
          return weights.filter(([, w]) => w > 1e-4);
        },
        10,
      );
    });
  }
}

/** Adds a hairstyle. Long hair follows the back lower down, so it doesn't swing through it. */
function addHair(
  hair: MeshBuilder,
  ties: MeshBuilder,
  style: ActorShape["hairstyle"],
  boxy: boolean,
): void {
  if (style === "bald") return;
  const flat = (round: number, boxed: number) => (boxy ? boxed : round);
  const [, neck] = restPosition("Head");
  const hanging: WeightFn = ([, y]) => {
    const t = smoothstep(neck - 0.12, neck + 0.06, y);
    const weights: Weights = [
      ["Head", t],
      ["Spine2", 1 - t],
    ];
    return weights.filter(([, w]) => w > 1e-4);
  };
  /** A lock of hair, from one offset from the head to another. */
  const lock = (from: Vec3, to: Vec3, radii: number[], squash = 1, weights = hanging) => {
    const at = ([x, y, z]: Vec3): Vec3 => [x, neck + y, z];
    const rings = tube(at(from), at(to), radii, 12);
    for (const ring of rings) ring.r[0] *= squash; // along z
    hair.loft("y", rings, weights, 20);
  };

  if (style === "buzz") {
    const middle: Vec3 = [0, 0.168, flat(-0.02, -0.06)];
    hair.ellipsoid("Head", middle, [0.156, 0.148, flat(0.147, 0.104)], 18, 28);
    return;
  }
  // A cap, set back from the face.
  hair.ellipsoid(
    "Head",
    [0, 0.172, flat(-0.026, -0.062)],
    [0.163, 0.158, flat(0.153, 0.108)],
    18,
    28,
  );
  if (style === "curly") {
    for (let i = 0; i < 34; i++) {
      // Evenly spaced points on a sphere, leaving out the face.
      const up = 1 - (i + 0.5) / 26;
      const a = i * 2.39996;
      const out = Math.sqrt(Math.max(0, 1 - up * up));
      const [x, z] = [Math.sin(a) * out, Math.cos(a) * out];
      if (up < -0.45 || (z > 0.2 && up < 0.5)) continue;
      const at: Vec3 = [x * 0.155, 0.18 + up * 0.15, z * 0.14 - 0.015];
      hair.ellipsoid("Head", at, [0.055, 0.052, 0.055], 8, 12);
    }
    return;
  }
  if (style === "spiky") {
    for (const [x, z, height] of [
      [0, 0.075, 0.1],
      [0.075, 0.06, 0.085],
      [-0.075, 0.06, 0.085],
      [0.04, 0, 0.12],
      [-0.04, 0, 0.12],
      [0.11, -0.02, 0.075],
      [-0.11, -0.02, 0.075],
      [0.05, -0.08, 0.09],
      [-0.05, -0.08, 0.09],
    ] as const) {
      const base = 0.26 - Math.abs(x) * 0.5;
      const tip: Vec3 = [x * 1.35, base + 0.05 + height, z * 1.3];
      lock([x, base, z], tip, [0.055, 0.04, 0.008], 1, () => [["Head", 1]]);
    }
    return;
  }

  // A swept fringe.
  hair.ellipsoid("Head", [0.05, 0.262, flat(0.078, 0.096)], [0.095, 0.04, 0.07]);
  hair.ellipsoid("Head", [-0.062, 0.256, flat(0.072, 0.094)], [0.075, 0.038, 0.065]);
  if (style === "short") hair.ellipsoid("Head", [0.01, 0.322, -0.01], [0.09, 0.035, 0.09]);
  if (style === "bob") {
    for (const s of SIDES) {
      hair.ellipsoid("Head", [s * 0.143, 0.1, -0.005], [0.036, 0.125, 0.085], 12, 18);
    }
    hair.ellipsoid("Head", [0, 0.085, -0.095], [0.155, 0.125, 0.075], 14, 24);
  } else if (style === "long") {
    lock([0, 0.2, -0.085], [0, -0.26, -0.135], [0.14, 0.155, 0.15, 0.13, 0.075], 0.4);
    for (const s of SIDES) {
      lock([s * 0.143, 0.2, -0.01], [s * 0.128, -0.1, -0.03], [0.03, 0.038, 0.036, 0.014]);
    }
  } else if (style === "ponytail") {
    ties.ellipsoid("Head", [0, 0.235, -0.185], [0.034, 0.034, 0.024]);
    lock([0, 0.25, -0.2], [0, -0.12, -0.215], [0.034, 0.058, 0.054, 0.04, 0.01]);
  } else if (style === "pigtails") {
    for (const s of SIDES) {
      ties.ellipsoid("Head", [s * 0.168, 0.19, -0.04], [0.026, 0.028, 0.028]);
      const end: Vec3 = [s * 0.225, -0.02, -0.04];
      lock([s * 0.19, 0.205, -0.04], end, [0.03, 0.05, 0.045, 0.01], 1, () => [["Head", 1]]);
    }
  } else if (style === "bun") {
    ties.ellipsoid("Head", [0, 0.305, -0.085], [0.052, 0.026, 0.052]);
    hair.ellipsoid("Head", [0, 0.365, -0.1], [0.075, 0.066, 0.075], 12, 18);
  }
}
