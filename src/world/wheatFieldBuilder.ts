import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { WorldMaterialBank } from '../engine/materials';
import { createPRNG, fbm2D } from '../engine/prng';
import {
  EAST_ROAD_END_X,
  EAST_ROAD_START_X,
  TOWN_APOTHEM,
  getGroundY,
  getOctagonApothemDist,
  getWestRoadZ,
} from '../engine/spatialLock';
import {
  buildWildflowerClusterGeometry,
  partitionIntoSpatialChunks,
  sampleWildflowerDriftColor,
  type SpatialChunkBounds,
} from './biomeSpatial';
import { getEastRoadZ } from './roadProfile';

/**
 * Pass 5.2 — Golden Swaying Wheat / Barley Field & Rustic Farm Border
 *
 * Facing East (+X) along the West Approach road toward the West Gatehouse:
 *   - LEFT side = North (-Z) expanse between the forest edge and the West Fortress Wall apron.
 *   - Strictly leaves a clear ±5.0m West Approach road corridor (fence sits at roadZ - 5.4m).
 *   - Solid 3-5 triangle curved tapered stalks topped with plump golden-amber grain heads
 *     inside 64m × 64m frustum-culled GPU InstancedMesh chunks (ZERO alphaTest overdraw,
 *     castShadow = false, userData.forceVisibleOnGlbExport = true).
 *   - Framed with low weathered timber split-rail fences, a rustic stone border wall patch,
 *     4 tied cylindrical straw hay bales, and wildflower clusters tucked along the fence posts.
 */

export const WEST_WHEAT_MIN_X = -286;
export const WEST_WHEAT_MAX_X = -168;
export const WEST_WHEAT_ROAD_MARGIN = 5.4;
export const WEST_WHEAT_DEPTH_Z = 54.0;

export interface WheatFieldStats {
  wheatCount: number;
  westWheatCount: number;
  eastWheatCount: number;
  wheatChunkCount: number;
  hayBaleCount: number;
  fencePostCount: number;
  roadViolationCount: number;
}

export interface WheatFieldBuildResult {
  wheatGroup: THREE.Group;
  dynamicDistanceChunks: Array<{ mesh: THREE.InstancedMesh; bounds: SpatialChunkBounds }>;
  stats: WheatFieldStats;
}

/**
 * Pure spatial predicate: true when (x, z) lies inside the dedicated Golden Wheat Field
 * on the LEFT (-Z) side of the West Approach road.
 * Used by outerBiomeBuilder to keep trees & dense woodland shrubs out of the sunny crop plot!
 */
export function isInsideWestWheatField(x: number, z: number, extraPad = 0): boolean {
  if (x < WEST_WHEAT_MIN_X - extraPad || x > WEST_WHEAT_MAX_X + extraPad) return false;
  const roadZ = getWestRoadZ(x);
  const southEdge = roadZ - WEST_WHEAT_ROAD_MARGIN + extraPad;
  // Natural undulating northern forest-line edge (so the wheat plot feels hand-cleared, never a rigid box)
  const northEdgeWave = Math.sin(x * 0.042 + 0.7) * 6.5 + Math.cos(x * 0.021) * 4.0;
  const northEdge = roadZ - WEST_WHEAT_DEPTH_Z + northEdgeWave - extraPad;
  if (z > southEdge || z < northEdge) return false;

  // Stay cleanly outside the octagonal fortress outer masonry
  const octDist = getOctagonApothemDist(x, z);
  if (octDist < TOWN_APOTHEM + 5.5 - extraPad) return false;
  return true;
}

/**
 * SOLID 4-Triangle Curved Golden Wheat Stalk Cluster (ZERO alphaTest overdraw!).
 * Each stalk uses a 3-tri tapered straw culm + a 2-tri plump diamond golden-amber grain ear
 * curving gently under its own weight (5 tris per stalk × 4 staggered stalks = 20 tris/tuft!).
 * - `uv.y` encodes normalized height (0..1) for rolling wind sway + 55m-75m smooth taper.
 * - `uv.x` encodes stalk (0.0) vs. golden grain head (1.0) for backlit amber glow!
 */
export function buildGoldenWheatTuftGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  // Rich sunlit barley/wheat straw gradient (warm ochre base -> golden stalk -> honey-amber head)
  const cRoot = new THREE.Color('#5a4618');
  const cMid = new THREE.Color('#c89c36');
  const cHeadBase = new THREE.Color('#e3b43e');
  const cHeadTip = new THREE.Color('#f7d262');

  const stalks = [
    { ang: 0.25, h: 1.18, w: 0.068, arch: 0.34, ox: 0.0, oz: 0.0 },
    { ang: 1.82, h: 1.06, w: 0.064, arch: 0.30, ox: 0.14, oz: 0.09 },
    { ang: 3.38, h: 1.14, w: 0.066, arch: 0.33, ox: -0.13, oz: 0.11 },
    { ang: 4.95, h: 1.02, w: 0.062, arch: 0.28, ox: -0.05, oz: -0.14 },
  ];

  let vCursor = 0;
  for (const s of stalks) {
    const cos = Math.cos(s.ang);
    const sin = Math.sin(s.ang);
    const tx = -sin;
    const tz = cos;

    // 1. Lower-to-mid golden straw culm (3 triangles)
    const w0 = s.w * 0.45;
    const w1 = s.w * 0.32;
    const midY = s.h * 0.56;
    const midA = s.arch * 0.34;
    const midX = s.ox + cos * midA;
    const midZ = s.oz + sin * midA;

    const neckY = s.h * 0.76;
    const neckA = s.arch * 0.66;
    const neckX = s.ox + cos * neckA;
    const neckZ = s.oz + sin * neckA;

    // Base (row 0)
    positions.push(s.ox - tx * w0, 0, s.oz - tz * w0);
    normals.push(cos * 0.22, 0.96, sin * 0.22);
    uvs.push(0.0, 0.0);
    colors.push(cRoot.r, cRoot.g, cRoot.b);

    positions.push(s.ox + tx * w0, 0, s.oz + tz * w0);
    normals.push(cos * 0.22, 0.96, sin * 0.22);
    uvs.push(0.0, 0.0);
    colors.push(cRoot.r, cRoot.g, cRoot.b);

    // Mid stalk (row 1)
    positions.push(midX - tx * w1, midY, midZ - tz * w1);
    normals.push(cos * 0.32, 0.92, sin * 0.32);
    uvs.push(0.18, 0.56);
    colors.push(cMid.r, cMid.g, cMid.b);

    positions.push(midX + tx * w1, midY, midZ + tz * w1);
    normals.push(cos * 0.32, 0.92, sin * 0.32);
    uvs.push(0.18, 0.56);
    colors.push(cMid.r, cMid.g, cMid.b);

    // Neck of wheat ear (row 2)
    positions.push(neckX, neckY, neckZ);
    normals.push(cos * 0.38, 0.90, sin * 0.38);
    uvs.push(0.75, 0.76);
    colors.push(cHeadBase.r, cHeadBase.g, cHeadBase.b);

    indices.push(vCursor + 0, vCursor + 1, vCursor + 2);
    indices.push(vCursor + 1, vCursor + 3, vCursor + 2);
    indices.push(vCursor + 2, vCursor + 3, vCursor + 4);
    vCursor += 5;

    // 2. Plump drooping golden grain head (2-triangle diamond ear, uv.x = 1.0)
    const earMidY = s.h * 0.92;
    const earMidA = s.arch * 0.88;
    const earMidX = s.ox + cos * earMidA;
    const earMidZ = s.oz + sin * earMidA;
    const earW = s.w * 1.15;

    const tipX = s.ox + cos * (s.arch * 1.12);
    const tipY = s.h * 0.97; // Slight heavy grain-head droop!
    const tipZ = s.oz + sin * (s.arch * 1.12);

    const earBaseIdx = vCursor - 1; // Reuse neck vertex!
    positions.push(earMidX - tx * earW, earMidY, earMidZ - tz * earW);
    normals.push(cos * 0.45, 0.86, sin * 0.45);
    uvs.push(1.0, 0.92);
    colors.push(cHeadBase.r, cHeadBase.g, cHeadBase.b);

    positions.push(earMidX + tx * earW, earMidY, earMidZ + tz * earW);
    normals.push(cos * 0.45, 0.86, sin * 0.45);
    uvs.push(1.0, 0.92);
    colors.push(cHeadBase.r, cHeadBase.g, cHeadBase.b);

    positions.push(tipX, tipY, tipZ);
    normals.push(cos * 0.55, 0.80, sin * 0.55);
    uvs.push(1.0, 1.0);
    colors.push(cHeadTip.r, cHeadTip.g, cHeadTip.b);

    indices.push(earBaseIdx, vCursor + 0, vCursor + 1);
    indices.push(vCursor + 0, vCursor + 2, vCursor + 1);
    vCursor += 3;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function normalizeForMerge(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  if (!g.getAttribute('uv')) {
    const count = g.getAttribute('position').count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv') {
      g.deleteAttribute(key);
    }
  }
  return g;
}

interface WheatPlacement {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  ry: number;
  tint: number;
}

/**
 * Builds the entire Pass 5.2 Golden Swaying Wheat Field on the LEFT (-Z) side of the West Approach
 * road + sunlit East Escape wheat accents + rustic timber split-rail fences, stone border wall patch,
 * 4 tied straw hay bales, and wildflower fence-post tufts!
 */
export function buildWheatFieldAndFarmBorder(
  materials: WorldMaterialBank,
): WheatFieldBuildResult {
  const wheatGroup = new THREE.Group();
  wheatGroup.name = 'WEST_GOLDEN_WHEAT_FIELD';

  const rand = createPRNG(52881);
  const placements: WheatPlacement[] = [];
  let westWheatCount = 0;
  let eastWheatCount = 0;
  let roadViolationCount = 0;

  // 1. Dense Golden Wheat / Barley Sea on LEFT (-Z) side of West Approach Road (x = -286..-168)
  const MAX_WEST_WHEAT = 8600;
  let attempts = 0;
  while (westWheatCount < MAX_WEST_WHEAT && attempts < 24000) {
    attempts++;
    const x = WEST_WHEAT_MIN_X + rand() * (WEST_WHEAT_MAX_X - WEST_WHEAT_MIN_X);
    const roadZ = getWestRoadZ(x);
    // Slight density bias toward the road fence so foreground looks irresistibly lush!
    const distFromFence = Math.pow(rand(), 0.86) * (WEST_WHEAT_DEPTH_Z - WEST_WHEAT_ROAD_MARGIN);
    const z = roadZ - (WEST_WHEAT_ROAD_MARGIN + 0.55 + distFromFence);

    if (!isInsideWestWheatField(x, z, -0.35)) continue;
    if (Math.abs(z - roadZ) < 5.1) {
      roadViolationCount++;
      continue;
    }

    const y = getGroundY(x, z);
    if (y < -4.0 || y > 24.0) continue;

    // Gentle organic farm-row furrow rhythm + wind-swept golden variation
    const patch = fbm2D(x * 0.045, z * 0.045, 2, 5219);
    const s = 0.88 + rand() * 0.44 + patch * 0.14;
    placements.push({
      x,
      y: y - 0.04,
      z,
      sx: s * (0.95 + rand() * 0.28),
      sy: s * (0.88 + rand() * 0.34),
      sz: s * (0.95 + rand() * 0.28),
      ry: rand() * Math.PI * 2,
      tint: 0.84 + patch * 0.24 + (rand() - 0.5) * 0.10,
    });
    westWheatCount++;
  }

  // 2. Scattered Sunlit Golden Wheat Patches flanking the East Escape Highway (Kino's Journey ending road!)
  const MAX_EAST_WHEAT = 1600;
  attempts = 0;
  while (eastWheatCount < MAX_EAST_WHEAT && attempts < 7000) {
    attempts++;
    const x = EAST_ROAD_START_X + 26 + rand() * (Math.min(EAST_ROAD_END_X, 540) - (EAST_ROAD_START_X + 26));
    const roadZ = getEastRoadZ(x);
    const side = rand() < 0.55 ? -1 : 1;
    const z = roadZ + side * (6.2 + Math.pow(rand(), 1.2) * 28.0);
    // Cluster into organic golden field drifts rather than uniform carpet
    const drift = fbm2D(x * 0.018 + 3.4, z * 0.022 - 1.9, 2, 8317);
    if (drift < 0.46) continue;

    const octDist = getOctagonApothemDist(x, z);
    if (octDist < TOWN_APOTHEM + 8.0) continue;

    const y = getGroundY(x, z);
    if (y < -4.0 || y > 20.0) continue;

    const s = 0.85 + rand() * 0.42;
    placements.push({
      x,
      y: y - 0.04,
      z,
      sx: s,
      sy: s * (0.86 + rand() * 0.30),
      sz: s,
      ry: rand() * Math.PI * 2,
      tint: 0.86 + drift * 0.20,
    });
    eastWheatCount++;
  }

  // 3. Partition into 64m × 64m Frustum-Culled GPU InstancedMesh Chunks
  const wheatGeo = buildGoldenWheatTuftGeometry();
  const wheatChunksGroup = new THREE.Group();
  wheatChunksGroup.name = 'GOLDEN_WHEAT_64M_CHUNKS';
  wheatGroup.add(wheatChunksGroup);

  const dynamicDistanceChunks: Array<{
    mesh: THREE.InstancedMesh;
    bounds: SpatialChunkBounds;
  }> = [];

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const chunks = partitionIntoSpatialChunks(placements);

  for (const chunk of chunks.values()) {
    const mesh = new THREE.InstancedMesh(
      wheatGeo,
      materials.goldenWheat,
      chunk.items.length,
    );
    mesh.name = `WHEAT_CHUNK_${chunk.key}`;
    mesh.castShadow = false; // Zero shadow cost for 60fps integrated GPU!
    mesh.receiveShadow = true;
    mesh.frustumCulled = true;
    mesh.userData.forceVisibleOnGlbExport = true;

    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < chunk.items.length; i++) {
      const p = chunk.items[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.ry, 0);
      dummy.scale.set(p.sx, p.sy, p.sz);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);

      // Subtle warm golden-to-ripened-amber field tone variation
      color.setRGB(
        Math.min(1.15, p.tint * 1.04),
        Math.min(1.10, p.tint * 0.96),
        Math.min(0.96, p.tint * 0.72),
      );
      mesh.setColorAt(i, color);
      if (p.y < minY) minY = p.y;
      if (p.y + 1.45 * p.sy > maxY) maxY = p.y + 1.45 * p.sy;
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

    const box = new THREE.Box3(
      new THREE.Vector3(chunk.bounds.minX - 0.6, minY - 0.2, chunk.bounds.minZ - 0.6),
      new THREE.Vector3(chunk.bounds.maxX + 0.6, maxY + 0.5, chunk.bounds.maxZ + 0.6),
    );
    mesh.boundingBox = box;
    mesh.boundingSphere = new THREE.Sphere();
    box.getBoundingSphere(mesh.boundingSphere);

    wheatChunksGroup.add(mesh);
    dynamicDistanceChunks.push({ mesh, bounds: chunk.bounds });
  }

  // 4. Low Weathered Timber Split-Rail Fence hugging the road edge & west return (1 merged draw call!)
  const fenceParts: THREE.BufferGeometry[] = [];
  const fencePostCoords: Array<{ x: number; y: number; z: number }> = [];

  // Roadside split-rail line along z = getWestRoadZ(x) - 5.35m from x = -282m to x = -194m
  // (Leaving a charming open farm-cart gap near x = -234..-228 for natural rural storytelling!)
  const addFenceChain = (pts: Array<[number, number]>) => {
    const postGeo = new RoundedBoxGeometry(0.15, 1.24, 0.15, 1, 0.02);
    for (let i = 0; i < pts.length; i++) {
      const [px, pz] = pts[i];
      const py = getGroundY(px, pz);
      fencePostCoords.push({ x: px, y: py, z: pz });

      const pInst = normalizeForMerge(postGeo);
      const leanX = (rand() - 0.5) * 0.07;
      const leanZ = (rand() - 0.5) * 0.07;
      pInst.applyMatrix4(
        new THREE.Matrix4().compose(
          new THREE.Vector3(px, py + 0.44, pz),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(leanX, rand() * 0.3, leanZ)),
          new THREE.Vector3(1, 0.92 + rand() * 0.16, 1),
        ),
      );
      fenceParts.push(pInst);

      if (i < pts.length - 1) {
        const [nx, nz] = pts[i + 1];
        const ny = getGroundY(nx, nz);
        const dx = nx - px;
        const dy = ny - py;
        const dz = nz - pz;
        const span = Math.hypot(dx, dy, dz);
        if (span > 0.5 && span < 6.5) {
          const yaw = Math.atan2(-dz, dx);
          const pitch = Math.atan2(dy, Math.hypot(dx, dz));
          for (const railY of [0.42, 0.84]) {
            const railGeo = new THREE.BoxGeometry(span + 0.16, 0.095, 0.075);
            const rInst = normalizeForMerge(railGeo);
            railGeo.dispose();
            const mx = (px + nx) * 0.5;
            const my = (py + ny) * 0.5 + railY + (rand() - 0.5) * 0.03;
            const mz = (pz + nz) * 0.5;
            rInst.applyMatrix4(
              new THREE.Matrix4().compose(
                new THREE.Vector3(mx, my, mz),
                new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, pitch)),
                new THREE.Vector3(1, 1, 1),
              ),
            );
            fenceParts.push(rInst);
          }
        }
      }
    }
    postGeo.dispose();
  };

  // West segment of roadside split-rail fence (x = -282..-236)
  const fenceSegA: Array<[number, number]> = [];
  for (let x = -282; x <= -236; x += 3.8) {
    fenceSegA.push([x, getWestRoadZ(x) - 5.35]);
  }
  addFenceChain(fenceSegA);

  // East segment of roadside split-rail fence (x = -226..-192)
  const fenceSegB: Array<[number, number]> = [];
  for (let x = -226; x <= -192; x += 3.8) {
    fenceSegB.push([x, getWestRoadZ(x) - 5.35]);
  }
  addFenceChain(fenceSegB);

  // Western side-return split-rail fence running north along the forest edge (x = -282)
  const fenceWestReturn: Array<[number, number]> = [];
  const startZ = getWestRoadZ(-282) - 5.35;
  for (let step = 0; step <= 8; step++) {
    fenceWestReturn.push([-282 + Math.sin(step * 0.5) * 0.8, startZ - step * 3.8]);
  }
  addFenceChain(fenceWestReturn);

  if (fenceParts.length > 0) {
    const mergedFence = mergeGeometries(fenceParts, false)!;
    for (const p of fenceParts) p.dispose();
    const fenceMesh = new THREE.Mesh(mergedFence, materials.weatheredTimber);
    fenceMesh.name = 'WHEAT_SPLIT_RAIL_FENCE';
    fenceMesh.castShadow = true;
    fenceMesh.receiveShadow = true;
    wheatGroup.add(fenceMesh);
  }

  // 5. Rustic Mossy Stone Border Wall Patch along the eastern apron corner (x = -192..-169, 1 merged draw call!)
  const stoneWallParts: THREE.BufferGeometry[] = [];
  for (let x = -191.5; x <= -171.0; x += 1.65) {
    const wz = getWestRoadZ(x) - 5.45 + (rand() - 0.5) * 0.14;
    const wy = getGroundY(x, wz);
    const blockH = 0.78 + rand() * 0.24;
    const blockW = 1.55 + rand() * 0.22;
    const blockD = 0.54 + rand() * 0.14;
    const rawBlock = new RoundedBoxGeometry(blockW, blockH, blockD, 1, 0.06);
    const bGeo = normalizeForMerge(rawBlock);
    rawBlock.dispose();
    bGeo.applyMatrix4(
      new THREE.Matrix4().compose(
        new THREE.Vector3(x, wy + blockH * 0.42, wz),
        new THREE.Quaternion().setFromEuler(
          new THREE.Euler((rand() - 0.5) * 0.05, (rand() - 0.5) * 0.12, (rand() - 0.5) * 0.05),
        ),
        new THREE.Vector3(1, 1, 1),
      ),
    );
    stoneWallParts.push(bGeo);
  }
  // Low stone wall corner return heading north toward the fortress flank (x = -170.5)
  for (let zOff = 6.4; zOff <= 21.0; zOff += 1.65) {
    const wx = -170.5 + (rand() - 0.5) * 0.15;
    const wz = getWestRoadZ(wx) - zOff;
    const wy = getGroundY(wx, wz);
    const blockH = 0.72 + rand() * 0.22;
    const rawBlock = new RoundedBoxGeometry(0.56, blockH, 1.58, 1, 0.06);
    const bGeo = normalizeForMerge(rawBlock);
    rawBlock.dispose();
    bGeo.applyMatrix4(
      new THREE.Matrix4().compose(
        new THREE.Vector3(wx, wy + blockH * 0.42, wz),
        new THREE.Quaternion().setFromEuler(
          new THREE.Euler((rand() - 0.5) * 0.05, (rand() - 0.5) * 0.10, (rand() - 0.5) * 0.05),
        ),
        new THREE.Vector3(1, 1, 1),
      ),
    );
    stoneWallParts.push(bGeo);
  }

  if (stoneWallParts.length > 0) {
    const mergedWall = mergeGeometries(stoneWallParts, false)!;
    for (const p of stoneWallParts) p.dispose();
    const stoneWallMesh = new THREE.Mesh(mergedWall, materials.housePlinthStone);
    stoneWallMesh.name = 'WHEAT_RUSTIC_STONE_WALL';
    stoneWallMesh.castShadow = true;
    stoneWallMesh.receiveShadow = true;
    wheatGroup.add(stoneWallMesh);
  }

  // 6. 4 Tied Cylindrical Straw Hay Bales grounded cleanly inside the foreground wheat margin (2 merged draw calls)
  const hayBaleSpots: Array<{ x: number; zOffset: number; ry: number; radius: number; len: number }> = [
    { x: -232.5, zOffset: 9.2, ry: 0.42, radius: 0.78, len: 1.48 },
    { x: -229.8, zOffset: 11.4, ry: -0.68, radius: 0.76, len: 1.42 },
    { x: -206.0, zOffset: 10.6, ry: 0.95, radius: 0.80, len: 1.52 },
    { x: -183.5, zOffset: 12.2, ry: -0.28, radius: 0.78, len: 1.46 },
  ];

  const baleBodyParts: THREE.BufferGeometry[] = [];
  const baleTwineParts: THREE.BufferGeometry[] = [];

  for (const b of hayBaleSpots) {
    const bz = getWestRoadZ(b.x) - b.zOffset;
    const by = getGroundY(b.x, bz);
    // Lay cylindrical straw roll on its side resting firmly in the soil (-0.06m embed)
    const rawCyl = new THREE.CylinderGeometry(b.radius, b.radius, b.len, 12, 1);
    rawCyl.rotateZ(Math.PI * 0.5);
    const cyl = normalizeForMerge(rawCyl);
    rawCyl.dispose();
    const mat4 = new THREE.Matrix4().compose(
      new THREE.Vector3(b.x, by + b.radius - 0.06, bz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, b.ry, 0)),
      new THREE.Vector3(1, 0.96, 1),
    );
    cyl.applyMatrix4(mat4);
    baleBodyParts.push(cyl);

    // 2 dark rustic twine binding bands circling each straw bale
    for (const bxOff of [-b.len * 0.28, b.len * 0.28]) {
      const rawBand = new THREE.TorusGeometry(b.radius + 0.015, 0.024, 6, 14);
      rawBand.rotateY(Math.PI * 0.5);
      rawBand.translate(bxOff, 0, 0);
      const band = normalizeForMerge(rawBand);
      rawBand.dispose();
      band.applyMatrix4(mat4);
      baleTwineParts.push(band);
    }
  }

  const hayBaleMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#cfa03e'),
    map: materials.weatheredTimber.map,
    normalMap: materials.weatheredTimber.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.92,
    metalness: 0.0,
  });

  if (baleBodyParts.length > 0) {
    const mergedBales = mergeGeometries(baleBodyParts, false)!;
    for (const p of baleBodyParts) p.dispose();
    const balesMesh = new THREE.Mesh(mergedBales, hayBaleMat);
    balesMesh.name = 'WHEAT_HAY_BALES';
    balesMesh.castShadow = true;
    balesMesh.receiveShadow = true;
    wheatGroup.add(balesMesh);
  }
  if (baleTwineParts.length > 0) {
    const mergedTwine = mergeGeometries(baleTwineParts, false)!;
    for (const p of baleTwineParts) p.dispose();
    const twineMesh = new THREE.Mesh(mergedTwine, materials.houseTimberDark);
    twineMesh.name = 'WHEAT_HAY_BALE_TWINE';
    twineMesh.castShadow = false;
    twineMesh.receiveShadow = true;
    wheatGroup.add(twineMesh);
  }

  // 7. Wildflower Clusters tucked right along the split-rail fence posts (1 instanced draw call!)
  const wfSpots: Array<{ x: number; y: number; z: number; s: number; ry: number }> = [];
  for (const fp of fencePostCoords) {
    for (let k = 0; k < 3; k++) {
      const fx = fp.x + (rand() - 0.5) * 1.65;
      const fz = fp.z + (rand() - 0.35) * 1.35;
      if (Math.abs(fz - getWestRoadZ(fx)) < 4.7) continue;
      wfSpots.push({
        x: fx,
        y: getGroundY(fx, fz) - 0.02,
        z: fz,
        s: 0.78 + rand() * 0.52,
        ry: rand() * Math.PI * 2,
      });
    }
  }
  if (wfSpots.length > 0) {
    const wfGeo = buildWildflowerClusterGeometry();
    const wfMesh = new THREE.InstancedMesh(wfGeo, materials.wildflowerBlossom, wfSpots.length);
    wfMesh.name = 'WHEAT_FENCE_WILDFLOWERS';
    wfMesh.castShadow = false;
    wfMesh.receiveShadow = false;
    wfMesh.userData.forceVisibleOnGlbExport = true;
    const wfCol = new THREE.Color();
    for (let i = 0; i < wfSpots.length; i++) {
      const w = wfSpots[i];
      dummy.position.set(w.x, w.y, w.z);
      dummy.rotation.set(0, w.ry, 0);
      dummy.scale.setScalar(w.s);
      dummy.updateMatrix();
      wfMesh.setMatrixAt(i, dummy.matrix);
      sampleWildflowerDriftColor(w.x, w.z, wfCol);
      wfMesh.setColorAt(i, wfCol);
    }
    wfMesh.instanceMatrix.needsUpdate = true;
    if (wfMesh.instanceColor) wfMesh.instanceColor.needsUpdate = true;
    wfMesh.computeBoundingSphere();
    wheatGroup.add(wfMesh);
  }

  const stats: WheatFieldStats = {
    wheatCount: placements.length,
    westWheatCount,
    eastWheatCount,
    wheatChunkCount: chunks.size,
    hayBaleCount: hayBaleSpots.length,
    fencePostCount: fencePostCoords.length,
    roadViolationCount,
  };
  wheatGroup.userData.wheatStats = stats;

  return {
    wheatGroup,
    dynamicDistanceChunks,
    stats,
  };
}
