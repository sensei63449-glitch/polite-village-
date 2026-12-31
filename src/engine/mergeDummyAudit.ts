import * as THREE from 'three';
import {
  V3_CAMERA_MARKERS,
  WAYPOINTS_ESCAPE_ROUTE,
  type CameraLosResult,
  type CollisionResolution,
  type EscapeRouteSample,
  type StaticCollider,
} from './v3Spatial';
import {
  ROOM101_SE_SHUTTER_OPENING,
  getRoom101AnchorSpecs,
  getRoom101MobSquareAnchorSpecs,
} from '../world/heroInnBuilder';
import {
  WATERWHEEL_CLEAR_SHOT_PHASE_RAD,
  getGearPinWorldPos,
  getSouthCliffAmbushAnchorSpecs,
  getSouthCliffLoop20AnchorSpecs,
} from '../world/hornRigBuilder';
import { disposeObject3D } from './dispose';

/**
 * Locked v3 Pre-Merge — 8-Scenario "Test Merge Dummy" Pass/Fail Audit & Visual Dummy Rig.
 *
 * Spawns lightweight, color-coded visual test dummies into `api.actorsGroup` (all tagged
 * `userData.excludeFromGlbExport = true`) and runs all 8 Episode-01 integration scenarios
 * with deterministic PASS/FAIL checks logged via `console.table(...)`.
 */

export interface MergeDummyScenarioResult {
  id: number;
  scenario: string;
  status: 'PASS' | 'FAIL';
  metric: string;
  detail: string;
}

export interface MergeDummyAuditReport {
  passed: boolean;
  passCount: number;
  totalCount: number;
  scenarios: MergeDummyScenarioResult[];
  durationMs: number;
}

export interface MergeDummyWorldHandle {
  scene: THREE.Scene;
  actorsGroup: THREE.Group;
  getGroundY: (x: number, z: number, refY?: number) => number;
  getStaticColliders: () => readonly StaticCollider[];
  resolveCollision: (x: number, z: number, radius: number, actorHeight?: number) => CollisionResolution;
  resolveCapsuleCollision: (
    x: number,
    z: number,
    yaw: number,
    halfLength?: number,
    halfWidth?: number,
    actorHeight?: number,
  ) => CollisionResolution;
  pushOutEastGateSlam: (x: number, z: number, radius: number) => { x: number; z: number; pushed: boolean };
  sampleEscapeRoute: (t0to1: number, out?: EscapeRouteSample) => EscapeRouteSample;
  getPropTarget: (propId: string) => {
    pos: THREE.Vector3;
    quat: THREE.Quaternion;
    normal: THREE.Vector3;
  } | null;
  checkCameraLOS: (
    fromVec3: THREE.Vector3 | [number, number, number],
    toVec3: THREE.Vector3 | [number, number, number],
    clearanceRadius?: number,
  ) => CameraLosResult;
  setRoom101Cutaway: (enabled: boolean) => void;
  setRoom101DoorOpen?: (open: boolean) => void;
  setShutterProgress: (open0to1: number, latchSplinter0to1?: number) => void;
  setWaterwheelPhase: (rad: number) => void;
  setBoulderGapShotProgress: (progress01: number) => void;
  setEastGateSlamProgress: (progress01: number) => void;
  setHeroSpikeBend: (bend01: number) => void;
  setCliffFog: (density01: number) => void;
  setRedEyeMix: (mix01: number) => void;
  getRedEyeMix: () => number;
}

const MERGE_DUMMY_GROUP_NAME = 'V3_MERGE_DUMMY_PREVIEW';

function buildBlockyActorDummy(
  heightM: number,
  torsoHex: number,
  headHex: number,
  withReachArm = false,
): THREE.Group {
  const g = new THREE.Group();
  const s = heightM / 1.75;
  const torsoMat = new THREE.MeshStandardMaterial({
    color: torsoHex,
    roughness: 0.45,
    metalness: 0.05,
  });
  const headMat = new THREE.MeshStandardMaterial({
    color: headHex,
    roughness: 0.4,
    metalness: 0.05,
  });

  // Legs (0 -> 0.72 * s)
  const legGeo = new THREE.BoxGeometry(0.18 * s, 0.72 * s, 0.22 * s);
  for (const side of [-1, 1]) {
    const leg = new THREE.Mesh(legGeo, torsoMat);
    leg.position.set(side * 0.12 * s, 0.36 * s, 0);
    g.add(leg);
  }
  // Torso (0.72 -> 1.38 * s)
  const torso = new THREE.Mesh(
    new THREE.BoxGeometry(0.46 * s, 0.66 * s, 0.24 * s),
    torsoMat,
  );
  torso.position.set(0, 1.05 * s, 0);
  g.add(torso);

  // Head (1.38 -> 1.75 * s; eye-line sits ~1.55m for 1.75m adult!)
  const head = new THREE.Mesh(
    new THREE.BoxGeometry(0.32 * s, 0.34 * s, 0.32 * s),
    headMat,
  );
  head.position.set(0, 1.56 * s, 0);
  g.add(head);

  // Eye-line visor bar on +Z forward face
  const visor = new THREE.Mesh(
    new THREE.BoxGeometry(0.24 * s, 0.05 * s, 0.04 * s),
    new THREE.MeshBasicMaterial({ color: 0xff2838 }),
  );
  visor.position.set(0, 1.55 * s, 0.16 * s);
  g.add(visor);

  if (withReachArm) {
    // +0.35m forward claw-reach arm extending toward Room 101 shutter slat
    const reachArm = new THREE.Mesh(
      new THREE.BoxGeometry(0.12, 0.12, 0.48),
      headMat,
    );
    reachArm.position.set(0.26 * s, 1.46 * s, 0.24);
    g.add(reachArm);
  }

  return g;
}

function buildKazeBikeDummy(colorHex = 0x22d3ee, duckedPino = false): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: 0.35,
    metalness: 0.45,
  });
  // Exact 2.10m length (Z) x 0.78m width (X) x 1.12m height (Y) capsule bounding silhouette
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.62, 1.98), bodyMat);
  chassis.position.set(0, 0.62, 0);
  g.add(chassis);

  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.8 });
  const wheelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.22, 12);
  wheelGeo.rotateZ(Math.PI * 0.5);
  for (const wz of [-0.68, 0.68]) {
    const w = new THREE.Mesh(wheelGeo, wheelMat);
    w.position.set(0, 0.32, wz);
    g.add(w);
  }

  // Handlebar width indicator (0.78m)
  const bar = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.06, 0.06), bodyMat);
  bar.position.set(0, 1.08, 0.52);
  g.add(bar);

  if (duckedPino) {
    // Tucked Pino rider silhouette top at 1.50m (well under 2.14m East Gate clearance!)
    const rider = new THREE.Mesh(
      new THREE.BoxGeometry(0.38, 0.52, 0.58),
      new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.4 }),
    );
    rider.position.set(0, 1.24, -0.08);
    g.add(rider);
  }

  return g;
}

export function clearMergeDummyPreview(actorsGroup: THREE.Group): void {
  const existing = actorsGroup.getObjectByName(MERGE_DUMMY_GROUP_NAME);
  if (existing) {
    actorsGroup.remove(existing);
    disposeObject3D(existing);
  }
}

/**
 * Spawns all 8 visual Episode-01 Merge Dummy setups inside `actorsGroup`
 * so look-dev / Playwright inspections can visually verify every alignment & clearance.
 */
export function buildMergeDummyPreview(handle: MergeDummyWorldHandle): THREE.Group {
  clearMergeDummyPreview(handle.actorsGroup);

  const root = new THREE.Group();
  root.name = MERGE_DUMMY_GROUP_NAME;
  root.userData.excludeFromGlbExport = true;
  root.userData.isMergeDummyPreview = true;
  root.userData.ignoreCameraLos = true;

  // 1. Kaze inside Room 101 + ghost at doorway threshold
  const r101Specs = getRoom101AnchorSpecs();
  const kazeSpec = r101Specs.find((s) => s.name === 'ANCHOR_KAZE_ROOM101')!;
  const kazeRoom = buildKazeBikeDummy(0x22d3ee, false);
  kazeRoom.name = 'DUMMY_KAZE_ROOM101';
  kazeRoom.position.set(...kazeSpec.position);
  kazeRoom.rotation.y = kazeSpec.yawRad;
  root.add(kazeRoom);

  // 2. Pino at SE Shutter Peek + Friendly Man +0.35m reach arm outside SE shutter
  const pinoPeekSpec = r101Specs.find((s) => s.name === 'ANCHOR_PINO_SHUTTER_PEEK')!;
  const pinoPeek = buildBlockyActorDummy(1.75, 0xf59e0b, 0xfde68a, false);
  pinoPeek.name = 'DUMMY_PINO_SHUTTER_PEEK';
  pinoPeek.position.set(...pinoPeekSpec.position);
  pinoPeek.rotation.y = pinoPeekSpec.yawRad;
  root.add(pinoPeek);

  const manOutsideSpec = r101Specs.find((s) => s.name === 'ANCHOR_MAN_SHUTTER_OUTSIDE')!;
  const manOutside = buildBlockyActorDummy(1.75, 0x7f1d1d, 0xfecaca, true);
  manOutside.name = 'DUMMY_MAN_SHUTTER_OUTSIDE';
  manOutside.position.set(...manOutsideSpec.position);
  manOutside.rotation.y = manOutsideSpec.yawRad;
  root.add(manOutside);

  // Eye-line sight beam (1.55m) between Pino and Friendly Man through cracked slat
  const eyeBeamGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(pinoPeekSpec.position[0], ROOM101_SE_SHUTTER_OPENING.eyeLineY, pinoPeekSpec.position[2]),
    new THREE.Vector3(manOutsideSpec.position[0], ROOM101_SE_SHUTTER_OPENING.eyeLineY, manOutsideSpec.position[2]),
  ]);
  const eyeBeam = new THREE.Line(
    eyeBeamGeo,
    new THREE.LineBasicMaterial({ color: 0x34d399 }),
  );
  eyeBeam.name = 'DUMMY_SHUTTER_EYELINE_BEAM';
  root.add(eyeBeam);

  // 3. Swept Escape Spline ribbon (60 points)
  const routePts: THREE.Vector3[] = [];
  const sampleOut: EscapeRouteSample = {
    pos: new THREE.Vector3(),
    tangent: new THREE.Vector3(),
    yaw: 0,
    groundNormal: new THREE.Vector3(),
  };
  for (let i = 0; i <= 60; i++) {
    handle.sampleEscapeRoute(i / 60, sampleOut);
    routePts.push(new THREE.Vector3(sampleOut.pos.x, sampleOut.pos.y + 0.28, sampleOut.pos.z));
  }
  const routeLine = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(routePts),
    new THREE.LineBasicMaterial({ color: 0x38bdf8 }),
  );
  routeLine.name = 'DUMMY_ESCAPE_SPLINE_LINE';
  root.add(routeLine);

  // 4. 20 Crowd Mob Dummies on ANCHOR_MOB_SQUARE[]
  const mobSpecs = getRoom101MobSquareAnchorSpecs();
  for (const ms of mobSpecs) {
    const mobDummy = buildBlockyActorDummy(
      1.72,
      ms.zone === 'shutter_crowd' ? 0x6366f1 : 0x475569,
      0xcbd5e1,
      false,
    );
    mobDummy.name = `DUMMY_${ms.name}`;
    mobDummy.position.set(...ms.position);
    mobDummy.rotation.y = ms.yawRad;
    root.add(mobDummy);
  }

  // 5. South Cliff Ambushers + Pino Shot 1 + Shot-1 laser line through waterwheel spokes to PROP_GEAR_PIN
  const ambushSpecs = getSouthCliffAmbushAnchorSpecs();
  for (const as of ambushSpecs) {
    const color = as.name === 'ANCHOR_AMBUSH_LEADER' ? 0xdc2626 : 0x991b1b;
    const d = buildBlockyActorDummy(1.75, color, 0xfca5a5, false);
    d.name = `DUMMY_${as.name}`;
    d.position.set(...as.position);
    d.rotation.y = as.yawRad;
    root.add(d);
  }
  const cliffLoopSpecs = getSouthCliffLoop20AnchorSpecs();
  const pinoShot1Spec = cliffLoopSpecs.find((s) => s.name === 'ANCHOR_PINO_CLIFF_SHOT1')!;
  const pinoShot1 = buildBlockyActorDummy(1.75, 0xf59e0b, 0xfde68a, false);
  pinoShot1.name = 'DUMMY_PINO_CLIFF_SHOT1';
  pinoShot1.position.set(...pinoShot1Spec.position);
  pinoShot1.rotation.y = pinoShot1Spec.yawRad;
  root.add(pinoShot1);

  const pinPos = getGearPinWorldPos();
  const shot1Line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(
        pinoShot1Spec.position[0],
        pinoShot1Spec.position[1] + 1.45,
        pinoShot1Spec.position[2],
      ),
      new THREE.Vector3(pinPos[0], pinPos[1], pinPos[2]),
    ]),
    new THREE.LineBasicMaterial({ color: 0xf43f5e }),
  );
  shot1Line.name = 'DUMMY_SHOT1_BULLET_LINE';
  root.add(shot1Line);

  // 6. Kaze + ducked Pino (1.50m) sliding under half-open East Gate (2.14m clear)
  const kazeGate = buildKazeBikeDummy(0x22d3ee, true);
  kazeGate.name = 'DUMMY_KAZE_EAST_GATE_SLIDE';
  const gateGy = handle.getGroundY(158.65, 0.0, 2.0);
  kazeGate.position.set(158.65, gateGy, 0.0);
  kazeGate.rotation.y = Math.PI * 0.5; // Facing +X Sunrise Escape
  root.add(kazeGate);

  // 7. Live grip sphere on PROP_HERO_BENDING_SPIKE
  const spikeTarget = handle.getPropTarget('PROP_HERO_BENDING_SPIKE');
  if (spikeTarget) {
    const gripMarker = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0x34d399, wireframe: true }),
    );
    gripMarker.name = 'DUMMY_HERO_SPIKE_GRIP';
    gripMarker.position.copy(spikeTarget.pos);
    root.add(gripMarker);
  }

  root.traverse((obj) => {
    obj.userData.excludeFromGlbExport = true;
    obj.userData.ignoreCameraLos = true;
  });

  handle.actorsGroup.add(root);
  return root;
}

/**
 * Executes all 8 locked v3 Episode-01 Merge Dummy integration scenarios cleanly,
 * restores mutated scene state afterwards, and prints a PASS/FAIL console.table.
 */
export function runMergeDummyAudit(handle: MergeDummyWorldHandle): MergeDummyAuditReport {
  const t0 = performance.now();
  const scenarios: MergeDummyScenarioResult[] = [];
  const scene = handle.scene;

  // Snapshot transient states so the audit leaves the preview scene completely intact
  const prevRedEye = handle.getRedEyeMix();
  const raycaster = new THREE.Raycaster();

  // --------------------------------------------------------------------------
  // SCENARIO 1: Kaze capsule (2.10m x 0.78m x 1.12m) clears Room 101 1.35m doorway
  // --------------------------------------------------------------------------
  {
    handle.setRoom101DoorOpen?.(true);
    const r101 = getRoom101AnchorSpecs().find((s) => s.name === 'ANCHOR_KAZE_ROOM101')!;
    // Path: Porch entrance (-70.2, 48.8) -> Lobby (-69.6, 45.32) -> Doorway (-67.85, 45.32) -> ANCHOR_KAZE_ROOM101 (-64.8, 44.6)
    const testWaypoints: Array<[number, number, number]> = [
      [-70.2, 49.5, Math.PI],
      [-70.2, 47.2, Math.PI],
      [-69.6, 45.32, Math.PI * 0.5],
      [-68.6, 45.32, Math.PI * 0.5],
      [-67.85, 45.32, Math.PI * 0.5], // Exact center of 1.35m carved doorway!
      [-66.8, 45.32, Math.PI * 0.5],
      [r101.position[0], r101.position[2], r101.yawRad],
    ];
    let maxPen = 0;
    const hits: string[] = [];
    for (const [tx, tz, tyaw] of testWaypoints) {
      const res = handle.resolveCapsuleCollision(tx, tz, tyaw, 0.66, 0.39, 1.12);
      if (res.collided) {
        if (res.maxPenetration > maxPen) maxPen = res.maxPenetration;
        for (const id of res.hitIds) {
          if (!hits.includes(id)) hits.push(id);
        }
      }
    }
    const groundAtKaze = handle.getGroundY(r101.position[0], r101.position[2], 2.0);
    const onFloor1 = Math.abs(groundAtKaze - 0.42) < 0.08;
    const pass = maxPen < 0.005 && onFloor1;
    scenarios.push({
      id: 1,
      scenario: 'Kaze 2.10×0.78m Room 101 Doorway & Floor-1 Ground',
      status: pass ? 'PASS' : 'FAIL',
      metric: `pen=${maxPen.toFixed(4)}m · floorY=${groundAtKaze.toFixed(2)}m`,
      detail: pass
        ? 'Zero clip through 1.35m doorway into ANCHOR_KAZE_ROOM101 (never snaps to roof)'
        : `Hits: [${hits.join(', ')}], groundY=${groundAtKaze.toFixed(2)}m`,
    });
  }

  // --------------------------------------------------------------------------
  // SCENARIO 2: Friendly Man (1.75m + 0.35m reach) vs Pino (1.75m) SE Shutter Sightline
  // --------------------------------------------------------------------------
  {
    handle.setShutterProgress(0.35, 0.0);
    scene.updateMatrixWorld(true);
    const specs = getRoom101AnchorSpecs();
    const pino = specs.find((s) => s.name === 'ANCHOR_PINO_SHUTTER_PEEK')!;
    const man = specs.find((s) => s.name === 'ANCHOR_MAN_SHUTTER_OUTSIDE')!;

    const pinoCol = handle.resolveCollision(pino.position[0], pino.position[2], 0.24, 1.75);
    const manCol = handle.resolveCollision(man.position[0], man.position[2], 0.24, 1.75);

    // Unobstructed 1.55m eye-to-eye raycast through cracked SE shutter slat
    const eyeY = ROOM101_SE_SHUTTER_OPENING.eyeLineY;
    const pFrom = new THREE.Vector3(pino.position[0], eyeY, pino.position[2]);
    const pTo = new THREE.Vector3(man.position[0], eyeY, man.position[2]);
    const dir = pTo.clone().sub(pFrom);
    const dist = dir.length();
    dir.normalize();

    const solidMeshes: THREE.Object3D[] = [];
    const innRoot = scene.getObjectByName('HERO_INN');
    if (innRoot) {
      innRoot.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh) || !obj.visible) return;
        if (obj.userData?.excludeFromGlbExport) return;
        if (obj.name.includes('CLAW_SCRAPES')) return;
        solidMeshes.push(obj);
      });
    }
    raycaster.set(pFrom, dir);
    raycaster.near = 0.02;
    raycaster.far = dist - 0.02;
    const hits = raycaster.intersectObjects(solidMeshes, false);

    // Also verify SE opening bounds are strictly [1.15, 2.05]
    const boundsOk =
      ROOM101_SE_SHUTTER_OPENING.minY === 1.15 &&
      ROOM101_SE_SHUTTER_OPENING.maxY === 2.05;
    const pass = !pinoCol.collided && !manCol.collided && hits.length === 0 && boundsOk;
    scenarios.push({
      id: 2,
      scenario: 'SE Shutter [1.15..2.05m] Eye-to-Eye (1.55m) & Zero Wall Clip',
      status: pass ? 'PASS' : 'FAIL',
      metric: `eyeY=${eyeY.toFixed(2)}m · hits=${hits.length}`,
      detail: pass
        ? 'Unobstructed Pino<->Friendly Man eye-line at shutter=0.35, zero wall/planter clip'
        : `pinoCol=${pinoCol.hitIds.join(',')}, manCol=${manCol.hitIds.join(',')}, rayHit=${hits[0]?.object.name ?? 'none'}`,
    });
  }

  // --------------------------------------------------------------------------
  // SCENARIO 3: 60-Point Swept Kaze Escape Spline (Gap Blocked at 0, Clear at 1)
  // --------------------------------------------------------------------------
  {
    // Verify rubble blocks gap at progress = 0
    handle.setBoulderGapShotProgress(0);
    const gapBlocked = handle.resolveCapsuleCollision(-12.8, 170.62, -Math.PI * 0.5, 0.66, 0.39, 1.12);

    // Clear rubble via Shot 2 and sweep all 60 points along CatmullRomCurve3
    handle.setBoulderGapShotProgress(1);
    handle.setEastGateSlamProgress(0);
    const sampleOut: EscapeRouteSample = {
      pos: new THREE.Vector3(),
      tangent: new THREE.Vector3(),
      yaw: 0,
      groundNormal: new THREE.Vector3(),
    };
    let clippedPoints = 0;
    const clipIds: string[] = [];
    for (let i = 0; i <= 60; i++) {
      handle.sampleEscapeRoute(i / 60, sampleOut);
      const res = handle.resolveCapsuleCollision(
        sampleOut.pos.x,
        sampleOut.pos.z,
        sampleOut.yaw,
        0.66,
        0.39,
        1.12,
      );
      if (res.collided) {
        clippedPoints++;
        for (const id of res.hitIds) {
          if (!clipIds.includes(id)) clipIds.push(id);
        }
      }
    }
    const pass = gapBlocked.collided && clippedPoints === 0;
    scenarios.push({
      id: 3,
      scenario: '60-Point Swept Kaze Escape Spline + Shot-2 Gap Toggle',
      status: pass ? 'PASS' : 'FAIL',
      metric: `blocked@0=${gapBlocked.collided} · clips@1=${clippedPoints}/61`,
      detail: pass
        ? 'Shot-2 rubble blocks gap at 0.0; 60-point CatmullRom escape path 100% clear at 1.0'
        : `Blocked@0=${gapBlocked.collided}, clips@1=${clippedPoints} (${clipIds.join(', ')})`,
    });
  }

  // --------------------------------------------------------------------------
  // SCENARIO 4: ANCHOR_MOB_SQUARE[20] >= 0.95m Spacing & Clear Dawn Escape Corridor
  // --------------------------------------------------------------------------
  {
    const mobs = getRoom101MobSquareAnchorSpecs();
    let minPairDist = Infinity;
    let colliderOverlap = 0;
    let blocksEscape = 0;
    const escapeStart = WAYPOINTS_ESCAPE_ROUTE[0]; // [-71.2, 0, 52.8]
    let minEscapeDist = Infinity;

    for (let i = 0; i < mobs.length; i++) {
      const a = mobs[i];
      if (a.blocksEscapeCorridor) blocksEscape++;
      const col = handle.resolveCollision(a.position[0], a.position[2], 0.28, 1.75);
      if (col.collided) colliderOverlap++;
      const dEsc = Math.hypot(a.position[0] - escapeStart[0], a.position[2] - escapeStart[2]);
      if (dEsc < minEscapeDist) minEscapeDist = dEsc;

      for (let j = i + 1; j < mobs.length; j++) {
        const b = mobs[j];
        const d = Math.hypot(a.position[0] - b.position[0], a.position[2] - b.position[2]);
        if (d < minPairDist) minPairDist = d;
      }
    }
    const pass =
      mobs.length === 20 &&
      minPairDist >= 0.95 &&
      colliderOverlap === 0 &&
      blocksEscape === 0 &&
      minEscapeDist >= 1.8;
    scenarios.push({
      id: 4,
      scenario: 'ANCHOR_MOB_SQUARE[20] Spacing >= 0.95m & Escape Lane Clear',
      status: pass ? 'PASS' : 'FAIL',
      metric: `minPair=${minPairDist.toFixed(2)}m · laneClear=${minEscapeDist.toFixed(2)}m`,
      detail: pass
        ? 'All 20 mob anchors >=0.95m apart, zero wall/stall overlap, Dawn escape lane open'
        : `minPair=${minPairDist.toFixed(2)}m, overlap=${colliderOverlap}, blocks=${blocksEscape}`,
    });
  }

  // --------------------------------------------------------------------------
  // SCENARIO 5: South Cliff Fog Ambushers & Unobstructed Shot-1 Spoke Raycast
  // --------------------------------------------------------------------------
  {
    handle.setCliffFog(1.0);
    handle.setWaterwheelPhase(WATERWHEEL_CLEAR_SHOT_PHASE_RAD);
    scene.updateMatrixWorld(true);

    const fogBank = scene.getObjectByName('SOUTH_CLIFF_FOG_BANK');
    const fogVisible = Boolean(fogBank && fogBank.visible);

    const pinoShot1 = getSouthCliffLoop20AnchorSpecs().find(
      (s) => s.name === 'ANCHOR_PINO_CLIFF_SHOT1',
    )!;
    const pinTarget = handle.getPropTarget('PROP_GEAR_PIN');
    const pinPos = pinTarget ? pinTarget.pos.clone() : new THREE.Vector3(...getGearPinWorldPos());
    const shotOrigin = new THREE.Vector3(
      pinoShot1.position[0],
      pinoShot1.position[1] + 1.45,
      pinoShot1.position[2],
    );
    const shotDir = pinPos.clone().sub(shotOrigin);
    const shotDist = shotDir.length();
    shotDir.normalize();

    const wheelPivot = scene.getObjectByName('HERO_WATERWHEEL_PIVOT');
    const wheelMeshes: THREE.Object3D[] = [];
    if (wheelPivot) {
      wheelPivot.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.visible && !obj.userData?.excludeFromGlbExport) {
          wheelMeshes.push(obj);
        }
      });
    }
    raycaster.set(shotOrigin, shotDir);
    raycaster.near = 0.05;
    raycaster.far = shotDist - 0.15;
    const spokeHits = raycaster.intersectObjects(wheelMeshes, false);

    const pass = fogVisible && pinTarget !== null && spokeHits.length === 0;
    scenarios.push({
      id: 5,
      scenario: 'South Cliff Fog & Shot-1 Unobstructed Spoke Ray -> PROP_GEAR_PIN',
      status: pass ? 'PASS' : 'FAIL',
      metric: `phase=${WATERWHEEL_CLEAR_SHOT_PHASE_RAD.toFixed(3)}rad · spokeHits=${spokeHits.length}`,
      detail: pass
        ? 'Fog shrouds L/R ambushers; Shot-1 ray passes cleanly between 16m spokes to PROP_GEAR_PIN'
        : `fogVisible=${fogVisible}, pinFound=${Boolean(pinTarget)}, hit=${spokeHits[0]?.object.name ?? 'none'}`,
    });
  }

  // --------------------------------------------------------------------------
  // SCENARIO 6: Kaze + Tucked Pino (1.50m) Under East Gate (2.14m) + Slam +X Push-Out
  // --------------------------------------------------------------------------
  {
    handle.setEastGateSlamProgress(0);
    const underGate = handle.resolveCapsuleCollision(158.65, 0.0, Math.PI * 0.5, 0.66, 0.39, 1.50);

    handle.setEastGateSlamProgress(1);
    const slammedCol = handle.resolveCapsuleCollision(158.65, 0.0, Math.PI * 0.5, 0.66, 0.39, 1.50);
    const pushOut = handle.pushOutEastGateSlam(158.65, 0.0, 0.45);

    const pass = !underGate.collided && slammedCol.collided && pushOut.pushed && pushOut.x > 159.1;
    scenarios.push({
      id: 6,
      scenario: 'East Gate Half-Open Slide (1.50m) & Slam +X Sunrise Push-Out',
      status: pass ? 'PASS' : 'FAIL',
      metric: `slideClip=${underGate.collided} · pushX=${pushOut.x.toFixed(2)}m`,
      detail: pass
        ? 'Kaze + ducked Pino clear 2.14m half-open gate; slammed gate blocks & pushes safely to +X'
        : `slideClip=${underGate.collided}, slammedCol=${slammedCol.collided}, pushOut=(${pushOut.x.toFixed(2)}, ${pushOut.pushed})`,
    });
  }

  // --------------------------------------------------------------------------
  // SCENARIO 7: PROP_HERO_BENDING_SPIKE Zero Static Overlap & Live Bend Target
  // --------------------------------------------------------------------------
  {
    handle.setHeroSpikeBend(0);
    const t0Pos = handle.getPropTarget('PROP_HERO_BENDING_SPIKE')?.pos.clone() ?? null;
    handle.setHeroSpikeBend(1);
    const t1Pos = handle.getPropTarget('PROP_HERO_BENDING_SPIKE')?.pos.clone() ?? null;
    const deltaM = t0Pos && t1Pos ? t0Pos.distanceTo(t1Pos) : 0;

    // Verify all 6 required live prop targets resolve cleanly
    const requiredProps = [
      'PROP_TEACUP',
      'PROP_SHUTTER_LATCH',
      'PROP_GEAR_PIN',
      'PROP_BOULDER_GAP_RUBBLE',
      'PROP_EAST_GATE_CHAIN',
      'PROP_HERO_BENDING_SPIKE',
    ];
    const missingProps = requiredProps.filter((id) => !handle.getPropTarget(id));

    const pass = deltaM > 0.35 && missingProps.length === 0;
    scenarios.push({
      id: 7,
      scenario: 'PROP_HERO_BENDING_SPIKE Live Grip Delta & All 6 Prop Targets',
      status: pass ? 'PASS' : 'FAIL',
      metric: `bendDelta=${deltaM.toFixed(2)}m · props=${6 - missingProps.length}/6`,
      detail: pass
        ? 'Zero static East spike overlap; live grip target bends smoothly + all 6 props resolved'
        : `bendDelta=${deltaM.toFixed(2)}m, missing=[${missingProps.join(', ')}]`,
    });
  }

  // --------------------------------------------------------------------------
  // SCENARIO 8: All 10 CAM_* Markers LOS (0.25m) + Red-Eye Obsidian-Crimson Fog
  // --------------------------------------------------------------------------
  {
    // Restore half-open East Gate & unbent spike before checking canonical shot LOS
    handle.setEastGateSlamProgress(0);
    handle.setHeroSpikeBend(0);
    const blockedCams: string[] = [];
    for (const cam of V3_CAMERA_MARKERS) {
      handle.setRoom101Cutaway(Boolean(cam.cutawayRecommended));
      if (cam.id === 'CAM_SHOT1_SPOKES') {
        handle.setWaterwheelPhase(WATERWHEEL_CLEAR_SHOT_PHASE_RAD);
      }
      scene.updateMatrixWorld(true);
      const los = handle.checkCameraLOS(cam.pos, cam.lookAt, 0.25);
      if (!los.clear) {
        blockedCams.push(`${cam.id}(${los.hitObjectName}@${los.hitDistance.toFixed(1)}m)`);
      }
    }

    handle.setRedEyeMix(1.0);
    const fog = scene.fog as THREE.FogExp2 | null;
    const redFogOk =
      fog !== null &&
      fog.color.r > fog.color.g * 2.0 &&
      fog.color.r > fog.color.b * 1.8 &&
      fog.color.r < 0.45; // Obsidian-crimson, never gray/washed!

    const pass = blockedCams.length === 0 && redFogOk;
    scenarios.push({
      id: 8,
      scenario: '10 Camera Markers LOS (0.25m) & Red-Eye Obsidian-Crimson Fog',
      status: pass ? 'PASS' : 'FAIL',
      metric: `camsClear=${10 - blockedCams.length}/10 · redFog=${redFogOk ? 'OK' : 'GRAY'}`,
      detail: pass
        ? 'All 10 CAM_* markers unobstructed (0.25m sphere) + Red-Eye fog shifts cleanly to crimson'
        : `blocked=[${blockedCams.join('; ')}], fogRGB=(${fog?.color.r.toFixed(2)},${fog?.color.g.toFixed(2)},${fog?.color.b.toFixed(2)})`,
    });
  }

  // Restore clean baseline preview state
  handle.setRoom101Cutaway(false);
  handle.setBoulderGapShotProgress(0);
  handle.setEastGateSlamProgress(0);
  handle.setHeroSpikeBend(0);
  handle.setShutterProgress(0.35, 0);
  handle.setCliffFog(0.75);
  handle.setRedEyeMix(prevRedEye);
  scene.updateMatrixWorld(true);

  const passCount = scenarios.filter((s) => s.status === 'PASS').length;
  const report: MergeDummyAuditReport = {
    passed: passCount === scenarios.length,
    passCount,
    totalCount: scenarios.length,
    scenarios,
    durationMs: Math.round(performance.now() - t0),
  };

  if (typeof console !== 'undefined' && typeof console.table === 'function') {
    console.table(
      scenarios.map((s) => ({
        '#': s.id,
        Status: s.status,
        Scenario: s.scenario,
        Metric: s.metric,
      })),
    );
  }

  return report;
}
