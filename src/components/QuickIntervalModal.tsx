import React, { useEffect, useRef } from 'react';
import { Clock } from 'lucide-react';
import { Timeframe } from '../data/types';
import { INTERVAL_DISPLAY_LABEL, parseTradingViewInterval } from '../chart/intervalParser';

interface QuickIntervalModalProps {
  value: string;
  onChange: (next: string) => void;
  onSubmit: (tf: Timeframe) => void;
  onClose: () => void;
}

export const QuickIntervalModal: React.FC<QuickIntervalModalProps> = ({
  value,
  onChange,
  onSubmit,
  onClose,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const parsed = parseTradingViewInterval(value);

  useEffect(() => {
    inputRef.current?.focus();
    const len = value.length;
    inputRef.current?.setSelectionRange(len, len);
  }, []);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Change Interval"
      data-testid="quick-interval-modal"
      className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (parsed) {
            onSubmit(parsed);
            onClose();
          }
        }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[280px] bg-[#1E1E1E] border border-[#363A45] rounded-lg shadow-2xl p-4 space-y-2.5 text-center"
      >
        <div className="flex items-center justify-center gap-1.5 text-xs font-medium text-[#9598A1]">
          <Clock className="w-3.5 h-3.5 text-[#2962FF]" />
          <span>Change Interval</span>
        </div>
        <input
          ref={inputRef}
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              onClose();
            }
          }}
          placeholder="15, 60, 4h, D, W, M"
          className="w-full bg-[#0F0F0F] border border-[#2962FF] rounded px-3 py-2 text-center text-2xl font-semibold text-[#F2F2F2] tracking-wide focus:outline-none"
        />
        <div className={`text-xs min-h-[18px] ${parsed ? 'text-[#089981]' : 'text-[#787B86]'}`}>
          {parsed
            ? `${INTERVAL_DISPLAY_LABEL[parsed]} (${parsed}) — Press Enter`
            : 'Try: 1, 5, 15, 30, 60, 4h, D, W, M'}
        </div>
      </form>
    </div>
  );
};
