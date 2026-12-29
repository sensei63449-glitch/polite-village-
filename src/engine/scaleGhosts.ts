import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { getGroundY } from './spatialLock';

/**
 * Hotkey [G] Free-Fly Scale Checker:
 * Drops translucent 1.65m (Pino) and 2.15m x 0.85m x 1.32m (Kaze) scale ghosts
 * strictly onto analytical getGroundY(x, z) in front of the camera.
 * Tagged userData.excludeFromGlbExport = true so they never pollute Blender exports.
 */

export interface ScaleGhostRig {
  group: THREE.Group;
  isVisible: () => boolean;
  dropInFrontOfCamera: (camera: THREE.Camera) => void;
  toggle: (camera: THREE.Camera) => boolean;
  setVisible: (visible: boolean, camera?: THREE.Camera) => void;
  dispose: () => void;
}

const _fwd = new THREE.Vector3();

export function createScaleGhostRig(scene: THREE.Scene): ScaleGhostRig {
  const root = new THREE.Group();
  root.name = 'SCALE_GHOSTS_PROXY';
  root.visible = false;
  root.userData.excludeFromGlbExport = true;

  const pinoMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 0.45,
    transparent: true,
    opacity: 0.42,
    roughness: 0.3,
    metalness: 0.1,
    depthWrite: false,
  });

  const kazeMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xd97706,
    emissiveIntensity: 0.4,
    transparent: true,
    opacity: 0.42,
    roughness: 0.3,
    metalness: 0.2,
    depthWrite: false,
  });

  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xfef08a,
    transparent: true,
    opacity: 0.65,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  // 1. PINO SCALE GHOST (Exact 1.65m standing height, pivoted at soles y = 0)
  const pino = new THREE.Group();
  pino.name = 'GHOST_PINO_165CM';
  pino.position.set(-0.72, 0, 0);

  // Legs (0.0 to 0.78m)
  for (const sx of [-0.11, 0.11]) {
    const leg = new THREE.Mesh(
      new RoundedBoxGeometry(0.18, 0.78, 0.2, 2, 0.025),
      pinoMat,
    );
    leg.position.set(sx, 0.39, 0);
    pino.add(leg);
  }
  // Torso (0.78 to 1.32m)
  const torso = new THREE.Mesh(
    new RoundedBoxGeometry(0.42, 0.54, 0.24, 2, 0.03),
    pinoMat,
  );
  torso.position.set(0, 1.05, 0);
  pino.add(torso);

  // Arms
  for (const sx of [-0.3, 0.3]) {
    const arm = new THREE.Mesh(
      new RoundedBoxGeometry(0.15, 0.52, 0.16, 2, 0.025),
      pinoMat,
    );
    arm.position.set(sx, 1.04, 0);
    pino.add(arm);
  }

  // Head (1.34 to 1.65m -> exact 1.65m crown)
  const head = new THREE.Mesh(
    new RoundedBoxGeometry(0.28, 0.31, 0.28, 3, 0.05),
    pinoMat,
  );
  head.position.set(0, 1.495, 0);
  pino.add(head);

  // Ground footprint ring
  const pinoRing = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.37, 24), ringMat);
  pinoRing.rotation.x = -Math.PI / 2;
  pinoRing.position.y = 0.03;
  pino.add(pinoRing);

  root.add(pino);

  // 2. KAZE MOTORCYCLE SCALE GHOST (Exact 2.15m length x 0.85m width x 1.32m height, pivoted at tires y = 0)
  const kaze = new THREE.Group();
  kaze.name = 'GHOST_KAZE_215x85x132';
  kaze.position.set(0.65, 0, 0);

  // Front & rear tires (diameter 0.64m -> center y = 0.32m, wheelbase spanning 2.15m total length)
  const wheelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.18, 16);
  wheelGeo.rotateZ(Math.PI / 2);
  const rearWheel = new THREE.Mesh(wheelGeo, kazeMat);
  rearWheel.position.set(0, 0.32, -0.755);
  kaze.add(rearWheel);

  const frontWheel = new THREE.Mesh(wheelGeo, kazeMat);
  frontWheel.position.set(0, 0.32, 0.755);
  kaze.add(frontWheel);

  // Engine & chassis frame
  const chassis = new THREE.Mesh(
    new RoundedBoxGeometry(0.46, 0.52, 1.32, 2, 0.05),
    kazeMat,
  );
  chassis.position.set(0, 0.66, -0.04);
  kaze.add(chassis);

  // Saddle + fuel tank
  const tank = new THREE.Mesh(
    new RoundedBoxGeometry(0.42, 0.28, 0.68, 2, 0.06),
    kazeMat,
  );
  tank.position.set(0, 0.96, 0.22);
  kaze.add(tank);

  // Front fork + windscreen fairing reaching exact 1.32m top
  const fairing = new THREE.Mesh(
    new RoundedBoxGeometry(0.38, 0.56, 0.32, 2, 0.05),
    kazeMat,
  );
  fairing.position.set(0, 1.04, 0.68);
  fairing.rotation.x = -0.25;
  kaze.add(fairing);

  // Exact 0.85m wide handlebars
  const bars = new THREE.Mesh(
    new THREE.CylinderGeometry(0.028, 0.028, 0.85, 8),
    kazeMat,
  );
  bars.rotation.z = Math.PI / 2;
  bars.position.set(0, 1.12, 0.54);
  kaze.add(bars);

  // Bounding footprint outline (2.15m x 0.85m)
  const boxOutline = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(0.85, 1.32, 2.15)),
    new THREE.LineBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.7 }),
  );
  boxOutline.position.set(0, 0.66, 0);
  kaze.add(boxOutline);

  root.add(kaze);

  // Tag every descendant excludeFromGlbExport = true
  root.traverse((obj) => {
    obj.userData.excludeFromGlbExport = true;
    obj.castShadow = false;
    obj.receiveShadow = false;
  });

  scene.add(root);

  function dropInFrontOfCamera(camera: THREE.Camera) {
    camera.getWorldDirection(_fwd);
    _fwd.y = 0;
    if (_fwd.lengthSq() < 1e-4) _fwd.set(1, 0, 0);
    _fwd.normalize();

    const dropX = camera.position.x + _fwd.x * 5.2;
    const dropZ = camera.position.z + _fwd.z * 5.2;
    const groundY = getGroundY(dropX, dropZ);

    root.position.set(dropX, groundY, dropZ);
    root.rotation.y = Math.atan2(_fwd.x, _fwd.z);
    root.visible = true;
    root.updateMatrixWorld(true);
  }

  return {
    group: root,
    isVisible: () => root.visible,
    dropInFrontOfCamera,
    toggle(camera: THREE.Camera) {
      if (root.visible) {
        root.visible = false;
        return false;
      }
      dropInFrontOfCamera(camera);
      return true;
    },
    setVisible(visible: boolean, camera?: THREE.Camera) {
      if (visible && camera) {
        dropInFrontOfCamera(camera);
      } else {
        root.visible = visible;
      }
    },
    dispose() {
      root.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) {
          (obj as THREE.Mesh).geometry.dispose();
        }
      });
      pinoMat.dispose();
      kazeMat.dispose();
      ringMat.dispose();
      scene.remove(root);
    },
  };
}
