import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Circle,
  Download,
  Eraser,
  ExternalLink,
  Hash,
  Highlighter,
  Maximize2,
  Minimize2,
  Minus,
  MousePointer2,
  Pause,
  Pen,
  Play,
  Redo2,
  Scissors,
  SkipBack,
  SkipForward,
  Sparkles,
  Square,
  Star,
  Trash2,
  Type,
  Undo2,
  X,
} from 'lucide-react';
import type {
  CanvasAnchorPoint,
  CanvasShape,
  CanvasToolId,
  CapturedCandleClip,
  NotebookBlock,
} from '../../data/notebookTypes';
import { INSTRUMENTS } from '../../data/instruments';
import { nextNotebookId } from '../../data/notebookTemplates';
import {
  barPriceToScreen,
  computeCandleViewport,
  hitTestCanvasShape,
  renderCandleClipLayer,
  renderCanvasShapes,
  screenToBarPrice,
  translateCanvasShape,
} from './canvasEngine';

const STUDIO_COLORS = [
  { hex: '#10B981', name: 'Emerald' },
  { hex: '#F23645', name: 'Crimson' },
  { hex: '#2962FF', name: 'Studio Blue' },
  { hex: '#F7A600', name: 'Amber' },
  { hex: '#AB47BC', name: 'Purple' },
  { hex: '#26C6DA', name: 'Cyan' },
  { hex: '#F8FAFC', name: 'White' },
];

const QUICK_TAGS = ['BOS', 'CHoCH', 'FVG', 'OB', 'BSL', 'SSL', 'IDM', 'Sweep', 'Entry'];

interface CandleBoardBlockProps {
  block: NotebookBlock;
  onChange: (updater: (b: NotebookBlock) => NotebookBlock) => void;
  onPickCandlesFromChart: () => void;
  onCaptureVisibleCandles: () => void;
  onJumpToChart: (clip: CapturedCandleClip) => void;
}

export const CandleBoardBlock: React.FC<CandleBoardBlockProps> = ({
  block,
  onChange,
  onPickCandlesFromChart,
  onCaptureVisibleCandles,
  onJumpToChart,
}) => {
  const board = block.candleBoard ?? {
    title: 'Real Chart Example',
    caption: '',
    height: 400,
    clip: null,
    shapes: [],
  };
  const clip = board.clip;
  const shapes = board.shapes;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [canvasW, setCanvasW] = useState(720);
  const [activeTool, setActiveTool] = useState<CanvasToolId>('arrow');
  const [color, setColor] = useState('#2962FF');
  const [strokeWidth, setStrokeWidth] = useState(2);
  const [dashed, setDashed] = useState(false);
  const [showMidline, setShowMidline] = useState(true);
  const [labelText, setLabelText] = useState('');
  const [selectedShapeId, setSelectedShapeId] = useState<string | null>(null);
  const [draftShape, setDraftShape] = useState<CanvasShape | null>(null);
  const [hoverScreen, setHoverScreen] = useState<{ x: number; y: number } | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPlayingReplay, setIsPlayingReplay] = useState(false);
  const [showTrimBar, setShowTrimBar] = useState(false);

  // Local undo/redo stack for shapes
  const [undoStack, setUndoStack] = useState<CanvasShape[][]>([]);
  const [redoStack, setRedoStack] = useState<CanvasShape[][]>([]);

  const dragStateRef = useRef<{
    mode: 'draw' | 'move';
    shapeId?: string;
    startAnchor: CanvasAnchorPoint;
    origShape?: CanvasShape;
  } | null>(null);

  const boardHeight = isFullscreen ? Math.max(520, window.innerHeight - 190) : board.height;

  // Responsive width observer
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && w > 120) setCanvasW(Math.floor(w));
    });
    ro.observe(el);
    setCanvasW(Math.max(240, Math.floor(el.clientWidth || 720)));
    return () => ro.disconnect();
  }, [isFullscreen]);

  const vp = useMemo(() => {
    if (!clip) return null;
    return computeCandleViewport(clip, canvasW, boardHeight);
  }, [clip, canvasW, boardHeight]);

  const commitShapes = useCallback(
    (nextShapes: CanvasShape[], pushHistory = true) => {
      if (pushHistory) {
        setUndoStack((prev) => [...prev.slice(-39), shapes]);
        setRedoStack([]);
      }
      onChange((b) => ({
        ...b,
        candleBoard: {
          ...(b.candleBoard ?? board),
          shapes: nextShapes,
        },
      }));
    },
    [onChange, board, shapes]
  );

  const updateClip = useCallback(
    (updater: (c: CapturedCandleClip) => CapturedCandleClip) => {
      onChange((b) => {
        const cur = b.candleBoard;
        if (!cur || !cur.clip) return b;
        return {
          ...b,
          candleBoard: {
            ...cur,
            clip: updater(cur.clip),
          },
        };
      });
    },
    [onChange]
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [...r, shapes]);
    setSelectedShapeId(null);
    commitShapes(prev, false);
  }, [undoStack, shapes, commitShapes]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((s) => [...s, shapes]);
    setSelectedShapeId(null);
    commitShapes(next, false);
  }, [redoStack, shapes, commitShapes]);

  // Step-by-step teaching replay playback timer
  useEffect(() => {
    if (!isPlayingReplay || !clip) return;
    const id = setInterval(() => {
      updateClip((c) => {
        const cur = c.replayIndex ?? c.trimStart;
        if (cur >= c.trimEnd) {
          setIsPlayingReplay(false);
          return { ...c, replayIndex: null };
        }
        return { ...c, replayIndex: cur + 1 };
      });
    }, 520);
    return () => clearInterval(id);
  }, [isPlayingReplay, clip, updateClip]);

  // Render vector OHLC candles + annotations on DPR canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !clip || !vp) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(canvasW * dpr);
    canvas.height = Math.round(boardHeight * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    renderCandleClipLayer(ctx, clip, vp, activeTool === 'select' ? hoverScreen : null);

    // Clip annotation layer inside chart plot
    ctx.save();
    ctx.beginPath();
    ctx.rect(vp.plotLeft, vp.plotTop, vp.plotWidth, vp.plotHeight);
    ctx.clip();
    const project = (pt: CanvasAnchorPoint) => barPriceToScreen(pt, vp);
    const allShapes = draftShape ? [...shapes, draftShape] : shapes;
    renderCanvasShapes(ctx, allShapes, project, selectedShapeId);
    ctx.restore();

    ctx.restore();
  }, [clip, vp, canvasW, boardHeight, shapes, draftShape, selectedShapeId, hoverScreen, activeTool]);

  const getLocalCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!clip || !vp) return;
    const { x, y } = getLocalCoords(e);
    const anchor = screenToBarPrice(x, y, vp);
    const project = (pt: CanvasAnchorPoint) => barPriceToScreen(pt, vp);

    if (activeTool === 'eraser') {
      const hit = hitTestCanvasShape(shapes, x, y, project, 12);
      if (hit) {
        commitShapes(shapes.filter((s) => s.id !== hit.id));
        if (selectedShapeId === hit.id) setSelectedShapeId(null);
      } else {
        // Also erase spotlight near clicked bar
        const clickedBar = Math.round(anchor.x);
        if (clip.spotlightCandles.some((sp) => Math.abs(sp.index - clickedBar) <= 1)) {
          updateClip((c) => ({
            ...c,
            spotlightCandles: c.spotlightCandles.filter((sp) => Math.abs(sp.index - clickedBar) > 1),
          }));
        }
      }
      return;
    }

    if (activeTool === 'spotlight') {
      const barIdx = Math.max(vp.startIndex, Math.min(vp.endIndex, Math.round(anchor.x)));
      const existing = clip.spotlightCandles.find((sp) => sp.index === barIdx);
      if (existing) {
        updateClip((c) => ({
          ...c,
          spotlightCandles: c.spotlightCandles.filter((sp) => sp.index !== barIdx),
        }));
      } else {
        const tag = labelText.trim() || `Key Bar`;
        updateClip((c) => ({
          ...c,
          spotlightCandles: [
            ...c.spotlightCandles,
            { id: nextNotebookId('sp'), index: barIdx, label: tag, color },
          ],
        }));
      }
      return;
    }

    if (activeTool === 'step_badge') {
      const nextStep =
        shapes.reduce((m, s) => (s.kind === 'step_badge' ? Math.max(m, s.stepNumber ?? 0) : m), 0) + 1;
      const badge: CanvasShape = {
        id: nextNotebookId('sh'),
        kind: 'step_badge',
        points: [anchor],
        color,
        strokeWidth,
        stepNumber: nextStep,
        text: labelText.trim() || undefined,
      };
      commitShapes([...shapes, badge]);
      setSelectedShapeId(badge.id);
      return;
    }

    if (activeTool === 'text') {
      const textVal = labelText.trim() || window.prompt('Enter annotation label:', 'Liquidity Sweep') || '';
      if (!textVal.trim()) return;
      const txtShape: CanvasShape = {
        id: nextNotebookId('sh'),
        kind: 'text',
        points: [anchor],
        color,
        strokeWidth,
        text: textVal.trim(),
      };
      commitShapes([...shapes, txtShape]);
      setSelectedShapeId(txtShape.id);
      return;
    }

    if (activeTool === 'select') {
      const hit = hitTestCanvasShape(shapes, x, y, project, 12);
      setSelectedShapeId(hit ? hit.id : null);
      if (hit) {
        e.currentTarget.setPointerCapture(e.pointerId);
        dragStateRef.current = {
          mode: 'move',
          shapeId: hit.id,
          startAnchor: anchor,
          origShape: hit,
        };
      }
      return;
    }

    // Start drawing shape (pen, highlighter, arrow, curved_arrow, line, zone, ellipse)
    const kind = activeTool === 'ideal_candle' || activeTool === 'sticky_note' ? 'zone' : activeTool;
    const newDraft: CanvasShape = {
      id: nextNotebookId('sh'),
      kind,
      points: [anchor, anchor],
      color,
      fillColor: color,
      strokeWidth,
      lineStyle: dashed ? 'dashed' : 'solid',
      showMidline: kind === 'zone' ? showMidline : undefined,
      text: (kind === 'line' || kind === 'zone') && labelText.trim() ? labelText.trim() : undefined,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = { mode: 'draw', startAnchor: anchor };
    setDraftShape(newDraft);
    setSelectedShapeId(null);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!vp) return;
    const { x, y } = getLocalCoords(e);
    setHoverScreen({ x, y });
    const drag = dragStateRef.current;
    if (!drag) return;
    const anchor = screenToBarPrice(x, y, vp);

    if (drag.mode === 'move' && drag.shapeId && drag.origShape) {
      const dx = anchor.x - drag.startAnchor.x;
      const dy = anchor.y - drag.startAnchor.y;
      const moved = translateCanvasShape(drag.origShape, dx, dy);
      onChange((b) => ({
        ...b,
        candleBoard: {
          ...(b.candleBoard ?? board),
          shapes: (b.candleBoard?.shapes ?? []).map((s) => (s.id === drag.shapeId ? moved : s)),
        },
      }));
      return;
    }

    if (drag.mode === 'draw') {
      setDraftShape((cur) => {
        if (!cur) return cur;
        if (cur.kind === 'pen' || cur.kind === 'highlighter') {
          const prevPt = cur.points[cur.points.length - 1];
          const prevScreen = barPriceToScreen(prevPt, vp);
          if (Math.hypot(x - prevScreen.x, y - prevScreen.y) < 3) return cur;
          return { ...cur, points: [...cur.points, anchor] };
        }
        return { ...cur, points: [cur.points[0], anchor] };
      });
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    dragStateRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (drag.mode === 'draw' && draftShape) {
      commitShapes([...shapes, draftShape]);
      setSelectedShapeId(draftShape.id);
      setDraftShape(null);
    } else if (drag.mode === 'move' && drag.origShape) {
      setUndoStack((prev) => [
        ...prev.slice(-39),
        shapes.map((s) => (s.id === drag.origShape!.id ? drag.origShape! : s)),
      ]);
      setRedoStack([]);
    }
  };

  const handleExportPng = () => {
    const canvas = canvasRef.current;
    if (!canvas || !clip) return;
    const link = document.createElement('a');
    link.download = `${clip.symbol.replace(':', '_')}_${clip.timeframe}_annotated.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  const ticker = clip ? INSTRUMENTS[clip.symbol]?.ticker ?? clip.symbol : '';
  const visibleBars = clip ? clip.trimEnd - clip.trimStart + 1 : 0;
  const replayBars =
    clip && clip.replayIndex != null ? clip.replayIndex - clip.trimStart + 1 : visibleBars;

  const toolBtn = (id: CanvasToolId, icon: React.ReactNode, title: string) => (
    <button
      key={id}
      type="button"
      onClick={() => setActiveTool(id)}
      title={title}
      className={`p-1.5 rounded-md transition-colors ${
        activeTool === id
          ? 'bg-[#2962FF] text-white shadow-[0_1px_6px_rgba(41,98,255,0.45)]'
          : 'text-[#9598A1] hover:text-[#F1F5F9] hover:bg-white/8'
      }`}
    >
      {icon}
    </button>
  );

  const innerContent = (
    <div
      className={`rounded-xl bg-[#14161B] border border-white/[0.09] overflow-hidden shadow-[0_8px_28px_rgba(0,0,0,0.35)] ${
        isFullscreen ? 'fixed inset-4 z-[90] flex flex-col' : ''
      }`}
    >
      {/* Top Studio Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-3 py-2 bg-[#191C23] border-b border-white/[0.07]">
        <div className="flex items-center gap-2 min-w-0 flex-1 basis-[210px] overflow-hidden">
          <span className="w-2 h-2 rounded-full bg-[#10B981] shrink-0" />
          <input
            type="text"
            value={board.title}
            onChange={(e) =>
              onChange((b) => ({
                ...b,
                candleBoard: { ...(b.candleBoard ?? board), title: e.target.value },
              }))
            }
            placeholder="Candle Example Title..."
            className="bg-transparent text-[13px] font-semibold text-[#F1F5F9] placeholder-[#6B7280] outline-none w-0 flex-1 min-w-[80px] truncate"
          />
          {clip && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#0F1115] border border-white/10 text-[10.5px] font-semibold text-[#CBD5E1] shrink-0 whitespace-nowrap">
              <span className="text-[#7CA8FF]">{ticker}</span>
              <span className="text-[#64748B]">·</span>
              <span>{clip.timeframe}</span>
              <span className="text-[#64748B]">·</span>
              <span className="tabular-nums">
                {replayBars}/{visibleBars}
              </span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onPickCandlesFromChart}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#2962FF]/15 hover:bg-[#2962FF]/25 border border-[#2962FF]/40 text-[#93C5FD] text-[11px] font-semibold transition-colors"
            title="Drag-select exact candles directly from the live chart"
          >
            <Scissors className="w-3 h-3" />
            <span>{clip ? 'Re-pick' : 'Pick Exact Candles'}</span>
          </button>

          <button
            type="button"
            onClick={onCaptureVisibleCandles}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-[#E2E8F0] text-[11px] font-medium transition-colors"
            title="Instant 1-click capture of visible chart window"
          >
            <Sparkles className="w-3 h-3 text-[#34D399]" />
            <span className="hidden sm:inline">Capture Visible</span>
          </button>

          {clip && (
            <>
              <button
                type="button"
                onClick={() => onJumpToChart(clip)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] border border-white/10 text-[#CBD5E1] text-[11px] font-medium transition-colors"
                title="Jump live chart back to this exact date & timeframe"
              >
                <ExternalLink className="w-3 h-3 text-[#7CA8FF]" />
                <span className="hidden md:inline">Jump to Chart</span>
              </button>

              <button
                type="button"
                onClick={handleExportPng}
                className="p-1.5 rounded-lg text-[#9598A1] hover:text-white hover:bg-white/10 transition-colors"
                title="Download annotated PNG"
              >
                <Download className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => setIsFullscreen((v) => !v)}
                className="p-1.5 rounded-lg text-[#9598A1] hover:text-white hover:bg-white/10 transition-colors"
                title={isFullscreen ? 'Exit Fullscreen' : 'Expand Board'}
              >
                {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Empty State when no candles captured yet */}
      {!clip ? (
        <div className="flex flex-col items-center justify-center py-12 px-6 text-center bg-[#0F1115]">
          <div className="w-12 h-12 rounded-2xl bg-[#2962FF]/12 border border-[#2962FF]/30 flex items-center justify-center mb-3">
            <Scissors className="w-5 h-5 text-[#7CA8FF]" />
          </div>
          <h4 className="text-[14px] font-semibold text-[#F1F5F9] mb-1">
            Drop Real Chart Candles Here
          </h4>
          <p className="text-[12px] text-[#8B909B] max-w-[440px] mb-4">
            Extract exact OHLC candlesticks directly from your live chart as sharp vector bars—then draw BOS lines, FVG zones, arrows, numbered steps, and replay candle-by-candle.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={onPickCandlesFromChart}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2962FF] hover:bg-[#1E53E5] text-white text-[12px] font-semibold shadow-[0_4px_14px_rgba(41,98,255,0.4)] transition-colors"
            >
              <Scissors className="w-3.5 h-3.5" />
              Select Exact Candles on Chart
            </button>
            <button
              type="button"
              onClick={onCaptureVisibleCandles}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#191C23] hover:bg-[#232732] border border-white/15 text-[#E2E8F0] text-[12px] font-semibold transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#34D399]" />
              Capture Current Visible Chart
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Excalidraw-Style Annotation Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 px-2.5 py-1.5 bg-[#14161B] border-b border-white/[0.06]">
            <div className="flex flex-wrap items-center gap-0.5">
              {toolBtn('select', <MousePointer2 className="w-3.5 h-3.5" />, 'Select / Move & Hover OHLC (V)')}
              {toolBtn('pen', <Pen className="w-3.5 h-3.5" />, 'Freehand Pen (P)')}
              {toolBtn('highlighter', <Highlighter className="w-3.5 h-3.5" />, 'Highlighter (H)')}
              {toolBtn('arrow', <ArrowUpRight className="w-3.5 h-3.5" />, 'Arrow (A)')}
              {toolBtn('curved_arrow', <span className="text-[12px] font-bold leading-none px-0.5">↷</span>, 'Curved Arrow')}
              {toolBtn('line', <Minus className="w-3.5 h-3.5" />, 'Structure Line / BOS / CHoCH (L)')}
              {toolBtn('zone', <Square className="w-3.5 h-3.5" />, 'FVG / Order Block Zone (R)')}
              {toolBtn('ellipse', <Circle className="w-3.5 h-3.5" />, 'Circle Liquidity Sweep (O)')}
              {toolBtn('text', <Type className="w-3.5 h-3.5" />, 'Text Label (T)')}
              {toolBtn('step_badge', <Hash className="w-3.5 h-3.5" />, 'Numbered Step Pin ① ② ③')}
              {toolBtn('spotlight', <Star className="w-3.5 h-3.5" />, 'Spotlight & Pin Exact Candle')}
              {toolBtn('eraser', <Eraser className="w-3.5 h-3.5" />, 'Eraser (E)')}

              <div className="w-px h-4 bg-white/10 mx-1" />

              {/* Color Swatches */}
              <div className="flex items-center gap-1 px-0.5">
                {STUDIO_COLORS.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={() => setColor(c.hex)}
                    title={c.name}
                    className={`w-4 h-4 rounded-full transition-transform ${
                      color === c.hex ? 'ring-2 ring-white scale-110' : 'opacity-75 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: c.hex }}
                  />
                ))}
              </div>

              <div className="w-px h-4 bg-white/10 mx-1" />

              {/* Stroke Width & Line Style */}
              <button
                type="button"
                onClick={() => setStrokeWidth((w) => (w === 1.5 ? 2.5 : w === 2.5 ? 4 : 1.5))}
                className="px-1.5 py-0.5 rounded bg-white/[0.05] hover:bg-white/10 text-[10.5px] font-semibold text-[#CBD5E1]"
                title="Stroke width"
              >
                {strokeWidth}px
              </button>
              <button
                type="button"
                onClick={() => setDashed((d) => !d)}
                className={`px-1.5 py-0.5 rounded text-[10.5px] font-medium ${
                  dashed ? 'bg-[#2962FF]/25 text-[#93C5FD]' : 'bg-white/[0.05] text-[#9598A1] hover:text-white'
                }`}
                title="Toggle dashed stroke"
              >
                {dashed ? 'Dashed' : 'Solid'}
              </button>
              {activeTool === 'zone' && (
                <button
                  type="button"
                  onClick={() => setShowMidline((m) => !m)}
                  className={`px-1.5 py-0.5 rounded text-[10.5px] font-medium ${
                    showMidline ? 'bg-[#10B981]/20 text-[#34D399]' : 'bg-white/[0.05] text-[#9598A1]'
                  }`}
                  title="Show 50% CE equilibrium midline on FVG/OB zones"
                >
                  50% CE
                </button>
              )}
            </div>

            {/* Label Input + Undo/Redo/Clear */}
            <div className="flex items-center gap-1">
              {(activeTool === 'line' ||
                activeTool === 'zone' ||
                activeTool === 'text' ||
                activeTool === 'step_badge' ||
                activeTool === 'spotlight') && (
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={labelText}
                    onChange={(e) => setLabelText(e.target.value)}
                    placeholder="Tag (BOS, FVG...)"
                    className="w-[108px] px-2 py-0.5 rounded-md bg-[#0F1115] border border-white/10 text-[11px] text-[#F1F5F9] placeholder-[#6B7280] outline-none focus:border-[#2962FF]"
                  />
                  <div className="hidden xl:flex items-center gap-0.5">
                    {QUICK_TAGS.slice(0, 5).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setLabelText(t)}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold transition-colors ${
                          labelText === t
                            ? 'bg-[#2962FF] text-white'
                            : 'bg-white/[0.04] text-[#94A3B8] hover:text-white'
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={handleUndo}
                disabled={undoStack.length === 0}
                className="p-1 rounded text-[#9598A1] hover:text-white hover:bg-white/10 disabled:opacity-30"
                title="Undo drawing"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={redoStack.length === 0}
                className="p-1 rounded text-[#9598A1] hover:text-white hover:bg-white/10 disabled:opacity-30"
                title="Redo drawing"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
              {selectedShapeId && (
                <button
                  type="button"
                  onClick={() => {
                    commitShapes(shapes.filter((s) => s.id !== selectedShapeId));
                    setSelectedShapeId(null);
                  }}
                  className="p-1 rounded text-[#F87171] hover:bg-[#F23645]/15"
                  title="Delete selected annotation"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
              {shapes.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    commitShapes([]);
                    setSelectedShapeId(null);
                  }}
                  className="px-1.5 py-0.5 rounded text-[10.5px] text-[#9598A1] hover:text-[#F87171] hover:bg-white/5"
                  title="Clear all annotations"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {/* Interactive Vector OHLC + Annotation Canvas */}
          <div
            ref={containerRef}
            className={`relative w-full bg-[#0F1115] ${isFullscreen ? 'flex-1 min-h-0' : ''}`}
            style={{ height: isFullscreen ? undefined : `${boardHeight}px` }}
          >
            <canvas
              ref={canvasRef}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerLeave={() => setHoverScreen(null)}
              className={`block w-full h-full touch-none ${
                activeTool === 'select'
                  ? 'cursor-default'
                  : activeTool === 'eraser'
                  ? 'cursor-not-allowed'
                  : 'cursor-crosshair'
              }`}
              style={{ width: `${canvasW}px`, height: `${boardHeight}px` }}
            />
          </div>

          {/* Footer: Step-by-Step Teaching Replay + Trim Sliders + Height */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-[#191C23] border-t border-white/[0.06] text-[11px]">
            {/* Step-Replay Controls */}
            <div className="flex items-center gap-1">
              <span className="text-[#8B909B] font-medium mr-1">Teach Replay:</span>
              <button
                type="button"
                onClick={() => {
                  setIsPlayingReplay(false);
                  updateClip((c) => ({ ...c, replayIndex: c.trimStart }));
                }}
                className="p-1 rounded hover:bg-white/10 text-[#CBD5E1]"
                title="Rewind to first candle"
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsPlayingReplay(false);
                  updateClip((c) => {
                    const cur = c.replayIndex ?? c.trimEnd;
                    return { ...c, replayIndex: Math.max(c.trimStart, cur - 1) };
                  });
                }}
                className="p-1 rounded hover:bg-white/10 text-[#CBD5E1]"
                title="Step back 1 candle"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!isPlayingReplay && (clip.replayIndex == null || clip.replayIndex >= clip.trimEnd)) {
                    updateClip((c) => ({ ...c, replayIndex: c.trimStart }));
                  }
                  setIsPlayingReplay((p) => !p);
                }}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold transition-colors ${
                  isPlayingReplay
                    ? 'bg-[#2962FF] text-white'
                    : 'bg-white/[0.06] hover:bg-white/12 text-[#E2E8F0]'
                }`}
              >
                {isPlayingReplay ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                <span>{isPlayingReplay ? 'Pause' : 'Play'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsPlayingReplay(false);
                  updateClip((c) => {
                    const cur = c.replayIndex ?? c.trimStart;
                    return { ...c, replayIndex: Math.min(c.trimEnd, cur + 1) };
                  });
                }}
                className="p-1 rounded hover:bg-white/10 text-[#CBD5E1]"
                title="Step forward 1 candle"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsPlayingReplay(false);
                  updateClip((c) => ({ ...c, replayIndex: null }));
                }}
                className="p-1 rounded hover:bg-white/10 text-[#CBD5E1]"
                title="Show all captured candles"
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowTrimBar((v) => !v)}
                className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                  showTrimBar ? 'bg-[#2962FF]/20 text-[#93C5FD]' : 'text-[#9598A1] hover:text-white hover:bg-white/5'
                }`}
              >
                Trim Bars
              </button>

              {!isFullscreen && (
                <div className="flex items-center gap-0.5 bg-[#0F1115] rounded-md p-0.5 border border-white/8">
                  {[
                    { h: 320, lbl: 'S' },
                    { h: 420, lbl: 'M' },
                    { h: 560, lbl: 'L' },
                  ].map((opt) => (
                    <button
                      key={opt.lbl}
                      type="button"
                      onClick={() =>
                        onChange((b) => ({
                          ...b,
                          candleBoard: { ...(b.candleBoard ?? board), height: opt.h },
                        }))
                      }
                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                        board.height === opt.h
                          ? 'bg-[#2962FF] text-white'
                          : 'text-[#8B909B] hover:text-white'
                      }`}
                    >
                      {opt.lbl}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Optional Trim Start/End Bar Sliders */}
          {showTrimBar && clip.candles.length > 2 && (
            <div className="flex flex-wrap items-center gap-4 px-3 py-2 bg-[#14161B] border-t border-white/[0.06] text-[11px] text-[#94A3B8]">
              <label className="flex items-center gap-2 flex-1 min-w-[160px]">
                <span className="shrink-0">Start Bar ({clip.trimStart + 1}):</span>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, clip.trimEnd - 1)}
                  value={clip.trimStart}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    updateClip((c) => ({
                      ...c,
                      trimStart: v,
                      replayIndex: c.replayIndex != null ? Math.max(v, c.replayIndex) : null,
                    }));
                  }}
                  className="flex-1 accent-[#2962FF]"
                />
              </label>
              <label className="flex items-center gap-2 flex-1 min-w-[160px]">
                <span className="shrink-0">End Bar ({clip.trimEnd + 1}):</span>
                <input
                  type="range"
                  min={Math.min(clip.candles.length - 1, clip.trimStart + 1)}
                  max={clip.candles.length - 1}
                  value={clip.trimEnd}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    updateClip((c) => ({
                      ...c,
                      trimEnd: v,
                      replayIndex: c.replayIndex != null ? Math.min(v, c.replayIndex) : null,
                    }));
                  }}
                  className="flex-1 accent-[#2962FF]"
                />
              </label>
            </div>
          )}

          {/* Editable Caption Footer */}
          <div className="px-3 py-1.5 bg-[#121419] border-t border-white/[0.05]">
            <input
              type="text"
              value={board.caption ?? ''}
              onChange={(e) =>
                onChange((b) => ({
                  ...b,
                  candleBoard: { ...(b.candleBoard ?? board), caption: e.target.value },
                }))
              }
              placeholder="Add explanation caption for this real market example..."
              className="w-full bg-transparent text-[11.5px] text-[#94A3B8] placeholder-[#525866] outline-none"
            />
          </div>
        </>
      )}

      {isFullscreen && (
        <button
          type="button"
          onClick={() => setIsFullscreen(false)}
          className="fixed top-6 right-6 z-[95] p-2 rounded-full bg-[#191C23] border border-white/15 text-white hover:bg-[#2962FF]"
          aria-label="Close fullscreen"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </div>
  );

  return (
    <>
      {isFullscreen && (
        <div
          onClick={() => setIsFullscreen(false)}
          className="fixed inset-0 z-[85] bg-black/75 backdrop-blur-sm"
        />
      )}
      {innerContent}
    </>
  );
};
