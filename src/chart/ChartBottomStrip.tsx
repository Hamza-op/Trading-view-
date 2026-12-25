import React, { useEffect, useState } from 'react';
import { Calendar, Maximize2, Minimize2, RotateCcw } from 'lucide-react';
import { PriceScaleModeType } from '../data/types';
import { SessionStatus } from './sessionClock';

export type RangePreset = '1D' | '5D' | '1M' | '3M' | '6M' | 'YTD' | '1Y' | '3Y' | 'ALL';

const RANGE_PRESETS: RangePreset[] = ['1D', '5D', '1M', '3M', '6M', 'YTD', '1Y', '3Y', 'ALL'];

function formatBottomClock(tz: string): string {
  try {
    const now = new Date();
    const timeStr = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(now);
    const shortTz = tz === 'UTC' ? 'UTC' : tz.split('/').pop()?.replace('_', ' ') ?? tz;
    return `${timeStr} (${shortTz})`;
  } catch {
    return `${new Date().toISOString().slice(11, 19)} (UTC)`;
  }
}

interface ChartBottomStripProps {
  paneId: string;
  activeRangePreset: string | null;
  clockText?: string;
  timezone?: string;
  sessionStatus?: SessionStatus;
  sessionsOverlayActive?: boolean;
  priceScaleMode: PriceScaleModeType;
  autoScale: boolean;
  showMaximizeBtn?: boolean;
  isMaximized?: boolean;
  onQuickRange: (preset: RangePreset) => void;
  onOpenGoToDate: () => void;
  onOpenSettings: () => void;
  onToggleSessions?: () => void;
  onTogglePercent: () => void;
  onToggleLog: () => void;
  onToggleAuto: () => void;
  onResetView: () => void;
  onToggleMaximize?: () => void;
}

export const ChartBottomStrip: React.FC<ChartBottomStripProps> = ({
  paneId,
  activeRangePreset,
  clockText,
  timezone,
  sessionStatus,
  sessionsOverlayActive = false,
  priceScaleMode,
  autoScale,
  showMaximizeBtn = false,
  isMaximized = false,
  onQuickRange,
  onOpenGoToDate,
  onOpenSettings,
  onToggleSessions,
  onTogglePercent,
  onToggleLog,
  onToggleAuto,
  onResetView,
  onToggleMaximize,
}) => {
  const [liveClock, setLiveClock] = useState<string>(() =>
    clockText != null ? clockText : formatBottomClock(timezone || 'UTC')
  );

  useEffect(() => {
    if (clockText != null) return;
    const tz = timezone || 'UTC';
    setLiveClock(formatBottomClock(tz));
    const id = window.setInterval(() => {
      setLiveClock(formatBottomClock(tz));
    }, 1000);
    return () => window.clearInterval(id);
  }, [clockText, timezone]);

  const displayedClock = clockText ?? liveClock;

  return (
  <div className="h-[38px] shrink-0 bg-[#0F0F0F] border-t border-[#2E2E2E] flex items-center justify-between px-2 sm:px-3 gap-2 select-none z-[8]">
    {/* Left: Quick Date Ranges + Go-to-Date Calendar */}
    <div className="flex items-center gap-0.5 min-w-0 flex-1 overflow-x-auto no-scrollbar">
      {RANGE_PRESETS.map((preset) => (
        <button
          key={preset}
          type="button"
          onClick={() => onQuickRange(preset)}
          className={`px-2 h-7 rounded text-[13px] whitespace-nowrap transition-colors ${
            activeRangePreset === preset
              ? 'text-[#2962FF]'
              : 'text-[#DBDBDB] hover:bg-[#2E2E2E] hover:text-[#F2F2F2]'
          } ${preset === 'YTD' || preset === '6M' ? 'hidden sm:inline-flex items-center' : 'inline-flex items-center'}`}
        >
          {preset === 'ALL' ? 'All' : preset}
        </button>
      ))}

      <div className="w-px h-4 bg-[#2E2E2E] mx-1 shrink-0" />

      <button
        type="button"
        data-testid={`goto-date-btn-${paneId}`}
        onClick={onOpenGoToDate}
        title="Go to... (Alt+G)"
        aria-label="Go to Date"
        className="w-7 h-7 rounded hover:bg-[#2E2E2E] text-[#DBDBDB] hover:text-[#F2F2F2] flex items-center justify-center shrink-0 transition-colors"
      >
        <Calendar className="w-4 h-4" strokeWidth={1.5} />
      </button>
    </div>

    {/* Right: Live Session Pill + Timezone Clock + Scale Controls (%, log, auto) + Reset/Maximize */}
    <div className="flex items-center gap-0.5 shrink-0">
      {sessionStatus && (
        <button
          type="button"
          data-testid={`session-status-pill-${paneId}`}
          onClick={onToggleSessions}
          title={`${sessionStatus.session} session (${sessionStatus.remainingText} left) — click to toggle Sessions overlay`}
          className={`hidden md:inline-flex items-center gap-1.5 px-2 h-6 mr-1 rounded-full border text-[11px] font-medium tabular-nums transition-colors whitespace-nowrap ${
            sessionsOverlayActive
              ? 'bg-[#2962FF]/15 border-[#2962FF]/50 text-[#F2F2F2]'
              : 'bg-[#1E1E1E] border-[#2E2E2E] text-[#DBDBDB] hover:bg-[#2E2E2E]'
          }`}
        >
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{ backgroundColor: sessionStatus.color }}
          />
          <span>{sessionStatus.shortLabel}</span>
          <span className="text-[#9598A1]">{sessionStatus.remainingText}</span>
        </button>
      )}

      <button
        type="button"
        onClick={onOpenSettings}
        title="Timezone & chart settings"
        className="hidden sm:inline-flex items-center px-2 h-7 rounded hover:bg-[#2E2E2E] text-[13px] tabular-nums text-[#DBDBDB] hover:text-[#F2F2F2] transition-colors whitespace-nowrap"
      >
        {displayedClock}
      </button>

      <div className="hidden sm:block w-px h-4 bg-[#2E2E2E] mx-1 shrink-0" />

      <button
        type="button"
        onClick={onTogglePercent}
        title="Percentage price scale"
        className={`px-1.5 h-7 text-[13px] rounded transition-colors ${
          priceScaleMode === 'percentage'
            ? 'text-[#2962FF]'
            : 'text-[#DBDBDB] hover:bg-[#2E2E2E] hover:text-[#F2F2F2]'
        }`}
      >
        %
      </button>
      <button
        type="button"
        onClick={onToggleLog}
        title="Logarithmic price scale"
        className={`px-1.5 h-7 text-[13px] rounded transition-colors ${
          priceScaleMode === 'logarithmic'
            ? 'text-[#2962FF]'
            : 'text-[#DBDBDB] hover:bg-[#2E2E2E] hover:text-[#F2F2F2]'
        }`}
      >
        log
      </button>
      <button
        type="button"
        onClick={onToggleAuto}
        onDoubleClick={onResetView}
        title="Auto fits data to screen (Double-click to reset)"
        className={`px-1.5 h-7 text-[13px] rounded transition-colors ${
          autoScale
            ? 'text-[#2962FF]'
            : 'text-[#DBDBDB] hover:bg-[#2E2E2E] hover:text-[#F2F2F2]'
        }`}
      >
        auto
      </button>

      <button
        type="button"
        onClick={onResetView}
        title="Reset chart view (Shift+R)"
        aria-label="Reset Chart View"
        className="hidden sm:inline-flex w-7 h-7 rounded hover:bg-[#2E2E2E] text-[#9598A1] hover:text-[#F2F2F2] items-center justify-center shrink-0 transition-colors"
      >
        <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.6} />
      </button>

      {showMaximizeBtn && onToggleMaximize && (
        <button
          type="button"
          data-testid={`maximize-pane-btn-${paneId}`}
          onClick={onToggleMaximize}
          title={isMaximized ? 'Restore split layout (Shift+F)' : 'Maximize this pane (Shift+F)'}
          aria-label={isMaximized ? 'Restore Pane' : 'Maximize Pane'}
          className={`w-7 h-7 rounded hover:bg-[#2E2E2E] flex items-center justify-center shrink-0 transition-colors ${
            isMaximized ? 'text-[#2962FF]' : 'text-[#9598A1] hover:text-[#F2F2F2]'
          }`}
        >
          {isMaximized ? (
            <Minimize2 className="w-3.5 h-3.5" strokeWidth={1.6} />
          ) : (
            <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.6} />
          )}
        </button>
      )}
    </div>
  </div>
  );
};
