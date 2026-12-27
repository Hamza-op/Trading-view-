import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  CandlestickChart,
  Circle,
  Download,
  Eraser,
  ExternalLink,
  Grid3x3,
  Hash,
  Highlighter,
  Maximize2,
  Minimize2,
  Minus,
  MousePointer2,
  Pen,
  Redo2,
  Scissors,
  Sparkles,
  Square,
  StickyNote,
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
  WhiteboardCandleCard,
} from '../../data/notebookTypes';
import { nextNotebookId } from '../../data/notebookTemplates';
import {
  computeCandleViewport,
  hitTestCanvasShape,
  renderCandleClipLayer,
  renderCanvasShapes,
  translateCanvasShape,
} from './canvasEngine';

const STUDIO_COLORS = ['#10B981', '#F23645', '#2962FF', '#F7A600', '#AB47BC', '#26C6DA', '#F8FAFC'];

interface WhiteboardBlockProps {
  block: NotebookBlock;
  onChange: (updater: (b: NotebookBlock) => NotebookBlock) => void;
  onDropChartCandles: () => void;
  onDropVisibleCandles: () => void;
  onJumpToChart: (clip: CapturedCandleClip) => void;
}

export const WhiteboardBlock: React.FC<WhiteboardBlockProps> = ({
  block,
  onChange,
  onDropChartCandles,
  onDropVisibleCandles,
  onJumpToChart,
}) => {
  const wb = block.whiteboard ?? {
    title: '',
    height: 460,
    showGrid: true,
    shapes: [],
    candleCards: [],
  };
  const shapes = wb.shapes;
  const candleCards = wb.candleCards;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [canvasW, setCanvasW] = useState(760);
  const [activeTool, setActiveTool] = useState<CanvasToolId>('pen');
  const [color, setColor] = useState('#2962FF');
  const [strokeWidth, setStrokeWidth] = useState(2);
  const [dashed, setDashed] = useState(false);
  const [idealBullish, setIdealBullish] = useState(true);
  const [labelText, setLabelText] = useState('');
  const [selectedShapeId, setSelectedShapeId] = useState<string | null>(null);
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [draftShape, setDraftShape] = useState<CanvasShape | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [undoStack, setUndoStack] = useState<CanvasShape[][]>([]);
  const [redoStack, setRedoStack] = useState<CanvasShape[][]>([]);

  const dragRef = useRef<{
    mode: 'draw' | 'move_shape' | 'move_card' | 'resize_card';
    startX: number;
    startY: number;
    shapeId?: string;
    origShape?: CanvasShape;
    cardId?: string;
    origCard?: WhiteboardCandleCard;
  } | null>(null);

  const boardHeight = isFullscreen ? Math.max(540, window.innerHeight - 170) : wb.height;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && w > 120) setCanvasW(Math.floor(w));
    });
    ro.observe(el);
    setCanvasW(Math.max(260, Math.floor(el.clientWidth || 760)));
    return () => ro.disconnect();
  }, [isFullscreen]);

  const commitShapes = useCallback(
    (nextShapes: CanvasShape[], pushHistory = true) => {
      if (pushHistory) {
        setUndoStack((u) => [...u.slice(-39), shapes]);
        setRedoStack([]);
      }
      onChange((b) => ({
        ...b,
        whiteboard: {
          ...(b.whiteboard ?? wb),
          shapes: nextShapes,
        },
      }));
    },
    [onChange, wb, shapes]
  );

  const updateCards = useCallback(
    (updater: (cards: WhiteboardCandleCard[]) => WhiteboardCandleCard[]) => {
      onChange((b) => ({
        ...b,
        whiteboard: {
          ...(b.whiteboard ?? wb),
          candleCards: updater(b.whiteboard?.candleCards ?? []),
        },
      }));
    },
    [onChange, wb]
  );

  // Render dot grid + embedded real candle cards + vector shapes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(canvasW * dpr);
    const h = Math.round(boardHeight * dpr);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    ctx.save();
    ctx.scale(dpr, dpr);

    // Obsidian studio whiteboard surface
    ctx.fillStyle = '#0F1115';
    ctx.fillRect(0, 0, canvasW, boardHeight);

    if (wb.showGrid) {
      const step = 22;
      const tile = document.createElement('canvas');
      tile.width = step * dpr;
      tile.height = step * dpr;
      const tctx = tile.getContext('2d');
      const pattern = tctx
        ? (() => {
            tctx.scale(dpr, dpr);
            tctx.fillStyle = 'rgba(148, 163, 184, 0.16)';
            tctx.fillRect(0, 0, 1.25, 1.25);
            return ctx.createPattern(tile, 'repeat');
          })()
        : null;
      if (pattern) {
        ctx.save();
        ctx.translate(step, step);
        ctx.scale(1 / dpr, 1 / dpr);
        ctx.fillStyle = pattern;
        ctx.fillRect(0, 0, canvasW * dpr, boardHeight * dpr);
        ctx.restore();
      }
    }

    // Embedded real chart candle cards rendered as crisp vector mini-charts right inside the whiteboard!
    for (const card of candleCards) {
      const isCardSel = card.id === selectedCardId;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = 16;
      ctx.shadowOffsetY = 4;
      ctx.fillStyle = '#14161B';
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(card.x, card.y, card.width, card.height, 10);
      } else {
        ctx.rect(card.x, card.y, card.width, card.height);
      }
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;

      // Clip card interior and draw real vector OHLC candlesticks
      ctx.save();
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(card.x, card.y, card.width, card.height, 10);
      } else {
        ctx.rect(card.x, card.y, card.width, card.height);
      }
      ctx.clip();

      // Mini header
      const headerH = 26;
      ctx.fillStyle = '#191C23';
      ctx.fillRect(card.x, card.y, card.width, headerH);
      ctx.font = '600 10.5px "Inter", sans-serif';
      ctx.fillStyle = '#E2E8F0';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        card.title || `${card.clip.symbol} · ${card.clip.timeframe}`,
        card.x + 10,
        card.y + headerH / 2
      );

      // Render OHLC bars inside card body
      ctx.save();
      ctx.translate(card.x, card.y + headerH);
      const cardVp = computeCandleViewport(
        { ...card.clip, showTimeAxis: false },
        card.width,
        Math.max(80, card.height - headerH)
      );
      renderCandleClipLayer(ctx, { ...card.clip, showTimeAxis: false }, cardVp, null);
      ctx.restore();
      ctx.restore();

      // Card border + resize handle
      ctx.strokeStyle = isCardSel ? '#2962FF' : 'rgba(255,255,255,0.14)';
      ctx.lineWidth = isCardSel ? 1.8 : 1;
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(card.x + 0.5, card.y + 0.5, card.width - 1, card.height - 1, 10);
      } else {
        ctx.rect(card.x + 0.5, card.y + 0.5, card.width - 1, card.height - 1);
      }
      ctx.stroke();

      // Bottom-right resize grip
      ctx.fillStyle = isCardSel ? '#2962FF' : 'rgba(148,163,184,0.45)';
      ctx.beginPath();
      ctx.arc(card.x + card.width - 6, card.y + card.height - 6, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Render all whiteboard shapes ON TOP of embedded candle cards (so you can draw arrows & zones right over them!)
    const identity = (pt: CanvasAnchorPoint) => pt;
    const allShapes = draftShape ? [...shapes, draftShape] : shapes;
    renderCanvasShapes(ctx, allShapes, identity, selectedShapeId);

    ctx.restore();
  }, [canvasW, boardHeight, wb.showGrid, shapes, draftShape, candleCards, selectedShapeId, selectedCardId]);

  const getLocal = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = getLocal(e);
    const identity = (pt: CanvasAnchorPoint) => pt;

    if (activeTool === 'eraser') {
      const hit = hitTestCanvasShape(shapes, x, y, identity, 12);
      if (hit) {
        commitShapes(shapes.filter((s) => s.id !== hit.id));
        if (selectedShapeId === hit.id) setSelectedShapeId(null);
      }
      return;
    }

    if (activeTool === 'step_badge') {
      const nextStep =
        shapes.reduce((m, s) => (s.kind === 'step_badge' ? Math.max(m, s.stepNumber ?? 0) : m), 0) + 1;
      const badge: CanvasShape = {
        id: nextNotebookId('sh'),
        kind: 'step_badge',
        points: [{ x, y }],
        color,
        strokeWidth,
        stepNumber: nextStep,
        text: labelText.trim() || undefined,
      };
      commitShapes([...shapes, badge]);
      setSelectedShapeId(badge.id);
      return;
    }

    if (activeTool === 'text' || activeTool === 'sticky_note') {
      const promptMsg =
        activeTool === 'sticky_note' ? 'Enter sticky note text:' : 'Enter whiteboard label:';
      const txt = labelText.trim() || window.prompt(promptMsg, '') || '';
      if (!txt.trim()) return;
      const sh: CanvasShape = {
        id: nextNotebookId('sh'),
        kind: activeTool,
        points: [{ x, y }],
        color,
        strokeWidth,
        text: txt.trim(),
      };
      commitShapes([...shapes, sh]);
      setSelectedShapeId(sh.id);
      return;
    }

    if (activeTool === 'select') {
      // Check shape hit first
      const hitShape = hitTestCanvasShape(shapes, x, y, identity, 12);
      if (hitShape) {
        setSelectedShapeId(hitShape.id);
        setSelectedCardId(null);
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = {
          mode: 'move_shape',
          startX: x,
          startY: y,
          shapeId: hitShape.id,
          origShape: hitShape,
        };
        return;
      }
      // Check embedded candle cards (top-most first)
      for (let i = candleCards.length - 1; i >= 0; i--) {
        const card = candleCards[i];
        const nearResize =
          Math.hypot(x - (card.x + card.width), y - (card.y + card.height)) <= 16;
        if (nearResize) {
          setSelectedCardId(card.id);
          setSelectedShapeId(null);
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRef.current = {
            mode: 'resize_card',
            startX: x,
            startY: y,
            cardId: card.id,
            origCard: card,
          };
          return;
        }
        if (x >= card.x && x <= card.x + card.width && y >= card.y && y <= card.y + card.height) {
          setSelectedCardId(card.id);
          setSelectedShapeId(null);
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRef.current = {
            mode: 'move_card',
            startX: x,
            startY: y,
            cardId: card.id,
            origCard: card,
          };
          return;
        }
      }
      setSelectedShapeId(null);
      setSelectedCardId(null);
      return;
    }

    // Start drawing shape
    const kind = activeTool === 'spotlight' ? 'ellipse' : activeTool;
    const draft: CanvasShape = {
      id: nextNotebookId('sh'),
      kind,
      points: [
        { x, y },
        { x, y },
      ],
      color,
      fillColor: color,
      strokeWidth,
      lineStyle: dashed ? 'dashed' : 'solid',
      showMidline: kind === 'zone',
      text: (kind === 'line' || kind === 'zone' || kind === 'ideal_candle') && labelText.trim()
        ? labelText.trim()
        : undefined,
      idealCandle:
        kind === 'ideal_candle'
          ? {
              bullish: idealBullish,
              openRatio: idealBullish ? 0.74 : 0.22,
              closeRatio: idealBullish ? 0.22 : 0.74,
            }
          : undefined,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { mode: 'draw', startX: x, startY: y };
    setDraftShape(draft);
    setSelectedShapeId(null);
    setSelectedCardId(null);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const { x, y } = getLocal(e);

    if (drag.mode === 'move_shape' && drag.shapeId && drag.origShape) {
      const moved = translateCanvasShape(drag.origShape, x - drag.startX, y - drag.startY);
      onChange((b) => ({
        ...b,
        whiteboard: {
          ...(b.whiteboard ?? wb),
          shapes: (b.whiteboard?.shapes ?? []).map((s) => (s.id === drag.shapeId ? moved : s)),
        },
      }));
      return;
    }

    if (drag.mode === 'move_card' && drag.cardId && drag.origCard) {
      const nx = Math.max(8, drag.origCard.x + (x - drag.startX));
      const ny = Math.max(8, drag.origCard.y + (y - drag.startY));
      updateCards((cards) =>
        cards.map((c) => (c.id === drag.cardId ? { ...c, x: nx, y: ny } : c))
      );
      return;
    }

    if (drag.mode === 'resize_card' && drag.cardId && drag.origCard) {
      const nw = Math.max(200, drag.origCard.width + (x - drag.startX));
      const nh = Math.max(140, drag.origCard.height + (y - drag.startY));
      updateCards((cards) =>
        cards.map((c) => (c.id === drag.cardId ? { ...c, width: nw, height: nh } : c))
      );
      return;
    }

    if (drag.mode === 'draw') {
      setDraftShape((cur) => {
        if (!cur) return cur;
        if (cur.kind === 'pen' || cur.kind === 'highlighter') {
          const prev = cur.points[cur.points.length - 1];
          if (Math.hypot(x - prev.x, y - prev.y) < 2.5) return cur;
          return { ...cur, points: [...cur.points, { x, y }] };
        }
        return { ...cur, points: [cur.points[0], { x, y }] };
      });
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (drag.mode === 'draw' && draftShape) {
      commitShapes([...shapes, draftShape]);
      setSelectedShapeId(draftShape.id);
      setDraftShape(null);
    } else if (drag.mode === 'move_shape' && drag.origShape) {
      setUndoStack((u) => [
        ...u.slice(-39),
        shapes.map((s) => (s.id === drag.origShape!.id ? drag.origShape! : s)),
      ]);
      setRedoStack([]);
    }
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((u) => u.slice(0, -1));
    setRedoStack((r) => [...r, shapes]);
    commitShapes(prev, false);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u, shapes]);
    commitShapes(next, false);
  };

  const handleExportPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const link = document.createElement('a');
    link.download = `${(wb.title || 'whiteboard').replace(/\s+/g, '_').toLowerCase()}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  const selectedCard = candleCards.find((c) => c.id === selectedCardId) ?? null;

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

  return (
    <>
      {isFullscreen && (
        <div
          onClick={() => setIsFullscreen(false)}
          className="fixed inset-0 z-[85] bg-black/75 backdrop-blur-sm"
        />
      )}
      <div
        className={`rounded-xl bg-[#14161B] border border-white/[0.09] overflow-hidden shadow-[0_8px_28px_rgba(0,0,0,0.35)] ${
          isFullscreen ? 'fixed inset-4 z-[90] flex flex-col' : ''
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-3 py-2 bg-[#191C23] border-b border-white/[0.07]">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span className="w-2 h-2 rounded-full bg-[#AB47BC] shrink-0" />
            <input
              type="text"
              value={wb.title}
              onChange={(e) =>
                onChange((b) => ({
                  ...b,
                  whiteboard: { ...(b.whiteboard ?? wb), title: e.target.value },
                }))
              }
              placeholder="Whiteboard title..."
              className="bg-transparent text-[13px] font-semibold text-[#F1F5F9] placeholder-[#6B7280] outline-none w-0 min-w-[64px] flex-1 truncate"
            />
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onDropChartCandles}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#2962FF]/15 hover:bg-[#2962FF]/25 border border-[#2962FF]/40 text-[#93C5FD] text-[11px] font-semibold transition-colors"
              title="Brush-select exact candles from chart and embed as a movable card on this whiteboard"
            >
              <Scissors className="w-3 h-3" />
              <span className="hidden sm:inline">Drop Exact Candles</span>
              <span className="sm:hidden">Candles</span>
            </button>
            <button
              type="button"
              onClick={onDropVisibleCandles}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-[#E2E8F0] text-[11px] font-medium transition-colors"
              title="Embed visible chart candles directly onto this whiteboard"
            >
              <Sparkles className="w-3 h-3 text-[#34D399]" />
              <span className="hidden sm:inline">+ Visible</span>
            </button>
            <button
              type="button"
              onClick={() =>
                onChange((b) => ({
                  ...b,
                  whiteboard: { ...(b.whiteboard ?? wb), showGrid: !wb.showGrid },
                }))
              }
              className={`p-1.5 rounded-lg transition-colors ${
                wb.showGrid ? 'text-[#7CA8FF] bg-[#2962FF]/15' : 'text-[#9598A1] hover:text-white'
              }`}
              title="Toggle dot grid"
            >
              <Grid3x3 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleExportPng}
              className="p-1.5 rounded-lg text-[#9598A1] hover:text-white hover:bg-white/10"
              title="Export Whiteboard PNG"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setIsFullscreen((v) => !v)}
              className="p-1.5 rounded-lg text-[#9598A1] hover:text-white hover:bg-white/10"
              title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Whiteboard'}
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* Drawing Tools Bar (single-row horizontally scrollable on mobile) */}
        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-[#14161B] border-b border-white/[0.06] overflow-x-auto">
          <div className="flex items-center gap-0.5 shrink-0">
            {toolBtn('select', <MousePointer2 className="w-3.5 h-3.5" />, 'Select & Move shapes / candle cards')}
            {toolBtn('pen', <Pen className="w-3.5 h-3.5" />, 'Freehand Pen')}
            {toolBtn('highlighter', <Highlighter className="w-3.5 h-3.5" />, 'Highlighter')}
            {toolBtn('arrow', <ArrowUpRight className="w-3.5 h-3.5" />, 'Arrow')}
            {toolBtn('curved_arrow', <span className="text-[12px] font-bold leading-none px-0.5">↷</span>, 'Curved Arrow')}
            {toolBtn('line', <Minus className="w-3.5 h-3.5" />, 'Line / BOS / Trendline')}
            {toolBtn('zone', <Square className="w-3.5 h-3.5" />, 'FVG / OB Zone Box')}
            {toolBtn('ellipse', <Circle className="w-3.5 h-3.5" />, 'Ellipse / Circle')}
            {toolBtn('ideal_candle', <CandlestickChart className="w-3.5 h-3.5" />, 'Draw Schematic Textbook Candle')}
            {toolBtn('sticky_note', <StickyNote className="w-3.5 h-3.5" />, 'Sticky Note')}
            {toolBtn('text', <Type className="w-3.5 h-3.5" />, 'Text Box')}
            {toolBtn('step_badge', <Hash className="w-3.5 h-3.5" />, 'Numbered Step ① ② ③')}
            {toolBtn('eraser', <Eraser className="w-3.5 h-3.5" />, 'Eraser')}

            <div className="w-px h-4 bg-white/10 mx-1" />

            <div className="flex items-center gap-1">
              {STUDIO_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className={`w-4 h-4 rounded-full transition-transform ${
                    color === c ? 'ring-2 ring-white scale-110' : 'opacity-75 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>

            {activeTool === 'ideal_candle' && (
              <div className="flex items-center gap-1 ml-1">
                <button
                  type="button"
                  onClick={() => setIdealBullish(true)}
                  className={`px-1.5 py-0.5 rounded text-[10.5px] font-semibold ${
                    idealBullish ? 'bg-[#089981] text-white' : 'bg-white/5 text-[#9598A1]'
                  }`}
                >
                  Bullish
                </button>
                <button
                  type="button"
                  onClick={() => setIdealBullish(false)}
                  className={`px-1.5 py-0.5 rounded text-[10.5px] font-semibold ${
                    !idealBullish ? 'bg-[#F23645] text-white' : 'bg-white/5 text-[#9598A1]'
                  }`}
                >
                  Bearish
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setStrokeWidth((w) => (w === 2 ? 3.5 : w === 3.5 ? 1.5 : 2))}
              className="ml-1 px-1.5 py-0.5 rounded bg-white/[0.05] text-[10.5px] font-semibold text-[#CBD5E1]"
            >
              {strokeWidth}px
            </button>
            <button
              type="button"
              onClick={() => setDashed((d) => !d)}
              className={`px-1.5 py-0.5 rounded text-[10.5px] font-medium ${
                dashed ? 'bg-[#2962FF]/25 text-[#93C5FD]' : 'bg-white/[0.05] text-[#9598A1]'
              }`}
            >
              {dashed ? 'Dashed' : 'Solid'}
            </button>
          </div>

          <div className="flex items-center gap-1">
            {(activeTool === 'line' ||
              activeTool === 'zone' ||
              activeTool === 'text' ||
              activeTool === 'sticky_note' ||
              activeTool === 'step_badge' ||
              activeTool === 'ideal_candle') && (
              <input
                type="text"
                value={labelText}
                onChange={(e) => setLabelText(e.target.value)}
                placeholder="Label text..."
                className="w-[116px] px-2 py-0.5 rounded-md bg-[#0F1115] border border-white/10 text-[11px] text-[#F1F5F9] placeholder-[#6B7280] outline-none focus:border-[#2962FF]"
              />
            )}

            {selectedCard && (
              <>
                <button
                  type="button"
                  onClick={() => onJumpToChart(selectedCard.clip)}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#2962FF]/15 text-[#93C5FD] text-[10.5px] font-semibold"
                >
                  <ExternalLink className="w-3 h-3" />
                  Jump
                </button>
                <button
                  type="button"
                  onClick={() => {
                    updateCards((cards) => cards.filter((c) => c.id !== selectedCard.id));
                    setSelectedCardId(null);
                  }}
                  className="p-1 rounded text-[#F87171] hover:bg-[#F23645]/15"
                  title="Remove selected candle card"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </>
            )}

            {selectedShapeId && (
              <button
                type="button"
                onClick={() => {
                  commitShapes(shapes.filter((s) => s.id !== selectedShapeId));
                  setSelectedShapeId(null);
                }}
                className="p-1 rounded text-[#F87171] hover:bg-[#F23645]/15"
                title="Delete selected shape"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              className="p-1 rounded text-[#9598A1] hover:text-white disabled:opacity-30"
              title="Undo"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              className="p-1 rounded text-[#9598A1] hover:text-white disabled:opacity-30"
              title="Redo"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
            {(shapes.length > 0 || candleCards.length > 0) && (
              <button
                type="button"
                onClick={() => {
                  commitShapes([]);
                  updateCards(() => []);
                  setSelectedShapeId(null);
                  setSelectedCardId(null);
                }}
                className="px-1.5 py-0.5 rounded text-[10.5px] text-[#9598A1] hover:text-[#F87171]"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Canvas */}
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
    </>
  );
};
