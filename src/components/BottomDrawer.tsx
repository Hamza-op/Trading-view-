import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BarChart3,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Code2,
  Crosshair,
  Database,
  Download,
  Loader2,
  Play,
  Sliders,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { ClosedTrade, DataProvenance, SavedRun } from '../data/types';
import { INSTRUMENTS, formatPrice } from '../data/instruments';
import { getChartCandles } from '../data/historicalGenerator';
import { fetchChartCandlesWindow, getSymbolProvenance } from '../data/marketClient';
import { persistence } from '../data/db';
import { formatTimestampInTz } from '../chart/transforms';
import { getPositionUnrealized } from '../backtest/broker';
import {
  computePerformanceAnalytics,
  EquityPoint,
  RDistributionBucket,
} from '../backtest/analytics';
import { OptimizationRow } from '../backtest/strategyRunner';
import { optimizeStrategyInWorker, runStrategyInWorker } from '../backtest/strategyWorkerClient';
import {
  TURTLE_STRATEGY_ID,
  getTurtleMarketPreset,
  turtleConfigToParamMap,
} from '../strategies/turtleDonchian';
import { useTradingStore } from '../store/useTradingStore';
import { ProvenanceBadge } from './ProvenanceBadge';

const JOURNAL_PRESET_TAGS = [
  'A+ Setup',
  'HTF Aligned',
  'Liquidity Sweep',
  'OB Retest',
  'MSNR Level',
  'CRT Sweep',
  'Killzone',
];

const MISTAKE_TAGS = [
  'Early Exit',
  'FOMO',
  'Moved SL',
  'Over-sized',
  'Ignored HTF',
  'Chased Entry',
];

function formatDuration(sec?: number): string {
  if (sec == null || sec < 0) return '—';
  if (sec < 60) return `${Math.round(sec)}s`;
  const mins = Math.floor(sec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remM = mins % 60;
  if (hrs < 24) return `${hrs}h ${remM}m`;
  const days = Math.floor(hrs / 24);
  return `${days}d ${hrs % 24}h`;
}

const EquityChartSvg: React.FC<{ curve: EquityPoint[]; startingBalance: number; title?: string }> = ({
  curve,
  startingBalance,
  title = 'Equity Curve',
}) => {
  if (curve.length < 2) {
    return (
      <div className="h-32 flex items-center justify-center text-xs text-[#9598A1] border border-[#2E2E2E] rounded bg-[#0F0F0F]">
        Execute trades or run a strategy to plot your equity curve.
      </div>
    );
  }

  const W = 520;
  const H = 128;
  const pad = 12;
  const equities = curve.map((p) => p.equity);
  const minEq = Math.min(startingBalance, ...equities);
  const maxEq = Math.max(startingBalance, ...equities);
  const span = Math.max(1, maxEq - minEq);

  const xAt = (i: number) => pad + (i / (curve.length - 1)) * (W - pad * 2);
  const yAt = (eq: number) => H - pad - ((eq - minEq) / span) * (H - pad * 2);
  const baseY = yAt(startingBalance);

  const eqLine = curve
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(p.equity).toFixed(1)}`)
    .join(' ');
  const eqArea = `${eqLine} L ${xAt(curve.length - 1).toFixed(1)} ${H - pad} L ${xAt(0).toFixed(1)} ${H - pad} Z`;

  const finalEq = curve[curve.length - 1].equity;
  const isProfit = finalEq >= startingBalance;

  return (
    <div className="border border-[#2E2E2E] rounded bg-[#0F0F0F] p-2">
      <div className="flex items-center justify-between text-[11px] mb-1">
        <span className="text-[#9598A1] font-medium">{title}</span>
        <span className={`font-mono font-semibold tabular-nums ${isProfit ? 'text-[#089981]' : 'text-[#F23645]'}`}>
          ${finalEq.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-28 block">
        <line
          x1={pad}
          y1={baseY}
          x2={W - pad}
          y2={baseY}
          stroke="#2E2E2E"
          strokeDasharray="4 4"
          strokeWidth="1"
        />
        <path d={eqArea} fill={isProfit ? 'rgba(38, 166, 154, 0.16)' : 'rgba(239, 83, 80, 0.14)'} />
        <path
          d={eqLine}
          fill="none"
          stroke={isProfit ? '#089981' : '#F23645'}
          strokeWidth="2"
        />
      </svg>
    </div>
  );
};

const DrawdownChartSvg: React.FC<{ curve: EquityPoint[] }> = ({ curve }) => {
  if (curve.length < 2) {
    return (
      <div className="h-32 flex items-center justify-center text-xs text-[#9598A1] border border-[#2E2E2E] rounded bg-[#0F0F0F]">
        Drawdown curve appears after closed trades.
      </div>
    );
  }

  const W = 520;
  const H = 128;
  const pad = 12;
  const maxDd = Math.max(1, ...curve.map((p) => p.drawdownPct));
  const xAt = (i: number) => pad + (i / (curve.length - 1)) * (W - pad * 2);
  const yAt = (dd: number) => pad + (dd / maxDd) * (H - pad * 2);

  const ddLine = curve
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(p.drawdownPct).toFixed(1)}`)
    .join(' ');
  const ddArea = `M ${xAt(0).toFixed(1)} ${pad} ${ddLine.slice(1)} L ${xAt(curve.length - 1).toFixed(1)} ${pad} Z`;

  return (
    <div className="border border-[#2E2E2E] rounded bg-[#0F0F0F] p-2">
      <div className="flex items-center justify-between text-[11px] mb-1">
        <span className="text-[#9598A1] font-medium">Drawdown Curve (%)</span>
        <span className="font-mono font-semibold tabular-nums text-[#F23645]">
          Max -{maxDd.toFixed(2)}%
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-28 block">
        <line x1={pad} y1={pad} x2={W - pad} y2={pad} stroke="#2E2E2E" strokeWidth="1" />
        <path d={ddArea} fill="rgba(239, 83, 80, 0.22)" />
        <path d={ddLine} fill="none" stroke="#F23645" strokeWidth="1.8" />
      </svg>
    </div>
  );
};

const RHistogramSvg: React.FC<{ buckets: RDistributionBucket[] }> = ({ buckets }) => {
  const maxCount = Math.max(1, ...buckets.map((b) => b.count));
  const total = buckets.reduce((a, b) => a + b.count, 0);

  if (total === 0) {
    return (
      <div className="h-32 flex items-center justify-center text-xs text-[#9598A1] border border-[#2E2E2E] rounded bg-[#0F0F0F]">
        R-multiple histogram appears after closed trades.
      </div>
    );
  }

  return (
    <div className="border border-[#2E2E2E] rounded bg-[#0F0F0F] p-2">
      <div className="flex items-center justify-between text-[11px] mb-1.5">
        <span className="text-[#9598A1] font-medium">R-Multiple Distribution</span>
        <span className="font-mono text-[10px] text-[#9598A1]">{total} trades</span>
      </div>
      <div className="grid grid-cols-7 gap-1.5 items-end h-24 pt-2">
        {buckets.map((b) => {
          const pct = Math.round((b.count / maxCount) * 100);
          return (
            <div key={b.label} className="flex flex-col items-center h-full justify-end gap-1">
              <span className="text-[9px] font-mono text-[#DBDBDB] tabular-nums">
                {b.count > 0 ? b.count : ''}
              </span>
              <div className="w-full flex-1 flex items-end">
                <div
                  style={{ height: `${Math.max(b.count > 0 ? 8 : 2, pct)}%` }}
                  className={`w-full rounded-t ${
                    b.count === 0
                      ? 'bg-[#2E2E2E]/50'
                      : b.isPositive
                      ? 'bg-[#089981]/85'
                      : 'bg-[#F23645]/85'
                  }`}
                />
              </div>
              <span className="text-[9px] font-mono text-[#9598A1] whitespace-nowrap">{b.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

const RunCompareSvg: React.FC<{ runA: SavedRun; runB: SavedRun }> = ({ runA, runB }) => {
  const curveA = useMemo(
    () => computePerformanceAnalytics(runA.trades, runA.startingBalance).equityCurve,
    [runA]
  );
  const curveB = useMemo(
    () => computePerformanceAnalytics(runB.trades, runB.startingBalance).equityCurve,
    [runB]
  );

  // Normalize to % return from starting balance so runs with different balances compare cleanly
  const pctA = curveA.map((p) => ((p.equity - runA.startingBalance) / Math.max(1, runA.startingBalance)) * 100);
  const pctB = curveB.map((p) => ((p.equity - runB.startingBalance) / Math.max(1, runB.startingBalance)) * 100);

  const all = [0, ...pctA, ...pctB];
  const minV = Math.min(...all);
  const maxV = Math.max(...all);
  const span = Math.max(0.5, maxV - minV);
  const maxLen = Math.max(2, pctA.length, pctB.length);
  const W = 600;
  const H = 140;
  const pad = 12;

  const xAt = (i: number, len: number) =>
    pad + (len <= 1 ? 0 : (i / (len - 1)) * (W - pad * 2));
  const yAt = (v: number) => H - pad - ((v - minV) / span) * (H - pad * 2);

  const pathA = pctA
    .map((v, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i, Math.max(2, maxLen)).toFixed(1)} ${yAt(v).toFixed(1)}`)
    .join(' ');
  const pathB = pctB
    .map((v, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i, Math.max(2, maxLen)).toFixed(1)} ${yAt(v).toFixed(1)}`)
    .join(' ');

  return (
    <div className="border border-[#2E2E2E] rounded bg-[#0F0F0F] p-2.5 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="font-semibold text-[#DBDBDB]">Overlaid Equity Comparison (% Return)</span>
        <div className="flex items-center gap-3 font-mono text-[10px]">
          <span className="flex items-center gap-1 text-[#2962FF]">
            <span className="w-2.5 h-0.5 bg-[#2962FF] inline-block" />
            {runA.name}
          </span>
          <span className="flex items-center gap-1 text-[#089981]">
            <span className="w-2.5 h-0.5 bg-[#089981] inline-block" />
            {runB.name}
          </span>
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-32 block">
        <line
          x1={pad}
          y1={yAt(0)}
          x2={W - pad}
          y2={yAt(0)}
          stroke="#2E2E2E"
          strokeDasharray="4 4"
          strokeWidth="1"
        />
        {pctA.length >= 2 && <path d={pathA} fill="none" stroke="#2962FF" strokeWidth="2" />}
        {pctB.length >= 2 && <path d={pathB} fill="none" stroke="#089981" strokeWidth="2" />}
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
  const savedRuns = useTradingStore((s) => s.savedRuns);
  const viewingRunId = useTradingStore((s) => s.viewingRunId);
  const strategies = useTradingStore((s) => s.strategies);
  const activeStrategyResult = useTradingStore((s) => s.activeStrategyResult);
  const panes = useTradingStore((s) => s.panes);
  const activePaneId = useTradingStore((s) => s.activePaneId);
  const replayActive = useTradingStore((s) => s.replayActive);
  const replayTimestamp = useTradingStore((s) => s.replayTimestamp);
  const blindMode = useTradingStore((s) => s.blindMode);
  const blindRevealed = useTradingStore((s) => s.blindRevealed);
  const customDatasets = useTradingStore((s) => s.customDatasets);
  const demoModeEnabled = useTradingStore((s) => s.demoModeEnabled);
  const activePrices = useTradingStore((s) => s.activePrices);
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
  const saveRunAndReset = useTradingStore((s) => s.saveRunAndReset);
  const deleteSavedRun = useTradingStore((s) => s.deleteSavedRun);
  const setViewingRun = useTradingStore((s) => s.setViewingRun);
  const jumpToTrade = useTradingStore((s) => s.jumpToTrade);
  const saveStrategy = useTradingStore((s) => s.saveStrategy);
  const setActiveStrategyResult = useTradingStore((s) => s.setActiveStrategyResult);
  const setActiveModal = useTradingStore((s) => s.setActiveModal);
  const setOrderPanelOpen = useTradingStore((s) => s.setOrderPanelOpen);
  const setPaneSymbol = useTradingStore((s) => s.setPaneSymbol);
  const requestConfirm = useTradingStore((s) => s.requestConfirm);
  const showToast = useTradingStore((s) => s.showToast);

  const [tradeSubTab, setTradeSubTab] = useState<'positions' | 'orders' | 'history' | 'account'>('positions');

  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];
  const isBlindHidden = replayActive && blindMode && !blindRevealed;
  const activeProvenance = getSymbolProvenance(activePane.symbol, customDatasets, demoModeEnabled);

  // Journal filter state
  const [filterSession, setFilterSession] = useState<string>('ALL');
  const [filterDirection, setFilterDirection] = useState<'ALL' | 'buy' | 'sell'>('ALL');
  const [filterTag, setFilterTag] = useState<string>('ALL');
  const [filterHour, setFilterHour] = useState<string>('ALL');

  // Runs comparison selection (max 2)
  const [compareRunIds, setCompareRunIds] = useState<string[]>([]);

  // Lazy screenshot preview (Object URL revoked on close)
  const [previewImg, setPreviewImg] = useState<{ url: string; revoke: boolean } | null>(null);

  useEffect(() => {
    return () => {
      if (previewImg?.revoke) {
        URL.revokeObjectURL(previewImg.url);
      }
    };
  }, [previewImg]);

  const closePreview = () => {
    if (previewImg?.revoke) {
      URL.revokeObjectURL(previewImg.url);
    }
    setPreviewImg(null);
  };

  const openTradeScreenshot = async (trade: ClosedTrade) => {
    if (trade.entryScreenshot) {
      setPreviewImg({ url: trade.entryScreenshot, revoke: false });
      return;
    }
    const blob = await persistence.loadScreenshotBlob(trade.id, 'entry');
    if (blob) {
      const url = URL.createObjectURL(blob);
      setPreviewImg({ url, revoke: true });
    } else {
      showToast('Screenshot not found in local IndexedDB');
    }
  };

  // Strategy Tester Local Editor State
  const [selectedStratId, setSelectedStratId] = useState(strategies[0]?.id || 'ema_atr_trailing');
  const activeStrategy = strategies.find((s) => s.id === selectedStratId) ?? strategies[0];
  const [codeDraft, setCodeDraft] = useState(activeStrategy?.code || '');
  const [paramValues, setParamValues] = useState<Record<string, number>>(() => {
    const map: Record<string, number> = {};
    for (const p of activeStrategy?.params || []) map[p.key] = p.value;
    return map;
  });
  const [strategyRunning, setStrategyRunning] = useState(false);
  const [strategyError, setStrategyError] = useState<string | null>(null);
  const [optRows, setOptRows] = useState<OptimizationRow[]>([]);

  const handleSelectStrategy = (id: string) => {
    setSelectedStratId(id);
    const s = strategies.find((x) => x.id === id);
    if (s) {
      setCodeDraft(s.code);
      if (id === TURTLE_STRATEGY_ID) {
        setParamValues(turtleConfigToParamMap(getTurtleMarketPreset(activePane.symbol).config));
      } else {
        const map: Record<string, number> = {};
        for (const p of s.params) map[p.key] = p.value;
        setParamValues(map);
      }
      setStrategyError(null);
      setOptRows([]);
    }
  };

  useEffect(() => {
    if (selectedStratId === TURTLE_STRATEGY_ID) {
      setParamValues(turtleConfigToParamMap(getTurtleMarketPreset(activePane.symbol).config));
    }
  }, [selectedStratId, activePane.symbol]);

  // Current prices for unrealized P&L
  const totalUnrealized = useMemo(() => {
    return positions.reduce((acc, p) => {
      const px = activePrices[p.symbol]?.price ?? p.entryPrice;
      return acc + getPositionUnrealized(p, px).pnlUsd;
    }, 0);
  }, [positions, activePrices]);

  const equity = balance + totalUnrealized;

  // Viewing either live session trades or a selected archived run
  const inspectedRun = useMemo(
    () => (viewingRunId ? savedRuns.find((r) => r.id === viewingRunId) ?? null : null),
    [viewingRunId, savedRuns]
  );

  const journalSourceTrades = inspectedRun ? inspectedRun.trades : closedTrades;
  const journalStartingBalance = inspectedRun ? inspectedRun.startingBalance : startingBalance;

  const allAvailableTags = useMemo(() => {
    const set = new Set<string>();
    for (const t of journalSourceTrades) {
      for (const tg of t.tags) set.add(tg);
    }
    return Array.from(set).sort();
  }, [journalSourceTrades]);

  const filteredJournalTrades = useMemo(() => {
    return journalSourceTrades.filter((t) => {
      if (filterSession !== 'ALL' && t.session !== filterSession) return false;
      if (filterDirection !== 'ALL' && t.side !== filterDirection) return false;
      if (filterTag !== 'ALL' && !t.tags.includes(filterTag)) return false;
      if (filterHour !== 'ALL') {
        const hr = new Date(t.entryTime * 1000).getUTCHours();
        if (String(hr) !== filterHour) return false;
      }
      return true;
    });
  }, [journalSourceTrades, filterSession, filterDirection, filterTag, filterHour]);

  const analytics = useMemo(
    () => computePerformanceAnalytics(journalSourceTrades, journalStartingBalance),
    [journalSourceTrades, journalStartingBalance]
  );

  const strategyAnalytics = useMemo(
    () =>
      activeStrategyResult
        ? computePerformanceAnalytics(activeStrategyResult.trades, startingBalance)
        : null,
    [activeStrategyResult, startingBalance]
  );

  const loadCandlesForStrategy = async (): Promise<{
    candles: ReturnType<typeof getChartCandles>;
    provenance: DataProvenance;
  } | null> => {
    const prov = getSymbolProvenance(activePane.symbol, customDatasets, demoModeEnabled);
    if (prov === 'none') {
      setStrategyError(
        `No data loaded for ${INSTRUMENTS[activePane.symbol].ticker}. Sync real data in Data Manager or enable Demo Mode.`
      );
      return null;
    }
    if (prov === 'real') {
      const res = await fetchChartCandlesWindow({
        symbol: activePane.symbol,
        tf: activePane.timeframe,
        asOf: replayActive ? replayTimestamp : null,
        limit: 2000,
      });
      return { candles: res.candles, provenance: 'real' };
    }
    const candles = getChartCandles(
      activePane.symbol,
      activePane.timeframe,
      replayActive ? replayTimestamp : null,
      customDatasets[activePane.symbol]
    );
    return { candles, provenance: prov };
  };

  const handleRunStrategy = async (overrideParams?: Record<string, number>) => {
    if (!activeStrategy || strategyRunning) return;
    setStrategyRunning(true);
    setStrategyError(null);
    try {
      const loaded = await loadCandlesForStrategy();
      if (!loaded) return;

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

      const { result, error } = await runStrategyInWorker({
        strategy: updatedStrat,
        symbol: activePane.symbol,
        timeframe: activePane.timeframe,
        candles: loaded.candles,
        startingBalance,
        friction: frictions[activePane.symbol],
      });

      if (error) {
        setStrategyError(error);
      } else {
        setStrategyError(null);
        setActiveStrategyResult({ ...result, provenance: loaded.provenance });
        showToast(
          `Strategy complete (${loaded.provenance}): ${result.trades.length} trades on ${INSTRUMENTS[activePane.symbol].ticker} (${activePane.timeframe})`
        );
      }
    } catch (err) {
      setStrategyError(err instanceof Error ? err.message : String(err));
    } finally {
      setStrategyRunning(false);
    }
  };

  const handleOptimize = async () => {
    if (!activeStrategy || strategyRunning) return;
    setStrategyRunning(true);
    setStrategyError(null);
    try {
      const loaded = await loadCandlesForStrategy();
      if (!loaded) return;

      const updatedStrat = {
        ...activeStrategy,
        code: codeDraft,
        params: activeStrategy.params.map((p) => ({
          ...p,
          value: paramValues[p.key] ?? p.value,
        })),
      };

      const { rows, error } = await optimizeStrategyInWorker({
        strategy: updatedStrat,
        symbol: activePane.symbol,
        timeframe: activePane.timeframe,
        candles: loaded.candles,
        startingBalance,
        friction: frictions[activePane.symbol],
      });
      if (error) {
        setStrategyError(error);
      } else {
        setOptRows(rows);
        showToast(`Evaluated ${rows.length} parameter combinations (${loaded.provenance})`);
      }
    } catch (err) {
      setStrategyError(err instanceof Error ? err.message : String(err));
    } finally {
      setStrategyRunning(false);
    }
  };

  const handleExportJournalCsv = () => {
    const header =
      'id,symbol,side,timeframe,entryTime,exitTime,durationSec,entryPrice,exitPrice,lots,pnlUsd,rMultiple,plannedR,maeR,mfeR,session,followedPlan,tags,mistakes,checklist,notes';
    const rows = filteredJournalTrades.map((t) =>
      [
        t.id,
        t.symbol,
        t.side,
        t.timeframe,
        new Date(t.entryTime * 1000).toISOString(),
        new Date(t.exitTime * 1000).toISOString(),
        t.durationSec ?? '',
        t.entryPrice,
        t.exitPrice,
        t.lots,
        t.pnlUsd,
        t.rMultiple,
        t.plannedR ?? '',
        t.maeR ?? '',
        t.mfeR ?? '',
        t.session,
        t.followedPlan === false ? 'false' : 'true',
        `"${t.tags.join('|')}"`,
        `"${(t.mistakes || []).join('|')}"`,
        `"${(t.checklist || []).join('|')}"`,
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

  const toggleCompareRun = (runId: string) => {
    setCompareRunIds((prev) => {
      if (prev.includes(runId)) return prev.filter((id) => id !== runId);
      if (prev.length >= 2) return [prev[1], runId];
      return [...prev, runId];
    });
  };

  const comparedRuns = compareRunIds
    .map((id) => savedRuns.find((r) => r.id === id))
    .filter((r): r is SavedRun => r != null);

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
      style={{ height: open ? height : 38 }}
      className="shrink-0 bg-[#0F0F0F] flex flex-col select-none z-20"
    >
      {/* Top Resize Handle */}
      {open && (
        <div
          onPointerDown={startResize}
          className="h-1 cursor-ns-resize hover:bg-[#2962FF]/60 transition-colors shrink-0"
        />
      )}

      {/* TradingView-style Bottom Panel Tab Bar */}
      <div className="h-[38px] shrink-0 flex items-center justify-between px-2 sm:px-3 gap-3 border-b border-[#2E2E2E]">
        <div className="flex items-center gap-1 min-w-0 overflow-x-auto no-scrollbar">
          {(
            [
              ['positions', 'Trading Panel', 'Trade', positions.length + pendingOrders.length],
              ['journal', 'Trade Journal', 'Journal', closedTrades.length],
              ['analytics', 'Performance', 'Stats', 0],
              ['runs', 'Runs', 'Runs', savedRuns.length],
              ['strategy', 'Strategy Tester', 'Strategy', 0],
            ] as const
          ).map(([id, fullLabel, shortLabel, count]) => (
            <button
              key={id}
              type="button"
              data-testid={`drawer-tab-${id}`}
              onClick={() => setBottomDrawerTab(id)}
              className={`relative flex items-center gap-1.5 px-2.5 h-[38px] text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                open && tab === id
                  ? 'text-[#F2F2F2]'
                  : 'text-[#9598A1] hover:text-[#F2F2F2]'
              }`}
            >
              <span className="hidden sm:inline">{fullLabel}</span>
              <span className="sm:hidden">{shortLabel}</span>
              {count > 0 && (
                <span className="text-[11px] tabular-nums text-[#9598A1]">{count}</span>
              )}
              {open && tab === id && (
                <span className="absolute bottom-0 left-2.5 right-2.5 h-[2px] bg-[#2962FF]" />
              )}
            </button>
          ))}
        </div>

        {/* Account Summary + Collapse Toggle */}
        <div className="flex items-center gap-3 text-[12px] tabular-nums shrink-0">
          <div className="hidden xl:flex items-center gap-3.5">
            <span className="text-[#9598A1]">
              Balance <span className="text-[#DBDBDB] font-medium ml-1">${balance.toFixed(2)}</span>
            </span>
            <span className="text-[#9598A1]">
              Equity{' '}
              <span
                className={`font-medium ml-1 ${
                  equity >= startingBalance ? 'text-[#089981]' : 'text-[#F23645]'
                }`}
              >
                ${equity.toFixed(2)}
              </span>
            </span>
            <span className="text-[#9598A1]">
              Open P&amp;L{' '}
              <span
                className={`font-medium ml-1 ${
                  totalUnrealized >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                }`}
              >
                {totalUnrealized >= 0 ? '+' : ''}${totalUnrealized.toFixed(2)}
              </span>
            </span>
          </div>
          <button
            type="button"
            onClick={() => setBottomDrawerOpen(!open)}
            aria-label={open ? 'Collapse Bottom Drawer' : 'Expand Bottom Drawer'}
            className="w-7 h-7 rounded hover:bg-[#2E2E2E] text-[#9598A1] hover:text-[#F2F2F2] flex items-center justify-center transition-colors"
          >
            {open ? <ChevronDown className="w-4 h-4" strokeWidth={1.5} /> : <ChevronUp className="w-4 h-4" strokeWidth={1.5} />}
          </button>
        </div>
      </div>

      {/* Drawer Content */}
      {open && (
        <div className="flex-1 min-h-0 overflow-y-auto p-3 text-xs">
          {/* Inspected Run Banner (applies to Journal & Performance tabs) */}
          {inspectedRun && (tab === 'journal' || tab === 'analytics') && (
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded bg-[#2962FF]/15 border border-[#2962FF]/40 text-[11px]">
              <span className="text-[#DBDBDB]">
                Inspecting archived run: <strong>{inspectedRun.name}</strong> ({inspectedRun.tradeCount} trades)
              </span>
              <button
                type="button"
                onClick={() => setViewingRun(null)}
                className="text-[#60A5FA] hover:underline font-medium"
              >
                Return to Live Session
              </button>
            </div>
          )}

          {/* TAB 1: TRADINGVIEW PAPER TRADING PANEL (Positions / Orders / History / Account Summary) */}
          {tab === 'positions' && (() => {
            const realizedPnl = closedTrades.reduce((acc, t) => acc + t.pnlUsd, 0);
            const totalReturnPct = startingBalance > 0 ? ((equity - startingBalance) / startingBalance) * 100 : 0;
            return (
              <div className="space-y-3">
                {/* TradingView Paper Trading Sub-Tabs & Account Strip */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#2E2E2E]">
                  <div className="flex items-center gap-1">
                    {(
                      [
                        ['positions', `Positions`, positions.length],
                        ['orders', `Orders`, pendingOrders.length],
                        ['history', `History`, closedTrades.length],
                        ['account', `Account Summary`, 0],
                      ] as const
                    ).map(([subId, label, cnt]) => (
                      <button
                        key={subId}
                        type="button"
                        onClick={() => setTradeSubTab(subId)}
                        className={`px-2.5 py-1 rounded text-[12px] font-medium transition-colors ${
                          tradeSubTab === subId
                            ? 'bg-[#2E2E2E] text-[#F2F2F2]'
                            : 'text-[#9598A1] hover:text-[#DBDBDB] hover:bg-[#1E1E1E]'
                        }`}
                      >
                        {label}
                        {cnt > 0 && <span className="ml-1 text-[11px] tabular-nums text-[#9598A1]">{cnt}</span>}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setOrderPanelOpen(true)}
                      className="px-2.5 py-1 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white text-[11px] font-medium transition-colors"
                    >
                      New Order
                    </button>
                    {(positions.length > 0 || pendingOrders.length > 0) && (
                      <button
                        type="button"
                        onClick={() =>
                          requestConfirm({
                            title: 'Flatten All Positions?',
                            message: `Close all ${positions.length} open position(s) and cancel ${pendingOrders.length} pending order(s)?`,
                            confirmLabel: 'Flatten All',
                            danger: true,
                            onConfirm: () => flattenAllPositions(),
                          })
                        }
                        className="px-2 py-1 rounded bg-[#F23645]/15 text-[#F23645] hover:bg-[#F23645] hover:text-white text-[11px] font-medium transition-colors"
                      >
                        Flatten All
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        requestConfirm({
                          title: 'Save Run & Reset Account?',
                          message:
                            closedTrades.length > 0
                              ? `This archives your ${closedTrades.length} closed trade(s) to the Runs tab and resets balance to $${startingBalance.toLocaleString()}.`
                              : `Reset account balance to $${startingBalance.toLocaleString()} and start a clean session?`,
                          confirmLabel: closedTrades.length > 0 ? 'Save Run & Reset' : 'Reset Account',
                          danger: true,
                          onConfirm: () => saveRunAndReset(),
                        })
                      }
                      className="px-2 py-1 rounded bg-[#2E2E2E] text-[#DBDBDB] hover:bg-[#3D3D3D] text-[11px]"
                    >
                      Reset Account
                    </button>
                  </div>
                </div>

                {/* Sub-Tab 1: Open Positions */}
                {tradeSubTab === 'positions' && (
                  positions.length === 0 ? (
                    <div className="py-6 text-center text-[#9598A1] border border-[#2E2E2E] rounded bg-[#0F0F0F]/50 space-y-2">
                      <div>No open positions in Paper Trading.</div>
                      <div className="text-[11px] text-[#787B86]">
                        Use the top-left <strong className="text-[#F23645]">SELL</strong> /{' '}
                        <strong className="text-[#2962FF]">BUY</strong> buttons, click{' '}
                        <strong className="text-[#DBDBDB]">+</strong> on the price scale, or press{' '}
                        <kbd className="px-1 bg-[#2E2E2E] rounded text-[#DBDBDB]">B</kbd> /{' '}
                        <kbd className="px-1 bg-[#2E2E2E] rounded text-[#DBDBDB]">S</kbd>.
                      </div>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-[11.5px] tabular-nums">
                        <thead>
                          <tr className="text-[#9598A1] border-b border-[#2E2E2E]">
                            <th className="py-1.5 pr-3 font-medium">Symbol</th>
                            <th className="py-1.5 pr-3 font-medium">Side</th>
                            <th className="py-1.5 pr-3 text-right font-medium">Qty (Lots)</th>
                            <th className="py-1.5 pr-3 text-right font-medium">Avg Fill</th>
                            <th className="py-1.5 pr-3 text-right font-medium">Last</th>
                            <th className="py-1.5 pr-3 text-right font-medium">Take Profit</th>
                            <th className="py-1.5 pr-3 text-right font-medium">Stop Loss</th>
                            <th className="py-1.5 pr-3 text-right font-medium">Open P&amp;L</th>
                            <th className="py-1.5 text-right font-medium">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#2E2E2E]/60">
                          {positions.map((pos) => {
                            const px = activePrices[pos.symbol]?.price ?? pos.entryPrice;
                            const { pnlUsd, rMultiple } = getPositionUnrealized(pos, px);
                            return (
                              <tr key={pos.id} className="hover:bg-[#1E1E1E]">
                                <td className="py-1.5 pr-3 font-semibold text-[#F2F2F2]">
                                  <button
                                    type="button"
                                    onClick={() => !isBlindHidden && setPaneSymbol(activePane.id, pos.symbol)}
                                    className="hover:text-[#60A5FA]"
                                  >
                                    {isBlindHidden ? 'HIDDEN' : INSTRUMENTS[pos.symbol].ticker}
                                  </button>
                                </td>
                                <td
                                  className={`py-1.5 pr-3 font-semibold uppercase ${
                                    pos.side === 'buy' ? 'text-[#2962FF]' : 'text-[#F23645]'
                                  }`}
                                >
                                  {pos.side === 'buy' ? 'Long' : 'Short'}
                                </td>
                                <td className="py-1.5 pr-3 text-right text-[#DBDBDB]">{pos.lots.toFixed(2)}</td>
                                <td className="py-1.5 pr-3 text-right text-[#DBDBDB]">
                                  {formatPrice(pos.entryPrice, pos.symbol)}
                                </td>
                                <td className="py-1.5 pr-3 text-right text-[#DBDBDB]">{formatPrice(px, pos.symbol)}</td>
                                <td className="py-1.5 pr-3 text-right text-[#089981]">
                                  {pos.takeProfit != null ? formatPrice(pos.takeProfit, pos.symbol) : '—'}
                                </td>
                                <td className="py-1.5 pr-3 text-right text-[#F23645]">
                                  {pos.stopLoss != null ? formatPrice(pos.stopLoss, pos.symbol) : '—'}
                                </td>
                                <td
                                  className={`py-1.5 pr-3 text-right font-semibold ${
                                    pnlUsd >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                                  }`}
                                >
                                  {pnlUsd >= 0 ? '+' : ''}${pnlUsd.toFixed(2)}
                                  {pos.stopLoss != null ? ` (${rMultiple >= 0 ? '+' : ''}${rMultiple}R)` : ''}
                                </td>
                                <td className="py-1.5 text-right space-x-1 whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => movePositionToBreakeven(pos.id)}
                                    className="px-1.5 py-0.5 rounded bg-[#2E2E2E] hover:bg-[#3D3D3D] text-[#DBDBDB]"
                                  >
                                    BE
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => closePosition(pos.id, 0.5)}
                                    className="px-1.5 py-0.5 rounded bg-[#2E2E2E] hover:bg-[#3D3D3D] text-[#DBDBDB]"
                                  >
                                    50%
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => reversePosition(pos.id)}
                                    className="px-1.5 py-0.5 rounded bg-[#2E2E2E] hover:bg-[#3D3D3D] text-[#DBDBDB]"
                                  >
                                    Reverse
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => closePosition(pos.id, 1)}
                                    className="px-1.5 py-0.5 rounded bg-[#F23645]/20 text-[#F23645] hover:bg-[#F23645] hover:text-white"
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
                  )
                )}

                {/* Sub-Tab 2: Working Limit & Stop Orders */}
                {tradeSubTab === 'orders' && (
                  pendingOrders.length === 0 ? (
                    <div className="py-6 text-center text-[#9598A1] border border-[#2E2E2E] rounded bg-[#0F0F0F]/50">
                      No working orders. Click the <strong>+</strong> button on the price scale or right-click the chart to place a Limit or Stop order.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-[11.5px] tabular-nums">
                        <thead>
                          <tr className="text-[#9598A1] border-b border-[#2E2E2E]">
                            <th className="py-1.5 pr-3 font-medium">Symbol</th>
                            <th className="py-1.5 pr-3 font-medium">Side</th>
                            <th className="py-1.5 pr-3 font-medium">Type</th>
                            <th className="py-1.5 pr-3 text-right font-medium">Qty</th>
                            <th className="py-1.5 pr-3 text-right font-medium">Price</th>
                            <th className="py-1.5 pr-3 text-right font-medium">Take Profit</th>
                            <th className="py-1.5 pr-3 text-right font-medium">Stop Loss</th>
                            <th className="py-1.5 text-right font-medium">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#2E2E2E]/60">
                          {pendingOrders.map((o) => (
                            <tr key={o.id} className="hover:bg-[#1E1E1E]">
                              <td className="py-1.5 pr-3 font-semibold text-[#F2F2F2]">
                                {isBlindHidden ? 'HIDDEN' : INSTRUMENTS[o.symbol].ticker}
                              </td>
                              <td
                                className={`py-1.5 pr-3 font-semibold uppercase ${
                                  o.side === 'buy' ? 'text-[#2962FF]' : 'text-[#F23645]'
                                }`}
                              >
                                {o.side}
                              </td>
                              <td className="py-1.5 pr-3 uppercase text-[#DBDBDB]">{o.type}</td>
                              <td className="py-1.5 pr-3 text-right">{o.lots.toFixed(2)}</td>
                              <td className="py-1.5 pr-3 text-right">{formatPrice(o.entryPrice, o.symbol)}</td>
                              <td className="py-1.5 pr-3 text-right text-[#089981]">
                                {o.takeProfit != null ? formatPrice(o.takeProfit, o.symbol) : '—'}
                              </td>
                              <td className="py-1.5 pr-3 text-right text-[#F23645]">
                                {o.stopLoss != null ? formatPrice(o.stopLoss, o.symbol) : '—'}
                              </td>
                              <td className="py-1.5 text-right">
                                <span className="text-[#F7A600] mr-2">Working</span>
                                <button
                                  type="button"
                                  onClick={() => cancelPendingOrder(o.id)}
                                  className="px-1.5 py-0.5 rounded bg-[#F23645]/15 text-[#F23645] hover:bg-[#F23645] hover:text-white"
                                >
                                  Cancel
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )
                )}

                {/* Sub-Tab 3: Recent Execution History */}
                {tradeSubTab === 'history' && (
                  closedTrades.length === 0 ? (
                    <div className="py-6 text-center text-[#9598A1] border border-[#2E2E2E] rounded bg-[#0F0F0F]/50">
                      No closed executions yet.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-[11.5px] tabular-nums">
                        <thead>
                          <tr className="text-[#9598A1] border-b border-[#2E2E2E]">
                            <th className="py-1.5 pr-3 font-medium">Symbol</th>
                            <th className="py-1.5 pr-3 font-medium">Side</th>
                            <th className="py-1.5 pr-3 text-right font-medium">Qty</th>
                            <th className="py-1.5 pr-3 text-right font-medium">Entry</th>
                            <th className="py-1.5 pr-3 text-right font-medium">Exit</th>
                            <th className="py-1.5 pr-3 font-medium">Reason</th>
                            <th className="py-1.5 text-right font-medium">Realized P&amp;L</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#2E2E2E]/60">
                          {closedTrades.slice(0, 50).map((t) => (
                            <tr key={t.id} className="hover:bg-[#1E1E1E]">
                              <td className="py-1.5 pr-3 font-semibold text-[#F2F2F2]">
                                {isBlindHidden ? 'HIDDEN' : INSTRUMENTS[t.symbol].ticker}
                              </td>
                              <td
                                className={`py-1.5 pr-3 font-semibold uppercase ${
                                  t.side === 'buy' ? 'text-[#2962FF]' : 'text-[#F23645]'
                                }`}
                              >
                                {t.side}
                              </td>
                              <td className="py-1.5 pr-3 text-right">{t.lots.toFixed(2)}</td>
                              <td className="py-1.5 pr-3 text-right">{formatPrice(t.entryPrice, t.symbol)}</td>
                              <td className="py-1.5 pr-3 text-right">{formatPrice(t.exitPrice, t.symbol)}</td>
                              <td className="py-1.5 pr-3 text-[#9598A1] capitalize">
                                {t.exitReason.replace('_', ' ')}
                              </td>
                              <td
                                className={`py-1.5 text-right font-semibold ${
                                  t.pnlUsd >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                                }`}
                              >
                                {t.pnlUsd >= 0 ? '+' : ''}${t.pnlUsd.toFixed(2)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )
                )}

                {/* Sub-Tab 4: Paper Trading Account Summary */}
                {tradeSubTab === 'account' && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 tabular-nums">
                    <div className="bg-[#131722] border border-[#2E2E2E] rounded p-3">
                      <div className="text-[11px] text-[#9598A1]">Account Balance</div>
                      <div className="text-[16px] font-semibold text-[#F2F2F2] mt-1">
                        ${balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                    </div>
                    <div className="bg-[#131722] border border-[#2E2E2E] rounded p-3">
                      <div className="text-[11px] text-[#9598A1]">Equity</div>
                      <div
                        className={`text-[16px] font-semibold mt-1 ${
                          equity >= startingBalance ? 'text-[#089981]' : 'text-[#F23645]'
                        }`}
                      >
                        ${equity.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                      <div className="text-[10.5px] text-[#9598A1] mt-0.5">
                        {totalReturnPct >= 0 ? '+' : ''}
                        {totalReturnPct.toFixed(2)}% vs start
                      </div>
                    </div>
                    <div className="bg-[#131722] border border-[#2E2E2E] rounded p-3">
                      <div className="text-[11px] text-[#9598A1]">Open P&amp;L</div>
                      <div
                        className={`text-[16px] font-semibold mt-1 ${
                          totalUnrealized >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                        }`}
                      >
                        {totalUnrealized >= 0 ? '+' : ''}${totalUnrealized.toFixed(2)}
                      </div>
                    </div>
                    <div className="bg-[#131722] border border-[#2E2E2E] rounded p-3">
                      <div className="text-[11px] text-[#9598A1]">Realized P&amp;L</div>
                      <div
                        className={`text-[16px] font-semibold mt-1 ${
                          realizedPnl >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                        }`}
                      >
                        {realizedPnl >= 0 ? '+' : ''}${realizedPnl.toFixed(2)}
                      </div>
                      <div className="text-[10.5px] text-[#9598A1] mt-0.5">
                        {closedTrades.length} closed trade(s)
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {/* TAB 2: TRADE HISTORY & JOURNAL */}
          {tab === 'journal' && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[#DBDBDB]">
                  Closed Trades &amp; Execution Journal ({filteredJournalTrades.length}/{journalSourceTrades.length})
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <select
                    aria-label="Filter by session"
                    value={filterSession}
                    onChange={(e) => setFilterSession(e.target.value)}
                    className="bg-[#1E1E1E] border border-[#2E2E2E] rounded px-1.5 py-1 text-[11px] text-[#DBDBDB]"
                  >
                    <option value="ALL">All Sessions</option>
                    <option value="Asian">Asian</option>
                    <option value="London">London</option>
                    <option value="New York">New York</option>
                    <option value="Off-Session">Off-Session</option>
                  </select>
                  <select
                    aria-label="Filter by direction"
                    value={filterDirection}
                    onChange={(e) => setFilterDirection(e.target.value as 'ALL' | 'buy' | 'sell')}
                    className="bg-[#1E1E1E] border border-[#2E2E2E] rounded px-1.5 py-1 text-[11px] text-[#DBDBDB]"
                  >
                    <option value="ALL">Both Sides</option>
                    <option value="buy">Long Only</option>
                    <option value="sell">Short Only</option>
                  </select>
                  <select
                    aria-label="Filter by tag"
                    value={filterTag}
                    onChange={(e) => setFilterTag(e.target.value)}
                    className="bg-[#1E1E1E] border border-[#2E2E2E] rounded px-1.5 py-1 text-[11px] text-[#DBDBDB]"
                  >
                    <option value="ALL">All Tags</option>
                    {allAvailableTags.map((tg) => (
                      <option key={tg} value={tg}>
                        {tg}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Filter by UTC hour"
                    value={filterHour}
                    onChange={(e) => setFilterHour(e.target.value)}
                    className="bg-[#1E1E1E] border border-[#2E2E2E] rounded px-1.5 py-1 text-[11px] text-[#DBDBDB]"
                  >
                    <option value="ALL">All Hours</option>
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={String(h)}>
                        {String(h).padStart(2, '0')}:00 UTC
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleExportJournalCsv}
                    disabled={filteredJournalTrades.length === 0}
                    className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#2E2E2E] hover:bg-[#3D3D3D] text-[#DBDBDB] text-[11px] disabled:opacity-40"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export CSV</span>
                  </button>
                </div>
              </div>

              {filteredJournalTrades.length === 0 ? (
                <div className="py-6 text-center text-[#9598A1] border border-[#2E2E2E] rounded bg-[#0F0F0F]/50">
                  No closed trades match the current filters. Closed replay trades appear here with MAE/MFE, checklist compliance, mistake tags, and chart jump-to-trade replay.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead>
                      <tr className="text-[#9598A1] border-b border-[#2E2E2E]">
                        <th className="py-1.5 pr-2">Jump</th>
                        <th className="py-1.5 pr-2">Time / Dur</th>
                        <th className="py-1.5 pr-2">Symbol / TF</th>
                        <th className="py-1.5 pr-2">Side</th>
                        <th className="py-1.5 pr-2 text-right">Entry → Exit</th>
                        <th className="py-1.5 pr-2 text-right">Actual / Plan</th>
                        <th className="py-1.5 pr-2 text-right">MAE / MFE</th>
                        <th className="py-1.5 pr-2">Plan</th>
                        <th className="py-1.5 pr-2">Tags &amp; Mistakes</th>
                        <th className="py-1.5 pr-2">Notes</th>
                        <th className="py-1.5">Snap</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#2E2E2E]/60">
                      {filteredJournalTrades.map((t) => (
                        <tr key={t.id} className="hover:bg-[#2E2E2E]/30 align-top">
                          <td className="py-1.5 pr-2">
                            <button
                              type="button"
                              onClick={() => void jumpToTrade(t, inspectedRun?.id ?? null)}
                              title="Jump chart & replay to this trade"
                              aria-label={`Jump to trade ${t.id}`}
                              className="p-1 rounded bg-[#2E2E2E] hover:bg-[#2962FF] text-[#DBDBDB] hover:text-white transition-colors"
                            >
                              <Crosshair className="w-3 h-3" />
                            </button>
                          </td>
                          <td className="py-1.5 pr-2 font-mono text-[10px] text-[#9598A1] whitespace-nowrap">
                            <div>
                              {isBlindHidden ? 'Hidden (Blind)' : formatTimestampInTz(t.entryTime, timezone)}
                            </div>
                            <div className="text-[10px] text-[#DBDBDB]">
                              {formatDuration(t.durationSec)} · {t.session}
                            </div>
                          </td>
                          <td className="py-1.5 pr-2 whitespace-nowrap">
                            <span className="font-semibold text-[#DBDBDB]">
                              {isBlindHidden ? 'HIDDEN' : INSTRUMENTS[t.symbol].ticker}
                            </span>{' '}
                            <span className="text-[#9598A1] font-mono">{t.timeframe}</span>
                          </td>
                          <td
                            className={`py-1.5 pr-2 font-mono font-semibold uppercase ${
                              t.side === 'buy' ? 'text-[#089981]' : 'text-[#F23645]'
                            }`}
                          >
                            {t.side}
                          </td>
                          <td className="py-1.5 pr-2 font-mono text-right tabular-nums whitespace-nowrap">
                            {formatPrice(t.entryPrice, t.symbol)} → {formatPrice(t.exitPrice, t.symbol)}
                          </td>
                          <td
                            className={`py-1.5 pr-2 font-mono text-right tabular-nums font-semibold whitespace-nowrap ${
                              t.pnlUsd >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                            }`}
                          >
                            <div>
                              {t.rMultiple >= 0 ? '+' : ''}
                              {t.rMultiple}R · {t.pnlUsd >= 0 ? '+' : ''}${t.pnlUsd.toFixed(2)}
                            </div>
                            {t.plannedR != null && (
                              <div className="text-[10px] font-normal text-[#9598A1]">
                                Plan {t.plannedR}R
                              </div>
                            )}
                          </td>
                          <td className="py-1.5 pr-2 font-mono text-right tabular-nums whitespace-nowrap text-[10px]">
                            <div className="text-[#F23645]">
                              MAE {t.maeR != null ? `${t.maeR}R` : '—'}
                            </div>
                            <div className="text-[#089981]">
                              MFE {t.mfeR != null ? `+${t.mfeR}R` : '—'}
                            </div>
                          </td>
                          <td className="py-1.5 pr-2 text-center">
                            <input
                              type="checkbox"
                              aria-label={`Followed plan for trade ${t.id}`}
                              disabled={Boolean(inspectedRun)}
                              checked={t.followedPlan !== false}
                              onChange={(e) =>
                                updateTradeJournal(t.id, { followedPlan: e.target.checked })
                              }
                              className="accent-[#089981] cursor-pointer"
                            />
                          </td>
                          <td className="py-1.5 pr-2 space-y-1">
                            <select
                              aria-label={`Add tag for trade ${t.id}`}
                              disabled={Boolean(inspectedRun)}
                              value=""
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val && !t.tags.includes(val)) {
                                  updateTradeJournal(t.id, { tags: [...t.tags, val] });
                                }
                              }}
                              className="w-32 bg-[#0F0F0F] border border-[#2E2E2E] rounded px-1 py-0.5 text-[10px] text-[#DBDBDB]"
                            >
                              <option value="">+ Tag ({t.tags.join(', ') || 'None'})</option>
                              {JOURNAL_PRESET_TAGS.map((tg) => (
                                <option key={tg} value={tg}>
                                  {tg}
                                </option>
                              ))}
                            </select>
                            <select
                              aria-label={`Add mistake for trade ${t.id}`}
                              disabled={Boolean(inspectedRun)}
                              value=""
                              onChange={(e) => {
                                const val = e.target.value;
                                const cur = t.mistakes ?? [];
                                if (val && !cur.includes(val)) {
                                  updateTradeJournal(t.id, { mistakes: [...cur, val] });
                                }
                              }}
                              className="block w-32 bg-[#0F0F0F] border border-[#2E2E2E] rounded px-1 py-0.5 text-[10px] text-[#F59E0B]"
                            >
                              <option value="">
                                + Mistake ({(t.mistakes || []).join(', ') || 'None'})
                              </option>
                              {MISTAKE_TAGS.map((mk) => (
                                <option key={mk} value={mk}>
                                  {mk}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-1.5 pr-2 min-w-[140px]">
                            <input
                              type="text"
                              disabled={Boolean(inspectedRun)}
                              value={t.notes}
                              placeholder="Review note..."
                              onChange={(e) => updateTradeJournal(t.id, { notes: e.target.value })}
                              className="w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded px-1.5 py-0.5 text-[11px] text-[#DBDBDB]"
                            />
                          </td>
                          <td className="py-1.5">
                            {t.entryScreenshot || t.hasEntryScreenshot ? (
                              <button
                                type="button"
                                onClick={() => void openTradeScreenshot(t)}
                                className="text-[#60A5FA] hover:underline text-[10px]"
                              >
                                View
                              </button>
                            ) : (
                              <span className="text-[#9598A1] text-[10px]">—</span>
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
              {/* Sample-Size Warning */}
              {analytics.totalTrades > 0 && analytics.totalTrades < 30 && (
                <div
                  data-testid="sample-size-warning"
                  className="flex items-center gap-2 px-3 py-1.5 rounded bg-[#F59E0B]/12 border border-[#F59E0B]/40 text-[#F59E0B] text-[11px]"
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    <strong>&lt; 30 trades ({analytics.totalTrades})</strong> — too few trades to trust win rate, profit factor, or expectancy statistically.
                  </span>
                </div>
              )}

              {/* Top KPI Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                {[
                  {
                    label: 'Net Profit / Net R',
                    value: `${analytics.netProfitUsd >= 0 ? '+' : ''}$${analytics.netProfitUsd.toFixed(2)} (${analytics.netR >= 0 ? '+' : ''}${analytics.netR}R)`,
                    color: analytics.netProfitUsd >= 0 ? 'text-[#089981]' : 'text-[#F23645]',
                  },
                  {
                    label: 'Win Rate',
                    value: `${analytics.winRatePct}% (${analytics.wins}W / ${analytics.losses}L)`,
                    color: 'text-[#DBDBDB]',
                  },
                  {
                    label: 'Profit Factor',
                    value: analytics.profitFactor.toFixed(2),
                    color: analytics.profitFactor >= 1.5 ? 'text-[#089981]' : 'text-[#DBDBDB]',
                  },
                  {
                    label: 'Expectancy',
                    value: `${analytics.expectancyR >= 0 ? '+' : ''}${analytics.expectancyR}R / $${analytics.expectancyUsd}`,
                    color: analytics.expectancyUsd >= 0 ? 'text-[#089981]' : 'text-[#F23645]',
                  },
                  {
                    label: 'Max Drawdown',
                    value: `-$${analytics.maxDrawdownUsd.toFixed(2)} (-${analytics.maxDrawdownPct}%)`,
                    color: 'text-[#F23645]',
                  },
                  {
                    label: 'Sharpe / Avg R:R',
                    value: `${analytics.sharpeRatio} / 1:${analytics.avgRR}`,
                    color: 'text-[#DBDBDB]',
                  },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    className="bg-[#0F0F0F] border border-[#2E2E2E] rounded p-2"
                  >
                    <div className="text-[10px] text-[#9598A1]">{kpi.label}</div>
                    <div className={`font-mono text-xs font-semibold tabular-nums mt-0.5 ${kpi.color}`}>
                      {kpi.value}
                    </div>
                  </div>
                ))}
              </div>

              {/* Equity, Drawdown & R-Histogram */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-2">
                <EquityChartSvg
                  curve={analytics.equityCurve}
                  startingBalance={journalStartingBalance}
                />
                <DrawdownChartSvg curve={analytics.equityCurve} />
                <RHistogramSvg buckets={analytics.rDistribution} />
              </div>

              {/* Multi-Dimensional Breakdowns (All 8 Dimensions) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                {(
                  [
                    ['By Symbol', analytics.bySymbol],
                    ['By Timeframe', analytics.byTimeframe],
                    ['By Day of Week', analytics.byDayOfWeek],
                    ['By Trading Session', analytics.bySession],
                    ['By Setup Tag', analytics.byTag],
                    ['By Hour (UTC)', analytics.byHour],
                    ['By Direction', analytics.byDirection],
                    ['By Plan / Checklist', analytics.byChecklist],
                  ] as const
                ).map(([title, rows]) => (
                  <div key={title} className="bg-[#0F0F0F] border border-[#2E2E2E] rounded p-2">
                    <div className="text-[11px] font-semibold text-[#DBDBDB] mb-1.5">{title}</div>
                    {rows.length === 0 ? (
                      <div className="text-[10px] text-[#9598A1]">No data yet</div>
                    ) : (
                      <div className="space-y-1 font-mono text-[10px] tabular-nums max-h-28 overflow-y-auto">
                        {rows.map((r) => (
                          <div key={r.key} className="flex items-center justify-between gap-1">
                            <span className="text-[#DBDBDB] truncate max-w-[96px]">{r.key}</span>
                            <span className="text-[#9598A1]">
                              {r.trades}t · {r.winRate}%
                            </span>
                            <span className={r.netPnlUsd >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}>
                              {r.avgR >= 0 ? '+' : ''}
                              {r.avgR}R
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

          {/* TAB 4: SAVED RUNS & COMPARISON */}
          {tab === 'runs' && (
            <div data-testid="runs-tab" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-[#DBDBDB]">
                    Archived Replay Runs ({savedRuns.length})
                  </span>
                  <span className="ml-2 text-[11px] text-[#9598A1]">
                    Select any 2 runs to overlay equity curves &amp; compare stats side-by-side.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    requestConfirm({
                      title: 'Archive Current Session as Run?',
                      message: `Save the current session (${closedTrades.length} trade${closedTrades.length === 1 ? '' : 's'}) to Runs and reset account balance?`,
                      confirmLabel: 'Save Run & Reset',
                      danger: false,
                      onConfirm: () => saveRunAndReset(),
                    })
                  }
                  className="px-2.5 py-1 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white text-[11px] font-semibold"
                >
                  Archive Current Session
                </button>
              </div>

              {/* 2-Run Comparison Panel */}
              {comparedRuns.length === 2 && (
                <div className="space-y-2">
                  <RunCompareSvg runA={comparedRuns[0]} runB={comparedRuns[1]} />
                  <div className="overflow-x-auto border border-[#2E2E2E] rounded bg-[#0F0F0F]">
                    <table className="w-full text-left font-mono text-[11px] tabular-nums">
                      <thead>
                        <tr className="text-[#9598A1] border-b border-[#2E2E2E]">
                          <th className="px-2.5 py-1.5">Metric</th>
                          <th className="px-2.5 py-1.5 text-right text-[#60A5FA]">{comparedRuns[0].name}</th>
                          <th className="px-2.5 py-1.5 text-right text-[#089981]">{comparedRuns[1].name}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#2E2E2E]/60">
                        <tr>
                          <td className="px-2.5 py-1 text-[#9598A1]">Trades</td>
                          <td className="px-2.5 py-1 text-right">{comparedRuns[0].tradeCount}</td>
                          <td className="px-2.5 py-1 text-right">{comparedRuns[1].tradeCount}</td>
                        </tr>
                        <tr>
                          <td className="px-2.5 py-1 text-[#9598A1]">Net P&amp;L</td>
                          <td className="px-2.5 py-1 text-right">${comparedRuns[0].netPnlUsd.toFixed(2)}</td>
                          <td className="px-2.5 py-1 text-right">${comparedRuns[1].netPnlUsd.toFixed(2)}</td>
                        </tr>
                        <tr>
                          <td className="px-2.5 py-1 text-[#9598A1]">Net R</td>
                          <td className="px-2.5 py-1 text-right">{comparedRuns[0].netR}R</td>
                          <td className="px-2.5 py-1 text-right">{comparedRuns[1].netR}R</td>
                        </tr>
                        <tr>
                          <td className="px-2.5 py-1 text-[#9598A1]">Win Rate</td>
                          <td className="px-2.5 py-1 text-right">{comparedRuns[0].winRatePct}%</td>
                          <td className="px-2.5 py-1 text-right">{comparedRuns[1].winRatePct}%</td>
                        </tr>
                        <tr>
                          <td className="px-2.5 py-1 text-[#9598A1]">Profit Factor</td>
                          <td className="px-2.5 py-1 text-right">{comparedRuns[0].profitFactor.toFixed(2)}</td>
                          <td className="px-2.5 py-1 text-right">{comparedRuns[1].profitFactor.toFixed(2)}</td>
                        </tr>
                        <tr>
                          <td className="px-2.5 py-1 text-[#9598A1]">Max Drawdown</td>
                          <td className="px-2.5 py-1 text-right text-[#F23645]">-{comparedRuns[0].maxDrawdownPct}%</td>
                          <td className="px-2.5 py-1 text-right text-[#F23645]">-{comparedRuns[1].maxDrawdownPct}%</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {savedRuns.length === 0 ? (
                <div className="py-6 text-center text-[#9598A1] border border-[#2E2E2E] rounded bg-[#0F0F0F]/50">
                  No archived runs yet. Resetting a replay session with trades automatically saves a permanent run snapshot here.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[11px] font-mono tabular-nums">
                    <thead>
                      <tr className="text-[#9598A1] border-b border-[#2E2E2E]">
                        <th className="py-1.5 pr-2">Cmp</th>
                        <th className="py-1.5 pr-2 font-sans">Run Name</th>
                        <th className="py-1.5 pr-2">Symbol</th>
                        <th className="py-1.5 pr-2">Data</th>
                        <th className="py-1.5 pr-2 text-right">Trades</th>
                        <th className="py-1.5 pr-2 text-right">Net R / P&amp;L</th>
                        <th className="py-1.5 pr-2 text-right">WR / PF</th>
                        <th className="py-1.5 pr-2 text-right">Max DD</th>
                        <th className="py-1.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#2E2E2E]/60">
                      {savedRuns.map((run) => {
                        const checked = compareRunIds.includes(run.id);
                        const maskRun = run.blindMode && !run.revealed;
                        return (
                          <tr key={run.id} className="hover:bg-[#2E2E2E]/30">
                            <td className="py-1.5 pr-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                aria-label={`Compare ${run.name}`}
                                onChange={() => toggleCompareRun(run.id)}
                                className="accent-[#2962FF]"
                              />
                            </td>
                            <td className="py-1.5 pr-2 font-sans font-semibold text-[#DBDBDB]">
                              {run.name}
                            </td>
                            <td className="py-1.5 pr-2">
                              {maskRun ? 'HIDDEN' : `${INSTRUMENTS[run.symbol].ticker} ${run.timeframe}`}
                            </td>
                            <td className="py-1.5 pr-2">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] uppercase ${
                                  run.provenance === 'real'
                                    ? 'bg-[#089981]/15 text-[#089981]'
                                    : run.provenance === 'imported'
                                    ? 'bg-[#2962FF]/15 text-[#60A5FA]'
                                    : 'bg-[#F59E0B]/15 text-[#F59E0B]'
                                }`}
                              >
                                {run.provenance}
                              </span>
                            </td>
                            <td className="py-1.5 pr-2 text-right">
                              <span>{run.tradeCount}</span>
                              {run.tradeCount < 30 && (
                                <span
                                  title="Sample size < 30 trades"
                                  className="ml-1 text-[9px] text-[#F59E0B]"
                                >
                                  (&lt;30)
                                </span>
                              )}
                            </td>
                            <td
                              className={`py-1.5 pr-2 text-right font-semibold ${
                                run.netPnlUsd >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                              }`}
                            >
                              {run.netR >= 0 ? '+' : ''}
                              {run.netR}R · {run.netPnlUsd >= 0 ? '+' : ''}${run.netPnlUsd.toFixed(0)}
                            </td>
                            <td className="py-1.5 pr-2 text-right">
                              {run.winRatePct}% · {run.profitFactor.toFixed(2)}
                            </td>
                            <td className="py-1.5 pr-2 text-right text-[#F23645]">
                              -{run.maxDrawdownPct}%
                            </td>
                            <td className="py-1.5 text-right space-x-1 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => {
                                  setViewingRun(run.id);
                                  setBottomDrawerTab('analytics');
                                }}
                                className="px-1.5 py-0.5 rounded bg-[#2E2E2E] hover:bg-[#2962FF] text-[#DBDBDB] hover:text-white"
                              >
                                Inspect
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  requestConfirm({
                                    title: 'Delete Saved Run?',
                                    message: `Permanently delete "${run.name}" and its ${run.tradeCount} archived trade(s)?`,
                                    confirmLabel: 'Delete Run',
                                    danger: true,
                                    onConfirm: () => {
                                      setCompareRunIds((prev) => prev.filter((id) => id !== run.id));
                                      deleteSavedRun(run.id);
                                    },
                                  })
                                }
                                aria-label={`Delete ${run.name}`}
                                className="p-1 rounded text-[#9598A1] hover:text-[#F23645]"
                              >
                                <Trash2 className="w-3.5 h-3.5 inline" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* TAB 5: AUTOMATED STRATEGY TESTER (WEB WORKER) */}
          {tab === 'strategy' && (
            <div className="space-y-2.5">
              {/* Honest Provenance & Synthetic Warning Banner */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <ProvenanceBadge symbol={activePane.symbol} />
                {activeProvenance === 'none' && (
                  <button
                    type="button"
                    onClick={() => setActiveModal('data_manager')}
                    className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white text-[11px] font-semibold"
                  >
                    <Database className="w-3.5 h-3.5" />
                    <span>Sync Real Data</span>
                  </button>
                )}
              </div>

              {activeProvenance === 'synthetic' && (
                <div
                  data-testid="strategy-synthetic-warning"
                  className="flex items-center gap-2 px-3 py-1.5 rounded bg-[#F59E0B]/15 border border-[#F59E0B]/40 text-[#F59E0B] text-[11px]"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    <strong>Running on synthetic demo data</strong> — do not trust backtest results for live trading.
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-3">
                {/* Left: Template Selector, Params, Code Editor */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Strategy Template"
                      value={selectedStratId}
                      onChange={(e) => handleSelectStrategy(e.target.value)}
                      className="flex-1 min-w-[200px] bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1.5 text-xs text-[#DBDBDB]"
                    >
                      {strategies.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={strategyRunning || activeProvenance === 'none'}
                      onClick={() => void handleRunStrategy()}
                      className="flex items-center gap-1 px-3 py-1.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white font-semibold text-xs whitespace-nowrap disabled:opacity-40"
                    >
                      {strategyRunning ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Play className="w-3.5 h-3.5" />
                      )}
                      <span>{strategyRunning ? 'Running...' : 'Run Backtest'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={strategyRunning || activeProvenance === 'none'}
                      onClick={() => void handleOptimize()}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#2E2E2E] hover:bg-[#3D3D3D] text-[#DBDBDB] text-xs whitespace-nowrap disabled:opacity-40"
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
                        className="p-1.5 rounded bg-[#2E2E2E] hover:text-[#F23645] text-[#9598A1]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Market Preset Banner for Turtle Trend */}
                  {activeStrategy && selectedStratId === TURTLE_STRATEGY_ID && (() => {
                    const preset = getTurtleMarketPreset(activePane.symbol);
                    return (
                      <div
                        data-testid="turtle-market-preset-banner"
                        className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[#2962FF]/10 border border-[#2962FF]/30 text-[11px]"
                      >
                        <div className="min-w-0">
                          <span className="font-semibold text-[#60A5FA]">
                            Auto Market Preset · {INSTRUMENTS[activePane.symbol].ticker}:
                          </span>{' '}
                          <span className="text-[#DBDBDB] font-mono">
                            {preset.config.entryPeriod}/{preset.config.exitPeriod} · {preset.config.atrMult.toFixed(1)}× ATR ·{' '}
                            {preset.config.longOnly ? 'Long-Only' : 'Long + Short'} ·{' '}
                            {preset.config.useAtrTrail ? 'ATR+DC Trail' : 'DC Trail'} (Best TF: {preset.recommendedTimeframe})
                          </span>
                          <div className="text-[10px] text-[#9598A1] mt-0.5">{preset.rationale}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setParamValues(turtleConfigToParamMap(preset.config));
                            showToast(`Reset Turtle Trend defaults for ${INSTRUMENTS[activePane.symbol].ticker}`);
                          }}
                          className="px-2 py-0.5 rounded bg-[#2E2E2E] hover:bg-[#3D3D3D] text-[#DBDBDB] text-[10px] font-medium shrink-0"
                        >
                          Reset Preset
                        </button>
                      </div>
                    );
                  })()}

                  {/* Configurable Strategy Parameters */}
                  {activeStrategy && (
                    <div className="flex flex-wrap gap-2">
                      {activeStrategy.params.map((p) =>
                        p.kind === 'boolean' ? (
                          <button
                            key={p.key}
                            type="button"
                            aria-pressed={(paramValues[p.key] ?? p.value) >= 0.5}
                            onClick={() =>
                              setParamValues((prev) => ({
                                ...prev,
                                [p.key]: (prev[p.key] ?? p.value) >= 0.5 ? 0 : 1,
                              }))
                            }
                            className={`flex items-center gap-1.5 border rounded px-2 py-1 text-[11px] transition-colors ${
                              (paramValues[p.key] ?? p.value) >= 0.5
                                ? 'bg-[#2962FF]/20 border-[#2962FF] text-[#F2F2F2]'
                                : 'bg-[#0F0F0F] border-[#2E2E2E] text-[#9598A1] hover:text-[#DBDBDB]'
                            }`}
                          >
                            <span>{p.label}</span>
                            <span
                              className={`font-mono font-semibold text-[10px] px-1 rounded ${
                                (paramValues[p.key] ?? p.value) >= 0.5
                                  ? 'bg-[#2962FF] text-white'
                                  : 'bg-[#2E2E2E] text-[#9598A1]'
                              }`}
                            >
                              {(paramValues[p.key] ?? p.value) >= 0.5 ? 'ON' : 'OFF'}
                            </span>
                          </button>
                        ) : (
                          <label
                            key={p.key}
                            className="flex items-center gap-1.5 bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1 text-[11px]"
                          >
                            <span className="text-[#9598A1]">{p.label}</span>
                            <input
                              type="number"
                              min={p.min}
                              max={p.max}
                              step={p.step}
                              value={paramValues[p.key] ?? p.value}
                              onChange={(e) =>
                                setParamValues((prev) => ({ ...prev, [p.key]: Number(e.target.value) }))
                              }
                              className="w-14 bg-transparent text-right font-mono text-[#DBDBDB] focus:outline-none"
                            />
                          </label>
                        )
                      )}
                    </div>
                  )}

                  {/* Code Editor */}
                  <textarea
                    aria-label="Strategy Code Editor"
                    value={codeDraft}
                    onChange={(e) => setCodeDraft(e.target.value)}
                    spellCheck={false}
                    rows={8}
                    className="w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded p-2.5 font-mono text-[11px] leading-relaxed text-[#DBDBDB] focus:outline-none focus:border-[#2962FF]"
                  />
                  {strategyError && (
                    <div className="text-[11px] text-[#F23645] bg-[#F23645]/10 border border-[#F23645]/30 rounded px-2 py-1 font-mono">
                      {strategyError}
                    </div>
                  )}
                </div>

                {/* Right: Backtest Results, Optimizer Table, & Trade List */}
                <div className="space-y-2">
                  {strategyAnalytics && activeStrategyResult ? (
                    <>
                      <div className="flex items-center justify-between text-[11px] px-1">
                        <span className="text-[#DBDBDB] font-semibold">
                          Result: {INSTRUMENTS[activeStrategyResult.symbol].ticker} ({activeStrategyResult.timeframe})
                        </span>
                        <span
                          className={`font-mono text-[10px] px-1.5 py-0.5 rounded uppercase ${
                            activeStrategyResult.provenance === 'synthetic'
                              ? 'bg-[#F59E0B]/15 text-[#F59E0B]'
                              : activeStrategyResult.provenance === 'imported'
                              ? 'bg-[#2962FF]/15 text-[#60A5FA]'
                              : 'bg-[#089981]/15 text-[#089981]'
                          }`}
                        >
                          {activeStrategyResult.provenance === 'synthetic'
                            ? 'synthetic data'
                            : activeStrategyResult.provenance ?? 'real'}
                        </span>
                      </div>

                      <div className="grid grid-cols-4 gap-1.5 font-mono text-[11px] tabular-nums">
                        <div className="bg-[#0F0F0F] border border-[#2E2E2E] rounded p-1.5">
                          <div className="text-[10px] text-[#9598A1] font-sans">Net Profit</div>
                          <div
                            className={`font-semibold ${
                              strategyAnalytics.netProfitUsd >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                            }`}
                          >
                            {strategyAnalytics.netProfitUsd >= 0 ? '+' : ''}$
                            {strategyAnalytics.netProfitUsd.toFixed(0)}
                          </div>
                        </div>
                        <div className="bg-[#0F0F0F] border border-[#2E2E2E] rounded p-1.5">
                          <div className="text-[10px] text-[#9598A1] font-sans">Win Rate</div>
                          <div className="font-semibold text-[#DBDBDB]">
                            {strategyAnalytics.winRatePct}% ({strategyAnalytics.totalTrades})
                          </div>
                        </div>
                        <div className="bg-[#0F0F0F] border border-[#2E2E2E] rounded p-1.5">
                          <div className="text-[10px] text-[#9598A1] font-sans">Profit Factor</div>
                          <div className="font-semibold text-[#DBDBDB]">
                            {strategyAnalytics.profitFactor}
                          </div>
                        </div>
                        <div className="bg-[#0F0F0F] border border-[#2E2E2E] rounded p-1.5">
                          <div className="text-[10px] text-[#9598A1] font-sans">Max DD</div>
                          <div className="font-semibold text-[#F23645]">
                            -{strategyAnalytics.maxDrawdownPct}%
                          </div>
                        </div>
                      </div>

                      <EquityChartSvg
                        curve={strategyAnalytics.equityCurve}
                        startingBalance={startingBalance}
                        title={
                          activeStrategyResult.provenance === 'synthetic'
                            ? 'Equity Curve (synthetic data)'
                            : 'Strategy Equity Curve'
                        }
                      />

                      {/* Strategy Trade List */}
                      <div className="max-h-36 overflow-y-auto border border-[#2E2E2E] rounded bg-[#0F0F0F]">
                        <table className="w-full text-left font-mono text-[10px] tabular-nums">
                          <thead className="sticky top-0 bg-[#1E1E1E] text-[#9598A1]">
                            <tr>
                              <th className="px-2 py-1">#</th>
                              <th className="px-2 py-1">Side</th>
                              <th className="px-2 py-1 text-right">Entry</th>
                              <th className="px-2 py-1 text-right">Exit</th>
                              <th className="px-2 py-1 text-right">Reason</th>
                              <th className="px-2 py-1 text-right">P&amp;L</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#2E2E2E]/50">
                            {activeStrategyResult.trades.map((tr, i) => (
                              <tr key={tr.id}>
                                <td className="px-2 py-1 text-[#9598A1]">{i + 1}</td>
                                <td
                                  className={`px-2 py-1 uppercase font-semibold ${
                                    tr.side === 'buy' ? 'text-[#089981]' : 'text-[#F23645]'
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
                                <td className="px-2 py-1 text-right uppercase text-[#9598A1]">
                                  {tr.exitReason}
                                </td>
                                <td
                                  className={`px-2 py-1 text-right font-semibold ${
                                    tr.pnlUsd >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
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
                    <div className="h-full min-h-[160px] flex flex-col items-center justify-center text-center p-4 border border-[#2E2E2E] rounded bg-[#0F0F0F] text-[#9598A1]">
                      <p className="text-xs text-[#DBDBDB] font-medium mb-1">
                        Ready to test on {INSTRUMENTS[activePane.symbol].ticker} ({activePane.timeframe})
                      </p>
                      <p className="text-[11px]">
                        Strategies run in an isolated Web Worker (10s watchdog) so the UI never freezes.
                      </p>
                    </div>
                  )}

                  {/* Optimizer Results */}
                  {optRows.length > 0 && (
                    <div className="border border-[#2E2E2E] rounded bg-[#0F0F0F] p-2">
                      <div className="text-[11px] font-semibold text-[#DBDBDB] mb-1">
                        Top Parameter Grid Runs (click to apply)
                      </div>
                      <div className="max-h-28 overflow-y-auto space-y-1 font-mono text-[10px]">
                        {optRows.slice(0, 6).map((row, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              setParamValues((prev) => ({ ...prev, ...row.params }));
                              void handleRunStrategy(row.params);
                            }}
                            className="w-full flex items-center justify-between px-2 py-1 rounded hover:bg-[#2E2E2E] text-left"
                          >
                            <span className="text-[#DBDBDB]">
                              {Object.entries(row.params)
                                .map(([k, v]) => `${k}=${v}`)
                                .join(', ')}
                            </span>
                            <span className="text-[#9598A1]">
                              {row.trades}t · {row.winRatePct}%
                            </span>
                            <span className={row.netProfitUsd >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}>
                              {row.netProfitUsd >= 0 ? '+' : ''}${row.netProfitUsd.toFixed(0)}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Screenshot Lightbox Modal */}
      {previewImg && (
        <div
          onClick={closePreview}
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-6"
        >
          <img
            src={previewImg.url}
            alt="Trade chart snapshot"
            className="max-w-full max-h-full rounded border border-[#2E2E2E] shadow-2xl"
          />
        </div>
      )}
    </section>
  );
};
