import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Sheet LD-102 — 5 Eight-Layer AAA Modular House Prefabs with REAL Carved Wall Openings.
 *
 * Strictly enforced architectural & depth-layer invariants:
 * - Standard floor heights: 1F Stone Plinth = 3.4m (embedDepth = 0.4m), 2F = 3.0m, 3F = 2.8m, 4F = 2.6m.
 * - Strict skyline cap: EVERY roofline and chimney cap is strictly < 15.0m.
 * - ZERO negative scaling (scale.x = -1 is NEVER used); all paired left/right shutters,
 *   dormer cheeks, roof slopes, and corbels use positive-scale rotated/offset geometry.
 * - REAL CARVED OPENINGS: Every wall face containing doors or windows is built via THREE.Shape
 *   with explicit rectangular/arched THREE.Path holes extruded 0.22m inward (NEVER a solid box
 *   spanning across openings!). Solid interior cores stop strictly at <= -0.225m behind the outer face.
 * - LOCKED OPENING LAYER ORDER (outside -> inside from outer wall face 0.00m):
 *     * Outer wall surface (with carved open hole): 0.00m (reveal runs 0.00m -> -0.22m)
 *     * Stone trim / sill / lintel / open shutters: +0.02m to +0.06m proud
 *     * Mullions & door battens: -0.14m inside cutout
 *     * Window glass / warm 1F glow / recessed wooden door leaf: -0.165m to -0.195m inside cutout
 *     * Closed Exterior Shell dark backing: -0.215m to -0.225m behind glass/door
 * - TYPE_E_ARCHWAY_BRIDGE piers sit flush OUTSIDE the 9.0m Main Avenue driving lane
 *   (inner pier faces at ±4.55m -> 9.1m clear lane width, 4.25m+ clear overhead height,
 *   outer abutment piers extend to ±7.25m cleanly wedged edge-to-edge between flanking rowhouses).
 */

export type HousePrefabType =
  | 'TYPE_A_SHOP_2F'
  | 'TYPE_B_TOWNHOUSE_3F'
  | 'TYPE_C_CORNER_3F'
  | 'TYPE_D_PERIMETER_4F'
  | 'TYPE_E_ARCHWAY_BRIDGE';

export interface ShutterMount {
  /** Hinge pivot in prefab-local space */
  x: number;
  y: number;
  z: number;
  /** Outward facade normal yaw (0 = +Z front, Math.PI = -Z back, etc.) */
  facadeYaw: number;
  /** Positive-scale left or right shutter panel */
  side: 'left' | 'right';
  width: number;
  height: number;
}

export interface DoorMount {
  /** Left-edge hinge pivot in prefab-local space (swings inward along -Z local) */
  x: number;
  y: number;
  z: number;
  /** Outward facade normal yaw */
  facadeYaw: number;
  width: number;
  height: number;
}

export interface MergedPrefabKit {
  type: HousePrefabType;
  width: number;
  depth: number;
  maxHeight: number;
  embedDepth: number;
  /** Merged geometry per shared/swappable material bucket */
  plinthStone: THREE.BufferGeometry | null;
  wallFacade: THREE.BufferGeometry | null;
  timberFrame: THREE.BufferGeometry | null;
  roofTile: THREE.BufferGeometry | null;
  windowGlass: THREE.BufferGeometry | null;
  windowGlassWarm: THREE.BufferGeometry | null;
  zincGutter: THREE.BufferGeometry | null;
  chimneyBrick: THREE.BufferGeometry | null;
  shutterMounts: ShutterMount[];
  doorMounts: DoorMount[];
}

interface BucketCollector {
  plinthStone: THREE.BufferGeometry[];
  wallFacade: THREE.BufferGeometry[];
  timberFrame: THREE.BufferGeometry[];
  roofTile: THREE.BufferGeometry[];
  windowGlass: THREE.BufferGeometry[];
  windowGlassWarm: THREE.BufferGeometry[];
  zincGutter: THREE.BufferGeometry[];
  chimneyBrick: THREE.BufferGeometry[];
  shutterMounts: ShutterMount[];
  doorMounts: DoorMount[];
}

interface RectWindowOpening {
  kind: 'rect';
  /** Horizontal offset along facade local X */
  cx: number;
  /** World/prefab Y center of opening */
  cy: number;
  w: number;
  h: number;
  withShutters: boolean;
  warmSpill?: boolean;
}

interface ArchedDoorOpening {
  kind: 'arch';
  /** Horizontal offset along facade local X */
  cx: number;
  /** Floor base Y (usually 0.0) */
  baseY: number;
  w: number;
  h: number;
}

type WallOpeningSpec = RectWindowOpening | ArchedDoorOpening;

const WALL_REVEAL_DEPTH = 0.22;

function createBuckets(): BucketCollector {
  return {
    plinthStone: [],
    wallFacade: [],
    timberFrame: [],
    roofTile: [],
    windowGlass: [],
    windowGlassWarm: [],
    zincGutter: [],
    chimneyBrick: [],
    shutterMounts: [],
    doorMounts: [],
  };
}

/**
 * Normalizes a geometry (non-indexed, position+normal+uv only) and applies positive-scale
 * translation/rotation so mergeGeometries never mismatches attributes or flips normals.
 */
function addGeo(
  bucket: THREE.BufferGeometry[],
  rawGeo: THREE.BufferGeometry,
  tx = 0,
  ty = 0,
  tz = 0,
  rx = 0,
  ry = 0,
  rz = 0,
): void {
  const g = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo.clone();
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) {
    const count = g.attributes.position.count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  // Strip any extra attributes (like tangent or uv1) so every bucket merges cleanly
  for (const attr of Object.keys(g.attributes)) {
    if (attr !== 'position' && attr !== 'normal' && attr !== 'uv') {
      g.deleteAttribute(attr);
    }
  }
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ'));
  m.compose(new THREE.Vector3(tx, ty, tz), q, new THREE.Vector3(1, 1, 1));
  g.applyMatrix4(m);
  bucket.push(g);
  rawGeo.dispose();
}

function mergeBucket(list: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (list.length === 0) return null;
  const merged = mergeGeometries(list, false);
  for (const g of list) g.dispose();
  if (!merged) return null;
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Remaps ExtrudeGeometry UVs onto normalized [0..1] wall coordinates so plaster/brick/stone
 * repeat cleanly and the 1F stone plinth bottom damp gradient aligns strictly with yBottom..yTop.
 */
function normalizeExtrudedWallUVs(
  geo: THREE.BufferGeometry,
  minX: number,
  width: number,
  minY: number,
  height: number,
  thickness: number,
): void {
  geo.computeVertexNormals();
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const nrm = geo.attributes.normal;
  const invW = 1 / Math.max(0.1, width);
  const invH = 1 / Math.max(0.1, height);

  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const nz = Math.abs(nrm.getZ(i));
    if (nz > 0.5) {
      uv.setXY(i, (px - minX) * invW, (py - minY) * invH);
    } else {
      const nx = Math.abs(nrm.getX(i));
      const u = nx > 0.5 ? (pz + thickness) * invW : (px - minX) * invW;
      const v = (py - minY) * invH;
      uv.setXY(i, u, v);
    }
  }
  uv.needsUpdate = true;
}

/**
 * Builds a REAL carved exterior wall slab via THREE.Shape + explicit THREE.Path holes,
 * extruded strictly inward from lz = 0.00m (outer wall face) to lz = -thickness (-0.22m).
 * Guarantees ZERO solid polygons ever span across recessed doors or windows!
 */
function addCarvedFacadeWall(
  bucket: THREE.BufferGeometry[],
  wallCenterX: number,
  wallCenterZ: number,
  facadeYaw: number,
  wallWidth: number,
  yBottom: number,
  yTop: number,
  openings: WallOpeningSpec[],
  thickness = WALL_REVEAL_DEPTH,
): void {
  const hw = wallWidth * 0.5;
  const shape = new THREE.Shape();
  // Outer CCW rectangle
  shape.moveTo(-hw, yBottom);
  shape.lineTo(hw, yBottom);
  shape.lineTo(hw, yTop);
  shape.lineTo(-hw, yTop);
  shape.closePath();

  for (const op of openings) {
    if (op.kind === 'rect') {
      const x0 = Math.max(-hw + 0.08, op.cx - op.w * 0.5);
      const x1 = Math.min(hw - 0.08, op.cx + op.w * 0.5);
      const y0 = Math.max(yBottom + 0.08, op.cy - op.h * 0.5);
      const y1 = Math.min(yTop - 0.08, op.cy + op.h * 0.5);
      if (x1 <= x0 + 0.05 || y1 <= y0 + 0.05) continue;
      const hole = new THREE.Path();
      // CW rectangular cutout
      hole.moveTo(x0, y0);
      hole.lineTo(x0, y1);
      hole.lineTo(x1, y1);
      hole.lineTo(x1, y0);
      hole.closePath();
      shape.holes.push(hole);
    } else {
      // CW arched door cutout (bottom at baseY + 0.08 sits strictly above yBottom = -0.40!)
      const halfW = op.w * 0.5;
      const x0 = Math.max(-hw + 0.08, op.cx - halfW);
      const x1 = Math.min(hw - 0.08, op.cx + halfW);
      const actualHalfW = (x1 - x0) * 0.5;
      const actualCx = (x0 + x1) * 0.5;
      const y0 = Math.max(yBottom + 0.08, op.baseY + 0.08);
      const crownY = Math.min(yTop - 0.12, op.baseY + op.h);
      const archR = Math.min(actualHalfW, 0.42);
      const springY = Math.max(y0 + 0.2, crownY - archR);

      const hole = new THREE.Path();
      hole.moveTo(actualCx - actualHalfW, y0);
      hole.lineTo(actualCx - actualHalfW, springY);
      hole.absellipse(actualCx, springY, actualHalfW, archR, Math.PI, 0, true, 0);
      hole.lineTo(actualCx + actualHalfW, y0);
      hole.closePath();
      shape.holes.push(hole);
    }
  }

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false,
    curveSegments: 10,
  });
  // Shift so outer face sits at strictly lz = 0.00m and inner backplane sits at lz = -thickness
  geo.translate(0, 0, -thickness);
  normalizeExtrudedWallUVs(geo, -hw, wallWidth, yBottom, yTop - yBottom, thickness);
  addGeo(bucket, geo, wallCenterX, 0, wallCenterZ, 0, facadeYaw, 0);
}

/**
 * Adds a physically recessed (0.22m) mullioned window INSIDE a carved opening.
 * Strict layer depths from outer wall face (0.00m):
 * - Stone sill / timber lintel / open shutters: +0.02m .. +0.06m proud
 * - Inner reveal trim casing: -0.02m .. -0.19m inside hole edges
 * - Mullion cross bars: -0.14m
 * - Window glass / warm 1F amber glow plane: -0.175m (front at -0.165m, back at -0.185m)
 * - Closed Exterior Shell dark backing: -0.215m
 */
function addRecessedWindow(
  b: BucketCollector,
  wallCenterX: number,
  wallCenterY: number,
  wallCenterZ: number,
  facadeYaw: number,
  winW: number,
  winH: number,
  withShutters: boolean,
  warmSpill = false,
): void {
  const cos = Math.cos(facadeYaw);
  const sin = Math.sin(facadeYaw);
  const toWorld = (lx: number, ly: number, lz: number): [number, number, number] => [
    wallCenterX + lx * cos + lz * sin,
    wallCenterY + ly,
    wallCenterZ - lx * sin + lz * cos,
  ];

  // 1. Closed Exterior Shell dark backing strictly at -0.215m behind glass
  {
    const [x, y, z] = toWorld(0, 0, -0.215);
    addGeo(b.windowGlass, new THREE.BoxGeometry(winW + 0.04, winH + 0.04, 0.015), x, y, z, 0, facadeYaw, 0);
  }

  // 2. Recessed window glass / warm 1F amber glow pane at -0.175m (front -0.165m, rear -0.185m)
  {
    const [x, y, z] = toWorld(0, 0, -0.175);
    const targetBucket = warmSpill ? b.windowGlassWarm : b.windowGlass;
    addGeo(targetBucket, new THREE.BoxGeometry(winW - 0.08, winH - 0.08, 0.02), x, y, z, 0, facadeYaw, 0);
  }

  // 3. Recessed timber cross mullions cleanly in front of glass at -0.142m
  {
    const [x, y, z] = toWorld(0, 0, -0.142);
    addGeo(b.timberFrame, new THREE.BoxGeometry(0.055, winH - 0.08, 0.036), x, y, z, 0, facadeYaw, 0);
    addGeo(b.timberFrame, new THREE.BoxGeometry(winW - 0.08, 0.055, 0.036), x, y + 0.12, z, 0, facadeYaw, 0);
  }

  // 4. Inner timber reveal casing jambs & head lining the carved 0.22m opening (-0.19m .. +0.02m)
  const casingT = 0.075;
  for (const side of [-1, 1]) {
    const [x, y, z] = toWorld(side * (winW * 0.5 - casingT * 0.5), 0, -0.085);
    addGeo(b.timberFrame, new THREE.BoxGeometry(casingT, winH, 0.21), x, y, z, 0, facadeYaw, 0);
  }
  {
    const [x, y, z] = toWorld(0, winH * 0.5 - casingT * 0.45, -0.095);
    addGeo(b.timberFrame, new THREE.BoxGeometry(winW, casingT * 0.9, 0.19), x, y, z, 0, facadeYaw, 0);
  }

  // 5. Protruding weathered stone sill at bottom (+0.06m proud of outer wall face)
  {
    const [x, y, z] = toWorld(0, -winH * 0.5 - 0.055, -0.07);
    addGeo(
      b.plinthStone,
      new RoundedBoxGeometry(winW + 0.22, 0.13, 0.26, 1, 0.022),
      x,
      y,
      z,
      0,
      facadeYaw,
      0,
    );
  }

  // 6. Protruding heavy timber lintel header at top (+0.05m proud of outer wall face)
  {
    const [x, y, z] = toWorld(0, winH * 0.5 + 0.075, -0.075);
    addGeo(
      b.timberFrame,
      new RoundedBoxGeometry(winW + 0.28, 0.17, 0.25, 1, 0.02),
      x,
      y,
      z,
      0,
      facadeYaw,
      0,
    );
  }

  // 7. Register rotatable left & right shutter hinge mounts (+0.035m proud, positive-scale!)
  if (withShutters) {
    const shW = winW * 0.48;
    const shH = winH - 0.04;
    const [lx, ly, lz] = toWorld(-winW * 0.5 - 0.01, 0, 0.035);
    const [rx, ry, rz] = toWorld(winW * 0.5 + 0.01, 0, 0.035);
    b.shutterMounts.push(
      { x: lx, y: ly, z: lz, facadeYaw, side: 'left', width: shW, height: shH },
      { x: rx, y: ry, z: rz, facadeYaw, side: 'right', width: shW, height: shH },
    );
  }
}

/**
 * Adds a physically recessed (0.22m) arched wooden door INSIDE a carved stone plinth opening.
 * Strict layer depths from outer wall face (0.00m):
 * - Stone surround jambs, radiating voussoirs & threshold step: +0.04m .. +0.06m proud (outside hole!)
 * - Recessed arched plank door leaf + iron strap hinges: -0.145m .. -0.19m inside cutout
 * - Closed Exterior Shell dark backing: -0.215m behind door leaf
 */
function addRecessedArchedDoor(
  b: BucketCollector,
  wallCenterX: number,
  baseY: number,
  wallCenterZ: number,
  facadeYaw: number,
  doorW: number,
  doorH: number,
): void {
  const cos = Math.cos(facadeYaw);
  const sin = Math.sin(facadeYaw);
  const toWorld = (lx: number, ly: number, lz: number): [number, number, number] => [
    wallCenterX + lx * cos + lz * sin,
    baseY + ly,
    wallCenterZ - lx * sin + lz * cos,
  ];

  const halfW = doorW * 0.5;
  const archR = Math.min(halfW, 0.42);
  const springY = doorH - archR;

  // 1. Deep matte dark timber entry vestibule (-0.20m .. -1.78m) so daytime open doors swing cleanly inward!
  const vestDepth = 1.58;
  const vestCenterZ = -0.20 - vestDepth * 0.5; // -0.99m
  const vestW = doorW + 0.16;
  const vestH = doorH + 0.10;
  // Back wall (-1.78m)
  {
    const [x, y, z] = toWorld(0, vestH * 0.5, -1.78);
    addGeo(b.timberFrame, new THREE.BoxGeometry(vestW + 0.12, vestH + 0.1, 0.08), x, y, z, 0, facadeYaw, 0);
  }
  // Left & right vestibule walls
  for (const s of [-1, 1]) {
    const [x, y, z] = toWorld(s * (vestW * 0.5), vestH * 0.5, vestCenterZ);
    addGeo(b.timberFrame, new THREE.BoxGeometry(0.08, vestH + 0.1, vestDepth), x, y, z, 0, facadeYaw, 0);
  }
  // Vestibule ceiling & dark timber floor
  {
    const [cx, cy, cz] = toWorld(0, vestH, vestCenterZ);
    addGeo(b.timberFrame, new THREE.BoxGeometry(vestW, 0.08, vestDepth), cx, cy, cz, 0, facadeYaw, 0);
    const [fx, fy, fz] = toWorld(0, 0.04, vestCenterZ);
    addGeo(b.timberFrame, new THREE.BoxGeometry(vestW, 0.08, vestDepth), fx, fy, fz, 0, facadeYaw, 0);
  }

  // 2. Register rotatable left-hinged arched door mount (-0.17m inside cutout; swings inward during daytime!)
  {
    const leafW = doorW - 0.08;
    const leafH = doorH - 0.09;
    const [hx, hy, hz] = toWorld(-halfW + 0.04, 0.08, -0.17);
    b.doorMounts.push({
      x: hx,
      y: hy,
      z: hz,
      facadeYaw,
      width: leafW,
      height: leafH,
    });
  }

  // 3. Recessed timber doorframe jambs lining the inner stone reveal (-0.19m .. -0.05m)
  for (const s of [-1, 1]) {
    const [x, y, z] = toWorld(s * (halfW - 0.04), (springY + 0.08) * 0.5, -0.11);
    addGeo(b.timberFrame, new THREE.BoxGeometry(0.08, springY - 0.08, 0.16), x, y, z, 0, facadeYaw, 0);
  }

  // 4. Dressed stone surround jambs strictly OUTSIDE hole edges (+0.05m proud)
  for (const s of [-1, 1]) {
    const [x, y, z] = toWorld(s * (halfW + 0.11), springY * 0.5, -0.06);
    addGeo(
      b.plinthStone,
      new RoundedBoxGeometry(0.24, springY, 0.22, 1, 0.03),
      x,
      y,
      z,
      0,
      facadeYaw,
      0,
    );
  }

  // 5. Radiating arched stone voussoir blocks framing strictly OUTSIDE the arched opening (+0.06m proud)
  const segs = 7;
  for (let i = 0; i < segs; i++) {
    const ang = ((i + 0.5) / segs) * Math.PI;
    const vx = Math.cos(ang) * (halfW + 0.11);
    const vy = springY + Math.sin(ang) * (archR + 0.11);
    const [x, y, z] = toWorld(vx, vy, -0.05);
    addGeo(
      b.plinthStone,
      new RoundedBoxGeometry(0.28, 0.26, 0.22, 1, 0.03),
      x,
      y,
      z,
      0,
      facadeYaw,
      ang - Math.PI * 0.5,
    );
  }

  // 6. Worn stone threshold step at base of doorway (+0.20m street-side projection)
  {
    const [x, y, z] = toWorld(0, 0.06, 0.04);
    addGeo(
      b.plinthStone,
      new RoundedBoxGeometry(doorW + 0.42, 0.15, 0.36, 1, 0.025),
      x,
      y,
      z,
      0,
      facadeYaw,
      0,
    );
  }
}

/**
 * Populates all windows & doors listed in openings[] on a carved facade face.
 */
function populateFacadeOpenings(
  b: BucketCollector,
  wallCenterX: number,
  wallCenterZ: number,
  facadeYaw: number,
  openings: WallOpeningSpec[],
): void {
  const cos = Math.cos(facadeYaw);
  const sin = Math.sin(facadeYaw);
  for (const op of openings) {
    const wx = wallCenterX + op.cx * cos;
    const wz = wallCenterZ - op.cx * sin;
    if (op.kind === 'rect') {
      addRecessedWindow(b, wx, op.cy, wz, facadeYaw, op.w, op.h, op.withShutters, op.warmSpill ?? false);
    } else {
      addRecessedArchedDoor(b, wx, op.baseY, wz, facadeYaw, op.w, op.h);
    }
  }
}

/**
 * Adds beveled corner stone quoins (RoundedBoxGeometry segments 1-2) up vertical corners.
 * Kept tightly flush (max +0.02m beyond wall X) so shoulder-to-shoulder rowhouses never clip.
 */
function addCornerQuoins(
  b: BucketCollector,
  halfW: number,
  halfD: number,
  yBottom: number,
  yTop: number,
  skipFrontLeftChamfer = false,
): void {
  const corners: Array<[number, number]> = [
    [-halfW, halfD],
    [halfW, halfD],
    [-halfW, -halfD],
    [halfW, -halfD],
  ];
  const stepH = 0.44;
  for (let cIdx = 0; cIdx < corners.length; cIdx++) {
    if (skipFrontLeftChamfer && cIdx === 0) continue;
    const [cx, cz] = corners[cIdx];
    const sx = Math.sign(cx);
    const sz = Math.sign(cz);
    let row = 0;
    for (let y = yBottom + 0.22; y < yTop - 0.12; y += stepH) {
      const longX = row % 2 === 0;
      const qw = longX ? 0.44 : 0.28;
      const qd = longX ? 0.28 : 0.44;
      addGeo(
        b.plinthStone,
        new RoundedBoxGeometry(qw, stepH - 0.04, qd, 1, 0.025),
        cx - sx * (qw * 0.5 - 0.02),
        y,
        cz - sz * (qd * 0.5 - 0.04),
      );
      row++;
    }
  }
}

/**
 * Adds protruding (+0.045m relief) half-timber framing (horizontal floor beams, vertical studs,
 * sill rails, diagonal X-braces) while strictly skipping any stud that would cross a window opening!
 */
function addHalfTimberWall(
  b: BucketCollector,
  cx: number,
  cz: number,
  facadeYaw: number,
  wallLen: number,
  floorYs: number[],
  withBraces: boolean,
  openings: WallOpeningSpec[] = [],
): void {
  const cos = Math.cos(facadeYaw);
  const sin = Math.sin(facadeYaw);
  const toWorld = (lx: number, ly: number, lz: number): [number, number, number] => [
    cx + lx * cos + lz * sin,
    ly,
    cz - lx * sin + lz * cos,
  ];
  const beamDepth = 0.09; // Projects +0.045m proud of wall surface
  const beamW = 0.15;

  // 1. Horizontal story beams at exact floor deck elevations (never cross windows!)
  for (const fy of floorYs) {
    const [x, y, z] = toWorld(0, fy, 0.025);
    addGeo(b.timberFrame, new THREE.BoxGeometry(wallLen + 0.04, 0.19, beamDepth), x, y, z, 0, facadeYaw, 0);
  }

  // Helper to check if a vertical stud at lx overlaps any opening in [y0, y1]
  const studHitsOpening = (lx: number, y0: number, y1: number): boolean => {
    for (const op of openings) {
      if (op.kind !== 'rect') continue;
      const oy0 = op.cy - op.h * 0.5 - 0.08;
      const oy1 = op.cy + op.h * 0.5 + 0.08;
      if (oy1 <= y0 || oy0 >= y1) continue;
      if (Math.abs(lx - op.cx) < op.w * 0.5 + 0.12) return true;
    }
    return false;
  };

  // 2. Vertical story studs (strictly clear of every carved window hole!)
  const bays = Math.max(2, Math.round(wallLen / 2.35));
  const bayW = wallLen / bays;
  for (let f = 0; f < floorYs.length - 1; f++) {
    const y0 = floorYs[f];
    const y1 = floorYs[f + 1];
    const storyH = y1 - y0;
    const midY = (y0 + y1) * 0.5;

    for (let i = 0; i <= bays; i++) {
      const lx = -wallLen * 0.5 + i * bayW;
      if (i > 0 && i < bays && studHitsOpening(lx, y0, y1)) continue;
      const [x, y, z] = toWorld(lx, midY, 0.025);
      addGeo(b.timberFrame, new THREE.BoxGeometry(beamW, storyH, beamDepth), x, y, z, 0, facadeYaw, 0);
    }

    // 3. Under-window sill rail strictly below window sills (y0 + 0.62m < window bottom ~y0 + 0.85m!)
    if (withBraces) {
      const railY = y0 + 0.62;
      const [rx, ry, rz] = toWorld(0, railY, 0.022);
      addGeo(b.timberFrame, new THREE.BoxGeometry(wallLen, 0.12, 0.08), rx, ry, rz, 0, facadeYaw, 0);

      // Diagonal timber X-braces strictly inside the spandrel band below window sills
      for (const edgeBay of [0, bays - 1]) {
        const bx = -wallLen * 0.5 + (edgeBay + 0.5) * bayW;
        const braceH = 0.54;
        const diagLen = Math.hypot(bayW * 0.84, braceH * 0.84);
        const angle = Math.atan2(braceH, bayW);
        const [dx, dy, dz] = toWorld(bx, y0 + braceH * 0.5 + 0.05, 0.02);
        addGeo(b.timberFrame, new THREE.BoxGeometry(diagLen, 0.1, 0.075), dx, dy, dz, 0, facadeYaw, angle);
        addGeo(b.timberFrame, new THREE.BoxGeometry(diagLen, 0.1, 0.075), dx, dy, dz, 0, facadeYaw, -angle);
      }
    }
  }
}

/**
 * Adds a carved attic dormer with a real rectangular opening (NEVER a solid box over the glass!).
 */
function addCarvedDormer(
  b: BucketCollector,
  cx: number,
  dormY: number,
  frontFaceZ: number,
  dormW = 1.65,
  dormH = 1.45,
): void {
  const winW = 0.84;
  const winH = 0.88;
  const y0 = dormY - dormH * 0.5;
  const y1 = dormY + dormH * 0.5;
  const wallT = 0.18;

  // 1. Carved front dormer wall (outer face strictly at frontFaceZ, hole carved through 0.18m depth)
  addCarvedFacadeWall(
    b.wallFacade,
    cx,
    frontFaceZ,
    0,
    dormW,
    y0,
    y1,
    [{ kind: 'rect', cx: 0, cy: dormY - 0.04, w: winW, h: winH, withShutters: false }],
    wallT,
  );
  // 2. Rear dormer cheek body stopping strictly behind the carved front opening (frontFaceZ - 0.20m)
  const rearDepth = 1.38;
  addGeo(
    b.wallFacade,
    new THREE.BoxGeometry(dormW, dormH, rearDepth),
    cx,
    dormY,
    frontFaceZ - wallT - 0.02 - rearDepth * 0.5,
  );
  // 3. Recessed dormer window glass (-0.14m), mullions (-0.11m), and proud sill/lintel (+0.04m)
  addGeo(b.windowGlass, new THREE.BoxGeometry(winW - 0.06, winH - 0.06, 0.02), cx, dormY - 0.04, frontFaceZ - 0.14);
  addGeo(b.timberFrame, new THREE.BoxGeometry(0.05, winH - 0.06, 0.035), cx, dormY - 0.04, frontFaceZ - 0.11);
  addGeo(b.timberFrame, new THREE.BoxGeometry(winW - 0.06, 0.05, 0.035), cx, dormY - 0.04, frontFaceZ - 0.11);
  addGeo(b.plinthStone, new RoundedBoxGeometry(winW + 0.18, 0.10, 0.20, 1, 0.02), cx, dormY - 0.04 - winH * 0.5 - 0.04, frontFaceZ - 0.05);
  addGeo(b.timberFrame, new RoundedBoxGeometry(winW + 0.22, 0.12, 0.20, 1, 0.02), cx, dormY - 0.04 + winH * 0.5 + 0.05, frontFaceZ - 0.05);

  // 4. Positive-scale pitched dormer roof cheeks (NO negative scale!)
  const dSlope = 1.24;
  const dPitch = 0.62;
  addGeo(b.roofTile, new THREE.BoxGeometry(dSlope, 0.12, 1.92), cx + 0.46, y1 + 0.24, frontFaceZ - 0.70, 0, 0, -dPitch);
  addGeo(b.roofTile, new THREE.BoxGeometry(dSlope, 0.12, 1.92), cx - 0.46, y1 + 0.24, frontFaceZ - 0.70, 0, 0, dPitch);
}

/**
 * Adds a 40° overhanging pitched roof, carved/solid triangular gable walls, diagonal timber corbels,
 * ridge cap, optional carved attic dormer, brick chimney, and zinc gutters/downspouts.
 * Strictly uses positive-scale geometry (zero negative mirroring!).
 */
function addPitchedRoofSystem(
  b: BucketCollector,
  w: number,
  d: number,
  eaveY: number,
  ridgeHeight: number,
  ridgeAlongX: boolean,
  withDormer: boolean,
  chimneyOffset: [number, number],
  chimneyCapHeight: number,
  frontGableWindow?: { cy: number; w: number; h: number },
): void {
  const eaveOverhang = 0.52;
  const sideOverhang = 0.14; // Tight side overhang so shoulder-to-shoulder rowhouse roofs never collide!
  const span = ridgeAlongX ? d : w;
  const runLen = ridgeAlongX ? w : d;
  const halfSpan = span * 0.5 + (ridgeAlongX ? eaveOverhang : sideOverhang);
  const slopeLen = Math.hypot(halfSpan, ridgeHeight);
  const pitchAngle = Math.atan2(ridgeHeight, halfSpan);
  const roofThick = 0.18;

  const slopeMidDist = halfSpan * 0.5;
  const slopeMidY = eaveY + ridgeHeight * 0.5;

  if (ridgeAlongX) {
    // Front (+Z) & Back (-Z) overhanging slopes; tight side overhang along X
    addGeo(b.roofTile, new THREE.BoxGeometry(runLen + sideOverhang * 2, roofThick, slopeLen), 0, slopeMidY, slopeMidDist, pitchAngle, 0, 0);
    addGeo(b.roofTile, new THREE.BoxGeometry(runLen + sideOverhang * 2, roofThick, slopeLen), 0, slopeMidY, -slopeMidDist, -pitchAngle, 0, 0);
    addGeo(b.roofTile, new RoundedBoxGeometry(runLen + sideOverhang * 2 + 0.06, 0.24, 0.28, 1, 0.04), 0, eaveY + ridgeHeight + 0.08, 0);
  } else {
    // Left (-X) & Right (+X) slopes; front (+Z) gable overhangs street cleanly
    addGeo(b.roofTile, new THREE.BoxGeometry(slopeLen, roofThick, runLen + eaveOverhang * 2), slopeMidDist, slopeMidY, 0, 0, 0, -pitchAngle);
    addGeo(b.roofTile, new THREE.BoxGeometry(slopeLen, roofThick, runLen + eaveOverhang * 2), -slopeMidDist, slopeMidY, 0, 0, 0, pitchAngle);
    addGeo(b.roofTile, new RoundedBoxGeometry(0.28, 0.24, runLen + eaveOverhang * 2 + 0.06, 1, 0.04), 0, eaveY + ridgeHeight + 0.08, 0);
  }

  // 2. Triangular gable end walls (with REAL carved attic window hole on front gable when specified!)
  const gableDepth = WALL_REVEAL_DEPTH;
  for (const endSign of [-1, 1]) {
    const gableShape = new THREE.Shape();
    gableShape.moveTo(-span * 0.5, 0);
    gableShape.lineTo(span * 0.5, 0);
    gableShape.lineTo(0, ridgeHeight);
    gableShape.closePath();

    const hasAtticWin = !ridgeAlongX && endSign === 1 && frontGableWindow !== undefined;
    if (hasAtticWin && frontGableWindow) {
      const aw = frontGableWindow.w;
      const ah = frontGableWindow.h;
      const localCy = frontGableWindow.cy - eaveY;
      const hole = new THREE.Path();
      hole.moveTo(-aw * 0.5, localCy - ah * 0.5);
      hole.lineTo(-aw * 0.5, localCy + ah * 0.5);
      hole.lineTo(aw * 0.5, localCy + ah * 0.5);
      hole.lineTo(aw * 0.5, localCy - ah * 0.5);
      hole.closePath();
      gableShape.holes.push(hole);
    }

    const gGeo = new THREE.ExtrudeGeometry(gableShape, {
      depth: gableDepth,
      bevelEnabled: false,
    });
    gGeo.translate(0, 0, -gableDepth);
    normalizeExtrudedWallUVs(gGeo, -span * 0.5, span, 0, ridgeHeight, gableDepth);

    if (ridgeAlongX) {
      const gx = endSign * (w * 0.5 - 0.02);
      const yaw = endSign > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      addGeo(b.wallFacade, gGeo, gx, eaveY, 0, 0, yaw, 0);
    } else {
      const gz = endSign * (d * 0.5 - 0.04);
      const yaw = endSign > 0 ? 0 : Math.PI;
      addGeo(b.wallFacade, gGeo, 0, eaveY, gz, 0, yaw, 0);
      if (hasAtticWin && frontGableWindow) {
        addRecessedWindow(b, 0, frontGableWindow.cy, gz, 0, frontGableWindow.w, frontGableWindow.h, false, false);
      }
    }
  }

  // 3. Carved diagonal timber eave corbel brackets & zinc rain gutters
  const corbelCount = Math.max(3, Math.floor(runLen / 2.2));
  for (const side of [-1, 1]) {
    for (let i = 0; i < corbelCount; i++) {
      const along = -runLen * 0.42 + (i / Math.max(1, corbelCount - 1)) * runLen * 0.84;
      if (ridgeAlongX) {
        addGeo(b.timberFrame, new THREE.BoxGeometry(0.16, 0.44, 0.16), along, eaveY - 0.22, side * (d * 0.5 + 0.14), side * 0.52, 0, 0);
      } else {
        addGeo(b.timberFrame, new THREE.BoxGeometry(0.16, 0.44, 0.16), side * (w * 0.5 + 0.05), eaveY - 0.22, along, 0, 0, -side * 0.52);
      }
    }

    if (ridgeAlongX) {
      const gutterZ = side * (d * 0.5 + eaveOverhang + 0.02);
      addGeo(b.zincGutter, new THREE.BoxGeometry(runLen + sideOverhang * 2, 0.11, 0.13), 0, eaveY - 0.08, gutterZ);
      const pipeH = eaveY;
      addGeo(b.zincGutter, new THREE.CylinderGeometry(0.052, 0.052, pipeH, 6), w * 0.5 - 0.08, pipeH * 0.5, side * (d * 0.5 + 0.08));
    } else {
      const gutterX = side * (w * 0.5 + sideOverhang + 0.02);
      addGeo(b.zincGutter, new THREE.BoxGeometry(0.13, 0.11, runLen + eaveOverhang * 2), gutterX, eaveY - 0.08, 0);
      const pipeH = eaveY;
      addGeo(b.zincGutter, new THREE.CylinderGeometry(0.052, 0.052, pipeH, 6), side * (w * 0.5 - 0.08), pipeH * 0.5, d * 0.5 + 0.08);
    }
  }

  // 4. Carved Attic Dormer Gable on ridgeAlongX roofs
  if (withDormer && ridgeAlongX) {
    addCarvedDormer(b, 0, eaveY + ridgeHeight * 0.44, d * 0.5 + 0.02, 1.65, 1.45);
  }

  // 5. Weathered Brick Chimney Stack with Twin Clay Chimney Pots (strictly <= chimneyCapHeight)
  const [chX, chZ] = chimneyOffset;
  const chBaseY = eaveY + ridgeHeight * 0.32;
  const chBodyTop = Math.min(chimneyCapHeight - 0.32, eaveY + ridgeHeight + 0.95);
  const chH = Math.max(1.2, chBodyTop - chBaseY);
  addGeo(b.chimneyBrick, new RoundedBoxGeometry(0.92, chH, 0.92, 1, 0.03), chX, chBaseY + chH * 0.5, chZ);
  addGeo(b.plinthStone, new RoundedBoxGeometry(1.08, 0.14, 1.08, 1, 0.02), chX, chBodyTop + 0.04, chZ);
  for (const potOffset of [-0.22, 0.22]) {
    addGeo(b.chimneyBrick, new THREE.CylinderGeometry(0.11, 0.14, 0.28, 7), chX + potOffset, chBodyTop + 0.22, chZ);
  }
}

/**
 * TYPE_A_SHOP_2F: 8.0m W x 8.0m D x 9.2m H (Main Ave & Market Square ground shops).
 */
function buildTypeAShop2F(): MergedPrefabKit {
  const b = createBuckets();
  const W = 8.0;
  const D = 8.0;
  const embed = 0.4;
  const y1F = 3.4;
  const y2F = 6.4;
  const ridgeH = 2.55;

  const plinthFrontZ = D * 0.5 + 0.06;
  const plinthBackZ = -D * 0.5 - 0.06;
  const plinthW = W + 0.02;

  // --- 1F Stone Plinth: Carved Front (+Z) Wall + Inset Solid Core behind -0.225m ---
  const front1FOpenings: WallOpeningSpec[] = [
    { kind: 'arch', cx: -2.15, baseY: 0, w: 1.55, h: 2.55 },
    { kind: 'rect', cx: 1.65, cy: 1.68, w: 2.55, h: 1.65, withShutters: true, warmSpill: true },
  ];
  addCarvedFacadeWall(b.plinthStone, 0, plinthFrontZ, 0, plinthW, -embed, y1F, front1FOpenings);
  populateFacadeOpenings(b, 0, plinthFrontZ, 0, front1FOpenings);

  // Solid 1F rear core stopping at -1.90m behind front face (giving room for 1.6m inward-swinging door vestibule!)
  // Side stone plinth cheek walls seal the left/right edges cleanly from core front to carved facade!
  const core1FMaxZ = plinthFrontZ - 1.90;
  const core1FD = core1FMaxZ - plinthBackZ;
  addGeo(b.plinthStone, new THREE.BoxGeometry(plinthW, y1F + embed, core1FD), 0, (y1F - embed) * 0.5, (core1FMaxZ + plinthBackZ) * 0.5);
  const sideRunD = (plinthFrontZ - WALL_REVEAL_DEPTH) - core1FMaxZ;
  for (const s of [-1, 1]) {
    addGeo(b.plinthStone, new THREE.BoxGeometry(0.24, y1F + embed, sideRunD + 0.04), s * (plinthW * 0.5 - 0.12), (y1F - embed) * 0.5, core1FMaxZ + sideRunD * 0.5);
  }

  // Top plinth stone belt molding (y = 3.24..3.44, strictly above all 1F openings!)
  addGeo(b.plinthStone, new RoundedBoxGeometry(W + 0.04, 0.2, D + 0.24, 1, 0.03), 0, y1F - 0.06, 0);

  // Corner stone quoins on 1F (tight along X so party walls never clip)
  addCornerQuoins(b, W * 0.5 + 0.01, plinthFrontZ, 0.0, y1F - 0.14);

  // --- 2F Upper Plaster/Brick: Carved Front (+Z) & Back (-Z) Walls + Inset Solid Core ---
  const upperFrontZ = D * 0.5 - 0.04;
  const upperW = W - 0.04;
  const front2FOpenings: WallOpeningSpec[] = [-2.0, 0.0, 2.0].map((wx) => ({
    kind: 'rect',
    cx: wx,
    cy: 4.95,
    w: 1.15,
    h: 1.38,
    withShutters: true,
  }));
  const back2FOpenings: WallOpeningSpec[] = [-1.8, 1.8].map((wx) => ({
    kind: 'rect',
    cx: wx,
    cy: 4.95,
    w: 1.15,
    h: 1.38,
    withShutters: true,
  }));

  addCarvedFacadeWall(b.wallFacade, 0, upperFrontZ, 0, upperW, y1F, y2F, front2FOpenings);
  populateFacadeOpenings(b, 0, upperFrontZ, 0, front2FOpenings);

  addCarvedFacadeWall(b.wallFacade, 0, -upperFrontZ, Math.PI, upperW, y1F, y2F, back2FOpenings);
  populateFacadeOpenings(b, 0, -upperFrontZ, Math.PI, back2FOpenings);

  // Inset 2F core stopping strictly 0.225m behind both Front and Back carved walls
  const core2FD = (upperFrontZ - WALL_REVEAL_DEPTH - 0.005) * 2;
  addGeo(b.wallFacade, new THREE.BoxGeometry(upperW, y2F - y1F, core2FD), 0, (y1F + y2F) * 0.5, 0);

  // Half-timber framing (studs automatically skip carved window openings!)
  addHalfTimberWall(b, 0, upperFrontZ, 0, upperW, [y1F + 0.05, y2F - 0.06], true, front2FOpenings);
  addHalfTimberWall(b, 0, -upperFrontZ, Math.PI, upperW, [y1F + 0.05, y2F - 0.06], true, back2FOpenings);
  addHalfTimberWall(b, upperW * 0.5, 0, Math.PI * 0.5, upperFrontZ * 2, [y1F + 0.05, y2F - 0.06], false);
  addHalfTimberWall(b, -upperW * 0.5, 0, -Math.PI * 0.5, upperFrontZ * 2, [y1F + 0.05, y2F - 0.06], false);

  // Front-facing Gable Roof with REAL carved front attic window opening
  addPitchedRoofSystem(b, W, D, y2F, ridgeH, false, false, [2.45, -1.85], 9.2, {
    cy: y2F + 1.05,
    w: 0.95,
    h: 1.05,
  });

  return {
    type: 'TYPE_A_SHOP_2F',
    width: W,
    depth: D,
    maxHeight: 9.2,
    embedDepth: embed,
    plinthStone: mergeBucket(b.plinthStone),
    wallFacade: mergeBucket(b.wallFacade),
    timberFrame: mergeBucket(b.timberFrame),
    roofTile: mergeBucket(b.roofTile),
    windowGlass: mergeBucket(b.windowGlass),
    windowGlassWarm: mergeBucket(b.windowGlassWarm),
    zincGutter: mergeBucket(b.zincGutter),
    chimneyBrick: mergeBucket(b.chimneyBrick),
    shutterMounts: b.shutterMounts,
    doorMounts: b.doorMounts,
  };
}

/**
 * TYPE_B_TOWNHOUSE_3F: 7.0m W x 9.0m D x 12.2m H (Dense rowhouse + carved dormer + chimney).
 */
function buildTypeBTownhouse3F(): MergedPrefabKit {
  const b = createBuckets();
  const W = 7.0;
  const D = 9.0;
  const embed = 0.4;
  const y1F = 3.4;
  const y2F = 6.4;
  const y3F = 9.2;
  const ridgeH = 2.65;

  const plinthFrontZ = D * 0.5 + 0.06;
  const plinthBackZ = -D * 0.5 - 0.06;
  const plinthW = W + 0.02;

  // --- 1F Carved Stone Plinth ---
  const front1FOpenings: WallOpeningSpec[] = [
    { kind: 'arch', cx: -1.75, baseY: 0, w: 1.45, h: 2.5 },
    { kind: 'rect', cx: 1.55, cy: 1.72, w: 1.35, h: 1.42, withShutters: true, warmSpill: true },
  ];
  addCarvedFacadeWall(b.plinthStone, 0, plinthFrontZ, 0, plinthW, -embed, y1F, front1FOpenings);
  populateFacadeOpenings(b, 0, plinthFrontZ, 0, front1FOpenings);

  // Solid 1F rear core stopping at -1.90m behind front face (giving room for 1.6m inward-swinging door vestibule!)
  const core1FMaxZ = plinthFrontZ - 1.90;
  const core1FD = core1FMaxZ - plinthBackZ;
  addGeo(b.plinthStone, new THREE.BoxGeometry(plinthW, y1F + embed, core1FD), 0, (y1F - embed) * 0.5, (core1FMaxZ + plinthBackZ) * 0.5);
  const sideRunD = (plinthFrontZ - WALL_REVEAL_DEPTH) - core1FMaxZ;
  for (const s of [-1, 1]) {
    addGeo(b.plinthStone, new THREE.BoxGeometry(0.24, y1F + embed, sideRunD + 0.04), s * (plinthW * 0.5 - 0.12), (y1F - embed) * 0.5, core1FMaxZ + sideRunD * 0.5);
  }
  addGeo(b.plinthStone, new RoundedBoxGeometry(W + 0.04, 0.18, D + 0.24, 1, 0.03), 0, y1F - 0.05, 0);
  addCornerQuoins(b, W * 0.5 + 0.01, plinthFrontZ, 0.0, y1F - 0.14);

  // --- 2F + 3F Carved Plaster/Brick Core (authentic slight +0.04m medieval jetty) ---
  const upperFrontZ = D * 0.5 + 0.04;
  const upperW = W - 0.02;
  const frontUpperOpenings: WallOpeningSpec[] = [];
  const backUpperOpenings: WallOpeningSpec[] = [];
  for (const wy of [4.95, 7.82]) {
    for (const wx of [-1.75, 0.0, 1.75]) {
      frontUpperOpenings.push({ kind: 'rect', cx: wx, cy: wy, w: 1.05, h: 1.32, withShutters: true });
    }
    for (const wx of [-1.6, 1.6]) {
      backUpperOpenings.push({ kind: 'rect', cx: wx, cy: wy, w: 1.05, h: 1.32, withShutters: true });
    }
  }

  addCarvedFacadeWall(b.wallFacade, 0, upperFrontZ, 0, upperW, y1F, y3F, frontUpperOpenings);
  populateFacadeOpenings(b, 0, upperFrontZ, 0, frontUpperOpenings);

  addCarvedFacadeWall(b.wallFacade, 0, -upperFrontZ, Math.PI, upperW, y1F, y3F, backUpperOpenings);
  populateFacadeOpenings(b, 0, -upperFrontZ, Math.PI, backUpperOpenings);

  const coreUpperD = (upperFrontZ - WALL_REVEAL_DEPTH - 0.005) * 2;
  addGeo(b.wallFacade, new THREE.BoxGeometry(upperW, y3F - y1F, coreUpperD), 0, (y1F + y3F) * 0.5, 0);

  // Half-timber framing across 2F & 3F (zero bars crossing windows!)
  addHalfTimberWall(b, 0, upperFrontZ, 0, upperW, [y1F + 0.05, y2F, y3F - 0.06], true, frontUpperOpenings);
  addHalfTimberWall(b, 0, -upperFrontZ, Math.PI, upperW, [y1F + 0.05, y2F, y3F - 0.06], true, backUpperOpenings);
  addHalfTimberWall(b, upperW * 0.5, 0, Math.PI * 0.5, upperFrontZ * 2, [y1F + 0.05, y2F, y3F - 0.06], false);
  addHalfTimberWall(b, -upperW * 0.5, 0, -Math.PI * 0.5, upperFrontZ * 2, [y1F + 0.05, y2F, y3F - 0.06], false);

  // Pitched Roof + Carved Attic Dormer + Brick Chimney
  addPitchedRoofSystem(b, W, D, y3F, ridgeH, true, true, [2.1, -1.6], 12.2);

  return {
    type: 'TYPE_B_TOWNHOUSE_3F',
    width: W,
    depth: D,
    maxHeight: 12.2,
    embedDepth: embed,
    plinthStone: mergeBucket(b.plinthStone),
    wallFacade: mergeBucket(b.wallFacade),
    timberFrame: mergeBucket(b.timberFrame),
    roofTile: mergeBucket(b.roofTile),
    windowGlass: mergeBucket(b.windowGlass),
    windowGlassWarm: mergeBucket(b.windowGlassWarm),
    zincGutter: mergeBucket(b.zincGutter),
    chimneyBrick: mergeBucket(b.chimneyBrick),
    shutterMounts: b.shutterMounts,
    doorMounts: b.doorMounts,
  };
}

/**
 * TYPE_C_CORNER_3F: 10.0m W x 10.0m D x 12.6m H (45° chamfered dual-facade corner block
 * with REAL carved openings on Front +Z, Left -X, and 45° Chamfer facades!).
 */
function buildTypeCCorner3F(): MergedPrefabKit {
  const b = createBuckets();
  const W = 10.0;
  const D = 10.0;
  const cham = 3.2; // 45° chamfer cutting front-left corner (-X, +Z)
  const embed = 0.4;
  const y1F = 3.4;
  const y2F = 6.4;
  const y3F = 9.2;

  const makeChamferShape = (inset: number) => {
    const hw = W * 0.5 - inset;
    const hd = D * 0.5 - inset;
    // Maintain exact 45° chamfer offset parallel to the outer chamfer line (-x + z = 6.8)
    const c = Math.max(0.5, cham - inset * (2 - Math.SQRT2));
    const s = new THREE.Shape();
    s.moveTo(-hw + c, -hd);
    s.lineTo(hw, -hd);
    s.lineTo(hw, hd);
    s.lineTo(-hw, hd);
    s.lineTo(-hw, -hd + c);
    s.closePath();
    return s;
  };

  // Facade segment centers & lengths along the 5 chamfered outer faces
  const frontLen = W - cham; // 6.8m from x = -1.8 to +5.0
  const frontCX = (W * 0.5 + (-W * 0.5 + cham)) * 0.5; // +1.6
  const leftLen = D - cham; // 6.8m from z = -5.0 to +1.8
  const leftCZ = (-D * 0.5 + (D * 0.5 - cham)) * 0.5; // -1.6
  const chamLen = cham * Math.SQRT2; // 4.525m
  const chamCX = -W * 0.5 + cham * 0.5; // -3.4
  const chamCZ = D * 0.5 - cham * 0.5; // +3.4

  // --- 1F Chamfered Stone Plinth: 3 Carved Street Walls + 2 Solid Rear Walls + Inset Core ---
  const front1FOpenings: WallOpeningSpec[] = [
    { kind: 'rect', cx: 0.0, cy: 1.72, w: 2.4, h: 1.6, withShutters: true, warmSpill: true },
  ];
  const left1FOpenings: WallOpeningSpec[] = [
    { kind: 'rect', cx: 0.0, cy: 1.72, w: 2.4, h: 1.6, withShutters: true, warmSpill: false },
  ];
  const cham1FOpenings: WallOpeningSpec[] = [
    { kind: 'arch', cx: 0.0, baseY: 0, w: 1.65, h: 2.65 },
  ];

  // Carved 1F street walls (exact mitered lengths at ±5.0m & 45° chamfer line, extruded 0.22m inward)
  addCarvedFacadeWall(b.plinthStone, frontCX, D * 0.5, 0, frontLen, -embed, y1F, front1FOpenings);
  populateFacadeOpenings(b, frontCX, D * 0.5, 0, front1FOpenings);

  addCarvedFacadeWall(b.plinthStone, -W * 0.5, leftCZ, -Math.PI * 0.5, leftLen, -embed, y1F, left1FOpenings);
  populateFacadeOpenings(b, -W * 0.5, leftCZ, -Math.PI * 0.5, left1FOpenings);

  addCarvedFacadeWall(b.plinthStone, chamCX, chamCZ, -Math.PI * 0.25, chamLen, -embed, y1F, cham1FOpenings);
  populateFacadeOpenings(b, chamCX, chamCZ, -Math.PI * 0.25, cham1FOpenings);

  // Solid blind Back (-Z) & Right (+X) 1F walls
  addCarvedFacadeWall(b.plinthStone, 0, -D * 0.5, Math.PI, W, -embed, y1F, []);
  addCarvedFacadeWall(b.plinthStone, W * 0.5, 0, Math.PI * 0.5, D, -embed, y1F, []);

  // Inset 1F chamfered core stopping strictly 1.90m behind all outer faces (giving clearance for 1.6m inward-swinging chamfer door vestibule!)
  {
    const core1FGeo = new THREE.ExtrudeGeometry(makeChamferShape(1.90), {
      depth: y1F + embed,
      bevelEnabled: false,
    });
    core1FGeo.rotateX(-Math.PI / 2);
    addGeo(b.plinthStone, core1FGeo, 0, -embed, 0);

    // Belt ledge at y = 3.24..3.44 (strictly above 1F doors & windows!)
    const ledgeGeo = new THREE.ExtrudeGeometry(makeChamferShape(-0.10), {
      depth: 0.2,
      bevelEnabled: false,
    });
    ledgeGeo.rotateX(-Math.PI / 2);
    addGeo(b.plinthStone, ledgeGeo, 0, y1F - 0.16, 0);
  }

  // --- 2F + 3F Chamfered Upper Facades: 3 Carved Street Walls + 2 Solid Rear Walls + Inset Core ---
  const frontUpperOpenings: WallOpeningSpec[] = [];
  const leftUpperOpenings: WallOpeningSpec[] = [];
  const chamUpperOpenings: WallOpeningSpec[] = [];
  for (const wy of [4.95, 7.82]) {
    chamUpperOpenings.push({ kind: 'rect', cx: 0.0, cy: wy, w: 1.2, h: 1.35, withShutters: true });
    for (const fx of [-1.4, 1.4]) {
      frontUpperOpenings.push({ kind: 'rect', cx: fx, cy: wy, w: 1.15, h: 1.35, withShutters: true });
      leftUpperOpenings.push({ kind: 'rect', cx: fx, cy: wy, w: 1.15, h: 1.35, withShutters: true });
    }
  }

  addCarvedFacadeWall(b.wallFacade, frontCX, D * 0.5, 0, frontLen, y1F, y3F, frontUpperOpenings);
  populateFacadeOpenings(b, frontCX, D * 0.5, 0, frontUpperOpenings);

  addCarvedFacadeWall(b.wallFacade, -W * 0.5, leftCZ, -Math.PI * 0.5, leftLen, y1F, y3F, leftUpperOpenings);
  populateFacadeOpenings(b, -W * 0.5, leftCZ, -Math.PI * 0.5, leftUpperOpenings);

  addCarvedFacadeWall(b.wallFacade, chamCX, chamCZ, -Math.PI * 0.25, chamLen, y1F, y3F, chamUpperOpenings);
  populateFacadeOpenings(b, chamCX, chamCZ, -Math.PI * 0.25, chamUpperOpenings);

  addCarvedFacadeWall(b.wallFacade, 0, -D * 0.5, Math.PI, W, y1F, y3F, []);
  addCarvedFacadeWall(b.wallFacade, W * 0.5, 0, Math.PI * 0.5, D, y1F, y3F, []);

  // Inset 2F+3F chamfered core stopping strictly 0.23m behind ALL 5 faces
  {
    const upperCoreGeo = new THREE.ExtrudeGeometry(makeChamferShape(0.23), {
      depth: y3F - y1F,
      bevelEnabled: false,
    });
    upperCoreGeo.rotateX(-Math.PI / 2);
    addGeo(b.wallFacade, upperCoreGeo, 0, y1F, 0);
  }

  // Corner stone quoins on the 3 square corners
  addCornerQuoins(b, W * 0.5, D * 0.5, 0, y1F - 0.14, true);

  // Half-timber framing across all 5 upper walls (automatically clear of windows!)
  addHalfTimberWall(b, frontCX, D * 0.5, 0, frontLen, [y1F + 0.05, y2F, y3F - 0.06], true, frontUpperOpenings);
  addHalfTimberWall(b, -W * 0.5, leftCZ, -Math.PI * 0.5, leftLen, [y1F + 0.05, y2F, y3F - 0.06], true, leftUpperOpenings);
  addHalfTimberWall(b, chamCX, chamCZ, -Math.PI * 0.25, chamLen, [y1F + 0.05, y2F, y3F - 0.06], true, chamUpperOpenings);
  addHalfTimberWall(b, 0, -D * 0.5, Math.PI, W, [y1F + 0.05, y2F, y3F - 0.06], false);
  addHalfTimberWall(b, W * 0.5, 0, Math.PI * 0.5, D, [y1F + 0.05, y2F, y3F - 0.06], false);

  // Hipped Overhanging Roof + Carved Front Dormer + Twin Chimneys (<= 12.6m)
  const hipGeo = new THREE.ConeGeometry(7.6, 3.0, 4);
  hipGeo.rotateY(Math.PI / 4);
  addGeo(b.roofTile, hipGeo, 0.15, y3F + 1.48, -0.15);
  addGeo(b.timberFrame, new THREE.BoxGeometry(W + 0.72, 0.22, D + 0.72), 0, y3F - 0.04, 0);
  addGeo(b.roofTile, new RoundedBoxGeometry(2.6, 0.24, 2.6, 1, 0.05), 0.15, y3F + 2.95, -0.15);

  // Carved front dormer (zero glass occlusion!)
  addCarvedDormer(b, 1.4, y3F + 0.95, 4.35, 1.6, 1.35);

  for (const [chX, chZ] of [
    [2.6, -2.4],
    [-2.4, -2.6],
  ]) {
    addGeo(b.chimneyBrick, new RoundedBoxGeometry(0.95, 2.6, 0.95, 1, 0.03), chX, y3F + 1.9, chZ);
    addGeo(b.plinthStone, new RoundedBoxGeometry(1.12, 0.14, 1.12, 1, 0.02), chX, y3F + 3.2, chZ);
    addGeo(b.chimneyBrick, new THREE.CylinderGeometry(0.12, 0.15, 0.26, 7), chX, y3F + 3.36, chZ);
  }

  for (const [gx, gz] of [
    [W * 0.5 + 0.04, D * 0.5 + 0.04],
    [W * 0.5 + 0.04, -D * 0.5 - 0.04],
    [-W * 0.5 - 0.04, -D * 0.5 - 0.04],
  ]) {
    addGeo(b.zincGutter, new THREE.CylinderGeometry(0.055, 0.055, y3F, 6), gx, y3F * 0.5, gz);
  }

  return {
    type: 'TYPE_C_CORNER_3F',
    width: W,
    depth: D,
    maxHeight: 12.6,
    embedDepth: embed,
    plinthStone: mergeBucket(b.plinthStone),
    wallFacade: mergeBucket(b.wallFacade),
    timberFrame: mergeBucket(b.timberFrame),
    roofTile: mergeBucket(b.roofTile),
    windowGlass: mergeBucket(b.windowGlass),
    windowGlassWarm: mergeBucket(b.windowGlassWarm),
    zincGutter: mergeBucket(b.zincGutter),
    chimneyBrick: mergeBucket(b.chimneyBrick),
    shutterMounts: b.shutterMounts,
    doorMounts: b.doorMounts,
  };
}

/**
 * TYPE_D_PERIMETER_4F: 11.0m W x 9.0m D x 14.8m H (Outer-ring 4-story tenement, STRICT < 15.0m cap).
 */
function buildTypeDPerimeter4F(): MergedPrefabKit {
  const b = createBuckets();
  const W = 11.0;
  const D = 9.0;
  const embed = 0.4;
  const y1F = 3.4;
  const y2F = 6.4;
  const y3F = 9.2;
  const y4F = 11.8;
  const ridgeH = 2.65;

  const plinthFrontZ = D * 0.5 + 0.06;
  const plinthBackZ = -D * 0.5 - 0.06;
  const plinthW = W + 0.02;

  // --- 1F Carved Stone Plinth ---
  const front1FOpenings: WallOpeningSpec[] = [
    { kind: 'arch', cx: -3.2, baseY: 0, w: 1.5, h: 2.55 },
    { kind: 'arch', cx: 3.2, baseY: 0, w: 1.5, h: 2.55 },
    { kind: 'rect', cx: 0.0, cy: 1.72, w: 1.55, h: 1.45, withShutters: true, warmSpill: true },
  ];
  addCarvedFacadeWall(b.plinthStone, 0, plinthFrontZ, 0, plinthW, -embed, y1F, front1FOpenings);
  populateFacadeOpenings(b, 0, plinthFrontZ, 0, front1FOpenings);

  // Solid 1F rear core stopping at -1.90m behind front face (giving room for 1.6m inward-swinging door vestibules!)
  const core1FMaxZ = plinthFrontZ - 1.90;
  const core1FD = core1FMaxZ - plinthBackZ;
  addGeo(b.plinthStone, new THREE.BoxGeometry(plinthW, y1F + embed, core1FD), 0, (y1F - embed) * 0.5, (core1FMaxZ + plinthBackZ) * 0.5);
  const sideRunD = (plinthFrontZ - WALL_REVEAL_DEPTH) - core1FMaxZ;
  for (const s of [-1, 1]) {
    addGeo(b.plinthStone, new THREE.BoxGeometry(0.24, y1F + embed, sideRunD + 0.04), s * (plinthW * 0.5 - 0.12), (y1F - embed) * 0.5, core1FMaxZ + sideRunD * 0.5);
  }
  addGeo(b.plinthStone, new RoundedBoxGeometry(W + 0.04, 0.22, D + 0.24, 1, 0.03), 0, y1F - 0.06, 0);

  // --- 2F–4F Carved Front & Back Facades + Inset Solid Core ---
  const upperFrontZ = D * 0.5 - 0.02;
  const upperW = W - 0.04;
  const upperOpenings: WallOpeningSpec[] = [];
  for (const wy of [4.95, 7.82, 10.52]) {
    for (const wx of [-3.3, 0.0, 3.3]) {
      upperOpenings.push({ kind: 'rect', cx: wx, cy: wy, w: 1.25, h: 1.38, withShutters: true });
    }
  }

  addCarvedFacadeWall(b.wallFacade, 0, upperFrontZ, 0, upperW, y1F, y4F, upperOpenings);
  populateFacadeOpenings(b, 0, upperFrontZ, 0, upperOpenings);

  addCarvedFacadeWall(b.wallFacade, 0, -upperFrontZ, Math.PI, upperW, y1F, y4F, upperOpenings);
  populateFacadeOpenings(b, 0, -upperFrontZ, Math.PI, upperOpenings);

  const coreUpperD = (upperFrontZ - WALL_REVEAL_DEPTH - 0.005) * 2;
  addGeo(b.wallFacade, new THREE.BoxGeometry(upperW, y4F - y1F, coreUpperD), 0, (y1F + y4F) * 0.5, 0);

  // Full-height corner stone quoins (tight along X)
  addCornerQuoins(b, W * 0.5 + 0.01, plinthFrontZ, 0.0, y4F - 0.15);

  // Floor belt beams & vertical studs (automatically clear of every window opening!)
  addHalfTimberWall(b, 0, upperFrontZ, 0, upperW, [y1F + 0.05, y2F, y3F, y4F - 0.06], false, upperOpenings);
  addHalfTimberWall(b, 0, -upperFrontZ, Math.PI, upperW, [y1F + 0.05, y2F, y3F, y4F - 0.06], false, upperOpenings);
  addHalfTimberWall(b, upperW * 0.5, 0, Math.PI * 0.5, upperFrontZ * 2, [y1F + 0.05, y2F, y3F, y4F - 0.06], false);
  addHalfTimberWall(b, -upperW * 0.5, 0, -Math.PI * 0.5, upperFrontZ * 2, [y1F + 0.05, y2F, y3F, y4F - 0.06], false);

  // Overhanging Pitched Roof + Carved Dormer + Chimney strictly capped at 14.8m
  addPitchedRoofSystem(b, W, D, y4F, ridgeH, true, true, [3.6, -1.4], 14.8);

  return {
    type: 'TYPE_D_PERIMETER_4F',
    width: W,
    depth: D,
    maxHeight: 14.8,
    embedDepth: embed,
    plinthStone: mergeBucket(b.plinthStone),
    wallFacade: mergeBucket(b.wallFacade),
    timberFrame: mergeBucket(b.timberFrame),
    roofTile: mergeBucket(b.roofTile),
    windowGlass: mergeBucket(b.windowGlass),
    windowGlassWarm: mergeBucket(b.windowGlassWarm),
    zincGutter: mergeBucket(b.zincGutter),
    chimneyBrick: mergeBucket(b.chimneyBrick),
    shutterMounts: b.shutterMounts,
    doorMounts: b.doorMounts,
  };
}

/**
 * TYPE_E_ARCHWAY_BRIDGE: 9.1m clear driving span x 3.6m depth x 4.25m+ overhead clearance (8.4m total height).
 * Outer stone abutment piers extend ±4.55m..±7.25m so the bridge seats cleanly edge-to-edge BETWEEN
 * flanking rowhouses with ZERO floating gaps AND ZERO overlap into any neighbor's doorways or windows!
 */
function buildTypeEArchwayBridge(): MergedPrefabKit {
  const b = createBuckets();
  const clearSpan = 9.1; // Strictly >= 9.0m unobstructed Main Avenue driving lane!
  const pierW = 2.7; // Extends from ±4.55m curb face out to ±7.25m (seals cleanly past ±6.0m rowhouse front line!)
  const totalW = clearSpan + pierW * 2; // 14.5m total abutment-to-abutment width
  const depth = 3.6;
  const embed = 0.4;
  const springY = 4.25;
  const archRise = 1.65;
  const deckY = 6.2;
  const parapetTop = 8.4;

  // 1. Twin heavy stone piers & abutment flanks strictly outside the 9.0m driving lane
  for (const side of [-1, 1]) {
    const px = side * (clearSpan * 0.5 + pierW * 0.5);
    addGeo(b.plinthStone, new RoundedBoxGeometry(pierW, deckY + embed, depth, 2, 0.08), px, (deckY - embed) * 0.5, 0);
    addGeo(b.plinthStone, new RoundedBoxGeometry(pierW + 0.24, 1.3 + embed, depth + 0.24, 1, 0.05), px, (1.3 - embed) * 0.5, 0);
    addGeo(b.plinthStone, new RoundedBoxGeometry(pierW + 0.24, 0.28, depth + 0.24, 1, 0.04), px, springY - 0.12, 0);
  }

  // 2. Elliptical stone vault & sculpted voussoir arch ring spanning clearSpan = 9.1m
  const archSegs = 15;
  const halfSpan = clearSpan * 0.5;
  for (let i = 0; i < archSegs; i++) {
    const t = (i + 0.5) / archSegs;
    const ang = t * Math.PI;
    const ax = Math.cos(ang) * (halfSpan + 0.15);
    const ay = springY + Math.sin(ang) * archRise;
    const tangentSlope = Math.atan2(Math.cos(ang) * archRise, -Math.sin(ang) * (halfSpan + 0.15));

    addGeo(b.plinthStone, new RoundedBoxGeometry(1.12, 0.68, depth + 0.08, 1, 0.04), ax, ay, 0, 0, 0, tangentSlope);
    for (const fz of [-depth * 0.5 - 0.08, depth * 0.5 + 0.08]) {
      addGeo(b.plinthStone, new RoundedBoxGeometry(1.06, 0.78, 0.22, 1, 0.04), ax, ay, fz, 0, 0, tangentSlope);
    }
    const spandrelH = Math.max(0.25, deckY - (ay + 0.24));
    addGeo(b.plinthStone, new THREE.BoxGeometry(1.08, spandrelH, depth - 0.06), ax, ay + 0.24 + spandrelH * 0.5, 0);
  }

  // 3. Upper bridge gallery stringcourse cornice (y = 6.2m) + CARVED gallery walls + crenellated parapet
  addGeo(b.plinthStone, new RoundedBoxGeometry(totalW + 0.3, 0.34, depth + 0.36, 1, 0.05), 0, deckY + 0.12, 0);

  const galleryFrontZ = depth * 0.5 - 0.12;
  const galleryW = totalW - 0.3;
  const galleryOpenings: WallOpeningSpec[] = [-2.8, 0.0, 2.8].map((wx) => ({
    kind: 'rect',
    cx: wx,
    cy: 7.1,
    w: 0.92,
    h: 0.98,
    withShutters: false,
  }));

  // Carved Front & Back gallery walls with REAL 0.22m window cutouts + inset dark gallery core!
  addCarvedFacadeWall(b.wallFacade, 0, galleryFrontZ, 0, galleryW, 6.35, 7.85, galleryOpenings);
  populateFacadeOpenings(b, 0, galleryFrontZ, 0, galleryOpenings);

  addCarvedFacadeWall(b.wallFacade, 0, -galleryFrontZ, Math.PI, galleryW, 6.35, 7.85, galleryOpenings);
  populateFacadeOpenings(b, 0, -galleryFrontZ, Math.PI, galleryOpenings);

  const galleryCoreD = (galleryFrontZ - WALL_REVEAL_DEPTH - 0.005) * 2;
  addGeo(b.wallFacade, new THREE.BoxGeometry(galleryW, 1.5, galleryCoreD), 0, 7.1, 0);

  for (const sideZ of [-1, 1]) {
    for (let mx = -totalW * 0.44; mx <= totalW * 0.45; mx += 1.6) {
      addGeo(
        b.plinthStone,
        new RoundedBoxGeometry(0.92, 0.62, 0.42, 1, 0.03),
        mx,
        parapetTop - 0.31,
        sideZ * (depth * 0.5 - 0.18),
      );
    }
  }
  addGeo(b.plinthStone, new THREE.BoxGeometry(totalW, 0.22, depth + 0.12), 0, 7.92, 0);

  return {
    type: 'TYPE_E_ARCHWAY_BRIDGE',
    width: totalW,
    depth,
    maxHeight: parapetTop,
    embedDepth: embed,
    plinthStone: mergeBucket(b.plinthStone),
    wallFacade: mergeBucket(b.wallFacade),
    timberFrame: mergeBucket(b.timberFrame),
    roofTile: mergeBucket(b.roofTile),
    windowGlass: mergeBucket(b.windowGlass),
    windowGlassWarm: mergeBucket(b.windowGlassWarm),
    zincGutter: mergeBucket(b.zincGutter),
    chimneyBrick: mergeBucket(b.chimneyBrick),
    shutterMounts: b.shutterMounts,
    doorMounts: b.doorMounts,
  };
}

export function createHousePrefabLibrary(): Record<HousePrefabType, MergedPrefabKit> {
  return {
    TYPE_A_SHOP_2F: buildTypeAShop2F(),
    TYPE_B_TOWNHOUSE_3F: buildTypeBTownhouse3F(),
    TYPE_C_CORNER_3F: buildTypeCCorner3F(),
    TYPE_D_PERIMETER_4F: buildTypeDPerimeter4F(),
    TYPE_E_ARCHWAY_BRIDGE: buildTypeEArchwayBridge(),
  };
}

/**
 * Positive-scale unit shutter geometries pivoted cleanly at their hinge edge (x = 0).
 * Safeguard #2: Left extends [0, +1], Right extends [-1, 0] — NEVER uses negative scale!
 */
export function createUnitShutterGeometries(): {
  leftGeo: THREE.BufferGeometry;
  rightGeo: THREE.BufferGeometry;
} {
  const leftGeo = new RoundedBoxGeometry(1.0, 1.0, 0.055, 1, 0.01);
  leftGeo.translate(0.5, 0, 0.028);

  const rightGeo = new RoundedBoxGeometry(1.0, 1.0, 0.055, 1, 0.01);
  rightGeo.translate(-0.5, 0, 0.028);

  return { leftGeo, rightGeo };
}

/**
 * Positive-scale unit arched wooden door + forged iron strap hardware pivoted at left hinge (x = 0, y = 0).
 * Extends X in [0, 1], Y in [0, 1] (arch spring at 0.835 -> crown 1.0), Z in [-0.025, +0.025].
 * Rotating around +Y by +angle swings the door cleanly INWARD (-Z local) into the dark vestibule!
 */
export function createUnitArchedDoorGeometries(): {
  doorWoodGeo: THREE.BufferGeometry;
  doorIronGeo: THREE.BufferGeometry;
} {
  const springY = 0.835;
  const archR = 1.0 - springY;
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(1.0, 0);
  shape.lineTo(1.0, springY);
  shape.absellipse(0.5, springY, 0.5, archR, 0, Math.PI, false, 0);
  shape.closePath();

  const woodRaw = new THREE.ExtrudeGeometry(shape, {
    depth: 0.05,
    bevelEnabled: false,
    curveSegments: 10,
  });
  woodRaw.translate(0, 0, -0.025);
  normalizeExtrudedWallUVs(woodRaw, 0, 1.0, 0, 1.0, 0.05);

  const ironParts: THREE.BufferGeometry[] = [];
  // Two horizontal forged-iron strap hinges projecting slightly on outer (+Z) door face
  addGeo(ironParts, new THREE.BoxGeometry(0.68, 0.032, 0.018), 0.34, 0.26, 0.028);
  addGeo(ironParts, new THREE.BoxGeometry(0.68, 0.032, 0.018), 0.34, 0.72, 0.028);
  // Forged iron ring handle near right latch edge
  addGeo(ironParts, new THREE.TorusGeometry(0.042, 0.012, 6, 10), 0.82, 0.44, 0.036);
  const doorIronGeo = mergeBucket(ironParts)!;

  return { doorWoodGeo: woodRaw, doorIronGeo };
}
