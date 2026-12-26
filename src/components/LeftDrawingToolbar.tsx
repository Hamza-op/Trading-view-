import React, { useState, useRef, useEffect } from 'react';
import { ChevronRight, Star } from 'lucide-react';
import { DrawingCategory, DrawingToolId } from '../data/types';
import { ALL_DRAWING_TOOLS, DRAWING_GROUPS } from '../drawings/catalog';
import { CLASSIC_BLUE_ACCENT, getActiveDrawingAccent } from '../chart/chartThemes';
import { useTradingStore } from '../store/useTradingStore';
import { DrawingToolIcon, TvUtilityIcon } from './DrawingToolIcon';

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
  const replayActive = useTradingStore((s) => s.replayActive);
  const bottomDrawerOpen = useTradingStore((s) => s.bottomDrawerOpen);
  const bottomDrawerHeight = useTradingStore((s) => s.bottomDrawerHeight);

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
  const chartSettings = useTradingStore((s) => s.chartSettings);
  const toggleDrawingColorMode = useTradingStore((s) => s.toggleDrawingColorMode);
  const isClassicBlueMarkings = chartSettings.drawingColorMode === 'classic_blue';
  const activeMarkingAccent = getActiveDrawingAccent(chartSettings);

  const [lastToolByCat, setLastToolByCat] = useState<Record<DrawingCategory, DrawingToolId>>({
    cursors: 'crosshair',
    trend: 'trend_line',
    fib: 'fib_retracement',
    patterns: 'xabcd_pattern',
    forecasting: 'long_position',
    shapes: 'rectangle',
    annotations: 'text',
  });

  useEffect(() => {
    const def = ALL_DRAWING_TOOLS[activeTool];
    if (def && def.id !== 'measure' && def.id !== 'zoom_in') {
      setLastToolByCat((prev) =>
        prev[def.category] === def.id ? prev : { ...prev, [def.category]: def.id }
      );
    }
  }, [activeTool]);

  const [openFlyout, setOpenFlyout] = useState<DrawingCategory | 'visibility' | 'trash' | null>(null);
  const [flyoutTop, setFlyoutTop] = useState(50);
  const [mobileOpen, setMobileOpen] = useState(false);
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onOutside = (e: PointerEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenFlyout(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenFlyout(null);
        setMobileOpen(false);
      }
    };
    const onResize = () => setOpenFlyout(null);
    document.addEventListener('pointerdown', onOutside);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onOutside);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const selectToolFromFlyout = (cat: DrawingCategory, toolId: DrawingToolId) => {
    setLastToolByCat((prev) => ({ ...prev, [cat]: toolId }));
    setActiveTool(toolId);
    setOpenFlyout(null);
    setMobileOpen(false);
  };

  const openMenuAt = (key: DrawingCategory | 'visibility' | 'trash', e: React.MouseEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const estH = Math.min(window.innerHeight * 0.7, 560);
    setFlyoutTop(Math.min(Math.max(46, window.innerHeight - estH - 12), Math.max(46, rect.top)));
    setOpenFlyout((prev) => (prev === key ? null : key));
  };

  const anyHidden = hideDrawings || hideIndicators || hidePositions;

  const toolBtn = (active: boolean) =>
    `w-[38px] h-[38px] rounded flex items-center justify-center shrink-0 transition-colors ${
      active
        ? 'text-[#2962FF] bg-[#2E2E2E]/75'
        : 'text-[#DBDBDB] hover:bg-[#2E2E2E] hover:text-[#F2F2F2]'
    }`;

  // Clear BottomDrawer (38px) + ChartBottomStrip (38px) + Time Axis (28px) + TV attribution logo (~42px + gap)
  const mobileFabBottom =
    (bottomDrawerOpen ? bottomDrawerHeight + 154 : 154) + (replayActive ? 86 : 0);

  return (
    <>
      {/* Mobile Drawing Tools Floating Toggle Pill (gives chart 100% width on phones without covering bottom strip or TV logo!) */}
      <button
        type="button"
        data-testid="mobile-draw-tools-toggle"
        onClick={() => setMobileOpen((v) => !v)}
        style={{ bottom: mobileFabBottom }}
        aria-label={mobileOpen ? 'Close Drawing Tools' : 'Open Drawing Tools'}
        title="Drawing Tools"
        className={`md:hidden fixed left-2 z-[26] h-8 px-2.5 rounded-full border shadow-lg flex items-center gap-1.5 text-[12px] font-medium transition-colors ${
          mobileOpen || activeTool !== 'crosshair'
            ? 'bg-[#2962FF] border-[#2962FF] text-white'
            : 'bg-[#1E1E1E]/95 border-[#363A45] text-[#DBDBDB]'
        }`}
      >
        <DrawingToolIcon tool={activeTool} className="w-4 h-4" />
        <span className="max-w-[90px] truncate">
          {mobileOpen ? 'Done' : activeTool === 'crosshair' ? 'Draw' : ALL_DRAWING_TOOLS[activeTool]?.label ?? 'Draw'}
        </span>
      </button>

      {mobileOpen && (
        <div
          onClick={() => {
            setOpenFlyout(null);
            setMobileOpen(false);
          }}
          className="md:hidden fixed inset-0 bg-black/45 z-[25]"
        />
      )}

      <aside
        ref={barRef}
        aria-label="Drawing Tools"
        className={`${
          mobileOpen ? 'flex fixed left-0 top-[44px] bottom-0 z-30 shadow-2xl border-r border-[#2E2E2E]' : 'hidden'
        } md:flex md:static md:shadow-none md:border-r-0 w-[52px] shrink-0 bg-[#0F0F0F] flex-col items-center py-1.5 gap-0.5 select-none md:z-20 overflow-y-auto no-scrollbar pb-[env(safe-area-inset-bottom)]`}
      >
      {/* Categories 1–7 */}
      {DRAWING_GROUPS.map((group) => {
        const isGroupActive = group.tools.some((t) => t.id === activeTool);
        const currentToolId = lastToolByCat[group.category];
        const currentDef = group.tools.find((t) => t.id === currentToolId) ?? group.tools[0];

        return (
          <div key={group.category} className="relative group/cat w-full flex items-center justify-center">
            <button
              type="button"
              onClick={() => {
                setActiveTool(currentDef.id);
                setMobileOpen(false);
              }}
              onDoubleClick={(e) => openMenuAt(group.category, e)}
              title={`${currentDef.label}${currentDef.shortcut ? ` (${currentDef.shortcut})` : ''} · Double-click for more tools`}
              aria-label={group.label}
              className={toolBtn(isGroupActive)}
            >
              <DrawingToolIcon tool={currentDef.id} className="w-[25px] h-[25px]" />
            </button>
            <button
              type="button"
              onClick={(e) => openMenuAt(group.category, e)}
              aria-label={`Open ${group.label} menu`}
              className={`absolute right-0 top-1/2 -translate-y-1/2 w-3.5 md:w-3 h-9 flex items-center justify-center rounded-l text-[#9598A1] hover:bg-[#2E2E2E] hover:text-[#F2F2F2] transition-opacity ${
                openFlyout === group.category
                  ? 'opacity-100 bg-[#2E2E2E]'
                  : 'opacity-80 md:opacity-0 md:group-hover/cat:opacity-100 [@media(hover:none)]:opacity-85'
              }`}
            >
              <ChevronRight className="w-2.5 h-2.5" strokeWidth={2} />
            </button>
          </div>
        );
      })}

      <div className="w-6 h-px bg-[#2E2E2E] my-1.5 shrink-0" />

      {/* Measure */}
      <button
        type="button"
        onClick={() => setActiveTool(activeTool === 'measure' ? 'crosshair' : 'measure')}
        title="Measure (Shift+Click)"
        aria-label="Measure Ruler"
        className={toolBtn(activeTool === 'measure')}
      >
        <DrawingToolIcon tool="measure" className="w-[25px] h-[25px]" />
      </button>

      {/* Zoom In */}
      <button
        type="button"
        onClick={() => setActiveTool(activeTool === 'zoom_in' ? 'crosshair' : 'zoom_in')}
        title="Zoom In"
        aria-label="Zoom In"
        className={toolBtn(activeTool === 'zoom_in')}
      >
        <DrawingToolIcon tool="zoom_in" className="w-[25px] h-[25px]" />
      </button>

      <div className="w-6 h-px bg-[#2E2E2E] my-1.5 shrink-0" />

      {/* Magnet Mode */}
      <button
        type="button"
        onClick={cycleMagnetMode}
        title={`Magnet Mode: ${magnetMode.toUpperCase()} (Hold Ctrl/Cmd while drawing)`}
        aria-label={`Magnet Mode ${magnetMode}`}
        className={`relative ${toolBtn(magnetMode !== 'off')}`}
      >
        <TvUtilityIcon name="magnet" className="w-[25px] h-[25px]" />
        {magnetMode === 'strong' && (
          <span className="absolute bottom-1 right-1 text-[8px] font-semibold text-[#2962FF] leading-none">
            S
          </span>
        )}
        {magnetMode === 'weak' && (
          <span className="absolute bottom-1 right-1 text-[8px] font-semibold text-[#2962FF] leading-none">
            W
          </span>
        )}
      </button>

      {/* Stay in Drawing Mode */}
      <button
        type="button"
        onClick={toggleStayInDrawingMode}
        title="Stay in Drawing Mode"
        aria-label="Stay in Drawing Mode"
        className={toolBtn(stayInDrawingMode)}
      >
        <TvUtilityIcon name="stay_draw" className="w-[25px] h-[25px]" />
      </button>

      {/* Lock All Drawings */}
      <button
        type="button"
        onClick={toggleLockAllDrawings}
        title="Lock All Drawing Tools"
        aria-label="Lock All Drawings"
        className={toolBtn(lockAllDrawings)}
      >
        <TvUtilityIcon name={lockAllDrawings ? 'lock' : 'unlock'} className="w-[25px] h-[25px]" />
      </button>

      {/* Visibility Menu */}
      <button
        type="button"
        onClick={(e) => openMenuAt('visibility', e)}
        title="Hide drawings, indicators, or positions"
        aria-label="Visibility Options"
        className={toolBtn(anyHidden || openFlyout === 'visibility')}
      >
        <TvUtilityIcon name={anyHidden ? 'eye_off' : 'eye'} className="w-[25px] h-[25px]" />
      </button>

      {/* Sync Drawings */}
      <button
        type="button"
        onClick={() => toggleSyncFlag('syncDrawings')}
        title="Sync drawings across layouts"
        aria-label="Sync Drawings"
        className={toolBtn(syncDrawings)}
      >
        <TvUtilityIcon name="sync" className="w-[25px] h-[25px]" />
      </button>

      {/* 1-Click Marking Color Switch (Theme Accent <-> Classic Blue) */}
      <button
        type="button"
        data-testid="toolbar-marking-color-toggle"
        onClick={toggleDrawingColorMode}
        title={
          isClassicBlueMarkings
            ? `Markings: Classic Blue (${CLASSIC_BLUE_ACCENT}) — Click to switch to Theme Color`
            : `Markings: Theme Color (${activeMarkingAccent.toUpperCase()}) — Click to switch to Classic Blue`
        }
        aria-label="Toggle marking color between Theme Color and Classic Blue"
        className="w-[38px] h-[38px] rounded flex flex-col items-center justify-center gap-0.5 shrink-0 text-[#DBDBDB] hover:bg-[#2E2E2E] transition-colors"
      >
        <span
          className="w-[16px] h-[16px] rounded-full border border-white/25 shadow-sm flex items-center justify-center"
          style={{ backgroundColor: activeMarkingAccent }}
        />
        <span className="text-[8px] font-semibold tracking-tight leading-none text-[#9598A1]">
          {isClassicBlueMarkings ? 'BLUE' : 'THEME'}
        </span>
      </button>

      {/* Trash Menu */}
      <button
        type="button"
        onClick={(e) => openMenuAt('trash', e)}
        title="Remove objects"
        aria-label="Remove Objects Menu"
        className={`w-[38px] h-[38px] rounded flex items-center justify-center shrink-0 transition-colors ${
          openFlyout === 'trash'
            ? 'bg-[#2E2E2E] text-[#F2F2F2]'
            : 'text-[#DBDBDB] hover:bg-[#2E2E2E] hover:text-[#F2F2F2]'
        }`}
      >
        <TvUtilityIcon name="trash" className="w-[25px] h-[25px]" />
      </button>

      {/* Favorites Floating Bar Toggle */}
      <div className="mt-auto pt-1.5 border-t border-[#2E2E2E] w-full flex justify-center">
        <button
          type="button"
          onClick={() => setShowFavoritesBar(!showFavoritesBar)}
          title="Favorites drawing toolbar"
          aria-label="Toggle Favorites Toolbar"
          className={`w-[38px] h-[38px] rounded flex items-center justify-center transition-colors ${
            showFavoritesBar ? 'text-[#F7A600] hover:bg-[#2E2E2E]' : 'text-[#9598A1] hover:bg-[#2E2E2E] hover:text-[#DBDBDB]'
          }`}
        >
          <Star className={`w-[18px] h-[18px] ${showFavoritesBar ? 'fill-[#F7A600]' : ''}`} strokeWidth={1.5} />
        </button>
      </div>

      {/* Drawing Group Flyout */}
      {openFlyout && openFlyout !== 'visibility' && openFlyout !== 'trash' && (
        <div
          style={{ top: flyoutTop, left: 54 }}
          className="tv-menu fixed w-64 max-w-[calc(100vw-60px)] max-h-[70dvh] overflow-y-auto z-50"
        >
          {(() => {
            const grp = DRAWING_GROUPS.find((g) => g.category === openFlyout);
            if (!grp) return null;
            return (
              <>
                <div className="px-4 py-1.5 text-[11px] text-[#9598A1]">{grp.label}</div>
                {grp.tools.map((tool, idx) => {
                  const prevSection = idx > 0 ? grp.tools[idx - 1].section : undefined;
                  const showSectionHeader = Boolean(tool.section && tool.section !== prevSection);
                  const isFirstSection = idx === 0;
                  const isFav = favoriteTools.includes(tool.id);
                  const isActive = activeTool === tool.id;
                  return (
                    <React.Fragment key={tool.id}>
                      {showSectionHeader && (
                        <div
                          className={`text-[10px] uppercase tracking-wider text-[#9598A1] px-3.5 pt-2 pb-1 ${
                            isFirstSection ? '' : 'border-t border-[#2E2E2E] mt-1'
                          }`}
                        >
                          {tool.section}
                        </div>
                      )}
                      <div
                        className={`tv-menu-item group !h-[34px] !px-3.5 text-[13px] ${
                          isActive ? 'text-[#2962FF]' : 'text-[#DBDBDB]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => selectToolFromFlyout(grp.category, tool.id)}
                          className="flex-1 text-left flex items-center justify-between gap-2 min-w-0 h-full"
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <DrawingToolIcon tool={tool.id} className="w-[22px] h-[22px] shrink-0" />
                            <span className="truncate">{tool.label}</span>
                          </span>
                          {tool.shortcut && (
                            <span className="text-[11px] text-[#9598A1] shrink-0">{tool.shortcut}</span>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleFavoriteTool(tool.id)}
                          aria-label={`Favorite ${tool.label}`}
                          className={`p-1 sm:p-0.5 shrink-0 ${
                            isFav
                              ? 'text-[#F7A600]'
                              : 'text-[#9598A1] opacity-70 sm:opacity-0 sm:group-hover:opacity-100 hover:text-[#DBDBDB]'
                          }`}
                        >
                          <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-[#F7A600]' : ''}`} strokeWidth={1.5} />
                        </button>
                      </div>
                    </React.Fragment>
                  );
                })}
              </>
            );
          })()}
        </div>
      )}

      {/* Visibility Flyout */}
      {openFlyout === 'visibility' && (
        <div style={{ top: flyoutTop, left: 54 }} className="tv-menu fixed w-56 z-50 text-[13px]">
          <button
            type="button"
            onClick={() => {
              setVisibilityFlags({ hideDrawings: !hideDrawings });
              setOpenFlyout(null);
            }}
            className="tv-menu-item justify-between"
          >
            <span>Hide drawings</span>
            <span className="text-[11px] text-[#9598A1]">{hideDrawings ? 'On' : 'Off'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setVisibilityFlags({ hideIndicators: !hideIndicators });
              setOpenFlyout(null);
            }}
            className="tv-menu-item justify-between"
          >
            <span>Hide indicators</span>
            <span className="text-[11px] text-[#9598A1]">{hideIndicators ? 'On' : 'Off'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setVisibilityFlags({ hidePositions: !hidePositions });
              setOpenFlyout(null);
            }}
            className="tv-menu-item justify-between"
          >
            <span>Hide positions &amp; orders</span>
            <span className="text-[11px] text-[#9598A1]">{hidePositions ? 'On' : 'Off'}</span>
          </button>
          <div className="h-px bg-[#2E2E2E] my-1" />
          <button
            type="button"
            onClick={() => {
              const hideAll = !anyHidden;
              setVisibilityFlags({ hideDrawings: hideAll, hideIndicators: hideAll, hidePositions: hideAll });
              setOpenFlyout(null);
            }}
            className="tv-menu-item text-[#2962FF]"
          >
            {anyHidden ? 'Show all layers' : 'Hide all'}
          </button>
        </div>
      )}

      {/* Trash Flyout */}
      {openFlyout === 'trash' && (
        <div style={{ top: flyoutTop, left: 54 }} className="tv-menu fixed w-52 z-50 text-[13px]">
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
            className="tv-menu-item"
          >
            Remove drawings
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
            className="tv-menu-item"
          >
            Remove indicators
          </button>
          <div className="h-px bg-[#2E2E2E] my-1" />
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
            className="tv-menu-item text-[#F23645]"
          >
            Remove drawings &amp; indicators
          </button>
        </div>
      )}
    </aside>
    </>
  );
};
