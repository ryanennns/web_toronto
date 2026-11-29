import { sampleHeight, type Terrain } from "../common/terrain.ts";

export interface TerrainMeshArrays {
  // Scene space: x east, y up (metres above the water level), z south.
  positions: Float32Array;
  // Onto the relief map, whose first row is the north edge (v = 1).
  uvs: Float32Array;
  indices: Uint32Array;
  columns: number;
  rows: number;
  // The grid: its north-west vertex at scene (west, -north), a vertex every
  // `step` metres.
  west: number;
  north: number;
  step: number;
}

// A grid of vertices every `cells` cells over the whole terrain, each at the
// terrain's height there less waterLevel, so the water sits at y = 0. Where
// there's no data (the lake), or ground below the water, it's at 0 too.
export function terrainMeshArrays(
  terrain: Terrain,
  waterLevel: number,
  cells: number,
): TerrainMeshArrays {
  const step = terrain.cell * cells;
  const spanX = terrain.width * terrain.cell;
  const spanY = terrain.height * terrain.cell;
  const columns = Math.ceil(spanX / step) + 1;
  const rows = Math.ceil(spanY / step) + 1;
  const positions = new Float32Array(columns * rows * 3);
  const uvs = new Float32Array(columns * rows * 2);
  for (let r = 0; r < rows; r++) {
    const down = Math.min(spanY, r * step);
    const y = terrain.north - down;
    for (let c = 0; c < columns; c++) {
      const across = Math.min(spanX, c * step);
      const x = terrain.west + across;
      const h = sampleHeight(terrain, x, y);
      const k = r * columns + c;
      positions[k * 3] = x;
      // Never below the water: the few hollows under it (a pit, the edge of
      // the lakebed) would dip the cover toward the lines beneath.
      positions[k * 3 + 1] = Number.isNaN(h) ? 0 : Math.max(0, h - waterLevel);
      positions[k * 3 + 2] = -y;
      uvs[k * 2] = across / spanX;
      uvs[k * 2 + 1] = 1 - down / spanY;
    }
  }
  // Two triangles a quad, wound counter-clockwise seen from above.
  const indices = new Uint32Array((columns - 1) * (rows - 1) * 6);
  let n = 0;
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < columns - 1; c++) {
      const nw = r * columns + c;
      const ne = nw + 1;
      const sw = nw + columns;
      const se = sw + 1;
      indices.set([nw, sw, ne, ne, sw, se], n);
      n += 6;
    }
  }
  return { positions, uvs, indices, columns, rows, west: terrain.west, north: terrain.north, step };
}

// Where scene (x, z) falls on the grid: its quad's corners, as vertex
// indices, and how far across it it is (u east, v south, 0 to 1), or
// undefined off the mesh.
function quadAt(mesh: TerrainMeshArrays, x: number, z: number) {
  const fc = (x - mesh.west) / mesh.step;
  const fr = (z + mesh.north) / mesh.step;
  if (!(fc >= 0 && fr >= 0 && fc <= mesh.columns - 1 && fr <= mesh.rows - 1)) return undefined;
  const c = Math.min(mesh.columns - 2, Math.floor(fc));
  const r = Math.min(mesh.rows - 2, Math.floor(fr));
  const nw = r * mesh.columns + c;
  const se = nw + mesh.columns + 1;
  // From the vertices themselves: the last column and row may be short.
  const [x0, z0] = [mesh.positions[nw * 3], mesh.positions[nw * 3 + 2]];
  const [x1, z1] = [mesh.positions[se * 3], mesh.positions[se * 3 + 2]];
  const u = Math.min(1, Math.max(0, (x - x0) / (x1 - x0)));
  const v = Math.min(1, Math.max(0, (z - z0) / (z1 - z0)));
  return { nw, ne: nw + 1, sw: nw + mesh.columns, se, u, v };
}

// The mesh's height at scene (x, z), on the triangle it's drawn with (the
// quad's diagonal runs north-east to south-west), or NaN off it.
export function meshHeight(mesh: TerrainMeshArrays, x: number, z: number): number {
  const q = quadAt(mesh, x, z);
  if (!q) return NaN;
  const h = (k: number) => mesh.positions[k * 3 + 1];
  return q.u + q.v <= 1
    ? h(q.nw) + (h(q.ne) - h(q.nw)) * q.u + (h(q.sw) - h(q.nw)) * q.v
    : h(q.se) + (h(q.sw) - h(q.se)) * (1 - q.u) + (h(q.ne) - h(q.se)) * (1 - q.v);
}

// Lifts the mesh so that at each point (scene x, z) it's at least y: the
// corners of the triangle the point is on are raised to it, so the triangle
// is everywhere at or over it there. In place.
export function raiseMesh(
  mesh: TerrainMeshArrays,
  points: ReadonlyArray<{ x: number; z: number; y: number }>,
) {
  for (const p of points) {
    const q = quadAt(mesh, p.x, p.z);
    if (!q) continue;
    const corners = q.u + q.v <= 1 ? [q.nw, q.ne, q.sw] : [q.ne, q.sw, q.se];
    for (const k of corners) {
      const i = k * 3 + 1;
      if (mesh.positions[i] < p.y) mesh.positions[i] = p.y;
    }
  }
}

type Point2 = readonly [number, number];

// The parts of convex polygon `piece` outside convex polygon `hole`, as
// convex polygons: split along each of the hole's edges in turn, keeping
// what's beyond it, until only what's inside is left (and dropped).
export function subtractConvex(piece: Point2[], hole: ReadonlyArray<Point2>): Point2[][] {
  // The hole's winding, so "outside an edge" means the same thing for any.
  let area = 0;
  hole.forEach((a, i) => {
    const b = hole[(i + 1) % hole.length];
    area += a[0] * b[1] - b[0] * a[1];
  });
  const sign = Math.sign(area) || 1;
  const outside: Point2[][] = [];
  let inside = piece;
  for (let i = 0; i < hole.length && inside.length >= 3; i++) {
    const a = hole[i];
    const b = hole[(i + 1) % hole.length];
    // > 0 to the hole's inside of edge a→b.
    const side = (p: Point2) =>
      sign * ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
    const keepIn: Point2[] = [];
    const keepOut: Point2[] = [];
    inside.forEach((p, k) => {
      const q = inside[(k + 1) % inside.length];
      const sp = side(p);
      const sq = side(q);
      if (sp >= 0) keepIn.push(p);
      if (sp <= 0) keepOut.push(p);
      if ((sp > 0 && sq < 0) || (sp < 0 && sq > 0)) {
        const t = sp / (sp - sq);
        const x: Point2 = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
        keepIn.push(x);
        keepOut.push(x);
      }
    });
    if (keepOut.length >= 3 && polygonArea(keepOut) > 1e-6) outside.push(keepOut);
    inside = keepIn;
  }
  // The hole missed the piece entirely: it's all outside, as it was.
  if (inside.length >= 3 && polygonArea(inside) <= 1e-6) return [piece];
  return outside;
}

function polygonArea(polygon: Point2[]) {
  let area = 0;
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length];
    area += a[0] * b[1] - b[0] * a[1];
  });
  return Math.abs(area) / 2;
}

// The mesh with holes cut in it: every convex polygon in `holes` (scene x,
// z) removed. Triangles they touch are replaced by what's left of them,
// their new vertices on the triangle's plane, its map stretched over them.
export function cutMesh(mesh: TerrainMeshArrays, holes: ReadonlyArray<ReadonlyArray<Point2>>): TerrainMeshArrays {
  // The triangles each hole might touch, by the grid cells its box covers.
  const touched = new Map<number, Array<ReadonlyArray<Point2>>>();
  for (const hole of holes) {
    const xs = hole.map((p) => p[0]);
    const zs = hole.map((p) => p[1]);
    const c0 = Math.max(0, Math.floor((Math.min(...xs) - mesh.west) / mesh.step));
    const c1 = Math.min(mesh.columns - 2, Math.floor((Math.max(...xs) - mesh.west) / mesh.step));
    const r0 = Math.max(0, Math.floor((Math.min(...zs) + mesh.north) / mesh.step));
    const r1 = Math.min(mesh.rows - 2, Math.floor((Math.max(...zs) + mesh.north) / mesh.step));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        // Quad (r, c)'s two triangles are 2 × (r × (columns - 1) + c) and the next.
        const t = 2 * (r * (mesh.columns - 1) + c);
        for (const k of [t, t + 1]) {
          const list = touched.get(k) ?? [];
          list.push(hole);
          touched.set(k, list);
        }
      }
    }
  }
  if (!touched.size) return mesh;

  const kept = mesh.indices.slice();
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const base = mesh.positions.length / 3;
  for (const [t, cuts] of touched) {
    const corners = [...mesh.indices.subarray(t * 3, t * 3 + 3)];
    const [p0, p1, p2] = corners.map(
      (k) => [mesh.positions[k * 3], mesh.positions[k * 3 + 2]] as Point2,
    );
    let pieces: Point2[][] = [[p0, p1, p2]];
    for (const hole of cuts) pieces = pieces.flatMap((piece) => subtractConvex(piece, hole));
    if (pieces.length === 1 && pieces[0].length === 3 && pieces[0].every((p, i) => p === [p0, p1, p2][i]))
      continue; // untouched after all
    // Barycentric weights on the original triangle, for heights and UVs.
    const det = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p2[0] - p0[0]) * (p1[1] - p0[1]);
    const weights = (p: Point2) => {
      const w1 = ((p[0] - p0[0]) * (p2[1] - p0[1]) - (p2[0] - p0[0]) * (p[1] - p0[1])) / det;
      const w2 = ((p1[0] - p0[0]) * (p[1] - p0[1]) - (p[0] - p0[0]) * (p1[1] - p0[1])) / det;
      return [1 - w1 - w2, w1, w2];
    };
    // The triangle's gone, as a degenerate one; its pieces are added.
    kept.fill(corners[0], t * 3, t * 3 + 3);
    for (const piece of pieces) {
      const first = base + positions.length / 3;
      for (const p of piece) {
        const w = weights(p);
        const at = (array: Float32Array, stride: number, axis: number) =>
          corners.reduce((sum, k, n) => sum + array[k * stride + axis] * w[n], 0);
        positions.push(p[0], at(mesh.positions, 3, 1), p[1]);
        uvs.push(at(mesh.uvs, 2, 0), at(mesh.uvs, 2, 1));
      }
      // A fan, wound as the triangle was (counter-clockwise from above).
      const flip = polygonSignedArea(piece) * polygonSignedArea([p0, p1, p2]) < 0;
      for (let k = 1; k + 1 < piece.length; k++)
        indices.push(first, flip ? first + k + 1 : first + k, flip ? first + k : first + k + 1);
    }
  }
  const outPositions = new Float32Array(mesh.positions.length + positions.length);
  outPositions.set(mesh.positions);
  outPositions.set(positions, mesh.positions.length);
  const outUvs = new Float32Array(mesh.uvs.length + uvs.length);
  outUvs.set(mesh.uvs);
  outUvs.set(uvs, mesh.uvs.length);
  const outIndices = new Uint32Array(kept.length + indices.length);
  outIndices.set(kept);
  outIndices.set(indices, kept.length);
  return { ...mesh, positions: outPositions, uvs: outUvs, indices: outIndices };
}

function polygonSignedArea(polygon: Point2[]) {
  let area = 0;
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length];
    area += a[0] * b[1] - b[0] * a[1];
  });
  return area / 2;
}
