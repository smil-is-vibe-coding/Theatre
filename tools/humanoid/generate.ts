/**
 * Builds the shared humanoid: rig and animation clips, all original to this project.
 * Run with `pnpm gen:humanoid`. The output is deterministic, so it only changes if this code does.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { Document, NodeIO, type Accessor, type Node } from "@gltf-transform/core";
import { CLIPS } from "./clips";
import { BONES, BONE_NAMES, FACE_BONE_NAMES, IDENTITY, restPosition } from "@theatre/rig";

const SAMPLE_RATE = 60;
const OUT = new URL("../../assets/shared/rigs/", import.meta.url);

const doc = new Document();
const buffer = doc.createBuffer();
const accessor = (
  type: "SCALAR" | "VEC2" | "VEC3" | "VEC4" | "MAT4",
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

// The engine builds everyone's body, hair and clothes. This hidden triangle is only here because
// a skeleton isn't loaded unless a mesh uses it.
const placeholder = doc
  .createPrimitive()
  .setMaterial(doc.createMaterial("placeholder"))
  .setIndices(accessor("SCALAR", new Uint16Array([0, 1, 2])))
  .setAttribute("POSITION", accessor("VEC3", new Float32Array([0, 0, 0, 0.01, 0, 0, 0, 0.01, 0])))
  .setAttribute("NORMAL", accessor("VEC3", new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1])))
  .setAttribute("JOINTS_0", accessor("VEC4", new Uint16Array(12)))
  .setAttribute(
    "WEIGHTS_0",
    accessor("VEC4", new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0])),
  );
const placeholderNode = doc
  .createNode("placeholder")
  .setMesh(doc.createMesh("placeholder").addPrimitive(placeholder))
  .setSkin(skin);

const scene = doc.createScene("humanoid").addChild(hips).addChild(placeholderNode);
doc.getRoot().setDefaultScene(scene);

for (const [name, clip] of Object.entries(CLIPS)) {
  const frames = Math.round(clip.duration * SAMPLE_RATE);
  const times = Array.from({ length: frames + 1 }, (_, i) => (i / frames) * clip.duration);
  const poses = times.map((t) => clip.pose(t));
  const input = accessor("SCALAR", new Float32Array(times));
  const ends = accessor("SCALAR", new Float32Array([0, clip.duration]));
  const animation = doc.createAnimation(name);

  const track = (bone: string, path: "translation" | "rotation", output: Accessor, at = input) => {
    const sampler = doc.createAnimationSampler().setInput(at).setOutput(output);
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
    if (FACE_BONE_NAMES.includes(bone)) continue; // expressions move these
    const values = poses.flatMap((p) => p.rotations[bone] ?? IDENTITY);
    // Fingers keep one shape for a whole clip, so they only need its ends.
    const still = /Hand(Thumb|Index|Middle|Ring|Pinky)[12]$/.test(bone);
    if (still) values.splice(4, values.length - 8);
    const output = accessor("VEC4", new Float32Array(values));
    track(bone, "rotation", output, still ? ends : input);
  }
}

const info = Object.fromEntries(
  Object.entries(CLIPS).map(([name, { duration, loop, strideLength, cues, legs }]) => [
    name,
    { duration, loop, strideLength, cues, legs },
  ]),
);

await mkdir(OUT, { recursive: true });
const glb = await new NodeIO().writeBinary(doc);
await writeFile(new URL("humanoid.glb", OUT), glb);
await writeFile(new URL("humanoid.clips.json", OUT), `${JSON.stringify(info, null, 2)}\n`);
console.log(`humanoid.glb: ${(glb.byteLength / 1024).toFixed(0)} KB`);
