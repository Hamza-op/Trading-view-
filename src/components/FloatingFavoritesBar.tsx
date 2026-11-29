import React, { useState, useRef } from 'react';
import { GripVertical, X } from 'lucide-react';
import { ALL_DRAWING_TOOLS } from '../drawings/catalog';
import { useTradingStore } from '../store/useTradingStore';
import { DrawingToolIcon } from './DrawingToolIcon';

export const FloatingFavoritesBar: React.FC = () => {
  const showFavoritesBar = useTradingStore((s) => s.showFavoritesBar);
  const favoriteTools = useTradingStore((s) => s.favoriteTools);
  const activeTool = useTradingStore((s) => s.activeTool);
  const setActiveTool = useTradingStore((s) => s.setActiveTool);
  const setShowFavoritesBar = useTradingStore((s) => s.setShowFavoritesBar);

  const [pos, setPos] = useState(() => {
    try {
      const raw = localStorage.getItem('quantreplay:favbar_pos:v1');
      if (raw) {
        const parsed = JSON.parse(raw) as { x?: number; y?: number };
        if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
          return { x: parsed.x, y: parsed.y };
        }
      }
    } catch {
      // Ignore storage read errors
    }
    return { x: 64, y: 204 };
  });
  const draggingRef = useRef<{ dx: number; dy: number } | null>(null);

  if (!showFavoritesBar || favoriteTools.length === 0) return null;

  const onPointerDown = (e: React.PointerEvent) => {
    draggingRef.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y };
    let latestPos = pos;
    const onMove = (ev: PointerEvent) => {
      if (!draggingRef.current) return;
      latestPos = {
        x: Math.max(52, Math.min(window.innerWidth - 200, ev.clientX - draggingRef.current.dx)),
        y: Math.max(46, Math.min(window.innerHeight - 54, ev.clientY - draggingRef.current.dy)),
      };
      setPos(latestPos);
    };
    const onUp = () => {
      draggingRef.current = null;
      try {
        localStorage.setItem('quantreplay:favbar_pos:v1', JSON.stringify(latestPos));
      } catch {
        // Ignore storage write errors
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const clampedLeft =
    typeof window !== 'undefined'
      ? Math.max(50, Math.min(pos.x, Math.max(50, window.innerWidth - 220)))
      : pos.x;
  const clampedTop =
    typeof window !== 'undefined'
      ? Math.max(46, Math.min(pos.y, Math.max(46, window.innerHeight - 64)))
      : pos.y;

  return (
    <div
      data-testid="floating-favorites-bar"
      style={{ left: clampedLeft, top: clampedTop }}
      className="fixed z-20 flex items-center gap-0.5 bg-[#1E1E1E] border border-[#2E2E2E] rounded-md shadow-[0_2px_8px_rgba(0,0,0,0.45)] px-1 py-1 select-none max-w-[calc(100vw-68px)] overflow-x-auto no-scrollbar"
    >
      <div
        onPointerDown={onPointerDown}
        title="Drag Favorites Toolbar"
        className="cursor-grab active:cursor-grabbing px-0.5 text-[#787B86] hover:text-[#DBDBDB] shrink-0"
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
            <DrawingToolIcon tool={toolId} className="w-[17px] h-[17px]" />
          </button>
        );
      })}
      <button
        type="button"
        onClick={() => setShowFavoritesBar(false)}
        aria-label="Hide Favorites Toolbar"
        title="Hide Favorites Toolbar"
        className="p-1 text-[#787B86] hover:text-[#DBDBDB] shrink-0"
      >
        <X className="w-3 h-3" />
      </button>
    </div>
  );
};
