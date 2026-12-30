import { getCanyonCenterZ, getCanyonHalfWidth, getGroundY, smoothstep } from '../engine/spatialLock';

/**
 * Pass 5 Pure Analytical Helpers for:
 * - High Alpine Snow-Capped Mountain Peaks (Elevation >= 115m + Slope-Angle Rock Breakup)
 * - Raised South Canyon River (-30.0m) Boulder Wake Registry & 16m Waterwheel Submersion Metrics
 *
 * Kept pure (zero DOM/WebGL) so every invariant is verified via node:test unit tests.
 */

export const ALPINE_SNOWLINE_Y = 115.0;
export const DEFAULT_RIVER_FLOW_SPEED = 1.6;
export const MIN_RIVER_FLOW_SPEED = 0.3;
export const MAX_RIVER_FLOW_SPEED = 2.5;

export interface RiverBoulderSpec {
  x: number;
  z: number;
  radius: number;
  heightAboveWater: number;
  rotY: number;
}

/**
 * Evaluates world-space alpine snow coverage [0..1] from altitude, surface normal Y,
 * and fractal noise [0..1]. Mirrors the terrain GLSL shader formula verbatim:
 * - Starts around ~115m elevation (high alpine crowns, keeping mid-slopes lush emerald).
 * - Steep sheer cliffs (low normalY) remain exposed dark stratified slate rock streaking through snow.
 * - Gentle upper ridges & peaks accumulate crisp wind-blown alpine snow.
 */
export function computeAlpineSnowBlend(
  worldY: number,
  normalY: number,
  fractalNoise01: number,
): number {
  const snowlineJitter = (fractalNoise01 - 0.5) * 34.0;
  const altMask = smoothstep(
    ALPINE_SNOWLINE_Y - 12.0 + snowlineJitter,
    ALPINE_SNOWLINE_Y + 46.0 + snowlineJitter * 0.6,
    worldY,
  );
  // Steep sheer cliffs (normalY < 0.54) stay exposed dark slate rock;
  // higher altitudes tolerate slightly steeper wind-packed snow shelves.
  const slopeStart = 0.54 + (fractalNoise01 - 0.5) * 0.12 - altMask * 0.06;
  const slopeEnd = slopeStart + 0.24;
  const slopeMask = smoothstep(slopeStart, slopeEnd, normalY);
  return altMask * slopeMask;
}

/**
 * Curated 16 emerging river boulders placed along the visible South Canyon channel
 * (x = -125m..+245m), strictly clearing the 16m waterwheel (10.5, 194.5) and masonry piers.
 * Shared between instanced boulder meshes and the riverWater GLSL whitewater wake shader.
 */
export const RIVER_BOULDER_WAKES: ReadonlyArray<RiverBoulderSpec> = (() => {
  const specs: Array<{ x: number; zOffsetRatio: number; radius: number; rise: number; rotY: number }> = [
    { x: -118, zOffsetRatio: -0.22, radius: 3.1, rise: 1.5, rotY: 0.4 },
    { x: -94, zOffsetRatio: 0.18, radius: 3.6, rise: 1.9, rotY: 1.2 },
    { x: -72, zOffsetRatio: -0.14, radius: 2.8, rise: 1.3, rotY: 2.1 },
    { x: -51, zOffsetRatio: 0.26, radius: 3.4, rise: 1.8, rotY: 0.8 },
    { x: -34, zOffsetRatio: -0.06, radius: 2.9, rise: 1.4, rotY: 1.7 },
    { x: -16, zOffsetRatio: 0.24, radius: 3.8, rise: 2.1, rotY: 2.6 },
    { x: -8, zOffsetRatio: -0.26, radius: 2.6, rise: 1.2, rotY: 0.3 },
    // Skip immediate wheel plunge zone (x = 10.5, z = 194.5) — place dramatic downstream rapids boulders!
    { x: 26, zOffsetRatio: 0.22, radius: 3.5, rise: 1.85, rotY: 1.9 },
    { x: 42, zOffsetRatio: -0.18, radius: 3.2, rise: 1.65, rotY: 0.6 },
    { x: 64, zOffsetRatio: 0.10, radius: 3.9, rise: 2.2, rotY: 2.9 },
    { x: 88, zOffsetRatio: -0.25, radius: 2.9, rise: 1.35, rotY: 1.1 },
    { x: 112, zOffsetRatio: 0.20, radius: 3.7, rise: 2.0, rotY: 2.2 },
    { x: 142, zOffsetRatio: -0.10, radius: 3.3, rise: 1.6, rotY: 0.9 },
    { x: 174, zOffsetRatio: 0.24, radius: 3.6, rise: 1.9, rotY: 1.5 },
    { x: 206, zOffsetRatio: -0.20, radius: 3.1, rise: 1.5, rotY: 2.7 },
    { x: 238, zOffsetRatio: 0.12, radius: 3.4, rise: 1.7, rotY: 0.2 },
  ];

  return specs.map((s) => {
    const cz = getCanyonCenterZ(s.x);
    const hw = getCanyonHalfWidth(s.x);
    const z = cz + s.zOffsetRatio * hw * 0.72;
    return {
      x: s.x,
      z,
      radius: s.radius,
      heightAboveWater: s.rise,
      rotY: s.rotY,
    };
  });
})();

export interface WaterwheelSubmersionMetrics {
  radius: number;
  diameter: number;
  centerY: number;
  paddleBottomY: number;
  submersionDepthM: number;
}

/**
 * Computes exact vertical seating for the monumental 16.0m wooden waterwheel
 * so its lower oak paddles plunge deeply (-2.8m) into the rushing river current.
 */
export function getWaterwheelMetrics(riverWaterY: number): WaterwheelSubmersionMetrics {
  const radius = 8.0;
  const submersionDepthM = 2.8;
  const centerY = riverWaterY + radius - submersionDepthM; // riverWaterY + 5.2
  return {
    radius,
    diameter: radius * 2,
    centerY,
    paddleBottomY: centerY - radius,
    submersionDepthM,
  };
}

/**
 * Samples riverbed clearance beneath `riverWaterY` across the central South Canyon channel.
 */
export function sampleCanyonRiverbedRange(
  startX = -260,
  endX = 540,
  stepX = 20,
): { minBedY: number; maxBedY: number } {
  let minBedY = Infinity;
  let maxBedY = -Infinity;
  for (let x = startX; x <= endX; x += stepX) {
    const cz = getCanyonCenterZ(x);
    for (const offset of [-10, 0, 10]) {
      const y = getGroundY(x, cz + offset);
      if (y < minBedY) minBedY = y;
      if (y > maxBedY) maxBedY = y;
    }
  }
  return { minBedY, maxBedY };
}
