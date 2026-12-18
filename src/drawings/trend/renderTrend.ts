import { DrawingObject } from '../../data/types';
import { formatPrice, priceToPips } from '../../data/instruments';
import { CanvasMapper, ScreenPoint, applyLineStyle, hexToRgba } from '../math';

function drawExtendedSegment(
  ctx: CanvasRenderingContext2D,
  a: ScreenPoint,
  b: ScreenPoint,
  width: number,
  extendLeft: boolean,
  extendRight: boolean
) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let x1 = a.x;
  let y1 = a.y;
  let x2 = b.x;
  let y2 = b.y;

  if (Math.abs(dx) > 0.001) {
    const slope = dy / dx;
    if (extendLeft) {
      const targetX = dx >= 0 ? 0 : width;
      x1 = targetX;
      y1 = a.y + (targetX - a.x) * slope;
    }
    if (extendRight) {
      const targetX = dx >= 0 ? width : 0;
      x2 = targetX;
      y2 = a.y + (targetX - a.x) * slope;
    }
  } else {
    if (extendLeft) y1 = dy >= 0 ? 0 : 4000;
    if (extendRight) y2 = dy >= 0 ? 4000 : 0;
  }

  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function drawInlineTextOnLine(
  ctx: CanvasRenderingContext2D,
  drawing: DrawingObject,
  anchorX: number,
  anchorY: number,
  angleRad = 0
) {
  if (!drawing.text || !drawing.text.trim()) return;
  const { style } = drawing;
  const fontSize = style.fontSize || 11;
  const weight = style.bold ? '700' : '600';
  const italic = style.italic ? 'italic ' : '';

  ctx.save();
  ctx.translate(anchorX, anchorY);
  let normalizedAngle = angleRad;
  if (normalizedAngle > Math.PI / 2) normalizedAngle -= Math.PI;
  if (normalizedAngle < -Math.PI / 2) normalizedAngle += Math.PI;
  ctx.rotate(normalizedAngle);
  ctx.setLineDash([]);
  ctx.font = `${italic}${weight} ${fontSize}px "Plus Jakarta Sans", sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillStyle = style.textColor || style.strokeColor;
  ctx.fillText(drawing.text, 0, -6);
  ctx.restore();
}

export function renderTrendDrawing(
  ctx: CanvasRenderingContext2D,
  drawing: DrawingObject,
  pts: ScreenPoint[],
  mapper: CanvasMapper
) {
  if (pts.length === 0) return;
  const { style, tool } = drawing;
  const plotW = mapper.plotWidth ?? mapper.width;
  const plotH = mapper.plotHeight ?? mapper.height;

  const strokeAlpha = style.showBorder === false ? 0 : (style.strokeOpacity ?? 1);
  const fillAlpha = style.showFill === false ? 0 : style.fillOpacity;

  ctx.save();
  ctx.strokeStyle = hexToRgba(style.strokeColor, strokeAlpha);
  ctx.lineWidth = style.lineWidth;
  applyLineStyle(ctx, style.lineStyle);

  const p0 = pts[0];
  const p1 = pts[1];
  const p2 = pts[2];

  if (tool === 'horizontal_line') {
    ctx.beginPath();
    ctx.moveTo(0, p0.y);
    ctx.lineTo(plotW, p0.y);
    ctx.stroke();

    if (drawing.text && drawing.text.trim()) {
      drawInlineTextOnLine(ctx, drawing, Math.min(plotW - 60, Math.max(60, p0.x)), p0.y, 0);
    }
  } else if (tool === 'horizontal_ray') {
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(plotW, p0.y);
    ctx.stroke();

    if (drawing.text && drawing.text.trim()) {
      drawInlineTextOnLine(ctx, drawing, Math.min(plotW - 60, p0.x + 60), p0.y, 0);
    }
  } else if (tool === 'vertical_line') {
    ctx.beginPath();
    ctx.moveTo(p0.x, 0);
    ctx.lineTo(p0.x, plotH);
    ctx.stroke();

    if (drawing.text && drawing.text.trim()) {
      ctx.save();
      ctx.setLineDash([]);
      ctx.font = `600 ${style.fontSize || 11}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillStyle = style.textColor || style.strokeColor;
      ctx.textAlign = 'left';
      ctx.fillText(drawing.text, p0.x + 6, 18);
      ctx.restore();
    }
  } else if (tool === 'cross_line') {
    ctx.beginPath();
    ctx.moveTo(0, p0.y);
    ctx.lineTo(plotW, p0.y);
    ctx.moveTo(p0.x, 0);
    ctx.lineTo(p0.x, plotH);
    ctx.stroke();
  } else if (tool === 'trend_line' && p1) {
    drawExtendedSegment(ctx, p0, p1, plotW, !!style.extendLeft, !!style.extendRight);
    if (drawing.text && drawing.text.trim()) {
      const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x);
      drawInlineTextOnLine(ctx, drawing, (p0.x + p1.x) / 2, (p0.y + p1.y) / 2, ang);
    }
  } else if (tool === 'ray' && p1) {
    drawExtendedSegment(ctx, p0, p1, plotW, false, true);
    if (drawing.text && drawing.text.trim()) {
      const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x);
      drawInlineTextOnLine(ctx, drawing, (p0.x + p1.x) / 2, (p0.y + p1.y) / 2, ang);
    }
  } else if (tool === 'extended_line' && p1) {
    drawExtendedSegment(ctx, p0, p1, plotW, true, true);
    if (drawing.text && drawing.text.trim()) {
      const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x);
      drawInlineTextOnLine(ctx, drawing, (p0.x + p1.x) / 2, (p0.y + p1.y) / 2, ang);
    }
  } else if (tool === 'info_line' && p1) {
    drawExtendedSegment(ctx, p0, p1, plotW, !!style.extendLeft, !!style.extendRight);
    const dp = drawing.points[1].price - drawing.points[0].price;
    const pct = (dp / Math.max(1e-9, drawing.points[0].price)) * 100;
    const pips = priceToPips(dp, mapper.symbol);
    const angle = (Math.atan2(-(p1.y - p0.y), p1.x - p0.x) * 180) / Math.PI;
    const tMin = Math.min(drawing.points[0].time, drawing.points[1].time);
    const tMax = Math.max(drawing.points[0].time, drawing.points[1].time);
    const bars = mapper.candles.filter((c) => c.time >= tMin && c.time <= tMax).length;
    const label = `${dp >= 0 ? '+' : ''}${formatPrice(dp, mapper.symbol, mapper.invertJpyUsd)} (${pips >= 0 ? '+' : ''}${pips.toFixed(1)}p · ${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%) · ${bars} bars · ${angle.toFixed(1)}°`;
    const mx = (p0.x + p1.x) / 2;
    const my = (p0.y + p1.y) / 2 - 16;
    ctx.setLineDash([]);
    ctx.font = '500 10.5px "JetBrains Mono", monospace';
    const tw = ctx.measureText(label).width + 14;
    const bx = Math.max(6, Math.min(plotW - tw - 6, mx - tw / 2));
    const by = Math.max(6, Math.min(plotH - 26, my - 10));
    ctx.fillStyle = 'rgba(30, 34, 45, 0.95)';
    ctx.beginPath();
    ctx.roundRect(bx, by, tw, 20, 4);
    ctx.fill();
    ctx.strokeStyle = style.strokeColor;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#F2F2F2';
    ctx.textAlign = 'center';
    ctx.fillText(label, bx + tw / 2, by + 13.5);
  } else if (tool === 'trend_angle' && p1) {
    drawExtendedSegment(ctx, p0, p1, plotW, !!style.extendLeft, !!style.extendRight);
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p0.x + 65, p0.y);
    ctx.stroke();

    const rad = Math.atan2(p1.y - p0.y, p1.x - p0.x);
    const deg = -(rad * 180) / Math.PI;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(p0.x, p0.y, 28, rad < 0 ? rad : 0, rad < 0 ? 0 : rad);
    ctx.stroke();
    ctx.fillStyle = '#F2F2F2';
    ctx.font = '600 11px "JetBrains Mono", monospace';
    ctx.fillText(`${deg.toFixed(1)}°`, p0.x + 34, p0.y - 6);
  } else if ((tool === 'parallel_channel' || tool === 'flat_channel' || tool === 'disjoint_channel') && p1) {
    const offsetY = p2 ? p2.y - (p0.y + ((p2.x - p0.x) / Math.max(1, p1.x - p0.x)) * (p1.y - p0.y)) : -48;
    const c0: ScreenPoint =
      tool === 'flat_channel'
        ? { x: p0.x, y: p2 ? p2.y : p0.y + offsetY }
        : { x: p0.x, y: p0.y + offsetY };
    const c1: ScreenPoint =
      tool === 'flat_channel'
        ? { x: p1.x, y: p2 ? p2.y : p0.y + offsetY }
        : tool === 'disjoint_channel'
        ? { x: p1.x, y: p1.y - offsetY }
        : { x: p1.x, y: p1.y + offsetY };

    if (fillAlpha > 0) {
      ctx.fillStyle = hexToRgba(style.fillColor, fillAlpha);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.lineTo(c1.x, c1.y);
      ctx.lineTo(c0.x, c0.y);
      ctx.closePath();
      ctx.fill();
    }

    // Borders (supporting extendLeft / extendRight like TradingView)
    if (strokeAlpha > 0 && style.lineWidth > 0) {
      drawExtendedSegment(ctx, p0, p1, plotW, !!style.extendLeft, !!style.extendRight);
      drawExtendedSegment(ctx, c0, c1, plotW, !!style.extendLeft, !!style.extendRight);
    }

    // Customizable midline
    const midAlpha = style.midlineOpacity ?? 0.85;
    if (style.showMidline !== false && midAlpha > 0) {
      ctx.save();
      applyLineStyle(ctx, style.midlineStyle ?? 'dashed');
      ctx.strokeStyle = hexToRgba(style.midlineColor || style.strokeColor, midAlpha);
      ctx.lineWidth = style.midlineWidth ?? 1;
      drawExtendedSegment(
        ctx,
        { x: (p0.x + c0.x) / 2, y: (p0.y + c0.y) / 2 },
        { x: (p1.x + c1.x) / 2, y: (p1.y + c1.y) / 2 },
        plotW,
        !!style.extendLeft,
        !!style.extendRight
      );
      ctx.restore();
    }
  } else if ((tool === 'pitchfork' || tool === 'schiff_pitchfork' || tool === 'mod_schiff_pitchfork') && p1) {
    const anchor2 = p2 ?? { x: p1.x + 30, y: p0.y + (p0.y - p1.y) * 0.5 };
    const mid: ScreenPoint = { x: (p1.x + anchor2.x) / 2, y: (p1.y + anchor2.y) / 2 };

    let origin = p0;
    if (tool === 'schiff_pitchfork') {
      origin = { x: p0.x, y: (p0.y + p1.y) / 2 };
    } else if (tool === 'mod_schiff_pitchfork') {
      origin = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
    }

    drawExtendedSegment(ctx, origin, mid, plotW, false, true);
    const vx = mid.x - origin.x;
    const vy = mid.y - origin.y;
    drawExtendedSegment(ctx, p1, { x: p1.x + vx, y: p1.y + vy }, plotW, false, true);
    drawExtendedSegment(ctx, anchor2, { x: anchor2.x + vx, y: anchor2.y + vy }, plotW, false, true);

    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(anchor2.x, anchor2.y);
    ctx.stroke();
  }

  ctx.restore();
}
