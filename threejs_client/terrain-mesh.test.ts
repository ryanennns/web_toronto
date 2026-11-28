import { test } from "node:test";
import assert from "node:assert/strict";
import type { Terrain } from "../common/terrain.ts";
import { terrainMeshArrays } from "./terrain-mesh.ts";

// 4 × 2 cells of 20 m from x -40, y 20: rising 1 m a cell east, and the
// south-west cell has no data.
const terrain: Terrain = {
  width: 4,
  height: 2,
  cell: 20,
  west: -40,
  north: 20,
  heights: Float32Array.from([100, 101, 102, 103, NaN, 101, 102, 103]),
};

const vertex = (a: { positions: Float32Array; columns: number }, c: number, r: number) =>
  [...a.positions.subarray((r * a.columns + c) * 3, (r * a.columns + c) * 3 + 3)];

test("spans the terrain with a vertex every `cells` cells", () => {
  const mesh = terrainMeshArrays(terrain, 74, 2);
  assert.equal(mesh.columns, 3);
  assert.equal(mesh.rows, 2);
  // North-west corner: x -40, local y 20, so scene z -20.
  assert.deepEqual([vertex(mesh, 0, 0)[0], vertex(mesh, 0, 0)[2]], [-40, -20]);
  // South-east corner: x 40, local y -20.
  assert.deepEqual([vertex(mesh, 2, 1)[0], vertex(mesh, 2, 1)[2]], [40, 20]);
  assert.equal(mesh.indices.length, 2 * 1 * 6);
});

test("heights are above the water level, the lake at 0", () => {
  const mesh = terrainMeshArrays(terrain, 74, 1);
  // Vertex (2, 1) sits between cells 101, 102 (north) and 101, 102 (south).
  assert.ok(Math.abs(vertex(mesh, 2, 1)[1] - (101.5 - 74)) < 1e-4);
  // Vertex (0, 2), the south-west corner, only touches the cell with no data.
  assert.equal(vertex(mesh, 0, 2)[1], 0);
});

test("ground below the water level is held at it", () => {
  const mesh = terrainMeshArrays({ ...terrain, heights: terrain.heights.map(() => 66) }, 74, 1);
  for (let k = 1; k < mesh.positions.length; k += 3) assert.equal(mesh.positions[k], 0);
});

test("UVs put the map's first row at the north edge", () => {
  const mesh = terrainMeshArrays(terrain, 74, 1);
  const uv = (c: number, r: number) => [...mesh.uvs.subarray((r * mesh.columns + c) * 2, (r * mesh.columns + c) * 2 + 2)];
  assert.deepEqual(uv(0, 0), [0, 1]);
  assert.deepEqual(uv(4, 2), [1, 0]);
  assert.deepEqual(uv(2, 1), [0.5, 0.5]);
});

test("triangles face up", () => {
  const mesh = terrainMeshArrays(terrain, 74, 1);
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => {
      const i = mesh.indices[t + k];
      return [mesh.positions[i * 3], mesh.positions[i * 3 + 1], mesh.positions[i * 3 + 2]];
    });
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const normalY = u[2] * v[0] - u[0] * v[2];
    assert.ok(normalY > 0, `triangle ${t / 3} faces down`);
  }
});

test("a step that doesn't divide the grid still reaches its edges", () => {
  const mesh = terrainMeshArrays(terrain, 74, 3);
  assert.equal(mesh.columns, 3);
  assert.equal(vertex(mesh, mesh.columns - 1, 0)[0], 40);
  assert.equal(vertex(mesh, 0, mesh.rows - 1)[2], 20);
});
