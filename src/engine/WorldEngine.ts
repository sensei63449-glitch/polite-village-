import * as THREE from 'three';
import {
  TELEPORT_BOOKMARKS,
  type AuditReport,
  type CameraMode,
  type EngineTelemetry,
  type ExportZone,
  type LocalPbrSlotId,
  type LocalPbrSlotState,
  type PolyHavenPackStatus,
  type PotteryCartState,
  type RenderMode,
  type ShutterState,
  type TeacupRippleMode,
  type TeleportBookmark,
  type TextureSourceMode,
  type TimeOfDayPreset,
} from '../types/world';
import {
  buildAnchorsManifest,
  exportAnchorsManifest,
  exportSceneToGlb,
  type AnchorsManifestDocument,
  type AnchorsManifestExportResult,
  type GlbExportResult,
} from './exporter';
import {
  createLocalAssetManager,
  type LocalAssetManager,
  type LocalPbrLoadSummary,
} from './localAssetLoader';
import type { WorldMaterialBank } from './materials';
import { createLookDevComposer, type LookDevComposer } from './postProcessing';
import { createScaleGhostRig, type ScaleGhostRig } from './scaleGhosts';
import type { SkyLightingRig } from './skyLighting';
import { getGroundY, HERO_INN_LOT } from './spatialLock';
import { buildDebugBoundsGroup, runWorldAuditAsync } from './worldAudit';
import type { FortressBuildResult } from '../world/fortressBuilder';
import type { GaslampAnchor } from '../world/streetsBuilder';
import type { HornRigBuildResult } from '../world/hornRigBuilder';
import type { HeroInnBuildResult } from '../world/heroInnBuilder';
import { buildOuterBiome } from '../world/outerBiomeBuilder';
import {
  DEFAULT_RIVER_FLOW_SPEED,
  MAX_RIVER_FLOW_SPEED,
  MIN_RIVER_FLOW_SPEED,
} from '../world/pass5AlpineRiver';
import {
  buildPoliteVillageWorld,
  V3_CAMERA_MARKERS,
  type CameraMarkerSpec,
  type MergeDummyAuditReport,
  type PoliteVillageAPI,
} from '../worldModule';

/**
 * Core Pass 1 World Studio Engine for "A Very Polite City".
 * - three@0.188.0 WebGLRenderer with stencil: true, SRGBColorSpace, AgX/ACESFilmic tone mapping
 * - Unified Overcast Sky PMREM IBL + Camera-Following Texel-Snapped Shadows
 * - [Smooth Fly | Ultra Look-Dev] toggle (Direct vs. GTAOPass + Bloom + OutputPass)
 * - WASD Free-Fly & Eye-Level Walk (1.65m) + Teleport Bookmarks + Hotkey [G] Scale Ghosts
 * - Software-WebGL guard with fence-sync afterDraw pacing
 */

const EYE_LEVEL_HEIGHT = 1.65;

// Zero-GC scratch vectors for camera motion
const _moveForward = new THREE.Vector3();
const _moveRight = new THREE.Vector3();
const _moveDelta = new THREE.Vector3();
const _targetPos = new THREE.Vector3();
const _targetLook = new THREE.Vector3();
const _lookMat = new THREE.Matrix4();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _sunScratch = new THREE.Vector3();
const _sunColorScratch = new THREE.Color();
const _riverSkyScratch = new THREE.Color();
const _snowGlowScratch = new THREE.Color();

function detectSoftwareWebGL(): boolean {
  const probeCanvas = document.createElement('canvas');
  const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param) ?? '');
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
}

export interface WorldEngineCallbacks {
  onTelemetry: (t: EngineTelemetry) => void;
  onGhostVisibilityChange: (visible: boolean) => void;
  onToggleHudHotkey: () => void;
  onContextLostChange: (lost: boolean) => void;
  onAssetStateChange?: () => void;
}

export class WorldEngine {
  private container: HTMLElement;
  private callbacks: WorldEngineCallbacks;
  private isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private materials: WorldMaterialBank;
  private skyRig: SkyLightingRig;
  private composerRig: LookDevComposer | null = null;
  private scaleGhosts: ScaleGhostRig;
  private debugBounds: THREE.Group;
  private lanternLights: THREE.PointLight[] = [];
  private updateMistFn: ((elapsedSec: number) => void) | null = null;
  private outerBiomeUpdateFn:
    | ((dt: number, elapsedSec: number, windStrength: number, cameraPos?: THREE.Vector3) => void)
    | null = null;
  private setGodRaysEnabledFn: ((enabled: boolean) => void) | null = null;
  private setBlossomDensityFn: ((density01: number) => void) | null = null;
  private setShutterClosureFn: ((closure01: number) => void) | null = null;
  private setDoorOpenFactorFn: ((open01: number) => void) | null = null;
  private setPotteryCartStateFn: ((state: PotteryCartState) => void) | null = null;
  private fortress: FortressBuildResult;
  private hornRig: HornRigBuildResult;
  private heroInn: HeroInnBuildResult;
  private localAssets: LocalAssetManager;
  private api: PoliteVillageAPI;
  private disposeBuiltWorld: () => void;
  private gaslampAnchors: GaslampAnchor[] = [];
  private gaslampPool: Array<{
    light: THREE.PointLight;
    anchorIdx: number;
    currentIntensity: number;
  }> = [];
  private topAnchorIndices = new Int32Array(8);
  private topAnchorDistSq = new Float32Array(8);
  private shutterCurrent = 0;
  private shutterTarget = 0;
  private doorOpenCurrent = 1;
  private doorOpenTarget = 1;
  private room101DoorCurrent = 1;
  private room101DoorTarget = 1;
  private windStrength = 0.58;
  private riverFlowSpeed = DEFAULT_RIVER_FLOW_SPEED;

  private renderMode: RenderMode = 'smooth';
  private cameraMode: CameraMode = TELEPORT_BOOKMARKS[0].preferredMode ?? 'fly';
  private flySpeed = 28;
  private yaw = 0;
  private pitch = 0;
  private lastSceneCalls = 0;
  private lastSceneTriangles = 0;

  // Input state
  private keys = new Set<string>();
  private isDraggingLook = false;
  private pointerLocked = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // Smooth bookmark transition
  private transitionActive = false;
  private transTargetPos = new THREE.Vector3();
  private transTargetYaw = 0;
  private transTargetPitch = 0;

  // Loop & timing
  private disposed = false;
  private frameId = 0;
  private timeoutId = 0;
  private lastTimeMs = performance.now();
  private elapsedSec = 0;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private currentFps = 60;
  private lastTelemetryMs = 0;
  private activeAuditCancel: (() => void) | null = null;
  private softwarePaused = false;

  constructor(container: HTMLElement, callbacks: WorldEngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareWebGL();

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      alpha: false,
      stencil: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    // Safeguard #1: Smooth Fly capped at 1.0 DPR; Ultra Look-Dev capped at <= 1.25 DPR (<= 1.5 ceiling)
    const initialPr = this.getTargetPixelRatio();
    this.renderer.setPixelRatio(initialPr);
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.cursor = 'grab';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.name = 'A_VERY_POLITE_CITY';

    this.camera = new THREE.PerspectiveCamera(56, width / height, 0.15, 2400);

    // Delegate entire 3D world construction to the zero-side-effect v3 worldModule
    const built = buildPoliteVillageWorld(this.scene, this.renderer, {
      isSoftwareGl: this.isSoftwareGl,
      initialWetness: 0.72,
      initialPreset: 'sunset',
      buildOuterBiomeFn: buildOuterBiome,
    });
    this.api = built.api;
    this.disposeBuiltWorld = built.dispose;
    this.materials = built.internals.materials;
    this.skyRig = built.internals.skyRig;
    this.fortress = built.internals.fortress;
    this.lanternLights = built.internals.lanternLights;
    this.heroInn = built.internals.heroInn;
    this.hornRig = built.internals.hornRig;
    this.gaslampAnchors = built.internals.gaslampAnchors;
    this.updateMistFn = built.internals.updateMist;
    this.setShutterClosureFn = built.internals.setShutterClosure;
    this.setDoorOpenFactorFn = built.internals.setDoorOpenFactor;
    this.setPotteryCartStateFn = built.internals.setPotteryCartState;
    if (built.internals.outerBiome) {
      this.outerBiomeUpdateFn = built.internals.outerBiome.update;
      this.setGodRaysEnabledFn = built.internals.outerBiome.setGodRaysEnabled;
      this.setBlossomDensityFn = built.internals.outerBiome.setBlossomDensity;
    }

    // Wire deterministic single-frame renderFrame(dt) hook for Playwright stepping
    built.internals.setRenderFrameImpl((dt = 1 / 60) => {
      this.api.stepWorld(dt, this.camera.position);
      this.skyRig.updateTexelSnappedShadow(this.camera);
      if (this.renderMode === 'ultra' && this.composerRig && !this.isSoftwareGl) {
        this.composerRig.render();
        const stats = this.composerRig.getLastSceneStats();
        this.lastSceneCalls = stats.calls;
        this.lastSceneTriangles = stats.triangles;
      } else {
        this.renderer.render(this.scene, this.camera);
        this.lastSceneCalls = this.renderer.info.render.calls;
        this.lastSceneTriangles = this.renderer.info.render.triangles;
      }
    });

    // Safeguard #2: Nearest-8 Dynamic Shadowless Gaslamp PointLight Pool (zero shadow overhead, smooth distance fade)
    const gaslampPoolGroup = new THREE.Group();
    gaslampPoolGroup.name = 'DYNAMIC_GASLAMP_POOL';
    for (let i = 0; i < 8; i++) {
      const pl = new THREE.PointLight(0xffb84d, 0, 16, 2);
      pl.castShadow = false;
      pl.name = `GASLAMP_POOL_0${i + 1}`;
      gaslampPoolGroup.add(pl);
      this.gaslampPool.push({
        light: pl,
        anchorIdx: -1,
        currentIntensity: 0,
      });
    }
    this.scene.add(gaslampPoolGroup);

    // Poly Haven 1K Realism Pack Live Loader (background after instant procedural boot) + Local PBR/HDRI Overrides
    this.localAssets = createLocalAssetManager(
      this.renderer,
      this.materials,
      this.skyRig,
      () => this.callbacks.onAssetStateChange?.(),
    );
    if (!this.isSoftwareGl) {
      window.setTimeout(() => {
        if (!this.disposed) this.localAssets.startPolyHavenAutoLoad();
      }, 900);
    }

    const charAnchors = new THREE.Group();
    charAnchors.name = 'CHARACTER_ANCHORS';
    this.scene.add(charAnchors);

    // Hotkey [G] Scale Ghosts & Debug Bounds Overlay (built after all footprints register)
    this.scaleGhosts = createScaleGhostRig(this.scene);
    this.debugBounds = buildDebugBoundsGroup();
    this.scene.add(this.debugBounds);

    // Start at Main Avenue Archway bookmark under Sunset preset (~7.58° West -X)
    this.snapToBookmark(TELEPORT_BOOKMARKS[0]);
    this.materials.updateCameraPos(this.camera.position);
    this.outerBiomeUpdateFn?.(0.016, 0, this.windStrength, this.camera.position);
    this.updateNearestGaslamps(1, true);

    // Pre-warm shaders once on GPU
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.bindEvents();
    this.lastTimeMs = performance.now();

    // Programmatic verification & Episode-01 Director hooks (cleaned up in dispose)
    const win = window as unknown as Record<string, unknown>;
    win.triggerEastGateSlam = () => this.triggerEastGateSlam();
    win.exportAnchorsManifest = () => this.exportAnchorsJson();
    win.__politeCityStudio = {
      setPaused: (paused: boolean) => {
        this.softwarePaused = paused;
      },
      setTimeOfDay: (preset: TimeOfDayPreset) => {
        this.setTimeOfDay(preset);
      },
      setRedEyeMix: (mix01: number) => {
        this.setRedEyeMix(mix01);
      },
      setInnCutaway: (enabled: boolean) => {
        this.setInnCutaway(enabled);
      },
      setRoom101DoorOpen: (open: boolean) => {
        this.setRoom101DoorOpen(open);
        this.room101DoorCurrent = open ? 1 : 0;
        this.heroInn.setRoom101DoorFactor(this.room101DoorCurrent);
      },
      setShutterState: (state: ShutterState) => {
        this.setShutterState(state);
        this.shutterCurrent = state === 'slammed' ? 1 : 0;
        this.setShutterClosureFn?.(this.shutterCurrent);
        this.heroInn.setShutterClosure(this.shutterCurrent);
      },
      triggerHeroSpikeBend: () => this.triggerHeroSpikeBend(),
      setHeroSpikeBend: (bend01: number) => this.setHeroSpikeBend(bend01),
      resetHeroSpikeBend: () => this.resetHeroSpikeBend(),
      getHeroSpikeBend: () => this.getHeroSpikeBend(),
      crackRoom101Latch: () => this.crackRoom101Latch(),
      resetRoom101Latch: () => this.resetRoom101Latch(),
      isRoom101LatchCracked: () => this.isRoom101LatchCracked(),
      setTeacupRippleMode: (mode: TeacupRippleMode) => this.setTeacupRippleMode(mode),
      getTeacupRippleMode: () => this.getTeacupRippleMode(),
      shatterGearPin: () => this.shatterGearPin(),
      resetGearPin: () => this.resetGearPin(),
      isGearPinShattered: () => this.isGearPinShattered(),
      getWheelAngularVelocity: () => this.getWheelAngularVelocity(),
      triggerEastGateSlam: () => this.triggerEastGateSlam(),
      resetEastGate: () => this.resetEastGate(),
      isEastGateSlammed: () => this.isEastGateSlammed(),
      getEastGateClearHeightM: () => this.getEastGateClearHeightM(),
      stepSim: (dtSec: number) => {
        const steps = Math.max(1, Math.ceil(dtSec / 0.05));
        const subDt = dtSec / steps;
        for (let i = 0; i < steps; i++) {
          this.elapsedSec += subDt;
          this.fortress.update(subDt);
          this.heroInn.update(subDt, this.elapsedSec);
          this.hornRig.update(subDt, this.elapsedSec, this.riverFlowSpeed);
          this.materials.updateRiverFlow(subDt, this.elapsedSec, this.riverFlowSpeed);
          this.materials.updateWind(this.elapsedSec, this.windStrength);
        }
        this.renderer.render(this.scene, this.camera);
        this.lastSceneCalls = this.renderer.info.render.calls;
        this.lastSceneTriangles = this.renderer.info.render.triangles;
      },
      jumpTo: (pos: [number, number, number], lookAt: [number, number, number]) => {
        this.cameraMode = 'fly';
        this.snapToBookmark({
          id: 'custom_inspect',
          label: 'Inspect',
          description: '',
          position: pos,
          lookAt,
          preferredMode: 'fly',
        });
        this.materials.updateCameraPos(this.camera.position);
        this.outerBiomeUpdateFn?.(0.016, this.elapsedSec, this.windStrength, this.camera.position);
        this.fortress.update(0.016);
        this.heroInn.update(0.016, this.elapsedSec);
        this.hornRig.update(0.016, this.elapsedSec, this.riverFlowSpeed);
        this.updateMistFn?.(this.elapsedSec);
        this.renderer.render(this.scene, this.camera);
        this.lastSceneCalls = this.renderer.info.render.calls;
        this.lastSceneTriangles = this.renderer.info.render.triangles;
      },
      captureViewPng: (pos: [number, number, number], lookAt: [number, number, number]) => {
        this.cameraMode = 'fly';
        this.snapToBookmark({
          id: 'custom_inspect',
          label: 'Inspect',
          description: '',
          position: pos,
          lookAt,
          preferredMode: 'fly',
        });
        this.materials.updateCameraPos(this.camera.position);
        this.outerBiomeUpdateFn?.(0.016, this.elapsedSec, this.windStrength, this.camera.position);
        this.fortress.update(0.016);
        this.heroInn.update(0.016, this.elapsedSec);
        this.hornRig.update(0.016, this.elapsedSec, this.riverFlowSpeed);
        this.updateMistFn?.(this.elapsedSec);
        this.renderer.render(this.scene, this.camera);
        this.lastSceneCalls = this.renderer.info.render.calls;
        this.lastSceneTriangles = this.renderer.info.render.triangles;
        return this.renderer.domElement.toDataURL('image/png');
      },
      api: this.api,
      runMergeDummyAudit: () => this.runMergeDummyAudit(),
      setMergeDummyPreview: (enabled: boolean) => this.setMergeDummyPreview(enabled),
      jumpToCameraMarker: (id: CameraMarkerSpec['id']) => {
        const m = V3_CAMERA_MARKERS.find((c) => c.id === id);
        if (!m) return false;
        this.camera.fov = m.fov;
        this.camera.updateProjectionMatrix();
        this.cameraMode = 'fly';
        this.snapToBookmark({
          id: m.id,
          label: m.id,
          description: '',
          position: m.pos,
          lookAt: m.lookAt,
          preferredMode: 'fly',
        });
        this.materials.updateCameraPos(this.camera.position);
        this.outerBiomeUpdateFn?.(0.016, this.elapsedSec, this.windStrength, this.camera.position);
        this.renderer.render(this.scene, this.camera);
        this.lastSceneCalls = this.renderer.info.render.calls;
        this.lastSceneTriangles = this.renderer.info.render.triangles;
        return true;
      },
      runAudit: () =>
        new Promise<AuditReport>((resolve) => {
          this.runWorldAudit((report) => {
            if (report.status === 'complete') resolve(report);
          });
        }),
      getAnchorsManifest: () => buildAnchorsManifest(this.scene),
      exportAnchorsManifest: () => this.exportAnchorsJson(),
      getStats: () => {
        const seenTex = new Set<THREE.Texture>();
        let maxTexDim = 0;
        let estVramBytes = 0;
        this.scene.traverse((obj) => {
          const mats = (obj as THREE.Mesh).material;
          const list = Array.isArray(mats) ? mats : mats ? [mats] : [];
          for (const m of list) {
            for (const val of Object.values(m as unknown as Record<string, unknown>)) {
              if (val instanceof THREE.Texture && !seenTex.has(val)) {
                seenTex.add(val);
                const img = val.image as { width?: number; height?: number } | undefined;
                const w = img?.width ?? 0;
                const h = img?.height ?? 0;
                if (w > maxTexDim) maxTexDim = w;
                if (h > maxTexDim) maxTexDim = h;
                if (w > 0 && h > 0) estVramBytes += Math.round(w * h * 4 * 1.33);
              }
            }
          }
        });
        return {
          drawCalls: this.lastSceneCalls,
          triangles: this.lastSceneTriangles,
          textureCount: seenTex.size,
          maxTextureDim: maxTexDim,
          estTextureVramMB: Number((estVramBytes / (1024 * 1024)).toFixed(2)),
          shadowMapType: this.renderer.shadowMap.type,
          isPcfShadowMap: this.renderer.shadowMap.type === THREE.PCFShadowMap,
          isSoftwareGl: this.isSoftwareGl,
        };
      },
    };

    if (this.isSoftwareGl) {
      this.timeoutId = window.setTimeout(this.tick, 50);
    } else {
      this.tick();
    }
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);

    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    dom.addEventListener('dblclick', this.handleDoubleClick);
    dom.addEventListener('wheel', this.handleWheel, { passive: false });
    dom.addEventListener('webglcontextlost', this.handleContextLost, false);
    dom.addEventListener('webglcontextrestored', this.handleContextRestored, false);
  }

  private unbindEvents(): void {
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);

    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    dom.removeEventListener('dblclick', this.handleDoubleClick);
    dom.removeEventListener('wheel', this.handleWheel);
    dom.removeEventListener('webglcontextlost', this.handleContextLost);
    dom.removeEventListener('webglcontextrestored', this.handleContextRestored);
  }

  private getTargetPixelRatio(): number {
    if (this.isSoftwareGl) return 1;
    // Safeguard #1: Keep Smooth Fly capped at 1.0 DPR and Ultra Look-Dev capped at <= 1.25 DPR
    if (this.renderMode === 'ultra') {
      return Math.min(window.devicePixelRatio || 1, 1.25);
    }
    return 1;
  }

  private applyViewportResolution(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const pr = this.getTargetPixelRatio();
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(width, height);
    if (this.composerRig && this.renderMode === 'ultra') {
      this.composerRig.resize(width, height, pr);
    }
  }

  private handleResize = (): void => {
    this.applyViewportResolution();
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    const code = e.code;
    if (code === 'KeyG' && !e.repeat) {
      const visible = this.scaleGhosts.toggle(this.camera);
      this.callbacks.onGhostVisibilityChange(visible);
      return;
    }
    if (code === 'KeyH' && !e.repeat) {
      this.callbacks.onToggleHudHotkey();
      return;
    }

    if (
      code === 'KeyW' ||
      code === 'KeyA' ||
      code === 'KeyS' ||
      code === 'KeyD' ||
      code === 'Space' ||
      code === 'KeyE' ||
      code === 'KeyQ' ||
      code === 'KeyC' ||
      code === 'ShiftLeft' ||
      code === 'ShiftRight' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight'
    ) {
      this.transitionActive = false;
      this.keys.add(code);
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private handleBlur = (): void => {
    this.keys.clear();
    this.isDraggingLook = false;
  };

  private handlePointerLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.renderer.domElement;
    this.renderer.domElement.style.cursor = this.pointerLocked ? 'none' : 'grab';
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    this.transitionActive = false;
    this.isDraggingLook = true;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.renderer.domElement.style.cursor = 'grabbing';
  };

  private handleDoubleClick = (): void => {
    const dom = this.renderer.domElement;
    if (document.pointerLockElement !== dom && dom.requestPointerLock) {
      try {
        dom.requestPointerLock();
      } catch {
        // Fallback drag-look already active in sandboxed iframes
      }
    }
  };

  private handlePointerMove = (e: PointerEvent): void => {
    let dx = 0;
    let dy = 0;

    if (this.pointerLocked) {
      dx = e.movementX;
      dy = e.movementY;
    } else if (this.isDraggingLook) {
      dx = e.clientX - this.lastPointerX;
      dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    } else {
      return;
    }

    this.transitionActive = false;
    const sensitivity = this.pointerLocked ? 0.0021 : 0.0036;
    this.yaw -= dx * sensitivity;
    this.pitch = Math.max(
      -Math.PI * 0.48,
      Math.min(Math.PI * 0.48, this.pitch - dy * sensitivity),
    );
    this.applyCameraRotation();
  };

  private handlePointerUp = (): void => {
    this.isDraggingLook = false;
    if (!this.pointerLocked) {
      this.renderer.domElement.style.cursor = 'grab';
    }
  };

  private handleWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.transitionActive = false;
    // Scroll moves smoothly forward/backward along view direction
    this.camera.getWorldDirection(_moveForward);
    const step = -Math.sign(e.deltaY) * Math.max(2.0, this.flySpeed * 0.18);
    this.camera.position.addScaledVector(_moveForward, step);
    if (this.cameraMode === 'walk') {
      const gy = this.getWalkSurfaceY(
        this.camera.position.x,
        this.camera.position.z,
        this.camera.position.y,
      );
      this.camera.position.y = gy + EYE_LEVEL_HEIGHT;
    }
  };

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.callbacks.onContextLostChange(true);
  };

  private handleContextRestored = (): void => {
    this.callbacks.onContextLostChange(false);
  };

  private applyCameraRotation(): void {
    _euler.set(this.pitch, this.yaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(_euler);
  }

  private computeLookYawPitch(
    pos: [number, number, number],
    lookAt: [number, number, number],
  ): { yaw: number; pitch: number } {
    _targetPos.set(...pos);
    _targetLook.set(...lookAt);
    _lookMat.lookAt(_targetPos, _targetLook, THREE.Object3D.DEFAULT_UP);
    _euler.setFromRotationMatrix(_lookMat, 'YXZ');
    return { yaw: _euler.y, pitch: _euler.x };
  }

  public snapToBookmark(bm: TeleportBookmark): void {
    this.transitionActive = false;
    this.camera.position.set(...bm.position);
    const { yaw, pitch } = this.computeLookYawPitch(bm.position, bm.lookAt);
    this.yaw = yaw;
    this.pitch = pitch;
    this.applyCameraRotation();
  }

  public teleportToBookmark(bm: TeleportBookmark): void {
    if (bm.preferredMode) {
      this.cameraMode = bm.preferredMode;
    }
    if (this.isSoftwareGl) {
      this.snapToBookmark(bm);
      return;
    }
    this.transTargetPos.set(...bm.position);
    const { yaw, pitch } = this.computeLookYawPitch(bm.position, bm.lookAt);
    this.transTargetYaw = yaw;
    this.transTargetPitch = pitch;
    this.transitionActive = true;
  }

  public teleportToPosition(pos: [number, number, number]): void {
    const viewOffset: [number, number, number] = [pos[0] - 8, pos[1] + 4.5, pos[2] + 8];
    this.transTargetPos.set(...viewOffset);
    const { yaw, pitch } = this.computeLookYawPitch(viewOffset, pos);
    this.transTargetYaw = yaw;
    this.transTargetPitch = pitch;
    this.transitionActive = true;
  }

  public setRenderMode(mode: RenderMode): void {
    this.renderMode = mode;
    // Smooth Fly uses crisp 1024px shadow map & zero post-processing; Ultra Look-Dev uses 2048px + lazy composer
    this.skyRig.setShadowMapSize(mode === 'ultra' ? 2048 : 1024);
    if (mode === 'ultra' && !this.isSoftwareGl && !this.composerRig) {
      const width = Math.max(1, this.container.clientWidth);
      const height = Math.max(1, this.container.clientHeight);
      const ultraPr = Math.min(window.devicePixelRatio || 1, 1.25);
      this.composerRig = createLookDevComposer(
        this.renderer,
        this.scene,
        this.camera,
        width,
        height,
        ultraPr,
      );
    }
    this.applyViewportResolution();
  }

  private getWalkSurfaceY(x: number, z: number, currentY: number): number {
    // Support walkable 2-story Hero Inn (1F Lobby y = 0.42m, 2F Room 101 y = 3.96m)
    if (
      Math.abs(x - HERO_INN_LOT.x) < HERO_INN_LOT.width * 0.5 - 0.35 &&
      Math.abs(z - HERO_INN_LOT.z) < HERO_INN_LOT.depth * 0.5 - 0.35
    ) {
      return currentY > 4.2 ? 3.96 : 0.42;
    }
    return getGroundY(x, z);
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    if (mode === 'walk') {
      const gy = this.getWalkSurfaceY(
        this.camera.position.x,
        this.camera.position.z,
        this.camera.position.y,
      );
      this.camera.position.y = gy + EYE_LEVEL_HEIGHT;
    }
  }

  public setFlySpeed(speed: number): void {
    this.flySpeed = Math.max(4, Math.min(120, speed));
  }

  public setTimeOfDay(preset: TimeOfDayPreset): void {
    this.skyRig.setPreset(
      preset,
      this.lanternLights,
      this.materials.lanternEmissive,
      this.materials.windowGlassWarm,
      this.materials.gaslampHaloMat,
    );
    this.materials.updateSunLighting(
      this.skyRig.getSunDirection(_sunScratch),
      this.skyRig.getSunIntensityNorm(),
      this.skyRig.getSunColor(_sunColorScratch),
      this.skyRig.getRiverSkyColor(_riverSkyScratch),
      this.skyRig.getSnowAlpenglow(_snowGlowScratch),
    );
    // Automatic Loop-20 curfew rules:
    // - Full Moon & Red-Eye Sky: town shutters slam shut and street doors lock.
    // - Sunset & Dawn: shutters open and street doors unlock.
    // (East Gatehouse remains propped half-open at ~2.14m clear until triggerEastGateSlam() is called.)
    if (preset === 'night_1' || preset === 'full_moon' || preset === 'red_eye') {
      this.shutterTarget = 1;
      this.doorOpenTarget = 0;
    } else {
      this.shutterTarget = 0;
      this.doorOpenTarget = 1;
    }
    this.hornRig.setRedEyeMix(this.skyRig.getRedEyeMix());
  }

  public setRedEyeMix(mix01: number): void {
    this.api.setRedEyeMix(mix01);
  }

  public getRedEyeMix(): number {
    return this.api.getRedEyeMix();
  }

  public getApi(): PoliteVillageAPI {
    return this.api;
  }

  public runMergeDummyAudit(): MergeDummyAuditReport {
    return this.api.runMergeDummyAudit();
  }

  public setMergeDummyPreview(enabled: boolean): void {
    this.api.setMergeDummyPreview(enabled);
  }

  public isMergeDummyPreviewEnabled(): boolean {
    return this.api.isMergeDummyPreviewEnabled();
  }

  public setShutterState(state: ShutterState): void {
    this.shutterTarget = state === 'slammed' ? 1 : 0;
    this.doorOpenTarget = state === 'slammed' ? 0 : 1;
  }

  public setPotteryCartState(state: PotteryCartState): void {
    this.setPotteryCartStateFn?.(state);
  }

  public setInnCutaway(enabled: boolean): void {
    this.heroInn.setCutaway(enabled);
  }

  public setRoom101DoorOpen(open: boolean): void {
    this.room101DoorTarget = open ? 1 : 0;
  }

  public triggerHeroSpikeBend(): void {
    this.fortress.triggerHeroSpikeBend();
  }

  public setHeroSpikeBend(bend01: number): void {
    this.fortress.setHeroSpikeBend(bend01);
  }

  public resetHeroSpikeBend(): void {
    this.fortress.resetHeroSpikeBend();
  }

  public getHeroSpikeBend(): number {
    return this.fortress.getHeroSpikeBend();
  }

  public crackRoom101Latch(): void {
    this.heroInn.crackRoom101Latch();
  }

  public resetRoom101Latch(): void {
    this.heroInn.resetRoom101Latch();
  }

  public isRoom101LatchCracked(): boolean {
    return this.heroInn.isRoom101LatchCracked();
  }

  public setTeacupRippleMode(mode: TeacupRippleMode): void {
    this.heroInn.setTeacupRippleMode(mode);
  }

  public getTeacupRippleMode(): TeacupRippleMode {
    return this.heroInn.getTeacupRippleMode();
  }

  public shatterGearPin(): void {
    this.hornRig.shatterGearPin();
  }

  public resetGearPin(): void {
    this.hornRig.resetGearPin();
  }

  public isGearPinShattered(): boolean {
    return this.hornRig.isGearPinShattered();
  }

  public getWheelAngularVelocity(): number {
    return this.hornRig.getWheelAngularVelocity();
  }

  public triggerEastGateSlam(): void {
    this.fortress.triggerEastGateSlam();
  }

  public resetEastGate(): void {
    this.fortress.resetEastGate();
  }

  public isEastGateSlammed(): boolean {
    return this.fortress.isEastGateSlammed();
  }

  public getEastGateClearHeightM(): number {
    return this.fortress.getEastGateClearHeightM();
  }

  public setTextureSourceMode(mode: TextureSourceMode): void {
    this.localAssets.setTextureSourceMode(mode);
  }

  public getPolyHavenStatus(): PolyHavenPackStatus {
    return this.localAssets.getPolyHavenStatus();
  }

  public triggerHornBlast(): void {
    this.hornRig.triggerBlast();
  }

  public getAnchorsManifest(): AnchorsManifestDocument {
    return buildAnchorsManifest(this.scene);
  }

  public getLocalPbrSlots(): LocalPbrSlotState[] {
    return this.localAssets.getSlotStates();
  }

  public getActiveHdriName(): string | null {
    return this.localAssets.getActiveHdriName();
  }

  public async applyLocalPbrFiles(
    slotId: LocalPbrSlotId,
    files: File[],
  ): Promise<LocalPbrLoadSummary> {
    return this.localAssets.applyFilesToSlot(slotId, files);
  }

  public async loadLocalHdri(file: File): Promise<string> {
    return this.localAssets.loadHdriFile(file);
  }

  public updateLocalPbrParams(
    slotId: LocalPbrSlotId,
    uvRepeat: number,
    normalScale: number,
  ): void {
    this.localAssets.updateSlotParams(slotId, uvRepeat, normalScale);
  }

  public resetLocalPbrSlot(slotId: LocalPbrSlotId): void {
    this.localAssets.resetSlot(slotId);
  }

  public resetLocalHdri(): void {
    this.localAssets.resetHdri();
  }

  public setWetness(wetness: number): void {
    this.materials.updateWetness(wetness);
  }

  public setWindStrength(strength: number): void {
    this.windStrength = Math.max(0, Math.min(1, strength));
    this.materials.updateWind(this.elapsedSec, this.windStrength);
  }

  public setRiverFlowSpeed(speed: number): void {
    this.riverFlowSpeed = Math.max(
      MIN_RIVER_FLOW_SPEED,
      Math.min(MAX_RIVER_FLOW_SPEED, speed),
    );
  }

  public setGodRaysEnabled(enabled: boolean): void {
    this.setGodRaysEnabledFn?.(enabled);
  }

  public setBlossomDensity(density01: number): void {
    this.setBlossomDensityFn?.(density01);
  }

  public setDebugBoundsVisible(visible: boolean): void {
    this.debugBounds.visible = visible;
    this.scene.traverse((obj) => {
      if (obj.userData?.isAnchorDebugHelper) {
        obj.visible = visible;
      }
    });
  }

  public toggleScaleGhosts(): boolean {
    const vis = this.scaleGhosts.toggle(this.camera);
    this.callbacks.onGhostVisibilityChange(vis);
    return vis;
  }

  public dropScaleGhostsHere(): void {
    this.scaleGhosts.dropInFrontOfCamera(this.camera);
    this.callbacks.onGhostVisibilityChange(true);
  }

  public runWorldAudit(onProgress: (report: AuditReport) => void): void {
    if (this.activeAuditCancel) {
      this.activeAuditCancel();
    }
    const handle = runWorldAuditAsync(this.scene, onProgress, {
      drawCalls: this.lastSceneCalls,
      triangles: this.lastSceneTriangles,
      fps: this.currentFps,
      shadowMapSize: this.skyRig.getShadowMapSize(),
    });
    this.activeAuditCancel = handle.cancel;
  }

  public async exportGlb(zone: ExportZone): Promise<GlbExportResult> {
    return exportSceneToGlb(this.scene, zone);
  }

  public exportAnchorsJson(): AnchorsManifestExportResult {
    return exportAnchorsManifest(this.scene);
  }

  private updateCamera(dt: number): void {
    if (this.transitionActive) {
      const alpha = 1 - Math.exp(-6.5 * dt);
      this.camera.position.lerp(this.transTargetPos, alpha);

      // Shortest-angle yaw interpolation
      let yawDiff = this.transTargetYaw - this.yaw;
      while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
      this.yaw += yawDiff * alpha;
      this.pitch += (this.transTargetPitch - this.pitch) * alpha;
      this.applyCameraRotation();

      if (
        this.camera.position.distanceTo(this.transTargetPos) < 0.08 &&
        Math.abs(yawDiff) < 0.004 &&
        Math.abs(this.transTargetPitch - this.pitch) < 0.004
      ) {
        this.camera.position.copy(this.transTargetPos);
        this.yaw = this.transTargetYaw;
        this.pitch = this.transTargetPitch;
        this.applyCameraRotation();
        this.transitionActive = false;
      }
      return;
    }

    const sprint =
      this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 2.5 : 1.0;
    const baseSpeed = this.cameraMode === 'walk' ? 6.5 : this.flySpeed;
    const speed = baseSpeed * sprint;

    const fwdInput =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const sideInput =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    const vertInput =
      (this.keys.has('Space') || this.keys.has('KeyE') ? 1 : 0) -
      (this.keys.has('KeyQ') || this.keys.has('KeyC') ? 1 : 0);

    if (fwdInput !== 0 || sideInput !== 0 || (this.cameraMode === 'fly' && vertInput !== 0)) {
      this.camera.getWorldDirection(_moveForward);
      if (this.cameraMode === 'walk') {
        _moveForward.y = 0;
        if (_moveForward.lengthSq() > 1e-4) _moveForward.normalize();
      }
      _moveRight.crossVectors(_moveForward, THREE.Object3D.DEFAULT_UP).normalize();

      _moveDelta.set(0, 0, 0);
      _moveDelta.addScaledVector(_moveForward, fwdInput);
      _moveDelta.addScaledVector(_moveRight, sideInput);
      if (this.cameraMode === 'fly') {
        _moveDelta.y += vertInput;
      }
      if (_moveDelta.lengthSq() > 0) {
        _moveDelta.normalize().multiplyScalar(speed * dt);
        this.camera.position.add(_moveDelta);
      }
    }

    // Clamp to world basin limits & enforce Eye-Level Walk height smoothly
    this.camera.position.x = Math.max(-950, Math.min(1100, this.camera.position.x));
    this.camera.position.z = Math.max(-920, Math.min(920, this.camera.position.z));

    const groundY = this.getWalkSurfaceY(
      this.camera.position.x,
      this.camera.position.z,
      this.camera.position.y,
    );
    if (this.cameraMode === 'walk') {
      const targetY = groundY + EYE_LEVEL_HEIGHT;
      this.camera.position.y = THREE.MathUtils.damp(
        this.camera.position.y,
        targetY,
        14,
        dt,
      );
    } else {
      const minY = getGroundY(this.camera.position.x, this.camera.position.z) + 0.65;
      if (this.camera.position.y < minY) {
        this.camera.position.y = minY;
      }
    }
  }

  /**
   * Safeguard #2: Shadowless Nearest-8 Dynamic Gaslamp Pool with sticky slot assignment
   * and smooth distance attenuation (28m..54m smoothstep) + intensity damping so lights
   * NEVER abruptly pop on/off while walking or flying.
   */
  private updateNearestGaslamps(dt: number, snap: boolean): void {
    const anchors = this.gaslampAnchors;
    const pool = this.gaslampPool;
    if (anchors.length === 0 || pool.length === 0) return;

    const cx = this.camera.position.x;
    const cy = this.camera.position.y;
    const cz = this.camera.position.z;
    const poolSize = pool.length;

    const topIdx = this.topAnchorIndices;
    const topDistSq = this.topAnchorDistSq;
    for (let k = 0; k < poolSize; k++) {
      topIdx[k] = -1;
      topDistSq[k] = 1e12;
    }

    // Find 8 closest gaslamp anchors to camera (zero heap allocations)
    for (let i = 0; i < anchors.length; i++) {
      const a = anchors[i];
      const dx = a.x - cx;
      const dy = (a.y - cy) * 0.55;
      const dz = a.z - cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= topDistSq[poolSize - 1]) continue;

      let pos = poolSize - 1;
      while (pos > 0 && d2 < topDistSq[pos - 1]) {
        topDistSq[pos] = topDistSq[pos - 1];
        topIdx[pos] = topIdx[pos - 1];
        pos--;
      }
      topDistSq[pos] = d2;
      topIdx[pos] = i;
    }

    const baseIntensity = this.skyRig.getGaslampIntensity();
    const fadeStart = 28;
    const fadeEnd = 54;
    const computeTargetIntensity = (anchorIdx: number): number => {
      if (anchorIdx < 0) return 0;
      const a = anchors[anchorIdx];
      const dist = Math.hypot(a.x - cx, (a.y - cy) * 0.55, a.z - cz);
      if (dist >= fadeEnd) return 0;
      if (dist <= fadeStart) return baseIntensity;
      const t = (dist - fadeStart) / (fadeEnd - fadeStart);
      const smooth = t * t * (3 - 2 * t);
      return baseIntensity * (1 - smooth);
    };

    if (snap) {
      for (let s = 0; s < poolSize; s++) {
        const slot = pool[s];
        const aIdx = topIdx[s];
        slot.anchorIdx = aIdx;
        if (aIdx >= 0) {
          const a = anchors[aIdx];
          slot.light.position.set(a.x, a.y, a.z);
          slot.currentIntensity = computeTargetIntensity(aIdx);
          slot.light.intensity = slot.currentIntensity;
        } else {
          slot.currentIntensity = 0;
          slot.light.intensity = 0;
        }
      }
      return;
    }

    // Track which top-8 anchors are already owned by a sticky pool slot
    let claimedMask = 0;
    let keepSlotMask = 0;
    for (let s = 0; s < poolSize; s++) {
      const curIdx = pool[s].anchorIdx;
      if (curIdx < 0) continue;
      for (let k = 0; k < poolSize; k++) {
        if (topIdx[k] === curIdx) {
          claimedMask |= 1 << k;
          keepSlotMask |= 1 << s;
          break;
        }
      }
    }

    // Update each slot: keep sticky slots smoothly damped; gracefully fade out retiring slots before reassigning
    for (let s = 0; s < poolSize; s++) {
      const slot = pool[s];
      if ((keepSlotMask & (1 << s)) !== 0) {
        const target = computeTargetIntensity(slot.anchorIdx);
        slot.currentIntensity = THREE.MathUtils.damp(slot.currentIntensity, target, 8.5, dt);
        slot.light.intensity = slot.currentIntensity;
        continue;
      }

      // Slot's previous anchor left top-8: fade smoothly down to ~0 before reassigning (zero pop!)
      if (slot.currentIntensity > 0.35) {
        slot.currentIntensity = THREE.MathUtils.damp(slot.currentIntensity, 0, 12.0, dt);
        slot.light.intensity = slot.currentIntensity;
        continue;
      }

      // Find next unclaimed top-8 anchor
      let nextAnchor = -1;
      for (let k = 0; k < poolSize; k++) {
        if ((claimedMask & (1 << k)) === 0 && topIdx[k] >= 0) {
          claimedMask |= 1 << k;
          nextAnchor = topIdx[k];
          break;
        }
      }

      slot.anchorIdx = nextAnchor;
      if (nextAnchor >= 0) {
        const a = anchors[nextAnchor];
        slot.light.position.set(a.x, a.y, a.z);
        const target = computeTargetIntensity(nextAnchor);
        slot.currentIntensity = THREE.MathUtils.damp(0, target, 8.5, dt);
        slot.light.intensity = slot.currentIntensity;
      } else {
        slot.currentIntensity = 0;
        slot.light.intensity = 0;
      }
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync !== 'function') {
      this.timeoutId = window.setTimeout(cb, 900);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (state === gl.UNSIGNALED) {
        this.timeoutId = window.setTimeout(poll, 15);
      } else {
        if (sync) gl.deleteSync(sync);
        this.timeoutId = window.setTimeout(cb, 900);
      }
    };
    this.timeoutId = window.setTimeout(poll, 15);
  }

  private tick = (): void => {
    if (this.disposed) return;
    if (this.isSoftwareGl && this.softwarePaused) {
      this.timeoutId = window.setTimeout(this.tick, 250);
      return;
    }

    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastTimeMs) / 1000);
    this.lastTimeMs = now;
    this.elapsedSec += dt;

    this.fpsAccum += dt;
    this.fpsFrames++;
    if (this.fpsAccum >= 0.4) {
      this.currentFps = Math.round(this.fpsFrames / this.fpsAccum);
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    // 1. Update damped camera navigation
    this.updateCamera(dt);

    // 2. Update black-silt river rapids, rolling wind shaders, 90m shadow camera pos, drifting leaves,
    // fortress triggers (East Gate slam + bending spike), Room 101 teacup/latch, & 16m waterwheel
    this.materials.updateRiverFlow(dt, this.elapsedSec, this.riverFlowSpeed);
    this.materials.updateWind(this.elapsedSec, this.windStrength);
    this.materials.updateCameraPos(this.camera.position);
    this.outerBiomeUpdateFn?.(
      dt,
      this.elapsedSec,
      this.windStrength,
      this.camera.position,
    );
    this.fortress.update(dt);
    this.heroInn.update(dt, this.elapsedSec);
    this.hornRig.update(dt, this.elapsedSec, this.riverFlowSpeed);
    this.updateMistFn?.(this.elapsedSec);

    // 2b. Smoothly damp rotatable wooden shutters across town houses AND Hero Inn Room 101
    if (Math.abs(this.shutterTarget - this.shutterCurrent) > 0.0005) {
      this.shutterCurrent = THREE.MathUtils.damp(
        this.shutterCurrent,
        this.shutterTarget,
        11,
        dt,
      );
      if (Math.abs(this.shutterTarget - this.shutterCurrent) < 0.002) {
        this.shutterCurrent = this.shutterTarget;
      }
      this.setShutterClosureFn?.(this.shutterCurrent);
      this.heroInn.setShutterClosure(this.shutterCurrent);
    }

    // 2b-ii. Smoothly damp arched town street doors (East Gatehouse portcullis stays propped half-open at ~2.14m until triggerEastGateSlam)
    if (
      this.setDoorOpenFactorFn &&
      Math.abs(this.doorOpenTarget - this.doorOpenCurrent) > 0.0005
    ) {
      this.doorOpenCurrent = THREE.MathUtils.damp(
        this.doorOpenCurrent,
        this.doorOpenTarget,
        8.5,
        dt,
      );
      if (Math.abs(this.doorOpenTarget - this.doorOpenCurrent) < 0.002) {
        this.doorOpenCurrent = this.doorOpenTarget;
      }
      this.setDoorOpenFactorFn(this.doorOpenCurrent);
    }

    // 2b-iii. Smoothly damp interactive ground-floor Room 101 wooden door
    if (Math.abs(this.room101DoorTarget - this.room101DoorCurrent) > 0.0005) {
      this.room101DoorCurrent = THREE.MathUtils.damp(
        this.room101DoorCurrent,
        this.room101DoorTarget,
        9.0,
        dt,
      );
      if (Math.abs(this.room101DoorTarget - this.room101DoorCurrent) < 0.002) {
        this.room101DoorCurrent = this.room101DoorTarget;
      }
      this.heroInn.setRoom101DoorFactor(this.room101DoorCurrent);
    }

    // 2c. Nearest-8 Dynamic Shadowless Gaslamp Pool (smooth distance fade & sticky slots -> zero pop!)
    this.updateNearestGaslamps(dt, false);

    // 3. Camera-following texel-snapped directional shadows
    this.skyRig.updateTexelSnappedShadow(this.camera);

    // 4. Dual render pipeline: Smooth Fly direct (DPR 1.0) vs. Ultra Look-Dev composer (DPR <= 1.25)
    if (this.renderMode === 'ultra' && this.composerRig && !this.isSoftwareGl) {
      this.composerRig.render();
      const stats = this.composerRig.getLastSceneStats();
      this.lastSceneCalls = stats.calls;
      this.lastSceneTriangles = stats.triangles;
    } else {
      this.renderer.render(this.scene, this.camera);
      this.lastSceneCalls = this.renderer.info.render.calls;
      this.lastSceneTriangles = this.renderer.info.render.triangles;
    }

    // 5. Throttled telemetry push (~8Hz) to keep React HUD crisp with zero render jitter
    if (now - this.lastTelemetryMs > 125) {
      this.lastTelemetryMs = now;
      const yawDeg = (((-this.yaw * 180) / Math.PI) % 360 + 360) % 360;
      this.callbacks.onTelemetry({
        x: this.camera.position.x,
        y: this.camera.position.y,
        z: this.camera.position.z,
        yawDeg,
        drawCalls: this.lastSceneCalls,
        triangles: this.lastSceneTriangles,
        fps: this.currentFps,
        isSoftwareGl: this.isSoftwareGl,
        ghostsVisible: this.scaleGhosts.isVisible(),
        pointerLocked: this.pointerLocked,
      });
    }

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.timeoutId);
    if (this.activeAuditCancel) this.activeAuditCancel();
    this.unbindEvents();

    if (document.pointerLockElement === this.renderer.domElement) {
      document.exitPointerLock?.();
    }

    this.scaleGhosts.dispose();
    this.localAssets.dispose();
    this.composerRig?.dispose();
    this.disposeBuiltWorld();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    const win = window as unknown as Record<string, unknown>;
    delete win.__politeCityStudio;
    delete win.triggerEastGateSlam;
    delete win.exportAnchorsManifest;
  }
}
