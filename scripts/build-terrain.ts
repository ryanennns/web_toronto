import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { toGeographic } from "../common/coordinates.ts";
import { readGeoTiff, sampleGeoGrid, type GeoGrid } from "./geotiff.ts";

// Bakes Toronto's bare-earth elevation into a heightmap on the scene's
// local metre grid, from the Ontario Digital Terrain Model (Lidar-Derived),
// which Geospatial Ontario serves at 0.5 m from an ArcGIS ImageServer.
//
//   node scripts/build-terrain.ts [--refresh]
//
// Source tiles are cached in .cache/ontario-dtm/ (--refresh fetches them
// again). Writes threejs_client/public/terrain.bin and terrain.json.

const SERVICE =
  "https://ws.geoservices.lrc.gov.on.ca/arcgis5/rest/services/Elevation/Ontario_DTM_LidarDerived/ImageServer";

// The heightmap: local x (east) and y (north) in metres, Union at 0, 0.
const GRID = { west: -22_000, east: 22_000, south: -8_000, north: 24_000 };
const CELL = 20;
// Heights are stored as Uint16 steps of STEP metres above BASE; 0 is no
// data (Lake Ontario, which the DTM leaves empty).
const BASE = 60;
const STEP = 0.005;

// What's fetched, in degrees, with a margin round the grid: TILES_X by
// TILES_Y requests of square pixels SOURCE_PIXEL degrees across (about 10 m
// east-west and 14 m north-south). Square pixels matter: the server widens
// the box of a request whose pixels aren't, without saying so. At this
// scale the service reads its overviews of the GTA 2023 lidar; asked for
// 2 m or finer it returns no data for most of the city (all but downtown).
const FETCH = { west: -79.66, east: -79.1, south: 43.565, north: 43.87 };
const SOURCE_PIXEL = 0.000125;
const TILES_X = 4;
const TILES_Y = 3;

const root = new URL("..", import.meta.url).pathname;
const cacheDir = join(root, ".cache/ontario-dtm");
const outDir = join(root, "threejs_client/public");
const refresh = process.argv.includes("--refresh");

async function fetchTile(i: number, j: number): Promise<GeoGrid> {
  const path = join(cacheDir, `tile-${i}-${j}.tif`);
  if (refresh || !existsSync(path)) {
    const across = Math.round((FETCH.east - FETCH.west) / SOURCE_PIXEL);
    const down = Math.round((FETCH.north - FETCH.south) / SOURCE_PIXEL);
    const x0 = Math.floor((across * i) / TILES_X);
    const x1 = Math.floor((across * (i + 1)) / TILES_X);
    const y0 = Math.floor((down * j) / TILES_Y);
    const y1 = Math.floor((down * (j + 1)) / TILES_Y);
    const bbox = [
      FETCH.west + x0 * SOURCE_PIXEL,
      FETCH.north - y1 * SOURCE_PIXEL,
      FETCH.west + x1 * SOURCE_PIXEL,
      FETCH.north - y0 * SOURCE_PIXEL,
    ];
    const query = new URLSearchParams({
      bbox: bbox.map((v) => v.toFixed(6)).join(","),
      bboxSR: "4326",
      imageSR: "4326",
      size: `${x1 - x0},${y1 - y0}`,
      format: "tiff",
      pixelType: "F32",
      interpolation: "RSP_BilinearInterpolation",
      f: "image",
    });
    let bytes: Uint8Array | undefined;
    for (let attempt = 1; !bytes; attempt++) {
      try {
        const response = await fetch(`${SERVICE}/exportImage?${query}`, {
          signal: AbortSignal.timeout(120_000),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        bytes = new Uint8Array(await response.arrayBuffer());
        readGeoTiff(bytes); // a JSON error comes back with a 200
      } catch (error) {
        bytes = undefined;
        if (attempt === 3) throw error;
        console.log(`tile ${i},${j}: ${error}; retrying`);
      }
    }
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(path, bytes);
    console.log(
      `tile ${i},${j}: fetched ${x1 - x0}×${y1 - y0} px, ${(bytes.length / 1e6).toFixed(1)} MB`,
    );
  }
  return readGeoTiff(readFileSync(path));
}

const tiles: GeoGrid[] = [];
for (let j = 0; j < TILES_Y; j++)
  for (let i = 0; i < TILES_X; i++) tiles.push(await fetchTile(i, j));

const tileAt = (longitude: number, latitude: number) =>
  tiles.find(
    (t) =>
      longitude >= t.west &&
      longitude < t.west + t.width * t.dx &&
      latitude <= t.north &&
      latitude > t.north - t.height * t.dy,
  );

// Each cell is the mean of four samples a quarter-cell from its centre, so
// the 10–14 m source isn't just point-sampled; it's lake if half are empty.
const width = (GRID.east - GRID.west) / CELL;
const height = (GRID.north - GRID.south) / CELL;
const heights = new Uint16Array(width * height);
const land: number[] = [];
const quarter = CELL / 4;
let missing = 0;
for (let row = 0; row < height; row++) {
  const y = GRID.north - (row + 0.5) * CELL;
  for (let col = 0; col < width; col++) {
    const x = GRID.west + (col + 0.5) * CELL;
    const centre = toGeographic({ x, y, z: 0 });
    const metresPerDegreeLat = 111_132;
    const metresPerDegreeLon =
      111_320 * Math.cos((centre.latitude * Math.PI) / 180);
    let sum = 0;
    let count = 0;
    for (const [ex, ny] of [
      [-quarter, -quarter],
      [quarter, -quarter],
      [-quarter, quarter],
      [quarter, quarter],
    ]) {
      const longitude = centre.longitude + ex / metresPerDegreeLon;
      const latitude = centre.latitude + ny / metresPerDegreeLat;
      const tile = tileAt(longitude, latitude);
      if (!tile) {
        missing++;
        continue;
      }
      const v = sampleGeoGrid(tile, longitude, latitude);
      if (Number.isNaN(v)) continue;
      sum += v;
      count++;
    }
    if (count < 2) continue;
    const metres = sum / count;
    heights[row * width + col] = Math.min(
      65_535,
      Math.max(1, Math.round((metres - BASE) / STEP)),
    );
    land.push(metres);
  }
}
if (missing) throw new Error(`${missing} samples fell outside every tile`);

land.sort((a, b) => a - b);
const percentile = (p: number) =>
  Math.round(land[Math.floor(p * (land.length - 1))] * 100) / 100;

// Lake Ontario past the survey's edge has no data, but water inside it (the
// harbour, round the Islands, river mouths) is hydro-flattened to one level:
// the most common height, to the centimetre, among the lowest cells.
const counts = new Map<number, number>();
for (const metres of land.slice(0, Math.floor(land.length * 0.05))) {
  const cm = Math.round(metres * 100);
  counts.set(cm, (counts.get(cm) ?? 0) + 1);
}
const [waterCm, waterCells] = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a));
const waterLevel = waterCm / 100;
const flattened = land.filter((m) => Math.abs(m - waterLevel) <= 0.05).length;
const meta = {
  source:
    "Ontario Digital Terrain Model (Lidar-Derived), Geospatial Ontario, Ontario Ministry of Natural Resources",
  service: SERVICE,
  attribution:
    "Contains information licensed under the Open Government Licence – Ontario.",
  vertical_datum: "CGVD2013 (orthometric metres)",
  fetched: new Date().toISOString().slice(0, 10),
  // Row-major, north row first, west column first; each value is the height
  // at its cell's centre: base + value × step metres, or no data at 0.
  format: "uint16le",
  width,
  height,
  cell: CELL,
  west: GRID.west,
  north: GRID.north,
  base: BASE,
  step: STEP,
  nodata: 0,
  land_fraction: Math.round((land.length / (width * height)) * 1e4) / 1e4,
  // Cells within 5 cm of this are flattened water, not ground.
  water_level: waterLevel,
  elevation: {
    min: percentile(0),
    p2: percentile(0.02),
    p50: percentile(0.5),
    p98: percentile(0.98),
    max: percentile(1),
  },
};

writeFileSync(join(outDir, "terrain.bin"), new Uint8Array(heights.buffer));
writeFileSync(join(outDir, "terrain.json"), JSON.stringify(meta, null, 2) + "\n");
console.log(
  `wrote ${width}×${height} cells of ${CELL} m (${((heights.byteLength) / 1e6).toFixed(1)} MB) to ${outDir}/terrain.{bin,json}`,
);
console.log(
  `${(meta.land_fraction * 100).toFixed(1)}% has data; elevation`,
  meta.elevation,
);
console.log(
  `water flattened to ${waterLevel} m (${waterCells} cells at that centimetre, ${flattened} within 5 cm, ${((flattened / (width * height)) * 100).toFixed(1)}% of the grid)`,
);
