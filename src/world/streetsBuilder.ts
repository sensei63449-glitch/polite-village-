import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { WorldMaterialBank } from '../engine/materials';
import { createPRNG, fbm2D } from '../engine/prng';
import {
  WALL_INNER_APOTHEM,
  placeOnGround,
  registerSolidFootprint,
} from '../engine/spatialLock';
import type { BuildingFrontageAnchor } from './townBlocksBuilder';
import type { PotteryCartState } from '../types/world';
import {
  CITY_STREET_STYLES,
  sampleCityStreetProfile,
  type CityStreetStyle,
} from './roadProfile';

/**
 * Pass 3 — Street Micro-Detail, Cambered Roads & Curbs, Market Square, Hero Pottery Cart,
 * Story Clues & Warm 2800K Wall Gaslamps (< 40 total added draw calls!).
 *
 * Safeguards strictly locked:
 * - Safeguard #1 (Zero Z-Fighting): Cambered roadbed edges y = +0.025m, crown y = +0.145m,
 *   concentric Market pavers y = +0.042m..+0.095m, raised beveled stone curbs topping at y = +0.185m.
 * - Safeguard #2 (Nearest-8 Gaslamp Pool): Exports exact GaslampAnchor[] for WorldEngine's
 *   shadowless, distance-faded 8-light pool; additive mist halos tagged excludeFromGlbExport = true.
 * - Safeguard #3 (Hero Pottery Cart): Parked cleanly along the right-hand (+Z South) gutter/curb
 *   near the West Archway Bridge (x = -63.5, z = +3.45), keeping the Main Avenue lane clear!
 */

export interface GaslampAnchor {
  id: string;
  x: number;
  y: number;
  z: number;
}

export interface StreetsPass3BuildResult {
  streetsGroup: THREE.Group;
  gaslampAnchors: GaslampAnchor[];
  setPotteryCartState: (state: PotteryCartState) => void;
}

const ROAD_EDGE_Y = 0.025;
const ROAD_CROWN_DELTA = 0.12; // Center crown reaches y = +0.145m
const CURB_TOP_Y = 0.185;

function normalizeForMerge(
  raw: THREE.BufferGeometry,
  withColor = false,
  withRoadProfile = false,
): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) {
    const count = g.attributes.position.count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  if (withColor && !g.attributes.color) {
    const count = g.attributes.position.count;
    const cols = new Float32Array(count * 3).fill(1.0);
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  }
  if (withRoadProfile && !g.attributes.aRoadProfile) {
    const count = g.attributes.position.count;
    const prof = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      prof[i * 4] = 0.5;
      prof[i * 4 + 1] = 0.2;
      prof[i * 4 + 2] = 0.35;
      prof[i * 4 + 3] = 0.0;
    }
    g.setAttribute('aRoadProfile', new THREE.BufferAttribute(prof, 4));
  }
  for (const key of Object.keys(g.attributes)) {
    if (
      key !== 'position' &&
      key !== 'normal' &&
      key !== 'uv' &&
      (!withColor || key !== 'color') &&
      (!withRoadProfile || key !== 'aRoadProfile')
    ) {
      g.deleteAttribute(key);
    }
  }
  return g;
}

function appendTransformed(
  bucket: THREE.BufferGeometry[],
  raw: THREE.BufferGeometry,
  tx = 0,
  ty = 0,
  tz = 0,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = 1,
  sz = 1,
  withColor = false,
): void {
  const g = normalizeForMerge(raw, withColor);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ'));
  m.compose(new THREE.Vector3(tx, ty, tz), q, new THREE.Vector3(sx, sy, sz));
  g.applyMatrix4(m);
  bucket.push(g);
  raw.dispose();
}

/**
 * Generates a cambered cobblestone street strip with world-space non-repeating organic
 * damp/puddle vertex-color variation (eliminating any repeating square pattern!).
 */
function createCamberedRoadGeometry(
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  width: number,
  lengthSegs: number,
  crossSegs = 10,
  crownDelta = ROAD_CROWN_DELTA,
  style: CityStreetStyle = CITY_STREET_STYLES.main_ave,
): THREE.BufferGeometry {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const totalLen = Math.hypot(dx, dz) || 1;
  const tx = dx / totalLen;
  const tz = dz / totalLen;
  const nx = -tz;
  const nz = tx;

  const rows = lengthSegs + 1;
  const cols = crossSegs + 1;
  const positions = new Float32Array(rows * cols * 3);
  const uvs = new Float32Array(rows * cols * 2);
  const colors = new Float32Array(rows * cols * 3);
  const roadProfiles = new Float32Array(rows * cols * 4);
  const indices: number[] = [];

  for (let i = 0; i < rows; i++) {
    const t = i / lengthSegs;
    const cx = x0 + dx * t;
    const cz = z0 + dz * t;
    const distAlong = t * totalLen;

    for (let j = 0; j < cols; j++) {
      const u = j / crossSegs; // 0..1 across road width
      const lat = (u - 0.5) * width;
      const wx = cx + nx * lat;
      const wz = cz + nz * lat;

      const edgeNorm = (u - 0.5) * 2.0; // -1..+1
      const prof = sampleCityStreetProfile(wx, wz, u, ROAD_EDGE_Y, crownDelta, style);

      const idx = i * cols + j;
      positions[idx * 3] = wx;
      positions[idx * 3 + 1] = prof.wy;
      positions[idx * 3 + 2] = wz;

      // Stretch tile V over ~11m per repeat so cobbles stay crisp while world-space mud/puddle profiles break all repetition
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = distAlong / 11.2;

      roadProfiles[idx * 4] = u;
      roadProfiles[idx * 4 + 1] = prof.rutWeight;
      roadProfiles[idx * 4 + 2] = prof.mudPocket;
      roadProfiles[idx * 4 + 3] = style.archetypeId;

      // Multi-octave non-repeating world-space dampness, muddy ruts & per-street patina modulation
      const macroDamp = fbm2D(wx * 0.048 + 11.3, wz * 0.048 + 4.7, 4, 8801);
      const midVar = fbm2D(wx * 0.13 - 2.1, wz * 0.13 + 7.9, 3, 3313);
      const gutterDark = Math.pow(Math.abs(edgeNorm), 2.0) * 0.16;
      const mudDark = prof.mudPocket * 0.18;
      const shade = Math.max(
        0.58,
        Math.min(1.06, 0.95 + (macroDamp - 0.5) * 0.24 + (midVar - 0.5) * 0.12 - gutterDark - mudDark),
      );
      const warmMudBias = prof.mudPocket * 0.08;
      colors[idx * 3] = Math.min(1.0, shade * (1.0 + warmMudBias));
      colors[idx * 3 + 1] = shade * (0.99 - warmMudBias * 0.25);
      colors[idx * 3 + 2] = shade * (0.99 - warmMudBias * 0.85);
    }
  }

  for (let i = 0; i < lengthSegs; i++) {
    for (let j = 0; j < crossSegs; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = (i + 1) * cols + j;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aRoadProfile', new THREE.BufferAttribute(roadProfiles, 4));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds all cambered cobblestone street beds (Main Ave, Gate Plaza, 6 radial spokes) merged into 1 mesh.
 * Each street type carries a distinct archetype (heavy wagon ruts, shaded mossy lanes, muddy back-alleys, churned gate plaza).
 */
function buildCamberedRoadNetwork(materials: WorldMaterialBank): THREE.Mesh {
  const buckets: THREE.BufferGeometry[] = [];

  // 1. Main Avenue West (-152 to -27.5) & East (+27.5 to +152): exact 9.0m driving width with heavy muddy wagon tracks
  buckets.push(
    normalizeForMerge(
      createCamberedRoadGeometry(-152, 0, -27.5, 0, 9.0, 48, 10, ROAD_CROWN_DELTA, CITY_STREET_STYLES.main_ave),
      true,
      true,
    ),
  );
  buckets.push(
    normalizeForMerge(
      createCamberedRoadGeometry(27.5, 0, 152, 0, 9.0, 48, 10, ROAD_CROWN_DELTA, CITY_STREET_STYLES.main_ave),
      true,
      true,
    ),
  );

  // 2. North & South Radial Avenues (9.0m shaded mossy lanes with damp slate gutters)
  buckets.push(
    normalizeForMerge(
      createCamberedRoadGeometry(0, -148, 0, -27.5, 9.0, 40, 10, ROAD_CROWN_DELTA, CITY_STREET_STYLES.ns_lane),
      true,
      true,
    ),
  );
  buckets.push(
    normalizeForMerge(
      createCamberedRoadGeometry(0, 27.5, 0, 148, 9.0, 40, 10, ROAD_CROWN_DELTA, CITY_STREET_STYLES.ns_lane),
      true,
      true,
    ),
  );

  // 3. 4 Diagonal Radial Spokes (NE, SE, SW, NW — 6.0m older, muddier back-alleys with wide gutter puddles)
  for (const ang of [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75]) {
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    const r0 = 27.6;
    const r1 = WALL_INNER_APOTHEM - 4.5;
    buckets.push(
      normalizeForMerge(
        createCamberedRoadGeometry(
          dx * r0,
          dz * r0,
          dx * r1,
          dz * r1,
          6.0,
          34,
          8,
          0.09,
          CITY_STREET_STYLES.diagonal_alley,
        ),
        true,
        true,
      ),
    );
  }

  // 4. West Gate Plaza cambered staging court (-150 to -118, width 34m, churned wagon mud & mirror puddles)
  buckets.push(
    normalizeForMerge(
      createCamberedRoadGeometry(-150.5, 0, -118.5, 0, 34.0, 14, 12, 0.05, CITY_STREET_STYLES.gate_plaza),
      true,
      true,
    ),
  );

  const merged = mergeGeometries(buckets, false)!;
  for (const g of buckets) g.dispose();

  const mesh = new THREE.Mesh(merged, materials.streetCobbleRoad);
  mesh.name = 'CAMBERED_COBBLE_ROADBEDS';
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}

/**
 * Builds physical +0.185m raised beveled stone sidewalks & curbs lining Main Avenue,
 * N/S Avenues, Diagonal Spokes, and the Market Square perimeter ring (merged into 1 mesh).
 */
function buildRaisedSidewalksAndCurbs(materials: WorldMaterialBank): THREE.Mesh {
  const buckets: THREE.BufferGeometry[] = [];
  const curbH = CURB_TOP_Y + 0.04; // Embed -0.04m below dish, top strictly at y = +0.185m!
  const curbCenterY = CURB_TOP_Y - curbH * 0.5;

  const addCurbRun = (x0: number, z0: number, x1: number, z1: number, width: number) => {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 0.5) return;
    const yaw = Math.atan2(dx, dz);
    const cx = (x0 + x1) * 0.5;
    const cz = (z0 + z1) * 0.5;
    const geo = new RoundedBoxGeometry(width, curbH, len, 1, 0.045);
    appendTransformed(buckets, geo, cx, curbCenterY, cz, 0, yaw, 0);
  };

  // 1. Main Avenue raised 1.55m sidewalks on North (-Z) & South (+Z) from ±4.50m to ±6.05m
  // Clean breaks at the 3.4m cross-alleys (x = ±86m)!
  const mainSegments: Array<[number, number]> = [
    [-118.5, -88.0],
    [-84.4, -27.8],
    [27.8, 84.4],
    [88.0, 128.0],
  ];
  for (const [xa, xb] of mainSegments) {
    for (const side of [-1, 1]) {
      addCurbRun(xa, side * 5.28, xb, side * 5.28, 1.56);
    }
  }

  // 2. North & South Radial Avenue raised sidewalks (from ±4.50m to ±6.05m, breaking at mid-ring alley r=86m)
  const nsSegments: Array<[number, number]> = [
    [-132, -88.2],
    [-84.2, -27.8],
    [27.8, 84.2],
    [88.2, 132],
  ];
  for (const [za, zb] of nsSegments) {
    for (const side of [-1, 1]) {
      addCurbRun(side * 5.28, za, side * 5.28, zb, 1.56);
    }
  }

  // 3. Diagonal radial spoke curbs (leaving 6.0m road, 0.85m raised curb walks on each side)
  for (const ang of [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75]) {
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    const px = -dz;
    const pz = dx;
    for (const [ra, rb] of [
      [28.4, 83.8],
      [88.4, 134],
    ]) {
      for (const side of [-1, 1]) {
        const lat = side * 3.38;
        addCurbRun(
          dx * ra + px * lat,
          dz * ra + pz * lat,
          dx * rb + px * lat,
          dz * rb + pz * lat,
          0.82,
        );
      }
    }
  }

  // 4. Market Square perimeter raised curb ring segments (r = 28.0m..29.6m between the 8 radial road openings)
  const ringSegs = 8;
  for (let s = 0; s < ringSegs; s++) {
    const midAng = ((s + 0.5) * Math.PI) / 4;
    // Place 3 beveled stone curb chords spanning each sector between radial street mouths
    for (const dAng of [-0.15, 0, 0.15]) {
      const a0 = midAng + dAng - 0.075;
      const a1 = midAng + dAng + 0.075;
      const r = 28.6;
      addCurbRun(
        Math.cos(a0) * r,
        Math.sin(a0) * r,
        Math.cos(a1) * r,
        Math.sin(a1) * r,
        1.55,
      );
    }
  }

  const merged = mergeGeometries(buckets, false)!;
  for (const g of buckets) g.dispose();

  const mesh = new THREE.Mesh(merged, materials.sidewalkCurbStone);
  mesh.name = 'RAISED_SIDEWALKS_AND_CURBS';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function getMarketPaverY(x: number, z: number): number {
  const outerR = 28.6;
  const innerR = 2.6;
  const r = Math.hypot(x, z);
  const tr = Math.max(0, Math.min(1, (r - innerR) / (outerR - innerR)));
  return 0.042 + (1.0 - tr * tr) * 0.053;
}

export interface FriendlyManAnchorSpec {
  name: 'ANCHOR_MAN_STALL' | 'ANCHOR_PINO_STALL';
  position: [number, number, number];
  yawRad: number;
}

export const FRIENDLY_MAN_STALL_ORIGIN = {
  x: -8.4,
  z: 7.8,
  yawRad: Math.atan2(8.4, -7.8), // Faces North-East toward Central Pottery Well & Main Ave
} as const;

export function getFriendlyManStallAnchorSpecs(): FriendlyManAnchorSpec[] {
  const { x: sx, z: sz, yawRad } = FRIENDLY_MAN_STALL_ORIGIN;
  const cos = Math.cos(yawRad);
  const sin = Math.sin(yawRad);
  const toWorld = (lx: number, lz: number): [number, number] => [
    sx + lx * cos + lz * sin,
    sz - lx * sin + lz * cos,
  ];
  const [manX, manZ] = toWorld(0, -0.45);
  const [pinoX, pinoZ] = toWorld(0, 1.55);
  return [
    {
      name: 'ANCHOR_MAN_STALL',
      position: [Number(manX.toFixed(3)), Number(getMarketPaverY(manX, manZ).toFixed(4)), Number(manZ.toFixed(3))],
      yawRad: Number(yawRad.toFixed(4)),
    },
    {
      name: 'ANCHOR_PINO_STALL',
      position: [Number(pinoX.toFixed(3)), Number(getMarketPaverY(pinoX, pinoZ).toFixed(4)), Number(pinoZ.toFixed(3))],
      yawRad: Number((yawRad + Math.PI).toFixed(4)),
    },
  ];
}

/**
 * Builds the weathered concentric granite stone paver plaza for Central Pottery Market Square.
 * Safeguard #1: edge at y = +0.042m, gently crowning to y = +0.095m around the Well plinth (zero Z-fighting!).
 */
function buildMarketSquareConcentricPaving(materials: WorldMaterialBank): THREE.Mesh {
  const outerR = 28.6;
  const innerR = 2.6;
  const radialSegs = 64;
  const ringSegs = 12;

  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  for (let ir = 0; ir <= ringSegs; ir++) {
    const tr = ir / ringSegs;
    const r = innerR + (outerR - innerR) * tr;
    // Gentle drainage crown: +0.095m at center well plinth sloping down to +0.042m at curb gutter
    const y = 0.042 + (1.0 - tr * tr) * 0.053;

    for (let ia = 0; ia <= radialSegs; ia++) {
      const ta = ia / radialSegs;
      const ang = ta * Math.PI * 2;
      const wx = Math.cos(ang) * r;
      const wz = Math.sin(ang) * r;

      positions.push(wx, y, wz);
      // Planar UV mapping directly onto the 512x512 concentric radial stone canvas
      uvs.push(wx / (outerR * 2) + 0.5, wz / (outerR * 2) + 0.5);

      const macro = fbm2D(wx * 0.065 + 4.1, wz * 0.065 - 3.3, 4, 7703);
      const shade = Math.max(0.76, Math.min(1.06, 0.94 + (macro - 0.5) * 0.24));
      colors.push(shade, shade * 1.01, shade * 1.0);
    }
  }

  const stride = radialSegs + 1;
  for (let ir = 0; ir < ringSegs; ir++) {
    for (let ia = 0; ia < radialSegs; ia++) {
      const a = ir * stride + ia;
      const b = a + 1;
      const c = (ir + 1) * stride + ia;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(geo, materials.marketConcentricPaver);
  mesh.name = 'MARKET_SQUARE_CONCENTRIC_PAVERS';
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}

/**
 * Upgraded Roofed Central Pottery Market Well at Origin (0,0,0):
 * Stepped octagonal stone plinth, mortared well wall, dark water shaft, 4 carved oak posts
 * with knee braces, rope windlass + wooden bucket, and 40° pitched overhanging terracotta roof.
 */
function buildRoofedMarketWell(materials: WorldMaterialBank): THREE.Group {
  const wellGroup = new THREE.Group();
  wellGroup.name = 'MARKET_WELL_ROOFED_ORIGIN';

  const stoneB: THREE.BufferGeometry[] = [];
  const timberB: THREE.BufferGeometry[] = [];
  const roofB: THREE.BufferGeometry[] = [];
  const ironB: THREE.BufferGeometry[] = [];

  // Two-tier stepped octagonal stone plinth (embedded -0.08m, top at y = 0.54m)
  appendTransformed(stoneB, new THREE.CylinderGeometry(3.55, 3.8, 0.36, 8), 0, 0.10, 0);
  appendTransformed(stoneB, new THREE.CylinderGeometry(2.72, 2.92, 0.28, 8), 0, 0.40, 0);

  // Mortared ashlar circular/octagonal well parapet (y = 0.54m to 1.48m) + chamfered coping cap
  appendTransformed(stoneB, new THREE.CylinderGeometry(1.48, 1.58, 0.96, 8), 0, 1.00, 0);
  appendTransformed(stoneB, new THREE.CylinderGeometry(1.68, 1.60, 0.18, 8), 0, 1.52, 0);

  // 4 Carved oak roof posts + horizontal tie beams + 45° diagonal knee braces
  const postR = 1.38;
  const postAngles = [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75];
  for (const ang of postAngles) {
    const px = Math.cos(ang) * postR;
    const pz = Math.sin(ang) * postR;
    // Stone post base plinth
    appendTransformed(stoneB, new RoundedBoxGeometry(0.32, 0.22, 0.32, 1, 0.03), px, 1.62, pz);
    // Vertical timber post (y = 1.65 to 3.72)
    appendTransformed(timberB, new RoundedBoxGeometry(0.18, 2.15, 0.18, 1, 0.02), px, 2.72, pz);
    // Diagonal knee brace
    appendTransformed(
      timberB,
      new THREE.BoxGeometry(0.12, 0.72, 0.12),
      px * 0.78,
      3.42,
      pz * 0.78,
      0,
      -ang,
      0.72,
    );
  }

  // Timber eaves frame + windlass axle, drum, crank & hanging wooden bucket
  appendTransformed(timberB, new RoundedBoxGeometry(2.35, 0.18, 0.18, 1, 0.02), 0, 3.72, 0.98);
  appendTransformed(timberB, new RoundedBoxGeometry(2.35, 0.18, 0.18, 1, 0.02), 0, 3.72, -0.98);
  appendTransformed(timberB, new RoundedBoxGeometry(0.18, 0.18, 2.25, 1, 0.02), 0.98, 3.72, 0);
  appendTransformed(timberB, new RoundedBoxGeometry(0.18, 0.18, 2.25, 1, 0.02), -0.98, 3.72, 0);

  // Windlass roller drum & iron crank
  appendTransformed(timberB, new THREE.CylinderGeometry(0.13, 0.13, 2.0, 10), 0, 2.48, 0, 0, 0, Math.PI * 0.5);
  appendTransformed(ironB, new THREE.CylinderGeometry(0.03, 0.03, 2.55, 6), 0, 2.48, 0, 0, 0, Math.PI * 0.5);
  appendTransformed(ironB, new THREE.BoxGeometry(0.06, 0.42, 0.06), 1.28, 2.32, 0);
  appendTransformed(timberB, new THREE.CylinderGeometry(0.035, 0.035, 0.24, 6), 1.4, 2.14, 0, 0, 0, Math.PI * 0.5);
  // Rope + hanging oak bucket over well mouth
  appendTransformed(timberB, new THREE.CylinderGeometry(0.02, 0.02, 0.65, 5), 0, 2.15, 0);
  appendTransformed(timberB, new THREE.CylinderGeometry(0.24, 0.18, 0.34, 10), 0, 1.78, 0);
  appendTransformed(ironB, new THREE.TorusGeometry(0.22, 0.016, 6, 12), 0, 1.88, 0, Math.PI * 0.5, 0, 0);

  // 40° Overhanging Pitched Terracotta Shingle Canopy Roof (strictly positive-scale slopes!)
  const slopeLen = 2.25;
  const roofPitch = 0.72; // ~41°
  const roofRun = 3.25;
  appendTransformed(roofB, new THREE.BoxGeometry(roofRun, 0.14, slopeLen), 0, 4.38, 0.82, roofPitch, 0, 0);
  appendTransformed(roofB, new THREE.BoxGeometry(roofRun, 0.14, slopeLen), 0, 4.38, -0.82, -roofPitch, 0, 0);
  // Ridge tile cap + timber gable infill triangles
  appendTransformed(roofB, new RoundedBoxGeometry(roofRun + 0.12, 0.22, 0.28, 1, 0.04), 0, 5.14, 0);
  for (const gx of [-1.2, 1.2]) {
    appendTransformed(timberB, new THREE.BoxGeometry(0.12, 1.15, 0.16), gx, 4.35, 0);
    appendTransformed(timberB, new THREE.BoxGeometry(0.14, 0.14, 2.4), gx, 3.82, 0);
  }

  const addMerged = (name: string, list: THREE.BufferGeometry[], mat: THREE.Material) => {
    const geo = mergeGeometries(list, false)!;
    for (const g of list) g.dispose();
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.castShadow = true;
    m.receiveShadow = true;
    wellGroup.add(m);
  };

  addMerged('WELL_STONE_PLINTH', stoneB, materials.fortressStone);
  addMerged('WELL_TIMBER_FRAME', timberB, materials.houseTimberDark);
  addMerged('WELL_TERRACOTTA_ROOF', roofB, materials.facadeSwaps[1].roof);
  addMerged('WELL_IRON_FITTINGS', ironB, materials.castIronDark);

  // Recessed water reflection disc inside well coping
  const waterDisc = new THREE.Mesh(
    new THREE.CylinderGeometry(1.18, 1.18, 0.06, 14),
    materials.riverWater,
  );
  waterDisc.name = 'WELL_WATER_SURFACE';
  waterDisc.position.y = 1.48;
  wellGroup.add(waterDisc);

  placeOnGround(wellGroup, 0, 0, 0.06);
  registerSolidFootprint({
    id: 'market_well_roofed_origin',
    name: wellGroup.name,
    box: new THREE.Box3().setFromObject(wellGroup),
    category: 'prop',
    embedDepth: 0.06,
  });

  return wellGroup;
}

/**
 * Builds an organic lathe-profiled clay amphora/jug geometry for instancing & the Hero Pottery Cart.
 */
function createAmphoraGeometry(): THREE.BufferGeometry {
  const pts = [
    new THREE.Vector2(0.01, 0.0),
    new THREE.Vector2(0.14, 0.02),
    new THREE.Vector2(0.24, 0.22),
    new THREE.Vector2(0.25, 0.40),
    new THREE.Vector2(0.16, 0.56),
    new THREE.Vector2(0.11, 0.66),
    new THREE.Vector2(0.15, 0.74),
    new THREE.Vector2(0.12, 0.76),
    new THREE.Vector2(0.08, 0.68),
  ];
  return new THREE.LatheGeometry(pts, 10);
}

/**
 * Builds the Hero Pottery Cart with TWO clean unmerged toggleable nodes:
 * - HERO_POTTERY_CART_INTACT (default visible)
 * - HERO_POTTERY_CART_SMASHED (tilted frame, detached wheel, scattered terracotta shards)
 * Safeguard #3: Parked cleanly on the right-hand (+Z South) gutter/curb edge near West Archway Bridge!
 */
function buildHeroPotteryCarts(materials: WorldMaterialBank): {
  cartRoot: THREE.Group;
  setState: (state: PotteryCartState) => void;
} {
  const cartRoot = new THREE.Group();
  cartRoot.name = 'HERO_POTTERY_CART_ANCHOR';
  // Safeguard #3: Right-hand (+Z South) gutter/curb edge approaching West Archway Bridge (-56, 0)
  // Cart width ~1.65m -> center at z = +3.48m puts inner left wheel at z = +2.65m (leaves >7.1m unobstructed Main Ave lane!)
  cartRoot.position.set(-63.8, ROAD_EDGE_Y + 0.03, 3.48);
  cartRoot.rotation.y = -0.14;

  const amphoraGeo = createAmphoraGeometry();
  const buildWheel = (woodB: THREE.BufferGeometry[], ironB: THREE.BufferGeometry[], wx: number, wy: number, wz: number, rx = 0, ry = 0, rz = 0) => {
    const r = 0.58;
    // Wooden wheel rim + forged iron tire
    const wheelLocalWood: THREE.BufferGeometry[] = [];
    const wheelLocalIron: THREE.BufferGeometry[] = [];
    appendTransformed(wheelLocalWood, new THREE.TorusGeometry(r, 0.048, 7, 16), 0, 0, 0);
    appendTransformed(wheelLocalIron, new THREE.TorusGeometry(r + 0.032, 0.022, 6, 16), 0, 0, 0);
    appendTransformed(wheelLocalWood, new THREE.CylinderGeometry(0.11, 0.11, 0.18, 10), 0, 0, 0, Math.PI * 0.5, 0, 0);
    for (let sp = 0; sp < 8; sp++) {
      const a = (sp * Math.PI) / 4;
      appendTransformed(wheelLocalWood, new THREE.CylinderGeometry(0.024, 0.028, r * 1.9, 6), 0, 0, 0, 0, 0, a);
    }
    for (const g of wheelLocalWood) appendTransformed(woodB, g, wx, wy, wz, rx, ry, rz);
    for (const g of wheelLocalIron) appendTransformed(ironB, g, wx, wy, wz, rx, ry, rz);
  };

  // ==================== 1. HERO_POTTERY_CART_INTACT ====================
  const intactGroup = new THREE.Group();
  intactGroup.name = 'HERO_POTTERY_CART_INTACT';
  {
    const woodB: THREE.BufferGeometry[] = [];
    const ironB: THREE.BufferGeometry[] = [];
    const clayB: THREE.BufferGeometry[] = [];

    // Axle + twin spoked wheels (wheel radius = 0.58m -> center at y = 0.58m, resting flush on cobbles!)
    appendTransformed(woodB, new THREE.CylinderGeometry(0.065, 0.065, 1.82, 8), 0, 0.58, 0, Math.PI * 0.5, 0, 0);
    buildWheel(woodB, ironB, 0, 0.58, 0.86);
    buildWheel(woodB, ironB, 0, 0.58, -0.86);

    // Slatted wooden cargo bed (2.5m L x 1.48m W) + corner stakes & side rails
    appendTransformed(woodB, new RoundedBoxGeometry(2.55, 0.11, 1.48, 1, 0.02), 0, 0.72, 0);
    for (const sz of [-0.70, 0.70]) {
      appendTransformed(woodB, new THREE.BoxGeometry(2.55, 0.12, 0.07), 0, 1.02, sz);
      appendTransformed(woodB, new THREE.BoxGeometry(2.55, 0.10, 0.07), 0, 1.28, sz);
      for (const sx of [-1.18, -0.4, 0.4, 1.18]) {
        appendTransformed(woodB, new THREE.BoxGeometry(0.08, 0.66, 0.08), sx, 1.04, sz);
      }
      // Pull shafts extending forward (-X toward West Gate) resting lightly downward
      appendTransformed(woodB, new THREE.BoxGeometry(1.55, 0.08, 0.08), -1.92, 0.56, sz * 0.76, 0, 0, 0.22);
    }
    // Front & rear headboards + wooden rest prop leg under front
    appendTransformed(woodB, new THREE.BoxGeometry(0.08, 0.58, 1.46), 1.24, 1.02, 0);
    appendTransformed(woodB, new THREE.BoxGeometry(0.08, 0.52, 1.46), -1.24, 0.99, 0);
    appendTransformed(woodB, new THREE.BoxGeometry(0.07, 0.62, 0.07), -1.15, 0.34, 0.52);
    appendTransformed(woodB, new THREE.BoxGeometry(0.07, 0.62, 0.07), -1.15, 0.34, -0.52);

    // 16 Stacked clay amphorae & tall jugs filling the cart bed (2 layers!)
    const jarCoords: Array<[number, number, number, number, number]> = [
      [-0.82, 0.78, -0.36, 1.05, 0.04],
      [-0.82, 0.78, 0.12, 0.95, -0.05],
      [-0.78, 0.78, 0.46, 0.88, 0.06],
      [-0.32, 0.78, -0.42, 1.12, -0.04],
      [-0.28, 0.78, 0.02, 1.04, 0.03],
      [-0.30, 0.78, 0.42, 0.96, -0.04],
      [0.20, 0.78, -0.38, 1.08, 0.05],
      [0.24, 0.78, 0.08, 1.15, -0.03],
      [0.22, 0.78, 0.44, 0.92, 0.04],
      [0.74, 0.78, -0.35, 1.02, -0.05],
      [0.78, 0.78, 0.14, 1.10, 0.03],
      [0.74, 0.78, 0.46, 0.90, -0.04],
      // Upper tier stacked amphorae catching warm gaslamp specular!
      [-0.45, 1.40, -0.14, 0.92, 0.18],
      [0.05, 1.42, 0.18, 0.96, -0.14],
      [0.50, 1.38, -0.12, 0.88, 0.22],
      [-0.02, 1.44, -0.22, 0.86, -0.19],
    ];
    for (const [jx, jy, jz, sc, tilt] of jarCoords) {
      appendTransformed(clayB, amphoraGeo.clone(), jx, jy, jz, tilt, jx * 2.1, tilt * 0.7, sc, sc, sc);
    }

    const addCartMesh = (name: string, list: THREE.BufferGeometry[], mat: THREE.Material) => {
      const geo = mergeGeometries(list, false)!;
      for (const g of list) g.dispose();
      const m = new THREE.Mesh(geo, mat);
      m.name = name;
      m.castShadow = true;
      m.receiveShadow = true;
      intactGroup.add(m);
    };
    addCartMesh('CART_INTACT_WOOD', woodB, materials.barrelOak);
    addCartMesh('CART_INTACT_IRON', ironB, materials.castIronDark);
    addCartMesh('CART_INTACT_POTTERY', clayB, materials.terracottaClay);
  }
  cartRoot.add(intactGroup);

  // ==================== 2. HERO_POTTERY_CART_SMASHED ====================
  const smashedGroup = new THREE.Group();
  smashedGroup.name = 'HERO_POTTERY_CART_SMASHED';
  smashedGroup.visible = false;
  {
    const woodB: THREE.BufferGeometry[] = [];
    const ironB: THREE.BufferGeometry[] = [];
    const clayB: THREE.BufferGeometry[] = [];
    const rng = createPRNG(99123);

    // Tilted crashed cart frame resting on broken left (-Z) axle corner
    const tiltRx = -0.34;
    const tiltRz = 0.09;
    appendTransformed(woodB, new RoundedBoxGeometry(2.52, 0.11, 1.46, 1, 0.02), 0, 0.50, 0, tiltRx, 0.06, tiltRz);
    appendTransformed(woodB, new THREE.CylinderGeometry(0.065, 0.065, 1.72, 8), 0, 0.42, 0, Math.PI * 0.5 + tiltRx, 0.06, tiltRz);
    // One surviving wheel on curb side (+Z)
    buildWheel(woodB, ironB, 0.05, 0.62, 0.82, tiltRx * 0.5, 0.08, 0);
    // Detached shattered wheel lying flat on wet cobbles nearby (-Z side!)
    buildWheel(woodB, ironB, -0.75, 0.09, -1.45, Math.PI * 0.5 - 0.1, 0.4, 0.14);

    // Splintered side planks & broken shafts
    appendTransformed(woodB, new THREE.BoxGeometry(2.3, 0.11, 0.07), 0.1, 0.86, 0.68, tiltRx, 0.06, tiltRz);
    appendTransformed(woodB, new THREE.BoxGeometry(1.45, 0.10, 0.07), -0.45, 0.16, -0.82, 0.12, 0.52, 0.08);
    appendTransformed(woodB, new THREE.BoxGeometry(1.25, 0.09, 0.07), 0.72, 0.14, -1.05, -0.08, -0.44, 0.05);
    appendTransformed(woodB, new THREE.BoxGeometry(1.5, 0.08, 0.08), -1.85, 0.34, 0.46, 0, 0.1, 0.25);
    appendTransformed(woodB, new THREE.BoxGeometry(1.35, 0.08, 0.08), -1.78, 0.22, -0.58, 0.06, -0.18, 0.12);

    // 4 surviving tipped/cracked clay jars rolled onto cobbles
    const tippedJars: Array<[number, number, number, number, number, number]> = [
      [0.45, 0.22, -1.18, Math.PI * 0.48, 0.8, 0.2],
      [-0.35, 0.21, -0.95, Math.PI * 0.52, -1.1, 0.15],
      [1.25, 0.20, -0.58, Math.PI * 0.49, 2.2, -0.1],
      [-0.95, 0.22, -0.48, Math.PI * 0.46, -0.4, 0.25],
    ];
    for (const [jx, jy, jz, rx, ry, rz] of tippedJars) {
      appendTransformed(clayB, amphoraGeo.clone(), jx, jy, jz, rx, ry, rz, 0.94, 0.94, 0.94);
    }

    // 28 Jagged terracotta shards scattered across wet gutter cobbles
    const shardGeo = new THREE.CylinderGeometry(0.16, 0.12, 0.03, 5, 1, false, 0, Math.PI * 0.85);
    for (let i = 0; i < 28; i++) {
      const ang = rng() * Math.PI * 2;
      const rad = 0.5 + rng() * 2.15;
      const sx = Math.cos(ang) * rad - 0.15;
      const sz = Math.sin(ang) * rad - 0.85;
      const scale = 0.55 + rng() * 0.85;
      appendTransformed(
        clayB,
        shardGeo.clone(),
        sx,
        0.025 + rng() * 0.02,
        sz,
        (rng() - 0.5) * 0.45,
        rng() * Math.PI * 2,
        (rng() - 0.5) * 0.45,
        scale,
        1.0,
        scale * (0.7 + rng() * 0.5),
      );
    }
    shardGeo.dispose();

    const addCartMesh = (name: string, list: THREE.BufferGeometry[], mat: THREE.Material) => {
      const geo = mergeGeometries(list, false)!;
      for (const g of list) g.dispose();
      const m = new THREE.Mesh(geo, mat);
      m.name = name;
      m.castShadow = true;
      m.receiveShadow = true;
      smashedGroup.add(m);
    };
    addCartMesh('CART_SMASHED_WOOD', woodB, materials.barrelOak);
    addCartMesh('CART_SMASHED_IRON', ironB, materials.castIronDark);
    addCartMesh('CART_SMASHED_SHARDS', clayB, materials.terracottaClay);
  }
  cartRoot.add(smashedGroup);
  amphoraGeo.dispose();

  // Register solid footprint for spatial auditing (sits on gutter/curb edge, leaves Main Ave center clear!)
  cartRoot.updateMatrixWorld(true);
  registerSolidFootprint({
    id: 'hero_pottery_cart',
    name: 'HERO_POTTERY_CART',
    box: new THREE.Box3(
      new THREE.Vector3(-65.4, 0, 2.55),
      new THREE.Vector3(-62.2, 2.1, 4.35),
    ),
    category: 'prop',
    embedDepth: 0.0,
  });

  return {
    cartRoot,
    setState(state: PotteryCartState) {
      intactGroup.visible = state === 'intact';
      smashedGroup.visible = state === 'smashed';
    },
  };
}

/**
 * Helper to create a merged InstancedMesh from an array of transforms.
 */
function createInstancedFromTransforms(
  name: string,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  transforms: Array<{ x: number; y: number; z: number; ry?: number; rx?: number; rz?: number; sx?: number; sy?: number; sz?: number; color?: THREE.Color }>,
  castShadow = true,
  receiveShadow = true,
): THREE.InstancedMesh {
  const count = Math.max(1, transforms.length);
  const inst = new THREE.InstancedMesh(geo, mat, count);
  inst.name = name;
  inst.castShadow = castShadow;
  inst.receiveShadow = receiveShadow;
  const dummy = new THREE.Object3D();

  for (let i = 0; i < transforms.length; i++) {
    const t = transforms[i];
    dummy.position.set(t.x, t.y, t.z);
    dummy.rotation.set(t.rx ?? 0, t.ry ?? 0, t.rz ?? 0);
    dummy.scale.set(t.sx ?? 1, t.sy ?? 1, t.sz ?? 1);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
    if (t.color) {
      inst.setColorAt(i, t.color);
    }
  }
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.computeBoundingSphere();
  return inst;
}

/**
 * Builds the complete Pass 3 Street Micro-Detail, Market Square, Clutter & 2800K Wall Gaslamps layer.
 */
export function buildStreetsAndMarketPass3(
  materials: WorldMaterialBank,
  frontageAnchors: BuildingFrontageAnchor[],
): StreetsPass3BuildResult {
  const streetsGroup = new THREE.Group();
  streetsGroup.name = 'STREETS_AND_MARKET_PASS3';

  const rng = createPRNG(20260303);

  // 1. Cambered Cobblestone Roadbeds (+0.025m edge -> +0.145m crown, 1 draw call)
  streetsGroup.add(buildCamberedRoadNetwork(materials));

  // 2. Physical +0.185m Raised Beveled Stone Sidewalks & Curbs (1 draw call)
  streetsGroup.add(buildRaisedSidewalksAndCurbs(materials));

  // 3. Concentric Weathered Stone Paver Market Square (1 draw call)
  streetsGroup.add(buildMarketSquareConcentricPaving(materials));

  // 4. Upgraded Roofed Central Pottery Market Well at Origin (0,0,0) (5 draw calls)
  streetsGroup.add(buildRoofedMarketWell(materials));

  // 5. Hero Pottery Cart (Intact / Smashed toggleable nodes parked cleanly at right-hand West Bridge curb)
  const heroCart = buildHeroPotteryCarts(materials);
  streetsGroup.add(heroCart.cartRoot);

  // =========================================================================
  // 6. 6 WOODEN MARKET STALLS RINGING CENTRAL WELL (2 InstancedMeshes!)
  // =========================================================================
  const stallFrameB: THREE.BufferGeometry[] = [];
  // Timber posts (2.55m front, 2.15m back) + sales counter + rear shelf + sloped canopy rafters
  for (const sx of [-1.85, 1.85]) {
    appendTransformed(stallFrameB, new THREE.BoxGeometry(0.12, 2.55, 0.12), sx, 1.275, 0.95);
    appendTransformed(stallFrameB, new THREE.BoxGeometry(0.12, 2.18, 0.12), sx, 1.09, -0.95);
    appendTransformed(stallFrameB, new THREE.BoxGeometry(0.10, 0.10, 2.25), sx, 2.38, 0, 0.18, 0, 0);
  }
  appendTransformed(stallFrameB, new RoundedBoxGeometry(3.85, 0.12, 0.82, 1, 0.02), 0, 0.94, 0.62);
  appendTransformed(stallFrameB, new THREE.BoxGeometry(3.65, 0.88, 0.72), 0, 0.44, 0.62);
  appendTransformed(stallFrameB, new THREE.BoxGeometry(3.88, 0.11, 0.11), 0, 2.52, 0.95);
  appendTransformed(stallFrameB, new THREE.BoxGeometry(3.88, 0.11, 0.11), 0, 2.16, -0.95);
  const stallFrameGeo = mergeGeometries(stallFrameB, false)!;
  for (const g of stallFrameB) g.dispose();

  // Draped pitched linen canopy + front scalloped valance
  const canopyB: THREE.BufferGeometry[] = [];
  appendTransformed(canopyB, new THREE.BoxGeometry(4.06, 0.05, 2.38), 0, 2.40, 0, 0.18, 0, 0);
  appendTransformed(canopyB, new THREE.BoxGeometry(4.06, 0.34, 0.04), 0, 2.42, 1.15);
  appendTransformed(canopyB, new THREE.BoxGeometry(4.06, 0.24, 0.04), 0, 2.08, -1.14);
  const stallCanopyGeo = mergeGeometries(canopyB, false)!;
  for (const g of canopyB) g.dispose();

  const canopyPalette = [
    new THREE.Color('#c8baa0'), // Weathered raw linen
    new THREE.Color('#9e5a44'), // Muted rust terracotta cloth
    new THREE.Color('#6f7e8a'), // Dusty highland slate-blue
    new THREE.Color('#b69564'), // Aged ochre canvas
    new THREE.Color('#8e8575'), // Smoked hemp cloth
    new THREE.Color('#a46a52'), // Faded clay red
  ];

  // Place 6 stalls neatly in the 6 diagonal/off-axis Market Square sectors (keeping Main Ave & N/S sightlines open!)
  const stallAngles = [0.44, 1.12, 2.02, 2.70, 3.58, 5.18];
  const stallTransforms: Array<{ x: number; y: number; z: number; ry: number; color: THREE.Color }> = [];
  const amphoraTransforms: Array<{ x: number; y: number; z: number; ry: number; sx: number; sy: number; sz: number; color: THREE.Color }> = [];
  const crateTransforms: Array<{ x: number; y: number; z: number; ry: number; sx: number; sy: number; sz: number }> = [];
  const barrelTransforms: Array<{ x: number; y: number; z: number; ry: number; sx: number; sy: number; sz: number }> = [];
  const plankTransforms: Array<{ x: number; y: number; z: number; rx: number; ry: number; rz: number }> = [];

  const clayTints = [
    new THREE.Color('#c9835b'),
    new THREE.Color('#b56e4b'),
    new THREE.Color('#d29972'),
    new THREE.Color('#9f6448'),
  ];

  for (let i = 0; i < stallAngles.length; i++) {
    const ang = stallAngles[i];
    const r = 14.8;
    const sx = Math.cos(ang) * r;
    const sz = Math.sin(ang) * r;
    const faceWellYaw = Math.atan2(-sx, -sz);
    const groundY = 0.075; // Concentric Market paver height at r=14.8m
    stallTransforms.push({ x: sx, y: groundY, z: sz, ry: faceWellYaw, color: canopyPalette[i % canopyPalette.length] });

    // Register stall footprint for spatial auditing
    registerSolidFootprint({
      id: `market_stall_0${i + 1}`,
      name: `MARKET_STALL_0${i + 1}`,
      box: new THREE.Box3(
        new THREE.Vector3(sx - 2.1, 0, sz - 2.1),
        new THREE.Vector3(sx + 2.1, 2.7, sz + 2.1),
      ),
      category: 'prop',
      embedDepth: 0.0,
    });

    // Stack clay amphorae on stall counter + crates beside each stall
    const cos = Math.cos(faceWellYaw);
    const sin = Math.sin(faceWellYaw);
    const toWorld = (lx: number, lz: number): [number, number] => [
      sx + lx * cos + lz * sin,
      sz - lx * sin + lz * cos,
    ];
    for (const [lx, lz, sc] of [
      [-1.1, 0.55, 0.85],
      [-0.55, 0.65, 0.95],
      [0.15, 0.58, 0.78],
      [0.85, 0.62, 1.02],
      [1.35, 0.55, 0.82],
    ]) {
      const [ax, az] = toWorld(lx, lz);
      amphoraTransforms.push({
        x: ax,
        y: groundY + 1.0,
        z: az,
        ry: rng() * Math.PI * 2,
        sx: sc,
        sy: sc,
        sz: sc,
        color: clayTints[Math.floor(rng() * clayTints.length)],
      });
    }
    const [cx, cz] = toWorld(2.35, -0.15);
    crateTransforms.push({ x: cx, y: groundY + 0.36, z: cz, ry: faceWellYaw + 0.25, sx: 0.78, sy: 0.72, sz: 0.78 });
    const [bx, bz] = toWorld(-2.38, 0.18);
    barrelTransforms.push({ x: bx, y: groundY + 0.44, z: bz, ry: rng() * Math.PI, sx: 1, sy: 1, sz: 1 });
  }

  streetsGroup.add(createInstancedFromTransforms('MARKET_STALL_FRAMES', stallFrameGeo, materials.barrelOak, stallTransforms));
  streetsGroup.add(createInstancedFromTransforms('MARKET_STALL_CANOPIES', stallCanopyGeo, materials.stallCanopy, stallTransforms));

  // =========================================================================
  // 6B. LOOP-20 FRIENDLY MAN'S TIMBER SUPPLY STALL (Bread + Water Jugs + Grounded Anchors)
  // =========================================================================
  {
    const supplyGroup = new THREE.Group();
    supplyGroup.name = 'MARKET_FRIENDLY_MAN_STALL';
    const { x: fx, z: fz, yawRad: fyaw } = FRIENDLY_MAN_STALL_ORIGIN;
    const fy = getMarketPaverY(fx, fz);
    supplyGroup.position.set(fx, fy, fz);
    supplyGroup.rotation.y = fyaw;

    const timberB: THREE.BufferGeometry[] = [];
    const canopyClothB: THREE.BufferGeometry[] = [];
    const breadB: THREE.BufferGeometry[] = [];
    const jugB: THREE.BufferGeometry[] = [];

    // Heavy hand-hewn oak posts, front serving counter, lower skirt & back supply shelf
    for (const px of [-1.55, 1.55]) {
      appendTransformed(timberB, new RoundedBoxGeometry(0.14, 2.48, 0.14, 1, 0.02), px, 1.24, 0.78);
      appendTransformed(timberB, new RoundedBoxGeometry(0.14, 2.15, 0.14, 1, 0.02), px, 1.075, -0.82);
      appendTransformed(timberB, new THREE.BoxGeometry(0.10, 0.10, 1.92), px, 2.32, -0.02, 0.19, 0, 0);
    }
    // Front plank serving counter (top at y = 0.98m) & rear shelf
    appendTransformed(timberB, new RoundedBoxGeometry(3.32, 0.10, 0.76, 1, 0.02), 0, 0.93, 0.56);
    appendTransformed(timberB, new THREE.BoxGeometry(3.12, 0.88, 0.64), 0, 0.44, 0.56);
    appendTransformed(timberB, new RoundedBoxGeometry(3.04, 0.08, 0.42, 1, 0.015), 0, 1.18, -0.68);
    appendTransformed(timberB, new THREE.BoxGeometry(3.34, 0.12, 0.12), 0, 2.46, 0.78);
    appendTransformed(timberB, new THREE.BoxGeometry(3.34, 0.12, 0.12), 0, 2.12, -0.82);
    // Low woven bread tray on left side of counter (x = -0.85..+0.05)
    appendTransformed(timberB, new RoundedBoxGeometry(1.12, 0.10, 0.54, 1, 0.02), -0.62, 1.03, 0.56);

    // Pitched warm-ochre canvas awning roof
    appendTransformed(canopyClothB, new THREE.BoxGeometry(3.52, 0.05, 2.14), 0, 2.34, -0.02, 0.19, 0, 0);
    appendTransformed(canopyClothB, new THREE.BoxGeometry(3.52, 0.30, 0.04), 0, 2.36, 0.98);
    appendTransformed(canopyClothB, new THREE.BoxGeometry(3.52, 0.22, 0.04), 0, 2.02, -1.02);

    // Fresh crusty country bread loaves & artisan boules stacked on counter & tray!
    const loafPositions: Array<[number, number, number, number, number, number]> = [
      [-0.95, 1.12, 0.54, 0.24, 0.14, 0.17],
      [-0.62, 1.13, 0.48, 0.26, 0.15, 0.18],
      [-0.28, 1.12, 0.56, 0.24, 0.14, 0.17],
      [-0.78, 1.24, 0.56, 0.22, 0.13, 0.16],
      [-0.44, 1.24, 0.52, 0.22, 0.13, 0.16],
      [0.14, 1.05, 0.58, 0.34, 0.13, 0.16], // Long rustic baguette-style country loaf
      [0.18, 1.05, 0.36, 0.32, 0.12, 0.15],
      [-0.85, 1.28, -0.66, 0.28, 0.15, 0.18],
      [-0.48, 1.28, -0.66, 0.28, 0.15, 0.18],
    ];
    for (const [bx, by, bz, sx, sy, sz] of loafPositions) {
      const boule = new THREE.SphereGeometry(0.5, 10, 7);
      appendTransformed(breadB, boule, bx, by, bz, 0, (bx * 3.1) % 3, 0, sx, sy, sz);
    }

    // Glazed terracotta & clay water jugs lined along right counter & back shelf!
    const waterJugGeo = createAmphoraGeometry();
    const jugSpecs: Array<[number, number, number, number]> = [
      [0.64, 0.98, 0.58, 0.58],
      [0.98, 0.98, 0.46, 0.66],
      [1.26, 0.98, 0.62, 0.52],
      [0.48, 1.22, -0.66, 0.68],
      [0.86, 1.22, -0.66, 0.64],
      [1.22, 1.22, -0.66, 0.72],
      [-1.22, 0.0, 0.22, 0.85], // Large floor water cistern beside counter
    ];
    for (const [jx, jy, jz, sc] of jugSpecs) {
      appendTransformed(jugB, waterJugGeo.clone(), jx, jy, jz, 0, jx * 2.4, 0, sc, sc, sc);
    }
    waterJugGeo.dispose();

    const breadMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#c88b43'),
      roughness: 0.84,
      metalness: 0.0,
    });

    const addSupplyMesh = (name: string, list: THREE.BufferGeometry[], mat: THREE.Material) => {
      const merged = mergeGeometries(list, false)!;
      for (const g of list) g.dispose();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      supplyGroup.add(mesh);
    };

    addSupplyMesh('FRIENDLY_MAN_STALL_TIMBER', timberB, materials.barrelOak);
    addSupplyMesh('FRIENDLY_MAN_STALL_CANOPY', canopyClothB, materials.stallCanopy);
    addSupplyMesh('FRIENDLY_MAN_STALL_BREAD', breadB, breadMat);
    addSupplyMesh('FRIENDLY_MAN_STALL_WATER_JUGS', jugB, materials.terracottaClay);
    streetsGroup.add(supplyGroup);

    // Register stall solid footprint (clean clearance from Well, Main Ave, and outer stalls)
    registerSolidFootprint({
      id: 'market_friendly_man_stall',
      name: supplyGroup.name,
      box: new THREE.Box3(
        new THREE.Vector3(fx - 1.75, 0, fz - 1.15),
        new THREE.Vector3(fx + 1.75, 2.55, fz + 1.15),
      ),
      category: 'prop',
      embedDepth: 0.0,
      obb: {
        cx: fx,
        cz: fz,
        halfW: 1.70,
        halfD: 0.92,
        rotationY: fyaw,
      },
    });

    // Grounded exportable character anchors: ANCHOR_MAN_STALL & ANCHOR_PINO_STALL
    const debugRingGeo = new THREE.RingGeometry(0.28, 0.38, 16);
    debugRingGeo.rotateX(-Math.PI * 0.5);
    const debugRingMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffd06b'),
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    for (const spec of getFriendlyManStallAnchorSpecs()) {
      const anchor = new THREE.Group();
      anchor.name = spec.name;
      anchor.position.set(spec.position[0], spec.position[1], spec.position[2]);
      anchor.rotation.y = spec.yawRad;
      anchor.userData.anchorRole = spec.name === 'ANCHOR_MAN_STALL' ? 'friendly_man' : 'pino_supply_stop';
      const ring = new THREE.Mesh(debugRingGeo, debugRingMat);
      ring.name = `${spec.name}_DEBUG_RING`;
      ring.position.y = 0.02;
      ring.visible = false;
      ring.userData.excludeFromGlbExport = true;
      ring.userData.isAnchorDebugHelper = true;
      anchor.add(ring);
      streetsGroup.add(anchor);
    }
  }

  // =========================================================================
  // 7. RECESSED CAST-IRON STORM DRAIN GRATES EVERY 18m (2 InstancedMeshes!)
  // =========================================================================
  const grateBarsB: THREE.BufferGeometry[] = [];
  appendTransformed(grateBarsB, new THREE.BoxGeometry(0.96, 0.035, 0.06), 0, 0.018, -0.26);
  appendTransformed(grateBarsB, new THREE.BoxGeometry(0.96, 0.035, 0.06), 0, 0.018, 0.26);
  appendTransformed(grateBarsB, new THREE.BoxGeometry(0.06, 0.035, 0.58), -0.45, 0.018, 0);
  appendTransformed(grateBarsB, new THREE.BoxGeometry(0.06, 0.035, 0.58), 0.45, 0.018, 0);
  for (let gx = -0.35; gx <= 0.36; gx += 0.115) {
    appendTransformed(grateBarsB, new THREE.BoxGeometry(0.038, 0.032, 0.50), gx, 0.018, 0);
  }
  const grateGeo = mergeGeometries(grateBarsB, false)!;
  for (const g of grateBarsB) g.dispose();
  const grateWellGeo = new THREE.BoxGeometry(0.90, 0.018, 0.50);

  const grateTransforms: Array<{ x: number; y: number; z: number; ry: number }> = [];
  for (let x = -114; x <= -36; x += 18) {
    for (const side of [-1, 1]) {
      grateTransforms.push({ x, y: ROAD_EDGE_Y + 0.008, z: side * 4.18, ry: 0 });
    }
  }
  for (let x = 36; x <= 114; x += 18) {
    for (const side of [-1, 1]) {
      grateTransforms.push({ x, y: ROAD_EDGE_Y + 0.008, z: side * 4.18, ry: 0 });
    }
  }
  streetsGroup.add(createInstancedFromTransforms('STORM_DRAIN_GRATES', grateGeo, materials.castIronDark, grateTransforms, false, true));
  streetsGroup.add(createInstancedFromTransforms('STORM_DRAIN_WELLS', grateWellGeo, materials.windowGlassDark, grateTransforms.map((t) => ({ ...t, y: t.y - 0.006 })), false, false));

  // =========================================================================
  // 8. CAST-IRON STREET BOLLARDS ALONG CURBS & MARKET SQUARE (1 InstancedMesh!)
  // =========================================================================
  const bollardB: THREE.BufferGeometry[] = [];
  appendTransformed(bollardB, new THREE.CylinderGeometry(0.115, 0.14, 0.18, 10), 0, 0.09, 0);
  appendTransformed(bollardB, new THREE.CylinderGeometry(0.075, 0.105, 0.72, 10), 0, 0.50, 0);
  appendTransformed(bollardB, new THREE.TorusGeometry(0.088, 0.02, 6, 12), 0, 0.78, 0, Math.PI * 0.5, 0, 0);
  appendTransformed(bollardB, new THREE.SphereGeometry(0.092, 10, 8), 0, 0.90, 0);
  const bollardGeo = mergeGeometries(bollardB, false)!;
  for (const g of bollardB) g.dispose();

  const bollardTransforms: Array<{ x: number; y: number; z: number }> = [];
  // Strictly on the raised sidewalk curb edge (|z| = 4.68m -> clear of the 9.0m driving lane!)
  for (const x of [-114, -104, -94, -81, -72, -62, -48, -38, 38, 48, 64, 74, 82, 94, 104, 114]) {
    for (const side of [-1, 1]) {
      // Skip right next to the Hero Pottery Cart on South curb at x = -62
      if (x === -62 && side === 1) continue;
      bollardTransforms.push({ x, y: CURB_TOP_Y, z: side * 4.68 });
    }
  }
  // Market Square perimeter bollards at curb edge (r = 27.85m, framing radial entrances)
  for (let s = 0; s < 8; s++) {
    const baseAng = ((s + 0.5) * Math.PI) / 4;
    for (const da of [-0.18, 0.18]) {
      const a = baseAng + da;
      bollardTransforms.push({ x: Math.cos(a) * 27.85, y: CURB_TOP_Y, z: Math.sin(a) * 27.85 });
    }
  }
  streetsGroup.add(createInstancedFromTransforms('STREET_BOLLARDS_CAST_IRON', bollardGeo, materials.castIronDark, bollardTransforms));

  // =========================================================================
  // 9. WALL-MOUNTED GASLAMPS (y=3.6m), HANGING SHOP SIGNS, SHUTTER BARS,
  //    CHARRED SCARS, BLANK NOTICE BOARDS & BALANCED SIDEWALK CLUTTER
  // =========================================================================
  const gaslampAnchors: GaslampAnchor[] = [];
  const gaslampTransforms: Array<{ x: number; y: number; z: number; ry: number }> = [];
  const gaslampHaloTransforms: Array<{ x: number; y: number; z: number; ry: number }> = [];
  const signTransforms: Array<{ x: number; y: number; z: number; ry: number }> = [];
  const shutterBarTransforms: Array<{ x: number; y: number; z: number; ry: number }> = [];
  const noticeBoardTransforms: Array<{ x: number; y: number; z: number; ry: number }> = [];
  const charredScarTransforms: Array<{ x: number; y: number; z: number; ry: number; sx: number; sy: number; sz: number }> = [];

  // Track placed lamp spacing so wall gaslamps space cleanly every 14–18m
  const canPlaceLamp = (lx: number, lz: number, minDist = 13.5): boolean => {
    for (const a of gaslampAnchors) {
      const dx = a.x - lx;
      const dz = a.z - lz;
      if (dx * dx + dz * dz < minDist * minDist) return false;
    }
    return true;
  };

  for (let i = 0; i < frontageAnchors.length; i++) {
    const fa = frontageAnchors[i];
    const tx = fa.normalZ; // Tangent along facade
    const tz = -fa.normalX;
    const isMainOrMarket = fa.zone === 'main_ave' || fa.zone === 'market';

    // A. Wrought-iron wall gaslamp at y = 3.6m every 14–18m along Main Ave, Market Square, Gate Plaza & key radial alleys
    const lampOffset = (i % 2 === 0 ? -1 : 1) * (fa.width * 0.28);
    const lwx = fa.wallX + tx * lampOffset;
    const lwz = fa.wallZ + tz * lampOffset;
    const spacingReq = fa.zone === 'main_ave' ? 14.5 : fa.zone === 'market' ? 15.5 : 22.0;

    if (canPlaceLamp(lwx, lwz, spacingReq)) {
      const bulbX = lwx + fa.normalX * 0.62;
      const bulbZ = lwz + fa.normalZ * 0.62;
      gaslampAnchors.push({
        id: `GASLAMP_${String(gaslampAnchors.length + 1).padStart(2, '0')}`,
        x: bulbX,
        y: 3.55,
        z: bulbZ,
      });
      gaslampTransforms.push({ x: lwx, y: 3.6, z: lwz, ry: fa.rotationY });
      // Crossed additive halo quads at filament center (2 perpendicular planes -> looks round from every walk angle!)
      gaslampHaloTransforms.push({ x: bulbX, y: 3.54, z: bulbZ, ry: fa.rotationY });
      gaslampHaloTransforms.push({ x: bulbX, y: 3.54, z: bulbZ, ry: fa.rotationY + Math.PI * 0.5 });
    }

    // B. Wrought-iron hanging shop signboards projecting from shop facades (y = 3.38m)
    if (isMainOrMarket && fa.prefab === 'TYPE_A_SHOP_2F' && i % 2 === 0) {
      const sx = fa.wallX - tx * (fa.width * 0.34);
      const sz = fa.wallZ - tz * (fa.width * 0.34);
      signTransforms.push({ x: sx, y: 3.42, z: sz, ry: fa.rotationY });
    }

    // C. Heavy horizontal forged-iron shutter locking bars across select ground-floor shop windows
    if (isMainOrMarket && (fa.prefab === 'TYPE_A_SHOP_2F' || fa.prefab === 'TYPE_B_TOWNHOUSE_3F') && i % 3 === 1) {
      const winOff = fa.prefab === 'TYPE_A_SHOP_2F' ? 1.65 : 1.55;
      const bx = fa.wallX + tx * winOff + fa.normalX * 0.06;
      const bz = fa.wallZ + tz * winOff + fa.normalZ * 0.06;
      shutterBarTransforms.push({ x: bx, y: 1.68, z: bz, ry: fa.rotationY });
    }

    // D. Weathered blank wooden notice boards at Gate Plaza, Main Ave, & Market Square (zero unreadable text)
    if (
      (fa.zone === 'gate_plaza' && i % 2 === 0) ||
      (fa.zone === 'market' && i % 5 === 0) ||
      (fa.zone === 'main_ave' && Math.abs(fa.wallX + 72.7) < 4)
    ) {
      const nx = fa.wallX - tx * 1.15 + fa.normalX * 0.06;
      const nz = fa.wallZ - tz * 1.15 + fa.normalZ * 0.06;
      noticeBoardTransforms.push({ x: nx, y: 1.72, z: nz, ry: fa.rotationY });
    }

    // E. Subtle charred / patched masonry scars near Market Square & West Bridge
    if ((fa.zone === 'market' && i % 4 === 2) || (fa.zone === 'main_ave' && Math.abs(fa.wallX + 49.1) < 3)) {
      const scX = fa.wallX + tx * 0.4 + fa.normalX * 0.04;
      const scZ = fa.wallZ + tz * 0.4 + fa.normalZ * 0.04;
      charredScarTransforms.push({
        x: scX,
        y: 1.45,
        z: scZ,
        ry: fa.rotationY,
        sx: 1.1 + rng() * 0.65,
        sy: 0.9 + rng() * 0.55,
        sz: 1.0,
      });
    }

    // F. Balanced sidewalk dressing (grouped oak barrels, cargo crates, leaning timber planks)
    // Placed strictly on the raised sidewalk against building plinths (leaving the full 9.0m roadway open!)
    if (isMainOrMarket) {
      const roll = rng();
      const sideY = CURB_TOP_Y;
      // Avoid crowding directly over the West Archway Bridge piers at x = -56.8 / +57.4
      if (fa.zone === 'main_ave' && (Math.abs(fa.wallX + 56.8) < 4.2 || Math.abs(fa.wallX - 57.4) < 4.2)) {
        continue;
      }

      if (roll < 0.38) {
        // Pair of oak barrels nestled tight against the stone plinth
        const sideSign = rng() < 0.5 ? -1 : 1;
        const bx = fa.wallX + tx * (sideSign * (fa.width * 0.36)) + fa.normalX * 0.44;
        const bz = fa.wallZ + tz * (sideSign * (fa.width * 0.36)) + fa.normalZ * 0.44;
        barrelTransforms.push({ x: bx, y: sideY + 0.44, z: bz, ry: rng() * Math.PI, sx: 1, sy: 1, sz: 1 });
        if (rng() < 0.6) {
          const bx2 = bx + tx * (sideSign * -0.68);
          const bz2 = bz + tz * (sideSign * -0.68);
          barrelTransforms.push({ x: bx2, y: sideY + 0.42, z: bz2, ry: rng() * Math.PI, sx: 0.92, sy: 0.95, sz: 0.92 });
        }
      } else if (roll < 0.68) {
        // Grouped wooden cargo crates stacked neatly by shopfront plinth
        const sideSign = rng() < 0.5 ? -1 : 1;
        const cx = fa.wallX + tx * (sideSign * (fa.width * 0.34)) + fa.normalX * 0.45;
        const cz = fa.wallZ + tz * (sideSign * (fa.width * 0.34)) + fa.normalZ * 0.45;
        crateTransforms.push({ x: cx, y: sideY + 0.38, z: cz, ry: fa.rotationY + (rng() - 0.5) * 0.25, sx: 0.78, sy: 0.76, sz: 0.78 });
        if (rng() < 0.55) {
          crateTransforms.push({ x: cx + tx * 0.08, y: sideY + 1.04, z: cz + tz * 0.08, ry: fa.rotationY + 0.35, sx: 0.58, sy: 0.56, sz: 0.58 });
        }
      } else if (roll < 0.84) {
        // Leaning timber planks resting against plinth wall
        const px = fa.wallX + tx * (fa.width * 0.34) + fa.normalX * 0.26;
        const pz = fa.wallZ + tz * (fa.width * 0.34) + fa.normalZ * 0.26;
        plankTransforms.push({ x: px, y: sideY + 0.88, z: pz, rx: -0.22, ry: fa.rotationY, rz: 0.06 });
        plankTransforms.push({ x: px + tx * 0.24, y: sideY + 0.84, z: pz + tz * 0.24, rx: -0.20, ry: fa.rotationY, rz: -0.05 });
      }
    }
  }

  // --- Build Instanced Geometries & Mount ---
  // 1. Oak Barrels + Forged Iron Hoops
  const barrelBodyGeo = new THREE.CylinderGeometry(0.28, 0.27, 0.88, 10);
  const hoopB: THREE.BufferGeometry[] = [];
  for (const hy of [-0.30, -0.10, 0.12, 0.30]) {
    appendTransformed(hoopB, new THREE.TorusGeometry(0.285, 0.014, 5, 12), 0, hy, 0, Math.PI * 0.5, 0, 0);
  }
  const barrelHoopsGeo = mergeGeometries(hoopB, false)!;
  for (const g of hoopB) g.dispose();

  streetsGroup.add(createInstancedFromTransforms('STREET_BARRELS_OAK', barrelBodyGeo, materials.barrelOak, barrelTransforms));
  streetsGroup.add(createInstancedFromTransforms('STREET_BARREL_HOOPS', barrelHoopsGeo, materials.castIronDark, barrelTransforms, false, false));

  // 2. Wooden Cargo Crates (framed with corner slats)
  const crateB: THREE.BufferGeometry[] = [];
  appendTransformed(crateB, new RoundedBoxGeometry(0.92, 0.92, 0.92, 1, 0.02), 0, 0, 0);
  for (const s of [-0.46, 0.46]) {
    appendTransformed(crateB, new THREE.BoxGeometry(0.98, 0.12, 0.08), 0, 0.42, s);
    appendTransformed(crateB, new THREE.BoxGeometry(0.98, 0.12, 0.08), 0, -0.42, s);
    appendTransformed(crateB, new THREE.BoxGeometry(0.08, 0.12, 0.98), s, 0.42, 0);
    appendTransformed(crateB, new THREE.BoxGeometry(0.08, 0.12, 0.98), s, -0.42, 0);
  }
  const crateGeo = mergeGeometries(crateB, false)!;
  for (const g of crateB) g.dispose();
  streetsGroup.add(createInstancedFromTransforms('STREET_CRATES_WOOD', crateGeo, materials.weatheredTimber, crateTransforms));

  // 3. Leaning Timber Planks
  const plankGeo = new RoundedBoxGeometry(0.22, 1.85, 0.055, 1, 0.01);
  streetsGroup.add(createInstancedFromTransforms('STREET_LEANING_PLANKS', plankGeo, materials.weatheredTimber, plankTransforms));

  // 4. Stacked Market Amphorae
  const marketAmphoraGeo = createAmphoraGeometry();
  streetsGroup.add(createInstancedFromTransforms('MARKET_AMPHORAE_CLAY', marketAmphoraGeo, materials.terracottaClay, amphoraTransforms));

  // 5. Wrought-Iron Hanging Shop Signboards (Bracket + Blank Aged Wooden Plaque)
  const signBracketB: THREE.BufferGeometry[] = [];
  appendTransformed(signBracketB, new THREE.BoxGeometry(0.08, 0.55, 0.06), 0, 0, 0.03);
  appendTransformed(signBracketB, new THREE.BoxGeometry(0.05, 0.05, 1.12), 0, 0.22, 0.58);
  appendTransformed(signBracketB, new THREE.BoxGeometry(0.04, 0.04, 0.72), 0, 0.0, 0.34, -0.58, 0, 0);
  // Hanging iron links
  appendTransformed(signBracketB, new THREE.CylinderGeometry(0.014, 0.014, 0.22, 5), 0, 0.10, 0.42);
  appendTransformed(signBracketB, new THREE.CylinderGeometry(0.014, 0.014, 0.22, 5), 0, 0.10, 0.96);
  const signBracketGeo = mergeGeometries(signBracketB, false)!;
  for (const g of signBracketB) g.dispose();

  const signPlaqueGeo = new RoundedBoxGeometry(0.06, 0.54, 0.76, 1, 0.015);
  signPlaqueGeo.translate(0, -0.24, 0.69);

  streetsGroup.add(createInstancedFromTransforms('HANGING_SIGN_BRACKETS', signBracketGeo, materials.castIronDark, signTransforms));
  streetsGroup.add(createInstancedFromTransforms('HANGING_SIGN_PLAQUES', signPlaqueGeo, materials.barrelOak, signTransforms));

  // 6. Heavy Forged-Iron Shutter Locking Bars
  const barB: THREE.BufferGeometry[] = [];
  appendTransformed(barB, new THREE.BoxGeometry(1.75, 0.065, 0.05), 0, 0, 0.04);
  appendTransformed(barB, new THREE.BoxGeometry(0.10, 0.14, 0.09), -0.82, 0, 0.03);
  appendTransformed(barB, new THREE.BoxGeometry(0.10, 0.14, 0.09), 0.82, 0, 0.03);
  const shutterBarGeo = mergeGeometries(barB, false)!;
  for (const g of barB) g.dispose();
  streetsGroup.add(createInstancedFromTransforms('SHUTTER_LOCKING_BARS', shutterBarGeo, materials.castIronDark, shutterBarTransforms, false, true));

  // 7. Weathered Blank Wooden Notice Boards (no unreadable text)
  const nbFrameB: THREE.BufferGeometry[] = [];
  appendTransformed(nbFrameB, new RoundedBoxGeometry(1.22, 0.92, 0.06, 1, 0.015), 0, 0, 0.02);
  appendTransformed(nbFrameB, new THREE.BoxGeometry(1.32, 0.10, 0.24), 0, 0.48, 0.09, 0.28, 0, 0);
  const nbFrameGeo = mergeGeometries(nbFrameB, false)!;
  for (const g of nbFrameB) g.dispose();
  const nbBackGeo = new THREE.BoxGeometry(1.04, 0.72, 0.03);
  nbBackGeo.translate(0, 0, 0.045);

  streetsGroup.add(createInstancedFromTransforms('NOTICE_BOARD_FRAMES', nbFrameGeo, materials.houseTimberDark, noticeBoardTransforms));
  streetsGroup.add(createInstancedFromTransforms('NOTICE_BOARD_PANELS', nbBackGeo, materials.guardPlaster, noticeBoardTransforms, false, true));

  // 8. Subtle Charred / Patched Masonry Scars near Market Square
  const scarGeo = new RoundedBoxGeometry(1.0, 1.0, 0.05, 1, 0.015);
  streetsGroup.add(createInstancedFromTransforms('CHARRED_MASONRY_SCARS', scarGeo, materials.charredMasonry, charredScarTransforms, false, true));

  // 9. Wrought-Iron Wall Gaslamps (y = 3.6m) + Warm Emissive Filaments + Additive Mist Halos
  const lampMetalB: THREE.BufferGeometry[] = [];
  // Wall backplate + curved arm + hexagonal lantern cap & cage base
  appendTransformed(lampMetalB, new RoundedBoxGeometry(0.14, 0.46, 0.06, 1, 0.015), 0, 0, 0.03);
  appendTransformed(lampMetalB, new THREE.BoxGeometry(0.055, 0.055, 0.66), 0, 0.14, 0.34);
  appendTransformed(lampMetalB, new THREE.BoxGeometry(0.045, 0.045, 0.56), 0, -0.02, 0.26, -0.52, 0, 0);
  // Lantern hood & base finial centered at z = 0.62
  appendTransformed(lampMetalB, new THREE.ConeGeometry(0.24, 0.22, 6), 0, 0.18, 0.62);
  appendTransformed(lampMetalB, new THREE.CylinderGeometry(0.16, 0.10, 0.10, 6), 0, -0.24, 0.62);
  for (let c = 0; c < 4; c++) {
    const a = (c * Math.PI) / 2 + Math.PI * 0.25;
    appendTransformed(lampMetalB, new THREE.CylinderGeometry(0.012, 0.012, 0.34, 4), Math.cos(a) * 0.15, -0.05, 0.62 + Math.sin(a) * 0.15);
  }
  const lampMetalGeo = mergeGeometries(lampMetalB, false)!;
  for (const g of lampMetalB) g.dispose();

  const lampGlassGeo = new THREE.CylinderGeometry(0.14, 0.10, 0.28, 6);
  lampGlassGeo.translate(0, -0.05, 0.62);

  streetsGroup.add(createInstancedFromTransforms('WALL_GASLAMP_BRACKETS', lampMetalGeo, materials.castIronDark, gaslampTransforms));
  streetsGroup.add(createInstancedFromTransforms('WALL_GASLAMP_FILAMENTS', lampGlassGeo, materials.lanternEmissive, gaslampTransforms, false, false));

  // Soft warm additive mist halos (strictly excluded from Blender .glb exports!)
  const haloQuadGeo = new THREE.PlaneGeometry(1.75, 1.75);
  const haloInst = createInstancedFromTransforms(
    'WALL_GASLAMP_MIST_HALOS',
    haloQuadGeo,
    materials.gaslampHaloMat,
    gaslampHaloTransforms,
    false,
    false,
  );
  haloInst.userData.excludeFromGlbExport = true;
  streetsGroup.add(haloInst);

  return {
    streetsGroup,
    gaslampAnchors,
    setPotteryCartState: heroCart.setState,
  };
}
