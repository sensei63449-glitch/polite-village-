import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import type {
  LocalPbrSlotId,
  LocalPbrSlotState,
  PolyHavenPackStatus,
  TextureSourceMode,
} from '../types/world';
import type { WorldMaterialBank } from './materials';
import type { SkyLightingRig } from './skyLighting';

/**
 * Poly Haven 1K Realism Pack Live Loader + Sandbox-Proof Local PBR & HDRI Override Manager.
 *
 * Strict PC-Safety Guardrails (8GB RAM / Ryzen 5 5600G):
 * 1. Instant Procedural Boot: Scene renders immediately with procedural CanvasTextures;
 *    Poly Haven 1K JPG PBR maps (Diffuse, nor_gl, Rough ONLY — strictly skipping Disp/EXR/2K/4K)
 *    + overcast_soil_puresky 1K HDR load in background with crossOrigin = 'anonymous' and hot-swap seamlessly.
 * 2. Silent Fallback: Any offline, CORS, or CSP failure falls back silently to procedural textures with zero errors.
 * 3. Hard 1024×1024 Cap: Both remote AND locally dropped textures exceeding 1024px are auto-downscaled via
 *    offscreen canvas before GPU upload.
 * 4. Anisotropy <= 4 & Immediate Disposal: Every texture caps anisotropy at <= 4 and immediately calls
 *    .dispose() on replaced GPU textures to prevent VRAM bloat.
 */

const MAX_TEXTURE_DIM = 1024;
const MAX_SAFE_ANISO = 4;

interface MaterialBackup {
  mat: THREE.MeshStandardMaterial;
  map: THREE.Texture | null;
  normalMap: THREE.Texture | null;
  roughnessMap: THREE.Texture | null;
  aoMap: THREE.Texture | null;
  metalnessMap: THREE.Texture | null;
  roughness: number;
  metalness: number;
  normalScaleX: number;
  normalScaleY: number;
  baseRepeatX: number;
  baseRepeatY: number;
}

interface SlotRecord {
  slotId: LocalPbrSlotId;
  label: string;
  polyHavenAssetIds: string[];
  polyHavenAssetLabel: string;
  backups: MaterialBackup[];
  customTextures: THREE.Texture[];
  customMapByKind: Partial<Record<MapKind, THREE.Texture>>;
  loadedMaps: string[];
  uvRepeat: number;
  normalScale: number;
}

interface PolyHavenLoadedAsset {
  assetId: string;
  slotId: LocalPbrSlotId;
  textures: THREE.Texture[];
  perMatMaps: Map<
    THREE.MeshStandardMaterial,
    {
      map: THREE.Texture | null;
      normalMap: THREE.Texture | null;
      roughnessMap: THREE.Texture | null;
    }
  >;
}

export interface LocalPbrLoadSummary {
  appliedSlots: string[];
  hdriName: string | null;
  message: string;
}

export interface LocalAssetManager {
  getSlotStates: () => LocalPbrSlotState[];
  getActiveHdriName: () => string | null;
  getPolyHavenStatus: () => PolyHavenPackStatus;
  setTextureSourceMode: (mode: TextureSourceMode) => void;
  startPolyHavenAutoLoad: () => void;
  applyFilesToSlot: (
    slotId: LocalPbrSlotId,
    files: File[],
  ) => Promise<LocalPbrLoadSummary>;
  loadHdriFile: (file: File) => Promise<string>;
  updateSlotParams: (
    slotId: LocalPbrSlotId,
    uvRepeat: number,
    normalScale: number,
  ) => void;
  resetSlot: (slotId: LocalPbrSlotId) => void;
  resetHdri: () => void;
  dispose: () => void;
}

const SLOT_DEFS: Array<{
  id: LocalPbrSlotId;
  label: string;
  polyHavenIds: string[];
  polyHavenLabel: string;
}> = [
  {
    id: 'cobblestone',
    label: 'Cobblestone',
    polyHavenIds: ['cobblestone_05'],
    polyHavenLabel: 'cobblestone_05',
  },
  {
    id: 'fortressStone',
    label: 'Fortress Stone',
    polyHavenIds: ['castle_wall_slates'],
    polyHavenLabel: 'castle_wall_slates',
  },
  {
    id: 'plaster',
    label: 'Plaster',
    polyHavenIds: ['damaged_plaster'],
    polyHavenLabel: 'damaged_plaster',
  },
  {
    id: 'roofTiles',
    label: 'Roof Tiles',
    polyHavenIds: ['clay_roof_tiles', 'roof_slates_03'],
    polyHavenLabel: 'clay_roof_tiles + roof_slates_03',
  },
  {
    id: 'wood',
    label: 'Wood',
    polyHavenIds: ['wood_planks'],
    polyHavenLabel: 'wood_planks',
  },
  {
    id: 'ground',
    label: 'Ground',
    polyHavenIds: ['leafy_grass', 'brown_mud_leaves_01'],
    polyHavenLabel: 'leafy_grass + brown_mud_leaves_01',
  },
  {
    id: 'treeBark',
    label: 'Tree Bark',
    polyHavenIds: ['pine_bark'],
    polyHavenLabel: 'pine_bark',
  },
  {
    id: 'canyonCliff',
    label: 'Canyon Cliff',
    polyHavenIds: ['mossy_rock'],
    polyHavenLabel: 'mossy_rock',
  },
];

const POLY_HAVEN_TEXTURE_ASSETS: Array<{
  assetId: string;
  slotId: LocalPbrSlotId;
}> = [
  { assetId: 'cobblestone_05', slotId: 'cobblestone' },
  { assetId: 'castle_wall_slates', slotId: 'fortressStone' },
  { assetId: 'damaged_plaster', slotId: 'plaster' },
  { assetId: 'clay_roof_tiles', slotId: 'roofTiles' },
  { assetId: 'roof_slates_03', slotId: 'roofTiles' },
  { assetId: 'pine_bark', slotId: 'treeBark' },
  { assetId: 'wood_planks', slotId: 'wood' },
  { assetId: 'leafy_grass', slotId: 'ground' },
  { assetId: 'brown_mud_leaves_01', slotId: 'ground' },
  { assetId: 'mossy_rock', slotId: 'canyonCliff' },
];

const POLY_HAVEN_HDRI_ID = 'kloofendal_48d_partly_cloudy_puresky';

type MapKind = 'albedo' | 'normal' | 'roughness' | 'ao' | 'metalness' | 'arm';

function classifyTextureFile(filename: string): MapKind {
  const lower = filename.toLowerCase();
  if (/(^|[_\-.])(arm|orm|occlusionroughnessmetallic)([_\-.]|$)/.test(lower)) {
    return 'arm';
  }
  if (/(nor|normal|nrm|bump|disp)/.test(lower)) {
    return 'normal';
  }
  if (/(rough|rgh|gloss)/.test(lower)) {
    return 'roughness';
  }
  if (/(^|[_\-.])(ao|ambient|occ|occlusion)([_\-.]|$)/.test(lower)) {
    return 'ao';
  }
  if (/(metal|met|metallic)/.test(lower)) {
    return 'metalness';
  }
  return 'albedo';
}

/**
 * Enforces hard <= 1024×1024 GPU texture limit (auto-downscales larger images via offscreen canvas)
 * and caps anisotropy strictly at <= 4 for 8GB RAM / Ryzen 5 5600G safety.
 */
function buildCappedTextureFromImage(
  img: HTMLImageElement,
  colorSpace: THREE.ColorSpace,
  safeAniso: number,
  repeatX: number,
  repeatY: number,
): THREE.Texture {
  const srcW = img.naturalWidth || img.width || 512;
  const srcH = img.naturalHeight || img.height || 512;

  let tex: THREE.Texture;
  if (srcW > MAX_TEXTURE_DIM || srcH > MAX_TEXTURE_DIM) {
    const scale = MAX_TEXTURE_DIM / Math.max(srcW, srcH);
    const dstW = Math.max(64, Math.round(srcW * scale));
    const dstH = Math.max(64, Math.round(srcH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = dstW;
    canvas.height = dstH;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, dstW, dstH);
    }
    tex = new THREE.CanvasTexture(canvas);
  } else {
    tex = new THREE.Texture(img);
  }

  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = Math.min(MAX_SAFE_ANISO, safeAniso);
  tex.userData.maxDimensionCapped = true;
  tex.needsUpdate = true;
  return tex;
}

function loadHtmlImage(url: string, anonymousCors: boolean): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (anonymousCors) {
      img.crossOrigin = 'anonymous';
    }
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image load failed'));
    img.src = url;
  });
}

async function loadCappedImageFromFile(
  file: File,
  colorSpace: THREE.ColorSpace,
  safeAniso: number,
  repeat: number,
): Promise<THREE.Texture> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadHtmlImage(objectUrl, false);
    return buildCappedTextureFromImage(img, colorSpace, safeAniso, repeat, repeat);
  } catch {
    throw new Error(`Could not decode texture image "${file.name}".`);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function extractPolyHaven1kJpgUrl(
  filesJson: Record<string, unknown>,
  keys: string[],
): string | null {
  const lowerMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(filesJson)) {
    lowerMap.set(k.toLowerCase(), v);
  }
  for (const candidate of keys) {
    const entry = lowerMap.get(candidate.toLowerCase()) as
      | Record<string, unknown>
      | undefined;
    if (!entry || typeof entry !== 'object') continue;
    const res1k = entry['1k'] as Record<string, unknown> | undefined;
    if (!res1k || typeof res1k !== 'object') continue;
    const jpg = res1k['jpg'] as Record<string, unknown> | undefined;
    if (jpg && typeof jpg.url === 'string' && /\.jpe?g(\?|$)/i.test(jpg.url)) {
      return jpg.url;
    }
    if (typeof res1k.url === 'string' && /\.jpe?g(\?|$)/i.test(res1k.url)) {
      return res1k.url;
    }
  }
  return null;
}

function extractPolyHaven1kHdriUrl(filesJson: Record<string, unknown>): string | null {
  const hdri = filesJson['hdri'] as Record<string, unknown> | undefined;
  if (!hdri || typeof hdri !== 'object') return null;
  const res1k = hdri['1k'] as Record<string, unknown> | undefined;
  if (!res1k || typeof res1k !== 'object') return null;
  const hdrObj = res1k['hdr'] as Record<string, unknown> | undefined;
  if (hdrObj && typeof hdrObj.url === 'string' && /\.hdr(\?|$)/i.test(hdrObj.url)) {
    return hdrObj.url;
  }
  if (typeof res1k.url === 'string' && /\.hdr(\?|$)/i.test(res1k.url)) {
    return res1k.url;
  }
  return null;
}

async function resolvePolyHavenTextureUrls(assetId: string): Promise<{
  diff: string;
  norGl: string;
  rough: string;
}> {
  // Direct 1K JPG CDN fallback paths (strictly skipping Displacement/EXR/2K/4K!)
  const directFallback = {
    diff: `https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/${assetId}/${assetId}_diff_1k.jpg`,
    norGl: `https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/${assetId}/${assetId}_nor_gl_1k.jpg`,
    rough: `https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/${assetId}/${assetId}_rough_1k.jpg`,
  };

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 7000);
    const resp = await fetch(`https://api.polyhaven.com/files/${assetId}`, {
      mode: 'cors',
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    if (!resp.ok) return directFallback;
    const json = (await resp.json()) as Record<string, unknown>;
    return {
      diff:
        extractPolyHaven1kJpgUrl(json, ['Diffuse', 'diffuse', 'col']) ??
        directFallback.diff,
      norGl:
        extractPolyHaven1kJpgUrl(json, ['nor_gl', 'NormalGL']) ??
        directFallback.norGl,
      rough:
        extractPolyHaven1kJpgUrl(json, ['Rough', 'rough', 'roughness']) ??
        directFallback.rough,
    };
  } catch {
    return directFallback;
  }
}

async function resolvePolyHavenHdriUrl(assetId: string): Promise<string> {
  const directFallback = `https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/${assetId}_1k.hdr`;
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 7000);
    const resp = await fetch(`https://api.polyhaven.com/files/${assetId}`, {
      mode: 'cors',
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    if (!resp.ok) return directFallback;
    const json = (await resp.json()) as Record<string, unknown>;
    return extractPolyHaven1kHdriUrl(json) ?? directFallback;
  } catch {
    return directFallback;
  }
}

/**
 * Computes clean real-world tiling repeats for each target material when Poly Haven 1K maps swap in,
 * so roads, 1.6km terrain, 30m fortress walls, and 2-story facades all stay crisp and proportional.
 */
function getPolyHavenRepeatForMaterial(
  materials: WorldMaterialBank,
  mat: THREE.MeshStandardMaterial,
  backup: MaterialBackup | undefined,
): [number, number] {
  if (mat === materials.terrain) return [68, 68];
  if (mat === materials.approachRoad) return [2, 82];
  if (mat === materials.exitRoad) return [2, 155];
  if (mat === materials.courtyardCobble) return [32, 32];
  if (mat === materials.marketConcentricPaver) return [16, 16];
  if (mat === materials.streetCobbleRoad) return [2.2, 2.2];
  if (mat === materials.fortressStone) return [8, 3.0];
  if (mat === materials.fortressStoneDark) return [3, 3.5];
  if (mat === materials.housePlinthStone) return [2, 2];
  if (mat === materials.limestoneCliff) return [3, 3];
  if (mat === materials.pineBark || mat === materials.birchBark) return [1.5, 3.2];
  if (
    mat === materials.roofTerra ||
    mat === materials.roofTerraWeathered ||
    mat === materials.roofSlateDark ||
    mat === materials.roofSlateWeathered
  ) {
    return [2.4, 2.4];
  }
  if (
    mat === materials.weatheredTimber ||
    mat === materials.houseTimberDark ||
    mat === materials.barrelOak ||
    mat === materials.shutterWood ||
    mat === materials.innFloorWood
  ) {
    return [2, 2];
  }
  return [
    Math.max(1, backup?.baseRepeatX ?? 1.5),
    Math.max(1, backup?.baseRepeatY ?? 1.5),
  ];
}

export function createLocalAssetManager(
  renderer: THREE.WebGLRenderer,
  materials: WorldMaterialBank,
  skyRig: SkyLightingRig,
  onStatusChange?: () => void,
): LocalAssetManager {
  const safeAniso = Math.min(
    MAX_SAFE_ANISO,
    renderer.capabilities.getMaxAnisotropy(),
  );
  const hdrLoader = new HDRLoader();
  hdrLoader.setCrossOrigin('anonymous');

  const slots = new Map<LocalPbrSlotId, SlotRecord>();
  const backupByMat = new Map<THREE.MeshStandardMaterial, MaterialBackup>();
  const polyHavenAssets = new Map<string, PolyHavenLoadedAsset>();

  let textureSourceMode: TextureSourceMode = 'polyhaven';
  let activeHdriName: string | null = null;
  let polyHavenHdriLoaded = false;
  let polyHavenLoading = false;
  let polyHavenFailedSilent = 0;
  let loadGeneration = 0;
  let disposed = false;

  for (const def of SLOT_DEFS) {
    const mats = materials.getPbrSlotMaterials(def.id);
    const backups: MaterialBackup[] = mats.map((mat) => {
      const b: MaterialBackup = {
        mat,
        map: mat.map,
        normalMap: mat.normalMap,
        roughnessMap: mat.roughnessMap,
        aoMap: mat.aoMap,
        metalnessMap: mat.metalnessMap,
        roughness: mat.roughness,
        metalness: mat.metalness,
        normalScaleX: mat.normalScale?.x ?? 1,
        normalScaleY: mat.normalScale?.y ?? 1,
        baseRepeatX: mat.map?.repeat.x ?? 2,
        baseRepeatY: mat.map?.repeat.y ?? 2,
      };
      backupByMat.set(mat, b);
      return b;
    });

    const firstBackup = backups[0];
    slots.set(def.id, {
      slotId: def.id,
      label: def.label,
      polyHavenAssetIds: def.polyHavenIds,
      polyHavenAssetLabel: def.polyHavenLabel,
      backups,
      customTextures: [],
      customMapByKind: {},
      loadedMaps: [],
      uvRepeat: Math.max(1, Math.min(12, Math.round(firstBackup?.baseRepeatX ?? 2))),
      normalScale: Number((firstBackup?.normalScaleX ?? 1.0).toFixed(2)),
    });
  }

  function applyResolvedStateToMaterial(slot: SlotRecord, b: MaterialBackup): void {
    const mat = b.mat;
    // 1. Start from procedural baseline
    mat.map = b.map;
    mat.normalMap = b.normalMap;
    mat.roughnessMap = b.roughnessMap;
    mat.aoMap = b.aoMap;
    mat.metalnessMap = b.metalnessMap;
    mat.roughness = b.roughness;
    mat.metalness = b.metalness;
    mat.normalScale.set(b.normalScaleX, b.normalScaleY);

    // 2. Layer Poly Haven 1K pack if mode === 'polyhaven' and asset is loaded
    if (textureSourceMode === 'polyhaven') {
      for (const phId of slot.polyHavenAssetIds) {
        const ph = polyHavenAssets.get(phId);
        const perMat = ph?.perMatMaps.get(mat);
        if (perMat) {
          if (perMat.map) mat.map = perMat.map;
          if (perMat.normalMap) {
            mat.normalMap = perMat.normalMap;
            mat.normalScale.set(slot.normalScale, slot.normalScale);
          }
          if (perMat.roughnessMap) {
            mat.roughnessMap = perMat.roughnessMap;
            mat.roughness = 1.0;
          }
        }
      }
    }

    // 3. Layer local user drag-and-drop overrides on top (highest priority)
    const custom = slot.customMapByKind;
    if (custom.albedo) mat.map = custom.albedo;
    if (custom.normal) {
      mat.normalMap = custom.normal;
      mat.normalScale.set(slot.normalScale, slot.normalScale);
    }
    if (custom.roughness) {
      mat.roughnessMap = custom.roughness;
      mat.roughness = 1.0;
    }
    if (custom.ao) {
      mat.aoMap = custom.ao;
      mat.aoMapIntensity = 0.75;
    }
    if (custom.metalness) {
      mat.metalnessMap = custom.metalness;
      mat.metalness = 1.0;
    }
    if (custom.arm) {
      mat.aoMap = custom.arm;
      mat.roughnessMap = custom.arm;
      mat.metalnessMap = custom.arm;
      mat.roughness = 1.0;
    }

    // Rule #8: ALWAYS flag material.needsUpdate = true when reassigning PBR slots!
    mat.needsUpdate = true;
  }

  function applyResolvedStateToSlot(slotId: LocalPbrSlotId): void {
    const rec = slots.get(slotId);
    if (!rec) return;
    for (const b of rec.backups) {
      applyResolvedStateToMaterial(rec, b);
    }
  }

  function disposePolyHavenGpuCache(): void {
    for (const asset of polyHavenAssets.values()) {
      for (const tex of asset.textures) {
        tex.dispose();
      }
    }
    polyHavenAssets.clear();
    polyHavenHdriLoaded = false;
    skyRig.clearPolyHavenHdri();
  }

  async function loadSinglePolyHavenTextureAsset(
    assetId: string,
    slotId: LocalPbrSlotId,
    gen: number,
  ): Promise<boolean> {
    if (disposed || gen !== loadGeneration || textureSourceMode !== 'polyhaven') {
      return false;
    }
    if (polyHavenAssets.has(assetId)) return true;

    const targetMats = materials.getPolyHavenTargetMaterials(assetId);
    if (targetMats.length === 0) return false;

    try {
      const urls = await resolvePolyHavenTextureUrls(assetId);
      if (disposed || gen !== loadGeneration || textureSourceMode !== 'polyhaven') {
        return false;
      }

      const [diffImg, norImg, roughImg] = await Promise.all([
        loadHtmlImage(urls.diff, true).catch(() => null),
        loadHtmlImage(urls.norGl, true).catch(() => null),
        loadHtmlImage(urls.rough, true).catch(() => null),
      ]);

      if (disposed || gen !== loadGeneration || textureSourceMode !== 'polyhaven') {
        return false;
      }
      if (!diffImg && !norImg && !roughImg) {
        return false;
      }

      const createdTextures: THREE.Texture[] = [];
      const perMatMaps = new Map<
        THREE.MeshStandardMaterial,
        {
          map: THREE.Texture | null;
          normalMap: THREE.Texture | null;
          roughnessMap: THREE.Texture | null;
        }
      >();

      // Build ONE base capped texture per map kind, then lightweight .clone() per repeat group
      // so the underlying decoded image is shared (zero duplicate image decode in RAM!)
      const baseDiff = diffImg
        ? buildCappedTextureFromImage(diffImg, THREE.SRGBColorSpace, safeAniso, 1, 1)
        : null;
      const baseNor = norImg
        ? buildCappedTextureFromImage(norImg, THREE.NoColorSpace, safeAniso, 1, 1)
        : null;
      const baseRough = roughImg
        ? buildCappedTextureFromImage(roughImg, THREE.NoColorSpace, safeAniso, 1, 1)
        : null;

      if (baseDiff) createdTextures.push(baseDiff);
      if (baseNor) createdTextures.push(baseNor);
      if (baseRough) createdTextures.push(baseRough);

      const cloneWithRepeat = (
        base: THREE.Texture | null,
        rx: number,
        ry: number,
        isFirst: boolean,
      ): THREE.Texture | null => {
        if (!base) return null;
        if (isFirst) {
          base.repeat.set(rx, ry);
          base.needsUpdate = true;
          return base;
        }
        const cl = base.clone();
        cl.repeat.set(rx, ry);
        cl.anisotropy = Math.min(MAX_SAFE_ANISO, safeAniso);
        cl.userData.maxDimensionCapped = true;
        cl.needsUpdate = true;
        createdTextures.push(cl);
        return cl;
      };

      targetMats.forEach((mat, idx) => {
        const b = backupByMat.get(mat);
        const [rx, ry] = getPolyHavenRepeatForMaterial(materials, mat, b);
        perMatMaps.set(mat, {
          map: cloneWithRepeat(baseDiff, rx, ry, idx === 0),
          normalMap: cloneWithRepeat(baseNor, rx, ry, idx === 0),
          roughnessMap: cloneWithRepeat(baseRough, rx, ry, idx === 0),
        });
      });

      polyHavenAssets.set(assetId, {
        assetId,
        slotId,
        textures: createdTextures,
        perMatMaps,
      });

      applyResolvedStateToSlot(slotId);
      onStatusChange?.();
      return true;
    } catch {
      // Silent fallback to procedural textures on offline/CORS/CSP error
      return false;
    }
  }

  async function loadPolyHavenSunlitHdri(gen: number): Promise<boolean> {
    if (disposed || gen !== loadGeneration || textureSourceMode !== 'polyhaven') {
      return false;
    }
    if (polyHavenHdriLoaded) return true;
    try {
      const hdrUrl = await resolvePolyHavenHdriUrl(POLY_HAVEN_HDRI_ID);
      if (disposed || gen !== loadGeneration || textureSourceMode !== 'polyhaven') {
        return false;
      }
      const hdrTex = await hdrLoader.loadAsync(hdrUrl);
      if (disposed || gen !== loadGeneration || textureSourceMode !== 'polyhaven') {
        hdrTex.dispose();
        return false;
      }
      hdrTex.mapping = THREE.EquirectangularReflectionMapping;
      skyRig.applyPolyHavenHdri(hdrTex);
      polyHavenHdriLoaded = true;
      onStatusChange?.();
      return true;
    } catch {
      // Silent fallback to procedural sunlit PMREM sky
      return false;
    }
  }

  function startPolyHavenAutoLoad(): void {
    if (disposed || textureSourceMode !== 'polyhaven') return;
    if (
      polyHavenAssets.size === POLY_HAVEN_TEXTURE_ASSETS.length &&
      polyHavenHdriLoaded
    ) {
      return;
    }

    const gen = ++loadGeneration;
    polyHavenLoading = true;
    polyHavenFailedSilent = 0;
    onStatusChange?.();

    // Load gently in small batches of 2 so startup FPS & RAM stay smooth on Ryzen 5 5600G
    void (async () => {
      const queue = [...POLY_HAVEN_TEXTURE_ASSETS];
      const concurrency = 2;
      const worker = async () => {
        while (queue.length > 0 && !disposed && gen === loadGeneration) {
          const item = queue.shift();
          if (!item) break;
          const ok = await loadSinglePolyHavenTextureAsset(
            item.assetId,
            item.slotId,
            gen,
          );
          if (!ok && gen === loadGeneration) {
            polyHavenFailedSilent++;
          }
        }
      };

      await Promise.all(Array.from({ length: concurrency }, () => worker()));

      if (!disposed && gen === loadGeneration && textureSourceMode === 'polyhaven') {
        const hdrOk = await loadPolyHavenSunlitHdri(gen);
        if (!hdrOk && gen === loadGeneration) {
          polyHavenFailedSilent++;
        }
      }

      if (!disposed && gen === loadGeneration) {
        polyHavenLoading = false;
        onStatusChange?.();
      }
    })();
  }

  function setTextureSourceMode(mode: TextureSourceMode): void {
    if (textureSourceMode === mode) return;
    textureSourceMode = mode;
    loadGeneration++;

    if (mode === 'procedural') {
      polyHavenLoading = false;
      // Immediately revert all slots (preserving any local drag-and-drop overrides)
      for (const def of SLOT_DEFS) {
        applyResolvedStateToSlot(def.id);
      }
      // Immediately dispose Poly Haven GPU textures to reclaim VRAM on 8GB RAM systems!
      disposePolyHavenGpuCache();
      onStatusChange?.();
    } else {
      for (const def of SLOT_DEFS) {
        applyResolvedStateToSlot(def.id);
      }
      startPolyHavenAutoLoad();
    }
  }

  function getPolyHavenStatus(): PolyHavenPackStatus {
    return {
      mode: textureSourceMode,
      loading: polyHavenLoading,
      loadedCount: polyHavenAssets.size + (polyHavenHdriLoaded ? 1 : 0),
      totalCount: POLY_HAVEN_TEXTURE_ASSETS.length + 1,
      hdriLoaded: polyHavenHdriLoaded,
      failedSilentCount: polyHavenFailedSilent,
    };
  }

  function getSlotStates(): LocalPbrSlotState[] {
    return SLOT_DEFS.map((def) => {
      const rec = slots.get(def.id)!;
      const phLoaded =
        textureSourceMode === 'polyhaven' &&
        rec.polyHavenAssetIds.some((id) => polyHavenAssets.has(id));
      return {
        slotId: rec.slotId,
        label: rec.label,
        loadedMaps: [...rec.loadedMaps],
        uvRepeat: rec.uvRepeat,
        normalScale: rec.normalScale,
        hasCustom: rec.customTextures.length > 0,
        polyHavenLoaded: phLoaded,
        polyHavenAssetLabel: rec.polyHavenAssetLabel,
      };
    });
  }

  async function loadHdriFile(file: File): Promise<string> {
    const objectUrl = URL.createObjectURL(file);
    try {
      const hdrTexture = await hdrLoader.loadAsync(objectUrl);
      hdrTexture.mapping = THREE.EquirectangularReflectionMapping;
      skyRig.applyCustomHdri(hdrTexture);
      activeHdriName = file.name;
      onStatusChange?.();
      return file.name;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  async function applyFilesToSlot(
    slotId: LocalPbrSlotId,
    files: File[],
  ): Promise<LocalPbrLoadSummary> {
    const rec = slots.get(slotId);
    if (!rec) {
      throw new Error(`Unknown material slot "${slotId}".`);
    }

    const hdrFiles = files.filter((f) => /\.hdr$/i.test(f.name));
    const imgFiles = files.filter((f) => /\.(png|jpe?g|webp)$/i.test(f.name));

    let hdriName: string | null = null;
    if (hdrFiles.length > 0) {
      hdriName = await loadHdriFile(hdrFiles[0]);
    }

    const appliedKinds: string[] = [];
    for (const file of imgFiles) {
      const kind = classifyTextureFile(file.name);
      const colorSpace =
        kind === 'albedo' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      const tex = await loadCappedImageFromFile(
        file,
        colorSpace,
        safeAniso,
        rec.uvRepeat,
      );

      // Immediately dispose any previously dropped custom texture for this exact map kind!
      const prevCustom = rec.customMapByKind[kind];
      if (prevCustom) {
        const idx = rec.customTextures.indexOf(prevCustom);
        if (idx >= 0) rec.customTextures.splice(idx, 1);
        prevCustom.dispose();
      }
      rec.customMapByKind[kind] = tex;
      rec.customTextures.push(tex);

      const tagPrefix = `${kind.toUpperCase()} (`;
      rec.loadedMaps = rec.loadedMaps.filter((m) => !m.startsWith(tagPrefix));
      rec.loadedMaps.push(`${kind.toUpperCase()} (${file.name})`);
      appliedKinds.push(kind);
    }

    if (appliedKinds.length > 0) {
      applyResolvedStateToSlot(slotId);
    }

    if (appliedKinds.length === 0 && !hdriName) {
      throw new Error(
        'Drop .png/.jpg/.webp PBR maps (albedo, normal, roughness) or a .hdr sky file.',
      );
    }

    const parts: string[] = [];
    if (appliedKinds.length > 0) {
      parts.push(`Applied ${appliedKinds.join(', ')} to ${rec.label} (<=1024px)`);
    }
    if (hdriName) {
      parts.push(`Loaded HDRI sky "${hdriName}"`);
    }

    onStatusChange?.();
    return {
      appliedSlots: appliedKinds,
      hdriName,
      message: parts.join(' · '),
    };
  }

  function updateSlotParams(
    slotId: LocalPbrSlotId,
    uvRepeat: number,
    normalScale: number,
  ): void {
    const rec = slots.get(slotId);
    if (!rec) return;
    rec.uvRepeat = Math.max(0.5, Math.min(24, uvRepeat));
    rec.normalScale = Math.max(0, Math.min(2.5, normalScale));

    for (const tex of rec.customTextures) {
      tex.repeat.set(rec.uvRepeat, rec.uvRepeat);
      tex.needsUpdate = true;
    }

    for (const b of rec.backups) {
      const mat = b.mat;
      if (rec.customTextures.length === 0) {
        // Scale active texture repeat gently relative to baseline when adjusting slider
        const scaleRatio =
          rec.uvRepeat / Math.max(1, Math.round(rec.backups[0]?.baseRepeatX ?? 2));
        if (textureSourceMode === 'polyhaven') {
          const [phRx, phRy] = getPolyHavenRepeatForMaterial(materials, mat, b);
          const nextX = phRx * scaleRatio;
          const nextY = phRy * scaleRatio;
          if (mat.map) {
            mat.map.repeat.set(nextX, nextY);
            mat.map.needsUpdate = true;
          }
          if (mat.normalMap) {
            mat.normalMap.repeat.set(nextX, nextY);
            mat.normalMap.needsUpdate = true;
          }
          if (mat.roughnessMap) {
            mat.roughnessMap.repeat.set(nextX, nextY);
            mat.roughnessMap.needsUpdate = true;
          }
        } else if (mat.map) {
          mat.map.repeat.set(b.baseRepeatX * scaleRatio, b.baseRepeatY * scaleRatio);
          mat.map.needsUpdate = true;
          if (mat.normalMap) {
            mat.normalMap.repeat.set(
              b.baseRepeatX * scaleRatio,
              b.baseRepeatY * scaleRatio,
            );
            mat.normalMap.needsUpdate = true;
          }
          if (mat.roughnessMap) {
            mat.roughnessMap.repeat.set(
              b.baseRepeatX * scaleRatio,
              b.baseRepeatY * scaleRatio,
            );
            mat.roughnessMap.needsUpdate = true;
          }
        }
      }
      mat.normalScale.set(rec.normalScale, rec.normalScale);
      mat.needsUpdate = true;
    }
  }

  function resetSlot(slotId: LocalPbrSlotId): void {
    const rec = slots.get(slotId);
    if (!rec) return;
    for (const tex of rec.customTextures) {
      tex.dispose();
    }
    rec.customTextures.length = 0;
    rec.customMapByKind = {};
    rec.loadedMaps.length = 0;
    const first = rec.backups[0];
    rec.uvRepeat = Math.max(1, Math.min(12, Math.round(first?.baseRepeatX ?? 2)));
    rec.normalScale = Number((first?.normalScaleX ?? 1.0).toFixed(2));

    for (const b of rec.backups) {
      if (b.map) {
        b.map.repeat.set(b.baseRepeatX, b.baseRepeatY);
        b.map.needsUpdate = true;
      }
      if (b.normalMap) {
        b.normalMap.repeat.set(b.baseRepeatX, b.baseRepeatY);
        b.normalMap.needsUpdate = true;
      }
      if (b.roughnessMap) {
        b.roughnessMap.repeat.set(b.baseRepeatX, b.baseRepeatY);
        b.roughnessMap.needsUpdate = true;
      }
      applyResolvedStateToMaterial(rec, b);
    }
    onStatusChange?.();
  }

  function resetHdri(): void {
    skyRig.clearCustomHdri();
    activeHdriName = null;
    onStatusChange?.();
  }

  function dispose(): void {
    disposed = true;
    loadGeneration++;
    disposePolyHavenGpuCache();
    for (const rec of slots.values()) {
      for (const tex of rec.customTextures) {
        tex.dispose();
      }
      rec.customTextures.length = 0;
      rec.customMapByKind = {};
    }
  }

  return {
    getSlotStates,
    getActiveHdriName: () => activeHdriName,
    getPolyHavenStatus,
    setTextureSourceMode,
    startPolyHavenAutoLoad,
    applyFilesToSlot,
    loadHdriFile,
    updateSlotParams,
    resetSlot,
    resetHdri,
    dispose,
  };
}
