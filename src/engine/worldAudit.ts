import * as THREE from 'three';
import type {
  AuditBeforeAfterSummary,
  AuditIssue,
  AuditReport,
} from '../types/world';
import type { SpikeAuditSample } from '../world/fortressBuilder';
import {
  SOUTH_CLIFF_AMBUSH_ANCHOR_NAMES,
  getSouthCliffLoop20AnchorSpecs,
  type HornAimAuditSample,
} from '../world/hornRigBuilder';
import {
  getFriendlyManStallAnchorSpecs,
  getMarketPaverY,
} from '../world/streetsBuilder';
import { getRoom101MobSquareAnchorSpecs } from '../world/heroInnBuilder';
import type { OuterBiomeStats } from '../world/outerBiomeBuilder';
import { getEastRoadZ } from '../world/roadProfile';
import {
  isInsideWestWheatField,
  type WheatFieldStats,
} from '../world/wheatFieldBuilder';
import {
  RIVER_BOULDER_WAKES,
  sampleCanyonRiverbedRange,
} from '../world/pass5AlpineRiver';
import {
  APRON_CLEAR_WIDTH,
  EAST_ROAD_END_X,
  EAST_ROAD_START_X,
  HERO_INN_LOT,
  MAX_TOWN_SKYLINE_M,
  RIVER_WATER_Y,
  TOWN_APOTHEM,
  computeBoxPenetration,
  computeObbOverlap2D,
  getGroundY,
  getOctagonApothemDist,
  getSolidFootprints,
  getWestRoadZ,
  type OrientedRect2D,
} from './spatialLock';

/**
 * Non-freezing chunked async spatial auditor (worldAudit.ts).
 * Steps through grounding, OBB/AABB overlap, <15m skyline cap, Hero Inn pad clearance,
 * TYPE_E Archway Bridge Main Avenue clearance, 45° inward spikes, apron clearance,
 * Pass 4.6 64m-chunked biome/shadow/Kashful checks, <450 draw-call cap, and BEFORE vs AFTER summary.
 */

export interface AuditLiveStats {
  drawCalls?: number;
  triangles?: number;
  fps?: number;
  shadowMapSize?: number;
}

export function runWorldAuditAsync(
  scene: THREE.Scene,
  onProgress: (report: AuditReport) => void,
  liveStats?: AuditLiveStats,
): { cancel: () => void } {
  const currentDrawCalls = liveStats?.drawCalls;
  const startTime = performance.now();
  let cancelled = false;
  let rafId = 0;

  const footprints = getSolidFootprints();
  const issues: AuditIssue[] = [];

  type AuditTask = () => void;
  const tasks: AuditTask[] = [];

  const innPadObb: OrientedRect2D = {
    cx: HERO_INN_LOT.x,
    cz: HERO_INN_LOT.z,
    halfW: HERO_INN_LOT.width * 0.5,
    halfD: HERO_INN_LOT.depth * 0.5,
    rotationY: HERO_INN_LOT.rotationY,
  };

  // 1. Grounding, <15.0m Skyline Cap & Reserved Hero Inn Pad check on every SolidFootprint
  for (const fp of footprints) {
    tasks.push(() => {
      const center = new THREE.Vector3();
      fp.box.getCenter(center);
      const groundY = getGroundY(center.x, center.z);
      const expectedMinY = groundY - fp.embedDepth;
      const delta = fp.box.min.y - expectedMinY;

      if (delta > 0.06) {
        issues.push({
          id: `ground_float_${fp.id}`,
          objectName: fp.name,
          category: 'grounding',
          severity: 'error',
          message: `Floating +${delta.toFixed(2)}m above analytical terrain`,
          deltaMeters: delta,
          position: [center.x, Math.max(groundY + 2.5, center.y), center.z],
        });
      } else if (delta < -0.65 && fp.category !== 'wall' && fp.category !== 'tower') {
        issues.push({
          id: `ground_sink_${fp.id}`,
          objectName: fp.name,
          category: 'grounding',
          severity: 'warning',
          message: `Sunk ${Math.abs(delta).toFixed(2)}m deeper than embedDepth`,
          deltaMeters: delta,
          position: [center.x, groundY + 2.5, center.z],
        });
      }

      // Pass 2 & Pass 4 strict skyline cap (< 15.0m for all town houses, archway bridges & Hero Inn)
      if (
        fp.category === 'building' ||
        fp.category === 'bridge' ||
        fp.category === 'hero_inn'
      ) {
        const roofTop = fp.maxHeight ?? fp.box.max.y;
        if (roofTop > MAX_TOWN_SKYLINE_M + 0.01) {
          issues.push({
            id: `skyline_cap_${fp.id}`,
            objectName: fp.name,
            category: 'skyline',
            severity: 'error',
            message: `Roofline ${roofTop.toFixed(2)}m exceeds ${MAX_TOWN_SKYLINE_M.toFixed(1)}m skyline cap`,
            deltaMeters: roofTop - MAX_TOWN_SKYLINE_M,
            position: [center.x, roofTop + 2, center.z],
          });
        }

        // Verify zero overlap with the reserved 12m × 10m Hero Inn Lot at (-68, +44) (skip Hero Inn itself)
        if (fp.category !== 'hero_inn') {
          const buildingObb: OrientedRect2D = fp.obb ?? {
            cx: center.x,
            cz: center.z,
            halfW: (fp.box.max.x - fp.box.min.x) * 0.5,
            halfD: (fp.box.max.z - fp.box.min.z) * 0.5,
            rotationY: 0,
          };
          const innOverlap = computeObbOverlap2D(buildingObb, innPadObb, 0);
          if (innOverlap > 0.01) {
            issues.push({
              id: `inn_pad_encroach_${fp.id}`,
              objectName: fp.name,
              category: 'inn_pad',
              severity: 'error',
              message: `Encroaches ${innOverlap.toFixed(2)}m into reserved 12m×10m Hero Inn pad`,
              deltaMeters: innOverlap,
              position: [HERO_INN_LOT.x, 4, HERO_INN_LOT.z],
            });
          }
        }
      }
    });
  }

  // 2. Solid footprint overlap check (uses exact 2D SAT OBB for rotated Pass 2 buildings)
  for (let i = 0; i < footprints.length; i++) {
    for (let j = i + 1; j < footprints.length; j++) {
      const a = footprints[i];
      const b = footprints[j];
      if (a.allowWallContact && b.allowWallContact) continue;

      // Cheap broadphase AABB pre-filter before scheduling task so O(N^2) stays instant
      if (
        a.box.max.x <= b.box.min.x ||
        b.box.max.x <= a.box.min.x ||
        a.box.max.z <= b.box.min.z ||
        b.box.max.z <= a.box.min.z
      ) {
        continue;
      }

      tasks.push(() => {
        // Diagonal 45° fortress wall segments have oversized world AABBs; validate interior buildings
        // against the true octagonal wall inner face instead of an inflated axis-aligned box.
        const wallFp = a.category === 'wall' ? a : b.category === 'wall' ? b : null;
        const bldgFp =
          wallFp === a
            ? b.category === 'building' || b.category === 'hero_inn'
              ? b
              : null
            : wallFp === b
              ? a.category === 'building' || a.category === 'hero_inn'
                ? a
                : null
              : null;

        let pen = 0;
        if (wallFp && bldgFp && bldgFp.obb) {
          const { cx, cz, halfW, halfD, rotationY } = bldgFp.obb;
          const cos = Math.cos(rotationY);
          const sin = Math.sin(rotationY);
          let maxOctDist = 0;
          for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
              const wx = cx + sx * halfW * cos + sz * halfD * sin;
              const wz = cz - sx * halfW * sin + sz * halfD * cos;
              const d = getOctagonApothemDist(wx, wz);
              if (d > maxOctDist) maxOctDist = d;
            }
          }
          // Octagonal fortress wall inner face lies at TOWN_APOTHEM - 2.65m (5.3m thick wall)
          pen = Math.max(0, maxOctDist - (TOWN_APOTHEM - 2.65));
        } else {
          pen =
            a.obb && b.obb
              ? computeObbOverlap2D(a.obb, b.obb, 0)
              : computeBoxPenetration(a.box, b.box);
        }

        if (pen > 0.05) {
          const c = new THREE.Vector3();
          a.box.getCenter(c);
          issues.push({
            id: `overlap_${a.id}_${b.id}`,
            objectName: `${a.name} × ${b.name}`,
            category: 'overlap',
            severity: 'error',
            message: `Solid footprint overlap of ${pen.toFixed(2)}m`,
            deltaMeters: pen,
            position: [c.x, Math.max(4, c.y + 3), c.z],
          });
        }
      });
    }
  }

  // 3. Loop-20: Verify heavy wrought-iron overhang spikes (2.2m–2.6m, 45° inward overhang, -15° downward prison-hook pitch)
  // + West Gate climb scrapes + separate East wall PROP_HERO_BENDING_SPIKE
  const spikeMesh = scene.getObjectByName('FORTRESS_INWARD_IRON_SPIKES_45DEG');
  const samples = (spikeMesh?.userData?.spikeAuditSamples ?? []) as SpikeAuditSample[];
  tasks.push(() => {
    const spikeLen = (spikeMesh?.userData?.spikeLengthM as number) ?? 0;
    if (!spikeMesh || spikeLen < 2.2 || spikeLen > 2.65) {
      issues.push({
        id: 'spike_length_loop20',
        objectName: 'FORTRESS_INWARD_IRON_SPIKES_45DEG',
        category: 'spike_angle',
        severity: 'error',
        message: `Fortress wall overhang spikes length is ${spikeLen.toFixed(2)}m (expected 2.2m–2.6m)`,
        deltaMeters: Math.abs(2.45 - spikeLen),
        position: [-148, 32, -40],
      });
    }
    if (!scene.getObjectByName('WEST_GATE_CLIMB_SCRAPES')) {
      issues.push({
        id: 'west_gate_climb_scrapes_missing',
        objectName: 'WEST_GATE_CLIMB_SCRAPES',
        category: 'spike_angle',
        severity: 'error',
        message: 'Pale stone climb-scrape decals beneath inner West Gate spikes missing',
        deltaMeters: 1,
        position: [-156, 26, -12],
      });
    }
    if (!scene.getObjectByName('PROP_HERO_BENDING_SPIKE')) {
      issues.push({
        id: 'hero_bending_spike_missing',
        objectName: 'PROP_HERO_BENDING_SPIKE',
        category: 'spike_angle',
        severity: 'error',
        message: 'Separate animated PROP_HERO_BENDING_SPIKE on inner East wall lip missing',
        deltaMeters: 1,
        position: [156, 30, 18],
      });
    }
  });
  for (const s of samples) {
    tasks.push(() => {
      const tip = new THREE.Vector3(...s.tipVector).normalize();
      const inward = new THREE.Vector3(...s.inwardTargetDir).normalize();
      const horiz = new THREE.Vector3(tip.x, 0, tip.z).normalize();
      const inwardDot = horiz.dot(inward);
      const pitchDeg = (Math.asin(Math.max(-1, Math.min(1, tip.y))) * 180) / Math.PI;

      if (inwardDot < 0.96) {
        issues.push({
          id: `spike_dir_${s.wallName}`,
          objectName: s.wallName,
          category: 'spike_angle',
          severity: 'error',
          message: `Iron overhang spikes are NOT pointing strictly inward (dot=${inwardDot.toFixed(2)})`,
          deltaMeters: 1 - inwardDot,
          position: [s.position[0], s.position[1] + 2, s.position[2]],
        });
      } else if (Math.abs(pitchDeg - -15.0) > 2.5) {
        issues.push({
          id: `spike_pitch_${s.wallName}`,
          objectName: s.wallName,
          category: 'spike_angle',
          severity: 'warning',
          message: `Prison-hook spike pitch is ${pitchDeg.toFixed(1)}° (expected -15.0° downward hook)`,
          deltaMeters: Math.abs(pitchDeg - -15.0),
          position: [s.position[0], s.position[1] + 2, s.position[2]],
        });
      } else if (Math.abs(s.overhangArmDeg - 45.0) > 1.0) {
        issues.push({
          id: `spike_overhang_${s.wallName}`,
          objectName: s.wallName,
          category: 'spike_angle',
          severity: 'warning',
          message: `Overhang bracket angle is ${s.overhangArmDeg.toFixed(1)}° (expected 45.0° inward)`,
          deltaMeters: Math.abs(s.overhangArmDeg - 45.0),
          position: [s.position[0], s.position[1] + 2, s.position[2]],
        });
      }
    });
  }

  // 4. Verify 25m Tree-Free Cleared Grass Apron (x = -185m to -160m) & East Exit ±60m Sightline
  const boulders = scene.getObjectByName('HIGHLAND_BOULDERS_INSTANCED') as THREE.InstancedMesh | undefined;
  if (boulders) {
    tasks.push(() => {
      const mat = new THREE.Matrix4();
      const pos = new THREE.Vector3();
      for (let i = 0; i < boulders.count; i++) {
        boulders.getMatrixAt(i, mat);
        pos.setFromMatrixPosition(mat);

        if (pos.x > -TOWN_APOTHEM - APRON_CLEAR_WIDTH && pos.x < -TOWN_APOTHEM && Math.abs(pos.z) < 40) {
          issues.push({
            id: `apron_west_${i}`,
            objectName: `Boulder #${i}`,
            category: 'apron',
            severity: 'error',
            message: `Encroaches inside 25m cleared West grass apron (x=${pos.x.toFixed(1)}m)`,
            deltaMeters: Math.abs(pos.x + (TOWN_APOTHEM + APRON_CLEAR_WIDTH)),
            position: [pos.x, pos.y + 3, pos.z],
          });
        }
        if (pos.x > EAST_ROAD_START_X && pos.x < EAST_ROAD_END_X && Math.abs(pos.z) < 60) {
          issues.push({
            id: `east_corridor_${i}`,
            objectName: `Boulder #${i}`,
            category: 'clearance',
            severity: 'error',
            message: `Obstacle inside ±60m East Exit sightline corridor (z=${pos.z.toFixed(1)}m)`,
            deltaMeters: 60 - Math.abs(pos.z),
            position: [pos.x, pos.y + 3, pos.z],
          });
        }
      }
    });
  }

  // 5. Verify South Canyon 45m drop, Origin alignment & TYPE_E Archway Bridge Main Avenue curb clearance
  tasks.push(() => {
    const canyonFloor = getGroundY(12, 214);
    if (canyonFloor > -40.0) {
      issues.push({
        id: 'canyon_depth_check',
        objectName: 'SOUTH_CANYON_GORGE',
        category: 'clearance',
        severity: 'error',
        message: `South canyon depth is ${Math.abs(canyonFloor).toFixed(1)}m (expected ~45m drop)`,
        deltaMeters: Math.abs(-45 - canyonFloor),
        position: [12, 8, 175],
      });
    }
    const octCheck = getOctagonApothemDist(0, 0);
    if (octCheck !== 0) {
      issues.push({
        id: 'origin_check',
        objectName: 'ORIGIN',
        category: 'grounding',
        severity: 'error',
        message: 'Origin alignment mismatch',
        deltaMeters: octCheck,
        position: [0, 3, 0],
      });
    }

    // Confirm Hero Inn reserved stone foundation pad exists at (-68, +44)
    const innPad = scene.getObjectByName('HERO_INN_RESERVED_PAD');
    if (!innPad) {
      issues.push({
        id: 'inn_pad_missing',
        objectName: 'HERO_INN_RESERVED_PAD',
        category: 'inn_pad',
        severity: 'error',
        message: 'Reserved Hero Inn stone foundation pad missing from TOWN_BLOCKS',
        deltaMeters: 1,
        position: [HERO_INN_LOT.x, 4, HERO_INN_LOT.z],
      });
    }

    // Verify TYPE_E_ARCHWAY_BRIDGE piers sit flush outside the 9.0m Main Avenue driving lane
    // (Edge-to-edge abutment piers span ±4.55m..±7.25m -> 14.5m total abutment span, 9.1m clear roadway)
    const mainAveBridges = footprints.filter(
      (fp) => fp.category === 'bridge' && fp.obb && Math.abs(fp.obb.cz) < 1.0,
    );
    for (const br of mainAveBridges) {
      const totalWidth = (br.obb?.halfW ?? 0) * 2;
      if (totalWidth < 12.6) {
        issues.push({
          id: `bridge_lane_${br.id}`,
          objectName: br.name,
          category: 'clearance',
          severity: 'error',
          message: `Archway bridge total width ${totalWidth.toFixed(2)}m narrows the 9.0m Main Avenue driving lane`,
          deltaMeters: 12.6 - totalWidth,
          position: [br.obb?.cx ?? 0, 5, br.obb?.cz ?? 0],
        });
      }
    }

    // Rule #22 Audit: Verify Main Avenue & N/S radial street-facing buildings face INWARD toward their street (never 180° backwards!)
    for (const fp of footprints) {
      if (fp.category !== 'building' || !fp.obb) continue;
      const { cx, cz, halfD, rotationY } = fp.obb;
      const fx = Math.sin(rotationY);
      const fz = Math.cos(rotationY);
      // Main Avenue front row: |cz| near 6.0 + halfD and |cx| > 38
      if (Math.abs(Math.abs(cz) - (6.0 + halfD)) < 0.35 && Math.abs(cx) > 38 && Math.abs(cx) < 126) {
        const expectedFz = cz < 0 ? 1 : -1;
        if (fz * expectedFz < 0.9) {
          issues.push({
            id: `facing_main_ave_${fp.id}`,
            objectName: fp.name,
            category: 'clearance',
            severity: 'error',
            message: `Main Avenue facade rotated away from street (fz=${fz.toFixed(2)}, expected ${expectedFz})`,
            deltaMeters: 1,
            position: [cx, 5, cz],
          });
        }
      }
      // North/South Radial Avenue front row: |cx| near 6.0 + halfD and |cz| > 38
      if (Math.abs(Math.abs(cx) - (6.0 + halfD)) < 0.35 && Math.abs(cz) > 38 && Math.abs(cz) < 128) {
        const expectedFx = cx < 0 ? 1 : -1;
        if (fx * expectedFx < 0.9) {
          issues.push({
            id: `facing_ns_ave_${fp.id}`,
            objectName: fp.name,
            category: 'clearance',
            severity: 'error',
            message: `Radial Avenue facade rotated away from street (fx=${fx.toFixed(2)}, expected ${expectedFx})`,
            deltaMeters: 1,
            position: [cx, 5, cz],
          });
        }
      }
    }

    // Pass 3 Checks: Hero Pottery Cart Intact/Smashed nodes + Main Avenue center lane clearance
    const cartIntact = scene.getObjectByName('HERO_POTTERY_CART_INTACT');
    const cartSmashed = scene.getObjectByName('HERO_POTTERY_CART_SMASHED');
    if (!cartIntact || !cartSmashed) {
      issues.push({
        id: 'pottery_cart_missing',
        objectName: 'HERO_POTTERY_CART',
        category: 'prop' as AuditIssue['category'],
        severity: 'error',
        message: 'Hero Pottery Cart intact/smashed toggleable nodes missing from STREETS_CLUTTER',
        deltaMeters: 1,
        position: [-63.8, 2.5, 3.48],
      });
    }
    const cartFp = footprints.find((fp) => fp.id === 'hero_pottery_cart');
    if (cartFp && cartFp.box.min.z < 2.2) {
      issues.push({
        id: 'pottery_cart_lane_block',
        objectName: 'HERO_POTTERY_CART',
        category: 'clearance',
        severity: 'error',
        message: `Hero Pottery Cart protrudes into central Main Avenue driving lane (min.z=${cartFp.box.min.z.toFixed(2)}m)`,
        deltaMeters: 2.2 - cartFp.box.min.z,
        position: [-63.8, 2.5, 3.48],
      });
    }

    // Verify Gaslamp additive mist halos are cleanly tagged for Blender .glb exclusion
    const gaslampHalos = scene.getObjectByName('WALL_GASLAMP_MIST_HALOS');
    if (!gaslampHalos || gaslampHalos.userData?.excludeFromGlbExport !== true) {
      issues.push({
        id: 'gaslamp_halo_export_tag',
        objectName: 'WALL_GASLAMP_MIST_HALOS',
        category: 'clearance',
        severity: 'error',
        message: 'Gaslamp mist halos missing or not tagged excludeFromGlbExport = true',
        deltaMeters: 1,
        position: [-65, 3.6, 5.5],
      });
    }

    // Verify Roofed Market Well, Concentric Paver Plaza & Loop-20 Friendly Man Supply Stall + Anchors
    if (!scene.getObjectByName('MARKET_WELL_ROOFED_ORIGIN') || !scene.getObjectByName('MARKET_SQUARE_CONCENTRIC_PAVERS')) {
      issues.push({
        id: 'market_square_pass3_missing',
        objectName: 'MARKET_SQUARE',
        category: 'grounding',
        severity: 'error',
        message: 'Pass 3 Roofed Market Well or Concentric Stone Pavers missing',
        deltaMeters: 1,
        position: [0, 3, 0],
      });
    }
    if (!scene.getObjectByName('MARKET_FRIENDLY_MAN_STALL')) {
      issues.push({
        id: 'friendly_man_stall_missing',
        objectName: 'MARKET_FRIENDLY_MAN_STALL',
        category: 'grounding',
        severity: 'error',
        message: 'Friendly Man Market Square supply stall missing',
        deltaMeters: 1,
        position: [-8.4, 2, 7.8],
      });
    }
    for (const stallSpec of getFriendlyManStallAnchorSpecs()) {
      const node = scene.getObjectByName(stallSpec.name);
      if (!node) {
        issues.push({
          id: `stall_anchor_missing_${stallSpec.name}`,
          objectName: stallSpec.name,
          category: 'grounding',
          severity: 'error',
          message: `Market Square stall anchor "${stallSpec.name}" missing`,
          deltaMeters: 1,
          position: stallSpec.position,
        });
      } else {
        const wpos = new THREE.Vector3();
        node.getWorldPosition(wpos);
        const surfY = getMarketPaverY(wpos.x, wpos.z);
        const yDelta = Math.abs(wpos.y - surfY);
        if (yDelta > 0.03) {
          issues.push({
            id: `stall_anchor_ground_${stallSpec.name}`,
            objectName: stallSpec.name,
            category: 'grounding',
            severity: 'error',
            message: `Stall anchor "${stallSpec.name}" off Market paver height by ${yDelta.toFixed(3)}m`,
            deltaMeters: yDelta,
            position: [wpos.x, wpos.y + 1.5, wpos.z],
          });
        }
      }
    }

    // =========================================================================
    // PASS 4 CHECKS (Safeguards #1, #2, #3, #4)
    // =========================================================================

    // Safeguard #1: 15m Brass War-Horn aimed STRICTLY INWARD (-Z over town) at +25° + shockwave GLB tag
    const hornRoot = scene.getObjectByName('HERO_HORN_RIG');
    const hornSample = hornRoot?.userData?.hornAimAuditSample as HornAimAuditSample | undefined;
    if (!hornRoot || !hornSample) {
      issues.push({
        id: 'horn_rig_missing',
        objectName: 'HERO_HORN_RIG',
        category: 'horn_aim',
        severity: 'error',
        message: 'Pass 4 Hero South Horn Rig or aim audit sample missing',
        deltaMeters: 1,
        position: [22, 16, 178],
      });
    } else {
      const aim = new THREE.Vector3(...hornSample.aimVector).normalize();
      const expectedInward = new THREE.Vector3(...hornSample.expectedInwardDir).normalize();
      const horizAim = new THREE.Vector3(aim.x, 0, aim.z).normalize();
      const inwardDot = horizAim.dot(expectedInward);
      const elevDeg = (Math.asin(Math.max(-1, Math.min(1, aim.y))) * 180) / Math.PI;
      if (inwardDot < 0.98) {
        issues.push({
          id: 'horn_aim_direction',
          objectName: 'HERO_BRASS_HORN',
          category: 'horn_aim',
          severity: 'error',
          message: `15m Brass Horn NOT aimed inward over town (dot=${inwardDot.toFixed(2)})`,
          deltaMeters: 1 - inwardDot,
          position: hornSample.position,
        });
      }
      if (Math.abs(elevDeg - hornSample.expectedElevationDeg) > 1.2) {
        issues.push({
          id: 'horn_aim_pitch',
          objectName: 'HERO_BRASS_HORN',
          category: 'horn_aim',
          severity: 'warning',
          message: `15m Brass Horn elevation is ${elevDeg.toFixed(1)}° (expected +${hornSample.expectedElevationDeg}°)`,
          deltaMeters: Math.abs(elevDeg - hornSample.expectedElevationDeg),
          position: hornSample.position,
        });
      }
      const shockGroup = scene.getObjectByName('HORN_BLAST_SHOCKWAVES');
      if (!shockGroup || shockGroup.userData?.excludeFromGlbExport !== true) {
        issues.push({
          id: 'horn_shockwave_export_tag',
          objectName: 'HORN_BLAST_SHOCKWAVES',
          category: 'horn_aim',
          severity: 'error',
          message: 'Horn blast shockwave rings missing or not tagged excludeFromGlbExport = true',
          deltaMeters: 1,
          position: hornSample.position,
        });
      }
      const wheelDiam = (hornRoot.userData?.waterwheelDiameterM as number) ?? 0;
      if (wheelDiam < 15.5) {
        issues.push({
          id: 'waterwheel_16m_size',
          objectName: 'HERO_WATERWHEEL_PIVOT',
          category: 'horn_aim',
          severity: 'error',
          message: `Waterwheel diameter is ${wheelDiam.toFixed(1)}m (expected monumental 16.0m wheel)`,
          deltaMeters: 16.0 - wheelDiam,
          position: [10.5, -34, 194.5],
        });
      }
      const wheelPaddleBottomY = hornRoot.userData?.waterwheelPaddleBottomY as
        | number
        | undefined;
      if (
        typeof wheelPaddleBottomY !== 'number' ||
        wheelPaddleBottomY > RIVER_WATER_Y - 2.0
      ) {
        issues.push({
          id: 'waterwheel_submersion',
          objectName: 'HERO_WATERWHEEL_PIVOT',
          category: 'horn_aim',
          severity: 'error',
          message: `Waterwheel paddles bottom at y=${(wheelPaddleBottomY ?? 0).toFixed(1)}m (must plunge >=2m into y=${RIVER_WATER_Y}m current)`,
          deltaMeters: Math.max(0, (wheelPaddleBottomY ?? 0) - (RIVER_WATER_Y - 2.0)),
          position: [10.5, RIVER_WATER_Y + 4, 194.5],
        });
      }
      const wheelAxleAxis = hornRoot.userData?.waterwheelAxleAxis as string | undefined;
      const wheelSpinSign = hornRoot.userData?.waterwheelSpinSign as number | undefined;
      if (wheelAxleAxis !== 'z' || wheelSpinSign !== 1) {
        issues.push({
          id: 'waterwheel_undershot_orientation',
          objectName: 'HERO_WATERWHEEL_PIVOT',
          category: 'horn_aim',
          severity: 'error',
          message: `Waterwheel must spin around Z-axle with undershot sign +1 (got axis=${wheelAxleAxis}, sign=${wheelSpinSign})`,
          deltaMeters: 1,
          position: [10.5, RIVER_WATER_Y + 5, 194.5],
        });
      }
      const splashFoam = scene.getObjectByName('WATERWHEEL_SPLASH_FOAM');
      if (!splashFoam || splashFoam.userData?.excludeFromGlbExport !== true) {
        issues.push({
          id: 'waterwheel_splash_tag',
          objectName: 'WATERWHEEL_SPLASH_FOAM',
          category: 'horn_aim',
          severity: 'error',
          message: 'Waterwheel splash foam missing or not tagged excludeFromGlbExport = true',
          deltaMeters: 1,
          position: [10.5, RIVER_WATER_Y + 1, 194.5],
        });
      }
      for (const reqProp of [
        'PROP_GEAR_PIN',
        'SOUTH_CANYON_RIVER_GRATE',
        'PROP_CLIFF_SHARD',
      ] as const) {
        const node = scene.getObjectByName(reqProp);
        if (!node) {
          issues.push({
            id: `south_cliff_node_missing_${reqProp}`,
            objectName: reqProp,
            category: 'clearance',
            severity: 'error',
            message: `Required Loop-20 South Canyon node "${reqProp}" missing from HERO_HORN_RIG`,
            deltaMeters: 1,
            position: [24, 2.0, 174],
          });
        }
      }

      // Loop-20: Verify South Cliff named trail/bike anchors (ANCHOR_BOULDER_GAP, ANCHOR_KAZE_DRIFT_APEX, ANCHOR_PINO_CLIFF_SHOT1)
      for (const spec of getSouthCliffLoop20AnchorSpecs()) {
        const node = scene.getObjectByName(spec.name);
        if (!node) {
          issues.push({
            id: `south_cliff_loop20_missing_${spec.name}`,
            objectName: spec.name,
            category: 'clearance',
            severity: 'error',
            message: `Loop-20 South Cliff anchor "${spec.name}" missing from HERO_HORN_RIG`,
            deltaMeters: 1,
            position: spec.position,
          });
          continue;
        }
        const expectedGroundY = getGroundY(node.position.x, node.position.z);
        const yDelta = Math.abs(node.position.y - expectedGroundY);
        if (yDelta > 0.05) {
          issues.push({
            id: `south_cliff_loop20_ground_${spec.name}`,
            objectName: spec.name,
            category: 'grounding',
            severity: 'error',
            message: `Loop-20 South Cliff anchor "${spec.name}" off analytical ground by ${yDelta.toFixed(2)}m`,
            deltaMeters: yDelta,
            position: [node.position.x, node.position.y + 1.5, node.position.z],
          });
        }
      }

      // Loop-20: Verify ZERO armed wardens or rifles exist in the South Cliff / Horn Rig zone
      hornRoot.traverse((obj) => {
        if (/WARDEN|RIFLE|GUN/i.test(obj.name)) {
          issues.push({
            id: `south_cliff_no_armed_wardens_${obj.name}`,
            objectName: obj.name,
            category: 'clearance',
            severity: 'error',
            message: `Disallowed armed warden/rifle node "${obj.name}" found on South Cliff (Infected Cast anchors only)`,
            deltaMeters: 1,
            position: [24, 4, 174],
          });
        }
      });

      // Final .glb Freeze: Verify all 3 grounded South Cliff Ambush Anchors exist & exclude debug rings from .glb
      for (const anchorName of SOUTH_CLIFF_AMBUSH_ANCHOR_NAMES) {
        const anchorNode = scene.getObjectByName(anchorName);
        if (!anchorNode) {
          issues.push({
            id: `south_cliff_ambush_missing_${anchorName}`,
            objectName: anchorName,
            category: 'clearance',
            severity: 'error',
            message: `South Cliff ambush anchor "${anchorName}" missing from HERO_HORN_RIG`,
            deltaMeters: 1,
            position: [42.5, 2.0, 168.4],
          });
          continue;
        }
        const expectedGroundY = getGroundY(anchorNode.position.x, anchorNode.position.z);
        const yDelta = Math.abs(anchorNode.position.y - expectedGroundY);
        if (yDelta > 0.05) {
          issues.push({
            id: `south_cliff_ambush_ground_${anchorName}`,
            objectName: anchorName,
            category: 'grounding',
            severity: 'error',
            message: `Ambush anchor "${anchorName}" off analytical ground by ${yDelta.toFixed(2)}m`,
            deltaMeters: yDelta,
            position: [anchorNode.position.x, anchorNode.position.y + 1.5, anchorNode.position.z],
          });
        }
        for (const child of anchorNode.children) {
          if (child instanceof THREE.Mesh && child.userData?.excludeFromGlbExport !== true) {
            issues.push({
              id: `south_cliff_ambush_debug_tag_${anchorName}`,
              objectName: child.name || anchorName,
              category: 'clearance',
              severity: 'error',
              message: `Visual debug mesh inside "${anchorName}" must set userData.excludeFromGlbExport = true`,
              deltaMeters: 1,
              position: [anchorNode.position.x, anchorNode.position.y + 1.5, anchorNode.position.z],
            });
            break;
          }
        }
      }
    }

    // Pass 5.2: Verify Draw-Call Budget (strictly < 450 calls!)
    if (typeof currentDrawCalls === 'number' && currentDrawCalls >= 450) {
      issues.push({
        id: 'draw_call_budget',
        objectName: 'SCENE_RENDERER',
        category: 'draw_calls',
        severity: 'error',
        message: `Scene rendered ${currentDrawCalls} draw calls (exceeds strictly < 450 Pass 5.2 budget)`,
        deltaMeters: currentDrawCalls - 450,
        position: [0, 35, 0],
      });
    }

    // Pass 5: Stepped Limestone Cliff Ledges, Visible y=-30m Upward-Facing River, 16 Boulders,
    // Removal of Opaque Canyon Floor Fog, Alpine Snow Shader, and 7 Origin-Locked Blender Export Zones
    const cliffLedges = scene.getObjectByName('CANYON_STEPPED_CLIFF_LEDGES') as THREE.InstancedMesh | undefined;
    if (!cliffLedges || cliffLedges.count < 80) {
      issues.push({
        id: 'canyon_cliff_ledges_missing',
        objectName: 'CANYON_STEPPED_CLIFF_LEDGES',
        category: 'biome',
        severity: 'error',
        message: 'Dramatic stepped canyon cliff rock ledges missing or under-populated',
        deltaMeters: 1,
        position: [0, -14, 196],
      });
    }
    if (scene.getObjectByName('CANYON_MIST_INSTANCED')) {
      issues.push({
        id: 'canyon_opaque_fog_removed',
        objectName: 'CANYON_MIST_INSTANCED',
        category: 'biome',
        severity: 'error',
        message: 'Opaque canyon floor fog clouds must be removed so y=-30m river reads clearly',
        deltaMeters: 1,
        position: [0, -24, 210],
      });
    }
    const riverMesh = scene.getObjectByName('SOUTH_CANYON_RIVER') as THREE.Mesh | undefined;
    if (!riverMesh || !(riverMesh instanceof THREE.Mesh)) {
      issues.push({
        id: 'pass5_river_missing',
        objectName: 'SOUTH_CANYON_RIVER',
        category: 'biome',
        severity: 'error',
        message: 'South Canyon River mesh missing from TERRAIN',
        deltaMeters: 1,
        position: [10, RIVER_WATER_Y, 214],
      });
    } else {
      const riverPos = riverMesh.geometry.attributes.position as THREE.BufferAttribute | undefined;
      const riverNorm = riverMesh.geometry.attributes.normal as THREE.BufferAttribute | undefined;
      const sampleY = riverPos ? riverPos.getY(0) : 0;
      const sampleNy = riverNorm ? riverNorm.getY(0) : 0;
      if (Math.abs(sampleY - RIVER_WATER_Y) > 0.15) {
        issues.push({
          id: 'pass5_river_elevation',
          objectName: 'SOUTH_CANYON_RIVER',
          category: 'biome',
          severity: 'error',
          message: `River surface at y=${sampleY.toFixed(1)}m (expected y=${RIVER_WATER_Y.toFixed(1)}m)`,
          deltaMeters: Math.abs(sampleY - RIVER_WATER_Y),
          position: [10, RIVER_WATER_Y, 214],
        });
      }
      if (sampleNy < 0.95) {
        issues.push({
          id: 'pass5_river_winding',
          objectName: 'SOUTH_CANYON_RIVER',
          category: 'biome',
          severity: 'error',
          message: `River normal Y=${sampleNy.toFixed(2)} is inverted (must face +Y upward!)`,
          deltaMeters: 1 - sampleNy,
          position: [10, RIVER_WATER_Y, 214],
        });
      }
      const riverMat = riverMesh.material as THREE.Material;
      if (riverMat?.userData?.isPass5RiverShader !== true) {
        issues.push({
          id: 'pass5_river_shader',
          objectName: 'SOUTH_CANYON_RIVER',
          category: 'biome',
          severity: 'error',
          message: 'River material missing Pass 5 fast-flowing glacial rapids shader',
          deltaMeters: 1,
          position: [10, RIVER_WATER_Y, 214],
        });
      }
    }
    const bedRange = sampleCanyonRiverbedRange();
    if (bedRange.maxBedY > RIVER_WATER_Y - 8.0) {
      issues.push({
        id: 'pass5_riverbed_clearance',
        objectName: 'HIGHLAND_VALLEY_TERRAIN',
        category: 'biome',
        severity: 'error',
        message: `Carved riverbed rises to y=${bedRange.maxBedY.toFixed(1)}m (must remain <= -38m below y=${RIVER_WATER_Y}m river)`,
        deltaMeters: bedRange.maxBedY - (RIVER_WATER_Y - 8.0),
        position: [10, RIVER_WATER_Y, 214],
      });
    }
    const riverBoulders = scene.getObjectByName('SOUTH_CANYON_RIVER_BOULDERS') as
      | THREE.InstancedMesh
      | undefined;
    if (!riverBoulders || riverBoulders.count < RIVER_BOULDER_WAKES.length) {
      issues.push({
        id: 'pass5_river_boulders',
        objectName: 'SOUTH_CANYON_RIVER_BOULDERS',
        category: 'biome',
        severity: 'error',
        message: `Expected >= ${RIVER_BOULDER_WAKES.length} instanced emerging river & shoal boulders for whitewater V-wakes`,
        deltaMeters: 1,
        position: [10, RIVER_WATER_Y + 2, 214],
      });
    }
    const terrainMesh = scene.getObjectByName('HIGHLAND_VALLEY_TERRAIN') as THREE.Mesh | undefined;
    const terrainMat = terrainMesh?.material as THREE.Material | undefined;
    if (!terrainMesh || terrainMat?.userData?.hasAlpineSnowShader !== true) {
      issues.push({
        id: 'pass5_alpine_snow_shader',
        objectName: 'HIGHLAND_VALLEY_TERRAIN',
        category: 'biome',
        severity: 'error',
        message: 'Highland terrain missing Pass 5 altitude + slope alpine snow peak shader',
        deltaMeters: 1,
        position: [-450, 140, -450],
      });
    }
    const requiredExportZones = [
      'TOWN_BLOCKS',
      'STREETS_CLUTTER',
      'FORTRESS_WALL',
      'HERO_INN',
      'HERO_HORN_RIG',
      'OUTER_BIOME',
      'TERRAIN',
    ] as const;
    for (const zName of requiredExportZones) {
      const zObj = scene.getObjectByName(zName);
      if (!zObj) {
        issues.push({
          id: `pass5_export_zone_${zName}`,
          objectName: zName,
          category: 'grounding',
          severity: 'error',
          message: `Required Blender .glb export zone "${zName}" missing from scene graph`,
          deltaMeters: 1,
          position: [0, 12, 0],
        });
      } else {
        const expectedPos =
          zName === 'HERO_INN'
            ? new THREE.Vector3(HERO_INN_LOT.x, 0, HERO_INN_LOT.z)
            : new THREE.Vector3(0, 0, 0);
        const posDelta = zObj.position.distanceTo(expectedPos);
        if (posDelta > 1e-3) {
          issues.push({
            id: `pass5_export_origin_${zName}`,
            objectName: zName,
            category: 'grounding',
            severity: 'error',
            message: `Export zone "${zName}" drifted ${posDelta.toFixed(2)}m from its locked world coordinate`,
            deltaMeters: posDelta,
            position: [zObj.position.x, zObj.position.y + 4, zObj.position.z],
          });
        }
      }
    }

    // Safeguard #2: Locked barred iron security gates at inner rampart staircases
    if (
      !scene.getObjectByName('RAMPART_SECURITY_GATE_WEST') ||
      !scene.getObjectByName('RAMPART_SECURITY_GATE_SOUTH')
    ) {
      issues.push({
        id: 'rampart_security_gates_missing',
        objectName: 'FORTRESS_RAMPART_ACCESS',
        category: 'clearance',
        severity: 'error',
        message: 'Locked barred iron rampart staircase security gates missing',
        deltaMeters: 1,
        position: [-149, 4, -22],
      });
    }

    // Pass 5.2 + Loop-20: Matching East Exit Gatehouse, Counterweight Chain, Portcullis, Guard Anchors & Distant Valley River
    const requiredEastGateNodes = [
      'EAST_GATEHOUSE',
      'EAST_GATE_PORTCULLIS',
      'PROP_EAST_GATE_CHAIN',
      'EAST_GATE_TIMBER_DOORS',
      'EAST_GUARD_BOOTH',
      'ANCHOR_EAST_GATE_GUARD',
      'ANCHOR_WEST_GATE_GUARD',
      'EAST_VALLEY_DISTANT_RIVER',
    ] as const;
    for (const nodeName of requiredEastGateNodes) {
      if (!scene.getObjectByName(nodeName)) {
        issues.push({
          id: `pass52_missing_${nodeName}`,
          objectName: nodeName,
          category: 'clearance',
          severity: 'error',
          message: `Required East Exit / Guard Anchor node "${nodeName}" missing`,
          deltaMeters: 1,
          position: nodeName.includes('WEST') ? [-164, 3, 6] : [160, 4, 0],
        });
      }
    }

    // Safeguard #4 + Pass 5.2: Hero Inn carved front wall, Ground-Floor Room 101 (1.35m flat threshold) + cutaway shell
    const heroInn = scene.getObjectByName('HERO_INN');
    const innCarvedWall = scene.getObjectByName('HERO_INN_CARVED_FRONT_WALL');
    const innCutawayShell = scene.getObjectByName('HERO_INN_CUTAWAY_SHELL');
    const innRoom101 = scene.getObjectByName('HERO_INN_ROOM_101');
    const innRoom101Door = scene.getObjectByName('HERO_INN_ROOM101_DOOR_PIVOT');
    if (!heroInn || !innCarvedWall || !innCutawayShell || !innRoom101 || !innRoom101Door) {
      issues.push({
        id: 'hero_inn_pass4_missing',
        objectName: 'HERO_INN',
        category: 'inn_pad',
        severity: 'error',
        message: '2-Story Walkable Hero Inn, Room 101, interactive door, carved wall, or cutaway shell missing',
        deltaMeters: 1,
        position: [HERO_INN_LOT.x, 4.8, HERO_INN_LOT.z],
      });
    } else {
      if (innCutawayShell.userData?.forceVisibleOnGlbExport !== true) {
        issues.push({
          id: 'hero_inn_cutaway_export_tag',
          objectName: 'HERO_INN_CUTAWAY_SHELL',
          category: 'inn_pad',
          severity: 'error',
          message: 'Hero Inn cutaway roof shell missing forceVisibleOnGlbExport = true',
          deltaMeters: 1,
          position: [HERO_INN_LOT.x, 8, HERO_INN_LOT.z],
        });
      }
      if (
        innRoom101.userData?.floorLevel !== 1 ||
        Number(innRoom101.userData?.doorWidthM ?? 0) < 1.349 ||
        Number(innRoom101.userData?.carvedOpeningWidthM ?? 0) < 1.529 ||
        innRoom101.userData?.flatThreshold !== true
      ) {
        issues.push({
          id: 'hero_inn_room101_floor1_lock',
          objectName: 'HERO_INN_ROOM_101',
          category: 'inn_pad',
          severity: 'error',
          message: 'Room 101 must sit on Floor 1 with 1.53m carved opening (exact 1.35m clear between 0.09m jambs) and flat threshold',
          deltaMeters: 1,
          position: [HERO_INN_LOT.x + 2, 2.2, HERO_INN_LOT.z + 1],
        });
      }

      // Loop-20 Room 101 Horror Props & 20-anchor Mob Crowd Grid
      for (const reqInnProp of [
        'ROOM101_SE_SHUTTER_ASSEMBLY',
        'PROP_SHUTTER_LATCH',
        'ROOM101_CLAW_SCRAPES_DECAL',
        'PROP_TEACUP',
      ] as const) {
        if (!scene.getObjectByName(reqInnProp)) {
          issues.push({
            id: `room101_loop20_missing_${reqInnProp}`,
            objectName: reqInnProp,
            category: 'inn_pad',
            severity: 'error',
            message: `Loop-20 Room 101 horror prop "${reqInnProp}" missing`,
            deltaMeters: 1,
            position: [HERO_INN_LOT.x + 4, 2.0, HERO_INN_LOT.z + 5],
          });
        }
      }
      const mobSpecs = getRoom101MobSquareAnchorSpecs();
      for (const mSpec of mobSpecs) {
        const mNode = scene.getObjectByName(mSpec.name);
        if (!mNode) {
          issues.push({
            id: `mob_square_missing_${mSpec.name}`,
            objectName: mSpec.name,
            category: 'grounding',
            severity: 'error',
            message: `Room 101 crowd anchor "${mSpec.name}" missing`,
            deltaMeters: 1,
            position: mSpec.position,
          });
        } else {
          const wpos = new THREE.Vector3();
          mNode.getWorldPosition(wpos);
          const gy = getGroundY(wpos.x, wpos.z);
          const yDelta = Math.abs(wpos.y - gy);
          if (yDelta > 0.03) {
            issues.push({
              id: `mob_square_ground_${mSpec.name}`,
              objectName: mSpec.name,
              category: 'grounding',
              severity: 'error',
              message: `Mob anchor "${mSpec.name}" off ground by ${yDelta.toFixed(3)}m`,
              deltaMeters: yDelta,
              position: [wpos.x, wpos.y + 1.5, wpos.z],
            });
          }
        }
      }
    }

    // Pass 5.2 Outer Biome Checks: 64m-Chunked EZ-Tree Forest (5 species), Golden Swaying Wheat Field,
    // 64m Solid-Geometry Grass Forest, Wildflowers, Volumetric God Rays, Kashful & Shadow Guards
    const outerBiomeObj = scene.getObjectByName('OUTER_BIOME');
    const biomeStats = outerBiomeObj?.userData?.biomeStats as OuterBiomeStats | undefined;
    const grassChunksGroup = scene.getObjectByName('HIGHLAND_GRASS_64M_CHUNKS');
    const wildflowerChunksGroup = scene.getObjectByName('WILDFLOWER_FIELDS_64M_CHUNKS');
    const ezForestGroup = scene.getObjectByName('EZ_TREE_FOREST_64M_CHUNKS');
    const wheatFieldGroup = scene.getObjectByName('WEST_GOLDEN_WHEAT_FIELD');
    const wheatChunksGroup = scene.getObjectByName('GOLDEN_WHEAT_64M_CHUNKS');
    const godRaysMesh = scene.getObjectByName('CANOPY_GOD_RAYS');
    const shrubMesh = scene.getObjectByName('HIGHLAND_SHRUBS_INSTANCED') as THREE.InstancedMesh | undefined;
    const kashfulPlumes = scene.getObjectByName('RIVERSIDE_KASHFUL_PLUMES') as THREE.InstancedMesh | undefined;
    const fallingLeaves = scene.getObjectByName('FALLING_LEAVES_PARTICLES') as THREE.InstancedMesh | undefined;

    if (!biomeStats || !grassChunksGroup || grassChunksGroup.children.length === 0) {
      issues.push({
        id: 'biome_grass_chunks_missing',
        objectName: 'HIGHLAND_GRASS_64M_CHUNKS',
        category: 'biome',
        severity: 'error',
        message: '64m×64m spatially-chunked solid 3-triangle grass layers missing from OUTER_BIOME',
        deltaMeters: 1,
        position: [-210, 4, 8],
      });
    } else {
      if (biomeStats.meadowGrassCount < 20000) {
        issues.push({
          id: 'biome_meadow_grass_count',
          objectName: 'MEADOW_GRASS_CHUNKS',
          category: 'biome',
          severity: 'error',
          message: `Layer A meadow carpet count is ${biomeStats.meadowGrassCount} (expected >= 20,000)`,
          deltaMeters: 1,
          position: [-210, 4, 8],
        });
      }
      if (biomeStats.tallGrassCount < 4500) {
        issues.push({
          id: 'biome_tall_grass_count',
          objectName: 'TALL_GRASS_CHUNKS',
          category: 'biome',
          severity: 'error',
          message: `Layer B tall wild grass count is ${biomeStats.tallGrassCount} (expected >= 4,500)`,
          deltaMeters: 1,
          position: [-230, 4, 10],
        });
      }
      if (!wildflowerChunksGroup || wildflowerChunksGroup.children.length === 0 || biomeStats.wildflowerCount < 5000) {
        issues.push({
          id: 'biome_wildflower_fields',
          objectName: 'WILDFLOWER_FIELDS_64M_CHUNKS',
          category: 'biome',
          severity: 'error',
          message: `64m chunked wildflower fields missing or under-populated (${biomeStats.wildflowerCount})`,
          deltaMeters: 1,
          position: [-240, 4, 8],
        });
      }
      let grassShadowViol = false;
      let grassExportViol = false;
      for (const child of grassChunksGroup.children) {
        if (child.castShadow) grassShadowViol = true;
        if (child.userData?.forceVisibleOnGlbExport !== true) grassExportViol = true;
      }
      if (wildflowerChunksGroup) {
        for (const child of wildflowerChunksGroup.children) {
          if (child.castShadow) grassShadowViol = true;
          if (child.userData?.forceVisibleOnGlbExport !== true) grassExportViol = true;
        }
      }
      if (grassShadowViol) {
        issues.push({
          id: 'biome_grass_shadow_guard',
          objectName: 'HIGHLAND_GRASS_64M_CHUNKS',
          category: 'biome',
          severity: 'error',
          message: 'All grass & wildflower chunks must keep castShadow = false for smooth 60fps fill-rate',
          deltaMeters: 1,
          position: [-210, 4, 8],
        });
      }
      if (grassExportViol) {
        issues.push({
          id: 'biome_grass_glb_tag',
          objectName: 'HIGHLAND_GRASS_64M_CHUNKS',
          category: 'biome',
          severity: 'error',
          message: 'Distance-culled grass & wildflower chunks must set userData.forceVisibleOnGlbExport = true',
          deltaMeters: 1,
          position: [-210, 4, 8],
        });
      }
      if (biomeStats.kashfulRiversideRatio < 0.78) {
        issues.push({
          id: 'biome_kashful_river_ratio',
          objectName: 'RIVERSIDE_KASHFUL_PLUMES',
          category: 'biome',
          severity: 'error',
          message: `Riverside Kashful share is ${(biomeStats.kashfulRiversideRatio * 100).toFixed(0)}% (expected >= 78% along South River banks)`,
          deltaMeters: 1,
          position: [-20, -35, 195],
        });
      }
      if (biomeStats.kashfulRoadTrackViolations > 0) {
        issues.push({
          id: 'biome_kashful_west_shoulder',
          objectName: 'RIVERSIDE_KASHFUL_PLUMES',
          category: 'biome',
          severity: 'error',
          message: `${biomeStats.kashfulRoadTrackViolations} Kashful reeds encroaching inside ±5.2m West Approach road track`,
          deltaMeters: biomeStats.kashfulRoadTrackViolations,
          position: [-240, 4, 4],
        });
      }
    }

    if (
      !godRaysMesh ||
      godRaysMesh.userData?.excludeFromGlbExport !== true ||
      godRaysMesh.castShadow
    ) {
      issues.push({
        id: 'biome_god_rays_tag',
        objectName: 'CANOPY_GOD_RAYS',
        category: 'biome',
        severity: 'error',
        message: 'Volumetric canopy god rays missing or not tagged excludeFromGlbExport = true (and castShadow = false)',
        deltaMeters: 1,
        position: [-260, 10, 0],
      });
    }

    // Texture VRAM Guardrail Audit (8GB RAM / Ryzen 5 5600G): <= 1024×1024 max dimension & <= 4 anisotropy
    const checkedTextures = new Set<THREE.Texture>();
    let vramViolationFound = false;
    scene.traverse((obj) => {
      if (vramViolationFound || !(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!m || !(m instanceof THREE.MeshStandardMaterial)) continue;
        const texList = [m.map, m.normalMap, m.roughnessMap, m.aoMap, m.metalnessMap];
        for (const tex of texList) {
          if (!tex || checkedTextures.has(tex)) continue;
          checkedTextures.add(tex);
          if (tex.anisotropy > 4) {
            issues.push({
              id: `tex_aniso_${tex.uuid.slice(0, 8)}`,
              objectName: obj.name || 'MaterialTexture',
              category: 'textures',
              severity: 'warning',
              message: `Texture anisotropy ${tex.anisotropy} exceeds <= 4 VRAM guardrail`,
              deltaMeters: tex.anisotropy - 4,
              position: [0, 12, 0],
            });
            vramViolationFound = true;
            break;
          }
          const img = tex.image as
            | { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number }
            | undefined;
          const tw = img?.naturalWidth || img?.width || 0;
          const th = img?.naturalHeight || img?.height || 0;
          if (tw > 1024 || th > 1024) {
            issues.push({
              id: `tex_dim_${tex.uuid.slice(0, 8)}`,
              objectName: obj.name || 'MaterialTexture',
              category: 'textures',
              severity: 'error',
              message: `Texture resolution ${tw}×${th} exceeds 1024×1024 VRAM cap`,
              deltaMeters: Math.max(tw, th) - 1024,
              position: [0, 12, 0],
            });
            vramViolationFound = true;
            break;
          }
        }
      }
    });

    if (!kashfulPlumes || kashfulPlumes.count < 200 || kashfulPlumes.castShadow) {
      issues.push({
        id: 'biome_kashful_reeds',
        objectName: 'RIVERSIDE_KASHFUL_PLUMES',
        category: 'biome',
        severity: 'error',
        message: 'Riverside Kashful white-plumed reeds missing or casting shadows',
        deltaMeters: 1,
        position: [-20, -38, 195],
      });
    }

    if (
      !fallingLeaves ||
      fallingLeaves.userData?.excludeFromGlbExport !== true ||
      fallingLeaves.castShadow
    ) {
      issues.push({
        id: 'biome_falling_leaves_tag',
        objectName: 'FALLING_LEAVES_PARTICLES',
        category: 'biome',
        severity: 'error',
        message: 'Drifting falling leaves missing or not tagged excludeFromGlbExport = true',
        deltaMeters: 1,
        position: [-240, 8, 4],
      });
    }

    if (shrubMesh && shrubMesh.castShadow) {
      issues.push({
        id: 'biome_shrub_shadow_guard',
        objectName: 'HIGHLAND_SHRUBS_INSTANCED',
        category: 'biome',
        severity: 'error',
        message: 'Instanced highland shrubs must keep castShadow = false for smooth FPS',
        deltaMeters: 1,
        position: [-210, 4, 12],
      });
    }

    // Verify Pass 5.2 Golden Swaying Wheat Field on West Approach LEFT (-Z) + rustic fence & 4 hay bales
    const wheatStats = wheatFieldGroup?.userData?.wheatStats as WheatFieldStats | undefined;
    if (
      !wheatFieldGroup ||
      !wheatChunksGroup ||
      wheatChunksGroup.children.length === 0 ||
      !wheatStats ||
      wheatStats.westWheatCount < 6000 ||
      wheatStats.hayBaleCount !== 4
    ) {
      issues.push({
        id: 'pass52_wheat_field_missing',
        objectName: 'WEST_GOLDEN_WHEAT_FIELD',
        category: 'biome',
        severity: 'error',
        message: 'Pass 5.2 Golden Swaying Wheat Field (west LEFT -Z + 4 hay bales) missing or under-populated',
        deltaMeters: 1,
        position: [-230, 3, -24],
      });
    } else {
      if (wheatStats.roadViolationCount > 0) {
        issues.push({
          id: 'pass52_wheat_road_clearance',
          objectName: 'WEST_GOLDEN_WHEAT_FIELD',
          category: 'biome',
          severity: 'error',
          message: `${wheatStats.roadViolationCount} wheat stalks encroach inside ±5m road clearance`,
          deltaMeters: wheatStats.roadViolationCount,
          position: [-230, 3, -8],
        });
      }
      for (const wChild of wheatChunksGroup.children) {
        if (wChild.castShadow || wChild.userData?.forceVisibleOnGlbExport !== true) {
          issues.push({
            id: 'pass52_wheat_chunk_flags',
            objectName: wChild.name || 'GOLDEN_WHEAT_64M_CHUNKS',
            category: 'biome',
            severity: 'error',
            message: 'Wheat chunks must keep castShadow = false and forceVisibleOnGlbExport = true',
            deltaMeters: 1,
            position: [-230, 3, -24],
          });
          break;
        }
      }
    }

    // Verify Pass 5.2 64m-Chunked @dgreenheck/ez-tree Forest (5 archetypes: Oak, Ash, Pine, Aspen, Roadside Oak) & clearances
    if (
      !ezForestGroup ||
      ezForestGroup.children.length < 10 ||
      !biomeStats ||
      biomeStats.oakCount === 0 ||
      biomeStats.ashCount === 0 ||
      biomeStats.pineCount === 0 ||
      biomeStats.aspenCount === 0 ||
      biomeStats.roadsideCount === 0
    ) {
      issues.push({
        id: 'biome_ez_forest_missing',
        objectName: 'EZ_TREE_FOREST_64M_CHUNKS',
        category: 'biome',
        severity: 'error',
        message: '64m-chunked @dgreenheck/ez-tree forest (Oak, Ash, Pine, Aspen, Roadside Oak) missing or incomplete',
        deltaMeters: 1,
        position: [-250, 8, 12],
      });
    } else {
      for (const child of ezForestGroup.children) {
        if (
          !(child instanceof THREE.InstancedMesh) ||
          !child.customDepthMaterial ||
          child.userData?.forceVisibleOnGlbExport !== true
        ) {
          issues.push({
            id: `ez_forest_chunk_${child.name}`,
            objectName: child.name || 'EZ_TREE_FOREST_64M_CHUNKS',
            category: 'biome',
            severity: 'error',
            message: 'EZ-Tree InstancedMesh chunk missing 90m shadow customDepthMaterial or forceVisibleOnGlbExport',
            deltaMeters: 1,
            position: [-250, 8, 12],
          });
          break;
        }
      }
      for (let i = 0; i < biomeStats.treeSamples.length; i++) {
        const t = biomeStats.treeSamples[i];
        // Strict ±4.5m clear road track along West Approach (allows dramatic overhanging boughs above!)
        if (t.x < -160 && t.x > -620 && Math.abs(t.z - getWestRoadZ(t.x)) < 4.5) {
          issues.push({
            id: `tree_west_road_${t.species}_${i}`,
            objectName: `Tree(${t.species}) #${i}`,
            category: 'biome',
            severity: 'error',
            message: 'Tree trunk encroaches inside ±4.5m West Approach road track',
            deltaMeters: 4.5 - Math.abs(t.z - getWestRoadZ(t.x)),
            position: [t.x, getGroundY(t.x, t.z) + 4, t.z],
          });
          break;
        }
        if (isInsideWestWheatField(t.x, t.z, -1.0)) {
          issues.push({
            id: `tree_west_wheat_${t.species}_${i}`,
            objectName: `Tree(${t.species}) #${i}`,
            category: 'biome',
            severity: 'error',
            message: 'Tree trunk encroaches inside the sunny West Golden Wheat Field',
            deltaMeters: 1,
            position: [t.x, getGroundY(t.x, t.z) + 4, t.z],
          });
          break;
        }
        if (t.x > -TOWN_APOTHEM - APRON_CLEAR_WIDTH && t.x < -TOWN_APOTHEM && Math.abs(t.z) < 40) {
          issues.push({
            id: `tree_west_apron_${t.species}_${i}`,
            objectName: `Tree(${t.species}) #${i}`,
            category: 'apron',
            severity: 'error',
            message: 'Tree encroaches inside 25m cleared West Gatehouse grass apron',
            deltaMeters: 1,
            position: [t.x, getGroundY(t.x, t.z) + 4, t.z],
          });
          break;
        }
        if (t.x > EAST_ROAD_START_X && t.x < EAST_ROAD_END_X && Math.abs(t.z - getEastRoadZ(t.x)) < 60) {
          issues.push({
            id: `tree_east_exit_${t.species}_${i}`,
            objectName: `Tree(${t.species}) #${i}`,
            category: 'biome',
            severity: 'error',
            message: 'Tree encroaches inside open ±60m East Exit valley sightline',
            deltaMeters: 60 - Math.abs(t.z - getEastRoadZ(t.x)),
            position: [t.x, getGroundY(t.x, t.z) + 4, t.z],
          });
          break;
        }
      }
    }
  });

  const buildBeforeAfterSummary = (): AuditBeforeAfterSummary => {
    const outerBiomeObj = scene.getObjectByName('OUTER_BIOME');
    const b = outerBiomeObj?.userData?.biomeStats as OuterBiomeStats | undefined;
    return {
      beforeFps: 23,
      afterFps: liveStats?.fps ?? 60,
      beforeDrawCalls: '483',
      afterDrawCalls: liveStats?.drawCalls ?? 0,
      beforeOuterBiomeTriangles: 1413000,
      afterOuterBiomeTriangles: b?.outerBiomeTriangles ?? 0,
      afterRenderedTriangles: liveStats?.triangles ?? 0,
      meadowGrassTufts: b?.meadowGrassCount ?? 0,
      tallGrassTufts: b?.tallGrassCount ?? 0,
      wildflowerClusters: b?.wildflowerCount ?? 0,
      treeCount: b?.treeCount ?? 0,
      treeDrawCalls: b?.treeDrawCalls ?? 8,
      godRayShafts: b?.godRayShaftCount ?? 12,
      kashfulCount: b?.kashfulCount ?? 0,
      kashfulRiversideRatio: b?.kashfulRiversideRatio ?? 0,
      spatialChunkCount: b?.totalSpatialChunks ?? 0,
      shadowMapSize: liveStats?.shadowMapSize ?? 1024,
    };
  };

  const totalTasks = Math.max(1, tasks.length);
  let cursor = 0;
  const CHUNK_SIZE = 20;

  function step() {
    if (cancelled) return;
    const end = Math.min(totalTasks, cursor + CHUNK_SIZE);
    for (let i = cursor; i < end; i++) {
      tasks[i]();
    }
    cursor = end;

    const done = cursor >= totalTasks;
    onProgress({
      status: done ? 'complete' : 'running',
      progress: Math.round((cursor / totalTasks) * 100),
      checkedCount: cursor,
      issues: [...issues],
      durationMs: Math.round(performance.now() - startTime),
      beforeAfter: done ? buildBeforeAfterSummary() : undefined,
    });

    if (!done) {
      rafId = requestAnimationFrame(step);
    }
  }

  onProgress({
    status: 'running',
    progress: 0,
    checkedCount: 0,
    issues: [],
    durationMs: 0,
  });
  rafId = requestAnimationFrame(step);

  return {
    cancel() {
      cancelled = true;
      cancelAnimationFrame(rafId);
    },
  };
}

/**
 * Builds a single merged LineSegments wireframe for all oriented Pass 2 building OBBs
 * plus Box3Helpers for fortress walls/gatehouse, 25m West apron, and Hero Inn pad.
 * Tagged userData.excludeFromGlbExport = true so Blender .glb stays 100% clean.
 */
export function buildDebugBoundsGroup(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'WORLD_AUDIT_DEBUG_BOUNDS';
  group.visible = false;
  group.userData.excludeFromGlbExport = true;

  const obbPositions: number[] = [];

  for (const fp of getSolidFootprints()) {
    if (fp.obb && (fp.category === 'building' || fp.category === 'bridge')) {
      // Draw crisp oriented 3D wireframe box (bottom + top + 4 corner verticals) merged into 1 draw call
      const { cx, cz, halfW, halfD, rotationY } = fp.obb;
      const cos = Math.cos(rotationY);
      const sin = Math.sin(rotationY);
      const y0 = 0.08;
      const y1 = fp.maxHeight ?? fp.box.max.y;

      const corners: Array<[number, number]> = [
        [-halfW, -halfD],
        [halfW, -halfD],
        [halfW, halfD],
        [-halfW, halfD],
      ].map(([lx, lz]) => [
        cx + lx * cos + lz * sin,
        cz - lx * sin + lz * cos,
      ]);

      for (let k = 0; k < 4; k++) {
        const [ax, az] = corners[k];
        const [bx, bz] = corners[(k + 1) % 4];
        // Bottom loop
        obbPositions.push(ax, y0, az, bx, y0, bz);
        // Top loop
        obbPositions.push(ax, y1, az, bx, y1, bz);
        // Vertical corner post
        obbPositions.push(ax, y0, az, ax, y1, az);
      }
      continue;
    }

    const color =
      fp.category === 'wall' || fp.category === 'tower'
        ? 0x38bdf8
        : fp.category === 'shack'
          ? 0xf59e0b
          : 0x34d399;
    const helper = new THREE.Box3Helper(fp.box, new THREE.Color(color));
    helper.userData.excludeFromGlbExport = true;
    group.add(helper);
  }

  if (obbPositions.length > 0) {
    const obbGeo = new THREE.BufferGeometry();
    obbGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(obbPositions, 3),
    );
    const obbLines = new THREE.LineSegments(
      obbGeo,
      new THREE.LineBasicMaterial({ color: 0x34d399 }),
    );
    obbLines.name = 'DEBUG_BUILDING_OBB_WIREFRAME';
    obbLines.userData.excludeFromGlbExport = true;
    group.add(obbLines);
  }

  // Highlight reserved 12m × 10m Hero Inn Lot in warm amber
  const ix = HERO_INN_LOT.x;
  const iz = HERO_INN_LOT.z;
  const ihw = HERO_INN_LOT.width * 0.5;
  const ihd = HERO_INN_LOT.depth * 0.5;
  const innPts = [
    new THREE.Vector3(ix - ihw, 0.55, iz - ihd),
    new THREE.Vector3(ix + ihw, 0.55, iz - ihd),
    new THREE.Vector3(ix + ihw, 0.55, iz + ihd),
    new THREE.Vector3(ix - ihw, 0.55, iz + ihd),
    new THREE.Vector3(ix - ihw, 0.55, iz - ihd),
  ];
  const innLine = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(innPts),
    new THREE.LineBasicMaterial({ color: 0xf59e0b }),
  );
  innLine.userData.excludeFromGlbExport = true;
  group.add(innLine);

  // Highlight the abrupt 25m cleared West grass apron boundary line (x = -185m)
  const pts = [
    new THREE.Vector3(-185, 0.35, -75),
    new THREE.Vector3(-185, 0.35, 75),
    new THREE.Vector3(-160, 0.35, 75),
    new THREE.Vector3(-160, 0.35, -75),
    new THREE.Vector3(-185, 0.35, -75),
  ];
  const apronLine = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineBasicMaterial({ color: 0x22c55e }),
  );
  apronLine.userData.excludeFromGlbExport = true;
  group.add(apronLine);

  group.traverse((o) => {
    o.userData.excludeFromGlbExport = true;
  });

  return group;
}
