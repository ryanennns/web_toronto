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
import { loadTrainFleet } from "./train-model.ts";
import { ROCKET_CARS, carAnchor } from "./rocket-layout.ts";
import { doorOpening } from "./doors.ts";

const lineId = "ttc-line-1";
const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/line`;
const MAX_TRAINS = 256;
const TRACK_SPACING = 4.5;
const PLATFORM_GAP = 1.6;
const PLATFORM_WIDTH = 4;
const PLATFORM_HEIGHT = 1.11;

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
const platformMaterial = new THREE.MeshLambertMaterial({
  color: "#f5c400",
  side: THREE.DoubleSide,
});
const route = new THREE.Group();
route.name = "Line 1 tracks";
scene.add(route);

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  routeMaterial.resolution.set(window.innerWidth, window.innerHeight);
});

const fleet = await loadTrainFleet(
  `${import.meta.env.BASE_URL}ttc_rocket.glb`,
  MAX_TRAINS,
);
scene.add(fleet.object);

let state: State | undefined;
let line: TransitLine | undefined;
let geometry: TransitLineGeometry | undefined;
let lastTickAt = performance.now();
let connected = false;
let received = 0;

let tracks: { inStopOrder: LineTrack; reverse: LineTrack } | undefined;

function trackLine({ track }: LineTrack): Line2 {
  const points = track.points.flatMap((p) => toScene(p, 0.3).toArray());
  const lineGeometry = new LineGeometry();
  lineGeometry.setPositions(points);
  const line = new Line2(lineGeometry, routeMaterial);
  line.computeLineDistances();
  return line;
}

function buildRoute() {
  for (const child of [...route.children]) {
    route.remove(child);
    (child as Line2).geometry.dispose();
  }
  if (!geometry) {
    tracks = undefined;
    return;
  }
  const smooth = smoothLineGeometry(geometry);
  tracks = {
    inStopOrder: createLineTrack(offsetLineGeometry(smooth, TRACK_SPACING / 2)),
    reverse: createLineTrack(offsetLineGeometry(smooth, -TRACK_SPACING / 2)),
  };
  route.add(
    trackLine(tracks.inStopOrder),
    trackLine(tracks.reverse),
    platforms([
      { side: 1, lineTrack: tracks.inStopOrder },
      { side: -1, lineTrack: tracks.reverse },
    ]),
  );
}

function platforms(sides: Array<{ side: 1 | -1; lineTrack: LineTrack }>) {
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
  for (const { side, lineTrack } of sides) {
    for (const station of stationDistances(lineTrack)) {
      const edges = platformEdges(
        lineTrack.track,
        station,
        fleet.length,
        side * PLATFORM_GAP,
        side * (PLATFORM_GAP + PLATFORM_WIDTH),
      ).map(({ inner, outer }) => ({
        topInner: toScene(inner, PLATFORM_HEIGHT),
        topOuter: toScene(outer, PLATFORM_HEIGHT),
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
  const mesh = new THREE.Mesh(geometry, platformMaterial);
  mesh.name = "Line 1 platforms";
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
  line = state.transitLines.find((l) => l.id === lineId);
  geometry = state.transitLineGeometries.find((g) => g.line_id === lineId);
  buildRoute();
  syncFollowOptions();
  if (followSelect.value === "") frameRoute();
  else snapToFollowed = true;
}

const shortId = (vehicle: TransitVehicle) =>
  vehicle.id.split(":").at(-1) ?? vehicle.id;

function syncFollowOptions() {
  const ids = line?.vehicles.map((v) => v.id) ?? [];
  const current = [...followSelect.options].slice(1).map((o) => o.value);
  if (current.join() === ids.join()) return;
  const selected = followSelect.value;
  followSelect.replaceChildren(
    new Option("Overview (whole line)", ""),
    ...(line?.vehicles ?? []).map((v) => new Option(shortId(v), v.id)),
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
    line = state.transitLines.find((l) => l.id === lineId);
    syncFollowOptions();
  });
  socket.addEventListener("close", () => {
    connected = false;
    setTimeout(connect, 1000);
  });
}

setInterval(() => {
  statusEl.textContent = connected
    ? `Connected · ${received} ticks/s · ${line?.vehicles.length ?? 0} trains`
    : `Disconnected from ${url}, retrying…`;
  statusEl.className = connected ? "ok" : "error";
  received = 0;
}, 1000);

const matrix = new THREE.Matrix4();
const anchorOffset = new THREE.Matrix4();
const rotation = new THREE.Quaternion();
const up = new THREE.Vector3(0, 1, 0);
const unitScale = new THREE.Vector3(1, 1, 1);

interface Placed {
  position: THREE.Vector3;
  yaw: number;
  poses: CarPose[];
  doors: number;
}

const yawOf = (heading: { x: number; y: number }) =>
  Math.atan2(heading.y, heading.x);

function place(vehicle: TransitVehicle, sinceTick: number): Placed | undefined {
  if (!geometry || !tracks) return undefined;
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
  const poses = articulate(lineTrack.track, centre, at.direction, ROCKET_CARS);
  return {
    position: toScene(trackPoint(lineTrack.track, centre)),
    yaw: yawOf(poses[Math.floor(poses.length / 2)].heading),
    poses,
    doors: doorOpening(
      vehicle.stop_time_remaining > 0
        ? Math.max(0, vehicle.stop_time_remaining - sinceTick)
        : 0,
      line?.vehicle_spec.stop_time ?? 0,
    ),
  };
}

function setCarMatrices(train: number, poses: CarPose[]) {
  poses.forEach((pose, car) => {
    rotation.setFromAxisAngle(up, yawOf(pose.heading));
    matrix.compose(toScene(pose.point), rotation, unitScale);
    anchorOffset.makeTranslation(-carAnchor(ROCKET_CARS[car]), 0, 0);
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

function describe(vehicle: TransitVehicle, doors: number) {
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
  return `${shortId(vehicle)} ${vehicle.direction} · ${where} · ${(vehicle.velocity * 3.6).toFixed(0)} km/h · ${doorState}`;
}

function updateTrains() {
  const vehicles = line?.vehicles ?? [];
  const sinceTick = Math.min(
    (performance.now() - lastTickAt) / 1000,
    2 / TICKS_PER_SECOND,
  );
  let count = 0;
  let followed: Placed | undefined;
  for (const vehicle of vehicles) {
    const placed = place(vehicle, sinceTick);
    if (!placed) continue;
    fleet.setDoors(count, placed.doors, 0);
    setCarMatrices(count++, placed.poses);
    if (vehicle.id === followSelect.value) {
      followed = placed;
      infoEl.textContent = describe(vehicle, placed.doors);
    }
  }
  fleet.setCount(count);
  fleet.commit();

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
      .addScaledVector(behind, fleet.length * 0.9)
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
  fleet,
  debug: () => ({ state, line, tracks, place }),
});
