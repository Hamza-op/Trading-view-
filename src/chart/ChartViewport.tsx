import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpToLine,
  Bell,
  ChevronDown,
  ChevronUp,
  ChevronsRight,
  Copy,
  Database,
  Eye,
  EyeOff,
  Lock,
  Minus,
  Plus,
  RefreshCw,
  Settings,
  SlidersHorizontal,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { ProvenanceBadge } from '../components/ProvenanceBadge';
import {
  AreaSeries,
  BarSeries,
  BaselineSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  IChartApi,
  IPriceLine,
  ISeriesApi,
  ISeriesMarkersPluginApi,
  LineData,
  LineSeries,
  LineStyle,
  PriceScaleMode,
  SeriesMarker,
  SeriesType,
  Time,
  WhitespaceData,
  createChart,
  createSeriesMarkers,
} from 'lightweight-charts';
import {
  Candle,
  ChartPaneState,
  DrawingObject,
  DrawingPoint,
  OpenPosition,
  PendingOrder,
  PriceAlert,
  Timeframe,
} from '../data/types';
import {
  INSTRUMENTS,
  TIMEFRAME_SECONDS,
  formatPrice,
  getDisplayTicker,
  getEffectiveDecimals,
  invertCandles,
  isUsdJpySymbol,
  pipsToPrice,
  priceToPips,
  splitTradingViewPrice,
} from '../data/instruments';
import {
  DEFAULT_LOOKBACK_DAYS,
  MAX_VIEWPORT_BARS,
  getDatasetTimeBounds,
  getImportedChartCandles,
} from '../data/realDatasetHelpers';
import {
  fetchChartCandlesRange,
  fetchChartCandlesWindow,
  getSymbolProvenance,
  prefetchAdjacentTimeframes,
} from '../data/marketClient';
import { recordChartSwitchMetrics } from '../engine/rustDataEngine';
import {
  applyLiveCandleTick,
  getBucketSessionRange,
  getUtcBucketStart,
  mergeExecBarsIntoChartCandles,
  snapMarkerTimeToCandles,
} from '../data/replayHelpers';
import { formatBarCountdown, formatTickMarkInTz, formatTimestampInTz, toHeikinAshi, toRenko } from './transforms';
import { getActiveDrawingAccent, isLightHexColor } from './chartThemes';
import {
  captureViewportAreaSnapshot,
  recenterSnapshotOnTime,
  computeHistoricalWindowEndSec,
  computeJumpFetchLimit,
  computeJumpVisibleRange,
  computeTimeframeSwitchFetchPlan,
  computeTimeframeSwitchLogicalRange,
  type ViewportAreaSnapshot,
} from './jumpHelpers';
import {
  getParentHtf,
  getSmtTwinConfig,
  resolveAuraMsnrHigherTimeframes,
  resolveFvgHigherTimeframes,
  type HtfPoiContext,
  type SmtContext,
} from '../indicators/priceAction';
import { ALL_DRAWING_TOOLS, createDrawingObject } from '../drawings/catalog';
import {
  CanvasMapper,
  applyShiftConstraint,
  computeResizedDrawingPoints,
  doesDrawingIntersectRect,
  hitTestDrawing,
  hexToRgba,
  simplifyFreehandPoints,
  snapPointToOHLCWithMeta,
} from '../drawings/math';

function dedupeTrailingPolylinePoints(points: DrawingPoint[], mapper: CanvasMapper | null): DrawingPoint[] {
  const out = [...points];
  while (out.length > 2) {
    const a = out[out.length - 1];
    const b = out[out.length - 2];
    if (mapper) {
      const ax = mapper.timeToX(a.time);
      const ay = mapper.priceToY(a.price);
      const bx = mapper.timeToX(b.time);
      const by = mapper.priceToY(b.price);
      if (ax != null && ay != null && bx != null && by != null && Math.hypot(ax - bx, ay - by) < 2) {
        out.pop();
        continue;
      }
    } else if (a.time === b.time && a.price === b.price) {
      out.pop();
      continue;
    }
    break;
  }
  return out;
}
import { renderChartOverlay } from '../drawings/renderer';
import { getPositionUnrealized } from '../backtest/broker';
import { useTradingStore } from '../store/useTradingStore';
import {
  classifyPinchAxis,
  classifyTouchPanAxis,
  computeChartTypeSwitchRange,
  computeResponsiveBarCount,
  computeTimeframeSwitchRange,
  findCandleIndexByTime,
  findNearestCandleIndexByTime,
  logicalIndexToTime,
  mapTimeToXMonotonic,
  resolveTimeScaleRightOffsetUpdate,
  sanitizeCandlesForChart,
  scalePriceRange,
  timeToLogicalIndex,
  translatePointsPreservingSize,
} from './viewportHelpers';
import { ChartBottomStrip } from './ChartBottomStrip';
import { getSessionStatus } from './sessionClock';
import {
  CandleCaptureOverlay,
  buildCandleClipFromRange,
} from '../components/notebook/CandleCaptureOverlay';
import type { CapturedCandleClip } from '../data/types';

interface ChartViewportProps {
  pane: ChartPaneState;
  isActive: boolean;
  onRegisterCapture?: (paneId: string, fn: () => string | null) => void;
  onRegisterCandleExtractor?: (paneId: string, fn: () => CapturedCandleClip | null) => void;
}

export const ChartViewport: React.FC<ChartViewportProps> = ({
  pane,
  isActive,
  onRegisterCapture,
  onRegisterCandleExtractor,
}) => {
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartHostRef = useRef<HTMLDivElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const chartApiRef = useRef<IChartApi | null>(null);
  const lastAppliedRightOffsetRef = useRef<number>(12);
  const mainSeriesRef = useRef<ISeriesApi<SeriesType, Time> | null>(null);
  const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const strategyOverlaySeriesRef = useRef<ISeriesApi<SeriesType, Time>[]>([]);
  const bidAskLinesRef = useRef<IPriceLine[]>([]);
  const isUpdatingRangeRef = useRef(false);
  const overlayRafRef = useRef<number | null>(null);
  const hoverLegendRafRef = useRef<number | null>(null);
  const pendingHoveredCandleRef = useRef<{ candle: Candle | null; prevClose: number | null } | null>(null);
  const lastHoveredTimeRef = useRef<number | null>(null);
  const lastHoveredCloseRef = useRef<number | null>(null);
  const legendORef = useRef<HTMLSpanElement | null>(null);
  const legendHRef = useRef<HTMLSpanElement | null>(null);
  const legendLRef = useRef<HTMLSpanElement | null>(null);
  const legendCRef = useRef<HTMLSpanElement | null>(null);
  const legendChgRef = useRef<HTMLSpanElement | null>(null);
  const legendVolWrapRef = useRef<HTMLSpanElement | null>(null);
  const legendVolRef = useRef<HTMLSpanElement | null>(null);
  const legendMetaRef = useRef<{
    symbol: ChartPaneState['symbol'];
    invertJpyUsd: boolean;
    decimals: number;
    lastCandle: Candle | null;
    prevCandle: Candle | null;
    bullColor: string;
    bearColor: string;
  }>({
    symbol: pane.symbol,
    invertJpyUsd: pane.invertJpyUsd,
    decimals: 2,
    lastCandle: null,
    prevCandle: null,
    bullColor: '#FF9800',
    bearColor: '#FFFFFF',
  });
  const overlaySizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const lastAxisWidthRef = useRef<number>(68);
  const hostRectCacheRef = useRef<{ left: number; top: number; width: number; height: number } | null>(null);
  const axisHoverRef = useRef<{ y: number; price: number } | null>(null);
  const axisPlusBtnRef = useRef<HTMLButtonElement | null>(null);
  const isOverAxisPlusBtnRef = useRef(false);
  const lastPlusYRef = useRef<number>(-9999);
  const isAnimatingZoomRef = useRef(false);
  const zoomTargetRef = useRef<{ from: number; to: number } | null>(null);
  const zoomAnimRafRef = useRef<number | null>(null);
  const cancelZoomAnimRef = useRef<() => void>(() => {});
  const lastZoomTickRef = useRef<number>(0);
  const liveSyncRafRef = useRef<number | null>(null);
  const liveSyncUntilRef = useRef<number>(0);
  const lastViewportSigRef = useRef<string>('');
  const activePointersCountRef = useRef<number>(0);
  const activeTouchIdsRef = useRef<Set<number>>(new Set());
  const hasPositionOverlaysRef = useRef(false);
  const tfSwitchAnchorRef = useRef<{
    symbol: ChartPaneState['symbol'];
    targetTf: Timeframe;
    anchorTime: number;
    wasAtLatestEdge: boolean;
  } | null>(null);
  const prevPaneSymTfRef = useRef<{ symbol: ChartPaneState['symbol']; timeframe: Timeframe }>({
    symbol: pane.symbol,
    timeframe: pane.timeframe,
  });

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
  const rangeUpdateTimerRef = useRef<number | null>(null);
  const pendingRangeAnchorRef = useRef<{
    direction?: 'left' | 'right' | 'replay';
    anchorTime: number;
    oldIdx: number;
    prevFrom: number;
    visibleSpan: number;
    prevFirstTime: number;
    prevLastTime?: number;
    minRightMargin?: number;
  } | null>(null);
  const olderFetchAbortRef = useRef<AbortController | null>(null);
  const newerFetchAbortRef = useRef<AbortController | null>(null);
  const exhaustedOlderMapRef = useRef<Map<string, number>>(new Map());
  const activeDragCleanupRef = useRef<(() => void) | null>(null);
  const lastFreehandScreenRef = useRef<{ x: number; y: number } | null>(null);
  const lastMarkersSigRef = useRef<string>('');
  const anchorRestoredRef = useRef(false);
  const scissorPointerDownRef = useRef<{ x: number; y: number } | null>(null);

  // Drawing interaction refs (avoiding React re-renders during 60fps pointer drags)
  const draftDrawingRef = useRef<DrawingObject | null>(null);
  const measureDraftRef = useRef<DrawingObject | null>(null);
  const zoomBoxRef = useRef<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const selectionBoxRef = useRef<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const replayHoverXRef = useRef<number | null>(null);
  const hoveredDrawingRef = useRef<{ id: string | null; anchorIndex: number; cursor: string }>({
    id: null,
    anchorIndex: -1,
    cursor: '',
  });
  const magnetSnapRef = useRef<{ x: number; y: number; kind?: 'O' | 'H' | 'L' | 'C' } | null>(null);
  const measureLockedRef = useRef(false);
  const draftClickStartRef = useRef<{ x: number; y: number } | null>(null);
  const isCursorDraggingRef = useRef(false);
  const dragStateRef = useRef<{
    type: 'drawing' | 'multi_drawing' | 'anchor' | 'freehand' | 'position_sl' | 'position_tp';
    drawingId?: string;
    anchorIndex?: number;
    positionId?: string;
    startPoint: DrawingPoint;
    startScreenX?: number;
    origPoints?: DrawingPoint[];
    origLogicals?: number[];
    snapToBarGrid?: boolean;
    origMeta?: DrawingObject['positionMeta'];
    multiOrigins?: Array<{
      id: string;
      points: DrawingPoint[];
      origLogicals?: number[];
      snapToBarGrid?: boolean;
      positionMeta?: DrawingObject['positionMeta'];
    }>;
    preDragSnapshot?: DrawingObject[];
    hasMoved?: boolean;
    cloned?: boolean;
  } | null>(null);

  const [countdownText, setCountdownText] = useState<string>('');
  const [overlayVersion, setOverlayVersion] = useState(0);
  const [hoverCursor, setHoverCursor] = useState<string>('');
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    drawingId?: string | null;
    price?: number | null;
  } | null>(null);
  const [quickQtyOpen, setQuickQtyOpen] = useState(false);
  const [axisMenu, setAxisMenu] = useState<{ y: number; price: number } | null>(null);
  const [isScrolledAway, setIsScrolledAway] = useState(false);
  const [indicatorsExpanded, setIndicatorsExpanded] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 640 : true
  );
  const [sessionMinuteTick, setSessionMinuteTick] = useState<number>(() => Math.floor(Date.now() / 60000));
  const [activeRangePreset, setActiveRangePreset] = useState<string | null>(null);
  const pendingQuickRangeRef = useRef<{
    preset: string;
    targetTf: Timeframe;
    fromSec: number;
    lookbackDays: number;
  } | null>(null);
  const isSyncingCrosshairRef = useRef(false);
  const pendingJumpTsRef = useRef<number | null>(null);
  const [paneLayout, setPaneLayout] = useState<{
    pane0Height: number;
    plotWidth: number;
    rightAxisWidth: number;
  }>({ pane0Height: 400, plotWidth: 700, rightAxisWidth: 68 });
  const syncPaneLayoutRef = useRef<() => void>(() => {});
  const lastStrategyOverlaySigRef = useRef<string>('');
  const [realCandlesState, setRealCandlesState] = useState<{
    symbol: ChartPaneState['symbol'];
    timeframe: ChartPaneState['timeframe'];
    replayActive: boolean;
    replayJumpSeq: number;
    candles: Candle[];
    isHistoricalWindow?: boolean;
  }>({
    symbol: pane.symbol,
    timeframe: pane.timeframe,
    replayActive: false,
    replayJumpSeq: 0,
    candles: [],
    isHistoricalWindow: false,
  });
  const [isLoadingCandles, setIsLoadingCandles] = useState(false);
  const [candleLoadError, setCandleLoadError] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);
  const realLoadingOlderRef = useRef(false);
  const realLoadingNewerRef = useRef(false);
  const lastRenderedCandlesRef = useRef<Candle[]>([]);
  const lastViewportAreaRef = useRef<
    | (ViewportAreaSnapshot & {
        symbol: ChartPaneState['symbol'];
        timeframe: Timeframe;
        replayActive: boolean;
        replayJumpSeq: number;
      })
    | null
  >(null);
  const pendingTfSwitchAreaRef = useRef<
    | (ViewportAreaSnapshot & {
        symbol: ChartPaneState['symbol'];
        timeframe: Timeframe;
        targetTimeframe: Timeframe;
        replayActive: boolean;
        replayJumpSeq: number;
      })
    | null
  >(null);
  const prevTfTrackRef = useRef<{
    symbol: ChartPaneState['symbol'];
    timeframe: Timeframe;
    replayActive: boolean;
    replayJumpSeq: number;
  }>({
    symbol: pane.symbol,
    timeframe: pane.timeframe,
    replayActive: useTradingStore.getState().replayActive,
    replayJumpSeq: useTradingStore.getState().replayJumpSeq,
  });
  const smtCandlesRef = useRef<SmtContext | null>(null);
  const htfPoiCandlesRef = useRef<HtfPoiContext | null>(null);
  const msnrMtfCandlesRef = useRef<Partial<Record<Timeframe, Candle[]>>>({});

  // Store selectors
  const customDataset = useTradingStore((s) => s.customDatasets[pane.symbol]);
  const serverDataset = useTradingStore((s) => s.serverDatasets[pane.symbol]);
  const demoModeEnabled = useTradingStore((s) => s.demoModeEnabled);
  const datasetsLoading = useTradingStore((s) => s.datasetsLoading);
  const chartSettings = useTradingStore((s) => s.chartSettings);
  const indicators = useTradingStore((s) => s.indicators);
  const drawings = useTradingStore((s) => s.drawings);
  const viewingRunId = useTradingStore((s) => s.viewingRunId);
  const selectedDrawingId = useTradingStore((s) => s.selectedDrawingId);
  const selectedDrawingIds = useTradingStore((s) => s.selectedDrawingIds);
  const activeTool = useTradingStore((s) => s.activeTool);
  const hideDrawings = useTradingStore((s) => s.hideDrawings);
  const hideIndicators = useTradingStore((s) => s.hideIndicators);
  const hidePositions = useTradingStore((s) => s.hidePositions);
  const syncCrosshair = useTradingStore((s) => s.syncCrosshair);
  const crosshair = useTradingStore((s) => s.crosshair);
  const syncTime = useTradingStore((s) => s.syncTime);
  const syncedTimeRange = useTradingStore((s) => s.syncedTimeRange);
  const replayActive = useTradingStore((s) => s.replayActive);
  const replayPickingBar = useTradingStore((s) => s.replayPickingBar);
  const replayTimestamp = useTradingStore((s) => s.replayTimestamp);
  const replayJumpSeq = useTradingStore((s) => s.replayJumpSeq);
  const replayPreserveViewport = useTradingStore((s) => s.replayPreserveViewport);
  const replayContextHours = useTradingStore((s) => s.replayContextHours);
  const replayStepEvent = useTradingStore((s) => s.replayStepEvent);
  const isReplayCutActive = replayActive && !replayPickingBar && replayTimestamp != null;
  const effectiveReplayTs = isReplayCutActive ? replayTimestamp : null;
  const prevCutMetaRef = useRef<{
    cutActive: boolean;
    cutTs: number | null;
    symbol: ChartPaneState['symbol'];
    timeframe: ChartPaneState['timeframe'];
  }>({
    cutActive: isReplayCutActive,
    cutTs: effectiveReplayTs,
    symbol: pane.symbol,
    timeframe: pane.timeframe,
  });
  const blindMode = useTradingStore((s) => s.blindMode);
  const blindRevealed = useTradingStore((s) => s.blindRevealed);
  const liveTick = useTradingStore((s) => s.liveTicks[pane.symbol]);
  const symbolSyncedAt = serverDataset?.syncedAt ?? 0;
  const lastProcessedStepSeqRef = useRef(0);
  const htfPatchSeqRef = useRef(0);
  const lastLive1mRef = useRef<{ time: number; volume: number } | null>(null);
  const forceFullSeriesSyncRef = useRef(false);
  const pendingChartTypeRestoreRef = useRef<{
    range: { from: number; to: number };
    symbol: ChartPaneState['symbol'];
    timeframe: ChartPaneState['timeframe'];
    chartType: ChartPaneState['chartType'];
    savedAutoScale: boolean;
    savedPriceRange: { from: number; to: number } | null;
  } | null>(null);
  const lastRenderedSeriesMetaRef = useRef<{
    series: ISeriesApi<SeriesType, Time> | null;
    symbol: ChartPaneState['symbol'];
    timeframe: ChartPaneState['timeframe'];
    chartType: ChartPaneState['chartType'];
    len: number;
    firstTime: number;
    lastTime: number;
  }>({
    series: null,
    symbol: pane.symbol,
    timeframe: pane.timeframe,
    chartType: pane.chartType,
    len: 0,
    firstTime: 0,
    lastTime: 0,
  });
  const positions = useTradingStore((s) => s.positions);
  const pendingOrders = useTradingStore((s) => s.pendingOrders);
  const alerts = useTradingStore((s) => s.alerts);
  const quickOrderLotsBySymbol = useTradingStore((s) => s.quickOrderLotsBySymbol);
  const quickOrderMode = useTradingStore((s) => s.quickOrderMode);
  const orderPanelPrefs = useTradingStore((s) => s.orderPanelPrefs);
  const closedTrades = useTradingStore((s) => s.closedTrades);
  const frictions = useTradingStore((s) => s.frictions);
  const activeStrategyResult = useTradingStore((s) => s.activeStrategyResult);

  // Actions
  const setActivePaneId = useTradingStore((s) => s.setActivePaneId);
  const setCrosshair = useTradingStore((s) => s.setCrosshair);
  const setSyncedTimeRange = useTradingStore((s) => s.setSyncedTimeRange);
  const addDrawing = useTradingStore((s) => s.addDrawing);
  const updateDrawing = useTradingStore((s) => s.updateDrawing);
  const updateDrawings = useTradingStore((s) => s.updateDrawings);
  const pushDrawingUndoSnapshot = useTradingStore((s) => s.pushDrawingUndoSnapshot);
  const deleteDrawing = useTradingStore((s) => s.deleteDrawing);
  const deleteDrawings = useTradingStore((s) => s.deleteDrawings);
  const duplicateDrawing = useTradingStore((s) => s.duplicateDrawing);
  const duplicateDrawings = useTradingStore((s) => s.duplicateDrawings);
  const bringDrawingToFront = useTradingStore((s) => s.bringDrawingToFront);
  const sendDrawingToBack = useTradingStore((s) => s.sendDrawingToBack);
  const selectDrawing = useTradingStore((s) => s.selectDrawing);
  const selectDrawings = useTradingStore((s) => s.selectDrawings);
  const toggleDrawingSelection = useTradingStore((s) => s.toggleDrawingSelection);
  const setEditingDrawingSettingsId = useTradingStore((s) => s.setEditingDrawingSettingsId);
  const startReplayAtTimestamp = useTradingStore((s) => s.startReplayAtTimestamp);
  const setPanePriceScaleMode = useTradingStore((s) => s.setPanePriceScaleMode);
  const setPaneAutoScale = useTradingStore((s) => s.setPaneAutoScale);
  const togglePaneAutoScale = useTradingStore((s) => s.togglePaneAutoScale);
  const modifyPositionLevels = useTradingStore((s) => s.modifyPositionLevels);
  const modifyPendingOrder = useTradingStore((s) => s.modifyPendingOrder);
  const cancelPendingOrder = useTradingStore((s) => s.cancelPendingOrder);
  const movePositionToBreakeven = useTradingStore((s) => s.movePositionToBreakeven);
  const closePosition = useTradingStore((s) => s.closePosition);
  const reversePosition = useTradingStore((s) => s.reversePosition);
  const setQuickOrderLots = useTradingStore((s) => s.setQuickOrderLots);
  const updateOrderPanelPrefs = useTradingStore((s) => s.updateOrderPanelPrefs);
  const openChartSettingsTab = useTradingStore((s) => s.openChartSettingsTab);
  const openOrderTicketWithDraft = useTradingStore((s) => s.openOrderTicketWithDraft);
  const addAlert = useTradingStore((s) => s.addAlert);
  const updateAlert = useTradingStore((s) => s.updateAlert);
  const removeAlert = useTradingStore((s) => s.removeAlert);
  const showToast = useTradingStore((s) => s.showToast);
  const setActiveTool = useTradingStore((s) => s.setActiveTool);
  const openGoToDate = useTradingStore((s) => s.openGoToDate);
  const placeOrder = useTradingStore((s) => s.placeOrder);
  const toggleIndicatorVisibility = useTradingStore((s) => s.toggleIndicatorVisibility);
  const removeIndicator = useTradingStore((s) => s.removeIndicator);
  const openIndicatorSettings = useTradingStore((s) => s.openIndicatorSettings);
  const setActiveModal = useTradingStore((s) => s.setActiveModal);
  const setPaneTimeframe = useTradingStore((s) => s.setPaneTimeframe);
  const updateActivePrice = useTradingStore((s) => s.updateActivePrice);
  const layoutMode = useTradingStore((s) => s.layoutMode);
  const maximizedPaneId = useTradingStore((s) => s.maximizedPaneId);
  const toggleMaximizePane = useTradingStore((s) => s.toggleMaximizePane);
  const resetChartSeq = useTradingStore((s) => s.resetChartSeq);
  const chartNavEvent = useTradingStore((s) => s.chartNavEvent);
  const chartJumpEvent = useTradingStore((s) => s.chartJumpEvent);

  const isBlindMasked = blindMode && !blindRevealed;
  const spec = INSTRUMENTS[pane.symbol];
  const decimals = getEffectiveDecimals(pane.symbol, pane.invertJpyUsd);
  const displayTicker = getDisplayTicker(pane.symbol, pane.invertJpyUsd);
  const isInvertedJpy = isUsdJpySymbol(pane.symbol) && pane.invertJpyUsd;
  const toMarketPrice = useCallback(
    (px: number) => (isInvertedJpy && px > 0 ? 1 / px : px),
    [isInvertedJpy]
  );
  const toDisplayPrice = useCallback(
    (px: number) => (isInvertedJpy && px > 0 ? 1 / px : px),
    [isInvertedJpy]
  );

  const provenance = useMemo(
    () =>
      getSymbolProvenance(
        pane.symbol,
        customDataset ? { [pane.symbol]: customDataset } : {},
        demoModeEnabled
      ),
    [pane.symbol, customDataset, demoModeEnabled, serverDataset]
  );

  const historyBaseKey = `${pane.symbol}_${pane.timeframe}_${isReplayCutActive ? 1 : 0}_${replayJumpSeq}_${symbolSyncedAt}_${provenance}`;

  const activeLookbackDays =
    historyWindow.key === historyBaseKey
      ? historyWindow.lookbackDays
      : DEFAULT_LOOKBACK_DAYS[pane.timeframe];
  const activeWindowEndSec = historyWindow.key === historyBaseKey ? historyWindow.windowEndSec : null;

  const paneContextRef = useRef({
    symbol: pane.symbol,
    timeframe: pane.timeframe,
    replayActive,
    isReplayCutActive,
    replayTimestamp,
    customDataset,
    provenance,
    historyBaseKey,
    activeLookbackDays,
    activeWindowEndSec,
    isHistoricalWindow: Boolean(realCandlesState.isHistoricalWindow),
  });
  paneContextRef.current = {
    symbol: pane.symbol,
    timeframe: pane.timeframe,
    replayActive,
    isReplayCutActive,
    replayTimestamp,
    customDataset,
    provenance,
    historyBaseKey,
    activeLookbackDays,
    activeWindowEndSec,
    isHistoricalWindow: Boolean(realCandlesState.isHistoricalWindow),
  };

  const recordViewportSnapshot = useCallback(
    (
      candles: Candle[],
      timeframe: Timeframe,
      logicalRange: { from: number; to: number } | null,
      symbol: ChartPaneState['symbol'],
      isReplay: boolean,
      jumpSeq: number,
      isHistorical: boolean
    ) => {
      const snap = captureViewportAreaSnapshot(candles, timeframe, logicalRange, isHistorical);
      if (snap) {
        lastViewportAreaRef.current = {
          ...snap,
          symbol,
          timeframe,
          replayActive: isReplay,
          replayJumpSeq: jumpSeq,
        };
      }
    },
    []
  );

  const scheduleRangeUpdateClear = useCallback((delayMs = 40) => {
    if (rangeUpdateTimerRef.current != null) {
      window.clearTimeout(rangeUpdateTimerRef.current);
    }
    rangeUpdateTimerRef.current = window.setTimeout(() => {
      rangeUpdateTimerRef.current = null;
      isUpdatingRangeRef.current = false;
      isExpandingHistoryRef.current = false;
    }, delayMs);
  }, []);

  // Clear ghost scissor hover line whenever scissor picking mode exits
  useEffect(() => {
    if (!replayPickingBar && replayHoverXRef.current !== null) {
      replayHoverXRef.current = null;
      scheduleOverlayRedrawRef.current(true);
    }
  }, [replayPickingBar]);

  // Fetch real candles from SQLite Market API ONLY on initial load, symbol/TF switch, or explicit replay cut/uncover
  // (Normal replay Play / Step Forward merges 1m execution bars incrementally in memory with zero HTTP fetches!)
  useEffect(() => {
    cancelZoomAnimRef.current();
    // Cancel any in-flight left/right-edge range fetch from previous symbol/timeframe/replay state
    if (olderFetchAbortRef.current) {
      olderFetchAbortRef.current.abort();
      olderFetchAbortRef.current = null;
    }
    if (newerFetchAbortRef.current) {
      newerFetchAbortRef.current.abort();
      newerFetchAbortRef.current = null;
    }
    realLoadingOlderRef.current = false;
    realLoadingNewerRef.current = false;
    pendingRangeAnchorRef.current = null;
    exhaustedOlderMapRef.current.delete(`${pane.symbol}_${pane.timeframe}`);

    // Capture the user's currently viewed time area before a same-symbol timeframe switch (Normal & Replay)
    const prevTrack = prevTfTrackRef.current;
    const isSameSymbolTfSwitch =
      prevTrack.symbol === pane.symbol &&
      prevTrack.replayActive === isReplayCutActive &&
      prevTrack.replayJumpSeq === replayJumpSeq &&
      prevTrack.timeframe !== pane.timeframe;
    const isQuickRangeSwitch = pendingQuickRangeRef.current?.targetTf === pane.timeframe;
    const isPendingJumpSwitch = pendingJumpTsRef.current != null;

    if (isSameSymbolTfSwitch && !isQuickRangeSwitch && !isPendingJumpSwitch) {
      const existingPending = pendingTfSwitchAreaRef.current;
      if (
        existingPending &&
        existingPending.symbol === pane.symbol &&
        existingPending.replayActive === isReplayCutActive &&
        existingPending.replayJumpSeq === replayJumpSeq
      ) {
        pendingTfSwitchAreaRef.current = {
          ...existingPending,
          targetTimeframe: pane.timeframe,
        };
      } else {
        let captured: ViewportAreaSnapshot | null = null;
        const chart = chartApiRef.current;
        const meta = lastRenderedSeriesMetaRef.current;
        const renderedCandles = lastRenderedCandlesRef.current;
        if (
          chart &&
          renderedCandles.length > 0 &&
          meta.symbol === prevTrack.symbol &&
          meta.timeframe === prevTrack.timeframe
        ) {
          const isPrevHist =
            provenance === 'real' &&
            realCandlesState.symbol === prevTrack.symbol &&
            realCandlesState.timeframe === prevTrack.timeframe &&
            realCandlesState.replayActive === prevTrack.replayActive &&
            realCandlesState.replayJumpSeq === prevTrack.replayJumpSeq
              ? Boolean(realCandlesState.isHistoricalWindow)
              : false;
          captured = captureViewportAreaSnapshot(
            renderedCandles,
            prevTrack.timeframe,
            chart.timeScale().getVisibleLogicalRange(),
            isPrevHist
          );
        }
        if (!captured) {
          const lastSnap = lastViewportAreaRef.current;
          if (
            lastSnap &&
            lastSnap.symbol === prevTrack.symbol &&
            lastSnap.timeframe === prevTrack.timeframe &&
            lastSnap.replayActive === prevTrack.replayActive &&
            lastSnap.replayJumpSeq === prevTrack.replayJumpSeq
          ) {
            captured = lastSnap;
          }
        }
        if (captured) {
          const stSel = useTradingStore.getState();
          const selIds =
            stSel.selectedDrawingIds.length > 0
              ? stSel.selectedDrawingIds
              : stSel.selectedDrawingId
              ? [stSel.selectedDrawingId]
              : [];
          const selTimes = stSel.drawings
            .filter((d) => selIds.includes(d.id))
            .flatMap((d) => d.points.map((pt) => pt.time))
            .filter((t) => Number.isFinite(t));
          if (selTimes.length > 0) {
            captured = recenterSnapshotOnTime(
              captured,
              (Math.min(...selTimes) + Math.max(...selTimes)) / 2
            );
          }
          pendingTfSwitchAreaRef.current = {
            ...captured,
            symbol: pane.symbol,
            timeframe: prevTrack.timeframe,
            targetTimeframe: pane.timeframe,
            replayActive: isReplayCutActive,
            replayJumpSeq,
          };
        }
      }
    } else if (
      prevTrack.symbol !== pane.symbol ||
      prevTrack.replayActive !== isReplayCutActive ||
      prevTrack.replayJumpSeq !== replayJumpSeq ||
      isQuickRangeSwitch ||
      isPendingJumpSwitch
    ) {
      pendingTfSwitchAreaRef.current = null;
    }

    prevTfTrackRef.current = {
      symbol: pane.symbol,
      timeframe: pane.timeframe,
      replayActive: isReplayCutActive,
      replayJumpSeq,
    };

    const prevCut = prevCutMetaRef.current;
    const sameSymTf = prevCut.symbol === pane.symbol && prevCut.timeframe === pane.timeframe;
    const storeNow = useTradingStore.getState();

    // Capture current screen viewport anchor BEFORE cutting or uncovering so the chart NEVER jumps!
    const captureCurrentViewportAnchor = (minRightMargin?: number) => {
      const chart = chartApiRef.current;
      const curList = candlesRef.current;
      if (!chart || curList.length === 0) return;
      const lr = chart.timeScale().getVisibleLogicalRange();
      if (!lr) return;
      const visibleSpan = Math.max(10, lr.to - lr.from);
      const midIdx = Math.min(
        curList.length - 1,
        Math.max(0, Math.round((lr.from + Math.min(lr.to, curList.length - 1)) / 2))
      );
      const anchorCandle = curList[midIdx];
      if (!anchorCandle) return;
      pendingRangeAnchorRef.current = {
        direction: 'replay',
        anchorTime: anchorCandle.time,
        oldIdx: midIdx,
        prevFrom: lr.from,
        visibleSpan,
        prevFirstTime: curList[0].time,
        prevLastTime: curList[curList.length - 1].time,
        minRightMargin,
      };
    };

    const wasCut = prevCut.cutActive;
    const prevCutTs = prevCut.cutTs;
    prevCutMetaRef.current = {
      cutActive: isReplayCutActive,
      cutTs: effectiveReplayTs,
      symbol: pane.symbol,
      timeframe: pane.timeframe,
    };

    if (provenance !== 'real') {
      if (sameSymTf && storeNow.replayPreserveViewport && (wasCut !== isReplayCutActive || isReplayCutActive)) {
        captureCurrentViewportAnchor(isReplayCutActive ? 12 : undefined);
      }
      setIsLoadingCandles(false);
      setCandleLoadError(null);
      return;
    }

    const tfSec = TIMEFRAME_SECONDS[pane.timeframe];
    const desiredLimit = isReplayCutActive
      ? computeJumpFetchLimit(pane.timeframe, replayContextHours)
      : Math.min(
          5000,
          Math.max(400, Math.min(2500, Math.ceil((activeLookbackDays * 86400) / tfSec)))
        );
    const asOfParam = isReplayCutActive ? storeNow.replayTimestamp : null;
    const stepSeqAtStart = storeNow.replayStepEvent?.seq ?? 0;

    // 1. INSTANT ZERO-BLINK IN-PLACE SCISSOR CUT:
    // When cutting a candle already loaded on screen (preserveViewport === true), trim in-place at 0ms!
    if (
      sameSymTf &&
      isReplayCutActive &&
      storeNow.replayPreserveViewport &&
      asOfParam != null &&
      realCandlesState.symbol === pane.symbol &&
      realCandlesState.timeframe === pane.timeframe &&
      realCandlesState.candles.length > 0
    ) {
      const existing = realCandlesState.candles;
      const cutBucket = getUtcBucketStart(asOfParam, pane.timeframe, pane.symbol);
      if (cutBucket >= existing[0].time && cutBucket <= existing[existing.length - 1].time) {
        let endIdx = existing.length;
        while (endIdx > 0 && existing[endIdx - 1].time > cutBucket) {
          endIdx -= 1;
        }
        if (endIdx >= 80) {
          const chart = chartApiRef.current;
          const lr = chart?.timeScale().getVisibleLogicalRange();
          const cutIdx = endIdx - 1;
          if (lr && cutIdx >= 0) {
            const visibleSpan = Math.max(10, lr.to - lr.from);
            pendingRangeAnchorRef.current = {
              direction: 'replay',
              anchorTime: existing[cutIdx].time,
              oldIdx: cutIdx,
              prevFrom: lr.from,
              visibleSpan,
              prevFirstTime: existing[0].time,
              prevLastTime: existing[existing.length - 1].time,
              minRightMargin: Math.min(18, Math.max(6, Math.round(visibleSpan * 0.16))),
            };
          }
          const trimmed = existing.slice(0, endIdx);
          lastProcessedStepSeqRef.current = stepSeqAtStart;
          lastLive1mRef.current = null;
          setIsLoadingCandles(false);
          setCandleLoadError(null);
          setRealCandlesState({
            symbol: pane.symbol,
            timeframe: pane.timeframe,
            replayActive: true,
            replayJumpSeq,
            candles: trimmed,
            isHistoricalWindow: false,
          });
          const last = trimmed[trimmed.length - 1];
          const prev = trimmed.length > 1 ? trimmed[trimmed.length - 2] : last;
          if (last) {
            updateActivePrice(pane.symbol, last.close, last.time, prev.close);
          }
          return;
        }
      }
    }

    // 2. PRESERVE VIEWPORT WHEN UNCOVERING (Scissor re-pick or Exit Replay) OR FALLBACK SCISSOR CUT
    let uncoverAsOf: number | null = null;
    let isUncoverHistoricalWindow = false;
    if (sameSymTf && storeNow.replayPreserveViewport && (wasCut !== isReplayCutActive || isReplayCutActive)) {
      captureCurrentViewportAnchor(isReplayCutActive ? 12 : undefined);
      if (!isReplayCutActive && prevCutTs != null) {
        const bounds = getDatasetTimeBounds(pane.symbol);
        const approxLiveSpan = desiredLimit * tfSec;
        if (prevCutTs < bounds.maxTime - approxLiveSpan * 0.65) {
          uncoverAsOf = Math.min(bounds.maxTime, prevCutTs + Math.round(desiredLimit * 0.45) * tfSec);
          isUncoverHistoricalWindow = uncoverAsOf < bounds.maxTime - tfSec * 4;
        }
      }
    }

    const ac = new AbortController();
    const switchStartedAt = performance.now();
    let recordedInitialPaint = false;
    setIsLoadingCandles(true);
    setCandleLoadError(null);

    const pendingArea =
      pendingTfSwitchAreaRef.current &&
      pendingTfSwitchAreaRef.current.symbol === pane.symbol &&
      pendingTfSwitchAreaRef.current.targetTimeframe === pane.timeframe &&
      pendingTfSwitchAreaRef.current.replayActive === isReplayCutActive &&
      pendingTfSwitchAreaRef.current.replayJumpSeq === replayJumpSeq
        ? pendingTfSwitchAreaRef.current
        : null;
    const tailLimitTime =
      isReplayCutActive && storeNow.replayTimestamp != null
        ? storeNow.replayTimestamp
        : Math.floor(Date.now() / 1000);
    const basePlan = computeTimeframeSwitchFetchPlan({
      snapshot: pendingArea,
      targetTf: pane.timeframe,
      defaultLimit: desiredLimit,
      tailLimitTime,
      replayActive: isReplayCutActive,
    });
    const fetchPlan =
      uncoverAsOf != null
        ? { asOf: uncoverAsOf, limit: desiredLimit, isHistoricalWindow: isUncoverHistoricalWindow }
        : basePlan;

    const handlePreliminaryData = (prelim: Candle[], source: 'ram' | 'idb' | 'static') => {
      if (ac.signal.aborted || isReplayCutActive || fetchPlan.isHistoricalWindow || prelim.length === 0) return;
      const sanitized = sanitizeCandlesForChart(prelim);
      if (sanitized.length === 0) return;
      if (!recordedInitialPaint) {
        recordedInitialPaint = true;
        recordChartSwitchMetrics(performance.now() - switchStartedAt, source);
      }
      setRealCandlesState({
        symbol: pane.symbol,
        timeframe: pane.timeframe,
        replayActive: false,
        replayJumpSeq,
        candles: sanitized,
        isHistoricalWindow: false,
      });
      setIsLoadingCandles(false);
      setCandleLoadError(null);
      const last = sanitized[sanitized.length - 1];
      const prev = sanitized.length > 1 ? sanitized[sanitized.length - 2] : last;
      const existingPrevClose = useTradingStore.getState().activePrices[pane.symbol]?.prevClose;
      updateActivePrice(pane.symbol, last.close, last.time, existingPrevClose ?? prev.close);
    };

    const loadWindowWithRecovery = async () => {
      let res = await fetchChartCandlesWindow({
        symbol: pane.symbol,
        tf: pane.timeframe,
        asOf: fetchPlan.asOf,
        limit: fetchPlan.limit,
        signal: ac.signal,
        onPreliminaryData: !isReplayCutActive && !fetchPlan.isHistoricalWindow ? handlePreliminaryData : undefined,
      });
      if (ac.signal.aborted) return res;
      if (res.candles.length === 0 && !fetchPlan.isHistoricalWindow) {
        await new Promise((resolve) => setTimeout(resolve, 450));
        if (ac.signal.aborted) return res;
        res = await fetchChartCandlesWindow({
          symbol: pane.symbol,
          tf: pane.timeframe,
          asOf: fetchPlan.asOf,
          limit: fetchPlan.limit,
          signal: ac.signal,
        });
      }
      return res;
    };

    void loadWindowWithRecovery()
      .then(async (res) => {
        if (ac.signal.aborted) return;
        let loadedCandles = sanitizeCandlesForChart(res.candles);
        let isHistWindow = fetchPlan.isHistoricalWindow;

        // Static/cap fallback #1: if tail fetch didn't reach back far enough, fetch centered historical window
        if (
          !isHistWindow &&
          pendingArea &&
          !pendingArea.atRightEdge &&
          loadedCandles.length > 0 &&
          loadedCandles[0].time > pendingArea.centerTime + tfSec * 2
        ) {
          const fb = computeHistoricalWindowEndSec(pendingArea, pane.timeframe, tailLimitTime);
          const fbRes = await fetchChartCandlesWindow({
            symbol: pane.symbol,
            tf: pane.timeframe,
            asOf: fb.windowEnd,
            limit: fb.limit,
            signal: ac.signal,
          });
          if (ac.signal.aborted) return;
          if (fbRes.candles.length > 0) {
            loadedCandles = sanitizeCandlesForChart(fbRes.candles);
            isHistWindow = true;
          }
        }

        // Older-than-dataset fallback #2: if historical window came back empty, fall back to default tail
        if (isHistWindow && loadedCandles.length === 0) {
          const fbRes = await fetchChartCandlesWindow({
            symbol: pane.symbol,
            tf: pane.timeframe,
            asOf: asOfParam,
            limit: desiredLimit,
            signal: ac.signal,
          });
          if (ac.signal.aborted) return;
          loadedCandles = sanitizeCandlesForChart(fbRes.candles);
          isHistWindow = false;
        }

        let processedSeq = stepSeqAtStart;
        const latestStore = useTradingStore.getState();
        // If user stepped Forward/Backward while this new timeframe window was loading, apply it immediately!
        if (
          !isHistWindow &&
          isReplayCutActive &&
          latestStore.replayStepEvent &&
          latestStore.replayStepEvent.seq > stepSeqAtStart &&
          latestStore.replayStepEvent.symbol === pane.symbol
        ) {
          if (latestStore.replayStepEvent.direction === 'backward') {
            const backTs = latestStore.replayStepEvent.asOf;
            let endIdx = loadedCandles.length;
            while (endIdx > 0 && loadedCandles[endIdx - 1].time > backTs) {
              endIdx -= 1;
            }
            loadedCandles = endIdx < loadedCandles.length ? loadedCandles.slice(0, endIdx) : loadedCandles;
            processedSeq = latestStore.replayStepEvent.seq;
          } else if (latestStore.replayStepEvent.bars.length > 0) {
            loadedCandles = mergeExecBarsIntoChartCandles(
              loadedCandles,
              latestStore.replayStepEvent.bars,
              pane.timeframe,
              pane.symbol
            );
            processedSeq = latestStore.replayStepEvent.seq;
          }
        }
        lastProcessedStepSeqRef.current = processedSeq;
        lastLive1mRef.current = null;
        if (loadedCandles.length === 0) {
          if (!recordedInitialPaint) {
            setIsLoadingCandles(false);
            setCandleLoadError(
              replayActive
                ? `No historical candles available at this replay date for ${displayTicker} (${pane.timeframe}). Try jumping to a newer date or switching timeframe.`
                : `No market candles returned for ${displayTicker} (${pane.timeframe}). Tap Retry to reload.`
            );
          }
          return;
        }
        if (!recordedInitialPaint) {
          recordedInitialPaint = true;
          recordChartSwitchMetrics(performance.now() - switchStartedAt, 'network');
        }
        setRealCandlesState({
          symbol: pane.symbol,
          timeframe: pane.timeframe,
          replayActive: isReplayCutActive,
          replayJumpSeq,
          candles: loadedCandles,
          isHistoricalWindow: isHistWindow,
        });
        setIsLoadingCandles(false);
        setCandleLoadError(null);
        if (!isHistWindow && loadedCandles.length > 0) {
          const last = loadedCandles[loadedCandles.length - 1];
          const prev = loadedCandles.length > 1 ? loadedCandles[loadedCandles.length - 2] : last;
          const existingPrevClose = !isReplayCutActive
            ? latestStore.activePrices[pane.symbol]?.prevClose
            : undefined;
          updateActivePrice(pane.symbol, last.close, last.time, existingPrevClose ?? prev.close);
        }
        // Idle-prewarm neighboring timeframes into L1 RAM so the next TF switch hits in <1ms!
        if (!replayActive && isActiveRef.current) {
          prefetchAdjacentTimeframes(pane.symbol, pane.timeframe);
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
    isReplayCutActive,
    replayJumpSeq,
    replayContextHours,
    symbolSyncedAt,
    activeLookbackDays,
    retryToken,
    displayTicker,
    updateActivePrice,
  ]);

  // Zero-fetch O(k) incremental bar merge (forward) & instant in-place trim (backward) during Bar Replay
  useEffect(() => {
    if (!isReplayCutActive || provenance !== 'real' || !replayStepEvent) return;
    if (replayStepEvent.seq <= lastProcessedStepSeqRef.current) return;
    if (replayStepEvent.symbol !== pane.symbol) return;

    // Wait until realCandlesState has loaded the current (symbol, timeframe) before consuming the step
    if (
      realCandlesState.symbol !== pane.symbol ||
      realCandlesState.timeframe !== pane.timeframe ||
      realCandlesState.replayActive !== isReplayCutActive ||
      realCandlesState.replayJumpSeq !== replayJumpSeq
    ) {
      return;
    }

    if (realCandlesState.isHistoricalWindow) {
      pendingTfSwitchAreaRef.current = null;
      lastViewKeyRef.current = '';
      setRetryToken((n) => n + 1);
      return;
    }

    lastProcessedStepSeqRef.current = replayStepEvent.seq;

    if (replayStepEvent.direction === 'backward') {
      const targetTs = replayStepEvent.asOf;
      const curCandles = realCandlesState.candles;
      let syncEndIdx = curCandles.length;
      while (syncEndIdx > 0 && curCandles[syncEndIdx - 1].time > targetTs) {
        syncEndIdx -= 1;
      }
      const needsFullReload = curCandles.length > 0 && syncEndIdx === 0;

      if (!needsFullReload && syncEndIdx < curCandles.length) {
        setRealCandlesState((prev) => {
          if (
            prev.symbol !== pane.symbol ||
            prev.timeframe !== pane.timeframe ||
            prev.replayActive !== replayActive ||
            prev.replayJumpSeq !== replayJumpSeq ||
            prev.candles.length === 0
          ) {
            return prev;
          }
          // Fast tail trim without allocating/blinking when stepping back within loaded buffer
          let endIdx = prev.candles.length;
          while (endIdx > 0 && prev.candles[endIdx - 1].time > targetTs) {
            endIdx -= 1;
          }
          if (endIdx === 0 || endIdx === prev.candles.length) {
            return prev;
          }
          return {
            ...prev,
            candles: prev.candles.slice(0, endIdx),
          };
        });
      }

      const stepTf = replayStepEvent.stepTf;
      const isHtfPartial =
        stepTf != null && TIMEFRAME_SECONDS[pane.timeframe] > TIMEFRAME_SECONDS[stepTf];

      if (needsFullReload) {
        // Rare edge case: rewound past entire loaded buffer — silently reload without blanking existing chart
        const patchSeq = ++htfPatchSeqRef.current;
        void fetchChartCandlesWindow({
          symbol: pane.symbol,
          tf: pane.timeframe,
          asOf: targetTs,
          limit: computeJumpFetchLimit(pane.timeframe, replayContextHours),
        })
          .then((res) => {
            if (patchSeq !== htfPatchSeqRef.current) return;
            if (res.candles.length > 0) {
              setRealCandlesState((prev) => {
                if (
                  prev.symbol !== pane.symbol ||
                  prev.timeframe !== pane.timeframe ||
                  !prev.replayActive ||
                  prev.replayJumpSeq !== replayJumpSeq
                ) {
                  return prev;
                }
                return { ...prev, candles: res.candles };
              });
            }
          })
          .catch(() => {});
      } else if (isHtfPartial) {
        // On a higher-timeframe pane during a smaller-TF step back, silently patch just the partial tail candle
        const patchSeq = ++htfPatchSeqRef.current;
        void fetchChartCandlesWindow({
          symbol: pane.symbol,
          tf: pane.timeframe,
          asOf: targetTs,
          limit: 2,
        })
          .then((res) => {
            if (patchSeq !== htfPatchSeqRef.current) return;
            if (res.candles.length === 0) return;
            const tail = res.candles[res.candles.length - 1];
            setRealCandlesState((prev) => {
              if (
                prev.symbol !== pane.symbol ||
                prev.timeframe !== pane.timeframe ||
                !prev.replayActive ||
                prev.replayJumpSeq !== replayJumpSeq ||
                prev.candles.length === 0
              ) {
                return prev;
              }
              const last = prev.candles[prev.candles.length - 1];
              if (last.time !== tail.time) return prev;
              if (
                last.open === tail.open &&
                last.high === tail.high &&
                last.low === tail.low &&
                last.close === tail.close &&
                last.volume === tail.volume
              ) {
                return prev;
              }
              const next = prev.candles.slice();
              next[next.length - 1] = tail;
              return { ...prev, candles: next };
            });
          })
          .catch(() => {});
      }
      return;
    }

    if (replayStepEvent.bars.length === 0) return;

    setRealCandlesState((prev) => {
      if (
        prev.symbol !== pane.symbol ||
        prev.timeframe !== pane.timeframe ||
        prev.replayActive !== replayActive ||
        prev.replayJumpSeq !== replayJumpSeq
      ) {
        return prev;
      }
      const merged = mergeExecBarsIntoChartCandles(prev.candles, replayStepEvent.bars, pane.timeframe, pane.symbol);
      // Keep memory bounded smoothly without sliding prefix on every single tick
      const bounded = merged.length > 5500 ? merged.slice(merged.length - 5000) : merged;
      return {
        ...prev,
        candles: bounded,
      };
    });
  }, [
    isReplayCutActive,
    provenance,
    replayStepEvent,
    replayContextHours,
    pane.symbol,
    pane.timeframe,
    replayJumpSeq,
    realCandlesState.symbol,
    realCandlesState.timeframe,
    realCandlesState.replayActive,
    realCandlesState.replayJumpSeq,
    realCandlesState.candles,
    realCandlesState.isHistoricalWindow,
  ]);

  // Real-time live candle updates from /api/live/stream (strictly disabled during Bar Replay)
  useEffect(() => {
    if (replayActive || provenance !== 'real' || !liveTick?.candle || realCandlesState.isHistoricalWindow) {
      return;
    }
    const liveBar = liveTick.candle;
    const recentBars = liveTick.recentBars;
    const tfCandles = liveTick.tfCandles;
    setRealCandlesState((prev) => {
      if (
        prev.replayActive ||
        prev.isHistoricalWindow ||
        prev.symbol !== pane.symbol ||
        prev.timeframe !== pane.timeframe ||
        prev.candles.length === 0
      ) {
        return prev;
      }
      const { candles, changed, reconciledPastBar, nextLive1m } = applyLiveCandleTick(
        prev.candles,
        liveBar,
        pane.timeframe,
        lastLive1mRef.current,
        recentBars,
        tfCandles,
        pane.symbol
      );
      lastLive1mRef.current = nextLive1m;
      if (!changed) return prev;
      if (reconciledPastBar) {
        forceFullSeriesSyncRef.current = true;
      }
      return {
        ...prev,
        candles,
      };
    });
  }, [replayActive, provenance, liveTick, pane.symbol, pane.timeframe, realCandlesState.isHistoricalWindow]);

  // 1. Compute structural base candles (strict provenance separation: real | imported | none)
  // Keep previous candles visible on same symbol while fetching uncover/TF switch so chart NEVER blinks blank!
  const rawCandles = useMemo(() => {
    let base: Candle[] = [];
    if (provenance === 'real') {
      if (realCandlesState.symbol === pane.symbol && realCandlesState.candles.length > 0) {
        base = realCandlesState.candles;
      } else {
        base = [];
      }
    } else if (provenance === 'imported' && customDataset && customDataset.length > 0) {
      base = getImportedChartCandles(
        pane.symbol,
        pane.timeframe,
        effectiveReplayTs,
        customDataset,
        MAX_VIEWPORT_BARS
      );
    }

    if (isUsdJpySymbol(pane.symbol) && pane.invertJpyUsd) {
      return invertCandles(base);
    }
    return base;
  }, [
    provenance,
    realCandlesState,
    pane.symbol,
    pane.timeframe,
    pane.invertJpyUsd,
    effectiveReplayTs,
    customDataset,
  ]);

  // Track the exact timeframe of the candles currently loaded in `candlesRef` so MTF coordinate math never mismatches
  const activeCandlesTimeframe: Timeframe =
    provenance === 'real' &&
    realCandlesState.symbol === pane.symbol &&
    realCandlesState.candles.length > 0
      ? realCandlesState.timeframe
      : pane.timeframe;
  const candlesTimeframeRef = useRef<Timeframe>(activeCandlesTimeframe);
  candlesTimeframeRef.current = activeCandlesTimeframe;

  // Keep store active price synced for imported/synthetic datasets too
  useEffect(() => {
    if (provenance === 'real' || rawCandles.length === 0) return;
    const last = rawCandles[rawCandles.length - 1];
    const prev = rawCandles.length > 1 ? rawCandles[rawCandles.length - 2] : last;
    updateActivePrice(pane.symbol, toMarketPrice(last.close), last.time, toMarketPrice(prev.close));
  }, [provenance, rawCandles, pane.symbol, updateActivePrice, toMarketPrice]);

  // 2. Transform candles according to Chart Type (Heikin Ashi / Renko) and guarantee strict LWC ascending integrity
  const displayCandles = useMemo(() => {
    if (pane.chartType === 'heikin_ashi') return sanitizeCandlesForChart(toHeikinAshi(rawCandles));
    if (pane.chartType === 'renko') return sanitizeCandlesForChart(toRenko(rawCandles, chartSettings.renkoBrickSize));
    return sanitizeCandlesForChart(rawCandles);
  }, [rawCandles, pane.chartType, chartSettings.renkoBrickSize]);

  const candlesRef = useRef<Candle[]>(displayCandles);
  candlesRef.current = displayCandles;

  const baseLastCandle = displayCandles[displayCandles.length - 1] ?? null;
  const lastCandle = baseLastCandle;
  const prevCandle = displayCandles[displayCandles.length - 2] ?? lastCandle;

  // Countdown to bar close timer (static during Bar Replay so paused replay does zero idle re-renders)
  useEffect(() => {
    if (!chartSettings.showCountdown || !lastCandle) {
      setCountdownText('');
      return;
    }
    const update = () => {
      if (replayActive && replayTimestamp != null) {
        const range = getBucketSessionRange(
          getUtcBucketStart(replayTimestamp, pane.timeframe, pane.symbol),
          pane.timeframe,
          pane.symbol
        );
        setCountdownText(
          formatBarCountdown(range.startTs, range.endExclusiveTs - range.startTs, replayTimestamp)
        );
      } else {
        const nowSec = Math.floor(Date.now() / 1000);
        const range = getBucketSessionRange(
          getUtcBucketStart(nowSec, pane.timeframe, pane.symbol),
          pane.timeframe,
          pane.symbol
        );
        setCountdownText(
          formatBarCountdown(range.startTs, range.endExclusiveTs - range.startTs, nowSec)
        );
      }
    };
    update();
    if (replayActive) return;
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [chartSettings.showCountdown, lastCandle, pane.timeframe, pane.symbol, replayActive, replayTimestamp]);

  // Coordinate Mapper Helper (strictly monotonic cross-TF mapping anchored directly to LWC timeToCoordinate)
  const createMapper = useCallback((): CanvasMapper | null => {
    const chart = chartApiRef.current;
    const series = mainSeriesRef.current;
    const canvas = overlayCanvasRef.current;
    if (!chart || !series || !canvas) return null;

    const candles = candlesRef.current;
    const timeScale = chart.timeScale();
    const tfSec = TIMEFRAME_SECONDS[candlesTimeframeRef.current];
    const barSpacing = Math.max(0.5, timeScale.options().barSpacing || 8);

    const timeToX = (time: number): number | null =>
      mapTimeToXMonotonic(time, candles, tfSec, barSpacing, (t) =>
        timeScale.timeToCoordinate(t as Time)
      );

    const xToTime = (x: number): number | null => {
      if (!Number.isFinite(x)) return null;
      const direct = timeScale.coordinateToTime(x);
      if (typeof direct === 'number' && Number.isFinite(direct)) return direct;
      if (candles.length === 0) return null;
      const first = candles[0];
      const last = candles[candles.length - 1];
      const xFirst = timeScale.timeToCoordinate(first.time as Time);
      const xLast = timeScale.timeToCoordinate(last.time as Time);
      if (xFirst != null && Number.isFinite(xFirst) && x <= xFirst) {
        return Math.round(first.time + ((x - xFirst) / barSpacing) * tfSec);
      }
      if (xLast != null && Number.isFinite(xLast) && x >= xLast) {
        return Math.round(last.time + ((x - xLast) / barSpacing) * tfSec);
      }
      const logical = timeScale.coordinateToLogical(x);
      if (logical == null || !Number.isFinite(logical)) return null;
      const idx = Math.round(logical);
      if (idx >= 0 && idx < candles.length) return candles[idx].time;
      if (idx < 0) return first.time + idx * tfSec;
      return last.time + (idx - (candles.length - 1)) * tfSec;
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

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cachedSize = overlaySizeRef.current;
    const w = cachedSize.width > 0 ? cachedSize.width : canvas.clientWidth;
    const h = cachedSize.height > 0 ? cachedSize.height : canvas.clientHeight;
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
      if (!store.syncDrawings && d.paneId && d.paneId !== pane.id) return false;
      const activeCutTs =
        store.replayActive && !store.replayPickingBar && store.replayTimestamp != null
          ? store.replayTimestamp
          : null;
      if (activeCutTs != null) {
        // Never hide active-session drawings whose right/projection endpoints extend forward (e.g. Long/Short Position!)
        if (viewedRun) {
          if (d.points[0] && d.points[0].time > activeCutTs) return false;
        } else if (d.sessionId !== store.activeSessionId) {
          if (d.points[0] && d.points[0].time > activeCutTs) return false;
        }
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
      selectedDrawingIds: store.selectedDrawingIds,
      hoveredDrawingId: hoveredDrawingRef.current.id,
      hoveredAnchorIndex: hoveredDrawingRef.current.anchorIndex,
      magnetSnap: magnetSnapRef.current,
      indicators: store.indicators,
      hideDrawings: store.hideDrawings,
      hideIndicators: store.hideIndicators,
      showSessionBreaks: store.chartSettings.showSessionBreaks,
      strategyResult: store.activeStrategyResult,
      replayHoverX: store.replayPickingBar ? replayHoverXRef.current : null,
      zoomBox: zoomBoxRef.current,
      selectionBox: selectionBoxRef.current,
      smtContext: smtCandlesRef.current,
      htfContext: htfPoiCandlesRef.current,
      msnrMtfCandles: msnrMtfCandlesRef.current,
    });

    ctx.restore();
  }, [createMapper, pane.symbol, pane.timeframe, pane.id]);

  // Always-fresh ref so mount-once listeners (wheel, zoom, pinch, price-axis drag) NEVER render with stale TF/symbol!
  const redrawOverlayRef = useRef(redrawOverlay);
  redrawOverlayRef.current = redrawOverlay;

  // SMT Divergence twin candle loader (loads when smt_divergence or alchemist_entries with SMT is visible)
  const smtNeedsLoad = useMemo(() => {
    if (hideIndicators) return false;
    return indicators.some(
      (i) =>
        i.visible &&
        (i.type === 'smt_divergence' ||
          (i.type === 'alchemist_entries' && i.params.requireSmt !== false))
    );
  }, [indicators, hideIndicators]);

  // Parent HTF MSNR candle loader (loads ONLY when alchemist_entries is visible with refineFromHtf !== false)
  const htfParentTf = useMemo(() => {
    if (hideIndicators) return null;
    const needs = indicators.some(
      (i) => i.visible && i.type === 'alchemist_entries' && i.params.refineFromHtf !== false
    );
    return needs ? getParentHtf(pane.timeframe) : null;
  }, [indicators, hideIndicators, pane.timeframe]);

  // Canonical Multi-Timeframe candle loader (shared by MSNR, FVG MTF, Killzones Pivots, Liquidity/CRT, and Entry Confirm)
  const msnrHigherTfsKey = useMemo(() => {
    if (hideIndicators) return '';
    const tfSet = new Set<Timeframe>();
    for (const ind of indicators) {
      if (!ind.visible) continue;
      if (ind.type === 'msnr_key_levels' || ind.type === 'aura_entry_confirm') {
        for (const tf of resolveAuraMsnrHigherTimeframes(ind.params, pane.timeframe)) {
          tfSet.add(tf);
        }
      } else if (ind.type === 'fvg_mtf') {
        for (const tf of resolveFvgHigherTimeframes(ind.params, pane.timeframe)) {
          tfSet.add(tf);
        }
      } else if (ind.type === 'ict_killzones_pivots') {
        if (ind.params.showDailyPivots !== false || Boolean(ind.params.showIdr2575)) {
          tfSet.add('1D');
        }
        if (ind.params.showWeeklyPivots !== false) {
          tfSet.add('1W');
        }
      } else if (ind.type === 'aura_liquidity_crt' && ind.params.showHtfCrt !== false) {
        tfSet.add('4H');
        tfSet.add('1D');
        tfSet.add('1W');
      }
    }
    return Array.from(tfSet).sort().join(',');
  }, [indicators, hideIndicators, pane.timeframe]);

  useEffect(() => {
    if (!smtNeedsLoad || provenance === 'none') {
      smtCandlesRef.current = null;
      return;
    }
    const twinCfg = getSmtTwinConfig(pane.symbol);
    if (!twinCfg) {
      smtCandlesRef.current = null;
      requestAnimationFrame(() => redrawOverlay());
      return;
    }
    const asOfParam = isReplayCutActive ? useTradingStore.getState().replayTimestamp : null;
    const limit = 260;

    if (provenance !== 'real') {
      const bars =
        provenance === 'imported'
          ? getImportedChartCandles(twinCfg.twin, pane.timeframe, asOfParam, customDataset, limit)
          : [];
      smtCandlesRef.current =
        bars.length > 0
          ? { twinSymbol: twinCfg.twin, inverse: twinCfg.inverse, candles: bars }
          : null;
      requestAnimationFrame(() => redrawOverlay());
      return;
    }

    const ac = new AbortController();
    void (async () => {
      try {
        const res = await fetchChartCandlesWindow({
          symbol: twinCfg.twin,
          tf: pane.timeframe,
          asOf: asOfParam,
          limit,
          signal: ac.signal,
        });
        if (ac.signal.aborted) return;
        if (res.candles.length >= 10) {
          smtCandlesRef.current = {
            twinSymbol: twinCfg.twin,
            inverse: twinCfg.inverse,
            candles: res.candles,
          };
          requestAnimationFrame(() => redrawOverlay());
          return;
        }
      } catch {
        if (ac.signal.aborted) return;
      }

      if (twinCfg.fallbackTwin) {
        try {
          const fbRes = await fetchChartCandlesWindow({
            symbol: twinCfg.fallbackTwin,
            tf: pane.timeframe,
            asOf: asOfParam,
            limit,
            signal: ac.signal,
          });
          if (ac.signal.aborted) return;
          if (fbRes.candles.length >= 10) {
            smtCandlesRef.current = {
              twinSymbol: twinCfg.fallbackTwin,
              inverse: Boolean(twinCfg.fallbackInverse),
              candles: fbRes.candles,
            };
            requestAnimationFrame(() => redrawOverlay());
            return;
          }
        } catch {
          if (ac.signal.aborted) return;
        }
      }

      smtCandlesRef.current = null;
      requestAnimationFrame(() => redrawOverlay());
    })();

    return () => {
      ac.abort();
    };
  }, [
    smtNeedsLoad,
    provenance,
    pane.symbol,
    pane.timeframe,
    replayActive,
    replayJumpSeq,
    provenance !== 'real' ? replayTimestamp : null,
    symbolSyncedAt,
    customDataset,
    redrawOverlay,
  ]);

  useEffect(() => {
    if (!htfParentTf || provenance === 'none') {
      htfPoiCandlesRef.current = null;
      return;
    }
    const shouldInvert = isUsdJpySymbol(pane.symbol) && pane.invertJpyUsd;
    const asOfParam = replayActive ? useTradingStore.getState().replayTimestamp : null;

    if (provenance !== 'real') {
      const bars =
        provenance === 'imported'
          ? getImportedChartCandles(pane.symbol, htfParentTf, asOfParam, customDataset, 120)
          : [];
      htfPoiCandlesRef.current =
        bars.length > 0
          ? { timeframe: htfParentTf, candles: shouldInvert ? invertCandles(bars) : bars }
          : null;
      requestAnimationFrame(() => redrawOverlay());
      return;
    }

    const ac = new AbortController();
    void fetchChartCandlesWindow({
      symbol: pane.symbol,
      tf: htfParentTf,
      asOf: asOfParam,
      limit: 120,
      signal: ac.signal,
    })
      .then((res) => {
        if (ac.signal.aborted) return;
        htfPoiCandlesRef.current =
          res.candles.length >= 10
            ? {
                timeframe: htfParentTf,
                candles: shouldInvert ? invertCandles(res.candles) : res.candles,
              }
            : null;
        requestAnimationFrame(() => redrawOverlay());
      })
      .catch(() => {
        if (ac.signal.aborted) return;
        htfPoiCandlesRef.current = null;
      });

    return () => {
      ac.abort();
    };
  }, [
    htfParentTf,
    provenance,
    pane.symbol,
    pane.invertJpyUsd,
    isReplayCutActive,
    replayJumpSeq,
    provenance !== 'real' ? effectiveReplayTs : null,
    symbolSyncedAt,
    customDataset,
    redrawOverlay,
  ]);

  useEffect(() => {
    if (!msnrHigherTfsKey || provenance === 'none') {
      msnrMtfCandlesRef.current = {};
      return;
    }
    const targetTfs = msnrHigherTfsKey.split(',').filter(Boolean) as Timeframe[];
    const shouldInvert = isUsdJpySymbol(pane.symbol) && pane.invertJpyUsd;
    const asOfParam = replayActive ? useTradingStore.getState().replayTimestamp : null;

    if (provenance !== 'real') {
      const nextMap: Partial<Record<Timeframe, Candle[]>> = {};
      for (const htf of targetTfs) {
        const bars =
          provenance === 'imported'
            ? getImportedChartCandles(pane.symbol, htf, asOfParam, customDataset, 1200)
            : [];
        if (bars.length >= 6) {
          const sanitized = sanitizeCandlesForChart(bars);
          nextMap[htf] = shouldInvert ? invertCandles(sanitized) : sanitized;
        }
      }
      msnrMtfCandlesRef.current = nextMap;
      requestAnimationFrame(() => redrawOverlay());
      return;
    }

    const ac = new AbortController();
    // Reset map immediately on symbol/replay jump so stale levels from a previous symbol never flash
    msnrMtfCandlesRef.current = {};

    for (const htf of targetTfs) {
      const tfSec = TIMEFRAME_SECONDS[htf];
      const canonicalLimit = replayActive
        ? computeJumpFetchLimit(htf, replayContextHours)
        : Math.min(
            5000,
            Math.max(400, Math.min(2500, Math.ceil((DEFAULT_LOOKBACK_DAYS[htf] * 86400) / tfSec)))
          );

      void fetchChartCandlesWindow({
        symbol: pane.symbol,
        tf: htf,
        asOf: asOfParam,
        limit: canonicalLimit,
        signal: ac.signal,
      })
        .then((res) => {
          if (ac.signal.aborted) return;
          if (res.candles.length >= 6) {
            const sanitized = sanitizeCandlesForChart(res.candles);
            msnrMtfCandlesRef.current = {
              ...msnrMtfCandlesRef.current,
              [htf]: shouldInvert ? invertCandles(sanitized) : sanitized,
            };
            requestAnimationFrame(() => redrawOverlay());
          }
        })
        .catch(() => {
          // Keep other loaded HTFs intact if one timeframe fails
        });
    }

    return () => {
      ac.abort();
    };
  }, [
    msnrHigherTfsKey,
    provenance,
    pane.symbol,
    pane.invertJpyUsd,
    replayActive,
    replayJumpSeq,
    replayContextHours,
    provenance !== 'real' ? replayTimestamp : null,
    symbolSyncedAt,
    customDataset,
    redrawOverlay,
  ]);

  // Fast 6-value transform signature (horizontal logical range + vertical price scale bounds + pane size)
  // Detects BOTH horizontal zoom/pan AND vertical price-axis drag/auto-scale changes at 60fps!
  const getViewportTransformSig = useCallback((): string => {
    const chart = chartApiRef.current;
    const series = mainSeriesRef.current;
    const canvas = overlayCanvasRef.current;
    if (!chart || !series || !canvas) return '';
    const lr = chart.timeScale().getVisibleLogicalRange();
    const cachedSize = overlaySizeRef.current;
    let plotW = cachedSize.width > 0 ? cachedSize.width : canvas.clientWidth;
    let plotH = Math.max(80, (cachedSize.height > 0 ? cachedSize.height : canvas.clientHeight) - 28);
    try {
      const p0 = chart.paneSize(0);
      if (p0 && p0.height > 20) plotH = p0.height;
      if (p0 && p0.width > 40) plotW = p0.width;
    } catch {
      // fallback to cached dimensions
    }
    const topPrice = series.coordinateToPrice(0);
    const botPrice = series.coordinateToPrice(plotH);
    return `${lr ? lr.from.toFixed(4) : 'n'}|${lr ? lr.to.toFixed(4) : 'n'}|${
      topPrice != null ? topPrice.toFixed(6) : 'n'
    }|${botPrice != null ? botPrice.toFixed(6) : 'n'}|${plotW}|${plotH}`;
  }, []);

  // Real-time 60fps overlay sync loop during active zoom, pinch, wheel, price-axis drag, or kinetic glide.
  // Automatically stops once the viewport settles (0% idle CPU).
  const startLiveOverlaySync = useCallback(
    (durationMs = 450, forceImmediate = false) => {
      liveSyncUntilRef.current = Math.max(liveSyncUntilRef.current, performance.now() + durationMs);
      if (forceImmediate) {
        redrawOverlay();
        lastViewportSigRef.current = getViewportTransformSig();
        if (hasPositionOverlaysRef.current) {
          setOverlayVersion((v) => v + 1);
        }
      }
      if (liveSyncRafRef.current != null) return;
      const tick = () => {
        const sig = getViewportTransformSig();
        if (sig && sig !== lastViewportSigRef.current) {
          lastViewportSigRef.current = sig;
          redrawOverlay();
          if (hasPositionOverlaysRef.current) {
            setOverlayVersion((v) => v + 1);
          }
          // Extend coast window smoothly while kinetic scroll or auto-scale animation continues
          liveSyncUntilRef.current = Math.max(liveSyncUntilRef.current, performance.now() + 320);
        }
        if (activePointersCountRef.current > 0 || performance.now() < liveSyncUntilRef.current) {
          liveSyncRafRef.current = requestAnimationFrame(tick);
        } else {
          liveSyncRafRef.current = null;
        }
      };
      liveSyncRafRef.current = requestAnimationFrame(tick);
    },
    [getViewportTransformSig, redrawOverlay]
  );

  const startLiveOverlaySyncRef = useRef(startLiveOverlaySync);
  startLiveOverlaySyncRef.current = startLiveOverlaySync;

  // Coalesced single-rAF scheduler + short live follow-up window to catch LWC next-frame autoScale adjustments
  const scheduleOverlayRedraw = useCallback(
    (forcePositionSync = false) => {
      if (overlayRafRef.current == null) {
        overlayRafRef.current = requestAnimationFrame(() => {
          overlayRafRef.current = null;
          redrawOverlay();
          lastViewportSigRef.current = getViewportTransformSig();
          if (forcePositionSync || hasPositionOverlaysRef.current) {
            setOverlayVersion((v) => v + 1);
          }
        });
      }
      if (!isAnimatingZoomRef.current) {
        startLiveOverlaySyncRef.current(220);
      }
    },
    [getViewportTransformSig, redrawOverlay]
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
        if (overlay && overlay.width > 0 && overlay.height > 0) {
          ctx.drawImage(overlay, 0, 0, overlay.clientWidth * (baseCanvas.width / Math.max(1, chartHostRef.current?.clientWidth || overlay.clientWidth)), overlay.clientHeight * (baseCanvas.height / Math.max(1, chartHostRef.current?.clientHeight || overlay.clientHeight)));
        }
        return out.toDataURL('image/png');
      } catch {
        return null;
      }
    });
  }, [onRegisterCapture, pane.id]);

  // Register exact OHLC visible-candles extractor for Studio Notebook
  const candleCaptureRequest = useTradingStore((s) => s.candleCaptureRequest);
  const completeCandleCapture = useTradingStore((s) => s.completeCandleCapture);
  const cancelCandleCapture = useTradingStore((s) => s.cancelCandleCapture);

  useEffect(() => {
    if (!onRegisterCandleExtractor) return;
    onRegisterCandleExtractor(pane.id, () => {
      const candles = candlesRef.current;
      if (!candles || candles.length === 0) return null;
      const chart = chartApiRef.current;
      const st = useTradingStore.getState();
      const vis = chart?.timeScale().getVisibleRange();
      let fromTime = candles[Math.max(0, candles.length - 60)].time;
      let toTime = candles[candles.length - 1].time;
      if (vis && typeof vis.from === 'number' && typeof vis.to === 'number') {
        fromTime = vis.from;
        toTime = vis.to;
      }
      return buildCandleClipFromRange({
        allCandles: candles,
        fromTime,
        toTime,
        symbol: pane.symbol,
        timeframe: pane.timeframe,
        invertJpyUsd: pane.invertJpyUsd,
        upColor: st.chartSettings.bullColor,
        downColor: st.chartSettings.bearColor,
        drawings: st.drawings,
        includeDrawings: true,
      });
    });
  }, [onRegisterCandleExtractor, pane.id, pane.symbol, pane.timeframe, pane.invertJpyUsd]);

  // 3. Initialize Lightweight Charts v5 instance once with TradingView-identical mouse & touch physics
  useEffect(() => {
    const host = chartHostRef.current;
    if (!host) return;

    const initGridMode = chartSettings.gridMode ?? (chartSettings.showGrid ? 'both' : 'none');
    const initGridColor = hexToRgba(chartSettings.gridColor, chartSettings.gridOpacity ?? 1);
    const initCrosshairStyle =
      chartSettings.crosshairStyle === 'solid'
        ? LineStyle.Solid
        : chartSettings.crosshairStyle === 'dotted'
        ? LineStyle.Dotted
        : LineStyle.Dashed;
    const initCrosshairColor = chartSettings.crosshairColor ?? '#9598A1';
    const initScaleLineColor = chartSettings.scaleLineColor ?? '#2E2E2E';

    const chart = createChart(host, {
      width: host.clientWidth || 800,
      height: host.clientHeight || 500,
      layout: {
        attributionLogo: false,
        background:
          chartSettings.backgroundType === 'gradient'
            ? {
                type: ColorType.VerticalGradient,
                topColor: chartSettings.backgroundColor,
                bottomColor: chartSettings.backgroundColor2 ?? '#181C27',
              }
            : { type: ColorType.Solid, color: chartSettings.backgroundColor },
        textColor: chartSettings.scaleTextColor ?? '#B2B5BE',
        fontFamily: "-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif",
        fontSize: chartSettings.scaleFontSize ?? 12,
        panes: {
          separatorColor: '#2E2E2E',
          separatorHoverColor: '#2962FF',
          enableResize: true,
        },
      },
      grid: {
        vertLines: {
          visible: initGridMode === 'both' || initGridMode === 'vert',
          color: initGridMode === 'both' || initGridMode === 'vert' ? initGridColor : 'transparent',
        },
        horzLines: {
          visible: initGridMode === 'both' || initGridMode === 'horz',
          color: initGridMode === 'both' || initGridMode === 'horz' ? initGridColor : 'transparent',
        },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: initCrosshairColor,
          width: 1,
          style: initCrosshairStyle,
          labelBackgroundColor: '#2E2E2E',
        },
        horzLine: {
          color: initCrosshairColor,
          width: 1,
          style: initCrosshairStyle,
          labelBackgroundColor: '#2E2E2E',
        },
      },
      rightPriceScale: {
        borderColor: initScaleLineColor,
        scaleMargins: {
          top: (chartSettings.marginTop ?? 10) / 100,
          bottom: (chartSettings.marginBottom ?? 18) / 100,
        },
      },
      timeScale: {
        borderColor: initScaleLineColor,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: chartSettings.rightOffset ?? 12,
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
        touch: false,
        mouse: false,
      },
    });

    lastAppliedRightOffsetRef.current = chartSettings.rightOffset ?? 12;
    chartApiRef.current = chart;

    const onTimeRangeChange = () => {
      if (isAnimatingZoomRef.current) return;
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
      if (!isAnimatingZoomRef.current) {
        scheduleOverlayRedrawRef.current();
      }
      if (!logicalRange || isExpandingHistoryRef.current || isUpdatingRangeRef.current) return;

      const ctx = paneContextRef.current;
      const candles = candlesRef.current;
      const renderedMeta = lastRenderedSeriesMetaRef.current;
      if (
        pendingTfSwitchAreaRef.current == null &&
        candles.length > 0 &&
        renderedMeta.symbol === ctx.symbol &&
        renderedMeta.timeframe === candlesTimeframeRef.current &&
        renderedMeta.len === candles.length
      ) {
        recordViewportSnapshot(
          candles,
          candlesTimeframeRef.current,
          logicalRange,
          ctx.symbol,
          ctx.replayActive,
          useTradingStore.getState().replayJumpSeq,
          ctx.isHistoricalWindow
        );
      }
      if (candles.length > 10) {
        const away =
          logicalRange.to < candles.length - 18 ||
          ctx.activeWindowEndSec != null ||
          ctx.isHistoricalWindow;
        setIsScrolledAway((prev) => (prev === away ? prev : away));
      }
      if (ctx.customDataset) return;
      if (candles.length < 20) return;

      const tfSec = TIMEFRAME_SECONDS[ctx.timeframe];
      const bounds = getDatasetTimeBounds(ctx.symbol, ctx.customDataset);

      // Seamless Left-Edge Historical Expansion (real market data range fetch)
      const MAX_LEFT_EXPAND_BARS = 8000;
      if (
        logicalRange.from < 80 &&
        candles.length < MAX_LEFT_EXPAND_BARS &&
        candles[0].time > bounds.minTime + tfSec
      ) {
        const oldestLoaded = candles[0].time;
        const exhaustedKey = `${ctx.symbol}_${ctx.timeframe}`;
        const exhaustedTs = exhaustedOlderMapRef.current.get(exhaustedKey);
        if (exhaustedTs != null && oldestLoaded <= exhaustedTs) return;

        if (ctx.provenance === 'real') {
          if (realLoadingOlderRef.current) return;
          const prevFrom = logicalRange.from;
          const visibleSpan = logicalRange.to - logicalRange.from;
          const oldIdx = Math.min(candles.length - 1, Math.max(0, Math.round(prevFrom) + 12));
          const anchorTime = candles[oldIdx].time;
          const reqReplayActive = ctx.replayActive;
          const reqReplayJumpSeq = useTradingStore.getState().replayJumpSeq;

          // Tighter chunk span for fast loads (especially 1m: 800 bars instead of 4,320!)
          const baseSpanSec = tfSec * 800;
          const fetchTo = oldestLoaded - 1;
          const fetchFrom = Math.max(bounds.minTime, oldestLoaded - baseSpanSec);
          if (fetchTo <= fetchFrom) {
            exhaustedOlderMapRef.current.set(exhaustedKey, oldestLoaded);
            return;
          }

          if (olderFetchAbortRef.current) {
            olderFetchAbortRef.current.abort();
          }
          const ac = new AbortController();
          olderFetchAbortRef.current = ac;
          realLoadingOlderRef.current = true;
          setIsLoadingCandles(true);

          const loadOlderChunk = async () => {
            try {
              let spanSec = baseSpanSec;
              let cursorTo = fetchTo;
              let collected: Candle[] = [];
              // Step across empty weekend/holiday gaps (up to 3 expanding attempts) before giving up
              for (let attempt = 0; attempt < 3; attempt++) {
                if (ac.signal.aborted) return;
                const chunkFrom = Math.max(bounds.minTime, cursorTo - spanSec + 1);
                if (cursorTo < chunkFrom) break;
                const res = await fetchChartCandlesRange({
                  symbol: ctx.symbol,
                  tf: ctx.timeframe,
                  from: chunkFrom,
                  to: cursorTo,
                  signal: ac.signal,
                });
                if (ac.signal.aborted) return;
                if (res.candles.length > 0) {
                  collected = res.candles;
                  break;
                }
                if (chunkFrom <= bounds.minTime) {
                  exhaustedOlderMapRef.current.set(exhaustedKey, oldestLoaded);
                  return;
                }
                cursorTo = chunkFrom - 1;
                spanSec = Math.min(86400 * 30, spanSec * 3);
              }

              if (ac.signal.aborted) return;
              if (collected.length === 0) {
                exhaustedOlderMapRef.current.set(exhaustedKey, oldestLoaded);
                return;
              }

              // Fast O(m) dedupe & strict ordering strictly before oldestLoaded
              const older: Candle[] = [];
              let prevT = -Infinity;
              for (let i = 0; i < collected.length; i++) {
                const c = collected[i];
                if (c.time < oldestLoaded && c.time > prevT) {
                  older.push(c);
                  prevT = c.time;
                }
              }
              if (older.length === 0) {
                exhaustedOlderMapRef.current.set(exhaustedKey, oldestLoaded);
                return;
              }

              // Re-read live viewport right before committing so scroll/zoom during fetch is preserved!
              const liveLr = chart.timeScale().getVisibleLogicalRange();
              const liveCandles = candlesRef.current;
              const liveFrom = liveLr ? liveLr.from : prevFrom;
              const liveSpan = liveLr ? liveLr.to - liveLr.from : visibleSpan;
              const liveOldIdx =
                liveCandles.length > 0
                  ? Math.min(liveCandles.length - 1, Math.max(0, Math.round(liveFrom) + 12))
                  : oldIdx;
              const liveAnchorTime = liveCandles[liveOldIdx]?.time ?? anchorTime;
              const liveFirstTime = liveCandles[0]?.time ?? oldestLoaded;

              setRealCandlesState((prev) => {
                if (
                  prev.symbol !== ctx.symbol ||
                  prev.timeframe !== ctx.timeframe ||
                  prev.replayActive !== reqReplayActive ||
                  prev.replayJumpSeq !== reqReplayJumpSeq
                ) {
                  return prev;
                }
                const prevFirst = prev.candles[0]?.time ?? Infinity;
                const filteredOlder = older.filter((c) => c.time < prevFirst);
                if (filteredOlder.length === 0) return prev;
                pendingRangeAnchorRef.current = {
                  anchorTime: liveAnchorTime,
                  oldIdx: liveOldIdx,
                  prevFrom: liveFrom,
                  visibleSpan: liveSpan,
                  prevFirstTime: liveFirstTime,
                };
                // Preserve right-hand replay/live tail strictly (never slice off the tail!)
                return { ...prev, candles: [...filteredOlder, ...prev.candles] };
              });
            } catch {
              if (!ac.signal.aborted) {
                pendingRangeAnchorRef.current = null;
              }
            } finally {
              if (olderFetchAbortRef.current === ac) {
                olderFetchAbortRef.current = null;
                realLoadingOlderRef.current = false;
                setIsLoadingCandles(false);
              }
            }
          };

          void loadOlderChunk();
        }
        return;
      }

      // Seamless Right-Edge Historical Expansion (when viewing a detached historical window after HTF -> LTF switch or scissor uncover)
      if (
        ctx.provenance === 'real' &&
        ctx.isHistoricalWindow &&
        !realLoadingNewerRef.current &&
        logicalRange.to > candles.length - 80
      ) {
        const newestLoaded = candles[candles.length - 1].time;
        const maxRightTs =
          ctx.isReplayCutActive && ctx.replayTimestamp != null
            ? ctx.replayTimestamp
            : Math.floor(Date.now() / 1000);
        const reqReplayActive = ctx.isReplayCutActive;
        const reqReplayJumpSeq = useTradingStore.getState().replayJumpSeq;

        if (newestLoaded >= maxRightTs - tfSec * 2) {
          setRealCandlesState((prev) => {
            if (
              prev.symbol !== ctx.symbol ||
              prev.timeframe !== ctx.timeframe ||
              prev.replayActive !== reqReplayActive ||
              prev.replayJumpSeq !== reqReplayJumpSeq ||
              !prev.isHistoricalWindow
            ) {
              return prev;
            }
            return { ...prev, isHistoricalWindow: false };
          });
          return;
        }

        const baseSpanSec = tfSec * 800;
        const fetchFrom = newestLoaded + 1;
        if (fetchFrom > maxRightTs) return;

        if (newerFetchAbortRef.current) {
          newerFetchAbortRef.current.abort();
        }
        const ac = new AbortController();
        newerFetchAbortRef.current = ac;
        realLoadingNewerRef.current = true;
        setIsLoadingCandles(true);

        const loadNewerChunk = async () => {
          try {
            let spanSec = baseSpanSec;
            let cursorFrom = fetchFrom;
            let collected: Candle[] = [];
            let reachedEnd = false;
            for (let attempt = 0; attempt < 3; attempt++) {
              if (ac.signal.aborted) return;
              const chunkTo = Math.min(maxRightTs, cursorFrom + spanSec - 1);
              if (chunkTo < cursorFrom) {
                reachedEnd = true;
                break;
              }
              const res = await fetchChartCandlesRange({
                symbol: ctx.symbol,
                tf: ctx.timeframe,
                from: cursorFrom,
                to: chunkTo,
                signal: ac.signal,
              });
              if (ac.signal.aborted) return;
              if (chunkTo >= maxRightTs) {
                reachedEnd = true;
              }
              if (res.candles.length > 0) {
                collected = res.candles;
                break;
              }
              if (chunkTo >= maxRightTs) break;
              cursorFrom = chunkTo + 1;
              spanSec = Math.min(86400 * 30, spanSec * 3);
            }

            if (ac.signal.aborted) return;
            const newer: Candle[] = [];
            let prevT = newestLoaded;
            for (let i = 0; i < collected.length; i++) {
              const c = collected[i];
              if (c.time > prevT && c.time <= maxRightTs) {
                newer.push(c);
                prevT = c.time;
              }
            }
            if (newer.length === 0) {
              if (reachedEnd) {
                setRealCandlesState((prev) => {
                  if (
                    prev.symbol !== ctx.symbol ||
                    prev.timeframe !== ctx.timeframe ||
                    prev.replayActive !== reqReplayActive ||
                    prev.replayJumpSeq !== reqReplayJumpSeq ||
                    !prev.isHistoricalWindow
                  ) {
                    return prev;
                  }
                  return { ...prev, isHistoricalWindow: false };
                });
              }
              return;
            }

            const lastNewerTime = newer[newer.length - 1].time;
            const nowReachedEnd = reachedEnd || lastNewerTime >= maxRightTs - tfSec * 2;
            const liveLr = chart.timeScale().getVisibleLogicalRange();
            const liveCandles = candlesRef.current;
            const liveFrom = liveLr ? liveLr.from : logicalRange.from;
            const liveSpan = liveLr ? liveLr.to - liveLr.from : logicalRange.to - logicalRange.from;
            const liveOldIdx =
              liveCandles.length > 0
                ? Math.min(liveCandles.length - 1, Math.max(0, Math.round(liveFrom) + 12))
                : 0;
            const liveAnchorTime = liveCandles[liveOldIdx]?.time ?? newestLoaded;
            const liveFirstTime = liveCandles[0]?.time ?? 0;

            setRealCandlesState((prev) => {
              if (
                prev.symbol !== ctx.symbol ||
                prev.timeframe !== ctx.timeframe ||
                prev.replayActive !== reqReplayActive ||
                prev.replayJumpSeq !== reqReplayJumpSeq
              ) {
                return prev;
              }
              const prevLast = prev.candles[prev.candles.length - 1]?.time ?? -Infinity;
              const filteredNewer = newer.filter((c) => c.time > prevLast && c.time <= maxRightTs);
              if (filteredNewer.length === 0) {
                return nowReachedEnd && prev.isHistoricalWindow
                  ? { ...prev, isHistoricalWindow: false }
                  : prev;
              }
              pendingRangeAnchorRef.current = {
                direction: 'right',
                anchorTime: liveAnchorTime,
                oldIdx: liveOldIdx,
                prevFrom: liveFrom,
                visibleSpan: liveSpan,
                prevFirstTime: liveFirstTime,
                prevLastTime: prevLast,
              };
              return {
                ...prev,
                candles: [...prev.candles, ...filteredNewer],
                isHistoricalWindow: nowReachedEnd ? false : prev.isHistoricalWindow,
              };
            });
          } catch {
            if (!ac.signal.aborted) {
              pendingRangeAnchorRef.current = null;
            }
          } finally {
            if (newerFetchAbortRef.current === ac) {
              newerFetchAbortRef.current = null;
              realLoadingNewerRef.current = false;
              setIsLoadingCandles(false);
            }
          }
        };

        void loadNewerChunk();
      }
    };

    chart.timeScale().subscribeVisibleTimeRangeChange(onTimeRangeChange);
    chart.timeScale().subscribeVisibleLogicalRangeChange(onLogicalRangeChange);

      // Unified non-passive capture wheel handler on the chart viewport wrapper:
      // - Shift+Wheel pans horizontally smoothly
      // - Wheel over plot area OR right vertical price scale (ALL panes incl. RSI/MACD,
      //   last-price badge, '+' button) OR drawing overlay glides with silky frame-rate-independent
      //   rAF ease-out interpolation (instant 1:1 for trackpad micro-scrolls)
    const wheelTarget = host.parentElement ?? host;
    const cancelZoomAnim = () => {
      isAnimatingZoomRef.current = false;
      if (zoomAnimRafRef.current != null) {
        cancelAnimationFrame(zoomAnimRafRef.current);
        zoomAnimRafRef.current = null;
      }
      zoomTargetRef.current = null;
    };
    cancelZoomAnimRef.current = cancelZoomAnim;
    const animateZoomTo = (nextFrom: number, nextTo: number, immediate: boolean) => {
      const ts = chart.timeScale();
      if (immediate) {
        cancelZoomAnim();
        isAnimatingZoomRef.current = true;
        ts.setVisibleLogicalRange({ from: nextFrom, to: nextTo });
        isAnimatingZoomRef.current = false;
        redrawOverlayRef.current();
        lastViewportSigRef.current = getViewportTransformSig();
        if (hasPositionOverlaysRef.current) {
          setOverlayVersion((v) => v + 1);
        }
        return;
      }
      zoomTargetRef.current = { from: nextFrom, to: nextTo };
      if (zoomAnimRafRef.current != null) return;
      lastZoomTickRef.current = performance.now();
      const stepZoom = (now: number) => {
        const tgt = zoomTargetRef.current;
        const cur = ts.getVisibleLogicalRange();
        if (!tgt || !cur) {
          isAnimatingZoomRef.current = false;
          zoomAnimRafRef.current = null;
          return;
        }
        const dt = Math.min(0.05, Math.max(0.004, (now - lastZoomTickRef.current) / 1000));
        lastZoomTickRef.current = now;
        // Frame-rate independent exponential smoothing (~100ms settle, silky on 60/120/144Hz!)
        const alpha = 1 - Math.exp(-dt * 24);
        const dFrom = tgt.from - cur.from;
        const dTo = tgt.to - cur.to;
        isAnimatingZoomRef.current = true;
        if (Math.abs(dFrom) < 0.04 && Math.abs(dTo) < 0.04) {
          ts.setVisibleLogicalRange({ from: tgt.from, to: tgt.to });
          isAnimatingZoomRef.current = false;
          zoomTargetRef.current = null;
          zoomAnimRafRef.current = null;
          redrawOverlayRef.current();
          lastViewportSigRef.current = getViewportTransformSig();
          if (hasPositionOverlaysRef.current) {
            setOverlayVersion((v) => v + 1);
          }
          startLiveOverlaySyncRef.current(160);
          return;
        }
        ts.setVisibleLogicalRange({
          from: cur.from + dFrom * alpha,
          to: cur.to + dTo * alpha,
        });
        isAnimatingZoomRef.current = false;
        redrawOverlayRef.current();
        lastViewportSigRef.current = getViewportTransformSig();
        if (hasPositionOverlaysRef.current) {
          setOverlayVersion((v) => v + 1);
        }
        zoomAnimRafRef.current = requestAnimationFrame(stepZoom);
      };
      zoomAnimRafRef.current = requestAnimationFrame(stepZoom);
    };

    const getPaneLayoutMetrics = (forceFresh = false) => {
      const rect = forceFresh || !hostRectCacheRef.current ? host.getBoundingClientRect() : hostRectCacheRef.current;
      hostRectCacheRef.current = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
      let rightAxisW = lastAxisWidthRef.current;
      if (!(rightAxisW > 20)) {
        try {
          rightAxisW = chart.priceScale('right').width();
          if (rightAxisW > 20) lastAxisWidthRef.current = Math.round(rightAxisW);
        } catch {
          rightAxisW = 68;
        }
      }
      let timeAxisH = 28;
      try {
        const th = chart.timeScale().height();
        if (th > 10) timeAxisH = th;
      } catch {
        timeAxisH = 28;
      }
      const plotW = Math.max(40, rect.width - Math.max(40, rightAxisW));
      const totalPlotH = Math.max(40, rect.height - timeAxisH);
      let pane0H = totalPlotH;
      try {
        const p0 = chart.paneSize(0);
        if (p0 && p0.height > 20) {
          pane0H = Math.min(totalPlotH, p0.height);
        }
      } catch {
        pane0H = totalPlotH;
      }
      return { rect, rightAxisW, timeAxisH, plotW, totalPlotH, pane0H };
    };

    const syncStoreAutoScale = (nextAuto: boolean) => {
      const st = useTradingStore.getState();
      const curPane = st.panes.find((p) => p.id === pane.id);
      if (curPane && curPane.autoScale !== nextAuto) {
        st.setPaneAutoScale(pane.id, nextAuto);
      }
    };

    const zoomPriceScaleByFactor = (
      factor: number,
      baseRange?: { from: number; to: number } | null
    ): boolean => {
      const ps = chart.priceScale('right');
      const opts = ps.options();
      if (opts.mode !== PriceScaleMode.Normal && opts.mode !== PriceScaleMode.Logarithmic) {
        return false;
      }
      const curRange = baseRange ?? ps.getVisibleRange();
      if (!curRange) return false;
      const isLogScale = opts.mode === PriceScaleMode.Logarithmic;
      const next = scalePriceRange(curRange, factor, 1e-6, isLogScale);
      if (!next) return false;
      ps.setVisibleRange(next);
      ps.applyOptions({ autoScale: false });
      syncStoreAutoScale(false);
      redrawOverlayRef.current();
      lastViewportSigRef.current = getViewportTransformSig();
      if (hasPositionOverlaysRef.current) {
        setOverlayVersion((v) => v + 1);
      }
      startLiveOverlaySyncRef.current(180);
      return true;
    };

    const resetPriceScaleAuto = () => {
      const ps = chart.priceScale('right');
      ps.setAutoScale(true);
      ps.applyOptions({ autoScale: true });
      syncStoreAutoScale(true);
      redrawOverlayRef.current();
      lastViewportSigRef.current = getViewportTransformSig();
      if (hasPositionOverlaysRef.current) {
        setOverlayVersion((v) => v + 1);
      }
      startLiveOverlaySyncRef.current(260);
    };

    const onWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-chart-popover="true"]')) return;

      const freshRect = host.getBoundingClientRect();
      hostRectCacheRef.current = {
        left: freshRect.left,
        top: freshRect.top,
        width: freshRect.width,
        height: freshRect.height,
      };

      const ts = chart.timeScale();
      const liveRange = ts.getVisibleLogicalRange();
      const rawDeltaY =
        e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      const rawDeltaX =
        e.deltaMode === 1 ? e.deltaX * 40 : e.deltaMode === 2 ? e.deltaX * 400 : e.deltaX;

      if (e.shiftKey && Math.abs(rawDeltaY) > Math.abs(rawDeltaX)) {
        if (!liveRange) return;
        e.preventDefault();
        e.stopPropagation();
        pendingQuickRangeRef.current = null;
        setActiveRangePreset(null);
        const base = zoomTargetRef.current ?? liveRange;
        const barSpacing = Math.max(2, ts.options().barSpacing || 8);
        const deltaBars = (rawDeltaY / barSpacing) * 0.65;
        animateZoomTo(base.from + deltaBars, base.to + deltaBars, Math.abs(rawDeltaY) < 30);
        return;
      }

      if (liveRange && Math.abs(rawDeltaY) > 0 && Math.abs(rawDeltaY) >= Math.abs(rawDeltaX)) {
        const { rect, plotW, totalPlotH, pane0H } = getPaneLayoutMetrics(true);
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;

        const isOverTimeAxis = y >= totalPlotH && x >= 0 && x < plotW;
        const isOverRightPriceScale = x >= plotW - 4 && x <= rect.width + 2 && y >= 0 && y < totalPlotH;
        const isOverPlot = x >= 0 && x < plotW - 4 && y >= 0 && y < totalPlotH;

        if (isOverRightPriceScale) {
          const mode = chart.priceScale('right').options().mode;
          if (y < pane0H && (mode === PriceScaleMode.Normal || mode === PriceScaleMode.Logarithmic)) {
            e.preventDefault();
            e.stopPropagation();
            const clampedDelta = Math.sign(rawDeltaY) * Math.min(Math.abs(rawDeltaY), 160);
            // Wheel over the vertical right price scale zooms PRICE vertically (wheel up = taller candles, wheel down = shorter)
            const priceFactor = Math.pow(1.0022, clampedDelta);
            zoomPriceScaleByFactor(priceFactor);
          }
          // Otherwise let LWC natively handle Percentage mode and indicator sub-pane price scales
          return;
        }

        if (isOverPlot || isOverTimeAxis) {
          e.preventDefault();
          e.stopPropagation();
          pendingQuickRangeRef.current = null;
          setActiveRangePreset(null);
          const clampedDelta = Math.sign(rawDeltaY) * Math.min(Math.abs(rawDeltaY), 160);

          const base = zoomTargetRef.current ?? liveRange;
          const curSpan = base.to - base.from;
          if (!(curSpan > 0) || !Number.isFinite(curSpan)) return;
          const zoomFactor = Math.pow(1.0018, clampedDelta);
          const nextSpan = Math.max(5, Math.min(4000, curSpan * zoomFactor));
          const isTrackpad = Math.abs(rawDeltaY) < 30;
          const clampedX = Math.max(0, Math.min(plotW, x));
          const anchor = ts.coordinateToLogical(clampedX) ?? (base.from + base.to) / 2;
          const ratio = nextSpan / curSpan;
          animateZoomTo(
            anchor - (anchor - base.from) * ratio,
            anchor + (base.to - anchor) * ratio,
            isTrackpad
          );
          return;
        }
      }

      startLiveOverlaySyncRef.current(500);
    };
    wheelTarget.addEventListener('wheel', onWheel, { passive: false, capture: true });

    // Unified PC-first + Mobile Vertical Price-Axis Drag, Double-Click Reset, Anti-Drift Pan, & 2-Finger Pinch (Vertical + Horizontal)
    let priceAxisDrag: {
      pointerId: number;
      startY: number;
      startRange: { from: number; to: number };
      moved: boolean;
    } | null = null;
    let lastAxisTapTime = 0;
    let lastAxisTapY = 0;

    let mousePanGuard: {
      active: boolean;
      startX: number;
      startY: number;
      unlockedVertical: boolean;
      lockedPriceRange: { from: number; to: number };
    } | null = null;

    let pinchState: {
      active: boolean;
      axis: 'vertical' | 'horizontal' | null;
      initDx: number;
      initDy: number;
      initTimeRange: { from: number; to: number } | null;
      initPriceRange: { from: number; to: number } | null;
      anchorLogical: number | null;
      canScalePrice: boolean;
    } = {
      active: false,
      axis: null,
      initDx: 0,
      initDy: 0,
      initTimeRange: null,
      initPriceRange: null,
      anchorLogical: null,
      canScalePrice: true,
    };
    let pinchCooldown = false;

    let touchPanLock: {
      active: boolean;
      touchId: number;
      startX: number;
      startY: number;
      axis: 'horizontal' | 'vertical' | null;
      lockedPriceRange: { from: number; to: number } | null;
    } = {
      active: false,
      touchId: -1,
      startX: 0,
      startY: 0,
      axis: null,
      lockedPriceRange: null,
    };

    const endPriceAxisDrag = () => {
      if (!priceAxisDrag) return;
      priceAxisDrag = null;
      document.body.style.cursor = '';
      window.removeEventListener('pointermove', onPriceAxisPointerMove);
      window.removeEventListener('pointerup', onPriceAxisPointerUp);
      window.removeEventListener('pointercancel', onPriceAxisPointerUp);
      startLiveOverlaySyncRef.current(260);
    };

    const onPriceAxisPointerMove = (ev: PointerEvent) => {
      if (!priceAxisDrag || ev.pointerId !== priceAxisDrag.pointerId) return;
      const dy = ev.clientY - priceAxisDrag.startY;
      if (Math.abs(dy) >= 2) {
        priceAxisDrag.moved = true;
        // Exponential TradingView-style vertical drag: drag UP -> taller candles, drag DOWN -> shorter candles
        const factor = Math.exp(dy * 0.0065);
        zoomPriceScaleByFactor(factor, priceAxisDrag.startRange);
      }
    };

    const onPriceAxisPointerUp = (ev: PointerEvent) => {
      if (!priceAxisDrag || ev.pointerId !== priceAxisDrag.pointerId) return;
      endPriceAxisDrag();
    };

    const onViewportPointerDownPriceAxis = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.pointerType === 'touch' && !e.isPrimary) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, input, select, a, [data-chart-popover="true"]')) return;

      const { rect, plotW, pane0H } = getPaneLayoutMetrics(true);
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const isOverMainPriceAxis = x >= plotW - 4 && x <= rect.width + 2 && y >= 0 && y < pane0H;

      if (isOverMainPriceAxis) {
        cancelZoomAnim();
        const ps = chart.priceScale('right');
        const mode = ps.options().mode;

        // Double-click / double-tap on right price scale resets auto-scale cleanly
        const now = performance.now();
        if (now - lastAxisTapTime < 340 && Math.abs(y - lastAxisTapY) < 24) {
          lastAxisTapTime = 0;
          e.preventDefault();
          e.stopPropagation();
          resetPriceScaleAuto();
          return;
        }
        lastAxisTapTime = now;
        lastAxisTapY = y;

        if (mode === PriceScaleMode.Normal || mode === PriceScaleMode.Logarithmic) {
          const startRange = ps.getVisibleRange();
          if (startRange) {
            e.preventDefault();
            e.stopPropagation();
            setActivePaneId(pane.id);
            setContextMenu(null);
            setAxisMenu(null);
            setQuickQtyOpen(false);
            priceAxisDrag = {
              pointerId: e.pointerId,
              startY: e.clientY,
              startRange,
              moved: false,
            };
            document.body.style.cursor = 'ns-resize';
            window.addEventListener('pointermove', onPriceAxisPointerMove);
            window.addEventListener('pointerup', onPriceAxisPointerUp);
            window.addEventListener('pointercancel', onPriceAxisPointerUp);
          }
        }
        return;
      }

      // PC mouse horizontal pan anti-drift guard when autoScale is manually off
      if (e.pointerType === 'mouse' && x >= 0 && x < plotW - 4 && y >= 0 && y < pane0H) {
        const ps = chart.priceScale('right');
        const opts = ps.options();
        if (!opts.autoScale && opts.mode === PriceScaleMode.Normal) {
          const lockedRange = ps.getVisibleRange();
          if (lockedRange) {
            mousePanGuard = {
              active: true,
              startX: e.clientX,
              startY: e.clientY,
              unlockedVertical: false,
              lockedPriceRange: lockedRange,
            };
          }
        }
      }
    };

    const onViewportMouseDownBlock = (e: MouseEvent) => {
      if (priceAxisDrag) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    const onWinMouseMoveGuard = (e: MouseEvent) => {
      if (!mousePanGuard?.active) return;
      if ((e.buttons & 1) === 0) {
        mousePanGuard = null;
        return;
      }
      if (!mousePanGuard.unlockedVertical) {
        const absDx = Math.abs(e.clientX - mousePanGuard.startX);
        const absDy = Math.abs(e.clientY - mousePanGuard.startY);
        // Keep vertical scale steady during horizontal mouse pans; unlock full 2D pan on deliberate vertical drag
        if (absDy >= 14 && absDy > absDx * 0.6) {
          mousePanGuard.unlockedVertical = true;
        } else {
          const ps = chart.priceScale('right');
          ps.setVisibleRange(mousePanGuard.lockedPriceRange);
          ps.applyOptions({ autoScale: false });
        }
      }
    };

    const onWinMouseUpGuard = () => {
      mousePanGuard = null;
      // Sync Zustand autoScale if user used LWC's native price-axis drag (e.g. in Log mode)
      const ps = chart.priceScale('right');
      syncStoreAutoScale(Boolean(ps.options().autoScale));
    };

    const activeHostPointerIds = new Set<number>();
    let pinchCooldownTimer: number | null = null;

    const clearPinchCooldown = () => {
      pinchCooldown = false;
      if (pinchCooldownTimer != null) {
        window.clearTimeout(pinchCooldownTimer);
        pinchCooldownTimer = null;
      }
    };

    const resetAllTouchAndPointerLocks = () => {
      endPriceAxisDrag();
      mousePanGuard = null;
      pinchState.active = false;
      pinchState.axis = null;
      pinchState.initTimeRange = null;
      pinchState.initPriceRange = null;
      clearPinchCooldown();
      touchPanLock.active = false;
      touchPanLock.axis = null;
      touchPanLock.lockedPriceRange = null;
      activeHostPointerIds.clear();
      activePointersCountRef.current = 0;
      activeTouchIdsRef.current.clear();
      isCursorDraggingRef.current = false;
      if (dragStateRef.current) {
        dragStateRef.current = null;
      }
      if (activeDragCleanupRef.current) {
        activeDragCleanupRef.current();
        activeDragCleanupRef.current = null;
      }
    };

    const onViewportTouchStart = (e: TouchEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, input, select, a, [data-chart-popover="true"]')) return;

      const { rect, plotW, pane0H } = getPaneLayoutMetrics(true);

      if (e.touches.length >= 2) {
        // Release any stale single-finger price-axis drag so 2-finger pinch always works cleanly
        if (priceAxisDrag) {
          endPriceAxisDrag();
        }
        cancelZoomAnim();
        touchPanLock.active = false;
        clearPinchCooldown();
        if (dragStateRef.current) {
          dragStateRef.current = null;
          isCursorDraggingRef.current = false;
        }
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const initDx = Math.abs(t1.clientX - t0.clientX);
        const initDy = Math.abs(t1.clientY - t0.clientY);
        const midX = (t0.clientX + t1.clientX) / 2 - rect.left;
        const ts = chart.timeScale();
        const ps = chart.priceScale('right');
        const canScalePrice = ps.options().mode === PriceScaleMode.Normal;
        pinchState = {
          active: true,
          axis: null,
          initDx,
          initDy,
          initTimeRange: ts.getVisibleLogicalRange(),
          initPriceRange: canScalePrice ? ps.getVisibleRange() : null,
          anchorLogical: ts.coordinateToLogical(Math.max(0, Math.min(plotW, midX))),
          canScalePrice,
        };
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      // Self-heal any stale pinch/cooldown state whenever a fresh single-finger touch begins
      if (e.touches.length === 1) {
        if (pinchState.active) {
          pinchState.active = false;
          pinchState.axis = null;
        }
        clearPinchCooldown();

        const t = e.touches[0];
        const x = t.clientX - rect.left;
        const y = t.clientY - rect.top;
        const isOverPriceAxis = x >= plotW - 4 && x <= rect.width + 2 && y >= 0 && y < pane0H;

        if (priceAxisDrag) {
          if (isOverPriceAxis) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          // Touch started outside price axis -> release any orphaned price-axis drag immediately
          endPriceAxisDrag();
        }

        if (x >= 0 && x < plotW - 4 && y >= 0 && y < pane0H) {
          const ps = chart.priceScale('right');
          const opts = ps.options();
          if (!opts.autoScale && opts.mode === PriceScaleMode.Normal) {
            touchPanLock = {
              active: true,
              touchId: t.identifier,
              startX: t.clientX,
              startY: t.clientY,
              axis: null,
              lockedPriceRange: ps.getVisibleRange(),
            };
          }
        }
      }
    };

    const onViewportTouchMove = (e: TouchEvent) => {
      if (priceAxisDrag) {
        if (e.touches.length === 0) {
          endPriceAxisDrag();
        } else {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
      }
      if (pinchCooldown && !pinchState.active) {
        if (e.touches.length === 0) {
          clearPinchCooldown();
        } else {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
      }
      if (pinchState.active) {
        if (e.touches.length < 2) {
          // Never leave pinchState stuck blocking single-finger touches if a touchend was dropped
          pinchState.active = false;
          pinchState.axis = null;
          clearPinchCooldown();
          return;
        }
        e.preventDefault();
        e.stopPropagation();

        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const curDx = Math.abs(t1.clientX - t0.clientX);
        const curDy = Math.abs(t1.clientY - t0.clientY);

        if (pinchState.axis === null) {
          const classified = classifyPinchAxis(pinchState.initDx, pinchState.initDy, curDx, curDy);
          if (classified === 'vertical' && !pinchState.canScalePrice) {
            pinchState.axis = 'horizontal';
          } else if (classified != null) {
            pinchState.axis = classified;
          }
        }

        if (pinchState.axis === 'vertical' && pinchState.initPriceRange) {
          const baseY = Math.max(40, pinchState.initDy);
          const curY = Math.max(12, curDy);
          const factor = baseY / curY;
          zoomPriceScaleByFactor(factor, pinchState.initPriceRange);
        } else if (pinchState.axis === 'horizontal' && pinchState.initTimeRange) {
          const baseX = Math.max(40, pinchState.initDx);
          const curX = Math.max(12, curDx);
          const ratio = baseX / curX;
          const initSpan = pinchState.initTimeRange.to - pinchState.initTimeRange.from;
          const nextSpan = Math.max(5, Math.min(4000, initSpan * ratio));
          const effRatio = initSpan > 0 ? nextSpan / initSpan : 1;
          const anchor =
            pinchState.anchorLogical ??
            (pinchState.initTimeRange.from + pinchState.initTimeRange.to) / 2;
          chart.timeScale().setVisibleLogicalRange({
            from: anchor - (anchor - pinchState.initTimeRange.from) * effRatio,
            to: anchor + (pinchState.initTimeRange.to - anchor) * effRatio,
          });
          redrawOverlayRef.current();
          lastViewportSigRef.current = getViewportTransformSig();
          if (hasPositionOverlaysRef.current) {
            setOverlayVersion((v) => v + 1);
          }
          startLiveOverlaySyncRef.current(160);
        }
        return;
      }

      if (touchPanLock.active && e.touches.length === 1) {
        let touch: Touch | null = null;
        for (let i = 0; i < e.touches.length; i++) {
          if (e.touches[i].identifier === touchPanLock.touchId) {
            touch = e.touches[i];
            break;
          }
        }
        if (touch && touchPanLock.axis === null) {
          touchPanLock.axis = classifyTouchPanAxis(
            touch.clientX - touchPanLock.startX,
            touch.clientY - touchPanLock.startY
          );
        }
      }
    };

    // Bubble-phase listener on window runs AFTER LWC's documentElement touchmove handler and BEFORE paint,
    // pinning the vertical price scale during horizontal mobile swipes so there is zero vertical drift.
    const onWinTouchMoveBubble = () => {
      if (
        touchPanLock.active &&
        touchPanLock.lockedPriceRange &&
        !pinchState.active &&
        touchPanLock.axis !== 'vertical'
      ) {
        const ps = chart.priceScale('right');
        ps.setVisibleRange(touchPanLock.lockedPriceRange);
        ps.applyOptions({ autoScale: false });
      }
    };

    const onViewportTouchEnd = (e: TouchEvent) => {
      if (pinchState.active && e.touches.length < 2) {
        pinchState.active = false;
        pinchState.axis = null;
        if (e.touches.length > 0) {
          pinchCooldown = true;
          if (pinchCooldownTimer != null) window.clearTimeout(pinchCooldownTimer);
          // Safety auto-clear so a dropped final touchend can NEVER freeze the chart
          pinchCooldownTimer = window.setTimeout(() => {
            pinchCooldownTimer = null;
            pinchCooldown = false;
          }, 260);
        } else {
          clearPinchCooldown();
        }
      }
      if (e.touches.length === 0) {
        endPriceAxisDrag();
        clearPinchCooldown();
        touchPanLock.active = false;
        touchPanLock.axis = null;
        touchPanLock.lockedPriceRange = null;
        activeTouchIdsRef.current.clear();
        activeHostPointerIds.clear();
        activePointersCountRef.current = 0;
        const ps = chart.priceScale('right');
        syncStoreAutoScale(Boolean(ps.options().autoScale));
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        resetAllTouchAndPointerLocks();
      }
    };

    wheelTarget.addEventListener('pointerdown', onViewportPointerDownPriceAxis, { capture: true });
    wheelTarget.addEventListener('mousedown', onViewportMouseDownBlock, { capture: true });
    wheelTarget.addEventListener('touchstart', onViewportTouchStart, { capture: true, passive: false });
    wheelTarget.addEventListener('touchmove', onViewportTouchMove, { capture: true, passive: false });
    wheelTarget.addEventListener('touchend', onViewportTouchEnd, { capture: true, passive: true });
    wheelTarget.addEventListener('touchcancel', onViewportTouchEnd, { capture: true, passive: true });
    window.addEventListener('touchend', onViewportTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onViewportTouchEnd, { passive: true });
    window.addEventListener('mousemove', onWinMouseMoveGuard, { passive: true });
    window.addEventListener('mouseup', onWinMouseUpGuard, { passive: true });
    window.addEventListener('touchmove', onWinTouchMoveBubble, { passive: true });
    window.addEventListener('blur', resetAllTouchAndPointerLocks);
    document.addEventListener('visibilitychange', onVisibilityChange);

    // Real-time 60fps overlay sync during price-axis drags, time-axis drags, pinch zoom & double-click resets
    const onHostPointerDown = (e: PointerEvent) => {
      cancelZoomAnim();
      activeHostPointerIds.add(e.pointerId);
      activePointersCountRef.current = activeHostPointerIds.size;
      startLiveOverlaySyncRef.current(600);
    };
    const onHostPointerMove = (e: PointerEvent) => {
      if (activePointersCountRef.current > 0 || e.buttons !== 0) {
        startLiveOverlaySyncRef.current(450);
      }
    };
    const onHostPointerUp = (e: PointerEvent) => {
      activeHostPointerIds.delete(e.pointerId);
      if (e.pointerType === 'mouse' && e.buttons === 0) {
        activeHostPointerIds.clear();
      }
      activePointersCountRef.current = activeHostPointerIds.size;
      startLiveOverlaySyncRef.current(550);
    };
    const onHostTouch = (e: TouchEvent) => {
      if (e.touches.length === 0) {
        activeHostPointerIds.clear();
      }
      activePointersCountRef.current = e.touches.length;
      startLiveOverlaySyncRef.current(550);
    };
    const onHostDblClick = () => {
      requestAnimationFrame(() => {
        if (chartApiRef.current !== chart) return;
        const ps = chart.priceScale('right');
        syncStoreAutoScale(Boolean(ps.options().autoScale));
      });
      startLiveOverlaySyncRef.current(500);
    };

    host.addEventListener('pointerdown', onHostPointerDown, { capture: true, passive: true });
    window.addEventListener('pointermove', onHostPointerMove, { passive: true });
    window.addEventListener('pointerup', onHostPointerUp, { passive: true });
    window.addEventListener('pointercancel', onHostPointerUp, { passive: true });
    host.addEventListener('touchstart', onHostTouch, { capture: true, passive: true });
    host.addEventListener('touchmove', onHostTouch, { capture: true, passive: true });
    host.addEventListener('touchend', onHostTouch, { capture: true, passive: true });
    host.addEventListener('touchcancel', onHostTouch, { capture: true, passive: true });
    host.addEventListener('dblclick', onHostDblClick, { capture: true, passive: true });

    const hideAxisPlusBtn = (force = false) => {
      if (!force && isOverAxisPlusBtnRef.current) return;
      const btn = axisPlusBtnRef.current;
      if (btn && btn.style.opacity !== '0') {
        btn.style.opacity = '0';
        btn.style.pointerEvents = 'none';
      }
    };

    const setText = (el: HTMLSpanElement | null, val: string) => {
      if (!el) return;
      const first = el.firstChild;
      if (first && first.nodeType === 3) {
        if (first.nodeValue !== val) first.nodeValue = val;
      } else {
        el.textContent = val;
      }
    };

    const writeLegendDom = (candle: Candle | null, prevCloseOverride: number | null) => {
      const meta = legendMetaRef.current;
      const target = candle ?? meta.lastCandle;
      if (!target) return;
      const baseClose = prevCloseOverride ?? (target === meta.lastCandle ? meta.prevCandle?.close : null) ?? target.open;
      const chg = target.close - baseClose;
      const chgPct = baseClose > 0 ? (chg / baseClose) * 100 : 0;
      const isBull = target.close >= target.open;
      const isUp = chg >= 0;
      const chgDecimals = meta.decimals > 2 ? Math.min(5, meta.decimals) : 2;
      setText(legendORef.current, formatPrice(target.open, meta.symbol, meta.invertJpyUsd));
      setText(legendHRef.current, formatPrice(target.high, meta.symbol, meta.invertJpyUsd));
      setText(legendLRef.current, formatPrice(target.low, meta.symbol, meta.invertJpyUsd));
      setText(legendCRef.current, formatPrice(target.close, meta.symbol, meta.invertJpyUsd));
      setText(
        legendChgRef.current,
        `${isUp ? '+' : ''}${chg.toFixed(chgDecimals)} (${isUp ? '+' : ''}${chgPct.toFixed(2)}%)`
      );
      const barColor = isBull ? meta.bullColor : meta.bearColor;
      const chgColor = isUp ? meta.bullColor : meta.bearColor;
      if (legendORef.current && legendORef.current.style.color !== barColor) legendORef.current.style.color = barColor;
      if (legendHRef.current && legendHRef.current.style.color !== barColor) legendHRef.current.style.color = barColor;
      if (legendLRef.current && legendLRef.current.style.color !== barColor) legendLRef.current.style.color = barColor;
      if (legendCRef.current && legendCRef.current.style.color !== barColor) legendCRef.current.style.color = barColor;
      if (legendVolRef.current && legendVolRef.current.style.color !== barColor) legendVolRef.current.style.color = barColor;
      if (legendChgRef.current && legendChgRef.current.style.color !== chgColor) legendChgRef.current.style.color = chgColor;
      if (legendVolWrapRef.current && legendVolRef.current) {
        if (target.volume > 0) {
          if (legendVolWrapRef.current.style.display === 'none') {
            legendVolWrapRef.current.style.display = '';
          }
          setText(
            legendVolRef.current,
            target.volume >= 1000
              ? `${(target.volume / 1000).toFixed(2)}K`
              : Number(target.volume.toFixed(2)).toLocaleString()
          );
        } else if (legendVolWrapRef.current.style.display !== 'none') {
          legendVolWrapRef.current.style.display = 'none';
        }
      }
    };

    const flushHoveredCandle = () => {
      hoverLegendRafRef.current = null;
      const pending = pendingHoveredCandleRef.current;
      const next = pending?.candle ?? null;
      const nextTime = next ? next.time : null;
      const nextClose = next ? next.close : null;
      if (lastHoveredTimeRef.current === nextTime && lastHoveredCloseRef.current === nextClose) {
        return;
      }
      lastHoveredTimeRef.current = nextTime;
      lastHoveredCloseRef.current = nextClose;
      writeLegendDom(next, pending?.prevClose ?? null);
    };

    chart.subscribeCrosshairMove((param) => {
      const store = useTradingStore.getState();
      if (store.replayPickingBar) {
        const plotW = Math.max(80, host.clientWidth - lastAxisWidthRef.current);
        const plotH = Math.max(80, host.clientHeight - 28);
        if (param.point && param.point.x >= 0 && param.point.x <= plotW && param.point.y >= 0 && param.point.y <= plotH) {
          // Snap scissor guide cleanly to the hovered candle's exact x-coordinate when available
          const snappedX =
            typeof param.time === 'number'
              ? chart.timeScale().timeToCoordinate(param.time as Time)
              : null;
          replayHoverXRef.current =
            snappedX != null && Number.isFinite(snappedX)
              ? Math.max(0, Math.min(plotW, snappedX))
              : param.point.x;
        } else {
          replayHoverXRef.current = null;
        }
        scheduleOverlayRedrawRef.current();
      }
      // Update floating price-axis '+' button directly via compositor-only GPU transform (ZERO React re-renders, ZERO layouts!)
      let pane0H = Math.max(80, overlaySizeRef.current.height - 28);
      try {
        const p0 = chart.paneSize(0);
        if (p0 && p0.height > 20) pane0H = p0.height;
      } catch {
        // fallback to overlaySizeRef
      }
      if (param.point && mainSeriesRef.current && param.point.y > 16 && param.point.y < pane0H - 8) {
        const hoverPx = mainSeriesRef.current.coordinateToPrice(param.point.y);
        if (hoverPx != null && Number.isFinite(hoverPx)) {
          axisHoverRef.current = { y: param.point.y, price: hoverPx };
          const btn = axisPlusBtnRef.current;
          if (btn) {
            const nextY = Math.max(24, Math.min(Math.max(24, pane0H - 28), Math.round(param.point.y - 10)));
            if (nextY !== lastPlusYRef.current) {
              lastPlusYRef.current = nextY;
              btn.style.transform = `translate3d(0, ${nextY}px, 0)`;
            }
            if (btn.style.opacity !== '1') {
              btn.style.opacity = '1';
              btn.style.pointerEvents = 'auto';
            }
          }
        } else {
          hideAxisPlusBtn();
        }
      } else {
        hideAxisPlusBtn();
      }

      if (isSyncingCrosshairRef.current) {
        return;
      }

      const needsGlobalCrosshair =
        (store.syncCrosshair && store.layoutMode !== '1') ||
        (store.rightSidebarOpen && store.rightSidebarTab === 'data_window');

      if (!param.time || typeof param.time !== 'number') {
        pendingHoveredCandleRef.current = { candle: null, prevClose: null };
        if (hoverLegendRafRef.current == null) {
          hoverLegendRafRef.current = requestAnimationFrame(flushHoveredCandle);
        }
        if (needsGlobalCrosshair) {
          setCrosshair({ time: null, price: null, candle: null, sourcePaneId: pane.id });
        }
        return;
      }

      const list = candlesRef.current;
      const idx = findCandleIndexByTime(list, param.time);
      const match = idx >= 0 ? list[idx] : null;
      const prevClose = idx > 0 ? list[idx - 1].close : match?.open ?? null;
      pendingHoveredCandleRef.current = { candle: match, prevClose };
      if (hoverLegendRafRef.current == null) {
        hoverLegendRafRef.current = requestAnimationFrame(flushHoveredCandle);
      }
      if (needsGlobalCrosshair) {
        const price =
          param.point && mainSeriesRef.current ? mainSeriesRef.current.coordinateToPrice(param.point.y) : null;
        setCrosshair({
          time: store.syncCrosshair ? param.time : null,
          price: store.syncCrosshair ? price : null,
          candle: match,
          sourcePaneId: pane.id,
        });
      }
    });

    // Native non-blocking click handler for Bar Replay Scissor Picker (preserves full pan/zoom/pinch!)
    chart.subscribeClick((param) => {
      const store = useTradingStore.getState();
      if (!store.replayPickingBar) return;
      const list = candlesRef.current;
      if (list.length === 0 || !param.point) return;

      // Ignore clicks on the right price axis or bottom time axis
      const plotW = Math.max(80, host.clientWidth - lastAxisWidthRef.current);
      const plotH = Math.max(80, host.clientHeight - 28);
      if (param.point.x < 0 || param.point.x > plotW || param.point.y < 0 || param.point.y > plotH) {
        return;
      }

      // Guard against accidental scissor cut after panning/dragging the chart
      const down = scissorPointerDownRef.current;
      scissorPointerDownRef.current = null;
      if (down && param.sourceEvent) {
        const dx = (param.sourceEvent.clientX ?? down.x) - down.x;
        const dy = (param.sourceEvent.clientY ?? down.y) - down.y;
        if (Math.hypot(dx, dy) >= 6) return;
      }

      let clickedTime: number | null = typeof param.time === 'number' ? param.time : null;
      if (clickedTime == null) {
        const logical = chart.timeScale().coordinateToLogical(param.point.x);
        if (logical != null) {
          const clampedIdx = Math.max(0, Math.min(list.length - 1, Math.round(logical)));
          clickedTime = list[clampedIdx]?.time ?? null;
        }
      }
      if (clickedTime != null) {
        replayHoverXRef.current = null;
        void store.startReplayAtTimestamp(clickedTime, {
          alignToCandleEnd: true,
          preserveViewport: true,
        });
        scheduleOverlayRedrawRef.current(true);
      }
    });

    const syncCachedRectAndAxis = () => {
      const r = host.getBoundingClientRect();
      hostRectCacheRef.current = { left: r.left, top: r.top, width: r.width, height: r.height };
      let aw = 68;
      try {
        aw = Math.max(54, Math.round(chart.priceScale('right').width() || 68));
      } catch {
        aw = 68;
      }
      if (aw !== lastAxisWidthRef.current) {
        lastAxisWidthRef.current = aw;
        if (axisPlusBtnRef.current) {
          axisPlusBtnRef.current.style.right = `${aw + 4}px`;
        }
      }
      let nextPane0H = Math.max(80, Math.round(r.height - 28));
      let nextPlotW = Math.max(80, Math.round(r.width - aw));
      try {
        const p0 = chart.paneSize(0);
        if (p0 && p0.height > 20) nextPane0H = Math.round(p0.height);
        if (p0 && p0.width > 40) nextPlotW = Math.round(p0.width);
      } catch {
        // fallback to client dimensions
      }
      setPaneLayout((prev) =>
        prev.pane0Height === nextPane0H &&
        prev.plotWidth === nextPlotW &&
        prev.rightAxisWidth === aw
          ? prev
          : { pane0Height: nextPane0H, plotWidth: nextPlotW, rightAxisWidth: aw }
      );
    };
    syncPaneLayoutRef.current = syncCachedRectAndAxis;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          overlaySizeRef.current = { width, height };
          chart.applyOptions({ width, height });
          syncCachedRectAndAxis();
          scheduleOverlayRedrawRef.current(true);
        }
      }
    });
    const onWinResizeOrScroll = () => {
      hostRectCacheRef.current = null;
    };
    window.addEventListener('resize', onWinResizeOrScroll, { passive: true });
    window.addEventListener('scroll', onWinResizeOrScroll, { passive: true, capture: true });
    ro.observe(host);

    return () => {
      resetAllTouchAndPointerLocks();
      window.removeEventListener('resize', onWinResizeOrScroll);
      window.removeEventListener('scroll', onWinResizeOrScroll, true);
      wheelTarget.removeEventListener('wheel', onWheel, true);
      wheelTarget.removeEventListener('pointerdown', onViewportPointerDownPriceAxis, true);
      wheelTarget.removeEventListener('mousedown', onViewportMouseDownBlock, true);
      wheelTarget.removeEventListener('touchstart', onViewportTouchStart, true);
      wheelTarget.removeEventListener('touchmove', onViewportTouchMove, true);
      wheelTarget.removeEventListener('touchend', onViewportTouchEnd, true);
      wheelTarget.removeEventListener('touchcancel', onViewportTouchEnd, true);
      window.removeEventListener('touchend', onViewportTouchEnd);
      window.removeEventListener('touchcancel', onViewportTouchEnd);
      window.removeEventListener('mousemove', onWinMouseMoveGuard);
      window.removeEventListener('mouseup', onWinMouseUpGuard);
      window.removeEventListener('touchmove', onWinTouchMoveBubble);
      window.removeEventListener('blur', resetAllTouchAndPointerLocks);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      host.removeEventListener('pointerdown', onHostPointerDown, true);
      window.removeEventListener('pointermove', onHostPointerMove);
      window.removeEventListener('pointerup', onHostPointerUp);
      window.removeEventListener('pointercancel', onHostPointerUp);
      host.removeEventListener('touchstart', onHostTouch, true);
      host.removeEventListener('touchmove', onHostTouch, true);
      host.removeEventListener('touchend', onHostTouch, true);
      host.removeEventListener('touchcancel', onHostTouch, true);
      host.removeEventListener('dblclick', onHostDblClick, true);
      activePointersCountRef.current = 0;
      if (overlayRafRef.current != null) {
        cancelAnimationFrame(overlayRafRef.current);
        overlayRafRef.current = null;
      }
      if (hoverLegendRafRef.current != null) {
        cancelAnimationFrame(hoverLegendRafRef.current);
        hoverLegendRafRef.current = null;
      }
      cancelZoomAnim();
      if (liveSyncRafRef.current != null) {
        cancelAnimationFrame(liveSyncRafRef.current);
        liveSyncRafRef.current = null;
      }
      if (olderFetchAbortRef.current) {
        olderFetchAbortRef.current.abort();
        olderFetchAbortRef.current = null;
      }
      if (newerFetchAbortRef.current) {
        newerFetchAbortRef.current.abort();
        newerFetchAbortRef.current = null;
      }
      if (rangeUpdateTimerRef.current != null) {
        window.clearTimeout(rangeUpdateTimerRef.current);
        rangeUpdateTimerRef.current = null;
      }
      if (activeDragCleanupRef.current) {
        activeDragCleanupRef.current();
        activeDragCleanupRef.current = null;
      }
      ro.disconnect();
      chart.remove();
      chartApiRef.current = null;
      mainSeriesRef.current = null;
      markersPluginRef.current = null;
      strategyOverlaySeriesRef.current = [];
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

    const gridMode = chartSettings.gridMode ?? (chartSettings.showGrid ? 'both' : 'none');
    const resolvedGridColor = hexToRgba(chartSettings.gridColor, chartSettings.gridOpacity ?? 1);
    const crosshairStyle =
      chartSettings.crosshairStyle === 'solid'
        ? LineStyle.Solid
        : chartSettings.crosshairStyle === 'dotted'
        ? LineStyle.Dotted
        : LineStyle.Dashed;
    const crosshairColor = chartSettings.crosshairColor ?? '#9598A1';
    const scaleLineColor = chartSettings.scaleLineColor ?? '#2E2E2E';

    const nextRightOffset = chartSettings.rightOffset ?? 12;
    const prevLogicalRange = chart.timeScale().getVisibleLogicalRange();
    const { shouldApplyRightOffset, shouldPreserveLogicalRange } = resolveTimeScaleRightOffsetUpdate({
      nextRightOffset,
      lastAppliedRightOffset: lastAppliedRightOffsetRef.current,
      visibleLogicalRange: prevLogicalRange,
      totalCandles: candlesRef.current.length,
    });

    chart.applyOptions({
      layout: {
        background:
          chartSettings.backgroundType === 'gradient'
            ? {
                type: ColorType.VerticalGradient,
                topColor: chartSettings.backgroundColor,
                bottomColor: chartSettings.backgroundColor2 ?? '#181C27',
              }
            : { type: ColorType.Solid, color: chartSettings.backgroundColor },
        textColor: chartSettings.scaleTextColor ?? '#B2B5BE',
        fontSize: chartSettings.scaleFontSize ?? 12,
      },
      grid: {
        vertLines: {
          visible: gridMode === 'both' || gridMode === 'vert',
          color: gridMode === 'both' || gridMode === 'vert' ? resolvedGridColor : 'transparent',
        },
        horzLines: {
          visible: gridMode === 'both' || gridMode === 'horz',
          color: gridMode === 'both' || gridMode === 'horz' ? resolvedGridColor : 'transparent',
        },
      },
      crosshair: {
        vertLine: { color: crosshairColor, style: crosshairStyle },
        horzLine: { color: crosshairColor, style: crosshairStyle },
      },
      rightPriceScale: {
        mode: scaleMode,
        autoScale: pane.autoScale,
        invertScale: Boolean(pane.invertScale),
        borderColor: scaleLineColor,
        scaleMargins: {
          top: (chartSettings.marginTop ?? 10) / 100,
          bottom: (chartSettings.marginBottom ?? 18) / 100,
        },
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
        borderColor: scaleLineColor,
        ...(shouldApplyRightOffset ? { rightOffset: nextRightOffset } : {}),
        tickMarkFormatter: isBlindMasked
          ? (t: Time) => {
              if (typeof t !== 'number') return '';
              const d = new Date(t * 1000);
              const hh = String(d.getUTCHours()).padStart(2, '0');
              const mm = String(d.getUTCMinutes()).padStart(2, '0');
              return `${hh}:${mm}`;
            }
          : (t: Time, tickMarkType: number) =>
              typeof t === 'number' ? formatTickMarkInTz(t, tickMarkType, chartSettings.timezone) : '',
      },
    });
    if (shouldApplyRightOffset) {
      lastAppliedRightOffsetRef.current = nextRightOffset;
      if (shouldPreserveLogicalRange && prevLogicalRange) {
        isUpdatingRangeRef.current = true;
        try {
          chart.timeScale().setVisibleLogicalRange(prevLogicalRange);
        } catch {
          // ignore if out of bounds
        } finally {
          scheduleRangeUpdateClear(30);
        }
      }
    }
    if (pane.autoScale) {
      try {
        chart.priceScale('right').setAutoScale(true);
      } catch {
        // ignore if unsupported
      }
    }
    requestAnimationFrame(() => redrawOverlayRef.current());
  }, [chartSettings, pane.priceScaleMode, pane.autoScale, pane.invertScale, isBlindMasked, scheduleRangeUpdateClear]);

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
      scheduleRangeUpdateClear(30);
    }
  }, [syncTime, syncedTimeRange, pane.id, scheduleRangeUpdateClear]);

  // 5b. Sync crosshair position across split panes when syncCrosshair is enabled
  useEffect(() => {
    if (!syncCrosshair || layoutMode === '1') return;
    if (crosshair.sourcePaneId === pane.id) return;
    const chart = chartApiRef.current;
    const series = mainSeriesRef.current;
    if (!chart || !series) return;
    if (crosshair.time != null && candlesRef.current.length > 0) {
      const idx = findNearestCandleIndexByTime(candlesRef.current, crosshair.time);
      const snapped = idx >= 0 ? candlesRef.current[idx] : null;
      if (!snapped) return;
      isSyncingCrosshairRef.current = true;
      try {
        chart.setCrosshairPosition(snapped.close, snapped.time as Time, series);
      } catch {
        // ignore if out of range or chart disposed
      } finally {
        isSyncingCrosshairRef.current = false;
      }
    } else if (crosshair.time == null) {
      isSyncingCrosshairRef.current = true;
      try {
        chart.clearCrosshairPosition();
      } catch {
        // ignore
      } finally {
        isSyncingCrosshairRef.current = false;
      }
    }
  }, [syncCrosshair, layoutMode, crosshair.time, crosshair.sourcePaneId, pane.id]);

  // 6. Rebuild main series when chartType, colors, or symbol decimals change
  useEffect(() => {
    const chart = chartApiRef.current;
    if (!chart) return;

    // Preserve exact pan, zoom, and manual price scale when switching chartType (e.g. Candles <-> Line)
    // or editing candle colors on the same symbol & timeframe — never jump back to the start/edge!
    const prevMeta = lastRenderedSeriesMetaRef.current;
    const currentBars = candlesRef.current;
    const activeTf = candlesTimeframeRef.current;
    const isSameDataset =
      prevMeta.series !== null &&
      prevMeta.symbol === pane.symbol &&
      prevMeta.timeframe === activeTf &&
      currentBars.length > 0;

    let savedLogicalRange: { from: number; to: number } | null = null;
    let savedAutoScale = true;
    let savedPriceRange: { from: number; to: number } | null = null;
    if (isSameDataset) {
      const targetRange = zoomTargetRef.current;
      cancelZoomAnimRef.current();
      try {
        savedLogicalRange = targetRange ?? chart.timeScale().getVisibleLogicalRange();
      } catch {
        savedLogicalRange = null;
      }
      try {
        const ps = chart.priceScale('right');
        savedAutoScale = Boolean(ps.options().autoScale);
        if (!savedAutoScale) {
          savedPriceRange = ps.getVisibleRange();
        }
      } catch {
        savedAutoScale = true;
        savedPriceRange = null;
      }
      isUpdatingRangeRef.current = true;
    }

    const restoredRange = isSameDataset
      ? computeChartTypeSwitchRange(savedLogicalRange, lastRenderedCandlesRef.current, currentBars)
      : null;

    if (mainSeriesRef.current) {
      try {
        chart.removeSeries(mainSeriesRef.current);
      } catch {
        // already removed
      }
      mainSeriesRef.current = null;
      markersPluginRef.current = null;
      bidAskLinesRef.current = [];
      lastMarkersSigRef.current = '';
    }

    const priceFormat = {
      type: 'price' as const,
      precision: decimals,
      minMove: Math.pow(10, -decimals),
    };

    const showBody = chartSettings.showBody !== false;
    const showBorders = chartSettings.showBorders !== false;
    const showWicks = chartSettings.showWicks !== false;
    const borderUp = chartSettings.borderBullColor ?? chartSettings.bullColor;
    const borderDown = chartSettings.borderBearColor ?? chartSettings.bearColor;
    const commonSeriesOpts = {
      priceFormat,
      priceLineVisible: chartSettings.showLastPriceLine !== false,
      lastValueVisible: chartSettings.showLastPriceLabel !== false,
    };

    let series: ISeriesApi<SeriesType, Time>;
    if (pane.chartType === 'hollow_candles') {
      series = chart.addSeries(CandlestickSeries, {
        ...commonSeriesOpts,
        upColor: 'transparent',
        downColor: showBody ? chartSettings.bearColor : 'transparent',
        borderVisible: showBorders,
        borderUpColor: borderUp,
        borderDownColor: borderDown,
        wickVisible: showWicks,
        wickUpColor: chartSettings.wickBullColor,
        wickDownColor: chartSettings.wickBearColor,
      });
    } else if (pane.chartType === 'bars') {
      series = chart.addSeries(BarSeries, {
        ...commonSeriesOpts,
        upColor: chartSettings.bullColor,
        downColor: chartSettings.bearColor,
      });
    } else if (pane.chartType === 'line') {
      series = chart.addSeries(LineSeries, {
        ...commonSeriesOpts,
        color: '#2962FF',
        lineWidth: 2,
      });
    } else if (pane.chartType === 'area') {
      series = chart.addSeries(AreaSeries, {
        ...commonSeriesOpts,
        lineColor: '#2962FF',
        topColor: 'rgba(41, 98, 255, 0.28)',
        bottomColor: 'rgba(41, 98, 255, 0.02)',
        lineWidth: 2,
      });
    } else if (pane.chartType === 'baseline') {
      const mid = candlesRef.current[candlesRef.current.length - 1]?.close ?? spec.basePrice;
      series = chart.addSeries(BaselineSeries, {
        ...commonSeriesOpts,
        baseValue: { type: 'price', price: mid },
        topLineColor: chartSettings.bullColor,
        topFillColor1: hexToRgba(chartSettings.bullColor, 0.28),
        topFillColor2: hexToRgba(chartSettings.bullColor, 0.02),
        bottomLineColor: chartSettings.bearColor,
        bottomFillColor1: hexToRgba(chartSettings.bearColor, 0.02),
        bottomFillColor2: hexToRgba(chartSettings.bearColor, 0.28),
      });
    } else {
      series = chart.addSeries(CandlestickSeries, {
        ...commonSeriesOpts,
        upColor: showBody ? chartSettings.bullColor : 'transparent',
        downColor: showBody ? chartSettings.bearColor : 'transparent',
        borderVisible: showBorders,
        borderUpColor: borderUp,
        borderDownColor: borderDown,
        wickVisible: showWicks,
        wickUpColor: chartSettings.wickBullColor,
        wickDownColor: chartSettings.wickBearColor,
      });
    }

    mainSeriesRef.current = series;
    markersPluginRef.current = createSeriesMarkers(series, []);
    // Immediately repopulate the rebuilt series so changing chartType/theme/color NEVER blanks or jumps the chart!
    if (currentBars.length > 0) {
      const isScalar =
        pane.chartType === 'line' || pane.chartType === 'area' || pane.chartType === 'baseline';
      if (isScalar) {
        series.setData(currentBars.map((c) => ({ time: c.time as Time, value: c.close })));
      } else {
        series.setData(
          currentBars.map((c) => ({
            time: c.time as Time,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
          }))
        );
      }
      lastRenderedCandlesRef.current = currentBars;
      lastRenderedSeriesMetaRef.current = {
        series,
        symbol: pane.symbol,
        timeframe: activeTf,
        chartType: pane.chartType,
        len: currentBars.length,
        firstTime: currentBars[0].time,
        lastTime: currentBars[currentBars.length - 1].time,
      };
      if (restoredRange) {
        pendingChartTypeRestoreRef.current = {
          range: restoredRange,
          symbol: pane.symbol,
          timeframe: activeTf,
          chartType: pane.chartType,
          savedAutoScale,
          savedPriceRange,
        };
        try {
          chart.timeScale().setVisibleLogicalRange(restoredRange);
          if (!savedAutoScale && savedPriceRange) {
            const ps = chart.priceScale('right');
            ps.setVisibleRange(savedPriceRange);
            ps.applyOptions({ autoScale: false });
          }
        } catch {
          // ignore if out of bounds
        }
        scheduleRangeUpdateClear(40);
      }
      // Trigger Effect 7 to re-attach Bid/Ask lines & markers
      forceFullSeriesSyncRef.current = true;
    } else {
      lastRenderedSeriesMetaRef.current.series = null;
      if (isSameDataset) {
        scheduleRangeUpdateClear(40);
      }
    }
    scheduleOverlayRedrawRef.current();
  }, [
    pane.chartType,
    pane.symbol,
    decimals,
    chartSettings.bullColor,
    chartSettings.bearColor,
    chartSettings.wickBullColor,
    chartSettings.wickBearColor,
    chartSettings.borderBullColor,
    chartSettings.borderBearColor,
    chartSettings.showBody,
    chartSettings.showBorders,
    chartSettings.showWicks,
    chartSettings.showLastPriceLine,
    chartSettings.showLastPriceLabel,
    spec.basePrice,
  ]);

  // 7. Feed structural candle data, Bid/Ask lines, and trade markers to main series
  useEffect(() => {
    const series = mainSeriesRef.current;
    const chart = chartApiRef.current;
    if (!series || !chart) return;

    const rawAnchor = pendingRangeAnchorRef.current;
    // Only consume a left/right-edge or replay anchor when the expected candles actually arrived!
    const anchor =
      rawAnchor && displayCandles.length > 0
        ? rawAnchor.direction === 'replay'
          ? displayCandles[displayCandles.length - 1].time !== rawAnchor.prevLastTime ||
            displayCandles[0].time !== rawAnchor.prevFirstTime
            ? rawAnchor
            : null
          : rawAnchor.direction === 'right'
          ? displayCandles[displayCandles.length - 1].time > (rawAnchor.prevLastTime ?? Infinity)
            ? rawAnchor
            : null
          : displayCandles[0].time < rawAnchor.prevFirstTime
          ? rawAnchor
          : null
        : null;
    if (anchor) {
      isUpdatingRangeRef.current = true;
    }

    const meta = lastRenderedSeriesMetaRef.current;
    const isTfOrSymbolSwap = meta.symbol !== pane.symbol || meta.timeframe !== activeCandlesTimeframe;
    if (isTfOrSymbolSwap) {
      isUpdatingRangeRef.current = true;
    }
    const isScalarSeries =
      pane.chartType === 'line' || pane.chartType === 'area' || pane.chartType === 'baseline';
    const forceFullSync = forceFullSeriesSyncRef.current;
    forceFullSeriesSyncRef.current = false;

    const isStructuralSwitch =
      meta.series !== series ||
      meta.symbol !== pane.symbol ||
      meta.timeframe !== activeCandlesTimeframe ||
      meta.chartType !== pane.chartType ||
      meta.len === 0;

    if (isStructuralSwitch) {
      // Prevent LWC's synchronous setData range emission from triggering a premature stale-anchor older-chunk fetch
      isUpdatingRangeRef.current = true;
    }

    const canIncrementalUpdate =
      !anchor &&
      !forceFullSync &&
      !isStructuralSwitch &&
      displayCandles.length > 0 &&
      pane.chartType !== 'renko' &&
      displayCandles.length >= meta.len &&
      displayCandles.length <= meta.len + 6 &&
      displayCandles[0].time === meta.firstTime &&
      displayCandles[displayCandles.length - 1].time >= meta.lastTime;

    // Update baseline anchor once real candles load (avoids stale spec.basePrice)
    if (
      pane.chartType === 'baseline' &&
      meta.len === 0 &&
      displayCandles.length > 0
    ) {
      try {
        series.applyOptions({
          baseValue: { type: 'price', price: displayCandles[displayCandles.length - 1].close },
        });
      } catch {
        // ignore if unsupported
      }
    }

    const writeFullSeriesData = () => {
      if (isScalarSeries) {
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
    };

    if (canIncrementalUpdate) {
      // Update only the developing tail candle and any newly appended candle(s) -> 60fps zero-flicker replay!
      // Fall back safely to setData if an out-of-order live/reconciliation tick triggers an LWC assertion.
      const startIdx = Math.max(0, meta.len - 1);
      try {
        for (let i = startIdx; i < displayCandles.length; i++) {
          const c = displayCandles[i];
          if (isScalarSeries) {
            series.update({ time: c.time as Time, value: c.close });
          } else {
            series.update({
              time: c.time as Time,
              open: c.open,
              high: c.high,
              low: c.low,
              close: c.close,
            });
          }
        }
      } catch {
        writeFullSeriesData();
      }
    } else {
      writeFullSeriesData();
    }

    lastRenderedCandlesRef.current = displayCandles;
    lastRenderedSeriesMetaRef.current = {
      series,
      symbol: pane.symbol,
      timeframe: activeCandlesTimeframe,
      chartType: pane.chartType,
      len: displayCandles.length,
      firstTime: displayCandles[0]?.time ?? 0,
      lastTime: displayCandles[displayCandles.length - 1]?.time ?? 0,
    };

    // Restore exact screen coordinate immediately after prepending historical chunks, scissor cut/uncover, or chartType switch (zero viewport jump!)
    const chartTypeRestore = pendingChartTypeRestoreRef.current;
    if (anchor && displayCandles.length > 0) {
      pendingRangeAnchorRef.current = null;
      pendingChartTypeRestoreRef.current = null;
      const newIdx = findNearestCandleIndexByTime(displayCandles, anchor.anchorTime);
      if (newIdx >= 0) {
        let newFrom = newIdx - (anchor.oldIdx - anchor.prevFrom);
        let newTo = newFrom + anchor.visibleSpan;
        // On a scissor cut near the right edge, guarantee clean breathing room to the right so stepped bars appear visibly
        if (anchor.minRightMargin != null && newTo < newIdx + anchor.minRightMargin) {
          const shift = newIdx + anchor.minRightMargin - newTo;
          newFrom += shift;
          newTo += shift;
        }
        anchorRestoredRef.current = true;
        try {
          chart.timeScale().setVisibleLogicalRange({
            from: newFrom,
            to: newTo,
          });
        } catch {
          // ignore if out of bounds
        }
      }
      scheduleRangeUpdateClear(40);
    } else if (
      chartTypeRestore &&
      chartTypeRestore.symbol === pane.symbol &&
      chartTypeRestore.timeframe === activeCandlesTimeframe &&
      chartTypeRestore.chartType === pane.chartType &&
      displayCandles.length > 0
    ) {
      pendingChartTypeRestoreRef.current = null;
      isUpdatingRangeRef.current = true;
      try {
        chart.timeScale().setVisibleLogicalRange(chartTypeRestore.range);
        if (!chartTypeRestore.savedAutoScale && chartTypeRestore.savedPriceRange) {
          const ps = chart.priceScale('right');
          ps.setVisibleRange(chartTypeRestore.savedPriceRange);
          ps.applyOptions({ autoScale: false });
        }
      } catch {
        // ignore if out of bounds
      }
      recordViewportSnapshot(
        displayCandles,
        pane.timeframe,
        chartTypeRestore.range,
        pane.symbol,
        replayActive,
        replayJumpSeq,
        Boolean(realCandlesState.isHistoricalWindow)
      );
      scheduleRangeUpdateClear(40);
      scheduleOverlayRedraw(true);
    } else {
      if (chartTypeRestore && (chartTypeRestore.symbol !== pane.symbol || chartTypeRestore.timeframe !== activeCandlesTimeframe)) {
        pendingChartTypeRestoreRef.current = null;
      }
      if (!rawAnchor) {
        isExpandingHistoryRef.current = false;
      }
      if (isTfOrSymbolSwap || isStructuralSwitch) {
        scheduleRangeUpdateClear(40);
      }
    }

    // Bid/Ask lines (reuse existing IPriceLine instances via applyOptions to avoid remove/create churn every tick)
    if (chartSettings.showBidAsk && baseLastCandle) {
      const halfSpread = pipsToPrice(frictions[pane.symbol].spreadPips / 2, pane.symbol);
      const effectiveHalf = isUsdJpySymbol(pane.symbol) && pane.invertJpyUsd ? halfSpread * 0.00004 : halfSpread;
      const useLiveSpread =
        !replayActive &&
        !pane.invertJpyUsd &&
        liveTick?.bid != null &&
        liveTick?.ask != null &&
        liveTick.ask >= liveTick.bid;
      const askLinePrice = useLiveSpread ? liveTick!.ask! : baseLastCandle.close + effectiveHalf;
      const bidLinePrice = useLiveSpread ? liveTick!.bid! : baseLastCandle.close - effectiveHalf;
      const isCompact = (chartHostRef.current?.clientWidth ?? 800) < 520;
      const askOpts = {
        price: askLinePrice,
        color: hexToRgba(chartSettings.askColor ?? '#F23645', 0.72),
        lineWidth: 1 as const,
        lineStyle: LineStyle.Dotted,
        axisLabelVisible: true,
        title: isCompact ? '' : 'Ask',
      };
      const bidOpts = {
        price: bidLinePrice,
        color: hexToRgba(chartSettings.bidColor ?? '#089981', 0.72),
        lineWidth: 1 as const,
        lineStyle: LineStyle.Dotted,
        axisLabelVisible: true,
        title: isCompact ? '' : 'Bid',
      };
      if (bidAskLinesRef.current.length === 2) {
        bidAskLinesRef.current[0].applyOptions(askOpts);
        bidAskLinesRef.current[1].applyOptions(bidOpts);
      } else {
        for (const line of bidAskLinesRef.current) {
          try {
            series.removePriceLine(line);
          } catch {
            // ignore
          }
        }
        bidAskLinesRef.current = [
          series.createPriceLine(askOpts),
          series.createPriceLine(bidOpts),
        ];
      }
    } else if (bidAskLinesRef.current.length > 0) {
      for (const line of bidAskLinesRef.current) {
        try {
          series.removePriceLine(line);
        } catch {
          // ignore
        }
      }
      bidAskLinesRef.current = [];
    }

    // Trade Markers (Manual closed trades + Automated Strategy Tester results)
    if (markersPluginRef.current) {
      const markers: SeriesMarker<Time>[] = [];
      const minTime = displayCandles[0]?.time ?? 0;
      const maxTime = displayCandles[displayCandles.length - 1]?.time ?? Infinity;
      const tfSec = TIMEFRAME_SECONDS[pane.timeframe];

      if (Boolean(chartSettings.showTradeMarkers) && !hidePositions && displayCandles.length > 0) {
        for (const t of closedTrades) {
          if (t.symbol !== pane.symbol) continue;
          if (t.entryTime >= minTime && t.entryTime <= maxTime + tfSec) {
            const snappedEntry = snapMarkerTimeToCandles(displayCandles, t.entryTime);
            if (snappedEntry != null) {
              markers.push({
                time: snappedEntry as Time,
                position: t.side === 'buy' ? 'belowBar' : 'aboveBar',
                color: t.side === 'buy' ? '#089981' : '#F23645',
                shape: t.side === 'buy' ? 'arrowUp' : 'arrowDown',
                text: t.side === 'buy' ? 'BUY' : 'SELL',
              });
            }
          }
          if (t.exitTime >= minTime && t.exitTime <= maxTime + tfSec) {
            const snappedExit = snapMarkerTimeToCandles(displayCandles, t.exitTime);
            if (snappedExit != null) {
              markers.push({
                time: snappedExit as Time,
                position: t.side === 'buy' ? 'aboveBar' : 'belowBar',
                color: t.pnlUsd >= 0 ? '#089981' : '#F23645',
                shape: 'circle',
                text: `${t.pnlUsd >= 0 ? '+' : ''}$${t.pnlUsd.toFixed(0)}`,
              });
            }
          }
        }
      }

      if (activeStrategyResult && activeStrategyResult.symbol === pane.symbol && displayCandles.length > 0) {
        const stratMaxTime =
          replayActive && replayTimestamp != null
            ? Math.min(maxTime + tfSec, replayTimestamp)
            : maxTime + tfSec;
        for (const m of activeStrategyResult.markers) {
          if (m.time < minTime || m.time > stratMaxTime) continue;
          const snappedM = snapMarkerTimeToCandles(displayCandles, m.time);
          if (snappedM == null) continue;
          const markerColor =
            m.label === 'LONG'
              ? '#089981'
              : m.label === 'SHORT'
              ? '#F23645'
              : m.label === 'EXIT'
              ? '#FBC02D'
              : m.type === 'sl'
              ? '#F23645'
              : m.type === 'tp'
              ? '#089981'
              : m.side === 'buy'
              ? '#2962FF'
              : '#FF9800';
          markers.push({
            time: snappedM as Time,
            position: m.side === 'buy' ? 'belowBar' : 'aboveBar',
            color: markerColor,
            shape: m.type === 'entry' ? (m.side === 'buy' ? 'arrowUp' : 'arrowDown') : 'circle',
            text: m.label,
          });
        }
      }

      markers.sort((a, b) => Number(a.time) - Number(b.time));
      const markersSig =
        markers.length === 0
          ? ''
          : `${markers.length}:${markers[0].time}:${markers[markers.length - 1].time}:${markers
              .map((m) => `${m.time}_${m.text}_${m.color}`)
              .join('|')}`;
      if (markersSig !== lastMarkersSigRef.current) {
        lastMarkersSigRef.current = markersSig;
        markersPluginRef.current.setMarkers(markers);
      }
    }

    scheduleOverlayRedraw(false);
  }, [
    displayCandles,
    pane.chartType,
    pane.symbol,
    pane.timeframe,
    pane.invertJpyUsd,
    activeCandlesTimeframe,
    replayActive,
    replayTimestamp,
    liveTick?.bid,
    liveTick?.ask,
    chartSettings.showBidAsk,
    chartSettings.bidColor,
    chartSettings.askColor,
    chartSettings.showTradeMarkers,
    frictions,
    closedTrades,
    hidePositions,
    activeStrategyResult,
    baseLastCandle,
    scheduleOverlayRedraw,
    scheduleRangeUpdateClear,
  ]);

  // 8. Frame viewport cleanly on symbol/timeframe/chartType/DB sync/replay jump AND smoothly glide forward on replay step
  const lastViewKeyRef = useRef('');
  const prevCandlesLenRef = useRef(0);
  const prevFirstCandleTimeRef = useRef(0);
  const prevLastCandleTimeRef = useRef(0);
  const firstCandleTime = displayCandles[0]?.time ?? 0;
  const latestCandleTime = displayCandles[displayCandles.length - 1]?.time ?? 0;

  useEffect(() => {
    if (pendingQuickRangeRef.current?.targetTf !== pane.timeframe) {
      setActiveRangePreset(null);
    }
  }, [pane.symbol, pane.timeframe]);

  useEffect(() => {
    const chart = chartApiRef.current;
    if (!chart || displayCandles.length === 0) return;
    // Wait until realCandlesState has actually loaded the matching symbol/timeframe/replay state before framing
    if (
      provenance === 'real' &&
      (realCandlesState.symbol !== pane.symbol ||
        realCandlesState.timeframe !== pane.timeframe ||
        realCandlesState.replayActive !== isReplayCutActive ||
        realCandlesState.replayJumpSeq !== replayJumpSeq)
    ) {
      return;
    }

    // Exclude pane.chartType from viewKey so switching Candles <-> Line <-> Area <-> Bars <-> Renko
    // NEVER resets the user's pan/zoom position back to the start/edge!
    const viewKey = `${pane.symbol}_${pane.timeframe}_${isReplayCutActive ? 1 : 0}_${replayJumpSeq}_${replayContextHours}_${symbolSyncedAt}`;
    const total = displayCandles.length;
    const prevTotal = prevCandlesLenRef.current;
    const prevFirstTime = prevFirstCandleTimeRef.current;
    const prevLastTime = prevLastCandleTimeRef.current;
    prevCandlesLenRef.current = total;
    prevFirstCandleTimeRef.current = firstCandleTime;
    prevLastCandleTimeRef.current = latestCandleTime;

    const restoreRightAutoScale = () => {
      const ps = chart.priceScale('right');
      try {
        ps.setAutoScale(true);
      } catch {
        // ignore if unsupported
      }
      ps.applyOptions({ autoScale: true });
      if (!useTradingStore.getState().panes.find((p) => p.id === pane.id)?.autoScale) {
        setPaneAutoScale(pane.id, true);
      }
    };

    const pendingJump = pendingJumpTsRef.current;
    if (
      pendingJump != null &&
      pendingJump >= firstCandleTime &&
      pendingJump <= latestCandleTime
    ) {
      pendingJumpTsRef.current = null;
      tfSwitchAnchorRef.current = null;
      lastViewKeyRef.current = viewKey;
      cancelZoomAnimRef.current();
      const targetIdx = findNearestCandleIndexByTime(displayCandles, pendingJump);
      const curRange = chart.timeScale().getVisibleLogicalRange();
      const span =
        curRange && Number.isFinite(curRange.to - curRange.from) && curRange.to - curRange.from >= 20
          ? Math.min(400, Math.max(40, curRange.to - curRange.from))
          : computeResponsiveBarCount((chartHostRef.current?.clientWidth || 900) - lastAxisWidthRef.current, total);
      const half = span / 2;
      isUpdatingRangeRef.current = true;
      restoreRightAutoScale();
      const targetRange = {
        from: Math.max(-4, targetIdx - half),
        to: targetIdx + half,
      };
      chart.timeScale().setVisibleLogicalRange(targetRange);
      recordViewportSnapshot(
        displayCandles,
        pane.timeframe,
        targetRange,
        pane.symbol,
        replayActive,
        replayJumpSeq,
        Boolean(realCandlesState.isHistoricalWindow)
      );
      syncPaneLayoutRef.current();
      scheduleRangeUpdateClear(40);
      scheduleOverlayRedraw(true);
      startLiveOverlaySync(500, true);
      return;
    }

    const pendingQR = pendingQuickRangeRef.current;
    if (
      pendingQR &&
      pendingQR.targetTf === pane.timeframe &&
      (provenance !== 'real' ||
        displayCandles[0].time <= pendingQR.fromSec ||
        activeLookbackDays >= pendingQR.lookbackDays)
    ) {
      pendingQuickRangeRef.current = null;
      tfSwitchAnchorRef.current = null;
      lastViewKeyRef.current = viewKey;
      cancelZoomAnimRef.current();
      const fromIdx = Math.max(0, findNearestCandleIndexByTime(displayCandles, pendingQR.fromSec));
      if (pane.chartType === 'baseline' && total > 0) {
        try {
          mainSeriesRef.current?.applyOptions({
            baseValue: { type: 'price', price: displayCandles[total - 1].close },
          });
        } catch {
          // ignore if unsupported
        }
      }
      isUpdatingRangeRef.current = true;
      restoreRightAutoScale();
      const targetRange = {
        from: fromIdx,
        to: total + 6,
      };
      chart.timeScale().setVisibleLogicalRange(targetRange);
      recordViewportSnapshot(
        displayCandles,
        pane.timeframe,
        targetRange,
        pane.symbol,
        replayActive,
        replayJumpSeq,
        Boolean(realCandlesState.isHistoricalWindow)
      );
      syncPaneLayoutRef.current();
      scheduleRangeUpdateClear(40);
      scheduleOverlayRedraw(true);
      startLiveOverlaySync(500, true);
      return;
    }

    if (viewKey !== lastViewKeyRef.current) {
      const prevKey = lastViewKeyRef.current;
      lastViewKeyRef.current = viewKey;
      lastHoveredTimeRef.current = null;
      lastHoveredCloseRef.current = null;
      pendingHoveredCandleRef.current = null;
      // Preserve user's exact pan & zoom when scissor-cutting or uncovering in place
      const justRestoredAnchor = anchorRestoredRef.current;
      anchorRestoredRef.current = false;
      const sameSymTfChart =
        prevKey !== '' &&
        prevKey.startsWith(`${pane.symbol}_${pane.timeframe}_`);
      if (sameSymTfChart && (justRestoredAnchor || replayPreserveViewport)) {
        scheduleOverlayRedraw(true);
        startLiveOverlaySync(350, true);
        return;
      }

      cancelZoomAnimRef.current();
      if (pane.chartType === 'baseline' && total > 0) {
        try {
          mainSeriesRef.current?.applyOptions({
            baseValue: { type: 'price', price: displayCandles[total - 1].close },
          });
        } catch {
          // ignore if unsupported
        }
      }
      const hostW = chartHostRef.current?.clientWidth || 900;
      const plotW = Math.max(200, hostW - lastAxisWidthRef.current);
      const pendingTf = pendingTfSwitchAreaRef.current;
      let targetRange: { from: number; to: number };
      if (
        pendingTf &&
        pendingTf.symbol === pane.symbol &&
        pendingTf.targetTimeframe === pane.timeframe &&
        pendingTf.replayActive === isReplayCutActive &&
        pendingTf.replayJumpSeq === replayJumpSeq
      ) {
        pendingTfSwitchAreaRef.current = null;
        targetRange = computeTimeframeSwitchLogicalRange(
          displayCandles,
          pane.timeframe,
          pendingTf,
          hostW,
          isReplayCutActive
        );
      } else {
        targetRange = isReplayCutActive
          ? computeJumpVisibleRange(displayCandles, pane.timeframe, replayContextHours, hostW)
          : computeTimeframeSwitchRange({
              candles: displayCandles,
              plotWidth: plotW,
              wasAtLatestEdge: true,
              rightOffsetBars: chartSettings.rightOffset ?? 12,
            });
      }
      isUpdatingRangeRef.current = true;
      restoreRightAutoScale();
      chart.timeScale().setVisibleLogicalRange(targetRange);
      recordViewportSnapshot(
        displayCandles,
        pane.timeframe,
        targetRange,
        pane.symbol,
        replayActive,
        replayJumpSeq,
        Boolean(realCandlesState.isHistoricalWindow)
      );
      syncPaneLayoutRef.current();
      scheduleRangeUpdateClear(40);
      scheduleOverlayRedraw(true);
      startLiveOverlaySync(500, true);
    } else if (
      isReplayCutActive &&
      latestCandleTime !== prevLastTime &&
      prevTotal > 0 &&
      firstCandleTime === prevFirstTime
    ) {
      // Smooth forward/backward glide during Bar Replay Step without resetting user zoom or autoScale
      const range = chart.timeScale().getVisibleLogicalRange();
      const delta = total - prevTotal;
      if (range && range.to >= prevTotal - 12 && delta !== 0 && Math.abs(delta) <= 20) {
        const nextRange = {
          from: range.from + delta,
          to: range.to + delta,
        };
        isUpdatingRangeRef.current = true;
        chart.timeScale().setVisibleLogicalRange(nextRange);
        recordViewportSnapshot(
          displayCandles,
          pane.timeframe,
          nextRange,
          pane.symbol,
          replayActive,
          replayJumpSeq,
          Boolean(realCandlesState.isHistoricalWindow)
        );
        scheduleRangeUpdateClear(30);
      }
    }
  }, [
    pane.symbol,
    pane.timeframe,
    pane.chartType,
    provenance,
    realCandlesState.symbol,
    realCandlesState.timeframe,
    realCandlesState.replayActive,
    realCandlesState.replayJumpSeq,
    realCandlesState.isHistoricalWindow,
    isReplayCutActive,
    replayActive,
    replayJumpSeq,
    replayPreserveViewport,
    replayContextHours,
    symbolSyncedAt,
    activeLookbackDays,
    displayCandles,
    displayCandles.length,
    firstCandleTime,
    latestCandleTime,
    pane.id,
    setPaneAutoScale,
    scheduleOverlayRedraw,
    scheduleRangeUpdateClear,
    startLiveOverlaySync,
    recordViewportSnapshot,
  ]);

  // 9. Overlay Indicators (Alchemist ISC 1.0) render on the 60 FPS synced canvas layer.
  useEffect(() => {
    scheduleOverlayRedrawRef.current();
  }, [pane.symbol, pane.invertJpyUsd, indicators, hideIndicators, displayCandles]);

  // 9b. Render Strategy Backtest Overlays (Donchian channels, 200 SMA, active Trailing Stop) using Lightweight Charts v5
  useEffect(() => {
    const chart = chartApiRef.current;
    if (!chart) return;

    const strategySig = `${activeStrategyResult?.strategyId ?? ''}:${activeStrategyResult?.symbol ?? ''}:${activeStrategyResult?.timeframe ?? ''}:${activeStrategyResult?.trades?.length ?? 0}:${pane.symbol}:${pane.timeframe}:${pane.invertJpyUsd ? 1 : 0}:${displayCandles[0]?.time ?? 0}`;
    if (strategySig === lastStrategyOverlaySigRef.current) {
      return;
    }
    lastStrategyOverlaySigRef.current = strategySig;

    for (const s of strategyOverlaySeriesRef.current) {
      try {
        chart.removeSeries(s);
      } catch {
        // ignore
      }
    }
    strategyOverlaySeriesRef.current = [];

    if (
      !activeStrategyResult ||
      activeStrategyResult.symbol !== pane.symbol ||
      activeStrategyResult.timeframe !== pane.timeframe ||
      !activeStrategyResult.overlays?.length ||
      displayCandles.length < 3
    ) {
      return;
    }

    const marketDecimals =
      isUsdJpySymbol(pane.symbol) && pane.invertJpyUsd ? 6 : INSTRUMENTS[pane.symbol].decimals;
    const marketPriceFormat = {
      type: 'price' as const,
      precision: marketDecimals,
      minMove: Math.pow(10, -marketDecimals),
    };
    const minTime = displayCandles[0].time;
    const maxTime = displayCandles[displayCandles.length - 1].time;
    const invertValue = isUsdJpySymbol(pane.symbol) && pane.invertJpyUsd;

    for (const ov of activeStrategyResult.overlays) {
      const formatted: Array<LineData<Time> | WhitespaceData<Time>> = [];
      let lastTime = -Infinity;
      let hasNumeric = false;

      for (const pt of ov.data) {
        if (pt.time < minTime || pt.time > maxTime || pt.time <= lastTime) continue;
        lastTime = pt.time;
        if (pt.value != null && Number.isFinite(pt.value)) {
          hasNumeric = true;
          const val = invertValue ? 1 / Math.max(0.000001, pt.value) : pt.value;
          formatted.push({
            time: pt.time as Time,
            value: val,
            ...(pt.color ? { color: pt.color } : {}),
          });
        } else {
          formatted.push({ time: pt.time as Time });
        }
      }

      if (!hasNumeric) continue;

      const lineStyle =
        ov.lineStyle === 'dashed'
          ? LineStyle.Dashed
          : ov.lineStyle === 'dotted'
          ? LineStyle.Dotted
          : LineStyle.Solid;

      const s = chart.addSeries(
        LineSeries,
        {
          color: ov.color,
          lineWidth: ov.lineWidth,
          lineStyle,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
          priceFormat: marketPriceFormat,
        },
        0
      );
      s.setData(formatted);
      strategyOverlaySeriesRef.current.push(s);
    }
  }, [activeStrategyResult, pane.symbol, pane.timeframe, pane.invertJpyUsd, displayCandles]);

  // 10. Redraw overlay whenever drawings, selection, visibility, or replay picking changes
  useEffect(() => {
    requestAnimationFrame(() => redrawOverlay());
  }, [
    drawings,
    selectedDrawingId,
    selectedDrawingIds,
    hideDrawings,
    hideIndicators,
    replayPickingBar,
    activeStrategyResult,
    redrawOverlay,
  ]);

  // Clear abandoned in-progress draft when switching drawing tools
  useEffect(() => {
    const hadFreehand = dragStateRef.current?.type === 'freehand';
    if (hadFreehand) {
      dragStateRef.current = null;
      lastFreehandScreenRef.current = null;
    }
    if (hadFreehand || draftDrawingRef.current || magnetSnapRef.current || zoomBoxRef.current) {
      draftDrawingRef.current = null;
      draftClickStartRef.current = null;
      magnetSnapRef.current = null;
      zoomBoxRef.current = null;
      lastFreehandScreenRef.current = null;
      redrawOverlay();
    }
  }, [activeTool, redrawOverlay]);

  // Escape cancels unfinished fixed-point drafts (or finishes open-ended multi-point paths)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        let needsRedraw = false;
        if (dragStateRef.current?.type === 'freehand') {
          dragStateRef.current = null;
          lastFreehandScreenRef.current = null;
          needsRedraw = true;
        }
        if (draftDrawingRef.current) {
          const d = draftDrawingRef.current;
          const def = ALL_DRAWING_TOOLS[d.tool];
          draftDrawingRef.current = null;
          // Only open-ended multi-point tools (requiredPoints === -1: path/polyline/curve) commit placed vertices on Escape;
          // fixed-point tools (trend line, fib, rectangle, channel, etc.) cancel cleanly like TradingView.
          if (def?.requiredPoints === -1 && d.points.length >= 3) {
            const cleaned = dedupeTrailingPolylinePoints(d.points.slice(0, -1), createMapper());
            if (cleaned.length >= 2) {
              addDrawing({ ...d, points: cleaned });
            }
          }
          needsRedraw = true;
        }
        if (
          measureDraftRef.current ||
          zoomBoxRef.current ||
          selectionBoxRef.current ||
          magnetSnapRef.current ||
          draftClickStartRef.current
        ) {
          needsRedraw = true;
        }
        measureDraftRef.current = null;
        measureLockedRef.current = false;
        zoomBoxRef.current = null;
        selectionBoxRef.current = null;
        magnetSnapRef.current = null;
        draftClickStartRef.current = null;
        if (needsRedraw) {
          e.preventDefault();
          e.stopImmediatePropagation();
          setHoverCursor('');
          redrawOverlay();
        }
      } else if (e.key === 'Enter' && draftDrawingRef.current) {
        const d = draftDrawingRef.current;
        const def = ALL_DRAWING_TOOLS[d.tool];
        if (def?.requiredPoints === -1 && d.points.length >= 3) {
          const cleaned = dedupeTrailingPolylinePoints(d.points.slice(0, -1), createMapper());
          draftDrawingRef.current = null;
          draftClickStartRef.current = null;
          magnetSnapRef.current = null;
          if (cleaned.length >= 2) {
            addDrawing({ ...d, points: cleaned });
          }
          e.preventDefault();
          e.stopImmediatePropagation();
          setHoverCursor('');
          redrawOverlay();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [addDrawing, redrawOverlay]);

  // Helper to get pointer coordinates relative to overlay canvas (uses cached rect to avoid reflow thrash)
  const getPointerInfo = (
    e: React.PointerEvent | React.MouseEvent | PointerEvent | MouseEvent,
    options?: { allowTempMagnet?: boolean }
  ) => {
    const canvas = overlayCanvasRef.current;
    const mapper = createMapper();
    if (!canvas || !mapper) return null;
    const cached = hostRectCacheRef.current;
    const rect = cached ?? canvas.getBoundingClientRect();
    if (!cached) {
      hostRectCacheRef.current = {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      };
    }
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const rawTime = mapper.xToTime(x);
    const rawPrice = mapper.yToPrice(y);
    if (rawTime == null || rawPrice == null || !Number.isFinite(rawTime) || !Number.isFinite(rawPrice)) {
      return null;
    }
    const storeMagnet = useTradingStore.getState().magnetMode;
    const effectiveMagnet =
      options?.allowTempMagnet !== false && (e.ctrlKey || e.metaKey)
        ? storeMagnet === 'off'
          ? 'weak'
          : 'off'
        : storeMagnet;
    const snapRes = snapPointToOHLCWithMeta({ time: rawTime, price: rawPrice }, { x, y }, mapper, effectiveMagnet);
    return {
      x,
      y,
      point: snapRes.point,
      rawPoint: { time: rawTime, price: rawPrice },
      snapRes,
      mapper,
    };
  };

  // Helper returning visible, interactive drawings for this pane sorted topmost first
  const getInteractiveSymbolDrawings = () => {
    const st = useTradingStore.getState();
    if (st.hideDrawings) return [];
    const viewedRun = st.viewingRunId ? st.savedRuns.find((r) => r.id === st.viewingRunId) ?? null : null;
    const list = viewedRun
      ? viewedRun.drawings
      : st.drawings.filter((d) => !d.sessionId || d.sessionId === st.activeSessionId);
    return list
      .filter((d) => {
        if (d.symbol !== pane.symbol || !d.visible || !d.visibleTimeframes.includes(pane.timeframe)) {
          return false;
        }
        if (!st.syncDrawings && d.paneId && d.paneId !== pane.id) {
          return false;
        }
        if (st.replayActive && st.replayTimestamp != null && viewedRun) {
          if (d.points[0] && d.points[0].time > st.replayTimestamp) return false;
        }
        return true;
      })
      .sort((a, b) => b.zIndex - a.zIndex);
  };

  // Unified TradingView window-level drag/resize loop (works in crosshair mode AND drawing mode)
  // Translates drawings in logical bar-index space so moving across weekends/gaps NEVER changes drawing size!
  const beginDrawingDragSession = (
    targetDrawing: DrawingObject,
    anchorIndex: number,
    startRawPoint: DrawingPoint,
    preDragSnapshot: DrawingObject[],
    startScreenX?: number
  ) => {
    if (activeDragCleanupRef.current) {
      activeDragCleanupRef.current();
    }
    isCursorDraggingRef.current = true;
    const startCandles = candlesRef.current;
    const startTfSec = TIMEFRAME_SECONDS[candlesTimeframeRef.current];
    const origLogicals = targetDrawing.points.map((p) =>
      timeToLogicalIndex(p.time, startCandles, startTfSec)
    );
    const snapToBarGrid = origLogicals.every((l) => Math.abs(l - Math.round(l)) < 1e-4);
    const ds = {
      type: (anchorIndex >= 0 ? 'anchor' : 'drawing') as 'anchor' | 'drawing',
      drawingId: targetDrawing.id,
      anchorIndex,
      startPoint: startRawPoint,
      startScreenX,
      origPoints: targetDrawing.points.map((p) => ({ ...p })),
      origLogicals,
      snapToBarGrid,
      origMeta: targetDrawing.positionMeta ? { ...targetDrawing.positionMeta } : undefined,
      preDragSnapshot,
      hasMoved: false,
    };
    dragStateRef.current = ds;
    setHoverCursor(anchorIndex >= 0 ? 'pointer' : 'grabbing');

    const onWinMove = (ev: PointerEvent) => {
      const info = getPointerInfo(ev, { allowTempMagnet: true });
      if (!info || !dragStateRef.current) return;
      const current = dragStateRef.current;

      if (current.type === 'drawing' && current.drawingId && current.origPoints) {
        const candles = candlesRef.current;
        const tfSec = TIMEFRAME_SECONDS[candlesTimeframeRef.current];
        const chart = chartApiRef.current;
        const barSpacing = Math.max(0.5, chart?.timeScale().options().barSpacing || 8);
        const rawBarDelta =
          current.startScreenX != null
            ? (info.x - current.startScreenX) / barSpacing
            : timeToLogicalIndex(info.rawPoint.time, candles, tfSec) -
              timeToLogicalIndex(current.startPoint.time, candles, tfSec);
        const dLogical = current.snapToBarGrid ? Math.round(rawBarDelta) : rawBarDelta;
        const dp = info.rawPoint.price - current.startPoint.price;
        if (Math.abs(dLogical) > 1e-4 || Math.abs(dp) > 0) current.hasMoved = true;

        const isLogScale = pane.priceScaleMode === 'logarithmic';
        const nextPoints = translatePointsPreservingSize(
          current.origPoints,
          current.origLogicals ?? [],
          dLogical,
          current.startPoint.price,
          info.rawPoint.price,
          candles,
          tfSec,
          isLogScale
        );
        const patch: Partial<DrawingObject> = { points: nextPoints };
        if (current.origMeta) {
          const useLog = isLogScale && current.startPoint.price > 0 && info.rawPoint.price > 0;
          const ratio = useLog ? info.rawPoint.price / current.startPoint.price : 1;
          patch.positionMeta = {
            ...current.origMeta,
            stopPrice: Number(
              (useLog ? current.origMeta.stopPrice * ratio : current.origMeta.stopPrice + dp).toFixed(decimals)
            ),
            targetPrice: Number(
              (useLog ? current.origMeta.targetPrice * ratio : current.origMeta.targetPrice + dp).toFixed(decimals)
            ),
          };
        }
        magnetSnapRef.current = null;
        updateDrawing(current.drawingId, patch, false);
        scheduleOverlayRedrawRef.current();
        return;
      }

      if (current.type === 'anchor' && current.drawingId && current.origPoints && current.anchorIndex != null) {
        const liveDrawing = useTradingStore.getState().drawings.find((d) => d.id === current.drawingId);
        if (!liveDrawing || liveDrawing.locked) return;

        let targetPt = info.point;
        magnetSnapRef.current = info.snapRes.snapped && info.snapRes.screen
          ? { x: info.snapRes.screen.x, y: info.snapRes.screen.y, kind: info.snapRes.snapKind }
          : null;

        // TradingView Shift constraint during anchor resize (0°/45°/90° lines or 1:1 square for corner handles)
        const isRectEdgeHandle = liveDrawing.tool === 'rectangle' && current.anchorIndex >= 4;
        const isPositionResizeHandle =
          (liveDrawing.tool === 'long_position' || liveDrawing.tool === 'short_position') &&
          current.anchorIndex >= 1;
        if (ev.shiftKey && !isRectEdgeHandle && !isPositionResizeHandle && current.origPoints.length >= 2) {
          let refPoint: DrawingPoint | undefined;
          if (liveDrawing.tool === 'rectangle' && current.anchorIndex === 2) {
            refPoint = { time: current.origPoints[1].time, price: current.origPoints[0].price };
          } else if (liveDrawing.tool === 'rectangle' && current.anchorIndex === 3) {
            refPoint = { time: current.origPoints[0].time, price: current.origPoints[1].price };
          } else {
            const refIdx = current.anchorIndex === 0 ? 1 : 0;
            refPoint = current.origPoints[refIdx];
          }
          if (refPoint) {
            const constrained = applyShiftConstraint(liveDrawing.tool, refPoint, { x: info.x, y: info.y }, info.mapper);
            if (constrained) {
              targetPt = constrained.point;
              magnetSnapRef.current = null;
            }
          }
        }

        current.hasMoved = true;
        const minDurSec = TIMEFRAME_SECONDS[candlesTimeframeRef.current] || 60;
        const patch = computeResizedDrawingPoints(
          liveDrawing,
          current.anchorIndex,
          targetPt,
          current.origPoints,
          current.origMeta,
          decimals,
          minDurSec
        );
        updateDrawing(current.drawingId, patch, false);
        scheduleOverlayRedrawRef.current();
      }
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onWinMove);
      window.removeEventListener('pointerup', onWinUp);
      window.removeEventListener('pointercancel', onWinUp);
      if (activeDragCleanupRef.current === cleanup) {
        activeDragCleanupRef.current = null;
      }
    };

    const onWinUp = () => {
      cleanup();
      const finished = dragStateRef.current;
      dragStateRef.current = null;
      isCursorDraggingRef.current = false;
      magnetSnapRef.current = null;
      if (finished?.hasMoved && finished.preDragSnapshot) {
        pushDrawingUndoSnapshot(finished.preDragSnapshot);
      }
      setHoverCursor('');
      scheduleOverlayRedrawRef.current();
    };

    activeDragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onWinMove);
    window.addEventListener('pointerup', onWinUp);
    window.addEventListener('pointercancel', onWinUp);
  };

  // Multi-drawing drag session: dragging any selected drawing moves all unlocked selected drawings together
  const beginMultiDrawingDragSession = (
    targetDrawings: DrawingObject[],
    startRawPoint: DrawingPoint,
    preDragSnapshot: DrawingObject[],
    startScreenX?: number
  ) => {
    const unlocked = targetDrawings.filter((d) => !d.locked);
    if (unlocked.length === 0) return;
    if (activeDragCleanupRef.current) {
      activeDragCleanupRef.current();
    }
    isCursorDraggingRef.current = true;
    const startCandles = candlesRef.current;
    const startTfSec = TIMEFRAME_SECONDS[candlesTimeframeRef.current];
    dragStateRef.current = {
      type: 'multi_drawing',
      startPoint: startRawPoint,
      startScreenX,
      multiOrigins: unlocked.map((d) => {
        const origLogicals = d.points.map((p) => timeToLogicalIndex(p.time, startCandles, startTfSec));
        return {
          id: d.id,
          points: d.points.map((p) => ({ ...p })),
          origLogicals,
          snapToBarGrid: origLogicals.every((l) => Math.abs(l - Math.round(l)) < 1e-4),
          positionMeta: d.positionMeta ? { ...d.positionMeta } : undefined,
        };
      }),
      preDragSnapshot,
      hasMoved: false,
    };
    setHoverCursor('grabbing');

    const onWinMove = (ev: PointerEvent) => {
      const info = getPointerInfo(ev, { allowTempMagnet: false });
      const current = dragStateRef.current;
      if (!info || !current || current.type !== 'multi_drawing' || !current.multiOrigins) return;
      const candles = candlesRef.current;
      const tfSec = TIMEFRAME_SECONDS[candlesTimeframeRef.current];
      const chart = chartApiRef.current;
      const barSpacing = Math.max(0.5, chart?.timeScale().options().barSpacing || 8);
      const rawBarDelta =
        current.startScreenX != null
          ? (info.x - current.startScreenX) / barSpacing
          : timeToLogicalIndex(info.rawPoint.time, candles, tfSec) -
            timeToLogicalIndex(current.startPoint.time, candles, tfSec);
      const dp = info.rawPoint.price - current.startPoint.price;
      if (Math.abs(rawBarDelta) > 1e-4 || Math.abs(dp) > 0) current.hasMoved = true;

      const isLogScale = pane.priceScaleMode === 'logarithmic';
      const useLog = isLogScale && current.startPoint.price > 0 && info.rawPoint.price > 0;
      const ratio = useLog ? info.rawPoint.price / current.startPoint.price : 1;

      const originMap = new Map(current.multiOrigins.map((o) => [o.id, o]));
      updateDrawings(
        current.multiOrigins.map((o) => o.id),
        (d) => {
          const orig = originMap.get(d.id);
          if (!orig) return {};
          const dLogical = orig.snapToBarGrid ? Math.round(rawBarDelta) : rawBarDelta;
          const patch: Partial<DrawingObject> = {
            points: translatePointsPreservingSize(
              orig.points,
              orig.origLogicals ?? [],
              dLogical,
              current.startPoint.price,
              info.rawPoint.price,
              candles,
              tfSec,
              isLogScale
            ),
          };
          if (orig.positionMeta) {
            patch.positionMeta = {
              ...orig.positionMeta,
              stopPrice: Number(
                (useLog ? orig.positionMeta.stopPrice * ratio : orig.positionMeta.stopPrice + dp).toFixed(decimals)
              ),
              targetPrice: Number(
                (useLog ? orig.positionMeta.targetPrice * ratio : orig.positionMeta.targetPrice + dp).toFixed(decimals)
              ),
            };
          }
          return patch;
        },
        false
      );
      scheduleOverlayRedrawRef.current();
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onWinMove);
      window.removeEventListener('pointerup', onWinUp);
      window.removeEventListener('pointercancel', onWinUp);
      if (activeDragCleanupRef.current === cleanup) {
        activeDragCleanupRef.current = null;
      }
    };

    const onWinUp = () => {
      cleanup();
      const finished = dragStateRef.current;
      dragStateRef.current = null;
      isCursorDraggingRef.current = false;
      if (finished?.hasMoved && finished.preDragSnapshot) {
        pushDrawingUndoSnapshot(finished.preDragSnapshot);
      }
      setHoverCursor('');
      scheduleOverlayRedrawRef.current();
    };

    activeDragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onWinMove);
    window.addEventListener('pointerup', onWinUp);
    window.addEventListener('pointercancel', onWinUp);
  };

  // TradingView Ctrl + Left-Click & Drag marquee multi-selection + Ctrl + Click toggle
  const beginMarqueeSelection = (
    startX: number,
    startY: number,
    additive: boolean,
    initialSelectedIds: string[],
    clickedDrawingId: string | null
  ) => {
    if (activeDragCleanupRef.current) {
      activeDragCleanupRef.current();
    }
    isCursorDraggingRef.current = true;
    let didDrag = false;
    setHoverCursor('crosshair');

    const onWinMove = (ev: PointerEvent) => {
      const canvas = overlayCanvasRef.current;
      const mapper = createMapper();
      if (!canvas || !mapper) return;
      const rect = hostRectCacheRef.current ?? canvas.getBoundingClientRect();
      const cx = Math.max(0, Math.min(mapper.plotWidth ?? rect.width, ev.clientX - rect.left));
      const cy = Math.max(0, Math.min(mapper.plotHeight ?? rect.height, ev.clientY - rect.top));

      if (!didDrag && Math.hypot(cx - startX, cy - startY) < 4) return;
      didDrag = true;

      const box = { x1: startX, y1: startY, x2: cx, y2: cy };
      selectionBoxRef.current = box;

      const symbolDrawings = getInteractiveSymbolDrawings();
      const matchedIds = symbolDrawings
        .filter((d) => doesDrawingIntersectRect(d, box, mapper))
        .map((d) => d.id);

      selectDrawings(additive ? [...initialSelectedIds, ...matchedIds] : matchedIds);
      scheduleOverlayRedrawRef.current();
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onWinMove);
      window.removeEventListener('pointerup', onWinUp);
      window.removeEventListener('pointercancel', onWinUp);
      if (activeDragCleanupRef.current === cleanup) {
        activeDragCleanupRef.current = null;
      }
    };

    const onWinUp = () => {
      cleanup();
      selectionBoxRef.current = null;
      isCursorDraggingRef.current = false;
      setHoverCursor('');

      if (!didDrag) {
        if (clickedDrawingId) {
          toggleDrawingSelection(clickedDrawingId);
        } else if (!additive) {
          selectDrawings([]);
        }
      }
      scheduleOverlayRedrawRef.current();
    };

    activeDragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onWinMove);
    window.addEventListener('pointerup', onWinUp);
    window.addEventListener('pointercancel', onWinUp);
  };

  // Should canvas intercept pointer events?
  // Note: replayPickingBar is handled via native LWC subscribeClick/subscribeCrosshairMove
  // so users can freely pan, scroll, and pinch-zoom the chart while picking a start candle!
  const isDrawingMode =
    activeTool !== 'crosshair' && activeTool !== 'dot' && activeTool !== 'arrow_cursor';

  // Reset cached floating '+' Y coordinate when leaving/entering drawing or replay picking mode
  useEffect(() => {
    lastPlusYRef.current = -9999;
  }, [isDrawingMode, replayPickingBar]);

  // Pointer Handlers for Interactive Drawing Canvas (when a drawing / utility tool is active)
  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    if (e.pointerType === 'touch' && (!e.isPrimary || activeTouchIdsRef.current.size >= 2)) return;
    setActivePaneId(pane.id);
    const hitPopover = Boolean((e.target as HTMLElement | null)?.closest('[data-chart-popover="true"]'));
    if (!hitPopover) {
      setContextMenu(null);
      setAxisMenu(null);
      setQuickQtyOpen(false);
    }

    const info = getPointerInfo(e, { allowTempMagnet: true });
    if (!info) return;

    // 1. Bar Replay Scissor Picker Mode (fallback if a drawing tool is active)
    if (replayPickingBar) {
      void startReplayAtTimestamp(info.rawPoint.time, {
        alignToCandleEnd: true,
        preserveViewport: true,
      });
      replayHoverXRef.current = null;
      redrawOverlay();
      return;
    }

    // 2. TradingView Click-Move-Click Measure Ruler (ONLY when Measure tool is explicitly active;
    //    never hijack Shift+Click while placing Trend Line / Rectangle / Fib / other drawing tools!)
    if (activeTool === 'measure') {
      if (measureDraftRef.current && !measureLockedRef.current) {
        // Second click freezes ruler on screen
        measureDraftRef.current = {
          ...measureDraftRef.current,
          points: [measureDraftRef.current.points[0], info.point],
        };
        measureLockedRef.current = true;
        redrawOverlay();
        return;
      }
      if (measureDraftRef.current && measureLockedRef.current) {
        // Third click dismisses frozen ruler (and if Measure tool is active, starts a fresh one)
        measureDraftRef.current = null;
        measureLockedRef.current = false;
        if (activeTool !== 'measure') {
          redrawOverlay();
          return;
        }
      }
      const m = createDrawingObject('measure', pane.symbol, [info.point, info.point], 999);
      measureDraftRef.current = m;
      measureLockedRef.current = false;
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
      const symbolDrawings = getInteractiveSymbolDrawings();
      for (const d of symbolDrawings) {
        if (hitTestDrawing(d, { x: info.x, y: info.y }, info.mapper).hit) {
          deleteDrawing(d.id);
          return;
        }
      }
      return;
    }

    // 5. Active Drawing Tool placement
    const toolDef = ALL_DRAWING_TOOLS[activeTool];
    if (!toolDef || toolDef.requiredPoints === 0) return;

    const storeDefaults = useTradingStore.getState();
    const maxZ = storeDefaults.drawings.reduce((m, d) => Math.max(m, d.zIndex), 0);
    const rememberedStyle = storeDefaults.toolDefaultStyles[activeTool];
    const rememberedVis = storeDefaults.toolDefaultVisibility[activeTool];
    const activeAccent = getActiveDrawingAccent(storeDefaults.chartSettings);
    const isLightBg = isLightHexColor(storeDefaults.chartSettings.backgroundColor);
    const rememberedExtra =
      rememberedVis && rememberedVis.length > 0 ? { visibleTimeframes: [...rememberedVis] } : undefined;

    // Freehand brush / highlighter
    if (activeTool === 'brush' || activeTool === 'highlighter') {
      const draft = createDrawingObject(
        activeTool,
        pane.symbol,
        [info.rawPoint],
        maxZ + 1,
        rememberedExtra,
        rememberedStyle,
        activeAccent,
        isLightBg
      );
      draftDrawingRef.current = draft;
      dragStateRef.current = { type: 'freehand', startPoint: info.rawPoint };
      lastFreehandScreenRef.current = { x: info.x, y: info.y };
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic or detached pointer events may throw
      }
      scheduleOverlayRedrawRef.current();
      return;
    }

    // 1-point instant tools (Horizontal Line, Vertical Line, Long/Short Position, Anchored VWAP, Text, Note, Flag, Signpost)
    if (toolDef.requiredPoints === 1) {
      if (activeTool === 'long_position' || activeTool === 'short_position') {
        const isLong = activeTool === 'long_position';
        // Smart default SL/TP distance scaled to visible price range (~8% of viewport height) or fallback pips
        const priceTop = info.mapper.yToPrice(40);
        const priceBot = info.mapper.yToPrice((info.mapper.plotHeight ?? info.mapper.height) - 40);
        const visibleSpan =
          priceTop != null && priceBot != null ? Math.abs(priceTop - priceBot) : spec.pipSize * 120;
        const step = Math.max(spec.pipSize * 10, visibleSpan * 0.12);
        const stopPrice = Number((isLong ? info.point.price - step : info.point.price + step).toFixed(decimals));
        const targetPrice = Number(
          (isLong ? info.point.price + step * 2 : info.point.price - step * 2).toFixed(decimals)
        );
        const tfSec = TIMEFRAME_SECONDS[candlesTimeframeRef.current] || TIMEFRAME_SECONDS[pane.timeframe] || 900;
        const startLogical = timeToLogicalIndex(info.point.time, candlesRef.current, tfSec);
        const endTime = logicalIndexToTime(startLogical + 14, candlesRef.current, tfSec);
        const created = createDrawingObject(
          activeTool,
          pane.symbol,
          [info.point, { time: endTime, price: info.point.price }],
          maxZ + 1,
          {
            ...rememberedExtra,
            positionMeta: {
              stopPrice,
              targetPrice,
              riskPercent: 1,
              accountSize: storeDefaults.balance,
            },
          },
          rememberedStyle,
          activeAccent,
          isLightBg
        );
        addDrawing(created);
        magnetSnapRef.current = null;
        return;
      }
      const created = createDrawingObject(
        activeTool,
        pane.symbol,
        [info.point],
        maxZ + 1,
        rememberedExtra,
        rememberedStyle,
        activeAccent,
        isLightBg
      );
      addDrawing(created);
      magnetSnapRef.current = null;
      return;
    }

    // Multi-point tools (2-pt, 3-pt, 4-pt, 5-pt, 6-pt, 7-pt, or open polyline/path)
    if (!draftDrawingRef.current) {
      draftDrawingRef.current = createDrawingObject(
        activeTool,
        pane.symbol,
        [info.point, info.point],
        maxZ + 1,
        rememberedExtra,
        rememberedStyle,
        activeAccent,
        isLightBg
      );
      draftClickStartRef.current = { x: info.x, y: info.y };
      scheduleOverlayRedrawRef.current();
    } else {
      const draft = draftDrawingRef.current;
      // TradingView polyline snap-to-close: clicking near the first vertex closes the polygon and enables fill
      if (draft.tool === 'polyline' && draft.points.length >= 4) {
        const first = draft.points[0];
        const fx = info.mapper.timeToX(first.time);
        const fy = info.mapper.priceToY(first.price);
        if (fx != null && fy != null && Math.hypot(info.x - fx, info.y - fy) <= 10) {
          const closedPts = [...draft.points.slice(0, -1), { ...first }];
          const closedStyle = { ...draft.style, showFill: rememberedStyle?.showFill ?? true };
          draftDrawingRef.current = null;
          draftClickStartRef.current = null;
          magnetSnapRef.current = null;
          addDrawing({ ...draft, points: closedPts, style: closedStyle });
          scheduleOverlayRedrawRef.current();
          return;
        }
      }
      let commitPt = info.point;
      if (e.shiftKey && draft.points.length >= 2) {
        const originPt = draft.points[draft.points.length - 2];
        const constrained = applyShiftConstraint(draft.tool, originPt, { x: info.x, y: info.y }, info.mapper);
        if (constrained) commitPt = constrained.point;
      }
      const committedPoints = [...draft.points.slice(0, -1), commitPt];
      if (toolDef.requiredPoints > 0 && committedPoints.length >= toolDef.requiredPoints) {
        draftDrawingRef.current = null;
        draftClickStartRef.current = null;
        magnetSnapRef.current = null;
        addDrawing({ ...draft, points: committedPoints });
      } else {
        draftDrawingRef.current = { ...draft, points: [...committedPoints, commitPt] };
        draftClickStartRef.current = null;
      }
      scheduleOverlayRedrawRef.current();
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const info = getPointerInfo(e, { allowTempMagnet: true });
    if (!info) return;

    if (replayPickingBar) {
      replayHoverXRef.current = info.x;
      scheduleOverlayRedrawRef.current();
      return;
    }

    // Live Magnet snap ring feedback while drawing
    const hadMagnet = magnetSnapRef.current != null;
    if (activeTool !== 'eraser' && activeTool !== 'zoom_in') {
      magnetSnapRef.current =
        info.snapRes.snapped && info.snapRes.screen
          ? { x: info.snapRes.screen.x, y: info.snapRes.screen.y, kind: info.snapRes.snapKind }
          : null;
    } else {
      magnetSnapRef.current = null;
    }

    if (measureDraftRef.current && !measureLockedRef.current) {
      measureDraftRef.current = {
        ...measureDraftRef.current,
        points: [measureDraftRef.current.points[0], info.point],
      };
      scheduleOverlayRedrawRef.current();
      return;
    }

    if (zoomBoxRef.current) {
      zoomBoxRef.current = { ...zoomBoxRef.current, x2: info.x, y2: info.y };
      scheduleOverlayRedrawRef.current();
      return;
    }

    if (dragStateRef.current?.type === 'freehand' && draftDrawingRef.current) {
      const draft = draftDrawingRef.current;
      if (e.shiftKey && draft.points.length >= 1) {
        const originPt = draft.points[0];
        const constrained = applyShiftConstraint(draft.tool, originPt, { x: info.x, y: info.y }, info.mapper);
        const endPt = constrained ? constrained.point : info.rawPoint;
        lastFreehandScreenRef.current = { x: info.x, y: info.y };
        draftDrawingRef.current = {
          ...draft,
          points: [originPt, endPt],
        };
        scheduleOverlayRedrawRef.current();
        return;
      }
      const lastScreen = lastFreehandScreenRef.current;
      if (lastScreen && Math.hypot(info.x - lastScreen.x, info.y - lastScreen.y) < 2.5) {
        return;
      }
      lastFreehandScreenRef.current = { x: info.x, y: info.y };
      draftDrawingRef.current = {
        ...draft,
        points: [...draft.points, info.rawPoint],
      };
      scheduleOverlayRedrawRef.current();
      return;
    }

    if (draftDrawingRef.current) {
      const draft = draftDrawingRef.current;
      const pts = draft.points;
      let nextPt = info.point;
      if (e.shiftKey && pts.length >= 2) {
        const originPt = pts[pts.length - 2];
        const constrained = applyShiftConstraint(draft.tool, originPt, { x: info.x, y: info.y }, info.mapper);
        if (constrained) {
          nextPt = constrained.point;
          magnetSnapRef.current = null;
        }
      }
      draftDrawingRef.current = {
        ...draft,
        points: [...pts.slice(0, -1), nextPt],
      };
      scheduleOverlayRedrawRef.current();
      return;
    }

    // Even before first click, redraw if magnet snap ring appeared, moved, or disappeared
    if (hadMagnet || magnetSnapRef.current != null || useTradingStore.getState().magnetMode !== 'off') {
      scheduleOverlayRedrawRef.current();
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLElement>) => {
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
            startLiveOverlaySyncRef.current(300, true);
          } catch {
            // ignore
          }
        }
      }
      setActiveTool('crosshair');
      scheduleOverlayRedrawRef.current();
      return;
    }

    if (dragStateRef.current?.type === 'freehand') {
      dragStateRef.current = null;
      lastFreehandScreenRef.current = null;
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore if pointer already released
      }
      if (draftDrawingRef.current) {
        const completed = draftDrawingRef.current;
        draftDrawingRef.current = null;
        if (completed.points.length >= 1) {
          const mapper = createMapper();
          const finalPoints =
            completed.points.length > 2 && mapper
              ? simplifyFreehandPoints(completed.points, mapper, 1.5)
              : completed.points;
          addDrawing({ ...completed, points: finalPoints });
        }
        scheduleOverlayRedrawRef.current();
      }
      return;
    }

    // Support TradingView click-AND-drag placement for 2-point tools (if dragged > 14px before releasing)
    if (draftDrawingRef.current && draftClickStartRef.current) {
      const toolDef = ALL_DRAWING_TOOLS[draftDrawingRef.current.tool];
      const info = getPointerInfo(e, { allowTempMagnet: true });
      const start = draftClickStartRef.current;
      draftClickStartRef.current = null;
      if (toolDef?.requiredPoints === 2 && info) {
        const movedDist = Math.hypot(info.x - start.x, info.y - start.y);
        if (movedDist >= 14) {
          const draft = draftDrawingRef.current;
          let endPt = info.point;
          if (e.shiftKey) {
            const constrained = applyShiftConstraint(draft.tool, draft.points[0], { x: info.x, y: info.y }, info.mapper);
            if (constrained) endPt = constrained.point;
          }
          draftDrawingRef.current = null;
          magnetSnapRef.current = null;
          addDrawing({ ...draft, points: [draft.points[0], endPt] });
          scheduleOverlayRedrawRef.current();
        }
      }
    }
  };

  const handleCanvasDoubleClick = () => {
    if (draftDrawingRef.current) {
      const completed = draftDrawingRef.current;
      const def = ALL_DRAWING_TOOLS[completed.tool];
      // Only open-ended multi-point tools (path/polyline/curve) finish on double-click with >= 2 placed vertices
      if (def?.requiredPoints === -1 && completed.points.length >= 3) {
        const cleaned = dedupeTrailingPolylinePoints(completed.points.slice(0, -1), createMapper());
        draftDrawingRef.current = null;
        draftClickStartRef.current = null;
        magnetSnapRef.current = null;
        if (cleaned.length >= 2) {
          addDrawing({ ...completed, points: cleaned });
        }
        scheduleOverlayRedrawRef.current();
      }
    }
  };

  // Capture-phase pointer handling in Crosshair/Cursor Mode:
  // Allows selecting, dragging, anchor-resizing, Ctrl+Drag cloning, and Shift+Click Measure Ruler
  // WITHOUT panning Lightweight Charts — while empty-space drags still pass straight through to LWC!
  const handleViewportPointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    setActivePaneId(pane.id);
    const hostEl = chartHostRef.current;
    if (hostEl) {
      const r = hostEl.getBoundingClientRect();
      hostRectCacheRef.current = { left: r.left, top: r.top, width: r.width, height: r.height };
    }
    const hitPopover = Boolean((e.target as HTMLElement | null)?.closest('[data-chart-popover="true"]'));
    if (!hitPopover) {
      setContextMenu(null);
      setAxisMenu(null);
      setQuickQtyOpen(false);
    }

    // Track active touch pointers so 2-finger pinch zoom ALWAYS passes cleanly through to Lightweight Charts
    if (e.pointerType === 'touch') {
      activeTouchIdsRef.current.add(e.pointerId);
      const cleanupTouchId = (ev: PointerEvent) => {
        if (ev.pointerId === e.pointerId) {
          activeTouchIdsRef.current.delete(e.pointerId);
          window.removeEventListener('pointerup', cleanupTouchId);
          window.removeEventListener('pointercancel', cleanupTouchId);
        }
      };
      window.addEventListener('pointerup', cleanupTouchId, { passive: true });
      window.addEventListener('pointercancel', cleanupTouchId, { passive: true });

      if (!e.isPrimary || activeTouchIdsRef.current.size >= 2) {
        // Abort any accidental single-finger drawing drag so pinch-to-zoom is instant and smooth
        if (dragStateRef.current) {
          dragStateRef.current = null;
          isCursorDraggingRef.current = false;
        }
        startLiveOverlaySyncRef.current(600);
        return;
      }
    }

    // Middle-click (mouse wheel click) on any drawing -> instant TradingView delete!
    if (e.button === 1 && !replayPickingBar) {
      const midInfo = getPointerInfo(e, { allowTempMagnet: false });
      if (midInfo) {
        const symbolDrawings = getInteractiveSymbolDrawings();
        for (const d of symbolDrawings) {
          if (hitTestDrawing(d, { x: midInfo.x, y: midInfo.y }, midInfo.mapper, 10).hit) {
            e.preventDefault();
            e.stopPropagation();
            deleteDrawing(d.id);
            return;
          }
        }
      }
      return;
    }

    // Track pointer-down origin during Scissor Picking Mode so panning/dragging never triggers a false cut on release
    if (replayPickingBar && e.button === 0) {
      scissorPointerDownRef.current = { x: e.clientX, y: e.clientY };
      return;
    }

    if (e.button !== 0 || isDrawingMode || replayPickingBar) return;

    const target = e.target as HTMLElement | null;
    if (target && target.closest('button, input, select, a, [data-chart-popover="true"]')) return;

    const info = getPointerInfo(e, { allowTempMagnet: false });
    if (!info) return;

    // Never intercept pointers on the right price scale or bottom time scale so axis zoom/drag works on first touch
    const plotW = info.mapper.plotWidth ?? Math.max(80, info.mapper.width - 68);
    const plotH = info.mapper.plotHeight ?? Math.max(80, info.mapper.height - 28);
    if (info.x >= plotW || info.y >= plotH) {
      startLiveOverlaySyncRef.current(600);
      return;
    }

    // 1. Active Measure Ruler (Shift+Click workflow)
    if (measureDraftRef.current) {
      e.stopPropagation();
      e.preventDefault();
      if (!measureLockedRef.current) {
        measureDraftRef.current = {
          ...measureDraftRef.current,
          points: [measureDraftRef.current.points[0], info.point],
        };
        measureLockedRef.current = true;
      } else {
        measureDraftRef.current = null;
        measureLockedRef.current = false;
      }
      redrawOverlay();
      return;
    }

    const stNow = useTradingStore.getState();
    const currentSelectedIds =
      stNow.selectedDrawingIds.length > 0
        ? stNow.selectedDrawingIds
        : stNow.selectedDrawingId
        ? [stNow.selectedDrawingId]
        : [];
    const selectedSet = new Set(currentSelectedIds);

    // 2. Plain Shift+Click starts Measure Ruler in Crosshair/Cursor mode
    //    (ignore Ctrl+Shift additive marquee select, Alt+Shift, or Shift+Drag on a selected drawing's anchor handle)
    if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const hitTol = e.pointerType === 'touch' ? 16 : 8;
      let hitSelectedAnchor = false;
      if (selectedSet.size > 0) {
        const symbolDrawings = getInteractiveSymbolDrawings();
        for (const d of symbolDrawings) {
          if (!selectedSet.has(d.id) || d.locked) continue;
          const res = hitTestDrawing(d, { x: info.x, y: info.y }, info.mapper, hitTol, true);
          if (res.hit && res.anchorIndex >= 0) {
            hitSelectedAnchor = true;
            break;
          }
        }
      }
      if (!hitSelectedAnchor) {
        e.stopPropagation();
        e.preventDefault();
        measureDraftRef.current = createDrawingObject('measure', pane.symbol, [info.point, info.point], 999);
        measureLockedRef.current = false;
        redrawOverlay();
        return;
      }
    }

    // 3. Ctrl/Cmd + Left-Click & Drag -> TradingView Marquee Multi-Selection (or Ctrl+Click toggle)
    if (e.ctrlKey || e.metaKey) {
      e.stopPropagation();
      e.preventDefault();
      const symbolDrawings = getInteractiveSymbolDrawings();
      const hitTol = e.pointerType === 'touch' ? 16 : 8;
      let clickedId: string | null = null;
      for (const d of symbolDrawings) {
        if (hitTestDrawing(d, { x: info.x, y: info.y }, info.mapper, hitTol, selectedSet.has(d.id)).hit) {
          clickedId = d.id;
          break;
        }
      }
      beginMarqueeSelection(info.x, info.y, e.shiftKey, currentSelectedIds, clickedId);
      return;
    }

    // 4. Two-pass hit-testing priority: selected handles ALWAYS win over bodies
    const symbolDrawings = getInteractiveSymbolDrawings();

    if (symbolDrawings.length === 0) {
      if (currentSelectedIds.length > 0) selectDrawings([]);
      return;
    }

    const hitTol = e.pointerType === 'touch' ? 16 : 8;
    let matchedDrawing: DrawingObject | null = null;
    let matchedAnchor = -1;

    // Pass 1: Selected unlocked drawing anchor handles (highest priority)
    if (selectedSet.size > 0) {
      for (const d of symbolDrawings) {
        if (!selectedSet.has(d.id) || d.locked) continue;
        const hit = hitTestDrawing(d, { x: info.x, y: info.y }, info.mapper, hitTol, true);
        if (hit.hit && hit.anchorIndex >= 0) {
          matchedDrawing = d;
          matchedAnchor = hit.anchorIndex;
          break;
        }
      }
    }

    // Pass 2: Any drawing body (selected drawings checked before unselected)
    if (!matchedDrawing) {
      const ordered =
        selectedSet.size > 0
          ? [
              ...symbolDrawings.filter((d) => selectedSet.has(d.id)),
              ...symbolDrawings.filter((d) => !selectedSet.has(d.id)),
            ]
          : symbolDrawings;
      for (const d of ordered) {
        const isAlreadySelected = selectedSet.has(d.id);
        const hit = hitTestDrawing(d, { x: info.x, y: info.y }, info.mapper, hitTol, isAlreadySelected);
        if (hit.hit) {
          matchedDrawing = d;
          matchedAnchor = hit.anchorIndex;
          break;
        }
      }
    }

    if (matchedDrawing) {
      // Intercept BEFORE Lightweight Charts receives the pointerdown so the chart does NOT pan!
      e.stopPropagation();
      e.preventDefault();

      const preDragSnapshot = stNow.drawings;
      const isAlreadySelected = selectedSet.has(matchedDrawing.id);

      // If clicking the body of a drawing that is already part of a multi-selection, drag ALL selected drawings together!
      if (isAlreadySelected && currentSelectedIds.length > 1 && matchedAnchor === -1) {
        const selectedObjs = symbolDrawings.filter((item) => selectedSet.has(item.id));
        beginMultiDrawingDragSession(selectedObjs, info.rawPoint, preDragSnapshot, info.x);
        return;
      }

      selectDrawing(matchedDrawing.id);

      if (matchedDrawing.locked) {
        redrawOverlay();
        return;
      }

      // Alt+Drag clones drawing in-place and immediately drags the clone
      if (e.altKey) {
        const cloneId = duplicateDrawing(matchedDrawing.id, { offset: false });
        const cloned = cloneId
          ? useTradingStore.getState().drawings.find((item) => item.id === cloneId)
          : null;
        if (cloned) {
          beginDrawingDragSession(cloned, -1, info.rawPoint, preDragSnapshot, info.x);
        }
        return;
      }

      beginDrawingDragSession(matchedDrawing, matchedAnchor, info.rawPoint, preDragSnapshot, info.x);
      return;
    }

    if (currentSelectedIds.length > 0) {
      selectDrawings([]);
    }
  };

  // Prevent LWC's internal mousedown pan handler when we just intercepted a drawing drag on pointerdown
  const handleViewportMouseDownCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isCursorDraggingRef.current) {
      e.stopPropagation();
    }
  };

  // Non-blocking hover tracking for TradingView hover handles, cursor feedback, and live Shift+Click Measure Ruler
  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isDrawingMode || replayPickingBar || dragStateRef.current) return;

    const info = getPointerInfo(e, { allowTempMagnet: false });
    if (!info) return;

    const plotW = info.mapper.plotWidth ?? Math.max(80, info.mapper.width - 68);
    const plotH = info.mapper.plotHeight ?? Math.max(80, info.mapper.height - 28);
    if (info.x >= plotW - 4 && info.y < plotH) {
      if (hoverCursor !== 'ns-resize') setHoverCursor('ns-resize');
      return;
    }
    if (hoverCursor === 'ns-resize') {
      setHoverCursor('');
    }

    if (measureDraftRef.current && !measureLockedRef.current) {
      measureDraftRef.current = {
        ...measureDraftRef.current,
        points: [measureDraftRef.current.points[0], info.point],
      };
      scheduleOverlayRedrawRef.current();
      return;
    }

    const symbolDrawings = getInteractiveSymbolDrawings();
    if (symbolDrawings.length === 0) {
      if (hoveredDrawingRef.current.id !== null) {
        hoveredDrawingRef.current = { id: null, anchorIndex: -1, cursor: '' };
        setHoverCursor('');
        scheduleOverlayRedrawRef.current();
      }
      return;
    }

    const stHover = useTradingStore.getState();
    const selectedId = stHover.selectedDrawingId;
    const selectedHoverSet = new Set(
      stHover.selectedDrawingIds.length > 0
        ? stHover.selectedDrawingIds
        : selectedId
        ? [selectedId]
        : []
    );
    const ordered =
      selectedHoverSet.size > 0
        ? [
            ...symbolDrawings.filter((d) => selectedHoverSet.has(d.id)),
            ...symbolDrawings.filter((d) => !selectedHoverSet.has(d.id)),
          ]
        : symbolDrawings;

    let nextId: string | null = null;
    let nextAnchor = -1;
    let nextCursor = '';

    for (const d of ordered) {
      const hit = hitTestDrawing(d, { x: info.x, y: info.y }, info.mapper, 8, selectedHoverSet.has(d.id));
      if (hit.hit) {
        nextId = d.id;
        nextAnchor = hit.anchorIndex;
        nextCursor = d.locked ? 'pointer' : hit.cursor;
        break;
      }
    }

    const prev = hoveredDrawingRef.current;
    if (prev.id !== nextId || prev.anchorIndex !== nextAnchor || prev.cursor !== nextCursor) {
      hoveredDrawingRef.current = { id: nextId, anchorIndex: nextAnchor, cursor: nextCursor };
      if (prev.cursor !== nextCursor) {
        setHoverCursor(nextCursor);
      }
      scheduleOverlayRedrawRef.current();
    }
  };

  const handleViewportPointerLeave = () => {
    axisHoverRef.current = null;
    const btn = axisPlusBtnRef.current;
    if (btn) {
      btn.style.opacity = '0';
      btn.style.pointerEvents = 'none';
    }
    if (
      replayHoverXRef.current !== null ||
      hoveredDrawingRef.current.id !== null ||
      magnetSnapRef.current !== null ||
      hoverCursor !== ''
    ) {
      replayHoverXRef.current = null;
      hoveredDrawingRef.current = { id: null, anchorIndex: -1, cursor: '' };
      magnetSnapRef.current = null;
      setHoverCursor('');
      scheduleOverlayRedrawRef.current();
    }
  };

  // Double-click any drawing to open TradingView Drawing Settings Modal
  const handleViewportDoubleClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isDrawingMode || replayPickingBar) return;
    const target = e.target as HTMLElement | null;
    if (target && target.closest('button, input, select, a')) return;

    const info = getPointerInfo(e, { allowTempMagnet: false });
    if (!info) return;

    const symbolDrawings = getInteractiveSymbolDrawings();
    for (const d of symbolDrawings) {
      if (hitTestDrawing(d, { x: info.x, y: info.y }, info.mapper).hit) {
        e.stopPropagation();
        e.preventDefault();
        selectDrawing(d.id);
        setEditingDrawingSettingsId(d.id);
        return;
      }
    }
  };

  const resetChartView = () => {
    const chart = chartApiRef.current;
    if (!chart || displayCandles.length === 0) return;
    pendingTfSwitchAreaRef.current = null;
    cancelZoomAnimRef.current();
    if (realCandlesState.isHistoricalWindow || activeWindowEndSec != null) {
      pendingRangeAnchorRef.current = null;
      lastViewKeyRef.current = '';
      setHistoryWindow({
        key: historyBaseKey,
        lookbackDays: DEFAULT_LOOKBACK_DAYS[pane.timeframe],
        windowEndSec: null,
      });
      setRetryToken((n) => n + 1);
      setActiveRangePreset(null);
      setContextMenu(null);
      return;
    }
    const ps = chart.priceScale('right');
    try {
      ps.setAutoScale(true);
    } catch {
      // ignore
    }
    ps.applyOptions({ autoScale: true });
    setPaneAutoScale(pane.id, true);
    const hostW = chartHostRef.current?.clientWidth || 900;
    const plotW = Math.max(200, hostW - lastAxisWidthRef.current);
    const targetRange = computeTimeframeSwitchRange({
      candles: displayCandles,
      plotWidth: plotW,
      wasAtLatestEdge: true,
      rightOffsetBars: chartSettings.rightOffset ?? 12,
    });
    isUpdatingRangeRef.current = true;
    chart.timeScale().setVisibleLogicalRange(targetRange);
    recordViewportSnapshot(
      displayCandles,
      pane.timeframe,
      targetRange,
      pane.symbol,
      replayActive,
      replayJumpSeq,
      false
    );
    scheduleRangeUpdateClear(40);
    startLiveOverlaySync(500, true);
    setActiveRangePreset(null);
    setContextMenu(null);
  };

  // Lightweight 30s tick for the Session status pill (the 1s bottom-right clock ticks inside ChartBottomStrip)
  useEffect(() => {
    const id = window.setInterval(() => {
      setSessionMinuteTick(Math.floor(Date.now() / 60000));
    }, 30_000);
    return () => window.clearInterval(id);
  }, []);

  // Listen to global Reset Chart View shortcut (Shift+R / Command Palette) for the active pane
  const prevResetSeqRef = useRef(resetChartSeq);
  useEffect(() => {
    if (resetChartSeq === prevResetSeqRef.current) return;
    prevResetSeqRef.current = resetChartSeq;
    if (isActive) {
      resetChartView();
    }
  });

  // Listen to global TradingView chart navigation hotkeys (Arrow scroll, Ctrl+Arrow jump/zoom, Alt+Shift+Arrow first/last)
  const prevChartNavSeqRef = useRef(chartNavEvent?.seq ?? 0);
  useEffect(() => {
    if (!chartNavEvent || chartNavEvent.seq === prevChartNavSeqRef.current) return;
    prevChartNavSeqRef.current = chartNavEvent.seq;
    if (chartNavEvent.paneId !== pane.id) return;
    const chart = chartApiRef.current;
    if (!chart) return;
    const ts = chart.timeScale();
    const lr = ts.getVisibleLogicalRange();
    const total = candlesRef.current.length;
    if (!lr || total === 0) return;

    const span = lr.to - lr.from;
    const act = chartNavEvent.action;
    let nextRange: { from: number; to: number } | null = null;
    if (act === 'scroll_left') {
      nextRange = { from: lr.from - 10, to: lr.to - 10 };
    } else if (act === 'scroll_right') {
      nextRange = { from: lr.from + 10, to: lr.to + 10 };
    } else if (act === 'jump_left') {
      const step = Math.max(25, Math.round(span * 0.45));
      nextRange = { from: lr.from - step, to: lr.to - step };
    } else if (act === 'jump_right') {
      const step = Math.max(25, Math.round(span * 0.45));
      nextRange = { from: lr.from + step, to: lr.to + step };
    } else if (act === 'zoom_in') {
      const nextSpan = Math.max(8, span * 0.78);
      nextRange = { from: lr.to - nextSpan, to: lr.to };
    } else if (act === 'zoom_out') {
      const nextSpan = Math.min(4000, span * 1.28);
      nextRange = { from: lr.to - nextSpan, to: lr.to };
    } else if (act === 'jump_first') {
      const w = Math.max(20, Math.min(span, 120));
      nextRange = { from: -4, to: w - 4 };
    } else if (act === 'jump_last') {
      const w = Math.max(20, Math.min(span, 120));
      nextRange = { from: Math.max(-4, total - w + 10), to: total + 10 };
    }
    if (nextRange) {
      ts.setVisibleLogicalRange(nextRange);
      const ctx = paneContextRef.current;
      recordViewportSnapshot(
        candlesRef.current,
        candlesTimeframeRef.current,
        nextRange,
        ctx.symbol,
        ctx.replayActive,
        useTradingStore.getState().replayJumpSeq,
        ctx.isHistoricalWindow
      );
    }
    startLiveOverlaySyncRef.current(280, true);
  }, [chartNavEvent, pane.id, recordViewportSnapshot]);

  // Listen to global chartJumpEvent (e.g. clicking a Trade/Order/Alert to locate its timestamp without enabling Bar Replay)
  const prevChartJumpSeqRef = useRef(chartJumpEvent?.seq ?? 0);
  useEffect(() => {
    if (!chartJumpEvent || chartJumpEvent.seq === prevChartJumpSeqRef.current) return;
    prevChartJumpSeqRef.current = chartJumpEvent.seq;
    if (chartJumpEvent.paneId !== pane.id) return;
    const targetTs = chartJumpEvent.timestamp;
    const chart = chartApiRef.current;
    const candles = candlesRef.current;
    if (
      chart &&
      candles.length > 0 &&
      targetTs >= candles[0].time &&
      targetTs <= candles[candles.length - 1].time
    ) {
      const targetIdx = findNearestCandleIndexByTime(candles, targetTs);
      const curRange = chart.timeScale().getVisibleLogicalRange();
      const span =
        curRange && Number.isFinite(curRange.to - curRange.from) && curRange.to - curRange.from >= 20
          ? Math.min(400, Math.max(40, curRange.to - curRange.from))
          : 120;
      const half = span / 2;
      const nextRange = {
        from: Math.max(-4, targetIdx - half),
        to: targetIdx + half,
      };
      isUpdatingRangeRef.current = true;
      chart.priceScale('right').applyOptions({ autoScale: true });
      setPaneAutoScale(pane.id, true);
      chart.timeScale().setVisibleLogicalRange(nextRange);
      const ctx = paneContextRef.current;
      recordViewportSnapshot(
        candles,
        candlesTimeframeRef.current,
        nextRange,
        ctx.symbol,
        ctx.replayActive,
        useTradingStore.getState().replayJumpSeq,
        ctx.isHistoricalWindow
      );
      scheduleRangeUpdateClear(40);
      scheduleOverlayRedrawRef.current(true);
      startLiveOverlaySyncRef.current(500, true);
      return;
    }

    if (provenance === 'real' && (candles.length === 0 || targetTs < candles[0].time)) {
      const tfSec = TIMEFRAME_SECONDS[pane.timeframe];
      const halfWindowSec = Math.max(tfSec * 300, 86400);
      const fromTs = Math.max(0, Math.floor(targetTs - halfWindowSec));
      const toTs = Math.floor(targetTs + halfWindowSec);
      pendingJumpTsRef.current = targetTs;
      setIsLoadingCandles(true);
      void fetchChartCandlesRange({
        symbol: pane.symbol,
        tf: pane.timeframe,
        from: fromTs,
        to: toTs,
      })
        .then((res) => {
          setIsLoadingCandles(false);
          if (res.candles.length > 0) {
            setRealCandlesState({
              symbol: pane.symbol,
              timeframe: pane.timeframe,
              replayActive,
              replayJumpSeq,
              candles: res.candles,
              isHistoricalWindow: true,
            });
          } else {
            pendingJumpTsRef.current = null;
          }
        })
        .catch(() => {
          setIsLoadingCandles(false);
          pendingJumpTsRef.current = null;
        });
    }
  }, [chartJumpEvent, pane.id, pane.symbol, pane.timeframe, provenance, replayActive, replayJumpSeq, setPaneAutoScale, scheduleRangeUpdateClear, recordViewportSnapshot]);

  const sessionStatus = useMemo(() => {
    const ts =
      replayActive && replayTimestamp != null
        ? replayTimestamp
        : Math.floor(Date.now() / 1000);
    return getSessionStatus(ts);
  }, [replayActive, replayTimestamp, sessionMinuteTick]);

  const quickLots = quickOrderLotsBySymbol[pane.symbol] ?? 0.1;
  const activeSizeMode = orderPanelPrefs.sizeMode ?? (quickOrderMode === 'risk' ? 'risk_pct' : 'lots');
  const syncedSizeShortLabel =
    activeSizeMode === 'risk_pct'
      ? `${orderPanelPrefs.riskValue || 1}%`
      : activeSizeMode === 'risk_usd'
      ? `$${orderPanelPrefs.riskValue || 100}`
      : quickLots.toFixed(2);
  const syncedBracketSummary = [
    orderPanelPrefs.slEnabled && orderPanelPrefs.slPips > 0 ? `SL ${orderPanelPrefs.slPips}p` : null,
    orderPanelPrefs.tpEnabled && orderPanelPrefs.tpPips > 0 ? `TP ${orderPanelPrefs.tpPips}p` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  // Shared unified order executor used identically by 1-Click buttons, Price Scale '+', and Right-Click menu
  const executeSyncedChartOrder = (params: {
    side: 'buy' | 'sell';
    orderType: 'market' | 'limit' | 'stop';
    entryPrice: number;
    source: string;
  }) => {
    const { side, orderType, entryPrice, source } = params;
    const st = useTradingStore.getState();
    const prefs = st.orderPanelPrefs;
    const lotsForSym = st.quickOrderLotsBySymbol[pane.symbol] ?? 0.1;
    const mode = prefs.sizeMode ?? (st.quickOrderMode === 'risk' ? 'risk_pct' : 'lots');
    const roundedEntry = Number(toMarketPrice(entryPrice).toFixed(spec.decimals));

    const slDist = pipsToPrice(Math.max(0, prefs.slPips || 0), pane.symbol);
    const tpDist = pipsToPrice(Math.max(0, prefs.tpPips || 0), pane.symbol);
    const sl =
      prefs.slEnabled && slDist > 0
        ? Number(Math.max(spec.tickSize, side === 'buy' ? roundedEntry - slDist : roundedEntry + slDist).toFixed(spec.decimals))
        : null;
    const tp =
      prefs.tpEnabled && tpDist > 0
        ? Number(Math.max(spec.tickSize, side === 'buy' ? roundedEntry + tpDist : roundedEntry - tpDist).toFixed(spec.decimals))
        : null;

    // Respect Exness One-Click Trading setting: if disabled, open prefilled Order Panel for confirmation
    if (prefs.oneClickTrading === false) {
      openOrderTicketWithDraft({
        symbol: pane.symbol,
        side,
        type: orderType,
        entryPrice: roundedEntry,
        stopLoss: sl,
        takeProfit: tp,
        lots: mode === 'lots' ? lotsForSym : undefined,
      });
      setAxisMenu(null);
      setContextMenu(null);
      return;
    }

    if (mode === 'risk_pct' || mode === 'risk_usd') {
      const riskSl =
        sl ??
        Number(
          Math.max(
            spec.tickSize,
            side === 'buy'
              ? roundedEntry - pipsToPrice(Math.max(1, prefs.slPips || 20), pane.symbol)
              : roundedEntry + pipsToPrice(Math.max(1, prefs.slPips || 20), pane.symbol)
          ).toFixed(spec.decimals)
        );
      placeOrder({
        symbol: pane.symbol,
        side,
        type: orderType,
        entryPrice: orderType === 'market' ? undefined : roundedEntry,
        stopLoss: riskSl,
        takeProfit: tp,
        riskMode: mode === 'risk_usd' ? 'fixed' : 'percent',
        riskValue: prefs.riskValue > 0 ? prefs.riskValue : mode === 'risk_usd' ? 100 : 1,
        timeframe: pane.timeframe,
        tag: prefs.tag?.trim() || source,
        source,
      });
    } else {
      placeOrder({
        symbol: pane.symbol,
        side,
        type: orderType,
        entryPrice: orderType === 'market' ? undefined : roundedEntry,
        stopLoss: sl,
        takeProfit: tp,
        lots: lotsForSym,
        timeframe: pane.timeframe,
        tag: prefs.tag?.trim() || source,
        source,
      });
    }
    setAxisMenu(null);
    setContextMenu(null);
  };

  // TradingView 1-Click Instant Order (top-left SELL / Qty / BUY buttons)
  const handleInstantOrder = (side: 'buy' | 'sell') => {
    const refPx = side === 'buy' ? askPrice : bidPrice;
    executeSyncedChartOrder({
      side,
      orderType: 'market',
      entryPrice: refPx,
      source: '1-Click',
    });
  };

  // Place Limit / Stop order directly at a chart price (from Price-Axis '+' or Right-Click) — 100% synced with 1-Click & Order Panel
  const handlePlacePriceOrder = (
    side: 'buy' | 'sell',
    orderType: 'limit' | 'stop',
    price: number,
    source = 'Price Scale +'
  ) => {
    executeSyncedChartOrder({
      side,
      orderType,
      entryPrice: price,
      source,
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
    const targetSpanSec = cfg.days * 86400;
    const neededLookback = Math.min(1120, Math.max(cfg.days + 5, DEFAULT_LOOKBACK_DAYS[cfg.tf]));
    const targetHistoryKey = `${pane.symbol}_${cfg.tf}_${replayActive ? 1 : 0}_${replayJumpSeq}_${symbolSyncedAt}_${provenance}`;
    pendingQuickRangeRef.current = {
      preset,
      targetTf: cfg.tf,
      fromSec: nowSec - targetSpanSec,
      lookbackDays: neededLookback,
    };
    if (pane.timeframe !== cfg.tf) {
      setPaneTimeframe(pane.id, cfg.tf);
    }
    setHistoryWindow({
      key: targetHistoryKey,
      lookbackDays: neededLookback,
      windowEndSec: null,
    });
    const chart = chartApiRef.current;
    if (
      chart &&
      displayCandles.length > 0 &&
      pane.timeframe === cfg.tf &&
      (provenance !== 'real' ||
        displayCandles[0].time <= nowSec - targetSpanSec ||
        activeLookbackDays >= neededLookback)
    ) {
      pendingQuickRangeRef.current = null;
      cancelZoomAnimRef.current();
      const fromSec = nowSec - targetSpanSec;
      const fromIdx = Math.max(0, findNearestCandleIndexByTime(displayCandles, fromSec));
      const ps = chart.priceScale('right');
      try {
        ps.setAutoScale(true);
      } catch {
        // ignore
      }
      ps.applyOptions({ autoScale: true });
      setPaneAutoScale(pane.id, true);
      isUpdatingRangeRef.current = true;
      chart.timeScale().setVisibleLogicalRange({
        from: fromIdx,
        to: displayCandles.length + 6,
      });
      scheduleRangeUpdateClear(40);
      startLiveOverlaySync(500, true);
    }
  };

  // Shared helper for draggable position/order/alert price lines (prevents listener leaks on pointercancel/unmount)
  const beginPriceLineDrag = (e: React.PointerEvent, onPrice: (price: number) => void) => {
    e.stopPropagation();
    e.preventDefault();
    if (activeDragCleanupRef.current) {
      activeDragCleanupRef.current();
    }
    const startMove = (ev: PointerEvent) => {
      const canvas = overlayCanvasRef.current;
      const series = mainSeriesRef.current;
      if (!canvas || !series) return;
      const rect = hostRectCacheRef.current ?? canvas.getBoundingClientRect();
      const y = ev.clientY - rect.top;
      const price = series.coordinateToPrice(y);
      if (price != null && Number.isFinite(price) && price > 0) {
        onPrice(Number(toMarketPrice(price).toFixed(spec.decimals)));
      }
    };
    const endMove = () => {
      window.removeEventListener('pointermove', startMove);
      window.removeEventListener('pointerup', endMove);
      window.removeEventListener('pointercancel', endMove);
      if (activeDragCleanupRef.current === endMove) {
        activeDragCleanupRef.current = null;
      }
    };
    activeDragCleanupRef.current = endMove;
    window.addEventListener('pointermove', startMove);
    window.addEventListener('pointerup', endMove);
    window.addEventListener('pointercancel', endMove);
  };

  // Interactive draggable SL/TP line handler on chart overlay
  const startDraggingPositionLine = (
    e: React.PointerEvent,
    pos: OpenPosition,
    field: 'stopLoss' | 'takeProfit'
  ) => beginPriceLineDrag(e, (price) => modifyPositionLevels(pos.id, { [field]: price }));

  // Interactive draggable pending order line handler
  const startDraggingPendingOrder = (e: React.PointerEvent, ord: PendingOrder) =>
    beginPriceLineDrag(e, (price) => modifyPendingOrder(ord.id, { entryPrice: price }));

  // Interactive draggable price alert line handler
  const startDraggingAlertLine = (e: React.PointerEvent, alert: PriceAlert) =>
    beginPriceLineDrag(e, (price) => updateAlert(alert.id, { price, active: true }));

  // Open positions, pending orders & active alerts for this symbol
  const symbolPositions = useMemo(
    () => (hidePositions ? [] : positions.filter((p) => p.symbol === pane.symbol)),
    [positions, pane.symbol, hidePositions]
  );
  const symbolPending = useMemo(
    () => (hidePositions ? [] : pendingOrders.filter((o) => o.symbol === pane.symbol)),
    [pendingOrders, pane.symbol, hidePositions]
  );
  const symbolAlerts = useMemo(
    () => alerts.filter((a) => a.symbol === pane.symbol && a.active),
    [alerts, pane.symbol]
  );
  hasPositionOverlaysRef.current =
    symbolPositions.length > 0 || symbolPending.length > 0 || symbolAlerts.length > 0;

  // Legend baseline display candle (latest bar; crosshair hover writes directly to DOM refs with 0 React re-renders)
  const legendCandle = lastCandle;
  const legendPrevCandle = prevCandle;
  const legendBaseClose = legendPrevCandle?.close ?? legendCandle?.open ?? 0;
  const legendChange = legendCandle ? legendCandle.close - legendBaseClose : 0;
  const legendChangePct = legendBaseClose > 0 ? (legendChange / legendBaseClose) * 100 : 0;
  const isBullBar = legendCandle ? legendCandle.close >= legendCandle.open : true;
  const isLegendChangeUp = legendChange >= 0;
  const isLightCanvas = isLightHexColor(chartSettings.backgroundColor);
  const legendPrimaryCls = isLightCanvas ? 'text-[#18181B]' : 'text-[#DBDBDB]';
  const legendMutedCls = isLightCanvas ? 'text-[#52525B]' : 'text-[#9598A1]';
  const legendDotCls = isLightCanvas ? 'text-[#71717A]' : 'text-[#9598A1]';
  legendMetaRef.current = {
    symbol: pane.symbol,
    invertJpyUsd: pane.invertJpyUsd,
    decimals,
    lastCandle: lastCandle ?? null,
    prevCandle: prevCandle ?? null,
    bullColor: chartSettings.bullColor,
    bearColor: chartSettings.bearColor,
  };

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
  const effHalfSpread = isUsdJpySymbol(pane.symbol) && pane.invertJpyUsd ? halfSpreadPx * 0.00004 : halfSpreadPx;
  const hasRealLiveSpread =
    !replayActive &&
    !pane.invertJpyUsd &&
    liveTick?.bid != null &&
    liveTick?.ask != null &&
    liveTick.ask >= liveTick.bid;
  const bidPrice = hasRealLiveSpread ? liveTick!.bid! : currentPrice - effHalfSpread;
  const askPrice = hasRealLiveSpread ? liveTick!.ask! : currentPrice + effHalfSpread;
  const spreadPipsLabel = hasRealLiveSpread
    ? ((liveTick!.ask! - liveTick!.bid!) / spec.pipSize).toFixed(1)
    : frictions[pane.symbol].spreadPips.toFixed(1);

  const sellBtnRef = useRef<HTMLButtonElement | null>(null);
  const buyBtnRef = useRef<HTMLButtonElement | null>(null);
  const prevTickRef = useRef<{ symbol: string; price: number } | null>(null);

  useEffect(() => {
    const prev = prevTickRef.current;
    prevTickRef.current = { symbol: pane.symbol, price: currentPrice };
    if (!prev || prev.symbol !== pane.symbol || prev.price === currentPrice) return;
    const isUp = currentPrice > prev.price;
    const el = isUp ? buyBtnRef.current : sellBtnRef.current;
    if (!el) return;
    const cls = isUp ? 'tv-tick-up' : 'tv-tick-down';
    el.classList.remove('tv-tick-up', 'tv-tick-down');
    void el.offsetWidth;
    el.classList.add(cls);
  }, [pane.symbol, currentPrice]);

  return (
    <div
      ref={containerRef}
      data-testid={`chart-pane-${pane.id}`}
      data-symbol={pane.symbol}
      data-timeframe={pane.timeframe}
      data-bars-loaded={displayCandles.length}
      data-last-time={lastCandle?.time ?? ''}
      data-last-close={lastCandle?.close ?? ''}
      onContextMenu={(e) => {
        e.preventDefault();
        // TradingView behavior: right-click cancels active unfinished drawing draft / measure / zoom box first
        if (
          draftDrawingRef.current ||
          measureDraftRef.current ||
          zoomBoxRef.current ||
          dragStateRef.current?.type === 'freehand'
        ) {
          draftDrawingRef.current = null;
          draftClickStartRef.current = null;
          measureDraftRef.current = null;
          measureLockedRef.current = false;
          zoomBoxRef.current = null;
          magnetSnapRef.current = null;
          if (dragStateRef.current?.type === 'freehand') {
            dragStateRef.current = null;
            lastFreehandScreenRef.current = null;
          }
          scheduleOverlayRedrawRef.current();
          return;
        }
        const info = getPointerInfo(e, { allowTempMagnet: false });
        let hitDrawingId: string | null = null;
        if (info) {
          const symbolDrawings = getInteractiveSymbolDrawings();
          const currentSel = useTradingStore.getState().selectedDrawingIds;
          for (const d of symbolDrawings) {
            if (hitTestDrawing(d, { x: info.x, y: info.y }, info.mapper).hit) {
              hitDrawingId = d.id;
              if (!currentSel.includes(d.id)) {
                selectDrawing(d.id);
              }
              break;
            }
          }
        }
        setAxisMenu(null);
        setQuickQtyOpen(false);
        setContextMenu({
          x: e.clientX,
          y: e.clientY,
          drawingId: hitDrawingId,
          price: info?.point?.price ?? null,
        });
      }}
      style={{ backgroundColor: chartSettings.backgroundColor }}
      className={`relative flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden select-none-canvas ${
        layoutMode !== '1'
          ? isActive
            ? 'ring-1 ring-inset ring-[#2962FF]/75'
            : 'ring-1 ring-inset ring-transparent opacity-95'
          : ''
      }`}
    >
      {/* Main Chart Canvas Viewport */}
      <div
        onPointerDownCapture={handleViewportPointerDownCapture}
        onMouseDownCapture={handleViewportMouseDownCapture}
        onPointerMove={handleViewportPointerMove}
        onPointerLeave={handleViewportPointerLeave}
        onDoubleClickCapture={handleViewportDoubleClickCapture}
        style={!isDrawingMode && hoverCursor ? { cursor: hoverCursor } : undefined}
        className={`relative flex-1 min-w-0 min-h-0 overflow-hidden touch-none overscroll-none ${cursorClass}`}
      >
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
            className="absolute inset-0 z-[15] flex items-center justify-center p-4 bg-[#0F0F0F]/92"
          >
            <div className="max-w-md w-full bg-[#1E1E1E] border border-[#2E2E2E] rounded-md p-5 space-y-3 shadow-2xl">
              <div className="flex items-center gap-2 text-[#F2F2F2] font-semibold text-sm">
                <AlertTriangle className="w-4 h-4 text-[#FBC02D] shrink-0" />
                {candleLoadError
                  ? `Unable to load ${isBlindMasked ? 'Blind Replay' : displayTicker}`
                  : `No market data loaded for ${isBlindMasked ? 'Blind Replay' : displayTicker}`}
              </div>
              <p className="text-xs text-[#9598A1] leading-relaxed">
                {candleLoadError ? (
                  candleLoadError
                ) : (
                  <>
                    Historical data is unavailable for this instrument right now (possibly due to a
                    temporary network issue). Tap Retry to reload, or open Data Manager to sync or
                    import a CSV.
                  </>
                )}
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setCandleLoadError(null);
                    if (provenance === 'none') {
                      void useTradingStore.getState().refreshServerDatasets({ selectFirstReal: false });
                    }
                    setRetryToken((v) => v + 1);
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white text-xs font-medium"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => setActiveModal('data_manager')}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#2E2E2E] hover:bg-[#3A3A3A] text-[#DBDBDB] text-xs font-medium"
                >
                  <Database className="w-3.5 h-3.5" />
                  Open Data Manager
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Background Watermark (TradingView style: subtle symbol + interval) */}
        {chartSettings.showWatermark && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center z-0 overflow-hidden"
          >
            <span
              style={{
                color: hexToRgba(
                  chartSettings.watermarkColor ?? '#DBDBDB',
                  chartSettings.watermarkOpacity ?? 0.05
                ),
              }}
              className="text-[48px] sm:text-[68px] font-semibold tracking-tight leading-none"
            >
              {isBlindMasked ? 'BLIND REPLAY' : `${displayTicker.replace('/', '')}, ${pane.timeframe}`}
            </span>
          </div>
        )}

        {/* Lightweight Charts v5 Container */}
        <div ref={chartHostRef} className="w-full h-full relative z-[1] touch-none overscroll-none" />

        {/* Synced 60 FPS Drawing & Overlay Canvas (always pointer-events-none; interaction layer sits strictly over Pane 0) */}
        <canvas
          ref={overlayCanvasRef}
          data-testid={`drawing-canvas-${pane.id}`}
          className="chart-gpu-layer absolute inset-0 w-full h-full z-[5] touch-none pointer-events-none"
        />
        {isDrawingMode && !replayPickingBar && (
          <div
            data-testid={`drawing-layer-${pane.id}`}
            style={{
              top: 0,
              left: 0,
              width: paneLayout.plotWidth,
              height: paneLayout.pane0Height,
            }}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={handleCanvasPointerUp}
            onPointerCancel={handleCanvasPointerUp}
            onDoubleClick={handleCanvasDoubleClick}
            className="absolute z-[5] touch-none pointer-events-auto"
          />
        )}

        {/* Top-Left Legend + 1-Click Buy/Sell + Interactive Indicators (TradingView layout) */}
        <div className="pointer-events-none absolute top-2 left-3 z-[6] flex flex-col gap-1.5 max-w-[calc(100%-86px)] sm:max-w-[calc(100%-110px)]">
          {/* Row 1: Symbol Description · TF · Exchange · Status Dot + OHLC + Change */}
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13px] leading-[1.35]">
            {chartSettings.showSymbolTitle !== false && (
              isBlindMasked ? (
                <span className="text-[#F7A600] text-[13px] font-medium">
                  Hidden · {pane.timeframe}
                </span>
              ) : (
                <>
                  <span className={`font-medium ${legendPrimaryCls} text-[14px] hidden sm:inline`}>
                    {spec.displayName}
                  </span>
                  <span className={`font-medium ${legendPrimaryCls} text-[14px] sm:hidden`}>
                    {displayTicker.replace('/', '')}
                  </span>
                  <span className={legendDotCls}>·</span>
                  <span className={`${legendPrimaryCls} text-[13px]`}>{pane.timeframe}</span>
                  <span className={`${legendDotCls} ${spec.exchange === 'SAXO' ? '' : 'hidden sm:inline'}`}>·</span>
                  {spec.exchange === 'SAXO' ? (
                    <span className="px-1.5 py-px rounded bg-[#0EA5E9]/18 text-[#38BDF8] border border-[#0EA5E9]/35 text-[10.5px] font-semibold uppercase tracking-wide leading-tight">
                      SAXO
                    </span>
                  ) : (
                    <span className={`${legendMutedCls} text-[13px] hidden sm:inline`}>{spec.exchange}</span>
                  )}
                </>
              )
            )}
            {!isBlindMasked && chartSettings.showMarketStatus !== false && (
              <div className="pointer-events-auto inline-flex items-center ml-0.5">
                <ProvenanceBadge symbol={pane.symbol} compact />
              </div>
            )}
            {isUsdJpySymbol(pane.symbol) && pane.invertJpyUsd && !isBlindMasked && (
              <span className="text-[11px] text-[#2962FF]">Inverted</span>
            )}
            {replayActive && (
              <span className="text-[11px] text-[#F7A600]">Replay</span>
            )}
            {viewingRunId && (
              <span className="text-[11px] text-[#2962FF]">Viewing run</span>
            )}
            {legendCandle && (
              <div
                style={{ contain: 'layout style' }}
                className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] tabular-nums ml-1"
              >
                {chartSettings.showOhlcValues !== false && (
                  <>
                    <span className={legendMutedCls}>
                      O
                      <span
                        ref={legendORef}
                        style={{ color: isBullBar ? chartSettings.bullColor : chartSettings.bearColor }}
                        className="ml-0.5"
                      >
                        {formatPrice(legendCandle.open, pane.symbol, pane.invertJpyUsd)}
                      </span>
                    </span>
                    <span className={legendMutedCls}>
                      H
                      <span
                        ref={legendHRef}
                        style={{ color: isBullBar ? chartSettings.bullColor : chartSettings.bearColor }}
                        className="ml-0.5"
                      >
                        {formatPrice(legendCandle.high, pane.symbol, pane.invertJpyUsd)}
                      </span>
                    </span>
                    <span className={legendMutedCls}>
                      L
                      <span
                        ref={legendLRef}
                        style={{ color: isBullBar ? chartSettings.bullColor : chartSettings.bearColor }}
                        className="ml-0.5"
                      >
                        {formatPrice(legendCandle.low, pane.symbol, pane.invertJpyUsd)}
                      </span>
                    </span>
                    <span className={legendMutedCls}>
                      C
                      <span
                        ref={legendCRef}
                        style={{ color: isBullBar ? chartSettings.bullColor : chartSettings.bearColor }}
                        className="ml-0.5"
                      >
                        {formatPrice(legendCandle.close, pane.symbol, pane.invertJpyUsd)}
                      </span>
                    </span>
                  </>
                )}
                {chartSettings.showBarChangeValues !== false && (
                  <span
                    ref={legendChgRef}
                    style={{ color: isLegendChangeUp ? chartSettings.bullColor : chartSettings.bearColor }}
                  >
                    {`${isLegendChangeUp ? '+' : ''}${legendChange.toFixed(decimals > 2 ? Math.min(5, decimals) : 2)} (${isLegendChangeUp ? '+' : ''}${legendChangePct.toFixed(2)}%)`}
                  </span>
                )}
                {chartSettings.showVolumeInLegend !== false && (
                  <span
                    ref={legendVolWrapRef}
                    style={legendCandle.volume > 0 ? undefined : { display: 'none' }}
                    className={`${legendMutedCls} hidden md:inline`}
                  >
                    Vol{' '}
                    <span
                      ref={legendVolRef}
                      style={{ color: isBullBar ? chartSettings.bullColor : chartSettings.bearColor }}
                    >
                      {legendCandle.volume >= 1000
                        ? `${(legendCandle.volume / 1000).toFixed(2)}K`
                        : Number(legendCandle.volume.toFixed(2)).toLocaleString()}
                    </span>
                  </span>
                )}
                {countdownText && (
                  <span className={`${legendMutedCls} ml-1 hidden lg:inline`}>{countdownText}</span>
                )}
              </div>
            )}
          </div>

          {/* Row 2: TradingView 1-Click SELL | Qty & Spread | BUY Buttons */}
          {chartSettings.showBuySellButtons !== false && (() => {
            const bidSplit = splitTradingViewPrice(bidPrice, pane.symbol, pane.invertJpyUsd);
            const askSplit = splitTradingViewPrice(askPrice, pane.symbol, pane.invertJpyUsd);
            return (
              <div className="pointer-events-auto relative flex items-center gap-1 w-fit">
                <button
                  ref={sellBtnRef}
                  type="button"
                  data-testid={`instant-sell-${pane.id}`}
                  onClick={() => handleInstantOrder('sell')}
                  title={`Sell Market · ${syncedSizeShortLabel}${syncedBracketSummary ? ` (${syncedBracketSummary})` : ''}`}
                  className={`group flex flex-col items-center justify-center min-w-[68px] sm:min-w-[88px] px-1.5 sm:px-2.5 py-[3px] rounded border border-[#F23645] text-[#F23645] hover:bg-[#F23645] hover:text-white transition-colors leading-[1.15] ${
                    isLightCanvas ? 'bg-white/95' : 'bg-[#0D0D0D]/95'
                  }`}
                >
                  <span className="tabular-nums flex items-baseline">
                    <span className="text-[11px] opacity-90">{bidSplit.prefix}</span>
                    <span className="text-[14px] font-semibold">{bidSplit.big}</span>
                    {bidSplit.sup && (
                      <span className="text-[9.5px] -translate-y-0.5 ml-px">{bidSplit.sup}</span>
                    )}
                  </span>
                  <span className="text-[9.5px] font-semibold tracking-wide opacity-90">SELL</span>
                </button>

                {/* Center Quantity / Spread Pill (TradingView Instant Order Size) */}
                <div data-chart-popover="true" className="relative flex flex-col items-center">
                  <button
                    type="button"
                    data-testid={`instant-qty-${pane.id}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setAxisMenu(null);
                      setContextMenu(null);
                      setQuickQtyOpen((v) => !v);
                    }}
                    title={`Synced order size (${syncedSizeShortLabel}${syncedBracketSummary ? ` · ${syncedBracketSummary}` : ''}) — applies to 1-Click, Price Scale '+', and Order Panel`}
                    className={`h-[24px] min-w-[46px] px-1.5 rounded border text-[11px] font-medium tabular-nums flex items-center justify-center gap-0.5 transition-colors ${
                      isLightCanvas
                        ? 'bg-white/95 hover:bg-[#F4F4F5] border-[#D4D4D8] text-[#18181B]'
                        : 'bg-[#1E1E1E]/95 hover:bg-[#2E2E2E] border-[#2E2E2E] text-[#F2F2F2]'
                    }`}
                  >
                    <span>{syncedSizeShortLabel}</span>
                    <ChevronDown className="w-2.5 h-2.5 text-[#9598A1]" />
                  </button>
                  <span
                    title="Live spread (pips)"
                    className={`text-[9.5px] tabular-nums leading-none mt-0.5 select-none ${legendMutedCls}`}
                  >
                    {spreadPipsLabel}
                  </span>

                  {quickQtyOpen && (
                    <div
                      onMouseDown={(e) => e.stopPropagation()}
                      className="tv-menu absolute left-0 sm:left-1/2 sm:-translate-x-1/2 top-full mt-1.5 w-60 max-w-[calc(100vw-24px)] p-2.5 z-40 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-1 text-[11px] text-[#9598A1]">
                        <span>Synced Size</span>
                        <div className="flex bg-[#0F0F0F] border border-[#2E2E2E] rounded p-0.5 text-[10px]">
                          {(
                            [
                              ['lots', 'Lots'],
                              ['risk_pct', 'Risk %'],
                              ['risk_usd', 'Risk $'],
                            ] as const
                          ).map(([mId, mLabel]) => (
                            <button
                              key={mId}
                              type="button"
                              onClick={() => updateOrderPanelPrefs({ sizeMode: mId })}
                              className={`px-1.5 py-0.5 rounded transition-colors ${
                                activeSizeMode === mId
                                  ? 'bg-[#2962FF] text-white'
                                  : 'text-[#9598A1] hover:text-[#DBDBDB]'
                              }`}
                            >
                              {mLabel}
                            </button>
                          ))}
                        </div>
                      </div>
                      {activeSizeMode === 'lots' ? (
                        <>
                          <div className="flex items-center bg-[#0F0F0F] border border-[#2E2E2E] rounded overflow-hidden">
                            <button
                              type="button"
                              onClick={() => setQuickOrderLots(pane.symbol, quickLots - spec.lotStep * 5)}
                              className="px-2 py-1 text-[#9598A1] hover:text-[#F2F2F2] hover:bg-[#2E2E2E]"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <input
                              type="number"
                              min={spec.minLot}
                              step={spec.lotStep}
                              value={quickLots}
                              onChange={(e) => {
                                const v = Number(e.target.value);
                                if (Number.isFinite(v) && v > 0) setQuickOrderLots(pane.symbol, v);
                              }}
                              className="w-full bg-transparent text-center text-[12px] tabular-nums text-[#F2F2F2] focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => setQuickOrderLots(pane.symbol, quickLots + spec.lotStep * 5)}
                              className="px-2 py-1 text-[#9598A1] hover:text-[#F2F2F2] hover:bg-[#2E2E2E]"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                          <div className="grid grid-cols-3 gap-1">
                            {[0.01, 0.05, 0.1, 0.25, 0.5, 1].map((v) => (
                              <button
                                key={v}
                                type="button"
                                onClick={() => setQuickOrderLots(pane.symbol, v)}
                                className={`py-0.5 rounded text-[11px] tabular-nums ${
                                  Math.abs(quickLots - v) < 0.001
                                    ? 'bg-[#2962FF] text-white'
                                    : 'bg-[#0F0F0F] text-[#DBDBDB] hover:bg-[#2E2E2E]'
                                }`}
                              >
                                {v}
                              </button>
                            ))}
                          </div>
                        </>
                      ) : (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1">
                            <span className="text-[11px] text-[#9598A1]">
                              {activeSizeMode === 'risk_pct' ? 'Risk %' : 'Risk USD'}
                            </span>
                            <input
                              type="number"
                              min={activeSizeMode === 'risk_pct' ? 0.1 : 5}
                              step={activeSizeMode === 'risk_pct' ? 0.25 : 25}
                              value={orderPanelPrefs.riskValue}
                              onChange={(e) => {
                                const v = Number(e.target.value);
                                if (Number.isFinite(v) && v > 0) updateOrderPanelPrefs({ riskValue: v });
                              }}
                              className="w-20 bg-transparent text-right text-[12px] tabular-nums text-[#F2F2F2] focus:outline-none"
                            />
                          </div>
                          <div className="grid grid-cols-4 gap-1">
                            {(activeSizeMode === 'risk_pct' ? [0.25, 0.5, 1, 2] : [50, 100, 250, 500]).map((v) => (
                              <button
                                key={v}
                                type="button"
                                onClick={() => updateOrderPanelPrefs({ riskValue: v })}
                                className={`py-0.5 rounded text-[10.5px] tabular-nums ${
                                  Math.abs(orderPanelPrefs.riskValue - v) < 0.001
                                    ? 'bg-[#2962FF] text-white'
                                    : 'bg-[#0F0F0F] text-[#DBDBDB] hover:bg-[#2E2E2E]'
                                }`}
                              >
                                {activeSizeMode === 'risk_pct' ? `${v}%` : `$${v}`}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Synced Default SL / TP Brackets */}
                      <div className="border-t border-[#2E2E2E] pt-2 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <label className="flex items-center gap-1.5 text-[#DBDBDB] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={orderPanelPrefs.slEnabled}
                              onChange={(e) => updateOrderPanelPrefs({ slEnabled: e.target.checked })}
                              className="accent-[#2962FF]"
                            />
                            <span>Auto SL</span>
                          </label>
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min={1}
                              step={1}
                              disabled={!orderPanelPrefs.slEnabled}
                              value={orderPanelPrefs.slPips}
                              onChange={(e) =>
                                updateOrderPanelPrefs({ slPips: Math.max(1, Number(e.target.value) || 1) })
                              }
                              className="w-14 h-6 bg-[#0F0F0F] border border-[#2E2E2E] rounded px-1.5 text-right text-[11px] tabular-nums text-[#F2F2F2] disabled:opacity-40"
                            />
                            <span className="text-[10px] text-[#9598A1]">pips</span>
                          </div>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <label className="flex items-center gap-1.5 text-[#DBDBDB] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={orderPanelPrefs.tpEnabled}
                              onChange={(e) => updateOrderPanelPrefs({ tpEnabled: e.target.checked })}
                              className="accent-[#2962FF]"
                            />
                            <span>Auto TP</span>
                          </label>
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min={1}
                              step={1}
                              disabled={!orderPanelPrefs.tpEnabled}
                              value={orderPanelPrefs.tpPips}
                              onChange={(e) =>
                                updateOrderPanelPrefs({ tpPips: Math.max(1, Number(e.target.value) || 1) })
                              }
                              className="w-14 h-6 bg-[#0F0F0F] border border-[#2E2E2E] rounded px-1.5 text-right text-[11px] tabular-nums text-[#F2F2F2] disabled:opacity-40"
                            />
                            <span className="text-[10px] text-[#9598A1]">pips</span>
                          </div>
                        </div>
                        <label className="flex items-center justify-between text-[11px] text-[#DBDBDB] pt-0.5 cursor-pointer">
                          <span>One-Click Execution</span>
                          <input
                            type="checkbox"
                            checked={orderPanelPrefs.oneClickTrading !== false}
                            onChange={(e) =>
                              updateOrderPanelPrefs({ oneClickTrading: e.target.checked })
                            }
                            className="accent-[#2962FF]"
                          />
                        </label>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setQuickQtyOpen(false);
                            openOrderTicketWithDraft({
                              symbol: pane.symbol,
                              side: 'buy',
                              type: 'market',
                              lots: quickLots,
                            });
                          }}
                          className="py-1 rounded bg-[#2E2E2E] hover:bg-[#3D3D3D] text-[11px] text-[#DBDBDB]"
                        >
                          Order Panel…
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setQuickQtyOpen(false);
                            openChartSettingsTab('trading');
                          }}
                          className="py-1 rounded bg-[#2962FF]/15 hover:bg-[#2962FF]/25 border border-[#2962FF]/40 text-[11px] text-[#7CA8FF]"
                        >
                          Trading Settings
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <button
                  ref={buyBtnRef}
                  type="button"
                  data-testid={`instant-buy-${pane.id}`}
                  onClick={() => handleInstantOrder('buy')}
                  title={`Buy Market · ${syncedSizeShortLabel}${syncedBracketSummary ? ` (${syncedBracketSummary})` : ''}`}
                  className={`group flex flex-col items-center justify-center min-w-[68px] sm:min-w-[88px] px-1.5 sm:px-2.5 py-[3px] rounded border border-[#2962FF] text-[#2962FF] hover:bg-[#2962FF] hover:text-white transition-colors leading-[1.15] ${
                    isLightCanvas ? 'bg-white/95' : 'bg-[#0D0D0D]/95'
                  }`}
                >
                  <span className="tabular-nums flex items-baseline">
                    <span className="text-[11px] opacity-90">{askSplit.prefix}</span>
                    <span className="text-[14px] font-semibold">{askSplit.big}</span>
                    {askSplit.sup && (
                      <span className="text-[9.5px] -translate-y-0.5 ml-px">{askSplit.sup}</span>
                    )}
                  </span>
                  <span className="text-[9.5px] font-semibold tracking-wide opacity-90">BUY</span>
                </button>
              </div>
            );
          })()}

          {/* Row 3: TradingView Indicator Legend Rows (hover actions, clean text) */}
          {!hideIndicators && chartSettings.showIndicatorLegend !== false && indicators.length > 0 && (
            <div className="pointer-events-auto flex flex-col items-start gap-0.5">
              {indicatorsExpanded ? (
                <>
                  <div className="flex flex-col items-start gap-0.5">
                    {indicators.map((ind) => {
                      const primaryColor = Object.values(ind.colors)[0] || '#2962FF';
                      return (
                        <div
                          key={ind.id}
                          className={`group/ind flex items-center gap-1.5 px-1.5 py-0.5 -ml-1.5 rounded text-[12px] leading-tight transition-colors ${
                            isLightCanvas ? 'hover:bg-black/5' : 'hover:bg-[#1E1E1E]'
                          }`}
                        >
                          <span
                            className={
                              ind.visible
                                ? legendPrimaryCls
                                : `${legendDotCls} line-through`
                            }
                          >
                            {ind.name}
                          </span>
                          <span
                            className="w-2 h-[2px] rounded-full shrink-0 opacity-85"
                            style={{ backgroundColor: ind.visible ? primaryColor : '#4A4A4A' }}
                          />
                          <div className="flex items-center gap-0.5 opacity-100 sm:opacity-0 sm:group-hover/ind:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity ml-0.5">
                            <button
                              type="button"
                              onClick={() => openIndicatorSettings(ind.type)}
                              title={`Settings for ${ind.name}`}
                              aria-label={`Settings for ${ind.name}`}
                              className="p-0.5 rounded hover:bg-[#2E2E2E] text-[#9598A1] hover:text-[#F2F2F2]"
                            >
                              <SlidersHorizontal className="w-3.5 h-3.5" strokeWidth={1.5} />
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleIndicatorVisibility(ind.id)}
                              title={ind.visible ? `Hide ${ind.name}` : `Show ${ind.name}`}
                              aria-label={`Toggle ${ind.name}`}
                              className="p-0.5 rounded hover:bg-[#2E2E2E] text-[#9598A1] hover:text-[#F2F2F2]"
                            >
                              {ind.visible ? <Eye className="w-3.5 h-3.5" strokeWidth={1.5} /> : <EyeOff className="w-3.5 h-3.5" strokeWidth={1.5} />}
                            </button>
                            <button
                              type="button"
                              onClick={() => removeIndicator(ind.id)}
                              title={`Remove ${ind.name}`}
                              aria-label={`Remove ${ind.name}`}
                              className="p-0.5 rounded hover:bg-[#2E2E2E] text-[#9598A1] hover:text-[#F23645]"
                            >
                              <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => setIndicatorsExpanded(false)}
                    title="Collapse indicator legend"
                    aria-label="Collapse indicator legend"
                    className="w-6 h-5 rounded bg-[#1E1E1E]/80 hover:bg-[#2E2E2E] border border-[#2E2E2E] flex items-center justify-center text-[#9598A1] hover:text-[#F2F2F2] transition-colors mt-0.5"
                  >
                    <ChevronUp className="w-3.5 h-3.5" strokeWidth={1.5} />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setIndicatorsExpanded(true)}
                  title="Expand active indicators"
                  aria-label={`Expand ${indicators.length} active indicators`}
                  className="flex items-center gap-1 px-2 h-6 rounded bg-[#1E1E1E]/90 hover:bg-[#2E2E2E] border border-[#2E2E2E] text-[12px] text-[#DBDBDB] transition-colors mt-0.5"
                >
                  <span className="tabular-nums">{indicators.length}</span>
                  <ChevronDown className="w-3.5 h-3.5 text-[#9598A1]" strokeWidth={1.5} />
                </button>
              )}
            </div>
          )}
        </div>

      {/* Interactive On-Chart Position, Order & Alert Lines (TradingView Style: Drag TP/SL right off Position Pill!) */}
      {seriesApi && (
        <div
          style={{ height: paneLayout.pane0Height }}
          className="pointer-events-none absolute top-0 left-0 right-0 z-[7] overflow-hidden"
        >
          {symbolPositions.map((pos) => {
            const entryY = seriesApi.priceToCoordinate(toDisplayPrice(pos.entryPrice));
            const slY = pos.stopLoss != null ? seriesApi.priceToCoordinate(toDisplayPrice(pos.stopLoss)) : null;
            const tpY = pos.takeProfit != null ? seriesApi.priceToCoordinate(toDisplayPrice(pos.takeProfit)) : null;
            const { pnlUsd, rMultiple } = getPositionUnrealized(pos, toMarketPrice(currentPrice));
            const isWin = pnlUsd >= 0;
            const sideColor = pos.side === 'buy' ? '#2962FF' : '#F23645';

            const slProjected =
              pos.stopLoss != null ? getPositionUnrealized(pos, pos.stopLoss).pnlUsd : null;
            const tpProjected =
              pos.takeProfit != null ? getPositionUnrealized(pos, pos.takeProfit).pnlUsd : null;
            const slDistPips =
              pos.stopLoss != null
                ? Math.abs(priceToPips(pos.entryPrice - pos.stopLoss, pane.symbol))
                : null;
            const tpDistPips =
              pos.takeProfit != null
                ? Math.abs(priceToPips(pos.takeProfit - pos.entryPrice, pane.symbol))
                : null;

            // De-collide TP and SL badge Y coordinates vertically from the Entry pill so buttons are never occluded
            const minGapPx = 28;
            let tpBadgeY: number | null = tpY;
            let slBadgeY: number | null = slY;
            if (entryY != null && tpBadgeY != null && Math.abs(tpBadgeY - entryY) < minGapPx) {
              tpBadgeY = pos.side === 'buy' ? entryY - minGapPx : entryY + minGapPx;
            }
            if (entryY != null && slBadgeY != null && Math.abs(slBadgeY - entryY) < minGapPx) {
              slBadgeY = pos.side === 'buy' ? entryY + minGapPx : entryY - minGapPx;
            }
            if (tpBadgeY != null && slBadgeY != null && Math.abs(tpBadgeY - slBadgeY) < minGapPx) {
              slBadgeY = tpBadgeY >= slBadgeY ? tpBadgeY - minGapPx : tpBadgeY + minGapPx;
            }

            return (
              <React.Fragment key={pos.id}>
                {/* Entry Price Line + TradingView Inline Controls (Qty | P&L | Drag TP | Drag SL | BE | Rev | Close) */}
                {entryY != null && entryY > 8 && entryY < paneLayout.pane0Height - 8 && (
                  <div
                    style={{
                      transform: `translateY(${entryY - 12}px)`,
                      right: paneLayout.rightAxisWidth,
                    }}
                    className="absolute left-0 z-[8] hover:z-[15] flex items-center pointer-events-none"
                  >
                    <div
                      style={{ backgroundColor: sideColor }}
                      className="h-[1px] flex-1 opacity-85"
                    />
                    <div
                      style={{ borderColor: sideColor }}
                      className="pointer-events-auto flex items-center bg-[#131722] border rounded-[4px] text-[11px] tabular-nums shadow-lg overflow-hidden mr-2"
                    >
                      <span
                        style={{ backgroundColor: sideColor }}
                        className="px-2 py-[2px] font-semibold text-white"
                      >
                        {pos.side === 'buy' ? 'BUY' : 'SELL'} {pos.lots.toFixed(2)}
                      </span>
                      <span
                        className={`px-2 py-[2px] font-semibold ${
                          isWin ? 'text-[#089981]' : 'text-[#F23645]'
                        }`}
                      >
                        {isWin ? '+' : ''}${pnlUsd.toFixed(2)}
                        {pos.stopLoss != null ? ` (${rMultiple >= 0 ? '+' : ''}${rMultiple}R)` : ''}
                      </span>
                      <button
                        type="button"
                        onPointerDown={(e) => startDraggingPositionLine(e, pos, 'takeProfit')}
                        title="Drag vertically to set or move Take Profit"
                        className="px-1.5 py-[2px] cursor-ns-resize text-[#089981] hover:bg-[#089981] hover:text-white border-l border-[#2E2E2E] font-medium transition-colors"
                      >
                        TP
                      </button>
                      <button
                        type="button"
                        onPointerDown={(e) => startDraggingPositionLine(e, pos, 'stopLoss')}
                        title="Drag vertically to set or move Stop Loss"
                        className="px-1.5 py-[2px] cursor-ns-resize text-[#F23645] hover:bg-[#F23645] hover:text-white border-l border-[#2E2E2E] font-medium transition-colors"
                      >
                        SL
                      </button>
                      <button
                        type="button"
                        onClick={() => movePositionToBreakeven(pos.id)}
                        title="Move SL to Breakeven"
                        className="px-1.5 py-[2px] text-[#DBDBDB] hover:bg-[#2E2E2E] border-l border-[#2E2E2E]"
                      >
                        BE
                      </button>
                      <button
                        type="button"
                        onClick={() => reversePosition(pos.id)}
                        title="Reverse Position"
                        aria-label="Reverse position"
                        className="px-1.5 py-[2px] text-[#DBDBDB] hover:bg-[#2E2E2E] border-l border-[#2E2E2E] flex items-center"
                      >
                        <ArrowLeftRight className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => closePosition(pos.id, 1)}
                        title="Close Position"
                        aria-label="Close position"
                        className="px-1.5 py-[2px] text-[#9598A1] hover:bg-[#F23645] hover:text-white border-l border-[#2E2E2E] font-semibold"
                      >
                        ×
                      </button>
                    </div>
                  </div>
                )}

                {/* Draggable Stop Loss Line (dashed at exact price; pill de-collided vertically) */}
                {slY != null && slBadgeY != null && slY > 8 && slY < paneLayout.pane0Height - 8 && (
                  <>
                    <div
                      style={{
                        transform: `translateY(${slY}px)`,
                        right: paneLayout.rightAxisWidth,
                      }}
                      className="absolute left-0 h-[1px] border-t border-dashed border-[#F23645] pointer-events-none"
                    />
                    <div
                      style={{
                        transform: `translateY(${Math.max(8, slBadgeY - 10)}px)`,
                        right: paneLayout.rightAxisWidth,
                      }}
                      className="absolute z-[7] hover:z-[15] flex items-center pointer-events-none"
                    >
                      <div className="pointer-events-auto flex items-center bg-[#131722] border border-[#F23645] rounded-[4px] text-[10.5px] tabular-nums shadow overflow-hidden mr-2">
                        <button
                          type="button"
                          onPointerDown={(e) => startDraggingPositionLine(e, pos, 'stopLoss')}
                          title="Drag vertically to adjust Stop Loss"
                          className="cursor-ns-resize flex items-center gap-1.5 px-2 py-[2px] bg-[#F23645] text-white font-semibold"
                        >
                          <span>SL</span>
                          <span>{formatPrice(toDisplayPrice(pos.stopLoss!), pane.symbol, pane.invertJpyUsd)}</span>
                        </button>
                        {slProjected != null && (
                          <span className="px-1.5 py-[2px] text-[#F23645] font-medium">
                            {slProjected >= 0 ? '+' : ''}${slProjected.toFixed(2)}
                            {slDistPips != null ? ` (${slDistPips.toFixed(1)}p)` : ''}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => modifyPositionLevels(pos.id, { stopLoss: null })}
                          title="Remove Stop Loss"
                          aria-label="Remove Stop Loss"
                          className="px-1.5 py-[2px] text-[#9598A1] hover:bg-[#F23645] hover:text-white border-l border-[#2E2E2E]"
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  </>
                )}

                {/* Draggable Take Profit Line (dashed at exact price; pill de-collided vertically) */}
                {tpY != null && tpBadgeY != null && tpY > 8 && tpY < paneLayout.pane0Height - 8 && (
                  <>
                    <div
                      style={{
                        transform: `translateY(${tpY}px)`,
                        right: paneLayout.rightAxisWidth,
                      }}
                      className="absolute left-0 h-[1px] border-t border-dashed border-[#089981] pointer-events-none"
                    />
                    <div
                      style={{
                        transform: `translateY(${Math.max(8, tpBadgeY - 10)}px)`,
                        right: paneLayout.rightAxisWidth,
                      }}
                      className="absolute z-[7] hover:z-[15] flex items-center pointer-events-none"
                    >
                      <div className="pointer-events-auto flex items-center bg-[#131722] border border-[#089981] rounded-[4px] text-[10.5px] tabular-nums shadow overflow-hidden mr-2">
                        <button
                          type="button"
                          onPointerDown={(e) => startDraggingPositionLine(e, pos, 'takeProfit')}
                          title="Drag vertically to adjust Take Profit"
                          className="cursor-ns-resize flex items-center gap-1.5 px-2 py-[2px] bg-[#089981] text-white font-semibold"
                        >
                          <span>TP</span>
                          <span>{formatPrice(toDisplayPrice(pos.takeProfit!), pane.symbol, pane.invertJpyUsd)}</span>
                        </button>
                        {tpProjected != null && (
                          <span className="px-1.5 py-[2px] text-[#089981] font-medium">
                            {tpProjected >= 0 ? '+' : ''}${tpProjected.toFixed(2)}
                            {tpDistPips != null ? ` (${tpDistPips.toFixed(1)}p)` : ''}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => modifyPositionLevels(pos.id, { takeProfit: null })}
                          title="Remove Take Profit"
                          aria-label="Remove Take Profit"
                          className="px-1.5 py-[2px] text-[#9598A1] hover:bg-[#089981] hover:text-white border-l border-[#2E2E2E]"
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </React.Fragment>
            );
          })}

          {/* Draggable Pending Limit / Stop Order Lines with Inline Cancel */}
          {symbolPending.map((ord) => {
            const displayOrdPrice = toDisplayPrice(ord.entryPrice);
            const y = seriesApi.priceToCoordinate(displayOrdPrice);
            if (y == null || y <= 8 || y >= paneLayout.pane0Height - 8) return null;
            const ordColor = ord.side === 'buy' ? '#2962FF' : '#F23645';
            return (
              <div
                key={ord.id}
                style={{
                  transform: `translateY(${y - 10}px)`,
                  right: paneLayout.rightAxisWidth,
                }}
                className="absolute left-0 flex items-center pointer-events-none"
              >
                <div
                  style={{ borderColor: ordColor }}
                  className="h-[1px] flex-1 border-t border-dashed opacity-85"
                />
                <div
                  style={{ borderColor: ordColor }}
                  className="pointer-events-auto flex items-center bg-[#131722] border rounded-[4px] text-[10.5px] tabular-nums shadow overflow-hidden mr-2"
                >
                  <button
                    type="button"
                    onPointerDown={(e) => startDraggingPendingOrder(e, ord)}
                    title="Drag vertically to move order trigger price"
                    className="cursor-ns-resize flex items-center gap-1.5 px-2 py-[2px] text-[#F2F2F2] hover:bg-[#2E2E2E]"
                  >
                    <span
                      style={{ color: ordColor }}
                      className="font-semibold uppercase"
                    >
                      {ord.side} {ord.type}
                    </span>
                    <span className="font-medium">{ord.lots.toFixed(2)}</span>
                    <span className="text-[#9598A1]">
                      @ {formatPrice(displayOrdPrice, pane.symbol, pane.invertJpyUsd)}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => cancelPendingOrder(ord.id)}
                    title="Cancel Order"
                    aria-label="Cancel pending order"
                    className="px-1.5 py-[2px] text-[#9598A1] hover:bg-[#F23645] hover:text-white border-l border-[#2E2E2E]"
                  >
                    ×
                  </button>
                </div>
              </div>
            );
          })}

          {/* Draggable Price Alert Lines */}
          {symbolAlerts.map((alrt) => {
            const displayAlertPrice = toDisplayPrice(alrt.price);
            const y = seriesApi.priceToCoordinate(displayAlertPrice);
            if (y == null || y <= 8 || y >= paneLayout.pane0Height - 8) return null;
            return (
              <div
                key={alrt.id}
                style={{
                  transform: `translateY(${y - 10}px)`,
                  right: paneLayout.rightAxisWidth,
                }}
                className="absolute left-0 flex items-center pointer-events-none"
              >
                <div className="h-[1px] flex-1 border-t border-dotted border-[#F7A600]" />
                <div className="pointer-events-auto flex items-center bg-[#131722] border border-[#F7A600] rounded-[4px] text-[10.5px] tabular-nums shadow overflow-hidden mr-2">
                  <button
                    type="button"
                    onPointerDown={(e) => startDraggingAlertLine(e, alrt)}
                    title="Drag vertically to move Price Alert"
                    className="cursor-ns-resize flex items-center gap-1 px-2 py-[2px] text-[#F7A600] hover:bg-[#F7A600]/15 font-medium"
                  >
                    <Bell className="w-3 h-3" />
                    <span>{formatPrice(displayAlertPrice, pane.symbol, pane.invertJpyUsd)}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => removeAlert(alrt.id)}
                    title="Delete Alert"
                    aria-label="Delete alert"
                    className="px-1.5 py-[2px] text-[#9598A1] hover:bg-[#F23645] hover:text-white border-l border-[#2E2E2E]"
                  >
                    ×
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

        {/* Signature TradingView Price-Scale Floating '+' Button (GPU transform ref — zero React re-renders) */}
        {!isDrawingMode && !replayPickingBar && (
          <button
            ref={axisPlusBtnRef}
            type="button"
            data-chart-popover="true"
            data-testid={`price-axis-plus-${pane.id}`}
            style={{
              top: 0,
              right: paneLayout.rightAxisWidth + 4,
              opacity: 0,
              pointerEvents: 'none',
              transform: 'translate3d(0, -100px, 0)',
              willChange: 'transform, opacity',
              contain: 'layout style paint',
            }}
            onPointerEnter={() => {
              isOverAxisPlusBtnRef.current = true;
            }}
            onPointerLeave={() => {
              isOverAxisPlusBtnRef.current = false;
            }}
            onClick={(e) => {
              e.stopPropagation();
              const anchor = axisHoverRef.current;
              if (!anchor) return;
              setContextMenu(null);
              setQuickQtyOpen(false);
              setAxisMenu((prev) => (prev ? null : { y: anchor.y, price: anchor.price }));
            }}
            title="Quick order or alert at price"
            aria-label="Add order or alert at price"
            className="absolute z-[12] w-5 h-5 rounded bg-[#2E2E2E] hover:bg-[#2962FF] border border-[#4A4A4A] hover:border-[#2962FF] text-[#F2F2F2] flex items-center justify-center shadow transition-colors"
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={2} />
          </button>
        )}

        {!isDrawingMode && !replayPickingBar && axisMenu && (() => {
          const anchor = axisMenu;
          const isBelowMarket = anchor.price < currentPrice;
          const axisWidth = Math.max(54, Math.round(chartApiRef.current?.priceScale('right').width() ?? 68));
          return (
            <>

              {axisMenu && (
                <div
                  data-chart-popover="true"
                  data-testid={`price-axis-menu-${pane.id}`}
                  onMouseDown={(e) => e.stopPropagation()}
                  style={{
                    top: Math.max(12, Math.min(axisMenu.y - 14, (containerRef.current?.clientHeight ?? 500) - 210)),
                    right: axisWidth + 28,
                  }}
                  className="tv-menu absolute z-[35] w-60 text-[12.5px]"
                >
                  <div className="px-3.5 py-1.5 text-[11px] text-[#9598A1] border-b border-[#2E2E2E] tabular-nums space-y-0.5">
                    <div className="flex items-center justify-between">
                      <span>{isBlindMasked ? 'Hidden' : displayTicker}</span>
                      <span className="text-[#F2F2F2] font-medium">
                        {formatPrice(axisMenu.price, pane.symbol, pane.invertJpyUsd)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-[#9598A1]">
                      <span>Size: {syncedSizeShortLabel}</span>
                      <span>{syncedBracketSummary || 'No auto SL/TP'}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      handlePlacePriceOrder('buy', isBelowMarket ? 'limit' : 'stop', axisMenu.price, 'Price Scale +')
                    }
                    className="w-full flex items-center justify-between px-3.5 py-1.5 hover:bg-[#2E2E2E] text-[#DBDBDB]"
                  >
                    <span>
                      <span className="text-[#2962FF] font-medium">
                        {isBelowMarket ? 'Buy Limit' : 'Buy Stop'}
                      </span>{' '}
                      {syncedSizeShortLabel}
                    </span>
                    <span className="text-[11px] tabular-nums text-[#9598A1]">
                      @ {formatPrice(axisMenu.price, pane.symbol, pane.invertJpyUsd)}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handlePlacePriceOrder('sell', isBelowMarket ? 'stop' : 'limit', axisMenu.price, 'Price Scale +')
                    }
                    className="w-full flex items-center justify-between px-3.5 py-1.5 hover:bg-[#2E2E2E] text-[#DBDBDB]"
                  >
                    <span>
                      <span className="text-[#F23645] font-medium">
                        {isBelowMarket ? 'Sell Stop' : 'Sell Limit'}
                      </span>{' '}
                      {syncedSizeShortLabel}
                    </span>
                    <span className="text-[11px] tabular-nums text-[#9598A1]">
                      @ {formatPrice(axisMenu.price, pane.symbol, pane.invertJpyUsd)}
                    </span>
                  </button>
                  <div className="border-t border-[#2E2E2E] my-1" />
                  <button
                    type="button"
                    onClick={() => {
                      addAlert({
                        symbol: pane.symbol,
                        price: Number(toMarketPrice(axisMenu.price).toFixed(spec.decimals)),
                      });
                      setAxisMenu(null);
                    }}
                    className="w-full flex items-center gap-2 px-3.5 py-1.5 hover:bg-[#2E2E2E] text-[#DBDBDB]"
                  >
                    <Bell className="w-3.5 h-3.5 text-[#F7A600]" />
                    <span>Add Alert @ {formatPrice(axisMenu.price, pane.symbol, pane.invertJpyUsd)}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      openOrderTicketWithDraft({
                        symbol: pane.symbol,
                        side: isBelowMarket ? 'buy' : 'sell',
                        type: 'limit',
                        entryPrice: Number(toMarketPrice(axisMenu.price).toFixed(spec.decimals)),
                        lots: quickLots,
                      });
                      setAxisMenu(null);
                    }}
                    className="w-full text-left px-3.5 py-1.5 hover:bg-[#2E2E2E] text-[#DBDBDB]"
                  >
                    Create New Order…
                  </button>
                </div>
              )}
            </>
          );
        })()}

        {/* Floating Jump-to-Latest Button (only appears when scrolled away into history) */}
        {isScrolledAway && (
          <button
            type="button"
            data-testid={`jump-latest-btn-${pane.id}`}
            onClick={resetChartView}
            title="Scroll to Latest Candle"
            aria-label="Scroll to Latest Candle"
            className="absolute bottom-9 right-20 z-[8] w-8 h-8 sm:w-7 sm:h-7 rounded-full bg-[#1E1E1E]/95 hover:bg-[#2962FF] border border-[#2E2E2E] hover:border-[#2962FF] text-[#DBDBDB] hover:text-white flex items-center justify-center shadow-lg transition-colors"
          >
            <ChevronsRight className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* TradingView Bottom Chart Strip (1D 5D 1M 3M 6M YTD 1Y 3Y All | Go to | Clock | % log auto) */}
      <ChartBottomStrip
        paneId={pane.id}
        activeRangePreset={activeRangePreset}
        timezone={chartSettings.timezone}
        sessionStatus={isBlindMasked ? undefined : sessionStatus}
        showEngineHud={isActive}
        priceScaleMode={pane.priceScaleMode}
        autoScale={pane.autoScale}
        showMaximizeBtn={layoutMode !== '1'}
        isMaximized={maximizedPaneId === pane.id}
        onQuickRange={handleQuickRange}
        onOpenGoToDate={() => {
          setActivePaneId(pane.id);
          openGoToDate();
        }}
        onOpenSettings={() => setActiveModal('settings')}
        onTogglePercent={() =>
          setPanePriceScaleMode(pane.id, pane.priceScaleMode === 'percentage' ? 'normal' : 'percentage')
        }
        onToggleLog={() =>
          setPanePriceScaleMode(pane.id, pane.priceScaleMode === 'logarithmic' ? 'normal' : 'logarithmic')
        }
        onToggleAuto={() => togglePaneAutoScale(pane.id)}
        onResetView={resetChartView}
        onToggleMaximize={() => toggleMaximizePane(pane.id)}
      />

      {/* Right-Click Context Menu (TradingView Drawing Menu when right-clicking a drawing) */}
      {contextMenu && (() => {
        const ctxDrawing = contextMenu.drawingId
          ? drawings.find((d) => d.id === contextMenu.drawingId) ?? null
          : null;
        const isMultiCtx =
          Boolean(ctxDrawing) &&
          selectedDrawingIds.length > 1 &&
          selectedDrawingIds.includes(ctxDrawing!.id);
        const ctxIds = isMultiCtx ? selectedDrawingIds : ctxDrawing ? [ctxDrawing.id] : [];
        return (
          <div
            data-chart-popover="true"
            data-testid="chart-context-menu"
            style={{
              left: Math.max(8, Math.min(contextMenu.x, window.innerWidth - 264)),
              top: Math.max(8, Math.min(contextMenu.y, window.innerHeight - (ctxDrawing ? 275 : 315))),
            }}
            className="tv-menu fixed z-50 w-64 text-[12.5px]"
          >
            {ctxDrawing ? (
              <>
                <div className="px-4 py-1.5 text-[11px] text-[#9598A1] border-b border-[#2E2E2E] truncate">
                  {isMultiCtx ? `${ctxIds.length} Drawings Selected` : ctxDrawing.name}
                </div>
                {!isMultiCtx && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingDrawingSettingsId(ctxDrawing.id);
                      setContextMenu(null);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#2E2E2E] text-[#F2F2F2]"
                  >
                    <Settings className="w-3.5 h-3.5 text-[#9598A1]" />
                    <span>Settings…</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (isMultiCtx) duplicateDrawings(ctxIds);
                    else duplicateDrawing(ctxDrawing.id);
                    setContextMenu(null);
                  }}
                  className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#2E2E2E] text-[#DBDBDB]"
                >
                  <span className="flex items-center gap-2">
                    <Copy className="w-3.5 h-3.5 text-[#9598A1]" />
                    <span>{isMultiCtx ? `Clone (${ctxIds.length})` : 'Clone'}</span>
                  </span>
                  <span className="text-[10px] font-mono text-[#9598A1]">Ctrl+D</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (isMultiCtx) updateDrawings(ctxIds, { locked: !ctxDrawing.locked }, true);
                    else updateDrawing(ctxDrawing.id, { locked: !ctxDrawing.locked }, true);
                    setContextMenu(null);
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#2E2E2E] text-[#DBDBDB]"
                >
                  {ctxDrawing.locked ? (
                    <Unlock className="w-3.5 h-3.5 text-[#2962FF]" />
                  ) : (
                    <Lock className="w-3.5 h-3.5 text-[#9598A1]" />
                  )}
                  <span>
                    {ctxDrawing.locked ? 'Unlock' : 'Lock'}
                    {isMultiCtx ? ` (${ctxIds.length})` : ''}
                  </span>
                </button>
                {!isMultiCtx && (
                  <>
                    <div className="border-t border-[#2E2E2E] my-1" />
                    <button
                      type="button"
                      onClick={() => {
                        bringDrawingToFront(ctxDrawing.id);
                        setContextMenu(null);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#2E2E2E] text-[#DBDBDB]"
                    >
                      <ArrowUpToLine className="w-3.5 h-3.5 text-[#9598A1]" />
                      <span>Bring to Front</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        sendDrawingToBack(ctxDrawing.id);
                        setContextMenu(null);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#2E2E2E] text-[#DBDBDB]"
                    >
                      <ArrowDownToLine className="w-3.5 h-3.5 text-[#9598A1]" />
                      <span>Send to Back</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (isMultiCtx) updateDrawings(ctxIds, { visible: false }, true);
                    else updateDrawing(ctxDrawing.id, { visible: false }, true);
                    selectDrawings([]);
                    setContextMenu(null);
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#2E2E2E] text-[#DBDBDB]"
                >
                  <EyeOff className="w-3.5 h-3.5 text-[#9598A1]" />
                  <span>{isMultiCtx ? `Hide (${ctxIds.length})` : 'Hide'}</span>
                </button>
                <div className="border-t border-[#2E2E2E] my-1" />
                <button
                  type="button"
                  onClick={() => {
                    if (isMultiCtx) deleteDrawings(ctxIds);
                    else deleteDrawing(ctxDrawing.id);
                    setContextMenu(null);
                  }}
                  className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#2E2E2E] text-[#F23645]"
                >
                  <span className="flex items-center gap-2">
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{isMultiCtx ? `Remove (${ctxIds.length})` : 'Remove'}</span>
                  </span>
                  <span className="text-[10px] font-mono text-[#9598A1]">Del</span>
                </button>
              </>
            ) : (() => {
              const ctxPrice = contextMenu.price ?? currentPrice;
              const isBelowMarket = ctxPrice < currentPrice;
              const priceLabel = formatPrice(ctxPrice, pane.symbol, pane.invertJpyUsd);
              return (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      handlePlacePriceOrder('buy', isBelowMarket ? 'limit' : 'stop', ctxPrice, 'Context Menu')
                    }
                    className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#2E2E2E] text-[#DBDBDB]"
                  >
                    <span>
                      <span className="text-[#2962FF] font-medium">
                        {isBelowMarket ? 'Buy Limit' : 'Buy Stop'}
                      </span>{' '}
                      {syncedSizeShortLabel}
                    </span>
                    <span className="text-[11px] tabular-nums text-[#9598A1]">{priceLabel}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handlePlacePriceOrder('sell', isBelowMarket ? 'stop' : 'limit', ctxPrice, 'Context Menu')
                    }
                    className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#2E2E2E] text-[#DBDBDB]"
                  >
                    <span>
                      <span className="text-[#F23645] font-medium">
                        {isBelowMarket ? 'Sell Stop' : 'Sell Limit'}
                      </span>{' '}
                      {syncedSizeShortLabel}
                    </span>
                    <span className="text-[11px] tabular-nums text-[#9598A1]">{priceLabel}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      openOrderTicketWithDraft({
                        symbol: pane.symbol,
                        side: isBelowMarket ? 'buy' : 'sell',
                        type: 'limit',
                        entryPrice: Number(toMarketPrice(ctxPrice).toFixed(spec.decimals)),
                        lots: quickLots,
                      });
                      setContextMenu(null);
                    }}
                    className="w-full text-left px-3 py-1.5 hover:bg-[#2E2E2E] text-[#DBDBDB]"
                  >
                    Create New Order…
                  </button>
                  <div className="border-t border-[#2E2E2E] my-1" />
                  <button
                    type="button"
                    onClick={() => {
                      addAlert({
                        symbol: pane.symbol,
                        price: Number(toMarketPrice(ctxPrice).toFixed(spec.decimals)),
                      });
                      setContextMenu(null);
                    }}
                    className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#2E2E2E] text-[#DBDBDB]"
                  >
                    <span className="flex items-center gap-1.5">
                      <Bell className="w-3.5 h-3.5 text-[#F7A600]" />
                      <span>Add Alert @ {priceLabel}</span>
                    </span>
                    <span className="text-[10px] text-[#9598A1]">Alt+A</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(priceLabel).catch(() => {});
                      showToast(`Copied price ${priceLabel}`);
                      setContextMenu(null);
                    }}
                    className="w-full flex items-center gap-1.5 px-3 py-1.5 hover:bg-[#2E2E2E] text-[#DBDBDB]"
                  >
                    <Copy className="w-3.5 h-3.5 text-[#9598A1]" />
                    <span>Copy Price ({priceLabel})</span>
                  </button>
                  <div className="border-t border-[#2E2E2E] my-1" />
                  <button
                    type="button"
                    onClick={resetChartView}
                    className="w-full text-left px-3 py-1.5 hover:bg-[#2E2E2E] text-[#DBDBDB]"
                  >
                    Reset Chart View
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      openGoToDate();
                      setContextMenu(null);
                    }}
                    className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#2E2E2E] text-[#DBDBDB]"
                  >
                    <span>Go to Date…</span>
                    <span className="text-[10px] text-[#9598A1]">Alt+G</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      useTradingStore
                        .getState()
                        .updateChartSettings({ showTradeMarkers: !chartSettings.showTradeMarkers });
                      setContextMenu(null);
                    }}
                    className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-[#2E2E2E] text-[#DBDBDB]"
                  >
                    <span>Buy / Sell Trade Markers</span>
                    <span
                      className={`text-[10px] font-semibold ${
                        chartSettings.showTradeMarkers ? 'text-[#089981]' : 'text-[#9598A1]'
                      }`}
                    >
                      {chartSettings.showTradeMarkers ? 'ON' : 'OFF'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      useTradingStore.getState().setActiveModal('settings');
                      setContextMenu(null);
                    }}
                    className="w-full text-left px-3 py-1.5 hover:bg-[#2E2E2E] text-[#DBDBDB]"
                  >
                    Chart Settings…
                  </button>
                </>
              );
            })()}
          </div>
        );
      })()}
      {/* Interactive Chart Candle Range Picker for Studio Notebook */}
      {candleCaptureRequest?.active && isActive && (
        <CandleCaptureOverlay
          candles={candlesRef.current}
          symbol={pane.symbol}
          timeframe={pane.timeframe}
          invertJpyUsd={pane.invertJpyUsd}
          upColor={chartSettings.bullColor}
          downColor={chartSettings.bearColor}
          drawings={drawings}
          getVisibleRange={() => {
            const r = chartApiRef.current?.timeScale().getVisibleRange();
            if (r && typeof r.from === 'number' && typeof r.to === 'number') {
              return { from: r.from, to: r.to };
            }
            return null;
          }}
          xToTime={(x) => {
            const mapper = createMapper();
            return mapper ? mapper.xToTime(x) : null;
          }}
          onCapture={(clip) => completeCandleCapture(clip)}
          onCancel={cancelCandleCapture}
        />
      )}
    </div>
  );
};
