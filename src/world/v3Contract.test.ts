import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  MERGE_CONTRACT_VERSION,
  V3_CAMERA_MARKERS,
  WATERWHEEL_CLEAR_SHOT_PHASE_RAD,
  buildPoliteVillageWorld,
  mountPoliteVillage,
} from '../worldModule';
import {
  WAYPOINTS_ESCAPE_ROUTE,
  createStaticColliderSet,
  getAnalyticalWalkableY,
  pushOutEastGateSlam,
  resolveCapsuleCollision,
  resolveCollision,
  sampleEscapeRoute,
} from '../engine/v3Spatial';
import {
  ROOM101_SE_SHUTTER_OPENING,
  getRoom101AnchorSpecs,
  getRoom101MobSquareAnchorSpecs,
} from './heroInnBuilder';
import {
  REQUIRED_MANIFEST_NODE_NAMES,
  REQUIRED_V3_ANCHORS,
  REQUIRED_V3_PROPS,
  buildAnchorsManifest,
} from '../engine/exporter';

test('v3 Contract 1: src/worldModule.ts imports cleanly in bare Node with ZERO DOM/React/renderer side effects', () => {
  assert.equal(MERGE_CONTRACT_VERSION, 'ep01-v1');
  assert.equal(typeof buildPoliteVillageWorld, 'function');
  assert.equal(typeof mountPoliteVillage, 'function');
  assert.equal(V3_CAMERA_MARKERS.length, 10);
  assert.ok(Number.isFinite(WATERWHEEL_CLEAR_SHOT_PHASE_RAD));
});

test('v3 Contract 2: Room 101 Floor-1 ground never snaps to roof & Kaze (2.10x0.78m) clears 1.35m doorway cleanly', () => {
  const set = createStaticColliderSet();
  const r101Specs = getRoom101AnchorSpecs();
  const kaze = r101Specs.find((s) => s.name === 'ANCHOR_KAZE_ROOM101')!;

  // Walkable ground inside Room 101 must be Floor 1 (0.42m), never Roof (~7.8m)
  const gy = getAnalyticalWalkableY(kaze.position[0], kaze.position[2], 2.0);
  assert.ok(Math.abs(gy - 0.42) < 1e-4, `Expected Room 101 floor 0.42m, got ${gy}`);

  // Kaze rolling through Porch -> Lobby -> 1.35m partition doorway -> ANCHOR_KAZE_ROOM101
  const path: Array<[number, number, number]> = [
    [-70.2, 49.5, Math.PI],
    [-70.2, 47.2, Math.PI],
    [-69.6, 45.32, Math.PI * 0.5],
    [-68.6, 45.32, Math.PI * 0.5],
    [-67.85, 45.32, Math.PI * 0.5],
    [-66.8, 45.32, Math.PI * 0.5],
    [kaze.position[0], kaze.position[2], kaze.yawRad],
  ];
  for (const [x, z, yaw] of path) {
    const res = resolveCapsuleCollision(x, z, yaw, 0.66, 0.39, 1.12, set.colliders, 0.42);
    assert.equal(
      res.collided,
      false,
      `Kaze clipped at (${x}, ${z}) against [${res.hitIds.join(', ')}]`,
    );
  }

  // Confirm solid Room 101 partition wall blocks outside the doorway
  const wallHit = resolveCapsuleCollision(-67.85, 42.5, Math.PI * 0.5, 0.66, 0.39, 1.12, set.colliders, 0.42);
  assert.equal(wallHit.collided, true);
});

test('v3 Contract 3: 60-point swept CatmullRom escape spline is 100% clear after Shot 2 and blocked before Shot 2', () => {
  const set = createStaticColliderSet();
  assert.ok(WAYPOINTS_ESCAPE_ROUTE.length >= 16);

  // Before Shot 2: rubble blocks the 1.85m South Trail boulder gap
  set.setBoulderGapShotProgress(0);
  const blocked = resolveCapsuleCollision(-12.8, 170.62, -Math.PI * 0.5, 0.66, 0.39, 1.12, set.colliders, 0);
  assert.equal(blocked.collided, true, 'Boulder gap rubble must block Kaze before Shot 2');

  // After Shot 2: 60-point swept capsule along entire escape route has ZERO collisions
  set.setBoulderGapShotProgress(1);
  set.setEastGateSlamProgress(0);
  const sampleOut = {
    pos: new THREE.Vector3(),
    tangent: new THREE.Vector3(),
    yaw: 0,
    groundNormal: new THREE.Vector3(),
  };
  for (let i = 0; i <= 60; i++) {
    sampleEscapeRoute(i / 60, undefined, sampleOut);
    const res = resolveCapsuleCollision(
      sampleOut.pos.x,
      sampleOut.pos.z,
      sampleOut.yaw,
      0.66,
      0.39,
      1.12,
      set.colliders,
      sampleOut.pos.y,
    );
    assert.equal(
      res.collided,
      false,
      `Escape spline clipped at t=${(i / 60).toFixed(3)} (${sampleOut.pos.x.toFixed(1)}, ${sampleOut.pos.z.toFixed(1)}) against [${res.hitIds.join(', ')}]`,
    );
  }
});

test('v3 Contract 4: East Gate half-open slide (1.50m ducked) clears 2.14m gate and slam pushes safely to +X sunrise', () => {
  const set = createStaticColliderSet();
  set.setEastGateSlamProgress(0);

  const slide = resolveCapsuleCollision(158.65, 0.0, Math.PI * 0.5, 0.66, 0.39, 1.50, set.colliders, 0);
  assert.equal(slide.collided, false, `East Gate half-open blocked ducked Kaze+Pino: ${slide.hitIds.join(', ')}`);

  set.setEastGateSlamProgress(1);
  const slammed = resolveCapsuleCollision(158.65, 0.0, Math.PI * 0.5, 0.66, 0.39, 1.50, set.colliders, 0);
  assert.equal(slammed.collided, true);

  const portcullis = set.getEastGatePortcullisCollider();
  const pushed = pushOutEastGateSlam(158.65, 0.0, 0.45, portcullis);
  assert.equal(pushed.pushed, true);
  assert.ok(pushed.x > portcullis.maxX + 0.45);
});

test('v3 Contract 5: SE shutter bounds [1.15..2.05m], eye-to-eye anchors & ANCHOR_MOB_SQUARE[20] >= 0.95m spacing', () => {
  assert.equal(ROOM101_SE_SHUTTER_OPENING.minY, 1.15);
  assert.equal(ROOM101_SE_SHUTTER_OPENING.maxY, 2.05);
  assert.equal(ROOM101_SE_SHUTTER_OPENING.eyeLineY, 1.55);

  const set = createStaticColliderSet();
  const r101Specs = getRoom101AnchorSpecs();
  const pino = r101Specs.find((s) => s.name === 'ANCHOR_PINO_SHUTTER_PEEK')!;
  const man = r101Specs.find((s) => s.name === 'ANCHOR_MAN_SHUTTER_OUTSIDE')!;
  assert.equal(pino.position[0], man.position[0], 'Pino & Friendly Man must share exact SE shutter X');
  assert.equal(resolveCollision(pino.position[0], pino.position[2], 0.24, 1.75, set.colliders, 0.42).collided, false);
  assert.equal(resolveCollision(man.position[0], man.position[2], 0.24, 1.75, set.colliders, 0.0).collided, false);

  const mobs = getRoom101MobSquareAnchorSpecs();
  assert.equal(mobs.length, 20);
  let minPair = Infinity;
  for (let i = 0; i < mobs.length; i++) {
    assert.equal(mobs[i].blocksEscapeCorridor, false);
    assert.ok(mobs[i].zone === 'shutter_crowd' || mobs[i].zone === 'square_flank');
    const col = resolveCollision(mobs[i].position[0], mobs[i].position[2], 0.28, 1.75, set.colliders, 0);
    assert.equal(col.collided, false, `Mob ${mobs[i].name} overlaps [${col.hitIds.join(', ')}]`);
    for (let j = i + 1; j < mobs.length; j++) {
      const d = Math.hypot(
        mobs[i].position[0] - mobs[j].position[0],
        mobs[i].position[2] - mobs[j].position[2],
      );
      if (d < minPair) minPair = d;
    }
  }
  assert.ok(minPair >= 0.95, `Minimum mob pairwise spacing ${minPair.toFixed(3)}m < 0.95m`);
});

test('v3 Contract 6: anchors_manifest.json includes mergeContractVersion ep01-v1, clearances, cameras & pos/rotY/faceTarget/surface', () => {
  const scene = new THREE.Scene();
  for (const name of [...REQUIRED_V3_ANCHORS, ...REQUIRED_MANIFEST_NODE_NAMES]) {
    if (scene.getObjectByName(name)) continue;
    const g = new THREE.Group();
    g.name = name;
    g.position.set(1, 0, 2);
    g.userData.faceTarget = [1, 0, 6];
    g.userData.surface = 'cobble_street';
    scene.add(g);
  }
  for (let i = 0; i < 20; i++) {
    const m = new THREE.Group();
    m.name = `ANCHOR_MOB_SQUARE_${String(i).padStart(2, '0')}`;
    m.position.set(-64 + i * 0.5, 0, 52);
    m.userData.zone = i < 12 ? 'shutter_crowd' : 'square_flank';
    m.userData.blocksEscapeCorridor = false;
    scene.add(m);
  }

  const manifest = buildAnchorsManifest(scene);
  assert.equal(manifest.mergeContractVersion, 'ep01-v1');
  assert.equal(manifest.threeRevision, String(THREE.REVISION));
  assert.equal(manifest.units, 'meters');
  assert.equal(manifest.upAxis, '+Y');
  assert.equal(manifest.actorLocalForward, '+Z');
  assert.ok(Number.isFinite(manifest.waterwheelClearShotPhaseRad));
  assert.equal(manifest.clearances.room101DoorClearM, 1.35);
  assert.deepEqual(manifest.clearances.shutterOpeningMinMaxY, [1.15, 2.05]);
  assert.ok(manifest.clearances.boulderGapClearM >= 1.8);
  assert.ok(manifest.clearances.eastGateHalfOpenClearM >= 2.1);
  assert.equal(manifest.cameras.length, 10);
  assert.equal(manifest.waypointsEscapeRoute.length, WAYPOINTS_ESCAPE_ROUTE.length);
  for (const p of REQUIRED_V3_PROPS) {
    assert.ok(manifest.requiredProps.includes(p));
    assert.ok(manifest.anchors[p]);
  }
  const leader = manifest.anchors.ANCHOR_AMBUSH_LEADER;
  assert.deepEqual(leader.pos, [1, 0, 2]);
  assert.deepEqual(leader.faceTarget, [1, 0, 6]);
  assert.equal(leader.surface, 'cobble_street');
  assert.equal(manifest.ANCHOR_MOB_SQUARE[0].zone, 'shutter_crowd');
  assert.equal(manifest.ANCHOR_MOB_SQUARE[0].blocksEscapeCorridor, false);
});
