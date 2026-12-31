import {
  Candle,
  DrawingObject,
  IndicatorInstance,
  StrategyBacktestResult,
  Timeframe,
} from '../data/types';
import {
  AURA_TF_COLORS,
  AuraSelectionMode,
  FvgFillMode,
  HtfPoiContext,
  SmtContext,
  VolumeProfileMode,
  calcAlchemistEntries,
  calcAuraEntryConfirmations,
  calcAuraLiquidityAndCrt,
  calcAuraMultiTimeframeMsnr,
  calcKillzonesAndPivots,
  calcMultiTimeframeFvg,
  calcSmtDivergences,
  calcVolumeProfile,
  resolveAuraMsnrHigherTimeframes,
  resolveFvgHigherTimeframes,
} from '../indicators/priceAction';
import {
  InducementMode,
  StructureBreakMode,
  calcAuraSmcRefinements,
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

  // 5. Aura Lecture 7 Refinements: 50% Premium/Discount Equilibrium & Strictly Unmitigated OB+FVG Zones
  const showObFvg = ind.params.showObFvg !== false;
  const showEq50 = ind.params.showEquilibrium50 !== false;
  const enforce50Ob = ind.params.enforce50Ob !== false;
  if (showObFvg || showEq50) {
    const auraSmc = memoizeCandleCalc(
      mapper.candles,
      `smc_aura_ref:${mode}:${swingLength}:${minPullbackAtr}:${bosBreakMode}:${maxHistory}:${enforce50Ob}`,
      () => calcAuraSmcRefinements(mapper.candles, result, { maxOrderBlocks: 2, enforce50Filter: enforce50Ob })
    );

    if (showEq50 && auraSmc.equilibrium50) {
      const yEq = mapper.priceToY(auraSmc.equilibrium50.price);
      if (yEq != null && yEq >= 8 && yEq <= plotH - 8) {
        const xStartRaw = mapper.timeToX(auraSmc.equilibrium50.startTime);
        const xStart = Math.max(0, Math.min(plotRight - 24, xStartRaw ?? 0));
        ctx.strokeStyle = `rgba(148, 163, 184, ${(0.38 * opacity).toFixed(3)})`;
        ctx.lineWidth = 0.95;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(xStart, yEq);
        ctx.lineTo(plotRight, yEq);
        ctx.stroke();
        ctx.setLineDash([]);
        if (showLabels) {
          placer.drawRightTag(ctx, '50% EQ', '#94A3B8', plotRight - 2, yEq - 2, plotH, 0.16 * opacity, 0.72 * opacity);
        }
      }
    }

    if (showObFvg) {
      for (const ob of auraSmc.orderBlocks) {
        const yTop = mapper.priceToY(ob.top);
        const yBot = mapper.priceToY(ob.bottom);
        if (yTop == null || yBot == null) continue;
        const rawX = mapper.timeToX(ob.originTime);
        const x1 = Math.max(0, rawX ?? 0);
        if (x1 >= plotRight - 6) continue;
        const boxTop = Math.min(yTop, yBot);
        const boxH = Math.max(3, Math.abs(yBot - yTop));
        if (boxTop > plotH - 4 || boxTop + boxH < 4) continue;

        const col = ob.side === 'bull' ? colBull : colBear;
        ctx.fillStyle = hexToRgba(col, 0.11 * opacity * layout.fillScale);
        ctx.fillRect(x1, boxTop, plotRight - x1, boxH);
        ctx.strokeStyle = hexToRgba(col, 0.45 * opacity);
        ctx.lineWidth = 0.9;
        ctx.strokeRect(x1, boxTop, plotRight - x1, boxH);

        // Exact OCL boundary inside OB+FVG
        const yOcl = mapper.priceToY(ob.oclBoundary);
        if (yOcl != null && yOcl >= 6 && yOcl <= plotH - 6) {
          ctx.strokeStyle = hexToRgba(col, 0.75 * opacity);
          ctx.lineWidth = 1.05;
          ctx.setLineDash([2, 2]);
          ctx.beginPath();
          ctx.moveTo(x1, yOcl);
          ctx.lineTo(plotRight, yOcl);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        if (showLabels) {
          placer.drawRightTag(ctx, ob.label, col, plotRight - 2, boxTop + boxH / 2, plotH, 0.28 * opacity, 0.88 * opacity);
        }
      }
    }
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
  const swingLength =
    Number.isFinite(rawSwing) && rawSwing > 0 ? Math.max(1, Math.min(12, Math.round(rawSwing))) : 0;
  const rawPreset = String(ind.params.sensitivityPreset ?? 'auto');
  const sensitivityPreset: 'auto' | 'tight' | 'major' =
    rawPreset === 'tight' || rawPreset === 'major' ? rawPreset : 'auto';
  const rawSel = String(ind.params.selectionMode ?? 'first_last');
  const selectionMode: AuraSelectionMode =
    rawSel === 'best_one' || rawSel === 'all' ? rawSel : 'first_last';
  const colorMode: 'timeframe' | 'type' =
    String(ind.params.colorMode ?? 'timeframe') === 'type' ? 'type' : 'timeframe';

  const opacity = Math.max(0.2, Math.min(1.0, Number(ind.params.opacity ?? 80) / 100));
  const showAV = ind.params.showAV !== false && ind.params.showSR !== false;
  const showOcl = ind.params.showOcl !== false;
  const showFlip = ind.params.showFlip !== false;
  const showQml = ind.params.showQml !== false && ind.params.showQm !== false;
  const showCe05 = ind.params.showCe05 !== false;
  const enforce50Filter = ind.params.enforce50Filter !== false;
  const enforceTurtleSoupAV = ind.params.enforceTurtleSoupAV !== false;
  const enforceLiquidityInvalidation = ind.params.enforceLiquidityInvalidation !== false;
  const showPriceTag = ind.params.showPriceTag !== false;
  const showTimeframeTag = ind.params.showTimeframeTag !== false;

  const higherTfs = resolveAuraMsnrHigherTimeframes(ind.params, timeframe);
  const mtfMap = msnrMtfCandles ?? {};
  const mtfSig = higherTfs
    .map((tf) => {
      const arr = mtfMap[tf];
      if (!arr || arr.length === 0) return `${tf}:0`;
      const last = arr[arr.length - 1];
      return `${tf}:${arr.length}:${last.time}:${last.close}`;
    })
    .join('|');

  const result = memoizeCandleCalc(
    mapper.candles,
    `${mapper.symbol}:aura_msnr:${timeframe}:${sensitivityPreset}:${swingLength}:${selectionMode}:${enforce50Filter}:${enforceTurtleSoupAV}:${enforceLiquidityInvalidation}:${showAV}:${showOcl}:${showFlip}:${showQml}:${showCe05}:${mtfSig}`,
    () =>
      calcAuraMultiTimeframeMsnr({
        symbol: mapper.symbol,
        activeTimeframe: timeframe,
        activeCandles: mapper.candles,
        htfCandlesByTf: mtfMap,
        higherTimeframes: higherTfs,
        options: {
          ...(swingLength > 0 ? { swingLength } : {}),
          sensitivityPreset,
          selectionMode,
          enforce50Filter,
          enforceTurtleSoupAV,
          enforceLiquidityInvalidation,
          showAV,
          showOcl,
          showFlip,
          showQml,
          showCe05,
        },
      })
  );

  // Strictly unused levels only
  const unusedLevels = result.levels.filter((lv) => !lv.used && !lv.invalidated);
  if (unusedLevels.length === 0) return;

  const { placer, plotRight, plotH, isCompact } = layout;

  const colRes = ind.colors.resistance || '#F23645';
  const colSup = ind.colors.support || '#089981';
  const colFlip = ind.colors.flip || '#29B6F6';
  const colOcl = ind.colors.ocl || '#AB47BC';
  const colQm = ind.colors.qm || '#FBC02D';
  const colCe = ind.colors.ce || '#F59E0B';

  ctx.save();

  for (const lv of unusedLevels) {
    const y = mapper.priceToY(lv.price);
    if (y == null || y < 8 || y > plotH - 8) continue;

    const lvTf = lv.timeframe;
    const isHtf = lvTf !== timeframe;
    const isBest = Boolean(lv.isBestSelection);
    const isRefined = Boolean(lv.isRefined);

    const rawStartX = mapper.timeToX(lv.originTime);
    const startX = rawStartX != null ? Math.max(0, rawStartX) : 0;
    const endX = plotRight;
    if (endX <= startX + 3 || startX > plotRight - 10) continue;

    let color: string;
    if (colorMode === 'timeframe') {
      color = AURA_TF_COLORS[lvTf] || colRes;
    } else if (lv.kind === 'A') {
      color = colRes;
    } else if (lv.kind === 'V') {
      color = colSup;
    } else if (lv.kind === 'RBS' || lv.kind === 'SBR') {
      color = colFlip;
    } else if (lv.kind === 'OCL_BULL' || lv.kind === 'OCL_BEAR') {
      color = colOcl;
    } else if (lv.kind === 'QML_BULL' || lv.kind === 'QML_BEAR') {
      color = colQm;
    } else {
      color = colCe;
    }

    const dash: number[] =
      lv.kind === 'RBS' || lv.kind === 'SBR'
        ? [5, 3]
        : lv.kind === 'CE_BULL' || lv.kind === 'CE_BEAR'
          ? [3, 2]
          : [];
    const lineWidth = isBest ? (isHtf ? 1.7 : 1.45) : isHtf ? 1.3 : 1.05;
    const alphaBoost = isBest ? 1.15 : isRefined ? 1.08 : isHtf ? 1.05 : 0.92;
    const lineAlpha = Math.min(0.96, 0.82 * opacity * alphaBoost);
    const tagTextAlpha = Math.max(0.58, Math.min(0.98, 0.96 * opacity));
    const tagBorderAlpha = (isBest ? 0.45 : isRefined ? 0.35 : 0.25) * opacity;

    // 1. Crisp horizontal unused Aura MSNR key level line
    ctx.strokeStyle = hexToRgba(color, lineAlpha);
    ctx.lineWidth = lineWidth;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(startX, y);
    ctx.lineTo(endX, y);
    ctx.stroke();
    ctx.setLineDash([]);

    // 2. Origin anchor markers for Refined LTF, QML, OCL, and 0.5 CE
    if (rawStartX != null && rawStartX >= 2 && rawStartX <= plotRight - 6) {
      if (isRefined) {
        ctx.fillStyle = hexToRgba(color, lineAlpha);
        ctx.beginPath();
        ctx.moveTo(rawStartX, y - 3.2);
        ctx.lineTo(rawStartX + 3.2, y);
        ctx.lineTo(rawStartX, y + 3.2);
        ctx.lineTo(rawStartX - 3.2, y);
        ctx.closePath();
        ctx.fill();
      } else if (lv.kind === 'QML_BULL' || lv.kind === 'QML_BEAR') {
        ctx.fillStyle = hexToRgba(color, lineAlpha);
        ctx.beginPath();
        ctx.arc(rawStartX, y, 2.5, 0, Math.PI * 2);
        ctx.fill();
      } else if (lv.kind === 'OCL_BULL' || lv.kind === 'OCL_BEAR') {
        ctx.strokeStyle = hexToRgba(color, lineAlpha);
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(rawStartX, y - 3.5);
        ctx.lineTo(rawStartX, y + 3.5);
        ctx.stroke();
      }
    }

    // 3. Clean right-edge tag: e.g. "4H ★ QML+OCL · 3670.50" or "15m REF OCL+FVG · 3668.20"
    const parts: string[] = [];
    if (showTimeframeTag || isHtf) parts.push(lvTf);
    if (isRefined) parts.push('REF');
    else if (isBest) parts.push('★');
    parts.push(lv.label);
    if (lv.strengthTag && !lv.label.includes(lv.strengthTag) && lv.strengthTag !== '★' && !isCompact) {
      parts.push(lv.strengthTag);
    }
    const baseTag = parts.join(' ');
    const priceStr =
      showPriceTag && (!isCompact || isHtf || isBest)
        ? ` · ${formatPrice(lv.price, mapper.symbol, mapper.invertJpyUsd)}`
        : '';

    placer.drawRightTag(
      ctx,
      `${baseTag}${priceStr}`,
      color,
      plotRight - 2,
      y - 3,
      plotH,
      tagBorderAlpha,
      tagTextAlpha
    );
  }

  ctx.restore();
}

function renderFvgMtfOverlay(
  ctx: CanvasRenderingContext2D,
  mapper: CanvasMapper,
  ind: IndicatorInstance,
  timeframe: Timeframe,
  msnrMtfCandles: Partial<Record<Timeframe, Candle[]>> | null | undefined,
  layout: PAOverlayLayout
) {
  const opacity = Math.max(0.15, Math.min(1.0, Number(ind.params.opacity ?? 65) / 100));
  const rawFill = String(ind.params.fillMode ?? 'close');
  const fillMode: FvgFillMode = rawFill === 'wick' || rawFill === 'ce' ? rawFill : 'close';
  const minGapAtr = Math.max(0, Math.min(2.0, Number(ind.params.minGapAtr ?? 0.15)));
  const maxZonesPerTf = Math.max(1, Math.min(15, Math.round(Number(ind.params.maxZonesPerTf ?? 5))));
  const showIfvg = ind.params.showIfvg !== false;
  const showCeMidline = ind.params.showCeMidline !== false;

  const higherTfs = resolveFvgHigherTimeframes(ind.params, timeframe);
  const mtfMap = msnrMtfCandles ?? {};
  const mtfSig = higherTfs
    .map((tf) => {
      const arr = mtfMap[tf];
      if (!arr || arr.length === 0) return `${tf}:0`;
      const last = arr[arr.length - 1];
      return `${tf}:${arr.length}:${last.time}:${last.close}`;
    })
    .join('|');

  const zones = memoizeCandleCalc(
    mapper.candles,
    `${mapper.symbol}:fvg_mtf:${timeframe}:${fillMode}:${minGapAtr}:${maxZonesPerTf}:${showIfvg}:${mtfSig}`,
    () =>
      calcMultiTimeframeFvg({
        symbol: mapper.symbol,
        activeTimeframe: timeframe,
        activeCandles: mapper.candles,
        htfCandlesByTf: mtfMap,
        higherTimeframes: higherTfs,
        options: { minGapAtr, fillMode, showIfvg, maxZonesPerTf },
      })
  );

  if (zones.length === 0) return;

  const { placer, plotRight, plotH, fillScale } = layout;
  const colBull = ind.colors.bull || '#089981';
  const colBear = ind.colors.bear || '#F23645';
  const colIfvgBull = ind.colors.ifvgBull || '#38BDF8';
  const colIfvgBear = ind.colors.ifvgBear || '#F59E0B';

  ctx.save();
  for (const z of zones) {
    const yTop = mapper.priceToY(z.top);
    const yBot = mapper.priceToY(z.bottom);
    if (yTop == null || yBot == null) continue;
    const rawX = mapper.timeToX(z.originTime);
    const x1 = Math.max(0, rawX ?? 0);
    if (x1 >= plotRight - 6) continue;

    const topPx = Math.min(yTop, yBot);
    const hPx = Math.max(2, Math.abs(yBot - yTop));
    if (topPx > plotH - 4 || topPx + hPx < 4) continue;

    const isHtf = z.timeframe !== timeframe;
    const col = z.isInversion
      ? z.side === 'bull'
        ? colIfvgBull
        : colIfvgBear
      : z.side === 'bull'
        ? colBull
        : colBear;

    ctx.fillStyle = hexToRgba(col, (isHtf ? 0.14 : 0.1) * opacity * fillScale);
    ctx.fillRect(x1, topPx, plotRight - x1, hPx);

    ctx.strokeStyle = hexToRgba(col, (isHtf ? 0.48 : 0.32) * opacity);
    ctx.lineWidth = isHtf ? 1.0 : 0.8;
    if (z.isInversion) ctx.setLineDash([4, 3]);
    ctx.strokeRect(x1, topPx, plotRight - x1, hPx);
    ctx.setLineDash([]);

    if (showCeMidline && hPx >= 8) {
      const yCe = mapper.priceToY(z.ce);
      if (yCe != null) {
        ctx.strokeStyle = hexToRgba(col, 0.38 * opacity);
        ctx.lineWidth = 0.75;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(x1, yCe);
        ctx.lineTo(plotRight, yCe);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    placer.drawRightTag(ctx, z.label, col, plotRight - 2, topPx + hPx / 2, plotH, 0.22 * opacity, 0.85 * opacity);
  }
  ctx.restore();
}

function renderKillzonesPivotsOverlay(
  ctx: CanvasRenderingContext2D,
  mapper: CanvasMapper,
  ind: IndicatorInstance,
  timeframe: Timeframe,
  msnrMtfCandles: Partial<Record<Timeframe, Candle[]>> | null | undefined,
  layout: PAOverlayLayout
) {
  const opacity = Math.max(0.15, Math.min(1.0, Number(ind.params.opacity ?? 65) / 100));
  const showAsia = ind.params.showAsia !== false;
  const showLondon = ind.params.showLondon !== false;
  const showNyAm = ind.params.showNyAm !== false;
  const showNyLunch = Boolean(ind.params.showNyLunch);
  const showNyPm = ind.params.showNyPm !== false;
  const showSessionHl = ind.params.showSessionHl !== false;
  const showDailyPivots = ind.params.showDailyPivots !== false;
  const showWeeklyPivots = ind.params.showWeeklyPivots !== false;
  const showIdr2575 = ind.params.showIdr2575 !== false;
  const maxDays = Math.max(1, Math.min(7, Math.round(Number(ind.params.maxDays ?? 2))));

  const mtfMap = msnrMtfCandles ?? {};
  const dArr = mtfMap['1D'];
  const wArr = mtfMap['1W'];
  const dSig = dArr && dArr.length > 0 ? `${dArr.length}:${dArr[dArr.length - 1].close}` : '0';
  const wSig = wArr && wArr.length > 0 ? `${wArr.length}:${wArr[wArr.length - 1].close}` : '0';

  const result = memoizeCandleCalc(
    mapper.candles,
    `${mapper.symbol}:kz_piv:${timeframe}:${showAsia}:${showLondon}:${showNyAm}:${showNyLunch}:${showNyPm}:${showDailyPivots}:${showWeeklyPivots}:${showIdr2575}:${maxDays}:${dSig}:${wSig}`,
    () =>
      calcKillzonesAndPivots({
        symbol: mapper.symbol,
        activeTimeframe: timeframe,
        activeCandles: mapper.candles,
        dailyCandles: dArr,
        weeklyCandles: wArr,
        options: {
          showAsia,
          showLondon,
          showNyAm,
          showNyLunch,
          showNyPm,
          showSessionHl,
          showDailyPivots,
          showWeeklyPivots,
          showIdr2575,
          maxDays,
        },
      })
  );

  const { placer, plotRight, plotH, fillScale } = layout;
  const colByKz: Record<string, string> = {
    asia: ind.colors.asia || '#A855F7',
    london: ind.colors.london || '#38BDF8',
    ny_am: ind.colors.nyAm || '#10B981',
    ny_lunch: ind.colors.nyLunch || '#94A3B8',
    ny_pm: ind.colors.nyPm || '#F59E0B',
  };
  const colPivots = ind.colors.pivots || '#CBD5E1';

  ctx.save();

  // 1. Killzone Session Boxes + High/Low liquidity lines
  for (const s of result.sessions) {
    const x1Raw = mapper.timeToX(s.startTime);
    const x2Raw = mapper.timeToX(s.endTime);
    const yHigh = mapper.priceToY(s.high);
    const yLow = mapper.priceToY(s.low);
    if (yHigh == null || yLow == null) continue;
    if (x2Raw != null && x2Raw < 0) continue;
    if (x1Raw != null && x1Raw > plotRight) continue;

    const x1 = Math.max(0, x1Raw ?? 0);
    const x2 = Math.min(plotRight, Math.max(x1 + 4, x2Raw ?? plotRight));
    const topPx = Math.min(yHigh, yLow);
    const hPx = Math.max(2, Math.abs(yLow - yHigh));
    const col = colByKz[s.kzId] || '#38BDF8';

    ctx.fillStyle = hexToRgba(col, 0.08 * opacity * fillScale);
    ctx.fillRect(x1, topPx, x2 - x1, hPx);

    ctx.strokeStyle = hexToRgba(col, 0.28 * opacity);
    ctx.lineWidth = 0.8;
    ctx.strokeRect(x1, topPx, x2 - x1, hPx);

    // Compact session title inside top-left of box
    if (x2 - x1 >= 26 && topPx >= 10 && topPx <= plotH - 12) {
      ctx.font = '700 8.5px "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillStyle = hexToRgba(col, 0.82 * opacity);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(s.label, x1 + 3, topPx + 2);
    }

    if (showSessionHl) {
      // Session High line extending right until swept
      const hEndX = s.highSwept && s.highSweptTime != null
        ? Math.min(plotRight, mapper.timeToX(s.highSweptTime) ?? plotRight)
        : plotRight;
      if (hEndX > x1 + 4 && yHigh >= 6 && yHigh <= plotH - 6) {
        ctx.strokeStyle = hexToRgba(col, (s.highSwept ? 0.3 : 0.65) * opacity);
        ctx.lineWidth = 0.9;
        ctx.setLineDash(s.highSwept ? [2, 3] : [4, 3]);
        ctx.beginPath();
        ctx.moveTo(x1, yHigh);
        ctx.lineTo(hEndX, yHigh);
        ctx.stroke();
        ctx.setLineDash([]);
        if (!s.highSwept) {
          placer.drawRightTag(ctx, `${s.label} H`, col, plotRight - 2, yHigh - 2, plotH, 0.22 * opacity, 0.84 * opacity);
        }
      }

      // Session Low line extending right until swept
      const lEndX = s.lowSwept && s.lowSweptTime != null
        ? Math.min(plotRight, mapper.timeToX(s.lowSweptTime) ?? plotRight)
        : plotRight;
      if (lEndX > x1 + 4 && yLow >= 6 && yLow <= plotH - 6) {
        ctx.strokeStyle = hexToRgba(col, (s.lowSwept ? 0.3 : 0.65) * opacity);
        ctx.lineWidth = 0.9;
        ctx.setLineDash(s.lowSwept ? [2, 3] : [4, 3]);
        ctx.beginPath();
        ctx.moveTo(x1, yLow);
        ctx.lineTo(lEndX, yLow);
        ctx.stroke();
        ctx.setLineDash([]);
        if (!s.lowSwept) {
          placer.drawRightTag(ctx, `${s.label} L`, col, plotRight - 2, yLow - 2, plotH, 0.22 * opacity, 0.84 * opacity);
        }
      }
    }
  }

  // 2. Daily / Weekly Pivots & IDR 25%/75%
  for (const p of result.pivots) {
    const y = mapper.priceToY(p.price);
    if (y == null || y < 8 || y > plotH - 8) continue;
    const rawX = mapper.timeToX(p.startTime);
    const x1 = Math.max(0, Math.min(plotRight - 40, rawX ?? 0));

    const isIdr = p.kind === 'IDR_25' || p.kind === 'IDR_75';
    const isWeekly = p.kind === 'PWH' || p.kind === 'PWL' || p.kind === 'WO';
    const col =
      p.kind === 'IDR_25'
        ? '#10B981'
        : p.kind === 'IDR_75'
          ? '#F23645'
          : isWeekly
            ? '#F59E0B'
            : colPivots;

    ctx.strokeStyle = hexToRgba(col, (p.swept ? 0.34 : isIdr ? 0.58 : 0.65) * opacity);
    ctx.lineWidth = isWeekly ? 1.15 : 0.9;
    ctx.setLineDash(isIdr ? [2, 3] : [5, 3]);
    ctx.beginPath();
    ctx.moveTo(x1, y);
    ctx.lineTo(plotRight, y);
    ctx.stroke();
    ctx.setLineDash([]);

    placer.drawRightTag(
      ctx,
      `${p.label} · ${formatPrice(p.price, mapper.symbol, mapper.invertJpyUsd)}`,
      col,
      plotRight - 2,
      y - 2,
      plotH,
      0.24 * opacity,
      (p.swept ? 0.55 : 0.88) * opacity
    );
  }

  ctx.restore();
}

function renderAuraLiquidityCrtOverlay(
  ctx: CanvasRenderingContext2D,
  mapper: CanvasMapper,
  ind: IndicatorInstance,
  timeframe: Timeframe,
  msnrMtfCandles: Partial<Record<Timeframe, Candle[]>> | null | undefined,
  layout: PAOverlayLayout
) {
  const opacity = Math.max(0.2, Math.min(1.0, Number(ind.params.opacity ?? 75) / 100));
  const swingLength = Math.max(2, Math.min(6, Math.round(Number(ind.params.swingLength ?? 3))));
  const showEqhEql = ind.params.showEqhEql !== false;
  const showStopHunt = ind.params.showStopHunt !== false;
  const showIdmVoid = ind.params.showIdmVoid !== false;
  const showHtfCrt = ind.params.showHtfCrt !== false;

  const mtfMap = msnrMtfCandles ?? {};
  const crtSig = (['4H', '1D', '1W'] as Timeframe[])
    .map((tf) => {
      const a = mtfMap[tf];
      return a && a.length > 0 ? `${tf}:${a.length}:${a[a.length - 1].close}` : `${tf}:0`;
    })
    .join('|');

  const res = memoizeCandleCalc(
    mapper.candles,
    `${mapper.symbol}:aura_liq_crt:${timeframe}:${swingLength}:${showEqhEql}:${showStopHunt}:${showIdmVoid}:${showHtfCrt}:${crtSig}`,
    () =>
      calcAuraLiquidityAndCrt({
        symbol: mapper.symbol,
        activeTimeframe: timeframe,
        activeCandles: mapper.candles,
        htfCandlesByTf: mtfMap,
        options: { swingLength, showEqhEql, showStopHunt, showIdmVoid, showHtfCrt },
      })
  );

  const { placer, plotRight, plotH } = layout;
  const colEqh = ind.colors.eqh || '#F23645';
  const colEql = ind.colors.eql || '#089981';
  const colSh = ind.colors.stopHunt || '#F59E0B';
  const colIdm = ind.colors.idmVoid || '#A855F7';
  const colCrt = ind.colors.crt || '#38BDF8';

  ctx.save();

  // 1. EQH / EQL liquidity rails
  for (const eq of res.equalPools) {
    const y = mapper.priceToY(eq.price);
    if (y == null || y < 8 || y > plotH - 8) continue;
    const x1 = Math.max(0, mapper.timeToX(eq.startTime) ?? 0);
    const col = eq.side === 'bear' ? colEqh : colEql;
    ctx.strokeStyle = hexToRgba(col, (eq.sameColor ? 0.85 : 0.6) * opacity);
    ctx.lineWidth = eq.sameColor ? 1.25 : 0.95;
    ctx.setLineDash([3, 2]);
    ctx.beginPath();
    ctx.moveTo(x1, y);
    ctx.lineTo(plotRight, y);
    ctx.stroke();
    ctx.setLineDash([]);
    placer.drawRightTag(ctx, eq.label, col, plotRight - 2, y - 2, plotH, 0.28 * opacity, 0.9 * opacity);
  }

  // 2. IDM Liquidity Voids
  for (const iv of res.idmVoids) {
    const y = mapper.priceToY(iv.price);
    if (y == null || y < 8 || y > plotH - 8) continue;
    const x1 = Math.max(0, mapper.timeToX(iv.startTime) ?? 0);
    ctx.strokeStyle = hexToRgba(colIdm, 0.78 * opacity);
    ctx.lineWidth = 1.1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(x1, y);
    ctx.lineTo(plotRight, y);
    ctx.stroke();
    ctx.setLineDash([]);
    placer.drawRightTag(ctx, iv.label, colIdm, plotRight - 2, y - 2, plotH, 0.28 * opacity, 0.9 * opacity);
  }

  // 3. SH Liq (X) Stop Hunt pins
  for (const sh of res.stopHunts) {
    const x = mapper.timeToX(sh.sweepTime);
    const y = mapper.priceToY(sh.sweepPrice);
    if (x == null || y == null || x < 4 || x > plotRight - 4 || y < 6 || y > plotH - 6) continue;
    ctx.fillStyle = hexToRgba(colSh, 0.9 * opacity);
    ctx.beginPath();
    ctx.arc(x, y, sh.wickOnlySweep ? 3.0 : 2.3, 0, Math.PI * 2);
    ctx.fill();
    placer.drawInlineTag(
      ctx,
      sh.label,
      colSh,
      x,
      sh.side === 'bear' ? Math.max(12, y - 12) : Math.min(plotH - 12, y + 12),
      'center',
      plotRight,
      plotH,
      0.32 * opacity,
      0.92 * opacity
    );
  }

  // 4. HTF CRT (4H / 1D / 1W) Target & Range Lines
  for (const crt of res.crtLevels) {
    const yTgt = mapper.priceToY(crt.targetPrice);
    if (yTgt == null || yTgt < 8 || yTgt > plotH - 8) continue;
    const x1 = Math.max(0, mapper.timeToX(crt.originTime) ?? 0);
    ctx.strokeStyle = hexToRgba(colCrt, (crt.fvgConfirmed ? 0.9 : 0.65) * opacity);
    ctx.lineWidth = crt.fvgConfirmed ? 1.45 : 1.05;
    ctx.setLineDash([6, 3]);
    ctx.beginPath();
    ctx.moveTo(x1, yTgt);
    ctx.lineTo(plotRight, yTgt);
    ctx.stroke();
    ctx.setLineDash([]);
    placer.drawRightTag(
      ctx,
      `${crt.label} · ${formatPrice(crt.targetPrice, mapper.symbol, mapper.invertJpyUsd)}`,
      colCrt,
      plotRight - 2,
      yTgt - 3,
      plotH,
      0.32 * opacity,
      0.94 * opacity
    );
  }

  ctx.restore();
}

function renderSmtDivergenceOverlay(
  ctx: CanvasRenderingContext2D,
  mapper: CanvasMapper,
  ind: IndicatorInstance,
  smtContext: SmtContext | null | undefined,
  layout: PAOverlayLayout
) {
  if (!smtContext || smtContext.candles.length < 12) return;

  const opacity = Math.max(0.2, Math.min(1.0, Number(ind.params.opacity ?? 85) / 100));
  const swingLength = Math.max(2, Math.min(6, Math.round(Number(ind.params.swingLength ?? 3))));
  const lookbackBars = Math.max(30, Math.min(260, Math.round(Number(ind.params.lookbackBars ?? 120))));
  const maxSignals = Math.max(1, Math.min(10, Math.round(Number(ind.params.maxSignals ?? 4))));
  const smtSig = `${smtContext.twinSymbol}:${smtContext.inverse ? 1 : 0}:${smtContext.candles.length}:${smtContext.candles[smtContext.candles.length - 1].close}`;

  const signals = memoizeCandleCalc(
    mapper.candles,
    `${mapper.symbol}:smt_div:${swingLength}:${lookbackBars}:${maxSignals}:${smtSig}`,
    () => calcSmtDivergences(mapper.candles, smtContext, { swingLength, lookbackBars, maxSignals })
  );

  if (signals.length === 0) return;

  const { placer, plotRight, plotH } = layout;
  const colBull = ind.colors.bull || '#10B981';
  const colBear = ind.colors.bear || '#F23645';

  ctx.save();
  for (const sig of signals) {
    const x1 = mapper.timeToX(sig.firstTime);
    const y1 = mapper.priceToY(sig.firstPrice);
    const x2 = mapper.timeToX(sig.secondTime);
    const y2 = mapper.priceToY(sig.secondPrice);
    if (x1 == null || y1 == null || x2 == null || y2 == null) continue;
    if (x2 < 0 || x1 > plotRight) continue;

    const col = sig.side === 'bull' ? colBull : colBear;
    ctx.strokeStyle = hexToRgba(col, 0.88 * opacity);
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 2]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.setLineDash([]);

    for (const [px, py] of [
      [x1, y1],
      [x2, y2],
    ]) {
      ctx.fillStyle = hexToRgba(col, 0.95 * opacity);
      ctx.beginPath();
      ctx.arc(px, py, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }

    placer.drawInlineTag(
      ctx,
      sig.label,
      col,
      x2,
      sig.side === 'bear' ? Math.max(12, y2 - 14) : Math.min(plotH - 12, y2 + 14),
      'center',
      plotRight,
      plotH,
      0.34 * opacity,
      0.95 * opacity
    );
  }
  ctx.restore();
}

function renderAuraEntryConfirmOverlay(
  ctx: CanvasRenderingContext2D,
  mapper: CanvasMapper,
  ind: IndicatorInstance,
  timeframe: Timeframe,
  msnrMtfCandles: Partial<Record<Timeframe, Candle[]>> | null | undefined,
  layout: PAOverlayLayout
) {
  const opacity = Math.max(0.2, Math.min(1.0, Number(ind.params.opacity ?? 80) / 100));
  const swingLength = Math.max(2, Math.min(6, Math.round(Number(ind.params.swingLength ?? 3))));
  const require50Filter = ind.params.require50Filter !== false;
  const entryModeRaw = String(ind.params.entryMode ?? 'hybrid');
  const entryMode: 'hybrid' | 'limit_refined' | 'confirm_3step' =
    entryModeRaw === 'limit_refined' || entryModeRaw === 'confirm_3step' ? entryModeRaw : 'hybrid';
  const slPips = Math.max(5, Math.min(150, Number(ind.params.slPips ?? 30)));
  const refinedSlPips = Math.max(0, Math.min(120, Number(ind.params.refinedSlPips ?? 15)));
  const targetRR = Math.max(0, Math.min(20, Number(ind.params.targetRR ?? 0)));
  const minRR = Math.max(1.0, Math.min(10, Number(ind.params.minRR ?? 2.0)));
  const enforceTurtleSoupAV = ind.params.enforceTurtleSoupAV !== false;
  const requireRefinedOnly = ind.params.requireRefinedOnly === true;
  const show50Fib = ind.params.show50Fib !== false;
  const showSignals = ind.params.showSignals !== false;
  const showSlTp = ind.params.showSlTp !== false;
  const maxSignals = Math.max(1, Math.min(16, Math.round(Number(ind.params.maxSignals ?? 6))));

  const higherTfs = resolveAuraMsnrHigherTimeframes(ind.params, timeframe);
  const mtfMap = msnrMtfCandles ?? {};
  const mtfSig = higherTfs
    .map((tf) => {
      const a = mtfMap[tf];
      return a && a.length > 0 ? `${tf}:${a.length}:${a[a.length - 1].close}` : `${tf}:0`;
    })
    .join('|');

  const res = memoizeCandleCalc(
    mapper.candles,
    `${mapper.symbol}:aura_entry:${timeframe}:${entryMode}:${swingLength}:${slPips}:${refinedSlPips}:${targetRR}:${minRR}:${require50Filter}:${enforceTurtleSoupAV}:${requireRefinedOnly}:${maxSignals}:${mtfSig}`,
    () =>
      calcAuraEntryConfirmations({
        symbol: mapper.symbol,
        activeTimeframe: timeframe,
        activeCandles: mapper.candles,
        htfCandlesByTf: mtfMap,
        higherTimeframes: higherTfs,
        options: {
          entryMode,
          swingLength,
          slPips,
          refinedSlPips,
          targetRR,
          minRR,
          require50Filter,
          enforceTurtleSoupAV,
          requireRefinedOnly,
          maxSignals,
        },
      })
  );

  const { placer, plotRight, plotH } = layout;
  const colBuy = ind.colors.buy || '#10B981';
  const colSell = ind.colors.sell || '#F23645';
  const colFib = ind.colors.fib || '#94A3B8';

  ctx.save();

  // 1. External Leg 50% Premium / Discount Fib (0 / 0.5 / 1)
  if (show50Fib && res.externalLeg) {
    const leg = res.externalLeg;
    const xStart = Math.max(0, mapper.timeToX(Math.min(leg.highTime, leg.lowTime)) ?? 0);
    const lines: Array<{ price: number; label: string; dash: number[]; alpha: number }> = [
      { price: leg.high, label: '1.0 HIGH', dash: [2, 3], alpha: 0.42 },
      { price: leg.eq50, label: '0.50 EQ (P/D)', dash: [5, 3], alpha: 0.72 },
      { price: leg.low, label: '0.0 LOW', dash: [2, 3], alpha: 0.42 },
    ];
    for (const ln of lines) {
      const y = mapper.priceToY(ln.price);
      if (y == null || y < 8 || y > plotH - 8) continue;
      ctx.strokeStyle = hexToRgba(colFib, ln.alpha * opacity);
      ctx.lineWidth = ln.label.startsWith('0.50') ? 1.15 : 0.85;
      ctx.setLineDash(ln.dash);
      ctx.beginPath();
      ctx.moveTo(xStart, y);
      ctx.lineTo(plotRight, y);
      ctx.stroke();
      ctx.setLineDash([]);
      placer.drawRightTag(ctx, ln.label, colFib, plotRight - 2, y - 2, plotH, 0.22 * opacity, ln.alpha * opacity);
    }
  }

  // 2. Aura Entry Arrows (Limit Touch on Refined LTF / QML or 3-Step Tap + Rej/Eng + Body MSS)
  if (showSignals) {
    for (const sig of res.signals) {
      const x = mapper.timeToX(sig.time);
      const bar = mapper.candles[sig.idx];
      if (x == null || !bar || x < -8 || x > plotRight + 8) continue;

      const isBuy = sig.side === 'buy';
      const col = isBuy ? colBuy : colSell;
      const anchorY = mapper.priceToY(isBuy ? bar.low : bar.high);
      if (anchorY == null) continue;

      const tipY = isBuy ? anchorY + 5 : anchorY - 5;
      const baseY = isBuy ? tipY + 8 : tipY - 8;
      ctx.fillStyle = hexToRgba(col, 0.94 * opacity);
      ctx.beginPath();
      ctx.moveTo(x, tipY);
      ctx.lineTo(x - 4.8, baseY);
      ctx.lineTo(x + 4.8, baseY);
      ctx.closePath();
      ctx.fill();

      placer.drawInlineTag(
        ctx,
        sig.label,
        col,
        x,
        isBuy ? baseY + 11 : baseY - 4,
        'center',
        plotRight,
        plotH,
        0.28 * opacity,
        0.94 * opacity
      );

      if (showSlTp) {
        const tickEnd = Math.min(plotRight - 4, x + 44);
        if (tickEnd > x + 6) {
          const ySl = mapper.priceToY(sig.slPrice);
          if (ySl != null && ySl >= 6 && ySl <= plotH - 6) {
            ctx.strokeStyle = hexToRgba(colSell, 0.72 * opacity);
            ctx.lineWidth = 1;
            ctx.setLineDash([2, 2]);
            ctx.beginPath();
            ctx.moveTo(x, ySl);
            ctx.lineTo(tickEnd, ySl);
            ctx.stroke();
            ctx.setLineDash([]);
            placer.drawInlineTag(
              ctx,
              `SL ${Math.round(sig.slPips)}p`,
              colSell,
              tickEnd + 2,
              ySl + 3,
              'left',
              plotRight,
              plotH,
              0.22 * opacity,
              0.85 * opacity
            );
          }
          const yTp = mapper.priceToY(sig.tpPrice);
          if (yTp != null && yTp >= 6 && yTp <= plotH - 6) {
            ctx.strokeStyle = hexToRgba(colBuy, 0.72 * opacity);
            ctx.lineWidth = 1;
            ctx.setLineDash([2, 2]);
            ctx.beginPath();
            ctx.moveTo(x, yTp);
            ctx.lineTo(tickEnd, yTp);
            ctx.stroke();
            ctx.setLineDash([]);
            placer.drawInlineTag(
              ctx,
              `TP ${sig.rr.toFixed(1)}R`,
              colBuy,
              tickEnd + 2,
              yTp + 3,
              'left',
              plotRight,
              plotH,
              0.22 * opacity,
              0.85 * opacity
            );
          }
        }
      }
    }
  }

  ctx.restore();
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

    // 2. Overlay Canvas Indicators (Background Sessions -> Volume Profile -> FVG -> Liquidity/CRT -> MSNR -> SMC -> SMT -> Entries)
    if (!hideIndicators) {
      const activeCount = indicators.filter((i) => i.visible).length;
      const paLayout: PAOverlayLayout = {
        placer: new OverlayLabelPlacer(),
        plotRight: Math.max(80, clipW - 4),
        plotH: clipH,
        fillScale: activeCount >= 2 ? 0.72 : 1.0,
        isCompact: clipW < 460,
      };

      for (const ind of indicators) {
        if (ind.visible && ind.type === 'ict_killzones_pivots') {
          renderKillzonesPivotsOverlay(targetCtx, mapper, ind, timeframe, msnrMtfCandles, paLayout);
        }
      }
      for (const ind of indicators) {
        if (ind.visible && ind.type === 'volume_profile_nodes') {
          renderVolumeProfileOverlay(targetCtx, mapper, ind, paLayout);
        }
      }
      for (const ind of indicators) {
        if (ind.visible && ind.type === 'fvg_mtf') {
          renderFvgMtfOverlay(targetCtx, mapper, ind, timeframe, msnrMtfCandles, paLayout);
        }
      }
      for (const ind of indicators) {
        if (ind.visible && ind.type === 'aura_liquidity_crt') {
          renderAuraLiquidityCrtOverlay(targetCtx, mapper, ind, timeframe, msnrMtfCandles, paLayout);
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
        if (ind.visible && ind.type === 'smt_divergence') {
          renderSmtDivergenceOverlay(targetCtx, mapper, ind, smtContext, paLayout);
        }
      }
      for (const ind of indicators) {
        if (ind.visible && ind.type === 'aura_entry_confirm') {
          renderAuraEntryConfirmOverlay(targetCtx, mapper, ind, timeframe, msnrMtfCandles, paLayout);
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
  if (replayHoverX != null && replayHoverX >= 0 && replayHoverX <= clipW) {
    ctx.save();
    ctx.fillStyle = 'rgba(41, 98, 255, 0.11)';
    ctx.fillRect(replayHoverX, 0, Math.max(0, clipW - replayHoverX), clipH);
    ctx.strokeStyle = '#2962FF';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 3]);
    ctx.beginPath();
    ctx.moveTo(replayHoverX, 0);
    ctx.lineTo(replayHoverX, clipH);
    ctx.stroke();

    ctx.setLineDash([]);
    const pillW = 122;
    const pillX = Math.max(4, Math.min(clipW - pillW - 4, replayHoverX - pillW / 2));
    ctx.fillStyle = '#2962FF';
    ctx.beginPath();
    ctx.roundRect(pillX, 10, pillW, 20, 4);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '600 10px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Click to Replay Here', pillX + pillW / 2, 20.5);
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
