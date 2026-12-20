import React from 'react';
import { Keyboard, X } from 'lucide-react';
import { useTradingStore } from '../store/useTradingStore';

const SHORTCUT_GROUPS = [
  {
    title: 'Bar Replay & Navigation',
    items: [
      { keys: ['Space'], desc: 'Play / Pause Bar Replay' },
      { keys: ['→'], desc: 'Step Forward by selected step size' },
      { keys: ['←'], desc: 'Step Back / Rewind 1 bar (Shift+← = -5 bars)' },
      { keys: ['Alt', 'G'], desc: 'Open Go to Date picker' },
      { keys: ['Ctrl / ⌘', 'K'], desc: 'Open Symbol Search' },
      { keys: ['Ctrl / ⌘', 'Shift', 'P'], desc: 'Open Command Palette (also /)' },
      { keys: ['15', 'Enter'], desc: 'Quick-type Timeframe (1–240, D, W, M)' },
      { keys: ['Shift', 'R'], desc: 'Reset chart view & fit latest' },
      { keys: ['Shift', 'F'], desc: 'Maximize / restore active chart pane' },
      { keys: ['Shift', 'S'], desc: 'Download PNG chart snapshot' },
      { keys: ['Shift', 'Wheel'], desc: 'Horizontal scroll chart' },
      { keys: ['?'], desc: 'Show Keyboard Shortcuts' },
    ],
  },
  {
    title: 'Paper Trading & Alerts',
    items: [
      { keys: ['B'], desc: 'Quick Buy Market order' },
      { keys: ['S'], desc: 'Quick Sell Market order' },
      { keys: ['Shift', 'O'], desc: 'Toggle Order Panel' },
      { keys: ['Alt', 'A'], desc: 'Open Price Alerts' },
    ],
  },
  {
    title: 'Drawing Tools',
    items: [
      { keys: ['Alt', 'T'], desc: 'Trend Line' },
      { keys: ['Alt', 'H'], desc: 'Horizontal Line' },
      { keys: ['Alt', 'J'], desc: 'Horizontal Ray' },
      { keys: ['Alt', 'V'], desc: 'Vertical Line' },
      { keys: ['Alt', 'C'], desc: 'Cross Line' },
      { keys: ['Alt', 'F'], desc: 'Fib Retracement' },
      { keys: ['Alt', 'R'], desc: 'Rectangle' },
      { keys: ['Alt', 'P'], desc: 'Parallel Channel' },
      { keys: ['Alt', 'L'], desc: 'Long Position' },
      { keys: ['Alt', 'S'], desc: 'Short Position' },
      { keys: ['Shift', 'Click'], desc: 'Measure Ruler (Click-Move-Click)' },
      { keys: ['Shift', 'Drag'], desc: 'Snap 0°/45°/90° or 1:1 Square' },
      { keys: ['Ctrl / ⌘', 'Drag'], desc: 'Multi-select drawings (marquee box)' },
      { keys: ['Ctrl / ⌘', 'Click'], desc: 'Add / remove drawing from selection' },
      { keys: ['Alt', 'Drag'], desc: 'Clone Drawing in-place' },
      { keys: ['Ctrl / ⌘', 'D'], desc: 'Clone Selected Drawing(s)' },
      { keys: ['Ctrl / ⌘', 'Z'], desc: 'Undo drawing' },
      { keys: ['Ctrl / ⌘', 'Y'], desc: 'Redo drawing' },
      { keys: ['Del'], desc: 'Delete selected drawing(s)' },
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
      className="fixed inset-0 z-50 bg-black/65 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => setActiveModal(null)}
    >
      <div
        className="w-full max-w-[560px] max-h-[90dvh] flex flex-col bg-[#1E1E1E] border border-[#2E2E2E] rounded-t-xl sm:rounded-md shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#2E2E2E]">
          <div className="flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-[#2962FF]" />
            <h2 id="shortcuts-modal-title" className="text-sm font-semibold text-[#F2F2F2]">
              Keyboard Shortcuts
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setActiveModal(null)}
            aria-label="Close shortcuts"
            className="p-1 rounded text-[#9598A1] hover:text-white hover:bg-[#2E2E2E]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 p-4 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-4 pb-[env(safe-area-inset-bottom)]">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#9598A1]">
                {group.title}
              </div>
              <div className="space-y-1.5">
                {group.items.map((item) => (
                  <div
                    key={item.desc}
                    className="flex items-center justify-between gap-2 text-xs text-[#DBDBDB] py-1 border-b border-[#2E2E2E]/50"
                  >
                    <span>{item.desc}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      {item.keys.map((k) => (
                        <kbd
                          key={k}
                          className="px-1.5 py-0.5 rounded bg-[#0F0F0F] border border-[#3D3D3D] text-[10px] font-mono text-[#F2F2F2]"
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
