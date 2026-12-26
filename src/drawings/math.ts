import { Candle, DrawingObject, DrawingPoint, DrawingToolId, MagnetMode, SymbolId } from '../data/types';
import { INSTRUMENTS } from '../data/instruments';
import { DEFAULT_FIB_LEVELS } from './catalog';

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

export interface AnchorEntry {
  index: number;
  point: ScreenPoint;
}

export function hexToRgba(hex: string, alpha: number): string {
  const safeAlpha = Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1;
  if (typeof hex !== 'string') return `rgba(41, 98, 255, ${safeAlpha})`;
  const trimmed = hex.trim();

  // Support rgb() / rgba() strings cleanly
  const rgbMatch = trimmed.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  if (rgbMatch) {
    const r = Math.max(0, Math.min(255, Math.round(Number(rgbMatch[1]))));
    const g = Math.max(0, Math.min(255, Math.round(Number(rgbMatch[2]))));
    const b = Math.max(0, Math.min(255, Math.round(Number(rgbMatch[3]))));
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${safeAlpha})`;
    }
  }

  const clean = trimmed.replace('#', '');
  if (clean.length === 3 || clean.length === 4) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${safeAlpha})`;
    }
  }
  if (clean.length === 6 || clean.length === 8) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${safeAlpha})`;
    }
  }
  return trimmed || `rgba(41, 98, 255, ${safeAlpha})`;
}

export function normalizeHexColor(color: string | undefined, fallback = '#2962FF'): string {
  if (!color || typeof color !== 'string') return fallback;
  const trimmed = color.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`;
  }
  if (/^#[0-9a-fA-F]{8}$/.test(trimmed)) return trimmed.slice(0, 7);
  const rgbMatch = trimmed.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
  if (rgbMatch) {
    const toHex = (n: number) =>
      Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
    }
  }
  return fallback;
}

export function distToSegment(p: ScreenPoint, a: ScreenPoint, b: ScreenPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (!Number.isFinite(lenSq) || lenSq < 1e-12) return Math.hypot(p.x - a.x, p.y - a.y);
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
  if (!Number.isFinite(lenSq) || lenSq < 1e-6) return Math.hypot(p.x - a.x, p.y - a.y);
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
    const dy = yj - yi;
    if (Math.abs(dy) < 1e-12) continue;
    const intersect = yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / dy + xi;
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
  if (
    magnetMode === 'off' ||
    mapper.candles.length === 0 ||
    !Number.isFinite(rawPoint.time) ||
    !Number.isFinite(screenPos.x) ||
    !Number.isFinite(screenPos.y)
  ) {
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
  const validNearestX = nearestX != null && Number.isFinite(nearestX) ? nearestX : null;
  if (magnetMode === 'weak' && validNearestX != null && Math.abs(validNearestX - screenPos.x) > 32) {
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
    if (!Number.isFinite(cand.price)) continue;
    const cy = mapper.priceToY(cand.price);
    if (cy == null || !Number.isFinite(cy)) continue;
    const d = Math.abs(cy - screenPos.y);
    if (d < minPyDist) {
      minPyDist = d;
      best = cand;
      bestY = cy;
    }
  }

  const thresholdPx = magnetMode === 'strong' ? Infinity : 26;
  if (bestY != null && minPyDist <= thresholdPx) {
    return {
      point: { time: nearest.time, price: best.price },
      snapped: true,
      snapKind: best.kind,
      screen: { x: validNearestX ?? screenPos.x, y: bestY },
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
 * Screen-space Ramer–Douglas–Peucker decimation for freehand brush/highlighter strokes.
 * Always preserves first and last points and significant corners while removing redundant micro-samples.
 */
export function simplifyFreehandPoints(
  points: DrawingPoint[],
  mapper: CanvasMapper,
  epsilonPx = 1.6
): DrawingPoint[] {
  if (points.length <= 2) return points;
  const screenPts: Array<ScreenPoint | null> = points.map((p) => {
    const x = mapper.timeToX(p.time);
    const y = mapper.priceToY(p.price);
    if (x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x, y };
  });
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    if (end - start <= 1) continue;
    const a = screenPts[start];
    const b = screenPts[end];
    if (!a || !b) {
      for (let i = start + 1; i < end; i++) keep[i] = 1;
      continue;
    }
    let maxDist = -1;
    let maxIdx = -1;
    for (let i = start + 1; i < end; i++) {
      const p = screenPts[i];
      if (!p) {
        keep[i] = 1;
        continue;
      }
      const d = distToSegment(p, a, b);
      if (d > maxDist) {
        maxDist = d;
        maxIdx = i;
      }
    }
    if (maxDist > epsilonPx && maxIdx !== -1) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }

  const out: DrawingPoint[] = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) out.push(points[i]);
  }
  return out.length >= 2 ? out : [points[0], points[points.length - 1]];
}

/**
 * Computes the quadratic Bezier control point so a curve from `p0` to `p1`
 * passes directly through `apex` at t = 0.5.
 */
export function computePassThroughQuadControl(
  p0: ScreenPoint,
  p1: ScreenPoint,
  apex: ScreenPoint
): ScreenPoint {
  return {
    x: 2 * apex.x - 0.5 * (p0.x + p1.x),
    y: 2 * apex.y - 0.5 * (p0.y + p1.y),
  };
}

/**
 * Computes TradingView-style 3-point Projection sector geometry from origin p0 through
 * anchor p1 to projected target p2. Interpolates radius smoothly from |p1 - p0| to |p2 - p0|
 * along the shortest angular sweep so both handles always sit exactly on the perimeter
 * (exact circle when r1 === r2, smooth spiral arc when r1 !== r2 — zero floating handles).
 */
export function buildProjectionSectorGeometry(
  p0: ScreenPoint,
  p1: ScreenPoint,
  p2: ScreenPoint,
  steps = 28
): {
  r1: number;
  r2: number;
  a1: number;
  diff: number;
  arcPoints: ScreenPoint[];
  midPoint: ScreenPoint;
  firstHalfPoly: ScreenPoint[];
  secondHalfPoly: ScreenPoint[];
  fullPoly: ScreenPoint[];
} {
  const r1 = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  const r2 = Math.hypot(p2.x - p0.x, p2.y - p0.y);
  const a1 = Math.atan2(p1.y - p0.y, p1.x - p0.x);
  const a2 = Math.atan2(p2.y - p0.y, p2.x - p0.x);
  let diff = a2 - a1;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;

  const n = Math.max(8, Math.round(steps / 2) * 2);
  const halfIdx = n / 2;
  const arcPoints: ScreenPoint[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const r = r1 + (r2 - r1) * t;
    const a = a1 + diff * t;
    arcPoints.push({
      x: p0.x + Math.cos(a) * r,
      y: p0.y + Math.sin(a) * r,
    });
  }
  const midPoint = arcPoints[halfIdx];
  const firstHalfPoly = [p0, ...arcPoints.slice(0, halfIdx + 1)];
  const secondHalfPoly = [p0, ...arcPoints.slice(halfIdx)];
  const fullPoly = [p0, ...arcPoints];
  return { r1, r2, a1, diff, arcPoints, midPoint, firstHalfPoly, secondHalfPoly, fullPoly };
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
  if (ox == null || oy == null || !Number.isFinite(ox) || !Number.isFinite(oy)) return null;
  if (!Number.isFinite(targetScreen.x) || !Number.isFinite(targetScreen.y)) return null;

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
    'brush',
    'highlighter',
    'rotated_rectangle',
    'parallel_channel',
    'flat_channel',
    'disjoint_channel',
    'fib_channel',
    'regression_trend',
    'forecast',
    'double_curve',
    'path',
    'polyline',
  ].includes(tool);

  const isSquareLike = [
    'rectangle',
    'ellipse',
    'gann_box',
    'gann_square',
    'gann_square_fixed',
    'fib_circles',
  ].includes(tool);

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
  if (nextTime == null || nextPrice == null || !Number.isFinite(nextTime) || !Number.isFinite(nextPrice)) {
    return null;
  }
  return {
    screen: { x: sx, y: sy },
    point: { time: nextTime, price: nextPrice },
  };
}

/**
 * Returns mapped screen points WITH their true anchor indices so off-screen/null points
 * never shift subsequent anchor indices during hit-testing, handle rendering, or resizing.
 */
export function getDrawingAnchorEntries(drawing: DrawingObject, mapper: CanvasMapper): AnchorEntry[] {
  const mapped: Array<ScreenPoint | null> = drawing.points.map((p) => {
    const x = mapper.timeToX(p.time);
    const y = mapper.priceToY(p.price);
    if (x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x, y };
  });

  if (drawing.tool === 'rectangle') {
    const p0 = mapped[0];
    const p1 = mapped[1];
    if (!p0 || !p1) return [];
    const midX = (p0.x + p1.x) / 2;
    const midY = (p0.y + p1.y) / 2;
    return [
      { index: 0, point: p0 },
      { index: 1, point: p1 },
      { index: 2, point: { x: p1.x, y: p0.y } },
      { index: 3, point: { x: p0.x, y: p1.y } },
      { index: 4, point: { x: midX, y: p0.y } },
      { index: 5, point: { x: midX, y: p1.y } },
      { index: 6, point: { x: p0.x, y: midY } },
      { index: 7, point: { x: p1.x, y: midY } },
    ];
  }

  if (drawing.tool === 'ellipse') {
    const p0 = mapped[0];
    const p1 = mapped[1];
    if (!p0 || !p1) return [];
    const cx = (p0.x + p1.x) / 2;
    const cy = (p0.y + p1.y) / 2;
    return [
      { index: 0, point: p0 },
      { index: 1, point: p1 },
      { index: 2, point: { x: cx, y: p0.y } },
      { index: 3, point: { x: cx, y: p1.y } },
      { index: 4, point: { x: p0.x, y: cy } },
      { index: 5, point: { x: p1.x, y: cy } },
    ];
  }

  if ((drawing.tool === 'long_position' || drawing.tool === 'short_position') && drawing.positionMeta) {
    const p0 = mapped[0];
    if (!p0) return [];
    const entryX = p0.x;
    const rawEndX = drawing.points[1] ? mapper.timeToX(drawing.points[1].time) : null;
    const validEndX = rawEndX != null && Number.isFinite(rawEndX) ? rawEndX : null;
    const endX = validEndX != null ? Math.max(entryX + 6, validEndX) : entryX + 120;
    const midX = (entryX + endX) / 2;
    const yEntry = p0.y;
    const stopY = mapper.priceToY(drawing.positionMeta.stopPrice);
    const targetY = mapper.priceToY(drawing.positionMeta.targetPrice);

    const out: AnchorEntry[] = [
      { index: 0, point: { x: entryX, y: yEntry } },
      { index: 1, point: { x: endX, y: yEntry } },
    ];
    if (stopY != null && Number.isFinite(stopY)) out.push({ index: 2, point: { x: midX, y: stopY } });
    if (targetY != null && Number.isFinite(targetY)) out.push({ index: 3, point: { x: midX, y: targetY } });
    return out;
  }

  const entries: AnchorEntry[] = [];
  for (let i = 0; i < mapped.length; i++) {
    const pt = mapped[i];
    if (pt) entries.push({ index: i, point: pt });
  }
  return entries;
}

/**
 * Returns interactive anchor screen coordinates for a drawing:
 * - Rectangle: 4 corners (0=p0, 1=p1, 2=(p1.x, p0.y), 3=(p0.x, p1.y))
 *   + 4 edge midpoints (4=(midX, p0.y), 5=(midX, p1.y), 6=(p0.x, midY), 7=(p1.x, midY))
 * - Long/Short Position: 0=Entry-Left, 1=Entry-Right (duration), 2=Stop-Center, 3=Target-Center
 * - Other tools: mapped screen coordinates of drawing.points
 */
export function getDrawingAnchors(drawing: DrawingObject, mapper: CanvasMapper): ScreenPoint[] {
  return getDrawingAnchorEntries(drawing, mapper).map((e) => e.point);
}

/**
 * Returns the set of visible/interactive anchor indices for a rectangle of given screen dimensions.
 * Corners (0..3) are always included; top/bottom midpoints (4,5) when width >= 24;
 * left/right midpoints (6,7) when height >= 24.
 */
export function getVisibleRectAnchorSet(width: number, height: number): Set<number> {
  const set = new Set<number>([0, 1, 2, 3]);
  if (Math.abs(width) >= 24) {
    set.add(4);
    set.add(5);
  }
  if (Math.abs(height) >= 24) {
    set.add(6);
    set.add(7);
  }
  return set;
}

/**
 * Computes the parallel/flat/disjoint/fib channel secondary baseline offsetY safely
 * even when the channel is drawn right-to-left (p1.x < p0.x) or vertically (p1.x === p0.x).
 */
export function computeChannelOffsetY(
  tool: DrawingToolId,
  p0: ScreenPoint,
  p1: ScreenPoint,
  p2?: ScreenPoint
): number {
  if (tool === 'fib_channel') {
    return p2 ? p2.y - p0.y : -60;
  }
  if (!p2) return -48;
  const dx = p1.x - p0.x;
  if (Math.abs(dx) <= 0.5) return p2.y - p0.y;
  return p2.y - (p0.y + ((p2.x - p0.x) / dx) * (p1.y - p0.y));
}

function estimateTextBounds(text: string, fontSize: number, maxWidthCap = 320): { w: number; h: number; lines: string[] } {
  const safeFont = Math.max(9, Number.isFinite(fontSize) ? fontSize : 12);
  const lines = (text || 'Analysis Note').split('\n');
  let maxLen = 4;
  for (const ln of lines) {
    if (ln.length > maxLen) maxLen = ln.length;
  }
  const w = Math.min(maxWidthCap, maxLen * (safeFont * 0.62) + 20);
  const h = lines.length * (safeFont * 1.25) + 8;
  return { w, h, lines };
}

/**
 * Pure resize state update when dragging an anchor handle on any drawing.
 * Enforces 8-handle Rectangle resizing and TradingView Long/Short Position clamping.
 */
export function computeResizedDrawingPoints(
  drawing: DrawingObject,
  anchorIndex: number,
  newPoint: DrawingPoint,
  origPoints: DrawingPoint[],
  origMeta?: DrawingObject['positionMeta'],
  decimalsOverride?: number,
  minDurationSec = 60
): Partial<DrawingObject> {
  if (!Number.isFinite(newPoint.time) || !Number.isFinite(newPoint.price)) {
    return {};
  }
  const spec = INSTRUMENTS[drawing.symbol] ?? { decimals: 5, tickSize: 0.00001 };
  const decimals = Math.max(0, Math.min(10, Math.floor(decimalsOverride ?? spec.decimals)));
  const minTick = spec.tickSize || Math.pow(10, -decimals);
  const safeMinDur = Math.max(60, Number.isFinite(minDurationSec) ? minDurationSec : 60);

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

  if (drawing.tool === 'ellipse' && origPoints.length >= 2) {
    const p0 = { ...origPoints[0] };
    const p1 = { ...origPoints[1] };
    if (anchorIndex === 0) return { points: [newPoint, p1] };
    if (anchorIndex === 1) return { points: [p0, newPoint] };
    if (anchorIndex === 2) return { points: [{ time: p0.time, price: newPoint.price }, p1] };
    if (anchorIndex === 3) return { points: [p0, { time: p1.time, price: newPoint.price }] };
    if (anchorIndex === 4) return { points: [{ time: newPoint.time, price: p0.price }, p1] };
    if (anchorIndex === 5) return { points: [p0, { time: newPoint.time, price: p1.price }] };
  }

  // Long / Short Position handles: 0=Entry-Left, 1=Entry-Right (duration), 2=Stop, 3=Target
  if ((drawing.tool === 'long_position' || drawing.tool === 'short_position') && origMeta && origPoints.length >= 1) {
    const isLong = drawing.tool === 'long_position';
    const entryPrice = origPoints[0].price;
    const origDuration = Math.max(safeMinDur, (origPoints[1]?.time ?? origPoints[0].time + 3600) - origPoints[0].time);

    if (anchorIndex === 0) {
      // Clamp entry strictly between stop and target so zones never invert
      let clampedEntry: number;
      if (isLong) {
        const lo = origMeta.stopPrice + minTick;
        const hi = origMeta.targetPrice - minTick;
        clampedEntry = hi >= lo ? Math.min(hi, Math.max(lo, newPoint.price)) : (origMeta.stopPrice + origMeta.targetPrice) / 2;
      } else {
        const lo = origMeta.targetPrice + minTick;
        const hi = origMeta.stopPrice - minTick;
        clampedEntry = hi >= lo ? Math.max(lo, Math.min(hi, newPoint.price)) : (origMeta.stopPrice + origMeta.targetPrice) / 2;
      }
      const roundedEntry = Number(clampedEntry.toFixed(decimals));
      const origEnd = origPoints[1]?.time ?? newPoint.time + origDuration;
      const clampedStartTime = Math.min(newPoint.time, origEnd - safeMinDur);
      const nextEndTime = Math.max(clampedStartTime + safeMinDur, origEnd);
      return {
        points: [
          { time: clampedStartTime, price: roundedEntry },
          { time: nextEndTime, price: roundedEntry },
        ],
      };
    }

    if (anchorIndex === 1) {
      const nextEndTime = Math.max(origPoints[0].time + safeMinDur, newPoint.time);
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
  if (anchorIndex < 0 || anchorIndex >= origPoints.length) return {};
  const nextPoints = origPoints.map((p, idx) => (idx === anchorIndex ? newPoint : p));
  return { points: nextPoints };
}

export function getAnchorCursor(drawing: DrawingObject, anchorIndex: number): string {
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
  if (drawing.tool === 'ellipse') {
    if (anchorIndex === 0 || anchorIndex === 1) return 'nwse-resize';
    if (anchorIndex === 2 || anchorIndex === 3) return 'ns-resize';
    if (anchorIndex === 4 || anchorIndex === 5) return 'ew-resize';
  }
  if (drawing.tool === 'circle') {
    return anchorIndex === 0 ? 'move' : 'nwse-resize';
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
  if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y)) {
    return { hit: false, anchorIndex: -1, cursor: 'default' };
  }

  const plotW = mapper.plotWidth ?? mapper.width;
  const plotH = mapper.plotHeight ?? mapper.height;
  const tol = tolerancePx;
  const anchorTol = tolerancePx + 2;
  const borderTol = Math.max(6, Math.round(tolerancePx * 0.75));

  // Fast path for infinite single-axis lines even if anchor timestamp/price is off-screen
  if (drawing.tool === 'horizontal_line' && drawing.points[0]) {
    const y0 = mapper.priceToY(drawing.points[0].price);
    if (y0 == null || !Number.isFinite(y0)) return { hit: false, anchorIndex: -1, cursor: 'default' };
    if (allowAnchors) {
      const x0 = mapper.timeToX(drawing.points[0].time);
      if (x0 != null && Number.isFinite(x0) && Math.hypot(pos.x - x0, pos.y - y0) <= anchorTol) {
        return { hit: true, anchorIndex: 0, cursor: 'ns-resize' };
      }
    }
    return Math.abs(pos.y - y0) <= tol
      ? { hit: true, anchorIndex: -1, cursor: 'ns-resize' }
      : { hit: false, anchorIndex: -1, cursor: 'default' };
  }
  if (drawing.tool === 'vertical_line' && drawing.points[0]) {
    const x0 = mapper.timeToX(drawing.points[0].time);
    if (x0 == null || !Number.isFinite(x0)) return { hit: false, anchorIndex: -1, cursor: 'default' };
    if (allowAnchors) {
      const y0 = mapper.priceToY(drawing.points[0].price);
      if (y0 != null && Number.isFinite(y0) && Math.hypot(pos.x - x0, pos.y - y0) <= anchorTol) {
        return { hit: true, anchorIndex: 0, cursor: 'ew-resize' };
      }
    }
    return Math.abs(pos.x - x0) <= tol
      ? { hit: true, anchorIndex: -1, cursor: 'ew-resize' }
      : { hit: false, anchorIndex: -1, cursor: 'default' };
  }

  const anchorEntries = getDrawingAnchorEntries(drawing, mapper);
  if (anchorEntries.length === 0) return { hit: false, anchorIndex: -1, cursor: 'default' };
  const byIndex = new Map<number, ScreenPoint>();
  for (const e of anchorEntries) byIndex.set(e.index, e.point);
  const anchors = anchorEntries.map((e) => e.point);

  // 1. Check anchor handles ONLY when the drawing is already selected (allowAnchors=true),
  //    so clicking/dragging an unselected drawing always moves it cleanly without accidental resizing!
  const skipFreehandAnchors =
    (drawing.tool === 'brush' || drawing.tool === 'highlighter') && drawing.points.length > 2;
  if (allowAnchors && !skipFreehandAnchors) {
    let rectVisibleAnchors: Set<number> | null = null;
    if (drawing.tool === 'rectangle' && byIndex.has(0) && byIndex.has(1)) {
      const a0 = byIndex.get(0)!;
      const a1 = byIndex.get(1)!;
      rectVisibleAnchors = getVisibleRectAnchorSet(Math.abs(a1.x - a0.x), Math.abs(a1.y - a0.y));
    }
    let bestEntry: AnchorEntry | null = null;
    let bestDist = Infinity;
    for (const entry of anchorEntries) {
      if (rectVisibleAnchors && !rectVisibleAnchors.has(entry.index)) continue;
      if (drawing.tool === 'ellipse' && (entry.index < 2 || entry.index > 5)) continue;
      const d = Math.hypot(pos.x - entry.point.x, pos.y - entry.point.y);
      if (d <= anchorTol && d < bestDist) {
        bestDist = d;
        bestEntry = entry;
      }
    }
    if (bestEntry) {
      return { hit: true, anchorIndex: bestEntry.index, cursor: getAnchorCursor(drawing, bestEntry.index) };
    }
  }

  // 2. Semi-infinite / cross single-axis lines
  if (drawing.tool === 'horizontal_ray' && byIndex.has(0)) {
    const a0 = byIndex.get(0)!;
    return pos.x >= a0.x - tol && Math.abs(pos.y - a0.y) <= tol
      ? { hit: true, anchorIndex: -1, cursor: 'grab' }
      : { hit: false, anchorIndex: -1, cursor: 'default' };
  }
  if (drawing.tool === 'cross_line' && byIndex.has(0)) {
    const a0 = byIndex.get(0)!;
    const hit = Math.abs(pos.x - a0.x) <= tol || Math.abs(pos.y - a0.y) <= tol;
    return { hit, anchorIndex: -1, cursor: hit ? 'move' : 'default' };
  }

  // 3. Long / Short Position boxes (allow dragging Stop/Target borders & right edge directly like TradingView!)
  if ((drawing.tool === 'long_position' || drawing.tool === 'short_position') && drawing.positionMeta && byIndex.has(0)) {
    const a0 = byIndex.get(0)!;
    const a1 = byIndex.get(1);
    const x1 = a0.x;
    const x2 = a1?.x ?? x1 + 140;
    const yEntry = a0.y;
    const yStopRaw = mapper.priceToY(drawing.positionMeta.stopPrice);
    const yTargetRaw = mapper.priceToY(drawing.positionMeta.targetPrice);
    const yStop = yStopRaw != null && Number.isFinite(yStopRaw) ? yStopRaw : yEntry;
    const yTarget = yTargetRaw != null && Number.isFinite(yTargetRaw) ? yTargetRaw : yEntry;
    const minX = Math.min(x1, x2);
    const maxX = Math.max(x1, x2);
    const minY = Math.min(yEntry, yStop, yTarget);
    const maxY = Math.max(yEntry, yStop, yTarget);

    if (allowAnchors) {
      let bestIdx = -1;
      let bestDist = Infinity;
      if (pos.x >= minX - 4 && pos.x <= maxX + 4) {
        const dStop = Math.abs(pos.y - yStop);
        if (dStop <= borderTol && dStop < bestDist) {
          bestDist = dStop;
          bestIdx = 2;
        }
        const dTarget = Math.abs(pos.y - yTarget);
        if (dTarget <= borderTol && dTarget < bestDist) {
          bestDist = dTarget;
          bestIdx = 3;
        }
      }
      if (pos.y >= minY - 4 && pos.y <= maxY + 4) {
        const dRight = Math.abs(pos.x - maxX);
        if (dRight <= borderTol && dRight < bestDist) {
          bestDist = dRight;
          bestIdx = 1;
        }
      }
      if (bestIdx !== -1) {
        return {
          hit: true,
          anchorIndex: bestIdx,
          cursor: bestIdx === 1 ? 'ew-resize' : 'ns-resize',
        };
      }
    }
    if (pos.x >= minX - 4 && pos.x <= maxX + 4 && pos.y >= minY - 4 && pos.y <= maxY + 4) {
      return { hit: true, anchorIndex: -1, cursor: 'grab' };
    }
    return { hit: false, anchorIndex: -1, cursor: 'default' };
  }

  // 4. Rectangles, Fib Retracement, Gann Box/Squares, FRVP, Ranges, Bars Pattern, Forecast
  if (
    [
      'rectangle',
      'fib_retracement',
      'gann_box',
      'gann_square',
      'gann_square_fixed',
      'frvp',
      'price_range',
      'date_range',
      'date_price_range',
      'bars_pattern',
      'ghost_feed',
      'forecast',
    ].includes(drawing.tool) &&
    byIndex.has(0) &&
    byIndex.has(1)
  ) {
    const a0 = byIndex.get(0)!;
    const a1 = byIndex.get(1)!;
    const rMinX = Math.min(a0.x, a1.x);
    const rMaxX = Math.max(a0.x, a1.x);
    const minX = drawing.style.extendLeft ? 0 : rMinX;
    const maxX = drawing.style.extendRight ? plotW : rMaxX;
    const minY = Math.min(a0.y, a1.y);
    const maxY = Math.max(a0.y, a1.y);

    // For selected rectangles, allow resizing from edges when thin/narrow or outside inner drag core
    if (allowAnchors && drawing.tool === 'rectangle') {
      const rw = Math.abs(a1.x - a0.x);
      const rh = Math.abs(a1.y - a0.y);
      const inInnerCore =
        pos.x > rMinX + borderTol &&
        pos.x < rMaxX - borderTol &&
        pos.y > minY + borderTol &&
        pos.y < maxY - borderTol;
      if (Math.min(rw, rh) < 28 || !inInnerCore) {
        let bestEdgeIdx = -1;
        let bestEdgeDist = Infinity;
        if (pos.x >= rMinX - borderTol && pos.x <= rMaxX + borderTol) {
          const d4 = Math.abs(pos.y - a0.y);
          if (d4 <= borderTol && d4 < bestEdgeDist) {
            bestEdgeDist = d4;
            bestEdgeIdx = 4;
          }
          const d5 = Math.abs(pos.y - a1.y);
          if (d5 <= borderTol && d5 < bestEdgeDist) {
            bestEdgeDist = d5;
            bestEdgeIdx = 5;
          }
        }
        if (pos.y >= minY - borderTol && pos.y <= maxY + borderTol) {
          const d6 = Math.abs(pos.x - a0.x);
          if (d6 <= borderTol && d6 < bestEdgeDist) {
            bestEdgeDist = d6;
            bestEdgeIdx = 6;
          }
          const d7 = Math.abs(pos.x - a1.x);
          if (d7 <= borderTol && d7 < bestEdgeDist) {
            bestEdgeDist = d7;
            bestEdgeIdx = 7;
          }
        }
        if (bestEdgeIdx !== -1) {
          return { hit: true, anchorIndex: bestEdgeIdx, cursor: getAnchorCursor(drawing, bestEdgeIdx) };
        }
      }
    }

    if (pos.x >= minX - tol && pos.x <= maxX + tol && pos.y >= minY - tol && pos.y <= maxY + tol) {
      return { hit: true, anchorIndex: -1, cursor: 'grab' };
    }
    if (
      (drawing.tool === 'bars_pattern' || drawing.tool === 'ghost_feed') &&
      pos.x >= rMaxX - tol &&
      pos.x <= rMaxX + Math.max(24, rMaxX - rMinX) + tol &&
      pos.y >= minY - Math.max(20, (maxY - minY) * 0.5) - tol &&
      pos.y <= maxY + Math.max(20, (maxY - minY) * 0.5) + tol
    ) {
      return { hit: true, anchorIndex: -1, cursor: 'grab' };
    }
    if (drawing.tool === 'forecast' && distToSegment(pos, a0, a1) <= tol) {
      return { hit: true, anchorIndex: -1, cursor: 'grab' };
    }
    // Also hit Fib Retracement levels extending outside [0, 1] (e.g. 1.618 or custom negative/ext ratios)
    if (drawing.tool === 'fib_retracement' && pos.x >= minX - tol && pos.x <= maxX + tol) {
      const levels = (drawing.style.fibLevels ?? DEFAULT_FIB_LEVELS).filter((l) => l.visible);
      const startPrice = drawing.style.reverseFib ? drawing.points[0].price : drawing.points[1].price;
      const endPrice = drawing.style.reverseFib ? drawing.points[1].price : drawing.points[0].price;
      for (const lv of levels) {
        const y = mapper.priceToY(startPrice + (endPrice - startPrice) * lv.level);
        if (y != null && Number.isFinite(y) && Math.abs(pos.y - y) <= tol) {
          return { hit: true, anchorIndex: -1, cursor: 'grab' };
        }
      }
    }
    return { hit: false, anchorIndex: -1, cursor: 'default' };
  }

  // 5. Circle & Ellipse
  if (drawing.tool === 'circle' && byIndex.has(0) && byIndex.has(1)) {
    const a0 = byIndex.get(0)!;
    const a1 = byIndex.get(1)!;
    const r = Math.hypot(a1.x - a0.x, a1.y - a0.y);
    const d = Math.hypot(pos.x - a0.x, pos.y - a0.y);
    const hit = d <= r + tol;
    return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
  }
  if (drawing.tool === 'ellipse' && byIndex.has(0) && byIndex.has(1)) {
    const a0 = byIndex.get(0)!;
    const a1 = byIndex.get(1)!;
    const cx = (a0.x + a1.x) / 2;
    const cy = (a0.y + a1.y) / 2;
    const rx = Math.max(4, Math.abs(a1.x - a0.x) / 2);
    const ry = Math.max(4, Math.abs(a1.y - a0.y) / 2);
    const norm = ((pos.x - cx) / (rx + tol)) ** 2 + ((pos.y - cy) / (ry + tol)) ** 2;
    const hit = norm <= 1;
    return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
  }

  // 6. Triangle
  if (drawing.tool === 'triangle' && byIndex.has(0) && byIndex.has(1)) {
    const p0 = byIndex.get(0)!;
    const p1 = byIndex.get(1)!;
    const c = byIndex.get(2) ?? { x: p0.x + (p1.x - p0.x) * 0.5, y: p0.y - Math.abs(p1.x - p0.x) * 0.6 };
    const hit =
      distToSegment(pos, p0, p1) <= tol ||
      distToSegment(pos, p1, c) <= tol ||
      distToSegment(pos, c, p0) <= tol ||
      pointInPolygon(pos, [p0, p1, c]);
    return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
  }

  // 7. Rotated Rectangle
  if (drawing.tool === 'rotated_rectangle' && byIndex.has(0) && byIndex.has(1)) {
    const p0 = byIndex.get(0)!;
    const p1 = byIndex.get(1)!;
    const p2 = byIndex.get(2);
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
    byIndex.has(0) &&
    byIndex.has(1)
  ) {
    const p0 = byIndex.get(0)!;
    const p1 = byIndex.get(1)!;
    const p2 = byIndex.get(2);
    const offsetY = computeChannelOffsetY(drawing.tool, p0, p1, p2);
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
      pointInPolygon(pos, [p0, p1, c1, c0]) ||
      (drawing.tool === 'fib_channel' &&
        (distToExtendedLine(pos, { x: p0.x, y: p0.y + offsetY * 1.618 }, { x: p1.x, y: p1.y + offsetY * 1.618 }, extL, extR) <= tol ||
          pointInPolygon(pos, [p0, p1, { x: p1.x, y: p1.y + offsetY * 1.618 }, { x: p0.x, y: p0.y + offsetY * 1.618 }])));
    return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
  }

  // 9. Pitchforks (Standard, Schiff, Modified Schiff, Inside Pitchfork)
  if (
    (drawing.tool === 'pitchfork' ||
      drawing.tool === 'schiff_pitchfork' ||
      drawing.tool === 'mod_schiff_pitchfork' ||
      drawing.tool === 'inside_pitchfork') &&
    byIndex.has(0) &&
    byIndex.has(1)
  ) {
    const p0 = byIndex.get(0)!;
    const p1 = byIndex.get(1)!;
    const anchor2 = byIndex.get(2) ?? { x: p1.x + 30, y: p0.y + (p0.y - p1.y) * 0.5 };
    const mid: ScreenPoint = { x: (p1.x + anchor2.x) / 2, y: (p1.y + anchor2.y) / 2 };
    let origin = p0;
    if (drawing.tool === 'schiff_pitchfork') origin = { x: p0.x, y: (p0.y + p1.y) / 2 };
    else if (drawing.tool === 'mod_schiff_pitchfork') origin = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
    else if (drawing.tool === 'inside_pitchfork') origin = { x: (p0.x + mid.x) / 2, y: (p0.y + mid.y) / 2 };
    const vx = mid.x - origin.x;
    const vy = mid.y - origin.y;
    const hit =
      distToExtendedLine(pos, origin, mid, false, true) <= tol ||
      distToExtendedLine(pos, p1, { x: p1.x + vx, y: p1.y + vy }, false, true) <= tol ||
      distToExtendedLine(pos, anchor2, { x: anchor2.x + vx, y: anchor2.y + vy }, false, true) <= tol ||
      distToSegment(pos, p1, anchor2) <= tol;
    return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
  }

  // 9b. Regression Trend (channel lines between p0 and p1 + optional extension)
  if (drawing.tool === 'regression_trend' && byIndex.has(0) && byIndex.has(1)) {
    const p0 = byIndex.get(0)!;
    const p1 = byIndex.get(1)!;
    const extL = !!drawing.style.extendLeft;
    const extR = !!drawing.style.extendRight;
    const halfBand = Math.max(18, Math.abs(p1.y - p0.y) * 0.35);
    const u0 = { x: p0.x, y: p0.y - halfBand };
    const u1 = { x: p1.x, y: p1.y - halfBand };
    const l0 = { x: p0.x, y: p0.y + halfBand };
    const l1 = { x: p1.x, y: p1.y + halfBand };
    const hit =
      distToExtendedLine(pos, p0, p1, extL, extR) <= tol ||
      distToExtendedLine(pos, u0, u1, extL, extR) <= tol ||
      distToExtendedLine(pos, l0, l1, extL, extR) <= tol ||
      pointInPolygon(pos, [u0, u1, l1, l0]);
    return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
  }

  // 10. Anchored VWAP (hit-test along the rendered curve + anchor pin)
  if (drawing.tool === 'anchored_vwap' && drawing.points[0]) {
    const a0 = byIndex.get(0);
    if (a0 && Math.hypot(pos.x - a0.x, pos.y - a0.y) <= 14) {
      return { hit: true, anchorIndex: -1, cursor: 'grab' };
    }
    const series = computeAnchoredVWAP(mapper.candles, drawing.points[0].time);
    let prev: ScreenPoint | null = null;
    const step = Math.max(1, Math.floor(series.length / 220));
    const checkIdx = (i: number) => {
      const pt = series[i];
      const x = mapper.timeToX(pt.time);
      const y = mapper.priceToY(pt.value);
      if (x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y)) return false;
      const cur = { x, y };
      const isHit = prev != null && distToSegment(pos, prev, cur) <= tol;
      prev = cur;
      return isHit;
    };
    for (let i = 0; i < series.length; i += step) {
      if (checkIdx(i)) return { hit: true, anchorIndex: -1, cursor: 'grab' };
    }
    if (series.length > 0 && (series.length - 1) % step !== 0 && checkIdx(series.length - 1)) {
      return { hit: true, anchorIndex: -1, cursor: 'grab' };
    }
    return { hit: false, anchorIndex: -1, cursor: 'default' };
  }

  // 10b. Anchored Volume Profile (anchor pin + profile box from p0.x to plotW)
  if (drawing.tool === 'anchored_volume_profile' && drawing.points[0]) {
    const a0 = byIndex.get(0);
    if (!a0) return { hit: false, anchorIndex: -1, cursor: 'default' };
    if (Math.hypot(pos.x - a0.x, pos.y - a0.y) <= 14) {
      return { hit: true, anchorIndex: -1, cursor: 'grab' };
    }
    let minP = Infinity;
    let maxP = -Infinity;
    for (const c of mapper.candles) {
      if (c.time < drawing.points[0].time) continue;
      if (c.low < minP) minP = c.low;
      if (c.high > maxP) maxP = c.high;
    }
    const yTopRaw = Number.isFinite(maxP) ? mapper.priceToY(maxP) : null;
    const yBotRaw = Number.isFinite(minP) ? mapper.priceToY(minP) : null;
    const yMin = yTopRaw != null && yBotRaw != null ? Math.min(yTopRaw, yBotRaw) : 0;
    const yMax = yTopRaw != null && yBotRaw != null ? Math.max(yTopRaw, yBotRaw) : plotH;
    const hit =
      (Math.abs(pos.x - a0.x) <= tol && pos.y >= yMin - tol && pos.y <= yMax + tol) ||
      (pos.x >= a0.x - tol && pos.x <= plotW + tol && pos.y >= yMin - tol && pos.y <= yMax + tol);
    return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
  }

  // 11. Fib Extension (legs + horizontal level area)
  if (drawing.tool === 'fib_extension' && byIndex.has(0) && byIndex.has(1)) {
    const p0 = byIndex.get(0)!;
    const p1 = byIndex.get(1)!;
    const p2 = byIndex.get(2) ?? p1;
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
        if (y != null && Number.isFinite(y) && Math.abs(pos.y - y) <= tol) {
          return { hit: true, anchorIndex: -1, cursor: 'grab' };
        }
      }
    }
    return { hit: false, anchorIndex: -1, cursor: 'default' };
  }

  // 11b. Fib Circles & Fib Speed Arcs (concentric circles/arcs centered at p0)
  if ((drawing.tool === 'fib_circles' || drawing.tool === 'fib_speed_arcs') && byIndex.has(0) && byIndex.has(1)) {
    const p0 = byIndex.get(0)!;
    const p1 = byIndex.get(1)!;
    const r = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    if (distToSegment(pos, p0, p1) <= tol) {
      return { hit: true, anchorIndex: -1, cursor: 'grab' };
    }
    const d = Math.hypot(pos.x - p0.x, pos.y - p0.y);
    const ratios =
      drawing.tool === 'fib_circles'
        ? [0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618]
        : [0.236, 0.382, 0.5, 0.618, 0.786, 1];
    for (const lv of ratios) {
      if (Math.abs(d - r * lv) <= tol) {
        return { hit: true, anchorIndex: -1, cursor: 'grab' };
      }
    }
    return { hit: false, anchorIndex: -1, cursor: 'default' };
  }

  // 11c. Fib Spiral (sampled logarithmic spiral from p0 through p1)
  if (drawing.tool === 'fib_spiral' && byIndex.has(0) && byIndex.has(1)) {
    const p0 = byIndex.get(0)!;
    const p1 = byIndex.get(1)!;
    if (distToSegment(pos, p0, p1) <= tol) {
      return { hit: true, anchorIndex: -1, cursor: 'grab' };
    }
    const baseR = Math.max(4, Math.hypot(p1.x - p0.x, p1.y - p0.y));
    const baseAngle = Math.atan2(p1.y - p0.y, p1.x - p0.x);
    const b = Math.log(1.6180339887) / (Math.PI / 2);
    let prev: ScreenPoint | null = null;
    const steps = 64;
    const maxTheta = Math.PI * 4;
    for (let i = 0; i <= steps; i++) {
      const theta = (i / steps) * maxTheta;
      const rr = baseR * 0.15 * Math.exp(b * theta);
      const cur = { x: p0.x + Math.cos(baseAngle + theta) * rr, y: p0.y + Math.sin(baseAngle + theta) * rr };
      if (prev && distToSegment(pos, prev, cur) <= tol) {
        return { hit: true, anchorIndex: -1, cursor: 'grab' };
      }
      prev = cur;
    }
    return { hit: false, anchorIndex: -1, cursor: 'default' };
  }

  // 11d. Fib Wedge (origin p0, boundary rays p1/p2, concentric arcs)
  if (drawing.tool === 'fib_wedge' && byIndex.has(0) && byIndex.has(1)) {
    const p0 = byIndex.get(0)!;
    const p1 = byIndex.get(1)!;
    const p2 = byIndex.get(2) ?? { x: p1.x, y: p0.y };
    if (distToSegment(pos, p0, p1) <= tol || distToSegment(pos, p0, p2) <= tol) {
      return { hit: true, anchorIndex: -1, cursor: 'grab' };
    }
    const r = Math.max(Math.hypot(p1.x - p0.x, p1.y - p0.y), Math.hypot(p2.x - p0.x, p2.y - p0.y));
    const d = Math.hypot(pos.x - p0.x, pos.y - p0.y);
    for (const lv of [0.236, 0.382, 0.5, 0.618, 0.786, 1]) {
      if (Math.abs(d - r * lv) <= tol && pointInPolygon(pos, [p0, p1, p2])) {
        return { hit: true, anchorIndex: -1, cursor: 'grab' };
      }
    }
    return { hit: false, anchorIndex: -1, cursor: 'default' };
  }

  // 11e. Pitchfan (origin p0, base p1-p2, fan rays through base ratios)
  if (drawing.tool === 'pitchfan' && byIndex.has(0) && byIndex.has(1)) {
    const p0 = byIndex.get(0)!;
    const p1 = byIndex.get(1)!;
    const p2 = byIndex.get(2) ?? { x: p1.x + 40, y: p0.y + (p0.y - p1.y) * 0.5 };
    if (distToSegment(pos, p1, p2) <= tol) {
      return { hit: true, anchorIndex: -1, cursor: 'grab' };
    }
    for (const r of [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1]) {
      const target = { x: p1.x + (p2.x - p1.x) * r, y: p1.y + (p2.y - p1.y) * r };
      if (distToExtendedLine(pos, p0, target, false, true) <= tol) {
        return { hit: true, anchorIndex: -1, cursor: 'grab' };
      }
    }
    return { hit: false, anchorIndex: -1, cursor: 'default' };
  }

  // 11f. Projection (3-pt swept-arc sector + rays + midline + interior)
  if (drawing.tool === 'projection' && byIndex.has(0) && byIndex.has(1)) {
    const p0 = byIndex.get(0)!;
    const p1 = byIndex.get(1)!;
    const p2 = byIndex.get(2) ?? { x: p1.x + (p1.x - p0.x), y: p0.y };
    const geom = buildProjectionSectorGeometry(p0, p1, p2, 24);
    let hit =
      distToSegment(pos, p0, p1) <= tol ||
      distToSegment(pos, p0, p2) <= tol ||
      distToSegment(pos, p0, geom.midPoint) <= tol ||
      pointInPolygon(pos, geom.fullPoly);
    if (!hit) {
      for (let i = 0; i < geom.arcPoints.length - 1; i++) {
        if (distToSegment(pos, geom.arcPoints[i], geom.arcPoints[i + 1]) <= tol) {
          hit = true;
          break;
        }
      }
    }
    return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
  }

  // 12. Fib Time Zone, Trend-Based Fib Time, Cyclic Lines & Time Cycles (semicircle arcs!)
  if (drawing.tool === 'fib_time_zone' && byIndex.has(0) && byIndex.has(1)) {
    const a0 = byIndex.get(0)!;
    const a1 = byIndex.get(1)!;
    const dx = Math.max(6, Math.abs(a1.x - a0.x));
    for (const k of [0, 1, 2, 3, 5, 8, 13, 21, 34]) {
      const x = a0.x + k * dx;
      if (x > plotW + tol) break;
      if (Math.abs(pos.x - x) <= tol) {
        return { hit: true, anchorIndex: -1, cursor: 'grab' };
      }
    }
    return { hit: false, anchorIndex: -1, cursor: 'default' };
  }
  if (drawing.tool === 'trend_fib_time' && byIndex.has(0) && byIndex.has(1)) {
    const a0 = byIndex.get(0)!;
    const a1 = byIndex.get(1)!;
    const a2 = byIndex.get(2) ?? a1;
    if (distToSegment(pos, a0, a1) <= tol || distToSegment(pos, a1, a2) <= tol) {
      return { hit: true, anchorIndex: -1, cursor: 'grab' };
    }
    const dx = Math.max(6, Math.abs(a1.x - a0.x));
    for (const k of [0, 0.382, 0.5, 0.618, 1, 1.618, 2, 2.618, 3, 5, 8]) {
      const x = a2.x + k * dx;
      if (x > plotW + tol) break;
      if (Math.abs(pos.x - x) <= tol) {
        return { hit: true, anchorIndex: -1, cursor: 'grab' };
      }
    }
    return { hit: false, anchorIndex: -1, cursor: 'default' };
  }
  if (drawing.tool === 'cyclic_lines' && byIndex.has(0) && byIndex.has(1)) {
    const a0 = byIndex.get(0)!;
    const a1 = byIndex.get(1)!;
    const step = Math.max(12, Math.abs(a1.x - a0.x));
    const startX = a0.x < -tol ? a0.x + Math.ceil((-tol - a0.x) / step) * step : a0.x;
    for (let x = startX; x <= plotW + tol; x += step) {
      if (Math.abs(pos.x - x) <= tol) {
        return { hit: true, anchorIndex: -1, cursor: 'grab' };
      }
    }
    return { hit: false, anchorIndex: -1, cursor: 'default' };
  }
  if (drawing.tool === 'time_cycles' && byIndex.has(0) && byIndex.has(1)) {
    const a0 = byIndex.get(0)!;
    const a1 = byIndex.get(1)!;
    const step = Math.max(16, Math.abs(a1.x - a0.x));
    const r = step / 2;
    const baseY = plotH - 20;
    const firstCx = a0.x + r;
    const startCx = firstCx + r < -tol ? firstCx + Math.ceil((-tol - (firstCx + r)) / step) * step : firstCx;
    for (let cx = startCx; cx - r <= plotW + tol; cx += step) {
      if (pos.y <= baseY + tol) {
        const dist = Math.hypot(pos.x - cx, pos.y - baseY);
        if (Math.abs(dist - r) <= tol) {
          return { hit: true, anchorIndex: -1, cursor: 'grab' };
        }
      }
    }
    return { hit: false, anchorIndex: -1, cursor: 'default' };
  }
  if (drawing.tool === 'sine_line' && byIndex.has(0) && byIndex.has(1)) {
    const p0 = byIndex.get(0)!;
    const p1 = byIndex.get(1)!;
    const dx = p1.x - p0.x;
    const amp = Math.max(8, Math.abs(p1.y - p0.y) * 0.5);
    const midY = (p0.y + p1.y) / 2;
    let prev: ScreenPoint | null = null;
    const steps = 32;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const cur = { x: p0.x + dx * t, y: midY - Math.sin(t * Math.PI * 2) * amp };
      if (prev && distToSegment(pos, prev, cur) <= tol) {
        return { hit: true, anchorIndex: -1, cursor: 'grab' };
      }
      prev = cur;
    }
    return { hit: false, anchorIndex: -1, cursor: 'default' };
  }

  // 13. Fib Speed Fan (both ray sets + bounding box) & Gann Fan
  if (drawing.tool === 'fib_speed_fan' && byIndex.has(0) && byIndex.has(1)) {
    const p0 = byIndex.get(0)!;
    const p1 = byIndex.get(1)!;
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    // Bounding box edges
    const xMin = Math.min(p0.x, p1.x);
    const xMax = Math.max(p0.x, p1.x);
    const yMin = Math.min(p0.y, p1.y);
    const yMax = Math.max(p0.y, p1.y);
    if (
      distToSegment(pos, { x: xMin, y: yMin }, { x: xMax, y: yMin }) <= tol ||
      distToSegment(pos, { x: xMax, y: yMin }, { x: xMax, y: yMax }) <= tol ||
      distToSegment(pos, { x: xMax, y: yMax }, { x: xMin, y: yMax }) <= tol ||
      distToSegment(pos, { x: xMin, y: yMax }, { x: xMin, y: yMin }) <= tol
    ) {
      return { hit: true, anchorIndex: -1, cursor: 'grab' };
    }
    for (const r of [0.25, 0.382, 0.5, 0.618, 0.75, 1]) {
      if (
        distToSegment(pos, p0, { x: p0.x + dx * 2, y: p0.y + dy * r * 2 }) <= tol ||
        distToSegment(pos, p0, { x: p0.x + dx * r * 2, y: p0.y + dy * 2 }) <= tol
      ) {
        return { hit: true, anchorIndex: -1, cursor: 'grab' };
      }
    }
    return { hit: false, anchorIndex: -1, cursor: 'default' };
  }
  if (drawing.tool === 'gann_fan' && byIndex.has(0) && byIndex.has(1)) {
    const p0 = byIndex.get(0)!;
    const p1 = byIndex.get(1)!;
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    for (const m of [0.125, 0.25, 0.5, 1, 2, 4]) {
      if (distToSegment(pos, p0, { x: p0.x + dx * 3, y: p0.y + dy * m * 3 }) <= tol) {
        return { hit: true, anchorIndex: -1, cursor: 'grab' };
      }
    }
    return { hit: false, anchorIndex: -1, cursor: 'default' };
  }

  // 14. Curve / Arc (sampled pass-through quadratic bezier) & Double Curve (sampled cubic bezier)
  if ((drawing.tool === 'curve' || drawing.tool === 'arc') && byIndex.has(0) && byIndex.has(1)) {
    const p0 = byIndex.get(0)!;
    const p1 = byIndex.get(1)!;
    const apex = byIndex.get(2) ?? { x: (p0.x + p1.x) / 2, y: Math.min(p0.y, p1.y) - 45 };
    const ctrl = computePassThroughQuadControl(p0, p1, apex);
    const sampled: ScreenPoint[] = [p0];
    let prev = p0;
    for (let i = 1; i <= 16; i++) {
      const t = i / 16;
      const mt = 1 - t;
      const cur = {
        x: mt * mt * p0.x + 2 * mt * t * ctrl.x + t * t * p1.x,
        y: mt * mt * p0.y + 2 * mt * t * ctrl.y + t * t * p1.y,
      };
      sampled.push(cur);
      if (distToSegment(pos, prev, cur) <= tol) {
        return { hit: true, anchorIndex: -1, cursor: 'grab' };
      }
      prev = cur;
    }
    if (
      drawing.tool === 'arc' &&
      drawing.style.showFill !== false &&
      drawing.style.fillOpacity > 0 &&
      pointInPolygon(pos, sampled)
    ) {
      return { hit: true, anchorIndex: -1, cursor: 'grab' };
    }
    return { hit: false, anchorIndex: -1, cursor: 'default' };
  }
  if (drawing.tool === 'double_curve' && byIndex.has(0) && byIndex.has(1)) {
    const p0 = byIndex.get(0)!;
    const p1 = byIndex.get(1)!;
    const p2 = byIndex.get(2) ?? { x: (p0.x + p1.x) / 2, y: p1.y - 35 };
    const p3 = byIndex.get(3) ?? p2;
    let prev = p0;
    for (let i = 1; i <= 16; i++) {
      const t = i / 16;
      const mt = 1 - t;
      const cur = {
        x: mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x,
        y: mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y,
      };
      if (distToSegment(pos, prev, cur) <= tol) {
        return { hit: true, anchorIndex: -1, cursor: 'grab' };
      }
      prev = cur;
    }
    return { hit: false, anchorIndex: -1, cursor: 'default' };
  }

  // 15. Text, Markers & Annotations (multiline-aware label bounding box + leader line)
  if (
    [
      'text',
      'anchored_text',
      'price_label',
      'flag_mark',
      'signpost',
      'note',
      'price_note',
      'callout',
      'pin',
      'comment',
      'arrow_mark_up',
      'arrow_mark_down',
    ].includes(drawing.tool) &&
    byIndex.has(0)
  ) {
    const p0 = byIndex.get(0)!;
    if (drawing.tool === 'arrow_mark_up' || drawing.tool === 'arrow_mark_down') {
      const hit = Math.hypot(pos.x - p0.x, pos.y - p0.y) <= Math.max(16, tol + 8);
      return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
    }
    if (drawing.tool === 'pin') {
      const hit = pos.x >= p0.x - 16 && pos.x <= p0.x + 16 && pos.y >= p0.y - 30 && pos.y <= p0.y + 10;
      return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
    }
    const fontSize = drawing.style.fontSize || 12;
    const textContent =
      drawing.tool === 'price_note'
        ? `${drawing.points[0].price} · ${drawing.text || 'Note'}`
        : drawing.text || (drawing.tool === 'comment' ? 'Comment' : 'Note');
    const { w: estW, h: estH } = estimateTextBounds(textContent, fontSize);
    if (drawing.tool === 'comment') {
      const bh = Math.max(24, estH + 4);
      const hit =
        Math.hypot(pos.x - p0.x, pos.y - p0.y) <= 14 ||
        (pos.x >= p0.x - 6 && pos.x <= p0.x + estW + 10 && pos.y >= p0.y - bh - 12 && pos.y <= p0.y + 6);
      return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
    }
    if (drawing.tool === 'text' || drawing.tool === 'anchored_text') {
      const hit =
        pos.x >= p0.x - 8 &&
        pos.x <= p0.x + estW &&
        pos.y >= p0.y - fontSize - 6 &&
        pos.y <= p0.y + estH - fontSize + 6;
      return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
    }
    if (drawing.tool === 'price_label') {
      const flipped = p0.x + 8 + 100 > plotW - 4;
      const minX = flipped ? p0.x - 108 : p0.x - 4;
      const maxX = flipped ? p0.x + 4 : p0.x + 110;
      const hit = pos.x >= minX && pos.x <= maxX && pos.y >= p0.y - 14 && pos.y <= p0.y + 14;
      return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
    }
    if (drawing.tool === 'flag_mark') {
      const hit = pos.x >= p0.x - 8 && pos.x <= p0.x + 24 && pos.y >= p0.y - 30 && pos.y <= p0.y + 6;
      return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
    }
    if (drawing.tool === 'signpost') {
      const bh = Math.max(24, estH + 4);
      const bx = Math.max(4, Math.min(plotW - estW - 4, p0.x - estW / 2));
      const hit =
        (pos.x >= bx - 4 && pos.x <= bx + estW + 4 && pos.y >= p0.y - 28 - bh - 4 && pos.y <= p0.y - 24) ||
        distToSegment(pos, p0, { x: p0.x, y: p0.y - 28 }) <= tol;
      return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
    }
    const rawBox = byIndex.get(1) ?? { x: p0.x + 28, y: p0.y - 28 };
    const bh = Math.max(24, estH + 4);
    const bx = Math.max(4, Math.min(plotW - estW - 4, rawBox.x));
    const by = Math.max(bh / 2 + 4, Math.min(plotH - bh / 2 - 4, rawBox.y));
    const hit =
      distToSegment(pos, p0, { x: bx, y: by }) <= tol ||
      (pos.x >= bx - 4 && pos.x <= bx + estW + 8 && pos.y >= by - bh / 2 - 4 && pos.y <= by + bh / 2 + 4);
    return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
  }

  // 16. Trend Line / Ray / Extended Line / Info Line / Trend Angle (honor extendLeft / extendRight!)
  if (
    (drawing.tool === 'trend_line' ||
      drawing.tool === 'ray' ||
      drawing.tool === 'extended_line' ||
      drawing.tool === 'info_line' ||
      drawing.tool === 'trend_angle') &&
    byIndex.has(0) &&
    byIndex.has(1)
  ) {
    const canCustomExtend =
      drawing.tool === 'trend_line' || drawing.tool === 'info_line' || drawing.tool === 'trend_angle';
    const extL = drawing.tool === 'extended_line' || (canCustomExtend && !!drawing.style.extendLeft);
    const extR =
      drawing.tool === 'ray' ||
      drawing.tool === 'extended_line' ||
      (canCustomExtend && !!drawing.style.extendRight);
    const hit = distToExtendedLine(pos, byIndex.get(0)!, byIndex.get(1)!, extL, extR) <= tol;
    return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
  }

  // 16b. Arrow (honors extendLeft / extendRight) & Arrow Marker (wider shaft tolerance)
  if (drawing.tool === 'arrow' && byIndex.has(0) && byIndex.has(1)) {
    const hit =
      distToExtendedLine(
        pos,
        byIndex.get(0)!,
        byIndex.get(1)!,
        !!drawing.style.extendLeft,
        !!drawing.style.extendRight
      ) <= tol;
    return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
  }
  if (drawing.tool === 'arrow_marker' && byIndex.has(0) && byIndex.has(1)) {
    const markerTol = Math.max(tol, drawing.style.lineWidth * 2 + 4);
    const hit = distToSegment(pos, byIndex.get(0)!, byIndex.get(1)!) <= markerTol;
    return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
  }

  // 17. Single-point fallback
  if (anchors.length === 1) {
    const hit = Math.hypot(pos.x - anchors[0].x, pos.y - anchors[0].y) <= 24;
    return { hit, anchorIndex: -1, cursor: hit ? 'grab' : 'default' };
  }

  // 18. Generic Polyline / Segments (Patterns, Brush, Highlighter, Path, Polyline)
  const segTol =
    drawing.tool === 'highlighter' ? Math.max(tol, drawing.style.lineWidth * 2.5 + 4) : tol;
  for (let i = 0; i < anchors.length - 1; i++) {
    if (distToSegment(pos, anchors[i], anchors[i + 1]) <= segTol) {
      return { hit: true, anchorIndex: -1, cursor: 'grab' };
    }
  }
  if (
    drawing.tool === 'polyline' &&
    anchors.length >= 4 &&
    Math.hypot(anchors[0].x - anchors[anchors.length - 1].x, anchors[0].y - anchors[anchors.length - 1].y) <= 2 &&
    drawing.style.showFill !== false &&
    drawing.style.fillOpacity > 0 &&
    pointInPolygon(pos, anchors)
  ) {
    return { hit: true, anchorIndex: -1, cursor: 'grab' };
  }
  if (drawing.tool === 'triangle_pattern' && anchors.length >= 3) {
    if (distToSegment(pos, anchors[anchors.length - 1], anchors[0]) <= tol) {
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
  const plotH = mapper.plotHeight ?? mapper.height;

  // Infinite single-axis lines even if anchor timestamp/price is off-screen
  if (drawing.tool === 'horizontal_line' && drawing.points[0]) {
    const y0 = mapper.priceToY(drawing.points[0].price);
    return y0 != null && Number.isFinite(y0) && y0 >= minY && y0 <= maxY;
  }
  if (drawing.tool === 'vertical_line' && drawing.points[0]) {
    const x0 = mapper.timeToX(drawing.points[0].time);
    return x0 != null && Number.isFinite(x0) && x0 >= minX && x0 <= maxX;
  }

  const anchorEntries = getDrawingAnchorEntries(drawing, mapper);
  if (anchorEntries.length === 0) return false;
  const byIndex = new Map<number, ScreenPoint>();
  for (const e of anchorEntries) byIndex.set(e.index, e.point);
  const anchors = anchorEntries.map((e) => e.point);

  // 1. Any anchor inside marquee box -> immediate hit
  for (let i = 0; i < anchors.length; i++) {
    if (pointInBox(anchors[i], minX, maxX, minY, maxY)) return true;
  }

  // 2. Semi-infinite / cross lines
  if (drawing.tool === 'horizontal_ray' && byIndex.has(0)) {
    const a0 = byIndex.get(0)!;
    return a0.y >= minY && a0.y <= maxY && maxX >= a0.x;
  }
  if (drawing.tool === 'cross_line' && byIndex.has(0)) {
    const a0 = byIndex.get(0)!;
    return (a0.y >= minY && a0.y <= maxY) || (a0.x >= minX && a0.x <= maxX);
  }

  // 3. Long / Short Position boxes
  if ((drawing.tool === 'long_position' || drawing.tool === 'short_position') && drawing.positionMeta && byIndex.has(0)) {
    const a0 = byIndex.get(0)!;
    const x1 = a0.x;
    const x2 = byIndex.get(1)?.x ?? x1 + 140;
    const yEntry = a0.y;
    const yStopRaw = mapper.priceToY(drawing.positionMeta.stopPrice);
    const yTargetRaw = mapper.priceToY(drawing.positionMeta.targetPrice);
    const yStop = yStopRaw != null && Number.isFinite(yStopRaw) ? yStopRaw : yEntry;
    const yTarget = yTargetRaw != null && Number.isFinite(yTargetRaw) ? yTargetRaw : yEntry;
    const bMinX = Math.min(x1, x2);
    const bMaxX = Math.max(x1, x2);
    const bMinY = Math.min(yEntry, yStop, yTarget);
    const bMaxY = Math.max(yEntry, yStop, yTarget);
    return bMinX <= maxX && bMaxX >= minX && bMinY <= maxY && bMaxY >= minY;
  }

  // 4. Box-like tools (Rectangle, Fib Retracement, Ellipse, Circle, Ranges, Gann Box/Squares, FRVP, Forecast)
  if (
    [
      'rectangle',
      'fib_retracement',
      'gann_box',
      'gann_square',
      'gann_square_fixed',
      'frvp',
      'price_range',
      'date_range',
      'date_price_range',
      'bars_pattern',
      'ghost_feed',
      'ellipse',
      'forecast',
      'sine_line',
    ].includes(drawing.tool) &&
    byIndex.has(0) &&
    byIndex.has(1)
  ) {
    const a0 = byIndex.get(0)!;
    const a1 = byIndex.get(1)!;
    const spanX = Math.abs(a1.x - a0.x);
    const bMinX = drawing.style.extendLeft ? 0 : Math.min(a0.x, a1.x);
    const projectedMaxX =
      drawing.tool === 'bars_pattern' || drawing.tool === 'ghost_feed'
        ? Math.max(a0.x, a1.x) + spanX
        : Math.max(a0.x, a1.x);
    const bMaxX = drawing.style.extendRight ? plotW : projectedMaxX;
    const bMinY = Math.min(a0.y, a1.y);
    const bMaxY = Math.max(a0.y, a1.y);
    return bMinX <= maxX && bMaxX >= minX && bMinY <= maxY && bMaxY >= minY;
  }

  if (
    (drawing.tool === 'circle' ||
      drawing.tool === 'fib_circles' ||
      drawing.tool === 'fib_speed_arcs' ||
      drawing.tool === 'fib_spiral') &&
    byIndex.has(0) &&
    byIndex.has(1)
  ) {
    const a0 = byIndex.get(0)!;
    const a1 = byIndex.get(1)!;
    const r = Math.hypot(a1.x - a0.x, a1.y - a0.y);
    const closestX = Math.max(minX, Math.min(a0.x, maxX));
    const closestY = Math.max(minY, Math.min(a0.y, maxY));
    const maxR = drawing.tool === 'fib_circles' ? r * 1.618 : r;
    return Math.hypot(a0.x - closestX, a0.y - closestY) <= maxR;
  }

  // 5. Text, Markers & Annotations bounding boxes
  if (
    [
      'text',
      'anchored_text',
      'price_label',
      'flag_mark',
      'signpost',
      'note',
      'price_note',
      'callout',
      'pin',
      'comment',
      'arrow_mark_up',
      'arrow_mark_down',
    ].includes(drawing.tool) &&
    byIndex.has(0)
  ) {
    const p0 = byIndex.get(0)!;
    if (drawing.tool === 'arrow_mark_up' || drawing.tool === 'arrow_mark_down') {
      return p0.x - 16 <= maxX && p0.x + 16 >= minX && p0.y - 16 <= maxY && p0.y + 16 >= minY;
    }
    if (drawing.tool === 'pin') {
      return p0.x - 16 <= maxX && p0.x + 16 >= minX && p0.y - 30 <= maxY && p0.y + 10 >= minY;
    }
    const fontSize = drawing.style.fontSize || 12;
    const { w: estW, h: estH } = estimateTextBounds(
      drawing.text || (drawing.tool === 'comment' ? 'Comment' : 'Note'),
      fontSize
    );
    if (drawing.tool === 'comment') {
      const bh = Math.max(24, estH + 4);
      return p0.x - 6 <= maxX && p0.x + estW + 10 >= minX && p0.y - bh - 12 <= maxY && p0.y + 6 >= minY;
    }
    if (drawing.tool === 'note' || drawing.tool === 'price_note' || drawing.tool === 'callout') {
      const boxPos = byIndex.get(1) ?? { x: p0.x + 28, y: p0.y - 28 };
      const bh = Math.max(24, estH + 4);
      const bx = Math.max(4, Math.min(plotW - estW - 4, boxPos.x));
      const by = Math.max(bh / 2 + 4, Math.min(plotH - bh / 2 - 4, boxPos.y));
      return (
        segmentIntersectsBox(p0, { x: bx, y: by }, minX, maxX, minY, maxY) ||
        (bx <= maxX && bx + estW >= minX && by - bh / 2 <= maxY && by + bh / 2 >= minY)
      );
    }
    const bMinX = drawing.tool === 'signpost' ? p0.x - estW / 2 - 4 : p0.x - 8;
    const bMaxX = drawing.tool === 'signpost' ? p0.x + estW / 2 + 4 : p0.x + estW;
    const bMinY = drawing.tool === 'signpost' ? p0.y - 28 - Math.max(24, estH + 4) : p0.y - fontSize - 8;
    const bMaxY = p0.y + estH - fontSize + 8;
    return bMinX <= maxX && bMaxX >= minX && bMinY <= maxY && bMaxY >= minY;
  }

  // 6. Extended Trend Line / Ray / Extended Line / Info Line / Trend Angle / Regression Trend
  if (
    (drawing.tool === 'trend_line' ||
      drawing.tool === 'ray' ||
      drawing.tool === 'extended_line' ||
      drawing.tool === 'info_line' ||
      drawing.tool === 'trend_angle' ||
      drawing.tool === 'regression_trend') &&
    byIndex.has(0) &&
    byIndex.has(1)
  ) {
    const a = byIndex.get(0)!;
    const b = byIndex.get(1)!;
    const canCustomExtend =
      drawing.tool === 'trend_line' ||
      drawing.tool === 'info_line' ||
      drawing.tool === 'trend_angle' ||
      drawing.tool === 'regression_trend';
    const extL = drawing.tool === 'extended_line' || (canCustomExtend && !!drawing.style.extendLeft);
    const extR =
      drawing.tool === 'ray' ||
      drawing.tool === 'extended_line' ||
      (canCustomExtend && !!drawing.style.extendRight);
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
    } else {
      if (extL) pA = { x: a.x, y: dy >= 0 ? 0 : plotH };
      if (extR) pB = { x: a.x, y: dy >= 0 ? plotH : 0 };
    }
    if (segmentIntersectsBox(pA, pB, minX, maxX, minY, maxY)) return true;
    if (drawing.tool === 'regression_trend') {
      const halfBand = Math.max(18, Math.abs(b.y - a.y) * 0.35);
      return (
        segmentIntersectsBox({ x: pA.x, y: pA.y - halfBand }, { x: pB.x, y: pB.y - halfBand }, minX, maxX, minY, maxY) ||
        segmentIntersectsBox({ x: pA.x, y: pA.y + halfBand }, { x: pB.x, y: pB.y + halfBand }, minX, maxX, minY, maxY)
      );
    }
    return false;
  }

  // 7. Channels
  if (
    (drawing.tool === 'parallel_channel' ||
      drawing.tool === 'flat_channel' ||
      drawing.tool === 'disjoint_channel' ||
      drawing.tool === 'fib_channel') &&
    byIndex.has(0) &&
    byIndex.has(1)
  ) {
    const p0 = byIndex.get(0)!;
    const p1 = byIndex.get(1)!;
    const p2 = byIndex.get(2);
    const offsetY = computeChannelOffsetY(drawing.tool, p0, p1, p2);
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
    return (
      segmentIntersectsBox(p0, p1, minX, maxX, minY, maxY) ||
      segmentIntersectsBox(c0, c1, minX, maxX, minY, maxY) ||
      segmentIntersectsBox(p0, c0, minX, maxX, minY, maxY) ||
      segmentIntersectsBox(p1, c1, minX, maxX, minY, maxY)
    );
  }

  // 7b. Pitchforks (including inside_pitchfork), Pitchfan, Fib Wedge, Projection
  if (
    (drawing.tool === 'pitchfork' ||
      drawing.tool === 'schiff_pitchfork' ||
      drawing.tool === 'mod_schiff_pitchfork' ||
      drawing.tool === 'inside_pitchfork') &&
    byIndex.has(0) &&
    byIndex.has(1)
  ) {
    const p0 = byIndex.get(0)!;
    const p1 = byIndex.get(1)!;
    const anchor2 = byIndex.get(2) ?? { x: p1.x + 30, y: p0.y + (p0.y - p1.y) * 0.5 };
    const mid = { x: (p1.x + anchor2.x) / 2, y: (p1.y + anchor2.y) / 2 };
    let origin = p0;
    if (drawing.tool === 'schiff_pitchfork') origin = { x: p0.x, y: (p0.y + p1.y) / 2 };
    else if (drawing.tool === 'mod_schiff_pitchfork') origin = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
    else if (drawing.tool === 'inside_pitchfork') origin = { x: (p0.x + mid.x) / 2, y: (p0.y + mid.y) / 2 };
    const vx = mid.x - origin.x;
    const vy = mid.y - origin.y;
    return (
      segmentIntersectsBox(origin, mid, minX, maxX, minY, maxY) ||
      segmentIntersectsBox(p1, { x: p1.x + vx, y: p1.y + vy }, minX, maxX, minY, maxY) ||
      segmentIntersectsBox(anchor2, { x: anchor2.x + vx, y: anchor2.y + vy }, minX, maxX, minY, maxY) ||
      segmentIntersectsBox(p1, anchor2, minX, maxX, minY, maxY)
    );
  }
  if (drawing.tool === 'trend_fib_time' && byIndex.has(0) && byIndex.has(1)) {
    const a0 = byIndex.get(0)!;
    const a1 = byIndex.get(1)!;
    const a2 = byIndex.get(2) ?? a1;
    if (
      segmentIntersectsBox(a0, a1, minX, maxX, minY, maxY) ||
      segmentIntersectsBox(a1, a2, minX, maxX, minY, maxY)
    ) {
      return true;
    }
    const dx = Math.max(6, Math.abs(a1.x - a0.x));
    for (const k of [0, 0.382, 0.5, 0.618, 1, 1.618, 2, 2.618, 3, 5, 8]) {
      const x = a2.x + k * dx;
      if (x > plotW) break;
      if (x >= minX && x <= maxX) return true;
    }
    return false;
  }
  if (drawing.tool === 'fib_wedge' && byIndex.has(0) && byIndex.has(1)) {
    const p0 = byIndex.get(0)!;
    const p1 = byIndex.get(1)!;
    const p2 = byIndex.get(2) ?? { x: p1.x, y: p0.y };
    return (
      segmentIntersectsBox(p0, p1, minX, maxX, minY, maxY) ||
      segmentIntersectsBox(p0, p2, minX, maxX, minY, maxY) ||
      segmentIntersectsBox(p1, p2, minX, maxX, minY, maxY)
    );
  }
  if (drawing.tool === 'pitchfan' && byIndex.has(0) && byIndex.has(1)) {
    const p0 = byIndex.get(0)!;
    const p1 = byIndex.get(1)!;
    const p2 = byIndex.get(2) ?? { x: p1.x + 40, y: p0.y + (p0.y - p1.y) * 0.5 };
    return (
      segmentIntersectsBox(p1, p2, minX, maxX, minY, maxY) ||
      segmentIntersectsBox(p0, p1, minX, maxX, minY, maxY) ||
      segmentIntersectsBox(p0, p2, minX, maxX, minY, maxY)
    );
  }

  // 8. Anchored VWAP curve & Anchored Volume Profile
  if (drawing.tool === 'anchored_vwap' && drawing.points[0]) {
    const series = computeAnchoredVWAP(mapper.candles, drawing.points[0].time);
    let prev: ScreenPoint | null = null;
    const step = Math.max(1, Math.floor(series.length / 220));
    for (let i = 0; i < series.length; i += step) {
      const pt = series[i];
      const x = mapper.timeToX(pt.time);
      const y = mapper.priceToY(pt.value);
      if (x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y)) continue;
      const cur = { x, y };
      if (prev && segmentIntersectsBox(prev, cur, minX, maxX, minY, maxY)) return true;
      prev = cur;
    }
    return false;
  }
  if (drawing.tool === 'anchored_volume_profile' && byIndex.has(0)) {
    const a0 = byIndex.get(0)!;
    return a0.x <= maxX && plotW >= minX && 0 <= maxY && plotH >= minY;
  }

  // 8b. Double Curve (sampled cubic Bezier)
  if (drawing.tool === 'double_curve' && byIndex.has(0) && byIndex.has(1)) {
    const p0 = byIndex.get(0)!;
    const p1 = byIndex.get(1)!;
    const p2 = byIndex.get(2) ?? { x: (p0.x + p1.x) / 2, y: p1.y - 35 };
    const p3 = byIndex.get(3) ?? p2;
    let prev = p0;
    for (let i = 1; i <= 16; i++) {
      const t = i / 16;
      const mt = 1 - t;
      const cur = {
        x: mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x,
        y: mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y,
      };
      if (segmentIntersectsBox(prev, cur, minX, maxX, minY, maxY)) return true;
      prev = cur;
    }
    return false;
  }

  // 8c. Projection swept-arc sector
  if (drawing.tool === 'projection' && byIndex.has(0) && byIndex.has(1)) {
    const p0 = byIndex.get(0)!;
    const p1 = byIndex.get(1)!;
    const p2 = byIndex.get(2) ?? { x: p1.x + (p1.x - p0.x), y: p0.y };
    const geom = buildProjectionSectorGeometry(p0, p1, p2, 20);
    if (
      segmentIntersectsBox(p0, p1, minX, maxX, minY, maxY) ||
      segmentIntersectsBox(p0, p2, minX, maxX, minY, maxY) ||
      pointInPolygon({ x: (minX + maxX) / 2, y: (minY + maxY) / 2 }, geom.fullPoly)
    ) {
      return true;
    }
    for (let i = 0; i < geom.arcPoints.length - 1; i++) {
      if (segmentIntersectsBox(geom.arcPoints[i], geom.arcPoints[i + 1], minX, maxX, minY, maxY)) {
        return true;
      }
    }
    return false;
  }

  // 9. Generic segments (Brush, Highlighter, Path, Polyline, Arrow, Patterns, Triangle, etc.)
  for (let i = 0; i < anchors.length - 1; i++) {
    if (segmentIntersectsBox(anchors[i], anchors[i + 1], minX, maxX, minY, maxY)) {
      return true;
    }
  }
  if (
    (drawing.tool === 'triangle' || drawing.tool === 'triangle_pattern') &&
    anchors.length >= 3
  ) {
    if (segmentIntersectsBox(anchors[anchors.length - 1], anchors[0], minX, maxX, minY, maxY)) {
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
  const safeRows = Math.max(1, Math.floor(Number.isFinite(rows) ? rows : 28));
  const tMin = Math.min(startTime, endTime);
  const tMax = Math.max(startTime, endTime);
  const slice = candles.filter(
    (c) =>
      c.time >= tMin &&
      c.time <= tMax &&
      Number.isFinite(c.low) &&
      Number.isFinite(c.high) &&
      c.high >= c.low
  );
  if (slice.length === 0) return null;

  let lo = Infinity;
  let hi = -Infinity;
  for (const c of slice) {
    if (c.low < lo) lo = c.low;
    if (c.high > hi) hi = c.high;
  }
  const range = hi - lo;
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || range <= 0) return null;

  const step = range / safeRows;
  const bins = Array.from({ length: safeRows }, (_, i) => ({
    priceLow: lo + i * step,
    priceHigh: lo + (i + 1) * step,
    priceMid: lo + (i + 0.5) * step,
    buyVol: 0,
    sellVol: 0,
    totalVol: 0,
  }));

  let totalVolume = 0;
  for (const c of slice) {
    const rawVol = Number.isFinite(c.volume) && c.volume > 0 ? c.volume : 0;
    if (rawVol <= 0) continue;
    const startBin = Math.max(0, Math.min(safeRows - 1, Math.floor((c.low - lo) / step)));
    const endBin = Math.max(0, Math.min(safeRows - 1, Math.floor((c.high - lo) / step)));
    const span = Math.max(1, endBin - startBin + 1);
    const volPerBin = rawVol / span;
    const isBull = c.close >= c.open;

    for (let b = startBin; b <= endBin; b++) {
      if (isBull) bins[b].buyVol += volPerBin;
      else bins[b].sellVol += volPerBin;
      bins[b].totalVol += volPerBin;
      totalVolume += volPerBin;
    }
  }

  if (totalVolume <= 0) return null;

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

  while (accVol < targetVaVol && (upIdx < safeRows - 1 || downIdx > 0)) {
    const upVol = upIdx < safeRows - 1 ? bins[upIdx + 1].totalVol : -1;
    const downVol = downIdx > 0 ? bins[downIdx - 1].totalVol : -1;
    if (upVol >= downVol && upIdx < safeRows - 1) {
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
  if (!Number.isFinite(anchorTime)) return [];
  const out: Array<{ time: number; value: number }> = [];
  let cumPV = 0;
  let cumV = 0;
  for (const c of candles) {
    if (c.time < anchorTime) continue;
    if (!Number.isFinite(c.high) || !Number.isFinite(c.low) || !Number.isFinite(c.close)) continue;
    const typ = (c.high + c.low + c.close) / 3;
    const v = Number.isFinite(c.volume) && c.volume > 0 ? c.volume : 1;
    cumPV += typ * v;
    cumV += v;
    out.push({ time: c.time, value: cumPV / cumV });
  }
  return out;
}
