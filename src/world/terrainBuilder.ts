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
import {
  RIVER_BANK_CLUSTER_BOULDERS,
  RIVER_BOULDER_WAKES,
} from './pass5AlpineRiver';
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

    // Subtle dry stony-earth footpath blending naturally onto the South Cliff Horn bench (ZERO shiny mud ribbon!)
    if (x > -46 && x < 62 && z > 163 && z < 176 && y > -1.4 && slope < 0.38) {
      const { dist: cliffPathDist } = distanceToPolylineXZ(x, z, SOUTH_TRAIL_POINTS);
      if (cliffPathDist < 3.6) {
        const pathT = (1.0 - smoothstep(0.9, 3.5, cliffPathDist)) * (0.58 + 0.25 * nDetail);
        const pathStoneCol = tmp.clone().set('#6e685e');
        tmp.lerp(pathStoneCol, pathT);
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
  distantMistGroup: THREE.Group;
  updateMist: (elapsedSec: number) => void;
} {
  const startX = -420;
  const endX = 685;
  const segs = 220;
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

  // Soft layered distant canyon river mist tucked ONLY far down-gorge around the overlapping canyon bends
  // (keeps foreground waterwheel & horn rig 100% crisp, tagged excludeFromGlbExport = true!)
  const distantMistGroup = new THREE.Group();
  distantMistGroup.name = 'DISTANT_CANYON_GORGE_MIST';
  distantMistGroup.userData.excludeFromGlbExport = true;

  const mistCanvas = document.createElement('canvas');
  mistCanvas.width = 128;
  mistCanvas.height = 128;
  const mCtx = mistCanvas.getContext('2d')!;
  const grad = mCtx.createRadialGradient(64, 64, 6, 64, 64, 62);
  grad.addColorStop(0, 'rgba(198, 214, 224, 0.38)');
  grad.addColorStop(0.45, 'rgba(182, 202, 216, 0.20)');
  grad.addColorStop(1, 'rgba(170, 192, 208, 0.0)');
  mCtx.fillStyle = grad;
  mCtx.fillRect(0, 0, 128, 128);

  const mistTex = new THREE.CanvasTexture(mistCanvas);
  mistTex.colorSpace = THREE.SRGBColorSpace;
  mistTex.needsUpdate = true;
  const mistMat = new THREE.MeshBasicMaterial({
    map: mistTex,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const mistGeo = new THREE.PlaneGeometry(1, 1);
  const mistSpecs: Array<{
    x: number;
    y: number;
    z: number;
    w: number;
    h: number;
    ry: number;
    phase: number;
  }> = [
    // Far eastern gorge bend (curves behind overlapping bluffs at x = 225..470)
    { x: 235, y: -21.5, z: getCanyonCenterZ(235) + 4, w: 72, h: 24, ry: -0.45, phase: 0.2 },
    { x: 275, y: -18.0, z: getCanyonCenterZ(275) - 6, w: 86, h: 28, ry: -0.75, phase: 1.4 },
    { x: 315, y: -15.5, z: getCanyonCenterZ(315) + 8, w: 98, h: 32, ry: -0.95, phase: 2.3 },
    { x: 360, y: -12.0, z: getCanyonCenterZ(360) - 4, w: 112, h: 36, ry: -1.12, phase: 3.1 },
    { x: 415, y: -9.0, z: getCanyonCenterZ(415) + 6, w: 128, h: 42, ry: -1.24, phase: 4.5 },
    { x: 470, y: -6.0, z: getCanyonCenterZ(470), w: 144, h: 48, ry: -1.32, phase: 5.2 },
    // Far western upstream bend (x = -210..-330)
    { x: -215, y: -21.0, z: getCanyonCenterZ(-215), w: 74, h: 24, ry: 0.52, phase: 0.9 },
    { x: -265, y: -16.0, z: getCanyonCenterZ(-265) + 8, w: 92, h: 30, ry: 0.78, phase: 2.7 },
    { x: -320, y: -11.0, z: getCanyonCenterZ(-320) - 6, w: 116, h: 38, ry: 0.98, phase: 4.1 },
  ];

  const mistInst = new THREE.InstancedMesh(mistGeo, mistMat, mistSpecs.length);
  mistInst.name = 'DISTANT_CANYON_MIST_CARDS';
  mistInst.castShadow = false;
  mistInst.receiveShadow = false;
  mistInst.userData.excludeFromGlbExport = true;

  const mDummy = new THREE.Object3D();
  const applyMistMatrices = (elapsedSec: number) => {
    for (let i = 0; i < mistSpecs.length; i++) {
      const s = mistSpecs[i];
      const driftX = Math.sin(elapsedSec * 0.22 + s.phase) * 4.5;
      const driftY = Math.cos(elapsedSec * 0.18 + s.phase) * 1.2;
      mDummy.position.set(s.x + driftX, s.y + driftY, s.z);
      mDummy.rotation.set(0, s.ry, 0);
      mDummy.scale.set(s.w, s.h, 1);
      mDummy.updateMatrix();
      mistInst.setMatrixAt(i, mDummy.matrix);
    }
    mistInst.instanceMatrix.needsUpdate = true;
  };
  applyMistMatrices(0);
  mistInst.computeBoundingSphere();
  distantMistGroup.add(mistInst);

  const updateMist = (elapsedSec: number): void => {
    applyMistMatrices(elapsedSec);
  };

  return { riverMesh, distantMistGroup, updateMist };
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
 * Instanced Organic River Boulder Clusters & Jagged Mid-Stream Shoals (1 draw call!).
 * Combines all 16 primary wake-casting shoals + ~60 mossy wet bank/shoal cluster boulders.
 */
function buildRiverBoulders(materials: WorldMaterialBank): THREE.InstancedMesh {
  const rawGeo = new THREE.IcosahedronGeometry(1.0, 2);
  const pos = rawGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    let vx = pos.getX(i);
    let vy = pos.getY(i);
    let vz = pos.getZ(i);

    const n1 = fbm2D(vx * 1.45 + 2.3, vz * 1.45 + vy * 1.25 - 1.1, 3, 6211);
    const n2 = fbm2D(vx * 3.1 - 4.7, vy * 2.5 + vz * 2.2, 2, 9137);
    // Angular jagged shoal facets with broader grounded base and faceted water-worn crown
    const baseBroaden = vy < 0 ? 1.16 : 0.92;
    const radialScale = (0.82 + n1 * 0.36 + (n2 - 0.5) * 0.18) * baseBroaden;
    vx *= radialScale;
    vz *= radialScale * 0.90;
    vy = vy * (vy > 0.3 ? 0.86 : 1.04) * (0.88 + n1 * 0.24);
    pos.setXYZ(i, vx, vy, vz);
  }
  const boulderGeo = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo.clone();
  rawGeo.dispose();
  boulderGeo.computeVertexNormals();

  const allBoulders = [...RIVER_BOULDER_WAKES, ...RIVER_BANK_CLUSTER_BOULDERS];
  const inst = new THREE.InstancedMesh(
    boulderGeo,
    materials.limestoneCliff,
    allBoulders.length,
  );
  inst.name = 'SOUTH_CANYON_RIVER_BOULDERS';
  inst.castShadow = true;
  inst.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const rng = createPRNG(9527);

  for (let i = 0; i < allBoulders.length; i++) {
    const b = allBoulders[i];
    const bedY = Math.min(getGroundY(b.x, b.z) - 1.8, RIVER_WATER_Y - 7.5);
    const topY = RIVER_WATER_Y + b.heightAboveWater;
    const halfH = Math.max(3.2, (topY - bedY) * 0.55);
    const centerY = topY - halfH * 0.86;

    dummy.position.set(b.x, centerY, b.z);
    dummy.rotation.set(b.tiltX, b.yaw, b.tiltZ);
    dummy.scale.set(b.radius * b.scaleX, halfH, b.radius * b.scaleZ);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);

    // Natural mossy slate-limestone tone (bottom 1.5m wetline darkens automatically via canyon_rock shader!)
    const shade = 0.72 + rng() * 0.26;
    color.setRGB(shade * 0.90, shade * 0.96, shade * 0.92);
    inst.setColorAt(i, color);
  }
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.computeBoundingSphere();
  return inst;
}

/**
 * Embedded Stratified Canyon Cliff Buttresses + Overlapping Distant Gorge Headlands (1 InstancedMesh).
 * Every rock outcrop is tapered wider at the bottom and deeply embedded into the cliff bank slope
 * so ZERO floating horizontal rectangular slabs ever protrude into empty canyon air!
 */
function buildSteppedCanyonCliffLedges(materials: WorldMaterialBank): THREE.InstancedMesh {
  // Smoothly shaded organic tapered cliff buttress (indexed normals eliminate flat-triangle zebra striping!)
  const rawGeo = new THREE.BoxGeometry(9.8, 9.2, 8.8, 6, 6, 5);
  const pos = rawGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    let vx = pos.getX(i);
    let vy = pos.getY(i);
    let vz = pos.getZ(i);

    const h01 = (vy + 4.6) / 9.2; // 0 at bottom base, 1 at top crest
    const n1 = fbm2D(vx * 0.18 + 4.1, vz * 0.18 + vy * 0.22 + 1.7, 3, 7321);
    const n2 = fbm2D(vx * 0.36 - 2.3, vy * 0.34 + 6.4, 2, 4129);
    // Taper inward toward the top so every cliff outcrop forms a stable grounded rock buttress!
    const taper = 1.26 - h01 * 0.44;
    vx = vx * taper + (n1 - 0.5) * 2.2;
    vz = vz * taper + (n2 - 0.5) * 2.0;
    vy += (n1 - 0.5) * 0.95;
    pos.setXYZ(i, vx, vy, vz);
  }
  rawGeo.computeVertexNormals();
  const ledgeGeo = rawGeo;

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

  // 1. Walk along BOTH North (-1) and South (+1) walls of the South River Canyon with full slope cladding
  //    North canyon buttresses stay strictly BELOW the rim/meadow/Horn path (topY <= -1.6m) so ZERO slabs
  //    ever protrude into WATCHTOWER_SSW, the SW meadow, or the South Cliff Horn path!
  const ledgeTopHalfBase = 5.1; // BoxGeometry half-height 4.6m + 0.5m noise relief
  for (let x = -255; x <= 520; x += 9.5) {
    const cz = getCanyonCenterZ(x);
    const halfW = getCanyonHalfWidth(x);

    for (const side of [-1, 1]) {
      const tiers = side < 0 ? [0.64, 0.77, 0.89, 1.00] : [0.76, 0.94, 1.12];
      for (let tIdx = 0; tIdx < tiers.length; tIdx++) {
        if (rng() > 0.80 && Math.abs(x - 16) > 105) continue;
        const sx = 1.05 + rng() * 1.45;
        const sy = side < 0 ? 0.95 + rng() * 1.10 : 1.15 + rng() * 1.45;
        const sz = 1.05 + rng() * 1.15;

        const lx = x + (rng() - 0.5) * 4.8;
        const embedPush = side < 0 ? sz * 0.35 : sz * 1.55;
        const lz = cz + side * (halfW * tiers[tIdx] + embedPush + (rng() - 0.5) * 2.0);

        const octDist = getOctagonApothemDist(lx, lz);
        if (octDist < TOWN_APOTHEM + (side < 0 ? 12.0 : 8.5)) continue;
        if (Math.hypot(lx - 10.5, lz - 194.5) < 14.5) continue; // Clear of 16m waterwheel & piers
        if (Math.hypot(lx - 22.0, lz - 178.5) < 13.0) continue; // Clear of Horn Rig timber A-frame & bellows

        // Sample terrain at center AND at the canyon-facing outer toe of the buttress to eliminate ALL overhang gaps!
        const gyCenter = getGroundY(lx, lz);
        const gyCanyonToe = getGroundY(lx, lz - side * sz * 2.8);
        if (side < 0) {
          // North cliff wall: strictly on the descending canyon slope, NEVER protruding above the rim!
          if (gyCenter > -1.35 || gyCenter < RIVER_WATER_Y - 1.5) continue;
          const topHalfH = ledgeTopHalfBase * sy;
          const maxTopY = Math.min(gyCenter - 0.45, -1.65);
          const anchorY = Math.min(maxTopY - topHalfH, gyCanyonToe + sy * 3.1);
          if (anchorY + topHalfH < RIVER_WATER_Y + 2.5) continue;
          transforms.push({
            x: lx,
            y: anchorY,
            z: lz,
            rx: side * (0.04 + rng() * 0.06),
            ry: (rng() - 0.5) * 0.42,
            rz: (rng() - 0.5) * 0.06,
            sx,
            sy,
            sz,
            shade: 0.68 + rng() * 0.28,
          });
        } else {
          if (gyCenter > 0.8 || gyCenter < RIVER_WATER_Y - 1.5) continue;
          const anchorY = Math.min(gyCenter - 2.2, gyCanyonToe + sy * 2.4);
          transforms.push({
            x: lx,
            y: anchorY,
            z: lz,
            rx: side * (0.04 + rng() * 0.06),
            ry: Math.PI + (rng() - 0.5) * 0.42,
            rz: (rng() - 0.5) * 0.06,
            sx,
            sy,
            sz,
            shade: 0.68 + rng() * 0.28,
          });
        }
      }
    }
  }

  // 2. Overlapping Distant Canyon Headland Bluffs curving cleanly across the far East & West bends
  // (eliminates any sense of a flat green cutoff wall at the horizon!)
  const headlandSpecs: Array<{ x: number; side: number; zMult: number; sx: number; sy: number; sz: number }> = [
    { x: 255, side: -1, zMult: 0.96, sx: 4.8, sy: 4.4, sz: 3.8 },
    { x: 315, side: -1, zMult: 0.88, sx: 6.2, sy: 5.6, sz: 4.6 },
    { x: 375, side: -1, zMult: 0.82, sx: 7.4, sy: 6.4, sz: 5.4 },
    { x: 445, side: -1, zMult: 0.75, sx: 8.6, sy: 7.2, sz: 6.0 },
    { x: 290, side: 1, zMult: 1.02, sx: 5.4, sy: 4.8, sz: 4.2 },
    { x: 365, side: 1, zMult: 0.96, sx: 6.8, sy: 5.8, sz: 5.0 },
    { x: 455, side: 1, zMult: 0.92, sx: 8.2, sy: 6.8, sz: 5.8 },
    { x: -245, side: -1, zMult: 0.92, sx: 5.6, sy: 4.8, sz: 4.2 },
    { x: -315, side: 1, zMult: 0.90, sx: 6.8, sy: 5.8, sz: 5.0 },
  ];
  for (const h of headlandSpecs) {
    const cz = getCanyonCenterZ(h.x);
    const hw = getCanyonHalfWidth(h.x);
    const lz = cz + h.side * hw * h.zMult;
    const gy = getGroundY(h.x, lz);
    transforms.push({
      x: h.x,
      y: Math.min(gy - 3.5, -14.0),
      z: lz,
      rx: h.side * 0.05,
      ry: (h.side > 0 ? Math.PI : 0) + 0.35,
      rz: 0,
      sx: h.sx,
      sy: h.sy,
      sz: h.sz,
      shade: 0.68,
    });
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
    color.setRGB(t.shade * 0.92, t.shade * 0.95, t.shade * 0.93);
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

  // 2. Fast-Flowing Wall-to-Wall South River (-30.0m) + Organic River Boulder Clusters + Embedded Cliff Buttresses + Distant Bend Mist
  const { riverMesh, distantMistGroup, updateMist } = buildSouthCanyonRiver(materials);
  terrainGroup.add(riverMesh);
  terrainGroup.add(distantMistGroup);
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

  // 4. (Intentionally omitted muddy SOUTH_CLIFF_TRAIL ribbon — the West main road stays clean with no
  //     muddy side branch, and the South Cliff Horn bench uses natural dry stony terrain coloring with
  //     ZERO glossy mud draped across cliff stones.)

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
