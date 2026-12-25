import { DrawingObject } from '../../data/types';
import { INSTRUMENTS, formatPrice, getUsdPerPriceUnitPerLot, priceToPips } from '../../data/instruments';
import {
  CanvasMapper,
  ScreenPoint,
  applyLineStyle,
  computeAnchoredVWAP,
  computeFRVP,
  hexToRgba,
} from '../math';

function formatElapsed(sec: number): string {
  if (!Number.isFinite(sec)) return '0m';
  const abs = Math.abs(sec);
  const days = Math.floor(abs / 86400);
  const hours = Math.floor((abs % 86400) / 3600);
  const mins = Math.floor((abs % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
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

export function renderForecastingDrawing(
  ctx: CanvasRenderingContext2D,
  drawing: DrawingObject,
  pts: ScreenPoint[],
  mapper: CanvasMapper
) {
  if (pts.length === 0) return;
  const { tool, style } = drawing;
  const p0 = pts[0];
  const p1 = pts[1];
  const plotW = mapper.plotWidth ?? mapper.width;
  const plotH = mapper.plotHeight ?? mapper.height;
  const strokeAlpha = style.showBorder === false ? 0 : (style.strokeOpacity ?? 1);
  const fillAlpha = style.showFill === false ? 0 : style.fillOpacity;

  ctx.save();
  ctx.textBaseline = 'alphabetic';

  if ((tool === 'long_position' || tool === 'short_position') && drawing.points[0]) {
    const isLong = tool === 'long_position';
    const entryPrice = drawing.points[0].price;
    if (!Number.isFinite(entryPrice)) {
      ctx.restore();
      return;
    }
    const stopPrice =
      drawing.positionMeta?.stopPrice ?? (isLong ? entryPrice * 0.996 : entryPrice * 1.004);
    const targetPrice =
      drawing.positionMeta?.targetPrice ?? (isLong ? entryPrice * 1.008 : entryPrice * 0.992);
    const riskPercent =
      Number.isFinite(drawing.positionMeta?.riskPercent) && (drawing.positionMeta?.riskPercent ?? 0) > 0
        ? drawing.positionMeta!.riskPercent
        : 1;
    const accountSize =
      Number.isFinite(drawing.positionMeta?.accountSize) && (drawing.positionMeta?.accountSize ?? 0) > 0
        ? drawing.positionMeta!.accountSize
        : 100000;

    const x1 = p0.x;
    const x2 = p1 ? Math.max(p0.x + 48, p1.x) : p0.x + 140;
    const boxW = x2 - x1;
    const yEntry = p0.y;
    const rawYStop = mapper.priceToY(stopPrice);
    const rawYTarget = mapper.priceToY(targetPrice);
    const yStop = rawYStop != null && Number.isFinite(rawYStop) ? rawYStop : yEntry + (isLong ? 45 : -45);
    const yTarget = rawYTarget != null && Number.isFinite(rawYTarget) ? rawYTarget : yEntry + (isLong ? -90 : 90);

    // Target (Profit) Zone
    const targetTop = Math.min(yEntry, yTarget);
    const targetH = Math.abs(yTarget - yEntry);
    ctx.fillStyle = 'rgba(38, 166, 154, 0.22)';
    ctx.fillRect(x1, targetTop, boxW, targetH);
    ctx.strokeStyle = 'rgba(38, 166, 154, 0.85)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x1, targetTop, boxW, targetH);

    // Stop (Risk) Zone
    const stopTop = Math.min(yEntry, yStop);
    const stopH = Math.abs(yStop - yEntry);
    ctx.fillStyle = 'rgba(239, 83, 80, 0.22)';
    ctx.fillRect(x1, stopTop, boxW, stopH);
    ctx.strokeStyle = 'rgba(239, 83, 80, 0.85)';
    ctx.strokeRect(x1, stopTop, boxW, stopH);

    // Entry midline
    ctx.strokeStyle = '#DBDBDB';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x1, yEntry);
    ctx.lineTo(x2, yEntry);
    ctx.stroke();

    const riskDist = Math.abs(entryPrice - stopPrice);
    const rewardDist = Math.abs(targetPrice - entryPrice);
    const rr = riskDist > 0 ? rewardDist / riskDist : 0;
    const stopPips = Math.abs(priceToPips(riskDist, mapper.symbol));
    const targetPips = Math.abs(priceToPips(rewardDist, mapper.symbol));
    const absEntry = Math.max(1e-9, Math.abs(entryPrice));
    const stopPct = (riskDist / absEntry) * 100;
    const targetPct = (rewardDist / absEntry) * 100;

    // TradingView-style Qty & Risk/Reward USD calculation
    const spec = INSTRUMENTS[mapper.symbol] ?? { minLot: 0.01, lotStep: 0.01 };
    const riskUsd = accountSize * (riskPercent / 100);
    const usdPerUnit = getUsdPerPriceUnitPerLot(mapper.symbol, entryPrice);
    const rawLots = riskDist > 0 && usdPerUnit > 0 ? riskUsd / (riskDist * usdPerUnit) : 0;
    const safeLotStep = spec.lotStep > 0 ? spec.lotStep : 0.01;
    const lots =
      Number.isFinite(rawLots) && rawLots > 0
        ? Math.max(spec.minLot, Math.floor(rawLots / safeLotStep) * safeLotStep)
        : 0;
    const rewardUsd = Number.isFinite(riskUsd * rr) ? riskUsd * rr : 0;

    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    // Target badge (clamped neatly inside plot area, honoring actual screen orientation for invertScale)
    const tpText = `Target: ${formatPrice(targetPrice, mapper.symbol, mapper.invertJpyUsd)} (+${targetPips.toFixed(1)}p · +${targetPct.toFixed(2)}%) · +$${rewardUsd.toFixed(0)}`;
    const tpW = ctx.measureText(tpText).width + 12;
    const tpX = Math.max(4, Math.min(plotW - tpW - 4, x1));
    const tpY = yTarget < yEntry ? Math.max(4, yTarget - 19) : Math.min(plotH - 20, yTarget + 2);
    ctx.fillStyle = '#089981';
    drawRoundedRectPath(ctx, tpX, tpY, tpW, 17, 3);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(tpText, tpX + 6, tpY + 9);

    // Center TradingView R:R + Qty + Risk Banner
    const rrText = `${isLong ? 'LONG' : 'SHORT'} · R:R ${rr.toFixed(2)} · Qty ${lots.toFixed(2)} (${riskPercent}%)`;
    const rrW = ctx.measureText(rrText).width + 14;
    const rrX = Math.max(4, Math.min(plotW - rrW - 4, x1 + Math.max(6, (boxW - rrW) / 2)));
    const rrY = Math.max(4, Math.min(plotH - 22, yEntry - 9.5));
    ctx.fillStyle = 'rgba(30, 34, 45, 0.96)';
    drawRoundedRectPath(ctx, rrX, rrY, rrW, 19, 3);
    ctx.fill();
    ctx.strokeStyle = '#4A4A4A';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#F2F2F2';
    ctx.fillText(rrText, rrX + 7, rrY + 10);

    // Stop badge
    const slText = `Stop: ${formatPrice(stopPrice, mapper.symbol, mapper.invertJpyUsd)} (-${stopPips.toFixed(1)}p · -${stopPct.toFixed(2)}%) · -$${riskUsd.toFixed(0)}`;
    const slW = ctx.measureText(slText).width + 12;
    const slX = Math.max(4, Math.min(plotW - slW - 4, x1));
    const slY = yStop < yEntry ? Math.max(4, yStop - 19) : Math.min(plotH - 20, yStop + 2);
    ctx.fillStyle = '#F23645';
    drawRoundedRectPath(ctx, slX, slY, slW, 17, 3);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(slText, slX + 6, slY + 9);
  } else if (tool === 'anchored_vwap' && drawing.points[0]) {
    const anchorTime = drawing.points[0].time;
    const series = computeAnchoredVWAP(mapper.candles, anchorTime);
    if (series.length > 0) {
      if (strokeAlpha > 0 && style.lineWidth > 0) {
        ctx.strokeStyle = hexToRgba(style.strokeColor || '#FBC02D', strokeAlpha);
        ctx.lineWidth = Math.max(1.5, style.lineWidth);
        applyLineStyle(ctx, style.lineStyle);
        ctx.beginPath();
        let started = false;
        for (const pt of series) {
          const x = mapper.timeToX(pt.time);
          const y = mapper.priceToY(pt.value);
          if (x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y)) continue;
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
      }

      // Anchor pin
      ctx.setLineDash([]);
      ctx.fillStyle = hexToRgba(style.strokeColor || '#FBC02D', Math.max(0.4, strokeAlpha));
      ctx.beginPath();
      ctx.arc(p0.x, p0.y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillText('AVWAP', p0.x + 6, p0.y - 6);
    }
  } else if (tool === 'frvp' && p1 && drawing.points[0] && drawing.points[1]) {
    const t0 = drawing.points[0].time;
    const t1 = drawing.points[1].time;
    const profile = computeFRVP(mapper.candles, t0, t1, 28);
    const xLeft = Math.min(p0.x, p1.x);
    const xRight = Math.max(p0.x, p1.x);
    const boxW = Math.max(24, xRight - xLeft);

    // Vertical boundary guides
    ctx.strokeStyle = 'rgba(120, 123, 134, 0.4)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(xLeft, 0);
    ctx.lineTo(xLeft, plotH);
    ctx.moveTo(xRight, 0);
    ctx.lineTo(xRight, plotH);
    ctx.stroke();
    ctx.setLineDash([]);

    if (profile && profile.maxBinVol > 0) {
      const maxBarW = Math.min(boxW * 0.72, 180);
      for (const bin of profile.bins) {
        const yTop = mapper.priceToY(bin.priceHigh);
        const yBot = mapper.priceToY(bin.priceLow);
        if (yTop == null || yBot == null || !Number.isFinite(yTop) || !Number.isFinite(yBot)) continue;
        const yMin = Math.min(yTop, yBot);
        const barH = Math.max(1.5, Math.abs(yBot - yTop) - 1);
        if (yMin + barH < 0 || yMin > plotH) continue;
        const inVA = bin.priceMid >= profile.valPrice && bin.priceMid <= profile.vahPrice;

        const buyW = (bin.buyVol / profile.maxBinVol) * maxBarW;
        const sellW = (bin.sellVol / profile.maxBinVol) * maxBarW;

        ctx.fillStyle = inVA ? 'rgba(38, 166, 154, 0.62)' : 'rgba(38, 166, 154, 0.25)';
        ctx.fillRect(xLeft, yMin, buyW, barH);
        ctx.fillStyle = inVA ? 'rgba(239, 83, 80, 0.62)' : 'rgba(239, 83, 80, 0.25)';
        ctx.fillRect(xLeft + buyW, yMin, sellW, barH);
      }

      const drawLevel = (price: number, color: string, tag: string, dashed = false) => {
        const y = mapper.priceToY(price);
        if (y == null || !Number.isFinite(y)) return;
        const endX = style.extendRight ? plotW : xRight;
        ctx.strokeStyle = color;
        ctx.lineWidth = tag === 'POC' ? 2 : 1;
        ctx.setLineDash(dashed ? [4, 3] : []);
        ctx.beginPath();
        ctx.moveTo(xLeft, y);
        ctx.lineTo(endX, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = color;
        ctx.font = '600 10px "JetBrains Mono", monospace';
        const lbl = `${tag} ${formatPrice(price, mapper.symbol, mapper.invertJpyUsd)}`;
        const lblW = ctx.measureText(lbl).width;
        const lx = style.extendRight
          ? plotW - lblW - 6
          : Math.max(4, Math.min(plotW - lblW - 6, xRight + 4));
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(lbl, lx, Math.max(12, y - 2));
      };

      drawLevel(profile.pocPrice, '#F23645', 'POC', false);
      drawLevel(profile.vahPrice, '#2962FF', 'VAH', true);
      drawLevel(profile.valPrice, '#2962FF', 'VAL', true);
    }
  } else if (
    (tool === 'price_range' || tool === 'date_range' || tool === 'date_price_range' || tool === 'measure') &&
    p1 &&
    drawing.points[0] &&
    drawing.points[1]
  ) {
    const x1 = Math.min(p0.x, p1.x);
    const y1 = Math.min(p0.y, p1.y);
    const w = Math.abs(p1.x - p0.x);
    const h = Math.abs(p1.y - p0.y);
    const basePrice = drawing.points[0].price;
    const dp = drawing.points[1].price - basePrice;
    const isBull = dp >= 0;
    const color = tool === 'measure' ? (isBull ? '#2962FF' : '#F23645') : style.strokeColor;
    const boxFillAlpha = tool === 'measure' ? 0.16 : fillAlpha;
    const boxStrokeAlpha = tool === 'measure' ? 0.85 : strokeAlpha;

    if (boxFillAlpha > 0) {
      ctx.fillStyle = hexToRgba(tool === 'measure' ? color : style.fillColor, boxFillAlpha);
      ctx.fillRect(x1, y1, w, h);
    }
    if (boxStrokeAlpha > 0 && (tool === 'measure' || style.lineWidth > 0)) {
      ctx.strokeStyle = hexToRgba(color, boxStrokeAlpha);
      ctx.lineWidth = tool === 'measure' ? 1 : style.lineWidth;
      if (tool !== 'measure') applyLineStyle(ctx, style.lineStyle);
      ctx.strokeRect(x1, y1, w, h);
    }

    // Center crosshair arrows (TradingView Measure style)
    ctx.setLineDash([]);
    if (w > 6 && h > 6) {
      ctx.strokeStyle = hexToRgba(color, Math.max(0.5, boxStrokeAlpha));
      ctx.lineWidth = 1;
      const midX = x1 + w / 2;
      const midY = y1 + h / 2;
      ctx.beginPath();
      ctx.moveTo(x1, midY);
      ctx.lineTo(x1 + w, midY);
      ctx.moveTo(midX, y1);
      ctx.lineTo(midX, y1 + h);
      // Directional arrowheads on the target side
      const tipX = p1.x >= p0.x ? x1 + w : x1;
      const dirX = p1.x >= p0.x ? -1 : 1;
      ctx.moveTo(tipX, midY);
      ctx.lineTo(tipX + dirX * 6, midY - 4);
      ctx.moveTo(tipX, midY);
      ctx.lineTo(tipX + dirX * 6, midY + 4);

      const tipY = p1.y >= p0.y ? y1 + h : y1;
      const dirY = p1.y >= p0.y ? -1 : 1;
      ctx.moveTo(midX, tipY);
      ctx.lineTo(midX - 4, tipY + dirY * 6);
      ctx.moveTo(midX, tipY);
      ctx.lineTo(midX + 4, tipY + dirY * 6);
      ctx.stroke();
    }

    const pips = priceToPips(dp, mapper.symbol);
    const pct = Math.abs(basePrice) > 1e-9 ? (dp / Math.abs(basePrice)) * 100 : 0;
    const dt = Math.abs(drawing.points[1].time - drawing.points[0].time);
    const tMin = Math.min(drawing.points[0].time, drawing.points[1].time);
    const tMax = Math.max(drawing.points[0].time, drawing.points[1].time);
    const barCount = Math.max(0, mapper.candles.filter((c) => c.time >= tMin && c.time <= tMax).length - 1);

    const line1 =
      tool === 'date_range'
        ? `${barCount} bars · ${formatElapsed(dt)}`
        : `${dp >= 0 ? '+' : ''}${formatPrice(dp, mapper.symbol, mapper.invertJpyUsd)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%) · ${pips >= 0 ? '+' : ''}${pips.toFixed(1)}p`;
    const line2 =
      tool === 'price_range' || tool === 'date_range' ? '' : `${barCount} bars · ${formatElapsed(dt)}`;

    ctx.font = '600 10.5px "JetBrains Mono", monospace';
    const tw = Math.max(ctx.measureText(line1).width, ctx.measureText(line2).width) + 18;
    const bh = line2 ? 36 : 22;
    const bx = Math.min(plotW - tw - 8, Math.max(8, x1 + w / 2 - tw / 2));
    const by = y1 + h + 8 > plotH - bh ? Math.max(8, y1 - bh - 8) : y1 + h + 8;

    ctx.fillStyle = color;
    drawRoundedRectPath(ctx, bx, by, tw, bh, 4);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(line1, bx + tw / 2, line2 ? by + 11.5 : by + bh / 2 + 0.5);
    if (line2) ctx.fillText(line2, bx + tw / 2, by + 25.5);
  } else if ((tool === 'bars_pattern' || tool === 'ghost_feed') && p1 && drawing.points[0] && drawing.points[1]) {
    const tMin = Math.min(drawing.points[0].time, drawing.points[1].time);
    const tMax = Math.max(drawing.points[0].time, drawing.points[1].time);
    const slice = mapper.candles.filter((c) => c.time >= tMin && c.time <= tMax);

    ctx.strokeStyle = hexToRgba(style.strokeColor, Math.max(0.2, strokeAlpha * 0.7));
    ctx.lineWidth = Math.max(1, style.lineWidth);
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(
      Math.min(p0.x, p1.x),
      Math.min(p0.y, p1.y),
      Math.abs(p1.x - p0.x),
      Math.abs(p1.y - p0.y)
    );
    ctx.setLineDash([]);

    if (slice.length > 1) {
      const originPrice = slice[0].close;
      const targetPrice = drawing.points[1].price;
      const scaleX = Math.max(2, Math.abs(p1.x - p0.x) / slice.length);
      const startX = Math.max(p0.x, p1.x) + 6;

      for (let i = 0; i < slice.length; i++) {
        const x = startX + i * scaleX;
        if (x > plotW + 20) break;
        if (x < -20) continue;
        const c = slice[i];
        const offsetO = targetPrice + (c.open - originPrice);
        const offsetH = targetPrice + (c.high - originPrice);
        const offsetL = targetPrice + (c.low - originPrice);
        const offsetC = targetPrice + (c.close - originPrice);
        const yO = mapper.priceToY(offsetO);
        const yH = mapper.priceToY(offsetH);
        const yL = mapper.priceToY(offsetL);
        const yC = mapper.priceToY(offsetC);
        if (yO == null || yH == null || yL == null || yC == null) continue;

        const bull = c.close >= c.open;
        const col =
          tool === 'ghost_feed'
            ? bull
              ? 'rgba(38,166,154,0.45)'
              : 'rgba(239,83,80,0.45)'
            : hexToRgba(style.strokeColor, 0.75);
        ctx.strokeStyle = col;
        ctx.fillStyle = col;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, yH);
        ctx.lineTo(x, yL);
        ctx.stroke();
        ctx.fillRect(
          x - Math.max(1.2, scaleX * 0.35),
          Math.min(yO, yC),
          Math.max(2.4, scaleX * 0.7),
          Math.max(1.5, Math.abs(yC - yO))
        );
      }
    }
  } else if (tool === 'forecast' && p1 && drawing.points[0] && drawing.points[1]) {
    const startPrice = drawing.points[0].price;
    const targetPrice = drawing.points[1].price;
    const dp = targetPrice - startPrice;
    const isBull = dp >= 0;
    const accent = isBull ? '#089981' : '#F23645';

    // Shaded target zone between p0 and p1
    const zx = Math.min(p0.x, p1.x);
    const zy = Math.min(p0.y, p1.y);
    const zw = Math.max(2, Math.abs(p1.x - p0.x));
    const zh = Math.max(2, Math.abs(p1.y - p0.y));
    if (style.showFill !== false) {
      ctx.fillStyle = hexToRgba(accent, Math.max(0.1, Math.min(0.28, fillAlpha || 0.14)));
      ctx.fillRect(zx, zy, zw, zh);
    }

    // Forecast line from p0 to p1
    if (strokeAlpha > 0 && style.lineWidth > 0) {
      ctx.strokeStyle = hexToRgba(style.strokeColor || accent, strokeAlpha);
      ctx.lineWidth = Math.max(1.5, style.lineWidth);
      applyLineStyle(ctx, style.lineStyle);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }

    // Determine whether subsequent candles reached target
    const t0 = drawing.points[0].time;
    const t1 = drawing.points[1].time;
    const hitTarget = mapper.candles.some(
      (c) =>
        c.time > t0 &&
        c.time <= t1 &&
        (isBull ? c.high >= targetPrice : c.low <= targetPrice)
    );
    const pct = Math.abs(startPrice) > 1e-9 ? (dp / Math.abs(startPrice)) * 100 : 0;
    const pips = priceToPips(dp, mapper.symbol);
    const status = hitTarget ? 'Success' : 'In Progress';
    const label = `${formatPrice(targetPrice, mapper.symbol, mapper.invertJpyUsd)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}% · ${pips >= 0 ? '+' : ''}${pips.toFixed(1)}p) · ${status}`;

    ctx.save();
    ctx.setLineDash([]);
    ctx.font = '600 10px "JetBrains Mono", monospace';
    const tw = ctx.measureText(label).width + 14;
    const bx = Math.max(4, Math.min(plotW - tw - 4, p1.x + 6 > plotW - tw - 4 ? p1.x - tw - 6 : p1.x + 6));
    const by = Math.max(4, Math.min(plotH - 22, p1.y - 9.5));
    ctx.fillStyle = hitTarget ? '#089981' : 'rgba(30, 34, 45, 0.95)';
    drawRoundedRectPath(ctx, bx, by, tw, 19, 3);
    ctx.fill();
    ctx.strokeStyle = hitTarget ? '#089981' : accent;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, bx + 7, by + 10);
    ctx.restore();
  } else if (tool === 'projection' && p1) {
    const p2 = pts[2] ?? { x: p1.x + (p1.x - p0.x), y: p0.y };
    const r = Math.max(
      Math.hypot(p1.x - p0.x, p1.y - p0.y),
      Math.hypot(p2.x - p0.x, p2.y - p0.y)
    );
    if (Number.isFinite(r) && r >= 2) {
      const a1 = Math.atan2(p1.y - p0.y, p1.x - p0.x);
      let diff = Math.atan2(p2.y - p0.y, p2.x - p0.x) - a1;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const startA = diff >= 0 ? a1 : a1 + diff;
      const endA = diff >= 0 ? a1 + diff : a1;
      const midA = (startA + endA) / 2;

      if (fillAlpha > 0) {
        ctx.fillStyle = hexToRgba(style.fillColor || style.strokeColor, Math.min(0.26, fillAlpha));
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.arc(p0.x, p0.y, r, startA, endA);
        ctx.closePath();
        ctx.fill();
      }
      if (strokeAlpha > 0 && style.lineWidth > 0) {
        ctx.strokeStyle = hexToRgba(style.strokeColor, strokeAlpha);
        ctx.lineWidth = style.lineWidth;
        applyLineStyle(ctx, style.lineStyle);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.arc(p0.x, p0.y, r, startA, endA);
        ctx.closePath();
        ctx.stroke();

        // Dashed symmetry midline
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = hexToRgba(style.strokeColor, strokeAlpha * 0.7);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p0.x + Math.cos(midA) * r, p0.y + Math.sin(midA) * r);
        ctx.stroke();
        ctx.restore();
      }
    }
  } else if (tool === 'anchored_volume_profile' && drawing.points[0]) {
    const anchorTime = drawing.points[0].time;
    const lastCandleTime = mapper.candles[mapper.candles.length - 1]?.time ?? anchorTime;
    const profile = computeFRVP(mapper.candles, anchorTime, lastCandleTime, 28);
    const xLeft = p0.x;
    const boxW = Math.max(40, plotW - xLeft);

    // Vertical anchor guide line
    ctx.strokeStyle = hexToRgba(style.strokeColor || '#2962FF', 0.45);
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(xLeft, 0);
    ctx.lineTo(xLeft, plotH);
    ctx.stroke();
    ctx.setLineDash([]);

    if (profile && profile.maxBinVol > 0) {
      const maxBarW = Math.min(boxW * 0.36, 180);
      for (const bin of profile.bins) {
        const yTop = mapper.priceToY(bin.priceHigh);
        const yBot = mapper.priceToY(bin.priceLow);
        if (yTop == null || yBot == null || !Number.isFinite(yTop) || !Number.isFinite(yBot)) continue;
        const yMin = Math.min(yTop, yBot);
        const barH = Math.max(1.5, Math.abs(yBot - yTop) - 1);
        if (yMin + barH < 0 || yMin > plotH) continue;
        const inVA = bin.priceMid >= profile.valPrice && bin.priceMid <= profile.vahPrice;

        const buyW = (bin.buyVol / profile.maxBinVol) * maxBarW;
        const sellW = (bin.sellVol / profile.maxBinVol) * maxBarW;

        ctx.fillStyle = inVA ? 'rgba(38, 166, 154, 0.62)' : 'rgba(38, 166, 154, 0.25)';
        ctx.fillRect(xLeft, yMin, buyW, barH);
        ctx.fillStyle = inVA ? 'rgba(239, 83, 80, 0.62)' : 'rgba(239, 83, 80, 0.25)';
        ctx.fillRect(xLeft + buyW, yMin, sellW, barH);
      }

      const drawLevel = (price: number, color: string, tag: string, dashed = false) => {
        const y = mapper.priceToY(price);
        if (y == null || !Number.isFinite(y)) return;
        ctx.strokeStyle = color;
        ctx.lineWidth = tag === 'POC' ? 2 : 1;
        ctx.setLineDash(dashed ? [4, 3] : []);
        ctx.beginPath();
        ctx.moveTo(xLeft, y);
        ctx.lineTo(plotW, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = color;
        ctx.font = '600 10px "JetBrains Mono", monospace';
        const lbl = `${tag} ${formatPrice(price, mapper.symbol, mapper.invertJpyUsd)}`;
        const lblW = ctx.measureText(lbl).width;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(lbl, Math.max(4, plotW - lblW - 6), Math.max(12, y - 2));
      };

      drawLevel(profile.pocPrice, '#F23645', 'POC', false);
      drawLevel(profile.vahPrice, '#2962FF', 'VAH', true);
      drawLevel(profile.valPrice, '#2962FF', 'VAL', true);
    }

    // Anchor pin
    ctx.setLineDash([]);
    ctx.fillStyle = hexToRgba(style.strokeColor || '#2962FF', Math.max(0.5, strokeAlpha));
    ctx.beginPath();
    ctx.arc(p0.x, p0.y, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('AVP', p0.x + 6, p0.y - 6);
  }

  ctx.restore();
}
