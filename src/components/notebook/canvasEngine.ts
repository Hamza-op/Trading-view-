import type {
  CanvasAnchorPoint,
  CanvasShape,
  CapturedCandleClip,
} from '../../data/notebookTypes';
import { formatPrice } from '../../data/instruments';

const CANVAS_FONT = '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

export interface CandleViewportMetrics {
  width: number;
  height: number;
  plotLeft: number;
  plotTop: number;
  plotWidth: number;
  plotHeight: number;
  startIndex: number;
  endIndex: number;
  visibleCount: number;
  minPrice: number;
  maxPrice: number;
  barPitch: number;
}

export function hexToRgbaSafe(hex: string, alpha: number): string {
  const clean = (hex || '#2962FF').replace('#', '').trim();
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean.padEnd(6, '0').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) || 41;
  const g = parseInt(full.slice(2, 4), 16) || 98;
  const b = parseInt(full.slice(4, 6), 16) || 255;
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

export function computeCandleViewport(
  clip: CapturedCandleClip,
  width: number,
  height: number
): CandleViewportMetrics {
  const axisW = clip.showPriceAxis ? 68 : 12;
  const timeH = clip.showTimeAxis ? 24 : 10;
  const plotLeft = 10;
  const plotTop = 14;
  const plotWidth = Math.max(60, width - plotLeft - axisW);
  const plotHeight = Math.max(60, height - plotTop - timeH);

  const maxIdx = Math.max(0, clip.candles.length - 1);
  const startIndex = Math.max(0, Math.min(maxIdx, clip.trimStart));
  const rawEnd = Math.max(startIndex, Math.min(maxIdx, clip.trimEnd));
  const endIndex =
    clip.replayIndex != null
      ? Math.max(startIndex, Math.min(rawEnd, clip.replayIndex))
      : rawEnd;

  // Compute price bounds across the full trimmed window so step-replay doesn't wildly jump scale
  let minP = Infinity;
  let maxP = -Infinity;
  for (let i = startIndex; i <= rawEnd; i++) {
    const c = clip.candles[i];
    if (!c) continue;
    if (c.low < minP) minP = c.low;
    if (c.high > maxP) maxP = c.high;
  }
  if (!Number.isFinite(minP) || !Number.isFinite(maxP)) {
    minP = 0;
    maxP = 1;
  }
  const span = Math.max(1e-6, maxP - minP);
  const pad = span * 0.12;
  const visibleCount = Math.max(1, rawEnd - startIndex + 1);
  const barPitch = plotWidth / Math.max(1, visibleCount);

  return {
    width,
    height,
    plotLeft,
    plotTop,
    plotWidth,
    plotHeight,
    startIndex,
    endIndex,
    visibleCount,
    minPrice: minP - pad,
    maxPrice: maxP + pad,
    barPitch,
  };
}

/** Convert candle-space (barIndex relative to clip.candles, price) -> screen pixels */
export function barPriceToScreen(
  pt: CanvasAnchorPoint,
  vp: CandleViewportMetrics
): { x: number; y: number } {
  const relBar = pt.x - vp.startIndex;
  const x = vp.plotLeft + (relBar + 0.5) * vp.barPitch;
  const priceSpan = Math.max(1e-9, vp.maxPrice - vp.minPrice);
  const normY = (vp.maxPrice - pt.y) / priceSpan;
  const y = vp.plotTop + normY * vp.plotHeight;
  return { x, y };
}

/** Convert screen pixels -> candle-space (fractional barIndex, exact price) */
export function screenToBarPrice(
  sx: number,
  sy: number,
  vp: CandleViewportMetrics
): CanvasAnchorPoint {
  const relBar = (sx - vp.plotLeft) / Math.max(1e-6, vp.barPitch) - 0.5;
  const x = vp.startIndex + relBar;
  const normY = (sy - vp.plotTop) / Math.max(1e-6, vp.plotHeight);
  const y = vp.maxPrice - normY * (vp.maxPrice - vp.minPrice);
  return { x, y };
}

function drawRoundedRect(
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

function formatAxisTime(tsSec: number, spanSec: number): string {
  const d = new Date(tsSec * 1000);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (spanSec > 86400 * 3) {
    return `${d.getUTCDate()} ${months[d.getUTCMonth()]}`;
  }
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${hh}:${mm}`;
}

export function renderCandleClipLayer(
  ctx: CanvasRenderingContext2D,
  clip: CapturedCandleClip,
  vp: CandleViewportMetrics,
  hoverScreen?: { x: number; y: number } | null
) {
  const { plotLeft, plotTop, plotWidth, plotHeight, width, height } = vp;

  // Obsidian chart background
  ctx.fillStyle = '#0F1115';
  ctx.fillRect(0, 0, width, height);

  // Subtle horizontal + vertical grid
  if (clip.showGrid) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
    ctx.lineWidth = 1;
    const hSteps = 5;
    for (let i = 0; i <= hSteps; i++) {
      const y = Math.round(plotTop + (plotHeight / hSteps) * i) + 0.5;
      ctx.beginPath();
      ctx.moveTo(plotLeft, y);
      ctx.lineTo(plotLeft + plotWidth, y);
      ctx.stroke();
    }
    const vSteps = Math.min(8, Math.max(3, Math.floor(plotWidth / 95)));
    for (let i = 0; i <= vSteps; i++) {
      const x = Math.round(plotLeft + (plotWidth / vSteps) * i) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, plotTop);
      ctx.lineTo(x, plotTop + plotHeight);
      ctx.stroke();
    }
  }

  // Right price axis
  if (clip.showPriceAxis) {
    const axisX = plotLeft + plotWidth;
    ctx.fillStyle = '#12141A';
    ctx.fillRect(axisX, 0, width - axisX, height);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(axisX) + 0.5, 0);
    ctx.lineTo(Math.round(axisX) + 0.5, height);
    ctx.stroke();

    const hSteps = 5;
    ctx.font = `500 10px ${CANVAS_FONT}`;
    ctx.fillStyle = '#8B909B';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= hSteps; i++) {
      const y = plotTop + (plotHeight / hSteps) * i;
      const p = vp.maxPrice - ((vp.maxPrice - vp.minPrice) * i) / hSteps;
      ctx.fillText(formatPrice(p, clip.symbol, clip.invertJpyUsd), axisX + 7, y);
    }
  }

  // Bottom time axis
  if (clip.showTimeAxis && clip.candles.length > 0) {
    const axisY = plotTop + plotHeight;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, Math.round(axisY) + 0.5);
    ctx.lineTo(width, Math.round(axisY) + 0.5);
    ctx.stroke();

    const firstC = clip.candles[vp.startIndex];
    const lastC = clip.candles[Math.min(clip.candles.length - 1, clip.trimEnd)];
    const spanSec = firstC && lastC ? Math.max(60, lastC.time - firstC.time) : 3600;
    const labelCount = Math.min(6, Math.max(2, Math.floor(plotWidth / 120)));
    ctx.font = `500 9.5px ${CANVAS_FONT}`;
    ctx.fillStyle = '#787E8C';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < labelCount; i++) {
      const frac = labelCount === 1 ? 0.5 : i / (labelCount - 1);
      const barIdx = Math.round(vp.startIndex + frac * Math.max(0, vp.visibleCount - 1));
      const c = clip.candles[barIdx];
      if (!c) continue;
      const sx = barPriceToScreen({ x: barIdx, y: c.close }, vp).x;
      const clampedX = Math.max(plotLeft + 34, Math.min(plotLeft + plotWidth - 34, sx));
      ctx.fillText(formatAxisTime(c.time, spanSec), clampedX, axisY + 12);
    }
  }

  // Clip plot region for imported lines, spotlights & candles
  ctx.save();
  ctx.beginPath();
  ctx.rect(plotLeft, plotTop, plotWidth, plotHeight);
  ctx.clip();

  // Imported chart drawings (FVG zones, horizontal levels, trendlines)
  if (clip.importedLines && clip.importedLines.length > 0) {
    for (const ln of clip.importedLines) {
      if (ln.kind === 'hline') {
        const pt = barPriceToScreen({ x: ln.p1Bar, y: ln.p1Price }, vp);
        ctx.strokeStyle = hexToRgbaSafe(ln.color, 0.65);
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(Math.max(plotLeft, pt.x), Math.round(pt.y) + 0.5);
        ctx.lineTo(plotLeft + plotWidth, Math.round(pt.y) + 0.5);
        ctx.stroke();
        ctx.setLineDash([]);
        if (ln.label) {
          ctx.font = `600 9.5px ${CANVAS_FONT}`;
          ctx.fillStyle = ln.color;
          ctx.textAlign = 'right';
          ctx.textBaseline = 'bottom';
          ctx.fillText(ln.label, plotLeft + plotWidth - 6, pt.y - 3);
        }
      } else if (ln.kind === 'trend' && ln.p2Bar != null && ln.p2Price != null) {
        const a = barPriceToScreen({ x: ln.p1Bar, y: ln.p1Price }, vp);
        const b = barPriceToScreen({ x: ln.p2Bar, y: ln.p2Price }, vp);
        ctx.strokeStyle = hexToRgbaSafe(ln.color, 0.8);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      } else if (ln.kind === 'zone' && ln.p2Bar != null && ln.p2Price != null) {
        const a = barPriceToScreen({ x: ln.p1Bar, y: ln.p1Price }, vp);
        const b = barPriceToScreen({ x: ln.p2Bar, y: ln.p2Price }, vp);
        const rx = Math.min(a.x, b.x);
        const ry = Math.min(a.y, b.y);
        const rw = Math.max(4, Math.abs(b.x - a.x));
        const rh = Math.max(4, Math.abs(b.y - a.y));
        ctx.fillStyle = hexToRgbaSafe(ln.color, 0.16);
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeStyle = hexToRgbaSafe(ln.color, 0.55);
        ctx.lineWidth = 1;
        ctx.strokeRect(rx + 0.5, ry + 0.5, rw - 1, rh - 1);
      }
    }
  }

  // Spotlight vertical highlights behind candles
  const bodyW = Math.max(2, Math.min(24, Math.floor(vp.barPitch * 0.68)));
  for (let sIdx = 0; sIdx < clip.spotlightCandles.length; sIdx++) {
    const sp = clip.spotlightCandles[sIdx];
    if (sp.index < vp.startIndex || sp.index > vp.endIndex) continue;
    const c = clip.candles[sp.index];
    if (!c) continue;
    const hiPt = barPriceToScreen({ x: sp.index, y: c.high }, vp);
    const bandW = Math.max(bodyW + 10, vp.barPitch);
    ctx.fillStyle = hexToRgbaSafe(sp.color, 0.14);
    ctx.fillRect(hiPt.x - bandW / 2, plotTop, bandW, plotHeight);
    ctx.strokeStyle = hexToRgbaSafe(sp.color, 0.48);
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(Math.round(hiPt.x) + 0.5, plotTop);
    ctx.lineTo(Math.round(hiPt.x) + 0.5, plotTop + plotHeight);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Exact Vector OHLC Candlesticks
  for (let i = vp.startIndex; i <= vp.endIndex; i++) {
    const c = clip.candles[i];
    if (!c) continue;
    const isUp = c.close >= c.open;
    const color = isUp ? clip.upColor : clip.downColor;
    const xCenter = Math.round(barPriceToScreen({ x: i, y: c.open }, vp).x) + 0.5;
    const yO = barPriceToScreen({ x: i, y: c.open }, vp).y;
    const yC = barPriceToScreen({ x: i, y: c.close }, vp).y;
    const yH = barPriceToScreen({ x: i, y: c.high }, vp).y;
    const yL = barPriceToScreen({ x: i, y: c.low }, vp).y;

    // Wick
    ctx.strokeStyle = color;
    ctx.lineWidth = bodyW >= 8 ? 1.3 : 1;
    ctx.beginPath();
    ctx.moveTo(xCenter, yH);
    ctx.lineTo(xCenter, yL);
    ctx.stroke();

    // Body
    const top = Math.min(yO, yC);
    const bodyH = Math.max(1.5, Math.abs(yC - yO));
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(xCenter - bodyW / 2), top, bodyW, bodyH);
  }

  // Numbered spotlight pills rendered cleanly ON TOP of candlesticks
  for (let sIdx = 0; sIdx < clip.spotlightCandles.length; sIdx++) {
    const sp = clip.spotlightCandles[sIdx];
    if (sp.index < vp.startIndex || sp.index > vp.endIndex) continue;
    const c = clip.candles[sp.index];
    if (!c) continue;
    const hiPt = barPriceToScreen({ x: sp.index, y: c.high }, vp);
    const tagText = `${sIdx + 1}. ${sp.label}`;
    ctx.font = `600 10px ${CANVAS_FONT}`;
    const tw = ctx.measureText(tagText).width + 14;
    const tx = Math.max(plotLeft + 4, Math.min(plotLeft + plotWidth - tw - 4, hiPt.x - tw / 2));
    const ty = Math.max(plotTop + 4, hiPt.y - 26);
    ctx.fillStyle = 'rgba(20, 22, 27, 0.96)';
    drawRoundedRect(ctx, tx, ty, tw, 19, 5);
    ctx.fill();
    ctx.strokeStyle = sp.color;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#F8FAFC';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tagText, tx + tw / 2, ty + 10);
  }

  // Hover crosshair + OHLC inspection pill
  if (
    hoverScreen &&
    hoverScreen.x >= plotLeft &&
    hoverScreen.x <= plotLeft + plotWidth &&
    hoverScreen.y >= plotTop &&
    hoverScreen.y <= plotTop + plotHeight
  ) {
    const bp = screenToBarPrice(hoverScreen.x, hoverScreen.y, vp);
    const barIdx = Math.max(vp.startIndex, Math.min(vp.endIndex, Math.round(bp.x)));
    const hc = clip.candles[barIdx];
    if (hc) {
      const snappedX = Math.round(barPriceToScreen({ x: barIdx, y: hc.close }, vp).x) + 0.5;
      const hy = Math.round(hoverScreen.y) + 0.5;
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.25)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(snappedX, plotTop);
      ctx.lineTo(snappedX, plotTop + plotHeight);
      ctx.moveTo(plotLeft, hy);
      ctx.lineTo(plotLeft + plotWidth, hy);
      ctx.stroke();
      ctx.setLineDash([]);

      // Top-left OHLC readout badge
      const isUp = hc.close >= hc.open;
      const fmt = (v: number) => formatPrice(v, clip.symbol, clip.invertJpyUsd);
      const chgPct = hc.open > 0 ? ((hc.close - hc.open) / hc.open) * 100 : 0;
      const txt = `#${barIdx - vp.startIndex + 1}  O ${fmt(hc.open)}  H ${fmt(hc.high)}  L ${fmt(hc.low)}  C ${fmt(hc.close)}  (${chgPct >= 0 ? '+' : ''}${chgPct.toFixed(2)}%)`;
      ctx.font = `600 10px ${CANVAS_FONT}`;
      const tw = ctx.measureText(txt).width + 14;
      ctx.fillStyle = 'rgba(20, 22, 27, 0.92)';
      drawRoundedRect(ctx, plotLeft + 6, plotTop + 6, tw, 20, 5);
      ctx.fill();
      ctx.strokeStyle = isUp ? 'rgba(16, 185, 129, 0.5)' : 'rgba(242, 54, 69, 0.5)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#E2E8F0';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(txt, plotLeft + 13, plotTop + 16.5);
    }
  }

  ctx.restore();
}

export function renderCanvasShapes(
  ctx: CanvasRenderingContext2D,
  shapes: CanvasShape[],
  project: (pt: CanvasAnchorPoint) => { x: number; y: number },
  selectedShapeId: string | null = null
) {
  for (const sh of shapes) {
    if (!sh.points || sh.points.length === 0) continue;
    const pts = sh.points.map(project);
    const isSel = sh.id === selectedShapeId;

    ctx.save();
    const alpha = sh.opacity ?? (sh.kind === 'highlighter' ? 0.34 : 1);
    ctx.globalAlpha = Math.max(0.08, Math.min(1, alpha));
    ctx.strokeStyle = sh.color;
    ctx.fillStyle = sh.color;
    ctx.lineWidth = sh.strokeWidth || 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (sh.lineStyle === 'dashed') ctx.setLineDash([6, 4]);
    else if (sh.lineStyle === 'dotted') ctx.setLineDash([2, 4]);
    else ctx.setLineDash([]);

    if (sh.kind === 'pen' || sh.kind === 'highlighter') {
      ctx.lineWidth = sh.kind === 'highlighter' ? Math.max(12, sh.strokeWidth * 5) : sh.strokeWidth;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      if (pts.length === 1) {
        ctx.lineTo(pts[0].x + 0.5, pts[0].y + 0.5);
      } else if (pts.length === 2) {
        ctx.lineTo(pts[1].x, pts[1].y);
      } else {
        for (let i = 1; i < pts.length - 1; i++) {
          const mx = (pts[i].x + pts[i + 1].x) / 2;
          const my = (pts[i].y + pts[i + 1].y) / 2;
          ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
        }
        const last = pts[pts.length - 1];
        ctx.lineTo(last.x, last.y);
      }
      ctx.stroke();
    } else if ((sh.kind === 'line' || sh.kind === 'arrow' || sh.kind === 'curved_arrow') && pts.length >= 2) {
      const a = pts[0];
      const b = pts[pts.length - 1];
      let endAngle = Math.atan2(b.y - a.y, b.x - a.x);

      ctx.beginPath();
      if (sh.kind === 'curved_arrow') {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const cx = (a.x + b.x) / 2 - dy * 0.24;
        const cy = (a.y + b.y) / 2 + dx * 0.24;
        ctx.moveTo(a.x, a.y);
        ctx.quadraticCurveTo(cx, cy, b.x, b.y);
        endAngle = Math.atan2(b.y - cy, b.x - cx);
      } else {
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      ctx.stroke();

      if (sh.kind === 'arrow' || sh.kind === 'curved_arrow') {
        ctx.setLineDash([]);
        const head = Math.max(9, sh.strokeWidth * 4);
        ctx.beginPath();
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(b.x - Math.cos(endAngle - 0.45) * head, b.y - Math.sin(endAngle - 0.45) * head);
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(b.x - Math.cos(endAngle + 0.45) * head, b.y - Math.sin(endAngle + 0.45) * head);
        ctx.stroke();
      }

      if (sh.text && sh.text.trim()) {
        ctx.setLineDash([]);
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2 - 12;
        ctx.font = `700 10px ${CANVAS_FONT}`;
        const tw = ctx.measureText(sh.text.trim()).width + 12;
        ctx.fillStyle = 'rgba(20, 22, 27, 0.94)';
        drawRoundedRect(ctx, mx - tw / 2, my - 9, tw, 18, 4);
        ctx.fill();
        ctx.strokeStyle = hexToRgbaSafe(sh.color, 0.75);
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = sh.color;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(sh.text.trim(), mx, my + 0.5);
      }
    } else if (sh.kind === 'zone' && pts.length >= 2) {
      const a = pts[0];
      const b = pts[pts.length - 1];
      const rx = Math.min(a.x, b.x);
      const ry = Math.min(a.y, b.y);
      const rw = Math.max(4, Math.abs(b.x - a.x));
      const rh = Math.max(4, Math.abs(b.y - a.y));

      ctx.fillStyle = hexToRgbaSafe(sh.fillColor || sh.color, 0.18);
      drawRoundedRect(ctx, rx, ry, rw, rh, 3);
      ctx.fill();
      ctx.strokeStyle = hexToRgbaSafe(sh.color, 0.85);
      ctx.lineWidth = Math.max(1.2, sh.strokeWidth * 0.75);
      ctx.stroke();

      // Optional 50% CE equilibrium midline (for FVG / Order Blocks)
      if (sh.showMidline) {
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = hexToRgbaSafe(sh.color, 0.7);
        ctx.lineWidth = 1;
        const midY = Math.round(ry + rh / 2) + 0.5;
        ctx.beginPath();
        ctx.moveTo(rx, midY);
        ctx.lineTo(rx + rw, midY);
        ctx.stroke();
        ctx.restore();
      }

      if (sh.text && sh.text.trim()) {
        ctx.setLineDash([]);
        ctx.font = `700 10px ${CANVAS_FONT}`;
        const label = sh.text.trim();
        const tw = ctx.measureText(label).width + 10;
        ctx.fillStyle = 'rgba(20, 22, 27, 0.9)';
        drawRoundedRect(ctx, rx + 5, ry + 5, tw, 17, 4);
        ctx.fill();
        ctx.fillStyle = sh.color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, rx + 10, ry + 14);
      }
    } else if (sh.kind === 'ellipse' && pts.length >= 2) {
      const a = pts[0];
      const b = pts[pts.length - 1];
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      const radX = Math.max(4, Math.abs(b.x - a.x) / 2);
      const radY = Math.max(4, Math.abs(b.y - a.y) / 2);
      ctx.fillStyle = hexToRgbaSafe(sh.color, 0.12);
      ctx.beginPath();
      ctx.ellipse(cx, cy, radX, radY, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (sh.kind === 'text') {
      const a = pts[0];
      const txt = sh.text?.trim() || 'Note';
      ctx.setLineDash([]);
      ctx.font = `600 12px ${CANVAS_FONT}`;
      const lines = txt.split('\n');
      const maxW = Math.max(...lines.map((l) => ctx.measureText(l).width));
      const padX = 8;
      const padY = 5;
      const lineH = 16;
      const boxH = lines.length * lineH + padY * 2;
      ctx.fillStyle = 'rgba(20, 22, 27, 0.92)';
      drawRoundedRect(ctx, a.x - padX, a.y - padY, maxW + padX * 2, boxH, 6);
      ctx.fill();
      ctx.strokeStyle = hexToRgbaSafe(sh.color, 0.55);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = sh.color;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      lines.forEach((ln, idx) => ctx.fillText(ln, a.x, a.y + idx * lineH));
    } else if (sh.kind === 'sticky_note') {
      const a = pts[0];
      const txt = sh.text?.trim() || 'Logic Note';
      ctx.setLineDash([]);
      ctx.font = `500 11.5px ${CANVAS_FONT}`;
      const lines = txt.split('\n');
      const w = Math.max(128, Math.max(...lines.map((l) => ctx.measureText(l).width)) + 24);
      const h = Math.max(64, lines.length * 16 + 26);
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 3;
      ctx.fillStyle = '#191C23';
      drawRoundedRect(ctx, a.x, a.y, w, h, 8);
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      ctx.strokeStyle = hexToRgbaSafe(sh.color, 0.72);
      ctx.lineWidth = 1.2;
      ctx.stroke();
      // Top accent ribbon
      ctx.fillStyle = sh.color;
      ctx.fillRect(a.x + 1, a.y + 1, w - 2, 3);
      ctx.fillStyle = '#E2E8F0';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      lines.forEach((ln, idx) => ctx.fillText(ln, a.x + 10, a.y + 12 + idx * 16));
    } else if (sh.kind === 'step_badge') {
      const a = pts[0];
      const num = sh.stepNumber ?? 1;
      ctx.setLineDash([]);
      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowBlur = 8;
      ctx.fillStyle = sh.color;
      ctx.beginPath();
      ctx.arc(a.x, a.y, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#0F1115';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 11px ${CANVAS_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(num), a.x, a.y + 0.5);

      if (sh.text && sh.text.trim()) {
        const label = sh.text.trim();
        ctx.font = `600 10.5px ${CANVAS_FONT}`;
        const tw = ctx.measureText(label).width + 12;
        const bx = a.x + 15;
        const by = a.y - 10;
        ctx.fillStyle = 'rgba(20, 22, 27, 0.94)';
        drawRoundedRect(ctx, bx, by, tw, 20, 5);
        ctx.fill();
        ctx.strokeStyle = hexToRgbaSafe(sh.color, 0.6);
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = '#F8FAFC';
        ctx.textAlign = 'left';
        ctx.fillText(label, bx + 6, a.y + 0.5);
      }
    } else if (sh.kind === 'ideal_candle' && pts.length >= 2) {
      // Schematic textbook candle for explaining structure / engulfing / displacement models
      const a = pts[0];
      const b = pts[pts.length - 1];
      const rx = Math.min(a.x, b.x);
      const ry = Math.min(a.y, b.y);
      const rw = Math.max(16, Math.abs(b.x - a.x));
      const rh = Math.max(28, Math.abs(b.y - a.y));
      const bull = sh.idealCandle ? sh.idealCandle.bullish : b.y < a.y;
      const col = bull ? '#089981' : '#F23645';
      const openR = sh.idealCandle?.openRatio ?? (bull ? 0.72 : 0.22);
      const closeR = sh.idealCandle?.closeRatio ?? (bull ? 0.22 : 0.72);
      const bodyTop = ry + Math.min(openR, closeR) * rh;
      const bodyBot = ry + Math.max(openR, closeR) * rh;
      const cx = Math.round(rx + rw / 2) + 0.5;
      const bodyW = Math.max(10, Math.min(38, rw * 0.7));

      ctx.setLineDash([]);
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, ry);
      ctx.lineTo(cx, ry + rh);
      ctx.stroke();

      ctx.fillStyle = col;
      drawRoundedRect(ctx, cx - bodyW / 2, bodyTop, bodyW, Math.max(6, bodyBot - bodyTop), 2);
      ctx.fill();

      if (sh.text && sh.text.trim()) {
        ctx.font = `600 9.5px ${CANVAS_FONT}`;
        ctx.fillStyle = '#CBD5E1';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(sh.text.trim(), cx, ry + rh + 4);
      }
    }

    // Selection outline & endpoint handles
    if (isSel) {
      ctx.globalAlpha = 1;
      ctx.setLineDash([]);
      const endpoints =
        sh.kind === 'pen' || sh.kind === 'highlighter'
          ? [pts[0], pts[pts.length - 1]]
          : pts.slice(0, 2);
      for (const ep of endpoints) {
        ctx.fillStyle = '#111318';
        ctx.strokeStyle = '#2962FF';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(ep.x, ep.y, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    ctx.restore();
  }
}

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function hitTestCanvasShape(
  shapes: CanvasShape[],
  sx: number,
  sy: number,
  project: (pt: CanvasAnchorPoint) => { x: number; y: number },
  tolerance = 10
): CanvasShape | null {
  for (let i = shapes.length - 1; i >= 0; i--) {
    const sh = shapes[i];
    if (!sh.points || sh.points.length === 0) continue;
    const pts = sh.points.map(project);

    if (sh.kind === 'pen' || sh.kind === 'highlighter') {
      for (let j = 0; j < pts.length - 1; j++) {
        if (distToSegment(sx, sy, pts[j].x, pts[j].y, pts[j + 1].x, pts[j + 1].y) <= tolerance + sh.strokeWidth) {
          return sh;
        }
      }
    } else if (sh.kind === 'line' || sh.kind === 'arrow' || sh.kind === 'curved_arrow') {
      if (pts.length >= 2 && distToSegment(sx, sy, pts[0].x, pts[0].y, pts[1].x, pts[1].y) <= tolerance + 4) {
        return sh;
      }
    } else if (sh.kind === 'zone' || sh.kind === 'ellipse' || sh.kind === 'ideal_candle') {
      if (pts.length >= 2) {
        const minX = Math.min(pts[0].x, pts[1].x) - tolerance;
        const maxX = Math.max(pts[0].x, pts[1].x) + tolerance;
        const minY = Math.min(pts[0].y, pts[1].y) - tolerance;
        const maxY = Math.max(pts[0].y, pts[1].y) + tolerance;
        if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) return sh;
      }
    } else if (sh.kind === 'step_badge') {
      if (Math.hypot(sx - pts[0].x, sy - pts[0].y) <= 16) return sh;
    } else if (sh.kind === 'text' || sh.kind === 'sticky_note') {
      const w = sh.kind === 'sticky_note' ? 160 : 120;
      const h = sh.kind === 'sticky_note' ? 76 : 32;
      if (sx >= pts[0].x - 10 && sx <= pts[0].x + w && sy >= pts[0].y - 10 && sy <= pts[0].y + h) {
        return sh;
      }
    }
  }
  return null;
}

export function translateCanvasShape(
  sh: CanvasShape,
  dx: number,
  dy: number
): CanvasShape {
  return {
    ...sh,
    points: sh.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
  };
}
