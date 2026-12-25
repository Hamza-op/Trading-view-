import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  Database,
  Download,
  Eye,
  EyeOff,
  Layers,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { AssetClass, IndicatorType, SymbolId } from '../data/types';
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

const SwitchToggle: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel?: string;
  size?: 'sm' | 'md';
}> = ({ checked, onChange, ariaLabel, size = 'md' }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    onClick={(e) => {
      e.stopPropagation();
      onChange(!checked);
    }}
    className={`relative inline-flex shrink-0 items-center rounded-full border transition-colors ${
      size === 'sm' ? 'h-4 w-7' : 'h-5 w-9'
    } ${
      checked
        ? 'bg-[#2962FF] border-[#2962FF]'
        : 'bg-[#222631] border-[#343947] hover:border-[#4A5164]'
    }`}
  >
    <span
      className={`inline-block rounded-full bg-white shadow transition-transform ${
        size === 'sm'
          ? `h-2.5 w-2.5 ${checked ? 'translate-x-3.5' : 'translate-x-0.5'}`
          : `h-3.5 w-3.5 ${checked ? 'translate-x-4' : 'translate-x-0.5'}`
      }`}
    />
  </button>
);

const StepperNumber: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (next: number) => void;
}> = ({ label, value, min, max, step = 1, onChange }) => {
  const clamp = (v: number) => {
    const decimals = step < 1 ? 2 : 0;
    const rounded = Number(Math.min(max, Math.max(min, v)).toFixed(decimals));
    return rounded;
  };
  return (
    <div className="flex flex-col gap-1 bg-[#1A1D24] border border-[#2A2E39] rounded-md p-2">
      <span className="text-[10px] font-medium text-[#9598A1] truncate">{label}</span>
      <div className="flex items-center justify-between gap-1">
        <button
          type="button"
          onClick={() => onChange(clamp(value - step))}
          aria-label={`Decrease ${label}`}
          className="w-6 h-6 rounded bg-[#222631] hover:bg-[#2E3443] text-[#DBDBDB] flex items-center justify-center shrink-0 transition-colors"
        >
          <Minus className="w-3 h-3" />
        </button>
        <input
          type="number"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (Number.isFinite(v)) onChange(clamp(v));
          }}
          className="w-full min-w-0 bg-transparent text-center font-mono text-xs font-semibold text-[#F2F2F2] focus:outline-none"
        />
        <button
          type="button"
          onClick={() => onChange(clamp(value + step))}
          aria-label={`Increase ${label}`}
          className="w-6 h-6 rounded bg-[#222631] hover:bg-[#2E3443] text-[#DBDBDB] flex items-center justify-center shrink-0 transition-colors"
        >
          <Plus className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
};

const ColorSwatchChip: React.FC<{
  label: string;
  value: string;
  onChange: (next: string) => void;
}> = ({ label, value, onChange }) => {
  const safeHex = /^#[0-9a-fA-F]{6}$/.test(value) ? value : '#2962FF';
  return (
    <label className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-[#1A1D24] border border-[#2A2E39] hover:border-[#3E4455] text-[11px] text-[#DBDBDB] cursor-pointer transition-colors">
      <span
        className="w-3 h-3 rounded-full border border-white/25 shrink-0"
        style={{ backgroundColor: safeHex }}
      />
      <span className="capitalize">{label}</span>
      <input
        type="color"
        value={safeHex}
        onChange={(e) => onChange(e.target.value)}
        className="sr-only"
      />
    </label>
  );
};

const ALCHEMIST_PRESETS = [
  {
    id: 'optimized' as const,
    title: 'Optimized (Gold & Tech)',
    badge: 'Recommended',
    desc: 'LDN+NY · EMA 50/200 · Pin/Engulf · 3.0R · Disc 65%',
    params: {
      swingLength: 2,
      minRR: 1.8,
      targetRR: 3.0,
      slAtrBuffer: 0.35,
      minRiskAtr: 0.8,
      maxRiskAtr: 3.5,
      discountMax: 65,
      cooldownBars: 4,
      allowAsia: false,
      allowLondon: true,
      allowNewYorkAm: true,
      allowNewYorkPm: true,
      requireTrendBias: true,
      requireRejectionConfirm: true,
      requireInducement: true,
      requireSessionSetup: false,
      requireQuarterlyTheory: false,
      requireSmt: false,
      refineFromHtf: false,
    },
  },
  {
    id: 'balanced' as const,
    title: 'All-Session Balanced',
    badge: '4 Sessions',
    desc: 'All 4 sessions · EMA 50/200 · Pin/Engulf · 2.5R',
    params: {
      swingLength: 2,
      minRR: 1.8,
      targetRR: 2.5,
      slAtrBuffer: 0.35,
      minRiskAtr: 0.8,
      maxRiskAtr: 3.5,
      discountMax: 65,
      cooldownBars: 4,
      allowAsia: true,
      allowLondon: true,
      allowNewYorkAm: true,
      allowNewYorkPm: true,
      requireTrendBias: true,
      requireRejectionConfirm: true,
      requireInducement: true,
      requireSessionSetup: false,
      requireQuarterlyTheory: false,
      requireSmt: false,
      refineFromHtf: false,
    },
  },
  {
    id: 'strict' as const,
    title: 'Strict Full-Book',
    badge: 'Max Confluence',
    desc: 'London + NY AM · All 4 pillars + HTF · ERL Target',
    params: {
      swingLength: 3,
      minRR: 2.0,
      targetRR: 0,
      slAtrBuffer: 0.15,
      minRiskAtr: 0,
      maxRiskAtr: 99,
      discountMax: 100,
      cooldownBars: 5,
      allowAsia: false,
      allowLondon: true,
      allowNewYorkAm: true,
      allowNewYorkPm: false,
      requireTrendBias: false,
      requireRejectionConfirm: false,
      requireInducement: true,
      requireSessionSetup: true,
      requireQuarterlyTheory: true,
      requireSmt: true,
      refineFromHtf: true,
    },
  },
] as const;

const IndicatorsModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const indicators = useTradingStore((s) => s.indicators);
  const indicatorModalInitialType = useTradingStore((s) => s.indicatorModalInitialType);
  const addIndicator = useTradingStore((s) => s.addIndicator);
  const removeIndicator = useTradingStore((s) => s.removeIndicator);
  const updateIndicator = useTradingStore((s) => s.updateIndicator);
  const toggleIndicatorVisibility = useTradingStore((s) => s.toggleIndicatorVisibility);
  const setBottomDrawerTab = useTradingStore((s) => s.setBottomDrawerTab);
  const showToast = useTradingStore((s) => s.showToast);

  const [selectedType, setSelectedType] = useState<IndicatorType>(() => {
    if (indicatorModalInitialType) return indicatorModalInitialType;
    return indicators[0]?.type ?? 'msnr_key_levels';
  });

  useEffect(() => {
    if (indicatorModalInitialType) setSelectedType(indicatorModalInitialType);
  }, [indicatorModalInitialType]);

  const allActive = INDICATOR_CATALOG.every((cat) => indicators.some((i) => i.type === cat.type));
  const selectedCatalog =
    INDICATOR_CATALOG.find((c) => c.type === selectedType) ?? INDICATOR_CATALOG[0];
  const selectedInd = indicators.find((i) => i.type === selectedCatalog.type) ?? null;

  const getSummary = (type: IndicatorType): string => {
    const inst = indicators.find((i) => i.type === type);
    if (!inst) return type === 'msnr_key_levels' ? 'Valid & unused levels only' : 'All-session SMC × LIT entries';
    if (type === 'msnr_key_levels') {
      const enabledCount = [
        inst.params.showSR !== false,
        inst.params.showFlip !== false,
        inst.params.showOcl !== false,
        inst.params.showQm !== false,
        inst.params.showStrongOb !== false,
      ].filter(Boolean).length;
      return `Valid Only · ${enabledCount}/5 groups · Sw ${Number(inst.params.swingLength ?? 4)}`;
    }
    const sessCount = [
      inst.params.allowAsia !== false,
      inst.params.allowLondon !== false,
      inst.params.allowNewYorkAm !== false,
      inst.params.allowNewYorkPm !== false,
    ].filter(Boolean).length;
    const pillarCount = [
      inst.params.requireInducement !== false,
      (inst.params.requireSessionSetup !== undefined
        ? inst.params.requireSessionSetup !== false
        : inst.params.requireAsiaKillzone !== false),
      inst.params.requireQuarterlyTheory !== false,
      inst.params.requireSmt !== false,
    ].filter(Boolean).length;
    return `${sessCount} sess · ${pillarCount} pillars · 1:${Number(inst.params.minRR ?? 1.8).toFixed(1)}R`;
  };

  const resetDefaults = () => {
    if (!selectedInd) return;
    updateIndicator(selectedInd.id, {
      params: { ...selectedCatalog.defaultParams },
      colors: { ...selectedCatalog.defaultColors },
    });
    showToast(`Reset ${selectedCatalog.shortName} to optimized defaults`);
  };

  const toggleStackAll = () => {
    if (allActive) {
      for (const ind of indicators) removeIndicator(ind.id);
      showToast('Removed all indicators from chart');
    } else {
      for (const cat of INDICATOR_CATALOG) {
        if (!indicators.some((i) => i.type === cat.type)) addIndicator(cat.type);
      }
      showToast('Loaded both MSNR Key Levels & Alchemist Entries');
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Alchemist ISC 1.0 Indicators"
      className="w-full max-w-3xl max-h-[90dvh] flex flex-col bg-[#13151A] border border-[#2A2E39] rounded-t-xl sm:rounded-lg shadow-2xl overflow-hidden"
    >
      {/* Top Studio Header */}
      <div className="flex items-center justify-between gap-3 px-4 py-3 bg-[#1A1D24] border-b border-[#2A2E39]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-md bg-[#2962FF]/20 border border-[#2962FF]/40 flex items-center justify-center shrink-0">
            <Layers className="w-4 h-4 text-[#669DF6]" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-[#F2F2F2] truncate">
                Alchemist ISC 1.0 · Indicators
              </h2>
              <span className="px-1.5 py-0.5 rounded bg-[#222631] border border-[#2A2E39] text-[10px] font-mono text-[#9598A1] shrink-0">
                {indicators.length}/{INDICATOR_CATALOG.length} active
              </span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={toggleStackAll}
            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border transition-colors ${
              allActive
                ? 'bg-[#F23645]/12 hover:bg-[#F23645]/22 border-[#F23645]/40 text-[#F87171]'
                : 'bg-[#089981]/15 hover:bg-[#089981]/25 border-[#089981]/45 text-[#34D399]'
            }`}
          >
            {allActive ? 'Clear All' : '+ Load Both'}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Indicators"
            className="p-1.5 rounded-md text-[#9598A1] hover:text-[#F2F2F2] hover:bg-[#222631] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Master-Detail Body */}
      <div className="flex-1 min-h-0 flex flex-col sm:flex-row overflow-hidden">
        {/* Left Navigation Rail */}
        <aside className="sm:w-64 shrink-0 bg-[#161920] border-b sm:border-b-0 sm:border-r border-[#2A2E39] p-3 flex flex-col justify-between gap-3">
          <div className="grid grid-cols-2 sm:grid-cols-1 gap-2">
            {INDICATOR_CATALOG.map((cat, idx) => {
              const inst = indicators.find((i) => i.type === cat.type);
              const isSelected = selectedType === cat.type;
              const statusColor = !inst
                ? 'bg-[#4A5164]'
                : inst.visible
                ? 'bg-[#089981]'
                : 'bg-[#F59E0B]';
              return (
                <div
                  key={cat.type}
                  onClick={() => setSelectedType(cat.type)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedType(cat.type);
                    }
                  }}
                  className={`rounded-lg border p-2.5 cursor-pointer transition-all ${
                    isSelected
                      ? 'bg-[#222631] border-[#2962FF] shadow-[0_0_0_1px_rgba(41,98,255,0.25)]'
                      : 'bg-[#1A1D24] border-[#2A2E39] hover:border-[#3D4354]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusColor}`} />
                        <span className="text-[11px] font-semibold text-[#F2F2F2] truncate">
                          {idx + 1}. {cat.shortName}
                        </span>
                      </div>
                      <div className="text-[10px] text-[#9598A1] mt-1 leading-snug truncate">
                        {getSummary(cat.type)}
                      </div>
                    </div>
                    <SwitchToggle
                      size="sm"
                      checked={Boolean(inst)}
                      ariaLabel={`Toggle ${cat.shortName}`}
                      onChange={(next) => {
                        if (next && !inst) addIndicator(cat.type);
                        if (!next && inst) removeIndicator(inst.id);
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => {
              setBottomDrawerTab('strategy');
              onClose();
            }}
            className="hidden sm:flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#1A1D24] hover:bg-[#222631] border border-[#2A2E39] hover:border-[#3D4354] text-[11px] font-medium text-[#DBDBDB] transition-colors"
          >
            <span>Open in Strategy Tester</span>
            <ArrowRight className="w-3.5 h-3.5 text-[#669DF6]" />
          </button>
        </aside>

        {/* Right Inspector Panel */}
        <section className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 pb-[env(safe-area-inset-bottom)]">
          {/* Inspector Sub-header */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#2A2E39]">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-[#F2F2F2] truncate">
                  {selectedCatalog.name}
                </h3>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold border ${
                    !selectedInd
                      ? 'bg-[#222631] border-[#343947] text-[#9598A1]'
                      : selectedInd.visible
                      ? 'bg-[#089981]/15 border-[#089981]/40 text-[#34D399]'
                      : 'bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#FBBF24]'
                  }`}
                >
                  {!selectedInd ? 'OFF' : selectedInd.visible ? 'ON' : 'HIDDEN'}
                </span>
              </div>
              <p className="text-[11px] text-[#9598A1] mt-0.5">{selectedCatalog.description}</p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {selectedInd ? (
                <>
                  <button
                    type="button"
                    onClick={() => toggleIndicatorVisibility(selectedInd.id)}
                    title={selectedInd.visible ? 'Hide on chart' : 'Show on chart'}
                    aria-label={selectedInd.visible ? 'Hide indicator' : 'Show indicator'}
                    className="p-1.5 rounded-md bg-[#1A1D24] hover:bg-[#222631] border border-[#2A2E39] text-[#DBDBDB]"
                  >
                    {selectedInd.visible ? (
                      <Eye className="w-3.5 h-3.5" />
                    ) : (
                      <EyeOff className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={resetDefaults}
                    title="Reset to default settings"
                    aria-label="Reset indicator defaults"
                    className="p-1.5 rounded-md bg-[#1A1D24] hover:bg-[#222631] border border-[#2A2E39] text-[#DBDBDB]"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeIndicator(selectedInd.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#F23645]/12 hover:bg-[#F23645] border border-[#F23645]/35 text-[#F87171] hover:text-white text-[11px] font-medium transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remove</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => addIndicator(selectedCatalog.type)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-[#2962FF] hover:bg-[#1E53E5] text-white text-xs font-semibold transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add to Chart</span>
                </button>
              )}
            </div>
          </div>

          {!selectedInd ? (
            <div className="space-y-3 py-2">
              {selectedCatalog.type === 'msnr_key_levels' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[
                    ['Body-Based R / S', 'A-shape & V-shape candle body peaks/troughs'],
                    ['RBS / SBR Flips', 'Role reversals confirmed by candle close'],
                    ['OCL Boundary', 'Open Candle Level between momentum candles'],
                    ['QM & Strong OB', 'Quasimodo shoulder + Sweep/Engulfing OB'],
                  ].map(([title, sub]) => (
                    <div
                      key={title}
                      className="rounded-lg bg-[#1A1D24] border border-[#2A2E39] p-3"
                    >
                      <div className="text-xs font-semibold text-[#F2F2F2]">{title}</div>
                      <div className="text-[11px] text-[#9598A1] mt-0.5">{sub}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[
                    ['All 4 Sessions', 'Asia, London, NY AM & NY PM toggles'],
                    ['Fresh POI Entries Only', 'Fires once on first untouched MSNR tap'],
                    ['Optional Boosters', 'QT, Session Sweep, SMT & HTF→LTF'],
                    ['Synced Backtester', 'Mirrors directly with Strategy Tester'],
                  ].map(([title, sub]) => (
                    <div
                      key={title}
                      className="rounded-lg bg-[#1A1D24] border border-[#2A2E39] p-3"
                    >
                      <div className="text-xs font-semibold text-[#F2F2F2]">{title}</div>
                      <div className="text-[11px] text-[#9598A1] mt-0.5">{sub}</div>
                    </div>
                  ))}
                </div>
              )}
              <button
                type="button"
                onClick={() => addIndicator(selectedCatalog.type)}
                className="w-full py-2.5 rounded-lg bg-[#2962FF] hover:bg-[#1E53E5] text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Add {selectedCatalog.shortName} to Chart</span>
              </button>
            </div>
          ) : selectedInd.type === 'msnr_key_levels' ? (
            <div className="space-y-4">
              {/* Valid-only PDF callout */}
              <div className="flex items-start gap-2.5 px-3 py-2.5 rounded-lg bg-[#089981]/10 border border-[#089981]/30">
                <ShieldCheck className="w-4 h-4 text-[#34D399] shrink-0 mt-0.5" />
                <div className="text-[11px] text-[#D1FAE5] leading-relaxed">
                  <strong>Valid &amp; Unused Only (PDF Rules)</strong> — Any level tapped on any
                  bar or broken by wick/close is hidden immediately.
                </div>
              </div>

              {/* Level Type Cards */}
              <div className="space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#787B86]">
                  Key Level Types &amp; Colors
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[
                    {
                      key: 'showSR',
                      label: 'R / S (Body Turns)',
                      hint: 'A-shape & V-shape peaks/troughs',
                      colorKey: 'resistance',
                      defaultCol: '#F23645',
                    },
                    {
                      key: 'showFlip',
                      label: 'RBS / SBR Flips',
                      hint: 'Role reversal after close break',
                      colorKey: 'flip',
                      defaultCol: '#29B6F6',
                    },
                    {
                      key: 'showOcl',
                      label: 'OCL Boundary',
                      hint: '2-candle momentum open-close',
                      colorKey: 'ocl',
                      defaultCol: '#AB47BC',
                    },
                    {
                      key: 'showQm',
                      label: 'Quasimodo (QM)',
                      hint: 'Left shoulder after head sweep',
                      colorKey: 'qm',
                      defaultCol: '#FBC02D',
                    },
                    {
                      key: 'showStrongOb',
                      label: 'Strong OB',
                      hint: 'Liquidity sweep + engulfing candle',
                      colorKey: 'ob',
                      defaultCol: '#2962FF',
                    },
                  ].map((item) => {
                    const checked = selectedInd.params[item.key] !== false;
                    const colorVal = selectedInd.colors[item.colorKey] || item.defaultCol;
                    const safeHex = /^#[0-9a-fA-F]{6}$/.test(colorVal) ? colorVal : item.defaultCol;
                    return (
                      <div
                        key={item.key}
                        className={`flex items-center justify-between gap-2 p-2.5 rounded-lg border transition-colors ${
                          checked
                            ? 'bg-[#1A1D24] border-[#343947]'
                            : 'bg-[#161920] border-[#252934] opacity-70'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <label
                            title={`Pick color for ${item.label}`}
                            className="w-4 h-4 rounded-full border border-white/25 cursor-pointer shrink-0"
                            style={{ backgroundColor: safeHex }}
                          >
                            <input
                              type="color"
                              value={safeHex}
                              onChange={(e) =>
                                updateIndicator(selectedInd.id, {
                                  colors: { ...selectedInd.colors, [item.colorKey]: e.target.value },
                                })
                              }
                              className="sr-only"
                            />
                          </label>
                          <div className="min-w-0">
                            <div className="text-[11px] font-semibold text-[#F2F2F2] truncate">
                              {item.label}
                            </div>
                            <div className="text-[10px] text-[#9598A1] truncate">{item.hint}</div>
                          </div>
                        </div>
                        <SwitchToggle
                          size="sm"
                          checked={checked}
                          ariaLabel={item.label}
                          onChange={(v) =>
                            updateIndicator(selectedInd.id, {
                              params: { ...selectedInd.params, [item.key]: v },
                            })
                          }
                        />
                      </div>
                    );
                  })}
                  <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-[#1A1D24] border border-[#2A2E39]">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-[#F2F2F2]">
                        Timeframe Prefix
                      </div>
                      <div className="text-[10px] text-[#9598A1]">Show e.g. 15m QM / 1H OCL</div>
                    </div>
                    <SwitchToggle
                      size="sm"
                      checked={selectedInd.params.showTimeframeTag !== false}
                      ariaLabel="Timeframe Prefix"
                      onChange={(v) =>
                        updateIndicator(selectedInd.id, {
                          params: { ...selectedInd.params, showTimeframeTag: v },
                        })
                      }
                    />
                  </div>
                </div>
              </div>

              {/* Precision & Support Color */}
              <div className="space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#787B86]">
                  Detection Precision
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <StepperNumber
                    label="Swing Length"
                    value={Number(selectedInd.params.swingLength ?? 4)}
                    min={1}
                    max={12}
                    onChange={(v) =>
                      updateIndicator(selectedInd.id, {
                        params: { ...selectedInd.params, swingLength: v },
                      })
                    }
                  />
                  <StepperNumber
                    label="Max Levels"
                    value={Number(selectedInd.params.maxLevels ?? 18)}
                    min={4}
                    max={50}
                    onChange={(v) =>
                      updateIndicator(selectedInd.id, {
                        params: { ...selectedInd.params, maxLevels: v },
                      })
                    }
                  />
                  <div className="col-span-2 sm:col-span-1 flex items-center bg-[#1A1D24] border border-[#2A2E39] rounded-md p-2">
                    <ColorSwatchChip
                      label="Support"
                      value={selectedInd.colors.support || '#089981'}
                      onChange={(v) =>
                        updateIndicator(selectedInd.id, {
                          colors: { ...selectedInd.colors, support: v },
                        })
                      }
                    />
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Preset Cards */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#787B86]">
                  <Sparkles className="w-3 h-3 text-[#FBC02D]" />
                  <span>Quick Presets</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {ALCHEMIST_PRESETS.map((preset) => {
                    const isActivePreset = Object.entries(preset.params).every(([k, val]) => {
                      const cur =
                        k === 'requireSessionSetup' &&
                        selectedInd.params.requireSessionSetup === undefined
                          ? selectedInd.params.requireAsiaKillzone
                          : selectedInd.params[k];
                      return cur === val;
                    });
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          updateIndicator(selectedInd.id, {
                            params: { ...selectedInd.params, ...preset.params },
                          });
                          showToast(`Applied ${preset.title} preset`);
                        }}
                        className={`text-left p-2.5 rounded-lg border transition-all ${
                          isActivePreset
                            ? 'bg-[#2962FF]/15 border-[#2962FF] text-[#F2F2F2]'
                            : 'bg-[#1A1D24] border-[#2A2E39] hover:border-[#3D4354] text-[#DBDBDB]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[11px] font-semibold truncate">{preset.title}</span>
                          {isActivePreset && <Check className="w-3.5 h-3.5 text-[#669DF6] shrink-0" />}
                        </div>
                        <div className="text-[9.5px] font-mono text-[#669DF6] mt-0.5">
                          {preset.badge}
                        </div>
                        <div className="text-[10px] text-[#9598A1] mt-1 leading-snug">
                          {preset.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Trading Sessions Grid */}
              <div className="space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#787B86]">
                  Trading Sessions
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[
                    { key: 'allowAsia', label: 'Asia', hours: '00–05 UTC' },
                    { key: 'allowLondon', label: 'London', hours: '06–11 UTC' },
                    { key: 'allowNewYorkAm', label: 'NY AM', hours: '12–16 UTC' },
                    { key: 'allowNewYorkPm', label: 'NY PM', hours: '17–21 UTC' },
                  ].map((sess) => {
                    const checked = selectedInd.params[sess.key] !== false;
                    return (
                      <button
                        key={sess.key}
                        type="button"
                        onClick={() =>
                          updateIndicator(selectedInd.id, {
                            params: { ...selectedInd.params, [sess.key]: !checked },
                          })
                        }
                        className={`p-2 rounded-lg border text-left transition-colors ${
                          checked
                            ? 'bg-[#2962FF]/15 border-[#2962FF] text-[#F2F2F2]'
                            : 'bg-[#161920] border-[#2A2E39] text-[#787B86] hover:text-[#DBDBDB]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[11px] font-semibold">{sess.label}</span>
                          <span
                            className={`w-2 h-2 rounded-full ${
                              checked ? 'bg-[#34D399]' : 'bg-[#3E4455]'
                            }`}
                          />
                        </div>
                        <div className="text-[10px] font-mono text-[#9598A1] mt-0.5">
                          {sess.hours}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Confluence Pillars */}
              <div className="space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#787B86]">
                  Confluence Pillars (Toggle OFF for more trades)
                </div>
                <div className="divide-y divide-[#252934] rounded-lg border border-[#2A2E39] bg-[#1A1D24] overflow-hidden">
                  {[
                    {
                      key: 'requireTrendBias',
                      label: 'EMA 50/200 Order-Flow Bias',
                      hint: 'Trade with EMA 50/200 direction & POI on trend side',
                      checked: selectedInd.params.requireTrendBias !== false,
                    },
                    {
                      key: 'requireRejectionConfirm',
                      label: 'Pin / Engulf Confirmation',
                      hint: 'Wait up to 2 bars after POI tap for rejection candle',
                      checked: selectedInd.params.requireRejectionConfirm !== false,
                    },
                    {
                      key: 'requireInducement',
                      label: 'LIT Inducement Sweep',
                      hint: 'Require minor swing sweep within 24 bars before POI tap',
                      checked: selectedInd.params.requireInducement !== false,
                    },
                    {
                      key: 'requireSessionSetup',
                      label: 'Session Sweep / Asia Fibo',
                      hint: 'Require Asia range / prior-session sweep or 90m micro-cycle',
                      checked:
                        selectedInd.params.requireSessionSetup !== undefined
                          ? selectedInd.params.requireSessionSetup !== false
                          : selectedInd.params.requireAsiaKillzone !== false,
                    },
                    {
                      key: 'requireQuarterlyTheory',
                      label: 'Quarterly Theory (AMDX / XAMD)',
                      hint: 'Filter entries to approved manipulation/distribution quarters',
                      checked: selectedInd.params.requireQuarterlyTheory !== false,
                    },
                    {
                      key: 'requireSmt',
                      label: 'SMT Divergence',
                      hint: 'Require correlated twin divergence (e.g., XAU vs XAG)',
                      checked: selectedInd.params.requireSmt !== false,
                    },
                    {
                      key: 'refineFromHtf',
                      label: 'HTF → LTF Refinement',
                      hint: 'Require LTF POI aligned inside parent HTF MSNR level',
                      checked: selectedInd.params.refineFromHtf !== false,
                    },
                  ].map((p) => (
                    <div
                      key={p.key}
                      className="flex items-center justify-between gap-3 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold text-[#F2F2F2]">{p.label}</div>
                        <div className="text-[10px] text-[#9598A1] truncate">{p.hint}</div>
                      </div>
                      <SwitchToggle
                        size="sm"
                        checked={p.checked}
                        ariaLabel={p.label}
                        onChange={(v) =>
                          updateIndicator(selectedInd.id, {
                            params: { ...selectedInd.params, [p.key]: v },
                          })
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* Risk & Timing Steppers */}
              <div className="space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#787B86]">
                  Risk &amp; Timing
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <StepperNumber
                    label="Target R:R (0=ERL)"
                    value={Number(selectedInd.params.targetRR ?? 3.0)}
                    min={0}
                    max={15}
                    step={0.1}
                    onChange={(v) =>
                      updateIndicator(selectedInd.id, {
                        params: { ...selectedInd.params, targetRR: v },
                      })
                    }
                  />
                  <StepperNumber
                    label="Min R:R"
                    value={Number(selectedInd.params.minRR ?? 1.8)}
                    min={1}
                    max={20}
                    step={0.1}
                    onChange={(v) =>
                      updateIndicator(selectedInd.id, {
                        params: { ...selectedInd.params, minRR: v },
                      })
                    }
                  />
                  <StepperNumber
                    label="Discount/Prem %"
                    value={Number(selectedInd.params.discountMax ?? 65)}
                    min={30}
                    max={100}
                    step={5}
                    onChange={(v) =>
                      updateIndicator(selectedInd.id, {
                        params: { ...selectedInd.params, discountMax: v },
                      })
                    }
                  />
                  <StepperNumber
                    label="Swing Len"
                    value={Number(selectedInd.params.swingLength ?? 2)}
                    min={1}
                    max={8}
                    onChange={(v) =>
                      updateIndicator(selectedInd.id, {
                        params: { ...selectedInd.params, swingLength: v },
                      })
                    }
                  />
                  <StepperNumber
                    label="SL ATR Buf"
                    value={Number(selectedInd.params.slAtrBuffer ?? 0.35)}
                    min={0}
                    max={2}
                    step={0.05}
                    onChange={(v) =>
                      updateIndicator(selectedInd.id, {
                        params: { ...selectedInd.params, slAtrBuffer: v },
                      })
                    }
                  />
                  <StepperNumber
                    label="Min SL (ATR)"
                    value={Number(selectedInd.params.minRiskAtr ?? 0.8)}
                    min={0}
                    max={3}
                    step={0.1}
                    onChange={(v) =>
                      updateIndicator(selectedInd.id, {
                        params: { ...selectedInd.params, minRiskAtr: v },
                      })
                    }
                  />
                  <StepperNumber
                    label="Max SL (ATR)"
                    value={Number(selectedInd.params.maxRiskAtr ?? 3.5)}
                    min={1}
                    max={99}
                    step={0.5}
                    onChange={(v) =>
                      updateIndicator(selectedInd.id, {
                        params: { ...selectedInd.params, maxRiskAtr: v },
                      })
                    }
                  />
                  <StepperNumber
                    label="Cooldown"
                    value={Number(selectedInd.params.cooldownBars ?? 4)}
                    min={1}
                    max={50}
                    onChange={(v) =>
                      updateIndicator(selectedInd.id, {
                        params: { ...selectedInd.params, cooldownBars: v },
                      })
                    }
                  />
                  <StepperNumber
                    label="Asia Start UTC"
                    value={Number(selectedInd.params.asiaStartUtc ?? 0)}
                    min={0}
                    max={23}
                    onChange={(v) =>
                      updateIndicator(selectedInd.id, {
                        params: { ...selectedInd.params, asiaStartUtc: v },
                      })
                    }
                  />
                  <StepperNumber
                    label="Asia End UTC"
                    value={Number(selectedInd.params.asiaEndUtc ?? 5)}
                    min={0}
                    max={23}
                    onChange={(v) =>
                      updateIndicator(selectedInd.id, {
                        params: { ...selectedInd.params, asiaEndUtc: v },
                      })
                    }
                  />
                  <StepperNumber
                    label="QT UTC Offset"
                    value={Number(selectedInd.params.qtUtcOffset ?? -4)}
                    min={-12}
                    max={14}
                    onChange={(v) =>
                      updateIndicator(selectedInd.id, {
                        params: { ...selectedInd.params, qtUtcOffset: v },
                      })
                    }
                  />
                </div>
              </div>

              {/* Display & Colors */}
              <div className="space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#787B86]">
                  Display &amp; Colors
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {[
                    { key: 'showSlTp', label: 'SL / TP Ticks' },
                    { key: 'showBadges', label: 'Entry Badges' },
                    { key: 'showSessionTag', label: 'Session Tag' },
                  ].map((d) => {
                    const checked = selectedInd.params[d.key] !== false;
                    return (
                      <button
                        key={d.key}
                        type="button"
                        onClick={() =>
                          updateIndicator(selectedInd.id, {
                            params: { ...selectedInd.params, [d.key]: !checked },
                          })
                        }
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                          checked
                            ? 'bg-[#2962FF]/15 border-[#2962FF] text-[#F2F2F2]'
                            : 'bg-[#1A1D24] border-[#2A2E39] text-[#9598A1] hover:text-[#DBDBDB]'
                        }`}
                      >
                        {checked && <Check className="w-3 h-3 text-[#669DF6]" />}
                        <span>{d.label}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  {Object.entries(selectedInd.colors).map(([ckey, cval]) => (
                    <ColorSwatchChip
                      key={ckey}
                      label={ckey}
                      value={cval}
                      onChange={(next) =>
                        updateIndicator(selectedInd.id, {
                          colors: { ...selectedInd.colors, [ckey]: next },
                        })
                      }
                    />
                  ))}
                </div>
              </div>
            </div>
          )}
        </section>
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
