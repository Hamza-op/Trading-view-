import { DrawingObject } from '../../data/types';
import { CanvasMapper, ScreenPoint, hexToRgba } from '../math';

function drawLabeledNodes(ctx: CanvasRenderingContext2D, pts: ScreenPoint[], labels: string[], color: string) {
  ctx.font = '600 11px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  for (let i = 0; i < pts.length && i < labels.length; i++) {
    const p = pts[i];
    ctx.fillStyle = '#1E1E1E';
    ctx.beginPath();
    ctx.arc(p.x, p.y - 14, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#DBDBDB';
    ctx.fillText(labels[i], p.x, p.y - 10);
  }
}

export function renderPatternDrawing(
  ctx: CanvasRenderingContext2D,
  drawing: DrawingObject,
  pts: ScreenPoint[],
  mapper: CanvasMapper
) {
  if (pts.length < 2) return;
  const { style, tool } = drawing;

  ctx.save();
  ctx.strokeStyle = style.strokeColor;
  ctx.lineWidth = style.lineWidth;

  if (tool === 'xabcd_pattern' || tool === 'abcd_pattern' || tool === 'head_shoulders' || tool === 'triangle_pattern') {
    // Draw shaded harmonic/pattern wings
    ctx.fillStyle = hexToRgba(style.fillColor, style.fillOpacity);
    if (pts.length >= 3) {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(pts[1].x, pts[1].y);
      ctx.lineTo(pts[2].x, pts[2].y);
      ctx.closePath();
      ctx.fill();
    }
    if (pts.length >= 5) {
      ctx.beginPath();
      ctx.moveTo(pts[2].x, pts[2].y);
      ctx.lineTo(pts[3].x, pts[3].y);
      ctx.lineTo(pts[4].x, pts[4].y);
      ctx.closePath();
      ctx.fill();
    }

    // Main polyline
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    if (tool === 'triangle_pattern' && pts.length >= 3) ctx.closePath();
    ctx.stroke();

    // Dashed ratios / diagonals
    ctx.setLineDash([3, 3]);
    if (pts.length >= 3) {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(pts[2].x, pts[2].y);
      ctx.stroke();
    }
    if (pts.length >= 4) {
      ctx.beginPath();
      ctx.moveTo(pts[1].x, pts[1].y);
      ctx.lineTo(pts[3].x, pts[3].y);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    const labelsMap: Record<string, string[]> = {
      xabcd_pattern: ['X', 'A', 'B', 'C', 'D'],
      abcd_pattern: ['A', 'B', 'C', 'D'],
      head_shoulders: ['L', 'LS', 'N1', 'H', 'N2', 'RS', 'R'],
      triangle_pattern: ['A', 'B', 'C', 'D'],
    };
    drawLabeledNodes(ctx, pts, labelsMap[tool] || [], style.strokeColor);
  } else if (tool === 'elliott_impulse' || tool === 'elliott_correction') {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();

    const labels = tool === 'elliott_impulse' ? ['0', '1', '2', '3', '4', '5'] : ['0', 'A', 'B', 'C'];
    drawLabeledNodes(ctx, pts, labels, style.strokeColor);
  } else if (tool === 'cyclic_lines') {
    const step = Math.max(12, Math.abs(pts[1].x - pts[0].x));
    for (let x = pts[0].x; x <= mapper.width; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, mapper.height);
      ctx.stroke();
    }
  } else if (tool === 'time_cycles') {
    const step = Math.max(16, Math.abs(pts[1].x - pts[0].x));
    const r = step / 2;
    const baseY = mapper.height - 20;
    for (let cx = pts[0].x + r; cx - r <= mapper.width; cx += step) {
      ctx.beginPath();
      ctx.arc(cx, baseY, r, Math.PI, 0);
      ctx.stroke();
    }
  }

  ctx.restore();
}
