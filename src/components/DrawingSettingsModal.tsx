import React, { useState } from 'react';
import { Plus, RotateCcw, Sliders, Trash2, X } from 'lucide-react';
import { INSTRUMENTS, TIMEFRAMES } from '../data/instruments';
import { DEFAULT_FIB_LEVELS, createDefaultDrawingStyle } from '../drawings/catalog';
import { useTradingStore } from '../store/useTradingStore';

const COLOR_SWATCHES = [
  '#2962FF',
  '#089981',
  '#F23645',
  '#FBC02D',
  '#FF9800',
  '#AB47BC',
  '#26C6DA',
  '#DBDBDB',
  '#787B86',
  '#FFFFFF',
];

function unixToUtcInput(sec: number): string {
  try {
    return new Date(sec * 1000).toISOString().slice(0, 16);
  } catch {
    return '';
  }
}

function utcInputToUnix(val: string, fallback: number): number {
  const ms = Date.parse(`${val}Z`);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : fallback;
}

export const DrawingSettingsModal: React.FC = () => {
  const editingId = useTradingStore((s) => s.editingDrawingSettingsId);
  const drawings = useTradingStore((s) => s.drawings);
  const updateDrawing = useTradingStore((s) => s.updateDrawing);
  const setEditingDrawingSettingsId = useTradingStore((s) => s.setEditingDrawingSettingsId);

  const [tab, setTab] = useState<'style' | 'coordinates' | 'visibility'>('style');
  const [newFibRatio, setNewFibRatio] = useState('0.886');

  const drawing = editingId ? drawings.find((d) => d.id === editingId) : null;
  if (!drawing) return null;

  const spec = INSTRUMENTS[drawing.symbol];
  const isPosition = drawing.tool === 'long_position' || drawing.tool === 'short_position';
  const isRect = drawing.tool === 'rectangle';
  const isFib = drawing.tool === 'fib_retracement';
  const supportsExtend = [
    'trend_line',
    'info_line',
    'trend_angle',
    'parallel_channel',
    'flat_channel',
    'disjoint_channel',
    'rectangle',
    'fib_retracement',
    'fib_extension',
    'frvp',
  ].includes(drawing.tool);

  const supportsMidline = ['rectangle', 'parallel_channel', 'flat_channel', 'disjoint_channel'].includes(
    drawing.tool
  );

  const supportsFill = [
    'rectangle',
    'rotated_rectangle',
    'circle',
    'ellipse',
    'triangle',
    'arc',
    'parallel_channel',
    'flat_channel',
    'disjoint_channel',
    'fib_retracement',
    'gann_box',
    'price_range',
    'date_range',
    'date_price_range',
  ].includes(drawing.tool);

  const patchStyle = (partial: Partial<typeof drawing.style>) => {
    updateDrawing(drawing.id, { style: { ...drawing.style, ...partial } }, true);
  };

  const fibLevels = drawing.style.fibLevels ?? DEFAULT_FIB_LEVELS;
  const strokeAlpha = drawing.style.showBorder === false ? 0 : (drawing.style.strokeOpacity ?? 1);
  const borderVisible =
    drawing.style.showBorder !== false && strokeAlpha > 0 && drawing.style.lineWidth > 0;
  const fillAlpha = drawing.style.showFill === false ? 0 : drawing.style.fillOpacity;
  const midlineEnabled =
    drawing.tool === 'rectangle'
      ? Boolean(drawing.style.showMidline)
      : drawing.style.showMidline !== false;
  const midlineAlpha = drawing.style.midlineOpacity ?? 0.85;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawing-settings-title"
      data-testid="drawing-settings-modal"
      className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => setEditingDrawingSettingsId(null)}
    >
      <div
        className="w-full max-w-[490px] max-h-[90dvh] flex flex-col bg-[#1E1E1E] border border-[#2E2E2E] rounded-t-xl sm:rounded-lg shadow-2xl overflow-hidden text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#2E2E2E]">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-[#2962FF]" />
            <h2 id="drawing-settings-title" className="text-sm font-semibold text-[#F2F2F2]">
              {drawing.name} Settings
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setEditingDrawingSettingsId(null)}
            aria-label="Close drawing settings"
            className="p-1 rounded text-[#9598A1] hover:text-white hover:bg-[#2E2E2E]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-[#2E2E2E] px-4 gap-5 bg-[#181C27]">
          {(['style', 'coordinates', 'visibility'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`py-2.5 text-xs font-medium capitalize border-b-2 transition-colors ${
                tab === t
                  ? 'border-[#2962FF] text-[#F2F2F2]'
                  : 'border-transparent text-[#787B86] hover:text-[#DBDBDB]'
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        {/* Tab Body */}
        <div className="flex-1 min-h-0 p-4 overflow-y-auto space-y-4 pb-[env(safe-area-inset-bottom)]">
          {tab === 'style' && (
            <>
              {/* Border / Line Section (Toggle + Color + Opacity 0-100% + Width + Style) */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-[#F2F2F2] font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      data-testid="settings-border-toggle"
                      checked={borderVisible}
                      onChange={(e) =>
                        patchStyle({
                          showBorder: e.target.checked,
                          strokeOpacity: e.target.checked
                            ? strokeAlpha > 0
                              ? strokeAlpha
                              : 1
                            : 0,
                          lineWidth: e.target.checked
                            ? Math.max(1, drawing.style.lineWidth || 1)
                            : drawing.style.lineWidth,
                        })
                      }
                      className="accent-[#2962FF]"
                    />
                    <span>{isRect ? 'Border' : 'Line / Border'}</span>
                    {!borderVisible && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#2E2E2E] text-[#9598A1] font-normal">
                        Hidden
                      </span>
                    )}
                  </label>
                  <div className="flex items-center gap-2">
                    {isRect && borderVisible && (
                      <button
                        type="button"
                        data-testid="settings-remove-border-btn"
                        onClick={() => patchStyle({ showBorder: false, strokeOpacity: 0 })}
                        className="px-2 py-0.5 rounded bg-[#2E2E2E] hover:bg-[#F23645]/20 hover:text-[#FF8A80] text-[#9598A1] text-[10px] font-medium transition-colors"
                      >
                        Remove
                      </button>
                    )}
                    <input
                      type="color"
                      aria-label="Line color"
                      value={drawing.style.strokeColor}
                      onChange={(e) =>
                        patchStyle({
                          strokeColor: e.target.value,
                          showBorder: true,
                          strokeOpacity: strokeAlpha === 0 ? 1 : strokeAlpha,
                          lineWidth: Math.max(1, drawing.style.lineWidth || 1),
                        })
                      }
                      className="w-6 h-6 rounded border border-[#2E2E2E] bg-transparent cursor-pointer"
                    />
                    <span className="font-mono text-[11px] text-[#DBDBDB] uppercase">
                      {drawing.style.strokeColor}
                    </span>
                  </div>
                </div>

                <div className={`space-y-2.5 transition-opacity ${borderVisible ? '' : 'opacity-50'}`}>
                <div className="flex items-center gap-1.5">
                  {COLOR_SWATCHES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() =>
                        patchStyle({
                          strokeColor: c,
                          showBorder: true,
                          strokeOpacity: strokeAlpha === 0 ? 1 : strokeAlpha,
                          lineWidth: Math.max(1, drawing.style.lineWidth || 1),
                        })
                      }
                      aria-label={`Border swatch ${c}`}
                      className={`w-5 h-5 rounded-sm border ${
                        drawing.style.strokeColor.toLowerCase() === c.toLowerCase()
                          ? 'border-white scale-110'
                          : 'border-white/15'
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>

                {/* Border Opacity 0% - 100% */}
                <div className="space-y-1">
                  <div className="flex justify-between text-[#9598A1]">
                    <span>Border Opacity</span>
                    <span data-testid="settings-border-opacity-val" className="font-mono text-[#DBDBDB]">
                      {Math.round(strokeAlpha * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    data-testid="settings-border-opacity"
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
                      });
                    }}
                    className="w-full accent-[#2962FF]"
                  />
                </div>

                {/* Line Width & Style */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[#9598A1] block">Line Width</label>
                    <div className={`grid gap-1 ${isRect ? 'grid-cols-5' : 'grid-cols-4'}`}>
                      {isRect && (
                        <button
                          type="button"
                          data-testid="settings-border-width-none"
                          onClick={() => patchStyle({ lineWidth: 0, showBorder: false, strokeOpacity: 0 })}
                          className={`py-1 rounded font-mono text-[10px] border ${
                            !borderVisible
                              ? 'bg-[#2962FF] border-[#2962FF] text-white'
                              : 'bg-[#0F0F0F] border-[#2E2E2E] text-[#DBDBDB] hover:bg-[#2E2E2E]'
                          }`}
                        >
                          None
                        </button>
                      )}
                      {[1, 2, 3, 4].map((w) => (
                        <button
                          key={w}
                          type="button"
                          onClick={() =>
                            patchStyle({
                              lineWidth: w,
                              showBorder: true,
                              strokeOpacity: strokeAlpha === 0 ? 1 : strokeAlpha,
                            })
                          }
                          className={`py-1 rounded font-mono text-[11px] border ${
                            borderVisible && drawing.style.lineWidth === w
                              ? 'bg-[#2962FF] border-[#2962FF] text-white'
                              : 'bg-[#0F0F0F] border-[#2E2E2E] text-[#DBDBDB] hover:bg-[#2E2E2E]'
                          }`}
                        >
                          {w}px
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[#9598A1] block">Line Style</label>
                    <div className="grid grid-cols-3 gap-1">
                      {(['solid', 'dashed', 'dotted'] as const).map((ls) => (
                        <button
                          key={ls}
                          type="button"
                          onClick={() => patchStyle({ lineStyle: ls })}
                          className={`py-1 rounded capitalize text-[11px] border ${
                            drawing.style.lineStyle === ls
                              ? 'bg-[#2962FF] border-[#2962FF] text-white'
                              : 'bg-[#0F0F0F] border-[#2E2E2E] text-[#DBDBDB] hover:bg-[#2E2E2E]'
                          }`}
                        >
                          {ls}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
                </div>
              </div>

              {/* Background / Fill Section */}
              {supportsFill && (
                <div className="space-y-2.5 pt-3 border-t border-[#2E2E2E]">
                  <div className="flex items-center justify-between">
                    <label className="flex items-center gap-2 text-[#F2F2F2] font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        data-testid="settings-fill-toggle"
                        checked={drawing.style.showFill !== false && fillAlpha > 0}
                        onChange={(e) =>
                          patchStyle({
                            showFill: e.target.checked,
                            fillOpacity: e.target.checked ? Math.max(0.15, drawing.style.fillOpacity) : 0,
                          })
                        }
                        className="accent-[#2962FF]"
                      />
                      <span>Background Fill</span>
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        aria-label="Fill color"
                        value={drawing.style.fillColor}
                        onChange={(e) =>
                          patchStyle({
                            fillColor: e.target.value,
                            showFill: true,
                            fillOpacity: fillAlpha === 0 ? 0.18 : fillAlpha,
                          })
                        }
                        className="w-6 h-6 rounded border border-[#2E2E2E] bg-transparent cursor-pointer"
                      />
                      <span className="font-mono text-[11px] text-[#DBDBDB] uppercase">
                        {drawing.style.fillColor}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[#9598A1]">
                      <span>Fill Opacity</span>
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
                        patchStyle({ fillOpacity: v, showFill: v > 0 });
                      }}
                      className="w-full accent-[#2962FF]"
                    />
                  </div>
                </div>
              )}

              {/* Middle Line (50%) Section (Full Customization like TradingView) */}
              {supportsMidline && (
                <div className="space-y-2.5 pt-3 border-t border-[#2E2E2E]">
                  <div className="flex items-center justify-between">
                    <label className="flex items-center gap-2 text-[#F2F2F2] font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        data-testid="settings-midline-toggle"
                        checked={midlineEnabled}
                        onChange={(e) => patchStyle({ showMidline: e.target.checked })}
                        className="accent-[#2962FF]"
                      />
                      <span>Middle Line (50%)</span>
                    </label>
                    {midlineEnabled && (
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          aria-label="Midline color"
                          value={drawing.style.midlineColor || drawing.style.strokeColor}
                          onChange={(e) => patchStyle({ midlineColor: e.target.value })}
                          className="w-6 h-6 rounded border border-[#2E2E2E] bg-transparent cursor-pointer"
                        />
                        <span className="font-mono text-[11px] text-[#DBDBDB] uppercase">
                          {drawing.style.midlineColor || drawing.style.strokeColor}
                        </span>
                      </div>
                    )}
                  </div>

                  {midlineEnabled && (
                    <div className="space-y-2 pl-5">
                      <div className="space-y-1">
                        <div className="flex justify-between text-[#9598A1]">
                          <span>Midline Opacity</span>
                          <span className="font-mono text-[#DBDBDB]">
                            {Math.round(midlineAlpha * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          aria-label="Midline Opacity"
                          min={0}
                          max={1}
                          step={0.05}
                          value={midlineAlpha}
                          onChange={(e) => patchStyle({ midlineOpacity: Number(e.target.value) })}
                          className="w-full accent-[#2962FF]"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="text-[#9598A1] block">Midline Width</label>
                          <div className="grid grid-cols-4 gap-1">
                            {[1, 2, 3, 4].map((w) => (
                              <button
                                key={w}
                                type="button"
                                onClick={() => patchStyle({ midlineWidth: w })}
                                className={`py-1 rounded font-mono text-[11px] border ${
                                  (drawing.style.midlineWidth ?? 1) === w
                                    ? 'bg-[#2962FF] border-[#2962FF] text-white'
                                    : 'bg-[#0F0F0F] border-[#2E2E2E] text-[#DBDBDB] hover:bg-[#2E2E2E]'
                                }`}
                              >
                                {w}px
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="space-y-1">
                          <label className="text-[#9598A1] block">Midline Style</label>
                          <div className="grid grid-cols-3 gap-1">
                            {(['solid', 'dashed', 'dotted'] as const).map((ls) => (
                              <button
                                key={ls}
                                type="button"
                                onClick={() => patchStyle({ midlineStyle: ls })}
                                className={`py-1 rounded capitalize text-[11px] border ${
                                  (drawing.style.midlineStyle ?? 'dashed') === ls
                                    ? 'bg-[#2962FF] border-[#2962FF] text-white'
                                    : 'bg-[#0F0F0F] border-[#2E2E2E] text-[#DBDBDB] hover:bg-[#2E2E2E]'
                                }`}
                              >
                                {ls}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Extend toggles */}
              {supportsExtend && (
                <div className="flex flex-wrap gap-4 pt-3 border-t border-[#2E2E2E]">
                  <label className="flex items-center gap-2 text-[#DBDBDB] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!drawing.style.extendLeft}
                      onChange={(e) => patchStyle({ extendLeft: e.target.checked })}
                      className="accent-[#2962FF]"
                    />
                    <span>Extend Left</span>
                  </label>
                  <label className="flex items-center gap-2 text-[#DBDBDB] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!drawing.style.extendRight}
                      onChange={(e) => patchStyle({ extendRight: e.target.checked })}
                      className="accent-[#2962FF]"
                    />
                    <span>Extend Right</span>
                  </label>
                </div>
              )}

              {/* Text Label & Typography */}
              <div className="space-y-2.5 pt-3 border-t border-[#2E2E2E]">
                <div className="flex items-center justify-between">
                  <label className="text-[#F2F2F2] font-medium">Text &amp; Typography</label>
                  <label className="flex items-center gap-1.5 text-[11px] text-[#9598A1]">
                    <span>Color</span>
                    <input
                      type="color"
                      aria-label="Text color"
                      value={drawing.style.textColor || drawing.style.strokeColor}
                      onChange={(e) => patchStyle({ textColor: e.target.value })}
                      className="w-5 h-5 rounded border border-[#2E2E2E] bg-transparent cursor-pointer"
                    />
                  </label>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={drawing.text ?? ''}
                    placeholder="Optional chart label..."
                    onChange={(e) => updateDrawing(drawing.id, { text: e.target.value }, false)}
                    className="flex-1 bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2.5 py-1.5 text-xs text-[#F2F2F2] focus:outline-none focus:border-[#2962FF]"
                  />
                  <select
                    aria-label="Font size"
                    value={drawing.style.fontSize || (isFib ? 13 : 12)}
                    onChange={(e) => patchStyle({ fontSize: Number(e.target.value) })}
                    className="bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1.5 text-xs font-mono text-[#DBDBDB]"
                  >
                    {[10, 11, 12, 13, 14, 16, 18, 20, 24, 28].map((sz) => (
                      <option key={sz} value={sz}>
                        {sz}px
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => patchStyle({ bold: !drawing.style.bold })}
                    aria-label="Bold text"
                    className={`w-7 h-7 rounded font-bold border ${
                      drawing.style.bold
                        ? 'bg-[#2962FF] border-[#2962FF] text-white'
                        : 'bg-[#0F0F0F] border-[#2E2E2E] text-[#DBDBDB]'
                    }`}
                  >
                    B
                  </button>
                  <button
                    type="button"
                    onClick={() => patchStyle({ italic: !drawing.style.italic })}
                    aria-label="Italic text"
                    className={`w-7 h-7 rounded italic border ${
                      drawing.style.italic
                        ? 'bg-[#2962FF] border-[#2962FF] text-white'
                        : 'bg-[#0F0F0F] border-[#2E2E2E] text-[#DBDBDB]'
                    }`}
                  >
                    I
                  </button>
                </div>

                {/* Rectangle Text Alignment (Top/Middle/Bottom & Left/Center/Right) */}
                {isRect && (
                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div className="space-y-1">
                      <span className="text-[#9598A1] block">Text Vertical Align</span>
                      <div className="grid grid-cols-3 gap-1">
                        {(['top', 'middle', 'bottom'] as const).map((v) => (
                          <button
                            key={v}
                            type="button"
                            onClick={() => patchStyle({ textAlignV: v })}
                            className={`py-1 rounded capitalize text-[11px] border ${
                              (drawing.style.textAlignV ?? 'top') === v
                                ? 'bg-[#2962FF] border-[#2962FF] text-white'
                                : 'bg-[#0F0F0F] border-[#2E2E2E] text-[#DBDBDB] hover:bg-[#2E2E2E]'
                            }`}
                          >
                            {v}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-1">
                      <span className="text-[#9598A1] block">Text Horizontal Align</span>
                      <div className="grid grid-cols-3 gap-1">
                        {(['left', 'center', 'right'] as const).map((h) => (
                          <button
                            key={h}
                            type="button"
                            onClick={() => patchStyle({ textAlignH: h })}
                            className={`py-1 rounded capitalize text-[11px] border ${
                              (drawing.style.textAlignH ?? 'left') === h
                                ? 'bg-[#2962FF] border-[#2962FF] text-white'
                                : 'bg-[#0F0F0F] border-[#2E2E2E] text-[#DBDBDB] hover:bg-[#2E2E2E]'
                            }`}
                          >
                            {h}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Fib Retracement Custom Levels & Label Options */}
              {isFib && (
                <div className="space-y-3 pt-3 border-t border-[#2E2E2E]">
                  <div className="flex items-center justify-between">
                    <span className="text-[#F2F2F2] font-medium">Fibonacci Levels &amp; Labels</span>
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="flex items-center gap-1.5 text-[#DBDBDB] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={drawing.style.showFibTrendline !== false}
                          onChange={(e) => patchStyle({ showFibTrendline: e.target.checked })}
                          className="accent-[#2962FF]"
                        />
                        <span>Trend Line</span>
                      </label>
                      <label className="flex items-center gap-1.5 text-[#DBDBDB] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={!!drawing.style.fibPercentMode}
                          onChange={(e) => patchStyle({ fibPercentMode: e.target.checked })}
                          className="accent-[#2962FF]"
                        />
                        <span>%</span>
                      </label>
                      <label className="flex items-center gap-1.5 text-[#DBDBDB] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={!!drawing.style.reverseFib}
                          onChange={(e) => patchStyle({ reverseFib: e.target.checked })}
                          className="accent-[#2962FF]"
                        />
                        <span>Reverse</span>
                      </label>
                      <label className="flex items-center gap-1.5 text-[#DBDBDB] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={drawing.style.showPrices !== false}
                          onChange={(e) => patchStyle({ showPrices: e.target.checked })}
                          className="accent-[#2962FF]"
                        />
                        <span>Prices</span>
                      </label>
                    </div>
                  </div>

                  {/* Fib Label Alignment & Position */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <span className="text-[#9598A1] block">Label Horizontal</span>
                      <div className="grid grid-cols-3 gap-1">
                        {(['left', 'center', 'right'] as const).map((h) => (
                          <button
                            key={h}
                            type="button"
                            onClick={() => patchStyle({ fibLabelAlign: h })}
                            className={`py-1 rounded capitalize text-[11px] border ${
                              (drawing.style.fibLabelAlign ?? 'left') === h
                                ? 'bg-[#2962FF] border-[#2962FF] text-white'
                                : 'bg-[#0F0F0F] border-[#2E2E2E] text-[#DBDBDB] hover:bg-[#2E2E2E]'
                            }`}
                          >
                            {h}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-1">
                      <span className="text-[#9598A1] block">Label Vertical</span>
                      <div className="grid grid-cols-3 gap-1">
                        {(['top', 'middle', 'bottom'] as const).map((v) => (
                          <button
                            key={v}
                            type="button"
                            onClick={() => patchStyle({ fibLabelPosition: v })}
                            className={`py-1 rounded capitalize text-[11px] border ${
                              (drawing.style.fibLabelPosition ?? 'top') === v
                                ? 'bg-[#2962FF] border-[#2962FF] text-white'
                                : 'bg-[#0F0F0F] border-[#2E2E2E] text-[#DBDBDB] hover:bg-[#2E2E2E]'
                            }`}
                          >
                            {v}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 max-h-40 overflow-y-auto pr-1">
                    {fibLevels.map((lv, idx) => (
                      <div
                        key={`${lv.level}-${idx}`}
                        className="flex items-center gap-1.5 bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1"
                      >
                        <input
                          type="checkbox"
                          checked={lv.visible}
                          onChange={(e) => {
                            const next = fibLevels.map((item, i) =>
                              i === idx ? { ...item, visible: e.target.checked } : item
                            );
                            patchStyle({ fibLevels: next });
                          }}
                          className="accent-[#2962FF]"
                        />
                        <input
                          type="number"
                          step="0.001"
                          value={lv.level}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            if (!Number.isFinite(val)) return;
                            const next = fibLevels.map((item, i) =>
                              i === idx ? { ...item, level: val } : item
                            );
                            patchStyle({ fibLevels: next });
                          }}
                          className="w-16 bg-transparent font-mono text-[11px] text-[#F2F2F2] focus:outline-none"
                        />
                        <input
                          type="color"
                          value={lv.color}
                          onChange={(e) => {
                            const next = fibLevels.map((item, i) =>
                              i === idx ? { ...item, color: e.target.value } : item
                            );
                            patchStyle({ fibLevels: next });
                          }}
                          className="w-4 h-4 rounded border border-[#2E2E2E] bg-transparent cursor-pointer ml-auto"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const next = fibLevels.filter((_, i) => i !== idx);
                            if (next.length > 0) patchStyle({ fibLevels: next });
                          }}
                          aria-label={`Remove fib level ${lv.level}`}
                          className="text-[#787B86] hover:text-[#F23645]"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5 pt-1">
                    <input
                      type="number"
                      step="0.001"
                      value={newFibRatio}
                      onChange={(e) => setNewFibRatio(e.target.value)}
                      placeholder="Add ratio (e.g. 0.886)"
                      className="flex-1 bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1 font-mono text-[11px] text-[#F2F2F2]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const num = parseFloat(newFibRatio);
                        if (!Number.isFinite(num)) return;
                        patchStyle({
                          fibLevels: [...fibLevels, { level: num, color: '#2962FF', visible: true }],
                        });
                      }}
                      className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#2E2E2E] hover:bg-[#3D3D3D] text-[#F2F2F2]"
                    >
                      <Plus className="w-3 h-3" />
                      Add Level
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {tab === 'coordinates' && (
            <div className="space-y-3">
              {isPosition && drawing.positionMeta && (
                <div className="space-y-2.5 pb-3 border-b border-[#2E2E2E]">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#9598A1]">
                    Position Risk &amp; Levels
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="space-y-1">
                      <span className="text-[#9598A1] block">Entry Price</span>
                      <input
                        type="number"
                        step={spec.tickSize}
                        value={drawing.points[0]?.price ?? 0}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (!Number.isFinite(v)) return;
                          updateDrawing(
                            drawing.id,
                            {
                              points: drawing.points.map((pt) => ({ ...pt, price: v })),
                            },
                            true
                          );
                        }}
                        className="w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1.5 font-mono text-[#F2F2F2]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[#9598A1] block">Risk % of Account</span>
                      <input
                        type="number"
                        step="0.25"
                        min="0.1"
                        max="25"
                        value={drawing.positionMeta.riskPercent}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (!Number.isFinite(v) || v <= 0) return;
                          updateDrawing(
                            drawing.id,
                            { positionMeta: { ...drawing.positionMeta!, riskPercent: v } },
                            true
                          );
                        }}
                        className="w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1.5 font-mono text-[#F2F2F2]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[#089981] block">Profit Target (TP)</span>
                      <input
                        type="number"
                        step={spec.tickSize}
                        value={drawing.positionMeta.targetPrice}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (!Number.isFinite(v)) return;
                          updateDrawing(
                            drawing.id,
                            { positionMeta: { ...drawing.positionMeta!, targetPrice: v } },
                            true
                          );
                        }}
                        className="w-full bg-[#0F0F0F] border border-[#089981]/50 rounded px-2 py-1.5 font-mono text-[#F2F2F2]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[#F23645] block">Stop Loss (SL)</span>
                      <input
                        type="number"
                        step={spec.tickSize}
                        value={drawing.positionMeta.stopPrice}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (!Number.isFinite(v)) return;
                          updateDrawing(
                            drawing.id,
                            { positionMeta: { ...drawing.positionMeta!, stopPrice: v } },
                            true
                          );
                        }}
                        className="w-full bg-[#0F0F0F] border border-[#F23645]/50 rounded px-2 py-1.5 font-mono text-[#F2F2F2]"
                      />
                    </label>
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#9598A1]">
                  Anchor Points (Price &amp; UTC Time)
                </div>
                {drawing.points.map((pt, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <span className="col-span-2 text-[#787B86] font-mono">#{idx + 1}</span>
                    <input
                      type="number"
                      aria-label={`Point ${idx + 1} price`}
                      step={spec.tickSize}
                      value={Number(pt.price.toFixed(spec.decimals))}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        if (!Number.isFinite(val)) return;
                        const next = drawing.points.map((p, i) => (i === idx ? { ...p, price: val } : p));
                        updateDrawing(drawing.id, { points: next }, true);
                      }}
                      className="col-span-4 bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1.5 font-mono text-[11px] text-[#F2F2F2]"
                    />
                    <input
                      type="datetime-local"
                      aria-label={`Point ${idx + 1} time`}
                      value={unixToUtcInput(pt.time)}
                      onChange={(e) => {
                        const nextTime = utcInputToUnix(e.target.value, pt.time);
                        const next = drawing.points.map((p, i) => (i === idx ? { ...p, time: nextTime } : p));
                        updateDrawing(drawing.id, { points: next }, true);
                      }}
                      className="col-span-6 bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1.5 font-mono text-[11px] text-[#F2F2F2]"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'visibility' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[#9598A1]">Show on Timeframes</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => updateDrawing(drawing.id, { visibleTimeframes: [...TIMEFRAMES] }, true)}
                    className="px-2 py-0.5 rounded bg-[#2E2E2E] hover:bg-[#3D3D3D] text-[11px] text-[#DBDBDB]"
                  >
                    All
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateDrawing(
                        drawing.id,
                        { visibleTimeframes: ['1m', '3m', '5m', '15m', '30m', '1H'] },
                        true
                      )
                    }
                    className="px-2 py-0.5 rounded bg-[#2E2E2E] hover:bg-[#3D3D3D] text-[11px] text-[#DBDBDB]"
                  >
                    Intraday
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateDrawing(drawing.id, { visibleTimeframes: ['4H', '1D', '1W', '1M'] }, true)
                    }
                    className="px-2 py-0.5 rounded bg-[#2E2E2E] hover:bg-[#3D3D3D] text-[11px] text-[#DBDBDB]"
                  >
                    HTF
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-5 gap-1.5">
                {TIMEFRAMES.map((tf) => {
                  const active = drawing.visibleTimeframes.includes(tf);
                  return (
                    <button
                      key={tf}
                      type="button"
                      onClick={() => {
                        const next = active
                          ? drawing.visibleTimeframes.filter((x) => x !== tf)
                          : [...drawing.visibleTimeframes, tf];
                        updateDrawing(drawing.id, { visibleTimeframes: next.length ? next : [tf] }, true);
                      }}
                      className={`py-1.5 rounded font-mono text-[11px] border transition-colors ${
                        active
                          ? 'bg-[#2962FF] border-[#2962FF] text-white font-semibold'
                          : 'bg-[#0F0F0F] border-[#2E2E2E] text-[#787B86] hover:text-[#DBDBDB]'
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

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-t border-[#2E2E2E] bg-[#181C27]">
          <button
            type="button"
            onClick={() => updateDrawing(drawing.id, { style: createDefaultDrawingStyle(drawing.tool) }, true)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#2A2E39] hover:bg-[#363A45] text-[#DBDBDB] text-xs transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Style</span>
          </button>
          <button
            type="button"
            onClick={() => setEditingDrawingSettingsId(null)}
            className="px-4 py-1.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white font-semibold text-xs"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
