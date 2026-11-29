import React, { useState, useRef } from 'react';
import { GripVertical, X } from 'lucide-react';
import { ALL_DRAWING_TOOLS } from '../drawings/catalog';
import { useTradingStore } from '../store/useTradingStore';

export const FloatingFavoritesBar: React.FC = () => {
  const showFavoritesBar = useTradingStore((s) => s.showFavoritesBar);
  const favoriteTools = useTradingStore((s) => s.favoriteTools);
  const activeTool = useTradingStore((s) => s.activeTool);
  const setActiveTool = useTradingStore((s) => s.setActiveTool);
  const setShowFavoritesBar = useTradingStore((s) => s.setShowFavoritesBar);

  const [pos, setPos] = useState({ x: 64, y: 134 });
  const draggingRef = useRef<{ dx: number; dy: number } | null>(null);

  if (!showFavoritesBar || favoriteTools.length === 0) return null;

  const onPointerDown = (e: React.PointerEvent) => {
    draggingRef.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y };
    const onMove = (ev: PointerEvent) => {
      if (!draggingRef.current) return;
      setPos({
        x: Math.max(50, Math.min(window.innerWidth - 220, ev.clientX - draggingRef.current.dx)),
        y: Math.max(46, Math.min(window.innerHeight - 60, ev.clientY - draggingRef.current.dy)),
      });
    };
    const onUp = () => {
      draggingRef.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      style={{ left: pos.x, top: pos.y }}
      className="fixed z-20 hidden md:flex items-center gap-0.5 bg-[#1E222D]/95 border border-[#2A2E39] rounded shadow-xl px-1 py-1 select-none"
    >
      <div
        onPointerDown={onPointerDown}
        title="Drag Favorites Toolbar"
        className="cursor-grab active:cursor-grabbing px-0.5 text-[#787B86] hover:text-[#D1D4DC]"
      >
        <GripVertical className="w-3.5 h-3.5" />
      </div>
      {favoriteTools.map((toolId) => {
        const def = ALL_DRAWING_TOOLS[toolId];
        if (!def) return null;
        const shortLabel = def.label
          .replace('Fixed Range Volume Profile', 'FRVP')
          .replace('Fib Retracement', 'Fib')
          .replace('Horizontal Line', 'H-Line')
          .replace('Trend Line', 'Trend')
          .replace('Long Position', 'Long')
          .replace('Short Position', 'Short')
          .replace('Rectangle (OB / FVG)', 'Rect');
        const active = activeTool === toolId;
        return (
          <button
            key={toolId}
            type="button"
            onClick={() => setActiveTool(toolId)}
            title={def.label}
            className={`px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap transition-colors ${
              active
                ? 'bg-[#2962FF] text-white'
                : 'text-[#D1D4DC] hover:bg-[#2A2E39]'
            }`}
          >
            {shortLabel}
          </button>
        );
      })}
      <button
        type="button"
        onClick={() => setShowFavoritesBar(false)}
        aria-label="Hide Favorites Toolbar"
        className="p-1 text-[#787B86] hover:text-[#D1D4DC]"
      >
        <X className="w-3 h-3" />
      </button>
    </div>
  );
};
