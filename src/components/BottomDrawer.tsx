import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Database,
  Download,
  Link2,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Sliders,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { Candle, ClosedTrade, DataProvenance, SavedRun, SymbolId, Timeframe } from '../data/types';
import { INSTRUMENTS, formatPrice, invertCandles, isUsdJpySymbol } from '../data/instruments';
import { getImportedChartCandles } from '../data/realDatasetHelpers';
import { fetchChartCandlesWindow, getSymbolProvenance } from '../data/marketClient';
import { persistence } from '../data/db';
import { formatTimestampInTz } from '../chart/transforms';
import { getPositionUnrealized } from '../backtest/broker';
import {
  computePerformanceAnalytics,
} from '../backtest/analytics';
import { AnalyticsTab } from './bottomDrawer/AnalyticsTab';
import {
  ALCHEMIST_STRATEGY_ID,
  AURA_MSNR_STRATEGY_ID,
  OptimizationRow,
} from '../backtest/strategyRunner';
import { optimizeStrategyInWorker, runStrategyInWorker } from '../backtest/strategyWorkerClient';
import {
  getParentHtf,
  getSmtTwinConfig,
  type HtfPoiContext,
  type SmtContext,
} from '../indicators/priceAction';
import { useTradingStore } from '../store/useTradingStore';
import { ProvenanceBadge } from './ProvenanceBadge';

import {
  JOURNAL_PRESET_TAGS,
  MISTAKE_TAGS,
  formatDuration,
  EquityChartSvg,
  RunCompareSvg,
} from './bottomDrawer/Charts';

const fmtPf = (pf: number): string =>
  Number.isFinite(pf) ? pf.toFixed(2) : pf > 0 ? '∞' : '0.00';

const safeTicker = (sym: string): string =>
  (INSTRUMENTS as Record<string, { ticker: string } | undefined>)[sym]?.ticker ?? sym;

function getAuraBacktestHigherTimeframes(tf: Timeframe): Timeframe[] {
  if (tf === '1m' || tf === '3m') return ['4H', '1H', '15m', '5m'];
  if (tf === '5m') return ['4H', '1H', '15m'];
  if (tf === '15m') return ['4H', '1H'];
  if (tf === '30m') return ['1D', '4H', '1H'];
  if (tf === '1H') return ['1D', '4H'];
  if (tf === '4H') return ['1W', '1D'];
  if (tf === '1D') return ['1W'];
  return [];
}

function auraEntryModeToCode(mode: unknown): number {
  const s = String(mode ?? 'hybrid');
  if (s === 'limit_refined') return 1;
  if (s === 'confirm_3step') return 2;
  return 0;
}

function auraCodeToEntryMode(code: number): 'hybrid' | 'limit_refined' | 'confirm_3step' {
  const r = Math.round(code);
  if (r === 1) return 'limit_refined';
  if (r === 2) return 'confirm_3step';
  return 'hybrid';
}

function auraStrategyMapToIndicatorParams(
  stratMap: Record<string, number>,
  baseIndParams: Record<string, number | string | boolean>
): Record<string, number | string | boolean> {
  return {
    ...baseIndParams,
    entryMode: auraCodeToEntryMode(stratMap.entryModeCode ?? auraEntryModeToCode(baseIndParams.entryMode)),
    slPips: stratMap.slPips ?? Number(baseIndParams.slPips ?? 30),
    refinedSlPips: stratMap.refinedSlPips ?? Number(baseIndParams.refinedSlPips ?? 15),
    targetRR: stratMap.targetRR ?? Number(baseIndParams.targetRR ?? 0),
    minRR: stratMap.minRR ?? Number(baseIndParams.minRR ?? 2.0),
    swingLength: stratMap.swingLength ?? Number(baseIndParams.swingLength ?? 3),
    require50Filter: (stratMap.require50Filter ?? 1) >= 0.5,
    enforceTurtleSoupAV: (stratMap.enforceTurtleSoupAV ?? 1) >= 0.5,
    requireRefinedOnly: (stratMap.requireRefinedOnly ?? 0) >= 0.5,
  };
}

const ALCHEMIST_NUM_KEYS = [
  'targetRR',
  'minRR',
  'swingLength',
  'slAtrBuffer',
  'minRiskAtr',
  'maxRiskAtr',
  'discountMax',
  'cooldownBars',
  'asiaStartUtc',
  'asiaEndUtc',
  'qtUtcOffset',
] as const;

const ALCHEMIST_BOOL_KEYS = [
  'allowAsia',
  'allowLondon',
  'allowNewYorkAm',
  'allowNewYorkPm',
  'requireTrendBias',
  'requireRejectionConfirm',
  'requireInducement',
  'requireSessionSetup',
  'requireQuarterlyTheory',
  'requireSmt',
  'refineFromHtf',
  'avoidHvnChop',
] as const;

const ALCHEMIST_OPTIMIZED_MAP: Record<string, number> = {
  targetRR: 3.0,
  minRR: 1.8,
  swingLength: 2,
  slAtrBuffer: 0.35,
  minRiskAtr: 0.8,
  maxRiskAtr: 3.5,
  discountMax: 65,
  partialRR: 1.2,
  cooldownBars: 4,
  asiaStartUtc: 0,
  asiaEndUtc: 5,
  qtUtcOffset: -4,
  riskPct: 1,
  allowAsia: 0,
  allowLondon: 1,
  allowNewYorkAm: 1,
  allowNewYorkPm: 1,
  requireTrendBias: 1,
  requireRejectionConfirm: 1,
  requireInducement: 1,
  requireSessionSetup: 0,
  requireQuarterlyTheory: 0,
  requireSmt: 0,
  refineFromHtf: 0,
  avoidHvnChop: 0,
  usePartialBe: 1,
};

function indicatorParamsToStrategyMap(
  indParams: Record<string, number | string | boolean>,
  baseMap: Record<string, number>
): Record<string, number> {
  const next: Record<string, number> = { ...baseMap };
  for (const k of ALCHEMIST_NUM_KEYS) {
    const raw = indParams[k];
    if (raw != null && Number.isFinite(Number(raw))) next[k] = Number(raw);
  }
  for (const k of ALCHEMIST_BOOL_KEYS) {
    const raw =
      k === 'requireSessionSetup' && indParams.requireSessionSetup === undefined
        ? indParams.requireAsiaKillzone
        : indParams[k];
    if (raw !== undefined) next[k] = raw === false || raw === 0 ? 0 : 1;
  }
  return next;
}

function strategyMapToIndicatorParams(
  stratMap: Record<string, number>,
  baseIndParams: Record<string, number | string | boolean>
): Record<string, number | string | boolean> {
  const next: Record<string, number | string | boolean> = { ...baseIndParams };
  for (const k of ALCHEMIST_NUM_KEYS) {
    if (stratMap[k] != null && Number.isFinite(stratMap[k])) next[k] = stratMap[k];
  }
  for (const k of ALCHEMIST_BOOL_KEYS) {
    if (stratMap[k] != null) next[k] = stratMap[k] >= 0.5;
  }
  return next;
}

export const BottomDrawer: React.FC = () => {
  const open = useTradingStore((s) => s.bottomDrawerOpen);
  const tab = useTradingStore((s) => s.bottomDrawerTab);
  const height = useTradingStore((s) => s.bottomDrawerHeight);
  const balance = useTradingStore((s) => s.balance);
  const startingBalance = useTradingStore((s) => s.startingBalance);
  const positions = useTradingStore((s) => s.positions);
  const pendingOrders = useTradingStore((s) => s.pendingOrders);
  const closedTrades = useTradingStore((s) => s.closedTrades);
  const orderHistory = useTradingStore((s) => s.orderHistory);
  const orderPanelPrefs = useTradingStore((s) => s.orderPanelPrefs);
  const savedRuns = useTradingStore((s) => s.savedRuns);
  const viewingRunId = useTradingStore((s) => s.viewingRunId);
  const strategies = useTradingStore((s) => s.strategies);
  const activeStrategyResult = useTradingStore((s) => s.activeStrategyResult);
  const indicators = useTradingStore((s) => s.indicators);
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
  const addIndicator = useTradingStore((s) => s.addIndicator);
  const updateIndicator = useTradingStore((s) => s.updateIndicator);
  const movePositionToBreakeven = useTradingStore((s) => s.movePositionToBreakeven);
  const closePosition = useTradingStore((s) => s.closePosition);
  const reversePosition = useTradingStore((s) => s.reversePosition);
  const flattenAllPositions = useTradingStore((s) => s.flattenAllPositions);
  const cancelPendingOrder = useTradingStore((s) => s.cancelPendingOrder);
  const clearOrderHistory = useTradingStore((s) => s.clearOrderHistory);
  const openChartSettingsTab = useTradingStore((s) => s.openChartSettingsTab);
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
  const [historyFilter, setHistoryFilter] = useState<
    'all' | 'placed' | 'tp' | 'sl' | 'filled' | 'modified' | 'closed'
  >('all');

  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];
  const isBlindHidden = replayActive && blindMode && !blindRevealed;
  const activeProvenance = activePane
    ? getSymbolProvenance(activePane.symbol, customDatasets, demoModeEnabled)
    : 'none';

  // Journal filter state
  const [filterSession, setFilterSession] = useState<string>('ALL');
  const [filterDirection, setFilterDirection] = useState<'ALL' | 'buy' | 'sell'>('ALL');
  const [filterTag, setFilterTag] = useState<string>('ALL');
  const [filterHour, setFilterHour] = useState<string>('ALL');

  // Runs comparison selection (max 2)
  const [compareRunIds, setCompareRunIds] = useState<string[]>([]);

  // Lazy screenshot preview (Object URL revoked cleanly on close/unmount)
  const [previewImg, setPreviewImg] = useState<{ url: string; revoke: boolean } | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!previewImg) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setPreviewImg(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (previewImg.revoke) {
        URL.revokeObjectURL(previewImg.url);
      }
    };
  }, [previewImg]);

  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
    };
  }, []);

  const closePreview = () => {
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
  const [selectedStratId, setSelectedStratId] = useState(
    () =>
      strategies.find((s) => s.id === AURA_MSNR_STRATEGY_ID)?.id ??
      strategies[0]?.id ??
      AURA_MSNR_STRATEGY_ID
  );
  const [syncWithAlchemistIndicator, setSyncWithAlchemistIndicator] = useState(true);
  const alchemistInd = useMemo(
    () => indicators.find((i) => i.type === 'alchemist_entries') ?? null,
    [indicators]
  );
  const auraEntryInd = useMemo(
    () => indicators.find((i) => i.type === 'aura_entry_confirm') ?? null,
    [indicators]
  );
  const activeStrategy = strategies.find((s) => s.id === selectedStratId) ?? strategies[0];
  const [codeDraft, setCodeDraft] = useState(activeStrategy?.code || '');
  const [paramValues, setParamValues] = useState<Record<string, number>>(() => {
    const map: Record<string, number> = {};
    for (const p of activeStrategy?.params || []) map[p.key] = p.value;
    if (activeStrategy?.id === ALCHEMIST_STRATEGY_ID && alchemistInd) {
      return indicatorParamsToStrategyMap(alchemistInd.params, map);
    }
    return map;
  });
  const [strategyRunning, setStrategyRunning] = useState(false);
  const [strategyError, setStrategyError] = useState<string | null>(null);
  const [optRows, setOptRows] = useState<OptimizationRow[]>([]);

  useEffect(() => {
    if (!strategies.length) return;
    if (!strategies.some((s) => s.id === selectedStratId)) {
      const fallback = strategies.find((s) => s.id === AURA_MSNR_STRATEGY_ID) ?? strategies[0];
      setSelectedStratId(fallback.id);
      setCodeDraft(fallback.code);
      const map: Record<string, number> = {};
      for (const p of fallback.params) map[p.key] = p.value;
      setParamValues(
        fallback.id === ALCHEMIST_STRATEGY_ID && alchemistInd
          ? indicatorParamsToStrategyMap(alchemistInd.params, map)
          : map
      );
    }
  }, [strategies, selectedStratId, alchemistInd]);

  useEffect(() => {
    if (
      selectedStratId === ALCHEMIST_STRATEGY_ID &&
      syncWithAlchemistIndicator &&
      alchemistInd
    ) {
      setParamValues((prev) => indicatorParamsToStrategyMap(alchemistInd.params, prev));
    }
  }, [selectedStratId, syncWithAlchemistIndicator, alchemistInd?.params]);

  const handleSelectStrategy = (id: string) => {
    setSelectedStratId(id);
    const s = strategies.find((x) => x.id === id);
    if (s && activePane) {
      setCodeDraft(s.code);
      const map: Record<string, number> = {};
      for (const p of s.params) map[p.key] = p.value;
      setParamValues(
        id === ALCHEMIST_STRATEGY_ID && syncWithAlchemistIndicator && alchemistInd
          ? indicatorParamsToStrategyMap(alchemistInd.params, map)
          : map
      );
      setStrategyError(null);
      setOptRows([]);
    }
  };

  // Current prices for unrealized P&L (skip work when no open positions)
  const totalUnrealized = useMemo(() => {
    if (positions.length === 0) return 0;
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
    if (!open || tab !== 'journal') return [];
    const set = new Set<string>();
    for (const t of journalSourceTrades) {
      for (const tg of t.tags) set.add(tg);
    }
    return Array.from(set).sort();
  }, [open, tab, journalSourceTrades]);

  const filteredJournalTrades = useMemo(() => {
    if (!open || tab !== 'journal') return journalSourceTrades;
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
  }, [open, tab, journalSourceTrades, filterSession, filterDirection, filterTag, filterHour]);

  const analytics = useMemo(
    () =>
      open && tab === 'analytics'
        ? computePerformanceAnalytics(journalSourceTrades, journalStartingBalance)
        : null,
    [open, tab, journalSourceTrades, journalStartingBalance]
  );

  const strategyAnalytics = useMemo(
    () =>
      open && tab === 'strategy' && activeStrategyResult
        ? computePerformanceAnalytics(activeStrategyResult.trades, startingBalance)
        : null,
    [open, tab, activeStrategyResult, startingBalance]
  );

  const loadSeriesForBacktest = async (
    symbol: SymbolId,
    timeframe: Timeframe,
    limit: number
  ): Promise<Candle[]> => {
    const prov = getSymbolProvenance(symbol, customDatasets, demoModeEnabled);
    if (prov === 'none') return [];
    if (prov === 'real') {
      const res = await fetchChartCandlesWindow({
        symbol,
        tf: timeframe,
        asOf: replayActive ? replayTimestamp : null,
        limit,
      });
      return res.candles;
    }
    return getImportedChartCandles(
      symbol,
      timeframe,
      replayActive ? replayTimestamp : null,
      customDatasets[symbol]
    );
  };

  const loadAlchemistContexts = async (
    symbol: SymbolId,
    timeframe: Timeframe
  ): Promise<{ smtContext: SmtContext | null; htfContext: HtfPoiContext | null }> => {
    let smtContext: SmtContext | null = null;
    const twinCfg = getSmtTwinConfig(symbol);
    if (twinCfg) {
      let twinCandles = await loadSeriesForBacktest(twinCfg.twin, timeframe, 2000);
      if (twinCandles.length >= 20) {
        smtContext = { twinSymbol: twinCfg.twin, inverse: twinCfg.inverse, candles: twinCandles };
      } else if (twinCfg.fallbackTwin) {
        twinCandles = await loadSeriesForBacktest(twinCfg.fallbackTwin, timeframe, 2000);
        if (twinCandles.length >= 20) {
          smtContext = {
            twinSymbol: twinCfg.fallbackTwin,
            inverse: Boolean(twinCfg.fallbackInverse),
            candles: twinCandles,
          };
        }
      }
    }

    let htfContext: HtfPoiContext | null = null;
    const htf = getParentHtf(timeframe);
    if (htf) {
      const htfCandles = await loadSeriesForBacktest(symbol, htf, 600);
      if (htfCandles.length >= 10) {
        htfContext = { timeframe: htf, candles: htfCandles };
      }
    }

    return { smtContext, htfContext };
  };

  const loadAuraMtfContext = async (
    symbol: SymbolId,
    timeframe: Timeframe
  ): Promise<{
    htfCandlesByTf: Partial<Record<Timeframe, Candle[]>>;
    higherTimeframes: Timeframe[];
  }> => {
    const higherTfs = getAuraBacktestHigherTimeframes(timeframe);
    const htfCandlesByTf: Partial<Record<Timeframe, Candle[]>> = {};
    await Promise.all(
      higherTfs.map(async (htf) => {
        const series = await loadSeriesForBacktest(symbol, htf, 600);
        if (series.length >= 6) {
          htfCandlesByTf[htf] =
            isUsdJpySymbol(symbol) && activePane?.invertJpyUsd ? invertCandles(series) : series;
        }
      })
    );
    return { htfCandlesByTf, higherTimeframes: higherTfs };
  };

  const loadCandlesForStrategy = async (): Promise<{
    candles: Candle[];
    provenance: DataProvenance;
  } | null> => {
    if (!activePane) return null;
    const prov = getSymbolProvenance(activePane.symbol, customDatasets, demoModeEnabled);
    if (prov === 'none') {
      setStrategyError(
        isBlindHidden
          ? 'No real market data loaded for this session. Sync real data in Data Manager or import a CSV.'
          : `No real market data loaded for ${safeTicker(activePane.symbol)}. Sync real data in Data Manager or import a CSV.`
      );
      return null;
    }
    let candles: Candle[];
    if (prov === 'real') {
      const res = await fetchChartCandlesWindow({
        symbol: activePane.symbol,
        tf: activePane.timeframe,
        asOf: replayActive ? replayTimestamp : null,
        limit: 2000,
      });
      candles = res.candles;
    } else {
      candles = getImportedChartCandles(
        activePane.symbol,
        activePane.timeframe,
        replayActive ? replayTimestamp : null,
        customDatasets[activePane.symbol]
      );
    }
    if (isUsdJpySymbol(activePane.symbol) && activePane.invertJpyUsd) {
      candles = invertCandles(candles);
    }
    if (candles.length < 20) {
      setStrategyError(
        `Not enough candle data to backtest (${candles.length} bars loaded; need at least 20).`
      );
      return null;
    }
    return { candles, provenance: prov };
  };

  const handleRunStrategy = async (overrideParams?: Record<string, number>) => {
    if (!activePane || !activeStrategy || strategyRunning) return;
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

      const extraCtx =
        updatedStrat.id === ALCHEMIST_STRATEGY_ID
          ? await loadAlchemistContexts(activePane.symbol, activePane.timeframe)
          : { smtContext: null, htfContext: null };

      const auraMtf =
        updatedStrat.id === AURA_MSNR_STRATEGY_ID
          ? await loadAuraMtfContext(activePane.symbol, activePane.timeframe)
          : null;

      const { result, error } = await runStrategyInWorker({
        strategy: updatedStrat,
        symbol: activePane.symbol,
        timeframe: activePane.timeframe,
        candles: loaded.candles,
        startingBalance,
        friction: frictions[activePane.symbol],
        smtContext: extraCtx.smtContext,
        htfContext: extraCtx.htfContext,
        htfCandlesByTf: auraMtf?.htfCandlesByTf ?? null,
        higherTimeframes: auraMtf?.higherTimeframes ?? null,
      });

      if (error) {
        setStrategyError(error);
      } else {
        setStrategyError(null);
        setActiveStrategyResult({ ...result, provenance: loaded.provenance });
        showToast(
          isBlindHidden
            ? `Strategy complete (${loaded.provenance}): ${result.trades.length} trades (${activePane.timeframe})`
            : `Strategy complete (${loaded.provenance}): ${result.trades.length} trades on ${safeTicker(activePane.symbol)} (${activePane.timeframe})`
        );
      }
    } catch (err) {
      setStrategyError(err instanceof Error ? err.message : String(err));
    } finally {
      setStrategyRunning(false);
    }
  };

  const handleOptimize = async () => {
    if (!activePane || !activeStrategy || strategyRunning) return;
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

      const extraCtx =
        updatedStrat.id === ALCHEMIST_STRATEGY_ID
          ? await loadAlchemistContexts(activePane.symbol, activePane.timeframe)
          : { smtContext: null, htfContext: null };

      const auraMtf =
        updatedStrat.id === AURA_MSNR_STRATEGY_ID
          ? await loadAuraMtfContext(activePane.symbol, activePane.timeframe)
          : null;

      const { rows, error } = await optimizeStrategyInWorker({
        strategy: updatedStrat,
        symbol: activePane.symbol,
        timeframe: activePane.timeframe,
        candles: loaded.candles,
        startingBalance,
        friction: frictions[activePane.symbol],
        smtContext: extraCtx.smtContext,
        htfContext: extraCtx.htfContext,
        htfCandlesByTf: auraMtf?.htfCandlesByTf ?? null,
        higherTimeframes: auraMtf?.higherTimeframes ?? null,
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
    const csvCell = (s: string) => `"${s.replace(/"/g, '""')}"`;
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
        csvCell(t.tags.join('|')),
        csvCell((t.mistakes || []).join('|')),
        csvCell((t.checklist || []).join('|')),
        csvCell(t.notes || ''),
      ].join(',')
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `quantreplay_journal_${Date.now()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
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

  // Drag handle to resize drawer height (pointer capture + cancel + unmount cleanup)
  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    resizeCleanupRef.current?.();
    const target = e.currentTarget;
    const pointerId = e.pointerId;
    try {
      target.setPointerCapture(pointerId);
    } catch {
      // ignore if capture unsupported
    }
    const startY = e.clientY;
    const startH = height;
    const maxH = Math.max(160, Math.floor((typeof window !== 'undefined' ? window.innerHeight : 800) * 0.78));
    const onMove = (ev: PointerEvent) => {
      const next = Math.max(120, Math.min(maxH, startH + (startY - ev.clientY)));
      setBottomDrawerHeight(next);
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
      window.removeEventListener('blur', cleanup);
      try {
        if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
      } catch {
        // ignore
      }
      if (resizeCleanupRef.current === cleanup) resizeCleanupRef.current = null;
    };
    resizeCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
    window.addEventListener('blur', cleanup);
  };

  if (!activePane) return null;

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
          className="h-1.5 -mt-0.5 cursor-ns-resize touch-none hover:bg-[#2962FF]/60 transition-colors shrink-0"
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
                        ['history', `Order & SL/TP History`, orderHistory.length || closedTrades.length],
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
                      onClick={() => openChartSettingsTab('trading')}
                      title="One-Click, Auto SL/TP, Auto Break-Even & Trailing Stop Settings"
                      className="px-2 py-1 rounded bg-[#1E1E1E] hover:bg-[#2E2E2E] border border-[#2E2E2E] text-[#DBDBDB] text-[11px] font-medium transition-colors"
                    >
                      Trading Settings
                    </button>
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
                      <div className="text-[11px] text-[#9598A1]">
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
                                    onClick={() => {
                                      if (orderPanelPrefs.confirmClose) {
                                        requestConfirm({
                                          title: `Close ${INSTRUMENTS[pos.symbol].ticker} Position?`,
                                          message: `Close ${pos.side.toUpperCase()} ${pos.lots.toFixed(2)} lots @ market?`,
                                          confirmLabel: 'Close Position',
                                          danger: true,
                                          onConfirm: () => closePosition(pos.id, 1),
                                        });
                                      } else {
                                        closePosition(pos.id, 1);
                                      }
                                    }}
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

                {/* Sub-Tab 3: Persisted Order Placement & SL/TP Hit History */}
                {tradeSubTab === 'history' && (() => {
                  const filteredHistory = orderHistory.filter((ev) => {
                    if (historyFilter === 'all') return true;
                    if (historyFilter === 'placed') return ev.kind === 'order_placed';
                    if (historyFilter === 'tp') return ev.kind === 'tp_hit';
                    if (historyFilter === 'sl') return ev.kind === 'sl_hit';
                    if (historyFilter === 'filled') return ev.kind === 'order_filled';
                    if (historyFilter === 'modified') {
                      return (
                        ev.kind === 'sl_tp_modified' ||
                        ev.kind === 'breakeven_triggered' ||
                        ev.kind === 'trailing_sl_moved'
                      );
                    }
                    return (
                      ev.kind === 'position_closed' ||
                      ev.kind === 'partial_close' ||
                      ev.kind === 'order_cancelled'
                    );
                  });

                  const badgeForKind = (kind: typeof orderHistory[number]['kind']) => {
                    switch (kind) {
                      case 'order_placed':
                        return { label: 'PLACED', cls: 'bg-[#2962FF]/15 text-[#7CA8FF] border-[#2962FF]/35' };
                      case 'order_filled':
                        return { label: 'FILLED', cls: 'bg-[#089981]/15 text-[#26A69A] border-[#089981]/35' };
                      case 'tp_hit':
                        return { label: 'TP HIT', cls: 'bg-[#089981]/20 text-[#10B981] border-[#089981]/50' };
                      case 'sl_hit':
                        return { label: 'SL HIT', cls: 'bg-[#F23645]/20 text-[#F87171] border-[#F23645]/50' };
                      case 'breakeven_triggered':
                        return { label: 'BREAK-EVEN', cls: 'bg-[#F59E0B]/15 text-[#FBBF24] border-[#F59E0B]/40' };
                      case 'trailing_sl_moved':
                        return { label: 'TRAIL SL', cls: 'bg-[#F59E0B]/15 text-[#FBBF24] border-[#F59E0B]/40' };
                      case 'sl_tp_modified':
                        return { label: 'SL/TP MOD', cls: 'bg-[#2E2E2E] text-[#DBDBDB] border-[#3D3D3D]' };
                      case 'order_cancelled':
                        return { label: 'CANCELLED', cls: 'bg-[#2E2E2E] text-[#9598A1] border-[#3D3D3D]' };
                      case 'partial_close':
                        return { label: 'PARTIAL', cls: 'bg-[#A78BFA]/15 text-[#C4B5FD] border-[#A78BFA]/35' };
                      default:
                        return { label: 'CLOSED', cls: 'bg-[#2E2E2E] text-[#DBDBDB] border-[#3D3D3D]' };
                    }
                  };

                  const exportOrderHistoryCsv = () => {
                    if (filteredHistory.length === 0) return;
                    const header = 'Time,Event,Symbol,Side,Type,Lots,Price,SL,TP,PnL_USD,Pips,R,Source,Note';
                    const rows = filteredHistory.map((ev) =>
                      [
                        formatTimestampInTz(ev.timestamp, timezone, true),
                        ev.kind,
                        ev.symbol,
                        ev.side,
                        ev.orderType,
                        ev.lots,
                        ev.price,
                        ev.stopLoss ?? '',
                        ev.takeProfit ?? '',
                        ev.pnlUsd ?? '',
                        ev.pnlPips ?? '',
                        ev.rMultiple ?? '',
                        `"${(ev.source ?? '').replace(/"/g, '""')}"`,
                        `"${(ev.note ?? '').replace(/"/g, '""')}"`,
                      ].join(',')
                    );
                    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `order_sl_tp_history_${Date.now()}.csv`;
                    a.click();
                    URL.revokeObjectURL(url);
                  };

                  const tpHits = orderHistory.filter((e) => e.kind === 'tp_hit').length;
                  const slHits = orderHistory.filter((e) => e.kind === 'sl_hit').length;
                  const placedCount = orderHistory.filter((e) => e.kind === 'order_placed').length;

                  return (
                    <div data-testid="order-history-panel" className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1">
                          {(
                            [
                              ['all', `All (${orderHistory.length})`],
                              ['placed', `Placed (${placedCount})`],
                              ['tp', `TP Hit (${tpHits})`],
                              ['sl', `SL Hit (${slHits})`],
                              ['filled', 'Filled'],
                              ['modified', 'BE / Trail / Mod'],
                              ['closed', 'Closed'],
                            ] as const
                          ).map(([fId, fLabel]) => (
                            <button
                              key={fId}
                              type="button"
                              onClick={() => setHistoryFilter(fId)}
                              className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                                historyFilter === fId
                                  ? 'bg-[#2962FF] text-white'
                                  : 'bg-[#141414] border border-[#2E2E2E] text-[#9598A1] hover:text-[#DBDBDB]'
                              }`}
                            >
                              {fLabel}
                            </button>
                          ))}
                        </div>
                        {orderHistory.length > 0 && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={exportOrderHistoryCsv}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#1E1E1E] hover:bg-[#2E2E2E] border border-[#2E2E2E] text-[11px] text-[#DBDBDB]"
                            >
                              <Download className="w-3 h-3" />
                              CSV
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                requestConfirm({
                                  title: 'Clear Order & SL/TP History?',
                                  message: `Clear all ${orderHistory.length} saved order, SL hit, and TP hit log entries?`,
                                  confirmLabel: 'Clear History',
                                  danger: true,
                                  onConfirm: () => clearOrderHistory(),
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#F23645]/12 hover:bg-[#F23645]/25 text-[11px] text-[#F23645]"
                            >
                              <Trash2 className="w-3 h-3" />
                              Clear
                            </button>
                          </div>
                        )}
                      </div>

                      {filteredHistory.length === 0 ? (
                        <div className="py-6 text-center text-[#9598A1] border border-[#2E2E2E] rounded bg-[#0F0F0F]/50">
                          {orderHistory.length === 0
                            ? 'No saved order placements or SL/TP hits yet. Orders placed from 1-Click, Price Scale +, or Order Panel are recorded here automatically.'
                            : 'No events match this filter.'}
                        </div>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-[11.5px] tabular-nums">
                            <thead>
                              <tr className="text-[#9598A1] border-b border-[#2E2E2E]">
                                <th className="py-1.5 pr-2.5 font-medium">Time</th>
                                <th className="py-1.5 pr-2.5 font-medium">Event</th>
                                <th className="py-1.5 pr-2.5 font-medium">Symbol</th>
                                <th className="py-1.5 pr-2.5 font-medium">Order</th>
                                <th className="py-1.5 pr-2.5 text-right font-medium">Lots</th>
                                <th className="py-1.5 pr-2.5 text-right font-medium">Price</th>
                                <th className="py-1.5 pr-2.5 text-right font-medium">SL / TP</th>
                                <th className="py-1.5 pr-2.5 font-medium">Source</th>
                                <th className="py-1.5 text-right font-medium">P&amp;L</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#2E2E2E]/60">
                              {filteredHistory.slice(0, 100).map((ev) => {
                                const badge = badgeForKind(ev.kind);
                                return (
                                  <tr key={ev.id} data-testid="order-history-row" className="hover:bg-[#1E1E1E]">
                                    <td className="py-1.5 pr-2.5 text-[#9598A1] whitespace-nowrap">
                                      {formatTimestampInTz(ev.timestamp, timezone, true)}
                                    </td>
                                    <td className="py-1.5 pr-2.5 whitespace-nowrap">
                                      <span
                                        className={`inline-block px-1.5 py-0.5 rounded border text-[10px] font-semibold ${badge.cls}`}
                                      >
                                        {badge.label}
                                      </span>
                                    </td>
                                    <td className="py-1.5 pr-2.5 font-semibold text-[#F2F2F2] whitespace-nowrap">
                                      {isBlindHidden ? 'HIDDEN' : INSTRUMENTS[ev.symbol].ticker}
                                    </td>
                                    <td
                                      className={`py-1.5 pr-2.5 font-semibold uppercase whitespace-nowrap ${
                                        ev.side === 'buy' ? 'text-[#2962FF]' : 'text-[#F23645]'
                                      }`}
                                    >
                                      {ev.side} {ev.orderType !== 'market' ? ev.orderType : ''}
                                    </td>
                                    <td className="py-1.5 pr-2.5 text-right">{ev.lots.toFixed(2)}</td>
                                    <td className="py-1.5 pr-2.5 text-right text-[#F2F2F2]">
                                      {formatPrice(ev.price, ev.symbol)}
                                    </td>
                                    <td className="py-1.5 pr-2.5 text-right text-[11px] whitespace-nowrap">
                                      <span className="text-[#F23645]">
                                        {ev.stopLoss != null ? formatPrice(ev.stopLoss, ev.symbol) : '—'}
                                      </span>
                                      <span className="text-[#848794] mx-1">/</span>
                                      <span className="text-[#089981]">
                                        {ev.takeProfit != null ? formatPrice(ev.takeProfit, ev.symbol) : '—'}
                                      </span>
                                    </td>
                                    <td className="py-1.5 pr-2.5 text-[#9598A1] truncate max-w-[130px]" title={ev.note || ev.source}>
                                      {ev.source || '—'}
                                    </td>
                                    <td
                                      className={`py-1.5 text-right font-semibold whitespace-nowrap ${
                                        ev.pnlUsd == null
                                          ? 'text-[#9598A1]'
                                          : ev.pnlUsd >= 0
                                          ? 'text-[#089981]'
                                          : 'text-[#F23645]'
                                      }`}
                                    >
                                      {ev.pnlUsd != null
                                        ? `${ev.pnlUsd >= 0 ? '+' : ''}$${ev.pnlUsd.toFixed(2)}`
                                        : '—'}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })()}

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
          {tab === 'analytics' && analytics && (
            <AnalyticsTab analytics={analytics} startingBalance={journalStartingBalance} />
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
                          <td className="px-2.5 py-1 text-right">{fmtPf(comparedRuns[0].profitFactor)}</td>
                          <td className="px-2.5 py-1 text-right">{fmtPf(comparedRuns[1].profitFactor)}</td>
                        </tr>
                        <tr>
                          <td className="px-2.5 py-1 text-[#9598A1]">Max Drawdown</td>
                          <td className="px-2.5 py-1 text-right text-[#F23645]">-{Math.abs(comparedRuns[0].maxDrawdownPct)}%</td>
                          <td className="px-2.5 py-1 text-right text-[#F23645]">-{Math.abs(comparedRuns[1].maxDrawdownPct)}%</td>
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
                              {maskRun ? 'HIDDEN' : `${safeTicker(run.symbol)} ${run.timeframe}`}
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
                                  className="ml-1 text-[10px] text-[#F59E0B]"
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
                              {run.winRatePct}% · {fmtPf(run.profitFactor)}
                            </td>
                            <td className="py-1.5 pr-2 text-right text-[#F23645]">
                              -{Math.abs(run.maxDrawdownPct)}%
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
                    {activeStrategy && (
                      <button
                        type="button"
                        onClick={() => {
                          const map: Record<string, number> = {};
                          for (const p of activeStrategy.params) map[p.key] = p.value;
                          setParamValues(map);
                          setCodeDraft(activeStrategy.code);
                          setStrategyError(null);
                          showToast('Reset strategy parameters to defaults');
                        }}
                        title="Reset Strategy Parameters"
                        aria-label="Reset Strategy Parameters"
                        className="p-1.5 rounded bg-[#2E2E2E] hover:bg-[#3D3D3D] text-[#9598A1] hover:text-[#DBDBDB]"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}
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

                  {/* Aura Forex MSNR SAXO Preset & Chart Indicator Sync Banner */}
                  {activeStrategy && selectedStratId === AURA_MSNR_STRATEGY_ID && (
                    <div
                      data-testid="aura-msnr-sync-banner"
                      className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded bg-[#2962FF]/10 border border-[#2962FF]/35 text-[11px]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Sparkles className="w-3.5 h-3.5 shrink-0 text-[#60A5FA]" />
                        <div className="min-w-0">
                          <span className="font-semibold text-[#F2F2F2]">
                            Aura MSNR (L1–L12)
                          </span>
                          <span className="ml-1.5 text-[10px] text-[#93C5FD]">
                            {activePane.symbol.startsWith('SAXO:')
                              ? `SAXO Feed Active (${activePane.symbol})`
                              : 'Optimized for SAXO:XAUUSD · HTF→LTF Refine + Pips SL'}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {!activePane.symbol.startsWith('SAXO:') && (
                          <button
                            type="button"
                            onClick={() => {
                              setPaneSymbol(activePane.id, 'SAXO:XAUUSD');
                              showToast('Switched chart to SAXO:XAUUSD (Aura Forex recommended feed)');
                            }}
                            className="px-2 py-0.5 rounded bg-[#F59E0B]/20 hover:bg-[#F59E0B]/30 border border-[#F59E0B]/50 text-[#FDE047] text-[10px] font-semibold"
                          >
                            Switch to SAXO:XAUUSD
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setParamValues((prev) => ({
                              ...prev,
                              slPips: 20,
                              refinedSlPips: 10,
                              entryModeCode: 0,
                              require50Filter: 1,
                              enforceTurtleSoupAV: 1,
                            }));
                            showToast('Applied Lecture 11 Sniper SL preset (10p refined / 20p std)');
                          }}
                          className="px-2 py-0.5 rounded bg-[#1A1D24] hover:bg-[#2E2E2E] border border-[#2E2E2E] text-[#DBDBDB] text-[10px] font-medium"
                        >
                          Sniper 10p/20p
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setParamValues((prev) => ({
                              ...prev,
                              slPips: 30,
                              refinedSlPips: 15,
                              entryModeCode: 0,
                              require50Filter: 1,
                              enforceTurtleSoupAV: 1,
                            }));
                            showToast('Applied Aura Default SL preset (15p refined / 30p std)');
                          }}
                          className="px-2 py-0.5 rounded bg-[#1A1D24] hover:bg-[#2E2E2E] border border-[#2E2E2E] text-[#DBDBDB] text-[10px] font-medium"
                        >
                          Default 15p/30p
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (auraEntryInd) {
                              updateIndicator(auraEntryInd.id, {
                                params: auraStrategyMapToIndicatorParams(
                                  paramValues,
                                  auraEntryInd.params
                                ),
                              });
                              showToast('Synced Strategy Tester settings to Aura Entry chart indicator');
                            } else {
                              addIndicator('aura_entry_confirm');
                              const created = useTradingStore
                                .getState()
                                .indicators.find((i) => i.type === 'aura_entry_confirm');
                              if (created) {
                                updateIndicator(created.id, {
                                  params: auraStrategyMapToIndicatorParams(
                                    paramValues,
                                    created.params
                                  ),
                                });
                              }
                              showToast('Added Aura Entry + 50% Fib indicator synced with Strategy Tester');
                            }
                          }}
                          className="px-2 py-0.5 rounded bg-[#2962FF]/25 hover:bg-[#2962FF]/40 border border-[#2962FF]/60 text-[#93C5FD] text-[10px] font-medium"
                        >
                          Apply to Chart
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Two-Way Sync Banner for Alchemist ISC 1.0 */}
                  {activeStrategy && selectedStratId === ALCHEMIST_STRATEGY_ID && (
                    <div
                      data-testid="alchemist-sync-banner"
                      className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded bg-[#089981]/10 border border-[#089981]/30 text-[11px]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Link2 className={`w-3.5 h-3.5 shrink-0 ${alchemistInd && syncWithAlchemistIndicator ? 'text-[#26A69A]' : 'text-[#9598A1]'}`} />
                        <div className="min-w-0">
                          <span className="font-semibold text-[#F2F2F2]">
                            {alchemistInd
                              ? syncWithAlchemistIndicator
                                ? 'Synced with Chart Indicator'
                                : 'Manual Override'
                              : 'Indicator Not on Chart'}
                          </span>
                          <span className="ml-1.5 text-[10px] text-[#9598A1]">
                            {alchemistInd
                              ? '22 shared params linked'
                              : 'Click Apply to Chart to sync live'}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            const next = !syncWithAlchemistIndicator;
                            setSyncWithAlchemistIndicator(next);
                            if (next && alchemistInd) {
                              setParamValues((prev) =>
                                indicatorParamsToStrategyMap(alchemistInd.params, prev)
                              );
                            }
                          }}
                          className={`px-2 py-0.5 rounded text-[10px] font-medium border transition-colors ${
                            syncWithAlchemistIndicator
                              ? 'bg-[#089981]/25 border-[#089981]/60 text-[#E6F7F4]'
                              : 'bg-[#1A1D24] border-[#2E2E2E] text-[#9598A1] hover:text-[#DBDBDB]'
                          }`}
                        >
                          Auto-Sync {syncWithAlchemistIndicator ? 'ON' : 'OFF'}
                        </button>
                        {alchemistInd && (
                          <button
                            type="button"
                            onClick={() => {
                              setParamValues((prev) =>
                                indicatorParamsToStrategyMap(alchemistInd.params, prev)
                              );
                              setSyncWithAlchemistIndicator(true);
                              showToast('Pulled settings from Alchemist chart indicator');
                            }}
                            className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#1E1E1E] hover:bg-[#2E2E2E] border border-[#2E2E2E] text-[#DBDBDB] text-[10px] font-medium"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>Pull from Chart</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (alchemistInd) {
                              updateIndicator(alchemistInd.id, {
                                params: strategyMapToIndicatorParams(
                                  paramValues,
                                  alchemistInd.params
                                ),
                              });
                              setSyncWithAlchemistIndicator(true);
                              showToast('Applied Strategy Tester settings to Alchemist chart indicator');
                            } else {
                              addIndicator('alchemist_entries');
                              const created = useTradingStore
                                .getState()
                                .indicators.find((i) => i.type === 'alchemist_entries');
                              if (created) {
                                updateIndicator(created.id, {
                                  params: strategyMapToIndicatorParams(
                                    paramValues,
                                    created.params
                                  ),
                                });
                              }
                              setSyncWithAlchemistIndicator(true);
                              showToast('Added Alchemist Entries indicator synced with Strategy Tester');
                            }
                          }}
                          className="px-2 py-0.5 rounded bg-[#2962FF]/20 hover:bg-[#2962FF]/35 border border-[#2962FF]/50 text-[#93C5FD] text-[10px] font-medium"
                        >
                          Apply to Chart
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setParamValues((prev) => ({ ...prev, ...ALCHEMIST_OPTIMIZED_MAP }));
                            if (alchemistInd) {
                              updateIndicator(alchemistInd.id, {
                                params: strategyMapToIndicatorParams(
                                  ALCHEMIST_OPTIMIZED_MAP,
                                  alchemistInd.params
                                ),
                              });
                            }
                            setSyncWithAlchemistIndicator(true);
                            showToast('Applied optimized Alchemist defaults (all sessions, LIT IDM, 1.8R, Swing 2)');
                          }}
                          className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#FBC02D]/15 hover:bg-[#FBC02D]/25 border border-[#FBC02D]/45 text-[#FDE047] text-[10px] font-medium"
                        >
                          <Sparkles className="w-3 h-3" />
                          <span>Optimized Defaults</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Configurable Strategy Parameters */}
                  {activeStrategy && (
                    <div className="flex flex-wrap gap-2">
                      {activeStrategy.params.map((p) =>
                        p.key === 'entryModeCode' ? (
                          <div
                            key={p.key}
                            className="flex items-center gap-1 bg-[#0F0F0F] border border-[#2E2E2E] rounded px-1.5 py-0.5 text-[11px]"
                          >
                            <span className="text-[#9598A1] pr-1">{p.label}</span>
                            {[
                              { v: 0, lbl: 'Hybrid' },
                              { v: 1, lbl: 'Limit' },
                              { v: 2, lbl: '3-Step' },
                            ].map((opt) => {
                              const active = Math.round(paramValues[p.key] ?? p.value) === opt.v;
                              return (
                                <button
                                  key={opt.v}
                                  type="button"
                                  onClick={() =>
                                    setParamValues((prev) => ({ ...prev, [p.key]: opt.v }))
                                  }
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold transition-colors ${
                                    active
                                      ? 'bg-[#2962FF] text-white'
                                      : 'text-[#9598A1] hover:text-[#DBDBDB]'
                                  }`}
                                >
                                  {opt.lbl}
                                </button>
                              );
                            })}
                          </div>
                        ) : p.kind === 'boolean' ? (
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
                              onChange={(e) => {
                                const v = Number(e.target.value);
                                if (Number.isFinite(v)) {
                                  setParamValues((prev) => ({ ...prev, [p.key]: v }));
                                }
                              }}
                              className="w-14 bg-transparent text-right font-mono text-[#DBDBDB] focus:outline-none"
                            />
                          </label>
                        )
                      )}
                    </div>
                  )}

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
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] px-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[#DBDBDB] font-semibold">
                            Result: {INSTRUMENTS[activeStrategyResult.symbol].ticker} ({activeStrategyResult.timeframe})
                          </span>
                          {(activeStrategyResult.symbol !== activePane.symbol ||
                            activeStrategyResult.timeframe !== activePane.timeframe) && (
                            <button
                              type="button"
                              disabled={strategyRunning || activeProvenance === 'none'}
                              onClick={() => void handleRunStrategy()}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25 border border-[#F59E0B]/45 text-[#FBBF24] text-[10px] font-medium disabled:opacity-40"
                            >
                              <RefreshCw className="w-2.5 h-2.5" />
                              <span>
                                Re-run on {isBlindHidden ? 'active' : safeTicker(activePane.symbol)} {activePane.timeframe}
                              </span>
                            </button>
                          )}
                        </div>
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
                            {fmtPf(strategyAnalytics.profitFactor)}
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
                              <tr
                                key={tr.id}
                                onClick={() => jumpToTrade(tr)}
                                title="Click to jump chart to this trade"
                                className="cursor-pointer hover:bg-[#1E1E1E] transition-colors"
                              >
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
                        Ready to test on {isBlindHidden ? 'active session' : safeTicker(activePane.symbol)} ({activePane.timeframe})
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

      {/* Screenshot Lightbox Modal (portaled above BottomDrawer stacking context) */}
      {previewImg &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Trade chart snapshot preview"
            onClick={closePreview}
            className="fixed inset-0 z-[60] bg-black/80 flex items-center justify-center p-6"
          >
            <button
              type="button"
              onClick={closePreview}
              aria-label="Close snapshot preview"
              className="absolute top-4 right-4 px-2.5 py-1 rounded bg-[#1E1E1E] border border-[#3D3D3D] text-xs text-[#F2F2F2] hover:bg-[#2E2E2E]"
            >
              Close (Esc)
            </button>
            <img
              src={previewImg.url}
              alt="Trade chart snapshot"
              onClick={(e) => e.stopPropagation()}
              className="max-w-full max-h-full rounded border border-[#2E2E2E] shadow-2xl"
            />
          </div>,
          document.body
        )}
    </section>
  );
};
