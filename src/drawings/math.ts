import { Candle, DrawingObject, DrawingPoint, DrawingToolId, MagnetMode, SymbolId } from '../data/types';
import { INSTRUMENTS } from '../data/instruments';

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

export interface SnapResult {
  point: DrawingPoint;
  snapped: boolean;
  snapKind?: 'O' | 'H' | 'L' | 'C';
  screen?: ScreenPoint;
}

export interface HitTestResult {
  hit: boolean;
  anchorIndex: number;
  cursor: string;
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

function distToExtendedLine(
  p: ScreenPoint,
  a: ScreenPoint,
  b: ScreenPoint,
  extendLeft: boolean,
  extendRight: boolean
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  if (!extendLeft) t = Math.max(0, t);
  if (!extendRight) t = Math.min(1, t);
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function pointInPolygon(p: ScreenPoint, poly: ScreenPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect = yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function snapPointToOHLCWithMeta(
  rawPoint: DrawingPoint,
  screenPos: ScreenPoint,
  mapper: CanvasMapper,
  magnetMode: MagnetMode
): SnapResult {
  if (magnetMode === 'off' || mapper.candles.length === 0) {
    return { point: rawPoint, snapped: false };
  }

  // Binary search nearest candle by time for O(log N) responsiveness on large datasets
  const candles = mapper.candles;
  let lo = 0;
  let hi = candles.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time < rawPoint.time) lo = mid + 1;
    else hi = mid;
  }
  let nearest = candles[lo];
  if (lo > 0 && Math.abs(candles[lo - 1].time - rawPoint.time) < Math.abs(nearest.time - rawPoint.time)) {
    nearest = candles[lo - 1];
  }
  if (!nearest) return { point: rawPoint, snapped: false };

  const nearestX = mapper.timeToX(nearest.time);
  if (magnetMode === 'weak' && nearestX != null && Math.abs(nearestX - screenPos.x) > 32) {
    return { point: rawPoint, snapped: false };
  }

  const candidates: Array<{ kind: 'O' | 'H' | 'L' | 'C'; price: number }> = [
    { kind: 'H', price: nearest.high },
    { kind: 'L', price: nearest.low },
    { kind: 'O', price: nearest.open },
    { kind: 'C', price: nearest.close },
  ];

  let best = candidates[0];
  let bestY: number | null = null;
  let minPyDist = Infinity;

  for (const cand of candidates) {
    const cy = mapper.priceToY(cand.price);
    if (cy == null) continue;
    const d = Math.abs(cy - screenPos.y);
    if (d < minPyDist) {
      minPyDist = d;
      best = cand;
      bestY = cy;
    }
  }

  const thresholdPx = magnetMode === 'strong' ? 9999 : 26;
  if (bestY != null && minPyDist <= thresholdPx) {
    return {
      point: { time: nearest.time, price: best.price },
      snapped: true,
      snapKind: best.kind,
      screen: { x: nearestX ?? screenPos.x, y: bestY },
    };
  }
  return { point: rawPoint, snapped: false };
}

export function snapPointToOHLC(
  rawPoint: DrawingPoint,
  screenPos: ScreenPoint,
  mapper: CanvasMapper,
  magnetMode: MagnetMode
): DrawingPoint {
  return snapPointToOHLCWithMeta(rawPoint, screenPos, mapper, magnetMode).point;
}

/**
 * TradingView Shift-key constraint:
 * - Lines/rays/arrows/channels snap to 0° / 45° / 90° angles in screen space.
 * - Rectangles/ellipses/Gann boxes constrain to 1:1 square aspect ratio in screen space.
 */
export function applyShiftConstraint(
  tool: DrawingToolId,
  originPoint: DrawingPoint,
  targetScreen: ScreenPoint,
  mapper: CanvasMapper
): { screen: ScreenPoint; point: DrawingPoint } | null {
  const ox = mapper.timeToX(originPoint.time);
  const oy = mapper.priceToY(originPoint.price);
  if (ox == null || oy == null) return null;

  const dx = targetScreen.x - ox;
  const dy = targetScreen.y - oy;
  const dist = Math.hypot(dx, dy);
  if (dist < 1) {
    return { screen: targetScreen, point: originPoint };
  }

  let sx = targetScreen.x;
  let sy = targetScreen.y;

  const isLineLike = [
    'trend_line',
    'ray',
    'extended_line',
    'info_line',
    'trend_angle',
    'arrow',
    'arrow_marker',
    'parallel_channel',
    'flat_channel',
    'disjoint_channel',
    'fib_channel',
    'path',
    'polyline',
  ].includes(tool);

  const isSquareLike = ['rectangle', 'ellipse', 'gann_box'].includes(tool);

  if (isLineLike) {
    const angle = Math.atan2(dy, dx);
    const step = Math.PI / 4; // 45 deg increments (0, 45, 90, 135, 180...)
    const snappedAngle = Math.round(angle / step) * step;
    sx = ox + Math.cos(snappedAngle) * dist;
    sy = oy + Math.sin(snappedAngle) * dist;
  } else if (isSquareLike) {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    sx = ox + (dx >= 0 ? side : -side);
    sy = oy + (dy >= 0 ? side : -side);
  } else {
    return null;
  }

  const nextTime = mapper.xToTime(sx);
  const nextPrice = mapper.yToPrice(sy);
  if (nextTime == null || nextPrice == null) return null;
  return {
    screen: { x: sx, y: sy },
    point: { time: nextTime, price: nextPrice },
  };
}

/**
 * Returns interactive anchor screen coordinates for a drawing:
 * - Rectangle: 4 corners (0=p0, 1=p1, 2=(p1.x, p0.y), 3=(p0.x, p1.y))
 *   + 4 edge midpoints (4=(midX, p0.y), 5=(midX, p1.y), 6=(p0.x, midY), 7=(p1.x, midY))
 * - Long/Short Position: 0=Entry-Left, 1=Entry-Right (duration), 2=Stop-Center, 3=Target-Center
 * - Other tools: mapped screen coordinates of drawing.points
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

  if (drawing.tool === 'rectangle' && pts.length >= 2) {
    const p0 = pts[0];
    const p1 = pts[1];
    const midX = (p0.x + p1.x) / 2;
    const midY = (p0.y + p1.y) / 2;
    return [
      p0,
      p1,
      { x: p1.x, y: p0.y },
      { x: p0.x, y: p1.y },
      { x: midX, y: p0.y },
      { x: midX, y: p1.y },
      { x: p0.x, y: midY },
      { x: p1.x, y: midY },
    ];
  }

  if ((drawing.tool === 'long_position' || drawing.tool === 'short_position') && drawing.positionMeta && pts.length >= 1) {
    const entryX = pts[0].x;
    const rawEndX = drawing.points[1] ? mapper.timeToX(drawing.points[1].time) : null;
    const endX = rawEndX != null ? Math.max(entryX + 48, rawEndX) : entryX + 140;
    const midX = (entryX + endX) / 2;
    const yEntry = pts[0].y;
    const stopY = mapper.priceToY(drawing.positionMeta.stopPrice);
    const targetY = mapper.priceToY(drawing.positionMeta.targetPrice);

    const out: ScreenPoint[] = [
      { x: entryX, y: yEntry },
      { x: endX, y: yEntry },
    ];
    if (stopY != null) out.push({ x: midX, y: stopY });
    if (targetY != null) out.push({ x: midX, y: targetY });
    return out;
  }

  return pts;
}

/**
 * Pure resize state update when dragging an anchor handle on any drawing.
 * Enforces 4-corner Rectangle resizing and TradingView Long/Short Position clamping.
 */
export function computeResizedDrawingPoints(
  drawing: DrawingObject,
  anchorIndex: number,
  newPoint: DrawingPoint,
  origPoints: DrawingPoint[],
  origMeta?: DrawingObject['positionMeta'],
  decimalsOverride?: number
): Partial<DrawingObject> {
  const spec = INSTRUMENTS[drawing.symbol];
  const decimals = decimalsOverride ?? spec.decimals;
  const minTick = spec.tickSize || Math.pow(10, -decimals);

  // 8-handle Rectangle resizing (4 corners + 4 edge midpoints)
  if (drawing.tool === 'rectangle' && origPoints.length >= 2) {
    const p0 = { ...origPoints[0] };
    const p1 = { ...origPoints[1] };
    if (anchorIndex === 0) {
      return { points: [newPoint, p1] };
    }
    if (anchorIndex === 1) {
      return { points: [p0, newPoint] };
    }
    if (anchorIndex === 2) {
      // Corner (p1.time, p0.price)
      return {
        points: [
          { time: p0.time, price: newPoint.price },
          { time: newPoint.time, price: p1.price },
        ],
      };
    }
    if (anchorIndex === 3) {
      // Corner (p0.time, p1.price)
      return {
        points: [
          { time: newPoint.time, price: p0.price },
          { time: p1.time, price: newPoint.price },
        ],
      };
    }
    if (anchorIndex === 4) {
      // Edge midpoint at p0.price (vertical resize)
      return {
        points: [{ time: p0.time, price: newPoint.price }, p1],
      };
    }
    if (anchorIndex === 5) {
      // Edge midpoint at p1.price (vertical resize)
      return {
        points: [p0, { time: p1.time, price: newPoint.price }],
      };
    }
    if (anchorIndex === 6) {
      // Edge midpoint at p0.time (horizontal resize)
      return {
        points: [{ time: newPoint.time, price: p0.price }, p1],
      };
    }
    if (anchorIndex === 7) {
      // Edge midpoint at p1.time (horizontal resize)
      return {
        points: [p0, { time: newPoint.time, price: p1.price }],
      };
    }
  }

  // Long / Short Position handles: 0=Entry-Left, 1=Entry-Right (duration), 2=Stop, 3=Target
  if ((drawing.tool === 'long_position' || drawing.tool === 'short_position') && origMeta && origPoints.length >= 1) {
    const isLong = drawing.tool === 'long_position';
    const entryPrice = origPoints[0].price;
    const origDuration = Math.max(60, (origPoints[1]?.time ?? origPoints[0].time + 3600) - origPoints[0].time);

    if (anchorIndex === 0) {
      // Clamp entry strictly between stop and target so zones never invert
      const clampedEntry = isLong
        ? Math.min(origMeta.targetPrice - minTick, Math.max(origMeta.stopPrice + minTick, newPoint.price))
        : Math.max(origMeta.targetPrice + minTick, Math.min(origMeta.stopPrice - minTick, newPoint.price));
      const roundedEntry = Number(clampedEntry.toFixed(decimals));
      const nextEndTime = Math.max(newPoint.time + 60, origPoints[1]?.time ?? newPoint.time + origDuration);
      return {
        points: [
          { time: newPoint.time, price: roundedEntry },
          { time: nextEndTime, price: roundedEntry },
        ],
      };
    }

    if (anchorIndex === 1) {
      const nextEndTime = Math.max(origPoints[0].time + 60, newPoint.time);
      return {
        points: [
          { ...origPoints[0] },
          { time: nextEndTime, price: origPoints[0].price },
        ],
      };
    }

    if (anchorIndex === 2) {
      const clampedStop = isLong
        ? Math.min(entryPrice - minTick, newPoint.price)
        : Math.max(entryPrice + minTick, newPoint.price);
      return {
        positionMeta: {
          ...origMeta,
          stopPrice: Number(clampedStop.toFixed(decimals)),
        },
      };
    }

    if (anchorIndex === 3) {
      const clampedTarget = isLong
        ? Math.max(entryPrice + minTick, newPoint.price)
        : Math.min(entryPrice - minTick, newPoint.price);
      return {
        positionMeta: {
          ...origMeta,
          targetPrice: Number(clampedTarget.toFixed(decimals)),
        },
      };
    }
  }

  // Horizontal line / ray / vertical / cross single point or standard multi-point anchor
  const nextPoints = origPoints.map((p, idx) => (idx === anchorIndex ? newPoint : p));
  return { points: nextPoints };
}

function getAnchorCursor(drawing: DrawingObject, anchorIndex: number): string {
  if (drawing.tool === 'long_position' || drawing.tool === 'short_position') {
    if (anchorIndex === 2 || anchorIndex === 3) return 'ns-resize';
    if (anchorIndex === 1) return 'ew-resize';
    return 'move';
  }
  if (drawing.tool === 'horizontal_line') return 'ns-resize';
  if (drawing.tool === 'vertical_line') return 'ew-resize';
  if (drawing.tool === 'rectangle') {
    if (anchorIndex === 0 || anchorIndex === 1) return 'nwse-resize';
    if (anchorIndex === 2 || anchorIndex === 3) return 'nesw-resize';
    if (anchorIndex === 4 || anchorIndex === 5) return 'ns-resize';
    if (anchorIndex === 6 || anchorIndex === 7) return 'ew-resize';
  }
  return 'pointer';
}

export function hitTestDrawing(
  drawing: DrawingObject,
  pos: ScreenPoint,
  mapper: CanvasMapper,
  tolerancePx = 8,
  allowAnchors = true
): HitTestResult {
  const anchors = getDrawingAnchors(drawing, mapper);
  if (anchors.length === 0) return { hit: false, anchorIndex: -1, cursor: 'default' };

  const plotW = mapper.plotWidth ?? mapper.width;
  const tol = tolerancePx;
  const anchorTol = tolerancePx + 2;
  const borderTol = Math.max(6, Math.round(tolerancePx * 0.75));

  // 1. Check anchor handles ONLY when the drawing is already selected (allowAnchors=true),
  //    so clicking/dragging an unselected drawing always moves it cleanly without accidental resizing!
  if (allowAnchors) {
    let effAnchorTol = anchorTol;
    let skipRectMidpoints = false;
    if (drawing.tool === 'rectangle' && anchors.length >= 2) {
      const rw = Math.abs(anchors[1].x - anchors[0].x);
      const rh = Math.abs(anchors[1].y - anchors[0].y);
      const minDim = Math.min(rw, rh);
      if (minDim < 36) {
        skipRectMidpoints = true;
        effAnchorTol = Math.max(5, Math.min(anchorTol, minDim * 0.28));
      }
    }
    for (let i = 0; i < anchors.length; i++) {
      if (skipRectMidpoints && i >= 4) continue;
      if (Math.hypot(pos.x - anchors[i].x, pos.y - anchors[i].y) <= effAnchorTol) {
        return { hit: true, anchorIndex: i, cursor: getAnchorCursor(drawing, i) };
      }
    }
  }

  // 2. Single-axis infinite / semi-infinite lines
  if (drawing.tool === 'horizontal_line') {
    return Math.abs(pos.y - anchors[0].y) <= tol
      ? { hit: true, anchorIndex: -1, cursor: 'ns-resize' }
      : { hit: false, anchorIndex: -1, cursor: 'default' };
  }
  if (drawing.tool === 'horizontal_ray') {
    return pos.x >= anchors[0].x - tol && Math.abs(pos.y - anchors[0].y) <= tol
      ? { hit: true, anchorIndex: -1, cursor: 'grab' }
      : { hit: false, anchorIndex: -1, cursor: 'default' };
  }
  if (drawing.tool === 'vertical_line') {
    return Math.abs(pos.x - anchors[0].x) <= tol
      ? { hit: true, anchorIndex: -1, cursor: 'ew-resize' }
      : { hit: false, anchorIndex: -1, cursor: 'default' };
  }
  if (drawing.tool === 'cross_line') {
    const hit = Math.abs(pos.x - anchors[0].x) <= tol || Math.abs(pos.y - anchors[0].y) <= tol;
    return { hit, anchorIndex: -1, cursor: hit ? 'move' : 'default' };
  }

  // 3. Long / Short Position boxes (allow dragging Stop/Target borders & right edge directly like TradingView!)
  if ((drawing.tool === 'long_position' || drawing.tool === 'short_position') && drawing.positionMeta) {
    const x1 = anchors[0].x;
    const x2 = anchors[1]?.x ?? x1 + 140;
    const yEntry = anchors[0].y;
    const yStop = mapper.priceToY(drawing.positionMeta.stopPrice) ?? yEntry;
    const yTarget = mapper.priceToY(drawing.positionMeta.targetPrice) ?? yEntry;
    const minX = Math.min(x1, x2);
    const maxX = Math.max(x1, x2);
    const minY = Math.min(yEntry, yStop, yTarget);
    const maxY = Math.max(yEntry, yStop, yTarget);

    if (allowAnchors) {
      if (pos.x >= minX - 4 && pos.x <= maxX + 4) {
        if (Math.abs(pos.y - yStop) <= borderTol) {
          return { hit: true, anchorIndex: 2, cursor: 'ns-resize' };
        }
        if (Math.abs(pos.y - yTarget) <= borderTol) {
          return { hit: true, anchorIndex: 3, cursor: 'ns-resize' };
        }
      }
      if (pos.y >= minY - 4 && pos.y <= maxY + 4 && Math.abs(pos.x - maxX) <= 6) {
        return { hit: true, anchorIndex: 1, cursor: 'ew-resize' };
      }
    }
    if (pos.x >= minX - 4 && pos.x <= maxX + 4 && pos.y >= minY - 4 && pos.y <= maxY + 4) {
      return { hit: true, anchorIndex: -1, cursor: 'grab' };
    }
    return { hit: false, anchorIndex: -1, cursor: 'default' };
  }

  // 4. Rectangles, Fib Retracement, Gann Box, FRVP, Ranges, Bars Pattern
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
    const minX = drawing.style.extendLeft ? 0 : Math.min(anchors[0].x, anchors[1].x);
    const maxX = drawing.style.extendRight ? plotW : Math.max(anchors[0].x, anchors[1].x);
    const minY = Math.min(anchors[0].y, anchors[1].y);
    const maxY = Math.max(anchors[0].y, anchors[1].y);
    const hit = pos.x >= minX - tol && pos.x <= maxX + tol && pos.y >= minY - tol && pos.y <= maxY + tol;
    return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
  }

  // 5. Circle & Ellipse
  if (drawing.tool === 'circle' && anchors.length >= 2) {
    const r = Math.hypot(anchors[1].x - anchors[0].x, anchors[1].y - anchors[0].y);
    const d = Math.hypot(pos.x - anchors[0].x, pos.y - anchors[0].y);
    const hit = d <= r + tol;
    return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
  }
  if (drawing.tool === 'ellipse' && anchors.length >= 2) {
    const cx = (anchors[0].x + anchors[1].x) / 2;
    const cy = (anchors[0].y + anchors[1].y) / 2;
    const rx = Math.max(4, Math.abs(anchors[1].x - anchors[0].x) / 2);
    const ry = Math.max(4, Math.abs(anchors[1].y - anchors[0].y) / 2);
    const norm = ((pos.x - cx) / (rx + tol)) ** 2 + ((pos.y - cy) / (ry + tol)) ** 2;
    const hit = norm <= 1;
    return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
  }

  // 6. Triangle
  if (drawing.tool === 'triangle' && anchors.length >= 2) {
    const p0 = anchors[0];
    const p1 = anchors[1];
    const c = anchors[2] ?? { x: p0.x + (p1.x - p0.x) * 0.5, y: p0.y - Math.abs(p1.x - p0.x) * 0.6 };
    const hit =
      distToSegment(pos, p0, p1) <= tol ||
      distToSegment(pos, p1, c) <= tol ||
      distToSegment(pos, c, p0) <= tol ||
      pointInPolygon(pos, [p0, p1, c]);
    return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
  }

  // 7. Rotated Rectangle
  if (drawing.tool === 'rotated_rectangle' && anchors.length >= 2) {
    const p0 = anchors[0];
    const p1 = anchors[1];
    const p2 = anchors[2];
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const len = Math.max(1, Math.hypot(dx, dy));
    const nx = -dy / len;
    const ny = dx / len;
    const depth = p2 ? (p2.x - p0.x) * nx + (p2.y - p0.y) * ny : 45;
    const c0 = { x: p0.x + nx * depth, y: p0.y + ny * depth };
    const c1 = { x: p1.x + nx * depth, y: p1.y + ny * depth };
    const poly = [p0, p1, c1, c0];
    const hit =
      pointInPolygon(pos, poly) ||
      distToSegment(pos, p0, p1) <= tol ||
      distToSegment(pos, p1, c1) <= tol ||
      distToSegment(pos, c1, c0) <= tol ||
      distToSegment(pos, c0, p0) <= tol;
    return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
  }

  // 8. Channels (Parallel / Flat / Disjoint / Fib Channel)
  if (
    (drawing.tool === 'parallel_channel' ||
      drawing.tool === 'flat_channel' ||
      drawing.tool === 'disjoint_channel' ||
      drawing.tool === 'fib_channel') &&
    anchors.length >= 2
  ) {
    const p0 = anchors[0];
    const p1 = anchors[1];
    const p2 = anchors[2];
    const offsetY =
      drawing.tool === 'fib_channel'
        ? p2
          ? p2.y - p0.y
          : -60
        : p2
        ? p2.y - (p0.y + ((p2.x - p0.x) / Math.max(1, p1.x - p0.x)) * (p1.y - p0.y))
        : -48;
    const c0: ScreenPoint =
      drawing.tool === 'flat_channel'
        ? { x: p0.x, y: p2 ? p2.y : p0.y + offsetY }
        : { x: p0.x, y: p0.y + offsetY };
    const c1: ScreenPoint =
      drawing.tool === 'flat_channel'
        ? { x: p1.x, y: p2 ? p2.y : p0.y + offsetY }
        : drawing.tool === 'disjoint_channel'
        ? { x: p1.x, y: p1.y - offsetY }
        : { x: p1.x, y: p1.y + offsetY };

    const extL = !!drawing.style.extendLeft;
    const extR = !!drawing.style.extendRight;
    const hit =
      distToExtendedLine(pos, p0, p1, extL, extR) <= tol ||
      distToExtendedLine(pos, c0, c1, extL, extR) <= tol ||
      pointInPolygon(pos, [p0, p1, c1, c0]);
    return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
  }

  // 9. Pitchforks
  if (
    (drawing.tool === 'pitchfork' ||
      drawing.tool === 'schiff_pitchfork' ||
      drawing.tool === 'mod_schiff_pitchfork') &&
    anchors.length >= 2
  ) {
    const p0 = anchors[0];
    const p1 = anchors[1];
    const anchor2 = anchors[2] ?? { x: p1.x + 30, y: p0.y + (p0.y - p1.y) * 0.5 };
    const mid: ScreenPoint = { x: (p1.x + anchor2.x) / 2, y: (p1.y + anchor2.y) / 2 };
    let origin = p0;
    if (drawing.tool === 'schiff_pitchfork') origin = { x: p0.x, y: (p0.y + p1.y) / 2 };
    else if (drawing.tool === 'mod_schiff_pitchfork') origin = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
    const vx = mid.x - origin.x;
    const vy = mid.y - origin.y;
    const hit =
      distToExtendedLine(pos, origin, mid, false, true) <= tol ||
      distToExtendedLine(pos, p1, { x: p1.x + vx, y: p1.y + vy }, false, true) <= tol ||
      distToExtendedLine(pos, anchor2, { x: anchor2.x + vx, y: anchor2.y + vy }, false, true) <= tol ||
      distToSegment(pos, p1, anchor2) <= tol;
    return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
  }

  // 10. Anchored VWAP (hit-test along the rendered curve + anchor pin)
  if (drawing.tool === 'anchored_vwap') {
    if (Math.hypot(pos.x - anchors[0].x, pos.y - anchors[0].y) <= 14) {
      return { hit: true, anchorIndex: -1, cursor: 'grab' };
    }
    const series = computeAnchoredVWAP(mapper.candles, drawing.points[0].time);
    let prev: ScreenPoint | null = null;
    // Sample every 1..N points so hit-test stays instant even on 2000 bars
    const step = Math.max(1, Math.floor(series.length / 220));
    for (let i = 0; i < series.length; i += step) {
      const pt = series[i];
      const x = mapper.timeToX(pt.time);
      const y = mapper.priceToY(pt.value);
      if (x == null || y == null) continue;
      const cur = { x, y };
      if (prev && distToSegment(pos, prev, cur) <= tol) {
        return { hit: true, anchorIndex: -1, cursor: 'grab' };
      }
      prev = cur;
    }
    return { hit: false, anchorIndex: -1, cursor: 'default' };
  }

  // 11. Fib Extension (legs + horizontal level area)
  if (drawing.tool === 'fib_extension' && anchors.length >= 2) {
    const p0 = anchors[0];
    const p1 = anchors[1];
    const p2 = anchors[2] ?? p1;
    if (distToSegment(pos, p0, p1) <= tol || distToSegment(pos, p1, p2) <= tol) {
      return { hit: true, anchorIndex: -1, cursor: 'grab' };
    }
    const xLeft = drawing.style.extendLeft ? 0 : p2.x;
    const xRight = drawing.style.extendRight ? plotW : Math.max(p2.x + 180, p1.x + 160);
    if (pos.x >= xLeft - tol && pos.x <= xRight + tol) {
      const priceA = drawing.points[0].price;
      const priceB = drawing.points[1].price;
      const priceC = drawing.points[2]?.price ?? priceB;
      const move = priceB - priceA;
      for (const lv of [0, 0.382, 0.5, 0.618, 1, 1.272, 1.618, 2.618]) {
        const y = mapper.priceToY(priceC + move * lv);
        if (y != null && Math.abs(pos.y - y) <= tol) {
          return { hit: true, anchorIndex: -1, cursor: 'grab' };
        }
      }
    }
    return { hit: false, anchorIndex: -1, cursor: 'default' };
  }

  // 12. Fib Time Zone & Cyclic Lines
  if ((drawing.tool === 'fib_time_zone' || drawing.tool === 'cyclic_lines' || drawing.tool === 'time_cycles') && anchors.length >= 2) {
    const dx = Math.max(6, Math.abs(anchors[1].x - anchors[0].x));
    const seq = drawing.tool === 'fib_time_zone' ? [0, 1, 2, 3, 5, 8, 13, 21, 34] : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    for (const k of seq) {
      const x = anchors[0].x + k * dx;
      if (x > plotW) break;
      if (Math.abs(pos.x - x) <= tol) {
        return { hit: true, anchorIndex: -1, cursor: 'grab' };
      }
    }
    return { hit: false, anchorIndex: -1, cursor: 'default' };
  }

  // 13. Fib Speed Fan & Gann Fan
  if ((drawing.tool === 'fib_speed_fan' || drawing.tool === 'gann_fan') && anchors.length >= 2) {
    const p0 = anchors[0];
    const p1 = anchors[1];
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const mults = drawing.tool === 'gann_fan' ? [0.125, 0.25, 0.5, 1, 2, 4] : [0.25, 0.382, 0.5, 0.618, 0.75, 1];
    for (const m of mults) {
      if (distToSegment(pos, p0, { x: p0.x + dx * 3, y: p0.y + dy * m * 3 }) <= tol) {
        return { hit: true, anchorIndex: -1, cursor: 'grab' };
      }
    }
    return { hit: false, anchorIndex: -1, cursor: 'default' };
  }

  // 14. Curve / Arc (sampled quadratic bezier)
  if ((drawing.tool === 'curve' || drawing.tool === 'arc') && anchors.length >= 2) {
    const p0 = anchors[0];
    const p1 = anchors[1];
    const ctrl = anchors[2] ?? { x: (p0.x + p1.x) / 2, y: Math.min(p0.y, p1.y) - 45 };
    let prev = p0;
    for (let i = 1; i <= 16; i++) {
      const t = i / 16;
      const mt = 1 - t;
      const cur = {
        x: mt * mt * p0.x + 2 * mt * t * ctrl.x + t * t * p1.x,
        y: mt * mt * p0.y + 2 * mt * t * ctrl.y + t * t * p1.y,
      };
      if (distToSegment(pos, prev, cur) <= tol) {
        return { hit: true, anchorIndex: -1, cursor: 'grab' };
      }
      prev = cur;
    }
    return { hit: false, anchorIndex: -1, cursor: 'default' };
  }

  // 15. Text & Annotations (realistic label bounding box + leader line)
  if (
    ['text', 'anchored_text', 'price_label', 'flag_mark', 'signpost', 'note', 'price_note', 'callout'].includes(
      drawing.tool
    )
  ) {
    const p0 = anchors[0];
    const labelLen = Math.max(5, (drawing.text || 'Analysis Note').length);
    const estW = Math.min(260, labelLen * 7.2 + 24);
    if (drawing.tool === 'text' || drawing.tool === 'anchored_text') {
      const hit = pos.x >= p0.x - 8 && pos.x <= p0.x + estW && pos.y >= p0.y - 20 && pos.y <= p0.y + 10;
      return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
    }
    if (drawing.tool === 'price_label') {
      const hit = pos.x >= p0.x - 4 && pos.x <= p0.x + 110 && pos.y >= p0.y - 14 && pos.y <= p0.y + 14;
      return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
    }
    if (drawing.tool === 'flag_mark') {
      const hit = pos.x >= p0.x - 8 && pos.x <= p0.x + 24 && pos.y >= p0.y - 30 && pos.y <= p0.y + 6;
      return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
    }
    if (drawing.tool === 'signpost') {
      const hit =
        (pos.x >= p0.x - estW / 2 - 4 && pos.x <= p0.x + estW / 2 + 4 && pos.y >= p0.y - 54 && pos.y <= p0.y - 24) ||
        distToSegment(pos, p0, { x: p0.x, y: p0.y - 28 }) <= tol;
      return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
    }
    const boxPos = anchors[1] ?? { x: p0.x + 28, y: p0.y - 28 };
    const hit =
      distToSegment(pos, p0, boxPos) <= tol ||
      (pos.x >= boxPos.x - 4 && pos.x <= boxPos.x + estW + 12 && pos.y >= boxPos.y - 16 && pos.y <= boxPos.y + 16);
    return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
  }

  // 16. Trend Line / Ray / Extended Line (honor extendLeft / extendRight!)
  if (
    (drawing.tool === 'trend_line' ||
      drawing.tool === 'ray' ||
      drawing.tool === 'extended_line' ||
      drawing.tool === 'info_line' ||
      drawing.tool === 'trend_angle') &&
    anchors.length >= 2
  ) {
    const extL = drawing.tool === 'extended_line' || (drawing.tool === 'trend_line' && !!drawing.style.extendLeft);
    const extR =
      drawing.tool === 'ray' ||
      drawing.tool === 'extended_line' ||
      (drawing.tool === 'trend_line' && !!drawing.style.extendRight);
    const hit = distToExtendedLine(pos, anchors[0], anchors[1], extL, extR) <= tol;
    return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
  }

  // 17. Single-point fallback
  if (anchors.length === 1) {
    const hit = Math.hypot(pos.x - anchors[0].x, pos.y - anchors[0].y) <= 24;
    return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
  }

  // 18. Generic Polyline / Segments (Patterns, Brush, Highlighter, Path, Arrow)
  for (let i = 0; i < anchors.length - 1; i++) {
    if (distToSegment(pos, anchors[i], anchors[i + 1]) <= tol) {
      return { hit: true, anchorIndex: -1, cursor: 'grab' };
    }
  }

  return { hit: false, anchorIndex: -1, cursor: 'default' };
}

function pointInBox(p: ScreenPoint, minX: number, maxX: number, minY: number, maxY: number): boolean {
  return p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY;
}

function segmentsIntersect(a: ScreenPoint, b: ScreenPoint, c: ScreenPoint, d: ScreenPoint): boolean {
  const ccw = (p1: ScreenPoint, p2: ScreenPoint, p3: ScreenPoint) =>
    (p3.y - p1.y) * (p2.x - p1.x) > (p2.y - p1.y) * (p3.x - p1.x);
  return ccw(a, c, d) !== ccw(b, c, d) && ccw(a, b, c) !== ccw(a, b, d);
}

function segmentIntersectsBox(
  a: ScreenPoint,
  b: ScreenPoint,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number
): boolean {
  if (pointInBox(a, minX, maxX, minY, maxY) || pointInBox(b, minX, maxX, minY, maxY)) return true;
  if (Math.max(a.x, b.x) < minX || Math.min(a.x, b.x) > maxX || Math.max(a.y, b.y) < minY || Math.min(a.y, b.y) > maxY) {
    return false;
  }
  const tl = { x: minX, y: minY };
  const tr = { x: maxX, y: minY };
  const br = { x: maxX, y: maxY };
  const bl = { x: minX, y: maxY };
  return (
    segmentsIntersect(a, b, tl, tr) ||
    segmentsIntersect(a, b, tr, br) ||
    segmentsIntersect(a, b, br, bl) ||
    segmentsIntersect(a, b, bl, tl)
  );
}

/**
 * Tests whether a drawing intersects a screen-space selection marquee rectangle (Ctrl+Drag multi-select).
 */
export function doesDrawingIntersectRect(
  drawing: DrawingObject,
  rect: { x1: number; y1: number; x2: number; y2: number },
  mapper: CanvasMapper
): boolean {
  const minX = Math.min(rect.x1, rect.x2);
  const maxX = Math.max(rect.x1, rect.x2);
  const minY = Math.min(rect.y1, rect.y2);
  const maxY = Math.max(rect.y1, rect.y2);
  const plotW = mapper.plotWidth ?? mapper.width;

  const anchors = getDrawingAnchors(drawing, mapper);
  if (anchors.length === 0) return false;

  // 1. Any anchor inside marquee box -> immediate hit
  for (let i = 0; i < anchors.length; i++) {
    if (pointInBox(anchors[i], minX, maxX, minY, maxY)) return true;
  }

  // 2. Infinite / semi-infinite lines
  if (drawing.tool === 'horizontal_line') {
    return anchors[0].y >= minY && anchors[0].y <= maxY;
  }
  if (drawing.tool === 'horizontal_ray') {
    return anchors[0].y >= minY && anchors[0].y <= maxY && maxX >= anchors[0].x;
  }
  if (drawing.tool === 'vertical_line') {
    return anchors[0].x >= minX && anchors[0].x <= maxX;
  }
  if (drawing.tool === 'cross_line') {
    return (anchors[0].y >= minY && anchors[0].y <= maxY) || (anchors[0].x >= minX && anchors[0].x <= maxX);
  }

  // 3. Long / Short Position boxes
  if ((drawing.tool === 'long_position' || drawing.tool === 'short_position') && drawing.positionMeta) {
    const x1 = anchors[0].x;
    const x2 = anchors[1]?.x ?? x1 + 140;
    const yEntry = anchors[0].y;
    const yStop = mapper.priceToY(drawing.positionMeta.stopPrice) ?? yEntry;
    const yTarget = mapper.priceToY(drawing.positionMeta.targetPrice) ?? yEntry;
    const bMinX = Math.min(x1, x2);
    const bMaxX = Math.max(x1, x2);
    const bMinY = Math.min(yEntry, yStop, yTarget);
    const bMaxY = Math.max(yEntry, yStop, yTarget);
    return bMinX <= maxX && bMaxX >= minX && bMinY <= maxY && bMaxY >= minY;
  }

  // 4. Box-like tools (Rectangle, Fib Retracement, Ellipse, Circle, Ranges, Gann Box, FRVP)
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
      'ellipse',
    ].includes(drawing.tool) &&
    anchors.length >= 2
  ) {
    const bMinX = drawing.style.extendLeft ? 0 : Math.min(anchors[0].x, anchors[1].x);
    const bMaxX = drawing.style.extendRight ? plotW : Math.max(anchors[0].x, anchors[1].x);
    const bMinY = Math.min(anchors[0].y, anchors[1].y);
    const bMaxY = Math.max(anchors[0].y, anchors[1].y);
    return bMinX <= maxX && bMaxX >= minX && bMinY <= maxY && bMaxY >= minY;
  }

  if (drawing.tool === 'circle' && anchors.length >= 2) {
    const r = Math.hypot(anchors[1].x - anchors[0].x, anchors[1].y - anchors[0].y);
    const closestX = Math.max(minX, Math.min(anchors[0].x, maxX));
    const closestY = Math.max(minY, Math.min(anchors[0].y, maxY));
    return Math.hypot(anchors[0].x - closestX, anchors[0].y - closestY) <= r;
  }

  // 5. Text & Annotations bounding boxes
  if (
    ['text', 'anchored_text', 'price_label', 'flag_mark', 'signpost', 'note', 'price_note', 'callout'].includes(
      drawing.tool
    )
  ) {
    const p0 = anchors[0];
    const labelLen = Math.max(5, (drawing.text || 'Analysis Note').length);
    const estW = Math.min(260, labelLen * 7.5 + 24);
    const bMinX = p0.x - 8;
    const bMaxX = p0.x + estW;
    const bMinY = p0.y - 24;
    const bMaxY = p0.y + 12;
    return bMinX <= maxX && bMaxX >= minX && bMinY <= maxY && bMaxY >= minY;
  }

  // 6. Extended Trend Line / Ray / Extended Line
  if (
    (drawing.tool === 'trend_line' ||
      drawing.tool === 'ray' ||
      drawing.tool === 'extended_line' ||
      drawing.tool === 'info_line' ||
      drawing.tool === 'trend_angle') &&
    anchors.length >= 2
  ) {
    const a = anchors[0];
    const b = anchors[1];
    const extL = drawing.tool === 'extended_line' || (drawing.tool === 'trend_line' && !!drawing.style.extendLeft);
    const extR =
      drawing.tool === 'ray' ||
      drawing.tool === 'extended_line' ||
      (drawing.tool === 'trend_line' && !!drawing.style.extendRight);
    let pA = a;
    let pB = b;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (Math.abs(dx) > 0.001) {
      const slope = dy / dx;
      if (extL) {
        const tx = dx >= 0 ? 0 : plotW;
        pA = { x: tx, y: a.y + (tx - a.x) * slope };
      }
      if (extR) {
        const tx = dx >= 0 ? plotW : 0;
        pB = { x: tx, y: a.y + (tx - a.x) * slope };
      }
    }
    return segmentIntersectsBox(pA, pB, minX, maxX, minY, maxY);
  }

  // 7. Generic segments (Brush, Highlighter, Path, Polyline, Arrow, Patterns, Channels, etc.)
  for (let i = 0; i < anchors.length - 1; i++) {
    if (segmentIntersectsBox(anchors[i], anchors[i + 1], minX, maxX, minY, maxY)) {
      return true;
    }
  }

  return false;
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
