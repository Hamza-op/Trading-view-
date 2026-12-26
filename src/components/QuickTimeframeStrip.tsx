import React from 'react';
import { Timeframe } from '../data/types';
import { TIMEFRAMES } from '../data/instruments';
import { prefetchChartWindow } from '../data/marketClient';
import { useTradingStore } from '../store/useTradingStore';

const TF_SHORT_LABEL: Record<Timeframe, string> = {
  '1m': '1m',
  '3m': '3m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1H': '1h',
  '4H': '4h',
  '1D': 'D',
  '1W': 'W',
  '1M': 'M',
};

/**
 * Compact 1-tap timeframe strip shown on viewports narrower than `xl` (mobile, tablet,
 * and mobile "Desktop site" ~980px) where the TopToolbar hides inline favorite TF buttons.
 * Sits inside `<main>` right above the chart grid so fixed sidebars never shift.
 */
export const QuickTimeframeStrip: React.FC = () => {
  const panes = useTradingStore((s) => s.panes);
  const activePaneId = useTradingStore((s) => s.activePaneId);
  const replayActive = useTradingStore((s) => s.replayActive);
  const setPaneTimeframe = useTradingStore((s) => s.setPaneTimeframe);

  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];
  if (!activePane) return null;

  return (
    <div
      data-testid="quick-tf-strip"
      role="toolbar"
      aria-label="Quick timeframe selector"
      className="xl:hidden h-[30px] shrink-0 bg-[#0F0F0F] border-b border-[#2E2E2E]/80 px-1.5 flex items-center gap-1 overflow-x-auto no-scrollbar select-none z-[12]"
    >
      {TIMEFRAMES.map((tf) => {
        const isSelected = activePane.timeframe === tf;
        return (
          <button
            key={tf}
            type="button"
            data-testid={`quick-tf-${tf}`}
            aria-pressed={isSelected}
            onPointerEnter={() => {
              if (!replayActive && !isSelected) {
                prefetchChartWindow(activePane.symbol, tf);
              }
            }}
            onFocus={() => {
              if (!replayActive && !isSelected) {
                prefetchChartWindow(activePane.symbol, tf);
              }
            }}
            onClick={() => setPaneTimeframe(activePane.id, tf)}
            className={`px-2 h-[22px] rounded text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-all active:scale-95 ${
              isSelected
                ? 'bg-[#2962FF]/20 text-[#6EA0FF] border border-[#2962FF]/50 shadow-[0_0_10px_rgba(41,98,255,0.22)]'
                : 'text-[#9598A1] border border-transparent hover:text-[#F2F2F2] hover:bg-[#1E1E1E]'
            }`}
          >
            {TF_SHORT_LABEL[tf]}
          </button>
        );
      })}
    </div>
  );
};
