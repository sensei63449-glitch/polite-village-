import * as THREE from 'three';
import {
  type PotteryCartState,
  type TeacupRippleMode,
  type TimeOfDayPreset,
} from './types/world';
import { disposeObject3D } from './engine/dispose';
import {
  buildAnchorsManifest,
  MERGE_CONTRACT_VERSION,
  type AnchorsManifestDocument,
} from './engine/exporter';
import { createWorldMaterialBank, type WorldMaterialBank } from './engine/materials';
import {
  buildMergeDummyPreview,
  clearMergeDummyPreview,
  runMergeDummyAudit,
  type MergeDummyAuditReport,
} from './engine/mergeDummyAudit';
import { createLookDevComposer, type LookDevComposer } from './engine/postProcessing';
import { createPRNG } from './engine/prng';
import { createSkyLightingRig, type SkyLightingRig } from './engine/skyLighting';
import { clearSolidFootprints } from './engine/spatialLock';
import {
  V3_CAMERA_MARKERS,
  checkCameraLOS,
  createStaticColliderSet,
  createWalkableGroundSampler,
  pushOutEastGateSlam,
  resolveCapsuleCollision,
  resolveCollision,
  sampleEscapeRoute,
  type CameraLosResult,
  type CameraMarkerSpec,
  type CollisionResolution,
  type EscapeRouteSample,
  type StaticCollider,
  type StaticColliderSet,
} from './engine/v3Spatial';
import {
  buildOctagonalFortress,
  type FortressBuildResult,
} from './world/fortressBuilder';
import {
  buildHeroInnPass4,
  type HeroInnBuildResult,
} from './world/heroInnBuilder';
import {
  WATERWHEEL_CLEAR_SHOT_PHASE_RAD,
  buildHeroSouthHornRig,
  type HornRigBuildResult,
} from './world/hornRigBuilder';
import { DEFAULT_RIVER_FLOW_SPEED } from './world/pass5AlpineRiver';
import {
  buildStreetsAndMarketPass3,
  type GaslampAnchor,
} from './world/streetsBuilder';
import { buildMacroTerrainAndRoads } from './world/terrainBuilder';
import { buildTownBlocksPass2 } from './world/townBlocksBuilder';

/**
 * Locked v3 Pre-Merge World Module (`mergeContractVersion: "ep01-v1"`).
 *
 * ZERO TOP-LEVEL DOM / REACT / WEBGLRENDERER SIDE EFFECTS ON IMPORT.
 * - `buildPoliteVillageWorld(scene, renderer, options?)` builds the headless 3D world into any
 *   caller-owned Scene + WebGLRenderer with zero extra renderers or DOM elements.
 * - `mountPoliteVillage(container, options?)` mounts a standalone single-renderer viewport
 *   with `SRGBColorSpace`, `ACESFilmicToneMapping`, DPR <= 1.5, optional `HorizonGTAOPass`
 *   excluding `actorsGroup`, deterministic `renderFrame(dt)`, and complete `dispose()`.
 * - Coordinate contract: `1 unit = 1 meter`, `+Y` Up, local actor forward `+Z`.
 */

export { MERGE_CONTRACT_VERSION, V3_CAMERA_MARKERS, WATERWHEEL_CLEAR_SHOT_PHASE_RAD };
export type {
  AnchorsManifestDocument,
  CameraLosResult,
  CameraMarkerSpec,
  CollisionResolution,
  EscapeRouteSample,
  MergeDummyAuditReport,
  StaticCollider,
};

export type PropTargetId =
  | 'PROP_TEACUP'
  | 'PROP_SHUTTER_LATCH'
  | 'PROP_GEAR_PIN'
  | 'PROP_BOULDER_GAP_RUBBLE'
  | 'PROP_EAST_GATE_CHAIN'
  | 'PROP_HERO_BENDING_SPIKE'
  | (string & {});

export interface PropTargetTransform {
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  normal: THREE.Vector3;
}

export type TickCallback = (dt: number, worldTimeSec: number) => void;

export interface OuterBiomeModuleResult {
  outerBiomeGroup: THREE.Group;
  update: (
    dt: number,
    elapsedSec: number,
    windStrength: number,
    cameraPos?: THREE.Vector3,
  ) => void;
  setGodRaysEnabled: (enabled: boolean) => void;
  setBlossomDensity: (density01: number) => void;
}

export interface BuildWorldOptions {
  isSoftwareGl?: boolean;
  initialWetness?: number;
  initialPreset?: TimeOfDayPreset;
  /** Optional synchronous injector used by the browser preview shell; omitted in bare Node/external merges (auto-loaded in whenReady). */
  buildOuterBiomeFn?: (materials: WorldMaterialBank) => OuterBiomeModuleResult;
}

export interface MountPoliteVillageOptions {
  pixelRatioCap?: number;
  preserveDrawingBuffer?: boolean;
  autoLoop?: boolean;
  enablePostProcessing?: boolean;
  initialPreset?: TimeOfDayPreset;
  initialCameraMarker?: CameraMarkerSpec['id'];
}

export interface PoliteVillageAPI {
  readonly mergeContractVersion: typeof MERGE_CONTRACT_VERSION;
  readonly threeRevision: string;
  readonly waterwheelClearShotPhaseRad: number;
  readonly actorsGroup: THREE.Group;

  // Grounding, Collision & Escape Spline (Zero per-frame allocations)
  getGroundY: (x: number, z: number, refY?: number) => number;
  getGroundNormal: (
    x: number,
    z: number,
    refY?: number,
    out?: THREE.Vector3,
  ) => THREE.Vector3;
  getStaticColliders: () => readonly StaticCollider[];
  resolveCollision: (
    x: number,
    z: number,
    radius: number,
    actorHeight?: number,
  ) => CollisionResolution;
  resolveCapsuleCollision: (
    x: number,
    z: number,
    yaw: number,
    halfLength?: number,
    halfWidth?: number,
    actorHeight?: number,
  ) => CollisionResolution;
  pushOutEastGateSlam: (
    x: number,
    z: number,
    radius: number,
  ) => { x: number; z: number; pushed: boolean };
  sampleEscapeRoute: (t0to1: number, out?: EscapeRouteSample) => EscapeRouteSample;

  // Live Prop Targets, Cutaway, Camera LOS & Markers
  getPropTarget: (propId: PropTargetId) => PropTargetTransform | null;
  checkCameraLOS: (
    fromVec3: THREE.Vector3 | [number, number, number],
    toVec3: THREE.Vector3 | [number, number, number],
    clearanceRadius?: number,
  ) => CameraLosResult;
  getCameraMarkers: () => readonly CameraMarkerSpec[];
  setRoom101Cutaway: (enabled: boolean) => void;
  setRoom101DoorOpen: (open: boolean) => void;

  // Deterministic World Clock, Shaders & Episode-01 Story Triggers
  setWorldTime: (timeSec: number) => void;
  getWorldTime: () => number;
  setWaterwheelPhase: (rad: number) => void;
  setWheelRPM: (rpm: number) => void;
  setTeacupState: (mode: TeacupRippleMode, timeSec?: number) => void;
  setShutterProgress: (open0to1: number, latchSplinter0to1?: number) => void;
  setGearPinBreakProgress: (progress01: number) => void;
  setBoulderGapShotProgress: (progress01: number) => void;
  setEastGateSlamProgress: (progress01: number) => void;
  setHeroSpikeBend: (bend01: number) => void;
  setCliffFog: (density01: number) => void;
  setRedEyeMix: (mix01: number) => void;
  getRedEyeMix: () => number;
  resetTransientEffects: () => void;
  setDeterministicSeed: (seed: number) => void;

  // Lighting, Exposure & Shadow Focus
  setLightingPreset: (preset: TimeOfDayPreset) => void;
  setTimeOfDay: (preset: TimeOfDayPreset) => void;
  setExposure: (val: number) => void;
  focusShadowCamera: (
    targetVec3: THREE.Vector3 | [number, number, number],
    halfExtent?: number,
  ) => void;

  // Lifecycle, Stepping, Manifest & 8-Scenario Merge Dummy Audit
  whenReady: () => Promise<void>;
  registerTickCallback: (fn: TickCallback) => () => void;
  stepWorld: (dt: number, cameraPos?: THREE.Vector3) => void;
  renderFrame: (dt?: number) => void;
  getAnchorsManifest: () => AnchorsManifestDocument;
  runMergeDummyAudit: () => MergeDummyAuditReport;
  setMergeDummyPreview: (enabled: boolean) => void;
  isMergeDummyPreviewEnabled: () => boolean;
}

export interface WorldInternals {
  materials: WorldMaterialBank;
  skyRig: SkyLightingRig;
  fortress: FortressBuildResult;
  heroInn: HeroInnBuildResult;
  hornRig: HornRigBuildResult;
  colliderSet: StaticColliderSet;
  gaslampAnchors: GaslampAnchor[];
  lanternLights: THREE.PointLight[];
  updateMist: (elapsedSec: number) => void;
  setShutterClosure: (closure01: number) => void;
  setDoorOpenFactor: (open01: number) => void;
  setPotteryCartState: (state: PotteryCartState) => void;
  outerBiome: OuterBiomeModuleResult | null;
  setRenderFrameImpl: (fn: (dt?: number) => void) => void;
}

export interface BuiltPoliteVillageWorld {
  api: PoliteVillageAPI;
  internals: WorldInternals;
  dispose: () => void;
}

export interface MountedPoliteVillage {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  composer: LookDevComposer | null;
  actorsGroup: THREE.Group;
  api: PoliteVillageAPI;
  renderFrame: (dt?: number) => void;
  dispose: () => void;
}

// Module-level scratch objects (zero per-frame heap allocations)
const _sunScratch = new THREE.Vector3();
const _sunColorScratch = new THREE.Color();
const _riverSkyScratch = new THREE.Color();
const _snowGlowScratch = new THREE.Color();
const _propNormalBase = new THREE.Vector3(0, 1, 0);
const _propForwardBase = new THREE.Vector3(0, 0, 1);

/**
 * Headless builder that populates an existing `THREE.Scene` using the caller's `THREE.WebGLRenderer`
 * with zero extra renderers or DOM elements created.
 */
export function buildPoliteVillageWorld(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  options: BuildWorldOptions = {},
): BuiltPoliteVillageWorld {
  const isSoftwareGl = options.isSoftwareGl ?? false;
  if (!scene.name) scene.name = 'A_VERY_POLITE_CITY';

  // Reset global footprint registry cleanly for this world build
  clearSolidFootprints();

  // 1. Sky Lighting & Texel-Snapped Shadows
  const skyRig = createSkyLightingRig(renderer, scene, isSoftwareGl);

  // 2. Procedural Surface History PBR Materials
  const materials = createWorldMaterialBank(renderer, options.initialWetness ?? 0.72);
  const syncMaterialsSun = () => {
    materials.updateSunLighting(
      skyRig.getSunDirection(_sunScratch),
      skyRig.getSunIntensityNorm(),
      skyRig.getSunColor(_sunColorScratch),
      skyRig.getRiverSkyColor(_riverSkyScratch),
      skyRig.getSnowAlpenglow(_snowGlowScratch),
    );
  };
  syncMaterialsSun();

  // 3. Macro Terrain, Roads & Canyon River
  const { terrainGroup, streetsGuideGroup, updateMist } =
    buildMacroTerrainAndRoads(materials);
  scene.add(terrainGroup);

  // 4. Octagonal Fortress, West & East Gatehouses, Inward Spikes & Hero Bending Spike
  const fortress = buildOctagonalFortress(materials);
  const lanternLights = fortress.lanternLights;
  scene.add(fortress.fortressGroup);

  // 5. Radial Urban Blocks & Archway Bridges
  const townBlocksGroup = new THREE.Group();
  townBlocksGroup.name = 'TOWN_BLOCKS';
  const pass2Blocks = buildTownBlocksPass2(materials);
  townBlocksGroup.add(pass2Blocks.townBlocksGroup);
  scene.add(townBlocksGroup);

  // 6. Streets, Market Square, Roofed Well, Friendly Man's Stall, Pottery Cart & Gaslamps
  const streetsClutterGroup = new THREE.Group();
  streetsClutterGroup.name = 'STREETS_CLUTTER';
  streetsClutterGroup.add(streetsGuideGroup);
  const pass3Streets = buildStreetsAndMarketPass3(
    materials,
    pass2Blocks.frontageAnchors,
  );
  streetsClutterGroup.add(pass3Streets.streetsGroup);
  scene.add(streetsClutterGroup);

  // 7. Walkable Hero Ground-Floor Inn (Room 101, 1.35m doorway, SE shutter [1.15..2.05], 20 Mob Anchors)
  const heroInn = buildHeroInnPass4(materials);
  scene.add(heroInn.heroInnGroup);

  // 8. South Canyon 16m Waterwheel, 15m Brass Horn, Barred Grate, Shot-1 Gear Pin, Shot-2 Rubble & Cliff Fog
  const hornRig = buildHeroSouthHornRig(materials);
  scene.add(hornRig.hornRigRoot);

  // 9. Dedicated Actors Group (excluded from HorizonGTAOPass depth prepass & Blender .glb exports)
  const actorsGroup = new THREE.Group();
  actorsGroup.name = 'ACTORS_GROUP';
  actorsGroup.userData.isActorsGroup = true;
  actorsGroup.userData.excludeFromGlbExport = true;
  actorsGroup.userData.ignoreCameraLos = true;
  scene.add(actorsGroup);

  // 10. Optional synchronous Outer Biome (browser preview shell) OR deferred dynamic import in whenReady()
  let outerBiome: OuterBiomeModuleResult | null = null;
  let outerBiomeReadyPromise: Promise<void>;
  if (options.buildOuterBiomeFn) {
    outerBiome = options.buildOuterBiomeFn(materials);
    scene.add(outerBiome.outerBiomeGroup);
    outerBiomeReadyPromise = Promise.resolve();
  } else {
    outerBiomeReadyPromise = import('./world/outerBiomeBuilder')
      .then((mod) => {
        if (disposed) return;
        outerBiome = mod.buildOuterBiome(materials);
        scene.add(outerBiome.outerBiomeGroup);
        groundSampler.refreshMeshes(scene);
        internals.outerBiome = outerBiome;
      })
      .catch(() => {
        // Headless environment without DOM for @dgreenheck/ez-tree: core world remains fully functional
      });
  }

  // 11. Zero-GC Static Colliders & Walkable Ground Sampler (excluding roofs/awnings/foliage/spikes)
  const colliderSet = createStaticColliderSet();
  const groundSampler = createWalkableGroundSampler(scene);

  // World deterministic clock & state
  let disposed = false;
  let worldTimeSec = 0;
  let deterministicSeed = 1337;
  let seededRng = createPRNG(deterministicSeed);
  let windStrength = 0.58;
  let riverFlowSpeed = DEFAULT_RIVER_FLOW_SPEED;
  let mergeDummyPreviewEnabled = false;
  const tickCallbacks = new Set<TickCallback>();
  let renderFrameImpl: (dt?: number) => void = (dt = 1 / 60) => {
    api.stepWorld(dt);
  };

  // Apply initial preset (default 'sunset')
  const applyLightingPreset = (preset: TimeOfDayPreset) => {
    skyRig.setPreset(
      preset,
      lanternLights,
      materials.lanternEmissive,
      materials.windowGlassWarm,
      materials.gaslampHaloMat,
    );
    syncMaterialsSun();
    hornRig.setRedEyeMix(skyRig.getRedEyeMix());
  };
  applyLightingPreset(options.initialPreset ?? 'sunset');

  const resolvePropTarget = (propId: PropTargetId): PropTargetTransform | null => {
    scene.updateMatrixWorld(true);
    let node: THREE.Object3D | undefined;
    if (propId === 'PROP_HERO_BENDING_SPIKE') {
      // Track live bent mid-shaft grip node so Episode-01 hand IK follows setHeroSpikeBend(0..1)
      node =
        scene.getObjectByName('HERO_SPIKE_GRIP_NODE') ??
        scene.getObjectByName('PROP_HERO_BENDING_SPIKE');
    } else {
      node = scene.getObjectByName(propId);
    }
    if (!node) return null;

    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    node.getWorldPosition(pos);
    node.getWorldQuaternion(quat);

    const normal =
      propId === 'PROP_SHUTTER_LATCH' || propId === 'PROP_GEAR_PIN'
        ? _propForwardBase.clone().applyQuaternion(quat).normalize()
        : _propNormalBase.clone().applyQuaternion(quat).normalize();

    return { pos, quat, normal };
  };

  const api: PoliteVillageAPI = {
    mergeContractVersion: MERGE_CONTRACT_VERSION,
    threeRevision: String(THREE.REVISION),
    waterwheelClearShotPhaseRad: WATERWHEEL_CLEAR_SHOT_PHASE_RAD,
    actorsGroup,

    getGroundY(x: number, z: number, refY = 2.0): number {
      return groundSampler.getGroundY(x, z, refY);
    },

    getGroundNormal(
      x: number,
      z: number,
      refY = 2.0,
      out?: THREE.Vector3,
    ): THREE.Vector3 {
      return groundSampler.getGroundNormal(x, z, refY, out);
    },

    getStaticColliders(): readonly StaticCollider[] {
      return colliderSet.colliders;
    },

    resolveCollision(
      x: number,
      z: number,
      radius: number,
      actorHeight = 1.75,
    ): CollisionResolution {
      const actorMinY = groundSampler.getGroundY(x, z, 2.0);
      return resolveCollision(
        x,
        z,
        radius,
        actorHeight,
        colliderSet.colliders,
        actorMinY,
      );
    },

    resolveCapsuleCollision(
      x: number,
      z: number,
      yaw: number,
      halfLength = 0.66,
      halfWidth = 0.39,
      actorHeight = 1.12,
    ): CollisionResolution {
      const actorMinY = groundSampler.getGroundY(x, z, 2.0);
      return resolveCapsuleCollision(
        x,
        z,
        yaw,
        halfLength,
        halfWidth,
        actorHeight,
        colliderSet.colliders,
        actorMinY,
      );
    },

    pushOutEastGateSlam(x: number, z: number, radius: number) {
      return pushOutEastGateSlam(
        x,
        z,
        radius,
        colliderSet.getEastGatePortcullisCollider(),
      );
    },

    sampleEscapeRoute(t0to1: number, out?: EscapeRouteSample): EscapeRouteSample {
      return sampleEscapeRoute(t0to1, groundSampler, out);
    },

    getPropTarget(propId: PropTargetId): PropTargetTransform | null {
      return resolvePropTarget(propId);
    },

    checkCameraLOS(
      fromVec3: THREE.Vector3 | [number, number, number],
      toVec3: THREE.Vector3 | [number, number, number],
      clearanceRadius = 0.25,
    ): CameraLosResult {
      scene.updateMatrixWorld(true);
      return checkCameraLOS(scene, fromVec3, toVec3, clearanceRadius);
    },

    getCameraMarkers(): readonly CameraMarkerSpec[] {
      return V3_CAMERA_MARKERS;
    },

    setRoom101Cutaway(enabled: boolean): void {
      heroInn.setCutaway(enabled);
    },

    setRoom101DoorOpen(open: boolean): void {
      heroInn.setRoom101DoorFactor(open ? 1 : 0);
    },

    setWorldTime(timeSec: number): void {
      worldTimeSec = Math.max(0, timeSec);
      materials.updateRiverFlow(0, worldTimeSec, riverFlowSpeed);
      materials.updateWind(worldTimeSec, windStrength);
      updateMist(worldTimeSec);
      heroInn.update(0, worldTimeSec);
      hornRig.setWorldTime(worldTimeSec);
      outerBiome?.update(0, worldTimeSec, windStrength);
    },

    getWorldTime(): number {
      return worldTimeSec;
    },

    setWaterwheelPhase(rad: number): void {
      hornRig.setWaterwheelPhase(rad);
    },

    setWheelRPM(rpm: number): void {
      hornRig.setWheelRPM(rpm);
    },

    setTeacupState(mode: TeacupRippleMode, timeSec?: number): void {
      heroInn.setTeacupState(mode, timeSec ?? worldTimeSec);
    },

    setShutterProgress(open0to1: number, latchSplinter0to1 = 0): void {
      heroInn.setShutterProgress(open0to1, latchSplinter0to1);
    },

    setGearPinBreakProgress(progress01: number): void {
      hornRig.setGearPinBreakProgress(progress01);
    },

    setBoulderGapShotProgress(progress01: number): void {
      const p = Math.max(0, Math.min(1, progress01));
      hornRig.setBoulderGapShotProgress(p);
      // Shot 2 clears the gap rubble collider at >= 0.35
      colliderSet.setBoulderGapShotProgress(p);
    },

    setEastGateSlamProgress(progress01: number): void {
      const p = Math.max(0, Math.min(1, progress01));
      fortress.setEastGateSlamProgress(p);
      // Keep dynamic portcullis collider minY tightly synced (2.14m -> 0.0m)
      colliderSet.setEastGateSlamProgress(p);
    },

    setHeroSpikeBend(bend01: number): void {
      fortress.setHeroSpikeBend(bend01);
      if (mergeDummyPreviewEnabled) {
        const gripMarker = actorsGroup.getObjectByName('DUMMY_HERO_SPIKE_GRIP');
        const target = resolvePropTarget('PROP_HERO_BENDING_SPIKE');
        if (gripMarker && target) {
          gripMarker.position.copy(target.pos);
        }
      }
    },

    setCliffFog(density01: number): void {
      hornRig.setCliffFog(density01);
    },

    setRedEyeMix(mix01: number): void {
      skyRig.setRedEyeMix(mix01);
      hornRig.setRedEyeMix(skyRig.getRedEyeMix());
    },

    getRedEyeMix(): number {
      return skyRig.getRedEyeMix();
    },

    resetTransientEffects(): void {
      seededRng = createPRNG(deterministicSeed);
      void seededRng;
      fortress.setEastGateSlamProgress(0);
      colliderSet.setEastGateSlamProgress(0);
      fortress.resetHeroSpikeBend();
      heroInn.setShutterProgress(0.35, 0);
      heroInn.setTeacupState('pulse', 0);
      hornRig.resetTransientEffects();
      colliderSet.setBoulderGapShotProgress(0);
      pass3Streets.setPotteryCartState('intact');
      skyRig.clearShadowFocusLock();
    },

    setDeterministicSeed(seed: number): void {
      deterministicSeed = Math.floor(seed) >>> 0;
      seededRng = createPRNG(deterministicSeed);
      void seededRng;
    },

    setLightingPreset(preset: TimeOfDayPreset): void {
      applyLightingPreset(preset);
    },

    setTimeOfDay(preset: TimeOfDayPreset): void {
      applyLightingPreset(preset);
    },

    setExposure(val: number): void {
      skyRig.setExposure(val);
    },

    focusShadowCamera(
      targetVec3: THREE.Vector3 | [number, number, number],
      halfExtent = 18,
    ): void {
      skyRig.focusShadowCamera(targetVec3, halfExtent);
    },

    async whenReady(): Promise<void> {
      await outerBiomeReadyPromise;
      scene.updateMatrixWorld(true);
      groundSampler.refreshMeshes(scene);
    },

    registerTickCallback(fn: TickCallback): () => void {
      tickCallbacks.add(fn);
      return () => {
        tickCallbacks.delete(fn);
      };
    },

    stepWorld(dt: number, cameraPos?: THREE.Vector3): void {
      const clampedDt = Math.max(0, Math.min(0.1, dt));
      worldTimeSec += clampedDt;
      materials.updateRiverFlow(clampedDt, worldTimeSec, riverFlowSpeed);
      materials.updateWind(worldTimeSec, windStrength);
      if (cameraPos) materials.updateCameraPos(cameraPos);
      outerBiome?.update(clampedDt, worldTimeSec, windStrength, cameraPos);
      fortress.update(clampedDt);
      heroInn.update(clampedDt, worldTimeSec);
      hornRig.update(clampedDt, worldTimeSec, riverFlowSpeed);
      updateMist(worldTimeSec);

      // Keep dynamic colliders synchronized if imperative triggers were used
      colliderSet.setEastGateSlamProgress(fortress.isEastGateSlammed() ? 1 : 0);
      colliderSet.setBoulderGapShotProgress(hornRig.getBoulderGapShotProgress());

      for (const cb of tickCallbacks) {
        cb(clampedDt, worldTimeSec);
      }
    },

    renderFrame(dt = 1 / 60): void {
      renderFrameImpl(dt);
    },

    getAnchorsManifest(): AnchorsManifestDocument {
      return buildAnchorsManifest(scene);
    },

    runMergeDummyAudit(): MergeDummyAuditReport {
      return runMergeDummyAudit({
        scene,
        actorsGroup,
        getGroundY: api.getGroundY,
        getStaticColliders: api.getStaticColliders,
        resolveCollision: api.resolveCollision,
        resolveCapsuleCollision: api.resolveCapsuleCollision,
        pushOutEastGateSlam: api.pushOutEastGateSlam,
        sampleEscapeRoute: api.sampleEscapeRoute,
        getPropTarget: api.getPropTarget,
        checkCameraLOS: api.checkCameraLOS,
        setRoom101Cutaway: api.setRoom101Cutaway,
        setRoom101DoorOpen: api.setRoom101DoorOpen,
        setShutterProgress: api.setShutterProgress,
        setWaterwheelPhase: api.setWaterwheelPhase,
        setBoulderGapShotProgress: api.setBoulderGapShotProgress,
        setEastGateSlamProgress: api.setEastGateSlamProgress,
        setHeroSpikeBend: api.setHeroSpikeBend,
        setCliffFog: api.setCliffFog,
        setRedEyeMix: api.setRedEyeMix,
        getRedEyeMix: api.getRedEyeMix,
      });
    },

    setMergeDummyPreview(enabled: boolean): void {
      mergeDummyPreviewEnabled = enabled;
      if (enabled) {
        buildMergeDummyPreview({
          scene,
          actorsGroup,
          getGroundY: api.getGroundY,
          getStaticColliders: api.getStaticColliders,
          resolveCollision: api.resolveCollision,
          resolveCapsuleCollision: api.resolveCapsuleCollision,
          pushOutEastGateSlam: api.pushOutEastGateSlam,
          sampleEscapeRoute: api.sampleEscapeRoute,
          getPropTarget: api.getPropTarget,
          checkCameraLOS: api.checkCameraLOS,
          setRoom101Cutaway: api.setRoom101Cutaway,
          setRoom101DoorOpen: api.setRoom101DoorOpen,
          setShutterProgress: api.setShutterProgress,
          setWaterwheelPhase: api.setWaterwheelPhase,
          setBoulderGapShotProgress: api.setBoulderGapShotProgress,
          setEastGateSlamProgress: api.setEastGateSlamProgress,
          setHeroSpikeBend: api.setHeroSpikeBend,
          setCliffFog: api.setCliffFog,
          setRedEyeMix: api.setRedEyeMix,
          getRedEyeMix: api.getRedEyeMix,
        });
      } else {
        clearMergeDummyPreview(actorsGroup);
      }
    },

    isMergeDummyPreviewEnabled(): boolean {
      return mergeDummyPreviewEnabled;
    },
  };

  const internals: WorldInternals = {
    materials,
    skyRig,
    fortress,
    heroInn,
    hornRig,
    colliderSet,
    gaslampAnchors: pass3Streets.gaslampAnchors,
    lanternLights,
    updateMist,
    setShutterClosure: pass2Blocks.setShutterClosure,
    setDoorOpenFactor: pass2Blocks.setDoorOpenFactor,
    setPotteryCartState: pass3Streets.setPotteryCartState,
    outerBiome,
    setRenderFrameImpl: (fn) => {
      renderFrameImpl = fn;
    },
  };

  const dispose = () => {
    disposed = true;
    tickCallbacks.clear();
    clearMergeDummyPreview(actorsGroup);
    hornRig.dispose();
    heroInn.dispose();
    skyRig.dispose();
    materials.dispose();
    disposeObject3D(scene);
  };

  return { api, internals, dispose };
}

/**
 * Standalone single-renderer mount entry point for Episode-01 Director & Playwright rendering.
 * Owns ONE WebGLRenderer (`SRGBColorSpace`, `ACESFilmicToneMapping`, DPR <= 1.5),
 * ONE Scene, optional `HorizonGTAOPass` EffectComposer (excluding `actorsGroup`), and `dispose()`.
 */
export function mountPoliteVillage(
  container: HTMLElement,
  options: MountPoliteVillageOptions = {},
): MountedPoliteVillage {
  const width = Math.max(1, container.clientWidth || 1280);
  const height = Math.max(1, container.clientHeight || 720);
  const dprCap = Math.min(options.pixelRatioCap ?? 1.5, 1.5);
  const dpr = Math.min(
    typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
    dprCap,
  );

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: false,
    stencil: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: options.preserveDrawingBuffer ?? false,
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setPixelRatio(dpr);
  renderer.setSize(width, height);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.name = 'A_VERY_POLITE_CITY';

  const initialCam =
    V3_CAMERA_MARKERS.find((m) => m.id === options.initialCameraMarker) ??
    V3_CAMERA_MARKERS[1];
  const camera = new THREE.PerspectiveCamera(
    initialCam.fov,
    width / height,
    0.15,
    2400,
  );
  camera.position.set(...initialCam.pos);
  camera.lookAt(...initialCam.lookAt);

  const built = buildPoliteVillageWorld(scene, renderer, {
    initialPreset: options.initialPreset ?? 'sunset',
  });

  const composer = options.enablePostProcessing
    ? createLookDevComposer(renderer, scene, camera, width, height, dpr)
    : null;

  let disposed = false;
  let rafId = 0;
  let lastMs = typeof performance !== 'undefined' ? performance.now() : 0;

  const renderFrame = (dt = 1 / 60): void => {
    if (disposed) return;
    built.api.stepWorld(dt, camera.position);
    built.internals.skyRig.updateTexelSnappedShadow(camera);
    if (composer) {
      composer.render();
    } else {
      renderer.render(scene, camera);
    }
  };
  built.internals.setRenderFrameImpl(renderFrame);

  const onResize = () => {
    if (disposed) return;
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    const curDpr = Math.min(
      typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
      dprCap,
    );
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(curDpr);
    renderer.setSize(w, h);
    composer?.resize(w, h, curDpr);
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', onResize);
  }

  if (options.autoLoop !== false && typeof requestAnimationFrame === 'function') {
    const loop = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.1, (now - lastMs) / 1000);
      lastMs = now;
      renderFrame(dt);
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
  }

  const dispose = () => {
    disposed = true;
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
    if (typeof window !== 'undefined') window.removeEventListener('resize', onResize);
    composer?.dispose();
    built.dispose();
    renderer.dispose();
    renderer.domElement.remove();
  };

  return {
    renderer,
    scene,
    camera,
    composer,
    actorsGroup: built.api.actorsGroup,
    api: built.api,
    renderFrame,
    dispose,
  };
}
