import * as THREE from 'three';
import { Tree } from '@dgreenheck/ez-tree';

/**
 * Pass 5.2 — Realistic @dgreenheck/ez-tree Archetype Pre-Baker (5 Medium-Poly Species).
 *
 * Generates ONLY 5 lightweight, natural-branching EZ-Tree archetypes ONCE at startup:
 *   1. 'oak'          — Oak Medium (broad sculptural highland oak)
 *   2. 'ash'          — Ash Medium (tall spreading woodland ash)
 *   3. 'pine'         — Pine Medium (tiered evergreen alpine conifer)
 *   4. 'aspen'        — Aspen Medium (slender pale-barked highland aspen)
 *   5. 'roadside_oak' — Gnarled Overarching Roadside Oak (leaning +X over West Approach canopy tunnel)
 *
 * Each archetype extracts clean cloned bark & leaf BufferGeometries, normalizes scale to real-world
 * highland meters (12.8m–16.8m), tucks trunk roots -0.35m for sloped hillsides, remaps leaf UVs
 * onto our crisp 2-half botanical foliage atlas, and bakes:
 *   - Outward spherical canopy normals (from crownCenter + sky hemisphere lift)
 *   - Darker inner-crown vertex AO -> luminous sunlit outer shell
 */

export type EzTreeArchetypeId = 'oak' | 'ash' | 'pine' | 'aspen' | 'roadside_oak';

export const EZ_TREE_ARCHETYPE_IDS: readonly EzTreeArchetypeId[] = [
  'oak',
  'ash',
  'pine',
  'aspen',
  'roadside_oak',
] as const;

export interface EzTreeArchetype {
  id: EzTreeArchetypeId;
  presetName: string;
  woodGeo: THREE.BufferGeometry;
  foliageGeo: THREE.BufferGeometry;
  crownCenter: THREE.Vector3;
  heightM: number;
  woodTriangles: number;
  foliageTriangles: number;
  uvHalf: 'broadleaf' | 'pine';
}

interface EzArchetypeSpec {
  id: EzTreeArchetypeId;
  presetName: string;
  seed: number;
  targetHeightM: number;
  uvHalf: 'broadleaf' | 'pine';
  barkTint: [number, number, number];
  canopyBaseTint: [number, number, number];
  isPaleBirchBark?: boolean;
  /** Tune EZ-Tree options right after loadPreset() so each archetype stays medium-poly (~1.2k-2.4k tris) */
  tuneOptions: (tree: Tree) => void;
}

const EZ_ARCHETYPE_SPECS: Record<EzTreeArchetypeId, EzArchetypeSpec> = {
  oak: {
    id: 'oak',
    presetName: 'Oak Medium',
    seed: 52101,
    targetHeightM: 14.4,
    uvHalf: 'broadleaf',
    barkTint: [0.56, 0.48, 0.40],
    canopyBaseTint: [0.80, 0.98, 0.66],
    tuneOptions(tree) {
      tree.options.seed = 52101;
      tree.options.bark.textured = false;
      tree.options.branch.levels = 3;
      tree.options.branch.radius = { 0: 1.32, 1: 0.54, 2: 0.48, 3: 0.42 };
      tree.options.branch.taper = { 0: 0.64, 1: 0.72, 2: 0.78, 3: 0.86 };
      tree.options.branch.twist = { 0: 0.0, 1: 0.0, 2: 0.0, 3: 0.0 };
      tree.options.branch.gnarliness = { 0: 0.04, 1: 0.09, 2: 0.12, 3: 0.08 };
      tree.options.branch.sections = { 0: 6, 1: 4, 2: 2, 3: 1 };
      tree.options.branch.segments = { 0: 6, 1: 4, 2: 3, 3: 3 };
      tree.options.branch.children = { 0: 5, 1: 3, 2: 2 };
      tree.options.leaves.count = 7;
      tree.options.leaves.size = 5.0;
      tree.options.leaves.sizeVariance = 0.42;
    },
  },
  ash: {
    id: 'ash',
    presetName: 'Ash Medium',
    seed: 52209,
    targetHeightM: 15.6,
    uvHalf: 'broadleaf',
    barkTint: [0.62, 0.57, 0.50],
    canopyBaseTint: [0.76, 0.96, 0.64],
    tuneOptions(tree) {
      tree.options.seed = 52209;
      tree.options.bark.textured = false;
      tree.options.branch.levels = 3;
      tree.options.branch.radius = { 0: 1.48, 1: 0.52, 2: 0.48, 3: 0.42 };
      tree.options.branch.taper = { 0: 0.66, 1: 0.72, 2: 0.78, 3: 0.86 };
      tree.options.branch.twist = { 0: 0.0, 1: 0.0, 2: 0.0, 3: 0.0 };
      tree.options.branch.gnarliness = { 0: 0.04, 1: 0.12, 2: 0.12, 3: 0.08 };
      tree.options.branch.sections = { 0: 6, 1: 4, 2: 2, 3: 1 };
      tree.options.branch.segments = { 0: 6, 1: 4, 2: 3, 3: 3 };
      tree.options.branch.children = { 0: 5, 1: 3, 2: 2 };
      tree.options.leaves.count = 7;
      tree.options.leaves.size = 5.0;
      tree.options.leaves.sizeVariance = 0.40;
    },
  },
  pine: {
    id: 'pine',
    presetName: 'Pine Medium',
    seed: 52317,
    targetHeightM: 16.8,
    uvHalf: 'pine',
    barkTint: [0.54, 0.42, 0.33],
    canopyBaseTint: [0.66, 0.92, 0.68],
    tuneOptions(tree) {
      tree.options.seed = 52317;
      tree.options.bark.textured = false;
      tree.options.branch.levels = 2;
      tree.options.branch.radius = { 0: 1.08, 1: 0.40, 2: 0.45, 3: 0.40 };
      tree.options.branch.taper = { 0: 0.72, 1: 0.74, 2: 0.80, 3: 0.85 };
      tree.options.branch.twist = { 0: 0.0, 1: 0.0, 2: 0.0, 3: 0.0 };
      tree.options.branch.sections = { 0: 7, 1: 3, 2: 2, 3: 1 };
      tree.options.branch.segments = { 0: 6, 1: 4, 2: 3, 3: 3 };
      tree.options.branch.children = { 0: 13, 1: 3, 2: 2 };
      tree.options.leaves.count = 7;
      tree.options.leaves.size = 4.7;
      tree.options.leaves.sizeVariance = 0.38;
    },
  },
  aspen: {
    id: 'aspen',
    presetName: 'Aspen Medium',
    seed: 52431,
    targetHeightM: 14.0,
    uvHalf: 'broadleaf',
    barkTint: [0.90, 0.88, 0.82],
    canopyBaseTint: [0.88, 1.02, 0.62],
    isPaleBirchBark: true,
    tuneOptions(tree) {
      tree.options.seed = 52431;
      tree.options.bark.textured = false;
      tree.options.branch.levels = 2;
      tree.options.branch.radius = { 0: 0.76, 1: 0.44, 2: 0.45, 3: 0.40 };
      tree.options.branch.taper = { 0: 0.56, 1: 0.68, 2: 0.78, 3: 0.85 };
      tree.options.branch.twist = { 0: 0.0, 1: 0.0, 2: 0.0, 3: 0.0 };
      tree.options.branch.sections = { 0: 6, 1: 4, 2: 2, 3: 1 };
      tree.options.branch.segments = { 0: 5, 1: 4, 2: 3, 3: 3 };
      tree.options.branch.children = { 0: 6, 1: 3, 2: 2 };
      tree.options.leaves.count = 8;
      tree.options.leaves.size = 4.6;
      tree.options.leaves.sizeVariance = 0.45;
    },
  },
  roadside_oak: {
    id: 'roadside_oak',
    presetName: 'Oak Medium',
    seed: 52547,
    targetHeightM: 13.8,
    uvHalf: 'broadleaf',
    barkTint: [0.52, 0.44, 0.35],
    canopyBaseTint: [0.84, 1.00, 0.65],
    tuneOptions(tree) {
      tree.options.seed = 52547;
      tree.options.bark.textured = false;
      tree.options.branch.levels = 3;
      // Strict Pipe-Model tapering + zero Euler twist so roadside trunks stay smooth and solid up close!
      tree.options.branch.radius = { 0: 1.28, 1: 0.52, 2: 0.46, 3: 0.40 };
      tree.options.branch.taper = { 0: 0.64, 1: 0.72, 2: 0.78, 3: 0.86 };
      tree.options.branch.twist = { 0: 0.0, 1: 0.0, 2: 0.0, 3: 0.0 };
      tree.options.branch.length = { 0: 34.0, 1: 15.5, 2: 10.5, 3: 5.5 };
      // Gnarled overarching roadside oak leaning gracefully toward +X over the West Approach road
      tree.options.branch.force = {
        direction: { x: 0.68, y: 0.62, z: 0.12 },
        strength: 0.018,
      };
      tree.options.branch.gnarliness = { 0: 0.05, 1: 0.11, 2: 0.13, 3: 0.08 };
      tree.options.branch.angle = { 1: 52, 2: 48, 3: 36 };
      tree.options.branch.sections = { 0: 6, 1: 4, 2: 2, 3: 1 };
      tree.options.branch.segments = { 0: 6, 1: 4, 2: 3, 3: 3 };
      tree.options.branch.children = { 0: 5, 1: 3, 2: 2 };
      tree.options.leaves.count = 7;
      tree.options.leaves.size = 5.1;
      tree.options.leaves.sizeVariance = 0.42;
    },
  },
};

function disposeTempMaterials(mat: THREE.Material | THREE.Material[]): void {
  if (Array.isArray(mat)) {
    for (const m of mat) m.dispose();
  } else {
    mat.dispose();
  }
}

/**
 * Post-processes EZ-Tree bark geometry:
 * - Scales cleanly into real-world meter height
 * - Tucks base vertices slightly downward (-0.35m) & widens root collar so sloped hillsides never float
 * - Encodes species-tinted bark vertex colors + ambient root darkening (plus subtle aspen lenticels)
 */
function finalizeBarkGeometry(
  rawGeo: THREE.BufferGeometry,
  scaleFactor: number,
  spec: EzArchetypeSpec,
): THREE.BufferGeometry {
  const geo = rawGeo.clone();
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const cols = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i) * scaleFactor;
    let y = pos.getY(i) * scaleFactor;
    let z = pos.getZ(i) * scaleFactor;

    // Gentle flared root buttress & -0.35m soil tuck near ground base (y < 1.1m)
    if (y < 1.1) {
      const rootT = Math.max(0, 1.0 - y / 1.1);
      const flare = 1.0 + rootT * rootT * 0.42;
      x *= flare;
      z *= flare;
      if (y < 0.08) {
        y -= 0.35 * (1.0 - Math.max(0, y) / 0.08);
      }
    }
    pos.setXYZ(i, x, y, z);

    const rootShade = y < 1.4 ? 0.68 + Math.max(0, y + 0.35) * 0.18 : 0.96;
    let bandDark = 1.0;
    if (spec.isPaleBirchBark) {
      const b = Math.sin(y * 5.2 + x * 2.1) * Math.sin(y * 12.6);
      if (b > 0.62) bandDark = 0.48;
    }
    const m = Math.min(1.05, rootShade * bandDark);
    cols[i * 3] = spec.barkTint[0] * m;
    cols[i * 3 + 1] = spec.barkTint[1] * m;
    cols[i * 3 + 2] = spec.barkTint[2] * m;
  }

  pos.needsUpdate = true;
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Post-processes EZ-Tree double-crossed leaf sprig geometry:
 * - Scales cleanly into real-world meters
 * - Remaps UVs onto our 2-half crisp botanical sprig atlas (left = broadleaf, right = pine)
 * - Bakes OUTWARD SPHERICAL canopy normals from crownCenter (+ gentle upward sky bias)
 * - Bakes darker inner-crown vertex AO -> luminous sunlit outer canopy shell
 */
function finalizeFoliageGeometry(
  rawGeo: THREE.BufferGeometry,
  scaleFactor: number,
  spec: EzArchetypeSpec,
): { geo: THREE.BufferGeometry; crownCenter: THREE.Vector3; maxY: number } {
  const geo = rawGeo.clone();
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;

  const crownCenter = new THREE.Vector3();
  let minY = Infinity;
  let maxY = -Infinity;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  const uMin = spec.uvHalf === 'pine' ? 0.515 : 0.015;
  const uMax = spec.uvHalf === 'pine' ? 0.985 : 0.485;
  const uSpan = uMax - uMin;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) * scaleFactor;
    const y = pos.getY(i) * scaleFactor;
    const z = pos.getZ(i) * scaleFactor;
    pos.setXYZ(i, x, y, z);

    crownCenter.x += x;
    crownCenter.y += y;
    crownCenter.z += z;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;

    if (uv) {
      const remappedU = uMin + Math.max(0, Math.min(1, uv.getX(i))) * uSpan;
      const remappedV = 0.02 + Math.max(0, Math.min(1, uv.getY(i))) * 0.96;
      uv.setXY(i, remappedU, remappedV);
    }
  }

  if (pos.count > 0) {
    crownCenter.divideScalar(pos.count);
  } else {
    crownCenter.set(0, spec.targetHeightM * 0.65, 0);
  }

  const rxRef = Math.max(1.8, (maxX - minX) * 0.5);
  const ryRef = Math.max(1.8, (maxY - minY) * 0.5);
  const rzRef = Math.max(1.8, (maxZ - minZ) * 0.5);

  const normals = new Float32Array(pos.count * 3);
  const cols = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i) - crownCenter.x;
    const vy = pos.getY(i) - crownCenter.y;
    const vz = pos.getZ(i) - crownCenter.z;

    const ex = vx / rxRef;
    const ey = vy / ryRef;
    const ez = vz / rzRef;

    // Outward spherical canopy normal with gentle upward sky bias so crowns shade volumetrically
    let nx = ex;
    let ny = ey * 0.84 + 0.32;
    let nz = ez;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;
    normals[i * 3] = nx;
    normals[i * 3 + 1] = ny;
    normals[i * 3 + 2] = nz;

    // Baked inner-crown AO: deep cool forest shadow inside the boughs -> luminous sunlit outer tips
    const radial01 = Math.min(1.0, Math.hypot(ex, ey * 0.86, ez));
    const height01 = Math.max(0, Math.min(1, (pos.getY(i) - minY) / Math.max(1.0, maxY - minY)));
    const ao = Math.min(1.08, Math.max(0.40, 0.40 + radial01 * 0.42 + height01 * 0.24));

    cols[i * 3] = spec.canopyBaseTint[0] * ao;
    cols[i * 3 + 1] = spec.canopyBaseTint[1] * ao;
    cols[i * 3 + 2] = spec.canopyBaseTint[2] * ao * (0.94 + (1.0 - radial01) * 0.12);
  }

  pos.needsUpdate = true;
  if (uv) uv.needsUpdate = true;
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();

  return { geo, crownCenter, maxY: isFinite(maxY) ? maxY : spec.targetHeightM };
}

/**
 * Generates a single medium-poly @dgreenheck/ez-tree archetype normalized to highland meters.
 */
export function buildEzTreeArchetype(id: EzTreeArchetypeId): EzTreeArchetype {
  const spec = EZ_ARCHETYPE_SPECS[id];
  const tree = new Tree();
  tree.loadPreset(spec.presetName);
  spec.tuneOptions(tree);
  tree.generate();

  // Measure raw EZ-Tree height so we scale cleanly to exact targetHeightM (13.8m–16.8m)
  tree.branchesMesh.geometry.computeBoundingBox();
  tree.leavesMesh.geometry.computeBoundingBox();
  const branchMaxY = tree.branchesMesh.geometry.boundingBox?.max.y ?? 40;
  const leafMaxY = tree.leavesMesh.geometry.boundingBox?.max.y ?? 40;
  const rawHeight = Math.max(8, branchMaxY, leafMaxY);
  const scaleFactor = spec.targetHeightM / rawHeight;

  const woodGeo = finalizeBarkGeometry(tree.branchesMesh.geometry, scaleFactor, spec);
  const { geo: foliageGeo, crownCenter, maxY } = finalizeFoliageGeometry(
    tree.leavesMesh.geometry,
    scaleFactor,
    spec,
  );

  // Dispose temporary EZ-Tree raw geometries & unused MeshPhongMaterials immediately
  tree.branchesMesh.geometry.dispose();
  tree.leavesMesh.geometry.dispose();
  disposeTempMaterials(tree.branchesMesh.material);
  disposeTempMaterials(tree.leavesMesh.material);

  const woodTriangles = woodGeo.index
    ? Math.floor(woodGeo.index.count / 3)
    : Math.floor(woodGeo.attributes.position.count / 3);
  const foliageTriangles = foliageGeo.index
    ? Math.floor(foliageGeo.index.count / 3)
    : Math.floor(foliageGeo.attributes.position.count / 3);

  return {
    id,
    presetName: spec.presetName,
    woodGeo,
    foliageGeo,
    crownCenter,
    heightM: maxY,
    woodTriangles,
    foliageTriangles,
    uvHalf: spec.uvHalf,
  };
}

/**
 * Pre-bakes all 5 @dgreenheck/ez-tree archetypes ONCE at startup.
 */
export function buildAllEzTreeArchetypes(): Record<EzTreeArchetypeId, EzTreeArchetype> {
  return {
    oak: buildEzTreeArchetype('oak'),
    ash: buildEzTreeArchetype('ash'),
    pine: buildEzTreeArchetype('pine'),
    aspen: buildEzTreeArchetype('aspen'),
    roadside_oak: buildEzTreeArchetype('roadside_oak'),
  };
}
