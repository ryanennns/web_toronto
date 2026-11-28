import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_RELIEF,
  decodeTerrain,
  shadeRelief,
  waterMask,
  type ReliefOptions,
  type TerrainMeta,
} from "../common/terrain.ts";
import { encodePng } from "./png.ts";

// Bakes the heightmap from scripts/build-terrain.ts into a shaded relief map
// for the 3D client to drape over the city: a hypsometric tint, hillshade
// and 10 m contours, one pixel per 20 m cell.
//
//   node scripts/bake-terrain-map.ts
//
// Reads threejs_client/public/terrain.{bin,json}; writes terrain-map.png
// there, and terrain-map.json with what the colours mean, for a legend.

const dir = new URL("../threejs_client/public/", import.meta.url).pathname;
const meta: TerrainMeta = JSON.parse(
  readFileSync(join(dir, "terrain.json"), "utf8"),
);
const terrain = decodeTerrain(meta, readFileSync(join(dir, "terrain.bin")));

// The tint spans from the water's edge to the 98th percentile, so the
// handful of hills north of the city don't wash out the rest.
const options: ReliefOptions = {
  ...DEFAULT_RELIEF,
  low: meta.water_level,
  high: Math.ceil(meta.elevation.p98 / 10) * 10,
  waterLevel: meta.water_level,
};

const started = performance.now();
const rgba = shadeRelief(terrain, options);
const water = waterMask(terrain, options);
let missing = 0;
let flattened = 0;
for (let i = 0; i < water.length; i++)
  if (water[i]) Number.isNaN(terrain.heights[i]) ? missing++ : flattened++;
const png = encodePng(terrain.width, terrain.height, rgba);
writeFileSync(join(dir, "terrain-map.png"), png);
writeFileSync(
  join(dir, "terrain-map.json"),
  JSON.stringify(
    {
      image: "terrain-map.png",
      width: terrain.width,
      height: terrain.height,
      // The image covers the heightmap's grid exactly, cell for pixel.
      cell: terrain.cell,
      west: terrain.west,
      north: terrain.north,
      ...options,
    },
    null,
    2,
  ) + "\n",
);
console.log(
  `baked ${terrain.width}×${terrain.height} px relief map (${(png.length / 1e6).toFixed(1)} MB) in ${((performance.now() - started) / 1000).toFixed(1)} s: tint ${options.low}–${options.high} m, light from ${options.azimuth}° at ${options.altitude}°, slopes ×${options.exaggeration}, contours every ${options.contourInterval} m`,
);
console.log(
  `water: ${missing} cells with no data, ${flattened} flattened or at the lake's level (${(((missing + flattened) / water.length) * 100).toFixed(1)}% of the map)`,
);
