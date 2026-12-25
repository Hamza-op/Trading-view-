import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Plus, Trash2, X } from 'lucide-react';
import { DrawingObject, DrawingStyle, Timeframe } from '../data/types';
import { INSTRUMENTS, TIMEFRAMES } from '../data/instruments';
import { DEFAULT_FIB_LEVELS, cloneDrawingStyle, createDefaultDrawingStyle } from '../drawings/catalog';
import { getActiveDrawingAccent, isLightHexColor } from '../chart/chartThemes';
import { hexToRgba, normalizeHexColor } from '../drawings/math';
import { useTradingStore } from '../store/useTradingStore';

const TV_PALETTE: string[] = [
  '#FFFFFF', '#D1D4DC', '#B2B5BE', '#9598A1', '#787B86', '#5D606B', '#363A45', '#000000',
  '#F23645', '#FF9800', '#FBC02D', '#4CAF50', '#089981', '#00BCD4', '#2962FF', '#9C27B0',
  '#FAA1A4', '#FFCC80', '#FFF59D', '#A5D6A7', '#80CBC4', '#80DEEA', '#90BFF9', '#CE93D8',
  '#B22833', '#E65100', '#F57F17', '#1B5E20', '#00695C', '#006064', '#1848CC', '#6A1B9A',
];

const CHECKERBOARD_BG =
  'linear-gradient(45deg, #2A2E39 25%, transparent 25%), linear-gradient(-45deg, #2A2E39 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #2A2E39 75%), linear-gradient(-45deg, transparent 75%, #2A2E39 75%)';

function unixToUtcInput(sec: number): string {
  if (!Number.isFinite(sec)) return '';
  try {
    return new Date(sec * 1000).toISOString().slice(0, 16);
  } catch {
    return '';
  }
}

function utcInputToUnix(val: string, fallback: number): number {
  const ms = Date.parse(`${val}Z`);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : fallback;
}

const LineStrokePreview: React.FC<{ width: number; style?: 'solid' | 'dashed' | 'dotted' }> = ({
  width,
  style = 'solid',
}) => (
  <svg width="28" height="10" viewBox="0 0 28 10" className="shrink-0">
    <line
      x1="1"
      y1="5"
      x2="27"
      y2="5"
      stroke="currentColor"
      strokeWidth={Math.max(1, width)}
      strokeDasharray={style === 'dashed' ? '5 3' : style === 'dotted' ? '2 2.5' : undefined}
      strokeLinecap="round"
    />
  </svg>
);

interface TvColorOpacityPickerProps {
  color: string;
  opacity: number;
  showOpacity?: boolean;
  ariaLabel: string;
  opacityTestId?: string;
  onChange: (next: { color: string; opacity: number }) => void;
}

const TvColorOpacityPicker: React.FC<TvColorOpacityPickerProps> = ({
  color,
  opacity,
  showOpacity = true,
  ariaLabel,
  opacityTestId,
  onChange,
}) => {
  const [open, setOpen] = useState(false);
  const [popPos, setPopPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (btnRef.current?.contains(target) || popRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    const onScrollOrResize = (e: Event) => {
      if (e.type === 'scroll' && popRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open]);

  const toggleOpen = () => {
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      const popW = 236;
      const popH = showOpacity ? 248 : 185;
      const left = Math.max(8, Math.min(window.innerWidth - popW - 8, r.right - popW));
      const top =
        r.bottom + popH + 8 <= window.innerHeight
          ? r.bottom + 6
          : Math.max(8, r.top - popH - 6);
      setPopPos({ top, left });
    }
    setOpen((v) => !v);
  };

  return (
    <div className="relative">
      <button
        ref={btnRef}
        type="button"
        aria-label={ariaLabel}
        onClick={toggleOpen}
        className={`w-[34px] h-[30px] rounded-[4px] border p-[3px] flex items-center justify-center transition-colors ${
          open ? 'border-[#2962FF] bg-[#262933]' : 'border-[#363A45] bg-[#131722] hover:border-[#4F5464]'
        }`}
      >
        <span
          className="w-full h-full rounded-[2px] relative overflow-hidden block"
          style={{
            backgroundImage: CHECKERBOARD_BG,
            backgroundSize: '8px 8px',
            backgroundPosition: '0 0, 0 4px, 4px -4px, -4px 0',
          }}
        >
          <span
            className="absolute inset-0 block"
            style={{ backgroundColor: hexToRgba(color, opacity) }}
          />
        </span>
      </button>

      {open && (
        <div
          ref={popRef}
          style={{ top: popPos.top, left: popPos.left }}
          className="fixed z-[80] w-[236px] rounded-[6px] bg-[#1E1E1E] border border-[#363A45] shadow-[0_8px_28px_rgba(0,0,0,0.65)] p-3 space-y-2.5"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="grid grid-cols-8 gap-1">
            {TV_PALETTE.map((c) => {
              const active = color.toLowerCase() === c.toLowerCase();
              return (
                <button
                  key={c}
                  type="button"
                  aria-label={`${ariaLabel} ${c}`}
                  onClick={() => onChange({ color: c, opacity: opacity === 0 ? 1 : opacity })}
                  className={`w-[22px] h-[22px] rounded-[3px] border transition-transform hover:scale-110 ${
                    active ? 'border-white ring-1 ring-[#2962FF]' : 'border-white/15'
                  }`}
                  style={{ backgroundColor: c }}
                />
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#2E2E2E]">
            <label className="flex items-center gap-1.5 text-[11px] text-[#9598A1] cursor-pointer">
              <span className="w-5 h-5 rounded-[3px] border border-[#363A45] bg-[#131722] flex items-center justify-center text-[#DBDBDB]">
                <Plus className="w-3 h-3" />
              </span>
              <span>Custom</span>
              <input
                type="color"
                aria-label={`Custom ${ariaLabel}`}
                value={normalizeHexColor(color)}
                onChange={(e) =>
                  onChange({ color: e.target.value, opacity: opacity === 0 ? 1 : opacity })
                }
                className="sr-only"
              />
            </label>
            <span className="font-mono text-[11px] text-[#9598A1] uppercase">{color}</span>
          </div>

          {showOpacity && (
            <div className="space-y-1 pt-1.5 border-t border-[#2E2E2E]">
              <div className="flex items-center justify-between text-[11px] text-[#9598A1]">
                <span>Opacity</span>
                <span data-testid={opacityTestId} className="tabular-nums text-[#DBDBDB]">
                  {Math.round(opacity * 100)}%
                </span>
              </div>
              <input
                type="range"
                aria-label={`${ariaLabel} Opacity`}
                min={0}
                max={1}
                step={0.05}
                value={opacity}
                onChange={(e) => onChange({ color, opacity: Number(e.target.value) })}
                className="w-full h-1.5 accent-[#2962FF] cursor-pointer"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};

interface TvWidthDropdownProps {
  value: number;
  allowNone?: boolean;
  ariaLabel: string;
  onChange: (w: number) => void;
}

const TvWidthDropdown: React.FC<TvWidthDropdownProps> = ({
  value,
  allowNone = false,
  ariaLabel,
  onChange,
}) => {
  const [open, setOpen] = useState(false);
  const [popPos, setPopPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (btnRef.current?.contains(target) || popRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    const onScrollOrResize = (e: Event) => {
      if (e.type === 'scroll' && popRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open]);

  const widths = allowNone ? [0, 1, 2, 3, 4] : [1, 2, 3, 4];

  const toggleOpen = () => {
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      const popW = 108;
      const popH = widths.length * 32 + 12;
      const left = Math.max(8, Math.min(window.innerWidth - popW - 8, r.right - popW));
      const top =
        r.bottom + popH + 8 <= window.innerHeight ? r.bottom + 4 : Math.max(8, r.top - popH - 4);
      setPopPos({ top, left });
    }
    setOpen((v) => !v);
  };

  return (
    <div className="relative">
      <button
        ref={btnRef}
        type="button"
        aria-label={ariaLabel}
        onClick={toggleOpen}
        className={`h-[30px] px-2 rounded-[4px] border flex items-center gap-1.5 text-[12px] text-[#DBDBDB] transition-colors ${
          open ? 'border-[#2962FF] bg-[#262933]' : 'border-[#363A45] bg-[#131722] hover:border-[#4F5464]'
        }`}
      >
        {value === 0 ? (
          <span className="text-[11px] text-[#9598A1] w-[28px] text-center">Off</span>
        ) : (
          <LineStrokePreview width={value} />
        )}
        <ChevronDown className="w-3 h-3 text-[#787B86]" />
      </button>

      {open && (
        <div
          ref={popRef}
          style={{ top: popPos.top, left: popPos.left }}
          className="fixed z-[80] w-[108px] rounded-[6px] bg-[#1E1E1E] border border-[#363A45] shadow-2xl py-1"
        >
          {widths.map((w) => (
            <button
              key={w}
              type="button"
              data-testid={w === 0 ? 'settings-border-width-none' : undefined}
              onClick={() => {
                onChange(w);
                setOpen(false);
              }}
              className={`w-full px-2.5 py-1.5 flex items-center justify-between text-[12px] hover:bg-[#2E2E2E] ${
                value === w ? 'text-[#2962FF] bg-[#2962FF]/10' : 'text-[#DBDBDB]'
              }`}
            >
              {w === 0 ? (
                <span className="text-[11px]">None</span>
              ) : (
                <>
                  <LineStrokePreview width={w} />
                  <span className="tabular-nums text-[11px]">{w}px</span>
                </>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

interface TvLineStyleDropdownProps {
  value: 'solid' | 'dashed' | 'dotted';
  ariaLabel: string;
  onChange: (s: 'solid' | 'dashed' | 'dotted') => void;
}

const TvLineStyleDropdown: React.FC<TvLineStyleDropdownProps> = ({
  value,
  ariaLabel,
  onChange,
}) => {
  const [open, setOpen] = useState(false);
  const [popPos, setPopPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (btnRef.current?.contains(target) || popRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    const onScrollOrResize = (e: Event) => {
      if (e.type === 'scroll' && popRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open]);

  const toggleOpen = () => {
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      const popW = 112;
      const popH = 108;
      const left = Math.max(8, Math.min(window.innerWidth - popW - 8, r.right - popW));
      const top =
        r.bottom + popH + 8 <= window.innerHeight ? r.bottom + 4 : Math.max(8, r.top - popH - 4);
      setPopPos({ top, left });
    }
    setOpen((v) => !v);
  };

  return (
    <div className="relative">
      <button
        ref={btnRef}
        type="button"
        aria-label={ariaLabel}
        onClick={toggleOpen}
        className={`h-[30px] px-2 rounded-[4px] border flex items-center gap-1.5 text-[#DBDBDB] transition-colors ${
          open ? 'border-[#2962FF] bg-[#262933]' : 'border-[#363A45] bg-[#131722] hover:border-[#4F5464]'
        }`}
      >
        <LineStrokePreview width={1.6} style={value} />
        <ChevronDown className="w-3 h-3 text-[#787B86]" />
      </button>

      {open && (
        <div
          ref={popRef}
          style={{ top: popPos.top, left: popPos.left }}
          className="fixed z-[80] w-[112px] rounded-[6px] bg-[#1E1E1E] border border-[#363A45] shadow-2xl py-1"
        >
          {(['solid', 'dashed', 'dotted'] as const).map((ls) => (
            <button
              key={ls}
              type="button"
              onClick={() => {
                onChange(ls);
                setOpen(false);
              }}
              className={`w-full px-2.5 py-1.5 flex items-center justify-between text-[12px] hover:bg-[#2E2E2E] capitalize ${
                value === ls ? 'text-[#2962FF] bg-[#2962FF]/10' : 'text-[#DBDBDB]'
              }`}
            >
              <LineStrokePreview width={1.6} style={ls} />
              <span className="text-[11px]">{ls}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export const DrawingSettingsModal: React.FC = () => {
  const editingId = useTradingStore((s) => s.editingDrawingSettingsId);
  const drawings = useTradingStore((s) => s.drawings);
  const drawingTemplates = useTradingStore((s) => s.drawingTemplates);
  const updateDrawing = useTradingStore((s) => s.updateDrawing);
  const saveDrawingTemplate = useTradingStore((s) => s.saveDrawingTemplate);
  const deleteDrawingTemplate = useTradingStore((s) => s.deleteDrawingTemplate);
  const setToolDefaults = useTradingStore((s) => s.setToolDefaults);
  const setEditingDrawingSettingsId = useTradingStore((s) => s.setEditingDrawingSettingsId);

  const [tab, setTab] = useState<'style' | 'text' | 'coordinates' | 'visibility'>('style');
  const [newFibRatio, setNewFibRatio] = useState('0.886');
  const [tplOpen, setTplOpen] = useState(false);
  const [savingTpl, setSavingTpl] = useState(false);
  const [tplName, setTplName] = useState('');
  const tplRef = useRef<HTMLDivElement | null>(null);

  // Capture exact pre-modal snapshot so TradingView "Cancel" cleanly restores everything
  const snapshotRef = useRef<{
    id: string;
    drawing: DrawingObject;
    storeDrawings: DrawingObject[];
    changed: boolean;
    prevToolStyle: Partial<DrawingStyle> | undefined;
    prevToolVis: Timeframe[] | undefined;
  } | null>(null);

  const drawing = editingId ? drawings.find((d) => d.id === editingId) : null;

  useEffect(() => {
    if (!drawing) {
      snapshotRef.current = null;
      return;
    }
    if (snapshotRef.current?.id !== drawing.id) {
      const st = useTradingStore.getState();
      snapshotRef.current = {
        id: drawing.id,
        drawing: {
          ...drawing,
          points: drawing.points.map((p) => ({ ...p })),
          style: cloneDrawingStyle(drawing.style),
          visibleTimeframes: [...drawing.visibleTimeframes],
          positionMeta: drawing.positionMeta ? { ...drawing.positionMeta } : undefined,
        },
        storeDrawings: st.drawings,
        changed: false,
        prevToolStyle: st.toolDefaultStyles[drawing.tool]
          ? cloneDrawingStyle(st.toolDefaultStyles[drawing.tool] as DrawingStyle)
          : undefined,
        prevToolVis: st.toolDefaultVisibility[drawing.tool]
          ? [...st.toolDefaultVisibility[drawing.tool]!]
          : undefined,
      };
      setTab('style');
      setTplOpen(false);
      setSavingTpl(false);
    }
  }, [drawing]);

  useEffect(() => {
    if (!tplOpen) return;
    const onDown = (e: MouseEvent) => {
      if (tplRef.current && !tplRef.current.contains(e.target as Node)) {
        setTplOpen(false);
        setSavingTpl(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [tplOpen]);

  useEffect(() => {
    if (!drawing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (savingTpl) {
        setSavingTpl(false);
        return;
      }
      if (tplOpen) {
        setTplOpen(false);
        return;
      }
      const snap = snapshotRef.current;
      if (snap && snap.id === drawing.id) {
        updateDrawing(
          drawing.id,
          {
            points: snap.drawing.points,
            style: snap.drawing.style,
            text: snap.drawing.text,
            visibleTimeframes: snap.drawing.visibleTimeframes,
            positionMeta: snap.drawing.positionMeta,
          },
          false
        );
        setToolDefaults(drawing.tool, snap.prevToolStyle, snap.prevToolVis ?? []);
      }
      setEditingDrawingSettingsId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawing, tplOpen, savingTpl, updateDrawing, setToolDefaults, setEditingDrawingSettingsId]);

  if (!drawing) return null;

  const spec = INSTRUMENTS[drawing.symbol] ?? { decimals: 5, tickSize: 0.00001 };
  const isPosition = drawing.tool === 'long_position' || drawing.tool === 'short_position';
  const isRect = drawing.tool === 'rectangle';
  const isFib = drawing.tool === 'fib_retracement';
  const supportsExtend = [
    'trend_line',
    'arrow',
    'info_line',
    'trend_angle',
    'regression_trend',
    'inside_pitchfork',
    'pitchfan',
    'trend_fib_time',
    'parallel_channel',
    'flat_channel',
    'disjoint_channel',
    'rectangle',
    'fib_retracement',
    'fib_extension',
    'fib_channel',
    'frvp',
  ].includes(drawing.tool);

  const supportsMidline = [
    'rectangle',
    'rotated_rectangle',
    'parallel_channel',
    'flat_channel',
    'disjoint_channel',
  ].includes(drawing.tool);

  const supportsFill = [
    'brush',
    'polyline',
    'rectangle',
    'rotated_rectangle',
    'circle',
    'ellipse',
    'triangle',
    'arc',
    'parallel_channel',
    'regression_trend',
    'flat_channel',
    'disjoint_channel',
    'fib_retracement',
    'fib_circles',
    'fib_wedge',
    'gann_box',
    'gann_square',
    'gann_square_fixed',
    'xabcd_pattern',
    'cypher_pattern',
    'abcd_pattern',
    'head_shoulders',
    'triangle_pattern',
    'three_drives',
    'forecast',
    'projection',
    'price_range',
    'date_range',
    'date_price_range',
  ].includes(drawing.tool);

  const applyLiveUpdate = (patch: Partial<DrawingObject>) => {
    if (snapshotRef.current) snapshotRef.current.changed = true;
    updateDrawing(drawing.id, patch, false);
  };

  const patchStyle = (partial: Partial<DrawingStyle>) => {
    applyLiveUpdate({ style: cloneDrawingStyle({ ...drawing.style, ...partial }) });
  };

  const handleCancel = () => {
    const snap = snapshotRef.current;
    if (snap && snap.id === drawing.id) {
      updateDrawing(
        drawing.id,
        {
          points: snap.drawing.points,
          style: snap.drawing.style,
          text: snap.drawing.text,
          visibleTimeframes: snap.drawing.visibleTimeframes,
          positionMeta: snap.drawing.positionMeta,
        },
        false
      );
      setToolDefaults(drawing.tool, snap.prevToolStyle, snap.prevToolVis ?? []);
    }
    setEditingDrawingSettingsId(null);
  };

  const handleOk = () => {
    const snap = snapshotRef.current;
    if (snap && snap.id === drawing.id && snap.changed) {
      useTradingStore.getState().pushDrawingUndoSnapshot(snap.storeDrawings);
    }
    // Ensure current drawing style & visibility are saved as permanent one-time defaults for this tool
    setToolDefaults(drawing.tool, drawing.style, drawing.visibleTimeframes);
    setEditingDrawingSettingsId(null);
  };

  const handleApplyDefault = () => {
    const cs = useTradingStore.getState().chartSettings;
    const factory = createDefaultDrawingStyle(
      drawing.tool,
      getActiveDrawingAccent(cs),
      isLightHexColor(cs.backgroundColor)
    );
    applyLiveUpdate({ style: factory, visibleTimeframes: [...TIMEFRAMES] });
    setToolDefaults(drawing.tool, undefined, []);
    setTplOpen(false);
  };

  const fibLevels = drawing.style.fibLevels ?? DEFAULT_FIB_LEVELS;
  const strokeAlpha = drawing.style.showBorder === false ? 0 : (drawing.style.strokeOpacity ?? 1);
  const borderVisible =
    drawing.style.showBorder !== false && strokeAlpha > 0 && drawing.style.lineWidth > 0;
  const fillAlpha = drawing.style.showFill === false ? 0 : drawing.style.fillOpacity;
  const fillVisible = drawing.style.showFill !== false && fillAlpha > 0;
  const midlineEnabled =
    drawing.tool === 'rectangle'
      ? Boolean(drawing.style.showMidline)
      : drawing.style.showMidline !== false;
  const midlineAlpha = drawing.style.midlineOpacity ?? 0.85;

  const toolTemplates = drawingTemplates.filter((t) => !t.tool || t.tool === drawing.tool);

  const checkboxCls = 'w-4 h-4 rounded-[3px] accent-[#2962FF] cursor-pointer shrink-0';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawing-settings-title"
      data-testid="drawing-settings-modal"
      className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={handleOk}
    >
      <div
        className="w-full max-w-[424px] max-h-[88dvh] flex flex-col bg-[#1E1E1E] border border-[#2E2E2E] rounded-t-xl sm:rounded-[8px] shadow-[0_12px_40px_rgba(0,0,0,0.7)] text-[13px] text-[#DBDBDB]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* TradingView Header */}
        <div className="flex items-center justify-between px-5 pt-4 pb-2.5">
          <h2 id="drawing-settings-title" className="text-[17px] font-semibold text-[#F2F2F2] tracking-[-0.01em]">
            {drawing.name}
          </h2>
          <button
            type="button"
            onClick={handleCancel}
            aria-label="Close drawing settings"
            className="w-7 h-7 rounded-[4px] flex items-center justify-center text-[#9598A1] hover:text-[#F2F2F2] hover:bg-[#2E2E2E] transition-colors"
          >
            <X className="w-[18px] h-[18px]" strokeWidth={1.6} />
          </button>
        </div>

        {/* TradingView Tab Bar */}
        <div className="flex border-b border-[#2E2E2E] px-5 gap-6">
          {(['style', 'text', 'coordinates', 'visibility'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`py-2.5 text-[13px] font-medium capitalize border-b-2 -mb-[1px] transition-colors ${
                tab === t
                  ? 'border-[#2962FF] text-[#F2F2F2]'
                  : 'border-transparent text-[#9598A1] hover:text-[#DBDBDB]'
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        {/* Tab Body */}
        <div className="flex-1 min-h-0 px-5 py-4 overflow-y-auto space-y-3.5 pb-[env(safe-area-inset-bottom)]">
          {tab === 'style' && (
            <>
              {/* Row 1: Line / Border */}
              <div className="flex items-center justify-between gap-3">
                <label className="flex items-center gap-2.5 text-[#DBDBDB] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    data-testid="settings-border-toggle"
                    checked={borderVisible}
                    onChange={(e) =>
                      patchStyle({
                        showBorder: e.target.checked,
                        strokeOpacity: e.target.checked ? (strokeAlpha > 0 ? strokeAlpha : 1) : 0,
                        lineWidth: e.target.checked
                          ? Math.max(1, drawing.style.lineWidth || 1)
                          : drawing.style.lineWidth,
                      })
                    }
                    className={checkboxCls}
                  />
                  <span>{isRect ? 'Border' : 'Line'}</span>
                </label>

                <div className={`flex items-center gap-1.5 ${borderVisible ? '' : 'opacity-45'}`}>
                  <TvColorOpacityPicker
                    color={drawing.style.strokeColor}
                    opacity={strokeAlpha}
                    ariaLabel="Line color"
                    opacityTestId="settings-border-opacity-val"
                    onChange={({ color, opacity }) =>
                      patchStyle({
                        strokeColor: color,
                        strokeOpacity: opacity,
                        showBorder: opacity > 0,
                        lineWidth:
                          opacity > 0 ? Math.max(1, drawing.style.lineWidth || 1) : drawing.style.lineWidth,
                      })
                    }
                  />
                  <TvWidthDropdown
                    value={borderVisible ? drawing.style.lineWidth : 0}
                    allowNone={supportsFill}
                    ariaLabel="Line width"
                    onChange={(w) =>
                      patchStyle({
                        lineWidth: w,
                        showBorder: w > 0,
                        strokeOpacity: w > 0 ? (strokeAlpha > 0 ? strokeAlpha : 1) : 0,
                      })
                    }
                  />
                  <TvLineStyleDropdown
                    value={drawing.style.lineStyle}
                    ariaLabel="Line style"
                    onChange={(ls) => patchStyle({ lineStyle: ls })}
                  />
                </div>
              </div>

              {/* Row 2: Background Fill */}
              {supportsFill && (
                <div className="flex items-center justify-between gap-3">
                  <label className="flex items-center gap-2.5 text-[#DBDBDB] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      data-testid="settings-fill-toggle"
                      checked={fillVisible}
                      onChange={(e) =>
                        patchStyle({
                          showFill: e.target.checked,
                          fillOpacity: e.target.checked ? Math.max(0.15, drawing.style.fillOpacity) : 0,
                        })
                      }
                      className={checkboxCls}
                    />
                    <span>Background</span>
                  </label>

                  <div className={fillVisible ? '' : 'opacity-45'}>
                    <TvColorOpacityPicker
                      color={drawing.style.fillColor}
                      opacity={fillAlpha}
                      ariaLabel="Background fill color"
                      onChange={({ color, opacity }) =>
                        patchStyle({
                          fillColor: color,
                          fillOpacity: opacity,
                          showFill: opacity > 0,
                        })
                      }
                    />
                  </div>
                </div>
              )}

              {/* Row 3: Middle Line (50%) */}
              {supportsMidline && (
                <div className="flex items-center justify-between gap-3">
                  <label className="flex items-center gap-2.5 text-[#DBDBDB] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      data-testid="settings-midline-toggle"
                      checked={midlineEnabled}
                      onChange={(e) => patchStyle({ showMidline: e.target.checked })}
                      className={checkboxCls}
                    />
                    <span>Middle line</span>
                  </label>

                  <div className={`flex items-center gap-1.5 ${midlineEnabled ? '' : 'opacity-45 pointer-events-none'}`}>
                    <TvColorOpacityPicker
                      color={drawing.style.midlineColor || drawing.style.strokeColor}
                      opacity={midlineAlpha}
                      ariaLabel="Middle line color"
                      onChange={({ color, opacity }) =>
                        patchStyle({ midlineColor: color, midlineOpacity: opacity })
                      }
                    />
                    <TvWidthDropdown
                      value={drawing.style.midlineWidth ?? 1}
                      ariaLabel="Middle line width"
                      onChange={(w) => patchStyle({ midlineWidth: w })}
                    />
                    <TvLineStyleDropdown
                      value={drawing.style.midlineStyle ?? 'dashed'}
                      ariaLabel="Middle line style"
                      onChange={(ls) => patchStyle({ midlineStyle: ls })}
                    />
                  </div>
                </div>
              )}

              {/* Row 4: Extend Left / Right */}
              {supportsExtend && (
                <div className="space-y-2.5 pt-2.5 border-t border-[#2E2E2E]">
                  <label className="flex items-center gap-2.5 text-[#DBDBDB] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={!!drawing.style.extendLeft}
                      onChange={(e) => patchStyle({ extendLeft: e.target.checked })}
                      className={checkboxCls}
                    />
                    <span>Extend left line</span>
                  </label>
                  <label className="flex items-center gap-2.5 text-[#DBDBDB] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={!!drawing.style.extendRight}
                      onChange={(e) => patchStyle({ extendRight: e.target.checked })}
                      className={checkboxCls}
                    />
                    <span>Extend right line</span>
                  </label>
                </div>
              )}

              {/* Fib Retracement Custom Levels & Label Options */}
              {isFib && (
                <div className="space-y-3 pt-3 border-t border-[#2E2E2E]">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <label className="flex items-center gap-2 text-[#DBDBDB] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={drawing.style.showFibTrendline !== false}
                        onChange={(e) => patchStyle({ showFibTrendline: e.target.checked })}
                        className={checkboxCls}
                      />
                      <span>Trend line</span>
                    </label>
                    <label className="flex items-center gap-2 text-[#DBDBDB] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={drawing.style.showPrices !== false}
                        onChange={(e) => patchStyle({ showPrices: e.target.checked })}
                        className={checkboxCls}
                      />
                      <span>Prices</span>
                    </label>
                    <label className="flex items-center gap-2 text-[#DBDBDB] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={!!drawing.style.fibPercentMode}
                        onChange={(e) => patchStyle({ fibPercentMode: e.target.checked })}
                        className={checkboxCls}
                      />
                      <span>%</span>
                    </label>
                    <label className="flex items-center gap-2 text-[#DBDBDB] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={!!drawing.style.reverseFib}
                        onChange={(e) => patchStyle({ reverseFib: e.target.checked })}
                        className={checkboxCls}
                      />
                      <span>Reverse</span>
                    </label>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#9598A1]">Labels</span>
                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label="Fib label horizontal alignment"
                        value={drawing.style.fibLabelAlign ?? 'left'}
                        onChange={(e) =>
                          patchStyle({ fibLabelAlign: e.target.value as 'left' | 'center' | 'right' })
                        }
                        className="h-[28px] bg-[#131722] border border-[#363A45] rounded-[4px] px-2 text-[12px] text-[#DBDBDB]"
                      >
                        <option value="left">Left</option>
                        <option value="center">Center</option>
                        <option value="right">Right</option>
                      </select>
                      <select
                        aria-label="Fib label vertical position"
                        value={drawing.style.fibLabelPosition ?? 'top'}
                        onChange={(e) =>
                          patchStyle({ fibLabelPosition: e.target.value as 'top' | 'middle' | 'bottom' })
                        }
                        className="h-[28px] bg-[#131722] border border-[#363A45] rounded-[4px] px-2 text-[12px] text-[#DBDBDB]"
                      >
                        <option value="top">Top</option>
                        <option value="middle">Middle</option>
                        <option value="bottom">Bottom</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 max-h-44 overflow-y-auto pr-0.5">
                    {fibLevels.map((lv, idx) => (
                      <div
                        key={`${lv.level}-${idx}`}
                        className="flex items-center gap-1.5 bg-[#131722] border border-[#2E2E2E] rounded-[4px] px-2 py-1"
                      >
                        <input
                          type="checkbox"
                          checked={lv.visible}
                          onChange={(e) => {
                            const next = fibLevels.map((item, i) =>
                              i === idx ? { ...item, visible: e.target.checked } : item
                            );
                            patchStyle({ fibLevels: next });
                          }}
                          className="w-3.5 h-3.5 accent-[#2962FF] cursor-pointer"
                        />
                        <input
                          type="number"
                          step="0.001"
                          value={lv.level}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            if (!Number.isFinite(val)) return;
                            const next = fibLevels.map((item, i) =>
                              i === idx ? { ...item, level: val } : item
                            );
                            patchStyle({ fibLevels: next });
                          }}
                          className="w-14 bg-transparent tabular-nums text-[12px] text-[#F2F2F2] focus:outline-none"
                        />
                        <input
                          type="color"
                          value={normalizeHexColor(lv.color)}
                          onChange={(e) => {
                            const next = fibLevels.map((item, i) =>
                              i === idx ? { ...item, color: e.target.value } : item
                            );
                            patchStyle({ fibLevels: next });
                          }}
                          className="w-4 h-4 rounded-[2px] border border-[#363A45] bg-transparent cursor-pointer ml-auto"
                        />
                        <button
                          type="button"
                          disabled={fibLevels.length <= 1}
                          onClick={() => {
                            const next = fibLevels.filter((_, i) => i !== idx);
                            if (next.length > 0) patchStyle({ fibLevels: next });
                          }}
                          aria-label={`Remove fib level ${lv.level}`}
                          className="text-[#787B86] hover:text-[#F23645] disabled:opacity-30 disabled:pointer-events-none"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      step="0.001"
                      value={newFibRatio}
                      onChange={(e) => setNewFibRatio(e.target.value)}
                      placeholder="0.886"
                      className="flex-1 h-[28px] bg-[#131722] border border-[#363A45] rounded-[4px] px-2 tabular-nums text-[12px] text-[#F2F2F2] focus:outline-none focus:border-[#2962FF]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const num = parseFloat(newFibRatio);
                        if (!Number.isFinite(num)) return;
                        patchStyle({
                          fibLevels: [...fibLevels, { level: num, color: '#2962FF', visible: true }],
                        });
                      }}
                      className="h-[28px] px-2.5 rounded-[4px] bg-[#2A2E39] hover:bg-[#363A45] text-[#F2F2F2] text-[12px] flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Subtle TradingView persistence hint */}
              <div className="pt-2 text-[11px] text-[#787B86]">
                Style changes are automatically saved as the default for new {drawing.name} drawings.
              </div>
            </>
          )}

          {tab === 'text' && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <TvColorOpacityPicker
                  color={drawing.style.textColor || drawing.style.strokeColor}
                  opacity={1}
                  showOpacity={false}
                  ariaLabel="Text color"
                  onChange={({ color }) => patchStyle({ textColor: color })}
                />
                <select
                  aria-label="Font size"
                  value={drawing.style.fontSize || (isFib ? 13 : 12)}
                  onChange={(e) => patchStyle({ fontSize: Number(e.target.value) })}
                  className="h-[30px] bg-[#131722] border border-[#363A45] rounded-[4px] px-2 text-[12px] tabular-nums text-[#DBDBDB] focus:outline-none focus:border-[#2962FF]"
                >
                  {[10, 11, 12, 13, 14, 16, 18, 20, 24, 28].map((sz) => (
                    <option key={sz} value={sz}>
                      {sz}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => patchStyle({ bold: !drawing.style.bold })}
                  aria-label="Bold text"
                  className={`w-[30px] h-[30px] rounded-[4px] font-bold border text-[12px] transition-colors ${
                    drawing.style.bold
                      ? 'bg-[#2962FF] border-[#2962FF] text-white'
                      : 'bg-[#131722] border-[#363A45] text-[#DBDBDB] hover:border-[#4F5464]'
                  }`}
                >
                  B
                </button>
                <button
                  type="button"
                  onClick={() => patchStyle({ italic: !drawing.style.italic })}
                  aria-label="Italic text"
                  className={`w-[30px] h-[30px] rounded-[4px] italic border text-[12px] transition-colors ${
                    drawing.style.italic
                      ? 'bg-[#2962FF] border-[#2962FF] text-white'
                      : 'bg-[#131722] border-[#363A45] text-[#DBDBDB] hover:border-[#4F5464]'
                  }`}
                >
                  I
                </button>
              </div>

              <textarea
                rows={3}
                value={drawing.text ?? ''}
                placeholder="Add text..."
                onChange={(e) => applyLiveUpdate({ text: e.target.value })}
                className="w-full bg-[#131722] border border-[#363A45] rounded-[4px] px-3 py-2 text-[13px] text-[#F2F2F2] placeholder:text-[#787B86] focus:outline-none focus:border-[#2962FF] resize-none"
              />

              {isRect && (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[#9598A1]">Text alignment</span>
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Text vertical align"
                      value={drawing.style.textAlignV ?? 'top'}
                      onChange={(e) =>
                        patchStyle({ textAlignV: e.target.value as 'top' | 'middle' | 'bottom' })
                      }
                      className="h-[30px] bg-[#131722] border border-[#363A45] rounded-[4px] px-2 text-[12px] text-[#DBDBDB]"
                    >
                      <option value="top">Top</option>
                      <option value="middle">Middle</option>
                      <option value="bottom">Bottom</option>
                    </select>
                    <select
                      aria-label="Text horizontal align"
                      value={drawing.style.textAlignH ?? 'left'}
                      onChange={(e) =>
                        patchStyle({ textAlignH: e.target.value as 'left' | 'center' | 'right' })
                      }
                      className="h-[30px] bg-[#131722] border border-[#363A45] rounded-[4px] px-2 text-[12px] text-[#DBDBDB]"
                    >
                      <option value="left">Left</option>
                      <option value="center">Center</option>
                      <option value="right">Right</option>
                    </select>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'coordinates' && (
            <div className="space-y-3.5">
              {isPosition && drawing.positionMeta && (
                <div className="space-y-2.5 pb-3 border-b border-[#2E2E2E]">
                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="space-y-1">
                      <span className="text-[12px] text-[#9598A1] block">Entry price</span>
                      <input
                        type="number"
                        step={spec.tickSize}
                        value={drawing.points[0]?.price ?? 0}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (!Number.isFinite(v)) return;
                          applyLiveUpdate({ points: drawing.points.map((pt) => ({ ...pt, price: v })) });
                        }}
                        className="w-full h-[30px] bg-[#131722] border border-[#363A45] rounded-[4px] px-2.5 tabular-nums text-[#F2F2F2] focus:outline-none focus:border-[#2962FF]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[12px] text-[#9598A1] block">Risk %</span>
                      <input
                        type="number"
                        step="0.25"
                        min="0.1"
                        max="25"
                        value={drawing.positionMeta.riskPercent}
                        onChange={(e) => {
                          const raw = parseFloat(e.target.value);
                          if (!Number.isFinite(raw) || raw <= 0) return;
                          const v = Math.min(100, Math.max(0.01, raw));
                          applyLiveUpdate({ positionMeta: { ...drawing.positionMeta!, riskPercent: v } });
                        }}
                        className="w-full h-[30px] bg-[#131722] border border-[#363A45] rounded-[4px] px-2.5 tabular-nums text-[#F2F2F2] focus:outline-none focus:border-[#2962FF]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[12px] text-[#089981] block">Profit level (TP)</span>
                      <input
                        type="number"
                        step={spec.tickSize}
                        value={drawing.positionMeta.targetPrice}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (!Number.isFinite(v)) return;
                          applyLiveUpdate({ positionMeta: { ...drawing.positionMeta!, targetPrice: v } });
                        }}
                        className="w-full h-[30px] bg-[#131722] border border-[#089981]/50 rounded-[4px] px-2.5 tabular-nums text-[#F2F2F2] focus:outline-none focus:border-[#089981]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[12px] text-[#F23645] block">Stop level (SL)</span>
                      <input
                        type="number"
                        step={spec.tickSize}
                        value={drawing.positionMeta.stopPrice}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (!Number.isFinite(v)) return;
                          applyLiveUpdate({ positionMeta: { ...drawing.positionMeta!, stopPrice: v } });
                        }}
                        className="w-full h-[30px] bg-[#131722] border border-[#F23645]/50 rounded-[4px] px-2.5 tabular-nums text-[#F2F2F2] focus:outline-none focus:border-[#F23645]"
                      />
                    </label>
                  </div>
                </div>
              )}

              <div className="space-y-2.5">
                {drawing.points.map((pt, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <span className="w-12 text-[12px] text-[#9598A1] shrink-0">#{idx + 1}</span>
                    <input
                      type="number"
                      aria-label={`Point ${idx + 1} price`}
                      step={spec.tickSize}
                      value={Number(pt.price.toFixed(spec.decimals))}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value);
                        if (!Number.isFinite(val)) return;
                        const next = isPosition
                          ? drawing.points.map((p) => ({ ...p, price: val }))
                          : drawing.points.map((p, i) => (i === idx ? { ...p, price: val } : p));
                        applyLiveUpdate({ points: next });
                      }}
                      className="w-[116px] h-[30px] bg-[#131722] border border-[#363A45] rounded-[4px] px-2 tabular-nums text-[12px] text-[#F2F2F2] focus:outline-none focus:border-[#2962FF]"
                    />
                    <input
                      type="datetime-local"
                      aria-label={`Point ${idx + 1} time`}
                      value={unixToUtcInput(pt.time)}
                      onChange={(e) => {
                        const nextTime = utcInputToUnix(e.target.value, pt.time);
                        const next = drawing.points.map((p, i) => (i === idx ? { ...p, time: nextTime } : p));
                        applyLiveUpdate({ points: next });
                      }}
                      className="flex-1 min-w-0 h-[30px] bg-[#131722] border border-[#363A45] rounded-[4px] px-2 tabular-nums text-[12px] text-[#F2F2F2] focus:outline-none focus:border-[#2962FF]"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'visibility' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[#9598A1]">Visible on timeframes</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => applyLiveUpdate({ visibleTimeframes: [...TIMEFRAMES] })}
                    className="px-2 py-0.5 rounded-[4px] bg-[#2A2E39] hover:bg-[#363A45] text-[11px] text-[#DBDBDB]"
                  >
                    All
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      applyLiveUpdate({ visibleTimeframes: ['1m', '3m', '5m', '15m', '30m', '1H'] })
                    }
                    className="px-2 py-0.5 rounded-[4px] bg-[#2A2E39] hover:bg-[#363A45] text-[11px] text-[#DBDBDB]"
                  >
                    Intraday
                  </button>
                  <button
                    type="button"
                    onClick={() => applyLiveUpdate({ visibleTimeframes: ['4H', '1D', '1W', '1M'] })}
                    className="px-2 py-0.5 rounded-[4px] bg-[#2A2E39] hover:bg-[#363A45] text-[11px] text-[#DBDBDB]"
                  >
                    HTF
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-5 gap-1.5">
                {TIMEFRAMES.map((tf) => {
                  const active = drawing.visibleTimeframes.includes(tf);
                  return (
                    <button
                      key={tf}
                      type="button"
                      onClick={() => {
                        const next = active
                          ? drawing.visibleTimeframes.filter((x) => x !== tf)
                          : [...drawing.visibleTimeframes, tf];
                        applyLiveUpdate({ visibleTimeframes: next.length ? next : [tf] });
                      }}
                      className={`h-[30px] rounded-[4px] tabular-nums text-[12px] border transition-colors ${
                        active
                          ? 'bg-[#2962FF]/15 border-[#2962FF] text-[#F2F2F2] font-medium'
                          : 'bg-[#131722] border-[#363A45] text-[#787B86] hover:text-[#DBDBDB]'
                      }`}
                    >
                      {tf}
                    </button>
                  );
                })}
              </div>

              <div className="pt-1 text-[11px] text-[#787B86]">
                Visibility settings are also remembered for new {drawing.name} drawings.
              </div>
            </div>
          )}
        </div>

        {/* Authentic TradingView Footer: Template dropdown (left) + Cancel / Ok (right) */}
        <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-[#2E2E2E]">
          <div ref={tplRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setTplOpen((v) => !v);
                setSavingTpl(false);
              }}
              className="h-[32px] px-3 rounded-[4px] border border-[#363A45] bg-transparent hover:bg-[#2A2E39] text-[#DBDBDB] text-[13px] flex items-center gap-1.5 transition-colors"
            >
              <span>Template</span>
              <ChevronDown className="w-3.5 h-3.5 text-[#9598A1]" />
            </button>

            {tplOpen && (
              <div className="absolute left-0 bottom-full mb-1.5 z-[60] w-[220px] rounded-[6px] bg-[#1E1E1E] border border-[#363A45] shadow-[0_8px_28px_rgba(0,0,0,0.65)] py-1.5 text-[13px]">
                {savingTpl ? (
                  <form
                    className="px-2.5 py-1.5 space-y-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const clean = tplName.trim();
                      if (!clean) return;
                      saveDrawingTemplate(clean, drawing.style, drawing.tool);
                      setTplName('');
                      setSavingTpl(false);
                      setTplOpen(false);
                    }}
                  >
                    <input
                      type="text"
                      autoFocus
                      value={tplName}
                      onChange={(e) => setTplName(e.target.value)}
                      placeholder="Template name..."
                      className="w-full h-[28px] bg-[#131722] border border-[#363A45] rounded-[4px] px-2 text-[12px] text-[#F2F2F2] focus:outline-none focus:border-[#2962FF]"
                    />
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSavingTpl(false)}
                        className="px-2 py-1 rounded text-[11px] text-[#9598A1] hover:text-[#F2F2F2]"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="px-2.5 py-1 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white text-[11px] font-medium"
                      >
                        Save
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setSavingTpl(true)}
                      className="w-full text-left px-3 py-1.5 hover:bg-[#2E2E2E] text-[#DBDBDB]"
                    >
                      Save as...
                    </button>
                    <button
                      type="button"
                      onClick={handleApplyDefault}
                      className="w-full text-left px-3 py-1.5 hover:bg-[#2E2E2E] text-[#DBDBDB]"
                    >
                      Apply Default
                    </button>
                    {toolTemplates.length > 0 && (
                      <>
                        <div className="h-px bg-[#2E2E2E] my-1" />
                        <div className="max-h-36 overflow-y-auto">
                          {toolTemplates.map((tpl) => (
                            <div
                              key={tpl.id}
                              className="flex items-center justify-between px-3 py-1.5 hover:bg-[#2E2E2E] group"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  patchStyle(tpl.style);
                                  setTplOpen(false);
                                }}
                                className="flex-1 text-left truncate text-[#DBDBDB]"
                              >
                                {tpl.name}
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete template ${tpl.name}`}
                                onClick={() => deleteDrawingTemplate(tpl.id)}
                                className="p-0.5 text-[#787B86] opacity-0 group-hover:opacity-100 hover:text-[#F23645]"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCancel}
              className="h-[32px] px-4 rounded-[4px] border border-[#363A45] bg-transparent hover:bg-[#2A2E39] text-[#DBDBDB] text-[13px] font-medium transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleOk}
              className="h-[32px] px-5 rounded-[4px] bg-[#2962FF] hover:bg-[#1E53E5] text-white text-[13px] font-medium transition-colors"
            >
              Ok
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
