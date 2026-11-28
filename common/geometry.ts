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
