import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Code2,
  Download,
  Play,
  Sliders,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { INSTRUMENTS, formatPrice } from '../data/instruments';
import { getChartCandles } from '../data/historicalGenerator';
import { formatTimestampInTz } from '../chart/transforms';
import { getPositionUnrealized } from '../backtest/broker';
import { computePerformanceAnalytics, EquityPoint } from '../backtest/analytics';
import {
  OptimizationRow,
  optimizeStrategyParams,
  runAutomatedStrategy,
} from '../backtest/strategyRunner';
import { useTradingStore } from '../store/useTradingStore';

const JOURNAL_PRESET_TAGS = ['A+ Setup', 'HTF Aligned', 'Liquidity Sweep', 'OB Retest', 'FOMO', 'Early Exit'];

const EquityChartSvg: React.FC<{ curve: EquityPoint[]; startingBalance: number }> = ({
  curve,
  startingBalance,
}) => {
  if (curve.length < 2) {
    return (
      <div className="h-36 flex items-center justify-center text-xs text-[#787B86] border border-[#2A2E39] rounded bg-[#131722]">
        Execute trades or run a strategy to plot your equity curve and drawdown.
      </div>
    );
  }

  const W = 640;
  const H = 148;
  const pad = 12;
  const equities = curve.map((p) => p.equity);
  const minEq = Math.min(startingBalance, ...equities);
  const maxEq = Math.max(startingBalance, ...equities);
  const span = Math.max(1, maxEq - minEq);
  const maxDd = Math.max(1, ...curve.map((p) => p.drawdownPct));

  const xAt = (i: number) => pad + (i / (curve.length - 1)) * (W - pad * 2);
  const yAt = (eq: number) => H - pad - ((eq - minEq) / span) * (H - pad * 2);
  const baseY = yAt(startingBalance);

  const eqLine = curve.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(p.equity).toFixed(1)}`).join(' ');
  const eqArea = `${eqLine} L ${xAt(curve.length - 1).toFixed(1)} ${H - pad} L ${xAt(0).toFixed(1)} ${H - pad} Z`;

  const ddLine = curve
    .map((p, i) => {
      const y = pad + (p.drawdownPct / maxDd) * 28;
      return `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');
  const ddArea = `M ${xAt(0).toFixed(1)} ${pad} ${ddLine.slice(1)} L ${xAt(curve.length - 1).toFixed(1)} ${pad} Z`;

  const finalEq = curve[curve.length - 1].equity;
  const isProfit = finalEq >= startingBalance;

  return (
    <div className="border border-[#2A2E39] rounded bg-[#131722] p-2">
      <div className="flex items-center justify-between text-[11px] mb-1">
        <span className="text-[#787B86] font-medium">Equity Curve & Drawdown Overlay</span>
        <span className={`font-mono font-semibold tabular-nums ${isProfit ? 'text-[#26A69A]' : 'text-[#EF5350]'}`}>
          ${finalEq.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-32 block">
        <line
          x1={pad}
          y1={baseY}
          x2={W - pad}
          y2={baseY}
          stroke="#2A2E39"
          strokeDasharray="4 4"
          strokeWidth="1"
        />
        <path d={ddArea} fill="rgba(239, 83, 80, 0.18)" />
        <path d={eqArea} fill={isProfit ? 'rgba(38, 166, 154, 0.16)' : 'rgba(239, 83, 80, 0.14)'} />
        <path
          d={eqLine}
          fill="none"
          stroke={isProfit ? '#26A69A' : '#EF5350'}
          strokeWidth="2"
        />
      </svg>
    </div>
  );
};

export const BottomDrawer: React.FC = () => {
  const open = useTradingStore((s) => s.bottomDrawerOpen);
  const tab = useTradingStore((s) => s.bottomDrawerTab);
  const height = useTradingStore((s) => s.bottomDrawerHeight);
  const balance = useTradingStore((s) => s.balance);
  const startingBalance = useTradingStore((s) => s.startingBalance);
  const positions = useTradingStore((s) => s.positions);
  const pendingOrders = useTradingStore((s) => s.pendingOrders);
  const closedTrades = useTradingStore((s) => s.closedTrades);
  const strategies = useTradingStore((s) => s.strategies);
  const activeStrategyResult = useTradingStore((s) => s.activeStrategyResult);
  const panes = useTradingStore((s) => s.panes);
  const activePaneId = useTradingStore((s) => s.activePaneId);
  const replayActive = useTradingStore((s) => s.replayActive);
  const replayTimestamp = useTradingStore((s) => s.replayTimestamp);
  const customDatasets = useTradingStore((s) => s.customDatasets);
  const liveTicks = useTradingStore((s) => s.liveTicks);
  const liveStreamEnabled = useTradingStore((s) => s.liveStreamEnabled);
  const frictions = useTradingStore((s) => s.frictions);
  const timezone = useTradingStore((s) => s.chartSettings.timezone);

  const setBottomDrawerOpen = useTradingStore((s) => s.setBottomDrawerOpen);
  const setBottomDrawerTab = useTradingStore((s) => s.setBottomDrawerTab);
  const setBottomDrawerHeight = useTradingStore((s) => s.setBottomDrawerHeight);
  const movePositionToBreakeven = useTradingStore((s) => s.movePositionToBreakeven);
  const closePosition = useTradingStore((s) => s.closePosition);
  const reversePosition = useTradingStore((s) => s.reversePosition);
  const flattenAllPositions = useTradingStore((s) => s.flattenAllPositions);
  const cancelPendingOrder = useTradingStore((s) => s.cancelPendingOrder);
  const updateTradeJournal = useTradingStore((s) => s.updateTradeJournal);
  const saveStrategy = useTradingStore((s) => s.saveStrategy);
  const setActiveStrategyResult = useTradingStore((s) => s.setActiveStrategyResult);
  const resetAccount = useTradingStore((s) => s.resetAccount);
  const showToast = useTradingStore((s) => s.showToast);

  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];

  // Strategy Tester Local Editor State
  const [selectedStratId, setSelectedStratId] = useState(strategies[0]?.id || 'ema_atr_trailing');
  const activeStrategy = strategies.find((s) => s.id === selectedStratId) ?? strategies[0];
  const [codeDraft, setCodeDraft] = useState(activeStrategy?.code || '');
  const [paramValues, setParamValues] = useState<Record<string, number>>(() => {
    const map: Record<string, number> = {};
    for (const p of activeStrategy?.params || []) map[p.key] = p.value;
    return map;
  });
  const [strategyError, setStrategyError] = useState<string | null>(null);
  const [optRows, setOptRows] = useState<OptimizationRow[]>([]);
  const [previewImg, setPreviewImg] = useState<string | null>(null);

  const handleSelectStrategy = (id: string) => {
    setSelectedStratId(id);
    const s = strategies.find((x) => x.id === id);
    if (s) {
      setCodeDraft(s.code);
      const map: Record<string, number> = {};
      for (const p of s.params) map[p.key] = p.value;
      setParamValues(map);
      setStrategyError(null);
      setOptRows([]);
    }
  };

  // Current prices for unrealized P&L
  const currentPriceMap = useMemo(() => {
    const out: Record<string, number> = {};
    for (const pos of positions) {
      if (out[pos.symbol] != null) continue;
      if (!replayActive && liveStreamEnabled && liveTicks[pos.symbol]) {
        out[pos.symbol] = liveTicks[pos.symbol]!.price;
      } else {
        const c = getChartCandles(
          pos.symbol,
          '15m',
          replayActive ? replayTimestamp : null,
          customDatasets[pos.symbol]
        );
        out[pos.symbol] = c[c.length - 1]?.close ?? INSTRUMENTS[pos.symbol].basePrice;
      }
    }
    return out;
  }, [positions, replayActive, replayTimestamp, customDatasets, liveTicks, liveStreamEnabled]);

  const totalUnrealized = useMemo(() => {
    return positions.reduce((acc, p) => {
      const px = currentPriceMap[p.symbol] ?? p.entryPrice;
      return acc + getPositionUnrealized(p, px).pnlUsd;
    }, 0);
  }, [positions, currentPriceMap]);

  const equity = balance + totalUnrealized;
  const analytics = useMemo(
    () => computePerformanceAnalytics(closedTrades, startingBalance),
    [closedTrades, startingBalance]
  );

  const strategyAnalytics = useMemo(
    () =>
      activeStrategyResult
        ? computePerformanceAnalytics(activeStrategyResult.trades, startingBalance)
        : null,
    [activeStrategyResult, startingBalance]
  );

  const handleRunStrategy = (overrideParams?: Record<string, number>) => {
    if (!activeStrategy) return;
    const mergedParams = { ...paramValues, ...overrideParams };
    const updatedStrat = {
      ...activeStrategy,
      code: codeDraft,
      params: activeStrategy.params.map((p) => ({
        ...p,
        value: mergedParams[p.key] ?? p.value,
      })),
    };
    saveStrategy(updatedStrat);

    const candles = getChartCandles(
      activePane.symbol,
      activePane.timeframe,
      replayActive ? replayTimestamp : null,
      customDatasets[activePane.symbol]
    );
    const { result, error } = runAutomatedStrategy({
      strategy: updatedStrat,
      symbol: activePane.symbol,
      timeframe: activePane.timeframe,
      candles,
      startingBalance,
      friction: frictions[activePane.symbol],
    });
    if (error) {
      setStrategyError(error);
    } else {
      setStrategyError(null);
      setActiveStrategyResult(result);
      showToast(
        `Strategy complete: ${result.trades.length} trades on ${INSTRUMENTS[activePane.symbol].ticker} (${activePane.timeframe})`
      );
    }
  };

  const handleOptimize = () => {
    if (!activeStrategy) return;
    const updatedStrat = {
      ...activeStrategy,
      code: codeDraft,
      params: activeStrategy.params.map((p) => ({
        ...p,
        value: paramValues[p.key] ?? p.value,
      })),
    };
    const candles = getChartCandles(
      activePane.symbol,
      activePane.timeframe,
      replayActive ? replayTimestamp : null,
      customDatasets[activePane.symbol]
    );
    const rows = optimizeStrategyParams({
      strategy: updatedStrat,
      symbol: activePane.symbol,
      timeframe: activePane.timeframe,
      candles,
      startingBalance,
      friction: frictions[activePane.symbol],
    });
    setOptRows(rows);
    showToast(`Evaluated ${rows.length} parameter combinations`);
  };

  const handleExportJournalCsv = () => {
    const header = 'id,symbol,side,timeframe,entryTime,exitTime,entryPrice,exitPrice,lots,pnlUsd,rMultiple,session,tags,notes';
    const rows = closedTrades.map((t) =>
      [
        t.id,
        t.symbol,
        t.side,
        t.timeframe,
        new Date(t.entryTime * 1000).toISOString(),
        new Date(t.exitTime * 1000).toISOString(),
        t.entryPrice,
        t.exitPrice,
        t.lots,
        t.pnlUsd,
        t.rMultiple,
        t.session,
        `"${t.tags.join('|')}"`,
        `"${t.notes.replace(/"/g, '""')}"`,
      ].join(',')
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `quantreplay_journal_${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Drag handle to resize drawer height
  const startResize = (e: React.PointerEvent) => {
    const startY = e.clientY;
    const startH = height;
    const onMove = (ev: PointerEvent) => {
      setBottomDrawerHeight(startH + (startY - ev.clientY));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <section
      data-testid="bottom-drawer"
      aria-label="Trading and Analytics Drawer"
      style={{ height: open ? height : 36 }}
      className="shrink-0 bg-[#131722] flex flex-col select-none z-20"
    >
      {/* Top Resize Handle */}
      {open && (
        <div
          onPointerDown={startResize}
          className="h-1 cursor-ns-resize hover:bg-[#2962FF]/60 transition-colors shrink-0"
        />
      )}

      {/* Drawer Tab Header Bar */}
      <div className="h-[36px] shrink-0 flex items-center justify-between px-2 sm:px-3 border-b border-[#2A2E39]/70">
        <div className="flex items-center gap-0.5 sm:gap-1 overflow-x-auto no-scrollbar">
          {(
            [
              ['positions', `Trading Panel (${positions.length + pendingOrders.length})`, `Trade (${positions.length + pendingOrders.length})`, TrendingUp],
              ['journal', `Trade Journal (${closedTrades.length})`, `Journal (${closedTrades.length})`, BookOpen],
              ['analytics', 'Performance', 'Stats', BarChart3],
              ['strategy', 'Strategy Tester', 'Strategy', Code2],
            ] as const
          ).map(([id, fullLabel, shortLabel, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setBottomDrawerTab(id)}
              className={`flex items-center gap-1.5 px-2.5 h-[36px] text-[12px] font-medium border-b-2 whitespace-nowrap transition-colors ${
                open && tab === id
                  ? 'border-[#2962FF] text-[#F0F3FA]'
                  : 'border-transparent text-[#787B86] hover:text-[#D1D4DC]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">{fullLabel}</span>
              <span className="sm:hidden">{shortLabel}</span>
            </button>
          ))}
        </div>

        {/* Account Summary Strip + Collapse Toggle */}
        <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums shrink-0">
          <div className="hidden md:flex items-center gap-3">
            <span className="text-[#787B86]">
              Bal <strong className="text-[#D1D4DC]">${balance.toFixed(2)}</strong>
            </span>
            <span className="text-[#787B86]">
              Eq{' '}
              <strong className={equity >= startingBalance ? 'text-[#26A69A]' : 'text-[#EF5350]'}>
                ${equity.toFixed(2)}
              </strong>
            </span>
            <span className="text-[#787B86]">
              Open P&amp;L{' '}
              <strong className={totalUnrealized >= 0 ? 'text-[#26A69A]' : 'text-[#EF5350]'}>
                {totalUnrealized >= 0 ? '+' : ''}${totalUnrealized.toFixed(2)}
              </strong>
            </span>
          </div>
          <button
            type="button"
            onClick={() => setBottomDrawerOpen(!open)}
            aria-label={open ? 'Collapse Bottom Drawer' : 'Expand Bottom Drawer'}
            className="p-1 rounded hover:bg-[#2A2E39] text-[#787B86] hover:text-[#D1D4DC]"
          >
            {open ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Drawer Content */}
      {open && (
        <div className="flex-1 min-h-0 overflow-y-auto p-3 text-xs">
          {/* TAB 1: OPEN POSITIONS & PENDING ORDERS */}
          {tab === 'positions' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#D1D4DC]">
                  Open Positions ({positions.length})
                </span>
                <div className="flex items-center gap-2">
                  {positions.length > 0 && (
                    <button
                      type="button"
                      onClick={flattenAllPositions}
                      className="px-2 py-1 rounded bg-[#EF5350]/15 text-[#EF5350] hover:bg-[#EF5350] hover:text-white text-[11px] font-medium"
                    >
                      Flatten All
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={resetAccount}
                    className="px-2 py-1 rounded bg-[#2A2E39] text-[#D1D4DC] hover:bg-[#363A45] text-[11px]"
                  >
                    Reset Account
                  </button>
                </div>
              </div>

              {positions.length === 0 ? (
                <div className="py-5 text-center text-[#787B86] border border-[#2A2E39] rounded bg-[#131722]/50">
                  No open positions. Click <strong className="text-[#D1D4DC]">Trade</strong> in the top bar or press <kbd className="font-mono px-1 bg-[#2A2E39] rounded">B</kbd> / <kbd className="font-mono px-1 bg-[#2A2E39] rounded">S</kbd> to execute an order.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse font-mono text-[11px] tabular-nums">
                    <thead>
                      <tr className="text-[#787B86] border-b border-[#2A2E39]">
                        <th className="py-1.5 pr-3">Symbol</th>
                        <th className="py-1.5 pr-3">Side</th>
                        <th className="py-1.5 pr-3 text-right">Lots</th>
                        <th className="py-1.5 pr-3 text-right">Entry</th>
                        <th className="py-1.5 pr-3 text-right">Current</th>
                        <th className="py-1.5 pr-3 text-right">SL</th>
                        <th className="py-1.5 pr-3 text-right">TP</th>
                        <th className="py-1.5 pr-3 text-right">Unrealized</th>
                        <th className="py-1.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#2A2E39]/60">
                      {positions.map((pos) => {
                        const px = currentPriceMap[pos.symbol] ?? pos.entryPrice;
                        const { pnlUsd, rMultiple } = getPositionUnrealized(pos, px);
                        return (
                          <tr key={pos.id} className="hover:bg-[#2A2E39]/30">
                            <td className="py-1.5 pr-3 font-sans font-semibold text-[#D1D4DC]">
                              {INSTRUMENTS[pos.symbol].ticker}
                            </td>
                            <td
                              className={`py-1.5 pr-3 font-semibold uppercase ${
                                pos.side === 'buy' ? 'text-[#26A69A]' : 'text-[#EF5350]'
                              }`}
                            >
                              {pos.side}
                            </td>
                            <td className="py-1.5 pr-3 text-right">{pos.lots.toFixed(2)}</td>
                            <td className="py-1.5 pr-3 text-right">
                              {formatPrice(pos.entryPrice, pos.symbol)}
                            </td>
                            <td className="py-1.5 pr-3 text-right">
                              {formatPrice(px, pos.symbol)}
                            </td>
                            <td className="py-1.5 pr-3 text-right text-[#EF5350]">
                              {pos.stopLoss != null ? formatPrice(pos.stopLoss, pos.symbol) : '—'}
                            </td>
                            <td className="py-1.5 pr-3 text-right text-[#26A69A]">
                              {pos.takeProfit != null ? formatPrice(pos.takeProfit, pos.symbol) : '—'}
                            </td>
                            <td
                              className={`py-1.5 pr-3 text-right font-semibold ${
                                pnlUsd >= 0 ? 'text-[#26A69A]' : 'text-[#EF5350]'
                              }`}
                            >
                              {pnlUsd >= 0 ? '+' : ''}${pnlUsd.toFixed(2)} ({rMultiple >= 0 ? '+' : ''}
                              {rMultiple}R)
                            </td>
                            <td className="py-1.5 text-right space-x-1 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => movePositionToBreakeven(pos.id)}
                                className="px-1.5 py-0.5 rounded bg-[#2A2E39] hover:bg-[#363A45] text-[#D1D4DC]"
                              >
                                BE
                              </button>
                              <button
                                type="button"
                                onClick={() => closePosition(pos.id, 0.25)}
                                className="px-1.5 py-0.5 rounded bg-[#2A2E39] hover:bg-[#363A45] text-[#D1D4DC]"
                              >
                                25%
                              </button>
                              <button
                                type="button"
                                onClick={() => closePosition(pos.id, 0.5)}
                                className="px-1.5 py-0.5 rounded bg-[#2A2E39] hover:bg-[#363A45] text-[#D1D4DC]"
                              >
                                50%
                              </button>
                              <button
                                type="button"
                                onClick={() => reversePosition(pos.id)}
                                className="px-1.5 py-0.5 rounded bg-[#2A2E39] hover:bg-[#363A45] text-[#D1D4DC]"
                              >
                                Rev
                              </button>
                              <button
                                type="button"
                                onClick={() => closePosition(pos.id, 1)}
                                className="px-1.5 py-0.5 rounded bg-[#EF5350]/20 text-[#EF5350] hover:bg-[#EF5350] hover:text-white"
                              >
                                Close
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {pendingOrders.length > 0 && (
                <div className="pt-2">
                  <div className="font-semibold text-[#D1D4DC] mb-1.5">
                    Pending Orders ({pendingOrders.length})
                  </div>
                  <table className="w-full text-left border-collapse font-mono text-[11px] tabular-nums">
                    <thead>
                      <tr className="text-[#787B86] border-b border-[#2A2E39]">
                        <th className="py-1">Symbol</th>
                        <th className="py-1">Type</th>
                        <th className="py-1 text-right">Lots</th>
                        <th className="py-1 text-right">Trigger</th>
                        <th className="py-1 text-right">SL</th>
                        <th className="py-1 text-right">TP</th>
                        <th className="py-1 text-right">Cancel</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#2A2E39]/60">
                      {pendingOrders.map((o) => (
                        <tr key={o.id}>
                          <td className="py-1.5 font-sans text-[#D1D4DC]">{INSTRUMENTS[o.symbol].ticker}</td>
                          <td className="py-1.5 uppercase text-[#FBC02D]">
                            {o.side} {o.type}
                          </td>
                          <td className="py-1.5 text-right">{o.lots.toFixed(2)}</td>
                          <td className="py-1.5 text-right">{formatPrice(o.entryPrice, o.symbol)}</td>
                          <td className="py-1.5 text-right text-[#EF5350]">
                            {o.stopLoss != null ? formatPrice(o.stopLoss, o.symbol) : '—'}
                          </td>
                          <td className="py-1.5 text-right text-[#26A69A]">
                            {o.takeProfit != null ? formatPrice(o.takeProfit, o.symbol) : '—'}
                          </td>
                          <td className="py-1.5 text-right">
                            <button
                              type="button"
                              onClick={() => cancelPendingOrder(o.id)}
                              className="px-1.5 py-0.5 rounded text-[#EF5350] hover:bg-[#EF5350]/20"
                            >
                              Cancel
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: TRADE HISTORY & JOURNAL */}
          {tab === 'journal' && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#D1D4DC]">
                  Closed Trades & Execution Journal ({closedTrades.length})
                </span>
                <button
                  type="button"
                  onClick={handleExportJournalCsv}
                  disabled={closedTrades.length === 0}
                  className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#2A2E39] hover:bg-[#363A45] text-[#D1D4DC] text-[11px] disabled:opacity-40"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export CSV</span>
                </button>
              </div>

              {closedTrades.length === 0 ? (
                <div className="py-6 text-center text-[#787B86] border border-[#2A2E39] rounded bg-[#131722]/50">
                  No closed trades recorded yet. Closed manual & replay trades appear here with editable tags, notes, and screenshots.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead>
                      <tr className="text-[#787B86] border-b border-[#2A2E39]">
                        <th className="py-1.5 pr-2">Time</th>
                        <th className="py-1.5 pr-2">Symbol / TF</th>
                        <th className="py-1.5 pr-2">Side</th>
                        <th className="py-1.5 pr-2 text-right">Entry → Exit</th>
                        <th className="py-1.5 pr-2 text-right">R / P&amp;L</th>
                        <th className="py-1.5 pr-2">Tags</th>
                        <th className="py-1.5 pr-2">Journal Notes</th>
                        <th className="py-1.5">Snap</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#2A2E39]/60">
                      {closedTrades.map((t) => (
                        <tr key={t.id} className="hover:bg-[#2A2E39]/30 align-top">
                          <td className="py-1.5 pr-2 font-mono text-[10px] text-[#787B86] whitespace-nowrap">
                            {formatTimestampInTz(t.entryTime, timezone)}
                          </td>
                          <td className="py-1.5 pr-2 whitespace-nowrap">
                            <span className="font-semibold text-[#D1D4DC]">
                              {INSTRUMENTS[t.symbol].ticker}
                            </span>{' '}
                            <span className="text-[#787B86] font-mono">{t.timeframe}</span>
                          </td>
                          <td
                            className={`py-1.5 pr-2 font-mono font-semibold uppercase ${
                              t.side === 'buy' ? 'text-[#26A69A]' : 'text-[#EF5350]'
                            }`}
                          >
                            {t.side}
                          </td>
                          <td className="py-1.5 pr-2 font-mono text-right tabular-nums whitespace-nowrap">
                            {formatPrice(t.entryPrice, t.symbol)} → {formatPrice(t.exitPrice, t.symbol)}
                          </td>
                          <td
                            className={`py-1.5 pr-2 font-mono text-right tabular-nums font-semibold whitespace-nowrap ${
                              t.pnlUsd >= 0 ? 'text-[#26A69A]' : 'text-[#EF5350]'
                            }`}
                          >
                            {t.rMultiple >= 0 ? '+' : ''}
                            {t.rMultiple}R · {t.pnlUsd >= 0 ? '+' : ''}${t.pnlUsd.toFixed(2)}
                          </td>
                          <td className="py-1.5 pr-2">
                            <select
                              aria-label={`Add tag for trade ${t.id}`}
                              value=""
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val && !t.tags.includes(val)) {
                                  updateTradeJournal(t.id, { tags: [...t.tags, val] });
                                }
                              }}
                              className="bg-[#131722] border border-[#2A2E39] rounded px-1 py-0.5 text-[10px] text-[#D1D4DC]"
                            >
                              <option value="">+ Tag ({t.tags.join(', ') || 'None'})</option>
                              {JOURNAL_PRESET_TAGS.map((tg) => (
                                <option key={tg} value={tg}>
                                  {tg}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-1.5 pr-2 min-w-[160px]">
                            <input
                              type="text"
                              value={t.notes}
                              placeholder="Add execution review note..."
                              onChange={(e) => updateTradeJournal(t.id, { notes: e.target.value })}
                              className="w-full bg-[#131722] border border-[#2A2E39] rounded px-1.5 py-0.5 text-[11px] text-[#D1D4DC]"
                            />
                          </td>
                          <td className="py-1.5">
                            {t.entryScreenshot ? (
                              <button
                                type="button"
                                onClick={() => setPreviewImg(t.entryScreenshot!)}
                                className="text-[#2962FF] hover:underline text-[10px]"
                              >
                                View
                              </button>
                            ) : (
                              <span className="text-[#787B86] text-[10px]">—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: PERFORMANCE SUMMARY */}
          {tab === 'analytics' && (
            <div className="space-y-3">
              {/* Top KPI Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2">
                {[
                  {
                    label: 'Net Profit',
                    value: `${analytics.netProfitUsd >= 0 ? '+' : ''}$${analytics.netProfitUsd.toFixed(2)} (${analytics.netProfitPct >= 0 ? '+' : ''}${analytics.netProfitPct}%)`,
                    color: analytics.netProfitUsd >= 0 ? 'text-[#26A69A]' : 'text-[#EF5350]',
                  },
                  {
                    label: 'Win Rate',
                    value: `${analytics.winRatePct}% (${analytics.wins}W / ${analytics.losses}L)`,
                    color: 'text-[#D1D4DC]',
                  },
                  {
                    label: 'Profit Factor',
                    value: analytics.profitFactor.toFixed(2),
                    color: analytics.profitFactor >= 1.5 ? 'text-[#26A69A]' : 'text-[#D1D4DC]',
                  },
                  {
                    label: 'Expectancy',
                    value: `${analytics.expectancyR >= 0 ? '+' : ''}${analytics.expectancyR}R / $${analytics.expectancyUsd}`,
                    color: analytics.expectancyUsd >= 0 ? 'text-[#26A69A]' : 'text-[#EF5350]',
                  },
                  {
                    label: 'Max Drawdown',
                    value: `-$${analytics.maxDrawdownUsd.toFixed(2)} (-${analytics.maxDrawdownPct}%)`,
                    color: 'text-[#EF5350]',
                  },
                  {
                    label: 'Sharpe / Avg R:R',
                    value: `${analytics.sharpeRatio} / 1:${analytics.avgRR}`,
                    color: 'text-[#D1D4DC]',
                  },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    className="bg-[#131722] border border-[#2A2E39] rounded p-2"
                  >
                    <div className="text-[10px] text-[#787B86]">{kpi.label}</div>
                    <div className={`font-mono text-xs font-semibold tabular-nums mt-0.5 ${kpi.color}`}>
                      {kpi.value}
                    </div>
                  </div>
                ))}
              </div>

              {/* Secondary KPIs */}
              <div className="flex flex-wrap gap-x-6 gap-y-1 text-[11px] font-mono text-[#787B86] tabular-nums px-1">
                <span>
                  Avg Win: <strong className="text-[#26A69A]">${analytics.avgWinUsd.toFixed(2)}</strong>
                </span>
                <span>
                  Avg Loss: <strong className="text-[#EF5350]">-${analytics.avgLossUsd.toFixed(2)}</strong>
                </span>
                <span>
                  Max Win Streak: <strong className="text-[#D1D4DC]">{analytics.longestWinStreak}</strong>
                </span>
                <span>
                  Max Loss Streak: <strong className="text-[#D1D4DC]">{analytics.longestLossStreak}</strong>
                </span>
              </div>

              {/* Equity Curve + Drawdown */}
              <EquityChartSvg curve={analytics.equityCurve} startingBalance={startingBalance} />

              {/* Multi-Dimensional Breakdowns */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2">
                {(
                  [
                    ['By Symbol', analytics.bySymbol],
                    ['By Timeframe', analytics.byTimeframe],
                    ['By Day of Week', analytics.byDayOfWeek],
                    ['By Trading Session', analytics.bySession],
                  ] as const
                ).map(([title, rows]) => (
                  <div key={title} className="bg-[#131722] border border-[#2A2E39] rounded p-2">
                    <div className="text-[11px] font-semibold text-[#D1D4DC] mb-1.5">{title}</div>
                    {rows.length === 0 ? (
                      <div className="text-[10px] text-[#787B86]">No data yet</div>
                    ) : (
                      <div className="space-y-1 font-mono text-[10px] tabular-nums">
                        {rows.map((r) => (
                          <div key={r.key} className="flex items-center justify-between">
                            <span className="text-[#D1D4DC] truncate max-w-[90px]">{r.key}</span>
                            <span className="text-[#787B86]">{r.trades}t · {r.winRate}%</span>
                            <span className={r.netPnlUsd >= 0 ? 'text-[#26A69A]' : 'text-[#EF5350]'}>
                              {r.netPnlUsd >= 0 ? '+' : ''}${r.netPnlUsd.toFixed(0)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 4: AUTOMATED STRATEGY TESTER */}
          {tab === 'strategy' && (
            <div className="grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-3">
              {/* Left: Template Selector, Params, Code Editor */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Strategy Template"
                    value={selectedStratId}
                    onChange={(e) => handleSelectStrategy(e.target.value)}
                    className="flex-1 min-w-[200px] bg-[#131722] border border-[#2A2E39] rounded px-2 py-1.5 text-xs text-[#D1D4DC]"
                  >
                    {strategies.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => handleRunStrategy()}
                    className="flex items-center gap-1 px-3 py-1.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white font-semibold text-xs whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Run Backtest</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleOptimize}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#2A2E39] hover:bg-[#363A45] text-[#D1D4DC] text-xs whitespace-nowrap"
                  >
                    <Sliders className="w-3.5 h-3.5" />
                    <span>Optimize</span>
                  </button>
                  {activeStrategyResult && (
                    <button
                      type="button"
                      onClick={() => setActiveStrategyResult(null)}
                      title="Clear Strategy Markers from Chart"
                      aria-label="Clear Strategy Markers"
                      className="p-1.5 rounded bg-[#2A2E39] hover:text-[#EF5350] text-[#787B86]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Configurable Strategy Parameters */}
                {activeStrategy && (
                  <div className="flex flex-wrap gap-2">
                    {activeStrategy.params.map((p) => (
                      <label
                        key={p.key}
                        className="flex items-center gap-1.5 bg-[#131722] border border-[#2A2E39] rounded px-2 py-1 text-[11px]"
                      >
                        <span className="text-[#787B86]">{p.label}</span>
                        <input
                          type="number"
                          min={p.min}
                          max={p.max}
                          step={p.step}
                          value={paramValues[p.key] ?? p.value}
                          onChange={(e) =>
                            setParamValues((prev) => ({ ...prev, [p.key]: Number(e.target.value) }))
                          }
                          className="w-14 bg-transparent text-right font-mono text-[#D1D4DC] focus:outline-none"
                        />
                      </label>
                    ))}
                  </div>
                )}

                {/* Code Editor */}
                <textarea
                  aria-label="Strategy Code Editor"
                  value={codeDraft}
                  onChange={(e) => setCodeDraft(e.target.value)}
                  spellCheck={false}
                  rows={8}
                  className="w-full bg-[#131722] border border-[#2A2E39] rounded p-2.5 font-mono text-[11px] leading-relaxed text-[#D1D4DC] focus:outline-none focus:border-[#2962FF]"
                />
                {strategyError && (
                  <div className="text-[11px] text-[#EF5350] bg-[#EF5350]/10 border border-[#EF5350]/30 rounded px-2 py-1 font-mono">
                    {strategyError}
                  </div>
                )}
              </div>

              {/* Right: Backtest Results, Optimizer Table, & Trade List */}
              <div className="space-y-2">
                {strategyAnalytics && activeStrategyResult ? (
                  <>
                    <div className="grid grid-cols-4 gap-1.5 font-mono text-[11px] tabular-nums">
                      <div className="bg-[#131722] border border-[#2A2E39] rounded p-1.5">
                        <div className="text-[10px] text-[#787B86] font-sans">Net Profit</div>
                        <div
                          className={`font-semibold ${
                            strategyAnalytics.netProfitUsd >= 0 ? 'text-[#26A69A]' : 'text-[#EF5350]'
                          }`}
                        >
                          {strategyAnalytics.netProfitUsd >= 0 ? '+' : ''}$
                          {strategyAnalytics.netProfitUsd.toFixed(0)}
                        </div>
                      </div>
                      <div className="bg-[#131722] border border-[#2A2E39] rounded p-1.5">
                        <div className="text-[10px] text-[#787B86] font-sans">Win Rate</div>
                        <div className="font-semibold text-[#D1D4DC]">
                          {strategyAnalytics.winRatePct}% ({strategyAnalytics.totalTrades})
                        </div>
                      </div>
                      <div className="bg-[#131722] border border-[#2A2E39] rounded p-1.5">
                        <div className="text-[10px] text-[#787B86] font-sans">Profit Factor</div>
                        <div className="font-semibold text-[#D1D4DC]">
                          {strategyAnalytics.profitFactor}
                        </div>
                      </div>
                      <div className="bg-[#131722] border border-[#2A2E39] rounded p-1.5">
                        <div className="text-[10px] text-[#787B86] font-sans">Max DD</div>
                        <div className="font-semibold text-[#EF5350]">
                          -{strategyAnalytics.maxDrawdownPct}%
                        </div>
                      </div>
                    </div>

                    <EquityChartSvg
                      curve={strategyAnalytics.equityCurve}
                      startingBalance={startingBalance}
                    />

                    {/* Strategy Trade List */}
                    <div className="max-h-36 overflow-y-auto border border-[#2A2E39] rounded bg-[#131722]">
                      <table className="w-full text-left font-mono text-[10px] tabular-nums">
                        <thead className="sticky top-0 bg-[#1E222D] text-[#787B86]">
                          <tr>
                            <th className="px-2 py-1">#</th>
                            <th className="px-2 py-1">Side</th>
                            <th className="px-2 py-1 text-right">Entry</th>
                            <th className="px-2 py-1 text-right">Exit</th>
                            <th className="px-2 py-1 text-right">Reason</th>
                            <th className="px-2 py-1 text-right">P&amp;L</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#2A2E39]/50">
                          {activeStrategyResult.trades.map((tr, i) => (
                            <tr key={tr.id}>
                              <td className="px-2 py-1 text-[#787B86]">{i + 1}</td>
                              <td
                                className={`px-2 py-1 uppercase font-semibold ${
                                  tr.side === 'buy' ? 'text-[#26A69A]' : 'text-[#EF5350]'
                                }`}
                              >
                                {tr.side}
                              </td>
                              <td className="px-2 py-1 text-right">
                                {formatPrice(tr.entryPrice, tr.symbol)}
                              </td>
                              <td className="px-2 py-1 text-right">
                                {formatPrice(tr.exitPrice, tr.symbol)}
                              </td>
                              <td className="px-2 py-1 text-right uppercase text-[#787B86]">
                                {tr.exitReason}
                              </td>
                              <td
                                className={`px-2 py-1 text-right font-semibold ${
                                  tr.pnlUsd >= 0 ? 'text-[#26A69A]' : 'text-[#EF5350]'
                                }`}
                              >
                                {tr.pnlUsd >= 0 ? '+' : ''}${tr.pnlUsd.toFixed(2)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                ) : (
                  <div className="h-full min-h-[160px] flex flex-col items-center justify-center text-center p-4 border border-[#2A2E39] rounded bg-[#131722] text-[#787B86]">
                    <p className="text-xs text-[#D1D4DC] font-medium mb-1">
                      Ready to test on {INSTRUMENTS[activePane.symbol].ticker} ({activePane.timeframe})
                    </p>
                    <p className="text-[11px]">
                      Click <strong className="text-[#D1D4DC]">Run Backtest</strong> to execute the strategy across historical candles and plot every entry, SL, TP, and trade connector on the chart.
                    </p>
                  </div>
                )}

                {/* Optimizer Results */}
                {optRows.length > 0 && (
                  <div className="border border-[#2A2E39] rounded bg-[#131722] p-2">
                    <div className="text-[11px] font-semibold text-[#D1D4DC] mb-1">
                      Top Parameter Grid Runs (click to apply)
                    </div>
                    <div className="max-h-28 overflow-y-auto space-y-1 font-mono text-[10px]">
                      {optRows.slice(0, 6).map((row, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => {
                            setParamValues((prev) => ({ ...prev, ...row.params }));
                            handleRunStrategy(row.params);
                          }}
                          className="w-full flex items-center justify-between px-2 py-1 rounded hover:bg-[#2A2E39] text-left"
                        >
                          <span className="text-[#D1D4DC]">
                            {Object.entries(row.params)
                              .map(([k, v]) => `${k}=${v}`)
                              .join(', ')}
                          </span>
                          <span className="text-[#787B86]">{row.trades}t · {row.winRatePct}%</span>
                          <span className={row.netProfitUsd >= 0 ? 'text-[#26A69A]' : 'text-[#EF5350]'}>
                            {row.netProfitUsd >= 0 ? '+' : ''}${row.netProfitUsd.toFixed(0)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Screenshot Lightbox Modal */}
      {previewImg && (
        <div
          onClick={() => setPreviewImg(null)}
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-6"
        >
          <img
            src={previewImg}
            alt="Trade chart snapshot"
            className="max-w-full max-h-full rounded border border-[#2A2E39] shadow-2xl"
          />
        </div>
      )}
    </section>
  );
};
