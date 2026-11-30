import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Quaternion } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { GLTFLoaderAnimationStartMode } from "@babylonjs/loaders/glTF/glTFFileLoader";
import "@babylonjs/loaders/glTF/2.0/glTFLoader";
import type { ActorLook, ActorShape, ActorState } from "@theatre/director";
import { boneOffset, BONE_NAMES, BONES, FACE_BONE_NAMES, solveFace, type Pose } from "@theatre/rig";
import { buildParts, type Part } from "./mesh";
import { ClipBlender } from "../animation/clipBlender";
import type { Style } from "../materials/style";
import type { SetDesign } from "../world/set";

/**
 * Which of the model's materials each part of a look recolours. Each material has a tint that
 * multiplies the new colour, so blush and trim stay related to the surface they sit on.
 */
const LOOK_MATERIALS: Record<string, { part: keyof ActorLook; tint: Color3 }> = {
  skin: { part: "skin", tint: Color3.White() },
  blush: { part: "skin", tint: new Color3(1, 0.68, 0.74) },
  hair: { part: "hair", tint: Color3.White() },
  brows: { part: "hair", tint: Color3.White() },
  hoodie: { part: "top", tint: Color3.White() },
  trim: { part: "top", tint: new Color3(0.7, 0.7, 0.7) },
  trousers: { part: "bottom", tint: Color3.White() },
  shoes: { part: "shoes", tint: Color3.White() },
};

/** Joints that are farther apart on wider bodies. */
const WIDENED = ["LeftArm", "RightArm", "LeftUpLeg", "RightUpLeg"];

/** Too small for an outline, which would cover them up. */
const FINE_DETAILS = new Set([
  "glint",
  "blush",
  "dark",
  "brows",
  "tongue",
  "trim",
  "tie",
  "frames",
]);

/** Loads the model once. Any number of characters can then be made from it instantly. */
export function loadHumanoidModel(scene: Scene, url: string): Promise<AssetContainer> {
  return LoadAssetContainerAsync(url, scene, {
    pluginExtension: ".glb",
    pluginOptions: { gltf: { animationStartMode: GLTFLoaderAnimationStartMode.NONE } },
  });
}

type MeshData = Pick<
  VertexData,
  "positions" | "normals" | "indices" | "matricesIndices" | "matricesWeights" | "uvs"
>;
const made = new Map<string, (Omit<Part, "mesh"> & { data: MeshData })[]>();

/** Makes the parts of someone's body. People who are the same shape share them. */
function partsFor(shape: ActorShape, boxy: boolean) {
  const key = JSON.stringify([shape, boxy]);
  let parts = made.get(key);
  if (!parts) {
    parts = buildParts(shape, boxy).map(({ mesh, ...part }) => ({
      ...part,
      data: {
        positions: mesh.positions,
        normals: mesh.normals(),
        // Babylon expects each triangle's corners in the opposite order from model files.
        indices: mesh.indices.toReversed(),
        matricesIndices: mesh.joints,
        matricesWeights: mesh.weights,
        uvs: mesh.uvs.length > 0 ? mesh.uvs : null,
      },
    }));
    made.set(key, parts);
  }
  return parts;
}

interface Piece {
  mesh: AbstractMesh;
  name: string;
  /** Its usual colour, in linear space. */
  original: Color3;
  roughness: number;
}

/** One character on the set, with its own skeleton. */
export class Humanoid {
  readonly shapeKey: string;
  /** Placed at the character's feet, facing +Z. */
  private readonly root: TransformNode;
  private readonly entries;
  private readonly pieces: Piece[] = [];
  private readonly clips: ClipBlender;
  private readonly bones = new Map<string, TransformNode>();

  constructor(
    model: AssetContainer,
    scene: Scene,
    private readonly style: Style,
    set: SetDesign,
    id: string,
    shape: ActorShape,
  ) {
    this.shapeKey = JSON.stringify(shape);
    this.root = new TransformNode(`actor ${id}`, scene);
    // Clones keep their original names, so that their clips can be found by name.
    this.entries = model.instantiateModelsToScene((name) => name, false, {
      doNotInstantiate: true,
    });
    for (const node of this.entries.rootNodes) node.parent = this.root;

    // The model only has a placeholder, which brings its skeleton with it.
    const placeholder = this.root.getChildMeshes().find(({ skeleton }) => skeleton);
    if (!placeholder?.skeleton) throw new Error("The humanoid has no skeleton");
    placeholder.setEnabled(false);
    for (const part of partsFor(shape, style.boxy)) {
      const mesh = new Mesh(`${id} ${part.name}`, scene);
      const data = new VertexData();
      Object.assign(data, part.data);
      data.applyToMesh(mesh);
      mesh.parent = placeholder.parent;
      mesh.skeleton = placeholder.skeleton;
      const { name, color, roughness } = part;
      const original = Color3.FromHexString(color).toLinearSpace();
      this.pieces.push({ mesh, name, original, roughness });
      // Skinning moves vertices outside the rest-pose bounds that culling would use.
      mesh.alwaysSelectAsActiveMesh = true;
      if (!FINE_DETAILS.has(name)) style.finish(mesh, 0.007);
      set.castShadow(mesh);
    }
    this.clips = new ClipBlender(this.entries.animationGroups);
    for (const node of this.root.getDescendants(false)) {
      if (node instanceof TransformNode) this.bones.set(node.name, node);
    }
    const missing = BONE_NAMES.filter((name) => !this.bones.has(name));
    if (missing.length > 0) throw new Error(`The humanoid has no bones called ${missing.join()}`);
  }

  setLook(look: ActorLook): void {
    for (const { mesh, name, original, roughness } of this.pieces) {
      const custom = LOOK_MATERIALS[name];
      const hex = custom && look[custom.part];
      const color = hex
        ? Color3.FromHexString(hex).toLinearSpace().multiply(custom.tint)
        : original;
      mesh.material = this.style.material({
        color: color.toGammaSpace().toHexString(),
        roughness,
        person: true,
        skin: custom?.part === "skin",
      });
    }
  }

  /** The pose from the clips alone, before anything else is added. */
  sampleClips({ clips, gestures }: ActorState): Pose {
    return this.clips.sample(clips, gestures);
  }

  /** Moves the character to its final pose. */
  apply({ x, y, z, yaw, face, body }: ActorState, pose: Pose): void {
    this.root.position.set(x, y, z);
    this.root.rotation.y = yaw;
    this.root.scaling.setAll(body.scale);
    this.bones.get("Head")!.scaling.setAll(body.head);
    for (const name of WIDENED) this.bones.get(name)!.position.set(...boneOffset(name, body));
    this.bones.get("Hips")!.position.set(...pose.hips);
    for (const [name, [qx, qy, qz, qw]] of Object.entries(pose.rotations)) {
      this.bones.get(name)!.rotationQuaternion = new Quaternion(qx, qy, qz, qw);
    }
    const parts = solveFace(face);
    for (const name of FACE_BONE_NAMES) {
      const bone = this.bones.get(name)!;
      const { move, turn, scale } = parts[name]!;
      const [bx, by, bz] = BONES[name]!.offset;
      bone.position.set(bx + move[0], by + move[1], bz + move[2]);
      bone.rotationQuaternion = new Quaternion(0, 0, Math.sin(turn / 2), Math.cos(turn / 2));
      bone.scaling.set(...scale);
    }
  }

  dispose(): void {
    this.entries.dispose();
    this.root.dispose();
  }
}
