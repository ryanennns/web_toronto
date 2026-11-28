import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { WebSocketServer } from "ws";
import type { TransitLine } from "../common/types.ts";

const line1: TransitLine = JSON.parse(
  readFileSync(new URL("../common/transit-line.json", import.meta.url), "utf8"),
);

const port = Number(process.env.PORT ?? 3000);

const server = createServer((_req, res) => {
  res.writeHead(404).end();
});

const sockets = new WebSocketServer({ server, path: "/line" });

sockets.on("connection", (socket) => {
  socket.on("message", (message) => {
    if (message.toString() === "get") socket.send(JSON.stringify(line1));
  });
});

server.listen(port, () => {
  console.log(
    `Holding ${line1.id} (${line1.name}) in memory: ${line1.stops.length} stops, ${line1.vehicles.length} vehicles. Listening on port ${port}.`,
  );
});
