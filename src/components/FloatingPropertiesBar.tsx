import React, { useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpToLine,
  Bookmark,
  Clock,
  Copy,
  GripVertical,
  Lock,
  PlayCircle,
  Settings,
  Trash2,
  Unlock,
} from 'lucide-react';
import { TIMEFRAMES } from '../data/instruments';
import { useTradingStore } from '../store/useTradingStore';

const SWATCHES = ['#2962FF', '#089981', '#F23645', '#FBC02D', '#FF9800', '#AB47BC', '#DBDBDB', '#787B86'];

export const FloatingPropertiesBar: React.FC = () => {
  const selectedDrawingId = useTradingStore((s) => s.selectedDrawingId);
  const drawings = useTradingStore((s) => s.drawings);
  const drawingTemplates = useTradingStore((s) => s.drawingTemplates);
  const panes = useTradingStore((s) => s.panes);
  const activePaneId = useTradingStore((s) => s.activePaneId);
  const replayActive = useTradingStore((s) => s.replayActive);
  const bottomDrawerOpen = useTradingStore((s) => s.bottomDrawerOpen);
  const bottomDrawerHeight = useTradingStore((s) => s.bottomDrawerHeight);

  const updateDrawing = useTradingStore((s) => s.updateDrawing);
  const deleteDrawing = useTradingStore((s) => s.deleteDrawing);
  const duplicateDrawing = useTradingStore((s) => s.duplicateDrawing);
  const bringDrawingToFront = useTradingStore((s) => s.bringDrawingToFront);
  const sendDrawingToBack = useTradingStore((s) => s.sendDrawingToBack);
  const saveDrawingTemplate = useTradingStore((s) => s.saveDrawingTemplate);
  const setEditingDrawingSettingsId = useTradingStore((s) => s.setEditingDrawingSettingsId);
  const placeOrder = useTradingStore((s) => s.placeOrder);

  const [popover, setPopover] = useState<null | 'color' | 'templates' | 'mtf'>(null);
  const [templateName, setTemplateName] = useState('');
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);

  const drawing = drawings.find((d) => d.id === selectedDrawingId);
  if (!drawing) return null;

  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];
  const isPositionTool = drawing.tool === 'long_position' || drawing.tool === 'short_position';
  const isRect = drawing.tool === 'rectangle';
  const isFib = drawing.tool === 'fib_retracement';
  const isChannel =
    drawing.tool === 'parallel_channel' ||
    drawing.tool === 'flat_channel' ||
    drawing.tool === 'disjoint_channel';
  const supportsExtend =
    drawing.tool === 'trend_line' ||
    drawing.tool === 'info_line' ||
    drawing.tool === 'trend_angle' ||
    isChannel ||
    isRect ||
    isFib ||
    drawing.tool === 'fib_extension';
  const isAnnotation =
    drawing.tool === 'text' ||
    drawing.tool === 'anchored_text' ||
    drawing.tool === 'note' ||
    drawing.tool === 'price_note' ||
    drawing.tool === 'callout' ||
    drawing.tool === 'signpost';
  const hasText = isAnnotation || isRect || drawing.tool === 'trend_line' || drawing.tool === 'horizontal_line';

  const patchStyle = (partial: Partial<typeof drawing.style>) => {
    updateDrawing(drawing.id, { style: { ...drawing.style, ...partial } }, true);
  };

  const handleDragStart = (e: React.PointerEvent) => {
    const rect = barRef.current?.getBoundingClientRect();
    const startX = pos?.x ?? rect?.left ?? window.innerWidth / 2 - 220;
    const startY = pos?.y ?? rect?.top ?? 88;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    const w = rect?.width ?? 420;
    const h = rect?.height ?? 36;

    const onMove = (ev: PointerEvent) => {
      setPos({
        x: Math.max(52, Math.min(window.innerWidth - Math.min(w, 320) - 8, ev.clientX - dx)),
        y: Math.max(46, Math.min(window.innerHeight - h - 12, ev.clientY - dy)),
      });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleCreateOrderFromDrawing = () => {
    if (!isPositionTool || !drawing.positionMeta) return;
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

  return (
    <div
      ref={barRef}
      data-testid="floating-properties-bar"
      style={
        pos
          ? { left: pos.x, top: pos.y }
          : ({ '--fpb-mobile-bottom': `${mobileBottomOffset}px` } as React.CSSProperties)
      }
      className={`fixed z-30 flex flex-wrap sm:flex-nowrap items-center justify-between sm:justify-start gap-1 bg-[#1E1E1E]/98 border border-[#2E2E2E] rounded-md shadow-2xl px-1.5 py-1 text-xs select-none ${
        pos
          ? 'max-w-[calc(100vw-56px)]'
          : 'bottom-[var(--fpb-mobile-bottom)] left-[48px] right-2 sm:bottom-auto sm:top-[88px] sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:max-w-[92vw]'
      }`}
    >
      {/* TradingView Drag Grip */}
      <div
        onPointerDown={handleDragStart}
        title="Drag toolbar"
        className="hidden sm:block cursor-grab active:cursor-grabbing px-0.5 text-[#787B86] hover:text-[#DBDBDB] shrink-0"
      >
        <GripVertical className="w-3.5 h-3.5" />
      </div>

      {/* Compact Color Swatch Popover */}
      <div className="relative shrink-0">
        <button
          type="button"
          onClick={() => setPopover(popover === 'color' ? null : 'color')}
          title="Line & Fill Color"
          aria-label="Stroke Color"
          className="w-6 h-6 rounded hover:bg-[#2E2E2E] flex items-center justify-center"
        >
          <span
            className="w-3.5 h-3.5 rounded-sm border border-white/25"
            style={{ backgroundColor: drawing.style.strokeColor }}
          />
        </button>

        {popover === 'color' && (
          <div className="absolute left-0 bottom-full mb-2 sm:bottom-auto sm:top-full sm:mt-2 w-44 bg-[#1E1E1E] border border-[#2E2E2E] rounded-md shadow-2xl p-2 z-50 space-y-2">
            <div className="grid grid-cols-4 gap-1.5">
              {SWATCHES.map((col) => (
                <button
                  key={col}
                  type="button"
                  onClick={() => {
                    patchStyle({ strokeColor: col, fillColor: col });
                    setPopover(null);
                  }}
                  aria-label={`Color ${col}`}
                  className="w-6 h-6 rounded border border-white/15 hover:scale-110 transition-transform"
                  style={{ backgroundColor: col }}
                />
              ))}
            </div>
            <label className="flex items-center justify-between text-[11px] text-[#787B86] pt-1 border-t border-[#2E2E2E]">
              <span>Custom</span>
              <input
                type="color"
                aria-label="Custom Stroke Color"
                value={drawing.style.strokeColor}
                onChange={(e) => patchStyle({ strokeColor: e.target.value, fillColor: e.target.value })}
                className="w-6 h-5 rounded border border-[#2E2E2E] bg-transparent cursor-pointer"
              />
            </label>
          </div>
        )}
      </div>

      {/* Thickness 1px - 4px */}
      <select
        aria-label="Line Thickness"
        value={drawing.style.lineWidth}
        onChange={(e) => patchStyle({ lineWidth: Number(e.target.value) })}
        className="bg-[#0F0F0F] border border-[#2E2E2E] rounded px-1 py-0.5 text-[11px] font-mono text-[#DBDBDB]"
      >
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
        className="bg-[#0F0F0F] border border-[#2E2E2E] rounded px-1 py-0.5 text-[11px] text-[#DBDBDB]"
      >
        <option value="solid">Solid</option>
        <option value="dashed">Dashed</option>
        <option value="dotted">Dotted</option>
      </select>

      {/* Fill Opacity */}
      {!isPositionTool && (
        <label className="hidden lg:flex items-center gap-1 text-[#787B86] px-0.5" title="Fill Opacity">
          <input
            type="range"
            aria-label="Fill Opacity"
            min={0}
            max={0.6}
            step={0.05}
            value={drawing.style.fillOpacity}
            onChange={(e) => patchStyle({ fillOpacity: Number(e.target.value) })}
            className="w-10 accent-[#2962FF]"
          />
        </label>
      )}

      {/* Extend Left / Right */}
      {supportsExtend && (
        <>
          <button
            type="button"
            onClick={() => patchStyle({ extendLeft: !drawing.style.extendLeft })}
            title="Extend Left"
            className={`px-1.5 py-0.5 rounded text-[11px] whitespace-nowrap transition-colors ${
              drawing.style.extendLeft
                ? 'bg-[#2962FF] text-white'
                : 'bg-[#2E2E2E] text-[#DBDBDB] hover:bg-[#3D3D3D]'
            }`}
          >
            Ext L
          </button>
          <button
            type="button"
            onClick={() => patchStyle({ extendRight: !drawing.style.extendRight })}
            title="Extend Right"
            className={`px-1.5 py-0.5 rounded text-[11px] whitespace-nowrap transition-colors ${
              drawing.style.extendRight
                ? 'bg-[#2962FF] text-white'
                : 'bg-[#2E2E2E] text-[#DBDBDB] hover:bg-[#3D3D3D]'
            }`}
          >
            Ext R
          </button>
        </>
      )}

      {/* Midline toggle (Rectangle & Channels) */}
      {(isRect || isChannel) && (
        <button
          type="button"
          onClick={() => patchStyle({ showMidline: !drawing.style.showMidline })}
          className={`px-1.5 py-0.5 rounded text-[11px] whitespace-nowrap transition-colors ${
            drawing.style.showMidline
              ? 'bg-[#2962FF] text-white'
              : 'bg-[#2E2E2E] text-[#DBDBDB] hover:bg-[#3D3D3D]'
          }`}
        >
          Midline
        </button>
      )}

      {/* Fib Retracement toggles */}
      {isFib && (
        <>
          <button
            type="button"
            onClick={() => patchStyle({ reverseFib: !drawing.style.reverseFib })}
            className={`px-1.5 py-0.5 rounded text-[11px] whitespace-nowrap ${
              drawing.style.reverseFib ? 'bg-[#2962FF] text-white' : 'bg-[#2E2E2E] text-[#DBDBDB]'
            }`}
          >
            Reverse
          </button>
          <button
            type="button"
            onClick={() => patchStyle({ showPrices: drawing.style.showPrices === false })}
            className={`px-1.5 py-0.5 rounded text-[11px] whitespace-nowrap ${
              drawing.style.showPrices !== false ? 'bg-[#2962FF] text-white' : 'bg-[#2E2E2E] text-[#DBDBDB]'
            }`}
          >
            Prices
          </button>
        </>
      )}

      {/* Inline Text & Typography Controls */}
      {hasText && (
        <div className={`${isAnnotation ? 'flex' : 'hidden sm:flex'} items-center gap-1`}>
          <input
            type="text"
            value={drawing.text ?? ''}
            placeholder="Label..."
            aria-label="Drawing label"
            onChange={(e) => updateDrawing(drawing.id, { text: e.target.value })}
            className="w-20 bg-[#0F0F0F] border border-[#2E2E2E] rounded px-1.5 py-0.5 text-[11px] text-[#DBDBDB] focus:outline-none focus:border-[#2962FF]"
          />
          {isAnnotation && (
            <>
              <button
                type="button"
                onClick={() => patchStyle({ bold: !drawing.style.bold })}
                aria-label="Bold"
                className={`w-5 h-5 rounded font-bold text-[11px] ${
                  drawing.style.bold ? 'bg-[#2962FF] text-white' : 'bg-[#2E2E2E] text-[#DBDBDB]'
                }`}
              >
                B
              </button>
              <button
                type="button"
                onClick={() => patchStyle({ italic: !drawing.style.italic })}
                aria-label="Italic"
                className={`w-5 h-5 rounded italic text-[11px] ${
                  drawing.style.italic ? 'bg-[#2962FF] text-white' : 'bg-[#2E2E2E] text-[#DBDBDB]'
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
        <div className="flex items-center gap-1">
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
            className="bg-[#0F0F0F] border border-[#2E2E2E] rounded px-1 py-0.5 text-[11px] font-mono text-[#DBDBDB]"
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
            className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white text-[11px] font-semibold whitespace-nowrap"
          >
            <PlayCircle className="w-3.5 h-3.5" />
            <span>Create Order</span>
          </button>
        </div>
      )}

      <div className="w-px h-4 bg-[#2E2E2E] shrink-0" />

      {/* Drawing Settings Modal Button */}
      <button
        type="button"
        onClick={() => setEditingDrawingSettingsId(drawing.id)}
        title="Settings (Double-click drawing)"
        aria-label="Drawing Settings"
        className="p-1 rounded hover:bg-[#2E2E2E] text-[#DBDBDB] shrink-0"
      >
        <Settings className="w-3.5 h-3.5" />
      </button>

      {/* Drawing Templates */}
      <div className="relative shrink-0">
        <button
          type="button"
          onClick={() => setPopover(popover === 'templates' ? null : 'templates')}
          title="Drawing Style Templates"
          aria-label="Drawing Templates"
          className="p-1 rounded hover:bg-[#2E2E2E] text-[#DBDBDB]"
        >
          <Bookmark className="w-3.5 h-3.5" />
        </button>

        {popover === 'templates' && (
          <div className="absolute right-0 bottom-full mb-2 sm:bottom-auto sm:top-full sm:mt-2 w-56 bg-[#1E1E1E] border border-[#2E2E2E] rounded shadow-2xl p-2 z-50">
            <div className="text-[11px] font-semibold text-[#787B86] mb-1">Apply Preset</div>
            <div className="space-y-0.5 max-h-40 overflow-y-auto">
              {drawingTemplates.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => {
                    patchStyle(tpl.style);
                    setPopover(null);
                  }}
                  className="w-full text-left px-2 py-1 rounded hover:bg-[#2E2E2E] text-xs text-[#DBDBDB] flex items-center justify-between"
                >
                  <span>{tpl.name}</span>
                  <span
                    className="w-2.5 h-2.5 rounded-full"
                    style={{ backgroundColor: tpl.style.strokeColor || '#2962FF' }}
                  />
                </button>
              ))}
            </div>
            <div className="border-t border-[#2E2E2E] my-2" />
            <div className="flex gap-1">
              <input
                type="text"
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
                placeholder="Save preset name..."
                className="flex-1 bg-[#0F0F0F] border border-[#2E2E2E] rounded px-1.5 py-1 text-[11px] text-[#DBDBDB]"
              />
              <button
                type="button"
                onClick={() => {
                  if (!templateName.trim()) return;
                  saveDrawingTemplate(templateName, drawing.style, drawing.tool);
                  setTemplateName('');
                  setPopover(null);
                }}
                className="px-2 py-1 bg-[#2962FF] text-white rounded text-[11px]"
              >
                Save
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Multi-Timeframe Visibility */}
      <div className="relative shrink-0">
        <button
          type="button"
          onClick={() => setPopover(popover === 'mtf' ? null : 'mtf')}
          title="Multi-Timeframe Visibility"
          aria-label="Multi-Timeframe Visibility"
          className="p-1 rounded hover:bg-[#2E2E2E] text-[#DBDBDB]"
        >
          <Clock className="w-3.5 h-3.5" />
        </button>

        {popover === 'mtf' && (
          <div className="absolute right-0 bottom-full mb-2 sm:bottom-auto sm:top-full sm:mt-2 w-48 bg-[#1E1E1E] border border-[#2E2E2E] rounded shadow-2xl p-2 z-50">
            <div className="text-[11px] font-semibold text-[#787B86] mb-1.5">Visible on Timeframes</div>
            <div className="grid grid-cols-3 gap-1">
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
                    className={`px-1.5 py-1 rounded text-[11px] font-mono ${
                      checked ? 'bg-[#2962FF] text-white' : 'bg-[#0F0F0F] text-[#787B86]'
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

      {/* Clone, Lock, Z-Order, Delete */}
      <button
        type="button"
        onClick={() => duplicateDrawing(drawing.id)}
        title="Clone Drawing (Ctrl+D / Ctrl+Drag)"
        aria-label="Clone Drawing"
        className="p-1 rounded hover:bg-[#2E2E2E] text-[#DBDBDB]"
      >
        <Copy className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={() => updateDrawing(drawing.id, { locked: !drawing.locked }, true)}
        title={drawing.locked ? 'Unlock Drawing' : 'Lock Drawing'}
        aria-label="Toggle Drawing Lock"
        className={`p-1 rounded hover:bg-[#2E2E2E] ${drawing.locked ? 'text-[#2962FF]' : 'text-[#DBDBDB]'}`}
      >
        {drawing.locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
      </button>
      <button
        type="button"
        onClick={() => bringDrawingToFront(drawing.id)}
        title="Bring to Front"
        aria-label="Bring to Front"
        className="hidden sm:inline-flex p-1 rounded hover:bg-[#2E2E2E] text-[#DBDBDB]"
      >
        <ArrowUpToLine className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={() => sendDrawingToBack(drawing.id)}
        title="Send to Back"
        aria-label="Send to Back"
        className="hidden sm:inline-flex p-1 rounded hover:bg-[#2E2E2E] text-[#DBDBDB]"
      >
        <ArrowDownToLine className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={() => deleteDrawing(drawing.id)}
        title="Delete Drawing (Del)"
        aria-label="Delete Drawing"
        className="p-1 rounded hover:bg-[#2E2E2E] text-[#F23645]"
      >
        <Trash2 className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
