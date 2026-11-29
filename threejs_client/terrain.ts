import * as THREE from "three";
import { decodeTerrain, type TerrainMeta } from "../common/terrain.ts";
import { cutMesh, meshHeight, raiseMesh, terrainMeshArrays, type TerrainMeshArrays } from "./terrain-mesh.ts";

// Toronto's lidar terrain (scripts/build-terrain.ts), draped with its baked
// relief map (scripts/bake-terrain-map.ts), as a translucent cover over the
// lines: the lake at `float` and the ground `relief` times its height above
// the lake. Every line is at the same relief: the streetcars and open track
// on it, the subways' and Line 5's tunnels under it.

// A vertex every MESH_CELLS cells of 20 m; the map carries the detail. At
// 80 m the mesh strays 2.4 m from the ground under a street, at 40 m 0.7 m.
const MESH_CELLS = 2;

export interface TerrainCover {
  object: THREE.Mesh;
  attribution: string;
  // Metres from the lake to the highest ground, at relief 1.
  range: number;
  // The mesh's grid, in the scene: its north-west vertex at (west,
  // -north), a vertex every `step` metres.
  grid: { west: number; north: number; step: number };
  setOpacity(opacity: number): void;
  setRelief(relief: number): void;
  setFloat(float: number): void;
  // The mesh's height above the lake at local (x, y), at relief 1 and
  // before it's floated, as it's drawn (raised over the tunnels), or as the
  // ground has it (not); NaN off it.
  heightAt(x: number, y: number, as?: "drawn" | "ground"): number;
  // The ground's height as heightAt, were it raised to at least each
  // point's height (local x, y), as reshape would.
  raised(raise: ReadonlyArray<{ x: number; y: number; height: number }>): (x: number, y: number) => number;
  // Redraws the mesh from the ground: raised to at least each point's
  // height (local x, y; over the tunnels), and with the convex holes
  // (local x, y; the tunnels' open cuts) cut out of it.
  reshape(
    raise: ReadonlyArray<{ x: number; y: number; height: number }>,
    holes: ReadonlyArray<ReadonlyArray<readonly [number, number]>>,
  ): void;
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
  const ground = terrainMeshArrays(terrain, meta.water_level, MESH_CELLS);
  let drawn: TerrainMeshArrays = ground;

  const geometry = new THREE.BufferGeometry();
  const draw = (arrays: TerrainMeshArrays) => {
    geometry.setAttribute("position", new THREE.BufferAttribute(arrays.positions, 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(arrays.uvs, 2));
    geometry.setIndex(new THREE.BufferAttribute(arrays.indices, 1));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
  };
  draw(ground);
  const raiseGround = (raise: ReadonlyArray<{ x: number; y: number; height: number }>) => {
    const raised = { ...ground, positions: ground.positions.slice() };
    raiseMesh(raised, raise.map((p) => ({ x: p.x, z: -p.y, y: p.height })));
    return raised;
  };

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
    grid: { west: ground.west, north: ground.north, step: ground.step },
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
    heightAt(x, y, as = "drawn") {
      return meshHeight(as === "drawn" ? drawn : ground, x, -y);
    },
    raised(raise) {
      const lifted = raiseGround(raise);
      return (x, y) => meshHeight(lifted, x, -y);
    },
    reshape(raise, holes) {
      const raised = raiseGround(raise);
      drawn = raised;
      draw(cutMesh(raised, holes.map((hole) => hole.map(([x, y]) => [x, -y] as const))));
    },
  };
}
