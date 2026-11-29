import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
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
  Pencil,
  Plus,
  Settings,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { INSTRUMENT_LIST, INSTRUMENTS, formatPrice, getDisplayTicker } from '../data/instruments';
import { getChartCandles } from '../data/historicalGenerator';
import { formatTimestampInTz } from '../chart/transforms';
import { useTradingStore } from '../store/useTradingStore';
import { SymbolBadge } from './SymbolBadge';
import { ProvenanceBadge } from './ProvenanceBadge';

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
  const demoModeEnabled = useTradingStore((s) => s.demoModeEnabled);
  const activePrices = useTradingStore((s) => s.activePrices);
  const marketDataRevision = useTradingStore((s) => s.marketDataRevision);
  const drawings = useTradingStore((s) => s.drawings);
  const activeSessionId = useTradingStore((s) => s.activeSessionId);
  const selectedDrawingId = useTradingStore((s) => s.selectedDrawingId);
  const indicators = useTradingStore((s) => s.indicators);
  const crosshair = useTradingStore((s) => s.crosshair);
  const timezone = useTradingStore((s) => s.chartSettings.timezone);
  const frictions = useTradingStore((s) => s.frictions);

  const setRightSidebarOpen = useTradingStore((s) => s.setRightSidebarOpen);
  const setRightSidebarTab = useTradingStore((s) => s.setRightSidebarTab);
  const setActiveModal = useTradingStore((s) => s.setActiveModal);
  const setPaneSymbol = useTradingStore((s) => s.setPaneSymbol);
  const selectDrawing = useTradingStore((s) => s.selectDrawing);
  const updateDrawing = useTradingStore((s) => s.updateDrawing);
  const deleteDrawing = useTradingStore((s) => s.deleteDrawing);
  const removeAllDrawings = useTradingStore((s) => s.removeAllDrawings);
  const reorderDrawing = useTradingStore((s) => s.reorderDrawing);
  const toggleIndicatorVisibility = useTradingStore((s) => s.toggleIndicatorVisibility);
  const removeIndicator = useTradingStore((s) => s.removeIndicator);
  const requestConfirm = useTradingStore((s) => s.requestConfirm);
  const showToast = useTradingStore((s) => s.showToast);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [foldersCollapsed, setFoldersCollapsed] = useState<Record<string, boolean>>({});
  const [sectionCollapsed, setSectionCollapsed] = useState<Record<string, boolean>>({});

  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];
  const activeSpec = INSTRUMENTS[activePane.symbol];
  const isBlindHidden = replayActive && blindMode && !blindRevealed;

  // Compute honest prices for each watchlist instrument (real quote, imported CSV, or explicit Demo)
  const watchlistRows = useMemo(() => {
    void marketDataRevision;
    return INSTRUMENT_LIST.map((inst) => {
      const hasCsv = (customDatasets[inst.id]?.length ?? 0) > 0;
      const realDs = serverDatasets[inst.id];
      const hasReal = (realDs?.barCount ?? 0) > 0;
      const quote = activePrices[inst.id];

      if (hasCsv) {
        const candles = getChartCandles(inst.id, '15m', replayActive ? replayTimestamp : null, customDatasets[inst.id]);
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

      if (demoModeEnabled) {
        const candles = getChartCandles(inst.id, '15m', replayActive ? replayTimestamp : null, undefined);
        const lastBar = candles[candles.length - 1];
        const sessionSlice = candles.slice(Math.max(0, candles.length - 96));
        const refBar = sessionSlice[0] ?? candles[0];
        const price = quote?.price ?? lastBar?.close ?? inst.basePrice;
        const openRef = refBar?.open ?? inst.basePrice;
        const change = price - openRef;
        const changePct = openRef > 0 ? (change / openRef) * 100 : 0;
        let dayLow = price;
        let dayHigh = price;
        for (const c of sessionSlice) {
          if (c.low < dayLow) dayLow = c.low;
          if (c.high > dayHigh) dayHigh = c.high;
        }
        return { inst, hasData: true, status: 'demo' as const, price, change, changePct, dayLow, dayHigh };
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
  }, [replayActive, replayTimestamp, customDatasets, serverDatasets, demoModeEnabled, activePrices, marketDataRevision]);

  const activeRow = watchlistRows.find((r) => r.inst.id === activePane.symbol) ?? watchlistRows[0];

  const groupedWatchlist = useMemo(() => {
    const order = ['Crypto', 'Metals', 'Indices', 'Forex'] as const;
    return order.map((cls) => ({
      section: cls,
      rows: watchlistRows.filter((r) => r.inst.assetClass === cls),
    }));
  }, [watchlistRows]);

  const symbolDrawings = useMemo(
    () =>
      drawings
        .filter((d) => d.symbol === activePane.symbol && (!d.sessionId || d.sessionId === activeSessionId))
        .sort((a, b) => b.zIndex - a.zIndex),
    [drawings, activePane.symbol, activeSessionId]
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

  if (!open) return null;

  const daySpan = Math.max(1e-6, activeRow.dayHigh - activeRow.dayLow);
  const rangePct =
    activeRow.price != null
      ? Math.max(0, Math.min(100, ((activeRow.price - activeRow.dayLow) / daySpan) * 100))
      : 50;
  const isActiveUp = activeRow.change >= 0;

  return (
    <aside
      aria-label="Right Sidebar"
      className="fixed md:static right-0 top-[42px] bottom-0 md:top-auto md:bottom-auto w-[280px] lg:w-[296px] shrink-0 bg-[#131722] flex flex-col select-none z-30 md:z-20 shadow-2xl md:shadow-none border-l border-[#2A2E39] md:border-l-0"
    >
      {/* Mobile Tab Strip */}
      <div className="flex md:hidden items-center border-b border-[#2A2E39] shrink-0 px-1">
        {(
          [
            ['watchlist', 'Watchlist', List],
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
                ? 'border-[#2962FF] text-[#F0F3FA]'
                : 'border-transparent text-[#A1A7B5] hover:text-[#D1D4DC]'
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
          className="p-1.5 text-[#A1A7B5] hover:text-[#D1D4DC]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* TAB 1: WATCHLIST + SYMBOL DETAILS */}
      {tab === 'watchlist' && (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[#2A2E39] gap-[4px]">
          {/* Top Half: Watchlist */}
          <div className="flex-[1.15] min-h-0 flex flex-col bg-[#131722]">
            <div className="h-9 px-3 flex items-center justify-between border-b border-[#2A2E39]/70 shrink-0">
              <div className="flex items-center gap-1 text-[13px] font-semibold text-[#F0F3FA]">
                <span>Watchlist</span>
                <ChevronDown className="w-3.5 h-3.5 text-[#A1A7B5]" />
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
                  title="Search / Switch Symbol (Ctrl+K)"
                  aria-label="Add symbol"
                  className="w-7 h-7 rounded hover:bg-[#2A2E39] flex items-center justify-center text-[#D1D4DC] hover:text-white transition-colors"
                >
                  <Plus className="w-4 h-4" strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  onClick={() => setActiveModal('data_manager')}
                  title="Real SQLite Market Data Manager"
                  aria-label="Market Database"
                  className="w-7 h-7 rounded hover:bg-[#2A2E39] flex items-center justify-center text-[#D1D4DC] hover:text-white transition-colors"
                >
                  <Database className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  onClick={() => setActiveModal('settings')}
                  title="Watchlist & Chart Settings"
                  aria-label="Watchlist settings"
                  className="w-7 h-7 rounded hover:bg-[#2A2E39] flex items-center justify-center text-[#D1D4DC] hover:text-white transition-colors"
                >
                  <Settings className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              </div>
            </div>

            {isBlindHidden ? (
              <div
                data-testid="watchlist-blind-mask"
                className="flex-1 flex flex-col items-center justify-center text-center px-5 py-6 text-[#A1A7B5]"
              >
                <EyeOff className="w-5 h-5 text-[#F59E0B] mb-2" />
                <div className="text-[12px] font-semibold text-[#F59E0B]">Watchlist Hidden</div>
                <div className="text-[11px] mt-1 leading-relaxed">
                  Blind Mode masks all instruments and prices until you click Reveal.
                </div>
              </div>
            ) : (
              <>
                {/* 4-Column Header */}
                <div className="grid grid-cols-[1fr_68px_50px_52px] gap-1 px-2.5 py-1.5 text-[11px] font-medium text-[#A1A7B5] border-b border-[#2A2E39]/70 shrink-0">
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
                      className="w-full flex items-center gap-1 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#A1A7B5] hover:text-[#D1D4DC] hover:bg-[#1E222D]/60 transition-colors"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="w-3 h-3" />
                      ) : (
                        <ChevronDown className="w-3 h-3" />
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
                            onClick={() => {
                              if (isBlindHidden) {
                                showToast('Blind Mode active — click Reveal to switch symbols');
                                return;
                              }
                              setPaneSymbol(activePane.id, inst.id);
                            }}
                            className={`w-full grid grid-cols-[1fr_68px_50px_52px] items-center gap-1 px-2.5 h-[30px] text-left transition-colors ${
                              isSelected
                                ? 'bg-[#2962FF]/18 text-white'
                                : 'hover:bg-[#1E222D] text-[#D1D4DC]'
                            }`}
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <SymbolBadge symbol={inst.id} size="xs" />
                              <span className="text-[12px] font-semibold truncate">{inst.ticker}</span>
                            </div>
                            {hasData && price != null ? (
                              <>
                                <span className="text-right font-mono text-[11px] tabular-nums text-[#F0F3FA]">
                                  {formatPrice(price, inst.id)}
                                </span>
                                <span
                                  className={`text-right font-mono text-[11px] tabular-nums ${
                                    isUp ? 'text-[#26A69A]' : 'text-[#EF5350]'
                                  }`}
                                >
                                  {chgText}
                                </span>
                                <span
                                  className={`text-right font-mono text-[11px] tabular-nums ${
                                    isUp ? 'text-[#26A69A]' : 'text-[#EF5350]'
                                  }`}
                                >
                                  {isUp ? '+' : ''}
                                  {changePct.toFixed(2)}%
                                </span>
                              </>
                            ) : status === 'real' ? (
                              <span className="col-span-3 text-right font-mono text-[10px] text-[#26A69A]">
                                Synced · click to load
                              </span>
                            ) : (
                              <span className="col-span-3 text-right font-mono text-[10px] text-[#A1A7B5]">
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

          {/* Bottom Half: Symbol Details Card */}
          <div className="flex-[0.95] min-h-0 overflow-y-auto bg-[#131722] p-3 flex flex-col gap-3">
            {isBlindHidden ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center gap-2 p-3">
                <EyeOff className="w-6 h-6 text-[#F59E0B]" />
                <div className="text-xs font-semibold text-[#F59E0B]">Instrument: Hidden</div>
                <p className="text-[11px] text-[#A1A7B5]">
                  Blind Mode masks symbol identity and date metadata until you click Reveal on the Replay bar.
                </p>
              </div>
            ) : (
              <>
                {/* Header Row */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <SymbolBadge symbol={activePane.symbol} size="md" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[14px] font-bold text-[#F0F3FA] truncate">
                          {getDisplayTicker(activePane.symbol, activePane.invertJpyUsd)}
                        </span>
                        <span className="text-[10px] font-medium text-[#A1A7B5]">{activeSpec.exchange}</span>
                      </div>
                      <div className="text-[11px] text-[#A1A7B5] truncate">
                        {activeSpec.displayName} · {activeSpec.assetClass}
                      </div>
                    </div>
                  </div>
                </div>

                <ProvenanceBadge symbol={activePane.symbol} />

                {/* Hero Price + Change */}
                <div>
                  {activeRow.price != null ? (
                    <>
                      <div className="flex items-baseline gap-1.5 flex-wrap">
                        <span className="text-[24px] font-bold font-mono tabular-nums text-[#F0F3FA] leading-none tracking-tight">
                          {formatPrice(activeRow.price, activePane.symbol, activePane.invertJpyUsd)}
                        </span>
                        <span className="text-[11px] font-medium text-[#A1A7B5]">
                          {activePane.symbol === 'USDJPY' && !activePane.invertJpyUsd ? 'JPY' : 'USD'}
                        </span>
                      </div>
                      <div
                        className={`flex items-center gap-2 mt-1 font-mono text-[12px] font-medium tabular-nums ${
                          isActiveUp ? 'text-[#26A69A]' : 'text-[#EF5350]'
                        }`}
                      >
                        <span>
                          {isActiveUp ? '+' : ''}
                          {activeRow.change.toFixed(activeSpec.decimals > 2 ? 4 : 2)}
                        </span>
                        <span>
                          ({isActiveUp ? '+' : ''}
                          {activeRow.changePct.toFixed(2)}%)
                        </span>
                      </div>
                    </>
                  ) : (
                    <div className="text-xs text-[#A1A7B5] py-1">
                      No local dataset loaded. Open Data Manager to sync or import CSV.
                    </div>
                  )}
                </div>

                {/* Session Range Visual Bar */}
                {activeRow.price != null && (
                  <div className="space-y-1.5 pt-1 border-t border-[#2A2E39]/70">
                    <div className="text-[11px] font-semibold text-[#D1D4DC]">Recent Range</div>
                    <div className="flex items-center justify-between font-mono text-[11px] tabular-nums text-[#D1D4DC]">
                      <span>{formatPrice(activeRow.dayLow, activePane.symbol, activePane.invertJpyUsd)}</span>
                      <span>{formatPrice(activeRow.dayHigh, activePane.symbol, activePane.invertJpyUsd)}</span>
                    </div>
                    <div className="relative h-1.5 rounded-full bg-[#2A2E39]">
                      <div
                        style={{ width: `${rangePct}%` }}
                        className="h-full rounded-full bg-[#2962FF]/70"
                      />
                      <span
                        style={{ left: `calc(${rangePct}% - 4px)` }}
                        className="absolute top-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-[#F0F3FA] border border-[#131722]"
                      />
                    </div>
                  </div>
                )}

                {/* Key Contract Specs */}
                <div className="space-y-1.5 pt-1 border-t border-[#2A2E39]/70">
                  <div className="text-[11px] font-semibold text-[#D1D4DC]">Key Specs</div>
                  <div className="grid grid-cols-2 gap-y-1.5 gap-x-2 text-[11px]">
                    <span className="text-[#A1A7B5]">Contract size</span>
                    <span className="text-right font-mono tabular-nums text-[#D1D4DC]">
                      {activeSpec.contractSize.toLocaleString()}
                    </span>
                    <span className="text-[#A1A7B5]">Pip size</span>
                    <span className="text-right font-mono tabular-nums text-[#D1D4DC]">
                      {activeSpec.pipSize}
                    </span>
                    <span className="text-[#A1A7B5]">Spread</span>
                    <span className="text-right font-mono tabular-nums text-[#D1D4DC]">
                      {frictions[activePane.symbol].spreadPips} pips
                    </span>
                    <span className="text-[#A1A7B5]">Commission</span>
                    <span className="text-right font-mono tabular-nums text-[#D1D4DC]">
                      ${frictions[activePane.symbol].commissionPerLot}/lot RT
                    </span>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: OBJECT TREE */}
      {tab === 'object_tree' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="h-9 px-3 flex items-center justify-between border-b border-[#2A2E39]/70 shrink-0">
            <span className="text-[13px] font-semibold text-[#F0F3FA]">Object Tree</span>
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-[#A1A7B5] font-mono">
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
                  className="text-[10px] text-[#EF5350] hover:underline"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-3 text-xs">
            {/* Indicators Layer Group */}
            <div>
              <div className="px-1.5 py-1 text-[11px] font-semibold text-[#A1A7B5] flex items-center justify-between">
                <span>Indicators ({indicators.length})</span>
              </div>
              {indicators.length === 0 ? (
                <div className="px-2 py-2 text-[11px] text-[#A1A7B5]">No active indicators</div>
              ) : (
                <div className="space-y-0.5">
                  {indicators.map((ind) => (
                    <div
                      key={ind.id}
                      className="flex items-center justify-between px-2 py-1.5 rounded hover:bg-[#1E222D] group"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: Object.values(ind.colors)[0] || '#2962FF' }}
                        />
                        <span className="truncate text-[#D1D4DC]">{ind.name}</span>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => toggleIndicatorVisibility(ind.id)}
                          aria-label={`Toggle ${ind.name} visibility`}
                          className="p-1 text-[#A1A7B5] hover:text-[#D1D4DC]"
                        >
                          {ind.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => removeIndicator(ind.id)}
                          aria-label={`Remove ${ind.name}`}
                          className="p-1 text-[#A1A7B5] hover:text-[#EF5350]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="border-t border-[#2A2E39]" />

            {/* Drawings Layer Hierarchy */}
            <div>
              <div className="px-1.5 py-1 text-[11px] font-semibold text-[#A1A7B5]">
                Drawings ({symbolDrawings.length})
              </div>

              {symbolDrawings.length === 0 ? (
                <div className="px-2 py-3 text-[11px] text-[#A1A7B5]">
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
                        className="w-full flex items-center gap-1.5 px-1.5 py-1 text-[11px] font-medium text-[#D1D4DC] hover:bg-[#1E222D] rounded"
                      >
                        {collapsed ? <ChevronRight className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                        <Folder className="w-3.5 h-3.5 text-[#A1A7B5]" />
                        <span className="truncate">{folderName}</span>
                        <span className="ml-auto text-[10px] text-[#A1A7B5]">{list.length}</span>
                      </button>

                      {!collapsed && (
                        <div className="pl-3 mt-0.5 space-y-0.5">
                          {list.map((drw) => {
                            const selected = drw.id === selectedDrawingId;
                            return (
                              <div
                                key={drw.id}
                                className={`flex items-center justify-between px-1.5 py-1 rounded ${
                                  selected ? 'bg-[#2962FF]/20 text-white' : 'hover:bg-[#1E222D] text-[#D1D4DC]'
                                }`}
                              >
                                {renamingId === drw.id ? (
                                  <input
                                    type="text"
                                    autoFocus
                                    value={renameDraft}
                                    onChange={(e) => setRenameDraft(e.target.value)}
                                    onBlur={() => {
                                      if (renameDraft.trim()) updateDrawing(drw.id, { name: renameDraft.trim() });
                                      setRenamingId(null);
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        if (renameDraft.trim()) updateDrawing(drw.id, { name: renameDraft.trim() });
                                        setRenamingId(null);
                                      }
                                    }}
                                    className="flex-1 bg-[#131722] border border-[#2962FF] rounded px-1 py-0.5 text-[11px]"
                                  />
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => selectDrawing(drw.id)}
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
                                    className="p-0.5 text-[#A1A7B5] hover:text-[#D1D4DC]"
                                  >
                                    <ArrowUp className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => reorderDrawing(drw.id, 'down')}
                                    aria-label={`Move ${drw.name} down`}
                                    className="p-0.5 text-[#A1A7B5] hover:text-[#D1D4DC]"
                                  >
                                    <ArrowDown className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRenamingId(drw.id);
                                      setRenameDraft(drw.name);
                                    }}
                                    aria-label={`Rename ${drw.name}`}
                                    className="p-0.5 text-[#A1A7B5] hover:text-[#D1D4DC]"
                                  >
                                    <Pencil className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => updateDrawing(drw.id, { locked: !drw.locked })}
                                    aria-label={`Lock ${drw.name}`}
                                    className="p-0.5 text-[#A1A7B5] hover:text-[#D1D4DC]"
                                  >
                                    {drw.locked ? <Lock className="w-3 h-3 text-[#2962FF]" /> : <Unlock className="w-3 h-3" />}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => updateDrawing(drw.id, { visible: !drw.visible })}
                                    aria-label={`Toggle ${drw.name} visibility`}
                                    className="p-0.5 text-[#A1A7B5] hover:text-[#D1D4DC]"
                                  >
                                    {drw.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => deleteDrawing(drw.id)}
                                    aria-label={`Delete ${drw.name}`}
                                    className="p-0.5 text-[#A1A7B5] hover:text-[#EF5350]"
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

      {/* TAB 3: DATA WINDOW */}
      {tab === 'data_window' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="h-9 px-3 flex items-center justify-between border-b border-[#2A2E39]/70 shrink-0">
            <span className="text-[13px] font-semibold text-[#F0F3FA]">Data Window</span>
            <span className="text-[11px] font-mono text-[#A1A7B5]">
              {isBlindHidden ? 'HIDDEN' : activeSpec.ticker} · {activePane.timeframe}
            </span>
          </div>
          <div className="flex-1 overflow-y-auto p-3 text-xs space-y-3">
            <div>
              <div className="text-[11px] font-semibold text-[#A1A7B5] mb-1.5">
                Crosshair OHLCV Readout
              </div>
              {crosshair.candle ? (
                <div className="space-y-1.5 font-mono text-[11px] tabular-nums">
                  {!isBlindHidden && (
                    <div className="flex justify-between">
                      <span className="text-[#A1A7B5]">Time</span>
                      <span className="text-[#D1D4DC]">
                        {formatTimestampInTz(crosshair.candle.time, timezone)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-[#A1A7B5]">Open</span>
                    <span className="text-[#D1D4DC]">
                      {formatPrice(crosshair.candle.open, activePane.symbol, activePane.invertJpyUsd)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#A1A7B5]">High</span>
                    <span className="text-[#26A69A]">
                      {formatPrice(crosshair.candle.high, activePane.symbol, activePane.invertJpyUsd)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#A1A7B5]">Low</span>
                    <span className="text-[#EF5350]">
                      {formatPrice(crosshair.candle.low, activePane.symbol, activePane.invertJpyUsd)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#A1A7B5]">Close</span>
                    <span className="text-[#D1D4DC]">
                      {formatPrice(crosshair.candle.close, activePane.symbol, activePane.invertJpyUsd)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#A1A7B5]">Volume</span>
                    <span className="text-[#D1D4DC]">
                      {crosshair.candle.volume.toLocaleString()}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="text-[11px] text-[#A1A7B5]">
                  Hover over any candle on the chart to inspect exact OHLCV values.
                </div>
              )}
            </div>

            <div className="border-t border-[#2A2E39] pt-2">
              <div className="text-[11px] font-semibold text-[#A1A7B5] mb-1.5">Active Indicators</div>
              <div className="space-y-1 text-[11px]">
                {indicators
                  .filter((i) => i.visible)
                  .map((i) => (
                    <div key={i.id} className="flex justify-between">
                      <span className="text-[#A1A7B5]">{i.name}</span>
                      <span className="font-mono text-[#D1D4DC]">
                        {Object.values(i.params).join(', ')}
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
};
