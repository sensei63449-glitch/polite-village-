import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { WorldMaterialBank } from '../engine/materials';
import { createPRNG } from '../engine/prng';
import {
  HERO_INN_LOT,
  WALL_INNER_APOTHEM,
  computeObbOverlap2D,
  getOctagonApothemDist,
  registerSolidFootprint,
  type OrientedRect2D,
} from '../engine/spatialLock';
import {
  createHousePrefabLibrary,
  createUnitArchedDoorGeometries,
  createUnitShutterGeometries,
  type HousePrefabType,
  type MergedPrefabKit,
} from './housePrefabs';

/**
 * Pass 2/3 — Tightened 12 Radial Urban Blocks + Wall-to-Wall Archway Bridges + Reserved Hero Inn Pad.
 *
 * Pass 3 Enclosure Upgrades:
 * - Main Avenue frontages pulled strictly inward to |z| = 6.0m (9.0m cambered driving lane + 1.5m raised sidewalks each side).
 * - Rowhouses packed shoulder-to-shoulder (0.12m party-wall seam) with intentional 3.2m cross-alleys (including Inn Lane).
 * - Both Main Avenue & N/S Radial TYPE_E_ARCHWAY_BRIDGE piers lock directly wall-to-wall into flanking houses
 *   with zero floating gaps while maintaining 9.1m driving clearance & 4.25m+ overhead arch height.
 * - Exports exact street-facing BuildingFrontageAnchor[] so Pass 3 wall gaslamps, hanging shop signs,
 *   shutter bars, notice boards, and sidewalk props seat flush against real stone plinths.
 */

export interface PlacedBuildingRecord {
  id: string;
  prefab: HousePrefabType;
  swapIndex: 0 | 1 | 2 | 3;
  warmWindow: boolean;
  x: number;
  z: number;
  rotationY: number;
  width: number;
  depth: number;
  maxHeight: number;
  embedDepth: number;
}

export interface BuildingFrontageAnchor {
  buildingId: string;
  prefab: HousePrefabType;
  zone: 'main_ave' | 'market' | 'radial' | 'gate_plaza';
  /** World position of the center of the street-facing stone plinth wall */
  wallX: number;
  wallZ: number;
  /** Unit outward normal pointing from the facade into the street */
  normalX: number;
  normalZ: number;
  /** Facade width along tangent */
  width: number;
  rotationY: number;
}

interface WorldShutterInstance {
  hingeX: number;
  hingeY: number;
  hingeZ: number;
  baseYaw: number;
  side: 'left' | 'right';
  width: number;
  height: number;
}

interface WorldDoorInstance {
  hingeX: number;
  hingeY: number;
  hingeZ: number;
  baseYaw: number;
  width: number;
  height: number;
  /** Deterministic inward swing angle in radians during daytime (0 = stays closed) */
  dayOpenAngle: number;
}

export interface TownBlocksBuildResult {
  townBlocksGroup: THREE.Group;
  shutterGroup: THREE.Group;
  doorGroup: THREE.Group;
  frontageAnchors: BuildingFrontageAnchor[];
  placedCount: number;
  shutterCount: number;
  doorCount: number;
  /** Smoothly updates rotatable left/right shutter instances (0 = open daylight, 1 = slammed Night lockdown) */
  setShutterClosure: (closure01: number) => void;
  /** Smoothly updates rotatable arched street doors (0 = all shut at Dusk/Night, 1 = select doors open in Daytime) */
  setDoorOpenFactor: (open01: number) => void;
}

/**
 * Checks if a candidate building footprint stays cleanly inside the town blocks
 * without encroaching on Main Avenue (|z| < 5.95m), Market Square (r < 28.0m),
 * Gate Plaza, radial spokes, the 6m Perimeter Ring Lane, the reserved Hero Inn lot,
 * or any already-placed building.
 */
function isPlacementClear(
  cand: OrientedRect2D,
  placedObbs: OrientedRect2D[],
  options: {
    allowSpokeProximity?: boolean;
    allowMidAlley?: boolean;
    minGap?: number;
  } = {},
): boolean {
  const { allowSpokeProximity = false, allowMidAlley = false, minGap = 0.08 } = options;

  const cos = Math.cos(cand.rotationY);
  const sin = Math.sin(cand.rotationY);
  const checkPts: Array<[number, number]> = [[cand.cx, cand.cz]];

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const lx = sx * (cand.halfW + 0.05);
      const lz = sz * (cand.halfD + 0.05);
      checkPts.push([
        cand.cx + lx * cos + lz * sin,
        cand.cz - lx * sin + lz * cos,
      ]);
    }
  }

  for (const [px, pz] of checkPts) {
    // 1. Inside inner fortress wall minus 6.0m Perimeter Ring Lane (max apothem = 144.8m)
    const oct = getOctagonApothemDist(px, pz);
    if (oct > WALL_INNER_APOTHEM - 6.4) return false;

    // 2. Clear of Central Pottery Market Square (r = 28.0m)
    const r = Math.hypot(px, pz);
    if (r < 27.9) return false;

    // 3. Clear of West Gate Plaza staging court (x = -152..-119, |z| < 18.0)
    if (px < -118.8 && Math.abs(pz) < 18.0) return false;

    // 4. Clear of Main Avenue 9.0m road + 1.5m raised sidewalks each side (|z| < 5.92m)
    if (Math.abs(pz) < 5.92) return false;

    // 5. Clear of East Exit approach court (x > 128, |z| < 11.2)
    if (px > 128 && Math.abs(pz) < 11.2) return false;

    // 6. Clear of North & South radial avenues (9.0m/7.2m clear depending on bridge proximity)
    if (!allowSpokeProximity && Math.abs(px) < 4.55) return false;

    // 7. Clear of 45° diagonal radial spokes (7.2m total street + curbs -> ±3.55m)
    if (!allowSpokeProximity) {
      const d1 = Math.abs(px - pz) * Math.SQRT1_2;
      const d2 = Math.abs(px + pz) * Math.SQRT1_2;
      if (d1 < 3.55 || d2 < 3.55) return false;
    }

    // 8. Preserve the 3.2m mid-ring cross-alley loop around r = 84.5m..87.8m
    if (!allowMidAlley && r > 84.4 && r < 87.9) return false;
  }

  // 9. Strictly preserve the 12m x 10m Hero Ground-Floor Inn lot at (-68, +44) + 3.0m Inn Lane clearance
  const innObb: OrientedRect2D = {
    cx: HERO_INN_LOT.x,
    cz: HERO_INN_LOT.z,
    halfW: HERO_INN_LOT.width * 0.5 + 3.0,
    halfD: HERO_INN_LOT.depth * 0.5 + 3.0,
    rotationY: HERO_INN_LOT.rotationY,
  };
  if (computeObbOverlap2D(cand, innObb, 0) > 0) return false;

  // 10. Zero overlap with any previously committed building (shoulder-to-shoulder tight party walls!)
  for (const other of placedObbs) {
    if (computeObbOverlap2D(cand, other, minGap) > 0) return false;
  }

  return true;
}

function buildHeroInnFoundationPad(materials: WorldMaterialBank): THREE.Group {
  const padGroup = new THREE.Group();
  padGroup.name = 'HERO_INN_RESERVED_PAD';

  // Embedded -0.4m stone plinth foundation matching Pass 4 Hero Inn exact footprint (12.0m x 10.0m)
  const plinth = new THREE.Mesh(
    new RoundedBoxGeometry(HERO_INN_LOT.width, 0.58, HERO_INN_LOT.depth, 2, 0.05),
    materials.housePlinthStone,
  );
  plinth.position.set(HERO_INN_LOT.x, 0.09, HERO_INN_LOT.z);
  plinth.receiveShadow = true;
  plinth.castShadow = true;
  padGroup.add(plinth);

  // Corner quoin guide bollards marking the 12m x 10m reserved Inn corners
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const marker = new THREE.Mesh(
        new RoundedBoxGeometry(0.45, 0.42, 0.45, 1, 0.03),
        materials.fortressStone,
      );
      marker.position.set(
        HERO_INN_LOT.x + sx * (HERO_INN_LOT.width * 0.5 - 0.25),
        0.38,
        HERO_INN_LOT.z + sz * (HERO_INN_LOT.depth * 0.5 - 0.25),
      );
      marker.castShadow = true;
      marker.receiveShadow = true;
      padGroup.add(marker);
    }
  }

  return padGroup;
}

export function buildTownBlocksPass2(
  materials: WorldMaterialBank,
): TownBlocksBuildResult {
  const townBlocksGroup = new THREE.Group();
  townBlocksGroup.name = 'TOWN_BLOCKS_PASS2_KIT';

  const rng = createPRNG(202603);
  const prefabs = createHousePrefabLibrary();
  const placements: PlacedBuildingRecord[] = [];
  const placedObbs: OrientedRect2D[] = [];
  const frontageAnchors: BuildingFrontageAnchor[] = [];

  let lastSwapPicked: number = -1;
  const pickSwap = (preferBrick = false): 0 | 1 | 2 | 3 => {
    const r = rng();
    let candidate: 0 | 1 | 2 | 3;
    if (preferBrick && r > 0.45) candidate = 3;
    else if (r < 0.27) candidate = 0;
    else if (r < 0.53) candidate = 1;
    else if (r < 0.78) candidate = 2;
    else candidate = 3;
    if (candidate === lastSwapPicked) {
      // Shift across Style A (0/1 terracotta) <-> Style B (2/3 dark slate) so neighbors alternate cleanly
      candidate = ((candidate + (rng() < 0.65 ? 2 : 1)) % 4) as 0 | 1 | 2 | 3;
    }
    lastSwapPicked = candidate;
    return candidate;
  };

  let idCounter = 1;
  const tryPlace = (
    prefabType: HousePrefabType,
    x: number,
    z: number,
    rotationY: number,
    swapIndex: 0 | 1 | 2 | 3,
    options: {
      allowSpokeProximity?: boolean;
      allowMidAlley?: boolean;
      minGap?: number;
      anchorZone?: BuildingFrontageAnchor['zone'];
      forceWarmWindow?: boolean;
    } = {},
  ): boolean => {
    const kit = prefabs[prefabType];
    const cand: OrientedRect2D = {
      cx: x,
      cz: z,
      halfW: kit.width * 0.5,
      halfD: kit.depth * 0.5,
      rotationY,
    };
    if (!isPlacementClear(cand, placedObbs, options)) {
      return false;
    }

    // Anti-copy-paste neighbor guard: if a close neighbor (< 12m) shares this exact swapIndex, rotate style!
    let finalSwap: 0 | 1 | 2 | 3 = swapIndex;
    const neighborSwaps = new Set<number>();
    for (let i = placements.length - 1; i >= 0; i--) {
      const prev = placements[i];
      const dx = prev.x - x;
      const dz = prev.z - z;
      if (dx * dx + dz * dz < 144) {
        neighborSwaps.add(prev.swapIndex);
      }
    }
    if (neighborSwaps.has(finalSwap)) {
      // Prefer switching roof family first (Terracotta 0/1 <-> Dark Slate 2/3)
      const order: Array<0 | 1 | 2 | 3> = [
        ((finalSwap + 2) % 4) as 0 | 1 | 2 | 3,
        ((finalSwap + 3) % 4) as 0 | 1 | 2 | 3,
        ((finalSwap + 1) % 4) as 0 | 1 | 2 | 3,
      ];
      for (const alt of order) {
        if (!neighborSwaps.has(alt)) {
          finalSwap = alt;
          break;
        }
      }
    }

    placedObbs.push(cand);
    const id = `${prefabType}_${String(idCounter++).padStart(3, '0')}`;
    const warmWindow =
      options.forceWarmWindow !== undefined
        ? options.forceWarmWindow
        : rng() < (options.anchorZone === 'main_ave' || options.anchorZone === 'market' ? 0.58 : 0.36);

    placements.push({
      id,
      prefab: prefabType,
      swapIndex: finalSwap,
      warmWindow,
      x,
      z,
      rotationY,
      width: kit.width,
      depth: kit.depth,
      maxHeight: kit.maxHeight,
      embedDepth: kit.embedDepth,
    });

    if (options.anchorZone) {
      // Outward front (+Z local) normal in world XZ is (sin(rotY), cos(rotY))
      const nx = Math.sin(rotationY);
      const nz = Math.cos(rotationY);
      const frontDist = kit.depth * 0.5 + 0.08;
      frontageAnchors.push({
        buildingId: id,
        prefab: prefabType,
        zone: options.anchorZone,
        wallX: x + nx * frontDist,
        wallZ: z + nz * frontDist,
        normalX: nx,
        normalZ: nz,
        width: kit.width,
        rotationY,
      });
    }
    return true;
  };

  // =========================================================================
  // 1. HERO MAIN AVENUE & RADIAL ARCHWAY BRIDGES (EDGE-TO-EDGE ABUTMENT LOCK)
  // =========================================================================
  // Bridge depth = 3.6m (spans ±1.80m along roadway); outer stone abutment piers extend ±4.55m..±7.25m
  // so they seal cleanly past the ±6.0m street wall line between flanking rowhouses with ZERO blocked doors/windows!
  const bridgeSpecs: Array<{ x: number; z: number; rotY: number; swap: 0 | 1 | 2 | 3 }> = [
    // Hero West Main Avenue Archway Bridge (x = -57.8 .. -54.2)
    { x: -56, z: 0, rotY: Math.PI * 0.5, swap: 2 },
    // East Main Avenue Archway Bridge (x = +56.2 .. +59.8)
    { x: 58, z: 0, rotY: Math.PI * 0.5, swap: 0 },
    // North & South Radial Avenue Archway Bridges (z = ±62.2 .. ±65.8)
    { x: 0, z: -64, rotY: 0, swap: 2 },
    { x: 0, z: 64, rotY: 0, swap: 1 },
  ];

  const bridgeKit = prefabs.TYPE_E_ARCHWAY_BRIDGE;
  for (let i = 0; i < bridgeSpecs.length; i++) {
    const bs = bridgeSpecs[i];
    const id = `TYPE_E_ARCHWAY_BRIDGE_0${i + 1}`;
    // Register bridge OBB FIRST so zero rowhouse or background infill can ever clip a bridge pier or bury an opening!
    placedObbs.push({
      cx: bs.x,
      cz: bs.z,
      halfW: bridgeKit.width * 0.5,
      halfD: bridgeKit.depth * 0.5,
      rotationY: bs.rotY,
    });
    placements.push({
      id,
      prefab: 'TYPE_E_ARCHWAY_BRIDGE',
      swapIndex: bs.swap,
      warmWindow: false,
      x: bs.x,
      z: bs.z,
      rotationY: bs.rotY,
      width: bridgeKit.width,
      depth: bridgeKit.depth,
      maxHeight: bridgeKit.maxHeight,
      embedDepth: bridgeKit.embedDepth,
    });
  }

  // =========================================================================
  // 2. MAIN AVENUE SHOULDER-TO-SHOULDER FRONTAGE (|z| = 6.0m EXACT!)
  // =========================================================================
  // True 9.0m driving width + 1.5m raised sidewalks each side -> front walls at |z| = 6.0m.
  // Deliberate 3.4m cross-alleys at x = -86m (Inn Lane turnoff) & x = +86m.
  // Flanking houses meet BOTH Main Avenue Archway Bridges cleanly edge-to-edge (0.15m seam, ZERO blocked doors/windows!).
  const mainAveRow: Array<{
    x: number;
    prefab: HousePrefabType;
    southPrefab?: HousePrefabType;
    warm?: boolean;
  }> = [
    // West Main Avenue — West of Inn Lane cross-alley
    { x: -114.4, prefab: 'TYPE_B_TOWNHOUSE_3F' },
    { x: -107.2, prefab: 'TYPE_B_TOWNHOUSE_3F' },
    { x: -99.5, prefab: 'TYPE_A_SHOP_2F', warm: true },
    { x: -91.8, prefab: 'TYPE_B_TOWNHOUSE_3F' },
    // [3.5m Cross-Alley / Inn Lane turnoff from x = -88.3 to -84.4]
    // West Main Avenue — Inn Lane Corner to West Archway Bridge (-57.8..-54.2)
    { x: -79.3, prefab: 'TYPE_C_CORNER_3F', southPrefab: 'TYPE_A_SHOP_2F', warm: true },
    { x: -70.1, prefab: 'TYPE_A_SHOP_2F', warm: true },
    { x: -61.95, prefab: 'TYPE_A_SHOP_2F', warm: true }, // Flush beside West Bridge (-57.8), frames Hero Pottery Cart!
    // [West Archway Bridge occupies x = -57.8 .. -54.2 wall-to-wall with zero blocked windows!]
    { x: -50.55, prefab: 'TYPE_B_TOWNHOUSE_3F', warm: true }, // Flush East of West Bridge (-54.2)
    { x: -43.35, prefab: 'TYPE_B_TOWNHOUSE_3F', warm: true },
    // East Main Avenue — Market Square to East Archway Bridge (+56.2..+59.8)
    { x: 43.8, prefab: 'TYPE_A_SHOP_2F', warm: true },
    { x: 52.0, prefab: 'TYPE_A_SHOP_2F', warm: true }, // Flush West of East Bridge (+56.2)
    // [East Archway Bridge occupies x = +56.2 .. +59.8 wall-to-wall with zero blocked windows!]
    { x: 63.95, prefab: 'TYPE_A_SHOP_2F', warm: true }, // Flush East of East Bridge (+59.8)
    { x: 72.15, prefab: 'TYPE_A_SHOP_2F', warm: false },
    { x: 80.35, prefab: 'TYPE_A_SHOP_2F', warm: true },
    // [3.6m East Cross-Alley from x = +84.4 to +88.0]
    { x: 92.1, prefab: 'TYPE_A_SHOP_2F', warm: true },
    { x: 99.8, prefab: 'TYPE_B_TOWNHOUSE_3F' },
    { x: 107.0, prefab: 'TYPE_B_TOWNHOUSE_3F' },
    { x: 114.7, prefab: 'TYPE_A_SHOP_2F', warm: true },
    { x: 122.4, prefab: 'TYPE_B_TOWNHOUSE_3F' },
  ];

  for (const slot of mainAveRow) {
    for (const side of [-1, 1]) {
      const prefabType = side > 0 && slot.southPrefab ? slot.southPrefab : slot.prefab;
      const kit = prefabs[prefabType];
      // Exact |z| = 6.0m facade wall facing inward toward Main Avenue (North faces +Z yaw=0, South faces -Z yaw=PI)
      const x = side > 0 && slot.southPrefab ? slot.x - 1.0 : slot.x;
      const z = side * (6.0 + kit.depth * 0.5);
      const yaw = side < 0 ? 0 : Math.PI;
      tryPlace(prefabType, x, z, yaw, pickSwap(), {
        allowSpokeProximity: true,
        allowMidAlley: true,
        minGap: 0.1,
        anchorZone: 'main_ave',
        forceWarmWindow: slot.warm,
      });
    }
  }

  // =========================================================================
  // 3. NORTH & SOUTH RADIAL AVENUES (EDGE-TO-EDGE WITH N/S ARCHWAY BRIDGES!)
  // =========================================================================
  const nsAveRow: Array<{ z: number; prefab: HousePrefabType }> = [
    // North Radial Avenue (North Archway Bridge occupies z = -65.8 .. -62.2)
    { z: -43.3, prefab: 'TYPE_B_TOWNHOUSE_3F' },
    { z: -50.5, prefab: 'TYPE_B_TOWNHOUSE_3F' },
    { z: -58.05, prefab: 'TYPE_A_SHOP_2F' }, // Flush South of North Bridge (-62.2)
    // [North Archway Bridge occupies z = -65.8 .. -62.2]
    { z: -69.95, prefab: 'TYPE_A_SHOP_2F' }, // Flush North of North Bridge (-65.8)
    { z: -78.15, prefab: 'TYPE_A_SHOP_2F' },
    // [Mid-ring cross-alley gap around r = 86m]
    { z: -93.0, prefab: 'TYPE_A_SHOP_2F' },
    { z: -100.7, prefab: 'TYPE_B_TOWNHOUSE_3F' },
    { z: -107.9, prefab: 'TYPE_B_TOWNHOUSE_3F' },
    { z: -115.6, prefab: 'TYPE_A_SHOP_2F' },
    { z: -123.3, prefab: 'TYPE_B_TOWNHOUSE_3F' },
    // South Radial Avenue (South Archway Bridge occupies z = +62.2 .. +65.8)
    { z: 43.3, prefab: 'TYPE_B_TOWNHOUSE_3F' },
    { z: 50.5, prefab: 'TYPE_B_TOWNHOUSE_3F' },
    { z: 58.05, prefab: 'TYPE_A_SHOP_2F' }, // Flush North of South Bridge (+62.2)
    // [South Archway Bridge occupies z = +62.2 .. +65.8]
    { z: 69.95, prefab: 'TYPE_A_SHOP_2F' }, // Flush South of South Bridge (+65.8)
    { z: 78.15, prefab: 'TYPE_A_SHOP_2F' },
    // [Mid-ring cross-alley gap around r = 86m]
    { z: 93.0, prefab: 'TYPE_A_SHOP_2F' },
    { z: 100.7, prefab: 'TYPE_B_TOWNHOUSE_3F' },
    { z: 107.9, prefab: 'TYPE_B_TOWNHOUSE_3F' },
    { z: 115.6, prefab: 'TYPE_A_SHOP_2F' },
    { z: 123.3, prefab: 'TYPE_B_TOWNHOUSE_3F' },
  ];

  for (const slot of nsAveRow) {
    const kit = prefabs[slot.prefab];
    for (const side of [-1, 1]) {
      // Exact |x| = 6.0m facade wall facing inward toward N/S radial road (West faces +X yaw=+PI/2, East faces -X yaw=-PI/2)
      const x = side * (6.0 + kit.depth * 0.5);
      const yaw = side < 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      tryPlace(slot.prefab, x, slot.z, yaw, pickSwap(), {
        allowSpokeProximity: true,
        allowMidAlley: false,
        minGap: 0.1,
        anchorZone: 'radial',
      });
    }
  }

  // =========================================================================
  // 4. INNER MARKET SQUARE RING (Tightly Ringing r = 28m Concentric Pavers)
  // =========================================================================
  for (let s = 0; s < 8; s++) {
    const midAngle = ((s + 0.5) * Math.PI) / 4;
    const cornerR = 35.6;
    const cx = Math.cos(midAngle) * cornerR;
    const cz = Math.sin(midAngle) * cornerR;
    const faceOriginYaw = Math.atan2(-cx, -cz);
    tryPlace('TYPE_C_CORNER_3F', cx, cz, faceOriginYaw, pickSwap(), {
      allowSpokeProximity: true,
      minGap: 0.12,
      anchorZone: 'market',
    });
  }

  for (let s = 0; s < 8; s++) {
    const baseAngle = ((s + 0.5) * Math.PI) / 4;
    for (const dAng of [-0.25, 0.25]) {
      const ang = baseAngle + dAng;
      const r = 35.4;
      const x = Math.cos(ang) * r;
      const z = Math.sin(ang) * r;
      const yaw = Math.atan2(-x, -z);
      tryPlace('TYPE_A_SHOP_2F', x, z, yaw, pickSwap(), {
        allowSpokeProximity: true,
        minGap: 0.12,
        anchorZone: 'market',
      });
    }
  }

  // =========================================================================
  // 5. WEST GATE PLAZA FLANKING ROWHOUSES (Framing Gate Plaza at x = -126..-142)
  // =========================================================================
  for (const side of [-1, 1]) {
    for (const gx of [-124, -132.5, -141]) {
      const prefab: HousePrefabType = gx === -132.5 ? 'TYPE_A_SHOP_2F' : 'TYPE_B_TOWNHOUSE_3F';
      const kit = prefabs[prefab];
      const gz = side * (18.4 + kit.depth * 0.5);
      const yaw = side < 0 ? 0 : Math.PI;
      tryPlace(prefab, gx, gz, yaw, pickSwap(), {
        allowSpokeProximity: true,
        allowMidAlley: true,
        minGap: 0.12,
        anchorZone: 'gate_plaza',
      });
    }
  }

  // =========================================================================
  // 6. OUTER PERIMETER RING (TYPE_D_PERIMETER_4F Tenements — Strictly < 15.0m)
  // =========================================================================
  const outerRingApothem = WALL_INNER_APOTHEM - 11.8;
  const sideSpan = 2 * outerRingApothem * Math.tan(Math.PI / 8);

  for (let k = 0; k < 8; k++) {
    const normalAngle = (k * Math.PI) / 4;
    const outX = Math.cos(normalAngle);
    const outZ = Math.sin(normalAngle);
    const tanX = -outZ;
    const tanZ = outX;
    const faceOutYaw = Math.atan2(outX, outZ);

    for (let s = -sideSpan * 0.45; s <= sideSpan * 0.45; s += 11.35) {
      const px = outX * outerRingApothem + tanX * s;
      const pz = outZ * outerRingApothem + tanZ * s;
      const useTenement = rng() < 0.80;
      tryPlace(
        useTenement ? 'TYPE_D_PERIMETER_4F' : 'TYPE_B_TOWNHOUSE_3F',
        px,
        pz,
        faceOutYaw,
        pickSwap(useTenement),
        { minGap: 0.12 },
      );
    }
  }

  // =========================================================================
  // 7. DIAGONAL RADIAL SPOKES (45°/135°/225°/315°) + MID-RING ALLEYS & POCKET YARDS
  // =========================================================================
  const diagAngles = [
    Math.PI * 0.25,
    Math.PI * 0.75,
    Math.PI * 1.25,
    Math.PI * 1.75,
  ];
  const diagRadialSteps = [46, 53.5, 61, 68.5, 76, 93, 100.5, 108, 115.5, 123];

  for (const ang of diagAngles) {
    const dirX = Math.cos(ang);
    const dirZ = Math.sin(ang);
    const perpX = -dirZ;
    const perpZ = dirX;

    for (const r of diagRadialSteps) {
      for (const side of [-1, 1]) {
        const isCornerJunction = r === 93 || r === 76;
        const prefab: HousePrefabType = isCornerJunction
          ? 'TYPE_C_CORNER_3F'
          : rng() < 0.65
            ? 'TYPE_B_TOWNHOUSE_3F'
            : 'TYPE_A_SHOP_2F';
        const kit = prefabs[prefab];
        // Tightened diagonal street: 7.2m clear street + curbs -> front at ±3.65m
        const latOffset = side * (3.65 + kit.depth * 0.5);
        const x = dirX * r + perpX * latOffset;
        const z = dirZ * r + perpZ * latOffset;
        const faceSpokeYaw = Math.atan2(-perpX * side, -perpZ * side);
        tryPlace(prefab, x, z, faceSpokeYaw, pickSwap(), {
          minGap: 0.10,
          anchorZone: r < 80 ? 'radial' : undefined,
        });
      }
    }
  }

  // Dense perimeter-ringed cross-alley facades along r = 86m alley & inner courtyard walls
  for (let s = 0; s < 8; s++) {
    const sectorCenter = ((s + 0.5) * Math.PI) / 4;

    // Inner mid-ring face (r = 76.5m, facing outward onto the 3.2m mid-ring alley)
    for (const da of [-0.19, -0.06, 0.06, 0.19]) {
      const ang = sectorCenter + da;
      const r = 76.8;
      const x = Math.cos(ang) * r;
      const z = Math.sin(ang) * r;
      const yaw = Math.atan2(x, z);
      tryPlace(rng() < 0.65 ? 'TYPE_B_TOWNHOUSE_3F' : 'TYPE_A_SHOP_2F', x, z, yaw, pickSwap(), {
        minGap: 0.10,
      });
    }

    // Outer mid-ring face (r = 94.8m, facing inward onto the 3.2m mid-ring alley)
    for (const da of [-0.22, -0.11, 0.0, 0.11, 0.22]) {
      const ang = sectorCenter + da;
      const r = 94.8;
      const x = Math.cos(ang) * r;
      const z = Math.sin(ang) * r;
      const yaw = Math.atan2(-x, -z);
      tryPlace(rng() < 0.7 ? 'TYPE_B_TOWNHOUSE_3F' : 'TYPE_A_SHOP_2F', x, z, yaw, pickSwap(), {
        minGap: 0.10,
      });
    }

    // Secondary outer courtyard ring flankers (r = 115.5m)
    for (const da of [-0.24, -0.12, 0.0, 0.12, 0.24]) {
      const ang = sectorCenter + da;
      const r = 115.5;
      const x = Math.cos(ang) * r;
      const z = Math.sin(ang) * r;
      const yaw = Math.atan2(-x, -z);
      tryPlace(rng() < 0.55 ? 'TYPE_B_TOWNHOUSE_3F' : 'TYPE_A_SHOP_2F', x, z, yaw, pickSwap(), {
        minGap: 0.10,
      });
    }

    // Inner wedge infill (r = 57m) forming tight pocket courtyards behind Market Square
    for (const da of [-0.16, 0.0, 0.16]) {
      const ang = sectorCenter + da;
      const r = 57.0;
      const x = Math.cos(ang) * r;
      const z = Math.sin(ang) * r;
      const yaw = Math.atan2(-x, -z);
      tryPlace('TYPE_B_TOWNHOUSE_3F', x, z, yaw, pickSwap(), { minGap: 0.10 });
    }
  }

  // =========================================================================
  // 8. BATCH INTO PER-PREFAB MATERIAL-BUCKETED INSTANCEDMESHES
  // =========================================================================
  const dummy = new THREE.Object3D();
  const shutterInstances: WorldShutterInstance[] = [];
  const doorInstances: WorldDoorInstance[] = [];
  const doorRng = createPRNG(912477);

  const prefabList: HousePrefabType[] = [
    'TYPE_A_SHOP_2F',
    'TYPE_B_TOWNHOUSE_3F',
    'TYPE_C_CORNER_3F',
    'TYPE_D_PERIMETER_4F',
    'TYPE_E_ARCHWAY_BRIDGE',
  ];

  for (const pType of prefabList) {
    const kit: MergedPrefabKit = prefabs[pType];
    const items = placements.filter((p) => p.prefab === pType);
    if (items.length === 0) continue;

    for (const item of items) {
      const cos = Math.cos(item.rotationY);
      const sin = Math.sin(item.rotationY);
      // Use exact prefab footprint for all buildings and bridges (edge-to-edge zero overlap!)
      const isBridge = pType === 'TYPE_E_ARCHWAY_BRIDGE';
      const hw = item.width * 0.5;
      const hd = item.depth * 0.5;
      const extX = Math.abs(hw * cos) + Math.abs(hd * sin);
      const extZ = Math.abs(hw * sin) + Math.abs(hd * cos);

      const box = new THREE.Box3(
        new THREE.Vector3(item.x - extX, -item.embedDepth, item.z - extZ),
        new THREE.Vector3(item.x + extX, item.maxHeight, item.z + extZ),
      );

      registerSolidFootprint({
        id: item.id,
        name: item.id,
        box,
        category: isBridge ? 'bridge' : 'building',
        embedDepth: item.embedDepth,
        obb: {
          cx: item.x,
          cz: item.z,
          halfW: hw,
          halfD: hd,
          rotationY: item.rotationY,
        },
        maxHeight: item.maxHeight,
      });

      for (const sm of kit.shutterMounts) {
        const wx = item.x + sm.x * cos + sm.z * sin;
        const wz = item.z - sm.x * sin + sm.z * cos;
        shutterInstances.push({
          hingeX: wx,
          hingeY: sm.y,
          hingeZ: wz,
          baseYaw: item.rotationY + sm.facadeYaw,
          side: sm.side,
          width: sm.width,
          height: sm.height,
        });
      }

      for (const dm of kit.doorMounts) {
        const wx = item.x + dm.x * cos + dm.z * sin;
        const wz = item.z - dm.x * sin + dm.z * cos;
        // Daytime probability: shops open most often (~55%), townhouses/corners ~42%, tenements ~30%
        const openChance =
          pType === 'TYPE_A_SHOP_2F'
            ? 0.55
            : pType === 'TYPE_D_PERIMETER_4F'
              ? 0.30
              : 0.42;
        let dayOpenAngle = 0;
        if (doorRng() < openChance) {
          // Mix of welcoming wide-open doors (60°–78°) and half-ajar doorways (34°–54°)
          dayOpenAngle =
            doorRng() < 0.65
              ? 1.04 + doorRng() * 0.32
              : 0.58 + doorRng() * 0.36;
        }
        doorInstances.push({
          hingeX: wx,
          hingeY: dm.y,
          hingeZ: wz,
          baseYaw: item.rotationY + dm.facadeYaw,
          width: dm.width,
          height: dm.height,
          dayOpenAngle,
        });
      }
    }

    const addInstancedBucket = (
      name: string,
      geo: THREE.BufferGeometry | null,
      mat: THREE.Material,
      subset: PlacedBuildingRecord[],
      castShadow = true,
    ) => {
      if (!geo || subset.length === 0) return;
      const inst = new THREE.InstancedMesh(geo, mat, subset.length);
      inst.name = name;
      inst.castShadow = castShadow;
      inst.receiveShadow = true;

      for (let i = 0; i < subset.length; i++) {
        const it = subset[i];
        dummy.position.set(it.x, 0, it.z);
        dummy.rotation.set(0, it.rotationY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      townBlocksGroup.add(inst);
    };

    addInstancedBucket(`${pType}_PLINTH_STONE`, kit.plinthStone, materials.housePlinthStone, items, true);
    addInstancedBucket(`${pType}_TIMBER_FRAME`, kit.timberFrame, materials.houseTimberDark, items, true);
    addInstancedBucket(`${pType}_WINDOW_GLASS`, kit.windowGlass, materials.windowGlassDark, items, false);
    addInstancedBucket(`${pType}_ZINC_GUTTERS`, kit.zincGutter, materials.zincGutter, items, false);
    addInstancedBucket(`${pType}_CHIMNEY_BRICK`, kit.chimneyBrick, materials.chimneyBrick, items, true);

    // Select ground-floor windows glow warm interior amber; the rest remain dark closed glass
    if (kit.windowGlassWarm) {
      const warmItems = items.filter((it) => it.warmWindow);
      const darkItems = items.filter((it) => !it.warmWindow);
      addInstancedBucket(`${pType}_WINDOW_1F_WARM`, kit.windowGlassWarm, materials.windowGlassWarm, warmItems, false);
      addInstancedBucket(`${pType}_WINDOW_1F_DARK`, kit.windowGlassWarm, materials.windowGlassDark, darkItems, false);
    }

    for (let swapIdx = 0; swapIdx < 4; swapIdx++) {
      const subset = items.filter((it) => it.swapIndex === swapIdx);
      if (subset.length === 0) continue;
      const swap = materials.facadeSwaps[swapIdx];
      addInstancedBucket(`${pType}_WALL_${swap.name}`, kit.wallFacade, swap.wall, subset, true);
      addInstancedBucket(`${pType}_ROOF_${swap.name}`, kit.roofTile, swap.roof, subset, true);
    }
  }

  // =========================================================================
  // 9. HERO_SHUTTERS_GROUP (2 Positive-Scale InstancedMeshes: Left & Right)
  // =========================================================================
  const shutterGroup = new THREE.Group();
  shutterGroup.name = 'HERO_SHUTTERS_GROUP';

  const leftShutters = shutterInstances.filter((s) => s.side === 'left');
  const rightShutters = shutterInstances.filter((s) => s.side === 'right');
  const { leftGeo, rightGeo } = createUnitShutterGeometries();

  const leftInst = new THREE.InstancedMesh(
    leftGeo,
    materials.shutterWood,
    Math.max(1, leftShutters.length),
  );
  leftInst.name = 'SHUTTERS_LEFT_INSTANCED';
  leftInst.castShadow = true;
  leftInst.receiveShadow = true;
  leftInst.frustumCulled = false;

  const rightInst = new THREE.InstancedMesh(
    rightGeo,
    materials.shutterWood,
    Math.max(1, rightShutters.length),
  );
  rightInst.name = 'SHUTTERS_RIGHT_INSTANCED';
  rightInst.castShadow = true;
  rightInst.receiveShadow = true;
  rightInst.frustumCulled = false;

  shutterGroup.add(leftInst);
  shutterGroup.add(rightInst);
  townBlocksGroup.add(shutterGroup);

  // Reserved Hero Inn stone foundation pad at (-68, 0, +44)
  townBlocksGroup.add(buildHeroInnFoundationPad(materials));

  const setShutterClosure = (closure01: number) => {
    const t = Math.max(0, Math.min(1, closure01));
    const openAngle = 2.41;
    const curAngle = openAngle * (1.0 - t);

    for (let i = 0; i < leftShutters.length; i++) {
      const s = leftShutters[i];
      dummy.position.set(s.hingeX, s.hingeY, s.hingeZ);
      dummy.rotation.set(0, s.baseYaw - curAngle, 0);
      dummy.scale.set(s.width, s.height, 1.0);
      dummy.updateMatrix();
      leftInst.setMatrixAt(i, dummy.matrix);
    }
    leftInst.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < rightShutters.length; i++) {
      const s = rightShutters[i];
      dummy.position.set(s.hingeX, s.hingeY, s.hingeZ);
      dummy.rotation.set(0, s.baseYaw + curAngle, 0);
      dummy.scale.set(s.width, s.height, 1.0);
      dummy.updateMatrix();
      rightInst.setMatrixAt(i, dummy.matrix);
    }
    rightInst.instanceMatrix.needsUpdate = true;
  };

  setShutterClosure(0);
  leftInst.computeBoundingSphere();
  rightInst.computeBoundingSphere();

  // =========================================================================
  // 10. HERO_DOORS_GROUP (2 Positive-Scale InstancedMeshes: Wood + Iron Straps)
  // =========================================================================
  const doorGroup = new THREE.Group();
  doorGroup.name = 'HERO_DOORS_GROUP';

  const { doorWoodGeo, doorIronGeo } = createUnitArchedDoorGeometries();
  const doorCountSafe = Math.max(1, doorInstances.length);

  const doorWoodInst = new THREE.InstancedMesh(
    doorWoodGeo,
    materials.barrelOak,
    doorCountSafe,
  );
  doorWoodInst.name = 'DOORS_WOOD_INSTANCED';
  doorWoodInst.castShadow = true;
  doorWoodInst.receiveShadow = true;
  doorWoodInst.frustumCulled = false;

  const doorIronInst = new THREE.InstancedMesh(
    doorIronGeo,
    materials.castIronDark,
    doorCountSafe,
  );
  doorIronInst.name = 'DOORS_IRON_HARDWARE_INSTANCED';
  doorIronInst.castShadow = false;
  doorIronInst.receiveShadow = true;
  doorIronInst.frustumCulled = false;

  doorGroup.add(doorWoodInst);
  doorGroup.add(doorIronInst);
  townBlocksGroup.add(doorGroup);

  const setDoorOpenFactor = (open01: number) => {
    const t = Math.max(0, Math.min(1, open01));
    for (let i = 0; i < doorInstances.length; i++) {
      const d = doorInstances[i];
      dummy.position.set(d.hingeX, d.hingeY, d.hingeZ);
      // Positive +Y rotation swings the left-hinged door cleanly INWARD (-Z local) into its dark vestibule
      dummy.rotation.set(0, d.baseYaw + d.dayOpenAngle * t, 0);
      dummy.scale.set(d.width, d.height, 1.0);
      dummy.updateMatrix();
      doorWoodInst.setMatrixAt(i, dummy.matrix);
      doorIronInst.setMatrixAt(i, dummy.matrix);
    }
    doorWoodInst.instanceMatrix.needsUpdate = true;
    doorIronInst.instanceMatrix.needsUpdate = true;
  };

  // Start in daytime Overcast with select street doors swung invitingly open
  setDoorOpenFactor(1);
  doorWoodInst.computeBoundingSphere();
  doorIronInst.computeBoundingSphere();

  return {
    townBlocksGroup,
    shutterGroup,
    doorGroup,
    frontageAnchors,
    placedCount: placements.length,
    shutterCount: shutterInstances.length,
    doorCount: doorInstances.length,
    setShutterClosure,
    setDoorOpenFactor,
  };
}
