export const DOOR_MOTION_SECONDS = 2.5;
export const DOORS_CLOSED_BEFORE_DEPARTURE = 0.5;

const ease = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

export function doorOpening(stopTimeRemaining: number, stopTime: number) {
  if (!(stopTimeRemaining > 0) || !(stopTime > 0)) return 0;
  const dwell = stopTime - DOORS_CLOSED_BEFORE_DEPARTURE;
  if (dwell <= 0) return 0;
  const motion = Math.min(DOOR_MOTION_SECONDS, dwell / 2);
  const sinceStopped = stopTime - stopTimeRemaining;
  const untilClosed = stopTimeRemaining - DOORS_CLOSED_BEFORE_DEPARTURE;
  return Math.min(ease(sinceStopped / motion), ease(untilClosed / motion));
}
