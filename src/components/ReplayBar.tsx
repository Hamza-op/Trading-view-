import React, { useEffect, useState } from 'react';
import {
  Calendar,
  FastForward,
  Pause,
  Play,
  RotateCcw,
  Scissors,
  Shuffle,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react';
import { formatTimestampInTz } from '../chart/transforms';
import { getDatasetTimeBounds } from '../data/historicalGenerator';
import { useTradingStore } from '../store/useTradingStore';

const SPEEDS = [0.5, 1, 2, 5, 10, 25];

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

export const ReplayBar: React.FC = () => {
  const replayActive = useTradingStore((s) => s.replayActive);
  const replayPickingBar = useTradingStore((s) => s.replayPickingBar);
  const replayPlaying = useTradingStore((s) => s.replayPlaying);
  const replaySpeed = useTradingStore((s) => s.replaySpeed);
  const replayTimestamp = useTradingStore((s) => s.replayTimestamp);
  const timezone = useTradingStore((s) => s.chartSettings.timezone);
  const bottomDrawerOpen = useTradingStore((s) => s.bottomDrawerOpen);
  const bottomDrawerHeight = useTradingStore((s) => s.bottomDrawerHeight);
  const panes = useTradingStore((s) => s.panes);
  const activePaneId = useTradingStore((s) => s.activePaneId);
  const customDatasets = useTradingStore((s) => s.customDatasets);
  const marketDataRevision = useTradingStore((s) => s.marketDataRevision);
  const showDatePicker = useTradingStore((s) => s.replayDatePickerOpen);

  const setShowDatePicker = useTradingStore((s) => s.setReplayDatePickerOpen);
  const setReplayPickingBar = useTradingStore((s) => s.setReplayPickingBar);
  const setReplayPlaying = useTradingStore((s) => s.setReplayPlaying);
  const setReplaySpeed = useTradingStore((s) => s.setReplaySpeed);
  const stepReplayForward = useTradingStore((s) => s.stepReplayForward);
  const stepReplayBackward = useTradingStore((s) => s.stepReplayBackward);
  const jumpReplayToNextSession = useTradingStore((s) => s.jumpReplayToNextSession);
  const jumpReplayToRandomDate = useTradingStore((s) => s.jumpReplayToRandomDate);
  const startReplayAtTimestamp = useTradingStore((s) => s.startReplayAtTimestamp);
  const resetReplaySession = useTradingStore((s) => s.resetReplaySession);
  const toggleReplayMode = useTradingStore((s) => s.toggleReplayMode);

  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];
  void marketDataRevision;
  const bounds = getDatasetTimeBounds(activePane.symbol, customDatasets[activePane.symbol]);

  const [dateInput, setDateInput] = useState(() => toUtcDatetimeLocal(bounds.maxTime - 86400));

  // Keep date input synced when opening picker
  useEffect(() => {
    if (showDatePicker && replayTimestamp != null) {
      setDateInput(toUtcDatetimeLocal(replayTimestamp));
    }
  }, [showDatePicker, replayTimestamp]);

  // Playback interval engine
  useEffect(() => {
    if (!replayActive || !replayPlaying) return;
    const ms = Math.max(40, Math.round(1000 / replaySpeed));
    const timer = setInterval(() => {
      stepReplayForward();
    }, ms);
    return () => clearInterval(timer);
  }, [replayActive, replayPlaying, replaySpeed, stepReplayForward]);

  if (!replayActive) return null;

  const handleJumpDate = (e: React.FormEvent) => {
    e.preventDefault();
    const ms = Date.parse(dateInput + 'Z');
    if (!Number.isNaN(ms)) {
      startReplayAtTimestamp(Math.floor(ms / 1000));
      setShowDatePicker(false);
    }
  };

  const handleQuickJump = (daysBack: number) => {
    const target = Math.max(bounds.minTime, bounds.maxTime - daysBack * 86400);
    startReplayAtTimestamp(target);
    setDateInput(toUtcDatetimeLocal(target));
    setShowDatePicker(false);
  };

  const bottomOffset = bottomDrawerOpen ? bottomDrawerHeight + 104 : 104;

  return (
    <div
      data-testid="replay-bar"
      style={{ bottom: bottomOffset }}
      className="fixed left-1/2 -translate-x-1/2 z-30 select-none max-w-[96vw]"
    >
      {showDatePicker && (
        <form
          data-testid="replay-date-picker"
          onSubmit={handleJumpDate}
          className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 sm:left-0 sm:translate-x-0 w-[290px] max-w-[92vw] bg-[#1E222D] border border-[#2A2E39] rounded-md shadow-2xl p-2.5 flex flex-col gap-2 z-50 text-xs"
        >
          <div className="flex items-center justify-between text-[10px] text-[#787B86] font-medium">
            <span>Jump to UTC Date (3Y History)</span>
            <span className="font-mono text-[#D1D4DC]">
              {toUtcDatetimeLocal(bounds.minTime).slice(0, 10)} → {toUtcDatetimeLocal(bounds.maxTime).slice(0, 10)}
            </span>
          </div>
          <div className="grid grid-cols-7 gap-1">
            {LOOKBACK_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => handleQuickJump(preset.daysBack)}
                className="py-1 rounded bg-[#131722] hover:bg-[#2962FF] border border-[#2A2E39] hover:border-[#2962FF] text-[10px] font-mono font-medium text-[#D1D4DC] hover:text-white transition-colors"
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
              className="flex-1 bg-[#131722] border border-[#2A2E39] rounded px-2 py-1 text-xs font-mono text-[#D1D4DC]"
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

      <div className="flex flex-nowrap items-center gap-1 bg-[#1E222D] border border-[#2962FF]/60 rounded-md shadow-2xl px-2 py-1.5 text-xs overflow-x-auto no-scrollbar whitespace-nowrap">
        {/* Pick Bar Scissor */}
        <button
          type="button"
          onClick={() => setReplayPickingBar(!replayPickingBar)}
          title="Click any candle on chart to start replay"
          className={`flex items-center gap-1 px-2 py-1 rounded font-medium transition-colors shrink-0 ${
            replayPickingBar ? 'bg-[#2962FF] text-white' : 'hover:bg-[#2A2E39] text-[#D1D4DC]'
          }`}
        >
          <Scissors className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Select Bar</span>
        </button>

        {/* Jump to Date Picker (Up to 3 Years History) */}
        <button
          type="button"
          onClick={() => setShowDatePicker(!showDatePicker)}
          title="Jump to Date (Up to 3 Years Back)"
          className={`flex items-center gap-1 px-2 py-1 rounded transition-colors shrink-0 ${
            showDatePicker ? 'bg-[#2962FF] text-white' : 'hover:bg-[#2A2E39] text-[#D1D4DC]'
          }`}
        >
          <Calendar className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Date</span>
        </button>

      {/* Random Blind Backtest Date */}
      <button
        type="button"
        onClick={jumpReplayToRandomDate}
        title="Jump to Random Date (Blind Backtest)"
        aria-label="Random Date"
        className="p-1.5 rounded hover:bg-[#2A2E39] text-[#D1D4DC]"
      >
        <Shuffle className="w-3.5 h-3.5" />
      </button>

      <div className="w-px h-5 bg-[#2A2E39] mx-0.5" />

      {/* Step Backward */}
      <button
        type="button"
        onClick={stepReplayBackward}
        title="Step Backward 1 Bar (Left Arrow)"
        aria-label="Step Backward"
        className="p-1.5 rounded hover:bg-[#2A2E39] text-[#D1D4DC]"
      >
        <SkipBack className="w-4 h-4" />
      </button>

      {/* Play / Pause */}
      <button
        type="button"
        onClick={() => setReplayPlaying(!replayPlaying)}
        title="Play / Pause (Space)"
        aria-label={replayPlaying ? 'Pause Replay' : 'Play Replay'}
        className="p-1.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white"
      >
        {replayPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
      </button>

      {/* Step Forward */}
      <button
        type="button"
        onClick={stepReplayForward}
        title="Step Forward 1 Bar (Right Arrow)"
        aria-label="Step Forward"
        className="p-1.5 rounded hover:bg-[#2A2E39] text-[#D1D4DC]"
      >
        <SkipForward className="w-4 h-4" />
      </button>

      {/* Next Session */}
      <button
        type="button"
        onClick={jumpReplayToNextSession}
        title="Jump to Next Trading Session"
        aria-label="Next Session"
        className="flex items-center gap-1 px-2 py-1 rounded hover:bg-[#2A2E39] text-[#D1D4DC]"
      >
        <FastForward className="w-3.5 h-3.5" />
        <span className="hidden lg:inline">Next Session</span>
      </button>

      <div className="w-px h-5 bg-[#2A2E39] mx-0.5" />

      {/* Speed Selector */}
      <select
        aria-label="Replay Speed"
        value={replaySpeed}
        onChange={(e) => setReplaySpeed(Number(e.target.value))}
        className="bg-[#131722] border border-[#2A2E39] rounded px-1.5 py-1 text-[11px] font-mono text-[#D1D4DC]"
      >
        {SPEEDS.map((sp) => (
          <option key={sp} value={sp}>
            {sp}x
          </option>
        ))}
      </select>

      {/* Current Replay Timestamp */}
      {replayTimestamp != null && (
        <span
          data-testid="replay-timestamp"
          className="hidden sm:inline px-2 text-[11px] font-mono text-[#FBC02D] tabular-nums"
        >
          {formatTimestampInTz(replayTimestamp, timezone)}
        </span>
      )}

      {/* Reset Session */}
      <button
        type="button"
        onClick={resetReplaySession}
        title="Reset Replay Session & Account"
        aria-label="Reset Replay Session"
        className="p-1.5 rounded hover:bg-[#2A2E39] text-[#D1D4DC]"
      >
        <RotateCcw className="w-3.5 h-3.5" />
      </button>

      {/* Exit Replay */}
      <button
        type="button"
        onClick={toggleReplayMode}
        title="Exit Bar Replay"
        aria-label="Exit Bar Replay"
        className="p-1.5 rounded hover:bg-[#2A2E39] text-[#EF5350]"
      >
        <X className="w-4 h-4" />
      </button>
      </div>
    </div>
  );
};
