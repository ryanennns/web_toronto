import type { State, TransitLine } from "./types.ts";

export const TICKS_PER_SECOND = 20;

export type ServerMessage =
  | { kind: "state"; state: State }
  | { kind: "lines"; transitLines: TransitLine[] };
