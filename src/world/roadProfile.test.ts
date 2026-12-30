import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CITY_STREET_STYLES,
  OUTER_ROAD_STYLES,
  getEastRoadZ,
  sampleCityStreetProfile,
  sampleOuterRoadProfile,
  sampleOuterRoadWidthScale,
} from './roadProfile';

test('East Exit Road locks flush to z=0 at East Gate and meanders organically within safe verge clearance', () => {
  assert.equal(getEastRoadZ(155), 0);
  assert.equal(getEastRoadZ(166), 0);

  let maxAbsZ = 0;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let x = 180; x <= 900; x += 12) {
    const z = getEastRoadZ(x);
    maxAbsZ = Math.max(maxAbsZ, Math.abs(z));
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  assert.ok(maxAbsZ > 0.75, `expected noticeable organic East road meander, got maxAbsZ=${maxAbsZ}`);
  assert.ok(maxAbsZ <= 1.35, `expected East road to stay clear of grass verges, got maxAbsZ=${maxAbsZ}`);
  assert.ok(minZ < -0.5 && maxZ > 0.5, 'expected East road to swing both north and south');
});

test('Outside muddy road has real-life random puddles (some dry stretches, some wet pools), asymmetric sides & up/down soil relief', () => {
  let drySamples = 0;
  let wetSamples = 0;
  let minDeltaY = Infinity;
  let maxDeltaY = -Infinity;
  let asymmetricCount = 0;
  let totalRows = 0;

  for (let x = -520; x <= -180; x += 4.5) {
    totalRows++;
    const left = sampleOuterRoadProfile(x, -1.3, 0.30, 0.10, OUTER_ROAD_STYLES.west_forest);
    const right = sampleOuterRoadProfile(x, 1.3, 0.70, 0.10, OUTER_ROAD_STYLES.west_forest);
    if (Math.abs(left.mudHeightNorm - right.mudHeightNorm) > 0.04) {
      asymmetricCount++;
    }

    for (const u of [0.22, 0.35, 0.50, 0.65, 0.78]) {
      const p = sampleOuterRoadProfile(x, (u - 0.5) * 6.0, u, 0.10, OUTER_ROAD_STYLES.west_forest);
      minDeltaY = Math.min(minDeltaY, p.deltaY);
      maxDeltaY = Math.max(maxDeltaY, p.deltaY);
      if (p.waterTable > p.mudHeightNorm) {
        wetSamples++;
      } else {
        drySamples++;
      }
    }
  }

  assert.ok(drySamples > 120, `expected plenty of completely dry rough mud stretches, got ${drySamples}`);
  assert.ok(wetSamples > 35, `expected scattered standing water puddles, got ${wetSamples}`);
  assert.ok(drySamples > wetSamples, 'dry/damp rough mud should outnumber standing water (no flooded canal)');
  assert.ok(asymmetricCount / totalRows > 0.65, 'left and right road sides must be asymmetric (no parallel stripes)');
  assert.ok(maxDeltaY - minDeltaY > 0.12, `expected noticeable 3D up-and-down soil relief, got span=${(maxDeltaY - minDeltaY).toFixed(3)}m`);

  const wScale = sampleOuterRoadWidthScale(-260, 4.2, OUTER_ROAD_STYLES.west_forest);
  assert.ok(wScale.leftScale >= 0.72 && wScale.leftScale <= 1.36);
  assert.ok(wScale.rightScale >= 0.72 && wScale.rightScale <= 1.36);
});

test('City street archetypes preserve Rule #20 minimum elevation (>= 0.022m) and differentiate mud/puddle profiles', () => {
  let minObservedY = Infinity;
  let avgMainMud = 0;
  let avgAlleyMud = 0;
  let samples = 0;

  for (let i = 0; i < 40; i++) {
    const wx = -120 + i * 6;
    const wz = (i % 5 - 2) * 14;
    for (const u of [0, 0.15, 0.31, 0.5, 0.69, 0.85, 1.0]) {
      for (const style of Object.values(CITY_STREET_STYLES)) {
        const res = sampleCityStreetProfile(wx, wz, u, 0.025, 0.12, style);
        minObservedY = Math.min(minObservedY, res.wy);
      }
      const mainRes = sampleCityStreetProfile(wx, wz, u, 0.025, 0.12, CITY_STREET_STYLES.main_ave);
      const alleyRes = sampleCityStreetProfile(wx, wz, u, 0.025, 0.12, CITY_STREET_STYLES.diagonal_alley);
      avgMainMud += mainRes.mudPocket;
      avgAlleyMud += alleyRes.mudPocket;
      samples++;
    }
  }

  assert.ok(minObservedY >= 0.022, `Rule #20 violation: city road dropped to ${minObservedY}m`);
  assert.ok(avgAlleyMud / samples > avgMainMud / samples, 'Diagonal back-alleys should be muddier than Main Ave');
});
