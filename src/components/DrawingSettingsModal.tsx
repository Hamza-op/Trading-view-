import React, { useState } from 'react';
import { Plus, Sliders, Trash2, X } from 'lucide-react';
import { INSTRUMENTS, TIMEFRAMES } from '../data/instruments';
import { DEFAULT_FIB_LEVELS } from '../drawings/catalog';
import { useTradingStore } from '../store/useTradingStore';

const COLOR_SWATCHES = [
  '#2962FF',
  '#089981',
  '#F23645',
  '#FBC02D',
  '#FF9800',
  '#AB47BC',
  '#29B6F6',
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

  const patchStyle = (partial: Partial<typeof drawing.style>) => {
    updateDrawing(drawing.id, { style: { ...drawing.style, ...partial } }, true);
  };

  const fibLevels = drawing.style.fibLevels ?? DEFAULT_FIB_LEVELS;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawing-settings-title"
      data-testid="drawing-settings-modal"
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
      onClick={() => setEditingDrawingSettingsId(null)}
    >
      <div
        className="w-full max-w-[460px] bg-[#1E1E1E] border border-[#2E2E2E] rounded-md shadow-2xl overflow-hidden text-xs"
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
        <div className="flex border-b border-[#2E2E2E] px-4 gap-4 bg-[#181C27]">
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
        <div className="p-4 max-h-[62vh] overflow-y-auto space-y-4">
          {tab === 'style' && (
            <>
              {/* Stroke Color & Quick Swatches */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[#9598A1]">Line / Border Color</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      aria-label="Line color"
                      value={drawing.style.strokeColor}
                      onChange={(e) => patchStyle({ strokeColor: e.target.value })}
                      className="w-6 h-6 rounded border border-[#2E2E2E] bg-transparent cursor-pointer"
                    />
                    <span className="font-mono text-[11px] text-[#DBDBDB] uppercase">
                      {drawing.style.strokeColor}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 pt-0.5">
                  {COLOR_SWATCHES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => patchStyle({ strokeColor: c, fillColor: c })}
                      aria-label={`Swatch ${c}`}
                      className={`w-5 h-5 rounded-sm border ${
                        drawing.style.strokeColor.toLowerCase() === c.toLowerCase()
                          ? 'border-white scale-110'
                          : 'border-white/15'
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>

              {/* Line Width & Style */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[#9598A1] block">Line Width</label>
                  <div className="grid grid-cols-4 gap-1">
                    {[1, 2, 3, 4].map((w) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() => patchStyle({ lineWidth: w })}
                        className={`py-1 rounded font-mono text-[11px] border ${
                          drawing.style.lineWidth === w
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

              {/* Fill Color & Opacity */}
              <div className="grid grid-cols-2 gap-3 items-center">
                <div className="flex items-center justify-between">
                  <label className="text-[#9598A1]">Fill Color</label>
                  <input
                    type="color"
                    aria-label="Fill color"
                    value={drawing.style.fillColor}
                    onChange={(e) => patchStyle({ fillColor: e.target.value })}
                    className="w-6 h-6 rounded border border-[#2E2E2E] bg-transparent cursor-pointer"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-[#9598A1]">
                    <span>Fill Opacity</span>
                    <span className="font-mono text-[#DBDBDB]">
                      {Math.round(drawing.style.fillOpacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.7}
                    step={0.05}
                    value={drawing.style.fillOpacity}
                    onChange={(e) => patchStyle({ fillOpacity: Number(e.target.value) })}
                    className="w-full accent-[#2962FF]"
                  />
                </div>
              </div>

              {/* Extend & Midline toggles */}
              {(supportsExtend || supportsMidline) && (
                <div className="flex flex-wrap gap-3 pt-1 border-t border-[#2E2E2E]">
                  {supportsExtend && (
                    <>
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
                    </>
                  )}
                  {supportsMidline && (
                    <label className="flex items-center gap-2 text-[#DBDBDB] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={drawing.style.showMidline !== false && !!drawing.style.showMidline}
                        onChange={(e) => patchStyle({ showMidline: e.target.checked })}
                        className="accent-[#2962FF]"
                      />
                      <span>Show Midline (50%)</span>
                    </label>
                  )}
                </div>
              )}

              {/* Text Label & Typography */}
              <div className="space-y-2 pt-2 border-t border-[#2E2E2E]">
                <label className="text-[#9598A1] block">Text Label</label>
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
                    value={drawing.style.fontSize || 12}
                    onChange={(e) => patchStyle({ fontSize: Number(e.target.value) })}
                    className="bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1.5 text-xs font-mono text-[#DBDBDB]"
                  >
                    {[10, 11, 12, 14, 16, 18, 20].map((sz) => (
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
              </div>

              {/* Fib Retracement Custom Levels Editor */}
              {isFib && (
                <div className="space-y-2 pt-2 border-t border-[#2E2E2E]">
                  <div className="flex items-center justify-between">
                    <span className="text-[#9598A1] font-medium">Fibonacci Levels</span>
                    <div className="flex items-center gap-3">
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
                    Position Risk & Levels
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
                  Anchor Points (Price & UTC Time)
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
        <div className="flex items-center justify-end gap-2 px-4 py-2.5 border-t border-[#2E2E2E] bg-[#181C27]">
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
