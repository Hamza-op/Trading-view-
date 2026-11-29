import { DrawingObject } from '../../data/types';
import { formatPrice } from '../../data/instruments';
import { CanvasMapper, ScreenPoint, hexToRgba } from '../math';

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

  ctx.save();
  const fontSize = style.fontSize || 12;
  const weight = style.bold ? '700' : '500';
  const italic = style.italic ? 'italic ' : '';
  ctx.font = `${italic}${weight} ${fontSize}px "Plus Jakarta Sans", sans-serif`;

  const label = drawing.text || 'Note';

  if (tool === 'text' || tool === 'anchored_text') {
    ctx.fillStyle = style.textColor || '#D1D4DC';
    ctx.textAlign = 'left';
    ctx.fillText(label, p0.x, p0.y);
  } else if (tool === 'price_label') {
    const pxLabel = formatPrice(drawing.points[0].price, mapper.symbol, mapper.invertJpyUsd);
    ctx.font = '600 11px "JetBrains Mono", monospace';
    const tw = ctx.measureText(pxLabel).width + 16;
    ctx.fillStyle = style.strokeColor;
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p0.x + 8, p0.y - 10);
    ctx.lineTo(p0.x + 8 + tw, p0.y - 10);
    ctx.lineTo(p0.x + 8 + tw, p0.y + 10);
    ctx.lineTo(p0.x + 8, p0.y + 10);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'left';
    ctx.fillText(pxLabel, p0.x + 14, p0.y + 4);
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
    const tw = ctx.measureText(label).width + 18;
    ctx.strokeStyle = style.strokeColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p0.x, p0.y - 28);
    ctx.stroke();

    ctx.fillStyle = '#1E222D';
    ctx.fillRect(p0.x - tw / 2, p0.y - 50, tw, 24);
    ctx.strokeRect(p0.x - tw / 2, p0.y - 50, tw, 24);
    ctx.fillStyle = '#D1D4DC';
    ctx.textAlign = 'center';
    ctx.fillText(label, p0.x, p0.y - 34);
  } else if (tool === 'note' || tool === 'price_note' || tool === 'callout') {
    const boxPos = p1 ?? { x: p0.x + 28, y: p0.y - 28 };
    const textContent =
      tool === 'price_note'
        ? `${formatPrice(drawing.points[0].price, mapper.symbol, mapper.invertJpyUsd)} · ${label}`
        : label;
    const tw = ctx.measureText(textContent).width + 18;
    const bh = 24;

    // Leader line
    ctx.strokeStyle = style.strokeColor;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(boxPos.x, boxPos.y);
    ctx.stroke();

    ctx.fillStyle = style.strokeColor;
    ctx.beginPath();
    ctx.arc(p0.x, p0.y, 3.5, 0, Math.PI * 2);
    ctx.fill();

    // Box
    ctx.fillStyle = hexToRgba(style.fillColor, 0.25);
    ctx.fillRect(boxPos.x, boxPos.y - bh / 2, tw, bh);
    ctx.fillStyle = 'rgba(30, 34, 45, 0.92)';
    ctx.fillRect(boxPos.x, boxPos.y - bh / 2, tw, bh);
    ctx.strokeStyle = style.strokeColor;
    ctx.strokeRect(boxPos.x, boxPos.y - bh / 2, tw, bh);

    ctx.fillStyle = style.textColor || '#D1D4DC';
    ctx.textAlign = 'left';
    ctx.fillText(textContent, boxPos.x + 9, boxPos.y + 4);
  }

  ctx.restore();
}
