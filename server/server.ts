import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { WebSocketServer } from "ws";
import type { LineSnapshot, TransitLine, TransitStationSet } from "../common/types.ts";

const readJson = <T>(path: string): T =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

const line1 = readJson<TransitLine>("../common/transit-line.json");
const allStations = new Map(
  readJson<TransitStationSet>("../common/stations.json").stations.map((station) => [station.id, station]),
);

const stationIds = [...new Set(line1.stops.map((stop) => stop.station_id))];
const missing = stationIds.filter((id) => !allStations.has(id));
if (missing.length) throw new Error(`${line1.id} references unknown stations: ${missing.join(", ")}`);

const snapshot: LineSnapshot = {
  line: line1,
  stations: stationIds.map((id) => allStations.get(id)!),
};
allStations.clear();

const port = Number(process.env.PORT ?? 3000);

const server = createServer((_req, res) => {
  res.writeHead(404).end();
});

const sockets = new WebSocketServer({ server, path: "/line" });

sockets.on("connection", (socket) => {
  socket.on("message", (message) => {
    if (message.toString() === "get") socket.send(JSON.stringify(snapshot));
  });
});

server.listen(port, () => {
  console.log(
    `Holding ${line1.id} (${line1.name}) in memory: ${line1.stops.length} stops, ${snapshot.stations.length} stations, ${line1.vehicles.length} vehicles. Listening on port ${port}.`,
  );
});
