import { DrawingObject } from '../../data/types';
import { CanvasMapper, ScreenPoint, applyLineStyle, hexToRgba } from '../math';

function drawArrowHead(ctx: CanvasRenderingContext2D, from: ScreenPoint, to: ScreenPoint, size = 10) {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  ctx.beginPath();
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(to.x - size * Math.cos(angle - Math.PI / 6), to.y - size * Math.sin(angle - Math.PI / 6));
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(to.x - size * Math.cos(angle + Math.PI / 6), to.y - size * Math.sin(angle + Math.PI / 6));
  ctx.stroke();
}

export function renderShapeDrawing(
  ctx: CanvasRenderingContext2D,
  drawing: DrawingObject,
  pts: ScreenPoint[],
  mapper: CanvasMapper
) {
  if (pts.length === 0) return;
  const { tool, style } = drawing;
  const p0 = pts[0];
  const p1 = pts[1];
  const p2 = pts[2];
  const plotW = mapper.plotWidth ?? mapper.width;

  ctx.save();
  ctx.strokeStyle = style.strokeColor;
  ctx.lineWidth = style.lineWidth;
  applyLineStyle(ctx, style.lineStyle);

  if (tool === 'rectangle' && p1) {
    const x1 = style.extendLeft ? 0 : Math.min(p0.x, p1.x);
    const x2 = style.extendRight ? plotW : Math.max(p0.x, p1.x);
    const y1 = Math.min(p0.y, p1.y);
    const y2 = Math.max(p0.y, p1.y);
    ctx.fillStyle = hexToRgba(style.fillColor, style.fillOpacity);
    ctx.fillRect(x1, y1, x2 - x1, y2 - y1);
    ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);

    // Optional midline for Order Blocks & FVGs
    if (style.showMidline) {
      const midY = (y1 + y2) / 2;
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = hexToRgba(style.strokeColor, 0.85);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x1, midY);
      ctx.lineTo(x2, midY);
      ctx.stroke();
      ctx.restore();
    }

    if (drawing.text && drawing.text.trim()) {
      ctx.save();
      ctx.setLineDash([]);
      const weight = style.bold ? '700' : '600';
      const italic = style.italic ? 'italic ' : '';
      ctx.fillStyle = style.textColor || style.strokeColor;
      ctx.font = `${italic}${weight} ${style.fontSize || 11}px "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = 'left';
      ctx.fillText(drawing.text, x1 + 6, y1 + (style.fontSize || 11) + 4);
      ctx.restore();
    }
  } else if (tool === 'rotated_rectangle' && p1) {
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const len = Math.max(1, Math.hypot(dx, dy));
    const nx = -dy / len;
    const ny = dx / len;
    const depth = p2 ? (p2.x - p0.x) * nx + (p2.y - p0.y) * ny : 45;
    const c0 = { x: p0.x + nx * depth, y: p0.y + ny * depth };
    const c1 = { x: p1.x + nx * depth, y: p1.y + ny * depth };

    ctx.fillStyle = hexToRgba(style.fillColor, style.fillOpacity);
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.lineTo(c1.x, c1.y);
    ctx.lineTo(c0.x, c0.y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if ((tool === 'brush' || tool === 'highlighter' || tool === 'path' || tool === 'polyline') && pts.length >= 2) {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (tool === 'highlighter') {
      ctx.strokeStyle = hexToRgba(style.strokeColor, 0.35);
      ctx.lineWidth = Math.max(10, style.lineWidth * 4);
    }
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();

    if (tool === 'path' && pts.length >= 2) {
      drawArrowHead(ctx, pts[pts.length - 2], pts[pts.length - 1], 10);
    }
  } else if ((tool === 'arrow' || tool === 'arrow_marker') && p1) {
    if (tool === 'arrow_marker') {
      ctx.lineWidth = Math.max(4, style.lineWidth * 2);
    }
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();
    drawArrowHead(ctx, p0, p1, tool === 'arrow_marker' ? 14 : 11);
  } else if (tool === 'circle' && p1) {
    const r = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    ctx.fillStyle = hexToRgba(style.fillColor, style.fillOpacity);
    ctx.beginPath();
    ctx.arc(p0.x, p0.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (tool === 'ellipse' && p1) {
    const cx = (p0.x + p1.x) / 2;
    const cy = (p0.y + p1.y) / 2;
    const rx = Math.max(2, Math.abs(p1.x - p0.x) / 2);
    const ry = Math.max(2, Math.abs(p1.y - p0.y) / 2);
    ctx.fillStyle = hexToRgba(style.fillColor, style.fillOpacity);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (tool === 'triangle' && p1) {
    const c = p2 ?? { x: p0.x + (p1.x - p0.x) * 0.5, y: p0.y - Math.abs(p1.x - p0.x) * 0.6 };
    ctx.fillStyle = hexToRgba(style.fillColor, style.fillOpacity);
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.lineTo(c.x, c.y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if ((tool === 'curve' || tool === 'arc') && p1) {
    const ctrl = p2 ?? { x: (p0.x + p1.x) / 2, y: Math.min(p0.y, p1.y) - 45 };
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.quadraticCurveTo(ctrl.x, ctrl.y, p1.x, p1.y);
    if (tool === 'arc') {
      ctx.fillStyle = hexToRgba(style.fillColor, style.fillOpacity);
      ctx.fill();
    }
    ctx.stroke();
  }

  ctx.restore();
}
