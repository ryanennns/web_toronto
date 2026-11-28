import type { TransitVehicle } from "../common/types.ts";

export function createVelocityHistory(
  seconds: number,
  ticksPerSecond: number,
  ticksPerSample = 5,
) {
  const secondsPerSample = ticksPerSample / ticksPerSecond;
  const maxSamples = Math.round(seconds / secondsPerSample);
  const tracks = new Map<string, number[]>();
  let ticks = 0;

  function record(vehicles: TransitVehicle[]) {
    if (ticks++ % ticksPerSample !== 0) return;
    for (const vehicle of vehicles) {
      const velocities = tracks.get(vehicle.id) ?? [];
      velocities.push(vehicle.velocity);
      if (velocities.length > maxSamples) velocities.shift();
      tracks.set(vehicle.id, velocities);
    }
  }

  function clear() {
    tracks.clear();
    ticks = 0;
  }

  function samples(id: string): number[] {
    return [...(tracks.get(id) ?? [])];
  }

  function recordedSeconds(id: string) {
    return (tracks.get(id)?.length ?? 0) * secondsPerSample;
  }

  return { record, clear, samples, recordedSeconds, secondsPerSample };
}
