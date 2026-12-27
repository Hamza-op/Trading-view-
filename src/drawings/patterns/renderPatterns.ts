import { DrawingObject } from '../../data/types';
import { CanvasMapper, ScreenPoint, applyLineStyle, hexToRgba } from '../math';

function drawLabeledNodes(
  ctx: CanvasRenderingContext2D,
  pts: ScreenPoint[],
  labels: string[],
  color: string,
  plotH: number
) {
  ctx.font = '600 11px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.setLineDash([]);
  for (let i = 0; i < pts.length && i < labels.length; i++) {
    const p = pts[i];
    const ny = p.y < 26 ? Math.min(plotH - 12, p.y + 14) : Math.max(12, p.y - 14);
    ctx.fillStyle = '#1E1E1E';
    ctx.beginPath();
    ctx.arc(p.x, ny, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#DBDBDB';
    ctx.fillText(labels[i], p.x, ny + 0.5);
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
  const plotW = mapper.plotWidth ?? mapper.width;
  const plotH = mapper.plotHeight ?? mapper.height;
  const strokeAlpha = style.showBorder === false ? 0 : (style.strokeOpacity ?? 1);
  const fillAlpha = style.showFill === false ? 0 : style.fillOpacity;
  const canStroke = strokeAlpha > 0 && style.lineWidth > 0;

  ctx.save();
  ctx.strokeStyle = hexToRgba(style.strokeColor, strokeAlpha);
  ctx.lineWidth = style.lineWidth;
  applyLineStyle(ctx, style.lineStyle);

  if (tool === 'xabcd_pattern' || tool === 'abcd_pattern' || tool === 'head_shoulders' || tool === 'triangle_pattern') {
    // Draw shaded harmonic/pattern wings
    if (fillAlpha > 0) {
      ctx.fillStyle = hexToRgba(style.fillColor, fillAlpha);
      if (tool === 'triangle_pattern' && pts.length >= 3) {
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.closePath();
        ctx.fill();
      } else {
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
        if (tool === 'head_shoulders' && pts.length >= 7) {
          ctx.beginPath();
          ctx.moveTo(pts[4].x, pts[4].y);
          ctx.lineTo(pts[5].x, pts[5].y);
          ctx.lineTo(pts[6].x, pts[6].y);
          ctx.closePath();
          ctx.fill();
        }
      }
    }

    if (canStroke) {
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
    }

    const labelsMap: Record<string, string[]> = {
      xabcd_pattern: ['X', 'A', 'B', 'C', 'D'],
      abcd_pattern: ['A', 'B', 'C', 'D'],
      head_shoulders: ['L', 'LS', 'N1', 'H', 'N2', 'RS', 'R'],
      triangle_pattern: ['A', 'B', 'C', 'D'],
    };
    drawLabeledNodes(ctx, pts, labelsMap[tool] || [], hexToRgba(style.strokeColor, Math.max(0.4, strokeAlpha)), plotH);
  } else if (tool === 'elliott_impulse' || tool === 'elliott_correction') {
    if (canStroke) {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
    }

    const labels = tool === 'elliott_impulse' ? ['0', '1', '2', '3', '4', '5'] : ['0', 'A', 'B', 'C'];
    drawLabeledNodes(ctx, pts, labels, hexToRgba(style.strokeColor, Math.max(0.4, strokeAlpha)), plotH);
  } else if (tool === 'cyclic_lines') {
    if (canStroke) {
      const step = Math.max(12, Math.abs(pts[1].x - pts[0].x));
      const startX = pts[0].x < -step ? pts[0].x + Math.ceil((-step - pts[0].x) / step) * step : pts[0].x;
      for (let x = startX; x <= plotW + step; x += step) {
        if (x < -10) continue;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, plotH);
        ctx.stroke();
      }
    }
  } else if (tool === 'time_cycles') {
    if (canStroke) {
      const step = Math.max(16, Math.abs(pts[1].x - pts[0].x));
      const r = step / 2;
      const baseY = plotH - 20;
      const firstCx = pts[0].x + r;
      const startCx =
        firstCx + r < -10 ? firstCx + Math.ceil((-10 - (firstCx + r)) / step) * step : firstCx;
      for (let cx = startCx; cx - r <= plotW + 10; cx += step) {
        ctx.beginPath();
        ctx.arc(cx, baseY, r, Math.PI, 0);
        ctx.stroke();
      }
    }
  } else if (tool === 'cypher_pattern') {
    if (fillAlpha > 0) {
      ctx.fillStyle = hexToRgba(style.fillColor, fillAlpha);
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
    }
    if (canStroke) {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();

      ctx.setLineDash([4, 3]);
      if (pts.length >= 4) {
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        ctx.lineTo(pts[3].x, pts[3].y);
        ctx.stroke();
      }
      if (pts.length >= 5) {
        ctx.beginPath();
        ctx.moveTo(pts[2].x, pts[2].y);
        ctx.lineTo(pts[4].x, pts[4].y);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    // Live Fibonacci ratios (AB/XA, XC/XA, CD/XC)
    const pVal = (idx: number) => drawing.points[idx]?.price;
    const drawRatio = (a: ScreenPoint, b: ScreenPoint, num: number, den: number) => {
      if (!Number.isFinite(num) || !Number.isFinite(den) || Math.abs(den) < 1e-9) return;
      const ratio = Math.abs(num / den);
      if (!Number.isFinite(ratio)) return;
      ctx.save();
      ctx.setLineDash([]);
      ctx.font = '600 10px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillStyle = '#F2F2F2';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(ratio.toFixed(3), (a.x + b.x) / 2, (a.y + b.y) / 2 - 8);
      ctx.restore();
    };
    const px = pVal(0), pa = pVal(1), pb = pVal(2), pc = pVal(3), pd = pVal(4);
    if (pts.length >= 3 && px != null && pa != null && pb != null) {
      drawRatio(pts[0], pts[2], pb - pa, pa - px);
    }
    if (pts.length >= 4 && px != null && pa != null && pc != null) {
      drawRatio(pts[0], pts[3], pc - px, pa - px);
    }
    if (pts.length >= 5 && px != null && pc != null && pd != null) {
      drawRatio(pts[2], pts[4], pd - pc, pc - px);
    }
    drawLabeledNodes(ctx, pts, ['X', 'A', 'B', 'C', 'D'], hexToRgba(style.strokeColor, Math.max(0.4, strokeAlpha)), plotH);
  } else if (tool === 'three_drives') {
    if (fillAlpha > 0) {
      ctx.fillStyle = hexToRgba(style.fillColor, fillAlpha * 0.85);
      for (let i = 0; i + 2 < pts.length; i += 2) {
        ctx.beginPath();
        ctx.moveTo(pts[i].x, pts[i].y);
        ctx.lineTo(pts[i + 1].x, pts[i + 1].y);
        ctx.lineTo(pts[i + 2].x, pts[i + 2].y);
        ctx.closePath();
        ctx.fill();
      }
    }
    if (canStroke) {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
    }
    drawLabeledNodes(
      ctx,
      pts,
      ['0', '1', 'A', '2', 'B', '3', 'C'],
      hexToRgba(style.strokeColor, Math.max(0.4, strokeAlpha)),
      plotH
    );
  } else if (tool === 'elliott_triangle') {
    if (canStroke) {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();

      // Dashed converging A-C-E and B-D boundaries
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = hexToRgba(style.strokeColor, strokeAlpha * 0.75);
      if (pts.length >= 4) {
        ctx.beginPath();
        ctx.moveTo(pts[1].x, pts[1].y);
        ctx.lineTo(pts[3].x, pts[3].y);
        if (pts.length >= 6) ctx.lineTo(pts[5].x, pts[5].y);
        ctx.stroke();
      }
      if (pts.length >= 5) {
        ctx.beginPath();
        ctx.moveTo(pts[2].x, pts[2].y);
        ctx.lineTo(pts[4].x, pts[4].y);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    drawLabeledNodes(
      ctx,
      pts,
      ['0', 'A', 'B', 'C', 'D', 'E'],
      hexToRgba(style.strokeColor, Math.max(0.4, strokeAlpha)),
      plotH
    );
  } else if (tool === 'elliott_double_combo' || tool === 'elliott_triple_combo') {
    if (canStroke) {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
    }
    const labels = tool === 'elliott_double_combo' ? ['0', 'W', 'X', 'Y'] : ['0', 'W', 'X', 'Y', 'X', 'Z'];
    drawLabeledNodes(ctx, pts, labels, hexToRgba(style.strokeColor, Math.max(0.4, strokeAlpha)), plotH);
  } else if (tool === 'sine_line') {
    if (canStroke) {
      const p0 = pts[0];
      const p1 = pts[1];
      const waveLen = Math.max(16, 2 * Math.abs(p1.x - p0.x));
      const amp = Math.abs(p1.y - p0.y) / 2;
      const midY = (p0.y + p1.y) / 2;
      const phaseSign = p0.y - midY;
      const startX = style.extendLeft ? 0 : Math.max(0, p0.x);
      if (Number.isFinite(waveLen) && Number.isFinite(amp) && Number.isFinite(midY) && startX <= plotW) {
        ctx.beginPath();
        let started = false;
        for (let x = startX; x <= plotW; x += 2) {
          const y = midY + phaseSign * Math.cos((2 * Math.PI * (x - p0.x)) / waveLen);
          if (!Number.isFinite(y)) continue;
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
      }
    }
  }

  ctx.restore();
}
