import type { TransitStation, Vector3D } from "./types.ts";

type GeographicLocation = TransitStation["location"];

export const ORIGIN: GeographicLocation = {
  latitude: 43.652654,
  longitude: -79.382143,
};

const A = 6378137;
const F = 1 / 298.257223563;
const E2 = F * (2 - F);
const RAD = Math.PI / 180;

const sinLat0 = Math.sin(ORIGIN.latitude * RAD);
const cosLat0 = Math.cos(ORIGIN.latitude * RAD);
const sinLon0 = Math.sin(ORIGIN.longitude * RAD);
const cosLon0 = Math.cos(ORIGIN.longitude * RAD);
const origin = toEcef(ORIGIN.latitude, ORIGIN.longitude);

function toEcef(latitude: number, longitude: number) {
  const lat = latitude * RAD;
  const lon = longitude * RAD;
  const n = A / Math.sqrt(1 - E2 * Math.sin(lat) ** 2);
  return {
    x: n * Math.cos(lat) * Math.cos(lon),
    y: n * Math.cos(lat) * Math.sin(lon),
    z: n * (1 - E2) * Math.sin(lat),
  };
}

function fromEcef(x: number, y: number, z: number) {
  const p = Math.hypot(x, y);
  let lat = Math.atan2(z, p * (1 - E2));
  let height = 0;
  for (let i = 0; i < 5; i++) {
    const n = A / Math.sqrt(1 - E2 * Math.sin(lat) ** 2);
    height = p / Math.cos(lat) - n;
    lat = Math.atan2(z, p * (1 - (E2 * n) / (n + height)));
  }
  return { latitude: lat / RAD, longitude: Math.atan2(y, x) / RAD, height };
}

export function toLocal(location: GeographicLocation, altitude = 0): Vector3D {
  const p = toEcef(location.latitude, location.longitude);
  const dx = p.x - origin.x;
  const dy = p.y - origin.y;
  const dz = p.z - origin.z;
  return {
    x: -sinLon0 * dx + cosLon0 * dy,
    y: -sinLat0 * cosLon0 * dx - sinLat0 * sinLon0 * dy + cosLat0 * dz,
    z: altitude,
  };
}

export function toGeographic(point: Vector3D): GeographicLocation {
  let up = 0;
  let location = fromEcef(origin.x, origin.y, origin.z);
  for (let i = 0; i < 10; i++) {
    location = fromEcef(
      origin.x -
        sinLon0 * point.x -
        sinLat0 * cosLon0 * point.y +
        cosLat0 * cosLon0 * up,
      origin.y +
        cosLon0 * point.x -
        sinLat0 * sinLon0 * point.y +
        cosLat0 * sinLon0 * up,
      origin.z + cosLat0 * point.y + sinLat0 * up,
    );
    if (Math.abs(location.height) < 1e-6) break;
    up -= location.height;
  }
  return { latitude: location.latitude, longitude: location.longitude };
}
