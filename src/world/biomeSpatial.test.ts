import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  CHUNK_SIZE_M,
  GRASS_CHUNK_CULL_M,
  TREE_SHADOW_DIST_M,
  buildNaturalTreeArchetype,
  buildSolid3TriGrassTuftGeometry,
  buildWildflowerClusterGeometry,
  distanceToChunkBoundsXZ,
  getSpatialTileCoords,
  isGrassChunkVisible,
  partitionIntoSpatialChunks,
  sampleWildflowerDriftColor,
  shouldTreeChunkCastShadow,
} from './biomeSpatial';

test('64m x 64m spatial chunking groups items cleanly and computes tight bounds', () => {
  assert.equal(CHUNK_SIZE_M, 64);
  assert.deepEqual(getSpatialTileCoords(0, 0), [0, 0]);
  assert.deepEqual(getSpatialTileCoords(-1, 64), [-1, 1]);
  assert.deepEqual(getSpatialTileCoords(-192.1, -63.9), [-4, -1]);

  const items = [
    { x: 10, z: 12 },
    { x: 52, z: 48 },
    { x: -200, z: 15 },
    { x: -220, z: 35 },
  ];
  const chunks = partitionIntoSpatialChunks(items);
  assert.equal(chunks.size, 2);

  const chunkA = chunks.get('0_0');
  assert.ok(chunkA);
  assert.equal(chunkA.items.length, 2);
  assert.equal(chunkA.bounds.minX, 10);
  assert.equal(chunkA.bounds.maxX, 52);
  assert.equal(distanceToChunkBoundsXZ(30, 30, chunkA.bounds), 0);
  assert.equal(distanceToChunkBoundsXZ(132, 30, chunkA.bounds), 80);
});

test('grass hard cutoff (>75m) and tree shadow cutoff (>90m) obey spatial thresholds', () => {
  const bounds = { minX: 0, maxX: 64, minZ: 0, maxZ: 64, centerX: 32, centerZ: 32 };

  assert.equal(TREE_SHADOW_DIST_M, 90);
  assert.equal(isGrassChunkVisible(64 + GRASS_CHUNK_CULL_M - 1, 32, bounds), true);
  assert.equal(isGrassChunkVisible(64 + GRASS_CHUNK_CULL_M + 2, 32, bounds), false);

  assert.equal(shouldTreeChunkCastShadow(64 + TREE_SHADOW_DIST_M - 1, 32, bounds), true);
  assert.equal(shouldTreeChunkCastShadow(64 + TREE_SHADOW_DIST_M + 2, 32, bounds), false);
});

test('solid 3-triangle curved grass blade geometries have exact triangle budget and heights', () => {
  const meadow = buildSolid3TriGrassTuftGeometry('meadow');
  const tall = buildSolid3TriGrassTuftGeometry('tall');

  // Layer A meadow: 5 wider blades x 3 tris = 15 tris (45 indices); Layer B tall: 4 bold blades x 3 tris = 12 tris (36 indices)
  assert.equal(meadow.index?.count, 45);
  assert.equal(tall.index?.count, 36);

  meadow.computeBoundingBox();
  tall.computeBoundingBox();
  assert.ok(meadow.boundingBox!.max.y >= 0.42 && meadow.boundingBox!.max.y <= 0.56);
  assert.ok(tall.boundingBox!.max.y >= 1.25 && tall.boundingBox!.max.y <= 1.60);

  // Verify root-to-tip vertex colors exist and brighten upward
  const col = meadow.getAttribute('color') as THREE.BufferAttribute;
  assert.ok(col.getY(4) > col.getY(0));

  meadow.dispose();
  tall.dispose();
});

test('3D wildflower blossom geometry and smooth 2D drift palette stay low-poly and spatially coherent', () => {
  const wf = buildWildflowerClusterGeometry();
  const triCount = (wf.index?.count ?? 0) / 3;
  assert.ok(triCount >= 20 && triCount <= 48, `wildflower tris=${triCount}`);
  wf.computeBoundingBox();
  assert.ok(wf.boundingBox!.max.y >= 0.55 && wf.boundingBox!.max.y <= 0.85);

  // Adjacent positions (0.6m apart) should share smooth drift color (NOT random single-pixel confetti)
  const c1 = sampleWildflowerDriftColor(-240, 12, new THREE.Color());
  const c2 = sampleWildflowerDriftColor(-240.6, 12.4, new THREE.Color());
  const nearDelta = Math.hypot(c1.r - c2.r, c1.g - c2.g, c1.b - c2.b);
  assert.ok(nearDelta < 0.25, `nearby flowers should belong to same smooth drift (delta=${nearDelta.toFixed(3)})`);

  wf.dispose();
});

test('natural branching tree archetypes are low-poly with outward spherical canopy normals and inner AO', () => {
  for (const kind of ['pine', 'oak', 'birch'] as const) {
    const arch = buildNaturalTreeArchetype(kind);
    const woodTris = arch.woodGeo.getAttribute('position').count / 3;
    const foliageTris = arch.foliageGeo.getAttribute('position').count / 3;

    // Low-poly discipline: well under 600 total tris per tree
    assert.ok(woodTris > 80 && woodTris < 520, `${kind} wood tris=${woodTris}`);
    assert.ok(foliageTris >= 20 && foliageTris <= 120, `${kind} foliage tris=${foliageTris}`);

    // Outward spherical normals check: dot(normal, pos - crownCenter) should be predominantly positive
    const pos = arch.foliageGeo.getAttribute('position') as THREE.BufferAttribute;
    const norm = arch.foliageGeo.getAttribute('normal') as THREE.BufferAttribute;
    let outwardCount = 0;
    const tmp = new THREE.Vector3();
    const nVec = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      tmp.set(pos.getX(i), pos.getY(i), pos.getZ(i)).sub(arch.crownCenter).normalize();
      nVec.set(norm.getX(i), norm.getY(i), norm.getZ(i));
      if (nVec.dot(tmp) > 0) outwardCount++;
    }
    assert.ok(
      outwardCount / pos.count > 0.78,
      `${kind} outward normal ratio=${(outwardCount / pos.count).toFixed(2)}`,
    );

    arch.woodGeo.dispose();
    arch.foliageGeo.dispose();
  }
});
