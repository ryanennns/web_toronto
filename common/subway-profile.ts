// The vertical profile of a rapid transit line (subway or LRT), from what's
// known of it: the lidar ground along it (common/terrain.ts), what it runs
// in there (tunnel, bridge or open, from OpenStreetMap:
// scripts/osm-structure.ts), and controls from documents: a station's depth
// below the street, or a design top-of-rail elevation
// (data/elevation/controls.json).
//
// Open track is held to the ground, bridges span between their abutments,
// tunnels run at least minDepth under the ground (less towards a portal),
// and stations sit level at their documented depth, or defaultStationDepth
// where nothing's documented. The rest is the straightest profile through
// all that (common/profile-solver.ts).
//
// Elevations are metres in the terrain's datum (CGVD2013); every sample
// carries a confidence class:
//   A surveyed or as-built, B detailed design, C preliminary design or tied
//   to the lidar ground, D a documented depth, E assumed.

import { solveProfile } from "./profile-solver.ts";

export type StructureKind = "tunnel" | "bridge" | "open" | "unknown";

export interface StructureSpan {
  // Metres along the line's geometry from its first stop.
  from: number;
  to: number;
  kind: StructureKind;
  layer: number;
  ways: number[];
}

export interface StructureFile {
  line: string;
  source: string;
  relation_version: number;
  attribution: string;
  length: number;
  spans: StructureSpan[];
}

export type ConfidenceClass = "A" | "B" | "C" | "D" | "E";
const RANK: Record<ConfidenceClass, number> = { A: 0, B: 1, C: 2, D: 3, E: 4 };

export interface RailControl {
  id: string;
  // Metres along the line.
  s: number;
  // An elevation (metres, terrain datum), a depth below the ground there,
  // or a depth the rail is at least at.
  kind: "elevation" | "depth" | "min_depth";
  value: number;
  sigma: number;
  class: ConfidenceClass;
  // Held over this many metres either side (half a platform).
  spread: number;
}

// A design profile's top of rail (in the terrain's datum), every so often
// along the line: Line 5's 2010 EPR sheets.
export interface DesignTarget {
  s: number;
  z: number;
  sigma: number;
  class: ConfidenceClass;
}

export interface StationPosition {
  id: string;
  s: number;
}

export interface SubwayProfileOptions {
  spacing: number;
  // A light hold against bending (common/profile-solver.ts): the profile's
  // shape comes from its grade and curve limits, and its controls.
  stiffness: number;
  maxGrade: number;
  // The tightest vertical curve, metres.
  minRadius: number;
  // Rail at least this far under the ground in a tunnel...
  minDepth: number;
  // ...but only portalDepth at a portal, deepening portalRamp metres per
  // metre into the tunnel. The ground over it is the highest within
  // coverReach metres.
  portalDepth: number;
  portalRamp: number;
  coverReach: number;
  // Under a design profile, its tunnels at least this far under the lidar
  // ground (the ground at the rail itself, as the client's terrain is).
  designCover: number;
  portalShift: number;
  // Open track this close to a portal is in its approach trough, under the
  // lidar's ground by an unknown amount: held loosely.
  approach: number;
  groundSigma: number;
  approachSigma: number;
  // A tunnel shorter than this with open track at both ends is a cover (a
  // road over the line), free like a bridge.
  shortTunnel: number;
  // Platforms are this long, and held level.
  platform: number;
  flatWeight: number;
  // A tunnel station nothing documents.
  defaultStationDepth: number;
  defaultStationSigma: number;
  // A sample further than this from its nearest anchor is class E.
  anchorReach: number;
}

export const SUBWAY_PROFILE: SubwayProfileOptions = {
  spacing: 10,
  stiffness: 20,
  // TTC subway grades reach about 3.5%, its vertical curves no tighter than
  // about 1.5 km: assumptions, as QA limits, until a design standard says.
  maxGrade: 0.035,
  minRadius: 1500,
  minDepth: 6,
  portalDepth: 0,
  portalRamp: 0.05,
  coverReach: 20,
  designCover: 2.5,
  portalShift: 60,
  approach: 120,
  groundSigma: 0.5,
  approachSigma: 4,
  shortTunnel: 150,
  platform: 152,
  flatWeight: 50,
  defaultStationDepth: 9,
  defaultStationSigma: 4,
  anchorReach: 600,
};

// Line 5's twin bores have about 6 m of cover over their 6 m tunnels (2010
// EPR §3.4.1), its stations' platforms 12-25 m down, and its grades reach 5%
// (EPR §3.3.1).
export const LRT_PROFILE: SubwayProfileOptions = {
  ...SUBWAY_PROFILE,
  maxGrade: 0.05,
  minRadius: 1000,
  minDepth: 10,
  platform: 90,
  defaultStationDepth: 18,
  defaultStationSigma: 6,
};

// "portal": a tunnel's mouth, placed by a design profile (below).
export type EffectiveKind = "tunnel" | "bridge" | "open" | "cover" | "portal";

export interface ControlResult {
  id: string;
  s: number;
  kind: RailControl["kind"];
  class: ConfidenceClass;
  // The elevation it asked for (for min_depth, the highest allowed), and
  // what the profile gives there.
  target: number;
  z: number;
  residual: number;
}

export interface SubwayProfile {
  spacing: number;
  z: Float64Array;
  ground: Float64Array;
  // The highest the rail may be (Infinity for no limit): under a tunnel's
  // cover, or a min_depth control.
  upper: Float64Array;
  kind: EffectiveKind[];
  confidence: ConfidenceClass[];
  controls: ControlResult[];
  // Tunnel stations with no control, given defaultStationDepth.
  defaulted: string[];
  // Portals a design moved in (metres along the line, and by how many samples).
  shifted: Array<{ portal: number; samples: number }>;
  stats: { iterations: number; converged: boolean; bound: number; graded: number; curved: number };
}

export function spanAt(spans: StructureSpan[], s: number): StructureSpan | undefined {
  for (const span of spans) if (s >= span.from && s <= span.to) return span;
  return undefined;
}

// Maximal runs of equal values: [first index, last index, value].
function runs<T>(values: T[]): Array<[number, number, T]> {
  const out: Array<[number, number, T]> = [];
  values.forEach((v, i) => {
    const last = out.at(-1);
    if (last && last[2] === v) last[1] = i;
    else out.push([i, i, v]);
  });
  return out;
}

export function buildSubwayProfile(
  ground: ArrayLike<number>,
  spans: StructureSpan[],
  stations: StationPosition[],
  controls: RailControl[],
  options: SubwayProfileOptions,
  design: DesignTarget[] = [],
): SubwayProfile {
  const n = ground.length;
  const h = options.spacing;
  const g = Float64Array.from(ground);
  // The lake, or a hole in the lidar: the nearest ground there is.
  for (let i = 0; i < n; i++)
    if (!Number.isFinite(g[i])) {
      let k = 1;
      while (k < n && !Number.isFinite(g[i - k] ?? NaN) && !Number.isFinite(g[i + k] ?? NaN)) k++;
      g[i] = Number.isFinite(g[i - k] ?? NaN) ? g[i - k] : g[i + k];
    }

  // What each sample runs in; unknown is taken as open. A "tunnel" at layer
  // 0 or above is a covered way at grade (in the Allen Road's trench, under
  // its cross streets), not one dug under the ground.
  const raw = Array.from({ length: n }, (_, i): EffectiveKind => {
    const span = spanAt(spans, i * h);
    if (!span || span.kind === "unknown") return "open";
    if (span.kind === "tunnel" && span.layer >= 0) return "cover";
    return span.kind;
  });
  const kind: EffectiveKind[] = [...raw];
  // Portals: where a tunnel (long enough not to be a cover) meets open track
  // or a bridge; a tunnel's end at the line's end isn't one.
  const portals: number[] = [];
  for (const [a, b, k] of runs(raw)) {
    if (k !== "tunnel") continue;
    const openBefore = a > 0;
    const openAfter = b < n - 1;
    if ((b - a) * h < options.shortTunnel && openBefore && openAfter) {
      for (let i = a; i <= b; i++) kind[i] = "cover";
      continue;
    }
    if (openBefore) portals.push(a);
    if (openAfter) portals.push(b);
  }
  // A design's rail, where it has one, per sample.
  const designZ = new Float64Array(n).fill(NaN);
  for (const t of design) {
    const i = Math.round(t.s / h);
    if (i >= 0 && i < n) designZ[i] = t.z;
  }
  // Where a design's rail is above the lidar's ground (less designCover)
  // just inside a portal, the portal is further in than OSM puts it, or
  // the 20 m lidar can't draw the valley's wall it's in: those samples, up
  // to portalShift metres in, are the portal's structure, not a tunnel.
  const shifted: Array<{ portal: number; samples: number }> = [];
  for (const p of portals) {
    const inward = p > 0 && kind[p - 1] !== "tunnel" ? 1 : -1;
    let count = 0;
    for (let i = p; i >= 0 && i < n && kind[i] === "tunnel" && Math.abs(i - p) * h <= options.portalShift; i += inward) {
      let z = NaN;
      for (let k = Math.max(0, i - 1); k <= Math.min(n - 1, i + 1) && !Number.isFinite(z); k++) z = designZ[k];
      if (!Number.isFinite(z) || z <= g[i] - options.designCover) break;
      kind[i] = "portal";
      count++;
    }
    if (count) shifted.push({ portal: p * h, samples: count });
  }
  // The tunnels' portals now.
  portals.length = 0;
  for (const [a, b, k] of runs(kind)) {
    if (k !== "tunnel") continue;
    if (a > 0) portals.push(a);
    if (b < n - 1) portals.push(b);
  }
  const reach = Math.round(options.coverReach / h);
  const toPortal = (i: number) =>
    portals.reduce((d, p) => Math.min(d, Math.abs(i - p) * h), Infinity);

  const target = new Float64Array(n).fill(NaN);
  const weight = new Float64Array(n);
  const upper = new Float64Array(n).fill(Infinity);
  const flat = new Float64Array(n);
  const confidence: ConfidenceClass[] = new Array(n).fill("E");
  // Anchors for confidence: [sample, class].
  const anchors: Array<[number, ConfidenceClass]> = portals.map((p) => [p, "C"]);

  for (let i = 0; i < n; i++) {
    if (kind[i] === "open") {
      const near = toPortal(i) <= options.approach;
      const sigma = near ? options.approachSigma : options.groundSigma;
      target[i] = g[i];
      weight[i] = 1 / sigma ** 2;
      confidence[i] = near ? "D" : "C";
    } else if (kind[i] === "tunnel") {
      // Under the highest ground within a lidar cell either side: a 20 m
      // grid can't place a valley's steep wall (where a portal is) or a
      // narrow ravine's floor any better than that.
      let cover = g[i];
      for (let k = Math.max(0, i - reach); k <= Math.min(n - 1, i + reach); k++) cover = Math.max(cover, g[k]);
      const depth = Math.min(options.minDepth, options.portalDepth + toPortal(i) * options.portalRamp);
      upper[i] = cover - depth;
    }
  }

  const index = (s: number) => Math.max(0, Math.min(n - 1, Math.round(s / h)));
  const spread = (centre: number, half: number) => {
    const out: number[] = [];
    for (let i = index(centre - half); i <= index(centre + half); i++) out.push(i);
    return out;
  };
  const aim = (i: number, z: number, sigma: number) => {
    // Several aims at one sample combine as a weighted mean.
    const w = 1 / sigma ** 2;
    const before = Number.isFinite(target[i]) ? target[i] * weight[i] : 0;
    weight[i] += w;
    target[i] = (before + z * w) / weight[i];
  };

  // A design profile: aimed at where it's drawn, and trusted over the
  // assumed cover (its tunnels can be shallower near a portal or station),
  // but its tunnels still under the ground: designCover under the lidar
  // there, less towards a portal, as minDepth is.
  const designed = new Uint8Array(n);
  const designClass: Array<ConfidenceClass | undefined> = new Array(n);
  for (const t of design) {
    const i = index(t.s);
    if (t.s < -h || t.s > (n - 1) * h + h) continue;
    aim(i, t.z, t.sigma);
    designed[i] = 1;
    designClass[i] = t.class;
  }
  for (let i = 0; i < n; i++) {
    let near = false;
    for (let k = Math.max(0, i - 3); k <= Math.min(n - 1, i + 3) && !near; k++) near = designed[k] === 1;
    if (near && kind[i] === "tunnel")
      upper[i] = g[i] - Math.min(options.designCover, options.portalDepth + toPortal(i) * options.portalRamp);
  }

  const results: ControlResult[] = [];
  const aimed: Array<{ id: string; s: number; kind: RailControl["kind"]; class: ConfidenceClass; target: number }> = [];
  for (const control of controls) {
    const centre = index(control.s);
    const z =
      control.kind === "elevation" ? control.value : g[centre] - control.value;
    for (const i of spread(control.s, control.spread)) {
      if (control.kind === "min_depth") upper[i] = Math.min(upper[i], z);
      else {
        // A documented station replaces the ground's hold on open track
        // there (the ground in a station's cut isn't its rail).
        if (kind[i] === "open") {
          target[i] = NaN;
          weight[i] = 0;
        }
        aim(i, z, control.sigma);
      }
    }
    anchors.push([centre, control.class]);
    aimed.push({ id: control.id, s: control.s, kind: control.kind, class: control.class, target: z });
  }

  const defaulted: string[] = [];
  for (const station of stations) {
    const centre = index(station.s);
    for (const i of spread(station.s, options.platform / 2))
      if (i < n - 1) flat[i] = options.flatWeight;
    if (kind[centre] !== "tunnel") continue;
    const documented =
      controls.some((c) => c.kind !== "min_depth" && Math.abs(c.s - station.s) <= options.platform) ||
      design.some((t) => Math.abs(t.s - station.s) <= options.platform / 2);
    if (documented) continue;
    defaulted.push(station.id);
    for (const i of spread(station.s, options.platform / 2))
      aim(i, g[centre] - options.defaultStationDepth, options.defaultStationSigma);
    anchors.push([centre, "E"]);
  }

  const solution = solveProfile({
    spacing: h,
    target,
    weight,
    upper,
    flat,
    stiffness: options.stiffness,
    maxGrade: options.maxGrade,
    minRadius: options.minRadius,
  });
  const z = solution.z;

  // Confidence underground and over bridges and covers: the nearest
  // anchor's, if it's within reach.
  for (let i = 0; i < n; i++) {
    if (kind[i] === "open") continue;
    let best: ConfidenceClass = "E";
    let distance = Infinity;
    for (const [a, c] of anchors) {
      const d = Math.abs(a - i) * h;
      if (d < distance || (d === distance && RANK[c] < RANK[best])) [distance, best] = [d, c];
    }
    if (kind[i] === "bridge" || kind[i] === "cover" || kind[i] === "portal") best = "C";
    confidence[i] = distance <= options.anchorReach || kind[i] !== "tunnel" ? best : "E";
    // Under a design profile: its class.
    for (let k = Math.max(0, i - 3); k <= Math.min(n - 1, i + 3); k++)
      if (designClass[k] && RANK[designClass[k]!] < RANK[confidence[i]]) confidence[i] = designClass[k]!;
  }

  for (const a of aimed) {
    const at = z[index(a.s)];
    results.push({ ...a, z: at, residual: at - a.target });
  }

  return {
    spacing: h,
    z,
    ground: g,
    upper,
    kind,
    confidence,
    controls: results,
    defaulted,
    shifted,
    stats: {
      iterations: solution.iterations,
      converged: solution.converged,
      bound: solution.bound,
      graded: solution.graded,
      curved: solution.curved,
    },
  };
}
