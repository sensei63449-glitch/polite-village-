import * as THREE from 'three';
import { fbm2D, ridgedFbm2D } from './prng';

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
export const CANYON_DEPTH = 48.0; // Deep riverbed carved cleanly below -42.0m reflective river surface
export const RIVER_WATER_Y = -42.0;

export const WEST_ROAD_START_X = -560.0;
export const WEST_ROAD_END_X = -160.0;
export const EAST_ROAD_START_X = 160.0;
export const EAST_ROAD_END_X = 960.0;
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
  const macroCurve =
    218.0 -
    18.0 * Math.tanh((x - 10) / 170) +
    15.0 * Math.sin(x * 0.0068) +
    (x < -110 ? Math.pow((-110 - x) * 0.065, 1.6) * 8.5 : 0);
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
 * South Cliff Trail centerline: branches off West Approach Road at x = -205m
 * and follows a 2.8m bench southward along the SW fortress perimeter to the South Canyon overlook.
 */
export const SOUTH_TRAIL_POINTS: ReadonlyArray<[number, number]> = [
  [-205, getWestRoadZ(-205)],
  [-198, 28],
  [-192, 68],
  [-176, 108],
  [-142, 146],
  [-102, 174],
  [-58, 175],
  [-10, 171],
  [36, 169],
  [68, 169],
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

  // 4. East Sunset Exit Road (dead-straight 800m corridor, flat ±60m barren horizon)
  if (x > 158 && x < 1020) {
    const absZ = Math.abs(z);
    const eastCorridorFlat = 1.0 - smoothstep(42, 85, absZ);
    y *= 1.0 - eastCorridorFlat * 0.88;
    if (absZ < 8.5) {
      const roadBlend = 1.0 - smoothstep(2.75, 7.5, absZ);
      const u = Math.min(1, absZ / 2.75);
      const crown = absZ < 2.75 ? 0.1 * (1 - u * u) : 0;
      y = y * (1 - roadBlend) + crown * roadBlend;
    }
  }

  // 5. Distant Highland Mountain Rim (r = 680m to 1250m, height +180m to +280m)
  const radialDist = Math.hypot(x, z);
  if (radialDist > 520) {
    const rimT = smoothstep(540, 1020, radialDist);
    // Keep the East Exit sunset corridor open (lower distant saddle along +X)
    const eastOpenMask =
      x > 180 ? 1.0 - 0.84 * (1.0 - smoothstep(65, 290, Math.abs(z))) : 1.0;
    // Keep canyon outlet open along SE river channel
    const canyonZ = getCanyonCenterZ(x);
    const riverPassMask =
      z > 130 ? 1.0 - 0.75 * (1.0 - smoothstep(50, 145, Math.abs(z - canyonZ))) : 1.0;

    const ridge = ridgedFbm2D(x * 0.0024, z * 0.0024, 5, 9103);
    const secondary = fbm2D(x * 0.006, z * 0.006, 3, 5219);
    const mtnHeight = (155 + ridge * 135 + secondary * 35) * rimT * rimT * eastOpenMask * riverPassMask;
    y += mtnHeight;
  }

  // 6. Naturalized South River Canyon Gorge (jagged lateral rims + stepped limestone cliff strata to -45m river)
  if (z > 138 && x > -360 && x < 740) {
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

    // Steep irregular limestone cliff drop with natural horizontal strata benches
    const rawDrop = 1.0 - smoothstep(halfW - 18.0, halfW + 7.5, distFromRiver);
    const canyonMask = rawDrop * wallShield;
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

  // 7. South Cliff Trail 2.8m rocky bench connecting West Approach (x=-205) to South Canyon rim
  if (x > -220 && x < 90 && z > -25 && z < 195) {
    const { dist } = distanceToPolylineXZ(x, z, SOUTH_TRAIL_POINTS);
    if (dist < 4.5 && octDist > TOWN_APOTHEM + 2.0) {
      const trailBlend = 1.0 - smoothstep(1.4, 4.2, dist);
      // Keep trail gently benched near y = 0.0 to -0.3m on cliff edge
      const targetBenchY = Math.max(-0.5, Math.min(1.5, y * 0.35));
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
