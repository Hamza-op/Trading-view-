import {
  DrawingObject,
  IndicatorInstance,
  StrategyBacktestResult,
  Timeframe,
} from '../data/types';
import { calcMarketStructure } from '../indicators/calculations';
import {
  calcCRTRanges,
  calcICTConcepts,
  calcLITInducement,
  calcMSNR,
  calcSMCZones,
} from '../indicators/priceAction';
import { ALL_DRAWING_TOOLS } from './catalog';
import { CanvasMapper, ScreenPoint, getDrawingAnchors, hexToRgba } from './math';
import { renderTrendDrawing } from './trend/renderTrend';
import { renderFibDrawing } from './fib/renderFib';
import { renderPatternDrawing } from './patterns/renderPatterns';
import { renderForecastingDrawing } from './forecasting/renderForecasting';
import { renderShapeDrawing } from './shapes/renderShapes';
import { renderAnnotationDrawing } from './annotations/renderAnnotations';

export interface OverlayRenderParams {
  ctx: CanvasRenderingContext2D;
  mapper: CanvasMapper;
  timeframe: Timeframe;
  drawings: DrawingObject[];
  draftDrawing: DrawingObject | null;
  measureDraft: DrawingObject | null;
  selectedDrawingId: string | null;
  indicators: IndicatorInstance[];
  hideDrawings: boolean;
  hideIndicators: boolean;
  showSessionBreaks: boolean;
  strategyResult: StrategyBacktestResult | null;
  replayHoverX: number | null;
  zoomBox: { x1: number; y1: number; x2: number; y2: number } | null;
}

function renderSingleDrawing(
  ctx: CanvasRenderingContext2D,
  drawing: DrawingObject,
  mapper: CanvasMapper,
  isSelected: boolean
) {
  const pts: ScreenPoint[] = [];
  for (const p of drawing.points) {
    const x = mapper.timeToX(p.time);
    const y = mapper.priceToY(p.price);
    if (x != null && y != null) {
      pts.push({ x, y });
    }
  }
  if (pts.length === 0) return;

  const def = ALL_DRAWING_TOOLS[drawing.tool];
  const cat = def?.category;

  if (drawing.tool === 'measure') {
    renderForecastingDrawing(ctx, drawing, pts, mapper);
  } else if (cat === 'trend') {
    renderTrendDrawing(ctx, drawing, pts, mapper);
  } else if (cat === 'fib') {
    renderFibDrawing(ctx, drawing, pts, mapper);
  } else if (cat === 'patterns') {
    renderPatternDrawing(ctx, drawing, pts, mapper);
  } else if (cat === 'forecasting') {
    renderForecastingDrawing(ctx, drawing, pts, mapper);
  } else if (cat === 'shapes') {
    renderShapeDrawing(ctx, drawing, pts, mapper);
  } else if (cat === 'annotations') {
    renderAnnotationDrawing(ctx, drawing, pts, mapper);
  }

  // Draw selection control anchors
  if (isSelected) {
    const anchors = getDrawingAnchors(drawing, mapper);
    ctx.save();
    for (const a of anchors) {
      ctx.fillStyle = '#131722';
      ctx.strokeStyle = '#2962FF';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(a.x, a.y, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }
}

function renderTradingSessions(
  ctx: CanvasRenderingContext2D,
  mapper: CanvasMapper,
  ind: IndicatorInstance
) {
  const candles = mapper.candles;
  if (candles.length < 2) return;

  const showAsian = ind.params.showAsian !== false;
  const showLondon = ind.params.showLondon !== false;
  const showNewYork = ind.params.showNewYork !== false;

  const asianColor = hexToRgba(ind.colors.asian || '#AB47BC', 0.08);
  const londonColor = hexToRgba(ind.colors.london || '#2962FF', 0.08);
  const nyColor = hexToRgba(ind.colors.ny || '#26A69A', 0.08);

  const sessions: Array<{ name: string; startH: number; endH: number; color: string; stroke: string; enabled: boolean }> = [
    { name: 'ASIA', startH: 0, endH: 7, color: asianColor, stroke: ind.colors.asian || '#AB47BC', enabled: showAsian },
    { name: 'LDN', startH: 7, endH: 12, color: londonColor, stroke: ind.colors.london || '#2962FF', enabled: showLondon },
    { name: 'NY', startH: 12, endH: 20, color: nyColor, stroke: ind.colors.ny || '#26A69A', enabled: showNewYork },
  ];

  // Collect distinct UTC days in visible candles
  const dayBuckets = new Set<number>();
  for (const c of candles) {
    dayBuckets.add(Math.floor(c.time / 86400) * 86400);
  }

  ctx.save();
  ctx.font = '600 9px "JetBrains Mono", monospace';
  for (const dayStart of dayBuckets) {
    for (const s of sessions) {
      if (!s.enabled) continue;
      const tStart = dayStart + s.startH * 3600;
      const tEnd = dayStart + s.endH * 3600;
      const x1 = mapper.timeToX(tStart);
      const x2 = mapper.timeToX(tEnd);
      if (x1 == null && x2 == null) continue;
      const left = x1 ?? 0;
      const right = x2 ?? mapper.width;
      if (right < 0 || left > mapper.width || right <= left) continue;

      ctx.fillStyle = s.color;
      ctx.fillRect(left, 0, right - left, mapper.height);
      ctx.fillStyle = hexToRgba(s.stroke, 0.75);
      ctx.fillText(s.name, left + 4, 14);
    }
  }
  ctx.restore();
}

function renderMarketStructure(
  ctx: CanvasRenderingContext2D,
  mapper: CanvasMapper,
  ind: IndicatorInstance
) {
  const swingLength = Math.max(2, Number(ind.params.swingLength) || 5);
  const { swings, breaks } = calcMarketStructure(mapper.candles, swingLength);
  const bullColor = ind.colors.bull || '#26A69A';
  const bearColor = ind.colors.bear || '#EF5350';

  ctx.save();
  ctx.font = '600 9px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';

  // Swing Highs / Lows labels
  for (const sw of swings.slice(-40)) {
    const x = mapper.timeToX(sw.time);
    const y = mapper.priceToY(sw.price);
    if (x == null || y == null || x < -20 || x > mapper.width + 20) continue;
    ctx.fillStyle = sw.isHigh ? bearColor : bullColor;
    ctx.fillText(sw.type, x, sw.isHigh ? y - 7 : y + 12);
  }

  // BOS / CHoCH horizontal break lines
  for (const br of breaks.slice(-25)) {
    const x1 = mapper.timeToX(br.fromTime);
    const x2 = mapper.timeToX(br.toTime);
    const y = mapper.priceToY(br.price);
    if (x1 == null || x2 == null || y == null) continue;
    if (x2 < 0 || x1 > mapper.width) continue;

    const col = br.direction === 'bull' ? bullColor : bearColor;
    ctx.strokeStyle = col;
    ctx.lineWidth = 1;
    ctx.setLineDash(br.kind === 'CHoCH' ? [3, 2] : [6, 3]);
    ctx.beginPath();
    ctx.moveTo(x1, y);
    ctx.lineTo(x2, y);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = col;
    ctx.fillText(br.kind, (x1 + x2) / 2, br.direction === 'bull' ? y - 4 : y + 11);
  }

  ctx.restore();
}

function renderMSNROverlay(ctx: CanvasRenderingContext2D, mapper: CanvasMapper, ind: IndicatorInstance) {
  const swingLen = Math.max(2, Number(ind.params.swingLength) || 4);
  const maxLevels = Math.min(8, Math.max(3, Number(ind.params.maxLevels) || 8));
  const rawLevels = calcMSNR(mapper.candles, swingLen, maxLevels);
  if (rawLevels.length === 0) return;

  const plotW = mapper.plotWidth ?? Math.max(80, mapper.width - 72);
  const plotH = mapper.plotHeight ?? mapper.height;
  const plotRight = Math.max(80, plotW - 6);
  const colS = ind.colors.support || '#26A69A';
  const colR = ind.colors.resistance || '#EF5350';
  const colQ = ind.colors.qml || '#FBC02D';
  const colSwap = ind.colors.swap || '#29B6F6';

  // Prioritize levels closest to current price so mobile/compact screens stay clean & legible
  const lastClose = mapper.candles[mapper.candles.length - 1]?.close ?? 0;
  const sortedLevels = [...rawLevels]
    .sort((a, b) => Math.abs(a.price - lastClose) - Math.abs(b.price - lastClose))
    .slice(0, 6);

  ctx.save();
  ctx.font = '600 9px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';

  const usedLabelYs: number[] = [];

  for (const lv of sortedLevels) {
    const x1 = mapper.timeToX(lv.time);
    const y = mapper.priceToY(lv.price);
    if (y == null || y < 14 || y > plotH - 14) continue;
    const startX = Math.max(0, x1 ?? 0);
    if (startX > plotRight - 24) continue;

    const col =
      lv.kind === 'QML_BULL' || lv.kind === 'QML_BEAR'
        ? colQ
        : lv.kind === 'RBS' || lv.kind === 'SBR'
        ? colSwap
        : lv.kind === 'FRESH_S'
        ? colS
        : colR;

    const label =
      lv.kind === 'QML_BULL'
        ? 'MSNR QML ↑'
        : lv.kind === 'QML_BEAR'
        ? 'MSNR QML ↓'
        : lv.kind === 'RBS'
        ? 'MSNR RBS'
        : lv.kind === 'SBR'
        ? 'MSNR SBR'
        : lv.kind === 'FRESH_S'
        ? lv.fresh
          ? 'FRESH S'
          : `SNR S (${lv.touches})`
        : lv.fresh
        ? 'FRESH R'
        : `SNR R (${lv.touches})`;

    ctx.strokeStyle = hexToRgba(col, lv.fresh ? 0.85 : 0.48);
    ctx.lineWidth = lv.kind.startsWith('QML') ? 1.4 : 1.0;
    ctx.setLineDash(lv.kind === 'RBS' || lv.kind === 'SBR' ? [5, 3] : lv.fresh ? [] : [2, 3]);
    ctx.beginPath();
    ctx.moveTo(startX, y);
    ctx.lineTo(plotRight, y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Label collision avoidance: only draw text tag if >= 15px vertical clearance from prior labels
    const labelY = y - 3;
    const collides = usedLabelYs.some((uy) => Math.abs(uy - labelY) < 15);
    if (!collides) {
      usedLabelYs.push(labelY);
      const textW = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(19, 23, 34, 0.78)';
      ctx.fillRect(plotRight - textW - 6, labelY - 9, textW + 6, 11);
      ctx.fillStyle = col;
      ctx.fillText(label, plotRight - 3, labelY);
    }
  }
  ctx.restore();
}

function renderSMCOverlay(ctx: CanvasRenderingContext2D, mapper: CanvasMapper, ind: IndicatorInstance) {
  const lookback = Math.max(30, Number(ind.params.lookback) || 80);
  const { orderBlocks, fvgs, dealingRange } = calcSMCZones(mapper.candles, lookback);

  const plotRight = Math.max(80, mapper.width - 78);
  const bullCol = ind.colors.bull || '#26A69A';
  const bearCol = ind.colors.bear || '#EF5350';
  const fvgBull = ind.colors.fvgBull || '#2962FF';
  const fvgBear = ind.colors.fvgBear || '#FF9800';

  ctx.save();
  ctx.font = '600 9px "JetBrains Mono", monospace';

  // 1. Order Blocks
  for (const ob of orderBlocks) {
    const x1 = mapper.timeToX(ob.startTime);
    const yTop = mapper.priceToY(ob.top);
    const yBot = mapper.priceToY(ob.bottom);
    const yMid = mapper.priceToY(ob.mid);
    if (yTop == null || yBot == null) continue;
    const left = Math.max(0, x1 ?? 0);
    if (left >= plotRight) continue;
    const col = ob.side === 'bull' ? bullCol : bearCol;
    const h = Math.max(3, yBot - yTop);

    ctx.fillStyle = hexToRgba(col, 0.14);
    ctx.fillRect(left, yTop, plotRight - left, h);
    ctx.strokeStyle = hexToRgba(col, 0.55);
    ctx.lineWidth = 1;
    ctx.strokeRect(left, yTop, plotRight - left, h);

    if (yMid != null) {
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(left, yMid);
      ctx.lineTo(plotRight, yMid);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.fillStyle = col;
    ctx.textAlign = 'left';
    ctx.fillText(ob.side === 'bull' ? 'OB+' : 'OB-', left + 4, yTop + 10);
  }

  // 2. Unmitigated FVGs (with 50% CE dotted line)
  for (const fvg of fvgs) {
    const x1 = mapper.timeToX(fvg.startTime);
    const yTop = mapper.priceToY(fvg.top);
    const yBot = mapper.priceToY(fvg.bottom);
    const yCe = mapper.priceToY(fvg.ce);
    if (yTop == null || yBot == null) continue;
    const left = Math.max(0, x1 ?? 0);
    if (left >= plotRight) continue;
    const col = fvg.side === 'bull' ? fvgBull : fvgBear;
    const h = Math.max(2, yBot - yTop);

    ctx.fillStyle = hexToRgba(col, 0.13);
    ctx.fillRect(left, yTop, plotRight - left, h);

    if (yCe != null) {
      ctx.strokeStyle = hexToRgba(col, 0.6);
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(left, yCe);
      ctx.lineTo(plotRight, yCe);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.fillStyle = col;
    ctx.textAlign = 'right';
    ctx.fillText(fvg.side === 'bull' ? 'FVG+' : 'FVG-', plotRight - 4, yTop + 9);
  }

  // 3. Dealing Range Equilibrium (50% Premium / Discount)
  if (ind.params.showDealingRange !== false && dealingRange) {
    const yEq = mapper.priceToY(dealingRange.eq);
    if (yEq != null && yEq >= 10 && yEq <= mapper.height - 10) {
      const left = Math.max(0, mapper.timeToX(dealingRange.startTime) ?? 0);
      ctx.strokeStyle = 'rgba(209, 212, 220, 0.35)';
      ctx.lineWidth = 1;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(left, yEq);
      ctx.lineTo(plotRight, yEq);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#787B86';
      ctx.textAlign = 'right';
      ctx.fillText('EQ 50% (PREM ↑ / DISC ↓)', plotRight - 4, yEq - 4);
    }
  }

  ctx.restore();
}

function renderICTOverlay(ctx: CanvasRenderingContext2D, mapper: CanvasMapper, ind: IndicatorInstance) {
  const { midnightOpens, oteZone, liquidityPools } = calcICTConcepts(mapper.candles);
  const plotRight = Math.max(80, mapper.width - 78);
  const colMid = ind.colors.midnight || '#FBC02D';
  const colOte = ind.colors.ote || '#2962FF';
  const colLiq = ind.colors.liquidity || '#AB47BC';

  ctx.save();
  ctx.font = '600 9px "JetBrains Mono", monospace';

  // 1. Daily Midnight Open (PO3 reference)
  if (ind.params.showMidnightOpen !== false) {
    for (const mo of midnightOpens) {
      const x1 = mapper.timeToX(mo.startTime);
      const x2 = mapper.timeToX(mo.endTime);
      const y = mapper.priceToY(mo.price);
      if (y == null) continue;
      const left = Math.max(0, x1 ?? 0);
      const right = Math.min(plotRight, x2 ?? plotRight);
      if (right <= left) continue;

      ctx.strokeStyle = hexToRgba(colMid, 0.75);
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(right, y);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = colMid;
      ctx.textAlign = 'left';
      ctx.fillText('00:00 OPEN', left + 4, y - 3);
    }
  }

  // 2. Optimal Trade Entry (OTE 0.618 - 0.705 - 0.79) Golden Pocket
  if (ind.params.showOte !== false && oteZone) {
    const x1 = Math.max(0, mapper.timeToX(oteZone.startTime) ?? 0);
    const y618 = mapper.priceToY(oteZone.level618);
    const y705 = mapper.priceToY(oteZone.level705);
    const y790 = mapper.priceToY(oteZone.level790);
    if (y618 != null && y790 != null && x1 < plotRight) {
      const top = Math.min(y618, y790);
      const h = Math.max(3, Math.abs(y790 - y618));
      ctx.fillStyle = hexToRgba(colOte, 0.14);
      ctx.fillRect(x1, top, plotRight - x1, h);
      ctx.strokeStyle = hexToRgba(colOte, 0.6);
      ctx.lineWidth = 1;
      ctx.strokeRect(x1, top, plotRight - x1, h);

      if (y705 != null) {
        ctx.setLineDash([3, 2]);
        ctx.beginPath();
        ctx.moveTo(x1, y705);
        ctx.lineTo(plotRight, y705);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.fillStyle = colOte;
      ctx.textAlign = 'right';
      ctx.fillText(
        `ICT OTE ${oteZone.direction === 'bull' ? 'LONG' : 'SHORT'} (0.62–0.79)`,
        plotRight - 4,
        top + 10
      );
    }
  }

  // 3. EQH / EQL Liquidity Pools
  if (ind.params.showLiquidity !== false) {
    for (const lp of liquidityPools) {
      const x1 = mapper.timeToX(lp.fromTime);
      const x2 = mapper.timeToX(lp.toTime);
      const y = mapper.priceToY(lp.price);
      if (x1 == null || x2 == null || y == null) continue;
      if (x2 < 0 || x1 > plotRight) continue;

      ctx.strokeStyle = colLiq;
      ctx.lineWidth = 1.2;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(x1, y);
      ctx.lineTo(Math.min(plotRight, x2), y);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = colLiq;
      ctx.textAlign = 'center';
      ctx.fillText(`$$$ ${lp.kind}`, (x1 + Math.min(plotRight, x2)) / 2, lp.kind === 'EQH' ? y - 4 : y + 11);
    }
  }

  ctx.restore();
}

function renderCRTOverlay(ctx: CanvasRenderingContext2D, mapper: CanvasMapper, ind: IndicatorInstance) {
  const minRangeMult = Math.max(1.1, Number(ind.params.minRangeMult) || 1.45);
  const ranges = calcCRTRanges(mapper.candles, minRangeMult);
  if (ranges.length === 0) return;

  const plotRight = Math.max(80, mapper.width - 78);
  const colRange = ind.colors.range || '#29B6F6';
  const colBull = ind.colors.bullSweep || '#26A69A';
  const colBear = ind.colors.bearSweep || '#EF5350';

  ctx.save();
  ctx.font = '600 9px "JetBrains Mono", monospace';

  for (const r of ranges) {
    const x1 = mapper.timeToX(r.startTime);
    const x2 = mapper.timeToX(r.endTime);
    const yH = mapper.priceToY(r.crh);
    const yL = mapper.priceToY(r.crl);
    const yM = mapper.priceToY(r.mid);
    if (x1 == null || x2 == null || yH == null || yL == null) continue;
    if (x2 < 0 || x1 > plotRight) continue;

    const clampedX2 = Math.min(plotRight, x2);
    const w = Math.max(12, clampedX2 - x1);
    ctx.fillStyle = hexToRgba(colRange, 0.06);
    ctx.fillRect(x1, yH, w, Math.max(2, yL - yH));

    ctx.strokeStyle = hexToRgba(colRange, 0.75);
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 2]);
    ctx.beginPath();
    ctx.moveTo(x1, yH);
    ctx.lineTo(x1 + w, yH);
    ctx.moveTo(x1, yL);
    ctx.lineTo(x1 + w, yL);
    ctx.stroke();

    if (yM != null) {
      ctx.strokeStyle = hexToRgba(colRange, 0.4);
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(x1, yM);
      ctx.lineTo(x1 + w, yM);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    ctx.fillStyle = colRange;
    ctx.textAlign = 'left';
    ctx.fillText('CRH', x1 + 3, yH - 3);
    ctx.fillText('CRL', x1 + 3, yL + 10);

    if (r.sweepTime != null && r.sweepSide) {
      const sx = mapper.timeToX(r.sweepTime);
      if (sx != null && sx <= plotRight) {
        const isBull = r.sweepSide === 'bull';
        ctx.fillStyle = isBull ? colBull : colBear;
        ctx.textAlign = 'center';
        ctx.fillText(
          isBull ? '▲ CRT SWEEP' : '▼ CRT SWEEP',
          sx,
          isBull ? yL + 20 : yH - 12
        );
      }
    }
  }

  ctx.restore();
}

function renderLITOverlay(ctx: CanvasRenderingContext2D, mapper: CanvasMapper, ind: IndicatorInstance) {
  const swingLen = Math.max(2, Number(ind.params.swingLength) || 3);
  const setups = calcLITInducement(mapper.candles, swingLen);
  if (setups.length === 0) return;

  const plotRight = Math.max(80, mapper.width - 78);
  const colIdm = ind.colors.idm || '#FBC02D';
  const colBull = ind.colors.bullPoi || '#26A69A';
  const colBear = ind.colors.bearPoi || '#EF5350';

  ctx.save();
  ctx.font = '600 9px "JetBrains Mono", monospace';

  for (const s of setups) {
    // 1. Inducement (IDM) horizontal liquidity line
    const ix1 = mapper.timeToX(s.idmTime);
    const ix2 = s.sweepTime != null ? mapper.timeToX(s.sweepTime) : plotRight;
    const iy = mapper.priceToY(s.idmPrice);

    if (ix1 != null && iy != null && ix2 != null && ix2 >= 0 && ix1 <= plotRight) {
      ctx.strokeStyle = colIdm;
      ctx.lineWidth = 1.2;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.moveTo(ix1, iy);
      ctx.lineTo(Math.min(plotRight, Math.max(ix1 + 24, ix2)), iy);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = colIdm;
      ctx.textAlign = 'left';
      ctx.fillText(s.swept ? 'IDM SWEPT ✓' : 'IDM (TRAP)', ix1 + 3, s.side === 'bull' ? iy + 10 : iy - 3);
    }

    // 2. Extreme POI behind Inducement
    const px1 = mapper.timeToX(s.poiStartTime);
    const pyTop = mapper.priceToY(s.poiTop);
    const pyBot = mapper.priceToY(s.poiBottom);
    if (pyTop != null && pyBot != null) {
      const left = Math.max(0, px1 ?? 0);
      if (left < plotRight) {
        const col = s.side === 'bull' ? colBull : colBear;
        const h = Math.max(4, Math.abs(pyBot - pyTop));
        const top = Math.min(pyTop, pyBot);
        ctx.fillStyle = hexToRgba(col, s.swept ? 0.2 : 0.1);
        ctx.fillRect(left, top, plotRight - left, h);
        ctx.strokeStyle = hexToRgba(col, 0.65);
        ctx.lineWidth = 1;
        ctx.strokeRect(left, top, plotRight - left, h);
        ctx.fillStyle = col;
        ctx.textAlign = 'right';
        ctx.fillText(s.side === 'bull' ? 'LIT EXTREME POI ↑' : 'LIT EXTREME POI ↓', plotRight - 4, top + 9);
      }
    }
  }

  ctx.restore();
}

export function renderChartOverlay(params: OverlayRenderParams) {
  const {
    ctx,
    mapper,
    timeframe,
    drawings,
    draftDrawing,
    measureDraft,
    selectedDrawingId,
    indicators,
    hideDrawings,
    hideIndicators,
    showSessionBreaks,
    strategyResult,
    replayHoverX,
    zoomBox,
  } = params;

  ctx.clearRect(0, 0, mapper.width, mapper.height);

  // Strictly clip all price-space drawings & smart-money overlays to Pane 0 (main candlestick pane)
  // so nothing ever bleeds into sub-pane oscillators, the time axis, or the right price axis!
  const clipW = mapper.plotWidth ?? Math.max(80, mapper.width - 68);
  const clipH = mapper.plotHeight ?? Math.max(80, mapper.height - 28);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, clipW, clipH);
  ctx.clip();

  // 1. Session Break vertical guides (midnight UTC)
  if (showSessionBreaks && mapper.candles.length > 1) {
    ctx.save();
    ctx.strokeStyle = 'rgba(42, 46, 57, 0.9)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    let prevDay = -1;
    for (const c of mapper.candles) {
      const day = Math.floor(c.time / 86400);
      if (prevDay !== -1 && day !== prevDay) {
        const x = mapper.timeToX(c.time);
        if (x != null && x >= 0 && x <= mapper.width) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, mapper.height);
          ctx.stroke();
        }
      }
      prevDay = day;
    }
    ctx.restore();
  }

  // 2. Overlay Canvas Indicators (Sessions + Market Structure + MSNR/SMC/ICT/CRT/LIT)
  if (!hideIndicators) {
    for (const ind of indicators) {
      if (!ind.visible) continue;
      if (ind.type === 'sessions') {
        renderTradingSessions(ctx, mapper, ind);
      } else if (ind.type === 'market_structure') {
        renderMarketStructure(ctx, mapper, ind);
      } else if (ind.type === 'msnr') {
        renderMSNROverlay(ctx, mapper, ind);
      } else if (ind.type === 'smc_zones') {
        renderSMCOverlay(ctx, mapper, ind);
      } else if (ind.type === 'ict_concepts') {
        renderICTOverlay(ctx, mapper, ind);
      } else if (ind.type === 'crt_ranges') {
        renderCRTOverlay(ctx, mapper, ind);
      } else if (ind.type === 'lit_inducement') {
        renderLITOverlay(ctx, mapper, ind);
      }
    }
  }

  // 3. Automated Strategy Trade Connectors
  if (strategyResult && strategyResult.symbol === mapper.symbol) {
    ctx.save();
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    for (const conn of strategyResult.connectors) {
      const x1 = mapper.timeToX(conn.entryTime);
      const y1 = mapper.priceToY(conn.entryPrice);
      const x2 = mapper.timeToX(conn.exitTime);
      const y2 = mapper.priceToY(conn.exitPrice);
      if (x1 == null || y1 == null || x2 == null || y2 == null) continue;
      ctx.strokeStyle = conn.profit ? 'rgba(38, 166, 154, 0.78)' : 'rgba(239, 83, 80, 0.78)';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 4. User Drawings sorted by zIndex
  if (!hideDrawings) {
    const visibleDrawings = drawings
      .filter((d) => d.visible && d.visibleTimeframes.includes(timeframe))
      .sort((a, b) => a.zIndex - b.zIndex);

    for (const d of visibleDrawings) {
      renderSingleDrawing(ctx, d, mapper, d.id === selectedDrawingId);
    }
  }

  // 5. Draft Drawing in progress
  if (draftDrawing) {
    renderSingleDrawing(ctx, draftDrawing, mapper, true);
  }

  // 6. Live Measure Ruler
  if (measureDraft) {
    renderSingleDrawing(ctx, measureDraft, mapper, false);
  }

  // 7. Zoom Box selection
  if (zoomBox) {
    ctx.save();
    ctx.fillStyle = 'rgba(41, 98, 255, 0.14)';
    ctx.strokeStyle = '#2962FF';
    ctx.lineWidth = 1;
    const x = Math.min(zoomBox.x1, zoomBox.x2);
    const y = Math.min(zoomBox.y1, zoomBox.y2);
    const w = Math.abs(zoomBox.x2 - zoomBox.x1);
    const h = Math.abs(zoomBox.y2 - zoomBox.y1);
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }

  // 8. Bar Replay Scissor Picker vertical cut line
  if (replayHoverX != null) {
    ctx.save();
    ctx.fillStyle = 'rgba(41, 98, 255, 0.09)';
    ctx.fillRect(replayHoverX, 0, mapper.width - replayHoverX, mapper.height);
    ctx.strokeStyle = '#2962FF';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 3]);
    ctx.beginPath();
    ctx.moveTo(replayHoverX, 0);
    ctx.lineTo(replayHoverX, mapper.height);
    ctx.stroke();

    // Label pill at top
    ctx.setLineDash([]);
    ctx.fillStyle = '#2962FF';
    ctx.fillRect(Math.max(4, replayHoverX - 58), 10, 116, 20);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '600 10px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Click to Replay Here', Math.max(62, replayHoverX), 23);
    ctx.restore();
  }

  ctx.restore(); // End Pane 0 clip
}
