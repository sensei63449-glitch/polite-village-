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
}

const MOOD_PRESETS: Record<TimeOfDayPreset, MoodConfig> = {
  sunlit: {
    zenithColor: 0x2e6ec2,
    horizonColor: 0xbedbf2,
    groundColor: 0x355029,
    cloudColor: 0xf9fcff,
    cloudCover: 0.4,
    // Low warm ~34 deg elevation slicing diagonally across West Approach canopy, snow peaks & rapids
    sunDir: [-0.28, 0.56, -0.78],
    sunColor: 0xffe8be,
    sunIntensity: 2.68,
    hemiSky: 0x7cb4ec,
    hemiGround: 0x26441e,
    hemiIntensity: 0.85,
    fogColor: 0xbcd4e4,
    fogDensity: 0.00048,
    exposure: 1.03,
    lanternIntensity: 6,
    emissiveIntensity: 1.6,
    windowWarmIntensity: 0.28,
    gaslampHaloOpacity: 0.12,
    riverSkyColor: 0x84c6f2,
    snowAlpenglow: 0xfff6e6,
  },
  overcast: {
    zenithColor: 0x677480,
    horizonColor: 0x9ca9b4,
    groundColor: 0x363b38,
    cloudColor: 0xbcc6cd,
    cloudCover: 1.0,
    sunDir: [-0.42, 0.72, 0.55],
    sunColor: 0xe6eef5,
    sunIntensity: 1.48,
    hemiSky: 0x96a4b0,
    hemiGround: 0x2d3336,
    hemiIntensity: 1.04,
    fogColor: 0x98a4ae,
    fogDensity: 0.00135,
    exposure: 1.04,
    lanternIntensity: 22,
    emissiveIntensity: 2.8,
    windowWarmIntensity: 0.75,
    gaslampHaloOpacity: 0.36,
    riverSkyColor: 0x8395a4,
    snowAlpenglow: 0xdce6f0,
  },
  dusk: {
    zenithColor: 0x1b2238,
    horizonColor: 0x524c68,
    groundColor: 0x181b24,
    cloudColor: 0x6d647c,
    cloudCover: 0.9,
    sunDir: [-0.84, 0.22, 0.48],
    sunColor: 0xffb270,
    sunIntensity: 1.08,
    hemiSky: 0x3e4a76,
    hemiGround: 0x1a1d28,
    hemiIntensity: 0.68,
    fogColor: 0x42475d,
    fogDensity: 0.00165,
    exposure: 1.0,
    lanternIntensity: 38,
    emissiveIntensity: 3.9,
    windowWarmIntensity: 1.55,
    gaslampHaloOpacity: 0.6,
    riverSkyColor: 0x495b80,
    snowAlpenglow: 0xa2b2cf,
  },
  night: {
    zenithColor: 0x0c111e,
    horizonColor: 0x1d2638,
    groundColor: 0x0d1016,
    cloudColor: 0x2a354a,
    cloudCover: 0.85,
    sunDir: [0.45, 0.62, -0.64],
    sunColor: 0x8ba8d6,
    sunIntensity: 0.62,
    hemiSky: 0x26324d,
    hemiGround: 0x10131c,
    hemiIntensity: 0.48,
    fogColor: 0x192030,
    fogDensity: 0.0021,
    exposure: 0.96,
    lanternIntensity: 44,
    emissiveIntensity: 4.3,
    windowWarmIntensity: 0.45,
    gaslampHaloOpacity: 0.68,
    riverSkyColor: 0x22324e,
    snowAlpenglow: 0x7e96bc,
  },
  sunset: {
    zenithColor: 0x333f64,
    horizonColor: 0xea985f,
    groundColor: 0x342a28,
    cloudColor: 0xf8b67d,
    cloudCover: 0.62,
    // Pass 5.2: Low golden-amber solar disc perched at ~7.58 deg directly over the open +X East Escape valley!
    sunDir: [0.991, 0.132, 0.014],
    sunColor: 0xffa64d,
    sunIntensity: 2.65,
    hemiSky: 0x7c7b9d,
    hemiGround: 0x3c2e28,
    hemiIntensity: 0.80,
    fogColor: 0xc99272,
    fogDensity: 0.00052,
    exposure: 1.05,
    lanternIntensity: 32,
    emissiveIntensity: 3.5,
    windowWarmIntensity: 1.15,
    gaslampHaloOpacity: 0.5,
    riverSkyColor: 0xe09872,
    snowAlpenglow: 0xffb68c,
  },
};

export function getMoodSunDir(preset: TimeOfDayPreset): [number, number, number] {
  return [...MOOD_PRESETS[preset].sunDir];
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

    // Layered procedural clouds: sculpted luminous cumulus at low cover, thick deck at overcast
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

    // Atmospheric sun scatter, warm golden-rose horizon glow & crisp low-elevation solar disc
    vec3 normSunDir = normalize(uSunDir);
    float sunDot = max(0.0, dot(dir, normSunDir));
    float lowSunMask = 1.0 - smoothstep(0.10, 0.36, normSunDir.y);
    float hazeClear = 1.0 - smoothstep(0.88, 1.0, uCloudCover);
    float broadScatter =
      pow(sunDot, 5.0) * (0.38 - uCloudCover * 0.16 + lowSunMask * 0.24) +
      pow(sunDot, 36.0) * (0.78 - uCloudCover * 0.42 + lowSunMask * 0.42);
    float solarHalo = pow(sunDot, 220.0) * (1.25 + lowSunMask * 0.85) * hazeClear;
    float solarDisc = smoothstep(0.99915, 0.99972, sunDot) * (2.6 + lowSunMask * 1.4) * hazeClear;
    vec3 discColor = mix(uSunColor, vec3(1.0, 0.96, 0.84), smoothstep(0.99945, 0.99985, sunDot));
    baseSky += uSunColor * max(0.0, broadScatter + solarHalo) + discColor * max(0.0, solarDisc);

    // Horizon mist band tying directly into FogExp2 (softened right over the solar disc so the sun shines through!)
    float horizonBand = exp(-abs(y) * 9.5) * (1.0 - clamp(solarDisc * 0.38, 0.0, 0.85));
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
  const initialPreset = MOOD_PRESETS.sunlit;
  const skyUniforms = {
    uZenithColor: { value: new THREE.Color(initialPreset.zenithColor) },
    uHorizonColor: { value: new THREE.Color(initialPreset.horizonColor) },
    uGroundColor: { value: new THREE.Color(initialPreset.groundColor) },
    uCloudColor: { value: new THREE.Color(initialPreset.cloudColor) },
    uSunDir: { value: new THREE.Vector3(...initialPreset.sunDir).normalize() },
    uSunColor: { value: new THREE.Color(initialPreset.sunColor) },
    uCloudCover: { value: initialPreset.cloudCover },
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
  let activePreset: TimeOfDayPreset = 'sunlit';
  let activeShadowMapSize: 1024 | 2048 = 1024;

  // Key Directional Light with Camera-Following Texel-Snapped Shadows (1024px Smooth Fly / 2048px Look-Dev)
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

  // Cool Sky / Meadow Ground Hemisphere Fill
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
    if (polyHavenHdriRT && activePreset === 'sunlit') {
      scene.environment = polyHavenHdriRT.texture;
      scene.background = polyHavenHdriRT.texture;
      scene.backgroundBlurriness = 0.01;
      scene.backgroundIntensity = 0.94;
      scene.environmentIntensity = 0.75;
      return;
    }
    if (currentEnvRT) {
      scene.environment = currentEnvRT.texture;
      scene.background = currentEnvRT.texture;
      scene.backgroundBlurriness = 0.0;
      scene.backgroundIntensity = 1.0;
      scene.environmentIntensity = activePreset === 'sunlit' ? 0.78 : 0.95;
    }
  }

  function bakeUnifiedSkyPMREM() {
    if (currentEnvRT) {
      currentEnvRT.dispose();
    }
    // Single unified procedural overcast sky dome baked via PMREMGenerator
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
    activeSunDir.set(...cfg.sunDir).normalize();
    activeSunColor.setHex(cfg.sunColor);
    activeRiverSkyColor.setHex(cfg.riverSkyColor);
    activeSnowAlpenglow.setHex(cfg.snowAlpenglow);
    skyUniforms.uSunDir.value.copy(activeSunDir);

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
    if (!sunLight.castShadow) return;

    // Anchor shadow frustum 28m ahead of the camera along horizontal view direction
    camera.getWorldDirection(_forward);
    _forward.y = 0;
    if (_forward.lengthSq() < 1e-4) {
      _forward.set(1, 0, 0);
    } else {
      _forward.normalize();
    }

    _focus.copy(camera.position).addScaledVector(_forward, 28);
    _focus.y = Math.max(-35, Math.min(25, camera.position.y * 0.25));

    // Build light-space basis looking along -activeSunDir
    _sunDir.copy(activeSunDir);
    _lightPos.copy(_sunDir).multiplyScalar(180);
    _lightMat.lookAt(_lightPos, _zeroVec, _upVec);
    _invLightMat.copy(_lightMat).invert();

    // Transform focus into light space and snap strictly to shadow-map texel grid
    _lightSpaceFocus.copy(_focus).applyMatrix4(_invLightMat);
    const texelWorldSize = (SHADOW_FRUSTUM_HALF * 2) / activeShadowMapSize;
    _lightSpaceFocus.x = Math.floor(_lightSpaceFocus.x / texelWorldSize) * texelWorldSize;
    _lightSpaceFocus.y = Math.floor(_lightSpaceFocus.y / texelWorldSize) * texelWorldSize;
    _lightSpaceFocus.applyMatrix4(_lightMat);

    sunLight.target.position.copy(_lightSpaceFocus);
    sunLight.position.copy(_lightSpaceFocus).addScaledVector(_sunDir, 180);
    sunLight.target.updateMatrixWorld();
  }

  // Initial sunlit highland sky bake
  bakeUnifiedSkyPMREM();

  return {
    sunLight,
    hemiLight,
    fog,
    setPreset,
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
