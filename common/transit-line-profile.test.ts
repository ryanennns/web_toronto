import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseCsv } from "./csv.ts";
import { distancesAlong } from "./elevation.ts";
import { LRT_PROFILE, SUBWAY_PROFILE } from "./subway-profile.ts";
import type { TransitLine, TransitLineGeometry, TransitLineProfile } from "./types.ts";

// The subways' and Line 5's vertical profiles (scripts/elevate-lines.ts)
// against the terrain, their documents and each other.

const read = <T>(file: string): T =>
  JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"));
const terrain = read<{ water_level: number }>("../threejs_client/public/terrain.json");

const lines = ["line-1", "line-2", "line-5"].map((dir) => ({
  dir,
  line: read<TransitLine>(`./lines/${dir}/transit-line.json`),
  geometry: read<TransitLineGeometry>(`./lines/${dir}/transit-line-geometry.json`),
  profile: read<TransitLineProfile>(`./lines/${dir}/transit-line-profile.json`),
}));
const kindAt = (profile: TransitLineProfile, s: number) =>
  profile.runs_in.find((r) => s >= r.from && s <= r.to + profile.spacing)!.value;

for (const { dir, line, geometry, profile } of lines) {
  const options = line.mode === "light_rail" ? LRT_PROFILE : SUBWAY_PROFILE;
  const h = profile.spacing;

  test(`${dir}: the geometry's z is the profile, above the lake`, () => {
    const path = geometry.segments.flatMap((s, i) => (i ? s.path.slice(1) : s.path));
    const along = distancesAlong(path);
    assert.ok(Math.abs(along.at(-1)! - profile.length) < 1, "profile and geometry are one length");
    path.forEach((p, i) => {
      const f = along[i] / h;
      const k = Math.min(profile.rail.length - 2, Math.floor(f));
      const rail = profile.rail[k] + (profile.rail[k + 1] - profile.rail[k]) * (f - k);
      assert.ok(Math.abs(p.z - (rail - terrain.water_level)) < 0.02, `point ${i}: ${p.z} vs ${rail}`);
      if (i) assert.ok(along[i] - along[i - 1] <= 20.01, "points at most 20 m apart");
    });
  });

  test(`${dir}: no steeper than ${options.maxGrade * 100}% over 50 m, no tighter than ${options.minRadius} m`, () => {
    const r = profile.rail;
    for (let i = 5; i < r.length; i++) {
      const grade = Math.abs(r[i] - r[i - 5]) / 50;
      assert.ok(grade <= options.maxGrade + 0.001, `${(grade * 100).toFixed(2)}% at ${i * h} m`);
    }
    // Vertical curves, over 30 m either side (rounded to the centimetre).
    for (let i = 3; i < r.length - 3; i++) {
      const bend = (r[i - 3] - 2 * r[i] + r[i + 3]) / 9;
      assert.ok(Math.abs(bend) <= (h * h) / options.minRadius + 0.005, `bend ${bend.toFixed(3)} at ${i * h} m`);
    }
  });

  test(`${dir}: tunnels run under their cover, open track on the ground`, () => {
    let open = 0;
    let onGround = 0;
    profile.rail.forEach((rail, i) => {
      const max = profile.rail_max[i];
      if (max !== null) assert.ok(rail <= max + 0.01, `${rail} over the cover's ${max} at ${i * h} m`);
      // Every tunnel sample has a cover bound, and is under the lidar
      // ground (as the client's terrain is), designs' tunnels included.
      if (kindAt(profile, i * h) === "tunnel" && profile.runs_in.find((r) => i * h >= r.from && i * h <= r.to)?.value === "tunnel") {
        assert.ok(max !== null, `no cover bound in the tunnel at ${i * h} m`);
        assert.ok(rail < profile.ground[i], `${rail} not under the ground's ${profile.ground[i]} in the tunnel at ${i * h} m`);
      }
      // Open track away from a portal's approach, and from a documented
      // station, sits on the lidar ground.
      const s = i * h;
      if (kindAt(profile, s) !== "open") return;
      const nearPortal = profile.runs_in.some(
        (r, k) =>
          r.value === "tunnel" &&
          ((k > 0 && Math.abs(r.from - s) <= options.approach + h) ||
            (k < profile.runs_in.length - 1 && Math.abs(r.to - s) <= options.approach + h)),
      );
      if (nearPortal) return;
      open++;
      if (Math.abs(rail - profile.ground[i]) <= 1.5) onGround++;
    });
    assert.ok(open > 100, "there is open track");
    assert.ok(onGround / open > 0.97, `${onGround} of ${open} open samples within 1.5 m of the ground`);
  });

  test(`${dir}: meets its documented controls`, () => {
    for (const c of profile.controls) {
      if (c.use === "min_depth") assert.ok(c.residual <= 0.01, `${c.id}: ${c.residual} m over its limit`);
      else assert.ok(Math.abs(c.residual) <= 2 * c.sigma, `${c.id}: ${c.residual} m off (σ ${c.sigma})`);
    }
  });

  test(`${dir}: every station has a source and a class`, () => {
    assert.equal(profile.stations.length, line.stops.length);
    for (const s of profile.stations) {
      assert.match(s.class, /^[A-E]$/);
      assert.ok(s.source.length > 0);
      // A station in a tunnel is under the ground (Old Mill's stop is at its
      // portal, the station running out onto the Humber bridge).
      if (s.runs_in === "tunnel") assert.ok(s.depth > 1, `${s.name} is ${s.depth} m deep`);
    }
  });
}

test("line-5 follows the 2010 EPR's tunnel sheets", () => {
  const { profile } = lines[2];
  assert.equal(profile.design.length, 29);
  for (const d of profile.design) {
    assert.ok(d.rms <= 0.3, `${d.sheet}: rms ${d.rms} m`);
    assert.ok(Math.abs(d.worst) <= 1, `${d.sheet}: worst ${d.worst} m`);
  }
  // Every station they cover is class C, not assumed.
  for (const s of profile.stations)
    if (s.runs_in === "tunnel" && !["ttc-station-kennedy", "ttc-station-don-valley"].includes(s.station_id))
      assert.equal(s.class, "C", s.name);
});

test("line-2's charts are registered by their portals and abutments too", () => {
  const r = lines[1].profile.design_registration!;
  assert.ok(r.anchors.length >= 5, `${r.anchors.length} anchors`);
  for (const a of r.anchors) assert.ok(Math.abs(a.moved_m) <= 60, `${a.what}: moved ${a.moved_m} m`);
  // A design's portal moves in no further than a few lidar cells.
  for (const p of lines[1].profile.portals_shifted) assert.ok(p.samples * 10 <= 60, `portal at ${p.portal} m`);
});

test("line-2 follows its track charts, registered to its stations", () => {
  const { profile } = lines[1];
  assert.ok(profile.design.length >= 4);
  for (const d of profile.design) {
    assert.ok(d.rms <= 0.3, `${d.sheet}: rms ${d.rms} m`);
    assert.ok(Math.abs(d.worst) <= 1, `${d.sheet}: worst ${d.worst} m`);
  }
  const r = profile.design_registration!;
  assert.ok(Math.abs(r.scale - 1) <= 0.01, `scale ${r.scale}`);
  assert.ok(r.rms_m <= 60, `rms ${r.rms_m} m`);
  // Keele to Woodbine, under the charts, is class A.
  const a = profile.stations.filter((s) => s.class === "A").map((s) => s.station_id);
  for (const id of ["keele", "dundas-west", "st-george", "bloor-yonge", "castle-frank", "pape", "woodbine"])
    assert.ok(a.includes(`ttc-station-${id}`), id);
});

const railAt = (dir: string, station: string) =>
  lines.find((l) => l.dir === dir)!.profile.stations.find((s) => s.station_id === `ttc-station-${station}`)!.rail;

test("interchanges: each line's level where it's documented", () => {
  // Which line is under which (Line 1's Yonge stations are assumed depths,
  // so only the order is asserted, with a metre to spare). TTC: Line 1 is
  // level 3 at Bloor-Yonge, Line 2 level 4; RCCAO: Bloor-Yonge's Line 2
  // part is under Line 1's Bloor station.
  assert.ok(railAt("line-2", "bloor-yonge") < railAt("line-1", "bloor-yonge") - 1);
  // RCCAO U-3: St George's Line 1 platform at 21 ft, Line 2's at 40 ft;
  // W8RT-932-4: Line 2 at "ST. GEORGE (LOWER) STN."
  assert.ok(railAt("line-2", "st-george") < railAt("line-1", "st-george") - 1);
  // Line 5 runs under Line 1 at Eglinton (platform 20 m down, 2010 EPR) and
  // under the Allen Road and Line 1 at Cedarvale.
  assert.ok(railAt("line-5", "eglinton") < railAt("line-1", "eglinton") - 1);
  assert.ok(railAt("line-5", "cedarvale") < railAt("line-1", "cedarvale") - 1);
});

test("datum blocks agree with the lidar", () => {
  const blocks = lines[0].profile.datum_blocks as Record<string, { solved: number; offset?: number; sigma: number }>;
  const line5 = lines[2].profile.datum_blocks as Record<string, { solved: number; quartiles?: number[] }>;
  // The 2010 EPR's sheets, set on the lidar by their ground lines, and its
  // Eglinton station section, by its street level, agree with each other
  // and with the nominal CGVD28 → CGVD2013 shift to within half a metre.
  const nominal = blocks["tysse-2009"].offset!;
  assert.ok(Math.abs(line5["epr-2010"].solved - nominal) <= 0.5, `epr-2010 ${line5["epr-2010"].solved}`);
  assert.ok(Math.abs(line5["eglinton-epr-2010"].solved - line5["epr-2010"].solved) <= 0.5);
  // ...and half the ground lines' points are within half a metre of it.
  const [q1, q3] = line5["epr-2010"].quartiles!;
  assert.ok(q3 - q1 <= 1, `interquartile ${q1} to ${q3}`);
  // Highway 407: Golder 2009 has the ground along the box at 190–196 m
  // (CGVD28) before the station was built; the lidar's now, along it, is
  // within 4 m of that (the site was regraded for the station and terminal).
  const line1 = lines[0].profile;
  const stop = line1.stations.find((s) => s.station_id === "ttc-station-highway-407")!;
  const box = line1.ground.filter((_, i) => Math.abs(i * line1.spacing - stop.s) <= 80);
  const shift = blocks["tysse-2009"].offset!;
  for (const g of box) assert.ok(g >= 190 + shift - 4 && g <= 196 + shift + 4, `${g} m`);
});

test("every row of the research controls has a rule", () => {
  const rules = read<{ rules: Array<{ line: string; location: string; kind: string; value: number; use: string }> }>(
    "../data/elevation/controls.json",
  ).rules;
  const rows = ["research/elevation_controls.csv", "supplementary_controls.csv"].flatMap((f) =>
    parseCsv(readFileSync(new URL(`../data/elevation/${f}`, import.meta.url), "utf8")),
  );
  assert.ok(rows.length >= 56);
  for (const row of rows)
    assert.ok(
      rules.some((r) => r.line === row.line && r.location === row.location && r.kind === row.kind && r.value === Number(row.value)),
      `${row.line} ${row.location} ${row.kind}`,
    );
});
