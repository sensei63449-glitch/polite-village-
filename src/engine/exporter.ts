import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import type { ExportZone } from '../types/world';

/**
 * Pass 5 Final Lock — Clean Three.js -> Blender (.glb) Exporter:
 * - Temporarily hides EVERY node tagged userData.excludeFromGlbExport = true
 *   (debug bounds, [G] scale ghosts, gaslamp halos, canopy god rays, drifting leaves,
 *   horn blast shockwaves, and localized waterwheel splash/mist sprites).
 * - Temporarily forces visible EVERY node tagged userData.forceVisibleOnGlbExport = true
 *   (ensures Hero Inn exports with its full closed roof intact even if Cutaway mode is active,
 *   and distance-culled 64m grass/wildflower chunks stay complete in Blender).
 * - Exports either FULL_WORLD or any of the 7 named zones locked strictly to shared origin (0,0,0).
 */

export interface GlbExportResult {
  filename: string;
  sizeBytes: number;
}

export interface AnchorsManifestEntry {
  name: string;
  position: [number, number, number];
  quaternion: [number, number, number, number];
  yawRad: number;
}

export interface AnchorsManifestDocument {
  version: string;
  origin: [number, number, number];
  units: 'meters';
  exportedAt: string;
  anchors: Record<string, AnchorsManifestEntry>;
}

export interface AnchorsManifestExportResult {
  filename: string;
  anchorCount: number;
  sizeBytes: number;
}

export const REQUIRED_MANIFEST_NODE_NAMES = [
  'HERO_POTTERY_CART_ANCHOR',
  'HERO_INN_ROOM_101',
  'HERO_INN_ROOM101_DOOR_PIVOT',
  'HERO_SOUTH_HORN_RIG',
  'MARKET_WELL_ROOFED_ORIGIN',
  'WEST_GATEHOUSE',
  'EAST_GATEHOUSE',
] as const;

function round6(v: number): number {
  const r = Math.round(v * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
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

  for (const name of sortedNames) {
    const obj = matched.get(name)!;
    obj.getWorldPosition(pos);
    obj.getWorldQuaternion(quat);
    fwd.set(0, 0, 1).applyQuaternion(quat);
    const yawRad = Math.atan2(fwd.x, fwd.z);

    anchors[name] = {
      name,
      position: [round6(pos.x), round6(pos.y), round6(pos.z)],
      quaternion: [
        round6(quat.x),
        round6(quat.y),
        round6(quat.z),
        round6(quat.w),
      ],
      yawRad: round6(yawRad),
    };
  }

  return {
    version: 'pass5.2-final-freeze',
    origin: [0, 0, 0],
    units: 'meters',
    exportedAt: new Date().toISOString(),
    anchors,
  };
}

export function exportAnchorsManifest(
  scene: THREE.Scene,
): AnchorsManifestExportResult {
  const manifest = buildAnchorsManifest(scene);
  const jsonText = JSON.stringify(manifest, null, 2);
  const blob = new Blob([jsonText], { type: 'application/json' });
  const filename = 'a_very_polite_city_pass5_anchors.json';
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
    sizeBytes: blob.size,
  };
}

export async function exportSceneToGlb(
  scene: THREE.Scene,
  zone: ExportZone,
): Promise<GlbExportResult> {
  const exporter = new GLTFExporter();
  const visibilityRestore: Array<{ obj: THREE.Object3D; prev: boolean }> = [];

  // Hide non-exportable helpers and force closed cutaway shells visible during export
  scene.traverse((obj) => {
    if (obj.userData?.excludeFromGlbExport) {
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
