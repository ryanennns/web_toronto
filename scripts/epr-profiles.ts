import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The 2010 Eglinton Crosstown Environmental Project Report's plan and
// profile sheets, as vectors: each sheet's LRT profile (solid magenta) and
// existing ground (dashed black) in page coordinates, with its profile
// panel's frame and grid, read with mutool (brew install mupdf-tools).
//
//   node scripts/epr-profiles.ts scan       every page with a profile panel
//   node scripts/epr-profiles.ts extract    data/elevation/line-5/epr-2010/
//
// The PDF is cached in .cache/sources/epr2010-complete.pdf (fetched if
// missing). `extract` converts each sheet listed in
// data/elevation/line-5/epr-2010/sheets.json, whose chainage and elevation
// calibration was read off the sheet (its title and axis labels are
// outlines, not text), into chainage and elevation: sheet-<id>.json.

const SOURCE = "https://assets.metrolinx.com/image/upload/Images/Metrolinx/EA_complete.pdf";
const root = new URL("..", import.meta.url).pathname;
const pdf = join(root, ".cache/sources/epr2010-complete.pdf");
const outDir = join(root, "data/elevation/line-5/epr-2010");

export interface Point {
  x: number;
  y: number;
}
interface Path {
  kind: "stroke" | "fill";
  color: string;
  dash: string;
  width: number;
  // Subpaths, in page points, y down.
  parts: Point[][];
}

function trace(page: number): string {
  return execFileSync("mutool", ["draw", "-F", "trace", "-o", "-", pdf, String(page)], {
    maxBuffer: 1 << 30,
    stdio: ["ignore", "pipe", "ignore"],
  }).toString();
}

export function parsePaths(xml: string): Path[] {
  const paths: Path[] = [];
  const re = /<(stroke_path|fill_path)([^>]*)>([\s\S]*?)<\/\1>/g;
  for (let m; (m = re.exec(xml)); ) {
    const attrs = m[2];
    const attr = (name: string) => new RegExp(` ${name}="([^"]*)"`).exec(attrs)?.[1];
    const [a, b, c, d, e, f] = (attr("transform") ?? "1 0 0 1 0 0").split(/\s+/).map(Number);
    const parts: Point[][] = [];
    const op = /<(moveto|lineto|curveto)([^>]*)\/>/g;
    for (let o; (o = op.exec(m[3])); ) {
      const n = (k: string) => Number(new RegExp(` ${k}="([^"]*)"`).exec(o![2])?.[1]);
      // A curve's end point is enough here: profiles are polylines.
      const [x, y] = o[1] === "curveto" ? [n("x3"), n("y3")] : [n("x"), n("y")];
      const p = { x: a * x + c * y + e, y: b * x + d * y + f };
      if (o[1] === "moveto" || !parts.length) parts.push([p]);
      else parts.at(-1)!.push(p);
    }
    paths.push({
      kind: m[1] === "stroke_path" ? "stroke" : "fill",
      color: attr("color") ?? "",
      dash: attr("dash") ?? "",
      width: Number(attr("linewidth") ?? 1),
      parts,
    });
  }
  return paths;
}

const span = (pts: Point[]) => {
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
};

export interface Panel {
  // The profile panel's frame: its vertical grid lines' x (every 10 m, and
  // the frame's own edges), and their top and bottom.
  grid: number[];
  // Its horizontal grid lines' y (every 4 m at 1:400).
  horizontals: number[];
  top: number;
  bottom: number;
  // Black horizontal lines across the panel (elevation lines), by y.
  levels: number[];
  profile: Point[];
  ground: Point[];
  // Station boxes (filled, orange) on the profile: x ranges.
  stations: Array<[number, number]>;
}

// The profile panel of a page, if it has one.
export function findPanel(paths: Path[]): Panel | undefined {
  // The grid: thin grey verticals, the panel's height, every 10 m.
  const verticals: Array<{ x: number; y0: number; y1: number }> = [];
  const horizontalLines: Array<{ y: number; x0: number; x1: number }> = [];
  for (const p of paths) {
    if (p.kind !== "stroke" || p.color !== ".647") continue;
    for (const pts of p.parts)
      for (let i = 1; i < pts.length; i++) {
        const [u, v] = [pts[i - 1], pts[i]];
        if (Math.abs(u.x - v.x) < 0.5 && Math.abs(u.y - v.y) > 100)
          verticals.push({ x: (u.x + v.x) / 2, y0: Math.min(u.y, v.y), y1: Math.max(u.y, v.y) });
        if (Math.abs(u.y - v.y) < 0.8 && Math.abs(u.x - v.x) > 500)
          horizontalLines.push({ y: (u.y + v.y) / 2, x0: Math.min(u.x, v.x), x1: Math.max(u.x, v.x) });
      }
  }
  if (verticals.length < 3) return undefined;
  // The commonest extent is the panel's.
  const extents = new Map<string, number>();
  for (const v of verticals) {
    const k = `${Math.round(v.y0)},${Math.round(v.y1)}`;
    extents.set(k, (extents.get(k) ?? 0) + 1);
  }
  const [extent] = [...extents.entries()].sort((a, b) => b[1] - a[1])[0];
  const [y0, y1] = extent.split(",").map(Number);
  const framing = verticals.filter((v) => Math.abs(v.y0 - y0) <= 1 && Math.abs(v.y1 - y1) <= 1);
  const top = Math.min(...framing.map((v) => v.y0));
  const bottom = Math.max(...framing.map((v) => v.y1));
  const grid = [...new Set(framing.map((v) => Math.round(v.x * 100) / 100))].sort((a, b) => a - b);
  const inside = (pts: Point[]) => {
    const s = span(pts);
    return s.y0 >= top - 0.5 && s.y1 <= bottom + 0.5 && s.x0 >= grid[0] - 1 && s.x1 <= grid.at(-1)! + 1;
  };
  // The LRT profile: solid magenta in the panel, at least 300 pt in all.
  const profileParts = paths
    .filter((p) => p.kind === "stroke" && p.color === "1 0 1" && !p.dash)
    .flatMap((p) => p.parts)
    .filter((pts) => inside(pts) && span(pts).x1 - span(pts).x0 > 20);
  if (!profileParts.length) return undefined;
  const all = span(profileParts.flat());
  if (all.x1 - all.x0 < 300) return undefined;
  // Elevation lines: black, across most of the panel, horizontal. They're
  // drawn as runs of short pieces, so collect points by y.
  const byY = new Map<number, Point[]>();
  for (const p of paths) {
    if (p.color !== "0" || p.dash) continue;
    for (const pts of p.parts)
      for (const q of pts)
        if (q.y > top + 1 && q.y < bottom - 1 && q.x >= grid[0] - 40 && q.x <= grid.at(-1)! + 40) {
          const k = Math.round(q.y * 2) / 2;
          byY.set(k, [...(byY.get(k) ?? []), q]);
        }
  }
  const levels = [...byY.entries()]
    .filter(([, pts]) => {
      const s = span(pts);
      return pts.length >= 6 && s.x1 - s.x0 > 0.6 * (grid.at(-1)! - grid[0]);
    })
    .map(([y]) => y)
    .sort((a, b) => a - b)
    .filter((y, i, ys) => i === 0 || y - ys[i - 1] > 2);
  // Existing ground: the longest dashed black path in the panel.
  const dashed = paths
    .filter((p) => p.kind === "stroke" && p.color === "0" && p.dash)
    .flatMap((p) => p.parts)
    .filter((pts) => {
      const s = span(pts);
      return s.y0 >= top && s.y1 <= bottom && s.x1 - s.x0 > 100;
    })
    .sort((u, v) => span(v).x1 - span(v).x0 - (span(u).x1 - span(u).x0));
  const stations = paths
    .filter((p) => p.kind === "fill" && p.color === "1 .623 .498")
    .map((p) => span(p.parts.flat()))
    .filter((s) => s.y0 >= top && s.y1 <= bottom)
    .map((s): [number, number] => [s.x0, s.x1]);
  const join = (parts: Point[][]) =>
    parts.flat().sort((u, v) => u.x - v.x).filter((p, i, ps) => i === 0 || p.x - ps[i - 1].x > 0.01);
  const horizontals = [
    ...new Set(
      horizontalLines
        .filter((h) => h.y >= top - 0.8 && h.y <= bottom + 0.8)
        .map((h) => Math.round(h.y * 100) / 100),
    ),
  ].sort((a, b) => a - b);
  return {
    grid,
    horizontals,
    top,
    bottom,
    levels,
    profile: join(profileParts),
    ground: join(dashed.length ? [dashed[0]] : []),
    stations,
  };
}

// --- Sheets ----------------------------------------------------------------

export interface SheetCalibration {
  // Drawing number (T20R), and its page in the PDF.
  sheet: string;
  page: number;
  // Read off the sheet: the chainage at the panel's left edge, and two
  // labelled elevation lines (metres) with their labels' y (page points);
  // none where a sheet has no labels (calibrated from its neighbours).
  start: number;
  labels: Array<{ elevation: number; y: number }>;
  note?: string;
}

export interface SheetProfile extends SheetCalibration {
  source: string;
  // Metres per page point, across (chainage) and up (elevation), and how far
  // the 10 m and 4 m grid lines stray from them (the calibration's rms).
  metres_per_point: { x: number; y: number };
  grid_rms_m: { x: number; y: number };
  // Chainage (m) and elevation (m, the drawing's datum).
  profile: Array<[number, number]>;
  ground: Array<[number, number]>;
  stations: Array<[number, number]>;
}

// 10 m across at 1:1000, 4 m up at 1:400, in page points.
const GRID_X = (10 / 0.0254 / 1000) * 72;
const GRID_Y = (4 / 0.0254 / 400) * 72;

// The chainage grid: the grid lines on one 10 m lattice (not the frame's
// edges), and the first of them, the panel's start.
function lattice(xs: number[]): number[] {
  let best: number[] = [];
  for (const g of xs) {
    const on = xs.filter((x) => {
      const f = (x - g) / GRID_X;
      return Math.abs(f - Math.round(f)) < 0.03;
    });
    if (on.length > best.length) best = on;
  }
  return best;
}

// A line's least-squares scale through the origin: Σ step·offset / Σ step².
const fit = (offsets: number[], unit: number) => {
  const steps = offsets.map((o) => Math.round(o / unit));
  const k = offsets.reduce((a, o, i) => a + steps[i] * o, 0) / steps.reduce((a, n) => a + n * n, 0);
  const rms = Math.sqrt(offsets.reduce((a, o, i) => a + (o / k - steps[i]) ** 2, 0) / offsets.length);
  return { pointsPerStep: k, rmsSteps: rms };
};

export function calibrate(
  panel: Panel,
  cal: SheetCalibration,
  source: string,
  // For a sheet without labels: an elevation the profile must pass through
  // at each end (its neighbours'), to place it on its 4 m grid.
  ends?: { first: number; last: number },
): SheetProfile {
  const xs = lattice(panel.grid);
  const x0 = Math.min(...xs);
  const across = fit(xs.map((x) => x - x0).filter((o) => o > 0), GRID_X);
  const perPointX = 10 / across.pointsPerStep;
  const chainage = (x: number) => Math.round((cal.start + (x - x0) * perPointX) * 100) / 100;

  const hs = panel.horizontals;
  if (hs.length < 3) throw new Error(`${cal.sheet}: ${hs.length} horizontal grid lines`);
  const up = fit(hs.map((y) => y - hs[0]).filter((o) => o > 0), GRID_Y);
  const perPointY = 4 / up.pointsPerStep;
  // The elevation of the first horizontal: from the labels, snapped to their
  // grid lines, or from the neighbours, to the nearest 4 m.
  let top: number;
  if (cal.labels.length) {
    const tops = cal.labels.map(({ elevation, y }) => {
      const line = hs.reduce((a, h) => (Math.abs(h - y) < Math.abs(a - y) ? h : a));
      if (Math.abs(line - y) > 8) throw new Error(`${cal.sheet}: no grid line near label ${elevation} at y ${y}`);
      return elevation + (line - hs[0]) * perPointY;
    });
    if (Math.abs(tops[0] - tops[1]) > 0.05)
      throw new Error(`${cal.sheet}: its labels disagree by ${(tops[0] - tops[1]).toFixed(2)} m`);
    top = (tops[0] + tops[1]) / 2;
  } else {
    if (!ends) throw new Error(`${cal.sheet}: no labels and no neighbours`);
    const first = panel.profile[0];
    const last = panel.profile.at(-1)!;
    const guess = ((ends.first + (first.y - hs[0]) * perPointY) + (ends.last + (last.y - hs[0]) * perPointY)) / 2;
    top = Math.round(guess / 4) * 4;
  }
  const elevation = (y: number) => Math.round((top - (y - hs[0]) * perPointY) * 1000) / 1000;
  return {
    ...cal,
    source,
    metres_per_point: { x: perPointX, y: perPointY },
    grid_rms_m: {
      x: Math.round(across.rmsSteps * 10 * 1000) / 1000,
      y: Math.round(up.rmsSteps * 4 * 1000) / 1000,
    },
    profile: panel.profile.map((p) => [chainage(p.x), elevation(p.y)]),
    ground: panel.ground.map((p) => [chainage(p.x), elevation(p.y)]),
    stations: panel.stations.map(([a, b]) => [chainage(a), chainage(b)]),
  };
}

// --- Command line ------------------------------------------------------------

if (import.meta.url === `file://${process.argv[1]}`) {
  if (!existsSync(pdf)) {
    mkdirSync(join(root, ".cache/sources"), { recursive: true });
    const response = await fetch(SOURCE);
    if (!response.ok) throw new Error(`${SOURCE}: HTTP ${response.status}`);
    writeFileSync(pdf, new Uint8Array(await response.arrayBuffer()));
  }
  const pages = Number(/Pages: (\d+)/.exec(execFileSync("mutool", ["info", pdf]).toString())![1]);
  const mode = process.argv[2];
  if (mode === "scan") {
    for (let page = 1; page <= pages; page++) {
      const panel = findPanel(parsePaths(trace(page)));
      if (!panel) continue;
      const s = span(panel.profile);
      console.log(
        JSON.stringify({
          page,
          grid: [panel.grid[0], panel.grid.at(-1), panel.grid.length],
          top: panel.top,
          bottom: panel.bottom,
          levels: panel.levels,
          profile: [panel.profile.length, Math.round(s.x0), Math.round(s.x1)],
          ground: panel.ground.length,
          stations: panel.stations.map(([a, b]) => [Math.round(a), Math.round(b)]),
        }),
      );
    }
  } else if (mode === "extract") {
    const sheets = JSON.parse(readFileSync(join(outDir, "sheets.json"), "utf8")) as { sheets: SheetCalibration[] };
    const panels = sheets.sheets.map((cal) => {
      const panel = findPanel(parsePaths(trace(cal.page)));
      if (!panel) throw new Error(`${cal.sheet}: no profile panel on page ${cal.page}`);
      return panel;
    });
    // Labelled sheets first; an unlabelled one then takes its neighbours'
    // elevations at its ends.
    const done = new Map<string, SheetProfile>();
    const order = sheets.sheets.map((cal, i) => i).sort((a, b) => sheets.sheets[b].labels.length - sheets.sheets[a].labels.length);
    for (const i of order) {
      const cal = sheets.sheets[i];
      const before = i > 0 ? done.get(sheets.sheets[i - 1].sheet) : undefined;
      const after = done.get(sheets.sheets[i + 1]?.sheet ?? "");
      const ends = before && after ? { first: before.profile.at(-1)![1], last: after.profile[0][1] } : undefined;
      done.set(cal.sheet, calibrate(panels[i], cal, `${SOURCE}#page=${cal.page}`, ends));
    }
    for (const cal of sheets.sheets) {
      const sheet = done.get(cal.sheet)!;
      writeFileSync(join(outDir, `sheet-${cal.sheet}.json`), JSON.stringify(sheet) + "\n");
      const zs = sheet.profile.map((p) => p[1]);
      console.log(
        `${cal.sheet.padEnd(5)} p. ${cal.page}: ${sheet.profile[0][0].toFixed(1)}–${sheet.profile.at(-1)![0].toFixed(1)}, rail ${Math.min(...zs).toFixed(2)}–${Math.max(...zs).toFixed(2)} m, ${sheet.ground.length} ground points; 1:${Math.round((sheet.metres_per_point.x * 72) / 0.0254)} across, 1:${Math.round((sheet.metres_per_point.y * 72) / 0.0254)} up; grid rms ${sheet.grid_rms_m.x} m, ${sheet.grid_rms_m.y} m`,
      );
    }
  } else {
    throw new Error("usage: node scripts/epr-profiles.ts scan|extract");
  }
}
