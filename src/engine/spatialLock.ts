import * as THREE from 'three';
import { fbm2D, ridgedFbm2D } from './prng';
import { getEastRoadZ } from '../world/roadProfile';

/**
 * Spatial Lock & Analytical World Topology for "A Very Polite City"
 * Scale: 1.0 unit = 1.0 meter | Origin (0,0,0) = Central Pottery Market Well
 * Axes: -X = West Approach & Gatehouse | +X = East Exit Road | +Z = South River Canyon | -Z = North
 */

export const TOWN_APOTHEM = 160.0; // Outer wall face distance from (0,0)
export const WALL_THICKNESS = 8.5;
export const WALL_INNER_APOTHEM = TOWN_APOTHEM - WALL_THICKNESS; // 151.5m
export const WALL_HEIGHT = 30.0;
export const TOWER_HEIGHT = 36.0;
export const SPIKE_LENGTH = 4.0;
export const SPIKE_LEDGE_Y = 29.5;
export const APRON_CLEAR_WIDTH = 25.0; // x = -185m to -160m tree-free grass apron
export const CANYON_DEPTH = 43.2; // Deep riverbed carved safely at -40m..-45m beneath -30.0m rushing river
export const RIVER_WATER_Y = -30.0;

export const WEST_ROAD_START_X = -560.0;
export const WEST_ROAD_END_X = -160.0;
export const EAST_ROAD_START_X = 160.0;
export const EAST_ROAD_END_X = 1080.0;
export const ROAD_WIDTH = 5.5;
export const MAX_TOWN_SKYLINE_M = 15.0;
export const MAIN_AVENUE_LANE_HALF_WIDTH = 4.5; // True 9.0m driving width (+ 1.5m raised sidewalks each side)

export const HERO_INN_LOT = {
  x: -68.0,
  z: 44.0,
  width: 12.0,
  depth: 10.0,
  rotationY: 0.0,
} as const;

export interface OrientedRect2D {
  cx: number;
  cz: number;
  halfW: number;
  halfD: number;
  rotationY: number;
}

export interface SolidFootprint {
  id: string;
  name: string;
  box: THREE.Box3;
  category:
    | 'wall'
    | 'tower'
    | 'gatehouse'
    | 'shack'
    | 'prop'
    | 'guide'
    | 'building'
    | 'bridge'
    | 'hero_inn'
    | 'hero_horn'
    | 'rampart';
  embedDepth: number;
  allowWallContact?: boolean;
  obb?: OrientedRect2D;
  maxHeight?: number;
}

const solidFootprints: SolidFootprint[] = [];

export function clearSolidFootprints(): void {
  solidFootprints.length = 0;
}

export function registerSolidFootprint(fp: SolidFootprint): void {
  solidFootprints.push(fp);
}

export function getSolidFootprints(): readonly SolidFootprint[] {
  return solidFootprints;
}

/**
 * Exact 2D Separating Axis Theorem (SAT) overlap depth between two oriented rectangles.
 * Returns positive penetration depth in meters (0 if separated or merely touching).
 */
export function computeObbOverlap2D(
  a: OrientedRect2D,
  b: OrientedRect2D,
  margin = 0,
): number {
  const cosA = Math.cos(a.rotationY);
  const sinA = Math.sin(a.rotationY);
  const cosB = Math.cos(b.rotationY);
  const sinB = Math.sin(b.rotationY);

  // Local axes in XZ plane (matches Three.js Y-rotation convention: local X = (cos, -sin), local Z = (sin, cos))
  const ax1x = cosA;
  const ax1z = -sinA;
  const ax2x = sinA;
  const ax2z = cosA;

  const bx1x = cosB;
  const bx1z = -sinB;
  const bx2x = sinB;
  const bx2z = cosB;

  const dx = b.cx - a.cx;
  const dz = b.cz - a.cz;

  const aHW = a.halfW + margin * 0.5;
  const aHD = a.halfD + margin * 0.5;
  const bHW = b.halfW + margin * 0.5;
  const bHD = b.halfD + margin * 0.5;

  const axes: Array<[number, number]> = [
    [ax1x, ax1z],
    [ax2x, ax2z],
    [bx1x, bx1z],
    [bx2x, bx2z],
  ];

  let minOverlap = Infinity;
  for (const [ux, uz] of axes) {
    const centerDist = Math.abs(dx * ux + dz * uz);
    const projA =
      aHW * Math.abs(ax1x * ux + ax1z * uz) +
      aHD * Math.abs(ax2x * ux + ax2z * uz);
    const projB =
      bHW * Math.abs(bx1x * ux + bx1z * uz) +
      bHD * Math.abs(bx2x * ux + bx2z * uz);
    const overlap = projA + projB - centerDist;
    if (overlap <= 0) return 0;
    if (overlap < minOverlap) minOverlap = overlap;
  }

  return minOverlap;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Exact octagonal apothem distance from origin (0,0).
 * Returns <= 160.0 inside the 320m x 320m octagonal fortress outer perimeter.
 */
export function getOctagonApothemDist(x: number, z: number): number {
  const ax = Math.abs(x);
  const az = Math.abs(z);
  const diag = (ax + az) * Math.SQRT1_2;
  return Math.max(ax, az, diag);
}

/**
 * West Forest Approach Road centerline Z(x) for x in [-560, -160].
 * Gentle S-curve from (-560, +18) over the ridge crest around (-380, -11),
 * straightening cleanly to z = 0 before entering the West Gatehouse at (-160, 0).
 */
export function getWestRoadZ(x: number): number {
  if (x >= -190) return 0;
  const clampedX = Math.max(-620, Math.min(-190, x));
  const t = (clampedX - -560) / (-190 - -560); // 0 at -560, 1 at -190
  const env = 1.0 - smoothstep(0.68, 1.0, t);
  const curve = 18.0 * Math.cos(t * Math.PI * 1.38) - 5.0 * Math.sin(t * Math.PI * 2.0);
  return curve * env;
}

/**
 * Derivative dZ/dx of West Approach Road for road heading tangents.
 */
export function getWestRoadSlope(x: number): number {
  const eps = 0.5;
  return (getWestRoadZ(x + eps) - getWestRoadZ(x - eps)) / (2 * eps);
}

/**
 * South River Canyon Gorge centerline Z(x).
 * Passes closely outside the South Wall (z = +160m) with the north cliff rim at z ≈ +168m.
 */
export function getCanyonCenterZ(x: number): number {
  // Natural meandering gorge centerline with multi-octave lateral crag jitter (stops straight-trench look)
  // Curves gracefully southward beyond x > 200m so the distant river bends behind overlapping canyon bluffs
  const eastBend = x > 200 ? Math.pow((x - 200) * 0.0052, 1.85) * 145.0 : 0;
  const macroCurve =
    218.0 -
    18.0 * Math.tanh((x - 10) / 170) +
    15.0 * Math.sin(x * 0.0068) +
    (x < -110 ? Math.pow((-110 - x) * 0.065, 1.6) * 8.5 : 0) +
    eastBend;
  // Subtle lateral bend jitter damped softly near the Hero Horn Rig (x ≈ +22) for predictable anchoring
  const rigCalm = 1.0 - 0.55 * Math.exp(-Math.pow((x - 22) / 28, 2));
  const lateralJitter =
    ((fbm2D(x * 0.017 + 4.3, 1.9, 3, 6142) - 0.5) * 16.0 +
      (fbm2D(x * 0.048 - 2.1, 7.4, 2, 9213) - 0.5) * 5.2) *
    rigCalm;
  return macroCurve + lateralJitter;
}

export function getCanyonHalfWidth(x: number): number {
  // Jagged pinching & widening limestone gorge walls (~38m..58m half-width)
  const baseW = 45.0 + 9.5 * Math.sin(x * 0.0082 + 0.5);
  const cragPinch = (fbm2D(x * 0.024 - 6.1, 3.7, 3, 4491) - 0.5) * 13.5;
  return Math.max(33.0, baseW + cragPinch);
}

/**
 * South Cliff Horn footpath centerline: clean natural rocky bench hugging ONLY
 * the South Wall rim & canyon overlook (NO side-road branching off West Approach Road).
 */
export const SOUTH_TRAIL_POINTS: ReadonlyArray<[number, number]> = [
  [-42, 169.5],
  [-18, 170.4],
  [0, 170.5],
  [24, 170.2],
  [58, 169.0],
];

export function distanceToPolylineXZ(
  x: number,
  z: number,
  pts: ReadonlyArray<[number, number]>,
): { dist: number; t: number } {
  let minDistSq = Infinity;
  let bestT = 0;
  const totalSegs = pts.length - 1;

  for (let i = 0; i < totalSegs; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const abx = bx - ax;
    const abz = bz - az;
    const lenSq = abx * abx + abz * abz;
    let u = lenSq > 1e-6 ? ((x - ax) * abx + (z - az) * abz) / lenSq : 0;
    u = Math.max(0, Math.min(1, u));
    const px = ax + abx * u;
    const pz = az + abz * u;
    const dx = x - px;
    const dz = z - pz;
    const dSq = dx * dx + dz * dz;
    if (dSq < minDistSq) {
      minDistSq = dSq;
      bestT = (i + u) / totalSegs;
    }
  }
  return { dist: Math.sqrt(minDistSq), t: bestT };
}

/**
 * Master analytical height function getGroundY(x, z) in meters.
 * Guarantees 100% consistent elevation across terrain mesh, roads, props, scale ghosts, and Eye-Level Walk.
 */
export function getGroundY(x: number, z: number): number {
  const octDist = getOctagonApothemDist(x, z);

  // 1. Inside the 320m x 320m octagonal town dish: strictly flat y = 0.0m
  if (octDist <= TOWN_APOTHEM + 1.5) {
    return 0.0;
  }

  // 2. Base rolling highland valley basin (±4m gentle hills outside the 25m cleared apron)
  const apronBlend = smoothstep(TOWN_APOTHEM + 14.0, TOWN_APOTHEM + 52.0, octDist);
  const hillNoise = (fbm2D(x * 0.0042, z * 0.0042, 4, 2026) - 0.5) * 8.2;
  const microUndulation = (fbm2D(x * 0.018, z * 0.018, 2, 7711) - 0.5) * 1.1;
  let y = (hillNoise + microUndulation) * apronBlend;

  // 3. West Approach Road (+3.5m ridge crest near x = -380m, flat into West Gatehouse)
  if (x < -158 && x > -620) {
    const roadZ = getWestRoadZ(x);
    const distFromRoad = Math.abs(z - roadZ);
    const ridgeHeight = 3.5 * Math.exp(-Math.pow((x + 380) / 92, 2));
    // Fade ridge cleanly to 0 before the 25m wall apron at x = -185m
    const westApronFade = 1.0 - smoothstep(-245, -188, x);
    const targetRoadY = ridgeHeight * westApronFade;

    // Road profile: 5.5m roadbed with +0.12m center crown, twin 1.6m ruts, 0.75m ditches
    if (distFromRoad < 18.0) {
      const roadBlend = 1.0 - smoothstep(4.2, 16.5, distFromRoad);
      let profileOffset = 0;
      if (distFromRoad < 2.75) {
        const u = distFromRoad / 2.75; // 0 at center, 1 at shoulder
        // Camber crown (+0.12m)
        profileOffset += 0.12 * (1.0 - u * u);
        // Twin wagon ruts centered at ±1.1m from centerline
        const rutDist = Math.abs(distFromRoad - 1.1);
        if (rutDist < 0.55) {
          profileOffset -= 0.09 * Math.cos((rutDist / 0.55) * Math.PI * 0.5);
        }
      } else if (distFromRoad < 3.65) {
        // 0.75m shallow grassy drainage ditches
        const dU = (distFromRoad - 2.75) / 0.9;
        profileOffset -= 0.24 * Math.sin(dU * Math.PI);
      }
      y = y * (1 - roadBlend) + (targetRoadY + profileOffset) * roadBlend;
    }
  }

  // 4. Pass 5.2 Cinema-Grade East Escape Horizon (Band 1 foothills, Band 2 sunlit valley river basin, smooth curving highway)
  if (x > 158 && x < 1760) {
    const eastRoadZ = getEastRoadZ(Math.min(x, EAST_ROAD_END_X));
    const absDz = Math.abs(z - eastRoadZ);

    // Keep the immediate +-48m valley corridor gently open near the road, rising into soft rolling foothills beyond
    const eastCorridorFlat = 1.0 - smoothstep(32, 82, absDz);
    y *= 1.0 - eastCorridorFlat * 0.82;

    // Band 1 (x = 190..620): gentle rolling sunlit green-gold foothills flanking the road beyond +-28m
    if (x > 185 && x < 680 && absDz > 24) {
      const band1Env = smoothstep(185, 310, x) * (1.0 - smoothstep(540, 680, x));
      const sideRise = smoothstep(24, 155, absDz);
      const foothillWave =
        fbm2D(x * 0.0052 + 1.7, z * 0.0052 - 2.4, 3, 5201) * 20.0 +
        fbm2D(x * 0.014, z * 0.014, 2, 5209) * 4.2;
      y += foothillWave * band1Env * sideRise;
    }

    // Band 2 (x = 580..980): wide mist-softened eastern valley basin
    if (x > 560 && x < 1040) {
      const basinEnv = smoothstep(560, 690, x) * (1.0 - smoothstep(910, 1040, x));
      const roadBridgeShield = smoothstep(16, 44, absDz);
      y -= 5.4 * basinEnv * roadBridgeShield;
    }

    // Smoothly benched East Escape highway bed along getEastRoadZ(x) out to x = 1100m
    if (x < 1120 && absDz < 10.5) {
      const roadBlend = 1.0 - smoothstep(3.0, 9.5, absDz);
      const u = Math.min(1, absDz / 3.0);
      const crown = absDz < 3.0 ? 0.1 * (1 - u * u) : 0;
      // Gentle scenic rolling elevation along the eastern highway (stays cleanly above the -6.2m valley river)
      const roadProfileY =
        Math.sin((x - 160) * 0.0055) * 1.15 * smoothstep(175, 290, x) * (1.0 - smoothstep(940, 1110, x)) +
        crown;
      y = y * (1 - roadBlend) + roadProfileY * roadBlend;
    }
  }

  // 5. Distant Highland Mountain Rim + Pass 5.2 Band 3 East Snow-Capped Alpine Sunset Saddle
  const radialDist = Math.hypot(x, z);
  if (radialDist > 520) {
    const rimT = smoothstep(540, 1020, radialDist);
    // Keep the East Escape valley open through Band 1 & 2, then rise into layered alpine peaks in Band 3 (x > 1000)
    const eastRoadZ = x > 180 ? getEastRoadZ(Math.min(x, EAST_ROAD_END_X)) : 0;
    const eastRoadClear =
      x > 180 && x < 1260
        ? (1.0 - smoothstep(26, 145, Math.abs(z - eastRoadZ))) * (1.0 - smoothstep(1060, 1260, x))
        : 0.0;
    const eastValleyBasinClear =
      x > 520 && x < 1120
        ? smoothstep(520, 660, x) *
          (1.0 - smoothstep(940, 1120, x)) *
          (1.0 - smoothstep(260, 440, Math.abs(z)))
        : 0.0;
    // Keep the entire central East Escape sightline (|z| < 260m) wide open all the way to Band 3 (no mid-valley wall hump!)
    const eastCentralSightlineClear =
      x > 180 ? 1.0 - smoothstep(110, 320, Math.abs(z)) : 0.0;
    const eastCorridorMask =
      x > 180
        ? (1.0 - 0.96 * eastCentralSightlineClear) *
          (1.0 - eastRoadClear) *
          (1.0 - eastValleyBasinClear * 0.92)
        : 1.0;
    // Keep canyon outlet open along SE river channel
    const canyonZ = getCanyonCenterZ(x);
    const riverPassMask =
      z > 130 ? 1.0 - 0.75 * (1.0 - smoothstep(50, 145, Math.abs(z - canyonZ))) : 1.0;

    const ridge = ridgedFbm2D(x * 0.0024, z * 0.0024, 5, 9103);
    const secondary = fbm2D(x * 0.006, z * 0.006, 3, 5219);
    const mtnHeight = (155 + ridge * 135 + secondary * 35) * rimT * rimT * eastCorridorMask * riverPassMask;
    y += mtnHeight;

    // Sculpt a graceful low central sunset saddle along +X (x > 1140, |z| < 320) framed by towering flanking snow peaks
    if (x > 1100) {
      const band3T = smoothstep(1100, 1520, x);
      const saddleCenterMask = 1.0 - smoothstep(130, 390, Math.abs(z));
      // Graceful ~36..54m horizon silhouette saddle (~2 deg elevation) well below the ~7.6 deg East sunset solar disc
      const saddleTargetY = 34.0 + ridge * 16.0 + secondary * 6.0;
      const saddleBlend = band3T * saddleCenterMask * 0.95;
      y = y * (1.0 - saddleBlend) + saddleTargetY * saddleBlend;

      // Boost flanking North & South alpine peaks (|z| = 240..760) to crisp 155..265m snow-capped silhouettes framing the sunset
      const flankMask = smoothstep(195, 380, Math.abs(z)) * (1.0 - smoothstep(720, 960, Math.abs(z)));
      if (flankMask > 0.01) {
        const peakBoost = (62.0 + ridge * 84.0) * band3T * flankMask;
        y += peakBoost;
      }
    }
  }

  // 5b. Pass 5.2 Band 2 Meandering East Valley River Channel (carved post-rim so y = -6.2m river shines cleanly!)
  if (x > 640 && x < 950 && Math.abs(z) < 465) {
    const eastRoadZ = getEastRoadZ(Math.min(x, EAST_ROAD_END_X));
    const absDz = Math.abs(z - eastRoadZ);
    const roadBridgeShield = smoothstep(16, 44, absDz);
    const valleyRiverX = 795.0 + Math.sin(z * 0.0082) * 44.0 + Math.cos(z * 0.019) * 16.0;
    const distToValleyRiver = Math.abs(x - valleyRiverX);
    if (distToValleyRiver < 56.0) {
      const zEndFade = 1.0 - smoothstep(380, 460, Math.abs(z));
      const channelCut = (1.0 - smoothstep(18.0, 54.0, distToValleyRiver)) * roadBridgeShield * zEndFade;
      const targetBedY = -9.6 + (fbm2D(x * 0.04, z * 0.04, 2, 5233) - 0.5) * 0.8;
      y = y * (1.0 - channelCut) + targetBedY * channelCut;
    }
  }

  // 6. Naturalized South River Canyon Gorge (jagged lateral rims + stepped limestone cliff strata to -45m river)
  if (z > 138 && x > -450 && x < 740) {
    const canyonZ = getCanyonCenterZ(x);
    const halfW = getCanyonHalfWidth(x);
    const sideSign = z >= canyonZ ? 1 : -1;
    // Jagged rim rock indentation per wall side so opposing cliffs never mirror symmetrically
    const rimJitter =
      (fbm2D(x * 0.036 + sideSign * 11.4, z * 0.022, 3, 7319) - 0.5) * 14.0 +
      (fbm2D(x * 0.095, z * 0.075 + sideSign * 4.2, 2, 2891) - 0.5) * 4.5;
    const distFromRiver = Math.abs(z - canyonZ) + rimJitter;

    // Ensure the fortress South Wall outer foundation (octDist <= 166.5) stays solid above the cliff
    const wallShield = smoothstep(165.5, 171.2, octDist);
    // Smooth longitudinal end tapers so neither far end terminates in a vertical shear wall
    const canyonXFade =
      smoothstep(-445, -320, x) * (1.0 - smoothstep(560, 725, x));

    // Steep irregular limestone cliff drop with natural horizontal strata benches
    const rawDrop = 1.0 - smoothstep(halfW - 18.0, halfW + 7.5, distFromRiver);
    const canyonMask = rawDrop * wallShield * canyonXFade;
    if (canyonMask > 0.001) {
      // Quantize drop with smooth blended limestone strata shelves (5 distinct geological ledges!)
      const strataCount = 5.0;
      const sVal = canyonMask * strataCount;
      const sFloor = Math.floor(sVal);
      const sFrac = sVal - sFloor;
      // Sharp cliff risers separated by flatter eroded limestone benches
      const steppedFrac = smoothstep(0.18, 0.86, sFrac);
      const steppedMask = (sFloor + steppedFrac) / strataCount;
      const strataBlend = canyonMask * 0.58 + steppedMask * 0.42;

      const cliffCrag = (fbm2D(x * 0.055, z * 0.055, 3, 8841) - 0.5) * 3.8;
      const bedDepth = -CANYON_DEPTH + (fbm2D(x * 0.025, z * 0.025, 2, 3317) - 0.5) * 1.4;
      const edgeCragEnvelope = canyonMask * (1.0 - canyonMask) * 4.0;
      y = y * (1.0 - strataBlend) + bedDepth * strataBlend + cliffCrag * edgeCragEnvelope;
    }
  }

  // 7. South Cliff Horn natural rocky bench strictly along the South Wall rim (zero SW meadow scar)
  if (x > -52 && x < 72 && z > 158 && z < 182) {
    const { dist } = distanceToPolylineXZ(x, z, SOUTH_TRAIL_POINTS);
    if (dist < 4.5 && octDist > TOWN_APOTHEM + 2.0) {
      const trailBlend = 1.0 - smoothstep(1.6, 4.4, dist);
      // Keep the South Cliff overlook ledge gently benched near y = 0.0 to -0.3m
      const targetBenchY = Math.max(-0.45, Math.min(1.2, y * 0.35));
      y = y * (1.0 - trailBlend) + targetBenchY * trailBlend;
    }
  }

  return y;
}

/**
 * Snap an Object3D strictly onto analytical ground at (x, z) using Box3 min.y
 * minus any explicit embedDepth (e.g., 0.4m stone plinths / 1.5m fortress bases).
 */
export function placeOnGround(
  obj: THREE.Object3D,
  x: number,
  z: number,
  embedDepth = 0,
): number {
  obj.position.set(x, 0, z);
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  const groundY = getGroundY(x, z);
  if (isFinite(box.min.y)) {
    const deltaY = groundY - embedDepth - box.min.y;
    obj.position.y += deltaY;
  } else {
    obj.position.y = groundY - embedDepth;
  }
  obj.userData.embedDepth = embedDepth;
  obj.updateMatrixWorld(true);
  return groundY;
}

/**
 * Snap a prop cleanly onto top of another surface object's Box3 max.y.
 */
export function placeOnSurface(
  prop: THREE.Object3D,
  surfaceObj: THREE.Object3D,
  offsetY = 0,
): void {
  surfaceObj.updateMatrixWorld(true);
  prop.updateMatrixWorld(true);
  const surfaceBox = new THREE.Box3().setFromObject(surfaceObj);
  const propBox = new THREE.Box3().setFromObject(prop);
  if (isFinite(surfaceBox.max.y) && isFinite(propBox.min.y)) {
    prop.position.y += surfaceBox.max.y + offsetY - propBox.min.y;
    prop.updateMatrixWorld(true);
  }
}

/**
 * Check if two Box3 volumes penetrate by more than tolerance meters.
 */
export function computeBoxPenetration(a: THREE.Box3, b: THREE.Box3): number {
  if (!a.intersectsBox(b)) return 0;
  const ox = Math.min(a.max.x, b.max.x) - Math.max(a.min.x, b.min.x);
  const oy = Math.min(a.max.y, b.max.y) - Math.max(a.min.y, b.min.y);
  const oz = Math.min(a.max.z, b.max.z) - Math.max(a.min.z, b.min.z);
  return Math.min(ox, oy, oz);
}
