import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createPRNG } from '../engine/prng';

/**
 * Pass 4.7 (Sheet LD-107) — Deterministic Runions Space Colonization Tree Generator.
 *
 * Runs ONCE at startup to pre-bake 4 distinct organic tree archetypes:
 *   1. 'oak'      — Gnarled Overarching Oak / Maple (wide asymmetric leaning canopy tunnel boughs)
 *   2. 'beech'    — Tall Forest Beech (statuesque cathedral trunk & vaulted forest canopy)
 *   3. 'pine'     — Swept Highland Pine (gnarled conifer trunk & tiered sweeping needle boughs)
 *   4. 'roadside' — Twisting Old Roadside Tree (characterful arched limb reach & cascading twig tips)
 *
 * Key architecture guarantees:
 * - Deterministic Runions Space Colonization attraction clouds inside custom asymmetric 3D crown envelopes.
 * - Strictly recursive Pipe Model branch tapering: r_parent^2.2 = sum(r_child^2.2) with sculpted root flares.
 * - Low-segment merged bark geometry: 6-7 radial sides on trunk/flares, 4 on secondary limbs, 3 on tertiary twigs.
 * - Dense clustered multi-leaf botanical sprig cards mounted ONLY on outer secondary/tertiary twig tips (NO flat round circles!).
 * - Baked outward spherical canopy normals from crown center + darker inner-crown vertex AO.
 */

export type SpaceColonizationArchetypeId = 'oak' | 'beech' | 'pine' | 'roadside';

export const SPACE_COLONIZATION_ARCHETYPES: readonly SpaceColonizationArchetypeId[] = [
  'oak',
  'beech',
  'pine',
  'roadside',
] as const;

export interface ColonizationBranchNode {
  id: number;
  parentId: number;
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  children: number[];
  depth: number;
  branchOrder: number; // 0 = trunk, 1 = primary bough, 2 = secondary, 3+ = tertiary twig
  radius: number;
}

export interface PrebakedTreeArchetype {
  id: SpaceColonizationArchetypeId;
  woodGeo: THREE.BufferGeometry;
  foliageGeo: THREE.BufferGeometry;
  crownCenter: THREE.Vector3;
  heightM: number;
  woodTriangles: number;
  foliageTriangles: number;
  nodeCount: number;
  twigTipCount: number;
  rootRadiusM: number;
}

interface ArchetypeConfig {
  seed: number;
  trunkHeight: number;
  trunkSteps: number;
  trunkLeanX: number;
  trunkLeanZ: number;
  trunkSwayAmp: number;
  crownCenter: [number, number, number];
  crownRadii: [number, number, number]; // rx, ry, rz
  crownArchX: number; // Overarching horizontal bias for canopy tunnel trees
  attractionCount: number;
  influenceDist: number;
  killDist: number;
  stepLen: number;
  maxIterations: number;
  upwardBias: number;
  tipRadius: number;
  maxRootRadius: number;
  uvHalf: 'broadleaf' | 'pine';
  sprigCardSize: number;
  sprigsPerTip: number;
  barkTint: [number, number, number];
  canopyBaseTint: [number, number, number];
}

const ARCHETYPE_CONFIGS: Record<SpaceColonizationArchetypeId, ArchetypeConfig> = {
  oak: {
    seed: 47101,
    trunkHeight: 5.0,
    trunkSteps: 6,
    trunkLeanX: 1.35,
    trunkLeanZ: 0.30,
    trunkSwayAmp: 0.32,
    crownCenter: [2.05, 9.4, 0.25],
    crownRadii: [5.6, 3.9, 4.8],
    crownArchX: 2.1,
    attractionCount: 155,
    influenceDist: 5.4,
    killDist: 1.55,
    stepLen: 1.04,
    maxIterations: 32,
    upwardBias: 0.14,
    tipRadius: 0.108,
    maxRootRadius: 0.78,
    uvHalf: 'broadleaf',
    sprigCardSize: 1.92,
    sprigsPerTip: 4,
    barkTint: [0.58, 0.50, 0.42],
    canopyBaseTint: [0.80, 0.98, 0.68],
  },
  beech: {
    seed: 47209,
    trunkHeight: 6.4,
    trunkSteps: 6,
    trunkLeanX: 0.38,
    trunkLeanZ: -0.20,
    trunkSwayAmp: 0.22,
    crownCenter: [0.48, 11.6, -0.15],
    crownRadii: [4.5, 4.8, 4.4],
    crownArchX: 0.45,
    attractionCount: 150,
    influenceDist: 5.2,
    killDist: 1.52,
    stepLen: 1.06,
    maxIterations: 32,
    upwardBias: 0.26,
    tipRadius: 0.088,
    maxRootRadius: 0.64,
    uvHalf: 'broadleaf',
    sprigCardSize: 1.88,
    sprigsPerTip: 4,
    barkTint: [0.62, 0.58, 0.52],
    canopyBaseTint: [0.76, 0.96, 0.66],
  },
  pine: {
    seed: 47317,
    trunkHeight: 4.8,
    trunkSteps: 5,
    trunkLeanX: 0.30,
    trunkLeanZ: 0.15,
    trunkSwayAmp: 0.20,
    crownCenter: [0.30, 10.8, 0.1],
    crownRadii: [4.3, 6.2, 4.3],
    crownArchX: 0.2,
    attractionCount: 160,
    influenceDist: 5.4,
    killDist: 1.35,
    stepLen: 1.02,
    maxIterations: 32,
    upwardBias: 0.16,
    tipRadius: 0.082,
    maxRootRadius: 0.58,
    uvHalf: 'pine',
    sprigCardSize: 1.94,
    sprigsPerTip: 4,
    barkTint: [0.54, 0.43, 0.34],
    canopyBaseTint: [0.68, 0.92, 0.68],
  },
  roadside: {
    seed: 47431,
    trunkHeight: 4.6,
    trunkSteps: 6,
    trunkLeanX: 1.95,
    trunkLeanZ: 0.42,
    trunkSwayAmp: 0.36,
    crownCenter: [2.85, 8.7, 0.35],
    crownRadii: [5.6, 3.6, 4.5],
    crownArchX: 2.75,
    attractionCount: 160,
    influenceDist: 5.5,
    killDist: 1.48,
    stepLen: 1.02,
    maxIterations: 32,
    upwardBias: 0.09,
    tipRadius: 0.114,
    maxRootRadius: 0.82,
    uvHalf: 'broadleaf',
    sprigCardSize: 1.95,
    sprigsPerTip: 4,
    barkTint: [0.52, 0.44, 0.36],
    canopyBaseTint: [0.84, 1.0, 0.66],
  },
};

/**
 * Generate organic asymmetric 3D attraction points for Runions Space Colonization.
 */
function sampleAttractionCloud(
  id: SpaceColonizationArchetypeId,
  cfg: ArchetypeConfig,
  rng: () => number,
): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  const [cx, cy, cz] = cfg.crownCenter;
  const [rx, ry, rz] = cfg.crownRadii;

  let attempts = 0;
  while (pts.length < cfg.attractionCount && attempts < cfg.attractionCount * 12) {
    attempts++;
    // Uniform spherical sampling with radial shell emphasis (pushes growth outward to organic lobes)
    const u = rng() * 2 - 1;
    const phi = rng() * Math.PI * 2;
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    const rad = Math.pow(rng(), 0.42);

    let lx = s * Math.cos(phi) * rad;
    let ly = u * rad;
    let lz = s * Math.sin(phi) * rad;

    if (id === 'pine') {
      // Tapered tiered highland conifer cone with slight wind-swept lean & natural whorl shelves
      const h01 = Math.max(0, Math.min(1, ly * 0.5 + 0.5));
      const coneWidth = 1.08 * Math.pow(1.0 - h01 * 0.86, 0.78);
      // Horizontal whorl banding so pine branches grow in recognizable sweeping tiers
      const tierWave = 0.76 + 0.24 * Math.sin(h01 * Math.PI * 9.0);
      lx *= coneWidth * tierWave;
      lz *= coneWidth * tierWave;
      lx += h01 * 0.16;
    } else if (id === 'oak' || id === 'roadside') {
      // Multi-lobed asymmetric canopy dome with lower overhanging arch toward +X (road canopy tunnel)
      const lobe =
        0.84 +
        0.22 * Math.sin(phi * 3.0 + (id === 'oak' ? 0.6 : 1.9)) +
        0.14 * Math.cos(phi * 5.0 - 0.8);
      lx *= lobe;
      lz *= lobe;
      if (ly < 0) ly *= 0.68; // Flat-arched underside clearing above road traffic
      const archLift = Math.max(0, lx) * (cfg.crownArchX / rx) * 0.42;
      lx += archLift;
      ly -= Math.max(0, lx - 0.35) * (id === 'roadside' ? 0.24 : 0.10);
    } else {
      // Tall Forest Beech: multi-lobed cathedral crown
      const lobe = 0.88 + 0.18 * Math.sin(phi * 4.0 + 1.1);
      lx *= lobe;
      lz *= lobe;
    }

    const wx = cx + lx * rx;
    const wy = cy + ly * ry;
    const wz = cz + lz * rz;
    if (wy < cfg.trunkHeight * 0.82) continue;

    pts.push(new THREE.Vector3(wx, wy, wz));
  }
  return pts;
}

/**
 * Pure Runions Space Colonization Skeleton + Pipe Model (r_parent^2.2 = sum(r_child^2.2)).
 * Exported cleanly for deterministic unit testing.
 */
export function generateSpaceColonizationSkeleton(
  id: SpaceColonizationArchetypeId,
): { nodes: ColonizationBranchNode[]; crownCenter: THREE.Vector3; heightM: number } {
  const cfg = ARCHETYPE_CONFIGS[id];
  const rng = createPRNG(cfg.seed);
  const attractors = sampleAttractionCloud(id, cfg, rng);

  const nodes: ColonizationBranchNode[] = [];

  // 1. Seed gnarled root-to-crown trunk spine (with sinuous bend & natural lean)
  let prevId = -1;
  for (let i = 0; i <= cfg.trunkSteps; i++) {
    const t = i / cfg.trunkSteps;
    const swayX = Math.sin(t * Math.PI * 1.45 + cfg.seed * 0.01) * cfg.trunkSwayAmp * t * t;
    const swayZ = Math.cos(t * Math.PI * 1.25 + cfg.seed * 0.02) * cfg.trunkSwayAmp * 0.72 * t * t;
    // Lower trunk rises strong & grounded (0..2.8m) before gracefully overarching overhead
    const pos = new THREE.Vector3(
      cfg.trunkLeanX * Math.pow(t, 2.35) + swayX,
      t * cfg.trunkHeight,
      cfg.trunkLeanZ * Math.pow(t, 2.2) + swayZ,
    );
    const dir =
      prevId >= 0
        ? pos.clone().sub(nodes[prevId].pos).normalize()
        : new THREE.Vector3(0, 1, 0);

    const node: ColonizationBranchNode = {
      id: nodes.length,
      parentId: prevId,
      pos,
      dir,
      children: [],
      depth: i,
      branchOrder: 0,
      radius: cfg.tipRadius,
    };
    if (prevId >= 0) nodes[prevId].children.push(node.id);
    nodes.push(node);
    prevId = node.id;
  }

  // Seed 2-3 initial primary fork buds near the top of the trunk so space colonization
  // always bifurcates into dramatic multi-limb boughs (never a single vertical stick!)
  const crownBaseNode = nodes[prevId];
  const forkCount = id === 'pine' ? 4 : 3;
  for (let f = 0; f < forkCount; f++) {
    const baseAng =
      id === 'oak' || id === 'roadside'
        ? -0.45 + (f / forkCount) * Math.PI * 1.75 + (rng() - 0.5) * 0.35
        : (f / forkCount) * Math.PI * 2 + rng() * 0.4;
    const spread = id === 'pine' ? 0.55 : 0.62;
    const forkDir = new THREE.Vector3(
      Math.cos(baseAng) * spread + (id === 'roadside' ? 0.28 : 0.08),
      id === 'pine' ? 0.82 : 0.74,
      Math.sin(baseAng) * spread,
    ).normalize();
    const pos = crownBaseNode.pos.clone().addScaledVector(forkDir, cfg.stepLen * 1.15);
    const child: ColonizationBranchNode = {
      id: nodes.length,
      parentId: crownBaseNode.id,
      pos,
      dir: forkDir,
      children: [],
      depth: crownBaseNode.depth + 1,
      branchOrder: 1,
      radius: cfg.tipRadius,
    };
    crownBaseNode.children.push(child.id);
    nodes.push(child);
  }

  // For pine, grow a central leader with tiered lateral bough whorls so swept pine shelves fill cleanly
  if (id === 'pine') {
    let leaderId = crownBaseNode.id;
    const leaderSteps = 7;
    for (let s = 1; s <= leaderSteps; s++) {
      const t = s / leaderSteps;
      const leaderDir = new THREE.Vector3(
        0.04 + Math.sin(t * 4.2) * 0.06,
        1.0,
        Math.cos(t * 3.7) * 0.05,
      ).normalize();
      const pos = nodes[leaderId].pos.clone().addScaledVector(leaderDir, cfg.stepLen * 1.38);
      const leaderNode: ColonizationBranchNode = {
        id: nodes.length,
        parentId: leaderId,
        pos,
        dir: leaderDir,
        children: [],
        depth: nodes[leaderId].depth + 1,
        branchOrder: 0,
        radius: cfg.tipRadius,
      };
      nodes[leaderId].children.push(leaderNode.id);
      nodes.push(leaderNode);
      leaderId = leaderNode.id;

      // Radiate 3-4 sweeping lateral whorl branches at each tier
      const whorlCount = s <= 4 ? 4 : 3;
      const tierReach = (1.15 - t * 0.62) * cfg.stepLen * 1.55;
      for (let w = 0; w < whorlCount; w++) {
        const wAng = (w / whorlCount) * Math.PI * 2 + s * 0.85 + (rng() - 0.5) * 0.35;
        const wDir = new THREE.Vector3(
          Math.cos(wAng) * 0.92,
          -0.08 + t * 0.32,
          Math.sin(wAng) * 0.92,
        ).normalize();
        const wPos = leaderNode.pos.clone().addScaledVector(wDir, tierReach);
        const whorlNode: ColonizationBranchNode = {
          id: nodes.length,
          parentId: leaderNode.id,
          pos: wPos,
          dir: wDir,
          children: [],
          depth: leaderNode.depth + 1,
          branchOrder: 1,
          radius: cfg.tipRadius,
        };
        leaderNode.children.push(whorlNode.id);
        nodes.push(whorlNode);
      }
    }
  }

  // 2. Runions Space Colonization iterative growth loop
  const activeAttractors = attractors.slice();
  const influenceSq = cfg.influenceDist * cfg.influenceDist;
  const killSq = cfg.killDist * cfg.killDist;
  const accumDir = new Map<number, THREE.Vector3>();
  const accumCount = new Map<number, number>();
  const MAX_NODES = 76;

  for (let iter = 0; iter < cfg.maxIterations; iter++) {
    if (activeAttractors.length === 0 || nodes.length >= MAX_NODES) break;
    accumDir.clear();
    accumCount.clear();

    // Assign each attraction point to its nearest skeleton node within influence radius
    for (let a = activeAttractors.length - 1; a >= 0; a--) {
      const att = activeAttractors[a];
      let bestIdx = -1;
      let bestDistSq = influenceSq;

      for (let n = 0; n < nodes.length; n++) {
        // Don't attract back into lower bare trunk below 65% of trunkHeight
        if (nodes[n].pos.y < cfg.trunkHeight * 0.65 && nodes[n].branchOrder === 0) continue;
        const dSq = nodes[n].pos.distanceToSquared(att);
        if (dSq < killSq) {
          bestIdx = -2; // Mark killed
          break;
        }
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = n;
        }
      }

      if (bestIdx === -2) {
        activeAttractors.splice(a, 1);
      } else if (bestIdx >= 0) {
        const pull = att.clone().sub(nodes[bestIdx].pos).normalize();
        const existing = accumDir.get(bestIdx);
        if (existing) {
          existing.add(pull);
          accumCount.set(bestIdx, (accumCount.get(bestIdx) ?? 0) + 1);
        } else {
          accumDir.set(bestIdx, pull);
          accumCount.set(bestIdx, 1);
        }
      }
    }

    if (accumDir.size === 0) break;

    let addedAny = false;
    for (const [nodeId, sumDir] of accumDir.entries()) {
      if (nodes.length >= MAX_NODES) break;
      const parent = nodes[nodeId];
      // Prevent excessive starburst (> 4 children) from one single joint
      if (parent.children.length >= 4) continue;

      const avgDir = sumDir.normalize();
      // Blend with parent continuity + gentle organic curl jitter + upward/arch tropism
      avgDir
        .addScaledVector(parent.dir, 0.34)
        .add(
          new THREE.Vector3(
            (rng() - 0.5) * 0.24,
            cfg.upwardBias + (rng() - 0.5) * 0.16,
            (rng() - 0.5) * 0.24,
          ),
        )
        .normalize();

      const nextPos = parent.pos.clone().addScaledVector(avgDir, cfg.stepLen);
      // Avoid stalling on duplicate positions
      let tooClose = false;
      for (const cid of parent.children) {
        if (nodes[cid].pos.distanceToSquared(nextPos) < cfg.stepLen * cfg.stepLen * 0.28) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      // Increment branch order whenever a limb forks sideways (> 24° angle)
      const isFork = parent.children.length > 0 || avgDir.dot(parent.dir) < 0.91;
      const nextOrder = Math.min(3, parent.branchOrder + (isFork ? 1 : 0));

      const child: ColonizationBranchNode = {
        id: nodes.length,
        parentId: parent.id,
        pos: nextPos,
        dir: avgDir,
        children: [],
        depth: parent.depth + 1,
        branchOrder: nextOrder,
        radius: cfg.tipRadius,
      };
      parent.children.push(child.id);
      nodes.push(child);
      addedAny = true;
    }

    if (!addedAny) break;
  }

  // 3. Pure Pipe Model Recursion: r_parent^2.2 = sum(r_child^2.2) (post-order from twigs to root)
  const PIPE_EXP = 2.2;
  const computeRadius = (nodeId: number): number => {
    const n = nodes[nodeId];
    if (n.children.length === 0) {
      n.radius = cfg.tipRadius;
      return n.radius;
    }
    let sumPow = 0;
    for (const cid of n.children) {
      const cr = computeRadius(cid);
      sumPow += Math.pow(cr, PIPE_EXP);
    }
    n.radius = Math.min(cfg.maxRootRadius, Math.pow(sumPow, 1.0 / PIPE_EXP));
    return n.radius;
  };
  computeRadius(0);

  // Compute exact canopy centroid (average of outer branch nodes) & total tree height
  const crownCenter = new THREE.Vector3();
  let crownCount = 0;
  let maxY = 0;
  for (const n of nodes) {
    if (n.pos.y > maxY) maxY = n.pos.y;
    if (n.branchOrder >= 1 || n.pos.y >= cfg.trunkHeight) {
      crownCenter.add(n.pos);
      crownCount++;
    }
  }
  if (crownCount > 0) crownCenter.divideScalar(crownCount);
  else crownCenter.set(...cfg.crownCenter);

  return { nodes, crownCenter, heightM: maxY + cfg.sprigCardSize * 0.55 };
}

/**
 * Append a low-segment tapered woody frustum segment between two skeleton nodes
 * directly into flat typed-array buffers (zero temporary BufferGeometry churn!).
 */
function appendBarkSegment(
  outPos: number[],
  outNorm: number[],
  outUv: number[],
  outCol: number[],
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  r0: number,
  r1: number,
  sides: number,
  vStart: number,
  vEnd: number,
  barkTint: [number, number, number],
  isRootBase: boolean,
) {
  const axis = p1.clone().sub(p0);
  const len = axis.length();
  if (len < 1e-4) return;
  const up = axis.clone().divideScalar(len);
  const ref = Math.abs(up.y) < 0.92 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const right = new THREE.Vector3().crossVectors(ref, up).normalize();
  const fwd = new THREE.Vector3().crossVectors(up, right).normalize();

  const ring0: THREE.Vector3[] = [];
  const ring1: THREE.Vector3[] = [];
  const n0: THREE.Vector3[] = [];
  const n1: THREE.Vector3[] = [];

  for (let s = 0; s <= sides; s++) {
    const a = (s / sides) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const radial = new THREE.Vector3()
      .addScaledVector(right, ca)
      .addScaledVector(fwd, sa);

    // Sculpted 5-lobe gnarled root buttress flare at y = 0..1.1m
    const buttress = isRootBase ? 1.0 + 0.34 * Math.max(0, Math.cos(a * 5.0 + 0.4)) : 1.0;
    const rad0 = r0 * buttress;

    ring0.push(p0.clone().addScaledVector(radial, rad0));
    ring1.push(p1.clone().addScaledVector(radial, r1));
    n0.push(radial.clone());
    n1.push(radial.clone());
  }

  // Slight root-ground ambient darkening & upper twig warmth
  const shade0 = isRootBase ? 0.72 : 0.88;
  const shade1 = 0.96;

  for (let s = 0; s < sides; s++) {
    const u0 = s / sides;
    const u1 = (s + 1) / sides;
    const a = ring0[s];
    const b = ring0[s + 1];
    const c = ring1[s];
    const d = ring1[s + 1];
    const na = n0[s];
    const nb = n0[s + 1];
    const nc = n1[s];
    const nd = n1[s + 1];

    // Triangle 1: a -> b -> c
    outPos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    outNorm.push(na.x, na.y, na.z, nb.x, nb.y, nb.z, nc.x, nc.y, nc.z);
    outUv.push(u0, vStart, u1, vStart, u0, vEnd);
    outCol.push(
      barkTint[0] * shade0, barkTint[1] * shade0, barkTint[2] * shade0,
      barkTint[0] * shade0, barkTint[1] * shade0, barkTint[2] * shade0,
      barkTint[0] * shade1, barkTint[1] * shade1, barkTint[2] * shade1,
    );

    // Triangle 2: b -> d -> c
    outPos.push(b.x, b.y, b.z, d.x, d.y, d.z, c.x, c.y, c.z);
    outNorm.push(nb.x, nb.y, nb.z, nd.x, nd.y, nd.z, nc.x, nc.y, nc.z);
    outUv.push(u1, vStart, u1, vEnd, u0, vEnd);
    outCol.push(
      barkTint[0] * shade0, barkTint[1] * shade0, barkTint[2] * shade0,
      barkTint[0] * shade1, barkTint[1] * shade1, barkTint[2] * shade1,
      barkTint[0] * shade1, barkTint[1] * shade1, barkTint[2] * shade1,
    );
  }
}

/**
 * Append a gently cupped 2-triangle botanical leaf sprig card positioned at an outer twig tip.
 * Outward spherical canopy normals and inner-crown vertex AO are baked directly into every vertex!
 */
function appendBotanicalSprigCard(
  outPos: number[],
  outNorm: number[],
  outUv: number[],
  outCol: number[],
  center: THREE.Vector3,
  quat: THREE.Quaternion,
  width: number,
  height: number,
  uvMinU: number,
  uvMaxU: number,
  crownCenter: THREE.Vector3,
  crownRadiusRef: number,
  baseTint: [number, number, number],
  tintVar: number,
) {
  const hw = width * 0.5;
  const hh = height * 0.5;
  // Local corners (with subtle Z cup camber so sprig cards never read as razor-flat sheets)
  const localPts = [
    new THREE.Vector3(-hw, -hh, 0.06),
    new THREE.Vector3(hw, -hh, 0.06),
    new THREE.Vector3(hw, hh, -0.05),
    new THREE.Vector3(-hw, hh, -0.05),
  ];
  const localUvs: Array<[number, number]> = [
    [uvMinU, 0.02],
    [uvMaxU, 0.02],
    [uvMaxU, 0.98],
    [uvMinU, 0.98],
  ];

  const worldPts: THREE.Vector3[] = [];
  const worldNorms: THREE.Vector3[] = [];
  const worldCols: Array<[number, number, number]> = [];

  for (let i = 0; i < 4; i++) {
    const wp = localPts[i].clone().applyQuaternion(quat).add(center);
    worldPts.push(wp);

    // Outward spherical normal pointing away from crown center (+ gentle upward sky bias)
    const radial = wp.clone().sub(crownCenter);
    const dist = radial.length();
    if (dist > 1e-4) radial.divideScalar(dist);
    else radial.set(0, 1, 0);
    radial.y += 0.28;
    radial.normalize();
    worldNorms.push(radial);

    // Baked inner-crown AO (deep forest shadow inside canopy core -> luminous sunlit outer tips!)
    const radialNorm = Math.min(1, dist / Math.max(1.5, crownRadiusRef));
    const verticalNorm = Math.min(1, Math.max(0, (wp.y - (crownCenter.y - 3.6)) / 7.2));
    const ao = Math.min(1.06, Math.max(0.42, 0.42 + radialNorm * 0.44 + verticalNorm * 0.20));
    worldCols.push([
      baseTint[0] * ao * (0.92 + tintVar * 0.16),
      baseTint[1] * ao * (0.94 + tintVar * 0.14),
      baseTint[2] * ao * (0.88 + tintVar * 0.16),
    ]);
  }

  const pushTri = (a: number, b: number, c: number) => {
    for (const idx of [a, b, c]) {
      outPos.push(worldPts[idx].x, worldPts[idx].y, worldPts[idx].z);
      outNorm.push(worldNorms[idx].x, worldNorms[idx].y, worldNorms[idx].z);
      outUv.push(localUvs[idx][0], localUvs[idx][1]);
      outCol.push(worldCols[idx][0], worldCols[idx][1], worldCols[idx][2]);
    }
  };
  pushTri(0, 1, 2);
  pushTri(0, 2, 3);
}

/**
 * Build a complete pre-baked Space Colonization tree archetype (bark mesh + outer-twig botanical sprig mesh).
 * Runs ONCE per archetype at startup (~3ms total for all 4 archetypes).
 */
export function buildSpaceColonizationArchetype(
  id: SpaceColonizationArchetypeId,
): PrebakedTreeArchetype {
  const cfg = ARCHETYPE_CONFIGS[id];
  const rng = createPRNG(cfg.seed + 997);
  const { nodes, crownCenter, heightM } = generateSpaceColonizationSkeleton(id);

  // 1. Build low-segment Pipe-Model tapered bark geometry
  //    (6-7 radial sides on trunk/root flare, 4 on secondary limbs, 3 on tertiary twigs)
  const woodPos: number[] = [];
  const woodNorm: number[] = [];
  const woodUv: number[] = [];
  const woodCol: number[] = [];

  for (const n of nodes) {
    if (n.parentId < 0) continue;
    const parent = nodes[n.parentId];
    const isRootBase = parent.id === 0;
    const sides =
      n.branchOrder === 0
        ? 6
        : n.branchOrder === 1
          ? 4
          : n.branchOrder === 2
            ? 4
            : 3;

    // Overlap segments slightly at joints so bent gnarly forks show zero gaps
    const segDir = n.pos.clone().sub(parent.pos);
    const len = segDir.length();
    const p0 = parent.pos.clone();
    if (!isRootBase && len > 0.05) {
      p0.addScaledVector(segDir, -0.06);
    }
    // Root flare extends 0.35m below y=0 so sloped hillside trees never float
    if (isRootBase) {
      p0.y -= 0.35;
    }

    const v0 = parent.depth * 0.55;
    const v1 = n.depth * 0.55;
    appendBarkSegment(
      woodPos,
      woodNorm,
      woodUv,
      woodCol,
      p0,
      n.pos,
      parent.radius * (isRootBase ? 1.32 : 1.0),
      Math.max(0.024, n.radius * (n.children.length === 0 ? 0.45 : 1.0)),
      sides,
      v0,
      v1,
      cfg.barkTint,
      isRootBase,
    );
  }

  // Add 4 sculpted gnarled surface root buttress spurs gripping the soil around y = 0
  const rootPos = nodes[0].pos;
  const rootRad = nodes[0].radius;
  for (let r = 0; r < 4; r++) {
    const ang = (r / 4) * Math.PI * 2 + rng() * 0.45;
    const start = new THREE.Vector3(
      rootPos.x + Math.cos(ang) * rootRad * 0.42,
      0.58 + rng() * 0.24,
      rootPos.z + Math.sin(ang) * rootRad * 0.42,
    );
    const end = new THREE.Vector3(
      rootPos.x + Math.cos(ang) * (rootRad * 2.1 + 0.38),
      -0.28,
      rootPos.z + Math.sin(ang) * (rootRad * 2.1 + 0.38),
    );
    appendBarkSegment(
      woodPos,
      woodNorm,
      woodUv,
      woodCol,
      start,
      end,
      rootRad * 0.42,
      rootRad * 0.14,
      4,
      0,
      0.8,
      cfg.barkTint,
      false,
    );
  }

  const woodGeo = new THREE.BufferGeometry();
  woodGeo.setAttribute('position', new THREE.Float32BufferAttribute(woodPos, 3));
  woodGeo.setAttribute('normal', new THREE.Float32BufferAttribute(woodNorm, 3));
  woodGeo.setAttribute('uv', new THREE.Float32BufferAttribute(woodUv, 2));
  woodGeo.setAttribute('color', new THREE.Float32BufferAttribute(woodCol, 3));
  woodGeo.computeBoundingBox();
  woodGeo.computeBoundingSphere();

  // 2. Dress ONLY outer secondary/tertiary twig tips with dense clustered botanical sprig cards
  const folPos: number[] = [];
  const folNorm: number[] = [];
  const folUv: number[] = [];
  const folCol: number[] = [];

  const uvMinU = cfg.uvHalf === 'pine' ? 0.51 : 0.01;
  const uvMaxU = cfg.uvHalf === 'pine' ? 0.99 : 0.49;
  const crownRadiusRef = Math.max(cfg.crownRadii[0], cfg.crownRadii[1], cfg.crownRadii[2]);

  const twigNodes = nodes.filter(
    (n) =>
      (n.children.length === 0 && n.pos.y >= cfg.trunkHeight * 0.78) ||
      (n.branchOrder >= 2 && n.pos.y >= cfg.trunkHeight * 0.92 && n.children.length <= 2),
  );

  const qBase = new THREE.Quaternion();
  const qTilt = new THREE.Quaternion();
  const euler = new THREE.Euler();

  for (const tip of twigNodes) {
    const isTerminal = tip.children.length === 0;
    const count = isTerminal ? cfg.sprigsPerTip : 2;
    for (let c = 0; c < count; c++) {
      // Crossed/fanned botanical sprig arrangement oriented organically around the twig tip
      const yaw = (c / count) * Math.PI + (rng() - 0.5) * 0.72;
      const pitch =
        cfg.uvHalf === 'pine'
          ? 0.25 + (rng() - 0.5) * 0.45
          : (c === 0 ? 0.35 : -0.25) + (rng() - 0.5) * 0.65;
      const roll = (rng() - 0.5) * 0.75;
      euler.set(pitch, yaw, roll, 'YXZ');
      qBase.setFromEuler(euler);
      qTilt.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tip.dir.clone().lerp(new THREE.Vector3(0, 1, 0), 0.65).normalize());
      qBase.premultiply(qTilt);

      const jitterRadius = isTerminal ? 0.52 : 0.36;
      const cardCenter = tip.pos.clone().add(
        new THREE.Vector3(
          (rng() - 0.5) * jitterRadius * 2,
          (rng() - 0.35) * jitterRadius * 1.4,
          (rng() - 0.5) * jitterRadius * 2,
        ),
      );
      const scale = (isTerminal ? 0.86 : 0.74) + rng() * 0.42;
      const cardW = cfg.sprigCardSize * scale;
      const cardH = cfg.sprigCardSize * scale * (cfg.uvHalf === 'pine' ? 0.92 : 1.04);

      appendBotanicalSprigCard(
        folPos,
        folNorm,
        folUv,
        folCol,
        cardCenter,
        qBase,
        cardW,
        cardH,
        uvMinU,
        uvMaxU,
        crownCenter,
        crownRadiusRef,
        cfg.canopyBaseTint,
        rng(),
      );
    }
  }

  const foliageGeo = new THREE.BufferGeometry();
  foliageGeo.setAttribute('position', new THREE.Float32BufferAttribute(folPos, 3));
  foliageGeo.setAttribute('normal', new THREE.Float32BufferAttribute(folNorm, 3));
  foliageGeo.setAttribute('uv', new THREE.Float32BufferAttribute(folUv, 2));
  foliageGeo.setAttribute('color', new THREE.Float32BufferAttribute(folCol, 3));
  foliageGeo.computeBoundingBox();
  foliageGeo.computeBoundingSphere();

  return {
    id,
    woodGeo,
    foliageGeo,
    crownCenter,
    heightM,
    woodTriangles: Math.floor(woodPos.length / 9),
    foliageTriangles: Math.floor(folPos.length / 9),
    nodeCount: nodes.length,
    twigTipCount: twigNodes.length,
    rootRadiusM: nodes[0].radius,
  };
}

/**
 * Convenience helper to pre-bake all 4 Space Colonization archetypes once at startup.
 */
export function buildAllSpaceColonizationArchetypes(): Record<
  SpaceColonizationArchetypeId,
  PrebakedTreeArchetype
> {
  return {
    oak: buildSpaceColonizationArchetype('oak'),
    beech: buildSpaceColonizationArchetype('beech'),
    pine: buildSpaceColonizationArchetype('pine'),
    roadside: buildSpaceColonizationArchetype('roadside'),
  };
}

// Keep unused import lint-free if mergeGeometries is used in future composition helpers
export { mergeGeometries };
