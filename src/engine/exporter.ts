import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import type { ExportZone } from '../types/world';
import {
  V3_CAMERA_MARKERS,
  WAYPOINTS_ESCAPE_ROUTE,
  type CameraMarkerSpec,
} from './v3Spatial';
import {
  ROOM101_DOOR_SPEC,
  ROOM101_SE_SHUTTER_OPENING,
} from '../world/heroInnBuilder';
import {
  SOUTH_BOULDER_GAP_SPEC,
  WATERWHEEL_CLEAR_SHOT_PHASE_RAD,
} from '../world/hornRigBuilder';

/**
 * Locked v3 Pre-Merge Contract & Clean Three.js -> Blender (.glb) Exporter:
 * - Exports `anchors_manifest.json` with `mergeContractVersion: "ep01-v1"`, `threeRevision`,
 *   `waterwheelClearShotPhaseRad`, `requiredAnchors`, `requiredProps`, measured `clearances`,
 *   10 pre-verified `cameras`, `waypointsEscapeRoute`, and `{ pos, rotY, faceTarget, surface }`
 *   (plus backward-compatible `position`, `quaternion`, `yawRad`).
 * - Temporarily hides EVERY node tagged `userData.excludeFromGlbExport = true` (including
 *   `ACTORS_GROUP` merge dummies, debug bounds, scale ghosts, mist/fog sprites, god rays,
 *   and cutaway caps) and forces closed cutaway shells visible during `.glb` export.
 */

export const MERGE_CONTRACT_VERSION = 'ep01-v1' as const;

export interface GlbExportResult {
  filename: string;
  sizeBytes: number;
}

export interface AnchorsManifestEntry {
  name: string;
  /** Locked v3 pre-merge fields */
  pos: [number, number, number];
  rotY: number;
  faceTarget: [number, number, number];
  surface: string;
  zone?: 'shutter_crowd' | 'square_flank';
  blocksEscapeCorridor?: boolean;
  /** Backward-compatible Pass 5.2 fields */
  position: [number, number, number];
  quaternion: [number, number, number, number];
  yawRad: number;
}

export interface AnchorsManifestClearances {
  room101DoorClearM: number;
  shutterOpeningMinMaxY: [number, number];
  boulderGapClearM: number;
  eastGateHalfOpenClearM: number;
}

export interface AnchorsManifestDocument {
  mergeContractVersion: typeof MERGE_CONTRACT_VERSION;
  threeRevision: string;
  version: string;
  origin: [number, number, number];
  units: 'meters';
  upAxis: '+Y';
  actorLocalForward: '+Z';
  exportedAt: string;
  waterwheelClearShotPhaseRad: number;
  requiredAnchors: string[];
  requiredProps: string[];
  clearances: AnchorsManifestClearances;
  cameras: CameraMarkerSpec[];
  waypointsEscapeRoute: Array<[number, number, number]>;
  ANCHOR_MOB_SQUARE: AnchorsManifestEntry[];
  anchors: Record<string, AnchorsManifestEntry>;
}

export interface AnchorsManifestExportResult {
  filename: string;
  anchorCount: number;
  mobAnchorCount: number;
  sizeBytes: number;
}

export const REQUIRED_V3_ANCHORS = [
  'ANCHOR_MAN_STALL',
  'ANCHOR_PINO_STALL',
  'ANCHOR_KAZE_ROOM101',
  'ANCHOR_PINO_SHUTTER_PEEK',
  'ANCHOR_MAN_SHUTTER_OUTSIDE',
  'ANCHOR_AMBUSH_LEADER',
  'ANCHOR_AMBUSH_L',
  'ANCHOR_AMBUSH_R',
  'ANCHOR_BOULDER_GAP',
  'ANCHOR_KAZE_DRIFT_APEX',
  'ANCHOR_PINO_CLIFF_SHOT1',
] as const;

export const REQUIRED_V3_PROPS = [
  'PROP_TEACUP',
  'PROP_SHUTTER_LATCH',
  'PROP_GEAR_PIN',
  'PROP_BOULDER_GAP_RUBBLE',
  'PROP_EAST_GATE_CHAIN',
  'PROP_HERO_BENDING_SPIKE',
] as const;

export const REQUIRED_MANIFEST_NODE_NAMES = [
  'HERO_POTTERY_CART_ANCHOR',
  'HERO_INN_ROOM_101',
  'HERO_INN_ROOM101_DOOR_PIVOT',
  'HERO_SOUTH_HORN_RIG',
  'PROP_HERO_BENDING_SPIKE',
  'PROP_SHUTTER_LATCH',
  'PROP_TEACUP',
  'PROP_GEAR_PIN',
  'PROP_BOULDER_GAP_RUBBLE',
  'PROP_EAST_GATE_CHAIN',
  'PROP_CLIFF_SHARD',
  'MARKET_WELL_ROOFED_ORIGIN',
  'MARKET_FRIENDLY_MAN_STALL',
  'WEST_GATEHOUSE',
  'EAST_GATEHOUSE',
  'EAST_GATE_PORTCULLIS',
  'SOUTH_CANYON_RIVER_GRATE',
] as const;

function round6(v: number): number {
  const r = Math.round(v * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
}

function inferSurface(name: string, y: number, userDataSurface?: unknown): string {
  if (typeof userDataSurface === 'string' && userDataSurface.length > 0) {
    return userDataSurface;
  }
  if (name.includes('ROOM101') || name.includes('SHUTTER_PEEK') || name === 'PROP_TEACUP') {
    return 'room101_floor';
  }
  if (name.includes('STALL') || name.includes('WELL')) return 'market_paver';
  if (name.includes('AMBUSH') || name.includes('BOULDER_GAP') || name.includes('DRIFT') || name.includes('CLIFF')) {
    return 'south_cliff_trail';
  }
  if (name.includes('GATE') || name.includes('SPIKE')) return 'fortress_structure';
  if (name.includes('GEAR_PIN') || name.includes('HORN')) return 'horn_rig_structure';
  if (y < -2.0) return 'south_canyon';
  return 'cobble_street';
}

export function buildAnchorsManifest(
  scene: THREE.Scene,
): AnchorsManifestDocument {
  scene.updateMatrixWorld(true);

  const requiredSet = new Set<string>(REQUIRED_MANIFEST_NODE_NAMES);
  const matched = new Map<string, THREE.Object3D>();

  scene.traverse((obj) => {
    if (!obj.name) return;
    if (obj.userData?.excludeFromGlbExport) return;
    if (obj.userData?.isActorsGroup || obj.name === 'ACTORS_GROUP') return;
    const isRequiredLandmark = requiredSet.has(obj.name);
    const isAnchorNode =
      obj.name.startsWith('ANCHOR_') && !(obj instanceof THREE.Mesh);
    if (isAnchorNode || isRequiredLandmark) {
      if (!matched.has(obj.name)) {
        matched.set(obj.name, obj);
      }
    }
  });

  const sortedNames = Array.from(matched.keys()).sort();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const fwd = new THREE.Vector3();
  const anchors: Record<string, AnchorsManifestEntry> = {};
  const mobSquareEntries: AnchorsManifestEntry[] = [];

  for (const name of sortedNames) {
    const obj = matched.get(name)!;
    obj.getWorldPosition(pos);
    obj.getWorldQuaternion(quat);
    fwd.set(0, 0, 1).applyQuaternion(quat);
    const yawRad = Math.atan2(fwd.x, fwd.z);
    const roundedPos: [number, number, number] = [
      round6(pos.x),
      round6(pos.y),
      round6(pos.z),
    ];
    const roundedYaw = round6(yawRad);

    const rawFace = obj.userData?.faceTarget;
    const faceTarget: [number, number, number] =
      Array.isArray(rawFace) && rawFace.length === 3
        ? [round6(Number(rawFace[0])), round6(Number(rawFace[1])), round6(Number(rawFace[2]))]
        : [
            round6(pos.x + fwd.x * 4.0),
            round6(pos.y + fwd.y * 4.0),
            round6(pos.z + fwd.z * 4.0),
          ];

    const entry: AnchorsManifestEntry = {
      name,
      pos: roundedPos,
      rotY: roundedYaw,
      faceTarget,
      surface: inferSurface(name, pos.y, obj.userData?.surface),
      position: roundedPos,
      quaternion: [
        round6(quat.x),
        round6(quat.y),
        round6(quat.z),
        round6(quat.w),
      ],
      yawRad: roundedYaw,
    };

    if (obj.userData?.zone === 'shutter_crowd' || obj.userData?.zone === 'square_flank') {
      entry.zone = obj.userData.zone;
    }
    if (typeof obj.userData?.blocksEscapeCorridor === 'boolean') {
      entry.blocksEscapeCorridor = obj.userData.blocksEscapeCorridor;
    }

    anchors[name] = entry;
    if (/^ANCHOR_MOB_SQUARE_\d{2}$/.test(name)) {
      mobSquareEntries.push(entry);
    }
  }

  return {
    mergeContractVersion: MERGE_CONTRACT_VERSION,
    threeRevision: String(THREE.REVISION),
    version: 'v3-premerge-ep01-v1',
    origin: [0, 0, 0],
    units: 'meters',
    upAxis: '+Y',
    actorLocalForward: '+Z',
    exportedAt: new Date().toISOString(),
    waterwheelClearShotPhaseRad: round6(WATERWHEEL_CLEAR_SHOT_PHASE_RAD),
    requiredAnchors: [
      ...REQUIRED_V3_ANCHORS,
      ...mobSquareEntries.map((m) => m.name),
    ],
    requiredProps: [...REQUIRED_V3_PROPS],
    clearances: {
      room101DoorClearM: ROOM101_DOOR_SPEC.clearWidthM,
      shutterOpeningMinMaxY: [
        ROOM101_SE_SHUTTER_OPENING.minY,
        ROOM101_SE_SHUTTER_OPENING.maxY,
      ],
      boulderGapClearM: SOUTH_BOULDER_GAP_SPEC.clearWidthM,
      eastGateHalfOpenClearM: 2.14,
    },
    cameras: V3_CAMERA_MARKERS.map((cam) => ({
      ...cam,
      pos: [round6(cam.pos[0]), round6(cam.pos[1]), round6(cam.pos[2])],
      lookAt: [round6(cam.lookAt[0]), round6(cam.lookAt[1]), round6(cam.lookAt[2])],
    })),
    waypointsEscapeRoute: WAYPOINTS_ESCAPE_ROUTE.map((wp) => [
      round6(wp[0]),
      round6(wp[1]),
      round6(wp[2]),
    ]),
    ANCHOR_MOB_SQUARE: mobSquareEntries,
    anchors,
  };
}

export function exportAnchorsManifest(
  scene: THREE.Scene,
): AnchorsManifestExportResult {
  const manifest = buildAnchorsManifest(scene);
  const jsonText = JSON.stringify(manifest, null, 2);
  const blob = new Blob([jsonText], { type: 'application/json' });
  const filename = 'anchors_manifest.json';
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();

  window.setTimeout(() => URL.revokeObjectURL(url), 4000);

  return {
    filename,
    anchorCount: Object.keys(manifest.anchors).length,
    mobAnchorCount: manifest.ANCHOR_MOB_SQUARE.length,
    sizeBytes: blob.size,
  };
}

export async function exportSceneToGlb(
  scene: THREE.Scene,
  zone: ExportZone,
): Promise<GlbExportResult> {
  const exporter = new GLTFExporter();
  const visibilityRestore: Array<{ obj: THREE.Object3D; prev: boolean }> = [];

  // Hide non-exportable helpers (including ACTORS_GROUP merge dummies) and force closed cutaway shells visible
  scene.traverse((obj) => {
    if (obj.userData?.excludeFromGlbExport || obj.userData?.isActorsGroup) {
      visibilityRestore.push({ obj, prev: obj.visible });
      obj.visible = false;
    } else if (obj.userData?.forceVisibleOnGlbExport && !obj.visible) {
      visibilityRestore.push({ obj, prev: obj.visible });
      obj.visible = true;
    }
  });

  let targetRoot: THREE.Object3D = scene;
  if (zone !== 'FULL_WORLD') {
    const found = scene.getObjectByName(zone);
    if (!found) {
      for (const item of visibilityRestore) item.obj.visible = item.prev;
      throw new Error(`Export zone "${zone}" was not found in the scene graph.`);
    }
    targetRoot = found;
  }

  try {
    const buffer = (await exporter.parseAsync(targetRoot, {
      binary: true,
      onlyVisible: true,
    })) as ArrayBuffer;

    const blob = new Blob([buffer], { type: 'model/gltf-binary' });
    const filename = `a_very_polite_city_pass5_${zone.toLowerCase()}.glb`;
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();

    window.setTimeout(() => URL.revokeObjectURL(url), 4000);

    return {
      filename,
      sizeBytes: buffer.byteLength,
    };
  } finally {
    for (const item of visibilityRestore) {
      item.obj.visible = item.prev;
    }
  }
}
