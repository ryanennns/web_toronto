import type { State, TransitLine } from "./types.ts";

// Server -> client only. The server sends "state" once on connect, then
// pushes "lines" every tick.
export type ServerMessage =
  | { kind: "state"; state: State }
  | { kind: "lines"; transitLines: TransitLine[] };
