import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpToLine,
  Bookmark,
  Clock,
  Copy,
  GripVertical,
  Lock,
  PaintBucket,
  Pencil,
  PlayCircle,
  Settings,
  Trash2,
  Unlock,
} from 'lucide-react';
import { DrawingStyle } from '../data/types';
import { TIMEFRAMES } from '../data/instruments';
import { cloneDrawingStyle } from '../drawings/catalog';
import { normalizeHexColor } from '../drawings/math';
import { useTradingStore } from '../store/useTradingStore';

const SWATCHES = [
  '#2962FF',
  '#089981',
  '#F23645',
  '#FBC02D',
  '#FF9800',
  '#AB47BC',
  '#26C6DA',
  '#DBDBDB',
  '#9598A1',
  '#FFFFFF',
];

export const FloatingPropertiesBar: React.FC = () => {
  const selectedDrawingId = useTradingStore((s) => s.selectedDrawingId);
  const selectedDrawingIds = useTradingStore((s) => s.selectedDrawingIds);
  const drawings = useTradingStore((s) => s.drawings);
  const drawingTemplates = useTradingStore((s) => s.drawingTemplates);
  const panes = useTradingStore((s) => s.panes);
  const activePaneId = useTradingStore((s) => s.activePaneId);
  const replayActive = useTradingStore((s) => s.replayActive);
  const bottomDrawerOpen = useTradingStore((s) => s.bottomDrawerOpen);
  const bottomDrawerHeight = useTradingStore((s) => s.bottomDrawerHeight);

  const updateDrawing = useTradingStore((s) => s.updateDrawing);
  const updateDrawings = useTradingStore((s) => s.updateDrawings);
  const deleteDrawing = useTradingStore((s) => s.deleteDrawing);
  const deleteDrawings = useTradingStore((s) => s.deleteDrawings);
  const duplicateDrawing = useTradingStore((s) => s.duplicateDrawing);
  const duplicateDrawings = useTradingStore((s) => s.duplicateDrawings);
  const bringDrawingToFront = useTradingStore((s) => s.bringDrawingToFront);
  const sendDrawingToBack = useTradingStore((s) => s.sendDrawingToBack);
  const saveDrawingTemplate = useTradingStore((s) => s.saveDrawingTemplate);
  const setEditingDrawingSettingsId = useTradingStore((s) => s.setEditingDrawingSettingsId);
  const placeOrder = useTradingStore((s) => s.placeOrder);

  const [popover, setPopover] = useState<null | 'stroke' | 'fill' | 'templates' | 'mtf'>(null);
  const [templateName, setTemplateName] = useState('');
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setPopover(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPopover(null);
    };
    const onResize = () => {
      setPos((prev) => {
        if (!prev) return prev;
        const rect = barRef.current?.getBoundingClientRect();
        const w = rect?.width ?? 480;
        const h = rect?.height ?? 44;
        return {
          x: Math.max(8, Math.min(Math.max(8, window.innerWidth - w - 8), prev.x)),
          y: Math.max(44, Math.min(Math.max(44, window.innerHeight - h - 12), prev.y)),
        };
      });
    };
    document.addEventListener('mousedown', onDocDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      dragCleanupRef.current?.();
    };
  }, []);

  const effectiveSelectedIds =
    selectedDrawingIds.length > 0
      ? selectedDrawingIds
      : selectedDrawingId
      ? [selectedDrawingId]
      : [];

  const selectedDrawings = effectiveSelectedIds
    .map((id) => drawings.find((d) => d.id === id))
    .filter((d): d is NonNullable<typeof d> => Boolean(d));

  if (selectedDrawings.length === 0) return null;

  const isMulti = selectedDrawings.length > 1;
  const drawing = selectedDrawings[selectedDrawings.length - 1];
  const targetIds = selectedDrawings.map((d) => d.id);

  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];
  const isPositionTool = !isMulti && (drawing.tool === 'long_position' || drawing.tool === 'short_position');
  const isRect = !isMulti && drawing.tool === 'rectangle';
  const isFib = !isMulti && drawing.tool === 'fib_retracement';
  const isChannel =
    !isMulti &&
    (drawing.tool === 'parallel_channel' ||
      drawing.tool === 'flat_channel' ||
      drawing.tool === 'disjoint_channel');
  const supportsFill =
    isMulti ||
    [
      'brush',
      'polyline',
      'rectangle',
      'rotated_rectangle',
      'circle',
      'ellipse',
      'triangle',
      'arc',
      'parallel_channel',
      'regression_trend',
      'flat_channel',
      'disjoint_channel',
      'fib_retracement',
      'fib_circles',
      'fib_wedge',
      'gann_box',
      'gann_square',
      'gann_square_fixed',
      'xabcd_pattern',
      'cypher_pattern',
      'abcd_pattern',
      'head_shoulders',
      'triangle_pattern',
      'three_drives',
      'forecast',
      'projection',
      'price_range',
      'date_range',
      'date_price_range',
    ].includes(drawing.tool);
  const supportsExtend =
    !isMulti &&
    (drawing.tool === 'trend_line' ||
      drawing.tool === 'arrow' ||
      drawing.tool === 'info_line' ||
      drawing.tool === 'trend_angle' ||
      drawing.tool === 'regression_trend' ||
      drawing.tool === 'inside_pitchfork' ||
      drawing.tool === 'pitchfan' ||
      drawing.tool === 'trend_fib_time' ||
      isChannel ||
      isRect ||
      isFib ||
      drawing.tool === 'fib_extension' ||
      drawing.tool === 'fib_channel');
  const isAnnotation =
    !isMulti &&
    (drawing.tool === 'text' ||
      drawing.tool === 'anchored_text' ||
      drawing.tool === 'note' ||
      drawing.tool === 'price_note' ||
      drawing.tool === 'pin' ||
      drawing.tool === 'callout' ||
      drawing.tool === 'comment' ||
      drawing.tool === 'signpost');
  const hasText =
    !isMulti &&
    (isAnnotation ||
      isRect ||
      drawing.tool === 'rotated_rectangle' ||
      drawing.tool === 'circle' ||
      drawing.tool === 'ellipse' ||
      drawing.tool === 'triangle' ||
      drawing.tool === 'arrow' ||
      drawing.tool === 'arrow_marker' ||
      drawing.tool === 'arrow_mark_up' ||
      drawing.tool === 'arrow_mark_down' ||
      drawing.tool === 'trend_line' ||
      drawing.tool === 'horizontal_line');

  const allLocked = selectedDrawings.every((d) => d.locked);
  const strokeAlpha = drawing.style.showBorder === false ? 0 : (drawing.style.strokeOpacity ?? 1);
  const fillAlpha = drawing.style.showFill === false ? 0 : drawing.style.fillOpacity;
  const midlineOn =
    isRect || drawing.tool === 'rotated_rectangle'
      ? Boolean(drawing.style.showMidline)
      : drawing.style.showMidline !== false;
  const openPopUp =
    typeof window !== 'undefined' && pos != null && pos.y > window.innerHeight - 280;
  const popDirCls = openPopUp
    ? 'sm:bottom-full sm:mb-2 sm:top-auto'
    : 'sm:top-full sm:mt-2 sm:bottom-auto';

  const patchStyle = (partial: Partial<DrawingStyle>, recordHistory = true) => {
    if (isMulti) {
      updateDrawings(
        targetIds,
        (d) => ({ style: cloneDrawingStyle({ ...d.style, ...partial }) }),
        recordHistory
      );
    } else {
      updateDrawing(
        drawing.id,
        { style: cloneDrawingStyle({ ...drawing.style, ...partial }) },
        recordHistory
      );
    }
  };

  const handleDragStart = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    dragCleanupRef.current?.();
    const rect = barRef.current?.getBoundingClientRect();
    const startX = pos?.x ?? rect?.left ?? window.innerWidth / 2 - 240;
    const startY = pos?.y ?? rect?.top ?? 86;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    const w = rect?.width ?? 480;
    const h = rect?.height ?? 44;

    const onMove = (ev: PointerEvent) => {
      setPos({
        x: Math.max(8, Math.min(Math.max(8, window.innerWidth - w - 8), ev.clientX - dx)),
        y: Math.max(44, Math.min(Math.max(44, window.innerHeight - h - 12), ev.clientY - dy)),
      });
    };
    const cleanup = () => {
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

  const handleCreateOrderFromDrawing = () => {
    if (!isPositionTool || !drawing.positionMeta || !drawing.points[0]) return;
    const side = drawing.tool === 'long_position' ? 'buy' : 'sell';
    placeOrder({
      symbol: drawing.symbol,
      side,
      type: 'limit',
      entryPrice: drawing.points[0].price,
      stopLoss: drawing.positionMeta.stopPrice,
      takeProfit: drawing.positionMeta.targetPrice,
      riskMode: 'percent',
      riskValue: drawing.positionMeta.riskPercent || 1,
      timeframe: activePane.timeframe,
      tag: side === 'buy' ? 'Long Tool Setup' : 'Short Tool Setup',
    });
  };

  const mobileBottomOffset =
    (bottomDrawerOpen ? bottomDrawerHeight + 48 : 88) + (replayActive ? 54 : 0);

  const iconBtnCls =
    'w-[34px] h-[34px] rounded-md hover:bg-[#2E2E2E] text-[#DBDBDB] hover:text-[#F2F2F2] flex items-center justify-center shrink-0 transition-colors';

  return (
    <div
      ref={barRef}
      data-testid="floating-properties-bar"
      style={
        pos
          ? { left: pos.x, top: pos.y }
          : ({ '--fpb-mobile-bottom': `${mobileBottomOffset}px` } as React.CSSProperties)
      }
      className={`fixed z-30 min-h-[44px] flex flex-wrap sm:flex-nowrap items-center justify-between sm:justify-start gap-[6px] bg-[#1E1E1E]/98 border border-[#363A45] rounded-[8px] shadow-[0_8px_28px_rgba(0,0,0,0.65)] px-[10px] py-[5px] text-[13.5px] select-none ${
        pos
          ? 'max-w-[calc(100vw-56px)]'
          : 'bottom-[var(--fpb-mobile-bottom)] left-2 right-2 sm:bottom-auto sm:top-[84px] sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:max-w-[94vw]'
      }`}
    >
      {/* TradingView Drag Grip */}
      <div
        onPointerDown={handleDragStart}
        title="Drag toolbar"
        className="hidden sm:flex items-center justify-center cursor-grab active:cursor-grabbing touch-none px-[2px] text-[#9598A1] hover:text-[#DBDBDB] shrink-0"
      >
        <GripVertical className="w-[18px] h-[18px]" strokeWidth={1.75} />
      </div>

      {/* Multi-Select Counter Badge */}
      {isMulti && (
        <span
          data-testid="multi-select-badge"
          className="px-2 py-0.5 rounded bg-[#2962FF]/20 border border-[#2962FF]/50 text-[#669DF6] text-[12px] font-semibold whitespace-nowrap shrink-0"
        >
          {selectedDrawings.length} selected
        </span>
      )}

      {/* Stroke / Border Color + Opacity Popover (TradingView Pencil + Swatch Bar) */}
      <div className="relative shrink-0">
        <button
          type="button"
          data-testid="fpb-stroke-color-btn"
          onClick={() => setPopover(popover === 'stroke' ? null : 'stroke')}
          title="Line / Border Color & Opacity"
          aria-label="Stroke Color"
          className={`${iconBtnCls} flex-col gap-0.5 ${popover === 'stroke' ? 'bg-[#2E2E2E]' : ''}`}
        >
          <Pencil className="w-[17px] h-[17px]" strokeWidth={1.7} />
          <span
            className="w-[18px] h-[3.5px] rounded-full border border-white/15"
            style={{
              backgroundColor: strokeAlpha > 0 ? drawing.style.strokeColor : 'transparent',
              opacity: Math.max(0.25, strokeAlpha),
            }}
          />
        </button>

        {popover === 'stroke' && (
          <div className={`fixed left-2 right-2 bottom-[calc(var(--fpb-mobile-bottom)+56px)] sm:absolute sm:left-0 sm:right-auto ${popDirCls} sm:w-56 bg-[#1E1E1E] border border-[#363A45] rounded-lg shadow-2xl p-3 z-50 space-y-3`}>
            <div className="flex items-center justify-between text-[12px] text-[#DBDBDB]">
              <span className="font-medium">Line / Border</span>
              <label className="flex items-center gap-1.5 text-[11px] text-[#9598A1] cursor-pointer">
                <input
                  type="checkbox"
                  checked={drawing.style.showBorder !== false && strokeAlpha > 0 && drawing.style.lineWidth > 0}
                  onChange={(e) =>
                    patchStyle({
                      showBorder: e.target.checked,
                      strokeOpacity: e.target.checked ? (strokeAlpha > 0 ? strokeAlpha : 1) : 0,
                      lineWidth: e.target.checked ? Math.max(1, drawing.style.lineWidth || 1) : drawing.style.lineWidth,
                    })
                  }
                  className="accent-[#2962FF]"
                />
                <span>Visible</span>
              </label>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {SWATCHES.map((col) => (
                <button
                  key={col}
                  type="button"
                  onClick={() => {
                    patchStyle({
                      strokeColor: col,
                      showBorder: true,
                      strokeOpacity: strokeAlpha === 0 ? 1 : strokeAlpha,
                      lineWidth: Math.max(1, drawing.style.lineWidth || 1),
                    });
                  }}
                  aria-label={`Border color ${col}`}
                  className={`w-7 h-7 rounded border hover:scale-110 transition-transform ${
                    drawing.style.strokeColor.toLowerCase() === col.toLowerCase()
                      ? 'border-white ring-1 ring-white'
                      : 'border-white/15'
                  }`}
                  style={{ backgroundColor: col }}
                />
              ))}
            </div>
            <div className="space-y-1 pt-1 border-t border-[#2E2E2E]">
              <div className="flex items-center justify-between text-[12px] text-[#9598A1]">
                <span>Opacity</span>
                <span className="font-mono text-[#DBDBDB]">{Math.round(strokeAlpha * 100)}%</span>
              </div>
              <input
                type="range"
                aria-label="Border Opacity"
                min={0}
                max={1}
                step={0.05}
                value={strokeAlpha}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  patchStyle({
                    strokeOpacity: v,
                    showBorder: v > 0,
                    lineWidth: v > 0 ? Math.max(1, drawing.style.lineWidth || 1) : drawing.style.lineWidth,
                  }, false);
                }}
                className="w-full accent-[#2962FF]"
              />
            </div>
            <label className="flex items-center justify-between text-[12px] text-[#9598A1] pt-1 border-t border-[#2E2E2E]">
              <span>Custom</span>
              <input
                type="color"
                aria-label="Custom Stroke Color"
                value={normalizeHexColor(drawing.style.strokeColor)}
                onChange={(e) =>
                  patchStyle({
                    strokeColor: e.target.value,
                    showBorder: true,
                    strokeOpacity: strokeAlpha === 0 ? 1 : strokeAlpha,
                    lineWidth: Math.max(1, drawing.style.lineWidth || 1),
                  }, false)
                }
                className="w-7 h-6 rounded border border-[#2E2E2E] bg-transparent cursor-pointer"
              />
            </label>
          </div>
        )}
      </div>

      {/* Fill / Background Color + Opacity Popover (TradingView PaintBucket + Swatch Bar) */}
      {supportsFill && !isPositionTool && (
        <div className="relative shrink-0">
          <button
            type="button"
            data-testid="fpb-fill-color-btn"
            onClick={() => setPopover(popover === 'fill' ? null : 'fill')}
            title="Background Fill Color & Opacity"
            aria-label="Fill Color"
            className={`${iconBtnCls} flex-col gap-0.5 ${popover === 'fill' ? 'bg-[#2E2E2E]' : ''}`}
          >
            <PaintBucket className="w-[17px] h-[17px]" strokeWidth={1.7} />
            <span
              className="w-[18px] h-[3.5px] rounded-full border border-white/15"
              style={{
                backgroundColor: fillAlpha > 0 ? drawing.style.fillColor : 'transparent',
                opacity: Math.max(0.25, fillAlpha),
              }}
            />
          </button>

          {popover === 'fill' && (
            <div className={`fixed left-2 right-2 bottom-[calc(var(--fpb-mobile-bottom)+56px)] sm:absolute sm:left-0 sm:right-auto ${popDirCls} sm:w-56 bg-[#1E1E1E] border border-[#363A45] rounded-lg shadow-2xl p-3 z-50 space-y-3`}>
              <div className="flex items-center justify-between text-[12px] text-[#DBDBDB]">
                <span className="font-medium">Background</span>
                <label className="flex items-center gap-1.5 text-[11px] text-[#9598A1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={drawing.style.showFill !== false && fillAlpha > 0}
                    onChange={(e) =>
                      patchStyle({
                        showFill: e.target.checked,
                        fillOpacity: e.target.checked ? Math.max(0.15, drawing.style.fillOpacity) : 0,
                      })
                    }
                    className="accent-[#2962FF]"
                  />
                  <span>Visible</span>
                </label>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {SWATCHES.map((col) => (
                  <button
                    key={col}
                    type="button"
                    onClick={() =>
                      patchStyle({
                        fillColor: col,
                        showFill: true,
                        fillOpacity: fillAlpha === 0 ? 0.18 : fillAlpha,
                      })
                    }
                    aria-label={`Fill color ${col}`}
                    className={`w-7 h-7 rounded border hover:scale-110 transition-transform ${
                      drawing.style.fillColor.toLowerCase() === col.toLowerCase()
                        ? 'border-white ring-1 ring-white'
                        : 'border-white/15'
                    }`}
                    style={{ backgroundColor: col }}
                  />
                ))}
              </div>
              <div className="space-y-1 pt-1 border-t border-[#2E2E2E]">
                <div className="flex items-center justify-between text-[12px] text-[#9598A1]">
                  <span>Opacity</span>
                  <span className="font-mono text-[#DBDBDB]">{Math.round(fillAlpha * 100)}%</span>
                </div>
                <input
                  type="range"
                  aria-label="Fill Opacity"
                  min={0}
                  max={1}
                  step={0.05}
                  value={fillAlpha}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    patchStyle({ fillOpacity: v, showFill: v > 0 }, false);
                  }}
                  className="w-full accent-[#2962FF]"
                />
              </div>
              <label className="flex items-center justify-between text-[12px] text-[#9598A1] pt-1 border-t border-[#2E2E2E]">
                <span>Custom</span>
                <input
                  type="color"
                  aria-label="Custom Fill Color"
                  value={normalizeHexColor(drawing.style.fillColor)}
                  onChange={(e) =>
                    patchStyle({
                      fillColor: e.target.value,
                      showFill: true,
                      fillOpacity: fillAlpha === 0 ? 0.18 : fillAlpha,
                    }, false)
                  }
                  className="w-7 h-6 rounded border border-[#2E2E2E] bg-transparent cursor-pointer"
                />
              </label>
            </div>
          )}
        </div>
      )}

      {/* Thickness (None/0px for boxes + 1px - 4px) */}
      <select
        aria-label="Line Thickness"
        value={drawing.style.showBorder === false || strokeAlpha === 0 ? 0 : Math.min(4, Math.max(1, drawing.style.lineWidth || 1))}
        onChange={(e) => {
          const w = Number(e.target.value);
          if (w === 0) {
            patchStyle({ lineWidth: 0, showBorder: false, strokeOpacity: 0 });
          } else {
            patchStyle({
              lineWidth: w,
              showBorder: true,
              strokeOpacity: strokeAlpha === 0 ? 1 : strokeAlpha,
            });
          }
        }}
        className="h-[34px] bg-[#0F0F0F] border border-[#363A45] rounded-md px-[8px] text-[13px] font-mono text-[#DBDBDB] cursor-pointer"
      >
        {supportsFill && !isPositionTool && <option value={0}>0px</option>}
        {[1, 2, 3, 4].map((w) => (
          <option key={w} value={w}>
            {w}px
          </option>
        ))}
      </select>

      {/* Line Style */}
      <select
        aria-label="Line Style"
        value={drawing.style.lineStyle}
        onChange={(e) => patchStyle({ lineStyle: e.target.value as 'solid' | 'dashed' | 'dotted' })}
        className="h-[34px] bg-[#0F0F0F] border border-[#363A45] rounded-md px-[8px] text-[13px] text-[#DBDBDB] cursor-pointer"
      >
        <option value="solid">Solid</option>
        <option value="dashed">Dashed</option>
        <option value="dotted">Dotted</option>
      </select>

      {/* Inline Border Opacity Slider (TradingView-style direct control on boxes & shapes) */}
      {supportsFill && !isPositionTool && (
        <label
          title="Box Border Opacity (0% removes border)"
          data-testid="fpb-border-opacity-control"
          className="h-[34px] px-2 rounded-md bg-[#0F0F0F] border border-[#363A45] flex items-center gap-1.5 shrink-0"
        >
          <span className="text-[11px] text-[#9598A1] hidden md:inline">Bdr</span>
          <input
            type="range"
            data-testid="fpb-border-opacity-slider"
            aria-label="Box Border Opacity"
            min={0}
            max={1}
            step={0.05}
            value={strokeAlpha}
            onChange={(e) => {
              const v = Number(e.target.value);
              patchStyle({
                strokeOpacity: v,
                showBorder: v > 0,
                lineWidth: v > 0 ? Math.max(1, drawing.style.lineWidth || 1) : drawing.style.lineWidth,
              }, false);
            }}
            className="w-[68px] sm:w-[76px] accent-[#2962FF] cursor-pointer"
          />
          <span
            data-testid="fpb-border-opacity-value"
            className="text-[11px] font-mono tabular-nums text-[#DBDBDB] w-[32px] text-right"
          >
            {Math.round(strokeAlpha * 100)}%
          </span>
        </label>
      )}

      {/* Extend Left / Right */}
      {supportsExtend && (
        <>
          <button
            type="button"
            onClick={() => patchStyle({ extendLeft: !drawing.style.extendLeft })}
            title="Extend Left"
            className={`h-[34px] px-[10px] rounded-md text-[13px] font-medium whitespace-nowrap transition-colors ${
              drawing.style.extendLeft
                ? 'bg-[#2962FF] text-white'
                : 'bg-[#2A2E39] text-[#DBDBDB] hover:bg-[#363A45]'
            }`}
          >
            Ext L
          </button>
          <button
            type="button"
            onClick={() => patchStyle({ extendRight: !drawing.style.extendRight })}
            title="Extend Right"
            className={`h-[34px] px-[10px] rounded-md text-[13px] font-medium whitespace-nowrap transition-colors ${
              drawing.style.extendRight
                ? 'bg-[#2962FF] text-white'
                : 'bg-[#2A2E39] text-[#DBDBDB] hover:bg-[#363A45]'
            }`}
          >
            Ext R
          </button>
        </>
      )}

      {/* Midline toggle (Rectangle, Rotated Rectangle & Channels) */}
      {(isRect || isChannel || drawing.tool === 'rotated_rectangle') && (
        <button
          type="button"
          data-testid="fpb-midline-toggle"
          onClick={() => patchStyle({ showMidline: !midlineOn })}
          title="Toggle 50% Middle Line"
          className={`h-[34px] px-[10px] rounded-md text-[13px] font-medium whitespace-nowrap transition-colors ${
            midlineOn
              ? 'bg-[#2962FF] text-white'
              : 'bg-[#2A2E39] text-[#DBDBDB] hover:bg-[#363A45]'
          }`}
        >
          Midline
        </button>
      )}

      {/* Fib Retracement quick toggles + Font size */}
      {isFib && (
        <>
          <select
            aria-label="Fib Font Size"
            title="Fibonacci Label Font Size"
            value={drawing.style.fontSize || 13}
            onChange={(e) => patchStyle({ fontSize: Number(e.target.value) })}
            className="h-[34px] bg-[#0F0F0F] border border-[#363A45] rounded-md px-[8px] text-[13px] font-mono text-[#DBDBDB] cursor-pointer"
          >
            {[10, 11, 12, 13, 14, 16, 18, 20, 24].map((sz) => (
              <option key={sz} value={sz}>
                {sz}px
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => patchStyle({ reverseFib: !drawing.style.reverseFib })}
            className={`h-[34px] px-[10px] rounded-md text-[13px] font-medium whitespace-nowrap transition-colors ${
              drawing.style.reverseFib
                ? 'bg-[#2962FF] text-white'
                : 'bg-[#2A2E39] text-[#DBDBDB] hover:bg-[#363A45]'
            }`}
          >
            Reverse
          </button>
          <button
            type="button"
            onClick={() => patchStyle({ showPrices: drawing.style.showPrices === false })}
            className={`h-[34px] px-[10px] rounded-md text-[13px] font-medium whitespace-nowrap transition-colors ${
              drawing.style.showPrices !== false
                ? 'bg-[#2962FF] text-white'
                : 'bg-[#2A2E39] text-[#DBDBDB] hover:bg-[#363A45]'
            }`}
          >
            Prices
          </button>
        </>
      )}

      {/* Inline Text & Typography Controls */}
      {hasText && (
        <div className={`${isAnnotation ? 'flex' : 'hidden lg:flex'} items-center gap-[6px]`}>
          <input
            type="text"
            value={drawing.text ?? ''}
            placeholder="Label..."
            aria-label="Drawing label"
            onChange={(e) => updateDrawing(drawing.id, { text: e.target.value })}
            className="w-[120px] h-[34px] bg-[#0F0F0F] border border-[#363A45] rounded-md px-[8px] text-[13px] text-[#DBDBDB] focus:outline-none focus:border-[#2962FF]"
          />
          {isAnnotation && (
            <>
              <button
                type="button"
                onClick={() => patchStyle({ bold: !drawing.style.bold })}
                aria-label="Bold"
                className={`w-[34px] h-[34px] rounded-md font-bold text-[13.5px] ${
                  drawing.style.bold ? 'bg-[#2962FF] text-white' : 'bg-[#2A2E39] text-[#DBDBDB]'
                }`}
              >
                B
              </button>
              <button
                type="button"
                onClick={() => patchStyle({ italic: !drawing.style.italic })}
                aria-label="Italic"
                className={`w-[34px] h-[34px] rounded-md italic text-[13.5px] ${
                  drawing.style.italic ? 'bg-[#2962FF] text-white' : 'bg-[#2A2E39] text-[#DBDBDB]'
                }`}
              >
                I
              </button>
            </>
          )}
        </div>
      )}

      {/* Position Risk % + One-Click Create Order */}
      {isPositionTool && drawing.positionMeta && (
        <div className="flex items-center gap-[6px]">
          <select
            aria-label="Position Risk Percent"
            value={drawing.positionMeta.riskPercent}
            onChange={(e) =>
              updateDrawing(
                drawing.id,
                { positionMeta: { ...drawing.positionMeta!, riskPercent: Number(e.target.value) } },
                true
              )
            }
            className="h-[34px] bg-[#0F0F0F] border border-[#363A45] rounded-md px-[8px] text-[13px] font-mono text-[#DBDBDB]"
          >
            {[0.25, 0.5, 1, 1.5, 2, 3, 5].map((r) => (
              <option key={r} value={r}>
                {r}% Risk
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleCreateOrderFromDrawing}
            className="h-[34px] flex items-center gap-1.5 px-[12px] rounded-md bg-[#2962FF] hover:bg-[#1E53E5] text-white text-[13px] font-semibold whitespace-nowrap"
          >
            <PlayCircle className="w-[17px] h-[17px]" />
            <span>Create Order</span>
          </button>
        </div>
      )}

      <div className="w-px h-[22px] bg-[#363A45] mx-[2px] shrink-0" />

      {/* Drawing Settings Modal Button (single selection) */}
      {!isMulti && (
        <button
          type="button"
          data-testid="fpb-settings-btn"
          onClick={() => setEditingDrawingSettingsId(drawing.id)}
          title="Settings (Double-click drawing)"
          aria-label="Drawing Settings"
          className={iconBtnCls}
        >
          <Settings className="w-[18px] h-[18px]" strokeWidth={1.65} />
        </button>
      )}

      {/* Drawing Templates */}
      {!isMulti && (
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setPopover(popover === 'templates' ? null : 'templates')}
            title="Drawing Style Templates"
            aria-label="Drawing Templates"
            className={`${iconBtnCls} ${popover === 'templates' ? 'bg-[#2E2E2E]' : ''}`}
          >
            <Bookmark className="w-[18px] h-[18px]" strokeWidth={1.65} />
          </button>

          {popover === 'templates' && (
            <div className={`absolute right-0 ${openPopUp ? 'bottom-full mb-2' : 'bottom-full mb-2 sm:bottom-auto sm:top-full sm:mt-2'} w-60 bg-[#1E1E1E] border border-[#363A45] rounded-lg shadow-2xl p-2.5 z-50`}>
              <div className="text-[12px] font-semibold text-[#9598A1] mb-1.5">Apply Preset</div>
              <div className="space-y-0.5 max-h-44 overflow-y-auto">
                {drawingTemplates
                  .filter((tpl) => !tpl.tool || tpl.tool === drawing.tool)
                  .map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => {
                      patchStyle(tpl.style);
                      setPopover(null);
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[#2E2E2E] text-[12.5px] text-[#DBDBDB] flex items-center justify-between"
                  >
                    <span>{tpl.name}</span>
                    <span
                      className="w-3 h-3 rounded-full"
                      style={{ backgroundColor: tpl.style.strokeColor || '#2962FF' }}
                    />
                  </button>
                ))}
              </div>
              <div className="border-t border-[#2E2E2E] my-2" />
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={templateName}
                  onChange={(e) => setTemplateName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && templateName.trim()) {
                      e.preventDefault();
                      saveDrawingTemplate(templateName, drawing.style, drawing.tool);
                      setTemplateName('');
                      setPopover(null);
                    }
                  }}
                  placeholder="Save preset name..."
                  className="flex-1 bg-[#0F0F0F] border border-[#363A45] rounded px-2 py-1 text-[12px] text-[#DBDBDB]"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!templateName.trim()) return;
                    saveDrawingTemplate(templateName, drawing.style, drawing.tool);
                    setTemplateName('');
                    setPopover(null);
                  }}
                  className="px-2.5 py-1 bg-[#2962FF] text-white rounded text-[12px] font-medium"
                >
                  Save
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Multi-Timeframe Visibility */}
      {!isMulti && (
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setPopover(popover === 'mtf' ? null : 'mtf')}
            title="Multi-Timeframe Visibility"
            aria-label="Multi-Timeframe Visibility"
            className={`${iconBtnCls} ${popover === 'mtf' ? 'bg-[#2E2E2E]' : ''}`}
          >
            <Clock className="w-[18px] h-[18px]" strokeWidth={1.65} />
          </button>

          {popover === 'mtf' && (
            <div className={`absolute right-0 ${openPopUp ? 'bottom-full mb-2' : 'bottom-full mb-2 sm:bottom-auto sm:top-full sm:mt-2'} w-52 bg-[#1E1E1E] border border-[#363A45] rounded-lg shadow-2xl p-2.5 z-50`}>
              <div className="text-[12px] font-semibold text-[#9598A1] mb-2">Visible on Timeframes</div>
              <div className="grid grid-cols-3 gap-1.5">
                {TIMEFRAMES.map((tf) => {
                  const checked = drawing.visibleTimeframes.includes(tf);
                  return (
                    <button
                      key={tf}
                      type="button"
                      onClick={() => {
                        const next = checked
                          ? drawing.visibleTimeframes.filter((x) => x !== tf)
                          : [...drawing.visibleTimeframes, tf];
                        updateDrawing(drawing.id, { visibleTimeframes: next.length ? next : [tf] });
                      }}
                      className={`px-2 py-1 rounded text-[12px] font-mono ${
                        checked ? 'bg-[#2962FF] text-white' : 'bg-[#0F0F0F] text-[#9598A1]'
                      }`}
                    >
                      {tf}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Clone, Lock, Z-Order, Delete */}
      <button
        type="button"
        onClick={() => (isMulti ? duplicateDrawings(targetIds) : duplicateDrawing(drawing.id))}
        title={isMulti ? `Clone ${selectedDrawings.length} Drawings (Ctrl+D)` : 'Clone Drawing (Ctrl+D)'}
        aria-label="Clone Drawing"
        className={iconBtnCls}
      >
        <Copy className="w-[18px] h-[18px]" strokeWidth={1.65} />
      </button>
      <button
        type="button"
        onClick={() =>
          isMulti
            ? updateDrawings(targetIds, { locked: !allLocked }, true)
            : updateDrawing(drawing.id, { locked: !drawing.locked }, true)
        }
        title={allLocked ? 'Unlock' : 'Lock'}
        aria-label="Toggle Drawing Lock"
        className={`${iconBtnCls} ${allLocked ? '!text-[#2962FF]' : ''}`}
      >
        {allLocked ? (
          <Lock className="w-[18px] h-[18px]" strokeWidth={1.65} />
        ) : (
          <Unlock className="w-[18px] h-[18px]" strokeWidth={1.65} />
        )}
      </button>
      {!isMulti && (
        <>
          <button
            type="button"
            onClick={() => bringDrawingToFront(drawing.id)}
            title="Bring to Front"
            aria-label="Bring to Front"
            className={`hidden sm:inline-flex ${iconBtnCls}`}
          >
            <ArrowUpToLine className="w-[18px] h-[18px]" strokeWidth={1.65} />
          </button>
          <button
            type="button"
            onClick={() => sendDrawingToBack(drawing.id)}
            title="Send to Back"
            aria-label="Send to Back"
            className={`hidden sm:inline-flex ${iconBtnCls}`}
          >
            <ArrowDownToLine className="w-[18px] h-[18px]" strokeWidth={1.65} />
          </button>
        </>
      )}
      <button
        type="button"
        data-testid="fpb-delete-btn"
        onClick={() => (isMulti ? deleteDrawings(targetIds) : deleteDrawing(drawing.id))}
        title={isMulti ? `Delete ${selectedDrawings.length} Selected Drawings (Del)` : 'Delete Drawing (Del)'}
        aria-label="Delete Drawing"
        className="w-[34px] h-[34px] rounded-md hover:bg-[#F23645]/15 text-[#F23645] flex items-center justify-center shrink-0 transition-colors"
      >
        <Trash2 className="w-[19px] h-[19px]" strokeWidth={1.7} />
      </button>
    </div>
  );
};
