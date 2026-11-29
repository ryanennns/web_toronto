// Ground profiles along a route, made fit for a street railway to ride.
//
// The lidar terrain is bare earth: bridges are taken out, so a street that
// crosses the Don on a bridge drops to the river in it, and a cut for a rail
// corridor shows as a ditch across the road. A streetcar's elevation is the
// ground's with such dips bridged and the grade eased, all along the route,
// and never below the ground: a street runs on it, not under it.

import type { Vector3D } from "./types.ts";

export interface ProfileOptions {
  // Metres between samples.
  spacing: number;
  // Dips narrower than this are bridged: a morphological closing.
  bridge: number;
  // Then a moving average this wide, twice over (a triangular window),
  // lifted back to the bridged ground wherever it dips under it (over a
  // crest), `passes` times.
  smooth: number;
  passes: number;
}

export const DEFAULT_PROFILE: ProfileOptions = {
  spacing: 10,
  bridge: 300,
  smooth: 100,
  passes: 4,
};

// The running max (or min) over a window of `half` samples either side.
function sweep(values: number[], half: number, pick: (a: number, b: number) => number) {
  return values.map((_, i) => {
    let best = values[i];
    for (let k = Math.max(0, i - half); k <= Math.min(values.length - 1, i + half); k++)
      best = pick(best, values[k]);
    return best;
  });
}

function average(values: number[], half: number) {
  return values.map((_, i) => {
    const from = Math.max(0, i - half);
    const to = Math.min(values.length - 1, i + half);
    let sum = 0;
    for (let k = from; k <= to; k++) sum += values[k];
    return sum / (to - from + 1);
  });
}

// Heights sampled every options.spacing metres, as a railway would ride them.
export function railProfile(
  heights: number[],
  options: ProfileOptions = DEFAULT_PROFILE,
): number[] {
  const half = (width: number) => Math.max(0, Math.round(width / options.spacing / 2));
  const max = (a: number, b: number) => Math.max(a, b);
  const min = (a: number, b: number) => Math.min(a, b);
  // Run on past each end, mirrored through the end point so a slope carries
  // on straight; the windows, cut short there, would lift (or sink) a
  // terminus on a slope.
  const pad = 2 * half(options.bridge) + 2 * options.passes * half(options.smooth);
  const n = heights.length;
  if (!n) return [];
  const at = (i: number) => heights[Math.min(n - 1, Math.max(0, i))];
  const padded = [
    ...Array.from({ length: pad }, (_, k) => 2 * heights[0] - at(pad - k)),
    ...heights,
    ...Array.from({ length: pad }, (_, k) => 2 * heights[n - 1] - at(n - 2 - k)),
  ];
  // A closing is never below what it closes, so neither is the result.
  const bridged = sweep(sweep(padded, half(options.bridge), max), half(options.bridge), min);
  let smoothed = bridged;
  for (let pass = 0; pass < options.passes; pass++)
    smoothed = average(average(smoothed, half(options.smooth)), half(options.smooth)).map(
      (h, i) => Math.max(h, bridged[i]),
    );
  return smoothed.slice(pad, pad + heights.length);
}

// The path with points added so none are more than `step` metres apart
// (along the ground), its own points kept exactly.
export function densifyPath(path: Vector3D[], step: number): Vector3D[] {
  const out: Vector3D[] = path.length ? [path[0]] : [];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const pieces = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
    for (let k = 1; k < pieces; k++) {
      const t = k / pieces;
      out.push({
        x: Math.round((a.x + (b.x - a.x) * t) * 100) / 100,
        y: Math.round((a.y + (b.y - a.y) * t) * 100) / 100,
        z: a.z + (b.z - a.z) * t,
      });
    }
    out.push(b);
  }
  return out;
}

// Each point's distance along the path, over the ground.
export function distancesAlong(path: Vector3D[]): number[] {
  const out = [0];
  for (let i = 1; i < path.length; i++)
    out.push(out[i - 1] + Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y));
  return out;
}

// Points every `spacing` metres along the path (over the ground), from its
// start to its end, given each point's distance along it (distancesAlong).
export function pointsEvery(path: Vector3D[], along: number[], spacing: number): Vector3D[] {
  const length = along.at(-1) ?? 0;
  const count = Math.floor(length / spacing + 1e-9) + 1;
  const out: Vector3D[] = [];
  let k = 0;
  for (let j = 0; j < count; j++) {
    const s = j * spacing;
    while (k < path.length - 2 && along[k + 1] < s) k++;
    if (path.length < 2) {
      out.push({ ...path[0] });
      continue;
    }
    const t = (s - along[k]) / (along[k + 1] - along[k] || 1);
    out.push({
      x: path[k].x + (path[k + 1].x - path[k].x) * t,
      y: path[k].y + (path[k + 1].y - path[k].y) * t,
      z: path[k].z + (path[k + 1].z - path[k].z) * t,
    });
  }
  return out;
}

// A line's geometry as one path, densified segment by segment so every stop
// stays a point of it, with each point's distance along it.
export function wholePath(
  segments: Array<{ path: Vector3D[] }>,
  step: number,
): { segments: Vector3D[][]; whole: Vector3D[]; along: number[] } {
  const dense = segments.map((s) => densifyPath(s.path, step));
  const whole = dense.flatMap((path, i) => (i ? path.slice(1) : path));
  return { segments: dense, whole, along: distancesAlong(whole) };
}

// The steepest grade (rise over run) over any `run` metres of a profile
// sampled every `spacing` metres.
export function steepestGrade(profile: number[], spacing: number, run: number): number {
  const k = Math.max(1, Math.round(run / spacing));
  let steepest = 0;
  for (let i = k; i < profile.length; i++)
    steepest = Math.max(steepest, Math.abs(profile[i] - profile[i - k]) / (k * spacing));
  return steepest;
}
