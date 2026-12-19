import React from 'react';
import { Calendar } from 'lucide-react';
import { PriceScaleModeType } from '../data/types';

export type RangePreset = '1D' | '5D' | '1M' | '3M' | '6M' | 'YTD' | '1Y' | '3Y' | 'ALL';

const RANGE_PRESETS: RangePreset[] = ['1D', '5D', '1M', '3M', '6M', 'YTD', '1Y', '3Y', 'ALL'];

interface ChartBottomStripProps {
  paneId: string;
  activeRangePreset: string | null;
  clockText: string;
  priceScaleMode: PriceScaleModeType;
  autoScale: boolean;
  onQuickRange: (preset: RangePreset) => void;
  onOpenGoToDate: () => void;
  onOpenSettings: () => void;
  onTogglePercent: () => void;
  onToggleLog: () => void;
  onToggleAuto: () => void;
  onResetView: () => void;
}

export const ChartBottomStrip: React.FC<ChartBottomStripProps> = ({
  paneId,
  activeRangePreset,
  clockText,
  priceScaleMode,
  autoScale,
  onQuickRange,
  onOpenGoToDate,
  onOpenSettings,
  onTogglePercent,
  onToggleLog,
  onToggleAuto,
  onResetView,
}) => (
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

    {/* Right: Live Timezone Clock + Scale Controls (%, log, auto) */}
    <div className="flex items-center gap-0.5 shrink-0">
      <button
        type="button"
        onClick={onOpenSettings}
        title="Timezone & chart settings"
        className="hidden sm:inline-flex items-center px-2 h-7 rounded hover:bg-[#2E2E2E] text-[13px] tabular-nums text-[#DBDBDB] hover:text-[#F2F2F2] transition-colors whitespace-nowrap"
      >
        {clockText}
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
    </div>
  </div>
);
