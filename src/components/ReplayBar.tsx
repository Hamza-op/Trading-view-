import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Calendar,
  Columns2,
  Eye,
  EyeOff,
  FastForward,
  GripHorizontal,
  GripVertical,
  LocateFixed,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Pause,
  Play,
  Rewind,
  RotateCcw,
  Rows2,
  Scissors,
  Shuffle,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react';
import { ReplayStepSize } from '../data/types';
import { formatTimestampInTz } from '../chart/transforms';
import { isLightHexColor } from '../chart/chartThemes';
import { getDatasetTimeBounds } from '../data/realDatasetHelpers';
import { useTradingStore } from '../store/useTradingStore';

const SPEEDS = [0.5, 1, 2, 5, 10, 25];

const STEP_OPTIONS: Array<{ value: ReplayStepSize; label: string }> = [
  { value: 'chart', label: 'Chart TF' },
  { value: '1m', label: '1m' },
  { value: '5m', label: '5m' },
  { value: '15m', label: '15m' },
  { value: '1H', label: '1H' },
];

const LOOKBACK_PRESETS: { label: string; daysBack: number }[] = [
  { label: '-1W', daysBack: 7 },
  { label: '-1M', daysBack: 30 },
  { label: '-3M', daysBack: 90 },
  { label: '-6M', daysBack: 180 },
  { label: '-1Y', daysBack: 365 },
  { label: '-2Y', daysBack: 730 },
  { label: '-3Y', daysBack: 1095 },
];

const PREFS_STORAGE_KEY = 'quantreplay:replayBarPrefs:v1';
const VIEWPORT_MARGIN = 8;
const TOP_SAFE_MARGIN = 46;

type Orientation = 'horizontal' | 'vertical';

interface ReplayBarPrefs {
  pos: { x: number; y: number } | null;
  collapsed: boolean;
  orientation: Orientation;
}

const DEFAULT_PREFS: ReplayBarPrefs = {
  pos: null,
  collapsed: false,
  orientation: 'horizontal',
};

function loadReplayBarPrefs(): ReplayBarPrefs {
  if (typeof window === 'undefined') return DEFAULT_PREFS;
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<ReplayBarPrefs> | null;
    if (!parsed || typeof parsed !== 'object') return DEFAULT_PREFS;
    const pos =
      parsed.pos &&
      typeof parsed.pos.x === 'number' &&
      typeof parsed.pos.y === 'number' &&
      Number.isFinite(parsed.pos.x) &&
      Number.isFinite(parsed.pos.y)
        ? { x: parsed.pos.x, y: parsed.pos.y }
        : null;
    const collapsed = typeof parsed.collapsed === 'boolean' ? parsed.collapsed : false;
    const orientation: Orientation = parsed.orientation === 'vertical' ? 'vertical' : 'horizontal';
    return { pos, collapsed, orientation };
  } catch {
    return DEFAULT_PREFS;
  }
}

function saveReplayBarPrefs(prefs: ReplayBarPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore quota / private-mode storage errors
  }
}

function clampToViewport(
  pos: { x: number; y: number },
  width: number,
  height: number
): { x: number; y: number } {
  if (typeof window === 'undefined') return pos;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const maxX = Math.max(VIEWPORT_MARGIN, vw - Math.max(width, 40) - VIEWPORT_MARGIN);
  const maxY = Math.max(TOP_SAFE_MARGIN, vh - Math.max(height, 36) - VIEWPORT_MARGIN);
  return {
    x: Math.round(Math.max(VIEWPORT_MARGIN, Math.min(maxX, pos.x))),
    y: Math.round(Math.max(TOP_SAFE_MARGIN, Math.min(maxY, pos.y))),
  };
}

function toUtcDatetimeLocal(sec: number): string {
  if (!Number.isFinite(sec)) return new Date().toISOString().slice(0, 16);
  return new Date(sec * 1000).toISOString().slice(0, 16);
}

function formatTimeOnlyUtc(sec: number): string {
  if (!Number.isFinite(sec)) return '--:--';
  return new Date(sec * 1000).toISOString().slice(11, 16);
}

function parseUtcDatetimeInput(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const iso = /[zZ]|[+-]\d{2}:\d{2}$/.test(trimmed) ? trimmed : `${trimmed}Z`;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return Math.floor(ms / 1000);
}

export const ReplayBar: React.FC = () => {
  const replayActive = useTradingStore((s) => s.replayActive);
  const replayPickingBar = useTradingStore((s) => s.replayPickingBar);
  const replayPlaying = useTradingStore((s) => s.replayPlaying);
  const replaySpeed = useTradingStore((s) => s.replaySpeed);
  const replayStepSize = useTradingStore((s) => s.replayStepSize);
  const replayTimestamp = useTradingStore((s) => s.replayTimestamp);
  const replayStartTs = useTradingStore((s) => s.replayStartTs);
  const replayBarCount = useTradingStore((s) => s.replayBarCount);
  const blindMode = useTradingStore((s) => s.blindMode);
  const blindRevealed = useTradingStore((s) => s.blindRevealed);
  const timezone = useTradingStore((s) => s.chartSettings.timezone);
  const backgroundColor = useTradingStore((s) => s.chartSettings.backgroundColor);
  const bottomDrawerOpen = useTradingStore((s) => s.bottomDrawerOpen);
  const bottomDrawerHeight = useTradingStore((s) => s.bottomDrawerHeight);
  const rightSidebarOpen = useTradingStore((s) => s.rightSidebarOpen);
  const activeSymbol = useTradingStore((s) => {
    const pane = s.panes.find((p) => p.id === s.activePaneId) ?? s.panes[0];
    return pane?.symbol ?? 'BTCUSD';
  });
  const activeCustomDataset = useTradingStore((s) => s.customDatasets[activeSymbol]);
  const marketDataRevision = useTradingStore((s) => s.marketDataRevision);
  const showDatePicker = useTradingStore((s) => s.replayDatePickerOpen);

  const setShowDatePicker = useTradingStore((s) => s.setReplayDatePickerOpen);
  const setReplayPickingBar = useTradingStore((s) => s.setReplayPickingBar);
  const setReplayPlaying = useTradingStore((s) => s.setReplayPlaying);
  const setReplaySpeed = useTradingStore((s) => s.setReplaySpeed);
  const setReplayStepSize = useTradingStore((s) => s.setReplayStepSize);
  const toggleBlindMode = useTradingStore((s) => s.toggleBlindMode);
  const revealBlindSession = useTradingStore((s) => s.revealBlindSession);
  const stepReplayForward = useTradingStore((s) => s.stepReplayForward);
  const stepReplayBackward = useTradingStore((s) => s.stepReplayBackward);
  const restartReplayToStart = useTradingStore((s) => s.restartReplayToStart);
  const jumpReplayToNextSession = useTradingStore((s) => s.jumpReplayToNextSession);
  const jumpReplayToRandomDate = useTradingStore((s) => s.jumpReplayToRandomDate);
  const startReplayAtTimestamp = useTradingStore((s) => s.startReplayAtTimestamp);
  const openGoToDate = useTradingStore((s) => s.openGoToDate);
  const saveRunAndReset = useTradingStore((s) => s.saveRunAndReset);
  const requestConfirm = useTradingStore((s) => s.requestConfirm);
  const toggleReplayMode = useTradingStore((s) => s.toggleReplayMode);

  void marketDataRevision;
  const bounds = getDatasetTimeBounds(activeSymbol, activeCustomDataset);
  const isBlindHidden = blindMode && !blindRevealed;
  const isLight = isLightHexColor(backgroundColor);

  const atStart = replayTimestamp != null && replayTimestamp <= bounds.minTime;
  const atEnd = replayTimestamp != null && replayTimestamp >= bounds.maxTime;
  const canRestartToStart =
    replayStartTs != null && replayTimestamp != null && replayTimestamp > replayStartTs;

  const [prefs, setPrefs] = useState<ReplayBarPrefs>(() => loadReplayBarPrefs());
  const [isDragging, setIsDragging] = useState(false);
  const [dateInput, setDateInput] = useState(() =>
    toUtcDatetimeLocal(Math.max(bounds.minTime, bounds.maxTime - 86400))
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [barRect, setBarRect] = useState<{ w: number; h: number }>({ w: 520, h: 44 });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  const dragStateRef = useRef<{
    pointerId: number;
    dx: number;
    dy: number;
    targetEl: HTMLElement;
    latestPos: { x: number; y: number };
  } | null>(null);

  const replaySpeedRef = useRef(replaySpeed);
  replaySpeedRef.current = replaySpeed;

  const updatePrefs = useCallback((updater: (prev: ReplayBarPrefs) => ReplayBarPrefs) => {
    setPrefs((prev) => {
      const next = updater(prev);
      saveReplayBarPrefs(next);
      return next;
    });
  }, []);

  // Re-clamp custom position on layout/size/orientation/viewport changes
  const clampCurrentPos = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setBarRect((prev) =>
        Math.abs(prev.w - rect.width) > 1 || Math.abs(prev.h - rect.height) > 1
          ? { w: rect.width, h: rect.height }
          : prev
      );
      if (prefsRef.current.pos) {
        const clamped = clampToViewport(prefsRef.current.pos, rect.width, rect.height);
        if (clamped.x !== prefsRef.current.pos.x || clamped.y !== prefsRef.current.pos.y) {
          updatePrefs((p) => (p.pos ? { ...p, pos: clamped } : p));
        }
      }
    }
  }, [updatePrefs]);

  useLayoutEffect(() => {
    if (!replayActive) return;
    clampCurrentPos();
  }, [replayActive, prefs.collapsed, prefs.orientation, clampCurrentPos]);

  useEffect(() => {
    if (!replayActive) return;
    const el = containerRef.current;
    const onResize = () => {
      clampCurrentPos();
      if (window.innerWidth >= 640) {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('resize', onResize);
    let ro: ResizeObserver | null = null;
    if (el && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => clampCurrentPos());
      ro.observe(el);
    }
    return () => {
      window.removeEventListener('resize', onResize);
      ro?.disconnect();
    };
  }, [replayActive, clampCurrentPos]);

  // Close transient menus when exiting replay mode
  useEffect(() => {
    if (!replayActive) {
      setMobileMenuOpen(false);
      setIsDragging(false);
      dragStateRef.current = null;
    }
  }, [replayActive]);

  // Keep date input synced when opening picker
  useEffect(() => {
    if (showDatePicker && replayTimestamp != null) {
      const clamped = Math.max(bounds.minTime, Math.min(bounds.maxTime, replayTimestamp));
      setDateInput(toUtcDatetimeLocal(clamped));
    }
  }, [showDatePicker, replayTimestamp, bounds.minTime, bounds.maxTime]);

  // Close date picker automatically if blind mode hides timestamps
  useEffect(() => {
    if (isBlindHidden && showDatePicker) {
      setShowDatePicker(false);
    }
  }, [isBlindHidden, showDatePicker, setShowDatePicker]);

  // Close popovers on outside click or Escape key (without interfering with open modals)
  useEffect(() => {
    if (!showDatePicker && !mobileMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const el = containerRef.current;
      if (el && !el.contains(e.target as Node)) {
        setMobileMenuOpen(false);
        if (showDatePicker) setShowDatePicker(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (useTradingStore.getState().activeModal) return;
        setMobileMenuOpen(false);
        if (showDatePicker) setShowDatePicker(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [showDatePicker, mobileMenuOpen, setShowDatePicker]);

  // Self-scheduling playback loop (zero overlap, ref-driven speed adjusts smoothly mid-play without burst ticks)
  useEffect(() => {
    if (!replayActive || !replayPlaying) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const getIntervalMs = () =>
      Math.max(40, Math.round(1000 / Math.max(0.1, replaySpeedRef.current)));

    const runTick = async () => {
      if (cancelled) return;
      const t0 = performance.now();
      try {
        await stepReplayForward();
      } catch {
        // Guard against unexpected errors freezing the playback loop
      }
      if (cancelled) return;
      if (!useTradingStore.getState().replayPlaying) return;
      const elapsed = performance.now() - t0;
      const delay = Math.max(16, getIntervalMs() - elapsed);
      timer = setTimeout(() => {
        void runTick();
      }, delay);
    };

    timer = setTimeout(() => {
      void runTick();
    }, Math.min(getIntervalMs(), 120));

    return () => {
      cancelled = true;
      if (timer != null) clearTimeout(timer);
    };
  }, [replayActive, replayPlaying, stepReplayForward]);

  if (!replayActive) return null;

  const isVertical = prefs.orientation === 'vertical' && !prefs.collapsed;
  const hasCustomPos = prefs.pos != null;
  const defaultBottomOffset = bottomDrawerOpen ? bottomDrawerHeight + 52 : 88;

  // Smart popover placement based on bar position in viewport
  const openBelow = hasCustomPos && prefs.pos!.y < (typeof window !== 'undefined' ? window.innerHeight * 0.4 : 280);
  const alignRight =
    hasCustomPos &&
    typeof window !== 'undefined' &&
    prefs.pos!.x + barRect.w / 2 > window.innerWidth * 0.55;

  const popoverPosClass = `${openBelow ? 'top-full mt-2' : 'bottom-full mb-2'} ${
    alignRight ? 'right-0' : hasCustomPos ? 'left-0' : 'left-1/2 -translate-x-1/2 sm:left-0 sm:translate-x-0'
  }`;

  // Theme tokens supporting both dark and light chart themes cleanly
  const surfaceCls = isLight
    ? 'bg-white/95 border-[#D1D4DC] text-[#131722] shadow-[0_6px_22px_rgba(19,23,34,0.18)]'
    : 'bg-[#1E1E1E]/95 border-[#2E2E2E] text-[#DBDBDB] shadow-[0_6px_20px_rgba(0,0,0,0.55)]';
  const popoverSurfaceCls = isLight
    ? 'bg-white border-[#D1D4DC] text-[#131722] shadow-xl'
    : 'bg-[#1E1E1E] border-[#2E2E2E] text-[#DBDBDB] shadow-2xl';
  const hoverCls = isLight ? 'hover:bg-[#F0F3FA]' : 'hover:bg-[#2E2E2E]';
  const mutedCls = isLight ? 'text-[#8A8D99]' : 'text-[#9598A1]';
  const sepCls = isLight ? 'bg-[#E0E3EB]' : 'bg-[#2E2E2E]';
  const inputCls = isLight
    ? 'bg-[#F0F3FA] border-[#D1D4DC] text-[#131722]'
    : 'bg-[#0F0F0F] border-[#2E2E2E] text-[#DBDBDB]';
  const activeChipCls = isLight ? 'text-[#2962FF] bg-[#E8F0FE]' : 'text-[#2962FF] bg-[#2E2E2E]';

  const handleDragPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const startX = rect.left;
    const startY = rect.top;
    const targetEl = e.currentTarget;
    try {
      targetEl.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture isn't supported
    }
    dragStateRef.current = {
      pointerId: e.pointerId,
      dx: e.clientX - startX,
      dy: e.clientY - startY,
      targetEl,
      latestPos: { x: startX, y: startY },
    };
    setIsDragging(true);
    e.preventDefault();
  };

  const handleDragPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const el = containerRef.current;
    const w = el?.offsetWidth ?? barRect.w;
    const h = el?.offsetHeight ?? barRect.h;
    const nextPos = clampToViewport(
      { x: e.clientX - drag.dx, y: e.clientY - drag.dy },
      w,
      h
    );
    drag.latestPos = nextPos;
    setPrefs((prev) => ({ ...prev, pos: nextPos }));
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragStateRef.current = null;
    try {
      if (drag.targetEl.hasPointerCapture?.(e.pointerId)) {
        drag.targetEl.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }
    setIsDragging(false);
    saveReplayBarPrefs({ ...prefsRef.current, pos: drag.latestPos });
  };

  const handleResetPosition = () => {
    updatePrefs((p) => ({ ...p, pos: null }));
  };

  const handleToggleCollapse = () => {
    setMobileMenuOpen(false);
    if (showDatePicker) setShowDatePicker(false);
    updatePrefs((p) => ({ ...p, collapsed: !p.collapsed }));
  };

  const handleToggleOrientation = () => {
    setMobileMenuOpen(false);
    updatePrefs((p) => ({
      ...p,
      orientation: p.orientation === 'horizontal' ? 'vertical' : 'horizontal',
    }));
  };

  const handleJumpDate = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedSec = parseUtcDatetimeInput(dateInput);
    if (parsedSec == null || bounds.minTime > bounds.maxTime) return;
    const clamped = Math.max(bounds.minTime, Math.min(bounds.maxTime, parsedSec));
    void startReplayAtTimestamp(clamped);
    setShowDatePicker(false);
  };

  const handleQuickJump = (daysBack: number) => {
    if (bounds.minTime > bounds.maxTime) return;
    const target = Math.max(bounds.minTime, bounds.maxTime - daysBack * 86400);
    void startReplayAtTimestamp(target);
    setDateInput(toUtcDatetimeLocal(target));
    setShowDatePicker(false);
  };

  const handleConfirmReset = () => {
    setMobileMenuOpen(false);
    const st = useTradingStore.getState();
    const closedCount = st.closedTrades.length;
    const openCount = st.positions.length;
    requestConfirm({
      title: 'Save Run & Reset Replay?',
      message:
        closedCount > 0 || openCount > 0
          ? `This will archive your current session (${closedCount} closed trade${closedCount === 1 ? '' : 's'}) to the Runs tab, close any open positions, reset balance, and start a clean replay session.`
          : 'This will reset the current replay session, balance, and session drawings.',
      confirmLabel: closedCount > 0 ? 'Save Run & Reset' : 'Reset Session',
      danger: true,
      onConfirm: () => saveRunAndReset(),
    });
  };

  const handleExitReplay = () => {
    setMobileMenuOpen(false);
    setShowDatePicker(false);
    setReplayPlaying(false);
    toggleReplayMode();
  };

  const clampedCustomPos = prefs.pos
    ? clampToViewport(prefs.pos, barRect.w, barRect.h)
    : null;

  const wrapperStyle: React.CSSProperties = clampedCustomPos
    ? { left: clampedCustomPos.x, top: clampedCustomPos.y }
    : { bottom: defaultBottomOffset };

  const wrapperClass = clampedCustomPos
    ? 'fixed z-[35] select-none max-w-[calc(100vw-16px)]'
    : `fixed left-1/2 -translate-x-1/2 ${
        rightSidebarOpen ? 'lg:left-[calc(50%-150px)]' : ''
      } z-[35] select-none max-w-[calc(100vw-16px)]`;

  const dragHandle = (
    <div
      data-testid="replay-drag-handle"
      onPointerDown={handleDragPointerDown}
      onPointerMove={handleDragPointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onLostPointerCapture={finishDrag}
      onDoubleClick={handleResetPosition}
      title="Drag to move Replay panel · Double-click to reset position"
      aria-label="Drag Replay panel"
      className={`flex items-center justify-center shrink-0 touch-none ${
        isDragging ? 'cursor-grabbing' : 'cursor-grab'
      } ${mutedCls} ${hoverCls} rounded transition-colors ${
        isVertical ? 'w-8 h-5' : 'w-5 h-8'
      }`}
    >
      {isVertical ? (
        <GripHorizontal className="w-3.5 h-3.5" strokeWidth={1.8} />
      ) : (
        <GripVertical className="w-3.5 h-3.5" strokeWidth={1.8} />
      )}
    </div>
  );

  return (
    <div
      ref={containerRef}
      data-testid="replay-bar"
      style={wrapperStyle}
      className={`${wrapperClass} ${isDragging ? 'will-change-transform' : ''}`}
    >
      {/* Non-blocking Scissor Mode Hint */}
      {replayPickingBar && !showDatePicker && !mobileMenuOpen && (
        <div
          data-testid="replay-picking-hint"
          className={`mb-1.5 mx-auto w-fit px-2.5 py-1 rounded border border-[#2962FF]/50 text-[11px] shadow-lg flex items-center gap-1.5 backdrop-blur-sm ${
            isLight ? 'bg-white/95 text-[#131722]' : 'bg-[#0F0F0F]/95 text-[#DBDBDB]'
          }`}
        >
          <Scissors className="w-3 h-3 text-[#2962FF] shrink-0" />
          <span>Click any candle to cut right here · pan &amp; zoom freely · Esc to cancel</span>
        </div>
      )}

      {/* Jump-to-Date Popover (disabled while Blind Mode is hidden) */}
      {showDatePicker && !isBlindHidden && !prefs.collapsed && (
        <form
          data-testid="replay-date-picker"
          onSubmit={handleJumpDate}
          className={`absolute ${popoverPosClass} w-[296px] max-w-[92vw] border rounded-md p-2.5 flex flex-col gap-2 z-50 text-xs ${popoverSurfaceCls}`}
        >
          <div className={`flex items-center justify-between text-[11px] font-medium ${mutedCls}`}>
            <span>Jump to UTC Date</span>
            <span className={`font-mono ${isLight ? 'text-[#131722]' : 'text-[#DBDBDB]'}`}>
              {toUtcDatetimeLocal(bounds.minTime).slice(0, 10)} → {toUtcDatetimeLocal(bounds.maxTime).slice(0, 10)}
            </span>
          </div>
          <div className="grid grid-cols-7 gap-1">
            {LOOKBACK_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => handleQuickJump(preset.daysBack)}
                className={`py-1 rounded border text-[10px] font-mono font-medium transition-colors hover:bg-[#2962FF] hover:border-[#2962FF] hover:text-white ${inputCls}`}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="datetime-local"
              min={toUtcDatetimeLocal(bounds.minTime)}
              max={toUtcDatetimeLocal(bounds.maxTime)}
              value={dateInput}
              onChange={(e) => setDateInput(e.target.value)}
              className={`flex-1 border rounded px-2 py-1 text-xs font-mono ${inputCls}`}
            />
            <button
              type="submit"
              className="px-2.5 py-1 bg-[#2962FF] hover:bg-[#1E53E5] text-white rounded text-xs font-semibold"
            >
              Go
            </button>
          </div>
        </form>
      )}

      {/* Mobile Overflow Secondary Controls Popover */}
      {mobileMenuOpen && !prefs.collapsed && (
        <div
          data-testid="replay-mobile-menu"
          className={`sm:hidden absolute ${openBelow ? 'top-full mt-2' : 'bottom-full mb-2'} right-0 w-56 border rounded-md p-1.5 flex flex-col gap-1 z-50 text-xs ${popoverSurfaceCls}`}
        >
          <button
            type="button"
            onClick={() => {
              setReplayPickingBar(!replayPickingBar);
              setMobileMenuOpen(false);
            }}
            className={`flex items-center gap-2 px-2.5 min-h-[40px] rounded text-left ${hoverCls}`}
          >
            <Scissors className="w-4 h-4 text-[#2962FF]" />
            <span>{replayPickingBar ? 'Cancel Select Bar' : 'Select Start Bar'}</span>
          </button>
          {!isBlindHidden && (
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                openGoToDate();
              }}
              className={`flex items-center gap-2 px-2.5 min-h-[40px] rounded text-left ${hoverCls}`}
            >
              <Calendar className="w-4 h-4 text-[#2962FF]" />
              <span>Go to Date</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              void jumpReplayToRandomDate(true);
              setMobileMenuOpen(false);
            }}
            className={`flex items-center gap-2 px-2.5 min-h-[40px] rounded text-left ${hoverCls}`}
          >
            <Shuffle className="w-4 h-4 text-[#F59E0B]" />
            <span>Random Blind Start</span>
          </button>
          <button
            type="button"
            onClick={() => {
              toggleBlindMode();
              setMobileMenuOpen(false);
            }}
            className={`flex items-center gap-2 px-2.5 min-h-[40px] rounded text-left ${hoverCls}`}
          >
            {blindMode ? <EyeOff className="w-4 h-4 text-[#F59E0B]" /> : <Eye className="w-4 h-4" />}
            <span>{blindMode ? 'Disable Blind Mode' : 'Enable Blind Mode'}</span>
          </button>
          {isBlindHidden && (
            <button
              type="button"
              onClick={() => {
                revealBlindSession();
                setMobileMenuOpen(false);
              }}
              className="flex items-center gap-2 px-2.5 min-h-[40px] rounded bg-[#F59E0B]/15 text-[#F59E0B] font-semibold text-left"
            >
              <Eye className="w-4 h-4" />
              <span>Reveal Symbol &amp; Dates</span>
            </button>
          )}
          <button
            type="button"
            disabled={atStart}
            onClick={() => {
              void stepReplayBackward(5);
              setMobileMenuOpen(false);
            }}
            className={`flex items-center gap-2 px-2.5 min-h-[40px] rounded text-left disabled:opacity-40 ${hoverCls}`}
          >
            <Rewind className="w-4 h-4 text-[#7CA8FF]" />
            <span>Rewind 5 Bars</span>
          </button>
          {canRestartToStart && (
            <button
              type="button"
              onClick={() => {
                void restartReplayToStart();
                setMobileMenuOpen(false);
              }}
              className={`flex items-center gap-2 px-2.5 min-h-[40px] rounded text-left ${hoverCls}`}
            >
              <RotateCcw className="w-4 h-4 text-[#7CA8FF]" />
              <span>Back to Replay Start</span>
            </button>
          )}
          <button
            type="button"
            disabled={atEnd}
            onClick={() => {
              void jumpReplayToNextSession();
              setMobileMenuOpen(false);
            }}
            className={`flex items-center gap-2 px-2.5 min-h-[40px] rounded text-left disabled:opacity-40 ${hoverCls}`}
          >
            <FastForward className="w-4 h-4" />
            <span>Next Session</span>
          </button>
          {hasCustomPos && (
            <button
              type="button"
              onClick={() => {
                handleResetPosition();
                setMobileMenuOpen(false);
              }}
              className={`flex items-center gap-2 px-2.5 min-h-[40px] rounded text-left ${hoverCls}`}
            >
              <LocateFixed className="w-4 h-4" />
              <span>Reset Panel Position</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleToggleCollapse}
            className={`flex items-center gap-2 px-2.5 min-h-[40px] rounded text-left ${hoverCls}`}
          >
            <Minimize2 className="w-4 h-4" />
            <span>Minimize Replay Bar</span>
          </button>
          <div className={`border-t my-0.5 ${isLight ? 'border-[#E0E3EB]' : 'border-[#2E2E2E]'}`} />
          <button
            type="button"
            onClick={handleConfirmReset}
            className="flex items-center gap-2 px-2.5 min-h-[40px] rounded hover:bg-[#F23645]/15 text-[#F23645] text-left"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Save Run &amp; Reset</span>
          </button>
        </div>
      )}

      {/* Collapsed Draggable Mini Pill */}
      {prefs.collapsed ? (
        <div
          className={`flex items-center gap-1 border rounded-full px-1.5 py-1 backdrop-blur-md text-[12px] ${surfaceCls}`}
        >
          {dragHandle}
          <button
            type="button"
            data-testid="replay-step-back-btn"
            disabled={atStart}
            onClick={(e) => void stepReplayBackward(e.shiftKey ? 5 : 1)}
            title="Rewind 1 bar (Left Arrow · Shift+Click = -5)"
            aria-label="Step Back"
            className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 disabled:opacity-40 ${hoverCls}`}
          >
            <SkipBack className="w-3.5 h-3.5" strokeWidth={1.7} />
          </button>
          <button
            type="button"
            data-testid="replay-play-btn"
            disabled={atEnd && !replayPlaying}
            onClick={() => setReplayPlaying(!replayPlaying)}
            title="Play / Pause (Space)"
            aria-label={replayPlaying ? 'Pause Replay' : 'Play Replay'}
            className="w-7 h-7 rounded-full bg-[#2962FF] hover:bg-[#1E53E5] text-white flex items-center justify-center shrink-0 disabled:opacity-40"
          >
            {replayPlaying ? <Pause className="w-3.5 h-3.5" strokeWidth={1.8} /> : <Play className="w-3.5 h-3.5" strokeWidth={1.8} />}
          </button>
          <button
            type="button"
            data-testid="replay-step-forward-btn"
            disabled={atEnd}
            onClick={() => void stepReplayForward()}
            title="Step Forward (Right Arrow)"
            aria-label="Step Forward"
            className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 disabled:opacity-40 ${hoverCls}`}
          >
            <SkipForward className="w-3.5 h-3.5" strokeWidth={1.7} />
          </button>
          {isBlindHidden ? (
            <span
              data-testid="replay-blind-counter"
              className="px-1 text-[11px] text-[#F7A600] tabular-nums whitespace-nowrap"
            >
              bar {replayBarCount}
            </span>
          ) : (
            replayTimestamp != null && (
              <span
                data-testid="replay-timestamp"
                className={`px-1 text-[11px] tabular-nums whitespace-nowrap ${mutedCls}`}
              >
                {formatTimeOnlyUtc(replayTimestamp)}
              </span>
            )
          )}
          <button
            type="button"
            data-testid="replay-collapse-btn"
            onClick={handleToggleCollapse}
            title="Expand Replay Bar"
            aria-label="Expand Replay Bar"
            aria-pressed={true}
            className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${hoverCls}`}
          >
            <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.6} />
          </button>
          <button
            type="button"
            onClick={handleExitReplay}
            title="Exit Bar Replay"
            aria-label="Exit Bar Replay"
            className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${mutedCls} ${hoverCls}`}
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.7} />
          </button>
        </div>
      ) : (
        /* Main Flexible Floating Bar (Horizontal or Vertical) */
        <div
          className={`flex ${
            isVertical
              ? 'flex-col items-center gap-1 py-1.5 px-1 max-h-[calc(100vh-64px)] overflow-y-auto'
              : 'flex-nowrap items-center gap-0.5 sm:gap-1 px-1.5 sm:px-2 py-1 sm:py-1.5 overflow-x-auto whitespace-nowrap'
          } border rounded-md backdrop-blur-md text-[13px] no-scrollbar ${surfaceCls}`}
        >
          {/* Drag Handle */}
          {dragHandle}

          {/* Desktop Secondary Left Controls */}
          <button
            type="button"
            data-testid="replay-scissor-btn"
            onClick={() => setReplayPickingBar(!replayPickingBar)}
            title={replayPickingBar ? 'Cancel bar selection (Esc)' : 'Select any candle on chart to cut'}
            aria-pressed={replayPickingBar}
            className={`hidden sm:flex items-center justify-center gap-1.5 ${
              isVertical ? 'w-8 h-8' : 'px-2 h-8'
            } rounded transition-colors shrink-0 ${replayPickingBar ? activeChipCls : hoverCls}`}
          >
            <Scissors className="w-4 h-4" strokeWidth={1.5} />
            {!isVertical && <span className="hidden md:inline">{replayPickingBar ? 'Cutting…' : 'Select bar'}</span>}
          </button>

          {!isBlindHidden && (
            <button
              type="button"
              onClick={openGoToDate}
              title="Go to Past Date (Alt+G)"
              className={`hidden sm:flex items-center justify-center gap-1.5 ${
                isVertical ? 'w-8 h-8' : 'px-2 h-8'
              } rounded transition-colors shrink-0 ${hoverCls}`}
            >
              <Calendar className="w-4 h-4" strokeWidth={1.5} />
              {!isVertical && <span className="hidden lg:inline">Date</span>}
            </button>
          )}

          {/* Blind Mode Toggle */}
          <button
            type="button"
            data-testid="replay-blind-toggle"
            onClick={toggleBlindMode}
            title="Blind Mode: hides symbol, dates, and year until revealed"
            aria-pressed={blindMode}
            className={`hidden sm:flex items-center justify-center gap-1.5 ${
              isVertical ? 'w-8 h-8' : 'px-2 h-8'
            } rounded transition-colors shrink-0 ${
              blindMode
                ? isLight
                  ? 'text-[#B26A00] bg-[#FFF4E0]'
                  : 'text-[#F7A600] bg-[#2E2E2E]'
                : hoverCls
            }`}
          >
            {blindMode ? <EyeOff className="w-4 h-4" strokeWidth={1.5} /> : <Eye className="w-4 h-4" strokeWidth={1.5} />}
            {!isVertical && <span className="hidden md:inline">Blind</span>}
          </button>

          {/* Random Blind Start */}
          <button
            type="button"
            data-testid="replay-random-blind-btn"
            onClick={() => void jumpReplayToRandomDate(true)}
            title="Start Random Blind Session (avoids previously replayed windows)"
            aria-label="Random Blind Date"
            className={`hidden sm:inline-flex w-8 h-8 items-center justify-center rounded shrink-0 ${hoverCls}`}
          >
            <Shuffle className="w-4 h-4" strokeWidth={1.5} />
          </button>

          <div className={`hidden sm:block shrink-0 ${sepCls} ${isVertical ? 'h-px w-5 my-0.5' : 'w-px h-5 mx-0.5'}`} />

          {/* Back to Replay Start (visible once played/stepped past starting bar) */}
          {canRestartToStart && (
            <button
              type="button"
              data-testid="replay-restart-start-btn"
              onClick={() => void restartReplayToStart()}
              title="Rewind back to original replay start bar"
              aria-label="Back to Replay Start"
              className={`hidden sm:inline-flex w-8 h-8 rounded text-[#7CA8FF] items-center justify-center shrink-0 transition-colors ${hoverCls}`}
            >
              <Rewind className="w-4 h-4" strokeWidth={1.6} />
            </button>
          )}

          {/* Step Back / Rewind (Shift+Click = -5 bars) */}
          <button
            type="button"
            data-testid="replay-step-back-btn"
            disabled={atStart}
            onClick={(e) => void stepReplayBackward(e.shiftKey ? 5 : 1)}
            title="Rewind 1 bar (Left Arrow · Shift+Click = -5 bars)"
            aria-label="Step Back"
            className={`min-w-[38px] min-h-[38px] sm:min-w-0 sm:min-h-0 sm:w-8 sm:h-8 rounded flex items-center justify-center shrink-0 disabled:opacity-35 disabled:pointer-events-none ${hoverCls}`}
          >
            <SkipBack className="w-4 h-4" strokeWidth={1.6} />
          </button>

          {/* Play / Pause */}
          <button
            type="button"
            data-testid="replay-play-btn"
            disabled={atEnd && !replayPlaying}
            onClick={() => setReplayPlaying(!replayPlaying)}
            title="Play / Pause (Space)"
            aria-label={replayPlaying ? 'Pause Replay' : 'Play Replay'}
            className="min-w-[38px] min-h-[38px] sm:min-w-0 sm:min-h-0 sm:w-8 sm:h-8 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white flex items-center justify-center shrink-0 disabled:opacity-40"
          >
            {replayPlaying ? <Pause className="w-4 h-4" strokeWidth={1.75} /> : <Play className="w-4 h-4" strokeWidth={1.75} />}
          </button>

          {/* Step Forward */}
          <button
            type="button"
            data-testid="replay-step-forward-btn"
            disabled={atEnd}
            onClick={() => void stepReplayForward()}
            title="Step Forward (Right Arrow)"
            aria-label="Step Forward"
            className={`min-w-[38px] min-h-[38px] sm:min-w-0 sm:min-h-0 sm:w-8 sm:h-8 rounded flex items-center justify-center shrink-0 disabled:opacity-35 disabled:pointer-events-none ${hoverCls}`}
          >
            <SkipForward className="w-4 h-4" strokeWidth={1.6} />
          </button>

          {/* Step Size Selector */}
          <select
            aria-label="Replay Step Size"
            data-testid="replay-step-size"
            value={replayStepSize}
            onChange={(e) => setReplayStepSize(e.target.value as ReplayStepSize)}
            title="Step granularity per tick"
            className={`min-h-[34px] sm:min-h-0 sm:h-8 border rounded px-1.5 text-[12px] shrink-0 ${inputCls} ${
              isVertical ? 'w-[58px] text-[11px] px-1' : 'sm:px-2'
            }`}
          >
            {STEP_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {isVertical && opt.value === 'chart' ? 'TF' : opt.label}
              </option>
            ))}
          </select>

          {/* Speed Selector */}
          <select
            aria-label="Replay Speed"
            value={replaySpeed}
            onChange={(e) => setReplaySpeed(Number(e.target.value))}
            title="Playback speed"
            className={`min-h-[34px] sm:min-h-0 sm:h-8 border rounded px-1.5 text-[12px] shrink-0 ${inputCls} ${
              isVertical ? 'w-[58px] text-[11px] px-1' : 'sm:px-2'
            }`}
          >
            {SPEEDS.map((sp) => (
              <option key={sp} value={sp}>
                {sp}x
              </option>
            ))}
          </select>

          {/* Next Session (desktop) */}
          <button
            type="button"
            disabled={atEnd}
            onClick={() => void jumpReplayToNextSession()}
            title="Jump to Next Trading Session (DST-aware)"
            aria-label="Next Session"
            className={`hidden sm:flex items-center justify-center gap-1.5 ${
              isVertical ? 'w-8 h-8' : 'px-2 h-8'
            } rounded shrink-0 disabled:opacity-35 disabled:pointer-events-none ${hoverCls}`}
          >
            <FastForward className="w-4 h-4" strokeWidth={1.5} />
            {!isVertical && <span className="hidden xl:inline">Next session</span>}
          </button>

          <div className={`hidden sm:block shrink-0 ${sepCls} ${isVertical ? 'h-px w-5 my-0.5' : 'w-px h-5 mx-0.5'}`} />

          {/* Current Replay Timestamp OR Blind Bar Counter + Reveal */}
          {isBlindHidden ? (
            <div className={`flex items-center gap-1.5 shrink-0 ${isVertical ? 'flex-col px-0.5' : 'px-1.5'}`}>
              <span
                data-testid="replay-blind-counter"
                className={`${isVertical ? 'text-[10px]' : 'text-[12px]'} text-[#F7A600] tabular-nums`}
              >
                bar {replayBarCount}
                {!isVertical && replayTimestamp != null ? ` · ${formatTimeOnlyUtc(replayTimestamp)} UTC` : ''}
              </span>
              <button
                type="button"
                data-testid="replay-reveal-btn"
                onClick={revealBlindSession}
                className={`px-2 h-7 rounded text-[#F7A600] text-[11px] font-medium ${
                  isLight ? 'bg-[#FFF4E0] hover:bg-[#FFE8BD]' : 'bg-[#2E2E2E] hover:bg-[#3D3D3D]'
                }`}
              >
                Reveal
              </button>
            </div>
          ) : !isVertical && replayTimestamp != null ? (
            <span
              data-testid="replay-timestamp"
              className={`hidden sm:inline px-2 text-[12px] tabular-nums shrink-0 ${mutedCls}`}
            >
              {formatTimestampInTz(replayTimestamp, timezone)}
            </span>
          ) : !isVertical ? (
            <span
              data-testid="replay-timestamp"
              className="hidden sm:inline px-2 text-[12px] text-[#7CA8FF] shrink-0"
            >
              Pick start bar
            </span>
          ) : null}

          {/* Save Run & Reset (desktop) */}
          <button
            type="button"
            data-testid="replay-reset-btn"
            onClick={handleConfirmReset}
            title="Save Run & Reset Replay Session"
            aria-label="Save Run and Reset Replay Session"
            className={`hidden sm:inline-flex w-8 h-8 items-center justify-center rounded shrink-0 ${hoverCls}`}
          >
            <RotateCcw className="w-4 h-4" strokeWidth={1.5} />
          </button>

          {/* Reset Dock Position (visible when dragged from default) */}
          {hasCustomPos && (
            <button
              type="button"
              data-testid="replay-dock-reset-btn"
              onClick={handleResetPosition}
              title="Reset Replay panel to bottom center"
              aria-label="Reset Replay Panel Position"
              className={`hidden sm:inline-flex w-8 h-8 items-center justify-center rounded shrink-0 ${mutedCls} ${hoverCls}`}
            >
              <LocateFixed className="w-3.5 h-3.5" strokeWidth={1.6} />
            </button>
          )}

          {/* Orientation Toggle (desktop) */}
          <button
            type="button"
            data-testid="replay-orientation-btn"
            onClick={handleToggleOrientation}
            title={isVertical ? 'Switch to Horizontal Bar' : 'Switch to Vertical Rail'}
            aria-label={isVertical ? 'Switch to Horizontal Bar' : 'Switch to Vertical Rail'}
            aria-pressed={isVertical}
            className={`hidden sm:inline-flex w-8 h-8 items-center justify-center rounded shrink-0 ${mutedCls} ${hoverCls}`}
          >
            {isVertical ? (
              <Rows2 className="w-3.5 h-3.5" strokeWidth={1.6} />
            ) : (
              <Columns2 className="w-3.5 h-3.5" strokeWidth={1.6} />
            )}
          </button>

          {/* Collapse / Minimize Toggle (desktop) */}
          <button
            type="button"
            data-testid="replay-collapse-btn"
            onClick={handleToggleCollapse}
            title="Minimize Replay Bar to compact pill"
            aria-label="Minimize Replay Bar"
            aria-pressed={false}
            className={`hidden sm:inline-flex w-8 h-8 items-center justify-center rounded shrink-0 ${mutedCls} ${hoverCls}`}
          >
            <Minimize2 className="w-3.5 h-3.5" strokeWidth={1.6} />
          </button>

          {/* Mobile Secondary Overflow Menu Trigger */}
          <button
            type="button"
            data-testid="replay-mobile-more-btn"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="More Replay Options"
            aria-expanded={mobileMenuOpen}
            className={`sm:hidden min-w-[38px] min-h-[38px] p-2 rounded flex items-center justify-center shrink-0 ${hoverCls}`}
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>

          {/* Exit Replay */}
          <button
            type="button"
            onClick={handleExitReplay}
            title="Exit Bar Replay"
            aria-label="Exit Bar Replay"
            className={`min-w-[38px] min-h-[38px] sm:min-w-0 sm:min-h-0 sm:w-8 sm:h-8 rounded flex items-center justify-center shrink-0 ${mutedCls} ${hoverCls}`}
          >
            <X className="w-4 h-4" strokeWidth={1.6} />
          </button>
        </div>
      )}
    </div>
  );
};
