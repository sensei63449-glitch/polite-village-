export type RenderMode = 'smooth' | 'ultra';

export type CameraMode = 'fly' | 'walk';

export type TimeOfDayPreset =
  | 'sunset'
  | 'night_1'
  | 'day'
  | 'full_moon'
  | 'red_eye'
  | 'dawn';

export type TeacupRippleMode = 'pulse' | 'normal' | 'stutter' | 'stop';

export type ShutterState = 'open' | 'slammed';

export type PotteryCartState = 'intact' | 'smashed';

export type TextureSourceMode = 'procedural' | 'polyhaven';

export type LocalPbrSlotId =
  | 'cobblestone'
  | 'fortressStone'
  | 'plaster'
  | 'roofTiles'
  | 'wood'
  | 'ground'
  | 'treeBark'
  | 'canyonCliff';

export interface LocalPbrSlotState {
  slotId: LocalPbrSlotId;
  label: string;
  loadedMaps: string[];
  uvRepeat: number;
  normalScale: number;
  hasCustom: boolean;
  polyHavenLoaded: boolean;
  polyHavenAssetLabel: string;
}

export interface PolyHavenAssetRef {
  id: string;
  label: string;
  slotLabel: string;
  url: string;
  kind: 'texture' | 'hdri';
}

export interface PolyHavenPackStatus {
  mode: TextureSourceMode;
  loading: boolean;
  loadedCount: number;
  totalCount: number;
  hdriLoaded: boolean;
  failedSilentCount: number;
}

export const POLY_HAVEN_REALISM_CATALOG: PolyHavenAssetRef[] = [
  {
    id: 'cobblestone_05',
    label: 'Cobblestone 05',
    slotLabel: 'Roads & Market',
    url: 'https://polyhaven.com/a/cobblestone_05',
    kind: 'texture',
  },
  {
    id: 'castle_wall_slates',
    label: 'Castle Wall Slates',
    slotLabel: 'Fortress & Plinths',
    url: 'https://polyhaven.com/a/castle_wall_slates',
    kind: 'texture',
  },
  {
    id: 'damaged_plaster',
    label: 'Damaged Plaster',
    slotLabel: 'House Plaster',
    url: 'https://polyhaven.com/a/damaged_plaster',
    kind: 'texture',
  },
  {
    id: 'clay_roof_tiles',
    label: 'Clay Roof Tiles',
    slotLabel: 'Terracotta Roofs (A)',
    url: 'https://polyhaven.com/a/clay_roof_tiles',
    kind: 'texture',
  },
  {
    id: 'roof_slates_03',
    label: 'Roof Slates 03',
    slotLabel: 'Dark Slate Roofs (B)',
    url: 'https://polyhaven.com/a/roof_slates_03',
    kind: 'texture',
  },
  {
    id: 'pine_bark',
    label: 'Pine Bark',
    slotLabel: 'Tree Bark & Limbs',
    url: 'https://polyhaven.com/a/pine_bark',
    kind: 'texture',
  },
  {
    id: 'wood_planks',
    label: 'Wood Planks',
    slotLabel: 'Beams, Shutters & Inn',
    url: 'https://polyhaven.com/a/wood_planks',
    kind: 'texture',
  },
  {
    id: 'leafy_grass',
    label: 'Leafy Grass',
    slotLabel: 'Outer Meadow Hills',
    url: 'https://polyhaven.com/a/leafy_grass',
    kind: 'texture',
  },
  {
    id: 'brown_mud_leaves_01',
    label: 'Brown Mud Leaves 01',
    slotLabel: 'Dirt Roads & Wheel Ruts',
    url: 'https://polyhaven.com/a/brown_mud_leaves_01',
    kind: 'texture',
  },
  {
    id: 'mossy_rock',
    label: 'Mossy Rock',
    slotLabel: 'Canyon Cliffs & Rocks',
    url: 'https://polyhaven.com/a/mossy_rock',
    kind: 'texture',
  },
  {
    id: 'kloofendal_48d_partly_cloudy_puresky',
    label: 'Kloofendal 48d Puresky',
    slotLabel: '1K Sunlit Highland HDRI',
    url: 'https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky',
    kind: 'hdri',
  },
];

export type ExportZone =
  | 'FULL_WORLD'
  | 'HERO_INN'
  | 'HERO_HORN_RIG'
  | 'OUTER_BIOME'
  | 'STREETS_CLUTTER'
  | 'TOWN_BLOCKS'
  | 'FORTRESS_WALL'
  | 'TERRAIN';

export interface TeleportBookmark {
  id: string;
  label: string;
  description: string;
  position: [number, number, number];
  lookAt: [number, number, number];
  preferredMode?: CameraMode;
}

export interface AuditIssue {
  id: string;
  objectName: string;
  category:
    | 'grounding'
    | 'overlap'
    | 'clearance'
    | 'spike_angle'
    | 'apron'
    | 'skyline'
    | 'inn_pad'
    | 'horn_aim'
    | 'biome'
    | 'draw_calls'
    | 'textures';
  severity: 'error' | 'warning';
  message: string;
  deltaMeters: number;
  position: [number, number, number];
}

export interface AuditBeforeAfterSummary {
  beforeFps: number;
  afterFps: number;
  beforeDrawCalls: string;
  afterDrawCalls: number;
  beforeOuterBiomeTriangles: number;
  afterOuterBiomeTriangles: number;
  afterRenderedTriangles: number;
  meadowGrassTufts: number;
  tallGrassTufts: number;
  wildflowerClusters: number;
  treeCount: number;
  treeDrawCalls: number;
  godRayShafts: number;
  kashfulCount: number;
  kashfulRiversideRatio: number;
  spatialChunkCount: number;
  shadowMapSize: number;
}

export interface AuditReport {
  status: 'idle' | 'running' | 'complete';
  progress: number;
  checkedCount: number;
  issues: AuditIssue[];
  durationMs: number;
  beforeAfter?: AuditBeforeAfterSummary;
}

export interface EngineTelemetry {
  x: number;
  y: number;
  z: number;
  yawDeg: number;
  drawCalls: number;
  triangles: number;
  fps: number;
  isSoftwareGl: boolean;
  ghostsVisible: boolean;
  pointerLocked: boolean;
}

export interface WorldSettings {
  renderMode: RenderMode;
  cameraMode: CameraMode;
  timeOfDay: TimeOfDayPreset;
  shutterState: ShutterState;
  potteryCartState: PotteryCartState;
  innCutaway: boolean;
  room101DoorOpen: boolean;
  textureSourceMode: TextureSourceMode;
  wetness: number;
  windStrength: number;
  riverFlowSpeed: number;
  godRaysEnabled: boolean;
  blossomDensity: number;
  flySpeed: number;
  showDebugBounds: boolean;
  showGhosts: boolean;
}

export const TELEPORT_BOOKMARKS: TeleportBookmark[] = [
  {
    id: 'main_ave_archway',
    label: 'Main Ave Archway',
    description: 'Eye-level street view down wet Main Avenue under stone archway bridge toward Market Square',
    position: [-96, 2.2, 1.4],
    lookAt: [0, 7.5, 0],
    preferredMode: 'walk',
  },
  {
    id: 'south_horn_rig',
    label: 'South Horn Rig',
    description: '16m oak waterwheel plunging into y=-30m glacial rapids, boulder wakes, stepped cliffs & 15m horn',
    position: [-58, 5, 250],
    lookAt: [16, -16, 194],
    preferredMode: 'fly',
  },
  {
    id: 'hero_inn_lobby',
    label: 'Hero Inn Lobby',
    description: 'Timber porch, wrought-iron signboard, glowing stove hearth, brass key rack & check-in desk at (-68, +44)',
    position: [-68.4, 2.1, 54.4],
    lookAt: [-68.2, 2.15, 43.2],
    preferredMode: 'walk',
  },
  {
    id: 'hero_inn_room101',
    label: 'Hero Inn — Room 101',
    description: "Pino's ground-floor Room 101 with wide 1.35m flat-threshold doorway (zero steps for Kaze), bed, glowing oil lamp & travel desk",
    position: [-67.35, 2.05, 46.85],
    lookAt: [-64.8, 1.35, 41.3],
    preferredMode: 'walk',
  },
  {
    id: 'rampart_climb',
    label: 'Rampart Climb',
    description: 'Inner West Wall stone rampart staircases, locked iron gates & 36m watchtower climbers',
    position: [-124, 14.5, -24],
    lookAt: [-151, 18.5, -52],
    preferredMode: 'fly',
  },
  {
    id: 'west_ridge',
    label: 'West Approach',
    description: '400m highland forest corridor, ultra-dense waving roadside grass & muddy approach road to 30m wall',
    position: [-265, 5.4, -4.5],
    lookAt: [-160, 12, 0],
    preferredMode: 'fly',
  },
  {
    id: 'west_gate',
    label: 'West Gatehouse',
    description: 'Bolted 11m×7.5m iron portcullis and carved 1.6m×2.6m arched wooden side-door',
    position: [-184, 2.2, 4.5],
    lookAt: [-158, 3.8, 7.5],
    preferredMode: 'walk',
  },
  {
    id: 'market_well',
    label: 'Market Origin',
    description: 'Origin (0,0,0) Central Pottery Square Well ringed by weathered 2F/3F facades & stalls',
    position: [-24, 5.5, 16],
    lookAt: [0, 4.5, 0],
    preferredMode: 'fly',
  },
  {
    id: 'wall_spikes',
    label: 'Inward Wall Spikes',
    description: '30m inner parapet overhang brackets (#1A1D21) with 45° inward, -15° downward prison-hook spikes & West Gate climb-scrapes',
    position: [-144, 29.2, -16],
    lookAt: [-152, 29.8, 0],
    preferredMode: 'fly',
  },
  {
    id: 'east_bending_spike',
    label: 'East Bending Spike',
    description: 'Close-up of PROP_HERO_BENDING_SPIKE on the inner East 30m wall lip that bends smoothly outward over 1.0s',
    position: [147.8, 29.8, 13.5],
    lookAt: [152.0, 30.1, 18.0],
    preferredMode: 'fly',
  },
  {
    id: 'market_supply_stall',
    label: "Friendly Man's Stall",
    description: 'Market Square timber supply stall stocked with bread & water jugs (ANCHOR_MAN_STALL / ANCHOR_PINO_STALL)',
    position: [-15.2, 2.4, 12.6],
    lookAt: [-8.8, 1.4, 7.6],
    preferredMode: 'walk',
  },
  {
    id: 'room101_window_mob',
    label: 'Room 101 Window & Mob',
    description: 'South-East slatted shutter, PROP_SHUTTER_LATCH, claw scrapes, bedside PROP_TEACUP & 20-anchor mob square',
    position: [-60.5, 2.6, 57.5],
    lookAt: [-63.8, 1.9, 48.9],
    preferredMode: 'walk',
  },
  {
    id: 'boulder_bike_gap',
    label: 'South Boulder Bike Gap',
    description: 'Landslide blockade on South wagon road with the single ~1.8m cliffside bike gap (ANCHOR_BOULDER_GAP) onto the South Cliff ledge',
    position: [-10.2, 3.8, 158.0],
    lookAt: [-12.5, 0.8, 174.0],
    preferredMode: 'fly',
  },
  {
    id: 'east_gate_counterweight',
    label: 'East Gate Counterweight',
    description: 'Half-open EAST_GATE_PORTCULLIS (~2.1m Kaze slide clearance) suspended by PROP_EAST_GATE_CHAIN before counterweight slam',
    position: [142.0, 2.8, 3.8],
    lookAt: [159.0, 3.6, 0.0],
    preferredMode: 'walk',
  },
  {
    id: 'east_escape_vista',
    label: 'East Escape Vista',
    description: 'Cinema-grade view through the half-open East Gatehouse down the sweeping highway toward foothills & 8° golden East dawn sunrise',
    position: [146.5, 3.6, 0.5],
    lookAt: [440, 15.5, 1.5],
    preferredMode: 'fly',
  },
  {
    id: 'east_exit',
    label: 'East Exit Road',
    description: 'Sweeping East Escape highway with golden wheat edge accents & foothills looking back toward the matching East Gatehouse',
    position: [315, 6.2, 10],
    lookAt: [140, 12, 0],
    preferredMode: 'fly',
  },
  {
    id: 'aerial_overview',
    label: 'Aerial Macro',
    description: 'High bird-eye overview of dense West forest, walled town, South canyon & open East valley',
    position: [-235, 185, 225],
    lookAt: [0, 8, 8],
    preferredMode: 'fly',
  },
];
