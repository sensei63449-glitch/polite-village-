import * as THREE from 'three';
import type { LocalPbrSlotId } from '../types/world';
import { createPRNG, fbm2D } from './prng';

/**
 * Procedural Surface History PBR Material Library (100% Blender Principled BSDF compatible).
 * Uses standard MeshStandardMaterial with CanvasTexture albedo (sRGB), tangent-space normalMap,
 * and roughnessMap with localized `wetMask` (flat-normal glossy puddles) and `wearMask`
 * (edge wear, base mortar grime, iron rust streaks).
 */

export interface FacadeRoofSwap {
  id: number;
  name: string;
  wall: THREE.MeshStandardMaterial;
  roof: THREE.MeshStandardMaterial;
}

export interface WorldMaterialBank {
  terrain: THREE.MeshStandardMaterial;
  fortressStone: THREE.MeshStandardMaterial;
  fortressStoneDark: THREE.MeshStandardMaterial;
  courtyardCobble: THREE.MeshStandardMaterial;
  courtyardRoadMark: THREE.MeshStandardMaterial;
  approachRoad: THREE.MeshStandardMaterial;
  exitRoad: THREE.MeshStandardMaterial;
  rustedIron: THREE.MeshStandardMaterial;
  weatheredTimber: THREE.MeshStandardMaterial;
  limestoneCliff: THREE.MeshStandardMaterial;
  riverWater: THREE.MeshStandardMaterial;
  lanternEmissive: THREE.MeshStandardMaterial;
  guardPlaster: THREE.MeshStandardMaterial;
  // Pass 2 LD-102 Modular House Materials
  housePlinthStone: THREE.MeshStandardMaterial;
  houseTimberDark: THREE.MeshStandardMaterial;
  shutterWood: THREE.MeshStandardMaterial;
  windowGlassDark: THREE.MeshStandardMaterial;
  windowGlassWarm: THREE.MeshStandardMaterial;
  zincGutter: THREE.MeshStandardMaterial;
  chimneyBrick: THREE.MeshStandardMaterial;
  facadeSwaps: [FacadeRoofSwap, FacadeRoofSwap, FacadeRoofSwap, FacadeRoofSwap];
  // Pass 3 Cambered Streets, Market Square, Clutter & Gaslamp Materials
  streetCobbleRoad: THREE.MeshStandardMaterial;
  marketConcentricPaver: THREE.MeshStandardMaterial;
  sidewalkCurbStone: THREE.MeshStandardMaterial;
  castIronDark: THREE.MeshStandardMaterial;
  terracottaClay: THREE.MeshStandardMaterial;
  barrelOak: THREE.MeshStandardMaterial;
  stallCanopy: THREE.MeshStandardMaterial;
  charredMasonry: THREE.MeshStandardMaterial;
  gaslampHaloMat: THREE.MeshBasicMaterial;
  // Pass 4 / 4.5 Hero Horn Rig, Branched Trees, Flowing Grass, Kashful & Hero Inn Materials
  oxidizedBrass: THREE.MeshStandardMaterial;
  waterfallFoam: THREE.MeshStandardMaterial;
  pineBark: THREE.MeshStandardMaterial;
  birchBark: THREE.MeshStandardMaterial;
  pineNeedles: THREE.MeshStandardMaterial;
  birchOakLeaves: THREE.MeshStandardMaterial;
  treeFoliage: THREE.MeshStandardMaterial;
  treeBarkDepthMat: THREE.MeshDepthMaterial;
  treeFoliageDepthMat: THREE.MeshDepthMaterial;
  highlandShrub: THREE.MeshStandardMaterial;
  grassTuft: THREE.MeshStandardMaterial;
  flowingGrass: THREE.MeshStandardMaterial;
  tallWildGrass: THREE.MeshStandardMaterial;
  wildflowerBlossom: THREE.MeshStandardMaterial;
  canopyGodRay: THREE.ShaderMaterial;
  kashfulStalk: THREE.MeshStandardMaterial;
  kashfulPlume: THREE.MeshStandardMaterial;
  fallingLeaf: THREE.MeshStandardMaterial;
  innPlasterInterior: THREE.MeshStandardMaterial;
  innFloorWood: THREE.MeshStandardMaterial;
  innKeyBrass: THREE.MeshStandardMaterial;
  roofTerra: THREE.MeshStandardMaterial;
  roofTerraWeathered: THREE.MeshStandardMaterial;
  roofSlateDark: THREE.MeshStandardMaterial;
  roofSlateWeathered: THREE.MeshStandardMaterial;
  getPbrSlotMaterials: (slotId: LocalPbrSlotId) => THREE.MeshStandardMaterial[];
  getPolyHavenTargetMaterials: (assetId: string) => THREE.MeshStandardMaterial[];
  updateWetness: (wetness: number) => void;
  updateRiverFlow: (elapsedSec: number) => void;
  updateWind: (elapsedSec: number, windStrength: number) => void;
  updateSunLighting: (sunDir: THREE.Vector3, sunIntensityNorm: number) => void;
  updateCameraPos: (cameraPos: THREE.Vector3) => void;
  setGodRaysEnabled: (enabled: boolean) => void;
  dispose: () => void;
}

function buildNormalTextureFromHeight(
  heightField: Float32Array,
  wetMask: Float32Array | null,
  size: number,
  strength: number,
  wetnessFactor: number,
  maxAniso: number,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;

      const idx = y * size + x;
      const hL = heightField[y * size + xm];
      const hR = heightField[y * size + xp];
      const hU = heightField[ym * size + x];
      const hD = heightField[yp * size + x];

      let dx = (hL - hR) * strength;
      let dy = (hU - hD) * strength;

      // Localized wetMask puddles flatten normals strictly to neutral (128, 128, 255)
      if (wetMask) {
        const puddle = Math.max(0, Math.min(1, wetMask[idx] * wetnessFactor));
        const damp = 1.0 - puddle;
        dx *= damp;
        dy *= damp;
      }

      const len = Math.hypot(dx, dy, 1.0);
      const nx = dx / len;
      const ny = dy / len;
      const nz = 1.0 / len;

      const p = idx * 4;
      data[p] = Math.round((nx * 0.5 + 0.5) * 255);
      data[p + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[p + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[p + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function finalizeColorTexture(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  maxAniso: number,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function finalizeDataTexture(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  maxAniso: number,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Weathered grey stone ashlar fortress masonry with multi-tone blocks,
 * deep mortar seams, and procedural `wearMask` (edge chipping, rain streaks, base damp grime).
 */
function buildFortressStoneMaps(size: number, maxAniso: number, darkVariant: boolean) {
  const colorCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  colorCanvas.width = roughCanvas.width = size;
  colorCanvas.height = roughCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const height = new Float32Array(size * size);

  const rows = 12;
  const cols = 6;
  const rowH = size / rows;
  const colW = size / cols;
  const rng = createPRNG(darkVariant ? 9042 : 4121);

  const blockTone: number[] = [];
  for (let i = 0; i < rows * cols; i++) {
    blockTone.push((rng() - 0.5) * 32);
  }

  // Deepened heavy weathered slate-stone so the fortress holds dramatic contrast in direct sunlight
  const baseTone = darkVariant ? 64 : 84;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = Math.min(rows - 1, Math.floor(y / rowH));
    const localY = (y - row * rowH) / rowH;
    const stagger = (row % 2) * 0.5;

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const sx = (x + stagger * colW) % size;
      const col = Math.min(cols - 1, Math.floor(sx / colW));
      const localX = (sx - col * colW) / colW;

      const idx = y * size + x;
      const nMacro = fbm2D(u * 6, v * 6, 4, 101);
      const nFine = fbm2D(u * 28, v * 28, 3, 307);
      const rainStreak = fbm2D(u * 18, v * 2.4, 3, 811);

      const mortarX = Math.min(localX, 1 - localX) * colW;
      const mortarY = Math.min(localY, 1 - localY) * rowH;
      const edgeDist = Math.min(mortarX, mortarY);
      const isMortar = edgeDist < 2.5;

      // Procedural wearMask: chipped edges + deep mortar grime + vertical damp streaks
      const edgeWear = edgeDist >= 2.5 && edgeDist < 6.2 ? (1 - (edgeDist - 2.5) / 3.7) * 0.38 : 0;
      const baseGrime = Math.pow(Math.max(0, v - 0.58) / 0.42, 1.45) * 0.58;
      const streakGrime = Math.max(0, rainStreak - 0.52) * 0.54;
      const wearMask = Math.min(1, baseGrime + streakGrime);

      const toneShift = blockTone[row * cols + col];
      let lum = baseTone + toneShift + (nMacro - 0.5) * 26 + (nFine - 0.5) * 16;
      let h = 0.62 + (nMacro - 0.5) * 0.2 + (nFine - 0.5) * 0.14;
      let rough = 0.84 + (nFine - 0.5) * 0.12;

      if (isMortar) {
        lum *= 0.33;
        h = 0.1 + nFine * 0.08;
        rough = 0.96;
      } else {
        lum += edgeWear * 14;
        lum *= 1.0 - wearMask * 0.36;
        rough = Math.max(0.44, rough - baseGrime * 0.2);
      }

      // Heavy cool weathered slate-stone with subtle mossy damp base
      const r = Math.max(0, Math.min(255, Math.round(lum * (0.94 - wearMask * 0.08))));
      const g = Math.max(0, Math.min(255, Math.round(lum * (0.99 + baseGrime * 0.04))));
      const b = Math.max(0, Math.min(255, Math.round(lum * (1.06 - baseGrime * 0.06))));

      const p = idx * 4;
      cImg.data[p] = r;
      cImg.data[p + 1] = g;
      cImg.data[p + 2] = b;
      cImg.data[p + 3] = 255;

      const rv = Math.max(20, Math.min(255, Math.round(rough * 255)));
      rImg.data[p] = rImg.data[p + 1] = rImg.data[p + 2] = rv;
      rImg.data[p + 3] = 255;

      height[idx] = h;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const map = finalizeColorTexture(colorCanvas, 1, 1, maxAniso);
  const roughnessMap = finalizeDataTexture(roughCanvas, 1, 1, maxAniso);
  const normalMap = buildNormalTextureFromHeight(height, null, size, 5.2, 0, maxAniso);

  return { map, roughnessMap, normalMap };
}

/**
 * Cobblestone surface with procedural `wetMask` puddles in low crevices.
 * Supports live wetness updates (0..1) without custom GLSL shaders.
 */
interface WetSurfaceData {
  size: number;
  baseR: Uint8Array;
  baseG: Uint8Array;
  baseB: Uint8Array;
  baseRough: Float32Array;
  height: Float32Array;
  wetMask: Float32Array;
  colorCanvas: HTMLCanvasElement;
  roughCanvas: HTMLCanvasElement;
  normalCanvas: HTMLCanvasElement;
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  normalStrength: number;
}

function updateWetSurfaceMaps(surf: WetSurfaceData, wetness: number): void {
  const { size, baseR, baseG, baseB, baseRough, height, wetMask, normalStrength } = surf;
  const cCtx = surf.colorCanvas.getContext('2d')!;
  const rCtx = surf.roughCanvas.getContext('2d')!;
  const nCtx = surf.normalCanvas.getContext('2d')!;

  const cImg = cCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const nImg = nCtx.createImageData(size, size);

  const w = Math.max(0, Math.min(1, wetness));

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const idx = y * size + x;
      const p = idx * 4;

      const wm = wetMask[idx];
      // Smooth organic puddle threshold lowers gently as global wetness rises
      const puddleMask =
        Math.max(0, Math.min(1, (wm - (0.64 - w * 0.46)) * 3.6)) * Math.min(1, w * 1.35);
      const dampHalo = Math.max(puddleMask, Math.min(1, wm * w * 0.92));

      // Wet porous stone/dirt darkens realistically (subsurface absorption)
      const darken = 1.0 - dampHalo * 0.34 - puddleMask * 0.14;
      cImg.data[p] = Math.round(baseR[idx] * darken);
      cImg.data[p + 1] = Math.round(baseG[idx] * darken);
      cImg.data[p + 2] = Math.round(baseB[idx] * (darken + puddleMask * 0.025));
      cImg.data[p + 3] = 255;

      // Rule #19 LOCKED: Minimum puddle roughness strictly 0.12 (0.11–0.14 range) so Ultra Bloom never blows out to white squares!
      let rough = baseRough[idx] * (1.0 - dampHalo * 0.42);
      rough = Math.max(0.12, rough * (1.0 - puddleMask) + 0.12 * puddleMask);
      const rv = Math.max(30, Math.min(255, Math.round(rough * 255)));
      rImg.data[p] = rImg.data[p + 1] = rImg.data[p + 2] = rv;
      rImg.data[p + 3] = 255;

      // Standing rainwater puddles flatten stone micro-normals smoothly (leaving faint ripple variation)
      const hL = height[y * size + xm];
      const hR = height[y * size + xp];
      const hU = height[ym * size + x];
      const hD = height[yp * size + x];
      const dampN = 1.0 - puddleMask * 0.92;
      const dx = (hL - hR) * normalStrength * dampN;
      const dy = (hU - hD) * normalStrength * dampN;
      const len = Math.hypot(dx, dy, 1.0);
      nImg.data[p] = Math.round(((dx / len) * 0.5 + 0.5) * 255);
      nImg.data[p + 1] = Math.round(((dy / len) * 0.5 + 0.5) * 255);
      nImg.data[p + 2] = Math.round(((1.0 / len) * 0.5 + 0.5) * 255);
      nImg.data[p + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);

  surf.map.needsUpdate = true;
  surf.roughnessMap.needsUpdate = true;
  surf.normalMap.needsUpdate = true;
}

/**
 * Seamless tileable organic domain-warped fBm in [0, 1] using toroidal trig projection.
 * Eliminates all square/checkerboard seam artifacts across repeating street & courtyard textures!
 */
function seamlessOrganicPuddleNoise(u: number, v: number, seed: number): number {
  const au = u * Math.PI * 2;
  const av = v * Math.PI * 2;
  const cx = Math.cos(au);
  const sx = Math.sin(au);
  const cy = Math.cos(av);
  const sy = Math.sin(av);

  // Domain-warped multi-octave organic blobs with zero tile border discontinuity
  const wx = fbm2D(cx * 1.45 + sy * 0.75 + 4.1, sx * 1.45 + cy * 0.75 + 2.3, 3, seed);
  const wy = fbm2D(cy * 1.45 - sx * 0.75 + 7.2, sy * 1.45 + cx * 0.75 + 5.7, 3, seed + 97);
  const n1 = fbm2D(cx * 1.65 + wx * 1.15 + 1.3, cy * 1.65 + wy * 1.15 + 3.1, 4, seed + 211);
  const n2 = fbm2D(sx * 2.8 + wy * 0.8 + 6.4, sy * 2.8 - wx * 0.8 + 1.9, 3, seed + 433);
  return Math.max(0, Math.min(1, n1 * 0.65 + n2 * 0.35));
}

function createCobbleWetSurface(
  size: number,
  maxAniso: number,
  repeatX: number,
  repeatY: number,
  roadChannelBias = false,
): WetSurfaceData {
  const count = size * size;
  const baseR = new Uint8Array(count);
  const baseG = new Uint8Array(count);
  const baseB = new Uint8Array(count);
  const baseRough = new Float32Array(count);
  const height = new Float32Array(count);
  const wetMask = new Float32Array(count);

  const rows = roadChannelBias ? 36 : 24;
  const cols = roadChannelBias ? 22 : 16;
  const rowH = size / rows;
  const colW = size / cols;
  const rng = createPRNG(roadChannelBias ? 8821 : 5512);
  const tones = Array.from({ length: rows * cols }, () => (rng() - 0.5) * 26);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = Math.min(rows - 1, Math.floor(y / rowH));
    const ly = (y - row * rowH) / rowH;
    const stagger = (row % 2) * 0.5;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const sx = (x + stagger * colW) % size;
      const col = Math.min(cols - 1, Math.floor(sx / colW));
      const lx = (sx - col * colW) / colW;
      const idx = y * size + x;

      const dx = (lx - 0.5) * 2;
      const dy = (ly - 0.5) * 2;
      const bevel = Math.max(Math.abs(dx), Math.abs(dy));
      const roundDist = Math.hypot(dx * 0.92, dy * 0.92);
      const isJoint = bevel > 0.85 || roundDist > 1.05;

      const nStone = fbm2D(u * 26, v * 26, 3, 619);
      const organicPuddle = seamlessOrganicPuddleNoise(u, v, roadChannelBias ? 9431 : 7193);

      // For cambered roads, bias puddles organically along the gutter edges (u < 0.24 / u > 0.76) & subtle cart tracks
      let roadPuddleBias = organicPuddle;
      if (roadChannelBias) {
        const gutterEdge = Math.pow(Math.abs(u - 0.5) * 2.0, 2.2) * 0.34;
        const wheelTrack =
          (Math.exp(-Math.pow((u - 0.32) / 0.08, 2)) +
            Math.exp(-Math.pow((u - 0.68) / 0.08, 2))) *
          0.16;
        roadPuddleBias = Math.max(0, Math.min(1, organicPuddle * 0.78 + gutterEdge + wheelTrack - 0.08));
      }

      const tone = 96 + tones[row * cols + col] + (nStone - 0.5) * 18;

      if (isJoint) {
        baseR[idx] = Math.round(tone * 0.45);
        baseG[idx] = Math.round(tone * 0.47);
        baseB[idx] = Math.round(tone * 0.45);
        height[idx] = 0.14 + nStone * 0.08;
        baseRough[idx] = 0.94;
        wetMask[idx] = Math.min(1, roadPuddleBias + 0.14);
      } else {
        const dome = Math.max(0, 1.0 - (dx * dx + dy * dy) * 0.45);
        baseR[idx] = Math.max(0, Math.min(255, Math.round(tone * 0.97)));
        baseG[idx] = Math.max(0, Math.min(255, Math.round(tone * 0.98)));
        baseB[idx] = Math.max(0, Math.min(255, Math.round(tone * 1.02)));
        height[idx] = 0.48 + dome * 0.36 + (nStone - 0.5) * 0.1;
        baseRough[idx] = 0.80 + (nStone - 0.5) * 0.12;
        wetMask[idx] = Math.max(0, roadPuddleBias - 0.08 * dome);
      }
    }
  }

  const colorCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  const normalCanvas = document.createElement('canvas');
  colorCanvas.width = roughCanvas.width = normalCanvas.width = size;
  colorCanvas.height = roughCanvas.height = normalCanvas.height = size;

  const map = finalizeColorTexture(colorCanvas, repeatX, repeatY, maxAniso);
  const roughnessMap = finalizeDataTexture(roughCanvas, repeatX, repeatY, maxAniso);
  const normalMap = finalizeDataTexture(normalCanvas, repeatX, repeatY, maxAniso);

  return {
    size,
    baseR,
    baseG,
    baseB,
    baseRough,
    height,
    wetMask,
    colorCanvas,
    roughCanvas,
    normalCanvas,
    map,
    roughnessMap,
    normalMap,
    normalStrength: 4.5,
  };
}

/**
 * Concentric weathered stone paver CanvasTexture for Central Pottery Market Square.
 * Renders radial stone rings with mossy mortar and non-repeating organic puddle pockets.
 */
function createMarketConcentricWetSurface(size: number, maxAniso: number): WetSurfaceData {
  const count = size * size;
  const baseR = new Uint8Array(count);
  const baseG = new Uint8Array(count);
  const baseB = new Uint8Array(count);
  const baseRough = new Float32Array(count);
  const height = new Float32Array(count);
  const wetMask = new Float32Array(count);

  const ringCount = 26;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const ny = (v - 0.5) * 2.0;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const nx = (u - 0.5) * 2.0;
      const idx = y * size + x;

      const r = Math.hypot(nx, ny);
      const ang = Math.atan2(ny, nx) + Math.PI; // 0..2PI
      const ringF = r * ringCount;
      const ringIdx = Math.floor(ringF);
      const ringFrac = ringF - ringIdx;

      // Keep paver tangential length roughly square as radius grows
      const segsInRing = Math.max(8, Math.round(ringIdx * 5.2 + 8));
      const angStagger = (ringIdx % 2) * 0.5;
      const segF = (ang / (Math.PI * 2)) * segsInRing + angStagger;
      const segIdx = Math.floor(segF) % segsInRing;
      const segFrac = segF - Math.floor(segF);

      const isRingJoint = ringFrac < 0.085 || ringFrac > 0.915;
      const isRadialJoint = segFrac < 0.075 || segFrac > 0.925;
      const isJoint = isRingJoint || isRadialJoint;

      // Deterministic per-stone tone hash + multi-octave macro weathering
      const stoneHash = Math.abs(Math.sin(ringIdx * 127.1 + segIdx * 311.7) * 43758.5453) % 1;
      const nFine = fbm2D(u * 24, v * 24, 3, 4129);
      const puddleN = fbm2D(u * 4.2 + 3.1, v * 4.2 + 1.7, 4, 8363);
      const puddleN2 = fbm2D(u * 7.8 + 8.4, v * 7.8 + 2.2, 3, 2917);
      const organicPuddle = Math.max(0, Math.min(1, puddleN * 0.65 + puddleN2 * 0.35));

      // Subtle lighter concentric decorative bands at r ≈ 0.35, 0.68, 0.92
      const bandAccent =
        Math.abs(r - 0.35) < 0.035 || Math.abs(r - 0.68) < 0.035 || Math.abs(r - 0.92) < 0.035
          ? 14
          : 0;
      const tone = 110 + (stoneHash - 0.5) * 26 + (nFine - 0.5) * 16 + bandAccent;

      if (isJoint) {
        baseR[idx] = Math.round(tone * 0.46);
        baseG[idx] = Math.round(tone * 0.49);
        baseB[idx] = Math.round(tone * 0.45);
        height[idx] = 0.14;
        baseRough[idx] = 0.94;
        wetMask[idx] = Math.min(1, organicPuddle + 0.12);
      } else {
        baseR[idx] = Math.max(0, Math.min(255, Math.round(tone * 0.98)));
        baseG[idx] = Math.max(0, Math.min(255, Math.round(tone * 0.99)));
        baseB[idx] = Math.max(0, Math.min(255, Math.round(tone * 0.96)));
        height[idx] = 0.62 + (nFine - 0.5) * 0.16;
        baseRough[idx] = 0.80 + (nFine - 0.5) * 0.12;
        wetMask[idx] = organicPuddle;
      }
    }
  }

  const colorCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  const normalCanvas = document.createElement('canvas');
  colorCanvas.width = roughCanvas.width = normalCanvas.width = size;
  colorCanvas.height = roughCanvas.height = normalCanvas.height = size;

  const map = finalizeColorTexture(colorCanvas, 1, 1, maxAniso);
  const roughnessMap = finalizeDataTexture(roughCanvas, 1, 1, maxAniso);
  const normalMap = finalizeDataTexture(normalCanvas, 1, 1, maxAniso);

  return {
    size,
    baseR,
    baseG,
    baseB,
    baseRough,
    height,
    wetMask,
    colorCanvas,
    roughCanvas,
    normalCanvas,
    map,
    roughnessMap,
    normalMap,
    normalStrength: 4.2,
  };
}

/**
 * West Approach Road & East Exit Road texture:
 * U = across 5.5m road width (0..1), V = along road length.
 * Twin 1.6m rainwater puddle wagon ruts along u ≈ 0.30 and u ≈ 0.70 with flat-normal specular reflections.
 */
function createApproachRoadWetSurface(
  size: number,
  maxAniso: number,
  repeatV: number,
  muddyRuts: boolean,
): WetSurfaceData {
  const count = size * size;
  const baseR = new Uint8Array(count);
  const baseG = new Uint8Array(count);
  const baseB = new Uint8Array(count);
  const baseRough = new Float32Array(count);
  const height = new Float32Array(count);
  const wetMask = new Float32Array(count);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;

      const nDirt = fbm2D(u * 14, v * 14, 4, 2311);
      const nPebble = fbm2D(u * 38, v * 38, 3, 7459);
      const nPuddle = fbm2D(u * 4.5, v * 7.5, 4, 6601);

      // Twin 1.6m wagon ruts centered at u = 0.30 and u = 0.70
      const rutLeft = Math.exp(-Math.pow((u - 0.30) / 0.085, 2));
      const rutRight = Math.exp(-Math.pow((u - 0.70) / 0.085, 2));
      const rutFactor = Math.max(rutLeft, rutRight);

      // Broken cobbles concentrated along the cambered center crown (u ≈ 0.50)
      const crownFactor = Math.exp(-Math.pow((u - 0.5) / 0.16, 2));
      const cobbleCellX = ((u * 26) % 1) - 0.5;
      const cobbleCellY = ((v * 26) % 1) - 0.5;
      const isCobble =
        crownFactor > 0.32 &&
        nDirt > 0.44 &&
        Math.hypot(cobbleCellX, cobbleCellY) < 0.39;

      // Warm-cool high-contrast damp highland gravel-dirt roadbed so roads read unmistakably from eye-level & aerials
      const shoulder = Math.max(0, Math.min(1, (Math.abs(u - 0.5) - 0.37) / 0.13));
      const gravelStrip = Math.exp(-Math.pow((u - 0.5) / 0.24, 2));

      let r = 132 + gravelStrip * 18 + (nDirt - 0.5) * 30 + (nPebble - 0.5) * 16;
      let g = 117 + gravelStrip * 15 + (nDirt - 0.5) * 26 + (nPebble - 0.5) * 14;
      let b = 95 + gravelStrip * 11 + (nDirt - 0.5) * 20 + (nPebble - 0.5) * 11;
      let h = 0.56 + (nDirt - 0.5) * 0.22 + (nPebble - 0.5) * 0.14 - rutFactor * 0.30;
      let rough = 0.87 + (nPebble - 0.5) * 0.1;

      // Darken twin 1.6m muddy wagon wheel ruts distinctly against the pale gravel bed
      if (rutFactor > 0.08) {
        const rutDark = rutFactor * (muddyRuts ? 0.38 : 0.28);
        r *= 1 - rutDark;
        g *= 1 - rutDark * 1.02;
        b *= 1 - rutDark * 1.05;
      }

      if (isCobble) {
        const stoneLum = 134 + (nPebble - 0.5) * 22;
        r = stoneLum * 0.97;
        g = stoneLum * 0.96;
        b = stoneLum * 0.92;
        h += 0.18;
        rough = 0.78;
      }

      if (shoulder > 0.01) {
        const sEase = shoulder * shoulder * (3 - 2 * shoulder);
        r = r * (1 - sEase) + 76 * sEase;
        g = g * (1 - sEase) + 89 * sEase;
        b = b * (1 - sEase) + 58 * sEase;
        rough = rough * (1 - sEase) + 0.94 * sEase;
      }

      baseR[idx] = Math.max(0, Math.min(255, Math.round(r)));
      baseG[idx] = Math.max(0, Math.min(255, Math.round(g)));
      baseB[idx] = Math.max(0, Math.min(255, Math.round(b)));
      height[idx] = h;
      baseRough[idx] = rough;

      // Localized wetMask pools strongly inside the twin wagon ruts!
      const rutPuddle = muddyRuts ? rutFactor * (0.64 + nPuddle * 0.45) : rutFactor * (0.48 + nPuddle * 0.35);
      wetMask[idx] = Math.max(0, Math.min(1, rutPuddle + (1 - shoulder) * Math.max(0, nPuddle - 0.65) * 0.65));
    }
  }

  const colorCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  const normalCanvas = document.createElement('canvas');
  colorCanvas.width = roughCanvas.width = normalCanvas.width = size;
  colorCanvas.height = roughCanvas.height = normalCanvas.height = size;

  const map = finalizeColorTexture(colorCanvas, 1, repeatV, maxAniso);
  const roughnessMap = finalizeDataTexture(roughCanvas, 1, repeatV, maxAniso);
  const normalMap = finalizeDataTexture(normalCanvas, 1, repeatV, maxAniso);

  return {
    size,
    baseR,
    baseG,
    baseB,
    baseRough,
    height,
    wetMask,
    colorCanvas,
    roughCanvas,
    normalCanvas,
    map,
    roughnessMap,
    normalMap,
    normalStrength: 4.2,
  };
}

/**
 * Forged dark iron with procedural `wearMask` rust streaks & metallic specular edge wear.
 * Used for the 11m×7.5m bolted portcullis and 45° inward fortress wall spikes.
 */
function buildRustedIronMaps(size: number, maxAniso: number) {
  const colorCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  colorCanvas.width = roughCanvas.width = size;
  colorCanvas.height = roughCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p = idx * 4;

      const grain = fbm2D(u * 24, v * 24, 3, 441);
      // Vertical rust drip streaks under joints/rivets
      const rustStreak = fbm2D(u * 16, v * 3.5, 4, 719);
      const rustMask = Math.max(0, Math.min(1, (rustStreak - 0.52) * 3.2));

      const ironBase = 40 + (grain - 0.5) * 16;
      const rustR = 112 + (grain - 0.5) * 26;
      const rustG = 56 + (grain - 0.5) * 14;
      const rustB = 34 + (grain - 0.5) * 10;

      cImg.data[p] = Math.round(ironBase * (1 - rustMask) + rustR * rustMask);
      cImg.data[p + 1] = Math.round(ironBase * (1 - rustMask) + rustG * rustMask);
      cImg.data[p + 2] = Math.round((ironBase + 4) * (1 - rustMask) + rustB * rustMask);
      cImg.data[p + 3] = 255;

      // Bare iron is semi-metallic/sleek (roughness ~0.34), rust streaks are rough (0.82)
      const rough = 0.34 + grain * 0.14 + rustMask * 0.48;
      const rv = Math.max(30, Math.min(255, Math.round(rough * 255)));
      rImg.data[p] = rImg.data[p + 1] = rImg.data[p + 2] = rv;
      rImg.data[p + 3] = 255;

      height[idx] = 0.5 + (grain - 0.5) * 0.25 + rustMask * 0.12;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: finalizeColorTexture(colorCanvas, 2, 2, maxAniso),
    roughnessMap: finalizeDataTexture(roughCanvas, 2, 2, maxAniso),
    normalMap: buildNormalTextureFromHeight(height, null, size, 3.0, 0, maxAniso),
  };
}

/**
 * Weathered oak timber planks for the 1.6m×2.6m wooden side-door and Guard Shack interior.
 */
function buildTimberMaps(size: number, maxAniso: number) {
  const colorCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  colorCanvas.width = roughCanvas.width = size;
  colorCanvas.height = roughCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const height = new Float32Array(size * size);

  const planks = 6;
  const plankW = size / planks;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p = idx * 4;

      const plank = Math.floor(x / plankW);
      const localX = (x - plank * plankW) / plankW;
      const isSeam = localX < 0.04 || localX > 0.96;

      const grain = fbm2D(u * 36 + plank * 3.1, v * 5.0, 4, 1597);
      const wear = Math.pow(Math.max(0, v - 0.72) / 0.28, 1.5) * 0.35;
      const shift = ((plank * 17) % 13) - 6;

      let r = 92 + shift + (grain - 0.5) * 28;
      let g = 69 + shift * 0.8 + (grain - 0.5) * 22;
      let b = 49 + shift * 0.6 + (grain - 0.5) * 16;

      if (isSeam) {
        r *= 0.32;
        g *= 0.32;
        b *= 0.32;
        height[idx] = 0.1;
      } else {
        r *= 1 - wear;
        g *= 1 - wear;
        b *= 1 - wear;
        height[idx] = 0.55 + (grain - 0.5) * 0.24;
      }

      cImg.data[p] = Math.max(0, Math.min(255, Math.round(r)));
      cImg.data[p + 1] = Math.max(0, Math.min(255, Math.round(g)));
      cImg.data[p + 2] = Math.max(0, Math.min(255, Math.round(b)));
      cImg.data[p + 3] = 255;

      const rv = Math.round((isSeam ? 0.95 : 0.74 + (grain - 0.5) * 0.15) * 255);
      rImg.data[p] = rImg.data[p + 1] = rImg.data[p + 2] = rv;
      rImg.data[p + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: finalizeColorTexture(colorCanvas, 1, 1, maxAniso),
    roughnessMap: finalizeDataTexture(roughCanvas, 1, 1, maxAniso),
    normalMap: buildNormalTextureFromHeight(height, null, size, 3.6, 0, maxAniso),
  };
}

/**
 * Highland turf & exposed stone micro-detail map (multiplies vertexColors on 1.6km terrain).
 */
function buildTerrainDetailMaps(size: number, maxAniso: number) {
  const colorCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  colorCanvas.width = roughCanvas.width = size;
  colorCanvas.height = roughCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p = idx * 4;

      const n1 = fbm2D(u * 10, v * 10, 4, 3011);
      const n2 = fbm2D(u * 36, v * 36, 3, 6089);
      const blades = fbm2D(u * 72, v * 28, 2, 9127);
      const base = 152 + (n1 - 0.5) * 44 + (n2 - 0.5) * 30 + (blades - 0.5) * 26;
      // Rich dark-emerald moss/turf fallback so grass roots blend seamlessly with zero grey gaps
      const r = Math.max(48, Math.min(185, Math.round(base * 0.68)));
      const g = Math.max(88, Math.min(228, Math.round(base * 1.06)));
      const b = Math.max(38, Math.min(145, Math.round(base * 0.52)));

      cImg.data[p] = r;
      cImg.data[p + 1] = g;
      cImg.data[p + 2] = b;
      cImg.data[p + 3] = 255;

      const rv = Math.round((0.84 + (n2 - 0.5) * 0.16) * 255);
      rImg.data[p] = rImg.data[p + 1] = rImg.data[p + 2] = rv;
      rImg.data[p + 3] = 255;

      height[idx] = 0.5 + (n1 - 0.5) * 0.32 + (n2 - 0.5) * 0.24 + (blades - 0.5) * 0.18;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: finalizeColorTexture(colorCanvas, 84, 84, maxAniso),
    roughnessMap: finalizeDataTexture(roughCanvas, 84, 84, maxAniso),
    normalMap: buildNormalTextureFromHeight(height, null, size, 3.1, 0, maxAniso),
  };
}

/**
 * Foaming blue-grey canyon rapids texture with directional whitewater streaks.
 */
function buildRiverMaps(size: number, maxAniso: number) {
  const colorCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  colorCanvas.width = roughCanvas.width = size;
  colorCanvas.height = roughCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p = idx * 4;

      const flow = fbm2D(u * 4.5, v * 16.0, 4, 8821);
      const chop = fbm2D(u * 14.0, v * 28.0, 3, 4493);
      const foam = Math.max(0, Math.min(1, (flow * 0.65 + chop * 0.35 - 0.56) * 4.2));

      // Deep foaming blue-grey rapids
      const r = Math.round(54 * (1 - foam) + 216 * foam);
      const g = Math.round(82 * (1 - foam) + 228 * foam);
      const b = Math.round(98 * (1 - foam) + 235 * foam);

      cImg.data[p] = r;
      cImg.data[p + 1] = g;
      cImg.data[p + 2] = b;
      cImg.data[p + 3] = 255;

      // Open water glossy (0.09), whitewater foam rougher (0.58)
      const rv = Math.round((0.09 * (1 - foam) + 0.58 * foam) * 255);
      rImg.data[p] = rImg.data[p + 1] = rImg.data[p + 2] = rv;
      rImg.data[p + 3] = 255;

      height[idx] = flow * 0.6 + chop * 0.4;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: finalizeColorTexture(colorCanvas, 16, 4, maxAniso),
    roughnessMap: finalizeDataTexture(roughCanvas, 16, 4, maxAniso),
    normalMap: buildNormalTextureFromHeight(height, null, size, 3.2, 0, maxAniso),
  };
}

/**
 * Pass 2 LD-102 Weathered Lime Plaster (Cream, Ochre, Moss Grey) with trowel noise,
 * micro-cracks, vertical rain stains, and damp bottom wearMask.
 */
function buildPlasterMaps(
  size: number,
  maxAniso: number,
  baseRGB: [number, number, number],
  seed: number,
) {
  const colorCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  colorCanvas.width = roughCanvas.width = size;
  colorCanvas.height = roughCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p = idx * 4;

      const macro = fbm2D(u * 5.2, v * 5.2, 4, seed);
      const trowel = fbm2D(u * 22, v * 22, 3, seed + 131);
      const streak = fbm2D(u * 13, v * 2.2, 3, seed + 409);
      const sootMottle = fbm2D(u * 9.5, v * 9.5, 3, seed + 719);

      // Richer aged plaster weathering: soot/rain streaks + stronger bottom damp contact darkening
      const rainStain = Math.max(0, streak - 0.48) * 0.72;
      const dampBottom = Math.pow(Math.max(0, v - 0.56) / 0.44, 1.45) * 0.48;
      const dustVar = (sootMottle - 0.5) * 0.18;
      const tone =
        0.96 +
        (macro - 0.5) * 0.24 +
        (trowel - 0.5) * 0.1 +
        dustVar -
        rainStain * 0.32 -
        dampBottom * 0.36;

      cImg.data[p] = Math.max(0, Math.min(255, Math.round(baseRGB[0] * tone)));
      cImg.data[p + 1] = Math.max(0, Math.min(255, Math.round(baseRGB[1] * (tone + dampBottom * 0.03))));
      cImg.data[p + 2] = Math.max(0, Math.min(255, Math.round(baseRGB[2] * (tone - rainStain * 0.06))));
      cImg.data[p + 3] = 255;

      const rough = Math.max(0.56, Math.min(0.96, 0.87 + (trowel - 0.5) * 0.14 - dampBottom * 0.18));
      const rv = Math.round(rough * 255);
      rImg.data[p] = rImg.data[p + 1] = rImg.data[p + 2] = rv;
      rImg.data[p + 3] = 255;

      height[idx] = 0.55 + (macro - 0.5) * 0.22 + (trowel - 0.5) * 0.18;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: finalizeColorTexture(colorCanvas, 2, 2, maxAniso),
    roughnessMap: finalizeDataTexture(roughCanvas, 2, 2, maxAniso),
    normalMap: buildNormalTextureFromHeight(height, null, size, 2.5, 0, maxAniso),
  };
}

/**
 * Pass 3 Weathered 1F House Plinth Masonry with pronounced bottom 1.2m rising damp & street splash grime.
 */
function buildHousePlinthStoneMaps(size: number, maxAniso: number) {
  const colorCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  colorCanvas.width = roughCanvas.width = size;
  colorCanvas.height = roughCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const height = new Float32Array(size * size);

  const rows = 10;
  const cols = 5;
  const rowH = size / rows;
  const colW = size / cols;
  const rng = createPRNG(3319);
  const tones = Array.from({ length: rows * cols }, () => (rng() - 0.5) * 24);

  for (let y = 0; y < size; y++) {
    const v = y / size; // v = 1 is street-level base of 3.4m plinth (bottom 1.2m ≈ v > 0.62)
    const row = Math.min(rows - 1, Math.floor(y / rowH));
    const ly = (y - row * rowH) / rowH;
    const stagger = (row % 2) * 0.5;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const sx = (x + stagger * colW) % size;
      const col = Math.min(cols - 1, Math.floor(sx / colW));
      const lx = (sx - col * colW) / colW;
      const idx = y * size + x;
      const p = idx * 4;

      const isMortar = lx < 0.055 || lx > 0.945 || ly < 0.085 || ly > 0.915;
      const n = fbm2D(u * 18, v * 18, 3, 2293);
      const dampNoise = fbm2D(u * 7, v * 5, 3, 6101);
      // Pronounced bottom 1.2m street splash & damp contact darkening
      const bottomDamp = Math.pow(Math.max(0, v - 0.54) / 0.46, 1.35) * (0.52 + dampNoise * 0.34);

      let lum = 102 + tones[row * cols + col] + (n - 0.5) * 20;
      let rough = 0.84 + (n - 0.5) * 0.1;
      if (isMortar) {
        lum *= 0.42;
        height[idx] = 0.12;
        rough = 0.96;
      } else {
        lum *= 1.0 - bottomDamp * 0.52;
        height[idx] = 0.64 + (n - 0.5) * 0.2;
        rough = Math.max(0.38, rough - bottomDamp * 0.32);
      }

      cImg.data[p] = Math.max(0, Math.min(255, Math.round(lum * (1.0 - bottomDamp * 0.1))));
      cImg.data[p + 1] = Math.max(0, Math.min(255, Math.round(lum * (1.01 + bottomDamp * 0.04))));
      cImg.data[p + 2] = Math.max(0, Math.min(255, Math.round(lum * (0.98 - bottomDamp * 0.06))));
      cImg.data[p + 3] = 255;

      const rv = Math.round(rough * 255);
      rImg.data[p] = rImg.data[p + 1] = rImg.data[p + 2] = rv;
      rImg.data[p + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: finalizeColorTexture(colorCanvas, 2.2, 1.0, maxAniso),
    roughnessMap: finalizeDataTexture(roughCanvas, 2.2, 1.0, maxAniso),
    normalMap: buildNormalTextureFromHeight(height, null, size, 4.8, 0, maxAniso),
  };
}

/**
 * Dressed weathered sandstone slabs for +0.185m raised sidewalks & beveled street curbs.
 */
function buildSidewalkFlagstoneMaps(size: number, maxAniso: number) {
  const colorCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  colorCanvas.width = roughCanvas.width = size;
  colorCanvas.height = roughCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const height = new Float32Array(size * size);

  const rows = 8;
  const cols = 4;
  const rowH = size / rows;
  const colW = size / cols;
  const rng = createPRNG(6047);
  const tones = Array.from({ length: rows * cols }, () => (rng() - 0.5) * 20);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = Math.min(rows - 1, Math.floor(y / rowH));
    const ly = (y - row * rowH) / rowH;
    const stagger = (row % 2) * 0.5;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const sx = (x + stagger * colW) % size;
      const col = Math.min(cols - 1, Math.floor(sx / colW));
      const lx = (sx - col * colW) / colW;
      const idx = y * size + x;
      const p = idx * 4;

      const isJoint = lx < 0.04 || lx > 0.96 || ly < 0.06 || ly > 0.94;
      const n = fbm2D(u * 20, v * 20, 3, 8111);
      const damp = Math.max(0, fbm2D(u * 5, v * 5, 3, 1997) - 0.52) * 0.45;
      let lum = 122 + tones[row * cols + col] + (n - 0.5) * 16;
      if (isJoint) {
        lum *= 0.48;
        height[idx] = 0.16;
      } else {
        lum *= 1.0 - damp * 0.35;
        height[idx] = 0.65 + (n - 0.5) * 0.14;
      }
      cImg.data[p] = Math.round(lum * 0.99);
      cImg.data[p + 1] = Math.round(lum * 0.99);
      cImg.data[p + 2] = Math.round(lum * 0.96);
      cImg.data[p + 3] = 255;

      const rv = Math.round(Math.max(0.45, 0.84 - damp * 0.32) * 255);
      rImg.data[p] = rImg.data[p + 1] = rImg.data[p + 2] = rv;
      rImg.data[p + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: finalizeColorTexture(colorCanvas, 1, 22, maxAniso),
    roughnessMap: finalizeDataTexture(roughCanvas, 1, 22, maxAniso),
    normalMap: buildNormalTextureFromHeight(height, null, size, 3.8, 0, maxAniso),
  };
}

/**
 * Wheel-thrown terracotta clay texture with faint horizontal lathe ridges & kiln blush.
 */
function buildTerracottaClayMaps(size: number, maxAniso: number) {
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const latheRing = Math.sin(v * Math.PI * 36) * 0.5 + 0.5;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p = idx * 4;
      const n = fbm2D(u * 12, v * 12, 3, 4493);
      const tone = 0.86 + (n - 0.5) * 0.24 + (latheRing - 0.5) * 0.08;
      cImg.data[p] = Math.min(255, Math.round(176 * tone));
      cImg.data[p + 1] = Math.min(255, Math.round(108 * tone));
      cImg.data[p + 2] = Math.min(255, Math.round(74 * tone));
      cImg.data[p + 3] = 255;
      height[idx] = 0.5 + latheRing * 0.25 + (n - 0.5) * 0.15;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  return {
    map: finalizeColorTexture(colorCanvas, 1, 1, maxAniso),
    normalMap: buildNormalTextureFromHeight(height, null, size, 2.2, 0, maxAniso),
  };
}

/**
 * Soft warm radial mist halo sprite for 2800K wall gaslamps (excluded from Blender .glb).
 */
function buildGaslampHaloTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0.0, 'rgba(255, 224, 152, 0.95)');
  grad.addColorStop(0.24, 'rgba(255, 184, 77, 0.50)');
  grad.addColorStop(0.58, 'rgba(235, 138, 46, 0.14)');
  grad.addColorStop(1.0, 'rgba(200, 100, 30, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Pass 2 LD-102 Weathered Brick Wall (Swap 04 & Chimneys) with multi-tone kiln variation & recessed mortar.
 */
function buildBrickMaps(size: number, maxAniso: number, sootFactor = 0.0, seed = 7723) {
  const colorCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  colorCanvas.width = roughCanvas.width = size;
  colorCanvas.height = roughCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const height = new Float32Array(size * size);

  const rows = 16;
  const cols = 8;
  const rowH = size / rows;
  const colW = size / cols;
  const rng = createPRNG(seed);
  const shifts = Array.from({ length: rows * cols }, () => (rng() - 0.5) * 34);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = Math.min(rows - 1, Math.floor(y / rowH));
    const ly = (y - row * rowH) / rowH;
    const stagger = (row % 2) * 0.5;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const sx = (x + stagger * colW) % size;
      const col = Math.min(cols - 1, Math.floor(sx / colW));
      const lx = (sx - col * colW) / colW;
      const idx = y * size + x;
      const p = idx * 4;

      const isMortar = lx < 0.06 || lx > 0.94 || ly < 0.1 || ly > 0.9;
      const n = fbm2D(u * 20, v * 20, 3, seed + 51);
      const grime = fbm2D(u * 8, v * 3.5, 3, seed + 193);
      const topSoot = sootFactor > 0 ? Math.pow(Math.max(0, 1 - v * 1.4), 1.6) * sootFactor : 0;

      if (isMortar) {
        const m = Math.round((118 + (n - 0.5) * 24) * (1 - topSoot * 0.55));
        cImg.data[p] = m;
        cImg.data[p + 1] = Math.round(m * 0.97);
        cImg.data[p + 2] = Math.round(m * 0.91);
        cImg.data[p + 3] = 255;
        height[idx] = 0.14;
        rImg.data[p] = rImg.data[p + 1] = rImg.data[p + 2] = 242;
        rImg.data[p + 3] = 255;
      } else {
        const sh = shifts[row * cols + col];
        const damp = Math.max(0, grime - 0.54) * 0.35 + topSoot * 0.58;
        const r = Math.max(0, Math.min(255, Math.round((138 + sh + (n - 0.5) * 22) * (1 - damp))));
        const g = Math.max(0, Math.min(255, Math.round((86 + sh * 0.65 + (n - 0.5) * 16) * (1 - damp))));
        const b = Math.max(0, Math.min(255, Math.round((68 + sh * 0.5 + (n - 0.5) * 14) * (1 - damp))));
        cImg.data[p] = r;
        cImg.data[p + 1] = g;
        cImg.data[p + 2] = b;
        cImg.data[p + 3] = 255;
        height[idx] = 0.62 + (n - 0.5) * 0.22;
        const rv = Math.round((0.84 + (n - 0.5) * 0.12) * 255);
        rImg.data[p] = rImg.data[p + 1] = rImg.data[p + 2] = rv;
        rImg.data[p + 3] = 255;
      }
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: finalizeColorTexture(colorCanvas, 2, 2, maxAniso),
    roughnessMap: finalizeDataTexture(roughCanvas, 2, 2, maxAniso),
    normalMap: buildNormalTextureFromHeight(height, null, size, 4.4, 0, maxAniso),
  };
}

/**
 * Pass 2 LD-102 Ridged Terracotta or Overlapping Slate Roof Tiles with lichen/moss weathering.
 */
function buildRoofTileMaps(
  size: number,
  maxAniso: number,
  style: 'terracotta' | 'terracotta_weathered' | 'slate_dark' | 'slate_weathered',
  seed: number,
) {
  const colorCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  colorCanvas.width = roughCanvas.width = size;
  colorCanvas.height = roughCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const height = new Float32Array(size * size);

  const isSlate = style === 'slate_dark' || style === 'slate_weathered';
  const rows = isSlate ? 16 : 12;
  const cols = isSlate ? 12 : 14;
  const rowH = size / rows;
  const colW = size / cols;
  const rng = createPRNG(seed);
  const tileVar = Array.from({ length: rows * cols }, () => (rng() - 0.5) * 26);

  const palette: Record<typeof style, [number, number, number]> = {
    terracotta: [152, 92, 68],
    terracotta_weathered: [122, 76, 58],
    slate_dark: [74, 83, 92],
    slate_weathered: [92, 98, 102],
  };
  const [br, bg, bb] = palette[style];

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = Math.min(rows - 1, Math.floor(y / rowH));
    const ly = (y - row * rowH) / rowH;
    const stagger = isSlate ? (row % 2) * 0.5 : 0;

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const sx = (x + stagger * colW) % size;
      const col = Math.min(cols - 1, Math.floor(sx / colW));
      const lx = (sx - col * colW) / colW;
      const idx = y * size + x;
      const p = idx * 4;

      const n = fbm2D(u * 16, v * 16, 3, seed + 71);
      const moss = Math.max(0, fbm2D(u * 7, v * 7, 3, seed + 227) - 0.58) * (style.includes('weathered') ? 1.5 : 0.75);
      const tv = tileVar[row * cols + col];

      let ridgeH: number;
      let shade: number;
      if (isSlate) {
        const edgeGap = lx < 0.05 || lx > 0.95 ? 0.55 : 1.0;
        const overlapShadow = ly < 0.14 ? 0.62 + (ly / 0.14) * 0.38 : 1.0;
        ridgeH = (0.35 + ly * 0.45) * edgeGap;
        shade = edgeGap * overlapShadow;
      } else {
        // Curved barrel terracotta clay tile profile
        const arch = Math.sin(lx * Math.PI);
        const overlapShadow = ly < 0.15 ? 0.55 + (ly / 0.15) * 0.45 : 1.0;
        ridgeH = 0.2 + arch * 0.65 + ly * 0.15;
        shade = (0.72 + arch * 0.34) * overlapShadow;
      }

      let r = (br + tv + (n - 0.5) * 18) * shade;
      let g = (bg + tv * 0.8 + (n - 0.5) * 16) * shade;
      let b = (bb + tv * 0.7 + (n - 0.5) * 14) * shade;

      // Subtle damp moss weathering in tile troughs
      const mossClamp = Math.min(0.45, moss);
      r = r * (1 - mossClamp) + 74 * mossClamp;
      g = g * (1 - mossClamp) + 92 * mossClamp;
      b = b * (1 - mossClamp) + 64 * mossClamp;

      cImg.data[p] = Math.max(0, Math.min(255, Math.round(r)));
      cImg.data[p + 1] = Math.max(0, Math.min(255, Math.round(g)));
      cImg.data[p + 2] = Math.max(0, Math.min(255, Math.round(b)));
      cImg.data[p + 3] = 255;

      // Wet slate catches subtle overcast sheen; terracotta stays matte-damp
      const baseRough = isSlate ? 0.56 : 0.78;
      const rv = Math.round(Math.max(0.28, Math.min(0.95, baseRough + (n - 0.5) * 0.16)) * 255);
      rImg.data[p] = rImg.data[p + 1] = rImg.data[p + 2] = rv;
      rImg.data[p + 3] = 255;

      height[idx] = ridgeH;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: finalizeColorTexture(colorCanvas, 3, 2, maxAniso),
    roughnessMap: finalizeDataTexture(roughCanvas, 3, 2, maxAniso),
    normalMap: buildNormalTextureFromHeight(height, null, size, 5.2, 0, maxAniso),
  };
}

/**
 * Slatted wooden shutter CanvasTexture with horizontal louver slats & iron crossbar detail.
 */
function buildShutterWoodMaps(size: number, maxAniso: number) {
  const colorCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  colorCanvas.width = roughCanvas.width = size;
  colorCanvas.height = roughCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;
  const cImg = cCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p = idx * 4;

      const isFrame = u < 0.14 || u > 0.86 || v < 0.08 || v > 0.92;
      const isCrossbar = Math.abs(v - 0.22) < 0.045 || Math.abs(v - 0.78) < 0.045;
      const grain = fbm2D(u * 26, v * 8, 3, 5113);
      const slatPhase = (v * 14) % 1;

      let r = 84 + (grain - 0.5) * 20;
      let g = 65 + (grain - 0.5) * 16;
      let b = 49 + (grain - 0.5) * 12;
      let h = 0.55;

      if (isCrossbar && !isFrame) {
        r *= 0.85;
        g *= 0.85;
        b *= 0.85;
        h = 0.82;
      } else if (!isFrame) {
        const louver = 0.65 + slatPhase * 0.35;
        r *= louver;
        g *= louver;
        b *= louver;
        h = 0.25 + slatPhase * 0.45;
      } else {
        h = 0.78;
      }

      cImg.data[p] = Math.max(0, Math.min(255, Math.round(r)));
      cImg.data[p + 1] = Math.max(0, Math.min(255, Math.round(g)));
      cImg.data[p + 2] = Math.max(0, Math.min(255, Math.round(b)));
      cImg.data[p + 3] = 255;

      const rv = Math.round((0.76 + (grain - 0.5) * 0.14) * 255);
      rImg.data[p] = rImg.data[p + 1] = rImg.data[p + 2] = rv;
      rImg.data[p + 3] = 255;
      height[idx] = h;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: finalizeColorTexture(colorCanvas, 1, 1, maxAniso),
    roughnessMap: finalizeDataTexture(roughCanvas, 1, 1, maxAniso),
    normalMap: buildNormalTextureFromHeight(height, null, size, 4.2, 0, maxAniso),
  };
}

export function createWorldMaterialBank(
  renderer: THREE.WebGLRenderer,
  initialWetness = 0.72,
): WorldMaterialBank {
  // PC-Safety Guardrail (8GB RAM / Ryzen 5 5600G): strictly cap texture anisotropy at 4
  const maxAniso = Math.min(4, renderer.capabilities.getMaxAnisotropy());

  const stoneMaps = buildFortressStoneMaps(512, maxAniso, false);
  const stoneDarkMaps = buildFortressStoneMaps(512, maxAniso, true);
  const ironMaps = buildRustedIronMaps(256, maxAniso);
  const timberMaps = buildTimberMaps(256, maxAniso);
  const terrainMaps = buildTerrainDetailMaps(256, maxAniso);
  const riverMaps = buildRiverMaps(256, maxAniso);

  // Pass 2/3 LD-102 Procedural PBR Maps (toned-down weathered medieval plaster + bottom damp plinth)
  const plasterCreamMaps = buildPlasterMaps(256, maxAniso, [178, 169, 152], 2111);
  const plasterOchreMaps = buildPlasterMaps(256, maxAniso, [165, 143, 108], 3229);
  const plasterMossMaps = buildPlasterMaps(256, maxAniso, [142, 147, 136], 4337);
  const housePlinthMaps = buildHousePlinthStoneMaps(256, maxAniso);
  const exposedBrickMaps = buildBrickMaps(256, maxAniso, 0.08, 5441);
  const chimneyBrickMaps = buildBrickMaps(256, maxAniso, 0.72, 6553);
  const roofTerraMaps = buildRoofTileMaps(256, maxAniso, 'terracotta', 7669);
  const roofTerraWthMaps = buildRoofTileMaps(256, maxAniso, 'terracotta_weathered', 8779);
  const roofSlateDarkMaps = buildRoofTileMaps(256, maxAniso, 'slate_dark', 9883);
  const roofSlateWthMaps = buildRoofTileMaps(256, maxAniso, 'slate_weathered', 10993);
  const shutterMaps = buildShutterWoodMaps(128, maxAniso);
  const sidewalkMaps = buildSidewalkFlagstoneMaps(256, maxAniso);
  const terracottaMaps = buildTerracottaClayMaps(128, maxAniso);
  const gaslampHaloTex = buildGaslampHaloTexture();

  // Seamless non-repeating organic puddle cobbles (Rule #19: min roughness 0.12, toroidal organic noise)
  const cobbleSurf = createCobbleWetSurface(256, maxAniso, 22, 22, false);
  const streetRoadSurf = createCobbleWetSurface(512, maxAniso, 1, 1, true);
  const marketPaverSurf = createMarketConcentricWetSurface(512, maxAniso);
  const approachSurf = createApproachRoadWetSurface(256, maxAniso, 58, true);
  const exitSurf = createApproachRoadWetSurface(256, maxAniso, 110, false);

  updateWetSurfaceMaps(cobbleSurf, initialWetness);
  updateWetSurfaceMaps(streetRoadSurf, initialWetness);
  updateWetSurfaceMaps(marketPaverSurf, initialWetness * 0.9);
  updateWetSurfaceMaps(approachSurf, initialWetness);
  updateWetSurfaceMaps(exitSurf, initialWetness * 0.65);

  const terrain = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#68bc36'),
    vertexColors: true,
    map: terrainMaps.map,
    roughnessMap: terrainMaps.roughnessMap,
    normalMap: terrainMaps.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.08,
  });

  const fortressStone = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#8e96a0'),
    map: stoneMaps.map,
    roughnessMap: stoneMaps.roughnessMap,
    normalMap: stoneMaps.normalMap,
    normalScale: new THREE.Vector2(1.22, 1.22),
    roughness: 1.0,
    metalness: 0.02,
  });
  stoneMaps.map.repeat.set(6, 2.2);
  stoneMaps.roughnessMap.repeat.set(6, 2.2);
  stoneMaps.normalMap.repeat.set(6, 2.2);

  const fortressStoneDark = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#7a828c'),
    map: stoneDarkMaps.map,
    roughnessMap: stoneDarkMaps.roughnessMap,
    normalMap: stoneDarkMaps.normalMap,
    normalScale: new THREE.Vector2(1.18, 1.18),
    roughness: 1.0,
    metalness: 0.03,
  });
  stoneDarkMaps.map.repeat.set(2.2, 2.6);
  stoneDarkMaps.roughnessMap.repeat.set(2.2, 2.6);
  stoneDarkMaps.normalMap.repeat.set(2.2, 2.6);

  const courtyardCobble = new THREE.MeshStandardMaterial({
    map: cobbleSurf.map,
    roughnessMap: cobbleSurf.roughnessMap,
    normalMap: cobbleSurf.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughness: 1.0,
    metalness: 0.04,
  });

  const courtyardRoadMark = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#8e9290'),
    map: cobbleSurf.map,
    roughnessMap: cobbleSurf.roughnessMap,
    normalMap: cobbleSurf.normalMap,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughness: 0.88,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const approachRoad = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#c89c6a'),
    map: approachSurf.map,
    roughnessMap: approachSurf.roughnessMap,
    normalMap: approachSurf.normalMap,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughness: 1.0,
    metalness: 0.02,
    envMapIntensity: 0.14,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const exitRoad = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#cca474'),
    map: exitSurf.map,
    roughnessMap: exitSurf.roughnessMap,
    normalMap: exitSurf.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughness: 1.0,
    metalness: 0.02,
    envMapIntensity: 0.14,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const rustedIron = new THREE.MeshStandardMaterial({
    map: ironMaps.map,
    roughnessMap: ironMaps.roughnessMap,
    normalMap: ironMaps.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 1.0,
    metalness: 0.82,
  });

  const weatheredTimber = new THREE.MeshStandardMaterial({
    map: timberMaps.map,
    roughnessMap: timberMaps.roughnessMap,
    normalMap: timberMaps.normalMap,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughness: 1.0,
    metalness: 0.04,
  });

  // Pass 4 Organic Mossy Limestone Strata Maps (replaces old grid-textured masonry on boulders & outcrops!)
  const organicRockMaps = (() => {
    const sz = 256;
    const cCanvas = document.createElement('canvas');
    const rCanvas = document.createElement('canvas');
    cCanvas.width = rCanvas.width = sz;
    cCanvas.height = rCanvas.height = sz;
    const cCtx = cCanvas.getContext('2d')!;
    const rCtx = rCanvas.getContext('2d')!;
    const cImg = cCtx.createImageData(sz, sz);
    const rImg = rCtx.createImageData(sz, sz);
    const h = new Float32Array(sz * sz);
    for (let y = 0; y < sz; y++) {
      const v = y / sz;
      for (let x = 0; x < sz; x++) {
        const u = x / sz;
        const idx = y * sz + x;
        const p = idx * 4;
        const strata = fbm2D(u * 4.5, v * 16.0, 4, 7011);
        const fracture = fbm2D(u * 14.0 + strata * 1.4, v * 14.0, 3, 2143);
        const mossPatch = fbm2D(u * 6.5 + 3.2, v * 6.5 - 1.8, 3, 5581);
        const mossAmt = Math.max(0, Math.min(1, (mossPatch - 0.56) * 3.8)) * (1.0 - v * 0.45);
        const lum = 92 + (strata - 0.5) * 44 + (fracture - 0.5) * 28;
        const r = lum * 0.98 * (1 - mossAmt) + 66 * mossAmt;
        const g = lum * 1.0 * (1 - mossAmt) + 84 * mossAmt;
        const b = lum * 0.96 * (1 - mossAmt) + 49 * mossAmt;
        cImg.data[p] = Math.max(0, Math.min(255, Math.round(r)));
        cImg.data[p + 1] = Math.max(0, Math.min(255, Math.round(g)));
        cImg.data[p + 2] = Math.max(0, Math.min(255, Math.round(b)));
        cImg.data[p + 3] = 255;
        const rv = Math.round((0.86 + (fracture - 0.5) * 0.16 + mossAmt * 0.08) * 255);
        rImg.data[p] = rImg.data[p + 1] = rImg.data[p + 2] = Math.max(150, Math.min(250, rv));
        rImg.data[p + 3] = 255;
        h[idx] = 0.5 + (strata - 0.5) * 0.36 + (fracture - 0.5) * 0.24;
      }
    }
    cCtx.putImageData(cImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
    return {
      map: finalizeColorTexture(cCanvas, 2, 2, maxAniso),
      roughnessMap: finalizeDataTexture(rCanvas, 2, 2, maxAniso),
      normalMap: buildNormalTextureFromHeight(h, null, sz, 4.4, 0, maxAniso),
    };
  })();

  const limestoneCliff = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#c8cbc4'),
    map: organicRockMaps.map,
    roughnessMap: organicRockMaps.roughnessMap,
    normalMap: organicRockMaps.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughness: 1.0,
    metalness: 0.02,
  });

  // Unified Wind, River, Sun, Camera & World-Space Macro Weathering uniforms (PBR-backed -> 100% Blender .glb export safe!)
  const sharedEnvUniforms = {
    uTime: { value: 0 },
    uWindStrength: { value: 0.58 },
    uWindDir: { value: new THREE.Vector2(0.86, 0.51).normalize() },
    uWetness: { value: initialWetness },
    uSunDir: { value: new THREE.Vector3(-0.28, 0.56, -0.78).normalize() },
    uSunIntensity: { value: 1.0 },
    uCamPos: { value: new THREE.Vector3(-96, 2.2, 1.4) },
    uGodRayOpacity: { value: 1.0 },
  };

  /**
   * PBR-safe World-Space Macro Weathering Injector (Balanced lived-in moss, damp plinths & subtle grime).
   * - Breaks repeating tile grids on cobbles, fortress walls, facades, roofs & timber across eye-level & aerial views.
   * - Uses unique variable names (`macroWeatherWorldPos`, NEVER `worldPosition`) to satisfy Rule #28.
   * - Keeps roughness strictly >= 0.14 to satisfy Rule #19 (no Bloom white glare hotspots).
   */
  const attachMacroWeatheringShader = (
    mat: THREE.MeshStandardMaterial,
    mode: 'cobble' | 'dirt_road' | 'wall_stone' | 'facade' | 'roof' | 'timber',
    strength = 1.0,
  ) => {
    mat.customProgramCacheKey = () => `macro_weather_${mode}_${strength.toFixed(2)}`;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWetness = sharedEnvUniforms.uWetness;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vMacroWorldPos;
          varying vec3 vMacroWorldNorm;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec4 macroWeatherLocal = vec4(transformed, 1.0);
          vec3 macroWeatherNormLocal = objectNormal;
          #ifdef USE_INSTANCING
            macroWeatherLocal = instanceMatrix * macroWeatherLocal;
            macroWeatherNormLocal = mat3(instanceMatrix) * macroWeatherNormLocal;
          #endif
          vec4 macroWeatherWorldPos = modelMatrix * macroWeatherLocal;
          vMacroWorldPos = macroWeatherWorldPos.xyz;
          vMacroWorldNorm = normalize(mat3(modelMatrix) * macroWeatherNormLocal);`,
        );

      const noiseHelpers = `
        uniform float uWetness;
        varying vec3 vMacroWorldPos;
        varying vec3 vMacroWorldNorm;

        float mwHash2(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float mwNoise2(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(mwHash2(i + vec2(0.0, 0.0)), mwHash2(i + vec2(1.0, 0.0)), u.x),
            mix(mwHash2(i + vec2(0.0, 1.0)), mwHash2(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }
        float mwFbm2(vec2 p) {
          float v = 0.0;
          v += 0.55 * mwNoise2(p);
          v += 0.30 * mwNoise2(p * 2.13 + vec2(17.3, -9.1));
          v += 0.15 * mwNoise2(p * 4.41 + vec2(-11.7, 23.4));
          return v;
        }
      `;

      let colorSnippet = '';
      let roughSnippet = '';

      if (mode === 'cobble') {
        colorSnippet = `
          float mDirty = mwFbm2(vMacroWorldPos.xz * 0.075);
          float mMicro = mwNoise2(vMacroWorldPos.xz * 0.32 + vec2(4.2, -7.8));
          float mPuddle = smoothstep(0.46, 0.78, mwFbm2(vMacroWorldPos.xz * 0.055 + vec2(-13.4, 8.9))) * uWetness;
          // Subtle mossy curb/gutter dampness & lived-in dirt wheel wear
          float curbEdge = smoothstep(3.1, 5.4, abs(vMacroWorldPos.z)) * (1.0 - smoothstep(5.4, 7.2, abs(vMacroWorldPos.z)));
          float mossAmt = smoothstep(0.48, 0.80, mMicro) * (0.28 + curbEdge * 0.55) * ${strength.toFixed(2)};
          vec3 grimeCol = diffuseColor.rgb * (0.76 + mDirty * 0.28);
          grimeCol = mix(grimeCol, vec3(0.19, 0.23, 0.15), clamp(mossAmt * 0.42, 0.0, 0.34));
          // Damp puddle albedo darkening
          grimeCol *= (1.0 - mPuddle * 0.26 * ${strength.toFixed(2)});
          diffuseColor.rgb = mix(diffuseColor.rgb, grimeCol, 0.82 * ${strength.toFixed(2)});
        `;
        roughSnippet = `
          float rMacro = mwFbm2(vMacroWorldPos.xz * 0.065 + vec2(-9.2, 5.1));
          float rPuddle = smoothstep(0.48, 0.78, rMacro) * uWetness;
          roughnessFactor = mix(roughnessFactor, 0.16, clamp(rPuddle * 0.78, 0.0, 0.78));
          roughnessFactor = clamp(roughnessFactor + (rMacro - 0.5) * 0.14, 0.14, 0.96);
        `;
      } else if (mode === 'dirt_road') {
        // Warm earthy worn dirt & pebbles with damp soil ruts (NEVER a cool-grey sky mirror!)
        colorSnippet = `
          float mDirty = mwFbm2(vMacroWorldPos.xz * 0.085);
          float mPebble = mwNoise2(vMacroWorldPos.xz * 0.45 + vec2(3.1, -6.4));
          float mDampRut = smoothstep(0.54, 0.84, mwFbm2(vMacroWorldPos.xz * 0.06 + vec2(-11.2, 7.4))) * uWetness;
          vec3 warmEarth = mix(diffuseColor.rgb, vec3(0.24, 0.145, 0.075), 0.28);
          warmEarth *= (0.82 + mDirty * 0.30 + (mPebble - 0.5) * 0.12);
          warmEarth *= (1.0 - mDampRut * 0.22);
          diffuseColor.rgb = mix(diffuseColor.rgb, warmEarth, 0.88 * ${strength.toFixed(2)});
        `;
        roughSnippet = `
          float rDirt = mwFbm2(vMacroWorldPos.xz * 0.07 + vec2(-7.2, 4.1));
          float rDamp = smoothstep(0.58, 0.86, rDirt) * uWetness;
          roughnessFactor = mix(max(roughnessFactor, 0.80), 0.48, clamp(rDamp * 0.62, 0.0, 0.62));
          roughnessFactor = clamp(roughnessFactor, 0.48, 0.98);
        `;
      } else if (mode === 'wall_stone') {
        colorSnippet = `
          vec2 wallUV = vec2(vMacroWorldPos.x + vMacroWorldPos.z, vMacroWorldPos.y);
          float mBlotch = mwFbm2(wallUV * 0.11);
          float mStreaks = mwNoise2(vec2((vMacroWorldPos.x - vMacroWorldPos.z) * 0.55, vMacroWorldPos.y * 0.14));
          // Rising damp & base moss near ground contact (y = 0..2.4m)
          float baseDamp = 1.0 - smoothstep(-0.2, 2.35, vMacroWorldPos.y);
          float baseMoss = baseDamp * smoothstep(0.32, 0.75, mwFbm2(vMacroWorldPos.xz * 0.28 + vec2(0.0, vMacroWorldPos.y * 0.4)));
          // Upper weather lichen / rainwater stains
          float stain = smoothstep(0.42, 0.82, mBlotch * 0.65 + mStreaks * 0.35);
          vec3 weathered = diffuseColor.rgb * (0.82 + mBlotch * 0.28);
          weathered *= (1.0 - baseDamp * (0.24 + uWetness * 0.12));
          weathered = mix(weathered, vec3(0.20, 0.25, 0.16), clamp(baseMoss * 0.48, 0.0, 0.40));
          weathered *= (1.0 - stain * 0.16);
          diffuseColor.rgb = mix(diffuseColor.rgb, weathered, 0.88 * ${strength.toFixed(2)});
        `;
        roughSnippet = `
          float rWall = mwFbm2(vec2(vMacroWorldPos.x + vMacroWorldPos.z, vMacroWorldPos.y) * 0.14);
          float rBaseWet = (1.0 - smoothstep(0.0, 1.8, vMacroWorldPos.y)) * uWetness * 0.22;
          roughnessFactor = clamp(roughnessFactor + (rWall - 0.5) * 0.18 - rBaseWet, 0.24, 0.96);
        `;
      } else if (mode === 'facade') {
        colorSnippet = `
          // Per-house world-grid subtle patina variation so neighboring rowhouses never look identical
          vec2 houseCell = floor(vMacroWorldPos.xz * 0.135);
          float houseHash = mwHash2(houseCell);
          float houseWarmth = (houseHash - 0.5) * 0.13;
          float houseBright = 0.91 + mwHash2(houseCell + vec2(19.4, -7.2)) * 0.18;

          vec2 facUV = vec2(vMacroWorldPos.x + vMacroWorldPos.z, vMacroWorldPos.y);
          float plasterGrime = mwFbm2(facUV * 0.22);
          // Vertical rain-stain streaks below windowsills & cornice belts
          float sillStreakNoise = mwNoise2(vec2((vMacroWorldPos.x + vMacroWorldPos.z) * 1.45, vMacroWorldPos.y * 0.16));
          float sillBand = smoothstep(2.9, 4.4, vMacroWorldPos.y) * (1.0 - smoothstep(8.2, 10.6, vMacroWorldPos.y));
          float rainStreak = smoothstep(0.56, 0.86, sillStreakNoise) * sillBand * 0.22;

          // Rising damp at 1F/2F plinth belt transition & subtle moss on shaded bases
          float plinthTransition = (1.0 - smoothstep(2.6, 4.3, vMacroWorldPos.y)) * 0.16;
          float eaveShade = smoothstep(8.0, 11.4, vMacroWorldPos.y) * 0.10;

          vec3 tinted = diffuseColor.rgb * houseBright;
          tinted.r *= (1.0 + houseWarmth * 0.65);
          tinted.b *= (1.0 - houseWarmth * 0.65);
          tinted *= (0.86 + plasterGrime * 0.24);
          tinted *= (1.0 - rainStreak - plinthTransition - eaveShade);
          diffuseColor.rgb = mix(diffuseColor.rgb, tinted, 0.86 * ${strength.toFixed(2)});
        `;
        roughSnippet = `
          float rFac = mwNoise2(vec2(vMacroWorldPos.x + vMacroWorldPos.z, vMacroWorldPos.y) * 0.26);
          roughnessFactor = clamp(roughnessFactor + (rFac - 0.5) * 0.14, 0.34, 0.96);
        `;
      } else if (mode === 'roof') {
        colorSnippet = `
          vec2 roofCell = floor(vMacroWorldPos.xz * 0.135);
          float rHash = mwHash2(roofCell + vec2(3.7, 11.2));
          float rPatch = mwFbm2(vMacroWorldPos.xz * 0.18);
          float mossRoof = smoothstep(0.54, 0.82, mwFbm2(vMacroWorldPos.xz * 0.31 + vec2(8.1, -4.3)))
                         * smoothstep(0.25, 0.85, vMacroWorldNorm.y);
          vec3 roofCol = diffuseColor.rgb * (0.84 + rHash * 0.26) * (0.88 + rPatch * 0.22);
          roofCol = mix(roofCol, vec3(0.22, 0.27, 0.17), clamp(mossRoof * 0.34, 0.0, 0.28));
          diffuseColor.rgb = mix(diffuseColor.rgb, roofCol, 0.84 * ${strength.toFixed(2)});
        `;
        roughSnippet = `
          float rRoofN = mwNoise2(vMacroWorldPos.xz * 0.24);
          roughnessFactor = clamp(roughnessFactor + (rRoofN - 0.5) * 0.16 - uWetness * 0.14, 0.28, 0.96);
        `;
      } else {
        // 'timber': subtle per-house & world-space timber stain diversity (aged walnut -> weathered cedar -> soot oak)
        colorSnippet = `
          vec2 timbCell = floor(vMacroWorldPos.xz * 0.14);
          float tHash = mwHash2(timbCell + vec2(-5.3, 14.8));
          float tGrain = mwNoise2(vec2(vMacroWorldPos.x + vMacroWorldPos.z, vMacroWorldPos.y) * 0.42);
          vec3 timbTint = vec3(
            0.84 + tHash * 0.28,
            0.82 + tHash * 0.22,
            0.78 + (1.0 - tHash) * 0.22
          );
          float lowDamp = (1.0 - smoothstep(0.0, 2.0, vMacroWorldPos.y)) * 0.18;
          vec3 outCol = diffuseColor.rgb * timbTint * (0.88 + tGrain * 0.22) * (1.0 - lowDamp);
          diffuseColor.rgb = mix(diffuseColor.rgb, outCol, 0.78 * ${strength.toFixed(2)});
        `;
        roughSnippet = `
          roughnessFactor = clamp(roughnessFactor, 0.32, 0.96);
        `;
      }

      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${noiseHelpers}`)
        .replace('#include <color_fragment>', `#include <color_fragment>\n${colorSnippet}`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${roughSnippet}`);
    };
  };

  // Apply balanced world-space macro weathering across macro stone, cobbles, roads & cliffs
  attachMacroWeatheringShader(fortressStone, 'wall_stone', 1.0);
  attachMacroWeatheringShader(fortressStoneDark, 'wall_stone', 0.9);
  attachMacroWeatheringShader(courtyardCobble, 'cobble', 0.95);
  attachMacroWeatheringShader(approachRoad, 'dirt_road', 0.92);
  attachMacroWeatheringShader(exitRoad, 'dirt_road', 0.86);
  attachMacroWeatheringShader(limestoneCliff, 'wall_stone', 0.92);
  attachMacroWeatheringShader(weatheredTimber, 'timber', 0.85);

  // World-space macro highland meadow tinting on terrain (rich dark-emerald moss turf + sunlit chartreuse ridges, zero sky glare!)
  terrain.customProgramCacheKey = () => 'highland_meadow_macro_tint_v2';
  terrain.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vMacroTerrPos;
        varying vec3 vMacroTerrNorm;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 macroTerrWPos = modelMatrix * vec4(transformed, 1.0);
        vMacroTerrPos = macroTerrWPos.xyz;
        vMacroTerrNorm = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vMacroTerrPos;
        varying vec3 vMacroTerrNorm;
        float mtHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float mtNoise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(mtHash(i), mtHash(i + vec2(1.0, 0.0)), u.x),
            mix(mtHash(i + vec2(0.0, 1.0)), mtHash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float grassMask = smoothstep(0.68, 0.90, vMacroTerrNorm.y) * smoothstep(-8.0, 0.5, vMacroTerrPos.y);
        float macroSwirl = mtNoise(vMacroTerrPos.xz * 0.014) * 0.65 + mtNoise(vMacroTerrPos.xz * 0.042 + vec2(7.3, -4.1)) * 0.35;
        float ridgeGlow = smoothstep(3.0, 26.0, vMacroTerrPos.y) * smoothstep(0.42, 0.78, macroSwirl);
        float forestShade = smoothstep(-178.0, -235.0, vMacroTerrPos.x) * smoothstep(0.35, 0.75, mtNoise(vMacroTerrPos.xz * 0.055 + vec2(-3.2, 8.9)));
        // Infuse deep dark-emerald moss turf so leafy_grass leaf-litter never renders washed-out grey-brown
        vec3 deepMoss = mix(vec3(0.032, 0.145, 0.022), vec3(0.095, 0.245, 0.030), clamp(macroSwirl * 0.7 + ridgeGlow * 0.5, 0.0, 1.0));
        vec3 enriched = mix(diffuseColor.rgb * vec3(0.95, 1.32, 0.72), deepMoss, 0.34);
        enriched *= mix(1.0, 0.68, forestShade * 0.52);
        diffuseColor.rgb = mix(diffuseColor.rgb, enriched, grassMask * 0.88);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float grassRoughMask = smoothstep(0.65, 0.88, vMacroTerrNorm.y) * smoothstep(-8.0, 0.5, vMacroTerrPos.y);
        roughnessFactor = mix(roughnessFactor, max(roughnessFactor, 0.92), grassRoughMask);`,
      );
  };

  // Pass 4.5 Real Reflective Animated Canyon River Water (y = -42m)
  // Standard PBR MeshStandardMaterial (low roughness + PMREM sky reflections) enhanced with
  // dual-scrolling ripples, Fresnel sky-glint boost, deep slate-teal tint, and whitewater rapids/wheel foam.
  const riverWater = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#203e4b'),
    map: riverMaps.map,
    roughnessMap: riverMaps.roughnessMap,
    normalMap: riverMaps.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughness: 0.16,
    metalness: 0.18,
    envMapIntensity: 1.95,
  });
  riverWater.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = sharedEnvUniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        varying vec3 vRiverWPos;
        varying vec2 vRiverUv;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vRiverUv = uv;
        vec4 rWPos = modelMatrix * vec4(transformed, 1.0);
        float swell = sin(rWPos.x * 0.18 - uTime * 2.2 + rWPos.z * 0.14) * 0.14
                    + cos(rWPos.x * 0.34 - uTime * 3.1 - rWPos.z * 0.28) * 0.08;
        transformed.y += swell;
        vRiverWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        varying vec3 vRiverWPos;
        varying vec2 vRiverUv;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Dual-scrolling crossed ripple interference for crisp water motion & specular breakup
        float flow1 = sin(vRiverWPos.x * 0.55 - uTime * 3.6 + sin(vRiverWPos.z * 0.38) * 1.4);
        float flow2 = sin(vRiverWPos.x * 0.92 - uTime * 5.2 - vRiverWPos.z * 0.64);
        float ripple = (flow1 * 0.55 + flow2 * 0.45) * 0.5 + 0.5;

        // Schlick Fresnel reflection lift (reflects overcast sky slate at grazing canyon views)
        vec3 viewDirW = normalize(cameraPosition - vRiverWPos);
        float fresnel = pow(1.0 - max(0.0, viewDirW.y), 3.4);

        // Deep slate-teal core transitioning to luminous overcast sky-slate Fresnel reflections
        vec3 deepWater = vec3(0.055, 0.145, 0.185);
        vec3 skyReflect = vec3(0.42, 0.51, 0.56);
        vec3 waterCol = mix(deepWater, skyReflect, clamp(fresnel * 0.85 + ripple * 0.14, 0.0, 0.92));

        // Bank whitewater foam streaks along both rocky canyon edges + mid-stream rapids
        float bankEdge = smoothstep(0.32, 0.49, abs(vRiverUv.y - 0.5));
        float streakNoise = smoothstep(0.54, 0.88, ripple * 0.65 + sin(vRiverWPos.x * 0.24 - uTime * 2.8 + vRiverWPos.z * 1.1) * 0.35);
        float midRapids = smoothstep(0.74, 0.95, ripple) * 0.55;

        // Rich churning whitewater foam pool around the 16m waterwheel plunge zone (x≈10.5, z≈194)
        float distWheel = length(vRiverWPos.xz - vec2(10.5, 194.0));
        float wheelChurn = (1.0 - smoothstep(5.5, 17.5, distWheel)) * (0.62 + 0.38 * sin(distWheel * 1.6 - uTime * 6.4));
        // Downstream foam tail stretching eastward from the waterwheel paddles
        float tailMask = smoothstep(6.0, 14.0, vRiverWPos.x) * (1.0 - smoothstep(14.0, 56.0, vRiverWPos.x))
                       * (1.0 - smoothstep(4.0, 14.0, abs(vRiverWPos.z - 194.0)));

        float foamAmt = clamp(bankEdge * (0.55 + streakNoise * 0.65) + midRapids * 0.45 + wheelChurn * 0.95 + tailMask * streakNoise * 0.68, 0.0, 0.95);
        vec3 foamCol = vec3(0.84, 0.89, 0.91);
        diffuseColor.rgb = mix(waterCol, foamCol, foamAmt);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        // Mirror-like low roughness on water troughs, rougher frothy whitewater on foam streaks
        float bankFoamR = smoothstep(0.36, 0.49, abs(vRiverUv.y - 0.5));
        float distWR = length(vRiverWPos.xz - vec2(10.5, 194.0));
        float wheelFoamR = 1.0 - smoothstep(5.0, 14.0, distWR);
        roughnessFactor = clamp(0.09 + (bankFoamR * 0.45 + wheelFoamR * 0.55), 0.08, 0.78);`,
      );
  };

  const lanternEmissive = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ffcb7d'),
    emissive: new THREE.Color('#ffcb7d'),
    emissiveIntensity: 2.8,
    roughness: 0.22,
    metalness: 0.0,
  });

  const guardPlaster = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#9e9788'),
    roughness: 0.9,
    metalness: 0.0,
  });

  // Pass 2/3 LD-102 Modular House Materials (strong bottom 1.2m damp contact darkening)
  const housePlinthStone = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#959792'),
    map: housePlinthMaps.map,
    roughnessMap: housePlinthMaps.roughnessMap,
    normalMap: housePlinthMaps.normalMap,
    normalScale: new THREE.Vector2(1.18, 1.18),
    roughness: 1.0,
    metalness: 0.03,
  });

  const houseTimberDark = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#645445'),
    map: timberMaps.map,
    roughnessMap: timberMaps.roughnessMap,
    normalMap: timberMaps.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 1.0,
    metalness: 0.04,
  });

  const shutterWood = new THREE.MeshStandardMaterial({
    map: shutterMaps.map,
    roughnessMap: shutterMaps.roughnessMap,
    normalMap: shutterMaps.normalMap,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughness: 1.0,
    metalness: 0.06,
  });

  const windowGlassDark = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#131920'),
    roughness: 0.16,
    metalness: 0.18,
  });

  // Subtle warm interior amber window spill on select ground-floor shop/house windows
  const windowGlassWarm = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#5a3f22'),
    emissive: new THREE.Color('#ffb454'),
    emissiveIntensity: 0.72,
    roughness: 0.24,
    metalness: 0.1,
  });

  const zincGutter = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#5a6268'),
    roughness: 0.44,
    metalness: 0.68,
  });

  // Pass 3 Cambered Cobblestone Roads, Curbs, Market Square & Street Clutter Materials
  const streetCobbleRoad = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: streetRoadSurf.map,
    roughnessMap: streetRoadSurf.roughnessMap,
    normalMap: streetRoadSurf.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughness: 1.0,
    metalness: 0.04,
  });

  const marketConcentricPaver = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: marketPaverSurf.map,
    roughnessMap: marketPaverSurf.roughnessMap,
    normalMap: marketPaverSurf.normalMap,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughness: 1.0,
    metalness: 0.03,
  });

  const sidewalkCurbStone = new THREE.MeshStandardMaterial({
    map: sidewalkMaps.map,
    roughnessMap: sidewalkMaps.roughnessMap,
    normalMap: sidewalkMaps.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 1.0,
    metalness: 0.02,
  });

  const castIronDark = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#2a2e33'),
    map: ironMaps.map,
    roughnessMap: ironMaps.roughnessMap,
    normalMap: ironMaps.normalMap,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughness: 0.62,
    metalness: 0.84,
  });

  const terracottaClay = new THREE.MeshStandardMaterial({
    map: terracottaMaps.map,
    normalMap: terracottaMaps.normalMap,
    normalScale: new THREE.Vector2(0.6, 0.6),
    roughness: 0.76,
    metalness: 0.02,
  });

  const barrelOak = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#7a624a'),
    map: timberMaps.map,
    roughnessMap: timberMaps.roughnessMap,
    normalMap: timberMaps.normalMap,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughness: 1.0,
    metalness: 0.04,
  });

  const stallCanopy = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#d2c7b4'),
    roughness: 0.92,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  const charredMasonry = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#2e2b29'),
    map: stoneDarkMaps.map,
    roughnessMap: stoneDarkMaps.roughnessMap,
    normalMap: stoneDarkMaps.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughness: 0.95,
    metalness: 0.02,
  });

  const gaslampHaloMat = new THREE.MeshBasicMaterial({
    map: gaslampHaloTex,
    color: new THREE.Color('#ffbe66'),
    transparent: true,
    opacity: 0.42,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const chimneyBrick = new THREE.MeshStandardMaterial({
    map: chimneyBrickMaps.map,
    roughnessMap: chimneyBrickMaps.roughnessMap,
    normalMap: chimneyBrickMaps.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughness: 1.0,
    metalness: 0.02,
  });

  // 4 Distinct Weathered House Facade Styles (aged cream, soot-washed ochre, mossy stone-grey, worn brick-plaster)
  const wallCream = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#eee5d4'),
    map: plasterCreamMaps.map,
    roughnessMap: plasterCreamMaps.roughnessMap,
    normalMap: plasterCreamMaps.normalMap,
    normalScale: new THREE.Vector2(0.78, 0.78),
    roughness: 1.0,
    metalness: 0.0,
  });

  const wallOchre = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#dec192'),
    map: plasterOchreMaps.map,
    roughnessMap: plasterOchreMaps.roughnessMap,
    normalMap: plasterOchreMaps.normalMap,
    normalScale: new THREE.Vector2(0.8, 0.8),
    roughness: 1.0,
    metalness: 0.0,
  });

  const wallMossGrey = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#b4bdb2'),
    map: plasterMossMaps.map,
    roughnessMap: plasterMossMaps.roughnessMap,
    normalMap: plasterMossMaps.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 1.0,
    metalness: 0.0,
  });

  const wallBrick = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#cfb09c'),
    map: exposedBrickMaps.map,
    roughnessMap: exposedBrickMaps.roughnessMap,
    normalMap: exposedBrickMaps.normalMap,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughness: 1.0,
    metalness: 0.02,
  });

  const roofTerra = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#e6cfc0'),
    map: roofTerraMaps.map,
    roughnessMap: roofTerraMaps.roughnessMap,
    normalMap: roofTerraMaps.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughness: 1.0,
    metalness: 0.04,
  });

  const roofTerraWeathered = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#cbb6a6'),
    map: roofTerraWthMaps.map,
    roughnessMap: roofTerraWthMaps.roughnessMap,
    normalMap: roofTerraWthMaps.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughness: 1.0,
    metalness: 0.04,
  });

  const roofSlateDark = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#9ea6b0'),
    map: roofSlateDarkMaps.map,
    roughnessMap: roofSlateDarkMaps.roughnessMap,
    normalMap: roofSlateDarkMaps.normalMap,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughness: 1.0,
    metalness: 0.08,
  });

  const roofSlateWeathered = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#aeb5b2'),
    map: roofSlateWthMaps.map,
    roughnessMap: roofSlateWthMaps.roughnessMap,
    normalMap: roofSlateWthMaps.normalMap,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughness: 1.0,
    metalness: 0.06,
  });

  // Attach balanced world-space weathering across street cobbles, plinths, timber, 4 facades & alternating roofs
  attachMacroWeatheringShader(housePlinthStone, 'wall_stone', 1.0);
  attachMacroWeatheringShader(houseTimberDark, 'timber', 1.0);
  attachMacroWeatheringShader(streetCobbleRoad, 'cobble', 1.0);
  attachMacroWeatheringShader(marketConcentricPaver, 'cobble', 0.92);
  attachMacroWeatheringShader(sidewalkCurbStone, 'wall_stone', 0.85);
  attachMacroWeatheringShader(wallCream, 'facade', 1.0);
  attachMacroWeatheringShader(wallOchre, 'facade', 1.0);
  attachMacroWeatheringShader(wallMossGrey, 'facade', 1.0);
  attachMacroWeatheringShader(wallBrick, 'facade', 0.92);
  attachMacroWeatheringShader(roofTerra, 'roof', 1.0);
  attachMacroWeatheringShader(roofTerraWeathered, 'roof', 1.0);
  attachMacroWeatheringShader(roofSlateDark, 'roof', 1.0);
  attachMacroWeatheringShader(roofSlateWeathered, 'roof', 1.0);

  const facadeSwaps: [FacadeRoofSwap, FacadeRoofSwap, FacadeRoofSwap, FacadeRoofSwap] = [
    { id: 0, name: 'Cream_Terracotta', wall: wallCream, roof: roofTerra },
    { id: 1, name: 'Ochre_WeatheredTerracotta', wall: wallOchre, roof: roofTerraWeathered },
    { id: 2, name: 'MossGrey_DarkSlate', wall: wallMossGrey, roof: roofSlateDark },
    { id: 3, name: 'Brick_WeatheredSlate', wall: wallBrick, roof: roofSlateWeathered },
  ];

  // =========================================================================
  // PASS 4 HERO STRUCTURES, OUTER BIOME FOLIAGE & HERO INN PBR MATERIALS
  // =========================================================================

  // 1. Oxidized Verdigris Brass (15m Hero South War-Horn)
  const brassMaps = (() => {
    const sz = 256;
    const cCanvas = document.createElement('canvas');
    const rCanvas = document.createElement('canvas');
    cCanvas.width = rCanvas.width = sz;
    cCanvas.height = rCanvas.height = sz;
    const cCtx = cCanvas.getContext('2d')!;
    const rCtx = rCanvas.getContext('2d')!;
    const cImg = cCtx.createImageData(sz, sz);
    const rImg = rCtx.createImageData(sz, sz);
    const h = new Float32Array(sz * sz);
    for (let y = 0; y < sz; y++) {
      const v = y / sz;
      for (let x = 0; x < sz; x++) {
        const u = x / sz;
        const idx = y * sz + x;
        const p = idx * 4;
        const brushed = fbm2D(u * 28, v * 5.5, 3, 4412);
        const patinaNoise = fbm2D(u * 9.5, v * 12.0, 4, 8829);
        const seam = Math.abs(((v * 6) % 1) - 0.5) < 0.03 ? 1 : 0;
        const patina = Math.max(0, Math.min(1, (patinaNoise - 0.52) * 3.1 + seam * 0.4));
        const brR = 166 + (brushed - 0.5) * 34;
        const brG = 136 + (brushed - 0.5) * 28;
        const brB = 74 + (brushed - 0.5) * 18;
        const patR = 66 + (brushed - 0.5) * 18;
        const patG = 114 + (brushed - 0.5) * 22;
        const patB = 98 + (brushed - 0.5) * 18;
        cImg.data[p] = Math.max(0, Math.min(255, Math.round(brR * (1 - patina) + patR * patina)));
        cImg.data[p + 1] = Math.max(0, Math.min(255, Math.round(brG * (1 - patina) + patG * patina)));
        cImg.data[p + 2] = Math.max(0, Math.min(255, Math.round(brB * (1 - patina) + patB * patina)));
        cImg.data[p + 3] = 255;
        const rough = 0.34 + patina * 0.42 + (brushed - 0.5) * 0.1;
        const rv = Math.max(60, Math.min(245, Math.round(rough * 255)));
        rImg.data[p] = rImg.data[p + 1] = rImg.data[p + 2] = rv;
        rImg.data[p + 3] = 255;
        h[idx] = 0.5 + (brushed - 0.5) * 0.16 + seam * 0.25 - patina * 0.08;
      }
    }
    cCtx.putImageData(cImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
    return {
      map: finalizeColorTexture(cCanvas, 2, 3, maxAniso),
      roughnessMap: finalizeDataTexture(rCanvas, 2, 3, maxAniso),
      normalMap: buildNormalTextureFromHeight(h, null, sz, 2.8, 0, maxAniso),
    };
  })();

  const oxidizedBrass = new THREE.MeshStandardMaterial({
    map: brassMaps.map,
    roughnessMap: brassMaps.roughnessMap,
    normalMap: brassMaps.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 1.0,
    metalness: 0.78,
  });

  // 2. South Wall Culvert Spillway Waterfall Foam (animated scroll)
  const waterfallTex = (() => {
    const sz = 128;
    const c = document.createElement('canvas');
    c.width = c.height = sz;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(sz, sz);
    for (let y = 0; y < sz; y++) {
      const v = y / sz;
      for (let x = 0; x < sz; x++) {
        const u = x / sz;
        const p = (y * sz + x) * 4;
        const streak = fbm2D(u * 14, v * 3.5, 3, 6190);
        const foam = Math.max(0, Math.min(1, (streak - 0.32) * 2.1));
        const edgeFade = Math.sin(u * Math.PI);
        img.data[p] = Math.round(145 + foam * 100);
        img.data[p + 1] = Math.round(175 + foam * 75);
        img.data[p + 2] = Math.round(192 + foam * 60);
        img.data[p + 3] = Math.round(Math.min(235, (110 + foam * 135) * edgeFade));
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = finalizeColorTexture(c, 1, 2, maxAniso);
    return tex;
  })();

  const waterfallFoam = new THREE.MeshStandardMaterial({
    map: waterfallTex,
    transparent: true,
    opacity: 0.86,
    roughness: 0.28,
    metalness: 0.05,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  // Helper: Inject world-space rolling wind-gust vertex sway + 55m-75m grass shrink + sunlit tip backlight
  // (Supports InstancedMesh + keeps standard PBR properties 100% clean for Blender .glb export!)
  const attachWindVertexShader = (
    mat: THREE.MeshStandardMaterial,
    options: {
      mode: 'grass' | 'tall_grass' | 'wildflower' | 'kashful' | 'tree';
      amp: number;
      freq: number;
      gustBoost: number;
    },
  ) => {
    const isGrass = options.mode === 'grass' || options.mode === 'tall_grass';
    const isWildflower = options.mode === 'wildflower';
    const hasDistFade = isGrass || isWildflower;
    mat.customProgramCacheKey = () =>
      `wind_v3_${options.mode}_${options.amp.toFixed(2)}_${options.freq.toFixed(3)}`;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = sharedEnvUniforms.uTime;
      shader.uniforms.uWindStrength = sharedEnvUniforms.uWindStrength;
      shader.uniforms.uWindDir = sharedEnvUniforms.uWindDir;
      shader.uniforms.uSunDir = sharedEnvUniforms.uSunDir;
      shader.uniforms.uSunIntensity = sharedEnvUniforms.uSunIntensity;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uTime;
          uniform float uWindStrength;
          uniform vec2 uWindDir;
          varying float vWindGust;
          varying float vTipFactor;
          varying float vFlowerPart;
          varying vec3 vWindWorldPos;`,
        )
        .replace(
          '#include <project_vertex>',
          `vec3 windScaledPos = transformed;
          vec4 windRootLocal = vec4(0.0, 0.0, 0.0, 1.0);
          #ifdef USE_INSTANCING
            windRootLocal = instanceMatrix * windRootLocal;
          #endif
          vec3 windRootWorld = (modelMatrix * windRootLocal).xyz;

          ${
            hasDistFade
              ? `// Smoothly shrink grass & wildflower height to 0.0 between 55m and 75m (hard cutoff past 75m, zero popping!)
          float grassCamDist = length(windRootWorld.xz - cameraPosition.xz);
          float grassDistFade = 1.0 - smoothstep(55.0, 75.0, grassCamDist);
          windScaledPos *= grassDistFade;`
              : ''
          }

          vec4 windLocal = vec4(windScaledPos, 1.0);
          #ifdef USE_INSTANCING
            windLocal = instanceMatrix * windLocal;
          #endif
          vec4 windWorldPos = modelMatrix * windLocal;

          float wStr = max(0.10, uWindStrength);
          float phaseBase = dot(windWorldPos.xz, uWindDir) * ${options.freq.toFixed(4)} - uTime * (1.65 + wStr * 2.45);
          float gustWave = sin(phaseBase) * 0.62 + sin(phaseBase * 0.48 + windWorldPos.z * 0.048 - uTime * 0.95) * 0.38;
          float gust01 = clamp(gustWave * 0.5 + 0.5, 0.0, 1.0);
          float flutter = sin(uTime * (3.9 + wStr * 3.1) + windWorldPos.x * 1.45 + windWorldPos.z * 1.15) * 0.14;

          float tipFactor = ${
            hasDistFade
              ? 'clamp(uv.y, 0.0, 1.0)'
              : options.mode === 'kashful'
                ? 'clamp(position.y / 2.5, 0.0, 1.0)'
                : 'smoothstep(1.8, 10.5, position.y)'
          };
          float bendWeight = pow(tipFactor, ${options.mode === 'tall_grass' ? '1.52' : '1.68'});

          float push = (0.26 + gust01 * ${options.gustBoost.toFixed(2)} + flutter) * wStr * ${options.amp.toFixed(3)} * bendWeight ${hasDistFade ? '* grassDistFade' : ''};
          windWorldPos.xz += uWindDir * push;
          windWorldPos.y -= abs(push) * ${options.mode === 'tree' ? '0.06' : options.mode === 'tall_grass' ? '0.28' : '0.22'};
          vWindGust = gust01 * bendWeight * wStr;
          vTipFactor = tipFactor;
          vFlowerPart = uv.x;
          vWindWorldPos = windWorldPos.xyz;

          vec4 mvPosition = viewMatrix * windWorldPos;
          gl_Position = projectionMatrix * mvPosition;`,
        );

      if (isGrass || isWildflower || options.mode === 'kashful') {
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
            uniform vec3 uSunDir;
            uniform float uSunIntensity;
            varying float vWindGust;
            varying float vTipFactor;
            varying float vFlowerPart;
            varying vec3 vWindWorldPos;`,
          )
          .replace(
            '#include <color_fragment>',
            isWildflower
              ? `#include <color_fragment>
            // Keep stems rich emerald-green while petal cups display sweeping per-instance drift color!
            float petalMask = smoothstep(0.35, 0.72, vFlowerPart);
            float centerWarmth = smoothstep(0.75, 0.90, vFlowerPart) * (1.0 - smoothstep(0.92, 0.99, vFlowerPart));
            vec3 stemCol = vec3(0.025, 0.135, 0.018);
            vec3 petalCol = mix(diffuseColor.rgb * 1.12, vec3(0.95, 0.72, 0.08), centerWarmth * 0.58);
            vec3 wfViewDir = normalize(vWindWorldPos - cameraPosition);
            float wfBacklit = pow(max(0.0, dot(wfViewDir, normalize(uSunDir))), 2.4) * uSunIntensity;
            petalCol *= (1.06 + wfBacklit * 0.40 + vWindGust * 0.14);
            diffuseColor.rgb = mix(stemCol, petalCol, petalMask);`
              : `#include <color_fragment>
            // Ghost-of-Tsushima rolling wind-wave sheen + cheap sunlit tip backlight glow (calibrated in LINEAR RGB!)
            vec3 grassViewDir = normalize(vWindWorldPos - cameraPosition);
            float sunBacklight = pow(max(0.0, dot(grassViewDir, normalize(uSunDir))), 3.0);
            float tipGlow = pow(clamp(vTipFactor, 0.0, 1.0), 1.65) * (0.18 + 0.82 * sunBacklight) * uSunIntensity;
            vec3 sheenTint = ${
              isGrass
                ? 'vec3(0.24, 0.44, 0.055)'
                : 'vec3(0.88, 0.90, 0.84)'
            };
            diffuseColor.rgb = mix(diffuseColor.rgb, sheenTint, clamp(vWindGust * 0.24 + tipGlow * ${isGrass ? '0.32' : '0.20'}, 0.0, 0.42));`,
          );
      }
    };
  };

  // 3. Highland Tree Bark (vertex-colored so Pine, Oak & pale speckled Birch merge cleanly per 64m tile!)
  const pineBark = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#cfc8be'),
    vertexColors: true,
    map: timberMaps.map,
    roughnessMap: timberMaps.roughnessMap,
    normalMap: timberMaps.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughness: 1.0,
    metalness: 0.0,
  });

  const birchBarkTex = (() => {
    const sz = 128;
    const c = document.createElement('canvas');
    c.width = c.height = sz;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#c4c2b8';
    ctx.fillRect(0, 0, sz, sz);
    const bRng = createPRNG(7721);
    for (let i = 0; i < 140; i++) {
      const y = bRng() * sz;
      const x = bRng() * sz;
      const w = 8 + bRng() * 26;
      const h = 1.2 + bRng() * 2.8;
      ctx.fillStyle = bRng() > 0.3 ? 'rgba(48, 44, 40, 0.65)' : 'rgba(92, 86, 76, 0.45)';
      ctx.fillRect(x, y, w, h);
    }
    return finalizeColorTexture(c, 1, 3, maxAniso);
  })();

  const birchBark = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#d4d2c8'),
    map: birchBarkTex,
    roughness: 0.86,
    metalness: 0.0,
  });

  // 3b. Pass 4.7 Crisp 1024x512 Multi-Leaf Botanical Sprig Atlas (STRICTLY ZERO giant round green discs!)
  // Left half (u: 0.0..0.5) = serrated multi-leaf oak/maple/beech twig sprig with airy sky gaps & veins
  // Right half (u: 0.5..1.0) = fine radiating highland pine needle shoot bursts
  const treeFoliageAtlasTex = (() => {
    const w = 1024;
    const h = 512;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);

    // Helper: draw one finely serrated / lobed botanical oak-maple leaf with central midrib
    const drawSerratedLeaf = (
      cx: number,
      cy: number,
      len: number,
      wid: number,
      angle: number,
      fillHex: string,
      veinHex: string,
    ) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.fillStyle = fillHex;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      // 3 crisp serrated/lobed teeth on left side
      ctx.quadraticCurveTo(len * 0.16, -wid * 0.65, len * 0.30, -wid * 0.42);
      ctx.quadraticCurveTo(len * 0.46, -wid * 0.92, len * 0.62, -wid * 0.52);
      ctx.quadraticCurveTo(len * 0.78, -wid * 0.70, len, 0);
      // Mirror 3 crisp serrated teeth on right side
      ctx.quadraticCurveTo(len * 0.78, wid * 0.70, len * 0.62, wid * 0.52);
      ctx.quadraticCurveTo(len * 0.46, wid * 0.92, len * 0.30, wid * 0.42);
      ctx.quadraticCurveTo(len * 0.16, wid * 0.65, 0, 0);
      ctx.closePath();
      ctx.fill();

      // Delicate sunlit midrib vein for botanical crispness
      ctx.strokeStyle = veinHex;
      ctx.lineWidth = Math.max(1.2, wid * 0.08);
      ctx.beginPath();
      ctx.moveTo(len * 0.08, 0);
      ctx.lineTo(len * 0.88, 0);
      ctx.stroke();
      ctx.restore();
    };

    // LEFT HALF (0..512): Multi-Leaf Serrated Broadleaf Botanical Twig Sprig
    const bRng = createPRNG(47821);
    const broadShades = ['#133c13', '#1c5319', '#276b20', '#358425', '#499c2c', '#62b334'];
    const veinCol = 'rgba(156, 204, 88, 0.34)';

    // Draw dark woody branching sprig stem + 5 fine lateral twiglets
    ctx.strokeStyle = '#3d2f22';
    ctx.lineCap = 'round';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(256, 488);
    ctx.quadraticCurveTo(248, 330, 260, 120);
    ctx.stroke();

    const twigAnchors: Array<{ bx: number; by: number; ex: number; ey: number }> = [
      { bx: 254, by: 412, ex: 118, ey: 336 },
      { bx: 255, by: 392, ex: 398, ey: 324 },
      { bx: 253, by: 306, ex: 84, ey: 212 },
      { bx: 256, by: 288, ex: 426, ey: 196 },
      { bx: 257, by: 204, ex: 138, ey: 108 },
      { bx: 258, by: 192, ex: 378, ey: 96 },
      { bx: 259, by: 146, ex: 254, ey: 44 },
    ];
    for (const tw of twigAnchors) {
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      ctx.moveTo(tw.bx, tw.by);
      ctx.quadraticCurveTo(
        (tw.bx + tw.ex) * 0.5 + (bRng() - 0.5) * 18,
        (tw.by + tw.ey) * 0.5 - 10,
        tw.ex,
        tw.ey,
      );
      ctx.stroke();

      // Cluster 7-9 crisp serrated leaves along each twiglet + terminal fan
      const leafSteps = 7;
      for (let k = 0; k < leafSteps; k++) {
        const t = 0.25 + (k / (leafSteps - 1)) * 0.75;
        const lx = tw.bx + (tw.ex - tw.bx) * t + (bRng() - 0.5) * 14;
        const ly = tw.by + (tw.ey - tw.by) * t + (bRng() - 0.5) * 14;
        const baseAng = Math.atan2(tw.ey - tw.by, tw.ex - tw.bx);
        const side = k % 2 === 0 ? -1 : 1;
        const leafAng =
          k === leafSteps - 1
            ? baseAng + (bRng() - 0.5) * 0.35
            : baseAng + side * (0.48 + bRng() * 0.65);
        const lLen = 46 + bRng() * 34;
        const lWid = 24 + bRng() * 17;
        const sunBias = Math.max(0, Math.min(1, 1.0 - ly / 490));
        const colIdx = Math.min(
          broadShades.length - 1,
          Math.floor(sunBias * 3.8 + bRng() * 2.1),
        );
        drawSerratedLeaf(lx, ly, lLen, lWid, leafAng, broadShades[colIdx], veinCol);
      }
    }

    // Add 14 smaller accent inner leaves hugging stem forks for dense layered fullness without blobs
    for (let i = 0; i < 14; i++) {
      const lx = 152 + bRng() * 208;
      const ly = 110 + bRng() * 280;
      const ang = -Math.PI + bRng() * Math.PI * 2;
      drawSerratedLeaf(
        lx,
        ly,
        36 + bRng() * 24,
        19 + bRng() * 13,
        ang,
        broadShades[Math.floor(bRng() * 4)],
        veinCol,
      );
    }

    // RIGHT HALF (512..1024): Fine Radiating Highland Pine Needle Branchlet Sprig
    const pRng = createPRNG(47913);
    const pineShades = ['#103318', '#18461f', '#225b27', '#2f722e', '#448a38'];

    // Woody pine branchlets
    ctx.strokeStyle = '#473323';
    ctx.lineWidth = 6.5;
    ctx.beginPath();
    ctx.moveTo(768, 482);
    ctx.quadraticCurveTo(762, 310, 770, 96);
    ctx.stroke();

    const pineShoots: Array<{ bx: number; by: number; ex: number; ey: number }> = [
      { bx: 766, by: 416, ex: 626, ey: 334 },
      { bx: 767, by: 404, ex: 906, ey: 326 },
      { bx: 765, by: 318, ex: 584, ey: 222 },
      { bx: 768, by: 304, ex: 952, ey: 212 },
      { bx: 768, by: 212, ex: 632, ey: 118 },
      { bx: 769, by: 202, ex: 908, ey: 112 },
      { bx: 769, by: 144, ex: 768, ey: 42 },
    ];
    for (const sh of pineShoots) {
      ctx.strokeStyle = '#4c3726';
      ctx.lineWidth = 3.8;
      ctx.beginPath();
      ctx.moveTo(sh.bx, sh.by);
      ctx.lineTo(sh.ex, sh.ey);
      ctx.stroke();

      // Radiate fine tapered pine needle tufts along every shoot (crisp needle starbursts, ZERO round blobs!)
      const clusters = 8;
      const shootAng = Math.atan2(sh.ey - sh.by, sh.ex - sh.bx);
      for (let k = 0; k < clusters; k++) {
        const t = 0.18 + (k / (clusters - 1)) * 0.82;
        const cx = sh.bx + (sh.ex - sh.bx) * t;
        const cy = sh.by + (sh.ey - sh.by) * t;
        const needles = 14;
        for (let n = 0; n < needles; n++) {
          const nAng = shootAng + (pRng() - 0.5) * 2.45;
          const nLen = 28 + pRng() * 34;
          const sunLift = Math.max(0, Math.min(1, 1.0 - cy / 490));
          const idx = Math.min(
            pineShades.length - 1,
            Math.floor(sunLift * 3.0 + pRng() * 2.2),
          );
          ctx.strokeStyle = pineShades[idx];
          ctx.lineWidth = 2.6 + pRng() * 2.2;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(cx + Math.cos(nAng) * nLen, cy + Math.sin(nAng) * nLen);
          ctx.stroke();
        }
      }
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(4, maxAniso);
    tex.needsUpdate = true;
    return tex;
  })();

  // Pass 4.7 Instanced Space Colonization Foliage Material:
  // - alphaTest: 0.48 + fwidth alpha sharpening + subtle distance mip boost
  // - Outward spherical normal shading + warm sunlit translucency: max(dot(-N, L), 0.0)
  // - Full #ifdef USE_INSTANCING tip-weighted wind sway!
  const treeFoliage = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#7ec24a'),
    map: treeFoliageAtlasTex,
    vertexColors: true,
    alphaTest: 0.48,
    transparent: false,
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.06,
    side: THREE.DoubleSide,
  });
  treeFoliage.customProgramCacheKey = () => 'sc_botanical_foliage_v5';
  treeFoliage.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = sharedEnvUniforms.uTime;
    shader.uniforms.uWindStrength = sharedEnvUniforms.uWindStrength;
    shader.uniforms.uWindDir = sharedEnvUniforms.uWindDir;
    shader.uniforms.uSunDir = sharedEnvUniforms.uSunDir;
    shader.uniforms.uSunIntensity = sharedEnvUniforms.uSunIntensity;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uWindStrength;
        uniform vec2 uWindDir;
        varying vec3 vLeafWorldPos;
        varying vec3 vLeafWorldNorm;`,
      )
      .replace(
        '#include <project_vertex>',
        `vec4 leafLocalPos = vec4(transformed, 1.0);
        vec3 leafLocalNorm = objectNormal;
        #ifdef USE_INSTANCING
          leafLocalPos = instanceMatrix * leafLocalPos;
          leafLocalNorm = mat3(instanceMatrix) * leafLocalNorm;
        #endif
        vec4 leafWorldPos = modelMatrix * leafLocalPos;
        vLeafWorldNorm = normalize(mat3(modelMatrix) * leafLocalNorm);

        float leafWindStr = max(0.08, uWindStrength);
        float leafPhase = dot(leafWorldPos.xz, uWindDir) * 0.044 - uTime * (1.40 + leafWindStr * 1.95);
        float leafWave = sin(leafPhase) * 0.65 + sin(leafPhase * 1.85 + leafWorldPos.y * 0.35) * 0.35;
        float leafWeight = smoothstep(3.0, 12.5, transformed.y);
        float leafPush = leafWave * 0.30 * leafWindStr * leafWeight;
        leafWorldPos.xz += uWindDir * leafPush;
        leafWorldPos.y += cos(leafPhase * 1.45 + leafWorldPos.x * 0.25) * 0.055 * leafWindStr * leafWeight;
        vLeafWorldPos = leafWorldPos.xyz;
        vec4 mvPosition = viewMatrix * leafWorldPos;
        gl_Position = projectionMatrix * mvPosition;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        uniform float uSunIntensity;
        varying vec3 vLeafWorldPos;
        varying vec3 vLeafWorldNorm;`,
      )
      .replace(
        '#include <alphatest_fragment>',
        `#ifdef USE_ALPHATEST
          // fwidth alpha sharpening + mild distance mip boost so crisp multi-leaf sprigs never thin bald
          float leafDist = length(cameraPosition - vLeafWorldPos);
          float mipBoost = 1.0 + smoothstep(26.0, 160.0, leafDist) * 0.44;
          float boostedAlpha = diffuseColor.a * mipBoost;
          float sharpenedAlpha = (boostedAlpha - alphaTest) / max(fwidth(diffuseColor.a), 0.001) + 0.5;
          if (sharpenedAlpha < 0.5) discard;
        #endif`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        // CRITICAL: Keep baked outward spherical normals unflipped on DoubleSide cards
        // so back-facing canopy cards NEVER flip into the bright sky/sun and wash out pale grey-sage!
        normal = normalize( vNormal );`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Cohesive sunlit emerald-olive canopy dome with warm backlit leaf translucency
        vec3 leafSunDir = normalize(uSunDir);
        vec3 leafViewDir = normalize(vLeafWorldPos - cameraPosition);
        float leafTrans = max(0.0, dot(-normalize(vLeafWorldNorm), leafSunDir));
        float leafBackScatter = pow(max(0.0, dot(leafViewDir, leafSunDir)), 3.2);
        float leafGlow = clamp((leafTrans * 0.20 + leafBackScatter * 0.38) * uSunIntensity, 0.0, 0.32);
        diffuseColor.rgb += vec3(0.12, 0.19, 0.01) * leafGlow;`,
      );
  };

  // Custom 90m Shadow-Distance Cutoff Depth Materials for 8-call Instanced Forest:
  // Distant trees (> 90m from camera) collapse shadow vertices off-clip (ZERO shadow rasterization cost!)
  const attachTree90mShadowCutoff = (depthMat: THREE.MeshDepthMaterial, cacheKey: string) => {
    depthMat.customProgramCacheKey = () => cacheKey;
    depthMat.onBeforeCompile = (shader) => {
      shader.uniforms.uCamPos = sharedEnvUniforms.uCamPos;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform vec3 uCamPos;`,
        )
        .replace(
          '#include <project_vertex>',
          `vec4 shadowRootLocal = vec4(0.0, 0.0, 0.0, 1.0);
          #ifdef USE_INSTANCING
            shadowRootLocal = instanceMatrix * shadowRootLocal;
          #endif
          vec3 shadowRootWorld = (modelMatrix * shadowRootLocal).xyz;
          vec4 mvPosition = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            mvPosition = instanceMatrix * mvPosition;
          #endif
          mvPosition = modelViewMatrix * mvPosition;
          if (length(shadowRootWorld.xz - uCamPos.xz) > 90.0) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          } else {
            gl_Position = projectionMatrix * mvPosition;
          }`,
        );
    };
  };

  const treeBarkDepthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
  });
  attachTree90mShadowCutoff(treeBarkDepthMat, 'sc_tree_bark_depth_90m_v1');

  const treeFoliageDepthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map: treeFoliageAtlasTex,
    alphaTest: 0.48,
    side: THREE.DoubleSide,
  });
  attachTree90mShadowCutoff(treeFoliageDepthMat, 'sc_tree_foliage_depth_90m_v1');

  // Preserve legacy aliases cleanly mapped to unified lush treeFoliage
  const pineNeedles = treeFoliage;
  const birchOakLeaves = treeFoliage;

  const highlandShrub = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#4a8230'),
    map: treeFoliageAtlasTex,
    alphaTest: 0.45,
    transparent: false,
    roughness: 0.86,
    metalness: 0.0,
    envMapIntensity: 0.28,
    side: THREE.DoubleSide,
  });

  // 4. Layer A — Solid 3-Triangle Flowing Roadside Meadow Grass (ZERO alphaTest overdraw!)
  const flowingGrass = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ffffff'),
    vertexColors: true,
    roughness: 0.90,
    metalness: 0.0,
    envMapIntensity: 0.10,
    side: THREE.DoubleSide,
  });
  attachWindVertexShader(flowingGrass, { mode: 'grass', amp: 0.48, freq: 0.068, gustBoost: 1.32 });

  // 4a. Layer B — Solid 3-Triangle Tall Wild Grass Swells (1.0m–1.6m billowing patches)
  const tallWildGrass = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ffffff'),
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.10,
    side: THREE.DoubleSide,
  });
  attachWindVertexShader(tallWildGrass, { mode: 'tall_grass', amp: 0.82, freq: 0.056, gustBoost: 1.55 });

  // 4b. Pass 4.7 Instanced 3D Wildflower Blossom Fields (synchronized rolling wind + 55m–75m taper, ZERO alphaTest!)
  const wildflowerBlossom = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ffffff'),
    roughness: 0.78,
    metalness: 0.0,
    envMapIntensity: 0.14,
    side: THREE.DoubleSide,
  });
  attachWindVertexShader(wildflowerBlossom, { mode: 'wildflower', amp: 0.56, freq: 0.068, gustBoost: 1.38 });

  // 4c. Pass 4.7 Volumetric Canopy God-Ray Light-Shaft Shader (Fresnel edge-faded additive golden sunbeams, ZERO hard edges!)
  const canopyGodRay = new THREE.ShaderMaterial({
    uniforms: {
      uTime: sharedEnvUniforms.uTime,
      uSunIntensity: sharedEnvUniforms.uSunIntensity,
      uGodRayOpacity: sharedEnvUniforms.uGodRayOpacity,
      uRayColor: { value: new THREE.Color('#ffebb2') },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vRayWorldPos;
      varying vec3 vRayWorldNormal;
      void main() {
        vUv = uv;
        vec4 rayWPos = modelMatrix * vec4(position, 1.0);
        vRayWorldPos = rayWPos.xyz;
        vRayWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * rayWPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSunIntensity;
      uniform float uGodRayOpacity;
      uniform vec3 uRayColor;
      varying vec2 vUv;
      varying vec3 vRayWorldPos;
      varying vec3 vRayWorldNormal;

      void main() {
        // Soft Gaussian lateral beam profile (zero hard quad side edges)
        float lat = abs(vUv.x - 0.5) * 2.0;
        float lateralFade = pow(clamp(1.0 - lat, 0.0, 1.0), 1.45);

        // Smooth top canopy entry & soft ground fade-out
        float topFade = smoothstep(1.0, 0.76, vUv.y);
        float bottomFade = smoothstep(0.0, 0.24, vUv.y);

        // Soft Fresnel grazing-angle fade with warm atmospheric core floor
        vec3 viewDir = normalize(cameraPosition - vRayWorldPos);
        float fresnelFace = mix(0.28, 1.0, pow(abs(dot(normalize(vRayWorldNormal), viewDir)), 0.75));

        // Distance fade so beams dissolve softly before touching the camera lens or distant horizon
        float camDist = length(cameraPosition - vRayWorldPos);
        float nearFade = smoothstep(3.0, 12.0, camDist);
        float farFade = 1.0 - smoothstep(160.0, 310.0, camDist);

        // Subtle atmospheric dust-ray shimmer slicing through swaying canopy leaves
        float shimmer = 0.86 + 0.14 * sin(vUv.x * 9.0 + uTime * 0.65 + vRayWorldPos.x * 0.07);
        float alpha = lateralFade * topFade * bottomFade * fresnelFace * nearFade * farFade * shimmer;
        alpha *= 0.44 * clamp(uSunIntensity, 0.25, 1.25) * uGodRayOpacity;

        if (alpha < 0.002) discard;
        // HDR linear boost so sunlit volumetric shafts stay poetically visible under AgX tone mapping
        gl_FragColor = vec4(uRayColor * (1.45 * alpha), alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  // Retain grassTuft alias cleanly mapped to flowingGrass
  const grassTuft = flowingGrass;

  // 4b. Riverside Kashful (Wild White-Plumed Reeds) Stalks & Feathery Silver-White Plumes
  const kashfulStalk = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#8e9c74'),
    vertexColors: true,
    roughness: 0.82,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  attachWindVertexShader(kashfulStalk, { mode: 'kashful', amp: 0.82, freq: 0.068, gustBoost: 1.45 });

  const kashfulPlumeTex = (() => {
    const sz = 128;
    const c = document.createElement('canvas');
    c.width = c.height = sz;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, sz, sz);
    const rng = createPRNG(9912);

    // Central feathery rachis stem
    ctx.strokeStyle = 'rgba(215, 220, 206, 0.92)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(64, 124);
    ctx.quadraticCurveTo(66, 68, 64, 8);
    ctx.stroke();

    // Silky silver-white Kashful plume filaments fanning upward & outward
    for (let i = 0; i < 160; i++) {
      const t = i / 160;
      const y = 118 - t * 106;
      const envelope = Math.sin(t * Math.PI) * (1.0 - t * 0.25);
      const side = rng() < 0.5 ? -1 : 1;
      const len = (8 + rng() * 36) * envelope;
      const lift = 10 + rng() * 18;
      const lum = Math.round(218 + rng() * 34);
      ctx.strokeStyle = `rgba(${lum}, ${lum + 2}, ${Math.min(255, lum - 3)}, ${0.42 + envelope * 0.55})`;
      ctx.lineWidth = 1.4 + rng() * 1.4;
      ctx.beginPath();
      ctx.moveTo(64, y);
      ctx.quadraticCurveTo(64 + side * len * 0.5, y - lift * 0.65, 64 + side * len, y - lift);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(4, maxAniso);
    tex.needsUpdate = true;
    return tex;
  })();

  const kashfulPlume = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#eef1ec'),
    map: kashfulPlumeTex,
    alphaTest: 0.26,
    roughness: 0.68,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  attachWindVertexShader(kashfulPlume, { mode: 'kashful', amp: 0.94, freq: 0.068, gustBoost: 1.5 });

  // 4c. Drifting Falling Leaves & Wind Petals Material (muted ochre/amber/olive per-instance tinting)
  const fallingLeafTex = (() => {
    const sz = 64;
    const c = document.createElement('canvas');
    c.width = c.height = sz;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, sz, sz);
    ctx.fillStyle = '#e8e4d8';
    ctx.beginPath();
    ctx.moveTo(6, 32);
    ctx.quadraticCurveTo(28, 8, 58, 32);
    ctx.quadraticCurveTo(28, 56, 6, 32);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(90, 62, 30, 0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(8, 32);
    ctx.lineTo(54, 32);
    ctx.stroke();
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  })();

  const fallingLeaf = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ffffff'),
    map: fallingLeafTex,
    alphaTest: 0.35,
    roughness: 0.68,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  // 5. Walkable Hero Inn Interior Materials
  const innPlasterInterior = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ddd2bc'),
    map: plasterCreamMaps.map,
    roughnessMap: plasterCreamMaps.roughnessMap,
    normalMap: plasterCreamMaps.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 1.0,
    metalness: 0.0,
  });

  const innFloorWood = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#7a5b40'),
    map: timberMaps.map,
    roughnessMap: timberMaps.roughnessMap,
    normalMap: timberMaps.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughness: 0.82,
    metalness: 0.03,
  });

  const innKeyBrass = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#cfa34c'),
    roughness: 0.28,
    metalness: 0.86,
  });

  const allMaterials = [
    terrain,
    fortressStone,
    fortressStoneDark,
    courtyardCobble,
    courtyardRoadMark,
    approachRoad,
    exitRoad,
    rustedIron,
    weatheredTimber,
    limestoneCliff,
    riverWater,
    lanternEmissive,
    guardPlaster,
    housePlinthStone,
    houseTimberDark,
    shutterWood,
    windowGlassDark,
    windowGlassWarm,
    zincGutter,
    chimneyBrick,
    wallCream,
    wallOchre,
    wallMossGrey,
    wallBrick,
    roofTerra,
    roofTerraWeathered,
    roofSlateDark,
    roofSlateWeathered,
    streetCobbleRoad,
    marketConcentricPaver,
    sidewalkCurbStone,
    castIronDark,
    terracottaClay,
    barrelOak,
    stallCanopy,
    charredMasonry,
    gaslampHaloMat,
    oxidizedBrass,
    waterfallFoam,
    pineBark,
    birchBark,
    treeFoliage,
    treeBarkDepthMat,
    treeFoliageDepthMat,
    highlandShrub,
    flowingGrass,
    tallWildGrass,
    wildflowerBlossom,
    canopyGodRay,
    kashfulStalk,
    kashfulPlume,
    fallingLeaf,
    innPlasterInterior,
    innFloorWood,
    innKeyBrass,
  ];

  const allTextures = [
    stoneMaps.map,
    stoneMaps.roughnessMap,
    stoneMaps.normalMap,
    stoneDarkMaps.map,
    stoneDarkMaps.roughnessMap,
    stoneDarkMaps.normalMap,
    housePlinthMaps.map,
    housePlinthMaps.roughnessMap,
    housePlinthMaps.normalMap,
    ironMaps.map,
    ironMaps.roughnessMap,
    ironMaps.normalMap,
    timberMaps.map,
    timberMaps.roughnessMap,
    timberMaps.normalMap,
    terrainMaps.map,
    terrainMaps.roughnessMap,
    terrainMaps.normalMap,
    riverMaps.map,
    riverMaps.roughnessMap,
    riverMaps.normalMap,
    cobbleSurf.map,
    cobbleSurf.roughnessMap,
    cobbleSurf.normalMap,
    streetRoadSurf.map,
    streetRoadSurf.roughnessMap,
    streetRoadSurf.normalMap,
    marketPaverSurf.map,
    marketPaverSurf.roughnessMap,
    marketPaverSurf.normalMap,
    approachSurf.map,
    approachSurf.roughnessMap,
    approachSurf.normalMap,
    exitSurf.map,
    exitSurf.roughnessMap,
    exitSurf.normalMap,
    plasterCreamMaps.map,
    plasterCreamMaps.roughnessMap,
    plasterCreamMaps.normalMap,
    plasterOchreMaps.map,
    plasterOchreMaps.roughnessMap,
    plasterOchreMaps.normalMap,
    plasterMossMaps.map,
    plasterMossMaps.roughnessMap,
    plasterMossMaps.normalMap,
    exposedBrickMaps.map,
    exposedBrickMaps.roughnessMap,
    exposedBrickMaps.normalMap,
    chimneyBrickMaps.map,
    chimneyBrickMaps.roughnessMap,
    chimneyBrickMaps.normalMap,
    roofTerraMaps.map,
    roofTerraMaps.roughnessMap,
    roofTerraMaps.normalMap,
    roofTerraWthMaps.map,
    roofTerraWthMaps.roughnessMap,
    roofTerraWthMaps.normalMap,
    roofSlateDarkMaps.map,
    roofSlateDarkMaps.roughnessMap,
    roofSlateDarkMaps.normalMap,
    roofSlateWthMaps.map,
    roofSlateWthMaps.roughnessMap,
    roofSlateWthMaps.normalMap,
    shutterMaps.map,
    shutterMaps.roughnessMap,
    shutterMaps.normalMap,
    sidewalkMaps.map,
    sidewalkMaps.roughnessMap,
    sidewalkMaps.normalMap,
    terracottaMaps.map,
    terracottaMaps.normalMap,
    gaslampHaloTex,
    organicRockMaps.map,
    organicRockMaps.roughnessMap,
    organicRockMaps.normalMap,
    brassMaps.map,
    brassMaps.roughnessMap,
    brassMaps.normalMap,
    waterfallTex,
    birchBarkTex,
    treeFoliageAtlasTex,
    kashfulPlumeTex,
    fallingLeafTex,
  ];

  const getPbrSlotMaterials = (
    slotId: LocalPbrSlotId,
  ): THREE.MeshStandardMaterial[] => {
    switch (slotId) {
      case 'cobblestone':
        return [streetCobbleRoad, courtyardCobble, marketConcentricPaver];
      case 'fortressStone':
        return [fortressStone, fortressStoneDark, housePlinthStone];
      case 'plaster':
        return [wallCream, wallOchre, wallMossGrey, wallBrick, innPlasterInterior];
      case 'roofTiles':
        return [roofTerra, roofTerraWeathered, roofSlateDark, roofSlateWeathered];
      case 'wood':
        return [weatheredTimber, houseTimberDark, barrelOak, shutterWood, innFloorWood];
      case 'ground':
        return [terrain, approachRoad, exitRoad];
      case 'treeBark':
        return [pineBark, birchBark];
      case 'canyonCliff':
        return [limestoneCliff];
    }
  };

  const getPolyHavenTargetMaterials = (
    assetId: string,
  ): THREE.MeshStandardMaterial[] => {
    switch (assetId) {
      case 'cobblestone_05':
        return [streetCobbleRoad, courtyardCobble, marketConcentricPaver];
      case 'castle_wall_slates':
        return [fortressStone, fortressStoneDark, housePlinthStone];
      case 'damaged_plaster':
        return [wallCream, wallOchre, wallMossGrey, wallBrick, innPlasterInterior];
      case 'clay_roof_tiles':
        return [roofTerra, roofTerraWeathered];
      case 'roof_slates_03':
        return [roofSlateDark, roofSlateWeathered];
      case 'pine_bark':
        return [pineBark, birchBark];
      case 'wood_planks':
        return [weatheredTimber, houseTimberDark, barrelOak, shutterWood, innFloorWood];
      case 'leafy_grass':
        return [terrain];
      case 'brown_mud_leaves_01':
        return [approachRoad, exitRoad];
      case 'mossy_rock':
        return [limestoneCliff];
      default:
        return [];
    }
  };

  return {
    terrain,
    fortressStone,
    fortressStoneDark,
    courtyardCobble,
    courtyardRoadMark,
    approachRoad,
    exitRoad,
    rustedIron,
    weatheredTimber,
    limestoneCliff,
    riverWater,
    lanternEmissive,
    guardPlaster,
    housePlinthStone,
    houseTimberDark,
    shutterWood,
    windowGlassDark,
    windowGlassWarm,
    zincGutter,
    chimneyBrick,
    facadeSwaps,
    streetCobbleRoad,
    marketConcentricPaver,
    sidewalkCurbStone,
    castIronDark,
    terracottaClay,
    barrelOak,
    stallCanopy,
    charredMasonry,
    gaslampHaloMat,
    oxidizedBrass,
    waterfallFoam,
    pineBark,
    birchBark,
    pineNeedles,
    birchOakLeaves,
    treeFoliage,
    treeBarkDepthMat,
    treeFoliageDepthMat,
    highlandShrub,
    grassTuft,
    flowingGrass,
    tallWildGrass,
    wildflowerBlossom,
    canopyGodRay,
    kashfulStalk,
    kashfulPlume,
    fallingLeaf,
    innPlasterInterior,
    innFloorWood,
    innKeyBrass,
    roofTerra,
    roofTerraWeathered,
    roofSlateDark,
    roofSlateWeathered,
    getPbrSlotMaterials,
    getPolyHavenTargetMaterials,
    updateWetness(wetness: number) {
      sharedEnvUniforms.uWetness.value = Math.max(0, Math.min(1, wetness));
      updateWetSurfaceMaps(cobbleSurf, wetness);
      updateWetSurfaceMaps(streetRoadSurf, wetness);
      updateWetSurfaceMaps(marketPaverSurf, wetness * 0.9);
      updateWetSurfaceMaps(approachSurf, wetness);
      updateWetSurfaceMaps(exitSurf, wetness * 0.65);
      // Keep deepened weathered slate-stone contrast on fortress walls in direct sunlight
      const stoneTint = 1.0 - wetness * 0.14;
      fortressStone.color.setRGB(0.56 * stoneTint, 0.59 * stoneTint, 0.63 * stoneTint);
      fortressStoneDark.color.setRGB(0.48 * stoneTint, 0.51 * stoneTint, 0.55 * stoneTint);
      housePlinthStone.color.setRGB(0.62 * stoneTint, 0.63 * stoneTint, 0.61 * stoneTint);
      sidewalkCurbStone.color.setRGB(0.92 * stoneTint, 0.92 * stoneTint, 0.9 * stoneTint);
      roofSlateDark.roughness = 1.0 - wetness * 0.32;
      roofSlateWeathered.roughness = 1.0 - wetness * 0.28;
      roofTerra.roughness = 1.0 - wetness * 0.20;
      fortressStone.needsUpdate = true;
      fortressStoneDark.needsUpdate = true;
      housePlinthStone.needsUpdate = true;
      sidewalkCurbStone.needsUpdate = true;
      courtyardCobble.needsUpdate = true;
      streetCobbleRoad.needsUpdate = true;
      marketConcentricPaver.needsUpdate = true;
      approachRoad.needsUpdate = true;
      exitRoad.needsUpdate = true;
    },
    updateRiverFlow(elapsedSec: number) {
      sharedEnvUniforms.uTime.value = elapsedSec;
      riverMaps.map.offset.x = -elapsedSec * 0.28;
      riverMaps.normalMap.offset.x = -elapsedSec * 0.42;
      riverMaps.normalMap.offset.y = Math.sin(elapsedSec * 0.45) * 0.08;
      riverMaps.roughnessMap.offset.x = -elapsedSec * 0.28;
      waterfallTex.offset.y = elapsedSec * 1.48;
    },
    updateWind(elapsedSec: number, windStrength: number) {
      sharedEnvUniforms.uTime.value = elapsedSec;
      sharedEnvUniforms.uWindStrength.value = Math.max(0, Math.min(1, windStrength));
    },
    updateSunLighting(sunDir: THREE.Vector3, sunIntensityNorm: number) {
      sharedEnvUniforms.uSunDir.value.copy(sunDir).normalize();
      sharedEnvUniforms.uSunIntensity.value = Math.max(0.1, Math.min(1.25, sunIntensityNorm));
    },
    updateCameraPos(cameraPos: THREE.Vector3) {
      sharedEnvUniforms.uCamPos.value.copy(cameraPos);
    },
    setGodRaysEnabled(enabled: boolean) {
      sharedEnvUniforms.uGodRayOpacity.value = enabled ? 1.0 : 0.0;
    },
    dispose() {
      for (const tex of allTextures) tex.dispose();
      for (const mat of allMaterials) mat.dispose();
    },
  };
}
