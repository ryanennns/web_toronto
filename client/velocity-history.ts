import type { TransitVehicle } from "../common/types.ts";

export interface VelocityBar {
  secondsAgo: number;
  velocity: number | null;
}

interface Track {
  firstTick: number;
  samples: Float64Array;
}

export function createVelocityHistory(seconds: number, ticksPerSecond: number) {
  const capacity = (seconds + 1) * ticksPerSecond;
  const tracks = new Map<string, Track>();
  let ticks = 0;

  function record(vehicles: TransitVehicle[]) {
    for (const vehicle of vehicles) {
      let track = tracks.get(vehicle.id);
      if (!track) {
        track = { firstTick: ticks, samples: new Float64Array(capacity) };
        tracks.set(vehicle.id, track);
      }
      track.samples[ticks % capacity] = vehicle.velocity;
    }
    ticks++;
  }

  function clear() {
    tracks.clear();
    ticks = 0;
  }

  function bars(id: string): VelocityBar[] {
    const track = tracks.get(id);
    const newest = Math.floor((ticks - 1) / ticksPerSecond);
    const oldestTick = Math.max(track?.firstTick ?? ticks, ticks - capacity);
    const result: VelocityBar[] = [];
    for (let second = newest - seconds + 1; second <= newest; second++) {
      const from = Math.max(second * ticksPerSecond, oldestTick);
      const to = Math.min((second + 1) * ticksPerSecond, ticks);
      let sum = 0;
      for (let tick = from; tick < to; tick++) {
        sum += track!.samples[tick % capacity];
      }
      result.push({
        secondsAgo: newest - second,
        velocity: track && to > from ? sum / (to - from) : null,
      });
    }
    return result;
  }

  function recordedSeconds(id: string) {
    const track = tracks.get(id);
    if (!track) return 0;
    return (
      Math.min(ticks - track.firstTick, seconds * ticksPerSecond) /
      ticksPerSecond
    );
  }

  return { record, clear, bars, recordedSeconds };
}
