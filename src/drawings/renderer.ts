import {
  Candle,
  DrawingObject,
  IndicatorInstance,
  StrategyBacktestResult,
  Timeframe,
} from '../data/types';
import {
  HtfPoiContext,
  MsnrFocusMode,
  MsnrStorylineRow,
  MsnrTurtleSoupEvent,
  SmtContext,
  VolumeProfileMode,
  calcAlchemistEntries,
  calcMultiTimeframeMsnr,
  calcVolumeProfile,
  resolveMsnrHigherTimeframes,
} from '../indicators/priceAction';
import {
  InducementMode,
  StructureBreakMode,
  calcInducementStructure,
} from '../indicators/inducement';
import { ALL_DRAWING_TOOLS } from './catalog';
import {
  CanvasMapper,
  ScreenPoint,
  getDrawingAnchorEntries,
  getVisibleRectAnchorSet,
  hexToRgba,
  normalizeHexColor,
} from './math';
import { renderTrendDrawing } from './trend/renderTrend';
import { renderFibDrawing } from './fib/renderFib';
import { renderPatternDrawing } from './patterns/renderPatterns';
import { renderForecastingDrawing } from './forecasting/renderForecasting';
import { renderShapeDrawing } from './shapes/renderShapes';
import { renderAnnotationDrawing } from './annotations/renderAnnotations';

import { formatPrice } from '../data/instruments';

export interface OverlayRenderParams {
  ctx: CanvasRenderingContext2D;
  mapper: CanvasMapper;
  timeframe: Timeframe;
  drawings: DrawingObject[];
  draftDrawing: DrawingObject | null;
  measureDraft: DrawingObject | null;
  selectedDrawingId: string | null;
  selectedDrawingIds?: string[];
  hoveredDrawingId?: string | null;
  hoveredAnchorIndex?: number;
  magnetSnap?: { x: number; y: number; kind?: 'O' | 'H' | 'L' | 'C' } | null;
  indicators: IndicatorInstance[];
  hideDrawings: boolean;
  hideIndicators: boolean;
  showSessionBreaks: boolean;
  strategyResult: StrategyBacktestResult | null;
  replayHoverX: number | null;
  zoomBox: { x1: number; y1: number; x2: number; y2: number } | null;
  selectionBox?: { x1: number; y1: number; x2: number; y2: number } | null;
  smtContext?: SmtContext | null;
  htfContext?: HtfPoiContext | null;
  msnrMtfCandles?: Partial<Record<Timeframe, Candle[]>> | null;
}

function renderSingleDrawing(
  ctx: CanvasRenderingContext2D,
  drawing: DrawingObject,
  mapper: CanvasMapper,
  isSelected: boolean,
  isHovered: boolean,
  hoveredAnchorIndex = -1
) {
  if (drawing.points.length === 0) return;
  const plotW = mapper.plotWidth ?? mapper.width;
  const plotH = mapper.plotHeight ?? mapper.height;
  const def = ALL_DRAWING_TOOLS[drawing.tool];
  const cat = def?.category;

  const isFreehandOrPolyline =
    drawing.tool === 'brush' ||
    drawing.tool === 'highlighter' ||
    drawing.tool === 'path' ||
    drawing.tool === 'polyline';

  const mappedPts: Array<ScreenPoint | null> = drawing.points.map((p) => {
    const x = mapper.timeToX(p.time);
    const y = mapper.priceToY(p.price);
    if (x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x, y };
  });

  let pts: ScreenPoint[] = [];
  if (drawing.tool === 'horizontal_line' && drawing.points[0]) {
    const y0 = mapper.priceToY(drawing.points[0].price);
    if (y0 == null || !Number.isFinite(y0)) return;
    const x0 = mapper.timeToX(drawing.points[0].time);
    pts = [{ x: x0 != null && Number.isFinite(x0) ? x0 : plotW / 2, y: y0 }];
  } else if (drawing.tool === 'vertical_line' && drawing.points[0]) {
    const x0 = mapper.timeToX(drawing.points[0].time);
    if (x0 == null || !Number.isFinite(x0)) return;
    const y0 = mapper.priceToY(drawing.points[0].price);
    pts = [{ x: x0, y: y0 != null && Number.isFinite(y0) ? y0 : plotH / 2 }];
  } else if (isFreehandOrPolyline) {
    pts = mappedPts.filter((p): p is ScreenPoint => p != null);
    if (pts.length === 0) return;
  } else if (drawing.tool === 'long_position' || drawing.tool === 'short_position') {
    if (!mappedPts[0]) return;
    const rawEndX = drawing.points[1] ? mapper.timeToX(drawing.points[1].time) : null;
    const endX = rawEndX != null && Number.isFinite(rawEndX) ? rawEndX : null;
    pts = endX != null ? [mappedPts[0], { x: endX, y: mappedPts[0].y }] : [mappedPts[0]];
  } else if (
    drawing.tool === 'anchored_vwap' ||
    drawing.tool === 'anchored_volume_profile' ||
    drawing.tool === 'arrow_mark_up' ||
    drawing.tool === 'arrow_mark_down' ||
    drawing.tool === 'pin' ||
    drawing.tool === 'comment'
  ) {
    if (!mappedPts[0]) return;
    pts = [mappedPts[0]];
  } else {
    // Keep exact index alignment between pts[i] and drawing.points[i] for non-freehand tools
    if (!mappedPts[0]) return;
    const requiredSlots = def?.requiredPoints ?? 1;
    if (requiredSlots >= 2 && drawing.points.length >= 2 && !mappedPts[1]) {
      return;
    }
    // Truncate at first missing trailing slot so sub-renderers never pair pts[i] with wrong drawing.points[i]
    for (let i = 0; i < mappedPts.length; i++) {
      const mp = mappedPts[i];
      if (!mp) break;
      pts.push(mp);
    }
    if (pts.length === 0) return;
  }

  if (drawing.tool === 'measure') {
    renderForecastingDrawing(ctx, drawing, pts, mapper, true);
  } else if (cat === 'trend') {
    renderTrendDrawing(ctx, drawing, pts, mapper);
  } else if (cat === 'fib') {
    renderFibDrawing(ctx, drawing, pts, mapper);
  } else if (cat === 'patterns') {
    renderPatternDrawing(ctx, drawing, pts, mapper);
  } else if (cat === 'forecasting') {
    renderForecastingDrawing(ctx, drawing, pts, mapper, isSelected || isHovered);
  } else if (cat === 'shapes') {
    renderShapeDrawing(ctx, drawing, pts, mapper, isSelected || isHovered);
  } else if (cat === 'annotations') {
    renderAnnotationDrawing(ctx, drawing, pts, mapper);
  }

  // Draw TradingView-style control anchors when selected or hovered
  if (isSelected || isHovered) {
    const anchorEntries = getDrawingAnchorEntries(drawing, mapper);
    if (anchorEntries.length === 0) return;
    ctx.save();
    ctx.setLineDash([]);

    // Text selection box frame (matches TradingView text multi-select, multiline-aware)
    if (
      (drawing.tool === 'text' || drawing.tool === 'anchored_text') &&
      anchorEntries[0] &&
      isSelected
    ) {
      const p0 = anchorEntries[0].point;
      const fontSize = drawing.style.fontSize || 12;
      const lineHeight = fontSize * 1.25;
      const weight = drawing.style.bold ? '700' : '500';
      const italic = drawing.style.italic ? 'italic ' : '';
      ctx.font = `${italic}${weight} ${fontSize}px 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`;
      const lines = (drawing.text || 'Note').split('\n');
      const tw = lines.reduce((m, ln) => Math.max(m, ctx.measureText(ln).width), 0);
      const th = lines.length * lineHeight;
      ctx.strokeStyle = drawing.locked ? '#9598A1' : '#2962FF';
      ctx.lineWidth = 1.25;
      ctx.strokeRect(p0.x - 5, p0.y - fontSize - 2, tw + 10, th + 6);
    }

    // For freehand brush/highlighter strokes, draw clean start/end handles instead of every sampled point
    const isDenseFreehand =
      (drawing.tool === 'brush' || drawing.tool === 'highlighter') && anchorEntries.length > 2;
    let rectVisibleAnchors: Set<number> | null = null;
    if (drawing.tool === 'rectangle') {
      const p0 = anchorEntries.find((e) => e.index === 0)?.point;
      const p1 = anchorEntries.find((e) => e.index === 1)?.point;
      if (p0 && p1) {
        rectVisibleAnchors = getVisibleRectAnchorSet(Math.abs(p1.x - p0.x), Math.abs(p1.y - p0.y));
      }
    }
    const visibleEntries = isDenseFreehand
      ? [anchorEntries[0], anchorEntries[anchorEntries.length - 1]]
      : drawing.tool === 'ellipse'
      ? anchorEntries.filter((e) => e.index >= 2 && e.index <= 5)
      : rectVisibleAnchors
      ? anchorEntries.filter((e) => rectVisibleAnchors!.has(e.index))
      : anchorEntries;

    const isPositionTool = drawing.tool === 'long_position' || drawing.tool === 'short_position';

    for (const entry of visibleEntries) {
      const a = entry.point;
      const i = entry.index;
      const isHotAnchor = isHovered && hoveredAnchorIndex === i;
      const isRectEdgeMid = drawing.tool === 'rectangle' && i >= 4 && i <= 7;
      const radius = isHotAnchor ? 5.5 : isSelected ? 4.2 : 3.5;

      // Semantic ring colors for Long/Short Position handles (Stop=crimson, Target=emerald, Entry=studio blue)
      const semanticColor = isPositionTool
        ? i === 3
          ? '#10B981'
          : i === 2
          ? '#F23645'
          : '#2962FF'
        : '#2962FF';
      const ringColor = drawing.locked
        ? '#9598A1'
        : isSelected || isHotAnchor
        ? semanticColor
        : '#9598A1';

      if (isHotAnchor) {
        ctx.fillStyle =
          semanticColor === '#10B981'
            ? 'rgba(16, 185, 129, 0.28)'
            : semanticColor === '#F23645'
            ? 'rgba(242, 54, 69, 0.28)'
            : 'rgba(41, 98, 255, 0.28)';
        ctx.beginPath();
        ctx.arc(a.x, a.y, 9.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // Subtle dark outer halo for sharp contrast over bright candles/lines
      ctx.fillStyle = '#111318';
      ctx.strokeStyle = ringColor;
      ctx.lineWidth = isSelected || isHotAnchor ? 1.8 : 1.4;

      if (isRectEdgeMid) {
        // TradingView-style rounded-square edge-midpoint resize handles
        const half = isHotAnchor ? 4.8 : 4;
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
          ctx.roundRect(a.x - half, a.y - half, half * 2, half * 2, 2);
        } else {
          ctx.rect(a.x - half, a.y - half, half * 2, half * 2);
        }
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(a.x, a.y, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

const OVERLAY_CALC_LRU_LIMIT = 48;
const overlayCalcLru = new Map<string, unknown>();

function buildCandleDataSig(candles: Candle[]): string {
  const len = candles.length;
  if (len === 0) return '0';
  const first = candles[0];
  const mid = candles[len >>> 1];
  const last = candles[len - 1];
  return `${len}|${first.time}|${mid.time}:${mid.close}|${last.time}:${last.open}:${last.high}:${last.low}:${last.close}:${last.volume}`;
}

function memoizeCandleCalc<T>(candles: Candle[], key: string, compute: () => T): T {
  const cacheKey = `${key}||${buildCandleDataSig(candles)}`;
  if (overlayCalcLru.has(cacheKey)) {
    const val = overlayCalcLru.get(cacheKey) as T;
    // Refresh LRU recency
    overlayCalcLru.delete(cacheKey);
    overlayCalcLru.set(cacheKey, val);
    return val;
  }
  const value = compute();
  overlayCalcLru.set(cacheKey, value);
  if (overlayCalcLru.size > OVERLAY_CALC_LRU_LIMIT) {
    const oldest = overlayCalcLru.keys().next().value;
    if (oldest !== undefined) overlayCalcLru.delete(oldest);
  }
  return value;
}

interface IndicatorLayerCacheEntry {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  sig: string;
}

const indicatorLayerCache = new WeakMap<HTMLCanvasElement, IndicatorLayerCacheEntry>();

function buildViewportTransformSig(mapper: CanvasMapper, clipW: number, clipH: number): string {
  const c = mapper.candles;
  if (c.length === 0) return `${clipW}x${clipH}`;
  const f = c[0];
  const m = c[c.length >>> 1];
  const l = c[c.length - 1];
  const x0 = mapper.timeToX(f.time);
  const xm = mapper.timeToX(m.time);
  const x1 = mapper.timeToX(l.time);
  const pBase = l.close > 0 ? l.close : 1;
  const pHi = pBase * 1.005;
  const y0 = mapper.priceToY(pBase);
  const y1 = mapper.priceToY(pHi);
  const fmt = (v: number | null | undefined) =>
    v == null || !Number.isFinite(v) ? 'n' : v.toFixed(2);
  return `${clipW}x${clipH}|${fmt(x0)}:${fmt(xm)}:${fmt(x1)}|${fmt(y0)}:${fmt(y1)}`;
}

const indicatorsSigCache = new WeakMap<IndicatorInstance[], string>();

function buildIndicatorsSig(indicators: IndicatorInstance[]): string {
  if (indicators.length === 0) return '';
  const hit = indicatorsSigCache.get(indicators);
  if (hit !== undefined) return hit;
  let out = '';
  for (let i = 0; i < indicators.length; i++) {
    const ind = indicators[i];
    if (!ind.visible) continue;
    out += `${ind.id}:${ind.type}:${JSON.stringify(ind.params)}:${JSON.stringify(ind.colors)};`;
  }
  indicatorsSigCache.set(indicators, out);
  return out;
}

function getOrCreateIndicatorLayer(
  targetCanvas: HTMLCanvasElement,
  pixelW: number,
  pixelH: number
): IndicatorLayerCacheEntry | null {
  if (typeof document === 'undefined' || pixelW <= 0 || pixelH <= 0) return null;
  let entry = indicatorLayerCache.get(targetCanvas);
  if (!entry) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    entry = { canvas, ctx, sig: '' };
    indicatorLayerCache.set(targetCanvas, entry);
  }
  if (entry.canvas.width !== pixelW || entry.canvas.height !== pixelH) {
    entry.canvas.width = pixelW;
    entry.canvas.height = pixelH;
    entry.sig = '';
  }
  return entry;
}

interface LabelRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

class OverlayLabelPlacer {
  private placed: LabelRect[] = [];

  private overlaps(rect: LabelRect, pad = 2): boolean {
    for (const r of this.placed) {
      if (
        rect.x1 - pad < r.x2 &&
        rect.x2 + pad > r.x1 &&
        rect.y1 - pad < r.y2 &&
        rect.y2 + pad > r.y1
      ) {
        return true;
      }
    }
    return false;
  }

  drawRightTag(
    ctx: CanvasRenderingContext2D,
    text: string,
    color: string,
    xRight: number,
    preferredBaselineY: number,
    plotH: number,
    borderAlpha = 0.22,
    textAlpha = 0.88
  ): boolean {
    ctx.font = '600 8.5px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const textW = ctx.measureText(text).width;
    const padX = 4;
    const boxW = textW + padX * 2;
    const boxH = 12.5;
    const x1 = Math.max(4, xRight - boxW);
    const x2 = x1 + boxW;

    const offsets = [0, -14, 14, -28, 28];
    for (const dy of offsets) {
      const yTop = preferredBaselineY - 9 + dy;
      const yBot = yTop + boxH;
      if (yTop < 6 || yBot > plotH - 6) continue;
      const rect = { x1, y1: yTop, x2, y2: yBot };
      if (!this.overlaps(rect, 2)) {
        this.placed.push(rect);
        this.paintPill(ctx, rect, text, color, borderAlpha, textAlpha);
        return true;
      }
    }
    return false;
  }

  drawInlineTag(
    ctx: CanvasRenderingContext2D,
    text: string,
    color: string,
    anchorX: number,
    preferredBaselineY: number,
    align: 'left' | 'center',
    plotRight: number,
    plotH: number,
    borderAlpha = 0.22,
    textAlpha = 0.9
  ): boolean {
    ctx.font = '600 8.5px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const textW = ctx.measureText(text).width;
    const padX = 4;
    const boxW = textW + padX * 2;
    const boxH = 12.5;
    let x1 = align === 'center' ? anchorX - boxW / 2 : anchorX;
    x1 = Math.max(4, Math.min(plotRight - boxW - 4, x1));
    const x2 = x1 + boxW;

    const offsets = [0, -14, 14];
    for (const dy of offsets) {
      const yTop = preferredBaselineY - 9 + dy;
      const yBot = yTop + boxH;
      if (yTop < 6 || yBot > plotH - 6) continue;
      const rect = { x1, y1: yTop, x2, y2: yBot };
      if (!this.overlaps(rect, 3)) {
        this.placed.push(rect);
        this.paintPill(ctx, rect, text, color, borderAlpha, textAlpha);
        return true;
      }
    }
    return false;
  }

  /** Reserves a free rect for inline SL/TP text so labels never overlap when signals are close. */
  reserveRect(x1: number, yCenter: number, w: number, h: number, plotH: number): boolean {
    const y1 = yCenter - h / 2;
    const y2 = yCenter + h / 2;
    if (y1 < 4 || y2 > plotH - 4) return false;
    const rect = { x1, y1, x2: x1 + w, y2 };
    if (this.overlaps(rect, 2)) return false;
    this.placed.push(rect);
    return true;
  }

  private paintPill(
    ctx: CanvasRenderingContext2D,
    r: LabelRect,
    text: string,
    color: string,
    borderAlpha: number,
    textAlpha: number
  ) {
    const w = r.x2 - r.x1;
    const h = r.y2 - r.y1;
    ctx.save();
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(r.x1, r.y1, w, h, 2.5);
    } else {
      ctx.rect(r.x1, r.y1, w, h);
    }
    ctx.fillStyle = `rgba(16, 19, 27, ${Math.min(0.78, 0.48 + textAlpha * 0.3).toFixed(2)})`;
    ctx.fill();
    if (borderAlpha > 0) {
      ctx.strokeStyle = hexToRgba(color, borderAlpha);
      ctx.lineWidth = 0.65;
      ctx.stroke();
    }
    ctx.fillStyle = hexToRgba(color, textAlpha);
    ctx.font = '600 8.5px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, r.x1 + 4, r.y1 + h / 2 + 0.5);
    ctx.restore();
  }
}

interface PAOverlayLayout {
  placer: OverlayLabelPlacer;
  plotRight: number;
  plotH: number;
  fillScale: number;
  isCompact: boolean;
}


function renderVolumeProfileOverlay(
  ctx: CanvasRenderingContext2D,
  mapper: CanvasMapper,
  ind: IndicatorInstance,
  layout: PAOverlayLayout
) {
  const rawMode = String(ind.params.mode ?? 'rolling');
  const mode: VolumeProfileMode =
    rawMode === 'session' || rawMode === 'composite' ? rawMode : 'rolling';
  const lookbackBars = Math.max(20, Math.min(1200, Math.round(Number(ind.params.lookbackBars) || 120)));
  const compositeSessions = Math.max(1, Math.min(15, Math.round(Number(ind.params.compositeSessions) || 3)));
  const bins = Math.max(24, Math.min(128, Math.round(Number(ind.params.bins) || 64)));
  const kdeBandwidthAtr = Math.max(0.08, Math.min(1.2, Number(ind.params.kdeBandwidthAtr ?? 0.25)));
  const valueAreaPct = Math.max(50, Math.min(95, Number(ind.params.valueAreaPct ?? 70)));
  const maxNodes = Math.max(1, Math.min(8, Math.round(Number(ind.params.maxNodes) || 3)));
  const histogramWidthPct = Math.max(8, Math.min(38, Number(ind.params.histogramWidthPct ?? 18)));
  const opacity = Math.max(0.2, Math.min(1.0, Number(ind.params.opacity ?? 65) / 100));

  const showHistogram = ind.params.showHistogram !== false;
  const showKdeCurve = ind.params.showKdeCurve !== false;
  const showHvnZones = ind.params.showHvnZones !== false;
  const showLvnZones = ind.params.showLvnZones !== false;
  const showPoc = ind.params.showPoc !== false;
  const showValueArea = ind.params.showValueArea !== false;
  const showLabels = ind.params.showLabels !== false;

  const profile = memoizeCandleCalc(
    mapper.candles,
    `${mapper.symbol}:vp_hvn:${mode}:${lookbackBars}:${compositeSessions}:${bins}:${kdeBandwidthAtr}:${valueAreaPct}:${maxNodes}`,
    () =>
      calcVolumeProfile(mapper.candles, {
        mode,
        lookbackBars,
        compositeSessions,
        bins,
        kdeBandwidthAtr,
        valueAreaPct,
        maxNodes,
      })
  );

  if (!profile || profile.bins.length === 0) return;

  const { placer, plotRight, plotH, fillScale } = layout;
  const op = opacity * fillScale;
  const colHvn = ind.colors.hvn || '#F59E0B';
  const colLvn = ind.colors.lvn || '#38BDF8';
  const colPoc = ind.colors.poc || '#FBBF24';
  const colVa = ind.colors.va || '#94A3B8';
  const colHist = ind.colors.histogram || '#64748B';

  const rawOriginX = mapper.timeToX(profile.fromTime);
  const zoneStartX = Math.max(0, Math.min(plotRight - 40, rawOriginX ?? 0));
  const maxBarW = Math.max(28, Math.min(plotRight * 0.36, (plotRight * histogramWidthPct) / 100));

  ctx.save();

  // 1. Subtle HVN & LVN horizontal zones (whisper-thin fills so candles stay crystal clear)
  if (showHvnZones) {
    for (const hvn of profile.hvns) {
      const yTop = mapper.priceToY(hvn.high);
      const yBot = mapper.priceToY(hvn.low);
      const yMid = mapper.priceToY(hvn.price);
      if (yTop == null || yBot == null || yMid == null) continue;
      const top = Math.min(yTop, yBot);
      const height = Math.max(2, Math.abs(yBot - yTop));
      if (top + height < 0 || top > plotH) continue;

      ctx.fillStyle = hexToRgba(colHvn, 0.065 * op);
      ctx.fillRect(zoneStartX, top, plotRight - zoneStartX, height);

      ctx.strokeStyle = hexToRgba(colHvn, 0.42 * op);
      ctx.lineWidth = 0.9;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(zoneStartX, yMid);
      ctx.lineTo(plotRight, yMid);
      ctx.stroke();
      ctx.setLineDash([]);

      if (showLabels && yMid >= 10 && yMid <= plotH - 10) {
        placer.drawRightTag(ctx, 'HVN', colHvn, plotRight - 2, yMid - 2, plotH, 0.22 * op, Math.max(0.58, 0.88 * opacity));
      }
    }
  }

  if (showLvnZones) {
    for (const lvn of profile.lvns) {
      const yTop = mapper.priceToY(lvn.high);
      const yBot = mapper.priceToY(lvn.low);
      const yMid = mapper.priceToY(lvn.price);
      if (yTop == null || yBot == null || yMid == null) continue;
      const top = Math.min(yTop, yBot);
      const height = Math.max(2, Math.abs(yBot - yTop));
      if (top + height < 0 || top > plotH) continue;

      ctx.fillStyle = hexToRgba(colLvn, 0.06 * op);
      ctx.fillRect(zoneStartX, top, plotRight - zoneStartX, height);

      ctx.strokeStyle = hexToRgba(colLvn, 0.44 * op);
      ctx.lineWidth = 0.9;
      ctx.setLineDash([1.5, 3]);
      ctx.beginPath();
      ctx.moveTo(zoneStartX, yMid);
      ctx.lineTo(plotRight, yMid);
      ctx.stroke();
      ctx.setLineDash([]);

      if (showLabels && yMid >= 10 && yMid <= plotH - 10) {
        placer.drawRightTag(ctx, 'LVN', colLvn, plotRight - 2, yMid - 2, plotH, 0.22 * op, Math.max(0.58, 0.88 * opacity));
      }
    }
  }

  // 2. Right-anchored subtle Volume Histogram + smooth Gaussian-KDE contour
  if (showHistogram) {
    let maxRawVol = 0;
    for (const b of profile.bins) {
      if (b.rawVolume > maxRawVol) maxRawVol = b.rawVolume;
    }

    if (maxRawVol > 0) {
      for (const b of profile.bins) {
        const yHi = mapper.priceToY(b.high);
        const yLo = mapper.priceToY(b.low);
        if (yHi == null || yLo == null) continue;
        const top = Math.min(yHi, yLo);
        const rowH = Math.abs(yLo - yHi);
        if (top + rowH < 0 || top > plotH) continue;

        const barW = (b.rawVolume / maxRawVol) * maxBarW;
        if (barW < 0.8) continue;

        const gap = rowH > 3 ? 0.8 : 0;
        const fillAlpha = b.inValueArea ? 0.22 * op : 0.09 * op;
        ctx.fillStyle = hexToRgba(colHist, fillAlpha);
        ctx.fillRect(plotRight - barW, top + gap * 0.5, barW, Math.max(1, rowH - gap));
      }
    }

    if (showKdeCurve) {
      ctx.strokeStyle = hexToRgba(colHist, 0.48 * op);
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      let started = false;
      for (const b of profile.bins) {
        const y = mapper.priceToY(b.price);
        if (y == null) continue;
        const x = plotRight - b.kdeDensity * maxBarW;
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
    }
  }

  // 3. Value Area boundaries (VAH / VAL)
  if (showValueArea) {
    const drawVaLine = (price: number, label: string) => {
      const y = mapper.priceToY(price);
      if (y == null || y < 6 || y > plotH - 6) return;
      ctx.strokeStyle = hexToRgba(colVa, 0.36 * op);
      ctx.lineWidth = 0.85;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(zoneStartX, y);
      ctx.lineTo(plotRight, y);
      ctx.stroke();
      ctx.setLineDash([]);
      if (showLabels) {
        placer.drawRightTag(ctx, label, colVa, plotRight - 2, y - 2, plotH, 0.18 * op, Math.max(0.55, 0.82 * opacity));
      }
    };
    drawVaLine(profile.vah, 'VAH');
    drawVaLine(profile.val, 'VAL');
  }

  // 4. Point of Control (POC)
  if (showPoc) {
    const yPoc = mapper.priceToY(profile.poc);
    if (yPoc != null && yPoc >= 6 && yPoc <= plotH - 6) {
      ctx.strokeStyle = hexToRgba(colPoc, 0.68 * op);
      ctx.lineWidth = 1.15;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      ctx.moveTo(zoneStartX, yPoc);
      ctx.lineTo(plotRight, yPoc);
      ctx.stroke();
      ctx.setLineDash([]);
      if (showLabels) {
        placer.drawRightTag(ctx, 'POC', colPoc, plotRight - 2, yPoc - 2, plotH, 0.28 * op, Math.max(0.65, 0.92 * opacity));
      }
    }
  }

  // Subtle TPO fallback indicator when custom imported data has zero volume
  if (profile.dataMode === 'tpo_fallback') {
    const noteText = 'VP: TPO fallback (no volume)';
    ctx.font = '500 9px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';
    const tw = ctx.measureText(noteText).width;
    ctx.fillStyle = 'rgba(16, 19, 27, 0.72)';
    ctx.fillRect(8, Math.max(8, plotH - 22), tw + 10, 15);
    ctx.fillStyle = 'rgba(149, 152, 161, 0.85)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(noteText, 13, Math.max(8, plotH - 22) + 7.5);
  }

  ctx.restore();
}

function renderInducementOverlay(
  ctx: CanvasRenderingContext2D,
  mapper: CanvasMapper,
  ind: IndicatorInstance,
  layout: PAOverlayLayout
) {
  const rawMode = String(ind.params.mode ?? 'mechanical');
  const mode: InducementMode = rawMode === 'swing' ? 'swing' : 'mechanical';
  const swingLength = Math.max(2, Math.min(12, Math.round(Number(ind.params.swingLength) || 4)));
  const minPullbackAtr = Math.max(0, Math.min(1.5, Number(ind.params.minPullbackAtr ?? 0.15)));
  const rawBreak = String(ind.params.bosBreakMode ?? 'close');
  const bosBreakMode: StructureBreakMode = rawBreak === 'wick' ? 'wick' : 'close';
  const maxHistory = Math.max(1, Math.min(12, Math.round(Number(ind.params.maxHistory) || 4)));
  const opacity = Math.max(0.2, Math.min(1.0, Number(ind.params.opacity ?? 75) / 100));

  const showActiveIdm = ind.params.showActiveIdm !== false;
  const showSweptIdm = ind.params.showSweptIdm !== false;
  const showStructure = ind.params.showStructure !== false;
  const showSweeps = ind.params.showSweeps !== false;
  const showProtectedLevel = ind.params.showProtectedLevel !== false;
  const showLabels = ind.params.showLabels !== false;

  const result = memoizeCandleCalc(
    mapper.candles,
    `${mapper.symbol}:smc_idm:${mode}:${swingLength}:${minPullbackAtr}:${bosBreakMode}:${maxHistory}`,
    () =>
      calcInducementStructure(mapper.candles, {
        mode,
        swingLength,
        minPullbackAtr,
        bosBreakMode,
        maxHistory,
      })
  );

  if (!result.trend) return;

  const { placer, plotRight, plotH, fillScale } = layout;
  const op = opacity * fillScale;
  const colIdm = ind.colors.idm || '#F59E0B';
  const colBull = ind.colors.bullish || '#089981';
  const colBear = ind.colors.bearish || '#F23645';
  const colSweep = ind.colors.sweep || '#94A3B8';

  const drawCrossMarker = (x: number, y: number, color: string, alpha: number, radius = 3.2) => {
    ctx.strokeStyle = hexToRgba(color, alpha);
    ctx.lineWidth = 1.25;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(x - radius, y - radius);
    ctx.lineTo(x + radius, y + radius);
    ctx.moveTo(x + radius, y - radius);
    ctx.lineTo(x - radius, y + radius);
    ctx.stroke();
  };

  const drawCenteredMicroLabel = (
    text: string,
    cx: number,
    y: number,
    above: boolean,
    color: string,
    alpha: number
  ) => {
    ctx.font = '600 8.5px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';
    ctx.fillStyle = hexToRgba(color, alpha);
    ctx.textAlign = 'center';
    ctx.textBaseline = above ? 'bottom' : 'top';
    const ly = above ? Math.max(11, y - 3) : Math.min(plotH - 11, y + 3);
    ctx.fillText(text, cx, ly);
  };

  ctx.save();

  // 1. Confirmed BOS, CHoCH, and external Liquidity Sweeps (capped to recent history)
  for (const ev of result.structureEvents) {
    if (ev.kind === 'SWEEP' && !showSweeps) continue;
    if ((ev.kind === 'BOS' || ev.kind === 'CHoCH') && !showStructure) continue;

    const x1Raw = mapper.timeToX(ev.fromTime);
    const x2Raw = mapper.timeToX(ev.toTime);
    const y = mapper.priceToY(ev.price);
    if (y == null || y < -10 || y > plotH + 10) continue;
    if (x1Raw == null && x2Raw == null) continue;

    const x1 = Math.max(0, Math.min(plotRight, x1Raw ?? 0));
    const x2 = Math.max(0, Math.min(plotRight, x2Raw ?? plotRight));
    if (x2 < 0 || x1 > plotRight || Math.abs(x2 - x1) < 2) continue;

    const color =
      ev.kind === 'SWEEP' ? colSweep : ev.direction === 'bullish' ? colBull : colBear;
    const isBullLine = ev.direction === 'bullish';

    ctx.strokeStyle = hexToRgba(color, (ev.kind === 'CHoCH' ? 0.78 : ev.kind === 'BOS' ? 0.62 : 0.5) * op);
    ctx.lineWidth = ev.kind === 'CHoCH' ? 1.15 : 0.9;
    if (ev.kind === 'CHoCH') {
      ctx.setLineDash([]);
    } else if (ev.kind === 'BOS') {
      ctx.setLineDash([4, 3]);
    } else {
      ctx.setLineDash([1.5, 2.5]);
    }
    ctx.beginPath();
    ctx.moveTo(x1, y);
    ctx.lineTo(x2, y);
    ctx.stroke();
    ctx.setLineDash([]);

    if (ev.kind === 'SWEEP') {
      drawCrossMarker(x2, y, color, 0.82 * op, 3.0);
    }

    if (showLabels && Math.abs(x2 - x1) >= 20) {
      const midX = (x1 + x2) / 2;
      const labelText = ev.kind === 'SWEEP' ? '×' : ev.kind;
      drawCenteredMicroLabel(
        labelText,
        midX,
        y,
        isBullLine,
        color,
        Math.max(0.55, (ev.kind === 'CHoCH' ? 0.92 : 0.8) * opacity)
      );
    }
  }

  // 2. Recently Swept Inducements (terminated cleanly at the exact sweep bar)
  if (showSweptIdm) {
    for (const idm of result.sweptIdms) {
      if (idm.sweptTime == null) continue;
      const x1Raw = mapper.timeToX(idm.originTime);
      const x2Raw = mapper.timeToX(idm.sweptTime);
      const y = mapper.priceToY(idm.price);
      if (y == null || y < -10 || y > plotH + 10) continue;
      if (x1Raw == null && x2Raw == null) continue;

      const x1 = Math.max(0, Math.min(plotRight, x1Raw ?? 0));
      const x2 = Math.max(0, Math.min(plotRight, x2Raw ?? plotRight));
      if (x2 < 0 || x1 > plotRight) continue;

      ctx.strokeStyle = hexToRgba(colIdm, 0.44 * op);
      ctx.lineWidth = 0.85;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(x1, y);
      ctx.lineTo(x2, y);
      ctx.stroke();
      ctx.setLineDash([]);

      drawCrossMarker(x2, y, colIdm, 0.78 * op, 3.0);

      if (showLabels && Math.abs(x2 - x1) >= 24) {
        // Bullish trend IDM sits below price -> label below; bearish IDM sits above -> label above
        const placeAbove = idm.direction === 'bearish';
        drawCenteredMicroLabel('IDM', (x1 + x2) / 2, y, placeAbove, colIdm, Math.max(0.48, 0.72 * opacity));
      }
    }
  }

  // 3. Current Protected Structural Level (Strong Low/High) & Confirmed Target (Weak High/Low)
  if (showProtectedLevel) {
    if (result.protectedLevel) {
      const y = mapper.priceToY(result.protectedLevel.price);
      if (y != null && y >= 6 && y <= plotH - 6) {
        const x1Raw = mapper.timeToX(result.protectedLevel.time);
        const x1 = Math.max(0, Math.min(plotRight - 24, x1Raw ?? 0));
        const col = result.trend === 'bullish' ? colBull : colBear;
        const tag = result.trend === 'bullish' ? 'Strong L' : 'Strong H';

        ctx.strokeStyle = hexToRgba(col, 0.45 * op);
        ctx.lineWidth = 0.9;
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        ctx.moveTo(x1, y);
        ctx.lineTo(plotRight, y);
        ctx.stroke();
        ctx.setLineDash([]);

        if (showLabels) {
          placer.drawRightTag(ctx, tag, col, plotRight - 2, y - 2, plotH, 0.16 * op, Math.max(0.55, 0.84 * opacity));
        }
      }
    }

    if (result.confirmedTarget) {
      const y = mapper.priceToY(result.confirmedTarget.price);
      if (y != null && y >= 6 && y <= plotH - 6) {
        const x1Raw = mapper.timeToX(result.confirmedTarget.time);
        const x1 = Math.max(0, Math.min(plotRight - 24, x1Raw ?? 0));
        const col = result.trend === 'bullish' ? colBull : colBear;
        const tag = result.trend === 'bullish' ? 'Weak H' : 'Weak L';

        ctx.strokeStyle = hexToRgba(col, 0.42 * op);
        ctx.lineWidth = 0.85;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(x1, y);
        ctx.lineTo(plotRight, y);
        ctx.stroke();
        ctx.setLineDash([]);

        if (showLabels) {
          placer.drawRightTag(ctx, tag, col, plotRight - 2, y - 2, plotH, 0.15 * op, Math.max(0.52, 0.8 * opacity));
        }
      }
    }
  }

  // 4. Live Active (Unswept) Inducement — the highest-priority actionable liquidity trap
  if (showActiveIdm && result.activeIdm) {
    const idm = result.activeIdm;
    const y = mapper.priceToY(idm.price);
    if (y != null && y >= 4 && y <= plotH - 4) {
      const x1Raw = mapper.timeToX(idm.originTime);
      const x1 = Math.max(0, Math.min(plotRight - 16, x1Raw ?? 0));

      ctx.strokeStyle = hexToRgba(colIdm, Math.min(1, 0.88 * opacity));
      ctx.lineWidth = 1.25;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      ctx.moveTo(x1, y);
      ctx.lineTo(plotRight, y);
      ctx.stroke();
      ctx.setLineDash([]);

      // Crisp origin ring at exact IDM pullback candle wick
      if (x1Raw != null && x1Raw >= 0 && x1Raw <= plotRight) {
        ctx.fillStyle = '#0F1117';
        ctx.strokeStyle = hexToRgba(colIdm, Math.min(1, 0.95 * opacity));
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(x1Raw, y, 2.7, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      if (showLabels) {
        const tag = idm.direction === 'bullish' ? 'IDM ↓' : 'IDM ↑';
        placer.drawRightTag(
          ctx,
          tag,
          colIdm,
          plotRight - 2,
          y - 2,
          plotH,
          0.32 * op,
          Math.max(0.75, 0.96 * opacity)
        );
      }
    }
  }

  ctx.restore();
}

function renderMsnrStorylineHud(
  ctx: CanvasRenderingContext2D,
  mapper: CanvasMapper,
  storyline: MsnrStorylineRow[],
  plotRight: number,
  opacity: number,
  focusMode: MsnrFocusMode,
  latestTs: MsnrTurtleSoupEvent | null
) {
  if (storyline.length === 0) return;
  const rows = storyline.slice(0, 4);
  const padX = 9;
  const padY = 6;
  const headerH = 15;
  const rowH = 16;
  const tsFooterH = latestTs ? 19 : 0;
  const boxH = padY * 2 + headerH + rows.length * rowH + tsFooterH;

  ctx.save();
  ctx.font = '600 9.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
  const headerTitle = focusMode === 'topdown' ? 'MSNR TOP-DOWN' : 'MSNR STORYLINE';
  let maxTextW = ctx.measureText(headerTitle).width + 24;

  const formattedRows = rows.map((r) => {
    const biasTxt = r.bias === 'bull' ? 'BULL' : r.bias === 'bear' ? 'BEAR' : 'NEUT';
    const tgtTxt =
      r.targetPrice != null
        ? `→ ${formatPrice(r.targetPrice, mapper.symbol, mapper.invertJpyUsd)}`
        : r.sourcePrice != null
          ? `@ ${formatPrice(r.sourcePrice, mapper.symbol, mapper.invertJpyUsd)}`
          : `${r.freshCount} fresh`;
    const fullLine = `${r.timeframe}  ${biasTxt}  ${tgtTxt}`;
    const w = ctx.measureText(fullLine).width + 18;
    if (w > maxTextW) maxTextW = w;
    return { row: r, biasTxt, tgtTxt };
  });

  let tsLeftTxt = '';
  let tsRightTxt = '';
  if (latestTs) {
    const dirLbl = latestTs.side === 'bull' ? 'BULL' : 'BEAR';
    tsLeftTxt = `${latestTs.mssConfirmed ? 'TS ✓' : 'TS'} ${latestTs.sourceTf} ${dirLbl}`;
    tsRightTxt = `SL ${formatPrice(latestTs.sweepExtreme, mapper.symbol, mapper.invertJpyUsd)}`;
    const tsW = ctx.measureText(`${tsLeftTxt}  ${tsRightTxt}`).width + 14;
    if (tsW > maxTextW) maxTextW = tsW;
  }

  const boxW = Math.min(252, Math.max(162, Math.ceil(maxTextW + padX * 2)));
  const x = Math.max(10, plotRight - boxW - 10);
  const y = 10;

  ctx.fillStyle = `rgba(13, 15, 20, ${Math.min(0.88, 0.82 * opacity + 0.12).toFixed(3)})`;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.11)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x, y, boxW, boxH, 6);
  ctx.fill();
  ctx.stroke();

  // Header
  ctx.fillStyle = '#9598A1';
  ctx.font = '700 8.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(headerTitle, x + padX, y + padY + 6);

  if (focusMode === 'topdown') {
    ctx.fillStyle = '#38BDF8';
    ctx.font = '700 8px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('HTF → 15m', x + boxW - padX, y + padY + 6);
  }

  // Rows
  let ry = y + padY + headerH + rowH / 2;
  for (const item of formattedRows) {
    const { row, biasTxt, tgtTxt } = item;
    const biasColor =
      row.bias === 'bull' ? '#26A69A' : row.bias === 'bear' ? '#F23645' : '#9598A1';

    // Timeframe tag
    ctx.fillStyle = '#D1D4DC';
    ctx.font = '700 9.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(row.timeframe, x + padX, ry);

    // Bias pill
    ctx.fillStyle = biasColor;
    ctx.font = '700 9.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.fillText(biasTxt, x + padX + 34, ry);

    // Next fresh target / source price (right-aligned, tabular)
    ctx.fillStyle = '#E5E7EB';
    ctx.font = '500 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(tgtTxt, x + boxW - padX, ry);

    ry += rowH;
  }

  // Recent Turtle Soup confirmation footer
  if (latestTs) {
    const divY = y + padY + headerH + rows.length * rowH + 2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + padX, divY);
    ctx.lineTo(x + boxW - padX, divY);
    ctx.stroke();

    const tsColor = latestTs.side === 'bull' ? '#10B981' : '#F43F5E';
    const tsY = divY + 10;
    ctx.fillStyle = tsColor;
    ctx.font = '700 9px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(tsLeftTxt, x + padX, tsY);

    ctx.fillStyle = '#D1D4DC';
    ctx.font = '500 9px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(tsRightTxt, x + boxW - padX, tsY);
  }

  ctx.restore();
}

function renderMsnrTurtleSoups(
  ctx: CanvasRenderingContext2D,
  mapper: CanvasMapper,
  turtleSoups: MsnrTurtleSoupEvent[],
  plotRight: number,
  plotH: number,
  opacity: number,
  isCompact: boolean,
  bullColor: string,
  bearColor: string
) {
  if (turtleSoups.length === 0) return;

  ctx.save();
  ctx.font = '700 9px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const placed: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];

  for (const ts of turtleSoups) {
    const xSweep = mapper.timeToX(ts.sweepTime);
    const yExt = mapper.priceToY(ts.sweepExtreme);
    const yLvl = mapper.priceToY(ts.reclaimedLevel);
    if (xSweep == null || yExt == null) continue;
    if (xSweep < 6 || xSweep > plotRight - 6 || yExt < 4 || yExt > plotH - 4) continue;

    const isBear = ts.side === 'bear';
    const color = isBear ? bearColor : bullColor;
    const alpha = Math.min(0.96, 0.85 * opacity + 0.14);

    // Subtle liquidity-sweep bracket at exact swept & reclaimed level
    if (yLvl != null && yLvl >= 6 && yLvl <= plotH - 6) {
      ctx.strokeStyle = hexToRgba(color, alpha * 0.55);
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(Math.max(4, xSweep - 16), yLvl);
      ctx.lineTo(Math.min(plotRight - 4, xSweep + 14), yLvl);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Crisp dot right on the exact sweep wick extreme (SL anchor)
    ctx.fillStyle = hexToRgba(color, alpha);
    ctx.beginPath();
    ctx.arc(xSweep, yExt, ts.mssConfirmed ? 2.8 : 2.2, 0, Math.PI * 2);
    ctx.fill();

    // Label text
    const label = isCompact
      ? ts.mssConfirmed
        ? 'TS✓'
        : 'TS'
      : ts.isHtfPoiSweep
        ? `${ts.mssConfirmed ? 'TS ✓' : 'TS'} ${ts.sourceTf}`
        : ts.mssConfirmed
          ? 'TS ✓'
          : 'TS';

    const padX = isCompact ? 4.5 : 6;
    const pillH = 15;
    const textW = ctx.measureText(label).width;
    const pillW = Math.ceil(textW + padX * 2);

    const cx = Math.max(pillW / 2 + 4, Math.min(plotRight - pillW / 2 - 4, xSweep));
    let cy = isBear ? Math.max(12, yExt - 17) : Math.min(plotH - 12, yExt + 17);

    // Avoid pill overlap if two sweeps cluster tightly
    for (let tries = 0; tries < 4; tries++) {
      const hit = placed.some(
        (b) =>
          !(
            cx + pillW / 2 + 2 < b.x1 ||
            cx - pillW / 2 - 2 > b.x2 ||
            cy + pillH / 2 + 2 < b.y1 ||
            cy - pillH / 2 - 2 > b.y2
          )
      );
      if (!hit) break;
      cy = isBear ? Math.max(12, cy - 17) : Math.min(plotH - 12, cy + 17);
    }
    placed.push({
      x1: cx - pillW / 2,
      y1: cy - pillH / 2,
      x2: cx + pillW / 2,
      y2: cy + pillH / 2,
    });

    // Stem connecting sweep extreme to pill
    ctx.strokeStyle = hexToRgba(color, alpha * 0.65);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(xSweep, yExt);
    ctx.lineTo(cx, isBear ? cy + pillH / 2 : cy - pillH / 2);
    ctx.stroke();

    // Pill background & border
    ctx.fillStyle = `rgba(13, 16, 23, ${(0.92 * alpha).toFixed(3)})`;
    ctx.strokeStyle = hexToRgba(color, ts.mssConfirmed ? alpha : alpha * 0.72);
    ctx.lineWidth = ts.mssConfirmed ? 1.35 : 1;
    ctx.beginPath();
    ctx.roundRect(cx - pillW / 2, cy - pillH / 2, pillW, pillH, 4);
    ctx.fill();
    ctx.stroke();

    // Pill text
    ctx.fillStyle = hexToRgba(color, alpha);
    ctx.fillText(label, cx, cy + 0.5);
  }

  ctx.restore();
}

function renderMsnrKeyLevelsOverlay(
  ctx: CanvasRenderingContext2D,
  mapper: CanvasMapper,
  ind: IndicatorInstance,
  timeframe: Timeframe,
  msnrMtfCandles: Partial<Record<Timeframe, Candle[]>> | null | undefined,
  layout: PAOverlayLayout
) {
  const rawSwing = Number(ind.params.swingLength ?? 0);
  const swingLength = Number.isFinite(rawSwing) && rawSwing > 0 ? Math.max(1, Math.min(12, Math.round(rawSwing))) : 0;
  const rawPreset = String(ind.params.sensitivityPreset ?? 'auto');
  const sensitivityPreset: 'auto' | 'tight' | 'major' =
    rawPreset === 'tight' || rawPreset === 'major' ? rawPreset : 'auto';
  const maxLevels = Math.max(1, Math.min(60, Math.round(Number(ind.params.maxLevels) || 12)));
  const opacity = Math.max(0.2, Math.min(1.0, Number(ind.params.opacity ?? 75) / 100));
  const showSR = ind.params.showSR !== false;
  const showFlip = ind.params.showFlip !== false;
  const showGap = ind.params.showGap !== false;
  const showOcl = ind.params.showOcl !== false;
  const showQm = ind.params.showQm !== false;
  const showStrongOb = Boolean(ind.params.showStrongOb);
  const showUnfresh = Boolean(ind.params.showUnfresh);
  const showMiss = ind.params.showMiss !== false;
  const showPriceTag = ind.params.showPriceTag !== false;
  const showTimeframeTag = ind.params.showTimeframeTag !== false;
  const showStoryline = ind.params.showStoryline !== false;
  const focusMode: MsnrFocusMode =
    String(ind.params.focusMode ?? 'topdown') === 'all' ? 'all' : 'topdown';
  const showHtfPoiZones = ind.params.showHtfPoiZones !== false;
  const showTurtleSoup = Boolean(ind.params.showTurtleSoup);
  const turtleSoupRequireMss = ind.params.turtleSoupRequireMss !== false;
  const mtfMaxPerTf = Math.max(1, Math.min(20, Math.round(Number(ind.params.mtfMaxPerTf ?? 6))));

  const higherTfs = resolveMsnrHigherTimeframes(ind.params, timeframe);
  const mtfMap = msnrMtfCandles ?? {};
  const mtfSig = higherTfs
    .map((tf) => {
      const arr = mtfMap[tf];
      if (!arr || arr.length === 0) return `${tf}:0`;
      const last = arr[arr.length - 1];
      return `${tf}:${arr.length}:${last.time}:${last.close}`;
    })
    .join('|');

  const opts = {
    ...(swingLength > 0 ? { swingLength } : {}),
    maxLevels,
    showSR,
    showFlip,
    showGap,
    showOcl,
    showQm,
    showStrongOb,
    onlyValid: true,
    showUnfresh,
    includeHistorical: false,
  };

  const result = memoizeCandleCalc(
    mapper.candles,
    `${mapper.symbol}:msnr_mtf:${timeframe}:${focusMode}:${sensitivityPreset}:${showTurtleSoup}:${turtleSoupRequireMss}:${swingLength}:${maxLevels}:${showSR}:${showFlip}:${showGap}:${showOcl}:${showQm}:${showStrongOb}:${showUnfresh}:${mtfMaxPerTf}:${mtfSig}`,
    () =>
      calcMultiTimeframeMsnr({
        symbol: mapper.symbol,
        activeTimeframe: timeframe,
        activeCandles: mapper.candles,
        htfCandlesByTf: mtfMap,
        higherTimeframes: higherTfs,
        includeActiveTf: true,
        options: opts,
        htfMaxLevelsPerTf: mtfMaxPerTf,
        focusMode,
        sensitivityPreset,
        detectTurtleSoup: showTurtleSoup,
        turtleSoupRequireMss,
        maxTurtleSoups: 6,
      })
  );

  const { levels, storyline, turtleSoups } = result;
  const { placer, plotRight, plotH, fillScale, isCompact } = layout;

  // Pick most recent Turtle Soup within last 30 bars for HUD highlight
  const nBars = mapper.candles.length;
  const latestRecentTs =
    showTurtleSoup && turtleSoups.length > 0 && nBars - 1 - turtleSoups[turtleSoups.length - 1].reclaimIdx <= 30
      ? turtleSoups[turtleSoups.length - 1]
      : null;

  const hasStorylineHud = showStoryline && !isCompact && storyline.length > 0;
  const hudRowsCount = Math.min(4, storyline.length);
  const hudBoxH = hasStorylineHud ? 12 + 15 + hudRowsCount * 16 + (latestRecentTs ? 19 : 0) : 0;
  const hudBottomY = hasStorylineHud ? 10 + hudBoxH + 22 : 0;
  const hudAvoidX = hasStorylineHud ? Math.max(80, plotRight - 266) : plotRight - 2;

  const colRes = ind.colors.resistance || '#F23645';
  const colSup = ind.colors.support || '#089981';
  const colFlip = ind.colors.flip || '#29B6F6';
  const colGap = ind.colors.gap || '#FF9800';
  const colOcl = ind.colors.ocl || '#AB47BC';
  const colQm = ind.colors.qm || '#FBC02D';
  const colOb = ind.colors.ob || '#2962FF';

  if (levels.length === 0) {
    if (showTurtleSoup && turtleSoups.length > 0) {
      renderMsnrTurtleSoups(ctx, mapper, turtleSoups, plotRight, plotH, opacity, isCompact, colSup, colRes);
    }
    if (hasStorylineHud) {
      renderMsnrStorylineHud(ctx, mapper, storyline, plotRight, opacity, focusMode, latestRecentTs);
    }
    return;
  }

  ctx.save();

  for (const lv of levels) {
    const y = mapper.priceToY(lv.price);
    if (y == null || y < 8 || y > plotH - 8) continue;

    const lvTf = lv.timeframe ?? timeframe;
    const isHtf = lvTf !== timeframe;
    const isMacroHtf = lvTf === '1D' || lvTf === '1W' || lvTf === '1M';
    const isActivePoi = Boolean(lv.isHtfPoi);
    const isActiveTap = Boolean(lv.activeTap);
    const isRefined = Boolean(lv.isRefined) && !isActivePoi;
    // Do NOT dim an actively tapped HTF POI — it's literally in play for Turtle Soup!
    const isUnfresh = lv.used && !lv.invalidated && !isActiveTap;

    const rawStartX = mapper.timeToX(lv.originTime);
    // If an HTF level originated before the visible LTF window, span from the left edge cleanly
    const startX = rawStartX != null ? Math.max(0, rawStartX) : 0;
    const endX = plotRight;
    if (endX <= startX + 3 || startX > plotRight - 10) continue;

    let color = colRes;
    let dash: number[] = [];
    let lineWidth = isActivePoi ? (isHtf ? 1.55 : 1.35) : isMacroHtf ? 1.35 : isHtf ? 1.15 : 0.95;

    if (lv.kind === 'R') {
      color = colRes;
    } else if (lv.kind === 'S') {
      color = colSup;
    } else if (lv.kind === 'RBS' || lv.kind === 'SBR') {
      color = colFlip;
      dash = isActivePoi ? [] : [5, 3];
    } else if (lv.kind === 'GAP_BULL' || lv.kind === 'GAP_BEAR') {
      color = colGap;
      lineWidth = Math.max(lineWidth, 1.15);
    } else if (lv.kind === 'OCL_BULL' || lv.kind === 'OCL_BEAR') {
      color = colOcl;
      lineWidth = Math.max(lineWidth, 1.05);
    } else if (lv.kind === 'QM_BULL' || lv.kind === 'QM_BEAR') {
      color = colQm;
      lineWidth = Math.max(lineWidth, 1.2);
    } else if (lv.kind === 'OB_BULL' || lv.kind === 'OB_BEAR') {
      color = colOb;
      lineWidth = Math.max(lineWidth, 1.05);
    }

    // Authentic MSNR convention: Fresh = solid, Unfresh (wick-touched, non-active) = dashed & softer alpha
    if (isUnfresh) {
      dash = [3, 4];
    }

    const freshnessScale = isUnfresh ? 0.58 : 1.0;
    const htfAlphaBoost = isActivePoi ? 1.15 : isRefined ? 1.08 : isMacroHtf ? 1.1 : isHtf ? 1.04 : 0.92;
    const lineAlpha = Math.min(0.95, 0.8 * opacity * freshnessScale * htfAlphaBoost);
    const tagTextAlpha = Math.max(0.5, Math.min(0.96, 0.96 * opacity * freshnessScale));
    const tagBorderAlpha = (isActivePoi ? 0.42 : isRefined ? 0.34 : 0.24) * opacity * freshnessScale;

    // 1. Shaded HTF POI Liquidity Area (exact body close <-> exact wick invalidation)
    if (showHtfPoiZones && isActivePoi && lv.poiZoneTop != null && lv.poiZoneBottom != null) {
      const yTop = mapper.priceToY(lv.poiZoneTop);
      const yBot = mapper.priceToY(lv.poiZoneBottom);
      if (yTop != null && yBot != null) {
        const rawTop = Math.min(yTop, yBot);
        const rawBot = Math.max(yTop, yBot);
        const rawH = rawBot - rawTop;
        const maxPoiBandPx = plotH * 0.28;
        if (rawH >= 2 && rawH <= maxPoiBandPx) {
          const poiFillAlpha = (isActiveTap ? 0.135 : isHtf ? 0.095 : 0.075) * opacity * fillScale;
          ctx.fillStyle = hexToRgba(color, poiFillAlpha);
          ctx.fillRect(startX, rawTop, endX - startX, rawH);

          // Dashed outer wick liquidity boundary at exact invalidationPrice
          const yInv = mapper.priceToY(lv.invalidationPrice);
          if (yInv != null && Math.abs(yInv - y) >= 2 && yInv >= 6 && yInv <= plotH - 6) {
            ctx.strokeStyle = hexToRgba(color, Math.min(0.45, 0.42 * opacity));
            ctx.lineWidth = 0.85;
            ctx.setLineDash([2, 3]);
            ctx.beginPath();
            ctx.moveTo(startX, yInv);
            ctx.lineTo(endX, yInv);
            ctx.stroke();
            ctx.setLineDash([]);
          }
        }
      }
    } else if (
      lv.kind === 'OB_BULL' ||
      lv.kind === 'OB_BEAR' ||
      lv.kind === 'GAP_BULL' ||
      lv.kind === 'GAP_BEAR'
    ) {
      // Subtle zone shading for Strong OB and GAP pockets
      const yTop = mapper.priceToY(lv.zoneTop);
      const yBot = mapper.priceToY(lv.zoneBottom);
      if (yTop != null && yBot != null) {
        const zTop = Math.min(yTop, yBot);
        const zH = Math.max(2, Math.abs(yBot - yTop));
        const zoneAlpha =
          lv.kind === 'GAP_BULL' || lv.kind === 'GAP_BEAR'
            ? 0.1 * opacity * fillScale * freshnessScale
            : 0.08 * opacity * fillScale * freshnessScale;
        ctx.fillStyle = hexToRgba(color, zoneAlpha);
        ctx.fillRect(startX, zTop, endX - startX, zH);
      }
    }

    // 2. Crisp horizontal MSNR level line at exact f64 price
    ctx.strokeStyle = hexToRgba(color, lineAlpha);
    ctx.lineWidth = lineWidth;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(startX, y);
    ctx.lineTo(endX, y);
    ctx.stroke();
    ctx.setLineDash([]);

    // 3. Origin anchor markers for QM, OCL, GAP, and Refined LTF levels
    if (rawStartX != null && rawStartX >= 2 && rawStartX <= plotRight - 6) {
      if (isRefined) {
        // Crisp diamond anchor marking an LTF refinement inside an HTF POI
        ctx.fillStyle = hexToRgba(color, lineAlpha);
        ctx.beginPath();
        ctx.moveTo(rawStartX, y - 3.2);
        ctx.lineTo(rawStartX + 3.2, y);
        ctx.lineTo(rawStartX, y + 3.2);
        ctx.lineTo(rawStartX - 3.2, y);
        ctx.closePath();
        ctx.fill();
      } else if (lv.kind === 'QM_BULL' || lv.kind === 'QM_BEAR') {
        ctx.fillStyle = hexToRgba(color, lineAlpha);
        ctx.beginPath();
        ctx.arc(rawStartX, y, 2.3, 0, Math.PI * 2);
        ctx.fill();
      } else if (
        lv.kind === 'OCL_BULL' ||
        lv.kind === 'OCL_BEAR' ||
        lv.kind === 'GAP_BULL' ||
        lv.kind === 'GAP_BEAR'
      ) {
        ctx.strokeStyle = hexToRgba(color, lineAlpha);
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(rawStartX, y - 3.5);
        ctx.lineTo(rawStartX, y + 3.5);
        ctx.stroke();
      }
    }

    // 4. Crisp right-edge label with TF, KEY/REF role, level type, confluence/MISS, and exact price
    const parts: string[] = [];
    if (showTimeframeTag || isHtf || isActivePoi) {
      parts.push(lvTf);
    }
    if (isActivePoi) {
      parts.push(isActiveTap ? 'KEY⚡' : 'KEY');
    } else if (isRefined) {
      parts.push('REF');
    }
    parts.push(lv.label);
    if (lv.confluenceTfs && lv.confluenceTfs.length > 0 && !isCompact && !isActivePoi) {
      parts.push(`+${lv.confluenceTfs[0]}`);
    }
    if (showMiss && lv.isMiss && !isUnfresh && !isActiveTap) {
      parts.push('MISS');
    } else if (isUnfresh) {
      parts.push('U');
    }
    const baseTag = parts.join(' ');
    const priceStr =
      showPriceTag && (!isCompact || isHtf || isActivePoi)
        ? ` · ${formatPrice(lv.price, mapper.symbol, mapper.invertJpyUsd)}`
        : '';
    const tagText = `${baseTag}${priceStr}`;
    const tagRightX = hasStorylineHud && y <= hudBottomY ? hudAvoidX : plotRight - 2;

    placer.drawRightTag(ctx, tagText, color, tagRightX, y - 3, plotH, tagBorderAlpha, tagTextAlpha);
  }

  ctx.restore();

  // 5. Render causal Turtle Soup (TS / TS ✓) confirmation markers
  if (showTurtleSoup && turtleSoups.length > 0) {
    renderMsnrTurtleSoups(
      ctx,
      mapper,
      turtleSoups,
      plotRight,
      plotH,
      opacity,
      isCompact,
      colSup,
      colRes
    );
  }

  if (hasStorylineHud) {
    renderMsnrStorylineHud(ctx, mapper, storyline, plotRight, opacity, focusMode, latestRecentTs);
  }
}

function renderAlchemistEntriesOverlay(
  ctx: CanvasRenderingContext2D,
  mapper: CanvasMapper,
  ind: IndicatorInstance,
  timeframe: Timeframe,
  smtContext: SmtContext | null | undefined,
  htfContext: HtfPoiContext | null | undefined,
  layout: PAOverlayLayout
) {
  const swingLength = Math.max(1, Math.min(8, Math.round(Number(ind.params.swingLength) || 2)));
  const minRR = Math.max(1.0, Math.min(20.0, Number(ind.params.minRR ?? 1.8)));
  const targetRR = Math.max(0, Math.min(20.0, Number(ind.params.targetRR ?? 3.0)));
  const slAtrBuffer = Math.max(0, Math.min(2.0, Number(ind.params.slAtrBuffer ?? 0.35)));
  const minRiskAtr = Math.max(0, Math.min(5.0, Number(ind.params.minRiskAtr ?? 0.8)));
  const maxRiskAtr = Math.max(1.0, Math.min(99.0, Number(ind.params.maxRiskAtr ?? 3.5)));
  const discountMax = Math.max(0.2, Math.min(1.0, Number(ind.params.discountMax ?? 65) / 100));
  const cooldownBars = Math.max(1, Math.min(50, Math.round(Number(ind.params.cooldownBars ?? 4))));
  const opacity = Math.max(0.25, Math.min(1.0, Number(ind.params.opacity ?? 80) / 100));
  const allowAsia = ind.params.allowAsia !== false;
  const allowLondon = ind.params.allowLondon !== false;
  const allowNewYorkAm = ind.params.allowNewYorkAm !== false;
  const allowNewYorkPm = ind.params.allowNewYorkPm !== false;
  const asiaStartUtc = Number(ind.params.asiaStartUtc ?? 0);
  const asiaEndUtc = Number(ind.params.asiaEndUtc ?? 5);
  const qtUtcOffset = Number(ind.params.qtUtcOffset ?? -4);
  const requireTrendBias = ind.params.requireTrendBias !== false;
  const requireRejectionConfirm = ind.params.requireRejectionConfirm !== false;
  const requireInducement = ind.params.requireInducement !== false;
  const requireSessionSetup =
    ind.params.requireSessionSetup !== undefined
      ? ind.params.requireSessionSetup !== false
      : ind.params.requireAsiaKillzone !== false;
  const requireQuarterlyTheory = ind.params.requireQuarterlyTheory !== false;
  const requireSmt = ind.params.requireSmt !== false;
  const refineFromHtf = ind.params.refineFromHtf !== false;
  const avoidHvnChop = Boolean(ind.params.avoidHvnChop);
  const showSlTp = ind.params.showSlTp !== false;
  const showBadges = ind.params.showBadges !== false;
  const showSessionTag = ind.params.showSessionTag !== false;

  const smtSig = smtContext && smtContext.candles.length > 0
    ? `${smtContext.twinSymbol}:${smtContext.inverse ? 1 : 0}:${smtContext.candles.length}:${smtContext.candles[smtContext.candles.length - 1].time}:${smtContext.candles[smtContext.candles.length - 1].close}`
    : 'none';
  const htfSig = htfContext && htfContext.candles.length > 0
    ? `${htfContext.timeframe}:${htfContext.candles.length}:${htfContext.candles[htfContext.candles.length - 1].time}:${htfContext.candles[htfContext.candles.length - 1].close}`
    : 'none';

  const result = memoizeCandleCalc(
    mapper.candles,
    `alch:${mapper.symbol}:${timeframe}:${swingLength}:${minRR}:${targetRR}:${slAtrBuffer}:${minRiskAtr}:${maxRiskAtr}:${discountMax}:${cooldownBars}:${allowAsia}:${allowLondon}:${allowNewYorkAm}:${allowNewYorkPm}:${asiaStartUtc}:${asiaEndUtc}:${qtUtcOffset}:${requireTrendBias}:${requireRejectionConfirm}:${requireInducement}:${requireSessionSetup}:${requireQuarterlyTheory}:${requireSmt}:${refineFromHtf}:${avoidHvnChop}:${showSessionTag}:${smtSig}:${htfSig}`,
    () =>
      calcAlchemistEntries(mapper.candles, {
        symbol: mapper.symbol,
        timeframe,
        swingLength,
        minRR,
        targetRR,
        slAtrBuffer,
        minRiskAtr,
        maxRiskAtr,
        discountMax,
        cooldownBars,
        allowAsia,
        allowLondon,
        allowNewYorkAm,
        allowNewYorkPm,
        asiaStartUtc,
        asiaEndUtc,
        qtUtcOffset,
        requireTrendBias,
        requireRejectionConfirm,
        requireInducement,
        requireSessionSetup,
        requireQuarterlyTheory,
        requireSmt,
        refineFromHtf,
        avoidHvnChop,
        showSessionTag,
        smtContext,
        htfContext,
      })
  );

  const { placer, plotRight, plotH, isCompact } = layout;
  const colBuy = ind.colors.buy || '#089981';
  const colSell = ind.colors.sell || '#F23645';
  const colSl = ind.colors.sl || '#F23645';
  const colTp = ind.colors.tp || '#26A69A';

  ctx.save();

  for (const sig of result.signals) {
    const x = mapper.timeToX(sig.time);
    const bar = mapper.candles[sig.idx];
    if (x == null || !bar || x < -10 || x > plotRight + 10) continue;

    const isBuy = sig.side === 'buy';
    const col = isBuy ? colBuy : colSell;
    const candleExtY = mapper.priceToY(isBuy ? bar.low : bar.high);
    if (candleExtY == null) continue;

    // 1. Sleek Directional Entry Arrow
    const arrowTipY = isBuy ? candleExtY + 4.5 : candleExtY - 4.5;
    const arrowBaseY = isBuy ? arrowTipY + 7.5 : arrowTipY - 7.5;
    const halfW = 4.6;
    ctx.fillStyle = hexToRgba(col, Math.min(0.95, 0.92 * opacity));
    ctx.strokeStyle = `rgba(13, 15, 20, ${(0.75 * opacity).toFixed(2)})`;
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(x, arrowTipY);
    ctx.lineTo(x - halfW, arrowBaseY);
    ctx.lineTo(x + halfW, arrowBaseY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 2. Refined Compact Confluence Badge
    if (showBadges) {
      const badgeY = isBuy ? arrowBaseY + 11 : arrowBaseY - 3.5;
      const badgeText = isCompact ? `${isBuy ? 'BUY' : 'SELL'} 1:${sig.rr.toFixed(1)}R` : sig.badge;
      placer.drawInlineTag(
        ctx,
        badgeText,
        col,
        x,
        badgeY,
        'center',
        plotRight,
        plotH,
        0.24 * opacity,
        Math.max(0.62, 0.92 * opacity)
      );
    }

    // 3. Quiet dashed SL and TP ticks with collision-checked price labels
    if (showSlTp) {
      const tickEndX = Math.min(plotRight - 4, x + 36);
      if (tickEndX > x + 6) {
        const ySl = mapper.priceToY(sig.slPrice);
        if (ySl != null && ySl >= 8 && ySl <= plotH - 8) {
          ctx.strokeStyle = hexToRgba(colSl, 0.58 * opacity);
          ctx.lineWidth = 0.95;
          ctx.setLineDash([2.5, 2.5]);
          ctx.beginPath();
          ctx.moveTo(x, ySl);
          ctx.lineTo(tickEndX, ySl);
          ctx.stroke();
          ctx.setLineDash([]);
          const slLabel = `SL ${formatPrice(sig.slPrice, mapper.symbol)}`;
          ctx.font = '600 8px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
          const slW = ctx.measureText(slLabel).width;
          const slX = Math.min(plotRight - slW - 4, tickEndX + 3);
          if (placer.reserveRect(slX, ySl, slW + 2, 10, plotH)) {
            ctx.fillStyle = hexToRgba(colSl, 0.78 * opacity);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(slLabel, slX, ySl);
          }
        }

        const yTp = mapper.priceToY(sig.tpPrice);
        if (yTp != null && yTp >= 8 && yTp <= plotH - 8) {
          ctx.strokeStyle = hexToRgba(colTp, 0.58 * opacity);
          ctx.lineWidth = 0.95;
          ctx.setLineDash([2.5, 2.5]);
          ctx.beginPath();
          ctx.moveTo(x, yTp);
          ctx.lineTo(tickEndX, yTp);
          ctx.stroke();
          ctx.setLineDash([]);
          const tpLabel = `TP ${formatPrice(sig.tpPrice, mapper.symbol)}`;
          ctx.font = '600 8px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
          const tpW = ctx.measureText(tpLabel).width;
          const tpX = Math.min(plotRight - tpW - 4, tickEndX + 3);
          if (placer.reserveRect(tpX, yTp, tpW + 2, 10, plotH)) {
            ctx.fillStyle = hexToRgba(colTp, 0.78 * opacity);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(tpLabel, tpX, yTp);
          }
        }
      }
    }
  }

  // Subtle muted status pill if strict SMT mode cannot find twin data
  if (result.statusNote) {
    const noteText = `Alchemist: ${result.statusNote}`;
    ctx.font = '500 9.5px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const tw = ctx.measureText(noteText).width;
    const bx = 8;
    const bh = 18;
    const by = Math.max(8, plotH - bh - 8);
    ctx.fillStyle = 'rgba(19, 23, 34, 0.76)';
    ctx.strokeStyle = 'rgba(120, 123, 134, 0.35)';
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(bx, by, tw + 12, bh, 3);
    } else {
      ctx.rect(bx, by, tw + 12, bh);
    }
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#9598A1';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(noteText, bx + 6, by + bh / 2 + 0.5);
  }

  ctx.restore();
}

export function renderChartOverlay(params: OverlayRenderParams) {
  const {
    ctx,
    mapper,
    timeframe,
    drawings,
    draftDrawing,
    measureDraft,
    selectedDrawingId,
    selectedDrawingIds,
    hoveredDrawingId = null,
    hoveredAnchorIndex = -1,
    magnetSnap = null,
    indicators,
    hideDrawings,
    hideIndicators,
    showSessionBreaks,
    strategyResult,
    replayHoverX,
    zoomBox,
    selectionBox = null,
    smtContext = null,
    htfContext = null,
    msnrMtfCandles = null,
  } = params;

  const selectedSet = new Set<string>(selectedDrawingIds ?? (selectedDrawingId ? [selectedDrawingId] : []));
  if (selectedDrawingId) selectedSet.add(selectedDrawingId);

  ctx.clearRect(0, 0, mapper.width, mapper.height);

  // Strictly clip all price-space drawings & smart-money overlays to Pane 0 (main candlestick pane)
  // so nothing ever bleeds into sub-pane oscillators, the time axis, or the right price axis!
  const clipW = mapper.plotWidth ?? Math.max(80, mapper.width - 68);
  const clipH = mapper.plotHeight ?? Math.max(80, mapper.height - 28);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, clipW, clipH);
  ctx.clip();

  const renderStaticOverlayLayer = (targetCtx: CanvasRenderingContext2D) => {
    // 1. Session Break vertical guides (midnight UTC)
    if (showSessionBreaks && mapper.candles.length > 1) {
      const breakTimes = memoizeCandleCalc(mapper.candles, `${mapper.symbol}:session_breaks`, () => {
        const times: number[] = [];
        let prevDay = -1;
        for (const c of mapper.candles) {
          const day = Math.floor(c.time / 86400);
          if (prevDay !== -1 && day !== prevDay) {
            times.push(c.time);
          }
          prevDay = day;
        }
        return times;
      });
      targetCtx.save();
      targetCtx.strokeStyle = 'rgba(42, 46, 57, 0.9)';
      targetCtx.lineWidth = 1;
      targetCtx.setLineDash([4, 4]);
      for (const t of breakTimes) {
        const x = mapper.timeToX(t);
        if (x != null && x >= 0 && x <= clipW) {
          targetCtx.beginPath();
          targetCtx.moveTo(x, 0);
          targetCtx.lineTo(x, clipH);
          targetCtx.stroke();
        }
      }
      targetCtx.restore();
    }

    // 2. Overlay Canvas Indicators (Volume Profile -> MSNR Key Levels -> SMC Inducement -> Alchemist Entries)
    if (!hideIndicators) {
      const activeCount = indicators.filter(
        (i) =>
          i.visible &&
          (i.type === 'volume_profile_nodes' ||
            i.type === 'msnr_key_levels' ||
            i.type === 'smc_inducement' ||
            i.type === 'alchemist_entries')
      ).length;
      const paLayout: PAOverlayLayout = {
        placer: new OverlayLabelPlacer(),
        plotRight: Math.max(80, clipW - 4),
        plotH: clipH,
        fillScale: activeCount >= 2 ? 0.72 : 1.0,
        isCompact: clipW < 460,
      };

      for (const ind of indicators) {
        if (ind.visible && ind.type === 'volume_profile_nodes') {
          renderVolumeProfileOverlay(targetCtx, mapper, ind, paLayout);
        }
      }
      for (const ind of indicators) {
        if (ind.visible && ind.type === 'msnr_key_levels') {
          renderMsnrKeyLevelsOverlay(targetCtx, mapper, ind, timeframe, msnrMtfCandles, paLayout);
        }
      }
      for (const ind of indicators) {
        if (ind.visible && ind.type === 'smc_inducement') {
          renderInducementOverlay(targetCtx, mapper, ind, paLayout);
        }
      }
      for (const ind of indicators) {
        if (ind.visible && ind.type === 'alchemist_entries') {
          renderAlchemistEntriesOverlay(targetCtx, mapper, ind, timeframe, smtContext, htfContext, paLayout);
        }
      }
    }

    // 3. Automated Strategy Trade Connectors
    if (strategyResult && strategyResult.symbol === mapper.symbol) {
      targetCtx.save();
      targetCtx.lineWidth = 1.5;
      targetCtx.setLineDash([4, 3]);
      for (const conn of strategyResult.connectors) {
        const x1 = mapper.timeToX(conn.entryTime);
        const y1 = mapper.priceToY(conn.entryPrice);
        const x2 = mapper.timeToX(conn.exitTime);
        const y2 = mapper.priceToY(conn.exitPrice);
        if (x1 == null || y1 == null || x2 == null || y2 == null) continue;
        targetCtx.strokeStyle = conn.profit ? 'rgba(38, 166, 154, 0.78)' : 'rgba(239, 83, 80, 0.78)';
        targetCtx.beginPath();
        targetCtx.moveTo(x1, y1);
        targetCtx.lineTo(x2, y2);
        targetCtx.stroke();
      }
      targetCtx.restore();
    }
  };

  const hasStaticWork =
    showSessionBreaks ||
    (!hideIndicators && indicators.some((i) => i.visible)) ||
    Boolean(strategyResult && strategyResult.symbol === mapper.symbol);

  if (hasStaticWork) {
    const tfm = typeof ctx.getTransform === 'function' ? ctx.getTransform() : null;
    const scaleX = tfm && tfm.a > 0 ? tfm.a : mapper.width > 0 ? ctx.canvas.width / mapper.width : 1;
    const scaleY = tfm && tfm.d > 0 ? tfm.d : mapper.height > 0 ? ctx.canvas.height / mapper.height : 1;
    const pixelW = Math.max(1, Math.round(clipW * scaleX));
    const pixelH = Math.max(1, Math.round(clipH * scaleY));
    const layer = getOrCreateIndicatorLayer(ctx.canvas, pixelW, pixelH);

    if (layer) {
      const smtSig =
        smtContext && smtContext.candles.length > 0
          ? `${smtContext.twinSymbol}:${smtContext.inverse ? 1 : 0}:${smtContext.candles.length}:${smtContext.candles[smtContext.candles.length - 1].time}:${smtContext.candles[smtContext.candles.length - 1].close}`
          : '';
      const htfSig =
        htfContext && htfContext.candles.length > 0
          ? `${htfContext.timeframe}:${htfContext.candles.length}:${htfContext.candles[htfContext.candles.length - 1].time}:${htfContext.candles[htfContext.candles.length - 1].close}`
          : '';
      const msnrMtfSig = msnrMtfCandles
        ? Object.entries(msnrMtfCandles)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([tf, arr]) =>
              arr && arr.length > 0
                ? `${tf}:${arr.length}:${arr[arr.length - 1].time}:${arr[arr.length - 1].close}`
                : `${tf}:0`
            )
            .join(',')
        : '';
      const stratSig =
        strategyResult && strategyResult.symbol === mapper.symbol
          ? `${strategyResult.symbol}:${strategyResult.connectors.length}:${strategyResult.connectors[strategyResult.connectors.length - 1]?.exitTime ?? 0}`
          : '';
      const layerSig = [
        pixelW,
        pixelH,
        mapper.symbol,
        mapper.invertJpyUsd ? 1 : 0,
        timeframe,
        showSessionBreaks ? 1 : 0,
        hideIndicators ? 1 : 0,
        buildViewportTransformSig(mapper, clipW, clipH),
        buildCandleDataSig(mapper.candles),
        buildIndicatorsSig(indicators),
        smtSig,
        htfSig,
        msnrMtfSig,
        stratSig,
      ].join('||');

      if (layer.sig !== layerSig) {
        layer.ctx.setTransform(1, 0, 0, 1, 0, 0);
        layer.ctx.clearRect(0, 0, pixelW, pixelH);
        layer.ctx.save();
        layer.ctx.scale(scaleX, scaleY);
        renderStaticOverlayLayer(layer.ctx);
        layer.ctx.restore();
        layer.sig = layerSig;
      }
      ctx.drawImage(layer.canvas, 0, 0, clipW, clipH);
    } else {
      renderStaticOverlayLayer(ctx);
    }
  }

  // 4. User Drawings sorted by zIndex
  const visibleDrawings = hideDrawings
    ? []
    : drawings
        .filter((d) => d.visible && d.visibleTimeframes.includes(timeframe))
        .sort((a, b) => a.zIndex - b.zIndex);

  for (const d of visibleDrawings) {
    renderSingleDrawing(
      ctx,
      d,
      mapper,
      selectedSet.has(d.id),
      d.id === hoveredDrawingId,
      d.id === hoveredDrawingId ? hoveredAnchorIndex : -1
    );
  }

  // 5. Draft Drawing in progress
  if (draftDrawing) {
    renderSingleDrawing(ctx, draftDrawing, mapper, true, false, -1);
    if (draftDrawing.tool === 'polyline' && draftDrawing.points.length >= 4) {
      const startP = draftDrawing.points[0];
      const curP = draftDrawing.points[draftDrawing.points.length - 1];
      const sx = mapper.timeToX(startP.time);
      const sy = mapper.priceToY(startP.price);
      const cx = mapper.timeToX(curP.time);
      const cy = mapper.priceToY(curP.price);
      if (
        sx != null && sy != null && cx != null && cy != null &&
        Math.hypot(cx - sx, cy - sy) <= 10
      ) {
        ctx.save();
        ctx.strokeStyle = '#2962FF';
        ctx.fillStyle = 'rgba(41, 98, 255, 0.25)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sx, sy, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  // 6. Live Measure Ruler
  if (measureDraft) {
    renderSingleDrawing(ctx, measureDraft, mapper, false, false, -1);
  }

  // 7. Live Magnet OHLC Snap Indicator Ring (TradingView style)
  if (magnetSnap) {
    ctx.save();
    ctx.strokeStyle = '#2962FF';
    ctx.fillStyle = 'rgba(41, 98, 255, 0.22)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(magnetSnap.x, magnetSnap.y, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(magnetSnap.x, magnetSnap.y, 2.2, 0, Math.PI * 2);
    ctx.fill();

    if (magnetSnap.kind) {
      ctx.font = '700 9px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillStyle = '#2962FF';
      ctx.textAlign = 'left';
      ctx.fillText(magnetSnap.kind, magnetSnap.x + 9, magnetSnap.y - 5);
    }
    ctx.restore();
  }

  // 8. Zoom Box selection
  if (zoomBox) {
    ctx.save();
    ctx.fillStyle = 'rgba(41, 98, 255, 0.14)';
    ctx.strokeStyle = '#2962FF';
    ctx.lineWidth = 1;
    const x = Math.min(zoomBox.x1, zoomBox.x2);
    const y = Math.min(zoomBox.y1, zoomBox.y2);
    const w = Math.abs(zoomBox.x2 - zoomBox.x1);
    const h = Math.abs(zoomBox.y2 - zoomBox.y1);
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }

  // 8b. Multi-Select Marquee Box (Ctrl + Left-Click & Drag)
  if (selectionBox) {
    ctx.save();
    const x = Math.min(selectionBox.x1, selectionBox.x2);
    const y = Math.min(selectionBox.y1, selectionBox.y2);
    const w = Math.abs(selectionBox.x2 - selectionBox.x1);
    const h = Math.abs(selectionBox.y2 - selectionBox.y1);
    ctx.fillStyle = 'rgba(41, 98, 255, 0.14)';
    ctx.strokeStyle = '#2962FF';
    ctx.lineWidth = 1.25;
    ctx.setLineDash([4, 3]);
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }

  // 9. Bar Replay Scissor Picker vertical cut line
  if (replayHoverX != null) {
    ctx.save();
    ctx.fillStyle = 'rgba(41, 98, 255, 0.09)';
    ctx.fillRect(replayHoverX, 0, Math.max(0, clipW - replayHoverX), clipH);
    ctx.strokeStyle = '#2962FF';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 3]);
    ctx.beginPath();
    ctx.moveTo(replayHoverX, 0);
    ctx.lineTo(replayHoverX, clipH);
    ctx.stroke();

    ctx.setLineDash([]);
    const badgeW = 116;
    const badgeX = Math.max(4, Math.min(clipW - badgeW - 4, replayHoverX - badgeW / 2));
    ctx.fillStyle = '#2962FF';
    ctx.fillRect(badgeX, 10, badgeW, 20);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '600 10px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Click to Replay Here', badgeX + badgeW / 2, 20.5);
    ctx.restore();
  }

  ctx.restore(); // End Pane 0 clip

  // 10. TradingView Right Price-Axis Tags (rendered cleanly OVER the right price scale so they are never clipped!)
  const axisW = mapper.width - clipW;
  if (!hideDrawings && axisW >= 44) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(clipW, 0, axisW, clipH);
    ctx.clip();

    const getContrastText = (bgColor: string) => {
      const hex = normalizeHexColor(bgColor, '#2962FF').slice(1);
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      return lum > 0.62 ? '#131722' : '#FFFFFF';
    };

    const drawAxisPriceTag = (price: number, color: string) => {
      const y = mapper.priceToY(price);
      if (y == null || !Number.isFinite(y) || y < 8 || y > clipH - 8) return;
      const lbl = formatPrice(price, mapper.symbol, mapper.invertJpyUsd);
      const tagH = 19;
      ctx.fillStyle = color;
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(clipW + 1, Math.round(y - tagH / 2), axisW - 3, tagH, 3);
      } else {
        ctx.rect(clipW + 1, Math.round(y - tagH / 2), axisW - 3, tagH);
      }
      ctx.fill();
      ctx.fillStyle = getContrastText(color);
      ctx.font = '600 10px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(lbl, clipW + 6, y + 0.5);
    };

    for (const d of visibleDrawings) {
      if (
        (d.tool === 'horizontal_line' || d.tool === 'horizontal_ray' || d.tool === 'cross_line') &&
        d.points[0]
      ) {
        if (d.style.showBorder === false || (d.style.strokeOpacity ?? 1) <= 0 || d.style.lineWidth <= 0) {
          continue;
        }
        drawAxisPriceTag(d.points[0].price, d.style.strokeColor);
      } else if (
        selectedSet.has(d.id) &&
        (d.tool === 'long_position' || d.tool === 'short_position') &&
        d.positionMeta &&
        d.points[0]
      ) {
        drawAxisPriceTag(d.positionMeta.targetPrice, '#089981');
        drawAxisPriceTag(d.points[0].price, '#2A2E39');
        drawAxisPriceTag(d.positionMeta.stopPrice, '#F23645');
      }
    }

    ctx.restore();
  }
}
