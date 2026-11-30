import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { EffectPlan, Timeline } from "@theatre/director";
import { hash } from "../materials/textures";
import type { Prop } from "../actors/prop";

/*
 * Small things that make a scene feel alive. Each one is worked out from the time alone, with
 * nothing carried over between frames, so every frame can still be drawn in any order.
 */

/** Materials only use a few lights each, so only the biggest flames give off light. */
const MAX_LIGHTS = 2;

/** One kind of particle. All of them are drawn together, which is fast. */
interface Swarm {
  mesh: Mesh;
  count: number;
  /** Sets where a particle is, and its size. A size of 0 hides it. */
  place(index: number, time: number, position: Vector3): number;
  /** Turns particles as they move, such as falling petals. */
  spin?: boolean;
  /** Makes particles longer in some directions, such as falling rain. */
  stretch?: [number, number, number];
}

/** How bright a flame is. Several speeds together look random, but repeat exactly. */
export function flicker(time: number, seed: number): number {
  const wave = (rate: number, offset: number) => Math.sin(time * rate + seed * offset);
  return 1 + 0.1 * wave(9.1, 1) + 0.07 * wave(15.7, 2.3) + 0.05 * wave(27.3, 4.1);
}

export class Effects {
  private readonly swarms: Swarm[] = [];
  private readonly camera = new Vector3();
  private readonly lights: { light: PointLight; prop: Prop; seed: number; power: number }[] = [];
  private readonly flashes: { light: PointLight; start: number; power: number }[] = [];
  private readonly materials: StandardMaterial[] = [];

  constructor(
    private readonly scene: Scene,
    { world, props: plans, effects }: Timeline,
    props: ReadonlyMap<string, Prop>,
  ) {
    const outdoor = world.environment === "outdoor";
    const weather = outdoor ? world.weather : "none";
    const sky = world.environment === "outdoor" ? world.sky : undefined;
    const dark = sky === "night" || sky === "sunset";

    const burning = plans
      .flatMap(({ id, life }) => (life.flame ? [{ id, flame: life.flame }] : []))
      .sort((a, b) => b.flame.size - a.flame.size);
    burning.forEach(({ id, flame }, index) => {
      const prop = props.get(id)!;
      const seed = index * 7 + 3;
      if (index < MAX_LIGHTS) this.addLight(prop, flame.size, seed, dark);
      if (flame.size > 0.3) this.addSparks(prop, flame, seed);
      if (flame.size > 0.6) this.addSmoke(prop, flame, seed);
    });
    for (const [index, { id }] of plans
      .filter(({ life }) => life.petals)
      .slice(0, 4)
      .entries()) {
      this.addPetals(props.get(id)!, index);
    }
    for (const [index, effect] of effects.entries()) this.addBurst(effect, index);
    if (weather === "rain") this.addRain();
    if (weather === "snow") this.addSnow();
    // Clouds cover the stars and the moon.
    if (dark && weather === "none") this.addStars(sky === "night" ? 1 : 0.35);
    if (sky === "night" && weather === "none") {
      this.addMoon();
      if (world.ground === "grass" || world.ground === "dirt") this.addFireflies();
    }
    if (outdoor && (sky === "day_clear" || sky === "day_cloudy" || sky === "sunrise")) {
      this.addClouds(sky === "day_cloudy" || weather !== "none" ? 9 : 5);
    }
    this.update(0);
  }

  /** Moves everything to where it is at a moment. Call this after placing the props. */
  update(time: number, camera: readonly [number, number, number] = [0, 0, 99]): void {
    this.camera.set(...camera);
    for (const { light, start, power } of this.flashes) {
      const age = time - start;
      light.intensity = age < 0 || age > 0.5 ? 0 : power * (1 - age / 0.5) ** 2;
    }
    for (const { light, prop, seed, power } of this.lights) {
      const level = flicker(time, seed);
      prop.flamePosition(light.position);
      // The light moves a little too, which makes the shadows on people's faces shift.
      light.position.x += 0.03 * Math.sin(time * 11 + seed);
      light.position.y += 0.15 + 0.04 * Math.sin(time * 8.3 + seed);
      light.intensity = power * level * level;
    }
    const position = new Vector3();
    const size = new Vector3();
    const rotation = Quaternion.Identity();
    const matrix = new Matrix();
    for (const { mesh, count, place, spin, stretch } of this.swarms) {
      // Otherwise, this would still be turned the same way as the swarm before it.
      rotation.set(0, 0, 0, 1);
      const buffer = new Float32Array(count * 16);
      for (let i = 0; i < count; i++) {
        size.setAll(Math.max(1e-4, place(i, time, position)));
        if (stretch) size.set(size.x * stretch[0], size.y * stretch[1], size.z * stretch[2]);
        if (spin) {
          Quaternion.RotationYawPitchRollToRef(time * 1.3 + i, time * 1.7 + i * 2, i, rotation);
        }
        Matrix.ComposeToRef(size, rotation, position, matrix);
        matrix.copyToArray(buffer, i * 16);
      }
      mesh.thinInstanceSetBuffer("matrix", buffer, 16, false);
    }
  }

  dispose(): void {
    for (const { mesh } of this.swarms) mesh.dispose();
    for (const { light } of [...this.lights, ...this.flashes]) light.dispose();
    for (const material of this.materials) material.dispose();
  }

  // --- Fire ---------------------------------------------------------------------------------

  private addLight(prop: Prop, size: number, seed: number, dark: boolean): void {
    const light = new PointLight("flame", Vector3.Zero(), this.scene);
    light.diffuse = Color3.FromHexString("#ff9a45");
    light.specular = Color3.FromHexString("#ffb070").scale(0.4);
    light.range = 2.5 + size * 6.5;
    this.lights.push({ light, prop, seed, power: (dark ? 1.25 : 0.4) * (0.35 + size * 0.65) });
  }

  private addSparks(prop: Prop, flame: { size: number }, seed: number): void {
    const base = new Vector3();
    this.addSwarm("sparks", "#ffb347", Math.round(10 + flame.size * 26), {
      round: true,
      place(i, time, position) {
        const random = (n: number) => hash(seed * 1000 + i * 17 + n);
        const life = 1.4 + random(1) * 1.8;
        const age = (time / life + random(2)) % 1;
        prop.flamePosition(base);
        const height = age * (1.1 + random(3) * 1.5) * flame.size;
        const drift = age * (0.2 + random(4) * 0.4);
        const angle = random(5) * Math.PI * 2 + Math.sin(time * 2 + i) * 0.5;
        position.set(
          base.x + Math.cos(angle) * drift * flame.size,
          base.y + 0.1 + height,
          base.z + Math.sin(angle) * drift * flame.size,
        );
        return (1 - age) ** 0.6 * (0.007 + random(6) * 0.01) * Math.min(1, age * 10);
      },
    });
  }

  private addSmoke(prop: Prop, flame: { size: number }, seed: number): void {
    const base = new Vector3();
    this.addSwarm("smoke", "#8d8f9a", 9, {
      alpha: 0.055,
      round: true,
      place(i, time, position) {
        const age = (time / 4.5 + i / 9) % 1;
        prop.flamePosition(base);
        position.set(
          base.x + Math.sin(time * 0.6 + i * 2 + seed) * 0.22 * age + age * 0.3,
          base.y + 0.55 + age * 2.3,
          base.z - 0.1 + Math.cos(time * 0.5 + i) * 0.15 * age,
        );
        // Grows as it rises. It starts and ends small, because it can't fade out.
        return flame.size * Math.sin(Math.PI * age) ** 0.7 * (0.16 + age * 0.42);
      },
    });
  }

  // --- Bursts -------------------------------------------------------------------------------

  private addBurst({ start, type, at: [x, y, z] }: EffectPlan, index: number): void {
    const random = (i: number, n: number) => hash(index * 5000 + i * 23 + n);
    /** A random direction, as x, y and z. `up` limits it to at least that far above level. */
    const direction = (i: number, up = -1): [number, number, number] => {
      const rise = up + (1 - up) * random(i, 1);
      const around = random(i, 2) * Math.PI * 2;
      const flat = Math.sqrt(1 - rise * rise);
      return [Math.cos(around) * flat, rise, Math.sin(around) * flat];
    };
    /** Particles that fly out from the middle and slow down. A size of 0 hides them. */
    const burst = (
      color: string,
      count: number,
      options: {
        seconds: number;
        /** How far they go, in meters. */
        reach: number;
        size: number;
        /** How fast they fall or rise, in meters per second squared. */
        fall?: number;
        delay?: number;
        up?: number;
        alpha?: number;
        round?: boolean;
        offset?: number;
        shape(age: number): number;
      },
    ) => {
      const { seconds, reach, size, fall = 0, delay = 0, up, alpha, shape } = options;
      const { round = true, offset = 0 } = options;
      this.addSwarm("burst", color, count, {
        round,
        spin: !round,
        alpha,
        fog: false,
        place(i, time, position) {
          const n = i + offset;
          const age = time - start - delay * random(n, 3);
          if (age <= 0 || age >= seconds) return 0;
          const u = age / seconds;
          const [dx, dy, dz] = direction(n, up);
          const out = reach * (0.45 + 0.55 * random(n, 4)) * (1 - (1 - u) ** 3);
          const height = y + dy * out - (fall * age * age) / 2;
          position.set(x + dx * out, Math.max(0.03, height), z + dz * out);
          return size * (0.55 + 0.45 * random(n, 5)) * shape(u);
        },
      });
    };
    const swell = (u: number) => Math.sin(Math.PI * Math.min(1, u * 1.15 + 0.08)) ** 0.7;
    const shrink = (u: number) => (1 - u) ** 0.8;

    switch (type) {
      case "smoke":
        for (const [i, color] of ["#d7d9de", "#b9bcc4"].entries()) {
          burst(color, 12, {
            seconds: 1.7,
            reach: 0.95,
            size: 0.62,
            fall: -0.5,
            delay: 0.25,
            up: -0.2,
            alpha: 0.5,
            offset: i * 50,
            shape: swell,
          });
        }
        break;
      case "sparkle":
        for (const [i, color] of ["#fff3b0", "#ffd24a", "#ffffff"].entries()) {
          burst(color, 16, {
            seconds: 1.6,
            reach: 1,
            size: 0.075,
            fall: 0.35,
            delay: 0.7,
            round: false,
            offset: i * 50,
            shape: (u) => shrink(u) * (0.55 + 0.45 * Math.sin(u * 34)),
          });
        }
        break;
      case "explosion_cartoon": {
        burst("#4b4650", 16, {
          seconds: 1.9,
          reach: 1.9,
          size: 1,
          fall: -0.9,
          delay: 0.12,
          up: -0.1,
          alpha: 0.72,
          shape: swell,
        });
        for (const [i, [color, reach, size]] of (
          [
            ["#ff5a1f", 1.25, 1.05],
            ["#ff9d2e", 1, 0.85],
            ["#ffe27a", 0.65, 0.7],
          ] as const
        ).entries()) {
          burst(color, 13, {
            seconds: 0.62 - i * 0.08,
            reach,
            size,
            up: -0.15,
            offset: 100 + i * 50,
            shape: (u) => Math.min(1, u * 7) * shrink(u),
          });
        }
        for (const [i, color] of ["#ffd24a", "#ff7a2f", "#ffffff"].entries()) {
          burst(color, 12, {
            seconds: 1.15,
            reach: 3.4,
            size: 0.12,
            fall: 5,
            up: 0.1,
            round: false,
            offset: 300 + i * 50,
            shape: shrink,
          });
        }
        const light = new PointLight("flash", new Vector3(x, y + 0.6, z), this.scene);
        light.diffuse = Color3.FromHexString("#ffc36b");
        light.specular = Color3.Black();
        light.range = 11;
        light.intensity = 0;
        // Materials only use a few lights each, and the first ones count most.
        light.renderPriority = 1;
        this.flashes.push({ light, start, power: 1.7 });
        break;
      }
    }
  }

  // --- Weather ------------------------------------------------------------------------------

  /** Everywhere between the camera and the far side of the set. */
  private fallingPlace(i: number, across: number, position: Vector3, y: number): void {
    position.set((hash(i * 3 + 11) - 0.5) * across, y, -15 + hash(i * 3 + 12) * 34);
  }

  /** Right in front of the camera, a drop or a snowflake would look huge. */
  private isClose(position: Vector3): boolean {
    return Vector3.DistanceSquared(position, this.camera) < 9;
  }

  private addRain(): void {
    const [top, speed] = [10, 12];
    const isClose = this.isClose.bind(this);
    const fallingPlace = this.fallingPlace.bind(this);
    this.addSwarm("rain", "#dcebf7", 2600, {
      alpha: 0.62,
      fog: false,
      stretch: [0.55, 22, 0.55],
      place(i, time, position) {
        const distance = time * speed * (0.9 + hash(i + 700) * 0.2) + hash(i + 300) * top;
        fallingPlace(i, 24, position, top - (distance % top));
        // The wind blows all of it a little to one side.
        position.x += (top - position.y) * 0.05;
        return isClose(position) ? 0 : 0.022;
      },
    });
    // Each drop makes a small splash, which spreads out and disappears.
    this.addSwarm("splashes", "#eef6fc", 420, {
      alpha: 0.55,
      round: true,
      fog: false,
      stretch: [1, 0.12, 1],
      place(i, time, position) {
        const turns = time * 2.6 + hash(i + 50);
        const age = turns % 1;
        fallingPlace(i + Math.floor(turns) * 997, 20, position, 0.02);
        return age < 0.45 ? 0.03 + age * 0.22 : 0;
      },
    });
  }

  private addSnow(): void {
    const top = 9;
    const isClose = this.isClose.bind(this);
    const fallingPlace = this.fallingPlace.bind(this);
    this.addSwarm("snow", "#ffffff", 1000, {
      round: true,
      fog: false,
      place(i, time, position) {
        const distance = time * (0.7 + hash(i + 700) * 0.6) + hash(i + 300) * top;
        fallingPlace(i, 24, position, top - (distance % top));
        position.x += Math.sin(time * (0.6 + hash(i) * 0.6) + i) * 0.35;
        position.z += Math.cos(time * 0.5 + i * 2) * 0.25;
        if (isClose(position)) return 0;
        return 0.026 + hash(i + 900) * 0.032;
      },
    });
  }

  // --- Sky ----------------------------------------------------------------------------------

  private addStars(amount: number): void {
    const count = Math.round(900 * amount);
    this.addSwarm("stars", "#f4f6ff", count, {
      round: true,
      fog: false,
      place(i, time, position) {
        const across = (hash(i * 3 + 1) - 0.5) * Math.PI * 1.25;
        const up = 0.09 + hash(i * 3 + 2) ** 1.25 * 1.15;
        const distance = 118;
        position.set(
          Math.sin(across) * Math.cos(up) * distance,
          Math.sin(up) * distance,
          -Math.cos(across) * Math.cos(up) * distance,
        );
        const size = 0.26 + hash(i * 3 + 3) ** 3 * 0.65;
        // Each star twinkles at its own speed, and a few twinkle a lot more than the rest.
        const depth = hash(i + 900) > 0.7 ? 0.5 : 0.18;
        const rate = 1.2 + hash(i + 500) * 3.2;
        return size * (1 - depth + depth * Math.sin(time * rate + i * 1.7));
      },
    });
  }

  private addMoon(): void {
    const place = (_: number, time: number, position: Vector3) => {
      position.set(-9.5, 23.5 + Math.sin(time * 0.1) * 0.05, -104);
      return 1;
    };
    const glow = (scale: number) => (i: number, time: number, position: Vector3) =>
      place(i, time, position) * scale * (1 + 0.015 * Math.sin(time * 0.8));
    this.addSwarm("moon", "#f3f0df", 1, { round: true, fog: false, place: glow(5.2) });
    for (const scale of [7.2, 10]) {
      this.addSwarm("moon glow", "#c9d6ff", 1, {
        round: true,
        fog: false,
        alpha: 0.07,
        place: glow(scale),
      });
    }
  }

  private addClouds(count: number): void {
    const puffs = 5;
    this.addSwarm("clouds", "#ffffff", count * puffs, {
      round: true,
      fog: false,
      alpha: 0.8,
      place(i, time, position) {
        const cloud = Math.floor(i / puffs);
        const random = (n: number) => hash(cloud * 31 + n);
        const offset = (i % puffs) - (puffs - 1) / 2;
        const x = ((random(1) * 170 + time * (0.35 + random(2) * 0.3)) % 170) - 85;
        position.set(
          x + offset * 3.4,
          30 + random(3) * 22 + hash(i + 40) * 1.4,
          -92 - random(4) * 12,
        );
        return 5.8 - Math.abs(offset) * 1.35 + hash(i + 80);
      },
    });
  }

  // --- Air ----------------------------------------------------------------------------------

  private addFireflies(): void {
    this.addSwarm("fireflies", "#d8ff7a", 16, {
      round: true,
      place(i, time, position) {
        const random = (n: number) => hash(i * 41 + n);
        const wander = (n: number, rate: number) =>
          Math.sin(time * rate * (0.6 + random(n) * 0.6) + random(n + 1) * 9);
        position.set(
          (random(1) - 0.5) * 11 + wander(2, 0.5) * 0.9,
          0.5 + random(4) * 1.6 + wander(5, 0.9) * 0.25,
          -1.6 - random(7) * 6 + wander(8, 0.4) * 0.8,
        );
        // Each one glows, goes dark for a while, and glows again.
        return 0.05 * Math.max(0, Math.sin(time * (0.9 + random(10) * 0.7) + random(11) * 6)) ** 2;
      },
    });
  }

  private addPetals(prop: Prop, index: number): void {
    const base = new Vector3();
    this.addSwarm("petals", "#ffc3d6", 22, {
      spin: true,
      flat: true,
      place(i, time, position) {
        const random = (n: number) => hash(index * 500 + i * 29 + n);
        const age = (time / (5 + random(1) * 4) + random(2)) % 1;
        prop.basePosition(base);
        const angle = random(3) * Math.PI * 2;
        const distance = Math.sqrt(random(4)) * 1.7;
        position.set(
          base.x + Math.cos(angle) * distance + age * 1.1 + Math.sin(time * 1.4 + i) * 0.22,
          base.y + 3.3 * (1 - age) + 0.03,
          base.z + Math.sin(angle) * distance + age * 0.7 + Math.cos(time * 1.1 + i) * 0.18,
        );
        return 0.075 * Math.min(1, age * 12, (1 - age) * 12);
      },
    });
  }

  private addSwarm(
    name: string,
    color: string,
    count: number,
    {
      round = false,
      flat = false,
      alpha = 1,
      fog = true,
      ...swarm
    }: Pick<Swarm, "place" | "spin" | "stretch"> & {
      round?: boolean;
      flat?: boolean;
      alpha?: number;
      fog?: boolean;
    },
  ): void {
    const material = new StandardMaterial(name, this.scene);
    material.disableLighting = true;
    material.emissiveColor = Color3.FromHexString(color);
    material.alpha = alpha;
    material.fogEnabled = fog;
    const mesh = round
      ? CreateSphere(name, { diameter: 1, segments: 8 }, this.scene)
      : CreateBox(name, { size: 1, height: flat ? 0.12 : 1 }, this.scene);
    mesh.material = material;
    mesh.isPickable = false;
    // Its particles can be far from the mesh itself, which is all that culling looks at.
    mesh.alwaysSelectAsActiveMesh = true;
    this.materials.push(material);
    this.swarms.push({ mesh, count, ...swarm });
  }
}
