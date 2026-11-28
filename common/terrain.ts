// The baked heightmap (scripts/build-terrain.ts) and the shaded relief map
// drawn from it (scripts/bake-terrain-map.ts).

export interface TerrainMeta {
  width: number;
  height: number;
  // Metres per cell; the grid's north-west corner in local metres.
  cell: number;
  west: number;
  north: number;
  // Stored values are base + value × step metres; nodata where there's none.
  base: number;
  step: number;
  nodata: number;
  // Hydro-flattened water inside the survey is at this level.
  water_level: number;
  elevation: { min: number; p2: number; p50: number; p98: number; max: number };
}

export interface Terrain {
  width: number;
  height: number;
  cell: number;
  west: number;
  north: number;
  // Metres, row-major from the north-west; NaN where there's no data (lake).
  heights: Float32Array;
}

export function decodeTerrain(meta: TerrainMeta, bytes: Uint8Array): Terrain {
  const count = meta.width * meta.height;
  if (bytes.byteLength !== count * 2)
    throw new Error(`expected ${count * 2} bytes of terrain, got ${bytes.byteLength}`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const heights = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const v = view.getUint16(i * 2, true);
    heights[i] = v === meta.nodata ? NaN : meta.base + v * meta.step;
  }
  const { width, height, cell, west, north } = meta;
  return { width, height, cell, west, north, heights };
}

// The height at local (x, y) metres, bilinear between cell centres; cells
// with no data are left out, and NaN if all four (or the point) are outside.
export function sampleHeight(terrain: Terrain, x: number, y: number): number {
  const fx = (x - terrain.west) / terrain.cell - 0.5;
  const fy = (terrain.north - y) / terrain.cell - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  let sum = 0;
  let weights = 0;
  for (const [cx, cy, w] of [
    [x0, y0, (1 - tx) * (1 - ty)],
    [x0 + 1, y0, tx * (1 - ty)],
    [x0, y0 + 1, (1 - tx) * ty],
    [x0 + 1, y0 + 1, tx * ty],
  ]) {
    if (w === 0 || cx < 0 || cy < 0 || cx >= terrain.width || cy >= terrain.height)
      continue;
    const v = terrain.heights[cy * terrain.width + cx];
    if (Number.isNaN(v)) continue;
    sum += v * w;
    weights += w;
  }
  return weights > 0 ? sum / weights : NaN;
}

type Rgb = readonly [number, number, number];

export interface ReliefOptions {
  // The tint runs from low to high metres; heights beyond are clamped.
  low: number;
  high: number;
  // Water (see waterMask): no data, within waterTolerance of waterLevel, or
  // hydro-flattened, flat to flatTolerance across its 3×3 neighbourhood.
  waterLevel: number;
  waterTolerance: number;
  flatTolerance: number;
  water: Rgb;
  // Hypsometric tint: [fraction from low to high, colour], ascending.
  ramp: ReadonlyArray<readonly [number, Rgb]>;
  // Light from this azimuth (degrees clockwise from north) and altitude.
  azimuth: number;
  altitude: number;
  // Slopes are steepened this many times for shading only: Toronto's are
  // gentle, and at true scale only the valleys and bluffs would show.
  exaggeration: number;
  // Light on a slope facing away from the sun, as a fraction of flat ground.
  ambient: number;
  // A thin darker line every contourInterval metres (0 for none), at
  // contourStrength (0 to 1) darkening.
  contourInterval: number;
  contourStrength: number;
}

export const DEFAULT_RELIEF: Omit<ReliefOptions, "low" | "high" | "waterLevel"> = {
  waterTolerance: 0.1,
  flatTolerance: 0.01,
  water: [104, 150, 196],
  ramp: [
    [0, [84, 140, 84]],
    [0.3, [158, 180, 104]],
    [0.6, [214, 190, 126]],
    [0.85, [196, 156, 120]],
    [1, [240, 232, 220]],
  ],
  azimuth: 315,
  altitude: 45,
  exaggeration: 4,
  ambient: 0.45,
  contourInterval: 10,
  contourStrength: 0.18,
};

export function tint(ramp: ReliefOptions["ramp"], t: number): Rgb {
  const at = Math.min(1, Math.max(0, t));
  for (let k = 1; k < ramp.length; k++) {
    const [b, cb] = ramp[k];
    if (at > b) continue;
    const [a, ca] = ramp[k - 1];
    const f = b === a ? 0 : (at - a) / (b - a);
    return [0, 1, 2].map((n) => ca[n] + (cb[n] - ca[n]) * f) as unknown as Rgb;
  }
  return ramp[ramp.length - 1][1];
}

// Which cells are water: Lake Ontario past the survey's edge has no data;
// inside it, the lidar's water is hydro-flattened, to about 74.0–74.1 m in
// most of the lake but 74.7 m in places, and ponds and reservoirs to their
// own levels. Ground is never quite flat to the centimetre over 60 m, so
// water is: no data, near the lake's level, or flat across its neighbours.
export function waterMask(
  terrain: Terrain,
  options: Pick<ReliefOptions, "waterLevel" | "waterTolerance" | "flatTolerance">,
): Uint8Array {
  const { width, height, heights } = terrain;
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const h = heights[i];
      if (Number.isNaN(h) || Math.abs(h - options.waterLevel) <= options.waterTolerance) {
        mask[i] = 1;
        continue;
      }
      let low = h;
      let high = h;
      let neighbours = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const v = heights[ny * width + nx];
          if (Number.isNaN(v)) continue;
          neighbours++;
          low = Math.min(low, v);
          high = Math.max(high, v);
        }
      }
      // A lone cell, all its neighbours missing, is spray off the edge.
      if (neighbours === 0 || high - low <= options.flatTolerance) mask[i] = 1;
    }
  }
  return mask;
}

// The terrain as an RGBA image, one pixel per cell, north row first:
// hypsometric tint by height, darkened and lightened by a hillshade, with
// fine contours. Water is flat blue. Every pixel is opaque; translucency is
// the renderer's business.
export function shadeRelief(
  terrain: Terrain,
  options: ReliefOptions,
): Uint8ClampedArray<ArrayBuffer> {
  const { width, height, cell, heights } = terrain;
  const o = options;
  const rgba = new Uint8ClampedArray(width * height * 4);
  const az = (o.azimuth * Math.PI) / 180;
  const alt = (o.altitude * Math.PI) / 180;
  // Toward the light, x east, y north, z up.
  const light = [
    Math.sin(az) * Math.cos(alt),
    Math.cos(az) * Math.cos(alt),
    Math.sin(alt),
  ];
  const flat = light[2];
  const water = waterMask(terrain, o);
  // A neighbour's height, or the centre's where it has none or is off the grid.
  const at = (x: number, y: number, fallback: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return fallback;
    const h = heights[y * width + x];
    return Number.isNaN(h) ? fallback : h;
  };
  const band = (h: number) =>
    o.contourInterval > 0 ? Math.floor(h / o.contourInterval) : 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const h = heights[i];
      let rgb: Rgb;
      if (water[i]) rgb = o.water;
      else {
        // Horn's 3×3 gradient; row y - 1 is north.
        const nw = at(x - 1, y - 1, h), n = at(x, y - 1, h), ne = at(x + 1, y - 1, h);
        const w = at(x - 1, y, h), e = at(x + 1, y, h);
        const sw = at(x - 1, y + 1, h), s = at(x, y + 1, h), se = at(x + 1, y + 1, h);
        const dzdx = (ne + 2 * e + se - (nw + 2 * w + sw)) / (8 * cell);
        const dzdy = (nw + 2 * n + ne - (sw + 2 * s + se)) / (8 * cell);
        const nx = -dzdx * o.exaggeration;
        const ny = -dzdy * o.exaggeration;
        const lit =
          Math.max(0, nx * light[0] + ny * light[1] + light[2]) /
          Math.hypot(nx, ny, 1) /
          flat;
        let brightness = o.ambient + (1 - o.ambient) * lit;
        // A contour where this cell's band differs from its east or south
        // neighbour's, so each line is one cell wide.
        const b = band(h);
        if (
          o.contourInterval > 0 &&
          ((x + 1 < width && !water[i + 1] && band(heights[i + 1]) !== b) ||
            (y + 1 < height && !water[i + width] && band(heights[i + width]) !== b))
        )
          brightness *= 1 - o.contourStrength;
        const base = tint(o.ramp, (h - o.low) / (o.high - o.low));
        rgb = [base[0] * brightness, base[1] * brightness, base[2] * brightness];
      }
      rgba[i * 4] = rgb[0];
      rgba[i * 4 + 1] = rgb[1];
      rgba[i * 4 + 2] = rgb[2];
      rgba[i * 4 + 3] = 255;
    }
  }
  return rgba;
}
