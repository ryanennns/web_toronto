import type { TransitLineGeometry, TransitVehicle, Vector3D } from "./types.ts";

export interface PathPosition {
  point: Vector3D;
  heading: { x: number; y: number };
}

export function pathLength(path: Vector3D[]): number {
  let length = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    length += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  }
  return length;
}

export function pointAlong(path: Vector3D[], distance: number): PathPosition {
  let heading = { x: 0, y: 0 };
  let left = Math.max(0, distance);
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const piece = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    if (piece === 0) continue;
    const flat = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    heading = { x: (b.x - a.x) / flat, y: (b.y - a.y) / flat };
    if (left <= piece) {
      const t = left / piece;
      return {
        point: {
          x: a.x + (b.x - a.x) * t,
          y: a.y + (b.y - a.y) * t,
          z: a.z + (b.z - a.z) * t,
        },
        heading,
      };
    }
    left -= piece;
  }
  return { point: { ...path[path.length - 1] }, heading };
}

const MAX_MITER = 4;

// A copy of the path `distance` to the right of travel (left if negative),
// or, given a function, as far as it gives for each point's index.
export function offsetPath(
  path: Vector3D[],
  distance: number | ((index: number) => number),
): Vector3D[] {
  const by = typeof distance === "number" ? () => distance : distance;
  const right = (a: Vector3D, b: Vector3D) => {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    return length > 1e-9
      ? { x: (b.y - a.y) / length, y: -(b.x - a.x) / length }
      : undefined;
  };
  const distinct = (i: number, step: 1 | -1) => {
    for (let j = i + step; j >= 0 && j < path.length; j += step) {
      if (right(path[i], path[j])) return path[j];
    }
    return undefined;
  };

  return path.map((p, i) => {
    const before = distinct(i, -1);
    const after = distinct(i, 1);
    const incoming = before && right(before, p);
    const outgoing = after && right(p, after);
    let normal = incoming ?? outgoing ?? { x: 0, y: 0 };
    let scale = 1;
    if (incoming && outgoing) {
      const sum = { x: incoming.x + outgoing.x, y: incoming.y + outgoing.y };
      const length = Math.hypot(sum.x, sum.y);
      if (length > 1e-9) {
        normal = { x: sum.x / length, y: sum.y / length };
        const cos = normal.x * incoming.x + normal.y * incoming.y;
        scale = Math.min(1 / cos, MAX_MITER);
      }
    }
    const d = by(i);
    return {
      x: p.x + normal.x * d * scale,
      y: p.y + normal.y * d * scale,
      z: p.z,
    };
  });
}

// The line's geometry offset `distance` to the right, or by a function of
// the distance along it in plan from its start (planDistances), which its
// heights don't change.
export function offsetLineGeometry(
  geometry: TransitLineGeometry,
  distance: number | ((along: number) => number),
): TransitLineGeometry {
  const whole = geometry.segments.flatMap((segment) => segment.path);
  let by: number | ((index: number) => number) = distance as number;
  if (typeof distance === "function") {
    const along = planDistances(whole);
    by = (i) => distance(along[i]);
  }
  const shifted = offsetPath(whole, by);
  let start = 0;
  return {
    ...geometry,
    line_id: geometry.line_id,
    segments: geometry.segments.map((segment) => {
      const path = shifted.slice(start, start + segment.path.length);
      start += segment.path.length;
      return { ...segment, path };
    }),
  };
}

// Each point's distance from the first along the path in plan (x, y only).
export function planDistances(path: Vector3D[]): number[] {
  const along = [0];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    along.push(along[i - 1] + Math.hypot(b.x - a.x, b.y - a.y));
  }
  return along;
}

export interface Track {
  points: Vector3D[];
  distances: number[];
  length: number;
}

export function createTrack(path: Vector3D[]): Track {
  const points: Vector3D[] = [];
  const distances: number[] = [];
  let length = 0;
  for (const p of path) {
    const last = points.at(-1);
    if (last) {
      const piece = Math.hypot(p.x - last.x, p.y - last.y, p.z - last.z);
      if (piece < 1e-9) continue;
      length += piece;
    }
    points.push(p);
    distances.push(length);
  }
  return { points, distances, length };
}

export function trackPoint(track: Track, distance: number): Vector3D {
  const { points, distances } = track;
  if (points.length === 1) return { ...points[0] };
  let lo = 0;
  let hi = points.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (distances[mid] <= distance) lo = mid;
    else hi = mid - 1;
  }
  const a = points[lo];
  const b = points[lo + 1];
  const t = (distance - distances[lo]) / (distances[lo + 1] - distances[lo]);
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

export interface CarPose {
  point: Vector3D;
  heading: { x: number; y: number };
  // Radians nose-up, from its trucks' heights: a car rides the grade.
  pitch: number;
}

export function articulate(
  track: Track,
  centre: number,
  direction: 1 | -1,
  cars: ReadonlyArray<{ trucks: readonly [number, number] }>,
): CarPose[] {
  return cars.map(({ trucks: [rear, front] }) => {
    const r = trackPoint(track, centre + direction * rear);
    const f = trackPoint(track, centre + direction * front);
    const flat = Math.hypot(f.x - r.x, f.y - r.y) || 1;
    return {
      point: { x: (r.x + f.x) / 2, y: (r.y + f.y) / 2, z: (r.z + f.z) / 2 },
      heading: { x: (f.x - r.x) / flat, y: (f.y - r.y) / flat },
      pitch: Math.atan2(f.z - r.z, flat),
    };
  });
}

export function smoothLineGeometry(
  geometry: TransitLineGeometry,
  spacing = 2,
  radius = 30,
  passes = 2,
): TransitLineGeometry {
  let smoothed = geometry;
  for (let i = 0; i < passes; i++) {
    smoothed = smoothOnce(smoothed, spacing, radius);
  }
  return smoothed;
}

function smoothOnce(
  geometry: TransitLineGeometry,
  spacing: number,
  radius: number,
): TransitLineGeometry {
  const whole = createTrack(geometry.segments.flatMap((s) => s.path));
  const step = 1;
  const smoothed = (s: number): Vector3D => {
    const reach = Math.min(radius, s, whole.length - s);
    const count = Math.max(1, Math.round((2 * reach) / step));
    const sum = { x: 0, y: 0, z: 0 };
    for (let i = 0; i <= count; i++) {
      const p = trackPoint(whole, s - reach + (2 * reach * i) / count);
      sum.x += p.x;
      sum.y += p.y;
      sum.z += p.z;
    }
    const n = count + 1;
    return { x: sum.x / n, y: sum.y / n, z: sum.z / n };
  };

  let start = 0;
  return {
    line_id: geometry.line_id,
    segments: geometry.segments.map((segment) => {
      const length = pathLength(segment.path);
      const pieces = Math.max(1, Math.ceil(length / spacing));
      const path = Array.from({ length: pieces + 1 }, (_, i) =>
        smoothed(Math.min(start + (length * i) / pieces, whole.length)),
      );
      start += length;
      return { ...segment, path };
    }),
  };
}

export interface LineTrack {
  track: Track;
  segments: Array<{ start: number; length: number }>;
}

export function createLineTrack(geometry: TransitLineGeometry): LineTrack {
  let start = 0;
  const segments = geometry.segments.map((segment) => {
    const length = pathLength(segment.path);
    const placed = { start, length };
    start += length;
    return placed;
  });
  return {
    track: createTrack(geometry.segments.flatMap((segment) => segment.path)),
    segments,
  };
}

export function stationDistances(lineTrack: LineTrack): number[] {
  const last = lineTrack.segments.at(-1);
  return [
    ...lineTrack.segments.map((segment) => segment.start),
    ...(last ? [last.start + last.length] : []),
  ];
}

export function trackHeading(
  track: Track,
  distance: number,
): { x: number; y: number } {
  const a = trackPoint(track, distance - 0.5);
  const b = trackPoint(track, distance + 0.5);
  const flat = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { x: (b.x - a.x) / flat, y: (b.y - a.y) / flat };
}

export function platformEdges(
  track: Track,
  centre: number,
  length: number,
  inner: number,
  outer: number,
  step = 2,
): Array<{ inner: Vector3D; outer: Vector3D }> {
  const pieces = Math.max(1, Math.ceil(length / step));
  return Array.from({ length: pieces + 1 }, (_, i) => {
    const distance = centre - length / 2 + (length * i) / pieces;
    const p = trackPoint(track, distance);
    const h = trackHeading(track, distance);
    const at = (offset: number) => ({
      x: p.x + h.y * offset,
      y: p.y - h.x * offset,
      z: p.z,
    });
    return { inner: at(inner), outer: at(outer) };
  });
}

export function vehicleTrackPosition(
  geometry: TransitLineGeometry,
  lineTrack: LineTrack,
  vehicle: TransitVehicle,
): { distance: number; direction: 1 | -1; remaining: number } | undefined {
  for (let i = 0; i < geometry.segments.length; i++) {
    const segment = geometry.segments[i];
    const { start, length } = lineTrack.segments[i];
    const remaining = (1 - vehicle.value) * length;
    if (
      segment.stop_a_id === vehicle.current_station &&
      segment.stop_b_id === vehicle.next_station
    ) {
      return {
        distance: start + vehicle.value * length,
        direction: 1,
        remaining,
      };
    }
    if (
      segment.stop_b_id === vehicle.current_station &&
      segment.stop_a_id === vehicle.next_station
    ) {
      return { distance: start + remaining, direction: -1, remaining };
    }
  }
  return undefined;
}

export function vehiclePath(
  geometry: TransitLineGeometry,
  vehicle: TransitVehicle,
): Vector3D[] | undefined {
  for (const segment of geometry.segments) {
    if (
      segment.stop_a_id === vehicle.current_station &&
      segment.stop_b_id === vehicle.next_station
    ) {
      return segment.path;
    }
    if (
      segment.stop_b_id === vehicle.current_station &&
      segment.stop_a_id === vehicle.next_station
    ) {
      return [...segment.path].reverse();
    }
  }
  return undefined;
}

export function vehiclePosition(
  geometry: TransitLineGeometry,
  vehicle: TransitVehicle,
): PathPosition | undefined {
  const path = vehiclePath(geometry, vehicle);
  if (!path || path.length === 0) return undefined;
  return pointAlong(path, vehicle.value * pathLength(path));
}
