import * as THREE from 'three';
import type { LocalPbrSlotId } from '../types/world';
import {
  ALPINE_SNOWLINE_Y,
  DEFAULT_RIVER_FLOW_SPEED,
  RIVER_BOULDER_WAKES,
} from '../world/pass5AlpineRiver';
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
  wroughtIronOverhang: THREE.MeshStandardMaterial;
  blackSiltPaddles: THREE.MeshStandardMaterial;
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
  goldenWheat: THREE.MeshStandardMaterial;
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
  updateRiverFlow: (dt: number, elapsedSec: number, flowSpeed: number) => void;
  updateWind: (elapsedSec: number, windStrength: number) => void;
  updateSunLighting: (
    sunDir: THREE.Vector3,
    sunIntensityNorm: number,
    sunColor?: THREE.Color,
    riverSkyColor?: THREE.Color,
    snowAlpenglow?: THREE.Color,
  ) => void;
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

  const height2 = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p = idx * 4;

      const flow = fbm2D(u * 4.5, v * 16.0, 4, 8821);
      const chop = fbm2D(u * 14.0, v * 28.0, 3, 4493);
      const crossChop = fbm2D(u * 18.0 + 3.7, v * 22.0 - 5.2, 3, 7109);
      const foam = Math.max(0, Math.min(1, (flow * 0.65 + chop * 0.35 - 0.56) * 4.2));

      // Glacial blue-teal canyon rapids base albedo
      const r = Math.round(32 * (1 - foam) + 226 * foam);
      const g = Math.round(98 * (1 - foam) + 238 * foam);
      const b = Math.round(118 * (1 - foam) + 244 * foam);

      cImg.data[p] = r;
      cImg.data[p + 1] = g;
      cImg.data[p + 2] = b;
      cImg.data[p + 3] = 255;

      // Crisp glossy troughs (0.07), frothy whitewater rougher (0.58)
      const rv = Math.round((0.07 * (1 - foam) + 0.58 * foam) * 255);
      rImg.data[p] = rImg.data[p + 1] = rImg.data[p + 2] = rv;
      rImg.data[p + 3] = 255;

      height[idx] = flow * 0.58 + chop * 0.42;
      height2[idx] = crossChop * 0.65 + fbm2D(u * 26.0 - 1.9, v * 12.0 + 4.4, 2, 2963) * 0.35;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: finalizeColorTexture(colorCanvas, 22, 5, maxAniso),
    roughnessMap: finalizeDataTexture(roughCanvas, 22, 5, maxAniso),
    normalMap: buildNormalTextureFromHeight(height, null, size, 3.8, 0, maxAniso),
    normalMap2: buildNormalTextureFromHeight(height2, null, size, 3.4, 0, maxAniso),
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
    color: new THREE.Color('#66a844'),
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
    color: new THREE.Color('#c2ae98'),
    map: approachSurf.map,
    roughnessMap: approachSurf.roughnessMap,
    normalMap: approachSurf.normalMap,
    normalScale: new THREE.Vector2(1.45, 1.45),
    roughness: 1.0,
    metalness: 0.01,
    envMapIntensity: 0.36,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const exitRoad = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#c8b69e'),
    map: exitSurf.map,
    roughnessMap: exitSurf.roughnessMap,
    normalMap: exitSurf.normalMap,
    normalScale: new THREE.Vector2(1.38, 1.38),
    roughness: 1.0,
    metalness: 0.01,
    envMapIntensity: 0.36,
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

  const boulderWakeUniforms = RIVER_BOULDER_WAKES.map(
    (b) => new THREE.Vector3(b.x, b.z, b.radius),
  );

  // Unified Wind, River, Sun, Snow, Camera & World-Space Macro Weathering uniforms (PBR-backed -> 100% Blender .glb export safe!)
  const sharedEnvUniforms = {
    uTime: { value: 0 },
    uRiverPhase: { value: 0 },
    uRiverFlowSpeed: { value: DEFAULT_RIVER_FLOW_SPEED },
    uWindStrength: { value: 0.58 },
    uWindDir: { value: new THREE.Vector2(0.86, 0.51).normalize() },
    uWetness: { value: initialWetness },
    uSunDir: { value: new THREE.Vector3(-0.28, 0.56, -0.78).normalize() },
    uSunColor: { value: new THREE.Color(0xffe8be) },
    uSunIntensity: { value: 1.0 },
    uRiverSkyColor: { value: new THREE.Color(0x88c2eb) },
    uSnowAlpenglow: { value: new THREE.Color(0xfff5e4) },
    uCamPos: { value: new THREE.Vector3(-96, 2.2, 1.4) },
    uGodRayOpacity: { value: 1.0 },
    uBoulderWakes: { value: boulderWakeUniforms },
  };

  /**
   * PBR-safe World-Space Macro Weathering Injector (Balanced lived-in moss, damp plinths & subtle grime).
   * - Breaks repeating tile grids on cobbles, fortress walls, facades, roofs & timber across eye-level & aerial views.
   * - Uses unique variable names (`macroWeatherWorldPos`, NEVER `worldPosition`) to satisfy Rule #28.
   * - Keeps roughness strictly >= 0.14 to satisfy Rule #19 (no Bloom white glare hotspots).
   */
  const attachMacroWeatheringShader = (
    mat: THREE.MeshStandardMaterial,
    mode: 'cobble' | 'dirt_road' | 'wall_stone' | 'canyon_rock' | 'facade' | 'roof' | 'timber',
    strength = 1.0,
    useRoadProfileAttr = false,
  ) => {
    const isRoadMode = mode === 'cobble' || mode === 'dirt_road';
    mat.customProgramCacheKey = () =>
      `macro_weather_${mode}_${strength.toFixed(2)}_${useRoadProfileAttr ? 'rp' : 'std'}_v3`;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWetness = sharedEnvUniforms.uWetness;
      if (isRoadMode) {
        shader.uniforms.uTime = sharedEnvUniforms.uTime;
        shader.uniforms.uWindStrength = sharedEnvUniforms.uWindStrength;
        shader.uniforms.uSunDir = sharedEnvUniforms.uSunDir;
        shader.uniforms.uSunColor = sharedEnvUniforms.uSunColor;
        shader.uniforms.uSunIntensity = sharedEnvUniforms.uSunIntensity;
        shader.uniforms.uRiverSkyColor = sharedEnvUniforms.uRiverSkyColor;
        shader.uniforms.uSnowAlpenglow = sharedEnvUniforms.uSnowAlpenglow;
      }
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vMacroWorldPos;
          varying vec3 vMacroWorldNorm;
          ${useRoadProfileAttr ? 'attribute vec4 aRoadProfile;\nvarying vec4 vRoadProfile;' : isRoadMode ? 'varying vec4 vRoadProfile;' : ''}`,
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
          vMacroWorldNorm = normalize(mat3(modelMatrix) * macroWeatherNormLocal);
          ${useRoadProfileAttr ? 'vRoadProfile = aRoadProfile;' : isRoadMode ? 'vRoadProfile = vec4(0.5, 0.18, 0.34, 0.0);' : ''}`,
        );

      const noiseHelpers = `
        uniform float uWetness;
        ${
          isRoadMode
            ? `
        uniform float uTime;
        uniform float uWindStrength;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uSunIntensity;
        uniform vec3 uRiverSkyColor;
        uniform vec3 uSnowAlpenglow;
        varying vec4 vRoadProfile;
        `
            : ''
        }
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
        float mwMudClodHeight(vec2 wp) {
          // Non-rhythmic chunky churned mud clods + deep chewed wheel-squished ridges (0..1)
          vec2 w = vec2(
            mwNoise2(wp * 0.34 + vec2(4.7, -8.3)),
            mwNoise2(wp * 0.34 + vec2(-6.9, 5.1))
          );
          vec2 q = wp + (w - 0.5) * 2.2;
          // Sharp chewed-up mud ridges + irregular chunky tire clods
          float churnA = 1.0 - abs(mwNoise2(vec2(q.x * 0.68, q.y * 1.95) + vec2(2.3, -4.1)) * 2.0 - 1.0);
          float churnB = 1.0 - abs(mwNoise2(vec2(q.x * 1.55, q.y * 0.85) + vec2(-7.8, 3.4)) * 2.0 - 1.0);
          float clodsMid = mwFbm2(q * 2.15 + vec2(11.2, -6.5));
          float lumpsSharp = 1.0 - abs(mwNoise2(wp * 4.4 + vec2(9.1, -3.7)) * 2.0 - 1.0);
          float gritFine = mwNoise2(wp * 7.8 + vec2(-3.4, 8.9));
          float chunk = pow(clamp(churnA * 0.42 + churnB * 0.28 + clodsMid * 0.44 + lumpsSharp * 0.24, 0.0, 1.0), 1.55);
          return clamp(chunk * 0.82 + gritFine * 0.18, 0.0, 1.0);
        }
      `;

      let colorSnippet = '';
      let roughSnippet = '';
      let normalSnippet = '';
      let emissiveSnippet = '';

      if (mode === 'cobble') {
        colorSnippet = `
          float rwMud = 0.0;
          float rwWater = 0.0;
          float rwShore = 0.0;
          vec2 rwWarp = vec2(
            mwFbm2(vMacroWorldPos.xz * 0.06 + vec2(3.1, -5.7)),
            mwFbm2(vMacroWorldPos.xz * 0.06 + vec2(-8.4, 4.9))
          );
          vec2 rwPos = vMacroWorldPos.xz + (rwWarp - 0.5) * 9.5;
          float mDirty = mwFbm2(rwPos * 0.085);
          float mMicro = mwNoise2(rwPos * 0.38 + vec2(4.2, -7.8));
          float mBasin = mwFbm2(rwPos * 0.072 + vec2(-13.4, 8.9));

          float uRoad = vRoadProfile.x;
          float rutW = vRoadProfile.y;
          float mudPocket = vRoadProfile.z;
          float archId = vRoadProfile.w; // 0=MainAve, 1=NSLane, 2=DiagonalAlley, 3=GatePlaza

          // Distinct per-street cobblestone patina & wear so every avenue & alley feels unique
          float isNS = smoothstep(0.5, 1.0, archId) * (1.0 - smoothstep(1.0, 1.5, archId));
          float isAlley = smoothstep(1.5, 2.0, archId) * (1.0 - smoothstep(2.0, 2.5, archId));
          float isPlaza = smoothstep(2.5, 3.0, archId);
          vec3 stoneTone = vec3(1.0, 0.98, 0.94); // Main Ave: worn warm granite
          stoneTone = mix(stoneTone, vec3(0.84, 0.90, 0.96), isNS); // N/S: cool shaded slate
          stoneTone = mix(stoneTone, vec3(0.92, 0.84, 0.72), isAlley); // Diagonal alleys: earthy older stone
          stoneTone = mix(stoneTone, vec3(0.88, 0.82, 0.74), isPlaza); // Gate plaza: mud-tracked cobbles

          // Rich tracked clay/silt mud in wagon ruts, gutters, alleys & gate approaches
          float mudField = mBasin * 0.56 + mDirty * 0.28 + mudPocket * 0.52 + rutW * 0.30;
          rwMud = smoothstep(0.58, 0.96, mudField) * clamp(0.68 + isAlley * 0.28 + isPlaza * 0.24, 0.0, 1.0) * ${strength.toFixed(2)};
          float gutterEdge = smoothstep(0.66, 0.98, abs(uRoad - 0.5) * 2.0);
          float mossAmt = smoothstep(0.50, 0.82, mMicro) * (0.18 + gutterEdge * 0.58 + isNS * 0.24 + isAlley * 0.22) * ${strength.toFixed(2)};

          // Standing rainwater puddles pooling in low cobble hollows, wheel ruts & gutters
          float waterSignal = mBasin * 0.58 + mudPocket * 0.44 + rutW * 0.32 + gutterEdge * 0.14 - (mMicro - 0.5) * 0.12;
          float wetThresh = mix(1.04, 0.54, clamp(uWetness, 0.0, 1.0));
          rwWater = smoothstep(wetThresh, wetThresh + 0.12, waterSignal) * smoothstep(0.06, 0.24, uWetness) * ${strength.toFixed(2)};
          rwShore = clamp(smoothstep(wetThresh - 0.16, wetThresh + 0.04, waterSignal) - rwWater * 0.85, 0.0, 1.0) * smoothstep(0.06, 0.24, uWetness);

          vec3 grimeCol = diffuseColor.rgb * stoneTone * (0.76 + mDirty * 0.30);
          // Blend thick muddy earth over worn cobble cracks & wheel tracks
          vec3 wetMudCol = mix(vec3(0.145, 0.102, 0.062), vec3(0.056, 0.036, 0.022), clamp(uWetness * 0.8 + rwShore * 0.6, 0.0, 1.0));
          wetMudCol *= (0.82 + mMicro * 0.34);
          grimeCol = mix(grimeCol, wetMudCol, clamp(rwMud * 0.82, 0.0, 0.82));
          grimeCol = mix(grimeCol, vec3(0.16, 0.21, 0.12), clamp(mossAmt * 0.40 * (1.0 - rwWater), 0.0, 0.32));
          // Darken damp shoreline rim & submerged puddle bed so Fresnel sky reflections pop cleanly
          grimeCol *= (1.0 - rwShore * 0.34);
          grimeCol = mix(grimeCol, grimeCol * 0.34 + vec3(0.014, 0.018, 0.022), rwWater);
          diffuseColor.rgb = mix(diffuseColor.rgb, grimeCol, 0.90 * ${strength.toFixed(2)});
        `;
        roughSnippet = `
          float rMacro = mwFbm2(vMacroWorldPos.xz * 0.08 + vec2(-9.2, 5.1));
          float dampCobbleBase = mix(clamp(roughnessFactor + (rMacro - 0.5) * 0.14, 0.42, 0.94), 0.45 + (rMacro - 0.5) * 0.10, clamp(uWetness, 0.0, 1.0));
          float muddyRough = mix(dampCobbleBase, mix(0.68, 0.36, uWetness), rwMud * 0.72);
          float shoreRough = mix(muddyRough, 0.24, rwShore * 0.85);
          roughnessFactor = clamp(mix(shoreRough, 0.12, rwWater), 0.12, 0.96);
        `;
        normalSnippet = `
          // Thick mud softens cobble joints; standing water flattens normal to mirror-flat with subtle wind ripples
          vec3 rwRip = vec3(
            sin(vMacroWorldPos.x * 7.8 + uTime * 2.3) * 0.014,
            0.0,
            cos(vMacroWorldPos.z * 7.2 - uTime * 1.9) * 0.014
          ) * (0.28 + uWindStrength * 0.85);
          normal = normalize(mix(normal, nonPerturbedNormal, rwMud * 0.42));
          normal = normalize(mix(normal, normalize(nonPerturbedNormal + rwRip), rwWater * 0.95));
        `;
        emissiveSnippet = `
          if (rwWater > 0.01 || rwShore > 0.02) {
            vec3 rwViewDir = normalize(cameraPosition - vMacroWorldPos);
            vec3 rwFlatN = normalize(vec3(
              sin(vMacroWorldPos.x * 7.4 + uTime * 2.2) * 0.016 * (0.3 + uWindStrength),
              1.0,
              cos(vMacroWorldPos.z * 6.9 - uTime * 1.8) * 0.016 * (0.3 + uWindStrength)
            ));
            float rwNdotV = max(dot(rwFlatN, rwViewDir), 0.0);
            float rwFresnel = 0.09 + 0.91 * pow(1.0 - rwNdotV, 3.4);
            float rwCloud = mwFbm2(vMacroWorldPos.xz * 0.085 + rwViewDir.xz * 2.2);
            vec3 rwSkyRefl = mix(uRiverSkyColor * 0.56, mix(uRiverSkyColor, uSnowAlpenglow, 0.42), clamp(rwFresnel * 1.15, 0.0, 1.0));
            rwSkyRefl *= (0.76 + rwCloud * 0.44);
            vec3 rwHalfV = normalize(normalize(uSunDir) + rwViewDir);
            float rwSpec = pow(max(dot(rwFlatN, rwHalfV), 0.0), 84.0) * 0.48 * clamp(uSunIntensity, 0.12, 1.15);
            vec3 rwPuddleGlow = (rwSkyRefl * (0.32 + 0.68 * rwFresnel) + uSunColor * rwSpec) * (0.24 + 0.76 * clamp(uSunIntensity, 0.22, 1.1));
            totalEmissiveRadiance += rwPuddleGlow * rwWater * 0.74 + rwSkyRefl * rwShore * rwFresnel * 0.14;
          }
        `;
      } else if (mode === 'dirt_road') {
        // Real-life non-rhythmic churned muddy country road:
        // - vRoadProfile = (uAcross, mudHeightNorm [0..1], sparseWaterTable [0..1], archetypeId)
        // - Razor-sharp puddles form ONLY where lumpy mud height dips below the sparse local water table!
        colorSnippet = `
          float rwMud = 1.0;
          float rwWater = 0.0;
          float rwShore = 0.0;
          float rwWaterDepth = 0.0;

          float uRoad = vRoadProfile.x;
          float vMudH = vRoadProfile.y;
          float vWaterTbl = vRoadProfile.z;
          float archId = vRoadProfile.w; // 0=West Forest Mud, 1=East Field Track, 2=South Rocky Trail

          float isEast = smoothstep(0.5, 1.0, archId) * (1.0 - smoothstep(1.0, 1.5, archId));
          float isSouth = smoothstep(1.5, 2.0, archId);
          float edgeAbs = abs(uRoad - 0.5) * 2.0;

          // Non-repeating macro soil & clod micro-relief (0..1)
          float macroEarth = mwFbm2(vMacroWorldPos.xz * 0.056 + vec2(5.7, -9.1));
          float clodH = mwMudClodHeight(vMacroWorldPos.xz);
          float microGrit = mwNoise2(vMacroWorldPos.xz * 4.2 + vec2(-2.9, 6.3));

          // Combine 3D sculpted vertex soil elevation with crisp per-pixel mud clods & hollows!
          float mudH = clamp(vMudH * 0.72 + clodH * 0.38 - 0.06, 0.0, 1.0);

          // Sparse local water table modulated by global Wetness slider (dry stretches stay 0.0 -> ZERO water!)
          float waterJitter = (mwFbm2(vMacroWorldPos.xz * 0.14 + vec2(-13.4, 7.2)) - 0.5) * 0.09;
          float localWaterLvl = clamp((vWaterTbl + waterJitter) * mix(0.28, 1.18, clamp(uWetness, 0.0, 1.0)), 0.0, 0.86);
          // Zero out water cleanly on dry stretches & outer ragged grass edges
          float pocketActive = smoothstep(0.05, 0.17, vWaterTbl) * (1.0 - smoothstep(0.76, 0.95, edgeAbs));
          rwWaterDepth = (localWaterLvl - mudH) * pocketActive;

          // RAZOR-SHARP real-life shoreline where flat sky-mirror water wraps around chunky mud islands!
          rwWater = smoothstep(0.0, 0.022, rwWaterDepth) * smoothstep(0.06, 0.20, uWetness) * ${strength.toFixed(2)};
          // Dark glossy wet-mud meniscus hugging right around the puddle edge
          rwShore = smoothstep(0.15, 0.0, max(0.0, -rwWaterDepth)) * pocketActive * (1.0 - rwWater * 0.94) * smoothstep(0.06, 0.20, uWetness);

          // Rich dark churned chocolate-brown mud palette (deep dark crevices -> wet umber -> gritty dry earth clod tops)
          vec3 mudCrevice = vec3(0.012, 0.007, 0.004);
          vec3 mudWetMid  = mix(vec3(0.066, 0.038, 0.018), vec3(0.088, 0.054, 0.026), isEast * 0.55 + macroEarth * 0.45);
          vec3 mudDryTop  = mix(vec3(0.142, 0.094, 0.050), vec3(0.185, 0.130, 0.074), isEast * 0.55 + macroEarth * 0.45);
          // South trail leans rockier slate-earth
          mudWetMid = mix(mudWetMid, vec3(0.065, 0.056, 0.044), isSouth * 0.65);
          mudDryTop = mix(mudDryTop, vec3(0.135, 0.120, 0.096), isSouth * 0.65);

          vec3 mudCol = mix(mudCrevice, mudWetMid, smoothstep(0.14, 0.52, mudH));
          mudCol = mix(mudCol, mudDryTop, smoothstep(0.54, 0.88, mudH) * (1.0 - uWetness * 0.24));
          // Deep crevice AO so churned wheel gouges & clod troughs look genuinely recessed and 3D!
          float clodAO = 0.38 + 0.62 * smoothstep(0.10, 0.78, mudH * 0.60 + clodH * 0.40);
          float texLum = dot(diffuseColor.rgb, vec3(0.30, 0.55, 0.15));
          mudCol *= clodAO * (0.76 + clamp(texLum * 1.40, 0.0, 0.56)) * (0.84 + microGrit * 0.32);

          // Ragged, irregular grassy-weedy road shoulder blending seamlessly into deep highland emerald turf
          float raggedEdge = edgeAbs + (macroEarth - 0.5) * 0.30 + (clodH - 0.5) * 0.18;
          float vergeGrass = smoothstep(0.68, 0.98, raggedEdge) * (1.0 - rwWater);
          vec3 wildVergeCol = mix(vec3(0.036, 0.098, 0.018), vec3(0.078, 0.132, 0.028), microGrit * 0.6 + macroEarth * 0.4);
          mudCol = mix(mudCol, wildVergeCol, clamp(vergeGrass * 0.92, 0.0, 0.92));

          // Darken slick wet mud shoreline right around puddles & deepen submerged muddy water bed
          mudCol *= (1.0 - rwShore * 0.54);
          vec3 submergedMud = mudCol * 0.22 + vec3(0.016, 0.014, 0.011);
          mudCol = mix(mudCol, submergedMud, rwWater);
          diffuseColor.rgb = mix(diffuseColor.rgb, mudCol, 0.97 * ${strength.toFixed(2)});
        `;
        roughSnippet = `
          float dryClodRough = clamp(0.95 - smoothstep(0.45, 0.85, clodH) * 0.08 + (microGrit - 0.5) * 0.08, 0.82, 0.99);
          float dampMudRough = mix(dryClodRough, 0.52, clamp(uWetness * 0.45 * (1.0 - smoothstep(0.38, 0.68, mudH)), 0.0, 0.55));
          float slickShoreRough = mix(dampMudRough, 0.34, rwShore * 0.92);
          roughnessFactor = clamp(mix(slickShoreRough, 0.30, rwWater), 0.30, 0.99);
        `;
        normalSnippet = `
          // Strong chunky analytical world-space gradient normals for churned mud clods & wheel gouges,
          // snapping abruptly to razor-flat liquid mirror normal inside standing water puddles!
          float epsMud = 0.065;
          float hX = mwMudClodHeight(vMacroWorldPos.xz + vec2(epsMud, 0.0));
          float hZ = mwMudClodHeight(vMacroWorldPos.xz + vec2(0.0, epsMud));
          vec3 mudGradWorld = vec3((clodH - hX) * 8.6, 0.0, (clodH - hZ) * 8.6);
          vec3 mudGradView = mat3(viewMatrix) * mudGradWorld;
          vec3 bumpyMudN = normalize(normal + mudGradView * (1.0 - rwWater));
          vec3 rwRip = vec3(
            sin(vMacroWorldPos.x * 7.2 + uTime * 1.9) * 0.006,
            0.0,
            cos(vMacroWorldPos.z * 6.8 - uTime * 1.6) * 0.006
          ) * (0.22 + uWindStrength * 0.68);
          normal = normalize(mix(bumpyMudN, normalize(nonPerturbedNormal + rwRip), rwWater * 0.99));
        `;
        emissiveSnippet = `
          if (rwWater > 0.01 || rwShore > 0.02) {
            vec3 rwViewDir = normalize(cameraPosition - vMacroWorldPos);
            vec3 rwFlatN = normalize(vec3(
              sin(vMacroWorldPos.x * 6.8 + uTime * 1.8) * 0.006 * (0.22 + uWindStrength),
              1.0,
              cos(vMacroWorldPos.z * 6.4 - uTime * 1.5) * 0.006 * (0.22 + uWindStrength)
            ));
            float rwNdotV = max(dot(rwFlatN, rwViewDir), 0.0);
            float rwFresnel = 0.22 + 0.78 * pow(1.0 - rwNdotV, 2.4);
            // Crisp sky-cloud mirror matching real rural puddles (pale sky-silver/overcast-white against dark mud!)
            float rwCloud = mwFbm2(vMacroWorldPos.xz * 0.055 + rwViewDir.xz * 2.4);
            vec3 skyZenith = mix(uRiverSkyColor * 0.85, vec3(0.66, 0.73, 0.80), 0.34);
            vec3 skyHorizon = mix(uRiverSkyColor * 1.05, uSnowAlpenglow * 1.02, 0.58);
            vec3 rwSkyMirror = mix(skyZenith, skyHorizon, clamp(rwFresnel * 1.15, 0.0, 1.0));
            rwSkyMirror *= (0.86 + rwCloud * 0.32);
            // Thin 1-2cm muddy puddle rim shifts rapidly into crisp mirror water inside the pool
            float depthClarity = smoothstep(0.0, 0.045, rwWaterDepth);
            vec3 muddyEdgeWater = mix(vec3(0.075, 0.062, 0.050), rwSkyMirror, 0.54 + 0.46 * depthClarity);
            vec3 rwHalfV = normalize(normalize(uSunDir) + rwViewDir);
            float rwSpec = pow(max(dot(rwFlatN, rwHalfV), 0.0), 110.0) * 0.48 * clamp(uSunIntensity, 0.10, 1.15);
            // Keep overcast daylight puddles brightly sky-reflective while dimming smoothly at Midnight Night
            float daySkyBright = mix(0.18, 1.02, smoothstep(0.12, 0.48, uSunIntensity));
            vec3 rwPuddleRefl = (muddyEdgeWater * (0.55 + 0.45 * rwFresnel) + uSunColor * rwSpec) * daySkyBright;
            totalEmissiveRadiance += rwPuddleRefl * rwWater * 0.94 + rwSkyMirror * rwShore * rwFresnel * 0.15 * daySkyBright;
          }
        `;
      } else if (mode === 'wall_stone') {
        colorSnippet = `
          vec2 wallUV = vec2(vMacroWorldPos.x + vMacroWorldPos.z, vMacroWorldPos.y);
          float mBlotch = mwFbm2(wallUV * 0.11);
          float mStreaks = mwNoise2(vec2((vMacroWorldPos.x - vMacroWorldPos.z) * 0.55, vMacroWorldPos.y * 0.14));
          // Strong bottom-0.6m damp grime & mud splashback + rising moss (y = 0..2.4m)
          float streetGrime06 = (1.0 - smoothstep(-0.05, 0.65, vMacroWorldPos.y)) * (0.42 + uWetness * 0.16);
          float baseDamp = 1.0 - smoothstep(-0.2, 2.35, vMacroWorldPos.y);
          float baseMoss = baseDamp * smoothstep(0.30, 0.72, mwFbm2(vMacroWorldPos.xz * 0.28 + vec2(0.0, vMacroWorldPos.y * 0.4)));
          // Vertical dark rust & rainwater runoff streaks underneath the 45-deg inward iron spikes (y = 21.5m..29.6m)
          float spikeZone = smoothstep(21.2, 25.4, vMacroWorldPos.y) * (1.0 - smoothstep(29.3, 30.2, vMacroWorldPos.y));
          float rustStreakN = mwNoise2(vec2((vMacroWorldPos.x - vMacroWorldPos.z) * 1.15, vMacroWorldPos.y * 0.095));
          float rustStreakFine = mwNoise2(vec2((vMacroWorldPos.x + vMacroWorldPos.z) * 2.35, vMacroWorldPos.y * 0.16));
          float spikeRust = smoothstep(0.44, 0.84, rustStreakN * 0.65 + rustStreakFine * 0.35) * spikeZone;
          // Upper weather lichen / rainwater stains
          float stain = smoothstep(0.42, 0.82, mBlotch * 0.65 + mStreaks * 0.35);
          vec3 weathered = diffuseColor.rgb * (0.82 + mBlotch * 0.28);
          weathered *= (1.0 - baseDamp * (0.20 + uWetness * 0.10) - streetGrime06);
          weathered = mix(weathered, vec3(0.16, 0.21, 0.13), clamp(baseMoss * 0.52, 0.0, 0.44));
          weathered = mix(weathered, weathered * vec3(0.48, 0.36, 0.28), clamp(spikeRust * 0.56, 0.0, 0.50));
          weathered *= (1.0 - stain * 0.16);
          diffuseColor.rgb = mix(diffuseColor.rgb, weathered, 0.90 * ${strength.toFixed(2)});
        `;
        roughSnippet = `
          float rWall = mwFbm2(vec2(vMacroWorldPos.x + vMacroWorldPos.z, vMacroWorldPos.y) * 0.14);
          float rBaseWet = (1.0 - smoothstep(0.0, 1.8, vMacroWorldPos.y)) * (0.14 + uWetness * 0.22);
          roughnessFactor = clamp(roughnessFactor + (rWall - 0.5) * 0.18 - rBaseWet, 0.24, 0.96);
        `;
      } else if (mode === 'canyon_rock') {
        colorSnippet = `
          // Stratified canyon limestone + mossy upper facets + thick viscous black river-silt coating (#090A0C, roughness 0.15)
          vec2 rockUV = vec2(vMacroWorldPos.x * 0.12 + vMacroWorldPos.z * 0.09, vMacroWorldPos.y * 0.32);
          float rStrata = mwFbm2(rockUV);
          float rCrag = mwNoise2(vec2(vMacroWorldPos.x - vMacroWorldPos.z, vMacroWorldPos.y * 1.4) * 0.22);
          float hAboveRiver = vMacroWorldPos.y - (-30.0);
          float splashJitter = (mwNoise2(vMacroWorldPos.xz * 0.45) - 0.5) * 0.55;
          float siltCoat = 1.0 - smoothstep(0.0, 2.35 + splashJitter, hAboveRiver);
          float dampZone = 1.0 - smoothstep(1.8, 5.2, hAboveRiver);
          // Rich moss clinging subtly to upward-facing limestone ledges & boulder crowns above silt zone
          float mossNoise = mwFbm2(vMacroWorldPos.xz * 0.19 + vec2(3.7, -5.2));
          float topMoss = smoothstep(0.54, 0.86, vMacroWorldNorm.y)
                        * smoothstep(0.40, 0.76, mossNoise)
                        * smoothstep(1.6, 3.8, hAboveRiver);
          vec3 rockCol = diffuseColor.rgb * (0.66 + rStrata * 0.34) * (0.82 + rCrag * 0.24);
          rockCol = mix(rockCol, vec3(0.062, 0.098, 0.040), clamp(topMoss * 0.52, 0.0, 0.48));
          // Permanent thick viscous black river-silt (#090A0C linear ~ vec3(0.0028, 0.0031, 0.0037)) coating lower gorge mud & rock
          rockCol *= (1.0 - dampZone * 0.28);
          vec3 blackSiltLinear = vec3(0.0028, 0.0031, 0.0037);
          rockCol = mix(rockCol, blackSiltLinear, clamp(siltCoat * 0.96, 0.0, 0.96));
          diffuseColor.rgb = mix(diffuseColor.rgb, rockCol, 0.94 * ${strength.toFixed(2)});
        `;
        roughSnippet = `
          float hAboveRiverR = vMacroWorldPos.y - (-30.0);
          float splashJitterR = (mwNoise2(vMacroWorldPos.xz * 0.45) - 0.5) * 0.52;
          float siltCoatR = 1.0 - smoothstep(0.0, 2.35 + splashJitterR, hAboveRiverR);
          float rRockVar = mwFbm2(vMacroWorldPos.xz * 0.18);
          float siltTargetRough = 0.15 + rRockVar * 0.04; // Viscous oily black silt roughness ~0.15
          float dryRough = clamp(roughnessFactor + (rRockVar - 0.5) * 0.14, 0.70, 0.96);
          roughnessFactor = mix(dryRough, siltTargetRough, clamp(siltCoatR, 0.0, 1.0));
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

          // Subtle bottom-0.6m street splash grime + plinth belt transition & eave shade
          float baseSplash06 = (1.0 - smoothstep(0.0, 0.62, vMacroWorldPos.y)) * (0.24 + uWetness * 0.12);
          float plinthTransition = (1.0 - smoothstep(2.6, 4.3, vMacroWorldPos.y)) * 0.16;
          float eaveShade = smoothstep(8.0, 11.4, vMacroWorldPos.y) * 0.10;

          vec3 tinted = diffuseColor.rgb * houseBright;
          tinted.r *= (1.0 + houseWarmth * 0.65);
          tinted.b *= (1.0 - houseWarmth * 0.65);
          tinted *= (0.86 + plasterGrime * 0.24);
          tinted *= (1.0 - rainStreak - plinthTransition - eaveShade - baseSplash06);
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

      if (normalSnippet) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>\n${normalSnippet}`,
        );
      }
      if (emissiveSnippet) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>\n${emissiveSnippet}`,
        );
      }
    };
  };

  // Apply balanced world-space macro weathering across macro stone, cobbles, roads & cliffs
  attachMacroWeatheringShader(fortressStone, 'wall_stone', 1.0);
  attachMacroWeatheringShader(fortressStoneDark, 'wall_stone', 0.9);
  attachMacroWeatheringShader(courtyardCobble, 'cobble', 0.95, false);
  attachMacroWeatheringShader(approachRoad, 'dirt_road', 0.98, true);
  attachMacroWeatheringShader(exitRoad, 'dirt_road', 0.95, true);
  attachMacroWeatheringShader(limestoneCliff, 'canyon_rock', 0.96);
  attachMacroWeatheringShader(weatheredTimber, 'timber', 0.85);

  // Pass 5 World-Space Macro Highland Meadow + Steep Canyon Stratified Cliff Rock + Realistic Alpine Snow Peaks Shader
  terrain.userData.hasAlpineSnowShader = true;
  terrain.customProgramCacheKey = () => 'highland_meadow_snow_v4';
  terrain.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = sharedEnvUniforms.uSunDir;
    shader.uniforms.uSunColor = sharedEnvUniforms.uSunColor;
    shader.uniforms.uSunIntensity = sharedEnvUniforms.uSunIntensity;
    shader.uniforms.uSnowAlpenglow = sharedEnvUniforms.uSnowAlpenglow;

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
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uSunIntensity;
        uniform vec3 uSnowAlpenglow;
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
        }
        float mtFbm3(vec2 p) {
          float v = 0.0; float a = 0.5;
          mat2 r = mat2(0.8, 0.6, -0.6, 0.8);
          for (int i = 0; i < 3; i++) {
            v += a * mtNoise(p);
            p = r * p * 2.04;
            a *= 0.5;
          }
          return v;
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 terrN = normalize(vMacroTerrNorm);
        // 1. Muted natural highland meadow on gentle valley slopes (< 35 deg, terrN.y > 0.82)
        float grassMask = smoothstep(0.76, 0.92, terrN.y) * smoothstep(-3.0, 1.2, vMacroTerrPos.y) * (1.0 - smoothstep(82.0, 128.0, vMacroTerrPos.y));
        float macroSwirl = mtNoise(vMacroTerrPos.xz * 0.014) * 0.65 + mtNoise(vMacroTerrPos.xz * 0.042 + vec2(7.3, -4.1)) * 0.35;
        float ridgeGlow = smoothstep(3.0, 26.0, vMacroTerrPos.y) * smoothstep(0.42, 0.78, macroSwirl);
        float forestShade = smoothstep(-178.0, -235.0, vMacroTerrPos.x) * smoothstep(0.35, 0.75, mtNoise(vMacroTerrPos.xz * 0.055 + vec2(-3.2, 8.9)));
        vec3 deepMoss = mix(vec3(0.036, 0.112, 0.026), vec3(0.088, 0.172, 0.036), clamp(macroSwirl * 0.7 + ridgeGlow * 0.5, 0.0, 1.0));
        vec3 enriched = mix(diffuseColor.rgb * vec3(0.88, 1.12, 0.74), deepMoss, 0.42);
        enriched *= mix(1.0, 0.68, forestShade * 0.52);
        diffuseColor.rgb = mix(diffuseColor.rgb, enriched, grassMask * 0.88);

        // 1b. Steep canyon & gorge slopes (> 35 deg, terrN.y < 0.82) -> dark stratified wet cliff rock + talus scree
        float steepCliffMask = smoothstep(0.85, 0.62, terrN.y) * (1.0 - smoothstep(45.0, 82.0, vMacroTerrPos.y));
        float canyonSubMask = smoothstep(1.8, -5.5, vMacroTerrPos.y) * smoothstep(132.0, 165.0, vMacroTerrPos.z);
        float cliffRockBlend = clamp(max(steepCliffMask, canyonSubMask * smoothstep(0.94, 0.72, terrN.y)), 0.0, 0.98);
        if (cliffRockBlend > 0.01) {
          float strataWarp = mtFbm3(vec2(vMacroTerrPos.x * 0.032, vMacroTerrPos.z * 0.032)) * 3.8;
          float strataLayers = sin((vMacroTerrPos.y + strataWarp) * 0.85) * 0.5 + 0.5;
          float strataFine = mtFbm3(vec2(vMacroTerrPos.x * 0.085 + vMacroTerrPos.z * 0.055, vMacroTerrPos.y * 0.42));
          float vertCracks = 1.0 - abs(mtNoise(vec2(vMacroTerrPos.x * 0.24 - vMacroTerrPos.z * 0.18, vMacroTerrPos.y * 0.07)) * 2.0 - 1.0);
          float crackShadow = smoothstep(0.68, 0.96, vertCracks);
          float talusGrain = mtNoise(vMacroTerrPos.xz * 0.52 + vec2(vMacroTerrPos.y * 0.36, -3.1));
          float canyonMoss = smoothstep(0.48, 0.82, terrN.y) * smoothstep(0.46, 0.78, mtFbm3(vMacroTerrPos.xz * 0.095)) * smoothstep(-27.0, -7.0, vMacroTerrPos.y);
          vec3 darkSlateBase = vec3(0.022, 0.027, 0.032);
          vec3 weatheredLedge = vec3(0.088, 0.086, 0.078);
          float rockTone = clamp(strataLayers * 0.38 + strataFine * 0.44 + talusGrain * 0.18, 0.0, 1.0);
          vec3 darkStrata = mix(darkSlateBase, weatheredLedge, rockTone);
          darkStrata *= (1.0 - crackShadow * 0.46);
          darkStrata = mix(darkStrata, vec3(0.044, 0.076, 0.032), canyonMoss * 0.52);
          // Thick viscous black river-silt coating (#090A0C, roughness 0.15) along South canyon riverbanks & cliff mud
          float bankWet = 1.0 - smoothstep(-30.0, -27.4, vMacroTerrPos.y);
          darkStrata = mix(darkStrata, vec3(0.0028, 0.0031, 0.0037), bankWet * 0.96);
          diffuseColor.rgb = mix(diffuseColor.rgb, darkStrata, cliffRockBlend);
        }

        // 2. Pass 5 High-Alpine Snow-Capped Mountain Peaks (world Y >= ~115m + jagged ridged slate cliff breakup, zero horizontal banding)
        vec2 alpineWarp = vec2(
          mtFbm3(vMacroTerrPos.xz * 0.0085 + vec2(4.2, -9.1)),
          mtFbm3(vMacroTerrPos.xz * 0.0085 + vec2(-11.7, 5.6))
        );
        vec2 warpedXZ = vMacroTerrPos.xz + (alpineWarp - 0.5) * 85.0;
        float snowNoiseMacro = mtFbm3(warpedXZ * 0.0052 + vec2(11.3, -6.7));
        float snowNoiseDetail = mtFbm3(warpedXZ * 0.022 + vec2(-4.8, 9.2));
        // Steep diagonal & vertical rock ribs/couloirs running down mountain flanks (never flat horizontal bands)
        float ridgeRawA = 1.0 - abs(mtNoise(warpedXZ * 0.014 + vec2(3.1, -7.4)) * 2.0 - 1.0);
        float ridgeRawB = 1.0 - abs(mtNoise(warpedXZ * 0.032 + vec2(-8.2, 5.1)) * 2.0 - 1.0);
        float jaggedRibs = pow(clamp(ridgeRawA * 0.62 + ridgeRawB * 0.38, 0.0, 1.0), 1.9);
        float cragGrain = mtFbm3(warpedXZ * 0.048 + vec2(2.7, -3.5));
        float snowFractal = clamp(snowNoiseMacro * 0.62 + snowNoiseDetail * 0.38, 0.0, 1.0);

        // Expose jagged dark slate alpine rock above ~70m on mountain shoulders & steep flanks
        float alpineZone = smoothstep(66.0, 118.0, vMacroTerrPos.y + (snowFractal - 0.5) * 28.0);
        vec3 darkSlateRock = mix(vec3(0.042, 0.054, 0.072), vec3(0.132, 0.148, 0.175), cragGrain * 0.65 + (1.0 - jaggedRibs) * 0.35);
        float steepRockMask = smoothstep(0.92, 0.58, terrN.y);
        diffuseColor.rgb = mix(diffuseColor.rgb, darkSlateRock, alpineZone * clamp(0.55 + steepRockMask * 0.45, 0.0, 0.98));

        // Organic fractal snowline starting around ~115m elevation (high alpine crowns, NO flat stripes!)
        float snowlineJitter = (snowFractal - 0.5) * 38.0 - jaggedRibs * 16.0;
        float altSnow = smoothstep(${(ALPINE_SNOWLINE_Y - 10.0).toFixed(1)} + snowlineJitter, ${(ALPINE_SNOWLINE_Y + 42.0).toFixed(1)} + snowlineJitter * 0.55, vMacroTerrPos.y);
        // Carve crisp dark slate rock ribs & sheer cliff faces streaking naturally up through the snow cap
        float effectiveSlopeN = terrN.y - jaggedRibs * 0.26 * (1.0 - smoothstep(0.93, 0.99, terrN.y)) - (1.0 - cragGrain) * 0.06;
        float slopeStart = 0.56 + (snowFractal - 0.5) * 0.12 - altSnow * 0.05;
        float slopeSnow = smoothstep(slopeStart, slopeStart + 0.18, effectiveSlopeN);
        float windDrift = smoothstep(0.62, 0.86, snowNoiseDetail) * smoothstep(0.46, 0.72, terrN.y) * altSnow * 0.32;
        float snowCover = clamp(altSnow * slopeSnow + windDrift, 0.0, 1.0);

        if (snowCover > 0.002) {
          float sunFacing = clamp(dot(terrN, normalize(uSunDir)) * 0.5 + 0.5, 0.0, 1.0);
          float creviceAO = clamp(0.46 + 0.54 * (1.0 - jaggedRibs * 0.50) * (0.55 + 0.45 * snowNoiseDetail), 0.0, 1.0);
          // Cool glacial-blue shadow crevices transitioning to crisp warm sunlit / pink-gold alpenglow peaks
          vec3 glacialShadow = vec3(0.22, 0.38, 0.62) * (0.68 + 0.32 * creviceAO);
          vec3 sunlitSnow = mix(vec3(0.84, 0.90, 0.96), uSnowAlpenglow * 1.12, clamp(0.48 + 0.52 * sunFacing, 0.0, 1.0));
          vec3 snowAlbedo = mix(glacialShadow, sunlitSnow, smoothstep(0.22, 0.78, sunFacing));
          snowAlbedo += uSnowAlpenglow * (pow(sunFacing, 2.4) * 0.24 * clamp(uSunIntensity, 0.25, 1.2));
          diffuseColor.rgb = mix(diffuseColor.rgb, snowAlbedo, snowCover);
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float grassRoughMask = smoothstep(0.75, 0.92, vMacroTerrNorm.y) * smoothstep(-3.0, 1.2, vMacroTerrPos.y);
        float snowRoughZone = smoothstep(${(ALPINE_SNOWLINE_Y - 6.0).toFixed(1)}, ${(ALPINE_SNOWLINE_Y + 40.0).toFixed(1)}, vMacroTerrPos.y) * smoothstep(0.52, 0.78, vMacroTerrNorm.y);
        float bankWetRough = (1.0 - smoothstep(-30.0, -28.3, vMacroTerrPos.y)) * smoothstep(130.0, 162.0, vMacroTerrPos.z);
        roughnessFactor = mix(roughnessFactor, max(roughnessFactor, 0.92), grassRoughMask);
        roughnessFactor = mix(roughnessFactor, 0.76, snowRoughZone);
        roughnessFactor = mix(roughnessFactor, 0.15, bankWetRough);`,
      );
  };

  // Loop-20 Permanent Viscous Black River-Silt Canyon Rapids (y = -30.0m, #090A0C, roughness 0.15)
  // Permanent thick black river-silt across ALL 4 lighting presets — glossy oily silt sheen,
  // dual-layer scrolling current normals, dark charcoal-silt wakes & waterwheel churn.
  riverMaps.normalMap2.repeat.set(34, 7.5);
  const riverWater = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#090A0C'),
    map: riverMaps.map,
    roughnessMap: riverMaps.roughnessMap,
    normalMap: riverMaps.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughness: 0.15,
    metalness: 0.08,
    envMapIntensity: 0.62,
  });
  riverWater.userData.isPass5RiverShader = true;
  riverWater.userData.isBlackSiltRiver = true;
  riverWater.customProgramCacheKey = () => 'pass5_black_silt_river_v5';
  riverWater.onBeforeCompile = (shader) => {
    shader.uniforms.uRiverPhase = sharedEnvUniforms.uRiverPhase;
    shader.uniforms.uRiverFlowSpeed = sharedEnvUniforms.uRiverFlowSpeed;
    shader.uniforms.uSunDir = sharedEnvUniforms.uSunDir;
    shader.uniforms.uSunColor = sharedEnvUniforms.uSunColor;
    shader.uniforms.uSunIntensity = sharedEnvUniforms.uSunIntensity;
    shader.uniforms.uRiverSkyColor = sharedEnvUniforms.uRiverSkyColor;
    shader.uniforms.uRiverNormalMap2 = { value: riverMaps.normalMap2 };
    shader.uniforms.uBoulderWakes = sharedEnvUniforms.uBoulderWakes;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uRiverPhase;
        varying vec3 vRiverWPos;
        varying vec2 vRiverUv;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vRiverUv = uv;
        vec4 rWPos = modelMatrix * vec4(transformed, 1.0);
        // Heavy viscous downstream swell + churn behind the 16m black-silt waterwheel
        float wheelDownX = clamp((rWPos.x - 6.0) / 36.0, 0.0, 1.0);
        float wheelWakeV = smoothstep(5.0, 12.0, rWPos.x) * (1.0 - smoothstep(12.0, 42.0, rWPos.x))
                         * (1.0 - smoothstep(2.5, 8.5, abs(rWPos.z - 194.5)));
        float swell = sin(rWPos.x * 0.22 - uRiverPhase * 3.8 + rWPos.z * 0.16) * (0.12 + wheelWakeV * 0.18)
                    + cos(rWPos.x * 0.40 - uRiverPhase * 5.2 - rWPos.z * 0.26) * (0.07 + wheelWakeV * (0.10 - wheelDownX * 0.05));
        transformed.y += swell;
        vRiverWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uRiverPhase;
        uniform float uRiverFlowSpeed;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uSunIntensity;
        uniform vec3 uRiverSkyColor;
        uniform sampler2D uRiverNormalMap2;
        uniform vec3 uBoulderWakes[16];
        varying vec3 vRiverWPos;
        varying vec2 vRiverUv;
        float rvHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float rvNoise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(rvHash(i), rvHash(i + vec2(1.0, 0.0)), u.x),
            mix(rvHash(i + vec2(0.0, 1.0)), rvHash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        // Dual-layer scrolling viscous silt current normals moving strictly downstream (+X)
        vec2 nUv2 = vec2(vRiverWPos.x * 0.068 - uRiverPhase * 0.56, vRiverWPos.z * 0.095 + sin(vRiverWPos.x * 0.042 - uRiverPhase * 1.15) * 0.12);
        vec3 nSample2 = texture2D(uRiverNormalMap2, nUv2).xyz * 2.0 - 1.0;
        vec2 nUv3 = vec2(vRiverWPos.x * 0.145 - uRiverPhase * 0.94, vRiverWPos.z * 0.165 - uRiverPhase * 0.06);
        vec3 nSample3 = texture2D(uRiverNormalMap2, nUv3).xyz * 2.0 - 1.0;
        vec3 combinedWaveN = normalize(vec3((nSample2.xy * 0.58 + nSample3.xy * 0.42) * 0.92, 1.0));
        normal = normalize(mix(normal, normalize(normal + vec3(combinedWaveN.x, combinedWaveN.y, 0.0) * 0.68), 0.78));`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // 1. Viscous black river-silt current ribbons (flows strictly +X)
        float eddyWarp = rvNoise(vec2(vRiverWPos.x * 0.090 - uRiverPhase * 0.85, vRiverWPos.z * 0.17)) * 1.40;
        float nStreakA = rvNoise(vec2(vRiverWPos.x * 0.10 - uRiverPhase * 1.45, vRiverWPos.z * 0.58 + eddyWarp));
        float nStreakB = rvNoise(vec2(vRiverWPos.x * 0.22 - uRiverPhase * 2.45, vRiverWPos.z * 1.08 - eddyWarp * 0.70));
        float nMicro = rvNoise(vec2(vRiverWPos.x * 0.48 - uRiverPhase * 3.80, vRiverWPos.z * 1.75 + eddyWarp * 0.35));
        float flowWave = nStreakA * 0.44 + nStreakB * 0.36 + nMicro * 0.20;

        // 2. Permanent thick black river-silt base (#090A0C center -> #121418 shallows, linear RGB)
        float centerDist = abs(vRiverUv.y - 0.5);
        float bankProx = smoothstep(0.22, 0.49, centerDist);
        vec3 deepBlackSilt = vec3(0.0024, 0.0027, 0.0033); // #090A0C obsidian silt
        vec3 midBlackSilt = vec3(0.0042, 0.0047, 0.0056);
        vec3 shallowMudSilt = vec3(0.0068, 0.0074, 0.0085);
        vec3 baseWater = mix(deepBlackSilt, midBlackSilt, clamp(flowWave * 0.62 + bankProx * 0.38, 0.0, 1.0));
        baseWater = mix(baseWater, shallowMudSilt, smoothstep(0.28, 0.48, centerDist) * 0.72);

        // 3. Oily wet Fresnel sheen reflecting dim canyon sky/moonlight while keeping obsidian silt pitch-black
        vec3 viewDirW = normalize(cameraPosition - vRiverWPos);
        float fresnel = pow(1.0 - max(0.0, viewDirW.y), 4.2);
        vec3 canyonWallReflect = vec3(0.0025, 0.003, 0.004) + uRiverSkyColor * 0.012;
        vec3 skyReflectCol = mix(uRiverSkyColor * 0.075, canyonWallReflect, smoothstep(0.12, 0.46, centerDist) * 0.88);
        vec3 waterCol = mix(baseWater, skyReflectCol, clamp(0.015 + fresnel * 0.16 + (nMicro - 0.5) * 0.015, 0.0, 0.20));

        // 4. Glossy viscous specular highlights riding the black silt swells (roughness 0.15 oily glint)
        vec3 waveN = normalize(vec3((nStreakB - 0.5) * 0.56 + (nMicro - 0.5) * 0.44, 1.0, (nStreakA - 0.5) * 0.48));
        vec3 sunDirN = normalize(uSunDir);
        vec3 halfVec = normalize(viewDirW + sunDirN);
        float specGlint = pow(max(0.0, dot(waveN, halfVec)), 96.0) * smoothstep(0.54, 0.94, nMicro);
        float broadSheen = pow(max(0.0, dot(waveN, halfVec)), 28.0) * 0.045;
        waterCol += mix(vec3(0.28, 0.30, 0.34), uSunColor, 0.45) * (specGlint * 0.95 + broadSheen) * clamp(uSunIntensity, 0.22, 1.05);

        // 5. Dirty ash-grey / charcoal silt-froth ribbons along banks & boulder wakes (never bright clean blue-white!)
        float bankFoam = smoothstep(0.42, 0.495, centerDist) * smoothstep(0.56, 0.88, flowWave);
        float rapidSignal = nStreakA * 0.48 + nStreakB * 0.52;
        float channelRibbon1 = smoothstep(0.80, 0.95, rapidSignal) * (1.0 - smoothstep(0.28, 0.46, centerDist)) * (0.45 + 0.55 * nMicro);
        float channelRibbon2 = smoothstep(0.85, 0.96, nStreakB * 0.55 + nMicro * 0.45) * 0.24;

        // 6. Dark silt-foam collars & V-wakes behind shoal boulders
        float boulderWakeFoam = 0.0;
        for (int bi = 0; bi < 16; bi++) {
          vec3 bSpec = uBoulderWakes[bi];
          vec2 rel = vRiverWPos.xz - bSpec.xy;
          float bDist = length(rel);
          float collar = (1.0 - smoothstep(bSpec.z * 0.85, bSpec.z * 1.52, bDist)) * smoothstep(0.36, 0.82, nMicro * 0.65 + nStreakB * 0.35);
          float dxDown = rel.x;
          if (dxDown > -bSpec.z * 0.35 && dxDown < bSpec.z * 8.4) {
            float downT = clamp((dxDown + bSpec.z * 0.35) / (bSpec.z * 8.4), 0.0, 1.0);
            float spreadW = bSpec.z * (0.58 + downT * 1.50);
            float wakeCore = (1.0 - smoothstep(spreadW * 0.20, spreadW * 0.80, abs(rel.y))) * pow(1.0 - downT, 1.5);
            float vEdge = exp(-pow((abs(rel.y) - spreadW * 0.56) / max(0.38, bSpec.z * 0.20), 2.0)) * (1.0 - downT * 0.72);
            float wakeNoise = smoothstep(0.36, 0.82, nStreakB * 0.52 + nMicro * 0.48);
            boulderWakeFoam = max(boulderWakeFoam, (wakeCore * 0.40 + vEdge * 0.95) * wakeNoise);
          }
          boulderWakeFoam = max(boulderWakeFoam, collar * 1.02);
        }

        // 7. Thick churning silt-scum downstream (+X) behind the 16m waterwheel
        float dxW = vRiverWPos.x - 10.5;
        float dzW = vRiverWPos.z - 194.5;
        float wheelChurn = 0.0;
        if (dxW > -7.0 && dxW < 52.0 && abs(dzW) < 12.0) {
          float wDownT = clamp((dxW + 5.0) / 54.0, 0.0, 1.0);
          float halfSlot = 2.5 + wDownT * 4.2;
          float raceEnv = smoothstep(-5.5, 4.5, dxW) * (1.0 - smoothstep(12.0, 50.0, dxW));
          float raceCore = (1.0 - smoothstep(halfSlot * 0.32, halfSlot * 1.08, abs(dzW))) * raceEnv;
          float pierWakeN = exp(-pow((dzW + 3.45 + wDownT * 1.5) / (0.85 + wDownT * 1.3), 2.0)) * smoothstep(-4.0, 3.0, dxW) * (1.0 - wDownT * 0.85);
          float pierWakeS = exp(-pow((dzW - 3.45 - wDownT * 1.5) / (0.85 + wDownT * 1.3), 2.0)) * smoothstep(-4.0, 3.0, dxW) * (1.0 - wDownT * 0.85);
          float churnTex = smoothstep(0.30, 0.80, nStreakA * 0.38 + nStreakB * 0.38 + nMicro * 0.24);
          wheelChurn = clamp((raceCore * 0.94 + (pierWakeN + pierWakeS) * 0.62) * (0.36 + 0.64 * churnTex), 0.0, 1.0);
        }

        float totalFoam = clamp(
          bankFoam * 0.45 +
          channelRibbon1 * 0.26 +
          channelRibbon2 * 0.18 +
          boulderWakeFoam * 0.72 +
          wheelChurn * 0.82,
          0.0,
          0.74
        );
        // Dirty oil-slick silt-scum tint (charcoal-ash, keeping river unmistakably viscous black silt!)
        vec3 siltFrothTint = mix(vec3(0.032, 0.035, 0.040), vec3(0.068, 0.072, 0.078), clamp(uSunIntensity * 0.65, 0.0, 1.0));
        diffuseColor.rgb = mix(waterCol, siltFrothTint, totalFoam);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float bankFoamR = smoothstep(0.38, 0.49, abs(vRiverUv.y - 0.5));
        float dxWR = vRiverWPos.x - 10.5;
        float dzWR = abs(vRiverWPos.z - 194.5);
        float wheelFoamR = smoothstep(-5.0, 5.0, dxWR) * (1.0 - smoothstep(14.0, 48.0, dxWR)) * (1.0 - smoothstep(2.5, 8.5, dzWR));
        roughnessFactor = clamp(0.15 + (bankFoamR * 0.14 + wheelFoamR * 0.20), 0.14, 0.42);`,
      );
  };

  // Loop-20 Heavy Blackened Wrought-Iron Overhang Brackets & Inward Spikes (#1A1D21, roughness 0.48, metalness 0.65)
  const wroughtIronOverhang = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#1A1D21'),
    normalMap: ironMaps.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughness: 0.48,
    metalness: 0.65,
    envMapIntensity: 0.85,
  });

  // Loop-20 Thick Viscous Black River-Silt Coating for Waterwheel Paddles & Wet Silt Debris (#090A0C, roughness 0.15)
  const blackSiltPaddles = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#090A0C'),
    normalMap: timberMaps.normalMap,
    normalScale: new THREE.Vector2(0.62, 0.62),
    roughness: 0.15,
    metalness: 0.08,
    envMapIntensity: 0.75,
  });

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
    envMapIntensity: 1.25,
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
  attachMacroWeatheringShader(streetCobbleRoad, 'cobble', 1.0, true);
  attachMacroWeatheringShader(marketConcentricPaver, 'cobble', 0.92, false);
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
    color: new THREE.Color('#c9a45c'),
    map: brassMaps.map,
    roughnessMap: brassMaps.roughnessMap,
    normalMap: brassMaps.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughness: 1.0,
    metalness: 0.82,
  });
  oxidizedBrass.customProgramCacheKey = () => 'aged_brass_verdigris_v1';
  oxidizedBrass.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vBrassWPos;
        varying vec3 vBrassWNorm;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 bWPos = modelMatrix * vec4(transformed, 1.0);
        vBrassWPos = bWPos.xyz;
        vBrassWNorm = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vBrassWPos;
        varying vec3 vBrassWNorm;
        float brHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float brNoise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(brHash(i), brHash(i + vec2(1.0, 0.0)), u.x),
            mix(brHash(i + vec2(0.0, 1.0)), brHash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float patinaN = brNoise(vBrassWPos.xy * 0.65 + vBrassWPos.z * 0.45) * 0.6 + brNoise(vBrassWPos.xz * 1.8) * 0.4;
        float seamVerdigris = smoothstep(0.54, 0.84, patinaN) * (0.45 + 0.55 * smoothstep(-0.2, 0.75, vBrassWNorm.y));
        float darkTarnish = smoothstep(0.35, 0.78, brNoise(vBrassWPos.yz * 0.9 - 2.4));
        vec3 agedBrass = diffuseColor.rgb * (0.80 + (1.0 - darkTarnish) * 0.28);
        vec3 verdigris = vec3(0.16, 0.36, 0.30);
        diffuseColor.rgb = mix(agedBrass, verdigris, clamp(seamVerdigris * 0.44, 0.0, 0.42));`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float patinaNR = brNoise(vBrassWPos.xy * 0.65 + vBrassWPos.z * 0.45);
        float verdMaskR = smoothstep(0.56, 0.84, patinaNR);
        roughnessFactor = clamp(mix(roughnessFactor * 0.56, 0.78, verdMaskR * 0.65), 0.24, 0.86);`,
      );
  };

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
      mode: 'grass' | 'tall_grass' | 'wheat' | 'wildflower' | 'kashful' | 'tree';
      amp: number;
      freq: number;
      gustBoost: number;
    },
  ) => {
    const isGrass = options.mode === 'grass' || options.mode === 'tall_grass';
    const isWheat = options.mode === 'wheat';
    const isWildflower = options.mode === 'wildflower';
    const hasDistFade = isGrass || isWheat || isWildflower;
    mat.customProgramCacheKey = () =>
      `wind_v4_${options.mode}_${options.amp.toFixed(2)}_${options.freq.toFixed(3)}`;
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
          varying vec3 vWindWorldPos;
          varying vec3 vWindWorldNorm;`,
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
              ? isWheat
                ? `// Smooth 55m-75m cubic distance fade on golden wheat (gradual height & width taper, zero horizon pop!)
          float grassCamDist = length(windRootWorld.xz - cameraPosition.xz);
          float wheatFadeLin = clamp((75.0 - grassCamDist) / 20.0, 0.0, 1.0);
          float grassDistFade = wheatFadeLin * wheatFadeLin * (3.0 - 2.0 * wheatFadeLin);
          windScaledPos.y *= grassDistFade * grassDistFade;
          windScaledPos.xz *= mix(0.0, 1.0, sqrt(grassDistFade));`
                : `// Smoothly shrink grass & wildflower height to 0.0 between 55m and 75m (hard cutoff past 75m, zero popping!)
          float grassCamDist = length(windRootWorld.xz - cameraPosition.xz);
          float grassDistFade = 1.0 - smoothstep(55.0, 75.0, grassCamDist);
          windScaledPos *= grassDistFade;`
              : ''
          }

          vec4 windLocal = vec4(windScaledPos, 1.0);
          vec3 windLocalNorm = objectNormal;
          #ifdef USE_INSTANCING
            windLocal = instanceMatrix * windLocal;
            windLocalNorm = mat3(instanceMatrix) * windLocalNorm;
          #endif
          vec4 windWorldPos = modelMatrix * windLocal;
          vWindWorldNorm = normalize(mat3(modelMatrix) * windLocalNorm);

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
          float bendWeight = pow(tipFactor, ${options.mode === 'tall_grass' || isWheat ? '1.52' : '1.68'});

          float push = (0.26 + gust01 * ${options.gustBoost.toFixed(2)} + flutter) * wStr * ${options.amp.toFixed(3)} * bendWeight ${hasDistFade ? '* grassDistFade' : ''};
          windWorldPos.xz += uWindDir * push;
          windWorldPos.y -= abs(push) * ${options.mode === 'tree' ? '0.06' : options.mode === 'tall_grass' || isWheat ? '0.26' : '0.22'};
          vWindGust = gust01 * bendWeight * wStr;
          vTipFactor = tipFactor;
          vFlowerPart = uv.x;
          vWindWorldPos = windWorldPos.xyz;

          vec4 mvPosition = viewMatrix * windWorldPos;
          gl_Position = projectionMatrix * mvPosition;`,
        );

      if (isGrass || isWheat || isWildflower || options.mode === 'kashful') {
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
            uniform vec3 uSunDir;
            uniform float uSunIntensity;
            varying float vWindGust;
            varying float vTipFactor;
            varying float vFlowerPart;
            varying vec3 vWindWorldPos;
            varying vec3 vWindWorldNorm;`,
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
              : isWheat
                ? `#include <color_fragment>
            // Pass 5.2 Golden Wheat: rolling wind-wave amber sheen + warm backlit subsurface glow max(dot(-N, L), 0.0)
            vec3 wheatSunDir = normalize(uSunDir);
            vec3 wheatViewDir = normalize(vWindWorldPos - cameraPosition);
            float wheatSubsurf = max(0.0, dot(-normalize(vWindWorldNorm), wheatSunDir));
            float wheatForward = pow(max(0.0, dot(wheatViewDir, wheatSunDir)), 2.6);
            float earMask = smoothstep(0.35, 0.85, vFlowerPart);
            float wheatGlow = clamp((wheatSubsurf * 0.34 + wheatForward * 0.66) * (0.35 + 0.65 * earMask) * uSunIntensity, 0.0, 0.55);
            vec3 goldenSheen = vec3(0.86, 0.60, 0.14);
            diffuseColor.rgb = mix(diffuseColor.rgb, goldenSheen, clamp(vWindGust * 0.28 + wheatGlow * 0.42, 0.0, 0.52));
            diffuseColor.rgb += vec3(0.28, 0.18, 0.03) * wheatGlow * clamp(vTipFactor, 0.2, 1.0);`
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

  // 4a-ii. Pass 5.2 — Golden Swaying Wheat / Barley Field (ZERO alphaTest, backlit amber subsurface glow!)
  const goldenWheat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ffffff'),
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.0,
    envMapIntensity: 0.14,
    side: THREE.DoubleSide,
  });
  attachWindVertexShader(goldenWheat, { mode: 'wheat', amp: 0.78, freq: 0.060, gustBoost: 1.52 });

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
        alpha *= 0.24 * clamp(uSunIntensity, 0.25, 1.25) * uGodRayOpacity;

        if (alpha < 0.002) discard;
        // Soft atmospheric linear boost so sunlit volumetric shafts stay delicate under AgX tone mapping
        gl_FragColor = vec4(uRayColor * (1.16 * alpha), alpha);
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
    wroughtIronOverhang,
    blackSiltPaddles,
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
    goldenWheat,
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
    riverMaps.normalMap2,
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
    wroughtIronOverhang,
    blackSiltPaddles,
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
    goldenWheat,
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
    updateRiverFlow(dt: number, elapsedSec: number, flowSpeed: number) {
      const clampedSpeed = Math.max(0.15, Math.min(3.5, flowSpeed));
      sharedEnvUniforms.uTime.value = elapsedSec;
      sharedEnvUniforms.uRiverFlowSpeed.value = clampedSpeed;
      sharedEnvUniforms.uRiverPhase.value += dt * clampedSpeed;
      const phase = sharedEnvUniforms.uRiverPhase.value;
      riverMaps.map.offset.x = -phase * 0.52;
      riverMaps.normalMap.offset.x = -phase * 0.74;
      riverMaps.normalMap.offset.y = Math.sin(phase * 0.55) * 0.09;
      riverMaps.roughnessMap.offset.x = -phase * 0.52;
      waterfallTex.offset.y = phase * 1.42;
    },
    updateWind(elapsedSec: number, windStrength: number) {
      sharedEnvUniforms.uTime.value = elapsedSec;
      sharedEnvUniforms.uWindStrength.value = Math.max(0, Math.min(1, windStrength));
    },
    updateSunLighting(
      sunDir: THREE.Vector3,
      sunIntensityNorm: number,
      sunColor?: THREE.Color,
      riverSkyColor?: THREE.Color,
      snowAlpenglow?: THREE.Color,
    ) {
      sharedEnvUniforms.uSunDir.value.copy(sunDir).normalize();
      sharedEnvUniforms.uSunIntensity.value = Math.max(0.1, Math.min(1.25, sunIntensityNorm));
      if (sunColor) sharedEnvUniforms.uSunColor.value.copy(sunColor);
      if (riverSkyColor) sharedEnvUniforms.uRiverSkyColor.value.copy(riverSkyColor);
      if (snowAlpenglow) sharedEnvUniforms.uSnowAlpenglow.value.copy(snowAlpenglow);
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
