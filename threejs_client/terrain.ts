import * as THREE from "three";
import { decodeTerrain, type TerrainMeta } from "../common/terrain.ts";
import { terrainMeshArrays } from "./terrain-mesh.ts";

// Toronto's lidar terrain (scripts/build-terrain.ts), draped with its baked
// relief map (scripts/bake-terrain-map.ts), as a translucent cover over the
// lines: the lake at `float` and the ground `relief` times its height above
// the lake. The streetcars ride on it, on the same ground at the same
// relief; the subways are schematic, flat at their levels underneath.

// A vertex every MESH_CELLS cells of 20 m; the map carries the detail. At
// 80 m the mesh strays 2.4 m from the ground under a street, at 40 m 0.7 m.
const MESH_CELLS = 2;

export interface TerrainCover {
  object: THREE.Mesh;
  attribution: string;
  // Metres from the lake to the highest ground, at relief 1.
  range: number;
  setOpacity(opacity: number): void;
  setRelief(relief: number): void;
  setFloat(float: number): void;
}

export async function loadTerrain(
  base: string,
  renderer: THREE.WebGLRenderer,
): Promise<TerrainCover> {
  const [meta, bytes, map] = await Promise.all([
    fetch(`${base}terrain.json`).then((r) => r.json() as Promise<TerrainMeta & { attribution: string; source: string }>),
    fetch(`${base}terrain.bin`).then(async (r) => new Uint8Array(await r.arrayBuffer())),
    new THREE.TextureLoader().loadAsync(`${base}terrain-map.png`),
  ]);
  const terrain = decodeTerrain(meta, bytes);
  const arrays = terrainMeshArrays(terrain, meta.water_level, MESH_CELLS);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(arrays.positions, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(arrays.uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(arrays.indices, 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const material = new THREE.MeshBasicMaterial({
    map,
    transparent: true,
    opacity: 0.5,
    // Translucent over everything: it mustn't hide the trains beneath it
    // from the depth test, nor its own folds from each other.
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "Terrain";
  // After the other transparent things (the trains' glass), on top.
  mesh.renderOrder = 1;

  return {
    object: mesh,
    attribution: `Elevation: ${meta.source}. ${meta.attribution}`,
    range: meta.elevation.max - meta.water_level,
    setOpacity(opacity) {
      material.opacity = opacity;
      mesh.visible = opacity > 0;
    },
    setRelief(relief) {
      // A sliver of scale so a flat sheet keeps a usable matrix.
      mesh.scale.y = Math.max(relief, 1e-3);
    },
    setFloat(float) {
      mesh.position.y = float;
    },
  };
}
