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
