import { DrawingObject } from '../../data/types';
import { CanvasMapper, ScreenPoint, applyLineStyle, hexToRgba } from '../math';

function drawArrowHead(ctx: CanvasRenderingContext2D, from: ScreenPoint, to: ScreenPoint, size = 10) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.hypot(dx, dy) < 1) return;
  const angle = Math.atan2(dy, dx);
  ctx.save();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(to.x - size * Math.cos(angle - Math.PI / 6), to.y - size * Math.sin(angle - Math.PI / 6));
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(to.x - size * Math.cos(angle + Math.PI / 6), to.y - size * Math.sin(angle + Math.PI / 6));
  ctx.stroke();
  ctx.restore();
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

  const strokeAlpha = style.showBorder === false ? 0 : (style.strokeOpacity ?? 1);
  const fillAlpha = style.showFill === false ? 0 : style.fillOpacity;
  const canStroke = strokeAlpha > 0 && style.lineWidth > 0;

  ctx.save();
  ctx.strokeStyle = hexToRgba(style.strokeColor, strokeAlpha);
  ctx.lineWidth = style.lineWidth;
  applyLineStyle(ctx, style.lineStyle);

  if (tool === 'rectangle' && p1) {
    const x1 = style.extendLeft ? 0 : Math.min(p0.x, p1.x);
    const x2 = style.extendRight ? plotW : Math.max(p0.x, p1.x);
    const y1 = Math.min(p0.y, p1.y);
    const y2 = Math.max(p0.y, p1.y);
    if (fillAlpha > 0) {
      ctx.fillStyle = hexToRgba(style.fillColor, fillAlpha);
      ctx.fillRect(x1, y1, x2 - x1, y2 - y1);
    }
    if (canStroke) {
      ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
    }

    // Optional midline for Order Blocks & FVGs (fully customizable color/opacity/width/style)
    const midAlpha = style.midlineOpacity ?? 0.85;
    if (style.showMidline && midAlpha > 0) {
      const midY = (y1 + y2) / 2;
      ctx.save();
      applyLineStyle(ctx, style.midlineStyle ?? 'dashed');
      ctx.strokeStyle = hexToRgba(style.midlineColor || style.strokeColor, midAlpha);
      ctx.lineWidth = style.midlineWidth ?? 1;
      ctx.beginPath();
      ctx.moveTo(x1, midY);
      ctx.lineTo(x2, midY);
      ctx.stroke();
      ctx.restore();
    }

    if (drawing.text && drawing.text.trim()) {
      ctx.save();
      ctx.setLineDash([]);
      const fontSize = style.fontSize || 12;
      const weight = style.bold ? '700' : '600';
      const italic = style.italic ? 'italic ' : '';
      ctx.fillStyle = style.textColor || style.strokeColor;
      ctx.font = `${italic}${weight} ${fontSize}px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, sans-serif`;

      const alignH = style.textAlignH ?? 'left';
      const alignV = style.textAlignV ?? 'top';
      const padX = 8;
      const padY = 6;
      const lines = drawing.text.split('\n');
      const lineHeight = fontSize * 1.25;
      const totalH = lines.length * lineHeight;
      const tx = alignH === 'center' ? (x1 + x2) / 2 : alignH === 'right' ? x2 - padX : x1 + padX;
      const startY =
        alignV === 'middle'
          ? (y1 + y2) / 2 - totalH / 2 + lineHeight / 2
          : alignV === 'bottom'
          ? y2 - padY - totalH + lineHeight / 2
          : y1 + padY + lineHeight / 2;
      ctx.textAlign = alignH;
      ctx.textBaseline = 'middle';
      for (let i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i], tx, startY + i * lineHeight);
      }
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

    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.lineTo(c1.x, c1.y);
    ctx.lineTo(c0.x, c0.y);
    ctx.closePath();
    if (fillAlpha > 0) {
      ctx.fillStyle = hexToRgba(style.fillColor, fillAlpha);
      ctx.fill();
    }
    if (canStroke) {
      ctx.stroke();
    }
  } else if ((tool === 'brush' || tool === 'highlighter' || tool === 'path' || tool === 'polyline') && pts.length >= 2) {
    if (canStroke) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (tool === 'highlighter') {
        ctx.strokeStyle = hexToRgba(style.strokeColor, Math.min(0.85, strokeAlpha * 0.35));
        ctx.lineWidth = Math.max(10, Math.min(36, style.lineWidth * 4));
      }
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();

      if (tool === 'path' && pts.length >= 2) {
        drawArrowHead(ctx, pts[pts.length - 2], pts[pts.length - 1], 10);
      }
    }
  } else if ((tool === 'arrow' || tool === 'arrow_marker') && p1) {
    if (canStroke) {
      if (tool === 'arrow_marker') {
        ctx.lineWidth = Math.max(4, style.lineWidth * 2);
      }
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
      drawArrowHead(ctx, p0, p1, tool === 'arrow_marker' ? 14 : 11);
    }
  } else if (tool === 'circle' && p1) {
    const r = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    if (Number.isFinite(r) && r > 0) {
      ctx.beginPath();
      ctx.arc(p0.x, p0.y, r, 0, Math.PI * 2);
      if (fillAlpha > 0) {
        ctx.fillStyle = hexToRgba(style.fillColor, fillAlpha);
        ctx.fill();
      }
      if (canStroke) {
        ctx.stroke();
      }
    }
  } else if (tool === 'ellipse' && p1) {
    const cx = (p0.x + p1.x) / 2;
    const cy = (p0.y + p1.y) / 2;
    const rx = Math.max(2, Math.abs(p1.x - p0.x) / 2);
    const ry = Math.max(2, Math.abs(p1.y - p0.y) / 2);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    if (fillAlpha > 0) {
      ctx.fillStyle = hexToRgba(style.fillColor, fillAlpha);
      ctx.fill();
    }
    if (canStroke) {
      ctx.stroke();
    }
  } else if (tool === 'triangle' && p1) {
    const c = p2 ?? { x: p0.x + (p1.x - p0.x) * 0.5, y: p0.y - Math.abs(p1.x - p0.x) * 0.6 };
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.lineTo(c.x, c.y);
    ctx.closePath();
    if (fillAlpha > 0) {
      ctx.fillStyle = hexToRgba(style.fillColor, fillAlpha);
      ctx.fill();
    }
    if (canStroke) {
      ctx.stroke();
    }
  } else if ((tool === 'curve' || tool === 'arc') && p1) {
    const ctrl = p2 ?? { x: (p0.x + p1.x) / 2, y: Math.min(p0.y, p1.y) - 45 };
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.quadraticCurveTo(ctrl.x, ctrl.y, p1.x, p1.y);
    if (tool === 'arc' && fillAlpha > 0) {
      ctx.fillStyle = hexToRgba(style.fillColor, fillAlpha);
      ctx.fill();
    }
    if (canStroke) {
      ctx.stroke();
    }
  } else if (tool === 'arrow_mark_up' || tool === 'arrow_mark_down') {
    const isUp = tool === 'arrow_mark_up';
    const dir = isUp ? -1 : 1;
    const tipY = p0.y + dir * 12;
    const baseY = p0.y - dir * 12;
    const headBaseY = p0.y;
    const color = style.strokeColor || (isUp ? '#089981' : '#F23645');
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(p0.x, tipY);
    ctx.lineTo(p0.x + 10, headBaseY);
    ctx.lineTo(p0.x + 4, headBaseY);
    ctx.lineTo(p0.x + 4, baseY);
    ctx.lineTo(p0.x - 4, baseY);
    ctx.lineTo(p0.x - 4, headBaseY);
    ctx.lineTo(p0.x - 10, headBaseY);
    ctx.closePath();
    if (style.showFill !== false) {
      ctx.fillStyle = hexToRgba(color, Math.max(0.75, fillAlpha));
      ctx.fill();
    }
    if (canStroke) {
      ctx.strokeStyle = hexToRgba(color, strokeAlpha);
      ctx.lineWidth = Math.max(1, Math.min(2, style.lineWidth));
      ctx.stroke();
    }
  } else if (tool === 'double_curve' && p1) {
    const p3 = pts[3];
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    if (p3 && p2) {
      ctx.bezierCurveTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y);
    } else if (p2) {
      ctx.quadraticCurveTo(p1.x, p1.y, p2.x, p2.y);
    } else {
      ctx.lineTo(p1.x, p1.y);
    }
    if (canStroke) {
      ctx.stroke();
    }
    // Subtle dashed control handle guides during 3/4-point curves
    if (p2 && strokeAlpha > 0) {
      ctx.save();
      ctx.strokeStyle = hexToRgba(style.strokeColor, Math.min(0.45, strokeAlpha * 0.45));
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      if (p3) {
        ctx.moveTo(p3.x, p3.y);
        ctx.lineTo(p2.x, p2.y);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  ctx.restore();
}
