import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { WorldMaterialBank } from '../engine/materials';
import type { TeacupRippleMode } from '../types/world';
import {
  HERO_INN_LOT,
  getGroundY,
  registerSolidFootprint,
} from '../engine/spatialLock';

/**
 * Upgraded 2-Story Walkable Hero Inn (HERO_INN at -68, +44 — Pino & Kaze's Stay House):
 * - Material-merged static geometry inside permanentShell & cutawayShell (~28 draw calls total)
 *   to keep the full open world strictly < 450 draw calls on 8GB RAM GPUs.
 * - Exterior: heavy timber-framed entry porch canopy with twin warm 2800K hanging lanterns,
 *   ornate scrolled wrought-iron hanging signboard, smooth low-slope wheel ramp + mossy stone steps,
 *   wooden barrels & planter boxes flanking the carved 1.35m × 2.45m front doorway, steep dark slate roof.
 * - Ground-Floor Reception Lobby (West half, y = 0.42..3.82m): oak plank floor, L-shaped check-in desk
 *   with brass service bell & open guestbook ledger, wall-mounted numbered brass key rack highlighting Room 101,
 *   glowing corner cast-iron hearth stove with flue pipe, wooden coat stand, waiting bench, framed painting,
 *   and compact staircase ascending to the 2nd-floor guest loft.
 * - Ground-Floor Room 101 (`HERO_INN_ROOM_101`, East half, y = 0.42..3.82m): wide 1.35m flat-threshold
 *   walkable doorway (`HERO_INN_ROOM101_DOOR_PIVOT`, zero steps so Kaze rolls smoothly straight from Inn Lane
 *   -> porch ramp -> Lobby -> Room 101!), clear flat indoor bike-parking bay, woven highland rug, Pino's wooden
 *   bed with folded wool blanket & pillow, bedside table with glowing oil lamp, travel desk & chair, and working
 *   shuttered windows on BOTH North (-Z, Main Avenue) and South/Front (+Z, Inn Lane) walls.
 * - Dual-Floor Cutaway (`HERO_INN_CUTAWAY_SHELL`): hides roof, East walls, AND East 2F floor slab above Room 101
 *   to expose Floor 1 Room 101 + Lobby cleanly while tagged `userData.forceVisibleOnGlbExport = true`.
 */

export interface HeroInnBuildResult {
  heroInnGroup: THREE.Group;
  setCutaway: (enabled: boolean) => void;
  setRoom101DoorFactor: (open01: number) => void;
  setShutterClosure: (closure01: number) => void;
  setShutterProgress: (open0to1: number, latchSplinter0to1: number) => void;
  getShutterProgress: () => { open: number; latchSplinter: number };
  setTeacupRippleMode: (mode: TeacupRippleMode) => void;
  setTeacupState: (mode: TeacupRippleMode, timeSec?: number) => void;
  getTeacupRippleMode: () => TeacupRippleMode;
  crackRoom101Latch: () => void;
  resetRoom101Latch: () => void;
  isRoom101LatchCracked: () => boolean;
  update: (dt: number, elapsedSec: number) => void;
  dispose: () => void;
}

/**
 * Exact Ground-Floor Room 101 doorway geometry contract:
 * - Carved 1F partition opening: z ∈ [0.56, 2.09] = 1.53m
 * - Two 0.09m timber jambs at [0.56..0.65] and [2.00..2.09] -> exact 1.35m clear width
 * - 1.33m wide hinged door leaf pivoted at z = 0.66 -> [0.66..1.99] when closed (10mm reveal on both jambs)
 */
export const ROOM101_DOOR_SPEC = {
  carvedZ0: 0.56,
  carvedZ1: 2.09,
  carvedWidthM: 1.53,
  jambThicknessM: 0.09,
  clearZ0: 0.65,
  clearZ1: 2.0,
  clearWidthM: 1.35,
  hingeZ: 0.66,
  leafWidthM: 1.33,
} as const;

/**
 * Exact Room 101 South-East Shutter Window contract (strictly 1.15m - 2.05m above exterior street height = 0.0m):
 * Guarantees unobstructed ~1.55m eye-to-eye alignment between ANCHOR_PINO_SHUTTER_PEEK and ANCHOR_MAN_SHUTTER_OUTSIDE.
 */
export const ROOM101_SE_SHUTTER_OPENING = {
  minY: 1.15,
  maxY: 2.05,
  centerY: 1.60,
  heightM: 0.90,
  widthM: 1.50,
  eyeLineY: 1.55,
} as const;

export const ROOM101_TEACUP_SPEC = {
  localPos: [2.78, 1.11, -3.21] as const,
  worldPos: [HERO_INN_LOT.x + 2.78, 1.11, HERO_INN_LOT.z - 3.21] as const,
  tableTopY: 1.11,
  ripplePeriodSec: 2.0,
} as const;

export interface MobSquareAnchorSpec {
  name: string;
  index: number;
  position: [number, number, number];
  yawRad: number;
  zone: 'shutter_crowd' | 'square_flank';
  blocksEscapeCorridor: boolean;
  faceTarget: string;
  surface: string;
}

export interface Room101AnchorSpec {
  name:
    | 'ANCHOR_KAZE_ROOM101'
    | 'ANCHOR_PINO_SHUTTER_PEEK'
    | 'ANCHOR_MAN_SHUTTER_OUTSIDE';
  position: [number, number, number];
  yawRad: number;
  faceTarget: string;
  surface: string;
}

export const ROOM101_SE_WINDOW_WORLD = {
  x: HERO_INN_LOT.x + 4.20,
  y: ROOM101_SE_SHUTTER_OPENING.centerY,
  z: HERO_INN_LOT.z + 4.90,
} as const;

/**
 * Locked v3 Room 101 interior & exterior confrontation anchors:
 * - ANCHOR_KAZE_ROOM101: grounded in Room 101 flat bike bay facing -X out the 1.35m doorway
 * - ANCHOR_PINO_SHUTTER_PEEK: grounded inside Room 101 facing +Z straight out the SE shutter
 * - ANCHOR_MAN_SHUTTER_OUTSIDE: grounded 0.45m outside the SE wall facing -Z into Room 101
 */
export function getRoom101AnchorSpecs(): Room101AnchorSpec[] {
  const streetY = getGroundY(ROOM101_SE_WINDOW_WORLD.x, ROOM101_SE_WINDOW_WORLD.z + 0.45);
  return [
    {
      name: 'ANCHOR_KAZE_ROOM101',
      position: [Number((HERO_INN_LOT.x + 2.15).toFixed(3)), 0.42, Number((HERO_INN_LOT.z + 1.325).toFixed(3))],
      yawRad: Number((-Math.PI * 0.5).toFixed(4)),
      faceTarget: 'HERO_INN_ROOM101_DOOR_PIVOT',
      surface: 'room101_floor',
    },
    {
      name: 'ANCHOR_PINO_SHUTTER_PEEK',
      position: [Number(ROOM101_SE_WINDOW_WORLD.x.toFixed(3)), 0.42, Number((HERO_INN_LOT.z + 4.18).toFixed(3))],
      yawRad: 0,
      faceTarget: 'ANCHOR_MAN_SHUTTER_OUTSIDE',
      surface: 'room101_floor',
    },
    {
      name: 'ANCHOR_MAN_SHUTTER_OUTSIDE',
      position: [
        Number(ROOM101_SE_WINDOW_WORLD.x.toFixed(3)),
        Number(streetY.toFixed(4)),
        Number((ROOM101_SE_WINDOW_WORLD.z + 0.45).toFixed(3)),
      ],
      yawRad: Number(Math.PI.toFixed(4)),
      faceTarget: 'ANCHOR_PINO_SHUTTER_PEEK',
      surface: 'street',
    },
  ];
}

/**
 * Returns 20 pre-validated ground-contact staggered crowd anchor specs packed directly
 * outside Room 101's South-East window, all oriented facing directly at the window,
 * guaranteed >= 0.95m pairwise center-to-center spacing, zero wall/stall overlap,
 * and cleanly tagged with zone + blocksEscapeCorridor.
 */
export function getRoom101MobSquareAnchorSpecs(): MobSquareAnchorSpec[] {
  const winX = ROOM101_SE_WINDOW_WORLD.x; // -63.80
  const winZ = ROOM101_SE_WINDOW_WORLD.z; // +48.90
  const specs: MobSquareAnchorSpec[] = [];

  // 3 staggered semi-circular crowd arcs (5 + 7 + 8 = 20 mob anchors) packed outside Room 101's SE window
  // with guaranteed >= 1.15m pairwise shoulder clearance, >= 1.85m wall clearance, and clear Dawn escape lane (x <= -69.6).
  const rows: Array<{
    count: number;
    radius: number;
    arcSpanRad: number;
    phaseOffset: number;
    zone: 'shutter_crowd' | 'square_flank';
  }> = [
    { count: 5, radius: 3.15, arcSpanRad: 1.84, phaseOffset: 0.04, zone: 'shutter_crowd' },
    { count: 7, radius: 4.58, arcSpanRad: 1.98, phaseOffset: -0.04, zone: 'shutter_crowd' },
    { count: 8, radius: 6.08, arcSpanRad: 2.06, phaseOffset: 0.05, zone: 'square_flank' },
  ];

  let idx = 0;
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    for (let i = 0; i < row.count; i++) {
      const u = row.count > 1 ? i / (row.count - 1) - 0.5 : 0;
      const angJitter = Math.sin(idx * 4.71 + r * 2.13) * 0.04;
      const radJitter = Math.cos(idx * 3.19 + r * 1.37) * 0.12;
      const ang = u * row.arcSpanRad + row.phaseOffset + angJitter;
      const dist = row.radius + radJitter;
      const wx = Math.max(-69.1, winX + Math.sin(ang) * dist);
      const wz = winZ + Math.max(1.85, Math.cos(ang) * dist);
      const wy = getGroundY(wx, wz);
      const yawRad = Math.atan2(winX - wx, winZ - wz);
      const blocksEscapeCorridor = wx < -69.4 || wz > 56.2;
      specs.push({
        name: `ANCHOR_MOB_SQUARE_${String(idx).padStart(2, '0')}`,
        index: idx,
        position: [Number(wx.toFixed(3)), Number(wy.toFixed(4)), Number(wz.toFixed(3))],
        yawRad: Number(yawRad.toFixed(4)),
        zone: row.zone,
        blocksEscapeCorridor,
        faceTarget: 'ROOM101_SE_SHUTTER_ASSEMBLY',
        surface: 'street',
      });
      idx++;
    }
  }
  return specs;
}

function buildClawScrapeDecalTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  let s = 99417;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };

  // 4-finger frantic claw-rake sets tearing across shutter wood & limestone sill
  const sets: Array<[number, number, number, number]> = [
    [135, 95, 22, 165],
    [290, 125, -18, 185],
    [215, 235, 14, 150],
    [350, 265, -24, 130],
    [110, 285, 18, 140],
  ];
  for (const [bx, by, tilt, len] of sets) {
    for (let f = 0; f < 4; f++) {
      const fx = bx + (f - 1.5) * 14 + (rand() - 0.5) * 4;
      const fy = by + Math.abs(f - 1.5) * 8 + (rand() - 0.5) * 6;
      const flen = len * (0.78 + rand() * 0.34);

      // Deep dark gouge core
      ctx.strokeStyle = 'rgba(20, 16, 14, 0.72)';
      ctx.lineWidth = 4.2 + rand() * 2.0;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.quadraticCurveTo(fx + tilt * 0.45, fy + flen * 0.5, fx + tilt, fy + flen);
      ctx.stroke();

      // Pale splintered wood/stone rim highlight along each claw groove
      ctx.strokeStyle = 'rgba(222, 208, 184, 0.78)';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(fx + 2.6, fy + 1.0);
      ctx.quadraticCurveTo(fx + tilt * 0.45 + 2.6, fy + flen * 0.5, fx + tilt + 2.4, fy + flen);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// ============================================================================
// MATERIAL-MERGED STATIC GEOMETRY BATCHER (KEEPS DRAW CALLS ULTRA-LOW)
// ============================================================================

function normalizeGeometryForMerge(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const geo = raw.index ? raw.toNonIndexed() : raw.clone();
  const pos = geo.getAttribute('position');
  if (!geo.getAttribute('normal')) {
    geo.computeVertexNormals();
  }
  if (!geo.getAttribute('uv')) {
    const uvs = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      uvs[i * 2] = pos.getX(i) * 0.5;
      uvs[i * 2 + 1] = pos.getY(i) * 0.5;
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  }
  // Keep strictly matching position/normal/uv attributes for mergeGeometries
  for (const attrName of Object.keys(geo.attributes)) {
    if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
      geo.deleteAttribute(attrName);
    }
  }
  geo.clearGroups();
  return geo;
}

class MaterialBatcher {
  private buckets = new Map<
    THREE.Material,
    {
      geos: THREE.BufferGeometry[];
      castShadow: boolean;
      receiveShadow: boolean;
    }
  >();

  public add(
    rawGeo: THREE.BufferGeometry,
    material: THREE.Material,
    matrix?: THREE.Matrix4,
    castShadow = true,
    receiveShadow = true,
  ): void {
    const geo = normalizeGeometryForMerge(rawGeo);
    if (matrix) {
      geo.applyMatrix4(matrix);
    }
    let bucket = this.buckets.get(material);
    if (!bucket) {
      bucket = { geos: [], castShadow, receiveShadow };
      this.buckets.set(material, bucket);
    } else {
      bucket.castShadow = bucket.castShadow || castShadow;
      bucket.receiveShadow = bucket.receiveShadow || receiveShadow;
    }
    bucket.geos.push(geo);
  }

  public addBox(
    w: number,
    h: number,
    d: number,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
    castShadow = true,
    receiveShadow = true,
  ): void {
    const g = new THREE.BoxGeometry(w, h, d);
    const m = composeMatrix(x, y, z, rx, ry, rz);
    this.add(g, material, m, castShadow, receiveShadow);
    g.dispose();
  }

  public addRoundedBox(
    w: number,
    h: number,
    d: number,
    radius: number,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
    castShadow = true,
    receiveShadow = true,
  ): void {
    const g = new RoundedBoxGeometry(w, h, d, 2, radius);
    const m = composeMatrix(x, y, z, rx, ry, rz);
    this.add(g, material, m, castShadow, receiveShadow);
    g.dispose();
  }

  public addCylinder(
    rTop: number,
    rBot: number,
    height: number,
    seg: number,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
    castShadow = true,
    receiveShadow = true,
  ): void {
    const g = new THREE.CylinderGeometry(rTop, rBot, height, seg);
    const m = composeMatrix(x, y, z, rx, ry, rz);
    this.add(g, material, m, castShadow, receiveShadow);
    g.dispose();
  }

  public flushTo(parent: THREE.Object3D, prefix: string): void {
    let idx = 0;
    for (const [material, bucket] of this.buckets.entries()) {
      if (bucket.geos.length === 0) continue;
      const merged = mergeGeometries(bucket.geos, false);
      for (const g of bucket.geos) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, material);
      mesh.name = `${prefix}_BATCH_${String(++idx).padStart(2, '0')}`;
      mesh.castShadow = bucket.castShadow;
      mesh.receiveShadow = bucket.receiveShadow;
      parent.add(mesh);
    }
    this.buckets.clear();
  }
}

const _mPos = new THREE.Vector3();
const _mQuat = new THREE.Quaternion();
const _mEuler = new THREE.Euler();
const _mScale = new THREE.Vector3(1, 1, 1);

function composeMatrix(
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = 1,
  sz = 1,
): THREE.Matrix4 {
  _mPos.set(x, y, z);
  _mEuler.set(rx, ry, rz, 'XYZ');
  _mQuat.setFromEuler(_mEuler);
  _mScale.set(sx, sy, sz);
  return new THREE.Matrix4().compose(_mPos, _mQuat, _mScale);
}

// ============================================================================
// PROCEDURAL CANVAS TEXTURES (<= 512×512, ANISOTROPY <= 4)
// ============================================================================

function makePaintedSignTexture(
  title: string,
  subtitle: string,
  bgHex: string,
  borderHex: string,
  textHex: string,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 512, 256);

  ctx.strokeStyle = 'rgba(0,0,0,0.22)';
  ctx.lineWidth = 2;
  for (let y = 32; y < 256; y += 36) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }

  ctx.strokeStyle = borderHex;
  ctx.lineWidth = 10;
  ctx.strokeRect(16, 16, 480, 224);

  ctx.fillStyle = textHex;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 44px Georgia, serif';
  ctx.fillText(title, 256, subtitle ? 104 : 128);

  if (subtitle) {
    ctx.font = '600 24px Georgia, serif';
    ctx.globalAlpha = 0.88;
    ctx.fillText(subtitle, 256, 168);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function makeKeyRackBoardTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 384;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#312116';
  ctx.fillRect(0, 0, 512, 384);

  // Outer brass inlay border
  ctx.strokeStyle = '#a88344';
  ctx.lineWidth = 8;
  ctx.strokeRect(12, 12, 488, 360);

  ctx.fillStyle = '#e7cf9a';
  ctx.font = '700 24px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText('GUEST KEYS', 256, 48);

  const rooms = ['101', '102', '103', '104', '201', '202', '203', '204'];
  for (let i = 0; i < 8; i++) {
    const row = Math.floor(i / 4);
    const col = i % 4;
    const cx = 86 + col * 112;
    const cy = 122 + row * 145;
    const is101 = i === 0;

    // Highlight Room 101 prominently in warm polished brass!
    ctx.fillStyle = is101 ? '#c9963a' : '#4a3525';
    ctx.fillRect(cx - 38, cy - 26, 76, 42);
    ctx.strokeStyle = is101 ? '#ffebb2' : '#967642';
    ctx.lineWidth = is101 ? 4 : 2;
    ctx.strokeRect(cx - 38, cy - 26, 76, 42);

    ctx.fillStyle = is101 ? '#1e140a' : '#ebd9b3';
    ctx.font = is101 ? '700 26px Georgia, serif' : '600 22px Georgia, serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(rooms[i], cx, cy - 5);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function makeGuestbookTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 384;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#e5d8bc';
  ctx.fillRect(0, 0, 512, 384);

  // Center spine crease
  const spineGrad = ctx.createLinearGradient(236, 0, 276, 0);
  spineGrad.addColorStop(0, 'rgba(70,48,28,0)');
  spineGrad.addColorStop(0.5, 'rgba(65,42,24,0.35)');
  spineGrad.addColorStop(1, 'rgba(70,48,28,0)');
  ctx.fillStyle = spineGrad;
  ctx.fillRect(236, 0, 40, 384);

  // Ruled ledger lines & script entries
  ctx.strokeStyle = 'rgba(110,88,64,0.35)';
  ctx.lineWidth = 2;
  for (let y = 52; y < 350; y += 30) {
    ctx.beginPath();
    ctx.moveTo(26, y);
    ctx.lineTo(234, y);
    ctx.moveTo(278, y);
    ctx.lineTo(486, y);
    ctx.stroke();
  }

  ctx.fillStyle = '#3b2b1d';
  ctx.font = 'italic 20px Georgia, serif';
  ctx.fillText('Polite Inn Registry', 36, 44);
  ctx.font = '16px Georgia, serif';
  ctx.fillText('Rm 101 — Pino', 36, 102);
  ctx.fillText('Quiet Stay · Paid', 36, 132);
  ctx.fillText('Rm 102 — Kaze', 286, 102);
  ctx.fillText('West Gate Pass', 286, 132);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function makeHighlandPaintingTexture(variant: 0 | 1): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 320;
  const ctx = canvas.getContext('2d')!;

  const sky = ctx.createLinearGradient(0, 0, 0, 210);
  if (variant === 0) {
    sky.addColorStop(0, '#5a6875');
    sky.addColorStop(1, '#a9b3b8');
  } else {
    sky.addColorStop(0, '#4d5466');
    sky.addColorStop(0.65, '#9d8267');
    sky.addColorStop(1, '#d3b289');
  }
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 512, 320);

  // Distant highland ridges
  ctx.fillStyle = variant === 0 ? '#505b5f' : '#584e57';
  ctx.beginPath();
  ctx.moveTo(0, 200);
  ctx.lineTo(110, 132);
  ctx.lineTo(240, 178);
  ctx.lineTo(380, 118);
  ctx.lineTo(512, 174);
  ctx.lineTo(512, 320);
  ctx.lineTo(0, 320);
  ctx.closePath();
  ctx.fill();

  // Midground pines / stone tower silhouette
  ctx.fillStyle = variant === 0 ? '#313d34' : '#3a3430';
  ctx.beginPath();
  ctx.moveTo(0, 240);
  ctx.quadraticCurveTo(180, 195, 340, 232);
  ctx.quadraticCurveTo(440, 212, 512, 244);
  ctx.lineTo(512, 320);
  ctx.lineTo(0, 320);
  ctx.closePath();
  ctx.fill();

  // Subtle aged oil varnish vignette
  const vig = ctx.createRadialGradient(256, 160, 80, 256, 160, 290);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(26,18,12,0.45)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, 512, 320);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function makeWovenRugTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 384;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#6f362c';
  ctx.fillRect(0, 0, 512, 384);

  // Outer woven cream & slate geometric borders
  ctx.strokeStyle = '#c8b38d';
  ctx.lineWidth = 14;
  ctx.strokeRect(22, 22, 468, 340);

  ctx.strokeStyle = '#38464c';
  ctx.lineWidth = 10;
  ctx.strokeRect(46, 46, 420, 292);

  ctx.strokeStyle = '#b47c44';
  ctx.lineWidth = 5;
  ctx.strokeRect(66, 66, 380, 252);

  // Center diamond medallion
  ctx.fillStyle = '#8b573b';
  ctx.beginPath();
  ctx.moveTo(256, 98);
  ctx.lineTo(368, 192);
  ctx.lineTo(256, 286);
  ctx.lineTo(144, 192);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#d4c19a';
  ctx.lineWidth = 6;
  ctx.stroke();

  // Subtle woven thread noise
  ctx.fillStyle = 'rgba(0,0,0,0.08)';
  for (let y = 0; y < 384; y += 6) {
    ctx.fillRect(0, y, 512, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// ============================================================================
// CARVED WALL BUILDER (REAL OPENINGS VIA THREE.Shape + THREE.Path)
// ============================================================================

function buildCarvedWallGeometry(
  width: number,
  height: number,
  depth: number,
  holes: Array<{ x0: number; x1: number; y0: number; y1: number }>,
): THREE.BufferGeometry {
  const hw = width * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  shape.lineTo(hw, 0);
  shape.lineTo(hw, height);
  shape.lineTo(-hw, height);
  shape.closePath();

  for (const h of holes) {
    const path = new THREE.Path();
    path.moveTo(h.x0, h.y0);
    path.lineTo(h.x1, h.y0);
    path.lineTo(h.x1, h.y1);
    path.lineTo(h.x0, h.y1);
    path.closePath();
    shape.holes.push(path);
  }

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: false,
    curveSegments: 4,
  });
  // Shift extrusion inward so outer wall face sits cleanly at z = 0 and extends to z = -depth
  geo.translate(0, 0, -depth);

  const uv = geo.getAttribute('uv');
  if (uv) {
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * 0.22, uv.getY(i) * 0.22);
    }
    uv.needsUpdate = true;
  }
  geo.computeVertexNormals();
  return geo;
}

interface ShutterAnimSpec {
  hingeX: number;
  hingeY: number;
  hingeZ: number;
  side: -1 | 1;
  leafW: number;
  leafH: number;
  facingDir: 1 | -1; // +1 for South (+Z) facade, -1 for North (-Z) facade
}

function addFramedWindowToBatch(
  batch: MaterialBatcher,
  materials: WorldMaterialBank,
  shutterList: ShutterAnimSpec[],
  cx: number,
  cy: number,
  outerZ: number,
  winW: number,
  winH: number,
  facingDir: 1 | -1,
  withShutters: boolean,
  openSightline = false,
): void {
  const f = facingDir; // +1 faces +Z, -1 faces -Z
  const sillZ = outerZ - f * 0.04;
  const glassZ = outerZ - f * 0.16;

  // Deep beveled stone sill & lintel
  batch.addRoundedBox(
    winW + 0.24,
    0.14,
    0.28,
    0.02,
    materials.fortressStoneDark,
    cx,
    cy - winH * 0.5 - 0.05,
    sillZ,
    0,
    0,
    0,
    true,
    true,
  );
  batch.addRoundedBox(
    winW + 0.28,
    0.18,
    0.26,
    0.02,
    materials.fortressStoneDark,
    cx,
    cy + winH * 0.5 + 0.07,
    sillZ,
    0,
    0,
    0,
    true,
    true,
  );

  // Recessed timber frame
  const frameT = 0.07;
  batch.addBox(winW, frameT, 0.14, materials.houseTimberDark, cx, cy + winH * 0.5 - frameT * 0.5, glassZ, 0, 0, 0, false, true);
  batch.addBox(winW, frameT, 0.14, materials.houseTimberDark, cx, cy - winH * 0.5 + frameT * 0.5, glassZ, 0, 0, 0, false, true);
  for (const sx of [-1, 1]) {
    batch.addBox(frameT, winH, 0.14, materials.houseTimberDark, cx + sx * (winW * 0.5 - frameT * 0.5), cy, glassZ, 0, 0, 0, false, true);
  }

  // Open sightline shutter windows (Room 101 SE) omit center mullions & opaque glass for clear eye-to-eye LOS
  if (!openSightline) {
    batch.addBox(0.05, winH - 0.08, 0.08, materials.houseTimberDark, cx, cy, glassZ, 0, 0, 0, false, false);
    batch.addBox(winW - 0.08, 0.05, 0.08, materials.houseTimberDark, cx, cy + 0.05, glassZ, 0, 0, 0, false, false);

    // Warm recessed glass pane (double-sided visual for interior & exterior views)
    const paneGeo = new THREE.PlaneGeometry(winW - 0.12, winH - 0.12);
    batch.add(
      paneGeo,
      materials.windowGlassWarm,
      composeMatrix(cx, cy, glassZ - f * 0.02, 0, f === 1 ? 0 : Math.PI, 0),
      false,
      false,
    );
    paneGeo.dispose();
  }

  if (withShutters) {
    const leafW = winW * 0.49;
    const leafH = winH - 0.04;
    for (const side of [-1, 1] as const) {
      shutterList.push({
        hingeX: cx + side * (winW * 0.5 + 0.015),
        hingeY: cy,
        hingeZ: outerZ + f * 0.04,
        side,
        leafW,
        leafH,
        facingDir: f,
      });
    }
  }
}

function addHangingLanternToBatch(
  batch: MaterialBatcher,
  materials: WorldMaterialBank,
  x: number,
  ceilingY: number,
  z: number,
  dropLen = 0.62,
): void {
  batch.addCylinder(0.016, 0.016, dropLen, 6, materials.castIronDark, x, ceilingY - dropLen * 0.5, z, 0, 0, 0, false, false);
  const capGeo = new THREE.ConeGeometry(0.17, 0.14, 6);
  batch.add(capGeo, materials.innKeyBrass, composeMatrix(x, ceilingY - dropLen - 0.04, z), false, false);
  capGeo.dispose();
  batch.addCylinder(0.105, 0.085, 0.24, 6, materials.lanternEmissive, x, ceilingY - dropLen - 0.21, z, 0, 0, 0, false, false);
  batch.addCylinder(0.115, 0.055, 0.08, 6, materials.innKeyBrass, x, ceilingY - dropLen - 0.35, z, 0, 0, 0, false, false);
}

function updateShutterInstancedMesh(
  mesh: THREE.InstancedMesh,
  specs: ShutterAnimSpec[],
  closure01: number,
): void {
  const dummy = new THREE.Object3D();
  const c = Math.max(0, Math.min(1, closure01));
  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    // Clean positive-scale hinged rotation (Rule #16: never negative scale!)
    // When facing +Z (f=+1):
    //   Left hinge (side=-1): open swings outward to -X (~ -0.18 rad folded back? Actually leaf center offset +0.5*leafW from hinge):
    //   Use base leaf centered at x = 0, width = 1, shifted by (-side * 0.5 * leafW) when closed -> swings outward ~155° when open!
    const openAngle = 2.68; // ~153° folded cleanly against exterior wall
    const swing = (1 - c) * openAngle;
    // Closed: leaf extends INWARD from hinge toward window center (-side * leafW * 0.5)
    // Open: swings outward away from window face (+facingDir * Z) and back against exterior wall
    const rotY = s.facingDir * s.side * swing;
    const localCenterX = -s.side * s.leafW * 0.5;
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    // Rotate (localCenterX, 0, 0) around Y by rotY:
    // wx = hingeX + localCenterX * cos
    // wz = hingeZ - localCenterX * sin
    dummy.position.set(
      s.hingeX + localCenterX * cos,
      s.hingeY,
      s.hingeZ - localCenterX * sin,
    );
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(s.leafW, s.leafH, 0.045);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
}

// ============================================================================
// MAIN HERO INN BUILDER
// ============================================================================

export function buildHeroInnPass4(
  materials: WorldMaterialBank,
): HeroInnBuildResult {
  const heroInnGroup = new THREE.Group();
  heroInnGroup.name = 'HERO_INN';
  heroInnGroup.position.set(HERO_INN_LOT.x, 0, HERO_INN_LOT.z);
  heroInnGroup.rotation.y = HERO_INN_LOT.rotationY;

  const disposableTextures: THREE.Texture[] = [];
  const disposableMats: THREE.Material[] = [];

  // Exact 12.0m × 10.0m footprint matching HERO_INN_LOT (-68, +44)
  const W = HERO_INN_LOT.width; // 12.0m (x: -6..+6)
  const D = HERO_INN_LOT.depth; // 10.0m (z: -5..+5; +Z = South Inn Lane front, -Z = North Main Ave back)
  const hw = W * 0.5; // 6.0m
  const hd = D * 0.5; // 5.0m
  const wallT = 0.48;
  const floorY = 0.42; // 1F oak floor cleanly above Pass 2 stone pad (0.38m)
  const floor1TopY = 3.82; // 3.40m lobby ceiling
  const floor2Y = 3.96; // 2F upper guest hall oak floor top surface (Room 101 is on 1F at y = 0.42m)
  const floor2TopY = 7.35; // Eaves height (3.39m 2F ceiling)
  const ridgeY = 11.15; // Steep pitched slate ridge (< 15.0m skyline cap)
  const upperH = floor2TopY - floor1TopY;

  const permBatch = new MaterialBatcher();
  const cutBatch = new MaterialBatcher();
  const permShutters: ShutterAnimSpec[] = [];
  const cutShutters: ShutterAnimSpec[] = [];

  // Custom warm interior fabrics & cast-iron stove materials (disposed cleanly)
  const blanketMat = new THREE.MeshStandardMaterial({
    color: 0x7a4236,
    roughness: 0.88,
    metalness: 0.0,
  });
  const linenMat = new THREE.MeshStandardMaterial({
    color: 0xdfd3bc,
    roughness: 0.86,
    metalness: 0.0,
  });
  const planterSoilMat = new THREE.MeshStandardMaterial({
    color: 0x3a2e23,
    roughness: 0.94,
    metalness: 0.0,
  });
  const planterHerbMat = new THREE.MeshStandardMaterial({
    color: 0x45583c,
    roughness: 0.84,
    metalness: 0.0,
  });
  const emberGlowMat = new THREE.MeshStandardMaterial({
    color: 0xff6e24,
    emissive: new THREE.Color(0xff5e14),
    emissiveIntensity: 2.8,
    roughness: 0.45,
    metalness: 0.05,
  });
  disposableMats.push(blanketMat, linenMat, planterSoilMat, planterHerbMat, emberGlowMat);

  // =========================================================================
  // 1. PERMANENT SHELL (Foundation, Carved Front 1F Wall, Porch, North/West 1F+2F)
  // =========================================================================
  const permanentShell = new THREE.Group();
  permanentShell.name = 'HERO_INN_PERMANENT_SHELL';
  heroInnGroup.add(permanentShell);

  // Stone foundation slab (y = -0.40..+0.40m)
  permBatch.addBox(W + 0.08, 0.80, D + 0.08, materials.housePlinthStone, 0, 0, 0, 0, 0, 0, false, true);

  // 1F Wide-plank oak reception floor (y = 0.42m) + low-slope porch wheel ramp tagged explicitly walkableSurface = true
  // so v3 getGroundY(x, z, refY) hits exact interior floor & porch ramp height without ever snapping to the roof!
  const walkableFloorBatch = new MaterialBatcher();
  walkableFloorBatch.addBox(W - wallT * 1.6, 0.06, D - wallT * 1.6, materials.innFloorWood, 0, floorY - 0.01, 0, 0, 0, 0, false, true);

  // SAFEGUARD #4: CARVED FRONT (+Z) 1F STONE PLINTH WALL (kept named for worldAudit.ts!)
  // Room 101 SE shutter window (x ∈ [3.45, 4.95]) locked strictly to [1.15m, 2.05m] above exterior street height!
  const doorCenterX = -2.20;
  const doorHalfW = 1.35 * 0.5; // Exact 1.35m clear walkable entrance
  const doorTopY = floorY + 2.45;

  const front1FGeo = buildCarvedWallGeometry(W, floor1TopY, wallT, [
    { x0: doorCenterX - doorHalfW, x1: doorCenterX + doorHalfW, y0: floorY, y1: doorTopY },
    { x0: -5.15, x1: -3.75, y0: floorY + 0.95, y1: floorY + 2.35 },
    { x0: 0.25, x1: 1.95, y0: floorY + 0.95, y1: floorY + 2.35 },
    {
      x0: 3.45,
      x1: 4.95,
      y0: ROOM101_SE_SHUTTER_OPENING.minY,
      y1: ROOM101_SE_SHUTTER_OPENING.maxY,
    },
  ]);
  const front1FWall = new THREE.Mesh(front1FGeo, materials.housePlinthStone);
  front1FWall.name = 'HERO_INN_CARVED_FRONT_WALL';
  front1FWall.position.set(0, 0, hd);
  front1FWall.castShadow = true;
  front1FWall.receiveShadow = true;
  permanentShell.add(front1FWall);

  // Smooth low-slope timber/stone wheel ramp aligned directly to the 1.35m front doorway (zero steps for Kaze!)
  // Climbs smoothly from Inn Lane y = 0.0 at z = hd + 1.56 to floor threshold y = 0.42m at z = hd + 0.04
  const rampLen = 1.54;
  const rampRise = floorY;
  const rampSlope = Math.atan2(rampRise, rampLen);
  walkableFloorBatch.addRoundedBox(
    1.56,
    0.10,
    Math.hypot(rampLen, rampRise),
    0.015,
    materials.weatheredTimber,
    doorCenterX,
    rampRise * 0.5 - 0.02,
    hd + 0.80,
    rampSlope,
    0,
    0,
    true,
    true,
  );
  const walkableFloorGroup = new THREE.Group();
  walkableFloorGroup.name = 'HERO_INN_WALKABLE_FLOOR_AND_RAMP';
  walkableFloorGroup.userData.walkableSurface = true;
  walkableFloorBatch.flushTo(walkableFloorGroup, 'HERO_INN_WALKABLE_FLOOR_AND_RAMP');
  walkableFloorGroup.traverse((c) => {
    c.userData.walkableSurface = true;
  });
  permanentShell.add(walkableFloorGroup);
  // Subtle stone cheek curbs flanking the wheel ramp + mossy side steps for pedestrians
  permBatch.addRoundedBox(0.32, 0.20, 0.86, 0.02, materials.sidewalkCurbStone, doorCenterX - 0.94, 0.10, hd + 0.58, 0, 0, 0, true, true);
  permBatch.addRoundedBox(0.32, 0.22, 0.52, 0.02, materials.sidewalkCurbStone, doorCenterX - 0.94, 0.30, hd + 0.24, 0, 0, 0, true, true);
  permBatch.addRoundedBox(0.56, 0.20, 0.86, 0.02, materials.sidewalkCurbStone, doorCenterX + 1.06, 0.10, hd + 0.58, 0, 0, 0, true, true);
  permBatch.addRoundedBox(0.56, 0.22, 0.52, 0.02, materials.sidewalkCurbStone, doorCenterX + 1.06, 0.30, hd + 0.24, 0, 0, 0, true, true);

  // Heavy oak doorway frame, stone architrave lintel & ajar oak front door leaf
  permBatch.addRoundedBox(1.92, 0.26, 0.56, 0.03, materials.fortressStoneDark, doorCenterX, doorTopY + 0.12, hd - 0.20);
  for (const sx of [-1, 1]) {
    permBatch.addBox(0.11, 2.45, 0.46, materials.houseTimberDark, doorCenterX + sx * (doorHalfW - 0.04), floorY + 1.225, hd - 0.24);
  }

  // Open oak front door leaf swung cleanly inward (~72°) for walkable lobby entry
  const doorLeafPivot = new THREE.Group();
  doorLeafPivot.name = 'HERO_INN_FRONT_DOOR_PIVOT';
  doorLeafPivot.position.set(doorCenterX - doorHalfW + 0.08, floorY, hd - 0.34);
  doorLeafPivot.rotation.y = 1.22;
  const frontDoorBatch = new MaterialBatcher();
  frontDoorBatch.addRoundedBox(1.22, 2.38, 0.08, 0.015, materials.weatheredTimber, 0.61, 1.19, 0);
  for (const hy of [0.52, 1.86]) {
    frontDoorBatch.addBox(0.76, 0.08, 0.10, materials.rustedIron, 0.38, hy, 0, 0, 0, 0, false, false);
  }
  const knobGeo = new THREE.SphereGeometry(0.055, 8, 8);
  frontDoorBatch.add(knobGeo, materials.innKeyBrass, composeMatrix(1.06, 1.08, 0.07), false, false);
  frontDoorBatch.flushTo(doorLeafPivot, 'FRONT_DOOR');
  permanentShell.add(doorLeafPivot);

  // -------------------------------------------------------------------------
  // HEAVY TIMBER-FRAMED ENTRY PORCH CANOPY + TWIN 2800K HANGING LANTERNS
  // + WOODEN BARRELS & PLANTER BOXES FLANKING THE CARVED DOORWAY
  // -------------------------------------------------------------------------
  const porchW = 3.15;
  const porchDepth = 1.82;
  const porchEaveY = 3.18;
  const porchTopY = 3.88;
  const porchOuterZ = hd + porchDepth;

  // Stone post plinths & sturdy chamfered oak porch posts
  for (const sx of [-1, 1]) {
    const px = doorCenterX + sx * (porchW * 0.5 - 0.18);
    permBatch.addRoundedBox(0.42, 0.52, 0.42, 0.02, materials.fortressStoneDark, px, 0.26, porchOuterZ - 0.16);
    permBatch.addRoundedBox(0.22, porchEaveY - 0.48, 0.22, 0.02, materials.houseTimberDark, px, 0.50 + (porchEaveY - 0.48) * 0.5, porchOuterZ - 0.16);
    // Angled knee braces tying posts to front header beam and wall rafters
    permBatch.addBox(0.14, 0.68, 0.14, materials.houseTimberDark, px - sx * 0.24, porchEaveY - 0.28, porchOuterZ - 0.16, 0, 0, sx * 0.72);
    permBatch.addBox(0.14, 0.68, 0.14, materials.houseTimberDark, px, porchEaveY - 0.28, porchOuterZ - 0.44, 0.72, 0, 0);
    // Side tie beam from wall to porch post
    permBatch.addBox(0.18, 0.20, porchDepth, materials.houseTimberDark, px, porchEaveY, hd + porchDepth * 0.5);
  }
  // Porch front lintel beam & pitched slate porch canopy roof
  permBatch.addBox(porchW + 0.16, 0.24, 0.22, materials.houseTimberDark, doorCenterX, porchEaveY, porchOuterZ - 0.16);
  const porchSlopeLen = Math.hypot(porchDepth + 0.28, porchTopY - porchEaveY);
  const porchPitch = Math.atan2(porchTopY - porchEaveY, porchDepth + 0.28);
  permBatch.addBox(
    porchW + 0.46,
    0.16,
    porchSlopeLen,
    materials.roofSlateDark,
    doorCenterX,
    (porchEaveY + porchTopY) * 0.5 + 0.06,
    hd + porchDepth * 0.5 + 0.04,
    porchPitch,
    0,
    0,
    true,
    true,
  );
  // Porch front bargeboard trim
  permBatch.addBox(porchW + 0.50, 0.14, 0.08, materials.houseTimberDark, doorCenterX, porchEaveY + 0.04, porchOuterZ + 0.12);

  // Twin warm 2800K hanging porch lanterns flanking the entrance
  addHangingLanternToBatch(permBatch, materials, doorCenterX - 0.96, porchEaveY - 0.06, porchOuterZ - 0.22, 0.34);
  addHangingLanternToBatch(permBatch, materials, doorCenterX + 0.96, porchEaveY - 0.06, porchOuterZ - 0.22, 0.34);

  const porchLight = new THREE.PointLight(0xffb454, 10.5, 11.5, 2);
  porchLight.position.set(doorCenterX, porchEaveY - 0.48, porchOuterZ - 0.18);
  porchLight.castShadow = false;
  permanentShell.add(porchLight);

  // Wooden barrels & herb planter boxes flanking the carved doorway
  for (const bx of [doorCenterX - 1.98, doorCenterX + 1.88, doorCenterX + 2.48]) {
    const bz = bx < doorCenterX ? hd + 0.48 : hd + 0.46;
    const bh = bx > doorCenterX + 2.1 ? 0.84 : 0.96;
    permBatch.addCylinder(0.28, 0.26, bh, 10, materials.barrelOak, bx, bh * 0.5, bz);
    for (const bandY of [bh * 0.24, bh * 0.76]) {
      permBatch.addCylinder(0.295, 0.295, 0.055, 10, materials.castIronDark, bx, bandY, bz, 0, 0, 0, false, false);
    }
  }
  // Planter boxes under Lobby & Center windows ONLY (keep SE Room 101 window clear for Friendly Man standing 0.45m outside!)
  for (const px of [-4.45, 1.10]) {
    permBatch.addRoundedBox(1.38, 0.30, 0.36, 0.02, materials.weatheredTimber, px, floorY + 0.68, hd + 0.20);
    permBatch.addBox(1.26, 0.08, 0.26, planterSoilMat, px, floorY + 0.80, hd + 0.20, 0, 0, 0, false, false);
    for (let k = -2; k <= 2; k++) {
      const bushGeo = new THREE.DodecahedronGeometry(0.14 + (Math.abs(k) % 2) * 0.03, 0);
      permBatch.add(bushGeo, planterHerbMat, composeMatrix(px + k * 0.24, floorY + 0.92, hd + 0.20, k * 0.4, k * 0.7, 0), false, false);
      bushGeo.dispose();
    }
  }

  // Front 1F carved windows with animated shutters
  // Room 101 SE window (x=4.20) locked to [1.15m, 2.05m] with openSightline=true for clear eye-to-eye LOS!
  addFramedWindowToBatch(permBatch, materials, permShutters, -4.45, floorY + 1.65, hd, 1.4, 1.4, 1, true);
  addFramedWindowToBatch(permBatch, materials, permShutters, 1.10, floorY + 1.65, hd, 1.7, 1.4, 1, true);
  addFramedWindowToBatch(
    permBatch,
    materials,
    permShutters,
    4.20,
    ROOM101_SE_SHUTTER_OPENING.centerY,
    hd,
    ROOM101_SE_SHUTTER_OPENING.widthM,
    ROOM101_SE_SHUTTER_OPENING.heightM,
    1,
    false,
    true,
  );

  // Back (-Z) 1F Carved Stone Wall with Ground-Floor Room 101 North Window overlooking Main Avenue!
  const north1FWinX = 1.45;
  const north1FWinW = 1.54;
  const north1FWinH = 1.40;
  const back1FGeo = buildCarvedWallGeometry(W, floor1TopY, wallT, [
    // Remember rotateY(PI) maps local -x -> world +x!
    {
      x0: -(north1FWinX + north1FWinW * 0.5),
      x1: -(north1FWinX - north1FWinW * 0.5),
      y0: floorY + 0.95,
      y1: floorY + 0.95 + north1FWinH,
    },
  ]);
  back1FGeo.rotateY(Math.PI);
  permBatch.add(back1FGeo, materials.housePlinthStone, composeMatrix(0, 0, -hd));
  back1FGeo.dispose();

  // Left (-X) 1F Stone Wall + Right (+X) 1F Dwarf Cutaway Curb
  permBatch.addBox(wallT, floor1TopY, D - wallT * 2, materials.housePlinthStone, -hw + wallT * 0.5, floor1TopY * 0.5, 0);
  permBatch.addBox(wallT, 1.25, D - wallT * 2, materials.housePlinthStone, hw - wallT * 0.5, 0.625, 0);

  // 1F Interior Warm Plaster Lining (carved cleanly around Room 101's 1F North Window!) & Dark Oak Wainscoting
  const back1FIntGeo = buildCarvedWallGeometry(W - wallT * 2, floor1TopY - floorY, 0.08, [
    {
      x0: -(north1FWinX + north1FWinW * 0.5),
      x1: -(north1FWinX - north1FWinW * 0.5),
      y0: 0.95,
      y1: 0.95 + north1FWinH,
    },
  ]);
  back1FIntGeo.rotateY(Math.PI);
  permBatch.add(back1FIntGeo, materials.innPlasterInterior, composeMatrix(0, floorY, -hd + wallT + 0.08), false, true);
  back1FIntGeo.dispose();

  permBatch.addBox(0.08, floor1TopY - floorY, D - wallT * 2, materials.innPlasterInterior, -hw + wallT + 0.04, floorY + (floor1TopY - floorY) * 0.5, 0, 0, 0, 0, false, true);
  permBatch.addBox(W - wallT * 2, 0.92, 0.11, materials.weatheredTimber, 0, floorY + 0.46, -hd + wallT + 0.055, 0, 0, 0, false, true);
  permBatch.addBox(0.11, 1.15, D - wallT * 2, materials.weatheredTimber, -hw + wallT + 0.055, floorY + 0.575, 0, 0, 0, 0, false, true);

  // Room 101 Ground-Floor North (-Z) Window overlooking Main Avenue with WORKING animated shutters!
  addFramedWindowToBatch(permBatch, materials, permShutters, north1FWinX, floorY + 1.65, -hd, north1FWinW, north1FWinH, -1, true);

  // Corner Stone Quoins (permanent corners + right cutaway corners separated cleanly)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      for (let q = 0; q < 7; q++) {
        const y = 0.25 + q * 0.52;
        if (sx === 1 && y > 1.25) {
          cutBatch.addRoundedBox(0.56, 0.42, 0.56, 0.03, materials.fortressStoneDark, sx * (hw - 0.14), y, sz * (hd - 0.14));
        } else {
          permBatch.addRoundedBox(0.56, 0.42, 0.56, 0.03, materials.fortressStoneDark, sx * (hw - 0.14), y, sz * (hd - 0.14));
        }
      }
    }
  }

  // Ornate Wrought-Iron & Oak Hanging Inn Signboard ("THE POLITE INN")
  const signBaseX = -hw - 0.05;
  const signBaseY = floor1TopY + 0.58;
  const signBaseZ = hd - 0.35;
  permBatch.addBox(1.85, 0.08, 0.08, materials.castIronDark, signBaseX - 0.90, signBaseY + 0.46, signBaseZ);
  permBatch.addBox(1.18, 0.06, 0.06, materials.castIronDark, signBaseX - 0.50, signBaseY + 0.08, signBaseZ, 0, 0, 0.65);
  // Decorative wrought-iron scroll rings
  const scrollGeo = new THREE.TorusGeometry(0.14, 0.022, 6, 12);
  permBatch.add(scrollGeo, materials.castIronDark, composeMatrix(signBaseX - 0.42, signBaseY + 0.26, signBaseZ));
  permBatch.add(scrollGeo, materials.castIronDark, composeMatrix(signBaseX - 1.56, signBaseY + 0.58, signBaseZ));
  scrollGeo.dispose();
  for (const rx of [-0.46, -1.36]) {
    permBatch.addCylinder(0.018, 0.018, 0.34, 6, materials.castIronDark, signBaseX + rx, signBaseY + 0.28, signBaseZ, 0, 0, 0, false, false);
  }

  const signTex = makePaintedSignTexture(
    'THE POLITE INN',
    'ROOMS · HEARTH · QUIET',
    '#3d291c',
    '#c69e58',
    '#f5e5be',
  );
  disposableTextures.push(signTex);
  const signFaceMat = new THREE.MeshStandardMaterial({
    map: signTex,
    roughness: 0.72,
    metalness: 0.08,
  });
  disposableMats.push(signFaceMat);
  const signBoard = new THREE.Mesh(
    new THREE.BoxGeometry(1.42, 0.78, 0.09),
    [
      materials.houseTimberDark,
      materials.houseTimberDark,
      materials.houseTimberDark,
      materials.houseTimberDark,
      signFaceMat,
      signFaceMat,
    ],
  );
  signBoard.name = 'HERO_INN_HANGING_SIGN';
  signBoard.position.set(signBaseX - 0.91, signBaseY - 0.22, signBaseZ);
  signBoard.castShadow = true;
  permanentShell.add(signBoard);

  // Back (-Z) 2F Carved Half-Timbered Wall with Room 101's NORTH WINDOW overlooking Main Avenue!
  // Carved opening at x = +1.45m (x0 = +0.68..+2.22), y = 0.92..2.42 above floor1TopY (approx floor2Y + 0.78..2.28)
  const northWinX = 1.45;
  const northWinW = 1.54;
  const northWinH = 1.50;
  const back2FGeo = buildCarvedWallGeometry(W + 0.16, upperH, 0.36, [
    // Room 101 North Window overlooking Main Avenue (remember back2F rotates PI around Y, so local -x maps to world +x!)
    {
      x0: -(northWinX + northWinW * 0.5),
      x1: -(northWinX - northWinW * 0.5),
      y0: 0.92,
      y1: 0.92 + northWinH,
    },
    // West hallway North Window
    { x0: 2.35, x1: 3.75, y0: 0.92, y1: 2.42 },
  ]);
  back2FGeo.rotateY(Math.PI);
  permBatch.add(back2FGeo, materials.facadeSwaps[0].wall, composeMatrix(0, floor1TopY, -hd - 0.02));
  back2FGeo.dispose();

  // Interior warm plaster backing on Back (-Z) 2F wall (carved cleanly around the North windows!)
  const back2FIntGeo = buildCarvedWallGeometry(W - wallT * 1.4, upperH - 0.14, 0.06, [
    {
      x0: -(northWinX + northWinW * 0.5),
      x1: -(northWinX - northWinW * 0.5),
      y0: 0.78,
      y1: 0.78 + northWinH,
    },
    { x0: 2.35, x1: 3.75, y0: 0.78, y1: 2.28 },
  ]);
  back2FIntGeo.rotateY(Math.PI);
  permBatch.add(back2FIntGeo, materials.innPlasterInterior, composeMatrix(0, floor2Y, -hd + 0.42), false, true);
  back2FIntGeo.dispose();

  // North (-Z) 2F Windows with WORKING animated shutters!
  addFramedWindowToBatch(permBatch, materials, permShutters, northWinX, floor1TopY + 1.67, -hd - 0.02, northWinW, northWinH, -1, true);
  addFramedWindowToBatch(permBatch, materials, permShutters, -3.05, floor1TopY + 1.67, -hd - 0.02, 1.40, 1.50, -1, true);

  // Back (-Z) 2F exterior timber belt & posts
  permBatch.addBox(W + 0.24, 0.24, 0.44, materials.houseTimberDark, 0, floor1TopY + 0.08, -hd + 0.16);
  for (const bx of [-5.85, -1.65, 3.05, 5.85]) {
    permBatch.addBox(0.22, upperH, 0.42, materials.houseTimberDark, bx, floor1TopY + upperH * 0.5, -hd + 0.16);
  }

  // Left (-X) 2F Half-Timbered Wall + Interior Plaster + Left Gable
  permBatch.addBox(0.36, upperH, D + 0.16, materials.facadeSwaps[0].wall, -hw + 0.18, floor1TopY + upperH * 0.5, 0);
  permBatch.addBox(0.06, upperH - 0.14, D - wallT * 1.4, materials.innPlasterInterior, -hw + 0.39, floor2Y + (upperH - 0.14) * 0.5, 0, 0, 0, 0, false, true);
  permBatch.addBox(0.46, 0.24, D + 0.24, materials.houseTimberDark, -hw + 0.18, floor1TopY + 0.08, 0);
  for (const lz of [-4.8, -1.6, 1.6, 4.8]) {
    permBatch.addBox(0.42, upperH, 0.20, materials.houseTimberDark, -hw + 0.18, floor1TopY + upperH * 0.5, lz);
  }

  const gableShape = new THREE.Shape();
  gableShape.moveTo(-hd - 0.1, 0);
  gableShape.lineTo(hd + 0.1, 0);
  gableShape.lineTo(0, ridgeY - floor2TopY);
  gableShape.closePath();
  const gableGeo = new THREE.ExtrudeGeometry(gableShape, { depth: 0.34, bevelEnabled: false });
  gableGeo.rotateY(Math.PI * 0.5);
  permBatch.add(gableGeo, materials.facadeSwaps[0].wall, composeMatrix(-hw + 0.02, floor2TopY, 0));

  // =========================================================================
  // 2. GROUND-FLOOR RECEPTION LOBBY (West Half: x ∈ [-5.52, +0.15])
  //    Check-In Desk, Key Rack, Glowing Hearth, Coat Stand, Painting & Stairs to 2F Loft
  // =========================================================================

  // Exposed oak ceiling joists (West Lobby joists permanent; East Room 101 joists inside cutawayShell!)
  for (const bx of [-4.2, -2.0, -0.1]) {
    permBatch.addBox(0.24, 0.26, D - wallT * 2, materials.houseTimberDark, bx, floor1TopY - 0.13, 0, 0, 0, 0, false, true);
  }
  for (const bx of [1.8, 3.6, 5.0]) {
    cutBatch.addBox(0.24, 0.26, D - wallT * 2, materials.houseTimberDark, bx, floor1TopY - 0.13, 0, 0, 0, 0, false, true);
  }

  // L-Shaped Reception Check-In Desk tucked cleanly into West Lobby (x = -2.85, z = -0.55)
  // Leaves wide straight flat approach from Front Door (x=-2.20, z=+4.5) right into Floor 1 Room 101 (x=+0.15, z=+1.32)!
  const dx = -2.85;
  const dz = -0.55;
  permBatch.addRoundedBox(2.45, 1.06, 0.72, 0.02, materials.barrelOak, dx, floorY + 0.53, dz);
  permBatch.addRoundedBox(2.60, 0.09, 0.88, 0.02, materials.houseTimberDark, dx, floorY + 1.08, dz);
  permBatch.addRoundedBox(0.70, 1.06, 1.48, 0.02, materials.barrelOak, dx - 0.92, floorY + 0.53, dz - 1.04);
  permBatch.addRoundedBox(0.84, 0.09, 1.62, 0.02, materials.houseTimberDark, dx - 0.92, floorY + 1.08, dz - 1.04);

  // Brass service bell + tabletop desk lamp on check-in desk
  permBatch.addCylinder(0.08, 0.09, 0.025, 10, materials.castIronDark, dx + 0.58, floorY + 1.135, dz + 0.12, 0, 0, 0, false, false);
  const bellGeo = new THREE.SphereGeometry(0.075, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.55);
  permBatch.add(bellGeo, materials.innKeyBrass, composeMatrix(dx + 0.58, floorY + 1.145, dz + 0.12), false, false);
  bellGeo.dispose();
  permBatch.addCylinder(0.09, 0.11, 0.06, 8, materials.innKeyBrass, dx - 0.86, floorY + 1.15, dz + 0.06, 0, 0, 0, false, false);
  permBatch.addCylinder(0.07, 0.06, 0.22, 8, materials.lanternEmissive, dx - 0.86, floorY + 1.28, dz + 0.06, 0, 0, 0, false, false);

  // Open Guestbook Ledger with painted pages
  const ledgerTex = makeGuestbookTexture();
  disposableTextures.push(ledgerTex);
  const ledgerMat = new THREE.MeshStandardMaterial({ map: ledgerTex, roughness: 0.85, metalness: 0.0 });
  disposableMats.push(ledgerMat);
  permBatch.addBox(0.60, 0.03, 0.42, materials.houseTimberDark, dx - 0.12, floorY + 1.135, dz + 0.04, 0, 0.08, 0, false, false);
  const ledgerMesh = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.035, 0.36), ledgerMat);
  ledgerMesh.position.set(dx - 0.12, floorY + 1.16, dz + 0.04);
  ledgerMesh.rotation.y = 0.08;
  permanentShell.add(ledgerMesh);

  // Wall-Mounted Numbered Brass Key Rack highlighting Room 101 (left interior wall)
  const krX = -hw + wallT + 0.11;
  const krY = floorY + 1.78;
  const krZ = -1.65;
  const keyRackTex = makeKeyRackBoardTexture();
  disposableTextures.push(keyRackTex);
  const keyRackBoardMat = new THREE.MeshStandardMaterial({ map: keyRackTex, roughness: 0.65, metalness: 0.12 });
  disposableMats.push(keyRackBoardMat);
  const keyRackBoard = new THREE.Mesh(
    new THREE.BoxGeometry(0.07, 0.96, 1.38),
    [
      keyRackBoardMat,
      materials.houseTimberDark,
      materials.houseTimberDark,
      materials.houseTimberDark,
      materials.houseTimberDark,
      materials.houseTimberDark,
    ],
  );
  keyRackBoard.name = 'INN_ROOM_KEY_RACK';
  keyRackBoard.position.set(krX, krY, krZ);
  permanentShell.add(keyRackBoard);

  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 4; col++) {
      const kz = krZ + (0.45 - col * 0.30);
      const ky = krY + (0.14 - row * 0.36);
      permBatch.addCylinder(0.014, 0.014, 0.08, 6, materials.castIronDark, krX + 0.06, ky, kz, 0, 0, Math.PI * 0.5, false, false);
      const is101 = row === 0 && col === 0;
      permBatch.addBox(0.02, is101 ? 0.17 : 0.14, is101 ? 0.085 : 0.065, materials.innKeyBrass, krX + 0.085, ky - 0.10, kz, 0, 0, 0, false, false);
    }
  }

  // Warm Glowing Corner Cast-Iron Stove / Hearth in North-Center Lobby (x = -0.88, z = -3.65)
  const hx = -0.88;
  const hz = -3.65;
  permBatch.addRoundedBox(1.55, 0.14, 1.45, 0.02, materials.fortressStoneDark, hx, floorY + 0.07, hz);
  permBatch.addRoundedBox(0.86, 1.04, 0.74, 0.03, materials.castIronDark, hx, floorY + 0.68, hz);
  permBatch.addBox(0.98, 0.10, 0.84, materials.castIronDark, hx, floorY + 1.22, hz);
  permBatch.addBox(0.52, 0.42, 0.08, emberGlowMat, hx, floorY + 0.62, hz + 0.36, 0, 0, 0, false, false);
  for (const gx of [-0.16, -0.05, 0.05, 0.16]) {
    permBatch.addBox(0.03, 0.44, 0.04, materials.castIronDark, hx + gx, floorY + 0.62, hz + 0.40, 0, 0, 0, false, false);
  }
  // Vertical cast-iron stove flue pipe rising straight up through 2F West Loft to roof brick chimney
  permBatch.addCylinder(0.14, 0.16, floor2TopY - floorY - 1.20, 8, materials.castIronDark, hx, floorY + 1.22 + (floor2TopY - floorY - 1.20) * 0.5, hz - 0.08);
  for (let l = 0; l < 5; l++) {
    const lx = hx - 0.64 + (l % 3) * 0.12;
    const ly = floorY + 0.22 + Math.floor(l / 3) * 0.12;
    permBatch.addCylinder(0.06, 0.06, 0.48, 6, materials.weatheredTimber, lx, ly, hz + 0.06, Math.PI * 0.5, 0.1, 0, false, false);
  }

  // Wooden Coat Stand beside entrance (x = -4.72, z = +3.35)
  const csX = -4.72;
  const csZ = 3.35;
  permBatch.addCylinder(0.045, 0.058, 1.82, 8, materials.houseTimberDark, csX, floorY + 0.91, csZ);
  for (let f = 0; f < 4; f++) {
    const ang = (f / 4) * Math.PI * 2 + 0.4;
    permBatch.addBox(0.42, 0.08, 0.08, materials.houseTimberDark, csX + Math.cos(ang) * 0.18, floorY + 0.09, csZ + Math.sin(ang) * 0.18, 0, -ang, -0.35);
    permBatch.addBox(0.16, 0.035, 0.035, materials.innKeyBrass, csX + Math.cos(ang) * 0.10, floorY + 1.66, csZ + Math.sin(ang) * 0.10, 0, -ang, 0.45, false, false);
  }

  // Waiting bench along West lobby wall
  permBatch.addRoundedBox(0.52, 0.48, 2.05, 0.02, materials.weatheredTimber, -hw + wallT + 0.46, floorY + 0.24, 1.75);

  // 2 Framed Highland Landscape Paintings (West Lobby wall & Ground-Floor Room 101 North-East wall)
  const paintTex0 = makeHighlandPaintingTexture(0);
  const paintTex1 = makeHighlandPaintingTexture(1);
  disposableTextures.push(paintTex0, paintTex1);
  const paintMat0 = new THREE.MeshStandardMaterial({ map: paintTex0, roughness: 0.58, metalness: 0.04 });
  const paintMat1 = new THREE.MeshStandardMaterial({ map: paintTex1, roughness: 0.58, metalness: 0.04 });
  disposableMats.push(paintMat0, paintMat1);

  permBatch.addBox(0.06, 0.94, 1.44, materials.houseTimberDark, -hw + wallT + 0.11, floorY + 2.08, 1.75, 0, 0, 0, false, false);
  const paint1 = new THREE.Mesh(new THREE.PlaneGeometry(1.28, 0.78), paintMat0);
  paint1.position.set(-hw + wallT + 0.145, floorY + 2.08, 1.75);
  paint1.rotation.y = Math.PI * 0.5;
  permanentShell.add(paint1);

  permBatch.addBox(1.32, 0.88, 0.06, materials.houseTimberDark, 3.65, floorY + 2.12, -hd + wallT + 0.11, 0, 0, 0, false, false);
  const paint2 = new THREE.Mesh(new THREE.PlaneGeometry(1.16, 0.72), paintMat1);
  paint2.position.set(3.65, floorY + 2.12, -hd + wallT + 0.145);
  permanentShell.add(paint2);

  // Compact Wooden Staircase climbing along North-West Lobby wall to 2nd Floor Upstairs Loft
  const stairSteps = 14;
  const stairStartX = -2.05;
  const stairRunPerStep = 0.225;
  const stairTotalRun = stairSteps * stairRunPerStep; // 3.15m (-2.05 -> -5.20)
  const stairTotalRise = floor2Y - floorY;
  const stairRise = stairTotalRise / stairSteps;
  const stairZ = -hd + wallT + 0.76;

  for (let s = 0; s < stairSteps; s++) {
    permBatch.addBox(
      stairRunPerStep + 0.04,
      0.09,
      1.10,
      materials.weatheredTimber,
      stairStartX - s * stairRunPerStep,
      floorY + (s + 0.5) * stairRise,
      stairZ,
    );
  }
  const stairDiag = Math.hypot(stairTotalRun, stairTotalRise);
  const stairAngle = Math.atan2(stairTotalRise, stairTotalRun);
  permBatch.addBox(
    stairDiag,
    0.09,
    0.09,
    materials.houseTimberDark,
    stairStartX - stairTotalRun * 0.5,
    floorY + stairTotalRise * 0.5 + 0.94,
    stairZ + 0.52,
    0,
    0,
    -stairAngle,
  );
  for (let p = 0; p <= 5; p++) {
    const f = p / 5;
    permBatch.addBox(
      0.08,
      0.96,
      0.08,
      materials.houseTimberDark,
      stairStartX - f * stairTotalRun,
      floorY + f * stairTotalRise + 0.48,
      stairZ + 0.52,
    );
  }

  // Lobby hanging brass lantern + 2 warm shadowless PointLights (reception + glowing hearth!)
  addHangingLanternToBatch(permBatch, materials, -2.15, floor1TopY, 1.85, 0.56);

  const lobbyLight = new THREE.PointLight(0xffb95c, 12.5, 13.0, 2);
  lobbyLight.position.set(-1.6, floorY + 2.65, 1.25);
  lobbyLight.castShadow = false;
  permanentShell.add(lobbyLight);

  const hearthLight = new THREE.PointLight(0xff7e30, 11.5, 10.5, 2);
  hearthLight.position.set(hx, floorY + 0.95, hz + 0.95);
  hearthLight.castShadow = false;
  permanentShell.add(hearthLight);

  // =========================================================================
  // 3. PASS 5.2 GROUND-FLOOR ROOM 101 (`HERO_INN_ROOM_101`, East Half: x ∈ [+0.15, +5.52], y = 0.42m)
  //    Wide 1.35m Flat-Threshold Doorway -> ZERO stairs so Kaze rolls cleanly straight inside!
  // =========================================================================
  const room101Group = new THREE.Group();
  room101Group.name = 'HERO_INN_ROOM_101';
  room101Group.userData = {
    floorLevel: 1,
    floorY,
    doorWidthM: ROOM101_DOOR_SPEC.clearWidthM,
    carvedOpeningWidthM: ROOM101_DOOR_SPEC.carvedWidthM,
    jambThicknessM: ROOM101_DOOR_SPEC.jambThicknessM,
    doorLeafWidthM: ROOM101_DOOR_SPEC.leafWidthM,
    flatThreshold: true,
  };
  permanentShell.add(room101Group);

  // Carved 1F Partition Wall at x = +0.15 separating Reception Lobby from Ground-Floor Room 101
  const partX = 0.15;
  const r101DoorZ0 = ROOM101_DOOR_SPEC.carvedZ0; // 0.56m
  const r101DoorZ1 = ROOM101_DOOR_SPEC.carvedZ1; // 2.09m -> 1.53m carved opening; exact 1.35m clear between two 0.09m jambs!
  const r101JambT = ROOM101_DOOR_SPEC.jambThicknessM; // 0.09m
  const r101DoorH = 2.34;
  const r101PartGeo = buildCarvedWallGeometry(D - wallT * 1.6, floor1TopY - floorY, 0.20, [
    // Remember rotateY(+PI/2) maps local +X -> -Z, so local x in [-r101DoorZ1, -r101DoorZ0] maps to world z in [r101DoorZ0, r101DoorZ1]!
    { x0: -r101DoorZ1, x1: -r101DoorZ0, y0: 0, y1: r101DoorH },
  ]);
  r101PartGeo.rotateY(Math.PI * 0.5);
  permBatch.add(r101PartGeo, materials.innPlasterInterior, composeMatrix(partX + 0.10, floorY, 0), true, true);
  r101PartGeo.dispose();

  // Room 101 doorway oak casing & lintel (strictly flush flat floor threshold, ZERO lip!)
  permBatch.addBox(0.24, r101DoorH, r101JambT, materials.houseTimberDark, partX, floorY + r101DoorH * 0.5, r101DoorZ0 + r101JambT * 0.5);
  permBatch.addBox(0.24, r101DoorH, r101JambT, materials.houseTimberDark, partX, floorY + r101DoorH * 0.5, r101DoorZ1 - r101JambT * 0.5);
  permBatch.addBox(0.26, 0.14, 1.72, materials.houseTimberDark, partX, floorY + r101DoorH + 0.05, (r101DoorZ0 + r101DoorZ1) * 0.5);

  // Brass "ROOM 101" plaque mounted on Reception Lobby side above the 1.35m doorway
  const plaqueTex = makePaintedSignTexture('ROOM 101', '', '#4a391e', '#dfb768', '#f8e6ba');
  disposableTextures.push(plaqueTex);
  const plaqueMat = new THREE.MeshStandardMaterial({ map: plaqueTex, roughness: 0.36, metalness: 0.72 });
  disposableMats.push(plaqueMat);
  const plaqueMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.03, 0.22, 0.56),
    [
      materials.innKeyBrass,
      plaqueMat,
      materials.innKeyBrass,
      materials.innKeyBrass,
      materials.innKeyBrass,
      materials.innKeyBrass,
    ],
  );
  plaqueMesh.position.set(partX - 0.12, floorY + r101DoorH + 0.26, (r101DoorZ0 + r101DoorZ1) * 0.5);
  room101Group.add(plaqueMesh);

  // INTERACTIVE TOGGLEABLE 1.33m WIDE WOODEN ROOM 101 DOOR (`HERO_INN_ROOM101_DOOR_PIVOT`)
  // Clear jamb faces sit at z = 0.65m and z = 2.00m (exact 1.35m clear); pivot at z = 0.66m gives 10mm reveal on both sides!
  const room101DoorPivot = new THREE.Group();
  room101DoorPivot.name = 'HERO_INN_ROOM101_DOOR_PIVOT';
  room101DoorPivot.position.set(partX + 0.02, floorY, ROOM101_DOOR_SPEC.hingeZ);
  const r101DoorBatch = new MaterialBatcher();
  // Door leaf (1.33m wide) extends along +Z from hinge (0..+1.33m) when closed; swings cleanly inward (+X) into Room 101!
  r101DoorBatch.addRoundedBox(0.07, 2.28, ROOM101_DOOR_SPEC.leafWidthM, 0.015, materials.weatheredTimber, 0, 1.14, ROOM101_DOOR_SPEC.leafWidthM * 0.5);
  r101DoorBatch.addBox(0.098, 0.07, 0.80, materials.rustedIron, 0, 0.48, 0.40, 0, 0, 0, false, false);
  r101DoorBatch.addBox(0.098, 0.07, 0.80, materials.rustedIron, 0, 1.78, 0.40, 0, 0, 0, false, false);
  r101DoorBatch.add(knobGeo, materials.innKeyBrass, composeMatrix(0.06, 1.04, 1.18), false, false);
  r101DoorBatch.add(knobGeo, materials.innKeyBrass, composeMatrix(-0.06, 1.04, 1.18), false, false);
  knobGeo.dispose();
  r101DoorBatch.flushTo(room101DoorPivot, 'ROOM101_DOOR');
  room101Group.add(room101DoorPivot);

  // Woven Highland Rug on Ground-Floor Room 101 oak floorboards (leaves clear flat bike parking bay near doorway!)
  const rugTex = makeWovenRugTexture();
  disposableTextures.push(rugTex);
  const rugMat = new THREE.MeshStandardMaterial({ map: rugTex, roughness: 0.90, metalness: 0.0 });
  disposableMats.push(rugMat);
  const rugMesh = new THREE.Mesh(new THREE.BoxGeometry(2.75, 0.02, 2.05), rugMat);
  rugMesh.name = 'ROOM101_WOVEN_RUG';
  rugMesh.position.set(2.65, floorY + 0.012, 0.25);
  rugMesh.receiveShadow = true;
  room101Group.add(rugMesh);

  // Pino's Wooden Bed with Folded Wool Blanket & Pillow on Floor 1 (x = +3.85, z = -2.45, headboard North)
  const bedX = 3.85;
  const bedZ = -2.45;
  permBatch.addRoundedBox(1.56, 0.28, 2.18, 0.02, materials.barrelOak, bedX, floorY + 0.34, bedZ);
  for (const sx of [-0.74, 0.74]) {
    permBatch.addRoundedBox(0.11, 1.28, 0.11, 0.015, materials.houseTimberDark, bedX + sx, floorY + 0.64, bedZ - 1.06);
    permBatch.addRoundedBox(0.11, 0.82, 0.11, 0.015, materials.houseTimberDark, bedX + sx, floorY + 0.41, bedZ + 1.06);
  }
  permBatch.addRoundedBox(1.48, 0.74, 0.08, 0.02, materials.weatheredTimber, bedX, floorY + 0.82, bedZ - 1.06);
  permBatch.addRoundedBox(1.48, 0.42, 0.08, 0.02, materials.weatheredTimber, bedX, floorY + 0.56, bedZ + 1.06);
  permBatch.addRoundedBox(1.42, 0.24, 1.98, 0.05, linenMat, bedX, floorY + 0.56, bedZ);
  permBatch.addRoundedBox(1.46, 0.26, 1.32, 0.05, blanketMat, bedX, floorY + 0.59, bedZ + 0.32);
  permBatch.addRoundedBox(1.48, 0.11, 0.32, 0.04, blanketMat, bedX, floorY + 0.72, bedZ - 0.18);
  permBatch.addRoundedBox(0.86, 0.18, 0.44, 0.07, linenMat, bedX, floorY + 0.75, bedZ - 0.70, 0.12, 0, 0);

  // Bedside Table with Glowing Brass Oil Lamp + Loop-20 Bedside Teacup (`PROP_TEACUP`) on Floor 1 (x = +2.62, z = -3.35)
  const btX = 2.62;
  const btZ = -3.35;
  permBatch.addRoundedBox(0.58, 0.64, 0.52, 0.02, materials.barrelOak, btX, floorY + 0.32, btZ);
  permBatch.addRoundedBox(0.64, 0.06, 0.58, 0.015, materials.houseTimberDark, btX, floorY + 0.66, btZ);
  permBatch.addCylinder(0.08, 0.10, 0.08, 10, materials.innKeyBrass, btX, floorY + 0.73, btZ, 0, 0, 0, false, false);
  permBatch.addCylinder(0.055, 0.075, 0.22, 10, materials.lanternEmissive, btX, floorY + 0.87, btZ, 0, 0, 0, false, false);
  permBatch.addCylinder(0.035, 0.055, 0.06, 10, materials.innKeyBrass, btX, floorY + 1.00, btZ, 0, 0, 0, false, false);

  // =========================================================================
  // 3A. LOOP-20 ROOM 101 HORROR PROPS:
  //     - Bedside `PROP_TEACUP` with 2.0s concentric ripple shader (normal / stutter / stop)
  //     - South-East Window hinged slatted shutters (`ROOM101_SE_SHUTTER_ASSEMBLY`),
  //       cracking wooden latch (`PROP_SHUTTER_LATCH`), and exterior claw-scrape decal
  //     - 20 Pre-Validated Ground-Contact Mob Anchors (`ANCHOR_MOB_SQUARE_00..19`)
  // =========================================================================
  const teacupGroup = new THREE.Group();
  teacupGroup.name = 'PROP_TEACUP';
  teacupGroup.position.set(
    ROOM101_TEACUP_SPEC.localPos[0],
    ROOM101_TEACUP_SPEC.localPos[1],
    ROOM101_TEACUP_SPEC.localPos[2],
  );
  teacupGroup.userData.rippleMode = 'normal' as TeacupRippleMode;
  teacupGroup.userData.ripplePeriodSec = ROOM101_TEACUP_SPEC.ripplePeriodSec;

  const porcelainMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ebe5d8'),
    roughness: 0.20,
    metalness: 0.04,
  });
  disposableMats.push(porcelainMat);

  // Glazed porcelain saucer + teacup body + curved ear handle (merged cleanly into 1 mesh!)
  const cupBatch = new MaterialBatcher();
  const saucerPts = [
    new THREE.Vector2(0.004, 0.0),
    new THREE.Vector2(0.042, 0.0),
    new THREE.Vector2(0.072, 0.012),
    new THREE.Vector2(0.076, 0.016),
    new THREE.Vector2(0.046, 0.009),
    new THREE.Vector2(0.004, 0.007),
  ];
  const saucerGeo = new THREE.LatheGeometry(saucerPts, 18);
  cupBatch.add(saucerGeo, porcelainMat, undefined, true, true);
  saucerGeo.dispose();

  const cupPts = [
    new THREE.Vector2(0.004, 0.008),
    new THREE.Vector2(0.032, 0.010),
    new THREE.Vector2(0.046, 0.034),
    new THREE.Vector2(0.050, 0.082),
    new THREE.Vector2(0.046, 0.084),
    new THREE.Vector2(0.042, 0.038),
    new THREE.Vector2(0.028, 0.018),
    new THREE.Vector2(0.004, 0.016),
  ];
  const cupGeo = new THREE.LatheGeometry(cupPts, 18);
  cupBatch.add(cupGeo, porcelainMat, undefined, true, true);
  cupGeo.dispose();

  const handleGeo = new THREE.TorusGeometry(0.021, 0.0045, 6, 12, Math.PI * 1.15);
  cupBatch.add(handleGeo, porcelainMat, composeMatrix(0.050, 0.052, 0, 0, 0, -Math.PI * 0.56), false, false);
  handleGeo.dispose();
  cupBatch.flushTo(teacupGroup, 'PROP_TEACUP_PORCELAIN');

  // Tea surface with 2.0s concentric ripple shader supporting normal | stutter | stop!
  const teacupUniforms = {
    uRippleTime: { value: 0 },
    uRippleMode: { value: 0 }, // 0 = normal, 1 = stutter, 2 = stop
  };
  const teaLiquidMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#2c1608'),
    roughness: 0.09,
    metalness: 0.06,
    envMapIntensity: 1.15,
  });
  teaLiquidMat.customProgramCacheKey = () => 'room101_teacup_ripple_v1';
  teaLiquidMat.onBeforeCompile = (shader) => {
    shader.uniforms.uRippleTime = teacupUniforms.uRippleTime;
    shader.uniforms.uRippleMode = teacupUniforms.uRippleMode;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vTeaUv;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vTeaUv = uv;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uRippleTime;
        uniform float uRippleMode;
        varying vec2 vTeaUv;`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        vec2 teaRel = (vTeaUv - vec2(0.5)) * 2.0;
        float teaR = length(teaRel);
        float teaActive = step(uRippleMode, 1.5); // 0 when mode == 2 (stop)
        float isStutter = step(0.5, uRippleMode) * teaActive;
        // Exact 2.0s (0.5Hz) concentric ripple wave; stutter hitches phase on eerie freeze frames!
        float normPhase = fract(uRippleTime / 2.0);
        float stutterStep = floor(uRippleTime * 5.0) / 5.0;
        float stutterHitch = step(0.32, fract(uRippleTime * 0.75));
        float stutterPhase = fract(mix(stutterStep, uRippleTime, stutterHitch * 0.45) / 2.0);
        float rPhase = mix(normPhase, stutterPhase, isStutter);
        float ringWave = sin(teaR * 22.0 - rPhase * 6.2831853 * 2.0) * exp(-teaR * 1.45);
        float ringPulse = (0.35 + 0.65 * sin(rPhase * 3.14159265)) * mix(1.0, 0.45 + 0.85 * stutterHitch, isStutter);
        vec2 radialDir = teaR > 0.001 ? teaRel / teaR : vec2(0.0);
        float amp = 0.24 * ringWave * ringPulse * teaActive;
        normal = normalize(normal + vec3(radialDir.x * amp, radialDir.y * amp, 0.0));`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        vec2 teaRelE = (vTeaUv - vec2(0.5)) * 2.0;
        float teaRE = length(teaRelE);
        float teaActiveE = step(uRippleMode, 1.5);
        float isStutterE = step(0.5, uRippleMode) * teaActiveE;
        float normPhaseE = fract(uRippleTime / 2.0);
        float stutterStepE = floor(uRippleTime * 5.0) / 5.0;
        float stutterHitchE = step(0.32, fract(uRippleTime * 0.75));
        float rPhaseE = mix(normPhaseE, fract(mix(stutterStepE, uRippleTime, stutterHitchE * 0.45) / 2.0), isStutterE);
        float crest = smoothstep(0.65, 0.98, sin(teaRE * 22.0 - rPhaseE * 6.2831853 * 2.0)) * exp(-teaRE * 1.35) * teaActiveE;
        totalEmissiveRadiance += vec3(0.45, 0.26, 0.09) * crest * (0.28 + 0.22 * isStutterE);`,
      );
  };
  disposableMats.push(teaLiquidMat);

  const teaDiscGeo = new THREE.CircleGeometry(0.043, 24);
  teaDiscGeo.rotateX(-Math.PI * 0.5);
  const teaDisc = new THREE.Mesh(teaDiscGeo, teaLiquidMat);
  teaDisc.name = 'PROP_TEACUP_LIQUID';
  teaDisc.position.y = 0.072;
  teacupGroup.add(teaDisc);
  room101Group.add(teacupGroup);

  // South-East Window Interactive Slatted Shutters (`ROOM101_SE_SHUTTER_ASSEMBLY`),
  // Cracking Wooden Latch (`PROP_SHUTTER_LATCH`), and Exterior Claw-Scrape Decal!
  // Locked strictly to [1.15m, 2.05m] above exterior street height (center 1.60m, height 0.90m)!
  const seWinX = 4.20;
  const seWinY = ROOM101_SE_SHUTTER_OPENING.centerY;
  const seWinW = ROOM101_SE_SHUTTER_OPENING.widthM;
  const seWinH = ROOM101_SE_SHUTTER_OPENING.heightM;
  const seShutterRoot = new THREE.Group();
  seShutterRoot.name = 'ROOM101_SE_SHUTTER_ASSEMBLY';
  seShutterRoot.position.set(seWinX, seWinY, hd + 0.05);
  seShutterRoot.userData.openingMinY = ROOM101_SE_SHUTTER_OPENING.minY;
  seShutterRoot.userData.openingMaxY = ROOM101_SE_SHUTTER_OPENING.maxY;
  permanentShell.add(seShutterRoot);

  const buildSlattedShutterLeaf = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.name = side < 0 ? 'ROOM101_SE_SHUTTER_L' : 'ROOM101_SE_SHUTTER_R';
    pivot.position.set(side * (seWinW * 0.5), 0, 0);
    const leafW = seWinW * 0.5;
    const leafH = seWinH - 0.04;
    const cx = -side * (leafW * 0.5); // Extends inward toward meeting seam when closed (rotation.y = 0)

    const b = new MaterialBatcher();
    // Outer oak stiles & rails (strictly positive-scale geometry!)
    b.addRoundedBox(0.085, leafH, 0.052, 0.008, materials.shutterWood, cx - leafW * 0.5 + 0.042, 0, 0);
    b.addRoundedBox(0.085, leafH, 0.052, 0.008, materials.shutterWood, cx + leafW * 0.5 - 0.042, 0, 0);
    b.addRoundedBox(leafW, 0.085, 0.052, 0.008, materials.shutterWood, cx, leafH * 0.5 - 0.042, 0);
    b.addRoundedBox(leafW, 0.085, 0.052, 0.008, materials.shutterWood, cx, -leafH * 0.5 + 0.042, 0);

    // 6 Angled louvered wooden slats so moonlight & mob silhouettes peek through cleanly!
    const slatW = leafW - 0.16;
    for (const sy of [-0.28, -0.17, -0.06, 0.06, 0.17, 0.28]) {
      b.addBox(slatW, 0.068, 0.020, materials.weatheredTimber, cx, sy, 0.004, 0.42, 0, 0);
    }
    // Forged iron strap hinges
    for (const hy of [-0.27, 0.27]) {
      b.addBox(0.32, 0.052, 0.072, materials.castIronDark, -side * 0.16, hy, 0.015, 0, 0, 0, false, false);
    }
    b.flushTo(pivot, side < 0 ? 'ROOM101_SE_SHUTTER_L_MESH' : 'ROOM101_SE_SHUTTER_R_MESH');
    return pivot;
  };

  const seShutterLeft = buildSlattedShutterLeaf(-1);
  const seShutterRight = buildSlattedShutterLeaf(1);
  seShutterRoot.add(seShutterLeft, seShutterRight);

  // Separate Cracking / Splintering Wooden Latch (`PROP_SHUTTER_LATCH`) positioned at lower rail (-0.24m -> 1.36m world Y)
  // so cracking the shutter leaves open at setShutterProgress(0.35, 0) keeps the ~1.55m eye-to-eye sightline 100% clear!
  const shutterLatchGroup = new THREE.Group();
  shutterLatchGroup.name = 'PROP_SHUTTER_LATCH';
  shutterLatchGroup.position.set(0, -0.24, 0.055);
  seShutterRoot.add(shutterLatchGroup);

  const latchLeftHalf = new THREE.Group();
  latchLeftHalf.name = 'SHUTTER_LATCH_LEFT';
  latchLeftHalf.position.set(-0.22, 0, 0);
  const latchLBar = new THREE.Mesh(
    new RoundedBoxGeometry(0.24, 0.075, 0.045, 1, 0.008),
    materials.weatheredTimber,
  );
  latchLBar.position.set(0.11, 0, 0);
  latchLBar.castShadow = true;
  const latchLStaple = new THREE.Mesh(
    new THREE.BoxGeometry(0.055, 0.11, 0.075),
    materials.castIronDark,
  );
  latchLStaple.position.set(0.02, 0, -0.008);
  latchLeftHalf.add(latchLBar, latchLStaple);
  shutterLatchGroup.add(latchLeftHalf);

  const latchRightHalf = new THREE.Group();
  latchRightHalf.name = 'SHUTTER_LATCH_RIGHT';
  latchRightHalf.position.set(0.22, 0, 0);
  const latchRBar = new THREE.Mesh(
    new RoundedBoxGeometry(0.24, 0.075, 0.045, 1, 0.008),
    materials.weatheredTimber,
  );
  latchRBar.position.set(-0.11, 0, 0);
  latchRBar.castShadow = true;
  const latchRStaple = new THREE.Mesh(
    new THREE.BoxGeometry(0.055, 0.11, 0.075),
    materials.castIronDark,
  );
  latchRStaple.position.set(-0.02, 0, -0.008);
  latchRightHalf.add(latchRBar, latchRStaple);
  shutterLatchGroup.add(latchRightHalf);

  // Exterior Claw-Scrape Decal beneath & across the South-East window sill/masonry
  const clawScrapeTex = buildClawScrapeDecalTexture();
  disposableTextures.push(clawScrapeTex);
  const clawScrapeMat = new THREE.MeshStandardMaterial({
    map: clawScrapeTex,
    transparent: true,
    opacity: 0.90,
    roughness: 0.92,
    metalness: 0.0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  disposableMats.push(clawScrapeMat);
  const clawDecalMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.88, 1.18), clawScrapeMat);
  clawDecalMesh.name = 'ROOM101_CLAW_SCRAPES_DECAL';
  clawDecalMesh.position.set(seWinX, seWinY - 0.18, hd + 0.042);
  clawDecalMesh.receiveShadow = true;
  permanentShell.add(clawDecalMesh);

  // Locked v3 Room 101 interior/exterior story anchors (ANCHOR_KAZE_ROOM101, ANCHOR_PINO_SHUTTER_PEEK, ANCHOR_MAN_SHUTTER_OUTSIDE)
  const room101AnchorsGroup = new THREE.Group();
  room101AnchorsGroup.name = 'ROOM101_STORY_ANCHORS';
  const mobRingGeo = new THREE.RingGeometry(0.24, 0.34, 14);
  mobRingGeo.rotateX(-Math.PI * 0.5);
  const mobRingMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#d94646'),
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  disposableMats.push(mobRingMat);

  for (const rSpec of getRoom101AnchorSpecs()) {
    const anchor = new THREE.Group();
    anchor.name = rSpec.name;
    anchor.position.set(
      rSpec.position[0] - HERO_INN_LOT.x,
      rSpec.position[1],
      rSpec.position[2] - HERO_INN_LOT.z,
    );
    anchor.rotation.y = rSpec.yawRad;
    anchor.userData.faceTarget = rSpec.faceTarget;
    anchor.userData.surface = rSpec.surface;
    const ring = new THREE.Mesh(mobRingGeo, mobRingMat);
    ring.name = `${rSpec.name}_DEBUG_RING`;
    ring.position.y = 0.02;
    ring.visible = false;
    ring.userData.excludeFromGlbExport = true;
    ring.userData.isAnchorDebugHelper = true;
    anchor.add(ring);
    room101AnchorsGroup.add(anchor);
  }
  heroInnGroup.add(room101AnchorsGroup);

  // 20 Pre-Validated Ground-Contact Mob Anchors (`ANCHOR_MOB_SQUARE_00..19`) facing Room 101's SE Window
  const mobGridGroup = new THREE.Group();
  mobGridGroup.name = 'ANCHOR_MOB_SQUARE_GRID';
  for (const spec of getRoom101MobSquareAnchorSpecs()) {
    const mobAnchor = new THREE.Group();
    mobAnchor.name = spec.name;
    // Parented under heroInnGroup -> store local offset so world position equals exact spec.position!
    mobAnchor.position.set(
      spec.position[0] - HERO_INN_LOT.x,
      spec.position[1],
      spec.position[2] - HERO_INN_LOT.z,
    );
    mobAnchor.rotation.y = spec.yawRad;
    mobAnchor.userData.anchorRole = 'mob_square_crowd';
    mobAnchor.userData.mobIndex = spec.index;
    mobAnchor.userData.zone = spec.zone;
    mobAnchor.userData.blocksEscapeCorridor = spec.blocksEscapeCorridor;
    mobAnchor.userData.faceTarget = spec.faceTarget;
    mobAnchor.userData.surface = spec.surface;
    const ring = new THREE.Mesh(mobRingGeo, mobRingMat);
    ring.name = `${spec.name}_DEBUG_RING`;
    ring.position.y = 0.02;
    ring.visible = false;
    ring.userData.excludeFromGlbExport = true;
    ring.userData.isAnchorDebugHelper = true;
    mobAnchor.add(ring);
    mobGridGroup.add(mobAnchor);
  }
  heroInnGroup.add(mobGridGroup);

  // Pino's Travel Desk & Wooden Chair facing the Ground-Floor North Main Avenue Window (x = +1.32, z = -3.68)
  const tdX = 1.32;
  const tdZ = -3.68;
  permBatch.addRoundedBox(1.36, 0.08, 0.68, 0.015, materials.houseTimberDark, tdX, floorY + 0.76, tdZ);
  for (const sx of [-0.60, 0.60]) {
    for (const sz of [-0.26, 0.26]) {
      permBatch.addBox(0.08, 0.74, 0.08, materials.barrelOak, tdX + sx, floorY + 0.37, tdZ + sz);
    }
  }
  permBatch.addRoundedBox(0.38, 0.045, 0.28, 0.01, linenMat, tdX - 0.16, floorY + 0.82, tdZ + 0.02, 0, -0.14, 0, false, false);
  permBatch.addRoundedBox(0.36, 0.22, 0.22, 0.03, materials.weatheredTimber, tdX + 0.38, floorY + 0.90, tdZ - 0.04, 0, 0.24, 0, false, false);

  const chX = tdX - 0.05;
  const chZ = tdZ + 0.68;
  permBatch.addRoundedBox(0.48, 0.06, 0.46, 0.015, materials.barrelOak, chX, floorY + 0.46, chZ, 0, 0.18, 0);
  for (const sx of [-0.19, 0.19]) {
    for (const sz of [-0.18, 0.18]) {
      permBatch.addBox(0.055, 0.46, 0.055, materials.houseTimberDark, chX + sx, floorY + 0.23, chZ + sz);
    }
  }
  permBatch.addBox(0.055, 0.52, 0.055, materials.houseTimberDark, chX - 0.19, floorY + 0.74, chZ + 0.18);
  permBatch.addBox(0.055, 0.52, 0.055, materials.houseTimberDark, chX + 0.19, floorY + 0.74, chZ + 0.18);
  permBatch.addRoundedBox(0.46, 0.14, 0.05, 0.01, materials.barrelOak, chX, floorY + 0.92, chZ + 0.18);

  // Hanging brass lantern + warm bedside PointLight in Ground-Floor Room 101
  addHangingLanternToBatch(cutBatch, materials, 2.55, floor1TopY - 0.14, 0.45, 0.52);

  const room101Light = new THREE.PointLight(0xffb85e, 12.0, 12.0, 2);
  room101Light.position.set(btX - 0.1, floorY + 1.55, btZ + 0.6);
  room101Light.castShadow = false;
  room101Group.add(room101Light);

  // =========================================================================
  // 3B. 2ND-FLOOR UPSTAIRS LOFT DECK (West Loft in permBatch; East 2F Slab in cutBatch!)
  // =========================================================================
  // West 2F Loft Floor Slab (x = -5.56..+0.15, z = -2.95..+4.52) leaving stairwell open at North-West
  permBatch.addBox(5.71, 0.18, 7.48, materials.innFloorWood, -2.705, floor2Y - 0.09, 0.78, 0, 0, 0, true, true);
  // North-Center 2F Landing over Hearth (x = -2.05..+0.15, z = -4.52..-2.95)
  permBatch.addBox(2.20, 0.18, 1.58, materials.innFloorWood, -0.95, floor2Y - 0.09, -3.74, 0, 0, 0, true, true);
  // Stairwell safety balustrade along z = -2.95, x = -5.25..-2.05
  permBatch.addBox(3.25, 0.10, 0.10, materials.houseTimberDark, -3.65, floor2Y + 0.96, -2.98);
  for (let bx = -5.15; bx <= -2.10; bx += 0.60) {
    permBatch.addBox(0.06, 0.92, 0.06, materials.houseTimberDark, bx, floor2Y + 0.48, -2.98);
  }

  // East 2F Floor Slab (above Floor 1 Room 101) placed inside cutawayShell so toggling Inn Cutaway
  // exposes Ground-Floor Room 101 cleanly from above while Blender .glb exports the full 2F intact!
  cutBatch.addBox(5.42, 0.18, D - wallT * 1.6, materials.innFloorWood, 2.86, floor2Y - 0.09, 0, 0, 0, 0, true, true);

  // Exposed 2F Timber Ceiling Beams (placed inside cutawayShell so cutaway opens top view cleanly)
  for (const bz of [-3.4, -1.2, 1.0, 3.2]) {
    cutBatch.addBox(W - wallT * 1.5, 0.24, 0.22, materials.houseTimberDark, 0, floor2TopY - 0.14, bz, 0, 0, 0, false, true);
  }

  // Flush all permanent static batched geometry into permanentShell (~10 draw calls!)
  permBatch.flushTo(permanentShell, 'HERO_INN_PERM');

  // =========================================================================
  // 4. DUAL-FLOOR CUTAWAY SHELL (East 1F/2F Wall, East 2F Floor Deck, Front 2F Wall, Slate Roof & Chimney)
  //    SAFEGUARD #4: Tagged `userData.forceVisibleOnGlbExport = true` so Blender .glb
  //    ALWAYS exports the full closed roof + 2-floor interior intact!
  // =========================================================================
  const cutawayShell = new THREE.Group();
  cutawayShell.name = 'HERO_INN_CUTAWAY_SHELL';
  cutawayShell.userData.forceVisibleOnGlbExport = true;
  heroInnGroup.add(cutawayShell);

  // Upper portion of East (+X) 1F stone wall (y = 1.25..floor1TopY)
  const right1FUpperH = floor1TopY - 1.25;
  cutBatch.addBox(wallT, right1FUpperH, D - wallT * 2, materials.housePlinthStone, hw - wallT * 0.5, 1.25 + right1FUpperH * 0.5, 0);

  // Front (+Z) 2F Carved Half-Timbered Wall with Hallway Window & Twin Room 101 Inn Lane Windows!
  const front2FGeo = buildCarvedWallGeometry(W + 0.18, upperH, 0.36, [
    { x0: -4.55, x1: -3.15, y0: 0.85, y1: 2.35 }, // 2F West Hallway
    { x0: 0.72, x1: 2.12, y0: 0.85, y1: 2.35 },   // Room 101 Front Left (Inn Lane)
    { x0: 3.25, x1: 4.65, y0: 0.85, y1: 2.35 },   // Room 101 Front Right (Inn Lane)
  ]);
  cutBatch.add(front2FGeo, materials.facadeSwaps[0].wall, composeMatrix(0, floor1TopY, hd + 0.08));
  front2FGeo.dispose();

  // Front 2F interior warm plaster lining (carved around windows)
  const front2FIntGeo = buildCarvedWallGeometry(W - wallT * 1.4, upperH - 0.14, 0.06, [
    { x0: -4.55, x1: -3.15, y0: 0.71, y1: 2.21 },
    { x0: 0.72, x1: 2.12, y0: 0.71, y1: 2.21 },
    { x0: 3.25, x1: 4.65, y0: 0.71, y1: 2.21 },
  ]);
  cutBatch.add(front2FIntGeo, materials.innPlasterInterior, composeMatrix(0, floor2Y, hd - 0.30), false, true);
  front2FIntGeo.dispose();

  // Front 2F exposed timber beams & windows with animated shutters
  cutBatch.addBox(W + 0.28, 0.26, 0.44, materials.houseTimberDark, 0, floor1TopY + 0.08, hd + 0.04);
  for (const fx of [-5.85, -1.85, 0.05, 2.68, 5.85]) {
    cutBatch.addBox(0.22, upperH, 0.42, materials.houseTimberDark, fx, floor1TopY + upperH * 0.5, hd - 0.04);
  }
  addFramedWindowToBatch(cutBatch, materials, cutShutters, -3.85, floor1TopY + 1.60, hd + 0.08, 1.40, 1.50, 1, true);
  addFramedWindowToBatch(cutBatch, materials, cutShutters, 1.42, floor1TopY + 1.60, hd + 0.08, 1.40, 1.50, 1, true);
  addFramedWindowToBatch(cutBatch, materials, cutShutters, 3.95, floor1TopY + 1.60, hd + 0.08, 1.40, 1.50, 1, true);

  // East (+X) 2F Half-Timbered Wall + Interior Plaster + East Gable
  cutBatch.addBox(0.36, upperH, D + 0.16, materials.facadeSwaps[0].wall, hw - 0.18, floor1TopY + upperH * 0.5, 0);
  cutBatch.addBox(0.06, upperH - 0.14, D - wallT * 1.4, materials.innPlasterInterior, hw - 0.39, floor2Y + (upperH - 0.14) * 0.5, 0, 0, 0, 0, false, true);
  cutBatch.addBox(0.46, 0.24, D + 0.24, materials.houseTimberDark, hw - 0.18, floor1TopY + 0.08, 0);
  for (const rz of [-4.8, -1.6, 1.6, 4.8]) {
    cutBatch.addBox(0.42, upperH, 0.20, materials.houseTimberDark, hw - 0.18, floor1TopY + upperH * 0.5, rz);
  }
  cutBatch.add(gableGeo, materials.facadeSwaps[0].wall, composeMatrix(hw - 0.36, floor2TopY, 0));
  gableGeo.dispose();

  // Steep 40° Dark Slate Pitched Roof (materials.roofSlateDark -> upgraded by Poly Haven roof_slates_03!)
  const roofOverhangX = 0.65;
  const roofOverhangZ = 0.65;
  const roofRun = hd + roofOverhangZ;
  const roofRise = ridgeY - floor2TopY;
  const slopeLen = Math.hypot(roofRun, roofRise);
  const slopeAngle = Math.atan2(roofRise, roofRun);

  for (const side of [-1, 1]) {
    cutBatch.addBox(
      W + roofOverhangX * 2,
      0.24,
      slopeLen,
      materials.roofSlateDark,
      0,
      floor2TopY + roofRise * 0.5 + 0.08,
      side * (roofRun * 0.5),
      side * slopeAngle,
      0,
      0,
      true,
      true,
    );
    cutBatch.addCylinder(
      0.11,
      0.11,
      W + roofOverhangX * 2,
      8,
      materials.zincGutter,
      0,
      floor2TopY - 0.12,
      side * (hd + roofOverhangZ - 0.06),
      0,
      0,
      Math.PI * 0.5,
      false,
      false,
    );
  }

  // Slate Ridge Cap & Weathered Brick Chimney aligned over the East-North Hearth Flue!
  cutBatch.addRoundedBox(W + roofOverhangX * 2 + 0.1, 0.32, 0.36, 0.06, materials.roofSlateWeathered, 0, ridgeY + 0.14, 0);
  cutBatch.addRoundedBox(1.12, 3.25, 1.12, 0.04, materials.chimneyBrick, hx, ridgeY - 0.15, hz + 0.35);
  cutBatch.addRoundedBox(1.34, 0.24, 1.34, 0.03, materials.fortressStoneDark, hx, ridgeY + 1.54, hz + 0.35);

  cutBatch.flushTo(cutawayShell, 'HERO_INN_CUT');

  // =========================================================================
  // 5. WORKING ANIMATED SHUTTERS (2 TINY INSTANCED MESHES = 2 DRAW CALLS TOTAL!)
  // =========================================================================
  const unitShutterGeo = new RoundedBoxGeometry(1, 1, 1, 2, 0.14);
  const permShutterMesh = new THREE.InstancedMesh(
    unitShutterGeo,
    materials.shutterWood,
    Math.max(1, permShutters.length),
  );
  permShutterMesh.name = 'HERO_INN_SHUTTERS_PERMANENT';
  permShutterMesh.castShadow = true;
  permShutterMesh.receiveShadow = true;
  permanentShell.add(permShutterMesh);

  const cutShutterMesh = new THREE.InstancedMesh(
    unitShutterGeo,
    materials.shutterWood,
    Math.max(1, cutShutters.length),
  );
  cutShutterMesh.name = 'HERO_INN_SHUTTERS_CUTAWAY';
  cutShutterMesh.castShadow = true;
  cutShutterMesh.receiveShadow = true;
  cutawayShell.add(cutShutterMesh);

  // Initialize shutters open (daytime) & Room 101 door welcomingly open
  updateShutterInstancedMesh(permShutterMesh, permShutters, 0);
  updateShutterInstancedMesh(cutShutterMesh, cutShutters, 0);
  room101DoorPivot.rotation.y = 1.32;

  // Register solid footprint on HERO_INN_LOT (< 15.0m skyline cap)
  registerSolidFootprint({
    id: 'hero_inn_pass4',
    name: 'HERO_INN',
    box: new THREE.Box3(
      new THREE.Vector3(HERO_INN_LOT.x - hw, -0.4, HERO_INN_LOT.z - hd),
      new THREE.Vector3(HERO_INN_LOT.x + hw, ridgeY + 1.68, HERO_INN_LOT.z + hd),
    ),
    category: 'hero_inn',
    embedDepth: 0.4,
    allowWallContact: false,
    obb: {
      cx: HERO_INN_LOT.x,
      cz: HERO_INN_LOT.z,
      halfW: hw,
      halfD: hd,
      rotationY: HERO_INN_LOT.rotationY,
    },
    maxHeight: ridgeY + 1.68,
  });

  let teacupMode: TeacupRippleMode = 'normal';
  let latchCracked = false;
  let latchCrackAnim = 0; // 0 = latched closed, 1 = cracked splintered
  let seShutterOpenProgress = 0.0; // Deterministic 0..1 opening progress
  let seShutterExplicitMode = false;
  let seShutterBaseClosure = 0.92;

  const applySeShutterPose = (): void => {
    const e = latchCrackAnim * latchCrackAnim * (3 - 2 * latchCrackAnim);
    if (latchCracked || latchCrackAnim > 0.001) {
      latchLeftHalf.rotation.set(0.18 * e, -0.35 * e, -0.58 * e);
      latchLeftHalf.position.set(-0.22 - 0.06 * e, -0.05 * e, 0.04 * e);
      latchRightHalf.rotation.set(0.45 * e, 0.42 * e, 1.08 * e);
      latchRightHalf.position.set(0.22 + 0.10 * e, -0.56 * e, 0.09 * e);
    } else {
      latchLeftHalf.rotation.set(0, 0, 0);
      latchLeftHalf.position.set(-0.22, 0, 0);
      latchRightHalf.rotation.set(0, 0, 0);
      latchRightHalf.position.set(0.22, 0, 0);
    }

    let openAngle: number;
    if (seShutterExplicitMode) {
      // Deterministic v3 shutter progress: 0 = shut, 0.35 = cracked open (~0.23m center eye slit!), 1 = wide open
      openAngle = seShutterOpenProgress * 1.62;
    } else if (latchCracked || latchCrackAnim > 0.001) {
      openAngle = 0.22 + e * 1.42;
    } else {
      openAngle = (1 - seShutterBaseClosure) * 0.14;
    }
    seShutterLeft.rotation.y = -openAngle;
    seShutterRight.rotation.y = openAngle;

    shutterLatchGroup.userData.cracked = latchCracked || latchCrackAnim > 0.05;
    shutterLatchGroup.userData.crackProgress = Number(latchCrackAnim.toFixed(3));
    seShutterRoot.userData.openProgress = Number((openAngle / 1.62).toFixed(3));
  };
  applySeShutterPose();

  function setCutaway(enabled: boolean): void {
    cutawayShell.visible = !enabled;
  }

  function setRoom101DoorFactor(open01: number): void {
    const clamped = Math.max(0, Math.min(1, open01));
    room101DoorPivot.rotation.y = clamped * 1.34;
  }

  function setShutterClosure(closure01: number): void {
    seShutterExplicitMode = false;
    seShutterBaseClosure = Math.max(0, Math.min(1, closure01));
    updateShutterInstancedMesh(permShutterMesh, permShutters, closure01);
    updateShutterInstancedMesh(cutShutterMesh, cutShutters, closure01);
    applySeShutterPose();
  }

  function setShutterProgress(open0to1: number, latchSplinter0to1: number): void {
    seShutterExplicitMode = true;
    seShutterOpenProgress = Math.max(0, Math.min(1, open0to1));
    latchCrackAnim = Math.max(0, Math.min(1, latchSplinter0to1));
    latchCracked = latchCrackAnim > 0.001;
    applySeShutterPose();
  }

  function setTeacupRippleMode(mode: TeacupRippleMode): void {
    teacupMode = mode;
    teacupUniforms.uRippleMode.value =
      mode === 'normal' || mode === 'pulse' ? 0 : mode === 'stutter' ? 1 : 2;
    teacupGroup.userData.rippleMode = mode;
  }

  function setTeacupState(mode: TeacupRippleMode, timeSec = 0): void {
    setTeacupRippleMode(mode);
    teacupUniforms.uRippleTime.value = timeSec;
  }

  function crackRoom101Latch(): void {
    seShutterExplicitMode = false;
    latchCracked = true;
    latchCrackAnim = Math.max(latchCrackAnim, 0.02);
    applySeShutterPose();
  }

  function resetRoom101Latch(): void {
    seShutterExplicitMode = false;
    seShutterOpenProgress = 0;
    latchCracked = false;
    latchCrackAnim = 0;
    applySeShutterPose();
  }

  function update(dt: number, elapsedSec: number): void {
    teacupUniforms.uRippleTime.value = elapsedSec;
    if (!seShutterExplicitMode && latchCracked && latchCrackAnim < 1.0) {
      latchCrackAnim = Math.min(1.0, latchCrackAnim + Math.min(dt, 0.05) * 1.45);
      applySeShutterPose();
    }
  }

  function dispose(): void {
    unitShutterGeo.dispose();
    mobRingGeo.dispose();
    for (const tex of disposableTextures) tex.dispose();
    for (const mat of disposableMats) mat.dispose();
  }

  return {
    heroInnGroup,
    setCutaway,
    setRoom101DoorFactor,
    setShutterClosure,
    setShutterProgress,
    getShutterProgress: () => ({ open: seShutterOpenProgress, latchSplinter: latchCrackAnim }),
    setTeacupRippleMode,
    setTeacupState,
    getTeacupRippleMode: () => teacupMode,
    crackRoom101Latch,
    resetRoom101Latch,
    isRoom101LatchCracked: () => latchCracked,
    update,
    dispose,
  };
}
