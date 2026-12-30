import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { getMoodSunDir } from '../engine/skyLighting';
import {
  EAST_ROAD_END_X,
  TOWN_APOTHEM,
  getGroundY,
  getOctagonApothemDist,
  getWestRoadZ,
} from '../engine/spatialLock';
import { TELEPORT_BOOKMARKS } from '../types/world';
import { getEastRoadZ } from './roadProfile';
import {
  WEST_WHEAT_MAX_X,
  WEST_WHEAT_MIN_X,
  buildGoldenWheatTuftGeometry,
  isInsideWestWheatField,
} from './wheatFieldBuilder';

/**
 * Minimal headless DOM shim so @dgreenheck/ez-tree's top-level TextureLoader.load()
 * can initialize cleanly inside Node unit tests without throwing ReferenceError.
 */
function ensureHeadlessDomForEzTree(): void {
  const g = globalThis as unknown as Record<string, unknown>;
  if (!g.document) {
    g.document = {
      createElementNS(_ns: string, tag: string) {
        if (tag === 'img') {
          return {
            addEventListener() {},
            removeEventListener() {},
            set src(_v: string) {},
            width: 1,
            height: 1,
          };
        }
        return {
          width: 1,
          height: 1,
          getContext() {
            return null;
          },
        };
      },
    };
  }
  if (!g.Image) {
    g.Image = class {
      width = 1;
      height = 1;
      addEventListener() {}
      removeEventListener() {}
    };
  }
}

test('Pass 5.2: all 5 @dgreenheck/ez-tree archetypes build with realistic heights, spherical normals & vertex AO', async () => {
  ensureHeadlessDomForEzTree();
  const { EZ_TREE_ARCHETYPE_IDS, buildAllEzTreeArchetypes } = await import(
    './ezTreeArchetypes'
  );
  const archetypes = buildAllEzTreeArchetypes();
  assert.equal(EZ_TREE_ARCHETYPE_IDS.length, 5);

  for (const id of EZ_TREE_ARCHETYPE_IDS) {
    const arch = archetypes[id];
    assert.ok(arch, `Missing archetype ${id}`);
    assert.ok(
      arch.heightM >= 12.0 && arch.heightM <= 18.0,
      `Archetype ${id} height ${arch.heightM}m outside 12..18m`,
    );
    assert.ok(
      arch.woodTriangles > 100 && arch.woodTriangles < 9000,
      `Archetype ${id} woodTriangles=${arch.woodTriangles} out of medium-poly budget`,
    );
    assert.ok(
      arch.foliageTriangles > 150 && arch.foliageTriangles < 9000,
      `Archetype ${id} foliageTriangles=${arch.foliageTriangles} out of medium-poly budget`,
    );

    const leafColors = arch.foliageGeo.getAttribute('color') as
      | THREE.BufferAttribute
      | undefined;
    const leafNormals = arch.foliageGeo.getAttribute('normal') as
      | THREE.BufferAttribute
      | undefined;
    assert.ok(leafColors && leafColors.count > 0, `Archetype ${id} missing vertex AO color`);
    assert.ok(leafNormals && leafNormals.count > 0, `Archetype ${id} missing spherical normals`);

    // Verify inner-crown vertex AO has genuine tonal spread (darker interior, brighter sunlit tips)
    let minC = Infinity;
    let maxC = -Infinity;
    for (let i = 0; i < leafColors.count; i++) {
      const lum = (leafColors.getX(i) + leafColors.getY(i) + leafColors.getZ(i)) / 3;
      if (lum < minC) minC = lum;
      if (lum > maxC) maxC = lum;
    }
    assert.ok(
      maxC - minC > 0.12,
      `Archetype ${id} vertex AO spread too flat (${(maxC - minC).toFixed(3)})`,
    );

    arch.woodGeo.dispose();
    arch.foliageGeo.dispose();
  }
});

test('Pass 5.2: West Golden Wheat Field sits strictly on LEFT (-Z) side of West Approach with ±5m road clearance', () => {
  // Center of the LEFT (-Z) crop plot must be inside
  const midX = (WEST_WHEAT_MIN_X + WEST_WHEAT_MAX_X) * 0.5;
  const midRoadZ = getWestRoadZ(midX);
  assert.equal(isInsideWestWheatField(midX, midRoadZ - 18.0), true);

  // Right (+Z) side of road must NEVER be inside the West wheat field
  assert.equal(isInsideWestWheatField(midX, midRoadZ + 18.0), false);

  // Strictly clear of ±5.0m West Approach road corridor
  for (let x = WEST_WHEAT_MIN_X; x <= WEST_WHEAT_MAX_X; x += 6) {
    const rz = getWestRoadZ(x);
    for (let dz = -5.0; dz <= 5.0; dz += 1.0) {
      assert.equal(
        isInsideWestWheatField(x, rz + dz),
        false,
        `Wheat leaked onto road at x=${x}, dz=${dz}`,
      );
    }
  }

  // Strictly outside fortress wall outer masonry
  assert.equal(
    isInsideWestWheatField(-TOWN_APOTHEM + 2, -20),
    false,
    'Wheat must stay outside octagonal wall',
  );
  assert.ok(getOctagonApothemDist(midX, midRoadZ - 18.0) > TOWN_APOTHEM + 5.5);

  // Solid zero-alphaTest golden wheat geometry validation
  const wheatGeo = buildGoldenWheatTuftGeometry();
  const pos = wheatGeo.getAttribute('position') as THREE.BufferAttribute;
  const uv = wheatGeo.getAttribute('uv') as THREE.BufferAttribute;
  const col = wheatGeo.getAttribute('color') as THREE.BufferAttribute;
  assert.ok(pos.count >= 24 && wheatGeo.index && wheatGeo.index.count >= 60);
  assert.ok(uv.count === pos.count && col.count === pos.count);
  wheatGeo.dispose();
});

test('Pass 5.2: Sunset Exit solar disc aims along +X East Escape sightline at ~8 deg elevation', () => {
  const dir = getMoodSunDir('sunset');
  const vec = new THREE.Vector3(...dir).normalize();
  assert.ok(vec.x > 0.95, `Sunset sun must point +X East (got x=${vec.x.toFixed(3)})`);
  const elevDeg = (Math.asin(vec.y) * 180) / Math.PI;
  assert.ok(
    elevDeg >= 7.0 && elevDeg <= 9.5,
    `Sunset elevation ${elevDeg.toFixed(2)}° outside 7°..9.5° target`,
  );
});

test('Pass 5.2: East Escape horizon sculpts rolling foothills, valley river basin & alpine sunset saddle', () => {
  assert.ok(EAST_ROAD_END_X >= 1060, `EAST_ROAD_END_X=${EAST_ROAD_END_X} too short`);

  // Highway bed remains smoothly traversable and well above the y=-6.2m distant valley river
  for (let x = 180; x <= 1040; x += 40) {
    const rz = getEastRoadZ(x);
    const ry = getGroundY(x, rz);
    assert.ok(
      ry > -2.5 && ry < 3.5,
      `East roadbed elevation out of bounds at x=${x}: y=${ry.toFixed(2)}m`,
    );
  }

  // Band 2 valley river channel dips below y = -8.0m off-highway so the y = -6.2m river shines cleanly
  const valleyRiverBed = getGroundY(795 + Math.sin(180 * 0.0082) * 44 + Math.cos(180 * 0.019) * 16, 180);
  assert.ok(
    valleyRiverBed < -7.5,
    `Band 2 East valley river channel bed too high: ${valleyRiverBed.toFixed(2)}m`,
  );

  // Band 3 distant alpine flanking snow peaks rise tall (> 140m) while central sunset saddle stays below 8 deg sun
  const saddleY = getGroundY(1480, 0);
  const northFlankPeakY = getGroundY(1480, -480);
  const southFlankPeakY = getGroundY(1480, 480);
  assert.ok(saddleY > 30 && saddleY < 98, `East sunset saddle y=${saddleY.toFixed(1)}m out of range`);
  assert.ok(
    northFlankPeakY > 135 && southFlankPeakY > 135,
    `East flanking alpine peaks too low (N=${northFlankPeakY.toFixed(1)}m, S=${southFlankPeakY.toFixed(1)}m)`,
  );
});

test('Pass 5.2: Bookmarks include East Escape Vista and Ground-Floor Hero Inn Room 101', () => {
  const eastVista = TELEPORT_BOOKMARKS.find((b) => b.id === 'east_escape_vista');
  assert.ok(eastVista, 'Missing east_escape_vista bookmark');
  assert.ok(eastVista.lookAt[0] > eastVista.position[0] + 100);

  const room101 = TELEPORT_BOOKMARKS.find((b) => b.id === 'hero_inn_room101');
  assert.ok(room101, 'Missing hero_inn_room101 bookmark');
  assert.ok(
    room101.position[1] < 3.0,
    `Room 101 bookmark must be on Ground Floor (got y=${room101.position[1]})`,
  );
});

test('Final .glb Freeze: South Cliff Ambush Anchors are grounded behind South Wall facing HERO_SOUTH_HORN_RIG', async () => {
  const { SOUTH_CLIFF_AMBUSH_ANCHOR_NAMES, getSouthCliffAmbushAnchorSpecs } =
    await import('./hornRigBuilder');
  const specs = getSouthCliffAmbushAnchorSpecs();
  assert.equal(specs.length, 3);
  assert.deepEqual(
    specs.map((s) => s.name),
    [...SOUTH_CLIFF_AMBUSH_ANCHOR_NAMES],
  );

  const leader = specs.find((s) => s.name === 'ANCHOR_AMBUSH_LEADER')!;
  const left = specs.find((s) => s.name === 'ANCHOR_AMBUSH_L')!;
  const right = specs.find((s) => s.name === 'ANCHOR_AMBUSH_R')!;

  for (const spec of specs) {
    const [x, y, z] = spec.position;
    // Behind South Wall (z > 160m) and safely north of the steep canyon rim drop (z <= 170.5m)
    assert.ok(z > TOWN_APOTHEM + 4.0 && z <= 170.5, `${spec.name} z=${z} off South Cliff ledge`);
    // Snapped strictly to analytical getGroundY(x, z)
    const groundY = getGroundY(x, z);
    assert.ok(
      Math.abs(y - groundY) < 1e-6,
      `${spec.name} y=${y} does not match getGroundY=${groundY}`,
    );
    // Forward direction (+Z rotated by yawRad) faces HERO_SOUTH_HORN_RIG
    const fwd = new THREE.Vector3(Math.sin(spec.yawRad), 0, Math.cos(spec.yawRad)).normalize();
    const toHorn = new THREE.Vector3(
      spec.target[0] - x,
      0,
      spec.target[2] - z,
    ).normalize();
    assert.ok(
      fwd.dot(toHorn) > 0.96,
      `${spec.name} not facing HERO_SOUTH_HORN_RIG (dot=${fwd.dot(toHorn).toFixed(3)})`,
    );
  }

  // Left and right flanks offset ~3.2m laterally from leader
  const distL = Math.hypot(
    left.position[0] - leader.position[0],
    left.position[2] - leader.position[2],
  );
  const distR = Math.hypot(
    right.position[0] - leader.position[0],
    right.position[2] - leader.position[2],
  );
  assert.ok(distL >= 3.0 && distL <= 3.4, `Left flank offset ${distL.toFixed(2)}m outside ~3.2m`);
  assert.ok(distR >= 3.0 && distR <= 3.4, `Right flank offset ${distR.toFixed(2)}m outside ~3.2m`);
});

test('Final .glb Freeze: Room 101 carved opening is 1.53m with exact 1.35m clear jamb width & 1.33m non-overlapping leaf', async () => {
  const { ROOM101_DOOR_SPEC } = await import('./heroInnBuilder');
  assert.equal(ROOM101_DOOR_SPEC.carvedZ0, 0.56);
  assert.equal(ROOM101_DOOR_SPEC.carvedZ1, 2.09);
  const carvedW = Number(
    (ROOM101_DOOR_SPEC.carvedZ1 - ROOM101_DOOR_SPEC.carvedZ0).toFixed(4),
  );
  assert.equal(carvedW, 1.53);

  const innerNorthJamb = Number(
    (ROOM101_DOOR_SPEC.carvedZ0 + ROOM101_DOOR_SPEC.jambThicknessM).toFixed(4),
  );
  const innerSouthJamb = Number(
    (ROOM101_DOOR_SPEC.carvedZ1 - ROOM101_DOOR_SPEC.jambThicknessM).toFixed(4),
  );
  const clearWidth = Number((innerSouthJamb - innerNorthJamb).toFixed(4));
  assert.equal(clearWidth, 1.35);
  assert.equal(ROOM101_DOOR_SPEC.clearWidthM, 1.35);

  // 1.33m door leaf sits strictly inside [innerNorthJamb, innerSouthJamb] when closed (zero jamb overlap)
  assert.equal(ROOM101_DOOR_SPEC.leafWidthM, 1.33);
  const leafZ0 = ROOM101_DOOR_SPEC.hingeZ;
  const leafZ1 = Number((ROOM101_DOOR_SPEC.hingeZ + ROOM101_DOOR_SPEC.leafWidthM).toFixed(4));
  assert.ok(
    leafZ0 > innerNorthJamb && leafZ1 < innerSouthJamb,
    `Door leaf [${leafZ0}, ${leafZ1}] overlaps jambs [${innerNorthJamb}, ${innerSouthJamb}]`,
  );
});

test('Final .glb Freeze: buildAnchorsManifest exports all ANCHOR_* and required landmark nodes with world transforms', async () => {
  const { buildAnchorsManifest, REQUIRED_MANIFEST_NODE_NAMES } = await import(
    '../engine/exporter'
  );
  const scene = new THREE.Scene();
  const parent = new THREE.Group();
  parent.position.set(10, 2, -5);
  parent.rotation.y = Math.PI * 0.5;
  scene.add(parent);

  const anchorA = new THREE.Group();
  anchorA.name = 'ANCHOR_AMBUSH_LEADER';
  anchorA.position.set(0, 0, 4);
  const debugRing = new THREE.Mesh(
    new THREE.RingGeometry(0.4, 0.5, 8),
    new THREE.MeshBasicMaterial(),
  );
  debugRing.name = 'ANCHOR_AMBUSH_LEADER_DEBUG_RING';
  debugRing.userData.excludeFromGlbExport = true;
  anchorA.add(debugRing);
  const childMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.2, 0.2, 0.2),
    new THREE.MeshBasicMaterial(),
  );
  childMesh.name = 'ANCHOR_AMBUSH_LEADER_MESH_0';
  anchorA.add(childMesh);
  parent.add(anchorA);

  for (const reqName of REQUIRED_MANIFEST_NODE_NAMES) {
    const g = new THREE.Group();
    g.name = reqName;
    g.position.set(1, 0, 2);
    scene.add(g);
  }

  const manifest = buildAnchorsManifest(scene);
  assert.ok(manifest.anchors.ANCHOR_AMBUSH_LEADER);
  assert.equal(manifest.anchors.ANCHOR_AMBUSH_LEADER_DEBUG_RING, undefined);
  assert.equal(manifest.anchors.ANCHOR_AMBUSH_LEADER_MESH_0, undefined);
  // Local (0,0,4) rotated +90 deg around Y inside parent at (10,2,-5) -> world (14, 2, -5)
  assert.deepEqual(manifest.anchors.ANCHOR_AMBUSH_LEADER.position, [14, 2, -5]);
  assert.ok(
    Math.abs(manifest.anchors.ANCHOR_AMBUSH_LEADER.yawRad - Math.PI * 0.5) < 1e-4,
  );
  for (const reqName of REQUIRED_MANIFEST_NODE_NAMES) {
    assert.ok(manifest.anchors[reqName], `Missing manifest entry for ${reqName}`);
    assert.equal(manifest.anchors[reqName].quaternion.length, 4);
  }
});
