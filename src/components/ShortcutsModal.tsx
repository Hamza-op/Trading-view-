import React, { useMemo, useState } from 'react';
import { Keyboard, Search, X } from 'lucide-react';
import { useTradingStore } from '../store/useTradingStore';

interface ShortcutItem {
  keys: string[];
  desc: string;
}

interface ShortcutGroup {
  title: string;
  items: ShortcutItem[];
}

const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: 'Chart Navigation & Scales',
    items: [
      { keys: ['Ctrl / ⌘', 'K'], desc: 'Open Symbol Search' },
      { keys: ['Ctrl / ⌘', 'Shift', 'P'], desc: 'Open Command Palette (also /)' },
      { keys: ['Ctrl / ⌘', 'Shift', 'I'], desc: 'Open Indicators & Strategies' },
      { keys: [','], desc: 'Quick Timeframe Switcher (or type digits / D / W / M)' },
      { keys: ['Alt', 'G'], desc: 'Open Go to Date picker' },
      { keys: ['Shift', 'R'], desc: 'Reset chart view & fit latest' },
      { keys: ['Alt', 'I'], desc: 'Invert price scale' },
      { keys: ['Alt', 'Shift', 'L'], desc: 'Toggle Logarithmic scale' },
      { keys: ['Alt', 'Shift', 'P'], desc: 'Toggle Percentage scale' },
      { keys: ['←', '→'], desc: 'Scroll chart left / right' },
      { keys: ['Ctrl / ⌘', '←', '→'], desc: 'Jump further left / right' },
      { keys: ['Ctrl / ⌘', '↑', '↓'], desc: 'Zoom in / out (also + / -)' },
      { keys: ['Alt', 'Shift', '←', '→'], desc: 'Jump to first / latest bar (also End)' },
      { keys: ['Shift', 'Wheel'], desc: 'Horizontal scroll chart' },
      { keys: ['Ctrl / ⌘', '/'], desc: 'Show Keyboard Shortcuts (also ?)' },
    ],
  },
  {
    title: 'Drawings & Objects',
    items: [
      { keys: ['Alt', 'T'], desc: 'Trend Line' },
      { keys: ['Alt', 'H'], desc: 'Horizontal Line' },
      { keys: ['Alt', 'J'], desc: 'Horizontal Ray' },
      { keys: ['Alt', 'V'], desc: 'Vertical Line' },
      { keys: ['Alt', 'C'], desc: 'Cross Line' },
      { keys: ['Alt', 'F'], desc: 'Fib Retracement' },
      { keys: ['Alt', 'R'], desc: 'Rectangle (also Alt+Shift+R)' },
      { keys: ['Alt', 'P'], desc: 'Parallel Channel' },
      { keys: ['Alt', 'L'], desc: 'Long Position' },
      { keys: ['Alt', 'S'], desc: 'Short Position' },
      { keys: ['Alt', 'N'], desc: 'Text Note' },
      { keys: ['Alt', 'B'], desc: 'Brush' },
      { keys: ['Alt', 'M'], desc: 'Cycle Magnet mode (Off / Weak / Strong)' },
      { keys: ['Shift', 'Click'], desc: 'Measure Ruler (Click-Move-Click)' },
      { keys: ['Shift', 'Drag'], desc: 'Snap 0°/45°/90° or 1:1 Square' },
      { keys: ['Ctrl / ⌘', 'Drag'], desc: 'Multi-select drawings (marquee box)' },
      { keys: ['Ctrl / ⌘', 'Click'], desc: 'Add / remove drawing from selection' },
      { keys: ['Alt', 'Drag'], desc: 'Clone drawing in-place' },
      { keys: ['Ctrl / ⌘', 'A'], desc: 'Select all drawings on active chart' },
      { keys: ['Ctrl / ⌘', 'C', 'V'], desc: 'Copy / Paste selected drawing(s)' },
      { keys: ['Ctrl / ⌘', 'D'], desc: 'Clone selected drawing(s)' },
      { keys: ['↑', '↓', '←', '→'], desc: 'Nudge selected drawing(s) (Shift = 5×)' },
      { keys: ['Ctrl / ⌘', 'Alt', 'H'], desc: 'Hide / Show all drawings' },
      { keys: ['Ctrl / ⌘', 'Alt', 'I'], desc: 'Hide / Show all indicators' },
      { keys: ['Ctrl / ⌘', 'Alt', 'L'], desc: 'Lock / Unlock selected or all drawings' },
      { keys: ['Ctrl / ⌘', 'Z', 'Y'], desc: 'Undo / Redo drawing' },
      { keys: ['Del'], desc: 'Delete selected (or Middle-Click drawing)' },
      { keys: ['Esc'], desc: 'Return to Crosshair / Close modal' },
    ],
  },
  {
    title: 'Bar Replay',
    items: [
      { keys: ['Alt', 'Shift', 'B'], desc: 'Toggle Bar Replay mode' },
      { keys: ['Space'], desc: 'Play / Pause Replay (also Shift+↓)' },
      { keys: ['→'], desc: 'Step Forward 1 bar (also Shift+→)' },
      { keys: ['←'], desc: 'Step Back 1 bar (Shift+← = -5 bars)' },
    ],
  },
  {
    title: 'Watchlist, Layout & Snapshots',
    items: [
      { keys: ['Space', '↓'], desc: 'Next symbol in Watchlist (when not in Replay)' },
      { keys: ['Shift', 'Space'], desc: 'Previous symbol in Watchlist (also ↑)' },
      { keys: ['Alt', 'W'], desc: 'Toggle Watchlist panel' },
      { keys: ['Alt', 'D'], desc: 'Toggle Data Window panel' },
      { keys: ['Shift', 'F'], desc: 'Maximize / restore pane (also Alt+Enter)' },
      { keys: ['Tab'], desc: 'Switch active pane in multi-chart (Shift+Tab prev)' },
      { keys: ['Ctrl / ⌘', 'S'], desc: 'Save workspace & chart layout' },
      { keys: ['Shift', 'S'], desc: 'Download PNG snapshot (also Ctrl+Alt+S)' },
      { keys: ['Ctrl / ⌘', 'Shift', 'C'], desc: 'Copy chart snapshot to clipboard' },
    ],
  },
  {
    title: 'Paper Trading & Alerts',
    items: [
      { keys: ['B'], desc: 'Quick Buy Market order' },
      { keys: ['S'], desc: 'Quick Sell Market order' },
      { keys: ['Shift', 'O'], desc: 'Toggle Order Panel' },
      { keys: ['Alt', 'A'], desc: 'Open Price Alerts panel' },
    ],
  },
];

export const ShortcutsModal: React.FC = () => {
  const activeModal = useTradingStore((s) => s.activeModal);
  const setActiveModal = useTradingStore((s) => s.setActiveModal);
  const [query, setQuery] = useState('');

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return SHORTCUT_GROUPS;
    return SHORTCUT_GROUPS.map((g) => ({
      ...g,
      items: g.items.filter(
        (item) =>
          item.desc.toLowerCase().includes(q) ||
          item.keys.some((k) => k.toLowerCase().includes(q)) ||
          g.title.toLowerCase().includes(q)
      ),
    })).filter((g) => g.items.length > 0);
  }, [query]);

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
        className="w-full max-w-[740px] max-h-[90dvh] flex flex-col bg-[#1E1E1E] border border-[#2E2E2E] rounded-t-xl sm:rounded-md shadow-2xl overflow-hidden"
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

        <div className="px-4 py-2.5 border-b border-[#2E2E2E] bg-[#161616]">
          <div className="relative flex items-center">
            <Search className="w-3.5 h-3.5 text-[#787B86] absolute left-2.5 pointer-events-none" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search shortcuts (e.g. invert, copy, magnet, replay, zoom)..."
              data-testid="shortcuts-search-input"
              className="w-full pl-8 pr-7 py-1.5 rounded bg-[#0F0F0F] border border-[#2E2E2E] focus:border-[#2962FF] outline-none text-xs text-[#F2F2F2] placeholder-[#787B86]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear shortcut search"
                className="absolute right-2 text-[#787B86] hover:text-[#F2F2F2]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 min-h-0 p-4 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-5 pb-[env(safe-area-inset-bottom)]">
          {filteredGroups.length === 0 ? (
            <div className="col-span-full py-8 text-center text-xs text-[#9598A1]">
              No shortcuts match &ldquo;{query}&rdquo;
            </div>
          ) : (
            filteredGroups.map((group) => (
              <div key={group.title} className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#9598A1]">
                  {group.title}
                </div>
                <div className="space-y-1">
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
            ))
          )}
        </div>
      </div>
    </div>
  );
};
