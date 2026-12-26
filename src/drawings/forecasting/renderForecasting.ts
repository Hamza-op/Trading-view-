import { DrawingObject } from '../../data/types';
import { INSTRUMENTS, formatPrice, getUsdPerPriceUnitPerLot, priceToPips } from '../../data/instruments';
import {
  CanvasMapper,
  ScreenPoint,
  applyLineStyle,
  buildProjectionSectorGeometry,
  computeAnchoredVWAP,
  computeFRVP,
  hexToRgba,
} from '../math';

const UI_FONT = '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif';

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
  mapper: CanvasMapper,
  isActive = false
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

    // Exact timestamp-locked width (no 48px distortion on HTF / zoom-out!)
    const x1 = p0.x;
    const x2 = p1 ? Math.max(p0.x + 6, p1.x) : p0.x + 120;
    const boxW = x2 - x1;
    const yEntry = p0.y;
    const rawYStop = mapper.priceToY(stopPrice);
    const rawYTarget = mapper.priceToY(targetPrice);
    const yStop = rawYStop != null && Number.isFinite(rawYStop) ? rawYStop : yEntry + (isLong ? 45 : -45);
    const yTarget = rawYTarget != null && Number.isFinite(rawYTarget) ? rawYTarget : yEntry + (isLong ? -90 : 90);

    // Respect user fill/border opacity with crisp institutional defaults
    const zoneFillA = style.showFill === false ? 0 : Math.max(0.08, Math.min(0.45, fillAlpha || 0.18));
    const zoneStrokeA = style.showBorder === false ? 0 : Math.min(0.95, (isActive ? 0.85 : 0.62) * strokeAlpha);

    // Target (Profit) Zone
    const targetTop = Math.min(yEntry, yTarget);
    const targetH = Math.abs(yTarget - yEntry);
    if (zoneFillA > 0) {
      ctx.fillStyle = `rgba(8, 153, 129, ${zoneFillA.toFixed(3)})`;
      ctx.fillRect(x1, targetTop, boxW, targetH);
    }
    if (zoneStrokeA > 0) {
      ctx.strokeStyle = `rgba(8, 153, 129, ${zoneStrokeA.toFixed(3)})`;
      ctx.lineWidth = isActive ? 1.15 : 0.95;
      ctx.strokeRect(x1, targetTop, boxW, targetH);
    }

    // Stop (Risk) Zone
    const stopTop = Math.min(yEntry, yStop);
    const stopH = Math.abs(yStop - yEntry);
    if (zoneFillA > 0) {
      ctx.fillStyle = `rgba(242, 54, 69, ${zoneFillA.toFixed(3)})`;
      ctx.fillRect(x1, stopTop, boxW, stopH);
    }
    if (zoneStrokeA > 0) {
      ctx.strokeStyle = `rgba(242, 54, 69, ${zoneStrokeA.toFixed(3)})`;
      ctx.lineWidth = isActive ? 1.15 : 0.95;
      ctx.strokeRect(x1, stopTop, boxW, stopH);
    }

    // Entry midline
    ctx.strokeStyle = isActive ? '#E2E4EA' : 'rgba(226, 228, 234, 0.72)';
    ctx.lineWidth = isActive ? 1.4 : 1.1;
    ctx.beginPath();
    ctx.moveTo(x1, yEntry);
    ctx.lineTo(x2, yEntry);
    ctx.stroke();

    // Evaluate live / historical outcome within [t0, t1] (zero lookahead: strictly uses visible mapper.candles)
    const t0 = drawing.points[0].time;
    const t1 = drawing.points[1]?.time ?? t0;
    const tStart = Math.min(t0, t1);
    const tEnd = Math.max(t0, t1);
    let outcome: 'OPEN' | 'TARGET' | 'STOP' = 'OPEN';
    for (let i = 0; i < mapper.candles.length; i++) {
      const c = mapper.candles[i];
      if (c.time < tStart) continue;
      if (c.time > tEnd) break;
      const hitStop = isLong ? c.low <= stopPrice : c.high >= stopPrice;
      const hitTarget = isLong ? c.high >= targetPrice : c.low <= targetPrice;
      if (hitStop && hitTarget) {
        outcome = 'STOP'; // conservative tie-break
        break;
      }
      if (hitStop) {
        outcome = 'STOP';
        break;
      }
      if (hitTarget) {
        outcome = 'TARGET';
        break;
      }
    }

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

    const totalH = Math.abs(yTarget - yStop);
    const visibleLeft = Math.max(0, x1);
    const visibleRight = Math.min(plotW, x2);
    const visibleCenterX = visibleRight > visibleLeft ? (visibleLeft + visibleRight) / 2 : x1 + boxW / 2;

    if (!isActive) {
      // Resting state (clean TradingView look): single compact pill on entry line, hidden if box is tiny
      if (boxW >= 44 && totalH >= 18 && visibleRight > 8 && visibleLeft < plotW - 8) {
        const outcomeTag = outcome === 'TARGET' ? ' · WIN' : outcome === 'STOP' ? ' · LOSS' : '';
        const compactText =
          boxW >= 115
            ? `${isLong ? 'LONG' : 'SHORT'} · R:R ${rr.toFixed(2)}${outcomeTag}`
            : `${rr.toFixed(2)}R`;
        ctx.font = `600 10px ${UI_FONT}`;
        const pillW = ctx.measureText(compactText).width + 12;
        const pillH = 16;
        if (pillW <= boxW + 24) {
          const pillX = Math.max(4, Math.min(plotW - pillW - 4, visibleCenterX - pillW / 2));
          const pillY = Math.max(4, Math.min(plotH - pillH - 4, yEntry - pillH / 2));
          ctx.fillStyle = 'rgba(20, 22, 27, 0.84)';
          drawRoundedRectPath(ctx, pillX, pillY, pillW, pillH, 3);
          ctx.fill();
          ctx.strokeStyle =
            outcome === 'TARGET'
              ? 'rgba(8, 153, 129, 0.7)'
              : outcome === 'STOP'
              ? 'rgba(242, 54, 69, 0.7)'
              : 'rgba(255, 255, 255, 0.16)';
          ctx.lineWidth = 0.85;
          ctx.stroke();
          ctx.fillStyle = '#E2E4EA';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(compactText, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
        }
      }
    } else {
      // Active (selected/hovered) state: full TradingView Target / Center / Stop pills with ZERO vertical overlap!
      ctx.font = `600 10px ${UI_FONT}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';

      const pillH = 17;
      const centerH = 19;
      const outcomeSuffix =
        outcome === 'TARGET' ? ' · Target Hit' : outcome === 'STOP' ? ' · Stop Hit' : '';
      const rrText = `${isLong ? 'LONG' : 'SHORT'} · R:R ${rr.toFixed(2)} · Qty ${lots.toFixed(2)} (${riskPercent}%)${outcomeSuffix}`;
      const tpText = `Target: ${formatPrice(targetPrice, mapper.symbol, mapper.invertJpyUsd)} (+${targetPips.toFixed(1)}p · +${targetPct.toFixed(2)}%) · +$${rewardUsd.toFixed(0)}`;
      const slText = `Stop: ${formatPrice(stopPrice, mapper.symbol, mapper.invertJpyUsd)} (-${stopPips.toFixed(1)}p · -${stopPct.toFixed(2)}%) · -$${riskUsd.toFixed(0)}`;

      const rrW = ctx.measureText(rrText).width + 14;
      const tpW = ctx.measureText(tpText).width + 12;
      const slW = ctx.measureText(slText).width + 12;

      // Center pill anchored to entry line, leaving room above & below so Target & Stop pills never collide
      const rrY = Math.max(pillH + 8, Math.min(plotH - pillH - centerH - 8, yEntry - centerH / 2));
      const rrX = Math.max(4, Math.min(plotW - rrW - 4, visibleCenterX - rrW / 2));

      const targetIsUpper = yTarget < yEntry;
      const rawTpY = targetIsUpper ? yTarget - pillH - 3 : yTarget + 3;
      const tpY = targetIsUpper
        ? Math.max(4, Math.min(rrY - pillH - 3, rawTpY))
        : Math.min(plotH - pillH - 4, Math.max(rrY + centerH + 3, rawTpY));
      const tpX = Math.max(4, Math.min(plotW - tpW - 4, visibleLeft));

      const stopIsUpper = yStop < yEntry;
      const rawSlY = stopIsUpper ? yStop - pillH - 3 : yStop + 3;
      const slY = stopIsUpper
        ? Math.max(4, Math.min(rrY - pillH - 3, rawSlY))
        : Math.min(plotH - pillH - 4, Math.max(rrY + centerH + 3, rawSlY));
      const slX = Math.max(4, Math.min(plotW - slW - 4, visibleLeft));

      // Draw Target pill
      ctx.fillStyle = '#089981';
      drawRoundedRectPath(ctx, tpX, tpY, tpW, pillH, 3);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(tpText, tpX + 6, tpY + pillH / 2 + 0.5);

      // Draw Center R:R + Qty pill
      ctx.fillStyle = 'rgba(20, 22, 27, 0.96)';
      drawRoundedRectPath(ctx, rrX, rrY, rrW, centerH, 3);
      ctx.fill();
      ctx.strokeStyle =
        outcome === 'TARGET'
          ? '#089981'
          : outcome === 'STOP'
          ? '#F23645'
          : 'rgba(255, 255, 255, 0.24)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#F4F5F7';
      ctx.fillText(rrText, rrX + 7, rrY + centerH / 2 + 0.5);

      // Draw Stop pill
      ctx.fillStyle = '#F23645';
      drawRoundedRectPath(ctx, slX, slY, slW, pillH, 3);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(slText, slX + 6, slY + pillH / 2 + 0.5);
    }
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
      ctx.font = `600 10px ${UI_FONT}`;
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
    ctx.strokeStyle = 'rgba(120, 123, 134, 0.35)';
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

        ctx.fillStyle = inVA ? 'rgba(38, 166, 154, 0.52)' : 'rgba(38, 166, 154, 0.2)';
        ctx.fillRect(xLeft, yMin, buyW, barH);
        ctx.fillStyle = inVA ? 'rgba(239, 83, 80, 0.52)' : 'rgba(239, 83, 80, 0.2)';
        ctx.fillRect(xLeft + buyW, yMin, sellW, barH);
      }

      const drawLevel = (price: number, color: string, tag: string, dashed = false) => {
        const y = mapper.priceToY(price);
        if (y == null || !Number.isFinite(y)) return;
        const endX = style.extendRight ? plotW : xRight;
        ctx.strokeStyle = color;
        ctx.lineWidth = tag === 'POC' ? 1.6 : 1;
        ctx.setLineDash(dashed ? [4, 3] : []);
        ctx.beginPath();
        ctx.moveTo(xLeft, y);
        ctx.lineTo(endX, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = color;
        ctx.font = `600 10px ${UI_FONT}`;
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
    const boxFillAlpha = tool === 'measure' ? 0.14 : fillAlpha;
    const boxStrokeAlpha = tool === 'measure' ? 0.8 : strokeAlpha;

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
      ctx.strokeStyle = hexToRgba(color, Math.max(0.45, boxStrokeAlpha));
      ctx.lineWidth = 1;
      const midX = x1 + w / 2;
      const midY = y1 + h / 2;
      ctx.beginPath();
      ctx.moveTo(x1, midY);
      ctx.lineTo(x1 + w, midY);
      ctx.moveTo(midX, y1);
      ctx.lineTo(midX, y1 + h);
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

    ctx.font = `600 10.5px ${UI_FONT}`;
    const tw = Math.max(ctx.measureText(line1).width, ctx.measureText(line2).width) + 18;
    const bh = line2 ? 34 : 21;
    const bx = Math.min(plotW - tw - 8, Math.max(8, x1 + w / 2 - tw / 2));
    const by = y1 + h + 8 > plotH - bh ? Math.max(8, y1 - bh - 8) : y1 + h + 8;

    ctx.fillStyle = color;
    drawRoundedRectPath(ctx, bx, by, tw, bh, 4);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(line1, bx + tw / 2, line2 ? by + 11 : by + bh / 2 + 0.5);
    if (line2) ctx.fillText(line2, bx + tw / 2, by + 24);
  } else if ((tool === 'bars_pattern' || tool === 'ghost_feed') && p1 && drawing.points[0] && drawing.points[1]) {
    // Timestamp-anchored TradingView Bars Pattern / Ghost Feed (100% locked across zoom, pan & TF switches!)
    const tMin = Math.min(drawing.points[0].time, drawing.points[1].time);
    const tMax = Math.max(drawing.points[0].time, drawing.points[1].time);
    const slice = mapper.candles.filter((c) => c.time >= tMin && c.time <= tMax);

    const srcLeft = Math.min(p0.x, p1.x);
    const srcTop = Math.min(p0.y, p1.y);
    const srcW = Math.abs(p1.x - p0.x);
    const srcH = Math.abs(p1.y - p0.y);

    // Subtle source selection frame (clear when hovered/selected, whisper-light when resting)
    ctx.strokeStyle = hexToRgba(style.strokeColor || '#2962FF', (isActive ? 0.65 : 0.3) * strokeAlpha);
    ctx.lineWidth = Math.max(0.9, style.lineWidth * 0.85);
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(srcLeft, srcTop, srcW, srcH);
    ctx.setLineDash([]);

    if (slice.length > 0) {
      const originPrice = slice[0].open;
      const targetAnchorPrice = drawing.points[1].price;
      const firstSliceTime = slice[0].time;
      const barStepSec =
        slice.length > 1
          ? Math.max(60, Math.round((slice[slice.length - 1].time - firstSliceTime) / (slice.length - 1)))
          : Math.max(60, tMax - tMin);

      // Map each projected bar using true chart timestamps (tMax + barStepSec + relative offset)
      const projXs: Array<number | null> = slice.map((c) =>
        mapper.timeToX(tMax + barStepSec + (c.time - firstSliceTime))
      );

      // Compute exact dynamic candle body width from adjacent mapped bar spacing
      let avgBarPx = 6;
      const spacingSamples: number[] = [];
      for (let i = 1; i < projXs.length; i++) {
        const a = projXs[i - 1];
        const b = projXs[i];
        if (a != null && b != null && b > a) spacingSamples.push(b - a);
      }
      if (spacingSamples.length > 0) {
        spacingSamples.sort((a, b) => a - b);
        avgBarPx = spacingSamples[Math.floor(spacingSamples.length / 2)];
      }
      const bodyW = Math.max(1.5, Math.min(18, avgBarPx * 0.68));
      const baseAlpha = isActive ? 0.72 : 0.52;

      for (let i = 0; i < slice.length; i++) {
        const x = projXs[i];
        if (x == null || !Number.isFinite(x) || x < -20 || x > plotW + 20) continue;
        const c = slice[i];
        const offsetO = targetAnchorPrice + (c.open - originPrice);
        const offsetH = targetAnchorPrice + (c.high - originPrice);
        const offsetL = targetAnchorPrice + (c.low - originPrice);
        const offsetC = targetAnchorPrice + (c.close - originPrice);
        const yO = mapper.priceToY(offsetO);
        const yH = mapper.priceToY(offsetH);
        const yL = mapper.priceToY(offsetL);
        const yC = mapper.priceToY(offsetC);
        if (yO == null || yH == null || yL == null || yC == null) continue;

        const bull = c.close >= c.open;
        const col =
          tool === 'ghost_feed'
            ? bull
              ? `rgba(8, 153, 129, ${(baseAlpha * 0.85).toFixed(2)})`
              : `rgba(242, 54, 69, ${(baseAlpha * 0.85).toFixed(2)})`
            : hexToRgba(style.strokeColor || '#2962FF', baseAlpha);

        ctx.strokeStyle = col;
        ctx.fillStyle = col;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, yH);
        ctx.lineTo(x, yL);
        ctx.stroke();

        const bTop = Math.min(yO, yC);
        const bH = Math.max(1.5, Math.abs(yC - yO));
        if (tool === 'bars_pattern' && bull) {
          ctx.fillStyle = hexToRgba(style.strokeColor || '#2962FF', baseAlpha * 0.35);
          ctx.fillRect(x - bodyW / 2, bTop, bodyW, bH);
          ctx.strokeRect(x - bodyW / 2, bTop, bodyW, bH);
        } else {
          ctx.fillRect(x - bodyW / 2, bTop, bodyW, bH);
        }
      }

      if (isActive && projXs[0] != null) {
        const lbl = `${tool === 'ghost_feed' ? 'Ghost Feed' : 'Bars Pattern'} (${slice.length} bars)`;
        ctx.font = `600 9.5px ${UI_FONT}`;
        const lw = ctx.measureText(lbl).width + 10;
        const lx = Math.max(4, Math.min(plotW - lw - 4, projXs[0]!));
        const ly = Math.max(4, Math.min(plotH - 20, srcTop - 18));
        ctx.fillStyle = 'rgba(20, 22, 27, 0.88)';
        drawRoundedRectPath(ctx, lx, ly, lw, 16, 3);
        ctx.fill();
        ctx.strokeStyle = hexToRgba(style.strokeColor || '#2962FF', 0.45);
        ctx.lineWidth = 0.8;
        ctx.stroke();
        ctx.fillStyle = '#E2E4EA';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(lbl, lx + 5, ly + 8.5);
      }
    }
  } else if (tool === 'forecast' && p1 && drawing.points[0] && drawing.points[1]) {
    const startPrice = drawing.points[0].price;
    const targetPrice = drawing.points[1].price;
    const dp = targetPrice - startPrice;
    const isBull = dp >= 0;

    // Order timestamps properly so right-to-left placement still evaluates accurately
    const t0 = drawing.points[0].time;
    const t1 = drawing.points[1].time;
    const tStart = Math.min(t0, t1);
    const tEnd = Math.max(t0, t1);
    const latestCandleTime = mapper.candles[mapper.candles.length - 1]?.time ?? tStart;

    const hitTarget = mapper.candles.some(
      (c) =>
        c.time > tStart &&
        c.time <= tEnd &&
        (isBull ? c.high >= targetPrice : c.low <= targetPrice)
    );
    const expiredFailed = !hitTarget && latestCandleTime > tEnd;
    const status: 'Success' | 'Failure' | 'In Progress' = hitTarget
      ? 'Success'
      : expiredFailed
      ? 'Failure'
      : 'In Progress';
    const accent =
      status === 'Success'
        ? '#089981'
        : status === 'Failure'
        ? '#F23645'
        : isBull
        ? '#2962FF'
        : '#F23645';

    // Shaded target projection zone between p0 and p1
    const zx = Math.min(p0.x, p1.x);
    const zy = Math.min(p0.y, p1.y);
    const zw = Math.max(2, Math.abs(p1.x - p0.x));
    const zh = Math.max(2, Math.abs(p1.y - p0.y));
    if (style.showFill !== false) {
      ctx.fillStyle = hexToRgba(accent, Math.max(0.07, Math.min(0.22, fillAlpha || 0.11)));
      ctx.fillRect(zx, zy, zw, zh);
    }

    // Crisp forecast projection line + small directional head at p1
    if (strokeAlpha > 0 && style.lineWidth > 0) {
      ctx.strokeStyle = hexToRgba(style.strokeColor || accent, strokeAlpha);
      ctx.lineWidth = Math.max(1.4, style.lineWidth);
      applyLineStyle(ctx, style.lineStyle);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
      ctx.setLineDash([]);

      const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x);
      const headLen = 7;
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p1.x - Math.cos(ang - 0.45) * headLen, p1.y - Math.sin(ang - 0.45) * headLen);
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p1.x - Math.cos(ang + 0.45) * headLen, p1.y - Math.sin(ang + 0.45) * headLen);
      ctx.stroke();
    }

    const pct = Math.abs(startPrice) > 1e-9 ? (dp / Math.abs(startPrice)) * 100 : 0;
    const pips = priceToPips(dp, mapper.symbol);
    const label = isActive
      ? `${formatPrice(targetPrice, mapper.symbol, mapper.invertJpyUsd)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}% · ${pips >= 0 ? '+' : ''}${pips.toFixed(1)}p) · ${status}`
      : `${formatPrice(targetPrice, mapper.symbol, mapper.invertJpyUsd)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%) · ${status}`;

    ctx.save();
    ctx.setLineDash([]);
    ctx.font = `600 10px ${UI_FONT}`;
    const tw = ctx.measureText(label).width + 12;
    const bh = 18;
    const bx = Math.max(4, Math.min(plotW - tw - 4, p1.x + 8 > plotW - tw - 4 ? p1.x - tw - 8 : p1.x + 8));
    const by = Math.max(4, Math.min(plotH - bh - 4, p1.y - bh / 2));

    ctx.fillStyle =
      status === 'Success'
        ? '#089981'
        : status === 'Failure'
        ? '#F23645'
        : 'rgba(20, 22, 27, 0.92)';
    drawRoundedRectPath(ctx, bx, by, tw, bh, 3);
    ctx.fill();
    ctx.strokeStyle = status === 'In Progress' ? accent : 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = 0.9;
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, bx + 6, by + bh / 2 + 0.5);

    // Optional Source tag at p0 when selected/hovered (collision-checked against Target badge)
    if (isActive) {
      const srcLabel = `Entry ${formatPrice(startPrice, mapper.symbol, mapper.invertJpyUsd)}`;
      const sw = ctx.measureText(srcLabel).width + 10;
      const sx = Math.max(4, Math.min(plotW - sw - 4, p0.x - sw - 8 < 4 ? p0.x + 8 : p0.x - sw - 8));
      const sy = Math.max(4, Math.min(plotH - 16 - 4, p0.y - 8));
      const overlapsTarget = !(sx + sw + 4 < bx || sx > bx + tw + 4 || sy + 18 < by || sy > by + bh + 4);
      if (!overlapsTarget) {
        ctx.fillStyle = 'rgba(20, 22, 27, 0.88)';
        drawRoundedRectPath(ctx, sx, sy, sw, 16, 3);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
        ctx.lineWidth = 0.8;
        ctx.stroke();
        ctx.fillStyle = '#E2E4EA';
        ctx.fillText(srcLabel, sx + 5, sy + 8.5);
      }
    }
    ctx.restore();
  } else if (tool === 'projection' && p1) {
    // TradingView-accurate 3-point Projection (swept-arc dual-zone sector anchored cleanly at p0, p1, p2)
    const p2 = pts[2] ?? { x: p1.x + (p1.x - p0.x), y: p0.y };
    const geom = buildProjectionSectorGeometry(p0, p1, p2, 32);
    const maxR = Math.max(geom.r1, geom.r2);

    if (Number.isFinite(maxR) && maxR >= 2) {
      const primaryColor = style.fillColor || style.strokeColor || '#2962FF';
      const p0Price = drawing.points[0]?.price;
      const p2Price = drawing.points[2]?.price ?? drawing.points[1]?.price;
      const isBullProj = p0Price != null && p2Price != null ? p2Price >= p0Price : p2.y <= p0.y;
      const secondaryColor = isBullProj ? '#089981' : '#F23645';

      // Dual-zone TradingView sector fills (Zone 1: origin->p1->mid, Zone 2: origin->mid->p2)
      if (fillAlpha > 0) {
        const zAlpha = Math.max(0.08, Math.min(0.24, fillAlpha));
        const fillPoly = (poly: ScreenPoint[], col: string, a: number) => {
          if (poly.length < 3) return;
          ctx.fillStyle = hexToRgba(col, a);
          ctx.beginPath();
          ctx.moveTo(poly[0].x, poly[0].y);
          for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
          ctx.closePath();
          ctx.fill();
        };
        fillPoly(geom.firstHalfPoly, primaryColor, zAlpha);
        fillPoly(geom.secondHalfPoly, secondaryColor, zAlpha * 0.9);
      }

      // Crisp sector outline: p0 -> p1 -> swept arc -> p2 -> p0
      if (strokeAlpha > 0 && style.lineWidth > 0) {
        ctx.strokeStyle = hexToRgba(style.strokeColor || primaryColor, strokeAlpha);
        ctx.lineWidth = Math.max(1, style.lineWidth);
        applyLineStyle(ctx, style.lineStyle);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        for (const pt of geom.arcPoints) {
          ctx.lineTo(pt.x, pt.y);
        }
        ctx.closePath();
        ctx.stroke();

        // Dashed bisector / symmetry midline
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = hexToRgba(style.strokeColor || primaryColor, strokeAlpha * 0.65);
        ctx.lineWidth = Math.max(0.9, style.lineWidth * 0.85);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(geom.midPoint.x, geom.midPoint.y);
        ctx.stroke();
        ctx.restore();
      }

      // Clean compact projected target readout at p2 (shown when selected/hovered or spacious)
      if (p0Price != null && p2Price != null && (isActive || maxR >= 48)) {
        const dp = p2Price - p0Price;
        const pct = Math.abs(p0Price) > 1e-9 ? (dp / Math.abs(p0Price)) * 100 : 0;
        const pips = priceToPips(dp, mapper.symbol);
        const tag = isActive
          ? `${formatPrice(p2Price, mapper.symbol, mapper.invertJpyUsd)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}% · ${pips >= 0 ? '+' : ''}${pips.toFixed(1)}p)`
          : `${formatPrice(p2Price, mapper.symbol, mapper.invertJpyUsd)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`;

        ctx.save();
        ctx.setLineDash([]);
        ctx.font = `600 9.5px ${UI_FONT}`;
        const tw = ctx.measureText(tag).width + 10;
        const bh = 16;
        const bx = Math.max(4, Math.min(plotW - tw - 4, p2.x + 8 > plotW - tw - 4 ? p2.x - tw - 8 : p2.x + 8));
        const by = Math.max(4, Math.min(plotH - bh - 4, p2.y - bh / 2));
        ctx.fillStyle = 'rgba(20, 22, 27, 0.9)';
        drawRoundedRectPath(ctx, bx, by, tw, bh, 3);
        ctx.fill();
        ctx.strokeStyle = hexToRgba(secondaryColor, 0.6);
        ctx.lineWidth = 0.85;
        ctx.stroke();
        ctx.fillStyle = '#F4F5F7';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(tag, bx + 5, by + bh / 2 + 0.5);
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
    ctx.strokeStyle = hexToRgba(style.strokeColor || '#2962FF', 0.4);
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

        ctx.fillStyle = inVA ? 'rgba(38, 166, 154, 0.52)' : 'rgba(38, 166, 154, 0.2)';
        ctx.fillRect(xLeft, yMin, buyW, barH);
        ctx.fillStyle = inVA ? 'rgba(239, 83, 80, 0.52)' : 'rgba(239, 83, 80, 0.2)';
        ctx.fillRect(xLeft + buyW, yMin, sellW, barH);
      }

      const drawLevel = (price: number, color: string, tag: string, dashed = false) => {
        const y = mapper.priceToY(price);
        if (y == null || !Number.isFinite(y)) return;
        ctx.strokeStyle = color;
        ctx.lineWidth = tag === 'POC' ? 1.6 : 1;
        ctx.setLineDash(dashed ? [4, 3] : []);
        ctx.beginPath();
        ctx.moveTo(xLeft, y);
        ctx.lineTo(plotW, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = color;
        ctx.font = `600 10px ${UI_FONT}`;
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
    ctx.font = `600 10px ${UI_FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('AVP', p0.x + 6, p0.y - 6);
  }

  ctx.restore();
}
