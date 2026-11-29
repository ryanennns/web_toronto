import * as THREE from "three";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { decodeStreets, type StreetClass, type StreetsMeta } from "../common/streets.ts";
import { drapeHeights, drapeSegments, type MeshGrid } from "./street-mesh.ts";

// Toronto's streets (common/streets.ts, from the City's Toronto Centreline)
// draped on the terrain cover, over it: a child of its mesh, so they rise
// and float with its relief. Widths are in pixels, by class, and the lesser
// classes fade out as the camera pulls back, as on a web map.

const STYLE: Record<StreetClass, { color: string; width: number; casing?: string; until: number }> = {
  // until: the camera distance (metres from what it's looking at) past
  // which the class is gone; it fades in over the last 40% of it.
  expressway: { color: "#e8833a", width: 3.2, casing: "#7a3d12", until: Infinity },
  major: { color: "#f6c945", width: 2.6, casing: "#7a6114", until: Infinity },
  minor: { color: "#fbe58d", width: 2, casing: "#7d7148", until: 60_000 },
  collector: { color: "#ffffff", width: 1.6, casing: "#6f6f6f", until: 25_000 },
  local: { color: "#ffffff", width: 1.2, until: 9_000 },
  laneway: { color: "#eeeeee", width: 0.8, until: 3_000 },
};
// Lifted this far over the cover (before its relief), against z-fighting
// with the cuts' walls and the like; the cover writes no depth itself.
const LIFT = 0.3;
// Casings go before this camera distance, fading in over its last 40%:
// further out, a street's a pixel or two and its casing would swamp it.
const CASING_UNTIL = 20_000;

export interface StreetLayer {
  object: THREE.Group;
  attribution: string;
  // Re-drapes the streets, after the cover's been reshaped.
  drape(): void;
  setVisible(visible: boolean): void;
  // Fades the classes for a camera this far from what it's looking at.
  update(distance: number): void;
  // Each class's segments, after draping (for the HUD and tests).
  counts: Record<StreetClass, number>;
}

export async function loadStreets(
  base: string,
  grid: MeshGrid,
  // The cover's height at scene (x, z), in its mesh's units.
  heightAt: (x: number, z: number) => number,
): Promise<StreetLayer> {
  const [meta, bytes] = await Promise.all([
    fetch(`${base}streets.json`).then((r) => r.json() as Promise<StreetsMeta>),
    fetch(`${base}streets.bin`).then(async (r) => new Uint8Array(await r.arrayBuffer())),
  ]);
  const streets = decodeStreets(meta, bytes);
  const group = new THREE.Group();
  group.name = "Streets";
  const layers = streets.classes.map(({ name, polylines }, rank) => {
    const style = STYLE[name];
    const flat = drapeSegments(polylines, grid);
    const draped = new Float32Array(flat.length);
    const passes = [
      ...(style.casing ? [{ color: style.casing, width: style.width + 1.6, order: 2 }] : []),
      { color: style.color, width: style.width, order: 3 },
    ].map(({ color, width, order }) => {
      const casing = order === 2;
      const material = new LineMaterial({
        color,
        linewidth: width,
        transparent: true,
        // A casing is at the same depth as its fill: it mustn't hide it.
        depthWrite: !casing,
      });
      const geometry = new LineSegmentsGeometry();
      const lines = new LineSegments2(geometry, material);
      lines.name = `${name} streets${order === 2 ? " (casing)" : ""}`;
      // Over the cover, which is drawn at 1; the bigger classes over the
      // smaller, casings under every fill.
      lines.renderOrder = order + (STREET_ORDER - rank) / 100;
      group.add(lines);
      return { material, geometry, lines, casing };
    });
    return { name, style, flat, draped, passes };
  });
  const resolution = new THREE.Vector2(window.innerWidth, window.innerHeight);
  window.addEventListener("resize", () => {
    resolution.set(window.innerWidth, window.innerHeight);
    for (const l of layers) for (const p of l.passes) p.material.resolution.copy(resolution);
  });

  const layer: StreetLayer = {
    object: group,
    attribution: `Streets: ${meta.source} (${meta.fetched}). ${meta.attribution}`,
    counts: Object.fromEntries(layers.map((l) => [l.name, l.flat.length / 6])) as Record<StreetClass, number>,
    drape() {
      for (const l of layers) {
        l.draped.set(l.flat);
        drapeHeights(l.draped, heightAt, LIFT);
        for (const p of l.passes) {
          p.geometry.setPositions(l.draped);
          p.material.resolution.copy(resolution);
        }
      }
    },
    setVisible(visible) {
      group.visible = visible;
    },
    update(distance) {
      const fade = (until: number) =>
        until === Infinity ? 1 : Math.min(1, Math.max(0, (until - distance) / (until * 0.4)));
      for (const l of layers) {
        const opacity = fade(l.style.until);
        for (const p of l.passes) {
          p.material.opacity = p.casing ? Math.min(opacity, fade(CASING_UNTIL)) : opacity;
          p.lines.visible = p.material.opacity > 0;
        }
      }
    },
  };
  layer.drape();
  return layer;
}

const STREET_ORDER = 6;
