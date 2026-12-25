import { DrawingObject } from '../../data/types';
import { formatPrice } from '../../data/instruments';
import { DEFAULT_FIB_LEVELS } from '../catalog';
import { CanvasMapper, ScreenPoint, applyLineStyle, hexToRgba } from '../math';

export function renderFibDrawing(
  ctx: CanvasRenderingContext2D,
  drawing: DrawingObject,
  pts: ScreenPoint[],
  mapper: CanvasMapper
) {
  if (pts.length < 2) return;
  const { style, tool } = drawing;
  const p0 = pts[0];
  const p1 = pts[1];
  const p2 = pts[2];
  const plotW = mapper.plotWidth ?? mapper.width;
  const plotH = mapper.plotHeight ?? mapper.height;

  const fibFontSize = Math.max(10, style.fontSize || 13);
  const fibWeight = style.bold ? '700' : '600';
  const fibItalic = style.italic ? 'italic ' : '';
  const fibFont = `${fibItalic}${fibWeight} ${fibFontSize}px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, "JetBrains Mono", sans-serif`;
  const strokeAlpha = style.showBorder === false ? 0 : (style.strokeOpacity ?? 1);
  const fillAlpha = style.showFill === false ? 0 : style.fillOpacity;

  ctx.save();

  if (tool === 'fib_retracement') {
    const levels = (style.fibLevels ?? DEFAULT_FIB_LEVELS).filter((l) => l.visible);
    const xLeft = style.extendLeft ? 0 : Math.min(p0.x, p1.x);
    const xRight = style.extendRight ? plotW : Math.max(p0.x, p1.x);
    const startPrice = style.reverseFib ? drawing.points[0].price : drawing.points[1].price;
    const endPrice = style.reverseFib ? drawing.points[1].price : drawing.points[0].price;
    const yStart = mapper.priceToY(startPrice) ?? p1.y;
    const yEnd = mapper.priceToY(endPrice) ?? p0.y;

    const levelY = (level: number) => {
      const price = startPrice + (endPrice - startPrice) * level;
      const mapped = mapper.priceToY(price);
      if (mapped != null && Number.isFinite(mapped)) return mapped;
      return yStart + (yEnd - yStart) * level;
    };

    // Optional reference diagonal trendline
    if (style.showFibTrendline !== false) {
      ctx.strokeStyle = 'rgba(120, 123, 134, 0.65)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }

    // Sort levels for banded fills
    const sorted = [...levels].sort((a, b) => a.level - b.level);
    ctx.setLineDash([]);

    const labelAlign = style.fibLabelAlign ?? 'left';
    const labelPos = style.fibLabelPosition ?? 'top';
    const labelX =
      labelAlign === 'right'
        ? Math.min(plotW - 6, xRight - 6)
        : labelAlign === 'center'
        ? (xLeft + xRight) / 2
        : Math.max(6, xLeft + 6);

    for (let i = 0; i < sorted.length; i++) {
      const lv = sorted[i];
      const y = levelY(lv.level);
      if (!Number.isFinite(y)) continue;
      const priceAtLv = startPrice + (endPrice - startPrice) * lv.level;

      if (i > 0 && fillAlpha > 0) {
        const prevY = levelY(sorted[i - 1].level);
        if (Number.isFinite(prevY)) {
          ctx.fillStyle = hexToRgba(lv.color, Math.min(0.4, fillAlpha));
          ctx.fillRect(xLeft, Math.min(prevY, y), Math.max(0, xRight - xLeft), Math.abs(y - prevY));
        }
      }

      if (strokeAlpha > 0 && style.lineWidth > 0) {
        ctx.strokeStyle = hexToRgba(lv.color, strokeAlpha);
        ctx.lineWidth = style.lineWidth;
        applyLineStyle(ctx, style.lineStyle);
        ctx.beginPath();
        ctx.moveTo(xLeft, y);
        ctx.lineTo(xRight, y);
        ctx.stroke();
      }

      ctx.setLineDash([]);
      ctx.fillStyle = lv.color;
      ctx.font = fibFont;
      ctx.textAlign = labelAlign;
      ctx.textBaseline =
        labelPos === 'bottom' ? 'top' : labelPos === 'middle' ? 'middle' : 'bottom';
      const lvText = style.fibPercentMode
        ? `${Number((lv.level * 100).toFixed(2))}%`
        : `${lv.level}`;
      const priceText =
        style.showPrices !== false ? ` (${formatPrice(priceAtLv, mapper.symbol, mapper.invertJpyUsd)})` : '';
      const labelY =
        labelPos === 'bottom' ? y + 4 : labelPos === 'middle' ? y : y - 4;
      ctx.fillText(`${lvText}${priceText}`, labelX, labelY);
    }
  } else if (tool === 'fib_extension' && drawing.points[0] && drawing.points[1]) {
    const anchorC = p2 ?? p1;
    const priceA = drawing.points[0].price;
    const priceB = drawing.points[1].price;
    const priceC = drawing.points[2]?.price ?? priceB;
    const move = priceB - priceA;
    const extLevels = [0, 0.382, 0.5, 0.618, 1, 1.272, 1.618, 2.618];

    if (style.showFibTrendline !== false) {
      ctx.strokeStyle = 'rgba(120,123,134,0.7)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.lineTo(anchorC.x, anchorC.y);
      ctx.stroke();
    }

    const xLeft = style.extendLeft ? 0 : anchorC.x;
    const xRight = style.extendRight ? plotW : Math.max(anchorC.x + 180, p1.x + 160);
    ctx.setLineDash([]);

    for (const lv of extLevels) {
      const targetPrice = priceC + move * lv;
      const y = mapper.priceToY(targetPrice);
      if (y == null || !Number.isFinite(y)) continue;
      if (strokeAlpha > 0 && style.lineWidth > 0) {
        ctx.strokeStyle = hexToRgba(lv === 1.618 || lv === 1 ? '#2962FF' : '#9598A1', strokeAlpha);
        ctx.lineWidth = style.lineWidth;
        applyLineStyle(ctx, style.lineStyle);
        ctx.beginPath();
        ctx.moveTo(xLeft, y);
        ctx.lineTo(xRight, y);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.fillStyle = '#DBDBDB';
      ctx.font = fibFont;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      const lvText = style.fibPercentMode ? `${Number((lv * 100).toFixed(2))}%` : `${lv}`;
      const priceText =
        style.showPrices !== false ? ` (${formatPrice(targetPrice, mapper.symbol, mapper.invertJpyUsd)})` : '';
      ctx.fillText(`${lvText}${priceText}`, Math.max(6, xLeft + 6), y - 4);
    }
  } else if (tool === 'fib_channel') {
    const offsetY = p2 ? p2.y - p0.y : -60;
    const ratios = [0, 0.382, 0.5, 0.618, 1, 1.618];
    const dx = p1.x - p0.x;
    const dyBase = p1.y - p0.y;
    const hasSlope = Math.abs(dx) > 0.001;
    const slope = hasSlope ? dyBase / dx : 0;
    for (const r of ratios) {
      const dy = offsetY * r;
      let ax = p0.x;
      let ay = p0.y + dy;
      let bx = p1.x;
      let by = p1.y + dy;
      if (hasSlope) {
        if (style.extendLeft) {
          const tx = dx >= 0 ? 0 : plotW;
          ay = p0.y + dy + (tx - p0.x) * slope;
          ax = tx;
        }
        if (style.extendRight) {
          const tx = dx >= 0 ? plotW : 0;
          by = p0.y + dy + (tx - p0.x) * slope;
          bx = tx;
        }
      }
      if (strokeAlpha > 0 && style.lineWidth > 0) {
        ctx.strokeStyle = hexToRgba(r === 0.618 ? '#2962FF' : style.strokeColor, strokeAlpha);
        ctx.lineWidth = style.lineWidth;
        applyLineStyle(ctx, style.lineStyle);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.fillStyle = '#DBDBDB';
      ctx.font = fibFont;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const rightPt = bx >= ax ? { x: bx, y: by } : { x: ax, y: ay };
      ctx.fillText(`${r}`, Math.min(plotW - 34, rightPt.x + 6), rightPt.y);
    }
  } else if (tool === 'fib_time_zone') {
    const dx = Math.max(6, Math.abs(p1.x - p0.x));
    const fibSeq = [0, 1, 2, 3, 5, 8, 13, 21, 34];
    for (const f of fibSeq) {
      const x = p0.x + f * dx;
      if (x > plotW) break;
      if (x < -10) continue;
      if (strokeAlpha > 0 && style.lineWidth > 0) {
        ctx.strokeStyle = hexToRgba(f === 0 || f === 1 ? '#2962FF' : '#9598A1', f === 0 || f === 1 ? strokeAlpha : strokeAlpha * 0.7);
        ctx.lineWidth = style.lineWidth;
        applyLineStyle(ctx, style.lineStyle);
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, plotH);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.fillStyle = '#DBDBDB';
      ctx.font = fibFont;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(String(f), x + 4, 20);
    }
  } else if (tool === 'fib_speed_fan') {
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    if (Math.hypot(dx, dy) >= 1 && strokeAlpha > 0 && style.lineWidth > 0) {
      const ratios = [0.25, 0.382, 0.5, 0.618, 0.75, 1];
      ctx.strokeStyle = hexToRgba('#9598A1', strokeAlpha * 0.4);
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.strokeRect(Math.min(p0.x, p1.x), Math.min(p0.y, p1.y), Math.abs(dx), Math.abs(dy));
      applyLineStyle(ctx, style.lineStyle);
      ctx.lineWidth = style.lineWidth;
      for (const r of ratios) {
        ctx.strokeStyle = hexToRgba(r === 0.618 ? '#2962FF' : '#089981', strokeAlpha);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p0.x + dx * 2, p0.y + dy * r * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p0.x + dx * r * 2, p0.y + dy * 2);
        ctx.stroke();
      }
    }
  } else if (tool === 'gann_box') {
    const x1 = Math.min(p0.x, p1.x);
    const y1 = Math.min(p0.y, p1.y);
    const w = Math.abs(p1.x - p0.x);
    const h = Math.abs(p1.y - p0.y);
    if (fillAlpha > 0) {
      ctx.fillStyle = hexToRgba(style.fillColor, fillAlpha);
      ctx.fillRect(x1, y1, w, h);
    }
    if (strokeAlpha > 0 && style.lineWidth > 0) {
      ctx.strokeStyle = hexToRgba(style.strokeColor, strokeAlpha);
      ctx.lineWidth = style.lineWidth;
      applyLineStyle(ctx, style.lineStyle);
      ctx.strokeRect(x1, y1, w, h);

      const grid = [0.25, 0.5, 0.75];
      ctx.setLineDash([3, 3]);
      for (const g of grid) {
        ctx.beginPath();
        ctx.moveTo(x1 + w * g, y1);
        ctx.lineTo(x1 + w * g, y1 + h);
        ctx.moveTo(x1, y1 + h * g);
        ctx.lineTo(x1 + w, y1 + h * g);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(x1, y1 + h);
      ctx.lineTo(x1 + w, y1);
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1 + w, y1 + h);
      ctx.stroke();
    }
  } else if (tool === 'gann_fan') {
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const angles = [
      { label: '1/8', m: 0.125 },
      { label: '1/4', m: 0.25 },
      { label: '1/2', m: 0.5 },
      { label: '1/1', m: 1 },
      { label: '2/1', m: 2 },
      { label: '4/1', m: 4 },
    ];
    for (const a of angles) {
      if (strokeAlpha > 0 && style.lineWidth > 0) {
        ctx.strokeStyle = hexToRgba(a.m === 1 ? '#2962FF' : '#9598A1', strokeAlpha);
        ctx.lineWidth = a.m === 1 ? Math.max(2, style.lineWidth) : style.lineWidth;
        applyLineStyle(ctx, style.lineStyle);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p0.x + dx * 3, p0.y + dy * a.m * 3);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.fillStyle = '#DBDBDB';
      ctx.font = fibFont;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(a.label, p0.x + dx * 1.15, p0.y + dy * a.m * 1.15);
    }
  } else if (tool === 'trend_fib_time') {
    const anchor = p2 ?? p1;
    const dx = Math.max(6, Math.abs(p1.x - p0.x));
    const ratios = [0, 0.382, 0.5, 0.618, 1, 1.382, 1.618, 2, 2.618];
    for (const r of ratios) {
      const x = anchor.x + r * dx;
      if (!Number.isFinite(x) || x < -10) continue;
      if (x > plotW + 10) break;
      if (strokeAlpha > 0 && style.lineWidth > 0) {
        const isKey = r === 0 || r === 1 || r === 1.618;
        ctx.strokeStyle = hexToRgba(isKey ? '#2962FF' : style.strokeColor || '#9598A1', isKey ? strokeAlpha : strokeAlpha * 0.72);
        ctx.lineWidth = style.lineWidth;
        applyLineStyle(ctx, style.lineStyle);
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, plotH);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.fillStyle = '#DBDBDB';
      ctx.font = fibFont;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      const lbl = style.fibPercentMode ? `${Number((r * 100).toFixed(1))}%` : `${r}`;
      ctx.fillText(lbl, x + 4, 20);
    }
  } else if (tool === 'fib_circles') {
    const baseR = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    if (Number.isFinite(baseR) && baseR >= 1) {
      const ratios = [0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618];
      const angle = Math.atan2(p1.y - p0.y, p1.x - p0.x);

      if (style.showFibTrendline !== false && strokeAlpha > 0) {
        ctx.strokeStyle = hexToRgba('#9598A1', strokeAlpha * 0.65);
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }

      for (const r of ratios) {
        const rad = baseR * r;
        if (!Number.isFinite(rad) || rad < 1 || rad > Math.hypot(plotW, plotH) * 4) continue;
        if (strokeAlpha > 0 && style.lineWidth > 0) {
          ctx.strokeStyle = hexToRgba(r === 0.618 || r === 1 ? '#2962FF' : style.strokeColor || '#9598A1', strokeAlpha * (r === 1 ? 1 : 0.75));
          ctx.lineWidth = style.lineWidth;
          applyLineStyle(ctx, style.lineStyle);
          ctx.beginPath();
          ctx.arc(p0.x, p0.y, rad, 0, Math.PI * 2);
          ctx.stroke();
        }
        const lx = p0.x + Math.cos(angle) * rad;
        const ly = p0.y + Math.sin(angle) * rad;
        if (lx > 4 && lx < plotW - 28 && ly > 10 && ly < plotH - 6) {
          ctx.setLineDash([]);
          ctx.fillStyle = '#DBDBDB';
          ctx.font = fibFont;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(style.fibPercentMode ? `${Number((r * 100).toFixed(1))}%` : `${r}`, lx + 4, ly - 8);
        }
      }
    }
  } else if (tool === 'fib_spiral') {
    const baseR = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    if (Number.isFinite(baseR) && baseR >= 2) {
      const phi = (1 + Math.sqrt(5)) / 2;
      const baseAngle = Math.atan2(p1.y - p0.y, p1.x - p0.x);

      if (strokeAlpha > 0) {
        ctx.strokeStyle = hexToRgba('#9598A1', strokeAlpha * 0.6);
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }

      if (strokeAlpha > 0 && style.lineWidth > 0) {
        const maxR = Math.hypot(plotW, plotH) * 2.2;
        ctx.strokeStyle = hexToRgba(style.strokeColor || '#2962FF', strokeAlpha);
        ctx.lineWidth = Math.max(1.2, style.lineWidth);
        applyLineStyle(ctx, style.lineStyle);
        ctx.beginPath();
        let started = false;
        const step = 0.05;
        for (let theta = -3 * Math.PI; theta <= 3 * Math.PI; theta += step) {
          const r = baseR * Math.pow(phi, (2 * theta) / Math.PI);
          if (!Number.isFinite(r)) continue;
          if (r > maxR) break;
          const x = p0.x + r * Math.cos(baseAngle + theta);
          const y = p0.y + r * Math.sin(baseAngle + theta);
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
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
  } else if (tool === 'fib_speed_arcs') {
    const baseR = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    if (Number.isFinite(baseR) && baseR >= 1) {
      const ratios = [0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618];
      const dirAngle = Math.atan2(p1.y - p0.y, p1.x - p0.x);

      if (style.showFibTrendline !== false && strokeAlpha > 0) {
        ctx.strokeStyle = hexToRgba('#9598A1', strokeAlpha * 0.65);
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }

      for (const r of ratios) {
        const rad = baseR * r;
        if (!Number.isFinite(rad) || rad < 1 || rad > Math.hypot(plotW, plotH) * 4) continue;
        if (strokeAlpha > 0 && style.lineWidth > 0) {
          ctx.strokeStyle = hexToRgba(r === 0.618 || r === 1 ? '#2962FF' : style.strokeColor || '#9598A1', strokeAlpha);
          ctx.lineWidth = style.lineWidth;
          applyLineStyle(ctx, style.lineStyle);
          ctx.beginPath();
          ctx.arc(p0.x, p0.y, rad, dirAngle - Math.PI / 2, dirAngle + Math.PI / 2);
          ctx.stroke();
        }
        const lx = p0.x + Math.cos(dirAngle) * rad;
        const ly = p0.y + Math.sin(dirAngle) * rad;
        if (lx > 4 && lx < plotW - 28 && ly > 10 && ly < plotH - 6) {
          ctx.setLineDash([]);
          ctx.fillStyle = '#DBDBDB';
          ctx.font = fibFont;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(style.fibPercentMode ? `${Number((r * 100).toFixed(1))}%` : `${r}`, lx + 4, ly - 8);
        }
      }
    }
  } else if (tool === 'fib_wedge') {
    const anchor2 = p2 ?? { x: p1.x, y: p0.y + (p0.y - p1.y) };
    const r1 = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const r2 = Math.hypot(anchor2.x - p0.x, anchor2.y - p0.y);
    const baseR = Math.max(r1, r2);
    if (Number.isFinite(baseR) && baseR >= 2) {
      const a1 = Math.atan2(p1.y - p0.y, p1.x - p0.x);
      let diff = Math.atan2(anchor2.y - p0.y, anchor2.x - p0.x) - a1;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const startA = diff >= 0 ? a1 : a1 + diff;
      const endA = diff >= 0 ? a1 + diff : a1;
      const midA = (startA + endA) / 2;

      if (fillAlpha > 0) {
        ctx.fillStyle = hexToRgba(style.fillColor || style.strokeColor, Math.min(0.25, fillAlpha));
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.arc(p0.x, p0.y, baseR, startA, endA);
        ctx.closePath();
        ctx.fill();
      }

      if (strokeAlpha > 0 && style.lineWidth > 0) {
        ctx.strokeStyle = hexToRgba(style.strokeColor, strokeAlpha);
        ctx.lineWidth = style.lineWidth;
        applyLineStyle(ctx, style.lineStyle);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p0.x + Math.cos(startA) * baseR, p0.y + Math.sin(startA) * baseR);
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p0.x + Math.cos(endA) * baseR, p0.y + Math.sin(endA) * baseR);
        ctx.stroke();
      }

      const ratios = [0.236, 0.382, 0.5, 0.618, 0.786, 1];
      for (const r of ratios) {
        const rad = baseR * r;
        if (strokeAlpha > 0 && style.lineWidth > 0) {
          ctx.strokeStyle = hexToRgba(r === 0.618 || r === 1 ? '#2962FF' : style.strokeColor, strokeAlpha * 0.85);
          ctx.lineWidth = style.lineWidth;
          applyLineStyle(ctx, style.lineStyle);
          ctx.beginPath();
          ctx.arc(p0.x, p0.y, rad, startA, endA);
          ctx.stroke();
        }
        const lx = p0.x + Math.cos(midA) * rad;
        const ly = p0.y + Math.sin(midA) * rad;
        if (Number.isFinite(lx) && Number.isFinite(ly)) {
          ctx.setLineDash([]);
          ctx.fillStyle = '#DBDBDB';
          ctx.font = fibFont;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(style.fibPercentMode ? `${Number((r * 100).toFixed(1))}%` : `${r}`, lx, ly - 8);
        }
      }
    }
  } else if (tool === 'pitchfan') {
    const anchor2 = p2 ?? { x: p1.x, y: p0.y + (p0.y - p1.y) };
    const ratios = [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1];
    const farScale = Math.max(plotW, plotH) * 2;

    if (strokeAlpha > 0) {
      ctx.strokeStyle = hexToRgba('#9598A1', strokeAlpha * 0.55);
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(anchor2.x, anchor2.y);
      ctx.stroke();
    }

    for (const r of ratios) {
      const tx = p1.x + (anchor2.x - p1.x) * r;
      const ty = p1.y + (anchor2.y - p1.y) * r;
      const dx = tx - p0.x;
      const dy = ty - p0.y;
      const len = Math.hypot(dx, dy);
      if (!Number.isFinite(len) || len < 1) continue;

      if (strokeAlpha > 0 && style.lineWidth > 0) {
        const isKey = r === 0.5 || r === 0 || r === 1;
        ctx.strokeStyle = hexToRgba(isKey ? '#2962FF' : style.strokeColor, isKey ? strokeAlpha : strokeAlpha * 0.78);
        ctx.lineWidth = style.lineWidth;
        applyLineStyle(ctx, style.lineStyle);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p0.x + (dx / len) * farScale, p0.y + (dy / len) * farScale);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.fillStyle = '#DBDBDB';
      ctx.font = fibFont;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(r), tx + 5, ty);
    }
  } else if (tool === 'gann_square_fixed' || tool === 'gann_square') {
    const rawDx = p1.x - p0.x;
    const rawDy = p1.y - p0.y;
    const w = tool === 'gann_square_fixed' ? Math.max(Math.abs(rawDx), Math.abs(rawDy)) : Math.abs(rawDx);
    const h = tool === 'gann_square_fixed' ? w : Math.abs(rawDy);
    const dirX = rawDx >= 0 ? 1 : -1;
    const dirY = rawDy >= 0 ? 1 : -1;
    const x1 = dirX >= 0 ? p0.x : p0.x - w;
    const y1 = dirY >= 0 ? p0.y : p0.y - h;

    if (Number.isFinite(w) && Number.isFinite(h) && w >= 1 && h >= 1) {
      if (fillAlpha > 0) {
        ctx.fillStyle = hexToRgba(style.fillColor || style.strokeColor, fillAlpha);
        ctx.fillRect(x1, y1, w, h);
      }

      if (strokeAlpha > 0 && style.lineWidth > 0) {
        ctx.strokeStyle = hexToRgba(style.strokeColor, strokeAlpha);
        ctx.lineWidth = style.lineWidth;
        applyLineStyle(ctx, style.lineStyle);
        ctx.strokeRect(x1, y1, w, h);

        const grid = [0.25, 0.382, 0.5, 0.618, 0.75];
        ctx.save();
        ctx.strokeStyle = hexToRgba(style.strokeColor, strokeAlpha * 0.55);
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        for (const g of grid) {
          ctx.beginPath();
          ctx.moveTo(x1 + w * g, y1);
          ctx.lineTo(x1 + w * g, y1 + h);
          ctx.moveTo(x1, y1 + h * g);
          ctx.lineTo(x1 + w, y1 + h * g);
          ctx.stroke();
        }
        ctx.restore();

        // Diagonals
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x1 + w, y1 + h);
        ctx.moveTo(x1, y1 + h);
        ctx.lineTo(x1 + w, y1);
        ctx.stroke();

        // Gann Square adds quarter-circle arcs anchored at p0 corner
        if (tool === 'gann_square') {
          const arcRatios = [0.25, 0.382, 0.5, 0.618, 0.75, 1];
          const maxR = Math.min(w, h);
          const startAngle = dirX >= 0 ? (dirY >= 0 ? 0 : -Math.PI / 2) : dirY >= 0 ? Math.PI / 2 : Math.PI;
          const endAngle = startAngle + Math.PI / 2;
          ctx.save();
          ctx.strokeStyle = hexToRgba('#2962FF', strokeAlpha * 0.8);
          ctx.lineWidth = 1;
          for (const ar of arcRatios) {
            ctx.beginPath();
            ctx.arc(p0.x, p0.y, maxR * ar, startAngle, endAngle);
            ctx.stroke();
          }
          ctx.restore();
        }
      }
    }
  }

  ctx.restore();
}
