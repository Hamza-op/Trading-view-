import { DrawingObject } from '../../data/types';
import { formatPrice, priceToPips } from '../../data/instruments';
import {
  CanvasMapper,
  ScreenPoint,
  computeAnchoredVWAP,
  computeFRVP,
  hexToRgba,
} from '../math';

function formatElapsed(sec: number): string {
  const abs = Math.abs(sec);
  const days = Math.floor(abs / 86400);
  const hours = Math.floor((abs % 86400) / 3600);
  const mins = Math.floor((abs % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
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

  ctx.save();

  if (tool === 'long_position' || tool === 'short_position') {
    const isLong = tool === 'long_position';
    const entryPrice = drawing.points[0].price;
    const stopPrice =
      drawing.positionMeta?.stopPrice ?? (isLong ? entryPrice * 0.996 : entryPrice * 1.004);
    const targetPrice =
      drawing.positionMeta?.targetPrice ?? (isLong ? entryPrice * 1.008 : entryPrice * 0.992);

    const x1 = p0.x;
    const x2 = p1 ? Math.max(p0.x + 60, p1.x) : p0.x + 140;
    const yEntry = p0.y;
    const yStop = mapper.priceToY(stopPrice) ?? yEntry + (isLong ? 45 : -45);
    const yTarget = mapper.priceToY(targetPrice) ?? yEntry + (isLong ? -90 : 90);

    // Target (Profit) Zone
    ctx.fillStyle = 'rgba(38, 166, 154, 0.22)';
    ctx.fillRect(x1, Math.min(yEntry, yTarget), x2 - x1, Math.abs(yTarget - yEntry));
    ctx.strokeStyle = '#26A69A';
    ctx.lineWidth = 1;
    ctx.strokeRect(x1, Math.min(yEntry, yTarget), x2 - x1, Math.abs(yTarget - yEntry));

    // Stop (Risk) Zone
    ctx.fillStyle = 'rgba(239, 83, 80, 0.22)';
    ctx.fillRect(x1, Math.min(yEntry, yStop), x2 - x1, Math.abs(yStop - yEntry));
    ctx.strokeStyle = '#EF5350';
    ctx.strokeRect(x1, Math.min(yEntry, yStop), x2 - x1, Math.abs(yStop - yEntry));

    // Entry midline
    ctx.strokeStyle = '#D1D4DC';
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
    const stopPct = (riskDist / Math.max(1e-9, entryPrice)) * 100;
    const targetPct = (rewardDist / Math.max(1e-9, entryPrice)) * 100;

    // Labels
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';

    // Target badge
    const tpText = `Target: ${formatPrice(targetPrice, mapper.symbol, mapper.invertJpyUsd)} (+${targetPips.toFixed(1)}p / +${targetPct.toFixed(2)}%)`;
    const tpW = ctx.measureText(tpText).width + 10;
    ctx.fillStyle = '#26A69A';
    ctx.fillRect(x1, yTarget - (isLong ? 17 : 0), tpW, 16);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(tpText, x1 + 5, yTarget - (isLong ? 5 : -11));

    // Center R:R banner
    const rrText = `${isLong ? 'LONG' : 'SHORT'} · R:R 1 : ${rr.toFixed(2)}`;
    const rrW = ctx.measureText(rrText).width + 12;
    ctx.fillStyle = '#1E222D';
    ctx.fillRect(x1 + 4, yEntry - 9, rrW, 18);
    ctx.strokeStyle = '#434651';
    ctx.strokeRect(x1 + 4, yEntry - 9, rrW, 18);
    ctx.fillStyle = '#D1D4DC';
    ctx.fillText(rrText, x1 + 10, yEntry + 3.5);

    // Stop badge
    const slText = `Stop: ${formatPrice(stopPrice, mapper.symbol, mapper.invertJpyUsd)} (-${stopPips.toFixed(1)}p / -${stopPct.toFixed(2)}%)`;
    const slW = ctx.measureText(slText).width + 10;
    ctx.fillStyle = '#EF5350';
    ctx.fillRect(x1, yStop + (isLong ? 1 : -17), slW, 16);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(slText, x1 + 5, yStop + (isLong ? 12 : -5));
  } else if (tool === 'anchored_vwap') {
    const anchorTime = drawing.points[0].time;
    const series = computeAnchoredVWAP(mapper.candles, anchorTime);
    if (series.length > 0) {
      ctx.strokeStyle = style.strokeColor || '#FBC02D';
      ctx.lineWidth = Math.max(1.5, style.lineWidth);
      ctx.beginPath();
      let started = false;
      for (const pt of series) {
        const x = mapper.timeToX(pt.time);
        const y = mapper.priceToY(pt.value);
        if (x == null || y == null) continue;
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();

      // Anchor pin
      ctx.fillStyle = style.strokeColor || '#FBC02D';
      ctx.beginPath();
      ctx.arc(p0.x, p0.y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.fillText('AVWAP', p0.x + 6, p0.y - 6);
    }
  } else if (tool === 'frvp' && p1) {
    const t0 = drawing.points[0].time;
    const t1 = drawing.points[1].time;
    const profile = computeFRVP(mapper.candles, t0, t1, 28);
    const xLeft = Math.min(p0.x, p1.x);
    const xRight = Math.max(p0.x, p1.x);
    const boxW = Math.max(24, xRight - xLeft);

    // Vertical boundary guides
    ctx.strokeStyle = 'rgba(120, 123, 134, 0.4)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(xLeft, 0);
    ctx.lineTo(xLeft, mapper.height);
    ctx.moveTo(xRight, 0);
    ctx.lineTo(xRight, mapper.height);
    ctx.stroke();
    ctx.setLineDash([]);

    if (profile && profile.maxBinVol > 0) {
      const maxBarW = Math.min(boxW * 0.72, 180);
      for (const bin of profile.bins) {
        const yTop = mapper.priceToY(bin.priceHigh);
        const yBot = mapper.priceToY(bin.priceLow);
        if (yTop == null || yBot == null) continue;
        const barH = Math.max(1.5, Math.abs(yBot - yTop) - 1);
        const yMin = Math.min(yTop, yBot);
        const inVA = bin.priceMid >= profile.valPrice && bin.priceMid <= profile.vahPrice;

        const buyW = (bin.buyVol / profile.maxBinVol) * maxBarW;
        const sellW = (bin.sellVol / profile.maxBinVol) * maxBarW;

        ctx.fillStyle = inVA ? 'rgba(38, 166, 154, 0.62)' : 'rgba(38, 166, 154, 0.25)';
        ctx.fillRect(xLeft, yMin, buyW, barH);
        ctx.fillStyle = inVA ? 'rgba(239, 83, 80, 0.62)' : 'rgba(239, 83, 80, 0.25)';
        ctx.fillRect(xLeft + buyW, yMin, sellW, barH);
      }

      // Draw POC, VAH, VAL lines
      const drawLevel = (price: number, color: string, tag: string, dashed = false) => {
        const y = mapper.priceToY(price);
        if (y == null) return;
        ctx.strokeStyle = color;
        ctx.lineWidth = tag === 'POC' ? 2 : 1;
        ctx.setLineDash(dashed ? [4, 3] : []);
        ctx.beginPath();
        ctx.moveTo(xLeft, y);
        ctx.lineTo(style.extendRight ? mapper.width : xRight, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = color;
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.fillText(
          `${tag} ${formatPrice(price, mapper.symbol, mapper.invertJpyUsd)}`,
          xRight + 4,
          y + 3
        );
      };

      drawLevel(profile.pocPrice, '#EF5350', 'POC', false);
      drawLevel(profile.vahPrice, '#2962FF', 'VAH', true);
      drawLevel(profile.valPrice, '#2962FF', 'VAL', true);
    }
  } else if ((tool === 'price_range' || tool === 'date_range' || tool === 'date_price_range' || tool === 'measure') && p1) {
    const x1 = Math.min(p0.x, p1.x);
    const y1 = Math.min(p0.y, p1.y);
    const w = Math.abs(p1.x - p0.x);
    const h = Math.abs(p1.y - p0.y);
    const dp = drawing.points[1].price - drawing.points[0].price;
    const isBull = dp >= 0;
    const color = tool === 'measure' ? (isBull ? '#2962FF' : '#EF5350') : style.strokeColor;

    ctx.fillStyle = hexToRgba(color, 0.16);
    ctx.fillRect(x1, y1, w, h);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.strokeRect(x1, y1, w, h);

    // Center crosshair arrows
    ctx.beginPath();
    ctx.moveTo(x1, y1 + h / 2);
    ctx.lineTo(x1 + w, y1 + h / 2);
    ctx.moveTo(x1 + w / 2, y1);
    ctx.lineTo(x1 + w / 2, y1 + h);
    ctx.stroke();

    const pips = priceToPips(dp, mapper.symbol);
    const pct = (dp / Math.max(1e-9, drawing.points[0].price)) * 100;
    const dt = Math.abs(drawing.points[1].time - drawing.points[0].time);
    const tMin = Math.min(drawing.points[0].time, drawing.points[1].time);
    const tMax = Math.max(drawing.points[0].time, drawing.points[1].time);
    const barCount = mapper.candles.filter((c) => c.time >= tMin && c.time <= tMax).length;

    const line1 =
      tool === 'date_range'
        ? `${barCount} bars · ${formatElapsed(dt)}`
        : `${dp >= 0 ? '+' : ''}${formatPrice(dp, mapper.symbol, mapper.invertJpyUsd)} (${pips >= 0 ? '+' : ''}${pips.toFixed(1)}p, ${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`;
    const line2 = tool === 'price_range' ? '' : `${barCount} bars · ${formatElapsed(dt)}`;

    ctx.font = '600 11px "JetBrains Mono", monospace';
    const tw = Math.max(ctx.measureText(line1).width, ctx.measureText(line2).width) + 16;
    const bh = line2 ? 36 : 22;
    const bx = Math.min(mapper.width - tw - 8, Math.max(8, x1 + w / 2 - tw / 2));
    const by = y1 + h + 8 > mapper.height - bh ? Math.max(8, y1 - bh - 8) : y1 + h + 8;

    ctx.fillStyle = color;
    ctx.fillRect(bx, by, tw, bh);
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.fillText(line1, bx + tw / 2, by + 14);
    if (line2) ctx.fillText(line2, bx + tw / 2, by + 29);
  } else if ((tool === 'bars_pattern' || tool === 'ghost_feed') && p1) {
    // Clone historical price structure from p0..p1 and project forward starting at p1
    const tMin = Math.min(drawing.points[0].time, drawing.points[1].time);
    const tMax = Math.max(drawing.points[0].time, drawing.points[1].time);
    const slice = mapper.candles.filter((c) => c.time >= tMin && c.time <= tMax);

    ctx.strokeStyle = hexToRgba(style.strokeColor, 0.7);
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
      const scaleX = Math.max(4, Math.abs(p1.x - p0.x) / slice.length);
      const startX = Math.max(p0.x, p1.x) + 6;

      for (let i = 0; i < slice.length; i++) {
        const c = slice[i];
        const x = startX + i * scaleX;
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
        const col = tool === 'ghost_feed' ? (bull ? 'rgba(38,166,154,0.45)' : 'rgba(239,83,80,0.45)') : hexToRgba(style.strokeColor, 0.75);
        ctx.strokeStyle = col;
        ctx.fillStyle = col;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, yH);
        ctx.lineTo(x, yL);
        ctx.stroke();
        ctx.fillRect(x - Math.max(1.5, scaleX * 0.35), Math.min(yO, yC), Math.max(3, scaleX * 0.7), Math.max(1.5, Math.abs(yC - yO)));
      }
    }
  }

  ctx.restore();
}
