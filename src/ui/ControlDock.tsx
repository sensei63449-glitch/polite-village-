import { useRef, useState, type DragEvent } from 'react';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  DoorOpen,
  Download,
  ExternalLink,
  Eye,
  FileJson,
  Flower2,
  Footprints,
  FolderUp,
  Home,
  Image as ImageIcon,
  Layers,
  MapPin,
  RotateCcw,
  ScanSearch,
  Sparkles,
  Sun,
  SunMedium,
  UserCheck,
  Volume2,
  Waves,
  Wind,
} from 'lucide-react';
import {
  POLY_HAVEN_REALISM_CATALOG,
  TELEPORT_BOOKMARKS,
  type AuditReport,
  type CameraMode,
  type ExportZone,
  type LocalPbrSlotId,
  type LocalPbrSlotState,
  type PolyHavenPackStatus,
  type PotteryCartState,
  type RenderMode,
  type ShutterState,
  type TeacupRippleMode,
  type TeleportBookmark,
  type TextureSourceMode,
  type TimeOfDayPreset,
} from '../types/world';
import type { MergeDummyAuditReport } from '../engine/mergeDummyAudit';

type DockTab = 'navigate' | 'lookdev' | 'inspect';

interface ControlDockProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  renderMode: RenderMode;
  onRenderModeChange: (mode: RenderMode) => void;
  cameraMode: CameraMode;
  onCameraModeChange: (mode: CameraMode) => void;
  timeOfDay: TimeOfDayPreset;
  onTimeOfDayChange: (preset: TimeOfDayPreset) => void;
  shutterState: ShutterState;
  onShutterStateChange: (state: ShutterState) => void;
  potteryCartState: PotteryCartState;
  onPotteryCartStateChange: (state: PotteryCartState) => void;
  innCutaway: boolean;
  onInnCutawayChange: (cutaway: boolean) => void;
  room101DoorOpen: boolean;
  onRoom101DoorChange: (open: boolean) => void;
  onBlastHorn: () => void;
  wetness: number;
  onWetnessChange: (val: number) => void;
  windStrength: number;
  onWindStrengthChange: (val: number) => void;
  riverFlowSpeed: number;
  onRiverFlowSpeedChange: (val: number) => void;
  godRaysEnabled: boolean;
  onGodRaysChange: (enabled: boolean) => void;
  blossomDensity: number;
  onBlossomDensityChange: (val: number) => void;
  flySpeed: number;
  onFlySpeedChange: (val: number) => void;
  ghostsVisible: boolean;
  onToggleGhosts: () => void;
  onDropGhostsHere: () => void;
  showDebugBounds: boolean;
  onToggleDebugBounds: () => void;
  activeBookmarkId: string;
  onSelectBookmark: (bm: TeleportBookmark) => void;
  auditReport: AuditReport;
  onRunAudit: () => void;
  onJumpToPosition: (pos: [number, number, number]) => void;
  exportZone: ExportZone;
  onExportZoneChange: (z: ExportZone) => void;
  exporting: boolean;
  exportMessage: string | null;
  onExportGlb: () => void;
  onExportAnchorsJson: () => void;
  isSoftwareGl: boolean;
  // Poly Haven 1K Realism Pack + Local PBR & HDRI Loader
  textureSourceMode: TextureSourceMode;
  onTextureSourceModeChange: (mode: TextureSourceMode) => void;
  polyHavenStatus: PolyHavenPackStatus;
  pbrSlots: LocalPbrSlotState[];
  activeHdriName: string | null;
  pbrStatusMsg: string | null;
  onApplyLocalPbrFiles: (slotId: LocalPbrSlotId, files: File[]) => void;
  onLoadLocalHdri: (file: File) => void;
  onUpdateLocalPbrParams: (
    slotId: LocalPbrSlotId,
    uvRepeat: number,
    normalScale: number,
  ) => void;
  onResetLocalPbrSlot: (slotId: LocalPbrSlotId) => void;
  onResetLocalHdri: () => void;
  // Loop-20 Horror Trigger Preview Controls
  heroSpikeBent: boolean;
  onTriggerHeroSpikeBend: () => void;
  onResetHeroSpikeBend: () => void;
  room101LatchCracked: boolean;
  onCrackRoom101Latch: () => void;
  onResetRoom101Latch: () => void;
  teacupRippleMode: TeacupRippleMode;
  onTeacupRippleModeChange: (mode: TeacupRippleMode) => void;
  gearPinShattered: boolean;
  onShatterGearPin: () => void;
  onResetGearPin: () => void;
  eastGateSlammed: boolean;
  onTriggerEastGateSlam: () => void;
  onResetEastGate: () => void;
  redEyeMix: number;
  onRedEyeMixChange: (mix01: number) => void;
  // v3 Pre-Merge 8-Scenario Merge Dummy Audit & Visual Preview
  mergeDummyPreview: boolean;
  onToggleMergeDummyPreview: () => void;
  mergeDummyReport: MergeDummyAuditReport | null;
  onRunMergeDummyAudit: () => void;
}

const TIME_PRESETS: Array<{ id: TimeOfDayPreset; label: string }> = [
  { id: 'sunset', label: 'Sunset' },
  { id: 'night_1', label: 'Night 1' },
  { id: 'day', label: 'Day' },
  { id: 'full_moon', label: 'Full Moon' },
  { id: 'red_eye', label: 'Red Eye' },
  { id: 'dawn', label: 'Dawn' },
];

const EXPORT_ZONES: Array<{ id: ExportZone; label: string }> = [
  { id: 'FULL_WORLD', label: 'Full World (Realism Pack)' },
  { id: 'HERO_INN', label: 'Hero Inn (2F + Closed Roof)' },
  { id: 'HERO_HORN_RIG', label: 'Hero 16m Wheel & Horn' },
  { id: 'OUTER_BIOME', label: 'Outer Biome (Foliage)' },
  { id: 'STREETS_CLUTTER', label: 'Streets & Market' },
  { id: 'TOWN_BLOCKS', label: 'Town Blocks' },
  { id: 'FORTRESS_WALL', label: 'Fortress & Ramparts' },
  { id: 'TERRAIN', label: 'Terrain & Roads' },
];

export function ControlDock({
  collapsed,
  onToggleCollapse,
  renderMode,
  onRenderModeChange,
  cameraMode,
  onCameraModeChange,
  timeOfDay,
  onTimeOfDayChange,
  shutterState,
  onShutterStateChange,
  potteryCartState,
  onPotteryCartStateChange,
  innCutaway,
  onInnCutawayChange,
  room101DoorOpen,
  onRoom101DoorChange,
  onBlastHorn,
  wetness,
  onWetnessChange,
  windStrength,
  onWindStrengthChange,
  riverFlowSpeed,
  onRiverFlowSpeedChange,
  godRaysEnabled,
  onGodRaysChange,
  blossomDensity,
  onBlossomDensityChange,
  flySpeed,
  onFlySpeedChange,
  ghostsVisible,
  onToggleGhosts,
  onDropGhostsHere,
  showDebugBounds,
  onToggleDebugBounds,
  activeBookmarkId,
  onSelectBookmark,
  auditReport,
  onRunAudit,
  onJumpToPosition,
  exportZone,
  onExportZoneChange,
  exporting,
  exportMessage,
  onExportGlb,
  onExportAnchorsJson,
  isSoftwareGl,
  textureSourceMode,
  onTextureSourceModeChange,
  polyHavenStatus,
  pbrSlots,
  activeHdriName,
  pbrStatusMsg,
  onApplyLocalPbrFiles,
  onLoadLocalHdri,
  onUpdateLocalPbrParams,
  onResetLocalPbrSlot,
  onResetLocalHdri,
  heroSpikeBent,
  onTriggerHeroSpikeBend,
  onResetHeroSpikeBend,
  room101LatchCracked,
  onCrackRoom101Latch,
  onResetRoom101Latch,
  teacupRippleMode,
  onTeacupRippleModeChange,
  gearPinShattered,
  onShatterGearPin,
  onResetGearPin,
  eastGateSlammed,
  onTriggerEastGateSlam,
  onResetEastGate,
  redEyeMix,
  onRedEyeMixChange,
  mergeDummyPreview,
  onToggleMergeDummyPreview,
  mergeDummyReport,
  onRunMergeDummyAudit,
}: ControlDockProps) {
  const [activeTab, setActiveTab] = useState<DockTab>('navigate');
  const [pbrDrawerOpen, setPbrDrawerOpen] = useState(false);
  const [showCatalogLinks, setShowCatalogLinks] = useState(false);
  const [selectedSlotId, setSelectedSlotId] =
    useState<LocalPbrSlotId>('cobblestone');
  const [dragOver, setDragOver] = useState(false);

  const pbrFileInputRef = useRef<HTMLInputElement | null>(null);
  const hdriFileInputRef = useRef<HTMLInputElement | null>(null);

  const selectedSlot =
    pbrSlots.find((s) => s.slotId === selectedSlotId) ?? pbrSlots[0];

  const handleDropFiles = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length === 0) return;

    const hdrFile = files.find((f) => /\.hdr$/i.test(f.name));
    if (hdrFile) {
      onLoadLocalHdri(hdrFile);
    }
    const imageFiles = files.filter((f) => /\.(png|jpe?g|webp)$/i.test(f.name));
    if (imageFiles.length > 0) {
      onApplyLocalPbrFiles(selectedSlotId, imageFiles);
    }
  };

  return (
    <div
      className={`fixed bottom-4 left-1/2 z-20 w-[min(940px,95vw)] -translate-x-1/2 transition-transform duration-200 ease-out ${
        collapsed ? 'translate-y-[calc(100%-26px)]' : 'translate-y-0'
      }`}
    >
      {/* Top-edge collapse handle */}
      <div className="flex justify-center">
        <button
          type="button"
          onClick={onToggleCollapse}
          className="inline-flex items-center gap-1.5 rounded-t-lg border border-b-0 border-white/12 bg-[#0e1116]/95 px-3.5 py-1 text-xs font-medium text-slate-300 transition-colors hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
          aria-expanded={!collapsed}
        >
          {collapsed ? (
            <>
              <ChevronUp className="h-3.5 w-3.5 text-[#e5a042]" />
              <span>Show Controls</span>
              <span className="font-mono text-[11px] text-slate-500">H</span>
            </>
          ) : (
            <>
              <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
              <span>Hide Controls</span>
              <span className="font-mono text-[11px] text-slate-500">H</span>
            </>
          )}
        </button>
      </div>

      {/* Main Dock Surface — solid dark obsidian (no backdrop-filter over WebGL) */}
      <div className="rounded-xl border border-white/12 bg-[#0e1116]/94 shadow-[0_18px_50px_rgba(0,0,0,0.65)]">
        {/* Header Row: 3 Tabs + Quick Mode Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/8 px-4 py-2.5">
          <div className="flex items-center gap-1 rounded-lg bg-[#161b22] p-1">
            <button
              type="button"
              onClick={() => setActiveTab('navigate')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'navigate'
                  ? 'bg-[#252c37] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Compass className="h-3.5 w-3.5" />
              <span>Navigate</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('lookdev')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'lookdev'
                  ? 'bg-[#252c37] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Sun className="h-3.5 w-3.5" />
              <span>Look-Dev</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('inspect')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'inspect'
                  ? 'bg-[#252c37] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <ScanSearch className="h-3.5 w-3.5" />
              <span>Audit &amp; Export</span>
            </button>
          </div>

          {/* Always-reachable Render Mode Toggle: [Smooth Fly | Ultra Look-Dev] */}
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg bg-[#161b22] p-1">
              <button
                type="button"
                onClick={() => onRenderModeChange('smooth')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  renderMode === 'smooth'
                    ? 'bg-[#e5a042] text-[#0e1116]'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <span>Smooth Fly</span>
              </button>
              <button
                type="button"
                onClick={() => onRenderModeChange('ultra')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  renderMode === 'ultra'
                    ? 'bg-[#e5a042] text-[#0e1116]'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
                title="GTAO + Selective Bloom + OutputPass"
              >
                <Sparkles className="h-3 w-3" />
                <span>Ultra Look-Dev</span>
              </button>
            </div>
          </div>
        </div>

        {/* Tab Body */}
        <div className="px-4 py-3">
          {activeTab === 'navigate' && (
            <div className="space-y-3">
              {/* Row 1: Camera Mode, Speed, Scale Ghosts */}
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-1 rounded-lg bg-[#161b22] p-1">
                    <button
                      type="button"
                      onClick={() => onCameraModeChange('fly')}
                      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        cameraMode === 'fly'
                          ? 'bg-[#252c37] text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>Free-Fly</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onCameraModeChange('walk')}
                      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        cameraMode === 'walk'
                          ? 'bg-[#252c37] text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Footprints className="h-3.5 w-3.5" />
                      <span>Eye-Level Walk (1.65m)</span>
                    </button>
                  </div>

                  {cameraMode === 'fly' && (
                    <label className="flex items-center gap-2 text-xs text-slate-400">
                      <span className="whitespace-nowrap">Speed</span>
                      <input
                        type="range"
                        min={6}
                        max={96}
                        step={2}
                        value={flySpeed}
                        onChange={(e) => onFlySpeedChange(Number(e.target.value))}
                        className="studio-slider w-24"
                      />
                      <span className="font-mono tabular-nums text-[11px] text-slate-300 w-10">
                        {flySpeed}m/s
                      </span>
                    </label>
                  )}
                </div>

                {/* Scale Ghosts [G] */}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onToggleGhosts}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      ghostsVisible
                        ? 'border-[#e5a042]/60 bg-[#e5a042]/15 text-[#f6c477]'
                        : 'border-white/10 bg-[#161b22] text-slate-300 hover:text-white'
                    }`}
                  >
                    <UserCheck className="h-3.5 w-3.5" />
                    <span>Scale Ghosts</span>
                    <span className="font-mono text-[11px] opacity-70">G</span>
                  </button>
                  {ghostsVisible && (
                    <button
                      type="button"
                      onClick={onDropGhostsHere}
                      className="rounded-lg border border-white/10 bg-[#161b22] px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Drop Ahead
                    </button>
                  )}
                </div>
              </div>

              {/* Row 2: Teleport Bookmarks */}
              <div className="flex flex-wrap items-center gap-1.5">
                {TELEPORT_BOOKMARKS.map((bm) => {
                  const isActive = activeBookmarkId === bm.id;
                  return (
                    <button
                      key={bm.id}
                      type="button"
                      onClick={() => onSelectBookmark(bm)}
                      title={bm.description}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isActive
                          ? 'border-[#e5a042]/55 bg-[#202733] text-white'
                          : 'border-white/8 bg-[#141922] text-slate-300 hover:border-white/18 hover:text-white'
                      }`}
                    >
                      <MapPin className="h-3 w-3 text-[#e5a042]" />
                      <span>{bm.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Quiet Controls Reference Line */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                <span>Drag or double-click to look</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">WASD</span>
                <span>move</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">Shift</span>
                <span>sprint</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">E / Q</span>
                <span>altitude</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">G</span>
                <span>Pino 1.65m &amp; Kaze ghosts</span>
              </div>
            </div>
          )}

          {activeTab === 'lookdev' && (
            <div className="space-y-3">
              {/* Row 1: Lighting, Shutters, Pottery Cart, Wetness */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                {/* Time of Day Presets */}
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-400 whitespace-nowrap">
                    Sky
                  </span>
                  <div className="flex items-center gap-1 rounded-lg bg-[#161b22] p-1">
                    {TIME_PRESETS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => onTimeOfDayChange(p.id)}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          timeOfDay === p.id
                            ? 'bg-[#252c37] text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Live Dusk Lockdown Shutter Test Toggle */}
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-400 whitespace-nowrap">
                    Shutters
                  </span>
                  <div className="flex items-center gap-1 rounded-lg bg-[#161b22] p-1">
                    <button
                      type="button"
                      onClick={() => onShutterStateChange('open')}
                      className={`rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        shutterState === 'open'
                          ? 'bg-[#252c37] text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Open
                    </button>
                    <button
                      type="button"
                      onClick={() => onShutterStateChange('slammed')}
                      className={`rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        shutterState === 'slammed'
                          ? 'bg-[#e5a042] text-[#0e1116]'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Slammed
                    </button>
                  </div>
                </div>

                {/* Hero Pottery Cart Intact / Smashed Toggle */}
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-400 whitespace-nowrap">
                    Cart
                  </span>
                  <div className="flex items-center gap-1 rounded-lg bg-[#161b22] p-1">
                    <button
                      type="button"
                      onClick={() => onPotteryCartStateChange('intact')}
                      className={`rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        potteryCartState === 'intact'
                          ? 'bg-[#252c37] text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Intact
                    </button>
                    <button
                      type="button"
                      onClick={() => onPotteryCartStateChange('smashed')}
                      className={`rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        potteryCartState === 'smashed'
                          ? 'bg-[#e5a042] text-[#0e1116]'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Smashed
                    </button>
                  </div>
                </div>

                {/* Surface Wetness & Puddles */}
                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <span className="text-slate-400 whitespace-nowrap">
                    Wetness
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={wetness}
                    onChange={(e) => onWetnessChange(Number(e.target.value))}
                    className="studio-slider w-20"
                  />
                  <span className="font-mono tabular-nums text-[11px] text-slate-200 w-8 text-right">
                    {Math.round(wetness * 100)}%
                  </span>
                </label>
              </div>

              {/* Row 2: Hero Inn Cutaway, Room 101 Door, Blast Horn, Wind, Materials / PBR Drawer */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-white/8 pt-2.5">
                <div className="flex flex-wrap items-center gap-2.5">
                  {/* Hero Inn View Toggle (Closed / Dual-Floor Cutaway) */}
                  <div className="flex items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 text-xs text-slate-400 whitespace-nowrap">
                      <Home className="h-3.5 w-3.5" />
                      <span>Inn</span>
                    </span>
                    <div className="flex items-center gap-1 rounded-lg bg-[#161b22] p-1">
                      <button
                        type="button"
                        onClick={() => onInnCutawayChange(false)}
                        className={`rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          !innCutaway
                            ? 'bg-[#252c37] text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Closed
                      </button>
                      <button
                        type="button"
                        onClick={() => onInnCutawayChange(true)}
                        className={`rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          innCutaway
                            ? 'bg-[#e5a042] text-[#0e1116]'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Cutaway
                      </button>
                    </div>
                  </div>

                  {/* Interactive Ground-Floor Room 101 Door Toggle */}
                  <div className="flex items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 text-xs text-slate-400 whitespace-nowrap">
                      <DoorOpen className="h-3.5 w-3.5" />
                      <span>Rm 101</span>
                    </span>
                    <div className="flex items-center gap-1 rounded-lg bg-[#161b22] p-1">
                      <button
                        type="button"
                        onClick={() => onRoom101DoorChange(true)}
                        className={`rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          room101DoorOpen
                            ? 'bg-[#252c37] text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        onClick={() => onRoom101DoorChange(false)}
                        className={`rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          !room101DoorOpen
                            ? 'bg-[#e5a042] text-[#0e1116]'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Shut
                      </button>
                    </div>
                  </div>

                  {/* South Wall 15m Brass War-Horn Blast Test */}
                  <button
                    type="button"
                    onClick={onBlastHorn}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#e5a042]/45 bg-[#e5a042]/15 px-2.5 py-1.5 text-xs font-medium text-[#f6c477] transition-colors hover:bg-[#e5a042]/25 whitespace-nowrap shrink-0 cursor-pointer"
                    title="Trigger 15m South Wall Brass War-Horn blast & acoustic shockwaves"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    <span>Blast Horn</span>
                  </button>
                </div>

                {/* Collapsible Materials / PBR & Poly Haven 1K Drawer Toggle */}
                <button
                  type="button"
                  onClick={() => setPbrDrawerOpen((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    pbrDrawerOpen
                      ? 'border-[#e5a042]/60 bg-[#202733] text-white'
                      : 'border-white/10 bg-[#161b22] text-slate-300 hover:text-white'
                  }`}
                >
                  <Layers className="h-3.5 w-3.5 text-[#e5a042]" />
                  <span>Materials / PBR</span>
                  {pbrDrawerOpen ? (
                    <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                  )}
                </button>
              </div>

              {/* Row 3: Compact Meadow, Canopy & River Tuning Group */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-white/8 bg-[#131820]/90 px-3 py-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 whitespace-nowrap">
                  Meadow &amp; River
                </span>
                <div className="flex flex-wrap items-center gap-3.5">
                  {/* River Flow Speed */}
                  <label className="flex items-center gap-1.5 text-xs text-slate-300">
                    <span className="inline-flex items-center gap-1 text-slate-400 whitespace-nowrap">
                      <Waves className="h-3.5 w-3.5 text-[#38bdf8]" />
                      <span>River Flow</span>
                    </span>
                    <input
                      type="range"
                      min={0.3}
                      max={2.5}
                      step={0.05}
                      value={riverFlowSpeed}
                      onChange={(e) => onRiverFlowSpeedChange(Number(e.target.value))}
                      className="studio-slider w-20"
                    />
                    <span className="font-mono tabular-nums text-[11px] text-slate-200 w-8 text-right">
                      {riverFlowSpeed.toFixed(1)}×
                    </span>
                  </label>

                  {/* Wind Gust Strength */}
                  <label className="flex items-center gap-1.5 text-xs text-slate-300">
                    <span className="inline-flex items-center gap-1 text-slate-400 whitespace-nowrap">
                      <Wind className="h-3.5 w-3.5 text-[#e5a042]" />
                      <span>Wind</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={windStrength}
                      onChange={(e) => onWindStrengthChange(Number(e.target.value))}
                      className="studio-slider w-16"
                    />
                    <span className="font-mono tabular-nums text-[11px] text-slate-200 w-8 text-right">
                      {Math.round(windStrength * 100)}%
                    </span>
                  </label>

                  {/* Volumetric Canopy God Rays Toggle */}
                  <div className="flex items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 text-xs text-slate-400 whitespace-nowrap">
                      <SunMedium className="h-3.5 w-3.5 text-[#e5a042]" />
                      <span>God Rays</span>
                    </span>
                    <div className="flex items-center gap-1 rounded-lg bg-[#161b22] p-0.5">
                      <button
                        type="button"
                        onClick={() => onGodRaysChange(true)}
                        className={`rounded-md px-2 py-0.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          godRaysEnabled
                            ? 'bg-[#e5a042] text-[#0e1116]'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        On
                      </button>
                      <button
                        type="button"
                        onClick={() => onGodRaysChange(false)}
                        className={`rounded-md px-2 py-0.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          !godRaysEnabled
                            ? 'bg-[#252c37] text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Off
                      </button>
                    </div>
                  </div>

                  {/* Wildflower Blossom Field Density */}
                  <label className="flex items-center gap-1.5 text-xs text-slate-300">
                    <span className="inline-flex items-center gap-1 text-slate-400 whitespace-nowrap">
                      <Flower2 className="h-3.5 w-3.5 text-[#e5a042]" />
                      <span>Blossoms</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={blossomDensity}
                      onChange={(e) => onBlossomDensityChange(Number(e.target.value))}
                      className="studio-slider w-16"
                    />
                    <span className="font-mono tabular-nums text-[11px] text-slate-200 w-8 text-right">
                      {Math.round(blossomDensity * 100)}%
                    </span>
                  </label>
                </div>
              </div>

              {/* Row 3b: Loop-20 Horror Trigger Preview Controls (wired to live engine & window API hooks) */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/8 bg-[#131820]/90 px-3 py-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-rose-300/80 whitespace-nowrap">
                  Loop-20 Triggers
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={eastGateSlammed ? onResetEastGate : onTriggerEastGateSlam}
                    className={`rounded-md border px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      eastGateSlammed
                        ? 'border-rose-400/60 bg-rose-500/20 text-rose-200'
                        : 'border-white/12 bg-[#161b22] text-slate-200 hover:border-[#e5a042]/50'
                    }`}
                  >
                    {eastGateSlammed ? 'Reset East Gate' : 'Slam East Gate'}
                  </button>

                  <button
                    type="button"
                    onClick={gearPinShattered ? onResetGearPin : onShatterGearPin}
                    className={`rounded-md border px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      gearPinShattered
                        ? 'border-rose-400/60 bg-rose-500/20 text-rose-200'
                        : 'border-white/12 bg-[#161b22] text-slate-200 hover:border-[#e5a042]/50'
                    }`}
                  >
                    {gearPinShattered ? 'Reset Gear-Pin' : 'Shatter Gear-Pin'}
                  </button>

                  <button
                    type="button"
                    onClick={heroSpikeBent ? onResetHeroSpikeBend : onTriggerHeroSpikeBend}
                    className={`rounded-md border px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      heroSpikeBent
                        ? 'border-rose-400/60 bg-rose-500/20 text-rose-200'
                        : 'border-white/12 bg-[#161b22] text-slate-200 hover:border-[#e5a042]/50'
                    }`}
                  >
                    {heroSpikeBent ? 'Reset East Spike' : 'Bend East Spike'}
                  </button>

                  <button
                    type="button"
                    onClick={room101LatchCracked ? onResetRoom101Latch : onCrackRoom101Latch}
                    className={`rounded-md border px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      room101LatchCracked
                        ? 'border-rose-400/60 bg-rose-500/20 text-rose-200'
                        : 'border-white/12 bg-[#161b22] text-slate-200 hover:border-[#e5a042]/50'
                    }`}
                  >
                    {room101LatchCracked ? 'Reset R101 Latch' : 'Crack R101 Latch'}
                  </button>

                  <div className="flex items-center gap-1 rounded-lg bg-[#161b22] p-0.5">
                    <span className="px-1.5 text-[11px] text-slate-400 whitespace-nowrap">
                      Teacup
                    </span>
                    {(['normal', 'stutter', 'stop'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => onTeacupRippleModeChange(m)}
                        className={`rounded px-1.5 py-0.5 text-[11px] font-medium capitalize transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          teacupRippleMode === m
                            ? 'bg-[#e5a042] text-[#0e1116]'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>

                  {timeOfDay === 'red_eye' && (
                    <label className="flex items-center gap-1.5 text-xs text-rose-200">
                      <span className="text-[11px] text-slate-400 whitespace-nowrap">
                        uRedEyeMix
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={redEyeMix}
                        onChange={(e) => onRedEyeMixChange(Number(e.target.value))}
                        className="studio-slider w-16"
                      />
                    </label>
                  )}
                </div>
              </div>

              {/* Collapsible Materials / PBR Drawer: [Procedural | Poly Haven 1K] + 8 Local Drop Slots + CC0 Links */}
              {pbrDrawerOpen && (
                <div className="space-y-2.5 rounded-lg border border-white/10 bg-[#131820] p-3">
                  {/* Top Bar: Texture Source Toggle [Procedural | Poly Haven 1K] + HDRI Override */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 pb-2">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <div className="flex items-center gap-1 rounded-lg bg-[#1a202a] p-0.5">
                        <button
                          type="button"
                          onClick={() => onTextureSourceModeChange('procedural')}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            textureSourceMode === 'procedural'
                              ? 'bg-[#2a3342] text-white'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          Procedural
                        </button>
                        <button
                          type="button"
                          onClick={() => onTextureSourceModeChange('polyhaven')}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            textureSourceMode === 'polyhaven'
                              ? 'bg-[#e5a042] text-[#0e1116]'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          Poly Haven 1K
                        </button>
                      </div>

                      <span className="font-mono text-[11px] tabular-nums text-slate-400">
                        {textureSourceMode === 'procedural'
                          ? 'Procedural Canvas PBR (low VRAM)'
                          : polyHavenStatus.loading
                            ? `Loading 1K JPGs ${polyHavenStatus.loadedCount}/${polyHavenStatus.totalCount} · <=1024px`
                            : polyHavenStatus.loadedCount > 0
                              ? `Active ${polyHavenStatus.loadedCount}/${polyHavenStatus.totalCount} 1K CC0 · <=1024px`
                              : 'Offline / blocked — Procedural fallback active'}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => hdriFileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 rounded-md border border-white/12 bg-[#1a202a] px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-white/25 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <ImageIcon className="h-3.5 w-3.5 text-[#e5a042]" />
                        <span>
                          {activeHdriName ? `HDRI: ${activeHdriName}` : 'Load .hdr Sky'}
                        </span>
                      </button>
                      {activeHdriName && (
                        <button
                          type="button"
                          onClick={onResetLocalHdri}
                          className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#1a202a] px-2 py-1 text-xs text-slate-300 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
                          title="Restore overcast sky PMREM"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>Reset Sky</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* 8 Material Slot Tabs */}
                  <div className="flex flex-wrap items-center gap-1">
                    {pbrSlots.map((slot) => {
                      const active = slot.slotId === selectedSlotId;
                      return (
                        <button
                          key={slot.slotId}
                          type="button"
                          onClick={() => setSelectedSlotId(slot.slotId)}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            active
                              ? 'bg-[#e5a042] text-[#0e1116]'
                              : slot.hasCustom
                                ? 'bg-[#2a3342] text-[#f6c477]'
                                : slot.polyHavenLoaded
                                  ? 'bg-[#1f2933] text-emerald-300/90 hover:text-white'
                                  : 'bg-[#1a202a] text-slate-300 hover:text-white'
                          }`}
                        >
                          {slot.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Local Drag-and-Drop Zone + Sliders */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragOver(true);
                      }}
                      onDragLeave={() => setDragOver(false)}
                      onDrop={handleDropFiles}
                      onClick={() => pbrFileInputRef.current?.click()}
                      className={`flex-1 min-w-[250px] rounded-lg border border-dashed px-3 py-2 text-xs transition-colors cursor-pointer ${
                        dragOver
                          ? 'border-[#e5a042] bg-[#e5a042]/10 text-white'
                          : 'border-white/18 bg-[#0e1116]/70 text-slate-300 hover:border-white/30'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1 font-medium text-white">
                        <FolderUp className="h-3.5 w-3.5 text-[#e5a042]" />
                        <span>Drop local maps</span>
                      </span>{' '}
                      <span className="text-slate-400">
                        (diff, nor_gl, rough, ao, arm, .hdr · auto-capped &le;1024px) onto{' '}
                        <span className="text-[#f6c477]">
                          {selectedSlot?.label ?? selectedSlotId}
                        </span>
                      </span>
                    </div>

                    {selectedSlot && (
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="flex items-center gap-2 text-xs text-slate-400">
                          <span className="whitespace-nowrap">UV Repeat</span>
                          <input
                            type="range"
                            min={1}
                            max={12}
                            step={0.5}
                            value={selectedSlot.uvRepeat}
                            onChange={(e) =>
                              onUpdateLocalPbrParams(
                                selectedSlot.slotId,
                                Number(e.target.value),
                                selectedSlot.normalScale,
                              )
                            }
                            className="studio-slider w-16"
                          />
                          <span className="font-mono tabular-nums text-[11px] text-slate-200 w-7">
                            {selectedSlot.uvRepeat.toFixed(1)}x
                          </span>
                        </label>

                        <label className="flex items-center gap-2 text-xs text-slate-400">
                          <span className="whitespace-nowrap">Normal</span>
                          <input
                            type="range"
                            min={0}
                            max={2.4}
                            step={0.1}
                            value={selectedSlot.normalScale}
                            onChange={(e) =>
                              onUpdateLocalPbrParams(
                                selectedSlot.slotId,
                                selectedSlot.uvRepeat,
                                Number(e.target.value),
                              )
                            }
                            className="studio-slider w-16"
                          />
                          <span className="font-mono tabular-nums text-[11px] text-slate-200 w-7">
                            {selectedSlot.normalScale.toFixed(1)}
                          </span>
                        </label>

                        {selectedSlot.hasCustom && (
                          <button
                            type="button"
                            onClick={() => onResetLocalPbrSlot(selectedSlot.slotId)}
                            className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#1a202a] px-2 py-1 text-xs text-slate-300 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>Reset</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Active Slot Summary + Poly Haven Asset Links Toggle + Attribution Credit */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                    <span>
                      {selectedSlot && selectedSlot.loadedMaps.length > 0
                        ? `Local override on ${selectedSlot.label}: ${selectedSlot.loadedMaps.join(', ')}`
                        : selectedSlot?.polyHavenLoaded
                          ? `Poly Haven 1K active (${selectedSlot.polyHavenAssetLabel})`
                          : `Procedural PBR active on ${selectedSlot?.label ?? selectedSlotId}`}
                      {pbrStatusMsg ? ` · ${pbrStatusMsg}` : ''}
                    </span>

                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setShowCatalogLinks((v) => !v)}
                        className="text-[#f6c477] hover:underline cursor-pointer"
                      >
                        {showCatalogLinks
                          ? `Hide ${POLY_HAVEN_REALISM_CATALOG.length} CC0 Links`
                          : `Poly Haven 1K Links (${POLY_HAVEN_REALISM_CATALOG.length})`}
                      </button>
                      <a
                        href="https://polyhaven.com"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
                      >
                        <span>Powered by Poly Haven</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  </div>

                  {/* Clickable Download / Reference Links for all 10 Exact Poly Haven CC0 Assets */}
                  {showCatalogLinks && (
                    <div className="grid grid-cols-2 gap-1.5 border-t border-white/8 pt-2 sm:grid-cols-5">
                      {POLY_HAVEN_REALISM_CATALOG.map((asset) => (
                        <a
                          key={asset.id}
                          href={asset.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="group flex flex-col rounded-md border border-white/8 bg-[#0e1116]/80 px-2 py-1.5 text-[11px] transition-colors hover:border-[#e5a042]/50"
                        >
                          <span className="inline-flex items-center justify-between gap-1 font-medium text-slate-200 group-hover:text-[#f6c477]">
                            <span className="truncate">{asset.label}</span>
                            <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-70" />
                          </span>
                          <span className="truncate text-[10px] text-slate-500">
                            {asset.slotLabel}
                          </span>
                        </a>
                      ))}
                    </div>
                  )}

                  {/* Hidden file inputs */}
                  <input
                    ref={pbrFileInputRef}
                    type="file"
                    multiple
                    accept=".png,.jpg,.jpeg,.webp,.hdr"
                    className="hidden"
                    onChange={(e) => {
                      const files = Array.from(e.target.files || []);
                      e.target.value = '';
                      if (files.length === 0) return;
                      const hdr = files.find((f) => /\.hdr$/i.test(f.name));
                      if (hdr) onLoadLocalHdri(hdr);
                      const imgs = files.filter((f) =>
                        /\.(png|jpe?g|webp)$/i.test(f.name),
                      );
                      if (imgs.length > 0) {
                        onApplyLocalPbrFiles(selectedSlotId, imgs);
                      }
                    }}
                  />
                  <input
                    ref={hdriFileInputRef}
                    type="file"
                    accept=".hdr"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) onLoadLocalHdri(file);
                    }}
                  />
                </div>
              )}

              {/* Quiet Look-Dev Pipeline Description */}
              <div className="w-full text-[11px] text-slate-500">
                <span>
                  Loop-20 Final Freeze · 4 Locked Presets · Inward -15° Prison Spikes · Black-Silt River &amp; Grate · 20 Mob Anchors · East Gate Counterweight Slam
                </span>
                {isSoftwareGl && (
                  <span> · Software WebGL active (direct pipeline paced for stability)</span>
                )}
              </div>
            </div>
          )}

          {activeTab === 'inspect' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                {/* Audit World & Debug Bounds */}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onRunAudit}
                    disabled={auditReport.status === 'running'}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#e5a042] px-3.5 py-1.5 text-xs font-semibold text-[#0e1116] transition-opacity hover:opacity-90 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <ScanSearch className="h-3.5 w-3.5" />
                    <span>
                      {auditReport.status === 'running'
                        ? `Auditing ${auditReport.progress}%`
                        : 'Audit World'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={onToggleDebugBounds}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      showDebugBounds
                        ? 'border-[#e5a042]/60 bg-[#e5a042]/15 text-[#f6c477]'
                        : 'border-white/10 bg-[#161b22] text-slate-300 hover:text-white'
                    }`}
                  >
                    <Box className="h-3.5 w-3.5" />
                    <span>Debug Bounds</span>
                  </button>

                  <button
                    type="button"
                    onClick={onToggleMergeDummyPreview}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      mergeDummyPreview
                        ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-200'
                        : 'border-white/10 bg-[#161b22] text-slate-300 hover:text-white'
                    }`}
                    title="Spawn Episode-01 visual dummies inside actorsGroup & run 8-scenario v3 pass/fail audit"
                  >
                    <UserCheck className="h-3.5 w-3.5" />
                    <span>Test Merge Dummy</span>
                  </button>

                  <button
                    type="button"
                    onClick={onRunMergeDummyAudit}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#161b22] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-[#e5a042]/50 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
                    title="Run 8-scenario v3 Pre-Merge PASS/FAIL contract audit"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                    <span>8-Check</span>
                  </button>
                </div>

                {/* Clean Blender .glb Exporter */}
                <div className="flex items-center gap-2">
                  <select
                    value={exportZone}
                    onChange={(e) => onExportZoneChange(e.target.value as ExportZone)}
                    aria-label="Select Blender export zone"
                    className="rounded-lg border border-white/12 bg-[#161b22] px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-[#e5a042]"
                  >
                    {EXPORT_ZONES.map((z) => (
                      <option key={z.id} value={z.id}>
                        {z.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={onExportGlb}
                    disabled={exporting}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#1d2430] px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#273040] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5 text-[#e5a042]" />
                    <span>{exporting ? 'Exporting...' : 'Export Blender .glb'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={onExportAnchorsJson}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#161b22] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-[#e5a042]/50 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
                    title="Export world coordinates, quaternions & yaw for all ANCHOR_* and key landmark nodes"
                  >
                    <FileJson className="h-3.5 w-3.5 text-[#e5a042]" />
                    <span>Export Anchors JSON</span>
                  </button>
                </div>
              </div>

              {/* Audit Progress / Result List */}
              {auditReport.status === 'running' && (
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full bg-[#e5a042] transition-all duration-150"
                    style={{ width: `${auditReport.progress}%` }}
                  />
                </div>
              )}

              {auditReport.status === 'complete' && (
                <div className="space-y-2 border-t border-white/8 pt-2.5">
                  {auditReport.issues.length === 0 ? (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-emerald-400">
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      <span className="font-medium">
                        0 errors across {auditReport.checkedCount} spatial checks
                      </span>
                      <span className="text-slate-500 font-mono tabular-nums">
                        ({auditReport.durationMs}ms · &lt;450 calls, 5-species EZ-Tree 64m chunks, &le;1024px VRAM cap)
                      </span>
                    </div>
                  ) : (
                    <div className="max-h-24 space-y-1 overflow-y-auto pr-1">
                      {auditReport.issues.map((issue) => (
                        <button
                          key={issue.id}
                          type="button"
                          onClick={() => onJumpToPosition(issue.position)}
                          className="flex w-full items-center justify-between gap-3 rounded-md bg-[#161b22] px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[#1e2631] cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-1.5 truncate text-amber-300">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            <span className="font-medium">{issue.objectName}</span>
                            <span className="text-slate-400">— {issue.message}</span>
                          </span>
                          <span className="font-mono text-[11px] text-slate-400 whitespace-nowrap shrink-0">
                            Jump
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {auditReport.beforeAfter && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums text-slate-400">
                      <span>
                        FPS: {auditReport.beforeAfter.beforeFps} &rarr;{' '}
                        <span className="text-emerald-300">
                          {auditReport.beforeAfter.afterFps}
                        </span>
                      </span>
                      <span>
                        Calls: {auditReport.beforeAfter.beforeDrawCalls} &rarr;{' '}
                        <span className="text-emerald-300">
                          {auditReport.beforeAfter.afterDrawCalls}
                        </span>
                      </span>
                      <span>
                        Live Tris:{' '}
                        <span className="text-slate-200">
                          {(auditReport.beforeAfter.afterRenderedTriangles / 1000).toFixed(0)}k
                        </span>
                      </span>
                      <span>
                        Instances: {auditReport.beforeAfter.treeCount} EZ-Trees ({auditReport.beforeAfter.treeDrawCalls} chunks) ·{' '}
                        {auditReport.beforeAfter.meadowGrassTufts.toLocaleString()} carpet +{' '}
                        {auditReport.beforeAfter.tallGrassTufts.toLocaleString()} tall grass ·{' '}
                        {auditReport.beforeAfter.wildflowerClusters.toLocaleString()} blossoms ·{' '}
                        {auditReport.beforeAfter.kashfulCount} Kashful ({Math.round(auditReport.beforeAfter.kashfulRiversideRatio * 100)}% river) ·{' '}
                        {auditReport.beforeAfter.godRayShafts} god rays ·{' '}
                        {auditReport.beforeAfter.spatialChunkCount} tiles ·{' '}
                        {auditReport.beforeAfter.shadowMapSize}px shadows
                      </span>
                    </div>
                  )}
                </div>
              )}

              {mergeDummyReport && (
                <div className="space-y-1.5 border-t border-white/8 pt-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span
                      className={`inline-flex items-center gap-1.5 font-medium ${
                        mergeDummyReport.passed ? 'text-emerald-400' : 'text-amber-300'
                      }`}
                    >
                      {mergeDummyReport.passed ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span>
                        v3 Merge Dummy Audit: {mergeDummyReport.passCount}/{mergeDummyReport.totalCount} PASS
                      </span>
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-slate-500">
                      ep01-v1 · {mergeDummyReport.durationMs}ms (console.table logged)
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
                    {mergeDummyReport.scenarios.map((sc) => (
                      <div
                        key={sc.id}
                        title={sc.detail}
                        className={`rounded border px-2 py-1 text-[10px] leading-tight ${
                          sc.status === 'PASS'
                            ? 'border-emerald-500/25 bg-emerald-500/8 text-emerald-200'
                            : 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                        }`}
                      >
                        <span className="font-mono font-semibold">
                          #{sc.id} {sc.status}
                        </span>{' '}
                        <span className="text-slate-300">{sc.metric}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {exportMessage && (
                <div className="text-xs text-slate-300">{exportMessage}</div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
