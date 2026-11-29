import React, { useState, useRef, useEffect } from 'react';
import {
  Brush,
  ChevronRight,
  Crosshair,
  Eye,
  EyeOff,
  GitFork,
  Link2,
  Lock,
  Magnet,
  Pencil,
  Ruler,
  SlidersHorizontal,
  Star,
  Target,
  Trash2,
  TrendingUp,
  Type,
  Unlock,
  ZoomIn,
} from 'lucide-react';
import { DrawingCategory, DrawingToolId } from '../data/types';
import { DRAWING_GROUPS } from '../drawings/catalog';
import { useTradingStore } from '../store/useTradingStore';

const CATEGORY_ICONS: Record<DrawingCategory, React.ReactNode> = {
  cursors: <Crosshair className="w-4 h-4" />,
  trend: <TrendingUp className="w-4 h-4" />,
  fib: <SlidersHorizontal className="w-4 h-4" />,
  patterns: <GitFork className="w-4 h-4" />,
  forecasting: <Target className="w-4 h-4" />,
  shapes: <Brush className="w-4 h-4" />,
  annotations: <Type className="w-4 h-4" />,
};

export const LeftDrawingToolbar: React.FC = () => {
  const activeTool = useTradingStore((s) => s.activeTool);
  const magnetMode = useTradingStore((s) => s.magnetMode);
  const stayInDrawingMode = useTradingStore((s) => s.stayInDrawingMode);
  const lockAllDrawings = useTradingStore((s) => s.lockAllDrawings);
  const hideDrawings = useTradingStore((s) => s.hideDrawings);
  const hideIndicators = useTradingStore((s) => s.hideIndicators);
  const hidePositions = useTradingStore((s) => s.hidePositions);
  const syncDrawings = useTradingStore((s) => s.syncDrawings);
  const favoriteTools = useTradingStore((s) => s.favoriteTools);
  const showFavoritesBar = useTradingStore((s) => s.showFavoritesBar);

  const setActiveTool = useTradingStore((s) => s.setActiveTool);
  const cycleMagnetMode = useTradingStore((s) => s.cycleMagnetMode);
  const toggleStayInDrawingMode = useTradingStore((s) => s.toggleStayInDrawingMode);
  const toggleLockAllDrawings = useTradingStore((s) => s.toggleLockAllDrawings);
  const setVisibilityFlags = useTradingStore((s) => s.setVisibilityFlags);
  const toggleSyncFlag = useTradingStore((s) => s.toggleSyncFlag);
  const toggleFavoriteTool = useTradingStore((s) => s.toggleFavoriteTool);
  const setShowFavoritesBar = useTradingStore((s) => s.setShowFavoritesBar);
  const removeAllDrawings = useTradingStore((s) => s.removeAllDrawings);
  const removeAllIndicators = useTradingStore((s) => s.removeAllIndicators);

  // Track last used tool per category so clicking main icon activates it immediately
  const [lastToolByCat, setLastToolByCat] = useState<Record<DrawingCategory, DrawingToolId>>({
    cursors: 'crosshair',
    trend: 'trend_line',
    fib: 'fib_retracement',
    patterns: 'xabcd_pattern',
    forecasting: 'long_position',
    shapes: 'rectangle',
    annotations: 'text',
  });

  const [openFlyout, setOpenFlyout] = useState<DrawingCategory | 'visibility' | 'trash' | null>(null);
  const [flyoutTop, setFlyoutTop] = useState(50);
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenFlyout(null);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const selectToolFromFlyout = (cat: DrawingCategory, toolId: DrawingToolId) => {
    setLastToolByCat((prev) => ({ ...prev, [cat]: toolId }));
    setActiveTool(toolId);
    setOpenFlyout(null);
  };

  const openMenuAt = (key: DrawingCategory | 'visibility' | 'trash', e: React.MouseEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setFlyoutTop(Math.min(window.innerHeight - 300, Math.max(46, rect.top)));
    setOpenFlyout((prev) => (prev === key ? null : key));
  };

  const anyHidden = hideDrawings || hideIndicators || hidePositions;

  return (
    <aside
      ref={barRef}
      aria-label="Drawing Tools"
      className="w-[42px] sm:w-[48px] shrink-0 bg-[#131722] flex flex-col items-center py-1.5 gap-1 select-none z-20 overflow-y-auto no-scrollbar"
    >
      {/* Categories 1–7 */}
      {DRAWING_GROUPS.map((group) => {
        const isGroupActive = group.tools.some((t) => t.id === activeTool);
        const currentToolId = lastToolByCat[group.category];
        const currentDef = group.tools.find((t) => t.id === currentToolId) ?? group.tools[0];

        return (
          <div key={group.category} className="relative group/cat w-full flex items-center justify-center px-1">
            <button
              type="button"
              onClick={() => setActiveTool(currentDef.id)}
              title={`${group.label}: ${currentDef.label}`}
              aria-label={group.label}
              className={`w-9 h-9 rounded-md flex items-center justify-center transition-colors ${
                isGroupActive
                  ? 'text-[#2962FF] bg-[#2962FF]/15'
                  : 'text-[#D1D4DC] hover:bg-[#2A2E39] hover:text-white'
              }`}
            >
              {CATEGORY_ICONS[group.category]}
            </button>
            <button
              type="button"
              onClick={(e) => openMenuAt(group.category, e)}
              aria-label={`Open ${group.label} menu`}
              className="absolute right-0.5 top-1/2 -translate-y-1/2 w-2.5 h-6 flex items-center justify-center text-[#787B86] opacity-70 group-hover/cat:opacity-100 hover:text-[#F0F3FA] transition-opacity"
            >
              <ChevronRight className="w-2.5 h-2.5" />
            </button>
          </div>
        );
      })}

      <div className="w-6 h-px bg-[#2A2E39] my-1 shrink-0" />

      {/* Category 8: Utilities */}
      {/* Measure (Ruler) */}
      <button
        type="button"
        onClick={() => setActiveTool('measure')}
        title="Measure / Ruler (Shift+Click)"
        aria-label="Measure Ruler"
        className={`w-8 h-8 rounded flex items-center justify-center shrink-0 transition-colors ${
          activeTool === 'measure'
            ? 'bg-[#2962FF]/20 text-[#2962FF]'
            : 'text-[#D1D4DC] hover:bg-[#2A2E39]'
        }`}
      >
        <Ruler className="w-4 h-4" />
      </button>

      {/* Zoom In */}
      <button
        type="button"
        onClick={() => setActiveTool('zoom_in')}
        title="Zoom In"
        aria-label="Zoom In"
        className={`w-8 h-8 rounded flex items-center justify-center shrink-0 transition-colors ${
          activeTool === 'zoom_in'
            ? 'bg-[#2962FF]/20 text-[#2962FF]'
            : 'text-[#D1D4DC] hover:bg-[#2A2E39]'
        }`}
      >
        <ZoomIn className="w-4 h-4" />
      </button>

      <div className="w-6 h-px bg-[#2A2E39] my-1 shrink-0" />

      {/* Magnet Mode (Off / Weak / Strong) */}
      <button
        type="button"
        onClick={cycleMagnetMode}
        title={`Magnet Mode: ${magnetMode.toUpperCase()} (Click to cycle Off / Weak / Strong)`}
        aria-label={`Magnet Mode ${magnetMode}`}
        className={`relative w-8 h-8 rounded flex items-center justify-center shrink-0 transition-colors ${
          magnetMode !== 'off'
            ? 'bg-[#2962FF]/20 text-[#2962FF]'
            : 'text-[#D1D4DC] hover:bg-[#2A2E39]'
        }`}
      >
        <Magnet className="w-4 h-4" />
        {magnetMode === 'strong' && (
          <span className="absolute bottom-0.5 right-0.5 text-[8px] font-bold text-[#2962FF]">S</span>
        )}
        {magnetMode === 'weak' && (
          <span className="absolute bottom-0.5 right-0.5 text-[8px] font-bold text-[#2962FF]">W</span>
        )}
      </button>

      {/* Stay in Drawing Mode */}
      <button
        type="button"
        onClick={toggleStayInDrawingMode}
        title="Stay in Drawing Mode"
        aria-label="Stay in Drawing Mode"
        className={`w-8 h-8 rounded flex items-center justify-center shrink-0 transition-colors ${
          stayInDrawingMode
            ? 'bg-[#2962FF]/20 text-[#2962FF]'
            : 'text-[#D1D4DC] hover:bg-[#2A2E39]'
        }`}
      >
        <Pencil className="w-4 h-4" />
      </button>

      {/* Lock All Drawings */}
      <button
        type="button"
        onClick={toggleLockAllDrawings}
        title="Lock All Drawing Tools"
        aria-label="Lock All Drawings"
        className={`w-8 h-8 rounded flex items-center justify-center shrink-0 transition-colors ${
          lockAllDrawings
            ? 'bg-[#2962FF]/20 text-[#2962FF]'
            : 'text-[#D1D4DC] hover:bg-[#2A2E39]'
        }`}
      >
        {lockAllDrawings ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
      </button>

      {/* Visibility Menu */}
      <button
        type="button"
        onClick={(e) => openMenuAt('visibility', e)}
        title="Hide Drawings / Indicators / Positions"
        aria-label="Visibility Options"
        className={`w-8 h-8 rounded flex items-center justify-center shrink-0 transition-colors ${
          anyHidden ? 'bg-[#2962FF]/20 text-[#2962FF]' : 'text-[#D1D4DC] hover:bg-[#2A2E39]'
        }`}
      >
        {anyHidden ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
      </button>

      {/* Sync Drawings Across Layouts */}
      <button
        type="button"
        onClick={() => toggleSyncFlag('syncDrawings')}
        title="Sync Drawings Across Layouts"
        aria-label="Sync Drawings"
        className={`w-8 h-8 rounded flex items-center justify-center shrink-0 transition-colors ${
          syncDrawings ? 'bg-[#2962FF]/20 text-[#2962FF]' : 'text-[#D1D4DC] hover:bg-[#2A2E39]'
        }`}
      >
        <Link2 className="w-4 h-4" />
      </button>

      {/* Trash Menu */}
      <button
        type="button"
        onClick={(e) => openMenuAt('trash', e)}
        title="Remove Drawings / Indicators"
        aria-label="Remove Objects Menu"
        className="w-8 h-8 rounded flex items-center justify-center shrink-0 text-[#D1D4DC] hover:bg-[#2A2E39] hover:text-[#EF5350] transition-colors"
      >
        <Trash2 className="w-4 h-4" />
      </button>

      {/* Favorites Floating Bar Toggle */}
      <div className="mt-auto pt-2">
        <button
          type="button"
          onClick={() => setShowFavoritesBar(!showFavoritesBar)}
          title="Toggle Floating Favorites Drawing Toolbar"
          aria-label="Toggle Favorites Toolbar"
          className={`w-8 h-8 rounded flex items-center justify-center transition-colors ${
            showFavoritesBar ? 'text-[#FBC02D] bg-[#FBC02D]/10' : 'text-[#787B86] hover:bg-[#2A2E39]'
          }`}
        >
          <Star className={`w-4 h-4 ${showFavoritesBar ? 'fill-[#FBC02D]' : ''}`} />
        </button>
      </div>

      {/* Flyout Submenu Portal-style Fixed Panel */}
      {openFlyout && openFlyout !== 'visibility' && openFlyout !== 'trash' && (
        <div
          style={{ top: flyoutTop, left: 48 }}
          className="fixed w-60 max-h-[380px] overflow-y-auto bg-[#1E222D] border border-[#2A2E39] rounded shadow-2xl py-1 z-50"
        >
          {(() => {
            const grp = DRAWING_GROUPS.find((g) => g.category === openFlyout);
            if (!grp) return null;
            return (
              <>
                <div className="px-3 py-1.5 text-[11px] font-semibold text-[#787B86] border-b border-[#2A2E39]">
                  {grp.label}
                </div>
                {grp.tools.map((tool) => {
                  const isFav = favoriteTools.includes(tool.id);
                  const isActive = activeTool === tool.id;
                  return (
                    <div
                      key={tool.id}
                      className={`flex items-center justify-between px-3 py-1.5 text-xs hover:bg-[#2A2E39] ${
                        isActive ? 'bg-[#2962FF]/15 text-[#2962FF] font-semibold' : 'text-[#D1D4DC]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => selectToolFromFlyout(grp.category, tool.id)}
                        className="flex-1 text-left flex items-center justify-between gap-2"
                      >
                        <span className="truncate">{tool.label}</span>
                        {tool.shortcut && (
                          <span className="text-[10px] font-mono text-[#787B86]">{tool.shortcut}</span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleFavoriteTool(tool.id)}
                        aria-label={`Favorite ${tool.label}`}
                        className="ml-2 p-0.5 text-[#787B86] hover:text-[#FBC02D]"
                      >
                        <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-[#FBC02D] text-[#FBC02D]' : ''}`} />
                      </button>
                    </div>
                  );
                })}
              </>
            );
          })()}
        </div>
      )}

      {/* Visibility Flyout */}
      {openFlyout === 'visibility' && (
        <div
          style={{ top: flyoutTop, left: 48 }}
          className="fixed w-52 bg-[#1E222D] border border-[#2A2E39] rounded shadow-2xl py-1 z-50 text-xs"
        >
          <button
            type="button"
            onClick={() => {
              setVisibilityFlags({ hideDrawings: !hideDrawings });
              setOpenFlyout(null);
            }}
            className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#2A2E39] text-[#D1D4DC]"
          >
            <span>Hide Drawings</span>
            <span className="text-[10px] font-mono text-[#787B86]">{hideDrawings ? 'ON' : 'OFF'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setVisibilityFlags({ hideIndicators: !hideIndicators });
              setOpenFlyout(null);
            }}
            className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#2A2E39] text-[#D1D4DC]"
          >
            <span>Hide Indicators</span>
            <span className="text-[10px] font-mono text-[#787B86]">{hideIndicators ? 'ON' : 'OFF'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setVisibilityFlags({ hidePositions: !hidePositions });
              setOpenFlyout(null);
            }}
            className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#2A2E39] text-[#D1D4DC]"
          >
            <span>Hide Positions & Orders</span>
            <span className="text-[10px] font-mono text-[#787B86]">{hidePositions ? 'ON' : 'OFF'}</span>
          </button>
          <div className="border-t border-[#2A2E39] my-1" />
          <button
            type="button"
            onClick={() => {
              const hideAll = !anyHidden;
              setVisibilityFlags({ hideDrawings: hideAll, hideIndicators: hideAll, hidePositions: hideAll });
              setOpenFlyout(null);
            }}
            className="w-full text-left px-3 py-1.5 hover:bg-[#2A2E39] text-[#2962FF] font-medium"
          >
            {anyHidden ? 'Show All Layers' : 'Hide All'}
          </button>
        </div>
      )}

      {/* Trash Flyout */}
      {openFlyout === 'trash' && (
        <div
          style={{ top: flyoutTop, left: 48 }}
          className="fixed w-48 bg-[#1E222D] border border-[#2A2E39] rounded shadow-2xl py-1 z-50 text-xs"
        >
          <button
            type="button"
            onClick={() => {
              setOpenFlyout(null);
              useTradingStore.getState().requestConfirm({
                title: 'Remove All Drawings?',
                message: 'This will remove all drawings from the active replay session.',
                confirmLabel: 'Remove Drawings',
                danger: true,
                onConfirm: () => removeAllDrawings(),
              });
            }}
            className="w-full text-left px-3 py-1.5 hover:bg-[#2A2E39] text-[#D1D4DC]"
          >
            Remove All Drawings
          </button>
          <button
            type="button"
            onClick={() => {
              setOpenFlyout(null);
              useTradingStore.getState().requestConfirm({
                title: 'Remove All Indicators?',
                message: 'This will remove all active indicators from the chart.',
                confirmLabel: 'Remove Indicators',
                danger: true,
                onConfirm: () => removeAllIndicators(),
              });
            }}
            className="w-full text-left px-3 py-1.5 hover:bg-[#2A2E39] text-[#D1D4DC]"
          >
            Remove All Indicators
          </button>
          <div className="border-t border-[#2A2E39] my-1" />
          <button
            type="button"
            onClick={() => {
              setOpenFlyout(null);
              useTradingStore.getState().requestConfirm({
                title: 'Remove All Objects?',
                message: 'This will remove all drawings and indicators from the chart.',
                confirmLabel: 'Remove All',
                danger: true,
                onConfirm: () => {
                  removeAllDrawings();
                  removeAllIndicators();
                },
              });
            }}
            className="w-full text-left px-3 py-1.5 hover:bg-[#2A2E39] text-[#EF5350] font-medium"
          >
            Remove All Objects
          </button>
        </div>
      )}
    </aside>
  );
};
