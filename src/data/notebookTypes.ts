import type { Candle, SymbolId, Timeframe } from './types';

export type WorkspaceViewMode = 'chart' | 'split' | 'notebook' | 'cheatsheet';

export type NotebookBlockType =
  | 'paragraph'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'bullet_list'
  | 'numbered_list'
  | 'todo'
  | 'toggle'
  | 'callout'
  | 'quote'
  | 'code'
  | 'divider'
  | 'table'
  | 'columns'
  | 'candle_board'
  | 'whiteboard'
  | 'trade_embed';

export type CalloutTone = 'info' | 'bullish' | 'bearish' | 'warning' | 'neutral';

export type CanvasToolId =
  | 'select'
  | 'pen'
  | 'highlighter'
  | 'arrow'
  | 'curved_arrow'
  | 'line'
  | 'zone'
  | 'ellipse'
  | 'text'
  | 'sticky_note'
  | 'step_badge'
  | 'spotlight'
  | 'ideal_candle'
  | 'eraser';

export type CanvasShapeKind =
  | 'pen'
  | 'highlighter'
  | 'arrow'
  | 'curved_arrow'
  | 'line'
  | 'zone'
  | 'ellipse'
  | 'text'
  | 'sticky_note'
  | 'step_badge'
  | 'ideal_candle';

/**
 * Coordinates for a canvas point.
 * - On `candle_board`, `x` is fractional bar index (0..N-1) and `y` is exact price so annotations
 *   remain locked to real candle highs/lows across resizing and bar trimming.
 * - On `whiteboard`, `x` and `y` are logical canvas pixels (0..width, 0..height).
 */
export interface CanvasAnchorPoint {
  x: number;
  y: number;
}

export interface CanvasShape {
  id: string;
  kind: CanvasShapeKind;
  points: CanvasAnchorPoint[];
  color: string;
  fillColor?: string;
  strokeWidth: number;
  lineStyle?: 'solid' | 'dashed' | 'dotted';
  opacity?: number;
  text?: string;
  /** Optional 50% equilibrium dashed midline for FVG / Order Block zones */
  showMidline?: boolean;
  /** Numbered step badge index (1, 2, 3...) */
  stepNumber?: number;
  /** Schematic textbook candle definition (for `ideal_candle` on whiteboards / teaching diagrams) */
  idealCandle?: {
    bullish: boolean;
    openRatio: number; // 0..1 inside bounding box height (0 = top/high, 1 = bottom/low)
    closeRatio: number;
  };
}

export interface CandleSpotlight {
  id: string;
  index: number;
  label: string;
  color: string;
}

export interface ImportedChartLine {
  kind: 'hline' | 'trend' | 'zone';
  p1Bar: number;
  p1Price: number;
  p2Bar?: number;
  p2Price?: number;
  color: string;
  label?: string;
}

export interface CapturedCandleClip {
  id: string;
  symbol: SymbolId;
  timeframe: Timeframe;
  invertJpyUsd?: boolean;
  capturedAt: number;
  /** Exact OHLC bars from chart (capped at 250 bars for compact local & Supabase sync) */
  candles: Candle[];
  trimStart: number;
  trimEnd: number;
  /** Optional step-by-step teaching cursor (inclusive bar index relative to trimStart..trimEnd) */
  replayIndex: number | null;
  upColor: string;
  downColor: string;
  showGrid: boolean;
  showPriceAxis: boolean;
  showTimeAxis: boolean;
  spotlightCandles: CandleSpotlight[];
  importedLines?: ImportedChartLine[];
}

export interface WhiteboardCandleCard {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  title?: string;
  clip: CapturedCandleClip;
}

export interface TableData {
  headers: string[];
  rows: string[][];
}

export interface NotebookBlock {
  id: string;
  type: NotebookBlockType;
  /** Text or simple inline-HTML content for text-bearing blocks */
  content: string;
  checked?: boolean;
  /** Collapsible toggle state and nested body text */
  collapsed?: boolean;
  toggleBody?: string;
  /** Callout styling */
  calloutTone?: CalloutTone;
  calloutIcon?: string;
  /** Code block language */
  codeLanguage?: string;
  /** Table data */
  table?: TableData;
  /** 2-column nested blocks */
  columns?: [NotebookBlock[], NotebookBlock[]];
  /** Real chart OHLC candle board */
  candleBoard?: {
    title: string;
    caption?: string;
    height: number;
    clip: CapturedCandleClip | null;
    shapes: CanvasShape[];
  };
  /** Standalone Excalidraw-style logic whiteboard */
  whiteboard?: {
    title: string;
    height: number;
    showGrid: boolean;
    shapes: CanvasShape[];
    candleCards: WhiteboardCandleCard[];
  };
  /** Linked trade from QuantReplay Journal */
  tradeEmbed?: {
    tradeId: string;
    symbol: SymbolId;
    side: 'buy' | 'sell';
    entryPrice: number;
    exitPrice: number;
    pnlUsd: number;
    rMultiple?: number;
    timeframe?: Timeframe;
    tag?: string;
    closedAt: number;
    note?: string;
  };
}

export interface NotebookPage {
  id: string;
  parentId: string | null;
  title: string;
  icon: string;
  coverAccent: string;
  tags: string[];
  favorite: boolean;
  createdAt: number;
  updatedAt: number;
  blocks: NotebookBlock[];
}

export interface CandleCaptureRequest {
  active: boolean;
  targetPageId: string;
  targetBlockId: string | null;
  targetMode: 'new_block' | 'replace_block' | 'whiteboard';
}

export type NotebookTemplateId =
  | 'blank'
  | 'setup_playbook'
  | 'trade_case_study'
  | 'logic_whiteboard'
  | 'weekly_review';
