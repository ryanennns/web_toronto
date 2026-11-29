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
import {
  BOX_FLOOR,
  LRT_BORE,
  SUBWAY_BORE,
  planTunnels,
  type TunnelPlan,
} from "./tunnel-plan.ts";
import { TUNNEL_MATERIALS, buildTunnels } from "./tunnels.ts";
import { loadStreets, type StreetLayer } from "./streets.ts";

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

let routesReady = false;
// The terrain loads alongside the trains, and the scene runs without it.
const terrainControls = document.querySelector<HTMLFieldSetElement>("#terrain-controls")!;
const terrainShow = document.querySelector<HTMLInputElement>("#terrain-show")!;
const terrainOpacity = document.querySelector<HTMLInputElement>("#terrain-opacity")!;
const terrainRelief = document.querySelector<HTMLInputElement>("#terrain-relief")!;
const terrainReliefValue = document.querySelector<HTMLOutputElement>("#terrain-relief-value")!;
const terrainStatus = document.querySelector<HTMLElement>("#terrain-status")!;
const tunnelsShow = document.querySelector<HTMLInputElement>("#tunnels-show")!;
const streetsShow = document.querySelector<HTMLInputElement>("#streets-show")!;
const streetsStatus = document.querySelector<HTMLElement>("#streets-status")!;
let terrain: TerrainCover | undefined;
// Toronto's streets, draped on the terrain once it's there.
let streets: StreetLayer | undefined;
streetsShow.addEventListener("input", () => streets?.setVisible(streetsShow.checked));
// Each line's tunnels, shown or hidden together.
const tunnelGroups: THREE.Object3D[] = [];
tunnelsShow.addEventListener("input", () => {
  for (const group of tunnelGroups) group.visible = tunnelsShow.checked;
});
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
terrainRelief.addEventListener("change", () => routesReady && buildRoutes());
loadTerrain(import.meta.env.BASE_URL, renderer).then(
  (cover) => {
    terrain = cover;
    scene.add(cover.object);
    document.querySelector("#terrain-attribution")!.textContent = cover.attribution;
    terrainControls.disabled = false;
    syncTerrain();
    // The tunnels' mouths are where the bores leave the ground. (The routes
    // may not be set up yet: the trains are still loading.)
    if (routesReady) buildRoutes();
    loadStreets(import.meta.env.BASE_URL, cover.grid, (x, z) => cover.heightAt(x, -z)).then(
      (layer) => {
        streets = layer;
        layer.setVisible(streetsShow.checked);
        // On the cover's mesh, so they rise and float with its relief.
        cover.object.add(layer.object);
        document.querySelector("#streets-attribution")!.textContent = layer.attribution;
        const total = Object.values(layer.counts).reduce((a, b) => a + b, 0);
        streetsStatus.textContent = `${Math.round(total / 1000)}k pieces`;
      },
      (error) => {
        console.error(error);
        streetsStatus.textContent = `failed to load: ${error}`;
      },
    );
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

// A subway's or Line 5's tunnels (tunnel-plan.ts), at relief 1 and so
// planned once per geometry, and again once the terrain's there to find
// the mouths on.
const plans = new WeakMap<
  TransitLineGeometry,
  { terrain: TerrainCover | undefined; plan: TunnelPlan }
>();
function planFor(line: TransitLine, geometry: TransitLineGeometry) {
  if (!geometry.runs_in) return undefined;
  const cached = plans.get(geometry);
  if (cached && cached.terrain === terrain) return cached.plan;
  const cover = terrain;
  const plan = planTunnels({
    centre: smoothOnce(geometry),
    raw: geometry,
    runsIn: geometry.runs_in,
    // The ground as the terrain has it, not as it's been raised over
    // the tunnels, which is from these plans.
    ground: cover ? (x, y) => cover.heightAt(x, y, "ground") : undefined,
    raised: cover ? (raise) => cover.raised(raise) : undefined,
    sink: terrainSink(1),
    bore: line.mode === "light_rail" ? LRT_BORE : SUBWAY_BORE,
    openSpacing: TRACK_SPACING,
    platformLength: fleetFor(line).length,
    platformReach: PLATFORM_GAP + PLATFORM_WIDTH,
  });
  plans.set(geometry, { terrain, plan });
  return plan;
}
// The plans the terrain was last reshaped for.
let reshapedFor: TunnelPlan[] = [];

function buildRoutes() {
  for (const child of [...route.children]) {
    route.remove(child);
    child.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      node.geometry.dispose();
      // Line2 is a Mesh too, but its material is the shared routeMaterial,
      // and the tunnels share theirs.
      if (node.material !== routeMaterial && !TUNNEL_MATERIALS.has(node.material))
        node.material.dispose();
    });
  }
  views.clear();
  tunnelGroups.length = 0;
  if (!state) return;
  const lines = state.transitLines.flatMap((line) => {
    const geometry = state!.transitLineGeometries.find(
      (g) => g.line_id === line.id,
    );
    return geometry ? [{ line, geometry, plan: planFor(line, geometry) }] : [];
  });
  // The terrain cover over the tunnels and out of their open cuts.
  const current = lines.flatMap((l) => (l.plan ? [l.plan] : []));
  if (
    terrain &&
    (current.length !== reshapedFor.length || current.some((p, i) => p !== reshapedFor[i]))
  ) {
    terrain.reshape(
      current.flatMap((p) => p.raise),
      current.flatMap((p) => p.cuts),
    );
    reshapedFor = current;
    // The streets follow the cover where it's been raised.
    streets?.drape();
  }
  const scale = relief();
  // The cover's scene y, as it's drawn at this relief.
  const cover = (x: number, y: number) =>
    terrain ? terrain.heightAt(x, y) * scale + terrainFloat(scale) : NaN;

  for (const { line, geometry, plan } of lines) {
    const level = LAKE_LEVEL;
    const smooth = lowered(smoothOnce(geometry), level, scale);
    // A bore's spacing apart underground, closer in the open.
    const half = plan ? plan.halfSpacing : () => TRACK_SPACING / 2;
    const tracks = {
      inStopOrder: createLineTrack(offsetLineGeometry(smooth, half)),
      reverse: createLineTrack(offsetLineGeometry(smooth, (s) => -half(s))),
    };
    views.set(line.id, { geometry, level, tracks, lowest: lowestOf(smooth) });
    const group = new THREE.Group();
    group.name = `${line.name} tracks`;
    // In a station box, its platforms stand on the box's floor.
    const boxed = new Set(plan?.stations.map((b) => b.index));
    group.add(
      trackLine(tracks.inStopOrder),
      trackLine(tracks.reverse),
      platforms(
        line,
        [
          { side: 1, lineTrack: tracks.inStopOrder },
          { side: -1, lineTrack: tracks.reverse },
        ],
        (stop) => (boxed.has(stop) ? BOX_FLOOR : 0),
      ),
    );
    if (plan) {
      const tunnels = buildTunnels({ plan, centre: smooth, cover });
      tunnels.name = `${line.name} tunnels`;
      tunnels.visible = tunnelsShow.checked;
      tunnelGroups.push(tunnels);
      group.add(tunnels);
    }
    route.add(group);
  }
  // The backdrop under the lowest rail (below the lake under downtown), and
  // the tunnels' floors.
  const lowest = Math.min(LAKE_LEVEL, ...[...views.values()].map((v) => v.lowest));
  ground.position.y = lowest - 3;
}

function platforms(
  line: TransitLine,
  sides: Array<{ side: 1 | -1; lineTrack: LineTrack }>,
  // How far under the rail each stop's platforms reach down.
  depth: (stop: number) => number = () => 0,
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
    for (const [stop, station] of stationDistances(lineTrack).entries()) {
      const below = -depth(stop);
      const edges = platformEdges(
        lineTrack.track,
        station,
        fleetFor(line).length,
        side * PLATFORM_GAP,
        side * (PLATFORM_GAP + PLATFORM_WIDTH),
      ).map(({ inner, outer }) => ({
        topInner: toScene(inner, height),
        topOuter: toScene(outer, height),
        bottomInner: toScene(inner, below),
        bottomOuter: toScene(outer, below),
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
  streets?.update(camera.position.distanceTo(controls.target));
  renderer.render(scene, camera);
});

routesReady = true;
connect();

Object.assign(window, {
  scene,
  camera,
  controls,
  fleets,
  terrain: () => terrain,
  streets: () => streets,
  debug: () => ({
    state,
    views,
    place,
    tunnels: new Map(
      (state?.transitLineGeometries ?? []).flatMap((g) => {
        const plan = plans.get(g)?.plan;
        return plan ? [[g.line_id, plan] as const] : [];
      }),
    ),
  }),
});
