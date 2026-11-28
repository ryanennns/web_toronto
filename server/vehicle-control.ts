import { pathLength } from "../common/geometry.ts";
import type {
  State,
  TransitLine,
  TransitVehicle,
  TransitVehicleSpec,
} from "../common/types.ts";

// Which way along a line's stops each direction runs: 1 toward higher stop
// indexes (Line 1 toward Finch, Line 2 toward Kipling, Line 5 toward Mount
// Dennis), -1 back.
export const directionSteps: Record<string, 1 | -1> = {
  northbound: 1,
  southbound: -1,
  westbound: 1,
  eastbound: -1,
};

const oppositeDirections: Record<string, string> = {
  northbound: "southbound",
  southbound: "northbound",
  westbound: "eastbound",
  eastbound: "westbound",
};

export function nextSpeed(
  spec: TransitVehicleSpec,
  velocity: number,
  remaining: number,
  dt: number,
): number {
  if (remaining <= 0) return 0;
  const acceleration = spec.max_speed / spec.time_to_max_speed;
  const braking = spec.max_speed / spec.time_from_max_speed_to_stop;
  return Math.min(
    spec.max_speed,
    velocity + acceleration * dt,
    Math.sqrt(((braking * dt) / 2) ** 2 + 2 * braking * remaining) -
      (braking * dt) / 2,
  );
}

export function stepVehicle(
  vehicle: TransitVehicle,
  line: TransitLine,
  segmentLength: number,
  dt: number,
) {
  if (vehicle.stop_time_remaining > 0) {
    vehicle.stop_time_remaining = Math.max(0, vehicle.stop_time_remaining - dt);
    return;
  }

  const travelled = vehicle.value * segmentLength;
  vehicle.velocity = nextSpeed(
    line.vehicle_spec,
    vehicle.velocity,
    segmentLength - travelled,
    dt,
  );
  const moved = Math.min(segmentLength, travelled + vehicle.velocity * dt);
  vehicle.value = moved / segmentLength;
  if (vehicle.velocity === 0 && moved >= segmentLength) arrive(vehicle, line);
}

function arrive(vehicle: TransitVehicle, line: TransitLine) {
  const stops = line.stops.map((stop) => stop.id);
  const here = stops.indexOf(vehicle.next_station);
  let step = directionSteps[vehicle.direction];
  if (stops[here + step] === undefined) {
    vehicle.direction = oppositeDirections[vehicle.direction];
    step = directionSteps[vehicle.direction];
  }
  vehicle.current_station = vehicle.next_station;
  vehicle.next_station = stops[here + step];
  vehicle.value = 0;
  vehicle.velocity = 0;
  vehicle.stop_time_remaining = line.vehicle_spec.stop_time;
}

const segmentKey = (lineId: string, from: string, to: string) =>
  `${lineId}|${from}|${to}`;

export function createVehicleControl(state: State) {
  const lengths = new Map<string, number>();
  for (const geometry of state.transitLineGeometries) {
    for (const segment of geometry.segments) {
      const length = pathLength(segment.path);
      const { line_id } = geometry;
      lengths.set(
        segmentKey(line_id, segment.stop_a_id, segment.stop_b_id),
        length,
      );
      lengths.set(
        segmentKey(line_id, segment.stop_b_id, segment.stop_a_id),
        length,
      );
    }
  }

  return (dt: number) => {
    for (const line of state.transitLines) {
      for (const vehicle of line.vehicles) {
        const length = lengths.get(
          segmentKey(line.id, vehicle.current_station, vehicle.next_station),
        );
        if (length === undefined) {
          throw new Error(
            `${vehicle.id} runs ${vehicle.current_station} -> ${vehicle.next_station}, which no segment of ${line.id} joins`,
          );
        }
        stepVehicle(vehicle, line, length, dt);
      }
    }
  };
}
