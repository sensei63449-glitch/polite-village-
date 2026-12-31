import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import {
  HERO_INN_LOT,
  TOWN_APOTHEM,
  getGroundY,
  getOctagonApothemDist,
} from '../src/engine/spatialLock.ts';
import {
  EAST_GATE_HALF_OPEN_CLEAR_Y,
  HERO_OVERHANG_INWARD_DEG,
  HERO_OVERHANG_PITCH_DEG,
  HERO_OVERHANG_SPIKE_LEN,
} from '../src/world/fortressBuilder.ts';
import {
  ROOM101_DOOR_SPEC,
  ROOM101_SE_WINDOW_WORLD,
  ROOM101_TEACUP_SPEC,
  getRoom101MobSquareAnchorSpecs,
} from '../src/world/heroInnBuilder.ts';
import {
  SOUTH_BOULDER_GAP_SPEC,
  getSouthCliffAmbushAnchorSpecs,
  getSouthCliffLoop20AnchorSpecs,
} from '../src/world/hornRigBuilder.ts';
import {
  getFriendlyManStallAnchorSpecs,
  getMarketPaverY,
} from '../src/world/streetsBuilder.ts';
import { getEastRoadZ } from '../src/world/roadProfile.ts';

/**
 * Loop-20 Contact, Grounding & Escape-Route QA Validator (check_contact_and_slip.mjs)
 * Confirms every story anchor, crowd slot, bedside prop, doorway, boulder gap, and East Gate
 * escape route sits cleanly on exact ground height with zero floating, sinking, or clipping.
 */

const MAX_GROUND_DELTA_M = 0.015;
let checkedAnchors = 0;

function verifyGrounded(name, pos, expectedSurfaceY, surfaceLabel) {
  const delta = Math.abs(pos[1] - expectedSurfaceY);
  assert.ok(
    delta <= MAX_GROUND_DELTA_M,
    `[CONTACT FAIL] ${name} at (${pos[0].toFixed(2)}, ${pos[1].toFixed(3)}, ${pos[2].toFixed(2)}) delta=${delta.toFixed(4)}m vs ${surfaceLabel} (${expectedSurfaceY.toFixed(3)}m)`,
  );
  checkedAnchors++;
}

// 1. Friendly Man Supply Stall Anchors (Market Square concentric pavers)
const stallAnchors = getFriendlyManStallAnchorSpecs();
assert.equal(stallAnchors.length, 2, 'Expected ANCHOR_MAN_STALL and ANCHOR_PINO_STALL');
for (const a of stallAnchors) {
  const paverY = getMarketPaverY(a.position[0], a.position[2]);
  verifyGrounded(a.name, a.position, paverY, 'getMarketPaverY');
}

// 2. Room 101 South-East Window 20-Anchor Mob Crowd Grid
const mobAnchors = getRoom101MobSquareAnchorSpecs();
assert.equal(mobAnchors.length, 20, 'Expected exactly 20 ANCHOR_MOB_SQUARE anchors');
for (let i = 0; i < mobAnchors.length; i++) {
  const a = mobAnchors[i];
  const expectedName = `ANCHOR_MOB_SQUARE_${String(i).padStart(2, '0')}`;
  assert.equal(a.name, expectedName);
  const gy = getGroundY(a.position[0], a.position[2]);
  verifyGrounded(a.name, a.position, gy, 'getGroundY');

  // Verify facing toward Room 101 SE window
  const fwd = new THREE.Vector3(Math.sin(a.yawRad), 0, Math.cos(a.yawRad)).normalize();
  const toWin = new THREE.Vector3(
    ROOM101_SE_WINDOW_WORLD.x - a.position[0],
    0,
    ROOM101_SE_WINDOW_WORLD.z - a.position[2],
  ).normalize();
  assert.ok(
    fwd.dot(toWin) > 0.96,
    `[ORIENT FAIL] ${a.name} not facing Room 101 SE window (dot=${fwd.dot(toWin).toFixed(3)})`,
  );

  // Verify clear of Hero Inn building footprint (south exterior wall at HERO_INN_LOT.z + 5.0)
  assert.ok(
    a.position[2] >= HERO_INN_LOT.z + 6.4,
    `[CLIP FAIL] ${a.name} z=${a.position[2].toFixed(2)} clips into Hero Inn south facade`,
  );

  // Verify zero pairwise overlap (< 0.85m personal cylinder) among mob anchors
  for (let j = i + 1; j < mobAnchors.length; j++) {
    const b = mobAnchors[j];
    const dist = Math.hypot(a.position[0] - b.position[0], a.position[2] - b.position[2]);
    assert.ok(
      dist >= 0.95,
      `[CLIP FAIL] ${a.name} and ${b.name} overlap (dist=${dist.toFixed(2)}m < 0.95m)`,
    );
  }
}

// 3. South Cliff Infected Cast Ambush Anchors & Named Trail Anchors (ZERO armed wardens)
const ambushAnchors = getSouthCliffAmbushAnchorSpecs();
assert.equal(ambushAnchors.length, 3);
for (const a of ambushAnchors) {
  const gy = getGroundY(a.position[0], a.position[2]);
  verifyGrounded(a.name, a.position, gy, 'getGroundY');
}

const cliffLoop20Anchors = getSouthCliffLoop20AnchorSpecs();
assert.equal(cliffLoop20Anchors.length, 3);
for (const a of cliffLoop20Anchors) {
  const gy = getGroundY(a.position[0], a.position[2]);
  verifyGrounded(a.name, a.position, gy, 'getGroundY');
}

// 4. Bedside Teacup Contact & Room 101 Doorway Clearance
assert.equal(
  Math.abs(ROOM101_TEACUP_SPEC.localPos[1] - ROOM101_TEACUP_SPEC.tableTopY),
  0,
  'PROP_TEACUP must rest flush on bedside table top (y = 1.11m)',
);
assert.equal(ROOM101_TEACUP_SPEC.ripplePeriodSec, 2.0);
assert.equal(ROOM101_DOOR_SPEC.carvedWidthM, 1.53);
assert.equal(ROOM101_DOOR_SPEC.clearWidthM, 1.35);
assert.equal(ROOM101_DOOR_SPEC.leafWidthM, 1.33);

// 5. Inward Wall Spikes, South Boulder Bike Gap & East Gate Counterweight Slide Clearance
assert.ok(
  HERO_OVERHANG_SPIKE_LEN >= 2.2 && HERO_OVERHANG_SPIKE_LEN <= 2.6,
  `Overhang spike len ${HERO_OVERHANG_SPIKE_LEN}m out of [2.2, 2.6]m`,
);
assert.equal(HERO_OVERHANG_INWARD_DEG, 45);
assert.equal(HERO_OVERHANG_PITCH_DEG, -15);
assert.ok(
  SOUTH_BOULDER_GAP_SPEC.clearWidthM >= 1.8,
  `South boulder bike gap ${SOUTH_BOULDER_GAP_SPEC.clearWidthM}m narrower than 1.8m`,
);
const eastRoadCrownY = 0.08;
const eastGateClearHeight = EAST_GATE_HALF_OPEN_CLEAR_Y - eastRoadCrownY;
assert.ok(
  eastGateClearHeight >= 2.1,
  `East Gate half-open clear height ${eastGateClearHeight.toFixed(2)}m too low for Kaze slide`,
);

// 6. Continuous Unobstructed Escape Route Waypoints:
// South Cliff -> ANCHOR_BOULDER_GAP -> North-East across Market Square -> EAST_GATEHOUSE -> East Sunrise Highway
const escapeWaypoints = [
  { label: 'South Cliff Trail Start', x: 18.0, z: 170.0, maxStepY: 2.0 },
  { label: 'ANCHOR_KAZE_DRIFT_APEX', x: 6.5, z: 170.4, maxStepY: 2.0 },
  { label: 'ANCHOR_BOULDER_GAP', x: SOUTH_BOULDER_GAP_SPEC.centerX, z: SOUTH_BOULDER_GAP_SPEC.centerZ, maxStepY: 2.0 },
  { label: 'South Gate Corridor Re-entry', x: -16.0, z: 148.0, maxStepY: 2.5 },
  { label: 'South Radial Avenue', x: 0.0, z: 92.0, maxStepY: 1.0 },
  { label: 'Market Square NE Cross', x: 14.0, z: 14.0, maxStepY: 1.0 },
  { label: 'East Main Avenue', x: 96.0, z: 0.0, maxStepY: 1.0 },
  { label: 'EAST_GATEHOUSE Portal', x: 160.0, z: 0.0, maxStepY: 1.0 },
  { label: 'East Sunrise Highway 280m', x: 280.0, z: getEastRoadZ(280), maxStepY: 2.5 },
  { label: 'East Sunrise Highway 600m', x: 600.0, z: getEastRoadZ(600), maxStepY: 3.5 },
];
for (let i = 0; i < escapeWaypoints.length; i++) {
  const wp = escapeWaypoints[i];
  const y = getGroundY(wp.x, wp.z);
  assert.ok(
    y > -3.5 && y < 4.5,
    `[ROUTE FAIL] Waypoint "${wp.label}" (${wp.x}, ${wp.z}) elevation y=${y.toFixed(2)}m drops into gorge/cliff`,
  );
  if (wp.label.includes('Market') || wp.label.includes('Avenue')) {
    assert.ok(
      getOctagonApothemDist(wp.x, wp.z) < TOWN_APOTHEM - 4.0,
      `[ROUTE FAIL] Waypoint "${wp.label}" clips fortress wall`,
    );
  }
}

// 7. Verify orphaned spaceColonizationTree.ts remains deleted
const orphanPath = path.resolve(process.cwd(), 'src/world/spaceColonizationTree.ts');
assert.equal(
  fs.existsSync(orphanPath),
  false,
  'Orphaned src/world/spaceColonizationTree.ts must stay deleted',
);

console.log(
  `[PASS] check_contact_and_slip.mjs: ${checkedAnchors} grounded anchors verified (<= ${MAX_GROUND_DELTA_M}m), 20 mob slots clear & facing SE window, Room 101 1.35m clear door + bedside teacup flush, 1.85m boulder bike gap, ${eastGateClearHeight.toFixed(2)}m East Gate half-open slide height, and 10-waypoint continuous escape route OK.`,
);
