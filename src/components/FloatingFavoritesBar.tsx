import React, { useState, useRef, useEffect } from 'react';
import { GripVertical, X } from 'lucide-react';
import { ALL_DRAWING_TOOLS } from '../drawings/catalog';
import { useTradingStore } from '../store/useTradingStore';
import { DrawingToolIcon } from './DrawingToolIcon';

export const FloatingFavoritesBar: React.FC = () => {
  const showFavoritesBar = useTradingStore((s) => s.showFavoritesBar);
  const favoriteTools = useTradingStore((s) => s.favoriteTools);
  const activeTool = useTradingStore((s) => s.activeTool);
  const pos = useTradingStore((s) => s.favoritesBarPos);
  const setActiveTool = useTradingStore((s) => s.setActiveTool);
  const setShowFavoritesBar = useTradingStore((s) => s.setShowFavoritesBar);
  const setFavoritesBarPos = useTradingStore((s) => s.setFavoritesBarPos);

  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const [viewport, setViewport] = useState<{ w: number; h: number }>(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 720,
  }));
  const barRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef<{ dx: number; dy: number } | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      dragCleanupRef.current?.();
    };
  }, []);

  if (!showFavoritesBar || favoriteTools.length === 0) return null;

  const currentPos = dragPos ?? pos;

  const clampToViewport = (next: { x: number; y: number }) => {
    const rect = barRef.current?.getBoundingClientRect();
    const barW = Math.min(rect?.width ?? 220, Math.max(120, viewport.w - 60));
    const barH = rect?.height ?? 42;
    return {
      x: Math.max(50, Math.min(Math.max(50, viewport.w - barW - 8), next.x)),
      y: Math.max(46, Math.min(Math.max(46, viewport.h - barH - 8), next.y)),
    };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    dragCleanupRef.current?.();
    draggingRef.current = { dx: e.clientX - currentPos.x, dy: e.clientY - currentPos.y };
    let latestPos = clampToViewport(currentPos);
    const onMove = (ev: PointerEvent) => {
      if (!draggingRef.current) return;
      latestPos = clampToViewport({
        x: ev.clientX - draggingRef.current.dx,
        y: ev.clientY - draggingRef.current.dy,
      });
      setDragPos(latestPos);
    };
    const cleanup = () => {
      if (!draggingRef.current) return;
      draggingRef.current = null;
      setDragPos(null);
      setFavoritesBarPos(latestPos);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
      dragCleanupRef.current = null;
    };
    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
  };

  const clamped = clampToViewport(currentPos);

  return (
    <div
      ref={barRef}
      data-testid="floating-favorites-bar"
      style={{ left: clamped.x, top: clamped.y }}
      className="fixed z-20 flex items-center gap-0.5 bg-[#1E1E1E] border border-[#2E2E2E] rounded-md shadow-[0_2px_8px_rgba(0,0,0,0.45)] px-1 py-1 select-none max-w-[calc(100vw-68px)] overflow-x-auto no-scrollbar"
    >
      <div
        onPointerDown={onPointerDown}
        title="Drag Favorites Toolbar"
        className="cursor-grab active:cursor-grabbing touch-none px-0.5 text-[#9598A1] hover:text-[#DBDBDB] shrink-0"
      >
        <GripVertical className="w-3.5 h-3.5" />
      </div>
      {favoriteTools.map((toolId) => {
        const def = ALL_DRAWING_TOOLS[toolId];
        if (!def) return null;
        const active = activeTool === toolId;
        return (
          <button
            key={toolId}
            type="button"
            onClick={() => setActiveTool(toolId)}
            title={`${def.label}${def.shortcut ? ` (${def.shortcut})` : ''}`}
            aria-label={def.label}
            className={`w-8 h-8 rounded flex items-center justify-center shrink-0 transition-colors ${
              active
                ? 'text-[#2962FF] bg-[#2E2E2E]'
                : 'text-[#DBDBDB] hover:bg-[#2E2E2E] hover:text-[#F2F2F2]'
            }`}
          >
            <DrawingToolIcon tool={toolId} className="w-[22px] h-[22px]" />
          </button>
        );
      })}
      <button
        type="button"
        onClick={() => setShowFavoritesBar(false)}
        aria-label="Hide Favorites Toolbar"
        title="Hide Favorites Toolbar"
        className="p-1 text-[#9598A1] hover:text-[#DBDBDB] shrink-0"
      >
        <X className="w-3 h-3" />
      </button>
    </div>
  );
};
