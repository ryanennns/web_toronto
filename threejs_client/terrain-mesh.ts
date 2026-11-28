import { sampleHeight, type Terrain } from "../common/terrain.ts";

export interface TerrainMeshArrays {
  // Scene space: x east, y up (metres above the water level), z south.
  positions: Float32Array;
  // Onto the relief map, whose first row is the north edge (v = 1).
  uvs: Float32Array;
  indices: Uint32Array;
  columns: number;
  rows: number;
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
  return { positions, uvs, indices, columns, rows };
}
