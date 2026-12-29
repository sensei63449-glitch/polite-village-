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
}

const MOOD_PRESETS: Record<TimeOfDayPreset, MoodConfig> = {
  sunlit: {
    zenithColor: 0x3272c4,
    horizonColor: 0xbdd9ef,
    groundColor: 0x355029,
    cloudColor: 0xf9fcff,
    cloudCover: 0.42,
    // Low warm ~34 deg elevation (Sheet LD-107) slicing diagonally from upper-left across West Approach canopy tunnel
    sunDir: [-0.28, 0.56, -0.78],
    sunColor: 0xffe8be,
    sunIntensity: 2.65,
    hemiSky: 0x7cb4ec,
    hemiGround: 0x26441e,
    hemiIntensity: 0.84,
    fogColor: 0xbcd4e4,
    fogDensity: 0.00055,
    exposure: 1.03,
    lanternIntensity: 6,
    emissiveIntensity: 1.6,
    windowWarmIntensity: 0.28,
    gaslampHaloOpacity: 0.12,
  },
  overcast: {
    zenithColor: 0x6f7c87,
    horizonColor: 0xa4b0b9,
    groundColor: 0x3b403c,
    cloudColor: 0xc2cbd1,
    cloudCover: 1.0,
    sunDir: [-0.42, 0.72, 0.55],
    sunColor: 0xeaf0f5,
    sunIntensity: 1.55,
    hemiSky: 0x9aa6b0,
    hemiGround: 0x303638,
    hemiIntensity: 1.05,
    fogColor: 0x9ca7b0,
    fogDensity: 0.00145,
    exposure: 1.05,
    lanternIntensity: 22,
    emissiveIntensity: 2.8,
    windowWarmIntensity: 0.72,
    gaslampHaloOpacity: 0.36,
  },
  dusk: {
    zenithColor: 0x22293e,
    horizonColor: 0x5c5b70,
    groundColor: 0x1d2028,
    cloudColor: 0x776e7f,
    cloudCover: 0.92,
    sunDir: [-0.84, 0.24, 0.48],
    sunColor: 0xffb97a,
    sunIntensity: 1.15,
    hemiSky: 0x455078,
    hemiGround: 0x1e202c,
    hemiIntensity: 0.72,
    fogColor: 0x484d61,
    fogDensity: 0.0019,
    exposure: 1.0,
    lanternIntensity: 34,
    emissiveIntensity: 3.7,
    windowWarmIntensity: 1.35,
    gaslampHaloOpacity: 0.56,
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
    fogDensity: 0.0023,
    exposure: 0.96,
    lanternIntensity: 44,
    emissiveIntensity: 4.3,
    windowWarmIntensity: 0.45,
    gaslampHaloOpacity: 0.68,
  },
  sunset: {
    zenithColor: 0x3b4863,
    horizonColor: 0xd99b6a,
    groundColor: 0x332b29,
    cloudColor: 0xebaa78,
    cloudCover: 0.78,
    // Low 8-degree golden rim sun aligned with the West-to-East road axis
    sunDir: [-0.97, 0.14, 0.18],
    sunColor: 0xffa657,
    sunIntensity: 2.35,
    hemiSky: 0x757b99,
    hemiGround: 0x3a2e28,
    hemiIntensity: 0.76,
    fogColor: 0xa48578,
    fogDensity: 0.0016,
    exposure: 1.04,
    lanternIntensity: 30,
    emissiveIntensity: 3.4,
    windowWarmIntensity: 1.05,
    gaslampHaloOpacity: 0.48,
  },
};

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

    // Atmospheric sun scatter & warm poetic solar halo
    float sunDot = max(0.0, dot(dir, normalize(uSunDir)));
    float scatter =
      pow(sunDot, 7.0) * (0.38 - uCloudCover * 0.22) +
      pow(sunDot, 64.0) * (0.85 - uCloudCover * 0.68) +
      smoothstep(0.9985, 0.9996, sunDot) * (1.2 - uCloudCover * 1.0);
    baseSky += uSunColor * max(0.0, scatter);

    // Horizon mist band tying directly into FogExp2
    float horizonBand = exp(-abs(y) * 9.5);
    baseSky = mix(baseSky, uHorizonColor, horizonBand * 0.52);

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
