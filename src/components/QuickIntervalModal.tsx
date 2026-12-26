import React, { useEffect, useRef } from 'react';
import { Clock } from 'lucide-react';
import { Timeframe } from '../data/types';
import { INTERVAL_DISPLAY_LABEL, parseTradingViewInterval } from '../chart/intervalParser';
import { StudioModal, StudioModalBackdrop, StudioModalHeader } from './ui/StudioModal';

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
    <StudioModalBackdrop onClose={onClose} align="center">
      <StudioModal
        size="xs"
        sheetOnMobile={false}
        ariaLabel="Change Interval"
        testId="quick-interval-modal"
      >
        <StudioModalHeader
          icon={<Clock className="w-4 h-4" strokeWidth={1.85} />}
          accent="blue"
          title="Change Interval"
          onClose={onClose}
          closeAriaLabel="Close Change Interval"
        />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (parsed) {
              onSubmit(parsed);
              onClose();
            }
          }}
          className="p-4 space-y-2.5 text-center"
        >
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
            className="studio-input !h-12 w-full px-3 text-center !text-[22px] font-semibold tracking-wide"
          />
          <div className={`text-[12px] min-h-[18px] ${parsed ? 'text-[#34D399]' : 'text-[#8E93A2]'}`}>
            {parsed
              ? `${INTERVAL_DISPLAY_LABEL[parsed]} (${parsed}) — Press Enter`
              : 'Try: 1, 5, 15, 30, 60, 4h, D, W, M'}
          </div>
        </form>
      </StudioModal>
    </StudioModalBackdrop>
  );
};
