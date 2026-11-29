import { Candle, DrawingObject, DrawingPoint, MagnetMode, SymbolId } from '../data/types';

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface CanvasMapper {
  width: number;
  height: number;
  /** Main candlestick pane width (excluding right price scale) */
  plotWidth?: number;
  /** Main candlestick pane height (Pane 0 only, excluding sub-panes & time axis) */
  plotHeight?: number;
  symbol: SymbolId;
  invertJpyUsd: boolean;
  candles: Candle[];
  timeToX: (time: number) => number | null;
  priceToY: (price: number) => number | null;
  xToTime: (x: number) => number | null;
  yToPrice: (y: number) => number | null;
}

export function applyLineStyle(ctx: CanvasRenderingContext2D, style: 'solid' | 'dashed' | 'dotted') {
  if (style === 'dashed') ctx.setLineDash([6, 4]);
  else if (style === 'dotted') ctx.setLineDash([2, 3]);
  else ctx.setLineDash([]);
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return hex;
}

export function distToSegment(p: ScreenPoint, a: ScreenPoint, b: ScreenPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function snapPointToOHLC(
  rawPoint: DrawingPoint,
  screenPos: ScreenPoint,
  mapper: CanvasMapper,
  magnetMode: MagnetMode
): DrawingPoint {
  if (magnetMode === 'off' || mapper.candles.length === 0) {
    return rawPoint;
  }

  // Find nearest candle by time
  let nearest: Candle | null = null;
  let minDt = Infinity;
  for (let i = 0; i < mapper.candles.length; i++) {
    const c = mapper.candles[i];
    const dt = Math.abs(c.time - rawPoint.time);
    if (dt < minDt) {
      minDt = dt;
      nearest = c;
    }
  }
  if (!nearest) return rawPoint;

  const candidates = [nearest.open, nearest.high, nearest.low, nearest.close];
  let bestPrice = rawPoint.price;
  let minPyDist = Infinity;

  for (const candPrice of candidates) {
    const cy = mapper.priceToY(candPrice);
    if (cy == null) continue;
    const d = Math.abs(cy - screenPos.y);
    if (d < minPyDist) {
      minPyDist = d;
      bestPrice = candPrice;
    }
  }

  const thresholdPx = magnetMode === 'strong' ? 9999 : 24;
  if (minPyDist <= thresholdPx) {
    return { time: nearest.time, price: bestPrice };
  }
  return rawPoint;
}

/**
 * Returns anchor screen coordinates for a drawing (including Long/Short Position SL & TP handles).
 */
export function getDrawingAnchors(drawing: DrawingObject, mapper: CanvasMapper): ScreenPoint[] {
  const pts: ScreenPoint[] = [];
  for (const p of drawing.points) {
    const x = mapper.timeToX(p.time);
    const y = mapper.priceToY(p.price);
    if (x != null && y != null) {
      pts.push({ x, y });
    }
  }
  if ((drawing.tool === 'long_position' || drawing.tool === 'short_position') && drawing.positionMeta && pts.length >= 1) {
    const entryX = pts[0].x;
    const endX = drawing.points[1] ? (mapper.timeToX(drawing.points[1].time) ?? entryX + 120) : entryX + 120;
    const stopY = mapper.priceToY(drawing.positionMeta.stopPrice);
    const targetY = mapper.priceToY(drawing.positionMeta.targetPrice);
    if (pts.length === 1) {
      pts.push({ x: endX, y: pts[0].y });
    }
    if (stopY != null) pts.push({ x: entryX, y: stopY });
    if (targetY != null) pts.push({ x: entryX, y: targetY });
  }
  return pts;
}

export function hitTestDrawing(
  drawing: DrawingObject,
  pos: ScreenPoint,
  mapper: CanvasMapper
): { hit: boolean; anchorIndex: number } {
  const anchors = getDrawingAnchors(drawing, mapper);
  if (anchors.length === 0) return { hit: false, anchorIndex: -1 };

  // 1. Check anchor handles first
  for (let i = 0; i < anchors.length; i++) {
    if (Math.hypot(pos.x - anchors[i].x, pos.y - anchors[i].y) <= 9) {
      return { hit: true, anchorIndex: i };
    }
  }

  const tol = 8;

  // 2. Single-axis infinite lines
  if (drawing.tool === 'horizontal_line') {
    return { hit: Math.abs(pos.y - anchors[0].y) <= tol, anchorIndex: -1 };
  }
  if (drawing.tool === 'horizontal_ray') {
    return { hit: pos.x >= anchors[0].x - tol && Math.abs(pos.y - anchors[0].y) <= tol, anchorIndex: -1 };
  }
  if (drawing.tool === 'vertical_line') {
    return { hit: Math.abs(pos.x - anchors[0].x) <= tol, anchorIndex: -1 };
  }
  if (drawing.tool === 'cross_line') {
    return {
      hit: Math.abs(pos.x - anchors[0].x) <= tol || Math.abs(pos.y - anchors[0].y) <= tol,
      anchorIndex: -1,
    };
  }

  // 3. Long / Short Position boxes
  if ((drawing.tool === 'long_position' || drawing.tool === 'short_position') && drawing.positionMeta) {
    const x1 = anchors[0].x;
    const x2 = anchors[1]?.x ?? x1 + 120;
    const yEntry = anchors[0].y;
    const yStop = mapper.priceToY(drawing.positionMeta.stopPrice) ?? yEntry;
    const yTarget = mapper.priceToY(drawing.positionMeta.targetPrice) ?? yEntry;
    const minX = Math.min(x1, x2);
    const maxX = Math.max(x1, x2);
    const minY = Math.min(yEntry, yStop, yTarget);
    const maxY = Math.max(yEntry, yStop, yTarget);
    return {
      hit: pos.x >= minX - 4 && pos.x <= maxX + 4 && pos.y >= minY - 4 && pos.y <= maxY + 4,
      anchorIndex: -1,
    };
  }

  // 4. Rectangles, Fibs, FRVP, Ranges
  if (
    [
      'rectangle',
      'fib_retracement',
      'gann_box',
      'frvp',
      'price_range',
      'date_range',
      'date_price_range',
      'bars_pattern',
      'ghost_feed',
    ].includes(drawing.tool) &&
    anchors.length >= 2
  ) {
    const minX = Math.min(anchors[0].x, anchors[1].x);
    const maxX = drawing.style.extendRight ? mapper.width : Math.max(anchors[0].x, anchors[1].x);
    const minY = Math.min(anchors[0].y, anchors[1].y);
    const maxY = Math.max(anchors[0].y, anchors[1].y);
    return {
      hit: pos.x >= minX - tol && pos.x <= maxX + tol && pos.y >= minY - tol && pos.y <= maxY + tol,
      anchorIndex: -1,
    };
  }

  // 5. Single-point annotations & anchored VWAP
  if (anchors.length === 1) {
    return {
      hit: Math.hypot(pos.x - anchors[0].x, pos.y - anchors[0].y) <= 28,
      anchorIndex: -1,
    };
  }

  // 6. Polyline / segments
  for (let i = 0; i < anchors.length - 1; i++) {
    if (distToSegment(pos, anchors[i], anchors[i + 1]) <= tol) {
      return { hit: true, anchorIndex: -1 };
    }
  }

  // 7. Extended line / Ray check
  if ((drawing.tool === 'ray' || drawing.tool === 'extended_line') && anchors.length >= 2) {
    const a = anchors[0];
    const b = anchors[1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      const ux = dx / len;
      const uy = dy / len;
      const proj = (pos.x - a.x) * ux + (pos.y - a.y) * uy;
      if (drawing.tool === 'extended_line' || proj >= -tol) {
        const perp = Math.abs((pos.x - a.x) * -uy + (pos.y - a.y) * ux);
        if (perp <= tol) return { hit: true, anchorIndex: -1 };
      }
    }
  }

  return { hit: false, anchorIndex: -1 };
}

/**
 * Computes Fixed Range Volume Profile (FRVP) horizontal volume bins + POC, VAH, VAL (70% Value Area).
 */
export function computeFRVP(
  candles: Candle[],
  startTime: number,
  endTime: number,
  rows = 28
): {
  bins: Array<{ priceLow: number; priceHigh: number; priceMid: number; buyVol: number; sellVol: number; totalVol: number }>;
  pocPrice: number;
  vahPrice: number;
  valPrice: number;
  maxBinVol: number;
} | null {
  const tMin = Math.min(startTime, endTime);
  const tMax = Math.max(startTime, endTime);
  const slice = candles.filter((c) => c.time >= tMin && c.time <= tMax);
  if (slice.length === 0) return null;

  let lo = Infinity;
  let hi = -Infinity;
  for (const c of slice) {
    if (c.low < lo) lo = c.low;
    if (c.high > hi) hi = c.high;
  }
  const range = hi - lo;
  if (range <= 0) return null;

  const step = range / rows;
  const bins = Array.from({ length: rows }, (_, i) => ({
    priceLow: lo + i * step,
    priceHigh: lo + (i + 1) * step,
    priceMid: lo + (i + 0.5) * step,
    buyVol: 0,
    sellVol: 0,
    totalVol: 0,
  }));

  let totalVolume = 0;
  for (const c of slice) {
    const startBin = Math.max(0, Math.min(rows - 1, Math.floor((c.low - lo) / step)));
    const endBin = Math.max(0, Math.min(rows - 1, Math.floor((c.high - lo) / step)));
    const span = Math.max(1, endBin - startBin + 1);
    const volPerBin = c.volume / span;
    const isBull = c.close >= c.open;

    for (let b = startBin; b <= endBin; b++) {
      if (isBull) bins[b].buyVol += volPerBin;
      else bins[b].sellVol += volPerBin;
      bins[b].totalVol += volPerBin;
      totalVolume += volPerBin;
    }
  }

  let pocIdx = 0;
  let maxBinVol = 0;
  for (let i = 0; i < bins.length; i++) {
    if (bins[i].totalVol > maxBinVol) {
      maxBinVol = bins[i].totalVol;
      pocIdx = i;
    }
  }

  // Expand 70% Value Area outward from POC
  const targetVaVol = totalVolume * 0.7;
  let accVol = bins[pocIdx].totalVol;
  let upIdx = pocIdx;
  let downIdx = pocIdx;

  while (accVol < targetVaVol && (upIdx < rows - 1 || downIdx > 0)) {
    const upVol = upIdx < rows - 1 ? bins[upIdx + 1].totalVol : -1;
    const downVol = downIdx > 0 ? bins[downIdx - 1].totalVol : -1;
    if (upVol >= downVol && upIdx < rows - 1) {
      upIdx++;
      accVol += bins[upIdx].totalVol;
    } else if (downIdx > 0) {
      downIdx--;
      accVol += bins[downIdx].totalVol;
    } else {
      break;
    }
  }

  return {
    bins,
    pocPrice: bins[pocIdx].priceMid,
    vahPrice: bins[upIdx].priceHigh,
    valPrice: bins[downIdx].priceLow,
    maxBinVol,
  };
}

/**
 * Computes Anchored VWAP starting from `anchorTime` forward through all candles.
 */
export function computeAnchoredVWAP(candles: Candle[], anchorTime: number): Array<{ time: number; value: number }> {
  const out: Array<{ time: number; value: number }> = [];
  let cumPV = 0;
  let cumV = 0;
  for (const c of candles) {
    if (c.time < anchorTime) continue;
    const typ = (c.high + c.low + c.close) / 3;
    const v = Math.max(1, c.volume);
    cumPV += typ * v;
    cumV += v;
    out.push({ time: c.time, value: cumPV / cumV });
  }
  return out;
}
