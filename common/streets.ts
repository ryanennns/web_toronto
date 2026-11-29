// Toronto's streets, from the City of Toronto's Toronto Centreline (TCL)
// (scripts/build-streets.ts): every road's centreline in the scene's local
// metres (common/coordinates.ts), by class.
//
// streets.json says what's in streets.bin: for each class, in order, its
// polylines' vertex counts; streets.bin is every class's vertices, in the
// same order, as little-endian Float32 x, y pairs.

export const STREET_CLASSES = [
  "expressway",
  "major",
  "minor",
  "collector",
  "local",
  "laneway",
] as const;
export type StreetClass = (typeof STREET_CLASSES)[number];

// TCL's FEATURE_CODE_DESC of each road it has, by class. Its trails,
// walkways, railways, rivers, shorelines, hydro lines, ferry routes and
// geostatistical lines aren't streets. "Pending" and "Other" are streets
// the City hasn't classed (Tecumseth St, the Island's roads).
export const TCL_CLASSES: Record<string, StreetClass> = {
  Expressway: "expressway",
  "Expressway Ramp": "expressway",
  "Major Arterial": "major",
  "Major Arterial Ramp": "major",
  "Minor Arterial": "minor",
  "Minor Arterial Ramp": "minor",
  Collector: "collector",
  "Collector Ramp": "collector",
  "Other Ramp": "collector",
  "Access Road": "collector",
  Busway: "collector",
  Local: "local",
  Pending: "local",
  Other: "local",
  Laneway: "laneway",
};

export interface StreetsMeta {
  source: string;
  dataset: string;
  attribution: string;
  fetched: string;
  // Each class's polylines' vertex counts, in streets.bin's order.
  classes: Array<{ name: StreetClass; counts: number[]; length_km: number }>;
}

export interface Streets {
  // Each class's polylines, local x (east), y (north) metres, flat pairs.
  classes: Array<{ name: StreetClass; polylines: Float32Array[] }>;
}

export function decodeStreets(meta: StreetsMeta, bytes: Uint8Array): Streets {
  const total = meta.classes.reduce((n, c) => n + c.counts.reduce((a, b) => a + b, 0), 0);
  if (bytes.byteLength !== total * 8)
    throw new Error(`expected ${total * 8} bytes of streets, got ${bytes.byteLength}`);
  // Copied, so the floats are aligned whatever the buffer's offset.
  const all = new Float32Array(bytes.slice().buffer);
  let at = 0;
  return {
    classes: meta.classes.map(({ name, counts }) => ({
      name,
      polylines: counts.map((n) => all.subarray((at += n * 2) - n * 2, at)),
    })),
  };
}

export function encodeStreets(streets: Streets): { counts: number[][]; bytes: Uint8Array } {
  const counts = streets.classes.map((c) => c.polylines.map((p) => p.length / 2));
  const total = counts.flat().reduce((a, b) => a + b, 0);
  const all = new Float32Array(total * 2);
  let at = 0;
  for (const c of streets.classes)
    for (const p of c.polylines) {
      all.set(p, at);
      at += p.length;
    }
  return { counts, bytes: new Uint8Array(all.buffer) };
}

// A polyline's length, in metres.
export function polylineLength(p: Float32Array): number {
  let length = 0;
  for (let i = 2; i < p.length; i += 2) length += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  return length;
}
