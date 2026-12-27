import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Check, Layers, Scissors, Sparkles, X } from 'lucide-react';
import type { Candle, CapturedCandleClip, DrawingObject, SymbolId, Timeframe } from '../../data/types';
import type { ImportedChartLine } from '../../data/notebookTypes';
import { INSTRUMENTS } from '../../data/instruments';
import { MAX_CAPTURED_CANDLES, nextNotebookId, sanitizeCandlesForClip } from '../../data/notebookTemplates';

export function buildCandleClipFromRange(params: {
  allCandles: Candle[];
  fromTime: number;
  toTime: number;
  symbol: SymbolId;
  timeframe: Timeframe;
  invertJpyUsd?: boolean;
  upColor: string;
  downColor: string;
  drawings?: DrawingObject[];
  includeDrawings?: boolean;
}): CapturedCandleClip | null {
  const {
    allCandles,
    fromTime,
    toTime,
    symbol,
    timeframe,
    invertJpyUsd,
    upColor,
    downColor,
    drawings = [],
    includeDrawings = true,
  } = params;
  const tMin = Math.min(fromTime, toTime);
  const tMax = Math.max(fromTime, toTime);
  const selected = sanitizeCandlesForClip(
    allCandles.filter((c) => c.time >= tMin && c.time <= tMax)
  );
  if (selected.length === 0) return null;

  const firstTs = selected[0].time;
  const lastTs = selected[selected.length - 1].time;
  const findNearestBarIdx = (ts: number): number => {
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < selected.length; i++) {
      const d = Math.abs(selected[i].time - ts);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  };

  const importedLines: ImportedChartLine[] = [];
  if (includeDrawings && drawings.length > 0) {
    for (const d of drawings) {
      if (!d.visible || d.symbol !== symbol || d.points.length === 0) continue;
      if (d.tool === 'horizontal_line' || d.tool === 'horizontal_ray') {
        const p0 = d.points[0];
        importedLines.push({
          kind: 'hline',
          p1Bar: d.tool === 'horizontal_ray' ? findNearestBarIdx(p0.time) : 0,
          p1Price: p0.price,
          color: d.style.strokeColor || '#2962FF',
          label: d.text?.trim() || undefined,
        });
      } else if (
        (d.tool === 'trend_line' || d.tool === 'ray' || d.tool === 'extended_line') &&
        d.points[1]
      ) {
        const p0 = d.points[0];
        const p1 = d.points[1];
        const overlaps =
          Math.max(p0.time, p1.time) >= firstTs && Math.min(p0.time, p1.time) <= lastTs;
        if (overlaps) {
          importedLines.push({
            kind: 'trend',
            p1Bar: findNearestBarIdx(p0.time),
            p1Price: p0.price,
            p2Bar: findNearestBarIdx(p1.time),
            p2Price: p1.price,
            color: d.style.strokeColor || '#2962FF',
            label: d.text?.trim() || undefined,
          });
        }
      } else if (d.tool === 'rectangle' && d.points[1]) {
        const p0 = d.points[0];
        const p1 = d.points[1];
        const overlaps =
          Math.max(p0.time, p1.time) >= firstTs && Math.min(p0.time, p1.time) <= lastTs;
        if (overlaps) {
          importedLines.push({
            kind: 'zone',
            p1Bar: findNearestBarIdx(p0.time),
            p1Price: p0.price,
            p2Bar: findNearestBarIdx(p1.time),
            p2Price: p1.price,
            color: d.style.fillColor || d.style.strokeColor || '#2962FF',
            label: d.text?.trim() || undefined,
          });
        }
      }
      if (importedLines.length >= 24) break;
    }
  }

  return {
    id: nextNotebookId('clip'),
    symbol,
    timeframe,
    invertJpyUsd,
    capturedAt: Date.now(),
    candles: selected,
    trimStart: 0,
    trimEnd: selected.length - 1,
    replayIndex: null,
    upColor: upColor || '#089981',
    downColor: downColor || '#F23645',
    showGrid: true,
    showPriceAxis: true,
    showTimeAxis: true,
    spotlightCandles: [],
    importedLines: importedLines.length > 0 ? importedLines : undefined,
  };
}

interface CandleCaptureOverlayProps {
  candles: Candle[];
  symbol: SymbolId;
  timeframe: Timeframe;
  invertJpyUsd?: boolean;
  upColor: string;
  downColor: string;
  drawings: DrawingObject[];
  getVisibleRange: () => { from: number; to: number } | null;
  xToTime: (x: number) => number | null;
  onCapture: (clip: CapturedCandleClip) => void;
  onCancel: () => void;
}

export const CandleCaptureOverlay: React.FC<CandleCaptureOverlayProps> = ({
  candles,
  symbol,
  timeframe,
  invertJpyUsd,
  upColor,
  downColor,
  drawings,
  getVisibleRange,
  xToTime,
  onCapture,
  onCancel,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [dragStartX, setDragStartX] = useState<number | null>(null);
  const [dragCurrX, setDragCurrX] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [includeDrawings, setIncludeDrawings] = useState(true);

  const ticker = INSTRUMENTS[symbol]?.ticker ?? symbol;

  const selectionBounds = useMemo(() => {
    if (dragStartX == null || dragCurrX == null) return null;
    const x1 = Math.min(dragStartX, dragCurrX);
    const x2 = Math.max(dragStartX, dragCurrX);
    if (x2 - x1 < 8) return null;
    const t1 = xToTime(x1);
    const t2 = xToTime(x2);
    if (t1 == null || t2 == null) return null;
    const tMin = Math.min(t1, t2);
    const tMax = Math.max(t1, t2);
    const matched = candles.filter((c) => c.time >= tMin && c.time <= tMax);
    return {
      x1,
      x2,
      tMin,
      tMax,
      count: Math.min(MAX_CAPTURED_CANDLES, matched.length),
      rawCount: matched.length,
    };
  }, [dragStartX, dragCurrX, xToTime, candles]);

  const handleCaptureVisible = useCallback(() => {
    const vis = getVisibleRange();
    if (vis && candles.length > 0) {
      const clip = buildCandleClipFromRange({
        allCandles: candles,
        fromTime: vis.from,
        toTime: vis.to,
        symbol,
        timeframe,
        invertJpyUsd,
        upColor,
        downColor,
        drawings,
        includeDrawings,
      });
      if (clip) {
        onCapture(clip);
        return;
      }
    }
    // Fallback: latest 60 bars
    if (candles.length > 0) {
      const slice = candles.slice(-60);
      const clip = buildCandleClipFromRange({
        allCandles: slice,
        fromTime: slice[0].time,
        toTime: slice[slice.length - 1].time,
        symbol,
        timeframe,
        invertJpyUsd,
        upColor,
        downColor,
        drawings,
        includeDrawings,
      });
      if (clip) onCapture(clip);
    }
  }, [
    getVisibleRange,
    candles,
    symbol,
    timeframe,
    invertJpyUsd,
    upColor,
    downColor,
    drawings,
    includeDrawings,
    onCapture,
  ]);

  const handleConfirmSelection = useCallback(() => {
    if (!selectionBounds || selectionBounds.count === 0) return;
    const clip = buildCandleClipFromRange({
      allCandles: candles,
      fromTime: selectionBounds.tMin,
      toTime: selectionBounds.tMax,
      symbol,
      timeframe,
      invertJpyUsd,
      upColor,
      downColor,
      drawings,
      includeDrawings,
    });
    if (clip) onCapture(clip);
  }, [
    selectionBounds,
    candles,
    symbol,
    timeframe,
    invertJpyUsd,
    upColor,
    downColor,
    drawings,
    includeDrawings,
    onCapture,
  ]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    const rect = hostRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragStartX(x);
    setDragCurrX(x);
    setIsDragging(true);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    const rect = hostRef.current?.getBoundingClientRect();
    if (!rect) return;
    setDragCurrX(Math.max(0, Math.min(rect.width, e.clientX - rect.left)));
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    setIsDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  return (
    <div
      ref={hostRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      className="absolute inset-0 z-[36] cursor-crosshair select-none touch-none bg-[#090B10]/45 backdrop-blur-[0.5px]"
    >
      {/* Top Studio HUD Control Pill */}
      <div className="absolute top-2.5 sm:top-3 left-1/2 -translate-x-1/2 z-10 flex flex-wrap items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#14161B]/95 border border-[#2962FF]/50 shadow-[0_12px_36px_rgba(0,0,0,0.65)] max-w-[96%]">
        <span className="inline-flex items-center gap-1.5 text-[11px] sm:text-[11.5px] font-semibold text-[#F1F5F9] px-1">
          <Scissors className="w-3.5 h-3.5 text-[#7CA8FF] shrink-0" />
          {selectionBounds
            ? `${selectionBounds.count} candles · ${ticker} ${timeframe}`
            : `Drag to pick candles (${ticker} ${timeframe})`}
        </span>

        <button
          type="button"
          onClick={() => setIncludeDrawings((v) => !v)}
          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
            includeDrawings
              ? 'bg-[#2962FF]/15 border-[#2962FF]/45 text-[#93C5FD]'
              : 'bg-[#191C23] border-white/10 text-[#9598A1] hover:text-[#E2E4EA]'
          }`}
          title="Include chart trendlines, horizontal levels, and rectangles inside captured range"
        >
          <Layers className="w-3 h-3" />
          Drawings {includeDrawings ? 'ON' : 'OFF'}
        </button>

        <button
          type="button"
          onClick={handleCaptureVisible}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-[#191C23] hover:bg-[#232732] border border-white/15 text-[#E2E4EA] transition-colors"
        >
          <Sparkles className="w-3 h-3 text-[#34D399]" />
          Capture Visible
        </button>

        {selectionBounds && selectionBounds.count > 0 && (
          <button
            type="button"
            onClick={handleConfirmSelection}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-[#2962FF] hover:bg-[#1E53E5] text-white shadow-[0_2px_10px_rgba(41,98,255,0.45)] transition-colors"
          >
            <Check className="w-3.5 h-3.5" />
            Insert {selectionBounds.count}
          </button>
        )}

        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-[#9598A1] hover:text-white hover:bg-white/10 transition-colors"
          title="Cancel and return to Notebook (Esc)"
        >
          <X className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Cancel</span>
        </button>
      </div>

      {/* Selected Bar Range Marquee */}
      {selectionBounds && (
        <div
          style={{
            left: `${selectionBounds.x1}px`,
            width: `${Math.max(4, selectionBounds.x2 - selectionBounds.x1)}px`,
          }}
          className="absolute top-0 bottom-0 bg-[#2962FF]/15 border-x-2 border-[#2962FF] pointer-events-none"
        >
          <div className="absolute bottom-10 left-1/2 -translate-x-1/2 whitespace-nowrap px-2.5 py-1 rounded-md bg-[#14161B]/95 border border-[#2962FF]/60 text-[11px] font-semibold text-[#F1F5F9] shadow-lg">
            {selectionBounds.count} bars selected
            {selectionBounds.rawCount > MAX_CAPTURED_CANDLES && ` (capped at ${MAX_CAPTURED_CANDLES})`}
          </div>
        </div>
      )}
    </div>
  );
};
