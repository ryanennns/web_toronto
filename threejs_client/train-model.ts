import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { ROCKET_CARS } from "./rocket-layout.ts";

export interface TrainFleet {
  object: THREE.Group;
  length: number;
  setCount(count: number): void;
  setCarMatrix(train: number, car: number, matrix: THREE.Matrix4): void;
  setDoors(train: number, right: number, left: number): void;
  commit(): void;
}

const CARS = ROCKET_CARS.length;
const DOOR_COLUMN = CARS * 4;
const COLUMNS = DOOR_COLUMN + 1;

export async function loadTrainFleet(
  url: string,
  capacity: number,
): Promise<TrainFleet> {
  const gltf = await new GLTFLoader().loadAsync(url);
  gltf.scene.updateMatrixWorld(true);

  const byMaterial = new Map<THREE.Material, THREE.BufferGeometry[]>();
  gltf.scene.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    const articulation = geometry.getAttribute("_articulation");
    if (!articulation) {
      throw new Error(`${mesh.name} has no _ARTICULATION; re-export the model`);
    }
    const door = geometry.getAttribute("_door");
    if (!door) {
      throw new Error(`${mesh.name} has no _DOOR; re-export the model`);
    }
    geometry.deleteAttribute("_articulation");
    geometry.setAttribute("articulation", articulation);
    geometry.deleteAttribute("_door");
    geometry.setAttribute("door", door);
    const material = mesh.material as THREE.Material;
    const list = byMaterial.get(material) ?? [];
    list.push(geometry);
    byMaterial.set(material, list);
  });

  const data = new Float32Array(COLUMNS * capacity * 4);
  const carMatrices = new THREE.DataTexture(
    data,
    COLUMNS,
    capacity,
    THREE.RGBAFormat,
    THREE.FloatType,
  );
  carMatrices.needsUpdate = true;
  const uniform = { value: carMatrices };

  const object = new THREE.Group();
  object.name = "Toronto Rocket fleet";
  const meshes: THREE.InstancedMesh[] = [];
  const bounds = new THREE.Box3();
  for (const [material, geometries] of byMaterial) {
    const merged = mergeGeometries(geometries);
    if (!merged) throw new Error(`could not merge ${material.name}`);
    merged.computeBoundingBox();
    bounds.union(merged.boundingBox!);
    articulate(material, uniform);
    const mesh = new THREE.InstancedMesh(merged, material, capacity);
    mesh.name = material.name;
    mesh.count = 0;
    mesh.frustumCulled = false;
    meshes.push(mesh);
    object.add(mesh);
  }

  return {
    object,
    length: bounds.max.x - bounds.min.x,
    setCount(count) {
      for (const mesh of meshes) mesh.count = Math.min(count, capacity);
    },
    setCarMatrix(train, car, matrix) {
      if (train >= capacity) return;
      data.set(matrix.elements, (train * COLUMNS + car * 4) * 4);
    },
    setDoors(train, right, left) {
      if (train >= capacity) return;
      data.set([right, left, 0, 0], (train * COLUMNS + DOOR_COLUMN) * 4);
    },
    commit() {
      carMatrices.needsUpdate = true;
    },
  };
}

function articulate(
  material: THREE.Material,
  carMatrices: { value: THREE.Texture },
) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.carMatrices = carMatrices;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
attribute vec3 articulation;
attribute vec3 door;
uniform highp sampler2D carMatrices;
mat4 carMatrix(float car) {
  int column = int(car + 0.5) * 4;
  return mat4(
    texelFetch(carMatrices, ivec2(column, gl_InstanceID), 0),
    texelFetch(carMatrices, ivec2(column + 1, gl_InstanceID), 0),
    texelFetch(carMatrices, ivec2(column + 2, gl_InstanceID), 0),
    texelFetch(carMatrices, ivec2(column + 3, gl_InstanceID), 0));
}`,
      )
      .replace(
        "#include <beginnormal_vertex>",
        `mat4 articulationMatrix =
  carMatrix(articulation.x) * (1.0 - articulation.z) +
  carMatrix(articulation.y) * articulation.z;
vec3 objectNormal = normalize(mat3(articulationMatrix) * vec3(normal));
#ifdef USE_TANGENT
  vec3 objectTangent = mat3(articulationMatrix) * vec3(tangent.xyz);
#endif`,
      )
      .replace(
        "#include <begin_vertex>",
        `vec4 doorState = texelFetch(carMatrices, ivec2(${DOOR_COLUMN}, gl_InstanceID), 0);
float doorOpening = door.y < -0.5 ? doorState.x : door.y > 0.5 ? doorState.y : 0.0;
vec3 transformed = (articulationMatrix * vec4(position + vec3(door.x * doorOpening, 0.0, 0.0), 1.0)).xyz;
#ifdef USE_ALPHAHASH
  vPosition = vec3(position);
#endif`,
      );
  };
  material.customProgramCacheKey = () => "articulated-rocket";
}
