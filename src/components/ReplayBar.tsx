import React, { useEffect, useState } from 'react';
import {
  Calendar,
  Eye,
  EyeOff,
  FastForward,
  MoreHorizontal,
  Pause,
  Play,
  Rewind,
  RotateCcw,
  Scissors,
  Shuffle,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react';
import { ReplayStepSize } from '../data/types';
import { formatTimestampInTz } from '../chart/transforms';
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

function toUtcDatetimeLocal(sec: number): string {
  return new Date(sec * 1000).toISOString().slice(0, 16);
}

function formatTimeOnlyUtc(sec: number): string {
  return new Date(sec * 1000).toISOString().slice(11, 16);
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
  const closedTradesCount = useTradingStore((s) => s.closedTrades.length);
  const openPositionsCount = useTradingStore((s) => s.positions.length);
  const timezone = useTradingStore((s) => s.chartSettings.timezone);
  const bottomDrawerOpen = useTradingStore((s) => s.bottomDrawerOpen);
  const bottomDrawerHeight = useTradingStore((s) => s.bottomDrawerHeight);
  const rightSidebarOpen = useTradingStore((s) => s.rightSidebarOpen);
  const panes = useTradingStore((s) => s.panes);
  const activePaneId = useTradingStore((s) => s.activePaneId);
  const customDatasets = useTradingStore((s) => s.customDatasets);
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

  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];
  void marketDataRevision;
  const bounds = getDatasetTimeBounds(activePane.symbol, customDatasets[activePane.symbol]);
  const isBlindHidden = blindMode && !blindRevealed;

  const [dateInput, setDateInput] = useState(() => toUtcDatetimeLocal(bounds.maxTime - 86400));
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Keep date input synced when opening picker
  useEffect(() => {
    if (showDatePicker && replayTimestamp != null) {
      setDateInput(toUtcDatetimeLocal(replayTimestamp));
    }
  }, [showDatePicker, replayTimestamp]);

  // Close date picker automatically if blind mode hides timestamps
  useEffect(() => {
    if (isBlindHidden && showDatePicker) {
      setShowDatePicker(false);
    }
  }, [isBlindHidden, showDatePicker, setShowDatePicker]);

  // Self-scheduling playback loop (forward-only, zero overlap, accurate pacing at 0.5x–25x)
  useEffect(() => {
    if (!replayActive || !replayPlaying) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const intervalMs = Math.max(40, Math.round(1000 / replaySpeed));

    const runTick = async () => {
      if (cancelled) return;
      const t0 = performance.now();
      try {
        await stepReplayForward();
      } catch {
        // Guard against unexpected errors freezing the loop
      }
      if (cancelled) return;
      if (!useTradingStore.getState().replayPlaying) return;
      const elapsed = performance.now() - t0;
      const delay = Math.max(16, intervalMs - elapsed);
      timer = setTimeout(() => {
        void runTick();
      }, delay);
    };

    timer = setTimeout(() => {
      void runTick();
    }, Math.min(intervalMs, 120));

    return () => {
      cancelled = true;
      if (timer != null) clearTimeout(timer);
    };
  }, [replayActive, replayPlaying, replaySpeed, stepReplayForward]);

  if (!replayActive) return null;

  const handleJumpDate = (e: React.FormEvent) => {
    e.preventDefault();
    const ms = Date.parse(dateInput + 'Z');
    if (!Number.isNaN(ms)) {
      void startReplayAtTimestamp(Math.floor(ms / 1000));
      setShowDatePicker(false);
    }
  };

  const handleQuickJump = (daysBack: number) => {
    const target = Math.max(bounds.minTime, bounds.maxTime - daysBack * 86400);
    void startReplayAtTimestamp(target);
    setDateInput(toUtcDatetimeLocal(target));
    setShowDatePicker(false);
  };

  const handleConfirmReset = () => {
    setMobileMenuOpen(false);
    requestConfirm({
      title: 'Save Run & Reset Replay?',
      message:
        closedTradesCount > 0 || openPositionsCount > 0
          ? `This will archive your current session (${closedTradesCount} closed trade${closedTradesCount === 1 ? '' : 's'}) to the Runs tab, close any open positions, reset balance, and start a clean replay session.`
          : 'This will reset the current replay session, balance, and session drawings.',
      confirmLabel: closedTradesCount > 0 ? 'Save Run & Reset' : 'Reset Session',
      danger: true,
      onConfirm: () => saveRunAndReset(),
    });
  };

  const bottomOffset = bottomDrawerOpen ? bottomDrawerHeight + 52 : 88;

  return (
    <div
      data-testid="replay-bar"
      style={{ bottom: bottomOffset }}
      className={`fixed left-1/2 -translate-x-1/2 ${
        rightSidebarOpen ? 'lg:left-[calc(50%-150px)]' : ''
      } z-[35] select-none max-w-[96vw]`}
    >
      {/* Non-blocking Scissor Mode Hint */}
      {replayPickingBar && !showDatePicker && !mobileMenuOpen && (
        <div
          data-testid="replay-picking-hint"
          className="mb-1.5 mx-auto w-fit px-2.5 py-1 rounded bg-[#0F0F0F]/95 border border-[#2962FF]/50 text-[11px] text-[#DBDBDB] shadow-lg flex items-center gap-1.5"
        >
          <Scissors className="w-3 h-3 text-[#2962FF] shrink-0" />
          <span>Click any candle to cut · pan &amp; zoom freely</span>
        </div>
      )}

      {/* Jump-to-Date Popover (disabled while Blind Mode is hidden) */}
      {showDatePicker && !isBlindHidden && (
        <form
          data-testid="replay-date-picker"
          onSubmit={handleJumpDate}
          className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 sm:left-0 sm:translate-x-0 w-[296px] max-w-[92vw] bg-[#1E1E1E] border border-[#2E2E2E] rounded-md shadow-2xl p-2.5 flex flex-col gap-2 z-50 text-xs"
        >
          <div className="flex items-center justify-between text-[11px] text-[#9598A1] font-medium">
            <span>Jump to UTC Date</span>
            <span className="font-mono text-[#DBDBDB]">
              {toUtcDatetimeLocal(bounds.minTime).slice(0, 10)} → {toUtcDatetimeLocal(bounds.maxTime).slice(0, 10)}
            </span>
          </div>
          <div className="grid grid-cols-7 gap-1">
            {LOOKBACK_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => handleQuickJump(preset.daysBack)}
                className="py-1 rounded bg-[#0F0F0F] hover:bg-[#2962FF] border border-[#2E2E2E] hover:border-[#2962FF] text-[10px] font-mono font-medium text-[#DBDBDB] hover:text-white transition-colors"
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
              className="flex-1 bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1 text-xs font-mono text-[#DBDBDB]"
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
      {mobileMenuOpen && (
        <div
          data-testid="replay-mobile-menu"
          className="sm:hidden absolute bottom-full mb-2 right-0 w-56 bg-[#1E1E1E] border border-[#2E2E2E] rounded-md shadow-2xl p-1.5 flex flex-col gap-1 z-50 text-xs"
        >
          <button
            type="button"
            onClick={() => {
              setReplayPickingBar(!replayPickingBar);
              setMobileMenuOpen(false);
            }}
            className="flex items-center gap-2 px-2.5 min-h-[40px] rounded hover:bg-[#2E2E2E] text-[#DBDBDB] text-left"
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
              className="flex items-center gap-2 px-2.5 min-h-[40px] rounded hover:bg-[#2E2E2E] text-[#DBDBDB] text-left"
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
            className="flex items-center gap-2 px-2.5 min-h-[40px] rounded hover:bg-[#2E2E2E] text-[#DBDBDB] text-left"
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
            className="flex items-center gap-2 px-2.5 min-h-[40px] rounded hover:bg-[#2E2E2E] text-[#DBDBDB] text-left"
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
            onClick={() => {
              void stepReplayBackward(5);
              setMobileMenuOpen(false);
            }}
            className="flex items-center gap-2 px-2.5 min-h-[40px] rounded hover:bg-[#2E2E2E] text-[#DBDBDB] text-left"
          >
            <Rewind className="w-4 h-4 text-[#7CA8FF]" />
            <span>Rewind 5 Bars</span>
          </button>
          {replayStartTs != null && replayTimestamp != null && replayTimestamp > replayStartTs && (
            <button
              type="button"
              onClick={() => {
                void restartReplayToStart();
                setMobileMenuOpen(false);
              }}
              className="flex items-center gap-2 px-2.5 min-h-[40px] rounded hover:bg-[#2E2E2E] text-[#DBDBDB] text-left"
            >
              <RotateCcw className="w-4 h-4 text-[#7CA8FF]" />
              <span>Back to Replay Start</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              void jumpReplayToNextSession();
              setMobileMenuOpen(false);
            }}
            className="flex items-center gap-2 px-2.5 min-h-[40px] rounded hover:bg-[#2E2E2E] text-[#DBDBDB] text-left"
          >
            <FastForward className="w-4 h-4" />
            <span>Next Session</span>
          </button>
          <div className="border-t border-[#2E2E2E] my-0.5" />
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

      {/* Main Floating Bar */}
      <div className="flex flex-nowrap items-center gap-0.5 sm:gap-1 bg-[#1E1E1E] border border-[#2E2E2E] rounded-md shadow-[0_4px_16px_rgba(0,0,0,0.55)] px-1.5 sm:px-2 py-1 sm:py-1.5 text-[13px] overflow-x-auto no-scrollbar whitespace-nowrap">
        {/* Desktop Secondary Left Controls */}
        <button
          type="button"
          onClick={() => setReplayPickingBar(!replayPickingBar)}
          title="Click any candle on chart to start replay"
          className={`hidden sm:flex items-center gap-1.5 px-2 h-8 rounded transition-colors shrink-0 ${
            replayPickingBar ? 'text-[#2962FF] bg-[#2E2E2E]' : 'hover:bg-[#2E2E2E] text-[#DBDBDB]'
          }`}
        >
          <Scissors className="w-4 h-4" strokeWidth={1.5} />
          <span className="hidden md:inline">Select bar</span>
        </button>

        {!isBlindHidden && (
          <button
            type="button"
            onClick={openGoToDate}
            title="Go to Past Date (Alt+G)"
            className="hidden sm:flex items-center gap-1.5 px-2 h-8 rounded hover:bg-[#2E2E2E] text-[#DBDBDB] transition-colors shrink-0"
          >
            <Calendar className="w-4 h-4" strokeWidth={1.5} />
            <span className="hidden lg:inline">Date</span>
          </button>
        )}

        {/* Blind Mode Toggle */}
        <button
          type="button"
          data-testid="replay-blind-toggle"
          onClick={toggleBlindMode}
          title="Blind Mode: hides symbol, dates, and year until revealed"
          className={`hidden sm:flex items-center gap-1.5 px-2 h-8 rounded transition-colors shrink-0 ${
            blindMode
              ? 'text-[#F7A600] bg-[#2E2E2E]'
              : 'hover:bg-[#2E2E2E] text-[#DBDBDB]'
          }`}
        >
          {blindMode ? <EyeOff className="w-4 h-4" strokeWidth={1.5} /> : <Eye className="w-4 h-4" strokeWidth={1.5} />}
          <span className="hidden md:inline">Blind</span>
        </button>

        {/* Random Blind Start */}
        <button
          type="button"
          data-testid="replay-random-blind-btn"
          onClick={() => void jumpReplayToRandomDate(true)}
          title="Start Random Blind Session (avoids previously replayed windows)"
          aria-label="Random Blind Date"
          className="hidden sm:inline-flex w-8 h-8 items-center justify-center rounded hover:bg-[#2E2E2E] text-[#DBDBDB] shrink-0"
        >
          <Shuffle className="w-4 h-4" strokeWidth={1.5} />
        </button>

        <div className="hidden sm:block w-px h-5 bg-[#2E2E2E] mx-0.5 shrink-0" />

        {/* Back to Replay Start (visible once played/stepped past starting bar) */}
        {replayStartTs != null && replayTimestamp != null && replayTimestamp > replayStartTs && (
          <button
            type="button"
            data-testid="replay-restart-start-btn"
            onClick={() => void restartReplayToStart()}
            title="Rewind back to original replay start bar"
            aria-label="Back to Replay Start"
            className="hidden sm:inline-flex w-8 h-8 rounded hover:bg-[#2E2E2E] text-[#7CA8FF] hover:text-white items-center justify-center shrink-0 transition-colors"
          >
            <Rewind className="w-4 h-4" strokeWidth={1.6} />
          </button>
        )}

        {/* Step Back / Rewind (Shift+Click = -5 bars) */}
        <button
          type="button"
          data-testid="replay-step-back-btn"
          onClick={(e) => void stepReplayBackward(e.shiftKey ? 5 : 1)}
          title="Step Back 1 bar (Left Arrow · Shift+Click = -5 bars)"
          aria-label="Step Back"
          className="min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 sm:w-8 sm:h-8 rounded hover:bg-[#2E2E2E] text-[#DBDBDB] flex items-center justify-center shrink-0"
        >
          <SkipBack className="w-4 h-4" strokeWidth={1.6} />
        </button>

        {/* Play / Pause */}
        <button
          type="button"
          data-testid="replay-play-btn"
          onClick={() => setReplayPlaying(!replayPlaying)}
          title="Play / Pause (Space)"
          aria-label={replayPlaying ? 'Pause Replay' : 'Play Replay'}
          className="min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 sm:w-8 sm:h-8 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white flex items-center justify-center shrink-0"
        >
          {replayPlaying ? <Pause className="w-4 h-4" strokeWidth={1.75} /> : <Play className="w-4 h-4" strokeWidth={1.75} />}
        </button>

        {/* Step Forward */}
        <button
          type="button"
          data-testid="replay-step-forward-btn"
          onClick={() => void stepReplayForward()}
          title="Step Forward (Right Arrow)"
          aria-label="Step Forward"
          className="min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 sm:w-8 sm:h-8 rounded hover:bg-[#2E2E2E] text-[#DBDBDB] flex items-center justify-center shrink-0"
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
          className="min-h-[36px] sm:min-h-0 sm:h-8 bg-[#0F0F0F] border border-[#2E2E2E] rounded px-1.5 sm:px-2 text-[12px] text-[#DBDBDB] shrink-0"
        >
          {STEP_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        {/* Speed Selector */}
        <select
          aria-label="Replay Speed"
          value={replaySpeed}
          onChange={(e) => setReplaySpeed(Number(e.target.value))}
          className="min-h-[36px] sm:min-h-0 sm:h-8 bg-[#0F0F0F] border border-[#2E2E2E] rounded px-1.5 sm:px-2 text-[12px] text-[#DBDBDB] shrink-0"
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
          onClick={() => void jumpReplayToNextSession()}
          title="Jump to Next Trading Session (DST-aware)"
          aria-label="Next Session"
          className="hidden sm:flex items-center gap-1.5 px-2 h-8 rounded hover:bg-[#2E2E2E] text-[#DBDBDB] shrink-0"
        >
          <FastForward className="w-4 h-4" strokeWidth={1.5} />
          <span className="hidden xl:inline">Next session</span>
        </button>

        <div className="hidden sm:block w-px h-5 bg-[#2E2E2E] mx-0.5 shrink-0" />

        {/* Current Replay Timestamp OR Blind Bar Counter + Reveal */}
        {isBlindHidden ? (
          <div className="flex items-center gap-1.5 px-1.5 shrink-0">
            <span
              data-testid="replay-blind-counter"
              className="text-[12px] text-[#F7A600] tabular-nums"
            >
              bar {replayBarCount}
              {replayTimestamp != null ? ` · ${formatTimeOnlyUtc(replayTimestamp)} UTC` : ''}
            </span>
            <button
              type="button"
              data-testid="replay-reveal-btn"
              onClick={revealBlindSession}
              className="px-2 h-7 rounded bg-[#2E2E2E] hover:bg-[#3D3D3D] text-[#F7A600] text-[12px] font-medium"
            >
              Reveal
            </button>
          </div>
        ) : (
          replayTimestamp != null && (
            <span
              data-testid="replay-timestamp"
              className="hidden sm:inline px-2 text-[12px] text-[#9598A1] tabular-nums shrink-0"
            >
              {formatTimestampInTz(replayTimestamp, timezone)}
            </span>
          )
        )}

        {/* Save Run & Reset (desktop) */}
        <button
          type="button"
          data-testid="replay-reset-btn"
          onClick={handleConfirmReset}
          title="Save Run & Reset Replay Session"
          aria-label="Save Run and Reset Replay Session"
          className="hidden sm:inline-flex w-8 h-8 items-center justify-center rounded hover:bg-[#2E2E2E] text-[#DBDBDB] shrink-0"
        >
          <RotateCcw className="w-4 h-4" strokeWidth={1.5} />
        </button>

        {/* Mobile Secondary Overflow Menu Trigger */}
        <button
          type="button"
          data-testid="replay-mobile-more-btn"
          onClick={() => setMobileMenuOpen((v) => !v)}
          aria-label="More Replay Options"
          className="sm:hidden min-w-[40px] min-h-[40px] p-2 rounded hover:bg-[#2E2E2E] text-[#DBDBDB] flex items-center justify-center shrink-0"
        >
          <MoreHorizontal className="w-4 h-4" />
        </button>

        {/* Exit Replay */}
        <button
          type="button"
          onClick={toggleReplayMode}
          title="Exit Bar Replay"
          aria-label="Exit Bar Replay"
          className="min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 sm:w-8 sm:h-8 rounded hover:bg-[#2E2E2E] text-[#9598A1] hover:text-[#F2F2F2] flex items-center justify-center shrink-0"
        >
          <X className="w-4 h-4" strokeWidth={1.6} />
        </button>
      </div>
    </div>
  );
};
