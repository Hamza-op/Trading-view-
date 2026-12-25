import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  Layers,
  X,
} from 'lucide-react';
import { INSTRUMENTS } from '../data/instruments';
import { getDatasetTimeBounds } from '../data/realDatasetHelpers';
import { formatTimestampInTz } from '../chart/transforms';
import { buildCalendarMonthGrid, parseUtcDateAndTime } from '../chart/jumpHelpers';
import { useTradingStore } from '../store/useTradingStore';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

const QUICK_LOOKBACKS: Array<{ label: string; hoursBack: number }> = [
  { label: '-24H', hoursBack: 24 },
  { label: '-3D', hoursBack: 72 },
  { label: '-1W', hoursBack: 24 * 7 },
  { label: '-1M', hoursBack: 24 * 30 },
  { label: '-3M', hoursBack: 24 * 90 },
  { label: '-6M', hoursBack: 24 * 180 },
  { label: '-1Y', hoursBack: 24 * 365 },
  { label: '-2Y', hoursBack: 24 * 730 },
];

const SESSION_TIMES: Array<{ label: string; time: string; hint: string }> = [
  { label: '00:00', time: '00:00', hint: 'Midnight Open (UTC)' },
  { label: '07:00 LDN', time: '07:00', hint: 'London Open' },
  { label: '12:00 NY', time: '12:00', hint: 'New York Pre-Market' },
  { label: '13:30 KZ', time: '13:30', hint: 'NY Killzone / Equities Open' },
  { label: '16:00 Close', time: '16:00', hint: 'London Close' },
];

const CONTEXT_WINDOWS: Array<{ hours: number; label: string }> = [
  { hours: 24, label: '24H' },
  { hours: 48, label: '48H' },
  { hours: 168, label: '1W' },
];

function secToUtcParts(sec: number): { dateStr: string; timeStr: string; year: number; month: number } {
  const safeSec = Number.isFinite(sec) && sec > 0 ? sec : Math.floor(Date.now() / 1000);
  const d = new Date(safeSec * 1000);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth();
  const day = d.getUTCDate();
  const hh = d.getUTCHours();
  const mm = d.getUTCMinutes();
  return {
    dateStr: `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    timeStr: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
    year,
    month,
  };
}

export const GoToDateModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const panes = useTradingStore((s) => s.panes);
  const activePaneId = useTradingStore((s) => s.activePaneId);
  const customDatasets = useTradingStore((s) => s.customDatasets);
  const replayActive = useTradingStore((s) => s.replayActive);
  const replayTimestamp = useTradingStore((s) => s.replayTimestamp);
  const replayContextHours = useTradingStore((s) => s.replayContextHours);
  const timezone = useTradingStore((s) => s.chartSettings.timezone);
  const marketDataRevision = useTradingStore((s) => s.marketDataRevision);
  const startReplayAtTimestamp = useTradingStore((s) => s.startReplayAtTimestamp);
  const jumpChartToTimestamp = useTradingStore((s) => s.jumpChartToTimestamp);
  const showToast = useTradingStore((s) => s.showToast);

  void marketDataRevision;
  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];
  const fallbackBounds = useMemo(() => {
    const now = Math.floor(Date.now() / 1000);
    return { minTime: now - 365 * 86400, maxTime: now };
  }, []);
  const spec = activePane ? INSTRUMENTS[activePane.symbol] : undefined;
  const isCrypto247 = spec?.assetClass === 'Crypto';
  const rawBounds = activePane
    ? getDatasetTimeBounds(activePane.symbol, customDatasets[activePane.symbol])
    : fallbackBounds;
  const bounds =
    Number.isFinite(rawBounds.minTime) &&
    Number.isFinite(rawBounds.maxTime) &&
    rawBounds.minTime > 0 &&
    rawBounds.maxTime >= rawBounds.minTime
      ? rawBounds
      : fallbackBounds;

  const initialSec = useMemo(() => {
    if (replayActive && replayTimestamp != null && Number.isFinite(replayTimestamp)) {
      return Math.max(bounds.minTime, Math.min(bounds.maxTime, replayTimestamp));
    }
    // Default to 24 hours ago so pressing Go immediately opens a clean historical view
    return Math.max(bounds.minTime, bounds.maxTime - 86400);
  }, [replayActive, replayTimestamp, bounds.minTime, bounds.maxTime]);

  const initialParts = useMemo(() => secToUtcParts(initialSec), [initialSec]);

  const [mode, setMode] = useState<'scroll' | 'replay'>(replayActive ? 'replay' : 'scroll');
  const [selectedDate, setSelectedDate] = useState<string>(initialParts.dateStr);
  const [selectedTime, setSelectedTime] = useState<string>(initialParts.timeStr);
  const [viewYear, setViewYear] = useState<number>(initialParts.year);
  const [viewMonth, setViewMonth] = useState<number>(initialParts.month);
  const [contextHours, setContextHours] = useState<number>(replayContextHours || 24);
  const [jumping, setJumping] = useState(false);

  // Sync month view when user types a valid date manually
  useEffect(() => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(selectedDate);
    if (m) {
      const y = Number(m[1]);
      const mo = Number(m[2]) - 1;
      if (y >= 1970 && y <= 2100 && mo >= 0 && mo <= 11) {
        setViewYear(y);
        setViewMonth(mo);
      }
    }
  }, [selectedDate]);

  const minDate = useMemo(() => new Date(bounds.minTime * 1000), [bounds.minTime]);
  const maxDate = useMemo(() => new Date(bounds.maxTime * 1000), [bounds.maxTime]);
  const minYear = minDate.getUTCFullYear();
  const maxYear = maxDate.getUTCFullYear();
  const yearOptions = useMemo(() => {
    const lo = Math.min(minYear, viewYear);
    const hi = Math.max(maxYear, viewYear);
    const out: number[] = [];
    for (let y = lo; y <= hi; y++) out.push(y);
    return out;
  }, [minYear, maxYear, viewYear]);

  const cells = useMemo(() => buildCalendarMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);
  const todayStr = useMemo(() => secToUtcParts(Math.floor(Date.now() / 1000)).dateStr, []);

  const parsedTargetSec = useMemo(
    () => parseUtcDateAndTime(selectedDate, selectedTime),
    [selectedDate, selectedTime]
  );

  const clampedTargetSec = useMemo(() => {
    if (parsedTargetSec == null) return null;
    return Math.max(bounds.minTime, Math.min(bounds.maxTime, parsedTargetSec));
  }, [parsedTargetSec, bounds.minTime, bounds.maxTime]);

  const shiftMonth = (delta: number) => {
    const d = new Date(Date.UTC(viewYear, viewMonth + delta, 1));
    setViewYear(d.getUTCFullYear());
    setViewMonth(d.getUTCMonth());
  };

  const applyQuickLookback = (hoursBack: number) => {
    const target = Math.max(bounds.minTime, bounds.maxTime - hoursBack * 3600);
    const parts = secToUtcParts(target);
    setSelectedDate(parts.dateStr);
    setSelectedTime(parts.timeStr);
    setViewYear(parts.year);
    setViewMonth(parts.month);
  };

  const handleGo = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (clampedTargetSec == null || jumping) return;
    setJumping(true);
    try {
      if (mode === 'scroll') {
        jumpChartToTimestamp(clampedTargetSec);
      } else {
        await startReplayAtTimestamp(clampedTargetSec, { contextHours });
      }
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to jump to date', 'error');
    } finally {
      setJumping(false);
    }
  };

  if (!activePane || !spec) return null;

  const minDateStr = secToUtcParts(bounds.minTime).dateStr;
  const maxDateStr = secToUtcParts(bounds.maxTime).dateStr;

  return (
    <form
      role="dialog"
      aria-label="Go to Date"
      data-testid="go-to-date-modal"
      onSubmit={(e) => void handleGo(e)}
      className="w-full max-w-[440px] bg-[#1E1E1E] border border-[#2E2E2E] rounded-md shadow-2xl overflow-hidden text-xs"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[#2E2E2E]">
        <div className="flex items-center gap-2 min-w-0">
          <CalendarIcon className="w-4 h-4 text-[#2962FF] shrink-0" />
          <h2 className="text-sm font-semibold text-[#F2F2F2] whitespace-nowrap">Go to Date</h2>
          <span className="px-1.5 py-0.5 rounded bg-[#0F0F0F] border border-[#2E2E2E] text-[10px] font-mono text-[#9598A1] truncate">
            {spec.ticker} · {activePane.timeframe}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Go to Date"
          className="p-1 rounded text-[#9598A1] hover:text-[#DBDBDB] hover:bg-[#2E2E2E] transition-colors shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-3.5 space-y-3 max-h-[82dvh] overflow-y-auto">
        {/* Mode Toggle: Scroll to Date vs Replay from Date */}
        <div
          className="grid grid-cols-2 gap-1 p-1 rounded-md bg-[#0F0F0F] border border-[#2E2E2E]"
          role="tablist"
          aria-label="Go to Date mode"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'scroll'}
            data-testid="go-to-date-mode-scroll"
            onClick={() => setMode('scroll')}
            className={`py-1.5 rounded text-[11px] font-semibold transition-colors ${
              mode === 'scroll'
                ? 'bg-[#2962FF] text-white shadow-sm'
                : 'text-[#9598A1] hover:text-[#DBDBDB]'
            }`}
          >
            Go to Date
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'replay'}
            data-testid="go-to-date-mode-replay"
            onClick={() => setMode('replay')}
            className={`py-1.5 rounded text-[11px] font-semibold transition-colors ${
              mode === 'replay'
                ? 'bg-[#2962FF] text-white shadow-sm'
                : 'text-[#9598A1] hover:text-[#DBDBDB]'
            }`}
          >
            Replay from Date
          </button>
        </div>

        {/* Quick Relative Lookback Chips */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10px] text-[#9598A1]">
            <span className="uppercase tracking-wider font-semibold">Quick Jump</span>
            <span className="font-mono text-[#9598A1]">
              {minDateStr} → {maxDateStr}
            </span>
          </div>
          <div className="grid grid-cols-4 sm:grid-cols-8 gap-1">
            {QUICK_LOOKBACKS.map((q) => (
              <button
                key={q.label}
                type="button"
                onClick={() => applyQuickLookback(q.hoursBack)}
                className="py-1 rounded bg-[#0F0F0F] hover:bg-[#2962FF] border border-[#2E2E2E] hover:border-[#2962FF] text-[10px] font-mono font-semibold text-[#DBDBDB] hover:text-white transition-colors"
              >
                {q.label}
              </button>
            ))}
          </div>
        </div>

        {/* Interactive Monthly Calendar */}
        <div className="bg-[#0F0F0F] border border-[#2E2E2E] rounded-md p-2.5 space-y-2">
          {/* Month / Year Navigation */}
          <div className="flex items-center justify-between gap-1.5">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              aria-label="Previous Month"
              className="w-7 h-7 rounded hover:bg-[#2E2E2E] flex items-center justify-center text-[#DBDBDB] transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-1.5">
              <select
                aria-label="Select Month"
                value={viewMonth}
                onChange={(e) => setViewMonth(Number(e.target.value))}
                className="bg-[#1E1E1E] border border-[#2E2E2E] rounded px-2 py-1 text-xs font-medium text-[#F2F2F2] focus:outline-none focus:border-[#2962FF]"
              >
                {MONTH_NAMES.map((name, idx) => (
                  <option key={name} value={idx}>
                    {name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Select Year"
                value={viewYear}
                onChange={(e) => setViewYear(Number(e.target.value))}
                className="bg-[#1E1E1E] border border-[#2E2E2E] rounded px-2 py-1 text-xs font-mono font-medium text-[#F2F2F2] focus:outline-none focus:border-[#2962FF]"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => shiftMonth(1)}
              aria-label="Next Month"
              className="w-7 h-7 rounded hover:bg-[#2E2E2E] flex items-center justify-center text-[#DBDBDB] transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Weekday Header */}
          <div className="grid grid-cols-7 gap-0.5 text-center">
            {WEEKDAYS.map((wd, idx) => (
              <div
                key={wd}
                className={`text-[10px] font-semibold py-0.5 ${
                  !isCrypto247 && (idx === 0 || idx === 6) ? 'text-[#848794]' : 'text-[#9598A1]'
                }`}
              >
                {wd}
              </div>
            ))}
          </div>

          {/* 42-Day Grid */}
          <div className="grid grid-cols-7 gap-0.5">
            {cells.map((cell) => {
              const outOfRange = cell.dayEndUtc < bounds.minTime || cell.dayStartUtc > bounds.maxTime;
              const isSelected = cell.dateStr === selectedDate;
              const isToday = cell.dateStr === todayStr;
              const weekendClosed = !isCrypto247 && cell.isWeekend;

              return (
                <button
                  key={cell.dateStr}
                  type="button"
                  disabled={outOfRange}
                  onClick={() => {
                    setSelectedDate(cell.dateStr);
                    if (!cell.inMonth) {
                      setViewYear(cell.year);
                      setViewMonth(cell.month);
                    }
                  }}
                  title={
                    outOfRange
                      ? 'Outside available historical data range'
                      : weekendClosed
                      ? `${cell.dateStr} (Weekend — snaps to next market session)`
                      : cell.dateStr
                  }
                  className={`h-8 rounded text-[11px] font-mono transition-colors flex items-center justify-center ${
                    isSelected
                      ? 'bg-[#2962FF] text-white font-semibold shadow-sm'
                      : outOfRange
                      ? 'text-[#3D3D3D] cursor-not-allowed'
                      : !cell.inMonth
                      ? 'text-[#848794] hover:bg-[#2E2E2E]/60 hover:text-[#9598A1]'
                      : weekendClosed
                      ? 'text-[#6A6E7A] hover:bg-[#2E2E2E]/70'
                      : 'text-[#DBDBDB] hover:bg-[#2E2E2E] hover:text-white'
                  } ${isToday && !isSelected ? 'ring-1 ring-[#2962FF]/70' : ''}`}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>
        </div>

        {/* Exact Date & Time Inputs + Session Quick-Pickers */}
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[#9598A1]">
              Date (UTC)
            </span>
            <input
              type="date"
              aria-label="Target UTC Date"
              min={minDateStr}
              max={maxDateStr}
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2.5 py-1.5 text-xs font-mono text-[#F2F2F2] focus:outline-none focus:border-[#2962FF]"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[#9598A1] flex items-center gap-1">
              <Clock className="w-3 h-3" />
              <span>Time (UTC)</span>
            </span>
            <input
              type="time"
              aria-label="Target UTC Time"
              value={selectedTime}
              onChange={(e) => setSelectedTime(e.target.value)}
              className="w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2.5 py-1.5 text-xs font-mono text-[#F2F2F2] focus:outline-none focus:border-[#2962FF]"
            />
          </label>
        </div>

        {/* One-Click Session Open Times */}
        <div className="flex flex-wrap items-center gap-1">
          {SESSION_TIMES.map((s) => {
            const active = selectedTime === s.time;
            return (
              <button
                key={s.time}
                type="button"
                title={s.hint}
                onClick={() => setSelectedTime(s.time)}
                className={`px-2 py-1 rounded text-[10px] font-mono border transition-colors ${
                  active
                    ? 'bg-[#2962FF]/20 border-[#2962FF] text-[#F2F2F2] font-semibold'
                    : 'bg-[#0F0F0F] border-[#2E2E2E] text-[#9598A1] hover:text-[#DBDBDB] hover:border-[#9598A1]'
                }`}
              >
                {s.label}
              </button>
            );
          })}
        </div>

        {/* Clean Back-Data Window Selector (Default 24H) — shown in Replay mode */}
        {mode === 'replay' && (
          <div className="flex items-center justify-between gap-2 bg-[#0F0F0F] border border-[#2E2E2E] rounded-md px-3 py-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <Layers className="w-3.5 h-3.5 text-[#089981] shrink-0" />
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-[#DBDBDB]">Clean Chart Context</div>
                <div className="text-[10px] text-[#9598A1] truncate">
                  Shows {contextHours}h candles + full indicator warmup
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {CONTEXT_WINDOWS.map((w) => (
                <button
                  key={w.hours}
                  type="button"
                  onClick={() => setContextHours(w.hours)}
                  className={`px-2 py-1 rounded text-[10px] font-mono font-semibold transition-colors ${
                    contextHours === w.hours
                      ? 'bg-[#2962FF] text-white'
                      : 'bg-[#1E1E1E] text-[#9598A1] hover:text-[#DBDBDB]'
                  }`}
                >
                  {w.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-t border-[#2E2E2E] bg-[#191D27]">
        <div className="text-[10px] font-mono text-[#9598A1] truncate">
          {clampedTargetSec != null ? formatTimestampInTz(clampedTargetSec, timezone) : 'Enter a valid date'}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded bg-[#2E2E2E] hover:bg-[#3D3D3D] text-[#DBDBDB] font-medium text-xs transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            data-testid="go-to-date-submit"
            disabled={clampedTargetSec == null || jumping}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] disabled:opacity-50 text-white font-semibold text-xs transition-colors"
          >
            <span>{jumping ? 'Opening…' : mode === 'replay' ? 'Start Replay' : 'Go'}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </form>
  );
};
