// Just enough of GeoTIFF to read what an ArcGIS ImageServer's exportImage
// returns for a Float32 DTM: one band, uncompressed, in tiles or strips,
// georeferenced by a tiepoint and pixel scale in geographic degrees.

export interface GeoGrid {
  width: number;
  height: number;
  // Longitude and latitude of the top-left corner of the top-left pixel.
  west: number;
  north: number;
  // Degrees per pixel, both positive (rows run south).
  dx: number;
  dy: number;
  // Row-major from the north-west; NaN where there's no data.
  values: Float32Array;
}

const TYPE_SIZE: Record<number, number> = {
  1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8,
};

export function readGeoTiff(bytes: Uint8Array, nodataAbove = 1e30): GeoGrid {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const order = String.fromCharCode(bytes[0], bytes[1]);
  if (order !== "II" && order !== "MM") {
    const text = new TextDecoder().decode(bytes.subarray(0, 300));
    throw new Error(`not a TIFF: ${text}`);
  }
  const le = order === "II";
  const u16 = (o: number) => view.getUint16(o, le);
  const u32 = (o: number) => view.getUint32(o, le);
  if (u16(2) !== 42) throw new Error(`unsupported TIFF version ${u16(2)}`);

  const ifd = u32(4);
  const tags = new Map<number, number[]>();
  for (let i = 0; i < u16(ifd); i++) {
    const entry = ifd + 2 + i * 12;
    const tag = u16(entry);
    const type = u16(entry + 2);
    const count = u32(entry + 4);
    const size = (TYPE_SIZE[type] ?? 1) * count;
    const at = size <= 4 ? entry + 8 : u32(entry + 8);
    const values: number[] = [];
    for (let k = 0; k < count; k++) {
      if (type === 3) values.push(u16(at + 2 * k));
      else if (type === 4) values.push(u32(at + 4 * k));
      else if (type === 12) values.push(view.getFloat64(at + 8 * k, le));
      else if (type === 11) values.push(view.getFloat32(at + 4 * k, le));
      else values.push(bytes[at + k]);
    }
    tags.set(tag, values);
  }
  const one = (tag: number, fallback?: number) => {
    const value = tags.get(tag)?.[0] ?? fallback;
    if (value === undefined) throw new Error(`TIFF tag ${tag} missing`);
    return value;
  };

  const width = one(256);
  const height = one(257);
  if (one(258) !== 32 || one(339, 1) !== 3)
    throw new Error("expected 32-bit float samples");
  if (one(277, 1) !== 1) throw new Error("expected one band");
  if (one(259, 1) !== 1) throw new Error("expected an uncompressed TIFF");
  const scale = tags.get(33550);
  const tiepoint = tags.get(33922);
  if (!scale || !tiepoint) throw new Error("no GeoTIFF georeferencing");
  // Raster (i, j) = tiepoint[0..1] is at model (x, y) = tiepoint[3..4].
  const dx = scale[0];
  const dy = scale[1];
  const west = tiepoint[3] - tiepoint[0] * dx;
  const north = tiepoint[4] + tiepoint[1] * dy;

  // Tiles if there's a tile width, otherwise strips of full rows.
  const tiled = tags.has(322);
  const blockWidth = tiled ? one(322) : width;
  const blockHeight = tiled ? one(323) : one(278, height);
  const offsets = tags.get(tiled ? 324 : 273)!;
  const across = Math.ceil(width / blockWidth);

  const values = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const blockRow = Math.floor(y / blockHeight);
    const inRow = y % blockHeight;
    for (let x = 0; x < width; x++) {
      const block = blockRow * across + Math.floor(x / blockWidth);
      const v = view.getFloat32(
        offsets[block] + (inRow * blockWidth + (x % blockWidth)) * 4,
        le,
      );
      values[y * width + x] = Number.isFinite(v) && v < nodataAbove ? v : NaN;
    }
  }
  return { width, height, west, north, dx, dy, values };
}

// The grid's value at a longitude and latitude, bilinear between pixel
// centres. Where some of the four pixels have no data, the others are used;
// NaN if none do, or outside the grid.
export function sampleGeoGrid(
  grid: GeoGrid,
  longitude: number,
  latitude: number,
): number {
  const fx = (longitude - grid.west) / grid.dx - 0.5;
  const fy = (grid.north - latitude) / grid.dy - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  let sum = 0;
  let weights = 0;
  for (const [x, y, w] of [
    [x0, y0, (1 - tx) * (1 - ty)],
    [x0 + 1, y0, tx * (1 - ty)],
    [x0, y0 + 1, (1 - tx) * ty],
    [x0 + 1, y0 + 1, tx * ty],
  ]) {
    if (x < 0 || y < 0 || x >= grid.width || y >= grid.height) continue;
    const v = grid.values[y * grid.width + x];
    if (Number.isNaN(v) || w === 0) continue;
    sum += v * w;
    weights += w;
  }
  return weights > 0 ? sum / weights : NaN;
}
