import { useCallback, useRef, useState } from 'react';
import type { WorldEngine } from './engine/WorldEngine';
import {
  TELEPORT_BOOKMARKS,
  type AuditReport,
  type CameraMode,
  type EngineTelemetry,
  type ExportZone,
  type LocalPbrSlotId,
  type LocalPbrSlotState,
  type PolyHavenPackStatus,
  type PotteryCartState,
  type RenderMode,
  type ShutterState,
  type TeleportBookmark,
  type TextureSourceMode,
  type TimeOfDayPreset,
} from './types/world';
import { ControlDock } from './ui/ControlDock';
import { ViewportCanvas } from './ui/ViewportCanvas';
import { DEFAULT_RIVER_FLOW_SPEED } from './world/pass5AlpineRiver';

const INITIAL_TELEMETRY: EngineTelemetry = {
  x: TELEPORT_BOOKMARKS[0].position[0],
  y: TELEPORT_BOOKMARKS[0].position[1],
  z: TELEPORT_BOOKMARKS[0].position[2],
  yawDeg: 90,
  drawCalls: 0,
  triangles: 0,
  fps: 60,
  isSoftwareGl: false,
  ghostsVisible: false,
  pointerLocked: false,
};

const INITIAL_AUDIT: AuditReport = {
  status: 'idle',
  progress: 0,
  checkedCount: 0,
  issues: [],
  durationMs: 0,
};

export default function App() {
  const engineRef = useRef<WorldEngine | null>(null);

  const [collapsed, setCollapsed] = useState(false);
  const [renderMode, setRenderMode] = useState<RenderMode>('smooth');
  const [cameraMode, setCameraMode] = useState<CameraMode>(
    TELEPORT_BOOKMARKS[0].preferredMode ?? 'fly',
  );
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDayPreset>('sunlit');
  const [shutterState, setShutterState] = useState<ShutterState>('open');
  const [potteryCartState, setPotteryCartState] =
    useState<PotteryCartState>('intact');
  const [innCutaway, setInnCutaway] = useState(false);
  const [room101DoorOpen, setRoom101DoorOpen] = useState(true);
  const [wetness, setWetness] = useState(0.72);
  const [windStrength, setWindStrength] = useState(0.58);
  const [riverFlowSpeed, setRiverFlowSpeed] = useState(DEFAULT_RIVER_FLOW_SPEED);
  const [godRaysEnabled, setGodRaysEnabled] = useState(true);
  const [blossomDensity, setBlossomDensity] = useState(0.85);
  const [flySpeed, setFlySpeed] = useState(28);
  const [ghostsVisible, setGhostsVisible] = useState(false);
  const [showDebugBounds, setShowDebugBounds] = useState(false);
  const [activeBookmarkId, setActiveBookmarkId] = useState(
    TELEPORT_BOOKMARKS[0].id,
  );
  const [telemetry, setTelemetry] = useState<EngineTelemetry>(INITIAL_TELEMETRY);
  const [auditReport, setAuditReport] = useState<AuditReport>(INITIAL_AUDIT);
  const [exportZone, setExportZone] = useState<ExportZone>('FULL_WORLD');
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [contextLost, setContextLost] = useState(false);

  // Poly Haven 1K Pack + Local PBR & HDRI state
  const [textureSourceMode, setTextureSourceMode] =
    useState<TextureSourceMode>('polyhaven');
  const [polyHavenStatus, setPolyHavenStatus] = useState<PolyHavenPackStatus>({
    mode: 'polyhaven',
    loading: true,
    loadedCount: 0,
    totalCount: 11,
    hdriLoaded: false,
    failedSilentCount: 0,
  });
  const [pbrSlots, setPbrSlots] = useState<LocalPbrSlotState[]>([]);
  const [activeHdriName, setActiveHdriName] = useState<string | null>(null);
  const [pbrStatusMsg, setPbrStatusMsg] = useState<string | null>(null);

  const syncLocalAssetState = useCallback(() => {
    const eng = engineRef.current;
    if (!eng) return;
    setPbrSlots(eng.getLocalPbrSlots());
    setActiveHdriName(eng.getActiveHdriName());
    const ph = eng.getPolyHavenStatus();
    setPolyHavenStatus(ph);
    setTextureSourceMode(ph.mode);
  }, []);

  const handleEngineReady = useCallback(
    (engine: WorldEngine | null) => {
      engineRef.current = engine;
      if (engine) {
        setPbrSlots(engine.getLocalPbrSlots());
        setActiveHdriName(engine.getActiveHdriName());
        const ph = engine.getPolyHavenStatus();
        setPolyHavenStatus(ph);
        setTextureSourceMode(ph.mode);
      }
    },
    [],
  );

  const handleToggleHudHotkey = useCallback(() => {
    setCollapsed((prev) => !prev);
  }, []);

  const handleRenderModeChange = useCallback((mode: RenderMode) => {
    setRenderMode(mode);
    engineRef.current?.setRenderMode(mode);
  }, []);

  const handleCameraModeChange = useCallback((mode: CameraMode) => {
    setCameraMode(mode);
    engineRef.current?.setCameraMode(mode);
  }, []);

  const handleTimeOfDayChange = useCallback((preset: TimeOfDayPreset) => {
    setTimeOfDay(preset);
    if (preset === 'night' || preset === 'dusk') {
      setShutterState('slammed');
    } else if (preset === 'sunlit' || preset === 'overcast' || preset === 'sunset') {
      setShutterState('open');
    }
    engineRef.current?.setTimeOfDay(preset);
  }, []);

  const handleShutterStateChange = useCallback((state: ShutterState) => {
    setShutterState(state);
    engineRef.current?.setShutterState(state);
  }, []);

  const handlePotteryCartStateChange = useCallback(
    (state: PotteryCartState) => {
      setPotteryCartState(state);
      engineRef.current?.setPotteryCartState(state);
    },
    [],
  );

  const handleInnCutawayChange = useCallback((cutaway: boolean) => {
    setInnCutaway(cutaway);
    engineRef.current?.setInnCutaway(cutaway);
  }, []);

  const handleRoom101DoorChange = useCallback((open: boolean) => {
    setRoom101DoorOpen(open);
    engineRef.current?.setRoom101DoorOpen(open);
  }, []);

  const handleTextureSourceModeChange = useCallback(
    (mode: TextureSourceMode) => {
      setTextureSourceMode(mode);
      engineRef.current?.setTextureSourceMode(mode);
      syncLocalAssetState();
    },
    [syncLocalAssetState],
  );

  const handleBlastHorn = useCallback(() => {
    engineRef.current?.triggerHornBlast();
  }, []);

  const handleWetnessChange = useCallback((val: number) => {
    setWetness(val);
    engineRef.current?.setWetness(val);
  }, []);

  const handleWindStrengthChange = useCallback((val: number) => {
    setWindStrength(val);
    engineRef.current?.setWindStrength(val);
  }, []);

  const handleRiverFlowSpeedChange = useCallback((val: number) => {
    setRiverFlowSpeed(val);
    engineRef.current?.setRiverFlowSpeed(val);
  }, []);

  const handleGodRaysChange = useCallback((enabled: boolean) => {
    setGodRaysEnabled(enabled);
    engineRef.current?.setGodRaysEnabled(enabled);
  }, []);

  const handleBlossomDensityChange = useCallback((val: number) => {
    setBlossomDensity(val);
    engineRef.current?.setBlossomDensity(val);
  }, []);

  const handleFlySpeedChange = useCallback((val: number) => {
    setFlySpeed(val);
    engineRef.current?.setFlySpeed(val);
  }, []);

  const handleToggleGhosts = useCallback(() => {
    engineRef.current?.toggleScaleGhosts();
  }, []);

  const handleDropGhostsHere = useCallback(() => {
    engineRef.current?.dropScaleGhostsHere();
  }, []);

  const handleToggleDebugBounds = useCallback(() => {
    setShowDebugBounds((prev) => {
      const next = !prev;
      engineRef.current?.setDebugBoundsVisible(next);
      return next;
    });
  }, []);

  const handleSelectBookmark = useCallback((bm: TeleportBookmark) => {
    setActiveBookmarkId(bm.id);
    if (bm.preferredMode) {
      setCameraMode(bm.preferredMode);
    }
    engineRef.current?.teleportToBookmark(bm);
  }, []);

  const handleRunAudit = useCallback(() => {
    engineRef.current?.runWorldAudit((report) => {
      setAuditReport(report);
    });
  }, []);

  const handleJumpToPosition = useCallback((pos: [number, number, number]) => {
    engineRef.current?.teleportToPosition(pos);
  }, []);

  const handleApplyLocalPbrFiles = useCallback(
    async (slotId: LocalPbrSlotId, files: File[]) => {
      if (!engineRef.current) return;
      try {
        const res = await engineRef.current.applyLocalPbrFiles(slotId, files);
        setPbrStatusMsg(res.message);
        syncLocalAssetState();
      } catch (err) {
        setPbrStatusMsg(
          err instanceof Error ? err.message : 'Failed to load local PBR maps.',
        );
      }
    },
    [syncLocalAssetState],
  );

  const handleLoadLocalHdri = useCallback(
    async (file: File) => {
      if (!engineRef.current) return;
      try {
        const name = await engineRef.current.loadLocalHdri(file);
        setPbrStatusMsg(`Loaded local HDRI sky: ${name}`);
        syncLocalAssetState();
      } catch (err) {
        setPbrStatusMsg(
          err instanceof Error ? err.message : 'Failed to decode .hdr sky.',
        );
      }
    },
    [syncLocalAssetState],
  );

  const handleUpdateLocalPbrParams = useCallback(
    (slotId: LocalPbrSlotId, uvRepeat: number, normalScale: number) => {
      engineRef.current?.updateLocalPbrParams(slotId, uvRepeat, normalScale);
      syncLocalAssetState();
    },
    [syncLocalAssetState],
  );

  const handleResetLocalPbrSlot = useCallback(
    (slotId: LocalPbrSlotId) => {
      engineRef.current?.resetLocalPbrSlot(slotId);
      setPbrStatusMsg(`Restored procedural PBR maps for ${slotId}.`);
      syncLocalAssetState();
    },
    [syncLocalAssetState],
  );

  const handleResetLocalHdri = useCallback(() => {
    engineRef.current?.resetLocalHdri();
    setPbrStatusMsg('Restored procedural sunlit sky PMREM.');
    syncLocalAssetState();
  }, [syncLocalAssetState]);

  const handleExportGlb = useCallback(async () => {
    if (!engineRef.current || exporting) return;
    setExporting(true);
    setExportMessage(null);
    try {
      const res = await engineRef.current.exportGlb(exportZone);
      const mb = (res.sizeBytes / (1024 * 1024)).toFixed(2);
      setExportMessage(`Exported ${res.filename} (${mb} MB, origin 0,0,0)`);
    } catch (err) {
      setExportMessage(
        err instanceof Error ? err.message : 'Failed to export GLB scene.',
      );
    } finally {
      setExporting(false);
    }
  }, [exportZone, exporting]);

  const handleExportAnchorsJson = useCallback(() => {
    if (!engineRef.current) return;
    try {
      const res = engineRef.current.exportAnchorsJson();
      const kb = (res.sizeBytes / 1024).toFixed(1);
      setExportMessage(
        `Exported ${res.filename} (${res.anchorCount} anchors, ${kb} KB)`,
      );
    } catch (err) {
      setExportMessage(
        err instanceof Error ? err.message : 'Failed to export anchors JSON.',
      );
    }
  }, []);

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#0e1116]">
      {/* Isolated Full-Bleed 3D Viewport */}
      <ViewportCanvas
        onEngineReady={handleEngineReady}
        onTelemetry={setTelemetry}
        onGhostVisibilityChange={setGhostsVisible}
        onToggleHudHotkey={handleToggleHudHotkey}
        onContextLostChange={setContextLost}
        onAssetStateChange={syncLocalAssetState}
      />

      {/* Minimal Top-Left World Title & Quiet Unboxed Coordinate Readout */}
      <header className="pointer-events-none fixed top-4 left-5 z-20">
        <h1 className="text-base font-semibold tracking-tight text-white drop-shadow-[0_1px_6px_rgba(0,0,0,0.8)]">
          A Very Polite City
        </h1>
        <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums text-slate-200/90 drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)]">
          <span>
            X {telemetry.x.toFixed(1)}m · Y {telemetry.y.toFixed(1)}m · Z{' '}
            {telemetry.z.toFixed(1)}m
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {textureSourceMode === 'polyhaven' && polyHavenStatus.loadedCount > 0
              ? `Poly Haven 1K (${polyHavenStatus.loadedCount}/${polyHavenStatus.totalCount})`
              : 'Procedural PBR'}
          </span>
          <span aria-hidden="true">·</span>
          <span>{telemetry.drawCalls} calls</span>
          <span aria-hidden="true">·</span>
          <span>{telemetry.fps} fps</span>
        </div>
      </header>

      {/* Graceful WebGL Context Loss Fallback */}
      {contextLost && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#0e1116]/95 p-6 text-center">
          <div className="max-w-sm rounded-xl border border-white/12 bg-[#161b22] p-6">
            <h2 className="text-base font-semibold text-white">
              WebGL Context Suspended
            </h2>
            <p className="mt-2 text-xs text-slate-400">
              The browser reclaimed the 3D graphics context. Reload or wait a
              moment for automatic restoration.
            </p>
          </div>
        </div>
      )}

      {/* Unified Collapsible Bottom Control Dock */}
      <ControlDock
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed((c) => !c)}
        renderMode={renderMode}
        onRenderModeChange={handleRenderModeChange}
        cameraMode={cameraMode}
        onCameraModeChange={handleCameraModeChange}
        timeOfDay={timeOfDay}
        onTimeOfDayChange={handleTimeOfDayChange}
        shutterState={shutterState}
        onShutterStateChange={handleShutterStateChange}
        potteryCartState={potteryCartState}
        onPotteryCartStateChange={handlePotteryCartStateChange}
        innCutaway={innCutaway}
        onInnCutawayChange={handleInnCutawayChange}
        room101DoorOpen={room101DoorOpen}
        onRoom101DoorChange={handleRoom101DoorChange}
        onBlastHorn={handleBlastHorn}
        wetness={wetness}
        onWetnessChange={handleWetnessChange}
        windStrength={windStrength}
        onWindStrengthChange={handleWindStrengthChange}
        riverFlowSpeed={riverFlowSpeed}
        onRiverFlowSpeedChange={handleRiverFlowSpeedChange}
        godRaysEnabled={godRaysEnabled}
        onGodRaysChange={handleGodRaysChange}
        blossomDensity={blossomDensity}
        onBlossomDensityChange={handleBlossomDensityChange}
        flySpeed={flySpeed}
        onFlySpeedChange={handleFlySpeedChange}
        ghostsVisible={ghostsVisible}
        onToggleGhosts={handleToggleGhosts}
        onDropGhostsHere={handleDropGhostsHere}
        showDebugBounds={showDebugBounds}
        onToggleDebugBounds={handleToggleDebugBounds}
        activeBookmarkId={activeBookmarkId}
        onSelectBookmark={handleSelectBookmark}
        auditReport={auditReport}
        onRunAudit={handleRunAudit}
        onJumpToPosition={handleJumpToPosition}
        exportZone={exportZone}
        onExportZoneChange={setExportZone}
        exporting={exporting}
        exportMessage={exportMessage}
        onExportGlb={handleExportGlb}
        onExportAnchorsJson={handleExportAnchorsJson}
        isSoftwareGl={telemetry.isSoftwareGl}
        textureSourceMode={textureSourceMode}
        onTextureSourceModeChange={handleTextureSourceModeChange}
        polyHavenStatus={polyHavenStatus}
        pbrSlots={pbrSlots}
        activeHdriName={activeHdriName}
        pbrStatusMsg={pbrStatusMsg}
        onApplyLocalPbrFiles={handleApplyLocalPbrFiles}
        onLoadLocalHdri={handleLoadLocalHdri}
        onUpdateLocalPbrParams={handleUpdateLocalPbrParams}
        onResetLocalPbrSlot={handleResetLocalPbrSlot}
        onResetLocalHdri={handleResetLocalHdri}
      />
    </main>
  );
}
