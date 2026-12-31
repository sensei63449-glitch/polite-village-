import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { WorldMaterialBank } from '../engine/materials';
import { createPRNG, fbm2D } from '../engine/prng';
import {
  RIVER_WATER_Y,
  TOWN_APOTHEM,
  getCanyonCenterZ,
  getGroundY,
  getOctagonApothemDist,
  registerSolidFootprint,
} from '../engine/spatialLock';
import { DEFAULT_RIVER_FLOW_SPEED, getWaterwheelMetrics } from './pass5AlpineRiver';

/**
 * South Canyon Hero Assembly — HERO_SOUTH_HORN_RIG:
 * - Monumental 16.0m timber-and-iron undershot paddle waterwheel with axle along world Z
 *   (perpendicular to riverbank) and rims/paddles parallel to the +X river current, seated between
 *   two mossy stone masonry piers grounded deep into the -44m riverbed
 * - Undershot spin physics locked to +X river flow (rotation.z = +wheelAngle) + directional
 *   downstream whitewater foam churning behind paddles (excludeFromGlbExport = true)
 * - Heavy cross-braced timber-and-iron A-frame industrial tower rooted cleanly into bedrock stone piers
 * - Monumental 15.0m riveted aged-brass acoustic horn with bolted iron collar rings & verdigris,
 *   bulky timber-and-leather bellows chamber, animated iron crank rod, exposed spoked flywheel,
 *   and targetable steel gear-pin node PROP_HORN_GEAR_PIN
 * - South Cliff Trail boulder landslide blockade, broken timber & chain barricade, rugged overlook
 *   pocket with 3 tall ambush cover boulders, ANCHOR_PINO_CLIFF_STOP, and PROP_CLIFF_SHARD
 */

export interface HornAimAuditSample {
  position: [number, number, number];
  aimVector: [number, number, number];
  expectedInwardDir: [number, number, number];
  expectedElevationDeg: number;
}

export interface HornRigBuildResult {
  hornRigRoot: THREE.Group;
  triggerBlast: () => void;
  isBlasting: () => boolean;
  shatterGearPin: () => void;
  resetGearPin: () => void;
  isGearPinShattered: () => boolean;
  getWheelAngularVelocity: () => number;
  setWaterwheelPhase: (radians: number) => void;
  getWaterwheelPhase: () => number;
  setWheelRPM: (rpm: number) => void;
  setGearPinBreakProgress: (progress01: number) => void;
  setBoulderGapShotProgress: (progress01: number) => void;
  getBoulderGapShotProgress: () => number;
  setCliffFog: (density01: number) => void;
  getCliffFog: () => number;
  getCliffFogColorHex: () => string;
  setRedEyeMix: (mix01: number) => void;
  setWorldTime: (timeSec: number) => void;
  resetTransientEffects: () => void;
  update: (dt: number, elapsedSec: number, riverFlowSpeed?: number) => void;
  dispose: () => void;
}

export const SOUTH_CLIFF_AMBUSH_ANCHOR_NAMES = [
  'ANCHOR_AMBUSH_LEADER',
  'ANCHOR_AMBUSH_L',
  'ANCHOR_AMBUSH_R',
] as const;

export type SouthCliffAmbushAnchorName =
  (typeof SOUTH_CLIFF_AMBUSH_ANCHOR_NAMES)[number];

export interface SouthCliffAmbushAnchorSpec {
  name: SouthCliffAmbushAnchorName;
  position: [number, number, number];
  yawRad: number;
  target: [number, number, number];
}

export interface SouthCliffNamedAnchorSpec {
  name:
    | 'ANCHOR_BOULDER_GAP'
    | 'ANCHOR_PINO_CLIFF_SHOT1'
    | 'ANCHOR_KAZE_DRIFT_APEX';
  position: [number, number, number];
  yawRad: number;
  target: [number, number, number];
  anchorType: string;
}

export const SOUTH_BOULDER_GAP_SPEC = {
  centerX: -12.8,
  centerZ: 170.62,
  clearWidthM: 1.85,
  corridorMinX: -19.5,
  corridorMaxX: 12.0,
} as const;

/**
 * Exact Shot-1 Gear Pin position behind BOTH waterwheel spoke planes (z = 192.35 and z = 196.65)
 * so the bullet ray from ANCHOR_PINO_CLIFF_SHOT1 (21.5, gy+1.45, 171.0) threads cleanly through
 * the open spoke window at WATERWHEEL_CLEAR_SHOT_PHASE_RAD!
 */
export function getGearPinWorldPos(): [number, number, number] {
  const wheelMetrics = getWaterwheelMetrics();
  return [10.5 + 2.2, Number((wheelMetrics.centerY - 2.6).toFixed(4)), 194.5 + 3.2];
}

/**
 * Computes the exact waterwheel rotation phase (radians) where an open spoke window on BOTH
 * front (z = 192.35) and rear (z = 196.65) spoke planes aligns unobstructed along the bullet
 * ray from ANCHOR_PINO_CLIFF_SHOT1 (eye height +1.45m) to PROP_GEAR_PIN!
 */
export function computeWaterwheelClearShotPhaseRad(): number {
  const wheelX = 10.5;
  const wheelMetrics = getWaterwheelMetrics();
  const wheelCenterY = wheelMetrics.centerY;
  const wheelZ = 194.5;
  const pinoX = 21.5;
  const pinoZ = 171.0;
  const pinoEyeY = getGroundY(pinoX, pinoZ) + 1.45;
  const [pinX, pinY, pinZ] = getGearPinWorldPos();

  const evalPlaneAngle = (planeZ: number): number => {
    const t = (planeZ - pinoZ) / (pinZ - pinoZ);
    const ix = pinoX + t * (pinX - pinoX) - wheelX;
    const iy = pinoEyeY + t * (pinY - pinoEyeY) - wheelCenterY;
    return Math.atan2(iy, ix);
  };

  const frontRayAng = evalPlaneAngle(wheelZ - 2.15);
  const backRayAng = evalPlaneAngle(wheelZ + 2.15);
  const spokeStep = (Math.PI * 2) / 16; // 22.5 deg between 16 spokes
  const chordStep = (Math.PI * 2) / 8; // 45 deg between diagonal chord braces

  const angularDistToGrid = (ang: number, step: number): number => {
    const m = ((ang % step) + step) % step;
    return Math.min(m, step - m);
  };

  let bestPhase = 0;
  let bestScore = -1;
  const samples = 360;
  for (let s = 0; s < samples; s++) {
    const phase = (s / samples) * chordStep;
    const localFront = frontRayAng - phase;
    const localBack = backRayAng - phase;
    // Maximize minimum angular clearance from all 16 radial spokes on BOTH planes
    // and avoid even-spoke chord braces (which span ang_2k to ang_2k+1)
    const dFrontSpoke = angularDistToGrid(localFront, spokeStep);
    const dBackSpoke = angularDistToGrid(localBack, spokeStep);
    // Prefer odd-sector windows (no diagonal chord brace across front plane at r ≈ 5.07m!)
    const sectorFront = Math.floor((((localFront % chordStep) + chordStep) % chordStep) / spokeStep);
    const chordBonus = sectorFront === 1 ? 0.08 : 0.0;
    const score = Math.min(dFrontSpoke, dBackSpoke) + chordBonus;
    if (score > bestScore) {
      bestScore = score;
      bestPhase = phase;
    }
  }
  return Number(bestPhase.toFixed(6));
}

export const WATERWHEEL_CLEAR_SHOT_PHASE_RAD = computeWaterwheelClearShotPhaseRad();

/**
 * Analytical South Cliff ledge ambush vantage anchors (Infected Cast — ZERO armed wardens/rifles)
 * behind the South Wall (z > 160m) overlooking HERO_SOUTH_HORN_RIG (24.0, 181.5) and the South Cliff Trail.
 */
export function getSouthCliffAmbushAnchorSpecs(): SouthCliffAmbushAnchorSpec[] {
  const hornTargetX = 24.0;
  const hornTargetZ = 181.5;
  const hornTargetY = getGroundY(hornTargetX, hornTargetZ);

  const leaderX = 42.5;
  const leaderZ = 168.4;
  // Lateral flank offset along the South Cliff ledge (~3.18m each side, staying strictly on flat bench z <= 170m)
  const flankDx = 2.8;
  const flankDz = 1.5;

  const rawPoints: Array<{
    name: SouthCliffAmbushAnchorName;
    x: number;
    z: number;
    inwardPinchRad: number;
  }> = [
    { name: 'ANCHOR_AMBUSH_LEADER', x: leaderX, z: leaderZ, inwardPinchRad: 0.0 },
    {
      name: 'ANCHOR_AMBUSH_L',
      x: leaderX + flankDx,
      z: leaderZ + flankDz,
      inwardPinchRad: -0.08,
    },
    {
      name: 'ANCHOR_AMBUSH_R',
      x: leaderX - flankDx,
      z: leaderZ - flankDz,
      inwardPinchRad: 0.08,
    },
  ];

  return rawPoints.map((pt) => {
    const gy = getGroundY(pt.x, pt.z);
    const baseYaw = Math.atan2(hornTargetX - pt.x, hornTargetZ - pt.z);
    return {
      name: pt.name,
      position: [pt.x, gy, pt.z],
      yawRad: baseYaw + pt.inwardPinchRad,
      target: [hornTargetX, hornTargetY, hornTargetZ],
    };
  });
}

/**
 * Loop-20 South Cliff navigation & story anchors:
 * - `ANCHOR_BOULDER_GAP`: center of the single ~1.85m crumbling cliffside bike gap
 * - `ANCHOR_KAZE_DRIFT_APEX`: Kaze's cliffside turn apex emerging onto the South Cliff ledge
 * - `ANCHOR_PINO_CLIFF_SHOT1`: Pino's vantage with a direct sightline through the waterwheel spokes to `PROP_GEAR_PIN`
 */
export function getSouthCliffLoop20AnchorSpecs(): SouthCliffNamedAnchorSpec[] {
  const gearPinTarget = getGearPinWorldPos();

  const gapX = SOUTH_BOULDER_GAP_SPEC.centerX;
  const gapZ = SOUTH_BOULDER_GAP_SPEC.centerZ;
  const gapY = getGroundY(gapX, gapZ);

  const driftX = -3.2;
  const driftZ = 170.6;
  const driftY = getGroundY(driftX, driftZ);

  const pinoX = 21.5;
  const pinoZ = 171.0;
  const pinoY = getGroundY(pinoX, pinoZ);

  return [
    {
      name: 'ANCHOR_BOULDER_GAP',
      position: [gapX, gapY, gapZ],
      yawRad: Math.PI * 0.5, // Facing +X through the narrow bike gap onto South Cliff ledge
      target: [driftX, driftY, driftZ],
      anchorType: 'south_boulder_bike_gap',
    },
    {
      name: 'ANCHOR_KAZE_DRIFT_APEX',
      position: [driftX, driftY, driftZ],
      yawRad: Math.atan2(pinoX - driftX, pinoZ - driftZ),
      target: [pinoX, pinoY, pinoZ],
      anchorType: 'south_cliff_kaze_drift_apex',
    },
    {
      name: 'ANCHOR_PINO_CLIFF_SHOT1',
      position: [pinoX, pinoY, pinoZ],
      yawRad: Math.atan2(gearPinTarget[0] - pinoX, gearPinTarget[2] - pinoZ),
      target: gearPinTarget,
      anchorType: 'south_cliff_pino_shot1',
    },
  ];
}

function normalizeForMerge(rawGeo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo.clone();
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) {
    const count = g.attributes.position.count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  const keep = new Set(['position', 'normal', 'uv']);
  for (const attrName of Object.keys(g.attributes)) {
    if (!keep.has(attrName)) g.deleteAttribute(attrName);
  }
  return g;
}

class LocalMaterialMerger {
  private buckets = new Map<
    string,
    {
      material: THREE.Material;
      geometries: THREE.BufferGeometry[];
      castShadow: boolean;
      receiveShadow: boolean;
    }
  >();

  add(
    key: string,
    material: THREE.Material,
    geometry: THREE.BufferGeometry,
    matrix: THREE.Matrix4,
    castShadow = true,
    receiveShadow = true,
  ): void {
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { material, geometries: [], castShadow, receiveShadow };
      this.buckets.set(key, bucket);
    }
    const g = normalizeForMerge(geometry);
    g.applyMatrix4(matrix);
    bucket.geometries.push(g);
    bucket.castShadow = bucket.castShadow || castShadow;
    bucket.receiveShadow = bucket.receiveShadow || receiveShadow;
  }

  addBox(
    key: string,
    material: THREE.Material,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
    castShadow = true,
    receiveShadow = true,
  ): void {
    const geo = new THREE.BoxGeometry(w, h, d);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
      new THREE.Vector3(1, 1, 1),
    );
    this.add(key, material, geo, m, castShadow, receiveShadow);
    geo.dispose();
  }

  addRoundedBox(
    key: string,
    material: THREE.Material,
    w: number,
    h: number,
    d: number,
    radius: number,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
    castShadow = true,
    receiveShadow = true,
  ): void {
    const geo = new RoundedBoxGeometry(w, h, d, 2, radius);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
      new THREE.Vector3(1, 1, 1),
    );
    this.add(key, material, geo, m, castShadow, receiveShadow);
    geo.dispose();
  }

  addBeam(
    key: string,
    material: THREE.Material,
    a: THREE.Vector3,
    b: THREE.Vector3,
    width: number,
    depth = width,
    castShadow = true,
    receiveShadow = true,
  ): void {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    if (len < 0.05) return;
    const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
    const quat = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      dir.normalize(),
    );
    const geo = new THREE.BoxGeometry(width, len, depth);
    const m = new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(1, 1, 1));
    this.add(key, material, geo, m, castShadow, receiveShadow);
    geo.dispose();
  }

  addCylinder(
    key: string,
    material: THREE.Material,
    rTop: number,
    rBot: number,
    len: number,
    radialSegs: number,
    a: THREE.Vector3,
    b: THREE.Vector3,
    castShadow = true,
    receiveShadow = true,
  ): void {
    const dir = new THREE.Vector3().subVectors(b, a);
    const actualLen = dir.length();
    if (actualLen < 0.05) return;
    const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
    const quat = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      dir.normalize(),
    );
    const geo = new THREE.CylinderGeometry(rTop, rBot, len > 0 ? len : actualLen, radialSegs);
    const m = new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(1, 1, 1));
    this.add(key, material, geo, m, castShadow, receiveShadow);
    geo.dispose();
  }

  flushTo(parent: THREE.Object3D, prefix: string): THREE.Mesh[] {
    const meshes: THREE.Mesh[] = [];
    for (const [key, bucket] of this.buckets.entries()) {
      if (bucket.geometries.length === 0) continue;
      const merged = mergeGeometries(bucket.geometries, false);
      for (const g of bucket.geometries) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, bucket.material);
      mesh.name = `${prefix}_${key}`;
      mesh.castShadow = bucket.castShadow;
      mesh.receiveShadow = bucket.receiveShadow;
      parent.add(mesh);
      meshes.push(mesh);
    }
    this.buckets.clear();
    return meshes;
  }
}

function playSynthesizedWarHorn(): void {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;

  try {
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const duration = 3.6;

    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.exponentialRampToValueAtTime(0.28, now + 0.32);
    master.gain.setValueAtTime(0.26, now + 2.15);
    master.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.setValueAtTime(220, now);
    lowpass.frequency.exponentialRampToValueAtTime(520, now + 0.45);
    lowpass.frequency.exponentialRampToValueAtTime(260, now + duration);
    lowpass.Q.value = 2.4;

    lowpass.connect(master);
    master.connect(ctx.destination);

    const partials: Array<{ freq: number; type: OscillatorType; gain: number }> = [
      { freq: 58.27, type: 'sawtooth', gain: 0.55 },
      { freq: 58.7, type: 'sawtooth', gain: 0.35 },
      { freq: 116.54, type: 'triangle', gain: 0.42 },
      { freq: 174.61, type: 'sawtooth', gain: 0.22 },
      { freq: 233.08, type: 'sine', gain: 0.14 },
    ];

    for (const p of partials) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = p.type;
      osc.frequency.setValueAtTime(p.freq * 0.96, now);
      osc.frequency.exponentialRampToValueAtTime(p.freq, now + 0.28);
      osc.frequency.setValueAtTime(p.freq, now + 2.2);
      osc.frequency.exponentialRampToValueAtTime(p.freq * 0.975, now + duration);
      g.gain.value = p.gain;
      osc.connect(g);
      g.connect(lowpass);
      osc.start(now);
      osc.stop(now + duration + 0.1);
    }

    window.setTimeout(() => {
      void ctx.close();
    }, (duration + 0.4) * 1000);
  } catch {
    // Ignore autoplay blocks gracefully
  }
}

function addMergedClimberLadder(
  merger: LocalMaterialMerger,
  woodMat: THREE.Material,
  ironMat: THREE.Material,
  x: number,
  yBottom: number,
  yTop: number,
  z: number,
  rotY = 0,
): void {
  const h = Math.max(1.2, yTop - yBottom);
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const toWorld = (lx: number, ly: number, lz: number): THREE.Vector3 =>
    new THREE.Vector3(x + lx * cos + lz * sin, yBottom + ly, z - lx * sin + lz * cos);

  for (const sx of [-0.36, 0.36]) {
    merger.addBeam('TIMBER_DARK', woodMat, toWorld(sx, 0, 0), toWorld(sx, h, 0), 0.14, 0.16);
  }
  const rungCount = Math.floor(h / 0.44);
  for (let i = 1; i <= rungCount; i++) {
    const ry = i * 0.44;
    merger.addBeam(
      'IRON',
      ironMat,
      toWorld(-0.34, ry, 0.04),
      toWorld(0.34, ry, 0.04),
      0.045,
      0.045,
      false,
      false,
    );
  }
}

export function buildHeroSouthHornRig(
  materials: WorldMaterialBank,
): HornRigBuildResult {
  const hornRigRoot = new THREE.Group();
  hornRigRoot.name = 'HERO_HORN_RIG';

  const rig = new THREE.Group();
  rig.name = 'HERO_SOUTH_HORN_RIG';
  hornRigRoot.add(rig);

  // Anchor site outside South Wall (z = +160m) overlooking the y = -30.0m fast-flowing glacial river canyon
  const rigX = 24.0;
  const riverZ = getCanyonCenterZ(rigX); // ~214m
  const wheelX = 10.5; // Monumental 16m waterwheel churning directly in the canyon river rapids
  const wheelZ = Math.min(riverZ - 14.0, 194.5);
  const wheelMetrics = getWaterwheelMetrics(RIVER_WATER_Y);
  const wheelRadius = wheelMetrics.radius; // MASSIVE 16.0m diameter wooden mill wheel!
  const wheelCenterY = wheelMetrics.centerY; // -24.8m -> bottom paddles plunge -2.8m into the -30.0m river!

  const staticMerger = new LocalMaterialMerger();
  const wheelMerger = new LocalMaterialMerger();
  const hornMerger = new LocalMaterialMerger();

  // =========================================================================
  // 1. SOUTH WALL FLUSH SLUICE PORTAL & CLIFF-HUGGING WATERFALL (ZERO FLOATING PLANK!)
  // =========================================================================
  const sluiceBaseY = -1.6;
  // Massive flush stone sluice arch embedded cleanly into the outer South Wall face (z = +160.0m)
  for (const sx of [-2.8, 2.8]) {
    staticMerger.addRoundedBox(
      'STONE_DARK',
      materials.fortressStoneDark,
      1.6,
      7.2,
      2.6,
      0.08,
      wheelX + sx,
      sluiceBaseY + 3.2,
      TOWN_APOTHEM + 0.7,
    );
  }
  staticMerger.addRoundedBox(
    'STONE_DARK',
    materials.fortressStoneDark,
    7.6,
    1.8,
    2.8,
    0.08,
    wheelX,
    sluiceBaseY + 7.1,
    TOWN_APOTHEM + 0.75,
  );
  // Dark shadowed sluice tunnel mouth inside the South Wall
  staticMerger.addBox(
    'IRON_DARK',
    materials.castIronDark,
    4.2,
    5.6,
    0.8,
    wheelX,
    sluiceBaseY + 3.1,
    TOWN_APOTHEM + 0.15,
    0,
    0,
    0,
    false,
    false,
  );
  // Iron sluice gate grating bars across tunnel arch
  for (let bx = -1.6; bx <= 1.61; bx += 0.64) {
    staticMerger.addBox(
      'IRON',
      materials.rustedIron,
      0.11,
      5.4,
      0.11,
      wheelX + bx,
      sluiceBaseY + 3.1,
      TOWN_APOTHEM + 0.72,
    );
  }

  // Undershot 16m waterwheel is driven directly by the rushing canyon river current below (zero floating chute ribbon!)

  // =========================================================================
  // 2. MONUMENTAL 16.0m UNDERSHOT TIMBER-AND-IRON WATERWHEEL (ROTATED 90°!)
  //    - Axle runs strictly along world Z (PERPENDICULAR to the riverbank)
  //    - Paddle rims lie in the world XY plane (PARALLEL to the +X river current!)
  //    - Twin mossy stone masonry piers at wheelZ +- 3.45m channel water cleanly through paddles
  //    - Positive Z rotation (+wheelAngle) drives bottom paddles WITH the +X current!
  // =========================================================================
  const wheelAssembly = new THREE.Group();
  wheelAssembly.name = 'HERO_WATERWHEEL_ASSEMBLY';

  // Two heavy mossy stone masonry river piers on North (-Z) and South (+Z) sides of the axle
  // grounded deep down to y = -44.5m riverbed with upstream (-X) cutwater prows!
  for (const sz of [-3.45, 3.45]) {
    const pierBottom = RIVER_WATER_Y - 14.8;
    const pierTop = wheelCenterY + 2.0;
    const pierH = pierTop - pierBottom;
    // Lower splayed mossy stone masonry base (oriented long along X, parallel to current)
    staticMerger.addRoundedBox(
      'CLIFF_STONE',
      materials.limestoneCliff,
      7.4,
      pierH * 0.56,
      2.75,
      0.16,
      wheelX,
      pierBottom + pierH * 0.28,
      wheelZ + sz,
    );
    // Upstream (-X) angled cutwater prow splitting the rushing river current
    staticMerger.addRoundedBox(
      'CLIFF_STONE',
      materials.limestoneCliff,
      2.5,
      pierH * 0.62,
      2.1,
      0.12,
      wheelX - 3.65,
      pierBottom + pierH * 0.31,
      wheelZ + sz,
      0,
      Math.PI * 0.25,
      0,
    );
    // Upper dressed stone axle bearing tower
    staticMerger.addRoundedBox(
      'STONE_DARK',
      materials.fortressStoneDark,
      5.2,
      pierH * 0.52,
      2.15,
      0.1,
      wheelX,
      pierBottom + pierH * 0.74,
      wheelZ + sz,
    );
    // Heavy oak pillow-block axle cap + forged iron bearing journal strap
    staticMerger.addRoundedBox(
      'TIMBER_DARK',
      materials.houseTimberDark,
      3.6,
      0.78,
      2.25,
      0.06,
      wheelX,
      wheelCenterY - 0.58,
      wheelZ + sz,
    );
    staticMerger.addBox(
      'IRON',
      materials.rustedIron,
      1.65,
      1.15,
      1.65,
      wheelX,
      wheelCenterY,
      wheelZ + sz,
    );
  }

  // Rotating 16.0m waterwheel pivot (axle along world Z -> rotates around local Z in update()!)
  const waterwheelPivot = new THREE.Group();
  waterwheelPivot.name = 'HERO_WATERWHEEL_PIVOT';
  waterwheelPivot.position.set(wheelX, wheelCenterY, wheelZ);
  waterwheelPivot.userData.waterwheelDiameterM = wheelRadius * 2;
  waterwheelPivot.userData.waterwheelAxleAxis = wheelMetrics.axleAxis;
  waterwheelPivot.userData.undershotSpinSign = wheelMetrics.undershotSpinSign;

  // Massive forged-iron & oak-bound drive axle spanning 9.8m along world Z across both piers
  const axleGeo = new THREE.CylinderGeometry(0.64, 0.64, 9.8, 14);
  axleGeo.rotateX(Math.PI * 0.5);
  wheelMerger.add('WHEEL_IRON', materials.rustedIron, axleGeo, new THREE.Matrix4());
  axleGeo.dispose();

  // Heavy forged-iron crank cheek & eccentric drive pin protruding on the North (-Z) side of the axle
  const crankArmGeo = new THREE.BoxGeometry(0.75, 2.35, 0.52);
  wheelMerger.add(
    'WHEEL_IRON',
    materials.rustedIron,
    crankArmGeo,
    new THREE.Matrix4().makeTranslation(0, 0.95, -4.55),
  );
  crankArmGeo.dispose();
  const crankPinGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.95, 10);
  crankPinGeo.rotateX(Math.PI * 0.5);
  wheelMerger.add(
    'WHEEL_IRON',
    materials.rustedIron,
    crankPinGeo,
    new THREE.Matrix4().makeTranslation(0, 1.85, -4.95),
  );
  crankPinGeo.dispose();

  // Flanged forged-iron hub plates & bolt collars along Z
  for (const sz of [-2.15, 0, 2.15]) {
    const hubGeo = new THREE.CylinderGeometry(1.48, 1.48, 0.54, 14);
    hubGeo.rotateX(Math.PI * 0.5);
    wheelMerger.add(
      'WHEEL_IRON',
      materials.rustedIron,
      hubGeo,
      new THREE.Matrix4().makeTranslation(0, 0, sz),
    );
    hubGeo.dispose();
  }

  // Triple massive laminated oak rims in the XY plane (PARALLEL to +X river flow, true 16.0m diameter!)
  for (const sz of [-2.15, 0, 2.15]) {
    const isOuter = Math.abs(sz) > 0.5;
    const outerRimGeo = new THREE.TorusGeometry(wheelRadius - 0.24, isOuter ? 0.4 : 0.3, 8, 32);
    wheelMerger.add(
      'WHEEL_TIMBER',
      materials.weatheredTimber,
      outerRimGeo,
      new THREE.Matrix4().makeTranslation(0, 0, sz),
    );
    outerRimGeo.dispose();

    const innerRimGeo = new THREE.TorusGeometry(wheelRadius - 1.58, isOuter ? 0.3 : 0.22, 6, 28);
    wheelMerger.add(
      'WHEEL_TIMBER_DARK',
      materials.houseTimberDark,
      innerRimGeo,
      new THREE.Matrix4().makeTranslation(0, 0, sz),
    );
    innerRimGeo.dispose();

    // Iron tire hoop banding around outer oak rim
    if (isOuter) {
      const ironBandGeo = new THREE.TorusGeometry(wheelRadius + 0.08, 0.11, 6, 32);
      wheelMerger.add(
        'WHEEL_IRON',
        materials.rustedIron,
        ironBandGeo,
        new THREE.Matrix4().makeTranslation(0, 0, sz),
      );
      ironBandGeo.dispose();
    }

    // Inner mid-radius truss ring for monumental industrial carpentry silhouette
    const midRimGeo = new THREE.TorusGeometry(wheelRadius * 0.52, 0.22, 6, 20);
    wheelMerger.add(
      'WHEEL_TIMBER_DARK',
      materials.houseTimberDark,
      midRimGeo,
      new THREE.Matrix4().makeTranslation(0, 0, sz),
    );
    midRimGeo.dispose();
  }

  // 16 heavy radial timber spokes + tangential chord braces in XY plane + Z cross-tie struts
  const spokeCount = 16;
  for (let i = 0; i < spokeCount; i++) {
    const ang = (i / spokeCount) * Math.PI * 2;
    const cx = Math.cos(ang);
    const cy = Math.sin(ang);
    for (const sz of [-2.15, 2.15]) {
      wheelMerger.addBeam(
        'WHEEL_TIMBER_DARK',
        materials.houseTimberDark,
        new THREE.Vector3(cx * 0.85, cy * 0.85, sz),
        new THREE.Vector3(cx * (wheelRadius - 0.35), cy * (wheelRadius - 0.35), sz),
        0.3,
        0.34,
      );
      if (i % 2 === 0) {
        const angNext = ((i + 1) / spokeCount) * Math.PI * 2;
        wheelMerger.addBeam(
          'WHEEL_TIMBER',
          materials.weatheredTimber,
          new THREE.Vector3(cx * (wheelRadius * 0.48), cy * (wheelRadius * 0.48), sz),
          new THREE.Vector3(
            Math.cos(angNext) * (wheelRadius - 1.58),
            Math.sin(angNext) * (wheelRadius - 1.58),
            sz,
          ),
          0.22,
          0.24,
        );
      }
    }
    if (i % 2 === 0) {
      wheelMerger.addBeam(
        'WHEEL_TIMBER_DARK',
        materials.houseTimberDark,
        new THREE.Vector3(cx * (wheelRadius * 0.52), cy * (wheelRadius * 0.52), -2.15),
        new THREE.Vector3(cx * (wheelRadius * 0.52), cy * (wheelRadius * 0.52), 2.15),
        0.24,
        0.24,
      );
    }
  }

  // 32 heavy paddles coated permanently in thick viscous black river-silt (#090A0C, roughness 0.15)!
  const paddleCount = 32;
  for (let i = 0; i < paddleCount; i++) {
    const ang = (i / paddleCount) * Math.PI * 2;
    const px = Math.cos(ang) * (wheelRadius - 0.58);
    const py = Math.sin(ang) * (wheelRadius - 0.58);
    // Radial paddle blade coated in glossy viscous black river-silt
    wheelMerger.addBox(
      'WHEEL_PADDLES_SILT',
      materials.blackSiltPaddles,
      1.48,
      0.18,
      4.65,
      px,
      py,
      0,
      0,
      0,
      ang + 0.16,
    );
    // Forged iron edge-shod strap protecting each paddle tip
    const ix = Math.cos(ang) * (wheelRadius - 0.05);
    const iy = Math.sin(ang) * (wheelRadius - 0.05);
    wheelMerger.addBox(
      'WHEEL_IRON',
      materials.rustedIron,
      0.26,
      0.22,
      4.72,
      ix,
      iy,
      0,
      0,
      0,
      ang + 0.16,
      false,
      true,
    );
    // Inner sole backing plank also drenched in viscous black silt
    const bx = Math.cos(ang) * (wheelRadius - 1.32);
    const by = Math.sin(ang) * (wheelRadius - 1.32);
    wheelMerger.addBox(
      'WHEEL_PADDLES_SILT',
      materials.blackSiltPaddles,
      0.72,
      0.16,
      4.42,
      bx,
      by,
      0,
      0,
      0,
      ang + Math.PI * 0.5,
      false,
      true,
    );
  }

  wheelMerger.flushTo(waterwheelPivot, 'WATERWHEEL_16M');
  wheelAssembly.add(waterwheelPivot);

  // =========================================================================
  // 2a. LOOP-20 BARRED SOUTH CLIFF GORGE (`SOUTH_CANYON_RIVER_GRATE`)
  //     Heavy rusted vertical iron river-grate bars sealing the canyon river channel
  //     directly beneath the 16m waterwheel & 15m brass horn!
  // =========================================================================
  const grateX = rigX; // x = 24.0m directly beneath the 15m brass horn tower & downstream of waterwheel
  const grateCenterZ = getCanyonCenterZ(grateX);
  const grateHalfSpanZ = 33.0;
  const grateBotY = -44.0;
  const grateTopY = -18.5; // Rises 11.5m above RIVER_WATER_Y (-30.0m) sealing the gorge channel completely
  const grateH = grateTopY - grateBotY;
  const grateMidY = (grateBotY + grateTopY) * 0.5;

  const riverGrateMarker = new THREE.Group();
  riverGrateMarker.name = 'SOUTH_CANYON_RIVER_GRATE';
  riverGrateMarker.position.set(grateX, RIVER_WATER_Y, grateCenterZ);
  riverGrateMarker.userData.barCount = 29;
  rig.add(riverGrateMarker);

  // 29 massive rusted vertical iron river-grate bars anchored into riverbed & gorge ledges
  for (let bz = grateCenterZ - grateHalfSpanZ; bz <= grateCenterZ + grateHalfSpanZ + 0.1; bz += 2.35) {
    staticMerger.addBox(
      'IRON',
      materials.rustedIron,
      0.44,
      grateH,
      0.44,
      grateX,
      grateMidY,
      bz,
    );
    // Pointed anti-climb iron finial atop each grate bar
    const tipGeo = new THREE.ConeGeometry(0.32, 1.05, 4);
    staticMerger.add(
      'IRON',
      materials.rustedIron,
      tipGeo,
      new THREE.Matrix4().makeTranslation(grateX, grateTopY + 0.52, bz),
    );
    tipGeo.dispose();
  }
  // 3 Heavy horizontal rusted iron cross-girders bolting the river-grate into both cliff walls
  for (const gy of [-29.0, -24.0, -19.2]) {
    staticMerger.addBox(
      'IRON_DARK',
      materials.castIronDark,
      0.72,
      0.68,
      grateHalfSpanZ * 2 + 6.0,
      grateX,
      gy,
      grateCenterZ,
    );
  }
  // Stone abutment sockets anchoring both ends of the river grate cleanly into the gorge cliffs
  for (const side of [-1, 1]) {
    staticMerger.addRoundedBox(
      'STONE_DARK',
      materials.fortressStoneDark,
      3.6,
      grateH * 0.65,
      4.4,
      0.16,
      grateX,
      -26.5,
      grateCenterZ + side * (grateHalfSpanZ + 1.8),
    );
  }

  // =========================================================================
  // 2b. DIRECTIONAL DOWNSTREAM BLACK-SILT CHURN & SPRAY
  //     (Permanent dark viscous silt churn streaming +X behind paddles, excludeFromGlbExport = true!)
  // =========================================================================
  const splashGroup = new THREE.Group();
  splashGroup.name = 'WATERWHEEL_SPLASH_FOAM';
  splashGroup.userData.excludeFromGlbExport = true;

  // Elongated directional dark silt-froth streak CanvasTexture
  const foamStreakCanvas = document.createElement('canvas');
  foamStreakCanvas.width = 256;
  foamStreakCanvas.height = 128;
  const fCtx = foamStreakCanvas.getContext('2d')!;
  const fImg = fCtx.createImageData(256, 128);
  for (let y = 0; y < 128; y++) {
    const v = y / 127;
    const edgeZ = Math.sin(v * Math.PI);
    for (let x = 0; x < 256; x++) {
      const u = x / 255;
      const tailFade = Math.sin(Math.min(1, u * 4.5) * Math.PI * 0.5) * Math.pow(1 - u, 1.35);
      const streakA = fbm2D(u * 4.2, v * 11.5, 3, 4127);
      const streakB = fbm2D(u * 10.5, v * 22.0 + streakA * 1.4, 2, 8821);
      const alpha = Math.max(
        0,
        Math.min(1, (streakA * 0.58 + streakB * 0.42 - 0.28) * 1.85 * edgeZ * tailFade),
      );
      const p = (y * 256 + x) * 4;
      fImg.data[p] = 44;
      fImg.data[p + 1] = 48;
      fImg.data[p + 2] = 54;
      fImg.data[p + 3] = Math.round(alpha * 205);
    }
  }
  fCtx.putImageData(fImg, 0, 0);
  const foamStreakTex = new THREE.CanvasTexture(foamStreakCanvas);
  foamStreakTex.colorSpace = THREE.SRGBColorSpace;
  foamStreakTex.wrapS = THREE.RepeatWrapping;
  foamStreakTex.wrapT = THREE.ClampToEdgeWrapping;

  const downstreamFoamMat = new THREE.MeshBasicMaterial({
    map: foamStreakTex,
    color: 0x353940,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  // Twin overlapping directional black-silt churn ribbons streaming +X downstream behind paddles
  const foamRibbonGeo = new THREE.PlaneGeometry(34.0, 9.2);
  foamRibbonGeo.rotateX(-Math.PI * 0.5);
  const downstreamFoamPrimary = new THREE.Mesh(foamRibbonGeo, downstreamFoamMat);
  downstreamFoamPrimary.name = 'WATERWHEEL_DOWNSTREAM_FOAM_PRIMARY';
  downstreamFoamPrimary.position.set(wheelX + 16.5, RIVER_WATER_Y + 0.14, wheelZ);
  downstreamFoamPrimary.userData.excludeFromGlbExport = true;
  splashGroup.add(downstreamFoamPrimary);

  const foamRibbonGeo2 = new THREE.PlaneGeometry(22.0, 6.2);
  foamRibbonGeo2.rotateX(-Math.PI * 0.5);
  const downstreamFoamCore = new THREE.Mesh(foamRibbonGeo2, downstreamFoamMat);
  downstreamFoamCore.name = 'WATERWHEEL_DOWNSTREAM_FOAM_CORE';
  downstreamFoamCore.position.set(wheelX + 10.5, RIVER_WATER_Y + 0.21, wheelZ);
  downstreamFoamCore.userData.excludeFromGlbExport = true;
  splashGroup.add(downstreamFoamCore);

  // Dark viscous black-silt paddle-exit spray plumes strictly on the downstream (+X) side
  const sprayCanvas = document.createElement('canvas');
  sprayCanvas.width = 128;
  sprayCanvas.height = 128;
  const sCtx = sprayCanvas.getContext('2d')!;
  const sGrad = sCtx.createRadialGradient(64, 68, 8, 64, 64, 60);
  sGrad.addColorStop(0.0, 'rgba(32, 36, 42, 0.58)');
  sGrad.addColorStop(0.45, 'rgba(22, 25, 30, 0.26)');
  sGrad.addColorStop(0.8, 'rgba(16, 18, 22, 0.08)');
  sGrad.addColorStop(1.0, 'rgba(12, 14, 18, 0.0)');
  sCtx.fillStyle = sGrad;
  sCtx.fillRect(0, 0, 128, 128);
  const sprayTex = new THREE.CanvasTexture(sprayCanvas);
  sprayTex.colorSpace = THREE.SRGBColorSpace;

  const sprayMat = new THREE.MeshBasicMaterial({
    map: sprayTex,
    color: 0x2a2e36,
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const sprayGeo = new THREE.PlaneGeometry(7.2, 5.4);
  const sprayConfigs: Array<{ ox: number; oy: number; oz: number; ry: number; sx: number }> = [
    { ox: 4.8, oy: 2.2, oz: -1.6, ry: -0.35, sx: 1.05 },
    { ox: 6.4, oy: 2.9, oz: 1.5, ry: 0.28, sx: 1.18 },
    { ox: 10.2, oy: 1.8, oz: 0.2, ry: -0.18, sx: 1.32 },
    { ox: 14.8, oy: 1.3, oz: -1.1, ry: 0.42, sx: 1.24 },
  ];
  const sprayInst = new THREE.InstancedMesh(sprayGeo, sprayMat, sprayConfigs.length);
  sprayInst.name = 'WATERWHEEL_DOWNSTREAM_SPRAY';
  sprayInst.userData.excludeFromGlbExport = true;
  const sprayDummy = new THREE.Object3D();
  const updateSprayMatrices = (phase: number) => {
    for (let i = 0; i < sprayConfigs.length; i++) {
      const cfg = sprayConfigs[i];
      const bob = Math.sin(phase * 2.4 + i * 1.7) * 0.55;
      const sway = 0.92 + Math.cos(phase * 1.9 + i * 1.35) * 0.14;
      sprayDummy.position.set(
        wheelX + cfg.ox + Math.sin(phase * 1.6 + i) * 0.45,
        RIVER_WATER_Y + cfg.oy + bob,
        wheelZ + cfg.oz,
      );
      sprayDummy.rotation.set(0, cfg.ry, 0);
      sprayDummy.scale.set(cfg.sx * sway, sway, 1.0);
      sprayDummy.updateMatrix();
      sprayInst.setMatrixAt(i, sprayDummy.matrix);
    }
    sprayInst.instanceMatrix.needsUpdate = true;
  };
  updateSprayMatrices(0);
  splashGroup.add(sprayInst);
  wheelAssembly.add(splashGroup);

  rig.add(wheelAssembly);

  // =========================================================================
  // 3. HEAVY CROSS-BRACED TIMBER-AND-IRON A-FRAME INDUSTRIAL TOWER & GEARHOUSE
  //    (Grounded cleanly into 4 solid bedrock stone piers — ZERO protruding slope concrete blocks!)
  // =========================================================================
  const deckY = 19.6;
  const towerZ = 181.5;
  const baseSpanX = 7.4;
  const baseSpanZ = 6.4;
  const topSpanX = 5.4;
  const topSpanZ = 5.0;

  const legSpecs: Array<{ bx: number; bz: number; tx: number; tz: number }> = [
    { bx: rigX - baseSpanX, bz: towerZ - baseSpanZ, tx: rigX - topSpanX, tz: towerZ - topSpanZ },
    { bx: rigX + baseSpanX, bz: towerZ - baseSpanZ, tx: rigX + topSpanX, tz: towerZ - topSpanZ },
    { bx: rigX - baseSpanX, bz: towerZ + baseSpanZ, tx: rigX - topSpanX, tz: towerZ + topSpanZ },
    { bx: rigX + baseSpanX, bz: towerZ + baseSpanZ, tx: rigX + topSpanX, tz: towerZ + topSpanZ },
  ];

  const legBases: number[] = [];
  for (let i = 0; i < legSpecs.length; i++) {
    const leg = legSpecs[i];
    // Sample minimum terrain around pier footprint so pier ALWAYS roots deeply into cliff bedrock
    const gyCenter = getGroundY(leg.bx, leg.bz);
    const gySouth = getGroundY(leg.bx, leg.bz + 1.8);
    const gyMin = Math.min(gyCenter, gySouth);
    const plinthTopY = Math.max(gyCenter + 2.2, -16.5);
    const plinthBotY = gyMin - 6.5;
    const plinthH = Math.max(5.5, plinthTopY - plinthBotY);

    // Tapered mossy limestone bedrock pier (blends organically into cliff rock, zero floating block!)
    staticMerger.addRoundedBox(
      'CLIFF_STONE',
      materials.limestoneCliff,
      3.4,
      plinthH * 0.6,
      3.4,
      0.18,
      leg.bx,
      plinthBotY + plinthH * 0.3,
      leg.bz,
    );
    staticMerger.addRoundedBox(
      'STONE_DARK',
      materials.fortressStoneDark,
      2.65,
      plinthH * 0.45,
      2.65,
      0.12,
      leg.bx,
      plinthBotY + plinthH * 0.775,
      leg.bz,
    );
    // Iron anchor shoe bolting the heavy A-frame timber leg to the stone pier
    staticMerger.addRoundedBox(
      'IRON',
      materials.rustedIron,
      1.65,
      0.95,
      1.65,
      0.06,
      leg.bx,
      plinthTopY + 0.35,
      leg.bz,
    );
    legBases.push(plinthTopY + 0.55);

    // Massive 1.02m × 1.02m battered A-frame corner timber leg
    staticMerger.addBeam(
      'TIMBER_DARK',
      materials.houseTimberDark,
      new THREE.Vector3(leg.bx, plinthTopY + 0.35, leg.bz),
      new THREE.Vector3(leg.tx, deckY + 0.2, leg.tz),
      1.02,
      1.02,
    );

    // Heavy iron corner gusset straps wrapping each A-frame leg
    for (const strapY of [plinthTopY + 3.0, 4.5, 11.8, deckY - 1.2]) {
      if (strapY > plinthTopY + 1.0 && strapY < deckY) {
        const t = (strapY - (plinthTopY + 0.35)) / Math.max(1, deckY + 0.2 - (plinthTopY + 0.35));
        const sx = leg.bx + (leg.tx - leg.bx) * t;
        const sz = leg.bz + (leg.tz - leg.bz) * t;
        staticMerger.addBox('IRON', materials.rustedIron, 1.18, 0.38, 1.18, sx, strapY, sz);
      }
    }
  }

  // Heavy horizontal cross-beams + dramatic industrial timber-and-iron X-bracing across all 4 A-frame faces
  const bentLevels = [-5.5, 4.5, 12.2, deckY - 0.6];
  const sampleLegAtY = (idx: number, y: number): { pos: THREE.Vector3; valid: boolean } => {
    const leg = legSpecs[idx];
    const baseY = legBases[idx];
    const t = Math.max(0, Math.min(1, (y - baseY) / Math.max(1, deckY + 0.2 - baseY)));
    return {
      pos: new THREE.Vector3(
        leg.bx + (leg.tx - leg.bx) * t,
        y,
        leg.bz + (leg.tz - leg.bz) * t,
      ),
      valid: y >= baseY + 0.8,
    };
  };

  const perimeterEdges: Array<[number, number]> = [
    [0, 1],
    [1, 3],
    [3, 2],
    [2, 0],
  ];

  for (let li = 0; li < bentLevels.length; li++) {
    const levelY = bentLevels[li];
    for (const [ia, ib] of perimeterEdges) {
      const a = sampleLegAtY(ia, levelY);
      const b = sampleLegAtY(ib, levelY);
      if (!a.valid || !b.valid) continue;
      // Heavy horizontal oak cap girder
      staticMerger.addBeam('TIMBER_DARK', materials.houseTimberDark, a.pos, b.pos, 0.66, 0.76);
      // Heavy corner iron tie-bolts + diagonal X-brace between this level and the next level up!
      if (li < bentLevels.length - 1) {
        const nextY = bentLevels[li + 1];
        const aTop = sampleLegAtY(ia, nextY);
        const bTop = sampleLegAtY(ib, nextY);
        if (aTop.valid && bTop.valid) {
          staticMerger.addBeam('TIMBER_LIGHT', materials.weatheredTimber, a.pos, bTop.pos, 0.36, 0.36);
          staticMerger.addBeam('TIMBER_LIGHT', materials.weatheredTimber, b.pos, aTop.pos, 0.36, 0.36);
          // Central forged-iron X-brace hub plate
          const mid = a.pos.clone().add(bTop.pos).multiplyScalar(0.5);
          staticMerger.addBox('IRON', materials.rustedIron, 0.78, 0.78, 0.56, mid.x, mid.y, mid.z);
        }
      }
    }
  }

  // Twin heavy diagonal oak buttress raker struts bracing the A-frame tower back into the South Wall cliff rim
  for (const sx of [-4.4, 4.4]) {
    const rimAnchorY = getGroundY(rigX + sx, TOWN_APOTHEM + 2.4) - 0.6;
    staticMerger.addBeam(
      'TIMBER_DARK',
      materials.houseTimberDark,
      new THREE.Vector3(rigX + sx, rimAnchorY, TOWN_APOTHEM + 2.4),
      new THREE.Vector3(rigX + sx, deckY - 1.2, towerZ - topSpanZ + 0.4),
      0.74,
      0.74,
    );
  }

  // Heavy oak planked main working deck at y = 19.6m with projecting corbel joists
  staticMerger.addRoundedBox(
    'TIMBER_LIGHT',
    materials.weatheredTimber,
    topSpanX * 2 + 2.2,
    0.66,
    topSpanZ * 2 + 2.2,
    0.05,
    rigX,
    deckY,
    towerZ,
  );
  for (let jx = -topSpanX; jx <= topSpanX + 0.1; jx += 2.15) {
    staticMerger.addBox(
      'TIMBER_DARK',
      materials.houseTimberDark,
      0.44,
      0.58,
      topSpanZ * 2 + 2.8,
      rigX + jx,
      deckY - 0.58,
      towerZ,
    );
  }

  // Lower gearhouse machinery deck at y = 12.2m (supports drive shaft bearings & flywheel access)
  const midDeckY = 12.2;
  staticMerger.addBox(
    'TIMBER_LIGHT',
    materials.weatheredTimber,
    topSpanX * 2 + 1.4,
    0.46,
    topSpanZ * 2 + 1.4,
    rigX,
    midDeckY,
    towerZ,
  );

  // Heavy grounded timber maintenance bridge linking South Cliff Trail (z = 168.5m) squarely into the tower landing
  const bridgeX = rigX + topSpanX + 1.2;
  const bridgeZStart = 168.2;
  const bridgeZEnd = towerZ + 0.6;
  const bridgeLen = bridgeZEnd - bridgeZStart;
  const bridgeMidZ = (bridgeZStart + bridgeZEnd) * 0.5;
  const rimY = getGroundY(bridgeX, bridgeZStart + 0.8);
  const bridgeDeckY = rimY + 0.32;
  staticMerger.addBox(
    'TIMBER_LIGHT',
    materials.weatheredTimber,
    2.8,
    0.36,
    bridgeLen,
    bridgeX,
    bridgeDeckY,
    bridgeMidZ,
  );
  // Twin stone-and-timber bridge trestle bents rooted deep into the cliff slope (zero floating walkway!)
  for (const bz of [bridgeZStart + 2.2, bridgeMidZ + 1.2, bridgeZEnd - 1.2]) {
    const bGroundY = getGroundY(bridgeX, bz);
    const colBot = Math.min(bGroundY - 3.5, bridgeDeckY - 6.0);
    const colH = Math.max(2.0, bridgeDeckY - colBot);
    for (const bxOff of [-1.05, 1.05]) {
      staticMerger.addBox(
        'TIMBER_DARK',
        materials.houseTimberDark,
        0.36,
        colH,
        0.36,
        bridgeX + bxOff,
        colBot + colH * 0.5,
        bz,
      );
    }
  }
  // Sturdy handrail posts + horizontal safety rails along both bridge sides
  for (const bxOff of [-1.25, 1.25]) {
    staticMerger.addBox(
      'TIMBER_LIGHT',
      materials.weatheredTimber,
      0.16,
      0.16,
      bridgeLen,
      bridgeX + bxOff,
      bridgeDeckY + 1.02,
      bridgeMidZ,
    );
    for (let pz = bridgeZStart + 0.6; pz <= bridgeZEnd - 0.4; pz += 2.6) {
      staticMerger.addBox(
        'TIMBER_DARK',
        materials.houseTimberDark,
        0.16,
        1.1,
        0.16,
        bridgeX + bxOff,
        bridgeDeckY + 0.55,
        pz,
      );
    }
  }

  // Cliffside climber ladders servicing the Horn Rig
  addMergedClimberLadder(
    staticMerger,
    materials.houseTimberDark,
    materials.rustedIron,
    rigX + topSpanX + 0.65,
    rimY + 0.3,
    deckY + 0.5,
    towerZ - 2.0,
    Math.PI * 0.5,
  );
  addMergedClimberLadder(
    staticMerger,
    materials.houseTimberDark,
    materials.rustedIron,
    rigX - topSpanX - 0.65,
    Math.max(wheelCenterY + 3.0, getGroundY(rigX - topSpanX, towerZ)),
    midDeckY + 0.3,
    towerZ + 1.8,
    -Math.PI * 0.5,
  );

  // Heavy timber parapet safety railings around the top working deck
  for (let rx = -topSpanX; rx <= topSpanX + 0.1; rx += 2.7) {
    for (const rz of [-topSpanZ - 0.55, topSpanZ + 0.55]) {
      staticMerger.addBox(
        'TIMBER_DARK',
        materials.houseTimberDark,
        0.24,
        1.24,
        0.24,
        rigX + rx,
        deckY + 0.84,
        towerZ + rz,
      );
    }
  }
  for (const rz of [-topSpanZ - 0.55, topSpanZ + 0.55]) {
    staticMerger.addBox(
      'TIMBER_LIGHT',
      materials.weatheredTimber,
      topSpanX * 2 + 1.4,
      0.18,
      0.22,
      rigX,
      deckY + 1.36,
      towerZ + rz,
    );
  }

  // =========================================================================
  // 3b. BULKY TIMBER-AND-LEATHER BELLOWS CHAMBER, EXPOSED FLYWHEEL,
  //     ANIMATED IRON CRANK ROD & TARGETABLE `PROP_HORN_GEAR_PIN`
  // =========================================================================
  const bellowsLeatherMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#3a2518'),
    roughness: 0.78,
    metalness: 0.04,
  });
  const machinedSteelMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#d2dae2'),
    roughness: 0.24,
    metalness: 0.92,
  });

  const hornBasePos = new THREE.Vector3(rigX, deckY + 3.4, towerZ + 2.8);

  // Heavy oak bellows housing base & overhead iron compression frame
  staticMerger.addRoundedBox(
    'TIMBER_DARK',
    materials.houseTimberDark,
    5.4,
    1.15,
    5.6,
    0.08,
    rigX,
    deckY + 0.82,
    towerZ + 2.2,
  );
  // Twin iron guide stanchions flanking the leather bellows
  for (const sx of [-2.65, 2.65]) {
    for (const sz of [-0.2, 4.4]) {
      staticMerger.addBox(
        'IRON',
        materials.rustedIron,
        0.34,
        5.2,
        0.34,
        rigX + sx,
        deckY + 3.0,
        towerZ + sz,
      );
    }
  }
  // Thick iron air-manifold duct joining the bellows chamber directly into the horn throat
  staticMerger.addCylinder(
    'IRON',
    materials.rustedIron,
    0.85,
    1.05,
    0,
    12,
    new THREE.Vector3(rigX, deckY + 3.3, towerZ + 2.2),
    hornBasePos.clone().add(new THREE.Vector3(0, 0.2, -0.4)),
  );

  // Bulky accordion-pleated leather bellows chamber (animated vertical pumping!)
  const bellowsGroup = new THREE.Group();
  bellowsGroup.name = 'HORN_LEATHER_BELLOWS';
  bellowsGroup.position.set(rigX, deckY + 1.38, towerZ + 2.2);
  const bellowsMerger = new LocalMaterialMerger();
  const pleatCount = 5;
  for (let p = 0; p < pleatCount; p++) {
    const py = 0.38 + p * 0.64;
    // Bulging oiled dark-leather fold
    bellowsMerger.addRoundedBox(
      'LEATHER',
      bellowsLeatherMat,
      4.85,
      0.46,
      4.95,
      0.16,
      0,
      py,
      0,
    );
    // Iron stiffening rib between pleats
    bellowsMerger.addBox(
      'IRON',
      materials.rustedIron,
      5.05,
      0.12,
      5.15,
      0,
      py + 0.30,
      0,
    );
  }
  // Heavy oak & iron upper compression lid on top of the leather bellows
  bellowsMerger.addRoundedBox(
    'TIMBER_LIGHT',
    materials.weatheredTimber,
    5.35,
    0.52,
    5.45,
    0.08,
    0,
    pleatCount * 0.64 + 0.38,
    0,
  );
  bellowsMerger.flushTo(bellowsGroup, 'BELLOWS_CHAMBER');
  rig.add(bellowsGroup);

  // Exposed massive cast-iron spoked flywheel + gear-clutch mounted on the West/Cliff-facing side of the gearhouse
  // (clearly visible from the South Cliff Overlook & Pino's climax vantage!)
  const flywheelPos = new THREE.Vector3(rigX - topSpanX - 0.55, deckY - 1.6, towerZ + 0.6);
  // Heavy steel axle journal housing protruding out of the gearhouse
  staticMerger.addRoundedBox(
    'IRON_DARK',
    materials.castIronDark,
    1.6,
    1.6,
    1.8,
    0.08,
    flywheelPos.x + 0.75,
    flywheelPos.y,
    flywheelPos.z,
  );
  // Secondary toothed pinion gear housing directly adjacent to the flywheel
  staticMerger.addCylinder(
    'IRON_DARK',
    materials.castIronDark,
    1.35,
    1.35,
    0.65,
    16,
    new THREE.Vector3(flywheelPos.x + 0.6, flywheelPos.y + 2.1, flywheelPos.z + 1.15),
    new THREE.Vector3(flywheelPos.x + 1.25, flywheelPos.y + 2.1, flywheelPos.z + 1.15),
  );

  const flywheelPivot = new THREE.Group();
  flywheelPivot.name = 'HORN_EXPOSED_FLYWHEEL';
  flywheelPivot.position.copy(flywheelPos);
  const fwMerger = new LocalMaterialMerger();
  const fwRadius = 3.15;
  const fwRimGeo = new THREE.TorusGeometry(fwRadius, 0.32, 10, 28);
  fwRimGeo.rotateY(Math.PI * 0.5);
  fwMerger.add('IRON_DARK', materials.castIronDark, fwRimGeo, new THREE.Matrix4());
  fwRimGeo.dispose();
  const fwInnerGeo = new THREE.TorusGeometry(fwRadius * 0.58, 0.16, 8, 20);
  fwInnerGeo.rotateY(Math.PI * 0.5);
  fwMerger.add('IRON', materials.rustedIron, fwInnerGeo, new THREE.Matrix4());
  fwInnerGeo.dispose();
  const fwHubGeo = new THREE.CylinderGeometry(0.72, 0.72, 0.95, 14);
  fwHubGeo.rotateZ(Math.PI * 0.5);
  fwMerger.add('IRON', materials.rustedIron, fwHubGeo, new THREE.Matrix4());
  fwHubGeo.dispose();
  for (let s = 0; s < 8; s++) {
    const sa = (s / 8) * Math.PI * 2;
    fwMerger.addBeam(
      'IRON_DARK',
      materials.castIronDark,
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, Math.cos(sa) * fwRadius, Math.sin(sa) * fwRadius),
      0.24,
      0.28,
    );
  }
  fwMerger.flushTo(flywheelPivot, 'FLYWHEEL');
  rig.add(flywheelPivot);

  // Loop-20 / v3 Targetable, Shatterable Steel Gear-Pin (`PROP_GEAR_PIN`)
  // Positioned behind BOTH waterwheel spoke planes on the South axle clutch yoke (12.7, -27.4, 197.7)
  // so Pino's bullet ray from `ANCHOR_PINO_CLIFF_SHOT1` threads cleanly through an open spoke gap
  // at `WATERWHEEL_CLEAR_SHOT_PHASE_RAD`!
  const [pinWX, pinWY, pinWZ] = getGearPinWorldPos();
  const gearPinGroup = new THREE.Group();
  gearPinGroup.name = 'PROP_GEAR_PIN';
  gearPinGroup.position.set(pinWX, pinWY, pinWZ);
  gearPinGroup.userData.shattered = false;
  gearPinGroup.userData.clearShotPhaseRad = WATERWHEEL_CLEAR_SHOT_PHASE_RAD;

  // Heavy iron clutch clevis bracket anchored to the South waterwheel pier supporting PROP_GEAR_PIN
  staticMerger.addRoundedBox(
    'IRON_DARK',
    materials.castIronDark,
    1.55,
    2.45,
    1.35,
    0.08,
    pinWX,
    pinWY - 0.75,
    pinWZ + 0.85,
  );

  const pinShaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.24, 0.22, 2.05, 16),
    machinedSteelMat,
  );
  pinShaft.name = 'PROP_GEAR_PIN_SHAFT';
  pinShaft.rotation.x = Math.PI * 0.5;
  pinShaft.castShadow = true;
  gearPinGroup.add(pinShaft);

  const pinCollar = new THREE.Mesh(
    new THREE.TorusGeometry(0.42, 0.11, 8, 18),
    materials.oxidizedBrass,
  );
  pinCollar.name = 'PROP_GEAR_PIN_COLLAR';
  pinCollar.position.z = -0.45;
  pinCollar.castShadow = true;
  gearPinGroup.add(pinCollar);

  const pinLoop = new THREE.Mesh(
    new THREE.TorusGeometry(0.48, 0.095, 8, 18),
    machinedSteelMat,
  );
  pinLoop.name = 'PROP_GEAR_PIN_RING';
  pinLoop.position.set(0, 0.0, -1.08);
  pinLoop.rotation.y = Math.PI * 0.5;
  pinLoop.castShadow = true;
  gearPinGroup.add(pinLoop);
  rig.add(gearPinGroup);

  // Shatter shrapnel fragments for PROP_GEAR_PIN (strictly tagged excludeFromGlbExport = true!)
  const pinShardsGroup = new THREE.Group();
  pinShardsGroup.name = 'PROP_GEAR_PIN_SHARDS';
  pinShardsGroup.position.copy(gearPinGroup.position);
  pinShardsGroup.visible = false;
  pinShardsGroup.userData.excludeFromGlbExport = true;
  const pinShardGeo = new THREE.OctahedronGeometry(0.22, 0);
  interface PinShard {
    mesh: THREE.Mesh;
    vx: number;
    vy: number;
    vz: number;
    rx: number;
    ry: number;
  }
  const pinShards: PinShard[] = [];
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2;
    const shard = new THREE.Mesh(pinShardGeo, i % 3 === 0 ? materials.oxidizedBrass : machinedSteelMat);
    shard.userData.excludeFromGlbExport = true;
    pinShardsGroup.add(shard);
    pinShards.push({
      mesh: shard,
      vx: Math.cos(ang) * (2.6 + (i % 3) * 1.1),
      vy: 2.2 + (i % 4) * 0.9,
      vz: Math.sin(ang) * (2.4 + (i % 2) * 1.2) - 1.5,
      rx: 6.5 + i * 1.4,
      ry: -5.2 - i * 1.1,
    });
  }
  rig.add(pinShardsGroup);

  // Heavy animated forged-iron crank rod connecting the waterwheel's North crank-pin directly up to the flywheel/bellows!
  const crankRodGeo = new THREE.CylinderGeometry(0.24, 0.28, 1.0, 10);
  const crankRodMesh = new THREE.Mesh(crankRodGeo, materials.rustedIron);
  crankRodMesh.name = 'WATERWHEEL_TO_BELLOWS_CRANK_ROD';
  crankRodMesh.castShadow = true;
  crankRodMesh.receiveShadow = true;
  rig.add(crankRodMesh);

  // Secondary heavy iron push-rod linking the flywheel eccentric into the upper oak bellows compression frame
  const bellowsDriveStart = new THREE.Vector3(flywheelPos.x + 0.65, flywheelPos.y + 1.8, flywheelPos.z + 0.8);
  const bellowsDriveEnd = new THREE.Vector3(rigX - 2.2, deckY + 4.4, towerZ + 2.2);
  staticMerger.addCylinder(
    'IRON',
    materials.rustedIron,
    0.20,
    0.20,
    0,
    10,
    bellowsDriveStart,
    bellowsDriveEnd,
  );

  // =========================================================================
  // 4. MONUMENTAL 15.0m RIVETED AGED-BRASS ACOUSTIC HORN
  //    (Thick bolted iron collar rings + verdigris weathering, aimed STRICTLY INWARD -Z at +25°!)
  // =========================================================================
  const hornElevationDeg = 25.0;
  const hornElevationRad = (hornElevationDeg * Math.PI) / 180;
  const hornLength = 15.0;

  const aimDir = new THREE.Vector3(
    0,
    Math.sin(hornElevationRad),
    -Math.cos(hornElevationRad),
  ).normalize();

  // Heavy A-frame oak & iron trunnion cradles gripping the 15m brass acoustic horn
  for (const sx of [-2.35, 2.35]) {
    const frontCradleY = deckY + 5.7;
    staticMerger.addBeam(
      'TIMBER_DARK',
      materials.houseTimberDark,
      new THREE.Vector3(rigX + sx, deckY, towerZ - 4.4),
      new THREE.Vector3(rigX + sx * 0.72, frontCradleY, towerZ - 2.4),
      0.62,
      0.62,
    );
    staticMerger.addBeam(
      'TIMBER_DARK',
      materials.houseTimberDark,
      new THREE.Vector3(rigX + sx, deckY, towerZ - 0.3),
      new THREE.Vector3(rigX + sx * 0.72, frontCradleY, towerZ - 2.4),
      0.62,
      0.62,
    );
  }
  staticMerger.addBeam(
    'TIMBER_LIGHT',
    materials.weatheredTimber,
    new THREE.Vector3(rigX - 2.1, deckY + 5.45, towerZ - 2.4),
    new THREE.Vector3(rigX + 2.1, deckY + 5.45, towerZ - 2.4),
    0.64,
    0.64,
  );

  // =========================================================================
  // 5. BROKEN WEATHERED TIMBER BLOCKADE WITH RUSTED CHAINS ON SOUTH WAGON ROAD
  //    (Chokes wide wagon road on North & South flanks while keeping ONE ~1.85m bike gap at z=170.62!)
  // =========================================================================
  const blockadeX = -10.5;
  const blockadeNorthZ = 167.4;
  const blockadeNorthY = getGroundY(blockadeX, blockadeNorthZ);
  // Splintered barricade posts framing the North (wagon-road) side of the 1.85m bike squeeze
  const postSpecs: Array<[number, number, number, number, number]> = [
    [-2.4, -0.8, 2.9, 0.14, -0.18],
    [-0.9, -0.3, 2.4, -0.22, 0.25],
    [0.8, 0.5, 3.1, 0.18, 0.12],
    [2.3, 0.9, 2.6, -0.12, -0.24],
    [-1.6, 0.8, 2.2, 0.28, -0.14],
  ];
  for (const [dx, dz, h, rx, rz] of postSpecs) {
    const px = blockadeX + dx;
    const pz = blockadeNorthZ + dz;
    const py = getGroundY(px, pz);
    staticMerger.addBox(
      'TIMBER_DARK',
      materials.houseTimberDark,
      0.32,
      h,
      0.32,
      px,
      py + h * 0.42,
      pz,
      rx,
      dx * 0.3,
      rz,
    );
  }
  // Broken fallen cross-planks & jagged diagonal timber cheveaux-de-frise rails blocking wagons (z <= 169.1)
  staticMerger.addBeam(
    'TIMBER_LIGHT',
    materials.weatheredTimber,
    new THREE.Vector3(blockadeX - 3.2, blockadeNorthY + 0.35, blockadeNorthZ - 1.4),
    new THREE.Vector3(blockadeX + 2.4, blockadeNorthY + 1.85, blockadeNorthZ + 1.2),
    0.26,
    0.34,
  );
  staticMerger.addBeam(
    'TIMBER_LIGHT',
    materials.weatheredTimber,
    new THREE.Vector3(blockadeX - 2.6, blockadeNorthY + 1.75, blockadeNorthZ + 1.1),
    new THREE.Vector3(blockadeX + 2.9, blockadeNorthY + 0.28, blockadeNorthZ - 1.2),
    0.24,
    0.30,
  );
  // Sagging heavy rusted iron chains draped across the broken timber barricade
  for (let c = 0; c < 11; c++) {
    const ct = c / 10;
    const cx = blockadeX - 2.3 + ct * 4.6;
    const cz = blockadeNorthZ - 0.8 + ct * 1.9;
    const sag = Math.sin(ct * Math.PI) * 0.55;
    const cy = blockadeNorthY + 1.55 - sag;
    const linkGeo = new THREE.TorusGeometry(0.14, 0.045, 6, 10);
    const lm = new THREE.Matrix4().compose(
      new THREE.Vector3(cx, cy, cz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(c % 2 === 0 ? 0.2 : Math.PI * 0.5, 0.55, 0)),
      new THREE.Vector3(1.2, 0.85, 1.0),
    );
    staticMerger.add('IRON', materials.rustedIron, linkGeo, lm);
    linkGeo.dispose();
  }

  // Flush ALL static stone, oak, plank, barricade, river grate & iron structures into ~6 merged draw calls!
  staticMerger.flushTo(rig, 'HORN_RIG_STATIC');

  // Monumental 15.0m Riveted Aged-Brass Acoustic Horn pivoted cleanly at throat & oriented along aimDir
  const hornPivot = new THREE.Group();
  hornPivot.name = 'HERO_BRASS_HORN';
  hornPivot.position.copy(hornBasePos);
  hornPivot.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), aimDir);

  const lathePts: THREE.Vector2[] = [];
  const profileSteps = 32;
  for (let i = 0; i <= profileSteps; i++) {
    const t = i / profileSteps;
    const y = t * hornLength;
    // Bold monumental acoustic flare: 0.55m throat -> 3.05m wide flanged acoustic bell mouth!
    const r =
      0.55 +
      0.66 * t +
      1.84 * Math.pow(t, 3.45) +
      (t > 0.93 ? Math.sin(((t - 0.93) / 0.07) * Math.PI) * 0.26 : 0);
    lathePts.push(new THREE.Vector2(r, y));
  }
  const hornGeo = new THREE.LatheGeometry(lathePts, 30);
  hornMerger.add('BRASS', materials.oxidizedBrass, hornGeo, new THREE.Matrix4());
  hornGeo.dispose();

  // Thick bolted iron collar rings + chunky hexagonal rivet studs along the 15m brass acoustic horn
  for (const ringT of [0.12, 0.28, 0.46, 0.64, 0.82, 0.985]) {
    const ry = ringT * hornLength;
    const rr = 0.57 + 0.66 * ringT + 1.84 * Math.pow(ringT, 3.45) + 0.07;
    const isMouthLip = ringT > 0.95;
    const bandGeo = new THREE.TorusGeometry(rr, isMouthLip ? 0.18 : 0.13, 8, 30);
    bandGeo.rotateX(Math.PI * 0.5);
    hornMerger.add(
      isMouthLip ? 'BRASS' : 'IRON_RINGS',
      isMouthLip ? materials.oxidizedBrass : materials.rustedIron,
      bandGeo,
      new THREE.Matrix4().makeTranslation(0, ry, 0),
    );
    bandGeo.dispose();

    // Rivet bolt heads ringing each collar flange
    const boltCount = isMouthLip ? 16 : 12;
    for (let b = 0; b < boltCount; b++) {
      const ba = (b / boltCount) * Math.PI * 2;
      const bx = Math.cos(ba) * (rr + 0.11);
      const bz = Math.sin(ba) * (rr + 0.11);
      hornMerger.addBox(
        'IRON_RINGS',
        materials.rustedIron,
        0.14,
        0.14,
        0.14,
        bx,
        ry,
        bz,
        0,
        -ba,
        0,
      );
    }
  }
  hornMerger.flushTo(hornPivot, 'BRASS_HORN_15M');

  // Dark hollow interior cone inside the flared 3.05m brass bell mouth
  const bellInner = new THREE.Mesh(
    new THREE.ConeGeometry(2.86, 5.2, 26, 1, true),
    materials.castIronDark,
  );
  bellInner.position.y = hornLength - 2.62;
  bellInner.rotation.x = Math.PI;
  hornPivot.add(bellInner);

  rig.add(hornPivot);

  // =========================================================================
  // 6. BOULDER LANDSLIDE BLOCKADE ON SOUTH TRAIL + 3 TALL AMBUSH COVER BOULDERS
  //    (1 single InstancedMesh draw call using mossy limestoneCliff!)
  // =========================================================================
  const rockGeoRaw = new THREE.IcosahedronGeometry(1.0, 2);
  const rPos = rockGeoRaw.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < rPos.count; i++) {
    let vx = rPos.getX(i);
    let vy = rPos.getY(i);
    let vz = rPos.getZ(i);
    const n1 = fbm2D(vx * 1.55 + 3.2, vz * 1.55 + vy * 1.3 - 1.4, 3, 5309);
    const n2 = fbm2D(vx * 3.1 - 2.8, vy * 2.6 + vz * 2.2, 2, 7411);
    const baseWide = vy < 0 ? 1.18 : 0.90;
    const rad = (0.80 + n1 * 0.38 + (n2 - 0.5) * 0.18) * baseWide;
    vx *= rad;
    vz *= rad * 0.94;
    vy = vy * (vy > 0.35 ? 0.90 : 1.05) * (0.86 + n1 * 0.28);
    rPos.setXYZ(i, vx, vy, vz);
  }
  const landslideGeo = rockGeoRaw.index ? rockGeoRaw.toNonIndexed() : rockGeoRaw.clone();
  rockGeoRaw.dispose();
  landslideGeo.computeVertexNormals();

  interface LandslideBoulderSpec {
    x: number;
    z: number;
    rx: number;
    ry: number;
    rz: number;
    sx: number;
    sy: number;
    sz: number;
    embed: number;
    shade: number;
  }

  const landslideBoulders: LandslideBoulderSpec[] = [];
  const lsRng = createPRNG(6419);

  const pushLandslidePile = (
    cx: number,
    cz: number,
    spreadX: number,
    spreadZ: number,
    bigCount: number,
    screeCount: number,
  ) => {
    // 1.5m - 4.0m jagged mossy rockfall boulders completely burying the gravel trail stretch
    for (let i = 0; i < bigCount; i++) {
      const bx = cx + (lsRng() - 0.5) * spreadX;
      const bz = cz + (lsRng() - 0.5) * spreadZ;
      const rH = 0.85 + lsRng() * 1.35; // 1.7m - 4.4m tall boulders
      landslideBoulders.push({
        x: bx,
        z: bz,
        rx: (lsRng() - 0.5) * 0.45,
        ry: lsRng() * Math.PI * 2,
        rz: (lsRng() - 0.5) * 0.45,
        sx: 0.95 + lsRng() * 1.45,
        sy: rH,
        sz: 0.90 + lsRng() * 1.35,
        embed: rH * 0.42,
        shade: 0.70 + lsRng() * 0.28,
      });
    }
    // Dense scree rubble spilling across the trail shoulders
    for (let i = 0; i < screeCount; i++) {
      const bx = cx + (lsRng() - 0.5) * (spreadX + 4.5);
      const bz = cz + (lsRng() - 0.5) * (spreadZ + 3.2);
      const sr = 0.28 + lsRng() * 0.52;
      landslideBoulders.push({
        x: bx,
        z: bz,
        rx: lsRng() * 1.2,
        ry: lsRng() * Math.PI * 2,
        rz: lsRng() * 1.2,
        sx: sr * (1.0 + lsRng() * 0.45),
        sy: sr * 0.72,
        sz: sr * (0.9 + lsRng() * 0.4),
        embed: sr * 0.35,
        shade: 0.66 + lsRng() * 0.30,
      });
    }
  };

  // Helper keeping the ONE continuous ~1.85m crumbling cliffside bike gap (`ANCHOR_BOULDER_GAP`) unobstructed!
  const isInsideBikeGapCorridor = (bx: number, bz: number, padRadius: number): boolean => {
    if (
      bx >= SOUTH_BOULDER_GAP_SPEC.corridorMinX - padRadius &&
      bx <= SOUTH_BOULDER_GAP_SPEC.corridorMaxX + padRadius
    ) {
      const halfClear = SOUTH_BOULDER_GAP_SPEC.clearWidthM * 0.5 + padRadius;
      if (Math.abs(bz - SOUTH_BOULDER_GAP_SPEC.centerZ) < halfClear) {
        return true;
      }
    }
    return false;
  };

  // Pile C (Compact West Bench Shoulder): Grounded natural boulder cluster marking the western edge of the South Cliff bench
  pushLandslidePile(-32, 168.4, 9.5, 4.2, 7, 8);
  // Pile D (North Wagon-Road Wall): Cohesive landslide boulders sealing the wide wagon road North of the 1.85m bike gap
  pushLandslidePile(-12.5, 166.6, 13.5, 3.4, 11, 12);
  // Pile D2 (South Crumbling Cliff Lip): Compact cliff-edge boulders pinching the outer side of the 1.85m bike gap
  pushLandslidePile(-12.5, 173.4, 10.5, 2.0, 6, 8);
  // Pile E: East dead-end landslide wall sealing off the trail beyond the ambush cove (+60, 169)
  pushLandslidePile(60, 169.0, 13.0, 5.2, 10, 12);

  // Filter out any random pile boulder that would encroach on the ~1.85m bike gap,
  // encroach on the narrow South Wall apron pass (z < 166.2 for x ∈ [30, 82]),
  // clip into the South Fortress Wall, or spill messily down the steep canyon cliff drop!
  for (let i = landslideBoulders.length - 1; i >= 0; i--) {
    const b = landslideBoulders[i];
    const rad = Math.max(b.sx, b.sz) * 0.92;
    const gy = getGroundY(b.x, b.z);
    const octDist = getOctagonApothemDist(b.x, b.z);
    const inSouthApronShelf = b.x >= 28 && b.x <= 84 && b.z - rad < 165.8;
    if (
      isInsideBikeGapCorridor(b.x, b.z, rad) ||
      inSouthApronShelf ||
      gy < -1.35 ||
      octDist < TOWN_APOTHEM + 2.4
    ) {
      landslideBoulders.splice(i, 1);
    }
  }

  // Exact hero pinch-point boulders framing BOTH sides of the 1.85m crumbling cliffside bike gap!
  // North pinch inner edge at z = 169.66; South pinch inner edge at z = 171.57 -> clear opening = 1.91m!
  const gapPinchBoulders: Array<{ x: number; z: number; sx: number; sy: number; sz: number; ry: number }> = [
    { x: -13.1, z: 168.18, sx: 1.52, sy: 2.35, sz: 1.48, ry: 0.45 },
    { x: -12.6, z: 172.92, sx: 1.42, sy: 1.85, sz: 1.35, ry: 2.15 },
    { x: -14.7, z: 172.85, sx: 1.18, sy: 1.45, sz: 1.12, ry: 0.92 },
    { x: -10.5, z: 172.88, sx: 1.15, sy: 1.38, sz: 1.10, ry: -1.40 },
    { x: -16.4, z: 168.35, sx: 1.38, sy: 2.05, sz: 1.32, ry: 1.25 },
    { x: -9.4, z: 168.25, sx: 1.45, sy: 2.18, sz: 1.38, ry: -0.78 },
  ];
  for (const gb of gapPinchBoulders) {
    landslideBoulders.push({
      x: gb.x,
      z: gb.z,
      rx: 0.08,
      ry: gb.ry,
      rz: -0.06,
      sx: gb.sx,
      sy: gb.sy,
      sz: gb.sz,
      embed: gb.sy * 0.34,
      shade: 0.74,
    });
  }

  // 3 TALL COVER BOULDERS framing exact ambush anchors (ANCHOR_AMBUSH_LEADER, L, R)
  // Positioned cleanly ~1.8m-2.3m flanking/behind each anchor (preserving unobstructed sightlines to horn & gear pin!)
  const coverBoulderSpecs: Array<{ x: number; z: number; sx: number; sy: number; sz: number; ry: number }> = [
    // Cover behind/flanking ANCHOR_AMBUSH_LEADER (42.5, 168.4)
    { x: 44.6, z: 166.9, sx: 1.55, sy: 1.65, sz: 1.35, ry: 0.42 },
    // Cover flanking ANCHOR_AMBUSH_L (45.3, 169.9)
    { x: 47.4, z: 169.4, sx: 1.45, sy: 1.52, sz: 1.30, ry: 1.88 },
    // Cover flanking ANCHOR_AMBUSH_R (39.7, 166.9)
    { x: 38.0, z: 165.4, sx: 1.48, sy: 1.58, sz: 1.28, ry: 2.65 },
  ];
  for (const cb of coverBoulderSpecs) {
    landslideBoulders.push({
      x: cb.x,
      z: cb.z,
      rx: 0.06,
      ry: cb.ry,
      rz: -0.05,
      sx: cb.sx,
      sy: cb.sy,
      sz: cb.sz,
      embed: cb.sy * 0.32,
      shade: 0.78,
    });
  }

  const landslideInst = new THREE.InstancedMesh(
    landslideGeo,
    materials.limestoneCliff,
    landslideBoulders.length,
  );
  landslideInst.name = 'SOUTH_TRAIL_LANDSLIDE_BOULDERS';
  landslideInst.userData.bikeGapClearWidthM = SOUTH_BOULDER_GAP_SPEC.clearWidthM;
  landslideInst.castShadow = true;
  landslideInst.receiveShadow = true;
  const lsDummy = new THREE.Object3D();
  const lsColor = new THREE.Color();
  for (let i = 0; i < landslideBoulders.length; i++) {
    const b = landslideBoulders[i];
    const gy = getGroundY(b.x, b.z);
    lsDummy.position.set(b.x, gy + b.sy - b.embed, b.z);
    lsDummy.rotation.set(b.rx, b.ry, b.rz);
    lsDummy.scale.set(b.sx, b.sy, b.sz);
    lsDummy.updateMatrix();
    landslideInst.setMatrixAt(i, lsDummy.matrix);
    lsColor.setRGB(b.shade * 0.92, b.shade * 0.95, b.shade * 0.90);
    landslideInst.setColorAt(i, lsColor);
  }
  landslideInst.instanceMatrix.needsUpdate = true;
  if (landslideInst.instanceColor) landslideInst.instanceColor.needsUpdate = true;
  landslideInst.computeBoundingSphere();
  hornRigRoot.add(landslideInst);

  // =========================================================================
  // 6B. SHOT-2 SHATTERABLE BOULDER GAP RUBBLE (`PROP_BOULDER_GAP_RUBBLE`)
  //     Sits inside the 1.85m chute until setBoulderGapShotProgress(>=0.35) clears it!
  // =========================================================================
  const gapCenterX = SOUTH_BOULDER_GAP_SPEC.centerX;
  const gapCenterZ = SOUTH_BOULDER_GAP_SPEC.centerZ;
  const gapGroundY = getGroundY(gapCenterX, gapCenterZ);
  const boulderGapRubbleGroup = new THREE.Group();
  boulderGapRubbleGroup.name = 'PROP_BOULDER_GAP_RUBBLE';
  boulderGapRubbleGroup.position.set(gapCenterX, gapGroundY, gapCenterZ);

  interface RubbleChunk {
    mesh: THREE.Mesh;
    bx: number;
    by: number;
    bz: number;
    vx: number;
    vy: number;
    vz: number;
    rx: number;
    ry: number;
    scale: [number, number, number];
  }
  const rubbleChunks: RubbleChunk[] = [];
  const rubbleSpecs: Array<[number, number, number, number, number, number, number, number, number]> = [
    [-0.28, 0.56, -0.22, -3.2, 3.8, 6.2, 0.72, 0.62, 0.58],
    [0.24, 0.48, 0.18, 2.8, 4.4, 7.1, 0.65, 0.54, 0.52],
    [0.02, 0.96, -0.05, 0.6, 5.6, 8.4, 0.56, 0.48, 0.48],
    [-0.45, 0.34, 0.32, -4.1, 3.1, 5.5, 0.48, 0.38, 0.42],
    [0.44, 0.36, -0.30, 3.6, 2.9, 4.8, 0.46, 0.36, 0.40],
    [0.0, 0.30, 0.0, -1.2, 4.2, 6.8, 0.52, 0.42, 0.46],
  ];
  for (let i = 0; i < rubbleSpecs.length; i++) {
    const [bx, by, bz, vx, vy, vz, sx, sy, sz] = rubbleSpecs[i];
    const chunk = new THREE.Mesh(landslideGeo, materials.limestoneCliff);
    chunk.name = `PROP_BOULDER_GAP_RUBBLE_${i}`;
    chunk.position.set(bx, by, bz);
    chunk.scale.set(sx, sy, sz);
    chunk.castShadow = true;
    chunk.receiveShadow = true;
    boulderGapRubbleGroup.add(chunk);
    rubbleChunks.push({
      mesh: chunk,
      bx,
      by,
      bz,
      vx,
      vy,
      vz,
      rx: 4.2 + i * 1.1,
      ry: -3.5 - i * 0.9,
      scale: [sx, sy, sz],
    });
  }
  hornRigRoot.add(boulderGapRubbleGroup);

  // =========================================================================
  // 6C. DETERMINISTIC SOUTH CLIFF AMBUSH FOG BANK (`SOUTH_CLIFF_FOG_BANK`)
  //     Envelops ANCHOR_AMBUSH_L & ANCHOR_AMBUSH_R while keeping ANCHOR_AMBUSH_LEADER clear;
  //     tints smoothly from highland mist to obsidian-crimson under setRedEyeMix(0..1)!
  // =========================================================================
  const cliffFogCanvas = document.createElement('canvas');
  cliffFogCanvas.width = 128;
  cliffFogCanvas.height = 128;
  const cfCtx = cliffFogCanvas.getContext('2d')!;
  cfCtx.clearRect(0, 0, 128, 128);
  const cfGrad = cfCtx.createRadialGradient(64, 64, 10, 64, 64, 62);
  cfGrad.addColorStop(0, 'rgba(255, 255, 255, 0.65)');
  cfGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.28)');
  cfGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  cfCtx.fillStyle = cfGrad;
  cfCtx.fillRect(0, 0, 128, 128);
  const cliffFogTex = new THREE.CanvasTexture(cliffFogCanvas);
  cliffFogTex.colorSpace = THREE.SRGBColorSpace;
  cliffFogTex.needsUpdate = true;

  const baseCliffFogColor = new THREE.Color('#7f94ad');
  const redEyeCliffFogColor = new THREE.Color('#4a0810'); // High-contrast obsidian-crimson (NEVER gray!)
  const cliffFogMat = new THREE.SpriteMaterial({
    map: cliffFogTex,
    color: baseCliffFogColor.clone(),
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
  });

  const cliffFogGroup = new THREE.Group();
  cliffFogGroup.name = 'SOUTH_CLIFF_FOG_BANK';
  cliffFogGroup.userData.excludeFromGlbExport = true;
  cliffFogGroup.userData.skipGtaoDepth = true;
  cliffFogGroup.userData.ignoreCameraLos = true;

  interface CliffFogPuff {
    sprite: THREE.Sprite;
    baseX: number;
    baseY: number;
    baseZ: number;
    scaleX: number;
    scaleY: number;
    phase: number;
  }
  const cliffFogPuffs: CliffFogPuff[] = [];
  const ambushFlankCenters: Array<[number, number, number]> = [
    [45.3, 169.9, 6.2], // ANCHOR_AMBUSH_L
    [46.8, 168.8, 5.4],
    [44.4, 170.8, 5.0],
    [39.7, 166.9, 6.2], // ANCHOR_AMBUSH_R
    [38.4, 166.1, 5.4],
    [40.6, 167.8, 4.8],
    [42.5, 167.2, 4.4], // Low wisp behind leader
    [47.8, 170.4, 5.8],
  ];
  for (let i = 0; i < ambushFlankCenters.length; i++) {
    const [fx, fz, sc] = ambushFlankCenters[i];
    const fy = getGroundY(fx, fz) + 1.25;
    const sp = new THREE.Sprite(cliffFogMat);
    sp.name = `SOUTH_CLIFF_FOG_PUFF_${i}`;
    sp.position.set(fx, fy, fz);
    sp.scale.set(sc * 1.45, sc * 0.78, 1);
    sp.userData.excludeFromGlbExport = true;
    sp.userData.skipGtaoDepth = true;
    sp.userData.ignoreCameraLos = true;
    cliffFogGroup.add(sp);
    cliffFogPuffs.push({
      sprite: sp,
      baseX: fx,
      baseY: fy,
      baseZ: fz,
      scaleX: sc * 1.45,
      scaleY: sc * 0.78,
      phase: i * 1.13,
    });
  }
  cliffFogGroup.visible = false;
  hornRigRoot.add(cliffFogGroup);

  // =========================================================================
  // 7. STORY CLUE PROP: BROKEN TERRACOTTA POTTERY SHARD (`PROP_CLIFF_SHARD`)
  //    Resting in the grass near the South Cliff overlook lip (exportable in .glb & manifest!)
  // =========================================================================
  const shardX = 34.4;
  const shardZ = 170.5;
  const shardY = getGroundY(shardX, shardZ);
  const shardGroup = new THREE.Group();
  shardGroup.name = 'PROP_CLIFF_SHARD';
  shardGroup.position.set(shardX, shardY + 0.03, shardZ);
  shardGroup.rotation.y = 0.62;

  // Curved broken terracotta jar wall fragment (open curved cylinder arc + jagged chipped edge)
  const shardGeo = new THREE.CylinderGeometry(0.18, 0.14, 0.24, 10, 2, true, 0, Math.PI * 0.58);
  const shardMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#b85d38'),
    roughness: 0.68,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  const shardMesh = new THREE.Mesh(shardGeo, shardMat);
  shardMesh.name = 'PROP_CLIFF_SHARD_MESH';
  shardMesh.rotation.set(Math.PI * 0.44, 0.3, -0.22);
  shardMesh.position.y = 0.06;
  shardMesh.castShadow = true;
  shardMesh.receiveShadow = true;
  shardGroup.add(shardMesh);
  hornRigRoot.add(shardGroup);

  // =========================================================================
  // 8. ACOUSTIC BLAST SHOCKWAVE RINGS (Safeguard #1: excludeFromGlbExport = true!)
  // =========================================================================
  const shockwaveGroup = new THREE.Group();
  shockwaveGroup.name = 'HORN_BLAST_SHOCKWAVES';
  shockwaveGroup.userData.excludeFromGlbExport = true;
  shockwaveGroup.visible = false;

  const bellMouthPos = hornBasePos.clone().addScaledVector(aimDir, hornLength);
  const ringQuat = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 0, 1),
    aimDir,
  );

  const shockRings: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; delay: number }> = [];
  const ringGeo = new THREE.TorusGeometry(2.9, 0.20, 10, 32);
  for (let i = 0; i < 3; i++) {
    const rMat = new THREE.MeshBasicMaterial({
      color: 0xf4c474,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const rMesh = new THREE.Mesh(ringGeo, rMat);
    rMesh.position.copy(bellMouthPos);
    rMesh.quaternion.copy(ringQuat);
    rMesh.userData.excludeFromGlbExport = true;
    shockwaveGroup.add(rMesh);
    shockRings.push({ mesh: rMesh, mat: rMat, delay: i * 0.42 });
  }
  hornRigRoot.add(shockwaveGroup);

  // =========================================================================
  // 9. SOUTH CLIFF AMBUSH ANCHORS + `ANCHOR_PINO_CLIFF_STOP`
  //    (Exportable THREE.Group nodes; debug rings excluded from .glb!)
  // =========================================================================
  const ambushDebugRingGeo = new THREE.RingGeometry(0.42, 0.56, 20);
  ambushDebugRingGeo.rotateX(-Math.PI * 0.5);
  const ambushDebugArrowGeo = new THREE.ConeGeometry(0.16, 0.36, 3);
  ambushDebugArrowGeo.rotateX(Math.PI * 0.5);
  const ambushDebugMat = new THREE.MeshBasicMaterial({
    color: 0xe5a042,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const allCliffAnchors: Array<{
    name: string;
    position: [number, number, number];
    yawRad: number;
    target: [number, number, number];
    anchorType: string;
  }> = [
    ...getSouthCliffAmbushAnchorSpecs().map((s) => ({
      ...s,
      anchorType: 'south_cliff_infected_ambush',
    })),
    ...getSouthCliffLoop20AnchorSpecs(),
  ];

  for (const spec of allCliffAnchors) {
    const anchorGroup = new THREE.Group();
    anchorGroup.name = spec.name;
    anchorGroup.position.set(spec.position[0], spec.position[1], spec.position[2]);
    anchorGroup.rotation.y = spec.yawRad;
    anchorGroup.userData = {
      anchorType: spec.anchorType,
      groundY: spec.position[1],
      target: spec.target,
    };

    const debugRing = new THREE.Mesh(ambushDebugRingGeo, ambushDebugMat);
    debugRing.name = `${spec.name}_DEBUG_RING`;
    debugRing.position.y = 0.04;
    debugRing.visible = false;
    debugRing.castShadow = false;
    debugRing.receiveShadow = false;
    debugRing.userData.excludeFromGlbExport = true;
    debugRing.userData.isAnchorDebugHelper = true;
    anchorGroup.add(debugRing);

    const debugArrow = new THREE.Mesh(ambushDebugArrowGeo, ambushDebugMat);
    debugArrow.name = `${spec.name}_DEBUG_ARROW`;
    debugArrow.position.set(0, 0.045, 0.62);
    debugArrow.visible = false;
    debugArrow.castShadow = false;
    debugArrow.receiveShadow = false;
    debugArrow.userData.excludeFromGlbExport = true;
    debugArrow.userData.isAnchorDebugHelper = true;
    anchorGroup.add(debugArrow);

    hornRigRoot.add(anchorGroup);
  }

  // Store mathematical Safeguard #1 & South Canyon audit samples for worldAudit.ts
  const auditSample: HornAimAuditSample = {
    position: [bellMouthPos.x, bellMouthPos.y, bellMouthPos.z],
    aimVector: [aimDir.x, aimDir.y, aimDir.z],
    expectedInwardDir: [0, 0, -1],
    expectedElevationDeg: hornElevationDeg,
  };
  hornRigRoot.userData.hornAimAuditSample = auditSample;
  hornRigRoot.userData.waterwheelDiameterM = wheelRadius * 2;
  hornRigRoot.userData.waterwheelCenterY = wheelCenterY;
  hornRigRoot.userData.waterwheelPaddleBottomY = wheelMetrics.paddleBottomY;
  hornRigRoot.userData.waterwheelAxleAxis = wheelMetrics.axleAxis;
  hornRigRoot.userData.waterwheelSpinSign = wheelMetrics.undershotSpinSign;

  registerSolidFootprint({
    id: 'hero_south_horn_rig',
    name: 'HERO_SOUTH_HORN_RIG',
    box: new THREE.Box3(
      new THREE.Vector3(rigX - baseSpanX - 1.5, getGroundY(rigX, towerZ) - 3.5, towerZ - baseSpanZ - 1.5),
      new THREE.Vector3(rigX + baseSpanX + 1.5, deckY + 13, towerZ + baseSpanZ + 1.5),
    ),
    category: 'hero_horn',
    embedDepth: 3.5,
    allowWallContact: true,
  });

  // Zero-GC scratch vectors for animating the heavy iron crank rod linking waterwheel axle -> flywheel/bellows
  const _crankBot = new THREE.Vector3();
  const _crankTop = new THREE.Vector3();
  const _crankDir = new THREE.Vector3();
  const _crankMid = new THREE.Vector3();
  const _upAxis = new THREE.Vector3(0, 1, 0);

  const updateCrankRod = (angle: number) => {
    // Bottom end tracks the rotating crank pin on the waterwheel's North (-Z) axle cheek
    const crankR = 1.85;
    _crankBot.set(
      wheelX - Math.sin(angle) * crankR,
      wheelCenterY + Math.cos(angle) * crankR,
      wheelZ - 4.95,
    );
    // Top end tracks the flywheel eccentric lug
    const fwEccR = 1.35;
    _crankTop.set(
      flywheelPos.x + 0.15,
      flywheelPos.y + Math.cos(angle * 1.5) * fwEccR,
      flywheelPos.z + Math.sin(angle * 1.5) * fwEccR,
    );
    _crankDir.subVectors(_crankTop, _crankBot);
    const len = _crankDir.length();
    _crankMid.addVectors(_crankBot, _crankTop).multiplyScalar(0.5);
    crankRodMesh.position.copy(_crankMid);
    crankRodMesh.scale.set(1, Math.max(0.5, len), 1);
    crankRodMesh.quaternion.setFromUnitVectors(_upAxis, _crankDir.normalize());
  };
  updateCrankRod(0);

  // Live blast-test, shatterable PROP_GEAR_PIN lock, Shot-2 boulder gap rubble, cliff fog & deterministic animation state
  let blastElapsed = -1;
  const blastDuration = 3.6;
  let wheelAngle = 0;
  let wheelAngularVel = 0.34 * DEFAULT_RIVER_FLOW_SPEED;
  let customWheelRpm: number | null = null;
  let splashPhase = 0;
  let gearPinShattered = false;
  let pinShardElapsed = -1;
  let boulderGapShotProgress = 0;
  let cliffFogDensity = 0;
  let redEyeMixValue = 0;
  let deterministicWorldTime = 0;

  const applyWheelPose = (angleRad: number): void => {
    wheelAngle = angleRad;
    waterwheelPivot.rotation.z = wheelMetrics.undershotSpinSign * wheelAngle;
    flywheelPivot.rotation.x = wheelAngle * 1.5;
    bellowsGroup.scale.y = 0.88 + 0.14 * (0.5 + 0.5 * Math.sin(wheelAngle * 1.5));
    updateCrankRod(wheelAngle);
  };

  const applyCliffFogVisuals = (timeSec: number): void => {
    cliffFogGroup.visible = cliffFogDensity > 0.005;
    cliffFogMat.opacity = cliffFogDensity * 0.68;
    cliffFogMat.color.copy(baseCliffFogColor).lerp(redEyeCliffFogColor, redEyeMixValue);
    cliffFogGroup.userData.density = Number(cliffFogDensity.toFixed(3));
    cliffFogGroup.userData.colorHex = `#${cliffFogMat.color.getHexString()}`;
    if (!cliffFogGroup.visible) return;
    for (let i = 0; i < cliffFogPuffs.length; i++) {
      const p = cliffFogPuffs[i];
      const driftX = Math.sin(timeSec * 0.35 + p.phase) * 0.85;
      const driftY = Math.cos(timeSec * 0.28 + p.phase) * 0.18;
      p.sprite.position.set(p.baseX + driftX, p.baseY + driftY, p.baseZ);
      const pulse = 1.0 + Math.sin(timeSec * 0.4 + p.phase) * 0.06;
      p.sprite.scale.set(p.scaleX * pulse, p.scaleY * pulse, 1);
    }
  };

  function setWaterwheelPhase(radians: number): void {
    applyWheelPose(radians);
  }

  function setWheelRPM(rpm: number): void {
    customWheelRpm = Math.max(0, rpm);
    wheelAngularVel = (customWheelRpm * Math.PI * 2) / 60;
    hornRigRoot.userData.waterwheelAngularVel = wheelAngularVel;
  }

  function setGearPinBreakProgress(progress01: number): void {
    const t = Math.max(0, Math.min(1, progress01));
    if (t <= 0.001) {
      resetGearPin();
      return;
    }
    gearPinShattered = true;
    wheelAngularVel = 0;
    gearPinGroup.visible = false;
    gearPinGroup.userData.shattered = true;
    hornRigRoot.userData.waterwheelLocked = true;
    hornRigRoot.userData.waterwheelAngularVel = 0;
    pinShardElapsed = -1;
    const simT = t * 1.45;
    pinShardsGroup.visible = t < 0.99;
    for (const s of pinShards) {
      s.mesh.position.set(
        s.vx * simT,
        s.vy * simT - 0.5 * 14.5 * simT * simT,
        s.vz * simT,
      );
      s.mesh.rotation.set(s.rx * simT, s.ry * simT, 0);
      s.mesh.scale.setScalar(Math.max(0, 1 - t));
    }
  }

  function setBoulderGapShotProgress(progress01: number): void {
    const t = Math.max(0, Math.min(1, progress01));
    boulderGapShotProgress = t;
    boulderGapRubbleGroup.userData.shotProgress = Number(t.toFixed(3));
    boulderGapRubbleGroup.userData.cleared = t >= 0.35;
    boulderGapRubbleGroup.visible = t < 0.98;
    const simT = t * 1.35;
    const fade = Math.max(0, 1 - Math.max(0, (t - 0.25) / 0.75));
    for (let i = 0; i < rubbleChunks.length; i++) {
      const c = rubbleChunks[i];
      if (t <= 0.001) {
        c.mesh.position.set(c.bx, c.by, c.bz);
        c.mesh.rotation.set(0, 0, 0);
        c.mesh.scale.set(c.scale[0], c.scale[1], c.scale[2]);
      } else {
        c.mesh.position.set(
          c.bx + c.vx * simT,
          c.by + c.vy * simT - 0.5 * 12.5 * simT * simT,
          c.bz + c.vz * simT,
        );
        c.mesh.rotation.set(c.rx * simT, c.ry * simT, 0);
        c.mesh.scale.set(c.scale[0] * fade, c.scale[1] * fade, c.scale[2] * fade);
      }
    }
  }

  function setCliffFog(density01: number): void {
    cliffFogDensity = Math.max(0, Math.min(1, density01));
    applyCliffFogVisuals(deterministicWorldTime);
  }

  function setRedEyeMix(mix01: number): void {
    redEyeMixValue = Math.max(0, Math.min(1, mix01));
    applyCliffFogVisuals(deterministicWorldTime);
  }

  function setWorldTime(timeSec: number): void {
    deterministicWorldTime = timeSec;
    const phase = timeSec * DEFAULT_RIVER_FLOW_SPEED;
    foamStreakTex.offset.x = -phase * 0.78;
    downstreamFoamPrimary.scale.set(
      1.0 + Math.sin(phase * 2.2) * 0.04,
      1,
      1.0 + Math.cos(phase * 1.7) * 0.05,
    );
    downstreamFoamCore.scale.set(1.0 + Math.cos(phase * 2.8) * 0.06, 1, 1.0);
    updateSprayMatrices(gearPinShattered ? phase * 0.25 : phase);
    applyCliffFogVisuals(timeSec);
  }

  function resetTransientEffects(): void {
    blastElapsed = -1;
    shockwaveGroup.visible = false;
    hornPivot.position.copy(hornBasePos);
    pinShardElapsed = -1;
    pinShardsGroup.visible = false;
    setBoulderGapShotProgress(0);
    resetGearPin();
  }

  function triggerBlast(): void {
    blastElapsed = 0;
    shockwaveGroup.visible = true;
    playSynthesizedWarHorn();
  }

  function shatterGearPin(): void {
    gearPinShattered = true;
    wheelAngularVel = 0;
    gearPinGroup.visible = false;
    gearPinGroup.userData.shattered = true;
    hornRigRoot.userData.waterwheelLocked = true;
    hornRigRoot.userData.waterwheelAngularVel = 0;
    pinShardElapsed = 0;
    pinShardsGroup.visible = true;
    for (const s of pinShards) {
      s.mesh.position.set(0, 0, 0);
      s.mesh.rotation.set(0, 0, 0);
      s.mesh.scale.setScalar(1.0);
    }
  }

  function resetGearPin(): void {
    gearPinShattered = false;
    gearPinGroup.visible = true;
    gearPinGroup.userData.shattered = false;
    hornRigRoot.userData.waterwheelLocked = false;
    pinShardElapsed = -1;
    pinShardsGroup.visible = false;
  }

  function update(
    dt: number,
    elapsedSec: number,
    riverFlowSpeed = DEFAULT_RIVER_FLOW_SPEED,
  ): void {
    deterministicWorldTime = elapsedSec;
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    const speed = Math.max(0.2, riverFlowSpeed);
    splashPhase += safeDt * speed;

    if (gearPinShattered) {
      // Gear-pin shattered -> lock waterwheel, flywheel, crank rod, and bellows rotation strictly to 0!
      wheelAngularVel = 0;
      hornRigRoot.userData.waterwheelAngularVel = 0;
    } else {
      wheelAngularVel =
        customWheelRpm !== null ? (customWheelRpm * Math.PI * 2) / 60 : 0.34 * speed;
      hornRigRoot.userData.waterwheelAngularVel = wheelAngularVel;
      applyWheelPose(wheelAngle + safeDt * wheelAngularVel);
    }

    // Shattered gear-pin steel fragments tumbling into the black-silt river
    if (pinShardElapsed >= 0) {
      pinShardElapsed += safeDt;
      const t = pinShardElapsed;
      for (const s of pinShards) {
        s.mesh.position.set(
          s.vx * t,
          s.vy * t - 0.5 * 14.5 * t * t,
          s.vz * t,
        );
        s.mesh.rotation.set(s.rx * t, s.ry * t, 0);
        const fade = Math.max(0, 1 - t / 1.45);
        s.mesh.scale.setScalar(fade);
      }
      if (t >= 1.45) {
        pinShardElapsed = -1;
        pinShardsGroup.visible = false;
      }
    }

    // 3. Directional downstream black-silt churn scroll, spray plume & cliff fog drift
    foamStreakTex.offset.x = -splashPhase * 0.78;
    downstreamFoamPrimary.scale.set(1.0 + Math.sin(splashPhase * 2.2) * 0.04, 1, 1.0 + Math.cos(splashPhase * 1.7) * 0.05);
    downstreamFoamCore.scale.set(1.0 + Math.cos(splashPhase * 2.8) * 0.06, 1, 1.0);
    updateSprayMatrices(gearPinShattered ? splashPhase * 0.25 : splashPhase);
    applyCliffFogVisuals(elapsedSec);

    // 4. Horn blast recoil vibration & staggered expanding acoustic shockwave rings
    if (blastElapsed >= 0) {
      blastElapsed += dt;
      if (blastElapsed >= blastDuration) {
        blastElapsed = -1;
        shockwaveGroup.visible = false;
        hornPivot.position.copy(hornBasePos);
        return;
      }

      const env = Math.sin(Math.min(1, blastElapsed / blastDuration) * Math.PI);
      const vib = Math.sin(blastElapsed * 68) * 0.08 * env;
      hornPivot.position
        .copy(hornBasePos)
        .addScaledVector(aimDir, -0.18 * env + vib);

      for (const r of shockRings) {
        const localT = (blastElapsed - r.delay) / 2.2;
        if (localT <= 0 || localT >= 1) {
          r.mesh.visible = false;
          r.mat.opacity = 0;
        } else {
          r.mesh.visible = true;
          const dist = localT * 58.0;
          const scale = 1.0 + localT * 4.8;
          r.mesh.position.copy(bellMouthPos).addScaledVector(aimDir, dist);
          r.mesh.scale.setScalar(scale);
          r.mat.opacity = Math.sin(localT * Math.PI) * 0.58;
        }
      }
    }
  }

  return {
    hornRigRoot,
    triggerBlast,
    isBlasting: () => blastElapsed >= 0,
    shatterGearPin,
    resetGearPin,
    isGearPinShattered: () => gearPinShattered,
    getWheelAngularVelocity: () => wheelAngularVel,
    setWaterwheelPhase,
    getWaterwheelPhase: () => wheelAngle,
    setWheelRPM,
    setGearPinBreakProgress,
    setBoulderGapShotProgress,
    getBoulderGapShotProgress: () => boulderGapShotProgress,
    setCliffFog,
    getCliffFog: () => cliffFogDensity,
    getCliffFogColorHex: () => `#${cliffFogMat.color.getHexString()}`,
    setRedEyeMix,
    setWorldTime,
    resetTransientEffects,
    update,
    dispose() {
      ringGeo.dispose();
      pinShardGeo.dispose();
      foamRibbonGeo.dispose();
      foamRibbonGeo2.dispose();
      foamStreakTex.dispose();
      downstreamFoamMat.dispose();
      sprayGeo.dispose();
      sprayMat.dispose();
      sprayTex.dispose();
      cliffFogTex.dispose();
      cliffFogMat.dispose();
      bellowsLeatherMat.dispose();
      machinedSteelMat.dispose();
      shardGeo.dispose();
      shardMat.dispose();
      ambushDebugRingGeo.dispose();
      ambushDebugArrowGeo.dispose();
      ambushDebugMat.dispose();
      for (const r of shockRings) r.mat.dispose();
    },
  };
}
