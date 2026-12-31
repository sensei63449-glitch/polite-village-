import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { WorldMaterialBank } from '../engine/materials';
import { createPRNG, fbm2D } from '../engine/prng';
import {
  APRON_CLEAR_WIDTH,
  EAST_ROAD_END_X,
  EAST_ROAD_START_X,
  RIVER_WATER_Y,
  SOUTH_TRAIL_POINTS,
  TOWN_APOTHEM,
  distanceToPolylineXZ,
  getCanyonCenterZ,
  getCanyonHalfWidth,
  getGroundY,
  getOctagonApothemDist,
  getWestRoadZ,
} from '../engine/spatialLock';
import {
  type SpatialChunkBounds,
  buildSolid3TriGrassTuftGeometry,
  buildWildflowerClusterGeometry,
  getSpatialTileCoords,
  isGrassChunkVisible,
  partitionIntoSpatialChunks,
  sampleWildflowerDriftColor,
  shouldTreeChunkCastShadow,
} from './biomeSpatial';
import {
  EZ_TREE_ARCHETYPE_IDS,
  type EzTreeArchetypeId,
  buildAllEzTreeArchetypes,
} from './ezTreeArchetypes';
import { getEastRoadZ } from './roadProfile';
import {
  buildWheatFieldAndFarmBorder,
  isInsideWestWheatField,
} from './wheatFieldBuilder';

/**
 * Pass 5.2 — Realistic @dgreenheck/ez-tree 64m-Chunked Forest, Golden Swaying Wheat Field,
 * "Forest of Grass" Meadow, Instanced Wildflower Blossom Drifts & Volumetric Canopy God Rays:
 *
 * - 5 Pre-Baked Medium-Poly @dgreenheck/ez-tree Archetypes (Oak Medium, Ash Medium, Pine Medium,
 *   Aspen Medium, Gnarled Overarching Roadside Oak) scattered across West Approach, surrounding hills,
 *   and East Escape valley flanks in 64m × 64m frustum-culled GPU InstancedMesh chunks
 *   (strictly <= 2 biome-coherent species per tile so live draw calls stay well under 450,
 *   and dynamic castShadow = false on every chunk > 90m from camera!).
 * - Golden Swaying Wheat Field on the LEFT (-Z) side of West Approach Road with low split-rail
 *   fences, rustic stone border wall patch, 4 tied straw hay bales, and wildflower fence tufts.
 * - "Forest of Grass" in 64m × 64m frustum-culled GPU-instanced chunks (solid 3-tri blades, ZERO alphaTest,
 *   castShadow = false, forceVisibleOnGlbExport = true).
 * - 12 Diagonal Volumetric Canopy God-Ray Light-Shafts merged into 1 draw call (excludeFromGlbExport = true)
 *   + drifting sunlit leaves & wildflower petals across the West Approach canopy tunnel.
 */

export interface OuterBiomeStats {
  oakCount: number;
  ashCount: number;
  beechCount: number;
  pineCount: number;
  aspenCount: number;
  roadsideCount: number;
  treeCount: number;
  treeDrawCalls: number;
  ezTreeChunkCount: number;
  wheatCount: number;
  westWheatCount: number;
  eastWheatCount: number;
  wheatChunkCount: number;
  wheatHayBaleCount: number;
  meadowGrassCount: number;
  tallGrassCount: number;
  wildflowerCount: number;
  kashfulCount: number;
  kashfulRiversideCount: number;
  kashfulRiversideRatio: number;
  kashfulRoadHollowCount: number;
  kashfulRoadTrackViolations: number;
  godRayShaftCount: number;
  shrubCount: number;
  boulderCount: number;
  grassChunkCount: number;
  wildflowerChunkCount: number;
  totalSpatialChunks: number;
  outerBiomeTriangles: number;
  treeSamples: Array<{ x: number; z: number; species: EzTreeArchetypeId }>;
}

export interface OuterBiomeBuildResult {
  outerBiomeGroup: THREE.Group;
  treeCount: number;
  grassCount: number;
  tallGrassCount: number;
  wildflowerCount: number;
  kashfulCount: number;
  shrubCount: number;
  boulderCount: number;
  stats: OuterBiomeStats;
  setGodRaysEnabled: (enabled: boolean) => void;
  setBlossomDensity: (density01: number) => void;
  update: (
    dt: number,
    elapsedSec: number,
    windStrength: number,
    cameraPos?: THREE.Vector3,
  ) => void;
}

interface TreePlacement {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  ry: number;
  rx: number;
  rz: number;
  species: EzTreeArchetypeId;
  tint: number;
  sunBias: number;
}

interface GrassPlacement {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  ry: number;
  rx: number;
  rz: number;
  tint: number;
}

interface InstancePlacement {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  ry: number;
  rx: number;
  rz: number;
  tint: number;
}

function computeTerrainSlope(x: number, z: number): number {
  const gx = getGroundY(x + 2.0, z) - getGroundY(x - 2.0, z);
  const gz = getGroundY(x, z + 2.0) - getGroundY(x, z - 2.0);
  return Math.hypot(gx, gz) / 4.0;
}

function normalizeForMerge(
  raw: THREE.BufferGeometry,
  keepColor = false,
): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const count = g.getAttribute('position').count;
  if (!g.getAttribute('uv')) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  if (keepColor && !g.getAttribute('color')) {
    const ones = new Float32Array(count * 3);
    ones.fill(1);
    g.setAttribute('color', new THREE.BufferAttribute(ones, 3));
  }
  for (const key of Object.keys(g.attributes)) {
    if (
      key !== 'position' &&
      key !== 'normal' &&
      key !== 'uv' &&
      (!keepColor || key !== 'color')
    ) {
      g.deleteAttribute(key);
    }
  }
  return g;
}

/** Graceful 1.7m–2.3m feathery Kashful reed cluster (5 arched stalks + 4 silky plumes, castShadow = false). */
function buildKashfulGeometries(): {
  stalkGeo: THREE.BufferGeometry;
  plumeGeo: THREE.BufferGeometry;
} {
  const stalkParts: THREE.BufferGeometry[] = [];
  const plumeParts: THREE.BufferGeometry[] = [];
  const cBase = new THREE.Color('#2d5422');
  const cUpper = new THREE.Color('#709848');

  const stems = [
    { ang: 0.25, h: 2.08, lean: 0.44, ox: 0.0, oz: 0.0, hasPlume: true },
    { ang: 1.55, h: 1.92, lean: 0.38, ox: 0.14, oz: 0.09, hasPlume: true },
    { ang: 2.85, h: 2.22, lean: 0.48, ox: -0.13, oz: 0.11, hasPlume: true },
    { ang: 4.15, h: 1.82, lean: 0.34, ox: -0.1, oz: -0.13, hasPlume: true },
    { ang: 5.4, h: 1.72, lean: 0.36, ox: 0.12, oz: -0.11, hasPlume: false },
  ];

  for (const s of stems) {
    const cos = Math.cos(s.ang);
    const sin = Math.sin(s.ang);
    const tx = -sin;
    const tz = cos;
    const w0 = 0.032;
    const w1 = 0.018;
    const w2 = 0.008;

    const p0x = s.ox;
    const p0z = s.oz;
    const p1x = s.ox + cos * s.lean * 0.36;
    const p1y = s.h * 0.52;
    const p1z = s.oz + sin * s.lean * 0.36;
    const p2x = s.ox + cos * s.lean;
    const p2y = s.h;
    const p2z = s.oz + sin * s.lean;

    const positions = new Float32Array([
      p0x - tx * w0, 0, p0z - tz * w0,
      p0x + tx * w0, 0, p0z + tz * w0,
      p1x - tx * w1, p1y, p1z - tz * w1,
      p1x + tx * w1, p1y, p1z + tz * w1,
      p2x - tx * w2, p2y, p2z - tz * w2,
      p2x + tx * w2, p2y, p2z + tz * w2,
    ]);
    const colors = new Float32Array([
      cBase.r, cBase.g, cBase.b,
      cBase.r, cBase.g, cBase.b,
      cUpper.r, cUpper.g, cUpper.b,
      cUpper.r, cUpper.g, cUpper.b,
      cUpper.r, cUpper.g, cUpper.b,
      cUpper.r, cUpper.g, cUpper.b,
    ]);
    const uvs = new Float32Array([0, 0, 1, 0, 0, 0.5, 1, 0.5, 0, 1, 1, 1]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    g.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4]);
    g.computeVertexNormals();
    stalkParts.push(normalizeForMerge(g, true));
    g.dispose();

    if (s.hasPlume) {
      const plumeCenter = new THREE.Vector3(
        p2x + cos * 0.09,
        p2y + 0.16,
        p2z + sin * 0.09,
      );
      for (let c = 0; c < 2; c++) {
        const pGeo = new THREE.PlaneGeometry(0.4, 0.62, 1, 1);
        const rot = new THREE.Euler(
          0.22,
          s.ang + (c === 1 ? Math.PI * 0.5 : 0),
          0.16 * (c === 0 ? 1 : -1),
        );
        pGeo.applyMatrix4(
          new THREE.Matrix4().compose(
            plumeCenter,
            new THREE.Quaternion().setFromEuler(rot),
            new THREE.Vector3(1, 1, 1),
          ),
        );
        plumeParts.push(normalizeForMerge(pGeo, false));
        pGeo.dispose();
      }
    }
  }

  const stalkGeo = mergeGeometries(stalkParts, false)!;
  const plumeGeo = mergeGeometries(plumeParts, false)!;
  for (const p of stalkParts) p.dispose();
  for (const p of plumeParts) p.dispose();
  return { stalkGeo, plumeGeo };
}

/** Lush understory shrub mapped cleanly to the Pass 4.7 broadleaf sprig half (u: 0.015..0.485). */
function buildHighlandShrubGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const cards = [
    { x: 0, y: 0.72, z: 0, w: 1.85, h: 1.32, ry: 0.1, rx: -0.18 },
    { x: 0.12, y: 0.66, z: -0.08, w: 1.78, h: 1.26, ry: 1.25, rx: -0.15 },
    { x: -0.14, y: 0.68, z: 0.12, w: 1.72, h: 1.24, ry: 2.35, rx: -0.2 },
    { x: 0, y: 0.92, z: 0, w: 1.5, h: 1.05, ry: 0.7, rx: -0.82 },
  ];
  for (const c of cards) {
    const plane = new THREE.PlaneGeometry(c.w, c.h, 1, 1);
    const uvAttr = plane.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uvAttr.count; i++) {
      uvAttr.setX(i, 0.015 + uvAttr.getX(i) * 0.47);
    }
    const mat = new THREE.Matrix4().compose(
      new THREE.Vector3(c.x, c.y, c.z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(c.rx, c.ry, 0)),
      new THREE.Vector3(1, 1, 1),
    );
    plane.applyMatrix4(mat);
    parts.push(normalizeForMerge(plane, false));
    plane.dispose();
  }
  const merged = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  return merged;
}

function buildOrganicBoulderGeometry(): THREE.BufferGeometry {
  const raw = new THREE.IcosahedronGeometry(1.0, 1);
  const pos = raw.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const n1 = fbm2D(vx * 1.8 + 4.3, vz * 1.8 + vy * 1.4, 3, 9941);
    const n2 = fbm2D(vx * 3.4 - 2.1, vy * 3.1 + vz * 2.2, 2, 3389);
    const scale = 0.74 + n1 * 0.46 + (n2 - 0.5) * 0.24;
    const flatBase = vy < -0.35 ? 0.62 : 0.92;
    pos.setXYZ(i, vx * scale * 1.12, vy * scale * flatBase, vz * scale);
  }
  const faceted = raw.index ? raw.toNonIndexed() : raw.clone();
  raw.dispose();
  faceted.computeVertexNormals();
  return faceted;
}

function buildFallingLeafGeometry(): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(0.24, 0.16, 1, 1);
  geo.rotateX(-Math.PI * 0.25);
  return geo;
}

/**
 * Builds 12 diagonal volumetric god-ray light shafts slicing through West Approach canopy breaks
 * parallel to the ~31° Sunlit Highland sunlight vector, merged into 1 single draw call!
 */
function buildCanopyGodRayGeometry(): {
  geometry: THREE.BufferGeometry;
  shaftCount: number;
} {
  // Exact match to Sheet LD-107 ~34° sunlit preset sunDir in skyLighting.ts (beams slant upper-left -> lower-right!)
  const sunDir = new THREE.Vector3(-0.28, 0.56, -0.78).normalize();
  const upRef = new THREE.Vector3(0, 1, 0);
  const rightA = new THREE.Vector3().crossVectors(upRef, sunDir).normalize();
  const rightB = new THREE.Vector3().crossVectors(sunDir, rightA).normalize();

  // 12 curated wide golden canopy-break sunbeams slicing right across the West Approach road & wildflower slopes
  const shafts: Array<{
    x: number;
    zOffset: number;
    width: number;
    length: number;
    topLift: number;
  }> = [
    { x: -395, zOffset: 1.5, width: 8.2, length: 34, topLift: 1.5 },
    { x: -364, zOffset: 3.0, width: 8.8, length: 36, topLift: 1.0 },
    { x: -334, zOffset: 0.8, width: 8.0, length: 33, topLift: 1.2 },
    { x: -308, zOffset: 3.2, width: 9.2, length: 36, topLift: 0.9 },
    { x: -286, zOffset: 1.4, width: 8.4, length: 35, topLift: 1.4 },
    { x: -252, zOffset: 2.2, width: 9.0, length: 36, topLift: 1.2 },
    { x: -242, zOffset: 4.0, width: 10.2, length: 38, topLift: 1.3 },
    { x: -232, zOffset: 1.0, width: 9.2, length: 36, topLift: 1.0 },
    { x: -222, zOffset: 3.6, width: 10.6, length: 38, topLift: 1.2 },
    { x: -212, zOffset: 1.8, width: 9.4, length: 36, topLift: 1.1 },
    { x: -202, zOffset: 4.2, width: 9.8, length: 37, topLift: 1.3 },
    { x: -192, zOffset: 2.0, width: 8.8, length: 35, topLift: 1.0 },
  ];

  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];

  for (let s = 0; s < shafts.length; s++) {
    const sh = shafts[s];
    const gx = sh.x;
    const gz = getWestRoadZ(gx) + sh.zOffset;
    const gy = getGroundY(gx, gz);

    // Ground hit anchor sits just below the canopy break; top extends diagonally toward the sun
    const base = new THREE.Vector3(gx, gy - 0.6, gz);
    const top = base
      .clone()
      .addScaledVector(sunDir, sh.length)
      .add(new THREE.Vector3(0, sh.topLift, 0));

    // Two crossed ribbon planes angled 62° apart around sunDir so shafts look volumetric from any angle
    const crossAngles = [0.22 + (s % 3) * 0.14, 0.22 + (s % 3) * 0.14 + 1.08];
    for (const ang of crossAngles) {
      const lateral = new THREE.Vector3()
        .addScaledVector(rightA, Math.cos(ang))
        .addScaledVector(rightB, Math.sin(ang))
        .normalize();
      const faceNorm = new THREE.Vector3().crossVectors(lateral, sunDir).normalize();

      const hwBottom = sh.width * 0.64; // Beams fan gently wider as they approach the mossy road
      const hwTop = sh.width * 0.40;

      const bL = base.clone().addScaledVector(lateral, -hwBottom);
      const bR = base.clone().addScaledVector(lateral, hwBottom);
      const tR = top.clone().addScaledVector(lateral, hwTop);
      const tL = top.clone().addScaledVector(lateral, -hwTop);

      // Triangle 1: bL -> bR -> tR
      pos.push(bL.x, bL.y, bL.z, bR.x, bR.y, bR.z, tR.x, tR.y, tR.z);
      norm.push(
        faceNorm.x, faceNorm.y, faceNorm.z,
        faceNorm.x, faceNorm.y, faceNorm.z,
        faceNorm.x, faceNorm.y, faceNorm.z,
      );
      uv.push(0, 0, 1, 0, 1, 1);

      // Triangle 2: bL -> tR -> tL
      pos.push(bL.x, bL.y, bL.z, tR.x, tR.y, tR.z, tL.x, tL.y, tL.z);
      norm.push(
        faceNorm.x, faceNorm.y, faceNorm.z,
        faceNorm.x, faceNorm.y, faceNorm.z,
        faceNorm.x, faceNorm.y, faceNorm.z,
      );
      uv.push(0, 0, 1, 1, 0, 1);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  return { geometry, shaftCount: shafts.length };
}

/** Sets tight world-space boundingBox & boundingSphere on a spatially-chunked InstancedMesh for frustum culling. */
function setChunkInstancedBounds(
  mesh: THREE.InstancedMesh,
  bounds: SpatialChunkBounds,
  minY: number,
  maxY: number,
): void {
  const box = new THREE.Box3(
    new THREE.Vector3(bounds.minX - 1.5, minY - 0.5, bounds.minZ - 1.5),
    new THREE.Vector3(bounds.maxX + 1.5, maxY + 2.2, bounds.maxZ + 1.5),
  );
  const sphere = new THREE.Sphere();
  box.getBoundingSphere(sphere);
  mesh.boundingBox = box;
  mesh.boundingSphere = sphere;
  mesh.frustumCulled = true;
}

export function buildOuterBiome(materials: WorldMaterialBank): OuterBiomeBuildResult {
  const outerBiomeGroup = new THREE.Group();
  outerBiomeGroup.name = 'OUTER_BIOME';

  const rand = createPRNG(2026047);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  let outerBiomeTriangles = 0;

  // =========================================================================
  // 1. REALISTIC @dgreenheck/ez-tree FOREST (5 MEDIUM-POLY ARCHETYPES, 64m × 64m CHUNKED!)
  //    - 5 EZ-Tree Archetypes (Oak, Ash, Pine, Aspen, Gnarled Roadside Oak) pre-baked ONCE.
  //    - Partitioned into 64m × 64m frustum-culled GPU InstancedMesh chunks (strictly <= 2 species
  //      per tile so live draw calls stay comfortably < 450 on Ryzen 5 5600G).
  //    - Dynamic per-chunk castShadow = false beyond 90m from camera + custom 90m depth shader.
  //    - Keeps the LEFT (-Z) West Golden Wheat Field completely sunlit & tree-free!
  // =========================================================================
  const archetypes = buildAllEzTreeArchetypes();

  const allTreePlacements: TreePlacement[] = [];
  const speciesCounts: Record<EzTreeArchetypeId, number> = {
    oak: 0,
    ash: 0,
    pine: 0,
    aspen: 0,
    roadside_oak: 0,
  };
  const allTreeSamples: Array<{ x: number; z: number; species: EzTreeArchetypeId }> = [];

  /**
   * Deterministic biome-coherent species per 64m × 64m tile (alternating all 5 EZ-Tree species
   * across neighboring tiles) so forests look richly mixed while keeping live draw calls << 450!
   */
  const pickTileSpecies = (
    x: number,
    z: number,
    preferRoadside: boolean,
    _r: number,
  ): EzTreeArchetypeId => {
    const [tx, tz] = getSpatialTileCoords(x, z);
    const tileHash = Math.abs(tx * 73856093 ^ tz * 19349663) % 4;
    if (preferRoadside) {
      return tileHash % 2 === 0 ? 'roadside_oak' : 'oak';
    }
    if (x > 160) {
      // East Escape Valley woodland flanks: sunlit pines, aspens, ash & oak groves across tiles
      if (tileHash === 0) return 'pine';
      if (tileHash === 1) return 'aspen';
      if (tileHash === 2) return 'ash';
      return 'oak';
    }
    if (Math.abs(z) > 155 || x < -420) {
      // High surrounding hills & canyon rim: alpine pine + highland aspen/ash
      if (tileHash === 0 || tileHash === 2) return 'pine';
      return tileHash === 1 ? 'aspen' : 'ash';
    }
    // Western highland woods around West Approach: oak, ash, aspen & pine groves
    if (tileHash === 0) return 'oak';
    if (tileHash === 1) return 'ash';
    if (tileHash === 2) return 'aspen';
    return 'pine';
  };

  const isTreeLocationValid = (
    x: number,
    z: number,
    minRoadDist: number,
    minSpacing: number,
  ): boolean => {
    const octDist = getOctagonApothemDist(x, z);
    if (octDist < TOWN_APOTHEM + 12.5) return false;
    // Preserve dramatic 25m clear meadow reveal apron outside the West Gatehouse!
    if (x > -(TOWN_APOTHEM + APRON_CLEAR_WIDTH + 3.0) && x < -TOWN_APOTHEM && Math.abs(z) < 44) {
      return false;
    }
    // Keep the LEFT (-Z) Golden Wheat Field completely sunny & tree-free!
    if (isInsideWestWheatField(x, z, 2.8)) {
      return false;
    }
    // East Exit Road strictly tree-free (±64m clear sunset sightline around getEastRoadZ!)
    if (x > EAST_ROAD_START_X - 4 && x < EAST_ROAD_END_X + 60 && Math.abs(z - getEastRoadZ(x)) < 64) {
      return false;
    }
    // West Approach Road clear track (strictly >= ±4.5m off road centerline)
    if (x < -158 && Math.abs(z - getWestRoadZ(x)) < minRoadDist) return false;
    // South Cliff Trail, Waterwheel & Horn Rig sightline clearances
    if (distanceToPolylineXZ(x, z, SOUTH_TRAIL_POINTS).dist < 8.5) return false;
    if (Math.hypot(x - 10.5, z - 194.5) < 22) return false;
    if (Math.hypot(x - 24.0, z - 181.5) < 28) return false;
    // Keep out of canyon riverbed / steep cliffs
    const cz = getCanyonCenterZ(x);
    const hw = getCanyonHalfWidth(x);
    if (x > -275 && x < 540 && Math.abs(z - cz) < hw + 5.0) return false;

    const y = getGroundY(x, z);
    if (y < -2.0 || y > 48.0) return false;
    if (computeTerrainSlope(x, z) > 0.46) return false;

    if (minSpacing > 0) {
      const spSq = minSpacing * minSpacing;
      for (let i = Math.max(0, allTreeSamples.length - 180); i < allTreeSamples.length; i++) {
        const dx = allTreeSamples[i].x - x;
        const dz = allTreeSamples[i].z - z;
        if (dx * dx + dz * dz < spSq) return false;
      }
    }
    return true;
  };

  // 1A. Hero Overarching West Approach Forest Canopy Tunnel
  //     Right side (+Z) runs the full West Approach; Left side (-Z) frames the deep forest west of the golden wheat field!
  for (let x = -194; x >= -538; x -= 9.2) {
    for (const side of [-1, 1] as const) {
      if (rand() < 0.14) continue;

      const jitterX = (rand() - 0.5) * 4.2;
      const tx = x + jitterX;
      const localRoadZ = getWestRoadZ(tx);
      const lateral = 5.6 + rand() * 4.4;
      const tz = localRoadZ + side * lateral;

      if (!isTreeLocationValid(tx, tz, 5.2, 5.8)) continue;

      const species = pickTileSpecies(tx, tz, true, rand());
      const arch = archetypes[species];
      const targetH = 11.8 + rand() * 5.6;
      const sUniform = targetH / Math.max(8.5, arch.heightM);

      // Aim local +X overarching crown strictly inward toward road centerline
      const dzToRoad = localRoadZ - tz;
      const dxAlongRoad = (rand() - 0.5) * 3.5;
      const archYaw = Math.atan2(-dzToRoad, dxAlongRoad) + (rand() - 0.5) * 0.42;

      const gy = getGroundY(tx, tz);
      allTreePlacements.push({
        x: tx,
        y: gy - 0.12,
        z: tz,
        sx: sUniform * (0.94 + rand() * 0.16),
        sy: sUniform * (0.94 + rand() * 0.16),
        sz: sUniform * (0.94 + rand() * 0.16),
        ry: archYaw,
        rx: (rand() - 0.5) * 0.05,
        rz: (rand() - 0.5) * 0.05,
        species,
        tint: rand(),
        sunBias: 0.5 + rand() * 0.5,
      });
      speciesCounts[species]++;
      allTreeSamples.push({ x: tx, z: tz, species });
    }
  }

  // 1B. Deep Highland Forest, Hillside Stands, Wheat-Field Tree Line & East Escape Valley Woodland Edges
  const TARGET_TOTAL_TREES = 560;
  let attempts = 0;
  while (allTreeSamples.length < TARGET_TOTAL_TREES && attempts < 18000) {
    attempts++;
    const roll = rand();
    let x = 0;
    let z = 0;

    if (roll < 0.36) {
      // Second & third rank woodland framing the West Approach & backing the north edge of the wheat field
      x = -182 - rand() * 380;
      const side = rand() < 0.52 ? -1 : 1;
      const offset = 11.5 + Math.pow(rand(), 1.3) * 145;
      z = getWestRoadZ(x) + side * offset;
    } else if (roll < 0.58) {
      // Rolling Western Highland Hillsides
      x = -560 + rand() * 385;
      z = -255 + rand() * 485;
    } else if (roll < 0.75) {
      // North & South outer valley flanks + South Fortress exterior perimeter framing
      if (rand() < 0.35) {
        const flankSide = rand() < 0.5 ? -1 : 1;
        x = flankSide < 0 ? -152 + rand() * 102 : 56 + rand() * 98;
        z = 168 + rand() * 14;
      } else {
        x = -205 + rand() * 370;
        const side = rand() < 0.54 ? -1 : 1;
        z = side * (174 + rand() * 96);
      }
    } else if (roll < 0.89) {
      // Pass 5.2 East Escape Valley woodland edges framing the sweeping sunset highway (> ±66m clear!)
      x = 190 + rand() * 460;
      const side = rand() < 0.5 ? -1 : 1;
      z = getEastRoadZ(x) + side * (66 + Math.pow(rand(), 1.15) * 135);
    } else {
      // South River Canyon rim woodland overlooking the cliffs
      x = -220 + rand() * 480;
      const cz = getCanyonCenterZ(x);
      const hw = getCanyonHalfWidth(x);
      const side = rand() < 0.44 ? -1 : 1;
      z = cz + side * (hw + 12 + rand() * 42);
    }

    if (!isTreeLocationValid(x, z, 6.2, 5.2)) continue;

    // Leave natural sunlit wildflower glades breathing among deeper hillside stands
    const groveNoise = fbm2D(x * 0.017 + 2.1, z * 0.017 - 1.3, 2, 7421);
    const nearWestRoad = x < -184 && Math.abs(z - getWestRoadZ(x)) < 28;
    if (groveNoise < 0.28 && !nearWestRoad && rand() > 0.22) continue;

    const species = pickTileSpecies(x, z, false, rand());
    const arch = archetypes[species];
    const targetH =
      species === 'pine' || species === 'ash'
        ? 12.4 + rand() * 6.4
        : 10.6 + rand() * 5.8;
    const sUniform = targetH / Math.max(8.5, arch.heightM);
    const gy = getGroundY(x, z);

    allTreePlacements.push({
      x,
      y: gy - 0.14,
      z,
      sx: sUniform * (0.90 + rand() * 0.22),
      sy: sUniform * (0.92 + rand() * 0.20),
      sz: sUniform * (0.90 + rand() * 0.22),
      ry: rand() * Math.PI * 2,
      rx: (rand() - 0.5) * 0.06,
      rz: (rand() - 0.5) * 0.06,
      species,
      tint: rand(),
      sunBias: rand(),
    });
    speciesCounts[species]++;
    allTreeSamples.push({ x, z, species });
  }

  // Partition EZ-Trees into 64m × 64m frustum-culled GPU InstancedMesh chunks (grouped by tile + species)!
  const forestGroup = new THREE.Group();
  forestGroup.name = 'EZ_TREE_FOREST_64M_CHUNKS';
  let treeDrawCalls = 0;
  let ezTreeChunkCount = 0;

  const dynamicTreeShadowChunks: Array<{
    barkMesh: THREE.InstancedMesh;
    leafMesh: THREE.InstancedMesh;
    bounds: SpatialChunkBounds;
  }> = [];

  for (const id of EZ_TREE_ARCHETYPE_IDS) {
    const speciesList = allTreePlacements.filter((p) => p.species === id);
    if (speciesList.length === 0) continue;
    const arch = archetypes[id];
    const tileChunks = partitionIntoSpatialChunks(speciesList);

    for (const chunk of tileChunks.values()) {
      const list = chunk.items;
      const barkInst = new THREE.InstancedMesh(arch.woodGeo, materials.pineBark, list.length);
      barkInst.name = `EZ_TREE_BARK_${id.toUpperCase()}_${chunk.key}`;
      barkInst.castShadow = true;
      barkInst.receiveShadow = true;
      barkInst.customDepthMaterial = materials.treeBarkDepthMat;
      barkInst.userData.forceVisibleOnGlbExport = true;
      barkInst.userData.ezSpecies = id;

      const leafInst = new THREE.InstancedMesh(arch.foliageGeo, materials.treeFoliage, list.length);
      leafInst.name = `EZ_TREE_LEAF_${id.toUpperCase()}_${chunk.key}`;
      leafInst.castShadow = true;
      leafInst.receiveShadow = true;
      leafInst.customDepthMaterial = materials.treeFoliageDepthMat;
      leafInst.userData.forceVisibleOnGlbExport = true;
      leafInst.userData.ezSpecies = id;

      let minY = Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(p.rx, p.ry, p.rz);
        dummy.scale.set(p.sx, p.sy, p.sz);
        dummy.updateMatrix();
        barkInst.setMatrixAt(i, dummy.matrix);
        leafInst.setMatrixAt(i, dummy.matrix);

        if (p.y < minY) minY = p.y;
        const topY = p.y + arch.heightM * p.sy;
        if (topY > maxY) maxY = topY;

        // Deep rich natural highland forest greens (ZERO silvery-mint!)
        if (id === 'pine') {
          color.setRGB(0.50 + p.tint * 0.14, 0.78 + p.tint * 0.15, 0.48 + p.tint * 0.12);
        } else if (id === 'aspen') {
          // Sunlit chartreuse-gold-green aspen leaves
          color.setRGB(0.76 + p.tint * 0.22, 0.94 + p.tint * 0.14, 0.40 + p.tint * 0.12);
        } else if (id === 'ash') {
          color.setRGB(0.58 + p.tint * 0.18, 0.86 + p.tint * 0.16, 0.44 + p.tint * 0.12);
        } else if (id === 'roadside_oak') {
          color.setRGB(0.68 + p.tint * 0.20, 0.90 + p.tint * 0.15, 0.42 + p.tint * 0.12);
        } else {
          color.setRGB(0.62 + p.tint * 0.18, 0.88 + p.tint * 0.16, 0.44 + p.tint * 0.12);
        }
        leafInst.setColorAt(i, color);
      }

      barkInst.instanceMatrix.needsUpdate = true;
      leafInst.instanceMatrix.needsUpdate = true;
      if (leafInst.instanceColor) leafInst.instanceColor.needsUpdate = true;

      // Expand XZ chunk bounds by 6.5m to cover overhanging EZ-Tree crowns tightly
      const expandedBounds: SpatialChunkBounds = {
        minX: chunk.bounds.minX - 6.5,
        maxX: chunk.bounds.maxX + 6.5,
        minZ: chunk.bounds.minZ - 6.5,
        maxZ: chunk.bounds.maxZ + 6.5,
        centerX: chunk.bounds.centerX,
        centerZ: chunk.bounds.centerZ,
      };
      setChunkInstancedBounds(barkInst, expandedBounds, minY - 0.5, maxY + 1.0);
      setChunkInstancedBounds(leafInst, expandedBounds, minY - 0.5, maxY + 1.5);

      forestGroup.add(barkInst, leafInst);
      dynamicTreeShadowChunks.push({ barkMesh: barkInst, leafMesh: leafInst, bounds: expandedBounds });
      treeDrawCalls += 2;
      ezTreeChunkCount++;
      outerBiomeTriangles += list.length * (arch.woodTriangles + arch.foliageTriangles);
    }
  }

  outerBiomeGroup.add(forestGroup);

  // 1C. Pass 5.2 Golden Swaying Wheat Field on LEFT (-Z) side of West Approach + rustic border & hay bales
  const wheatResult = buildWheatFieldAndFarmBorder(materials);
  outerBiomeGroup.add(wheatResult.wheatGroup);

  // =========================================================================
  // 2. "FOREST OF GRASS" IN 64m × 64m FRUSTUM-CULLED CHUNKS (SOLID 3-TRI BLADES, ZERO alphaTest!)
  //    Layer A — Dense Meadow Carpet (0.35m–0.55m) hugging muddy road tracks & slopes
  //    Layer B — Tall Wild Grass Swells (1.0m–1.6m) billowing along tree roots, road verges & crests
  // =========================================================================
  const meadowPlacements: GrassPlacement[] = [];
  const TARGET_MEADOW = 25000;
  attempts = 0;

  while (meadowPlacements.length < TARGET_MEADOW && attempts < 110000) {
    attempts++;
    const roll = rand();
    let x = 0;
    let z = 0;

    if (roll < 0.62) {
      // Ultra-dense emerald grass carpet hugging RIGHT UP to BOTH West Approach muddy road tracks & slopes
      x = -162 - rand() * 380;
      const side = rand() < 0.5 ? -1 : 1;
      const distFromRoad = 2.65 + Math.pow(rand(), 1.95) * 24.0;
      z = getWestRoadZ(x) + side * distFromRoad;
    } else if (roll < 0.76) {
      // Dense green roadside verges hugging East Exit Road shoulders
      x = EAST_ROAD_START_X + 3 + rand() * 540;
      const side = rand() < 0.5 ? -1 : 1;
      const distFromRoad = 3.1 + Math.pow(rand(), 1.8) * 26.0;
      z = getEastRoadZ(x) + side * distFromRoad;
    } else if (roll < 0.90) {
      // Lush West Gatehouse 25m Meadow Apron & Perimeter Verge around Fortress Walls
      const ang = rand() * Math.PI * 2;
      const r = TOWN_APOTHEM + 2.6 + Math.pow(rand(), 1.32) * 46.0;
      x = Math.cos(ang) * r;
      z = Math.sin(ang) * r;
    } else {
      // South Canyon Rim, Horn Rig overlook, and sunlit woodland floor meadows
      if (rand() < 0.52) {
        x = -185 + rand() * 365;
        const cz = getCanyonCenterZ(x);
        const hw = getCanyonHalfWidth(x);
        const side = rand() < 0.62 ? -1 : 1;
        z = cz + side * (hw + 2.0 + rand() * 26.0);
      } else {
        x = -510 + rand() * 335;
        z = -175 + rand() * 350;
      }
    }

    const octDist = getOctagonApothemDist(x, z);
    if (octDist < TOWN_APOTHEM + 1.8) continue;
    if (isInsideWestWheatField(x, z, -0.4)) continue;
    if (x < -158 && Math.abs(z - getWestRoadZ(x)) < 2.60) continue;
    if (x > 158 && Math.abs(z - getEastRoadZ(x)) < 3.0) continue;
    if (distanceToPolylineXZ(x, z, SOUTH_TRAIL_POINTS).dist < 2.2) continue;
    if (Math.hypot(x - 10.5, z - 194.5) < 12.5) continue;
    if (Math.hypot(x - 24.0, z - 181.5) < 13.5) continue;

    const y = getGroundY(x, z);
    if (y < -4.0 || y > 35.0) continue;
    if (computeTerrainSlope(x, z) > 0.58) continue;

    // 0.35m – 0.55m height range with wider overlapping clump footprint -> ZERO bare ground gaps!
    const sy = 0.78 + rand() * 0.44;
    const sxz = 1.12 + rand() * 0.60;
    meadowPlacements.push({
      x,
      y: y - 0.04,
      z,
      sx: sxz,
      sy,
      sz: sxz,
      ry: rand() * Math.PI * 2,
      rx: (rand() - 0.5) * 0.1,
      rz: (rand() - 0.5) * 0.1,
      tint: rand(),
    });
  }

  // Layer B: Tall Wild Grass Swells (1.0m–1.6m billowing patches along tree roots, road verges & hill crests)
  const tallPlacements: GrassPlacement[] = [];
  const TARGET_TALL = 6000;
  attempts = 0;

  while (tallPlacements.length < TARGET_TALL && attempts < 48000) {
    attempts++;
    const roll = rand();
    let x = 0;
    let z = 0;

    if (roll < 0.54) {
      // Billowing tall grass swells clustering along West Approach verges, tree roots & hill crests
      x = -168 - rand() * 385;
      const side = rand() < 0.5 ? -1 : 1;
      const dist = 3.9 + Math.pow(rand(), 1.38) * 24.0;
      z = getWestRoadZ(x) + side * dist;
    } else if (roll < 0.72) {
      // Swaying patches framing East Exit road verges & clearings
      x = EAST_ROAD_START_X + 12 + rand() * 460;
      const side = rand() < 0.5 ? -1 : 1;
      z = getEastRoadZ(x) + side * (4.8 + Math.pow(rand(), 1.35) * 28.0);
    } else if (roll < 0.86) {
      // South River Canyon rim & upper slopes
      x = -180 + rand() * 420;
      const cz = getCanyonCenterZ(x);
      const hw = getCanyonHalfWidth(x);
      const side = rand() < 0.58 ? -1 : 1;
      z = cz + side * (hw + 2.5 + rand() * 22.0);
    } else {
      // Sunlit West Gate apron edges & woodland glades
      x = -360 + rand() * 195;
      z = -150 + rand() * 300;
    }

    const octDist = getOctagonApothemDist(x, z);
    if (octDist < TOWN_APOTHEM + 3.0) continue;
    if (isInsideWestWheatField(x, z, -0.2)) continue;
    // Keep tall grass cleanly framing the roadbed without hiding the muddy wheel tracks
    if (x < -158 && Math.abs(z - getWestRoadZ(x)) < 3.75) continue;
    if (x > 158 && Math.abs(z - getEastRoadZ(x)) < 4.2) continue;
    if (distanceToPolylineXZ(x, z, SOUTH_TRAIL_POINTS).dist < 2.8) continue;
    if (Math.hypot(x - 10.5, z - 194.5) < 13.0) continue;
    if (Math.hypot(x - 24.0, z - 181.5) < 14.5) continue;

    const y = getGroundY(x, z);
    if (y < -4.5 || y > 33.0) continue;
    if (computeTerrainSlope(x, z) > 0.54) continue;

    // Clump naturally into lush dramatic swaying patches
    const clump = fbm2D(x * 0.048 + 3.7, z * 0.048 - 5.1, 2, 4611);
    if (clump < 0.36 && rand() > 0.28) continue;

    // 1.0m – 1.6m range (base tall tuft ~1.32m)
    const sy = 0.78 + rand() * 0.44;
    const sxz = 0.92 + rand() * 0.42;
    tallPlacements.push({
      x,
      y: y - 0.05,
      z,
      sx: sxz,
      sy,
      sz: sxz,
      ry: rand() * Math.PI * 2,
      rx: (rand() - 0.5) * 0.09,
      rz: (rand() - 0.5) * 0.09,
      tint: rand(),
    });
  }

  const meadowGeo = buildSolid3TriGrassTuftGeometry('meadow');
  const tallGeo = buildSolid3TriGrassTuftGeometry('tall');
  const meadowTrisPerTuft = (meadowGeo.index?.count ?? 0) / 3;
  const tallTrisPerTuft = (tallGeo.index?.count ?? 0) / 3;

  const grassGroup = new THREE.Group();
  grassGroup.name = 'HIGHLAND_GRASS_64M_CHUNKS';

  const dynamicDistanceChunks: Array<{
    mesh: THREE.InstancedMesh;
    bounds: SpatialChunkBounds;
  }> = [...wheatResult.dynamicDistanceChunks];

  const buildGrassLayerChunks = (
    placements: GrassPlacement[],
    geo: THREE.BufferGeometry,
    mat: THREE.MeshStandardMaterial,
    prefix: string,
    isTall: boolean,
  ): number => {
    const chunks = partitionIntoSpatialChunks(placements);
    for (const chunk of chunks.values()) {
      const inst = new THREE.InstancedMesh(geo, mat, chunk.items.length);
      inst.name = `${prefix}_${chunk.key}`;
      inst.castShadow = false;
      inst.receiveShadow = true;
      inst.userData.forceVisibleOnGlbExport = true;

      let minY = Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < chunk.items.length; i++) {
        const p = chunk.items[i];
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(p.rx, p.ry, p.rz);
        dummy.scale.set(p.sx, p.sy, p.sz);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);

        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;

        // Slightly muted natural highland olive-emerald multipliers (Rule #33: never chalky or neon!)
        if (isTall) {
          color.setRGB(
            0.66 + p.tint * 0.24,
            0.78 + p.tint * 0.20,
            0.47 + p.tint * 0.16,
          );
        } else {
          color.setRGB(
            0.68 + p.tint * 0.24,
            0.80 + p.tint * 0.20,
            0.49 + p.tint * 0.16,
          );
        }
        inst.setColorAt(i, color);
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      setChunkInstancedBounds(inst, chunk.bounds, minY, maxY);

      grassGroup.add(inst);
      dynamicDistanceChunks.push({ mesh: inst, bounds: chunk.bounds });
    }
    return chunks.size;
  };

  const meadowChunkCount = buildGrassLayerChunks(
    meadowPlacements,
    meadowGeo,
    materials.flowingGrass,
    'MEADOW_GRASS_CHUNK',
    false,
  );
  const tallChunkCount = buildGrassLayerChunks(
    tallPlacements,
    tallGeo,
    materials.tallWildGrass,
    'TALL_GRASS_CHUNK',
    true,
  );

  outerBiomeTriangles +=
    Math.round(meadowPlacements.length * meadowTrisPerTuft * 0.14) +
    Math.round(tallPlacements.length * tallTrisPerTuft * 0.14);

  outerBiomeGroup.add(grassGroup);

  // =========================================================================
  // 3. INSTANCED WILDFLOWER BLOSSOM FIELDS (64m × 64m CHUNKS, SMOOTH 2D NOISE DRIFTS!)
  //    Solid low-poly 3D stems + 5-petal blossom cups (ZERO alphaTest, castShadow = false)
  //    Sweeping ribbons of pink, lavender-purple, crisp white, crimson-red & golden-yellow!
  // =========================================================================
  const wildflowerPlacements: GrassPlacement[] = [];
  const TARGET_WILDFLOWERS = 7200;
  attempts = 0;

  while (wildflowerPlacements.length < TARGET_WILDFLOWERS && attempts < 46000) {
    attempts++;
    const roll = rand();
    let x = 0;
    let z = 0;

    if (roll < 0.72) {
      // Sweeping Ghost-of-Tsushima wildflower drifts along sunlit West Approach slopes & road verges!
      x = -164 - rand() * 365;
      const side = rand() < 0.5 ? -1 : 1;
      const dist = 2.95 + Math.pow(rand(), 1.65) * 23.0;
      z = getWestRoadZ(x) + side * dist;
    } else if (roll < 0.88) {
      // Lush sunlit wildflower waves across the 25m West Gatehouse meadow apron
      x = -194 + rand() * 32;
      z = -46 + rand() * 92;
    } else {
      // Sunlit East Exit verges & woodland hillside glades
      if (rand() < 0.5) {
        x = EAST_ROAD_START_X + 12 + rand() * 360;
        const side = rand() < 0.5 ? -1 : 1;
        z = getEastRoadZ(x) + side * (4.0 + Math.pow(rand(), 1.5) * 24.0);
      } else {
        x = -460 + rand() * 270;
        z = -140 + rand() * 280;
      }
    }

    const octDist = getOctagonApothemDist(x, z);
    if (octDist < TOWN_APOTHEM + 2.2) continue;
    if (isInsideWestWheatField(x, z, -1.2)) continue;
    if (x < -158 && Math.abs(z - getWestRoadZ(x)) < 2.90) continue;
    if (x > 158 && Math.abs(z - getEastRoadZ(x)) < 3.5) continue;
    if (distanceToPolylineXZ(x, z, SOUTH_TRAIL_POINTS).dist < 2.6) continue;
    if (Math.hypot(x - 10.5, z - 194.5) < 13.0) continue;
    if (Math.hypot(x - 24.0, z - 181.5) < 14.5) continue;

    const y = getGroundY(x, z);
    if (y < -3.5 || y > 32.0) continue;
    if (computeTerrainSlope(x, z) > 0.52) continue;

    // Cluster into dense organic floral drifts rather than uniform scatter
    const driftMask = fbm2D(x * 0.036 + 1.4, z * 0.036 - 2.8, 2, 7477);
    if (driftMask < 0.34 && rand() > 0.22) continue;

    const s = 0.88 + rand() * 0.58;
    wildflowerPlacements.push({
      x,
      y: y - 0.03,
      z,
      sx: s * (0.95 + rand() * 0.30),
      sy: s * (0.90 + rand() * 0.35),
      sz: s * (0.95 + rand() * 0.30),
      ry: rand() * Math.PI * 2,
      rx: (rand() - 0.5) * 0.08,
      rz: (rand() - 0.5) * 0.08,
      tint: rand(),
    });
  }

  const wildflowerGeo = buildWildflowerClusterGeometry();
  const wildflowerTrisPerCluster = (wildflowerGeo.index?.count ?? 0) / 3;
  const wildflowerGroup = new THREE.Group();
  wildflowerGroup.name = 'WILDFLOWER_FIELDS_64M_CHUNKS';

  const wildflowerChunksMeta: Array<{
    mesh: THREE.InstancedMesh;
    maxCount: number;
  }> = [];

  const wfChunks = partitionIntoSpatialChunks(wildflowerPlacements);
  for (const chunk of wfChunks.values()) {
    const inst = new THREE.InstancedMesh(
      wildflowerGeo,
      materials.wildflowerBlossom,
      chunk.items.length,
    );
    inst.name = `WILDFLOWER_CHUNK_${chunk.key}`;
    inst.castShadow = false;
    inst.receiveShadow = true;
    inst.userData.forceVisibleOnGlbExport = true;

    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < chunk.items.length; i++) {
      const p = chunk.items[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.rx, p.ry, p.rz);
      dummy.scale.set(p.sx, p.sy, p.sz);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);

      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;

      // Smooth 2D FBM domain-warped floral drifts (pink, lavender, white, crimson, golden-yellow)
      sampleWildflowerDriftColor(p.x, p.z, color);
      inst.setColorAt(i, color);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    setChunkInstancedBounds(inst, chunk.bounds, minY, maxY);

    wildflowerGroup.add(inst);
    dynamicDistanceChunks.push({ mesh: inst, bounds: chunk.bounds });
    wildflowerChunksMeta.push({ mesh: inst, maxCount: chunk.items.length });
  }

  outerBiomeTriangles += Math.round(
    wildflowerPlacements.length * wildflowerTrisPerCluster * 0.14,
  );
  outerBiomeGroup.add(wildflowerGroup);

  // =========================================================================
  // 4. LAYER C — FEATHERY KASHFUL PLUMES (1.7m–2.3m)
  //    >= 82% along South River Canyon banks + tasteful leaning clusters tucked
  //    along shady left/right West Approach road hollows (>= 6.2m off centerline!)
  // =========================================================================
  const kashfulPlacements: InstancePlacement[] = [];
  const TARGET_KASHFUL = 1520;
  const MAX_ROAD_HOLLOW_KASHFUL = Math.floor(TARGET_KASHFUL * 0.16);
  let kashfulRiversideCount = 0;
  let kashfulRoadHollowCount = 0;
  let kashfulRoadTrackViolations = 0;
  attempts = 0;

  while (kashfulPlacements.length < TARGET_KASHFUL && attempts < 28000) {
    attempts++;
    const roll = rand();
    const isRiverside = roll < 0.84 || kashfulRoadHollowCount >= MAX_ROAD_HOLLOW_KASHFUL;
    let x = 0;
    let z = 0;
    let isLowerBank = false;

    if (isRiverside) {
      // ~84% clustered naturally along BOTH South River Canyon banks (waterline ledges + upper canyon rim)
      x = -235 + rand() * 725;
      const cz = getCanyonCenterZ(x);
      const hw = getCanyonHalfWidth(x);
      const side = rand() < 0.50 ? -1 : 1;
      isLowerBank = rand() < 0.45;
      if (isLowerBank) {
        z = cz + side * (hw - 19.0 + rand() * 14.0);
      } else {
        z = cz + side * (hw + 2.5 + rand() * 26.0);
      }
    } else {
      // ~16% tasteful leaning silver-white plumes tucked into shady left/right West Approach hollows
      x = -196 - rand() * 340;
      const side = rand() < 0.5 ? -1 : 1;
      z = getWestRoadZ(x) + side * (6.4 + Math.pow(rand(), 1.2) * 11.5);
    }

    const octDist = getOctagonApothemDist(x, z);
    if (octDist < TOWN_APOTHEM + 5.0) continue;
    if (Math.hypot(x - 10.5, z - 194.5) < 12.5) continue;
    if (Math.hypot(x - 24.0, z - 181.5) < 12.0) continue;
    // Never encroach inside ±5.8m of West Approach roadbed or ±12m of East Exit
    if (x < -158 && Math.abs(z - getWestRoadZ(x)) < 5.8) continue;
    if (x > 158 && Math.abs(z) < 12.0) continue;

    const y = getGroundY(x, z);
    if (isRiverside) {
      if (isLowerBank) {
        if (y < RIVER_WATER_Y - 0.3 || y > RIVER_WATER_Y + 18.0) continue;
        if (computeTerrainSlope(x, z) > 2.2) continue;
      } else {
        if (y < -6.0 || y > 16.0) continue;
        if (computeTerrainSlope(x, z) > 0.72) continue;
      }
    } else {
      if (y < -2.0 || y > 26.0) continue;
      if (computeTerrainSlope(x, z) > 0.56) continue;
    }

    const clump = fbm2D(x * 0.045 + 5.2, z * 0.045 - 2.9, 2, 6217);
    if (clump < 0.36 && rand() > 0.22) continue;

    if (isRiverside) kashfulRiversideCount++;
    else kashfulRoadHollowCount++;
    if (x < -158 && Math.abs(z - getWestRoadZ(x)) < 5.2) kashfulRoadTrackViolations++;

    const s = 0.84 + rand() * 0.32; // Keeps plume cluster strictly in 1.7m–2.3m range
    kashfulPlacements.push({
      x,
      y: y - 0.06,
      z,
      sx: s * (0.9 + rand() * 0.28),
      sy: s,
      sz: s * (0.9 + rand() * 0.28),
      ry: rand() * Math.PI * 2,
      rx: (rand() - 0.5) * 0.1,
      rz: (rand() - 0.5) * 0.1,
      tint: rand(),
    });
  }

  const kashfulGeos = buildKashfulGeometries();
  const kashfulStalks = new THREE.InstancedMesh(
    kashfulGeos.stalkGeo,
    materials.kashfulStalk,
    kashfulPlacements.length,
  );
  kashfulStalks.name = 'RIVERSIDE_KASHFUL_STALKS';
  kashfulStalks.castShadow = false;
  kashfulStalks.receiveShadow = true;

  const kashfulPlumes = new THREE.InstancedMesh(
    kashfulGeos.plumeGeo,
    materials.kashfulPlume,
    kashfulPlacements.length,
  );
  kashfulPlumes.name = 'RIVERSIDE_KASHFUL_PLUMES';
  kashfulPlumes.castShadow = false;
  kashfulPlumes.receiveShadow = false;

  for (let i = 0; i < kashfulPlacements.length; i++) {
    const p = kashfulPlacements[i];
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(p.rx, p.ry, p.rz);
    dummy.scale.set(p.sx, p.sy, p.sz);
    dummy.updateMatrix();
    kashfulStalks.setMatrixAt(i, dummy.matrix);
    kashfulPlumes.setMatrixAt(i, dummy.matrix);

    const lum = 0.88 + p.tint * 0.12;
    color.setRGB(lum, lum * 0.99, lum * 0.95);
    kashfulPlumes.setColorAt(i, color);
  }
  kashfulStalks.instanceMatrix.needsUpdate = true;
  kashfulPlumes.instanceMatrix.needsUpdate = true;
  if (kashfulPlumes.instanceColor) kashfulPlumes.instanceColor.needsUpdate = true;
  kashfulStalks.computeBoundingSphere();
  kashfulPlumes.computeBoundingSphere();
  outerBiomeGroup.add(kashfulStalks, kashfulPlumes);

  outerBiomeTriangles +=
    kashfulPlacements.length *
    (Math.floor(kashfulGeos.stalkGeo.attributes.position.count / 3) +
      Math.floor(kashfulGeos.plumeGeo.attributes.position.count / 3));

  // =========================================================================
  // 5. VOLUMETRIC CANOPY GOD RAYS (12 DIAGONAL SHAFTS MERGED INTO 1 DRAW CALL!)
  //    Tagged userData.excludeFromGlbExport = true so Blender .glb stays 100% clean.
  // =========================================================================
  const { geometry: godRayGeo, shaftCount: godRayShaftCount } =
    buildCanopyGodRayGeometry();
  const godRaysMesh = new THREE.Mesh(godRayGeo, materials.canopyGodRay);
  godRaysMesh.name = 'CANOPY_GOD_RAYS';
  godRaysMesh.castShadow = false;
  godRaysMesh.receiveShadow = false;
  godRaysMesh.renderOrder = 3;
  godRaysMesh.userData.excludeFromGlbExport = true;
  outerBiomeGroup.add(godRaysMesh);

  // =========================================================================
  // 6. DRIFTING SUNLIT LEAVES & BLOSSOM PETALS (480 PARTICLES, excludeFromGlbExport = true)
  // =========================================================================
  const LEAF_COUNT = 480;
  const leafGeo = buildFallingLeafGeometry();
  const leavesMesh = new THREE.InstancedMesh(leafGeo, materials.fallingLeaf, LEAF_COUNT);
  leavesMesh.name = 'FALLING_LEAVES_PARTICLES';
  leavesMesh.castShadow = false;
  leavesMesh.receiveShadow = false;
  leavesMesh.userData.excludeFromGlbExport = true;
  leavesMesh.frustumCulled = false;

  interface LeafParticle {
    x: number;
    y: number;
    z: number;
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    maxAlt: number;
    speedMult: number;
    fallSpeed: number;
    phase: number;
    spinX: number;
    spinY: number;
    spinZ: number;
    scale: number;
  }

  const leafParticles: LeafParticle[] = [];
  // Mix of sunlit forest leaves + drifting pink, white, lavender & golden blossom petals
  const leafPetalPalette = [
    new THREE.Color('#7db844'), // Sunlit forest leaf
    new THREE.Color('#5a9238'), // Emerald leaf
    new THREE.Color('#f49ab9'), // Soft pink blossom petal
    new THREE.Color('#fff9ee'), // Crisp white petal
    new THREE.Color('#b692ef'), // Lavender blossom petal
    new THREE.Color('#f6cc4d'), // Golden wildflower petal
    new THREE.Color('#d2ba5e'), // Warm sunlit leaf
  ];

  for (let i = 0; i < LEAF_COUNT; i++) {
    const zone = i % 10;
    let minX = -460;
    let maxX = -165;
    let minZ = -68;
    let maxZ = 68;
    let maxAlt = 15;

    if (zone >= 6 && zone < 8) {
      minX = -100;
      maxX = 160;
      minZ = 152;
      maxZ = 256;
      maxAlt = 28;
    } else if (zone >= 8) {
      minX = 160;
      maxX = 420;
      minZ = -65;
      maxZ = 65;
      maxAlt = 14;
    }

    const x = minX + rand() * (maxX - minX);
    const z = minZ + rand() * (maxZ - minZ);
    const gy = getGroundY(x, z);
    const y = gy + 0.6 + rand() * maxAlt;

    leafParticles.push({
      x,
      y,
      z,
      minX,
      maxX,
      minZ,
      maxZ,
      maxAlt,
      speedMult: 0.72 + rand() * 0.65,
      fallSpeed: 0.42 + rand() * 0.58,
      phase: rand() * Math.PI * 2,
      spinX: (rand() - 0.5) * 3.4,
      spinY: (rand() - 0.5) * 2.9,
      spinZ: (rand() - 0.5) * 3.8,
      scale: 0.65 + rand() * 0.85,
    });
    leavesMesh.setColorAt(i, leafPetalPalette[Math.floor(rand() * leafPetalPalette.length)]);
  }
  if (leavesMesh.instanceColor) leavesMesh.instanceColor.needsUpdate = true;
  outerBiomeGroup.add(leavesMesh);

  // =========================================================================
  // 7. LUSH HIGHLAND SHRUBS (380 UNDERSTORY & SOUTH WALL PERIMETER CLUSTERS, castShadow = false!)
  // =========================================================================
  const shrubPlacements: InstancePlacement[] = [];
  const MAX_SHRUBS = 380;
  attempts = 0;
  while (shrubPlacements.length < MAX_SHRUBS && attempts < 4600) {
    attempts++;
    const roll = rand();
    let x = 0;
    let z = 0;

    if (roll < 0.44) {
      x = -190 - rand() * 380;
      const side = rand() < 0.5 ? -1 : 1;
      z = getWestRoadZ(x) + side * (5.4 + Math.pow(rand(), 1.35) * 18.0);
    } else if (roll < 0.64) {
      x = -540 + rand() * 345;
      z = -255 + rand() * 410;
    } else if (roll < 0.80) {
      // Scrub bushes hugging the outer South Fortress wall apron & canyon lip (away from overlook sightline!)
      x = -135 + rand() * 270;
      z = 160.2 + rand() * 14.5;
    } else {
      x = -210 + rand() * 430;
      const cz = getCanyonCenterZ(x);
      const hw = getCanyonHalfWidth(x);
      const side = rand() < 0.65 ? -1 : 1;
      z = cz + side * (hw + 4.5 + rand() * 14.0);
    }

    const octDist = getOctagonApothemDist(x, z);
    if (octDist < TOWN_APOTHEM + 2.4) continue;
    if (x > -(TOWN_APOTHEM + APRON_CLEAR_WIDTH) && x < -TOWN_APOTHEM && Math.abs(z) < 42) {
      continue;
    }
    if (isInsideWestWheatField(x, z, 1.5)) continue;
    if (x < -155 && Math.abs(z - getWestRoadZ(x)) < 5.0) continue;
    if (x > 155 && Math.abs(z - getEastRoadZ(x)) < 5.0) continue;
    // Keep South Cliff overlook pocket & horn sightline completely open
    if (x > 26 && x < 50 && z > 163.5 && z < 174.5) continue;
    if (Math.hypot(x - 24, z - 181.5) < 18) continue;

    const y = getGroundY(x, z);
    if (y < -5.0 || y > 38.0) continue;
    if (computeTerrainSlope(x, z) > 0.5) continue;

    const s = 0.78 + rand() * 0.95;
    shrubPlacements.push({
      x,
      y: y - 0.1,
      z,
      sx: s * (0.9 + rand() * 0.35),
      sy: s * (0.72 + rand() * 0.34),
      sz: s * (0.9 + rand() * 0.35),
      ry: rand() * Math.PI * 2,
      rx: 0,
      rz: 0,
      tint: rand(),
    });
  }

  const shrubGeo = buildHighlandShrubGeometry();
  const shrubsMesh = new THREE.InstancedMesh(
    shrubGeo,
    materials.highlandShrub,
    shrubPlacements.length,
  );
  shrubsMesh.name = 'HIGHLAND_SHRUBS_INSTANCED';
  shrubsMesh.castShadow = false;
  shrubsMesh.receiveShadow = true;

  for (let i = 0; i < shrubPlacements.length; i++) {
    const p = shrubPlacements[i];
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(p.rx, p.ry, p.rz);
    dummy.scale.set(p.sx, p.sy, p.sz);
    dummy.updateMatrix();
    shrubsMesh.setMatrixAt(i, dummy.matrix);

    color.setRGB(0.62 + p.tint * 0.22, 0.78 + p.tint * 0.18, 0.52 + p.tint * 0.14);
    shrubsMesh.setColorAt(i, color);
  }
  shrubsMesh.instanceMatrix.needsUpdate = true;
  if (shrubsMesh.instanceColor) shrubsMesh.instanceColor.needsUpdate = true;
  shrubsMesh.computeBoundingSphere();
  outerBiomeGroup.add(shrubsMesh);

  outerBiomeTriangles +=
    shrubPlacements.length * Math.floor(shrubGeo.attributes.position.count / 3);

  // =========================================================================
  // 8. ORGANIC MOSSY LIMESTONE BOULDERS + RIVER RAPIDS ROCKS
  // =========================================================================
  const boulderPlacements: InstancePlacement[] = [];
  const MAX_BOULDERS = 220;
  attempts = 0;
  while (boulderPlacements.length < MAX_BOULDERS && attempts < 3600) {
    attempts++;
    const roll = rand();
    let x = 0;
    let z = 0;

    if (roll < 0.36) {
      x = -194 - rand() * 380;
      const side = rand() < 0.5 ? -1 : 1;
      z = getWestRoadZ(x) + side * (5.6 + rand() * 36.0);
    } else if (roll < 0.72) {
      x = -240 + rand() * 560;
      const cz = getCanyonCenterZ(x);
      const hw = getCanyonHalfWidth(x);
      const side = rand() < 0.55 ? -1 : 1;
      z = cz + side * (hw - 10.0 + rand() * 22.0);
    } else {
      x = -190 + rand() * 520;
      const cz = getCanyonCenterZ(x);
      const side = rand() < 0.5 ? -1 : 1;
      z = cz + side * (6.0 + rand() * 18.0);
    }

    const octDist = getOctagonApothemDist(x, z);
    if (octDist < TOWN_APOTHEM + 4.5) continue;
    if (x > -(TOWN_APOTHEM + APRON_CLEAR_WIDTH + 1.5) && x < -TOWN_APOTHEM && Math.abs(z) < 44) {
      continue;
    }
    if (x > EAST_ROAD_START_X - 2 && x < EAST_ROAD_END_X && Math.abs(z) < 62) {
      continue;
    }
    if (x < -158 && Math.abs(z - getWestRoadZ(x)) < 5.0) continue;
    if (x > 25 && x < 52 && z > 163 && z < 175) continue;
    if (Math.hypot(x - 10.5, z - 194.5) < 13.5) continue;
    if (Math.hypot(x - 24.0, z - 181.5) < 16.0) continue;

    const y = getGroundY(x, z);
    if (y > 46.0 || y < RIVER_WATER_Y + 3.0) continue;
    if (computeTerrainSlope(x, z) > 0.45) continue;

    const s = 0.85 + Math.pow(rand(), 1.4) * 2.7;
    const finalY = y - s * 0.45;

    boulderPlacements.push({
      x,
      y: finalY,
      z,
      sx: s * (0.9 + rand() * 0.55),
      sy: s * (0.65 + rand() * 0.42),
      sz: s * (0.85 + rand() * 0.5),
      ry: rand() * Math.PI * 2,
      rx: (rand() - 0.5) * 0.25,
      rz: (rand() - 0.5) * 0.25,
      tint: rand(),
    });
  }

  const boulderGeo = buildOrganicBoulderGeometry();
  const bouldersMesh = new THREE.InstancedMesh(
    boulderGeo,
    materials.limestoneCliff,
    boulderPlacements.length,
  );
  bouldersMesh.name = 'HIGHLAND_BOULDERS_INSTANCED';
  bouldersMesh.castShadow = false;
  bouldersMesh.receiveShadow = true;

  for (let i = 0; i < boulderPlacements.length; i++) {
    const p = boulderPlacements[i];
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(p.rx, p.ry, p.rz);
    dummy.scale.set(p.sx, p.sy, p.sz);
    dummy.updateMatrix();
    bouldersMesh.setMatrixAt(i, dummy.matrix);

    color.setHSL(0.14 + p.tint * 0.05, 0.07 + p.tint * 0.06, 0.76 + p.tint * 0.2);
    bouldersMesh.setColorAt(i, color);
  }
  bouldersMesh.instanceMatrix.needsUpdate = true;
  if (bouldersMesh.instanceColor) bouldersMesh.instanceColor.needsUpdate = true;
  bouldersMesh.computeBoundingSphere();
  outerBiomeGroup.add(bouldersMesh);

  outerBiomeTriangles +=
    boulderPlacements.length * Math.floor(boulderGeo.attributes.position.count / 3);

  const stats: OuterBiomeStats = {
    oakCount: speciesCounts.oak,
    ashCount: speciesCounts.ash,
    beechCount: speciesCounts.ash,
    pineCount: speciesCounts.pine,
    aspenCount: speciesCounts.aspen,
    roadsideCount: speciesCounts.roadside_oak,
    treeCount: allTreeSamples.length,
    treeDrawCalls,
    ezTreeChunkCount,
    wheatCount: wheatResult.stats.wheatCount,
    westWheatCount: wheatResult.stats.westWheatCount,
    eastWheatCount: wheatResult.stats.eastWheatCount,
    wheatChunkCount: wheatResult.stats.wheatChunkCount,
    wheatHayBaleCount: wheatResult.stats.hayBaleCount,
    meadowGrassCount: meadowPlacements.length,
    tallGrassCount: tallPlacements.length,
    wildflowerCount: wildflowerPlacements.length,
    kashfulCount: kashfulPlacements.length,
    kashfulRiversideCount,
    kashfulRiversideRatio:
      kashfulPlacements.length > 0 ? kashfulRiversideCount / kashfulPlacements.length : 1,
    kashfulRoadHollowCount,
    kashfulRoadTrackViolations,
    godRayShaftCount,
    shrubCount: shrubPlacements.length,
    boulderCount: boulderPlacements.length,
    grassChunkCount: meadowChunkCount + tallChunkCount,
    wildflowerChunkCount: wfChunks.size,
    totalSpatialChunks:
      meadowChunkCount +
      tallChunkCount +
      wfChunks.size +
      wheatResult.stats.wheatChunkCount +
      ezTreeChunkCount,
    outerBiomeTriangles,
    treeSamples: allTreeSamples,
  };
  outerBiomeGroup.userData.biomeStats = stats;

  // =========================================================================
  // 9. LIVE CONTROLS + PER-FRAME 64m CHUNK CULLING + DRIFTING LEAF/PETAL PHYSICS
  // =========================================================================
  const setGodRaysEnabled = (enabled: boolean): void => {
    godRaysMesh.visible = enabled;
    materials.setGodRaysEnabled(enabled);
  };

  let blossomDensity01 = 0.85;
  const setBlossomDensity = (density01: number): void => {
    blossomDensity01 = Math.max(0, Math.min(1, density01));
    for (let i = 0; i < wildflowerChunksMeta.length; i++) {
      const m = wildflowerChunksMeta[i];
      m.mesh.count = Math.round(m.maxCount * blossomDensity01);
    }
  };
  setBlossomDensity(blossomDensity01);

  let lastCullCamX = Number.NaN;
  let lastCullCamZ = Number.NaN;

  const updateSpatialCulling = (camX: number, camZ: number): void => {
    if (
      Math.abs(camX - lastCullCamX) < 1.5 &&
      Math.abs(camZ - lastCullCamZ) < 1.5
    ) {
      return;
    }
    lastCullCamX = camX;
    lastCullCamZ = camZ;

    for (let i = 0; i < dynamicDistanceChunks.length; i++) {
      const c = dynamicDistanceChunks[i];
      c.mesh.visible = isGrassChunkVisible(camX, camZ, c.bounds);
    }

    // Dynamic 90m shadow-casting guard on every 64m × 64m EZ-Tree forest chunk!
    for (let i = 0; i < dynamicTreeShadowChunks.length; i++) {
      const tc = dynamicTreeShadowChunks[i];
      const cast = shouldTreeChunkCastShadow(camX, camZ, tc.bounds);
      tc.barkMesh.castShadow = cast;
      tc.leafMesh.castShadow = cast;
    }
  };

  const update = (
    dt: number,
    elapsedSec: number,
    windStrength: number,
    cameraPos?: THREE.Vector3,
  ): void => {
    if (cameraPos) {
      updateSpatialCulling(cameraPos.x, cameraPos.z);
    }

    const windSpeed = 1.6 + windStrength * 11.0;
    const wx = 0.86 * windSpeed;
    const wz = 0.51 * windSpeed;

    for (let i = 0; i < LEAF_COUNT; i++) {
      const p = leafParticles[i];
      const swirl = Math.sin(elapsedSec * 1.8 + p.phase) * (0.45 + windStrength * 1.05);
      p.x += (wx * p.speedMult + swirl * 0.35) * dt;
      p.z += (wz * p.speedMult + Math.cos(elapsedSec * 1.5 + p.phase) * 0.65) * dt;
      p.y -=
        (p.fallSpeed * (1.0 - windStrength * 0.25) +
          Math.sin(elapsedSec * 2.4 + p.phase) * 0.26) *
        dt;

      if (p.x > p.maxX) p.x = p.minX + (p.x - p.maxX);
      if (p.x < p.minX) p.x = p.maxX - (p.minX - p.x);
      if (p.z > p.maxZ) p.z = p.minZ + (p.z - p.maxZ);
      if (p.z < p.minZ) p.z = p.maxZ - (p.minZ - p.z);

      const floorY = Math.max(RIVER_WATER_Y + 0.4, getGroundY(p.x, p.z) + 0.35);
      if (p.y < floorY) {
        p.y = floorY + p.maxAlt * (0.68 + 0.32 * Math.abs(Math.sin(p.phase + elapsedSec)));
      }

      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(
        elapsedSec * p.spinX + p.phase,
        elapsedSec * p.spinY + p.phase * 1.3,
        elapsedSec * p.spinZ,
      );
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      leavesMesh.setMatrixAt(i, dummy.matrix);
    }
    leavesMesh.instanceMatrix.needsUpdate = true;
  };

  // Seed initial culling around West Approach and frame-0 leaf/petal drift
  updateSpatialCulling(-265, -4.5);
  update(0.016, 0, 0.58);

  return {
    outerBiomeGroup,
    treeCount: allTreeSamples.length,
    grassCount: meadowPlacements.length,
    tallGrassCount: tallPlacements.length,
    wildflowerCount: wildflowerPlacements.length,
    kashfulCount: kashfulPlacements.length,
    shrubCount: shrubPlacements.length,
    boulderCount: boulderPlacements.length,
    stats,
    setGodRaysEnabled,
    setBlossomDensity,
    update,
  };
}
