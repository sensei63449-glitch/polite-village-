import assert from 'node:assert/strict';
import test from 'node:test';
import { RIVER_WATER_Y } from '../engine/spatialLock';
import {
  ALPINE_SNOWLINE_Y,
  DEFAULT_RIVER_FLOW_SPEED,
  RIVER_BOULDER_WAKES,
  computeAlpineSnowBlend,
  getWaterwheelMetrics,
  sampleCanyonRiverbedRange,
} from './pass5AlpineRiver';

test('Pass 5 alpine snowline keeps lowland valleys snow-free and crowns gentle 115m+ ridges', () => {
  assert.equal(ALPINE_SNOWLINE_Y, 115.0);
  // Valley & lower highland slopes remain 100% snow-free lush emerald
  assert.equal(computeAlpineSnowBlend(45.0, 0.92, 0.5), 0);
  assert.equal(computeAlpineSnowBlend(82.0, 0.95, 0.0), 0);

  // Upper gentle alpine ridge receives rich snow cap
  const highRidgeSnow = computeAlpineSnowBlend(155.0, 0.88, 0.5);
  assert.ok(highRidgeSnow > 0.85, `Expected high ridge snow > 0.85, got ${highRidgeSnow}`);

  // Steep sheer cliff faces at high elevation expose dark jagged slate rock
  const sheerCliffSnow = computeAlpineSnowBlend(155.0, 0.3, 0.5);
  assert.ok(sheerCliffSnow < 0.05, `Expected sheer cliff snow < 0.05, got ${sheerCliffSnow}`);

  // Fractal breakup varies snowline organically (no flat horizontal stripe around 118m)
  const lowNoiseSnow = computeAlpineSnowBlend(118.0, 0.82, 0.15);
  const highNoiseSnow = computeAlpineSnowBlend(118.0, 0.82, 0.85);
  assert.ok(
    lowNoiseSnow - highNoiseSnow > 0.25,
    `Expected organic fractal snowline breakup, got ${lowNoiseSnow} vs ${highNoiseSnow}`,
  );
});

test('Pass 5 South Canyon riverbed sits safely below y=-30.0m water surface with zero dirt poke-through', () => {
  assert.equal(RIVER_WATER_Y, -30.0);
  const range = sampleCanyonRiverbedRange();
  assert.ok(
    range.maxBedY <= -38.5,
    `Expected carved riverbed <= -38.5m across entire channel, got ${range.maxBedY.toFixed(2)}m`,
  );
  assert.ok(
    range.minBedY >= -48.0,
    `Expected carved riverbed >= -48.0m, got ${range.minBedY.toFixed(2)}m`,
  );
});

test('Pass 5 16m wooden waterwheel plunges deeply into y=-30.0m current and boulders clear the wheel', () => {
  assert.equal(DEFAULT_RIVER_FLOW_SPEED, 1.6);
  const m = getWaterwheelMetrics(RIVER_WATER_Y);
  assert.equal(m.radius, 8.0);
  assert.equal(m.diameter, 16.0);
  assert.ok(Math.abs(m.centerY - -24.8) < 1e-6);
  assert.ok(Math.abs(m.paddleBottomY - -32.8) < 1e-6);
  assert.ok(m.submersionDepthM >= 2.5, `Expected >= 2.5m paddle submersion, got ${m.submersionDepthM}`);

  assert.equal(RIVER_BOULDER_WAKES.length, 16);
  for (const b of RIVER_BOULDER_WAKES) {
    const distToWheel = Math.hypot(b.x - 10.5, b.z - 194.5);
    assert.ok(
      distToWheel >= 13.5,
      `River boulder at (${b.x}, ${b.z}) is too close to 16m waterwheel (${distToWheel.toFixed(1)}m)`,
    );
    assert.ok(
      b.heightAboveWater >= 1.1 && b.heightAboveWater <= 4.5,
      `River boulder heightAboveWater ${b.heightAboveWater}m outside [1.1, 4.5]m`,
    );
  }
});
