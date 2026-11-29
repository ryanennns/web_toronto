import { test } from "node:test";
import assert from "node:assert/strict";
import type { Terrain } from "../common/terrain.ts";
import { cutMesh, meshHeight, raiseMesh, subtractConvex, terrainMeshArrays } from "./terrain-mesh.ts";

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

// --- Sampling, raising and cutting the mesh (the tunnels' open cuts) -------

// A 3 × 3 vertex grid of 20 m, rising 1 m a cell east: x -40 to 0, z -20 to 20.
const ramp = () =>
  terrainMeshArrays(
    { width: 2, height: 2, cell: 20, west: -40, north: 20, heights: Float32Array.from([101, 102, 101, 102]) },
    100,
    1,
  );

// The area of the mesh's (non-degenerate) triangles in plan, and whether
// any of them covers the point.
const planArea = (mesh: ReturnType<typeof ramp>) => {
  let area = 0;
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => mesh.indices[t + k]).map((i) => [mesh.positions[i * 3], mesh.positions[i * 3 + 2]]);
    area += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
  }
  return area;
};
const covers = (mesh: ReturnType<typeof ramp>, x: number, z: number) => {
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => mesh.indices[t + k]).map((i) => [mesh.positions[i * 3], mesh.positions[i * 3 + 2]]);
    const cross = (p: number[], q: number[]) => (q[0] - p[0]) * (z - p[1]) - (q[1] - p[1]) * (x - p[0]);
    const [d1, d2, d3] = [cross(a, b), cross(b, c), cross(c, a)];
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (area !== 0 && ((d1 > 0 && d2 > 0 && d3 > 0) || (d1 < 0 && d2 < 0 && d3 < 0))) return true;
  }
  return false;
};

test("meshHeight is the height on the triangle drawn there", () => {
  const mesh = ramp();
  // The vertices are 1, 1.5 and 2 m over the water from west to east.
  assert.ok(Math.abs(meshHeight(mesh, -40, 0) - 1) < 1e-6);
  assert.ok(Math.abs(meshHeight(mesh, -10, 5) - 1.75) < 1e-6);
  assert.ok(Number.isNaN(meshHeight(mesh, 100, 0)));
});

test("raiseMesh lifts the triangle under a point to it, and nothing lower", () => {
  const mesh = ramp();
  raiseMesh(mesh, [{ x: -35, z: -15, y: 10 }]);
  assert.ok(meshHeight(mesh, -35, -15) >= 10);
  // Its north-west triangle's corners went up; the far corner didn't.
  assert.equal(vertex(mesh, 0, 0)[1], 10);
  assert.equal(vertex(mesh, 2, 2)[1], 2);
  raiseMesh(mesh, [{ x: -35, z: -15, y: 5 }]);
  assert.equal(vertex(mesh, 0, 0)[1], 10);
});

test("subtractConvex leaves what's outside the hole", () => {
  const square: Array<[number, number]> = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const pieces = subtractConvex(square, [[2, 2], [8, 2], [8, 8], [2, 8]]);
  const area = pieces.reduce((sum, p) => {
    let a = 0;
    p.forEach((q, i) => {
      const r = p[(i + 1) % p.length];
      a += q[0] * r[1] - r[0] * q[1];
    });
    return sum + Math.abs(a) / 2;
  }, 0);
  assert.ok(Math.abs(area - 64) < 1e-9);
  // A hole that misses leaves it whole; one that covers it leaves nothing.
  assert.deepEqual(subtractConvex(square, [[20, 20], [30, 20], [30, 30]]), [square]);
  assert.deepEqual(subtractConvex(square, [[-1, -1], [11, -1], [11, 11], [-1, 11]]), []);
});

test("cutMesh removes a hole exactly, keeping the rest on its planes", () => {
  const mesh = ramp();
  const before = planArea(mesh);
  // A slanted quad 10 m by 6 m across the middle of the grid.
  const hole: Array<[number, number]> = [[-25, -3], [-15, -6], [-13, 0], [-23, 3]];
  let holeArea = 0;
  hole.forEach((q, i) => {
    const r = hole[(i + 1) % hole.length];
    holeArea += q[0] * r[1] - r[0] * q[1];
  });
  holeArea = Math.abs(holeArea) / 2;
  const cut = cutMesh(mesh, [hole]);
  assert.ok(Math.abs(planArea(cut) - (before - holeArea)) < 1e-3);
  assert.equal(covers(cut, -19, -1), false);
  assert.equal(covers(cut, -36, 15), true);
  // Its input isn't touched, and the heights are where they were.
  assert.ok(Math.abs(planArea(mesh) - before) < 1e-9);
  for (let i = mesh.positions.length / 3; i < cut.positions.length / 3; i++) {
    const [x, y, z] = [cut.positions[i * 3], cut.positions[i * 3 + 1], cut.positions[i * 3 + 2]];
    assert.ok(Math.abs(y - meshHeight(mesh, x, z)) < 1e-4, `new vertex ${i} off the mesh`);
  }
  // Its triangles still face up.
  for (let t = 0; t < cut.indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => cut.indices[t + k]).map((i) => [cut.positions[i * 3], cut.positions[i * 3 + 2]]);
    const normalY = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
    assert.ok(normalY >= -1e-9, `triangle ${t / 3} faces down`);
  }
});
