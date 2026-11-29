export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

export const deg = (d: number): number => (d * Math.PI) / 180;
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const clamp01 = (t: number): number => Math.min(1, Math.max(0, t));
export const smoothstep = (a: number, b: number, t: number): number => {
  const u = clamp01((t - a) / (b - a));
  return u * u * (3 - 2 * u);
};

export const IDENTITY: Quat = [0, 0, 0, 1];
export const rotX = (a: number): Quat => [Math.sin(a / 2), 0, 0, Math.cos(a / 2)];
export const rotY = (a: number): Quat => [0, Math.sin(a / 2), 0, Math.cos(a / 2)];
export const rotZ = (a: number): Quat => [0, 0, Math.sin(a / 2), Math.cos(a / 2)];

/** Composes rotations; the rightmost is applied first. */
export function mul(...qs: Quat[]): Quat {
  return qs.reduce<Quat>(
    ([ax, ay, az, aw], [bx, by, bz, bw]) => [
      aw * bx + ax * bw + ay * bz - az * by,
      aw * by - ax * bz + ay * bw + az * bx,
      aw * bz + ax * by - ay * bx + az * bw,
      aw * bw - ax * bx - ay * by - az * bz,
    ],
    IDENTITY,
  );
}

export function rotate([x, y, z, w]: Quat, [vx, vy, vz]: Vec3): Vec3 {
  const tx = 2 * (y * vz - z * vy);
  const ty = 2 * (z * vx - x * vz);
  const tz = 2 * (x * vy - y * vx);
  return [
    vx + w * tx + y * tz - z * ty,
    vy + w * ty + z * tx - x * tz,
    vz + w * tz + x * ty - y * tx,
  ];
}

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
