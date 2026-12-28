import { create } from 'zustand';
import {
  AlertCondition,
  Candle,
  ChartJumpEvent,
  ChartPaneState,
  ChartSettings,
  ChartTemplate,
  ChartType,
  ChecklistItem,
  ClosedTrade,
  DataProvenance,
  DatasetCatalogItem,
  DatasetInfo,
  DrawingObject,
  DrawingStyle,
  DrawingTemplate,
  DrawingToolId,
  IndicatorInstance,
  IndicatorType,
  InstrumentFriction,
  LayoutMode,
  MagnetMode,
  MarketTick,
  OpenPosition,
  OrderDraft,
  OrderHistoryEvent,
  OrderPanelPrefs,
  OrderSide,
  OrderType,
  PendingOrder,
  PriceAlert,
  PriceScaleModeType,
  ProfileSyncStatus,
  ReplayStepSize,
  ReplayedWindow,
  SavedRun,
  StrategyBacktestResult,
  StrategyDefinition,
  SymbolId,
  Timeframe,
  ToastTone,
  UserProfileData,
  UserProfileSummary,
  WorkspaceViewMode,
  NotebookPage,
  NotebookBlock,
  CapturedCandleClip,
  CandleCaptureRequest,
  NotebookTemplateId,
} from '../data/types';
import {
  createBlock,
  createInitialNotebookPages,
  createPageFromTemplate,
  nextNotebookId,
  sanitizeCapturedClip,
  sanitizeNotebookPagesForSync,
  stripUntouchedLegacyExamplePages,
} from '../data/notebookTemplates';
import {
  INSTRUMENT_LIST,
  INSTRUMENTS,
  TIMEFRAME_SECONDS,
  calculatePositionSize,
  getTradingSession,
  isUsdJpySymbol,
} from '../data/instruments';
import {
  getDatasetTimeBounds,
  getImportedChartCandles,
  getImportedReplayExecutionBars,
  snapTimestampToAvailableData,
} from '../data/realDatasetHelpers';
import {
  clearMarketClientCaches,
  fetchExecBarsBuffered,
  fetchLatestQuoteForSymbol,
  fetchNextBarTs,
  fetchServerDatasets,
  getLatestRealQuote,
  getRegisteredDataset,
  getSymbolProvenance,
  isStaticHostingMode,
  prefetchExecDaysAhead,
} from '../data/marketClient';
import type { LiveTickMessage } from '../data/liveFeedClient';
import {
  computeNextReplayTargetTs,
  computePostGapTargetTs,
  getCandleCloseTs,
  getUtcBucketStart,
  isStaleShortLiveSnapshot,
} from '../data/replayHelpers';
import { persistence } from '../data/db';
import {
  extractWorkspaceSnapshot,
  hasWorkspaceChanged,
  loadLocalCoreBackup,
  loadLocalWorkspaceSnapshot,
  requestPersistentBrowserStorage,
  saveLocalCoreBackup,
  saveLocalWorkspaceSnapshot,
  selectNewestWorkspaceSnapshot,
} from '../data/browserStorage';
import {
  DEFAULT_ORDER_PANEL_PREFS,
  getActiveUsername,
  getAvatarColor,
  getUsernameFromUrl,
  isValidUsername,
  listLocalProfileSummaries,
  loadLocalProfile,
  normalizeUsername,
  setActiveUsername,
  updateUrlUsername,
  validateProfilePayload,
} from '../data/profileStorage';
import {
  awaitPendingProfileSync,
  listAllAvailableProfiles,
  loadFreshestProfile,
  removeProfileLocally,
  saveProfileLocally,
  syncProfileRemotely,
} from '../data/profileSyncManager';
import { DEFAULT_INDICATORS, createIndicatorInstance, filterValidIndicators } from '../indicators/catalog';
import { DEFAULT_DRAWING_TEMPLATES, DEFAULT_FAVORITE_TOOLS } from '../drawings/catalog';
import {
  ALL_THEME_ACCENTS_LOWER,
  CLASSIC_BLUE_ACCENT,
  SANDSTORM_GOLDEN_ACCENT,
  getActiveDrawingAccent,
  getChartThemeById,
  isLightHexColor,
} from '../chart/chartThemes';
import {
  BrokerProtectionRules,
  BrokerSlModification,
  closePositionPartialOrFull,
  createMarketPosition,
  createPendingOrder,
  getDefaultFriction,
  processBarForBroker,
} from '../backtest/broker';
import { computePerformanceAnalytics } from '../backtest/analytics';
import { ALCHEMIST_STRATEGY_ID, BUILT_IN_STRATEGIES } from '../backtest/strategyCatalog';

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

export type ChartNavAction =
  | 'scroll_left'
  | 'scroll_right'
  | 'jump_left'
  | 'jump_right'
  | 'zoom_in'
  | 'zoom_out'
  | 'jump_first'
  | 'jump_last';

export interface ChartNavEvent {
  seq: number;
  paneId: string;
  action: ChartNavAction;
}

export interface ReplayStepEvent {
  seq: number;
  symbol: SymbolId;
  bars: Candle[];
  asOf: number;
  direction?: 'forward' | 'backward';
  stepTf?: Timeframe;
}

const DEFAULT_CHECKLIST_ITEMS: ChecklistItem[] = [
  { id: 'chk_htf', label: 'HTF bias & market structure aligned' },
  { id: 'chk_zone', label: 'Price tapped key POI / liquidity sweep' },
  { id: 'chk_rr', label: 'Defined SL & planned R:R >= 2.0' },
  { id: 'chk_session', label: 'Within active session & risk cap' },
];

export const DEFAULT_CHART_SETTINGS: ChartSettings = {
  themeId: 'sandstorm',
  themeAccentColor: SANDSTORM_GOLDEN_ACCENT,
  drawingColorMode: 'theme',
  bullColor: '#FF9800',
  bearColor: '#FFFFFF',
  wickBullColor: '#FF9800',
  wickBearColor: '#FFFFFF',
  borderBullColor: '#FF9800',
  borderBearColor: '#FFFFFF',
  showBody: true,
  showBorders: true,
  showWicks: true,
  showLastPriceLine: true,
  showLastPriceLabel: true,
  backgroundType: 'solid',
  backgroundColor: '#0D0D0D',
  backgroundColor2: '#181C27',
  gridColor: '#1A1A1A',
  gridOpacity: 1,
  gridMode: 'none',
  showGrid: false,
  crosshairColor: '#9598A1',
  crosshairStyle: 'dashed',
  scaleTextColor: '#B2B5BE',
  scaleFontSize: 12,
  scaleLineColor: '#242424',
  marginTop: 10,
  marginBottom: 18,
  rightOffset: 12,
  showWatermark: true,
  watermarkColor: '#DBDBDB',
  watermarkOpacity: 0.05,
  showSessionBreaks: false,
  showBidAsk: false,
  bidColor: '#FF9800',
  askColor: '#FFFFFF',
  showCountdown: true,
  showTradeMarkers: false,
  showBuySellButtons: true,
  showSymbolTitle: true,
  showMarketStatus: true,
  showOhlcValues: true,
  showBarChangeValues: true,
  showVolumeInLegend: true,
  showIndicatorLegend: true,
  timezone: 'UTC',
  renkoBrickSize: 0,
};

const NON_THEME_MARKING_TOOLS = new Set<DrawingToolId>([
  'long_position',
  'short_position',
  'highlighter',
  'anchored_vwap',
  'arrow_mark_up',
  'arrow_mark_down',
]);

function isAccentColorMatch(color: string | undefined, prevAccentLower: string): boolean {
  if (!color) return false;
  const low = color.toLowerCase();
  return low === prevAccentLower || ALL_THEME_ACCENTS_LOWER.has(low);
}

function recolorDrawingsAndDefaults(
  drawings: DrawingObject[],
  toolDefaultStyles: Partial<Record<DrawingToolId, Partial<DrawingStyle>>>,
  prevAccent: string,
  nextAccent: string,
  nextIsLight: boolean
): {
  drawings: DrawingObject[];
  toolDefaultStyles: Partial<Record<DrawingToolId, Partial<DrawingStyle>>>;
} {
  const prevLow = prevAccent.toLowerCase();
  const nextTextColor = nextIsLight ? '#1F2937' : '#DBDBDB';
  const defaultTexts = new Set(['#dbdbdb', '#f2f2f2', '#1f2937', '#1c1917']);

  const nextDrawings = drawings.map((d) => {
    if (NON_THEME_MARKING_TOOLS.has(d.tool)) return d;
    let changed = false;
    const style = { ...d.style };

    if (isAccentColorMatch(style.strokeColor, prevLow)) {
      if (style.strokeColor.toLowerCase() !== nextAccent.toLowerCase()) {
        style.strokeColor = nextAccent;
        changed = true;
      }
    }
    if (isAccentColorMatch(style.fillColor, prevLow)) {
      if (style.fillColor.toLowerCase() !== nextAccent.toLowerCase()) {
        style.fillColor = nextAccent;
        changed = true;
      }
    }
    if (isAccentColorMatch(style.midlineColor, prevLow)) {
      if (style.midlineColor && style.midlineColor.toLowerCase() !== nextAccent.toLowerCase()) {
        style.midlineColor = nextAccent;
        changed = true;
      }
    }
    if (style.textColor && defaultTexts.has(style.textColor.toLowerCase())) {
      if (style.textColor.toLowerCase() !== nextTextColor.toLowerCase()) {
        style.textColor = nextTextColor;
        changed = true;
      }
    }

    return changed ? { ...d, style } : d;
  });

  const nextToolDefaults: Partial<Record<DrawingToolId, Partial<DrawingStyle>>> = {
    ...toolDefaultStyles,
  };
  for (const key of Object.keys(nextToolDefaults) as DrawingToolId[]) {
    if (NON_THEME_MARKING_TOOLS.has(key)) continue;
    const st = nextToolDefaults[key];
    if (!st) continue;
    const updated = { ...st };
    let changed = false;
    if (isAccentColorMatch(updated.strokeColor, prevLow)) {
      updated.strokeColor = nextAccent;
      changed = true;
    }
    if (isAccentColorMatch(updated.fillColor, prevLow)) {
      updated.fillColor = nextAccent;
      changed = true;
    }
    if (isAccentColorMatch(updated.midlineColor, prevLow)) {
      updated.midlineColor = nextAccent;
      changed = true;
    }
    if (updated.textColor && defaultTexts.has(updated.textColor.toLowerCase())) {
      updated.textColor = nextTextColor;
      changed = true;
    }
    if (changed) nextToolDefaults[key] = updated;
  }

  return { drawings: nextDrawings, toolDefaultStyles: nextToolDefaults };
}

/** Previous untouched factory palettes -> upgrade cleanly to the new Sandstorm site default */
const LEGACY_FACTORY_BULL = new Set(['#089981', '#26a69a']);
const LEGACY_FACTORY_BEAR = new Set(['#f23645', '#ef5350']);
const LEGACY_FACTORY_BG = new Set(['#0f0f0f', '#131722']);

function normalizeChartSettings(partial: Partial<ChartSettings> | undefined): Partial<ChartSettings> {
  if (!partial) return {};
  const out: Partial<ChartSettings> = { ...partial };

  const isLegacyFactoryPalette =
    (!out.bullColor || LEGACY_FACTORY_BULL.has(out.bullColor.toLowerCase())) &&
    (!out.bearColor || LEGACY_FACTORY_BEAR.has(out.bearColor.toLowerCase())) &&
    (!out.backgroundColor || LEGACY_FACTORY_BG.has(out.backgroundColor.toLowerCase()));

  if (isLegacyFactoryPalette) {
    out.themeId = DEFAULT_CHART_SETTINGS.themeId;
    out.themeAccentColor = DEFAULT_CHART_SETTINGS.themeAccentColor;
    out.drawingColorMode = out.drawingColorMode ?? 'theme';
    out.bullColor = DEFAULT_CHART_SETTINGS.bullColor;
    out.bearColor = DEFAULT_CHART_SETTINGS.bearColor;
    out.borderBullColor = DEFAULT_CHART_SETTINGS.borderBullColor;
    out.borderBearColor = DEFAULT_CHART_SETTINGS.borderBearColor;
    out.wickBullColor = DEFAULT_CHART_SETTINGS.wickBullColor;
    out.wickBearColor = DEFAULT_CHART_SETTINGS.wickBearColor;
    out.backgroundColor = DEFAULT_CHART_SETTINGS.backgroundColor;
    out.showGrid = false;
    out.gridMode = 'none';
  }

  // Upgrade earlier Sandstorm gray wicks (#D1D4DC) to match body colors (#FF9800 / #FFFFFF)
  if (
    out.bullColor?.toLowerCase() === '#ff9800' &&
    out.bearColor?.toLowerCase() === '#ffffff' &&
    out.wickBullColor?.toLowerCase() === '#d1d4dc' &&
    out.wickBearColor?.toLowerCase() === '#d1d4dc'
  ) {
    out.wickBullColor = '#FF9800';
    out.wickBearColor = '#FFFFFF';
    out.themeId = out.themeId ?? 'sandstorm';
    out.themeAccentColor = out.themeAccentColor ?? SANDSTORM_GOLDEN_ACCENT;
  }

  if (out.bullColor && !out.borderBullColor) out.borderBullColor = out.bullColor;
  if (out.bearColor && !out.borderBearColor) out.borderBearColor = out.bearColor;
  if (!out.themeAccentColor) out.themeAccentColor = SANDSTORM_GOLDEN_ACCENT;
  if (!out.drawingColorMode) out.drawingColorMode = 'theme';
  if (out.gridMode == null && typeof out.showGrid === 'boolean') {
    out.gridMode = out.showGrid ? 'both' : 'none';
  } else if (out.gridMode != null && out.showGrid == null) {
    out.showGrid = out.gridMode !== 'none';
  }
  return out;
}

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

const INITIAL_FRICTIONS = Object.fromEntries(
  INSTRUMENT_LIST.map((inst) => [inst.id, getDefaultFriction(inst.id)])
) as Record<SymbolId, InstrumentFriction>;

const DEFAULT_QUICK_LOTS = Object.fromEntries(
  INSTRUMENT_LIST.map((inst) => [inst.id, 0.1])
) as Record<SymbolId, number>;

const ALERTS_STORAGE_KEY = 'quantreplay:alerts:v1';
const ORDER_HISTORY_STORAGE_KEY = 'quantreplay:order_history:v1';
const ORDER_PREFS_STORAGE_KEY = 'quantreplay:order_prefs:v1';
const QUICK_LOTS_STORAGE_KEY = 'quantreplay:quick_lots:v1';
const MAX_ORDER_HISTORY = 500;

function loadSavedOrderHistory(): OrderHistoryEvent[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(ORDER_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as OrderHistoryEvent[]).slice(0, MAX_ORDER_HISTORY) : [];
  } catch {
    return [];
  }
}

function saveOrderHistoryToStorage(events: OrderHistoryEvent[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(ORDER_HISTORY_STORAGE_KEY, JSON.stringify(events.slice(0, MAX_ORDER_HISTORY)));
  } catch {
    // ignore quota errors
  }
}

function loadSavedOrderPrefs(): Partial<OrderPanelPrefs> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(ORDER_PREFS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Partial<OrderPanelPrefs>) : {};
  } catch {
    return {};
  }
}

function saveOrderPrefsToStorage(prefs: OrderPanelPrefs): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(ORDER_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore quota errors
  }
}

function loadSavedQuickLots(): Partial<Record<SymbolId, number>> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(QUICK_LOTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Partial<Record<SymbolId, number>>) : {};
  } catch {
    return {};
  }
}

function saveQuickLotsToStorage(lots: Record<SymbolId, number>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(QUICK_LOTS_STORAGE_KEY, JSON.stringify(lots));
  } catch {
    // ignore quota errors
  }
}

function getProtectionRulesFromPrefs(prefs: OrderPanelPrefs): BrokerProtectionRules {
  return {
    autoBreakEvenEnabled: Boolean(prefs.autoBreakEvenEnabled),
    autoBreakEvenTriggerPips: prefs.autoBreakEvenTriggerPips ?? 15,
    autoBreakEvenOffsetPips: prefs.autoBreakEvenOffsetPips ?? 0,
    trailingStopEnabled: Boolean(prefs.trailingStopEnabled),
    trailingStopPips: prefs.trailingStopPips ?? 15,
  };
}

function makeOrderHistoryEvent(
  event: Omit<OrderHistoryEvent, 'id' | 'recordedAt'>
): OrderHistoryEvent {
  return {
    id: `oh_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    recordedAt: Date.now(),
    ...event,
  };
}

function brokerEventsFromResult(res: {
  filledOrders: Array<{ order: PendingOrder; position: OpenPosition }>;
  slModifications: BrokerSlModification[];
  newlyClosed: ClosedTrade[];
}): OrderHistoryEvent[] {
  const out: OrderHistoryEvent[] = [];
  for (const { order, position } of res.filledOrders) {
    out.push(
      makeOrderHistoryEvent({
        timestamp: position.entryTime,
        kind: 'order_filled',
        symbol: order.symbol,
        side: order.side,
        orderType: order.type,
        lots: position.lots,
        price: position.entryPrice,
        entryPrice: position.entryPrice,
        stopLoss: position.stopLoss,
        takeProfit: position.takeProfit,
        source: order.tag || 'Pending Order',
        note: `${order.side.toUpperCase()} ${order.type.toUpperCase()} triggered`,
      })
    );
  }
  for (const mod of res.slModifications) {
    out.push(
      makeOrderHistoryEvent({
        timestamp: mod.time,
        kind: mod.reason === 'breakeven' ? 'breakeven_triggered' : 'trailing_sl_moved',
        symbol: mod.symbol,
        side: mod.side,
        orderType: 'market',
        lots: mod.lots,
        price: mod.price,
        entryPrice: mod.entryPrice,
        stopLoss: mod.newSl,
        takeProfit: mod.takeProfit,
        source: mod.reason === 'breakeven' ? 'Auto BE' : 'Trailing SL',
        note:
          mod.reason === 'breakeven'
            ? `SL moved to breakeven (${mod.newSl})`
            : `Trailing SL updated to ${mod.newSl}`,
      })
    );
  }
  for (const ct of res.newlyClosed) {
    out.push(
      makeOrderHistoryEvent({
        timestamp: ct.exitTime,
        kind: ct.exitReason === 'tp' ? 'tp_hit' : ct.exitReason === 'sl' ? 'sl_hit' : 'position_closed',
        symbol: ct.symbol,
        side: ct.side,
        orderType: 'market',
        lots: ct.lots,
        price: ct.exitPrice,
        entryPrice: ct.entryPrice,
        pnlUsd: ct.pnlUsd,
        pnlPips: ct.pnlPips,
        rMultiple: ct.rMultiple,
        source: ct.exitReason === 'tp' ? 'Take Profit' : ct.exitReason === 'sl' ? 'Stop Loss' : 'Broker',
        note:
          ct.exitReason === 'tp'
            ? `TP hit (${ct.pnlPips >= 0 ? '+' : ''}${ct.pnlPips}p · ${ct.rMultiple >= 0 ? '+' : ''}${ct.rMultiple}R)`
            : ct.exitReason === 'sl'
            ? `SL hit (${ct.pnlPips}p · ${ct.rMultiple}R)`
            : undefined,
      })
    );
  }
  return out.reverse();
}

function loadSavedAlerts(): PriceAlert[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(ALERTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as PriceAlert[]) : [];
  } catch {
    return [];
  }
}

function saveAlertsToStorage(alerts: PriceAlert[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(ALERTS_STORAGE_KEY, JSON.stringify(alerts.slice(0, 100)));
  } catch {
    // ignore quota errors
  }
}

function didPriceCrossAlert(prevPrice: number, nextPrice: number, alert: PriceAlert): boolean {
  if (!alert.active || !Number.isFinite(prevPrice) || !Number.isFinite(nextPrice)) return false;
  if (prevPrice === nextPrice) return false;
  if (alert.condition === 'crossing_up') {
    return prevPrice < alert.price && nextPrice >= alert.price;
  }
  if (alert.condition === 'crossing_down') {
    return prevPrice > alert.price && nextPrice <= alert.price;
  }
  return (
    (prevPrice < alert.price && nextPrice >= alert.price) ||
    (prevPrice > alert.price && nextPrice <= alert.price)
  );
}

let orderDraftSeq = 1;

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

  // Favorite Timeframes, Chart Types, Chart Settings & Templates
  favoriteTimeframes: Timeframe[];
  favoriteChartTypes: ChartType[];
  chartSettings: ChartSettings;
  chartTemplates: ChartTemplate[];
  defaultChartTemplateId: string | null;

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
  selectedDrawingIds: string[];
  editingDrawingSettingsId: string | null;
  drawingTemplates: DrawingTemplate[];
  toolDefaultStyles: Partial<Record<DrawingToolId, Partial<DrawingStyle>>>;
  toolDefaultVisibility: Partial<Record<DrawingToolId, Timeframe[]>>;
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
  replayContextHours: number;
  replayStepEvent: ReplayStepEvent | null;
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
  orderDraft: OrderDraft | null;
  quickOrderLotsBySymbol: Record<SymbolId, number>;
  quickOrderMode: 'lots' | 'risk';
  orderPanelPrefs: OrderPanelPrefs;
  orderHistory: OrderHistoryEvent[];
  favoritesBarPos: { x: number; y: number };
  alerts: PriceAlert[];
  checklistItems: ChecklistItem[];
  selectedChecklistIds: string[];

  // Team Username Profiles & GitHub Sync
  activeProfileUsername: string | null;
  activeProfileDisplayName: string | null;
  activeProfileAvatarColor: string;
  profileSyncStatus: ProfileSyncStatus;
  profileSyncError: string | null;
  profileLastSavedAt: number | null;
  knownProfiles: UserProfileSummary[];

  // Automated Strategy Tester
  strategies: StrategyDefinition[];
  activeStrategyResult: StrategyBacktestResult | null;

  // UI Panels, Modals & Dialogs
  rightSidebarOpen: boolean;
  rightSidebarTab: 'watchlist' | 'alerts' | 'object_tree' | 'data_window';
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
    | 'go_to_date'
    | 'shortcuts'
    | 'profile';
  settingsInitialTab: 'themes' | 'symbol' | 'status_line' | 'scales' | 'canvas' | 'trading' | null;
  indicatorModalInitialType: IndicatorType | null;
  confirmDialog: ConfirmDialogRequest | null;
  toastMessage: string | null;
  toastTone: ToastTone;
  maximizedPaneId: string | null;
  resetChartSeq: number;
  chartNavEvent: ChartNavEvent | null;
  chartJumpEvent: ChartJumpEvent | null;
  drawingClipboard: DrawingObject[];

  // Studio Notebook (Notion + Whiteboard + Chart Candle Clips)
  workspaceView: WorkspaceViewMode;
  splitRatio: number;
  notebookPages: NotebookPage[];
  activeNotebookPageId: string | null;
  candleCaptureRequest: CandleCaptureRequest | null;

  // Actions
  hydrateFromIndexedDB: () => Promise<void>;
  refreshServerDatasets: (options?: { selectFirstReal?: boolean }) => Promise<void>;
  setDemoModeEnabled: (enabled: boolean) => void;
  updateActivePrice: (symbol: SymbolId, price: number, time: number, prevClose?: number) => void;
  setWsConnected: (connected: boolean) => void;
  applyLiveTicks: (ticks: LiveTickMessage[]) => void;
  setCustomDataset: (symbol: SymbolId, candles: Candle[]) => void;
  clearCustomDataset: (symbol: SymbolId) => void;
  getProvenance: (symbol: SymbolId) => DataProvenance | 'none';

  setLayoutMode: (mode: LayoutMode) => void;
  setActivePaneId: (paneId: string) => void;
  setPaneSymbol: (paneId: string, symbol: SymbolId) => void;
  setPaneTimeframe: (paneId: string, tf: Timeframe) => void;
  setPaneChartType: (paneId: string, ct: ChartType) => void;
  setPanePriceScaleMode: (paneId: string, mode: PriceScaleModeType) => void;
  setPaneAutoScale: (paneId: string, autoScale: boolean) => void;
  togglePaneAutoScale: (paneId: string) => void;
  togglePaneInvertJpyUsd: (paneId: string) => void;
  togglePaneInvertScale: (paneId: string) => void;
  cycleActivePane: (direction?: 1 | -1) => void;
  cycleWatchlistSymbol: (direction?: 1 | -1) => void;
  dispatchChartNav: (action: ChartNavAction) => void;
  jumpChartToTimestamp: (timestamp: number, paneId?: string) => void;
  copySelectedDrawings: () => number;
  pasteDrawings: () => string[];
  selectAllDrawingsForActiveSymbol: () => number;
  nudgeSelectedDrawings: (dxBars: number, dySteps: number) => void;
  toggleLockSelectedOrAllDrawings: () => void;
  saveWorkspaceNow: () => void;
  toggleSyncFlag: (flag: 'syncSymbol' | 'syncCrosshair' | 'syncTime' | 'syncDrawings') => void;
  setCrosshair: (data: CrosshairData) => void;
  setSyncedTimeRange: (range: { from: number; to: number; sourcePaneId: string } | null) => void;

  toggleFavoriteTimeframe: (tf: Timeframe) => void;
  toggleFavoriteChartType: (ct: ChartType) => void;
  updateChartSettings: (partial: Partial<ChartSettings>) => void;
  applyChartTheme: (themeId: string, options?: { silent?: boolean }) => void;
  setDrawingColorMode: (mode: 'theme' | 'classic_blue', options?: { silent?: boolean }) => void;
  toggleDrawingColorMode: () => void;
  saveChartTemplate: (name: string, options?: { setAsDefault?: boolean }) => ChartTemplate;
  applyChartTemplate: (templateId: string) => void;
  setDefaultChartTemplate: (templateId: string | null) => void;
  deleteChartTemplate: (templateId: string) => void;
  resetChartSettingsToDefault: () => void;
  resetChartSettingsToOriginal: () => void;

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
  updateDrawings: (
    ids: string[],
    updater: Partial<DrawingObject> | ((drawing: DrawingObject) => Partial<DrawingObject>),
    recordHistory?: boolean
  ) => void;
  pushDrawingUndoSnapshot: (snapshot: DrawingObject[]) => void;
  deleteDrawing: (id: string) => void;
  deleteDrawings: (ids: string[]) => void;
  duplicateDrawing: (id: string, options?: { offset?: boolean }) => string | null;
  duplicateDrawings: (ids: string[], options?: { offset?: boolean }) => string[];
  bringDrawingToFront: (id: string) => void;
  sendDrawingToBack: (id: string) => void;
  reorderDrawing: (id: string, direction: 'up' | 'down') => void;
  selectDrawing: (id: string | null) => void;
  selectDrawings: (ids: string[]) => void;
  toggleDrawingSelection: (id: string) => void;
  setEditingDrawingSettingsId: (id: string | null) => void;
  removeAllDrawings: (symbolOnly?: SymbolId) => void;
  undo: () => void;
  redo: () => void;
  saveDrawingTemplate: (name: string, style: DrawingObject['style'], tool?: DrawingToolId) => void;
  deleteDrawingTemplate: (id: string) => void;
  setToolDefaults: (
    tool: DrawingToolId,
    style: Partial<DrawingStyle> | undefined,
    visibleTimeframes?: Timeframe[]
  ) => void;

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
  startReplayAtTimestamp: (
    timestamp: number,
    options?: { alignToCandleEnd?: boolean; contextHours?: number }
  ) => Promise<void>;
  stepReplayForward: () => Promise<void>;
  stepReplayBackward: (bars?: number) => Promise<void>;
  restartReplayToStart: () => Promise<void>;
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
    source?: string;
    notes?: string;
    entryScreenshot?: string;
    checklist?: string[];
  }) => void;
  clearOrderHistory: () => void;
  openChartSettingsTab: (
    tab: 'themes' | 'symbol' | 'status_line' | 'scales' | 'canvas' | 'trading'
  ) => void;
  openIndicatorSettings: (type: IndicatorType) => void;
  modifyPositionLevels: (
    positionId: string,
    patch: { stopLoss?: number | null; takeProfit?: number | null }
  ) => void;
  movePositionToBreakeven: (positionId: string) => void;
  closePosition: (positionId: string, fraction?: number, exitScreenshot?: string) => void;
  reversePosition: (positionId: string) => void;
  flattenAllPositions: () => void;
  cancelPendingOrder: (orderId: string) => void;
  modifyPendingOrder: (
    orderId: string,
    patch: { entryPrice?: number; stopLoss?: number | null; takeProfit?: number | null; lots?: number }
  ) => void;
  setQuickOrderLots: (symbol: SymbolId, lots: number) => void;
  setQuickOrderMode: (mode: 'lots' | 'risk') => void;
  updateOrderPanelPrefs: (patch: Partial<OrderPanelPrefs>) => void;
  setFavoritesBarPos: (pos: { x: number; y: number }) => void;
  openOrderTicketWithDraft: (draft: Omit<OrderDraft, 'seq'>) => void;

  // Username Profile & GitHub Sync Actions
  switchProfile: (
    username: string,
    options?: { displayName?: string; seedFromCurrent?: boolean; silent?: boolean }
  ) => Promise<boolean>;
  refreshKnownProfiles: () => Promise<void>;
  syncActiveProfileNow: (options?: { silent?: boolean; force?: boolean }) => Promise<void>;
  copySettingsFromProfile: (
    sourceUsername: string,
    mode?: 'settings_only' | 'full'
  ) => Promise<boolean>;
  exportActiveProfileJson: () => string;
  importProfileJson: (rawJson: string) => Promise<boolean>;
  deleteUserProfile: (username: string) => Promise<void>;
  addAlert: (params: {
    symbol: SymbolId;
    price: number;
    condition?: AlertCondition;
    message?: string;
  }) => void;
  updateAlert: (
    id: string,
    patch: Partial<Pick<PriceAlert, 'price' | 'condition' | 'message' | 'active'>>
  ) => void;
  removeAlert: (id: string) => void;
  clearTriggeredAlerts: () => void;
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
  setRightSidebarTab: (tab: 'watchlist' | 'alerts' | 'object_tree' | 'data_window') => void;
  setBottomDrawerOpen: (open: boolean) => void;
  setBottomDrawerTab: (tab: 'positions' | 'journal' | 'analytics' | 'runs' | 'strategy') => void;
  setBottomDrawerHeight: (h: number) => void;
  setOrderPanelOpen: (open: boolean) => void;
  setActiveModal: (modal: TradingState['activeModal']) => void;
  requestConfirm: (dialog: ConfirmDialogRequest) => void;
  closeConfirm: () => void;
  showToast: (msg: string, tone?: ToastTone) => void;
  dismissToast: () => void;
  toggleMaximizePane: (paneId: string) => void;
  triggerResetChart: () => void;

  // Studio Notebook & Exact Candle Capture Actions
  setWorkspaceView: (mode: WorkspaceViewMode) => void;
  setSplitRatio: (ratio: number) => void;
  setActiveNotebookPage: (pageId: string | null) => void;
  createNotebookPage: (templateId?: NotebookTemplateId, parentId?: string | null) => NotebookPage;
  updateNotebookPage: (
    pageId: string,
    patch: Partial<Pick<NotebookPage, 'title' | 'icon' | 'coverAccent' | 'tags' | 'favorite' | 'parentId' | 'blocks'>>
  ) => void;
  duplicateNotebookPage: (pageId: string) => NotebookPage | null;
  deleteNotebookPage: (pageId: string) => void;
  importNotebookPages: (pages: NotebookPage[], mode?: 'merge' | 'replace') => number;
  insertNotebookBlock: (pageId: string, block: NotebookBlock, afterBlockId?: string | null) => void;
  updateNotebookBlock: (
    pageId: string,
    blockId: string,
    updater: (block: NotebookBlock) => NotebookBlock
  ) => void;
  deleteNotebookBlock: (pageId: string, blockId: string) => void;
  moveNotebookBlock: (pageId: string, fromBlockId: string, toBlockId: string) => void;
  startCandleCapture: (opts: {
    targetPageId?: string;
    targetBlockId?: string | null;
    targetMode: 'new_block' | 'replace_block' | 'whiteboard';
  }) => void;
  cancelCandleCapture: () => void;
  completeCandleCapture: (clip: CapturedCandleClip, explicitTarget?: {
    targetPageId?: string;
    targetBlockId?: string | null;
    targetMode?: 'new_block' | 'replace_block' | 'whiteboard';
  }) => void;
  jumpChartToClip: (symbol: SymbolId, timeframe: Timeframe, timestamp: number) => void;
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
      const candles = getImportedChartCandles(symbol, '1m', state.replayTimestamp, custom);
      if (candles.length > 0) {
        const last = candles[candles.length - 1];
        return { price: last.close, time: last.time };
      }
    }
    const last = custom[custom.length - 1];
    return { price: last.close, time: last.time };
  }

  return {
    price: INSTRUMENTS[symbol].basePrice,
    time: state.replayTimestamp ?? Math.floor(Date.now() / 1000),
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
    chartTemplates: state.chartTemplates,
    defaultChartTemplateId: state.defaultChartTemplateId,
    favoriteTimeframes: state.favoriteTimeframes,
    favoriteChartTypes: state.favoriteChartTypes,
    favoriteTools: state.favoriteTools,
    indicators: state.indicators,
    checklistItems: state.checklistItems,
  });
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
let drawingsSaveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingDrawingsToSave: DrawingObject[] | null = null;
let stepInFlight = false;
let replayOpSeq = 0;
let replayStepSeq = 0;
let switchProfileOpSeq = 0;
let suppressProfileAutoSync = false;
let profileLocalTimer: ReturnType<typeof setTimeout> | null = null;
let profileRemoteTimer: ReturnType<typeof setTimeout> | null = null;

function clearPendingProfileTimers(): void {
  if (profileLocalTimer) {
    clearTimeout(profileLocalTimer);
    profileLocalTimer = null;
  }
  if (profileRemoteTimer) {
    clearTimeout(profileRemoteTimer);
    profileRemoteTimer = null;
  }
}

function scheduleSaveDrawings(drawings: DrawingObject[], immediate = false): void {
  pendingDrawingsToSave = drawings;
  if (immediate) {
    if (drawingsSaveTimer) {
      clearTimeout(drawingsSaveTimer);
      drawingsSaveTimer = null;
    }
    const toWrite = pendingDrawingsToSave;
    pendingDrawingsToSave = null;
    if (toWrite) void persistence.saveDrawings(toWrite);
    return;
  }
  if (drawingsSaveTimer) clearTimeout(drawingsSaveTimer);
  drawingsSaveTimer = setTimeout(() => {
    drawingsSaveTimer = null;
    const toWrite = pendingDrawingsToSave;
    pendingDrawingsToSave = null;
    if (toWrite) void persistence.saveDrawings(toWrite);
  }, 180);
}

function flushPendingDrawingsSave(): void {
  if (drawingsSaveTimer) {
    clearTimeout(drawingsSaveTimer);
    drawingsSaveTimer = null;
  }
  if (pendingDrawingsToSave) {
    const toWrite = pendingDrawingsToSave;
    pendingDrawingsToSave = null;
    void persistence.saveDrawings(toWrite);
  }
}

function getVisiblePaneCount(mode: LayoutMode): number {
  return mode === '1' ? 1 : mode === '2h' || mode === '2v' ? 2 : mode === '3' ? 3 : 4;
}

function loadLegacyFavBarPos(): { x: number; y: number } {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem('quantreplay:favbar_pos:v1');
      if (raw) {
        const parsed = JSON.parse(raw) as { x?: number; y?: number };
        if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
          return { x: parsed.x, y: parsed.y };
        }
      }
    }
  } catch {
    // ignore
  }
  return { x: 64, y: 204 };
}

function buildUserProfileSnapshot(
  state: TradingState,
  username: string,
  displayName?: string
): UserProfileData {
  const norm = normalizeUsername(username);
  const cleaned = stripInlineScreenshotsForPersistence(state.positions, state.closedTrades);
  return {
    version: 2,
    username: norm,
    displayName: displayName?.trim() || state.activeProfileDisplayName || norm,
    avatarColor: state.activeProfileAvatarColor || getAvatarColor(norm),
    updatedAt: Date.now(),

    demoModeEnabled: Boolean(state.demoModeEnabled),
    layoutMode: state.layoutMode,
    panes: state.panes.map((p) => ({ ...p })),
    activePaneId: state.activePaneId,
    syncSymbol: Boolean(state.syncSymbol),
    syncCrosshair: Boolean(state.syncCrosshair),
    syncTime: Boolean(state.syncTime),
    syncDrawings: Boolean(state.syncDrawings),
    magnetMode: state.magnetMode,
    stayInDrawingMode: Boolean(state.stayInDrawingMode),
    lockAllDrawings: Boolean(state.lockAllDrawings),
    hideDrawings: Boolean(state.hideDrawings),
    hideIndicators: Boolean(state.hideIndicators),
    hidePositions: Boolean(state.hidePositions),
    showFavoritesBar: Boolean(state.showFavoritesBar),
    favoritesBarPos: { ...state.favoritesBarPos },
    rightSidebarOpen: Boolean(state.rightSidebarOpen),
    rightSidebarTab: state.rightSidebarTab,
    bottomDrawerOpen: Boolean(state.bottomDrawerOpen),
    bottomDrawerTab: state.bottomDrawerTab,
    bottomDrawerHeight: state.bottomDrawerHeight,
    orderPanelOpen: Boolean(state.orderPanelOpen),

    chartSettings: { ...state.chartSettings },
    chartTemplates: state.chartTemplates,
    defaultChartTemplateId: state.defaultChartTemplateId,
    favoriteTimeframes: [...state.favoriteTimeframes],
    favoriteChartTypes: [...state.favoriteChartTypes],
    favoriteTools: [...state.favoriteTools],
    indicators: state.indicators,

    quickOrderLotsBySymbol: { ...state.quickOrderLotsBySymbol },
    quickOrderMode: state.quickOrderMode,
    orderPanelPrefs: { ...state.orderPanelPrefs },
    frictions: { ...state.frictions },
    checklistItems: state.checklistItems,
    selectedChecklistIds: [...state.selectedChecklistIds],

    activeSessionId: state.activeSessionId,
    drawings: state.drawings,
    drawingTemplates: state.drawingTemplates,
    toolDefaultStyles: state.toolDefaultStyles,
    toolDefaultVisibility: state.toolDefaultVisibility,
    alerts: state.alerts.slice(0, 100),

    replayActive: Boolean(state.replayActive),
    replayTimestamp: state.replayTimestamp,
    replayStartTs: state.replayStartTs,
    replayBarCount: state.replayBarCount,
    replaySpeed: state.replaySpeed,
    replayStepSize: state.replayStepSize,
    blindMode: Boolean(state.blindMode),
    blindRevealed: Boolean(state.blindRevealed),
    replayedWindows: state.replayedWindows,

    startingBalance: state.startingBalance,
    balance: state.balance,
    positions: cleaned.positions,
    pendingOrders: state.pendingOrders,
    closedTrades: cleaned.closedTrades,
    orderHistory: state.orderHistory.slice(0, MAX_ORDER_HISTORY),
    savedRuns: state.savedRuns,
    strategies: state.strategies,
    notebookPages: sanitizeNotebookPagesForSync(state.notebookPages),
    activeNotebookPageId: state.activeNotebookPageId,
  };
}

function mergeStrategiesWithBuiltIns(saved?: StrategyDefinition[]): StrategyDefinition[] {
  const alchBuiltIn = BUILT_IN_STRATEGIES[0];
  if (!saved || saved.length === 0) return BUILT_IN_STRATEGIES;
  const existing = saved.find((s) => s.id === ALCHEMIST_STRATEGY_ID);
  if (!existing) return BUILT_IN_STRATEGIES;

  // Migrate older saved Alchemist schemas (pre Combo B) cleanly to new optimized defaults
  const hasNewSchema = existing.params.some((p) => p.key === 'requireTrendBias');
  if (!hasNewSchema) return BUILT_IN_STRATEGIES;

  const savedParamValues = new Map(existing.params.map((p) => [p.key, p.value]));
  return [
    {
      ...alchBuiltIn,
      params: alchBuiltIn.params.map((bp) => ({
        ...bp,
        value: savedParamValues.has(bp.key) ? savedParamValues.get(bp.key)! : bp.value,
      })),
      code: alchBuiltIn.code,
    },
  ];
}

function profileToStorePatch(profile: UserProfileData): Partial<TradingState> {
  const sessionId = profile.activeSessionId || makeSessionId();
  const mergedTemplates =
    profile.drawingTemplates && profile.drawingTemplates.length > 0
      ? [
          ...profile.drawingTemplates,
          ...DEFAULT_DRAWING_TEMPLATES.filter(
            (dt) => !profile.drawingTemplates.some((t) => t.id === dt.id)
          ),
        ]
      : DEFAULT_DRAWING_TEMPLATES;
  const mergedStrategies = mergeStrategiesWithBuiltIns(profile.strategies);

  return {
    activeProfileUsername: profile.username,
    activeProfileDisplayName: profile.displayName || profile.username,
    activeProfileAvatarColor: profile.avatarColor || getAvatarColor(profile.username),
    profileLastSavedAt: profile.updatedAt,
    profileSyncError: null,

    demoModeEnabled: false,
    layoutMode: profile.layoutMode ?? '1',
    panes: profile.panes && profile.panes.length >= 4 ? profile.panes : INITIAL_PANES,
    activePaneId: profile.activePaneId ?? 'pane-1',
    syncSymbol: profile.syncSymbol ?? true,
    syncCrosshair: profile.syncCrosshair ?? true,
    syncTime: profile.syncTime ?? true,
    syncDrawings: profile.syncDrawings ?? true,
    magnetMode: profile.magnetMode ?? 'off',
    stayInDrawingMode: profile.stayInDrawingMode ?? false,
    lockAllDrawings: profile.lockAllDrawings ?? false,
    hideDrawings: profile.hideDrawings ?? false,
    hideIndicators: profile.hideIndicators ?? false,
    hidePositions: profile.hidePositions ?? false,
    showFavoritesBar: profile.showFavoritesBar ?? false,
    favoritesBarPos: profile.favoritesBarPos ?? { x: 64, y: 204 },
    rightSidebarOpen: profile.rightSidebarOpen ?? true,
    rightSidebarTab: profile.rightSidebarTab ?? 'watchlist',
    bottomDrawerOpen: profile.bottomDrawerOpen ?? false,
    bottomDrawerTab: profile.bottomDrawerTab ?? 'positions',
    bottomDrawerHeight: profile.bottomDrawerHeight ?? 290,
    orderPanelOpen: profile.orderPanelOpen ?? false,

    chartSettings: profile.chartSettings
      ? { ...DEFAULT_CHART_SETTINGS, ...normalizeChartSettings(profile.chartSettings) }
      : DEFAULT_CHART_SETTINGS,
    chartTemplates: Array.isArray(profile.chartTemplates) ? profile.chartTemplates : [],
    defaultChartTemplateId: profile.defaultChartTemplateId ?? null,
    favoriteTimeframes:
      Array.isArray(profile.favoriteTimeframes) && profile.favoriteTimeframes.length > 0
        ? profile.favoriteTimeframes
        : ['1m', '5m', '15m', '30m', '1H', '4H', '1D'],
    favoriteChartTypes:
      Array.isArray(profile.favoriteChartTypes) && profile.favoriteChartTypes.length > 0
        ? profile.favoriteChartTypes
        : ['candles', 'line'],
    favoriteTools:
      Array.isArray(profile.favoriteTools) && profile.favoriteTools.length > 0
        ? profile.favoriteTools
        : DEFAULT_FAVORITE_TOOLS,
    indicators: Array.isArray(profile.indicators)
      ? filterValidIndicators(profile.indicators)
      : DEFAULT_INDICATORS,

    quickOrderLotsBySymbol: {
      ...DEFAULT_QUICK_LOTS,
      ...(profile.quickOrderLotsBySymbol ?? {}),
    },
    quickOrderMode: profile.quickOrderMode ?? 'lots',
    orderPanelPrefs: {
      ...DEFAULT_ORDER_PANEL_PREFS,
      ...(profile.orderPanelPrefs ?? {}),
    },
    frictions: { ...INITIAL_FRICTIONS, ...(profile.frictions ?? {}) },
    checklistItems:
      Array.isArray(profile.checklistItems) && profile.checklistItems.length > 0
        ? profile.checklistItems
        : DEFAULT_CHECKLIST_ITEMS,
    selectedChecklistIds: Array.isArray(profile.selectedChecklistIds)
      ? profile.selectedChecklistIds
      : [],

    activeSessionId: sessionId,
    drawings: (profile.drawings ?? []).map((d) => (d.sessionId ? d : { ...d, sessionId })),
    drawingTemplates: mergedTemplates,
    toolDefaultStyles: profile.toolDefaultStyles ?? {},
    toolDefaultVisibility: profile.toolDefaultVisibility ?? {},
    selectedDrawingId: null,
    selectedDrawingIds: [],
    editingDrawingSettingsId: null,
    undoStack: [],
    redoStack: [],
    alerts: Array.isArray(profile.alerts) ? profile.alerts : [],

    replayActive: Boolean(profile.replayActive),
    replayPickingBar: false,
    replayPlaying: false,
    replayTimestamp: profile.replayTimestamp ?? null,
    replayStartTs: profile.replayStartTs ?? null,
    replayBarCount: profile.replayBarCount ?? 0,
    replaySpeed: profile.replaySpeed ?? 2,
    replayStepSize: profile.replayStepSize ?? 'chart',
    blindMode: Boolean(profile.blindMode),
    blindRevealed: Boolean(profile.blindRevealed),
    replayedWindows: Array.isArray(profile.replayedWindows) ? profile.replayedWindows : [],

    startingBalance: profile.startingBalance ?? 10000,
    balance: profile.balance ?? 10000,
    positions: Array.isArray(profile.positions) ? profile.positions : [],
    pendingOrders: Array.isArray(profile.pendingOrders) ? profile.pendingOrders : [],
    closedTrades: Array.isArray(profile.closedTrades) ? profile.closedTrades : [],
    orderHistory: Array.isArray(profile.orderHistory)
      ? profile.orderHistory.slice(0, MAX_ORDER_HISTORY)
      : [],
    savedRuns: Array.isArray(profile.savedRuns) ? profile.savedRuns : [],
    viewingRunId: null,
    highlightedTradeId: null,
    strategies: mergedStrategies,
    ...(Array.isArray(profile.notebookPages) && profile.notebookPages.length > 0
      ? (() => {
          const cleaned = stripUntouchedLegacyExamplePages(
            sanitizeNotebookPagesForSync(profile.notebookPages)
          );
          return {
            notebookPages: cleaned,
            activeNotebookPageId:
              profile.activeNotebookPageId &&
              cleaned.some((p) => p.id === profile.activeNotebookPageId)
                ? profile.activeNotebookPageId
                : cleaned[0].id,
          };
        })()
      : {}),
  };
}

function getInitialWorkspaceViewFromUrl(): WorkspaceViewMode {
  if (typeof window === 'undefined') return 'chart';
  try {
    const tab = new URLSearchParams(window.location.search).get('tab');
    if (tab === 'notebook') return 'notebook';
    if (tab === 'cheatsheet' || tab === 'guide') return 'cheatsheet';
    return 'chart';
  } catch {
    return 'chart';
  }
}

function syncWorkspaceTabUrl(mode: WorkspaceViewMode): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (mode === 'notebook') {
      url.searchParams.set('tab', 'notebook');
    } else if (mode === 'cheatsheet') {
      url.searchParams.set('tab', 'cheatsheet');
    } else {
      url.searchParams.delete('tab');
    }
    window.history.replaceState(null, '', url.toString());
  } catch {
    // Ignore history API errors in restricted contexts
  }
}

// Synchronous browser boot hydration so user's saved profile renders on frame 1 with zero reset flash
const INITIAL_URL_USERNAME = getUsernameFromUrl();
const INITIAL_ACTIVE_USERNAME = INITIAL_URL_USERNAME ?? getActiveUsername();
const INITIAL_BOOT_PROFILE = INITIAL_ACTIVE_USERNAME
  ? loadLocalProfile(INITIAL_ACTIVE_USERNAME)
  : null;
const INITIAL_LOCAL_WORKSPACE = loadLocalWorkspaceSnapshot();
const INITIAL_LOCAL_BACKUP = loadLocalCoreBackup();
const INITIAL_KNOWN_PROFILES = listLocalProfileSummaries();
const INITIAL_FAVBAR_POS = INITIAL_BOOT_PROFILE?.favoritesBarPos ?? loadLegacyFavBarPos();
const INITIAL_NOTEBOOK_PAGES =
  INITIAL_BOOT_PROFILE?.notebookPages && INITIAL_BOOT_PROFILE.notebookPages.length > 0
    ? stripUntouchedLegacyExamplePages(sanitizeNotebookPagesForSync(INITIAL_BOOT_PROFILE.notebookPages))
    : createInitialNotebookPages();

const INITIAL_MERGED_PANES: ChartPaneState[] =
  INITIAL_BOOT_PROFILE?.panes && INITIAL_BOOT_PROFILE.panes.length >= 4
    ? INITIAL_BOOT_PROFILE.panes
    : INITIAL_LOCAL_WORKSPACE?.panes && INITIAL_LOCAL_WORKSPACE.panes.length >= 4
    ? INITIAL_LOCAL_WORKSPACE.panes
    : INITIAL_PANES;

const INITIAL_MERGED_FRICTIONS: Record<SymbolId, InstrumentFriction> = INITIAL_BOOT_PROFILE?.frictions
  ? { ...INITIAL_FRICTIONS, ...INITIAL_BOOT_PROFILE.frictions }
  : INITIAL_LOCAL_WORKSPACE?.frictions
  ? { ...INITIAL_FRICTIONS, ...INITIAL_LOCAL_WORKSPACE.frictions }
  : INITIAL_FRICTIONS;

const INITIAL_RAW_TEMPLATES =
  INITIAL_BOOT_PROFILE?.drawingTemplates ?? INITIAL_LOCAL_BACKUP?.drawingTemplates;

const INITIAL_MERGED_TEMPLATES: DrawingTemplate[] =
  INITIAL_RAW_TEMPLATES && INITIAL_RAW_TEMPLATES.length > 0
    ? [
        ...INITIAL_RAW_TEMPLATES,
        ...DEFAULT_DRAWING_TEMPLATES.filter(
          (dt) => !INITIAL_RAW_TEMPLATES.some((t) => t.id === dt.id)
        ),
      ]
    : DEFAULT_DRAWING_TEMPLATES;

const INITIAL_SESSION_ID =
  INITIAL_BOOT_PROFILE?.activeSessionId || INITIAL_LOCAL_BACKUP?.activeSessionId || makeSessionId();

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

  layoutMode: INITIAL_BOOT_PROFILE?.layoutMode ?? INITIAL_LOCAL_WORKSPACE?.layoutMode ?? '1',
  panes: INITIAL_MERGED_PANES,
  activePaneId: INITIAL_BOOT_PROFILE?.activePaneId ?? INITIAL_LOCAL_WORKSPACE?.activePaneId ?? 'pane-1',
  syncSymbol: INITIAL_BOOT_PROFILE?.syncSymbol ?? INITIAL_LOCAL_WORKSPACE?.syncSymbol ?? true,
  syncCrosshair: INITIAL_BOOT_PROFILE?.syncCrosshair ?? INITIAL_LOCAL_WORKSPACE?.syncCrosshair ?? true,
  syncTime: INITIAL_BOOT_PROFILE?.syncTime ?? INITIAL_LOCAL_WORKSPACE?.syncTime ?? true,
  syncDrawings: INITIAL_BOOT_PROFILE?.syncDrawings ?? INITIAL_LOCAL_WORKSPACE?.syncDrawings ?? true,
  crosshair: { time: null, price: null, candle: null, sourcePaneId: null },
  syncedTimeRange: null,

  favoriteTimeframes:
    INITIAL_BOOT_PROFILE?.favoriteTimeframes ??
    INITIAL_LOCAL_BACKUP?.favoriteTimeframes ?? ['1m', '5m', '15m', '30m', '1H', '4H', '1D'],
  favoriteChartTypes:
    INITIAL_BOOT_PROFILE?.favoriteChartTypes ??
    INITIAL_LOCAL_BACKUP?.favoriteChartTypes ?? ['candles', 'line'],
  chartSettings: INITIAL_BOOT_PROFILE?.chartSettings
    ? { ...DEFAULT_CHART_SETTINGS, ...normalizeChartSettings(INITIAL_BOOT_PROFILE.chartSettings) }
    : INITIAL_LOCAL_BACKUP?.chartSettings
    ? { ...DEFAULT_CHART_SETTINGS, ...normalizeChartSettings(INITIAL_LOCAL_BACKUP.chartSettings) }
    : DEFAULT_CHART_SETTINGS,
  chartTemplates: INITIAL_BOOT_PROFILE?.chartTemplates ?? INITIAL_LOCAL_BACKUP?.chartTemplates ?? [],
  defaultChartTemplateId:
    INITIAL_BOOT_PROFILE?.defaultChartTemplateId ??
    INITIAL_LOCAL_BACKUP?.defaultChartTemplateId ??
    null,

  indicators: INITIAL_BOOT_PROFILE?.indicators
    ? filterValidIndicators(INITIAL_BOOT_PROFILE.indicators)
    : INITIAL_LOCAL_BACKUP?.indicators
    ? filterValidIndicators(INITIAL_LOCAL_BACKUP.indicators)
    : DEFAULT_INDICATORS,

  activeSessionId: INITIAL_SESSION_ID,
  activeTool: 'crosshair',
  magnetMode: INITIAL_BOOT_PROFILE?.magnetMode ?? INITIAL_LOCAL_WORKSPACE?.magnetMode ?? 'off',
  stayInDrawingMode:
    INITIAL_BOOT_PROFILE?.stayInDrawingMode ?? INITIAL_LOCAL_WORKSPACE?.stayInDrawingMode ?? false,
  lockAllDrawings:
    INITIAL_BOOT_PROFILE?.lockAllDrawings ?? INITIAL_LOCAL_WORKSPACE?.lockAllDrawings ?? false,
  hideDrawings: INITIAL_BOOT_PROFILE?.hideDrawings ?? INITIAL_LOCAL_WORKSPACE?.hideDrawings ?? false,
  hideIndicators:
    INITIAL_BOOT_PROFILE?.hideIndicators ?? INITIAL_LOCAL_WORKSPACE?.hideIndicators ?? false,
  hidePositions:
    INITIAL_BOOT_PROFILE?.hidePositions ?? INITIAL_LOCAL_WORKSPACE?.hidePositions ?? false,
  favoriteTools:
    INITIAL_BOOT_PROFILE?.favoriteTools ??
    INITIAL_LOCAL_BACKUP?.favoriteTools ??
    DEFAULT_FAVORITE_TOOLS,
  showFavoritesBar:
    INITIAL_BOOT_PROFILE?.showFavoritesBar ?? INITIAL_LOCAL_WORKSPACE?.showFavoritesBar ?? false,
  drawings: (INITIAL_BOOT_PROFILE?.drawings ?? INITIAL_LOCAL_BACKUP?.drawings ?? []).map((d) =>
    d.sessionId ? d : { ...d, sessionId: INITIAL_SESSION_ID }
  ),
  selectedDrawingId: null,
  selectedDrawingIds: [],
  editingDrawingSettingsId: null,
  drawingTemplates: INITIAL_MERGED_TEMPLATES,
  toolDefaultStyles:
    INITIAL_BOOT_PROFILE?.toolDefaultStyles ?? INITIAL_LOCAL_BACKUP?.toolDefaultStyles ?? {},
  toolDefaultVisibility:
    INITIAL_BOOT_PROFILE?.toolDefaultVisibility ?? INITIAL_LOCAL_BACKUP?.toolDefaultVisibility ?? {},
  undoStack: [],
  redoStack: [],

  replayActive: INITIAL_BOOT_PROFILE?.replayActive ?? INITIAL_LOCAL_WORKSPACE?.replayActive ?? false,
  replayPickingBar: false,
  replayPlaying: false,
  replaySpeed: INITIAL_BOOT_PROFILE?.replaySpeed ?? INITIAL_LOCAL_WORKSPACE?.replaySpeed ?? 2,
  replayStepSize:
    INITIAL_BOOT_PROFILE?.replayStepSize ?? INITIAL_LOCAL_WORKSPACE?.replayStepSize ?? 'chart',
  replayTimestamp:
    INITIAL_BOOT_PROFILE?.replayTimestamp ?? INITIAL_LOCAL_WORKSPACE?.replayTimestamp ?? null,
  replayStartTs:
    INITIAL_BOOT_PROFILE?.replayStartTs ?? INITIAL_LOCAL_WORKSPACE?.replayStartTs ?? null,
  replayBarCount:
    INITIAL_BOOT_PROFILE?.replayBarCount ?? INITIAL_LOCAL_WORKSPACE?.replayBarCount ?? 0,
  replayJumpSeq: 0,
  replayContextHours: 24,
  replayStepEvent: null,
  replayDatePickerOpen: false,
  blindMode: INITIAL_BOOT_PROFILE?.blindMode ?? INITIAL_LOCAL_WORKSPACE?.blindMode ?? false,
  blindRevealed:
    INITIAL_BOOT_PROFILE?.blindRevealed ?? INITIAL_LOCAL_WORKSPACE?.blindRevealed ?? false,
  replayedWindows:
    INITIAL_BOOT_PROFILE?.replayedWindows ?? INITIAL_LOCAL_BACKUP?.replayedWindows ?? [],

  startingBalance:
    INITIAL_BOOT_PROFILE?.startingBalance ?? INITIAL_LOCAL_BACKUP?.startingBalance ?? 10000,
  balance: INITIAL_BOOT_PROFILE?.balance ?? INITIAL_LOCAL_BACKUP?.balance ?? 10000,
  positions: INITIAL_BOOT_PROFILE?.positions ?? INITIAL_LOCAL_BACKUP?.positions ?? [],
  pendingOrders: INITIAL_BOOT_PROFILE?.pendingOrders ?? INITIAL_LOCAL_BACKUP?.pendingOrders ?? [],
  closedTrades: INITIAL_BOOT_PROFILE?.closedTrades ?? INITIAL_LOCAL_BACKUP?.closedTrades ?? [],
  savedRuns: INITIAL_BOOT_PROFILE?.savedRuns ?? INITIAL_LOCAL_BACKUP?.savedRuns ?? [],
  viewingRunId: null,
  highlightedTradeId: null,
  frictions: INITIAL_MERGED_FRICTIONS,
  orderPanelOpen:
    INITIAL_BOOT_PROFILE?.orderPanelOpen ?? INITIAL_LOCAL_WORKSPACE?.orderPanelOpen ?? false,
  orderDraft: null,
  quickOrderLotsBySymbol: {
    ...DEFAULT_QUICK_LOTS,
    ...loadSavedQuickLots(),
    ...(INITIAL_BOOT_PROFILE?.quickOrderLotsBySymbol ?? {}),
  },
  quickOrderMode:
    (INITIAL_BOOT_PROFILE?.orderPanelPrefs?.sizeMode ?? loadSavedOrderPrefs().sizeMode) === 'lots'
      ? 'lots'
      : INITIAL_BOOT_PROFILE?.quickOrderMode ??
        (loadSavedOrderPrefs().sizeMode && loadSavedOrderPrefs().sizeMode !== 'lots' ? 'risk' : 'lots'),
  orderPanelPrefs: {
    ...DEFAULT_ORDER_PANEL_PREFS,
    ...loadSavedOrderPrefs(),
    ...(INITIAL_BOOT_PROFILE?.orderPanelPrefs ?? {}),
  },
  orderHistory: INITIAL_BOOT_PROFILE?.orderHistory ?? loadSavedOrderHistory(),
  favoritesBarPos: INITIAL_FAVBAR_POS,
  alerts: INITIAL_BOOT_PROFILE?.alerts ?? loadSavedAlerts(),
  checklistItems:
    INITIAL_BOOT_PROFILE?.checklistItems && INITIAL_BOOT_PROFILE.checklistItems.length > 0
      ? INITIAL_BOOT_PROFILE.checklistItems
      : INITIAL_LOCAL_BACKUP?.checklistItems && INITIAL_LOCAL_BACKUP.checklistItems.length > 0
      ? INITIAL_LOCAL_BACKUP.checklistItems
      : DEFAULT_CHECKLIST_ITEMS,
  selectedChecklistIds:
    INITIAL_BOOT_PROFILE?.selectedChecklistIds ??
    INITIAL_LOCAL_WORKSPACE?.selectedChecklistIds ??
    [],

  activeProfileUsername: INITIAL_ACTIVE_USERNAME,
  activeProfileDisplayName:
    INITIAL_BOOT_PROFILE?.displayName ?? INITIAL_ACTIVE_USERNAME ?? null,
  activeProfileAvatarColor:
    INITIAL_BOOT_PROFILE?.avatarColor ??
    (INITIAL_ACTIVE_USERNAME ? getAvatarColor(INITIAL_ACTIVE_USERNAME) : '#2962FF'),
  profileSyncStatus: 'local',
  profileSyncError: null,
  profileLastSavedAt: INITIAL_BOOT_PROFILE?.updatedAt ?? null,
  knownProfiles: INITIAL_KNOWN_PROFILES,

  strategies: mergeStrategiesWithBuiltIns(INITIAL_BOOT_PROFILE?.strategies),
  activeStrategyResult: null,

  rightSidebarOpen:
    INITIAL_BOOT_PROFILE?.rightSidebarOpen ?? INITIAL_LOCAL_WORKSPACE?.rightSidebarOpen ?? true,
  rightSidebarTab:
    INITIAL_BOOT_PROFILE?.rightSidebarTab ?? INITIAL_LOCAL_WORKSPACE?.rightSidebarTab ?? 'watchlist',
  bottomDrawerOpen:
    INITIAL_BOOT_PROFILE?.bottomDrawerOpen ?? INITIAL_LOCAL_WORKSPACE?.bottomDrawerOpen ?? false,
  bottomDrawerTab:
    INITIAL_BOOT_PROFILE?.bottomDrawerTab ??
    INITIAL_LOCAL_WORKSPACE?.bottomDrawerTab ??
    'positions',
  bottomDrawerHeight:
    INITIAL_BOOT_PROFILE?.bottomDrawerHeight ?? INITIAL_LOCAL_WORKSPACE?.bottomDrawerHeight ?? 290,
  activeModal: null,
  settingsInitialTab: null,
  indicatorModalInitialType: null,
  confirmDialog: null,
  toastMessage: null,
  toastTone: 'info',
  maximizedPaneId: null,
  resetChartSeq: 0,
  chartNavEvent: null,
  chartJumpEvent: null,
  drawingClipboard: [],

  workspaceView: getInitialWorkspaceViewFromUrl(),
  splitRatio: 0.5,
  notebookPages: INITIAL_NOTEBOOK_PAGES,
  activeNotebookPageId:
    INITIAL_BOOT_PROFILE?.activeNotebookPageId &&
    INITIAL_NOTEBOOK_PAGES.some((p) => p.id === INITIAL_BOOT_PROFILE.activeNotebookPageId)
      ? INITIAL_BOOT_PROFILE.activeNotebookPageId
      : INITIAL_NOTEBOOK_PAGES[0]?.id ?? null,
  candleCaptureRequest: null,

  getProvenance: (symbol) => {
    const state = get();
    return getSymbolProvenance(symbol, state.customDatasets, state.demoModeEnabled);
  },

  hydrateFromIndexedDB: async () => {
    // Request browser persistent storage so saved data stays until user clears site data
    void requestPersistentBrowserStorage();
    // Kick off real server dataset metadata fetch immediately in parallel with IndexedDB load
    // so the chart never waits on a serial IndexedDB -> /api/datasets -> /api/candles waterfall.
    const datasetsTask = get().refreshServerDatasets({ selectFirstReal: true });
    try {
      const [drawings, templates, session, strategies, prefs, runs, replayedWindows, idbWorkspace, idbNotebook] =
        await Promise.all([
          persistence.loadDrawings(),
          persistence.loadTemplates(),
          persistence.loadSession(),
          persistence.loadStrategies(),
          persistence.loadPreferences(),
          persistence.loadRuns(),
          persistence.loadReplayedWindows(),
          persistence.loadWorkspace(),
          persistence.loadNotebook(),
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
        const localBackupTs = INITIAL_LOCAL_BACKUP?.updatedAt ?? 0;
        const idbSessionTs = session?.updatedAt ?? 0;
        const preferLocalBackup = localBackupTs > idbSessionTs && INITIAL_LOCAL_BACKUP != null;

        const chosenWorkspace = selectNewestWorkspaceSnapshot(
          loadLocalWorkspaceSnapshot(),
          idbWorkspace
        );

        const mergedTemplates =
          templates && templates.length > 0
            ? [
                ...templates,
                ...DEFAULT_DRAWING_TEMPLATES.filter((dt) => !templates.some((t) => t.id === dt.id)),
              ]
            : state.drawingTemplates;

        const mergedStrategies =
          strategies && strategies.length > 0
            ? mergeStrategiesWithBuiltIns(strategies)
            : state.strategies;

        const hasBootProfile = Boolean(INITIAL_BOOT_PROFILE && state.activeProfileUsername);
        const restoredSessionId = hasBootProfile
          ? state.activeSessionId
          : (preferLocalBackup ? INITIAL_LOCAL_BACKUP?.activeSessionId : session?.sessionId) ||
            session?.sessionId ||
            state.activeSessionId;

        const rawDrawings = hasBootProfile
          ? state.drawings
          : preferLocalBackup
          ? (INITIAL_LOCAL_BACKUP?.drawings ?? drawings ?? state.drawings)
          : (drawings ?? state.drawings);

        return {
          hydrated: true,
          activeSessionId: restoredSessionId,
          customDatasets,
          drawings: rawDrawings.map((d) =>
            d.sessionId ? d : { ...d, sessionId: restoredSessionId }
          ),
          drawingTemplates: hasBootProfile ? state.drawingTemplates : mergedTemplates,
          startingBalance: hasBootProfile
            ? state.startingBalance
            : preferLocalBackup
            ? (INITIAL_LOCAL_BACKUP?.startingBalance ?? session?.startingBalance ?? state.startingBalance)
            : (session?.startingBalance ?? state.startingBalance),
          balance: hasBootProfile
            ? state.balance
            : preferLocalBackup
            ? (INITIAL_LOCAL_BACKUP?.balance ?? session?.balance ?? state.balance)
            : (session?.balance ?? state.balance),
          positions: hasBootProfile
            ? state.positions
            : preferLocalBackup
            ? (INITIAL_LOCAL_BACKUP?.positions ?? session?.positions ?? state.positions)
            : (session?.positions ?? state.positions),
          pendingOrders: hasBootProfile
            ? state.pendingOrders
            : preferLocalBackup
            ? (INITIAL_LOCAL_BACKUP?.pendingOrders ?? session?.pendingOrders ?? state.pendingOrders)
            : (session?.pendingOrders ?? state.pendingOrders),
          closedTrades: hasBootProfile
            ? state.closedTrades
            : preferLocalBackup
            ? (INITIAL_LOCAL_BACKUP?.closedTrades ?? session?.closedTrades ?? state.closedTrades)
            : (session?.closedTrades ?? state.closedTrades),
          savedRuns: hasBootProfile ? state.savedRuns : runs && runs.length > 0 ? runs : state.savedRuns,
          replayedWindows: hasBootProfile
            ? state.replayedWindows
            : replayedWindows && replayedWindows.length > 0
            ? replayedWindows
            : state.replayedWindows,
          strategies: hasBootProfile ? state.strategies : mergedStrategies,
          ...(idbNotebook &&
          idbNotebook.length > 0 &&
          !(hasBootProfile && INITIAL_BOOT_PROFILE?.notebookPages && INITIAL_BOOT_PROFILE.notebookPages.length > 0)
            ? (() => {
                const cleanPages = stripUntouchedLegacyExamplePages(
                  sanitizeNotebookPagesForSync(idbNotebook)
                );
                return cleanPages.length > 0
                  ? {
                      notebookPages: cleanPages,
                      activeNotebookPageId: cleanPages.some((p) => p.id === state.activeNotebookPageId)
                        ? state.activeNotebookPageId
                        : cleanPages[0].id,
                    }
                  : {};
              })()
            : {}),
          chartSettings:
            !hasBootProfile && prefs?.chartSettings && !preferLocalBackup
              ? { ...state.chartSettings, ...normalizeChartSettings(prefs.chartSettings) }
              : state.chartSettings,
          chartTemplates:
            !hasBootProfile && !preferLocalBackup && Array.isArray(prefs?.chartTemplates)
              ? prefs.chartTemplates
              : state.chartTemplates,
          defaultChartTemplateId:
            !hasBootProfile && !preferLocalBackup && prefs?.defaultChartTemplateId !== undefined
              ? prefs.defaultChartTemplateId
              : state.defaultChartTemplateId,
          favoriteTimeframes:
            !hasBootProfile && !preferLocalBackup && prefs?.favoriteTimeframes
              ? prefs.favoriteTimeframes
              : state.favoriteTimeframes,
          favoriteChartTypes:
            !hasBootProfile && !preferLocalBackup && prefs?.favoriteChartTypes
              ? prefs.favoriteChartTypes
              : state.favoriteChartTypes,
          favoriteTools:
            !hasBootProfile && !preferLocalBackup && prefs?.favoriteTools
              ? prefs.favoriteTools
              : state.favoriteTools,
          indicators:
            !hasBootProfile && !preferLocalBackup && prefs?.indicators
              ? filterValidIndicators(prefs.indicators)
              : state.indicators,
          checklistItems:
            !hasBootProfile && !preferLocalBackup && prefs?.checklistItems && prefs.checklistItems.length > 0
              ? prefs.checklistItems
              : state.checklistItems,
          ...(!hasBootProfile && chosenWorkspace
            ? {
                demoModeEnabled: false,
                layoutMode: chosenWorkspace.layoutMode,
                panes: chosenWorkspace.panes.length >= 4 ? chosenWorkspace.panes : state.panes,
                activePaneId: chosenWorkspace.activePaneId,
                syncSymbol: chosenWorkspace.syncSymbol,
                syncCrosshair: chosenWorkspace.syncCrosshair,
                syncTime: chosenWorkspace.syncTime,
                syncDrawings: chosenWorkspace.syncDrawings,
                magnetMode: chosenWorkspace.magnetMode,
                stayInDrawingMode: chosenWorkspace.stayInDrawingMode,
                lockAllDrawings: chosenWorkspace.lockAllDrawings,
                hideDrawings: chosenWorkspace.hideDrawings,
                hideIndicators: chosenWorkspace.hideIndicators,
                hidePositions: chosenWorkspace.hidePositions,
                showFavoritesBar: chosenWorkspace.showFavoritesBar,
                replayActive: chosenWorkspace.replayActive,
                replayTimestamp: chosenWorkspace.replayTimestamp,
                replayStartTs: chosenWorkspace.replayStartTs,
                replayBarCount: chosenWorkspace.replayBarCount,
                replaySpeed: chosenWorkspace.replaySpeed,
                replayStepSize: chosenWorkspace.replayStepSize,
                blindMode: chosenWorkspace.blindMode,
                blindRevealed: chosenWorkspace.blindRevealed,
                frictions: { ...INITIAL_FRICTIONS, ...chosenWorkspace.frictions },
                selectedChecklistIds: chosenWorkspace.selectedChecklistIds,
                rightSidebarOpen: chosenWorkspace.rightSidebarOpen,
                rightSidebarTab: chosenWorkspace.rightSidebarTab,
                bottomDrawerOpen: chosenWorkspace.bottomDrawerOpen,
                bottomDrawerTab: chosenWorkspace.bottomDrawerTab,
                bottomDrawerHeight: chosenWorkspace.bottomDrawerHeight,
                orderPanelOpen: chosenWorkspace.orderPanelOpen,
              }
            : {}),
        };
      });

      // Await parallel server datasets fetch started at the top of hydration
      await datasetsTask;

      // Sync username profile (from ?user=... link or last remembered username)
      const urlUser = getUsernameFromUrl();
      const targetUser = urlUser ?? get().activeProfileUsername ?? getActiveUsername();
      void get().refreshKnownProfiles();
      if (targetUser) {
        const loaded = await loadFreshestProfile(targetUser);
        if (loaded.profile) {
          const curSaved = get().profileLastSavedAt ?? 0;
          const isDifferentUser = get().activeProfileUsername !== loaded.profile.username;
          if (isDifferentUser || loaded.profile.updatedAt > curSaved || urlUser != null) {
            suppressProfileAutoSync = true;
            try {
              set({
                ...profileToStorePatch(loaded.profile),
                profileSyncStatus: loaded.source === 'server' ? 'synced_server' : 'local',
              });
            } finally {
              suppressProfileAutoSync = false;
            }
          }
          setActiveUsername(loaded.profile.username);
          if (urlUser) {
            get().showToast(`Loaded profile @${loaded.profile.username}`, 'success');
          }
        } else if (urlUser) {
          await get().switchProfile(urlUser, { seedFromCurrent: false, silent: false });
        }
      }
    } catch {
      await datasetsTask.catch(() => {});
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
        // Auto-heal stale short live-fetch snapshots (e.g. old 300-bar Binance pull = 3 days)
        // that would silently shadow a synced multi-year SQLite archive and trap rewind in 2026.
        let customDatasets = state.customDatasets;
        let clearedAnyStale = false;
        for (const sym of realSymbols) {
          const ds = map[sym];
          const existingCustom = customDatasets[sym];
          if (
            ds &&
            isStaleShortLiveSnapshot(existingCustom, ds.barCount, ds.minTs, ds.maxTs)
          ) {
            if (!clearedAnyStale) {
              customDatasets = { ...customDatasets };
              clearedAnyStale = true;
            }
            delete customDatasets[sym];
            void persistence.saveCustomDataset(sym, []);
          }
        }

        let panes = state.panes;
        // On first load, if active pane symbol has no real/custom/demo data yet and a real symbol exists, focus it
        if (options?.selectFirstReal && realSymbols.length > 0 && !state.demoModeEnabled) {
          const activePane = panes.find((p) => p.id === state.activePaneId) ?? panes[0];
          const activeHasData =
            Boolean(map[activePane.symbol]) ||
            Boolean(customDatasets[activePane.symbol]?.length);
          if (!activeHasData) {
            const firstReal = realSymbols[0];
            panes = panes.map((p) =>
              p.id === activePane.id || state.syncSymbol ? { ...p, symbol: firstReal } : p
            );
          }
        }
        let nextActivePrices = state.activePrices;
        if (resp.latestQuotes) {
          let updated = false;
          for (const [sym, q] of Object.entries(resp.latestQuotes)) {
            if (q && Number.isFinite(q.price) && !nextActivePrices[sym as SymbolId]) {
              if (!updated) {
                nextActivePrices = { ...nextActivePrices };
                updated = true;
              }
              nextActivePrices[sym as SymbolId] = q;
            }
          }
        }
        return {
          datasetsLoading: false,
          datasetsError: null,
          serverDbExists: resp.dbExists,
          serverDbBytes: resp.dbBytes,
          serverDatasets: map,
          serverCatalog: resp.catalog,
          customDatasets,
          panes,
          activePrices: nextActivePrices,
          marketDataRevision: state.marketDataRevision + 1,
        };
      });

      // Only fetch per-symbol fallback quotes on static hosting (no live SSE server).
      // On live server, SSE `/api/live/stream` pushes all 6 symbols in a single connection
      // without saturating Chrome's 6-socket HTTP/1.1 pool or delaying initial chart candles.
      if (isStaticHostingMode()) {
        void Promise.all(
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
      }
    } catch (err) {
      set({
        datasetsLoading: false,
        datasetsError: err instanceof Error ? err.message : 'Unable to reach market data API',
      });
    }
  },

  setDemoModeEnabled: (_enabled) => {
    set({ demoModeEnabled: false });
    get().showToast('100% real market data enforced — synthetic demo mode is disabled');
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

  setWsConnected: (connected) =>
    set((state) =>
      state.wsConnected === connected && state.liveStreamEnabled === connected
        ? state
        : { wsConnected: connected, liveStreamEnabled: connected }
    ),

  applyLiveTicks: (ticks) => {
    if (!ticks || ticks.length === 0) return;
    let liveToast: string | null = null;
    let brokerMutated = false;
    let alertsMutated = false;

    set((state) => {
      let nextLiveTicks = state.liveTicks;
      let nextActivePrices = state.activePrices;
      let nextPositions = state.positions;
      let nextPending = state.pendingOrders;
      let nextClosed = state.closedTrades;
      let nextOrderHistory = state.orderHistory;
      let nextBalance = state.balance;
      let nextAlerts = state.alerts;
      let changedTicks = false;
      let changedPrices = false;

      for (const tick of ticks) {
        if (!tick || !tick.symbol || !Number.isFinite(tick.price)) continue;
        const prevTick = nextLiveTicks[tick.symbol];
        const prevPriceObj = nextActivePrices[tick.symbol];
        const prevPrice = prevPriceObj?.price ?? prevTick?.price ?? tick.price;
        const prevClose =
          Number.isFinite(tick.prevClose) && tick.prevClose > 0
            ? tick.prevClose
            : prevPriceObj?.prevClose ?? tick.price;
        const change = tick.price - prevClose;
        const changePct = prevClose > 0 ? (change / prevClose) * 100 : 0;

        if (
          !prevTick ||
          prevTick.price !== tick.price ||
          prevTick.timestamp !== tick.updatedAt ||
          prevTick.candle?.time !== tick.candle?.time ||
          prevTick.candle?.close !== tick.candle?.close ||
          prevTick.candle?.high !== tick.candle?.high ||
          prevTick.candle?.low !== tick.candle?.low ||
          prevTick.candle?.volume !== tick.candle?.volume
        ) {
          if (!changedTicks) {
            nextLiveTicks = { ...nextLiveTicks };
            changedTicks = true;
          }
          nextLiveTicks[tick.symbol] = {
            symbol: tick.symbol,
            price: tick.price,
            bid: tick.bid,
            ask: tick.ask,
            change,
            changePct,
            timestamp: tick.updatedAt,
            candle: tick.candle,
            recentBars: tick.recentBars,
            tfCandles: tick.tfCandles,
            isFinal: tick.isFinal,
            source: tick.source,
          };
        }

        // Preserve strict zero-look-ahead isolation when Bar Replay is active on this symbol
        const isolatedByReplay =
          state.replayActive &&
          (state.panes.some((p) => p.symbol === tick.symbol) ||
            state.positions.some((p) => p.symbol === tick.symbol));

        // Do not overwrite user-imported CSV datasets' active price
        const hasCustomCsv = (state.customDatasets[tick.symbol]?.length ?? 0) > 0;

        if (!isolatedByReplay && !hasCustomCsv) {
          const barTime = tick.candle?.time ?? Math.floor(tick.updatedAt / 1000);
          if (
            !prevPriceObj ||
            prevPriceObj.price !== tick.price ||
            prevPriceObj.time !== barTime ||
            prevPriceObj.prevClose !== prevClose
          ) {
            if (!changedPrices) {
              nextActivePrices = { ...nextActivePrices };
              changedPrices = true;
            }
            nextActivePrices[tick.symbol] = {
              price: tick.price,
              time: barTime,
              prevClose,
            };
          }

          // Live paper-trading execution: fill Limit/Stop orders & evaluate SL/TP in real time!
          if (!state.replayActive) {
            const hasSymPos = nextPositions.some((p) => p.symbol === tick.symbol);
            const hasSymOrd = nextPending.some((o) => o.symbol === tick.symbol);
            if (hasSymPos || hasSymOrd) {
              const tickBar: Candle = {
                time: barTime,
                open: prevPrice,
                high: Math.max(prevPrice, tick.price),
                low: Math.min(prevPrice, tick.price),
                close: tick.price,
                volume: 0,
              };
              const proc = processBarForBroker({
                bar: tickBar,
                symbol: tick.symbol,
                positions: nextPositions,
                pendingOrders: nextPending,
                friction: state.frictions[tick.symbol],
                protection: getProtectionRulesFromPrefs(state.orderPanelPrefs),
              });
              const filledCount = proc.filledOrders.length;
              const modCount = proc.slModifications.length;
              if (filledCount > 0 || proc.newlyClosed.length > 0 || modCount > 0) {
                nextPositions = proc.positions;
                nextPending = proc.pendingOrders;
                const newHistEvents = brokerEventsFromResult(proc);
                if (newHistEvents.length > 0) {
                  nextOrderHistory = [...newHistEvents, ...nextOrderHistory].slice(0, MAX_ORDER_HISTORY);
                }
                if (proc.newlyClosed.length > 0) {
                  nextClosed = [...proc.newlyClosed, ...nextClosed];
                  for (const ct of proc.newlyClosed) {
                    nextBalance = Number((nextBalance + ct.pnlUsd).toFixed(2));
                  }
                  const lastCt = proc.newlyClosed[0];
                  liveToast = `${lastCt.exitReason === 'tp' ? 'Take Profit' : 'Stop Loss'} hit on ${INSTRUMENTS[tick.symbol].ticker} (${lastCt.pnlUsd >= 0 ? '+' : ''}$${lastCt.pnlUsd.toFixed(2)})`;
                } else if (filledCount > 0) {
                  liveToast = `Order filled on ${INSTRUMENTS[tick.symbol].ticker} @ ${tick.price}`;
                } else if (modCount > 0) {
                  const lastMod = proc.slModifications[0];
                  liveToast =
                    lastMod.reason === 'breakeven'
                      ? `Auto Break-Even triggered on ${INSTRUMENTS[tick.symbol].ticker} @ ${lastMod.newSl}`
                      : `Trailing Stop moved on ${INSTRUMENTS[tick.symbol].ticker} → ${lastMod.newSl}`;
                }
                brokerMutated = true;
              }
            }

            // Live Price Alerts evaluation
            if (nextAlerts.some((a) => a.active && a.symbol === tick.symbol)) {
              const nowMs = Date.now();
              let hitAny = false;
              const updatedAlerts = nextAlerts.map((a) => {
                if (a.symbol === tick.symbol && didPriceCrossAlert(prevPrice, tick.price, a)) {
                  hitAny = true;
                  liveToast = `Alert triggered: ${INSTRUMENTS[a.symbol].ticker} @ ${a.price}${a.message ? ` — ${a.message}` : ''}`;
                  return { ...a, active: false, triggeredAt: nowMs };
                }
                return a;
              });
              if (hitAny) {
                nextAlerts = updatedAlerts;
                alertsMutated = true;
              }
            }
          }
        }
      }

      if (!changedTicks && !changedPrices && !brokerMutated && !alertsMutated) return state;
      return {
        ...(changedTicks ? { liveTicks: nextLiveTicks } : {}),
        ...(changedPrices ? { activePrices: nextActivePrices } : {}),
        ...(brokerMutated
          ? {
              positions: nextPositions,
              pendingOrders: nextPending,
              closedTrades: nextClosed,
              orderHistory: nextOrderHistory,
              balance: nextBalance,
            }
          : {}),
        ...(alertsMutated ? { alerts: nextAlerts } : {}),
      };
    });

    if (brokerMutated) {
      persistBrokerState(get());
      saveOrderHistoryToStorage(get().orderHistory);
    }
    if (alertsMutated) {
      saveAlertsToStorage(get().alerts);
    }
    if (liveToast) {
      get().showToast(liveToast);
    }
  },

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

  setLayoutMode: (layoutMode) =>
    set((state) => {
      const visibleCount = getVisiblePaneCount(layoutMode);
      const visiblePanes = state.panes.slice(0, visibleCount);
      const activeVisible = visiblePanes.some((p) => p.id === state.activePaneId);
      const nextActiveId = activeVisible ? state.activePaneId : (visiblePanes[0]?.id ?? state.activePaneId);
      return {
        layoutMode,
        activePaneId: nextActiveId,
        ...(layoutMode === '1' ? { maximizedPaneId: null } : {}),
      };
    }),
  setActivePaneId: (activePaneId) => set({ activePaneId }),

  setPaneSymbol: (paneId, symbol) =>
    set((state) => {
      const panes = state.panes.map((p) => {
        if (state.syncSymbol || p.id === paneId) {
          return { ...p, symbol, invertJpyUsd: isUsdJpySymbol(symbol) ? p.invertJpyUsd : false };
        }
        return p;
      });
      if (state.replayActive) {
        replayOpSeq++;
        const custom = state.customDatasets[symbol];
        const bounds = getDatasetTimeBounds(symbol, custom);
        const hasValidBounds =
          Number.isFinite(bounds.minTime) && Number.isFinite(bounds.maxTime) && bounds.maxTime > 0;
        const clampedTs = hasValidBounds
          ? state.replayTimestamp != null
            ? Math.max(bounds.minTime, Math.min(bounds.maxTime, state.replayTimestamp))
            : bounds.maxTime
          : state.replayTimestamp;
        return {
          panes,
          selectedDrawingId: null,
          selectedDrawingIds: [],
          editingDrawingSettingsId: null,
          viewingRunId: null,
          crosshair: { time: null, price: null, candle: null, sourcePaneId: null },
          replayPlaying: false,
          replayTimestamp: clampedTs,
          replayStepEvent: null,
          replayJumpSeq: state.replayJumpSeq + 1,
        };
      }
      return {
        panes,
        selectedDrawingId: null,
        selectedDrawingIds: [],
        editingDrawingSettingsId: null,
        viewingRunId: null,
        crosshair: { time: null, price: null, candle: null, sourcePaneId: null },
      };
    }),

  setPaneTimeframe: (paneId, timeframe) =>
    set((state) => {
      if (state.replayActive) {
        replayOpSeq++;
      }
      return {
        panes: state.panes.map((p) => (p.id === paneId ? { ...p, timeframe } : p)),
        replayStepEvent: null,
        crosshair: { time: null, price: null, candle: null, sourcePaneId: null },
      };
    }),

  setPaneChartType: (paneId, chartType) =>
    set((state) => ({
      panes: state.panes.map((p) => (p.id === paneId ? { ...p, chartType } : p)),
    })),

  setPanePriceScaleMode: (paneId, priceScaleMode) =>
    set((state) => ({
      panes: state.panes.map((p) => (p.id === paneId ? { ...p, priceScaleMode } : p)),
    })),

  setPaneAutoScale: (paneId, autoScale) =>
    set((state) => {
      const target = state.panes.find((p) => p.id === paneId);
      if (!target || target.autoScale === autoScale) return state;
      return {
        panes: state.panes.map((p) => (p.id === paneId ? { ...p, autoScale } : p)),
      };
    }),

  togglePaneAutoScale: (paneId) =>
    set((state) => ({
      panes: state.panes.map((p) => (p.id === paneId ? { ...p, autoScale: !p.autoScale } : p)),
    })),

  togglePaneInvertJpyUsd: (paneId) =>
    set((state) => ({
      panes: state.panes.map((p) =>
        p.id === paneId && isUsdJpySymbol(p.symbol) ? { ...p, invertJpyUsd: !p.invertJpyUsd } : p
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

  toggleFavoriteChartType: (ct) => {
    set((state) => {
      const exists = state.favoriteChartTypes.includes(ct);
      const next = exists
        ? state.favoriteChartTypes.filter((c) => c !== ct)
        : [...state.favoriteChartTypes, ct];
      return { favoriteChartTypes: next };
    });
    persistPrefs(get());
  },

  updateChartSettings: (partial) => {
    set((state) => {
      const next: ChartSettings = { ...state.chartSettings, ...partial };
      if (partial.gridMode !== undefined && partial.showGrid === undefined) {
        next.showGrid = partial.gridMode !== 'none';
      } else if (partial.showGrid !== undefined && partial.gridMode === undefined) {
        next.gridMode = partial.showGrid
          ? state.chartSettings.gridMode && state.chartSettings.gridMode !== 'none'
            ? state.chartSettings.gridMode
            : 'both'
          : 'none';
      }
      return { chartSettings: next };
    });
    persistPrefs(get());
  },

  applyChartTheme: (themeId, options) => {
    const preset = getChartThemeById(themeId);
    if (!preset) return;
    set((state) => {
      const prevAccent = getActiveDrawingAccent(state.chartSettings);
      const nextSettings: ChartSettings = {
        ...state.chartSettings,
        ...preset.settings,
        themeId: preset.id,
        themeAccentColor: preset.drawingAccentColor,
        drawingColorMode: state.chartSettings.drawingColorMode ?? 'theme',
        showGrid: false,
        gridMode: 'none',
      };
      const nextAccent = getActiveDrawingAccent(nextSettings);
      const nextIsLight = isLightHexColor(nextSettings.backgroundColor);
      const synced = recolorDrawingsAndDefaults(
        state.drawings,
        state.toolDefaultStyles,
        prevAccent,
        nextAccent,
        nextIsLight
      );
      return {
        chartSettings: nextSettings,
        drawings: synced.drawings,
        toolDefaultStyles: synced.toolDefaultStyles,
      };
    });
    persistPrefs(get());
    scheduleSaveDrawings(get().drawings, true);
    if (!options?.silent) {
      get().showToast(`Chart theme: ${preset.name} (${preset.mode === 'light' ? 'Light' : 'Dark'})`);
    }
  },

  setDrawingColorMode: (mode, options) => {
    set((state) => {
      const prevAccent = getActiveDrawingAccent(state.chartSettings);
      const nextSettings: ChartSettings = {
        ...state.chartSettings,
        drawingColorMode: mode,
      };
      const nextAccent = getActiveDrawingAccent(nextSettings);
      const nextIsLight = isLightHexColor(nextSettings.backgroundColor);
      const synced = recolorDrawingsAndDefaults(
        state.drawings,
        state.toolDefaultStyles,
        prevAccent,
        nextAccent,
        nextIsLight
      );
      return {
        chartSettings: nextSettings,
        drawings: synced.drawings,
        toolDefaultStyles: synced.toolDefaultStyles,
      };
    });
    persistPrefs(get());
    scheduleSaveDrawings(get().drawings, true);
    if (!options?.silent) {
      const activeAccent = getActiveDrawingAccent(get().chartSettings);
      get().showToast(
        mode === 'classic_blue'
          ? `Markings set to Classic Blue (${CLASSIC_BLUE_ACCENT})`
          : `Markings synced to Theme Color (${activeAccent.toUpperCase()})`
      );
    }
  },

  toggleDrawingColorMode: () => {
    const cur = get().chartSettings.drawingColorMode ?? 'theme';
    get().setDrawingColorMode(cur === 'theme' ? 'classic_blue' : 'theme');
  },

  saveChartTemplate: (rawName, options) => {
    const trimmed = rawName.trim() || `Template ${get().chartTemplates.length + 1}`;
    const state = get();
    const existing = state.chartTemplates.find(
      (t) => t.name.toLowerCase() === trimmed.toLowerCase()
    );
    const saved: ChartTemplate = existing
      ? {
          ...existing,
          name: trimmed,
          settings: { ...state.chartSettings },
          createdAt: Date.now(),
        }
      : {
          id: `ctpl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: trimmed,
          settings: { ...state.chartSettings },
          createdAt: Date.now(),
        };

    const nextTemplates = existing
      ? state.chartTemplates.map((t) => (t.id === existing.id ? saved : t))
      : [saved, ...state.chartTemplates];
    const nextDefaultId = options?.setAsDefault ? saved.id : state.defaultChartTemplateId;

    set({
      chartTemplates: nextTemplates,
      defaultChartTemplateId: nextDefaultId,
    });
    persistPrefs(get());
    get().showToast(
      options?.setAsDefault
        ? `Saved "${saved.name}" as your default chart template`
        : existing
        ? `Updated chart template "${saved.name}"`
        : `Saved chart template "${saved.name}"`
    );
    return saved;
  },

  applyChartTemplate: (templateId) => {
    const tpl = get().chartTemplates.find((t) => t.id === templateId);
    if (!tpl) return;
    set({
      chartSettings: { ...DEFAULT_CHART_SETTINGS, ...tpl.settings },
    });
    persistPrefs(get());
    get().showToast(`Applied chart template "${tpl.name}"`);
  },

  setDefaultChartTemplate: (templateId) => {
    if (templateId === null) {
      set({ defaultChartTemplateId: null });
      persistPrefs(get());
      get().showToast('Default reset to original factory template');
      return;
    }
    const tpl = get().chartTemplates.find((t) => t.id === templateId);
    if (!tpl) return;
    set({
      defaultChartTemplateId: tpl.id,
      chartSettings: { ...DEFAULT_CHART_SETTINGS, ...tpl.settings },
    });
    persistPrefs(get());
    get().showToast(`"${tpl.name}" set as default chart template`);
  },

  deleteChartTemplate: (templateId) => {
    const state = get();
    const tpl = state.chartTemplates.find((t) => t.id === templateId);
    if (!tpl) return;
    set({
      chartTemplates: state.chartTemplates.filter((t) => t.id !== templateId),
      defaultChartTemplateId:
        state.defaultChartTemplateId === templateId ? null : state.defaultChartTemplateId,
    });
    persistPrefs(get());
    get().showToast(`Deleted chart template "${tpl.name}"`);
  },

  resetChartSettingsToDefault: () => {
    const state = get();
    const defTpl = state.defaultChartTemplateId
      ? state.chartTemplates.find((t) => t.id === state.defaultChartTemplateId)
      : null;
    if (defTpl) {
      set({ chartSettings: { ...DEFAULT_CHART_SETTINGS, ...defTpl.settings } });
      persistPrefs(get());
      get().showToast(`Applied default template "${defTpl.name}"`);
      return;
    }
    set({ chartSettings: { ...DEFAULT_CHART_SETTINGS } });
    persistPrefs(get());
    get().showToast('Reverted chart to original default settings');
  },

  resetChartSettingsToOriginal: () => {
    set({ chartSettings: { ...DEFAULT_CHART_SETTINGS } });
    persistPrefs(get());
    get().showToast('Reverted chart to original factory template');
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
      scheduleSaveDrawings(drawings, true);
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
        paneId: drawing.paneId ?? state.activePaneId,
      };
      const undoStack = [...state.undoStack.slice(-39), state.drawings];
      const drawings = [...state.drawings, stamped];
      scheduleSaveDrawings(drawings, true);
      return {
        drawings,
        undoStack,
        redoStack: [],
        selectedDrawingId: stamped.id,
        selectedDrawingIds: [stamped.id],
        activeTool: state.stayInDrawingMode ? state.activeTool : 'crosshair',
      };
    }),

  updateDrawing: (id, patch, recordHistory = false) =>
    set((state) => {
      let matched = false;
      let nextToolDefaults = state.toolDefaultStyles;
      let nextToolVisibility = state.toolDefaultVisibility;
      const drawings = state.drawings.map((d) => {
        if (d.id !== id) return d;
        matched = true;
        const clonedPatchStyle = patch.style
          ? {
              ...patch.style,
              ...(patch.style.fibLevels
                ? { fibLevels: patch.style.fibLevels.map((l) => ({ ...l })) }
                : {}),
            }
          : undefined;
        const updated: DrawingObject = {
          ...d,
          ...patch,
          ...(clonedPatchStyle ? { style: clonedPatchStyle } : {}),
        };
        if (clonedPatchStyle) {
          nextToolDefaults = {
            ...nextToolDefaults,
            [d.tool]: {
              ...clonedPatchStyle,
              ...(clonedPatchStyle.fibLevels
                ? { fibLevels: clonedPatchStyle.fibLevels.map((l) => ({ ...l })) }
                : {}),
            },
          };
        }
        if (patch.visibleTimeframes && patch.visibleTimeframes.length > 0) {
          nextToolVisibility = {
            ...nextToolVisibility,
            [d.tool]: [...patch.visibleTimeframes],
          };
        }
        return updated;
      });
      if (!matched) return state;
      const undoStack = recordHistory
        ? [...state.undoStack.slice(-39), state.drawings]
        : state.undoStack;
      scheduleSaveDrawings(drawings, recordHistory);
      return {
        drawings,
        toolDefaultStyles: nextToolDefaults,
        toolDefaultVisibility: nextToolVisibility,
        undoStack,
        redoStack: recordHistory ? [] : state.redoStack,
      };
    }),

  updateDrawings: (ids, updater, recordHistory = false) =>
    set((state) => {
      if (ids.length === 0) return state;
      const idSet = new Set(ids);
      let matched = false;
      let nextToolDefaults = state.toolDefaultStyles;
      let nextToolVisibility = state.toolDefaultVisibility;
      const drawings = state.drawings.map((d) => {
        if (!idSet.has(d.id)) return d;
        matched = true;
        const patch = typeof updater === 'function' ? updater(d) : updater;
        const clonedPatchStyle = patch.style
          ? {
              ...patch.style,
              ...(patch.style.fibLevels
                ? { fibLevels: patch.style.fibLevels.map((l) => ({ ...l })) }
                : {}),
            }
          : undefined;
        const updated: DrawingObject = {
          ...d,
          ...patch,
          ...(clonedPatchStyle ? { style: clonedPatchStyle } : {}),
        };
        if (clonedPatchStyle) {
          nextToolDefaults = {
            ...nextToolDefaults,
            [d.tool]: {
              ...clonedPatchStyle,
              ...(clonedPatchStyle.fibLevels
                ? { fibLevels: clonedPatchStyle.fibLevels.map((l) => ({ ...l })) }
                : {}),
            },
          };
        }
        if (patch.visibleTimeframes && patch.visibleTimeframes.length > 0) {
          nextToolVisibility = {
            ...nextToolVisibility,
            [d.tool]: [...patch.visibleTimeframes],
          };
        }
        return updated;
      });
      if (!matched) return state;
      const undoStack = recordHistory
        ? [...state.undoStack.slice(-39), state.drawings]
        : state.undoStack;
      scheduleSaveDrawings(drawings, recordHistory);
      return {
        drawings,
        toolDefaultStyles: nextToolDefaults,
        toolDefaultVisibility: nextToolVisibility,
        undoStack,
        redoStack: recordHistory ? [] : state.redoStack,
      };
    }),

  pushDrawingUndoSnapshot: (snapshot) =>
    set((state) => ({
      undoStack: [...state.undoStack.slice(-39), snapshot],
      redoStack: [],
    })),

  deleteDrawing: (id) =>
    set((state) => {
      if (!state.drawings.some((d) => d.id === id)) return state;
      const undoStack = [...state.undoStack.slice(-39), state.drawings];
      const drawings = state.drawings.filter((d) => d.id !== id);
      const remainingSelected = state.selectedDrawingIds.filter((sid) => sid !== id);
      scheduleSaveDrawings(drawings, true);
      return {
        drawings,
        undoStack,
        redoStack: [],
        selectedDrawingIds: remainingSelected,
        selectedDrawingId:
          state.selectedDrawingId === id
            ? remainingSelected.length > 0
              ? remainingSelected[remainingSelected.length - 1]
              : null
            : state.selectedDrawingId,
        editingDrawingSettingsId:
          state.editingDrawingSettingsId === id ? null : state.editingDrawingSettingsId,
      };
    }),

  deleteDrawings: (ids) =>
    set((state) => {
      if (ids.length === 0) return state;
      const idSet = new Set(ids);
      const existingCount = state.drawings.filter((d) => idSet.has(d.id)).length;
      if (existingCount === 0) return state;
      const undoStack = [...state.undoStack.slice(-39), state.drawings];
      const drawings = state.drawings.filter((d) => !idSet.has(d.id));
      const remainingSelected = state.selectedDrawingIds.filter((sid) => !idSet.has(sid));
      scheduleSaveDrawings(drawings, true);
      return {
        drawings,
        undoStack,
        redoStack: [],
        selectedDrawingIds: remainingSelected,
        selectedDrawingId:
          remainingSelected.length > 0 ? remainingSelected[remainingSelected.length - 1] : null,
        editingDrawingSettingsId:
          state.editingDrawingSettingsId && idSet.has(state.editingDrawingSettingsId)
            ? null
            : state.editingDrawingSettingsId,
      };
    }),

  duplicateDrawing: (id, options) => {
    const cloned = get().duplicateDrawings([id], options);
    return cloned[0] ?? null;
  },

  duplicateDrawings: (ids, options) => {
    const state = get();
    const idSet = new Set(ids);
    const targets = state.drawings.filter((d) => idSet.has(d.id));
    if (targets.length === 0) return [];
    let maxZ = state.drawings.reduce((m, d) => Math.max(m, d.zIndex), 0);
    const applyOffset = options?.offset !== false;
    const now = Date.now();
    const clones: DrawingObject[] = targets.map((orig, idx) => {
      const spec = INSTRUMENTS[orig.symbol];
      const priceShift = applyOffset ? spec.pipSize * 4 : 0;
      maxZ += 1;
      return {
        ...orig,
        id: `drw_${now}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        name: `${orig.name} (Copy)`,
        sessionId: state.activeSessionId,
        points: orig.points.map((p) => ({
          time: p.time,
          price: Number((p.price + priceShift).toFixed(spec.decimals)),
        })),
        style: {
          ...orig.style,
          fibLevels: orig.style.fibLevels?.map((lv) => ({ ...lv })),
        },
        positionMeta: orig.positionMeta
          ? {
              ...orig.positionMeta,
              stopPrice: Number((orig.positionMeta.stopPrice + priceShift).toFixed(spec.decimals)),
              targetPrice: Number((orig.positionMeta.targetPrice + priceShift).toFixed(spec.decimals)),
            }
          : undefined,
        zIndex: maxZ,
        createdAt: now + idx,
      };
    });
    const undoStack = [...state.undoStack.slice(-39), state.drawings];
    const drawings = [...state.drawings, ...clones];
    const cloneIds = clones.map((c) => c.id);
    scheduleSaveDrawings(drawings, true);
    set({
      drawings,
      undoStack,
      redoStack: [],
      selectedDrawingIds: cloneIds,
      selectedDrawingId: cloneIds[cloneIds.length - 1] ?? null,
    });
    return cloneIds;
  },

  setEditingDrawingSettingsId: (editingDrawingSettingsId) => set({ editingDrawingSettingsId }),

  bringDrawingToFront: (id) =>
    set((state) => {
      if (!state.drawings.some((d) => d.id === id)) return state;
      const maxZ = state.drawings.reduce((m, d) => Math.max(m, d.zIndex), 0);
      const drawings = state.drawings.map((d) => (d.id === id ? { ...d, zIndex: maxZ + 1 } : d));
      scheduleSaveDrawings(drawings, true);
      return { drawings };
    }),

  sendDrawingToBack: (id) =>
    set((state) => {
      if (!state.drawings.some((d) => d.id === id)) return state;
      const minZ = state.drawings.reduce((m, d) => Math.min(m, d.zIndex), 0);
      const drawings = state.drawings.map((d) => (d.id === id ? { ...d, zIndex: minZ - 1 } : d));
      scheduleSaveDrawings(drawings, true);
      return { drawings };
    }),

  reorderDrawing: (id, direction) =>
    set((state) => {
      const sorted = [...state.drawings].sort((a, b) => a.zIndex - b.zIndex);
      const idx = sorted.findIndex((d) => d.id === id);
      if (idx < 0) return state;
      const swapIdx = direction === 'up' ? idx + 1 : idx - 1;
      if (swapIdx < 0 || swapIdx >= sorted.length) return state;
      // Swap positions and normalize zIndex when adjacent drawings share the same zIndex
      if (sorted[idx].zIndex === sorted[swapIdx].zIndex) {
        const tmp = sorted[idx];
        sorted[idx] = sorted[swapIdx];
        sorted[swapIdx] = tmp;
        for (let i = 0; i < sorted.length; i++) {
          sorted[i] = { ...sorted[i], zIndex: i };
        }
      } else {
        const tempZ = sorted[idx].zIndex;
        sorted[idx] = { ...sorted[idx], zIndex: sorted[swapIdx].zIndex };
        sorted[swapIdx] = { ...sorted[swapIdx], zIndex: tempZ };
      }
      scheduleSaveDrawings(sorted, true);
      return { drawings: sorted };
    }),

  selectDrawing: (selectedDrawingId) =>
    set({
      selectedDrawingId,
      selectedDrawingIds: selectedDrawingId ? [selectedDrawingId] : [],
    }),

  selectDrawings: (ids) => {
    const unique = Array.from(new Set(ids));
    set({
      selectedDrawingIds: unique,
      selectedDrawingId: unique.length > 0 ? unique[unique.length - 1] : null,
    });
  },

  toggleDrawingSelection: (id) =>
    set((state) => {
      const exists = state.selectedDrawingIds.includes(id);
      const next = exists
        ? state.selectedDrawingIds.filter((sid) => sid !== id)
        : [...state.selectedDrawingIds, id];
      return {
        selectedDrawingIds: next,
        selectedDrawingId: next.length > 0 ? next[next.length - 1] : null,
      };
    }),

  removeAllDrawings: (symbolOnly) =>
    set((state) => {
      const drawings = symbolOnly
        ? state.drawings.filter(
            (d) => !(d.symbol === symbolOnly && (!d.sessionId || d.sessionId === state.activeSessionId))
          )
        : state.drawings.filter((d) => d.sessionId && d.sessionId !== state.activeSessionId);
      if (drawings.length === state.drawings.length) return state;
      const undoStack = [...state.undoStack.slice(-39), state.drawings];
      scheduleSaveDrawings(drawings, true);
      return {
        drawings,
        undoStack,
        redoStack: [],
        selectedDrawingId: null,
        selectedDrawingIds: [],
        editingDrawingSettingsId: null,
      };
    }),

  undo: () =>
    set((state) => {
      if (state.undoStack.length === 0) return state;
      const prev = state.undoStack[state.undoStack.length - 1];
      const undoStack = state.undoStack.slice(0, -1);
      const redoStack = [...state.redoStack.slice(-39), state.drawings];
      const keepEditId =
        state.editingDrawingSettingsId && prev.some((d) => d.id === state.editingDrawingSettingsId)
          ? state.editingDrawingSettingsId
          : null;
      scheduleSaveDrawings(prev, true);
      return {
        drawings: prev,
        undoStack,
        redoStack,
        selectedDrawingId: null,
        selectedDrawingIds: [],
        editingDrawingSettingsId: keepEditId,
      };
    }),

  redo: () =>
    set((state) => {
      if (state.redoStack.length === 0) return state;
      const next = state.redoStack[state.redoStack.length - 1];
      const redoStack = state.redoStack.slice(0, -1);
      const undoStack = [...state.undoStack.slice(-39), state.drawings];
      const keepEditId =
        state.editingDrawingSettingsId && next.some((d) => d.id === state.editingDrawingSettingsId)
          ? state.editingDrawingSettingsId
          : null;
      scheduleSaveDrawings(next, true);
      return {
        drawings: next,
        undoStack,
        redoStack,
        selectedDrawingId: null,
        selectedDrawingIds: [],
        editingDrawingSettingsId: keepEditId,
      };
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

  setToolDefaults: (tool, style, visibleTimeframes) =>
    set((state) => {
      const nextStyles = { ...state.toolDefaultStyles };
      if (style) {
        nextStyles[tool] = {
          ...style,
          ...(style.fibLevels ? { fibLevels: style.fibLevels.map((l) => ({ ...l })) } : {}),
        };
      } else {
        delete nextStyles[tool];
      }
      const nextVis = { ...state.toolDefaultVisibility };
      if (visibleTimeframes !== undefined) {
        if (visibleTimeframes.length > 0) nextVis[tool] = [...visibleTimeframes];
        else delete nextVis[tool];
      }
      return {
        toolDefaultStyles: nextStyles,
        toolDefaultVisibility: nextVis,
      };
    }),

  // --- BAR REPLAY ENGINE (FORWARD-ONLY, REAL SQLITE 1M EXECUTION) ---
  toggleReplayMode: () => {
    const state = get();
    replayOpSeq++;
    if (state.replayActive) {
      set((s) => ({
        replayActive: false,
        replayPickingBar: false,
        replayPlaying: false,
        replayTimestamp: null,
        replayStartTs: null,
        replayBarCount: 0,
        replayStepEvent: null,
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
      const tfSec = TIMEFRAME_SECONDS[activePane.timeframe];
      let startTs: number;
      if (prov === 'real' && ds && ds.minTs != null && ds.maxTs != null) {
        // Start ~45 bars back on the active timeframe (right on screen, never teleporting 7d off-chart)
        const rawBack = Math.max(ds.minTs + tfSec * 20, ds.maxTs - tfSec * 45);
        const alignedBucket = getUtcBucketStart(rawBack, activePane.timeframe, activePane.symbol);
        startTs = Math.min(
          ds.maxTs,
          getCandleCloseTs(alignedBucket, activePane.timeframe, activePane.symbol)
        );
        prefetchExecDaysAhead(activePane.symbol, startTs, 2);
      } else {
        const custom = state.customDatasets[activePane.symbol];
        const visible = getImportedChartCandles(activePane.symbol, activePane.timeframe, null, custom);
        const defaultIdx = Math.max(0, visible.length - 45);
        const bounds = getDatasetTimeBounds(activePane.symbol, custom);
        const rawTs = visible[defaultIdx]?.time ?? bounds.maxTime - tfSec * 45;
        const snapped = snapTimestampToAvailableData(activePane.symbol, rawTs, custom);
        startTs = Math.min(
          bounds.maxTime,
          getCandleCloseTs(
            getUtcBucketStart(snapped, activePane.timeframe, activePane.symbol),
            activePane.timeframe,
            activePane.symbol
          )
        );
      }

      set((s) => ({
        replayActive: true,
        replayPickingBar: true,
        replayPlaying: false,
        replayTimestamp: startTs,
        replayStartTs: startTs,
        replayBarCount: 0,
        replayStepEvent: null,
        replayJumpSeq: s.replayJumpSeq + 1,
        replayDatePickerOpen: false,
        viewingRunId: null,
      }));
      state.showToast('Bar Replay active — pan/zoom freely & click any candle to cut, or press Play');
    }
  },

  openGoToDate: () => {
    const state = get();
    if (state.blindMode && !state.blindRevealed) {
      state.showToast('Date picker is hidden during Blind Mode — click Reveal first');
      return;
    }
    const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
    const prov = state.getProvenance(activePane.symbol);
    if (prov === 'none') {
      set({ activeModal: 'data_manager' });
      return;
    }
    set({
      activeModal: 'go_to_date',
      replayPickingBar: false,
      replayPlaying: false,
      replayDatePickerOpen: false,
    });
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

  startReplayAtTimestamp: async (timestamp, options) => {
    const myOp = ++replayOpSeq;
    const state = get();
    const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
    const prov = state.getProvenance(activePane.symbol);
    const custom = state.customDatasets[activePane.symbol];
    const bounds = getDatasetTimeBounds(activePane.symbol, custom);

    // Pause playback immediately so no queued tick races against the jump
    if (state.replayPlaying || state.replayPickingBar) {
      set({ replayPlaying: false, replayPickingBar: false });
    }

    // When clicking a candle on chart, align to the exact closing minute of that candle
    // so the chosen candle stays 100% intact instead of collapsing to its first 1m bar.
    const rawTarget = options?.alignToCandleEnd
      ? getCandleCloseTs(
          getUtcBucketStart(Math.floor(timestamp), activePane.timeframe, activePane.symbol),
          activePane.timeframe,
          activePane.symbol
        )
      : Math.floor(timestamp);
    const clamped = Math.max(bounds.minTime, Math.min(bounds.maxTime, rawTarget));

    let snapped = clamped;
    let snappedBar: Candle | null = null;
    if (prov === 'real') {
      const probeLookback = Math.max(3600, TIMEFRAME_SECONDS[activePane.timeframe]);
      const probe = await fetchExecBarsBuffered(
        activePane.symbol,
        clamped - probeLookback,
        clamped,
        activePane.timeframe
      );
      if (myOp !== replayOpSeq) return;
      if (probe.length > 0) {
        snappedBar = probe[probe.length - 1];
        snapped = snappedBar.time;
      } else {
        const nextOpen = await fetchNextBarTs(activePane.symbol, clamped, activePane.timeframe);
        if (myOp !== replayOpSeq) return;
        if (nextOpen != null) {
          snapped = computePostGapTargetTs(
            nextOpen,
            state.replayStepSize,
            activePane.timeframe,
            bounds.maxTime,
            activePane.symbol
          );
          const afterBars = await fetchExecBarsBuffered(
            activePane.symbol,
            nextOpen - 60,
            snapped,
            activePane.timeframe
          );
          if (myOp !== replayOpSeq) return;
          if (afterBars.length > 0) {
            snappedBar = afterBars[afterBars.length - 1];
            snapped = snappedBar.time;
          } else {
            snapped = nextOpen;
          }
          if (Math.abs(snapped - clamped) > 3600) {
            get().showToast(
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
        get().showToast(
          `Market closed at chosen time — snapped to ${new Date(snapped * 1000)
            .toISOString()
            .slice(0, 16)
            .replace('T', ' ')} UTC`
        );
      }
    }

    if (myOp !== replayOpSeq) return;

    const contextHours = options?.contextHours ?? 24;

    set((s) => ({
      replayActive: true,
      replayPickingBar: false,
      replayPlaying: false,
      replayTimestamp: snapped,
      replayStartTs: snapped,
      replayBarCount: 0,
      replayStepEvent: null,
      replayContextHours: contextHours,
      replayJumpSeq: s.replayJumpSeq + 1,
      replayDatePickerOpen: false,
      activeModal: s.activeModal === 'go_to_date' ? null : s.activeModal,
      activePrices: snappedBar
        ? {
            ...s.activePrices,
            [activePane.symbol]: {
              price: snappedBar.close,
              time: snappedBar.time,
              prevClose: s.activePrices[activePane.symbol]?.prevClose ?? snappedBar.open,
            },
          }
        : s.activePrices,
    }));
  },

  stepReplayForward: async () => {
    if (stepInFlight) return;
    const state = get();
    if (!state.replayActive || state.replayTimestamp == null) return;

    const myOp = replayOpSeq;
    const startJumpSeq = state.replayJumpSeq;
    stepInFlight = true;
    try {
      const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
      const custom = state.customDatasets[activePane.symbol];
      const prov = state.getProvenance(activePane.symbol);
      const bounds = getDatasetTimeBounds(activePane.symbol, custom);
      const maxTime = bounds.maxTime;
      const prevTs = state.replayTimestamp;

      let nextTs = computeNextReplayTargetTs(
        prevTs,
        state.replayStepSize,
        activePane.timeframe,
        maxTime,
        activePane.symbol
      );
      const stepSec = getStepSeconds(state.replayStepSize, activePane.timeframe);

      if (nextTs <= prevTs) {
        set({ replayPlaying: false });
        return;
      }

      const stepTf: Timeframe =
        state.replayStepSize === 'chart' ? activePane.timeframe : state.replayStepSize;
      // Pick the finest TF across the step size & all panes displaying this symbol so multi-pane & TF switches stay exact
      const visibleCount =
        state.layoutMode === '1'
          ? 1
          : state.layoutMode === '2h' || state.layoutMode === '2v'
          ? 2
          : state.layoutMode === '3'
          ? 3
          : 4;
      let preferredTf: Timeframe = stepTf;
      for (const p of state.panes.slice(0, visibleCount)) {
        if (p.symbol === activePane.symbol && TIMEFRAME_SECONDS[p.timeframe] < TIMEFRAME_SECONDS[preferredTf]) {
          preferredTf = p.timeframe;
        }
      }

      // Skip weekend / closed-market gaps cleanly so Step Forward never stalls
      let activeExecBars: Candle[] = [];
      let jumpedGap = false;
      if (prov === 'real') {
        activeExecBars = await fetchExecBarsBuffered(activePane.symbol, prevTs, nextTs, preferredTf);
        if (myOp !== replayOpSeq) return;

        if (activeExecBars.length === 0 && nextTs < maxTime) {
          const nextOpen = await fetchNextBarTs(activePane.symbol, prevTs, preferredTf);
          if (myOp !== replayOpSeq) return;
          if (nextOpen != null && nextOpen > prevTs) {
            nextTs = computePostGapTargetTs(
              nextOpen,
              state.replayStepSize,
              activePane.timeframe,
              maxTime,
              activePane.symbol
            );
            activeExecBars = await fetchExecBarsBuffered(activePane.symbol, prevTs, nextTs, preferredTf);
            if (myOp !== replayOpSeq) return;
            jumpedGap = nextTs - prevTs > stepSec * 2;
          } else {
            // Reached end of available real data
            set({ replayPlaying: false });
            get().showToast('Reached end of synced historical data');
            return;
          }
        } else if (activeExecBars.length === 0 && nextTs >= maxTime) {
          set({ replayPlaying: false });
          get().showToast('Reached end of synced historical data');
          return;
        }
        prefetchExecDaysAhead(activePane.symbol, nextTs, 2);
      } else {
        activeExecBars = getImportedReplayExecutionBars(prevTs, nextTs, custom);
        if (activeExecBars.length === 0 && custom && custom.length > 0 && nextTs < maxTime) {
          const nextBar = custom.find((d) => d.time > prevTs);
          if (nextBar) {
            nextTs = computePostGapTargetTs(
              nextBar.time,
              state.replayStepSize,
              activePane.timeframe,
              maxTime,
              activePane.symbol
            );
            activeExecBars = getImportedReplayExecutionBars(prevTs, nextTs, custom);
            jumpedGap = nextTs - prevTs > stepSec * 2;
          }
        }
      }

      // Re-read freshest store state and abort cleanly if user exited/jumped/switched during await
      const fresh = get();
      if (
        myOp !== replayOpSeq ||
        !fresh.replayActive ||
        fresh.replayJumpSeq !== startJumpSeq ||
        fresh.replayTimestamp !== prevTs
      ) {
        return;
      }

      const activeSymbols = Array.from(
        new Set<SymbolId>([
          ...fresh.positions.map((p) => p.symbol),
          ...fresh.pendingOrders.map((o) => o.symbol),
        ])
      );

      let pendingOrders = fresh.pendingOrders;
      let positions = fresh.positions;
      let closedTrades = fresh.closedTrades;
      let orderHistory = fresh.orderHistory;
      let balance = fresh.balance;
      let anySlModified = false;
      const allNewlyClosed: ClosedTrade[] = [];
      const protection = getProtectionRulesFromPrefs(fresh.orderPanelPrefs);

      // Fetch execution bars for all symbols with open orders/positions in parallel
      const execBarsBySym = await Promise.all(
        activeSymbols.map(async (sym) => {
          const symProv = fresh.getProvenance(sym);
          if (sym === activePane.symbol && activeExecBars.length > 0) {
            return { sym, execBars: activeExecBars };
          }
          if (symProv === 'real') {
            return { sym, execBars: await fetchExecBarsBuffered(sym, prevTs, nextTs) };
          }
          return { sym, execBars: getImportedReplayExecutionBars(prevTs, nextTs, fresh.customDatasets[sym]) };
        })
      );
      if (myOp !== replayOpSeq) return;

      for (const { sym, execBars } of execBarsBySym) {
        const friction = fresh.frictions[sym];
        for (let i = 0; i < execBars.length; i++) {
          const res = processBarForBroker({
            symbol: sym,
            bar: execBars[i],
            pendingOrders,
            positions,
            friction,
            protection,
          });
          pendingOrders = res.pendingOrders;
          positions = res.positions;
          if (res.slModifications.length > 0) anySlModified = true;
          const evs = brokerEventsFromResult(res);
          if (evs.length > 0) {
            orderHistory = [...evs, ...orderHistory].slice(0, MAX_ORDER_HISTORY);
          }
          if (res.newlyClosed.length > 0) {
            allNewlyClosed.push(...res.newlyClosed);
            closedTrades = [...res.newlyClosed, ...closedTrades];
            for (const ct of res.newlyClosed) {
              balance = Number((balance + ct.pnlUsd).toFixed(2));
            }
          }
        }
      }

      // Final stale check before committing
      const latest = get();
      if (
        myOp !== replayOpSeq ||
        !latest.replayActive ||
        latest.replayJumpSeq !== startJumpSeq ||
        latest.replayTimestamp !== prevTs
      ) {
        return;
      }

      const lastActiveBar = activeExecBars[activeExecBars.length - 1];
      const nextPrices = lastActiveBar
        ? {
            ...latest.activePrices,
            [activePane.symbol]: {
              price: lastActiveBar.close,
              time: lastActiveBar.time,
              prevClose: latest.activePrices[activePane.symbol]?.prevClose ?? lastActiveBar.open,
            },
          }
        : latest.activePrices;

      const stepEvent: ReplayStepEvent | null =
        activeExecBars.length > 0
          ? {
              seq: ++replayStepSeq,
              symbol: activePane.symbol,
              bars: activeExecBars,
              asOf: nextTs,
            }
          : null;

      set((s) => ({
        replayTimestamp: nextTs,
        replayBarCount: s.replayBarCount + 1,
        replayPlaying: nextTs >= maxTime ? false : s.replayPlaying,
        replayStepEvent: stepEvent ?? s.replayStepEvent,
        // If no incremental bars were produced in real mode, bump replayJumpSeq so the chart still reloads at nextTs cleanly
        ...(prov === 'real' && !stepEvent ? { replayJumpSeq: s.replayJumpSeq + 1 } : {}),
        pendingOrders,
        positions,
        closedTrades,
        orderHistory,
        balance,
        activePrices: nextPrices,
      }));
      if (orderHistory !== fresh.orderHistory) {
        saveOrderHistoryToStorage(orderHistory);
      }

      if (allNewlyClosed.length > 0) {
        const first = allNewlyClosed[0];
        const reasonTag = first.exitReason === 'tp' ? 'TP hit' : first.exitReason === 'sl' ? 'SL hit' : 'Closed';
        const sign = first.pnlUsd >= 0 ? '+' : '';
        get().showToast(`${reasonTag}: ${sign}$${first.pnlUsd.toFixed(2)} (${sign}${first.rMultiple}R)`);
        persistBrokerState(get());
      } else if (
        anySlModified ||
        closedTrades.length !== latest.closedTrades.length ||
        positions.length !== latest.positions.length ||
        pendingOrders.length !== latest.pendingOrders.length
      ) {
        persistBrokerState(get());
      } else if (jumpedGap) {
        get().showToast('Skipped market closure gap');
      }
    } finally {
      stepInFlight = false;
    }
  },

  stepReplayBackward: async (bars = 1) => {
    const myOp = ++replayOpSeq;
    const state = get();
    if (!state.replayActive || state.replayTimestamp == null) return;

    const count = Math.max(1, Math.min(100, Math.floor(bars)));
    const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
    const custom = state.customDatasets[activePane.symbol];
    const prov = state.getProvenance(activePane.symbol);
    const bounds = getDatasetTimeBounds(activePane.symbol, custom);
    const prevTs = state.replayTimestamp;

    if (prevTs <= bounds.minTime) {
      set({ replayPlaying: false });
      state.showToast('Already at the start of available data');
      return;
    }

    if (state.replayPlaying || state.replayPickingBar) {
      set({ replayPlaying: false, replayPickingBar: false });
    }

    const stepTf: Timeframe =
      state.replayStepSize === 'chart' ? activePane.timeframe : state.replayStepSize;
    const stepSec = getStepSeconds(state.replayStepSize, activePane.timeframe);
    const curBucketStart = getUtcBucketStart(prevTs, stepTf, activePane.symbol);
    // Align cleanly behind the current bar, stepping back `count` full bars
    const rawTarget = Math.max(
      bounds.minTime,
      Math.min(prevTs - stepSec * count, curBucketStart - stepSec * (count - 1) - 1)
    );

    let targetTs = rawTarget;
    let snappedBar: Candle | null = null;

    if (prov === 'real') {
      const lookbackWindow = Math.max(stepSec * (count + 4), 4 * 3600);
      const probe = await fetchExecBarsBuffered(
        activePane.symbol,
        Math.max(bounds.minTime, rawTarget - lookbackWindow),
        rawTarget,
        stepTf
      );
      if (myOp !== replayOpSeq) return;
      if (probe.length > 0) {
        snappedBar = probe[probe.length - 1];
        targetTs = snappedBar.time;
      } else {
        // Handle weekend/holiday gap behind targetTs by snapping via wider fetch window
        const wideProbe = await fetchExecBarsBuffered(
          activePane.symbol,
          Math.max(bounds.minTime, rawTarget - 4 * 86400),
          rawTarget,
          stepTf
        );
        if (myOp !== replayOpSeq) return;
        if (wideProbe.length > 0) {
          snappedBar = wideProbe[wideProbe.length - 1];
          targetTs = snappedBar.time;
        }
      }
    } else {
      targetTs = snapTimestampToAvailableData(activePane.symbol, rawTarget, custom);
      if (custom && custom.length > 0) {
        let lo = 0;
        let hi = custom.length - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >>> 1;
          if (custom[mid].time <= targetTs) {
            snappedBar = custom[mid];
            lo = mid + 1;
          } else {
            hi = mid - 1;
          }
        }
      }
    }

    if (myOp !== replayOpSeq) return;

    const fresh = get();
    if (!fresh.replayActive) return;

    const hasOpenOrLaterTrades =
      fresh.positions.some((p) => p.entryTime > targetTs) ||
      fresh.pendingOrders.some((o) => o.createdAt > targetTs);

    const backStepEvent: ReplayStepEvent = {
      seq: ++replayStepSeq,
      symbol: activePane.symbol,
      bars: snappedBar ? [snappedBar] : [],
      asOf: targetTs,
      direction: 'backward',
      stepTf,
    };

    set((s) => ({
      replayTimestamp: targetTs,
      replayPlaying: false,
      replayPickingBar: false,
      replayBarCount: Math.max(0, s.replayBarCount - count),
      replayStepEvent: backStepEvent,
      // Keep replayJumpSeq unchanged so ChartViewport trims in-place with ZERO blank/blink/re-fetch!
      activePrices: snappedBar
        ? {
            ...s.activePrices,
            [activePane.symbol]: {
              price: snappedBar.close,
              time: snappedBar.time,
              prevClose: s.activePrices[activePane.symbol]?.prevClose ?? snappedBar.open,
            },
          }
        : s.activePrices,
    }));

    if (hasOpenOrLaterTrades) {
      get().showToast(
        `Rewound ${count} bar${count === 1 ? '' : 's'} — note: existing paper orders/positions were kept`
      );
    } else if (count > 1) {
      get().showToast(`Rewound ${count} bars (${stepTf})`);
    }
  },

  restartReplayToStart: async () => {
    const state = get();
    if (!state.replayActive || state.replayStartTs == null) return;
    await get().startReplayAtTimestamp(state.replayStartTs, { contextHours: state.replayContextHours });
    get().showToast('Jumped back to replay start bar');
  },

  jumpReplayToNextSession: async () => {
    const myOp = ++replayOpSeq;
    const state = get();
    if (!state.replayActive || state.replayTimestamp == null) return;
    if (state.replayPlaying) set({ replayPlaying: false });

    const prevTs = state.replayTimestamp;
    const currentSession = getTradingSession(prevTs);
    const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
    const custom = state.customDatasets[activePane.symbol];
    const bounds = getDatasetTimeBounds(activePane.symbol, custom);
    let cursor = Math.floor(prevTs / 3600) * 3600 + 3600;
    const limit = Math.min(bounds.maxTime, prevTs + 96 * 3600);
    while (cursor <= limit && getTradingSession(cursor) === currentSession) {
      cursor += 3600;
    }
    if (cursor > bounds.maxTime) return;

    const prov = state.getProvenance(activePane.symbol);
    let target = cursor;
    if (prov === 'real') {
      const nextOpen = await fetchNextBarTs(activePane.symbol, cursor - 60);
      if (myOp !== replayOpSeq) return;
      if (nextOpen != null) {
        target = Math.min(
          bounds.maxTime,
          getCandleCloseTs(
            getUtcBucketStart(nextOpen, activePane.timeframe, activePane.symbol),
            activePane.timeframe,
            activePane.symbol
          )
        );
      }
    } else {
      const snapped = snapTimestampToAvailableData(activePane.symbol, cursor, custom);
      target = snapped > prevTs ? snapped : cursor;
    }

    // Evaluate any open positions / pending orders across the jumped session interval honestly
    const fresh = get();
    if (myOp !== replayOpSeq || !fresh.replayActive) return;

    const activeSymbols = new Set<SymbolId>([
      ...fresh.positions.map((p) => p.symbol),
      ...fresh.pendingOrders.map((o) => o.symbol),
    ]);

    let pendingOrders = fresh.pendingOrders;
    let positions = fresh.positions;
    let closedTrades = fresh.closedTrades;
    let orderHistory = fresh.orderHistory;
    let balance = fresh.balance;
    const allNewlyClosed: ClosedTrade[] = [];
    const protection = getProtectionRulesFromPrefs(fresh.orderPanelPrefs);

    for (const sym of activeSymbols) {
      const symProv = fresh.getProvenance(sym);
      const execBars =
        symProv === 'real'
          ? await fetchExecBarsBuffered(sym, prevTs, target)
          : getImportedReplayExecutionBars(prevTs, target, fresh.customDatasets[sym]);
      if (myOp !== replayOpSeq) return;

      const friction = fresh.frictions[sym];
      for (let i = 0; i < execBars.length; i++) {
        const res = processBarForBroker({
          symbol: sym,
          bar: execBars[i],
          pendingOrders,
          positions,
          friction,
          protection,
        });
        pendingOrders = res.pendingOrders;
        positions = res.positions;
        const evs = brokerEventsFromResult(res);
        if (evs.length > 0) {
          orderHistory = [...evs, ...orderHistory].slice(0, MAX_ORDER_HISTORY);
        }
        if (res.newlyClosed.length > 0) {
          allNewlyClosed.push(...res.newlyClosed);
          closedTrades = [...res.newlyClosed, ...closedTrades];
          for (const ct of res.newlyClosed) {
            balance = Number((balance + ct.pnlUsd).toFixed(2));
          }
        }
      }
    }

    if (myOp !== replayOpSeq) return;

    set((s) => ({
      replayTimestamp: target,
      replayPlaying: false,
      replayPickingBar: false,
      replayStepEvent: null,
      replayJumpSeq: s.replayJumpSeq + 1,
      pendingOrders,
      positions,
      closedTrades,
      orderHistory,
      balance,
    }));
    if (orderHistory !== fresh.orderHistory) {
      saveOrderHistoryToStorage(orderHistory);
    }

    if (allNewlyClosed.length > 0) {
      persistBrokerState(get());
    }
    if (!state.blindMode || state.blindRevealed) {
      get().showToast(`Jumped to ${getTradingSession(target)} Session`);
    }
  },

  jumpReplayToRandomDate: async (blind = false) => {
    const myOp = ++replayOpSeq;
    const state = get();
    const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];

    if (state.replayPlaying) set({ replayPlaying: false });

    // If blind random requested, choose randomly among available real (or demo/custom) symbols
    let targetSymbol = activePane.symbol;
    if (blind) {
      const realSyms = Object.keys(state.serverDatasets) as SymbolId[];
      const customSyms = Object.keys(state.customDatasets).filter(
        (k) => (state.customDatasets[k as SymbolId]?.length ?? 0) > 0
      ) as SymbolId[];
      const pool = realSyms.length > 0 ? realSyms : customSyms;
      if (pool.length === 0) {
        state.showToast('Sync real market data or import a CSV before starting Blind Replay');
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
      if (myOp !== replayOpSeq) return;
      if (nextOpen != null) {
        snapped = Math.min(
          bounds.maxTime,
          getCandleCloseTs(
            getUtcBucketStart(nextOpen, activePane.timeframe, targetSymbol),
            activePane.timeframe,
            targetSymbol
          )
        );
      }
      prefetchExecDaysAhead(targetSymbol, snapped, 2);
    } else {
      snapped = snapTimestampToAvailableData(targetSymbol, rawRand, custom);
    }

    if (myOp !== replayOpSeq) return;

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
      replayStepEvent: null,
      blindMode: blind ? true : s.blindMode,
      blindRevealed: false,
      replayedWindows: nextWindows,
      viewingRunId: null,
      replayJumpSeq: s.replayJumpSeq + 1,
    }));

    get().showToast(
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

    replayOpSeq++;
    const newSessionId = makeSessionId();
    const custom = state.customDatasets[activePane.symbol];
    const bounds = getDatasetTimeBounds(activePane.symbol, custom);
    const tfSec = TIMEFRAME_SECONDS[activePane.timeframe];
    const rawReset = Math.max(bounds.minTime + tfSec * 20, bounds.maxTime - tfSec * 45);
    const resetTs = Math.min(
      bounds.maxTime,
      getCandleCloseTs(
        getUtcBucketStart(rawReset, activePane.timeframe, activePane.symbol),
        activePane.timeframe,
        activePane.symbol
      )
    );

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
      replayStepEvent: null,
      replayJumpSeq: s.replayJumpSeq + 1,
      balance: s.startingBalance,
      positions: [],
      pendingOrders: [],
      closedTrades: [],
      selectedDrawingId: null,
      selectedDrawingIds: [],
      editingDrawingSettingsId: null,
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
    replayOpSeq++;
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
      replayStepEvent: null,
      replayTimestamp: trade.exitTime,
      replayJumpSeq: s.replayJumpSeq + 1,
    }));
    state.showToast(
      `Jumped to ${trade.side.toUpperCase()} trade (${trade.rMultiple >= 0 ? '+' : ''}${trade.rMultiple}R)`
    );
  },

  // --- PAPER BROKER & CHECKLIST ---
  setStartingBalance: (startingBalance) => {
    if (!Number.isFinite(startingBalance)) return;
    const clean = Math.max(100, startingBalance);
    set((state) => ({
      startingBalance: clean,
      balance: state.closedTrades.length === 0 ? clean : state.balance,
    }));
    persistBrokerState(get());
  },

  updateFriction: (symbol, patch) =>
    set((state) => {
      const cur = state.frictions[symbol];
      const nextSpread =
        patch.spreadPips !== undefined && Number.isFinite(patch.spreadPips) && patch.spreadPips >= 0
          ? patch.spreadPips
          : cur.spreadPips;
      const nextComm =
        patch.commissionPerLot !== undefined &&
        Number.isFinite(patch.commissionPerLot) &&
        patch.commissionPerLot >= 0
          ? patch.commissionPerLot
          : cur.commissionPerLot;
      const nextSlip =
        patch.slippagePips !== undefined &&
        Number.isFinite(patch.slippagePips) &&
        patch.slippagePips >= 0
          ? patch.slippagePips
          : cur.slippagePips;
      return {
        frictions: {
          ...state.frictions,
          [symbol]: {
            spreadPips: nextSpread,
            commissionPerLot: nextComm,
            slippagePips: nextSlip,
          },
        },
      };
    }),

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
    const entryPrice =
      params.type === 'market'
        ? latest.price
        : params.entryPrice != null && Number.isFinite(params.entryPrice) && params.entryPrice > 0
        ? params.entryPrice
        : latest.price;
    const stopLoss = params.stopLoss != null && Number.isFinite(params.stopLoss) && params.stopLoss > 0 ? params.stopLoss : null;
    const takeProfit = params.takeProfit != null && Number.isFinite(params.takeProfit) && params.takeProfit > 0 ? params.takeProfit : null;

    let lots = params.lots != null && Number.isFinite(params.lots) && params.lots > 0 ? params.lots : undefined;
    if (!lots) {
      if (stopLoss != null && params.riskValue != null && Number.isFinite(params.riskValue)) {
        lots = calculatePositionSize({
          symbol: params.symbol,
          accountBalance: Math.max(100, state.balance),
          riskMode: params.riskMode || 'percent',
          riskValue: params.riskValue,
          entryPrice,
          stopLossPrice: stopLoss,
        }).lots;
      } else {
        lots = INSTRUMENTS[params.symbol].minLot * 10;
      }
    }
    lots = Math.min(1000, Math.max(INSTRUMENTS[params.symbol].minLot, lots));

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
        stopLoss,
        takeProfit,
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

      const placedEvent = makeOrderHistoryEvent({
        timestamp: pos.entryTime,
        kind: 'order_placed',
        symbol: pos.symbol,
        side: pos.side,
        orderType: 'market',
        lots: pos.lots,
        price: pos.entryPrice,
        entryPrice: pos.entryPrice,
        stopLoss: pos.stopLoss,
        takeProfit: pos.takeProfit,
        source: params.source || params.tag || 'Market Order',
        note: `Market ${pos.side.toUpperCase()} filled @ ${pos.entryPrice}`,
      });

      set((s) => ({
        positions: [pos, ...s.positions],
        orderHistory: [placedEvent, ...s.orderHistory].slice(0, MAX_ORDER_HISTORY),
        bottomDrawerOpen: true,
        bottomDrawerTab: 'positions',
      }));
      persistBrokerState(get());
      saveOrderHistoryToStorage(get().orderHistory);
      const symLabel = state.blindMode && !state.blindRevealed ? 'HIDDEN' : params.symbol;
      state.showToast(`${params.side.toUpperCase()} ${lots} lots ${symLabel} @ ${pos.entryPrice}`);
    } else {
      const ord = createPendingOrder({
        symbol: params.symbol,
        side: params.side,
        type: params.type,
        entryPrice,
        stopLoss,
        takeProfit,
        lots,
        time: latest.time,
        timeframe: params.timeframe,
        tag: params.tag,
      });
      const placedEvent = makeOrderHistoryEvent({
        timestamp: ord.createdAt,
        kind: 'order_placed',
        symbol: ord.symbol,
        side: ord.side,
        orderType: ord.type,
        lots: ord.lots,
        price: ord.entryPrice,
        entryPrice: ord.entryPrice,
        stopLoss: ord.stopLoss,
        takeProfit: ord.takeProfit,
        source: params.source || params.tag || 'Pending Order',
        note: `${ord.side.toUpperCase()} ${ord.type.toUpperCase()} placed @ ${ord.entryPrice}`,
      });
      set((s) => ({
        pendingOrders: [ord, ...s.pendingOrders],
        orderHistory: [placedEvent, ...s.orderHistory].slice(0, MAX_ORDER_HISTORY),
        bottomDrawerOpen: true,
        bottomDrawerTab: 'positions',
      }));
      persistBrokerState(get());
      saveOrderHistoryToStorage(get().orderHistory);
      state.showToast(`${params.side.toUpperCase()} ${params.type.toUpperCase()} placed @ ${entryPrice}`);
    }
  },

  clearOrderHistory: () => {
    set({ orderHistory: [] });
    saveOrderHistoryToStorage([]);
    get().showToast('Order & SL/TP history cleared');
  },

  openChartSettingsTab: (tab) => set({ activeModal: 'settings', settingsInitialTab: tab }),
  openIndicatorSettings: (type) =>
    set({ activeModal: 'indicators', indicatorModalInitialType: type }),

  modifyPositionLevels: (positionId, patch) => {
    const prevPos = get().positions.find((p) => p.id === positionId);
    if (!prevPos) return;
    const nextSl = patch.stopLoss !== undefined ? patch.stopLoss : prevPos.stopLoss;
    const nextTp = patch.takeProfit !== undefined ? patch.takeProfit : prevPos.takeProfit;
    const changed = nextSl !== prevPos.stopLoss || nextTp !== prevPos.takeProfit;
    const latest = getLatestPriceForSymbol(get(), prevPos.symbol);
    const modEvent = changed
      ? makeOrderHistoryEvent({
          timestamp: latest.time,
          kind: 'sl_tp_modified',
          symbol: prevPos.symbol,
          side: prevPos.side,
          orderType: 'market',
          lots: prevPos.lots,
          price: latest.price,
          entryPrice: prevPos.entryPrice,
          stopLoss: nextSl,
          takeProfit: nextTp,
          source: 'Chart / Panel',
          note: 'SL/TP updated',
        })
      : null;

    set((state) => ({
      positions: state.positions.map((p) => (p.id === positionId ? { ...p, ...patch } : p)),
      ...(modEvent
        ? { orderHistory: [modEvent, ...state.orderHistory].slice(0, MAX_ORDER_HISTORY) }
        : {}),
    }));
    persistBrokerState(get());
    if (modEvent) saveOrderHistoryToStorage(get().orderHistory);
  },

  movePositionToBreakeven: (positionId) => {
    const prevPos = get().positions.find((p) => p.id === positionId);
    if (!prevPos) return;
    const latest = getLatestPriceForSymbol(get(), prevPos.symbol);
    const beEvent = makeOrderHistoryEvent({
      timestamp: latest.time,
      kind: 'breakeven_triggered',
      symbol: prevPos.symbol,
      side: prevPos.side,
      orderType: 'market',
      lots: prevPos.lots,
      price: latest.price,
      entryPrice: prevPos.entryPrice,
      stopLoss: prevPos.entryPrice,
      takeProfit: prevPos.takeProfit,
      source: 'Manual BE',
      note: `SL moved to breakeven (${prevPos.entryPrice})`,
    });
    set((state) => ({
      positions: state.positions.map((p) =>
        p.id === positionId ? { ...p, stopLoss: p.entryPrice } : p
      ),
      orderHistory: [beEvent, ...state.orderHistory].slice(0, MAX_ORDER_HISTORY),
    }));
    persistBrokerState(get());
    saveOrderHistoryToStorage(get().orderHistory);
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

    const closeEvent = makeOrderHistoryEvent({
      timestamp: closedTrade.exitTime,
      kind: remainingPosition ? 'partial_close' : 'position_closed',
      symbol: closedTrade.symbol,
      side: closedTrade.side,
      orderType: 'market',
      lots: closedTrade.lots,
      price: closedTrade.exitPrice,
      entryPrice: closedTrade.entryPrice,
      stopLoss: pos.stopLoss,
      takeProfit: pos.takeProfit,
      pnlUsd: closedTrade.pnlUsd,
      pnlPips: closedTrade.pnlPips,
      rMultiple: closedTrade.rMultiple,
      source: remainingPosition ? 'Partial Close' : 'Manual Close',
    });

    set((s) => ({
      positions: remainingPosition
        ? s.positions.map((p) => (p.id === positionId ? remainingPosition : p))
        : s.positions.filter((p) => p.id !== positionId),
      closedTrades: [closedTrade, ...s.closedTrades],
      orderHistory: [closeEvent, ...s.orderHistory].slice(0, MAX_ORDER_HISTORY),
      balance: Number((s.balance + closedTrade.pnlUsd).toFixed(2)),
    }));
    persistBrokerState(get());
    saveOrderHistoryToStorage(get().orderHistory);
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
    if (state.positions.length === 0 && state.pendingOrders.length === 0) return;

    const closedBatch: ClosedTrade[] = [];
    const newEvents: OrderHistoryEvent[] = [];
    let deltaUsd = 0;

    for (const pos of state.positions) {
      const latest = getLatestPriceForSymbol(state, pos.symbol);
      const { closedTrade } = closePositionPartialOrFull({
        position: pos,
        exitMidPrice: latest.price,
        exitTime: latest.time,
        fraction: 1,
        reason: 'manual',
        friction: state.frictions[pos.symbol],
      });
      if (pos.hasEntryScreenshot) {
        void persistence.loadScreenshotBlob(pos.id, 'entry').then((blob) => {
          if (blob) void persistence.saveScreenshotBlob(closedTrade.id, 'entry', blob);
        });
      }
      closedBatch.push(closedTrade);
      deltaUsd += closedTrade.pnlUsd;
      newEvents.push(
        makeOrderHistoryEvent({
          timestamp: closedTrade.exitTime,
          kind: 'position_closed',
          symbol: closedTrade.symbol,
          side: closedTrade.side,
          orderType: 'market',
          lots: closedTrade.lots,
          price: closedTrade.exitPrice,
          entryPrice: closedTrade.entryPrice,
          stopLoss: pos.stopLoss,
          takeProfit: pos.takeProfit,
          pnlUsd: closedTrade.pnlUsd,
          pnlPips: closedTrade.pnlPips,
          rMultiple: closedTrade.rMultiple,
          source: 'Flatten All',
        })
      );
    }

    for (const ord of state.pendingOrders) {
      const latest = getLatestPriceForSymbol(state, ord.symbol);
      newEvents.push(
        makeOrderHistoryEvent({
          timestamp: latest.time,
          kind: 'order_cancelled',
          symbol: ord.symbol,
          side: ord.side,
          orderType: ord.type,
          lots: ord.lots,
          price: ord.entryPrice,
          entryPrice: ord.entryPrice,
          stopLoss: ord.stopLoss,
          takeProfit: ord.takeProfit,
          source: 'Flatten All',
          note: `${ord.side.toUpperCase()} ${ord.type.toUpperCase()} cancelled`,
        })
      );
    }

    set((s) => ({
      positions: [],
      pendingOrders: [],
      closedTrades: closedBatch.length > 0 ? [...closedBatch.reverse(), ...s.closedTrades] : s.closedTrades,
      orderHistory: newEvents.length > 0 ? [...newEvents.reverse(), ...s.orderHistory].slice(0, MAX_ORDER_HISTORY) : s.orderHistory,
      balance: Number((s.balance + deltaUsd).toFixed(2)),
    }));
    persistBrokerState(get());
    if (newEvents.length > 0) saveOrderHistoryToStorage(get().orderHistory);
    state.showToast('All positions flattened & pending orders canceled');
  },

  cancelPendingOrder: (orderId) => {
    const ord = get().pendingOrders.find((o) => o.id === orderId);
    const latest = ord ? getLatestPriceForSymbol(get(), ord.symbol) : null;
    const cancelEv =
      ord && latest
        ? makeOrderHistoryEvent({
            timestamp: latest.time,
            kind: 'order_cancelled',
            symbol: ord.symbol,
            side: ord.side,
            orderType: ord.type,
            lots: ord.lots,
            price: ord.entryPrice,
            entryPrice: ord.entryPrice,
            stopLoss: ord.stopLoss,
            takeProfit: ord.takeProfit,
            source: 'Cancelled',
            note: `${ord.side.toUpperCase()} ${ord.type.toUpperCase()} cancelled`,
          })
        : null;
    set((state) => ({
      pendingOrders: state.pendingOrders.filter((o) => o.id !== orderId),
      ...(cancelEv
        ? { orderHistory: [cancelEv, ...state.orderHistory].slice(0, MAX_ORDER_HISTORY) }
        : {}),
    }));
    persistBrokerState(get());
    if (cancelEv) saveOrderHistoryToStorage(get().orderHistory);
    get().showToast('Pending order canceled');
  },

  modifyPendingOrder: (orderId, patch) => {
    set((state) => ({
      pendingOrders: state.pendingOrders.map((o) => (o.id === orderId ? { ...o, ...patch } : o)),
    }));
    persistBrokerState(get());
  },

  setQuickOrderLots: (symbol, lots) => {
    if (!Number.isFinite(lots)) return;
    const spec = INSTRUMENTS[symbol];
    const clean = Math.max(spec.minLot, Math.min(1000, Number(lots.toFixed(2))));
    set((state) => ({
      quickOrderLotsBySymbol: { ...state.quickOrderLotsBySymbol, [symbol]: clean },
    }));
    saveQuickLotsToStorage(get().quickOrderLotsBySymbol);
  },

  setQuickOrderMode: (quickOrderMode) => {
    set((state) => ({
      quickOrderMode,
      orderPanelPrefs: {
        ...state.orderPanelPrefs,
        sizeMode:
          quickOrderMode === 'lots'
            ? 'lots'
            : state.orderPanelPrefs.sizeMode === 'risk_usd'
            ? 'risk_usd'
            : 'risk_pct',
      },
    }));
    saveOrderPrefsToStorage(get().orderPanelPrefs);
  },

  updateOrderPanelPrefs: (patch) => {
    set((state) => {
      const nextPrefs: OrderPanelPrefs = { ...state.orderPanelPrefs, ...patch };
      const nextQuickMode: 'lots' | 'risk' =
        patch.sizeMode !== undefined
          ? patch.sizeMode === 'lots'
            ? 'lots'
            : 'risk'
          : state.quickOrderMode;
      return {
        orderPanelPrefs: nextPrefs,
        quickOrderMode: nextQuickMode,
      };
    });
    saveOrderPrefsToStorage(get().orderPanelPrefs);
  },

  setFavoritesBarPos: (pos) => {
    set({ favoritesBarPos: pos });
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('quantreplay:favbar_pos:v1', JSON.stringify(pos));
      }
    } catch {
      // ignore storage errors
    }
  },

  openOrderTicketWithDraft: (draft) =>
    set({
      orderDraft: { ...draft, seq: ++orderDraftSeq },
      orderPanelOpen: true,
    }),

  refreshKnownProfiles: async () => {
    const { profiles } = await listAllAvailableProfiles();
    set({ knownProfiles: profiles });
  },

  switchProfile: async (rawUsername, options) => {
    const norm = normalizeUsername(rawUsername);
    if (!isValidUsername(norm)) {
      get().showToast('Username must be 2–24 chars (letters, numbers, - or _)', 'warning');
      return false;
    }

    const mySwitchOp = ++switchProfileOpSeq;
    replayOpSeq++;
    clearPendingProfileTimers();
    const prevState = get();
    // Flush previous profile before switching so zero edits are lost
    flushPendingDrawingsSave();
    if (prevState.activeProfileUsername && prevState.activeProfileUsername !== norm) {
      const prevSnap = buildUserProfileSnapshot(prevState, prevState.activeProfileUsername);
      saveProfileLocally(prevSnap);
      void syncProfileRemotely(prevSnap);
    }

    set({ profileSyncStatus: 'saving', profileSyncError: null });
    await awaitPendingProfileSync(norm);
    if (mySwitchOp !== switchProfileOpSeq) return false;

    const loaded = await loadFreshestProfile(norm);
    if (mySwitchOp !== switchProfileOpSeq) return false;

    if (loaded.profile) {
      suppressProfileAutoSync = true;
      try {
        set({
          ...profileToStorePatch(loaded.profile),
          profileSyncStatus: loaded.source === 'server' ? 'synced_server' : 'local',
          profileSyncError: null,
        });
      } finally {
        suppressProfileAutoSync = false;
      }
      setActiveUsername(norm);
      updateUrlUsername(norm);
      saveAlertsToStorage(loaded.profile.alerts);
      void get().refreshKnownProfiles();
      if (!options?.silent) {
        const srcLabel = loaded.source === 'server' ? ' from server' : '';
        get().showToast(`Switched to @${norm}${srcLabel}`, 'success');
      }
      return true;
    }

    // Create a new profile (either seeding current workspace or clean factory defaults)
    const displayName = options?.displayName?.trim() || norm;
    const avatarColor = getAvatarColor(norm);
    const seedFromCurrent =
      options?.seedFromCurrent ?? prevState.activeProfileUsername == null;

    let newProfile: UserProfileData;
    if (seedFromCurrent) {
      newProfile = {
        ...buildUserProfileSnapshot(get(), norm, displayName),
        avatarColor,
      };
    } else {
      const freshSession = makeSessionId();
      newProfile = {
        version: 2,
        username: norm,
        displayName,
        avatarColor,
        updatedAt: Date.now(),
        demoModeEnabled: false,
        layoutMode: '1',
        panes: INITIAL_PANES.map((p) => ({ ...p })),
        activePaneId: 'pane-1',
        syncSymbol: true,
        syncCrosshair: true,
        syncTime: true,
        syncDrawings: true,
        magnetMode: 'off',
        stayInDrawingMode: false,
        lockAllDrawings: false,
        hideDrawings: false,
        hideIndicators: false,
        hidePositions: false,
        showFavoritesBar: false,
        favoritesBarPos: { x: 64, y: 204 },
        rightSidebarOpen: true,
        rightSidebarTab: 'watchlist',
        bottomDrawerOpen: false,
        bottomDrawerTab: 'positions',
        bottomDrawerHeight: 290,
        orderPanelOpen: false,
        chartSettings: { ...DEFAULT_CHART_SETTINGS },
        chartTemplates: [],
        defaultChartTemplateId: null,
        favoriteTimeframes: ['1m', '5m', '15m', '30m', '1H', '4H', '1D'],
        favoriteChartTypes: ['candles', 'line'],
        favoriteTools: [...DEFAULT_FAVORITE_TOOLS],
        indicators: DEFAULT_INDICATORS.map((ind) => ({ ...ind })),
        quickOrderLotsBySymbol: { ...DEFAULT_QUICK_LOTS },
        quickOrderMode: 'lots',
        orderPanelPrefs: { ...DEFAULT_ORDER_PANEL_PREFS },
        frictions: { ...INITIAL_FRICTIONS },
        checklistItems: DEFAULT_CHECKLIST_ITEMS.map((c) => ({ ...c })),
        selectedChecklistIds: [],
        activeSessionId: freshSession,
        drawings: [],
        drawingTemplates: [...DEFAULT_DRAWING_TEMPLATES],
        alerts: [],
        replayActive: false,
        replayTimestamp: null,
        replayStartTs: null,
        replayBarCount: 0,
        replaySpeed: 2,
        replayStepSize: 'chart',
        blindMode: false,
        blindRevealed: false,
        replayedWindows: [],
        startingBalance: 10000,
        balance: 10000,
        positions: [],
        pendingOrders: [],
        closedTrades: [],
        orderHistory: [],
        savedRuns: [],
        strategies: BUILT_IN_STRATEGIES,
      };
    }

    suppressProfileAutoSync = true;
    try {
      set({
        ...profileToStorePatch(newProfile),
        profileSyncStatus: 'saving',
      });
    } finally {
      suppressProfileAutoSync = false;
    }

    setActiveUsername(norm);
    updateUrlUsername(norm);
    const savedLocally = saveProfileLocally(newProfile);
    saveAlertsToStorage(newProfile.alerts);

    const syncRes = await syncProfileRemotely(newProfile, { force: true });
    if (mySwitchOp !== switchProfileOpSeq) return false;
    set({
      profileSyncStatus: syncRes.status,
      profileSyncError:
        syncRes.message ??
        (!savedLocally ? 'Browser storage is full — export JSON backup' : null),
      profileLastSavedAt: newProfile.updatedAt,
    });
    void get().refreshKnownProfiles();

    if (!options?.silent) {
      if (syncRes.status === 'synced_server') {
        get().showToast(`Created @${norm} & synced to server`, 'success');
      } else if (syncRes.status === 'error') {
        get().showToast(`Created @${norm} locally (${syncRes.message})`, 'warning');
      } else if (!savedLocally) {
        get().showToast(`Created @${norm}, but browser storage is full — export JSON`, 'warning');
      } else {
        get().showToast(`Profile @${norm} ready — all changes auto-save`, 'success');
      }
    }
    return true;
  },

  syncActiveProfileNow: async (options) => {
    const state = get();
    const uname = state.activeProfileUsername;
    if (!uname) {
      const snap = extractWorkspaceSnapshot(state);
      saveLocalWorkspaceSnapshot(snap);
      void persistence.saveWorkspace(snap);
      if (!options?.silent) {
        state.showToast('Workspace saved locally (pick a username to sync)', 'info');
      }
      return;
    }

    const profile = buildUserProfileSnapshot(state, uname);
    const savedLocally = saveProfileLocally(profile);
    set({ profileSyncStatus: 'saving', profileSyncError: null });

    const syncRes = await syncProfileRemotely(profile, {
      force: options?.force ?? true,
    });

    if (get().activeProfileUsername !== uname) return;

    set({
      profileSyncStatus: syncRes.status,
      profileSyncError:
        syncRes.message ??
        (!savedLocally ? 'Browser storage is full — export JSON backup' : null),
      profileLastSavedAt: profile.updatedAt,
    });
    void get().refreshKnownProfiles();

    if (!options?.silent) {
      if (syncRes.status === 'synced_server') {
        get().showToast(`@${uname} saved to server`, 'success');
      } else if (syncRes.status === 'error') {
        get().showToast(`Saved locally — sync error: ${syncRes.message}`, 'error');
      } else if (!savedLocally) {
        get().showToast('Browser storage is full — export JSON backup', 'warning');
      } else {
        get().showToast(`@${uname} saved locally`, 'success');
      }
    }
  },

  copySettingsFromProfile: async (sourceUsername, mode = 'settings_only') => {
    const normSource = normalizeUsername(sourceUsername);
    if (!isValidUsername(normSource)) return false;

    const loaded = await loadFreshestProfile(normSource);
    if (!loaded.profile) {
      get().showToast(`Profile @${normSource} not found`, 'error');
      return false;
    }

    const src = loaded.profile;
    const cur = get();

    if (mode === 'full') {
      const fullPatch = profileToStorePatch(src);
      set({
        ...fullPatch,
        activeProfileUsername: cur.activeProfileUsername,
        activeProfileDisplayName: cur.activeProfileDisplayName,
        activeProfileAvatarColor: cur.activeProfileAvatarColor,
      });
    } else {
      // Copy visual/indicator/layout/order settings while preserving your own drawings, trades & balance
      set({
        layoutMode: src.layoutMode ?? cur.layoutMode,
        panes: src.panes && src.panes.length >= 4 ? src.panes : cur.panes,
        activePaneId: src.activePaneId ?? cur.activePaneId,
        syncSymbol: src.syncSymbol ?? cur.syncSymbol,
        syncCrosshair: src.syncCrosshair ?? cur.syncCrosshair,
        syncTime: src.syncTime ?? cur.syncTime,
        syncDrawings: src.syncDrawings ?? cur.syncDrawings,
        chartSettings: src.chartSettings
          ? { ...DEFAULT_CHART_SETTINGS, ...normalizeChartSettings(src.chartSettings) }
          : cur.chartSettings,
        chartTemplates: src.chartTemplates ?? cur.chartTemplates,
        defaultChartTemplateId: src.defaultChartTemplateId ?? cur.defaultChartTemplateId,
        favoriteTimeframes: src.favoriteTimeframes ?? cur.favoriteTimeframes,
        favoriteChartTypes: src.favoriteChartTypes ?? cur.favoriteChartTypes,
        favoriteTools: src.favoriteTools ?? cur.favoriteTools,
        showFavoritesBar: src.showFavoritesBar ?? cur.showFavoritesBar,
        indicators: Array.isArray(src.indicators)
          ? filterValidIndicators(src.indicators)
          : cur.indicators,
        drawingTemplates:
          src.drawingTemplates && src.drawingTemplates.length > 0
            ? src.drawingTemplates
            : cur.drawingTemplates,
        quickOrderLotsBySymbol: {
          ...cur.quickOrderLotsBySymbol,
          ...(src.quickOrderLotsBySymbol ?? {}),
        },
        quickOrderMode: src.quickOrderMode ?? cur.quickOrderMode,
        orderPanelPrefs: { ...DEFAULT_ORDER_PANEL_PREFS, ...(src.orderPanelPrefs ?? {}) },
        checklistItems:
          src.checklistItems && src.checklistItems.length > 0
            ? src.checklistItems
            : cur.checklistItems,
      });
    }

    if (get().activeProfileUsername) {
      await get().syncActiveProfileNow({ silent: true, force: true });
    }
    get().showToast(
      mode === 'full'
        ? `Cloned full workspace from @${normSource}`
        : `Copied chart settings, indicators & layout from @${normSource}`,
      'success'
    );
    return true;
  },

  exportActiveProfileJson: () => {
    const state = get();
    const uname = state.activeProfileUsername || 'guest';
    const profile = buildUserProfileSnapshot(state, uname);
    return JSON.stringify(profile, null, 2);
  },

  importProfileJson: async (rawJson) => {
    try {
      const parsed = JSON.parse(rawJson) as unknown;
      const fallbackName = get().activeProfileUsername || 'imported';
      const validated = validateProfilePayload(parsed, fallbackName);
      if (!validated) {
        get().showToast('Invalid QuantReplay profile JSON file', 'error');
        return false;
      }
      clearPendingProfileTimers();
      const targetUsername = get().activeProfileUsername || validated.username;
      const merged: UserProfileData = {
        ...validated,
        username: targetUsername,
        displayName: get().activeProfileDisplayName || validated.displayName || targetUsername,
        updatedAt: Date.now(),
      };
      suppressProfileAutoSync = true;
      try {
        set(profileToStorePatch(merged));
      } finally {
        suppressProfileAutoSync = false;
      }
      setActiveUsername(targetUsername);
      updateUrlUsername(targetUsername);
      saveProfileLocally(merged);
      await get().syncActiveProfileNow({ silent: true, force: true });
      get().showToast(`Imported profile into @${targetUsername}`, 'success');
      return true;
    } catch {
      get().showToast('Could not parse profile JSON file', 'error');
      return false;
    }
  },

  deleteUserProfile: async (username) => {
    const norm = normalizeUsername(username);
    if (!isValidUsername(norm)) return;
    if (get().activeProfileUsername === norm) {
      clearPendingProfileTimers();
      switchProfileOpSeq++;
    }
    await removeProfileLocally(norm);
    if (get().activeProfileUsername === norm) {
      setActiveUsername(null);
      updateUrlUsername(null);
      set({
        activeProfileUsername: null,
        activeProfileDisplayName: null,
        profileSyncStatus: 'local',
        profileSyncError: null,
        profileLastSavedAt: null,
      });
    }
    await get().refreshKnownProfiles();
    get().showToast(`Removed profile @${norm}`, 'info');
  },

  addAlert: ({ symbol, price, condition = 'crossing', message = '' }) => {
    if (!Number.isFinite(price) || price <= 0) return;
    const spec = INSTRUMENTS[symbol];
    const rounded = Number(price.toFixed(spec.decimals));
    const alert: PriceAlert = {
      id: `alrt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      symbol,
      price: rounded,
      condition,
      message: message.trim() || `${spec.ticker} crossing ${rounded.toFixed(spec.decimals)}`,
      active: true,
      triggeredAt: null,
      createdAt: Date.now(),
    };
    set((state) => ({ alerts: [alert, ...state.alerts] }));
    saveAlertsToStorage(get().alerts);
    get().showToast(`Alert created: ${spec.ticker} @ ${rounded.toFixed(spec.decimals)}`);
  },

  updateAlert: (id, patch) => {
    if (patch.price !== undefined && (!Number.isFinite(patch.price) || patch.price <= 0)) return;
    set((state) => ({
      alerts: state.alerts.map((a) =>
        a.id === id
          ? {
              ...a,
              ...patch,
              ...(patch.active === true ? { triggeredAt: null } : {}),
            }
          : a
      ),
    }));
    saveAlertsToStorage(get().alerts);
  },

  removeAlert: (id) => {
    set((state) => ({
      alerts: state.alerts.filter((a) => a.id !== id),
    }));
    saveAlertsToStorage(get().alerts);
  },

  clearTriggeredAlerts: () => {
    set((state) => ({
      alerts: state.alerts.filter((a) => a.active),
    }));
    saveAlertsToStorage(get().alerts);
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

  setRightSidebarOpen: (rightSidebarOpen) =>
    set((state) => ({
      rightSidebarOpen,
      orderPanelOpen:
        rightSidebarOpen && typeof window !== 'undefined' && window.innerWidth < 1180
          ? false
          : state.orderPanelOpen,
    })),
  setRightSidebarTab: (rightSidebarTab) =>
    set((state) => ({
      rightSidebarTab,
      rightSidebarOpen: true,
      orderPanelOpen:
        typeof window !== 'undefined' && window.innerWidth < 1180 ? false : state.orderPanelOpen,
    })),
  setBottomDrawerOpen: (bottomDrawerOpen) => set({ bottomDrawerOpen }),
  setBottomDrawerTab: (bottomDrawerTab) => set({ bottomDrawerTab, bottomDrawerOpen: true }),
  setBottomDrawerHeight: (bottomDrawerHeight) =>
    set({ bottomDrawerHeight: Math.max(180, Math.min(560, bottomDrawerHeight)) }),
  setOrderPanelOpen: (orderPanelOpen) =>
    set((state) => ({
      orderPanelOpen,
      rightSidebarOpen:
        orderPanelOpen && typeof window !== 'undefined' && window.innerWidth < 1180
          ? false
          : state.rightSidebarOpen,
    })),
  setActiveModal: (activeModal) =>
    set({
      activeModal,
      ...(activeModal !== 'settings' ? { settingsInitialTab: null } : {}),
      ...(activeModal !== 'indicators' ? { indicatorModalInitialType: null } : {}),
    }),

  requestConfirm: (confirmDialog) => set({ confirmDialog }),
  closeConfirm: () => set({ confirmDialog: null }),

  showToast: (msg, tone = 'info') => {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toastMessage: msg, toastTone: tone });
    toastTimer = setTimeout(() => {
      set({ toastMessage: null });
    }, 3400);
  },

  dismissToast: () => {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    set({ toastMessage: null });
  },
  togglePaneInvertScale: (paneId) => {
    set((state) => ({
      panes: state.panes.map((p) => (p.id === paneId ? { ...p, invertScale: !p.invertScale } : p)),
    }));
    const next = get().panes.find((p) => p.id === paneId);
    get().showToast(next?.invertScale ? 'Price scale inverted' : 'Price scale normal');
  },

  cycleActivePane: (direction = 1) => {
    const state = get();
    const visibleCount =
      state.layoutMode === '1'
        ? 1
        : state.layoutMode === '2h' || state.layoutMode === '2v'
        ? 2
        : state.layoutMode === '3'
        ? 3
        : 4;
    const visible = state.panes.slice(0, visibleCount);
    if (visible.length <= 1) return;
    const curIdx = Math.max(0, visible.findIndex((p) => p.id === state.activePaneId));
    const nextIdx = (curIdx + direction + visible.length) % visible.length;
    set({ activePaneId: visible[nextIdx].id });
  },

  cycleWatchlistSymbol: (direction = 1) => {
    const state = get();
    if (state.replayActive && state.blindMode && !state.blindRevealed) {
      state.showToast('Blind Mode active — reveal session before switching symbols');
      return;
    }
    const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
    const symbols = Object.keys(INSTRUMENTS) as SymbolId[];
    if (symbols.length <= 1) return;
    const curIdx = Math.max(0, symbols.indexOf(activePane.symbol));
    const nextSymbol = symbols[(curIdx + direction + symbols.length) % symbols.length];
    state.setPaneSymbol(activePane.id, nextSymbol);
  },

  dispatchChartNav: (action) =>
    set((state) => ({
      chartNavEvent: {
        seq: (state.chartNavEvent?.seq ?? 0) + 1,
        paneId: state.activePaneId,
        action,
      },
    })),

  jumpChartToTimestamp: (timestamp, paneId) =>
    set((state) => ({
      chartJumpEvent: {
        seq: (state.chartJumpEvent?.seq ?? 0) + 1,
        paneId: paneId ?? state.activePaneId,
        timestamp,
      },
    })),

  copySelectedDrawings: () => {
    const state = get();
    const selIds =
      state.selectedDrawingIds.length > 0
        ? state.selectedDrawingIds
        : state.selectedDrawingId
        ? [state.selectedDrawingId]
        : [];
    if (selIds.length === 0) return 0;
    const idSet = new Set(selIds);
    const copied = state.drawings
      .filter((d) => idSet.has(d.id))
      .map((d) => ({
        ...d,
        points: d.points.map((p) => ({ ...p })),
        style: { ...d.style, fibLevels: d.style.fibLevels?.map((lv) => ({ ...lv })) },
        positionMeta: d.positionMeta ? { ...d.positionMeta } : undefined,
      }));
    set({ drawingClipboard: copied });
    state.showToast(`Copied ${copied.length} drawing${copied.length === 1 ? '' : 's'}`);
    return copied.length;
  },

  pasteDrawings: () => {
    const state = get();
    if (state.drawingClipboard.length === 0) return [];
    const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
    const tfSec = TIMEFRAME_SECONDS[activePane.timeframe];
    let maxZ = state.drawings.reduce((m, d) => Math.max(m, d.zIndex), 0);
    const now = Date.now();
    const pasted: DrawingObject[] = state.drawingClipboard.map((orig, idx) => {
      const targetSym = orig.symbol === activePane.symbol ? orig.symbol : activePane.symbol;
      const spec = INSTRUMENTS[targetSym];
      const priceShift = orig.symbol === activePane.symbol ? spec.pipSize * 4 : 0;
      const timeShift = tfSec * 2;
      maxZ += 1;
      return {
        ...orig,
        id: `drw_${now}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        symbol: targetSym,
        name: `${orig.name} (Paste)`,
        sessionId: state.activeSessionId,
        points: orig.points.map((p) => ({
          time: p.time + timeShift,
          price: Number((p.price + priceShift).toFixed(spec.decimals)),
        })),
        style: {
          ...orig.style,
          fibLevels: orig.style.fibLevels?.map((lv) => ({ ...lv })),
        },
        positionMeta: orig.positionMeta
          ? {
              ...orig.positionMeta,
              stopPrice: Number((orig.positionMeta.stopPrice + priceShift).toFixed(spec.decimals)),
              targetPrice: Number((orig.positionMeta.targetPrice + priceShift).toFixed(spec.decimals)),
            }
          : undefined,
        zIndex: maxZ,
        createdAt: now + idx,
      };
    });
    const undoStack = [...state.undoStack.slice(-39), state.drawings];
    const drawings = [...state.drawings, ...pasted];
    const pastedIds = pasted.map((d) => d.id);
    scheduleSaveDrawings(drawings, true);
    set({
      drawings,
      undoStack,
      redoStack: [],
      selectedDrawingIds: pastedIds,
      selectedDrawingId: pastedIds[pastedIds.length - 1] ?? null,
    });
    state.showToast(`Pasted ${pasted.length} drawing${pasted.length === 1 ? '' : 's'}`);
    return pastedIds;
  },

  selectAllDrawingsForActiveSymbol: () => {
    const state = get();
    const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
    const ids = state.drawings
      .filter(
        (d) =>
          d.symbol === activePane.symbol &&
          d.visible &&
          (!d.sessionId || d.sessionId === state.activeSessionId)
      )
      .map((d) => d.id);
    set({
      selectedDrawingIds: ids,
      selectedDrawingId: ids[ids.length - 1] ?? null,
    });
    if (ids.length > 0) {
      state.showToast(`Selected ${ids.length} drawing${ids.length === 1 ? '' : 's'}`);
    }
    return ids.length;
  },

  nudgeSelectedDrawings: (dxBars, dySteps) => {
    const state = get();
    const selIds =
      state.selectedDrawingIds.length > 0
        ? state.selectedDrawingIds
        : state.selectedDrawingId
        ? [state.selectedDrawingId]
        : [];
    if (selIds.length === 0) return;
    const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
    const tfSec = TIMEFRAME_SECONDS[activePane.timeframe];
    const spec = INSTRUMENTS[activePane.symbol];
    const dt = dxBars * tfSec;
    const dp = dySteps * spec.pipSize;
    const idSet = new Set(selIds);
    let moved = false;
    const drawings = state.drawings.map((d) => {
      if (!idSet.has(d.id) || d.locked) return d;
      moved = true;
      return {
        ...d,
        points: d.points.map((p) => ({
          time: p.time + dt,
          price: Number((p.price + dp).toFixed(spec.decimals)),
        })),
        positionMeta: d.positionMeta
          ? {
              ...d.positionMeta,
              stopPrice: Number((d.positionMeta.stopPrice + dp).toFixed(spec.decimals)),
              targetPrice: Number((d.positionMeta.targetPrice + dp).toFixed(spec.decimals)),
            }
          : undefined,
      };
    });
    if (!moved) return;
    const undoStack = [...state.undoStack.slice(-39), state.drawings];
    scheduleSaveDrawings(drawings, true);
    set({ drawings, undoStack, redoStack: [] });
  },

  toggleLockSelectedOrAllDrawings: () => {
    const state = get();
    const selIds =
      state.selectedDrawingIds.length > 0
        ? state.selectedDrawingIds
        : state.selectedDrawingId
        ? [state.selectedDrawingId]
        : [];
    if (selIds.length > 0) {
      const idSet = new Set(selIds);
      const anyUnlocked = state.drawings.some((d) => idSet.has(d.id) && !d.locked);
      const nextLocked = anyUnlocked;
      const drawings = state.drawings.map((d) => (idSet.has(d.id) ? { ...d, locked: nextLocked } : d));
      scheduleSaveDrawings(drawings, true);
      set({ drawings });
      state.showToast(nextLocked ? `Locked ${selIds.length} drawing(s)` : `Unlocked ${selIds.length} drawing(s)`);
      return;
    }
    const activePane = state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
    const targetDrawings = state.drawings.filter((d) => d.symbol === activePane.symbol);
    if (targetDrawings.length === 0) return;
    const nextLocked = targetDrawings.some((d) => !d.locked);
    const drawings = state.drawings.map((d) =>
      d.symbol === activePane.symbol ? { ...d, locked: nextLocked } : d
    );
    scheduleSaveDrawings(drawings, true);
    set({ drawings });
    state.showToast(nextLocked ? 'All drawings locked' : 'All drawings unlocked');
  },

  saveWorkspaceNow: () => {
    const state = get();
    flushPendingDrawingsSave();
    const snap = extractWorkspaceSnapshot(state);
    saveLocalWorkspaceSnapshot(snap);
    void persistence.saveWorkspace(snap);
    const cleaned = stripInlineScreenshotsForPersistence(state.positions, state.closedTrades);
    saveLocalCoreBackup({
      activeSessionId: state.activeSessionId,
      drawings: state.drawings,
      drawingTemplates: state.drawingTemplates,
      toolDefaultStyles: state.toolDefaultStyles,
      toolDefaultVisibility: state.toolDefaultVisibility,
      startingBalance: state.startingBalance,
      balance: state.balance,
      positions: cleaned.positions,
      pendingOrders: state.pendingOrders,
      closedTrades: cleaned.closedTrades,
      savedRuns: state.savedRuns,
      replayedWindows: state.replayedWindows,
      chartSettings: state.chartSettings,
      chartTemplates: state.chartTemplates,
      defaultChartTemplateId: state.defaultChartTemplateId,
      favoriteTimeframes: state.favoriteTimeframes,
      favoriteChartTypes: state.favoriteChartTypes,
      favoriteTools: state.favoriteTools,
      indicators: state.indicators,
      checklistItems: state.checklistItems,
    });
    if (state.activeProfileUsername) {
      void state.syncActiveProfileNow({ force: true });
    } else {
      state.showToast('Chart layout & workspace saved', 'success');
    }
  },

  toggleMaximizePane: (paneId) =>
    set((state) => ({
      maximizedPaneId: state.maximizedPaneId === paneId ? null : paneId,
    })),
  triggerResetChart: () =>
    set((state) => ({
      resetChartSeq: state.resetChartSeq + 1,
    })),

  // --- STUDIO NOTEBOOK, CHEAT SHEET & EXACT CHART CANDLE CAPTURE ---
  setWorkspaceView: (mode) => {
    const resolved: WorkspaceViewMode =
      mode === 'cheatsheet'
        ? 'cheatsheet'
        : mode === 'notebook' || mode === 'split'
        ? 'notebook'
        : 'chart';
    syncWorkspaceTabUrl(resolved);
    set((state) => ({
      workspaceView: resolved,
      candleCaptureRequest: resolved !== 'chart' ? null : state.candleCaptureRequest,
    }));
  },

  setSplitRatio: (ratio) =>
    set({
      splitRatio: Math.max(0.28, Math.min(0.72, Number.isFinite(ratio) ? ratio : 0.5)),
    }),

  setActiveNotebookPage: (pageId) => set({ activeNotebookPageId: pageId }),

  createNotebookPage: (templateId = 'blank', parentId = null) => {
    const page = createPageFromTemplate(templateId, parentId);
    set((state) => ({
      notebookPages: [...state.notebookPages, page],
      activeNotebookPageId: page.id,
    }));
    return page;
  },

  updateNotebookPage: (pageId, patch) =>
    set((state) => ({
      notebookPages: state.notebookPages.map((p) =>
        p.id === pageId ? { ...p, ...patch, updatedAt: Date.now() } : p
      ),
    })),

  duplicateNotebookPage: (pageId) => {
    const state = get();
    const src = state.notebookPages.find((p) => p.id === pageId);
    if (!src) return null;
    const now = Date.now();
    const cloned: NotebookPage = {
      ...JSON.parse(JSON.stringify(src)),
      id: nextNotebookId('page'),
      title: `${src.title} (Copy)`,
      favorite: false,
      createdAt: now,
      updatedAt: now,
    };
    set((s) => ({
      notebookPages: [...s.notebookPages, cloned],
      activeNotebookPageId: cloned.id,
    }));
    return cloned;
  },

  deleteNotebookPage: (pageId) =>
    set((state) => {
      // Collect pageId and all descendant subpages
      const toDelete = new Set<string>([pageId]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const p of state.notebookPages) {
          if (p.parentId && toDelete.has(p.parentId) && !toDelete.has(p.id)) {
            toDelete.add(p.id);
            grew = true;
          }
        }
      }
      const remaining = state.notebookPages.filter((p) => !toDelete.has(p.id));
      const finalPages = remaining.length > 0 ? remaining : [createPageFromTemplate('blank')];
      const nextActive =
        state.activeNotebookPageId && !toDelete.has(state.activeNotebookPageId)
          ? state.activeNotebookPageId
          : finalPages[0].id;
      return {
        notebookPages: finalPages,
        activeNotebookPageId: nextActive,
      };
    }),

  importNotebookPages: (pages, mode = 'merge') => {
    const sanitized = sanitizeNotebookPagesForSync(pages);
    if (sanitized.length === 0) return 0;
    set((state) => {
      if (mode === 'replace') {
        return {
          notebookPages: sanitized,
          activeNotebookPageId: sanitized[0].id,
        };
      }
      const existingIds = new Set(state.notebookPages.map((p) => p.id));
      const merged = [
        ...state.notebookPages,
        ...sanitized.map((p) => (existingIds.has(p.id) ? { ...p, id: nextNotebookId('page') } : p)),
      ];
      const bounded = sanitizeNotebookPagesForSync(merged);
      return {
        notebookPages: bounded,
        activeNotebookPageId: bounded[bounded.length - 1]?.id ?? state.activeNotebookPageId,
      };
    });
    return sanitized.length;
  },

  insertNotebookBlock: (pageId, block, afterBlockId = null) =>
    set((state) => ({
      notebookPages: state.notebookPages.map((p) => {
        if (p.id !== pageId) return p;
        const blocks = [...p.blocks];
        if (afterBlockId) {
          const idx = blocks.findIndex((b) => b.id === afterBlockId);
          if (idx >= 0) {
            blocks.splice(idx + 1, 0, block);
            return { ...p, blocks, updatedAt: Date.now() };
          }
        }
        blocks.push(block);
        return { ...p, blocks, updatedAt: Date.now() };
      }),
    })),

  updateNotebookBlock: (pageId, blockId, updater) =>
    set((state) => ({
      notebookPages: state.notebookPages.map((p) => {
        if (p.id !== pageId) return p;
        return {
          ...p,
          updatedAt: Date.now(),
          blocks: p.blocks.map((b) => (b.id === blockId ? updater(b) : b)),
        };
      }),
    })),

  deleteNotebookBlock: (pageId, blockId) =>
    set((state) => ({
      notebookPages: state.notebookPages.map((p) => {
        if (p.id !== pageId) return p;
        const filtered = p.blocks.filter((b) => b.id !== blockId);
        return {
          ...p,
          updatedAt: Date.now(),
          blocks: filtered.length > 0 ? filtered : [createBlock('paragraph')],
        };
      }),
    })),

  moveNotebookBlock: (pageId, fromBlockId, toBlockId) =>
    set((state) => ({
      notebookPages: state.notebookPages.map((p) => {
        if (p.id !== pageId || fromBlockId === toBlockId) return p;
        const fromIdx = p.blocks.findIndex((b) => b.id === fromBlockId);
        const toIdx = p.blocks.findIndex((b) => b.id === toBlockId);
        if (fromIdx < 0 || toIdx < 0) return p;
        const next = [...p.blocks];
        const [moved] = next.splice(fromIdx, 1);
        next.splice(toIdx, 0, moved);
        return { ...p, blocks: next, updatedAt: Date.now() };
      }),
    })),

  startCandleCapture: ({ targetPageId, targetBlockId = null, targetMode }) => {
    const state = get();
    const resolvedPageId =
      targetPageId || state.activeNotebookPageId || state.notebookPages[0]?.id || '';
    if (!resolvedPageId) return;
    syncWorkspaceTabUrl('chart');
    set({
      workspaceView: 'chart',
      candleCaptureRequest: {
        active: true,
        targetPageId: resolvedPageId,
        targetBlockId,
        targetMode,
      },
    });
    get().showToast('Drag across the chart to pick exact candles — or click Capture Visible', 'info');
  },

  cancelCandleCapture: () => {
    syncWorkspaceTabUrl('notebook');
    set({ candleCaptureRequest: null, workspaceView: 'notebook' });
  },

  completeCandleCapture: (rawClip, explicitTarget) => {
    const clip = sanitizeCapturedClip(rawClip);
    if (!clip) {
      get().showToast('No candles found in selected range', 'warning');
      syncWorkspaceTabUrl('notebook');
      set({ candleCaptureRequest: null, workspaceView: 'notebook' });
      return;
    }
    const state = get();
    const req = state.candleCaptureRequest;
    const targetPageId =
      explicitTarget?.targetPageId ?? req?.targetPageId ?? state.activeNotebookPageId ?? state.notebookPages[0]?.id;
    const targetBlockId = explicitTarget?.targetBlockId ?? req?.targetBlockId ?? null;
    const targetMode = explicitTarget?.targetMode ?? req?.targetMode ?? 'new_block';

    if (!targetPageId) {
      set({ candleCaptureRequest: null });
      return;
    }

    const barCount = clip.trimEnd - clip.trimStart + 1;
    const spec = INSTRUMENTS[clip.symbol];
    const ticker = spec?.ticker ?? clip.symbol;

    syncWorkspaceTabUrl('notebook');
    set((s) => {
      const nextPages = s.notebookPages.map((p) => {
        if (p.id !== targetPageId) return p;
        if (targetMode === 'replace_block' && targetBlockId) {
          return {
            ...p,
            updatedAt: Date.now(),
            blocks: p.blocks.map((b) =>
              b.id === targetBlockId && b.type === 'candle_board'
                ? {
                    ...b,
                    candleBoard: {
                      title: b.candleBoard?.title || `${ticker} ${clip.timeframe}`,
                      caption: b.candleBoard?.caption ?? '',
                      height: b.candleBoard?.height ?? 420,
                      clip,
                      shapes: [],
                    },
                  }
                : b
            ),
          };
        }
        if (targetMode === 'whiteboard' && targetBlockId) {
          return {
            ...p,
            updatedAt: Date.now(),
            blocks: p.blocks.map((b) => {
              if (b.id !== targetBlockId || b.type !== 'whiteboard' || !b.whiteboard) return b;
              const existingCount = b.whiteboard.candleCards.length;
              const card = {
                id: nextNotebookId('wcard'),
                x: 36 + (existingCount % 3) * 44,
                y: 36 + (existingCount % 3) * 36,
                width: 380,
                height: 240,
                title: `${ticker} · ${clip.timeframe}`,
                clip,
              };
              return {
                ...b,
                whiteboard: {
                  ...b.whiteboard,
                  candleCards: [...b.whiteboard.candleCards, card],
                },
              };
            }),
          };
        }
        // Default: insert a new candle_board block
        const newBlk = createBlock('candle_board', {
          candleBoard: {
            title: `${ticker} · ${clip.timeframe} (${barCount} bars)`,
            caption: '',
            height: 420,
            clip,
            shapes: [],
          },
        });
        const blocks = [...p.blocks];
        if (targetBlockId) {
          const idx = blocks.findIndex((b) => b.id === targetBlockId);
          if (idx >= 0) {
            blocks.splice(idx + 1, 0, newBlk);
          } else {
            blocks.push(newBlk);
          }
        } else {
          blocks.push(newBlk);
        }
        return { ...p, blocks, updatedAt: Date.now() };
      });

      return {
        notebookPages: nextPages,
        activeNotebookPageId: targetPageId,
        candleCaptureRequest: null,
        workspaceView: 'notebook',
      };
    });

    get().showToast(`Captured ${barCount} exact candles (${ticker} ${clip.timeframe})`, 'success');
  },

  jumpChartToClip: (symbol, timeframe, timestamp) => {
    const state = get();
    const paneId = state.activePaneId;
    syncWorkspaceTabUrl('chart');
    if (state.workspaceView !== 'chart') {
      set({ workspaceView: 'chart' });
    }
    state.setPaneSymbol(paneId, symbol);
    state.setPaneTimeframe(paneId, timeframe);
    setTimeout(() => {
      useTradingStore.getState().jumpChartToTimestamp(timestamp, paneId);
    }, 80);
    state.showToast(`Jumped chart to ${INSTRUMENTS[symbol]?.ticker ?? symbol} ${timeframe}`, 'info');
  },
}));

// --- AUTOMATIC BROWSER PERSISTENCE SUBSCRIBER (LOCALSTORAGE + INDEXEDDB) ---
// Ensures all user state (workspace, layout, replay position, drawings, trades, settings)
// stays saved inside the browser across refreshes and restarts until site data is cleared.
if (typeof window !== 'undefined') {
  let workspaceIdbTimer: ReturnType<typeof setTimeout> | null = null;
  let workspaceLocalTimer: ReturnType<typeof setTimeout> | null = null;
  let coreLocalTimer: ReturnType<typeof setTimeout> | null = null;
  let notebookIdbTimer: ReturnType<typeof setTimeout> | null = null;
  let suppressNotebookBroadcast = false;
  const notebookBroadcastChannel =
    typeof BroadcastChannel !== 'undefined'
      ? new BroadcastChannel('quantreplay-notebook-sync')
      : null;

  if (notebookBroadcastChannel) {
    notebookBroadcastChannel.onmessage = (ev: MessageEvent) => {
      const msg = ev.data;
      if (!msg || msg.type !== 'notebook_pages_updated' || !Array.isArray(msg.pages)) return;
      const incoming = sanitizeNotebookPagesForSync(msg.pages);
      if (incoming.length === 0) return;
      suppressNotebookBroadcast = true;
      try {
        const cur = useTradingStore.getState();
        useTradingStore.setState({
          notebookPages: incoming,
          activeNotebookPageId:
            cur.activeNotebookPageId && incoming.some((p) => p.id === cur.activeNotebookPageId)
              ? cur.activeNotebookPageId
              : incoming[0].id,
        });
      } finally {
        suppressNotebookBroadcast = false;
      }
    };
  }

  const clearDeferredTimers = () => {
    if (workspaceLocalTimer) {
      clearTimeout(workspaceLocalTimer);
      workspaceLocalTimer = null;
    }
    if (workspaceIdbTimer) {
      clearTimeout(workspaceIdbTimer);
      workspaceIdbTimer = null;
    }
    if (coreLocalTimer) {
      clearTimeout(coreLocalTimer);
      coreLocalTimer = null;
    }
    if (notebookIdbTimer) {
      clearTimeout(notebookIdbTimer);
      notebookIdbTimer = null;
    }
    clearPendingProfileTimers();
  };

  const flushAllToBrowserStorage = (state: TradingState) => {
    clearDeferredTimers();
    flushPendingDrawingsSave();
    const snap = extractWorkspaceSnapshot(state);
    saveLocalWorkspaceSnapshot(snap);
    void persistence.saveWorkspace(snap);
    void persistence.saveNotebook(sanitizeNotebookPagesForSync(state.notebookPages));

    const cleaned = stripInlineScreenshotsForPersistence(state.positions, state.closedTrades);
    saveLocalCoreBackup({
      activeSessionId: state.activeSessionId,
      drawings: state.drawings,
      drawingTemplates: state.drawingTemplates,
      toolDefaultStyles: state.toolDefaultStyles,
      toolDefaultVisibility: state.toolDefaultVisibility,
      startingBalance: state.startingBalance,
      balance: state.balance,
      positions: cleaned.positions,
      pendingOrders: state.pendingOrders,
      closedTrades: cleaned.closedTrades,
      savedRuns: state.savedRuns,
      replayedWindows: state.replayedWindows,
      chartSettings: state.chartSettings,
      chartTemplates: state.chartTemplates,
      defaultChartTemplateId: state.defaultChartTemplateId,
      favoriteTimeframes: state.favoriteTimeframes,
      favoriteChartTypes: state.favoriteChartTypes,
      favoriteTools: state.favoriteTools,
      indicators: state.indicators,
      checklistItems: state.checklistItems,
    });

    if (state.activeProfileUsername && !suppressProfileAutoSync) {
      const profile = buildUserProfileSnapshot(state, state.activeProfileUsername);
      saveProfileLocally(profile);
    }
  };

  useTradingStore.subscribe((state, prev) => {
    if (!state.hydrated) return;

    const justPausedReplay = prev.replayPlaying && !state.replayPlaying;
    if (justPausedReplay) {
      flushAllToBrowserStorage(state);
      return;
    }

    const workspaceChanged = hasWorkspaceChanged(prev, state);
    if (workspaceChanged) {
      // During active replay playback, throttle lightweight cursor saves heavily so
      // high-speed rewind never stalls the main thread with JSON.stringify on every tick.
      const localDelay = state.replayPlaying ? 1500 : 180;
      const idbDelay = state.replayPlaying ? 2000 : 250;
      if (!state.replayPlaying || workspaceLocalTimer == null) {
        if (workspaceLocalTimer) clearTimeout(workspaceLocalTimer);
        workspaceLocalTimer = setTimeout(() => {
          workspaceLocalTimer = null;
          const latest = useTradingStore.getState();
          saveLocalWorkspaceSnapshot(extractWorkspaceSnapshot(latest));
        }, localDelay);
      }
      if (!state.replayPlaying || workspaceIdbTimer == null) {
        if (workspaceIdbTimer) clearTimeout(workspaceIdbTimer);
        workspaceIdbTimer = setTimeout(() => {
          workspaceIdbTimer = null;
          const latest = useTradingStore.getState();
          void persistence.saveWorkspace(extractWorkspaceSnapshot(latest));
        }, idbDelay);
      }
    }

    if (prev.notebookPages !== state.notebookPages) {
      if (notebookIdbTimer) clearTimeout(notebookIdbTimer);
      notebookIdbTimer = setTimeout(() => {
        notebookIdbTimer = null;
        const latest = useTradingStore.getState();
        const sanitized = sanitizeNotebookPagesForSync(latest.notebookPages);
        void persistence.saveNotebook(sanitized);
        if (!suppressNotebookBroadcast && notebookBroadcastChannel) {
          try {
            notebookBroadcastChannel.postMessage({
              type: 'notebook_pages_updated',
              pages: sanitized,
              activePageId: latest.activeNotebookPageId,
            });
          } catch {
            // Ignore cross-tab postMessage errors
          }
        }
      }, 900);
    }

    const coreChanged =
      prev.activeSessionId !== state.activeSessionId ||
      prev.drawings !== state.drawings ||
      prev.drawingTemplates !== state.drawingTemplates ||
      prev.toolDefaultStyles !== state.toolDefaultStyles ||
      prev.toolDefaultVisibility !== state.toolDefaultVisibility ||
      prev.startingBalance !== state.startingBalance ||
      prev.balance !== state.balance ||
      prev.positions !== state.positions ||
      prev.pendingOrders !== state.pendingOrders ||
      prev.closedTrades !== state.closedTrades ||
      prev.savedRuns !== state.savedRuns ||
      prev.replayedWindows !== state.replayedWindows ||
      prev.chartSettings !== state.chartSettings ||
      prev.chartTemplates !== state.chartTemplates ||
      prev.defaultChartTemplateId !== state.defaultChartTemplateId ||
      prev.favoriteTimeframes !== state.favoriteTimeframes ||
      prev.favoriteChartTypes !== state.favoriteChartTypes ||
      prev.favoriteTools !== state.favoriteTools ||
      prev.indicators !== state.indicators ||
      prev.checklistItems !== state.checklistItems;

    const extraProfileChanged =
      prev.quickOrderLotsBySymbol !== state.quickOrderLotsBySymbol ||
      prev.quickOrderMode !== state.quickOrderMode ||
      prev.orderPanelPrefs !== state.orderPanelPrefs ||
      prev.favoritesBarPos !== state.favoritesBarPos ||
      prev.alerts !== state.alerts ||
      prev.orderHistory !== state.orderHistory ||
      prev.blindMode !== state.blindMode ||
      prev.blindRevealed !== state.blindRevealed ||
      prev.replaySpeed !== state.replaySpeed ||
      prev.replayStepSize !== state.replayStepSize ||
      prev.strategies !== state.strategies ||
      prev.notebookPages !== state.notebookPages ||
      prev.activeNotebookPageId !== state.activeNotebookPageId;

    if (coreChanged) {
      const delay = state.replayPlaying ? 1200 : 180;
      if (coreLocalTimer) clearTimeout(coreLocalTimer);
      coreLocalTimer = setTimeout(() => {
        coreLocalTimer = null;
        const latest = useTradingStore.getState();
        const cleaned = stripInlineScreenshotsForPersistence(latest.positions, latest.closedTrades);
        saveLocalCoreBackup({
          activeSessionId: latest.activeSessionId,
          drawings: latest.drawings,
          drawingTemplates: latest.drawingTemplates,
          toolDefaultStyles: latest.toolDefaultStyles,
          toolDefaultVisibility: latest.toolDefaultVisibility,
          startingBalance: latest.startingBalance,
          balance: latest.balance,
          positions: cleaned.positions,
          pendingOrders: latest.pendingOrders,
          closedTrades: cleaned.closedTrades,
          savedRuns: latest.savedRuns,
          replayedWindows: latest.replayedWindows,
          chartSettings: latest.chartSettings,
          chartTemplates: latest.chartTemplates,
          defaultChartTemplateId: latest.defaultChartTemplateId,
          favoriteTimeframes: latest.favoriteTimeframes,
          favoriteChartTypes: latest.favoriteChartTypes,
          favoriteTools: latest.favoriteTools,
          indicators: latest.indicators,
          checklistItems: latest.checklistItems,
        });
      }, delay);
    }

    // Automatic per-username profile persistence (deferred during active playback so rewind stays 60fps;
    // flushes immediately when playback pauses or page hides).
    const profileDirty =
      coreChanged || extraProfileChanged || (!state.replayPlaying && workspaceChanged);
    if (state.activeProfileUsername && !suppressProfileAutoSync && profileDirty) {
      if (profileLocalTimer) clearTimeout(profileLocalTimer);
      profileLocalTimer = setTimeout(() => {
        profileLocalTimer = null;
        const latest = useTradingStore.getState();
        if (!latest.activeProfileUsername) return;
        const profile = buildUserProfileSnapshot(latest, latest.activeProfileUsername);
        const savedLocally = saveProfileLocally(profile);
        if (!latest.replayPlaying) {
          useTradingStore.setState({
            profileLastSavedAt: profile.updatedAt,
            ...(savedLocally
              ? {}
              : { profileSyncError: 'Browser storage is full — export JSON backup' }),
          });
        }
      }, state.replayPlaying ? 1500 : 220);

      if (!state.replayPlaying) {
        if (profileRemoteTimer) clearTimeout(profileRemoteTimer);
        profileRemoteTimer = setTimeout(() => {
          profileRemoteTimer = null;
          const latest = useTradingStore.getState();
          const uname = latest.activeProfileUsername;
          if (!uname || latest.replayPlaying) return;
          const profile = buildUserProfileSnapshot(latest, uname);
          void syncProfileRemotely(profile, { force: false }).then((res) => {
            if (useTradingStore.getState().activeProfileUsername !== uname) return;
            useTradingStore.setState({
              profileSyncStatus: res.status,
              profileSyncError: res.message ?? null,
              profileLastSavedAt: profile.updatedAt,
            });
          });
        }, 3500);
      }
    }
  });

  window.addEventListener('pagehide', () => {
    const state = useTradingStore.getState();
    if (state.hydrated) flushAllToBrowserStorage(state);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      const state = useTradingStore.getState();
      if (state.hydrated) {
        flushAllToBrowserStorage(state);
        if (state.activeProfileUsername && !suppressProfileAutoSync) {
          const profile = buildUserProfileSnapshot(state, state.activeProfileUsername);
          void syncProfileRemotely(profile, {
            force: false,
            keepalive: true,
          });
        }
      }
    }
  });
}
