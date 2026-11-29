import { existsSync, readFileSync } from "node:fs";
import type {
  State,
  TransitLine,
  TransitLineGeometry,
  TransitLineProfile,
  TransitStation,
  Vector3D,
} from "../common/types.ts";
import { directionSteps } from "./vehicle-control.ts";

export type { State };

const readJson = <T>(path: string): T =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

const lineDirs = [
  "line-1",
  "line-2",
  "line-5",
  "streetcar-301",
  "streetcar-303",
  "streetcar-304",
  "streetcar-305",
  "streetcar-306",
  "streetcar-310",
];

export function loadState(): State {
  const state: State = {
    transitLines: lineDirs.map((dir) =>
      readJson<TransitLine>(`../common/lines/${dir}/transit-line.json`),
    ),
    transitLineGeometries: lineDirs.map((dir) => {
      const geometry = readJson<TransitLineGeometry>(
        `../common/lines/${dir}/transit-line-geometry.json`,
      );
      // A subway's or Line 5's tunnels, bridges and open track, for the
      // 3D client's tunnels.
      const profile = `../common/lines/${dir}/transit-line-profile.json`;
      if (existsSync(new URL(profile, import.meta.url)))
        geometry.runs_in = readJson<TransitLineProfile>(profile).runs_in;
      return geometry;
    }),
    transitStations: readJson<{ stations: TransitStation[] }>(
      "../common/stations.json",
    ).stations,
  };
  validateState(state);
  return state;
}

export function validateState(state: State) {
  const stationIds = new Set<string>();
  for (const station of state.transitStations) {
    if (stationIds.has(station.id)) {
      throw new Error(`duplicate station ${station.id}`);
    }
    stationIds.add(station.id);
  }

  for (const line of state.transitLines) {
    for (const stop of line.stops) {
      if (!stationIds.has(stop.station_id)) {
        throw new Error(
          `${line.id} stop ${stop.id} references unknown station ${stop.station_id}`,
        );
      }
      const p = stop.point;
      if (![p?.x, p?.y, p?.z].every(Number.isFinite)) {
        throw new Error(
          `${line.id} stop ${stop.id} needs a point with finite x, y and z, got ${JSON.stringify(p)}`,
        );
      }
    }
    const spec = line.vehicle_spec;
    if (
      !(spec?.max_speed > 0) ||
      !(spec.time_to_max_speed > 0) ||
      !(spec.time_from_max_speed_to_stop > 0) ||
      !(spec.stop_time >= 0)
    ) {
      throw new Error(
        `${line.id} vehicle_spec needs a positive max_speed, time_to_max_speed and time_from_max_speed_to_stop and a stop_time of at least 0, got ${JSON.stringify(spec)}`,
      );
    }
    const stopIds = line.stops.map((stop) => stop.id);
    for (const vehicle of line.vehicles) {
      if (!Number.isFinite(vehicle.velocity)) {
        throw new Error(
          `${vehicle.id} velocity must be a number, got ${vehicle.velocity}`,
        );
      }
      if (!(vehicle.stop_time_remaining >= 0)) {
        throw new Error(
          `${vehicle.id} stop_time_remaining must be at least 0, got ${vehicle.stop_time_remaining}`,
        );
      }
      const step = directionSteps[vehicle.direction];
      if (step === undefined) {
        throw new Error(
          `${vehicle.id} has unknown direction ${vehicle.direction}`,
        );
      }
      const from = stopIds.indexOf(vehicle.current_station);
      if (from === -1 || stopIds[from + step] !== vehicle.next_station) {
        throw new Error(
          `${vehicle.id} runs ${vehicle.current_station} -> ${vehicle.next_station}, which is not the next ${vehicle.direction} stop on ${line.id}`,
        );
      }
    }
  }

  for (const geometry of state.transitLineGeometries) {
    const line = state.transitLines.find((l) => l.id === geometry.line_id);
    if (!line) throw new Error(`geometry for unknown line ${geometry.line_id}`);
    if (geometry.segments.length !== line.stops.length - 1) {
      throw new Error(
        `${line.id} geometry has ${geometry.segments.length} segments for ${line.stops.length} stops`,
      );
    }
    geometry.segments.forEach((segment, i) => {
      const a = line.stops[i].id;
      const b = line.stops[i + 1].id;
      if (segment.stop_a_id !== a || segment.stop_b_id !== b) {
        throw new Error(
          `${line.id} segment ${i} joins ${segment.stop_a_id} -> ${segment.stop_b_id}, expected ${a} -> ${b}`,
        );
      }
      const ends: [Vector3D, Vector3D][] = [
        [segment.path[0], line.stops[i].point],
        [segment.path.at(-1)!, line.stops[i + 1].point],
      ];
      for (const [end, stop] of ends) {
        if (end.x !== stop.x || end.y !== stop.y || end.z !== stop.z) {
          throw new Error(
            `${line.id} segment ${i} (${a} -> ${b}) does not start and end at its stops' points`,
          );
        }
      }
    });
  }
}
