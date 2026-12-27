import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart2,
  Bell,
  Calendar,
  Camera,
  Clock,
  Command,
  Eye,
  EyeOff,
  HelpCircle,
  Maximize2,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  Search,
  Shuffle,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { ChartType, Timeframe } from '../data/types';
import { INSTRUMENT_LIST, TIMEFRAMES } from '../data/instruments';
import { INDICATOR_CATALOG } from '../indicators/catalog';
import { INTERVAL_DISPLAY_LABEL } from '../chart/intervalParser';
import { useTradingStore } from '../store/useTradingStore';
import {
  StudioModal,
  StudioModalBackdrop,
  StudioModalHeader,
  StudioSearchInput,
} from './ui/StudioModal';

interface CommandItem {
  id: string;
  group: 'Actions' | 'Indicators' | 'Symbols' | 'Timeframes' | 'Chart Types';
  label: string;
  hint?: string;
  keywords: string;
  badge?: string;
  icon: React.ReactNode;
  run: () => void;
}

interface CommandPaletteProps {
  onClose: () => void;
  onSnapshot: (mode: 'download' | 'clipboard') => void;
  onResetChartView: () => void;
  onToggleMaximizePane: () => void;
}

const CHART_TYPE_LIST: Array<{ id: ChartType; label: string }> = [
  { id: 'candles', label: 'Candles' },
  { id: 'hollow_candles', label: 'Hollow Candles' },
  { id: 'bars', label: 'Bars' },
  { id: 'line', label: 'Line' },
  { id: 'area', label: 'Area' },
  { id: 'baseline', label: 'Baseline' },
  { id: 'heikin_ashi', label: 'Heikin Ashi' },
  { id: 'renko', label: 'Renko' },
];

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  onClose,
  onSnapshot,
  onResetChartView,
  onToggleMaximizePane,
}) => {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const panes = useTradingStore((s) => s.panes);
  const activePaneId = useTradingStore((s) => s.activePaneId);
  const indicators = useTradingStore((s) => s.indicators);
  const replayActive = useTradingStore((s) => s.replayActive);
  const blindMode = useTradingStore((s) => s.blindMode);
  const blindRevealed = useTradingStore((s) => s.blindRevealed);
  const hideDrawings = useTradingStore((s) => s.hideDrawings);
  const hideIndicators = useTradingStore((s) => s.hideIndicators);

  const setPaneSymbol = useTradingStore((s) => s.setPaneSymbol);
  const setPaneTimeframe = useTradingStore((s) => s.setPaneTimeframe);
  const setPaneChartType = useTradingStore((s) => s.setPaneChartType);
  const addIndicator = useTradingStore((s) => s.addIndicator);
  const removeIndicator = useTradingStore((s) => s.removeIndicator);
  const toggleReplayMode = useTradingStore((s) => s.toggleReplayMode);
  const jumpReplayToRandomDate = useTradingStore((s) => s.jumpReplayToRandomDate);
  const openGoToDate = useTradingStore((s) => s.openGoToDate);
  const setOrderPanelOpen = useTradingStore((s) => s.setOrderPanelOpen);
  const setBottomDrawerOpen = useTradingStore((s) => s.setBottomDrawerOpen);
  const setBottomDrawerTab = useTradingStore((s) => s.setBottomDrawerTab);
  const setRightSidebarOpen = useTradingStore((s) => s.setRightSidebarOpen);
  const setRightSidebarTab = useTradingStore((s) => s.setRightSidebarTab);
  const setVisibilityFlags = useTradingStore((s) => s.setVisibilityFlags);
  const setActiveModal = useTradingStore((s) => s.setActiveModal);
  const activeProfileUsername = useTradingStore((s) => s.activeProfileUsername);
  const syncActiveProfileNow = useTradingStore((s) => s.syncActiveProfileNow);

  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];
  const isBlindHidden = replayActive && blindMode && !blindRevealed;

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const items = useMemo<CommandItem[]>(() => {
    const out: CommandItem[] = [
      {
        id: 'act-profile',
        group: 'Actions',
        label: activeProfileUsername
          ? `Switch Team Profile (Current: @${activeProfileUsername})`
          : 'Select / Create Team Profile',
        keywords: 'profile user username switch team github sync settings',
        icon: <Users className="w-4 h-4 text-[#2962FF]" />,
        run: () => setActiveModal('profile'),
      },
      {
        id: 'act-sync-profile',
        group: 'Actions',
        label: 'Save & Sync Profile Now',
        hint: 'Ctrl+S',
        keywords: 'save sync profile github backup cloud',
        icon: <RefreshCw className="w-4 h-4 text-[#089981]" />,
        run: () => void syncActiveProfileNow({ force: true }),
      },
      {
        id: 'act-replay',
        group: 'Actions',
        label: replayActive ? 'Exit Bar Replay' : 'Start Bar Replay',
        keywords: 'replay bar backtest rewind',
        icon: <PlayCircle className="w-4 h-4 text-[#2962FF]" />,
        run: () => toggleReplayMode(),
      },
      {
        id: 'act-random-blind',
        group: 'Actions',
        label: 'Start Random Blind Session',
        keywords: 'random blind replay session',
        icon: <Shuffle className="w-4 h-4 text-[#F59E0B]" />,
        run: () => void jumpReplayToRandomDate(true),
      },
      {
        id: 'act-goto-date',
        group: 'Actions',
        label: isBlindHidden ? 'Go to Date / Time (Locked in Blind Mode)' : 'Go to Date / Time',
        hint: 'Alt+G',
        keywords: 'date calendar jump history go to',
        icon: <Calendar className="w-4 h-4 text-[#2962FF]" />,
        run: () => {
          if (isBlindHidden) {
            useTradingStore.getState().showToast('Blind Mode active — date picker is hidden until revealed');
            return;
          }
          openGoToDate();
        },
      },
      {
        id: 'act-reset-view',
        group: 'Actions',
        label: 'Reset Chart View (Fit & Latest)',
        hint: 'Shift+R',
        keywords: 'reset zoom fit latest chart',
        icon: <RotateCcw className="w-4 h-4 text-[#DBDBDB]" />,
        run: () => onResetChartView(),
      },
      {
        id: 'act-maximize',
        group: 'Actions',
        label: 'Maximize / Restore Active Chart Pane',
        hint: 'Shift+F',
        keywords: 'maximize restore fullscreen expand pane split',
        icon: <Maximize2 className="w-4 h-4 text-[#DBDBDB]" />,
        run: () => onToggleMaximizePane(),
      },
      {
        id: 'act-order-panel',
        group: 'Actions',
        label: 'Toggle Order Panel',
        hint: 'Shift+O',
        keywords: 'order ticket trade buy sell',
        icon: <TrendingUp className="w-4 h-4 text-[#089981]" />,
        run: () => setOrderPanelOpen(!useTradingStore.getState().orderPanelOpen),
      },
      {
        id: 'act-alerts',
        group: 'Actions',
        label: 'Open Price Alerts',
        hint: 'Alt+A',
        keywords: 'alert price notification bell',
        icon: <Bell className="w-4 h-4 text-[#F7A600]" />,
        run: () => {
          setRightSidebarTab('alerts');
          setRightSidebarOpen(true);
        },
      },
      {
        id: 'act-journal',
        group: 'Actions',
        label: 'Open Trade Journal & CSV Export',
        keywords: 'journal trades csv export history',
        icon: <BarChart2 className="w-4 h-4 text-[#2962FF]" />,
        run: () => {
          setBottomDrawerTab('journal');
          setBottomDrawerOpen(true);
        },
      },
      {
        id: 'act-strategy',
        group: 'Actions',
        label: 'Open Strategy Tester',
        keywords: 'strategy tester backtest optimize worker',
        icon: <Activity className="w-4 h-4 text-[#089981]" />,
        run: () => {
          setBottomDrawerTab('strategy');
          setBottomDrawerOpen(true);
        },
      },
      {
        id: 'act-toggle-drawings',
        group: 'Actions',
        label: hideDrawings ? 'Show All Drawings' : 'Hide All Drawings',
        keywords: 'hide show drawings toggle eye',
        icon: hideDrawings ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />,
        run: () => setVisibilityFlags({ hideDrawings: !hideDrawings }),
      },
      {
        id: 'act-toggle-indicators',
        group: 'Actions',
        label: hideIndicators ? 'Show All Indicators' : 'Hide All Indicators',
        keywords: 'hide show indicators toggle eye',
        icon: hideIndicators ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />,
        run: () => setVisibilityFlags({ hideIndicators: !hideIndicators }),
      },
      {
        id: 'act-snapshot',
        group: 'Actions',
        label: 'Download Chart Snapshot (PNG)',
        hint: 'Shift+S',
        keywords: 'snapshot screenshot png download save camera',
        icon: <Camera className="w-4 h-4 text-[#DBDBDB]" />,
        run: () => onSnapshot('download'),
      },
      {
        id: 'act-shortcuts',
        group: 'Actions',
        label: 'Keyboard Shortcuts Cheat-Sheet',
        hint: '?',
        keywords: 'shortcuts hotkeys help keyboard',
        icon: <HelpCircle className="w-4 h-4 text-[#9598A1]" />,
        run: () => setActiveModal('shortcuts'),
      },
    ];

    // Alchemist ISC 1.0 indicators
    for (const ind of INDICATOR_CATALOG) {
      const existing = indicators.find((i) => i.type === ind.type);
      out.push({
        id: `ind-${ind.type}`,
        group: 'Indicators',
        label: `${existing ? 'Remove' : 'Add'} ${ind.shortName}`,
        badge: 'ISC 1.0',
        keywords: `${ind.name} ${ind.shortName} ${ind.type} ${ind.category}`,
        icon: <Activity className={`w-4 h-4 ${existing ? 'text-[#2962FF]' : 'text-[#9598A1]'}`} />,
        run: () => (existing ? removeIndicator(existing.id) : addIndicator(ind.type)),
      });
    }

    // Timeframes
    for (const tf of TIMEFRAMES as Timeframe[]) {
      out.push({
        id: `tf-${tf}`,
        group: 'Timeframes',
        label: `Timeframe: ${INTERVAL_DISPLAY_LABEL[tf]} (${tf})`,
        keywords: `timeframe interval ${tf} ${INTERVAL_DISPLAY_LABEL[tf]}`,
        icon: <Clock className="w-4 h-4 text-[#9598A1]" />,
        run: () => setPaneTimeframe(activePane.id, tf),
      });
    }

    // Chart Types
    for (const ct of CHART_TYPE_LIST) {
      out.push({
        id: `ct-${ct.id}`,
        group: 'Chart Types',
        label: `Chart Type: ${ct.label}`,
        keywords: `chart type style ${ct.label} ${ct.id}`,
        icon: <BarChart2 className="w-4 h-4 text-[#9598A1]" />,
        run: () => setPaneChartType(activePane.id, ct.id),
      });
    }

    // Symbols (disabled when Blind Mode hides identity)
    if (!isBlindHidden) {
      for (const inst of INSTRUMENT_LIST) {
        out.push({
          id: `sym-${inst.id}`,
          group: 'Symbols',
          label: `${inst.ticker} (${inst.exchange}) — ${inst.displayName}`,
          badge: `${inst.exchange} · ${inst.assetClass}`,
          keywords: `${inst.id} ${inst.ticker} ${inst.exchange} ${inst.displayName} ${inst.assetClass}`,
          icon: <Search className="w-4 h-4 text-[#2962FF]" />,
          run: () => setPaneSymbol(activePane.id, inst.id),
        });
      }
    }

    return out;
  }, [
    activePane.id,
    activeProfileUsername,
    addIndicator,
    hideDrawings,
    hideIndicators,
    indicators,
    isBlindHidden,
    jumpReplayToRandomDate,
    onResetChartView,
    onSnapshot,
    onToggleMaximizePane,
    openGoToDate,
    removeIndicator,
    replayActive,
    setActiveModal,
    setBottomDrawerOpen,
    setBottomDrawerTab,
    setOrderPanelOpen,
    setPaneChartType,
    setPaneSymbol,
    setPaneTimeframe,
    setRightSidebarOpen,
    setRightSidebarTab,
    setVisibilityFlags,
    syncActiveProfileNow,
    toggleReplayMode,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 28);
    const tokens = q.split(/\s+/);
    return items.filter((item) => {
      const hay = `${item.label} ${item.group} ${item.keywords}`.toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    });
  }, [items, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-cmd-idx="${activeIdx}"]`);
    if (el && 'scrollIntoView' in el) {
      (el as HTMLElement).scrollIntoView({ block: 'nearest' });
    }
  }, [activeIdx]);

  const runItem = (item?: CommandItem) => {
    if (!item) return;
    onClose();
    item.run();
  };

  const safeActiveIdx = filtered.length === 0 ? 0 : Math.min(activeIdx, filtered.length - 1);

  return (
    <StudioModalBackdrop onClose={onClose} align="top">
      <StudioModal
        size="md"
        sheetOnMobile={false}
        ariaLabel="Command Palette"
        testId="command-palette"
        className="max-h-[76dvh]"
      >
        <StudioModalHeader
          icon={<Command className="w-4 h-4" strokeWidth={1.85} />}
          accent="blue"
          title="Command Palette"
          actions={
            <span className="hidden sm:inline text-[11px] text-[#787E8F] mr-1">
              ↑↓ navigate · ↵ run
            </span>
          }
          onClose={onClose}
          closeAriaLabel="Close Command Palette"
        />

        <div className="px-4 py-3 bg-[#14161B] border-b border-white/[0.07] shrink-0">
          <StudioSearchInput
            inputRef={inputRef}
            value={query}
            onChange={setQuery}
            placeholder="Type a command, symbol, indicator, or timeframe…"
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIdx((i) => (filtered.length === 0 ? 0 : Math.min(filtered.length - 1, i + 1)));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIdx((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                runItem(filtered[safeActiveIdx]);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                onClose();
              }
            }}
          />
        </div>

        <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto p-2 space-y-0.5">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-[12.5px] text-[#8E93A2]">
              No matching commands found
            </div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                data-cmd-idx={idx}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => runItem(item)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-left text-[12.5px] transition-colors ${
                  idx === activeIdx
                    ? 'bg-[#2962FF]/15 text-[#F4F5F7] ring-1 ring-[#2962FF]/35'
                    : 'text-[#D5D8E0] hover:bg-white/[0.05]'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <span className="shrink-0">{item.icon}</span>
                  <span className="truncate font-medium">{item.label}</span>
                  {item.badge && (
                    <span className="px-1.5 py-0.5 rounded-md bg-[#089981]/15 border border-[#089981]/30 text-[10px] font-medium text-[#34D399] shrink-0">
                      {item.badge}
                    </span>
                  )}
                </span>
                <span className="flex items-center gap-2 shrink-0 text-[11px] text-[#8E93A2]">
                  <span>{item.group}</span>
                  {item.hint && (
                    <kbd className="px-1.5 py-0.5 rounded-md bg-[#0E1015] border border-white/[0.1] text-[10.5px] text-[#D5D8E0]">
                      {item.hint}
                    </kbd>
                  )}
                </span>
              </button>
            ))
          )}
        </div>
      </StudioModal>
    </StudioModalBackdrop>
  );
};
