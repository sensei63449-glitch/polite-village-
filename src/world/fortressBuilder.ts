import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { WorldMaterialBank } from '../engine/materials';
import {
  SPIKE_LEDGE_Y,
  SPIKE_LENGTH,
  TOWN_APOTHEM,
  TOWER_HEIGHT,
  WALL_HEIGHT,
  WALL_INNER_APOTHEM,
  WALL_THICKNESS,
  registerSolidFootprint,
} from '../engine/spatialLock';

/**
 * Pass 4.5 Overhauled Octagonal Fortress Wall (~28 total draw calls, down from ~680!):
 * - Static wall segments, 8 corner watchtowers (+128 merlons), West & East gatehouse masonry/voussoirs,
 *   rampart staircases, locked security gates, and watchtower climber catwalks are merged by material.
 * - Repeating elements (outer buttresses, outer merlons, rampart steps, watchtower ladder rungs,
 *   and massive 4.0m forged-iron barbed palisade spears) use strictly InstancedMesh.
 * - Preserves all named Blender hierarchy groups & worldAudit.ts audit anchors cleanly.
 */

export interface FortressBuildResult {
  fortressGroup: THREE.Group;
  lanternLights: THREE.PointLight[];
  setEastGateOpenFactor: (open01: number) => void;
  setEastGateSlamProgress: (progress01: number) => void;
  triggerEastGateSlam: () => void;
  resetEastGate: () => void;
  isEastGateSlammed: () => boolean;
  getEastGateClearHeightM: () => number;
  triggerHeroSpikeBend: () => void;
  setHeroSpikeBend: (bend01: number) => void;
  resetHeroSpikeBend: () => void;
  getHeroSpikeBend: () => number;
  update: (dt: number) => void;
}

export interface SpikeAuditSample {
  wallName: string;
  position: [number, number, number];
  tipVector: [number, number, number];
  inwardTargetDir: [number, number, number];
  overhangArmDeg: number;
  pitchDeg: number;
  spikeLengthM: number;
}

export const EAST_GATE_HALF_OPEN_CLEAR_Y = 2.22;
export const HERO_OVERHANG_SPIKE_LEN = 2.45;
export const HERO_OVERHANG_PITCH_DEG = -15;
export const HERO_OVERHANG_INWARD_DEG = 45;

function normalizeGeometry(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.getAttribute('normal')) {
    g.computeVertexNormals();
  }
  if (!g.getAttribute('uv')) {
    const count = g.getAttribute('position').count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv') {
      g.deleteAttribute(key);
    }
  }
  return g;
}

class MaterialBucketMerger {
  private buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();

  public addGeometry(
    raw: THREE.BufferGeometry,
    material: THREE.Material,
    matrix: THREE.Matrix4,
    disposeRaw = true,
  ): void {
    const g = normalizeGeometry(raw);
    g.applyMatrix4(matrix);
    let arr = this.buckets.get(material);
    if (!arr) {
      arr = [];
      this.buckets.set(material, arr);
    }
    arr.push(g);
    if (disposeRaw) raw.dispose();
  }

  public addMeshParts(root: THREE.Object3D): void {
    root.updateMatrixWorld(true);
    const invRoot = new THREE.Matrix4();
    if (root.parent) {
      invRoot.copy(root.parent.matrixWorld).invert();
    }
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh && !(obj instanceof THREE.InstancedMesh)) {
        const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
        const m = new THREE.Matrix4().multiplyMatrices(invRoot, obj.matrixWorld);
        this.addGeometry(obj.geometry, mat, m, true);
      }
    });
  }

  public flushInto(
    parent: THREE.Object3D,
    namePrefix: string,
    castShadow = true,
    receiveShadow = true,
  ): void {
    let idx = 0;
    for (const [mat, geos] of this.buckets.entries()) {
      if (geos.length === 0) continue;
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = `${namePrefix}_${idx++}`;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      parent.add(mesh);
    }
    this.buckets.clear();
  }
}

/**
 * Loop-20 Heavy Blackened Wrought-Iron Overhang Bracket + Downward Prison-Hook Spike:
 * - Mounted at the inner 30m parapet lip with local +Z pointing strictly INWARD toward town (0,0,0)
 *   and local +Y pointing world UP.
 * - Heavy bolted wall plate + 45° inward cantilevered overhang bracket arm + diagonal steel gusset.
 * - 2.2m–2.6m (base 2.45m) forged iron spike angled 45° inward with a -15° downward prison-hook pitch
 *   and backward-swept barbs so escape climbers cannot grip or vault over the lip.
 */
function buildPrisonOverhangSpikeGeometry(length = HERO_OVERHANG_SPIKE_LEN): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const mat = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const euler = new THREE.Euler();

  // 1. Heavy bolted wrought-iron wall-lip mounting plate & 4 square forged bolts
  const backPlate = new THREE.BoxGeometry(0.46, 0.78, 0.14);
  mat.makeTranslation(0, -0.05, 0.04);
  parts.push(normalizeGeometry(backPlate).applyMatrix4(mat));
  backPlate.dispose();

  for (const bx of [-0.15, 0.15]) {
    for (const by of [-0.28, 0.18]) {
      const bolt = new THREE.BoxGeometry(0.08, 0.08, 0.09);
      mat.makeTranslation(bx, by, 0.13);
      parts.push(normalizeGeometry(bolt).applyMatrix4(mat));
      bolt.dispose();
    }
  }

  // 2. Cantilevered 45° inward overhang bracket arm + lower diagonal gusset strut
  const armLen = 0.88;
  const armGeo = new THREE.BoxGeometry(0.18, 0.16, armLen);
  euler.set(-Math.PI * 0.25, 0, 0); // +Z tilted 45° upward-inward from lip
  q.setFromEuler(euler);
  const armMidZ = Math.cos(Math.PI * 0.25) * (armLen * 0.5) + 0.05;
  const armMidY = Math.sin(Math.PI * 0.25) * (armLen * 0.5) + 0.08;
  mat.compose(new THREE.Vector3(0, armMidY, armMidZ), q, new THREE.Vector3(1, 1, 1));
  parts.push(normalizeGeometry(armGeo).applyMatrix4(mat));
  armGeo.dispose();

  const gussetGeo = new THREE.BoxGeometry(0.11, 0.11, 0.72);
  euler.set(-0.88, 0, 0);
  q.setFromEuler(euler);
  mat.compose(new THREE.Vector3(0, 0.04, 0.34), q, new THREE.Vector3(1, 1, 1));
  parts.push(normalizeGeometry(gussetGeo).applyMatrix4(mat));
  gussetGeo.dispose();

  // Elbow socket collar at the end of the 45° overhang arm
  const elbowZ = Math.cos(Math.PI * 0.25) * armLen + 0.04;
  const elbowY = Math.sin(Math.PI * 0.25) * armLen + 0.08;
  const elbowCollar = new THREE.BoxGeometry(0.26, 0.26, 0.26);
  mat.makeTranslation(0, elbowY, elbowZ);
  parts.push(normalizeGeometry(elbowCollar).applyMatrix4(mat));
  elbowCollar.dispose();

  // 3. Main 2.45m tapered square-section spike pointing inward (+Z) with -15° downward prison-hook pitch
  const pitchRad = THREE.MathUtils.degToRad(HERO_OVERHANG_PITCH_DEG); // -15° downward
  const dirZ = Math.cos(pitchRad);
  const dirY = Math.sin(pitchRad); // negative -> pitches downward!
  const upVec = new THREE.Vector3(0, 1, 0);
  const spikeDir = new THREE.Vector3(0, dirY, dirZ).normalize();
  const qSpike = new THREE.Quaternion().setFromUnitVectors(upVec, spikeDir);

  const shaftLen = length - 0.68;
  const shaft = new THREE.CylinderGeometry(0.055, 0.105, shaftLen, 4);
  const shaftMid = shaftLen * 0.5;
  const qShaftSpin = new THREE.Quaternion().setFromAxisAngle(upVec, Math.PI * 0.25);
  const qShaft = qSpike.clone().multiply(qShaftSpin);
  mat.compose(
    new THREE.Vector3(0, elbowY + dirY * shaftMid, elbowZ + dirZ * shaftMid),
    qShaft,
    new THREE.Vector3(1, 1, 1),
  );
  parts.push(normalizeGeometry(shaft).applyMatrix4(mat));
  shaft.dispose();

  // 4. Forged collar ring + hooked downward spearhead tip (curves an extra -18° downward for brutal prison-hook profile)
  const collarDist = shaftLen - 0.04;
  const collar = new THREE.BoxGeometry(0.18, 0.11, 0.18);
  mat.compose(
    new THREE.Vector3(0, elbowY + dirY * collarDist, elbowZ + dirZ * collarDist),
    qSpike,
    new THREE.Vector3(1, 1, 1),
  );
  parts.push(normalizeGeometry(collar).applyMatrix4(mat));
  collar.dispose();

  const tipDir = new THREE.Vector3(
    0,
    Math.sin(pitchRad - THREE.MathUtils.degToRad(16)),
    Math.cos(pitchRad - THREE.MathUtils.degToRad(16)),
  ).normalize();
  const qTip = new THREE.Quaternion().setFromUnitVectors(upVec, tipDir).multiply(qShaftSpin);
  const bladeH = 0.72;
  const blade = new THREE.ConeGeometry(0.115, bladeH, 4);
  mat.compose(
    new THREE.Vector3(
      0,
      elbowY + dirY * shaftLen + tipDir.y * (bladeH * 0.45),
      elbowZ + dirZ * shaftLen + tipDir.z * (bladeH * 0.45),
    ),
    qTip,
    new THREE.Vector3(1, 1, 1),
  );
  parts.push(normalizeGeometry(blade).applyMatrix4(mat));
  blade.dispose();

  // 5. Twin downward-hooked prison barbs along the underside & flanks
  const barbOffsets: Array<{ dist: number; sideX: number; dropY: number; len: number }> = [
    { dist: length * 0.48, sideX: 0.11, dropY: -0.04, len: 0.36 },
    { dist: length * 0.48, sideX: -0.11, dropY: -0.04, len: 0.36 },
    { dist: length * 0.70, sideX: 0.0, dropY: -0.12, len: 0.40 },
  ];
  for (const b of barbOffsets) {
    const barb = new THREE.ConeGeometry(0.048, b.len, 4);
    const barbDir = new THREE.Vector3(b.sideX * 2.2, -0.78, -0.58).normalize();
    const qBarb = new THREE.Quaternion().setFromUnitVectors(upVec, barbDir);
    mat.compose(
      new THREE.Vector3(
        b.sideX,
        elbowY + dirY * b.dist + b.dropY,
        elbowZ + dirZ * b.dist,
      ),
      qBarb,
      new THREE.Vector3(1, 1, 1),
    );
    parts.push(normalizeGeometry(barb).applyMatrix4(mat));
    barb.dispose();
  }

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged ?? new THREE.ConeGeometry(0.11, length, 4);
}

/**
 * Generates a pale stone climb-scrape decal CanvasTexture (boot & desperate finger/iron gouges
 * scoring the dark inner West Gate stone directly beneath the prison overhang spikes).
 */
function buildClimbScrapeDecalTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  // Seeded deterministic PRNG for repeatable pale limestone scrape gouges
  let s = 204891;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };

  // Pale chalky stone dust blotches along climbing lanes
  for (let i = 0; i < 42; i++) {
    const cx = 48 + rand() * (w - 96);
    const cy = 40 + rand() * (h - 80);
    const rx = 8 + rand() * 24;
    const ry = 22 + rand() * 64;
    const grad = ctx.createRadialGradient(cx, cy, 1, cx, cy, Math.max(rx, ry));
    grad.addColorStop(0, `rgba(214, 210, 198, ${(0.12 + rand() * 0.16).toFixed(3)})`);
    grad.addColorStop(1, 'rgba(214, 210, 198, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, (rand() - 0.5) * 0.35, 0, Math.PI * 2);
    ctx.fill();
  }

  // Clusters of sharp downward/diagonal pale scrape gouges (chipped mortar + scratched stone)
  for (let c = 0; c < 18; c++) {
    const baseX = 36 + rand() * (w - 72);
    const baseY = 30 + rand() * (h * 0.62);
    const prongs = 3 + Math.floor(rand() * 3);
    const tilt = (rand() - 0.5) * 28;
    const len = 75 + rand() * 145;
    for (let p = 0; p < prongs; p++) {
      const px = baseX + (p - prongs * 0.5) * (6 + rand() * 5);
      const py = baseY + (rand() - 0.5) * 14;
      const alpha = 0.35 + rand() * 0.42;
      ctx.strokeStyle = `rgba(226, 222, 212, ${alpha.toFixed(3)})`;
      ctx.lineWidth = 1.6 + rand() * 2.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.quadraticCurveTo(
        px + tilt * 0.5 + (rand() - 0.5) * 12,
        py + len * 0.52,
        px + tilt + (rand() - 0.5) * 10,
        py + len,
      );
      ctx.stroke();

      // Subtle dark undercut shadow beside each pale stone gouge
      ctx.strokeStyle = `rgba(28, 26, 24, ${(alpha * 0.35).toFixed(3)})`;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(px + 2.2, py + 1.5);
      ctx.lineTo(px + tilt + 2.2, py + len + 1.5);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds the standalone animated/morphable Hero Bending Spike (`PROP_HERO_BENDING_SPIKE`)
 * mounted on the inner East 30m fortress wall lip.
 * Calling `setBend(t01)` bends the 3 articulated forged-iron segments smoothly outward over 1.0s
 * for the finale close-up shot while staying 100% Blender `.glb` export compatible!
 */
function buildHeroBendingSpike(
  materials: WorldMaterialBank,
  worldPos: THREE.Vector3,
  inwardYawRad: number,
): {
  group: THREE.Group;
  setBend: (bend01: number) => void;
} {
  const root = new THREE.Group();
  root.name = 'PROP_HERO_BENDING_SPIKE';
  root.position.copy(worldPos);
  root.rotation.y = inwardYawRad; // local +Z points strictly inward toward town (-X on East wall)

  // 1. Fixed bolted wall plate + 45° overhang bracket arm
  const bracketGroup = new THREE.Group();
  bracketGroup.name = 'HERO_SPIKE_BRACKET';
  const bracketParts: THREE.BufferGeometry[] = [];
  const mat = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const euler = new THREE.Euler();

  const backPlate = new THREE.BoxGeometry(0.48, 0.82, 0.16);
  mat.makeTranslation(0, -0.05, 0.04);
  bracketParts.push(normalizeGeometry(backPlate).applyMatrix4(mat));
  backPlate.dispose();

  for (const bx of [-0.15, 0.15]) {
    for (const by of [-0.28, 0.18]) {
      const bolt = new THREE.BoxGeometry(0.085, 0.085, 0.10);
      mat.makeTranslation(bx, by, 0.14);
      bracketParts.push(normalizeGeometry(bolt).applyMatrix4(mat));
      bolt.dispose();
    }
  }

  const armLen = 0.88;
  const armGeo = new THREE.BoxGeometry(0.20, 0.18, armLen);
  euler.set(-Math.PI * 0.25, 0, 0);
  q.setFromEuler(euler);
  const armMidZ = Math.cos(Math.PI * 0.25) * (armLen * 0.5) + 0.05;
  const armMidY = Math.sin(Math.PI * 0.25) * (armLen * 0.5) + 0.08;
  mat.compose(new THREE.Vector3(0, armMidY, armMidZ), q, new THREE.Vector3(1, 1, 1));
  bracketParts.push(normalizeGeometry(armGeo).applyMatrix4(mat));
  armGeo.dispose();

  const gussetGeo = new THREE.BoxGeometry(0.12, 0.12, 0.74);
  euler.set(-0.88, 0, 0);
  q.setFromEuler(euler);
  mat.compose(new THREE.Vector3(0, 0.04, 0.34), q, new THREE.Vector3(1, 1, 1));
  bracketParts.push(normalizeGeometry(gussetGeo).applyMatrix4(mat));
  gussetGeo.dispose();

  const elbowZ = Math.cos(Math.PI * 0.25) * armLen + 0.04;
  const elbowY = Math.sin(Math.PI * 0.25) * armLen + 0.08;
  const elbowCollar = new THREE.BoxGeometry(0.28, 0.28, 0.28);
  mat.makeTranslation(0, elbowY, elbowZ);
  bracketParts.push(normalizeGeometry(elbowCollar).applyMatrix4(mat));
  elbowCollar.dispose();

  const mergedBracket = mergeGeometries(bracketParts, false)!;
  for (const p of bracketParts) p.dispose();
  const bracketMesh = new THREE.Mesh(mergedBracket, materials.wroughtIronOverhang);
  bracketMesh.name = 'HERO_SPIKE_BRACKET_MESH';
  bracketMesh.castShadow = true;
  bracketMesh.receiveShadow = true;
  bracketGroup.add(bracketMesh);
  root.add(bracketGroup);

  // 2. Three articulated bending spike segments pivoted at the elbow collar
  // Base pose: local +Z angled -15° downward inward -> rotation.x = +15° tilts +Z downward (-Y)!
  const basePitchX = THREE.MathUtils.degToRad(15);

  const seg0Pivot = new THREE.Group();
  seg0Pivot.name = 'HERO_SPIKE_SEG_0';
  seg0Pivot.position.set(0, elbowY, elbowZ);
  seg0Pivot.rotation.x = basePitchX;
  root.add(seg0Pivot);

  const s0Len = 0.86;
  const s0Geo = new THREE.CylinderGeometry(0.088, 0.112, s0Len, 4);
  s0Geo.rotateY(Math.PI * 0.25);
  s0Geo.rotateX(Math.PI * 0.5); // align cylinder axis along +Z
  s0Geo.translate(0, 0, s0Len * 0.5);
  const s0Mesh = new THREE.Mesh(s0Geo, materials.wroughtIronOverhang);
  s0Mesh.castShadow = true;
  s0Mesh.receiveShadow = true;
  seg0Pivot.add(s0Mesh);

  const seg1Pivot = new THREE.Group();
  seg1Pivot.name = 'HERO_SPIKE_SEG_1';
  seg1Pivot.position.set(0, 0, s0Len - 0.04);
  seg0Pivot.add(seg1Pivot);

  const s1Len = 0.86;
  const s1Geo = new THREE.CylinderGeometry(0.064, 0.088, s1Len, 4);
  s1Geo.rotateY(Math.PI * 0.25);
  s1Geo.rotateX(Math.PI * 0.5);
  s1Geo.translate(0, 0, s1Len * 0.5);
  const s1Mesh = new THREE.Mesh(s1Geo, materials.wroughtIronOverhang);
  s1Mesh.castShadow = true;
  s1Mesh.receiveShadow = true;
  seg1Pivot.add(s1Mesh);

  // Mid forged iron barbs on seg1
  for (const sx of [-0.11, 0.11]) {
    const barb = new THREE.Mesh(
      new THREE.ConeGeometry(0.048, 0.36, 4),
      materials.wroughtIronOverhang,
    );
    barb.position.set(sx, -0.04, 0.34);
    barb.rotation.set(-2.2, 0, sx > 0 ? -0.45 : 0.45);
    barb.castShadow = true;
    seg1Pivot.add(barb);
  }

  const seg2Pivot = new THREE.Group();
  seg2Pivot.name = 'HERO_SPIKE_SEG_2';
  seg2Pivot.position.set(0, 0, s1Len - 0.04);
  seg1Pivot.add(seg2Pivot);

  // Live grip target node moving directly with the articulated bending steel shaft (queried by getPropTarget!)
  const gripNode = new THREE.Group();
  gripNode.name = 'HERO_SPIKE_GRIP_NODE';
  gripNode.position.set(0, 0, s1Len * 0.65);
  seg1Pivot.add(gripNode);

  const tipParts: THREE.BufferGeometry[] = [];
  const tipCollar = new THREE.BoxGeometry(0.18, 0.18, 0.12);
  mat.makeTranslation(0, 0, 0.04);
  tipParts.push(normalizeGeometry(tipCollar).applyMatrix4(mat));
  tipCollar.dispose();

  const bladeLen = 0.78;
  const bladeGeo = new THREE.ConeGeometry(0.118, bladeLen, 4);
  bladeGeo.rotateY(Math.PI * 0.25);
  bladeGeo.rotateX(Math.PI * 0.5 + THREE.MathUtils.degToRad(14));
  bladeGeo.translate(0, -0.08, bladeLen * 0.48);
  tipParts.push(normalizeGeometry(bladeGeo));
  bladeGeo.dispose();

  const underBarb = new THREE.ConeGeometry(0.05, 0.38, 4);
  underBarb.rotateX(-2.25);
  underBarb.translate(0, -0.14, 0.18);
  tipParts.push(normalizeGeometry(underBarb));
  underBarb.dispose();

  const mergedTip = mergeGeometries(tipParts, false)!;
  for (const p of tipParts) p.dispose();
  const s2Mesh = new THREE.Mesh(mergedTip, materials.wroughtIronOverhang);
  s2Mesh.castShadow = true;
  s2Mesh.receiveShadow = true;
  seg2Pivot.add(s2Mesh);

  const setBend = (bend01: number): void => {
    const t = Math.max(0, Math.min(1, bend01));
    // Smooth cubic ease-in-out steel yield bending progressively OUTWARD (-X rotation pitches +Z upward & backward over outer parapet!)
    const e = t * t * (3 - 2 * t);
    seg0Pivot.rotation.x = basePitchX - e * THREE.MathUtils.degToRad(36);
    seg1Pivot.rotation.x = -e * THREE.MathUtils.degToRad(44);
    seg2Pivot.rotation.x = -e * THREE.MathUtils.degToRad(48);
    root.userData.bendProgress = t;
  };
  setBend(0);

  return { group: root, setBend };
}

function addWallLanternToMerger(
  merger: MaterialBucketMerger,
  materials: WorldMaterialBank,
  worldPos: THREE.Vector3,
  rotY: number,
  addPointLight: boolean,
  lightParent: THREE.Object3D,
  lanternLights: THREE.PointLight[],
): void {
  const g = new THREE.Group();
  g.position.copy(worldPos);
  g.rotation.y = rotY;

  const wallPlate = new THREE.Mesh(
    new THREE.BoxGeometry(0.14, 0.42, 0.06),
    materials.rustedIron,
  );
  g.add(wallPlate);

  const arm = new THREE.Mesh(
    new THREE.BoxGeometry(0.06, 0.06, 0.52),
    materials.rustedIron,
  );
  arm.position.set(0, 0.14, 0.26);
  g.add(arm);

  const cap = new THREE.Mesh(
    new THREE.ConeGeometry(0.2, 0.16, 4),
    materials.rustedIron,
  );
  cap.position.set(0, 0.04, 0.46);
  cap.rotation.y = Math.PI / 4;
  g.add(cap);

  const bulb = new THREE.Mesh(
    new THREE.CylinderGeometry(0.1, 0.08, 0.24, 6),
    materials.lanternEmissive,
  );
  bulb.position.set(0, -0.14, 0.46);
  g.add(bulb);

  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.07, 0.08, 6),
    materials.rustedIron,
  );
  base.position.set(0, -0.28, 0.46);
  g.add(base);

  merger.addMeshParts(g);

  if (addPointLight) {
    const light = new THREE.PointLight(0xffb84d, 24, 24, 2);
    const localOff = new THREE.Vector3(0, -0.16, 0.56).applyAxisAngle(
      new THREE.Vector3(0, 1, 0),
      rotY,
    );
    light.position.copy(worldPos).add(localOff);
    light.castShadow = false;
    lightParent.add(light);
    lanternLights.push(light);
  }
}

/**
 * Builds the vaulted West Gatehouse portal (consolidated into ~6 clean merged meshes!):
 * - WEST_GATE_PORTCULLIS (1 merged iron mesh)
 * - WEST_GATE_SIDE_DOOR (arched oak door with straps + carved stone voussoirs, merged cleanly)
 * - WEST_GUARD_SHACK (3.5m x 3.5m walkable stone guard room merged by material)
 */
function buildWestGatehouse(
  materials: WorldMaterialBank,
  lanternLights: THREE.PointLight[],
  fortressMerger: MaterialBucketMerger,
): THREE.Group {
  const gateGroup = new THREE.Group();
  gateGroup.name = 'WEST_GATEHOUSE';

  const wallCenterX = -(TOWN_APOTHEM - WALL_THICKNESS * 0.5); // -155.75
  const outerFaceX = -TOWN_APOTHEM; // -160.0
  const innerFaceX = -WALL_INNER_APOTHEM; // -151.5

  // 1. Twin flanking barbican gatehouse towers (33.5m tall) + upper wall + arch voussoirs -> merged into fortressMerger!
  const masonTemp = new THREE.Group();
  const pierDepthX = WALL_THICKNESS + 3.8;
  const pierWidthZ = 6.2;
  const pierHeight = 33.5;

  for (const side of [-1, 1]) {
    const pierZ = side * 9.8;
    const shaft = new THREE.Mesh(
      new RoundedBoxGeometry(pierDepthX, pierHeight + 1.5, pierWidthZ, 2, 0.14),
      materials.fortressStone,
    );
    shaft.position.set(wallCenterX - 0.5, (pierHeight - 1.5) * 0.5, pierZ);
    masonTemp.add(shaft);

    const plinth = new THREE.Mesh(
      new RoundedBoxGeometry(pierDepthX + 0.7, 5.2, pierWidthZ + 0.7, 2, 0.1),
      materials.fortressStoneDark,
    );
    plinth.position.set(wallCenterX - 0.5, 1.8, pierZ);
    masonTemp.add(plinth);

    const crown = new THREE.Mesh(
      new RoundedBoxGeometry(pierDepthX + 0.9, 1.3, pierWidthZ + 0.9, 2, 0.08),
      materials.fortressStoneDark,
    );
    crown.position.set(wallCenterX - 0.5, pierHeight - 0.4, pierZ);
    masonTemp.add(crown);

    for (let mz = -2.2; mz <= 2.25; mz += 2.2) {
      for (const mx of [-pierDepthX * 0.44, pierDepthX * 0.44]) {
        const merlon = new THREE.Mesh(
          new THREE.BoxGeometry(1.1, 1.5, 1.2),
          materials.fortressStone,
        );
        merlon.position.set(wallCenterX - 0.5 + mx, pierHeight + 0.95, pierZ + mz);
        masonTemp.add(merlon);
      }
    }
  }

  const overGateH = WALL_HEIGHT - 7.5;
  const overGate = new THREE.Mesh(
    new THREE.BoxGeometry(WALL_THICKNESS + 0.4, overGateH, 13.6),
    materials.fortressStone,
  );
  overGate.position.set(wallCenterX, 7.5 + overGateH * 0.5, 0);
  masonTemp.add(overGate);

  const archSpan = 11.0;
  const springY = 5.4;
  const archRadius = archSpan * 0.5;
  const voussoirCount = 13;
  for (const faceX of [outerFaceX - 0.35, innerFaceX + 0.35]) {
    for (let i = 0; i < voussoirCount; i++) {
      const t = (i + 0.5) / voussoirCount;
      const ang = t * Math.PI;
      const vz = Math.cos(ang) * archRadius;
      const vy = springY + Math.sin(ang) * 2.25;
      const vMesh = new THREE.Mesh(
        new RoundedBoxGeometry(0.95, 0.95, 1.05, 1, 0.05),
        materials.fortressStoneDark,
      );
      vMesh.position.set(faceX, vy, vz);
      vMesh.rotation.x = ang - Math.PI * 0.5;
      masonTemp.add(vMesh);
    }
  }

  for (const side of [-1, 1]) {
    const jamb = new THREE.Mesh(
      new THREE.BoxGeometry(WALL_THICKNESS + 0.6, 7.5, 1.3),
      materials.fortressStoneDark,
    );
    jamb.position.set(wallCenterX, 3.75, side * 6.15);
    masonTemp.add(jamb);
  }

  // Side-door masonry surround & upper wall
  const sideDoorZ = 14.4;
  const overSideDoor = new THREE.Mesh(
    new THREE.BoxGeometry(WALL_THICKNESS, WALL_HEIGHT - 2.6, 3.2),
    materials.fortressStone,
  );
  overSideDoor.position.set(wallCenterX, 2.6 + (WALL_HEIGHT - 2.6) * 0.5, sideDoorZ);
  masonTemp.add(overSideDoor);

  const sdHalfW = 0.80;
  const sdSpringY = 1.92;
  const sdArchR = 0.80;
  for (const fx of [outerFaceX - 0.16, innerFaceX + 0.16]) {
    for (const s of [-1, 1]) {
      const sideJamb = new THREE.Mesh(
        new RoundedBoxGeometry(0.48, sdSpringY + 0.08, 0.34, 1, 0.04),
        materials.fortressStoneDark,
      );
      sideJamb.position.set(fx, sdSpringY * 0.5, sideDoorZ + s * (sdHalfW + 0.17));
      masonTemp.add(sideJamb);
    }
    const archSegs = 9;
    for (let i = 0; i < archSegs; i++) {
      const ang = ((i + 0.5) / archSegs) * Math.PI;
      const vz = sideDoorZ + Math.cos(ang) * (sdArchR + 0.16);
      const vy = sdSpringY + Math.sin(ang) * (sdArchR + 0.16);
      const vStone = new THREE.Mesh(
        new RoundedBoxGeometry(0.52, 0.36, 0.34, 1, 0.03),
        materials.fortressStoneDark,
      );
      vStone.position.set(fx, vy, vz);
      vStone.rotation.x = ang - Math.PI * 0.5;
      masonTemp.add(vStone);
    }
  }
  fortressMerger.addMeshParts(masonTemp);

  // 2. WEST_GATE_PORTCULLIS — Consolidated into 1 single iron mesh (down from 84 draw calls!)
  const portcullisGroup = new THREE.Group();
  portcullisGroup.name = 'WEST_GATE_PORTCULLIS';
  const portMerger = new MaterialBucketMerger();
  const portTemp = new THREE.Group();
  const portX = outerFaceX + 1.35;

  const barCount = 17;
  const vBarGeo = new THREE.BoxGeometry(0.16, 7.45, 0.16);
  const spikeTipGeo = new THREE.ConeGeometry(0.11, 0.42, 4);
  for (let i = 0; i < barCount; i++) {
    const bz = -5.2 + (i / (barCount - 1)) * 10.4;
    const bar = new THREE.Mesh(vBarGeo, materials.rustedIron);
    bar.position.set(portX, 3.82, bz);
    portTemp.add(bar);

    const tip = new THREE.Mesh(spikeTipGeo, materials.rustedIron);
    tip.position.set(portX, 0.21, bz);
    tip.rotation.x = Math.PI;
    portTemp.add(tip);
  }

  const crossYs = [1.1, 2.55, 4.05, 5.55, 7.05];
  const hBarGeo = new THREE.BoxGeometry(0.24, 0.24, 11.0);
  const boltGeo = new THREE.BoxGeometry(0.32, 0.3, 0.3);
  for (const cy of crossYs) {
    const beam = new THREE.Mesh(hBarGeo, materials.rustedIron);
    beam.position.set(portX, cy, 0);
    portTemp.add(beam);

    for (let i = 0; i < barCount; i += 2) {
      const bz = -5.2 + (i / (barCount - 1)) * 10.4;
      const bolt = new THREE.Mesh(boltGeo, materials.rustedIron);
      bolt.position.set(portX, cy, bz);
      portTemp.add(bolt);
    }
  }
  portMerger.addMeshParts(portTemp);
  portMerger.flushInto(portcullisGroup, 'WEST_PORTCULLIS_IRON', true, true);
  gateGroup.add(portcullisGroup);

  // 3. WEST_GATE_SIDE_DOOR — Arched oak door leaf merged cleanly by material (~3 draw calls)
  const sideDoorGroup = new THREE.Group();
  sideDoorGroup.name = 'WEST_GATE_SIDE_DOOR';
  const doorPivot = new THREE.Group();
  doorPivot.name = 'WEST_SIDE_DOOR_LEAF';
  doorPivot.position.set(outerFaceX + 0.65, 0, sideDoorZ + 0.78);
  doorPivot.rotation.y = -0.58;

  const doorTemp = new THREE.Group();
  const archedLeafShape = new THREE.Shape();
  archedLeafShape.moveTo(0, 0);
  archedLeafShape.lineTo(1.54, 0);
  archedLeafShape.lineTo(1.54, 1.90);
  archedLeafShape.absellipse(0.77, 1.90, 0.77, 0.66, 0, Math.PI, false, 0);
  archedLeafShape.closePath();

  const archedLeafGeo = new THREE.ExtrudeGeometry(archedLeafShape, {
    depth: 0.14,
    bevelEnabled: false,
    curveSegments: 10,
  });
  archedLeafGeo.rotateY(Math.PI * 0.5);
  archedLeafGeo.translate(-0.07, 0, 0);
  doorTemp.add(new THREE.Mesh(archedLeafGeo, materials.barrelOak));

  for (let p = 1; p <= 4; p++) {
    const seam = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 1.95, 0.025),
      materials.houseTimberDark,
    );
    seam.position.set(0, 1.0, -p * 0.31);
    doorTemp.add(seam);
  }
  for (const hy of [0.52, 1.72]) {
    const strap = new THREE.Mesh(
      new THREE.BoxGeometry(0.20, 0.12, 1.24),
      materials.rustedIron,
    );
    strap.position.set(0, hy, -0.64);
    doorTemp.add(strap);
    for (let rv = 0; rv < 4; rv++) {
      const rivet = new THREE.Mesh(
        new THREE.BoxGeometry(0.23, 0.05, 0.05),
        materials.rustedIron,
      );
      rivet.position.set(0, hy, -0.22 - rv * 0.28);
      doorTemp.add(rivet);
    }
  }
  const ringPull = new THREE.Mesh(
    new THREE.TorusGeometry(0.085, 0.022, 6, 14),
    materials.rustedIron,
  );
  ringPull.position.set(-0.11, 1.18, -1.32);
  ringPull.rotation.y = Math.PI / 2;
  doorTemp.add(ringPull);

  const doorMerger = new MaterialBucketMerger();
  doorMerger.addMeshParts(doorTemp);
  doorMerger.flushInto(doorPivot, 'WEST_SIDE_DOOR_PART', true, true);
  sideDoorGroup.add(doorPivot);
  gateGroup.add(sideDoorGroup);

  // 4. WEST_GUARD_SHACK — 3.5m x 3.5m walkable stone guard room merged cleanly into 3 meshes
  const shack = new THREE.Group();
  shack.name = 'WEST_GUARD_SHACK';
  const sx = innerFaceX + 2.35;
  const sz = 10.6;
  const shackW = 3.5;
  const shackD = 3.5;
  const shackH = 3.0;
  const wallT = 0.28;

  const shackTemp = new THREE.Group();
  const addBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    rotZ = 0,
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.z = rotZ;
    shackTemp.add(m);
  };

  addBox(shackW + 0.3, 0.14, shackD + 0.3, sx, 0.04, sz, materials.fortressStoneDark);
  addBox(wallT, shackH, shackD, sx - shackW * 0.5, shackH * 0.5, sz, materials.fortressStone);
  addBox(shackW, shackH, wallT, sx, shackH * 0.5, sz + shackD * 0.5, materials.fortressStone);
  addBox(1.1, shackH, wallT, sx - 1.2, shackH * 0.5, sz - shackD * 0.5, materials.fortressStone);
  addBox(1.05, shackH, wallT, sx + 1.22, shackH * 0.5, sz - shackD * 0.5, materials.fortressStone);
  addBox(1.4, 0.65, wallT + 0.06, sx + 0.02, 2.67, sz - shackD * 0.5, materials.weatheredTimber);
  addBox(wallT, 1.15, shackD, sx + shackW * 0.5, 0.575, sz, materials.fortressStone);
  addBox(wallT, 0.85, shackD, sx + shackW * 0.5, 2.575, sz, materials.fortressStone);
  for (const ws of [-1, 1]) {
    addBox(wallT, 1.0, 1.15, sx + shackW * 0.5, 1.65, sz + ws * 1.18, materials.fortressStone);
  }
  addBox(shackW + 0.75, 0.24, shackD + 0.75, sx + 0.1, shackH + 0.28, sz, materials.weatheredTimber, -0.16);

  // Table & stool
  addBox(1.15, 0.08, 0.72, sx - 0.85, 0.78, sz + 0.55, materials.weatheredTimber);
  for (const lx of [-0.48, 0.48]) {
    for (const lz of [-0.28, 0.28]) {
      addBox(0.08, 0.74, 0.08, sx - 0.85 + lx, 0.37, sz + 0.55 + lz, materials.weatheredTimber);
    }
  }
  const stoolTop = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.22, 0.06, 8),
    materials.weatheredTimber,
  );
  stoolTop.position.set(sx + 0.2, 0.48, sz + 0.5);
  shackTemp.add(stoolTop);
  const stoolLeg = new THREE.Mesh(
    new THREE.CylinderGeometry(0.05, 0.12, 0.45, 6),
    materials.weatheredTimber,
  );
  stoolLeg.position.set(sx + 0.2, 0.23, sz + 0.5);
  shackTemp.add(stoolLeg);

  const shackMerger = new MaterialBucketMerger();
  shackMerger.addMeshParts(shackTemp);
  shackMerger.flushInto(shack, 'WEST_GUARD_SHACK_MESH', true, true);

  addWallLanternToMerger(
    fortressMerger,
    materials,
    new THREE.Vector3(sx - shackW * 0.5 + 0.16, 2.05, sz + 0.15),
    Math.PI * 0.5,
    true,
    shack,
    lanternLights,
  );
  addWallLanternToMerger(
    fortressMerger,
    materials,
    new THREE.Vector3(outerFaceX - 2.38, 4.1, -6.9),
    -Math.PI * 0.5,
    true,
    gateGroup,
    lanternLights,
  );
  addWallLanternToMerger(
    fortressMerger,
    materials,
    new THREE.Vector3(outerFaceX - 2.38, 4.1, 6.9),
    -Math.PI * 0.5,
    true,
    gateGroup,
    lanternLights,
  );

  gateGroup.add(shack);

  registerSolidFootprint({
    id: 'west_guard_shack',
    name: shack.name,
    box: new THREE.Box3().setFromObject(shack),
    category: 'shack',
    embedDepth: 0.05,
    allowWallContact: true,
  });

  return gateGroup;
}

/**
 * Permanent visible grounded Gate Guard Anchor marker flush on the town cobbles
 * beside each gate archway (exportable in .glb, zero clipping).
 */
function buildGateGuardAnchor(
  name: string,
  materials: WorldMaterialBank,
  x: number,
  z: number,
  facingYaw: number,
): THREE.Group {
  const anchor = new THREE.Group();
  anchor.name = name;
  anchor.position.set(x, 0, z);
  anchor.rotation.y = facingYaw;
  anchor.userData.anchorType = 'gate_guard';
  anchor.userData.groundY = 0;

  const temp = new THREE.Group();
  // Low beveled dark-stone plinth pad (y = 0..0.04m)
  const pad = new THREE.Mesh(
    new THREE.CylinderGeometry(0.62, 0.68, 0.04, 12),
    materials.fortressStoneDark,
  );
  pad.position.y = 0.02;
  temp.add(pad);

  // Inlaid weathered brass guard medallion ring & forward-facing direction pointer (+Z in local anchor space)
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.48, 0.028, 6, 16),
    materials.innKeyBrass,
  );
  ring.rotation.x = Math.PI * 0.5;
  ring.position.y = 0.045;
  temp.add(ring);

  const chevron = new THREE.Mesh(
    new THREE.ConeGeometry(0.16, 0.34, 3),
    materials.innKeyBrass,
  );
  chevron.rotation.x = Math.PI * 0.5;
  chevron.position.set(0, 0.048, 0.30);
  temp.add(chevron);

  const merger = new MaterialBucketMerger();
  merger.addMeshParts(temp);
  merger.flushInto(anchor, `${name}_MESH`, false, true);
  return anchor;
}

/**
 * Pass 5.2 Full Matching EAST_GATEHOUSE directly opposite West Gatehouse (x = +160m, z = 0):
 * - Twin buttressed 33.5m watchtowers, arched vaulted stone passage & crenellated parapet
 * - Animated EAST_GATE_PORTCULLIS + double arched oak EAST_GATE_TIMBER_DOORS
 *   (swung WIDE OPEN in Sunset Exit / Daytime; bolted shut in Dusk / Night)
 * - Warm 2800K iron wall lanterns (inner & outer faces)
 * - Recessed stone EAST_GUARD_BOOTH
 * - Grounded ANCHOR_EAST_GATE_GUARD marker flush on the cobbles beside the archway
 */
function buildEastExitGate(
  materials: WorldMaterialBank,
  lanternLights: THREE.PointLight[],
  fortressMerger: MaterialBucketMerger,
): {
  eastGateGroup: THREE.Group;
  setEastGateOpenFactor: (open01: number) => void;
  setEastGateSlamProgress: (progress01: number) => void;
  triggerEastGateSlam: () => void;
  resetEastGate: () => void;
  isEastGateSlammed: () => boolean;
  getEastGateClearHeightM: () => number;
  updateEastGate: (dt: number) => void;
} {
  const eastGateGroup = new THREE.Group();
  eastGateGroup.name = 'EAST_GATEHOUSE';

  const wallCenterX = TOWN_APOTHEM - WALL_THICKNESS * 0.5; // +155.75
  const outerFaceX = TOWN_APOTHEM; // +160.0
  const innerFaceX = WALL_INNER_APOTHEM; // +151.5

  // 1. Twin flanking 33.5m buttressed gatehouse watchtowers + vaulted stone passage + arch voussoirs
  const masonTemp = new THREE.Group();
  const pierDepthX = WALL_THICKNESS + 3.8;
  const pierWidthZ = 6.2;
  const pierHeight = 33.5;

  for (const side of [-1, 1]) {
    const pierZ = side * 9.8;
    const shaft = new THREE.Mesh(
      new RoundedBoxGeometry(pierDepthX, pierHeight + 1.5, pierWidthZ, 2, 0.14),
      materials.fortressStone,
    );
    shaft.position.set(wallCenterX + 0.5, (pierHeight - 1.5) * 0.5, pierZ);
    masonTemp.add(shaft);

    const plinth = new THREE.Mesh(
      new RoundedBoxGeometry(pierDepthX + 0.7, 5.2, pierWidthZ + 0.7, 2, 0.1),
      materials.fortressStoneDark,
    );
    plinth.position.set(wallCenterX + 0.5, 1.8, pierZ);
    masonTemp.add(plinth);

    const crown = new THREE.Mesh(
      new RoundedBoxGeometry(pierDepthX + 0.9, 1.3, pierWidthZ + 0.9, 2, 0.08),
      materials.fortressStoneDark,
    );
    crown.position.set(wallCenterX + 0.5, pierHeight - 0.4, pierZ);
    masonTemp.add(crown);

    // Outer stepped stone buttress framing the East Escape road silhouette
    const buttress = new THREE.Mesh(
      new RoundedBoxGeometry(1.6, 22.0, 2.0, 1, 0.08),
      materials.fortressStoneDark,
    );
    buttress.position.set(outerFaceX + 2.55, 10.5, pierZ);
    masonTemp.add(buttress);

    for (let mz = -2.2; mz <= 2.25; mz += 2.2) {
      for (const mx of [-pierDepthX * 0.44, pierDepthX * 0.44]) {
        const merlon = new THREE.Mesh(
          new THREE.BoxGeometry(1.1, 1.5, 1.2),
          materials.fortressStone,
        );
        merlon.position.set(wallCenterX + 0.5 + mx, pierHeight + 0.95, pierZ + mz);
        masonTemp.add(merlon);
      }
    }
  }

  // Vaulted upper stone bridge over the 11.0m × 7.5m East Exit archway
  const overGateH = WALL_HEIGHT - 7.5;
  const overGate = new THREE.Mesh(
    new THREE.BoxGeometry(WALL_THICKNESS + 0.4, overGateH, 13.6),
    materials.fortressStone,
  );
  overGate.position.set(wallCenterX, 7.5 + overGateH * 0.5, 0);
  masonTemp.add(overGate);

  const archSpan = 11.0;
  const springY = 5.4;
  const archRadius = archSpan * 0.5;
  const voussoirCount = 13;
  for (const faceX of [outerFaceX + 0.35, innerFaceX - 0.35]) {
    for (let i = 0; i < voussoirCount; i++) {
      const t = (i + 0.5) / voussoirCount;
      const ang = t * Math.PI;
      const vz = Math.cos(ang) * archRadius;
      const vy = springY + Math.sin(ang) * 2.25;
      const vMesh = new THREE.Mesh(
        new RoundedBoxGeometry(0.95, 0.95, 1.05, 1, 0.05),
        materials.fortressStoneDark,
      );
      vMesh.position.set(faceX, vy, vz);
      vMesh.rotation.x = ang - Math.PI * 0.5;
      masonTemp.add(vMesh);
    }
  }

  for (const side of [-1, 1]) {
    const jamb = new THREE.Mesh(
      new THREE.BoxGeometry(WALL_THICKNESS + 0.6, 7.5, 1.3),
      materials.fortressStoneDark,
    );
    jamb.position.set(wallCenterX, 3.75, side * 6.15);
    masonTemp.add(jamb);
  }
  fortressMerger.addMeshParts(masonTemp);

  // 2. Animated EAST_GATE_PORTCULLIS (1 merged iron mesh — lifts cleanly into upper vault when open!)
  const eastPortcullis = new THREE.Group();
  eastPortcullis.name = 'EAST_GATE_PORTCULLIS';
  const portMerger = new MaterialBucketMerger();
  const portTemp = new THREE.Group();
  const portX = outerFaceX - 1.35;

  const barCount = 17;
  const vBarGeo = new THREE.BoxGeometry(0.16, 7.45, 0.16);
  const spikeTipGeo = new THREE.ConeGeometry(0.11, 0.42, 4);
  for (let i = 0; i < barCount; i++) {
    const bz = -5.2 + (i / (barCount - 1)) * 10.4;
    const bar = new THREE.Mesh(vBarGeo, materials.rustedIron);
    bar.position.set(portX, 3.82, bz);
    portTemp.add(bar);

    const tip = new THREE.Mesh(spikeTipGeo, materials.rustedIron);
    tip.position.set(portX, 0.21, bz);
    tip.rotation.x = Math.PI;
    portTemp.add(tip);
  }
  const hBarGeo = new THREE.BoxGeometry(0.24, 0.24, 11.0);
  for (const cy of [1.1, 2.55, 4.05, 5.55, 7.05]) {
    const beam = new THREE.Mesh(hBarGeo, materials.rustedIron);
    beam.position.set(portX, cy, 0);
    portTemp.add(beam);
  }
  portMerger.addMeshParts(portTemp);
  portMerger.flushInto(eastPortcullis, 'EAST_PORTCULLIS_IRON', true, true);
  eastGateGroup.add(eastPortcullis);

  // 3. Animated Double Arched Oak EAST_GATE_TIMBER_DOORS (swing WIDE OPEN along passage in Sunset/Daytime!)
  const doorsGroup = new THREE.Group();
  doorsGroup.name = 'EAST_GATE_TIMBER_DOORS';
  eastGateGroup.add(doorsGroup);

  const buildEastDoorLeaf = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.name = side < 0 ? 'EAST_GATE_DOOR_NORTH' : 'EAST_GATE_DOOR_SOUTH';
    // Hinge sits flush at the inner gate jambs (z = ±5.45) so open doors fold neatly against the tunnel walls!
    pivot.position.set(innerFaceX + 1.15, 0, side * 5.45);

    const leafTemp = new THREE.Group();
    const leafW = 5.42;
    const leafH = 6.95;
    const dirZ = -side; // extends from hinge (0) toward center (z = 0) when closed

    const slab = new THREE.Mesh(
      new RoundedBoxGeometry(0.28, leafH, leafW, 1, 0.04),
      materials.barrelOak,
    );
    slab.position.set(0, leafH * 0.5, dirZ * leafW * 0.5);
    leafTemp.add(slab);

    // Heavy iron hinge bands & studs
    for (const hy of [1.15, 3.45, 5.65]) {
      const strap = new THREE.Mesh(
        new THREE.BoxGeometry(0.34, 0.24, leafW * 0.86),
        materials.rustedIron,
      );
      strap.position.set(0, hy, dirZ * leafW * 0.45);
      leafTemp.add(strap);
    }

    const ringPull = new THREE.Mesh(
      new THREE.TorusGeometry(0.22, 0.045, 6, 12),
      materials.rustedIron,
    );
    ringPull.position.set(-0.20, 2.25, dirZ * (leafW - 0.65));
    ringPull.rotation.y = Math.PI * 0.5;
    leafTemp.add(ringPull);

    const leafMerger = new MaterialBucketMerger();
    leafMerger.addMeshParts(leafTemp);
    leafMerger.flushInto(pivot, side < 0 ? 'EAST_DOOR_N_MESH' : 'EAST_DOOR_S_MESH', true, true);
    return pivot;
  };

  const doorNorth = buildEastDoorLeaf(-1);
  const doorSouth = buildEastDoorLeaf(1);
  doorsGroup.add(doorNorth, doorSouth);

  // 4. Recessed Stone EAST_GUARD_BOOTH tucked inside the North-East inner gate wall
  const booth = new THREE.Group();
  booth.name = 'EAST_GUARD_BOOTH';
  const bx = innerFaceX - 2.15;
  const bz = -10.4;
  const bw = 3.2;
  const bd = 3.2;
  const bh = 2.95;
  const wt = 0.26;
  const boothTemp = new THREE.Group();
  const addBBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    rotZ = 0,
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.z = rotZ;
    boothTemp.add(m);
  };

  addBBox(bw + 0.28, 0.14, bd + 0.28, bx, 0.04, bz, materials.fortressStoneDark);
  addBBox(wt, bh, bd, bx + bw * 0.5, bh * 0.5, bz, materials.fortressStone);
  addBBox(bw, bh, wt, bx, bh * 0.5, bz - bd * 0.5, materials.fortressStone);
  // Open archway side (+Z facing East passage) + watch window facing town (-X)
  addBBox(1.0, bh, wt, bx - 1.1, bh * 0.5, bz + bd * 0.5, materials.fortressStone);
  addBBox(1.0, bh, wt, bx + 1.1, bh * 0.5, bz + bd * 0.5, materials.fortressStone);
  addBBox(1.3, 0.65, wt + 0.06, bx, 2.62, bz + bd * 0.5, materials.weatheredTimber);
  addBBox(wt, 1.15, bd, bx - bw * 0.5, 0.575, bz, materials.fortressStone);
  addBBox(wt, 0.85, bd, bx - bw * 0.5, 2.525, bz, materials.fortressStone);
  for (const ws of [-1, 1]) {
    addBBox(wt, 1.0, 1.05, bx - bw * 0.5, 1.62, bz + ws * 1.08, materials.fortressStone);
  }
  addBBox(bw + 0.7, 0.22, bd + 0.7, bx - 0.08, bh + 0.26, bz, materials.weatheredTimber, 0.15);
  // Guard desk inside booth
  addBBox(1.1, 0.08, 0.68, bx + 0.65, 0.78, bz - 0.45, materials.weatheredTimber);

  const boothMerger = new MaterialBucketMerger();
  boothMerger.addMeshParts(boothTemp);
  boothMerger.flushInto(booth, 'EAST_GUARD_BOOTH_MESH', true, true);
  eastGateGroup.add(booth);

  registerSolidFootprint({
    id: 'east_guard_booth',
    name: booth.name,
    box: new THREE.Box3().setFromObject(booth),
    category: 'shack',
    embedDepth: 0.05,
    allowWallContact: true,
  });

  // 5. Warm 2800K Iron Wall Lanterns (inner town side & outer East sunset side + booth)
  addWallLanternToMerger(
    fortressMerger,
    materials,
    new THREE.Vector3(outerFaceX + 2.38, 4.1, -6.9),
    Math.PI * 0.5,
    true,
    eastGateGroup,
    lanternLights,
  );
  addWallLanternToMerger(
    fortressMerger,
    materials,
    new THREE.Vector3(outerFaceX + 2.38, 4.1, 6.9),
    Math.PI * 0.5,
    true,
    eastGateGroup,
    lanternLights,
  );
  addWallLanternToMerger(
    fortressMerger,
    materials,
    new THREE.Vector3(innerFaceX - 0.32, 4.1, -6.2),
    -Math.PI * 0.5,
    true,
    eastGateGroup,
    lanternLights,
  );
  addWallLanternToMerger(
    fortressMerger,
    materials,
    new THREE.Vector3(innerFaceX - 0.32, 4.1, 6.2),
    -Math.PI * 0.5,
    true,
    eastGateGroup,
    lanternLights,
  );

  // 2b. Loop-20 Overhead Rusted Counterweight Chain (`PROP_EAST_GATE_CHAIN`), Pulley Sheaves & Slam Dust Burst
  const chainGroup = new THREE.Group();
  chainGroup.name = 'PROP_EAST_GATE_CHAIN';
  eastGateGroup.add(chainGroup);

  const buildChainSegment = (
    name: string,
    x: number,
    yStart: number,
    yEnd: number,
    zStart: number,
    zEnd: number,
  ): THREE.Group => {
    const g = new THREE.Group();
    g.name = name;
    const segParts: THREE.BufferGeometry[] = [];
    const dx = 0;
    const dy = yEnd - yStart;
    const dz = zEnd - zStart;
    const totalLen = Math.hypot(dx, dy, dz);
    const linkStep = 0.24;
    const linkCount = Math.max(3, Math.floor(totalLen / linkStep));
    const linkGeo = new THREE.TorusGeometry(0.105, 0.032, 6, 10);
    const dir = new THREE.Vector3(dx, dy, dz).normalize();
    const qBase = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    const m4 = new THREE.Matrix4();
    for (let i = 0; i <= linkCount; i++) {
      const frac = i / linkCount;
      const lx = x;
      const ly = yStart + dy * frac;
      const lz = zStart + dz * frac;
      const qTwist = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        (i % 2) * (Math.PI * 0.5),
      );
      m4.compose(
        new THREE.Vector3(lx, ly, lz),
        qBase.clone().multiply(qTwist),
        new THREE.Vector3(0.85, 1.35, 0.85),
      );
      segParts.push(normalizeGeometry(linkGeo).applyMatrix4(m4));
    }
    linkGeo.dispose();
    const merged = mergeGeometries(segParts, false)!;
    for (const p of segParts) p.dispose();
    const mesh = new THREE.Mesh(merged, materials.rustedIron);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);
    return g;
  };

  // Overhead iron pulley sheaves mounted beneath the inner East arch lip (visible from approach & inside courtyard!)
  const pulleyX = innerFaceX + 0.55;
  const pulleyTemp = new THREE.Group();
  for (const pz of [0.0, -4.85]) {
    const wheel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.42, 0.24, 14),
      materials.castIronDark,
    );
    wheel.position.set(pulleyX, 7.65, pz);
    wheel.rotation.z = Math.PI * 0.5;
    pulleyTemp.add(wheel);

    const housing = new THREE.Mesh(
      new THREE.BoxGeometry(0.38, 0.92, 0.62),
      materials.rustedIron,
    );
    housing.position.set(pulleyX, 7.95, pz);
    pulleyTemp.add(housing);
  }
  // Horizontal iron spreader bar bridging from pulleyX to portX above the portcullis
  const spreaderBar = new THREE.Mesh(
    new THREE.BoxGeometry(Math.abs(portX - pulleyX) + 0.6, 0.22, 0.24),
    materials.rustedIron,
  );
  spreaderBar.position.set((pulleyX + portX) * 0.5, 7.65, 0);
  pulleyTemp.add(spreaderBar);
  fortressMerger.addMeshParts(pulleyTemp);

  // Upper horizontal + portcullis-lift chain half (snaps away on triggerEastGateSlam)
  const chainUpper = new THREE.Group();
  chainUpper.name = 'EAST_CHAIN_UPPER';
  chainUpper.add(buildChainSegment('CHAIN_LIFT_DROP', portX, 7.15 + EAST_GATE_HALF_OPEN_CLEAR_Y, 10.6, 0, 0));
  chainUpper.add(buildChainSegment('CHAIN_SPAN_TOP', pulleyX, 7.65, 7.65, 0, -4.85));
  chainGroup.add(chainUpper);

  // Lower vertical counterweight chain & heavy iron-bound stone counterweight beside North gate pier (z = -4.85)
  const chainLower = new THREE.Group();
  chainLower.name = 'EAST_CHAIN_LOWER';
  chainLower.add(buildChainSegment('CHAIN_COUNTERWEIGHT_DROP', pulleyX, 3.65, 7.65, -4.85, -4.85));

  const cwTemp = new THREE.Group();
  const cwStone = new THREE.Mesh(
    new RoundedBoxGeometry(0.76, 1.35, 0.76, 2, 0.05),
    materials.fortressStoneDark,
  );
  cwStone.position.set(pulleyX, 2.95, -4.85);
  cwTemp.add(cwStone);
  for (const by of [2.52, 3.38]) {
    const strap = new THREE.Mesh(
      new THREE.BoxGeometry(0.82, 0.12, 0.82),
      materials.rustedIron,
    );
    strap.position.set(pulleyX, by, -4.85);
    cwTemp.add(strap);
  }
  const cwRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.18, 0.045, 6, 10),
    materials.rustedIron,
  );
  cwRing.position.set(pulleyX, 3.72, -4.85);
  cwTemp.add(cwRing);
  const cwMerger = new MaterialBucketMerger();
  cwMerger.addMeshParts(cwTemp);
  cwMerger.flushInto(chainLower, 'EAST_GATE_COUNTERWEIGHT', true, true);
  chainGroup.add(chainLower);

  // Slam impact dust burst puffs — soft radial-feathered billowing dust sprites (excludeFromGlbExport = true!)
  const dustBurstGroup = new THREE.Group();
  dustBurstGroup.name = 'EAST_GATE_SLAM_DUST';
  dustBurstGroup.visible = false;
  dustBurstGroup.userData.excludeFromGlbExport = true;
  const dustCanvas = document.createElement('canvas');
  dustCanvas.width = 128;
  dustCanvas.height = 128;
  const dCtx = dustCanvas.getContext('2d')!;
  dCtx.clearRect(0, 0, 128, 128);
  const blobs: Array<[number, number, number, number]> = [
    [64, 66, 56, 0.55],
    [46, 56, 38, 0.42],
    [82, 58, 36, 0.40],
    [62, 46, 34, 0.36],
  ];
  for (const [bx, by, br, ba] of blobs) {
    const grad = dCtx.createRadialGradient(bx, by, br * 0.08, bx, by, br);
    grad.addColorStop(0, `rgba(182, 170, 152, ${ba})`);
    grad.addColorStop(0.55, `rgba(148, 138, 122, ${ba * 0.55})`);
    grad.addColorStop(1, 'rgba(130, 120, 108, 0)');
    dCtx.fillStyle = grad;
    dCtx.beginPath();
    dCtx.arc(bx, by, br, 0, Math.PI * 2);
    dCtx.fill();
  }
  const dustTex = new THREE.CanvasTexture(dustCanvas);
  dustTex.colorSpace = THREE.SRGBColorSpace;
  const dustMat = new THREE.SpriteMaterial({
    map: dustTex,
    color: new THREE.Color('#c8bea9'),
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
  });
  interface DustPuff {
    sprite: THREE.Sprite;
    vx: number;
    vy: number;
    vz: number;
    baseZ: number;
    baseScale: number;
  }
  const dustPuffs: DustPuff[] = [];
  for (let i = 0; i < 20; i++) {
    const frac = i / 19;
    const pz = -5.1 + frac * 10.2;
    const puff = new THREE.Sprite(dustMat);
    puff.position.set(portX, 0.35, pz);
    puff.userData.excludeFromGlbExport = true;
    dustBurstGroup.add(puff);
    const sideSign = i % 2 === 0 ? -1 : 1;
    dustPuffs.push({
      sprite: puff,
      vx: sideSign * (2.4 + (i % 4) * 0.72),
      vy: 1.35 + (i % 3) * 0.52,
      vz: ((i % 5) - 2) * 0.52,
      baseZ: pz,
      baseScale: 1.55 + (i % 3) * 0.48,
    });
  }
  eastGateGroup.add(dustBurstGroup);

  // 6. Permanent Grounded Gate Guard Marker beside East Gate archway facing incoming travelers (-X)
  eastGateGroup.add(
    buildGateGuardAnchor('ANCHOR_EAST_GATE_GUARD', materials, innerFaceX - 3.6, -5.8, -Math.PI * 0.5),
  );

  // East Gatehouse slam state machine: default half-open (~2.14m clear slide height above road crown)
  let gateSlamState: 'half_open' | 'falling' | 'slammed' = 'half_open';
  let portcullisY = EAST_GATE_HALF_OPEN_CLEAR_Y;
  let portcullisVelY = 0;
  let dustTimer = -1;
  let chainSnapTimer = 0;

  const setEastGateOpenFactor = (open01: number): void => {
    const f = Math.max(0, Math.min(1, open01));
    gateSlamState = f <= 0.01 ? 'slammed' : 'half_open';
    // At f = 1 (default Loop-20 open/half-open state), portcullis sits at EAST_GATE_HALF_OPEN_CLEAR_Y (~2.14m clear)
    portcullisY = f * EAST_GATE_HALF_OPEN_CLEAR_Y;
    portcullisVelY = 0;
    eastPortcullis.position.y = portcullisY;
    // Double oak doors stay swung wide open along tunnel walls for Kaze's clean East Escape slide
    doorNorth.rotation.y = -1.52;
    doorSouth.rotation.y = 1.52;
    chainUpper.visible = true;
    chainUpper.position.set(0, 0, 0);
    chainLower.position.set(0, 0, 0);
    chainLower.rotation.set(0, 0, 0);
    dustBurstGroup.visible = false;
    dustTimer = -1;
    eastGateGroup.userData.portcullisClearHeightM = Number((portcullisY - 0.08).toFixed(3));
    eastGateGroup.userData.isSlammed = gateSlamState === 'slammed';
  };

  const triggerEastGateSlam = (): void => {
    if (gateSlamState === 'slammed') {
      // Allow re-triggering slam replay cleanly from half-open!
      setEastGateOpenFactor(1.0);
    }
    gateSlamState = 'falling';
    portcullisVelY = -1.2;
    chainSnapTimer = 0;
    dustTimer = -1;
    eastGateGroup.userData.isSlammed = false;
  };

  const resetEastGate = (): void => {
    setEastGateOpenFactor(1.0);
  };

  /**
   * Deterministic East Gate slam progress (0 = half-open 2.1m clear, 1 = fully slammed 0.0m).
   * Evaluates portcullis height, snapped chain recoil, counterweight drop & dust purely from progress01.
   */
  const setEastGateSlamProgress = (progress01: number): void => {
    const t = Math.max(0, Math.min(1, progress01));
    gateSlamState = t >= 0.99 ? 'slammed' : 'half_open';
    portcullisVelY = 0;
    // Gravity-weighted drop curve from 2.18m -> 0.0m
    const dropEase = Math.min(1, t * t);
    portcullisY = EAST_GATE_HALF_OPEN_CLEAR_Y * (1 - dropEase);
    eastPortcullis.position.y = portcullisY;
    doorNorth.rotation.y = -1.52;
    doorSouth.rotation.y = 1.52;

    chainUpper.visible = true;
    chainUpper.position.set(0, Math.min(2.6, t * 2.6), 0);
    chainLower.position.set(0, -2.15 * dropEase, 0);
    chainLower.rotation.set(0, 0, 0.14 * t);

    if (t > 0.72 && t < 1.0) {
      const dustT = (t - 0.72) / 0.28;
      dustBurstGroup.visible = true;
      const easeOut = 1 - Math.pow(1 - dustT, 3);
      dustMat.opacity = Math.sin(Math.min(1, dustT * 3.5) * Math.PI * 0.5) * (1 - dustT) * 0.72;
      for (const p of dustPuffs) {
        p.sprite.position.set(
          portX + p.vx * easeOut,
          0.35 + p.vy * easeOut * (1 - dustT * 0.30),
          p.baseZ + p.vz * easeOut,
        );
        const sc = p.baseScale * (0.55 + easeOut * 1.95);
        p.sprite.scale.set(sc * 1.35, sc * 0.92, 1.0);
      }
    } else {
      dustBurstGroup.visible = false;
    }
    dustTimer = -1;
    eastGateGroup.userData.portcullisClearHeightM = Number(Math.max(0, portcullisY - 0.08).toFixed(3));
    eastGateGroup.userData.isSlammed = t >= 0.99;
    eastGateGroup.userData.slamProgress = Number(t.toFixed(3));
  };

  const updateEastGate = (dt: number): void => {
    const step = Math.min(dt, 0.05);
    if (gateSlamState === 'falling') {
      chainSnapTimer += step;
      // Snapped upper chain recoils upward into the stone arch vault; counterweight drops to floor
      chainUpper.position.y = Math.min(2.6, chainSnapTimer * 7.5);
      chainLower.position.y = Math.max(-2.15, -0.5 * 18.0 * chainSnapTimer * chainSnapTimer);
      chainLower.rotation.z = Math.min(0.14, chainSnapTimer * 0.4);

      portcullisVelY -= 32.0 * step; // Heavy iron gravity drop (~0.36s slam!)
      portcullisY += portcullisVelY * step;
      if (portcullisY <= 0.0) {
        portcullisY = 0.0;
        portcullisVelY = 0;
        gateSlamState = 'slammed';
        dustTimer = 0.0;
        dustBurstGroup.visible = true;
        eastGateGroup.userData.isSlammed = true;
      }
      eastPortcullis.position.y = portcullisY;
      eastGateGroup.userData.portcullisClearHeightM = Number(Math.max(0, portcullisY - 0.08).toFixed(3));
    }

    if (dustTimer >= 0) {
      dustTimer += step;
      const dur = 1.75;
      const t = Math.min(1, dustTimer / dur);
      const easeOut = 1 - Math.pow(1 - t, 3);
      dustMat.opacity = Math.sin(Math.min(1, t * 4.5) * Math.PI * 0.5) * (1 - t) * 0.72;
      for (const p of dustPuffs) {
        p.sprite.position.set(
          portX + p.vx * easeOut,
          0.35 + p.vy * easeOut * (1 - t * 0.30),
          p.baseZ + p.vz * easeOut,
        );
        const sc = p.baseScale * (0.55 + easeOut * 1.95);
        p.sprite.scale.set(sc * 1.35, sc * 0.92, 1.0);
      }
      if (t >= 1) {
        dustBurstGroup.visible = false;
        dustTimer = -1;
      }
    }
  };

  // Default Loop-20 state: half-open (~2.14m clear slide height) suspended by PROP_EAST_GATE_CHAIN!
  setEastGateOpenFactor(1.0);

  return {
    eastGateGroup,
    setEastGateOpenFactor,
    setEastGateSlamProgress,
    triggerEastGateSlam,
    resetEastGate,
    isEastGateSlammed: () => gateSlamState === 'slammed',
    getEastGateClearHeightM: () => Math.max(0, portcullisY - 0.08),
    updateEastGate,
  };
}

export function buildOctagonalFortress(
  materials: WorldMaterialBank,
): FortressBuildResult {
  const fortressGroup = new THREE.Group();
  fortressGroup.name = 'FORTRESS_WALL';
  const lanternLights: THREE.PointLight[] = [];
  const fortressMerger = new MaterialBucketMerger();

  const sideFullLen = 2 * TOWN_APOTHEM * Math.tan(Math.PI / 8); // 132.548m
  const wallCenterApothem = TOWN_APOTHEM - WALL_THICKNESS * 0.5; // 155.75m
  const cornerRadius = TOWN_APOTHEM / Math.cos(Math.PI / 8); // 173.183m
  const embedDepth = 1.5;

  const buttressMatrices: THREE.Matrix4[] = [];
  const merlonMatrices: THREE.Matrix4[] = [];
  const spikeMatrices: THREE.Matrix4[] = [];
  const wallDefenseSpikeMatrices: THREE.Matrix4[] = [];
  const spikeAuditSamples: SpikeAuditSample[] = [];

  const dummy = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  const spikeDir = new THREE.Vector3();
  const qAlign = new THREE.Quaternion();

  const wallNames = [
    'WALL_EAST',
    'WALL_SE',
    'WALL_SOUTH',
    'WALL_SW',
    'WALL_WEST',
    'WALL_NW',
    'WALL_NORTH',
    'WALL_NE',
  ];

  // 1. Build all 8 octagonal wall segments (merged by material into fortressMerger!)
  for (let k = 0; k < 8; k++) {
    const normalAngle = (k * Math.PI) / 4;
    const outX = Math.cos(normalAngle);
    const outZ = Math.sin(normalAngle);
    const tanX = -outZ;
    const tanZ = outX;

    const spans: Array<[number, number]> = [];
    if (k === 4) {
      spans.push([-sideFullLen * 0.5, -16.0]);
      spans.push([12.8, sideFullLen * 0.5]);
    } else if (k === 0) {
      spans.push([-sideFullLen * 0.5, -12.8]);
      spans.push([12.8, sideFullLen * 0.5]);
    } else {
      spans.push([-sideFullLen * 0.5, sideFullLen * 0.5]);
    }

    for (let sIdx = 0; sIdx < spans.length; sIdx++) {
      const [sStart, sEnd] = spans[sIdx];
      const segLen = sEnd - sStart;
      const sMid = (sStart + sEnd) * 0.5;
      const cx = outX * wallCenterApothem + tanX * sMid;
      const cz = outZ * wallCenterApothem + tanZ * sMid;

      const segGroup = new THREE.Group();
      segGroup.name = `${wallNames[k]}_SEG_${sIdx + 1}`;
      segGroup.position.set(cx, 0, cz);
      segGroup.rotation.y = Math.atan2(outX, outZ);

      const bodyH = WALL_HEIGHT - 1.5 + embedDepth;
      const bodyMesh = new THREE.Mesh(
        new THREE.BoxGeometry(segLen, bodyH, WALL_THICKNESS),
        materials.fortressStone,
      );
      bodyMesh.position.y = bodyH * 0.5 - embedDepth;
      segGroup.add(bodyMesh);

      const plinthMesh = new THREE.Mesh(
        new THREE.BoxGeometry(segLen, 5.2 + embedDepth, WALL_THICKNESS + 0.65),
        materials.fortressStoneDark,
      );
      plinthMesh.position.y = (5.2 + embedDepth) * 0.5 - embedDepth;
      segGroup.add(plinthMesh);

      const cornice = new THREE.Mesh(
        new THREE.BoxGeometry(segLen, 1.15, WALL_THICKNESS + 0.72),
        materials.fortressStoneDark,
      );
      cornice.position.y = 28.1;
      segGroup.add(cornice);

      const outerParapet = new THREE.Mesh(
        new THREE.BoxGeometry(segLen, 1.35, 1.15),
        materials.fortressStone,
      );
      outerParapet.position.set(0, 29.18, WALL_THICKNESS * 0.5 - 0.58);
      segGroup.add(outerParapet);

      const innerLedge = new THREE.Mesh(
        new THREE.BoxGeometry(segLen, 1.15, 0.95),
        materials.fortressStoneDark,
      );
      innerLedge.position.set(0, 29.08, -WALL_THICKNESS * 0.5 + 0.48);
      segGroup.add(innerLedge);

      segGroup.updateMatrixWorld(true);
      registerSolidFootprint({
        id: segGroup.name,
        name: segGroup.name,
        box: new THREE.Box3().setFromObject(segGroup),
        category: 'wall',
        embedDepth,
        allowWallContact: true,
      });

      fortressMerger.addMeshParts(segGroup);

      // Outer structural buttresses
      const buttressSpacing = 13.5;
      for (let s = sStart + 6.5; s < sEnd - 6.5; s += buttressSpacing) {
        const bx = outX * (TOWN_APOTHEM + 0.65) + tanX * s;
        const bz = outZ * (TOWN_APOTHEM + 0.65) + tanZ * s;
        dummy.position.set(bx, 12.2, bz);
        dummy.rotation.set(0, Math.atan2(outX, outZ), 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        buttressMatrices.push(dummy.matrix.clone());
      }

      // Outer crenellated merlons
      const merlonSpacing = 3.2;
      for (let s = sStart + 1.6; s < sEnd - 1.6; s += merlonSpacing) {
        const mx = outX * (TOWN_APOTHEM - 0.58) + tanX * s;
        const mz = outZ * (TOWN_APOTHEM - 0.58) + tanZ * s;
        dummy.position.set(mx, 30.42, mz);
        dummy.rotation.set(0, Math.atan2(outX, outZ), 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        merlonMatrices.push(dummy.matrix.clone());
      }
    }

    // Inner fortress wall-face anti-climb spike tiers (strictly INWARD facing the town; ZERO spikes on the outside!)
    const innerUpperDir = new THREE.Vector3(
      -outX * Math.cos(0.60),
      -Math.sin(0.60), // ~34° inward & downward anti-climb tier facing town
      -outZ * Math.cos(0.60),
    ).normalize();
    const qInnerUpper = new THREE.Quaternion().setFromUnitVectors(up, innerUpperDir);

    const innerMidDir = new THREE.Vector3(
      -outX * Math.cos(0.54),
      -Math.sin(0.54), // ~31° inward & downward anti-climb tier facing town
      -outZ * Math.cos(0.54),
    ).normalize();
    const qInnerMid = new THREE.Quaternion().setFromUnitVectors(up, innerMidDir);

    const innerLowerDir = new THREE.Vector3(
      -outX * Math.cos(0.48),
      -Math.sin(0.48), // ~28° inward & downward tier clearing town roofs
      -outZ * Math.cos(0.48),
    ).normalize();
    const qInnerLower = new THREE.Quaternion().setFromUnitVectors(up, innerLowerDir);

    for (let sIdx = 0; sIdx < spans.length; sIdx++) {
      const [sStart, sEnd] = spans[sIdx];
      const safeStart = Math.max(sStart + 1.8, -sideFullLen * 0.455);
      const safeEnd = Math.min(sEnd - 1.8, sideFullLen * 0.455);

      // Three Dense Inner Wall-Face Anti-Climb Tiers (y = 13.4m, 18.6m, 23.8m facing strictly inward toward town)
      const innerWallBelts: Array<{
        y: number;
        step: number;
        offset: number;
        quat: THREE.Quaternion;
        sx: number;
        sy: number;
      }> = [
        { y: 23.8, step: 1.36, offset: 0.4, quat: qInnerUpper, sx: 0.94, sy: 0.88 },
        { y: 18.6, step: 1.42, offset: 1.05, quat: qInnerMid, sx: 0.92, sy: 0.84 },
        { y: 13.4, step: 1.48, offset: 0.55, quat: qInnerLower, sx: 0.88, sy: 0.78 },
      ];
      for (const belt of innerWallBelts) {
        for (let s = safeStart + belt.offset; s <= safeEnd - 0.4; s += belt.step) {
          if (k === 4 && s >= 11.5 && s <= 62.0) continue; // Clear West Wall inner rampart staircase
          if (k === 2 && s >= 9.0 && s <= 60.0) continue; // Clear South Wall inner rampart staircase
          const bx = outX * (WALL_INNER_APOTHEM + 0.08) + tanX * s;
          const bz = outZ * (WALL_INNER_APOTHEM + 0.08) + tanZ * s;
          dummy.position.set(bx, belt.y, bz);
          dummy.quaternion.copy(belt.quat);
          dummy.scale.set(belt.sx, belt.sy, belt.sx);
          dummy.updateMatrix();
          wallDefenseSpikeMatrices.push(dummy.matrix.clone());
        }
      }
    }

    // LOOP-20: Heavy blackened wrought-iron overhang brackets (#1A1D21, roughness 0.48, metalness 0.65)
    // along the inner lip of all 30m fortress walls: 2.2m–2.6m spikes angled 45° inward with -15° downward pitch.
    // Local +Z of buildPrisonOverhangSpikeGeometry points strictly INWARD toward town (0, 0, 0)!
    const inwardX = -outX;
    const inwardZ = -outZ;
    const inwardYaw = Math.atan2(inwardX, inwardZ);
    const pitchRad = THREE.MathUtils.degToRad(HERO_OVERHANG_PITCH_DEG); // -15° downward prison-hook pitch
    spikeDir
      .set(inwardX * Math.cos(pitchRad), Math.sin(pitchRad), inwardZ * Math.cos(pitchRad))
      .normalize();
    qAlign.setFromAxisAngle(up, inwardYaw);

    const spikeSpacing = 1.24;
    const innerEdgeApothem = WALL_INNER_APOTHEM + 0.14;
    let recordedSample = false;

    for (let s = -sideFullLen * 0.48; s <= sideFullLen * 0.48; s += spikeSpacing) {
      // Reserve ONE exact slot on the inner East wall lip (k = 0, s ≈ +18.0m) for PROP_HERO_BENDING_SPIKE!
      if (k === 0 && Math.abs(s - 18.0) < spikeSpacing * 0.55) {
        continue;
      }
      const baseX = outX * innerEdgeApothem + tanX * s;
      const baseZ = outZ * innerEdgeApothem + tanZ * s;
      // Deterministic 2.22m–2.58m length variation (0.91..1.05 * 2.45m)
      const lenScale = 0.91 + (((Math.sin(s * 3.17 + k * 7.13) * 0.5 + 0.5) * 0.14));
      dummy.position.set(baseX, SPIKE_LEDGE_Y, baseZ);
      dummy.quaternion.copy(qAlign);
      dummy.scale.set(1.0, 1.0, lenScale);
      dummy.updateMatrix();
      spikeMatrices.push(dummy.matrix.clone());

      if (!recordedSample && Math.abs(s) < 1.5) {
        recordedSample = true;
        spikeAuditSamples.push({
          wallName: wallNames[k],
          position: [baseX, SPIKE_LEDGE_Y, baseZ],
          tipVector: [spikeDir.x, spikeDir.y, spikeDir.z],
          inwardTargetDir: [inwardX, 0, inwardZ],
          overhangArmDeg: HERO_OVERHANG_INWARD_DEG,
          pitchDeg: HERO_OVERHANG_PITCH_DEG,
          spikeLengthM: Number((HERO_OVERHANG_SPIKE_LEN * lenScale).toFixed(3)),
        });
      }
    }
  }

  // Instanced Outer Buttresses (1 draw call)
  const buttressGeo = new RoundedBoxGeometry(2.1, 26.8, 1.8, 1, 0.08);
  const instButtresses = new THREE.InstancedMesh(
    buttressGeo,
    materials.fortressStoneDark,
    buttressMatrices.length,
  );
  instButtresses.name = 'FORTRESS_OUTER_BUTTRESSES';
  instButtresses.castShadow = true;
  instButtresses.receiveShadow = true;
  for (let i = 0; i < buttressMatrices.length; i++) {
    instButtresses.setMatrixAt(i, buttressMatrices[i]);
  }
  instButtresses.instanceMatrix.needsUpdate = true;
  instButtresses.computeBoundingSphere();
  fortressGroup.add(instButtresses);

  // Instanced Outer Merlons (1 draw call)
  const merlonGeo = new RoundedBoxGeometry(1.75, 1.28, 1.15, 1, 0.05);
  const instMerlons = new THREE.InstancedMesh(
    merlonGeo,
    materials.fortressStone,
    merlonMatrices.length,
  );
  instMerlons.name = 'FORTRESS_OUTER_MERLONS';
  instMerlons.castShadow = true;
  instMerlons.receiveShadow = true;
  for (let i = 0; i < merlonMatrices.length; i++) {
    instMerlons.setMatrixAt(i, merlonMatrices[i]);
  }
  instMerlons.instanceMatrix.needsUpdate = true;
  instMerlons.computeBoundingSphere();
  fortressGroup.add(instMerlons);

  // Instanced Blackened Wrought-Iron Overhang Brackets & 2.2m–2.6m -15° Downward Prison-Hook Spikes (1 draw call!)
  const overhangSpikeGeo = buildPrisonOverhangSpikeGeometry(HERO_OVERHANG_SPIKE_LEN);
  const instSpikes = new THREE.InstancedMesh(
    overhangSpikeGeo,
    materials.wroughtIronOverhang,
    spikeMatrices.length,
  );
  instSpikes.name = 'FORTRESS_INWARD_IRON_SPIKES_45DEG';
  instSpikes.castShadow = true;
  instSpikes.receiveShadow = true;
  instSpikes.userData.spikeAuditSamples = spikeAuditSamples;
  instSpikes.userData.spikeLengthM = HERO_OVERHANG_SPIKE_LEN;
  instSpikes.userData.pitchDeg = HERO_OVERHANG_PITCH_DEG;
  for (let i = 0; i < spikeMatrices.length; i++) {
    instSpikes.setMatrixAt(i, spikeMatrices[i]);
  }
  instSpikes.instanceMatrix.needsUpdate = true;
  instSpikes.computeBoundingSphere();
  fortressGroup.add(instSpikes);

  // Loop-20 Pale Stone Climb-Scrape Decals beneath the inner West Gate spikes (1 merged draw call!)
  const climbScrapeTex = buildClimbScrapeDecalTexture();
  const climbScrapeMat = new THREE.MeshStandardMaterial({
    map: climbScrapeTex,
    transparent: true,
    opacity: 0.88,
    roughness: 0.94,
    metalness: 0.0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const scrapeParts: THREE.BufferGeometry[] = [];
  const scrapeMat4 = new THREE.Matrix4();
  const qFaceEast = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI * 0.5, 0));
  for (const sz of [-12.5, 0.0, 12.5]) {
    const plane = new THREE.PlaneGeometry(11.0, 6.2);
    scrapeMat4.compose(
      new THREE.Vector3(-WALL_INNER_APOTHEM + 0.055, 25.8, sz),
      qFaceEast,
      new THREE.Vector3(1, 1, 1),
    );
    scrapeParts.push(normalizeGeometry(plane).applyMatrix4(scrapeMat4));
    plane.dispose();
  }
  const mergedScrapes = mergeGeometries(scrapeParts, false)!;
  for (const p of scrapeParts) p.dispose();
  const westClimbScrapes = new THREE.Mesh(mergedScrapes, climbScrapeMat);
  westClimbScrapes.name = 'WEST_GATE_CLIMB_SCRAPES';
  westClimbScrapes.castShadow = false;
  westClimbScrapes.receiveShadow = true;
  fortressGroup.add(westClimbScrapes);

  // Loop-20 ONE Separate Animated/Morphable Spike (`PROP_HERO_BENDING_SPIKE`) on the inner East wall lip
  const heroBendingSpike = buildHeroBendingSpike(
    materials,
    new THREE.Vector3(WALL_INNER_APOTHEM + 0.14, SPIKE_LEDGE_Y, 18.0),
    -Math.PI * 0.5, // local +Z points strictly -X (inward toward town)
  );
  fortressGroup.add(heroBendingSpike.group);

  // Lower wall-face anti-climb spike geometry (reuses tapered spike pointing along +Y for legacy lower belts)
  const spikeGeo = new THREE.ConeGeometry(0.12, SPIKE_LENGTH * 0.65, 4);
  spikeGeo.translate(0, SPIKE_LENGTH * 0.325, 0);

  // 2. Build 8 Square 36.0m Corner Watchtowers (all 152 sub-meshes merged into fortressMerger!)
  const towerNames = [
    'WATCHTOWER_ESE',
    'WATCHTOWER_SSE',
    'WATCHTOWER_SSW',
    'WATCHTOWER_WSW',
    'WATCHTOWER_WNW',
    'WATCHTOWER_NNW',
    'WATCHTOWER_NNE',
    'WATCHTOWER_ENE',
  ];

  const towerWidth = 14.5;
  const towerEmbed = 2.0;

  for (let k = 0; k < 8; k++) {
    const cornerAng = ((k + 0.5) * Math.PI) / 4;
    const tx = Math.cos(cornerAng) * (cornerRadius - 3.6);
    const tz = Math.sin(cornerAng) * (cornerRadius - 3.6);

    const tower = new THREE.Group();
    tower.name = towerNames[k];
    tower.position.set(tx, 0, tz);
    tower.rotation.y = -cornerAng + Math.PI / 4;

    const tPlinth = new THREE.Mesh(
      new RoundedBoxGeometry(towerWidth + 1.3, 6.2 + towerEmbed, towerWidth + 1.3, 1, 0.14),
      materials.fortressStoneDark,
    );
    tPlinth.position.y = (6.2 + towerEmbed) * 0.5 - towerEmbed;
    tower.add(tPlinth);

    const shaftH = TOWER_HEIGHT - 1.2;
    const tShaft = new THREE.Mesh(
      new RoundedBoxGeometry(towerWidth, shaftH, towerWidth, 1, 0.16),
      materials.fortressStone,
    );
    tShaft.position.y = shaftH * 0.5;
    tower.add(tShaft);

    const tCrown = new THREE.Mesh(
      new RoundedBoxGeometry(towerWidth + 1.6, 1.8, towerWidth + 1.6, 1, 0.1),
      materials.fortressStoneDark,
    );
    tCrown.position.y = TOWER_HEIGHT - 1.1;
    tower.add(tCrown);

    const halfT = (towerWidth + 0.5) * 0.5;
    const merlonOffsets = [-5.2, -1.75, 1.75, 5.2];
    for (const mo of merlonOffsets) {
      for (const s of [-1, 1]) {
        const m1 = new THREE.Mesh(
          new THREE.BoxGeometry(2.0, 1.65, 1.15),
          materials.fortressStone,
        );
        m1.position.set(mo, TOWER_HEIGHT + 0.5, s * halfT);
        tower.add(m1);

        const m2 = new THREE.Mesh(
          new THREE.BoxGeometry(1.15, 1.65, 2.0),
          materials.fortressStone,
        );
        m2.position.set(s * halfT, TOWER_HEIGHT + 0.5, mo);
        tower.add(m2);
      }
    }

    tower.updateMatrixWorld(true);
    registerSolidFootprint({
      id: tower.name,
      name: tower.name,
      box: new THREE.Box3().setFromObject(tower),
      category: 'tower',
      embedDepth: towerEmbed,
      allowWallContact: true,
    });

    fortressMerger.addMeshParts(tower);

  }

  // Inner town-facing below-parapet spikes ONLY on the 4 West & East Gatehouse Barbican Towers (100% hidden from outside!)
  const gatePierShaftHalfX = (WALL_THICKNESS + 3.8 - 0.16) * 0.5;
  for (const gateSide of [-1, 1]) {
    const cx = gateSide * (TOWN_APOTHEM - WALL_THICKNESS * 0.5 + 0.5);
    const outDirX = gateSide;

    const gDirInDown = new THREE.Vector3(
      -outDirX * Math.cos(0.54),
      -Math.sin(0.54),
      0,
    ).normalize();
    const qGateInDown = new THREE.Quaternion().setFromUnitVectors(up, gDirInDown);

    for (const pierSide of [-1, 1]) {
      const cz = pierSide * 9.8;
      // Three anti-climb shaft rows strictly on the inner town-facing X face below the 30m wall line
      for (const gy of [26.2, 19.6, 13.0]) {
        for (const oz of [-2.2, 0.0, 2.2]) {
          dummy.position.set(cx - outDirX * gatePierShaftHalfX, gy, cz + oz);
          dummy.quaternion.copy(qGateInDown);
          dummy.scale.set(0.86, 0.78, 0.86);
          dummy.updateMatrix();
          wallDefenseSpikeMatrices.push(dummy.matrix.clone());
        }
      }
    }
  }

  // Single GPU InstancedMesh for ALL Inner Fortress Wall & Tower Anti-Climb Defense Spikes (+1 draw call!)
  const instWallDefenseSpikes = new THREE.InstancedMesh(
    spikeGeo,
    materials.wroughtIronOverhang,
    wallDefenseSpikeMatrices.length,
  );
  instWallDefenseSpikes.name = 'FORTRESS_WALL_DEFENSE_SPIKES';
  instWallDefenseSpikes.castShadow = true;
  instWallDefenseSpikes.receiveShadow = true;
  for (let i = 0; i < wallDefenseSpikeMatrices.length; i++) {
    instWallDefenseSpikes.setMatrixAt(i, wallDefenseSpikeMatrices[i]);
  }
  instWallDefenseSpikes.instanceMatrix.needsUpdate = true;
  instWallDefenseSpikes.computeBoundingSphere();
  fortressGroup.add(instWallDefenseSpikes);

  // 3. West Gatehouse (+ Grounded West Gate Guard Anchor) + Full Matching East Gatehouse + Inner Rampart Access
  const westGate = buildWestGatehouse(materials, lanternLights, fortressMerger);
  westGate.add(
    buildGateGuardAnchor(
      'ANCHOR_WEST_GATE_GUARD',
      materials,
      -WALL_INNER_APOTHEM + 3.6,
      5.8,
      Math.PI * 0.5,
    ),
  );
  fortressGroup.add(westGate);

  const eastGate = buildEastExitGate(
    materials,
    lanternLights,
    fortressMerger,
  );
  fortressGroup.add(eastGate.eastGateGroup);

  fortressGroup.add(
    buildRampartAccessAndWatchtowerClimbers(materials, cornerRadius, fortressMerger),
  );

  // Flush all merged fortress stone/timber/iron/lantern geometry into ~6 total draw calls!
  fortressMerger.flushInto(fortressGroup, 'FORTRESS_MERGED_SHELL', true, true);

  // Smooth 1.0s outward bend animation controller for PROP_HERO_BENDING_SPIKE
  let heroBendCurrent = 0;
  let heroBendTarget = 0;
  let heroBendAnimating = false;

  const setHeroSpikeBend = (bend01: number): void => {
    const clamped = Math.max(0, Math.min(1, bend01));
    heroBendCurrent = clamped;
    heroBendTarget = clamped;
    heroBendAnimating = false;
    heroBendingSpike.setBend(clamped);
  };

  const triggerHeroSpikeBend = (): void => {
    if (heroBendCurrent >= 0.99) {
      heroBendCurrent = 0;
      heroBendingSpike.setBend(0);
    }
    heroBendTarget = 1.0;
    heroBendAnimating = true;
  };

  const resetHeroSpikeBend = (): void => {
    setHeroSpikeBend(0);
  };

  const update = (dt: number): void => {
    const step = Math.min(dt, 0.05);
    if (heroBendAnimating) {
      heroBendCurrent = Math.min(heroBendTarget, heroBendCurrent + step); // Exact 1.0s bend!
      heroBendingSpike.setBend(heroBendCurrent);
      if (heroBendCurrent >= heroBendTarget) {
        heroBendAnimating = false;
      }
    }
    eastGate.updateEastGate(step);
  };

  return {
    fortressGroup,
    lanternLights,
    setEastGateOpenFactor: eastGate.setEastGateOpenFactor,
    setEastGateSlamProgress: eastGate.setEastGateSlamProgress,
    triggerEastGateSlam: eastGate.triggerEastGateSlam,
    resetEastGate: eastGate.resetEastGate,
    isEastGateSlammed: eastGate.isEastGateSlammed,
    getEastGateClearHeightM: eastGate.getEastGateClearHeightM,
    triggerHeroSpikeBend,
    setHeroSpikeBend,
    resetHeroSpikeBend,
    getHeroSpikeBend: () => heroBendCurrent,
    update,
  };
}

/**
 * Pass 4.5 Consolidated Rampart Access & Watchtower Climbers (~6 draw calls total, down from ~260!):
 * - Merges all stone stair ramps/landings/parapets, timber catwalks/rails, and locked iron security gates
 *   into fortressMerger while keeping named anchor groups (`RAMPART_SECURITY_GATE_WEST`, `RAMPART_SECURITY_GATE_SOUTH`)
 *   and single InstancedMeshes for stair steps and ladder rungs.
 */
function buildRampartAccessAndWatchtowerClimbers(
  materials: WorldMaterialBank,
  cornerRadius: number,
  fortressMerger: MaterialBucketMerger,
): THREE.Group {
  const accessGroup = new THREE.Group();
  accessGroup.name = 'INNER_RAMPART_ACCESS_AND_CLIMBERS';

  const stepMatrices: THREE.Matrix4[] = [];
  const ladderRungMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  const buildLockedGateGeometry = (
    parentGroup: THREE.Group,
    localX: number,
    localY: number,
    localZ: number,
    localRotY: number,
    width = 2.0,
    height = 2.65,
  ) => {
    const g = new THREE.Group();
    g.position.set(localX, localY, localZ);
    g.rotation.y = localRotY;

    for (const sx of [-width * 0.5 - 0.16, width * 0.5 + 0.16]) {
      const post = new THREE.Mesh(
        new RoundedBoxGeometry(0.32, height + 0.2, 0.42, 1, 0.03),
        materials.fortressStoneDark,
      );
      post.position.set(sx, (height + 0.2) * 0.5, 0);
      g.add(post);
    }
    const lintel = new THREE.Mesh(
      new RoundedBoxGeometry(width + 0.72, 0.36, 0.46, 1, 0.03),
      materials.fortressStoneDark,
    );
    lintel.position.set(0, height + 0.18, 0);
    g.add(lintel);

    const barCount = 7;
    const vBarGeo = new THREE.BoxGeometry(0.06, height - 0.08, 0.06);
    for (let i = 0; i < barCount; i++) {
      const bx = -width * 0.44 + (i / (barCount - 1)) * (width * 0.88);
      const bar = new THREE.Mesh(vBarGeo, materials.rustedIron);
      bar.position.set(bx, height * 0.5, 0);
      g.add(bar);
    }
    for (const cy of [0.35, height * 0.5, height - 0.28]) {
      const cross = new THREE.Mesh(
        new THREE.BoxGeometry(width - 0.04, 0.09, 0.09),
        materials.rustedIron,
      );
      cross.position.set(0, cy, 0);
      g.add(cross);
    }
    const lockBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.28, 0.16),
      materials.castIronDark,
    );
    lockBox.position.set(width * 0.34, height * 0.48, 0.04);
    g.add(lockBox);

    parentGroup.add(g);
  };

  const buildInnerStoneStaircase = (
    name: string,
    gateName: string,
    worldPos: THREE.Vector3,
    rotY: number,
  ) => {
    // Keep named security gate anchor for audit & Blender semantic tree
    const gateAnchor = new THREE.Group();
    gateAnchor.name = gateName;
    gateAnchor.position.copy(worldPos);
    gateAnchor.rotation.y = rotY;
    accessGroup.add(gateAnchor);

    const sg = new THREE.Group();
    sg.name = name;
    sg.position.copy(worldPos);
    sg.rotation.y = rotY;

    const stairW = 2.4;
    const totalRise = 28.5;
    const flightCount = 3;
    const flightRise = totalRise / flightCount;
    const flightRun = 13.0;
    const landingRun = 2.8;

    let curX = 0;
    let curY = 0;

    buildLockedGateGeometry(sg, curX - 0.35, 0.0, stairW * 0.5, Math.PI * 0.5, 2.05, 2.7);

    const parentMat = new THREE.Matrix4().compose(
      worldPos,
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0)),
      new THREE.Vector3(1, 1, 1),
    );

    for (let f = 0; f < flightCount; f++) {
      const rampBase = new THREE.Mesh(
        new THREE.BoxGeometry(flightRun, curY + flightRise * 0.5 + 0.4, stairW),
        materials.fortressStone,
      );
      rampBase.position.set(
        curX + flightRun * 0.5,
        (curY + flightRise * 0.5 - 0.4) * 0.5,
        stairW * 0.5,
      );
      sg.add(rampBase);

      const stepCount = 26;
      const stepRise = flightRise / stepCount;
      const stepTread = flightRun / stepCount;
      for (let i = 0; i < stepCount; i++) {
        dummy.position.set(
          curX + (i + 0.5) * stepTread,
          curY + (i + 0.5) * stepRise,
          stairW * 0.5,
        );
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        stepMatrices.push(new THREE.Matrix4().multiplyMatrices(parentMat, dummy.matrix));
      }

      const slopeLen = Math.hypot(flightRun, flightRise);
      const slopeAng = Math.atan2(flightRise, flightRun);
      const railWall = new THREE.Mesh(
        new THREE.BoxGeometry(slopeLen, 1.05, 0.28),
        materials.fortressStoneDark,
      );
      railWall.position.set(
        curX + flightRun * 0.5,
        curY + flightRise * 0.5 + 0.65,
        stairW - 0.12,
      );
      railWall.rotation.z = slopeAng;
      sg.add(railWall);

      curX += flightRun;
      curY += flightRise;

      const landH = curY + 0.4;
      const landing = new THREE.Mesh(
        new THREE.BoxGeometry(landingRun, landH, stairW + 0.1),
        materials.fortressStone,
      );
      landing.position.set(curX + landingRun * 0.5, (curY - 0.4) * 0.5, stairW * 0.5);
      sg.add(landing);

      const landRail = new THREE.Mesh(
        new THREE.BoxGeometry(landingRun + 0.2, 1.05, 0.28),
        materials.fortressStoneDark,
      );
      landRail.position.set(curX + landingRun * 0.5, curY + 0.52, stairW - 0.12);
      sg.add(landRail);

      if (f === 0) {
        buildLockedGateGeometry(
          sg,
          curX + landingRun * 0.5,
          curY,
          stairW * 0.5,
          Math.PI * 0.5,
          2.0,
          2.55,
        );
      }

      curX += landingRun;
    }

    fortressMerger.addMeshParts(sg);
  };

  // Keep both 47.4m rampart staircases strictly within the [-62.75m, +62.75m] inner octagon face
  // so zero stepped masonry ever pierces the diagonal corner walls into the exterior!
  buildInnerStoneStaircase(
    'RAMPART_STAIRS_WEST_WALL',
    'RAMPART_SECURITY_GATE_WEST',
    new THREE.Vector3(-WALL_INNER_APOTHEM, 0, -12.5),
    Math.PI * 0.5,
  );
  buildInnerStoneStaircase(
    'RAMPART_STAIRS_SOUTH_WALL',
    'RAMPART_SECURITY_GATE_SOUTH',
    new THREE.Vector3(-10.5, 0, WALL_INNER_APOTHEM),
    Math.PI,
  );

  // Single InstancedMesh for ALL rampart stair stone treads across both walls (1 draw call!)
  const stepGeo = new THREE.BoxGeometry(0.54, 0.42, 2.46);
  const instSteps = new THREE.InstancedMesh(
    stepGeo,
    materials.fortressStoneDark,
    stepMatrices.length,
  );
  instSteps.name = 'RAMPART_STEPS_INSTANCED';
  instSteps.castShadow = true;
  instSteps.receiveShadow = true;
  for (let i = 0; i < stepMatrices.length; i++) {
    instSteps.setMatrixAt(i, stepMatrices[i]);
  }
  instSteps.instanceMatrix.needsUpdate = true;
  instSteps.computeBoundingSphere();
  accessGroup.add(instSteps);

  // 8 Watchtower Climber Catwalks & Locked Climber Gates (all merged into fortressMerger!)
  for (let k = 0; k < 8; k++) {
    const cornerAng = ((k + 0.5) * Math.PI) / 4;
    const tx = Math.cos(cornerAng) * (cornerRadius - 3.6);
    const tz = Math.sin(cornerAng) * (cornerRadius - 3.6);
    const inX = -Math.cos(cornerAng);
    const inZ = -Math.sin(cornerAng);
    const tanX = -inZ;
    const tanZ = inX;

    const climber = new THREE.Group();
    const cx = tx + inX * 8.15;
    const cz = tz + inZ * 8.15;
    const faceInYaw = Math.atan2(inX, inZ);
    climber.position.set(cx, 28.5, cz);
    climber.rotation.y = faceInYaw;

    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(6.8, 0.24, 2.1),
      materials.weatheredTimber,
    );
    deck.position.set(0, 0.12, 0.35);
    climber.add(deck);

    const subDeck = new THREE.Mesh(
      new THREE.BoxGeometry(5.6, 0.22, 1.85),
      materials.weatheredTimber,
    );
    subDeck.position.set(0.4, -4.3, 0.45);
    climber.add(subDeck);

    for (const px of [-2.8, 0, 2.8]) {
      const post = new THREE.Mesh(
        new THREE.BoxGeometry(0.24, 7.6, 0.24),
        materials.houseTimberDark,
      );
      post.position.set(px, -2.5, 1.25);
      climber.add(post);
    }

    const handRail = new THREE.Mesh(
      new THREE.BoxGeometry(6.8, 0.14, 0.14),
      materials.weatheredTimber,
    );
    handRail.position.set(0, 1.25, 1.28);
    climber.add(handRail);

    buildLockedGateGeometry(climber, -1.8, 0.24, 0.35, Math.PI * 0.5, 1.45, 2.25);

    const ladderH = 8.4;
    const ladderTilt = -0.22;
    for (const sx of [-0.36, 0.36]) {
      const rail = new THREE.Mesh(
        new THREE.BoxGeometry(0.11, ladderH, 0.14),
        materials.houseTimberDark,
      );
      rail.position.set(1.55 + sx, ladderH * 0.48, 0.15);
      rail.rotation.x = ladderTilt;
      climber.add(rail);
    }

    fortressMerger.addMeshParts(climber);

    const rungCount = 20;
    for (let r = 0; r < rungCount; r++) {
      const frac = (r + 0.5) / rungCount;
      const ry = 28.8 + frac * 7.8;
      const localZ = 0.95 - frac * 1.65;
      const wx = cx + tanX * 1.55 + inX * localZ;
      const wz = cz + tanZ * 1.55 + inZ * localZ;
      dummy.position.set(wx, ry, wz);
      dummy.rotation.set(0, faceInYaw, Math.PI * 0.5);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      ladderRungMatrices.push(dummy.matrix.clone());
    }
  }

  const rungGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.76, 6);
  const instRungs = new THREE.InstancedMesh(
    rungGeo,
    materials.rustedIron,
    ladderRungMatrices.length,
  );
  instRungs.name = 'WATCHTOWER_LADDER_RUNGS_INSTANCED';
  instRungs.castShadow = false;
  for (let i = 0; i < ladderRungMatrices.length; i++) {
    instRungs.setMatrixAt(i, ladderRungMatrices[i]);
  }
  instRungs.instanceMatrix.needsUpdate = true;
  instRungs.computeBoundingSphere();
  accessGroup.add(instRungs);

  return accessGroup;
}
