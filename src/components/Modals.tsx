import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Database,
  Download,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { AssetClass, ChartType, SymbolId, TimezoneId } from '../data/types';
import { INSTRUMENT_LIST, INSTRUMENTS } from '../data/instruments';
import { exportCandlesToCsv, parseHistoricalData } from '../data/csvParser';
import { PLUGGABLE_CONNECTORS, binanceDataFeed } from '../data/dataFeedAdapter';
import { getImportedChartCandles } from '../data/realDatasetHelpers';
import { fetchChartCandlesWindow } from '../data/marketClient';
import { getHistoryChunkStats } from '../data/db';
import { TIMEZONES } from '../chart/transforms';
import { INDICATOR_CATALOG } from '../indicators/catalog';
import { useTradingStore } from '../store/useTradingStore';
import { GoToDateModal } from './GoToDateModal';

const HANDLED_MODALS = new Set([
  'symbol_search',
  'indicators',
  'settings',
  'data_importer',
  'go_to_date',
]);

export const Modals: React.FC = () => {
  const activeModal = useTradingStore((s) => s.activeModal);
  const setActiveModal = useTradingStore((s) => s.setActiveModal);

  if (!activeModal || !HANDLED_MODALS.has(activeModal)) return null;

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setActiveModal(null);
      }}
      className="fixed inset-0 z-50 bg-black/65 flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      {activeModal === 'symbol_search' && <SymbolSearchModal onClose={() => setActiveModal(null)} />}
      {activeModal === 'indicators' && <IndicatorsModal onClose={() => setActiveModal(null)} />}
      {activeModal === 'settings' && <ChartSettingsModal onClose={() => setActiveModal(null)} />}
      {activeModal === 'data_importer' && <DataImporterModal onClose={() => setActiveModal(null)} />}
      {activeModal === 'go_to_date' && <GoToDateModal onClose={() => setActiveModal(null)} />}
    </div>
  );
};

const SymbolSearchModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'All' | AssetClass>('All');
  const [activeIdx, setActiveIdx] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const activePaneId = useTradingStore((s) => s.activePaneId);
  const panes = useTradingStore((s) => s.panes);
  const serverDatasets = useTradingStore((s) => s.serverDatasets);
  const customDatasets = useTradingStore((s) => s.customDatasets);
  const replayActive = useTradingStore((s) => s.replayActive);
  const blindMode = useTradingStore((s) => s.blindMode);
  const blindRevealed = useTradingStore((s) => s.blindRevealed);
  const setPaneSymbol = useTradingStore((s) => s.setPaneSymbol);
  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];
  const isBlindHidden = replayActive && blindMode && !blindRevealed;

  const filtered = INSTRUMENT_LIST.filter((inst) => {
    if (filter !== 'All' && inst.assetClass !== filter) return false;
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      inst.id.toLowerCase().includes(q) ||
      inst.ticker.toLowerCase().includes(q) ||
      inst.displayName.toLowerCase().includes(q) ||
      inst.description.toLowerCase().includes(q)
    );
  });

  useEffect(() => {
    setActiveIdx(0);
  }, [query, filter]);

  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-sym-idx="${activeIdx}"]`);
    if (el && 'scrollIntoView' in el) {
      (el as HTMLElement).scrollIntoView({ block: 'nearest' });
    }
  }, [activeIdx]);

  const handleSelect = (symbolId: SymbolId) => {
    setPaneSymbol(activePane.id, symbolId);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-label="Symbol Search"
      className="w-full max-w-xl max-h-[88dvh] flex flex-col bg-[#1E1E1E] border border-[#2E2E2E] rounded-t-xl sm:rounded-md shadow-2xl overflow-hidden"
    >
      <div className="flex items-center justify-between px-4 py-3 border-b border-[#2E2E2E]">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-[#DBDBDB]">Symbol Search</h2>
          <span className="hidden sm:inline text-[10px] text-[#787B86]">↑↓ navigate · ↵ select</span>
        </div>
        <button type="button" onClick={onClose} aria-label="Close Symbol Search" className="text-[#9598A1] hover:text-[#DBDBDB]">
          <X className="w-4 h-4" />
        </button>
      </div>

      {isBlindHidden ? (
        <div className="p-6 text-center space-y-2 text-xs text-[#9598A1]">
          <div className="text-[#F59E0B] font-semibold">Blind Mode Active</div>
          <p>Symbol switching is locked while Blind Mode is active so the current instrument stays hidden. Click Reveal on the Replay bar first.</p>
        </div>
      ) : (
        <>
          <div className="p-3 border-b border-[#2E2E2E] space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-[#9598A1] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setActiveIdx((i) => Math.min(Math.max(0, filtered.length - 1), i + 1));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setActiveIdx((i) => Math.max(0, i - 1));
                  } else if (e.key === 'Enter' && filtered[activeIdx]) {
                    e.preventDefault();
                    handleSelect(filtered[activeIdx].id);
                  }
                }}
                placeholder="Search XAUUSD, BTCUSD, USTEC, DE30, EURUSD, USDJPY..."
                className="w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded pl-9 pr-3 py-2 text-xs text-[#DBDBDB] focus:outline-none focus:border-[#2962FF]"
              />
            </div>
            <div className="flex items-center gap-1 flex-wrap">
              {(['All', 'Forex', 'Metals', 'Indices', 'Crypto'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setFilter(cat)}
                  className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                    filter === cat
                      ? 'bg-[#2962FF] text-white'
                      : 'bg-[#0F0F0F] text-[#9598A1] hover:text-[#DBDBDB]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div ref={listRef} className="max-h-80 overflow-y-auto divide-y divide-[#2E2E2E]/60">
            {filtered.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#787B86]">No matching instruments</div>
            ) : (
              filtered.map((inst, idx) => {
                const ds = serverDatasets[inst.id];
                const hasReal = (ds?.barCount ?? 0) > 0;
                const hasCsv = (customDatasets[inst.id]?.length ?? 0) > 0;
                const isFocused = idx === activeIdx;
                return (
                  <button
                    key={inst.id}
                    type="button"
                    data-sym-idx={idx}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => handleSelect(inst.id)}
                    className={`w-full flex items-center justify-between px-4 py-2.5 text-left transition-colors ${
                      isFocused
                        ? 'bg-[#2962FF]/20'
                        : activePane.symbol === inst.id
                        ? 'bg-[#2962FF]/10 hover:bg-[#2E2E2E]/70'
                        : 'hover:bg-[#2E2E2E]/70'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[#DBDBDB]">
                        <span>{inst.ticker}</span>
                        <span className="font-mono text-[11px] font-normal text-[#9598A1]">
                          {inst.id}
                        </span>
                        {hasCsv ? (
                          <span className="px-1.5 py-0.5 rounded bg-[#2962FF]/15 text-[#60A5FA] text-[10px] font-mono">
                            CSV
                          </span>
                        ) : hasReal ? (
                          <span className="px-1.5 py-0.5 rounded bg-[#089981]/15 text-[#089981] text-[10px] font-mono">
                            REAL · {ds!.source}
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded bg-[#2E2E2E] text-[#9598A1] text-[10px] font-mono">
                            Not synced
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#9598A1] truncate">{inst.description}</div>
                    </div>
                    <div className="text-right text-[11px] text-[#9598A1] font-mono shrink-0 ml-3 flex items-center gap-2">
                      <div>
                        <div>{inst.assetClass}</div>
                        <div className="text-[10px]">{inst.exchange}</div>
                      </div>
                      {isFocused && (
                        <kbd className="hidden sm:inline px-1.5 py-0.5 rounded bg-[#0F0F0F] border border-[#3D3D3D] text-[10px] text-[#DBDBDB]">
                          ↵
                        </kbd>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </>
      )}
    </div>
  );
};

const IndicatorsModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<'library' | 'active'>('library');
  const indicators = useTradingStore((s) => s.indicators);
  const addIndicator = useTradingStore((s) => s.addIndicator);
  const removeIndicator = useTradingStore((s) => s.removeIndicator);
  const updateIndicator = useTradingStore((s) => s.updateIndicator);

  const filtered = INDICATOR_CATALOG.filter(
    (item) =>
      !query.trim() ||
      item.name.toLowerCase().includes(query.toLowerCase()) ||
      item.shortName.toLowerCase().includes(query.toLowerCase()) ||
      item.category.toLowerCase().includes(query.toLowerCase()) ||
      item.description.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div
      role="dialog"
      aria-label="Technical Indicators"
      className="w-full max-w-2xl max-h-[90dvh] flex flex-col bg-[#1E1E1E] border border-[#2E2E2E] rounded-t-xl sm:rounded-md shadow-2xl overflow-hidden"
    >
      <div className="flex items-center justify-between gap-2 px-3.5 sm:px-4 py-3 border-b border-[#2E2E2E]">
        <div className="flex items-center gap-2.5 sm:gap-4 min-w-0">
          <h2 className="text-sm font-semibold text-[#F2F2F2] whitespace-nowrap shrink-0">
            Indicators<span className="hidden sm:inline"> &amp; Technicals</span>
          </h2>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setTab('library')}
              className={`px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap transition-colors ${
                tab === 'library'
                  ? 'bg-[#2962FF] text-white'
                  : 'text-[#9598A1] hover:text-[#DBDBDB] hover:bg-[#2E2E2E]/60'
              }`}
            >
              Library ({INDICATOR_CATALOG.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('active')}
              className={`px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap transition-colors ${
                tab === 'active'
                  ? 'bg-[#2962FF] text-white'
                  : 'text-[#9598A1] hover:text-[#DBDBDB] hover:bg-[#2E2E2E]/60'
              }`}
            >
              <span className="sm:hidden">Active ({indicators.length})</span>
              <span className="hidden sm:inline">Active Settings ({indicators.length})</span>
            </button>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Indicators"
          className="p-1 rounded text-[#787B86] hover:text-[#DBDBDB] hover:bg-[#2E2E2E] shrink-0 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {tab === 'library' ? (
        <>
          <div className="p-3 sm:p-3.5 border-b border-[#2E2E2E] space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-[#787B86] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search top indicators (Wick Fill, Supertrend, ADX, CRT, SMC, Liquidity...)"
                className="w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded pl-9 pr-3 py-2 text-[14px] sm:text-xs text-[#DBDBDB] placeholder:text-[#787B86] focus:outline-none focus:border-[#2962FF]"
              />
            </div>

            {/* One-Click High-Win-Rate Stack (>=50% verified real-data avg) */}
            {(() => {
              const topTypes = [
                'wick_strategy',
                'w_strategy',
                'supertrend',
                'adx',
                'crt_ranges',
                'smc_zones',
                'mtf_liquidity',
                'liquidity_absorption',
              ] as const;
              const allActive = topTypes.every((t) => indicators.some((i) => i.type === t));
              return (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[#787B86]">
                      Verified ≥50% Top Stack
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (allActive) {
                          for (const t of topTypes) {
                            const found = indicators.find((i) => i.type === t);
                            if (found) removeIndicator(found.id);
                          }
                        } else {
                          for (const t of topTypes) {
                            if (!indicators.some((i) => i.type === t)) addIndicator(t);
                          }
                        }
                      }}
                      className={`px-2 py-1 sm:py-0.5 rounded text-[11px] font-semibold border transition-colors ${
                        allActive
                          ? 'bg-[#F23645]/12 hover:bg-[#F23645]/22 border-[#F23645]/45 text-[#F23645]'
                          : 'bg-[#089981]/15 hover:bg-[#089981]/25 border-[#089981]/50 text-[#089981]'
                      }`}
                    >
                      {allActive ? 'Clear Stack' : '+ Load Top 8'}
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { type: 'wick_strategy', label: 'Wick Fill 56.8%' },
                        { type: 'w_strategy', label: 'W Strat PRO 63.6%' },
                        { type: 'supertrend', label: 'Supertrend 56.6%' },
                        { type: 'adx', label: 'ADX 55.0%' },
                        { type: 'crt_ranges', label: 'CRT 54.4%' },
                        { type: 'smc_zones', label: 'SMC OB/FVG 50.8%' },
                        { type: 'mtf_liquidity', label: 'MTF Liq 50.0%' },
                        { type: 'liquidity_absorption', label: 'Absorb 50.0%' },
                      ] as const
                    ).map((pa) => {
                      const existing = indicators.find((i) => i.type === pa.type);
                      return (
                        <button
                          key={pa.type}
                          type="button"
                          onClick={() => (existing ? removeIndicator(existing.id) : addIndicator(pa.type))}
                          className={`px-2 py-1.5 sm:py-1 rounded text-[11px] font-mono font-medium border transition-colors ${
                            existing
                              ? 'bg-[#2962FF]/20 border-[#2962FF] text-[#F2F2F2]'
                              : 'bg-[#0F0F0F] border-[#2E2E2E] text-[#9598A1] hover:text-[#DBDBDB] hover:border-[#787B86]'
                          }`}
                        >
                          {existing ? '✓ ' : '+ '}
                          {pa.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#2E2E2E]/60 pb-[env(safe-area-inset-bottom)]">
            {filtered.map((item) => (
              <div
                key={item.type}
                className="flex items-center justify-between px-3.5 sm:px-4 py-2.5 hover:bg-[#2E2E2E]/50 gap-2"
              >
                <div className="min-w-0 pr-2">
                  <div className="flex items-center flex-wrap gap-1.5 text-xs font-semibold text-[#DBDBDB]">
                    <span>{item.name}</span>
                    {item.winRatePct != null ? (
                      <span
                        title={
                          item.type === 'w_strategy'
                            ? 'W Strategy PRO: 63.6% WR (H1 62% / H2 67%), PF 2.56, +0.57R avg (KZ + EMA50 + 50% @ 1.5R/BE)'
                            : `Causal real-data benchmark: ${item.winRatePct.toFixed(1)}% win rate (${item.avgR != null ? (item.avgR >= 0 ? `+${item.avgR.toFixed(2)}R` : `${item.avgR.toFixed(2)}R`) : '0R'} avg)`
                        }
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold tabular-nums ${
                          item.winRatePct >= 54
                            ? 'bg-[#089981]/20 text-[#26A69A] border border-[#089981]/40'
                            : 'bg-[#2962FF]/15 text-[#669DF6] border border-[#2962FF]/35'
                        }`}
                      >
                        {item.type === 'w_strategy'
                          ? `${item.winRatePct.toFixed(1)}% avg (PF 2.56)`
                          : `${item.winRatePct.toFixed(1)}% avg`}
                      </span>
                    ) : (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-[#2E2E2E] text-[#9598A1]">
                        Utility
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[#787B86] mt-0.5">
                    {item.category} · {item.pane === 'overlay' ? 'Chart Overlay' : 'Sub-Pane'} ·{' '}
                    {item.description}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => addIndicator(item.type)}
                  className="flex items-center gap-1 px-3 py-1.5 sm:px-2.5 sm:py-1 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white text-xs font-medium shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto p-3.5 sm:p-4 space-y-3 pb-[env(safe-area-inset-bottom)]">
          {indicators.length === 0 ? (
            <div className="text-center text-xs text-[#787B86] py-8">
              No indicators active. Switch to Library to add overlays or sub-pane oscillators.
            </div>
          ) : (
            indicators.map((ind) => (
              <div
                key={ind.id}
                className="bg-[#0F0F0F] border border-[#2E2E2E] rounded p-3 space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#DBDBDB]">
                    {ind.name} ({ind.pane})
                  </span>
                  <button
                    type="button"
                    onClick={() => removeIndicator(ind.id)}
                    aria-label={`Delete ${ind.name}`}
                    className="p-1 text-[#787B86] hover:text-[#F23645]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex flex-wrap gap-3">
                  {Object.entries(ind.params).map(([key, val]) => (
                    <label key={key} className="flex items-center gap-1.5 text-[11px] text-[#787B86]">
                      <span>{key}</span>
                      {typeof val === 'boolean' ? (
                        <input
                          type="checkbox"
                          checked={val}
                          onChange={(e) =>
                            updateIndicator(ind.id, {
                              params: { ...ind.params, [key]: e.target.checked },
                            })
                          }
                          className="accent-[#2962FF]"
                        />
                      ) : typeof val === 'string' ? (
                        <select
                          value={val}
                          onChange={(e) =>
                            updateIndicator(ind.id, {
                              params: { ...ind.params, [key]: e.target.value },
                            })
                          }
                          className="bg-[#1E1E1E] border border-[#2E2E2E] rounded px-1.5 py-1 sm:py-0.5 text-[#DBDBDB]"
                        >
                          {key === 'mode' && ind.type === 'wick_strategy' ? (
                            <>
                              <option value="fill">fill (56.8% avg)</option>
                              <option value="rejection">rejection</option>
                            </>
                          ) : key === 'entryMode' && ind.type === 'w_strategy' ? (
                            <>
                              <option value="ob">ob (63.6% PRO, PF 2.56)</option>
                              <option value="edge">edge</option>
                              <option value="mid">mid</option>
                            </>
                          ) : (
                            <>
                              <option value="standard">standard</option>
                              <option value="fibonacci">fibonacci</option>
                            </>
                          )}
                        </select>
                      ) : (
                        <input
                          type="number"
                          step={
                            key.toLowerCase().includes('ratio') ||
                            key.toLowerCase().includes('atr') ||
                            key.toLowerCase().includes('volmult')
                              ? 0.05
                              : key.toLowerCase().includes('mult')
                              ? 0.5
                              : val < 1
                              ? 0.01
                              : 1
                          }
                          value={val}
                          onChange={(e) =>
                            updateIndicator(ind.id, {
                              params: { ...ind.params, [key]: Number(e.target.value) },
                            })
                          }
                          className="w-16 bg-[#1E1E1E] border border-[#2E2E2E] rounded px-1.5 py-0.5 font-mono text-[#DBDBDB]"
                        />
                      )}
                    </label>
                  ))}

                  {Object.entries(ind.colors).map(([ckey, cval]) => (
                    <label key={ckey} className="flex items-center gap-1 text-[11px] text-[#787B86]">
                      <span>{ckey}</span>
                      <input
                        type="color"
                        value={cval.startsWith('#') ? cval : '#2962FF'}
                        onChange={(e) =>
                          updateIndicator(ind.id, {
                            colors: { ...ind.colors, [ckey]: e.target.value },
                          })
                        }
                        className="w-5 h-5 bg-transparent border border-[#2E2E2E] rounded cursor-pointer"
                      />
                    </label>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};

const ChartSettingsModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const settings = useTradingStore((s) => s.chartSettings);
  const chartTemplates = useTradingStore((s) => s.chartTemplates);
  const defaultChartTemplateId = useTradingStore((s) => s.defaultChartTemplateId);
  const updateChartSettings = useTradingStore((s) => s.updateChartSettings);
  const saveChartTemplate = useTradingStore((s) => s.saveChartTemplate);
  const applyChartTemplate = useTradingStore((s) => s.applyChartTemplate);
  const setDefaultChartTemplate = useTradingStore((s) => s.setDefaultChartTemplate);
  const deleteChartTemplate = useTradingStore((s) => s.deleteChartTemplate);
  const resetChartSettingsToDefault = useTradingStore((s) => s.resetChartSettingsToDefault);
  const resetChartSettingsToOriginal = useTradingStore((s) => s.resetChartSettingsToOriginal);
  const panes = useTradingStore((s) => s.panes);
  const activePaneId = useTradingStore((s) => s.activePaneId);
  const setPaneChartType = useTradingStore((s) => s.setPaneChartType);
  const setActiveModal = useTradingStore((s) => s.setActiveModal);
  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];

  const [tplName, setTplName] = useState('');
  const activeDefaultTpl = defaultChartTemplateId
    ? chartTemplates.find((t) => t.id === defaultChartTemplateId) ?? null
    : null;

  const handleSaveTemplate = (setAsDefault: boolean) => {
    const label = tplName.trim() || `Template ${chartTemplates.length + 1}`;
    saveChartTemplate(label, { setAsDefault });
    setTplName('');
  };

  return (
    <div
      role="dialog"
      aria-label="Chart Settings"
      className="w-full max-w-lg max-h-[90dvh] flex flex-col bg-[#1E1E1E] border border-[#2E2E2E] rounded-t-xl sm:rounded-md shadow-2xl overflow-hidden text-xs"
    >
      <div className="flex items-center justify-between px-4 py-3 border-b border-[#2E2E2E] shrink-0">
        <h2 className="text-sm font-semibold text-[#DBDBDB]">Chart Settings</h2>
        <button type="button" onClick={onClose} aria-label="Close Settings" className="p-1 text-[#787B86] hover:text-[#DBDBDB]">
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 min-h-0 p-4 space-y-4 overflow-y-auto pb-[env(safe-area-inset-bottom)]">
        {/* Mobile-friendly Chart Type selector */}
        <div className="sm:hidden">
          <div className="text-[11px] font-semibold text-[#787B86] mb-2">Chart Type</div>
          <div className="grid grid-cols-2 gap-1.5">
            {(
              [
                ['candles', 'Candles'],
                ['hollow_candles', 'Hollow'],
                ['bars', 'Bars'],
                ['line', 'Line'],
                ['area', 'Area'],
                ['baseline', 'Baseline'],
                ['heikin_ashi', 'Heikin Ashi'],
                ['renko', 'Renko'],
              ] as Array<[ChartType, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setPaneChartType(activePane.id, id)}
                className={`py-2 px-2.5 rounded border text-xs font-medium text-left transition-colors ${
                  activePane.chartType === id
                    ? 'bg-[#2962FF]/20 border-[#2962FF] text-[#F2F2F2]'
                    : 'bg-[#0F0F0F] border-[#2E2E2E] text-[#9598A1]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setActiveModal('data_manager')}
            className="mt-2.5 w-full py-2 px-3 rounded border border-[#2E2E2E] bg-[#0F0F0F] hover:bg-[#2E2E2E] text-xs font-medium text-[#DBDBDB] flex items-center justify-center gap-2"
          >
            <Database className="w-3.5 h-3.5 text-[#089981]" />
            <span>Open Market Data Manager</span>
          </button>
        </div>

        <div>
          <div className="text-[11px] font-semibold text-[#787B86] mb-2">Symbol &amp; Candles</div>
          <div className="grid grid-cols-2 gap-3">
            {(
              [
                ['bullColor', 'Bullish Body'],
                ['bearColor', 'Bearish Body'],
                ['wickBullColor', 'Bullish Wick'],
                ['wickBearColor', 'Bearish Wick'],
                ['backgroundColor', 'Canvas Background'],
                ['gridColor', 'Grid Lines'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex items-center justify-between bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2.5 py-1.5">
                <span className="text-[#DBDBDB]">{label}</span>
                <input
                  type="color"
                  value={settings[key]}
                  onChange={(e) => updateChartSettings({ [key]: e.target.value })}
                  className="w-6 h-5 bg-transparent cursor-pointer"
                />
              </label>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-[11px] font-semibold text-[#787B86]">Canvas &amp; Scales</div>
          {(
            [
              ['showGrid', 'Show Chart Gridlines'],
              ['showWatermark', 'Show Symbol Watermark'],
              ['showSessionBreaks', 'Show Daily Session Breaks'],
              ['showBidAsk', 'Show Bid / Ask Price Lines'],
              ['showCountdown', 'Show Countdown to Bar Close'],
              ['showTradeMarkers', 'Show Buy / Sell Trade Markers'],
            ] as const
          ).map(([key, label]) => (
            <label
              key={key}
              className="flex items-center justify-between px-2 py-1 hover:bg-[#2E2E2E]/40 rounded cursor-pointer"
            >
              <span className="text-[#DBDBDB]">{label}</span>
              <input
                type="checkbox"
                checked={Boolean(settings[key])}
                onChange={(e) => updateChartSettings({ [key]: e.target.checked })}
                className="accent-[#2962FF]"
              />
            </label>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="text-[11px] text-[#787B86]">Chart Timezone</span>
            <select
              value={settings.timezone}
              onChange={(e) => updateChartSettings({ timezone: e.target.value as TimezoneId })}
              className="mt-1 w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1.5 text-xs text-[#DBDBDB]"
            >
              {TIMEZONES.map((tz) => (
                <option key={tz.id} value={tz.id}>
                  {tz.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-[11px] text-[#787B86]">Renko Brick Size (0 = Auto ATR)</span>
            <input
              type="number"
              min={0}
              step={0.5}
              value={settings.renkoBrickSize}
              onChange={(e) => updateChartSettings({ renkoBrickSize: Math.max(0, Number(e.target.value)) })}
              className="mt-1 w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1.5 font-mono text-xs text-[#DBDBDB]"
            />
          </label>
        </div>

        {/* Chart Templates (Save, Apply, Set Default, Delete) */}
        <div
          data-testid="chart-templates-section"
          className="border-t border-[#2E2E2E] pt-3 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[#787B86]">Chart Templates</span>
            {activeDefaultTpl ? (
              <span className="inline-flex items-center gap-1 text-[10px] text-[#F59E0B] bg-[#F59E0B]/10 border border-[#F59E0B]/30 rounded px-1.5 py-0.5">
                <Star className="w-2.5 h-2.5 fill-current" />
                Default: {activeDefaultTpl.name}
              </span>
            ) : (
              <span className="text-[10px] text-[#787B86]">Default: Original Factory</span>
            )}
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
            <input
              type="text"
              data-testid="chart-template-name-input"
              value={tplName}
              onChange={(e) => setTplName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleSaveTemplate(false);
                }
              }}
              placeholder="Template name (e.g. Gold Minimal)"
              className="flex-1 min-w-[140px] bg-[#0F0F0F] border border-[#2E2E2E] focus:border-[#2962FF] rounded px-2.5 py-1.5 text-xs text-[#DBDBDB] placeholder:text-[#787B86] focus:outline-none"
            />
            <button
              type="button"
              data-testid="chart-template-save-btn"
              onClick={() => handleSaveTemplate(false)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#2E2E2E] hover:bg-[#3A3A3A] text-[#DBDBDB] font-medium text-[11px] shrink-0 transition-colors"
            >
              <Save className="w-3 h-3" />
              Save
            </button>
            <button
              type="button"
              data-testid="chart-template-save-default-btn"
              onClick={() => handleSaveTemplate(true)}
              title="Save current chart settings and make it your new default template"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#2962FF]/15 hover:bg-[#2962FF]/25 border border-[#2962FF]/45 text-[#7CA8FF] font-medium text-[11px] shrink-0 transition-colors"
            >
              <Star className="w-3 h-3" />
              Save as Default
            </button>
          </div>

          {chartTemplates.length > 0 && (
            <div className="space-y-1 max-h-36 overflow-y-auto pr-0.5">
              {chartTemplates.map((tpl) => {
                const isDef = tpl.id === defaultChartTemplateId;
                return (
                  <div
                    key={tpl.id}
                    data-testid="chart-template-row"
                    className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded border transition-colors ${
                      isDef
                        ? 'bg-[#2962FF]/10 border-[#2962FF]/35'
                        : 'bg-[#0F0F0F] border-[#2E2E2E] hover:border-[#3A3A3A]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => applyChartTemplate(tpl.id)}
                      title={`Apply "${tpl.name}"`}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left"
                    >
                      <span className="flex items-center shrink-0 rounded overflow-hidden border border-[#2E2E2E]">
                        <span
                          className="w-2.5 h-3.5"
                          style={{ backgroundColor: tpl.settings.backgroundColor }}
                        />
                        <span
                          className="w-2.5 h-3.5"
                          style={{ backgroundColor: tpl.settings.bullColor }}
                        />
                        <span
                          className="w-2.5 h-3.5"
                          style={{ backgroundColor: tpl.settings.bearColor }}
                        />
                      </span>
                      <span className="truncate text-[#DBDBDB] font-medium">{tpl.name}</span>
                      {isDef && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#F59E0B]/15 text-[#F59E0B] shrink-0">
                          Default
                        </span>
                      )}
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => applyChartTemplate(tpl.id)}
                        className="px-2 py-0.5 rounded bg-[#2E2E2E] hover:bg-[#3A3A3A] text-[#DBDBDB] text-[10px] font-medium"
                      >
                        Apply
                      </button>
                      <button
                        type="button"
                        onClick={() => setDefaultChartTemplate(isDef ? null : tpl.id)}
                        title={
                          isDef
                            ? 'Clear custom default (use original factory defaults)'
                            : 'Set as new default template'
                        }
                        aria-label={isDef ? `Unset ${tpl.name} as default` : `Set ${tpl.name} as default`}
                        className={`p-1 rounded transition-colors ${
                          isDef
                            ? 'text-[#F59E0B] hover:bg-[#F59E0B]/15'
                            : 'text-[#787B86] hover:text-[#F59E0B] hover:bg-[#2E2E2E]'
                        }`}
                      >
                        <Star className={`w-3.5 h-3.5 ${isDef ? 'fill-current' : ''}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteChartTemplate(tpl.id)}
                        title={`Delete "${tpl.name}"`}
                        aria-label={`Delete template ${tpl.name}`}
                        className="p-1 rounded text-[#787B86] hover:text-[#F23645] hover:bg-[#2E2E2E] transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-t border-[#2E2E2E] shrink-0">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="chart-reset-original-btn"
            onClick={resetChartSettingsToOriginal}
            title="Revert back to the original factory chart template"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#2E2E2E] hover:bg-[#3A3A3A] text-[#DBDBDB] font-medium text-xs transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Revert to Original
          </button>
          {activeDefaultTpl && (
            <button
              type="button"
              data-testid="chart-apply-default-btn"
              onClick={resetChartSettingsToDefault}
              title={`Apply your default template "${activeDefaultTpl.name}"`}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#2962FF]/15 hover:bg-[#2962FF]/25 border border-[#2962FF]/40 text-[#7CA8FF] font-medium text-xs transition-colors"
            >
              <Star className="w-3 h-3 fill-current" />
              Apply Default
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-1.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white font-semibold text-xs"
        >
          Done
        </button>
      </div>
    </div>
  );
};

const DataImporterModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const panes = useTradingStore((s) => s.panes);
  const activePaneId = useTradingStore((s) => s.activePaneId);
  const customDatasets = useTradingStore((s) => s.customDatasets);
  const serverDatasets = useTradingStore((s) => s.serverDatasets);
  const setCustomDataset = useTradingStore((s) => s.setCustomDataset);
  const clearCustomDataset = useTradingStore((s) => s.clearCustomDataset);
  const setActiveModal = useTradingStore((s) => s.setActiveModal);
  const showToast = useTradingStore((s) => s.showToast);

  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];
  const [targetSymbol, setTargetSymbol] = useState<SymbolId>(activePane.symbol);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fetchingBinance, setFetchingBinance] = useState(false);
  const [idbStats, setIdbStats] = useState<{ count: number; totalBytes: number }>({ count: 0, totalBytes: 0 });

  useEffect(() => {
    void getHistoryChunkStats().then(setIdbStats);
  }, [customDatasets]);

  const syncedRealCount = INSTRUMENT_LIST.filter(
    (inst) => (serverDatasets[inst.id]?.barCount ?? 0) > 0
  ).length;

  const handleFile = async (file: File) => {
    setErrorMsg(null);
    setStatusMsg(null);
    const text = await file.text();
    const parsed = parseHistoricalData(text);
    if (parsed.error || parsed.candles.length === 0) {
      setErrorMsg(parsed.error || 'Could not parse file.');
      return;
    }
    setCustomDataset(targetSymbol, parsed.candles);
    setStatusMsg(
      `Loaded ${parsed.candles.length.toLocaleString()} bars (${parsed.format}) into ${INSTRUMENTS[targetSymbol].ticker} & saved to IndexedDB.`
    );
  };

  const handleExportCurrentCsv = async () => {
    try {
      const custom = customDatasets[activePane.symbol];
      const { replayActive, replayTimestamp } = useTradingStore.getState();
      const asOfTs = replayActive && replayTimestamp != null && replayTimestamp > 0 ? replayTimestamp : null;
      let candles = custom && custom.length > 0
        ? getImportedChartCandles(activePane.symbol, activePane.timeframe, asOfTs, custom)
        : [];

      if (candles.length === 0) {
        const res = await fetchChartCandlesWindow({
          symbol: activePane.symbol,
          tf: activePane.timeframe,
          asOf: asOfTs,
          limit: 1000,
        });
        candles = res.candles;
      }

      if (candles.length === 0) {
        setErrorMsg('No candles available to export for the current chart.');
        return;
      }

      const csv = exportCandlesToCsv(candles);
      const blob = new Blob([csv], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${activePane.symbol.replace(':', '_')}_${activePane.timeframe}_spot.csv`;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMsg(`Exported ${candles.length.toLocaleString()} Spot candles (${INSTRUMENTS[activePane.symbol].ticker} ${activePane.timeframe}).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to export Spot candles.');
    }
  };

  const handlePullBinanceLive = async () => {
    if ((serverDatasets.BTCUSD?.barCount ?? 0) > 10_000) {
      setActiveModal('data_manager');
      showToast('BTC/USDT already has 3 years of real 1m Binance history in SQLite — use Sync in Data Manager to update.');
      return;
    }
    setFetchingBinance(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const candles = await binanceDataFeed.fetchHistorical('BTCUSD', activePane.timeframe);
      setCustomDataset('BTCUSD', candles);
      setStatusMsg(`Fetched ${candles.length} live BTCUSDT candles from Binance API.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach Binance API in this environment.');
    } finally {
      setFetchingBinance(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Historical Data Importer and Connectors"
      className="w-full max-w-2xl bg-[#1E1E1E] border border-[#2E2E2E] rounded-md shadow-2xl overflow-hidden text-xs"
    >
      <div className="flex items-center justify-between px-4 py-3 border-b border-[#2E2E2E]">
        <h2 className="text-sm font-semibold text-[#DBDBDB]">
          CSV / JSON Data Importer &amp; Feed Connectors
        </h2>
        <button type="button" onClick={onClose} aria-label="Close Data Importer" className="text-[#9598A1] hover:text-[#DBDBDB]">
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-4 space-y-4 max-h-[78vh] overflow-y-auto">
        {/* Link to Real SQLite Market Data Manager */}
        <div className="bg-[#0F0F0F] border border-[#2E2E2E] rounded-md p-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#DBDBDB]">
              <Database className="w-3.5 h-3.5 text-[#089981]" />
              <span>Real SQLite Market Database ({syncedRealCount}/{INSTRUMENT_LIST.length} synced)</span>
            </div>
            <div className="text-[11px] text-[#9598A1] mt-0.5">
              Client IndexedDB cache: {idbStats.count} day chunks ({(idbStats.totalBytes / (1024 * 1024)).toFixed(2)} MB)
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveModal('data_manager')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white text-[11px] font-semibold transition-colors"
          >
            <Database className="w-3.5 h-3.5" />
            <span>Open Data Manager</span>
          </button>
        </div>

        {/* CSV / JSON Uploader */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[#9598A1]">Target Symbol:</span>
              <select
                value={targetSymbol}
                onChange={(e) => setTargetSymbol(e.target.value as SymbolId)}
                className="bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1 text-xs text-[#DBDBDB]"
              >
                {INSTRUMENT_LIST.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.ticker} ({i.id})
                  </option>
                ))}
              </select>
              {customDatasets[targetSymbol] && (
                <button
                  type="button"
                  onClick={() => clearCustomDataset(targetSymbol)}
                  className="px-2 py-1 rounded bg-[#2E2E2E] text-[#F23645] text-[11px]"
                >
                  Clear Imported CSV
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={handleExportCurrentCsv}
              className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#2E2E2E] hover:bg-[#3D3D3D] text-[#DBDBDB] text-[11px]"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          </div>

          <label
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f) void handleFile(f);
            }}
            className="flex flex-col items-center justify-center border-2 border-dashed border-[#2E2E2E] hover:border-[#2962FF] rounded-md p-6 bg-[#0F0F0F]/70 cursor-pointer transition-colors"
          >
            <Upload className="w-6 h-6 text-[#2962FF] mb-2" />
            <span className="font-medium text-[#DBDBDB]">
              Drop CSV or JSON file here, or click to browse
            </span>
            <span className="text-[11px] text-[#9598A1] mt-1">
              Supports TradingView CSV, OANDA v20 JSON/CSV, and MT4/MT5 OHLCV exports
            </span>
            <input
              type="file"
              accept=".csv,.json,.txt"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFile(f);
              }}
              className="hidden"
            />
          </label>

          {statusMsg && (
            <div className="flex items-center gap-1.5 text-[#089981] bg-[#089981]/10 border border-[#089981]/30 rounded px-3 py-1.5">
              <Check className="w-4 h-4 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}
          {errorMsg && (
            <div className="text-[#F23645] bg-[#F23645]/10 border border-[#F23645]/30 rounded px-3 py-1.5">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Pluggable DataFeedAdapter Connectors */}
        <div className="border-t border-[#2E2E2E] pt-3 space-y-2">
          <div className="text-[11px] font-semibold text-[#9598A1]">
            Pluggable DataFeedAdapter Connectors
          </div>
          <div className="space-y-2">
            {PLUGGABLE_CONNECTORS.map((conn) => (
              <div
                key={conn.provider}
                className="flex items-center justify-between gap-3 bg-[#0F0F0F] border border-[#2E2E2E] rounded p-2.5"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-[#DBDBDB]">{conn.name}</div>
                  <div className="text-[11px] text-[#9598A1]">{conn.description}</div>
                  <div className="text-[10px] font-mono text-[#9598A1] mt-0.5 truncate">
                    {conn.supportedSymbols.join(' · ')}
                  </div>
                </div>
                {conn.provider === 'binance' ? (
                  <button
                    type="button"
                    disabled={fetchingBinance}
                    onClick={handlePullBinanceLive}
                    className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white text-[11px] font-medium shrink-0 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${fetchingBinance ? 'animate-spin' : ''}`} />
                    <span>Fetch Latest</span>
                  </button>
                ) : conn.provider === 'builtin' ? (
                  <span className="text-[11px] font-mono text-[#089981] shrink-0">Active</span>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      showToast(
                        `${conn.name} live feed connector requires server-side API credentials to activate.`
                      )
                    }
                    className="px-2.5 py-1 rounded bg-[#2E2E2E] text-[#DBDBDB] hover:bg-[#3D3D3D] text-[11px] shrink-0"
                  >
                    Adapter Ready
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
