import { useEffect, useRef } from 'react';
import { WorldEngine } from '../engine/WorldEngine';
import type { EngineTelemetry } from '../types/world';

interface ViewportCanvasProps {
  onEngineReady: (engine: WorldEngine | null) => void;
  onTelemetry: (telemetry: EngineTelemetry) => void;
  onGhostVisibilityChange: (visible: boolean) => void;
  onToggleHudHotkey: () => void;
  onContextLostChange: (lost: boolean) => void;
  onAssetStateChange?: () => void;
}

/**
 * Isolated full-bleed WebGL canvas host.
 * Mounts WorldEngine strictly once and routes React callbacks via refs so UI updates
 * never tear down WebGL context or reset camera coordinates.
 */
export function ViewportCanvas({
  onEngineReady,
  onTelemetry,
  onGhostVisibilityChange,
  onToggleHudHotkey,
  onContextLostChange,
  onAssetStateChange,
}: ViewportCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const callbacksRef = useRef({
    onEngineReady,
    onTelemetry,
    onGhostVisibilityChange,
    onToggleHudHotkey,
    onContextLostChange,
    onAssetStateChange,
  });

  callbacksRef.current = {
    onEngineReady,
    onTelemetry,
    onGhostVisibilityChange,
    onToggleHudHotkey,
    onContextLostChange,
    onAssetStateChange,
  };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const engine = new WorldEngine(container, {
      onTelemetry: (t) => callbacksRef.current.onTelemetry(t),
      onGhostVisibilityChange: (v) =>
        callbacksRef.current.onGhostVisibilityChange(v),
      onToggleHudHotkey: () => callbacksRef.current.onToggleHudHotkey(),
      onContextLostChange: (lost) =>
        callbacksRef.current.onContextLostChange(lost),
      onAssetStateChange: () => callbacksRef.current.onAssetStateChange?.(),
    });

    callbacksRef.current.onEngineReady(engine);

    return () => {
      callbacksRef.current.onEngineReady(null);
      engine.dispose();
    };
  }, []);

  return (
    <div
      ref={mountRef}
      className="fixed inset-0 w-screen h-screen overflow-hidden bg-[#141920]"
      aria-label="3D viewport for A Very Polite City"
    />
  );
}
