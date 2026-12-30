import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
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
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { AssetClass, IndicatorType, SymbolId } from '../data/types';
import { INSTRUMENT_LIST, INSTRUMENTS, formatPrice } from '../data/instruments';
import { exportCandlesToCsv, parseHistoricalData } from '../data/csvParser';
import { PLUGGABLE_CONNECTORS, binanceDataFeed } from '../data/dataFeedAdapter';
import { getImportedChartCandles } from '../data/realDatasetHelpers';
import { fetchChartCandlesWindow, prefetchChartWindow } from '../data/marketClient';
import { getHistoryChunkStats } from '../data/db';
import { INDICATOR_CATALOG } from '../indicators/catalog';
import { useTradingStore } from '../store/useTradingStore';
import { ChartSettingsModal } from './ChartSettingsModal';
import { GoToDateModal } from './GoToDateModal';
import { SymbolBadge } from './SymbolBadge';
import {
  StudioButton,
  StudioFilterPills,
  StudioModal,
  StudioModalBackdrop,
  StudioModalHeader,
  StudioSearchInput,
} from './ui/StudioModal';

const HANDLED_MODALS = new Set([
  'symbol_search',
  'indicators',
  'settings',
  'data_importer',
  'go_to_date',
]);

type BrokerFilter = 'All' | 'OANDA' | 'SAXO' | 'BINANCE' | 'Other';

const BROKER_FILTERS: ReadonlyArray<{ id: BrokerFilter; label: string }> = [
  { id: 'All', label: 'All Brokers' },
  { id: 'OANDA', label: 'OANDA' },
  { id: 'SAXO', label: 'SAXO' },
  { id: 'BINANCE', label: 'Binance' },
  { id: 'Other', label: 'Indices & ETFs' },
];

function matchesBrokerFilter(exchange: string, brokerFilter: BrokerFilter): boolean {
  if (brokerFilter === 'All') return true;
  if (brokerFilter === 'Other') {
    return exchange !== 'OANDA' && exchange !== 'SAXO' && exchange !== 'BINANCE';
  }
  return exchange === brokerFilter;
}

const ASSET_CLASS_FILTERS: ReadonlyArray<{ id: 'All' | AssetClass; label: string }> = [
  { id: 'All', label: 'All' },
  { id: 'Metals', label: 'Metals' },
  { id: 'Forex', label: 'Forex' },
  { id: 'Indices', label: 'Indices' },
  { id: 'Crypto', label: 'Crypto' },
  { id: 'Commodities', label: 'Commodities' },
  { id: 'ETFs', label: 'ETFs' },
];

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
    <StudioModalBackdrop onClose={handleBackdropClose}>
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
          <StudioModal size="sm" sheetOnMobile={false} ariaLabel="Go to Date Locked">
            <StudioModalHeader
              icon={<EyeOff className="w-4 h-4" />}
              accent="amber"
              title="Blind Mode Active"
              onClose={() => setActiveModal(null)}
              closeAriaLabel="Close"
            />
            <div className="p-5 text-center space-y-3 text-[13px] text-[#9EA3B0]">
              <p className="leading-relaxed">
                Date jumping is locked while Blind Mode is active so the session timestamp stays hidden. Click Reveal on the Replay bar first.
              </p>
              <StudioButton variant="secondary" onClick={() => setActiveModal(null)}>
                Close
              </StudioButton>
            </div>
          </StudioModal>
        ) : (
          <GoToDateModal onClose={() => setActiveModal(null)} />
        ))}
    </StudioModalBackdrop>
  );
};

const SymbolSearchModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'All' | AssetClass>('All');
  const [brokerFilter, setBrokerFilter] = useState<BrokerFilter>('All');
  const [activeIdx, setActiveIdx] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const activePaneId = useTradingStore((s) => s.activePaneId);
  const panes = useTradingStore((s) => s.panes);
  const serverDatasets = useTradingStore((s) => s.serverDatasets);
  const customDatasets = useTradingStore((s) => s.customDatasets);
  const activePrices = useTradingStore((s) => s.activePrices);
  const replayActive = useTradingStore((s) => s.replayActive);
  const blindMode = useTradingStore((s) => s.blindMode);
  const blindRevealed = useTradingStore((s) => s.blindRevealed);
  const setPaneSymbol = useTradingStore((s) => s.setPaneSymbol);
  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];
  const isBlindHidden = replayActive && blindMode && !blindRevealed;

  const filtered = INSTRUMENT_LIST.filter((inst) => {
    if (filter !== 'All' && inst.assetClass !== filter) return false;
    if (!matchesBrokerFilter(inst.exchange, brokerFilter)) return false;
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      inst.id.toLowerCase().includes(q) ||
      inst.ticker.toLowerCase().includes(q) ||
      inst.displayName.toLowerCase().includes(q) ||
      inst.description.toLowerCase().includes(q) ||
      inst.exchange.toLowerCase().includes(q)
    );
  });

  useEffect(() => {
    setActiveIdx(0);
  }, [query, filter, brokerFilter]);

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
    <StudioModal size="lg" ariaLabel="Symbol Search">
      <StudioModalHeader
        icon={<Search className="w-4 h-4" strokeWidth={1.85} />}
        accent="blue"
        title="Symbol Search"
        badge={`${filtered.length} markets`}
        actions={
          <span className="hidden sm:inline text-[11px] text-[#787E8F] mr-1">
            ↑↓ navigate · ↵ select
          </span>
        }
        onClose={onClose}
        closeAriaLabel="Close Symbol Search"
      />

      {isBlindHidden ? (
        <div className="p-6 text-center space-y-2 text-[13px] text-[#9EA3B0]">
          <div className="text-[#FBBF24] font-semibold">Blind Mode Active</div>
          <p className="leading-relaxed">
            Symbol switching is locked while Blind Mode is active so the current instrument stays hidden. Click Reveal on the Replay bar first.
          </p>
        </div>
      ) : (
        <>
          <div className="px-4 py-3 bg-[#14161B] border-b border-white/[0.07] space-y-2 shrink-0">
            <StudioSearchInput
              autoFocus
              value={query}
              onChange={setQuery}
              placeholder="Search ticker, market, or broker (e.g. XAUUSD, SAXO, OANDA, BTC)..."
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
            />
            <div className="flex flex-col gap-1.5">
              <StudioFilterPills
                options={BROKER_FILTERS}
                value={brokerFilter}
                onChange={setBrokerFilter}
                ariaLabel="Filter markets by broker"
              />
              <StudioFilterPills
                options={ASSET_CLASS_FILTERS}
                value={filter}
                onChange={setFilter}
                ariaLabel="Filter markets by asset class"
              />
            </div>
          </div>

          <div
            ref={listRef}
            className="flex-1 min-h-0 max-h-[58dvh] sm:max-h-[380px] overflow-y-auto p-2 space-y-0.5 pb-[max(12px,env(safe-area-inset-bottom))]"
          >
            {filtered.length === 0 ? (
              <div className="py-10 text-center text-[12.5px] text-[#8E93A2]">
                No matching markets found
              </div>
            ) : (
              filtered.map((inst, idx) => {
                const ds = serverDatasets[inst.id];
                const hasReal = (ds?.barCount ?? 0) > 0;
                const hasCsv = (customDatasets[inst.id]?.length ?? 0) > 0;
                const quote = activePrices[inst.id];
                const isSelected = activePane.symbol === inst.id;
                const isFocused = idx === activeIdx;
                const chgPct =
                  quote && quote.prevClose > 0
                    ? ((quote.price - quote.prevClose) / quote.prevClose) * 100
                    : null;

                return (
                  <button
                    key={inst.id}
                    type="button"
                    data-sym-idx={idx}
                    onMouseEnter={() => {
                      setActiveIdx(idx);
                      if (!replayActive && !isSelected) {
                        prefetchChartWindow(inst.id, activePane.timeframe);
                      }
                    }}
                    onFocus={() => {
                      if (!replayActive && !isSelected) {
                        prefetchChartWindow(inst.id, activePane.timeframe);
                      }
                    }}
                    onClick={() => handleSelect(inst.id)}
                    className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-left transition-colors ${
                      isFocused
                        ? 'bg-[#2962FF]/15 ring-1 ring-[#2962FF]/35'
                        : isSelected
                        ? 'bg-white/[0.05] hover:bg-white/[0.08]'
                        : 'hover:bg-white/[0.05]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <SymbolBadge symbol={inst.id} size="sm" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[13px] font-semibold text-[#F4F5F7] tracking-[-0.01em] truncate">
                            {inst.ticker.replace('/', '')}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide shrink-0 leading-none ${
                              inst.exchange === 'SAXO'
                                ? 'bg-[#0EA5E9]/15 text-[#38BDF8] border border-[#0EA5E9]/30'
                                : 'bg-white/[0.05] text-[#8E93A2]'
                            }`}
                          >
                            {inst.exchange}
                          </span>
                          {hasCsv ? (
                            <span className="w-1.5 h-1.5 rounded-full bg-[#60A5FA] shrink-0" title="Imported CSV data" />
                          ) : hasReal ? (
                            <span className="w-1.5 h-1.5 rounded-full bg-[#089981] shrink-0" title={`Live · ${ds!.source}`} />
                          ) : null}
                        </div>
                        <div className="text-[11.5px] text-[#8E93A2] truncate mt-0.5">
                          {inst.displayName} · {inst.assetClass}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      {quote ? (
                        <div className="text-right tabular-nums">
                          <div className="text-[12.5px] font-medium text-[#E2E4EA]">
                            {formatPrice(quote.price, inst.id)}
                          </div>
                          {chgPct != null && (
                            <div
                              className={`text-[11px] font-medium ${
                                chgPct >= 0 ? 'text-[#34D399]' : 'text-[#F87171]'
                              }`}
                            >
                              {chgPct >= 0 ? '+' : ''}
                              {chgPct.toFixed(2)}%
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-[11px] text-[#787E8F]">{inst.assetClass}</span>
                      )}

                      {isSelected ? (
                        <span className="w-5 h-5 rounded-full bg-[#2962FF]/20 text-[#6EA0FF] flex items-center justify-center shrink-0">
                          <Check className="w-3.5 h-3.5" strokeWidth={2.2} />
                        </span>
                      ) : isFocused ? (
                        <kbd className="hidden sm:inline-flex items-center justify-center h-5 px-1.5 rounded bg-[#0E1015] border border-white/[0.1] text-[10px] text-[#9EA3B0]">
                          ↵
                        </kbd>
                      ) : null}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </>
      )}
    </StudioModal>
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
  const [msnrAdvancedOpen, setMsnrAdvancedOpen] = useState(false);

  useEffect(() => {
    if (indicatorModalInitialType) setSelectedType(indicatorModalInitialType);
  }, [indicatorModalInitialType]);

  const allActive = INDICATOR_CATALOG.every((cat) => indicators.some((i) => i.type === cat.type));
  const selectedCatalog =
    INDICATOR_CATALOG.find((c) => c.type === selectedType) ?? INDICATOR_CATALOG[0];
  const selectedInd = indicators.find((i) => i.type === selectedCatalog.type) ?? null;

  const getSummary = (type: IndicatorType): string => {
    const inst = indicators.find((i) => i.type === type);
    if (!inst) {
      if (type === 'msnr_key_levels') return 'Aura 12-Lecture · Unused Only · 50% Filter';
      if (type === 'fvg_mtf') return 'MTF Fair Value Gaps + iFVG · Auto-Delete';
      if (type === 'ict_killzones_pivots') return 'Asia · London · NY AM/PM · PDH/PDL · IDR';
      if (type === 'aura_liquidity_crt') return 'EQH/EQL · SH X · IDM Void · 4H/1D/1W CRT';
      if (type === 'smt_divergence') return 'Gold ↔ Silver & Correlated Twin Sweeps';
      if (type === 'aura_entry_confirm') return 'Auto 50% Fib · Tap → Rej/Eng → Body MSS';
      if (type === 'volume_profile_nodes') return 'Gaussian-KDE HVN / LVN & VA';
      if (type === 'smc_inducement') return 'IDM · Body BOS/CHoCH · OB+FVG · 50% EQ';
      return 'All-session SMC × LIT entries';
    }
    if (type === 'msnr_key_levels') {
      const sel = String(inst.params.selectionMode ?? 'first_last');
      const selLbl = sel === 'best_one' ? 'Best 1' : sel === 'all' ? 'All Unused' : 'First & Last';
      const colLbl = String(inst.params.colorMode ?? 'timeframe') === 'type' ? 'Type Colors' : 'TF Colors';
      const mtfLbl = String(inst.params.mtfMode ?? 'auto') === 'off' ? 'Single TF' : 'Skip-1-TF';
      return `${selLbl} · ${colLbl} · ${mtfLbl}`;
    }
    if (type === 'fvg_mtf') {
      const fill = String(inst.params.fillMode ?? 'close').toUpperCase();
      const ifvg = inst.params.showIfvg !== false ? ' + iFVG' : '';
      return `MTF ${String(inst.params.mtfMode ?? 'auto')} · ${fill} fill${ifvg}`;
    }
    if (type === 'ict_killzones_pivots') {
      const idr = inst.params.showIdr2575 !== false ? ' · IDR 25/75' : '';
      return `${Number(inst.params.maxDays ?? 2)}D Sessions · PDH/PWH${idr}`;
    }
    if (type === 'aura_liquidity_crt') {
      return `EQH/EQL · SH X · IDM · HTF CRT · ${Number(inst.params.opacity ?? 75)}%`;
    }
    if (type === 'smt_divergence') {
      return `Swing ${Number(inst.params.swingLength ?? 3)} · Last ${Number(inst.params.maxSignals ?? 4)} SMTs`;
    }
    if (type === 'aura_entry_confirm') {
      const f50 = inst.params.require50Filter !== false ? '50% P/D' : 'All';
      return `${f50} · 3-Step Body MSS · ${Number(inst.params.opacity ?? 80)}%`;
    }
    if (type === 'volume_profile_nodes') {
      const mode = String(inst.params.mode ?? 'rolling');
      const modeLabel =
        mode === 'session'
          ? 'Session'
          : mode === 'composite'
          ? `${Number(inst.params.compositeSessions ?? 3)}D Comp`
          : `${Number(inst.params.lookbackBars ?? 120)}b Roll`;
      return `${modeLabel} · Top ${Number(inst.params.maxNodes ?? 3)} HVN/LVN · ${Number(inst.params.opacity ?? 65)}%`;
    }
    if (type === 'smc_inducement') {
      const modeLabel = String(inst.params.mode ?? 'mechanical') === 'swing' ? 'Swing Pivot' : 'Mechanical';
      const obTag = inst.params.showObFvg !== false ? ' · OB+FVG' : '';
      return `${modeLabel} · Close BOS${obTag} · ${Number(inst.params.opacity ?? 75)}%`;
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
      Boolean(inst.params.avoidHvnChop),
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
      showToast('Loaded all chart indicators');
    }
  };

  return (
    <StudioModal size="xl" ariaLabel="Alchemist ISC 1.0 Indicators">
      <StudioModalHeader
        icon={<Layers className="w-4 h-4" strokeWidth={1.85} />}
        accent="blue"
        title="Indicators"
        subtitle="QuantReplay Suite"
        badge={`${indicators.length}/${INDICATOR_CATALOG.length} active`}
        actions={
          <StudioButton
            size="sm"
            variant={allActive ? 'danger' : 'success'}
            onClick={toggleStackAll}
          >
            {allActive ? 'Clear All' : '+ Load All'}
          </StudioButton>
        }
        onClose={onClose}
        closeAriaLabel="Close Indicators"
      />

      {/* Master-Detail Body */}
      <div className="flex-1 min-h-0 flex flex-col sm:flex-row overflow-hidden">
        {/* Left Navigation Rail */}
        <aside className="sm:w-64 shrink-0 bg-[#121419] border-b sm:border-b-0 sm:border-r border-white/[0.07] p-3 flex flex-col justify-between gap-3">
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
                    ['7 Unused Aura Key Levels', 'HTF A/V (Turtle Soup), RBS/SBR, same-color OCL (+FVG), QML & 0.5 CE'],
                    ['50% Filter + First & Last', 'Discards middle clutter — marks First & Last/Apex beyond 50% (or Best 1)'],
                    ['HTF → LTF Any-Level Refine', 'Once HTF A/V+TS is set, refines on LTF with best matching A, V, RBS, SBR, OCL, QML or CE'],
                    ['Per-TF Color Coding', 'Lecture 4 fixed TF colors (or Type colors) with 0.00¢ cross-chart parity'],
                  ].map(([title, sub]) => (
                    <div key={title} className="rounded-lg bg-[#1A1D24] border border-[#2A2E39] p-3">
                      <div className="text-xs font-semibold text-[#F2F2F2]">{title}</div>
                      <div className="text-[11px] text-[#9598A1] mt-0.5">{sub}</div>
                    </div>
                  ))}
                </div>
              ) : selectedCatalog.type === 'fvg_mtf' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[
                    ['Nephew_Sam_ MTF FVGs', 'Projects 4H, 1H & 15m Fair Value Gaps cleanly onto lower charts'],
                    ['Auto-Deletes Filled Gaps', 'Removes mitigated gaps on Body Close (Lecture 12) or Wick fill'],
                    ['Inversion FVG (iFVG)', 'Automatically flips broken FVGs into Support ↔ Resistance zones'],
                    ['50% CE Midline', 'Subtle midpoint guide inside every active imbalance'],
                  ].map(([title, sub]) => (
                    <div key={title} className="rounded-lg bg-[#1A1D24] border border-[#2A2E39] p-3">
                      <div className="text-xs font-semibold text-[#F2F2F2]">{title}</div>
                      <div className="text-[11px] text-[#9598A1] mt-0.5">{sub}</div>
                    </div>
                  ))}
                </div>
              ) : selectedCatalog.type === 'ict_killzones_pivots' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[
                    ['ICT Killzones (TFO Style)', 'DST-aware NY Asia, London, NY AM, NY Lunch & NY PM windows'],
                    ['Live Session High / Low', 'Extends active session H/L liquidity rails right until swept'],
                    ['Daily & Weekly Pivots', 'PDH, PDL, DO, PWH, PWL & Weekly Open at exact 0.00¢'],
                    ['Aura Lecture 6 IDR 25/75', 'Previous Day 25% Buy bias & 75% Sell bias zones'],
                  ].map(([title, sub]) => (
                    <div key={title} className="rounded-lg bg-[#1A1D24] border border-[#2A2E39] p-3">
                      <div className="text-xs font-semibold text-[#F2F2F2]">{title}</div>
                      <div className="text-[11px] text-[#9598A1] mt-0.5">{sub}</div>
                    </div>
                  ))}
                </div>
              ) : selectedCatalog.type === 'aura_liquidity_crt' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[
                    ['Same-Structure EQH / EQL', 'Matches candle structure & highlights same-color pools (★)'],
                    ['Stop Hunt Liquidity (SH X)', 'Sweep + body-to-body MSS on ≥15m (wick sweeps ★)'],
                    ['IDM Liquidity Voids', 'Clean displacement origins lacking internal pullbacks'],
                    ['4H / 1D / 1W HTF CRT', 'Candle Range Theory targets with Lecture 12 FVG confirmation'],
                  ].map(([title, sub]) => (
                    <div key={title} className="rounded-lg bg-[#1A1D24] border border-[#2A2E39] p-3">
                      <div className="text-xs font-semibold text-[#F2F2F2]">{title}</div>
                      <div className="text-[11px] text-[#9598A1] mt-0.5">{sub}</div>
                    </div>
                  ))}
                </div>
              ) : selectedCatalog.type === 'smt_divergence' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[
                    ['Gold ↔ Silver (XAU/XAG)', 'Aura Lecture 4 correlated twin sweep divergence'],
                    ['Protected vs Swept Swings', 'Flags Bearish HH/LH and Bullish LL/HL divergence live'],
                    ['Auto Twin Loading', 'Supports XAU↔XAG, EUR↔GBP, NAS↔SPX & inverse pairs'],
                    ['Zero Lookahead', 'Strictly causal swing confirmation safe in Bar Replay'],
                  ].map(([title, sub]) => (
                    <div key={title} className="rounded-lg bg-[#1A1D24] border border-[#2A2E39] p-3">
                      <div className="text-xs font-semibold text-[#F2F2F2]">{title}</div>
                      <div className="text-[11px] text-[#9598A1] mt-0.5">{sub}</div>
                    </div>
                  ))}
                </div>
              ) : selectedCatalog.type === 'aura_entry_confirm' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[
                    ['HTF → LTF Refining', 'Refines HTF A/V+TS with any matching unused LTF level (A/V/RBS/SBR/OCL/QML/CE)'],
                    ['Limit Touch & 3-Step MSS', 'Hybrid: pin-point Limit on refined LTF/QML · 3-Step Tap→Rej/Eng→Body MSS on HTF'],
                    ['Exact Pip SL (SAXO Ready)', 'Configurable pip SL (15p refined / 30p std on Gold) synced with Strategy Tester'],
                    ['Auto 50% Fib & Liquidity TP', '0 / 0.50 / 1.0 P/D divider + structural opposing swing / key-level target'],
                  ].map(([title, sub]) => (
                    <div key={title} className="rounded-lg bg-[#1A1D24] border border-[#2A2E39] p-3">
                      <div className="text-xs font-semibold text-[#F2F2F2]">{title}</div>
                      <div className="text-[11px] text-[#9598A1] mt-0.5">{sub}</div>
                    </div>
                  ))}
                </div>
              ) : selectedCatalog.type === 'volume_profile_nodes' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[
                    ['High Volume Nodes (HVN)', 'Accepted fair-value magnets & stall zones'],
                    ['Low Volume Nodes (LVN)', 'Thin-liquidity pockets between HVNs'],
                    ['POC & 70% Value Area', 'Standard CBOT/TV VAH, VAL & Point of Control'],
                    ['Gaussian-KDE · Zero Lookahead', 'Smooth, bin-bias-free & Bar Replay safe'],
                  ].map(([title, sub]) => (
                    <div key={title} className="rounded-lg bg-[#1A1D24] border border-[#2A2E39] p-3">
                      <div className="text-xs font-semibold text-[#F2F2F2]">{title}</div>
                      <div className="text-[11px] text-[#9598A1] mt-0.5">{sub}</div>
                    </div>
                  ))}
                </div>
              ) : selectedCatalog.type === 'smc_inducement' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[
                    ['Valid Pullback IDM', 'Mechanical candle-break pullbacks (inside bars ignored)'],
                    ['Body-Close BOS & CHoCH', 'Protected Strong L/H breaks + wick-only × sweeps'],
                    ['Lecture 7 OB + FVG', 'Strictly unmitigated OB adjacent to FVG + OCL boundary'],
                    ['50% Premium / Discount', 'Active dealing-range 50% equilibrium filter'],
                  ].map(([title, sub]) => (
                    <div key={title} className="rounded-lg bg-[#1A1D24] border border-[#2A2E39] p-3">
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
                    ['Optional Boosters', 'QT, Session Sweep, SMT, HTF & HVN Chop Filter'],
                    ['Synced Backtester', 'Mirrors directly with Strategy Tester'],
                  ].map(([title, sub]) => (
                    <div key={title} className="rounded-lg bg-[#1A1D24] border border-[#2A2E39] p-3">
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
            (() => {
              const activeSel = String(selectedInd.params.selectionMode ?? 'first_last');
              const activeColorMode = String(selectedInd.params.colorMode ?? 'timeframe');
              const manualSwing = Number(selectedInd.params.swingLength ?? 0);

              return (
                <div className="space-y-4">
                  {manualSwing > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-[#2962FF]/12 border border-[#2962FF]/35">
                      <div className="text-[11px] text-[#DBEAFE]">
                        <strong>Custom swing override active</strong> — switch back to Aura Auto defaults anytime.
                      </div>
                      <button
                        type="button"
                        onClick={resetDefaults}
                        className="px-2.5 py-1 rounded-md bg-[#2962FF] hover:bg-[#1E53E5] text-white text-[11px] font-semibold transition-colors"
                      >
                        Apply Aura Default
                      </button>
                    </div>
                  )}

                  {/* PRIMARY: Selection Mode (Lecture 1 & 10) */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#9598A1]">
                        Key Level Selection (Lectures 1 &amp; 10)
                      </div>
                      <span className="text-[10.5px] text-[#34D399] font-medium inline-flex items-center gap-1">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Unused Only · 0.00¢ Parity
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {(
                        [
                          ['first_last', 'First & Last', 'Course Default', 'Marks First + Extreme/Apex beyond 50% (drops middle)'],
                          ['best_one', 'Best 1 Only', 'Lecture 10', 'Single strongest unused level per side (QML+OCL / FVG)'],
                          ['all', 'All Unused', 'Expanded', 'Up to 4 unused levels beyond 50% per side'],
                        ] as const
                      ).map(([selId, title, badge, desc]) => {
                        const active = activeSel === selId;
                        return (
                          <button
                            key={selId}
                            type="button"
                            onClick={() =>
                              updateIndicator(selectedInd.id, {
                                params: { ...selectedInd.params, selectionMode: selId },
                              })
                            }
                            className={`text-left p-3 rounded-xl border transition-all ${
                              active
                                ? 'bg-[#2962FF]/18 border-[#2962FF] text-[#F8FAFC]'
                                : 'bg-[#171A22] border-[#2A2E39] text-[#B2B7C2] hover:border-[#3E4558] hover:text-white'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="text-[12px] font-semibold">{title}</span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9.5px] font-semibold ${
                                  active ? 'bg-[#2962FF] text-white' : 'bg-white/[0.06] text-[#9598A1]'
                                }`}
                              >
                                {badge}
                              </span>
                            </div>
                            <div className="text-[10.5px] text-[#9598A1] mt-1 leading-snug">{desc}</div>
                          </button>
                        );
                      })}
                    </div>

                    {/* Color Coding Mode (Lecture 4) + Opacity */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div className="p-2 rounded-md bg-[#1A1D24] border border-[#2A2E39] space-y-1.5">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9598A1]">
                          Color Coding (Lecture 4)
                        </div>
                        <div className="grid grid-cols-2 gap-1">
                          {(
                            [
                              ['timeframe', 'Per Timeframe'],
                              ['type', 'By Level Type'],
                            ] as const
                          ).map(([cm, lbl]) => (
                            <button
                              key={cm}
                              type="button"
                              onClick={() =>
                                updateIndicator(selectedInd.id, {
                                  params: { ...selectedInd.params, colorMode: cm },
                                })
                              }
                              className={`py-1 rounded text-[11px] font-semibold border transition-colors ${
                                activeColorMode === cm
                                  ? 'bg-[#2962FF]/20 border-[#2962FF] text-white'
                                  : 'bg-[#14171F] border-[#2A2E39] text-[#9598A1] hover:text-white'
                              }`}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      </div>
                      <StepperNumber
                        label="Visual Opacity %"
                        value={Number(selectedInd.params.opacity ?? 80)}
                        min={20}
                        max={100}
                        step={5}
                        onChange={(v) =>
                          updateIndicator(selectedInd.id, {
                            params: { ...selectedInd.params, opacity: v },
                          })
                        }
                      />
                    </div>
                  </div>

                  {/* COLLAPSIBLE ADVANCED SETTINGS */}
                  <div className="rounded-xl border border-white/[0.08] bg-[#14161D] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setMsnrAdvancedOpen((v) => !v)}
                      className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-left hover:bg-white/[0.03] transition-colors"
                    >
                      <span className="inline-flex items-center gap-2 text-[11.5px] font-semibold text-[#CBD5E1]">
                        <SlidersHorizontal className="w-3.5 h-3.5 text-[#7CA8FF]" />
                        Advanced Aura Rules, Level Filters &amp; Timeframes
                      </span>
                      {msnrAdvancedOpen ? (
                        <ChevronDown className="w-4 h-4 text-[#8B909B]" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-[#8B909B]" />
                      )}
                    </button>

                    {msnrAdvancedOpen && (
                      <div className="p-3.5 pt-2 border-t border-white/[0.07] space-y-4">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {[
                            { key: 'enforce50Filter', label: '50% Premium / Discount Filter', hint: 'Buy <50% · Sell >50% (Lectures 6/10)' },
                            { key: 'enforceTurtleSoupAV', label: 'HTF A/V Turtle Soup', hint: 'HTF A/V needs wick sweep; LTF refines with any matching level' },
                            { key: 'enforceLiquidityInvalidation', label: 'Liquidity Invalidation', hint: 'Invalidate untouched level after nearby sweep reversal' },
                            { key: 'showPriceTag', label: 'Exact Price Tags', hint: 'Show e.g. 4H ★ QML+OCL · 3670.50' },
                          ].map((opt) => (
                            <div key={opt.key} className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#1A1D24] border border-[#2A2E39]">
                              <div className="min-w-0">
                                <div className="text-[11px] font-semibold text-[#F2F2F2] truncate">{opt.label}</div>
                                <div className="text-[10px] text-[#9598A1] truncate">{opt.hint}</div>
                              </div>
                              <SwitchToggle
                                size="sm"
                                checked={selectedInd.params[opt.key] !== false}
                                ariaLabel={opt.label}
                                onChange={(v) =>
                                  updateIndicator(selectedInd.id, {
                                    params: { ...selectedInd.params, [opt.key]: v },
                                  })
                                }
                              />
                            </div>
                          ))}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {[
                            { key: 'showAV', label: 'A & V Levels (TS)', hint: 'Body peak/valley with wick sweep' },
                            { key: 'showOcl', label: 'Same-Color OCL (+FVG)', hint: '2 same-color candles (OB+FVG boosted)' },
                            { key: 'showFlip', label: 'RBS / SBR Flips (+FVG)', hint: 'Body-close flips with FVG boost' },
                            { key: 'showQml', label: 'Alchemist QML (+OCL)', hint: 'Unmitigated body-MSS left shoulder' },
                            { key: 'showCe05', label: '0.5 CE Wick Midpoint', hint: 'Lecture 9 Hammer / Engulfing 50% wick' },
                            { key: 'showTimeframeTag', label: 'Timeframe Prefix', hint: 'Show 4H / 1H / 15m tag on right' },
                          ].map((item) => (
                            <div key={item.key} className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#1A1D24] border border-[#2A2E39]">
                              <div className="min-w-0">
                                <div className="text-[11px] font-semibold text-[#F2F2F2] truncate">{item.label}</div>
                                <div className="text-[10px] text-[#9598A1] truncate">{item.hint}</div>
                              </div>
                              <SwitchToggle
                                size="sm"
                                checked={selectedInd.params[item.key] !== false}
                                ariaLabel={item.label}
                                onChange={(v) =>
                                  updateIndicator(selectedInd.id, {
                                    params: { ...selectedInd.params, [item.key]: v },
                                  })
                                }
                              />
                            </div>
                          ))}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <div className="space-y-1">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9598A1]">MTF Sync</div>
                            <div className="grid grid-cols-3 gap-1">
                              {(['auto', 'custom', 'off'] as const).map((m) => (
                                <button
                                  key={m}
                                  type="button"
                                  onClick={() =>
                                    updateIndicator(selectedInd.id, {
                                      params: { ...selectedInd.params, mtfMode: m },
                                    })
                                  }
                                  className={`py-1.5 rounded text-[10.5px] font-semibold border ${
                                    String(selectedInd.params.mtfMode ?? 'auto') === m
                                      ? 'bg-[#2962FF]/20 border-[#2962FF] text-white'
                                      : 'bg-[#161920] border-[#2A2E39] text-[#9598A1]'
                                  }`}
                                >
                                  {m === 'off' ? 'Single' : m === 'custom' ? 'Custom' : 'Auto'}
                                </button>
                              ))}
                            </div>
                          </div>
                          <StepperNumber
                            label="Swing Override (0=Auto)"
                            value={Number(selectedInd.params.swingLength ?? 0)}
                            min={0}
                            max={12}
                            onChange={(v) =>
                              updateIndicator(selectedInd.id, {
                                params: { ...selectedInd.params, swingLength: v },
                              })
                            }
                          />
                          <div className="space-y-1">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9598A1]">Sensitivity</div>
                            <div className="grid grid-cols-3 gap-1">
                              {(['tight', 'auto', 'major'] as const).map((p) => (
                                <button
                                  key={p}
                                  type="button"
                                  onClick={() =>
                                    updateIndicator(selectedInd.id, {
                                      params: { ...selectedInd.params, sensitivityPreset: p, swingLength: 0 },
                                    })
                                  }
                                  className={`py-1.5 rounded text-[10.5px] font-semibold border capitalize ${
                                    String(selectedInd.params.sensitivityPreset ?? 'auto') === p
                                      ? 'bg-[#2962FF]/20 border-[#2962FF] text-white'
                                      : 'bg-[#161920] border-[#2A2E39] text-[#9598A1]'
                                  }`}
                                >
                                  {p}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>

                        {String(selectedInd.params.mtfMode ?? 'auto') === 'custom' && (
                          <div className="flex flex-wrap gap-1.5">
                            {(['15m', '30m', '1H', '4H', '1D', '1W', '1M'] as const).map((tf) => {
                              const k = `mtf${tf}`;
                              const on = Boolean(selectedInd.params[k]);
                              return (
                                <button
                                  key={tf}
                                  type="button"
                                  onClick={() =>
                                    updateIndicator(selectedInd.id, {
                                      params: { ...selectedInd.params, [k]: !on },
                                    })
                                  }
                                  className={`px-2.5 py-1 rounded text-[11px] font-semibold border ${
                                    on
                                      ? 'bg-[#0EA5E9]/20 border-[#0EA5E9]/60 text-[#38BDF8]'
                                      : 'bg-[#161920] border-[#2A2E39] text-[#787B86]'
                                  }`}
                                >
                                  {tf}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()
          ) : selectedInd.type === 'fvg_mtf' ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9598A1]">
                    Auto-Delete Fill Mode
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        ['close', 'Body Close'],
                        ['wick', 'Wick Fill'],
                        ['ce', '50% CE'],
                      ] as const
                    ).map(([id, lbl]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() =>
                          updateIndicator(selectedInd.id, {
                            params: { ...selectedInd.params, fillMode: id },
                          })
                        }
                        className={`py-1.5 rounded text-[11px] font-semibold border ${
                          String(selectedInd.params.fillMode ?? 'close') === id
                            ? 'bg-[#2962FF]/20 border-[#2962FF] text-white'
                            : 'bg-[#161920] border-[#2A2E39] text-[#9598A1]'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-1.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9598A1]">
                    Multi-Timeframe Projection
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {(['auto', 'custom', 'off'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() =>
                          updateIndicator(selectedInd.id, {
                            params: { ...selectedInd.params, mtfMode: m },
                          })
                        }
                        className={`py-1.5 rounded text-[11px] font-semibold border ${
                          String(selectedInd.params.mtfMode ?? 'auto') === m
                            ? 'bg-[#2962FF]/20 border-[#2962FF] text-white'
                            : 'bg-[#161920] border-[#2A2E39] text-[#9598A1]'
                        }`}
                      >
                        {m === 'off' ? 'Single' : m === 'custom' ? 'Custom' : 'Auto'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              {String(selectedInd.params.mtfMode ?? 'auto') === 'custom' && (
                <div className="flex flex-wrap gap-1.5">
                  {(['15m', '30m', '1H', '4H', '1D'] as const).map((tf) => {
                    const k = `mtf${tf}`;
                    const on = Boolean(selectedInd.params[k]);
                    return (
                      <button
                        key={tf}
                        type="button"
                        onClick={() =>
                          updateIndicator(selectedInd.id, {
                            params: { ...selectedInd.params, [k]: !on },
                          })
                        }
                        className={`px-2.5 py-1 rounded text-[11px] font-semibold border ${
                          on
                            ? 'bg-[#0EA5E9]/20 border-[#0EA5E9]/60 text-[#38BDF8]'
                            : 'bg-[#161920] border-[#2A2E39] text-[#787B86]'
                        }`}
                      >
                        {tf}
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {[
                  { key: 'showIfvg', label: 'Inversion FVG (iFVG)', hint: 'Flip broken FVG into opposing zone' },
                  { key: 'showCeMidline', label: '50% CE Midline', hint: 'Dashed midpoint inside each FVG' },
                ].map((opt) => (
                  <div key={opt.key} className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-[#1A1D24] border border-[#2A2E39]">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-[#F2F2F2]">{opt.label}</div>
                      <div className="text-[10px] text-[#9598A1]">{opt.hint}</div>
                    </div>
                    <SwitchToggle
                      size="sm"
                      checked={selectedInd.params[opt.key] !== false}
                      ariaLabel={opt.label}
                      onChange={(v) =>
                        updateIndicator(selectedInd.id, {
                          params: { ...selectedInd.params, [opt.key]: v },
                        })
                      }
                    />
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-2">
                <StepperNumber
                  label="Max / TF"
                  value={Number(selectedInd.params.maxZonesPerTf ?? 5)}
                  min={1}
                  max={15}
                  onChange={(v) =>
                    updateIndicator(selectedInd.id, {
                      params: { ...selectedInd.params, maxZonesPerTf: v },
                    })
                  }
                />
                <StepperNumber
                  label="Min ATR"
                  value={Number(selectedInd.params.minGapAtr ?? 0.15)}
                  min={0}
                  max={1.5}
                  step={0.05}
                  onChange={(v) =>
                    updateIndicator(selectedInd.id, {
                      params: { ...selectedInd.params, minGapAtr: v },
                    })
                  }
                />
                <StepperNumber
                  label="Opacity %"
                  value={Number(selectedInd.params.opacity ?? 65)}
                  min={20}
                  max={100}
                  step={5}
                  onChange={(v) =>
                    updateIndicator(selectedInd.id, {
                      params: { ...selectedInd.params, opacity: v },
                    })
                  }
                />
              </div>
            </div>
          ) : selectedInd.type === 'ict_killzones_pivots' ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {[
                  { key: 'showAsia', label: 'Asia Killzone', hint: '20:00–00:00 NY', defaultOn: true },
                  { key: 'showLondon', label: 'London Killzone', hint: '02:00–05:00 NY', defaultOn: true },
                  { key: 'showNyAm', label: 'NY AM Killzone', hint: '08:30–11:00 NY', defaultOn: true },
                  { key: 'showNyLunch', label: 'NY Lunch', hint: '12:00–13:00 NY', defaultOn: false },
                  { key: 'showNyPm', label: 'NY PM Killzone', hint: '13:30–16:00 NY', defaultOn: true },
                  { key: 'showSessionHl', label: 'Session High / Low Lines', hint: 'Extend until swept', defaultOn: true },
                  { key: 'showDailyPivots', label: 'Daily Pivots (PDH / PDL / DO)', hint: 'Previous Day H/L & Daily Open', defaultOn: true },
                  { key: 'showWeeklyPivots', label: 'Weekly Pivots (PWH / PWL / WO)', hint: 'Previous Week H/L & Weekly Open', defaultOn: true },
                  { key: 'showIdr2575', label: 'Aura IDR 25% / 75% Bias', hint: 'Lecture 6 Prev Day 25% Buy / 75% Sell', defaultOn: true },
                ].map((opt) => {
                  const checked =
                    selectedInd.params[opt.key] === undefined
                      ? opt.defaultOn
                      : Boolean(selectedInd.params[opt.key]);
                  return (
                    <div key={opt.key} className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#1A1D24] border border-[#2A2E39]">
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold text-[#F2F2F2] truncate">{opt.label}</div>
                        <div className="text-[10px] text-[#9598A1] truncate">{opt.hint}</div>
                      </div>
                      <SwitchToggle
                        size="sm"
                        checked={checked}
                        ariaLabel={opt.label}
                        onChange={(v) =>
                          updateIndicator(selectedInd.id, {
                            params: { ...selectedInd.params, [opt.key]: v },
                          })
                        }
                      />
                    </div>
                  );
                })}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <StepperNumber
                  label="Days Shown"
                  value={Number(selectedInd.params.maxDays ?? 2)}
                  min={1}
                  max={7}
                  onChange={(v) =>
                    updateIndicator(selectedInd.id, {
                      params: { ...selectedInd.params, maxDays: v },
                    })
                  }
                />
                <StepperNumber
                  label="Opacity %"
                  value={Number(selectedInd.params.opacity ?? 65)}
                  min={20}
                  max={100}
                  step={5}
                  onChange={(v) =>
                    updateIndicator(selectedInd.id, {
                      params: { ...selectedInd.params, opacity: v },
                    })
                  }
                />
              </div>
            </div>
          ) : selectedInd.type === 'aura_liquidity_crt' ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {[
                  { key: 'showEqhEql', label: 'EQH / EQL Pools', hint: 'Same-structure equal H/L (★ same color)' },
                  { key: 'showStopHunt', label: 'Stop Hunt Liquidity (SH X)', hint: 'Sweep + body MSS (≥15m only)' },
                  { key: 'showIdmVoid', label: 'IDM Liquidity Voids', hint: 'Clean displacement origin with no IDM' },
                  { key: 'showHtfCrt', label: 'HTF CRT (4H / 1D / 1W)', hint: 'CRT targets + Lecture 12 FVG confirmation' },
                ].map((opt) => (
                  <div key={opt.key} className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-[#1A1D24] border border-[#2A2E39]">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-[#F2F2F2]">{opt.label}</div>
                      <div className="text-[10px] text-[#9598A1]">{opt.hint}</div>
                    </div>
                    <SwitchToggle
                      size="sm"
                      checked={selectedInd.params[opt.key] !== false}
                      ariaLabel={opt.label}
                      onChange={(v) =>
                        updateIndicator(selectedInd.id, {
                          params: { ...selectedInd.params, [opt.key]: v },
                        })
                      }
                    />
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <StepperNumber
                  label="Swing Length"
                  value={Number(selectedInd.params.swingLength ?? 3)}
                  min={2}
                  max={6}
                  onChange={(v) =>
                    updateIndicator(selectedInd.id, {
                      params: { ...selectedInd.params, swingLength: v },
                    })
                  }
                />
                <StepperNumber
                  label="Opacity %"
                  value={Number(selectedInd.params.opacity ?? 75)}
                  min={20}
                  max={100}
                  step={5}
                  onChange={(v) =>
                    updateIndicator(selectedInd.id, {
                      params: { ...selectedInd.params, opacity: v },
                    })
                  }
                />
              </div>
            </div>
          ) : selectedInd.type === 'smt_divergence' ? (
            <div className="space-y-4">
              <div className="rounded-lg bg-[#14171F] border border-white/[0.07] p-3 text-[11px] text-[#CBD5E1]">
                Automatically compares the active chart against its correlated twin (e.g. <strong>XAUUSD ↔ XAGUSD</strong>, <strong>EURUSD ↔ GBPUSD</strong>, <strong>NAS100 ↔ SPX500</strong>) and plots Bearish/Bullish SMT divergence whenever one pair sweeps a swing while the twin keeps it protected.
              </div>
              <div className="grid grid-cols-3 gap-2">
                <StepperNumber
                  label="Swing Length"
                  value={Number(selectedInd.params.swingLength ?? 3)}
                  min={2}
                  max={6}
                  onChange={(v) =>
                    updateIndicator(selectedInd.id, {
                      params: { ...selectedInd.params, swingLength: v },
                    })
                  }
                />
                <StepperNumber
                  label="Max Signals"
                  value={Number(selectedInd.params.maxSignals ?? 4)}
                  min={1}
                  max={10}
                  onChange={(v) =>
                    updateIndicator(selectedInd.id, {
                      params: { ...selectedInd.params, maxSignals: v },
                    })
                  }
                />
                <StepperNumber
                  label="Opacity %"
                  value={Number(selectedInd.params.opacity ?? 85)}
                  min={20}
                  max={100}
                  step={5}
                  onChange={(v) =>
                    updateIndicator(selectedInd.id, {
                      params: { ...selectedInd.params, opacity: v },
                    })
                  }
                />
              </div>
            </div>
          ) : selectedInd.type === 'aura_entry_confirm' ? (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9598A1]">
                  Aura Entry Model (Lectures 1–12)
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'hybrid', label: 'Hybrid (Best)', hint: 'Limit on Refined/QML · 3-Step on HTF' },
                    { id: 'limit_refined', label: 'Limit Touch', hint: 'Pin-point entry on refined level' },
                    { id: 'confirm_3step', label: '3-Step MSS', hint: 'Tap → Rej/Eng → Body MSS' },
                  ].map((m) => {
                    const active = String(selectedInd.params.entryMode ?? 'hybrid') === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() =>
                          updateIndicator(selectedInd.id, {
                            params: { ...selectedInd.params, entryMode: m.id },
                          })
                        }
                        className={`text-left p-2 rounded-lg border transition-colors ${
                          active
                            ? 'bg-[#2962FF]/20 border-[#2962FF] text-[#F2F2F2]'
                            : 'bg-[#1A1D24] border-[#2A2E39] text-[#9598A1] hover:text-[#F2F2F2]'
                        }`}
                      >
                        <div className="text-[11px] font-semibold">{m.label}</div>
                        <div className="text-[9.5px] opacity-80 leading-tight mt-0.5">{m.hint}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <StepperNumber
                  label="Std SL (Pips)"
                  value={Number(selectedInd.params.slPips ?? 30)}
                  min={5}
                  max={100}
                  step={5}
                  onChange={(v) =>
                    updateIndicator(selectedInd.id, {
                      params: { ...selectedInd.params, slPips: v },
                    })
                  }
                />
                <StepperNumber
                  label="Refined SL (Pips)"
                  value={Number(selectedInd.params.refinedSlPips ?? 15)}
                  min={0}
                  max={80}
                  step={5}
                  onChange={(v) =>
                    updateIndicator(selectedInd.id, {
                      params: { ...selectedInd.params, refinedSlPips: v },
                    })
                  }
                />
                <StepperNumber
                  label="Target R:R (0=Liq)"
                  value={Number(selectedInd.params.targetRR ?? 0)}
                  min={0}
                  max={15}
                  step={0.5}
                  onChange={(v) =>
                    updateIndicator(selectedInd.id, {
                      params: { ...selectedInd.params, targetRR: v },
                    })
                  }
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {[
                  { key: 'show50Fib', label: 'Auto External 50% Fib', hint: '0 / 0.50 / 1.0 Premium & Discount divider' },
                  { key: 'require50Filter', label: 'Strict 50% P/D Filter', hint: 'Buy <50% · Sell >50% only' },
                  { key: 'enforceTurtleSoupAV', label: 'HTF A/V Turtle Soup', hint: 'HTF needs TS; LTF refines with any level' },
                  { key: 'showSlTp', label: 'SL Pips & TP R:R Ticks', hint: 'Draw pip SL & structural liquidity TP' },
                ].map((opt) => (
                  <div key={opt.key} className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-[#1A1D24] border border-[#2A2E39]">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-[#F2F2F2]">{opt.label}</div>
                      <div className="text-[10px] text-[#9598A1]">{opt.hint}</div>
                    </div>
                    <SwitchToggle
                      size="sm"
                      checked={selectedInd.params[opt.key] !== false}
                      ariaLabel={opt.label}
                      onChange={(v) =>
                        updateIndicator(selectedInd.id, {
                          params: { ...selectedInd.params, [opt.key]: v },
                        })
                      }
                    />
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-3 gap-2">
                <StepperNumber
                  label="Swing Length"
                  value={Number(selectedInd.params.swingLength ?? 3)}
                  min={2}
                  max={6}
                  onChange={(v) =>
                    updateIndicator(selectedInd.id, {
                      params: { ...selectedInd.params, swingLength: v },
                    })
                  }
                />
                <StepperNumber
                  label="Max Signals"
                  value={Number(selectedInd.params.maxSignals ?? 6)}
                  min={1}
                  max={16}
                  onChange={(v) =>
                    updateIndicator(selectedInd.id, {
                      params: { ...selectedInd.params, maxSignals: v },
                    })
                  }
                />
                <StepperNumber
                  label="Opacity %"
                  value={Number(selectedInd.params.opacity ?? 80)}
                  min={20}
                  max={100}
                  step={5}
                  onChange={(v) =>
                    updateIndicator(selectedInd.id, {
                      params: { ...selectedInd.params, opacity: v },
                    })
                  }
                />
              </div>
            </div>
          ) : selectedInd.type === 'volume_profile_nodes' ? (
            <div className="space-y-4">
              {/* Profile Scope Mode */}
              <div className="space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9598A1]">
                  Profile Scope (Zero Lookahead)
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'rolling', label: 'Rolling Bars', hint: 'Last N completed bars' },
                    { id: 'session', label: 'Daily Session', hint: 'Active / prior UTC day' },
                    { id: 'composite', label: 'Composite', hint: 'Multi-day balance profile' },
                  ].map((m) => {
                    const active = String(selectedInd.params.mode ?? 'rolling') === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() =>
                          updateIndicator(selectedInd.id, {
                            params: { ...selectedInd.params, mode: m.id },
                          })
                        }
                        className={`text-left p-2.5 rounded-lg border transition-all ${
                          active
                            ? 'bg-[#2962FF]/15 border-[#2962FF] text-[#F2F2F2]'
                            : 'bg-[#1A1D24] border-[#2A2E39] hover:border-[#3D4354] text-[#DBDBDB]'
                        }`}
                      >
                        <div className="text-[11px] font-semibold">{m.label}</div>
                        <div className="text-[10px] text-[#9598A1] mt-0.5 leading-snug">{m.hint}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Layer Visibility & Colors */}
              <div className="space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9598A1]">
                  Layers &amp; Node Markings
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[
                    {
                      key: 'showHvnZones',
                      label: 'HVN Zones',
                      hint: 'High Volume Nodes (magnets & chop)',
                      colorKey: 'hvn',
                      defaultCol: '#F59E0B',
                    },
                    {
                      key: 'showLvnZones',
                      label: 'LVN Pockets',
                      hint: 'Low Volume valleys between HVNs',
                      colorKey: 'lvn',
                      defaultCol: '#38BDF8',
                    },
                    {
                      key: 'showPoc',
                      label: 'Point of Control (POC)',
                      hint: 'Highest-volume fair value line',
                      colorKey: 'poc',
                      defaultCol: '#FBBF24',
                    },
                    {
                      key: 'showValueArea',
                      label: 'Value Area (VAH / VAL)',
                      hint: 'Middle 70% accepted volume band',
                      colorKey: 'va',
                      defaultCol: '#94A3B8',
                    },
                    {
                      key: 'showHistogram',
                      label: 'Right Histogram',
                      hint: 'Subtle horizontal volume profile',
                      colorKey: 'histogram',
                      defaultCol: '#64748B',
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
                        KDE Curve &amp; Labels
                      </div>
                      <div className="text-[10px] text-[#9598A1]">Smooth contour + right-edge tags</div>
                    </div>
                    <SwitchToggle
                      size="sm"
                      checked={selectedInd.params.showLabels !== false}
                      ariaLabel="Show Profile Labels"
                      onChange={(v) =>
                        updateIndicator(selectedInd.id, {
                          params: { ...selectedInd.params, showLabels: v, showKdeCurve: v },
                        })
                      }
                    />
                  </div>
                </div>
              </div>

              {/* KDE & Visual Weight Parameters */}
              <div className="space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9598A1]">
                  KDE Precision &amp; Visual Weight
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {String(selectedInd.params.mode ?? 'rolling') === 'composite' ? (
                    <StepperNumber
                      label="Sessions (Days)"
                      value={Number(selectedInd.params.compositeSessions ?? 3)}
                      min={1}
                      max={15}
                      onChange={(v) =>
                        updateIndicator(selectedInd.id, {
                          params: { ...selectedInd.params, compositeSessions: v },
                        })
                      }
                    />
                  ) : (
                    <StepperNumber
                      label="Lookback Bars"
                      value={Number(selectedInd.params.lookbackBars ?? 120)}
                      min={20}
                      max={800}
                      step={20}
                      onChange={(v) =>
                        updateIndicator(selectedInd.id, {
                          params: { ...selectedInd.params, lookbackBars: v },
                        })
                      }
                    />
                  )}
                  <StepperNumber
                    label="Max HVN / LVN"
                    value={Number(selectedInd.params.maxNodes ?? 3)}
                    min={1}
                    max={6}
                    onChange={(v) =>
                      updateIndicator(selectedInd.id, {
                        params: { ...selectedInd.params, maxNodes: v },
                      })
                    }
                  />
                  <StepperNumber
                    label="Opacity %"
                    value={Number(selectedInd.params.opacity ?? 65)}
                    min={20}
                    max={100}
                    step={5}
                    onChange={(v) =>
                      updateIndicator(selectedInd.id, {
                        params: { ...selectedInd.params, opacity: v },
                      })
                    }
                  />
                  <StepperNumber
                    label="Profile Width %"
                    value={Number(selectedInd.params.histogramWidthPct ?? 18)}
                    min={8}
                    max={35}
                    step={2}
                    onChange={(v) =>
                      updateIndicator(selectedInd.id, {
                        params: { ...selectedInd.params, histogramWidthPct: v },
                      })
                    }
                  />
                  <StepperNumber
                    label="Value Area %"
                    value={Number(selectedInd.params.valueAreaPct ?? 70)}
                    min={50}
                    max={90}
                    step={5}
                    onChange={(v) =>
                      updateIndicator(selectedInd.id, {
                        params: { ...selectedInd.params, valueAreaPct: v },
                      })
                    }
                  />
                  <StepperNumber
                    label="KDE Smooth (ATR)"
                    value={Number(selectedInd.params.kdeBandwidthAtr ?? 0.25)}
                    min={0.1}
                    max={0.8}
                    step={0.05}
                    onChange={(v) =>
                      updateIndicator(selectedInd.id, {
                        params: { ...selectedInd.params, kdeBandwidthAtr: v },
                      })
                    }
                  />
                </div>
              </div>
            </div>
          ) : selectedInd.type === 'smc_inducement' ? (
            <div className="space-y-4">
              {/* Detection Mode & Structure Break Rule */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9598A1]">
                    Inducement Detection Mode
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { id: 'mechanical', label: 'Mechanical', hint: 'Valid candle pullback' },
                      { id: 'swing', label: 'Swing Pivot', hint: 'Multi-bar internal pivot' },
                    ].map((m) => {
                      const active = String(selectedInd.params.mode ?? 'mechanical') === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() =>
                            updateIndicator(selectedInd.id, {
                              params: { ...selectedInd.params, mode: m.id },
                            })
                          }
                          className={`text-left p-2.5 rounded-lg border transition-all ${
                            active
                              ? 'bg-[#2962FF]/15 border-[#2962FF] text-[#F2F2F2]'
                              : 'bg-[#1A1D24] border-[#2A2E39] hover:border-[#3D4354] text-[#DBDBDB]'
                          }`}
                        >
                          <div className="text-[11px] font-semibold">{m.label}</div>
                          <div className="text-[10px] text-[#9598A1] mt-0.5 leading-snug">{m.hint}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9598A1]">
                    BOS / CHoCH Confirmation
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { id: 'close', label: 'Candle Close', hint: 'Wick-only = × Sweep' },
                      { id: 'wick', label: 'Wick Break', hint: 'Any wick breaks level' },
                    ].map((b) => {
                      const active = String(selectedInd.params.bosBreakMode ?? 'close') === b.id;
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() =>
                            updateIndicator(selectedInd.id, {
                              params: { ...selectedInd.params, bosBreakMode: b.id },
                            })
                          }
                          className={`text-left p-2.5 rounded-lg border transition-all ${
                            active
                              ? 'bg-[#2962FF]/15 border-[#2962FF] text-[#F2F2F2]'
                              : 'bg-[#1A1D24] border-[#2A2E39] hover:border-[#3D4354] text-[#DBDBDB]'
                          }`}
                        >
                          <div className="text-[11px] font-semibold">{b.label}</div>
                          <div className="text-[10px] text-[#9598A1] mt-0.5 leading-snug">{b.hint}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Layer Visibility */}
              <div className="space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9598A1]">
                  Markings &amp; Layers
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[
                    {
                      key: 'showActiveIdm',
                      label: 'Active IDM (Live Trap)',
                      hint: 'Unswept inducement waiting to be taken',
                      colorKey: 'idm',
                      defaultCol: '#F59E0B',
                    },
                    {
                      key: 'showSweptIdm',
                      label: 'Swept IDM History',
                      hint: 'Recent taken inducements (terminated at ×)',
                    },
                    {
                      key: 'showStructure',
                      label: 'BOS & CHoCH Structure',
                      hint: 'IDM-confirmed BOS & protected CHoCH',
                    },
                    {
                      key: 'showSweeps',
                      label: 'Liquidity Sweeps (×)',
                      hint: 'Wick-only grabs beyond structure',
                      colorKey: 'sweep',
                      defaultCol: '#94A3B8',
                    },
                    {
                      key: 'showProtectedLevel',
                      label: 'Strong / Weak Levels',
                      hint: 'Live protected low/high & confirmed target',
                    },
                    {
                      key: 'showObFvg',
                      label: 'Lecture 7 OB + FVG Zones',
                      hint: 'Unmitigated OB adjacent to FVG + OCL line',
                    },
                    {
                      key: 'showEquilibrium50',
                      label: '50% Premium / Discount EQ',
                      hint: 'Active SMC dealing-range equilibrium line',
                    },
                    {
                      key: 'enforce50Ob',
                      label: 'Strict 50% OB Filter',
                      hint: 'Demand OB <50% · Supply OB >50% only',
                    },
                    {
                      key: 'showLabels',
                      label: 'Chart Labels',
                      hint: 'Compact IDM, BOS, CHoCH & right tags',
                    },
                  ].map((item) => {
                    const checked = selectedInd.params[item.key] !== false;
                    const colorVal = item.colorKey ? selectedInd.colors[item.colorKey] || item.defaultCol! : '';
                    const safeHex =
                      item.colorKey && /^#[0-9a-fA-F]{6}$/.test(colorVal) ? colorVal : item.defaultCol ?? '';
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
                          {item.colorKey && (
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
                                    colors: { ...selectedInd.colors, [item.colorKey!]: e.target.value },
                                  })
                                }
                                className="sr-only"
                              />
                            </label>
                          )}
                          <div className="min-w-0">
                            <div className="text-[11px] font-semibold text-[#F2F2F2] truncate">{item.label}</div>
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
                </div>
              </div>

              {/* Parameters & Visual Weight */}
              <div className="space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9598A1]">
                  Precision, Colors &amp; Visual Weight
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <StepperNumber
                    label="Swing Length"
                    value={Number(selectedInd.params.swingLength ?? 4)}
                    min={2}
                    max={12}
                    onChange={(v) =>
                      updateIndicator(selectedInd.id, {
                        params: { ...selectedInd.params, swingLength: v },
                      })
                    }
                  />
                  <StepperNumber
                    label="Min Pullback (ATR)"
                    value={Number(selectedInd.params.minPullbackAtr ?? 0.15)}
                    min={0}
                    max={1.5}
                    step={0.05}
                    onChange={(v) =>
                      updateIndicator(selectedInd.id, {
                        params: { ...selectedInd.params, minPullbackAtr: v },
                      })
                    }
                  />
                  <StepperNumber
                    label="History Depth"
                    value={Number(selectedInd.params.maxHistory ?? 4)}
                    min={1}
                    max={12}
                    onChange={(v) =>
                      updateIndicator(selectedInd.id, {
                        params: { ...selectedInd.params, maxHistory: v },
                      })
                    }
                  />
                  <StepperNumber
                    label="Opacity %"
                    value={Number(selectedInd.params.opacity ?? 75)}
                    min={20}
                    max={100}
                    step={5}
                    onChange={(v) =>
                      updateIndicator(selectedInd.id, {
                        params: { ...selectedInd.params, opacity: v },
                      })
                    }
                  />
                </div>
                <div className="flex items-center gap-3 pt-1">
                  {[
                    { key: 'bullish', label: 'Bullish Structure', fallback: '#089981' },
                    { key: 'bearish', label: 'Bearish Structure', fallback: '#F23645' },
                  ].map((c) => {
                    const col = selectedInd.colors[c.key] || c.fallback;
                    const safeHex = /^#[0-9a-fA-F]{6}$/.test(col) ? col : c.fallback;
                    return (
                      <div
                        key={c.key}
                        className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#1A1D24] border border-[#2A2E39]"
                      >
                        <label
                          title={`Pick ${c.label} color`}
                          className="w-4 h-4 rounded-full border border-white/25 cursor-pointer shrink-0"
                          style={{ backgroundColor: safeHex }}
                        >
                          <input
                            type="color"
                            value={safeHex}
                            onChange={(e) =>
                              updateIndicator(selectedInd.id, {
                                colors: { ...selectedInd.colors, [c.key]: e.target.value },
                              })
                            }
                            className="sr-only"
                          />
                        </label>
                        <span className="text-[11px] text-[#B2B5BE]">{c.label}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Preset Cards */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#9598A1]">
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
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9598A1]">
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
                            : 'bg-[#161920] border-[#2A2E39] text-[#9598A1] hover:text-[#DBDBDB]'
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
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9598A1]">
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
                    {
                      key: 'avoidHvnChop',
                      label: 'Avoid HVN Chop (Volume Profile)',
                      hint: 'Skip entries inside rolling HVN/POC balance zones (OOS tested on 15m Gold / 5m Tech100)',
                      checked: Boolean(selectedInd.params.avoidHvnChop),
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
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9598A1]">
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
                  <StepperNumber
                    label="Opacity %"
                    value={Number(selectedInd.params.opacity ?? 80)}
                    min={25}
                    max={100}
                    step={5}
                    onChange={(v) =>
                      updateIndicator(selectedInd.id, {
                        params: { ...selectedInd.params, opacity: v },
                      })
                    }
                  />
                </div>
              </div>

              {/* Display & Colors */}
              <div className="space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9598A1]">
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
    </StudioModal>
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
    <StudioModal size="xl" ariaLabel="Historical Data Importer and Connectors">
      <StudioModalHeader
        icon={<Upload className="w-4 h-4" strokeWidth={1.85} />}
        accent="emerald"
        title="Data Importer & Feed Connectors"
        badge={`${syncedRealCount}/${INSTRUMENT_LIST.length} synced`}
        onClose={onClose}
        closeAriaLabel="Close Data Importer"
      />

      <div className="p-4 space-y-4 max-h-[78dvh] overflow-y-auto pb-[max(16px,env(safe-area-inset-bottom))]">
        {/* Link to Real SQLite Market Data Manager */}
        <div className="bg-[#0E1015] border border-white/[0.07] rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#F4F5F7]">
              <Database className="w-3.5 h-3.5 text-[#34D399]" />
              <span>Real Market Database ({syncedRealCount}/{INSTRUMENT_LIST.length} synced)</span>
            </div>
            <div className="text-[11.5px] text-[#8E93A2] mt-0.5 tabular-nums">
              Client IndexedDB cache: {idbStats.count} day chunks ({(idbStats.totalBytes / (1024 * 1024)).toFixed(2)} MB)
            </div>
          </div>
          <StudioButton size="sm" variant="primary" onClick={() => setActiveModal('data_manager')}>
            <Database className="w-3.5 h-3.5" />
            <span>Open Data Manager</span>
          </StudioButton>
        </div>

        {/* CSV / JSON Uploader */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[12px] text-[#8E93A2]">Target Symbol</span>
              <select
                value={targetSymbol}
                onChange={(e) => setTargetSymbol(e.target.value as SymbolId)}
                className="studio-input !h-8 px-2.5 text-[12.5px]"
              >
                {INSTRUMENT_LIST.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.ticker} ({i.id})
                  </option>
                ))}
              </select>
              {customDatasets[targetSymbol] && (
                <StudioButton size="sm" variant="danger" onClick={() => clearCustomDataset(targetSymbol)}>
                  Clear CSV
                </StudioButton>
              )}
            </div>
            <StudioButton size="sm" variant="secondary" onClick={handleExportCurrentCsv}>
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </StudioButton>
          </div>

          <label
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f) void handleFile(f);
            }}
            className="flex flex-col items-center justify-center border border-dashed border-white/[0.14] hover:border-[#2962FF]/70 rounded-xl p-6 bg-[#0E1015]/80 cursor-pointer transition-colors"
          >
            <Upload className="w-6 h-6 text-[#6EA0FF] mb-2" />
            <span className="text-[13px] font-medium text-[#F4F5F7]">
              Drop CSV or JSON file here, or click to browse
            </span>
            <span className="text-[11.5px] text-[#8E93A2] mt-1">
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
            <div className="flex items-center gap-1.5 text-[12px] text-[#34D399] bg-[#089981]/12 border border-[#089981]/30 rounded-lg px-3 py-2">
              <Check className="w-4 h-4 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}
          {errorMsg && (
            <div className="text-[12px] text-[#F87171] bg-[#F23645]/12 border border-[#F23645]/30 rounded-lg px-3 py-2">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Pluggable DataFeedAdapter Connectors */}
        <div className="border-t border-white/[0.07] pt-3.5 space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8E93A2]">
            Pluggable DataFeedAdapter Connectors
          </div>
          <div className="space-y-2">
            {PLUGGABLE_CONNECTORS.map((conn) => (
              <div
                key={conn.provider}
                className="flex items-center justify-between gap-3 bg-[#0E1015] border border-white/[0.07] rounded-lg p-3"
              >
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-[#F4F5F7]">{conn.name}</div>
                  <div className="text-[11.5px] text-[#8E93A2] mt-0.5">{conn.description}</div>
                  <div className="text-[10.5px] text-[#787E8F] mt-0.5 truncate">
                    {conn.supportedSymbols.join(' · ')}
                  </div>
                </div>
                {conn.provider === 'binance' ? (
                  <StudioButton size="sm" variant="primary" disabled={fetchingBinance} onClick={handlePullBinanceLive}>
                    <RefreshCw className={`w-3 h-3 ${fetchingBinance ? 'animate-spin' : ''}`} />
                    <span>Fetch Latest</span>
                  </StudioButton>
                ) : conn.provider === 'builtin' ? (
                  <span className="px-2 py-0.5 rounded-md bg-[#089981]/15 border border-[#089981]/35 text-[11px] font-medium text-[#34D399] shrink-0">
                    Active
                  </span>
                ) : (
                  <StudioButton
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      showToast(
                        `${conn.name} live feed connector requires server-side API credentials to activate.`
                      )
                    }
                  >
                    Adapter Ready
                  </StudioButton>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </StudioModal>
  );
};
