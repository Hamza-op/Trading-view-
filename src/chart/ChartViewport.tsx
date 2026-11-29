import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { AlertTriangle, Calendar, ChevronDown, ChevronUp, ChevronsRight, Database, Eye, EyeOff, FlaskConical, RefreshCw, X } from 'lucide-react';
import { SymbolBadge } from '../components/SymbolBadge';
import { ProvenanceBadge } from '../components/ProvenanceBadge';
import {
  AreaSeries,
  BarSeries,
  BaselineSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  IChartApi,
  IPriceLine,
  ISeriesApi,
  ISeriesMarkersPluginApi,
  LineSeries,
  LineStyle,
  PriceScaleMode,
  SeriesMarker,
  SeriesType,
  Time,
  createChart,
  createSeriesMarkers,
} from 'lightweight-charts';
import {
  Candle,
  ChartPaneState,
  DrawingObject,
  DrawingPoint,
  OpenPosition,
} from '../data/types';
import {
  INSTRUMENTS,
  TIMEFRAME_SECONDS,
  formatPrice,
  getDisplayTicker,
  getEffectiveDecimals,
  invertCandles,
  pipsToPrice,
} from '../data/instruments';
import {
  DEFAULT_LOOKBACK_DAYS,
  MAX_VIEWPORT_BARS,
  getChartCandles,
  getDatasetTimeBounds,
} from '../data/historicalGenerator';
import {
  fetchChartCandlesRange,
  fetchChartCandlesWindow,
  getSymbolProvenance,
} from '../data/marketClient';
import { formatBarCountdown, formatTimestampInTz, toHeikinAshi, toRenko } from './transforms';
import {
  calcADX,
  calcATR,
  calcBollingerBands,
  calcEMA,
  calcIchimoku,
  calcMACD,
  calcParabolicSAR,
  calcPivotPoints,
  calcRSI,
  calcSMA,
  calcStochRSI,
  calcStochastic,
  calcSupertrend,
  calcVWAP,
  calcWMA,
} from '../indicators/calculations';
import { ALL_DRAWING_TOOLS, createDrawingObject } from '../drawings/catalog';
import { CanvasMapper, hitTestDrawing, snapPointToOHLC } from '../drawings/math';
import { renderChartOverlay } from '../drawings/renderer';
import { getPositionUnrealized } from '../backtest/broker';
import { useTradingStore } from '../store/useTradingStore';

interface ChartViewportProps {
  pane: ChartPaneState;
  isActive: boolean;
  onRegisterCapture?: (paneId: string, fn: () => string | null) => void;
}

/** O(log N) binary search for exact or nearest candle index by timestamp */
function findCandleIndexByTime(candles: Candle[], targetTime: number): number {
  let lo = 0;
  let hi = candles.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const t = candles[mid].time;
    if (t === targetTime) return mid;
    if (t < targetTime) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

function findNearestCandleIndexByTime(candles: Candle[], targetTime: number): number {
  if (candles.length === 0) return -1;
  let lo = 0;
  let hi = candles.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time < targetTime) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export const ChartViewport: React.FC<ChartViewportProps> = ({ pane, isActive, onRegisterCapture }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartHostRef = useRef<HTMLDivElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const chartApiRef = useRef<IChartApi | null>(null);
  const mainSeriesRef = useRef<ISeriesApi<SeriesType, Time> | null>(null);
  const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const indicatorSeriesRef = useRef<ISeriesApi<SeriesType, Time>[]>([]);
  const bidAskLinesRef = useRef<IPriceLine[]>([]);
  const isUpdatingRangeRef = useRef(false);
  const overlayRafRef = useRef<number | null>(null);
  const hasPositionOverlaysRef = useRef(false);

  // Lazy 3-year historical windowing & seamless zero-jump anchor restoration
  const [historyWindow, setHistoryWindow] = useState<{
    key: string;
    lookbackDays: number;
    windowEndSec: number | null;
  }>(() => ({
    key: `${pane.symbol}_${pane.timeframe}_0_none`,
    lookbackDays: DEFAULT_LOOKBACK_DAYS[pane.timeframe],
    windowEndSec: null,
  }));
  const isExpandingHistoryRef = useRef(false);
  const pendingRangeAnchorRef = useRef<{
    anchorTime: number;
    oldIdx: number;
    prevFrom: number;
    visibleSpan: number;
  } | null>(null);

  // Drawing interaction refs (avoiding React re-renders during 60fps pointer drags)
  const draftDrawingRef = useRef<DrawingObject | null>(null);
  const measureDraftRef = useRef<DrawingObject | null>(null);
  const zoomBoxRef = useRef<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const replayHoverXRef = useRef<number | null>(null);
  const dragStateRef = useRef<{
    type: 'drawing' | 'anchor' | 'freehand' | 'position_sl' | 'position_tp';
    drawingId?: string;
    anchorIndex?: number;
    positionId?: string;
    startPoint: DrawingPoint;
    origPoints?: DrawingPoint[];
    origMeta?: DrawingObject['positionMeta'];
    cloned?: boolean;
  } | null>(null);

  const [hoveredCandle, setHoveredCandle] = useState<Candle | null>(null);
  const [countdownText, setCountdownText] = useState<string>('');
  const [overlayVersion, setOverlayVersion] = useState(0);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [isScrolledAway, setIsScrolledAway] = useState(false);
  const [indicatorsExpanded, setIndicatorsExpanded] = useState(true);
  const [clockText, setClockText] = useState<string>('');
  const [activeRangePreset, setActiveRangePreset] = useState<string | null>(null);
  const [realCandlesState, setRealCandlesState] = useState<{
    symbol: ChartPaneState['symbol'];
    timeframe: ChartPaneState['timeframe'];
    candles: Candle[];
  }>({ symbol: pane.symbol, timeframe: pane.timeframe, candles: [] });
  const [isLoadingCandles, setIsLoadingCandles] = useState(false);
  const [candleLoadError, setCandleLoadError] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);
  const realLoadingOlderRef = useRef(false);

  // Store selectors
  const customDataset = useTradingStore((s) => s.customDatasets[pane.symbol]);
  const serverDataset = useTradingStore((s) => s.serverDatasets[pane.symbol]);
  const demoModeEnabled = useTradingStore((s) => s.demoModeEnabled);
  const datasetsLoading = useTradingStore((s) => s.datasetsLoading);
  const chartSettings = useTradingStore((s) => s.chartSettings);
  const indicators = useTradingStore((s) => s.indicators);
  const drawings = useTradingStore((s) => s.drawings);
  const activeSessionId = useTradingStore((s) => s.activeSessionId);
  const savedRuns = useTradingStore((s) => s.savedRuns);
  const viewingRunId = useTradingStore((s) => s.viewingRunId);
  const selectedDrawingId = useTradingStore((s) => s.selectedDrawingId);
  const activeTool = useTradingStore((s) => s.activeTool);
  const magnetMode = useTradingStore((s) => s.magnetMode);
  const hideDrawings = useTradingStore((s) => s.hideDrawings);
  const hideIndicators = useTradingStore((s) => s.hideIndicators);
  const hidePositions = useTradingStore((s) => s.hidePositions);
  const syncCrosshair = useTradingStore((s) => s.syncCrosshair);
  const syncTime = useTradingStore((s) => s.syncTime);
  const syncedTimeRange = useTradingStore((s) => s.syncedTimeRange);
  const replayActive = useTradingStore((s) => s.replayActive);
  const replayPickingBar = useTradingStore((s) => s.replayPickingBar);
  const replayTimestamp = useTradingStore((s) => s.replayTimestamp);
  const replayJumpSeq = useTradingStore((s) => s.replayJumpSeq);
  const blindMode = useTradingStore((s) => s.blindMode);
  const blindRevealed = useTradingStore((s) => s.blindRevealed);
  const symbolSyncedAt = serverDataset?.syncedAt ?? 0;
  const positions = useTradingStore((s) => s.positions);
  const pendingOrders = useTradingStore((s) => s.pendingOrders);
  const closedTrades = useTradingStore((s) => s.closedTrades);
  const frictions = useTradingStore((s) => s.frictions);
  const activeStrategyResult = useTradingStore((s) => s.activeStrategyResult);

  // Actions
  const setActivePaneId = useTradingStore((s) => s.setActivePaneId);
  const setCrosshair = useTradingStore((s) => s.setCrosshair);
  const setSyncedTimeRange = useTradingStore((s) => s.setSyncedTimeRange);
  const addDrawing = useTradingStore((s) => s.addDrawing);
  const updateDrawing = useTradingStore((s) => s.updateDrawing);
  const deleteDrawing = useTradingStore((s) => s.deleteDrawing);
  const duplicateDrawing = useTradingStore((s) => s.duplicateDrawing);
  const selectDrawing = useTradingStore((s) => s.selectDrawing);
  const startReplayAtTimestamp = useTradingStore((s) => s.startReplayAtTimestamp);
  const setPanePriceScaleMode = useTradingStore((s) => s.setPanePriceScaleMode);
  const togglePaneAutoScale = useTradingStore((s) => s.togglePaneAutoScale);
  const modifyPositionLevels = useTradingStore((s) => s.modifyPositionLevels);
  const movePositionToBreakeven = useTradingStore((s) => s.movePositionToBreakeven);
  const closePosition = useTradingStore((s) => s.closePosition);
  const reversePosition = useTradingStore((s) => s.reversePosition);
  const setActiveTool = useTradingStore((s) => s.setActiveTool);
  const openGoToDate = useTradingStore((s) => s.openGoToDate);
  const placeOrder = useTradingStore((s) => s.placeOrder);
  const toggleIndicatorVisibility = useTradingStore((s) => s.toggleIndicatorVisibility);
  const removeIndicator = useTradingStore((s) => s.removeIndicator);
  const setActiveModal = useTradingStore((s) => s.setActiveModal);
  const setPaneTimeframe = useTradingStore((s) => s.setPaneTimeframe);
  const updateActivePrice = useTradingStore((s) => s.updateActivePrice);
  const setDemoModeEnabled = useTradingStore((s) => s.setDemoModeEnabled);

  const isBlindMasked = blindMode && !blindRevealed;
  const spec = INSTRUMENTS[pane.symbol];
  const decimals = getEffectiveDecimals(pane.symbol, pane.invertJpyUsd);
  const displayTicker = getDisplayTicker(pane.symbol, pane.invertJpyUsd);

  const provenance = useMemo(
    () =>
      getSymbolProvenance(
        pane.symbol,
        customDataset ? { [pane.symbol]: customDataset } : {},
        demoModeEnabled
      ),
    [pane.symbol, customDataset, demoModeEnabled, serverDataset]
  );

  const historyBaseKey = `${pane.symbol}_${pane.timeframe}_${replayActive ? 1 : 0}_${replayJumpSeq}_${symbolSyncedAt}_${provenance}`;

  const activeLookbackDays =
    historyWindow.key === historyBaseKey
      ? historyWindow.lookbackDays
      : DEFAULT_LOOKBACK_DAYS[pane.timeframe];
  const activeWindowEndSec = historyWindow.key === historyBaseKey ? historyWindow.windowEndSec : null;

  const paneContextRef = useRef({
    symbol: pane.symbol,
    timeframe: pane.timeframe,
    replayActive,
    replayTimestamp,
    customDataset,
    provenance,
    historyBaseKey,
    activeLookbackDays,
    activeWindowEndSec,
  });
  paneContextRef.current = {
    symbol: pane.symbol,
    timeframe: pane.timeframe,
    replayActive,
    replayTimestamp,
    customDataset,
    provenance,
    historyBaseKey,
    activeLookbackDays,
    activeWindowEndSec,
  };

  // Fetch real candles from SQLite Market API when symbol has real data
  useEffect(() => {
    if (provenance !== 'real') {
      setIsLoadingCandles(false);
      setCandleLoadError(null);
      return;
    }

    const ac = new AbortController();
    setIsLoadingCandles(true);
    setCandleLoadError(null);

    const tfSec = TIMEFRAME_SECONDS[pane.timeframe];
    const desiredLimit = Math.min(
      5000,
      Math.max(400, Math.min(2500, Math.ceil((activeLookbackDays * 86400) / tfSec)))
    );

    void fetchChartCandlesWindow({
      symbol: pane.symbol,
      tf: pane.timeframe,
      asOf: replayActive ? replayTimestamp : null,
      limit: desiredLimit,
      signal: ac.signal,
    })
      .then((res) => {
        if (ac.signal.aborted) return;
        setRealCandlesState({
          symbol: pane.symbol,
          timeframe: pane.timeframe,
          candles: res.candles,
        });
        setIsLoadingCandles(false);
        if (res.candles.length > 0) {
          const last = res.candles[res.candles.length - 1];
          const prev = res.candles.length > 1 ? res.candles[res.candles.length - 2] : last;
          updateActivePrice(pane.symbol, last.close, last.time, prev.close);
        }
      })
      .catch((err) => {
        if (ac.signal.aborted) return;
        setIsLoadingCandles(false);
        setCandleLoadError(err instanceof Error ? err.message : 'Failed to load candles');
      });

    return () => {
      ac.abort();
    };
  }, [
    provenance,
    pane.symbol,
    pane.timeframe,
    replayActive,
    replayTimestamp,
    symbolSyncedAt,
    activeLookbackDays,
    retryToken,
    updateActivePrice,
  ]);

  // 1. Compute structural base candles (strict provenance separation: real | imported | synthetic | none)
  const rawCandles = useMemo(() => {
    let base: Candle[] = [];
    if (provenance === 'real') {
      if (
        realCandlesState.symbol === pane.symbol &&
        realCandlesState.timeframe === pane.timeframe
      ) {
        base = realCandlesState.candles;
      } else {
        base = [];
      }
    } else if (provenance === 'imported' && customDataset && customDataset.length > 0) {
      base = getChartCandles(
        pane.symbol,
        pane.timeframe,
        replayActive ? replayTimestamp : null,
        customDataset
      );
    } else if (provenance === 'synthetic') {
      base = getChartCandles(
        pane.symbol,
        pane.timeframe,
        replayActive ? replayTimestamp : null,
        undefined,
        {
          lookbackDays: activeLookbackDays,
          windowEndSec: activeWindowEndSec ?? undefined,
          maxBars: MAX_VIEWPORT_BARS,
        }
      );
    }

    if (pane.symbol === 'USDJPY' && pane.invertJpyUsd) {
      return invertCandles(base);
    }
    return base;
  }, [
    provenance,
    realCandlesState,
    pane.symbol,
    pane.timeframe,
    pane.invertJpyUsd,
    replayActive,
    replayTimestamp,
    customDataset,
    activeLookbackDays,
    activeWindowEndSec,
  ]);

  // Keep store active price synced for imported/synthetic datasets too
  useEffect(() => {
    if (provenance === 'real' || rawCandles.length === 0) return;
    const last = rawCandles[rawCandles.length - 1];
    const prev = rawCandles.length > 1 ? rawCandles[rawCandles.length - 2] : last;
    updateActivePrice(pane.symbol, last.close, last.time, prev.close);
  }, [provenance, rawCandles, pane.symbol, updateActivePrice]);

  // 2. Transform candles according to Chart Type (Heikin Ashi / Renko)
  const displayCandles = useMemo(() => {
    if (pane.chartType === 'heikin_ashi') return toHeikinAshi(rawCandles);
    if (pane.chartType === 'renko') return toRenko(rawCandles, chartSettings.renkoBrickSize);
    return rawCandles;
  }, [rawCandles, pane.chartType, chartSettings.renkoBrickSize]);

  const candlesRef = useRef<Candle[]>(displayCandles);
  candlesRef.current = displayCandles;

  const baseLastCandle = displayCandles[displayCandles.length - 1] ?? null;
  const lastCandle = baseLastCandle;
  const prevCandle = displayCandles[displayCandles.length - 2] ?? lastCandle;

  // Countdown to bar close timer
  useEffect(() => {
    if (!chartSettings.showCountdown || !lastCandle) {
      setCountdownText('');
      return;
    }
    const tfSec = TIMEFRAME_SECONDS[pane.timeframe];
    const update = () => {
      if (replayActive && replayTimestamp != null) {
        setCountdownText(formatBarCountdown(lastCandle.time, tfSec, replayTimestamp));
      } else {
        const nowSec = Math.floor(Date.now() / 1000);
        const bucketStart = Math.floor(nowSec / tfSec) * tfSec;
        setCountdownText(formatBarCountdown(bucketStart, tfSec, nowSec));
      }
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [chartSettings.showCountdown, lastCandle, pane.timeframe, replayActive, replayTimestamp]);

  // Coordinate Mapper Helper (handles timestamps beyond data bounds via logical index interpolation!)
  const createMapper = useCallback((): CanvasMapper | null => {
    const chart = chartApiRef.current;
    const series = mainSeriesRef.current;
    const canvas = overlayCanvasRef.current;
    if (!chart || !series || !canvas) return null;

    const candles = candlesRef.current;
    const timeScale = chart.timeScale();
    const tfSec = TIMEFRAME_SECONDS[pane.timeframe];

    const timeToX = (time: number): number | null => {
      const direct = timeScale.timeToCoordinate(time as Time);
      if (direct != null) return direct;
      if (candles.length === 0) return null;
      // Interpolate/extrapolate logical coordinate when time falls between/outside bars
      const first = candles[0];
      const last = candles[candles.length - 1];
      if (time <= first.time) {
        const diffBars = (time - first.time) / tfSec;
        return timeScale.logicalToCoordinate(diffBars as never);
      }
      if (time >= last.time) {
        const diffBars = (time - last.time) / tfSec;
        return timeScale.logicalToCoordinate((candles.length - 1 + diffBars) as never);
      }
      // Binary search nearest candle
      let lo = 0;
      let hi = candles.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (candles[mid].time < time) lo = mid + 1;
        else hi = mid;
      }
      return timeScale.logicalToCoordinate(lo as never);
    };

    const xToTime = (x: number): number | null => {
      const direct = timeScale.coordinateToTime(x);
      if (typeof direct === 'number') return direct;
      const logical = timeScale.coordinateToLogical(x);
      if (logical == null || candles.length === 0) return null;
      const idx = Math.round(logical);
      if (idx >= 0 && idx < candles.length) return candles[idx].time;
      if (idx < 0) return candles[0].time + idx * tfSec;
      return candles[candles.length - 1].time + (idx - (candles.length - 1)) * tfSec;
    };

    let plotHeight = Math.max(80, canvas.clientHeight - 28);
    let plotWidth = Math.max(80, canvas.clientWidth - 68);
    try {
      const p0 = chart.paneSize(0);
      if (p0 && p0.height > 20) plotHeight = p0.height;
      if (p0 && p0.width > 40) plotWidth = p0.width;
    } catch {
      // Fallback to client dimensions
    }

    return {
      width: canvas.clientWidth,
      height: canvas.clientHeight,
      plotWidth,
      plotHeight,
      symbol: pane.symbol,
      invertJpyUsd: pane.invertJpyUsd,
      candles,
      timeToX,
      priceToY: (price: number) => series.priceToCoordinate(price),
      xToTime,
      yToPrice: (y: number) => series.coordinateToPrice(y),
    };
  }, [pane.symbol, pane.timeframe, pane.invertJpyUsd]);

  // Trigger clean 60 FPS canvas redraw
  const redrawOverlay = useCallback(() => {
    const canvas = overlayCanvasRef.current;
    const mapper = createMapper();
    if (!canvas || !mapper) return;

    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w <= 0 || h <= 0) return;

    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    const store = useTradingStore.getState();
    const viewedRun = store.viewingRunId
      ? store.savedRuns.find((r) => r.id === store.viewingRunId) ?? null
      : null;
    const rawDrawings = viewedRun
      ? viewedRun.drawings
      : store.drawings.filter((d) => !d.sessionId || d.sessionId === store.activeSessionId);
    const symbolDrawings = rawDrawings.filter((d) => {
      if (d.symbol !== pane.symbol) return false;
      if (store.replayActive && store.replayTimestamp != null) {
        if (d.points.some((pt) => pt.time > store.replayTimestamp!)) return false;
      }
      return true;
    });

    renderChartOverlay({
      ctx,
      mapper,
      timeframe: pane.timeframe,
      drawings: symbolDrawings,
      draftDrawing: draftDrawingRef.current,
      measureDraft: measureDraftRef.current,
      selectedDrawingId: store.selectedDrawingId,
      indicators: store.indicators,
      hideDrawings: store.hideDrawings,
      hideIndicators: store.hideIndicators,
      showSessionBreaks: store.chartSettings.showSessionBreaks,
      strategyResult: store.activeStrategyResult,
      replayHoverX: store.replayPickingBar ? replayHoverXRef.current : null,
      zoomBox: zoomBoxRef.current,
    });

    ctx.restore();
  }, [createMapper, pane.symbol, pane.timeframe]);

  // Coalesced single-rAF scheduler so rapid pan/zoom/kinetic glide never queues redundant redraws or React renders
  const scheduleOverlayRedraw = useCallback(
    (forcePositionSync = false) => {
      if (overlayRafRef.current != null) return;
      overlayRafRef.current = requestAnimationFrame(() => {
        overlayRafRef.current = null;
        redrawOverlay();
        if (forcePositionSync || hasPositionOverlaysRef.current) {
          setOverlayVersion((v) => v + 1);
        }
      });
    },
    [redrawOverlay]
  );

  const scheduleOverlayRedrawRef = useRef(scheduleOverlayRedraw);
  scheduleOverlayRedrawRef.current = scheduleOverlayRedraw;

  // Register screenshot capture callback (composites LWC canvas + overlay canvas)
  useEffect(() => {
    if (!onRegisterCapture) return;
    onRegisterCapture(pane.id, () => {
      const chart = chartApiRef.current;
      const overlay = overlayCanvasRef.current;
      if (!chart) return null;
      try {
        const baseCanvas = chart.takeScreenshot();
        const out = document.createElement('canvas');
        out.width = baseCanvas.width;
        out.height = baseCanvas.height;
        const ctx = out.getContext('2d');
        if (!ctx) return null;
        ctx.drawImage(baseCanvas, 0, 0);
        if (overlay) {
          ctx.drawImage(overlay, 0, 0, overlay.clientWidth * (baseCanvas.width / Math.max(1, chartHostRef.current?.clientWidth || overlay.clientWidth)), overlay.clientHeight * (baseCanvas.height / Math.max(1, chartHostRef.current?.clientHeight || overlay.clientHeight)));
        }
        return out.toDataURL('image/png');
      } catch {
        return null;
      }
    });
  }, [onRegisterCapture, pane.id]);

  // 3. Initialize Lightweight Charts v5 instance once with TradingView-identical mouse & touch physics
  useEffect(() => {
    const host = chartHostRef.current;
    if (!host) return;

    const chart = createChart(host, {
      width: host.clientWidth || 800,
      height: host.clientHeight || 500,
      layout: {
        background: { type: ColorType.Solid, color: chartSettings.backgroundColor },
        textColor: '#787B86',
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: 11,
        panes: {
          separatorColor: '#2A2E39',
          separatorHoverColor: '#2962FF',
          enableResize: true,
        },
      },
      grid: {
        vertLines: { color: chartSettings.showGrid ? chartSettings.gridColor : 'transparent' },
        horzLines: { color: chartSettings.showGrid ? chartSettings.gridColor : 'transparent' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#787B86', width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#2A2E39' },
        horzLine: { color: '#787B86', width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#2A2E39' },
      },
      rightPriceScale: {
        borderColor: '#2A2E39',
        scaleMargins: { top: 0.10, bottom: 0.18 },
      },
      timeScale: {
        borderColor: '#2A2E39',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 12,
        barSpacing: 8,
        minBarSpacing: 1.2,
        shiftVisibleRangeOnNewBar: false,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: true,
      },
      handleScale: {
        axisPressedMouseMove: { time: true, price: true },
        axisDoubleClickReset: { time: true, price: true },
        mouseWheel: true,
        pinch: true,
      },
      kineticScroll: {
        touch: true,
        mouse: true,
      },
    });

    chartApiRef.current = chart;

    const onTimeRangeChange = () => {
      scheduleOverlayRedrawRef.current();
      const st = useTradingStore.getState();
      if (st.syncTime && !isUpdatingRangeRef.current) {
        const range = chart.timeScale().getVisibleRange();
        if (range && typeof range.from === 'number' && typeof range.to === 'number') {
          setSyncedTimeRange({ from: range.from, to: range.to, sourcePaneId: pane.id });
        }
      }
    };

    const onLogicalRangeChange = (logicalRange: { from: number; to: number } | null) => {
      scheduleOverlayRedrawRef.current();
      if (!logicalRange || isExpandingHistoryRef.current || isUpdatingRangeRef.current) return;

      const ctx = paneContextRef.current;
      const candles = candlesRef.current;
      if (candles.length > 10) {
        const away = logicalRange.to < candles.length - 18 || ctx.activeWindowEndSec != null;
        setIsScrolledAway((prev) => (prev === away ? prev : away));
      }
      if (ctx.customDataset) return;
      if (candles.length < 20) return;

      const tfSec = TIMEFRAME_SECONDS[ctx.timeframe];
      const bounds = getDatasetTimeBounds(ctx.symbol, ctx.customDataset);
      const upperBound = ctx.replayActive && ctx.replayTimestamp != null ? ctx.replayTimestamp : bounds.maxTime;
      const maxWindowDays = Math.max(1, Math.floor((MAX_VIEWPORT_BARS * tfSec) / 86400));

      // Seamless Left-Edge Historical Expansion (real SQLite range fetch OR synthetic demo fallback)
      if (logicalRange.from < 30 && candles[0].time > bounds.minTime + tfSec) {
        const oldIdx = Math.min(candles.length - 1, Math.max(0, Math.round(logicalRange.from) + 12));
        const anchorTime = candles[oldIdx].time;
        const visibleSpan = logicalRange.to - logicalRange.from;

        if (ctx.provenance === 'real') {
          if (realLoadingOlderRef.current) return;
          realLoadingOlderRef.current = true;
          const oldestLoaded = candles[0].time;
          const fetchSpanSec = Math.max(86400 * 3, tfSec * 1200);
          const fetchFrom = Math.max(bounds.minTime, oldestLoaded - fetchSpanSec);
          const fetchTo = oldestLoaded - 1;
          if (fetchTo <= fetchFrom) {
            realLoadingOlderRef.current = false;
            return;
          }
          setIsLoadingCandles(true);
          pendingRangeAnchorRef.current = {
            anchorTime,
            oldIdx,
            prevFrom: logicalRange.from,
            visibleSpan,
          };
          void fetchChartCandlesRange({
            symbol: ctx.symbol,
            tf: ctx.timeframe,
            from: fetchFrom,
            to: fetchTo,
          })
            .then((res) => {
              if (res.candles.length > 0) {
                setRealCandlesState((prev) => {
                  if (prev.symbol !== ctx.symbol || prev.timeframe !== ctx.timeframe) return prev;
                  const seen = new Set(prev.candles.map((c) => c.time));
                  const older = res.candles.filter((c) => !seen.has(c.time));
                  if (older.length === 0) return prev;
                  const merged = [...older, ...prev.candles];
                  // Keep RAM capped smoothly around 5,000 bars
                  const capped = merged.length > 5500 ? merged.slice(0, 5500) : merged;
                  return { ...prev, candles: capped };
                });
              } else {
                pendingRangeAnchorRef.current = null;
              }
            })
            .catch(() => {
              pendingRangeAnchorRef.current = null;
            })
            .finally(() => {
              realLoadingOlderRef.current = false;
              setIsLoadingCandles(false);
            });
          return;
        }

        if (ctx.provenance !== 'synthetic') return;

        let nextLookbackDays = ctx.activeLookbackDays;
        let nextWindowEndSec = ctx.activeWindowEndSec;

        if (ctx.activeLookbackDays < maxWindowDays) {
          nextLookbackDays = Math.min(
            maxWindowDays,
            Math.max(ctx.activeLookbackDays + 3, Math.round(ctx.activeLookbackDays * 2))
          );
        } else {
          const curEnd = ctx.activeWindowEndSec ?? upperBound;
          const shiftSec = Math.max(86400, Math.floor(MAX_VIEWPORT_BARS * tfSec * 0.4));
          const minEnd = bounds.minTime + Math.floor(MAX_VIEWPORT_BARS * tfSec * 0.5);
          nextWindowEndSec = Math.max(minEnd, curEnd - shiftSec);
          if (nextWindowEndSec >= curEnd - tfSec) return;
        }

        isExpandingHistoryRef.current = true;
        pendingRangeAnchorRef.current = {
          anchorTime,
          oldIdx,
          prevFrom: logicalRange.from,
          visibleSpan,
        };

        setHistoryWindow({
          key: ctx.historyBaseKey,
          lookbackDays: nextLookbackDays,
          windowEndSec: nextWindowEndSec,
        });
        return;
      }

      // Seamless Right-Edge Forward Slide when returning from deep synthetic demo scroll
      if (
        ctx.provenance === 'synthetic' &&
        ctx.activeWindowEndSec != null &&
        ctx.activeWindowEndSec < upperBound - tfSec &&
        logicalRange.to > candles.length - 30
      ) {
        const oldIdx = Math.max(0, Math.min(candles.length - 1, Math.round(logicalRange.to) - 12));
        const anchorTime = candles[oldIdx].time;
        const visibleSpan = logicalRange.to - logicalRange.from;
        const shiftSec = Math.max(86400, Math.floor(MAX_VIEWPORT_BARS * tfSec * 0.4));
        const nextEnd = Math.min(upperBound, ctx.activeWindowEndSec + shiftSec);

        isExpandingHistoryRef.current = true;
        pendingRangeAnchorRef.current = {
          anchorTime,
          oldIdx,
          prevFrom: logicalRange.from,
          visibleSpan,
        };

        setHistoryWindow({
          key: ctx.historyBaseKey,
          lookbackDays: ctx.activeLookbackDays,
          windowEndSec: nextEnd >= upperBound - tfSec ? null : nextEnd,
        });
      }
    };

    chart.timeScale().subscribeVisibleTimeRangeChange(onTimeRangeChange);
    chart.timeScale().subscribeVisibleLogicalRangeChange(onLogicalRangeChange);

    // TradingView Shift+Wheel smooth horizontal pan shortcut
    const onWheel = (e: WheelEvent) => {
      if (e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        const ts = chart.timeScale();
        const range = ts.getVisibleLogicalRange();
        if (!range) return;
        e.preventDefault();
        e.stopPropagation();
        const barSpacing = Math.max(2, ts.options().barSpacing || 8);
        const deltaBars = (e.deltaY / barSpacing) * 0.65;
        ts.setVisibleLogicalRange({
          from: range.from + deltaBars,
          to: range.to + deltaBars,
        });
      }
    };
    host.addEventListener('wheel', onWheel, { passive: false });

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || typeof param.time !== 'number') {
        setHoveredCandle(null);
        return;
      }
      const list = candlesRef.current;
      const idx = findCandleIndexByTime(list, param.time);
      const match = idx >= 0 ? list[idx] : null;
      setHoveredCandle(match);
      if (useTradingStore.getState().syncCrosshair) {
        const price = param.point && mainSeriesRef.current ? mainSeriesRef.current.coordinateToPrice(param.point.y) : null;
        setCrosshair({ time: param.time, price, candle: match, sourcePaneId: pane.id });
      }
    });

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          chart.applyOptions({ width, height });
          scheduleOverlayRedrawRef.current(true);
        }
      }
    });
    ro.observe(host);

    return () => {
      host.removeEventListener('wheel', onWheel);
      if (overlayRafRef.current != null) {
        cancelAnimationFrame(overlayRafRef.current);
        overlayRafRef.current = null;
      }
      ro.disconnect();
      chart.remove();
      chartApiRef.current = null;
      mainSeriesRef.current = null;
      markersPluginRef.current = null;
      indicatorSeriesRef.current = [];
    };
  }, [pane.id]);

  // 4. Sync chart appearance & price scale options
  useEffect(() => {
    const chart = chartApiRef.current;
    if (!chart) return;

    const scaleMode =
      pane.priceScaleMode === 'logarithmic'
        ? PriceScaleMode.Logarithmic
        : pane.priceScaleMode === 'percentage'
        ? PriceScaleMode.Percentage
        : PriceScaleMode.Normal;

    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: chartSettings.backgroundColor },
      },
      grid: {
        vertLines: { color: chartSettings.showGrid ? chartSettings.gridColor : 'transparent' },
        horzLines: { color: chartSettings.showGrid ? chartSettings.gridColor : 'transparent' },
      },
      rightPriceScale: {
        mode: scaleMode,
        autoScale: pane.autoScale,
      },
      localization: {
        timeFormatter: (t: number) => {
          if (isBlindMasked) {
            const d = new Date(t * 1000);
            const hh = String(d.getUTCHours()).padStart(2, '0');
            const mm = String(d.getUTCMinutes()).padStart(2, '0');
            const idx = findCandleIndexByTime(candlesRef.current, t);
            return idx >= 0 ? `#${idx + 1} · ${hh}:${mm}` : `${hh}:${mm}`;
          }
          return formatTimestampInTz(t, chartSettings.timezone, false);
        },
      },
      timeScale: {
        tickMarkFormatter: isBlindMasked
          ? (t: Time) => {
              if (typeof t !== 'number') return '';
              const d = new Date(t * 1000);
              const hh = String(d.getUTCHours()).padStart(2, '0');
              const mm = String(d.getUTCMinutes()).padStart(2, '0');
              return `${hh}:${mm}`;
            }
          : undefined,
      },
    });
    requestAnimationFrame(() => redrawOverlay());
  }, [chartSettings, pane.priceScaleMode, pane.autoScale, isBlindMasked, redrawOverlay]);

  // 5. Sync visible time range across split panes when syncTime is enabled
  useEffect(() => {
    if (!syncTime || !syncedTimeRange || syncedTimeRange.sourcePaneId === pane.id) return;
    const chart = chartApiRef.current;
    if (!chart) return;
    try {
      isUpdatingRangeRef.current = true;
      chart.timeScale().setVisibleRange({
        from: syncedTimeRange.from as Time,
        to: syncedTimeRange.to as Time,
      });
    } catch {
      // Range may be outside current pane bounds
    } finally {
      setTimeout(() => {
        isUpdatingRangeRef.current = false;
      }, 30);
    }
  }, [syncTime, syncedTimeRange, pane.id]);

  // 6. Rebuild main series when chartType, colors, or symbol decimals change
  useEffect(() => {
    const chart = chartApiRef.current;
    if (!chart) return;

    if (mainSeriesRef.current) {
      try {
        chart.removeSeries(mainSeriesRef.current);
      } catch {
        // already removed
      }
      mainSeriesRef.current = null;
      markersPluginRef.current = null;
      bidAskLinesRef.current = [];
    }

    const priceFormat = {
      type: 'price' as const,
      precision: decimals,
      minMove: Math.pow(10, -decimals),
    };

    let series: ISeriesApi<SeriesType, Time>;
    if (pane.chartType === 'hollow_candles') {
      series = chart.addSeries(CandlestickSeries, {
        upColor: 'transparent',
        downColor: chartSettings.bearColor,
        borderUpColor: chartSettings.bullColor,
        borderDownColor: chartSettings.bearColor,
        wickUpColor: chartSettings.wickBullColor,
        wickDownColor: chartSettings.wickBearColor,
        priceFormat,
      });
    } else if (pane.chartType === 'bars') {
      series = chart.addSeries(BarSeries, {
        upColor: chartSettings.bullColor,
        downColor: chartSettings.bearColor,
        priceFormat,
      });
    } else if (pane.chartType === 'line') {
      series = chart.addSeries(LineSeries, {
        color: '#2962FF',
        lineWidth: 2,
        priceFormat,
      });
    } else if (pane.chartType === 'area') {
      series = chart.addSeries(AreaSeries, {
        lineColor: '#2962FF',
        topColor: 'rgba(41, 98, 255, 0.28)',
        bottomColor: 'rgba(41, 98, 255, 0.02)',
        lineWidth: 2,
        priceFormat,
      });
    } else if (pane.chartType === 'baseline') {
      const mid = lastCandle?.close ?? spec.basePrice;
      series = chart.addSeries(BaselineSeries, {
        baseValue: { type: 'price', price: mid },
        topLineColor: chartSettings.bullColor,
        topFillColor1: 'rgba(38, 166, 154, 0.28)',
        topFillColor2: 'rgba(38, 166, 154, 0.02)',
        bottomLineColor: chartSettings.bearColor,
        bottomFillColor1: 'rgba(239, 83, 80, 0.02)',
        bottomFillColor2: 'rgba(239, 83, 80, 0.28)',
        priceFormat,
      });
    } else {
      series = chart.addSeries(CandlestickSeries, {
        upColor: chartSettings.bullColor,
        downColor: chartSettings.bearColor,
        borderUpColor: chartSettings.bullColor,
        borderDownColor: chartSettings.bearColor,
        wickUpColor: chartSettings.wickBullColor,
        wickDownColor: chartSettings.wickBearColor,
        priceFormat,
      });
    }

    mainSeriesRef.current = series;
    markersPluginRef.current = createSeriesMarkers(series, []);
  }, [
    pane.chartType,
    decimals,
    chartSettings.bullColor,
    chartSettings.bearColor,
    chartSettings.wickBullColor,
    chartSettings.wickBearColor,
    spec.basePrice,
  ]);

  // 7. Feed structural candle data, Bid/Ask lines, and trade markers to main series
  useEffect(() => {
    const series = mainSeriesRef.current;
    const chart = chartApiRef.current;
    if (!series || !chart) return;

    const anchor = pendingRangeAnchorRef.current;
    if (anchor) {
      isUpdatingRangeRef.current = true;
    }

    if (pane.chartType === 'line' || pane.chartType === 'area' || pane.chartType === 'baseline') {
      series.setData(displayCandles.map((c) => ({ time: c.time as Time, value: c.close })));
    } else {
      series.setData(
        displayCandles.map((c) => ({
          time: c.time as Time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        }))
      );
    }

    // Restore exact screen coordinate immediately after prepending/sliding 3-year history chunks (zero viewport jump!)
    if (anchor && displayCandles.length > 0) {
      pendingRangeAnchorRef.current = null;
      const newIdx = findNearestCandleIndexByTime(displayCandles, anchor.anchorTime);
      if (newIdx >= 0) {
        const newFrom = newIdx - (anchor.oldIdx - anchor.prevFrom);
        try {
          chart.timeScale().setVisibleLogicalRange({
            from: newFrom,
            to: newFrom + anchor.visibleSpan,
          });
        } catch {
          // ignore if out of bounds
        }
      }
      setTimeout(() => {
        isUpdatingRangeRef.current = false;
        isExpandingHistoryRef.current = false;
      }, 40);
    } else {
      isExpandingHistoryRef.current = false;
    }

    // Bid/Ask lines
    for (const line of bidAskLinesRef.current) {
      try {
        series.removePriceLine(line);
      } catch {
        // ignore
      }
    }
    bidAskLinesRef.current = [];

    if (chartSettings.showBidAsk && baseLastCandle) {
      const halfSpread = pipsToPrice(frictions[pane.symbol].spreadPips / 2, pane.symbol);
      const effectiveHalf = pane.symbol === 'USDJPY' && pane.invertJpyUsd ? halfSpread * 0.00004 : halfSpread;
      const isCompact = (chartHostRef.current?.clientWidth ?? 800) < 520;
      bidAskLinesRef.current.push(
        series.createPriceLine({
          price: baseLastCandle.close + effectiveHalf,
          color: 'rgba(239, 83, 80, 0.55)',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: isCompact ? '' : 'Ask',
        }),
        series.createPriceLine({
          price: baseLastCandle.close - effectiveHalf,
          color: 'rgba(38, 166, 154, 0.55)',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: isCompact ? '' : 'Bid',
        })
      );
    }

    // Trade Markers (Manual closed trades + Automated Strategy Tester results)
    if (markersPluginRef.current) {
      const markers: SeriesMarker<Time>[] = [];
      const minTime = displayCandles[0]?.time ?? 0;
      const maxTime = displayCandles[displayCandles.length - 1]?.time ?? Infinity;

      if (!hidePositions) {
        for (const t of closedTrades) {
          if (t.symbol !== pane.symbol) continue;
          if (t.entryTime >= minTime && t.entryTime <= maxTime) {
            markers.push({
              time: t.entryTime as Time,
              position: t.side === 'buy' ? 'belowBar' : 'aboveBar',
              color: t.side === 'buy' ? '#26A69A' : '#EF5350',
              shape: t.side === 'buy' ? 'arrowUp' : 'arrowDown',
              text: t.side === 'buy' ? 'BUY' : 'SELL',
            });
          }
          if (t.exitTime >= minTime && t.exitTime <= maxTime) {
            markers.push({
              time: t.exitTime as Time,
              position: t.side === 'buy' ? 'aboveBar' : 'belowBar',
              color: t.pnlUsd >= 0 ? '#26A69A' : '#EF5350',
              shape: 'circle',
              text: `${t.pnlUsd >= 0 ? '+' : ''}$${t.pnlUsd.toFixed(0)}`,
            });
          }
        }
      }

      if (activeStrategyResult && activeStrategyResult.symbol === pane.symbol) {
        for (const m of activeStrategyResult.markers) {
          if (m.time < minTime || m.time > maxTime) continue;
          markers.push({
            time: m.time as Time,
            position: m.side === 'buy' ? 'belowBar' : 'aboveBar',
            color:
              m.type === 'sl'
                ? '#EF5350'
                : m.type === 'tp'
                ? '#26A69A'
                : m.side === 'buy'
                ? '#2962FF'
                : '#FF9800',
            shape: m.type === 'entry' ? (m.side === 'buy' ? 'arrowUp' : 'arrowDown') : 'circle',
            text: m.label,
          });
        }
      }

      markers.sort((a, b) => Number(a.time) - Number(b.time));
      markersPluginRef.current.setMarkers(markers);
    }

    scheduleOverlayRedraw(true);
  }, [
    displayCandles,
    pane.chartType,
    pane.symbol,
    pane.invertJpyUsd,
    chartSettings.showBidAsk,
    frictions,
    closedTrades,
    hidePositions,
    activeStrategyResult,
    baseLastCandle,
    scheduleOverlayRedraw,
  ]);

  // 8. Frame viewport cleanly on symbol/timeframe/chartType/DB sync/replay jump AND smoothly glide forward on replay step
  const lastViewKeyRef = useRef('');
  const prevCandlesLenRef = useRef(0);
  useEffect(() => {
    const chart = chartApiRef.current;
    if (!chart || displayCandles.length === 0) return;

    const viewKey = `${pane.symbol}_${pane.timeframe}_${pane.chartType}_${replayActive ? 1 : 0}_${replayJumpSeq}_${symbolSyncedAt}`;
    const total = displayCandles.length;
    const prevTotal = prevCandlesLenRef.current;
    prevCandlesLenRef.current = total;

    if (viewKey !== lastViewKeyRef.current) {
      lastViewKeyRef.current = viewKey;
      setHoveredCandle(null);
      chart.priceScale('right').applyOptions({ autoScale: true });
      const visibleBars = Math.min(total, 110);
      isUpdatingRangeRef.current = true;
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, total - visibleBars),
        to: total + 10,
      });
      setTimeout(() => {
        isUpdatingRangeRef.current = false;
      }, 40);
      scheduleOverlayRedraw(true);
    } else if (replayActive && total > prevTotal && prevTotal > 0) {
      // Smooth forward glide during Bar Replay Play / Step Forward without resetting user zoom
      const range = chart.timeScale().getVisibleLogicalRange();
      const delta = total - prevTotal;
      if (range && range.to >= prevTotal - 6) {
        isUpdatingRangeRef.current = true;
        chart.timeScale().setVisibleLogicalRange({
          from: range.from + delta,
          to: range.to + delta,
        });
        setTimeout(() => {
          isUpdatingRangeRef.current = false;
        }, 30);
      }
    }
  }, [
    pane.symbol,
    pane.timeframe,
    pane.chartType,
    replayActive,
    replayJumpSeq,
    symbolSyncedAt,
    displayCandles.length,
    scheduleOverlayRedraw,
  ]);

  // 9. Render Technical Indicators across Pane 0 (overlays) and Sub-Panes (oscillators & volume)
  useEffect(() => {
    const chart = chartApiRef.current;
    if (!chart) return;

    // Clear previous indicator series
    for (const s of indicatorSeriesRef.current) {
      try {
        chart.removeSeries(s);
      } catch {
        // ignore
      }
    }
    indicatorSeriesRef.current = [];

    if (hideIndicators || displayCandles.length < 3) return;

    const closes = displayCandles.map((c) => c.close);
    let nextSubPaneIndex = 1;

    const addLine = (
      data: Array<{ time: number; value: number; color?: string }>,
      color: string,
      paneIndex: number,
      lineWidth: 1 | 2 | 3 | 4 = 1,
      lineStyle: LineStyle = LineStyle.Solid
    ) => {
      if (data.length === 0) return;
      const s = chart.addSeries(
        LineSeries,
        {
          color,
          lineWidth,
          lineStyle,
          priceLineVisible: false,
          lastValueVisible: paneIndex > 0,
        },
        paneIndex
      );
      s.setData(
        data.map((d) => ({
          time: d.time as Time,
          value: d.value,
          ...(d.color ? { color: d.color } : {}),
        }))
      );
      indicatorSeriesRef.current.push(s);
    };

    const addHist = (
      data: Array<{ time: number; value: number; color?: string }>,
      paneIndex: number
    ) => {
      if (data.length === 0) return;
      const s = chart.addSeries(
        HistogramSeries,
        {
          priceLineVisible: false,
          lastValueVisible: false,
        },
        paneIndex
      );
      s.setData(data.map((d) => ({ time: d.time as Time, value: d.value, color: d.color })));
      indicatorSeriesRef.current.push(s);
    };

    for (const ind of indicators) {
      if (!ind.visible) continue;
      if (
        ind.type === 'sessions' ||
        ind.type === 'market_structure' ||
        ind.type === 'msnr' ||
        ind.type === 'smc_zones' ||
        ind.type === 'ict_concepts' ||
        ind.type === 'crt_ranges' ||
        ind.type === 'lit_inducement'
      ) {
        continue; // Rendered on synced 60 FPS Canvas overlay
      }

      if (ind.type === 'ema') {
        const len = Math.max(2, Number(ind.params.length) || 20);
        const vals = calcEMA(closes, len);
        const pts = vals
          .map((v, idx) => (v != null ? { time: displayCandles[idx].time, value: v } : null))
          .filter((x): x is { time: number; value: number } => x != null);
        addLine(pts, ind.colors.line || '#2962FF', 0, 2);
      } else if (ind.type === 'sma') {
        const len = Math.max(2, Number(ind.params.length) || 50);
        const vals = calcSMA(closes, len);
        const pts = vals
          .map((v, idx) => (v != null ? { time: displayCandles[idx].time, value: v } : null))
          .filter((x): x is { time: number; value: number } => x != null);
        addLine(pts, ind.colors.line || '#FF9800', 0, 2);
      } else if (ind.type === 'wma') {
        const len = Math.max(2, Number(ind.params.length) || 21);
        const vals = calcWMA(closes, len);
        const pts = vals
          .map((v, idx) => (v != null ? { time: displayCandles[idx].time, value: v } : null))
          .filter((x): x is { time: number; value: number } => x != null);
        addLine(pts, ind.colors.line || '#AB47BC', 0, 2);
      } else if (ind.type === 'vwap') {
        const pts = calcVWAP(displayCandles, ind.params.resetDaily !== false);
        addLine(pts, ind.colors.line || '#FBC02D', 0, 2);
      } else if (ind.type === 'bb') {
        const { basis, upper, lower } = calcBollingerBands(
          displayCandles,
          Number(ind.params.length) || 20,
          Number(ind.params.mult) || 2
        );
        addLine(basis, ind.colors.basis || '#2962FF', 0, 1);
        addLine(upper, ind.colors.upper || '#26A69A', 0, 1);
        addLine(lower, ind.colors.lower || '#EF5350', 0, 1);
      } else if (ind.type === 'supertrend') {
        const pts = calcSupertrend(
          displayCandles,
          Number(ind.params.period) || 10,
          Number(ind.params.multiplier) || 3,
          ind.colors.up || '#26A69A',
          ind.colors.down || '#EF5350'
        );
        addLine(pts, ind.colors.up || '#26A69A', 0, 2);
      } else if (ind.type === 'ichimoku') {
        const { tenkan, kijun, spanA, spanB } = calcIchimoku(
          displayCandles,
          Number(ind.params.conversion) || 9,
          Number(ind.params.base) || 26,
          Number(ind.params.spanB) || 52
        );
        addLine(tenkan, ind.colors.tenkan || '#2962FF', 0, 1);
        addLine(kijun, ind.colors.kijun || '#EF5350', 0, 1);
        addLine(spanA, ind.colors.spanA || '#26A69A', 0, 1, LineStyle.Dashed);
        addLine(spanB, ind.colors.spanB || '#FF9800', 0, 1, LineStyle.Dashed);
      } else if (ind.type === 'psar') {
        const pts = calcParabolicSAR(
          displayCandles,
          Number(ind.params.step) || 0.02,
          Number(ind.params.max) || 0.2
        );
        addLine(pts, ind.colors.dots || '#29B6F6', 0, 1, LineStyle.Dotted);
      } else if (ind.type === 'pivots') {
        const mode = ind.params.mode === 'fibonacci' ? 'fibonacci' : 'standard';
        const piv = calcPivotPoints(displayCandles, mode);
        addLine(piv.p, ind.colors.pivot || '#FBC02D', 0, 1, LineStyle.Dashed);
        addLine(piv.r1, ind.colors.resistance || '#EF5350', 0, 1, LineStyle.Dotted);
        addLine(piv.r2, ind.colors.resistance || '#EF5350', 0, 1, LineStyle.Dotted);
        addLine(piv.s1, ind.colors.support || '#26A69A', 0, 1, LineStyle.Dotted);
        addLine(piv.s2, ind.colors.support || '#26A69A', 0, 1, LineStyle.Dotted);
      } else if (ind.type === 'volume') {
        // Authentic TradingView bottom-overlay Volume inside Pane 0 (preserves 100% candlestick height!)
        const volHist = chart.addSeries(
          HistogramSeries,
          {
            priceScaleId: 'volume',
            priceFormat: { type: 'volume' },
            priceLineVisible: false,
            lastValueVisible: false,
          },
          0
        );
        volHist.priceScale().applyOptions({
          scaleMargins: { top: 0.82, bottom: 0 },
        });
        volHist.setData(
          displayCandles.map((c) => ({
            time: c.time as Time,
            value: c.volume,
            color:
              c.close >= c.open
                ? 'rgba(38, 166, 154, 0.32)'
                : 'rgba(239, 83, 80, 0.32)',
          }))
        );
        indicatorSeriesRef.current.push(volHist);

        const volMa = calcSMA(
          displayCandles.map((c) => c.volume),
          Number(ind.params.maLength) || 20
        );
        const maPts = volMa
          .map((v, i) => (v != null ? { time: displayCandles[i].time as Time, value: v } : null))
          .filter((x): x is { time: Time; value: number } => x != null);
        if (maPts.length > 0) {
          const volMaSeries = chart.addSeries(
            LineSeries,
            {
              priceScaleId: 'volume',
              color: 'rgba(251, 192, 45, 0.55)',
              lineWidth: 1,
              priceLineVisible: false,
              lastValueVisible: false,
            },
            0
          );
          volMaSeries.setData(maPts);
          indicatorSeriesRef.current.push(volMaSeries);
        }
      } else if (ind.type === 'rsi') {
        const pIdx = nextSubPaneIndex++;
        const { rsi, ma } = calcRSI(displayCandles, Number(ind.params.length) || 14, Number(ind.params.maLength) || 14);
        addLine(rsi, ind.colors.line || '#AB47BC', pIdx, 2);
        addLine(ma, ind.colors.ma || '#FBC02D', pIdx, 1);
      } else if (ind.type === 'macd') {
        const pIdx = nextSubPaneIndex++;
        const { macd, signal, histogram } = calcMACD(
          displayCandles,
          Number(ind.params.fast) || 12,
          Number(ind.params.slow) || 26,
          Number(ind.params.signal) || 9,
          ind.colors.histUp || '#26A69A',
          ind.colors.histDown || '#EF5350'
        );
        addHist(histogram, pIdx);
        addLine(macd, ind.colors.macd || '#2962FF', pIdx, 2);
        addLine(signal, ind.colors.signal || '#FF9800', pIdx, 1);
      } else if (ind.type === 'stoch') {
        const pIdx = nextSubPaneIndex++;
        const { kLine, dLine } = calcStochastic(
          displayCandles,
          Number(ind.params.kPeriod) || 14,
          Number(ind.params.dPeriod) || 3,
          Number(ind.params.smooth) || 3
        );
        addLine(kLine, ind.colors.k || '#2962FF', pIdx, 1);
        addLine(dLine, ind.colors.d || '#FF9800', pIdx, 1);
      } else if (ind.type === 'stoch_rsi') {
        const pIdx = nextSubPaneIndex++;
        const { kLine, dLine } = calcStochRSI(
          displayCandles,
          Number(ind.params.rsiLength) || 14,
          Number(ind.params.stochLength) || 14,
          Number(ind.params.k) || 3,
          Number(ind.params.d) || 3
        );
        addLine(kLine, ind.colors.k || '#2962FF', pIdx, 1);
        addLine(dLine, ind.colors.d || '#FF9800', pIdx, 1);
      } else if (ind.type === 'atr') {
        const pIdx = nextSubPaneIndex++;
        const atrArr = calcATR(displayCandles, Number(ind.params.length) || 14);
        const pts = atrArr
          .map((v, i) => (v != null ? { time: displayCandles[i].time, value: v } : null))
          .filter((x): x is { time: number; value: number } => x != null);
        addLine(pts, ind.colors.line || '#EF5350', pIdx, 2);
      } else if (ind.type === 'adx') {
        const pIdx = nextSubPaneIndex++;
        const { adx, diPlus, diMinus } = calcADX(displayCandles, Number(ind.params.length) || 14);
        addLine(adx, ind.colors.adx || '#FBC02D', pIdx, 2);
        addLine(diPlus, ind.colors.diPlus || '#26A69A', pIdx, 1);
        addLine(diMinus, ind.colors.diMinus || '#EF5350', pIdx, 1);
      }
    }

    // Set balanced pane stretch factors (main pane dominates)
    const chartPanes = chart.panes();
    if (chartPanes.length > 1) {
      chartPanes[0].setStretchFactor(3.4);
      for (let i = 1; i < chartPanes.length; i++) {
        chartPanes[i].setStretchFactor(1.0);
      }
    }

    requestAnimationFrame(() => redrawOverlay());
  }, [indicators, hideIndicators, displayCandles, redrawOverlay]);

  // 10. Redraw overlay whenever drawings, selection, visibility, or replay picking changes
  useEffect(() => {
    requestAnimationFrame(() => redrawOverlay());
  }, [drawings, selectedDrawingId, hideDrawings, hideIndicators, replayPickingBar, activeStrategyResult, redrawOverlay]);

  // Escape finishes multi-point draft or exits tool
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (draftDrawingRef.current) {
          const d = draftDrawingRef.current;
          draftDrawingRef.current = null;
          if (d.points.length >= 2) {
            addDrawing(d);
          }
          redrawOverlay();
        }
        measureDraftRef.current = null;
        zoomBoxRef.current = null;
        redrawOverlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [addDrawing, redrawOverlay]);

  // Helper to get pointer coordinates relative to overlay canvas
  const getPointerInfo = (e: React.PointerEvent | React.MouseEvent) => {
    const canvas = overlayCanvasRef.current;
    const mapper = createMapper();
    if (!canvas || !mapper) return null;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const rawTime = mapper.xToTime(x);
    const rawPrice = mapper.yToPrice(y);
    if (rawTime == null || rawPrice == null) return null;
    const snapped = snapPointToOHLC({ time: rawTime, price: rawPrice }, { x, y }, mapper, magnetMode);
    return { x, y, point: snapped, rawPoint: { time: rawTime, price: rawPrice }, mapper };
  };

  // Should canvas intercept pointer events?
  const isDrawingMode =
    replayPickingBar ||
    (activeTool !== 'crosshair' && activeTool !== 'dot' && activeTool !== 'arrow_cursor');

  // Pointer Handlers for Interactive Drawing Canvas
  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    setActivePaneId(pane.id);
    setContextMenu(null);

    const info = getPointerInfo(e);
    if (!info) return;

    // 1. Bar Replay Scissor Picker Mode
    if (replayPickingBar) {
      startReplayAtTimestamp(info.rawPoint.time);
      replayHoverXRef.current = null;
      redrawOverlay();
      return;
    }

    // 2. Shift+Click Measure Ruler shortcut
    if (e.shiftKey || activeTool === 'measure') {
      const m = createDrawingObject('measure', pane.symbol, [info.point, info.point], 999);
      measureDraftRef.current = m;
      redrawOverlay();
      return;
    }

    // 3. Zoom In tool
    if (activeTool === 'zoom_in') {
      zoomBoxRef.current = { x1: info.x, y1: info.y, x2: info.x, y2: info.y };
      redrawOverlay();
      return;
    }

    // 4. Eraser tool
    if (activeTool === 'eraser') {
      const symbolDrawings = drawings
        .filter((d) => d.symbol === pane.symbol && d.visible)
        .sort((a, b) => b.zIndex - a.zIndex);
      for (const d of symbolDrawings) {
        if (hitTestDrawing(d, { x: info.x, y: info.y }, info.mapper).hit) {
          deleteDrawing(d.id);
          return;
        }
      }
      return;
    }

    // 5. Cursor tools -> Hit-test existing drawings for select / drag / Ctrl+Drag clone
    const toolDef = ALL_DRAWING_TOOLS[activeTool];
    if (!toolDef || toolDef.requiredPoints === 0) {
      const symbolDrawings = drawings
        .filter((d) => d.symbol === pane.symbol && d.visible && d.visibleTimeframes.includes(pane.timeframe))
        .sort((a, b) => b.zIndex - a.zIndex);

      for (const d of symbolDrawings) {
        const res = hitTestDrawing(d, { x: info.x, y: info.y }, info.mapper);
        if (res.hit) {
          selectDrawing(d.id);
          if (d.locked) return;

          // Ctrl+Drag clones drawing immediately
          if (e.ctrlKey || e.metaKey) {
            duplicateDrawing(d.id);
            return;
          }

          dragStateRef.current = {
            type: res.anchorIndex >= 0 ? 'anchor' : 'drawing',
            drawingId: d.id,
            anchorIndex: res.anchorIndex,
            startPoint: info.rawPoint,
            origPoints: d.points.map((p) => ({ ...p })),
            origMeta: d.positionMeta ? { ...d.positionMeta } : undefined,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
          return;
        }
      }
      selectDrawing(null);
      return;
    }

    // 6. Active Drawing Tool placement
    const maxZ = drawings.reduce((m, d) => Math.max(m, d.zIndex), 0);

    // Freehand brush / highlighter
    if (activeTool === 'brush' || activeTool === 'highlighter') {
      const draft = createDrawingObject(activeTool, pane.symbol, [info.rawPoint], maxZ + 1);
      draftDrawingRef.current = draft;
      dragStateRef.current = { type: 'freehand', startPoint: info.rawPoint };
      e.currentTarget.setPointerCapture(e.pointerId);
      redrawOverlay();
      return;
    }

    // 1-point instant tools (Horizontal Line, Vertical Line, Long/Short Position, Anchored VWAP, Text, Note, Flag, Signpost)
    if (toolDef.requiredPoints === 1) {
      let extra: Partial<DrawingObject> | undefined;
      if (activeTool === 'long_position' || activeTool === 'short_position') {
        const isLong = activeTool === 'long_position';
        const step = spec.pipSize * 18;
        const stopPrice = Number((isLong ? info.point.price - step : info.point.price + step).toFixed(decimals));
        const targetPrice = Number((isLong ? info.point.price + step * 2.2 : info.point.price - step * 2.2).toFixed(decimals));
        const endTime = info.point.time + TIMEFRAME_SECONDS[pane.timeframe] * 14;
        const created = createDrawingObject(
          activeTool,
          pane.symbol,
          [info.point, { time: endTime, price: info.point.price }],
          maxZ + 1,
          {
            positionMeta: {
              stopPrice,
              targetPrice,
              riskPercent: 1,
              accountSize: useTradingStore.getState().balance,
            },
          }
        );
        addDrawing(created);
        return;
      }
      const created = createDrawingObject(activeTool, pane.symbol, [info.point], maxZ + 1, extra);
      addDrawing(created);
      return;
    }

    // Multi-point tools (2-pt, 3-pt, 4-pt, 5-pt, 6-pt, 7-pt, or open polyline/path)
    if (!draftDrawingRef.current) {
      draftDrawingRef.current = createDrawingObject(activeTool, pane.symbol, [info.point, info.point], maxZ + 1);
      redrawOverlay();
    } else {
      const draft = draftDrawingRef.current;
      const committedPoints = [...draft.points.slice(0, -1), info.point];
      if (toolDef.requiredPoints > 0 && committedPoints.length >= toolDef.requiredPoints) {
        draftDrawingRef.current = null;
        addDrawing({ ...draft, points: committedPoints });
      } else {
        draftDrawingRef.current = { ...draft, points: [...committedPoints, info.point] };
      }
      redrawOverlay();
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const info = getPointerInfo(e);
    if (!info) return;

    if (replayPickingBar) {
      replayHoverXRef.current = info.x;
      redrawOverlay();
      return;
    }

    if (measureDraftRef.current) {
      measureDraftRef.current = {
        ...measureDraftRef.current,
        points: [measureDraftRef.current.points[0], info.point],
      };
      redrawOverlay();
      return;
    }

    if (zoomBoxRef.current) {
      zoomBoxRef.current = { ...zoomBoxRef.current, x2: info.x, y2: info.y };
      redrawOverlay();
      return;
    }

    if (dragStateRef.current) {
      const ds = dragStateRef.current;
      if (ds.type === 'freehand' && draftDrawingRef.current) {
        draftDrawingRef.current = {
          ...draftDrawingRef.current,
          points: [...draftDrawingRef.current.points, info.rawPoint],
        };
        redrawOverlay();
        return;
      }

      if (ds.type === 'drawing' && ds.drawingId && ds.origPoints) {
        const dt = info.rawPoint.time - ds.startPoint.time;
        const dp = info.rawPoint.price - ds.startPoint.price;
        const nextPoints = ds.origPoints.map((p) => ({ time: p.time + dt, price: p.price + dp }));
        const patch: Partial<DrawingObject> = { points: nextPoints };
        if (ds.origMeta) {
          patch.positionMeta = {
            ...ds.origMeta,
            stopPrice: Number((ds.origMeta.stopPrice + dp).toFixed(decimals)),
            targetPrice: Number((ds.origMeta.targetPrice + dp).toFixed(decimals)),
          };
        }
        updateDrawing(ds.drawingId, patch, false);
        return;
      }

      if (ds.type === 'anchor' && ds.drawingId && ds.origPoints && ds.anchorIndex != null) {
        const drawing = drawings.find((d) => d.id === ds.drawingId);
        if (!drawing) return;

        // Position tools have anchors: 0=Entry, 1=RightWidth, 2=Stop, 3=Target
        if ((drawing.tool === 'long_position' || drawing.tool === 'short_position') && ds.origMeta) {
          if (ds.anchorIndex === 2) {
            updateDrawing(ds.drawingId, {
              positionMeta: { ...ds.origMeta, stopPrice: Number(info.point.price.toFixed(decimals)) },
            });
            return;
          }
          if (ds.anchorIndex === 3) {
            updateDrawing(ds.drawingId, {
              positionMeta: { ...ds.origMeta, targetPrice: Number(info.point.price.toFixed(decimals)) },
            });
            return;
          }
        }

        const nextPoints = ds.origPoints.map((p, idx) => (idx === ds.anchorIndex ? info.point : p));
        updateDrawing(ds.drawingId, { points: nextPoints }, false);
        return;
      }
    }

    if (draftDrawingRef.current) {
      const pts = draftDrawingRef.current.points;
      draftDrawingRef.current = {
        ...draftDrawingRef.current,
        points: [...pts.slice(0, -1), info.point],
      };
      redrawOverlay();
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (measureDraftRef.current) {
      // Keep measure visible until next click or release
      setTimeout(() => {
        measureDraftRef.current = null;
        redrawOverlay();
      }, 2200);
      return;
    }

    if (zoomBoxRef.current) {
      const box = zoomBoxRef.current;
      zoomBoxRef.current = null;
      const mapper = createMapper();
      if (mapper && Math.abs(box.x2 - box.x1) > 15 && chartApiRef.current) {
        const t1 = mapper.xToTime(Math.min(box.x1, box.x2));
        const t2 = mapper.xToTime(Math.max(box.x1, box.x2));
        if (t1 != null && t2 != null && t2 > t1) {
          try {
            chartApiRef.current.timeScale().setVisibleRange({ from: t1 as Time, to: t2 as Time });
          } catch {
            // ignore
          }
        }
      }
      setActiveTool('crosshair');
      redrawOverlay();
      return;
    }

    if (dragStateRef.current) {
      const ds = dragStateRef.current;
      dragStateRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      if (ds.type === 'freehand' && draftDrawingRef.current) {
        const completed = draftDrawingRef.current;
        draftDrawingRef.current = null;
        if (completed.points.length >= 2) {
          addDrawing(completed);
        }
        redrawOverlay();
      }
    }
  };

  const handleCanvasDoubleClick = () => {
    if (draftDrawingRef.current) {
      const completed = draftDrawingRef.current;
      draftDrawingRef.current = null;
      if (completed.points.length >= 2) {
        addDrawing({ ...completed, points: completed.points.slice(0, -1) });
      }
      redrawOverlay();
    }
  };

  // When on crosshair/cursor mode, listen on wrapper click to allow selecting drawings without blocking LWC pan/zoom!
  const handleContainerMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    setActivePaneId(pane.id);
    setContextMenu(null);
    if (e.button !== 0 || isDrawingMode) return;

    if (e.shiftKey) {
      // Shift+Click activates Measure Ruler cleanly
      const info = getPointerInfo(e);
      if (info) {
        measureDraftRef.current = createDrawingObject('measure', pane.symbol, [info.point, info.point], 999);
        redrawOverlay();
      }
      return;
    }

    // Fast path: skip hit-testing when there are no visible drawings on this symbol
    if (drawings.length === 0) return;
    const symbolDrawings = drawings
      .filter((d) => d.symbol === pane.symbol && d.visible && d.visibleTimeframes.includes(pane.timeframe))
      .sort((a, b) => b.zIndex - a.zIndex);
    if (symbolDrawings.length === 0) return;

    const info = getPointerInfo(e);
    if (!info) return;

    for (const d of symbolDrawings) {
      const hit = hitTestDrawing(d, { x: info.x, y: info.y }, info.mapper);
      if (hit.hit) {
        selectDrawing(d.id);
        return;
      }
    }
    if (selectedDrawingId) selectDrawing(null);
  };

  const resetChartView = () => {
    const chart = chartApiRef.current;
    if (!chart || displayCandles.length === 0) return;
    if (activeWindowEndSec != null) {
      pendingRangeAnchorRef.current = null;
      lastViewKeyRef.current = '';
      setHistoryWindow({
        key: historyBaseKey,
        lookbackDays: DEFAULT_LOOKBACK_DAYS[pane.timeframe],
        windowEndSec: null,
      });
    }
    chart.priceScale('right').applyOptions({ autoScale: true });
    const total = displayCandles.length;
    chart.timeScale().setVisibleLogicalRange({
      from: Math.max(0, total - Math.min(total, 130)),
      to: total + 10,
    });
    setActiveRangePreset(null);
    setContextMenu(null);
  };

  // Live TradingView bottom-right UTC / Timezone clock
  useEffect(() => {
    const updateClock = () => {
      const tz = chartSettings.timezone || 'UTC';
      try {
        const now = new Date();
        const timeStr = new Intl.DateTimeFormat('en-GB', {
          timeZone: tz,
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        }).format(now);
        const shortTz = tz === 'UTC' ? 'UTC' : tz.split('/').pop()?.replace('_', ' ') ?? tz;
        setClockText(`${timeStr} (${shortTz})`);
      } catch {
        setClockText(`${new Date().toISOString().slice(11, 19)} (UTC)`);
      }
    };
    updateClock();
    const id = window.setInterval(updateClock, 1000);
    return () => window.clearInterval(id);
  }, [chartSettings.timezone]);

  // TradingView 1-Click Instant Order (top-left SELL / BUY buttons)
  const handleInstantOrder = (side: 'buy' | 'sell') => {
    const px = lastCandle?.close ?? spec.basePrice;
    const slDist = pipsToPrice(20, pane.symbol);
    const tpDist = pipsToPrice(40, pane.symbol);
    const sl = Number((side === 'buy' ? px - slDist : px + slDist).toFixed(spec.decimals));
    const tp = Number((side === 'buy' ? px + tpDist : px - tpDist).toFixed(spec.decimals));
    placeOrder({
      symbol: pane.symbol,
      side,
      type: 'market',
      stopLoss: sl,
      takeProfit: tp,
      riskMode: 'percent',
      riskValue: 1,
      timeframe: pane.timeframe,
      tag: 'One-Click Chart Order',
    });
  };

  // TradingView Bottom-Bar Quick Date Range Presets (1D, 5D, 1M, 3M, 6M, YTD, 1Y, 3Y, All)
  const handleQuickRange = (preset: '1D' | '5D' | '1M' | '3M' | '6M' | 'YTD' | '1Y' | '3Y' | 'ALL') => {
    setActiveRangePreset(preset);
    const nowSec = replayActive && replayTimestamp != null ? replayTimestamp : lastCandle?.time ?? Math.floor(Date.now() / 1000);
    const ytdDays = Math.max(
      7,
      Math.ceil((nowSec - Math.floor(Date.UTC(new Date(nowSec * 1000).getUTCFullYear(), 0, 1) / 1000)) / 86400)
    );
    const targetConfig: Record<typeof preset, { days: number; tf: ChartPaneState['timeframe'] }> = {
      '1D': { days: 1, tf: '5m' },
      '5D': { days: 5, tf: '15m' },
      '1M': { days: 30, tf: '1H' },
      '3M': { days: 90, tf: '4H' },
      '6M': { days: 180, tf: '4H' },
      YTD: { days: ytdDays, tf: '1D' },
      '1Y': { days: 365, tf: '1D' },
      '3Y': { days: 1095, tf: '1W' },
      ALL: { days: 1120, tf: '1W' },
    };
    const cfg = targetConfig[preset];
    if (pane.timeframe !== cfg.tf) {
      setPaneTimeframe(pane.id, cfg.tf);
    }
    const targetSpanSec = cfg.days * 86400;
    const neededLookback = Math.min(1120, Math.max(cfg.days + 5, DEFAULT_LOOKBACK_DAYS[cfg.tf]));
    setHistoryWindow({
      key: historyBaseKey,
      lookbackDays: neededLookback,
      windowEndSec: null,
    });
    const chart = chartApiRef.current;
    if (chart && displayCandles.length > 0 && pane.timeframe === cfg.tf) {
      const fromSec = nowSec - targetSpanSec;
      const fromIdx = Math.max(0, findNearestCandleIndexByTime(displayCandles, fromSec));
      chart.priceScale('right').applyOptions({ autoScale: true });
      chart.timeScale().setVisibleLogicalRange({
        from: fromIdx,
        to: displayCandles.length + 6,
      });
    }
  };

  // Interactive draggable SL/TP line handler on chart overlay
  const startDraggingPositionLine = (
    e: React.PointerEvent,
    pos: OpenPosition,
    field: 'stopLoss' | 'takeProfit'
  ) => {
    e.stopPropagation();
    const startMove = (ev: PointerEvent) => {
      const canvas = overlayCanvasRef.current;
      const series = mainSeriesRef.current;
      if (!canvas || !series) return;
      const rect = canvas.getBoundingClientRect();
      const y = ev.clientY - rect.top;
      const price = series.coordinateToPrice(y);
      if (price != null && Number.isFinite(price)) {
        modifyPositionLevels(pos.id, { [field]: Number(price.toFixed(decimals)) });
      }
    };
    const endMove = () => {
      window.removeEventListener('pointermove', startMove);
      window.removeEventListener('pointerup', endMove);
    };
    window.addEventListener('pointermove', startMove);
    window.addEventListener('pointerup', endMove);
  };

  // Open positions & pending orders for this symbol
  const symbolPositions = useMemo(
    () => (hidePositions ? [] : positions.filter((p) => p.symbol === pane.symbol)),
    [positions, pane.symbol, hidePositions]
  );
  const symbolPending = useMemo(
    () => (hidePositions ? [] : pendingOrders.filter((o) => o.symbol === pane.symbol)),
    [pendingOrders, pane.symbol, hidePositions]
  );
  hasPositionOverlaysRef.current = symbolPositions.length > 0 || symbolPending.length > 0;

  // Legend display candle (hovered or latest)
  const legendCandle = hoveredCandle ?? lastCandle;
  const legendChange = legendCandle && prevCandle ? legendCandle.close - legendCandle.open : 0;
  const legendChangePct = legendCandle && legendCandle.open ? (legendChange / legendCandle.open) * 100 : 0;
  const isBullBar = legendChange >= 0;

  const cursorClass = replayPickingBar
    ? 'cursor-col-resize'
    : activeTool === 'dot'
    ? 'cursor-cell'
    : activeTool === 'arrow_cursor'
    ? 'cursor-default'
    : activeTool === 'eraser'
    ? 'cursor-not-allowed'
    : isDrawingMode
    ? 'cursor-crosshair'
    : '';

  // Compute y-coordinates for on-chart position management lines
  const seriesApi = mainSeriesRef.current;
  const currentPrice = lastCandle?.close ?? spec.basePrice;
  void overlayVersion; // subscribe to pan/zoom coordinate updates when positions exist

  const halfSpreadPx = pipsToPrice(frictions[pane.symbol].spreadPips / 2, pane.symbol);
  const effHalfSpread = pane.symbol === 'USDJPY' && pane.invertJpyUsd ? halfSpreadPx * 0.00004 : halfSpreadPx;
  const bidPrice = currentPrice - effHalfSpread;
  const askPrice = currentPrice + effHalfSpread;
  const spreadPipsLabel = frictions[pane.symbol].spreadPips.toFixed(1);

  return (
    <div
      ref={containerRef}
      data-testid={`chart-pane-${pane.id}`}
      data-symbol={pane.symbol}
      data-timeframe={pane.timeframe}
      data-bars-loaded={displayCandles.length}
      data-last-time={lastCandle?.time ?? ''}
      data-last-close={lastCandle?.close ?? ''}
      onMouseDown={handleContainerMouseDown}
      onContextMenu={(e) => {
        e.preventDefault();
        setContextMenu({ x: e.clientX, y: e.clientY });
      }}
      className={`relative flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden bg-[#131722] select-none-canvas ${
        isActive ? '' : 'opacity-95'
      }`}
    >
      {/* Main Chart Canvas Viewport */}
      <div className={`relative flex-1 min-w-0 min-h-0 overflow-hidden touch-none overscroll-none ${cursorClass}`}>
        {/* Thin Non-Blocking Top Progress Bar during Async Fetches */}
        {(isLoadingCandles || datasetsLoading) && (
          <div
            aria-label="Loading market data"
            className="absolute top-0 left-0 right-0 h-[2px] z-[20] overflow-hidden bg-[#2962FF]/20"
          >
            <div className="h-full w-1/3 bg-[#2962FF] animate-pulse" />
          </div>
        )}

        {/* Honest Empty / Unsynced or Error Overlay (never silently fabricates data) */}
        {!datasetsLoading && (provenance === 'none' || candleLoadError) && (
          <div
            data-testid={`chart-no-data-${pane.id}`}
            className="absolute inset-0 z-[15] flex items-center justify-center p-4 bg-[#131722]/92"
          >
            <div className="max-w-md w-full bg-[#1E222D] border border-[#2A2E39] rounded-md p-5 space-y-3 shadow-2xl">
              <div className="flex items-center gap-2 text-[#F0F3FA] font-semibold text-sm">
                <AlertTriangle className="w-4 h-4 text-[#FBC02D] shrink-0" />
                {candleLoadError
                  ? `Unable to load ${displayTicker}`
                  : `No local historical data for ${displayTicker}`}
              </div>
              <p className="text-xs text-[#A1A7B5] leading-relaxed">
                {candleLoadError ? (
                  candleLoadError
                ) : (
                  <>
                    QuantReplay never fabricates prices silently. Run{' '}
                    <code className="px-1.5 py-0.5 rounded bg-[#131722] text-[#4FD1C5] font-mono">
                      npm run data:sync -- --symbol {pane.symbol}
                    </code>{' '}
                    to download 3 years of real 1-minute data, import a CSV, or explicitly enable
                    Synthetic Demo Mode.
                  </>
                )}
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {candleLoadError && (
                  <button
                    type="button"
                    onClick={() => setRetryToken((v) => v + 1)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white text-xs font-medium"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Retry
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveModal('data_manager')}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white text-xs font-medium"
                >
                  <Database className="w-3.5 h-3.5" />
                  Open Data Manager
                </button>
                <button
                  type="button"
                  onClick={() => setDemoModeEnabled(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#2A2E39] hover:bg-[#363A45] border border-[#FBC02D]/40 text-[#FBC02D] text-xs font-medium"
                >
                  <FlaskConical className="w-3.5 h-3.5" />
                  Use demo data
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Background Watermark */}
        {chartSettings.showWatermark && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center z-0 overflow-hidden"
          >
            <span className="text-[44px] sm:text-[64px] font-bold tracking-tight text-[#D1D4DC]/[0.04] leading-none">
              {isBlindMasked ? 'BLIND REPLAY' : displayTicker}
            </span>
            <span className="text-[18px] sm:text-[24px] font-semibold tracking-wider text-[#D1D4DC]/[0.035] mt-1">
              {isBlindMasked ? `${pane.timeframe} · HIDDEN` : `${pane.timeframe} · ${spec.exchange}`}
            </span>
          </div>
        )}

        {/* Lightweight Charts v5 Container */}
        <div ref={chartHostRef} className="w-full h-full relative z-[1] touch-none overscroll-none" />

        {/* Synced 60 FPS Drawing & Overlay Canvas */}
        <canvas
          ref={overlayCanvasRef}
          data-testid={`drawing-canvas-${pane.id}`}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onDoubleClick={handleCanvasDoubleClick}
          className={`absolute inset-0 w-full h-full z-[5] touch-none ${
            isDrawingMode ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        />

        {/* Top-Left Legend + Provenance Badge + 1-Click Buy/Sell + Interactive Indicators */}
        <div className="pointer-events-none absolute top-2 left-2.5 z-[6] flex flex-col gap-1.5 max-w-[calc(100%-86px)] sm:max-w-[calc(100%-110px)]">
          {/* Row 1: Symbol Badge + Name · TF · Provenance + OHLCV */}
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] leading-tight">
            {isBlindMasked ? (
              <span className="px-1.5 py-0.5 rounded bg-[#2962FF]/20 border border-[#2962FF]/50 text-[#7CA8FF] text-[11px] font-semibold">
                BLIND · {pane.timeframe}
              </span>
            ) : (
              <>
                <SymbolBadge symbol={pane.symbol} size="sm" />
                <span className="font-semibold text-[#F0F3FA] hidden sm:inline">{spec.displayName}</span>
                <span className="font-semibold text-[#F0F3FA] sm:hidden">{displayTicker}</span>
                <span className="text-[#A1A7B5]">·</span>
                <span className="text-[#D1D4DC] font-medium text-[12px]">{pane.timeframe}</span>
                <div className="pointer-events-auto inline-flex">
                  <ProvenanceBadge symbol={pane.symbol} compact />
                </div>
              </>
            )}
            {pane.symbol === 'USDJPY' && pane.invertJpyUsd && !isBlindMasked && (
              <span className="text-[10px] font-semibold text-[#2962FF]">INVERTED</span>
            )}
            {replayActive && (
              <span className="text-[10px] font-semibold text-[#FBC02D]">REPLAY</span>
            )}
            {viewingRunId && (
              <span className="text-[10px] font-semibold text-[#7CA8FF]">VIEWING RUN</span>
            )}
            {legendCandle && (
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-[11px] tabular-nums ml-0.5">
                <span className="text-[#A1A7B5]">
                  O
                  <span className={isBullBar ? 'text-[#26A69A] ml-0.5' : 'text-[#EF5350] ml-0.5'}>
                    {formatPrice(legendCandle.open, pane.symbol, pane.invertJpyUsd)}
                  </span>
                </span>
                <span className="text-[#A1A7B5]">
                  H
                  <span className={isBullBar ? 'text-[#26A69A] ml-0.5' : 'text-[#EF5350] ml-0.5'}>
                    {formatPrice(legendCandle.high, pane.symbol, pane.invertJpyUsd)}
                  </span>
                </span>
                <span className="text-[#A1A7B5]">
                  L
                  <span className={isBullBar ? 'text-[#26A69A] ml-0.5' : 'text-[#EF5350] ml-0.5'}>
                    {formatPrice(legendCandle.low, pane.symbol, pane.invertJpyUsd)}
                  </span>
                </span>
                <span className="text-[#A1A7B5]">
                  C
                  <span className={isBullBar ? 'text-[#26A69A] ml-0.5' : 'text-[#EF5350] ml-0.5'}>
                    {formatPrice(legendCandle.close, pane.symbol, pane.invertJpyUsd)}
                  </span>
                </span>
                <span className={isBullBar ? 'text-[#26A69A]' : 'text-[#EF5350]'}>
                  {isBullBar ? '+' : ''}
                  {legendChange.toFixed(decimals > 2 ? 4 : 2)} ({isBullBar ? '+' : ''}
                  {legendChangePct.toFixed(2)}%)
                </span>
                {countdownText && (
                  <span className="text-[#A1A7B5] ml-0.5 hidden lg:inline">{countdownText}</span>
                )}
              </div>
            )}
          </div>

          {/* Row 2: Authentic TradingView 1-Click SELL / Spread / BUY Instant Order Buttons */}
          <div className="pointer-events-auto flex items-center gap-1.5 w-fit">
            <button
              type="button"
              data-testid={`instant-sell-${pane.id}`}
              onClick={() => handleInstantOrder('sell')}
              title="Sell Market (1% risk · 20p SL / 40p TP)"
              className="flex flex-col items-center justify-center min-w-[66px] sm:min-w-[74px] px-2 py-0.5 rounded bg-[#131722]/90 hover:bg-[#EF5350] border border-[#EF5350]/85 text-[#EF5350] hover:text-white transition-colors leading-tight"
            >
              <span className="font-mono text-[11px] font-semibold tabular-nums">
                {formatPrice(bidPrice, pane.symbol, pane.invertJpyUsd)}
              </span>
              <span className="text-[9px] font-semibold tracking-wider uppercase opacity-90">SELL</span>
            </button>

            <span
              title="Current Spread (pips)"
              className="text-[10px] font-mono tabular-nums text-[#787B86] px-0.5 select-none"
            >
              {spreadPipsLabel}
            </span>

            <button
              type="button"
              data-testid={`instant-buy-${pane.id}`}
              onClick={() => handleInstantOrder('buy')}
              title="Buy Market (1% risk · 20p SL / 40p TP)"
              className="flex flex-col items-center justify-center min-w-[66px] sm:min-w-[74px] px-2 py-0.5 rounded bg-[#131722]/90 hover:bg-[#2962FF] border border-[#2962FF]/85 text-[#2962FF] hover:text-white transition-colors leading-tight"
            >
              <span className="font-mono text-[11px] font-semibold tabular-nums">
                {formatPrice(askPrice, pane.symbol, pane.invertJpyUsd)}
              </span>
              <span className="text-[9px] font-semibold tracking-wider uppercase opacity-90">BUY</span>
            </button>
          </div>

          {/* Row 3: TradingView Collapsible Interactive Indicator Legend Rows */}
          {!hideIndicators && indicators.length > 0 && (
            <div className="pointer-events-auto flex flex-col items-start gap-0.5">
              {indicatorsExpanded &&
                indicators.map((ind) => (
                  <div
                    key={ind.id}
                    className="group/ind flex items-center gap-1.5 px-1 py-0.5 -ml-1 rounded hover:bg-[#1E222D]/90 text-[11px] leading-none transition-colors"
                  >
                    <span
                      className="inline-block w-1.5 h-1.5 rounded-full shrink-0"
                      style={{
                        backgroundColor: ind.visible
                          ? Object.values(ind.colors)[0] || '#2962FF'
                          : '#434651',
                      }}
                    />
                    <span className={ind.visible ? 'text-[#D1D4DC]' : 'text-[#787B86] line-through'}>
                      {ind.name}
                    </span>
                    <div className="flex items-center gap-0.5 opacity-0 group-hover/ind:opacity-100 transition-opacity ml-1">
                      <button
                        type="button"
                        onClick={() => toggleIndicatorVisibility(ind.id)}
                        title={ind.visible ? `Hide ${ind.name}` : `Show ${ind.name}`}
                        aria-label={`Toggle ${ind.name}`}
                        className="p-0.5 rounded hover:bg-[#2A2E39] text-[#787B86] hover:text-[#F0F3FA]"
                      >
                        {ind.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => removeIndicator(ind.id)}
                        title={`Remove ${ind.name}`}
                        aria-label={`Remove ${ind.name}`}
                        className="p-0.5 rounded hover:bg-[#2A2E39] text-[#787B86] hover:text-[#EF5350]"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
              <button
                type="button"
                onClick={() => setIndicatorsExpanded(!indicatorsExpanded)}
                title={indicatorsExpanded ? 'Collapse indicator legend' : 'Expand indicator legend'}
                aria-label="Toggle indicator legend"
                className="w-5 h-4 rounded bg-[#1E222D]/85 hover:bg-[#2A2E39] border border-[#2A2E39] flex items-center justify-center text-[#787B86] hover:text-[#D1D4DC] transition-colors mt-0.5"
              >
                {indicatorsExpanded ? (
                  <ChevronUp className="w-3 h-3" />
                ) : (
                  <ChevronDown className="w-3 h-3" />
                )}
              </button>
            </div>
          )}
        </div>

      {/* Interactive On-Chart Position Lines (Draggable SL / TP + Live P&L + Inline BE / 25% / 50% / Rev / Close) */}
      {seriesApi && (
        <div className="pointer-events-none absolute inset-0 z-[7] overflow-hidden">
          {symbolPositions.map((pos) => {
            const entryY = seriesApi.priceToCoordinate(pos.entryPrice);
            const slY = pos.stopLoss != null ? seriesApi.priceToCoordinate(pos.stopLoss) : null;
            const tpY = pos.takeProfit != null ? seriesApi.priceToCoordinate(pos.takeProfit) : null;
            const { pnlUsd, rMultiple } = getPositionUnrealized(pos, currentPrice);
            const isWin = pnlUsd >= 0;

            return (
              <React.Fragment key={pos.id}>
                {/* Entry Price Line + Quick Controls */}
                {entryY != null && entryY > 12 && entryY < 1000 && (
                  <div
                    style={{ transform: `translateY(${entryY - 11}px)` }}
                    className="absolute left-0 right-16 flex items-center pointer-events-none"
                  >
                    <div
                      className={`h-[1px] flex-1 ${
                        pos.side === 'buy' ? 'bg-[#2962FF]' : 'bg-[#EF5350]'
                      }`}
                    />
                    <div className="pointer-events-auto flex items-center bg-[#1E222D] border border-[#2962FF] rounded text-[10px] font-mono tabular-nums shadow-lg overflow-hidden mr-2">
                      <span
                        className={`px-1.5 py-0.5 font-semibold text-white ${
                          pos.side === 'buy' ? 'bg-[#2962FF]' : 'bg-[#EF5350]'
                        }`}
                      >
                        {pos.side === 'buy' ? 'LONG' : 'SHORT'} {pos.lots}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 font-semibold ${
                          isWin ? 'text-[#26A69A]' : 'text-[#EF5350]'
                        }`}
                      >
                        {isWin ? '+' : ''}${pnlUsd.toFixed(2)} ({rMultiple >= 0 ? '+' : ''}{rMultiple}R)
                      </span>
                      <button
                        type="button"
                        onClick={() => movePositionToBreakeven(pos.id)}
                        title="Move SL to Breakeven"
                        className="px-1.5 py-0.5 text-[#D1D4DC] hover:bg-[#2A2E39] border-l border-[#2A2E39]"
                      >
                        BE
                      </button>
                      <button
                        type="button"
                        onClick={() => closePosition(pos.id, 0.25)}
                        title="Close 25% Partial"
                        className="px-1.5 py-0.5 text-[#D1D4DC] hover:bg-[#2A2E39] border-l border-[#2A2E39]"
                      >
                        25%
                      </button>
                      <button
                        type="button"
                        onClick={() => closePosition(pos.id, 0.5)}
                        title="Close 50% Partial"
                        className="px-1.5 py-0.5 text-[#D1D4DC] hover:bg-[#2A2E39] border-l border-[#2A2E39]"
                      >
                        50%
                      </button>
                      <button
                        type="button"
                        onClick={() => reversePosition(pos.id)}
                        title="Reverse Position"
                        className="px-1.5 py-0.5 text-[#D1D4DC] hover:bg-[#2A2E39] border-l border-[#2A2E39]"
                      >
                        Rev
                      </button>
                      <button
                        type="button"
                        onClick={() => closePosition(pos.id, 1)}
                        title="Close Full Position"
                        aria-label="Close position"
                        className="px-1.5 py-0.5 text-[#EF5350] hover:bg-[#EF5350] hover:text-white border-l border-[#2A2E39]"
                      >
                        ×
                      </button>
                    </div>
                  </div>
                )}

                {/* Draggable Stop Loss Line */}
                {slY != null && slY > 8 && slY < 1000 && (
                  <div
                    style={{ transform: `translateY(${slY - 9}px)` }}
                    className="absolute left-0 right-16 flex items-center pointer-events-none"
                  >
                    <div className="h-[1px] flex-1 border-t border-dashed border-[#EF5350]" />
                    <button
                      type="button"
                      onPointerDown={(e) => startDraggingPositionLine(e, pos, 'stopLoss')}
                      title="Drag to adjust Stop Loss"
                      className="pointer-events-auto cursor-ns-resize px-1.5 py-0.5 bg-[#EF5350] text-white text-[10px] font-mono font-semibold rounded mr-2"
                    >
                      SL {formatPrice(pos.stopLoss!, pane.symbol, pane.invertJpyUsd)}
                    </button>
                  </div>
                )}

                {/* Draggable Take Profit Line */}
                {tpY != null && tpY > 8 && tpY < 1000 && (
                  <div
                    style={{ transform: `translateY(${tpY - 9}px)` }}
                    className="absolute left-0 right-16 flex items-center pointer-events-none"
                  >
                    <div className="h-[1px] flex-1 border-t border-dashed border-[#26A69A]" />
                    <button
                      type="button"
                      onPointerDown={(e) => startDraggingPositionLine(e, pos, 'takeProfit')}
                      title="Drag to adjust Take Profit"
                      className="pointer-events-auto cursor-ns-resize px-1.5 py-0.5 bg-[#26A69A] text-white text-[10px] font-mono font-semibold rounded mr-2"
                    >
                      TP {formatPrice(pos.takeProfit!, pane.symbol, pane.invertJpyUsd)}
                    </button>
                  </div>
                )}
              </React.Fragment>
            );
          })}

          {/* Pending Orders Lines */}
          {symbolPending.map((ord) => {
            const y = seriesApi.priceToCoordinate(ord.entryPrice);
            if (y == null || y < 8 || y > 1000) return null;
            return (
              <div
                key={ord.id}
                style={{ transform: `translateY(${y - 9}px)` }}
                className="absolute left-0 right-16 flex items-center pointer-events-none"
              >
                <div className="h-[1px] flex-1 border-t border-dashed border-[#FBC02D]" />
                <span className="px-1.5 py-0.5 bg-[#1E222D] border border-[#FBC02D] text-[#FBC02D] text-[10px] font-mono rounded mr-2">
                  {ord.side.toUpperCase()} {ord.type.toUpperCase()} {ord.lots} @{' '}
                  {formatPrice(ord.entryPrice, pane.symbol, pane.invertJpyUsd)}
                </span>
              </div>
            );
          })}
        </div>
      )}

        {/* Floating Jump-to-Latest Button (only appears when scrolled away into history) */}
        {isScrolledAway && (
          <button
            type="button"
            data-testid={`jump-latest-btn-${pane.id}`}
            onClick={resetChartView}
            title="Scroll to Latest Candle"
            aria-label="Scroll to Latest Candle"
            className="absolute bottom-9 right-20 z-[8] w-7 h-7 rounded-full bg-[#1E222D]/95 hover:bg-[#2962FF] border border-[#2A2E39] hover:border-[#2962FF] text-[#D1D4DC] hover:text-white flex items-center justify-center shadow-lg transition-colors"
          >
            <ChevronsRight className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Authentic TradingView Bottom Chart Strip (1D 5D 1M 3M 6M YTD 1Y 3Y All | Go to | Live Clock | % log auto) */}
      <div className="h-[34px] shrink-0 bg-[#131722] border-t border-[#2A2E39]/80 flex items-center justify-between px-2 sm:px-3 gap-2 select-none z-[8]">
        {/* Left: Quick Date Ranges + Go-to-Date Calendar */}
        <div className="flex items-center gap-0.5 overflow-x-auto no-scrollbar">
          {(['1D', '5D', '1M', '3M', '6M', 'YTD', '1Y', '3Y', 'ALL'] as const).map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => handleQuickRange(preset)}
              className={`px-1.5 sm:px-2 h-6 rounded text-[11px] font-medium whitespace-nowrap transition-colors ${
                activeRangePreset === preset
                  ? 'text-[#2962FF] bg-[#2962FF]/12 font-semibold'
                  : 'text-[#D1D4DC] hover:bg-[#2A2E39] hover:text-white'
              } ${preset === 'YTD' || preset === '6M' ? 'hidden sm:inline-flex items-center' : 'inline-flex items-center'}`}
            >
              {preset === 'ALL' ? 'All' : preset}
            </button>
          ))}

          <div className="w-px h-4 bg-[#2A2E39] mx-1 shrink-0" />

          <button
            type="button"
            data-testid={`goto-date-btn-${pane.id}`}
            onClick={() => {
              setActivePaneId(pane.id);
              openGoToDate();
            }}
            title="Go to Date / Rewind up to 3 Years (Alt+G)"
            aria-label="Go to Date"
            className="w-7 h-6 rounded hover:bg-[#2A2E39] text-[#D1D4DC] hover:text-white flex items-center justify-center shrink-0 transition-colors"
          >
            <Calendar className="w-3.5 h-3.5" strokeWidth={1.7} />
          </button>
        </div>

        {/* Right: Live Timezone Clock + Scale Controls (%, log, auto) */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setActiveModal('settings')}
            title="Change Timezone & Chart Settings"
            className="hidden sm:inline-flex items-center px-1.5 h-6 rounded hover:bg-[#2A2E39] text-[11px] font-mono tabular-nums text-[#D1D4DC] hover:text-white transition-colors whitespace-nowrap"
          >
            {clockText}
          </button>

          <div className="hidden sm:block w-px h-4 bg-[#2A2E39] mx-0.5 shrink-0" />

          <button
            type="button"
            onClick={() =>
              setPanePriceScaleMode(pane.id, pane.priceScaleMode === 'percentage' ? 'normal' : 'percentage')
            }
            title="Percentage Price Scale"
            className={`px-1.5 h-6 text-[11px] font-medium rounded transition-colors ${
              pane.priceScaleMode === 'percentage'
                ? 'text-[#2962FF] bg-[#2962FF]/12 font-semibold'
                : 'text-[#D1D4DC] hover:bg-[#2A2E39] hover:text-white'
            }`}
          >
            %
          </button>
          <button
            type="button"
            onClick={() =>
              setPanePriceScaleMode(pane.id, pane.priceScaleMode === 'logarithmic' ? 'normal' : 'logarithmic')
            }
            title="Logarithmic Price Scale"
            className={`px-1.5 h-6 text-[11px] font-medium rounded transition-colors ${
              pane.priceScaleMode === 'logarithmic'
                ? 'text-[#2962FF] bg-[#2962FF]/12 font-semibold'
                : 'text-[#D1D4DC] hover:bg-[#2A2E39] hover:text-white'
            }`}
          >
            log
          </button>
          <button
            type="button"
            onClick={() => togglePaneAutoScale(pane.id)}
            onDoubleClick={resetChartView}
            title="Auto Fits Data to Screen (Double-click to reset view)"
            className={`px-1.5 h-6 text-[11px] font-medium rounded transition-colors ${
              pane.autoScale
                ? 'text-[#2962FF] bg-[#2962FF]/12 font-semibold'
                : 'text-[#D1D4DC] hover:bg-[#2A2E39] hover:text-white'
            }`}
          >
            auto
          </button>
        </div>
      </div>

      {/* Right-Click Context Menu */}
      {contextMenu && (
        <div
          style={{ left: Math.min(contextMenu.x, window.innerWidth - 190), top: Math.min(contextMenu.y, window.innerHeight - 190) }}
          className="fixed z-50 w-48 bg-[#1E222D] border border-[#2A2E39] rounded shadow-xl py-1 text-xs"
        >
          <button
            type="button"
            onClick={resetChartView}
            className="w-full text-left px-3 py-1.5 hover:bg-[#2A2E39] text-[#D1D4DC]"
          >
            Reset Chart View
          </button>
          <button
            type="button"
            onClick={() => {
              openGoToDate();
              setContextMenu(null);
            }}
            className="w-full text-left px-3 py-1.5 hover:bg-[#2A2E39] text-[#D1D4DC]"
          >
            Go to Date (3Y Replay)...
          </button>
          <button
            type="button"
            onClick={() => {
              useTradingStore.getState().setOrderPanelOpen(true);
              setContextMenu(null);
            }}
            className="w-full text-left px-3 py-1.5 hover:bg-[#2A2E39] text-[#D1D4DC]"
          >
            Open Order Ticket
          </button>
          <button
            type="button"
            onClick={() => {
              useTradingStore.getState().setActiveModal('settings');
              setContextMenu(null);
            }}
            className="w-full text-left px-3 py-1.5 hover:bg-[#2A2E39] text-[#D1D4DC]"
          >
            Chart Settings...
          </button>
        </div>
      )}
    </div>
  );
};
