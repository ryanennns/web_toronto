import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { loadState } from "./state.ts";
import type { ClientMessage, ServerMessage } from "../common/protocol.ts";

const state = loadState();
const line1 = state.transitLines.find((line) => line.id === "ttc-line-1")!;

console.log(line1);

const port = Number(process.env.PORT ?? 3000);

const server = createServer((_req, res) => {
  res.writeHead(404).end();
});

const sockets = new WebSocketServer({ server, path: "/line" });

sockets.on("connection", (socket) => {
  socket.on("message", (message) => {
    const request = message.toString() as ClientMessage;
    let reply: ServerMessage | undefined = undefined;
    if (request === "state") {
      reply = { kind: "state", state };
    }

    if (request !== "state" && request === "lines") {
      reply = { kind: "lines", transitLines: state.transitLines };
    }

    if (reply) {
      socket.send(JSON.stringify(reply));
    }
  }); 
});

server.listen(port, () => {
  console.log(
    `Holding ${state.transitLines.length} transit line(s), ${state.transitLineGeometries.length} geometry, ${state.transitStations.length} stations in memory. Listening on port ${port}.`,
  );
});
