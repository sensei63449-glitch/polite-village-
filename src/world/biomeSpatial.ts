import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createPRNG, fbm2D } from '../engine/prng';

/**
 * Pure spatial chunking, distance culling, solid 3-triangle grass blade,
 * and 3D wildflower blossom cluster builders (Pass 4.7).
 * Decoupled for deterministic unit testing and zero runtime GC.
 */

export const CHUNK_SIZE_M = 64;
export const GRASS_FADE_START_M = 55;
export const GRASS_FADE_END_M = 75;
export const GRASS_CHUNK_CULL_M = 77;
export const TREE_SHADOW_DIST_M = 90;

export interface SpatialChunkBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  centerX: number;
  centerZ: number;
}

/** Returns integer 64m × 64m spatial tile coordinates for a world XZ point. */
export function getSpatialTileCoords(x: number, z: number): [number, number] {
  return [Math.floor(x / CHUNK_SIZE_M), Math.floor(z / CHUNK_SIZE_M)];
}

export function getSpatialTileKey(x: number, z: number): string {
  const [tx, tz] = getSpatialTileCoords(x, z);
  return `${tx}_${tz}`;
}

/** Partitions an array of XZ-positioned items into deterministic 64m × 64m spatial buckets. */
export function partitionIntoSpatialChunks<T extends { x: number; z: number }>(
  items: T[],
): Map<string, { key: string; bounds: SpatialChunkBounds; items: T[] }> {
  const map = new Map<
    string,
    { key: string; bounds: SpatialChunkBounds; items: T[] }
  >();

  for (const item of items) {
    const key = getSpatialTileKey(item.x, item.z);
    let bucket = map.get(key);
    if (!bucket) {
      bucket = {
        key,
        bounds: {
          minX: item.x,
          maxX: item.x,
          minZ: item.z,
          maxZ: item.z,
          centerX: item.x,
          centerZ: item.z,
        },
        items: [],
      };
      map.set(key, bucket);
    }
    bucket.items.push(item);
    if (item.x < bucket.bounds.minX) bucket.bounds.minX = item.x;
    if (item.x > bucket.bounds.maxX) bucket.bounds.maxX = item.x;
    if (item.z < bucket.bounds.minZ) bucket.bounds.minZ = item.z;
    if (item.z > bucket.bounds.maxZ) bucket.bounds.maxZ = item.z;
  }

  for (const bucket of map.values()) {
    bucket.bounds.centerX = (bucket.bounds.minX + bucket.bounds.maxX) * 0.5;
    bucket.bounds.centerZ = (bucket.bounds.minZ + bucket.bounds.maxZ) * 0.5;
  }

  return map;
}

/**
 * Shortest horizontal distance from camera (cx, cz) to a spatial chunk's XZ bounding box.
 * Returns 0 when the camera is inside the chunk.
 */
export function distanceToChunkBoundsXZ(
  cx: number,
  cz: number,
  bounds: SpatialChunkBounds,
): number {
  const dx = cx < bounds.minX ? bounds.minX - cx : cx > bounds.maxX ? cx - bounds.maxX : 0;
  const dz = cz < bounds.minZ ? bounds.minZ - cz : cz > bounds.maxZ ? cz - bounds.maxZ : 0;
  return Math.hypot(dx, dz);
}

/** True when a 64m × 64m grass chunk is within the active <= 75m shader visibility envelope. */
export function isGrassChunkVisible(
  cx: number,
  cz: number,
  bounds: SpatialChunkBounds,
): boolean {
  return distanceToChunkBoundsXZ(cx, cz, bounds) <= GRASS_CHUNK_CULL_M;
}

/** True when a 64m × 64m tree chunk is close enough (<= 95m) to cast real-time shadows. */
export function shouldTreeChunkCastShadow(
  cx: number,
  cz: number,
  bounds: SpatialChunkBounds,
): boolean {
  return distanceToChunkBoundsXZ(cx, cz, bounds) <= TREE_SHADOW_DIST_M;
}

/**
 * SOLID 3-Triangle Curved Tapered Grass Blade Tuft Builder (ZERO alphaTest overdraw!).
 * Each blade uses 5 vertices -> 3 triangles:
 *   - Bottom quad (v0, v1, v2, v3) = 2 triangles
 *   - Sharp curved tip triangle (v2, v3, v4) = 1 triangle
 * Stores root-to-tip vibrant green gradient in vertex `color` and height weight (0..1) in `uv.y`.
 */
export function buildSolid3TriGrassTuftGeometry(
  variant: 'meadow' | 'tall',
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const isTall = variant === 'tall';

  // Vibrant Pass 4.7 lush green root-to-tip gradient (deep dark-emerald root -> sunlit leaf-green tip)
  const cRoot = new THREE.Color(isTall ? '#082008' : '#092409');
  const cMid = new THREE.Color(isTall ? '#1a5f16' : '#1c6d17');
  const cTip = new THREE.Color(isTall ? '#60b624' : '#6cc426');

  // Layer A (Dense Carpet): 5 fuller overlapping curved 3-tri blades (15 tris/tuft — 29% fewer tris, fuller coverage!)
  // Layer B (Tall Wild Grass Swells): 4 bold billowing curved 3-tri blades (12 tris/tuft — 33% fewer tris!)
  const blades = isTall
    ? [
        { ang: 0.22, h: 1.48, w: 0.142, arch: 0.60, ox: 0.0, oz: 0.0 },
        { ang: 1.78, h: 1.32, w: 0.136, arch: 0.54, ox: 0.16, oz: 0.11 },
        { ang: 3.35, h: 1.42, w: 0.138, arch: 0.58, ox: -0.15, oz: 0.13 },
        { ang: 4.92, h: 1.24, w: 0.132, arch: 0.48, ox: -0.06, oz: -0.16 },
      ]
    : [
        { ang: 0.18, h: 0.54, w: 0.172, arch: 0.24, ox: 0.0, oz: 0.0 },
        { ang: 1.44, h: 0.47, w: 0.162, arch: 0.21, ox: 0.17, oz: 0.10 },
        { ang: 2.70, h: 0.51, w: 0.166, arch: 0.23, ox: -0.06, oz: 0.19 },
        { ang: 3.96, h: 0.45, w: 0.158, arch: 0.20, ox: -0.18, oz: -0.05 },
        { ang: 5.22, h: 0.49, w: 0.164, arch: 0.22, ox: 0.09, oz: -0.18 },
      ];

  let vCursor = 0;
  for (const b of blades) {
    const cos = Math.cos(b.ang);
    const sin = Math.sin(b.ang);
    const tx = -sin;
    const tz = cos;

    // Row 0: Base (t = 0.0)
    const halfW0 = b.w * 0.5;
    const nx0 = cos * 0.22;
    const ny0 = 0.95;
    const nz0 = sin * 0.22;

    positions.push(b.ox - tx * halfW0, 0, b.oz - tz * halfW0);
    normals.push(nx0, ny0, nz0);
    uvs.push(0, 0);
    colors.push(cRoot.r, cRoot.g, cRoot.b);

    positions.push(b.ox + tx * halfW0, 0, b.oz + tz * halfW0);
    normals.push(nx0, ny0, nz0);
    uvs.push(1, 0);
    colors.push(cRoot.r, cRoot.g, cRoot.b);

    // Row 1: Curved Mid (t = 0.52)
    const midY = b.h * 0.54;
    const midArch = b.arch * 0.34;
    const midCx = b.ox + cos * midArch;
    const midCz = b.oz + sin * midArch;
    const halfW1 = b.w * 0.34;
    const nx1 = cos * 0.32;
    const ny1 = 0.91;
    const nz1 = sin * 0.32;

    positions.push(midCx - tx * halfW1, midY, midCz - tz * halfW1);
    normals.push(nx1, ny1, nz1);
    uvs.push(0, 0.52);
    colors.push(cMid.r, cMid.g, cMid.b);

    positions.push(midCx + tx * halfW1, midY, midCz + tz * halfW1);
    normals.push(nx1, ny1, nz1);
    uvs.push(1, 0.52);
    colors.push(cMid.r, cMid.g, cMid.b);

    // Row 2: Sharp Arching Tip (t = 1.0)
    const tipX = b.ox + cos * b.arch;
    const tipY = b.h;
    const tipZ = b.oz + sin * b.arch;
    positions.push(tipX, tipY, tipZ);
    normals.push(cos * 0.42, 0.86, sin * 0.42);
    uvs.push(0.5, 1.0);
    colors.push(cTip.r, cTip.g, cTip.b);

    // Strictly 3 triangles per curved blade
    indices.push(vCursor + 0, vCursor + 1, vCursor + 2);
    indices.push(vCursor + 1, vCursor + 3, vCursor + 2);
    indices.push(vCursor + 2, vCursor + 3, vCursor + 4);
    vCursor += 5;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}

/**
 * Pass 4.7 Compact Low-Poly 3D Wildflower Blossom Cluster Geometry (ZERO alphaTest overdraw!).
 * - 3 delicate curved stems with 5-petal open blossom cups at varied heights (0.38m–0.74m).
 * - Encodes `uv.x = 0.0` on stem vertices and `uv.x = 1.0` on blossom petal vertices so the shader
 *   keeps stems crisp emerald-green while per-instance color paints sweeping flower drifts!
 * - Encodes `uv.y = height01 (0..1)` for synchronized rolling wind sway + 55m–75m taper fade.
 */
export function buildWildflowerClusterGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // 3 bold staggered stems topped with wide 4-petal open blossom cups (21 tris/cluster — 34% fewer tris & 2x bolder!)
  const blooms = [
    { ox: 0.0, oz: 0.0, h: 0.71, leanX: 0.10, leanZ: 0.06, r: 0.205, tilt: 0.24 },
    { ox: 0.22, oz: 0.14, h: 0.60, leanX: 0.14, leanZ: -0.08, r: 0.185, tilt: -0.22 },
    { ox: -0.19, oz: -0.14, h: 0.52, leanX: -0.12, leanZ: 0.10, r: 0.175, tilt: 0.20 },
  ];

  let vCursor = 0;
  for (const b of blooms) {
    // 1. Arched emerald stem (3 triangles, uv.x = 0.0 = stem green)
    const stemW = 0.032;
    const midX = b.ox + b.leanX * 0.42;
    const midY = b.h * 0.52;
    const midZ = b.oz + b.leanZ * 0.42;
    const topX = b.ox + b.leanX;
    const topY = b.h;
    const topZ = b.oz + b.leanZ;

    positions.push(b.ox - stemW, 0, b.oz);
    normals.push(0, 0.9, 0.44);
    uvs.push(0.0, 0.0);

    positions.push(b.ox + stemW, 0, b.oz);
    normals.push(0, 0.9, 0.44);
    uvs.push(0.0, 0.0);

    positions.push(midX - stemW * 0.75, midY, midZ);
    normals.push(0, 0.92, 0.39);
    uvs.push(0.0, 0.52);

    positions.push(midX + stemW * 0.75, midY, midZ);
    normals.push(0, 0.92, 0.39);
    uvs.push(0.0, 0.52);

    positions.push(topX, topY, topZ);
    normals.push(0, 1, 0);
    uvs.push(0.0, 0.96);

    indices.push(vCursor, vCursor + 1, vCursor + 2);
    indices.push(vCursor + 1, vCursor + 3, vCursor + 2);
    indices.push(vCursor + 2, vCursor + 3, vCursor + 4);
    vCursor += 5;

    // 2. Bold open 4-petal blossom cup slightly tilted toward horizon so floral drifts pop at eye-level!
    const centerIdx = vCursor;
    positions.push(topX, topY - 0.02, topZ);
    normals.push(0, 1, 0);
    uvs.push(0.84, 1.0); // Warm golden stamen heart
    vCursor++;

    const petalCount = 4;
    for (let p = 0; p < petalCount; p++) {
      const a0 = (p / petalCount) * Math.PI * 2 + 0.25;
      const a1 = a0 + 1.15;
      const p0x = topX + Math.cos(a0) * b.r;
      const p0z = topZ + Math.sin(a0) * b.r;
      const p1x = topX + Math.cos(a1) * b.r;
      const p1z = topZ + Math.sin(a1) * b.r;
      const cupY0 = topY + 0.055 + Math.cos(a0) * b.r * b.tilt;
      const cupY1 = topY + 0.055 + Math.cos(a1) * b.r * b.tilt;

      positions.push(p0x, cupY0, p0z);
      normals.push(Math.cos(a0) * 0.26, 0.96, Math.sin(a0) * 0.26);
      uvs.push(1.0, 1.0);

      positions.push(p1x, cupY1, p1z);
      normals.push(Math.cos(a1) * 0.26, 0.96, Math.sin(a1) * 0.26);
      uvs.push(1.0, 1.0);

      indices.push(centerIdx, vCursor, vCursor + 1);
      vCursor += 2;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

const WILDFLOWER_DRIFT_PALETTE = [
  new THREE.Color('#ff6fa8'), // Vivid sakura pink
  new THREE.Color('#a772ff'), // Rich lavender-purple
  new THREE.Color('#fffcf2'), // Crisp meadow white
  new THREE.Color('#ea354f'), // Deep crimson-red
  new THREE.Color('#ffd02b'), // Sunlit golden-yellow
];

/**
 * Smooth 2D FBM noise color-band sampler so wildflowers sweep in organic Ghost of Tsushima
 * drifts of pink, lavender, white, crimson, and golden-yellow (NEVER random confetti!).
 */
export function sampleWildflowerDriftColor(
  x: number,
  z: number,
  target: THREE.Color,
): THREE.Color {
  // Domain-warped macro noise creates sweeping 18m–45m ribbon drifts across hillside slopes
  const warpX = fbm2D(x * 0.018 + 3.1, z * 0.018 - 4.7, 2, 7411) * 28.0;
  const warpZ = fbm2D(x * 0.018 - 6.3, z * 0.018 + 2.2, 2, 8521) * 28.0;
  const band = fbm2D((x + warpX) * 0.022, (z + warpZ) * 0.022, 3, 9631);

  // Smooth palette band interpolation across 5 vivid wildflower species
  const scaled = Math.max(0, Math.min(0.9999, (band - 0.18) / 0.64)) * WILDFLOWER_DRIFT_PALETTE.length;
  const idxA = Math.floor(scaled) % WILDFLOWER_DRIFT_PALETTE.length;
  const idxB = (idxA + 1) % WILDFLOWER_DRIFT_PALETTE.length;
  const frac = scaled - Math.floor(scaled);
  // Crisp drift zones with soft natural boundary transitions
  const blend = frac < 0.72 ? 0 : (frac - 0.72) / 0.28;

  target.copy(WILDFLOWER_DRIFT_PALETTE[idxA]).lerp(WILDFLOWER_DRIFT_PALETTE[idxB], blend);
  // Gentle local brightness modulation
  const shimmer = 0.90 + fbm2D(x * 0.12, z * 0.12, 2, 3119) * 0.18;
  target.multiplyScalar(shimmer);
  return target;
}

// =============================================================================
// NATURAL LOW-POLY BRANCHING TREE ARCHETYPES (PINE, BROAD OAK/BEECH, BIRCH)
// - Visible gently curved tapered trunks splitting into angled primary/secondary limbs
// - Fewer, larger, lush layered foliage cards mapped to a 2-half foliage atlas
// - Baked darker inner-crown vertex AO + OUTWARD SPHERICAL canopy normals!
// =============================================================================

export type TreeArchetypeId = 'pine' | 'oak' | 'birch';

function normalizeTreePart(
  raw: THREE.BufferGeometry,
  colorRgb: [number, number, number],
  uvRange?: { uMin: number; uMax: number },
): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const count = g.getAttribute('position').count;
  const uvAttr = g.getAttribute('uv') as THREE.BufferAttribute | undefined;
  if (!uvAttr) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  } else if (uvRange) {
    const span = uvRange.uMax - uvRange.uMin;
    for (let i = 0; i < count; i++) {
      uvAttr.setX(i, uvRange.uMin + uvAttr.getX(i) * span);
    }
  }
  const cols = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    cols[i * 3] = colorRgb[0];
    cols[i * 3 + 1] = colorRgb[1];
    cols[i * 3 + 2] = colorRgb[2];
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));

  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv' && key !== 'color') {
      g.deleteAttribute(key);
    }
  }
  return g;
}

function addTaperedWoodSegment(
  parts: THREE.BufferGeometry[],
  a: THREE.Vector3,
  b: THREE.Vector3,
  rA: number,
  rB: number,
  radialSegs: number,
  barkColor: [number, number, number],
  birchBandBias = false,
): void {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  if (len < 0.05) return;
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  const quat = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    dir.normalize(),
  );
  const cyl = new THREE.CylinderGeometry(rB, rA, len, radialSegs, 1, true);
  cyl.applyMatrix4(new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(1, 1, 1)));
  const norm = normalizeTreePart(cyl, barkColor);
  cyl.dispose();

  // Subtle vertical ground-contact bark darkening + birch dark horizontal lenticel bands
  const pos = norm.getAttribute('position') as THREE.BufferAttribute;
  const col = norm.getAttribute('color') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const vy = pos.getY(i);
    const rootDark = vy < 1.2 ? 0.72 + Math.max(0, vy + 0.35) * 0.18 : 1.0;
    let knotDark = 1.0;
    if (birchBandBias) {
      const band = Math.sin(vy * 4.7) * Math.sin(vy * 11.3);
      if (band > 0.65) knotDark = 0.42;
    }
    const mult = rootDark * knotDark;
    col.setXYZ(i, col.getX(i) * mult, col.getY(i) * mult, col.getZ(i) * mult);
  }
  parts.push(norm);
}

/**
 * Adds a lush crossed pair of large gently-bowed low-poly foliage cards (1×1 quad each = 4 tris per cluster pair!)
 * mapped cleanly into the left (pine) or right (broadleaf) half of the foliage atlas.
 */
function addLushCrownCardPair(
  parts: THREE.BufferGeometry[],
  center: THREE.Vector3,
  width: number,
  height: number,
  rotY: number,
  pitch: number,
  uvHalf: 'pine' | 'broadleaf',
  baseTint: [number, number, number],
): void {
  const uvRange =
    uvHalf === 'pine' ? { uMin: 0.015, uMax: 0.485 } : { uMin: 0.515, uMax: 0.985 };

  for (let c = 0; c < 2; c++) {
    const plane = new THREE.PlaneGeometry(width, height, 1, 1);
    const euler = new THREE.Euler(
      pitch + (c === 1 ? 0.32 : -0.14),
      rotY + (c === 1 ? Math.PI * 0.46 : 0),
      c === 1 ? 0.24 : -0.18,
    );
    const mat = new THREE.Matrix4().compose(
      center,
      new THREE.Quaternion().setFromEuler(euler),
      new THREE.Vector3(1, 1, 1),
    );
    plane.applyMatrix4(mat);
    parts.push(normalizeTreePart(plane, baseTint, uvRange));
    plane.dispose();
  }
}

/**
 * Computes OUTWARD SPHERICAL canopy normals + baked darker inner-crown vertex AO
 * so flat foliage cards shade like soft, volumetric painterly anime crowns!
 */
export function applySphericalNormalsAndCrownAO(
  foliageGeo: THREE.BufferGeometry,
  crownCenter: THREE.Vector3,
  crownRadiusX: number,
  crownRadiusY: number,
): void {
  const pos = foliageGeo.getAttribute('position') as THREE.BufferAttribute;
  const norm = foliageGeo.getAttribute('normal') as THREE.BufferAttribute;
  const col = foliageGeo.getAttribute('color') as THREE.BufferAttribute;

  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).sub(crownCenter);

    // Normalized ellipsoid radius: 0 = deep inner crown core, 1+ = sunlit outer canopy shell
    const rx = v.x / Math.max(0.5, crownRadiusX);
    const ry = v.y / Math.max(0.5, crownRadiusY);
    const rz = v.z / Math.max(0.5, crownRadiusX);
    const radial01 = Math.min(1.0, Math.hypot(rx, ry * 0.85, rz));
    const height01 = Math.max(0, Math.min(1, (ry + 0.85) / 1.75));

    // Outward spherical normal with gentle upward sky-hemisphere bias
    const nx = rx;
    const ny = ry * 0.82 + 0.34;
    const nz = rz;
    const len = Math.hypot(nx, ny, nz) || 1;
    norm.setXYZ(i, nx / len, ny / len, nz / len);

    // Baked inner-crown AO: darker cool shadow deep inside the boughs, bright sunlit shell outside
    const ao = 0.44 + radial01 * 0.38 + height01 * 0.28;
    const r = Math.min(1.25, col.getX(i) * ao);
    const g = Math.min(1.28, col.getY(i) * (ao * 1.03));
    const b = Math.min(1.2, col.getZ(i) * (ao * (0.94 + (1 - radial01) * 0.14)));
    col.setXYZ(i, r, g, b);
  }
  norm.needsUpdate = true;
  col.needsUpdate = true;
}

export interface TreeArchetypeGeometries {
  woodGeo: THREE.BufferGeometry;
  foliageGeo: THREE.BufferGeometry;
  crownCenter: THREE.Vector3;
  crownRadius: number;
}

/**
 * Builds the 3 natural low-poly branching tree archetypes:
 * - 'pine' : Highland Pine (visible gently curved trunk + angled primary/secondary boughs + lush multi-tier emerald pine clusters)
 * - 'oak'  : Broad Branching Oak/Beech (sturdy curved trunk splitting into ascending limbs + full painterly dome canopy)
 * - 'birch': Slender Forest Birch (graceful curved pale silvery-white forked trunk + ascending branches + sunlit fresh-green crown)
 */
export function buildNaturalTreeArchetype(
  archetype: TreeArchetypeId,
): TreeArchetypeGeometries {
  const woodParts: THREE.BufferGeometry[] = [];
  const leafParts: THREE.BufferGeometry[] = [];

  if (archetype === 'pine') {
    const rng = createPRNG(46101);
    const barkCol: [number, number, number] = [0.46, 0.34, 0.25];

    // Gently curved tapered trunk rising clearly out of the grass (y = -0.35 -> 12.6m)
    const trunkPts = [
      new THREE.Vector3(0, -0.35, 0),
      new THREE.Vector3(0.06, 2.2, -0.04),
      new THREE.Vector3(0.20, 4.9, 0.05),
      new THREE.Vector3(0.14, 7.9, 0.12),
      new THREE.Vector3(-0.04, 10.6, 0.08),
      new THREE.Vector3(-0.10, 12.6, 0.02),
    ];
    const radii = [0.40, 0.31, 0.24, 0.17, 0.10, 0.04];
    for (let i = 0; i < trunkPts.length - 1; i++) {
      addTaperedWoodSegment(woodParts, trunkPts[i], trunkPts[i + 1], radii[i], radii[i + 1], 5, barkCol);
    }

    // Natural angled primary & secondary pine boughs (clear lower trunk 0..4.2m!)
    const tiers = [
      { y: 4.5, count: 4, len: 2.75, rise: 0.45, cardW: 3.3, cardH: 2.2 },
      { y: 6.7, count: 4, len: 2.35, rise: 0.55, cardW: 3.0, cardH: 2.05 },
      { y: 8.9, count: 3, len: 1.80, rise: 0.65, cardW: 2.65, cardH: 1.9 },
      { y: 10.9, count: 3, len: 1.20, rise: 0.65, cardW: 2.15, cardH: 1.75 },
    ];

    let angOffset = 0.3;
    for (let t = 0; t < tiers.length; t++) {
      const tier = tiers[t];
      const base = new THREE.Vector3(
        0.10 * Math.sin(tier.y * 0.35),
        tier.y,
        0.07 * Math.cos(tier.y * 0.3),
      );
      for (let b = 0; b < tier.count; b++) {
        const ang = angOffset + (b / tier.count) * Math.PI * 2 + (rng() - 0.5) * 0.35;
        const len = tier.len * (0.88 + rng() * 0.24);
        const mid = new THREE.Vector3(
          base.x + Math.cos(ang) * len * 0.56,
          base.y + tier.rise * 0.58,
          base.z + Math.sin(ang) * len * 0.56,
        );
        const tip = new THREE.Vector3(
          base.x + Math.cos(ang) * len,
          mid.y + tier.rise * 0.22 - 0.12,
          base.z + Math.sin(ang) * len,
        );
        const bR = Math.max(0.04, 0.125 - t * 0.02);
        addTaperedWoodSegment(woodParts, base, mid, bR, bR * 0.62, 4, barkCol);
        addTaperedWoodSegment(woodParts, mid, tip, bR * 0.62, 0.03, 4, barkCol);

        // Secondary fork twig on lower two tiers
        if (t < 2) {
          const sAng = ang + (b % 2 === 0 ? 0.45 : -0.45);
          const sTip = new THREE.Vector3(
            mid.x + Math.cos(sAng) * len * 0.48,
            mid.y + 0.28,
            mid.z + Math.sin(sAng) * len * 0.48,
          );
          addTaperedWoodSegment(woodParts, mid, sTip, bR * 0.52, 0.025, 4, barkCol);
        }

        // Fewer, larger lush emerald-pine bough cards dressing the branch tips
        addLushCrownCardPair(
          leafParts,
          tip.clone().add(new THREE.Vector3(0, 0.35, 0)),
          tier.cardW,
          tier.cardH,
          ang,
          -0.38,
          'pine',
          [0.82, 0.98, 0.78],
        );
      }
      angOffset += 0.85;
    }

    // Full lush crown apex cap
    addLushCrownCardPair(
      leafParts,
      new THREE.Vector3(-0.08, 12.6, 0.02),
      2.4,
      2.45,
      0.5,
      -0.18,
      'pine',
      [0.88, 1.04, 0.82],
    );

    const woodGeo = mergeGeometries(woodParts, false)!;
    const foliageGeo = mergeGeometries(leafParts, false)!;
    for (const p of woodParts) p.dispose();
    for (const p of leafParts) p.dispose();

    const crownCenter = new THREE.Vector3(0, 8.6, 0);
    applySphericalNormalsAndCrownAO(foliageGeo, crownCenter, 3.4, 4.4);
    return { woodGeo, foliageGeo, crownCenter, crownRadius: 4.5 };
  }

  if (archetype === 'oak') {
    const rng = createPRNG(46202);
    const barkCol: [number, number, number] = [0.43, 0.33, 0.24];

    // Sturdy gently curved visible trunk (y = -0.35 -> 3.8m) with natural lean & flare
    const t0 = new THREE.Vector3(0, -0.35, 0);
    const t1 = new THREE.Vector3(0.08, 1.75, -0.05);
    const t2 = new THREE.Vector3(0.22, 3.8, 0.08);
    addTaperedWoodSegment(woodParts, t0, t1, 0.56, 0.41, 6, barkCol);
    addTaperedWoodSegment(woodParts, t1, t2, 0.41, 0.33, 5, barkCol);

    // 5 stout ascending angled primary limbs splitting into secondary branches (NO flat horizontal pegs!)
    const limbCount = 5;
    for (let i = 0; i < limbCount; i++) {
      const ang = (i / limbCount) * Math.PI * 2 + (rng() - 0.5) * 0.28;
      const len1 = 2.25 + rng() * 0.55;
      const elbow = new THREE.Vector3(
        t2.x + Math.cos(ang) * len1,
        t2.y + 1.85 + rng() * 0.55,
        t2.z + Math.sin(ang) * len1,
      );
      addTaperedWoodSegment(woodParts, t2, elbow, 0.22, 0.135, 5, barkCol);

      // Forked ascending secondary limbs
      for (const side of [-1, 1]) {
        const subAng = ang + side * (0.42 + rng() * 0.18);
        const len2 = 1.65 + rng() * 0.5;
        const tip = new THREE.Vector3(
          elbow.x + Math.cos(subAng) * len2,
          elbow.y + 1.35 + rng() * 0.65,
          elbow.z + Math.sin(subAng) * len2,
        );
        addTaperedWoodSegment(woodParts, elbow, tip, 0.12, 0.045, 4, barkCol);

        // Large lush broadleaf canopy cards clustering at branch ends
        addLushCrownCardPair(
          leafParts,
          tip.clone().add(new THREE.Vector3(0, 0.3, 0)),
          3.55 + rng() * 0.55,
          2.95 + rng() * 0.45,
          subAng,
          -0.25,
          'broadleaf',
          [0.92, 1.04, 0.80],
        );
      }
    }

    // Central ascending leader limb & full dome cap
    const leader = new THREE.Vector3(0.28, 7.6, 0.12);
    addTaperedWoodSegment(woodParts, t2, leader, 0.20, 0.08, 4, barkCol);
    addLushCrownCardPair(
      leafParts,
      leader.clone().add(new THREE.Vector3(0, 0.9, 0)),
      4.4,
      3.4,
      0.7,
      -0.2,
      'broadleaf',
      [0.98, 1.08, 0.84],
    );
    addLushCrownCardPair(
      leafParts,
      new THREE.Vector3(0.18, 6.2, 0.06),
      4.2,
      3.1,
      2.1,
      -0.24,
      'broadleaf',
      [0.86, 0.98, 0.76],
    );

    const woodGeo = mergeGeometries(woodParts, false)!;
    const foliageGeo = mergeGeometries(leafParts, false)!;
    for (const p of woodParts) p.dispose();
    for (const p of leafParts) p.dispose();

    const crownCenter = new THREE.Vector3(0.2, 6.8, 0.08);
    applySphericalNormalsAndCrownAO(foliageGeo, crownCenter, 4.4, 3.2);
    return { woodGeo, foliageGeo, crownCenter, crownRadius: 4.8 };
  }

  // ARCHETYPE 3: Slender Forest Birch (pale silvery-white curved forked trunk + ascending branches + sunlit fresh-green crown)
  const rng = createPRNG(46303);
  const birchCol: [number, number, number] = [0.96, 0.95, 0.90];

  const stem = [
    new THREE.Vector3(0, -0.35, 0),
    new THREE.Vector3(0.14, 2.3, 0.05),
    new THREE.Vector3(0.36, 5.1, 0.14),
    new THREE.Vector3(0.50, 8.0, 0.20),
    new THREE.Vector3(0.58, 10.6, 0.24),
  ];
  const sRad = [0.24, 0.19, 0.14, 0.095, 0.04];
  for (let i = 0; i < stem.length - 1; i++) {
    addTaperedWoodSegment(woodParts, stem[i], stem[i + 1], sRad[i], sRad[i + 1], 5, birchCol, true);
  }

  // Graceful secondary ascending birch fork starting at y = 2.5m
  const fork = [
    new THREE.Vector3(0.16, 2.5, 0.06),
    new THREE.Vector3(-0.36, 5.3, -0.22),
    new THREE.Vector3(-0.56, 8.1, -0.32),
    new THREE.Vector3(-0.48, 10.0, -0.26),
  ];
  const fRad = [0.14, 0.10, 0.065, 0.032];
  for (let i = 0; i < fork.length - 1; i++) {
    addTaperedWoodSegment(woodParts, fork[i], fork[i + 1], fRad[i], fRad[i + 1], 4, birchCol, true);
  }

  const limbs: Array<{ origin: THREE.Vector3; ang: number; len: number; rise: number }> = [
    { origin: stem[2], ang: 0.45, len: 1.95, rise: 1.75 },
    { origin: stem[2], ang: 2.35, len: 1.80, rise: 1.70 },
    { origin: stem[3], ang: 1.35, len: 1.70, rise: 1.65 },
    { origin: stem[3], ang: 4.35, len: 1.65, rise: 1.60 },
    { origin: stem[4], ang: 0.70, len: 1.15, rise: 1.25 },
    { origin: fork[1], ang: 3.35, len: 1.80, rise: 1.65 },
    { origin: fork[2], ang: 2.05, len: 1.60, rise: 1.55 },
    { origin: fork[2], ang: 4.85, len: 1.55, rise: 1.50 },
    { origin: fork[3], ang: 3.70, len: 1.15, rise: 1.20 },
  ];

  for (const l of limbs) {
    const tip = new THREE.Vector3(
      l.origin.x + Math.cos(l.ang) * l.len,
      l.origin.y + l.rise,
      l.origin.z + Math.sin(l.ang) * l.len,
    );
    addTaperedWoodSegment(woodParts, l.origin, tip, 0.068, 0.024, 4, birchCol, true);
    addLushCrownCardPair(
      leafParts,
      tip.clone().add(new THREE.Vector3(0, 0.15, 0)),
      2.95 + rng() * 0.45,
      2.55 + rng() * 0.40,
      l.ang + rng() * 0.6,
      -0.28,
      'broadleaf',
      [1.02, 1.10, 0.76],
    );
  }

  // Luminous upper birch crown fill
  addLushCrownCardPair(
    leafParts,
    new THREE.Vector3(0.10, 9.6, -0.02),
    3.4,
    2.9,
    0.9,
    -0.22,
    'broadleaf',
    [1.04, 1.12, 0.78],
  );

  const woodGeo = mergeGeometries(woodParts, false)!;
  const foliageGeo = mergeGeometries(leafParts, false)!;
  for (const p of woodParts) p.dispose();
  for (const p of leafParts) p.dispose();

  const crownCenter = new THREE.Vector3(0.08, 8.6, -0.02);
  applySphericalNormalsAndCrownAO(foliageGeo, crownCenter, 3.3, 3.4);
  return { woodGeo, foliageGeo, crownCenter, crownRadius: 3.8 };
}
