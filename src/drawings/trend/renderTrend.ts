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
  }

  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

export function renderTrendDrawing(
  ctx: CanvasRenderingContext2D,
  drawing: DrawingObject,
  pts: ScreenPoint[],
  mapper: CanvasMapper
) {
  if (pts.length === 0) return;
  const { style, tool } = drawing;

  ctx.save();
  ctx.strokeStyle = style.strokeColor;
  ctx.lineWidth = style.lineWidth;
  applyLineStyle(ctx, style.lineStyle);

  const p0 = pts[0];
  const p1 = pts[1];
  const p2 = pts[2];

  if (tool === 'horizontal_line') {
    ctx.beginPath();
    ctx.moveTo(0, p0.y);
    ctx.lineTo(mapper.width, p0.y);
    ctx.stroke();

    // Right price badge on horizontal line
    const lbl = formatPrice(drawing.points[0].price, mapper.symbol, mapper.invertJpyUsd);
    ctx.setLineDash([]);
    ctx.fillStyle = style.strokeColor;
    ctx.fillRect(mapper.width - 72, p0.y - 9, 70, 18);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(lbl, mapper.width - 6, p0.y + 3.5);
  } else if (tool === 'horizontal_ray') {
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(mapper.width, p0.y);
    ctx.stroke();
  } else if (tool === 'vertical_line') {
    ctx.beginPath();
    ctx.moveTo(p0.x, 0);
    ctx.lineTo(p0.x, mapper.height);
    ctx.stroke();
  } else if (tool === 'cross_line') {
    ctx.beginPath();
    ctx.moveTo(0, p0.y);
    ctx.lineTo(mapper.width, p0.y);
    ctx.moveTo(p0.x, 0);
    ctx.lineTo(p0.x, mapper.height);
    ctx.stroke();
  } else if (tool === 'trend_line' && p1) {
    drawExtendedSegment(ctx, p0, p1, mapper.width, !!style.extendLeft, !!style.extendRight);
  } else if (tool === 'ray' && p1) {
    drawExtendedSegment(ctx, p0, p1, mapper.width, false, true);
  } else if (tool === 'extended_line' && p1) {
    drawExtendedSegment(ctx, p0, p1, mapper.width, true, true);
  } else if (tool === 'info_line' && p1) {
    drawExtendedSegment(ctx, p0, p1, mapper.width, false, false);
    const dp = drawing.points[1].price - drawing.points[0].price;
    const pct = (dp / Math.max(1e-9, drawing.points[0].price)) * 100;
    const pips = priceToPips(dp, mapper.symbol);
    const angle = (Math.atan2(-(p1.y - p0.y), p1.x - p0.x) * 180) / Math.PI;
    const label = `${dp >= 0 ? '+' : ''}${pips.toFixed(1)} pips (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%) · ${angle.toFixed(1)}°`;
    const mx = (p0.x + p1.x) / 2;
    const my = (p0.y + p1.y) / 2 - 14;
    ctx.setLineDash([]);
    ctx.font = '500 11px "JetBrains Mono", monospace';
    const tw = ctx.measureText(label).width + 12;
    ctx.fillStyle = 'rgba(30, 34, 45, 0.94)';
    ctx.fillRect(mx - tw / 2, my - 10, tw, 20);
    ctx.strokeStyle = style.strokeColor;
    ctx.lineWidth = 1;
    ctx.strokeRect(mx - tw / 2, my - 10, tw, 20);
    ctx.fillStyle = '#D1D4DC';
    ctx.textAlign = 'center';
    ctx.fillText(label, mx, my + 4);
  } else if (tool === 'trend_angle' && p1) {
    drawExtendedSegment(ctx, p0, p1, mapper.width, false, false);
    // Horizontal reference & arc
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
    ctx.fillStyle = '#D1D4DC';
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

    ctx.fillStyle = hexToRgba(style.fillColor, style.fillOpacity);
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.lineTo(c1.x, c1.y);
    ctx.lineTo(c0.x, c0.y);
    ctx.closePath();
    ctx.fill();

    // Borders
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.moveTo(c0.x, c0.y);
    ctx.lineTo(c1.x, c1.y);
    ctx.stroke();

    // Dashed midline
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo((p0.x + c0.x) / 2, (p0.y + c0.y) / 2);
    ctx.lineTo((p1.x + c1.x) / 2, (p1.y + c1.y) / 2);
    ctx.stroke();
  } else if ((tool === 'pitchfork' || tool === 'schiff_pitchfork' || tool === 'mod_schiff_pitchfork') && p1) {
    const anchor2 = p2 ?? { x: p1.x + 30, y: p0.y + (p0.y - p1.y) * 0.5 };
    const mid: ScreenPoint = { x: (p1.x + anchor2.x) / 2, y: (p1.y + anchor2.y) / 2 };

    let origin = p0;
    if (tool === 'schiff_pitchfork') {
      origin = { x: p0.x, y: (p0.y + p1.y) / 2 };
    } else if (tool === 'mod_schiff_pitchfork') {
      origin = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
    }

    // Median line
    drawExtendedSegment(ctx, origin, mid, mapper.width, false, true);
    // Parallel prongs from p1 and anchor2 with same vector as origin -> mid
    const vx = mid.x - origin.x;
    const vy = mid.y - origin.y;
    drawExtendedSegment(ctx, p1, { x: p1.x + vx, y: p1.y + vy }, mapper.width, false, true);
    drawExtendedSegment(ctx, anchor2, { x: anchor2.x + vx, y: anchor2.y + vy }, mapper.width, false, true);

    // Connector p1 -> anchor2
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(anchor2.x, anchor2.y);
    ctx.stroke();
  }

  ctx.restore();
}
