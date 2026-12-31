import {
  RIVER_WATER_Y,
  getCanyonCenterZ,
  getCanyonHalfWidth,
  getGroundY,
} from '../engine/spatialLock';

/**
 * Pure Pass 5 / South Canyon Fix Pass mathematical helpers for:
 * - High-alpine snowline calculation (~115m elevation with slope-angle rock breakup)
 * - Raised y = -30.0m South Canyon river depth & organic mid-stream shoals + bank boulder clusters
 * - 16m wooden waterwheel orientation (axle perpendicular to riverbank = world Z, rim parallel to +X current)
 *   and undershot spin physics matching river flow direction
 */

export const ALPINE_SNOWLINE_Y = 115.0;
export const DEFAULT_RIVER_FLOW_SPEED = 1.6;
export const MIN_RIVER_FLOW_SPEED = 0.25;
export const MAX_RIVER_FLOW_SPEED = 3.2;

/** River flows strictly West -> East (+X) along the South Canyon gorge */
export const RIVER_FLOW_DIR_X = 1;
/** Waterwheel axle runs along world Z (perpendicular to the X-running riverbank) */
export const WATERWHEEL_AXLE_AXIS = 'z' as const;

export interface RiverBoulderSpec {
  x: number;
  z: number;
  radius: number;
  heightAboveWater: number;
  yaw: number;
  tiltX: number;
  tiltZ: number;
  scaleX: number;
  scaleZ: number;
}

export interface WaterwheelMetrics {
  radius: number;
  diameter: number;
  centerY: number;
  paddleBottomY: number;
  submersionDepthM: number;
  axleAxis: 'z';
  undershotSpinSign: 1 | -1;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Computes alpine snow cover [0..1] for a terrain vertex/fragment.
 */
export function computeAlpineSnowBlend(
  worldY: number,
  normalY: number,
  fractalNoise01: number,
  snowlineY = ALPINE_SNOWLINE_Y,
): number {
  const jitter = (fractalNoise01 - 0.5) * 34.0;
  const altBlend = smoothstep(snowlineY - 12.0 + jitter, snowlineY + 42.0 + jitter * 0.55, worldY);
  const slopeThreshold = 0.56 + (fractalNoise01 - 0.5) * 0.14 - altBlend * 0.06;
  const slopeBlend = smoothstep(slopeThreshold, slopeThreshold + 0.2, normalY);
  return clamp01(altBlend * slopeBlend);
}

/**
 * Computes the exact physical mounting & undershot spin metrics of the 16m South Canyon wooden waterwheel.
 * - Axle runs along world Z (perpendicular to riverbank); rims/paddles run parallel to +X river current.
 * - Positive rotation around +Z moves the submerged bottom paddle (0, -R, 0) in +X (WITH the current).
 */
export function getWaterwheelMetrics(waterY = RIVER_WATER_Y): WaterwheelMetrics {
  const radius = 8.0; // 16.0m monumental diameter
  const centerY = waterY + 5.2; // -24.8m -> bottom plunges 2.8m into y = -30.0m current!
  const paddleBottomY = centerY - radius;
  return {
    radius,
    diameter: radius * 2,
    centerY,
    paddleBottomY,
    submersionDepthM: waterY - paddleBottomY,
    axleAxis: WATERWHEEL_AXLE_AXIS,
    undershotSpinSign: RIVER_FLOW_DIR_X,
  };
}

/**
 * Returns horizontal (+X downstream) tangential velocity of the submerged bottom paddle
 * for a wheel with axle along +Z rotating at angularVelZ rad/s.
 * At bottom (0, -R, 0): v = omega x r = (0, 0, wZ) x (0, -R, 0) = (+R * wZ, 0, 0).
 */
export function computeWaterwheelBottomVelocityX(
  wheelRadiusM: number,
  angularVelZ: number,
): number {
  return wheelRadiusM * angularVelZ;
}

/**
 * 16 primary wake-generating boulders arranged as organic multi-rock mid-stream shoals
 * and mossy bank outcrops (replaces old evenly spaced zig-zag rocks).
 * All stay strictly >= 14m clear of the 16m waterwheel at (10.5, 194.5) so the race stays open.
 * Exported into riverWater's uBoulderWakes[16] uniform for V-shaped downstream whitewater wakes!
 */
const PRIMARY_SHOAL_TEMPLATES: ReadonlyArray<{
  x: number;
  zOffsetRatio: number;
  radius: number;
  heightAboveWater: number;
  yaw: number;
  tiltX: number;
  tiltZ: number;
  scaleX: number;
  scaleZ: number;
}> = [
  // Upstream West Bank rocky talus headland cluster (-112..-96)
  { x: -112, zOffsetRatio: -0.58, radius: 4.1, heightAboveWater: 3.1, yaw: 0.42, tiltX: 0.08, tiltZ: -0.05, scaleX: 1.32, scaleZ: 0.94 },
  { x: -102, zOffsetRatio: -0.44, radius: 2.9, heightAboveWater: 2.0, yaw: 1.85, tiltX: -0.06, tiltZ: 0.09, scaleX: 1.18, scaleZ: 1.04 },
  // Mid-stream jagged shoal #1 (-64..-52)
  { x: -63, zOffsetRatio: 0.16, radius: 3.8, heightAboveWater: 2.7, yaw: 2.18, tiltX: 0.11, tiltZ: -0.08, scaleX: 1.42, scaleZ: 0.88 },
  { x: -55, zOffsetRatio: 0.28, radius: 2.5, heightAboveWater: 1.65, yaw: 0.94, tiltX: -0.09, tiltZ: 0.06, scaleX: 1.24, scaleZ: 0.92 },
  // South bank cliff-fall talus cluster upstream of wheel (-36..-24)
  { x: -35, zOffsetRatio: 0.56, radius: 4.4, heightAboveWater: 3.4, yaw: 2.72, tiltX: 0.06, tiltZ: 0.10, scaleX: 1.36, scaleZ: 0.96 },
  { x: -24, zOffsetRatio: 0.42, radius: 2.8, heightAboveWater: 1.85, yaw: 0.65, tiltX: -0.05, tiltZ: -0.08, scaleX: 1.16, scaleZ: 1.06 },
  // North bank boulder jut just upstream-west of sluice (-20)
  { x: -21, zOffsetRatio: -0.52, radius: 3.2, heightAboveWater: 2.25, yaw: 1.32, tiltX: 0.09, tiltZ: 0.04, scaleX: 1.28, scaleZ: 0.86 },
  // South bank opposite waterwheel (strictly > 22m south of wheel!)
  { x: 16, zOffsetRatio: 0.60, radius: 4.2, heightAboveWater: 3.2, yaw: 2.44, tiltX: -0.07, tiltZ: 0.08, scaleX: 1.34, scaleZ: 0.92 },
  // Mid-stream jagged shoal #2 downstream of waterwheel race (44..56)
  { x: 44, zOffsetRatio: -0.14, radius: 3.6, heightAboveWater: 2.55, yaw: 0.36, tiltX: 0.07, tiltZ: -0.09, scaleX: 1.38, scaleZ: 0.84 },
  { x: 53, zOffsetRatio: -0.25, radius: 2.4, heightAboveWater: 1.55, yaw: 1.92, tiltX: -0.08, tiltZ: 0.05, scaleX: 1.22, scaleZ: 0.96 },
  // South bank mossy talus cluster (76..88)
  { x: 76, zOffsetRatio: 0.48, radius: 3.9, heightAboveWater: 2.85, yaw: 2.95, tiltX: 0.05, tiltZ: -0.06, scaleX: 1.30, scaleZ: 0.90 },
  { x: 87, zOffsetRatio: 0.36, radius: 2.6, heightAboveWater: 1.75, yaw: 1.12, tiltX: -0.06, tiltZ: 0.07, scaleX: 1.18, scaleZ: 1.02 },
  // Mid-stream jagged shoal #3 entering canyon bend (122..136)
  { x: 122, zOffsetRatio: -0.06, radius: 4.3, heightAboveWater: 3.1, yaw: 0.78, tiltX: 0.10, tiltZ: 0.05, scaleX: 1.44, scaleZ: 0.86 },
  { x: 134, zOffsetRatio: 0.12, radius: 2.8, heightAboveWater: 1.9, yaw: 2.34, tiltX: -0.07, tiltZ: -0.08, scaleX: 1.26, scaleZ: 0.94 },
  // Far downstream bend rocky reef & north bank talus (174..206)
  { x: 174, zOffsetRatio: -0.42, radius: 4.5, heightAboveWater: 3.5, yaw: 1.54, tiltX: 0.08, tiltZ: -0.04, scaleX: 1.38, scaleZ: 0.92 },
  { x: 204, zOffsetRatio: 0.24, radius: 3.9, heightAboveWater: 2.8, yaw: 2.88, tiltX: -0.06, tiltZ: 0.09, scaleX: 1.32, scaleZ: 0.88 },
];

export const RIVER_BOULDER_WAKES: ReadonlyArray<RiverBoulderSpec> =
  PRIMARY_SHOAL_TEMPLATES.map((t) => {
    const cz = getCanyonCenterZ(t.x);
    const hw = Math.max(22, getCanyonHalfWidth(t.x) - 10);
    return {
      x: t.x,
      z: cz + t.zOffsetRatio * hw,
      radius: t.radius,
      heightAboveWater: t.heightAboveWater,
      yaw: t.yaw,
      tiltX: t.tiltX,
      tiltZ: t.tiltZ,
      scaleX: t.scaleX,
      scaleZ: t.scaleZ,
    };
  });

/**
 * Companion mossy bank talus & shoal cluster rocks (rendered in the same InstancedMesh as RIVER_BOULDER_WAKES
 * so the canyon banks and mid-stream reefs feel genuinely geological with 0 extra draw calls).
 */
export const RIVER_BANK_CLUSTER_BOULDERS: ReadonlyArray<RiverBoulderSpec> = (() => {
  const out: RiverBoulderSpec[] = [];
  // 1. Add 2-3 companion rocks clustered organically around each primary shoal/bank outcrop
  for (let i = 0; i < RIVER_BOULDER_WAKES.length; i++) {
    const p = RIVER_BOULDER_WAKES[i];
    const count = i % 2 === 0 ? 3 : 2;
    for (let k = 0; k < count; k++) {
      const ang = p.yaw + (k + 1) * 2.15 + i * 0.37;
      const dist = p.radius * (0.92 + k * 0.48);
      const bx = p.x + Math.cos(ang) * dist;
      const bz = p.z + Math.sin(ang) * dist * 0.82;
      // Strictly keep waterwheel race clear
      if (Math.hypot(bx - 10.5, bz - 194.5) < 13.0) continue;
      const r = Math.max(1.3, p.radius * (0.52 + ((i + k) % 3) * 0.14));
      out.push({
        x: bx,
        z: bz,
        radius: r,
        heightAboveWater: Math.max(0.85, p.heightAboveWater * (0.48 + (k % 2) * 0.24)),
        yaw: ang * 1.4,
        tiltX: ((k % 2 === 0 ? 1 : -1) * 0.12),
        tiltZ: (((i + k) % 2 === 0 ? -1 : 1) * 0.10),
        scaleX: 1.15 + (k % 3) * 0.14,
        scaleZ: 0.86 + ((i + k) % 2) * 0.16,
      });
    }
  }
  // 2. Heavy mossy bank boulders lining both North & South wetline cliffs from x = -140..280
  const bankXList = [-138, -118, -86, -70, -44, -14, 34, 62, 98, 148, 190, 232, 268];
  for (let i = 0; i < bankXList.length; i++) {
    const bx = bankXList[i];
    const cz = getCanyonCenterZ(bx);
    const hw = Math.max(24, getCanyonHalfWidth(bx) - 7);
    for (const side of [-1, 1] as const) {
      const bz = cz + side * hw * (0.76 + ((i * 7) % 5) * 0.04);
      if (Math.hypot(bx - 10.5, bz - 194.5) < 15.0) continue;
      out.push({
        x: bx + side * 4.5,
        z: bz,
        radius: 3.1 + ((i + (side > 0 ? 2 : 0)) % 4) * 0.75,
        heightAboveWater: 2.0 + ((i * 3) % 4) * 0.65,
        yaw: i * 1.17 + side * 0.8,
        tiltX: side * 0.14,
        tiltZ: ((i % 2 === 0 ? 1 : -1) * 0.09),
        scaleX: 1.35,
        scaleZ: 0.92,
      });
    }
  }
  return out;
})();

/**
 * Samples the carved canyon riverbed along the visible corridor (-160m..+220m)
 * to guarantee the riverbed stays deeply submerged beneath y = -30.0m water surface.
 */
export function sampleCanyonRiverbedRange(): { minBedY: number; maxBedY: number } {
  let minBedY = Infinity;
  let maxBedY = -Infinity;
  for (let x = -160; x <= 220; x += 10) {
    const cz = getCanyonCenterZ(x);
    for (const dz of [-10, 0, 10]) {
      const gy = getGroundY(x, cz + dz);
      if (gy < minBedY) minBedY = gy;
      if (gy > maxBedY) maxBedY = gy;
    }
  }
  return { minBedY, maxBedY };
}
