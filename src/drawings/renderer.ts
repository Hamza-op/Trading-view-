import {
  Candle,
  DrawingObject,
  IndicatorInstance,
  StrategyBacktestResult,
  Timeframe,
} from '../data/types';
import { calcMarketStructure } from '../indicators/calculations';
import {
  MTF_LIQUIDITY_TIMEFRAMES,
  calcCRTRanges,
  calcICTConcepts,
  calcLITInducement,
  calcLiquidityAbsorption,
  calcMSNR,
  calcMTFLiquidity,
  calcSMCZones,
  calcWickStrategy,
} from '../indicators/priceAction';
import { ALL_DRAWING_TOOLS } from './catalog';
import { CanvasMapper, ScreenPoint, getDrawingAnchors, hexToRgba } from './math';
import { renderTrendDrawing } from './trend/renderTrend';
import { renderFibDrawing } from './fib/renderFib';
import { renderPatternDrawing } from './patterns/renderPatterns';
import { renderForecastingDrawing } from './forecasting/renderForecasting';
import { renderShapeDrawing } from './shapes/renderShapes';
import { renderAnnotationDrawing } from './annotations/renderAnnotations';

import { formatPrice, getTradingSession } from '../data/instruments';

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
  mtfCandles?: Partial<Record<Timeframe, Candle[]>>;
}

function renderSingleDrawing(
  ctx: CanvasRenderingContext2D,
  drawing: DrawingObject,
  mapper: CanvasMapper,
  isSelected: boolean,
  isHovered: boolean,
  hoveredAnchorIndex = -1
) {
  const pts: ScreenPoint[] = [];
  for (const p of drawing.points) {
    const x = mapper.timeToX(p.time);
    const y = mapper.priceToY(p.price);
    if (x != null && y != null) {
      pts.push({ x, y });
    }
  }
  if (pts.length === 0) return;

  const def = ALL_DRAWING_TOOLS[drawing.tool];
  const cat = def?.category;

  if (drawing.tool === 'measure') {
    renderForecastingDrawing(ctx, drawing, pts, mapper);
  } else if (cat === 'trend') {
    renderTrendDrawing(ctx, drawing, pts, mapper);
  } else if (cat === 'fib') {
    renderFibDrawing(ctx, drawing, pts, mapper);
  } else if (cat === 'patterns') {
    renderPatternDrawing(ctx, drawing, pts, mapper);
  } else if (cat === 'forecasting') {
    renderForecastingDrawing(ctx, drawing, pts, mapper);
  } else if (cat === 'shapes') {
    renderShapeDrawing(ctx, drawing, pts, mapper);
  } else if (cat === 'annotations') {
    renderAnnotationDrawing(ctx, drawing, pts, mapper);
  }

  // Draw TradingView-style control anchors when selected or hovered
  if (isSelected || isHovered) {
    const anchors = getDrawingAnchors(drawing, mapper);
    ctx.save();

    // Text selection box frame (matches TradingView text multi-select)
    if ((drawing.tool === 'text' || drawing.tool === 'anchored_text') && anchors[0] && isSelected) {
      const p0 = anchors[0];
      const fontSize = drawing.style.fontSize || 12;
      const weight = drawing.style.bold ? '700' : '500';
      const italic = drawing.style.italic ? 'italic ' : '';
      ctx.font = `${italic}${weight} ${fontSize}px "Plus Jakarta Sans", sans-serif`;
      const tw = ctx.measureText(drawing.text || 'Note').width;
      ctx.strokeStyle = drawing.locked ? '#787B86' : '#2962FF';
      ctx.lineWidth = 1.25;
      ctx.strokeRect(p0.x - 5, p0.y - fontSize - 2, tw + 10, fontSize + 8);
    }

    // For dense freehand brush/highlighter strokes, draw clean start/mid/end handles instead of every sampled point
    const isDenseFreehand =
      (drawing.tool === 'brush' || drawing.tool === 'highlighter') && anchors.length > 6;
    const handleIndices: number[] = isDenseFreehand
      ? [0, Math.floor(anchors.length / 2), anchors.length - 1]
      : anchors.map((_, idx) => idx);

    for (const i of handleIndices) {
      const a = anchors[i];
      const isHotAnchor = isHovered && hoveredAnchorIndex === i;
      const isRectEdgeMid = drawing.tool === 'rectangle' && i >= 4 && i <= 7;
      const radius = isHotAnchor ? 6 : isSelected ? 4.8 : 4;

      if (isHotAnchor) {
        ctx.fillStyle = 'rgba(41, 98, 255, 0.28)';
        ctx.beginPath();
        ctx.arc(a.x, a.y, 10, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = '#0F0F0F';
      ctx.strokeStyle = drawing.locked ? '#787B86' : isSelected || isHotAnchor ? '#2962FF' : '#9598A1';
      ctx.lineWidth = isSelected || isHotAnchor ? 2 : 1.5;

      if (isRectEdgeMid) {
        // TradingView-style rounded-square edge-midpoint resize handles
        const half = isHotAnchor ? 5 : 4.2;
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

function renderTradingSessions(
  ctx: CanvasRenderingContext2D,
  mapper: CanvasMapper,
  ind: IndicatorInstance
) {
  const candles = mapper.candles;
  if (candles.length < 2) return;

  const showAsian = ind.params.showAsian !== false;
  const showLondon = ind.params.showLondon !== false;
  const showNewYork = ind.params.showNewYork !== false;

  const asianColor = hexToRgba(ind.colors.asian || '#AB47BC', 0.08);
  const londonColor = hexToRgba(ind.colors.london || '#2962FF', 0.08);
  const nyColor = hexToRgba(ind.colors.ny || '#089981', 0.08);

  // Collect distinct UTC days in visible candles
  const dayBuckets = new Set<number>();
  for (const c of candles) {
    dayBuckets.add(Math.floor(c.time / 86400) * 86400);
  }

  ctx.save();
  ctx.font = '600 9px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';
  for (const dayStart of dayBuckets) {
    // DST-aware session hours for this exact UTC date (Europe/London & America/New_York)
    const isLondonDst = getTradingSession(dayStart + 7 * 3600) === 'London';
    const isNyDst = getTradingSession(dayStart + 12 * 3600) === 'New York';
    const lonStart = isLondonDst ? 7 : 8;
    const nyStart = isNyDst ? 12 : 13;
    const nyEnd = nyStart + 8;

    const daySessions = [
      { name: 'ASIA', startH: 0, endH: lonStart, color: asianColor, stroke: ind.colors.asian || '#AB47BC', enabled: showAsian },
      { name: 'LDN', startH: lonStart, endH: nyStart, color: londonColor, stroke: ind.colors.london || '#2962FF', enabled: showLondon },
      { name: 'NY', startH: nyStart, endH: nyEnd, color: nyColor, stroke: ind.colors.ny || '#089981', enabled: showNewYork },
    ];

    for (const s of daySessions) {
      if (!s.enabled) continue;
      const tStart = dayStart + s.startH * 3600;
      const tEnd = dayStart + s.endH * 3600;
      const x1 = mapper.timeToX(tStart);
      const x2 = mapper.timeToX(tEnd);
      if (x1 == null && x2 == null) continue;
      const left = x1 ?? 0;
      const right = x2 ?? mapper.width;
      if (right < 0 || left > mapper.width || right <= left) continue;

      ctx.fillStyle = s.color;
      ctx.fillRect(left, 0, right - left, mapper.height);
      ctx.fillStyle = hexToRgba(s.stroke, 0.75);
      ctx.fillText(s.name, left + 4, 14);
    }
  }
  ctx.restore();
}

const overlayCalcCache = new WeakMap<Candle[], Map<string, { sig: string; value: unknown }>>();

function memoizeCandleCalc<T>(candles: Candle[], key: string, compute: () => T): T {
  const len = candles.length;
  const last = len > 0 ? candles[len - 1] : null;
  const first = len > 0 ? candles[0] : null;
  const sig = `${len}|${first ? first.time : 0}|${last ? `${last.time}:${last.high}:${last.low}:${last.close}` : ''}`;
  let perArray = overlayCalcCache.get(candles);
  if (!perArray) {
    perArray = new Map();
    overlayCalcCache.set(candles, perArray);
  }
  const hit = perArray.get(key);
  if (hit && hit.sig === sig) {
    return hit.value as T;
  }
  const value = compute();
  perArray.set(key, { sig, value });
  return value;
}

function renderMarketStructure(
  ctx: CanvasRenderingContext2D,
  mapper: CanvasMapper,
  ind: IndicatorInstance
) {
  const swingLength = Math.max(2, Number(ind.params.swingLength) || 5);
  const { swings, breaks } = memoizeCandleCalc(mapper.candles, `ms:${swingLength}`, () =>
    calcMarketStructure(mapper.candles, swingLength)
  );
  const bullColor = ind.colors.bull || '#089981';
  const bearColor = ind.colors.bear || '#F23645';

  ctx.save();
  ctx.font = '600 9px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';
  ctx.textAlign = 'center';

  // Swing Highs / Lows labels
  for (const sw of swings.slice(-40)) {
    const x = mapper.timeToX(sw.time);
    const y = mapper.priceToY(sw.price);
    if (x == null || y == null || x < -20 || x > mapper.width + 20) continue;
    ctx.fillStyle = sw.isHigh ? bearColor : bullColor;
    ctx.fillText(sw.type, x, sw.isHigh ? y - 7 : y + 12);
  }

  // BOS / CHoCH horizontal break lines
  for (const br of breaks.slice(-25)) {
    const x1 = mapper.timeToX(br.fromTime);
    const x2 = mapper.timeToX(br.toTime);
    const y = mapper.priceToY(br.price);
    if (x1 == null || x2 == null || y == null) continue;
    if (x2 < 0 || x1 > mapper.width) continue;

    const col = br.direction === 'bull' ? bullColor : bearColor;
    ctx.strokeStyle = col;
    ctx.lineWidth = 1;
    ctx.setLineDash(br.kind === 'CHoCH' ? [3, 2] : [6, 3]);
    ctx.beginPath();
    ctx.moveTo(x1, y);
    ctx.lineTo(x2, y);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = col;
    ctx.fillText(br.kind, (x1 + x2) / 2, br.direction === 'bull' ? y - 4 : y + 11);
  }

  ctx.restore();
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
    borderAlpha = 0.28
  ): boolean {
    ctx.font = '600 8.5px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';
    const textW = ctx.measureText(text).width;
    const padX = 4;
    const boxW = textW + padX * 2;
    const boxH = 13;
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
        this.paintPill(ctx, rect, text, color, borderAlpha);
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
    borderAlpha = 0.24
  ): boolean {
    ctx.font = '600 8.5px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';
    const textW = ctx.measureText(text).width;
    const padX = 4;
    const boxW = textW + padX * 2;
    const boxH = 13;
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
        this.paintPill(ctx, rect, text, color, borderAlpha);
        return true;
      }
    }
    return false;
  }

  private paintPill(
    ctx: CanvasRenderingContext2D,
    r: LabelRect,
    text: string,
    color: string,
    borderAlpha: number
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
    ctx.fillStyle = 'rgba(19, 23, 34, 0.88)';
    ctx.fill();
    if (borderAlpha > 0) {
      ctx.strokeStyle = hexToRgba(color, borderAlpha);
      ctx.lineWidth = 0.75;
      ctx.stroke();
    }
    ctx.fillStyle = color;
    ctx.font = '600 8.5px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';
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

function renderMSNROverlay(
  ctx: CanvasRenderingContext2D,
  mapper: CanvasMapper,
  ind: IndicatorInstance,
  layout: PAOverlayLayout
) {
  const swingLen = Math.max(2, Number(ind.params.swingLength) || 4);
  const maxLevels = Math.min(8, Math.max(3, Number(ind.params.maxLevels) || 8));
  const rawLevels = memoizeCandleCalc(mapper.candles, `msnr:${swingLen}:${maxLevels}`, () =>
    calcMSNR(mapper.candles, swingLen, maxLevels)
  );
  if (rawLevels.length === 0) return;

  const { placer, plotRight, plotH, isCompact } = layout;
  const colS = ind.colors.support || '#089981';
  const colR = ind.colors.resistance || '#F23645';
  const colQ = ind.colors.qml || '#FBC02D';
  const colSwap = ind.colors.swap || '#29B6F6';

  // Prioritize levels closest to current price so mobile/compact screens stay clean & legible
  const lastClose = mapper.candles[mapper.candles.length - 1]?.close ?? 0;
  const sortedLevels = [...rawLevels]
    .sort((a, b) => Math.abs(a.price - lastClose) - Math.abs(b.price - lastClose))
    .slice(0, isCompact ? 4 : 6);

  ctx.save();
  for (const lv of sortedLevels) {
    const x1 = mapper.timeToX(lv.time);
    const y = mapper.priceToY(lv.price);
    if (y == null || y < 12 || y > plotH - 12) continue;
    const startX = Math.max(0, x1 ?? 0);
    if (startX > plotRight - 24) continue;

    const col =
      lv.kind === 'QML_BULL' || lv.kind === 'QML_BEAR'
        ? colQ
        : lv.kind === 'RBS' || lv.kind === 'SBR'
        ? colSwap
        : lv.kind === 'FRESH_S'
        ? colS
        : colR;

    const label = isCompact
      ? lv.kind === 'QML_BULL'
        ? 'QML ↑'
        : lv.kind === 'QML_BEAR'
        ? 'QML ↓'
        : lv.kind === 'RBS'
        ? 'RBS'
        : lv.kind === 'SBR'
        ? 'SBR'
        : lv.kind === 'FRESH_S'
        ? lv.fresh
          ? 'FRESH S'
          : 'SNR S'
        : lv.fresh
        ? 'FRESH R'
        : 'SNR R'
      : lv.kind === 'QML_BULL'
      ? 'MSNR QML ↑'
      : lv.kind === 'QML_BEAR'
      ? 'MSNR QML ↓'
      : lv.kind === 'RBS'
      ? 'MSNR RBS'
      : lv.kind === 'SBR'
      ? 'MSNR SBR'
      : lv.kind === 'FRESH_S'
      ? lv.fresh
        ? 'FRESH S'
        : `SNR S (${lv.touches})`
      : lv.fresh
      ? 'FRESH R'
      : `SNR R (${lv.touches})`;

    ctx.strokeStyle = hexToRgba(col, lv.fresh ? 0.72 : 0.42);
    ctx.lineWidth = lv.kind.startsWith('QML') ? 1.25 : 0.9;
    ctx.setLineDash(lv.kind === 'RBS' || lv.kind === 'SBR' ? [5, 3] : lv.fresh ? [] : [2, 3]);
    ctx.beginPath();
    ctx.moveTo(startX, y);
    ctx.lineTo(plotRight, y);
    ctx.stroke();
    ctx.setLineDash([]);

    placer.drawRightTag(ctx, label, col, plotRight - 2, y - 3, plotH, 0.3);
  }
  ctx.restore();
}

function renderSMCOverlay(
  ctx: CanvasRenderingContext2D,
  mapper: CanvasMapper,
  ind: IndicatorInstance,
  layout: PAOverlayLayout
) {
  const lookback = Math.max(30, Number(ind.params.lookback) || 80);
  const { orderBlocks, fvgs, dealingRange } = memoizeCandleCalc(mapper.candles, `smc:${lookback}`, () =>
    calcSMCZones(mapper.candles, lookback)
  );

  const { placer, plotRight, plotH, fillScale, isCompact } = layout;
  const bullCol = ind.colors.bull || '#089981';
  const bearCol = ind.colors.bear || '#F23645';
  const fvgBull = ind.colors.fvgBull || '#2962FF';
  const fvgBear = ind.colors.fvgBear || '#FF9800';

  const lastClose = mapper.candles[mapper.candles.length - 1]?.close ?? 0;
  const zoneCap = isCompact || fillScale < 0.6 ? 2 : 4;
  const visibleObs = [...orderBlocks]
    .sort((a, b) => Math.abs(a.mid - lastClose) - Math.abs(b.mid - lastClose))
    .slice(0, zoneCap);
  const visibleFvgs = [...fvgs]
    .sort((a, b) => Math.abs(a.ce - lastClose) - Math.abs(b.ce - lastClose))
    .slice(0, zoneCap);

  ctx.save();

  // 1. Order Blocks
  for (const ob of visibleObs) {
    const x1 = mapper.timeToX(ob.startTime);
    const yTop = mapper.priceToY(ob.top);
    const yBot = mapper.priceToY(ob.bottom);
    const yMid = mapper.priceToY(ob.mid);
    if (yTop == null || yBot == null) continue;
    const left = Math.max(0, x1 ?? 0);
    if (left >= plotRight - 10) continue;
    const col = ob.side === 'bull' ? bullCol : bearCol;
    const top = Math.min(yTop, yBot);
    const h = Math.max(3, Math.abs(yBot - yTop));

    ctx.fillStyle = hexToRgba(col, 0.12 * fillScale);
    ctx.fillRect(left, top, plotRight - left, h);
    ctx.strokeStyle = hexToRgba(col, 0.46 * Math.max(0.75, fillScale));
    ctx.lineWidth = 0.9;
    ctx.strokeRect(left, top, plotRight - left, h);

    if (yMid != null && h >= 10) {
      ctx.strokeStyle = hexToRgba(col, 0.35);
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(left, yMid);
      ctx.lineTo(plotRight, yMid);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    placer.drawInlineTag(
      ctx,
      ob.side === 'bull' ? 'OB+' : 'OB-',
      col,
      left + 4,
      top + 10,
      'left',
      plotRight,
      plotH,
      0.26
    );
  }

  // 2. Unmitigated FVGs (with 50% CE dotted line)
  for (const fvg of visibleFvgs) {
    const x1 = mapper.timeToX(fvg.startTime);
    const yTop = mapper.priceToY(fvg.top);
    const yBot = mapper.priceToY(fvg.bottom);
    const yCe = mapper.priceToY(fvg.ce);
    if (yTop == null || yBot == null) continue;
    const left = Math.max(0, x1 ?? 0);
    if (left >= plotRight - 10) continue;
    const col = fvg.side === 'bull' ? fvgBull : fvgBear;
    const top = Math.min(yTop, yBot);
    const h = Math.max(2, Math.abs(yBot - yTop));

    ctx.fillStyle = hexToRgba(col, 0.11 * fillScale);
    ctx.fillRect(left, top, plotRight - left, h);

    if (yCe != null) {
      ctx.strokeStyle = hexToRgba(col, 0.45);
      ctx.lineWidth = 0.85;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(left, yCe);
      ctx.lineTo(plotRight, yCe);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    placer.drawRightTag(ctx, fvg.side === 'bull' ? 'FVG+' : 'FVG-', col, plotRight - 2, top + 9, plotH, 0.28);
  }

  // 3. Dealing Range Equilibrium (50% Premium / Discount)
  if (ind.params.showDealingRange !== false && dealingRange) {
    const yEq = mapper.priceToY(dealingRange.eq);
    if (yEq != null && yEq >= 10 && yEq <= plotH - 10) {
      const left = Math.max(0, mapper.timeToX(dealingRange.startTime) ?? 0);
      ctx.strokeStyle = 'rgba(209, 212, 220, 0.30)';
      ctx.lineWidth = 0.9;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(left, yEq);
      ctx.lineTo(plotRight, yEq);
      ctx.stroke();
      ctx.setLineDash([]);
      placer.drawRightTag(
        ctx,
        isCompact ? 'EQ 50%' : 'EQ 50% (PREM ↑ / DISC ↓)',
        '#9598A1',
        plotRight - 2,
        yEq - 3,
        plotH,
        0.22
      );
    }
  }

  ctx.restore();
}

function renderICTOverlay(
  ctx: CanvasRenderingContext2D,
  mapper: CanvasMapper,
  ind: IndicatorInstance,
  layout: PAOverlayLayout
) {
  const { midnightOpens, oteZone, liquidityPools } = memoizeCandleCalc(mapper.candles, 'ict', () =>
    calcICTConcepts(mapper.candles)
  );
  const { placer, plotRight, plotH, fillScale, isCompact } = layout;
  const colMid = ind.colors.midnight || '#FBC02D';
  const colOte = ind.colors.ote || '#2962FF';
  const colLiq = ind.colors.liquidity || '#AB47BC';

  ctx.save();

  // 1. Daily Midnight Open (PO3 reference)
  if (ind.params.showMidnightOpen !== false) {
    const recentOpens = isCompact ? midnightOpens.slice(-2) : midnightOpens;
    for (const mo of recentOpens) {
      const x1 = mapper.timeToX(mo.startTime);
      const x2 = mapper.timeToX(mo.endTime);
      const y = mapper.priceToY(mo.price);
      if (y == null || y < 8 || y > plotH - 8) continue;
      const left = Math.max(0, x1 ?? 0);
      const right = Math.min(plotRight, x2 ?? plotRight);
      if (right <= left) continue;

      ctx.strokeStyle = hexToRgba(colMid, 0.65);
      ctx.lineWidth = 0.9;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(right, y);
      ctx.stroke();
      ctx.setLineDash([]);

      placer.drawInlineTag(
        ctx,
        isCompact ? '00:00' : '00:00 OPEN',
        colMid,
        left + 4,
        y - 3,
        'left',
        plotRight,
        plotH,
        0.25
      );
    }
  }

  // 2. Optimal Trade Entry (OTE 0.618 - 0.705 - 0.79) Golden Pocket
  if (ind.params.showOte !== false && oteZone) {
    const x1 = Math.max(0, mapper.timeToX(oteZone.startTime) ?? 0);
    const y618 = mapper.priceToY(oteZone.level618);
    const y705 = mapper.priceToY(oteZone.level705);
    const y790 = mapper.priceToY(oteZone.level790);
    if (y618 != null && y790 != null && x1 < plotRight - 10) {
      const top = Math.min(y618, y790);
      const h = Math.max(3, Math.abs(y790 - y618));
      ctx.fillStyle = hexToRgba(colOte, 0.12 * fillScale);
      ctx.fillRect(x1, top, plotRight - x1, h);
      ctx.strokeStyle = hexToRgba(colOte, 0.5);
      ctx.lineWidth = 0.9;
      ctx.strokeRect(x1, top, plotRight - x1, h);

      if (y705 != null) {
        ctx.strokeStyle = hexToRgba(colOte, 0.45);
        ctx.setLineDash([3, 2]);
        ctx.beginPath();
        ctx.moveTo(x1, y705);
        ctx.lineTo(plotRight, y705);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      const oteLabel = isCompact
        ? oteZone.direction === 'bull'
          ? 'OTE ↑'
          : 'OTE ↓'
        : `ICT OTE ${oteZone.direction === 'bull' ? 'LONG' : 'SHORT'} (0.62–0.79)`;
      placer.drawRightTag(ctx, oteLabel, colOte, plotRight - 2, top + 10, plotH, 0.32);
    }
  }

  // 3. EQH / EQL Liquidity Pools
  if (ind.params.showLiquidity !== false) {
    const visiblePools = isCompact ? liquidityPools.slice(-3) : liquidityPools;
    for (const lp of visiblePools) {
      const x1 = mapper.timeToX(lp.fromTime);
      const x2 = mapper.timeToX(lp.toTime);
      const y = mapper.priceToY(lp.price);
      if (x1 == null || x2 == null || y == null || y < 8 || y > plotH - 8) continue;
      if (x2 < 0 || x1 > plotRight) continue;

      const clampedX1 = Math.max(0, x1);
      const clampedX2 = Math.min(plotRight, x2);
      ctx.strokeStyle = hexToRgba(colLiq, 0.8);
      ctx.lineWidth = 1.1;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(clampedX1, y);
      ctx.lineTo(clampedX2, y);
      ctx.stroke();
      ctx.setLineDash([]);

      placer.drawInlineTag(
        ctx,
        isCompact ? lp.kind : `$$$ ${lp.kind}`,
        colLiq,
        (clampedX1 + clampedX2) / 2,
        lp.kind === 'EQH' ? y - 4 : y + 11,
        'center',
        plotRight,
        plotH,
        0.26
      );
    }
  }

  ctx.restore();
}

function renderCRTOverlay(
  ctx: CanvasRenderingContext2D,
  mapper: CanvasMapper,
  ind: IndicatorInstance,
  layout: PAOverlayLayout
) {
  const minRangeMult = Math.max(1.1, Number(ind.params.minRangeMult) || 1.45);
  const ranges = memoizeCandleCalc(mapper.candles, `crt:${minRangeMult}`, () =>
    calcCRTRanges(mapper.candles, minRangeMult)
  );
  if (ranges.length === 0) return;

  const { placer, plotRight, plotH, fillScale, isCompact } = layout;
  const colRange = ind.colors.range || '#29B6F6';
  const colBull = ind.colors.bullSweep || '#089981';
  const colBear = ind.colors.bearSweep || '#F23645';

  const visibleRanges = isCompact ? ranges.slice(-2) : ranges.slice(-4);

  ctx.save();

  for (const r of visibleRanges) {
    const x1 = mapper.timeToX(r.startTime);
    const x2 = mapper.timeToX(r.endTime);
    const yH = mapper.priceToY(r.crh);
    const yL = mapper.priceToY(r.crl);
    const yM = mapper.priceToY(r.mid);
    if (x1 == null || x2 == null || yH == null || yL == null) continue;
    if (x2 < 0 || x1 > plotRight) continue;

    const clampedX1 = Math.max(0, x1);
    const clampedX2 = Math.min(plotRight, x2);
    const w = Math.max(12, clampedX2 - clampedX1);
    ctx.fillStyle = hexToRgba(colRange, 0.05 * fillScale);
    ctx.fillRect(clampedX1, yH, w, Math.max(2, yL - yH));

    ctx.strokeStyle = hexToRgba(colRange, 0.6);
    ctx.lineWidth = 0.9;
    ctx.setLineDash([4, 2]);
    ctx.beginPath();
    ctx.moveTo(clampedX1, yH);
    ctx.lineTo(clampedX1 + w, yH);
    ctx.moveTo(clampedX1, yL);
    ctx.lineTo(clampedX1 + w, yL);
    ctx.stroke();

    if (yM != null) {
      ctx.strokeStyle = hexToRgba(colRange, 0.32);
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(clampedX1, yM);
      ctx.lineTo(clampedX1 + w, yM);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    placer.drawInlineTag(ctx, 'CRH', colRange, clampedX1 + 3, yH - 3, 'left', plotRight, plotH, 0.22);
    placer.drawInlineTag(ctx, 'CRL', colRange, clampedX1 + 3, yL + 10, 'left', plotRight, plotH, 0.22);

    if (r.sweepTime != null && r.sweepSide) {
      const sx = mapper.timeToX(r.sweepTime);
      if (sx != null && sx >= 4 && sx <= plotRight) {
        const isBull = r.sweepSide === 'bull';
        placer.drawInlineTag(
          ctx,
          isCompact ? (isBull ? '▲ CRT' : '▼ CRT') : isBull ? '▲ CRT SWEEP' : '▼ CRT SWEEP',
          isBull ? colBull : colBear,
          sx,
          isBull ? yL + 18 : yH - 12,
          'center',
          plotRight,
          plotH,
          0.3
        );
      }
    }
  }

  ctx.restore();
}

function renderLITOverlay(
  ctx: CanvasRenderingContext2D,
  mapper: CanvasMapper,
  ind: IndicatorInstance,
  layout: PAOverlayLayout
) {
  const swingLen = Math.max(2, Number(ind.params.swingLength) || 3);
  const setups = memoizeCandleCalc(mapper.candles, `lit:${swingLen}`, () =>
    calcLITInducement(mapper.candles, swingLen)
  );
  if (setups.length === 0) return;

  const { placer, plotRight, plotH, fillScale, isCompact } = layout;
  const colIdm = ind.colors.idm || '#FBC02D';
  const colBull = ind.colors.bullPoi || '#089981';
  const colBear = ind.colors.bearPoi || '#F23645';

  const visibleSetups = isCompact || fillScale < 0.6 ? setups.slice(-2) : setups.slice(-4);

  ctx.save();

  for (const s of visibleSetups) {
    // 1. Inducement (IDM) horizontal liquidity line
    const ix1 = mapper.timeToX(s.idmTime);
    const ix2 = s.sweepTime != null ? mapper.timeToX(s.sweepTime) : plotRight;
    const iy = mapper.priceToY(s.idmPrice);

    if (ix1 != null && iy != null && ix2 != null && ix2 >= 0 && ix1 <= plotRight && iy >= 8 && iy <= plotH - 8) {
      const startX = Math.max(0, ix1);
      ctx.strokeStyle = hexToRgba(colIdm, 0.8);
      ctx.lineWidth = 1.05;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.moveTo(startX, iy);
      ctx.lineTo(Math.min(plotRight, Math.max(startX + 24, ix2)), iy);
      ctx.stroke();
      ctx.setLineDash([]);

      const idmLabel = isCompact
        ? s.swept
          ? 'IDM ✓'
          : 'IDM'
        : s.swept
        ? 'IDM SWEPT ✓'
        : 'IDM (TRAP)';
      placer.drawInlineTag(
        ctx,
        idmLabel,
        colIdm,
        startX + 3,
        s.side === 'bull' ? iy + 10 : iy - 3,
        'left',
        plotRight,
        plotH,
        0.26
      );
    }

    // 2. Extreme POI behind Inducement
    const px1 = mapper.timeToX(s.poiStartTime);
    const pyTop = mapper.priceToY(s.poiTop);
    const pyBot = mapper.priceToY(s.poiBottom);
    if (pyTop != null && pyBot != null) {
      const left = Math.max(0, px1 ?? 0);
      if (left < plotRight - 10) {
        const col = s.side === 'bull' ? colBull : colBear;
        const h = Math.max(4, Math.abs(pyBot - pyTop));
        const top = Math.min(pyTop, pyBot);
        ctx.fillStyle = hexToRgba(col, (s.swept ? 0.16 : 0.09) * fillScale);
        ctx.fillRect(left, top, plotRight - left, h);
        ctx.strokeStyle = hexToRgba(col, 0.55);
        ctx.lineWidth = 0.9;
        ctx.strokeRect(left, top, plotRight - left, h);

        const poiLabel = isCompact
          ? s.side === 'bull'
            ? 'LIT POI ↑'
            : 'LIT POI ↓'
          : s.side === 'bull'
          ? 'LIT EXTREME POI ↑'
          : 'LIT EXTREME POI ↓';
        placer.drawRightTag(ctx, poiLabel, col, plotRight - 2, top + 9, plotH, 0.3);
      }
    }
  }

  ctx.restore();
}

function renderWickStrategyOverlay(
  ctx: CanvasRenderingContext2D,
  mapper: CanvasMapper,
  ind: IndicatorInstance,
  layout: PAOverlayLayout
) {
  const minWickRatio = Math.min(0.85, Math.max(0.25, Number(ind.params.minWickRatio) || 0.45));
  const minWickAtr = Math.min(4, Math.max(0.3, Number(ind.params.minWickAtr) || 0.85));
  const lookback = Math.max(25, Number(ind.params.lookback) || 100);
  const showMidline = ind.params.showMidline !== false;
  const showSignals = ind.params.showSignals !== false;
  const showMitigated = Boolean(ind.params.showMitigated);

  const { zones, signals } = memoizeCandleCalc(
    mapper.candles,
    `wick:${minWickRatio}:${minWickAtr}:${lookback}:${showMitigated}`,
    () =>
      calcWickStrategy(mapper.candles, {
        minWickRatio,
        minWickAtr,
        lookback,
        showMitigated,
      })
  );

  if (zones.length === 0 && signals.length === 0) return;

  const { placer, plotRight, plotH, fillScale, isCompact } = layout;
  const bullCol = ind.colors.bull || '#089981';
  const bearCol = ind.colors.bear || '#F23645';
  const ceCol = ind.colors.ce || '#FBC02D';

  const lastClose = mapper.candles[mapper.candles.length - 1]?.close ?? 0;
  const zoneCap = isCompact || fillScale < 0.6 ? 4 : 7;
  const visibleZones = [...zones]
    .sort((a, b) => Math.abs(a.ce - lastClose) - Math.abs(b.ce - lastClose))
    .slice(0, zoneCap);

  ctx.save();

  // 1. Wick Zones & 50% CE Equilibrium entry lines
  for (const z of visibleZones) {
    const x1 = mapper.timeToX(z.time);
    const x2Raw = z.mitigated ? mapper.timeToX(z.endTime) : plotRight;
    const yTop = mapper.priceToY(z.top);
    const yBot = mapper.priceToY(z.bottom);
    const yCe = mapper.priceToY(z.ce);
    if (yTop == null || yBot == null) continue;
    const left = Math.max(0, x1 ?? 0);
    const right = Math.min(plotRight, x2Raw ?? plotRight);
    if (right <= left + 2 || left >= plotRight - 6) continue;

    const col = z.side === 'bull' ? bullCol : bearCol;
    const top = Math.min(yTop, yBot);
    const h = Math.max(3, Math.abs(yBot - yTop));
    const alphaBase = z.mitigated ? 0.06 : 0.14;

    ctx.fillStyle = hexToRgba(col, alphaBase * fillScale);
    ctx.fillRect(left, top, right - left, h);

    ctx.strokeStyle = hexToRgba(col, z.mitigated ? 0.28 : 0.55);
    ctx.lineWidth = 0.9;
    ctx.strokeRect(left, top, right - left, h);

    // Highlight origin wick spine on the left edge
    if (x1 != null && x1 >= 0 && x1 <= plotRight) {
      ctx.strokeStyle = hexToRgba(col, 0.9);
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(x1, top);
      ctx.lineTo(x1, top + h);
      ctx.stroke();
    }

    // 50% Wick CE entry line
    if (showMidline && yCe != null && yCe >= 8 && yCe <= plotH - 8) {
      ctx.strokeStyle = hexToRgba(ceCol, z.mitigated ? 0.35 : 0.78);
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(left, yCe);
      ctx.lineTo(right, yCe);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    const pct = Math.round(z.wickRatio * 100);
    const tag = isCompact
      ? z.side === 'bull'
        ? 'WICK+'
        : 'WICK-'
      : `${z.side === 'bull' ? 'WICK+' : 'WICK-'} 50% (${pct}%)${z.ceTouched && !z.mitigated ? ' ✓' : ''}`;
    if (!z.mitigated) {
      placer.drawRightTag(ctx, tag, col, plotRight - 2, (yCe ?? top + h / 2) - 3, plotH, 0.32);
    }
  }

  // 2. Rejection Wick Signals (▲ WICK / ▼ WICK)
  if (showSignals) {
    const recentSignals = isCompact ? signals.slice(-6) : signals.slice(-12);
    for (const sig of recentSignals) {
      const sx = mapper.timeToX(sig.time);
      const sy = mapper.priceToY(sig.side === 'bull' ? sig.bottom : sig.top);
      if (sx == null || sy == null || sx < 4 || sx > plotRight - 4 || sy < 6 || sy > plotH - 6) {
        continue;
      }
      const isBull = sig.side === 'bull';
      const col = isBull ? bullCol : bearCol;
      const tipY = isBull ? sy + 4 : sy - 4;
      const baseY = isBull ? sy + 11 : sy - 11;

      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(sx, tipY);
      ctx.lineTo(sx - 4.5, baseY);
      ctx.lineTo(sx + 4.5, baseY);
      ctx.closePath();
      ctx.fill();

      const lbl = sig.sweptPrior
        ? isCompact
          ? 'WICK'
          : 'WICK SWEEP'
        : 'WICK';
      placer.drawInlineTag(
        ctx,
        lbl,
        col,
        sx,
        isBull ? baseY + 10 : baseY - 4,
        'center',
        plotRight,
        plotH,
        0.28
      );
    }
  }

  ctx.restore();
}

function renderMTFLiquidityOverlay(
  ctx: CanvasRenderingContext2D,
  mapper: CanvasMapper,
  ind: IndicatorInstance,
  timeframe: Timeframe,
  mtfCandles: Partial<Record<Timeframe, Candle[]>> | undefined,
  layout: PAOverlayLayout
) {
  const enabledTimeframes: Timeframe[] = [];
  if (ind.params.show5m === true) enabledTimeframes.push('5m');
  if (ind.params.show15m !== false) enabledTimeframes.push('15m');
  if (ind.params.show1H !== false) enabledTimeframes.push('1H');
  if (ind.params.show4H !== false) enabledTimeframes.push('4H');
  if (ind.params.show1D !== false) enabledTimeframes.push('1D');
  if (ind.params.show1W !== false) enabledTimeframes.push('1W');
  if (ind.params.show1M !== false) enabledTimeframes.push('1M');

  if (enabledTimeframes.length === 0) return;

  const showSwept = Boolean(ind.params.showSwept);
  const swingLength = Math.max(2, Math.min(6, Number(ind.params.swingLength) || 3));

  const htfSig = MTF_LIQUIDITY_TIMEFRAMES.map((tf) => {
    const arr = mtfCandles?.[tf];
    if (!arr || arr.length === 0) return `${tf}:0`;
    const last = arr[arr.length - 1];
    return `${tf}:${arr.length}:${last.time}:${last.high}:${last.low}`;
  }).join('|');

  const levels = memoizeCandleCalc(
    mapper.candles,
    `mtf_liq:${timeframe}:${enabledTimeframes.join(',')}:${showSwept}:${swingLength}:${htfSig}`,
    () =>
      calcMTFLiquidity(mapper.candles, timeframe, mapper.symbol, mtfCandles, {
        enabledTimeframes,
        showSwept,
        swingLength,
      })
  );

  if (levels.length === 0) return;

  const { placer, plotRight, plotH, isCompact } = layout;
  const colBsl = ind.colors.bsl || '#F23645';
  const colSsl = ind.colors.ssl || '#089981';
  const colHtf = ind.colors.htf || '#FBC02D';
  const colSwept = ind.colors.swept || '#787B86';

  ctx.save();

  for (const lv of levels) {
    const y = mapper.priceToY(lv.price);
    if (y == null || y < 10 || y > plotH - 10) continue;

    const rawStartX = mapper.timeToX(lv.originTime);
    const startX = Math.max(0, rawStartX ?? 0);
    const rawEndX = lv.swept && lv.sweptTime != null ? mapper.timeToX(lv.sweptTime) : plotRight;
    const endX = Math.min(plotRight, rawEndX ?? plotRight);
    if (endX <= startX + 4 || startX > plotRight - 14) continue;

    const isMajorHtf = lv.timeframe === '1D' || lv.timeframe === '1W' || lv.timeframe === '1M';
    const baseCol = lv.swept
      ? colSwept
      : lv.side === 'bsl'
      ? colBsl
      : colSsl;
    const strokeCol = lv.swept
      ? hexToRgba(colSwept, 0.48)
      : isMajorHtf && lv.kind === 'prev_period'
      ? hexToRgba(colHtf, 0.85)
      : hexToRgba(baseCol, lv.timeframe === '4H' || isMajorHtf ? 0.8 : 0.62);

    const lineWidth = lv.swept
      ? 0.9
      : lv.timeframe === '1M' || lv.timeframe === '1W'
      ? 1.5
      : lv.timeframe === '1D'
      ? 1.25
      : 1.0;

    const dash = lv.swept
      ? [2, 3]
      : lv.timeframe === '1M' || lv.timeframe === '1W'
      ? [8, 4]
      : lv.timeframe === '1D'
      ? [5, 3]
      : lv.timeframe === '4H'
      ? [4, 3]
      : [2, 2];

    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = lineWidth;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(startX, y);
    ctx.lineTo(endX, y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Small origin anchor dot when inside viewport
    if (rawStartX != null && rawStartX >= 2 && rawStartX <= plotRight - 6) {
      ctx.fillStyle = strokeCol;
      ctx.beginPath();
      ctx.arc(rawStartX, y, isMajorHtf ? 2.6 : 2.0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Sweep marker (✕) when level was swept
    if (lv.swept && rawEndX != null && rawEndX >= 4 && rawEndX <= plotRight - 4) {
      ctx.strokeStyle = baseCol;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(rawEndX - 3, y - 3);
      ctx.lineTo(rawEndX + 3, y + 3);
      ctx.moveTo(rawEndX + 3, y - 3);
      ctx.lineTo(rawEndX - 3, y + 3);
      ctx.stroke();
    }

    const tagCol = lv.swept
      ? colSwept
      : isMajorHtf && lv.kind === 'prev_period'
      ? colHtf
      : baseCol;
    const prefix = lv.swept ? '' : '$$$ ';
    const suffix = lv.swept ? (lv.sweepKind === 'wick' ? ' ✕' : ' ✓') : '';
    const tagText = isCompact ? `${lv.label}${suffix}` : `${prefix}${lv.label}${suffix}`;

    if (lv.swept) {
      placer.drawInlineTag(
        ctx,
        tagText,
        tagCol,
        Math.max(24, Math.min(endX - 18, plotRight - 28)),
        lv.side === 'bsl' ? y - 4 : y + 11,
        'center',
        plotRight,
        plotH,
        0.25
      );
    } else {
      placer.drawRightTag(ctx, tagText, tagCol, plotRight - 2, y - 3, plotH, 0.34);
    }
  }

  ctx.restore();
}

function renderLiquidityAbsorptionOverlay(
  ctx: CanvasRenderingContext2D,
  mapper: CanvasMapper,
  ind: IndicatorInstance,
  layout: PAOverlayLayout
) {
  const swingLength = Math.max(2, Math.min(8, Number(ind.params.swingLength) || 4));
  const volMult = Math.max(1.0, Math.min(4.0, Number(ind.params.volMult) || 1.35));
  const minWickRatio = Math.max(0.2, Math.min(0.8, Number(ind.params.minWickRatio) || 0.35));
  const lookback = Math.max(40, Number(ind.params.lookback) || 120);
  const showZones = ind.params.showZones !== false;
  const showMitigated = Boolean(ind.params.showMitigated);

  const events = memoizeCandleCalc(
    mapper.candles,
    `liq_abs:${swingLength}:${volMult}:${minWickRatio}:${lookback}:${showMitigated}`,
    () =>
      calcLiquidityAbsorption(mapper.candles, {
        swingLength,
        volMult,
        minWickRatio,
        lookback,
        showMitigated,
      })
  );

  if (events.length === 0) return;

  const { placer, plotRight, plotH, fillScale, isCompact } = layout;
  const colBull = ind.colors.bull || '#00E5FF';
  const colBear = ind.colors.bear || '#FF4081';
  const colSweep = ind.colors.sweep || '#FBC02D';

  const visibleEvents = isCompact ? events.slice(-5) : events.slice(-9);

  ctx.save();

  for (const ev of visibleEvents) {
    const isBull = ev.side === 'bull';
    const col = isBull ? colBull : colBear;
    const sx = mapper.timeToX(ev.time);
    const ySweep = mapper.priceToY(ev.sweptLevelPrice);
    const yTop = mapper.priceToY(ev.zoneTop);
    const yBot = mapper.priceToY(ev.zoneBottom);

    // 1. Dotted swept liquidity level line from origin swing to absorption candle
    if (ev.kind === 'sweep' && ySweep != null && sx != null && ySweep >= 8 && ySweep <= plotH - 8) {
      const originX = mapper.timeToX(ev.sweptOriginTime);
      const x1 = Math.max(0, originX ?? Math.max(0, sx - 60));
      const x2 = Math.min(plotRight, sx);
      if (x2 > x1 + 4 && x1 <= plotRight) {
        ctx.strokeStyle = hexToRgba(colSweep, 0.78);
        ctx.lineWidth = 1.05;
        ctx.setLineDash([3, 2]);
        ctx.beginPath();
        ctx.moveTo(x1, ySweep);
        ctx.lineTo(x2, ySweep);
        ctx.stroke();
        ctx.setLineDash([]);

        // Sweep intersection ✕ mark
        if (sx >= 4 && sx <= plotRight - 4) {
          ctx.strokeStyle = colSweep;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(sx - 3.5, ySweep - 3.5);
          ctx.lineTo(sx + 3.5, ySweep + 3.5);
          ctx.moveTo(sx + 3.5, ySweep - 3.5);
          ctx.lineTo(sx - 3.5, ySweep + 3.5);
          ctx.stroke();
        }
      }
    }

    // 2. Institutional Absorption Zone box
    if (showZones && yTop != null && yBot != null) {
      const left = Math.max(0, sx ?? 0);
      const rawRight = ev.mitigated ? mapper.timeToX(ev.endTime) : plotRight;
      const right = Math.min(plotRight, rawRight ?? plotRight);
      if (right > left + 4 && left < plotRight - 8) {
        const top = Math.min(yTop, yBot);
        const h = Math.max(4, Math.abs(yBot - yTop));
        const fillAlpha = (ev.mitigated ? 0.06 : 0.14 + (ev.strength - 1) * 0.03) * fillScale;
        ctx.fillStyle = hexToRgba(col, fillAlpha);
        ctx.fillRect(left, top, right - left, h);
        ctx.strokeStyle = hexToRgba(col, ev.mitigated ? 0.28 : 0.62);
        ctx.lineWidth = ev.strength === 3 ? 1.25 : 0.95;
        ctx.strokeRect(left, top, right - left, h);

        if (!ev.mitigated) {
          const zTag = isCompact
            ? isBull
              ? 'ABS ↑'
              : 'ABS ↓'
            : `${ev.kind === 'sweep' ? 'ABSORB' : 'WALL'} ${isBull ? '↑' : '↓'}`;
          placer.drawRightTag(ctx, zTag, col, plotRight - 2, top + Math.min(10, h / 2 + 3), plotH, 0.34);
        }
      }
    }

    // 3. Absorption Pulse Diamond Marker + Volume Ratio Badge
    if (sx != null && sx >= 6 && sx <= plotRight - 6) {
      const extremeY = mapper.priceToY(isBull ? ev.zoneBottom : ev.zoneTop);
      if (extremeY != null && extremeY >= 8 && extremeY <= plotH - 8) {
        const dy = isBull ? extremeY + 7 : extremeY - 7;
        const r = ev.strength === 3 ? 5.2 : 4.2;

        // Outer glow ring for strong 3-star absorption
        if (ev.strength >= 2) {
          ctx.fillStyle = hexToRgba(col, 0.22);
          ctx.beginPath();
          ctx.arc(sx, dy, r + 3.2, 0, Math.PI * 2);
          ctx.fill();
        }

        // Diamond marker
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.moveTo(sx, dy - r);
        ctx.lineTo(sx + r, dy);
        ctx.lineTo(sx, dy + r);
        ctx.lineTo(sx - r, dy);
        ctx.closePath();
        ctx.fill();

        const volTag = ev.volRatio >= 1.2 ? ` ${ev.volRatio.toFixed(1)}x` : '';
        const lbl = isCompact
          ? isBull
            ? 'ABS ↑'
            : 'ABS ↓'
          : `${ev.kind === 'sweep' ? 'ABS' : 'WALL'} ${isBull ? '↑' : '↓'}${volTag}`;

        placer.drawInlineTag(
          ctx,
          lbl,
          col,
          sx,
          isBull ? dy + r + 11 : dy - r - 4,
          'center',
          plotRight,
          plotH,
          0.34
        );
      }
    }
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
    mtfCandles,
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

  // 1. Session Break vertical guides (midnight UTC)
  if (showSessionBreaks && mapper.candles.length > 1) {
    ctx.save();
    ctx.strokeStyle = 'rgba(42, 46, 57, 0.9)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    let prevDay = -1;
    for (const c of mapper.candles) {
      const day = Math.floor(c.time / 86400);
      if (prevDay !== -1 && day !== prevDay) {
        const x = mapper.timeToX(c.time);
        if (x != null && x >= 0 && x <= mapper.width) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, mapper.height);
          ctx.stroke();
        }
      }
      prevDay = day;
    }
    ctx.restore();
  }

  // 2. Overlay Canvas Indicators (Sessions + Market Structure + MSNR/SMC/ICT/CRT/LIT/Wick/MTF Liq/Absorption)
  if (!hideIndicators) {
    const paTypes = new Set([
      'msnr',
      'smc_zones',
      'ict_concepts',
      'crt_ranges',
      'lit_inducement',
      'wick_strategy',
      'mtf_liquidity',
      'liquidity_absorption',
    ]);
    const activePaCount = indicators.filter((i) => i.visible && paTypes.has(i.type)).length;
    const paLayout: PAOverlayLayout = {
      placer: new OverlayLabelPlacer(),
      plotRight: Math.max(80, clipW - 4),
      plotH: clipH,
      fillScale: activePaCount >= 3 ? 0.42 : activePaCount === 2 ? 0.68 : 1.0,
      isCompact: clipW < 460,
    };

    for (const ind of indicators) {
      if (!ind.visible) continue;
      if (ind.type === 'sessions') {
        renderTradingSessions(ctx, mapper, ind);
      } else if (ind.type === 'market_structure') {
        renderMarketStructure(ctx, mapper, ind);
      } else if (ind.type === 'msnr') {
        renderMSNROverlay(ctx, mapper, ind, paLayout);
      } else if (ind.type === 'smc_zones') {
        renderSMCOverlay(ctx, mapper, ind, paLayout);
      } else if (ind.type === 'ict_concepts') {
        renderICTOverlay(ctx, mapper, ind, paLayout);
      } else if (ind.type === 'crt_ranges') {
        renderCRTOverlay(ctx, mapper, ind, paLayout);
      } else if (ind.type === 'lit_inducement') {
        renderLITOverlay(ctx, mapper, ind, paLayout);
      } else if (ind.type === 'wick_strategy') {
        renderWickStrategyOverlay(ctx, mapper, ind, paLayout);
      } else if (ind.type === 'mtf_liquidity') {
        renderMTFLiquidityOverlay(ctx, mapper, ind, timeframe, mtfCandles, paLayout);
      } else if (ind.type === 'liquidity_absorption') {
        renderLiquidityAbsorptionOverlay(ctx, mapper, ind, paLayout);
      }
    }
  }

  // 3. Automated Strategy Trade Connectors
  if (strategyResult && strategyResult.symbol === mapper.symbol) {
    ctx.save();
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    for (const conn of strategyResult.connectors) {
      const x1 = mapper.timeToX(conn.entryTime);
      const y1 = mapper.priceToY(conn.entryPrice);
      const x2 = mapper.timeToX(conn.exitTime);
      const y2 = mapper.priceToY(conn.exitPrice);
      if (x1 == null || y1 == null || x2 == null || y2 == null) continue;
      ctx.strokeStyle = conn.profit ? 'rgba(38, 166, 154, 0.78)' : 'rgba(239, 83, 80, 0.78)';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    ctx.restore();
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
      ctx.font = '700 9px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';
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
    ctx.fillRect(replayHoverX, 0, mapper.width - replayHoverX, mapper.height);
    ctx.strokeStyle = '#2962FF';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 3]);
    ctx.beginPath();
    ctx.moveTo(replayHoverX, 0);
    ctx.lineTo(replayHoverX, mapper.height);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.fillStyle = '#2962FF';
    ctx.fillRect(Math.max(4, replayHoverX - 58), 10, 116, 20);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Click to Replay Here', Math.max(62, replayHoverX), 23);
    ctx.restore();
  }

  ctx.restore(); // End Pane 0 clip

  // 10. TradingView Right Price-Axis Tags (rendered cleanly OVER the right price scale so they are never clipped!)
  const axisW = Math.max(56, mapper.width - clipW);
  if (!hideDrawings && axisW >= 44) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(clipW, 0, axisW, clipH);
    ctx.clip();

    const drawAxisPriceTag = (price: number, color: string) => {
      const y = mapper.priceToY(price);
      if (y == null || y < 8 || y > clipH - 8) return;
      const lbl = formatPrice(price, mapper.symbol, mapper.invertJpyUsd);
      const tagH = 18;
      ctx.fillStyle = color;
      ctx.fillRect(clipW + 1, y - tagH / 2, axisW - 2, tagH);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(lbl, clipW + 6, y + 3.5);
    };

    for (const d of visibleDrawings) {
      if (
        (d.tool === 'horizontal_line' || d.tool === 'horizontal_ray' || d.tool === 'cross_line') &&
        d.points[0]
      ) {
        drawAxisPriceTag(d.points[0].price, d.style.strokeColor);
      } else if (
        selectedSet.has(d.id) &&
        (d.tool === 'long_position' || d.tool === 'short_position') &&
        d.positionMeta &&
        d.points[0]
      ) {
        drawAxisPriceTag(d.positionMeta.targetPrice, '#089981');
        drawAxisPriceTag(d.points[0].price, '#4A4A4A');
        drawAxisPriceTag(d.positionMeta.stopPrice, '#F23645');
      }
    }

    ctx.restore();
  }
}
