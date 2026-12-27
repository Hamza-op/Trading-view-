import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  ChevronDown,
  ChevronRight,
  Database,
  Eye,
  EyeOff,
  Folder,
  Info,
  Layers,
  List,
  Lock,
  Pause,
  Pencil,
  Play,
  Plus,
  Settings,
  SlidersHorizontal,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { AlertCondition, IndicatorInstance, SymbolId, Timeframe, TimezoneId } from '../data/types';
import {
  INSTRUMENT_LIST,
  INSTRUMENTS,
  formatPrice,
  getDisplayTicker,
  getQuoteCurrency,
  isUsdJpySymbol,
  pipsToPrice,
} from '../data/instruments';
import { getImportedChartCandles } from '../data/realDatasetHelpers';
import { prefetchChartWindow } from '../data/marketClient';
import { formatTimestampInTz } from '../chart/transforms';
import { useTradingStore } from '../store/useTradingStore';
import { SymbolBadge } from './SymbolBadge';
import { ProvenanceBadge } from './ProvenanceBadge';

/** Isolated subcomponent so mousemove crosshair updates never re-render Watchlist/Alerts/Object Tree */
const DataWindowTab: React.FC<{
  activeSymbol: SymbolId;
  activeTicker: string;
  timeframe: Timeframe;
  invertJpyUsd?: boolean;
  isBlindHidden: boolean;
  timezone: TimezoneId;
  indicators: IndicatorInstance[];
}> = ({ activeSymbol, activeTicker, timeframe, invertJpyUsd, isBlindHidden, timezone, indicators }) => {
  const crosshair = useTradingStore((s) => s.crosshair);
  const visibleIndicators = useMemo(() => indicators.filter((i) => i.visible), [indicators]);

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="h-9 px-3 flex items-center justify-between border-b border-[#2E2E2E]/70 shrink-0">
        <span className="text-[13px] font-semibold text-[#F2F2F2]">Data Window</span>
        <span className="text-[11px] font-mono text-[#9598A1]">
          {isBlindHidden ? 'HIDDEN' : activeTicker} · {timeframe}
        </span>
      </div>
      <div className="flex-1 overflow-y-auto p-3 text-xs space-y-3">
        <div>
          <div className="text-[11px] font-semibold text-[#9598A1] mb-1.5">
            Crosshair OHLCV Readout
          </div>
          {crosshair.candle ? (
            <div className="space-y-1.5 font-mono text-[11px] tabular-nums">
              {!isBlindHidden && (
                <div className="flex justify-between">
                  <span className="text-[#9598A1]">Time</span>
                  <span className="text-[#DBDBDB]">
                    {formatTimestampInTz(crosshair.candle.time, timezone)}
                  </span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-[#9598A1]">Open</span>
                <span className="text-[#DBDBDB]">
                  {formatPrice(crosshair.candle.open, activeSymbol, invertJpyUsd)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#9598A1]">High</span>
                <span className="text-[#089981]">
                  {formatPrice(crosshair.candle.high, activeSymbol, invertJpyUsd)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#9598A1]">Low</span>
                <span className="text-[#F23645]">
                  {formatPrice(crosshair.candle.low, activeSymbol, invertJpyUsd)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#9598A1]">Close</span>
                <span className="text-[#DBDBDB]">
                  {formatPrice(crosshair.candle.close, activeSymbol, invertJpyUsd)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#9598A1]">Volume</span>
                <span className="text-[#DBDBDB]">
                  {(Number.isFinite(crosshair.candle.volume) ? crosshair.candle.volume : 0).toLocaleString()}
                </span>
              </div>
            </div>
          ) : (
            <div className="text-[11px] text-[#9598A1]">
              Hover over any candle on the chart to inspect exact OHLCV values.
            </div>
          )}
        </div>

        <div className="border-t border-[#2E2E2E] pt-2">
          <div className="text-[11px] font-semibold text-[#9598A1] mb-1.5">Active Indicators</div>
          {visibleIndicators.length === 0 ? (
            <div className="text-[11px] text-[#9598A1]">No visible indicators on this chart.</div>
          ) : (
            <div className="space-y-1 text-[11px]">
              {visibleIndicators.map((i) => (
                <div key={i.id} className="flex justify-between">
                  <span className="text-[#9598A1]">{i.name}</span>
                  <span className="font-mono text-[#DBDBDB]">
                    {Object.values(i.params).join(', ')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const RightSidebar: React.FC = () => {
  const open = useTradingStore((s) => s.rightSidebarOpen);
  const tab = useTradingStore((s) => s.rightSidebarTab);
  const panes = useTradingStore((s) => s.panes);
  const activePaneId = useTradingStore((s) => s.activePaneId);
  const replayActive = useTradingStore((s) => s.replayActive);
  const replayTimestamp = useTradingStore((s) => s.replayTimestamp);
  const blindMode = useTradingStore((s) => s.blindMode);
  const blindRevealed = useTradingStore((s) => s.blindRevealed);
  const customDatasets = useTradingStore((s) => s.customDatasets);
  const serverDatasets = useTradingStore((s) => s.serverDatasets);
  const datasetsLoading = useTradingStore((s) => s.datasetsLoading);
  const activePrices = useTradingStore((s) => s.activePrices);
  const marketDataRevision = useTradingStore((s) => s.marketDataRevision);
  const drawings = useTradingStore((s) => s.drawings);
  const activeSessionId = useTradingStore((s) => s.activeSessionId);
  const selectedDrawingId = useTradingStore((s) => s.selectedDrawingId);
  const selectedDrawingIds = useTradingStore((s) => s.selectedDrawingIds);
  const indicators = useTradingStore((s) => s.indicators);
  const timezone = useTradingStore((s) => s.chartSettings.timezone);
  const frictions = useTradingStore((s) => s.frictions);
  const alerts = useTradingStore((s) => s.alerts);
  const positions = useTradingStore((s) => s.positions);
  const liveTicks = useTradingStore((s) => s.liveTicks);
  const quickOrderLotsBySymbol = useTradingStore((s) => s.quickOrderLotsBySymbol);

  const setRightSidebarOpen = useTradingStore((s) => s.setRightSidebarOpen);
  const setRightSidebarTab = useTradingStore((s) => s.setRightSidebarTab);
  const setActiveModal = useTradingStore((s) => s.setActiveModal);
  const setPaneSymbol = useTradingStore((s) => s.setPaneSymbol);
  const selectDrawing = useTradingStore((s) => s.selectDrawing);
  const toggleDrawingSelection = useTradingStore((s) => s.toggleDrawingSelection);
  const updateDrawing = useTradingStore((s) => s.updateDrawing);
  const deleteDrawing = useTradingStore((s) => s.deleteDrawing);
  const removeAllDrawings = useTradingStore((s) => s.removeAllDrawings);
  const reorderDrawing = useTradingStore((s) => s.reorderDrawing);
  const toggleIndicatorVisibility = useTradingStore((s) => s.toggleIndicatorVisibility);
  const removeIndicator = useTradingStore((s) => s.removeIndicator);
  const openIndicatorSettings = useTradingStore((s) => s.openIndicatorSettings);
  const addAlert = useTradingStore((s) => s.addAlert);
  const updateAlert = useTradingStore((s) => s.updateAlert);
  const removeAlert = useTradingStore((s) => s.removeAlert);
  const clearTriggeredAlerts = useTradingStore((s) => s.clearTriggeredAlerts);
  const openOrderTicketWithDraft = useTradingStore((s) => s.openOrderTicketWithDraft);
  const requestConfirm = useTradingStore((s) => s.requestConfirm);
  const showToast = useTradingStore((s) => s.showToast);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const renameHandledRef = useRef(false);
  const [foldersCollapsed, setFoldersCollapsed] = useState<Record<string, boolean>>({});
  const [sectionCollapsed, setSectionCollapsed] = useState<Record<string, boolean>>({});
  const [watchlistFilter, setWatchlistFilter] = useState('');
  const [watchlistBrokerFilter, setWatchlistBrokerFilter] = useState<'All' | 'OANDA' | 'SAXO'>('All');
  const [alertPriceInput, setAlertPriceInput] = useState<string>('');
  const [alertCond, setAlertCond] = useState<AlertCondition>('crossing');
  const [alertMsg, setAlertMsg] = useState<string>('');

  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];
  const activeSpec = activePane ? INSTRUMENTS[activePane.symbol] : undefined;
  const isBlindHidden = replayActive && blindMode && !blindRevealed;

  // Compute honest prices only for the active tab (skip expensive CSV scans on Object Tree / Data Window / Blind Mode)
  const watchlistRows = useMemo(() => {
    void marketDataRevision;
    if (!open || !activePane || (tab !== 'watchlist' && tab !== 'alerts')) return [];
    const targetList =
      tab === 'watchlist' && !isBlindHidden
        ? INSTRUMENT_LIST
        : INSTRUMENT_LIST.filter((inst) => inst.id === activePane.symbol);

    return targetList.map((inst) => {
      const hasCsv = (customDatasets[inst.id]?.length ?? 0) > 0;
      const realDs = serverDatasets[inst.id];
      const hasReal = (realDs?.barCount ?? 0) > 0;
      const quote = activePrices[inst.id];

      if (hasCsv) {
        const candles = getImportedChartCandles(inst.id, '15m', replayActive ? replayTimestamp : null, customDatasets[inst.id]);
        const lastBar = candles[candles.length - 1];
        const sessionSlice = candles.slice(Math.max(0, candles.length - 96));
        const refBar = sessionSlice[0] ?? candles[0];
        const price = quote?.price ?? lastBar?.close ?? null;
        const openRef = quote?.prevClose ?? refBar?.open ?? price ?? 0;
        const change = price != null ? price - openRef : 0;
        const changePct = openRef > 0 ? (change / openRef) * 100 : 0;
        let dayLow = price ?? 0;
        let dayHigh = price ?? 0;
        for (const c of sessionSlice) {
          if (c.low < dayLow) dayLow = c.low;
          if (c.high > dayHigh) dayHigh = c.high;
        }
        return { inst, hasData: price != null, status: 'csv' as const, price, change, changePct, dayLow, dayHigh };
      }

      if (hasReal) {
        const price = quote?.price ?? null;
        const prevClose = quote?.prevClose ?? price ?? 0;
        const change = price != null ? price - prevClose : 0;
        const changePct = prevClose > 0 ? (change / prevClose) * 100 : 0;
        return {
          inst,
          hasData: true,
          status: 'real' as const,
          price,
          change,
          changePct,
          dayLow: price != null ? Math.min(price, prevClose) : 0,
          dayHigh: price != null ? Math.max(price, prevClose) : 0,
        };
      }

      return {
        inst,
        hasData: false,
        status: 'none' as const,
        price: null,
        change: 0,
        changePct: 0,
        dayLow: 0,
        dayHigh: 0,
      };
    });
  }, [open, tab, activePane, isBlindHidden, replayActive, replayTimestamp, customDatasets, serverDatasets, activePrices, marketDataRevision]);

  const activeRow =
    (activePane ? watchlistRows.find((r) => r.inst.id === activePane.symbol) : undefined) ??
    watchlistRows[0] ?? {
      inst: activeSpec,
      hasData: false,
      status: 'none' as const,
      price: null,
      change: 0,
      changePct: 0,
      dayLow: 0,
      dayHigh: 0,
    };

  const groupedWatchlist = useMemo(() => {
    const q = watchlistFilter.trim().toLowerCase();
    const order = ['Crypto', 'Metals', 'Commodities', 'Indices', 'ETFs', 'Forex'] as const;
    return order
      .map((cls) => ({
        section: cls,
        rows: watchlistRows.filter((r) => {
          if (r.inst.assetClass !== cls) return false;
          if (watchlistBrokerFilter !== 'All' && r.inst.exchange !== watchlistBrokerFilter) return false;
          if (!q) return true;
          return (
            r.inst.ticker.toLowerCase().includes(q) ||
            r.inst.displayName.toLowerCase().includes(q) ||
            r.inst.id.toLowerCase().includes(q) ||
            r.inst.exchange.toLowerCase().includes(q)
          );
        }),
      }))
      .filter((g) => g.rows.length > 0);
  }, [watchlistRows, watchlistFilter, watchlistBrokerFilter]);

  const symbolBadgeStats = useMemo(() => {
    const posCount: Record<string, number> = {};
    const alertCount: Record<string, number> = {};
    for (const p of positions) {
      posCount[p.symbol] = (posCount[p.symbol] ?? 0) + 1;
    }
    for (const a of alerts) {
      if (a.active) alertCount[a.symbol] = (alertCount[a.symbol] ?? 0) + 1;
    }
    return { posCount, alertCount };
  }, [positions, alerts]);

  const symbolDrawings = useMemo(
    () =>
      activePane
        ? drawings
            .filter((d) => d.symbol === activePane.symbol && (!d.sessionId || d.sessionId === activeSessionId))
            .sort((a, b) => b.zIndex - a.zIndex)
        : [],
    [drawings, activePane, activeSessionId]
  );

  const groupedDrawings = useMemo(() => {
    const groups = new Map<string, typeof symbolDrawings>();
    for (const d of symbolDrawings) {
      const key = d.folder || 'Chart Drawings';
      const arr = groups.get(key) || [];
      arr.push(d);
      groups.set(key, arr);
    }
    return Array.from(groups.entries());
  }, [symbolDrawings]);

  if (!open || !activePane || !activeSpec) return null;

  const activeInverted = Boolean(activePane.invertJpyUsd) && isUsdJpySymbol(activePane.symbol);
  const activePrevPrice =
    activeRow.price != null ? activeRow.price - activeRow.change : null;
  const displayActiveChange =
    activeInverted && activeRow.price != null && activeRow.price > 0 && activePrevPrice != null && activePrevPrice > 0
      ? 1 / activeRow.price - 1 / activePrevPrice
      : activeRow.change;
  const displayActiveChangePct =
    activeInverted && activeRow.price != null && activeRow.price > 0 && activePrevPrice != null && activePrevPrice > 0
      ? ((1 / activeRow.price - 1 / activePrevPrice) / (1 / activePrevPrice)) * 100
      : activeRow.changePct;
  const isActiveUp = displayActiveChange >= 0;

  return (
    <>
      <div
        onClick={() => setRightSidebarOpen(false)}
        className="md:hidden fixed inset-0 bg-black/50 z-[28]"
      />
      <aside
        aria-label="Right Sidebar"
        className="fixed md:static right-0 top-[44px] md:top-auto bottom-0 md:bottom-auto w-[min(320px,92vw)] md:w-[280px] lg:w-[296px] shrink-0 bg-[#0F0F0F] flex flex-col select-none z-30 md:z-20 shadow-2xl md:shadow-none border-l border-[#2E2E2E] md:border-l-0 pb-[env(safe-area-inset-bottom)]"
      >
      {/* Mobile Tab Strip */}
      <div className="flex md:hidden items-center border-b border-[#2E2E2E] shrink-0 px-1">
        {(
          [
            ['watchlist', 'List', List],
            ['alerts', 'Alerts', Bell],
            ['object_tree', 'Objects', Layers],
            ['data_window', 'Data', Info],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setRightSidebarTab(id)}
            className={`flex-1 flex items-center justify-center gap-1 py-2 text-xs font-medium border-b-2 transition-colors ${
              tab === id
                ? 'border-[#2962FF] text-[#F2F2F2]'
                : 'border-transparent text-[#9598A1] hover:text-[#DBDBDB]'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            <span>{label}</span>
          </button>
        ))}
        <button
          type="button"
          onClick={() => setRightSidebarOpen(false)}
          aria-label="Close sidebar"
          className="p-1.5 text-[#9598A1] hover:text-[#DBDBDB]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* TAB 1: WATCHLIST + SYMBOL DETAILS */}
      {tab === 'watchlist' && (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[#2E2E2E] gap-[4px]">
          {/* Top Half: Watchlist */}
          <div className="flex-[1.15] min-h-0 flex flex-col bg-[#0F0F0F]">
            <div className="h-[38px] px-3 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-1 text-[14px] font-medium text-[#F2F2F2]">
                <span>Watchlist</span>
                <ChevronDown className="w-4 h-4 text-[#9598A1]" strokeWidth={1.5} />
              </div>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => {
                    if (isBlindHidden) {
                      showToast('Reveal Blind Mode before switching symbols');
                      return;
                    }
                    setActiveModal('symbol_search');
                  }}
                  title="Add / switch symbol (Ctrl+K)"
                  aria-label="Add symbol"
                  className="w-7 h-7 rounded hover:bg-[#2E2E2E] flex items-center justify-center text-[#DBDBDB] hover:text-[#F2F2F2] transition-colors"
                >
                  <Plus className="w-[18px] h-[18px]" strokeWidth={1.5} />
                </button>
                <button
                  type="button"
                  onClick={() => setActiveModal('data_manager')}
                  title="Market data"
                  aria-label="Market Database"
                  className="w-7 h-7 rounded hover:bg-[#2E2E2E] flex items-center justify-center text-[#DBDBDB] hover:text-[#F2F2F2] transition-colors"
                >
                  <Database className="w-4 h-4" strokeWidth={1.5} />
                </button>
                <button
                  type="button"
                  onClick={() => setActiveModal('settings')}
                  title="Settings"
                  aria-label="Watchlist settings"
                  className="w-7 h-7 rounded hover:bg-[#2E2E2E] flex items-center justify-center text-[#DBDBDB] hover:text-[#F2F2F2] transition-colors"
                >
                  <Settings className="w-4 h-4" strokeWidth={1.5} />
                </button>
              </div>
            </div>

            {isBlindHidden ? (
              <div
                data-testid="watchlist-blind-mask"
                className="flex-1 flex flex-col items-center justify-center text-center px-5 py-6 text-[#9598A1]"
              >
                <EyeOff className="w-5 h-5 text-[#F7A600] mb-2" strokeWidth={1.5} />
                <div className="text-[13px] font-medium text-[#F7A600]">Watchlist hidden</div>
                <div className="text-[12px] mt-1 leading-relaxed">
                  Blind Mode masks instruments and prices until you click Reveal.
                </div>
              </div>
            ) : (
              <>
                {/* Quick Filter + Broker Filter */}
                <div className="px-2.5 pb-1.5 space-y-1.5 shrink-0">
                  <input
                    type="text"
                    value={watchlistFilter}
                    onChange={(e) => setWatchlistFilter(e.target.value)}
                    placeholder="Filter symbols or broker (e.g. SAXO)..."
                    aria-label="Filter watchlist symbols"
                    className="w-full h-7 bg-[#161616] border border-[#2E2E2E] focus:border-[#2962FF] rounded px-2 text-[11.5px] text-[#DBDBDB] placeholder:text-[#9598A1] focus:outline-none"
                  />
                  <div className="flex items-center gap-1" role="group" aria-label="Filter watchlist by broker">
                    {(['All', 'OANDA', 'SAXO'] as const).map((brk) => {
                      const active = watchlistBrokerFilter === brk;
                      return (
                        <button
                          key={brk}
                          type="button"
                          onClick={() => setWatchlistBrokerFilter(brk)}
                          className={`px-2 py-0.5 rounded text-[10.5px] font-medium transition-colors ${
                            active
                              ? brk === 'SAXO'
                                ? 'bg-[#0EA5E9]/20 text-[#38BDF8] border border-[#0EA5E9]/40'
                                : 'bg-[#2962FF]/20 text-[#93C5FD] border border-[#2962FF]/40'
                              : 'bg-[#161616] text-[#9598A1] hover:text-[#DBDBDB] border border-white/[0.06]'
                          }`}
                        >
                          {brk}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 4-Column Header */}
                <div className="grid grid-cols-[minmax(88px,1fr)_64px_50px_48px] gap-1 px-2.5 py-1.5 text-[12px] text-[#9598A1] border-b border-[#2E2E2E] shrink-0">
                  <span>Symbol</span>
                  <span className="text-right">Last</span>
                  <span className="text-right">Chg</span>
                  <span className="text-right">Chg%</span>
                </div>

                {/* Categorized Sections */}
                <div className="flex-1 overflow-y-auto">
                  {groupedWatchlist.map(({ section, rows }) => {
                    const isCollapsed = !!sectionCollapsed[section];
                    return (
                      <div key={section}>
                        <button
                          type="button"
                          onClick={() =>
                            setSectionCollapsed((prev) => ({ ...prev, [section]: !prev[section] }))
                          }
                          className="w-full flex items-center gap-1 px-2.5 h-[28px] text-[12px] text-[#9598A1] hover:text-[#DBDBDB] hover:bg-[#1E1E1E] transition-colors"
                        >
                          {isCollapsed ? (
                            <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.5} />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.5} />
                          )}
                          <span>{section}</span>
                        </button>

                        {!isCollapsed &&
                          rows.map(({ inst, hasData, status, price, change, changePct }) => {
                            const isSelected = !isBlindHidden && activePane.symbol === inst.id;
                            const isUp = change >= 0;
                            const chgText = `${isUp ? '+' : ''}${change.toFixed(
                              inst.decimals > 2 ? Math.min(4, inst.decimals) : 2
                            )}`;
                            return (
                              <button
                                key={inst.id}
                                type="button"
                                onPointerEnter={() => {
                                  if (!replayActive && !isBlindHidden && inst.id !== activePane.symbol) {
                                    prefetchChartWindow(inst.id, activePane.timeframe);
                                  }
                                }}
                                onFocus={() => {
                                  if (!replayActive && !isBlindHidden && inst.id !== activePane.symbol) {
                                    prefetchChartWindow(inst.id, activePane.timeframe);
                                  }
                                }}
                                onClick={() => {
                                  if (isBlindHidden) {
                                    showToast('Blind Mode active — click Reveal to switch symbols');
                                    return;
                                  }
                                  setPaneSymbol(activePane.id, inst.id);
                                }}
                                className={`w-full grid grid-cols-[minmax(88px,1fr)_64px_50px_48px] items-center gap-1 px-2.5 h-[32px] text-left transition-colors ${
                                  isSelected
                                    ? 'bg-[#142E61] text-[#F2F2F2]'
                                    : 'hover:bg-[#2E2E2E]/70 text-[#DBDBDB]'
                                }`}
                              >
                                <div className="flex items-center gap-1 min-w-0">
                                  <SymbolBadge symbol={inst.id} size="xs" />
                                  <span className="text-[12px] font-medium truncate">
                                    {inst.ticker.replace('/', '')}
                                  </span>
                                  {inst.exchange === 'SAXO' ? (
                                    <span className="px-1 py-px rounded bg-[#0EA5E9]/18 text-[#38BDF8] text-[8.5px] font-semibold uppercase tracking-wide shrink-0 leading-none">
                                      SAXO
                                    </span>
                                  ) : watchlistBrokerFilter === 'All' && inst.exchange === 'OANDA' ? (
                                    <span className="px-1 py-px rounded bg-white/[0.06] text-[#8E93A2] text-[8.5px] font-medium uppercase tracking-wide shrink-0 leading-none">
                                      OAN
                                    </span>
                                  ) : null}
                                  {(symbolBadgeStats.posCount[inst.id] ?? 0) > 0 && (
                                    <span
                                      title={`${symbolBadgeStats.posCount[inst.id]} open position(s)`}
                                      className="px-1 py-px rounded bg-[#2962FF]/25 text-[#7CA8FF] text-[9.5px] font-semibold tabular-nums shrink-0"
                                    >
                                      {symbolBadgeStats.posCount[inst.id]}P
                                    </span>
                                  )}
                                  {(symbolBadgeStats.alertCount[inst.id] ?? 0) > 0 && (
                                    <Bell
                                      aria-label={`${symbolBadgeStats.alertCount[inst.id]} active alert(s)`}
                                      className="w-3 h-3 text-[#F7A600] shrink-0"
                                    />
                                  )}
                                </div>
                                {hasData && price != null ? (
                                  <>
                                    <span className="text-right text-[12.5px] tabular-nums text-[#DBDBDB]">
                                      {formatPrice(price, inst.id)}
                                    </span>
                                    <span
                                      className={`text-right text-[12px] tabular-nums ${
                                        isUp ? 'text-[#089981]' : 'text-[#F23645]'
                                      }`}
                                    >
                                      {chgText}
                                    </span>
                                    <span
                                      className={`text-right text-[12px] tabular-nums ${
                                        isUp ? 'text-[#089981]' : 'text-[#F23645]'
                                      }`}
                                    >
                                      {isUp ? '+' : ''}
                                      {changePct.toFixed(2)}%
                                    </span>
                                  </>
                                ) : status === 'real' ? (
                                  <span className="col-span-3 text-right text-[12px] text-[#9598A1]">
                                    —
                                  </span>
                                ) : datasetsLoading ? (
                                  <span className="col-span-3 text-right text-[12px] text-[#9598A1]">
                                    —
                                  </span>
                                ) : (
                                  <span className="col-span-3 text-right text-[12px] text-[#9598A1]">
                                    Not synced
                                  </span>
                                )}
                              </button>
                            );
                          })}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          {/* Bottom Half: TradingView Symbol Details Widget */}
          <div className="flex-[0.95] min-h-0 overflow-y-auto bg-[#0F0F0F] px-3.5 py-3 flex flex-col gap-3">
            {isBlindHidden ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center gap-2 p-3">
                <EyeOff className="w-5 h-5 text-[#F7A600]" strokeWidth={1.5} />
                <div className="text-[13px] font-medium text-[#F7A600]">Symbol hidden</div>
                <p className="text-[12px] text-[#9598A1]">
                  Blind Mode masks symbol identity and date metadata until you click Reveal.
                </p>
              </div>
            ) : (
              <>
                {/* Header Row */}
                <div className="flex items-start gap-2.5">
                  <SymbolBadge symbol={activePane.symbol} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-[16px] font-semibold text-[#F2F2F2] truncate leading-tight">
                        {getDisplayTicker(activePane.symbol, activePane.invertJpyUsd).replace('/', '')}
                      </span>
                      <span className="text-[12px] text-[#9598A1]">{activeSpec.exchange}</span>
                    </div>
                    <div className="text-[12px] text-[#9598A1] truncate mt-0.5">
                      {activeSpec.displayName}
                    </div>
                  </div>
                </div>

                {/* Hero Price + Change + Status */}
                <div>
                  {activeRow.price != null ? (
                    <>
                      <div className="flex items-baseline gap-1.5 flex-wrap">
                        <span className="text-[28px] font-semibold tabular-nums text-[#F2F2F2] leading-none">
                          {formatPrice(
                            activeInverted && activeRow.price > 0 ? 1 / activeRow.price : activeRow.price,
                            activePane.symbol,
                            activePane.invertJpyUsd
                          )}
                        </span>
                        <span className="text-[12px] text-[#9598A1]">
                          {getQuoteCurrency(activePane.symbol, activePane.invertJpyUsd)}
                        </span>
                      </div>
                      <div
                        className={`flex items-center gap-2 mt-1.5 text-[14px] font-medium tabular-nums ${
                          isActiveUp ? 'text-[#089981]' : 'text-[#F23645]'
                        }`}
                      >
                        <span>
                          {isActiveUp ? '+' : ''}
                          {displayActiveChange.toFixed(activeInverted ? 6 : activeSpec.decimals > 2 ? 4 : 2)}
                        </span>
                        <span>
                          {isActiveUp ? '+' : ''}
                          {displayActiveChangePct.toFixed(2)}%
                        </span>
                      </div>
                      <div className="mt-1.5">
                        <ProvenanceBadge symbol={activePane.symbol} />
                      </div>
                      {/* Quick TradingView Sell / Buy Buttons in Symbol Details */}
                      {(() => {
                        const lt = liveTicks[activePane.symbol];
                        const hasBbo =
                          !replayActive &&
                          lt?.bid != null &&
                          lt?.ask != null &&
                          Number.isFinite(lt.bid) &&
                          Number.isFinite(lt.ask) &&
                          lt.ask >= lt.bid;
                        const hs = pipsToPrice(frictions[activePane.symbol].spreadPips / 2, activePane.symbol);
                        const rawBid = hasBbo ? lt!.bid! : activeRow.price - hs;
                        const rawAsk = hasBbo ? lt!.ask! : activeRow.price + hs;
                        const bPx = activeInverted && rawAsk > 0 ? 1 / rawAsk : rawBid;
                        const aPx = activeInverted && rawBid > 0 ? 1 / rawBid : rawAsk;
                        const qLots = quickOrderLotsBySymbol[activePane.symbol] ?? 0.1;
                        return (
                          <div className="grid grid-cols-2 gap-1.5 mt-2.5">
                            <button
                              type="button"
                              onClick={() =>
                                openOrderTicketWithDraft({
                                  symbol: activePane.symbol,
                                  side: 'sell',
                                  type: 'market',
                                  lots: qLots,
                                })
                              }
                              className="py-1.5 px-2 rounded bg-[#F23645]/12 hover:bg-[#F23645] border border-[#F23645]/70 text-[#F23645] hover:text-white transition-colors text-left"
                            >
                              <div className="text-[10px] font-semibold leading-none">SELL</div>
                              <div className="text-[12px] font-semibold tabular-nums mt-0.5">
                                {formatPrice(bPx, activePane.symbol, activePane.invertJpyUsd)}
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                openOrderTicketWithDraft({
                                  symbol: activePane.symbol,
                                  side: 'buy',
                                  type: 'market',
                                  lots: qLots,
                                })
                              }
                              className="py-1.5 px-2 rounded bg-[#2962FF]/12 hover:bg-[#2962FF] border border-[#2962FF]/70 text-[#2962FF] hover:text-white transition-colors text-right"
                            >
                              <div className="text-[10px] font-semibold leading-none">BUY</div>
                              <div className="text-[12px] font-semibold tabular-nums mt-0.5">
                                {formatPrice(aPx, activePane.symbol, activePane.invertJpyUsd)}
                              </div>
                            </button>
                          </div>
                        );
                      })()}
                    </>
                  ) : (
                    <div className="text-[13px] text-[#9598A1] py-1">
                      {datasetsLoading
                        ? 'Connecting to live market feed…'
                        : 'No local dataset loaded. Open Data Manager to sync or import CSV.'}
                    </div>
                  )}
                </div>

                {/* Key Stats (TradingView clean 2-column table) */}
                <div className="pt-2.5 border-t border-[#2E2E2E] space-y-2">
                  <div className="text-[13px] font-semibold text-[#F2F2F2]">Key stats</div>
                  <div className="divide-y divide-[#2E2E2E]/60 text-[13px]">
                    {activeRow.price != null && (
                      <div className="flex items-center justify-between py-1.5">
                        <span className="text-[#9598A1]">Day&apos;s range</span>
                        <span className="tabular-nums text-[#DBDBDB]">
                          {formatPrice(
                            activeInverted && activeRow.dayHigh > 0 ? 1 / activeRow.dayHigh : activeRow.dayLow,
                            activePane.symbol,
                            activePane.invertJpyUsd
                          )}{' '}
                          —{' '}
                          {formatPrice(
                            activeInverted && activeRow.dayLow > 0 ? 1 / activeRow.dayLow : activeRow.dayHigh,
                            activePane.symbol,
                            activePane.invertJpyUsd
                          )}
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between py-1.5">
                      <span className="text-[#9598A1]">Contract size</span>
                      <span className="tabular-nums text-[#DBDBDB]">
                        {activeSpec.contractSize.toLocaleString()}
                      </span>
                    </div>
                    <div className="flex items-center justify-between py-1.5">
                      <span className="text-[#9598A1]">Pip size</span>
                      <span className="tabular-nums text-[#DBDBDB]">{activeSpec.pipSize}</span>
                    </div>
                    <div className="flex items-center justify-between py-1.5">
                      <span className="text-[#9598A1]">Spread</span>
                      <span className="tabular-nums text-[#DBDBDB]">
                        {frictions[activePane.symbol].spreadPips} pips
                      </span>
                    </div>
                    <div className="flex items-center justify-between py-1.5">
                      <span className="text-[#9598A1]">Commission</span>
                      <span className="tabular-nums text-[#DBDBDB]">
                        ${frictions[activePane.symbol].commissionPerLot}/lot
                      </span>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: PRICE ALERTS (TradingView Alerts Panel) */}
      {tab === 'alerts' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="h-[38px] px-3 flex items-center justify-between border-b border-[#2E2E2E] shrink-0">
            <div className="flex items-center gap-1.5">
              <Bell className="w-4 h-4 text-[#F7A600]" strokeWidth={1.6} />
              <span className="text-[13.5px] font-semibold text-[#F2F2F2]">Alerts</span>
              <span className="text-[11px] text-[#9598A1] tabular-nums">
                ({alerts.filter((a) => a.active).length})
              </span>
            </div>
            {alerts.some((a) => !a.active) && (
              <button
                type="button"
                onClick={clearTriggeredAlerts}
                className="text-[11px] text-[#9598A1] hover:text-[#F2F2F2]"
              >
                Clear log
              </button>
            )}
          </div>

          {/* Create Alert Form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const trimmed = alertPriceInput.trim();
              const targetPx =
                trimmed === '' ? (activeRow.price ?? activeSpec.basePrice) : Number(trimmed);
              if (!Number.isFinite(targetPx) || targetPx <= 0) {
                showToast('Enter a valid positive alert price', 'warning');
                return;
              }
              addAlert({
                symbol: activePane.symbol,
                price: targetPx,
                condition: alertCond,
                message: alertMsg.trim(),
              });
              setAlertMsg('');
              setAlertPriceInput('');
            }}
            className="p-3 border-b border-[#2E2E2E] space-y-2 shrink-0 bg-[#131722]/40"
          >
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#9598A1]">
                Create alert on <strong className="text-[#DBDBDB]">{isBlindHidden ? 'HIDDEN' : activeSpec.ticker}</strong>
              </span>
              {activeRow.price != null && (
                <button
                  type="button"
                  onClick={() => setAlertPriceInput(activeRow.price!.toFixed(activeSpec.decimals))}
                  className="text-[10.5px] text-[#60A5FA] hover:underline tabular-nums"
                >
                  Last: {formatPrice(activeRow.price, activePane.symbol)}
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <select
                aria-label="Alert condition"
                value={alertCond}
                onChange={(e) => setAlertCond(e.target.value as AlertCondition)}
                className="bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1.5 text-[11.5px] text-[#DBDBDB]"
              >
                <option value="crossing">Crossing</option>
                <option value="crossing_up">Crossing Up</option>
                <option value="crossing_down">Crossing Down</option>
              </select>
              <input
                type="number"
                step={activeSpec.tickSize}
                value={alertPriceInput}
                onChange={(e) => setAlertPriceInput(e.target.value)}
                placeholder={
                  activeRow.price != null
                    ? activeRow.price.toFixed(activeSpec.decimals)
                    : activeSpec.basePrice.toFixed(activeSpec.decimals)
                }
                className="bg-[#0F0F0F] border border-[#2E2E2E] focus:border-[#2962FF] rounded px-2 py-1.5 text-[12px] tabular-nums text-[#F2F2F2] focus:outline-none"
              />
            </div>
            {activeRow.price != null && (
              <div className="grid grid-cols-4 gap-1" data-testid="alert-quick-presets">
                {([-1, -0.5, 0.5, 1] as const).map((pct) => {
                  const px = activeRow.price! * (1 + pct / 100);
                  return (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => {
                        setAlertPriceInput(px.toFixed(activeSpec.decimals));
                        setAlertCond(pct > 0 ? 'crossing_up' : 'crossing_down');
                      }}
                      title={`Set alert at ${px.toFixed(activeSpec.decimals)}`}
                      className={`py-1 rounded border text-[10px] font-mono tabular-nums transition-colors ${
                        pct > 0
                          ? 'bg-[#089981]/10 border-[#089981]/35 text-[#26A69A] hover:bg-[#089981]/20'
                          : 'bg-[#F23645]/10 border-[#F23645]/35 text-[#FF8A80] hover:bg-[#F23645]/20'
                      }`}
                    >
                      {pct > 0 ? `+${pct}%` : `${pct}%`}
                    </button>
                  );
                })}
              </div>
            )}
            <input
              type="text"
              value={alertMsg}
              onChange={(e) => setAlertMsg(e.target.value)}
              placeholder="Optional alert message…"
              className="w-full bg-[#0F0F0F] border border-[#2E2E2E] focus:border-[#2962FF] rounded px-2 py-1.5 text-[11.5px] text-[#DBDBDB] focus:outline-none"
            />
            <button
              type="submit"
              className="w-full py-1.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white text-[12px] font-medium transition-colors"
            >
              Create Alert
            </button>
          </form>

          {/* Active & Triggered Alerts List */}
          <div className="flex-1 overflow-y-auto divide-y divide-[#2E2E2E]/60">
            {alerts.length === 0 ? (
              <div className="px-4 py-8 text-center text-[12px] text-[#9598A1] space-y-1.5">
                <Bell className="w-5 h-5 text-[#9598A1] mx-auto" />
                <div>No price alerts yet</div>
                <div className="text-[11px] text-[#9598A1]">
                  Click the <strong>+</strong> button on the price scale or right-click the chart to add an alert.
                </div>
              </div>
            ) : (
              alerts.map((alrt) => {
                const symSpec = INSTRUMENTS[alrt.symbol];
                if (!symSpec) return null;
                return (
                  <div
                    key={alrt.id}
                    className="px-3 py-2.5 hover:bg-[#1E1E1E] transition-colors flex items-start justify-between gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (isBlindHidden) {
                          showToast('Blind Mode active — reveal session before switching symbols');
                          return;
                        }
                        setPaneSymbol(activePane.id, alrt.symbol);
                      }}
                      className="text-left min-w-0 flex-1"
                    >
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            alrt.active ? 'bg-[#089981]' : 'bg-[#F7A600]'
                          }`}
                        />
                        <span className="text-[12px] font-semibold text-[#F2F2F2]">
                          {isBlindHidden ? 'HIDDEN' : symSpec.ticker.replace('/', '')}
                        </span>
                        <span className="text-[11px] tabular-nums text-[#F7A600] font-medium">
                          {formatPrice(alrt.price, alrt.symbol)}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#9598A1] truncate mt-0.5">{alrt.message}</div>
                      <div className="text-[10px] text-[#9598A1] mt-0.5">
                        {alrt.active
                          ? `Active · ${alrt.condition.replace('_', ' ')}`
                          : isBlindHidden
                          ? 'Triggered (time hidden)'
                          : `Triggered ${alrt.triggeredAt ? new Date(alrt.triggeredAt).toLocaleTimeString() : ''}`}
                      </div>
                    </button>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateAlert(alrt.id, { active: !alrt.active })}
                        title={alrt.active ? 'Pause alert' : 'Restart alert'}
                        className="p-1 rounded hover:bg-[#2E2E2E] text-[#9598A1] hover:text-[#F2F2F2]"
                      >
                        {alrt.active ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => removeAlert(alrt.id)}
                        title="Delete alert"
                        className="p-1 rounded hover:bg-[#2E2E2E] text-[#9598A1] hover:text-[#F23645]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* TAB 3: OBJECT TREE */}
      {tab === 'object_tree' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="h-9 px-3 flex items-center justify-between border-b border-[#2E2E2E]/70 shrink-0">
            <span className="text-[13px] font-semibold text-[#F2F2F2]">Object Tree</span>
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-[#9598A1] font-mono">
                {indicators.length + symbolDrawings.length} items
              </span>
              {symbolDrawings.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    requestConfirm({
                      title: 'Clear Session Drawings?',
                      message: `Remove all ${symbolDrawings.length} drawing(s) on this chart for the active session?`,
                      confirmLabel: 'Clear Drawings',
                      danger: true,
                      onConfirm: () => removeAllDrawings(activePane.symbol),
                    })
                  }
                  className="text-[10px] text-[#F23645] hover:underline"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-3 text-xs">
            {/* Indicators Layer Group */}
            <div>
              <div className="px-1.5 py-1 text-[11px] font-semibold text-[#9598A1] flex items-center justify-between">
                <span>Indicators ({indicators.length})</span>
              </div>
              {indicators.length === 0 ? (
                <div className="px-2 py-2 text-[11px] text-[#9598A1]">No active indicators</div>
              ) : (
                <div className="space-y-0.5">
                  {indicators.map((ind) => (
                    <div
                      key={ind.id}
                      className="flex items-center justify-between px-2 py-1.5 rounded hover:bg-[#1E1E1E] group"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: Object.values(ind.colors)[0] || '#2962FF' }}
                        />
                        <span className="truncate text-[#DBDBDB]">{ind.name}</span>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => openIndicatorSettings(ind.type)}
                          title={`Settings for ${ind.name}`}
                          aria-label={`Settings for ${ind.name}`}
                          className="p-1 text-[#9598A1] hover:text-[#DBDBDB]"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleIndicatorVisibility(ind.id)}
                          aria-label={`Toggle ${ind.name} visibility`}
                          className="p-1 text-[#9598A1] hover:text-[#DBDBDB]"
                        >
                          {ind.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => removeIndicator(ind.id)}
                          aria-label={`Remove ${ind.name}`}
                          className="p-1 text-[#9598A1] hover:text-[#F23645]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="border-t border-[#2E2E2E]" />

            {/* Drawings Layer Hierarchy */}
            <div>
              <div className="px-1.5 py-1 text-[11px] font-semibold text-[#9598A1]">
                Drawings ({symbolDrawings.length})
              </div>

              {symbolDrawings.length === 0 ? (
                <div className="px-2 py-3 text-[11px] text-[#9598A1]">
                  Select any tool on the left toolbar and draw on the chart. Drawings are scoped to the active replay session.
                </div>
              ) : (
                groupedDrawings.map(([folderName, list]) => {
                  const collapsed = !!foldersCollapsed[folderName];
                  return (
                    <div key={folderName} className="mb-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setFoldersCollapsed((prev) => ({ ...prev, [folderName]: !prev[folderName] }))
                        }
                        className="w-full flex items-center gap-1.5 px-1.5 py-1 text-[11px] font-medium text-[#DBDBDB] hover:bg-[#1E1E1E] rounded"
                      >
                        {collapsed ? <ChevronRight className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                        <Folder className="w-3.5 h-3.5 text-[#9598A1]" />
                        <span className="truncate">{folderName}</span>
                        <span className="ml-auto text-[10px] text-[#9598A1]">{list.length}</span>
                      </button>

                      {!collapsed && (
                        <div className="pl-3 mt-0.5 space-y-0.5">
                          {list.map((drw) => {
                            const selected =
                              drw.id === selectedDrawingId || selectedDrawingIds.includes(drw.id);
                            return (
                              <div
                                key={drw.id}
                                className={`flex items-center justify-between px-1.5 py-1 rounded ${
                                  selected ? 'bg-[#2962FF]/20 text-white' : 'hover:bg-[#1E1E1E] text-[#DBDBDB]'
                                }`}
                              >
                                {renamingId === drw.id ? (
                                  <input
                                    type="text"
                                    autoFocus
                                    value={renameDraft}
                                    onChange={(e) => setRenameDraft(e.target.value)}
                                    onBlur={() => {
                                      if (!renameHandledRef.current && renameDraft.trim()) {
                                        updateDrawing(drw.id, { name: renameDraft.trim() });
                                      }
                                      renameHandledRef.current = false;
                                      setRenamingId(null);
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        renameHandledRef.current = true;
                                        if (renameDraft.trim()) updateDrawing(drw.id, { name: renameDraft.trim() });
                                        setRenamingId(null);
                                      } else if (e.key === 'Escape') {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        renameHandledRef.current = true;
                                        setRenamingId(null);
                                      }
                                    }}
                                    className="flex-1 bg-[#0F0F0F] border border-[#2962FF] rounded px-1 py-0.5 text-[11px]"
                                  />
                                ) : (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      if (e.ctrlKey || e.metaKey) toggleDrawingSelection(drw.id);
                                      else selectDrawing(drw.id);
                                    }}
                                    className="flex-1 text-left flex items-center gap-1.5 min-w-0"
                                  >
                                    <span
                                      className="w-2 h-2 rounded-sm shrink-0"
                                      style={{ backgroundColor: drw.style.strokeColor }}
                                    />
                                    <span className="truncate text-[11px]">{drw.name}</span>
                                  </button>
                                )}

                                <div className="flex items-center gap-0.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => reorderDrawing(drw.id, 'up')}
                                    aria-label={`Move ${drw.name} up`}
                                    className="p-0.5 text-[#9598A1] hover:text-[#DBDBDB]"
                                  >
                                    <ArrowUp className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => reorderDrawing(drw.id, 'down')}
                                    aria-label={`Move ${drw.name} down`}
                                    className="p-0.5 text-[#9598A1] hover:text-[#DBDBDB]"
                                  >
                                    <ArrowDown className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      renameHandledRef.current = false;
                                      setRenamingId(drw.id);
                                      setRenameDraft(drw.name);
                                    }}
                                    aria-label={`Rename ${drw.name}`}
                                    className="p-0.5 text-[#9598A1] hover:text-[#DBDBDB]"
                                  >
                                    <Pencil className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => updateDrawing(drw.id, { locked: !drw.locked })}
                                    aria-label={`Lock ${drw.name}`}
                                    className="p-0.5 text-[#9598A1] hover:text-[#DBDBDB]"
                                  >
                                    {drw.locked ? <Lock className="w-3 h-3 text-[#2962FF]" /> : <Unlock className="w-3 h-3" />}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => updateDrawing(drw.id, { visible: !drw.visible })}
                                    aria-label={`Toggle ${drw.name} visibility`}
                                    className="p-0.5 text-[#9598A1] hover:text-[#DBDBDB]"
                                  >
                                    {drw.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => deleteDrawing(drw.id)}
                                    aria-label={`Delete ${drw.name}`}
                                    className="p-0.5 text-[#9598A1] hover:text-[#F23645]"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: DATA WINDOW (isolated so crosshair mousemove doesn't re-render other tabs) */}
      {tab === 'data_window' && (
        <DataWindowTab
          activeSymbol={activePane.symbol}
          activeTicker={activeSpec.ticker}
          timeframe={activePane.timeframe}
          invertJpyUsd={activePane.invertJpyUsd}
          isBlindHidden={isBlindHidden}
          timezone={timezone}
          indicators={indicators}
        />
      )}
    </aside>
    </>
  );
};
