import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { WorldMaterialBank } from '../engine/materials';
import { createPRNG, fbm2D } from '../engine/prng';
import {
  EAST_ROAD_END_X,
  EAST_ROAD_START_X,
  RIVER_WATER_Y,
  ROAD_WIDTH,
  SOUTH_TRAIL_POINTS,
  TOWN_APOTHEM,
  WALL_INNER_APOTHEM,
  WEST_ROAD_END_X,
  WEST_ROAD_START_X,
  distanceToPolylineXZ,
  getCanyonCenterZ,
  getCanyonHalfWidth,
  getGroundY,
  getOctagonApothemDist,
  getWestRoadSlope,
  getWestRoadZ,
  placeOnGround,
  registerSolidFootprint,
  smoothstep,
} from '../engine/spatialLock';
import { RIVER_BOULDER_WAKES } from './pass5AlpineRiver';
import {
  OUTER_ROAD_STYLES,
  getEastRoadSlope,
  getEastRoadZ,
  sampleOuterRoadProfile,
  sampleOuterRoadWidthScale,
  type OuterRoadStyle,
} from './roadProfile';

/**
 * Pass 1 + Pass 4.5 + Pass 5 Macro Terrain, Roads, Fast-Flowing South Canyon River (-30m),
 * 16 Instanced Emerging River Boulders, and Dramatic Stepped Limestone Cliff Ledges.
 */

export interface TerrainBuildResult {
  terrainGroup: THREE.Group;
  streetsGuideGroup: THREE.Group;
  mistPlanes: THREE.Mesh[];
  updateMist: (elapsedSec: number) => void;
}

function buildHighlandTerrainMesh(materials: WorldMaterialBank): THREE.Mesh {
  const widthX = 2900;
  const depthZ = 2100;
  const centerX = 360;
  const segX = 272;
  const segZ = 224;

  const geo = new THREE.PlaneGeometry(widthX, depthZ, segX, segZ);
  geo.rotateX(-Math.PI / 2);
  geo.translate(centerX, 0, 0);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);

  const colTurf = new THREE.Color('#4a9228');
  const colSunlitRidge = new THREE.Color('#76bd34');
  const colEastGoldMeadow = new THREE.Color('#80b438');
  const colHollow = new THREE.Color('#28641d');
  const colForestFloor = new THREE.Color('#22541a');
  const colApron = new THREE.Color('#529a2c');
  const colRoadShoulder = new THREE.Color('#3e7822');
  const colCliff = new THREE.Color('#6b7378');
  const colCliffDark = new THREE.Color('#3d444b');
  const colRiverbed = new THREE.Color('#1f343f');
  const colMountain = new THREE.Color('#3a5c3a');
  const colPeak = new THREE.Color('#708492');
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = getGroundY(x, z);
    pos.setY(i, y);

    const gx = getGroundY(x + 2.5, z) - getGroundY(x - 2.5, z);
    const gz = getGroundY(x, z + 2.5) - getGroundY(x, z - 2.5);
    const slope = Math.hypot(gx, gz) / 5.0;

    const octDist = getOctagonApothemDist(x, z);
    const nPatch = fbm2D(x * 0.011, z * 0.011, 3, 551);
    const nDetail = fbm2D(x * 0.029, z * 0.029, 2, 1907);

    // Rich emerald hollows blending up to sunlit chartreuse-green meadow ridges
    tmp.copy(colHollow).lerp(colTurf, smoothstep(0.24, 0.58, nPatch));
    const ridgeMix = Math.max(smoothstep(0.55, 0.85, nPatch), smoothstep(4.0, 22.0, y) * 0.72);
    tmp.lerp(colSunlitRidge, ridgeMix * (0.58 + nDetail * 0.25));

    // Darker mossy woodland shade beneath the Western highland forest canopy
    if (x < -176 && y > -2.0) {
      const forestT = smoothstep(-176, -240, x) * (0.45 + 0.55 * nDetail);
      tmp.lerp(colForestFloor, forestT * 0.55);
    }

    // Warm green-gold sunlit foothills across the East Escape valley (Band 1 & Band 2)
    if (x > 185 && x < 1020 && y > -4.5 && y < 38.0) {
      const eastMeadowT = smoothstep(185, 320, x) * (1.0 - smoothstep(820, 1020, x));
      tmp.lerp(colEastGoldMeadow, eastMeadowT * (0.34 + 0.32 * nPatch));
    }

    if (octDist <= TOWN_APOTHEM + 28) {
      const apronT = 1.0 - smoothstep(TOWN_APOTHEM + 18, TOWN_APOTHEM + 30, octDist);
      tmp.lerp(colApron, apronT * 0.65);
    }

    // Lush mossy verge hugging the dirt roads (brown mud stays strictly on the road ribbon)
    if (x < -158 && x > -570) {
      const dWest = Math.abs(z - getWestRoadZ(x));
      if (dWest < 9.0) {
        const sT = 1.0 - smoothstep(3.2, 8.8, dWest);
        tmp.lerp(colRoadShoulder, sT * 0.55);
      }
    } else if (x > 158 && x < EAST_ROAD_END_X + 20) {
      const dEast = Math.abs(z - getEastRoadZ(Math.min(x, EAST_ROAD_END_X)));
      if (dEast < 9.0) {
        const sT = 1.0 - smoothstep(3.2, 8.8, dEast);
        tmp.lerp(colRoadShoulder, sT * 0.55);
      }
    }

    if (slope > 0.3 || y < -5.5) {
      const cliffT = Math.max(smoothstep(0.28, 0.9, slope), smoothstep(-2.8, -13.0, y));
      const strata = Math.sin(y * 0.72 + nPatch * 2.8) * 0.5 + 0.5;
      const rockCol = tmp.clone().copy(colCliffDark).lerp(colCliff, strata);
      tmp.lerp(rockCol, cliffT);
    }

    if (y < -37.0) {
      tmp.lerp(colRiverbed, smoothstep(-37.0, -45.0, y));
    }

    if (y > 32.0) {
      const mtnT = smoothstep(30.0, 96.0, y);
      tmp.lerp(colMountain, mtnT * 0.78);
      if (y > 96.0) {
        // Keep alpine peak vertex color clean neutral rock-grey so the Pass 5 world-space snow & slate shader reads crisply
        tmp.lerp(colPeak, smoothstep(96.0, 175.0, y) * 0.85);
      }
    }

    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(geo, materials.terrain);
  mesh.name = 'HIGHLAND_VALLEY_TERRAIN';
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}

function buildRoadRibbon(
  name: string,
  samplePoint: (t: number) => { x: number; z: number; nx: number; nz: number },
  lengthSegments: number,
  width: number,
  heightLift: number,
  camberHeight: number,
  material: THREE.Material,
  style: OuterRoadStyle,
): THREE.Mesh {
  // High-resolution 22-column cross-section so 3D churned mud berms, mounds & sunken uneven hollows sculpt physically!
  const crossSegs = 22;
  const cols = crossSegs + 1;
  const rows = lengthSegments + 1;

  const positions = new Float32Array(rows * cols * 3);
  const uvs = new Float32Array(rows * cols * 2);
  const roadProfiles = new Float32Array(rows * cols * 4);
  const indices: number[] = [];

  for (let i = 0; i < rows; i++) {
    const t = i / lengthSegments;
    const { x, z, nx, nz } = samplePoint(t);
    // Lock width strictly near the gate thresholds (t < 0.04 or t > 0.96), vary organically everywhere else
    const endCalm = smoothstep(0.0, 0.05, t) * (1.0 - smoothstep(0.95, 1.0, t));
    const { leftScale, rightScale } = sampleOuterRoadWidthScale(x, z, style);
    const effLeft = 1.0 + (leftScale - 1.0) * endCalm;
    const effRight = 1.0 + (rightScale - 1.0) * endCalm;

    for (let j = 0; j < cols; j++) {
      const u = j / crossSegs;
      const signed = (u - 0.5) * 2.0; // -1..+1
      const halfSpan = (signed < 0 ? effLeft : effRight) * (width * 0.5);
      const lateral = signed * halfSpan;
      const vx = x + nx * lateral;
      const vz = z + nz * lateral;

      const prof = sampleOuterRoadProfile(vx, vz, u, camberHeight, style);
      const vy = getGroundY(vx, vz) + heightLift + prof.deltaY;

      const idx = i * cols + j;
      positions[idx * 3] = vx;
      positions[idx * 3 + 1] = vy;
      positions[idx * 3 + 2] = vz;

      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = t;

      roadProfiles[idx * 4] = u;
      roadProfiles[idx * 4 + 1] = prof.mudHeightNorm;
      roadProfiles[idx * 4 + 2] = prof.waterTable;
      roadProfiles[idx * 4 + 3] = style.archetypeId;
    }
  }

  for (let i = 0; i < lengthSegments; i++) {
    for (let j = 0; j < crossSegs; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = (i + 1) * cols + j;
      const d = c + 1;
      // Winding (a, b, c) & (b, d, c) ensures (b - a) x (c - a) = (+normal_lateral) x (+tangent) = +Y upward!
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aRoadProfile', new THREE.BufferAttribute(roadProfiles, 4));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(geo, material);
  mesh.name = name;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}

/**
 * 1-draw-call natural mud-half-buried fieldstones tucked along the grassy outer verges
 * (never placed like artificial stepping stones in the middle of the muddy wheel track!).
 */
function buildRoadWearStones(materials: WorldMaterialBank): THREE.InstancedMesh {
  const rng = createPRNG(60417);
  const stoneGeo = new THREE.DodecahedronGeometry(0.32, 0);
  stoneGeo.scale(1.25, 0.42, 0.92);
  const placements: Array<{ x: number; y: number; z: number; rx: number; ry: number; rz: number; sx: number; sy: number; sz: number; tint: number }> = [];

  // Half-buried fieldstones along West Approach muddy verge shoulders
  for (let i = 0; i < 28; i++) {
    const t = Math.pow(rng(), 1.25);
    const x = WEST_ROAD_END_X - 6 - t * 310;
    const roadZ = getWestRoadZ(x);
    const slope = getWestRoadSlope(x);
    const latOffset = (rng() < 0.5 ? -1 : 1) * (2.85 + rng() * 1.15);
    const z = roadZ + latOffset;
    const y = getGroundY(x, z) + 0.04;
    placements.push({
      x,
      y,
      z,
      rx: (rng() - 0.5) * 0.25,
      ry: Math.atan(slope) + rng() * Math.PI,
      rz: (rng() - 0.5) * 0.25,
      sx: 0.55 + rng() * 0.85,
      sy: 0.65 + rng() * 0.55,
      sz: 0.55 + rng() * 0.85,
      tint: 0.65 + rng() * 0.25,
    });
  }

  // Half-buried fieldstones along East Exit muddy verge shoulders
  for (let i = 0; i < 28; i++) {
    const t = Math.pow(rng(), 1.2);
    const x = EAST_ROAD_START_X + 6 + t * 360;
    const roadZ = getEastRoadZ(x);
    const slope = getEastRoadSlope(x);
    const latOffset = (rng() < 0.5 ? -1 : 1) * (2.85 + rng() * 1.15);
    const z = roadZ + latOffset;
    const y = getGroundY(x, z) + 0.04;
    placements.push({
      x,
      y,
      z,
      rx: (rng() - 0.5) * 0.25,
      ry: Math.atan(slope) + rng() * Math.PI,
      rz: (rng() - 0.5) * 0.25,
      sx: 0.55 + rng() * 0.85,
      sy: 0.65 + rng() * 0.55,
      sz: 0.55 + rng() * 0.85,
      tint: 0.72 + rng() * 0.25,
    });
  }

  const inst = new THREE.InstancedMesh(stoneGeo, materials.limestoneCliff, placements.length);
  inst.name = 'ROAD_WEAR_STONES_INSTANCED';
  inst.castShadow = false;
  inst.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  placements.forEach((p, idx) => {
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(p.rx, p.ry, p.rz);
    dummy.scale.set(p.sx, p.sy, p.sz);
    dummy.updateMatrix();
    inst.setMatrixAt(idx, dummy.matrix);
    color.setRGB(p.tint * 0.82, p.tint * 0.76, p.tint * 0.66);
    inst.setColorAt(idx, color);
  });
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.computeBoundingSphere();
  return inst;
}

/**
 * Pass 5 Fast-Flowing Wall-to-Wall South Canyon River (-30.0m, +Y upward normals, zero opaque canyon floor fog).
 */
function buildSouthCanyonRiver(materials: WorldMaterialBank): {
  riverMesh: THREE.Mesh;
  updateMist: (elapsedSec: number) => void;
} {
  const startX = -350;
  const endX = 735;
  const segs = 200;
  const cols = 15;
  const positions = new Float32Array((segs + 1) * cols * 3);
  const uvs = new Float32Array((segs + 1) * cols * 2);
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = startX + (endX - startX) * t;
    const cz = getCanyonCenterZ(x);
    // Span wall-to-wall (+24% tuck into limestone canyon banks at y = -30.0m) with zero dry edge gaps
    const halfW = getCanyonHalfWidth(x) * 1.24;

    for (let j = 0; j < cols; j++) {
      const u = j / (cols - 1);
      const z = cz + (u - 0.5) * halfW * 2;
      const idx = i * cols + j;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = RIVER_WATER_Y;
      positions[idx * 3 + 2] = z;

      uvs[idx * 2] = t;
      uvs[idx * 2 + 1] = u;
    }
  }

  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = (i + 1) * cols + j;
      const d = c + 1;
      // Winding (a, b, c) & (b, d, c) guarantees (b - a) x (c - a) = (0, 0, +dz) x (+dx, 0, 0) = +Y upward normals!
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const riverMesh = new THREE.Mesh(geo, materials.riverWater);
  riverMesh.name = 'SOUTH_CANYON_RIVER';
  riverMesh.receiveShadow = true;
  riverMesh.castShadow = false;

  // Pass 5 removes opaque canyon floor fog clouds so the rushing y = -30m river reads crystal clear
  const updateMist = (_elapsedSec: number): void => {
    void _elapsedSec;
  };

  return { riverMesh, updateMist };
}

/**
 * Pass 5.2 Distant East Escape Valley River (1 draw call, y = -6.2m).
 * Meanders across Band 2 (x ≈ 795m) glinting in the low East sunset below the elevated highway.
 */
function buildEastValleyDistantRiver(materials: WorldMaterialBank): THREE.Mesh {
  const segs = 72;
  const cols = 7;
  const zMin = -460;
  const zMax = 440;
  const waterY = -6.2;

  const positions = new Float32Array((segs + 1) * cols * 3);
  const uvs = new Float32Array((segs + 1) * cols * 2);
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const z = zMin + (zMax - zMin) * t;
    const cx = 795.0 + Math.sin(z * 0.0082) * 44.0 + Math.cos(z * 0.019) * 16.0;
    const halfW = 36.0 + Math.sin(z * 0.014 + 0.8) * 6.0;

    for (let j = 0; j < cols; j++) {
      const u = j / (cols - 1);
      // Sweep from +X to -X across j so (b - a) x (c - a) = (-dx, 0, 0) x (0, 0, +dz) = +Y upward!
      const x = cx + (0.5 - u) * halfW * 2;
      const idx = i * cols + j;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = waterY;
      positions[idx * 3 + 2] = z;

      uvs[idx * 2] = t;
      uvs[idx * 2 + 1] = u;
    }
  }

  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = (i + 1) * cols + j;
      const d = c + 1;
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(geo, materials.riverWater);
  mesh.name = 'EAST_VALLEY_DISTANT_RIVER';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}

/**
 * Pass 5 Instanced Emerging River Boulders (1 draw call, 16 boulders aligned 1:1 with RIVER_BOULDER_WAKES).
 * Each boulder roots deeply into the -43m carved riverbed and breaks through the y = -30m rushing rapids.
 */
function buildRiverBoulders(materials: WorldMaterialBank): THREE.InstancedMesh {
  const rawGeo = new THREE.IcosahedronGeometry(1.0, 2);
  const pos = rawGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    let vx = pos.getX(i);
    let vy = pos.getY(i);
    let vz = pos.getZ(i);

    const n1 = fbm2D(vx * 1.4 + 2.3, vz * 1.4 + vy * 1.2 - 1.1, 3, 6211);
    const n2 = fbm2D(vx * 2.9 - 4.7, vy * 2.4 + vz * 2.1, 2, 9137);
    // Flatten crown slightly like river-scoured granite while keeping craggy fractured sides
    const crownFlatten = vy > 0.35 ? 0.84 : 1.0;
    const radialScale = 0.84 + n1 * 0.34 + (n2 - 0.5) * 0.14;
    vx *= radialScale;
    vz *= radialScale * 0.92;
    vy = vy * crownFlatten * (0.9 + n1 * 0.22);
    pos.setXYZ(i, vx, vy, vz);
  }
  const boulderGeo = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo.clone();
  rawGeo.dispose();
  boulderGeo.computeVertexNormals();

  const inst = new THREE.InstancedMesh(
    boulderGeo,
    materials.limestoneCliff,
    RIVER_BOULDER_WAKES.length,
  );
  inst.name = 'SOUTH_CANYON_RIVER_BOULDERS';
  inst.castShadow = true;
  inst.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const rng = createPRNG(9527);

  for (let i = 0; i < RIVER_BOULDER_WAKES.length; i++) {
    const b = RIVER_BOULDER_WAKES[i];
    const bedY = Math.min(getGroundY(b.x, b.z) - 1.2, RIVER_WATER_Y - 8.5);
    const topY = RIVER_WATER_Y + b.heightAboveWater;
    const halfH = Math.max(3.5, (topY - bedY) * 0.54);
    const centerY = topY - halfH * 0.88;

    dummy.position.set(b.x, centerY, b.z);
    dummy.rotation.set(
      (rng() - 0.5) * 0.16,
      b.rotY,
      (rng() - 0.5) * 0.16,
    );
    dummy.scale.set(b.radius * 1.12, halfH, b.radius * 0.94);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);

    // Wet dark slate-granite shading so emerging boulders contrast sharply against whitewater V-wakes
    const shade = 0.54 + rng() * 0.22;
    color.setRGB(shade * 0.88, shade * 0.94, shade * 1.0);
    inst.setColorAt(i, color);
  }
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.computeBoundingSphere();
  return inst;
}

/**
 * Pass 4.5 Dramatic Stepped Limestone Cliff Rock Ledges (1 InstancedMesh, ~300 sculpted strata outcrops).
 * Replaces smooth stretched canyon slopes with bold chiseled highland rock shelves along BOTH canyon walls.
 */
function buildSteppedCanyonCliffLedges(materials: WorldMaterialBank): THREE.InstancedMesh {
  // Sculpted angular stratified limestone shelf geometry (wide flat stepped bedding top + jagged fracture cliff face)
  const rawGeo = new THREE.BoxGeometry(10.0, 5.2, 7.6, 5, 3, 4);
  const pos = rawGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    let vx = pos.getX(i);
    let vy = pos.getY(i);
    let vz = pos.getZ(i);

    const n1 = fbm2D(vx * 0.24 + 4.1, vz * 0.24 + vy * 0.35 + 1.7, 3, 7321);
    const n2 = fbm2D(vx * 0.55 - 2.3, vy * 0.65 + 6.4, 2, 4129);
    // Horizontal geological strata step ledges
    const strataStep = Math.sin(vy * 1.7) * 0.52;
    // Narrow bottom slightly so upper shelf overhangs dramatically
    const overhang = vy > 0 ? 1.0 + (vy / 2.6) * 0.14 : 0.88;
    vx = vx * overhang + (n1 - 0.5) * 2.1 + strataStep * 0.45;
    vz = vz * overhang + (n2 - 0.5) * 1.85 + strataStep * 0.65;
    // Keep top terrace slightly flatter & rugged for stepped rock shelf silhouette
    vy += (n1 - 0.5) * (vy > 1.8 ? 0.55 : 1.05);
    pos.setXYZ(i, vx, vy, vz);
  }
  const ledgeGeo = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo.clone();
  rawGeo.dispose();
  ledgeGeo.computeVertexNormals();

  const rng = createPRNG(8492);
  const transforms: Array<{
    x: number;
    y: number;
    z: number;
    rx: number;
    ry: number;
    rz: number;
    sx: number;
    sy: number;
    sz: number;
    shade: number;
  }> = [];

  // Walk along BOTH North (-1) and South (+1) walls of the South River Canyon
  for (let x = -235; x <= 510; x += 9.5) {
    const cz = getCanyonCenterZ(x);
    const halfW = getCanyonHalfWidth(x);

    for (const side of [-1, 1]) {
      // 2-3 stepped vertical cliff tiers per x-station
      const tiers = [0.68, 0.92, 1.12];
      for (let tIdx = 0; tIdx < tiers.length; tIdx++) {
        if (rng() > 0.78 && Math.abs(x - 16) > 85) continue; // Extra dense around Hero Horn Rig canyon vista!
        const zOff = side * (halfW * tiers[tIdx] + (rng() - 0.5) * 5.2);
        const lx = x + (rng() - 0.5) * 6.5;
        const lz = cz + zOff;

        // Keep strictly clear of South Wall masonry, South Cliff Trail, 16m Waterwheel & Horn Rig trestles
        const octDist = getOctagonApothemDist(lx, lz);
        if (octDist < TOWN_APOTHEM + 9.0) continue;
        if (Math.hypot(lx - 10.5, lz - 194.5) < 12.5) continue; // Clear of 16m waterwheel
        if (Math.hypot(lx - 24.0, lz - 181.5) < 10.5) continue; // Clear of Horn Rig timber tower

        const gy = getGroundY(lx, lz);
        if (gy > -2.5 || gy < RIVER_WATER_Y - 1.5) continue;

        const sx = 0.85 + rng() * 1.45;
        const sy = 0.85 + rng() * 1.35;
        const sz = 0.8 + rng() * 1.1;

        transforms.push({
          x: lx,
          y: gy - 0.6 + (rng() - 0.5) * 1.2,
          z: lz,
          rx: (rng() - 0.5) * 0.14,
          ry: (side > 0 ? Math.PI : 0) + (rng() - 0.5) * 0.55,
          rz: (rng() - 0.5) * 0.12,
          sx,
          sy,
          sz,
          shade: 0.74 + rng() * 0.34,
        });
      }
    }
  }

  const inst = new THREE.InstancedMesh(ledgeGeo, materials.limestoneCliff, transforms.length);
  inst.name = 'CANYON_STEPPED_CLIFF_LEDGES';
  inst.castShadow = true;
  inst.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  for (let i = 0; i < transforms.length; i++) {
    const t = transforms[i];
    dummy.position.set(t.x, t.y, t.z);
    dummy.rotation.set(t.rx, t.ry, t.rz);
    dummy.scale.set(t.sx, t.sy, t.sz);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
    color.setRGB(t.shade * 0.94, t.shade * 0.96, t.shade * 0.95);
    inst.setColorAt(i, color);
  }
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.computeBoundingSphere();

  return inst;
}

function buildApproachLandmarks(materials: WorldMaterialBank): THREE.Group {
  const group = new THREE.Group();
  group.name = 'WEST_APPROACH_LANDMARKS';

  const milestoneXs = [-500, -400, -300, -200];
  for (let i = 0; i < milestoneXs.length; i++) {
    const mx = milestoneXs[i];
    const side = i % 2 === 0 ? 1 : -1;
    const mz = getWestRoadZ(mx) + side * 4.1;

    const stoneGroup = new THREE.Group();
    stoneGroup.name = `WEST_MILESTONE_0${i + 1}`;

    const plinth = new THREE.Mesh(
      new RoundedBoxGeometry(0.68, 0.36, 0.52, 2, 0.04),
      materials.fortressStoneDark,
    );
    plinth.position.y = 0.18;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    stoneGroup.add(plinth);

    const shaft = new THREE.Mesh(
      new RoundedBoxGeometry(0.46, 0.86, 0.32, 3, 0.06),
      materials.fortressStone,
    );
    shaft.position.y = 0.72;
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    stoneGroup.add(shaft);

    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.22, 0.18, 8),
      materials.fortressStone,
    );
    cap.position.y = 1.18;
    cap.scale.set(1.2, 1, 0.85);
    cap.castShadow = true;
    stoneGroup.add(cap);

    stoneGroup.rotation.y = Math.atan(getWestRoadSlope(mx));
    placeOnGround(stoneGroup, mx, mz, 0.15);

    const box = new THREE.Box3().setFromObject(stoneGroup);
    registerSolidFootprint({
      id: `milestone_${i + 1}`,
      name: stoneGroup.name,
      box,
      category: 'prop',
      embedDepth: 0.15,
    });

    group.add(stoneGroup);
  }

  // 3 East Escape Highway stone milestones aligned to the sweeping road curve
  const eastMilestoneXs = [260, 480, 740];
  for (let i = 0; i < eastMilestoneXs.length; i++) {
    const mx = eastMilestoneXs[i];
    const side = i % 2 === 0 ? -1 : 1;
    const mz = getEastRoadZ(mx) + side * 4.3;

    const stoneGroup = new THREE.Group();
    stoneGroup.name = `EAST_MILESTONE_0${i + 1}`;

    const plinth = new THREE.Mesh(
      new RoundedBoxGeometry(0.68, 0.36, 0.52, 2, 0.04),
      materials.fortressStoneDark,
    );
    plinth.position.y = 0.18;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    stoneGroup.add(plinth);

    const shaft = new THREE.Mesh(
      new RoundedBoxGeometry(0.46, 0.86, 0.32, 3, 0.06),
      materials.fortressStone,
    );
    shaft.position.y = 0.72;
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    stoneGroup.add(shaft);

    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.22, 0.18, 8),
      materials.fortressStone,
    );
    cap.position.y = 1.18;
    cap.scale.set(1.2, 1, 0.85);
    cap.castShadow = true;
    stoneGroup.add(cap);

    stoneGroup.rotation.y = Math.atan(getEastRoadSlope(mx));
    placeOnGround(stoneGroup, mx, mz, 0.15);

    const box = new THREE.Box3().setFromObject(stoneGroup);
    registerSolidFootprint({
      id: `east_milestone_${i + 1}`,
      name: stoneGroup.name,
      box,
      category: 'prop',
      embedDepth: 0.15,
    });

    group.add(stoneGroup);
  }

  const postXs: Array<{ x: number; z: number; yaw: number }> = [];
  for (let wx = -540; wx <= -215; wx += 45) {
    const side = Math.abs(wx) % 90 === 0 ? 1 : -1;
    postXs.push({
      x: wx,
      z: getWestRoadZ(wx) + side * 4.2,
      yaw: Math.atan(getWestRoadSlope(wx)),
    });
  }
  for (let ex = 210; ex <= 1020; ex += 90) {
    const side = ex % 180 === 0 ? 1 : -1;
    postXs.push({
      x: ex,
      z: getEastRoadZ(ex) + side * 4.35,
      yaw: Math.atan(getEastRoadSlope(ex)),
    });
  }

  const postGeo = new RoundedBoxGeometry(0.18, 1.38, 0.18, 1, 0.025);
  postGeo.translate(0, 0.56, 0);
  const instPosts = new THREE.InstancedMesh(
    postGeo,
    materials.weatheredTimber,
    postXs.length,
  );
  instPosts.name = 'ROAD_BOUNDARY_POSTS_INSTANCED';
  instPosts.castShadow = true;
  instPosts.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const postRng = createPRNG(5107);
  for (let i = 0; i < postXs.length; i++) {
    const p = postXs[i];
    const gy = getGroundY(p.x, p.z);
    dummy.position.set(p.x, gy - 0.12, p.z);
    dummy.rotation.set((postRng() - 0.5) * 0.08, p.yaw, (postRng() - 0.5) * 0.08);
    dummy.scale.set(1, 0.9 + postRng() * 0.25, 1);
    dummy.updateMatrix();
    instPosts.setMatrixAt(i, dummy.matrix);
  }
  instPosts.instanceMatrix.needsUpdate = true;
  instPosts.computeBoundingSphere();
  group.add(instPosts);

  return group;
}

function buildCourtyardDishAndGuides(materials: WorldMaterialBank): THREE.Group {
  const group = new THREE.Group();
  group.name = 'COURTYARD_BASE_DISH';

  const octRadius = (TOWN_APOTHEM - 2.0) / Math.cos(Math.PI / 8);
  const dishGeo = new THREE.CircleGeometry(octRadius, 8);
  dishGeo.rotateX(-Math.PI / 2);
  dishGeo.rotateY(Math.PI / 8);
  const dishMesh = new THREE.Mesh(dishGeo, materials.courtyardCobble);
  dishMesh.name = 'TOWN_COURTYARD_DISH';
  dishMesh.position.y = 0.004;
  dishMesh.receiveShadow = true;
  group.add(dishMesh);

  const outerRingR = (WALL_INNER_APOTHEM - 0.5) / Math.cos(Math.PI / 8);
  const innerRingR = (WALL_INNER_APOTHEM - 6.5) / Math.cos(Math.PI / 8);
  const ringGeo = new THREE.RingGeometry(innerRingR, outerRingR, 8);
  ringGeo.rotateX(-Math.PI / 2);
  ringGeo.rotateY(Math.PI / 8);
  const ringMesh = new THREE.Mesh(ringGeo, materials.courtyardRoadMark);
  ringMesh.name = 'PERIMETER_RING_LANE';
  ringMesh.position.y = 0.028;
  ringMesh.receiveShadow = true;
  group.add(ringMesh);

  return group;
}

export function buildMacroTerrainAndRoads(
  materials: WorldMaterialBank,
): TerrainBuildResult {
  const terrainGroup = new THREE.Group();
  terrainGroup.name = 'TERRAIN';

  // 1. Continuous 1.6km+ Highland Valley Basin + 48m South River Canyon + Mountain Rim
  terrainGroup.add(buildHighlandTerrainMesh(materials));

  // 2. Fast-Flowing Wall-to-Wall South River (-30.0m) + 16 Emerging River Boulders + Stepped Cliff Ledges
  const { riverMesh, updateMist } = buildSouthCanyonRiver(materials);
  terrainGroup.add(riverMesh);
  terrainGroup.add(buildEastValleyDistantRiver(materials));
  terrainGroup.add(buildRiverBoulders(materials));
  terrainGroup.add(buildSteppedCanyonCliffLedges(materials));

  // 3. West Forest Approach Road (400m chaotic churned-mud country track with 3D uneven soil & random puddles)
  const westRoad = buildRoadRibbon(
    'WEST_APPROACH_ROAD',
    (t) => {
      const x = WEST_ROAD_START_X + (WEST_ROAD_END_X + 6 - WEST_ROAD_START_X) * t;
      const z = getWestRoadZ(x);
      const dzdx = getWestRoadSlope(x);
      const len = Math.hypot(1, dzdx);
      return { x, z, nx: -dzdx / len, nz: 1 / len };
    },
    260,
    ROAD_WIDTH + 1.45,
    0.22,
    0.09,
    materials.approachRoad,
    OUTER_ROAD_STYLES.west_forest,
  );
  terrainGroup.add(westRoad);

  // 4. South Cliffside Trail (narrow damp rocky-slate footpath hugging the canyon rim)
  const southTrail = buildRoadRibbon(
    'SOUTH_CLIFF_TRAIL',
    (t) => {
      const segFloat = t * (SOUTH_TRAIL_POINTS.length - 1);
      const idx = Math.min(SOUTH_TRAIL_POINTS.length - 2, Math.floor(segFloat));
      const frac = segFloat - idx;
      const [ax, az] = SOUTH_TRAIL_POINTS[idx];
      const [bx, bz] = SOUTH_TRAIL_POINTS[idx + 1];
      const x = ax + (bx - ax) * frac;
      const z = az + (bz - az) * frac;
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz) || 1;
      return { x, z, nx: -dz / len, nz: dx / len };
    },
    120,
    3.2,
    0.16,
    0.06,
    materials.exitRoad,
    OUTER_ROAD_STYLES.south_trail,
  );
  terrainGroup.add(southTrail);

  // 5. East Exit Road (organic meandering rural muddy field track with irregular puddles & rough dry stretches)
  const eastRoad = buildRoadRibbon(
    'EAST_EXIT_ROAD',
    (t) => {
      const x = EAST_ROAD_START_X - 6 + (EAST_ROAD_END_X - (EAST_ROAD_START_X - 6)) * t;
      const z = getEastRoadZ(x);
      const dzdx = getEastRoadSlope(x);
      const len = Math.hypot(1, dzdx);
      return { x, z, nx: -dzdx / len, nz: 1 / len };
    },
    260,
    ROAD_WIDTH + 1.35,
    0.22,
    0.08,
    materials.exitRoad,
    OUTER_ROAD_STYLES.east_causeway,
  );
  terrainGroup.add(eastRoad);

  // 5b. Embedded half-sunk weathered flagstones & muddy shoulder stones (1 draw call)
  terrainGroup.add(buildRoadWearStones(materials));

  // 6. Milestones & Road Boundary Posts
  terrainGroup.add(buildApproachLandmarks(materials));

  // 7. Inner Town Courtyard Dish
  const streetsGuideGroup = buildCourtyardDishAndGuides(materials);

  void distanceToPolylineXZ;

  return { terrainGroup, streetsGuideGroup, mistPlanes: [], updateMist };
}
