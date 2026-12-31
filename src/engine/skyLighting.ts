import * as THREE from 'three';
import type { TimeOfDayPreset } from '../types/world';

/**
 * Unified Procedural Sky Dome + PMREM IBL + Camera-Following Texel-Snapped Shadows.
 * Drives scene.background, diffuse sky fill, and glossy puddle reflections from ONE sky dome.
 */

interface MoodConfig {
  zenithColor: number;
  horizonColor: number;
  groundColor: number;
  cloudColor: number;
  cloudCover: number;
  sunDir: [number, number, number];
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  fogColor: number;
  fogDensity: number;
  exposure: number;
  lanternIntensity: number;
  emissiveIntensity: number;
  windowWarmIntensity: number;
  gaslampHaloOpacity: number;
  riverSkyColor: number;
  snowAlpenglow: number;
  moonMode: number;
  redEyeMix: number;
}

/**
 * Locked v3 6-Preset Lighting Suite (r188 normalized HemisphereLight intensities):
 * - sunset    : ~7.58 deg West (-X) arrival sun casting long warm shadows into the West Gate
 * - night_1   : Deep cool blue-indigo first-night curfew with warm 2800K gaslamps
 * - day       : Crisp sunlit highland daylight with balanced cool sky fill
 * - full_moon : Massive pale Full Moon low behind the 30m South Wall (+Z), cold silver rim into Room 101's square
 * - red_eye   : uRedEyeMix obsidian/crimson supernatural sky, rim light & fog override (never gray)
 * - dawn      : ~8.0 deg golden East (+X) sunrise straight ahead down the East Sunrise Highway
 */
export const MOOD_PRESETS: Record<TimeOfDayPreset, MoodConfig> = {
  sunset: {
    zenithColor: 0x2b3454,
    horizonColor: 0xdf884f,
    groundColor: 0x28201e,
    cloudColor: 0xf4ae72,
    cloudCover: 0.58,
    // ~7.58 deg elevation strictly West (-X) for Pino's West Approach sunset arrival
    sunDir: [-0.9911, 0.1319, 0.014],
    sunColor: 0xffa04a,
    sunIntensity: 2.55,
    hemiSky: 0x737698,
    hemiGround: 0x332722,
    hemiIntensity: 0.52,
    fogColor: 0xb67e62,
    fogDensity: 0.00056,
    exposure: 1.03,
    lanternIntensity: 30,
    emissiveIntensity: 3.4,
    windowWarmIntensity: 1.15,
    gaslampHaloOpacity: 0.48,
    riverSkyColor: 0x2c2020,
    snowAlpenglow: 0xffb286,
    moonMode: 0.0,
    redEyeMix: 0.0,
  },
  night_1: {
    zenithColor: 0x091020,
    horizonColor: 0x162238,
    groundColor: 0x090c14,
    cloudColor: 0x283854,
    cloudCover: 0.52,
    sunDir: [-0.32, 0.42, 0.85],
    sunColor: 0x8eaad6,
    sunIntensity: 0.82,
    hemiSky: 0x243452,
    hemiGround: 0x0e1118,
    hemiIntensity: 0.30,
    fogColor: 0x121b2b,
    fogDensity: 0.00135,
    exposure: 0.96,
    lanternIntensity: 42,
    emissiveIntensity: 4.1,
    windowWarmIntensity: 1.25,
    gaslampHaloOpacity: 0.64,
    riverSkyColor: 0x141f30,
    snowAlpenglow: 0x7f9bc4,
    moonMode: 0.0,
    redEyeMix: 0.0,
  },
  day: {
    zenithColor: 0x3866a8,
    horizonColor: 0xb8cde0,
    groundColor: 0x3d3b32,
    cloudColor: 0xf4f6f8,
    cloudCover: 0.38,
    sunDir: [-0.48, 0.78, -0.40],
    sunColor: 0xfff0d8,
    sunIntensity: 2.65,
    hemiSky: 0x8cb4dc,
    hemiGround: 0x443d32,
    hemiIntensity: 0.62,
    fogColor: 0xb4c6d8,
    fogDensity: 0.00038,
    exposure: 1.02,
    lanternIntensity: 6,
    emissiveIntensity: 1.4,
    windowWarmIntensity: 0.18,
    gaslampHaloOpacity: 0.10,
    riverSkyColor: 0x3a4c5e,
    snowAlpenglow: 0xf2f6fa,
    moonMode: 0.0,
    redEyeMix: 0.0,
  },
  full_moon: {
    zenithColor: 0x080e1a,
    horizonColor: 0x1a263c,
    groundColor: 0x080a10,
    cloudColor: 0x384b68,
    cloudCover: 0.46,
    // Massive pale Full Moon hovering low behind the 30m South Wall (+Z), raking cold silver rim into Room 101's square
    sunDir: [0.06, 0.235, 0.970],
    sunColor: 0xc2d8f8,
    sunIntensity: 1.38,
    hemiSky: 0x2c3f62,
    hemiGround: 0x0d1018,
    hemiIntensity: 0.34,
    fogColor: 0x151f30,
    fogDensity: 0.00145,
    exposure: 0.98,
    lanternIntensity: 44,
    emissiveIntensity: 4.2,
    windowWarmIntensity: 0.65,
    gaslampHaloOpacity: 0.66,
    riverSkyColor: 0x1b283c,
    snowAlpenglow: 0x9ab8df,
    moonMode: 1.0,
    redEyeMix: 0.0,
  },
  red_eye: {
    zenithColor: 0x060408,
    horizonColor: 0x5c0e14,
    groundColor: 0x080507,
    cloudColor: 0x7e1820,
    cloudCover: 0.72,
    // Supernatural crimson eye hovering high-south behind the fortress walls
    sunDir: [0.04, 0.28, 0.959],
    sunColor: 0xd83238,
    sunIntensity: 1.45,
    hemiSky: 0x3b1218,
    hemiGround: 0x0b0709,
    hemiIntensity: 0.28,
    fogColor: 0x2b0a0e,
    fogDensity: 0.00185,
    exposure: 0.96,
    lanternIntensity: 36,
    emissiveIntensity: 4.4,
    windowWarmIntensity: 0.35,
    gaslampHaloOpacity: 0.72,
    riverSkyColor: 0x28090c,
    snowAlpenglow: 0xa62a30,
    moonMode: 0.0,
    redEyeMix: 1.0,
  },
  dawn: {
    zenithColor: 0x2f4e7a,
    horizonColor: 0xf0ae6e,
    groundColor: 0x2d2b24,
    cloudColor: 0xffe0b2,
    cloudCover: 0.44,
    // ~8.0 deg golden East (+X) sunrise straight ahead on the East Sunrise Highway
    sunDir: [0.9902, 0.1392, 0.012],
    sunColor: 0xffc06a,
    sunIntensity: 2.68,
    hemiSky: 0x7ca2cf,
    hemiGround: 0x362d24,
    hemiIntensity: 0.56,
    fogColor: 0xd5a37e,
    fogDensity: 0.00048,
    exposure: 1.04,
    lanternIntensity: 16,
    emissiveIntensity: 2.2,
    windowWarmIntensity: 0.48,
    gaslampHaloOpacity: 0.26,
    riverSkyColor: 0x342924,
    snowAlpenglow: 0xffd2a4,
    moonMode: 0.0,
    redEyeMix: 0.0,
  },
};

export function getMoodSunDir(preset: TimeOfDayPreset): [number, number, number] {
  return [...MOOD_PRESETS[preset].sunDir];
}

export function getMoodPresetConfig(preset: TimeOfDayPreset): MoodConfig {
  return { ...MOOD_PRESETS[preset], sunDir: [...MOOD_PRESETS[preset].sunDir] };
}

const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uZenithColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uGroundColor;
  uniform vec3 uCloudColor;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uCloudCover;
  uniform float uMoonMode;
  uniform float uRedEyeMix;
  varying vec3 vWorldDir;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 5; i++) {
      v += a * noise(p);
      p = rot * p * 2.05;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float y = dir.y;

    vec3 baseSky;
    if (y >= 0.0) {
      float t = pow(clamp(y, 0.0, 1.0), 0.52);
      baseSky = mix(uHorizonColor, uZenithColor, t);
    } else {
      float t = pow(clamp(-y, 0.0, 1.0), 0.45);
      baseSky = mix(uHorizonColor * 0.85, uGroundColor, t);
    }

    // Layered procedural clouds
    if (y > 0.005) {
      vec2 cloudUV = dir.xz / (y + 0.22) * 1.15;
      float c1 = fbm(cloudUV + vec2(2.4, -1.7));
      float c2 = fbm(cloudUV * 2.3 + vec2(-3.1, 4.2));
      float cloudField = clamp((c1 * 0.68 + c2 * 0.32), 0.0, 1.0);
      float horizonFade = smoothstep(0.01, 0.22, y);
      float clearSkyMode = 1.0 - smoothstep(0.45, 0.85, uCloudCover);
      float puffMask = smoothstep(0.46, 0.72, cloudField);
      vec3 puffShade = mix(uHorizonColor * 0.92, uCloudColor, smoothstep(0.48, 0.76, cloudField));
      vec3 deckShade = mix(uZenithColor * 0.78, uCloudColor, smoothstep(0.32, 0.78, cloudField));
      vec3 cloudShade = mix(deckShade, puffShade, clearSkyMode);
      float deckBlend = clamp(uCloudCover * (0.45 + 0.55 * cloudField), 0.0, 1.0);
      float puffBlend = puffMask * 0.84;
      float blendAmt = mix(deckBlend, puffBlend, clearSkyMode) * horizonFade;
      baseSky = mix(baseSky, cloudShade, blendAmt);
    }

    vec3 normSunDir = normalize(uSunDir);
    float sunDot = max(0.0, dot(dir, normSunDir));
    float lowSunMask = 1.0 - smoothstep(0.10, 0.36, normSunDir.y);
    float hazeClear = 1.0 - smoothstep(0.88, 1.0, uCloudCover);

    // 1. Standard Solar Disc & Warm Horizon Scatter (Sunset West / Dawn East)
    float solarWeight = (1.0 - uMoonMode) * (1.0 - uRedEyeMix);
    if (solarWeight > 0.001) {
      float broadScatter =
        pow(sunDot, 5.0) * (0.38 - uCloudCover * 0.16 + lowSunMask * 0.24) +
        pow(sunDot, 36.0) * (0.78 - uCloudCover * 0.42 + lowSunMask * 0.42);
      float solarHalo = pow(sunDot, 220.0) * (1.25 + lowSunMask * 0.85) * hazeClear;
      float solarDisc = smoothstep(0.99915, 0.99972, sunDot) * (2.6 + lowSunMask * 1.4) * hazeClear;
      vec3 discColor = mix(uSunColor, vec3(1.0, 0.96, 0.84), smoothstep(0.99945, 0.99985, sunDot));
      baseSky += (uSunColor * max(0.0, broadScatter + solarHalo) + discColor * max(0.0, solarDisc)) * solarWeight;
    }

    // 2. Massive Pale Full Moon Low Behind the 30m South Wall (+Z)
    if (uMoonMode > 0.001) {
      // Huge cinematic supermoon (~6.5 deg apparent radius -> cos ~ 0.9935)
      float moonDisc = smoothstep(0.9922, 0.9942, sunDot);
      float moonSilverHalo = pow(sunDot, 14.0) * 0.36 + pow(sunDot, 72.0) * 0.65;
      // Subtle lunar mare craters inside the pale silver disc
      vec3 moonRight = normalize(cross(vec3(0.0, 1.0, 0.0), normSunDir));
      vec3 moonUp = normalize(cross(normSunDir, moonRight));
      vec2 moonUV = vec2(dot(dir, moonRight), dot(dir, moonUp)) * 11.5;
      float mare = fbm(moonUV * 1.6 + vec2(3.2, -1.9));
      vec3 moonSurface = mix(vec3(0.76, 0.82, 0.90), vec3(0.98, 0.99, 1.0), smoothstep(0.32, 0.72, mare));
      vec3 moonGlowCol = vec3(0.62, 0.76, 0.96);
      baseSky += moonGlowCol * moonSilverHalo * uMoonMode;
      baseSky = mix(baseSky, moonSurface * 1.55, moonDisc * uMoonMode);
    }

    // 3. Supernatural Red-Eye Obsidian/Crimson Sky Override (uRedEyeMix)
    if (uRedEyeMix > 0.001) {
      vec3 obsidianSky = mix(vec3(0.36, 0.03, 0.05), vec3(0.015, 0.008, 0.018), pow(clamp(max(y, 0.0), 0.0, 1.0), 0.45));
      float crimsonVeins = fbm(dir.xz / (abs(y) + 0.35) * 1.45 + vec2(-1.3, 2.7));
      obsidianSky += vec3(0.45, 0.04, 0.06) * smoothstep(0.48, 0.82, crimsonVeins) * smoothstep(0.02, 0.35, y) * 0.65;
      // Ominous crimson iris/pupil corona hovering behind the fortress
      float eyeOuter = smoothstep(0.986, 0.994, sunDot);
      float eyePupil = smoothstep(0.9972, 0.9986, sunDot);
      float eyeAura = pow(sunDot, 10.0) * 0.52 + pow(sunDot, 48.0) * 0.85;
      vec3 redEyeCol = obsidianSky + vec3(0.82, 0.08, 0.10) * eyeAura;
      redEyeCol = mix(redEyeCol, vec3(1.15, 0.14, 0.14), eyeOuter * 0.92);
      redEyeCol = mix(redEyeCol, vec3(0.02, 0.005, 0.008), eyePupil * 0.96);
      baseSky = mix(baseSky, redEyeCol, clamp(uRedEyeMix, 0.0, 1.0));
    }

    // Horizon mist band tying directly into FogExp2
    float horizonBand = exp(-abs(y) * 9.5) * (1.0 - clamp(smoothstep(0.992, 0.999, sunDot) * 0.45, 0.0, 0.85));
    baseSky = mix(baseSky, uHorizonColor, horizonBand * 0.50);

    gl_FragColor = vec4(baseSky, 1.0);
  }
`;

export interface SkyLightingRig {
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  fog: THREE.FogExp2;
  setPreset: (
    preset: TimeOfDayPreset,
    lanternLights: THREE.PointLight[],
    emissiveMat: THREE.MeshStandardMaterial,
    windowWarmMat?: THREE.MeshStandardMaterial,
    gaslampHaloMat?: THREE.MeshBasicMaterial,
  ) => void;
  setRedEyeMix: (mix01: number) => void;
  getRedEyeMix: () => number;
  getActivePreset: () => TimeOfDayPreset;
  setExposure: (val: number) => void;
  getExposure: () => number;
  focusShadowCamera: (
    targetVec3: THREE.Vector3 | [number, number, number],
    halfExtent?: number,
  ) => void;
  clearShadowFocusLock: () => void;
  getGaslampIntensity: () => number;
  getSunDirection: (target: THREE.Vector3) => THREE.Vector3;
  getSunIntensityNorm: () => number;
  getSunColor: (target: THREE.Color) => THREE.Color;
  getRiverSkyColor: (target: THREE.Color) => THREE.Color;
  getSnowAlpenglow: (target: THREE.Color) => THREE.Color;
  setShadowMapSize: (size: 1024 | 2048) => void;
  getShadowMapSize: () => number;
  applyCustomHdri: (hdrTexture: THREE.DataTexture | THREE.Texture) => void;
  clearCustomHdri: () => void;
  applyPolyHavenHdri: (hdrTexture: THREE.DataTexture | THREE.Texture) => void;
  clearPolyHavenHdri: () => void;
  updateTexelSnappedShadow: (camera: THREE.Camera) => void;
  dispose: () => void;
}

const SHADOW_FRUSTUM_HALF = 90;

// Pre-allocated scratch objects for zero-GC per-frame texel snapping
const _forward = new THREE.Vector3();
const _focus = new THREE.Vector3();
const _sunDir = new THREE.Vector3();
const _lightPos = new THREE.Vector3();
const _lightMat = new THREE.Matrix4();
const _invLightMat = new THREE.Matrix4();
const _lightSpaceFocus = new THREE.Vector3();
const _upVec = new THREE.Vector3(0, 1, 0);
const _zeroVec = new THREE.Vector3(0, 0, 0);

export function createSkyLightingRig(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  isSoftwareGl: boolean,
): SkyLightingRig {
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  pmremGenerator.compileCubemapShader();

  const skyScene = new THREE.Scene();
  const initialPreset = MOOD_PRESETS.sunset;
  const skyUniforms = {
    uZenithColor: { value: new THREE.Color(initialPreset.zenithColor) },
    uHorizonColor: { value: new THREE.Color(initialPreset.horizonColor) },
    uGroundColor: { value: new THREE.Color(initialPreset.groundColor) },
    uCloudColor: { value: new THREE.Color(initialPreset.cloudColor) },
    uSunDir: { value: new THREE.Vector3(...initialPreset.sunDir).normalize() },
    uSunColor: { value: new THREE.Color(initialPreset.sunColor) },
    uCloudCover: { value: initialPreset.cloudCover },
    uMoonMode: { value: initialPreset.moonMode },
    uRedEyeMix: { value: initialPreset.redEyeMix },
  };

  const skyGeo = new THREE.SphereGeometry(50, 32, 24);
  const skyMat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: SKY_FRAGMENT_SHADER,
    uniforms: skyUniforms,
    side: THREE.BackSide,
    depthWrite: false,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyScene.add(skyMesh);

  let currentEnvRT: THREE.WebGLRenderTarget | null = null;
  let customHdriRT: THREE.WebGLRenderTarget | null = null;
  let polyHavenHdriRT: THREE.WebGLRenderTarget | null = null;
  let usingCustomHdri = false;
  let activePreset: TimeOfDayPreset = 'sunset';
  let activeShadowMapSize: 1024 | 2048 = 1024;

  // Key Directional Light with Camera-Following Texel-Snapped Shadows
  const sunLight = new THREE.DirectionalLight(
    initialPreset.sunColor,
    initialPreset.sunIntensity,
  );
  sunLight.castShadow = !isSoftwareGl;
  sunLight.shadow.mapSize.set(activeShadowMapSize, activeShadowMapSize);
  sunLight.shadow.camera.left = -SHADOW_FRUSTUM_HALF;
  sunLight.shadow.camera.right = SHADOW_FRUSTUM_HALF;
  sunLight.shadow.camera.top = SHADOW_FRUSTUM_HALF;
  sunLight.shadow.camera.bottom = -SHADOW_FRUSTUM_HALF;
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 380;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.035;
  scene.add(sunLight);
  scene.add(sunLight.target);

  // Normalized r188 HemisphereLight fill
  const hemiLight = new THREE.HemisphereLight(
    initialPreset.hemiSky,
    initialPreset.hemiGround,
    initialPreset.hemiIntensity,
  );
  scene.add(hemiLight);

  // Create FogExp2 once and mutate density/color on preset changes
  const fog = new THREE.FogExp2(initialPreset.fogColor, initialPreset.fogDensity);
  scene.fog = fog;

  const activeSunDir = new THREE.Vector3(...initialPreset.sunDir).normalize();
  const activeSunColor = new THREE.Color(initialPreset.sunColor);
  const activeRiverSkyColor = new THREE.Color(initialPreset.riverSkyColor);
  const activeSnowAlpenglow = new THREE.Color(initialPreset.snowAlpenglow);
  let activeSunIntensityNorm = Math.min(1.0, initialPreset.sunIntensity / 2.65);
  let activeGaslampIntensity = initialPreset.lanternIntensity;

  function setShadowMapSize(size: 1024 | 2048) {
    if (activeShadowMapSize === size) return;
    activeShadowMapSize = size;
    sunLight.shadow.mapSize.set(size, size);
    if (sunLight.shadow.map) {
      sunLight.shadow.map.dispose();
      sunLight.shadow.map = null;
    }
    sunLight.shadow.needsUpdate = true;
  }

  function syncActiveSkyEnvironment() {
    if (usingCustomHdri && customHdriRT) {
      scene.environment = customHdriRT.texture;
      scene.background = customHdriRT.texture;
      scene.backgroundBlurriness = 0.02;
      scene.backgroundIntensity = 1.0;
      scene.environmentIntensity = 0.85;
      return;
    }
    if (currentEnvRT) {
      scene.environment = currentEnvRT.texture;
      scene.background = currentEnvRT.texture;
      scene.backgroundBlurriness = 0.0;
      scene.backgroundIntensity = 1.0;
      scene.environmentIntensity =
        activePreset === 'red_eye' ? 0.55 : activePreset === 'full_moon' ? 0.68 : 0.84;
    }
  }

  function bakeUnifiedSkyPMREM() {
    if (currentEnvRT) {
      currentEnvRT.dispose();
    }
    currentEnvRT = pmremGenerator.fromScene(skyScene, 0.015);
    syncActiveSkyEnvironment();
  }

  function applyCustomHdri(hdrTexture: THREE.DataTexture | THREE.Texture) {
    if (customHdriRT) {
      customHdriRT.dispose();
    }
    customHdriRT = pmremGenerator.fromEquirectangular(hdrTexture);
    hdrTexture.dispose();
    usingCustomHdri = true;
    syncActiveSkyEnvironment();
  }

  function clearCustomHdri() {
    usingCustomHdri = false;
    if (customHdriRT) {
      customHdriRT.dispose();
      customHdriRT = null;
    }
    if (!currentEnvRT) {
      bakeUnifiedSkyPMREM();
    } else {
      syncActiveSkyEnvironment();
    }
  }

  function applyPolyHavenHdri(hdrTexture: THREE.DataTexture | THREE.Texture) {
    if (polyHavenHdriRT) {
      polyHavenHdriRT.dispose();
    }
    polyHavenHdriRT = pmremGenerator.fromEquirectangular(hdrTexture);
    hdrTexture.dispose();
    syncActiveSkyEnvironment();
  }

  function clearPolyHavenHdri() {
    if (polyHavenHdriRT) {
      polyHavenHdriRT.dispose();
      polyHavenHdriRT = null;
    }
    syncActiveSkyEnvironment();
  }

  const baseFogColor = new THREE.Color(initialPreset.fogColor);
  const redEyeFogColor = new THREE.Color(MOOD_PRESETS.red_eye.fogColor);
  const baseSunColor = new THREE.Color(initialPreset.sunColor);
  const redEyeSunColor = new THREE.Color(MOOD_PRESETS.red_eye.sunColor);
  const baseHemiSky = new THREE.Color(initialPreset.hemiSky);
  const redEyeHemiSky = new THREE.Color(MOOD_PRESETS.red_eye.hemiSky);
  const baseHemiGround = new THREE.Color(initialPreset.hemiGround);
  const redEyeHemiGround = new THREE.Color(MOOD_PRESETS.red_eye.hemiGround);
  let baseFogDensity = initialPreset.fogDensity;
  let baseHemiIntensity = initialPreset.hemiIntensity;
  let baseSunIntensity = initialPreset.sunIntensity;
  let shadowHalfExtent = SHADOW_FRUSTUM_HALF;
  let shadowFocusLocked = false;

  function setRedEyeMix(mix01: number) {
    const clamped = Math.max(0, Math.min(1, mix01));
    skyUniforms.uRedEyeMix.value = clamped;
    // Blend sky, directional rim light, hemisphere fill, and scene fog into high-contrast obsidian-crimson (NEVER gray!)
    fog.color.copy(baseFogColor).lerp(redEyeFogColor, clamped);
    fog.density =
      baseFogDensity + (MOOD_PRESETS.red_eye.fogDensity - baseFogDensity) * clamped;
    sunLight.color.copy(baseSunColor).lerp(redEyeSunColor, clamped);
    sunLight.intensity =
      baseSunIntensity + (MOOD_PRESETS.red_eye.sunIntensity - baseSunIntensity) * clamped;
    hemiLight.color.copy(baseHemiSky).lerp(redEyeHemiSky, clamped);
    hemiLight.groundColor.copy(baseHemiGround).lerp(redEyeHemiGround, clamped);
    hemiLight.intensity =
      baseHemiIntensity + (MOOD_PRESETS.red_eye.hemiIntensity - baseHemiIntensity) * clamped;
    activeSunColor.copy(sunLight.color);
    bakeUnifiedSkyPMREM();
    if (!usingCustomHdri && currentEnvRT) {
      const baseEnv = activePreset === 'full_moon' || activePreset === 'night_1' ? 0.68 : 0.84;
      scene.environmentIntensity = baseEnv + (0.52 - baseEnv) * clamped;
    }
  }

  function setExposure(val: number) {
    renderer.toneMappingExposure = Math.max(0.2, Math.min(2.5, val));
  }

  function snapShadowAroundFocus(focusPt: THREE.Vector3, halfExt: number) {
    const clampedHalf = Math.max(8, Math.min(140, halfExt));
    if (shadowHalfExtent !== clampedHalf) {
      shadowHalfExtent = clampedHalf;
      sunLight.shadow.camera.left = -clampedHalf;
      sunLight.shadow.camera.right = clampedHalf;
      sunLight.shadow.camera.top = clampedHalf;
      sunLight.shadow.camera.bottom = -clampedHalf;
      sunLight.shadow.camera.updateProjectionMatrix();
    }
    _sunDir.copy(activeSunDir);
    _lightPos.copy(_sunDir).multiplyScalar(180);
    _lightMat.lookAt(_lightPos, _zeroVec, _upVec);
    _invLightMat.copy(_lightMat).invert();

    _lightSpaceFocus.copy(focusPt).applyMatrix4(_invLightMat);
    const texelWorldSize = (clampedHalf * 2) / activeShadowMapSize;
    _lightSpaceFocus.x = Math.floor(_lightSpaceFocus.x / texelWorldSize) * texelWorldSize;
    _lightSpaceFocus.y = Math.floor(_lightSpaceFocus.y / texelWorldSize) * texelWorldSize;
    _lightSpaceFocus.applyMatrix4(_lightMat);

    sunLight.target.position.copy(_lightSpaceFocus);
    sunLight.position.copy(_lightSpaceFocus).addScaledVector(_sunDir, 180);
    sunLight.target.updateMatrixWorld();
    sunLight.shadow.needsUpdate = true;
  }

  function focusShadowCamera(
    targetVec3: THREE.Vector3 | [number, number, number],
    halfExtent = 18,
  ) {
    shadowFocusLocked = true;
    if (Array.isArray(targetVec3)) {
      _focus.set(targetVec3[0], targetVec3[1], targetVec3[2]);
    } else {
      _focus.copy(targetVec3);
    }
    snapShadowAroundFocus(_focus, halfExtent);
  }

  function clearShadowFocusLock() {
    shadowFocusLocked = false;
    if (shadowHalfExtent !== SHADOW_FRUSTUM_HALF) {
      shadowHalfExtent = SHADOW_FRUSTUM_HALF;
      sunLight.shadow.camera.left = -SHADOW_FRUSTUM_HALF;
      sunLight.shadow.camera.right = SHADOW_FRUSTUM_HALF;
      sunLight.shadow.camera.top = SHADOW_FRUSTUM_HALF;
      sunLight.shadow.camera.bottom = -SHADOW_FRUSTUM_HALF;
      sunLight.shadow.camera.updateProjectionMatrix();
    }
  }

  function setPreset(
    preset: TimeOfDayPreset,
    lanternLights: THREE.PointLight[],
    emissiveMat: THREE.MeshStandardMaterial,
    windowWarmMat?: THREE.MeshStandardMaterial,
    gaslampHaloMat?: THREE.MeshBasicMaterial,
  ) {
    activePreset = preset;
    const cfg = MOOD_PRESETS[preset];
    activeGaslampIntensity = cfg.lanternIntensity;
    activeSunIntensityNorm = Math.min(1.0, cfg.sunIntensity / 2.65);
    skyUniforms.uZenithColor.value.setHex(cfg.zenithColor);
    skyUniforms.uHorizonColor.value.setHex(cfg.horizonColor);
    skyUniforms.uGroundColor.value.setHex(cfg.groundColor);
    skyUniforms.uCloudColor.value.setHex(cfg.cloudColor);
    skyUniforms.uSunColor.value.setHex(cfg.sunColor);
    skyUniforms.uCloudCover.value = cfg.cloudCover;
    skyUniforms.uMoonMode.value = cfg.moonMode;
    skyUniforms.uRedEyeMix.value = cfg.redEyeMix;
    activeSunDir.set(...cfg.sunDir).normalize();
    activeSunColor.setHex(cfg.sunColor);
    activeRiverSkyColor.setHex(cfg.riverSkyColor);
    activeSnowAlpenglow.setHex(cfg.snowAlpenglow);
    skyUniforms.uSunDir.value.copy(activeSunDir);

    baseFogColor.setHex(cfg.fogColor);
    baseFogDensity = cfg.fogDensity;
    baseSunColor.setHex(cfg.sunColor);
    baseSunIntensity = cfg.sunIntensity;
    baseHemiSky.setHex(cfg.hemiSky);
    baseHemiGround.setHex(cfg.hemiGround);
    baseHemiIntensity = cfg.hemiIntensity;

    bakeUnifiedSkyPMREM();

    sunLight.color.setHex(cfg.sunColor);
    sunLight.intensity = cfg.sunIntensity;

    hemiLight.color.setHex(cfg.hemiSky);
    hemiLight.groundColor.setHex(cfg.hemiGround);
    hemiLight.intensity = cfg.hemiIntensity;

    fog.color.setHex(cfg.fogColor);
    fog.density = cfg.fogDensity;

    renderer.toneMappingExposure = cfg.exposure;

    for (const light of lanternLights) {
      light.intensity = cfg.lanternIntensity;
    }
    emissiveMat.emissiveIntensity = cfg.emissiveIntensity;
    emissiveMat.needsUpdate = true;

    if (windowWarmMat) {
      windowWarmMat.emissiveIntensity = cfg.windowWarmIntensity;
      windowWarmMat.needsUpdate = true;
    }
    if (gaslampHaloMat) {
      gaslampHaloMat.opacity = cfg.gaslampHaloOpacity;
      gaslampHaloMat.needsUpdate = true;
    }
  }

  function updateTexelSnappedShadow(camera: THREE.Camera) {
    if (!sunLight.castShadow || shadowFocusLocked) return;

    camera.getWorldDirection(_forward);
    _forward.y = 0;
    if (_forward.lengthSq() < 1e-4) {
      _forward.set(1, 0, 0);
    } else {
      _forward.normalize();
    }

    _focus.copy(camera.position).addScaledVector(_forward, 28);
    _focus.y = Math.max(-35, Math.min(25, camera.position.y * 0.25));
    snapShadowAroundFocus(_focus, SHADOW_FRUSTUM_HALF);
  }

  // Initial West-arrival Sunset bake
  bakeUnifiedSkyPMREM();

  return {
    sunLight,
    hemiLight,
    fog,
    setPreset,
    setRedEyeMix,
    getRedEyeMix: () => skyUniforms.uRedEyeMix.value,
    getActivePreset: () => activePreset,
    setExposure,
    getExposure: () => renderer.toneMappingExposure,
    focusShadowCamera,
    clearShadowFocusLock,
    getGaslampIntensity: () => activeGaslampIntensity,
    getSunDirection: (target: THREE.Vector3) => target.copy(activeSunDir),
    getSunIntensityNorm: () => activeSunIntensityNorm,
    getSunColor: (target: THREE.Color) => target.copy(activeSunColor),
    getRiverSkyColor: (target: THREE.Color) => target.copy(activeRiverSkyColor),
    getSnowAlpenglow: (target: THREE.Color) => target.copy(activeSnowAlpenglow),
    setShadowMapSize,
    getShadowMapSize: () => activeShadowMapSize,
    applyCustomHdri,
    clearCustomHdri,
    applyPolyHavenHdri,
    clearPolyHavenHdri,
    updateTexelSnappedShadow,
    dispose() {
      if (currentEnvRT) currentEnvRT.dispose();
      if (customHdriRT) customHdriRT.dispose();
      if (polyHavenHdriRT) polyHavenHdriRT.dispose();
      skyGeo.dispose();
      skyMat.dispose();
      pmremGenerator.dispose();
    },
  };
}
