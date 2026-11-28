import { readFileSync } from "node:fs";
import { toTransitStation } from "../common/stations.ts";
import type {
  State,
  TransitLine,
  TransitLineGeometry,
  TransitStation,
} from "../common/types.ts";

export type { State };

const readJson = <T>(path: string): T =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

export function loadState(): State {
  const state: State = {
    transitLines: [readJson<TransitLine>("../common/transit-line.json")],
    transitLineGeometries: [
      readJson<TransitLineGeometry>("../common/transit-line-geometry.json"),
    ],
    transitStations: readJson<{
      stations: Omit<TransitStation, "point">[];
    }>("../common/stations.json").stations.map(toTransitStation),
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
    }
    for (const vehicle of line.vehicles) {
      if (!Number.isFinite(vehicle.velocity)) {
        throw new Error(
          `${vehicle.id} velocity must be a number, got ${vehicle.velocity}`,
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
    });
  }
}
