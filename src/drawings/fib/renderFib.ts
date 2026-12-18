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
      const y = yStart + (yEnd - yStart) * lv.level;
      const priceAtLv = startPrice + (endPrice - startPrice) * lv.level;

      if (i > 0 && fillAlpha > 0) {
        const prevY = yStart + (yEnd - yStart) * sorted[i - 1].level;
        ctx.fillStyle = hexToRgba(lv.color, Math.min(0.4, fillAlpha));
        ctx.fillRect(xLeft, Math.min(prevY, y), Math.max(0, xRight - xLeft), Math.abs(y - prevY));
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
  } else if (tool === 'fib_extension') {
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
      if (y == null) continue;
      if (strokeAlpha > 0 && style.lineWidth > 0) {
        ctx.strokeStyle = hexToRgba(lv === 1.618 || lv === 1 ? '#2962FF' : '#787B86', strokeAlpha);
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
    for (const r of ratios) {
      const dy = offsetY * r;
      ctx.strokeStyle = hexToRgba(r === 0.618 ? '#2962FF' : style.strokeColor, strokeAlpha);
      ctx.lineWidth = style.lineWidth;
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y + dy);
      ctx.lineTo(p1.x, p1.y + dy);
      ctx.stroke();
      ctx.fillStyle = '#DBDBDB';
      ctx.font = fibFont;
      ctx.textBaseline = 'middle';
      ctx.fillText(`${r}`, p1.x + 6, p1.y + dy);
    }
  } else if (tool === 'fib_time_zone') {
    const dx = Math.max(6, Math.abs(p1.x - p0.x));
    const fibSeq = [0, 1, 2, 3, 5, 8, 13, 21, 34];
    for (const f of fibSeq) {
      const x = p0.x + f * dx;
      if (x > plotW) break;
      ctx.strokeStyle = f === 0 || f === 1 ? '#2962FF' : 'rgba(120, 123, 134, 0.7)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, plotH);
      ctx.stroke();
      ctx.fillStyle = '#DBDBDB';
      ctx.font = fibFont;
      ctx.fillText(String(f), x + 4, 20);
    }
  } else if (tool === 'fib_speed_fan') {
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const ratios = [0.25, 0.382, 0.5, 0.618, 0.75, 1];
    ctx.strokeStyle = 'rgba(120, 123, 134, 0.4)';
    ctx.strokeRect(Math.min(p0.x, p1.x), Math.min(p0.y, p1.y), Math.abs(dx), Math.abs(dy));
    for (const r of ratios) {
      ctx.strokeStyle = r === 0.618 ? '#2962FF' : '#089981';
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p0.x + dx * 2, p0.y + dy * r * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p0.x + dx * r * 2, p0.y + dy * 2);
      ctx.stroke();
    }
  } else if (tool === 'gann_box') {
    const x1 = Math.min(p0.x, p1.x);
    const y1 = Math.min(p0.y, p1.y);
    const w = Math.abs(p1.x - p0.x);
    const h = Math.abs(p1.y - p0.y);
    ctx.fillStyle = hexToRgba(style.fillColor, 0.08);
    ctx.fillRect(x1, y1, w, h);
    ctx.strokeStyle = style.strokeColor;
    ctx.lineWidth = style.lineWidth;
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
      ctx.strokeStyle = a.m === 1 ? '#2962FF' : '#787B86';
      ctx.lineWidth = a.m === 1 ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p0.x + dx * 3, p0.y + dy * a.m * 3);
      ctx.stroke();
      ctx.fillStyle = '#DBDBDB';
      ctx.font = fibFont;
      ctx.fillText(a.label, p0.x + dx * 1.15, p0.y + dy * a.m * 1.15);
    }
  }

  ctx.restore();
}
