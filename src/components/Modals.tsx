import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Database,
  Download,
  Eye,
  EyeOff,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { AssetClass, SymbolId } from '../data/types';
import { INSTRUMENT_LIST, INSTRUMENTS } from '../data/instruments';
import { exportCandlesToCsv, parseHistoricalData } from '../data/csvParser';
import { PLUGGABLE_CONNECTORS, binanceDataFeed } from '../data/dataFeedAdapter';
import { getImportedChartCandles } from '../data/realDatasetHelpers';
import { fetchChartCandlesWindow } from '../data/marketClient';
import { getHistoryChunkStats } from '../data/db';
import { INDICATOR_CATALOG } from '../indicators/catalog';
import { useTradingStore } from '../store/useTradingStore';
import { ChartSettingsModal } from './ChartSettingsModal';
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
  const isBlindHidden = useTradingStore((s) => s.replayActive && s.blindMode && !s.blindRevealed);
  const settingsCancelRef = useRef<(() => void) | null>(null);

  if (!activeModal || !HANDLED_MODALS.has(activeModal)) return null;

  const handleBackdropClose = () => {
    if (activeModal === 'settings' && settingsCancelRef.current) {
      settingsCancelRef.current();
    } else {
      setActiveModal(null);
    }
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) handleBackdropClose();
      }}
      className="fixed inset-0 z-50 bg-black/65 flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      {activeModal === 'symbol_search' && <SymbolSearchModal onClose={() => setActiveModal(null)} />}
      {activeModal === 'indicators' && <IndicatorsModal onClose={() => setActiveModal(null)} />}
      {activeModal === 'settings' && (
        <ChartSettingsModal
          onClose={() => setActiveModal(null)}
          onRegisterCancel={(fn) => {
            settingsCancelRef.current = fn;
          }}
        />
      )}
      {activeModal === 'data_importer' && <DataImporterModal onClose={() => setActiveModal(null)} />}
      {activeModal === 'go_to_date' &&
        (isBlindHidden ? (
          <div
            role="dialog"
            aria-label="Go to Date Locked"
            className="w-full max-w-sm bg-[#1E1E1E] border border-[#2E2E2E] rounded-md shadow-2xl p-6 text-center space-y-2 text-xs text-[#9598A1]"
          >
            <div className="text-[#F59E0B] font-semibold">Blind Mode Active</div>
            <p>Date jumping is locked while Blind Mode is active so the session timestamp stays hidden. Click Reveal on the Replay bar first.</p>
            <button
              type="button"
              onClick={() => setActiveModal(null)}
              className="mt-2 px-3 py-1.5 rounded bg-[#2E2E2E] hover:bg-[#3D3D3D] text-[#DBDBDB] font-medium"
            >
              Close
            </button>
          </div>
        ) : (
          <GoToDateModal onClose={() => setActiveModal(null)} />
        ))}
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
                placeholder="Search XAUUSD, XAGUSD, USOIL, US500, SPY, VOO, DE40, UK100, EURUSD..."
                className="w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded pl-9 pr-3 py-2 text-xs text-[#DBDBDB] focus:outline-none focus:border-[#2962FF]"
              />
            </div>
            <div className="flex items-center gap-1 flex-wrap">
              {(['All', 'Forex', 'Metals', 'Commodities', 'Indices', 'ETFs', 'Crypto'] as const).map((cat) => (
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

const ToggleChip: React.FC<{
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}> = ({ label, checked, onChange }) => (
  <button
    type="button"
    aria-pressed={checked}
    onClick={() => onChange(!checked)}
    className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors ${
      checked
        ? 'bg-[#2962FF]/20 border-[#2962FF] text-[#F2F2F2]'
        : 'bg-[#141414] border-[#2E2E2E] text-[#787B86] hover:text-[#DBDBDB] hover:border-[#4A4E59]'
    }`}
  >
    {checked ? '✓ ' : ''}
    {label}
  </button>
);

const NumberControl: React.FC<{
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (next: number) => void;
}> = ({ label, value, min, max, step = 1, onChange }) => (
  <label className="flex items-center justify-between gap-2 bg-[#141414] border border-[#2E2E2E] rounded px-2 py-1 text-[11px]">
    <span className="text-[#9598A1] whitespace-nowrap">{label}</span>
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => {
        const v = Number(e.target.value);
        if (Number.isFinite(v)) {
          const clamped =
            min != null && max != null ? Math.min(max, Math.max(min, v)) : v;
          onChange(clamped);
        }
      }}
      className="w-14 bg-transparent text-right font-mono text-[#DBDBDB] focus:outline-none"
    />
  </label>
);

const IndicatorsModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<'library' | 'active'>('library');
  const indicators = useTradingStore((s) => s.indicators);
  const addIndicator = useTradingStore((s) => s.addIndicator);
  const removeIndicator = useTradingStore((s) => s.removeIndicator);
  const updateIndicator = useTradingStore((s) => s.updateIndicator);
  const toggleIndicatorVisibility = useTradingStore((s) => s.toggleIndicatorVisibility);
  const showToast = useTradingStore((s) => s.showToast);

  const filtered = INDICATOR_CATALOG.filter(
    (item) =>
      !query.trim() ||
      item.name.toLowerCase().includes(query.toLowerCase()) ||
      item.shortName.toLowerCase().includes(query.toLowerCase()) ||
      item.category.toLowerCase().includes(query.toLowerCase()) ||
      item.description.toLowerCase().includes(query.toLowerCase())
  );

  const applyAlchemistPreset = (
    indId: string,
    curParams: Record<string, number | string | boolean>,
    preset: 'strict' | 'balanced' | 'pure_pa'
  ) => {
    if (preset === 'strict') {
      updateIndicator(indId, {
        params: {
          ...curParams,
          allowAsia: false,
          allowLondon: true,
          allowNewYorkAm: true,
          allowNewYorkPm: false,
          requireInducement: true,
          requireSessionSetup: true,
          requireQuarterlyTheory: true,
          requireSmt: true,
          refineFromHtf: true,
          minRR: 2.0,
        },
      });
      showToast('Applied Strict Full-Book preset (London + NY AM, all 4 pillars + HTF)');
    } else if (preset === 'balanced') {
      updateIndicator(indId, {
        params: {
          ...curParams,
          allowAsia: true,
          allowLondon: true,
          allowNewYorkAm: true,
          allowNewYorkPm: true,
          requireInducement: true,
          requireSessionSetup: true,
          requireQuarterlyTheory: true,
          requireSmt: false,
          refineFromHtf: true,
          minRR: 2.0,
        },
      });
      showToast('Applied Balanced All-Session preset (all 4 sessions, SMT optional)');
    } else {
      updateIndicator(indId, {
        params: {
          ...curParams,
          allowAsia: true,
          allowLondon: true,
          allowNewYorkAm: true,
          allowNewYorkPm: true,
          requireInducement: true,
          requireSessionSetup: false,
          requireQuarterlyTheory: false,
          requireSmt: false,
          refineFromHtf: false,
          minRR: 1.5,
        },
      });
      showToast('Applied Pure PA preset (MSNR + LIT Inducement across all sessions)');
    }
  };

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
                placeholder="Search indicators (MSNR Key Levels, Alchemist Entries...)"
                className="w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded pl-9 pr-3 py-2 text-[14px] sm:text-xs text-[#DBDBDB] placeholder:text-[#787B86] focus:outline-none focus:border-[#2962FF]"
              />
            </div>

            {(() => {
              const stackTypes = ['msnr_key_levels', 'alchemist_entries'] as const;
              const allActive = stackTypes.every((t) => indicators.some((i) => i.type === t));
              return (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[#787B86]">
                      Alchemist ISC 1.0 Stack
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (allActive) {
                          for (const t of stackTypes) {
                            const found = indicators.find((i) => i.type === t);
                            if (found) removeIndicator(found.id);
                          }
                        } else {
                          for (const t of stackTypes) {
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
                      {allActive ? 'Clear Both' : '+ Load Both'}
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { type: 'msnr_key_levels', label: '1. MSNR Key Levels (Valid Only)' },
                        { type: 'alchemist_entries', label: '2. Alchemist Entries (All-Session)' },
                      ] as const
                    ).map((item) => {
                      const existing = indicators.find((i) => i.type === item.type);
                      return (
                        <button
                          key={item.type}
                          type="button"
                          onClick={() => (existing ? removeIndicator(existing.id) : addIndicator(item.type))}
                          className={`px-2 py-1.5 sm:py-1 rounded text-[11px] font-mono font-medium border transition-colors ${
                            existing
                              ? 'bg-[#2962FF]/20 border-[#2962FF] text-[#F2F2F2]'
                              : 'bg-[#0F0F0F] border-[#2E2E2E] text-[#9598A1] hover:text-[#DBDBDB] hover:border-[#787B86]'
                          }`}
                        >
                          {existing ? '✓ ' : '+ '}
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#2E2E2E]/60 pb-[env(safe-area-inset-bottom)]">
            {filtered.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#787B86]">No matching indicators</div>
            ) : (
              filtered.map((item) => {
                const existing = indicators.find((i) => i.type === item.type);
                return (
                  <div
                    key={item.type}
                    className="flex items-center justify-between px-3.5 sm:px-4 py-3 hover:bg-[#2E2E2E]/50 gap-2"
                  >
                    <div className="min-w-0 pr-2">
                      <div className="flex items-center flex-wrap gap-1.5 text-xs font-semibold text-[#DBDBDB]">
                        <span>{item.name}</span>
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-[#2962FF]/15 text-[#669DF6] border border-[#2962FF]/35">
                          ISC 1.0 · Overlay
                        </span>
                        {existing && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-[#089981]/20 text-[#26A69A] border border-[#089981]/40">
                            Active
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#787B86] mt-0.5 leading-relaxed">
                        {item.description}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {existing ? (
                        <>
                          <button
                            type="button"
                            onClick={() => setTab('active')}
                            title="Configure indicator settings"
                            className="flex items-center gap-1 px-2.5 py-1.5 sm:py-1 rounded bg-[#2E2E2E] hover:bg-[#3D3D3D] text-[#DBDBDB] text-xs font-medium"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">Settings</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => removeIndicator(existing.id)}
                            aria-label={`Remove ${item.shortName}`}
                            className="p-1.5 sm:p-1 rounded bg-[#F23645]/12 hover:bg-[#F23645] text-[#F23645] hover:text-white transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => addIndicator(item.type)}
                          className="flex items-center gap-1 px-3 py-1.5 sm:px-2.5 sm:py-1 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white text-xs font-medium"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Add</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto p-3.5 sm:p-4 space-y-3 pb-[env(safe-area-inset-bottom)]">
          {indicators.length === 0 ? (
            <div className="text-center text-xs text-[#787B86] py-8">
              No indicators active. Switch to Library to add MSNR Key Levels or Alchemist Entry Points.
            </div>
          ) : (
            indicators.map((ind) => {
              const cat = INDICATOR_CATALOG.find((c) => c.type === ind.type);
              const resetDefaults = () => {
                if (!cat) return;
                updateIndicator(ind.id, {
                  params: { ...cat.defaultParams },
                  colors: { ...cat.defaultColors },
                });
                showToast(`Reset ${ind.name} to defaults`);
              };

              return (
                <div
                  key={ind.id}
                  className="bg-[#0F0F0F] border border-[#2E2E2E] rounded-md p-3 space-y-3"
                >
                  {/* Card Header */}
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#2E2E2E]">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs font-semibold text-[#F2F2F2] truncate">
                        {ind.name}
                      </span>
                      <span className="text-[10px] font-mono text-[#787B86] px-1.5 py-0.5 rounded bg-[#1E1E1E]">
                        {ind.visible ? 'Visible' : 'Hidden'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => toggleIndicatorVisibility(ind.id)}
                        title={ind.visible ? 'Hide indicator' : 'Show indicator'}
                        aria-label={ind.visible ? `Hide ${ind.name}` : `Show ${ind.name}`}
                        className="p-1 rounded text-[#9598A1] hover:text-[#F2F2F2] hover:bg-[#2E2E2E]"
                      >
                        {ind.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={resetDefaults}
                        title="Reset to default settings"
                        aria-label={`Reset ${ind.name}`}
                        className="p-1 rounded text-[#9598A1] hover:text-[#F2F2F2] hover:bg-[#2E2E2E]"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeIndicator(ind.id)}
                        aria-label={`Delete ${ind.name}`}
                        className="p-1 rounded text-[#787B86] hover:text-[#F23645] hover:bg-[#2E2E2E]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {ind.type === 'msnr_key_levels' ? (
                    <div className="space-y-3">
                      <div className="space-y-1.5">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-[#787B86]">
                          Structure
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                          <NumberControl
                            label="Swing Length"
                            value={Number(ind.params.swingLength ?? 4)}
                            min={1}
                            max={12}
                            onChange={(v) =>
                              updateIndicator(ind.id, { params: { ...ind.params, swingLength: v } })
                            }
                          />
                          <NumberControl
                            label="Max Levels"
                            value={Number(ind.params.maxLevels ?? 18)}
                            min={4}
                            max={50}
                            onChange={(v) =>
                              updateIndicator(ind.id, { params: { ...ind.params, maxLevels: v } })
                            }
                          />
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-[#787B86]">
                          Valid &amp; Unused Levels (PDF Rules)
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <ToggleChip
                            label="R / S"
                            checked={ind.params.showSR !== false}
                            onChange={(v) => updateIndicator(ind.id, { params: { ...ind.params, showSR: v } })}
                          />
                          <ToggleChip
                            label="RBS / SBR"
                            checked={ind.params.showFlip !== false}
                            onChange={(v) => updateIndicator(ind.id, { params: { ...ind.params, showFlip: v } })}
                          />
                          <ToggleChip
                            label="OCL"
                            checked={ind.params.showOcl !== false}
                            onChange={(v) => updateIndicator(ind.id, { params: { ...ind.params, showOcl: v } })}
                          />
                          <ToggleChip
                            label="Quasimodo (QM)"
                            checked={ind.params.showQm !== false}
                            onChange={(v) => updateIndicator(ind.id, { params: { ...ind.params, showQm: v } })}
                          />
                          <ToggleChip
                            label="Strong OB (Sweep+Engulf)"
                            checked={ind.params.showStrongOb !== false}
                            onChange={(v) =>
                              updateIndicator(ind.id, { params: { ...ind.params, showStrongOb: v } })
                            }
                          />
                          <ToggleChip
                            label="Timeframe Prefix"
                            checked={ind.params.showTimeframeTag !== false}
                            onChange={(v) =>
                              updateIndicator(ind.id, { params: { ...ind.params, showTimeframeTag: v } })
                            }
                          />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {/* One-Click Presets */}
                      <div className="space-y-1.5">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-[#787B86]">
                          Quick Presets
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => applyAlchemistPreset(ind.id, ind.params, 'strict')}
                            className="px-2 py-1 rounded text-[11px] font-medium bg-[#141414] hover:bg-[#2962FF]/20 border border-[#2E2E2E] hover:border-[#2962FF] text-[#DBDBDB] transition-colors"
                          >
                            Strict Full-Book
                          </button>
                          <button
                            type="button"
                            onClick={() => applyAlchemistPreset(ind.id, ind.params, 'balanced')}
                            className="px-2 py-1 rounded text-[11px] font-medium bg-[#141414] hover:bg-[#089981]/20 border border-[#2E2E2E] hover:border-[#089981] text-[#DBDBDB] transition-colors"
                          >
                            Balanced All-Session
                          </button>
                          <button
                            type="button"
                            onClick={() => applyAlchemistPreset(ind.id, ind.params, 'pure_pa')}
                            className="px-2 py-1 rounded text-[11px] font-medium bg-[#141414] hover:bg-[#FBC02D]/20 border border-[#2E2E2E] hover:border-[#FBC02D] text-[#DBDBDB] transition-colors"
                          >
                            Pure PA
                          </button>
                        </div>
                      </div>

                      {/* Sessions */}
                      <div className="space-y-1.5">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-[#787B86]">
                          Sessions (All-Session Entry Filter)
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <ToggleChip
                            label="Asia"
                            checked={ind.params.allowAsia !== false}
                            onChange={(v) => updateIndicator(ind.id, { params: { ...ind.params, allowAsia: v } })}
                          />
                          <ToggleChip
                            label="London"
                            checked={ind.params.allowLondon !== false}
                            onChange={(v) => updateIndicator(ind.id, { params: { ...ind.params, allowLondon: v } })}
                          />
                          <ToggleChip
                            label="NY AM"
                            checked={ind.params.allowNewYorkAm !== false}
                            onChange={(v) =>
                              updateIndicator(ind.id, { params: { ...ind.params, allowNewYorkAm: v } })
                            }
                          />
                          <ToggleChip
                            label="NY PM"
                            checked={ind.params.allowNewYorkPm !== false}
                            onChange={(v) =>
                              updateIndicator(ind.id, { params: { ...ind.params, allowNewYorkPm: v } })
                            }
                          />
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
                          <NumberControl
                            label="Asia Start UTC"
                            value={Number(ind.params.asiaStartUtc ?? 0)}
                            min={0}
                            max={23}
                            onChange={(v) =>
                              updateIndicator(ind.id, { params: { ...ind.params, asiaStartUtc: v } })
                            }
                          />
                          <NumberControl
                            label="Asia End UTC"
                            value={Number(ind.params.asiaEndUtc ?? 5)}
                            min={0}
                            max={23}
                            onChange={(v) =>
                              updateIndicator(ind.id, { params: { ...ind.params, asiaEndUtc: v } })
                            }
                          />
                          <NumberControl
                            label="QT UTC Offset"
                            value={Number(ind.params.qtUtcOffset ?? -4)}
                            min={-12}
                            max={14}
                            onChange={(v) =>
                              updateIndicator(ind.id, { params: { ...ind.params, qtUtcOffset: v } })
                            }
                          />
                        </div>
                      </div>

                      {/* Confluence Pillars */}
                      <div className="space-y-1.5">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-[#787B86]">
                          Confluence Pillars
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <ToggleChip
                            label="LIT Inducement"
                            checked={ind.params.requireInducement !== false}
                            onChange={(v) =>
                              updateIndicator(ind.id, { params: { ...ind.params, requireInducement: v } })
                            }
                          />
                          <ToggleChip
                            label="Session Sweep / Fibo"
                            checked={
                              ind.params.requireSessionSetup !== undefined
                                ? ind.params.requireSessionSetup !== false
                                : ind.params.requireAsiaKillzone !== false
                            }
                            onChange={(v) =>
                              updateIndicator(ind.id, { params: { ...ind.params, requireSessionSetup: v } })
                            }
                          />
                          <ToggleChip
                            label="Quarterly Theory"
                            checked={ind.params.requireQuarterlyTheory !== false}
                            onChange={(v) =>
                              updateIndicator(ind.id, {
                                params: { ...ind.params, requireQuarterlyTheory: v },
                              })
                            }
                          />
                          <ToggleChip
                            label="SMT Divergence"
                            checked={ind.params.requireSmt !== false}
                            onChange={(v) => updateIndicator(ind.id, { params: { ...ind.params, requireSmt: v } })}
                          />
                          <ToggleChip
                            label="HTF → LTF Refinement"
                            checked={ind.params.refineFromHtf !== false}
                            onChange={(v) =>
                              updateIndicator(ind.id, { params: { ...ind.params, refineFromHtf: v } })
                            }
                          />
                        </div>
                      </div>

                      {/* Risk & Execution */}
                      <div className="space-y-1.5">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-[#787B86]">
                          Risk &amp; Execution
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          <NumberControl
                            label="Min R:R"
                            value={Number(ind.params.minRR ?? 2.0)}
                            min={1}
                            max={20}
                            step={0.5}
                            onChange={(v) => updateIndicator(ind.id, { params: { ...ind.params, minRR: v } })}
                          />
                          <NumberControl
                            label="Swing Len"
                            value={Number(ind.params.swingLength ?? 3)}
                            min={1}
                            max={8}
                            onChange={(v) =>
                              updateIndicator(ind.id, { params: { ...ind.params, swingLength: v } })
                            }
                          />
                          <NumberControl
                            label="SL ATR Buf"
                            value={Number(ind.params.slAtrBuffer ?? 0.15)}
                            min={0}
                            max={2}
                            step={0.05}
                            onChange={(v) =>
                              updateIndicator(ind.id, { params: { ...ind.params, slAtrBuffer: v } })
                            }
                          />
                          <NumberControl
                            label="Cooldown"
                            value={Number(ind.params.cooldownBars ?? 5)}
                            min={1}
                            max={50}
                            onChange={(v) =>
                              updateIndicator(ind.id, { params: { ...ind.params, cooldownBars: v } })
                            }
                          />
                        </div>
                      </div>

                      {/* Display */}
                      <div className="space-y-1.5">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-[#787B86]">
                          Display
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <ToggleChip
                            label="Show SL / TP"
                            checked={ind.params.showSlTp !== false}
                            onChange={(v) => updateIndicator(ind.id, { params: { ...ind.params, showSlTp: v } })}
                          />
                          <ToggleChip
                            label="Show Badges"
                            checked={ind.params.showBadges !== false}
                            onChange={(v) => updateIndicator(ind.id, { params: { ...ind.params, showBadges: v } })}
                          />
                          <ToggleChip
                            label="Show Session Tag"
                            checked={ind.params.showSessionTag !== false}
                            onChange={(v) =>
                              updateIndicator(ind.id, { params: { ...ind.params, showSessionTag: v } })
                            }
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Colors */}
                  <div className="space-y-1.5 pt-2 border-t border-[#2E2E2E]/70">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[#787B86]">
                      Colors
                    </div>
                    <div className="flex flex-wrap gap-3">
                      {Object.entries(ind.colors).map(([ckey, cval]) => (
                        <label
                          key={ckey}
                          className="flex items-center gap-1.5 text-[11px] text-[#9598A1] capitalize"
                        >
                          <span>{ckey}</span>
                          <input
                            type="color"
                            value={/^#[0-9a-fA-F]{6}$/.test(cval) ? cval : '#2962FF'}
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
                </div>
              );
            })
          )}
        </div>
      )}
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
  const [targetSymbol, setTargetSymbol] = useState<SymbolId>(activePane?.symbol ?? 'OANDA:XAUUSD');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fetchingBinance, setFetchingBinance] = useState(false);
  const [idbStats, setIdbStats] = useState<{ count: number; totalBytes: number }>({ count: 0, totalBytes: 0 });

  useEffect(() => {
    void getHistoryChunkStats().then(setIdbStats);
  }, [customDatasets]);

  if (!activePane) return null;

  const syncedRealCount = INSTRUMENT_LIST.filter(
    (inst) => (serverDatasets[inst.id]?.barCount ?? 0) > 0
  ).length;

  const handleFile = async (file: File) => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const text = await file.text();
      const parsed = parseHistoricalData(text);
      if (parsed.error || parsed.candles.length === 0) {
        setErrorMsg(parsed.error || 'Could not parse file.');
        return;
      }
      setCustomDataset(targetSymbol, parsed.candles);
      setStatusMsg(
        `Loaded ${parsed.candles.length.toLocaleString()} bars (${parsed.format}) into ${INSTRUMENTS[targetSymbol]?.ticker ?? targetSymbol} & saved to IndexedDB.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to read file.');
    }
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
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatusMsg(`Exported ${candles.length.toLocaleString()} Spot candles (${INSTRUMENTS[activePane.symbol]?.ticker ?? activePane.symbol} ${activePane.timeframe}).`);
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

      <div className="p-4 space-y-4 max-h-[78dvh] overflow-y-auto">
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
                e.target.value = '';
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
