import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/**
 * Stencil-enabled HalfFloat MSAA EffectComposer for Ultra Look-Dev mode:
 * SceneStatsRenderPass -> Half-Res HorizonGTAOPass -> Selective UnrealBloomPass -> OutputPass.
 *
 * Pass 2 Optimizations:
 * - Captures true main-scene drawCalls & triangles immediately after RenderPass executes
 *   so subsequent fullscreen passes (AO, Bloom, OutputPass) never clobber the HUD telemetry (Rule #18).
 * - Computes horizon AO at half resolution (0.5x scale) with a lightweight 6-direction kernel
 *   and fast 4-tap bilateral-soft composite so Ultra Look-Dev stays silky smooth (Rule #15).
 */

class SceneStatsRenderPass extends RenderPass {
  public lastCalls = 0;
  public lastTriangles = 0;

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    deltaTime: number,
    maskActive: boolean,
  ): void {
    super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
    this.lastCalls = renderer.info.render.calls;
    this.lastTriangles = renderer.info.render.triangles;
  }
}

const FULLSCREEN_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Half-res AO evaluation shader (outputs scalar AO factor into R channel)
const GTAO_EVAL_FRAGMENT_SHADER = /* glsl */ `
  #include <packing>
  uniform sampler2D tDepth;
  uniform vec2 uHalfResolution;
  uniform float uCameraNear;
  uniform float uCameraFar;
  uniform float uRadius;
  uniform float uIntensity;
  varying vec2 vUv;

  float getLinearDepth(vec2 uv) {
    float fragCoordZ = texture2D(tDepth, uv).x;
    float viewZ = perspectiveDepthToViewZ(fragCoordZ, uCameraNear, uCameraFar);
    return -viewZ;
  }

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  void main() {
    float centerDepth = getLinearDepth(vUv);

    // Skip sky & very distant horizon mountains to preserve crisp atmospheric haze
    if (centerDepth > uCameraFar * 0.85 || centerDepth > 240.0) {
      gl_FragColor = vec4(1.0, 1.0, 1.0, 1.0);
      return;
    }

    // Distance-adaptive half-res sampling radius
    float pxRadius = clamp((uRadius * 120.0) / max(centerDepth, 2.0), 2.0, 13.0);
    vec2 texel = 1.0 / uHalfResolution;
    float jitter = hash12(vUv * uHalfResolution) * 6.2831853;

    float occlusion = 0.0;
    const int DIRS = 6;
    for (int i = 0; i < DIRS; i++) {
      float ang = jitter + float(i) * (6.2831853 / float(DIRS));
      vec2 dir = vec2(cos(ang), sin(ang));

      float maxHorizon = 0.0;
      for (int s = 1; s <= 2; s++) {
        float stepScale = float(s) * 0.5;
        vec2 sampleUv = clamp(vUv + dir * texel * pxRadius * stepScale, vec2(0.002), vec2(0.998));
        float sampleDepth = getLinearDepth(sampleUv);
        float delta = centerDepth - sampleDepth;
        float distFalloff = 1.0 - smoothstep(0.0, uRadius * 2.1, abs(delta));
        float contrib = smoothstep(0.06, uRadius * 0.65, delta) * distFalloff;
        maxHorizon = max(maxHorizon, contrib);
      }
      occlusion += maxHorizon;
    }

    occlusion = (occlusion / float(DIRS)) * uIntensity;
    float distFade = 1.0 - smoothstep(130.0, 235.0, centerDepth);
    float ao = clamp(1.0 - occlusion * distFade, 0.44, 1.0);

    gl_FragColor = vec4(ao, ao, ao, 1.0);
  }
`;

// Fast full-res composite pass with 4-tap box-tent denoise on half-res AO buffer
const GTAO_COMPOSITE_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform sampler2D tAo;
  uniform vec2 uHalfTexel;
  varying vec2 vUv;

  void main() {
    vec4 baseColor = texture2D(tDiffuse, vUv);

    float ao = 0.25 * (
      texture2D(tAo, vUv + vec2(-uHalfTexel.x, -uHalfTexel.y)).r +
      texture2D(tAo, vUv + vec2( uHalfTexel.x, -uHalfTexel.y)).r +
      texture2D(tAo, vUv + vec2(-uHalfTexel.x,  uHalfTexel.y)).r +
      texture2D(tAo, vUv + vec2( uHalfTexel.x,  uHalfTexel.y)).r
    );

    // Subtle cool shadow tint in occluded crevices (never pure black)
    vec3 aoTint = mix(vec3(0.85, 0.89, 0.95), vec3(1.0), ao);
    gl_FragColor = vec4(baseColor.rgb * ao * aoTint, baseColor.a);
  }
`;

class HorizonGTAOPass extends Pass {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private depthRT: THREE.WebGLRenderTarget;
  private aoRT: THREE.WebGLRenderTarget;
  private depthMaterial: THREE.MeshDepthMaterial;
  private evalMaterial: THREE.ShaderMaterial;
  private compositeMaterial: THREE.ShaderMaterial;
  private evalQuad: FullScreenQuad;
  private compositeQuad: FullScreenQuad;

  constructor(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
  ) {
    super();
    this.scene = scene;
    this.camera = camera;

    const hw = Math.max(1, Math.floor(width * 0.5));
    const hh = Math.max(1, Math.floor(height * 0.5));

    const depthTexture = new THREE.DepthTexture(hw, hh, THREE.UnsignedIntType);
    this.depthRT = new THREE.WebGLRenderTarget(hw, hh, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthTexture,
    });

    this.aoRT = new THREE.WebGLRenderTarget(hw, hh, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });

    this.depthMaterial = new THREE.MeshDepthMaterial();

    this.evalMaterial = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: GTAO_EVAL_FRAGMENT_SHADER,
      uniforms: {
        tDepth: { value: depthTexture },
        uHalfResolution: { value: new THREE.Vector2(hw, hh) },
        uCameraNear: { value: camera.near },
        uCameraFar: { value: camera.far },
        uRadius: { value: 2.0 },
        uIntensity: { value: 0.42 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.compositeMaterial = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: GTAO_COMPOSITE_FRAGMENT_SHADER,
      uniforms: {
        tDiffuse: { value: null },
        tAo: { value: this.aoRT.texture },
        uHalfTexel: { value: new THREE.Vector2(0.75 / hw, 0.75 / hh) },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.evalQuad = new FullScreenQuad(this.evalMaterial);
    this.compositeQuad = new FullScreenQuad(this.compositeMaterial);
  }

  override setSize(width: number, height: number): void {
    const hw = Math.max(1, Math.floor(width * 0.5));
    const hh = Math.max(1, Math.floor(height * 0.5));
    this.depthRT.setSize(hw, hh);
    this.aoRT.setSize(hw, hh);
    this.evalMaterial.uniforms.uHalfResolution.value.set(hw, hh);
    this.compositeMaterial.uniforms.uHalfTexel.value.set(0.75 / hw, 0.75 / hh);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    // 1. Render solid architectural/terrain depth into half-res depthTexture target,
    //    excluding dynamic actorsGroup (so R6 joints & Pino's emissive #FF1E2D red eye never get muddy AO halos),
    //    thin foliage, alpha-tested leaf cards, grass, wheat, and VFX planes!
    const hiddenForGtao: THREE.Object3D[] = [];
    this.scene.traverse((obj) => {
      if (!obj.visible) return;
      if (obj.userData?.isActorsGroup || obj.name === 'ACTORS_GROUP') {
        obj.visible = false;
        hiddenForGtao.push(obj);
        return;
      }
      if (obj instanceof THREE.Mesh) {
        const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
        const isAlphaOrFoliage =
          Boolean(obj.userData?.skipGtaoDepth) ||
          Boolean(obj.userData?.excludeFromGlbExport) ||
          (mat && ((mat as THREE.Material).alphaTest > 0 || (mat as THREE.Material).transparent)) ||
          /LEAVES|FOLIAGE|GRASS|WHEAT|WILDFLOWER|KASHFUL|SHRUB|GOD_RAY|MIST|SPRAY|FOAM|FOG/i.test(obj.name);
        if (isAlphaOrFoliage) {
          obj.visible = false;
          hiddenForGtao.push(obj);
        }
      }
    });

    const prevOverride = this.scene.overrideMaterial;
    const prevBackground = this.scene.background;
    this.scene.overrideMaterial = this.depthMaterial;
    this.scene.background = null;

    renderer.setRenderTarget(this.depthRT);
    renderer.clear(true, true, false);
    renderer.render(this.scene, this.camera);

    this.scene.overrideMaterial = prevOverride;
    this.scene.background = prevBackground;
    for (let i = 0; i < hiddenForGtao.length; i++) {
      hiddenForGtao[i].visible = true;
    }

    // 2. Evaluate Horizon AO at half resolution (0.5x scale)
    this.evalMaterial.uniforms.tDepth.value = this.depthRT.depthTexture;
    this.evalMaterial.uniforms.uCameraNear.value = this.camera.near;
    this.evalMaterial.uniforms.uCameraFar.value = this.camera.far;

    renderer.setRenderTarget(this.aoRT);
    this.evalQuad.render(renderer);

    // 3. Soft 4-tap composite over scene color buffer
    this.compositeMaterial.uniforms.tDiffuse.value = readBuffer.texture;
    this.compositeMaterial.uniforms.tAo.value = this.aoRT.texture;

    if (this.renderToScreen) {
      renderer.setRenderTarget(null);
    } else {
      renderer.setRenderTarget(writeBuffer);
      if (this.clear) renderer.clear();
    }
    this.compositeQuad.render(renderer);
  }

  override dispose(): void {
    this.depthRT.depthTexture?.dispose();
    this.depthRT.dispose();
    this.aoRT.dispose();
    this.depthMaterial.dispose();
    this.evalMaterial.dispose();
    this.compositeMaterial.dispose();
    this.evalQuad.dispose();
    this.compositeQuad.dispose();
  }
}

export interface LookDevComposer {
  composer: EffectComposer;
  aoPass: HorizonGTAOPass;
  bloomPass: UnrealBloomPass;
  getLastSceneStats: () => { calls: number; triangles: number };
  resize: (width: number, height: number, pixelRatio: number) => void;
  render: () => void;
  dispose: () => void;
}

export function createLookDevComposer(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  pixelRatio = 1,
): LookDevComposer {
  const rtWidth = Math.max(1, Math.floor(width * pixelRatio));
  const rtHeight = Math.max(1, Math.floor(height * pixelRatio));

  // HalfFloatType MSAA render target with stencilBuffer: true (locked from Pass 1)
  const renderTarget = new THREE.WebGLRenderTarget(rtWidth, rtHeight, {
    type: THREE.HalfFloatType,
    samples: 4,
    stencilBuffer: true,
    depthBuffer: true,
  });

  const composer = new EffectComposer(renderer, renderTarget);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(width, height);

  // Snapshots true main-scene draw calls & triangles right after rendering the 3D scene
  const renderPass = new SceneStatsRenderPass(scene, camera);
  composer.addPass(renderPass);

  // Half-res (0.5x) Horizon Ground-Truth AO for architectural crevices & archways
  const aoPass = new HorizonGTAOPass(scene, camera, rtWidth, rtHeight);
  composer.addPass(aoPass);

  // Controlled high-threshold Bloom: triggers strictly on 2800K lantern filaments (emissive > 1.12)
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(Math.max(1, Math.floor(width * 0.5)), Math.max(1, Math.floor(height * 0.5))),
    0.32, // subtle strength
    0.40, // radius
    1.12, // high threshold so overcast sky & stone never blow out
  );
  composer.addPass(bloomPass);

  // Final OutputPass applies renderer toneMapping (AgX / ACESFilmic) + sRGB conversion
  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  return {
    composer,
    aoPass,
    bloomPass,
    getLastSceneStats() {
      return {
        calls: renderPass.lastCalls,
        triangles: renderPass.lastTriangles,
      };
    },
    resize(w: number, h: number, pr: number) {
      const scaledW = Math.max(1, Math.floor(w * pr));
      const scaledH = Math.max(1, Math.floor(h * pr));
      composer.setPixelRatio(pr);
      composer.setSize(w, h);
      aoPass.setSize(scaledW, scaledH);
      bloomPass.resolution.set(
        Math.max(1, Math.floor(w * 0.5)),
        Math.max(1, Math.floor(h * 0.5)),
      );
    },
    render() {
      composer.render();
    },
    dispose() {
      aoPass.dispose();
      bloomPass.dispose();
      outputPass.dispose();
      renderTarget.dispose();
      composer.dispose();
    },
  };
}
