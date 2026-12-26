import React, { useMemo, useState } from 'react';
import { Keyboard } from 'lucide-react';
import { useTradingStore } from '../store/useTradingStore';
import {
  StudioModal,
  StudioModalBackdrop,
  StudioModalHeader,
  StudioSearchInput,
} from './ui/StudioModal';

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
    <StudioModalBackdrop onClose={() => setActiveModal(null)}>
      <StudioModal
        size="xl"
        ariaLabelledBy="shortcuts-modal-title"
        testId="shortcuts-modal"
      >
        <StudioModalHeader
          icon={<Keyboard className="w-4 h-4" strokeWidth={1.85} />}
          accent="blue"
          title="Keyboard Shortcuts"
          titleId="shortcuts-modal-title"
          onClose={() => setActiveModal(null)}
          closeAriaLabel="Close shortcuts"
        />

        <div className="px-4 py-3 bg-[#14161B] border-b border-white/[0.07] shrink-0">
          <StudioSearchInput
            autoFocus
            value={query}
            onChange={setQuery}
            placeholder="Search shortcuts (e.g. invert, copy, magnet, replay, zoom)..."
            testId="shortcuts-search-input"
            clearAriaLabel="Clear shortcut search"
          />
        </div>

        <div className="flex-1 min-h-0 p-4 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-5 pb-[max(16px,env(safe-area-inset-bottom))]">
          {filteredGroups.length === 0 ? (
            <div className="col-span-full py-10 text-center text-[12.5px] text-[#8E93A2]">
              No shortcuts match &ldquo;{query}&rdquo;
            </div>
          ) : (
            filteredGroups.map((group) => (
              <div key={group.title} className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8E93A2]">
                  {group.title}
                </div>
                <div className="space-y-0.5">
                  {group.items.map((item) => (
                    <div
                      key={item.desc}
                      className="flex items-center justify-between gap-2 text-[12.5px] text-[#D5D8E0] py-1.5 border-b border-white/[0.05]"
                    >
                      <span>{item.desc}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        {item.keys.map((k) => (
                          <kbd
                            key={k}
                            className="px-1.5 py-0.5 rounded-md bg-[#0E1015] border border-white/[0.1] text-[10.5px] font-medium text-[#E2E4EA]"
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
      </StudioModal>
    </StudioModalBackdrop>
  );
};
