export type SymbolId =
  | 'OANDA:XAUUSD'
  | 'XAGUSD'
  | 'USOIL'
  | 'BTCUSD'
  | 'USTEC'
  | 'US500'
  | 'US30'
  | 'DE30'
  | 'UK100'
  | 'SPY'
  | 'VOO'
  | 'DIA'
  | 'AGG'
  | 'EURUSD'
  | 'USDJPY'
  | 'NZDUSD'
  | 'USDCAD'
  | 'USDCHF'
  | 'EURGBP'
  | 'SAXO:XAUUSD'
  | 'SAXO:XAGUSD'
  | 'SAXO:USOIL'
  | 'SAXO:EURUSD'
  | 'SAXO:GBPUSD'
  | 'SAXO:USDJPY'
  | 'SAXO:AUDUSD'
  | 'SAXO:NZDUSD'
  | 'SAXO:USDCAD'
  | 'SAXO:USDCHF'
  | 'SAXO:EURGBP'
  | 'SAXO:US500'
  | 'SAXO:US30'
  | 'SAXO:NAS100'
  | 'SAXO:DE40'
  | 'SAXO:UK100';

export type AssetClass = 'Metals' | 'Commodities' | 'Crypto' | 'Indices' | 'ETFs' | 'Forex';

export type Timeframe = '1m' | '3m' | '5m' | '15m' | '30m' | '1H' | '4H' | '1D' | '1W' | '1M';

export type DataProvenance = 'real' | 'imported' | 'synthetic';

export type ReplayStepSize = 'chart' | '1m' | '5m' | '15m' | '1H';

export interface DatasetInfo {
  symbol: SymbolId;
  source: 'binance' | 'dukascopy' | 'yahoo';
  sourceSymbol: string;
  priceType: 'spot' | 'mid' | 'bid';
  note: string;
  minTs: number | null;
  maxTs: number | null;
  barCount: number;
  issueCount: number;
  issueCounts: Record<string, number>;
  syncedAt: number | null;
  isReal: true;
}

export interface DatasetCatalogItem {
  symbol: SymbolId;
  source: 'binance' | 'dukascopy' | 'yahoo';
  sourceSymbol: string;
  priceType: 'spot' | 'mid' | 'bid';
  note: string;
}

export interface DataIssueItem {
  ts: number | null;
  kind: string;
  detail: string;
}

export interface ChecklistItem {
  id: string;
  label: string;
}

export interface ReplayedWindow {
  symbol: SymbolId;
  fromTs: number;
  toTs: number;
  createdAt: number;
}

export type ChartType =
  | 'candles'
  | 'hollow_candles'
  | 'heikin_ashi'
  | 'bars'
  | 'line'
  | 'area'
  | 'baseline'
  | 'renko';

export type TimezoneId =
  | 'UTC'
  | 'America/New_York'
  | 'Europe/London'
  | 'Asia/Tokyo'
  | 'Asia/Karachi';

export type LayoutMode = '1' | '2h' | '2v' | '3' | '4';

export type PriceScaleModeType = 'normal' | 'logarithmic' | 'percentage';

export interface Candle {
  time: number; // Unix timestamp in seconds (UTC)
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface InstrumentSpec {
  id: SymbolId;
  ticker: string;
  displayName: string;
  description: string;
  assetClass: AssetClass;
  exchange: string;
  decimals: number;
  tickSize: number;
  pipSize: number;
  pointValuePerLot: number; // USD value per 1.0 price move per 1.0 standard lot
  contractSize: number;
  minLot: number;
  lotStep: number;
  defaultSpreadPips: number;
  defaultCommissionPerLot: number;
  defaultSlippagePips: number;
  sessionProfile: '24/7' | 'fx' | 'ny_index' | 'eu_index';
  basePrice: number;
  supportsInvert?: boolean;
  invertedTicker?: string;
  invertedName?: string;
  invertedDecimals?: number;
}

export interface InstrumentFriction {
  spreadPips: number;
  commissionPerLot: number;
  slippagePips: number;
}

export interface MarketTick {
  symbol: SymbolId;
  price: number;
  bid?: number;
  ask?: number;
  change: number;
  changePct: number;
  timestamp: number;
  candle?: Candle;
  recentBars?: Candle[];
  tfCandles?: Partial<Record<Timeframe, Candle>>;
  isFinal?: boolean;
  source?: 'binance' | 'oanda' | 'dukascopy' | 'swissquote' | 'yahoo' | 'tradingview';
}

export type IndicatorType =
  | 'msnr_key_levels'
  | 'fvg_mtf'
  | 'ict_killzones_pivots'
  | 'aura_liquidity_crt'
  | 'smt_divergence'
  | 'aura_entry_confirm'
  | 'smc_inducement'
  | 'alchemist_entries'
  | 'volume_profile_nodes';

export interface IndicatorInstance {
  id: string;
  type: IndicatorType;
  name: string;
  pane: 'overlay' | 'subpane';
  visible: boolean;
  params: Record<string, number | string | boolean>;
  colors: Record<string, string>;
}

export type DrawingCategory =
  | 'cursors'
  | 'trend'
  | 'fib'
  | 'patterns'
  | 'forecasting'
  | 'shapes'
  | 'annotations';

export type DrawingToolId =
  // 1. Cursors
  | 'crosshair'
  | 'dot'
  | 'arrow_cursor'
  | 'eraser'
  // 2. Trend Line Tools
  | 'trend_line'
  | 'ray'
  | 'info_line'
  | 'extended_line'
  | 'trend_angle'
  | 'horizontal_line'
  | 'horizontal_ray'
  | 'vertical_line'
  | 'cross_line'
  | 'parallel_channel'
  | 'regression_trend'
  | 'flat_channel'
  | 'disjoint_channel'
  | 'pitchfork'
  | 'schiff_pitchfork'
  | 'mod_schiff_pitchfork'
  | 'inside_pitchfork'
  // 3. Fib & Gann
  | 'fib_retracement'
  | 'fib_extension'
  | 'fib_channel'
  | 'fib_time_zone'
  | 'fib_speed_fan'
  | 'trend_fib_time'
  | 'fib_circles'
  | 'fib_spiral'
  | 'fib_speed_arcs'
  | 'fib_wedge'
  | 'pitchfan'
  | 'gann_box'
  | 'gann_square_fixed'
  | 'gann_square'
  | 'gann_fan'
  // 4. Patterns & Cycles
  | 'xabcd_pattern'
  | 'cypher_pattern'
  | 'abcd_pattern'
  | 'head_shoulders'
  | 'triangle_pattern'
  | 'three_drives'
  | 'elliott_impulse'
  | 'elliott_correction'
  | 'elliott_triangle'
  | 'elliott_double_combo'
  | 'elliott_triple_combo'
  | 'cyclic_lines'
  | 'time_cycles'
  | 'sine_line'
  // 5. Forecasting, Measurement & Volume
  | 'long_position'
  | 'short_position'
  | 'forecast'
  | 'bars_pattern'
  | 'ghost_feed'
  | 'projection'
  | 'price_range'
  | 'date_range'
  | 'date_price_range'
  | 'anchored_vwap'
  | 'frvp'
  | 'anchored_volume_profile'
  // 6. Geometric Shapes & Brushes
  | 'brush'
  | 'highlighter'
  | 'arrow'
  | 'arrow_marker'
  | 'arrow_mark_up'
  | 'arrow_mark_down'
  | 'rectangle'
  | 'rotated_rectangle'
  | 'path'
  | 'circle'
  | 'ellipse'
  | 'triangle'
  | 'curve'
  | 'double_curve'
  | 'arc'
  | 'polyline'
  // 7. Annotations
  | 'text'
  | 'anchored_text'
  | 'note'
  | 'price_note'
  | 'pin'
  | 'callout'
  | 'comment'
  | 'price_label'
  | 'flag_mark'
  | 'signpost'
  // Utilities
  | 'measure'
  | 'zoom_in';

export interface DrawingPoint {
  time: number; // Unix seconds
  price: number;
}

export interface FibLevelConfig {
  level: number;
  color: string;
  visible: boolean;
}

export interface DrawingStyle {
  strokeColor: string;
  strokeOpacity?: number;
  showBorder?: boolean;
  fillColor: string;
  fillOpacity: number;
  showFill?: boolean;
  lineWidth: number;
  lineStyle: 'solid' | 'dashed' | 'dotted';
  fontSize: number;
  bold?: boolean;
  italic?: boolean;
  textColor?: string;
  textAlignH?: 'left' | 'center' | 'right';
  textAlignV?: 'top' | 'middle' | 'bottom';
  showMidline?: boolean;
  midlineColor?: string;
  midlineOpacity?: number;
  midlineWidth?: number;
  midlineStyle?: 'solid' | 'dashed' | 'dotted';
  extendRight?: boolean;
  extendLeft?: boolean;
  reverseFib?: boolean;
  showPrices?: boolean;
  showFibTrendline?: boolean;
  fibLabelAlign?: 'left' | 'center' | 'right';
  fibLabelPosition?: 'top' | 'middle' | 'bottom';
  fibPercentMode?: boolean;
  fibLevels?: FibLevelConfig[];
}

export interface DrawingObject {
  id: string;
  symbol: SymbolId;
  /** Optional pane owner for per-pane isolation when syncDrawings is OFF */
  paneId?: string;
  tool: DrawingToolId;
  name: string;
  folder?: string;
  points: DrawingPoint[];
  style: DrawingStyle;
  text?: string;
  visible: boolean;
  locked: boolean;
  zIndex: number;
  visibleTimeframes: Timeframe[];
  // Extra data for position tools (Long / Short)
  positionMeta?: {
    stopPrice: number;
    targetPrice: number;
    riskPercent: number;
    accountSize: number;
  };
  // Extra data for Bars Pattern snapshot
  barsSnapshot?: Array<{ dTime: number; o: number; h: number; l: number; c: number }>;
  /** Replay session ID that created this drawing so archived runs don't bleed into fresh sessions */
  sessionId?: string;
  createdAt: number;
}

export interface DrawingTemplate {
  id: string;
  name: string;
  tool?: DrawingToolId;
  style: Partial<DrawingStyle>;
}

export type MagnetMode = 'off' | 'weak' | 'strong';

export interface ChartSettings {
  themeId?: string;
  themeAccentColor?: string;
  drawingColorMode?: 'theme' | 'classic_blue';
  bullColor: string;
  bearColor: string;
  wickBullColor: string;
  wickBearColor: string;
  borderBullColor?: string;
  borderBearColor?: string;
  showBody?: boolean;
  showBorders?: boolean;
  showWicks?: boolean;
  showLastPriceLine?: boolean;
  showLastPriceLabel?: boolean;
  backgroundType?: 'solid' | 'gradient';
  backgroundColor: string;
  backgroundColor2?: string;
  gridColor: string;
  gridOpacity?: number;
  gridMode?: 'both' | 'vert' | 'horz' | 'none';
  showGrid: boolean;
  crosshairColor?: string;
  crosshairStyle?: 'dashed' | 'dotted' | 'solid';
  scaleTextColor?: string;
  scaleFontSize?: number;
  scaleLineColor?: string;
  marginTop?: number;
  marginBottom?: number;
  rightOffset?: number;
  showWatermark: boolean;
  watermarkColor?: string;
  watermarkOpacity?: number;
  showSessionBreaks: boolean;
  showBidAsk: boolean;
  bidColor?: string;
  askColor?: string;
  showCountdown: boolean;
  showTradeMarkers?: boolean;
  showBuySellButtons?: boolean;
  showSymbolTitle?: boolean;
  showMarketStatus?: boolean;
  showOhlcValues?: boolean;
  showBarChangeValues?: boolean;
  showVolumeInLegend?: boolean;
  showIndicatorLegend?: boolean;
  timezone: TimezoneId;
  renkoBrickSize: number; // 0 = auto ATR
}

export interface ChartTemplate {
  id: string;
  name: string;
  settings: ChartSettings;
  createdAt: number;
}

export interface ChartPaneState {
  id: string;
  symbol: SymbolId;
  timeframe: Timeframe;
  chartType: ChartType;
  priceScaleMode: PriceScaleModeType;
  autoScale: boolean;
  invertJpyUsd: boolean;
  invertScale?: boolean;
}

export interface ChartJumpEvent {
  seq: number;
  paneId: string;
  timestamp: number;
}

export type OrderSide = 'buy' | 'sell';
export type OrderType = 'market' | 'limit' | 'stop';

export interface PendingOrder {
  id: string;
  symbol: SymbolId;
  side: OrderSide;
  type: OrderType;
  entryPrice: number;
  stopLoss: number | null;
  takeProfit: number | null;
  lots: number;
  createdAt: number;
  timeframe: Timeframe;
  tag?: string;
}

export type AlertCondition = 'crossing' | 'crossing_up' | 'crossing_down';

export interface PriceAlert {
  id: string;
  symbol: SymbolId;
  price: number;
  condition: AlertCondition;
  message: string;
  active: boolean;
  triggeredAt: number | null;
  createdAt: number;
}

export interface OrderDraft {
  symbol: SymbolId;
  side: OrderSide;
  type: OrderType;
  entryPrice?: number;
  stopLoss?: number | null;
  takeProfit?: number | null;
  lots?: number;
  seq: number;
}

export interface OpenPosition {
  id: string;
  symbol: SymbolId;
  side: OrderSide;
  entryPrice: number;
  entryTime: number;
  lots: number;
  initialLots: number;
  stopLoss: number | null;
  takeProfit: number | null;
  initialRiskUsd: number;
  commissionUsd: number;
  timeframe: Timeframe;
  tag?: string;
  notes?: string;
  entryScreenshot?: string;
  hasEntryScreenshot?: boolean;
  maePrice?: number;
  mfePrice?: number;
  plannedR?: number | null;
  checklist?: string[];
}

export interface ClosedTrade {
  id: string;
  symbol: SymbolId;
  side: OrderSide;
  entryPrice: number;
  exitPrice: number;
  entryTime: number;
  exitTime: number;
  lots: number;
  pnlUsd: number;
  pnlPips: number;
  rMultiple: number;
  commissionUsd: number;
  exitReason: 'manual' | 'sl' | 'tp' | 'partial' | 'reverse' | 'strategy';
  timeframe: Timeframe;
  tags: string[];
  notes: string;
  entryScreenshot?: string;
  exitScreenshot?: string;
  hasEntryScreenshot?: boolean;
  hasExitScreenshot?: boolean;
  session: 'Asian' | 'London' | 'New York' | 'Off-Session';
  maePrice?: number;
  mfePrice?: number;
  maeR?: number;
  mfeR?: number;
  plannedR?: number | null;
  durationSec?: number;
  followedPlan?: boolean;
  mistakes?: string[];
  checklist?: string[];
  runId?: string;
}

export interface SavedRun {
  id: string;
  name: string;
  sessionId: string;
  symbol: SymbolId;
  timeframe: Timeframe;
  blindMode: boolean;
  revealed: boolean;
  startTs: number;
  endTs: number;
  startingBalance: number;
  endingBalance: number;
  netPnlUsd: number;
  netR: number;
  winRatePct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  tradeCount: number;
  trades: ClosedTrade[];
  drawings: DrawingObject[];
  friction: InstrumentFriction;
  provenance: DataProvenance;
  createdAt: number;
}

export interface StrategyParamDef {
  key: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  kind?: 'number' | 'boolean';
}

export interface StrategyDefinition {
  id: string;
  name: string;
  description: string;
  code: string;
  params: StrategyParamDef[];
}

export interface StrategyTradeMarker {
  time: number;
  price: number;
  side: OrderSide;
  type: 'entry' | 'exit' | 'sl' | 'tp';
  label: string;
  tradeId: string;
}

export interface StrategyOverlayPoint {
  time: number;
  value?: number; // undefined renders as Lightweight Charts WhitespaceData (line break)
  color?: string;
}

export interface StrategyOverlaySeries {
  id: string;
  label: string;
  color: string;
  lineWidth: 1 | 2 | 3 | 4;
  lineStyle: 'solid' | 'dashed' | 'dotted';
  data: StrategyOverlayPoint[];
}

export interface StrategyBacktestResult {
  strategyId: string;
  strategyName: string;
  symbol: SymbolId;
  timeframe: Timeframe;
  trades: ClosedTrade[];
  markers: StrategyTradeMarker[];
  connectors: Array<{
    entryTime: number;
    entryPrice: number;
    exitTime: number;
    exitPrice: number;
    profit: boolean;
  }>;
  overlays?: StrategyOverlaySeries[];
  provenance?: DataProvenance;
  runAt: number;
}

export type OrderHistoryEventKind =
  | 'order_placed'
  | 'order_filled'
  | 'order_cancelled'
  | 'sl_hit'
  | 'tp_hit'
  | 'sl_tp_modified'
  | 'breakeven_triggered'
  | 'trailing_sl_moved'
  | 'position_closed'
  | 'partial_close';

export interface OrderHistoryEvent {
  id: string;
  timestamp: number; // Unix seconds (chart/replay/live bar time)
  recordedAt: number; // Wall-clock ms
  kind: OrderHistoryEventKind;
  symbol: SymbolId;
  side: OrderSide;
  orderType: OrderType;
  lots: number;
  price: number;
  entryPrice?: number;
  stopLoss?: number | null;
  takeProfit?: number | null;
  pnlUsd?: number;
  pnlPips?: number;
  rMultiple?: number;
  source?: string;
  note?: string;
}

export interface OrderPanelPrefs {
  sizeMode: 'lots' | 'risk_pct' | 'risk_usd';
  riskValue: number;
  tpEnabled: boolean;
  slEnabled: boolean;
  tpPips: number;
  slPips: number;
  tag: string;
  oneClickTrading?: boolean;
  leverage?: number;
  autoBreakEvenEnabled?: boolean;
  autoBreakEvenTriggerPips?: number;
  autoBreakEvenOffsetPips?: number;
  trailingStopEnabled?: boolean;
  trailingStopPips?: number;
  confirmClose?: boolean;
}

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export type ProfileSyncStatus =
  | 'local'
  | 'saving'
  | 'synced_server'
  | 'error';

export interface UserProfileSummary {
  username: string;
  displayName: string;
  avatarColor: string;
  updatedAt: number;
  source: 'local' | 'server' | 'both';
}

export interface UserProfileData {
  version: 2;
  username: string;
  displayName: string;
  avatarColor: string;
  updatedAt: number;

  // Workspace & Layout
  demoModeEnabled: boolean;
  layoutMode: LayoutMode;
  panes: ChartPaneState[];
  activePaneId: string;
  syncSymbol: boolean;
  syncCrosshair: boolean;
  syncTime: boolean;
  syncDrawings: boolean;
  magnetMode: MagnetMode;
  stayInDrawingMode: boolean;
  lockAllDrawings: boolean;
  hideDrawings: boolean;
  hideIndicators: boolean;
  hidePositions: boolean;
  showFavoritesBar: boolean;
  favoritesBarPos?: { x: number; y: number };
  rightSidebarOpen: boolean;
  rightSidebarTab: 'watchlist' | 'alerts' | 'object_tree' | 'data_window';
  bottomDrawerOpen: boolean;
  bottomDrawerTab: 'positions' | 'journal' | 'analytics' | 'runs' | 'strategy';
  bottomDrawerHeight: number;
  orderPanelOpen: boolean;

  // Chart Visuals, Templates, Favorites & Indicators
  chartSettings: ChartSettings;
  chartTemplates: ChartTemplate[];
  defaultChartTemplateId: string | null;
  favoriteTimeframes: Timeframe[];
  favoriteChartTypes: ChartType[];
  favoriteTools: DrawingToolId[];
  indicators: IndicatorInstance[];

  // Order Panel & Risk Defaults
  quickOrderLotsBySymbol: Record<SymbolId, number>;
  quickOrderMode: 'lots' | 'risk';
  orderPanelPrefs: OrderPanelPrefs;
  frictions: Record<SymbolId, InstrumentFriction>;
  checklistItems: ChecklistItem[];
  selectedChecklistIds: string[];

  // Drawings, Alerts, Replay & Broker State
  activeSessionId: string;
  drawings: DrawingObject[];
  drawingTemplates: DrawingTemplate[];
  toolDefaultStyles?: Partial<Record<DrawingToolId, Partial<DrawingStyle>>>;
  toolDefaultVisibility?: Partial<Record<DrawingToolId, Timeframe[]>>;
  alerts: PriceAlert[];

  replayActive: boolean;
  replayTimestamp: number | null;
  replayStartTs: number | null;
  replayBarCount: number;
  replaySpeed: number;
  replayStepSize: ReplayStepSize;
  blindMode: boolean;
  blindRevealed: boolean;
  replayedWindows: ReplayedWindow[];

  startingBalance: number;
  balance: number;
  positions: OpenPosition[];
  pendingOrders: PendingOrder[];
  closedTrades: ClosedTrade[];
  orderHistory?: OrderHistoryEvent[];
  savedRuns: SavedRun[];
  strategies?: StrategyDefinition[];
  notebookPages?: import('./notebookTypes').NotebookPage[];
  activeNotebookPageId?: string | null;
}

export type {
  WorkspaceViewMode,
  NotebookPage,
  NotebookBlock,
  NotebookBlockType,
  CapturedCandleClip,
  CandleCaptureRequest,
  CanvasShape,
  CanvasToolId,
  NotebookTemplateId,
} from './notebookTypes';
