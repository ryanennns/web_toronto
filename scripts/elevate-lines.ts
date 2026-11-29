import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { toLocal } from "../common/coordinates.ts";
import { parseCsv } from "../common/csv.ts";
import {
  DEFAULT_PROFILE,
  pointsEvery,
  railProfile,
  steepestGrade,
  wholePath,
} from "../common/elevation.ts";
import {
  buildSubwayProfile,
  type DesignTarget,
  LRT_PROFILE,
  SUBWAY_PROFILE,
  type ConfidenceClass,
  type RailControl,
  type StructureFile,
  type StructureSpan,
  type SubwayProfile,
} from "../common/subway-profile.ts";
import { decodeTerrain, sampleHeight, type TerrainMeta } from "../common/terrain.ts";
import type { SheetProfile } from "./epr-profiles.ts";

// A transcribed track chart (data/elevation/<line>/track-charts/).
interface TrackChart {
  drawing: string;
  source: string;
  page: number;
  datum: string;
  points: Array<{ sta: number; z: number; what: string }>;
  tracks?: { westbound: Array<{ sta: number; z: number }>; eastbound: Array<{ sta: number; z: number }> };
  stations: Array<{ name: string; sta: number }>;
}
import type {
  TransitLine,
  TransitLineGeometry,
  TransitLineProfile,
  TransitStation,
  Vector3D,
} from "../common/types.ts";

// Gives every point of a line's geometry (and its stops' points) z, the
// rail's elevation in metres above Lake Ontario's surface, against the
// lidar terrain (scripts/build-terrain.ts). Points are added so none are
// more than STEP metres apart, or long straights would cut through the hills
// (or the stations) between them.
//
//   node scripts/elevate-lines.ts [line directory...]
//
// With no directories, every line under common/lines/ that's a streetcar or
// has data/elevation/<line>/structure.json. Run it again after
// scripts/build-line-geometry.ts, which writes the geometry flat, and
// scripts/osm-structure.ts.
//
// Streetcars ride the street: the ground with its dips bridged and its
// grade eased (common/elevation.ts). Subways and Line 5 follow
// common/subway-profile.ts, from the OSM structure and the documented
// controls (data/elevation/controls.json, interpreting
// data/elevation/research/elevation_controls.csv), and get a
// transit-line-profile.json beside their geometry saying where each part
// of the profile comes from.

const STEP = 20;

const root = new URL("..", import.meta.url).pathname;
const linesDir = join(root, "common/lines");
const elevationDir = join(root, "data/elevation");
const publicDir = join(root, "threejs_client/public");
const meta: TerrainMeta & { source: string; vertical_datum: string } = JSON.parse(
  readFileSync(join(publicDir, "terrain.json"), "utf8"),
);
const terrain = decodeTerrain(meta, readFileSync(join(publicDir, "terrain.bin")));
const read = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8"));
const round = (v: number) => Math.round(v * 100) / 100;
const groundAt = (p: { x: number; y: number }) => {
  const h = sampleHeight(terrain, p.x, p.y);
  return Number.isNaN(h) ? meta.water_level : h;
};

const structurePath = (dir: string) => join(elevationDir, dir, "structure.json");
const dirs = process.argv.slice(2).length
  ? process.argv.slice(2)
  : readdirSync(linesDir).filter(
      (dir) =>
        read<TransitLine>(join(linesDir, dir, "transit-line.json")).mode === "streetcar" ||
        existsSync(structurePath(dir)),
    );

// --- Controls -------------------------------------------------------------

interface Rule {
  line: string;
  location: string;
  kind: string;
  value: number;
  use: "depth" | "elevation" | "min_depth" | "chainage" | "skip";
  at?: string;
  point?: { latitude: number; longitude: number };
  offset?: { metres: number; toward: "north" | "south" | "east" | "west" };
  depth?: number;
  elevation?: number;
  datum?: string;
  sigma?: number;
  spread?: number;
  class?: ConfidenceClass;
  note?: string;
}
interface DatumBlock {
  stated_datum: string;
  method: string;
  offset?: number;
  // The design sheets whose ground line is set against the lidar.
  ground_line?: string;
  reference?: number;
  at?: { line: string; station: string };
  sigma: number;
  check?: string;
}
const controlsFile = read<{ datum_blocks: Record<string, DatumBlock>; rules: Rule[] }>(
  join(elevationDir, "controls.json"),
);

const researchRows = ["research/elevation_controls.csv", "supplementary_controls.csv"].flatMap(
  (file) => parseCsv(readFileSync(join(elevationDir, file), "utf8")),
);
const ruleFor = (row: Record<string, string>) =>
  controlsFile.rules.find(
    (r) =>
      r.line === row.line &&
      r.location === row.location &&
      r.kind === row.kind &&
      Number(r.value) === Number(row.value),
  );
const unmatched = researchRows.filter((row) => !ruleFor(row));
if (unmatched.length)
  throw new Error(
    `no rule in data/elevation/controls.json for ${unmatched.map((r) => `${r.line} ${r.location} ${r.kind} ${r.value}`).join("; ")}`,
  );
const unitToMetres: Record<string, number> = { m: 1, ft: 0.3048 };

// --- Streetcars ------------------------------------------------------------

function streetcarProfile(ground: number[]): number[] {
  return railProfile(ground);
}

// --- Rapid transit -----------------------------------------------------------

const stations = new Map(
  read<{ stations: TransitStation[] }>(join(root, "common/stations.json")).stations.map((s) => [s.id, s]),
);
// Where each line's stops are along it, for interchange checks.
const stopElevations = new Map<string, Map<string, number>>();

function rapidProfile(
  dir: string,
  line: TransitLine,
  whole: Vector3D[],
  along: number[],
  stopAlong: number[],
  ground: number[],
): { rail: number[]; profile: TransitLineProfile; result: SubwayProfile } {
  const structure = read<StructureFile>(structurePath(dir));
  const length = along.at(-1)!;
  if (Math.abs(structure.length - length) > 1)
    throw new Error(
      `${dir}: structure.json is for a line ${structure.length} m long, the geometry is ${length.toFixed(1)} m: run scripts/osm-structure.ts`,
    );
  const options = line.mode === "light_rail" ? LRT_PROFILE : SUBWAY_PROFILE;
  const lineNumber = line.short_name;

  const pointAt = (s: number) => {
    const at = Math.max(0, Math.min(length, s));
    let k = 1;
    while (k < whole.length - 1 && along[k] < at) k++;
    const t = (at - along[k - 1]) / (along[k] - along[k - 1] || 1);
    const [a, b] = [whole[k - 1], whole[k]];
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  };
  // The line's direction (in stop order) at s, over 40 m.
  const headingAt = (s: number) => {
    const a = pointAt(s - 20);
    const b = pointAt(s + 20);
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: (b.x - a.x) / d, y: (b.y - a.y) / d };
  };
  const stopS = (stationId: string) => {
    const i = line.stops.findIndex((s) => s.station_id === stationId);
    if (i === -1) throw new Error(`${dir} doesn't call at ${stationId}`);
    return stopAlong[i];
  };
  const project = (point: { latitude: number; longitude: number }) => {
    const p = toLocal(point);
    let best = { s: 0, gap: Infinity };
    for (let k = 1; k < whole.length; k++) {
      const a = whole[k - 1];
      const b = whole[k];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
      const gap = Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y);
      if (gap < best.gap) best = { s: along[k - 1] + t * (along[k] - along[k - 1]), gap };
    }
    if (best.gap > 100) throw new Error(`${dir}: ${JSON.stringify(point)} is ${best.gap.toFixed(0)} m off the line`);
    return best.s;
  };

  // Design sheets (Line 5's 2010 EPR plan and profile sheets,
  // scripts/epr-profiles.ts), registered to the line by the stations whose
  // design chainage is known: piecewise linear between them.
  const sheetsDir = join(elevationDir, dir, "epr-2010");
  const sheets = existsSync(join(sheetsDir, "sheets.json"))
    ? read<{ sheets: Array<{ sheet: string }> }>(join(sheetsDir, "sheets.json")).sheets.map((s) =>
        read<SheetProfile>(join(sheetsDir, `sheet-${s.sheet}.json`)),
      )
    : [];
  const registration = researchRows
    .filter((r) => r.line === lineNumber && ruleFor(r)!.use === "chainage")
    .map((r) => [Number(r.chainage_m), stopS(ruleFor(r)!.at!)] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  const chainageToS = (ch: number) => {
    if (registration.length < 2) throw new Error(`${dir}: design sheets but fewer than two station chainages`);
    let i = registration.findIndex(([c]) => c >= ch);
    if (i <= 0) i = i === 0 ? 1 : registration.length - 1;
    const [[c0, s0], [c1, s1]] = [registration[i - 1], registration[i]];
    return s0 + ((ch - c0) * (s1 - s0)) / (c1 - c0);
  };
  const groundAlong = (s: number) => {
    const f = Math.max(0, Math.min(ground.length - 1, s / options.spacing));
    const k = Math.min(ground.length - 2, Math.floor(f));
    return ground[k] + (ground[k + 1] - ground[k]) * (f - k);
  };

  // Datum blocks: each one's offset to the terrain's datum: given, from a
  // reference elevation at a station, or from a design's ground line
  // against the lidar.
  const blocks = Object.fromEntries(
    Object.entries(controlsFile.datum_blocks).flatMap(([id, block]) => {
      if (block.offset !== undefined) return [[id, { ...block, solved: block.offset }]];
      if (block.ground_line) {
        if (block.ground_line !== `${dir}/epr-2010`) return [];
        const d = sheets
          .flatMap((sheet) => sheet.ground.map(([ch, z]) => groundAlong(chainageToS(ch)) - z))
          .sort((a, b) => a - b);
        const q = (f: number) => round(d[Math.floor(f * (d.length - 1))]);
        return [[id, { ...block, points: d.length, quartiles: [q(0.25), q(0.75)], solved: q(0.5) }]];
      }
      const ref = block.at!;
      const refLine = read<TransitLine>(join(linesDir, ref.line, "transit-line.json"));
      const stop = refLine.stops.find((s) => s.station_id === ref.station)!;
      const lidar = groundAt(stop.point);
      return [[id, { ...block, lidar: round(lidar), solved: round(lidar - block.reference!) }]];
    }),
  );

  // Each sheet's profile every DESIGN_STEP metres of chainage, in the
  // terrain's datum.
  const DESIGN_STEP = 10;
  const design: DesignTarget[] = [];
  const designReport: TransitLineProfile["design"] = [];
  let registrationReport: TransitLineProfile["design_registration"] = null;
  // Bridges a design places (from, to in s), over OSM's spans.
  const bridgeSpans: Array<[number, number]> = [];

  // Track charts (Line 2's, data/elevation/line-2/track-charts/): stations
  // of 100 ft and elevations in feet, registered to the line by the
  // stations they show, piecewise linear between them.
  const chartsDir = join(elevationDir, dir, "track-charts");
  if (existsSync(join(chartsDir, "index.json"))) {
    const FOOT = 0.3048;
    const charts = read<{ charts: Array<{ file: string | null }> }>(join(chartsDir, "index.json"))
      .charts.filter((c) => c.file)
      .map((c) => read<TrackChart>(join(chartsDir, c.file!)));
    const normal = (name: string) => name.toLowerCase().replace(/station/g, "").replace(/[^a-z0-9]/g, "");
    const byName = new Map(line.stops.map((stop, i) => [normal(stations.get(stop.station_id)?.name ?? ""), stopAlong[i]]));
    const pairs = [
      ...new Map(
        charts.flatMap((c) =>
          c.stations.map((st) => {
            const at = byName.get(normal(st.name));
            if (at === undefined) throw new Error(`${dir}: ${c.drawing} shows ${st.name}, which the line doesn't call at`);
            return [normal(st.name), [st.sta, at] as [number, number]] as const;
          }),
        ),
      ).values(),
    ].sort((a, b) => a[0] - b[0]);
    // The station boxes are read off the charts to a station or two, and a
    // stop's OSM position isn't always its box's middle, so the charts'
    // stationing is fitted to the line by least squares, one scale and
    // offset: s = s0 + k × feet.
    const n = pairs.length;
    const mx = pairs.reduce((a, [sta]) => a + sta * 100 * FOOT, 0) / n;
    const my = pairs.reduce((a, [, at]) => a + at, 0) / n;
    const k =
      pairs.reduce((a, [sta, at]) => a + (sta * 100 * FOOT - mx) * (at - my), 0) /
      pairs.reduce((a, [sta]) => a + (sta * 100 * FOOT - mx) ** 2, 0);
    const staToS = (sta: number) => my + k * (sta * 100 * FOOT - mx);
    const residuals = pairs.map(([sta, at]) => at - staToS(sta));
    const rms = Math.sqrt(residuals.reduce((a, r) => a + r * r, 0) / n);
    console.log(
      `${dir}: track charts registered by ${n} stations: ${Math.abs(k).toFixed(4)} m of line a metre of chainage, rms ${rms.toFixed(0)} m, worst ${Math.max(...residuals.map(Math.abs)).toFixed(0)} m`,
    );
    if (process.env.REGISTRATION)
      pairs.forEach(([sta], i) => console.log(`   STA ${sta}: ${residuals[i].toFixed(0)} m`));
    if (Math.abs(Math.abs(k) - 1) > 0.03 || Math.max(...residuals.map(Math.abs)) > 150)
      throw new Error(`${dir}: the track charts don't register to the line`);

    // Then the charts' printed portals and bridge abutments, which OSM's
    // tunnel and bridge spans end at too (to a few metres, where the station
    // boxes are read to tens): each is matched to the nearest span end of its
    // kind, and the fit corrected to pass through them, linearly between
    // them and fading out over TAPER metres of chainage beyond.
    const MATCH = 150;
    const TAPER = 300;
    const ends = structure.spans.slice(1).map((span, i) => ({
      s: span.from,
      // The spans either side, by s: east of the end, then west of it.
      east: structure.spans[i].kind,
      west: span.kind,
    }));
    const anchors: Array<{ sta: number; s: number; what: string; moved: number }> = [];
    const bridges: Array<[number, number]> = [];
    for (const chart of charts)
      for (const p of chart.points) {
        const abutment = /abutment|bridge's (west|east) end/i.test(p.what);
        const portal = /portal/i.test(p.what);
        if (!abutment && !portal) continue;
        const side = /west/i.test(p.what) ? "west" : /east/i.test(p.what) ? "east" : undefined;
        const predicted = staToS(p.sta);
        const fits = ends.filter((e) => {
          if (Math.abs(e.s - predicted) > MATCH) return false;
          if (abutment) {
            // A bridge's west abutment has the bridge east of it.
            const bridgeSide = side === "west" ? e.east : side === "east" ? e.west : undefined;
            if (bridgeSide ? bridgeSide !== "bridge" : e.east !== "bridge" && e.west !== "bridge") return false;
          }
          if (portal && (e.east === "tunnel") === (e.west === "tunnel")) return false;
          return true;
        });
        if (!fits.length) {
          console.log(`${dir}: ${chart.drawing} STA ${p.sta} (${p.what}) has no OSM span end within ${MATCH} m`);
          continue;
        }
        const best = fits.reduce((a, e) => (Math.abs(e.s - predicted) < Math.abs(a.s - predicted) ? e : a));
        anchors.push({ sta: p.sta, s: best.s, what: p.what, moved: best.s - predicted });
      }
    anchors.sort((a, b) => a.sta - b.sta);
    // A bridge whose both abutments the charts print is placed by its middle
    // (OSM's bridge ways can be shorter than the structure: Rosedale's is
    // 100 m, its chart's 165 m), and runs where the chart says.
    const west = (a: { what: string }) => /west abutment|abutment west|bridge's west end/i.test(a.what);
    const east = (a: { what: string }) => /east abutment|abutment east/i.test(a.what);
    for (let i = 0; i < anchors.length - 1; i++) {
      const [a, b] = [anchors[i], anchors[i + 1]];
      if (!west(a) || !east(b) || b.sta - a.sta > 25) continue;
      const middle = { sta: (a.sta + b.sta) / 2, s: (a.s + b.s) / 2, what: `${a.what.split(",")[0]} to ${b.what.split(",")[0]}: its middle`, moved: 0 };
      middle.moved = middle.s - staToS(middle.sta);
      bridges.push([a.sta, b.sta]);
      anchors.splice(i, 2, middle);
    }
    const feet = (sta: number) => sta * 100 * FOOT;
    const correction = (sta: number) => {
      if (!anchors.length) return 0;
      const first = anchors[0];
      const last = anchors.at(-1)!;
      if (sta <= first.sta) return first.moved * Math.max(0, 1 - (feet(first.sta) - feet(sta)) / TAPER);
      if (sta >= last.sta) return last.moved * Math.max(0, 1 - (feet(sta) - feet(last.sta)) / TAPER);
      const i = anchors.findIndex((a) => a.sta >= sta);
      const [a, b] = [anchors[i - 1], anchors[i]];
      return a.moved + ((sta - a.sta) * (b.moved - a.moved)) / (b.sta - a.sta);
    };
    const registered = (sta: number) => staToS(sta) + correction(sta);
    // Still one way along the line, nowhere stretched or squeezed by more
    // than a quarter.
    for (let sta = pairs[0][0] - 20; sta < pairs.at(-1)![0] + 20; sta += 0.5) {
      const local = Math.abs(registered(sta + 0.5) - registered(sta)) / (50 * FOOT);
      if (!(local > 0.75 && local < 1.25) || Math.sign(registered(sta + 0.5) - registered(sta)) !== Math.sign(k))
        throw new Error(`${dir}: the charts' registration folds or stretches ${local.toFixed(2)}× at STA ${sta.toFixed(1)}`);
    }
    for (const a of anchors)
      console.log(`   anchor STA ${a.sta} (${a.what.split(",")[0]}): OSM span end at ${a.s.toFixed(0)} m, ${a.moved.toFixed(0)} m from the stations' fit`);
    for (const [a, b] of bridges) bridgeSpans.push([registered(b), registered(a)]);
    const stationRms = Math.sqrt(pairs.reduce((sum, [sta, at]) => sum + (at - registered(sta)) ** 2, 0) / n);
    console.log(`${dir}: with ${anchors.length} structure anchors, the stations are ${stationRms.toFixed(0)} m rms off`);
    registrationReport = {
      stations: n,
      scale: round(Math.abs(k)),
      rms_m: round(rms),
      anchors: anchors.map((a) => ({ sta: a.sta, what: a.what, s: round(a.s), moved_m: round(a.moved) })),
      stations_rms_after_m: round(stationRms),
    };
    const at = (pts: Array<{ sta: number; z: number }>, sta: number) => {
      const k = pts.findIndex((p) => p.sta >= sta);
      if (k <= 0) return pts[Math.max(0, k)].z;
      const [a, b] = [pts[k - 1], pts[k]];
      return a.z + ((sta - a.sta) * (b.z - a.z)) / (b.sta - a.sta);
    };
    for (const chart of charts) {
      const shift = blocks[chart.datum].solved;
      const pts = chart.points;
      const targets: DesignTarget[] = [];
      const stepSta = DESIGN_STEP / FOOT / 100;
      for (let sta = pts[0].sta; sta <= pts.at(-1)!.sta + 1e-9; sta += stepSta) {
        let z = at(pts, sta);
        let sigma = 0.3;
        // Where the tracks part, the line between them.
        const wb = chart.tracks?.westbound;
        const eb = chart.tracks?.eastbound;
        if (wb && eb && sta >= wb[0].sta && sta <= wb.at(-1)!.sta) {
          const [w, e] = [at(wb, sta), at(eb, sta)];
          z = (w + e) / 2;
          sigma = Math.max(sigma, (Math.abs(w - e) / 2) * FOOT);
        }
        targets.push({ s: registered(sta), z: z * FOOT + shift, sigma, class: "A" });
      }
      design.push(...targets);
      designReport.push({
        sheet: chart.drawing,
        source: `${chart.source}#page=${chart.page}`,
        from: pts[0].sta,
        to: pts.at(-1)!.sta,
        targets: targets.length,
        rms: 0,
        worst: 0,
      });
    }
  }
  for (const sheet of sheets) {
    const shift = blocks["epr-2010"]!.solved;
    const pts = sheet.profile;
    const targets: DesignTarget[] = [];
    for (let ch = Math.ceil(pts[0][0] / DESIGN_STEP) * DESIGN_STEP; ch <= pts.at(-1)![0]; ch += DESIGN_STEP) {
      const k = pts.findIndex(([c]) => c >= ch);
      const [a, b] = k <= 0 ? [pts[0], pts[0]] : [pts[k - 1], pts[k]];
      const z = b[0] === a[0] ? a[1] : a[1] + ((ch - a[0]) * (b[1] - a[1])) / (b[0] - a[0]);
      targets.push({ s: chainageToS(ch), z: z + shift, sigma: 0.75, class: "C" });
    }
    design.push(...targets);
    designReport.push({ sheet: sheet.sheet, source: sheet.source, from: pts[0][0], to: pts.at(-1)![0], targets: targets.length, rms: 0, worst: 0 });
  }

  const controls: RailControl[] = [];
  const used: TransitLineProfile["controls"] = [];
  for (const row of researchRows.filter((r) => r.line === lineNumber)) {
    const rule = ruleFor(row)!;
    if (rule.use === "skip" || rule.use === "chainage") continue;
    const metres = unitToMetres[row.unit];
    if (!metres) throw new Error(`unknown unit ${row.unit}`);
    let s = rule.point ? project(rule.point) : stopS(rule.at!);
    if (rule.offset) {
      const heading = headingAt(s);
      const toward = { north: [0, 1], south: [0, -1], east: [1, 0], west: [-1, 0] }[rule.offset.toward];
      const sign = Math.sign(heading.x * toward[0] + heading.y * toward[1]);
      if (!sign) throw new Error(`${dir} ${row.location}: the line runs across ${rule.offset.toward} there`);
      s += sign * rule.offset.metres;
    }
    const datum = rule.datum ? blocks[rule.datum].solved : 0;
    // A rule's own depth or elevation is in its row's unit, like the row's.
    const value =
      rule.use === "elevation"
        ? (rule.elevation ?? Number(row.value)) * metres + datum
        : (rule.depth ?? Number(row.value)) * metres;
    const id = `${row.location} ${row.kind}${rule.offset ? ` (${rule.offset.toward} end)` : ""}`;
    controls.push({
      id,
      s,
      kind: rule.use,
      value,
      sigma: rule.sigma ?? 1,
      class: rule.class ?? "D",
      spread: rule.spread ?? (rule.offset ? 0 : options.platform / 2),
    });
    used.push({
      id,
      source: row.source_url,
      as_published: `${row.value} ${row.unit}`,
      use: rule.use,
      value: round(value),
      datum: rule.datum ?? null,
      sigma: rule.sigma ?? 1,
      class: rule.class ?? "D",
      s: round(s),
      target: 0,
      rail: 0,
      residual: 0,
      note: rule.note ?? row.notes,
    });
  }

  // OSM's spans, with the design's bridges over them.
  let runsIn = structure.spans;
  for (const [from, to] of bridgeSpans) {
    runsIn = runsIn.flatMap((span) => {
      if (span.to <= from || span.from >= to) return [span];
      const out: StructureSpan[] = [];
      if (span.from < from) out.push({ ...span, to: from });
      if (span.to > to) out.push({ ...span, from: to });
      return out;
    });
    runsIn.push({ from, to, kind: "bridge", layer: 1, ways: [] });
    runsIn.sort((a, b) => a.from - b.from);
    console.log(`${dir}: a bridge from ${from.toFixed(0)} to ${to.toFixed(0)} m, by the charts`);
  }
  const result = buildSubwayProfile(
    ground,
    runsIn,
    line.stops.map((stop, i) => ({ id: stop.station_id, s: stopAlong[i] })),
    controls,
    options,
    design,
  );
  // How far the profile strays from each design sheet.
  let at = 0;
  for (const report of designReport) {
    const d = design.slice(at, (at += report.targets)).map((t) => {
      const f = Math.max(0, Math.min(result.z.length - 1, t.s / options.spacing));
      const k = Math.min(result.z.length - 2, Math.floor(f));
      return result.z[k] + (result.z[k + 1] - result.z[k]) * (f - k) - t.z;
    });
    report.rms = round(Math.sqrt(d.reduce((a, v) => a + v * v, 0) / Math.max(1, d.length)));
    report.worst = round(d.reduce((a, v) => (Math.abs(v) > Math.abs(a) ? v : a), 0));
  }
  result.controls.forEach((c, i) => {
    used[i].target = round(c.target);
    used[i].rail = round(c.z);
    used[i].residual = round(c.residual);
  });

  const spans = <T>(values: T[]) => {
    const out: Array<{ from: number; to: number; value: T }> = [];
    values.forEach((value, i) => {
      const last = out.at(-1);
      if (last && last.value === value) last.to = i * options.spacing;
      else out.push({ from: i * options.spacing, to: i * options.spacing, value });
    });
    return out;
  };
  const elevations = new Map<string, number>();
  const stopsOut = line.stops.map((stop, i) => {
    const k = Math.min(result.z.length - 1, Math.round(stopAlong[i] / options.spacing));
    const rail = result.z[k];
    elevations.set(stop.station_id, rail);
    return {
      stop_id: stop.id,
      station_id: stop.station_id,
      name: stations.get(stop.station_id)?.name ?? stop.station_id,
      s: round(stopAlong[i]),
      rail: round(rail),
      ground: round(result.ground[k]),
      depth: round(result.ground[k] - rail),
      runs_in: result.kind[k],
      class: result.confidence[k],
      source: result.defaulted.includes(stop.station_id)
        ? `assumed ${options.defaultStationDepth} m deep (nothing documented)`
        : (used.find((c) => Math.abs(c.s - stopAlong[i]) <= options.platform)?.id ??
          (result.kind[k] === "tunnel" ? "between controls" : "the lidar ground")),
    };
  });
  stopElevations.set(line.id, elevations);

  const profile: TransitLineProfile = {
    line_id: line.id,
    about:
      "The rail's vertical profile (top of rail, metres, CGVD2013 like the terrain) every `spacing` metres along the line's geometry, and where it comes from: scripts/elevate-lines.ts. The geometry's z is this less the lake's level.",
    terrain: { source: meta.source, vertical_datum: meta.vertical_datum, water_level: meta.water_level },
    structure: { source: structure.source, relation_version: structure.relation_version, attribution: structure.attribution },
    options: { ...options },
    datum_blocks: blocks,
    spacing: options.spacing,
    length: round(length),
    rail: Array.from(result.z, round),
    ground: Array.from(result.ground, round),
    rail_max: Array.from(result.upper, (v) => (Number.isFinite(v) ? round(v) : null)),
    runs_in: spans(result.kind),
    portals_shifted: result.shifted,
    confidence: spans(result.confidence),
    stations: stopsOut,
    controls: used,
    design: designReport,
    design_registration: registrationReport,
    solver: result.stats,
  };
  return { rail: Array.from(result.z), profile, result };
}

// --- Each line ----------------------------------------------------------------

for (const dir of dirs) {
  const linePath = join(linesDir, dir, "transit-line.json");
  const geometryPath = join(linesDir, dir, "transit-line-geometry.json");
  const line = read<TransitLine>(linePath);
  const geometry = read<TransitLineGeometry>(geometryPath);

  // The route as one path, densified segment by segment so every stop's
  // point stays a point of it.
  const { segments, whole, along } = wholePath(geometry.segments, STEP);
  const length = along.at(-1)!;
  const stopAlong: number[] = [];
  segments.reduce((index, path, i) => {
    stopAlong.push(along[index]);
    if (i === segments.length - 1) stopAlong.push(along[index + path.length - 1]);
    return index + path.length - 1;
  }, 0);

  // The ground every DEFAULT_PROFILE.spacing metres along it.
  const spacing = DEFAULT_PROFILE.spacing;
  const ground = pointsEvery(whole, along, spacing).map(groundAt);
  const count = ground.length;
  const street = line.mode === "streetcar";
  const rapid = street ? undefined : rapidProfile(dir, line, whole, along, stopAlong, ground);
  const rail = rapid ? rapid.rail : streetcarProfile(ground);
  const railAt = (s: number) => {
    const f = Math.min(count - 1, s / spacing);
    const i = Math.min(count - 2, Math.floor(f));
    return count < 2 ? rail[0] : rail[i] + (rail[i + 1] - rail[i]) * (f - i);
  };

  // z for every point, by its distance along the route.
  let index = 0;
  const elevated = segments.map((path, i) => {
    if (i) index--; // a segment starts where the last one ended
    return path.map((p) => ({
      x: p.x,
      y: p.y,
      z: round(railAt(along[index++]) - meta.water_level),
    }));
  });
  const out: TransitLineGeometry = {
    ...geometry,
    segments: geometry.segments.map((s, i) => ({ ...s, path: elevated[i] })),
  };
  writeFileSync(geometryPath, JSON.stringify(out, null, 2) + "\n");

  // Stop points are their segments' ends. Only the stops array is
  // rewritten, as scripts/build-line-geometry.ts does, to keep the file's
  // formatting.
  const stops = line.stops.map((stop, i) => ({
    id: stop.id,
    station_id: stop.station_id,
    point: i < elevated.length ? elevated[i][0] : elevated[i - 1].at(-1)!,
  }));
  const text = readFileSync(linePath, "utf8");
  const start = text.indexOf('"stops": [');
  const end = text.indexOf("\n  ]", start) + "\n  ]".length;
  if (start === -1 || end < start) throw new Error(`can't find the stops array in ${linePath}`);
  writeFileSync(
    linePath,
    text.slice(0, start) +
      `"stops": ${JSON.stringify(stops, null, 2).replaceAll("\n", "\n  ")}` +
      text.slice(end),
  );

  const points = geometry.segments.reduce((n, s) => n + s.path.length, 0);
  const zs = elevated.flat().map((p) => p.z);
  const summary = `${dir}: ${(length / 1000).toFixed(1)} km, ${points} → ${zs.length} points; z ${Math.min(...zs).toFixed(1)}–${Math.max(...zs).toFixed(1)} m above the lake; steepest over 50 m: ground ${(steepestGrade(ground, spacing, 50) * 100).toFixed(1)}%, rail ${(steepestGrade(rail, spacing, 50) * 100).toFixed(1)}%`;
  if (!rapid) {
    let bridged = 0;
    ground.forEach((h, j) => (bridged = Math.max(bridged, rail[j] - h)));
    console.log(`${summary}; deepest bridged ${bridged.toFixed(1)} m`);
    continue;
  }
  const profilePath = join(linesDir, dir, "transit-line-profile.json");
  writeFileSync(profilePath, JSON.stringify(rapid.profile) + "\n");
  const { stations: st, controls: cs, solver } = rapid.profile;
  const classes = Object.entries(
    rapid.result.confidence.reduce<Record<string, number>>((m, c) => ((m[c] = (m[c] ?? 0) + spacing), m), {}),
  )
    .sort()
    .map(([c, m]) => `${c} ${(m / 1000).toFixed(1)} km`)
    .join(", ");
  console.log(`${summary}; ${classes}; solver ${solver.iterations} passes${solver.converged ? "" : " (NOT CONVERGED)"}, ${solver.bound} samples at a bound, ${solver.graded} steps at the grade limit, ${solver.curved} at the tightest curve`);
  for (const s of st)
    console.log(
      `   ${s.name.padEnd(28)} ${s.runs_in.padEnd(6)} rail ${s.rail.toFixed(1).padStart(6)}  ground ${s.ground.toFixed(1).padStart(6)}  depth ${s.depth.toFixed(1).padStart(5)}  ${s.class}  ${s.source}`,
    );
  for (const p of rapid.profile.portals_shifted)
    console.log(`   portal at ${p.portal} m moved ${p.samples * spacing} m in: the design's rail is above the lidar's ground there`);
  for (const d of rapid.profile.design)
    console.log(`   design ${d.sheet.padEnd(5)} ${d.from}–${d.to}: ${d.targets} targets, rms ${d.rms.toFixed(2)} m, worst ${d.worst.toFixed(2)} m`);
  for (const c of cs)
    console.log(
      `   control ${c.id.padEnd(48)} ${c.use.padEnd(9)} target ${c.target.toFixed(2).padStart(7)} rail ${c.rail.toFixed(2).padStart(7)} residual ${c.residual.toFixed(2).padStart(6)}`,
    );
}

// Interchanges: each pair of lines calling at one station, rail to rail.
const lineIds = [...stopElevations.keys()];
for (let a = 0; a < lineIds.length; a++)
  for (let b = a + 1; b < lineIds.length; b++)
    for (const [station, za] of stopElevations.get(lineIds[a])!) {
      const zb = stopElevations.get(lineIds[b])!.get(station);
      if (zb === undefined) continue;
      console.log(
        `interchange ${stations.get(station)?.name}: ${lineIds[a]} ${za.toFixed(1)} m, ${lineIds[b]} ${zb.toFixed(1)} m (${lineIds[za > zb ? b : a]} ${Math.abs(za - zb).toFixed(1)} m below)`,
      );
    }
