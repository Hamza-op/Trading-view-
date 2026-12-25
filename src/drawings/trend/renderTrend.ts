import { DrawingObject } from '../../data/types';
import { formatPrice, priceToPips } from '../../data/instruments';
import { CanvasMapper, ScreenPoint, applyLineStyle, computeChannelOffsetY, hexToRgba } from '../math';

function computeExtendedEndpoints(
  a: ScreenPoint,
  b: ScreenPoint,
  width: number,
  height: number,
  extendLeft: boolean,
  extendRight: boolean
): [ScreenPoint, ScreenPoint] {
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
    if (extendLeft) y1 = dy >= 0 ? 0 : height;
    if (extendRight) y2 = dy >= 0 ? height : 0;
  }

  return [
    { x: x1, y: y1 },
    { x: x2, y: y2 },
  ];
}

function drawExtendedSegment(
  ctx: CanvasRenderingContext2D,
  a: ScreenPoint,
  b: ScreenPoint,
  width: number,
  extendLeft: boolean,
  extendRight: boolean,
  height = 4000
) {
  const [p1, p2] = computeExtendedEndpoints(a, b, width, height, extendLeft, extendRight);
  if (
    !Number.isFinite(p1.x) ||
    !Number.isFinite(p1.y) ||
    !Number.isFinite(p2.x) ||
    !Number.isFinite(p2.y)
  ) {
    return;
  }

  ctx.beginPath();
  ctx.moveTo(p1.x, p1.y);
  ctx.lineTo(p2.x, p2.y);
  ctx.stroke();
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, r);
  } else {
    ctx.rect(x, y, w, h);
  }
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
  const lines = drawing.text.split('\n');
  const lineHeight = fontSize * 1.25;

  ctx.save();
  ctx.translate(anchorX, anchorY);
  let normalizedAngle = angleRad;
  if (normalizedAngle > Math.PI / 2) normalizedAngle -= Math.PI;
  if (normalizedAngle < -Math.PI / 2) normalizedAngle += Math.PI;
  ctx.rotate(normalizedAngle);
  ctx.setLineDash([]);
  ctx.font = `${italic}${weight} ${fontSize}px "Plus Jakarta Sans", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = style.textColor || style.strokeColor;
  for (let i = 0; i < lines.length; i++) {
    const y = -6 - (lines.length - 1 - i) * lineHeight;
    ctx.fillText(lines[i], 0, y);
  }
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
  const canStroke = strokeAlpha > 0 && style.lineWidth > 0;

  ctx.save();
  ctx.strokeStyle = hexToRgba(style.strokeColor, strokeAlpha);
  ctx.lineWidth = style.lineWidth;
  applyLineStyle(ctx, style.lineStyle);

  const p0 = pts[0];
  const p1 = pts[1];
  const p2 = pts[2];

  if (tool === 'horizontal_line') {
    if (canStroke) {
      ctx.beginPath();
      ctx.moveTo(0, p0.y);
      ctx.lineTo(plotW, p0.y);
      ctx.stroke();
    }

    if (drawing.text && drawing.text.trim()) {
      drawInlineTextOnLine(ctx, drawing, Math.min(plotW - 60, Math.max(60, p0.x)), p0.y, 0);
    }
  } else if (tool === 'horizontal_ray') {
    if (canStroke) {
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(plotW, p0.y);
      ctx.stroke();
    }

    if (drawing.text && drawing.text.trim()) {
      drawInlineTextOnLine(ctx, drawing, Math.min(plotW - 60, p0.x + 60), p0.y, 0);
    }
  } else if (tool === 'vertical_line') {
    if (canStroke) {
      ctx.beginPath();
      ctx.moveTo(p0.x, 0);
      ctx.lineTo(p0.x, plotH);
      ctx.stroke();
    }

    if (drawing.text && drawing.text.trim()) {
      ctx.save();
      ctx.setLineDash([]);
      const fontSize = style.fontSize || 11;
      ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillStyle = style.textColor || style.strokeColor;
      ctx.textBaseline = 'top';
      const lines = drawing.text.split('\n');
      const flipLeft = p0.x > plotW - 100;
      ctx.textAlign = flipLeft ? 'right' : 'left';
      const tx = flipLeft ? p0.x - 6 : p0.x + 6;
      for (let i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i], tx, 8 + i * fontSize * 1.25);
      }
      ctx.restore();
    }
  } else if (tool === 'cross_line') {
    if (canStroke) {
      ctx.beginPath();
      ctx.moveTo(0, p0.y);
      ctx.lineTo(plotW, p0.y);
      ctx.moveTo(p0.x, 0);
      ctx.lineTo(p0.x, plotH);
      ctx.stroke();
    }
  } else if (tool === 'trend_line' && p1) {
    if (canStroke) drawExtendedSegment(ctx, p0, p1, plotW, !!style.extendLeft, !!style.extendRight, plotH);
    if (drawing.text && drawing.text.trim()) {
      const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x);
      drawInlineTextOnLine(ctx, drawing, (p0.x + p1.x) / 2, (p0.y + p1.y) / 2, ang);
    }
  } else if (tool === 'ray' && p1) {
    if (canStroke) drawExtendedSegment(ctx, p0, p1, plotW, false, true, plotH);
    if (drawing.text && drawing.text.trim()) {
      const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x);
      drawInlineTextOnLine(ctx, drawing, (p0.x + p1.x) / 2, (p0.y + p1.y) / 2, ang);
    }
  } else if (tool === 'extended_line' && p1) {
    if (canStroke) drawExtendedSegment(ctx, p0, p1, plotW, true, true, plotH);
    if (drawing.text && drawing.text.trim()) {
      const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x);
      drawInlineTextOnLine(ctx, drawing, (p0.x + p1.x) / 2, (p0.y + p1.y) / 2, ang);
    }
  } else if (tool === 'info_line' && p1 && drawing.points[0] && drawing.points[1]) {
    if (canStroke) drawExtendedSegment(ctx, p0, p1, plotW, !!style.extendLeft, !!style.extendRight, plotH);
    const basePrice = drawing.points[0].price;
    const dp = drawing.points[1].price - basePrice;
    const pct = Math.abs(basePrice) > 1e-9 ? (dp / Math.abs(basePrice)) * 100 : 0;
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
    drawRoundedRectPath(ctx, bx, by, tw, 20, 4);
    ctx.fill();
    ctx.strokeStyle = style.strokeColor;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#F2F2F2';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, bx + tw / 2, by + 10.5);
  } else if (tool === 'trend_angle' && p1) {
    if (canStroke) drawExtendedSegment(ctx, p0, p1, plotW, !!style.extendLeft, !!style.extendRight, plotH);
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
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const lblText = `${deg.toFixed(1)}°`;
    const lblW = ctx.measureText(lblText).width;
    const lx = Math.max(4, Math.min(plotW - lblW - 4, p0.x + 34));
    const ly = Math.max(10, Math.min(plotH - 10, deg < 0 ? p0.y + 12 : p0.y - 10));
    ctx.fillText(lblText, lx, ly);
  } else if ((tool === 'parallel_channel' || tool === 'flat_channel' || tool === 'disjoint_channel') && p1) {
    const offsetY = computeChannelOffsetY(tool, p0, p1, p2);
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

    const extL = !!style.extendLeft;
    const extR = !!style.extendRight;
    const [fp0, fp1] = computeExtendedEndpoints(p0, p1, plotW, plotH, extL, extR);
    const [fc0, fc1] = computeExtendedEndpoints(c0, c1, plotW, plotH, extL, extR);

    if (fillAlpha > 0) {
      ctx.fillStyle = hexToRgba(style.fillColor, fillAlpha);
      ctx.beginPath();
      ctx.moveTo(fp0.x, fp0.y);
      ctx.lineTo(fp1.x, fp1.y);
      ctx.lineTo(fc1.x, fc1.y);
      ctx.lineTo(fc0.x, fc0.y);
      ctx.closePath();
      ctx.fill();
    }

    // Borders (supporting extendLeft / extendRight like TradingView)
    if (canStroke) {
      drawExtendedSegment(ctx, p0, p1, plotW, extL, extR, plotH);
      drawExtendedSegment(ctx, c0, c1, plotW, extL, extR, plotH);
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
        extL,
        extR,
        plotH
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

    if (canStroke) {
      drawExtendedSegment(ctx, origin, mid, plotW, false, true, plotH);
      const vx = mid.x - origin.x;
      const vy = mid.y - origin.y;
      drawExtendedSegment(ctx, p1, { x: p1.x + vx, y: p1.y + vy }, plotW, false, true, plotH);
      drawExtendedSegment(ctx, anchor2, { x: anchor2.x + vx, y: anchor2.y + vy }, plotW, false, true, plotH);

      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(anchor2.x, anchor2.y);
      ctx.stroke();
    }
  }

  ctx.restore();
}
