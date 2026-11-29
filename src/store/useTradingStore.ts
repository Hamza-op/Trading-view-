import { create } from 'zustand';
import {
  Candle,
  ChartPaneState,
  ChartSettings,
  ChartType,
  ClosedTrade,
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
  DATASET_START_TIME,
  MarketSyncProgress,
  getBase1mCandles,
  getChartCandles,
  getDatasetTimeBounds,
  getReplayExecutionBars,
  historicalDataGenerator,
  snapTimestampToAvailableData,
} from '../data/historicalGenerator';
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
import { BUILT_IN_STRATEGIES } from '../backtest/strategyRunner';

export interface CrosshairData {
  time: number | null;
  price: number | null;
  candle: Candle | null;
  sourcePaneId: string | null;
}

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
    symbol: 'OANDA:XAUUSD',
    timeframe: '15m',
    chartType: 'candles',
    priceScaleMode: 'normal',
    autoScale: true,
    invertJpyUsd: false,
  },
  {
    id: 'pane-2',
    symbol: 'OANDA:XAUUSD',
    timeframe: '4H',
    chartType: 'candles',
    priceScaleMode: 'normal',
    autoScale: true,
    invertJpyUsd: false,
  },
  {
    id: 'pane-3',
    symbol: 'BTCUSD',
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

export interface TradingState {
  // Hydration, All-Markets DB Sync & WS status
  hydrated: boolean;
  marketDataRevision: number;
  marketDbSync: MarketSyncProgress;
  wsConnected: boolean;
  liveStreamEnabled: boolean;
  liveTicks: Partial<Record<SymbolId, MarketTick>>;
  customDatasets: Partial<Record<SymbolId, Candle[]>>;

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

  // Bar Replay Engine
  replayActive: boolean;
  replayPickingBar: boolean;
  replayPlaying: boolean;
  replaySpeed: number; // 0.5, 1, 2, 5, 10, 25
  replayTimestamp: number | null;
  replayJumpSeq: number;
  replayDatePickerOpen: boolean;

  // Paper Trading Broker & Risk Manager
  startingBalance: number;
  balance: number;
  positions: OpenPosition[];
  pendingOrders: PendingOrder[];
  closedTrades: ClosedTrade[];
  frictions: Record<SymbolId, InstrumentFriction>;
  orderPanelOpen: boolean;

  // Automated Strategy Tester
  strategies: StrategyDefinition[];
  activeStrategyResult: StrategyBacktestResult | null;

  // UI Panels & Modals
  rightSidebarOpen: boolean;
  rightSidebarTab: 'watchlist' | 'object_tree' | 'data_window';
  bottomDrawerOpen: boolean;
  bottomDrawerTab: 'positions' | 'journal' | 'analytics' | 'strategy';
  bottomDrawerHeight: number;
  activeModal: null | 'symbol_search' | 'indicators' | 'settings' | 'data_importer';
  toastMessage: string | null;

  // Actions
  hydrateFromIndexedDB: () => Promise<void>;
  syncAllMarketsToDB: (forceRefresh?: boolean) => Promise<void>;
  setWsConnected: (connected: boolean) => void;
  setLiveStreamEnabled: (enabled: boolean) => void;
  ingestLiveTicks: (ticks: MarketTick[]) => void;
  setCustomDataset: (symbol: SymbolId, candles: Candle[]) => void;
  clearCustomDataset: (symbol: SymbolId) => void;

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
  setVisibilityFlags: (patch: Partial<{ hideDrawings: boolean; hideIndicators: boolean; hidePositions: boolean }>) => void;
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

  // Bar Replay
  toggleReplayMode: () => void;
  openGoToDate: () => void;
  setReplayDatePickerOpen: (open: boolean) => void;
  setReplayPickingBar: (picking: boolean) => void;
  setReplayPlaying: (playing: boolean) => void;
  setReplaySpeed: (speed: number) => void;
  startReplayAtTimestamp: (timestamp: number) => void;
  stepReplayForward: () => void;
  stepReplayBackward: () => void;
  jumpReplayToNextSession: () => void;
  jumpReplayToRandomDate: () => void;
  resetReplaySession: () => void;

  // Paper Broker
  setStartingBalance: (amount: number) => void;
  updateFriction: (symbol: SymbolId, patch: Partial<InstrumentFriction>) => void;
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
  }) => void;
  modifyPositionLevels: (positionId: string, patch: { stopLoss?: number | null; takeProfit?: number | null }) => void;
  movePositionToBreakeven: (positionId: string) => void;
  closePosition: (positionId: string, fraction?: number, exitScreenshot?: string) => void;
  reversePosition: (positionId: string) => void;
  flattenAllPositions: () => void;
  cancelPendingOrder: (orderId: string) => void;
  updateTradeJournal: (tradeId: string, patch: Partial<Pick<ClosedTrade, 'notes' | 'tags' | 'exitScreenshot' | 'entryScreenshot'>>) => void;
  resetAccount: () => void;

  // Strategy Tester
  saveStrategy: (strategy: StrategyDefinition) => void;
  setActiveStrategyResult: (result: StrategyBacktestResult | null) => void;

  // UI controls
  setRightSidebarOpen: (open: boolean) => void;
  setRightSidebarTab: (tab: 'watchlist' | 'object_tree' | 'data_window') => void;
  setBottomDrawerOpen: (open: boolean) => void;
  setBottomDrawerTab: (tab: 'positions' | 'journal' | 'analytics' | 'strategy') => void;
  setBottomDrawerHeight: (h: number) => void;
  setOrderPanelOpen: (open: boolean) => void;
  setActiveModal: (modal: TradingState['activeModal']) => void;
  showToast: (msg: string) => void;
}

function getLatestPriceForSymbol(state: TradingState, symbol: SymbolId): { price: number; time: number } {
  if (state.replayActive && state.replayTimestamp != null) {
    const candles = getChartCandles(symbol, '1m', state.replayTimestamp, state.customDatasets[symbol]);
    if (candles.length > 0) {
      const last = candles[candles.length - 1];
      return { price: last.close, time: last.time };
    }
  }
  const candles = getBase1mCandles(symbol, state.customDatasets[symbol]);
  const last = candles[candles.length - 1];
  const tick = state.liveTicks[symbol];
  if (
    tick &&
    state.liveStreamEnabled &&
    (!last || Math.abs(tick.price - last.close) / Math.max(1e-6, last.close) < 0.05)
  ) {
    return { price: tick.price, time: tick.timestamp };
  }
  return last ? { price: last.close, time: last.time } : { price: INSTRUMENTS[symbol].basePrice, time: DATASET_END_TIME };
}

function persistBrokerState(state: TradingState) {
  void persistence.saveSession({
    startingBalance: state.startingBalance,
    balance: state.balance,
    positions: state.positions,
    pendingOrders: state.pendingOrders,
    closedTrades: state.closedTrades,
    updatedAt: Date.now(),
  });
}

function persistPrefs(state: TradingState) {
  void persistence.savePreferences({
    chartSettings: state.chartSettings,
    favoriteTimeframes: state.favoriteTimeframes,
    favoriteTools: state.favoriteTools,
    indicators: state.indicators,
  });
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;

export const useTradingStore = create<TradingState>((set, get) => ({
  hydrated: false,
  marketDataRevision: 0,
  marketDbSync: {
    status: 'idle',
    completedSymbols: 0,
    totalSymbols: 6,
    currentSymbol: null,
    totalBarsSaved: 0,
    markets: {},
  },
  wsConnected: false,
  liveStreamEnabled: true,
  liveTicks: {},
  customDatasets: {},

  layoutMode: '1',
  panes: INITIAL_PANES,
  activePaneId: 'pane-1',
  syncSymbol: true,
  syncCrosshair: true,
  syncTime: true,
  syncDrawings: true,
  crosshair: { time: null, price: null, candle: null, sourcePaneId: null },
  syncedTimeRange: null,

  favoriteTimeframes: ['1m', '5m', '15m', '1H', '4H', '1D'],
  chartSettings: DEFAULT_CHART_SETTINGS,

  indicators: DEFAULT_INDICATORS,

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
  replayTimestamp: null,
  replayJumpSeq: 0,
  replayDatePickerOpen: false,

  startingBalance: 10000,
  balance: 10000,
  positions: [],
  pendingOrders: [],
  closedTrades: [],
  frictions: INITIAL_FRICTIONS,
  orderPanelOpen: false,

  strategies: BUILT_IN_STRATEGIES,
  activeStrategyResult: null,

  rightSidebarOpen: true,
  rightSidebarTab: 'watchlist',
  bottomDrawerOpen: false,
  bottomDrawerTab: 'positions',
  bottomDrawerHeight: 280,
  activeModal: null,
  toastMessage: null,

  hydrateFromIndexedDB: async () => {
    try {
      set((s) => ({ marketDbSync: { ...s.marketDbSync, status: 'hydrating' } }));
      const [drawings, templates, session, strategies, prefs, dbMarkets] = await Promise.all([
        persistence.loadDrawings(),
        persistence.loadTemplates(),
        persistence.loadSession(),
        persistence.loadStrategies(),
        persistence.loadPreferences(),
        historicalDataGenerator.hydrateAllMarketsFromDB(),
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

        const allHydrated = dbMarkets.hydratedCount === allSymbols.length;

        return {
          hydrated: true,
          marketDataRevision: dbMarkets.hydratedCount > 0 ? state.marketDataRevision + 1 : state.marketDataRevision,
          marketDbSync: {
            status: allHydrated ? 'ready' : 'idle',
            completedSymbols: dbMarkets.hydratedCount,
            totalSymbols: allSymbols.length,
            currentSymbol: null,
            totalBarsSaved: dbMarkets.totalBars,
            markets: dbMarkets.markets,
          },
          customDatasets,
          drawings: drawings ?? state.drawings,
          drawingTemplates: mergedTemplates,
          startingBalance: session?.startingBalance ?? state.startingBalance,
          balance: session?.balance ?? state.balance,
          positions: session?.positions ?? state.positions,
          pendingOrders: session?.pendingOrders ?? state.pendingOrders,
          closedTrades: session?.closedTrades ?? state.closedTrades,
          strategies: mergedStrategies,
          chartSettings: prefs?.chartSettings ? { ...state.chartSettings, ...prefs.chartSettings } : state.chartSettings,
          favoriteTimeframes: prefs?.favoriteTimeframes ?? state.favoriteTimeframes,
          favoriteTools: prefs?.favoriteTools ?? state.favoriteTools,
          indicators: prefs?.indicators ?? state.indicators,
        };
      });

      // Auto-download & cache all 6 markets in IndexedDB if any market is missing or still using local fallback
      const hasLocalFallback = allSymbols.some((sym) => dbMarkets.markets[sym]?.source === 'local');
      if (dbMarkets.hydratedCount < allSymbols.length || hasLocalFallback) {
        void get().syncAllMarketsToDB(hasLocalFallback);
      }
    } catch {
      set({ hydrated: true });
    }
  },

  syncAllMarketsToDB: async (forceRefresh = false) => {
    const current = get().marketDbSync;
    if (current.status === 'syncing') return;

    const result = await historicalDataGenerator.syncAllMarketsToDB({
      forceRefresh,
      onProgress: (progress) => {
        set((state) => ({
          marketDbSync: progress,
          marketDataRevision: state.marketDataRevision + 1,
        }));
      },
    });

    set((state) => ({
      marketDbSync: result,
      marketDataRevision: state.marketDataRevision + 1,
    }));
    if (forceRefresh) {
      get().showToast(
        `Synced & saved all ${result.totalSymbols} markets (${result.totalBarsSaved.toLocaleString()} bars) in IndexedDB`
      );
    }
  },

  setWsConnected: (wsConnected) => set({ wsConnected }),
  setLiveStreamEnabled: (liveStreamEnabled) => set({ liveStreamEnabled }),
  ingestLiveTicks: (ticks) =>
    set((state) => {
      const next = { ...state.liveTicks };
      for (const t of ticks) {
        next[t.symbol] = t;
      }
      return { liveTicks: next };
    }),

  setCustomDataset: (symbol, candles) => {
    void persistence.saveCustomDataset(symbol, candles);
    set((state) => ({
      customDatasets: { ...state.customDatasets, [symbol]: candles },
      replayActive: false,
      replayTimestamp: null,
      replayPlaying: false,
    }));
    get().showToast(`Imported ${candles.length.toLocaleString()} candles for ${symbol}`);
  },

  clearCustomDataset: (symbol) => {
    void persistence.saveCustomDataset(symbol, []);
    set((state) => {
      const next = { ...state.customDatasets };
      delete next[symbol];
      return { customDatasets: next };
    });
    get().showToast(`Restored built-in dataset for ${symbol}`);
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
      return { panes, selectedDrawingId: null };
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
      magnetMode: state.magnetMode === 'off' ? 'weak' : state.magnetMode === 'weak' ? 'strong' : 'off',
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
      const next = exists ? state.favoriteTools.filter((t) => t !== tool) : [...state.favoriteTools, tool];
      return { favoriteTools: next };
    });
    persistPrefs(get());
  },

  setShowFavoritesBar: (showFavoritesBar) => set({ showFavoritesBar }),

  addDrawing: (drawing) =>
    set((state) => {
      const undoStack = [...state.undoStack.slice(-39), state.drawings];
      const drawings = [...state.drawings, drawing];
      void persistence.saveDrawings(drawings);
      return {
        drawings,
        undoStack,
        redoStack: [],
        selectedDrawingId: drawing.id,
        activeTool: state.stayInDrawingMode ? state.activeTool : 'crosshair',
      };
    }),

  updateDrawing: (id, patch, recordHistory = false) =>
    set((state) => {
      const undoStack = recordHistory ? [...state.undoStack.slice(-39), state.drawings] : state.undoStack;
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
      const drawings = symbolOnly ? state.drawings.filter((d) => d.symbol !== symbolOnly) : [];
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

  // --- BAR REPLAY ENGINE (UP TO 3 YEARS ACROSS ALL 9 TIMEFRAMES) ---
  toggleReplayMode: () => {
    const state = get();
    if (state.replayActive) {
      set((s) => ({
        replayActive: false,
        replayPickingBar: false,
        replayPlaying: false,
        replayTimestamp: null,
        replayJumpSeq: s.replayJumpSeq + 1,
      }));
    } else {
      const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
      const visible = getChartCandles(
        activePane.symbol,
        activePane.timeframe,
        null,
        state.customDatasets[activePane.symbol]
      );
      const defaultIdx = Math.floor(visible.length * 0.65);
      const bounds = getDatasetTimeBounds(activePane.symbol, state.customDatasets[activePane.symbol]);
      const rawTs = visible[defaultIdx]?.time ?? bounds.maxTime - 86400;
      const ts = snapTimestampToAvailableData(activePane.symbol, rawTs, state.customDatasets[activePane.symbol]);
      set((s) => ({
        replayActive: true,
        replayPickingBar: true,
        replayPlaying: false,
        replayTimestamp: ts,
        replayJumpSeq: s.replayJumpSeq + 1,
        replayDatePickerOpen: false,
      }));
      state.showToast('Bar Replay active (up to 3Y history) — click any candle or use Date picker');
    }
  },

  openGoToDate: () => {
    const state = get();
    if (!state.replayActive) {
      const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
      const bounds = getDatasetTimeBounds(activePane.symbol, state.customDatasets[activePane.symbol]);
      const ts = snapTimestampToAvailableData(
        activePane.symbol,
        bounds.maxTime,
        state.customDatasets[activePane.symbol]
      );
      set((s) => ({
        replayActive: true,
        replayPickingBar: false,
        replayPlaying: false,
        replayTimestamp: ts,
        replayJumpSeq: s.replayJumpSeq + 1,
        replayDatePickerOpen: true,
      }));
    } else {
      set({ replayDatePickerOpen: true, replayPickingBar: false, replayPlaying: false });
    }
  },

  setReplayDatePickerOpen: (replayDatePickerOpen) => set({ replayDatePickerOpen }),
  setReplayPickingBar: (replayPickingBar) => set({ replayPickingBar, replayPlaying: false, replayDatePickerOpen: false }),
  setReplayPlaying: (replayPlaying) => set({ replayPlaying, replayPickingBar: false, replayDatePickerOpen: false }),
  setReplaySpeed: (replaySpeed) => set({ replaySpeed }),

  startReplayAtTimestamp: (timestamp) => {
    const state = get();
    const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
    const snapped = snapTimestampToAvailableData(
      activePane.symbol,
      timestamp,
      state.customDatasets[activePane.symbol]
    );
    set((s) => ({
      replayActive: true,
      replayPickingBar: false,
      replayPlaying: false,
      replayTimestamp: snapped,
      replayJumpSeq: s.replayJumpSeq + 1,
      replayDatePickerOpen: false,
    }));
  },

  stepReplayForward: () => {
    const state = get();
    if (!state.replayActive || state.replayTimestamp == null) return;
    const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
    const stepSec = TIMEFRAME_SECONDS[activePane.timeframe];
    const custom = state.customDatasets[activePane.symbol];
    const bounds = getDatasetTimeBounds(activePane.symbol, custom);
    const maxTime = bounds.maxTime;
    const prevTs = state.replayTimestamp;
    let nextTs = Math.min(maxTime, prevTs + stepSec);

    if (nextTs <= prevTs) {
      set({ replayPlaying: false });
      return;
    }

    // For 5-day-a-week markets, cleanly skip across weekend/holiday closures so Step Forward never stalls!
    if (!custom && activePane.symbol !== 'BTCUSD' && nextTs < maxTime) {
      const checkBars = getReplayExecutionBars(activePane.symbol, prevTs, nextTs);
      if (checkBars.length === 0) {
        const master = historicalDataGenerator.getMasterDaily(activePane.symbol);
        const nextDay = master.find((d) => d.time > prevTs);
        if (nextDay) {
          nextTs = Math.min(maxTime, Math.max(nextTs, nextDay.time));
        }
      }
    }

    // Evaluate broker orders/positions accurately across granular bars between (prevTs, nextTs]
    const activeSymbols = new Set<SymbolId>([
      ...state.positions.map((p) => p.symbol),
      ...state.pendingOrders.map((o) => o.symbol),
    ]);

    let pendingOrders = state.pendingOrders;
    let positions = state.positions;
    let closedTrades = state.closedTrades;
    let balance = state.balance;

    for (const sym of activeSymbols) {
      const execBars = getReplayExecutionBars(sym, prevTs, nextTs, state.customDatasets[sym]);
      const friction = state.frictions[sym];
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
          closedTrades = [...res.newlyClosed, ...closedTrades];
          for (const ct of res.newlyClosed) balance = Number((balance + ct.pnlUsd).toFixed(2));
        }
      }
    }

    set({
      replayTimestamp: nextTs,
      replayPlaying: nextTs >= maxTime ? false : state.replayPlaying,
      pendingOrders,
      positions,
      closedTrades,
      balance,
    });
    if (closedTrades.length !== state.closedTrades.length || positions.length !== state.positions.length) {
      persistBrokerState(get());
    }
  },

  stepReplayBackward: () => {
    const state = get();
    if (!state.replayActive || state.replayTimestamp == null) return;
    const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
    const stepSec = TIMEFRAME_SECONDS[activePane.timeframe];
    const custom = state.customDatasets[activePane.symbol];
    const rawPrev = state.replayTimestamp - stepSec;
    const snapped = snapTimestampToAvailableData(activePane.symbol, rawPrev, custom);
    set((s) => ({
      replayTimestamp: snapped,
      replayPlaying: false,
      replayJumpSeq: s.replayJumpSeq + 1,
    }));
  },

  jumpReplayToNextSession: () => {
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
      const snapped = snapTimestampToAvailableData(activePane.symbol, cursor, custom);
      const target = snapped > state.replayTimestamp ? snapped : cursor;
      set((s) => ({
        replayTimestamp: target,
        replayPlaying: false,
        replayJumpSeq: s.replayJumpSeq + 1,
      }));
      state.showToast(`Jumped to ${getTradingSession(target)} Session`);
    }
  },

  jumpReplayToRandomDate: () => {
    const state = get();
    const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
    const custom = state.customDatasets[activePane.symbol];
    const bounds = getDatasetTimeBounds(activePane.symbol, custom);
    const span = bounds.maxTime - bounds.minTime;
    if (span < 3600) return;
    const minTs = bounds.minTime + Math.min(30 * 86400, Math.floor(span * 0.08));
    const maxTs = bounds.minTime + Math.floor(span * 0.94);
    const rawRand = minTs + Math.floor(Math.random() * Math.max(3600, maxTs - minTs));
    const ts = snapTimestampToAvailableData(activePane.symbol, rawRand, custom);
    set((s) => ({
      replayActive: true,
      replayPickingBar: false,
      replayPlaying: false,
      replayTimestamp: ts,
      replayJumpSeq: s.replayJumpSeq + 1,
    }));
    state.showToast('Jumped to random date across 3-year history');
  },

  resetReplaySession: () => {
    const state = get();
    const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
    const custom = state.customDatasets[activePane.symbol];
    const visible = getChartCandles(activePane.symbol, activePane.timeframe, null, custom);
    const idx = Math.floor(visible.length * 0.55);
    const bounds = getDatasetTimeBounds(activePane.symbol, custom);
    const fallback = Math.max(bounds.minTime, bounds.maxTime - 86400);
    const snapped = snapTimestampToAvailableData(activePane.symbol, visible[idx]?.time ?? fallback, custom);
    set((s) => ({
      replayActive: true,
      replayPlaying: false,
      replayPickingBar: false,
      replayTimestamp: snapped,
      replayJumpSeq: s.replayJumpSeq + 1,
      balance: state.startingBalance,
      positions: [],
      pendingOrders: [],
      closedTrades: [],
    }));
    persistBrokerState(get());
    state.showToast('Replay session & paper account reset');
  },

  // --- PAPER BROKER ---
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
        entryScreenshot: params.entryScreenshot,
      });
      set((s) => ({
        positions: [pos, ...s.positions],
        bottomDrawerOpen: true,
        bottomDrawerTab: 'positions',
      }));
      persistBrokerState(get());
      state.showToast(`${params.side.toUpperCase()} ${lots} lots ${params.symbol} @ ${pos.entryPrice}`);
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
      exitScreenshot,
    });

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
    set((state) => ({
      closedTrades: state.closedTrades.map((t) => (t.id === tradeId ? { ...t, ...patch } : t)),
    }));
    persistBrokerState(get());
  },

  resetAccount: () => {
    set((state) => ({
      balance: state.startingBalance,
      positions: [],
      pendingOrders: [],
      closedTrades: [],
    }));
    persistBrokerState(get());
    get().showToast('Paper account reset');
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
    set({ bottomDrawerHeight: Math.max(180, Math.min(540, bottomDrawerHeight)) }),
  setOrderPanelOpen: (orderPanelOpen) => set({ orderPanelOpen }),
  setActiveModal: (activeModal) => set({ activeModal }),

  showToast: (msg) => {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toastMessage: msg });
    toastTimer = setTimeout(() => {
      set({ toastMessage: null });
    }, 2800);
  },
}));
