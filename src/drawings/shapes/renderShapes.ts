import { DrawingObject } from '../../data/types';
import {
  CanvasMapper,
  ScreenPoint,
  applyLineStyle,
  computePassThroughQuadControl,
  hexToRgba,
} from '../math';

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
      const tx = dx >= 0 ? 0 : width;
      x1 = tx;
      y1 = a.y + (tx - a.x) * slope;
    }
    if (extendRight) {
      const tx = dx >= 0 ? width : 0;
      x2 = tx;
      y2 = a.y + (tx - a.x) * slope;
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

/**
 * Draws a crisp filled TradingView triangular arrowhead pointing from `from` to `to`
 * and returns the shortened shaft endpoint so the stroke cap never pokes past the tip.
 */
function drawFilledArrowHead(
  ctx: CanvasRenderingContext2D,
  from: ScreenPoint,
  to: ScreenPoint,
  size: number,
  color: string
): ScreenPoint {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return to;
  const angle = Math.atan2(dy, dx);
  const headLen = Math.min(size, Math.max(8, len * 0.9));
  const halfW = headLen * 0.42;
  const ux = dx / len;
  const uy = dy / len;
  const baseX = to.x - ux * headLen;
  const baseY = to.y - uy * headLen;
  const nx = -uy;
  const ny = ux;

  ctx.save();
  ctx.setLineDash([]);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(baseX + nx * halfW, baseY + ny * halfW);
  ctx.lineTo(baseX - nx * halfW, baseY - ny * halfW);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  return { x: to.x - ux * (headLen * 0.72), y: to.y - uy * (headLen * 0.72) };
}

function drawCenteredShapeText(
  ctx: CanvasRenderingContext2D,
  drawing: DrawingObject,
  cx: number,
  cy: number,
  angleRad = 0,
  offsetY = 0
) {
  if (!drawing.text || !drawing.text.trim()) return;
  const { style } = drawing;
  const fontSize = style.fontSize || 12;
  const weight = style.bold ? '700' : '600';
  const italic = style.italic ? 'italic ' : '';
  const lines = drawing.text.split('\n');
  const lineHeight = fontSize * 1.25;
  const totalH = lines.length * lineHeight;

  ctx.save();
  ctx.translate(cx, cy + offsetY);
  let normalizedAngle = angleRad;
  if (normalizedAngle > Math.PI / 2) normalizedAngle -= Math.PI;
  if (normalizedAngle < -Math.PI / 2) normalizedAngle += Math.PI;
  if (Math.abs(normalizedAngle) > 0.001) ctx.rotate(normalizedAngle);
  ctx.setLineDash([]);
  ctx.font = `${italic}${weight} ${fontSize}px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = style.textColor || style.strokeColor;
  const startY = -totalH / 2 + lineHeight / 2;
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], 0, startY + i * lineHeight);
  }
  ctx.restore();
}

function buildSmoothFreehandPath(ctx: CanvasRenderingContext2D, pts: ScreenPoint[]) {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  if (pts.length === 2) {
    ctx.lineTo(pts[1].x, pts[1].y);
    return;
  }
  for (let i = 1; i < pts.length - 1; i++) {
    const midX = (pts[i].x + pts[i + 1].x) / 2;
    const midY = (pts[i].y + pts[i + 1].y) / 2;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x, last.y);
}

export function renderShapeDrawing(
  ctx: CanvasRenderingContext2D,
  drawing: DrawingObject,
  pts: ScreenPoint[],
  mapper: CanvasMapper,
  isActive = false
) {
  if (pts.length === 0) return;
  const { tool, style } = drawing;
  const p0 = pts[0];
  const p1 = pts[1];
  const p2 = pts[2];
  const plotW = mapper.plotWidth ?? mapper.width;
  const plotH = mapper.plotHeight ?? mapper.height;

  const strokeAlpha = style.showBorder === false ? 0 : (style.strokeOpacity ?? 1);
  const fillAlpha = style.showFill === false ? 0 : style.fillOpacity;
  const canStroke = strokeAlpha > 0 && style.lineWidth > 0;
  const strokeRgba = hexToRgba(style.strokeColor, strokeAlpha);

  ctx.save();
  ctx.strokeStyle = strokeRgba;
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

    const midAlpha = style.midlineOpacity ?? 0.85;
    if (style.showMidline && midAlpha > 0) {
      const m0 = { x: p0.x + nx * (depth / 2), y: p0.y + ny * (depth / 2) };
      const m1 = { x: p1.x + nx * (depth / 2), y: p1.y + ny * (depth / 2) };
      ctx.save();
      applyLineStyle(ctx, style.midlineStyle ?? 'dashed');
      ctx.strokeStyle = hexToRgba(style.midlineColor || style.strokeColor, midAlpha);
      ctx.lineWidth = style.midlineWidth ?? 1;
      ctx.beginPath();
      ctx.moveTo(m0.x, m0.y);
      ctx.lineTo(m1.x, m1.y);
      ctx.stroke();
      ctx.restore();
    }

    if (drawing.text && drawing.text.trim()) {
      const cx = (p0.x + p1.x + c0.x + c1.x) / 4;
      const cy = (p0.y + p1.y + c0.y + c1.y) / 4;
      drawCenteredShapeText(ctx, drawing, cx, cy, Math.atan2(dy, dx));
    }
  } else if (tool === 'brush' || tool === 'highlighter') {
    const effWidth =
      tool === 'highlighter' ? Math.max(10, Math.min(36, style.lineWidth * 4.5)) : style.lineWidth;
    if (pts.length === 1) {
      if (canStroke || (tool === 'brush' && fillAlpha > 0)) {
        ctx.fillStyle = strokeRgba;
        ctx.beginPath();
        ctx.arc(p0.x, p0.y, Math.max(2, effWidth / 2), 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (tool === 'highlighter') {
        ctx.strokeStyle = strokeRgba;
        ctx.lineWidth = effWidth;
        ctx.setLineDash([]);
      }
      buildSmoothFreehandPath(ctx, pts);
      if (tool === 'brush' && fillAlpha > 0 && pts.length >= 3) {
        ctx.fillStyle = hexToRgba(style.fillColor, fillAlpha);
        ctx.fill();
      }
      if (canStroke) {
        ctx.stroke();
      }
    }
  } else if ((tool === 'path' || tool === 'polyline') && pts.length >= 2) {
    const isClosedPoly =
      tool === 'polyline' &&
      pts.length >= 4 &&
      Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) <= 2;

    if (tool === 'polyline') {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      if (isClosedPoly) ctx.closePath();
      if (isClosedPoly && fillAlpha > 0) {
        ctx.fillStyle = hexToRgba(style.fillColor, fillAlpha);
        ctx.fill();
      }
      if (canStroke) ctx.stroke();
    } else if (canStroke) {
      // Path: scan backward for the last non-degenerate segment so the arrowhead never disappears
      const tip = pts[pts.length - 1];
      let fromIdx = pts.length - 2;
      while (fromIdx > 0 && Math.hypot(tip.x - pts[fromIdx].x, tip.y - pts[fromIdx].y) < 1) {
        fromIdx -= 1;
      }
      const fromPt = pts[fromIdx];
      const arrowSize = Math.max(10, style.lineWidth * 4.2);
      const hasValidArrow = Math.hypot(tip.x - fromPt.x, tip.y - fromPt.y) >= 1;
      const shaftEnd = hasValidArrow
        ? drawFilledArrowHead(ctx, fromPt, tip, arrowSize, strokeRgba)
        : tip;

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i <= fromIdx; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.lineTo(shaftEnd.x, shaftEnd.y);
      ctx.stroke();
    }
  } else if ((tool === 'arrow' || tool === 'arrow_marker') && p1) {
    if (canStroke) {
      const [sp0, sp1] =
        tool === 'arrow'
          ? computeExtendedEndpoints(p0, p1, plotW, plotH, !!style.extendLeft, !!style.extendRight)
          : [p0, p1];
      const shaftW = tool === 'arrow_marker' ? Math.max(4, style.lineWidth * 2.2) : style.lineWidth;
      const arrowSize =
        tool === 'arrow_marker'
          ? Math.max(16, style.lineWidth * 5.5)
          : Math.max(10, style.lineWidth * 4.2);
      const shaftEnd = drawFilledArrowHead(ctx, sp0, sp1, arrowSize, strokeRgba);
      ctx.lineWidth = shaftW;
      ctx.lineCap = tool === 'arrow_marker' ? 'butt' : 'round';
      ctx.beginPath();
      ctx.moveTo(sp0.x, sp0.y);
      ctx.lineTo(shaftEnd.x, shaftEnd.y);
      ctx.stroke();
    }
    if (drawing.text && drawing.text.trim()) {
      const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x);
      drawCenteredShapeText(ctx, drawing, (p0.x + p1.x) / 2, (p0.y + p1.y) / 2, ang, -12);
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
      if (isActive) {
        ctx.save();
        ctx.strokeStyle = hexToRgba(style.strokeColor, Math.max(0.3, strokeAlpha * 0.5));
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
        ctx.restore();
      }
      drawCenteredShapeText(ctx, drawing, p0.x, p0.y);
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
    if (isActive) {
      ctx.save();
      ctx.strokeStyle = hexToRgba(style.strokeColor, Math.max(0.25, strokeAlpha * 0.4));
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.strokeRect(Math.min(p0.x, p1.x), Math.min(p0.y, p1.y), Math.abs(p1.x - p0.x), Math.abs(p1.y - p0.y));
      ctx.restore();
    }
    drawCenteredShapeText(ctx, drawing, cx, cy);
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
    drawCenteredShapeText(ctx, drawing, (p0.x + p1.x + c.x) / 3, (p0.y + p1.y + c.y) / 3);
  } else if ((tool === 'curve' || tool === 'arc') && p1) {
    const apex = p2 ?? { x: (p0.x + p1.x) / 2, y: Math.min(p0.y, p1.y) - 45 };
    const ctrl = computePassThroughQuadControl(p0, p1, apex);
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.quadraticCurveTo(ctrl.x, ctrl.y, p1.x, p1.y);
    if (tool === 'arc' && fillAlpha > 0) {
      ctx.closePath();
      ctx.fillStyle = hexToRgba(style.fillColor, fillAlpha);
      ctx.fill();
    }
    if (canStroke) {
      ctx.stroke();
    }
    if (isActive) {
      ctx.save();
      ctx.strokeStyle = hexToRgba(style.strokeColor, Math.max(0.28, strokeAlpha * 0.45));
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      if (tool === 'arc') {
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.moveTo((p0.x + p1.x) / 2, (p0.y + p1.y) / 2);
        ctx.lineTo(apex.x, apex.y);
      } else {
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(apex.x, apex.y);
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(apex.x, apex.y);
      }
      ctx.stroke();
      ctx.restore();
    }
  } else if (tool === 'arrow_mark_up' || tool === 'arrow_mark_down') {
    const isUp = tool === 'arrow_mark_up';
    const dir = isUp ? -1 : 1;
    const scale = 0.85 + Math.min(4, Math.max(1, style.lineWidth)) * 0.15;
    const tipY = p0.y + dir * 12 * scale;
    const baseY = p0.y - dir * 12 * scale;
    const headBaseY = p0.y;
    const color = style.strokeColor || (isUp ? '#089981' : '#F23645');
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(p0.x, tipY);
    ctx.lineTo(p0.x + 10 * scale, headBaseY);
    ctx.lineTo(p0.x + 4 * scale, headBaseY);
    ctx.lineTo(p0.x + 4 * scale, baseY);
    ctx.lineTo(p0.x - 4 * scale, baseY);
    ctx.lineTo(p0.x - 4 * scale, headBaseY);
    ctx.lineTo(p0.x - 10 * scale, headBaseY);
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
    drawCenteredShapeText(ctx, drawing, p0.x, isUp ? baseY + 12 : baseY - 12);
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
    // Subtle dashed control handle guides ONLY when selected or hovered
    if (isActive && p2 && strokeAlpha > 0) {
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
