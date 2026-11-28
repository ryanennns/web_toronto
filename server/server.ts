import { createServer } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { loadState } from "./state.ts";
import { createVehicleControl } from "./vehicle-control.ts";
import {
  TICKS_PER_SECOND as ticksPerSecond,
  type ServerMessage,
} from "../common/protocol.ts";

const state = loadState();
const line1 = state.transitLines.find((line) => line.id === "ttc-line-1")!;

console.log(line1);

const port = Number(process.env.PORT ?? 3000);
const controlVehicles = createVehicleControl(state);

const server = createServer((_req, res) => {
  res.writeHead(404).end();
});

const sockets = new WebSocketServer({ server, path: "/line" });

const send = (socket: WebSocket, message: ServerMessage) =>
  socket.send(JSON.stringify(message));

sockets.on("connection", (socket) => {
  send(socket, { kind: "state", state });
});

setInterval(() => {
  controlVehicles(1 / ticksPerSecond);
  const tick = JSON.stringify({
    kind: "lines",
    transitLines: state.transitLines,
  } satisfies ServerMessage);
  for (const socket of sockets.clients) {
    if (socket.readyState === WebSocket.OPEN) socket.send(tick);
  }
}, 1000 / ticksPerSecond);

server.listen(port, () => {
  console.log(
    `Holding ${state.transitLines.length} transit line(s), ${state.transitLineGeometries.length} geometries, ${state.transitStations.length} stations in memory. Sending ${ticksPerSecond} ticks per second. Listening on port ${port}.`,
  );
});
