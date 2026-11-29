import { create } from 'zustand';
import {
  Candle,
  ChartPaneState,
  ChartSettings,
  ChartType,
  ChecklistItem,
  ClosedTrade,
  DataProvenance,
  DatasetCatalogItem,
  DatasetInfo,
  DrawingObject,
  DrawingTemplate,
  DrawingToolId,
  IndicatorInstance,
  IndicatorType,
  InstrumentFriction,
  LayoutMode,
  MagnetMode,
  MarketTick,
  OpenPosition,
  OrderSide,
  OrderType,
  PendingOrder,
  PriceScaleModeType,
  ReplayStepSize,
  ReplayedWindow,
  SavedRun,
  StrategyBacktestResult,
  StrategyDefinition,
  SymbolId,
  Timeframe,
} from '../data/types';
import {
  INSTRUMENTS,
  TIMEFRAME_SECONDS,
  calculatePositionSize,
  getTradingSession,
} from '../data/instruments';
import {
  DATASET_END_TIME,
  getBase1mCandles,
  getChartCandles,
  getDatasetTimeBounds,
  getReplayExecutionBars,
  historicalDataGenerator,
  snapTimestampToAvailableData,
} from '../data/historicalGenerator';
import {
  clearMarketClientCaches,
  fetchExecBarsBuffered,
  fetchLatestQuoteForSymbol,
  fetchNextBarTs,
  fetchServerDatasets,
  getLatestRealQuote,
  getRegisteredDataset,
  getSymbolProvenance,
  prefetchExecDaysAhead,
} from '../data/marketClient';
import { persistence } from '../data/db';
import { DEFAULT_INDICATORS, createIndicatorInstance } from '../indicators/catalog';
import { DEFAULT_DRAWING_TEMPLATES, DEFAULT_FAVORITE_TOOLS } from '../drawings/catalog';
import {
  closePositionPartialOrFull,
  createMarketPosition,
  createPendingOrder,
  getDefaultFriction,
  processBarForBroker,
} from '../backtest/broker';
import { computePerformanceAnalytics } from '../backtest/analytics';
import { BUILT_IN_STRATEGIES } from '../backtest/strategyRunner';

export interface CrosshairData {
  time: number | null;
  price: number | null;
  candle: Candle | null;
  sourcePaneId: string | null;
}

export interface ConfirmDialogRequest {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
}

const DEFAULT_CHECKLIST_ITEMS: ChecklistItem[] = [
  { id: 'chk_htf', label: 'HTF bias & market structure aligned' },
  { id: 'chk_zone', label: 'Price tapped key POI / liquidity sweep' },
  { id: 'chk_rr', label: 'Defined SL & planned R:R >= 2.0' },
  { id: 'chk_session', label: 'Within active session & risk cap' },
];

const DEFAULT_CHART_SETTINGS: ChartSettings = {
  bullColor: '#26A69A',
  bearColor: '#EF5350',
  wickBullColor: '#26A69A',
  wickBearColor: '#EF5350',
  backgroundColor: '#131722',
  gridColor: '#1E222D',
  showGrid: true,
  showWatermark: true,
  showSessionBreaks: false,
  showBidAsk: true,
  showCountdown: true,
  timezone: 'UTC',
  renkoBrickSize: 0,
};

const INITIAL_PANES: ChartPaneState[] = [
  {
    id: 'pane-1',
    symbol: 'BTCUSD',
    timeframe: '15m',
    chartType: 'candles',
    priceScaleMode: 'normal',
    autoScale: true,
    invertJpyUsd: false,
  },
  {
    id: 'pane-2',
    symbol: 'BTCUSD',
    timeframe: '4H',
    chartType: 'candles',
    priceScaleMode: 'normal',
    autoScale: true,
    invertJpyUsd: false,
  },
  {
    id: 'pane-3',
    symbol: 'OANDA:XAUUSD',
    timeframe: '15m',
    chartType: 'candles',
    priceScaleMode: 'normal',
    autoScale: true,
    invertJpyUsd: false,
  },
  {
    id: 'pane-4',
    symbol: 'EURUSD',
    timeframe: '1H',
    chartType: 'candles',
    priceScaleMode: 'normal',
    autoScale: true,
    invertJpyUsd: false,
  },
];

const INITIAL_FRICTIONS: Record<SymbolId, InstrumentFriction> = {
  'OANDA:XAUUSD': getDefaultFriction('OANDA:XAUUSD'),
  BTCUSD: getDefaultFriction('BTCUSD'),
  USTEC: getDefaultFriction('USTEC'),
  DE30: getDefaultFriction('DE30'),
  EURUSD: getDefaultFriction('EURUSD'),
  USDJPY: getDefaultFriction('USDJPY'),
};

function makeSessionId(): string {
  return `sess_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

function getStepSeconds(stepSize: ReplayStepSize, chartTf: Timeframe): number {
  if (stepSize === 'chart') return TIMEFRAME_SECONDS[chartTf];
  return TIMEFRAME_SECONDS[stepSize];
}

export interface TradingState {
  // Hydration & Real SQLite Market Data State
  hydrated: boolean;
  marketDataRevision: number;
  datasetsLoading: boolean;
  datasetsError: string | null;
  serverDbExists: boolean;
  serverDbBytes: number;
  serverDatasets: Partial<Record<SymbolId, DatasetInfo>>;
  serverCatalog: DatasetCatalogItem[];
  demoModeEnabled: boolean;
  activePrices: Partial<Record<SymbolId, { price: number; prevClose: number; time: number }>>;
  customDatasets: Partial<Record<SymbolId, Candle[]>>;

  // Legacy-compatible fields (WS disabled — no fake ticks)
  wsConnected: boolean;
  liveStreamEnabled: boolean;
  liveTicks: Partial<Record<SymbolId, MarketTick>>;

  // Multi-Chart Layout & Sync
  layoutMode: LayoutMode;
  panes: ChartPaneState[];
  activePaneId: string;
  syncSymbol: boolean;
  syncCrosshair: boolean;
  syncTime: boolean;
  syncDrawings: boolean;
  crosshair: CrosshairData;
  syncedTimeRange: { from: number; to: number; sourcePaneId: string } | null;

  // Favorite Timeframes & Chart Settings
  favoriteTimeframes: Timeframe[];
  chartSettings: ChartSettings;

  // Indicators
  indicators: IndicatorInstance[];

  // Drawings & Undo/Redo Stack
  activeSessionId: string;
  activeTool: DrawingToolId;
  magnetMode: MagnetMode;
  stayInDrawingMode: boolean;
  lockAllDrawings: boolean;
  hideDrawings: boolean;
  hideIndicators: boolean;
  hidePositions: boolean;
  favoriteTools: DrawingToolId[];
  showFavoritesBar: boolean;
  drawings: DrawingObject[];
  selectedDrawingId: string | null;
  drawingTemplates: DrawingTemplate[];
  undoStack: DrawingObject[][];
  redoStack: DrawingObject[][];

  // Bar Replay Engine (Forward-only integrity + Blind Mode)
  replayActive: boolean;
  replayPickingBar: boolean;
  replayPlaying: boolean;
  replaySpeed: number; // 0.5, 1, 2, 5, 10, 25
  replayStepSize: ReplayStepSize;
  replayTimestamp: number | null;
  replayStartTs: number | null;
  replayBarCount: number;
  replayJumpSeq: number;
  replayDatePickerOpen: boolean;
  blindMode: boolean;
  blindRevealed: boolean;
  replayedWindows: ReplayedWindow[];

  // Paper Trading Broker, Checklist & Saved Runs
  startingBalance: number;
  balance: number;
  positions: OpenPosition[];
  pendingOrders: PendingOrder[];
  closedTrades: ClosedTrade[];
  savedRuns: SavedRun[];
  viewingRunId: string | null;
  highlightedTradeId: string | null;
  frictions: Record<SymbolId, InstrumentFriction>;
  orderPanelOpen: boolean;
  checklistItems: ChecklistItem[];
  selectedChecklistIds: string[];

  // Automated Strategy Tester
  strategies: StrategyDefinition[];
  activeStrategyResult: StrategyBacktestResult | null;

  // UI Panels, Modals & Dialogs
  rightSidebarOpen: boolean;
  rightSidebarTab: 'watchlist' | 'object_tree' | 'data_window';
  bottomDrawerOpen: boolean;
  bottomDrawerTab: 'positions' | 'journal' | 'analytics' | 'runs' | 'strategy';
  bottomDrawerHeight: number;
  activeModal:
    | null
    | 'symbol_search'
    | 'indicators'
    | 'settings'
    | 'data_importer'
    | 'data_manager'
    | 'shortcuts';
  confirmDialog: ConfirmDialogRequest | null;
  toastMessage: string | null;

  // Actions
  hydrateFromIndexedDB: () => Promise<void>;
  refreshServerDatasets: (options?: { selectFirstReal?: boolean }) => Promise<void>;
  setDemoModeEnabled: (enabled: boolean) => void;
  updateActivePrice: (symbol: SymbolId, price: number, time: number, prevClose?: number) => void;
  setCustomDataset: (symbol: SymbolId, candles: Candle[]) => void;
  clearCustomDataset: (symbol: SymbolId) => void;
  getProvenance: (symbol: SymbolId) => DataProvenance | 'none';

  setLayoutMode: (mode: LayoutMode) => void;
  setActivePaneId: (paneId: string) => void;
  setPaneSymbol: (paneId: string, symbol: SymbolId) => void;
  setPaneTimeframe: (paneId: string, tf: Timeframe) => void;
  setPaneChartType: (paneId: string, ct: ChartType) => void;
  setPanePriceScaleMode: (paneId: string, mode: PriceScaleModeType) => void;
  togglePaneAutoScale: (paneId: string) => void;
  togglePaneInvertJpyUsd: (paneId: string) => void;
  toggleSyncFlag: (flag: 'syncSymbol' | 'syncCrosshair' | 'syncTime' | 'syncDrawings') => void;
  setCrosshair: (data: CrosshairData) => void;
  setSyncedTimeRange: (range: { from: number; to: number; sourcePaneId: string } | null) => void;

  toggleFavoriteTimeframe: (tf: Timeframe) => void;
  updateChartSettings: (partial: Partial<ChartSettings>) => void;

  // Indicators
  addIndicator: (type: IndicatorType) => void;
  removeIndicator: (id: string) => void;
  toggleIndicatorVisibility: (id: string) => void;
  updateIndicator: (id: string, patch: Partial<IndicatorInstance>) => void;
  removeAllIndicators: () => void;

  // Drawings
  setActiveTool: (tool: DrawingToolId) => void;
  cycleMagnetMode: () => void;
  toggleStayInDrawingMode: () => void;
  toggleLockAllDrawings: () => void;
  setVisibilityFlags: (
    patch: Partial<{ hideDrawings: boolean; hideIndicators: boolean; hidePositions: boolean }>
  ) => void;
  toggleFavoriteTool: (tool: DrawingToolId) => void;
  setShowFavoritesBar: (show: boolean) => void;
  addDrawing: (drawing: DrawingObject) => void;
  updateDrawing: (id: string, patch: Partial<DrawingObject>, recordHistory?: boolean) => void;
  deleteDrawing: (id: string) => void;
  duplicateDrawing: (id: string) => void;
  bringDrawingToFront: (id: string) => void;
  sendDrawingToBack: (id: string) => void;
  reorderDrawing: (id: string, direction: 'up' | 'down') => void;
  selectDrawing: (id: string | null) => void;
  removeAllDrawings: (symbolOnly?: SymbolId) => void;
  undo: () => void;
  redo: () => void;
  saveDrawingTemplate: (name: string, style: DrawingObject['style'], tool?: DrawingToolId) => void;
  deleteDrawingTemplate: (id: string) => void;

  // Bar Replay (Forward-only — no step backward!)
  toggleReplayMode: () => void;
  openGoToDate: () => void;
  setReplayDatePickerOpen: (open: boolean) => void;
  setReplayPickingBar: (picking: boolean) => void;
  setReplayPlaying: (playing: boolean) => void;
  setReplaySpeed: (speed: number) => void;
  setReplayStepSize: (stepSize: ReplayStepSize) => void;
  toggleBlindMode: () => void;
  revealBlindSession: () => void;
  startReplayAtTimestamp: (timestamp: number) => Promise<void>;
  stepReplayForward: () => Promise<void>;
  jumpReplayToNextSession: () => Promise<void>;
  jumpReplayToRandomDate: (blind?: boolean) => Promise<void>;
  saveRunAndReset: (customName?: string) => void;
  deleteSavedRun: (runId: string) => void;
  setViewingRun: (runId: string | null) => void;
  jumpToTrade: (trade: ClosedTrade, runId?: string | null) => Promise<void>;

  // Paper Broker & Checklist
  setStartingBalance: (amount: number) => void;
  updateFriction: (symbol: SymbolId, patch: Partial<InstrumentFriction>) => void;
  setChecklistItems: (items: ChecklistItem[]) => void;
  toggleChecklistSelection: (id: string) => void;
  resetChecklistSelection: () => void;
  placeOrder: (params: {
    symbol: SymbolId;
    side: OrderSide;
    type: OrderType;
    entryPrice?: number;
    stopLoss: number | null;
    takeProfit: number | null;
    lots?: number;
    riskMode?: 'percent' | 'fixed';
    riskValue?: number;
    timeframe: Timeframe;
    tag?: string;
    notes?: string;
    entryScreenshot?: string;
    checklist?: string[];
  }) => void;
  modifyPositionLevels: (
    positionId: string,
    patch: { stopLoss?: number | null; takeProfit?: number | null }
  ) => void;
  movePositionToBreakeven: (positionId: string) => void;
  closePosition: (positionId: string, fraction?: number, exitScreenshot?: string) => void;
  reversePosition: (positionId: string) => void;
  flattenAllPositions: () => void;
  cancelPendingOrder: (orderId: string) => void;
  updateTradeJournal: (
    tradeId: string,
    patch: Partial<
      Pick<
        ClosedTrade,
        'notes' | 'tags' | 'exitScreenshot' | 'entryScreenshot' | 'followedPlan' | 'mistakes'
      >
    >
  ) => void;
  resetAccount: () => void;

  // Strategy Tester
  saveStrategy: (strategy: StrategyDefinition) => void;
  setActiveStrategyResult: (result: StrategyBacktestResult | null) => void;

  // UI controls
  setRightSidebarOpen: (open: boolean) => void;
  setRightSidebarTab: (tab: 'watchlist' | 'object_tree' | 'data_window') => void;
  setBottomDrawerOpen: (open: boolean) => void;
  setBottomDrawerTab: (tab: 'positions' | 'journal' | 'analytics' | 'runs' | 'strategy') => void;
  setBottomDrawerHeight: (h: number) => void;
  setOrderPanelOpen: (open: boolean) => void;
  setActiveModal: (modal: TradingState['activeModal']) => void;
  requestConfirm: (dialog: ConfirmDialogRequest) => void;
  closeConfirm: () => void;
  showToast: (msg: string) => void;
}

function getLatestPriceForSymbol(
  state: TradingState,
  symbol: SymbolId
): { price: number; time: number } {
  const active = state.activePrices[symbol];
  if (active && Number.isFinite(active.price) && active.price > 0) {
    return {
      price: active.price,
      time: state.replayActive && state.replayTimestamp != null ? state.replayTimestamp : active.time,
    };
  }

  const realQuote = getLatestRealQuote(symbol);
  if (realQuote && !state.replayActive) {
    return { price: realQuote.price, time: realQuote.time };
  }

  const custom = state.customDatasets[symbol];
  if (custom && custom.length > 0) {
    if (state.replayActive && state.replayTimestamp != null) {
      const candles = getChartCandles(symbol, '1m', state.replayTimestamp, custom);
      if (candles.length > 0) {
        const last = candles[candles.length - 1];
        return { price: last.close, time: last.time };
      }
    }
    const last = custom[custom.length - 1];
    return { price: last.close, time: last.time };
  }

  if (state.demoModeEnabled) {
    if (state.replayActive && state.replayTimestamp != null) {
      const candles = getChartCandles(symbol, '1m', state.replayTimestamp);
      if (candles.length > 0) {
        const last = candles[candles.length - 1];
        return { price: last.close, time: last.time };
      }
    }
    const candles = getBase1mCandles(symbol);
    const last = candles[candles.length - 1];
    if (last) return { price: last.close, time: last.time };
  }

  return {
    price: INSTRUMENTS[symbol].basePrice,
    time: state.replayTimestamp ?? DATASET_END_TIME,
  };
}

function stripInlineScreenshotsForPersistence(
  positions: OpenPosition[],
  closedTrades: ClosedTrade[]
): { positions: OpenPosition[]; closedTrades: ClosedTrade[] } {
  return {
    positions: positions.map((p) => {
      if (!p.entryScreenshot) return p;
      const { entryScreenshot: _drop, ...rest } = p;
      return { ...rest, hasEntryScreenshot: true };
    }),
    closedTrades: closedTrades.map((t) => {
      if (!t.entryScreenshot && !t.exitScreenshot) return t;
      const { entryScreenshot: _e, exitScreenshot: _x, ...rest } = t;
      return {
        ...rest,
        hasEntryScreenshot: t.hasEntryScreenshot || Boolean(t.entryScreenshot),
        hasExitScreenshot: t.hasExitScreenshot || Boolean(t.exitScreenshot),
      };
    }),
  };
}

function persistBrokerState(state: TradingState) {
  const cleaned = stripInlineScreenshotsForPersistence(state.positions, state.closedTrades);
  void persistence.saveSession({
    sessionId: state.activeSessionId,
    startingBalance: state.startingBalance,
    balance: state.balance,
    positions: cleaned.positions,
    pendingOrders: state.pendingOrders,
    closedTrades: cleaned.closedTrades,
    updatedAt: Date.now(),
  });
}

function persistPrefs(state: TradingState) {
  void persistence.savePreferences({
    chartSettings: state.chartSettings,
    favoriteTimeframes: state.favoriteTimeframes,
    favoriteTools: state.favoriteTools,
    indicators: state.indicators,
    checklistItems: state.checklistItems,
  });
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
let stepInFlight = false;

export const useTradingStore = create<TradingState>((set, get) => ({
  hydrated: false,
  marketDataRevision: 0,
  datasetsLoading: true,
  datasetsError: null,
  serverDbExists: false,
  serverDbBytes: 0,
  serverDatasets: {},
  serverCatalog: [],
  demoModeEnabled: false,
  activePrices: {},
  customDatasets: {},

  wsConnected: false,
  liveStreamEnabled: false,
  liveTicks: {},

  layoutMode: '1',
  panes: INITIAL_PANES,
  activePaneId: 'pane-1',
  syncSymbol: true,
  syncCrosshair: true,
  syncTime: true,
  syncDrawings: true,
  crosshair: { time: null, price: null, candle: null, sourcePaneId: null },
  syncedTimeRange: null,

  favoriteTimeframes: ['1m', '5m', '15m', '30m', '1H', '4H', '1D'],
  chartSettings: DEFAULT_CHART_SETTINGS,

  indicators: DEFAULT_INDICATORS,

  activeSessionId: makeSessionId(),
  activeTool: 'crosshair',
  magnetMode: 'off',
  stayInDrawingMode: false,
  lockAllDrawings: false,
  hideDrawings: false,
  hideIndicators: false,
  hidePositions: false,
  favoriteTools: DEFAULT_FAVORITE_TOOLS,
  showFavoritesBar: false,
  drawings: [],
  selectedDrawingId: null,
  drawingTemplates: DEFAULT_DRAWING_TEMPLATES,
  undoStack: [],
  redoStack: [],

  replayActive: false,
  replayPickingBar: false,
  replayPlaying: false,
  replaySpeed: 2,
  replayStepSize: 'chart',
  replayTimestamp: null,
  replayStartTs: null,
  replayBarCount: 0,
  replayJumpSeq: 0,
  replayDatePickerOpen: false,
  blindMode: false,
  blindRevealed: false,
  replayedWindows: [],

  startingBalance: 10000,
  balance: 10000,
  positions: [],
  pendingOrders: [],
  closedTrades: [],
  savedRuns: [],
  viewingRunId: null,
  highlightedTradeId: null,
  frictions: INITIAL_FRICTIONS,
  orderPanelOpen: false,
  checklistItems: DEFAULT_CHECKLIST_ITEMS,
  selectedChecklistIds: [],

  strategies: BUILT_IN_STRATEGIES,
  activeStrategyResult: null,

  rightSidebarOpen: true,
  rightSidebarTab: 'watchlist',
  bottomDrawerOpen: false,
  bottomDrawerTab: 'positions',
  bottomDrawerHeight: 290,
  activeModal: null,
  confirmDialog: null,
  toastMessage: null,

  getProvenance: (symbol) => {
    const state = get();
    return getSymbolProvenance(symbol, state.customDatasets, state.demoModeEnabled);
  },

  hydrateFromIndexedDB: async () => {
    try {
      const [drawings, templates, session, strategies, prefs, runs, replayedWindows] =
        await Promise.all([
          persistence.loadDrawings(),
          persistence.loadTemplates(),
          persistence.loadSession(),
          persistence.loadStrategies(),
          persistence.loadPreferences(),
          persistence.loadRuns(),
          persistence.loadReplayedWindows(),
        ]);

      const customDatasets: Partial<Record<SymbolId, Candle[]>> = {};
      const allSymbols = Object.keys(INSTRUMENTS) as SymbolId[];
      await Promise.all(
        allSymbols.map(async (sym) => {
          const ds = await persistence.loadCustomDataset(sym);
          if (ds && ds.length > 0) customDatasets[sym] = ds;
        })
      );

      set((state) => {
        const mergedTemplates =
          templates && templates.length > 0
            ? [
                ...templates,
                ...DEFAULT_DRAWING_TEMPLATES.filter((dt) => !templates.some((t) => t.id === dt.id)),
              ]
            : state.drawingTemplates;

        const mergedStrategies =
          strategies && strategies.length > 0
            ? [
                ...strategies,
                ...BUILT_IN_STRATEGIES.filter((bs) => !strategies.some((s) => s.id === bs.id)),
              ]
            : state.strategies;

        const restoredSessionId = session?.sessionId || state.activeSessionId;

        return {
          hydrated: true,
          activeSessionId: restoredSessionId,
          customDatasets,
          drawings: (drawings ?? state.drawings).map((d) =>
            d.sessionId ? d : { ...d, sessionId: restoredSessionId }
          ),
          drawingTemplates: mergedTemplates,
          startingBalance: session?.startingBalance ?? state.startingBalance,
          balance: session?.balance ?? state.balance,
          positions: session?.positions ?? state.positions,
          pendingOrders: session?.pendingOrders ?? state.pendingOrders,
          closedTrades: session?.closedTrades ?? state.closedTrades,
          savedRuns: runs ?? state.savedRuns,
          replayedWindows: replayedWindows ?? state.replayedWindows,
          strategies: mergedStrategies,
          chartSettings: prefs?.chartSettings
            ? { ...state.chartSettings, ...prefs.chartSettings }
            : state.chartSettings,
          favoriteTimeframes: prefs?.favoriteTimeframes ?? state.favoriteTimeframes,
          favoriteTools: prefs?.favoriteTools ?? state.favoriteTools,
          indicators: prefs?.indicators ?? state.indicators,
          checklistItems:
            prefs?.checklistItems && prefs.checklistItems.length > 0
              ? prefs.checklistItems
              : state.checklistItems,
        };
      });

      // Fetch real SQLite datasets metadata from server
      await get().refreshServerDatasets({ selectFirstReal: true });
    } catch {
      set({ hydrated: true, datasetsLoading: false });
    }
  },

  refreshServerDatasets: async (options) => {
    set({ datasetsLoading: true, datasetsError: null });
    try {
      clearMarketClientCaches();
      const resp = await fetchServerDatasets();
      const map: Partial<Record<SymbolId, DatasetInfo>> = {};
      const realSymbols: SymbolId[] = [];
      for (const ds of resp.datasets) {
        if (ds.barCount > 0 && ds.minTs != null && ds.maxTs != null) {
          map[ds.symbol] = ds;
          realSymbols.push(ds.symbol);
        }
      }

      set((state) => {
        let panes = state.panes;
        // On first load, if active pane symbol has no real/custom data yet and a real symbol exists, focus it
        if (options?.selectFirstReal && realSymbols.length > 0) {
          const activePane = panes.find((p) => p.id === state.activePaneId) ?? panes[0];
          const activeHasData =
            Boolean(map[activePane.symbol]) ||
            Boolean(state.customDatasets[activePane.symbol]?.length);
          if (!activeHasData) {
            const firstReal = realSymbols[0];
            panes = panes.map((p) =>
              p.id === activePane.id || state.syncSymbol ? { ...p, symbol: firstReal } : p
            );
          }
        }
        return {
          datasetsLoading: false,
          datasetsError: null,
          serverDbExists: resp.dbExists,
          serverDbBytes: resp.dbBytes,
          serverDatasets: map,
          serverCatalog: resp.catalog,
          panes,
          marketDataRevision: state.marketDataRevision + 1,
        };
      });

      // Load latest real daily quotes for watchlist symbols that exist in SQLite
      await Promise.all(
        realSymbols.map(async (sym) => {
          const q = await fetchLatestQuoteForSymbol(sym);
          if (q) {
            set((s) => ({
              activePrices: {
                ...s.activePrices,
                [sym]: q,
              },
            }));
          }
        })
      );
    } catch (err) {
      set({
        datasetsLoading: false,
        datasetsError: err instanceof Error ? err.message : 'Unable to reach market data API',
      });
    }
  },

  setDemoModeEnabled: (enabled) => {
    set((state) => ({
      demoModeEnabled: enabled,
      marketDataRevision: state.marketDataRevision + 1,
    }));
    get().showToast(
      enabled
        ? 'Demo mode enabled — synthetic data clearly badged (never mixed with real data)'
        : 'Demo mode disabled — using real synced & imported data only'
    );
  },

  updateActivePrice: (symbol, price, time, prevClose) =>
    set((state) => {
      const existing = state.activePrices[symbol];
      if (
        existing &&
        existing.price === price &&
        existing.time === time &&
        (prevClose === undefined || existing.prevClose === prevClose)
      ) {
        return state;
      }
      return {
        activePrices: {
          ...state.activePrices,
          [symbol]: {
            price,
            time,
            prevClose: prevClose ?? existing?.prevClose ?? price,
          },
        },
      };
    }),

  setCustomDataset: (symbol, candles) => {
    void persistence.saveCustomDataset(symbol, candles);
    set((state) => ({
      customDatasets: { ...state.customDatasets, [symbol]: candles },
      replayActive: false,
      replayTimestamp: null,
      replayPlaying: false,
      marketDataRevision: state.marketDataRevision + 1,
    }));
    get().showToast(`Imported ${candles.length.toLocaleString()} candles for ${symbol}`);
  },

  clearCustomDataset: (symbol) => {
    void persistence.saveCustomDataset(symbol, []);
    set((state) => {
      const next = { ...state.customDatasets };
      delete next[symbol];
      return { customDatasets: next, marketDataRevision: state.marketDataRevision + 1 };
    });
    get().showToast(`Removed imported CSV dataset for ${symbol}`);
  },

  setLayoutMode: (layoutMode) => set({ layoutMode }),
  setActivePaneId: (activePaneId) => set({ activePaneId }),

  setPaneSymbol: (paneId, symbol) =>
    set((state) => {
      const panes = state.panes.map((p) => {
        if (state.syncSymbol || p.id === paneId) {
          return { ...p, symbol, invertJpyUsd: symbol === 'USDJPY' ? p.invertJpyUsd : false };
        }
        return p;
      });
      return { panes, selectedDrawingId: null, viewingRunId: null };
    }),

  setPaneTimeframe: (paneId, timeframe) =>
    set((state) => ({
      panes: state.panes.map((p) => (p.id === paneId ? { ...p, timeframe } : p)),
    })),

  setPaneChartType: (paneId, chartType) =>
    set((state) => ({
      panes: state.panes.map((p) => (p.id === paneId ? { ...p, chartType } : p)),
    })),

  setPanePriceScaleMode: (paneId, priceScaleMode) =>
    set((state) => ({
      panes: state.panes.map((p) => (p.id === paneId ? { ...p, priceScaleMode } : p)),
    })),

  togglePaneAutoScale: (paneId) =>
    set((state) => ({
      panes: state.panes.map((p) => (p.id === paneId ? { ...p, autoScale: !p.autoScale } : p)),
    })),

  togglePaneInvertJpyUsd: (paneId) =>
    set((state) => ({
      panes: state.panes.map((p) =>
        p.id === paneId && p.symbol === 'USDJPY' ? { ...p, invertJpyUsd: !p.invertJpyUsd } : p
      ),
    })),

  toggleSyncFlag: (flag) => set((state) => ({ [flag]: !state[flag] })),
  setCrosshair: (crosshair) => set({ crosshair }),
  setSyncedTimeRange: (syncedTimeRange) => set({ syncedTimeRange }),

  toggleFavoriteTimeframe: (tf) => {
    set((state) => {
      const exists = state.favoriteTimeframes.includes(tf);
      const next = exists
        ? state.favoriteTimeframes.filter((t) => t !== tf)
        : [...state.favoriteTimeframes, tf];
      return { favoriteTimeframes: next };
    });
    persistPrefs(get());
  },

  updateChartSettings: (partial) => {
    set((state) => ({ chartSettings: { ...state.chartSettings, ...partial } }));
    persistPrefs(get());
  },

  addIndicator: (type) => {
    const inst = createIndicatorInstance(type);
    set((state) => ({ indicators: [...state.indicators, inst] }));
    persistPrefs(get());
  },

  removeIndicator: (id) => {
    set((state) => ({ indicators: state.indicators.filter((i) => i.id !== id) }));
    persistPrefs(get());
  },

  toggleIndicatorVisibility: (id) => {
    set((state) => ({
      indicators: state.indicators.map((i) => (i.id === id ? { ...i, visible: !i.visible } : i)),
    }));
    persistPrefs(get());
  },

  updateIndicator: (id, patch) => {
    set((state) => ({
      indicators: state.indicators.map((i) => (i.id === id ? { ...i, ...patch } : i)),
    }));
    persistPrefs(get());
  },

  removeAllIndicators: () => {
    set({ indicators: [] });
    persistPrefs(get());
  },

  setActiveTool: (activeTool) => set({ activeTool }),

  cycleMagnetMode: () =>
    set((state) => ({
      magnetMode:
        state.magnetMode === 'off' ? 'weak' : state.magnetMode === 'weak' ? 'strong' : 'off',
    })),

  toggleStayInDrawingMode: () => set((state) => ({ stayInDrawingMode: !state.stayInDrawingMode })),

  toggleLockAllDrawings: () =>
    set((state) => {
      const nextLock = !state.lockAllDrawings;
      const drawings = state.drawings.map((d) => ({ ...d, locked: nextLock }));
      void persistence.saveDrawings(drawings);
      return { lockAllDrawings: nextLock, drawings };
    }),

  setVisibilityFlags: (patch) => set((state) => ({ ...state, ...patch })),

  toggleFavoriteTool: (tool) => {
    set((state) => {
      const exists = state.favoriteTools.includes(tool);
      const next = exists
        ? state.favoriteTools.filter((t) => t !== tool)
        : [...state.favoriteTools, tool];
      return { favoriteTools: next };
    });
    persistPrefs(get());
  },

  setShowFavoritesBar: (showFavoritesBar) => set({ showFavoritesBar }),

  addDrawing: (drawing) =>
    set((state) => {
      const stamped: DrawingObject = {
        ...drawing,
        sessionId: drawing.sessionId ?? state.activeSessionId,
      };
      const undoStack = [...state.undoStack.slice(-39), state.drawings];
      const drawings = [...state.drawings, stamped];
      void persistence.saveDrawings(drawings);
      return {
        drawings,
        undoStack,
        redoStack: [],
        selectedDrawingId: stamped.id,
        activeTool: state.stayInDrawingMode ? state.activeTool : 'crosshair',
      };
    }),

  updateDrawing: (id, patch, recordHistory = false) =>
    set((state) => {
      const undoStack = recordHistory
        ? [...state.undoStack.slice(-39), state.drawings]
        : state.undoStack;
      const drawings = state.drawings.map((d) => (d.id === id ? { ...d, ...patch } : d));
      void persistence.saveDrawings(drawings);
      return { drawings, undoStack, redoStack: recordHistory ? [] : state.redoStack };
    }),

  deleteDrawing: (id) =>
    set((state) => {
      const undoStack = [...state.undoStack.slice(-39), state.drawings];
      const drawings = state.drawings.filter((d) => d.id !== id);
      void persistence.saveDrawings(drawings);
      return {
        drawings,
        undoStack,
        redoStack: [],
        selectedDrawingId: state.selectedDrawingId === id ? null : state.selectedDrawingId,
      };
    }),

  duplicateDrawing: (id) =>
    set((state) => {
      const orig = state.drawings.find((d) => d.id === id);
      if (!orig) return state;
      const maxZ = state.drawings.reduce((m, d) => Math.max(m, d.zIndex), 0);
      const spec = INSTRUMENTS[orig.symbol];
      const clone: DrawingObject = {
        ...orig,
        id: `drw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: `${orig.name} (Copy)`,
        sessionId: state.activeSessionId,
        points: orig.points.map((p) => ({ time: p.time, price: p.price + spec.pipSize * 4 })),
        zIndex: maxZ + 1,
        createdAt: Date.now(),
      };
      const undoStack = [...state.undoStack.slice(-39), state.drawings];
      const drawings = [...state.drawings, clone];
      void persistence.saveDrawings(drawings);
      return { drawings, undoStack, redoStack: [], selectedDrawingId: clone.id };
    }),

  bringDrawingToFront: (id) =>
    set((state) => {
      const maxZ = state.drawings.reduce((m, d) => Math.max(m, d.zIndex), 0);
      const drawings = state.drawings.map((d) => (d.id === id ? { ...d, zIndex: maxZ + 1 } : d));
      void persistence.saveDrawings(drawings);
      return { drawings };
    }),

  sendDrawingToBack: (id) =>
    set((state) => {
      const minZ = state.drawings.reduce((m, d) => Math.min(m, d.zIndex), 0);
      const drawings = state.drawings.map((d) => (d.id === id ? { ...d, zIndex: minZ - 1 } : d));
      void persistence.saveDrawings(drawings);
      return { drawings };
    }),

  reorderDrawing: (id, direction) =>
    set((state) => {
      const sorted = [...state.drawings].sort((a, b) => a.zIndex - b.zIndex);
      const idx = sorted.findIndex((d) => d.id === id);
      if (idx < 0) return state;
      const swapIdx = direction === 'up' ? idx + 1 : idx - 1;
      if (swapIdx < 0 || swapIdx >= sorted.length) return state;
      const tempZ = sorted[idx].zIndex;
      sorted[idx] = { ...sorted[idx], zIndex: sorted[swapIdx].zIndex };
      sorted[swapIdx] = { ...sorted[swapIdx], zIndex: tempZ };
      void persistence.saveDrawings(sorted);
      return { drawings: sorted };
    }),

  selectDrawing: (selectedDrawingId) => set({ selectedDrawingId }),

  removeAllDrawings: (symbolOnly) =>
    set((state) => {
      const undoStack = [...state.undoStack.slice(-39), state.drawings];
      const drawings = symbolOnly
        ? state.drawings.filter(
            (d) => !(d.symbol === symbolOnly && d.sessionId === state.activeSessionId)
          )
        : state.drawings.filter((d) => d.sessionId !== state.activeSessionId);
      void persistence.saveDrawings(drawings);
      return { drawings, undoStack, redoStack: [], selectedDrawingId: null };
    }),

  undo: () =>
    set((state) => {
      if (state.undoStack.length === 0) return state;
      const prev = state.undoStack[state.undoStack.length - 1];
      const undoStack = state.undoStack.slice(0, -1);
      const redoStack = [...state.redoStack.slice(-39), state.drawings];
      void persistence.saveDrawings(prev);
      return { drawings: prev, undoStack, redoStack, selectedDrawingId: null };
    }),

  redo: () =>
    set((state) => {
      if (state.redoStack.length === 0) return state;
      const next = state.redoStack[state.redoStack.length - 1];
      const redoStack = state.redoStack.slice(0, -1);
      const undoStack = [...state.undoStack.slice(-39), state.drawings];
      void persistence.saveDrawings(next);
      return { drawings: next, undoStack, redoStack, selectedDrawingId: null };
    }),

  saveDrawingTemplate: (name, style, tool) =>
    set((state) => {
      const tpl: DrawingTemplate = {
        id: `tpl_${Date.now()}`,
        name: name.trim() || 'Custom Preset',
        tool,
        style: { ...style },
      };
      const drawingTemplates = [...state.drawingTemplates, tpl];
      void persistence.saveTemplates(drawingTemplates);
      return { drawingTemplates };
    }),

  deleteDrawingTemplate: (id) =>
    set((state) => {
      const drawingTemplates = state.drawingTemplates.filter((t) => t.id !== id);
      void persistence.saveTemplates(drawingTemplates);
      return { drawingTemplates };
    }),

  // --- BAR REPLAY ENGINE (FORWARD-ONLY, REAL SQLITE 1M EXECUTION) ---
  toggleReplayMode: () => {
    const state = get();
    if (state.replayActive) {
      set((s) => ({
        replayActive: false,
        replayPickingBar: false,
        replayPlaying: false,
        replayTimestamp: null,
        replayStartTs: null,
        replayBarCount: 0,
        blindMode: false,
        blindRevealed: false,
        viewingRunId: null,
        highlightedTradeId: null,
        replayJumpSeq: s.replayJumpSeq + 1,
      }));
    } else {
      const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
      const prov = state.getProvenance(activePane.symbol);
      if (prov === 'none') {
        state.showToast('No market data available for this symbol. Sync data or enable Demo Mode.');
        set({ activeModal: 'data_manager' });
        return;
      }

      const ds = getRegisteredDataset(activePane.symbol);
      let startTs: number;
      if (prov === 'real' && ds && ds.minTs != null && ds.maxTs != null) {
        const tfSec = TIMEFRAME_SECONDS[activePane.timeframe];
        startTs = Math.max(ds.minTs + tfSec * 50, ds.maxTs - Math.max(86400 * 7, tfSec * 120));
        prefetchExecDaysAhead(activePane.symbol, startTs, 2);
      } else {
        const custom = state.customDatasets[activePane.symbol];
        const visible = getChartCandles(activePane.symbol, activePane.timeframe, null, custom);
        const defaultIdx = Math.floor(visible.length * 0.65);
        const bounds = getDatasetTimeBounds(activePane.symbol, custom);
        const rawTs = visible[defaultIdx]?.time ?? bounds.maxTime - 86400;
        startTs = snapTimestampToAvailableData(activePane.symbol, rawTs, custom);
      }

      set((s) => ({
        replayActive: true,
        replayPickingBar: true,
        replayPlaying: false,
        replayTimestamp: startTs,
        replayStartTs: startTs,
        replayBarCount: 0,
        replayJumpSeq: s.replayJumpSeq + 1,
        replayDatePickerOpen: false,
        viewingRunId: null,
      }));
      state.showToast('Bar Replay active — click any candle to set start or pick a date');
    }
  },

  openGoToDate: () => {
    const state = get();
    if (state.blindMode && !state.blindRevealed) {
      state.showToast('Date picker is hidden during Blind Mode — click Reveal first');
      return;
    }
    if (!state.replayActive) {
      const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
      const prov = state.getProvenance(activePane.symbol);
      if (prov === 'none') {
        set({ activeModal: 'data_manager' });
        return;
      }
      const bounds = getDatasetTimeBounds(activePane.symbol, state.customDatasets[activePane.symbol]);
      const ts =
        prov === 'real'
          ? bounds.maxTime
          : snapTimestampToAvailableData(
              activePane.symbol,
              bounds.maxTime,
              state.customDatasets[activePane.symbol]
            );
      set((s) => ({
        replayActive: true,
        replayPickingBar: false,
        replayPlaying: false,
        replayTimestamp: ts,
        replayStartTs: ts,
        replayBarCount: 0,
        replayJumpSeq: s.replayJumpSeq + 1,
        replayDatePickerOpen: true,
      }));
    } else {
      set({ replayDatePickerOpen: true, replayPickingBar: false, replayPlaying: false });
    }
  },

  setReplayDatePickerOpen: (replayDatePickerOpen) => set({ replayDatePickerOpen }),
  setReplayPickingBar: (replayPickingBar) =>
    set({ replayPickingBar, replayPlaying: false, replayDatePickerOpen: false }),
  setReplayPlaying: (replayPlaying) =>
    set({ replayPlaying, replayPickingBar: false, replayDatePickerOpen: false }),
  setReplaySpeed: (replaySpeed) => set({ replaySpeed }),
  setReplayStepSize: (replayStepSize) => set({ replayStepSize }),

  toggleBlindMode: () => {
    const state = get();
    if (!state.blindMode) {
      set({ blindMode: true, blindRevealed: false, replayDatePickerOpen: false });
      state.showToast('Blind Mode ON — symbol, dates & axis timestamps hidden until Reveal');
    } else {
      set({ blindMode: false, blindRevealed: false });
      state.showToast('Blind Mode OFF');
    }
  },

  revealBlindSession: () => {
    const state = get();
    if (!state.blindMode) return;
    set({ blindRevealed: true });
    const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
    const tsStr = state.replayTimestamp
      ? new Date(state.replayTimestamp * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
      : '';
    state.showToast(`Revealed: ${INSTRUMENTS[activePane.symbol].ticker} · ${tsStr}`);
  },

  startReplayAtTimestamp: async (timestamp) => {
    const state = get();
    const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
    const prov = state.getProvenance(activePane.symbol);
    const custom = state.customDatasets[activePane.symbol];
    const bounds = getDatasetTimeBounds(activePane.symbol, custom);
    const clamped = Math.max(bounds.minTime, Math.min(bounds.maxTime, Math.floor(timestamp)));

    let snapped = clamped;
    if (prov === 'real') {
      // Check if market had a bar at/near clamped; if not, snap to next open bar
      const probe = await fetchExecBarsBuffered(activePane.symbol, clamped - 3600, clamped);
      if (probe.length > 0) {
        snapped = probe[probe.length - 1].time;
      } else {
        const nextOpen = await fetchNextBarTs(activePane.symbol, clamped);
        if (nextOpen != null) {
          snapped = nextOpen;
          if (Math.abs(snapped - clamped) > 3600) {
            state.showToast(
              `Market closed at chosen time — snapped to ${new Date(snapped * 1000)
                .toISOString()
                .slice(0, 16)
                .replace('T', ' ')} UTC`
            );
          }
        }
      }
      prefetchExecDaysAhead(activePane.symbol, snapped, 2);
    } else {
      snapped = snapTimestampToAvailableData(activePane.symbol, clamped, custom);
      if (Math.abs(snapped - clamped) > 3600) {
        state.showToast(
          `Market closed at chosen time — snapped to ${new Date(snapped * 1000)
            .toISOString()
            .slice(0, 16)
            .replace('T', ' ')} UTC`
        );
      }
    }

    set((s) => ({
      replayActive: true,
      replayPickingBar: false,
      replayPlaying: false,
      replayTimestamp: snapped,
      replayStartTs: snapped,
      replayBarCount: 0,
      replayJumpSeq: s.replayJumpSeq + 1,
      replayDatePickerOpen: false,
    }));
  },

  stepReplayForward: async () => {
    if (stepInFlight) return;
    const state = get();
    if (!state.replayActive || state.replayTimestamp == null) return;

    stepInFlight = true;
    try {
      const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
      const stepSec = getStepSeconds(state.replayStepSize, activePane.timeframe);
      const custom = state.customDatasets[activePane.symbol];
      const prov = state.getProvenance(activePane.symbol);
      const bounds = getDatasetTimeBounds(activePane.symbol, custom);
      const maxTime = bounds.maxTime;
      const prevTs = state.replayTimestamp;
      let nextTs = Math.min(maxTime, prevTs + stepSec);

      if (nextTs <= prevTs) {
        set({ replayPlaying: false });
        return;
      }

      // Skip weekend / closed-market gaps cleanly so Step Forward never stalls
      let activeExecBars: Candle[] = [];
      let jumpedGap = false;
      if (prov === 'real') {
        activeExecBars = await fetchExecBarsBuffered(activePane.symbol, prevTs, nextTs);
        if (activeExecBars.length === 0 && nextTs < maxTime) {
          const nextOpen = await fetchNextBarTs(activePane.symbol, prevTs);
          if (nextOpen != null && nextOpen > prevTs) {
            nextTs = Math.min(maxTime, Math.max(nextTs, nextOpen));
            activeExecBars = await fetchExecBarsBuffered(activePane.symbol, prevTs, nextTs);
            jumpedGap = nextTs - prevTs > stepSec * 2;
          }
        }
      } else {
        activeExecBars = getReplayExecutionBars(activePane.symbol, prevTs, nextTs, custom);
        if (activeExecBars.length === 0 && !custom && activePane.symbol !== 'BTCUSD' && nextTs < maxTime) {
          const master = historicalDataGenerator.getMasterDaily(activePane.symbol);
          const nextDay = master.find((d) => d.time > prevTs);
          if (nextDay) {
            nextTs = Math.min(maxTime, Math.max(nextTs, nextDay.time));
            activeExecBars = getReplayExecutionBars(activePane.symbol, prevTs, nextTs, custom);
            jumpedGap = nextTs - prevTs > stepSec * 2;
          }
        }
      }

      // Re-read freshest broker state right before evaluating fills
      const fresh = get();
      const activeSymbols = new Set<SymbolId>([
        ...fresh.positions.map((p) => p.symbol),
        ...fresh.pendingOrders.map((o) => o.symbol),
      ]);

      let pendingOrders = fresh.pendingOrders;
      let positions = fresh.positions;
      let closedTrades = fresh.closedTrades;
      let balance = fresh.balance;
      const allNewlyClosed: ClosedTrade[] = [];

      for (const sym of activeSymbols) {
        const symProv = fresh.getProvenance(sym);
        let execBars: Candle[];
        if (sym === activePane.symbol && activeExecBars.length > 0) {
          execBars = activeExecBars;
        } else if (symProv === 'real') {
          execBars = await fetchExecBarsBuffered(sym, prevTs, nextTs);
        } else {
          execBars = getReplayExecutionBars(sym, prevTs, nextTs, fresh.customDatasets[sym]);
        }

        const friction = fresh.frictions[sym];
        for (let i = 0; i < execBars.length; i++) {
          const res = processBarForBroker({
            symbol: sym,
            bar: execBars[i],
            pendingOrders,
            positions,
            friction,
          });
          pendingOrders = res.pendingOrders;
          positions = res.positions;
          if (res.newlyClosed.length > 0) {
            allNewlyClosed.push(...res.newlyClosed);
            closedTrades = [...res.newlyClosed, ...closedTrades];
            for (const ct of res.newlyClosed) {
              balance = Number((balance + ct.pnlUsd).toFixed(2));
            }
          }
        }
      }

      const lastActiveBar = activeExecBars[activeExecBars.length - 1];
      const nextPrices = lastActiveBar
        ? {
            ...fresh.activePrices,
            [activePane.symbol]: {
              price: lastActiveBar.close,
              time: lastActiveBar.time,
              prevClose: fresh.activePrices[activePane.symbol]?.prevClose ?? lastActiveBar.open,
            },
          }
        : fresh.activePrices;

      set((s) => ({
        replayTimestamp: nextTs,
        replayBarCount: s.replayBarCount + 1,
        replayPlaying: nextTs >= maxTime ? false : s.replayPlaying,
        pendingOrders,
        positions,
        closedTrades,
        balance,
        activePrices: nextPrices,
      }));

      if (allNewlyClosed.length > 0) {
        const first = allNewlyClosed[0];
        const reasonTag = first.exitReason === 'tp' ? 'TP hit' : first.exitReason === 'sl' ? 'SL hit' : 'Closed';
        const sign = first.pnlUsd >= 0 ? '+' : '';
        get().showToast(`${reasonTag}: ${sign}$${first.pnlUsd.toFixed(2)} (${sign}${first.rMultiple}R)`);
        persistBrokerState(get());
      } else if (
        closedTrades.length !== fresh.closedTrades.length ||
        positions.length !== fresh.positions.length
      ) {
        persistBrokerState(get());
      } else if (jumpedGap) {
        get().showToast('Skipped market closure gap');
      }
    } finally {
      stepInFlight = false;
    }
  },

  jumpReplayToNextSession: async () => {
    const state = get();
    if (!state.replayActive || state.replayTimestamp == null) return;
    const currentSession = getTradingSession(state.replayTimestamp);
    const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
    const custom = state.customDatasets[activePane.symbol];
    const bounds = getDatasetTimeBounds(activePane.symbol, custom);
    let cursor = Math.floor(state.replayTimestamp / 3600) * 3600 + 3600;
    const limit = Math.min(bounds.maxTime, state.replayTimestamp + 96 * 3600);
    while (cursor <= limit && getTradingSession(cursor) === currentSession) {
      cursor += 3600;
    }
    if (cursor <= bounds.maxTime) {
      const prov = state.getProvenance(activePane.symbol);
      let target = cursor;
      if (prov === 'real') {
        const nextOpen = await fetchNextBarTs(activePane.symbol, cursor - 60);
        if (nextOpen != null) target = nextOpen;
      } else {
        const snapped = snapTimestampToAvailableData(activePane.symbol, cursor, custom);
        target = snapped > state.replayTimestamp ? snapped : cursor;
      }
      set((s) => ({
        replayTimestamp: target,
        replayPlaying: false,
        replayJumpSeq: s.replayJumpSeq + 1,
      }));
      if (!state.blindMode || state.blindRevealed) {
        state.showToast(`Jumped to ${getTradingSession(target)} Session`);
      }
    }
  },

  jumpReplayToRandomDate: async (blind = false) => {
    const state = get();
    const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];

    // If blind random requested, choose randomly among available real (or demo/custom) symbols
    let targetSymbol = activePane.symbol;
    if (blind) {
      const realSyms = Object.keys(state.serverDatasets) as SymbolId[];
      const customSyms = Object.keys(state.customDatasets).filter(
        (k) => (state.customDatasets[k as SymbolId]?.length ?? 0) > 0
      ) as SymbolId[];
      const pool =
        realSyms.length > 0
          ? realSyms
          : customSyms.length > 0
            ? customSyms
            : state.demoModeEnabled
              ? (Object.keys(INSTRUMENTS) as SymbolId[])
              : [];
      if (pool.length === 0) {
        state.showToast('Sync real market data or enable Demo Mode before starting Blind Replay');
        set({ activeModal: 'data_manager' });
        return;
      }
      targetSymbol = pool[Math.floor(Math.random() * pool.length)];
    }

    const custom = state.customDatasets[targetSymbol];
    const prov = state.getProvenance(targetSymbol);
    if (prov === 'none') {
      set({ activeModal: 'data_manager' });
      return;
    }

    const bounds = getDatasetTimeBounds(targetSymbol, custom);
    const span = bounds.maxTime - bounds.minTime;
    if (span < 3600) return;

    const minTs = bounds.minTime + Math.min(30 * 86400, Math.floor(span * 0.08));
    const maxTs = bounds.minTime + Math.floor(span * 0.92);
    const usedForSym = state.replayedWindows.filter((w) => w.symbol === targetSymbol);

    // Pick a date outside previously replayed 7-day windows (up to 15 tries)
    let rawRand = minTs + Math.floor(Math.random() * Math.max(3600, maxTs - minTs));
    for (let attempt = 0; attempt < 15; attempt++) {
      const candidate = minTs + Math.floor(Math.random() * Math.max(3600, maxTs - minTs));
      const overlaps = usedForSym.some(
        (w) => candidate >= w.fromTs - 3 * 86400 && candidate <= w.toTs + 3 * 86400
      );
      if (!overlaps) {
        rawRand = candidate;
        break;
      }
    }

    let snapped = rawRand;
    if (prov === 'real') {
      const nextOpen = await fetchNextBarTs(targetSymbol, rawRand);
      if (nextOpen != null) snapped = nextOpen;
      prefetchExecDaysAhead(targetSymbol, snapped, 2);
    } else {
      snapped = snapTimestampToAvailableData(targetSymbol, rawRand, custom);
    }

    const nextWindows: ReplayedWindow[] = [
      ...state.replayedWindows.slice(-199),
      { symbol: targetSymbol, fromTs: snapped, toTs: snapped + 7 * 86400, createdAt: Date.now() },
    ];
    void persistence.saveReplayedWindows(nextWindows);

    set((s) => ({
      panes:
        targetSymbol !== activePane.symbol
          ? s.panes.map((p) =>
              p.id === activePane.id || s.syncSymbol ? { ...p, symbol: targetSymbol } : p
            )
          : s.panes,
      replayActive: true,
      replayPickingBar: false,
      replayPlaying: false,
      replayTimestamp: snapped,
      replayStartTs: snapped,
      replayBarCount: 0,
      blindMode: blind ? true : s.blindMode,
      blindRevealed: false,
      replayedWindows: nextWindows,
      viewingRunId: null,
      replayJumpSeq: s.replayJumpSeq + 1,
    }));

    state.showToast(
      blind
        ? 'Blind Replay started — symbol & date hidden until you click Reveal'
        : 'Jumped to random historical date'
    );
  },

  saveRunAndReset: (customName) => {
    const state = get();
    const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
    const prov = state.getProvenance(activePane.symbol);
    const analytics = computePerformanceAnalytics(state.closedTrades, state.startingBalance);

    // Archive current run if any trades were taken or drawings placed in this session
    const sessionDrawings = state.drawings.filter((d) => d.sessionId === state.activeSessionId);
    let nextSavedRuns = state.savedRuns;
    if (state.closedTrades.length > 0 || sessionDrawings.length > 0) {
      const runId = `run_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const runNum = state.savedRuns.length + 1;
      const startTs =
        state.replayStartTs ??
        state.closedTrades[state.closedTrades.length - 1]?.entryTime ??
        state.replayTimestamp ??
        Math.floor(Date.now() / 1000);
      const endTs =
        state.replayTimestamp ??
        state.closedTrades[0]?.exitTime ??
        startTs;

      const cleaned = stripInlineScreenshotsForPersistence([], state.closedTrades);
      const archived: SavedRun = {
        id: runId,
        name: (customName && customName.trim()) || `Run #${runNum} · ${activePane.timeframe}`,
        sessionId: state.activeSessionId,
        symbol: activePane.symbol,
        timeframe: activePane.timeframe,
        blindMode: state.blindMode,
        revealed: !state.blindMode || state.blindRevealed,
        startTs,
        endTs,
        startingBalance: state.startingBalance,
        endingBalance: state.balance,
        netPnlUsd: analytics.netProfitUsd,
        netR: analytics.netR,
        winRatePct: analytics.winRatePct,
        profitFactor: analytics.profitFactor,
        maxDrawdownPct: analytics.maxDrawdownPct,
        tradeCount: state.closedTrades.length,
        trades: cleaned.closedTrades.map((t) => ({ ...t, runId })),
        drawings: sessionDrawings,
        friction: { ...state.frictions[activePane.symbol] },
        provenance: prov === 'none' ? 'real' : prov,
        createdAt: Date.now(),
      };
      nextSavedRuns = [archived, ...state.savedRuns];
      void persistence.saveRuns(nextSavedRuns);
    }

    const newSessionId = makeSessionId();
    const custom = state.customDatasets[activePane.symbol];
    const bounds = getDatasetTimeBounds(activePane.symbol, custom);
    const resetTs = Math.max(bounds.minTime, bounds.maxTime - 86400 * 14);

    set((s) => ({
      activeSessionId: newSessionId,
      savedRuns: nextSavedRuns,
      viewingRunId: null,
      highlightedTradeId: null,
      replayActive: s.replayActive,
      replayPlaying: false,
      replayPickingBar: false,
      replayTimestamp: s.replayActive ? resetTs : null,
      replayStartTs: s.replayActive ? resetTs : null,
      replayBarCount: 0,
      replayJumpSeq: s.replayJumpSeq + 1,
      balance: s.startingBalance,
      positions: [],
      pendingOrders: [],
      closedTrades: [],
      selectedDrawingId: null,
    }));
    persistBrokerState(get());
    state.showToast(
      nextSavedRuns.length > state.savedRuns.length
        ? 'Run archived to Runs tab & fresh session started'
        : 'Fresh paper session started'
    );
  },

  deleteSavedRun: (runId) => {
    set((state) => {
      const target = state.savedRuns.find((r) => r.id === runId);
      if (target) {
        for (const tr of target.trades) {
          void persistence.deleteScreenshotsForId(tr.id);
        }
      }
      const next = state.savedRuns.filter((r) => r.id !== runId);
      void persistence.saveRuns(next);
      return {
        savedRuns: next,
        viewingRunId: state.viewingRunId === runId ? null : state.viewingRunId,
      };
    });
    get().showToast('Saved run deleted');
  },

  setViewingRun: (viewingRunId) => set({ viewingRunId }),

  jumpToTrade: async (trade, runId = null) => {
    const state = get();
    const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
    set((s) => ({
      panes:
        activePane.symbol !== trade.symbol
          ? s.panes.map((p) =>
              p.id === activePane.id || s.syncSymbol ? { ...p, symbol: trade.symbol } : p
            )
          : s.panes,
      viewingRunId: runId,
      highlightedTradeId: trade.id,
      replayActive: true,
      replayPlaying: false,
      replayPickingBar: false,
      replayTimestamp: trade.exitTime,
      replayJumpSeq: s.replayJumpSeq + 1,
    }));
    state.showToast(
      `Jumped to ${trade.side.toUpperCase()} trade (${trade.rMultiple >= 0 ? '+' : ''}${trade.rMultiple}R)`
    );
  },

  // --- PAPER BROKER & CHECKLIST ---
  setStartingBalance: (startingBalance) => {
    const clean = Math.max(100, startingBalance);
    set((state) => ({
      startingBalance: clean,
      balance: state.closedTrades.length === 0 ? clean : state.balance,
    }));
    persistBrokerState(get());
  },

  updateFriction: (symbol, patch) =>
    set((state) => ({
      frictions: {
        ...state.frictions,
        [symbol]: { ...state.frictions[symbol], ...patch },
      },
    })),

  setChecklistItems: (checklistItems) => {
    set({ checklistItems });
    persistPrefs(get());
  },

  toggleChecklistSelection: (id) =>
    set((state) => {
      const exists = state.selectedChecklistIds.includes(id);
      return {
        selectedChecklistIds: exists
          ? state.selectedChecklistIds.filter((c) => c !== id)
          : [...state.selectedChecklistIds, id],
      };
    }),

  resetChecklistSelection: () => set({ selectedChecklistIds: [] }),

  placeOrder: (params) => {
    const state = get();
    const latest = getLatestPriceForSymbol(state, params.symbol);
    const entryPrice = params.type === 'market' ? latest.price : (params.entryPrice ?? latest.price);

    let lots = params.lots;
    if (!lots || lots <= 0) {
      if (params.stopLoss != null && params.riskValue != null) {
        lots = calculatePositionSize({
          symbol: params.symbol,
          accountBalance: Math.max(100, state.balance),
          riskMode: params.riskMode || 'percent',
          riskValue: params.riskValue,
          entryPrice,
          stopLossPrice: params.stopLoss,
        }).lots;
      } else {
        lots = INSTRUMENTS[params.symbol].minLot * 10;
      }
    }

    const tickedLabels =
      params.checklist ??
      state.checklistItems
        .filter((item) => state.selectedChecklistIds.includes(item.id))
        .map((item) => item.label);

    if (params.type === 'market') {
      const pos = createMarketPosition({
        symbol: params.symbol,
        side: params.side,
        midPrice: latest.price,
        time: latest.time,
        lots,
        stopLoss: params.stopLoss,
        takeProfit: params.takeProfit,
        timeframe: params.timeframe,
        friction: state.frictions[params.symbol],
        tag: params.tag,
        notes: params.notes,
        hasEntryScreenshot: Boolean(params.entryScreenshot),
        checklist: tickedLabels,
      });

      if (params.entryScreenshot) {
        void persistence.saveScreenshotDataUrlAsBlob(pos.id, 'entry', params.entryScreenshot);
      }

      set((s) => ({
        positions: [pos, ...s.positions],
        bottomDrawerOpen: true,
        bottomDrawerTab: 'positions',
      }));
      persistBrokerState(get());
      const symLabel = state.blindMode && !state.blindRevealed ? 'HIDDEN' : params.symbol;
      state.showToast(`${params.side.toUpperCase()} ${lots} lots ${symLabel} @ ${pos.entryPrice}`);
    } else {
      const ord = createPendingOrder({
        symbol: params.symbol,
        side: params.side,
        type: params.type,
        entryPrice,
        stopLoss: params.stopLoss,
        takeProfit: params.takeProfit,
        lots,
        time: latest.time,
        timeframe: params.timeframe,
        tag: params.tag,
      });
      set((s) => ({
        pendingOrders: [ord, ...s.pendingOrders],
        bottomDrawerOpen: true,
        bottomDrawerTab: 'positions',
      }));
      persistBrokerState(get());
      state.showToast(`${params.side.toUpperCase()} ${params.type.toUpperCase()} placed @ ${entryPrice}`);
    }
  },

  modifyPositionLevels: (positionId, patch) => {
    set((state) => ({
      positions: state.positions.map((p) => (p.id === positionId ? { ...p, ...patch } : p)),
    }));
    persistBrokerState(get());
  },

  movePositionToBreakeven: (positionId) => {
    set((state) => ({
      positions: state.positions.map((p) =>
        p.id === positionId ? { ...p, stopLoss: p.entryPrice } : p
      ),
    }));
    persistBrokerState(get());
    get().showToast('Stop Loss moved to Breakeven');
  },

  closePosition: (positionId, fraction = 1, exitScreenshot) => {
    const state = get();
    const pos = state.positions.find((p) => p.id === positionId);
    if (!pos) return;
    const latest = getLatestPriceForSymbol(state, pos.symbol);
    const { closedTrade, remainingPosition } = closePositionPartialOrFull({
      position: pos,
      exitMidPrice: latest.price,
      exitTime: latest.time,
      fraction,
      reason: fraction < 1 ? 'partial' : 'manual',
      friction: state.frictions[pos.symbol],
      hasExitScreenshot: Boolean(exitScreenshot),
    });

    if (pos.hasEntryScreenshot) {
      void persistence.loadScreenshotBlob(pos.id, 'entry').then((blob) => {
        if (blob) void persistence.saveScreenshotBlob(closedTrade.id, 'entry', blob);
      });
    }
    if (exitScreenshot) {
      void persistence.saveScreenshotDataUrlAsBlob(closedTrade.id, 'exit', exitScreenshot);
    }

    set((s) => ({
      positions: remainingPosition
        ? s.positions.map((p) => (p.id === positionId ? remainingPosition : p))
        : s.positions.filter((p) => p.id !== positionId),
      closedTrades: [closedTrade, ...s.closedTrades],
      balance: Number((s.balance + closedTrade.pnlUsd).toFixed(2)),
    }));
    persistBrokerState(get());
    state.showToast(
      `Closed ${closedTrade.lots} lots (${closedTrade.pnlUsd >= 0 ? '+' : ''}$${closedTrade.pnlUsd.toFixed(2)})`
    );
  },

  reversePosition: (positionId) => {
    const state = get();
    const pos = state.positions.find((p) => p.id === positionId);
    if (!pos) return;
    const oppositeSide: OrderSide = pos.side === 'buy' ? 'sell' : 'buy';
    state.closePosition(positionId, 1);
    state.placeOrder({
      symbol: pos.symbol,
      side: oppositeSide,
      type: 'market',
      stopLoss: null,
      takeProfit: null,
      lots: pos.lots,
      timeframe: pos.timeframe,
      tag: 'Reversal',
    });
  },

  flattenAllPositions: () => {
    const state = get();
    const ids = state.positions.map((p) => p.id);
    for (const id of ids) {
      get().closePosition(id, 1);
    }
    set({ pendingOrders: [] });
    persistBrokerState(get());
    state.showToast('All positions flattened & pending orders canceled');
  },

  cancelPendingOrder: (orderId) => {
    set((state) => ({
      pendingOrders: state.pendingOrders.filter((o) => o.id !== orderId),
    }));
    persistBrokerState(get());
  },

  updateTradeJournal: (tradeId, patch) => {
    if (patch.entryScreenshot) {
      void persistence.saveScreenshotDataUrlAsBlob(tradeId, 'entry', patch.entryScreenshot);
    }
    if (patch.exitScreenshot) {
      void persistence.saveScreenshotDataUrlAsBlob(tradeId, 'exit', patch.exitScreenshot);
    }
    const cleanPatch: Partial<ClosedTrade> = { ...patch };
    if (patch.entryScreenshot) {
      delete cleanPatch.entryScreenshot;
      cleanPatch.hasEntryScreenshot = true;
    }
    if (patch.exitScreenshot) {
      delete cleanPatch.exitScreenshot;
      cleanPatch.hasExitScreenshot = true;
    }

    set((state) => ({
      closedTrades: state.closedTrades.map((t) =>
        t.id === tradeId ? { ...t, ...cleanPatch } : t
      ),
    }));
    persistBrokerState(get());
  },

  resetAccount: () => {
    get().saveRunAndReset();
  },

  saveStrategy: (strategy) =>
    set((state) => {
      const exists = state.strategies.some((s) => s.id === strategy.id);
      const strategies = exists
        ? state.strategies.map((s) => (s.id === strategy.id ? strategy : s))
        : [...state.strategies, strategy];
      void persistence.saveStrategies(strategies);
      return { strategies };
    }),

  setActiveStrategyResult: (activeStrategyResult) => set({ activeStrategyResult }),

  setRightSidebarOpen: (rightSidebarOpen) => set({ rightSidebarOpen }),
  setRightSidebarTab: (rightSidebarTab) => set({ rightSidebarTab, rightSidebarOpen: true }),
  setBottomDrawerOpen: (bottomDrawerOpen) => set({ bottomDrawerOpen }),
  setBottomDrawerTab: (bottomDrawerTab) => set({ bottomDrawerTab, bottomDrawerOpen: true }),
  setBottomDrawerHeight: (bottomDrawerHeight) =>
    set({ bottomDrawerHeight: Math.max(180, Math.min(560, bottomDrawerHeight)) }),
  setOrderPanelOpen: (orderPanelOpen) => set({ orderPanelOpen }),
  setActiveModal: (activeModal) => set({ activeModal }),

  requestConfirm: (confirmDialog) => set({ confirmDialog }),
  closeConfirm: () => set({ confirmDialog: null }),

  showToast: (msg) => {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toastMessage: msg });
    toastTimer = setTimeout(() => {
      set({ toastMessage: null });
    }, 3200);
  },
}));
