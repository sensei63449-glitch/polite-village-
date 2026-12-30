/**
 * Pure deterministic road-variation, chaotic churned-mud topography, and
 * non-rhythmic rainwater puddle math for A Very Polite City.
 *
 * Outside-town roads are modeled after real rural muddy tracks:
 * - Zero rhythmic or symmetric twin stripes: overlapping wheel tracks weave,
 *   fade out, split, and cross irregularly along the road.
 * - Real 3D up-and-down soil relief (pushed-up churned mud berms & clod mounds
 *   beside sunken uneven hollows).
 * - Sparse macro water-table zones: long stretches stay rough dry/damp mud with
 *   zero water, while low pockets collect sprawling irregular pools & broken wet ruts.
 */

import { fbm2D } from '../engine/prng';

export type OuterRoadKind = 'west_forest' | 'east_causeway' | 'south_trail';
export type CityStreetKind = 'main_ave' | 'ns_lane' | 'diagonal_alley' | 'gate_plaza';

export interface OuterRoadStyle {
  kind: OuterRoadKind;
  archetypeId: number; // 0 = west forest churned mud, 1 = east open-field muddy track, 2 = south rocky mud trail
  widthJitterAmp: number;
  rutDepth: number;
  clodReliefAmp: number;
  waterFrequency: number; // controls how much of the road length has standing water pockets
}

export const OUTER_ROAD_STYLES: Record<OuterRoadKind, OuterRoadStyle> = {
  west_forest: {
    kind: 'west_forest',
    archetypeId: 0.0,
    widthJitterAmp: 0.30,
    rutDepth: 0.145,
    clodReliefAmp: 0.115,
    waterFrequency: 0.58,
  },
  east_causeway: {
    kind: 'east_causeway',
    archetypeId: 1.0,
    widthJitterAmp: 0.28,
    rutDepth: 0.135,
    clodReliefAmp: 0.105,
    waterFrequency: 0.54,
  },
  south_trail: {
    kind: 'south_trail',
    archetypeId: 2.0,
    widthJitterAmp: 0.30,
    rutDepth: 0.085,
    clodReliefAmp: 0.075,
    waterFrequency: 0.40,
  },
};

export interface CityStreetStyle {
  kind: CityStreetKind;
  archetypeId: number; // 0 = main ave, 1 = N/S mossy lane, 2 = diagonal muddy alley, 3 = gate plaza
  mudBias: number;
  puddleBias: number;
  rutStrength: number;
  subsidenceAmp: number;
}

export const CITY_STREET_STYLES: Record<CityStreetKind, CityStreetStyle> = {
  main_ave: {
    kind: 'main_ave',
    archetypeId: 0.0,
    mudBias: 0.55,
    puddleBias: 0.62,
    rutStrength: 0.72,
    subsidenceAmp: 0.016,
  },
  ns_lane: {
    kind: 'ns_lane',
    archetypeId: 1.0,
    mudBias: 0.52,
    puddleBias: 0.58,
    rutStrength: 0.48,
    subsidenceAmp: 0.015,
  },
  diagonal_alley: {
    kind: 'diagonal_alley',
    archetypeId: 2.0,
    mudBias: 0.82,
    puddleBias: 0.74,
    rutStrength: 0.62,
    subsidenceAmp: 0.018,
  },
  gate_plaza: {
    kind: 'gate_plaza',
    archetypeId: 3.0,
    mudBias: 0.78,
    puddleBias: 0.76,
    rutStrength: 0.44,
    subsidenceAmp: 0.014,
  },
};

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Gentle organic meander for the East Exit Road (x >= 154m):
 * Locks strictly to z = 0 at the East Gatehouse (x <= 166m) so it aligns flush
 * with the gate threshold, then drifts organically within ±1.28m so the road
 * breaks its ruler-straight look while staying clear of roadside grass verges.
 */
export function getEastRoadZ(x: number): number {
  if (x <= 166) return 0;
  const env = smoothstep(166, 224, x);
  const curve =
    0.82 * Math.sin((x - 166) * 0.017) +
    0.42 * Math.sin((x - 166) * 0.043 + 1.35);
  return curve * env;
}

export function getEastRoadSlope(x: number): number {
  const eps = 0.5;
  return (getEastRoadZ(x + eps) - getEastRoadZ(x - eps)) / (2 * eps);
}

/**
 * Computes organic uneven left/right width multipliers along outer roads so
 * edges widen raggedly around mud bog bypasses and pinch naturally elsewhere.
 */
export function sampleOuterRoadWidthScale(
  wx: number,
  wz: number,
  style: OuterRoadStyle,
): { leftScale: number; rightScale: number } {
  const nLeft = fbm2D(wx * 0.026 + 4.1, wz * 0.026 - 2.7, 3, 4129) - 0.5;
  const nRight = fbm2D(wx * 0.029 - 8.4, wz * 0.029 + 6.3, 3, 7907) - 0.5;
  const microL = fbm2D(wx * 0.095 + 1.7, wz * 0.095, 2, 1871) - 0.5;
  const microR = fbm2D(wx * 0.105 - 5.2, wz * 0.105, 2, 6133) - 0.5;
  const leftScale = 1.0 + (nLeft * 1.45 + microL * 0.75) * style.widthJitterAmp;
  const rightScale = 1.0 + (nRight * 1.45 + microR * 0.75) * style.widthJitterAmp;
  return {
    leftScale: Math.max(0.72, Math.min(1.36, leftScale)),
    rightScale: Math.max(0.72, Math.min(1.36, rightScale)),
  };
}

/**
 * Computes NON-RHYTHMIC, chaotic real-life rural muddy road height & sparse puddle table!
 *
 * Returns:
 * - deltaY: actual 3D vertex height offset in meters (soil genuinely goes up on pushed-up mud
 *   berms/mounds and sinks down in messy overlapping wheel grooves & muddy wallows!).
 * - mudHeightNorm: normalized local soil elevation [0..1] passed in aRoadProfile.y so the
 *   fragment shader can add crisp micro-clods and flood ONLY where mudHeight < waterTable.
 * - waterTable: sparse irregular puddle water-table level [0..1] passed in aRoadProfile.z
 *   (0.0 on dry mud stretches -> zero water; 0.38..0.78 in random boggy pockets -> sprawling
 *   irregular pools and broken wet grooves!).
 */
export function sampleOuterRoadProfile(
  wx: number,
  wz: number,
  uAcross: number,
  camberHeight: number,
  style: OuterRoadStyle,
): { deltaY: number; mudHeightNorm: number; waterTable: number } {
  const edgeU = Math.abs(uAcross - 0.5) * 2.0; // 0 center .. 1 edge
  const interiorMask = 1.0 - smoothstep(0.72, 1.0, edgeU);

  // Domain-warped world coordinates so NOTHING repeats in rhythm!
  const warpX = (fbm2D(wx * 0.023 + 7.3, wz * 0.023 - 4.8, 3, 2111) - 0.5) * 22.0;
  const warpZ = (fbm2D(wx * 0.025 - 11.4, wz * 0.025 + 9.2, 3, 5843) - 0.5) * 22.0;
  const px = wx + warpX;
  const pz = wz + warpZ;

  // 1. THREE INDEPENDENT, NON-RHYTHMIC, INTERMITTENT OVERLAPPING WHEEL TRACKS
  // Each track wanders asynchronously and fades completely in/out so NO twin railway stripes ever appear!
  const centerA =
    0.28 + (fbm2D(px * 0.035 + 1.4, pz * 0.035 - 6.2, 3, 3019) - 0.5) * 0.30;
  const presenceA = smoothstep(
    0.32,
    0.66,
    fbm2D(px * 0.033 - 5.1, pz * 0.033 + 2.3, 3, 4421),
  );
  const widthA = 0.068 + fbm2D(px * 0.075, pz * 0.075, 2, 1181) * 0.058;
  const dA = (uAcross - centerA) / widthA;
  const grooveA = Math.exp(-dA * dA) * presenceA;
  // Displaced mud berm pushed UP along the flanks of the sunken groove!
  const bermA =
    Math.exp(-Math.pow((Math.abs(uAcross - centerA) - widthA * 1.42) / (widthA * 0.84), 2)) *
    presenceA *
    0.68;

  const centerB =
    0.69 + (fbm2D(px * 0.039 - 9.7, pz * 0.039 + 5.4, 3, 7309) - 0.5) * 0.32;
  const presenceB = smoothstep(
    0.36,
    0.70,
    fbm2D(px * 0.030 + 13.8, pz * 0.030 - 8.1, 3, 6277),
  );
  const widthB = 0.062 + fbm2D(px * 0.07 + 4.0, pz * 0.07, 2, 8537) * 0.062;
  const dB = (uAcross - centerB) / widthB;
  const grooveB = Math.exp(-dB * dB) * presenceB;
  const bermB =
    Math.exp(-Math.pow((Math.abs(uAcross - centerB) - widthB * 1.42) / (widthB * 0.84), 2)) *
    presenceB *
    0.64;

  // Third erratic diagonal swerve/bypass rut cutting irregularly across the center/side
  const centerC =
    0.50 + (fbm2D(px * 0.033 + 19.2, pz * 0.033 + 11.7, 3, 9413) - 0.5) * 0.54;
  const presenceC = smoothstep(
    0.44,
    0.76,
    fbm2D(px * 0.038 - 3.3, pz * 0.038 - 14.2, 3, 5179),
  );
  const widthC = 0.074 + fbm2D(px * 0.085 - 2.1, pz * 0.085, 2, 2903) * 0.058;
  const dC = (uAcross - centerC) / widthC;
  const grooveC = Math.exp(-dC * dC) * presenceC;
  const bermC =
    Math.exp(-Math.pow((Math.abs(uAcross - centerC) - widthC * 1.38) / (widthC * 0.84), 2)) *
    presenceC *
    0.56;

  const combinedGroove = clamp01(
    Math.max(grooveA, grooveB * 0.96, grooveC * 0.92) + grooveA * grooveC * 0.28,
  );
  const combinedBerm = clamp01((bermA + bermB + bermC) * (1.0 - combinedGroove * 0.82));

  // 2. ORGANIC UP-AND-DOWN LUMPY SOIL TOPOGRAPHY (chunky mud humps + sunken irregular bog bowls)
  const macroDip = fbm2D(px * 0.038 + 2.8, pz * 0.038 - 7.1, 3, 6653); // broad road undulations
  const mediumClods = fbm2D(wx * 0.15 + 5.1, wz * 0.15 - 3.6, 3, 8117); // 2.5m-6m uneven mounds & hollows
  const fineLumps = fbm2D(wx * 0.38 - 8.2, wz * 0.38 + 6.4, 2, 3541); // ~1.2m churned mud mounds
  const soilUndulation = (macroDip - 0.5) * 0.65 + (mediumClods - 0.5) * 0.85 + (fineLumps - 0.5) * 0.50;

  // Base uneven camber (slightly asymmetrical so left/right road shoulders don't mirror)
  const asymCrown = camberHeight * (1.0 - edgeU * edgeU) * (0.70 + macroDip * 0.58);
  // Sink outer road shoulders naturally below the meadow turf so edges look ragged and wild
  const edgeFeather = smoothstep(0.66, 1.0, edgeU) * 0.135;

  // Actual 3D vertical displacement in meters: visibly UP on pushed-up mud berms/mounds, DOWN in ruts/wallows!
  const deltaY =
    asymCrown +
    (combinedBerm * 0.095 + soilUndulation * style.clodReliefAmp - combinedGroove * style.rutDepth) *
      interiorMask -
    edgeFeather;

  // Normalized local mud height [0..1] for fragment water-level intersection:
  // Low (~0.08..0.34) inside deep ruts & sunken mud bowls; High (~0.56..0.94) on pushed-up berms & clod mounds!
  const mudHeightNorm = clamp01(
    0.54 +
      combinedBerm * 0.28 +
      soilUndulation * 0.38 -
      combinedGroove * 0.48 +
      smoothstep(0.68, 0.98, edgeU) * 0.24,
  );

  // 3. SPARSE, RANDOM MACRO + MEDIUM PUDDLE ZONES ("somewhere is a bit water, somewhere is no water")
  // Irregular 10m-28m dry/wet variation + occasional wide cross-road bog pools; dry rough mud stays dominant!
  const dryWetZone = fbm2D(px * 0.034 - 14.3, pz * 0.034 + 8.7, 3, 9857);
  const poolCluster = fbm2D(px * 0.072 + 6.4, pz * 0.072 - 11.2, 3, 3911);
  // Wide sprawling cross-road puddle pockets (like the big puddle in the background of a muddy country track)
  const widePool = smoothstep(0.59, 0.82, fbm2D(px * 0.048 - 3.7, pz * 0.048 + 15.1, 3, 7451));

  // Threshold shifts cleanly with style.waterFrequency so dry stretches drop strictly to 0.0!
  const wetCutoff = 0.58 - style.waterFrequency * 0.29; // ~0.41..0.46
  const wetZoneActive = smoothstep(wetCutoff, wetCutoff + 0.21, dryWetZone * 0.58 + poolCluster * 0.42);

  // Local water table height [0..1]: 0.0 on dry stretches (ZERO water!), 0.44..0.80 in random wet pockets!
  const rawWaterTable =
    wetZoneActive * (0.44 + poolCluster * 0.25 + widePool * 0.19) * interiorMask;
  const waterTable = clamp01(rawWaterTable);

  return { deltaY, mudHeightNorm, waterTable };
}

/**
 * Computes non-uniform inner-city cobblestone subsidence + mud/rut weights while strictly
 * enforcing minY >= 0.022m above the base courtyard dish (Rule #20 zero Z-fighting lock).
 */
export function sampleCityStreetProfile(
  wx: number,
  wz: number,
  uAcross: number,
  roadEdgeY: number,
  crownDelta: number,
  style: CityStreetStyle,
): { wy: number; rutWeight: number; mudPocket: number } {
  const edgeNorm = (uAcross - 0.5) * 2.0; // -1..+1
  const absEdge = Math.abs(edgeNorm);
  const crown = crownDelta * (1.0 - edgeNorm * edgeNorm);

  // Heavy mud tracked inward from West (-150, 0) & East (+150, 0) gates onto town cobbles
  const distWestGate = Math.hypot(wx + 148, wz);
  const distEastGate = Math.hypot(wx - 148, wz);
  const gateMudTrack = Math.max(
    1.0 - smoothstep(8.0, 62.0, distWestGate),
    1.0 - smoothstep(8.0, 58.0, distEastGate),
  );

  // Intermittent cart tracks & gutter pools (non-rhythmic)
  const rutDrift = (fbm2D(wx * 0.045 - 2.3, wz * 0.045 + 6.8, 2, 2713) - 0.5) * 0.09;
  const trackMod = smoothstep(0.32, 0.72, fbm2D(wx * 0.055 + 4.1, wz * 0.055 - 8.2, 2, 5309));
  const rutL = Math.exp(-Math.pow((uAcross - (0.31 + rutDrift)) / 0.09, 2)) * trackMod;
  const rutR = Math.exp(-Math.pow((uAcross - (0.69 - rutDrift * 0.7)) / 0.09, 2)) * (1.0 - trackMod * 0.35);
  const gutterPool = smoothstep(0.58, 0.94, absEdge);
  const rutWeight = clamp01(
    Math.max(rutL, rutR) * style.rutStrength + gutterPool * 0.52,
  );

  // World-space organic sunken cobble depressions & mud puddles (never repeating)
  const macroBasin = fbm2D(wx * 0.055 + 7.1, wz * 0.055 - 4.4, 3, 6823);
  const midBasin = fbm2D(wx * 0.16 - 5.2, wz * 0.16 + 9.1, 2, 4391);
  const puddleBasin = clamp01((macroBasin * 0.68 + midBasin * 0.32 - 0.38) * 2.2);

  // Slight uneven cobble settling so streets aren't geometrically sterile
  const subsidence =
    ((macroBasin - 0.5) * 1.4 - rutWeight * 0.42 - puddleBasin * 0.35) *
    style.subsidenceAmp;

  // Rule #20 LOCK: never drop below +0.022m above base courtyard dish (y = +0.004m)
  const wy = Math.max(0.022, roadEdgeY + crown + subsidence);

  const mudPocket = clamp01(
    style.mudBias * (0.42 * rutWeight + 0.46 * puddleBasin + 0.18 * gutterPool) +
      gateMudTrack * 0.38,
  );

  return { wy, rutWeight, mudPocket };
}
