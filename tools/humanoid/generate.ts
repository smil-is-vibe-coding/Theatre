/**
 * Builds the shared humanoid: rig, skinned mesh and animation clips, all original to this project.
 * Run with `pnpm gen:humanoid`. The output is deterministic, so it only changes if this code does.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { Document, NodeIO, type Accessor, type Node } from "@gltf-transform/core";
import { CLIPS } from "./clips";
import { IDENTITY } from "./math";
import { buildParts } from "./mesh";
import { BONES, BONE_NAMES, restPosition } from "./skeleton";

const SAMPLE_RATE = 60;
const OUT = new URL("../../assets/shared/rigs/", import.meta.url);

/** glTF colour factors are linear; hex colours are sRGB. */
function linear(hex: string): [number, number, number, number] {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return [channel(1), channel(3), channel(5), 1];
}

const doc = new Document();
const buffer = doc.createBuffer();
const accessor = (
  type: "SCALAR" | "VEC3" | "VEC4" | "MAT4",
  array: Float32Array<ArrayBuffer> | Uint16Array<ArrayBuffer>,
) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);

const nodes = new Map<string, Node>();
const skin = doc.createSkin("humanoid");
for (const name of BONE_NAMES) {
  const { parent, offset } = BONES[name]!;
  const node = doc.createNode(name).setTranslation(offset);
  nodes.set(name, node);
  if (parent) nodes.get(parent)!.addChild(node);
  skin.addJoint(node);
}
const hips = nodes.get("Hips")!;
skin.setSkeleton(hips);
skin.setInverseBindMatrices(
  accessor(
    "MAT4",
    new Float32Array(
      BONE_NAMES.flatMap((name) => {
        const [x, y, z] = restPosition(name);
        return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, -y, -z, 1];
      }),
    ),
  ),
);

const mesh = doc.createMesh("humanoid");
let triangles = 0;
for (const { name, color, roughness, mesh: part } of buildParts()) {
  triangles += part.indices.length / 3;
  const material = doc
    .createMaterial(name)
    .setBaseColorFactor(linear(color))
    .setMetallicFactor(0)
    .setRoughnessFactor(roughness);
  mesh.addPrimitive(
    doc
      .createPrimitive()
      .setMaterial(material)
      .setIndices(accessor("SCALAR", new Uint16Array(part.indices)))
      .setAttribute("POSITION", accessor("VEC3", new Float32Array(part.positions)))
      .setAttribute("NORMAL", accessor("VEC3", new Float32Array(part.normals())))
      .setAttribute("JOINTS_0", accessor("VEC4", new Uint16Array(part.joints)))
      .setAttribute("WEIGHTS_0", accessor("VEC4", new Float32Array(part.weights))),
  );
}

const body = doc.createNode("body").setMesh(mesh).setSkin(skin);
const scene = doc.createScene("humanoid").addChild(hips).addChild(body);
doc.getRoot().setDefaultScene(scene);

for (const [name, clip] of Object.entries(CLIPS)) {
  const frames = Math.round(clip.duration * SAMPLE_RATE);
  const times = Array.from({ length: frames + 1 }, (_, i) => (i / frames) * clip.duration);
  const poses = times.map((t) => clip.pose(t));
  const input = accessor("SCALAR", new Float32Array(times));
  const animation = doc.createAnimation(name);

  const track = (bone: string, path: "translation" | "rotation", output: Accessor) => {
    const sampler = doc.createAnimationSampler().setInput(input).setOutput(output);
    const channel = doc
      .createAnimationChannel()
      .setTargetNode(nodes.get(bone)!)
      .setTargetPath(path)
      .setSampler(sampler);
    animation.addSampler(sampler).addChannel(channel);
  };

  track("Hips", "translation", accessor("VEC3", new Float32Array(poses.flatMap((p) => p.hips))));
  // Every clip keys every bone, so blending never mixes in a stale pose.
  for (const bone of BONE_NAMES) {
    const values = poses.flatMap((p) => p.rotations[bone] ?? IDENTITY);
    track(bone, "rotation", accessor("VEC4", new Float32Array(values)));
  }
}

const info = Object.fromEntries(
  Object.entries(CLIPS).map(([name, { duration, loop, strideLength }]) => [
    name,
    { duration, loop, strideLength },
  ]),
);

await mkdir(OUT, { recursive: true });
const glb = await new NodeIO().writeBinary(doc);
await writeFile(new URL("humanoid.glb", OUT), glb);
await writeFile(new URL("humanoid.clips.json", OUT), `${JSON.stringify(info, null, 2)}\n`);
console.log(`humanoid.glb: ${(glb.byteLength / 1024).toFixed(0)} KB, ${triangles} triangles`);
