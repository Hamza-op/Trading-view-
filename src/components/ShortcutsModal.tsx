import React from 'react';
import { Keyboard, X } from 'lucide-react';
import { useTradingStore } from '../store/useTradingStore';

const SHORTCUT_GROUPS = [
  {
    title: 'Bar Replay & Navigation',
    items: [
      { keys: ['Space'], desc: 'Play / Pause Bar Replay' },
      { keys: ['→'], desc: 'Step Forward by selected step size' },
      { keys: ['Alt', 'G'], desc: 'Open Go to Date picker' },
      { keys: ['Ctrl / ⌘', 'K'], desc: 'Open Symbol Search' },
      { keys: ['Shift', 'Wheel'], desc: 'Horizontal scroll chart' },
      { keys: ['?'], desc: 'Show Keyboard Shortcuts' },
    ],
  },
  {
    title: 'Paper Trading',
    items: [
      { keys: ['Shift', 'B'], desc: 'Quick Buy Market order' },
      { keys: ['Shift', 'S'], desc: 'Quick Sell Market order' },
      { keys: ['Shift', 'O'], desc: 'Toggle Order Ticket panel' },
    ],
  },
  {
    title: 'Drawing Tools',
    items: [
      { keys: ['Alt', 'T'], desc: 'Trend Line' },
      { keys: ['Alt', 'H'], desc: 'Horizontal Line' },
      { keys: ['Alt', 'V'], desc: 'Vertical Line' },
      { keys: ['Alt', 'F'], desc: 'Fib Retracement' },
      { keys: ['Alt', 'R'], desc: 'Rectangle' },
      { keys: ['Ctrl / ⌘', 'Z'], desc: 'Undo drawing' },
      { keys: ['Ctrl / ⌘', 'Y'], desc: 'Redo drawing' },
      { keys: ['Del'], desc: 'Delete selected drawing' },
      { keys: ['Esc'], desc: 'Return to Crosshair / Close modal' },
    ],
  },
];

export const ShortcutsModal: React.FC = () => {
  const activeModal = useTradingStore((s) => s.activeModal);
  const setActiveModal = useTradingStore((s) => s.setActiveModal);

  if (activeModal !== 'shortcuts') return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-modal-title"
      data-testid="shortcuts-modal"
      className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
      onClick={() => setActiveModal(null)}
    >
      <div
        className="w-full max-w-[560px] bg-[#1E222D] border border-[#2A2E39] rounded-md shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#2A2E39]">
          <div className="flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-[#2962FF]" />
            <h2 id="shortcuts-modal-title" className="text-sm font-semibold text-[#F0F3FA]">
              Keyboard Shortcuts
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setActiveModal(null)}
            aria-label="Close shortcuts"
            className="p-1 rounded text-[#A1A7B5] hover:text-white hover:bg-[#2A2E39]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 max-h-[70vh] overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-4">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#A1A7B5]">
                {group.title}
              </div>
              <div className="space-y-1.5">
                {group.items.map((item) => (
                  <div
                    key={item.desc}
                    className="flex items-center justify-between gap-2 text-xs text-[#D1D4DC] py-1 border-b border-[#2A2E39]/50"
                  >
                    <span>{item.desc}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      {item.keys.map((k) => (
                        <kbd
                          key={k}
                          className="px-1.5 py-0.5 rounded bg-[#131722] border border-[#363A45] text-[10px] font-mono text-[#F0F3FA]"
                        >
                          {k}
                        </kbd>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
