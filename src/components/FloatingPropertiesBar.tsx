import React, { useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpToLine,
  Bookmark,
  Clock,
  Copy,
  Lock,
  PlayCircle,
  Trash2,
  Unlock,
} from 'lucide-react';
import { TIMEFRAMES } from '../data/instruments';
import { useTradingStore } from '../store/useTradingStore';

const SWATCHES = ['#2962FF', '#26A69A', '#EF5350', '#FBC02D', '#FF9800', '#AB47BC', '#D1D4DC', '#787B86'];

export const FloatingPropertiesBar: React.FC = () => {
  const selectedDrawingId = useTradingStore((s) => s.selectedDrawingId);
  const drawings = useTradingStore((s) => s.drawings);
  const drawingTemplates = useTradingStore((s) => s.drawingTemplates);
  const panes = useTradingStore((s) => s.panes);
  const activePaneId = useTradingStore((s) => s.activePaneId);

  const updateDrawing = useTradingStore((s) => s.updateDrawing);
  const deleteDrawing = useTradingStore((s) => s.deleteDrawing);
  const duplicateDrawing = useTradingStore((s) => s.duplicateDrawing);
  const bringDrawingToFront = useTradingStore((s) => s.bringDrawingToFront);
  const sendDrawingToBack = useTradingStore((s) => s.sendDrawingToBack);
  const saveDrawingTemplate = useTradingStore((s) => s.saveDrawingTemplate);
  const placeOrder = useTradingStore((s) => s.placeOrder);

  const [popover, setPopover] = useState<null | 'templates' | 'mtf'>(null);
  const [templateName, setTemplateName] = useState('');

  const drawing = drawings.find((d) => d.id === selectedDrawingId);
  if (!drawing) return null;

  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];
  const isPositionTool = drawing.tool === 'long_position' || drawing.tool === 'short_position';
  const isRect = drawing.tool === 'rectangle';
  const isFib = drawing.tool === 'fib_retracement';
  const hasText =
    drawing.tool === 'text' ||
    drawing.tool === 'anchored_text' ||
    drawing.tool === 'note' ||
    drawing.tool === 'price_note' ||
    drawing.tool === 'callout' ||
    drawing.tool === 'signpost' ||
    drawing.tool === 'rectangle';

  const patchStyle = (partial: Partial<typeof drawing.style>) => {
    updateDrawing(drawing.id, { style: { ...drawing.style, ...partial } }, true);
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

  return (
    <div
      data-testid="floating-properties-bar"
      className="fixed top-[54px] left-1/2 -translate-x-1/2 z-30 flex flex-wrap items-center gap-1.5 bg-[#1E222D] border border-[#2A2E39] rounded shadow-2xl px-2.5 py-1.5 text-xs select-none max-w-[92vw]"
    >
      {/* Stroke Color */}
      <label className="flex items-center gap-1 text-[#787B86]" title="Stroke Color">
        <span>Line</span>
        <input
          type="color"
          value={drawing.style.strokeColor}
          onChange={(e) => patchStyle({ strokeColor: e.target.value })}
          className="w-5 h-5 rounded border border-[#2A2E39] bg-transparent cursor-pointer"
        />
      </label>

      {/* Quick Swatches */}
      <div className="hidden sm:flex items-center gap-1">
        {SWATCHES.slice(0, 5).map((col) => (
          <button
            key={col}
            type="button"
            onClick={() => patchStyle({ strokeColor: col, fillColor: col })}
            aria-label={`Color ${col}`}
            className="w-3.5 h-3.5 rounded-full border border-white/15"
            style={{ backgroundColor: col }}
          />
        ))}
      </div>

      <div className="w-px h-4 bg-[#2A2E39]" />

      {/* Fill Opacity */}
      <label className="flex items-center gap-1 text-[#787B86]" title="Fill Opacity">
        <span>Fill</span>
        <input
          type="range"
          min={0}
          max={0.6}
          step={0.05}
          value={drawing.style.fillOpacity}
          onChange={(e) => patchStyle({ fillOpacity: Number(e.target.value) })}
          className="w-12 accent-[#2962FF]"
        />
      </label>

      {/* Thickness 1px - 4px */}
      <select
        aria-label="Line Thickness"
        value={drawing.style.lineWidth}
        onChange={(e) => patchStyle({ lineWidth: Number(e.target.value) })}
        className="bg-[#131722] border border-[#2A2E39] rounded px-1.5 py-0.5 text-[11px] font-mono text-[#D1D4DC]"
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
        className="bg-[#131722] border border-[#2A2E39] rounded px-1.5 py-0.5 text-[11px] text-[#D1D4DC]"
      >
        <option value="solid">Solid</option>
        <option value="dashed">Dashed</option>
        <option value="dotted">Dotted</option>
      </select>

      {/* Rectangle OB/FVG toggles */}
      {isRect && (
        <>
          <button
            type="button"
            onClick={() => patchStyle({ showMidline: !drawing.style.showMidline })}
            className={`px-1.5 py-0.5 rounded text-[11px] ${
              drawing.style.showMidline ? 'bg-[#2962FF] text-white' : 'bg-[#2A2E39] text-[#D1D4DC]'
            }`}
          >
            Midline
          </button>
          <button
            type="button"
            onClick={() => patchStyle({ extendRight: !drawing.style.extendRight })}
            className={`px-1.5 py-0.5 rounded text-[11px] ${
              drawing.style.extendRight ? 'bg-[#2962FF] text-white' : 'bg-[#2A2E39] text-[#D1D4DC]'
            }`}
          >
            Extend R
          </button>
        </>
      )}

      {/* Fib Retracement toggles */}
      {isFib && (
        <>
          <button
            type="button"
            onClick={() => patchStyle({ reverseFib: !drawing.style.reverseFib })}
            className={`px-1.5 py-0.5 rounded text-[11px] ${
              drawing.style.reverseFib ? 'bg-[#2962FF] text-white' : 'bg-[#2A2E39] text-[#D1D4DC]'
            }`}
          >
            Reverse
          </button>
          <button
            type="button"
            onClick={() => patchStyle({ showPrices: drawing.style.showPrices === false })}
            className={`px-1.5 py-0.5 rounded text-[11px] ${
              drawing.style.showPrices !== false ? 'bg-[#2962FF] text-white' : 'bg-[#2A2E39] text-[#D1D4DC]'
            }`}
          >
            Prices
          </button>
        </>
      )}

      {/* Inline Text Editor */}
      {hasText && (
        <input
          type="text"
          value={drawing.text ?? ''}
          placeholder="Label..."
          onChange={(e) => updateDrawing(drawing.id, { text: e.target.value })}
          className="w-24 bg-[#131722] border border-[#2A2E39] rounded px-1.5 py-0.5 text-[11px] text-[#D1D4DC] focus:outline-none focus:border-[#2962FF]"
        />
      )}

      {/* One-Click Create Order from Long/Short Position Tool */}
      {isPositionTool && (
        <button
          type="button"
          onClick={handleCreateOrderFromDrawing}
          className="flex items-center gap-1 px-2 py-1 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white text-[11px] font-semibold"
        >
          <PlayCircle className="w-3.5 h-3.5" />
          <span>Create Order</span>
        </button>
      )}

      <div className="w-px h-4 bg-[#2A2E39]" />

      {/* Drawing Templates */}
      <div className="relative">
        <button
          type="button"
          onClick={() => setPopover(popover === 'templates' ? null : 'templates')}
          title="Drawing Style Templates"
          className="flex items-center gap-1 px-1.5 py-1 rounded hover:bg-[#2A2E39] text-[#D1D4DC]"
        >
          <Bookmark className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Templates</span>
        </button>

        {popover === 'templates' && (
          <div className="absolute right-0 mt-2 w-56 bg-[#1E222D] border border-[#2A2E39] rounded shadow-2xl p-2 z-50">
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
                  className="w-full text-left px-2 py-1 rounded hover:bg-[#2A2E39] text-xs text-[#D1D4DC] flex items-center justify-between"
                >
                  <span>{tpl.name}</span>
                  <span
                    className="w-2.5 h-2.5 rounded-full"
                    style={{ backgroundColor: tpl.style.strokeColor || '#2962FF' }}
                  />
                </button>
              ))}
            </div>
            <div className="border-t border-[#2A2E39] my-2" />
            <div className="flex gap-1">
              <input
                type="text"
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
                placeholder="Save preset name..."
                className="flex-1 bg-[#131722] border border-[#2A2E39] rounded px-1.5 py-1 text-[11px] text-[#D1D4DC]"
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
      <div className="relative">
        <button
          type="button"
          onClick={() => setPopover(popover === 'mtf' ? null : 'mtf')}
          title="Multi-Timeframe Visibility"
          className="flex items-center gap-1 px-1.5 py-1 rounded hover:bg-[#2A2E39] text-[#D1D4DC]"
        >
          <Clock className="w-3.5 h-3.5" />
          <span className="hidden md:inline">MTF</span>
        </button>

        {popover === 'mtf' && (
          <div className="absolute right-0 mt-2 w-48 bg-[#1E222D] border border-[#2A2E39] rounded shadow-2xl p-2 z-50">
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
                      checked ? 'bg-[#2962FF] text-white' : 'bg-[#131722] text-[#787B86]'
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
        title="Clone Drawing (Ctrl+Drag)"
        aria-label="Clone Drawing"
        className="p-1 rounded hover:bg-[#2A2E39] text-[#D1D4DC]"
      >
        <Copy className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={() => updateDrawing(drawing.id, { locked: !drawing.locked })}
        title={drawing.locked ? 'Unlock Drawing' : 'Lock Drawing'}
        aria-label="Toggle Drawing Lock"
        className={`p-1 rounded hover:bg-[#2A2E39] ${drawing.locked ? 'text-[#2962FF]' : 'text-[#D1D4DC]'}`}
      >
        {drawing.locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
      </button>
      <button
        type="button"
        onClick={() => bringDrawingToFront(drawing.id)}
        title="Bring to Front"
        aria-label="Bring to Front"
        className="p-1 rounded hover:bg-[#2A2E39] text-[#D1D4DC]"
      >
        <ArrowUpToLine className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={() => sendDrawingToBack(drawing.id)}
        title="Send to Back"
        aria-label="Send to Back"
        className="p-1 rounded hover:bg-[#2A2E39] text-[#D1D4DC]"
      >
        <ArrowDownToLine className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={() => deleteDrawing(drawing.id)}
        title="Delete Drawing"
        aria-label="Delete Drawing"
        className="p-1 rounded hover:bg-[#2A2E39] text-[#EF5350]"
      >
        <Trash2 className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
