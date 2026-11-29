import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import type {
  State,
  TransitLine,
  TransitLineGeometry,
  TransitVehicle,
  Vector3D,
} from "../common/types.ts";
import { TICKS_PER_SECOND, type ServerMessage } from "../common/protocol.ts";
import {
  articulate,
  createLineTrack,
  offsetLineGeometry,
  platformEdges,
  smoothLineGeometry,
  stationDistances,
  trackPoint,
  vehicleTrackPosition,
  type CarPose,
  type LineTrack,
} from "../common/geometry.ts";
import { loadTrainFleet, type TrainFleet } from "./train-model.ts";
import { ROCKET_CARS, carAnchor } from "./rocket-layout.ts";
import { T1_CARS } from "./t1-layout.ts";
import { FLEXITY_CARS } from "./flexity-layout.ts";
import { STREETCAR_CARS } from "./streetcar-layout.ts";
import { doorOpening } from "./doors.ts";
import { loadTerrain, type TerrainCover } from "./terrain.ts";

const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/line`;
const MAX_TRAINS = 256;
const TRACK_SPACING = 4.5;
const PLATFORM_GAP = 1.6;
const PLATFORM_WIDTH = 4;
const PLATFORM_HEIGHT = 1.11;
// Streetcars stop at the kerb or a low island, not a high platform.
const STREETCAR_PLATFORM_HEIGHT = 0.3;
// Every line's geometry has z, its rail's elevation above the lake
// (scripts/elevate-lines.ts): a streetcar's is the street's, a subway's or
// Line 5's its profile, under the ground in its tunnels and on it in the
// open. The scene's y is that times the terrain's relief, from the lake at
// LAKE_LEVEL.
const LAKE_LEVEL = 0;
// The terrain cover is the ground the open track stands on: it rises from
// the same lake level with the same relief. Its mesh only approximates the
// ground, coming within 0.3 m of a street's track at relief 1 (and the
// tracks are smoothed again here), so it's sunk a little under, in
// proportion, or the cars would sink into it.
const terrainSink = (relief: number) => 0.2 + 0.65 * relief;
const terrainFloat = (relief: number) => LAKE_LEVEL - terrainSink(relief);

const toScene = (p: Vector3D, lift = 0) =>
  new THREE.Vector3(p.x, p.z + lift, -p.y);

const statusEl = document.querySelector<HTMLElement>("#status")!;
const followSelect = document.querySelector<HTMLSelectElement>("#follow")!;
const infoEl = document.querySelector<HTMLElement>("#info")!;

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  logarithmicDepthBuffer: true,
});
renderer.setPixelRatio(window.devicePixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color("#cfd8dc");
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(
  new RoomEnvironment(),
  0.04,
).texture;
scene.add(new THREE.HemisphereLight("#ffffff", "#8d8d80", 1.2));
const sun = new THREE.DirectionalLight("#ffffff", 1.5);
sun.position.set(0.4, 1, 0.3);
scene.add(sun);

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(100_000, 100_000),
  new THREE.MeshLambertMaterial({ color: "#8f9488" }),
);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.05;
scene.add(ground);

const camera = new THREE.PerspectiveCamera(
  50,
  window.innerWidth / window.innerHeight,
  0.5,
  200_000,
);
camera.position.set(0, 30_000, 20_000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI / 2 - 0.02;
controls.minDistance = 5;
controls.maxDistance = 80_000;

const routeMaterial = new LineMaterial({ color: 0x000000, linewidth: 2 });
routeMaterial.resolution.set(window.innerWidth, window.innerHeight);
const route = new THREE.Group();
route.name = "Tracks";
scene.add(route);

// The terrain loads alongside the trains, and the scene runs without it.
const terrainControls = document.querySelector<HTMLFieldSetElement>("#terrain-controls")!;
const terrainShow = document.querySelector<HTMLInputElement>("#terrain-show")!;
const terrainOpacity = document.querySelector<HTMLInputElement>("#terrain-opacity")!;
const terrainRelief = document.querySelector<HTMLInputElement>("#terrain-relief")!;
const terrainReliefValue = document.querySelector<HTMLOutputElement>("#terrain-relief-value")!;
const terrainStatus = document.querySelector<HTMLElement>("#terrain-status")!;
let terrain: TerrainCover | undefined;
function syncTerrain() {
  if (!terrain) return;
  terrain.setOpacity(terrainShow.checked ? Number(terrainOpacity.value) : 0);
  const relief = Number(terrainRelief.value);
  terrain.setRelief(relief);
  terrain.setFloat(terrainFloat(relief));
  terrainReliefValue.textContent = `${relief.toFixed(1)}×`;
  terrainStatus.textContent = `ground to ${Math.round(terrain.range * relief)} m over the lake`;
}
for (const input of [terrainShow, terrainOpacity, terrainRelief])
  input.addEventListener("input", syncTerrain);
// The lines follow the relief too, once the slider's let go: their tracks
// and platforms are rebuilt at it.
const relief = () => Number(terrainRelief.value);
terrainRelief.addEventListener("change", () => buildRoutes());
loadTerrain(import.meta.env.BASE_URL, renderer).then(
  (cover) => {
    terrain = cover;
    scene.add(cover.object);
    document.querySelector("#terrain-attribution")!.textContent = cover.attribution;
    terrainControls.disabled = false;
    syncTerrain();
  },
  (error) => {
    console.error(error);
    terrainStatus.textContent = `failed to load: ${error}`;
  },
);

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  routeMaterial.resolution.set(window.innerWidth, window.innerHeight);
});

const [rockets, t1s, flexities, streetcars] = await Promise.all([
  loadTrainFleet(
    "Toronto Rocket",
    `${import.meta.env.BASE_URL}ttc_rocket.glb`,
    ROCKET_CARS,
    MAX_TRAINS,
  ),
  loadTrainFleet(
    "T1",
    `${import.meta.env.BASE_URL}ttc_t1.glb`,
    T1_CARS,
    MAX_TRAINS,
  ),
  loadTrainFleet(
    "Flexity Freedom",
    `${import.meta.env.BASE_URL}ttc_flexity_freedom.glb`,
    FLEXITY_CARS,
    MAX_TRAINS,
  ),
  loadTrainFleet(
    "Streetcar",
    `${import.meta.env.BASE_URL}ttc_streetcar.glb`,
    STREETCAR_CARS,
    MAX_TRAINS,
  ),
]);
const fleets = [rockets, t1s, flexities, streetcars];
scene.add(...fleets.map((f) => f.object));
// Line 2 runs T1s, Line 5 Flexity Freedom LRVs, streetcar routes
// streetcars; everything else runs Toronto Rockets.
const fleetFor = (line: TransitLine): TrainFleet =>
  line.mode === "streetcar"
    ? streetcars
    : line.id === "ttc-line-2"
      ? t1s
      : line.id === "ttc-line-5"
        ? flexities
        : rockets;

let state: State | undefined;
let lastTickAt = performance.now();
let connected = false;
let received = 0;

interface LineView {
  geometry: TransitLineGeometry;
  level: number;
  tracks: { inStopOrder: LineTrack; reverse: LineTrack };
  // The lowest point of its track in the scene.
  lowest: number;
}
const lowestOf = (geometry: TransitLineGeometry) =>
  geometry.segments.reduce(
    (low, s) => s.path.reduce((l, p) => Math.min(l, p.z), low),
    Infinity,
  );
const views = new Map<string, LineView>();

// The geometry at its level, its heights scaled by the relief.
const lowered = (
  geometry: TransitLineGeometry,
  level: number,
  scale: number,
): TransitLineGeometry => ({
  ...geometry,
  segments: geometry.segments.map((segment) => ({
    ...segment,
    path: segment.path.map((p) => ({ ...p, z: p.z * scale + level })),
  })),
});

// Smoothing is the slow part of building a line's tracks, and is linear,
// so it's done once per geometry and the level and relief applied after.
const smoothed = new WeakMap<TransitLineGeometry, TransitLineGeometry>();
function smoothOnce(geometry: TransitLineGeometry) {
  let smooth = smoothed.get(geometry);
  if (!smooth) smoothed.set(geometry, (smooth = smoothLineGeometry(geometry)));
  return smooth;
}

function trackLine({ track }: LineTrack): Line2 {
  const points = track.points.flatMap((p) => toScene(p, 0.3).toArray());
  const lineGeometry = new LineGeometry();
  lineGeometry.setPositions(points);
  const line = new Line2(lineGeometry, routeMaterial);
  line.computeLineDistances();
  return line;
}

function buildRoutes() {
  for (const child of [...route.children]) {
    route.remove(child);
    child.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      node.geometry.dispose();
      // Line2 is a Mesh too, but its material is the shared routeMaterial.
      if (node.material !== routeMaterial) node.material.dispose();
    });
  }
  views.clear();
  if (!state) return;
  state.transitLines.forEach((line) => {
    const geometry = state!.transitLineGeometries.find(
      (g) => g.line_id === line.id,
    );
    if (!geometry) return;
    const level = LAKE_LEVEL;
    const smooth = lowered(smoothOnce(geometry), level, relief());
    const tracks = {
      inStopOrder: createLineTrack(
        offsetLineGeometry(smooth, TRACK_SPACING / 2),
      ),
      reverse: createLineTrack(offsetLineGeometry(smooth, -TRACK_SPACING / 2)),
    };
    views.set(line.id, { geometry, level, tracks, lowest: lowestOf(smooth) });
    const group = new THREE.Group();
    group.name = `${line.name} tracks`;
    group.add(
      trackLine(tracks.inStopOrder),
      trackLine(tracks.reverse),
      platforms(line, [
        { side: 1, lineTrack: tracks.inStopOrder },
        { side: -1, lineTrack: tracks.reverse },
      ]),
    );
    route.add(group);
  });
  // The backdrop under the lowest rail (below the lake under downtown).
  const lowest = Math.min(LAKE_LEVEL, ...[...views.values()].map((v) => v.lowest));
  ground.position.y = lowest - 1;
}

function platforms(
  line: TransitLine,
  sides: Array<{ side: 1 | -1; lineTrack: LineTrack }>,
) {
  const positions: number[] = [];
  const quad = (
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    d: THREE.Vector3,
  ) =>
    positions.push(
      ...a.toArray(),
      ...b.toArray(),
      ...c.toArray(),
      ...a.toArray(),
      ...c.toArray(),
      ...d.toArray(),
    );
  const height =
    line.mode === "streetcar" ? STREETCAR_PLATFORM_HEIGHT : PLATFORM_HEIGHT;
  for (const { side, lineTrack } of sides) {
    for (const station of stationDistances(lineTrack)) {
      const edges = platformEdges(
        lineTrack.track,
        station,
        fleetFor(line).length,
        side * PLATFORM_GAP,
        side * (PLATFORM_GAP + PLATFORM_WIDTH),
      ).map(({ inner, outer }) => ({
        topInner: toScene(inner, height),
        topOuter: toScene(outer, height),
        bottomInner: toScene(inner),
        bottomOuter: toScene(outer),
      }));
      edges.slice(1).forEach((b, i) => {
        const a = edges[i];
        quad(a.topInner, a.topOuter, b.topOuter, b.topInner);
        quad(a.bottomInner, a.topInner, b.topInner, b.bottomInner);
        quad(a.topOuter, a.bottomOuter, b.bottomOuter, b.topOuter);
      });
      for (const end of [edges[0], edges.at(-1)!]) {
        quad(end.bottomInner, end.bottomOuter, end.topOuter, end.topInner);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshLambertMaterial({
      color: line.color,
      side: THREE.DoubleSide,
    }),
  );
  mesh.name = `${line.name} platforms`;
  return mesh;
}

const box = new THREE.Box3();
function frameRoute() {
  if (!route.children.length) return;
  box.setFromObject(route);
  const centre = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3()).length();
  controls.target.copy(centre);
  camera.position
    .copy(centre)
    .add(new THREE.Vector3(0, size * 0.8, size * 0.5));
  controls.update();
}

function receiveState(next: State) {
  state = next;
  buildRoutes();
  syncFollowOptions();
  if (followSelect.value === "") frameRoute();
  else snapToFollowed = true;
}

const shortId = (vehicle: TransitVehicle) =>
  vehicle.id.split(":").at(-1) ?? vehicle.id;

function syncFollowOptions() {
  const lines = state?.transitLines ?? [];
  const ids = lines.flatMap((l) => l.vehicles.map((v) => v.id));
  const current = [...followSelect.options].slice(1).map((o) => o.value);
  if (current.join() === ids.join()) return;
  const selected = followSelect.value;
  followSelect.replaceChildren(
    new Option("Overview (all lines)", ""),
    ...lines.map((l) => {
      const group = document.createElement("optgroup");
      group.label = l.name;
      group.append(...l.vehicles.map((v) => new Option(shortId(v), v.id)));
      return group;
    }),
  );
  followSelect.value = ids.includes(selected) ? selected : (ids[0] ?? "");
}

function connect() {
  const socket = new WebSocket(url);
  socket.addEventListener("open", () => (connected = true));
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data)) as ServerMessage;
    lastTickAt = performance.now();
    if (message.kind === "state") {
      receiveState(message.state);
      return;
    }
    received++;
    if (!state) return;
    state.transitLines = message.transitLines;
    syncFollowOptions();
  });
  socket.addEventListener("close", () => {
    connected = false;
    setTimeout(connect, 1000);
  });
}

setInterval(() => {
  statusEl.textContent = connected
    ? `Connected · ${received} ticks/s · ${state?.transitLines.map((l) => `Line ${l.short_name}: ${l.vehicles.length}`).join(", ") ?? 0} trains`
    : `Disconnected from ${url}, retrying…`;
  statusEl.className = connected ? "ok" : "error";
  received = 0;
}, 1000);

const matrix = new THREE.Matrix4();
const anchorOffset = new THREE.Matrix4();
const rotation = new THREE.Quaternion();
const pitched = new THREE.Quaternion();
const up = new THREE.Vector3(0, 1, 0);
// A car's own across axis: pitching about it lifts its nose (+x).
const across = new THREE.Vector3(0, 0, 1);
const unitScale = new THREE.Vector3(1, 1, 1);

interface Placed {
  fleet: TrainFleet;
  position: THREE.Vector3;
  yaw: number;
  poses: CarPose[];
  doors: number;
}

const yawOf = (heading: { x: number; y: number }) =>
  Math.atan2(heading.y, heading.x);

function place(
  line: TransitLine,
  vehicle: TransitVehicle,
  sinceTick: number,
): Placed | undefined {
  const view = views.get(line.id);
  if (!view) return undefined;
  const { geometry, tracks } = view;
  const forward = vehicleTrackPosition(geometry, tracks.inStopOrder, vehicle);
  if (!forward) return undefined;
  const lineTrack =
    forward.direction === 1 ? tracks.inStopOrder : tracks.reverse;
  const at =
    forward.direction === 1
      ? forward
      : vehicleTrackPosition(geometry, lineTrack, vehicle)!;
  const moving = vehicle.stop_time_remaining <= 0;
  const ahead = moving
    ? Math.min(vehicle.velocity * sinceTick, at.remaining)
    : 0;
  const centre = at.distance + at.direction * ahead;
  const fleet = fleetFor(line);
  const poses = articulate(lineTrack.track, centre, at.direction, fleet.cars);
  return {
    fleet,
    position: toScene(trackPoint(lineTrack.track, centre)),
    yaw: yawOf(poses[Math.floor(poses.length / 2)].heading),
    poses,
    doors: doorOpening(
      vehicle.stop_time_remaining > 0
        ? Math.max(0, vehicle.stop_time_remaining - sinceTick)
        : 0,
      line.vehicle_spec.stop_time,
    ),
  };
}

function setCarMatrices(fleet: TrainFleet, train: number, poses: CarPose[]) {
  poses.forEach((pose, car) => {
    // Turned to its heading, then tipped to the grade it's on.
    rotation
      .setFromAxisAngle(up, yawOf(pose.heading))
      .multiply(pitched.setFromAxisAngle(across, pose.pitch));
    matrix.compose(toScene(pose.point), rotation, unitScale);
    anchorOffset.makeTranslation(-carAnchor(fleet.cars[car]), 0, 0);
    matrix.multiply(anchorOffset);
    fleet.setCarMatrix(train, car, matrix);
  });
}

let snapToFollowed = true;
const lastFollowed = new THREE.Vector3();
followSelect.addEventListener("change", () => {
  snapToFollowed = true;
  if (followSelect.value === "") frameRoute();
});

function describe(line: TransitLine, vehicle: TransitVehicle, doors: number) {
  const where =
    vehicle.stop_time_remaining > 0
      ? `stopped at ${vehicle.current_station}, leaving in ${vehicle.stop_time_remaining.toFixed(0)} s`
      : `${vehicle.current_station} → ${vehicle.next_station}, ${(vehicle.value * 100).toFixed(0)}%`;
  const doorState =
    doors >= 1
      ? "doors open"
      : doors > 0
        ? `doors ${(doors * 100).toFixed(0)}% open`
        : "doors closed";
  return `Line ${line.short_name} ${shortId(vehicle)} ${vehicle.direction} · ${where} · ${(vehicle.velocity * 3.6).toFixed(0)} km/h · ${doorState}`;
}

function updateTrains() {
  const sinceTick = Math.min(
    (performance.now() - lastTickAt) / 1000,
    2 / TICKS_PER_SECOND,
  );
  const counts = new Map(fleets.map((f) => [f, 0]));
  let followed: Placed | undefined;
  for (const line of state?.transitLines ?? []) {
    for (const vehicle of line.vehicles) {
      const placed = place(line, vehicle, sinceTick);
      if (!placed) continue;
      const train = counts.get(placed.fleet)!;
      if (train >= MAX_TRAINS) continue;
      counts.set(placed.fleet, train + 1);
      placed.fleet.setDoors(train, placed.doors, 0);
      setCarMatrices(placed.fleet, train, placed.poses);
      if (vehicle.id === followSelect.value) {
        followed = placed;
        infoEl.textContent = describe(line, vehicle, placed.doors);
      }
    }
  }
  for (const [fleet, count] of counts) {
    fleet.setCount(count);
    fleet.commit();
  }

  if (!followed) {
    if (followSelect.value === "") infoEl.textContent = "";
    return;
  }
  if (snapToFollowed) {
    snapToFollowed = false;
    controls.target.copy(followed.position);
    const behind = new THREE.Vector3(
      -Math.cos(followed.yaw),
      0,
      Math.sin(followed.yaw),
    );
    camera.position
      .copy(followed.position)
      .addScaledVector(behind, followed.fleet.length * 0.9)
      .add(new THREE.Vector3(0, 45, 0))
      .addScaledVector(new THREE.Vector3(behind.z, 0, -behind.x), 60);
  } else {
    const delta = followed.position.clone().sub(lastFollowed);
    controls.target.add(delta);
    camera.position.add(delta);
  }
  lastFollowed.copy(followed.position);
}

renderer.setAnimationLoop(() => {
  updateTrains();
  controls.update();
  renderer.render(scene, camera);
});

connect();

Object.assign(window, {
  scene,
  camera,
  controls,
  fleets,
  terrain: () => terrain,
  debug: () => ({ state, views, place }),
});
