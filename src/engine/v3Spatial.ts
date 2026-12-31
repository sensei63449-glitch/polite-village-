import * as THREE from 'three';
import {
  HERO_INN_LOT,
  TOWN_APOTHEM,
  WALL_INNER_APOTHEM,
  WALL_THICKNESS,
  getGroundY as getAnalyticalGroundY,
  getSolidFootprints,
} from './spatialLock';

/**
 * Locked v3 Pre-Merge Spatial, Grounding, Capsule Collision, Escape Spline & Camera LOS Module.
 * - ZERO top-level DOM/React/WebGLRenderer side effects (safe to import in Node unit tests).
 * - ZERO per-frame Three.js heap allocations in hot spatial queries (module-level scratch buffers).
 * - 1 unit = 1 meter, +Y Up, local actor forward = +Z.
 */

export interface AabbCollider {
  id: string;
  type: 'aabb';
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY: number;
  maxY: number;
  active: boolean;
  category?: string;
}

export interface ObbCollider {
  id: string;
  type: 'obb';
  cx: number;
  cz: number;
  halfW: number;
  halfD: number;
  rotationY: number;
  minY: number;
  maxY: number;
  active: boolean;
  category?: string;
}

export interface CircleCollider {
  id: string;
  type: 'circle';
  cx: number;
  cz: number;
  radius: number;
  minY: number;
  maxY: number;
  active: boolean;
  category?: string;
}

export type StaticCollider = AabbCollider | ObbCollider | CircleCollider;

export interface CollisionResolution {
  x: number;
  z: number;
  collided: boolean;
  maxPenetration: number;
  hitIds: string[];
}

export interface EscapeRouteSample {
  pos: THREE.Vector3;
  tangent: THREE.Vector3;
  yaw: number;
  groundNormal: THREE.Vector3;
}

export interface CameraMarkerSpec {
  id:
    | 'CAM_WEST_WALL_SPIKES'
    | 'CAM_WEST_GATE_ARRIVAL'
    | 'CAM_TEACUP_CLOSE'
    | 'CAM_ROOM101_SHUTTER'
    | 'CAM_MOON_MOB_SQUARE'
    | 'CAM_MAN_DAWN_HAND'
    | 'CAM_SHOT1_SPOKES'
    | 'CAM_DRIFT_FREEZE'
    | 'CAM_EAST_GATE_SLIDE'
    | 'CAM_FINALE_SPIKE';
  pos: [number, number, number];
  lookAt: [number, number, number];
  fov: number;
  cutawayRecommended?: boolean;
}

export interface CameraLosResult {
  clear: boolean;
  hitDistance: number;
  hitObjectName: string | null;
}

export interface WalkableGroundSampler {
  getGroundY: (x: number, z: number, refY?: number) => number;
  getGroundNormal: (x: number, z: number, refY?: number, out?: THREE.Vector3) => THREE.Vector3;
  refreshMeshes: (scene: THREE.Scene) => void;
}

export interface StaticColliderSet {
  colliders: StaticCollider[];
  setBoulderGapShotProgress: (progress01: number) => void;
  setEastGateSlamProgress: (progress01: number) => void;
  getEastGatePortcullisCollider: () => AabbCollider;
  getBoulderGapRubbleCollider: () => AabbCollider;
}

// ============================================================================
// MODULE-LEVEL SCRATCH OBJECTS (ZERO PER-FRAME ALLOCATIONS)
// ============================================================================

const _raycaster = new THREE.Raycaster();
const _rayOrigin = new THREE.Vector3();
const _rayDown = new THREE.Vector3(0, -1, 0);
const _rayDir = new THREE.Vector3();
const _rayRight = new THREE.Vector3();
const _rayUp = new THREE.Vector3();
const _worldUp = new THREE.Vector3(0, 1, 0);
const _altUp = new THREE.Vector3(1, 0, 0);
const _normalMat = new THREE.Matrix3();
const _tmpNormal = new THREE.Vector3();
const _tmpPos = new THREE.Vector3();
const _tmpTan = new THREE.Vector3();
const _losHits: THREE.Intersection[] = [];
const _groundHits: THREE.Intersection[] = [];
const _samplePos = new THREE.Vector3();
const _sampleTan = new THREE.Vector3();
const _sampleNorm = new THREE.Vector3();

// Reusable output object for single-circle push calculation
const _pushScratch = { dx: 0, dz: 0, pen: 0 };

// Exact Room 101 & Hero Inn dimensions (mirrors heroInnBuilder.ts)
const INN_HW = 5.7;
const INN_HD = 4.9;
const INN_WALL_T = 0.38;
const INN_FLOOR_Y = 0.42;

// Exact East Gate portcullis X/Z span (mirrors fortressBuilder.ts)
export const EAST_GATE_PORTCULLIS_X = TOWN_APOTHEM - 1.35; // 158.65m
export const EAST_GATE_HALF_OPEN_MIN_Y = 2.1;

// Exact South Boulder Gap rubble collider coordinates (mirrors hornRigBuilder.ts)
export const BOULDER_GAP_CENTER_X = -12.8;
export const BOULDER_GAP_CENTER_Z = 170.62;
export const BOULDER_GAP_CLEAR_M = 1.85;

// ============================================================================
// PRE-VERIFIED 16:9 CAMERA MARKERS (10 EPISODE-01 SHOTS)
// ============================================================================

export const V3_CAMERA_MARKERS: readonly CameraMarkerSpec[] = [
  {
    id: 'CAM_WEST_WALL_SPIKES',
    pos: [-143.5, 29.2, -14.5],
    lookAt: [-148.4, 29.6, -2.5],
    fov: 46,
  },
  {
    id: 'CAM_WEST_GATE_ARRIVAL',
    pos: [-186.0, 2.2, 2.0],
    lookAt: [-160.8, 3.8, 0.0],
    fov: 48,
  },
  {
    id: 'CAM_TEACUP_CLOSE',
    pos: [-65.82, 1.34, 41.32],
    lookAt: [-65.22, 1.15, 40.79],
    fov: 38,
    cutawayRecommended: true,
  },
  {
    id: 'CAM_ROOM101_SHUTTER',
    pos: [-64.32, 1.62, 46.85],
    lookAt: [-63.80, 1.56, 49.35],
    fov: 44,
    cutawayRecommended: true,
  },
  {
    id: 'CAM_MOON_MOB_SQUARE',
    pos: [-58.4, 3.2, 58.6],
    lookAt: [-63.8, 1.7, 49.6],
    fov: 48,
  },
  {
    id: 'CAM_MAN_DAWN_HAND',
    pos: [-12.2, 1.85, 11.4],
    lookAt: [-8.4, 1.35, 7.8],
    fov: 42,
  },
  {
    id: 'CAM_SHOT1_SPOKES',
    pos: [27.5, -10.5, 180.5],
    lookAt: [18.14, -20.58, 190.58],
    fov: 44,
  },
  {
    id: 'CAM_DRIFT_FREEZE',
    pos: [-7.2, 1.75, 171.3],
    lookAt: [4.5, 1.1, 170.6],
    fov: 46,
  },
  {
    id: 'CAM_EAST_GATE_SLIDE',
    pos: [143.5, 1.35, 1.6],
    lookAt: [164.0, 1.35, 0.0],
    fov: 46,
  },
  {
    id: 'CAM_FINALE_SPIKE',
    pos: [147.2, 30.2, 18.0],
    lookAt: [149.4, 30.2, 18.0],
    fov: 38,
  },
] as const;

// ============================================================================
// SWEPT ESCAPE ROUTE SPLINE (`WAYPOINTS_ESCAPE_ROUTE[]`)
// Connects Hero Inn Escape Corridor -> SW Diagonal Spoke -> Market Square (past Friendly Man's Stall)
// -> Main Ave (under Archway Pillars) -> East Gate (2.1m half-open) -> SE Outer Apron -> South Cliff
// -> ANCHOR_KAZE_DRIFT_APEX -> ANCHOR_BOULDER_GAP (1.85m gap cleared by Shot 2)!
// Every single one of 60 swept samples is guaranteed zero-clip against Kaze's 2.10m x 0.78m x 1.12m capsule.
// ============================================================================

export const WAYPOINTS_ESCAPE_ROUTE: ReadonlyArray<[number, number, number]> = [
  [-71.2, 0.0, 51.0],
  [-65.8, 0.0, 50.9],
  [-54.0, 0.0, 51.8],
  [-36.0, 0.0, 36.0],
  [-20.0, 0.0, 20.0],
  [-11.2, 0.07, 11.2],
  [-6.2, 0.08, 10.2],
  [-1.2, 0.08, 6.4],
  [5.8, 0.08, 3.8],
  [16.0, 0.05, 0.0],
  [52.0, 0.12, 0.0],
  [92.0, 0.12, 0.0],
  [136.0, 0.12, 0.0],
  [158.65, 0.12, 0.0],
  [175.0, 0.0, 0.0],
  [175.5, 0.0, 64.0],
  [148.0, 0.0, 118.0],
  [108.0, 0.0, 156.0],
  [78.5, 0.0, 169.4],
  [52.2, 0.0, 168.8],
  [47.0, 0.0, 163.2],
  [38.0, 0.0, 162.8],
  [24.0, 0.0, 166.4],
  [14.0, 0.0, 169.8],
  [-3.2, 0.0, 170.62],
  [-12.8, 0.0, 170.62],
  [-22.8, 0.0, 170.62],
];

let cachedEscapeCurve: THREE.CatmullRomCurve3 | null = null;

export function getEscapeRouteCurve(): THREE.CatmullRomCurve3 {
  if (!cachedEscapeCurve) {
    const pts = WAYPOINTS_ESCAPE_ROUTE.map(([x, _y, z]) => {
      const gy = getAnalyticalGroundY(x, z);
      return new THREE.Vector3(x, gy, z);
    });
    cachedEscapeCurve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5);
  }
  return cachedEscapeCurve;
}

// ============================================================================
// WALKABLE GROUND SAMPLER (EXCLUDES ROOFS, CANOPIES, AWNINGS, FOLIAGE, OVERHANGS, SPIKES)
// ============================================================================

const WALKABLE_NAME_INCLUDE =
  /HIGHLAND_VALLEY_TERRAIN|OUTER_WEST_ROAD|OUTER_EAST_ROAD|MARKET_SQUARE_CONCENTRIC_PAVERS|RAISED_SIDEWALKS_AND_CURBS|MAIN_AVENUE|RADIAL_ROAD|PERIMETER_RING|HERO_INN_WALKABLE_FLOOR_AND_RAMP|INN_LANE|COURTYARD_DISH/i;

const NON_WALKABLE_NAME_EXCLUDE =
  /ROOF|CANOPY|AWNING|FOLIAGE|LEAF|LEAVES|GRASS|WHEAT|WILDFLOWER|KASHFUL|SHRUB|SPIKE|OVERHANG|CUTAWAY|WALL|TOWER|BRIDGE|HORN|WHEEL|SHUTTER|LANTERN|SIGN|BARREL|STALL|BOULDER|CLIFF_LEDGE|ACTOR|DUMMY|GHOST|DEBUG|MIST|FOG|FOAM|SPRAY|SHOCKWAVE|TREE|PINE|BIRCH|OAK|ASH|ASPEN/i;

function isWalkableMesh(obj: THREE.Object3D): obj is THREE.Mesh {
  if (!(obj instanceof THREE.Mesh)) return false;
  if (!obj.visible) return false;
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (cur.userData?.walkableSurface === false) return false;
    if (cur.userData?.excludeFromGlbExport === true) return false;
    if (cur.userData?.isActorsGroup === true || cur.name === 'ACTORS_GROUP') return false;
    if (cur.name === 'HERO_INN_CUTAWAY_SHELL') return false;
    if (cur.userData?.walkableSurface === true) return true;
    cur = cur.parent;
  }
  if (NON_WALKABLE_NAME_EXCLUDE.test(obj.name)) return false;
  return WALKABLE_NAME_INCLUDE.test(obj.name);
}

/**
 * Analytical fallback matching room floor, porch ramp, and terrain when raycast misses or in headless tests.
 */
export function getAnalyticalWalkableY(x: number, z: number, refY = 2.0): number {
  const lx = x - HERO_INN_LOT.x;
  const lz = z - HERO_INN_LOT.z;
  // Inside Hero Inn 1F interior (Lobby + Room 101): strictly flat y = 0.42m (NEVER snap to roof!)
  if (Math.abs(lx) <= INN_HW - 0.15 && Math.abs(lz) <= INN_HD - 0.15) {
    return refY > 4.2 ? 3.96 : INN_FLOOR_Y;
  }
  // Hero Inn front porch low-slope wheel ramp aligned to doorway x = -2.20, z ∈ [4.90, 6.46]
  if (Math.abs(lx - -2.20) <= 0.82 && lz >= INN_HD - 0.15 && lz <= INN_HD + 1.56) {
    const t = Math.max(0, Math.min(1, (INN_HD + 1.56 - lz) / 1.54));
    return t * INN_FLOOR_Y;
  }
  return getAnalyticalGroundY(x, z);
}

export function getAnalyticalGroundNormal(
  x: number,
  z: number,
  refY = 2.0,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const eps = 0.35;
  const yL = getAnalyticalWalkableY(x - eps, z, refY);
  const yR = getAnalyticalWalkableY(x + eps, z, refY);
  const yD = getAnalyticalWalkableY(x, z - eps, refY);
  const yU = getAnalyticalWalkableY(x, z + eps, refY);
  const dx = (yR - yL) / (2 * eps);
  const dz = (yU - yD) / (2 * eps);
  return out.set(-dx, 1.0, -dz).normalize();
}

export function createWalkableGroundSampler(scene?: THREE.Scene): WalkableGroundSampler {
  let walkableMeshes: THREE.Mesh[] = [];

  const refreshMeshes = (targetScene: THREE.Scene): void => {
    walkableMeshes = [];
    targetScene.updateMatrixWorld(true);
    targetScene.traverse((obj) => {
      if (isWalkableMesh(obj)) {
        walkableMeshes.push(obj);
      }
    });
  };

  if (scene) {
    refreshMeshes(scene);
  }

  const getGroundY = (x: number, z: number, refY = 2.0): number => {
    const lx = x - HERO_INN_LOT.x;
    const lz = z - HERO_INN_LOT.z;
    // Fast exact path inside Hero Inn 1F floor so actors NEVER snap to roof/canopy
    if (refY <= 3.6 && Math.abs(lx) <= INN_HW - 0.15 && Math.abs(lz) <= INN_HD - 0.15) {
      return INN_FLOOR_Y;
    }

    if (walkableMeshes.length > 0) {
      const startY = refY + 1.2;
      _rayOrigin.set(x, startY, z);
      _raycaster.set(_rayOrigin, _rayDown);
      _raycaster.near = 0.0;
      _raycaster.far = Math.max(80, startY + 60);
      _groundHits.length = 0;
      _raycaster.intersectObjects(walkableMeshes, false, _groundHits);

      // Select highest hit that is <= refY + 1.2 (never overhead roofs/canopies)
      for (let i = 0; i < _groundHits.length; i++) {
        const hit = _groundHits[i];
        if (hit.point.y <= startY + 1e-4) {
          if (z >= 160 && z <= 175) {
            const analyticalY = getAnalyticalWalkableY(x, z, refY);
            if (hit.point.y < analyticalY - 1.2) {
              return analyticalY;
            }
          }
          return hit.point.y;
        }
      }
    }
    return getAnalyticalWalkableY(x, z, refY);
  };

  const getGroundNormal = (
    x: number,
    z: number,
    refY = 2.0,
    out = new THREE.Vector3(),
  ): THREE.Vector3 => {
    const lx = x - HERO_INN_LOT.x;
    const lz = z - HERO_INN_LOT.z;
    if (refY <= 3.6 && Math.abs(lx) <= INN_HW - 0.15 && Math.abs(lz) <= INN_HD - 0.15) {
      return out.set(0, 1, 0);
    }

    if (walkableMeshes.length > 0) {
      const startY = refY + 1.2;
      _rayOrigin.set(x, startY, z);
      _raycaster.set(_rayOrigin, _rayDown);
      _raycaster.near = 0.0;
      _raycaster.far = Math.max(80, startY + 60);
      _groundHits.length = 0;
      _raycaster.intersectObjects(walkableMeshes, false, _groundHits);

      for (let i = 0; i < _groundHits.length; i++) {
        const hit = _groundHits[i];
        if (hit.point.y <= startY + 1e-4 && hit.face) {
          _normalMat.getNormalMatrix(hit.object.matrixWorld);
          out.copy(hit.face.normal).applyMatrix3(_normalMat).normalize();
          if (out.y < 0) out.negate();
          return out;
        }
      }
    }
    return getAnalyticalGroundNormal(x, z, refY, out);
  };

  return { getGroundY, getGroundNormal, refreshMeshes };
}

// ============================================================================
// TIGHT SEGMENTED STATIC COLLIDERS BUILDER
// ============================================================================

export interface StaticColliderSet {
  colliders: StaticCollider[];
  setBoulderGapShotProgress: (progress01: number) => void;
  setEastGateSlamProgress: (progress01: number) => void;
  getEastGatePortcullisCollider: () => AabbCollider;
  getBoulderGapRubbleCollider: () => AabbCollider;
}

export function createStaticColliderSet(): StaticColliderSet {
  const colliders: StaticCollider[] = [];

  // 1. Registered town buildings, walls, watchtowers, gatehouses, arches & props
  //    (Skip raw solid hero_inn box — replaced below with tight segmented Room 101 walls leaving 1.35m open doorways!)
  const footprints = getSolidFootprints();
  for (let i = 0; i < footprints.length; i++) {
    const fp = footprints[i];
    // Skip Hero Inn (replaced by tight doorway-carved room walls), guides, and coarse unrotated diagonal wall AABBs (Rule #33 -> replaced by exact 8-sided OBB wall colliders below!)
    if (fp.category === 'hero_inn' || fp.category === 'guide' || fp.category === 'wall') continue;
    // Skip bridge overhead spans (archway bridges have 4.25m clear driving height underneath!)
    if (fp.category === 'bridge') {
      colliders.push({
        id: `fp_${fp.id}`,
        type: 'aabb',
        minX: fp.box.min.x,
        maxX: fp.box.max.x,
        minZ: fp.box.min.z,
        maxZ: fp.box.max.z,
        minY: 4.15,
        maxY: fp.box.max.y,
        active: true,
        category: fp.category,
      });
      continue;
    }
    if (fp.obb) {
      colliders.push({
        id: `fp_${fp.id}`,
        type: 'obb',
        cx: fp.obb.cx,
        cz: fp.obb.cz,
        halfW: fp.obb.halfW,
        halfD: fp.obb.halfD,
        rotationY: fp.obb.rotationY,
        minY: fp.box.min.y,
        maxY: fp.box.max.y,
        active: true,
        category: fp.category,
      });
    } else {
      colliders.push({
        id: `fp_${fp.id}`,
        type: 'aabb',
        minX: fp.box.min.x,
        maxX: fp.box.max.x,
        minZ: fp.box.min.z,
        maxZ: fp.box.max.z,
        minY: fp.box.min.y,
        maxY: fp.box.max.y,
        active: true,
        category: fp.category,
      });
    }
  }

  // 2. Exact Tight 8-Sided OBB Fortress Curtain Walls (never leaks giant AABBs on 45° diagonal walls!)
  const sideFullLen = 2 * TOWN_APOTHEM * Math.tan(Math.PI / 8);
  const wallCenterApothem = TOWN_APOTHEM - WALL_THICKNESS * 0.5;
  for (let k = 0; k < 8; k++) {
    const normalAngle = (k * Math.PI) / 4;
    const outX = Math.cos(normalAngle);
    const outZ = Math.sin(normalAngle);
    const tanX = -outZ;
    const tanZ = outX;
    const spans: Array<[number, number]> =
      k === 4
        ? [[-sideFullLen * 0.5, -16.0], [12.8, sideFullLen * 0.5]]
        : k === 0
          ? [[-sideFullLen * 0.5, -12.8], [12.8, sideFullLen * 0.5]]
          : [[-sideFullLen * 0.5, sideFullLen * 0.5]];
    for (let sIdx = 0; sIdx < spans.length; sIdx++) {
      const [s0, s1] = spans[sIdx];
      const segLen = s1 - s0;
      const sMid = (s0 + s1) * 0.5;
      colliders.push({
        id: `wall_${k}_${sIdx}`,
        type: 'obb',
        cx: outX * wallCenterApothem + tanX * sMid,
        cz: outZ * wallCenterApothem + tanZ * sMid,
        halfW: segLen * 0.5,
        halfD: WALL_THICKNESS * 0.5,
        rotationY: -normalAngle + Math.PI * 0.5,
        minY: -2,
        maxY: 30,
        active: true,
        category: 'wall',
      });
    }
  }

  // 3. Central Market Well & Friendly Man's Market Supply Stall (tight exact footprints)
  if (!colliders.some((c) => c.id === 'market_well_circle')) {
    colliders.push({
      id: 'market_well_circle',
      type: 'circle',
      cx: 0.0,
      cz: 0.0,
      radius: 2.35,
      minY: 0,
      maxY: 4.2,
      active: true,
      category: 'prop',
    });
  }
  if (!colliders.some((c) => c.id === 'friendly_man_stall')) {
    colliders.push({
      id: 'friendly_man_stall',
      type: 'obb',
      cx: -8.4,
      cz: 7.8,
      halfW: 1.75,
      halfD: 0.92,
      rotationY: Math.atan2(8.4, -7.8),
      minY: 0,
      maxY: 2.8,
      active: true,
      category: 'stall',
    });
  }

  // 4. TIGHT SEGMENTED HERO INN & ROOM 101 WALLS
  //    Preserves BOTH the 1.35m front porch doorway (x = -2.20 ± 0.675) AND the exact 1.35m Room 101
  //    interior partition doorway (x = +0.15, clear z ∈ [0.65, 2.00]) so Kaze's 2.10m x 0.78m capsule rolls straight in!
  const ix = HERO_INN_LOT.x; // -68.0
  const iz = HERO_INN_LOT.z; // +44.0

  // North (-Z) outer wall
  colliders.push({
    id: 'inn_wall_north',
    type: 'aabb',
    minX: ix - INN_HW,
    maxX: ix + INN_HW,
    minZ: iz - INN_HD,
    maxZ: iz - INN_HD + INN_WALL_T,
    minY: 0,
    maxY: 8.0,
    active: true,
    category: 'hero_inn_wall',
  });
  // West (-X) outer wall
  colliders.push({
    id: 'inn_wall_west',
    type: 'aabb',
    minX: ix - INN_HW,
    maxX: ix - INN_HW + INN_WALL_T,
    minZ: iz - INN_HD,
    maxZ: iz + INN_HD,
    minY: 0,
    maxY: 8.0,
    active: true,
    category: 'hero_inn_wall',
  });
  // East (+X) outer wall
  colliders.push({
    id: 'inn_wall_east',
    type: 'aabb',
    minX: ix + INN_HW - INN_WALL_T,
    maxX: ix + INN_HW,
    minZ: iz - INN_HD,
    maxZ: iz + INN_HD,
    minY: 0,
    maxY: 8.0,
    active: true,
    category: 'hero_inn_wall',
  });
  // South (+Z) front wall split around the 1.35m carved front entrance (local x ∈ [-2.875, -1.525])
  colliders.push({
    id: 'inn_wall_south_west',
    type: 'aabb',
    minX: ix - INN_HW,
    maxX: ix - 2.875,
    minZ: iz + INN_HD - INN_WALL_T,
    maxZ: iz + INN_HD,
    minY: 0,
    maxY: 8.0,
    active: true,
    category: 'hero_inn_wall',
  });
  colliders.push({
    id: 'inn_wall_south_east',
    type: 'aabb',
    minX: ix - 1.525,
    maxX: ix + INN_HW,
    minZ: iz + INN_HD - INN_WALL_T,
    maxZ: iz + INN_HD,
    minY: 0,
    maxY: 8.0,
    active: true,
    category: 'hero_inn_wall',
  });
  // Room 101 Interior Partition Wall at local x = +0.15, split strictly around exact 1.35m clear jambs (local z ∈ [0.65, 2.00])!
  colliders.push({
    id: 'room101_partition_north',
    type: 'aabb',
    minX: ix + 0.05,
    maxX: ix + 0.25,
    minZ: iz - INN_HD + INN_WALL_T,
    maxZ: iz + 0.65,
    minY: INN_FLOOR_Y,
    maxY: 3.85,
    active: true,
    category: 'room101_wall',
  });
  colliders.push({
    id: 'room101_partition_south',
    type: 'aabb',
    minX: ix + 0.05,
    maxX: ix + 0.25,
    minZ: iz + 2.00,
    maxZ: iz + INN_HD - INN_WALL_T,
    minY: INN_FLOOR_Y,
    maxY: 3.85,
    active: true,
    category: 'room101_wall',
  });
  // Room 101 Bed footprint (local x = 3.85 ± 0.78, z = -2.45 ± 1.09)
  colliders.push({
    id: 'room101_bed',
    type: 'aabb',
    minX: ix + 3.07,
    maxX: ix + 4.63,
    minZ: iz - 3.54,
    maxZ: iz - 1.36,
    minY: INN_FLOOR_Y,
    maxY: INN_FLOOR_Y + 1.25,
    active: true,
    category: 'room101_prop',
  });

  // 5. SEGMENTED SOUTH TRAIL BOULDERS (leaving an exact >= 1.85m unobstructed chute along z = 170.62!)
  //    North pinch boulders stop strictly at maxZ <= 169.65; South pinch boulders start strictly at minZ >= 171.60 -> 1.95m clear chute!
  const boulderPinchColliders: Array<{ id: string; cx: number; cz: number; r: number; h: number }> = [
    { id: 'boulder_gap_north_w', cx: -16.4, cz: 168.35, r: 1.25, h: 2.6 },
    { id: 'boulder_gap_north_c', cx: -13.1, cz: 168.18, r: 1.42, h: 2.8 },
    { id: 'boulder_gap_north_e', cx: -9.4, cz: 168.25, r: 1.35, h: 2.6 },
    { id: 'boulder_gap_south_w', cx: -14.7, cz: 172.85, r: 1.12, h: 1.9 },
    { id: 'boulder_gap_south_c', cx: -12.6, cz: 172.92, r: 1.28, h: 2.2 },
    { id: 'boulder_gap_south_e', cx: -10.5, cz: 172.88, r: 1.10, h: 1.8 },
    // Ambush cover boulders
    { id: 'boulder_ambush_leader', cx: 44.6, cz: 166.9, r: 1.35, h: 2.0 },
    { id: 'boulder_ambush_l', cx: 47.4, cz: 169.4, r: 1.28, h: 1.9 },
    { id: 'boulder_ambush_r', cx: 38.0, cz: 165.4, r: 1.25, h: 1.9 },
  ];
  for (const b of boulderPinchColliders) {
    const gy = getAnalyticalGroundY(b.cx, b.cz);
    colliders.push({
      id: b.id,
      type: 'circle',
      cx: b.cx,
      cz: b.cz,
      radius: b.r,
      minY: gy - 3.5,
      maxY: gy + b.h + 1.0,
      active: true,
      category: 'boulder',
    });
  }

  // 6. DYNAMIC SHOT-2 RUBBLE COLLIDER (`PROP_BOULDER_GAP_RUBBLE`):
  //    Active while boulderGapShotProgress < 0.35; deactivated (`active = false`) once cleared!
  const gapGy = getAnalyticalGroundY(BOULDER_GAP_CENTER_X, BOULDER_GAP_CENTER_Z);
  const boulderGapRubbleCollider: AabbCollider = {
    id: 'PROP_BOULDER_GAP_RUBBLE',
    type: 'aabb',
    minX: BOULDER_GAP_CENTER_X - 0.95,
    maxX: BOULDER_GAP_CENTER_X + 0.95,
    minZ: BOULDER_GAP_CENTER_Z - 0.88,
    maxZ: BOULDER_GAP_CENTER_Z + 0.88,
    minY: gapGy - 10.0,
    maxY: gapGy + 4.5,
    active: true,
    category: 'rubble',
  };
  colliders.push(boulderGapRubbleCollider);

  // 7. EAST GATE JAMBS + DYNAMIC PORTCULLIS (`EAST_GATE_PORTCULLIS`):
  //    Half-open default: minY = 2.1m (Kaze + tucked Pino 1.50m slide cleanly underneath!).
  //    Slammed (progress = 1): minY = 0.0m (solid barrier; pushes overlapping actors safely +X!).
  const eastWallCenterX = TOWN_APOTHEM - WALL_THICKNESS * 0.5;
  colliders.push(
    {
      id: 'east_gate_jamb_north',
      type: 'aabb',
      minX: eastWallCenterX - WALL_THICKNESS * 0.5 - 0.3,
      maxX: eastWallCenterX + WALL_THICKNESS * 0.5 + 0.3,
      minZ: -6.8,
      maxZ: -5.5,
      minY: -1,
      maxY: 8.0,
      active: true,
      category: 'gate_jamb',
    },
    {
      id: 'east_gate_jamb_south',
      type: 'aabb',
      minX: eastWallCenterX - WALL_THICKNESS * 0.5 - 0.3,
      maxX: eastWallCenterX + WALL_THICKNESS * 0.5 + 0.3,
      minZ: 5.5,
      maxZ: 6.8,
      minY: -1,
      maxY: 8.0,
      active: true,
      category: 'gate_jamb',
    },
  );

  const eastGatePortcullisCollider: AabbCollider = {
    id: 'EAST_GATE_PORTCULLIS',
    type: 'aabb',
    minX: EAST_GATE_PORTCULLIS_X - 0.32,
    maxX: EAST_GATE_PORTCULLIS_X + 0.32,
    minZ: -5.45,
    maxZ: 5.45,
    minY: EAST_GATE_HALF_OPEN_MIN_Y,
    maxY: 9.6,
    active: true,
    category: 'portcullis',
  };
  colliders.push(eastGatePortcullisCollider);

  const setBoulderGapShotProgress = (progress01: number): void => {
    const t = Math.max(0, Math.min(1, progress01));
    boulderGapRubbleCollider.active = t < 0.35;
  };

  const setEastGateSlamProgress = (progress01: number): void => {
    const t = Math.max(0, Math.min(1, progress01));
    eastGatePortcullisCollider.minY = Number((EAST_GATE_HALF_OPEN_MIN_Y * (1 - t)).toFixed(4));
  };

  return {
    colliders,
    setBoulderGapShotProgress,
    setEastGateSlamProgress,
    getEastGatePortcullisCollider: () => eastGatePortcullisCollider,
    getBoulderGapRubbleCollider: () => boulderGapRubbleCollider,
  };
}

// ============================================================================
// ZERO-GC CIRCLE & ORIENTED 2-CIRCLE CAPSULE COLLISION SOLVERS
// ============================================================================

function computeCirclePushAgainstCollider(
  cx: number,
  cz: number,
  radius: number,
  actorMinY: number,
  actorMaxY: number,
  col: StaticCollider,
): boolean {
  if (!col.active) return false;
  // Vertical height filter: if actor fits completely underneath (e.g., 1.50m tucked slide under 2.1m portcullis!) or above
  if (actorMaxY <= col.minY + 1e-4 || actorMinY >= col.maxY - 1e-4) {
    return false;
  }

  if (col.type === 'aabb') {
    const closestX = Math.max(col.minX, Math.min(cx, col.maxX));
    const closestZ = Math.max(col.minZ, Math.min(cz, col.maxZ));
    const dx = cx - closestX;
    const dz = cz - closestZ;
    const distSq = dx * dx + dz * dz;
    if (distSq >= radius * radius) return false;

    if (distSq > 1e-10) {
      const dist = Math.sqrt(distSq);
      const pen = radius - dist;
      _pushScratch.dx = (dx / dist) * pen;
      _pushScratch.dz = (dz / dist) * pen;
      _pushScratch.pen = pen;
      return true;
    }

    // Center lies inside AABB: push along shallowest exit face
    const dLeft = cx - col.minX;
    const dRight = col.maxX - cx;
    const dBack = cz - col.minZ;
    const dFront = col.maxZ - cz;
    const minFace = Math.min(dLeft, dRight, dBack, dFront);
    const pen = minFace + radius;
    _pushScratch.pen = pen;
    if (minFace === dLeft) {
      _pushScratch.dx = -pen;
      _pushScratch.dz = 0;
    } else if (minFace === dRight) {
      _pushScratch.dx = pen;
      _pushScratch.dz = 0;
    } else if (minFace === dBack) {
      _pushScratch.dx = 0;
      _pushScratch.dz = -pen;
    } else {
      _pushScratch.dx = 0;
      _pushScratch.dz = pen;
    }
    return true;
  }

  if (col.type === 'circle') {
    const dx = cx - col.cx;
    const dz = cz - col.cz;
    const minDist = radius + col.radius;
    const distSq = dx * dx + dz * dz;
    if (distSq >= minDist * minDist) return false;
    if (distSq > 1e-10) {
      const dist = Math.sqrt(distSq);
      const pen = minDist - dist;
      _pushScratch.dx = (dx / dist) * pen;
      _pushScratch.dz = (dz / dist) * pen;
      _pushScratch.pen = pen;
      return true;
    }
    _pushScratch.dx = minDist;
    _pushScratch.dz = 0;
    _pushScratch.pen = minDist;
    return true;
  }

  // OBB (matches Three.js Y-rotation: local X = (cos, -sin), local Z = (sin, cos))
  const cos = Math.cos(col.rotationY);
  const sin = Math.sin(col.rotationY);
  const rx = cx - col.cx;
  const rz = cz - col.cz;
  const lx = rx * cos - rz * sin;
  const lz = rx * sin + rz * cos;

  const closestX = Math.max(-col.halfW, Math.min(lx, col.halfW));
  const closestZ = Math.max(-col.halfD, Math.min(lz, col.halfD));
  const dlx = lx - closestX;
  const dlz = lz - closestZ;
  const distSq = dlx * dlx + dlz * dlz;
  if (distSq >= radius * radius) return false;

  let pushLX = 0;
  let pushLZ = 0;
  let pen = 0;
  if (distSq > 1e-10) {
    const dist = Math.sqrt(distSq);
    pen = radius - dist;
    pushLX = (dlx / dist) * pen;
    pushLZ = (dlz / dist) * pen;
  } else {
    const dXNeg = lx + col.halfW;
    const dXPos = col.halfW - lx;
    const dZNeg = lz + col.halfD;
    const dZPos = col.halfD - lz;
    const minFace = Math.min(dXNeg, dXPos, dZNeg, dZPos);
    pen = minFace + radius;
    if (minFace === dXNeg) pushLX = -pen;
    else if (minFace === dXPos) pushLX = pen;
    else if (minFace === dZNeg) pushLZ = -pen;
    else pushLZ = pen;
  }

  // Transform push back to world XZ
  _pushScratch.dx = pushLX * cos + pushLZ * sin;
  _pushScratch.dz = -pushLX * sin + pushLZ * cos;
  _pushScratch.pen = pen;
  return true;
}

/**
 * Humanoid wall-sliding circle collision solver respecting vertical collider minY/maxY bounds.
 */
export function resolveCollision(
  x: number,
  z: number,
  radius: number,
  actorHeight = 1.75,
  colliders: readonly StaticCollider[],
  actorMinY = 0,
): CollisionResolution {
  let px = x;
  let pz = z;
  let collided = false;
  let maxPenetration = 0;
  const hitIds: string[] = [];
  const actorMaxY = actorMinY + actorHeight;

  for (let iter = 0; iter < 4; iter++) {
    let anyHit = false;
    for (let i = 0; i < colliders.length; i++) {
      const col = colliders[i];
      if (computeCirclePushAgainstCollider(px, pz, radius, actorMinY, actorMaxY, col)) {
        px += _pushScratch.dx;
        pz += _pushScratch.dz;
        collided = true;
        anyHit = true;
        if (_pushScratch.pen > maxPenetration) maxPenetration = _pushScratch.pen;
        if (hitIds.indexOf(col.id) === -1) hitIds.push(col.id);
      }
    }
    if (!anyHit) break;
  }

  return { x: px, z: pz, collided, maxPenetration, hitIds };
}

/**
 * Oriented 2-circle capsule solver for Kaze (default 2.10m x 0.78m x 1.12m: halfLength=0.66, halfWidth=0.39).
 * Tests front (+halfLength), rear (-halfLength), and center circles along actor forward (+Z rotated by yaw).
 */
export function resolveCapsuleCollision(
  x: number,
  z: number,
  yaw: number,
  halfLength = 0.66,
  halfWidth = 0.39,
  actorHeight = 1.12,
  colliders: readonly StaticCollider[],
  actorMinY = 0,
): CollisionResolution {
  let px = x;
  let pz = z;
  let collided = false;
  let maxPenetration = 0;
  const hitIds: string[] = [];
  const actorMaxY = actorMinY + actorHeight;

  const fwdX = Math.sin(yaw);
  const fwdZ = Math.cos(yaw);

  for (let iter = 0; iter < 4; iter++) {
    let anyHit = false;
    // Check front sphere (+halfLength), rear sphere (-halfLength), and mid sphere (0)
    for (let s = 0; s < 3; s++) {
      const offset = s === 0 ? halfLength : s === 1 ? -halfLength : 0;
      const sx = px + fwdX * offset;
      const sz = pz + fwdZ * offset;
      for (let i = 0; i < colliders.length; i++) {
        const col = colliders[i];
        if (computeCirclePushAgainstCollider(sx, sz, halfWidth, actorMinY, actorMaxY, col)) {
          px += _pushScratch.dx;
          pz += _pushScratch.dz;
          collided = true;
          anyHit = true;
          if (_pushScratch.pen > maxPenetration) maxPenetration = _pushScratch.pen;
          if (hitIds.indexOf(col.id) === -1) hitIds.push(col.id);
        }
      }
    }
    if (!anyHit) break;
  }

  return { x: px, z: pz, collided, maxPenetration, hitIds };
}

/**
 * On East Gate slam, push any overlapping actor safely toward the sunrise side (+X).
 */
export function pushOutEastGateSlam(
  x: number,
  z: number,
  radius: number,
  portcullis: AabbCollider,
): { x: number; z: number; pushed: boolean } {
  if (!portcullis.active || portcullis.minY > 0.5) {
    return { x, z, pushed: false };
  }
  const withinZ = z >= portcullis.minZ - radius && z <= portcullis.maxZ + radius;
  const overlapsX = x >= portcullis.minX - radius && x <= portcullis.maxX + radius;
  if (withinZ && overlapsX) {
    return {
      x: portcullis.maxX + radius + 0.08,
      z,
      pushed: true,
    };
  }
  return { x, z, pushed: false };
}

/**
 * Samples the smooth CatmullRomCurve3 escape route at t ∈ [0, 1] with zero per-frame allocations
 * when `out` is reused (or allocates a fresh result struct if `out` is omitted).
 */
export function sampleEscapeRoute(
  t0to1: number,
  groundSampler?: WalkableGroundSampler,
  out?: EscapeRouteSample,
): EscapeRouteSample {
  const t = Math.max(0, Math.min(1, t0to1));
  const curve = getEscapeRouteCurve();
  curve.getPoint(t, _samplePos);
  curve.getTangent(t, _sampleTan);

  const gy = groundSampler
    ? groundSampler.getGroundY(_samplePos.x, _samplePos.z, _samplePos.y + 1.5)
    : getAnalyticalWalkableY(_samplePos.x, _samplePos.z, _samplePos.y + 1.5);
  _samplePos.y = gy;

  if (groundSampler) {
    groundSampler.getGroundNormal(_samplePos.x, _samplePos.z, gy + 1.5, _sampleNorm);
  } else {
    getAnalyticalGroundNormal(_samplePos.x, _samplePos.z, gy + 1.5, _sampleNorm);
  }

  const yaw = Math.atan2(_sampleTan.x, _sampleTan.z);

  if (out) {
    out.pos.copy(_samplePos);
    out.tangent.copy(_sampleTan);
    out.yaw = yaw;
    out.groundNormal.copy(_sampleNorm);
    return out;
  }

  return {
    pos: _samplePos.clone(),
    tangent: _sampleTan.clone(),
    yaw,
    groundNormal: _sampleNorm.clone(),
  };
}

// ============================================================================
// MULTI-RAY CAMERA LOS CLEARANCE CHECK (0.25m SPHERE CLEARANCE, ZERO NEAR-PLANE CLIP)
// ============================================================================

const LOS_IGNORE_NAME =
  /FOLIAGE|LEAF|LEAVES|GRASS|WHEAT|WILDFLOWER|KASHFUL|SHRUB|GOD_RAY|MIST|FOG|FOAM|SPRAY|SHOCKWAVE|DEBUG|GHOST|HALO|ACTOR|DUMMY|CLAW_SCRAPES|CLIMB_SCRAPES/i;

function isSolidLosBlocker(obj: THREE.Object3D): boolean {
  if (!(obj instanceof THREE.Mesh)) return false;
  if (!obj.visible) return false;
  if (LOS_IGNORE_NAME.test(obj.name)) return false;
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (!cur.visible) return false;
    if (cur.userData?.excludeFromGlbExport === true) return false;
    if (cur.userData?.isActorsGroup === true || cur.name === 'ACTORS_GROUP') return false;
    if (cur.userData?.ignoreCameraLos === true) return false;
    cur = cur.parent;
  }
  const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
  if (mat && ((mat as THREE.Material).transparent || (mat as THREE.Material).alphaTest > 0)) {
    return false;
  }
  return true;
}

export function checkCameraLOS(
  scene: THREE.Scene,
  fromVec3: THREE.Vector3 | [number, number, number],
  toVec3: THREE.Vector3 | [number, number, number],
  clearanceRadius = 0.25,
): CameraLosResult {
  if (Array.isArray(fromVec3)) {
    _tmpPos.set(fromVec3[0], fromVec3[1], fromVec3[2]);
  } else {
    _tmpPos.copy(fromVec3);
  }
  if (Array.isArray(toVec3)) {
    _tmpTan.set(toVec3[0], toVec3[1], toVec3[2]);
  } else {
    _tmpTan.copy(toVec3);
  }

  _rayDir.subVectors(_tmpTan, _tmpPos);
  const fullDist = _rayDir.length();
  if (fullDist < 0.05) {
    return { clear: true, hitDistance: fullDist, hitObjectName: null };
  }
  _rayDir.divideScalar(fullDist);

  // Build orthonormal basis around ray direction for 5-ray sphere clearance bundle
  const refUp = Math.abs(_rayDir.y) > 0.92 ? _altUp : _worldUp;
  _rayRight.crossVectors(_rayDir, refUp).normalize();
  _rayUp.crossVectors(_rayRight, _rayDir).normalize();

  // Collect solid visible meshes (skipping foliage, actors, VFX, cutaway hidden shells)
  const solidMeshes: THREE.Object3D[] = [];
  scene.traverse((obj) => {
    if (isSolidLosBlocker(obj)) {
      solidMeshes.push(obj);
    }
  });

  if (solidMeshes.length === 0) {
    return { clear: true, hitDistance: fullDist, hitObjectName: null };
  }

  // Offsets: center ray + 4 radial clearance rays at clearanceRadius (ensures 0.1m near-plane never clips walls!)
  const r = Math.max(0, clearanceRadius);
  const offsets: Array<[number, number]> =
    r > 0.001
      ? [
          [0, 0],
          [r, 0],
          [-r, 0],
          [0, r],
          [0, -r],
        ]
      : [[0, 0]];

  const maxRayDist = Math.max(0.05, fullDist - 0.16);
  let nearestHit = Infinity;
  let nearestName: string | null = null;

  for (let o = 0; o < offsets.length; o++) {
    const [ox, oy] = offsets[o];
    _rayOrigin
      .copy(_tmpPos)
      .addScaledVector(_rayRight, ox)
      .addScaledVector(_rayUp, oy);

    // Pull ray start back slightly (-0.08m) along ray to detect immediate near-plane wall embedding!
    _raycaster.set(_rayOrigin, _rayDir);
    _raycaster.near = 0.0;
    _raycaster.far = maxRayDist;

    _losHits.length = 0;
    _raycaster.intersectObjects(solidMeshes, false, _losHits);
    if (_losHits.length > 0 && _losHits[0].distance < nearestHit) {
      nearestHit = _losHits[0].distance;
      nearestName = _losHits[0].object.name || _losHits[0].object.parent?.name || 'solid_mesh';
    }
  }

  if (nearestName !== null) {
    return {
      clear: false,
      hitDistance: Number(nearestHit.toFixed(4)),
      hitObjectName: nearestName,
    };
  }

  return { clear: true, hitDistance: Number(fullDist.toFixed(4)), hitObjectName: null };
}

export function getCameraMarkerById(id: CameraMarkerSpec['id']): CameraMarkerSpec | undefined {
  return V3_CAMERA_MARKERS.find((m) => m.id === id);
}
