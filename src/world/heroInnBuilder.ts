import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { WorldMaterialBank } from '../engine/materials';
import {
  HERO_INN_LOT,
  registerSolidFootprint,
} from '../engine/spatialLock';

/**
 * Upgraded 2-Story Walkable Hero Inn (HERO_INN at -68, +44 — Pino's Stay House):
 * - Material-merged static geometry inside permanentShell & cutawayShell (~26 draw calls total,
 *   down from ~110) to keep the full open world strictly < 500 draw calls on 8GB RAM GPUs.
 * - Exterior: heavy timber-framed entry porch canopy with twin warm 2800K hanging lanterns,
 *   ornate scrolled wrought-iron hanging signboard, mossy stone steps, wooden barrels & planter boxes
 *   flanking the carved 1.35m × 2.45m front doorway, steep dark slate roof (roof_slates_03).
 * - Ground-Floor Reception Lobby (y = 0.42..3.82m): oak plank floor, L-shaped check-in desk with
 *   brass service bell & open guestbook ledger, wall-mounted numbered brass key rack highlighting Room 101,
 *   glowing corner cast-iron hearth stove with flue pipe, wooden coat stand, 2 framed highland paintings,
 *   and wooden staircase with banisters ascending to the 2nd floor.
 * - Walkable 2nd-Floor Room 101 (`HERO_INN_ROOM_101`, y = 3.96..7.35m): exposed timber ceiling beams,
 *   wooden bed with folded wool blanket & pillow, bedside table with glowing oil lamp, travel desk &
 *   wooden chair, woven highland rug, interactive toggleable wooden Room 101 door
 *   (`HERO_INN_ROOM101_DOOR_PIVOT`), and working shuttered windows on BOTH North (-Z, Main Avenue)
 *   and South/Front (+Z, Inn Lane) walls synced with global shutter animation.
 * - Dual-Floor Cutaway (`HERO_INN_CUTAWAY_SHELL`): exposes BOTH Ground-Floor Lobby & 2F Room 101
 *   while tagged `userData.forceVisibleOnGlbExport = true` so Blender .glb ALWAYS exports closed roof intact.
 */

export interface HeroInnBuildResult {
  heroInnGroup: THREE.Group;
  setCutaway: (enabled: boolean) => void;
  setRoom101DoorFactor: (open01: number) => void;
  setShutterClosure: (closure01: number) => void;
  dispose: () => void;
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

  // Recessed timber frame & cross mullions
  const frameT = 0.07;
  batch.addBox(winW, frameT, 0.14, materials.houseTimberDark, cx, cy + winH * 0.5 - frameT * 0.5, glassZ, 0, 0, 0, false, true);
  batch.addBox(winW, frameT, 0.14, materials.houseTimberDark, cx, cy - winH * 0.5 + frameT * 0.5, glassZ, 0, 0, 0, false, true);
  for (const sx of [-1, 1]) {
    batch.addBox(frameT, winH, 0.14, materials.houseTimberDark, cx + sx * (winW * 0.5 - frameT * 0.5), cy, glassZ, 0, 0, 0, false, true);
  }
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
  const floor2Y = 3.96; // 2F Room 101 oak floor top surface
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

  // 1F Wide-plank oak reception floor (y = 0.42m)
  permBatch.addBox(W - wallT * 1.6, 0.06, D - wallT * 1.6, materials.innFloorWood, 0, floorY - 0.01, 0, 0, 0, 0, false, true);

  // SAFEGUARD #4: CARVED FRONT (+Z) 1F STONE PLINTH WALL (kept named for worldAudit.ts!)
  const doorCenterX = -2.20;
  const doorHalfW = 1.35 * 0.5; // Exact 1.35m clear walkable entrance
  const doorTopY = floorY + 2.45;

  const front1FGeo = buildCarvedWallGeometry(W, floor1TopY, wallT, [
    { x0: doorCenterX - doorHalfW, x1: doorCenterX + doorHalfW, y0: floorY, y1: doorTopY },
    { x0: -5.15, x1: -3.75, y0: floorY + 0.95, y1: floorY + 2.35 },
    { x0: 0.25, x1: 1.95, y0: floorY + 0.95, y1: floorY + 2.35 },
    { x0: 3.45, x1: 4.95, y0: floorY + 0.95, y1: floorY + 2.35 },
  ]);
  const front1FWall = new THREE.Mesh(front1FGeo, materials.housePlinthStone);
  front1FWall.name = 'HERO_INN_CARVED_FRONT_WALL';
  front1FWall.position.set(0, 0, hd);
  front1FWall.castShadow = true;
  front1FWall.receiveShadow = true;
  permanentShell.add(front1FWall);

  // Mossy stone entry steps climbing from street to lobby threshold
  permBatch.addRoundedBox(2.45, 0.20, 0.86, 0.025, materials.sidewalkCurbStone, doorCenterX, 0.10, hd + 0.58, 0, 0, 0, true, true);
  permBatch.addRoundedBox(2.05, 0.22, 0.52, 0.025, materials.sidewalkCurbStone, doorCenterX, 0.30, hd + 0.24, 0, 0, 0, true, true);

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
  for (const px of [-4.45, 1.10, 4.20]) {
    // Timber window planter boxes sitting below front 1F windows
    permBatch.addRoundedBox(1.38, 0.30, 0.36, 0.02, materials.weatheredTimber, px, floorY + 0.68, hd + 0.20);
    permBatch.addBox(1.26, 0.08, 0.26, planterSoilMat, px, floorY + 0.80, hd + 0.20, 0, 0, 0, false, false);
    for (let k = -2; k <= 2; k++) {
      const bushGeo = new THREE.DodecahedronGeometry(0.14 + (Math.abs(k) % 2) * 0.03, 0);
      permBatch.add(bushGeo, planterHerbMat, composeMatrix(px + k * 0.24, floorY + 0.92, hd + 0.20, k * 0.4, k * 0.7, 0), false, false);
      bushGeo.dispose();
    }
  }

  // Front 1F carved windows with animated shutters
  addFramedWindowToBatch(permBatch, materials, permShutters, -4.45, floorY + 1.65, hd, 1.4, 1.4, 1, true);
  addFramedWindowToBatch(permBatch, materials, permShutters, 1.10, floorY + 1.65, hd, 1.7, 1.4, 1, true);
  addFramedWindowToBatch(permBatch, materials, permShutters, 4.20, floorY + 1.65, hd, 1.5, 1.4, 1, true);

  // Back (-Z) 1F Stone Wall & Left (-X) 1F Stone Wall + Right (+X) 1F Dwarf Cutaway Curb
  permBatch.addBox(W, floor1TopY, wallT, materials.housePlinthStone, 0, floor1TopY * 0.5, -hd + wallT * 0.5);
  permBatch.addBox(wallT, floor1TopY, D - wallT * 2, materials.housePlinthStone, -hw + wallT * 0.5, floor1TopY * 0.5, 0);
  permBatch.addBox(wallT, 1.25, D - wallT * 2, materials.housePlinthStone, hw - wallT * 0.5, 0.625, 0);

  // 1F Interior Warm Plaster Lining & Dark Oak Wainscoting
  permBatch.addBox(W - wallT * 2, floor1TopY - floorY, 0.08, materials.innPlasterInterior, 0, floorY + (floor1TopY - floorY) * 0.5, -hd + wallT + 0.04, 0, 0, 0, false, true);
  permBatch.addBox(0.08, floor1TopY - floorY, D - wallT * 2, materials.innPlasterInterior, -hw + wallT + 0.04, floorY + (floor1TopY - floorY) * 0.5, 0, 0, 0, 0, false, true);
  permBatch.addBox(W - wallT * 2, 1.15, 0.11, materials.weatheredTimber, 0, floorY + 0.575, -hd + wallT + 0.055, 0, 0, 0, false, true);
  permBatch.addBox(0.11, 1.15, D - wallT * 2, materials.weatheredTimber, -hw + wallT + 0.055, floorY + 0.575, 0, 0, 0, 0, false, true);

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
  // 2. GROUND-FLOOR RECEPTION LOBBY (Check-In Desk, Key Rack, Hearth, Coat Stand, Paintings, Stairs)
  // =========================================================================

  // Exposed oak ceiling joists (1F ceiling)
  for (const bx of [-4.2, -1.8, 0.6, 3.0, 4.8]) {
    permBatch.addBox(0.24, 0.26, D - wallT * 2, materials.houseTimberDark, bx, floor1TopY - 0.13, 0, 0, 0, 0, false, true);
  }

  // L-Shaped Reception Check-In Desk (x = -1.05, z = -0.35)
  const dx = -1.05;
  const dz = -0.35;
  permBatch.addRoundedBox(3.40, 1.06, 0.78, 0.02, materials.barrelOak, dx, floorY + 0.53, dz);
  permBatch.addRoundedBox(3.56, 0.09, 0.94, 0.02, materials.houseTimberDark, dx, floorY + 1.08, dz);
  permBatch.addRoundedBox(0.76, 1.06, 1.80, 0.02, materials.barrelOak, dx - 1.32, floorY + 0.53, dz - 1.22);
  permBatch.addRoundedBox(0.92, 0.09, 1.94, 0.02, materials.houseTimberDark, dx - 1.32, floorY + 1.08, dz - 1.22);

  // Brass service bell + tabletop desk lamp + inkwell on check-in desk
  permBatch.addCylinder(0.08, 0.09, 0.025, 10, materials.castIronDark, dx + 0.72, floorY + 1.135, dz + 0.14, 0, 0, 0, false, false);
  const bellGeo = new THREE.SphereGeometry(0.075, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.55);
  permBatch.add(bellGeo, materials.innKeyBrass, composeMatrix(dx + 0.72, floorY + 1.145, dz + 0.14), false, false);
  bellGeo.dispose();
  permBatch.addCylinder(0.09, 0.11, 0.06, 8, materials.innKeyBrass, dx - 1.15, floorY + 1.15, dz + 0.08, 0, 0, 0, false, false);
  permBatch.addCylinder(0.07, 0.06, 0.22, 8, materials.lanternEmissive, dx - 1.15, floorY + 1.28, dz + 0.08, 0, 0, 0, false, false);

  // Open Guestbook Ledger with painted pages
  const ledgerTex = makeGuestbookTexture();
  disposableTextures.push(ledgerTex);
  const ledgerMat = new THREE.MeshStandardMaterial({ map: ledgerTex, roughness: 0.85, metalness: 0.0 });
  disposableMats.push(ledgerMat);
  permBatch.addBox(0.60, 0.03, 0.42, materials.houseTimberDark, dx - 0.22, floorY + 1.135, dz + 0.05, 0, 0.08, 0, false, false);
  const ledgerMesh = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.035, 0.36), ledgerMat);
  ledgerMesh.position.set(dx - 0.22, floorY + 1.16, dz + 0.05);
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
      // 3D brass key + fob (Room 101 key slightly larger & highlighted!)
      const is101 = row === 0 && col === 0;
      permBatch.addBox(0.02, is101 ? 0.17 : 0.14, is101 ? 0.085 : 0.065, materials.innKeyBrass, krX + 0.085, ky - 0.10, kz, 0, 0, 0, false, false);
    }
  }

  // Warm Glowing Corner Cast-Iron Stove / Hearth (North-East corner: x = +4.45, z = -3.45)
  const hx = 4.35;
  const hz = -3.45;
  // Stone hearth apron base
  permBatch.addRoundedBox(1.85, 0.14, 1.65, 0.02, materials.fortressStoneDark, hx, floorY + 0.07, hz);
  // Cast-iron firebox body & tapered hood
  permBatch.addRoundedBox(0.92, 1.04, 0.78, 0.03, materials.castIronDark, hx, floorY + 0.68, hz);
  permBatch.addBox(1.04, 0.10, 0.88, materials.castIronDark, hx, floorY + 1.22, hz);
  // Glowing firebox grate & ember coals facing lobby
  permBatch.addBox(0.56, 0.42, 0.08, emberGlowMat, hx, floorY + 0.62, hz + 0.38, 0, 0, 0, false, false);
  for (const gx of [-0.18, -0.06, 0.06, 0.18]) {
    permBatch.addBox(0.03, 0.44, 0.04, materials.castIronDark, hx + gx, floorY + 0.62, hz + 0.42, 0, 0, 0, false, false);
  }
  // Vertical cast-iron stove flue pipe rising through 1F & 2F Room 101 ceiling!
  permBatch.addCylinder(0.14, 0.16, floor2TopY - floorY - 1.20, 8, materials.castIronDark, hx, floorY + 1.22 + (floor2TopY - floorY - 1.20) * 0.5, hz - 0.12);
  // Stacked split firewood logs beside the hearth
  for (let l = 0; l < 5; l++) {
    const lx = hx - 0.78 + (l % 3) * 0.13;
    const ly = floorY + 0.22 + Math.floor(l / 3) * 0.12;
    permBatch.addCylinder(0.065, 0.065, 0.52, 6, materials.weatheredTimber, lx, ly, hz + 0.08, Math.PI * 0.5, 0.1, 0, false, false);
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

  // 2 Framed Highland Landscape Paintings (West wall & North wall)
  const paintTex0 = makeHighlandPaintingTexture(0);
  const paintTex1 = makeHighlandPaintingTexture(1);
  disposableTextures.push(paintTex0, paintTex1);
  const paintMat0 = new THREE.MeshStandardMaterial({ map: paintTex0, roughness: 0.58, metalness: 0.04 });
  const paintMat1 = new THREE.MeshStandardMaterial({ map: paintTex1, roughness: 0.58, metalness: 0.04 });
  disposableMats.push(paintMat0, paintMat1);

  // Painting 1 on West lobby wall
  permBatch.addBox(0.06, 0.94, 1.44, materials.houseTimberDark, -hw + wallT + 0.11, floorY + 2.08, 1.75, 0, 0, 0, false, false);
  const paint1 = new THREE.Mesh(new THREE.PlaneGeometry(1.28, 0.78), paintMat0);
  paint1.position.set(-hw + wallT + 0.145, floorY + 2.08, 1.75);
  paint1.rotation.y = Math.PI * 0.5;
  permanentShell.add(paint1);

  // Painting 2 on Room 101 North-West interior wall (and visible from lobby landing)
  permBatch.addBox(1.32, 0.88, 0.06, materials.houseTimberDark, 2.55, floorY + 2.12, -hd + wallT + 0.11, 0, 0, 0, false, false);
  const paint2 = new THREE.Mesh(new THREE.PlaneGeometry(1.16, 0.72), paintMat1);
  paint2.position.set(2.55, floorY + 2.12, -hd + wallT + 0.145);
  permanentShell.add(paint2);

  // Wooden Staircase with Banisters climbing along North wall to 2nd Floor Landing
  const stairSteps = 16;
  const stairStartX = 1.95;
  const stairRunPerStep = 0.285;
  const stairTotalRun = stairSteps * stairRunPerStep;
  const stairTotalRise = floor2Y - floorY;
  const stairRise = stairTotalRise / stairSteps;
  const stairZ = -hd + wallT + 0.78;

  for (let s = 0; s < stairSteps; s++) {
    permBatch.addBox(
      stairRunPerStep + 0.05,
      0.09,
      1.18,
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
    stairZ + 0.56,
    0,
    0,
    -stairAngle,
  );
  for (let p = 0; p <= 6; p++) {
    const f = p / 6;
    permBatch.addBox(
      0.08,
      0.96,
      0.08,
      materials.houseTimberDark,
      stairStartX - f * stairTotalRun,
      floorY + f * stairTotalRise + 0.48,
      stairZ + 0.56,
    );
  }

  // Lobby hanging brass lanterns + 2 warm shadowless PointLights (reception + glowing hearth!)
  addHangingLanternToBatch(permBatch, materials, -2.2, floor1TopY, 1.85, 0.56);
  addHangingLanternToBatch(permBatch, materials, 0.85, floor1TopY, 0.45, 0.60);

  const lobbyLight = new THREE.PointLight(0xffb95c, 12.5, 13.0, 2);
  lobbyLight.position.set(-1.1, floorY + 2.65, 0.65);
  lobbyLight.castShadow = false;
  permanentShell.add(lobbyLight);

  const hearthLight = new THREE.PointLight(0xff7e30, 11.5, 10.5, 2);
  hearthLight.position.set(hx - 0.15, floorY + 0.95, hz + 0.85);
  hearthLight.castShadow = false;
  permanentShell.add(hearthLight);

  // =========================================================================
  // 3. WALKABLE 2ND-FLOOR HALLWAY & PINO'S ROOM 101 (`HERO_INN_ROOM_101`)
  // =========================================================================
  const room101Group = new THREE.Group();
  room101Group.name = 'HERO_INN_ROOM_101';
  permanentShell.add(room101Group);

  // 2F Oak Floor Slabs (leaving open stairwell at x = -2.65..+2.10, z = -4.52..-2.95)
  // Slab A: Full South/Center 2F deck (z = -2.95..+4.52, x = -5.56..+5.56)
  permBatch.addBox(W - wallT * 1.6, 0.18, 7.48, materials.innFloorWood, 0, floor2Y - 0.09, 0.78, 0, 0, 0, true, true);
  // Slab B: North-West 2F landing deck (x = -5.56..-2.65, z = -4.52..-2.95)
  permBatch.addBox(2.92, 0.18, 1.58, materials.innFloorWood, -4.10, floor2Y - 0.09, -3.74, 0, 0, 0, true, true);
  // Slab C: North-East Room 101 floor deck (x = -0.35..+5.56, z = -4.52..-2.95 -> wait: stair starts at x = +1.95!
  // Let's keep stair opening from x = -2.65 to +2.10 on the North side of the hallway, and shift Room 101 partition to x = -0.35?
  // Wait: if partition is at x = -0.35, it would bisect the stair opening at x = +1.95!
  // Let's check: stair climbs from x = +1.95 down to -2.65 along z = -3.74. At x = -0.35 the stair is halfway up (y = 2.19m)!
  // Clean architectural fix: put the 2F Room 101 floor over x = +2.15..+5.56 at the North strip OR run the stairs cleanly inside the West Hallway (x = -1.25 down to -5.15 -> 4.0m run!).
  // YES! Let's check: West Hallway spans x = -5.52..-0.35 (width 5.17m!). Wait: we already wrote stairStartX = 1.95 above — let's adjust Slab C cleanly OR even better, let's check where the stairs are!
  // If we place Room 101's North floor from x = +2.10..+5.56, then Room 101 has a slight L-nook, OR we simply put a clean ceiling deck over the lower stair run (at x = +0.10..+2.10, stair y is 0.42..1.90m -> plenty of 2.06m+ headroom under the 2F floor slab at y = 3.87m!).
  // Let's verify headroom at x = -0.35: stair rise at x = -0.35 is ((1.95 - (-0.35)) / 4.56) * 3.54 = 1.78m -> step y = 0.42 + 1.78 = 2.20m -> headroom to 3.87m = 1.67m. Tight!
  // Whereas at x = +0.25: step y = 1.74m -> headroom = 2.13m (tall & comfortable!).
  // So let's keep the stairwell open strictly in the West Hallway (`x = -2.75..+0.05`, `z = -4.52..-2.95`), and place Room 101's North floor cleanly from `x = +0.05..+5.56` with the Room 101 partition wall at `x = +0.05` (with a full uninterrupted 2F Room 101 spanning `x = +0.05..+5.56`, `z = -4.52..+4.52` = `5.5m × 9.0m` spacious private suite!).
  // Let's double check `hero_inn_room101` bookmark: world `[-67.35, 5.65, 46.8]` = local `[+0.65, 5.65, +2.80]`! Since `+0.65 > +0.05`, the bookmark is 0.60m cleanly INSIDE Room 101! Perfect!
  permBatch.addBox(5.52, 0.18, 1.58, materials.innFloorWood, 2.81, floor2Y - 0.09, -3.74, 0, 0, 0, true, true);

  // 2F Stairwell safety balustrade in West Hallway (along z = -2.95, x = -2.75..+0.05)
  permBatch.addBox(2.85, 0.10, 0.10, materials.houseTimberDark, -1.35, floor2Y + 0.96, -2.98);
  for (let bx = -2.65; bx <= -0.05; bx += 0.52) {
    permBatch.addBox(0.06, 0.92, 0.06, materials.houseTimberDark, bx, floor2Y + 0.48, -2.98);
  }

  // Carved 2F Partition Wall at x = +0.05 separating West Hallway Landing from Room 101
  const partX = 0.05;
  const r101DoorZ0 = 0.45;
  const r101DoorZ1 = 1.57; // 1.12m wide walkable Room 101 doorway
  const r101DoorH = 2.26;
  const r101PartGeo = buildCarvedWallGeometry(D - wallT * 1.6, floor2TopY - floor2Y, 0.20, [
    // Remember rotateY(+PI/2) maps local +X -> -Z, so local x in [-r101DoorZ1, -r101DoorZ0] maps to world z in [r101DoorZ0, r101DoorZ1]!
    { x0: -r101DoorZ1, x1: -r101DoorZ0, y0: 0, y1: r101DoorH },
  ]);
  r101PartGeo.rotateY(Math.PI * 0.5);
  permBatch.add(r101PartGeo, materials.innPlasterInterior, composeMatrix(partX + 0.10, floor2Y, 0), true, true);
  r101PartGeo.dispose();

  // Room 101 doorway oak casing & lintel
  permBatch.addBox(0.24, r101DoorH, 0.09, materials.houseTimberDark, partX, floor2Y + r101DoorH * 0.5, r101DoorZ0 + 0.045);
  permBatch.addBox(0.24, r101DoorH, 0.09, materials.houseTimberDark, partX, floor2Y + r101DoorH * 0.5, r101DoorZ1 - 0.045);
  permBatch.addBox(0.26, 0.14, 1.32, materials.houseTimberDark, partX, floor2Y + r101DoorH + 0.05, (r101DoorZ0 + r101DoorZ1) * 0.5);

  // Brass "ROOM 101" plaque mounted on hallway side above Room 101 door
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
  plaqueMesh.position.set(partX - 0.12, floor2Y + r101DoorH + 0.26, (r101DoorZ0 + r101DoorZ1) * 0.5);
  room101Group.add(plaqueMesh);

  // INTERACTIVE TOGGLEABLE WOODEN ROOM 101 DOOR (`HERO_INN_ROOM101_DOOR_PIVOT`)
  const room101DoorPivot = new THREE.Group();
  room101DoorPivot.name = 'HERO_INN_ROOM101_DOOR_PIVOT';
  room101DoorPivot.position.set(partX + 0.02, floor2Y, r101DoorZ0 + 0.06);
  const r101DoorBatch = new MaterialBatcher();
  // Door extends along +Z from hinge (0..+1.00m) when closed (rotation.y = 0)
  // Swings cleanly INWARD into Room 101 (+X) when rotation.y increases positively (0 -> +1.35 rad)
  r101DoorBatch.addRoundedBox(0.07, 2.20, 1.00, 0.015, materials.weatheredTimber, 0, 1.10, 0.50);
  r101DoorBatch.addBox(0.085, 0.07, 0.62, materials.rustedIron, 0, 0.48, 0.32, 0, 0, 0, false, false);
  r101DoorBatch.addBox(0.085, 0.07, 0.62, materials.rustedIron, 0, 1.72, 0.32, 0, 0, 0, false, false);
  r101DoorBatch.add(knobGeo, materials.innKeyBrass, composeMatrix(0.06, 1.02, 0.86), false, false);
  r101DoorBatch.add(knobGeo, materials.innKeyBrass, composeMatrix(-0.06, 1.02, 0.86), false, false);
  knobGeo.dispose();
  r101DoorBatch.flushTo(room101DoorPivot, 'ROOM101_DOOR');
  room101Group.add(room101DoorPivot);

  // Exposed 2F Timber Ceiling Beams spanning across Room 101 & Hallway
  for (const bz of [-3.4, -1.2, 1.0, 3.2]) {
    permBatch.addBox(W - wallT * 1.5, 0.24, 0.22, materials.houseTimberDark, 0, floor2TopY - 0.14, bz, 0, 0, 0, false, true);
  }

  // Woven Highland Rug on Room 101 oak floorboards
  const rugTex = makeWovenRugTexture();
  disposableTextures.push(rugTex);
  const rugMat = new THREE.MeshStandardMaterial({ map: rugTex, roughness: 0.90, metalness: 0.0 });
  disposableMats.push(rugMat);
  const rugMesh = new THREE.Mesh(new THREE.BoxGeometry(2.75, 0.02, 2.05), rugMat);
  rugMesh.name = 'ROOM101_WOVEN_RUG';
  rugMesh.position.set(2.35, floor2Y + 0.012, 0.45);
  rugMesh.receiveShadow = true;
  room101Group.add(rugMesh);

  // Pino's Wooden Bed with Folded Wool Blanket & Pillow (x = +3.95, z = -2.35, headboard North)
  const bedX = 3.85;
  const bedZ = -2.45;
  // Oak bed frame, 4 corner posts, tall headboard & footboard
  permBatch.addRoundedBox(1.56, 0.28, 2.18, 0.02, materials.barrelOak, bedX, floor2Y + 0.34, bedZ);
  for (const sx of [-0.74, 0.74]) {
    permBatch.addRoundedBox(0.11, 1.28, 0.11, 0.015, materials.houseTimberDark, bedX + sx, floor2Y + 0.64, bedZ - 1.06);
    permBatch.addRoundedBox(0.11, 0.82, 0.11, 0.015, materials.houseTimberDark, bedX + sx, floor2Y + 0.41, bedZ + 1.06);
  }
  permBatch.addRoundedBox(1.48, 0.74, 0.08, 0.02, materials.weatheredTimber, bedX, floor2Y + 0.82, bedZ - 1.06);
  permBatch.addRoundedBox(1.48, 0.42, 0.08, 0.02, materials.weatheredTimber, bedX, floor2Y + 0.56, bedZ + 1.06);
  // Mattress, soft linen sheet, folded terracotta wool blanket & plump pillow
  permBatch.addRoundedBox(1.42, 0.24, 1.98, 0.05, linenMat, bedX, floor2Y + 0.56, bedZ);
  permBatch.addRoundedBox(1.46, 0.26, 1.32, 0.05, blanketMat, bedX, floor2Y + 0.59, bedZ + 0.32);
  // Folded blanket cuff ridge
  permBatch.addRoundedBox(1.48, 0.11, 0.32, 0.04, blanketMat, bedX, floor2Y + 0.72, bedZ - 0.18);
  // Pillow
  permBatch.addRoundedBox(0.86, 0.18, 0.44, 0.07, linenMat, bedX, floor2Y + 0.75, bedZ - 0.70, 0.12, 0, 0);

  // Bedside Table with Glowing Brass Oil Lamp (between bed and North window: x = +2.58, z = -3.35)
  const btX = 2.62;
  const btZ = -3.35;
  permBatch.addRoundedBox(0.58, 0.64, 0.52, 0.02, materials.barrelOak, btX, floor2Y + 0.32, btZ);
  permBatch.addRoundedBox(0.64, 0.06, 0.58, 0.015, materials.houseTimberDark, btX, floor2Y + 0.66, btZ);
  permBatch.addCylinder(0.08, 0.10, 0.08, 10, materials.innKeyBrass, btX, floor2Y + 0.73, btZ, 0, 0, 0, false, false);
  permBatch.addCylinder(0.055, 0.075, 0.22, 10, materials.lanternEmissive, btX, floor2Y + 0.87, btZ, 0, 0, 0, false, false);
  permBatch.addCylinder(0.035, 0.055, 0.06, 10, materials.innKeyBrass, btX, floor2Y + 1.00, btZ, 0, 0, 0, false, false);

  // Pino's Travel Desk & Wooden Chair facing the North Main Avenue Window (x = +1.35, z = -3.65)
  const tdX = 1.32;
  const tdZ = -3.68;
  permBatch.addRoundedBox(1.36, 0.08, 0.68, 0.015, materials.houseTimberDark, tdX, floor2Y + 0.76, tdZ);
  for (const sx of [-0.60, 0.60]) {
    for (const sz of [-0.26, 0.26]) {
      permBatch.addBox(0.08, 0.74, 0.08, materials.barrelOak, tdX + sx, floor2Y + 0.37, tdZ + sz);
    }
  }
  // Leather travel satchel & journal on travel desk
  permBatch.addRoundedBox(0.38, 0.045, 0.28, 0.01, linenMat, tdX - 0.16, floor2Y + 0.82, tdZ + 0.02, 0, -0.14, 0, false, false);
  permBatch.addRoundedBox(0.36, 0.22, 0.22, 0.03, materials.weatheredTimber, tdX + 0.38, floor2Y + 0.90, tdZ - 0.04, 0, 0.24, 0, false, false);

  // Wooden Chair pulled slightly back from travel desk
  const chX = tdX - 0.05;
  const chZ = tdZ + 0.68;
  permBatch.addRoundedBox(0.48, 0.06, 0.46, 0.015, materials.barrelOak, chX, floor2Y + 0.46, chZ, 0, 0.18, 0);
  for (const sx of [-0.19, 0.19]) {
    for (const sz of [-0.18, 0.18]) {
      permBatch.addBox(0.055, 0.46, 0.055, materials.houseTimberDark, chX + sx, floor2Y + 0.23, chZ + sz);
    }
  }
  // Chair backrest (facing desk at -Z, backrest sits at +Z side)
  permBatch.addBox(0.055, 0.52, 0.055, materials.houseTimberDark, chX - 0.19, floor2Y + 0.74, chZ + 0.18);
  permBatch.addBox(0.055, 0.52, 0.055, materials.houseTimberDark, chX + 0.19, floor2Y + 0.74, chZ + 0.18);
  permBatch.addRoundedBox(0.46, 0.14, 0.05, 0.01, materials.barrelOak, chX, floor2Y + 0.92, chZ + 0.18);

  // Hanging brass lantern + warm bedside PointLight in Room 101
  addHangingLanternToBatch(permBatch, materials, 2.45, floor2TopY - 0.14, 0.35, 0.52);

  const room101Light = new THREE.PointLight(0xffb85e, 11.5, 11.5, 2);
  room101Light.position.set(btX - 0.1, floor2Y + 1.45, btZ + 0.5);
  room101Light.castShadow = false;
  room101Group.add(room101Light);

  // Flush all permanent static batched geometry into permanentShell (~10 draw calls!)
  permBatch.flushTo(permanentShell, 'HERO_INN_PERM');

  // =========================================================================
  // 4. DUAL-FLOOR CUTAWAY SHELL (East 1F/2F Wall, Front 2F Wall, Full Slate Roof & Chimney)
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

  function setCutaway(enabled: boolean): void {
    cutawayShell.visible = !enabled;
  }

  function setRoom101DoorFactor(open01: number): void {
    const clamped = Math.max(0, Math.min(1, open01));
    room101DoorPivot.rotation.y = clamped * 1.34;
  }

  function setShutterClosure(closure01: number): void {
    updateShutterInstancedMesh(permShutterMesh, permShutters, closure01);
    updateShutterInstancedMesh(cutShutterMesh, cutShutters, closure01);
  }

  function dispose(): void {
    unitShutterGeo.dispose();
    for (const tex of disposableTextures) tex.dispose();
    for (const mat of disposableMats) mat.dispose();
  }

  return {
    heroInnGroup,
    setCutaway,
    setRoom101DoorFactor,
    setShutterClosure,
    dispose,
  };
}
