import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { WorldMaterialBank } from '../engine/materials';
import {
  RIVER_WATER_Y,
  TOWN_APOTHEM,
  getCanyonCenterZ,
  getGroundY,
  registerSolidFootprint,
} from '../engine/spatialLock';
import { DEFAULT_RIVER_FLOW_SPEED, getWaterwheelMetrics } from './pass5AlpineRiver';

/**
 * Pass 4.5 + Pass 5 — Unmerged HERO_SOUTH_HORN_RIG (Monumental 16m Wooden Waterwheel + Medieval Dark-Oak Rig):
 * - Massive 16.0m-diameter (radius 8.0m) heavy laminated oak river waterwheel whose 32 wide
 *   paddles plunge -2.8m deeply into the y = -30.0m fast-flowing glacial river rapids
 * - Flush South Wall stone sluice portal & cliff-hugging waterfall feeding the wheel (ZERO floating concrete chute!)
 * - Heavy grounded medieval dark-oak trestle piers, knee-braced cap beams & battered stone bastion footings
 *   (ZERO thin radio-tower lattice!) — material-bucketed to ~13 total draw calls
 * - Massive 15.0m oxidized brass war-horn aimed STRICTLY INWARD (-Z over the South Wall toward rooftops)
 *   at exact +25.0° upward elevation
 * - Synthesized Web Audio blast test + animated splash foam, localized waterwheel mist & shockwave rings (excludeFromGlbExport = true)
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

/**
 * Analytical South Cliff ledge ambush vantage anchors behind the South Wall (z > 160m)
 * overlooking HERO_SOUTH_HORN_RIG (24.0, 181.5) and the South Cliff Trail approach.
 * Leader sits on the flat cliff bench; L/R flanks offset ~3.2m laterally and angle slightly inward.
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

  // Grounded mossy stone channel lip hugging the natural cliff rim down from wall base (ZERO horizontal air overhang!)
  for (let step = 0; step < 5; step++) {
    const cz = TOWN_APOTHEM + 2.2 + step * 3.4;
    const gy = getGroundY(wheelX, cz);
    const stepH = Math.max(3.6, gy - (RIVER_WATER_Y - 2.0));
    // Left & right low masonry chute curbs seated directly into the cliff rock
    for (const sx of [-2.4, 2.4]) {
      staticMerger.addRoundedBox(
        'STONE_DARK',
        materials.fortressStoneDark,
        1.1,
        Math.min(5.2, stepH),
        3.6,
        0.08,
        wheelX + sx,
        gy - 1.2,
        cz,
      );
    }
  }

  // Steep cliff-hugging foaming waterfall ribbon cascading directly onto the 16m oak waterwheel's upper paddles
  const wfPoints: Array<[number, number]> = [
    [TOWN_APOTHEM + 1.2, -0.4],
    [TOWN_APOTHEM + 7.5, getGroundY(wheelX, TOWN_APOTHEM + 7.5) + 0.35],
    [TOWN_APOTHEM + 14.5, getGroundY(wheelX, TOWN_APOTHEM + 14.5) + 0.45],
    [wheelZ - 11.5, -10.2],
    [wheelZ - 7.8, wheelCenterY + 6.4],
    [wheelZ - 5.4, wheelCenterY + 2.0],
    [wheelZ - 3.6, RIVER_WATER_Y - 0.6],
  ];
  const wfVerts: number[] = [];
  const wfUvs: number[] = [];
  const wfIndices: number[] = [];
  const wfHalfW = 2.05;
  for (let i = 0; i < wfPoints.length; i++) {
    const [pz, py] = wfPoints[i];
    const v = i / (wfPoints.length - 1);
    const spread = 1.0 + v * 0.42;
    wfVerts.push(wheelX - wfHalfW * spread, py, pz);
    wfVerts.push(wheelX + wfHalfW * spread, py, pz);
    wfUvs.push(0, v * 3.5);
    wfUvs.push(1, v * 3.5);
    if (i < wfPoints.length - 1) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      wfIndices.push(a, c, b, b, c, d);
    }
  }
  const wfGeo = new THREE.BufferGeometry();
  wfGeo.setAttribute('position', new THREE.Float32BufferAttribute(wfVerts, 3));
  wfGeo.setAttribute('uv', new THREE.Float32BufferAttribute(wfUvs, 2));
  wfGeo.setIndex(wfIndices);
  wfGeo.computeVertexNormals();
  const waterfallMesh = new THREE.Mesh(wfGeo, materials.waterfallFoam);
  waterfallMesh.name = 'CULVERT_WATERFALL_CASCADE';
  rig.add(waterfallMesh);

  // =========================================================================
  // 2. MONUMENTAL 16.0m ROTATING WOODEN WATERWHEEL (MERGED TO 4 DRAW CALLS!)
  // =========================================================================
  const wheelAssembly = new THREE.Group();
  wheelAssembly.name = 'HERO_WATERWHEEL_ASSEMBLY';

  // Massive battered limestone masonry river piers rooted deep into the -43.2m carved riverbed
  for (const sx of [-3.35, 3.35]) {
    const pierBottom = RIVER_WATER_Y - 14.5;
    const pierTop = wheelCenterY + 1.8;
    const pierH = pierTop - pierBottom;
    // Lower splayed cutwater masonry plinth
    staticMerger.addRoundedBox(
      'STONE_DARK',
      materials.fortressStoneDark,
      2.6,
      pierH * 0.55,
      6.4,
      0.14,
      wheelX + sx,
      pierBottom + pierH * 0.275,
      wheelZ,
    );
    // Upper dressed stone axle bearing tower
    staticMerger.addRoundedBox(
      'STONE_DARK',
      materials.fortressStoneDark,
      2.05,
      pierH * 0.55,
      4.8,
      0.1,
      wheelX + sx,
      pierBottom + pierH * 0.725,
      wheelZ,
    );
    // Heavy oak pillow-block axle cap + forged iron bearing strap
    staticMerger.addRoundedBox(
      'TIMBER_DARK',
      materials.houseTimberDark,
      2.15,
      0.75,
      3.4,
      0.06,
      wheelX + sx,
      wheelCenterY - 0.55,
      wheelZ,
    );
    staticMerger.addBox(
      'IRON',
      materials.rustedIron,
      1.6,
      1.1,
      1.6,
      wheelX + sx,
      wheelCenterY,
      wheelZ,
    );
  }

  // Rotating 16.0m waterwheel pivot (rotates around local X axis in update())
  const waterwheelPivot = new THREE.Group();
  waterwheelPivot.name = 'HERO_WATERWHEEL_PIVOT';
  waterwheelPivot.position.set(wheelX, wheelCenterY, wheelZ);
  waterwheelPivot.userData.waterwheelDiameterM = wheelRadius * 2;

  // Massive forged-iron & oak-bound drive axle (9.6m wide spanning both masonry piers)
  const axleGeo = new THREE.CylinderGeometry(0.62, 0.62, 9.6, 14);
  axleGeo.rotateZ(Math.PI * 0.5);
  wheelMerger.add('WHEEL_IRON', materials.rustedIron, axleGeo, new THREE.Matrix4());
  axleGeo.dispose();

  // Flanged forged-iron hub plates & bolt collars
  for (const sx of [-2.15, 0, 2.15]) {
    const hubGeo = new THREE.CylinderGeometry(1.42, 1.42, 0.52, 14);
    hubGeo.rotateZ(Math.PI * 0.5);
    wheelMerger.add(
      'WHEEL_IRON',
      materials.rustedIron,
      hubGeo,
      new THREE.Matrix4().makeTranslation(sx, 0, 0),
    );
    hubGeo.dispose();
  }

  // Triple massive laminated oak rims (outer radius = 8.0m -> TRUE 16.0m DIAMETER!)
  for (const sx of [-2.15, 0, 2.15]) {
    const isOuter = Math.abs(sx) > 0.5;
    const outerRimGeo = new THREE.TorusGeometry(wheelRadius - 0.25, isOuter ? 0.38 : 0.28, 8, 32);
    outerRimGeo.rotateY(Math.PI * 0.5);
    wheelMerger.add(
      'WHEEL_TIMBER',
      materials.weatheredTimber,
      outerRimGeo,
      new THREE.Matrix4().makeTranslation(sx, 0, 0),
    );
    outerRimGeo.dispose();

    const innerRimGeo = new THREE.TorusGeometry(wheelRadius - 1.55, isOuter ? 0.28 : 0.22, 6, 28);
    innerRimGeo.rotateY(Math.PI * 0.5);
    wheelMerger.add(
      'WHEEL_TIMBER_DARK',
      materials.houseTimberDark,
      innerRimGeo,
      new THREE.Matrix4().makeTranslation(sx, 0, 0),
    );
    innerRimGeo.dispose();

    // Inner mid-radius truss ring for monumental medieval carpentry silhouette
    const midRimGeo = new THREE.TorusGeometry(wheelRadius * 0.52, 0.2, 6, 20);
    midRimGeo.rotateY(Math.PI * 0.5);
    wheelMerger.add(
      'WHEEL_TIMBER_DARK',
      materials.houseTimberDark,
      midRimGeo,
      new THREE.Matrix4().makeTranslation(sx, 0, 0),
    );
    midRimGeo.dispose();
  }

  // 16 heavy timber radial spokes + diagonal chord braces per rim plane
  const spokeCount = 16;
  for (let i = 0; i < spokeCount; i++) {
    const ang = (i / spokeCount) * Math.PI * 2;
    const cy = Math.cos(ang);
    const cz = Math.sin(ang);
    for (const sx of [-2.15, 2.15]) {
      // Main thick oak spoke from hub to outer rim
      wheelMerger.addBeam(
        'WHEEL_TIMBER_DARK',
        materials.houseTimberDark,
        new THREE.Vector3(sx, cy * 0.85, cz * 0.85),
        new THREE.Vector3(sx, cy * (wheelRadius - 0.35), cz * (wheelRadius - 0.35)),
        0.28,
        0.34,
      );
      // Tangential medieval mortise brace every second spoke
      if (i % 2 === 0) {
        const angNext = ((i + 1) / spokeCount) * Math.PI * 2;
        wheelMerger.addBeam(
          'WHEEL_TIMBER',
          materials.weatheredTimber,
          new THREE.Vector3(sx, cy * (wheelRadius * 0.48), cz * (wheelRadius * 0.48)),
          new THREE.Vector3(
            sx,
            Math.cos(angNext) * (wheelRadius - 1.55),
            Math.sin(angNext) * (wheelRadius - 1.55),
          ),
          0.2,
          0.24,
        );
      }
    }
    // Cross-tie timber struts locking left & right rims rigidly together
    if (i % 2 === 0) {
      wheelMerger.addBeam(
        'WHEEL_TIMBER_DARK',
        materials.houseTimberDark,
        new THREE.Vector3(-2.15, cy * (wheelRadius * 0.52), cz * (wheelRadius * 0.52)),
        new THREE.Vector3(2.15, cy * (wheelRadius * 0.52), cz * (wheelRadius * 0.52)),
        0.22,
        0.22,
      );
    }
  }

  // 32 wide heavy oak water-catching trough paddles (4.7m wide, 1.38m deep!) + forged iron side-straps
  const paddleCount = 32;
  for (let i = 0; i < paddleCount; i++) {
    const ang = (i / paddleCount) * Math.PI * 2;
    const py = Math.cos(ang) * (wheelRadius - 0.55);
    const pz = Math.sin(ang) * (wheelRadius - 0.55);
    wheelMerger.addBox(
      'WHEEL_PADDLES',
      materials.barrelOak,
      4.75,
      0.18,
      1.38,
      0,
      py,
      pz,
      ang + Math.PI * 0.5 + 0.22,
      0,
      0,
    );
    // Backing bucket riser plank creating deep medieval overshot/undershot water pockets
    const by = Math.cos(ang) * (wheelRadius - 1.25);
    const bz = Math.sin(ang) * (wheelRadius - 1.25);
    wheelMerger.addBox(
      'WHEEL_TIMBER_DARK',
      materials.houseTimberDark,
      4.45,
      0.14,
      0.72,
      0,
      by,
      bz,
      ang,
      0,
      0,
      false,
      true,
    );
  }

  wheelMerger.flushTo(waterwheelPivot, 'WATERWHEEL_16M');
  wheelAssembly.add(waterwheelPivot);

  // Animated churning plunge-pool splash rings & light localized mist spray beneath the 16m wheel (excludeFromGlbExport = true!)
  const splashGroup = new THREE.Group();
  splashGroup.name = 'WATERWHEEL_SPLASH_FOAM';
  splashGroup.userData.excludeFromGlbExport = true;

  const splashRingOuter = new THREE.Mesh(
    new THREE.RingGeometry(2.4, 9.6, 28),
    materials.waterfallFoam,
  );
  splashRingOuter.rotation.x = -Math.PI * 0.5;
  splashRingOuter.position.set(wheelX + 0.8, RIVER_WATER_Y + 0.18, wheelZ);
  splashRingOuter.userData.excludeFromGlbExport = true;
  splashGroup.add(splashRingOuter);

  const splashRingInner = new THREE.Mesh(
    new THREE.CircleGeometry(6.4, 24),
    materials.waterfallFoam,
  );
  splashRingInner.rotation.x = -Math.PI * 0.5;
  splashRingInner.position.set(wheelX + 2.8, RIVER_WATER_Y + 0.24, wheelZ + 0.4);
  splashRingInner.userData.excludeFromGlbExport = true;
  splashGroup.add(splashRingInner);

  // Soft feathered radial CanvasTexture for light localized plunge-pool mist & whitewater spray plumes
  const sprayCanvas = document.createElement('canvas');
  sprayCanvas.width = 128;
  sprayCanvas.height = 128;
  const sCtx = sprayCanvas.getContext('2d')!;
  const sGrad = sCtx.createRadialGradient(64, 68, 8, 64, 64, 60);
  sGrad.addColorStop(0.0, 'rgba(245, 251, 255, 0.72)');
  sGrad.addColorStop(0.45, 'rgba(224, 238, 248, 0.34)');
  sGrad.addColorStop(0.8, 'rgba(205, 224, 238, 0.10)');
  sGrad.addColorStop(1.0, 'rgba(200, 220, 235, 0.0)');
  sCtx.fillStyle = sGrad;
  sCtx.fillRect(0, 0, 128, 128);
  const sprayTex = new THREE.CanvasTexture(sprayCanvas);
  sprayTex.colorSpace = THREE.SRGBColorSpace;

  const sprayMat = new THREE.MeshBasicMaterial({
    map: sprayTex,
    color: 0xeaf4fc,
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const sprayPlanes: THREE.Mesh[] = [];
  const sprayGeo = new THREE.PlaneGeometry(8.8, 6.4);
  const sprayConfigs: Array<{ ox: number; oy: number; oz: number; ry: number; sx: number }> = [
    { ox: -1.8, oy: 2.3, oz: -3.6, ry: -0.52, sx: 1.05 },
    { ox: 1.2, oy: 2.8, oz: 4.4, ry: 0.25, sx: 1.18 },
    { ox: 4.6, oy: 2.1, oz: 1.8, ry: 0.68, sx: 1.25 },
    { ox: 7.4, oy: 1.8, oz: -1.4, ry: -0.35, sx: 1.1 },
  ];
  for (let i = 0; i < sprayConfigs.length; i++) {
    const cfg = sprayConfigs[i];
    const sp = new THREE.Mesh(sprayGeo, sprayMat);
    sp.position.set(wheelX + cfg.ox, RIVER_WATER_Y + cfg.oy, wheelZ + cfg.oz);
    sp.rotation.y = cfg.ry;
    sp.scale.set(cfg.sx, 1.0, 1.0);
    sp.userData.excludeFromGlbExport = true;
    splashGroup.add(sp);
    sprayPlanes.push(sp);
  }
  wheelAssembly.add(splashGroup);

  // Heavy oak & iron timber crank drive linkage rising from the 16m waterwheel axle up to the horn bellows!
  const deckY = 19.6;
  const towerZ = 181.5;
  staticMerger.addBeam(
    'TIMBER_DARK',
    materials.houseTimberDark,
    new THREE.Vector3(wheelX + 3.4, wheelCenterY + 1.0, wheelZ),
    new THREE.Vector3(rigX - 4.8, deckY - 0.8, towerZ + 1.4),
    0.46,
    0.46,
  );
  staticMerger.addCylinder(
    'IRON',
    materials.rustedIron,
    0.22,
    0.26,
    0,
    8,
    new THREE.Vector3(wheelX + 3.6, wheelCenterY + 2.4, wheelZ - 0.8),
    new THREE.Vector3(rigX - 4.2, deckY + 1.0, towerZ + 2.2),
  );

  rig.add(wheelAssembly);

  // =========================================================================
  // 3. HEAVY GROUNDED MEDIEVAL DARK-OAK TIMBER RIG & BATTERED STONE BASTION
  //    (ZERO thin radio-tower lattice! Chunky 0.85m-1.15m medieval oak beams & masonry footings!)
  // =========================================================================
  const halfSpanX = 5.8;
  const halfSpanZ = 5.4;

  // Massive battered limestone cliffside bastion retaining piers grounding the rig solidly into the cliff rock
  const legCorners: Array<[number, number]> = [
    [rigX - halfSpanX, towerZ - halfSpanZ],
    [rigX + halfSpanX, towerZ - halfSpanZ],
    [rigX - halfSpanX, towerZ + halfSpanZ],
    [rigX + halfSpanX, towerZ + halfSpanZ],
  ];

  // Central terraced masonry buttress wall hugging the stepped cliff behind the oak trestles
  const cliffCenterY = getGroundY(rigX, towerZ);
  staticMerger.addRoundedBox(
    'STONE_DARK',
    materials.fortressStoneDark,
    halfSpanX * 2 + 2.6,
    Math.max(12.0, -cliffCenterY + 8.0),
    6.4,
    0.16,
    rigX,
    cliffCenterY - 1.8,
    towerZ - 2.6,
  );

  const legBases: number[] = [];
  for (let i = 0; i < legCorners.length; i++) {
    const [lx, lz] = legCorners[i];
    const gy = getGroundY(lx, lz);
    // Heavy tiered stone bastion plinth anchored deeply into cliff bedrock
    const plinthTopY = Math.max(gy + 4.2, -16.0);
    const plinthBotY = gy - 5.5;
    const plinthH = plinthTopY - plinthBotY;
    staticMerger.addRoundedBox(
      'STONE_DARK',
      materials.fortressStoneDark,
      3.1,
      plinthH,
      3.1,
      0.14,
      lx,
      plinthBotY + plinthH * 0.5,
      lz,
    );
    // Stepped dressed-stone cap collar
    staticMerger.addRoundedBox(
      'STONE_LIGHT',
      materials.fortressStone,
      2.4,
      1.2,
      2.4,
      0.08,
      lx,
      plinthTopY + 0.35,
      lz,
    );
    legBases.push(plinthTopY + 0.6);

    // Massive 0.92m × 0.92m medieval dark-oak trestle corner timber post (battered slightly inward)
    const topX = rigX + (lx > rigX ? halfSpanX - 0.55 : -halfSpanX + 0.55);
    const topZ = towerZ + (lz > towerZ ? halfSpanZ - 0.55 : -halfSpanZ + 0.55);
    staticMerger.addBeam(
      'TIMBER_DARK',
      materials.houseTimberDark,
      new THREE.Vector3(lx, plinthTopY + 0.4, lz),
      new THREE.Vector3(topX, deckY + 0.2, topZ),
      0.92,
      0.92,
    );

    // Heavy iron corner tie-straps wrapping the oak posts
    for (const strapY of [plinthTopY + 2.2, 7.2, deckY - 1.4]) {
      if (strapY > plinthTopY + 0.8 && strapY < deckY) {
        const t = (strapY - (plinthTopY + 0.4)) / Math.max(1, deckY + 0.2 - (plinthTopY + 0.4));
        const sx = lx + (topX - lx) * t;
        const sz = lz + (topZ - lz) * t;
        staticMerger.addBox('IRON', materials.rustedIron, 1.04, 0.32, 1.04, sx, strapY, sz);
      }
    }
  }

  // Heavy intermediate oak bents & thick knee-braced medieval cap girders (NO thin wire X-lattice!)
  const bentLevels = [deckY - 0.6, 7.2, -4.5];
  for (const levelY of bentLevels) {
    const validCols = legCorners.map(([lx, lz], idx) => {
      const baseY = legBases[idx];
      const topX = rigX + (lx > rigX ? halfSpanX - 0.55 : -halfSpanX + 0.55);
      const topZ = towerZ + (lz > towerZ ? halfSpanZ - 0.55 : -halfSpanZ + 0.55);
      const t = Math.max(0, Math.min(1, (levelY - baseY) / Math.max(1, deckY + 0.2 - baseY)));
      return {
        x: lx + (topX - lx) * t,
        z: lz + (topZ - lz) * t,
        valid: levelY > baseY + 1.4,
      };
    });

    const perimeterEdges: Array<[number, number]> = [
      [0, 1],
      [1, 3],
      [3, 2],
      [2, 0],
    ];
    for (const [ia, ib] of perimeterEdges) {
      if (!validCols[ia].valid || !validCols[ib].valid) continue;
      const pA = new THREE.Vector3(validCols[ia].x, levelY, validCols[ia].z);
      const pB = new THREE.Vector3(validCols[ib].x, levelY, validCols[ib].z);
      // Heavy horizontal medieval cap girder (0.68m × 0.78m)
      staticMerger.addBeam('TIMBER_DARK', materials.houseTimberDark, pA, pB, 0.68, 0.78);

      // Chunky 45° medieval corner knee-braces (corbel struts) under each girder end!
      const edgeDir = new THREE.Vector3().subVectors(pB, pA).normalize();
      const braceLen = 2.8;
      staticMerger.addBeam(
        'TIMBER_DARK',
        materials.houseTimberDark,
        pA.clone().add(new THREE.Vector3(0, -braceLen, 0)),
        pA.clone().addScaledVector(edgeDir, braceLen),
        0.46,
        0.46,
      );
      staticMerger.addBeam(
        'TIMBER_DARK',
        materials.houseTimberDark,
        pB.clone().add(new THREE.Vector3(0, -braceLen, 0)),
        pB.clone().addScaledVector(edgeDir, -braceLen),
        0.46,
        0.46,
      );
    }
  }

  // Twin heavy diagonal oak buttress raker struts bracing the rig back against the solid South Wall cliff
  for (const sx of [-4.2, 4.2]) {
    staticMerger.addBeam(
      'TIMBER_DARK',
      materials.houseTimberDark,
      new THREE.Vector3(rigX + sx, 0.2, TOWN_APOTHEM + 2.2),
      new THREE.Vector3(rigX + sx, deckY - 1.2, towerZ - halfSpanZ + 0.6),
      0.72,
      0.72,
    );
  }

  // Heavy oak planked main working deck at y = 19.6m with projecting corbel joists
  staticMerger.addRoundedBox(
    'TIMBER_LIGHT',
    materials.weatheredTimber,
    halfSpanX * 2 + 1.8,
    0.62,
    halfSpanZ * 2 + 1.8,
    0.05,
    rigX,
    deckY,
    towerZ,
  );
  // Heavy floor joist ribs under top deck
  for (let jx = -halfSpanX; jx <= halfSpanX + 0.1; jx += 2.3) {
    staticMerger.addBox(
      'TIMBER_DARK',
      materials.houseTimberDark,
      0.42,
      0.56,
      halfSpanZ * 2 + 2.4,
      rigX + jx,
      deckY - 0.56,
      towerZ,
    );
  }

  // Mid-level timber service deck at y = 7.2m
  const midDeckY = 7.2;
  staticMerger.addBox(
    'TIMBER_LIGHT',
    materials.weatheredTimber,
    halfSpanX * 2 + 0.9,
    0.45,
    halfSpanZ * 2 + 0.9,
    rigX,
    midDeckY,
    towerZ,
  );

  // Heavy timber bridge walkway linking South Cliff Trail (z ≈ 169m) out to the rig's climber landing
  const rimY = getGroundY(rigX + 2.5, 169.5);
  staticMerger.addBox(
    'TIMBER_LIGHT',
    materials.weatheredTimber,
    2.9,
    0.36,
    12.8,
    rigX + halfSpanX + 1.5,
    rimY + 0.45,
    175.4,
  );
  // Bridge support posts
  staticMerger.addBox(
    'TIMBER_DARK',
    materials.houseTimberDark,
    0.45,
    8.5,
    0.45,
    rigX + halfSpanX + 2.5,
    rimY - 3.6,
    179.0,
  );

  // Cliffside climber ladders servicing the Horn Rig (merged directly into staticMerger!)
  addMergedClimberLadder(
    staticMerger,
    materials.houseTimberDark,
    materials.rustedIron,
    rigX + halfSpanX + 0.65,
    rimY + 0.3,
    deckY + 0.5,
    towerZ - 2.0,
    Math.PI * 0.5,
  );
  addMergedClimberLadder(
    staticMerger,
    materials.houseTimberDark,
    materials.rustedIron,
    rigX - halfSpanX - 0.65,
    Math.max(wheelCenterY + 2.0, getGroundY(rigX - halfSpanX, towerZ)),
    midDeckY + 0.3,
    towerZ + 1.8,
    -Math.PI * 0.5,
  );

  // Heavy timber parapet safety railings around the top working deck
  for (let rx = -halfSpanX; rx <= halfSpanX + 0.1; rx += 2.9) {
    for (const rz of [-halfSpanZ - 0.45, halfSpanZ + 0.45]) {
      staticMerger.addBox(
        'TIMBER_DARK',
        materials.houseTimberDark,
        0.24,
        1.22,
        0.24,
        rigX + rx,
        deckY + 0.82,
        towerZ + rz,
      );
    }
  }
  for (const rz of [-halfSpanZ - 0.45, halfSpanZ + 0.45]) {
    staticMerger.addBox(
      'TIMBER_LIGHT',
      materials.weatheredTimber,
      halfSpanX * 2 + 1.2,
      0.18,
      0.22,
      rigX,
      deckY + 1.34,
      towerZ + rz,
    );
  }

  // =========================================================================
  // 4. MASSIVE 15.0m OXIDIZED BRASS WAR-HORN (SAFEGUARD #1: STRICTLY INWARD -Z AT +25°!)
  // =========================================================================
  const hornElevationDeg = 25.0;
  const hornElevationRad = (hornElevationDeg * Math.PI) / 180;
  const hornLength = 15.0;

  // Exact inward-northward aim unit vector over the South Wall toward town rooftops (0, 0, 0)
  const aimDir = new THREE.Vector3(
    0,
    Math.sin(hornElevationRad),
    -Math.cos(hornElevationRad),
  ).normalize();

  const hornBasePos = new THREE.Vector3(rigX, deckY + 2.9, towerZ + 3.2);

  // Heavy oak & iron air-bellows compression house at the rear horn throat
  staticMerger.addRoundedBox(
    'TIMBER_DARK',
    materials.houseTimberDark,
    3.8,
    3.2,
    4.2,
    0.1,
    hornBasePos.x,
    deckY + 1.85,
    hornBasePos.z + 1.4,
  );
  staticMerger.addBox(
    'IRON',
    materials.rustedIron,
    4.0,
    0.3,
    4.4,
    hornBasePos.x,
    deckY + 3.45,
    hornBasePos.z + 1.4,
  );

  // Massive medieval A-frame oak trunnion cradles holding the 15m brass barrel
  for (const sx of [-2.05, 2.05]) {
    const frontCradleY = deckY + 5.1;
    staticMerger.addBeam(
      'TIMBER_DARK',
      materials.houseTimberDark,
      new THREE.Vector3(rigX + sx, deckY, towerZ - 4.0),
      new THREE.Vector3(rigX + sx * 0.72, frontCradleY, towerZ - 2.2),
      0.56,
      0.56,
    );
    staticMerger.addBeam(
      'TIMBER_DARK',
      materials.houseTimberDark,
      new THREE.Vector3(rigX + sx, deckY, towerZ - 0.4),
      new THREE.Vector3(rigX + sx * 0.72, frontCradleY, towerZ - 2.2),
      0.56,
      0.56,
    );
  }
  staticMerger.addBeam(
    'TIMBER_LIGHT',
    materials.weatheredTimber,
    new THREE.Vector3(rigX - 1.8, deckY + 4.85, towerZ - 2.2),
    new THREE.Vector3(rigX + 1.8, deckY + 4.85, towerZ - 2.2),
    0.58,
    0.58,
  );

  // Flush ALL static stone, oak, plank & iron structures into ~5 merged draw calls!
  staticMerger.flushTo(rig, 'HORN_RIG_STATIC');

  // Unmerged 15.0m Brass War-Horn assembly pivoted cleanly at throat & oriented along aimDir
  const hornPivot = new THREE.Group();
  hornPivot.name = 'HERO_BRASS_HORN';
  hornPivot.position.copy(hornBasePos);
  hornPivot.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), aimDir);

  const lathePts: THREE.Vector2[] = [];
  const profileSteps = 28;
  for (let i = 0; i <= profileSteps; i++) {
    const t = i / profileSteps;
    const y = t * hornLength;
    const r =
      0.42 +
      0.55 * t +
      1.58 * Math.pow(t, 3.6) +
      (t > 0.94 ? Math.sin(((t - 0.94) / 0.06) * Math.PI) * 0.22 : 0);
    lathePts.push(new THREE.Vector2(r, y));
  }
  const hornGeo = new THREE.LatheGeometry(lathePts, 28);
  hornMerger.add('BRASS', materials.oxidizedBrass, hornGeo, new THREE.Matrix4());
  hornGeo.dispose();

  for (const ringT of [0.16, 0.38, 0.62, 0.84, 0.99]) {
    const ry = ringT * hornLength;
    const rr = 0.44 + 0.55 * ringT + 1.58 * Math.pow(ringT, 3.6) + 0.06;
    const bandGeo = new THREE.TorusGeometry(rr, ringT > 0.95 ? 0.14 : 0.09, 8, 28);
    bandGeo.rotateX(Math.PI * 0.5);
    hornMerger.add(
      ringT > 0.95 ? 'BRASS' : 'IRON_RINGS',
      ringT > 0.95 ? materials.oxidizedBrass : materials.rustedIron,
      bandGeo,
      new THREE.Matrix4().makeTranslation(0, ry, 0),
    );
    bandGeo.dispose();
  }
  hornMerger.flushTo(hornPivot, 'BRASS_HORN_15M');

  // Dark hollow interior cone inside the flared brass bell mouth
  const bellInner = new THREE.Mesh(
    new THREE.ConeGeometry(2.38, 4.4, 24, 1, true),
    materials.castIronDark,
  );
  bellInner.position.y = hornLength - 2.22;
  bellInner.rotation.x = Math.PI;
  hornPivot.add(bellInner);

  rig.add(hornPivot);

  // =========================================================================
  // 5. ACOUSTIC BLAST SHOCKWAVE RINGS (Safeguard #1: excludeFromGlbExport = true!)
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
  const ringGeo = new THREE.TorusGeometry(2.4, 0.18, 10, 32);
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
  // 6. SOUTH CLIFF AMBUSH ANCHORS (exportable THREE.Group nodes; debug rings excluded from .glb)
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

  const ambushSpecs = getSouthCliffAmbushAnchorSpecs();
  for (const spec of ambushSpecs) {
    const anchorGroup = new THREE.Group();
    anchorGroup.name = spec.name;
    anchorGroup.position.set(spec.position[0], spec.position[1], spec.position[2]);
    anchorGroup.rotation.y = spec.yawRad;
    anchorGroup.userData = {
      anchorType: 'south_cliff_ambush',
      groundY: spec.position[1],
      target: spec.target,
    };

    const debugRing = new THREE.Mesh(ambushDebugRingGeo, ambushDebugMat);
    debugRing.name = `${spec.name}_DEBUG_RING`;
    debugRing.position.y = 0.04;
    debugRing.castShadow = false;
    debugRing.receiveShadow = false;
    debugRing.userData.excludeFromGlbExport = true;
    anchorGroup.add(debugRing);

    const debugArrow = new THREE.Mesh(ambushDebugArrowGeo, ambushDebugMat);
    debugArrow.name = `${spec.name}_DEBUG_ARROW`;
    debugArrow.position.set(0, 0.045, 0.62);
    debugArrow.castShadow = false;
    debugArrow.receiveShadow = false;
    debugArrow.userData.excludeFromGlbExport = true;
    anchorGroup.add(debugArrow);

    hornRigRoot.add(anchorGroup);
  }

  // Store mathematical Safeguard #1 & Pass 4.5 audit samples for worldAudit.ts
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

  registerSolidFootprint({
    id: 'hero_south_horn_rig',
    name: 'HERO_SOUTH_HORN_RIG',
    box: new THREE.Box3(
      new THREE.Vector3(rigX - halfSpanX - 1.5, getGroundY(rigX, towerZ) - 3.5, towerZ - halfSpanZ - 1.5),
      new THREE.Vector3(rigX + halfSpanX + 1.5, deckY + 12, towerZ + halfSpanZ + 1.5),
    ),
    category: 'hero_horn',
    embedDepth: 3.5,
    allowWallContact: true,
  });

  // Live blast-test & continuous flow-integrated wheel animation state
  let blastElapsed = -1;
  const blastDuration = 3.6;
  let wheelAngle = 0;
  let splashPhase = 0;

  function triggerBlast(): void {
    blastElapsed = 0;
    shockwaveGroup.visible = true;
    playSynthesizedWarHorn();
  }

  function update(
    dt: number,
    _elapsedSec: number,
    riverFlowSpeed = DEFAULT_RIVER_FLOW_SPEED,
  ): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    const speed = Math.max(0.2, riverFlowSpeed);
    wheelAngle += safeDt * 0.34 * speed;
    splashPhase += safeDt * speed;

    // 1. Heavy monumental rotation of the 16.0m wooden river waterwheel locked to river current speed
    waterwheelPivot.rotation.x = -wheelAngle;

    // 2. Churning splash foam & light rising mist animation at the waterwheel plunge pool
    splashRingOuter.rotation.z = splashPhase * 0.42;
    const pulseA = 1.0 + Math.sin(splashPhase * 2.6) * 0.09;
    splashRingOuter.scale.set(pulseA, pulseA, 1);
    const pulseB = 0.94 + Math.cos(splashPhase * 3.4) * 0.11;
    splashRingInner.scale.set(pulseB, pulseB, 1);
    for (let i = 0; i < sprayPlanes.length; i++) {
      const sp = sprayPlanes[i];
      const cfg = sprayConfigs[i];
      sp.position.y =
        RIVER_WATER_Y + cfg.oy + Math.sin(splashPhase * 2.1 + i * 1.65) * 0.65;
      const swayScale = 0.92 + Math.cos(splashPhase * 1.8 + i * 1.3) * 0.14;
      sp.scale.set(cfg.sx * swayScale, swayScale, 1.0);
    }

    // 3. Horn blast recoil vibration & staggered expanding acoustic shockwave rings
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
    update,
    dispose() {
      ringGeo.dispose();
      sprayGeo.dispose();
      sprayMat.dispose();
      sprayTex.dispose();
      ambushDebugRingGeo.dispose();
      ambushDebugArrowGeo.dispose();
      ambushDebugMat.dispose();
      for (const r of shockRings) r.mat.dispose();
    },
  };
}
