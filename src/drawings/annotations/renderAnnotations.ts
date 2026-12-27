import { DrawingObject } from '../../data/types';
import { formatPrice } from '../../data/instruments';
import { CanvasMapper, ScreenPoint } from '../math';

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

export function renderAnnotationDrawing(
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

  ctx.save();
  const fontSize = style.fontSize || 12;
  const weight = style.bold ? '700' : '500';
  const italic = style.italic ? 'italic ' : '';
  const lineHeight = fontSize * 1.25;
  ctx.font = `${italic}${weight} ${fontSize}px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
  ctx.setLineDash([]);

  const label = drawing.text || 'Note';

  if (tool === 'text' || tool === 'anchored_text') {
    ctx.fillStyle = style.textColor || '#DBDBDB';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    const lines = label.split('\n');
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], p0.x, p0.y + i * lineHeight);
    }
  } else if (tool === 'price_label' && drawing.points[0]) {
    const pxLabel = formatPrice(drawing.points[0].price, mapper.symbol, mapper.invertJpyUsd);
    ctx.font = '600 11px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const tw = ctx.measureText(pxLabel).width + 16;
    const flipLeft = p0.x + 8 + tw > plotW - 4;
    ctx.fillStyle = style.strokeColor;
    ctx.beginPath();
    if (flipLeft) {
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p0.x - 8, p0.y - 10);
      ctx.lineTo(p0.x - 8 - tw, p0.y - 10);
      ctx.lineTo(p0.x - 8 - tw, p0.y + 10);
      ctx.lineTo(p0.x - 8, p0.y + 10);
    } else {
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p0.x + 8, p0.y - 10);
      ctx.lineTo(p0.x + 8 + tw, p0.y - 10);
      ctx.lineTo(p0.x + 8 + tw, p0.y + 10);
      ctx.lineTo(p0.x + 8, p0.y + 10);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = flipLeft ? 'right' : 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(pxLabel, flipLeft ? p0.x - 14 : p0.x + 14, p0.y + 0.5);
  } else if (tool === 'flag_mark') {
    ctx.strokeStyle = style.strokeColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p0.x, p0.y - 26);
    ctx.stroke();

    ctx.fillStyle = style.strokeColor;
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y - 26);
    ctx.lineTo(p0.x + 18, p0.y - 20);
    ctx.lineTo(p0.x, p0.y - 13);
    ctx.closePath();
    ctx.fill();
  } else if (tool === 'signpost') {
    const lines = label.split('\n');
    const maxW = lines.reduce((m, ln) => Math.max(m, ctx.measureText(ln).width), 0);
    const tw = maxW + 20;
    const bh = Math.max(24, lines.length * lineHeight + 10);
    const bx = Math.max(4, Math.min(plotW - tw - 4, p0.x - tw / 2));
    const by = Math.max(4, p0.y - 28 - bh);
    ctx.strokeStyle = style.strokeColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p0.x, by + bh);
    ctx.stroke();

    ctx.fillStyle = '#1E1E1E';
    drawRoundedRectPath(ctx, bx, by, tw, bh, 4);
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = style.textColor || '#F2F2F2';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const startY = by + bh / 2 - ((lines.length - 1) * lineHeight) / 2;
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], bx + tw / 2, startY + i * lineHeight + 0.5);
    }
  } else if (tool === 'note' || tool === 'price_note' || tool === 'callout') {
    const rawBoxPos = p1 ?? { x: p0.x + 28, y: p0.y - 28 };
    const textContent =
      tool === 'price_note' && drawing.points[0]
        ? `${formatPrice(drawing.points[0].price, mapper.symbol, mapper.invertJpyUsd)} · ${label}`
        : label;
    const lines = textContent.split('\n');
    const maxW = lines.reduce((m, ln) => Math.max(m, ctx.measureText(ln).width), 0);
    const tw = maxW + 18;
    const bh = Math.max(24, lines.length * lineHeight + 10);
    const bx = Math.max(4, Math.min(plotW - tw - 4, rawBoxPos.x));
    const by = Math.max(bh / 2 + 4, Math.min(plotH - bh / 2 - 4, rawBoxPos.y));

    // Leader line
    ctx.strokeStyle = style.strokeColor;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(bx, by);
    ctx.stroke();

    ctx.fillStyle = style.strokeColor;
    ctx.beginPath();
    ctx.arc(p0.x, p0.y, 3.5, 0, Math.PI * 2);
    ctx.fill();

    // Rounded callout card
    ctx.fillStyle = 'rgba(30, 34, 45, 0.95)';
    drawRoundedRectPath(ctx, bx, by - bh / 2, tw, bh, 4);
    ctx.fill();
    ctx.strokeStyle = style.strokeColor;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = style.textColor || '#F2F2F2';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const startY = by - ((lines.length - 1) * lineHeight) / 2;
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], bx + 9, startY + i * lineHeight + 0.5);
    }
  } else if (tool === 'pin') {
    const color = style.strokeColor || '#2962FF';
    // Pin needle anchored at p0
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p0.x, p0.y - 14);
    ctx.stroke();

    // Pin base collar
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(p0.x, p0.y - 14, 7, 3, 0, 0, Math.PI * 2);
    ctx.fill();

    // Pin head
    ctx.beginPath();
    ctx.arc(p0.x, p0.y - 22, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.beginPath();
    ctx.arc(p0.x - 2, p0.y - 24, 2, 0, Math.PI * 2);
    ctx.fill();

    // Compact label pill if text is set
    if (drawing.text && drawing.text.trim()) {
      const txt = drawing.text.trim();
      ctx.font = `600 ${Math.max(10, fontSize - 1)}px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
      const tw = ctx.measureText(txt).width + 12;
      const bx = Math.max(4, Math.min(plotW - tw - 4, p0.x - tw / 2));
      const by = Math.max(4, p0.y - 50);
      ctx.fillStyle = 'rgba(30, 34, 45, 0.94)';
      drawRoundedRectPath(ctx, bx, by, tw, 19, 4);
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = style.textColor || '#F2F2F2';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(txt, bx + tw / 2, by + 10);
    }
  } else if (tool === 'comment') {
    const color = style.strokeColor || '#2962FF';
    const textContent = drawing.text?.trim() || 'Comment';
    const lines = textContent.split('\n');
    const maxW = lines.reduce((m, ln) => Math.max(m, ctx.measureText(ln).width), 0);
    const tw = Math.max(48, maxW + 18);
    const bh = Math.max(26, lines.length * lineHeight + 12);
    const bx = Math.max(4, Math.min(plotW - tw - 4, p0.x - 16));
    const by = Math.max(4, p0.y - bh - 10);
    const tailX = Math.max(bx + 10, Math.min(bx + tw - 10, p0.x));

    // Speech bubble background + tail
    ctx.fillStyle = 'rgba(30, 34, 45, 0.96)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(bx + 6, by);
    ctx.lineTo(bx + tw - 6, by);
    ctx.quadraticCurveTo(bx + tw, by, bx + tw, by + 6);
    ctx.lineTo(bx + tw, by + bh - 6);
    ctx.quadraticCurveTo(bx + tw, by + bh, bx + tw - 6, by + bh);
    ctx.lineTo(tailX + 6, by + bh);
    ctx.lineTo(p0.x, p0.y);
    ctx.lineTo(tailX - 4, by + bh);
    ctx.lineTo(bx + 6, by + bh);
    ctx.quadraticCurveTo(bx, by + bh, bx, by + bh - 6);
    ctx.lineTo(bx, by + 6);
    ctx.quadraticCurveTo(bx, by, bx + 6, by);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = style.textColor || '#F2F2F2';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const startY = by + bh / 2 - ((lines.length - 1) * lineHeight) / 2;
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], bx + 9, startY + i * lineHeight + 0.5);
    }
  }

  ctx.restore();
}
