import React, { useEffect, useRef, useState } from 'react';
import {
  AlignLeft,
  ArrowUpDown,
  CandlestickChart,
  Check,
  ChevronDown,
  Database,
  Moon,
  Paintbrush,
  Palette,
  Plus,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Star,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import {
  ChartSettings,
  ChartType,
  DrawingObject,
  DrawingStyle,
  DrawingToolId,
  OrderPanelPrefs,
  PriceScaleModeType,
  TimezoneId,
} from '../data/types';
import { INSTRUMENTS } from '../data/instruments';
import { TIMEZONES } from '../chart/transforms';
import {
  CHART_THEMES,
  CLASSIC_BLUE_ACCENT,
  ChartThemePreset,
  SANDSTORM_GOLDEN_ACCENT,
  getActiveDrawingAccent,
} from '../chart/chartThemes';
import { hexToRgba } from '../drawings/math';
import { DEFAULT_CHART_SETTINGS, useTradingStore } from '../store/useTradingStore';

type SettingsTabId = 'themes' | 'symbol' | 'status_line' | 'scales' | 'canvas' | 'trading';

const TV_PALETTE: string[] = [
  '#FFFFFF', '#D1D4DC', '#B2B5BE', '#9598A1', '#787B86', '#5D606B', '#363A45', '#0D0D0D',
  '#F23645', '#FF9800', '#FBC02D', '#4CAF50', '#089981', '#00BCD4', '#2962FF', '#9C27B0',
  '#FAA1A4', '#FFCC80', '#FFF59D', '#A5D6A7', '#80CBC4', '#80DEEA', '#90BFF9', '#CE93D8',
  '#B22833', '#E65100', '#F57F17', '#1B5E20', '#00695C', '#006064', '#1848CC', '#6A1B9A',
];

const CHECKERBOARD_BG =
  'linear-gradient(45deg, #2A2E39 25%, transparent 25%), linear-gradient(-45deg, #2A2E39 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #2A2E39 75%), linear-gradient(-45deg, transparent 75%, #2A2E39 75%)';

const CHART_TYPE_OPTIONS: Array<{ id: ChartType; label: string }> = [
  { id: 'candles', label: 'Candles' },
  { id: 'hollow_candles', label: 'Hollow candles' },
  { id: 'heikin_ashi', label: 'Heikin Ashi' },
  { id: 'bars', label: 'Bars' },
  { id: 'line', label: 'Line' },
  { id: 'area', label: 'Area' },
  { id: 'baseline', label: 'Baseline' },
  { id: 'renko', label: 'Renko' },
];

const TABS: Array<{
  id: SettingsTabId;
  label: string;
  shortLabel: string;
  Icon: React.FC<{ className?: string; strokeWidth?: number }>;
}> = [
  { id: 'themes', label: 'Themes', shortLabel: 'Themes', Icon: Palette },
  { id: 'symbol', label: 'Symbol', shortLabel: 'Symbol', Icon: CandlestickChart },
  { id: 'status_line', label: 'Status line', shortLabel: 'Status', Icon: AlignLeft },
  { id: 'scales', label: 'Scales and lines', shortLabel: 'Scales', Icon: SlidersHorizontal },
  { id: 'canvas', label: 'Canvas', shortLabel: 'Canvas', Icon: Paintbrush },
  { id: 'trading', label: 'Trading', shortLabel: 'Trading', Icon: ArrowUpDown },
];

const ThemeMiniPreview: React.FC<{
  preset: ChartThemePreset;
  markingColor: string;
}> = ({ preset, markingColor }) => {
  const bg = preset.settings.backgroundColor ?? '#0D0D0D';
  const bull = preset.settings.bullColor ?? '#FF9800';
  const bear = preset.settings.bearColor ?? '#FFFFFF';
  const lineCol = preset.settings.scaleLineColor ?? '#2E2E2E';
  return (
    <svg
      viewBox="0 0 180 54"
      className="w-full h-[54px] rounded-[4px] border block"
      style={{ backgroundColor: bg, borderColor: lineCol }}
      aria-hidden="true"
    >
      {/* Subtle marking zone rectangle */}
      <rect
        x="104"
        y="14"
        width="54"
        height="14"
        rx="1.5"
        fill={hexToRgba(markingColor, 0.16)}
        stroke={markingColor}
        strokeWidth="1"
      />
      {/* Trend line marking */}
      <line
        x1="14"
        y1="44"
        x2="164"
        y2="12"
        stroke={markingColor}
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      {/* 6 Mini Candlesticks (wicks match body colors) */}
      {[
        { x: 24, top: 28, bot: 40, hi: 23, lo: 45, up: true },
        { x: 44, top: 24, bot: 34, hi: 19, lo: 39, up: false },
        { x: 64, top: 30, bot: 42, hi: 26, lo: 47, up: false },
        { x: 84, top: 25, bot: 38, hi: 20, lo: 43, up: true },
        { x: 112, top: 18, bot: 30, hi: 13, lo: 35, up: true },
        { x: 134, top: 16, bot: 26, hi: 11, lo: 31, up: false },
        { x: 154, top: 10, bot: 23, hi: 6, lo: 28, up: true },
      ].map((c, i) => {
        const col = c.up ? bull : bear;
        return (
          <g key={i}>
            <line x1={c.x} y1={c.hi} x2={c.x} y2={c.lo} stroke={col} strokeWidth="1.2" />
            <rect
              x={c.x - 4}
              y={c.top}
              width="8"
              height={Math.max(3, c.bot - c.top)}
              rx="0.8"
              fill={col}
              stroke={col}
              strokeWidth="0.6"
            />
          </g>
        );
      })}
    </svg>
  );
};

/* -------------------------------------------------------------------------- */
/* TradingView UI Primitives                                                  */
/* -------------------------------------------------------------------------- */

const TvCheckbox: React.FC<{
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  disabled?: boolean;
}> = ({ checked, onChange, label, disabled = false }) => (
  <label
    className={`inline-flex items-center gap-2.5 select-none ${
      disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer group'
    }`}
  >
    <span className="relative flex items-center justify-center shrink-0">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="peer sr-only"
      />
      <span
        className={`w-[16px] h-[16px] rounded-[3px] border flex items-center justify-center transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-[#2962FF]/50 ${
          checked
            ? 'bg-[#2962FF] border-[#2962FF] text-white'
            : 'bg-transparent border-[#5D606B] group-hover:border-[#9598A1] text-transparent'
        }`}
      >
        <Check className="w-[11px] h-[11px]" strokeWidth={3} />
      </span>
    </span>
    {label && (
      <span className="text-[13px] text-[#DBDBDB] group-hover:text-[#F2F2F2] leading-snug">
        {label}
      </span>
    )}
  </label>
);

const TvSectionTitle: React.FC<{ children: React.ReactNode; first?: boolean }> = ({
  children,
  first = false,
}) => (
  <div
    className={`${
      first ? '' : 'pt-3.5 border-t border-[#2E2E2E]'
    } text-[11px] font-semibold uppercase tracking-[0.06em] text-[#787B86] mb-2 select-none`}
  >
    {children}
  </div>
);

const TvRow: React.FC<{
  left: React.ReactNode;
  right?: React.ReactNode;
}> = ({ left, right }) => (
  <div className="flex items-center justify-between sm:grid sm:grid-cols-[180px_1fr] gap-3 min-h-[32px]">
    <div className="flex items-center min-w-0">{left}</div>
    {right !== undefined && (
      <div className="flex items-center gap-2 justify-end sm:justify-start min-w-0">{right}</div>
    )}
  </div>
);

interface TvDropdownOption {
  value: string;
  label: string;
}

const TvSelect: React.FC<{
  value: string | number;
  options: TvDropdownOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  className?: string;
}> = ({ value, options, onChange, ariaLabel, className = '' }) => {
  const [open, setOpen] = useState(false);
  const [popPos, setPopPos] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: 160,
  });
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);

  const selected = options.find((o) => o.value === String(value)) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (btnRef.current?.contains(target) || popRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };
    const onResizeOrScroll = (e: Event) => {
      if (e.type === 'scroll' && popRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResizeOrScroll);
    window.addEventListener('scroll', onResizeOrScroll, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResizeOrScroll);
      window.removeEventListener('scroll', onResizeOrScroll, true);
    };
  }, [open]);

  const toggleOpen = () => {
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      const width = Math.max(r.width, 120);
      const popH = Math.min(260, options.length * 32 + 12);
      const left = Math.max(8, Math.min(window.innerWidth - width - 8, r.left));
      const top =
        r.bottom + popH + 8 <= window.innerHeight
          ? r.bottom + 4
          : Math.max(8, r.top - popH - 4);
      setPopPos({ top, left, width });
    }
    setOpen((v) => !v);
  };

  return (
    <div className={`relative inline-flex ${className}`}>
      <button
        ref={btnRef}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={toggleOpen}
        className={`w-full h-[30px] rounded-[4px] border pl-2.5 pr-2 flex items-center justify-between gap-2 text-[13px] text-[#DBDBDB] transition-colors ${
          open
            ? 'border-[#2962FF] bg-[#262933] text-[#F2F2F2]'
            : 'border-[#363A45] bg-[#0F0F0F] hover:border-[#5D606B]'
        }`}
      >
        <span className="truncate">{selected?.label ?? String(value)}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[#9598A1] shrink-0 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div
          ref={popRef}
          role="listbox"
          style={{ top: popPos.top, left: popPos.left, width: popPos.width }}
          className="fixed z-[95] max-h-[260px] overflow-y-auto rounded-[6px] bg-[#1E1E1E] border border-[#363A45] shadow-[0_10px_32px_rgba(0,0,0,0.72)] py-1"
        >
          {options.map((opt) => {
            const active = opt.value === String(value);
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`w-full h-[30px] px-3 flex items-center justify-between text-left text-[13px] transition-colors ${
                  active
                    ? 'bg-[#2962FF]/15 text-[#F2F2F2] font-medium'
                    : 'text-[#DBDBDB] hover:bg-[#2E2E2E]'
                }`}
              >
                <span className="truncate">{opt.label}</span>
                {active && <Check className="w-3.5 h-3.5 text-[#2962FF] shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

interface TvColorSwatchProps {
  color: string;
  opacity?: number;
  showOpacity?: boolean;
  disabled?: boolean;
  ariaLabel: string;
  title?: string;
  onChange: (next: { color: string; opacity: number }) => void;
}

const TvColorSwatch: React.FC<TvColorSwatchProps> = ({
  color,
  opacity = 1,
  showOpacity = false,
  disabled = false,
  ariaLabel,
  title,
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
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };
    const onResizeOrScroll = (e: Event) => {
      if (e.type === 'scroll' && popRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResizeOrScroll);
    window.addEventListener('scroll', onResizeOrScroll, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResizeOrScroll);
      window.removeEventListener('scroll', onResizeOrScroll, true);
    };
  }, [open]);

  const toggleOpen = () => {
    if (disabled) return;
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      const popW = 240;
      const popH = showOpacity ? 248 : 186;
      const left = Math.max(8, Math.min(window.innerWidth - popW - 8, r.left));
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
        disabled={disabled}
        aria-label={ariaLabel}
        title={title ?? ariaLabel}
        onClick={toggleOpen}
        className={`w-[34px] h-[30px] rounded-[4px] border p-[3px] flex items-center justify-center transition-colors ${
          disabled
            ? 'opacity-35 border-[#2E2E2E] bg-[#0F0F0F] cursor-not-allowed'
            : open
            ? 'border-[#2962FF] bg-[#262933]'
            : 'border-[#363A45] bg-[#0F0F0F] hover:border-[#5D606B]'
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
          className="fixed z-[90] w-[240px] rounded-[6px] bg-[#1E1E1E] border border-[#363A45] shadow-[0_10px_32px_rgba(0,0,0,0.72)] p-3 space-y-2.5"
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
            <label className="flex items-center gap-1.5 text-[11px] text-[#9598A1] hover:text-[#DBDBDB] cursor-pointer">
              <span className="w-5 h-5 rounded-[3px] border border-[#363A45] bg-[#0F0F0F] flex items-center justify-center text-[#DBDBDB]">
                <Plus className="w-3 h-3" />
              </span>
              <span>Custom</span>
              <input
                type="color"
                aria-label={`Custom ${ariaLabel}`}
                value={/^#[0-9a-fA-F]{6}$/.test(color) ? color : '#2962FF'}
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
                <span className="tabular-nums text-[#DBDBDB]">{Math.round(opacity * 100)}%</span>
              </div>
              <input
                type="range"
                aria-label={`${ariaLabel} Opacity`}
                min={0}
                max={1}
                step={0.01}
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

const LineStylePreview: React.FC<{ style: 'solid' | 'dashed' | 'dotted' }> = ({ style }) => (
  <svg width="32" height="10" viewBox="0 0 32 10" className="shrink-0">
    <line
      x1="1"
      y1="5"
      x2="31"
      y2="5"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeDasharray={style === 'dashed' ? '5 3' : style === 'dotted' ? '2 2.5' : undefined}
      strokeLinecap="round"
    />
  </svg>
);

const TvLineStyleSelect: React.FC<{
  value: 'solid' | 'dashed' | 'dotted';
  ariaLabel: string;
  onChange: (next: 'solid' | 'dashed' | 'dotted') => void;
}> = ({ value, ariaLabel, onChange }) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  const styles: Array<{ id: 'solid' | 'dashed' | 'dotted'; label: string }> = [
    { id: 'dashed', label: 'Dashed' },
    { id: 'dotted', label: 'Dotted' },
    { id: 'solid', label: 'Solid' },
  ];

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        aria-label={ariaLabel}
        onClick={() => setOpen((v) => !v)}
        className={`h-[30px] px-2.5 rounded-[4px] border flex items-center gap-2 text-[#DBDBDB] transition-colors ${
          open
            ? 'border-[#2962FF] bg-[#262933]'
            : 'border-[#363A45] bg-[#0F0F0F] hover:border-[#5D606B]'
        }`}
      >
        <LineStylePreview style={value} />
        <ChevronDown className="w-3 h-3 text-[#9598A1]" />
      </button>

      {open && (
        <div className="absolute left-0 top-full mt-1 z-[85] w-[124px] rounded-[6px] bg-[#1E1E1E] border border-[#363A45] shadow-2xl py-1">
          {styles.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onChange(item.id);
                setOpen(false);
              }}
              className={`w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-[12px] hover:bg-[#2E2E2E] ${
                value === item.id ? 'text-[#2962FF] bg-[#2962FF]/10' : 'text-[#DBDBDB]'
              }`}
            >
              <LineStylePreview style={item.id} />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* Main TradingView Chart Settings Modal                                      */
/* -------------------------------------------------------------------------- */

export const ChartSettingsModal: React.FC<{
  onClose: () => void;
  onRegisterCancel?: (fn: (() => void) | null) => void;
}> = ({ onClose, onRegisterCancel }) => {
  const settings = useTradingStore((s) => s.chartSettings);
  const chartTemplates = useTradingStore((s) => s.chartTemplates);
  const defaultChartTemplateId = useTradingStore((s) => s.defaultChartTemplateId);
  const updateChartSettings = useTradingStore((s) => s.updateChartSettings);
  const applyChartTheme = useTradingStore((s) => s.applyChartTheme);
  const setDrawingColorMode = useTradingStore((s) => s.setDrawingColorMode);
  const saveChartTemplate = useTradingStore((s) => s.saveChartTemplate);
  const applyChartTemplate = useTradingStore((s) => s.applyChartTemplate);
  const setDefaultChartTemplate = useTradingStore((s) => s.setDefaultChartTemplate);
  const deleteChartTemplate = useTradingStore((s) => s.deleteChartTemplate);
  const resetChartSettingsToDefault = useTradingStore((s) => s.resetChartSettingsToDefault);
  const resetChartSettingsToOriginal = useTradingStore((s) => s.resetChartSettingsToOriginal);
  const panes = useTradingStore((s) => s.panes);
  const activePaneId = useTradingStore((s) => s.activePaneId);
  const setPaneChartType = useTradingStore((s) => s.setPaneChartType);
  const setPanePriceScaleMode = useTradingStore((s) => s.setPanePriceScaleMode);
  const setPaneAutoScale = useTradingStore((s) => s.setPaneAutoScale);
  const togglePaneInvertScale = useTradingStore((s) => s.togglePaneInvertScale);
  const hidePositions = useTradingStore((s) => s.hidePositions);
  const setVisibilityFlags = useTradingStore((s) => s.setVisibilityFlags);
  const setActiveModal = useTradingStore((s) => s.setActiveModal);
  const settingsInitialTab = useTradingStore((s) => s.settingsInitialTab);
  const orderPanelPrefs = useTradingStore((s) => s.orderPanelPrefs);
  const updateOrderPanelPrefs = useTradingStore((s) => s.updateOrderPanelPrefs);
  const quickOrderLotsBySymbol = useTradingStore((s) => s.quickOrderLotsBySymbol);
  const setQuickOrderLots = useTradingStore((s) => s.setQuickOrderLots);

  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];
  const activeSpec = activePane ? INSTRUMENTS[activePane.symbol] : undefined;
  const activeQuickLots = activePane ? quickOrderLotsBySymbol[activePane.symbol] ?? 0.1 : 0.1;

  const [activeTab, setActiveTab] = useState<SettingsTabId>(settingsInitialTab ?? 'themes');
  const [themeFilter, setThemeFilter] = useState<'all' | 'dark' | 'light'>('all');
  const [tplOpen, setTplOpen] = useState(false);
  const [savingTpl, setSavingTpl] = useState(false);
  const [tplName, setTplName] = useState('');
  const tplMenuRef = useRef<HTMLDivElement | null>(null);

  // Snapshot initial state on open so Cancel performs a true TradingView rollback
  const initialSnapshotRef = useRef<{
    settings: ChartSettings;
    orderPanelPrefs: OrderPanelPrefs;
    quickLots: number;
    drawings: DrawingObject[];
    toolDefaultStyles: Partial<Record<DrawingToolId, Partial<DrawingStyle>>>;
    paneId: string;
    chartType: ChartType;
    priceScaleMode: PriceScaleModeType;
    autoScale: boolean;
    invertScale: boolean;
    hidePositions: boolean;
  } | null>(null);

  if (!initialSnapshotRef.current && activePane) {
    const stNow = useTradingStore.getState();
    initialSnapshotRef.current = {
      settings: { ...settings },
      orderPanelPrefs: { ...orderPanelPrefs },
      quickLots: activeQuickLots,
      drawings: stNow.drawings.map((d) => ({ ...d, style: { ...d.style } })),
      toolDefaultStyles: { ...stNow.toolDefaultStyles },
      paneId: activePane.id,
      chartType: activePane.chartType,
      priceScaleMode: activePane.priceScaleMode,
      autoScale: activePane.autoScale,
      invertScale: Boolean(activePane.invertScale),
      hidePositions,
    };
  }

  useEffect(() => {
    if (!tplOpen) return;
    const onDown = (e: MouseEvent) => {
      if (tplMenuRef.current?.contains(e.target as Node)) return;
      setTplOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [tplOpen]);

  const handleCancel = () => {
    const snap = initialSnapshotRef.current;
    if (snap && activePane) {
      updateChartSettings(snap.settings);
      updateOrderPanelPrefs(snap.orderPanelPrefs);
      setQuickOrderLots(activePane.symbol, snap.quickLots);
      useTradingStore.setState({
        drawings: snap.drawings,
        toolDefaultStyles: snap.toolDefaultStyles,
      });
      const st = useTradingStore.getState();
      const curPane = st.panes.find((p) => p.id === snap.paneId);
      if (curPane) {
        if (curPane.chartType !== snap.chartType) setPaneChartType(snap.paneId, snap.chartType);
        if (curPane.priceScaleMode !== snap.priceScaleMode) {
          setPanePriceScaleMode(snap.paneId, snap.priceScaleMode);
        }
        if (curPane.autoScale !== snap.autoScale) setPaneAutoScale(snap.paneId, snap.autoScale);
        if (Boolean(curPane.invertScale) !== snap.invertScale) {
          togglePaneInvertScale(snap.paneId);
        }
      }
      if (st.hidePositions !== snap.hidePositions) {
        setVisibilityFlags({ hidePositions: snap.hidePositions });
      }
    }
    onClose();
  };

  const handleCancelRef = useRef(handleCancel);
  handleCancelRef.current = handleCancel;

  useEffect(() => {
    if (!onRegisterCancel) return;
    onRegisterCancel(() => handleCancelRef.current());
    return () => onRegisterCancel(null);
  }, [onRegisterCancel]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (tplOpen) {
          setTplOpen(false);
        } else {
          handleCancelRef.current();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [tplOpen]);

  if (!activePane || !activeSpec) return null;

  const activeDefaultTpl = defaultChartTemplateId
    ? chartTemplates.find((t) => t.id === defaultChartTemplateId) ?? null
    : null;

  const handleSaveTemplate = (setAsDefault: boolean) => {
    const label = tplName.trim() || `Template ${chartTemplates.length + 1}`;
    saveChartTemplate(label, { setAsDefault });
    setTplName('');
    setSavingTpl(false);
  };

  // Resolved values with safe defaults
  const showBody = settings.showBody !== false;
  const showBorders = settings.showBorders !== false;
  const showWicks = settings.showWicks !== false;
  const borderBullColor = settings.borderBullColor ?? settings.bullColor;
  const borderBearColor = settings.borderBearColor ?? settings.bearColor;
  const showLastPriceLine = settings.showLastPriceLine !== false;
  const showLastPriceLabel = settings.showLastPriceLabel !== false;
  const backgroundType = settings.backgroundType ?? 'solid';
  const backgroundColor2 = settings.backgroundColor2 ?? DEFAULT_CHART_SETTINGS.backgroundColor2!;
  const gridMode = settings.gridMode ?? (settings.showGrid ? 'both' : 'none');
  const gridOpacity = settings.gridOpacity ?? 1;
  const crosshairColor = settings.crosshairColor ?? '#787B86';
  const crosshairStyle = settings.crosshairStyle ?? 'dashed';
  const scaleTextColor = settings.scaleTextColor ?? '#B2B5BE';
  const scaleFontSize = settings.scaleFontSize ?? 12;
  const scaleLineColor = settings.scaleLineColor ?? '#2E2E2E';
  const marginTop = settings.marginTop ?? 10;
  const marginBottom = settings.marginBottom ?? 18;
  const rightOffset = settings.rightOffset ?? 12;
  const watermarkColor = settings.watermarkColor ?? '#DBDBDB';
  const watermarkOpacity = settings.watermarkOpacity ?? 0.05;
  const bidColor = settings.bidColor ?? '#FF9800';
  const askColor = settings.askColor ?? '#FFFFFF';
  const showBuySellButtons = settings.showBuySellButtons !== false;
  const showSymbolTitle = settings.showSymbolTitle !== false;
  const showMarketStatus = settings.showMarketStatus !== false;
  const showOhlcValues = settings.showOhlcValues !== false;
  const showBarChangeValues = settings.showBarChangeValues !== false;
  const showVolumeInLegend = settings.showVolumeInLegend !== false;
  const showIndicatorLegend = settings.showIndicatorLegend !== false;
  const drawingColorMode = settings.drawingColorMode ?? 'theme';
  const themeAccentColor = settings.themeAccentColor ?? SANDSTORM_GOLDEN_ACCENT;
  const activeMarkingAccent = getActiveDrawingAccent(settings);
  const filteredThemes = CHART_THEMES.filter(
    (t) => themeFilter === 'all' || t.mode === themeFilter
  );
  const darkCount = CHART_THEMES.filter((t) => t.mode === 'dark').length;
  const lightCount = CHART_THEMES.filter((t) => t.mode === 'light').length;

  return (
    <div
      role="dialog"
      aria-label="Chart settings"
      className="w-full max-w-[660px] sm:h-[580px] max-h-[90dvh] flex flex-col bg-[#1E1E1E] border border-[#2E2E2E] rounded-t-xl sm:rounded-[6px] shadow-[0_14px_44px_rgba(0,0,0,0.7)] overflow-hidden text-[13px] text-[#DBDBDB]"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-5 h-[52px] border-b border-[#2E2E2E] shrink-0">
        <h2 className="text-[18px] font-semibold tracking-[-0.01em] text-[#F2F2F2]">
          Chart settings
        </h2>
        <button
          type="button"
          onClick={handleCancel}
          aria-label="Close Settings"
          className="w-8 h-8 rounded-[4px] flex items-center justify-center text-[#9598A1] hover:text-[#F2F2F2] hover:bg-[#2E2E2E] transition-colors"
        >
          <X className="w-[18px] h-[18px]" strokeWidth={1.75} />
        </button>
      </div>

      {/* Mobile Tab Strip */}
      <div className="flex sm:hidden items-center gap-1 px-3 py-2 border-b border-[#2E2E2E] overflow-x-auto no-scrollbar shrink-0 bg-[#191919]">
        {TABS.map(({ id, shortLabel, Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-[4px] text-[12px] font-medium whitespace-nowrap transition-colors ${
                active
                  ? 'bg-[#2962FF] text-white'
                  : 'text-[#9598A1] hover:text-[#F2F2F2] hover:bg-[#2E2E2E]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" strokeWidth={1.7} />
              <span>{shortLabel}</span>
            </button>
          );
        })}
      </div>

      {/* Main Split Body */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* TradingView Left Navigation Rail */}
        <nav
          aria-label="Chart settings sections"
          className="hidden sm:flex flex-col w-[192px] shrink-0 border-r border-[#2E2E2E] py-2 select-none"
        >
          {TABS.map(({ id, label, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`h-[40px] px-4 flex items-center gap-3 text-[13.5px] text-left transition-colors ${
                  active
                    ? 'bg-[#2A2E39] text-[#F2F2F2] font-medium'
                    : 'text-[#B2B5BE] hover:bg-[#262626] hover:text-[#F2F2F2]'
                }`}
              >
                <Icon
                  className={`w-[18px] h-[18px] shrink-0 ${
                    active ? 'text-[#F2F2F2]' : 'text-[#9598A1]'
                  }`}
                  strokeWidth={1.6}
                />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </nav>

        {/* Tab Content Panel */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3.5 space-y-1.5 pb-[env(safe-area-inset-bottom)]">
          {/* 0. THEMES TAB (Eye-friendly Dark & Light Presets + 1-Click Marking Color Switch) */}
          {activeTab === 'themes' && (
            <div className="space-y-3.5">
              {/* 1-Click Marking Color Switch: Theme Color <-> Classic Blue */}
              <div
                data-testid="settings-marking-color-switch"
                className="rounded-[6px] bg-[#141414] border border-[#2E2E2E] p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#9598A1]">
                    Lines, Trend Lines &amp; Rectangles
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[#DBDBDB]">
                    <span
                      className="w-2.5 h-2.5 rounded-full border border-white/25"
                      style={{ backgroundColor: activeMarkingAccent }}
                    />
                    {drawingColorMode === 'classic_blue' ? 'Classic Blue' : 'Theme Color'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    data-testid="marking-mode-theme-btn"
                    onClick={() => setDrawingColorMode('theme')}
                    className={`h-[32px] px-2.5 rounded-[4px] border text-[12px] font-medium flex items-center justify-center gap-2 transition-colors ${
                      drawingColorMode === 'theme'
                        ? 'bg-[#2A2E39] border-[#FFB300]/70 text-[#F2F2F2]'
                        : 'bg-[#0F0F0F] border-[#2E2E2E] text-[#9598A1] hover:text-[#DBDBDB] hover:border-[#4A4E5A]'
                    }`}
                  >
                    <span
                      className="w-3 h-3 rounded-full border border-white/25 shrink-0"
                      style={{ backgroundColor: themeAccentColor }}
                    />
                    <span>Theme Color</span>
                  </button>

                  <button
                    type="button"
                    data-testid="marking-mode-blue-btn"
                    onClick={() => setDrawingColorMode('classic_blue')}
                    className={`h-[32px] px-2.5 rounded-[4px] border text-[12px] font-medium flex items-center justify-center gap-2 transition-colors ${
                      drawingColorMode === 'classic_blue'
                        ? 'bg-[#2962FF]/20 border-[#2962FF] text-[#F2F2F2]'
                        : 'bg-[#0F0F0F] border-[#2E2E2E] text-[#9598A1] hover:text-[#DBDBDB] hover:border-[#4A4E5A]'
                    }`}
                  >
                    <span
                      className="w-3 h-3 rounded-full border border-white/25 shrink-0"
                      style={{ backgroundColor: CLASSIC_BLUE_ACCENT }}
                    />
                    <span>Classic Blue</span>
                  </button>
                </div>

                <p className="text-[11px] text-[#787B86] leading-snug">
                  Switch in 1 click between theme-synced markings (changes automatically with your chart theme) and standard blue markings.
                </p>
              </div>

              {/* Filter Pills: All / Dark / Light */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#787B86]">
                  Chart themes
                </span>
                <div className="inline-flex items-center bg-[#0F0F0F] border border-[#2E2E2E] rounded-[5px] p-0.5 gap-0.5">
                  <button
                    type="button"
                    onClick={() => setThemeFilter('all')}
                    className={`px-2 py-0.5 rounded-[4px] text-[11px] font-medium transition-colors ${
                      themeFilter === 'all'
                        ? 'bg-[#2A2E39] text-[#F2F2F2]'
                        : 'text-[#9598A1] hover:text-[#DBDBDB]'
                    }`}
                  >
                    All ({CHART_THEMES.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setThemeFilter('dark')}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] text-[11px] font-medium transition-colors ${
                      themeFilter === 'dark'
                        ? 'bg-[#2A2E39] text-[#F2F2F2]'
                        : 'text-[#9598A1] hover:text-[#DBDBDB]'
                    }`}
                  >
                    <Moon className="w-3 h-3" />
                    Dark ({darkCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setThemeFilter('light')}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] text-[11px] font-medium transition-colors ${
                      themeFilter === 'light'
                        ? 'bg-[#2A2E39] text-[#F2F2F2]'
                        : 'text-[#9598A1] hover:text-[#DBDBDB]'
                    }`}
                  >
                    <Sun className="w-3 h-3" />
                    Light ({lightCount})
                  </button>
                </div>
              </div>

              {/* Theme Preset Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pb-1">
                {filteredThemes.map((preset) => {
                  const isSelected =
                    settings.themeId === preset.id ||
                    (settings.backgroundColor.toLowerCase() ===
                      (preset.settings.backgroundColor ?? '').toLowerCase() &&
                      settings.bullColor.toLowerCase() ===
                        (preset.settings.bullColor ?? '').toLowerCase() &&
                      settings.bearColor.toLowerCase() ===
                        (preset.settings.bearColor ?? '').toLowerCase());
                  const cardMarking =
                    drawingColorMode === 'classic_blue'
                      ? CLASSIC_BLUE_ACCENT
                      : preset.drawingAccentColor;

                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`chart-theme-card-${preset.id}`}
                      onClick={() => applyChartTheme(preset.id)}
                      className={`group text-left rounded-[6px] border p-2 space-y-1.5 transition-all ${
                        isSelected
                          ? 'bg-[#262933] border-[#2962FF] ring-1 ring-[#2962FF]/40'
                          : 'bg-[#141414] border-[#2E2E2E] hover:border-[#4A4E5A] hover:bg-[#191B22]'
                      }`}
                    >
                      <ThemeMiniPreview preset={preset} markingColor={cardMarking} />

                      <div className="flex items-start justify-between gap-1.5 px-0.5">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[12.5px] font-semibold text-[#F2F2F2] truncate">
                              {preset.name}
                            </span>
                            <span
                              className={`text-[9.5px] px-1.5 py-[1px] rounded font-medium shrink-0 ${
                                preset.mode === 'light'
                                  ? 'bg-[#F5F2EB]/15 text-[#E5DFD3]'
                                  : 'bg-white/8 text-[#9598A1]'
                              }`}
                            >
                              {preset.mode === 'light' ? 'Light' : 'Dark'}
                            </span>
                          </div>
                          <div className="text-[10.5px] text-[#787B86] truncate">
                            {preset.subtitle}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0 pt-0.5">
                          <span
                            title={`Marking color: ${cardMarking}`}
                            className="w-3 h-3 rounded-full border border-white/20"
                            style={{ backgroundColor: cardMarking }}
                          />
                          {isSelected && (
                            <span className="w-4 h-4 rounded-full bg-[#2962FF] text-white flex items-center justify-center">
                              <Check className="w-2.5 h-2.5" strokeWidth={3} />
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 1. SYMBOL TAB */}
          {activeTab === 'symbol' && (
            <>
              <TvSectionTitle first>Candles</TvSectionTitle>

              <TvRow
                left={
                  <TvCheckbox
                    checked={showBody}
                    onChange={(checked) => updateChartSettings({ showBody: checked })}
                    label="Body"
                  />
                }
                right={
                  <>
                    <TvColorSwatch
                      color={settings.bullColor}
                      disabled={!showBody}
                      ariaLabel="Bullish body color"
                      title="Up bar body"
                      onChange={({ color }) => updateChartSettings({ bullColor: color })}
                    />
                    <TvColorSwatch
                      color={settings.bearColor}
                      disabled={!showBody}
                      ariaLabel="Bearish body color"
                      title="Down bar body"
                      onChange={({ color }) => updateChartSettings({ bearColor: color })}
                    />
                  </>
                }
              />

              <TvRow
                left={
                  <TvCheckbox
                    checked={showBorders}
                    onChange={(checked) => updateChartSettings({ showBorders: checked })}
                    label="Borders"
                  />
                }
                right={
                  <>
                    <TvColorSwatch
                      color={borderBullColor}
                      disabled={!showBorders}
                      ariaLabel="Bullish border color"
                      title="Up bar border"
                      onChange={({ color }) => updateChartSettings({ borderBullColor: color })}
                    />
                    <TvColorSwatch
                      color={borderBearColor}
                      disabled={!showBorders}
                      ariaLabel="Bearish border color"
                      title="Down bar border"
                      onChange={({ color }) => updateChartSettings({ borderBearColor: color })}
                    />
                  </>
                }
              />

              <TvRow
                left={
                  <TvCheckbox
                    checked={showWicks}
                    onChange={(checked) => updateChartSettings({ showWicks: checked })}
                    label="Wick"
                  />
                }
                right={
                  <>
                    <TvColorSwatch
                      color={settings.wickBullColor}
                      disabled={!showWicks}
                      ariaLabel="Bullish wick color"
                      title="Up bar wick"
                      onChange={({ color }) => updateChartSettings({ wickBullColor: color })}
                    />
                    <TvColorSwatch
                      color={settings.wickBearColor}
                      disabled={!showWicks}
                      ariaLabel="Bearish wick color"
                      title="Down bar wick"
                      onChange={({ color }) => updateChartSettings({ wickBearColor: color })}
                    />
                  </>
                }
              />

              <TvRow
                left={
                  <TvCheckbox
                    checked={showLastPriceLine}
                    onChange={(checked) => updateChartSettings({ showLastPriceLine: checked })}
                    label="Last price line"
                  />
                }
              />

              <div className="pt-2" />
              <TvSectionTitle>Data modification</TvSectionTitle>

              <TvRow
                left={<span className="text-[13px] text-[#DBDBDB]">Chart style</span>}
                right={
                  <TvSelect
                    ariaLabel="Chart style"
                    value={activePane.chartType}
                    options={CHART_TYPE_OPTIONS.map((opt) => ({
                      value: opt.id,
                      label: opt.label,
                    }))}
                    onChange={(v) => setPaneChartType(activePane.id, v as ChartType)}
                    className="w-[186px]"
                  />
                }
              />

              <TvRow
                left={<span className="text-[13px] text-[#DBDBDB]">Timezone</span>}
                right={
                  <TvSelect
                    ariaLabel="Chart timezone"
                    value={settings.timezone}
                    options={TIMEZONES.map((tz) => ({
                      value: tz.id,
                      label: `(${tz.offsetLabel}) ${tz.label}`,
                    }))}
                    onChange={(v) => updateChartSettings({ timezone: v as TimezoneId })}
                    className="w-[186px]"
                  />
                }
              />

              <TvRow
                left={
                  <span className="text-[13px] text-[#DBDBDB]">
                    Renko brick size
                  </span>
                }
                right={
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      aria-label="Renko brick size"
                      min={0}
                      step={0.5}
                      value={settings.renkoBrickSize}
                      onChange={(e) =>
                        updateChartSettings({
                          renkoBrickSize: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="w-[96px] h-[32px] bg-[#0F0F0F] border border-[#363A45] hover:border-[#5D606B] focus:border-[#2962FF] rounded-[4px] px-2.5 text-[13px] tabular-nums text-[#DBDBDB] focus:outline-none"
                    />
                    <span className="text-[11px] text-[#787B86]">0 = Auto ATR</span>
                  </div>
                }
              />

              {/* Mobile quick access to Market Data Manager */}
              <div className="sm:hidden pt-3 border-t border-[#2E2E2E]">
                <button
                  type="button"
                  onClick={() => setActiveModal('data_manager')}
                  className="w-full h-[36px] px-3 rounded-[4px] border border-[#363A45] bg-[#0F0F0F] hover:bg-[#2E2E2E] text-[12px] font-medium text-[#DBDBDB] flex items-center justify-center gap-2"
                >
                  <Database className="w-3.5 h-3.5 text-[#089981]" />
                  <span>Open Market Data Manager</span>
                </button>
              </div>
            </>
          )}

          {/* 2. STATUS LINE TAB */}
          {activeTab === 'status_line' && (
            <>
              <TvSectionTitle first>Symbol</TvSectionTitle>

              <TvRow
                left={
                  <TvCheckbox
                    checked={showSymbolTitle}
                    onChange={(checked) => updateChartSettings({ showSymbolTitle: checked })}
                    label="Title"
                  />
                }
              />

              <TvRow
                left={
                  <TvCheckbox
                    checked={showMarketStatus}
                    onChange={(checked) => updateChartSettings({ showMarketStatus: checked })}
                    label="Open market status"
                  />
                }
              />

              <TvRow
                left={
                  <TvCheckbox
                    checked={showOhlcValues}
                    onChange={(checked) => updateChartSettings({ showOhlcValues: checked })}
                    label="OHLC values"
                  />
                }
              />

              <TvRow
                left={
                  <TvCheckbox
                    checked={showBarChangeValues}
                    onChange={(checked) => updateChartSettings({ showBarChangeValues: checked })}
                    label="Bar change values"
                  />
                }
              />

              <TvRow
                left={
                  <TvCheckbox
                    checked={showVolumeInLegend}
                    onChange={(checked) => updateChartSettings({ showVolumeInLegend: checked })}
                    label="Volume"
                  />
                }
              />

              <div className="pt-2" />
              <TvSectionTitle>Indicators</TvSectionTitle>

              <TvRow
                left={
                  <TvCheckbox
                    checked={showIndicatorLegend}
                    onChange={(checked) => updateChartSettings({ showIndicatorLegend: checked })}
                    label="Titles and values"
                  />
                }
              />
            </>
          )}

          {/* 3. SCALES AND LINES TAB */}
          {activeTab === 'scales' && (
            <>
              <TvSectionTitle first>Price scale</TvSectionTitle>

              <TvRow
                left={
                  <TvCheckbox
                    checked={showLastPriceLabel}
                    onChange={(checked) => updateChartSettings({ showLastPriceLabel: checked })}
                    label="Symbol last price"
                  />
                }
              />

              <TvRow
                left={
                  <TvCheckbox
                    checked={settings.showBidAsk}
                    onChange={(checked) => updateChartSettings({ showBidAsk: checked })}
                    label="Bid and ask labels"
                  />
                }
                right={
                  <>
                    <TvColorSwatch
                      color={bidColor}
                      disabled={!settings.showBidAsk}
                      ariaLabel="Bid color"
                      title="Bid line & label color"
                      onChange={({ color }) => updateChartSettings({ bidColor: color })}
                    />
                    <TvColorSwatch
                      color={askColor}
                      disabled={!settings.showBidAsk}
                      ariaLabel="Ask color"
                      title="Ask line & label color"
                      onChange={({ color }) => updateChartSettings({ askColor: color })}
                    />
                  </>
                }
              />

              <TvRow
                left={
                  <TvCheckbox
                    checked={settings.showCountdown}
                    onChange={(checked) => updateChartSettings({ showCountdown: checked })}
                    label="Countdown to bar close"
                  />
                }
              />

              <div className="pt-2" />
              <TvSectionTitle>Lines</TvSectionTitle>

              <TvRow
                left={
                  <TvCheckbox
                    checked={showLastPriceLine}
                    onChange={(checked) => updateChartSettings({ showLastPriceLine: checked })}
                    label="Price line"
                  />
                }
              />

              <TvRow
                left={
                  <TvCheckbox
                    checked={settings.showBidAsk}
                    onChange={(checked) => updateChartSettings({ showBidAsk: checked })}
                    label="Bid and ask lines"
                  />
                }
              />

              <div className="pt-2" />
              <TvSectionTitle>Scale behavior</TvSectionTitle>

              <TvRow
                left={<span className="text-[13px] text-[#DBDBDB]">Price scale mode</span>}
                right={
                  <TvSelect
                    ariaLabel="Price scale mode"
                    value={activePane.priceScaleMode}
                    options={[
                      { value: 'normal', label: 'Regular' },
                      { value: 'logarithmic', label: 'Logarithmic' },
                      { value: 'percentage', label: 'Percentage' },
                    ]}
                    onChange={(v) =>
                      setPanePriceScaleMode(activePane.id, v as PriceScaleModeType)
                    }
                    className="w-[164px]"
                  />
                }
              />

              <TvRow
                left={
                  <TvCheckbox
                    checked={activePane.autoScale}
                    onChange={(checked) => setPaneAutoScale(activePane.id, checked)}
                    label="Auto (fits data to screen)"
                  />
                }
              />

              <TvRow
                left={
                  <TvCheckbox
                    checked={Boolean(activePane.invertScale)}
                    onChange={() => togglePaneInvertScale(activePane.id)}
                    label="Invert scale"
                  />
                }
              />
            </>
          )}

          {/* 4. CANVAS TAB */}
          {activeTab === 'canvas' && (
            <>
              <TvSectionTitle first>Chart basic styles</TvSectionTitle>

              <TvRow
                left={<span className="text-[13px] text-[#DBDBDB]">Background</span>}
                right={
                  <>
                    <TvSelect
                      ariaLabel="Background type"
                      value={backgroundType}
                      options={[
                        { value: 'solid', label: 'Solid' },
                        { value: 'gradient', label: 'Gradient' },
                      ]}
                      onChange={(v) =>
                        updateChartSettings({ backgroundType: v as 'solid' | 'gradient' })
                      }
                      className="w-[120px]"
                    />
                    <TvColorSwatch
                      color={settings.backgroundColor}
                      ariaLabel="Background color"
                      title={backgroundType === 'gradient' ? 'Top gradient color' : 'Background color'}
                      onChange={({ color }) => updateChartSettings({ backgroundColor: color })}
                    />
                    {backgroundType === 'gradient' && (
                      <TvColorSwatch
                        color={backgroundColor2}
                        ariaLabel="Background bottom gradient color"
                        title="Bottom gradient color"
                        onChange={({ color }) => updateChartSettings({ backgroundColor2: color })}
                      />
                    )}
                  </>
                }
              />

              <TvRow
                left={<span className="text-[13px] text-[#DBDBDB]">Grid lines</span>}
                right={
                  <>
                    <TvSelect
                      ariaLabel="Grid lines mode"
                      value={gridMode}
                      options={[
                        { value: 'both', label: 'Vert and horz' },
                        { value: 'vert', label: 'Vert only' },
                        { value: 'horz', label: 'Horz only' },
                        { value: 'none', label: 'None' },
                      ]}
                      onChange={(v) =>
                        updateChartSettings({
                          gridMode: v as 'both' | 'vert' | 'horz' | 'none',
                          showGrid: v !== 'none',
                        })
                      }
                      className="w-[144px]"
                    />
                    <TvColorSwatch
                      color={settings.gridColor}
                      opacity={gridOpacity}
                      showOpacity
                      disabled={gridMode === 'none'}
                      ariaLabel="Grid lines color"
                      title="Grid lines color & opacity"
                      onChange={({ color, opacity }) =>
                        updateChartSettings({ gridColor: color, gridOpacity: opacity })
                      }
                    />
                  </>
                }
              />

              <TvRow
                left={<span className="text-[13px] text-[#DBDBDB]">Crosshair</span>}
                right={
                  <>
                    <TvColorSwatch
                      color={crosshairColor}
                      ariaLabel="Crosshair color"
                      onChange={({ color }) => updateChartSettings({ crosshairColor: color })}
                    />
                    <TvLineStyleSelect
                      value={crosshairStyle}
                      ariaLabel="Crosshair line style"
                      onChange={(next) => updateChartSettings({ crosshairStyle: next })}
                    />
                  </>
                }
              />

              <TvRow
                left={
                  <TvCheckbox
                    checked={settings.showWatermark}
                    onChange={(checked) => updateChartSettings({ showWatermark: checked })}
                    label="Watermark"
                  />
                }
                right={
                  <TvColorSwatch
                    color={watermarkColor}
                    opacity={watermarkOpacity}
                    showOpacity
                    disabled={!settings.showWatermark}
                    ariaLabel="Watermark color"
                    title="Watermark color & opacity"
                    onChange={({ color, opacity }) =>
                      updateChartSettings({ watermarkColor: color, watermarkOpacity: opacity })
                    }
                  />
                }
              />

              <div className="pt-2" />
              <TvSectionTitle>Scales</TvSectionTitle>

              <TvRow
                left={<span className="text-[13px] text-[#DBDBDB]">Text</span>}
                right={
                  <>
                    <TvColorSwatch
                      color={scaleTextColor}
                      ariaLabel="Scale text color"
                      onChange={({ color }) => updateChartSettings({ scaleTextColor: color })}
                    />
                    <TvSelect
                      ariaLabel="Scale font size"
                      value={scaleFontSize}
                      options={[10, 11, 12, 13, 14].map((sz) => ({
                        value: String(sz),
                        label: String(sz),
                      }))}
                      onChange={(v) => updateChartSettings({ scaleFontSize: Number(v) })}
                      className="w-[74px]"
                    />
                  </>
                }
              />

              <TvRow
                left={<span className="text-[13px] text-[#DBDBDB]">Lines</span>}
                right={
                  <TvColorSwatch
                    color={scaleLineColor}
                    ariaLabel="Scale border lines color"
                    onChange={({ color }) => updateChartSettings({ scaleLineColor: color })}
                  />
                }
              />

              <div className="pt-2" />
              <TvSectionTitle>Sessions &amp; margins</TvSectionTitle>

              <TvRow
                left={
                  <TvCheckbox
                    checked={settings.showSessionBreaks}
                    onChange={(checked) => updateChartSettings({ showSessionBreaks: checked })}
                    label="Session breaks"
                  />
                }
              />

              <TvRow
                left={<span className="text-[13px] text-[#DBDBDB]">Margins</span>}
                right={
                  <div className="flex items-center gap-2 flex-nowrap">
                    <label className="flex items-center gap-1 text-[11px] text-[#9598A1]">
                      <span>Top</span>
                      <input
                        type="number"
                        aria-label="Top margin percent"
                        min={0}
                        max={40}
                        value={marginTop}
                        onChange={(e) =>
                          updateChartSettings({
                            marginTop: Math.max(0, Math.min(40, Number(e.target.value) || 0)),
                          })
                        }
                        className="w-[44px] h-[28px] bg-[#0F0F0F] border border-[#363A45] focus:border-[#2962FF] rounded-[4px] px-1.5 text-[12px] tabular-nums text-[#DBDBDB] focus:outline-none"
                      />
                      <span>%</span>
                    </label>
                    <label className="flex items-center gap-1 text-[11px] text-[#9598A1]">
                      <span>Bot</span>
                      <input
                        type="number"
                        aria-label="Bottom margin percent"
                        min={0}
                        max={40}
                        value={marginBottom}
                        onChange={(e) =>
                          updateChartSettings({
                            marginBottom: Math.max(0, Math.min(40, Number(e.target.value) || 0)),
                          })
                        }
                        className="w-[44px] h-[28px] bg-[#0F0F0F] border border-[#363A45] focus:border-[#2962FF] rounded-[4px] px-1.5 text-[12px] tabular-nums text-[#DBDBDB] focus:outline-none"
                      />
                      <span>%</span>
                    </label>
                    <label className="flex items-center gap-1 text-[11px] text-[#9598A1]">
                      <span>Right</span>
                      <input
                        type="number"
                        aria-label="Right margin bars"
                        min={0}
                        max={60}
                        value={rightOffset}
                        onChange={(e) =>
                          updateChartSettings({
                            rightOffset: Math.max(0, Math.min(60, Number(e.target.value) || 0)),
                          })
                        }
                        className="w-[44px] h-[28px] bg-[#0F0F0F] border border-[#363A45] focus:border-[#2962FF] rounded-[4px] px-1.5 text-[12px] tabular-nums text-[#DBDBDB] focus:outline-none"
                      />
                    </label>
                  </div>
                }
              />
            </>
          )}

          {/* 5. TRADING TAB (Synced One-Click, Exness Execution & Protection, Appearance) */}
          {activeTab === 'trading' && (
            <>
              <TvSectionTitle first>One-click &amp; execution</TvSectionTitle>

              <TvRow
                left={
                  <TvCheckbox
                    checked={orderPanelPrefs.oneClickTrading !== false}
                    onChange={(checked) => updateOrderPanelPrefs({ oneClickTrading: checked })}
                    label="One-click trading"
                  />
                }
                right={
                  <span className="text-[11px] text-[#787B86]">
                    {orderPanelPrefs.oneClickTrading !== false
                      ? 'Instant on 1-Click & Price Scale +'
                      : 'Opens Order Panel to confirm'}
                  </span>
                }
              />

              <TvRow
                left={
                  <TvCheckbox
                    checked={Boolean(orderPanelPrefs.confirmClose)}
                    onChange={(checked) => updateOrderPanelPrefs({ confirmClose: checked })}
                    label="Confirm before closing"
                  />
                }
              />

              <TvRow
                left={<span className="text-[13px] text-[#DBDBDB]">Account leverage</span>}
                right={
                  <TvSelect
                    ariaLabel="Account leverage"
                    value={orderPanelPrefs.leverage ?? 500}
                    options={[100, 200, 500, 1000, 2000].map((lev) => ({
                      value: String(lev),
                      label: `1:${lev}`,
                    }))}
                    onChange={(v) => updateOrderPanelPrefs({ leverage: Number(v) })}
                    className="w-[120px]"
                  />
                }
              />

              <div className="pt-1.5" />
              <TvSectionTitle>Synced defaults (1-Click · Scale + · Order Panel)</TvSectionTitle>

              <TvRow
                left={<span className="text-[13px] text-[#DBDBDB]">Order sizing</span>}
                right={
                  <div className="flex items-center gap-2">
                    <TvSelect
                      ariaLabel="Order sizing mode"
                      value={orderPanelPrefs.sizeMode}
                      options={[
                        { value: 'lots', label: 'Lots' },
                        { value: 'risk_pct', label: 'Risk %' },
                        { value: 'risk_usd', label: 'Risk USD' },
                      ]}
                      onChange={(v) =>
                        updateOrderPanelPrefs({
                          sizeMode: v as 'lots' | 'risk_pct' | 'risk_usd',
                        })
                      }
                      className="w-[112px]"
                    />
                    {orderPanelPrefs.sizeMode === 'lots' ? (
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          aria-label="Default lot size"
                          min={activeSpec.minLot}
                          step={activeSpec.lotStep}
                          value={activeQuickLots}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v) && v > 0) setQuickOrderLots(activePane.symbol, v);
                          }}
                          className="w-[74px] h-[30px] bg-[#0F0F0F] border border-[#363A45] focus:border-[#2962FF] rounded-[4px] px-2 text-[12.5px] tabular-nums text-[#DBDBDB] focus:outline-none"
                        />
                        <span className="text-[11px] text-[#787B86]">lots</span>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          aria-label="Default risk value"
                          min={orderPanelPrefs.sizeMode === 'risk_pct' ? 0.1 : 5}
                          step={orderPanelPrefs.sizeMode === 'risk_pct' ? 0.25 : 25}
                          value={orderPanelPrefs.riskValue}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v) && v > 0) updateOrderPanelPrefs({ riskValue: v });
                          }}
                          className="w-[74px] h-[30px] bg-[#0F0F0F] border border-[#363A45] focus:border-[#2962FF] rounded-[4px] px-2 text-[12.5px] tabular-nums text-[#DBDBDB] focus:outline-none"
                        />
                        <span className="text-[11px] text-[#787B86]">
                          {orderPanelPrefs.sizeMode === 'risk_pct' ? '%' : 'USD'}
                        </span>
                      </div>
                    )}
                  </div>
                }
              />

              <TvRow
                left={
                  <TvCheckbox
                    checked={orderPanelPrefs.slEnabled}
                    onChange={(checked) => updateOrderPanelPrefs({ slEnabled: checked })}
                    label="Auto Stop Loss (SL)"
                  />
                }
                right={
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      aria-label="Auto stop loss pips"
                      min={1}
                      step={1}
                      disabled={!orderPanelPrefs.slEnabled}
                      value={orderPanelPrefs.slPips}
                      onChange={(e) =>
                        updateOrderPanelPrefs({ slPips: Math.max(1, Number(e.target.value) || 1) })
                      }
                      className="w-[76px] h-[30px] bg-[#0F0F0F] border border-[#363A45] focus:border-[#2962FF] rounded-[4px] px-2 text-[12.5px] tabular-nums text-[#DBDBDB] focus:outline-none disabled:opacity-40"
                    />
                    <span className="text-[11px] text-[#787B86]">pips</span>
                  </div>
                }
              />

              <TvRow
                left={
                  <TvCheckbox
                    checked={orderPanelPrefs.tpEnabled}
                    onChange={(checked) => updateOrderPanelPrefs({ tpEnabled: checked })}
                    label="Auto Take Profit (TP)"
                  />
                }
                right={
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      aria-label="Auto take profit pips"
                      min={1}
                      step={1}
                      disabled={!orderPanelPrefs.tpEnabled}
                      value={orderPanelPrefs.tpPips}
                      onChange={(e) =>
                        updateOrderPanelPrefs({ tpPips: Math.max(1, Number(e.target.value) || 1) })
                      }
                      className="w-[76px] h-[30px] bg-[#0F0F0F] border border-[#363A45] focus:border-[#2962FF] rounded-[4px] px-2 text-[12.5px] tabular-nums text-[#DBDBDB] focus:outline-none disabled:opacity-40"
                    />
                    <span className="text-[11px] text-[#787B86]">pips</span>
                  </div>
                }
              />

              <div className="pt-1.5" />
              <TvSectionTitle>Exness protection automation</TvSectionTitle>

              <TvRow
                left={
                  <TvCheckbox
                    checked={Boolean(orderPanelPrefs.autoBreakEvenEnabled)}
                    onChange={(checked) =>
                      updateOrderPanelPrefs({ autoBreakEvenEnabled: checked })
                    }
                    label="Auto Break-Even"
                  />
                }
                right={
                  <div className="flex items-center gap-2">
                    <label className="flex items-center gap-1 text-[11px] text-[#9598A1]">
                      <span>Trigger</span>
                      <input
                        type="number"
                        aria-label="Auto break-even trigger pips"
                        min={1}
                        step={1}
                        disabled={!orderPanelPrefs.autoBreakEvenEnabled}
                        value={orderPanelPrefs.autoBreakEvenTriggerPips ?? 15}
                        onChange={(e) =>
                          updateOrderPanelPrefs({
                            autoBreakEvenTriggerPips: Math.max(1, Number(e.target.value) || 1),
                          })
                        }
                        className="w-[52px] h-[28px] bg-[#0F0F0F] border border-[#363A45] focus:border-[#2962FF] rounded-[4px] px-1.5 text-[12px] tabular-nums text-[#DBDBDB] focus:outline-none disabled:opacity-40"
                      />
                      <span>p</span>
                    </label>
                    <label className="flex items-center gap-1 text-[11px] text-[#9598A1]">
                      <span>Offset</span>
                      <input
                        type="number"
                        aria-label="Auto break-even offset pips"
                        min={0}
                        step={1}
                        disabled={!orderPanelPrefs.autoBreakEvenEnabled}
                        value={orderPanelPrefs.autoBreakEvenOffsetPips ?? 0}
                        onChange={(e) =>
                          updateOrderPanelPrefs({
                            autoBreakEvenOffsetPips: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className="w-[48px] h-[28px] bg-[#0F0F0F] border border-[#363A45] focus:border-[#2962FF] rounded-[4px] px-1.5 text-[12px] tabular-nums text-[#DBDBDB] focus:outline-none disabled:opacity-40"
                      />
                      <span>p</span>
                    </label>
                  </div>
                }
              />

              <TvRow
                left={
                  <TvCheckbox
                    checked={Boolean(orderPanelPrefs.trailingStopEnabled)}
                    onChange={(checked) =>
                      updateOrderPanelPrefs({ trailingStopEnabled: checked })
                    }
                    label="Trailing Stop"
                  />
                }
                right={
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      aria-label="Trailing stop distance pips"
                      min={1}
                      step={1}
                      disabled={!orderPanelPrefs.trailingStopEnabled}
                      value={orderPanelPrefs.trailingStopPips ?? 15}
                      onChange={(e) =>
                        updateOrderPanelPrefs({
                          trailingStopPips: Math.max(1, Number(e.target.value) || 1),
                        })
                      }
                      className="w-[76px] h-[30px] bg-[#0F0F0F] border border-[#363A45] focus:border-[#2962FF] rounded-[4px] px-2 text-[12.5px] tabular-nums text-[#DBDBDB] focus:outline-none disabled:opacity-40"
                    />
                    <span className="text-[11px] text-[#787B86]">pips trail</span>
                  </div>
                }
              />

              <div className="pt-1.5" />
              <TvSectionTitle>Chart appearance</TvSectionTitle>

              <TvRow
                left={
                  <TvCheckbox
                    checked={showBuySellButtons}
                    onChange={(checked) => updateChartSettings({ showBuySellButtons: checked })}
                    label="Buy/sell buttons"
                  />
                }
              />

              <TvRow
                left={
                  <TvCheckbox
                    checked={!hidePositions}
                    onChange={(checked) => setVisibilityFlags({ hidePositions: !checked })}
                    label="Positions & orders"
                  />
                }
              />

              <TvRow
                left={
                  <TvCheckbox
                    checked={Boolean(settings.showTradeMarkers)}
                    onChange={(checked) => updateChartSettings({ showTradeMarkers: checked })}
                    label="Executions (trade markers)"
                  />
                }
              />
            </>
          )}
        </div>
      </div>

      {/* Authentic TradingView Footer: Template dropdown (left) + Cancel / Ok (right) */}
      <div className="flex items-center justify-between gap-2 px-5 h-[56px] border-t border-[#2E2E2E] shrink-0">
        <div ref={tplMenuRef} className="relative" data-testid="chart-templates-section">
          <button
            type="button"
            onClick={() => {
              setTplOpen((v) => !v);
              setSavingTpl(false);
            }}
            className={`h-[34px] px-3 rounded-[4px] border text-[13px] font-medium flex items-center gap-1.5 transition-colors ${
              tplOpen
                ? 'border-[#2962FF] bg-[#262933] text-[#F2F2F2]'
                : 'border-[#363A45] bg-transparent hover:bg-[#2A2E39] text-[#DBDBDB]'
            }`}
          >
            <span>Template</span>
            {activeDefaultTpl && (
              <span
                title={`Default template: ${activeDefaultTpl.name}`}
                className="w-1.5 h-1.5 rounded-full bg-[#F59E0B]"
              />
            )}
            <ChevronDown className="w-3.5 h-3.5 text-[#9598A1]" />
          </button>

          {tplOpen && (
            <div className="absolute left-0 bottom-full mb-1.5 z-[70] w-[280px] max-w-[calc(100vw-32px)] rounded-[6px] bg-[#1E1E1E] border border-[#363A45] shadow-[0_12px_36px_rgba(0,0,0,0.75)] py-1.5 text-[13px]">
              {savingTpl ? (
                <div className="px-3 py-2 space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#787B86]">
                    Save chart template
                  </div>
                  <input
                    type="text"
                    autoFocus
                    data-testid="chart-template-name-input"
                    value={tplName}
                    onChange={(e) => setTplName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleSaveTemplate(false);
                      } else if (e.key === 'Escape') {
                        e.stopPropagation();
                        setSavingTpl(false);
                      }
                    }}
                    placeholder="Template name (e.g. Gold Minimal)"
                    className="w-full h-[30px] bg-[#0F0F0F] border border-[#363A45] focus:border-[#2962FF] rounded-[4px] px-2.5 text-[12px] text-[#F2F2F2] placeholder:text-[#787B86] focus:outline-none"
                  />
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSavingTpl(false)}
                      className="px-2 py-1 rounded text-[11px] text-[#9598A1] hover:text-[#F2F2F2]"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      data-testid="chart-template-save-btn"
                      onClick={() => handleSaveTemplate(false)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[4px] bg-[#2E2E2E] hover:bg-[#3A3A3A] text-[#F2F2F2] text-[11px] font-medium"
                    >
                      <Save className="w-3 h-3" />
                      Save
                    </button>
                    <button
                      type="button"
                      data-testid="chart-template-save-default-btn"
                      onClick={() => handleSaveTemplate(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[4px] bg-[#2962FF] hover:bg-[#1E53E5] text-white text-[11px] font-medium"
                    >
                      <Star className="w-3 h-3" />
                      Default
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setSavingTpl(true)}
                    className="w-full text-left px-3 py-1.5 hover:bg-[#2E2E2E] text-[#DBDBDB] flex items-center justify-between"
                  >
                    <span>Save as...</span>
                    <Save className="w-3.5 h-3.5 text-[#787B86]" />
                  </button>

                  {activeDefaultTpl ? (
                    <button
                      type="button"
                      data-testid="chart-apply-default-btn"
                      onClick={() => {
                        resetChartSettingsToDefault();
                        setTplOpen(false);
                      }}
                      className="w-full text-left px-3 py-1.5 hover:bg-[#2E2E2E] text-[#DBDBDB] flex items-center justify-between gap-2"
                    >
                      <span className="truncate">Apply defaults ({activeDefaultTpl.name})</span>
                      <Star className="w-3.5 h-3.5 text-[#F59E0B] fill-current shrink-0" />
                    </button>
                  ) : null}

                  <button
                    type="button"
                    data-testid="chart-reset-original-btn"
                    onClick={() => {
                      resetChartSettingsToOriginal();
                      setTplOpen(false);
                    }}
                    className="w-full text-left px-3 py-1.5 hover:bg-[#2E2E2E] text-[#DBDBDB] flex items-center justify-between"
                  >
                    <span>Apply defaults (Factory)</span>
                    <RotateCcw className="w-3.5 h-3.5 text-[#787B86]" />
                  </button>

                  {chartTemplates.length > 0 && (
                    <>
                      <div className="h-px bg-[#2E2E2E] my-1.5" />
                      <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#787B86]">
                        Saved templates
                      </div>
                      <div className="max-h-40 overflow-y-auto">
                        {chartTemplates.map((tpl) => {
                          const isDef = tpl.id === defaultChartTemplateId;
                          return (
                            <div
                              key={tpl.id}
                              data-testid="chart-template-row"
                              className="flex items-center justify-between gap-1.5 px-3 py-1.5 hover:bg-[#2E2E2E] group"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  applyChartTemplate(tpl.id);
                                  setTplOpen(false);
                                }}
                                title={`Apply "${tpl.name}"`}
                                className="flex items-center gap-2 min-w-0 flex-1 text-left"
                              >
                                <span className="flex items-center shrink-0 rounded-[2px] overflow-hidden border border-[#363A45]">
                                  <span
                                    className="w-2 h-3"
                                    style={{ backgroundColor: tpl.settings.backgroundColor }}
                                  />
                                  <span
                                    className="w-2 h-3"
                                    style={{ backgroundColor: tpl.settings.bullColor }}
                                  />
                                  <span
                                    className="w-2 h-3"
                                    style={{ backgroundColor: tpl.settings.bearColor }}
                                  />
                                </span>
                                <span className="truncate text-[#DBDBDB]">{tpl.name}</span>
                              </button>
                              <div className="flex items-center gap-0.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => setDefaultChartTemplate(isDef ? null : tpl.id)}
                                  title={
                                    isDef
                                      ? 'Unset as default template'
                                      : 'Set as default template'
                                  }
                                  aria-label={
                                    isDef
                                      ? `Unset ${tpl.name} as default`
                                      : `Set ${tpl.name} as default`
                                  }
                                  className={`p-1 rounded transition-colors ${
                                    isDef
                                      ? 'text-[#F59E0B]'
                                      : 'text-[#787B86] opacity-60 group-hover:opacity-100 hover:text-[#F59E0B]'
                                  }`}
                                >
                                  <Star
                                    className={`w-3.5 h-3.5 ${isDef ? 'fill-current' : ''}`}
                                  />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => deleteChartTemplate(tpl.id)}
                                  title={`Delete "${tpl.name}"`}
                                  aria-label={`Delete template ${tpl.name}`}
                                  className="p-1 rounded text-[#787B86] opacity-60 group-hover:opacity-100 hover:text-[#F23645] transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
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
            className="h-[34px] px-4 rounded-[4px] border border-[#363A45] bg-transparent hover:bg-[#2A2E39] text-[#DBDBDB] text-[13px] font-medium transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-[34px] px-5 rounded-[4px] bg-[#2962FF] hover:bg-[#1E53E5] text-white text-[13px] font-medium transition-colors"
          >
            Ok
          </button>
        </div>
      </div>
    </div>
  );
};
