import React, { useState, useRef, useEffect } from 'react';
import {
  Activity,
  AreaChart,
  ArrowLeftRight,
  BarChart2,
  Bell,
  Calendar,
  Camera,
  CandlestickChart,
  ChevronDown,
  Cloud,
  CloudOff,
  Columns2,
  Database,
  EyeOff,
  HelpCircle,
  LayoutGrid,
  Loader2,
  Maximize,
  Minimize,
  MoreVertical,
  NotebookPen,
  PanelRight,
  Redo2,
  Rewind,
  Search,
  Settings,
  Star,
  TrendingUp,
  Undo2,
  User,
} from 'lucide-react';
import { ChartType, LayoutMode, Timeframe } from '../data/types';
import { INSTRUMENT_LIST, TIMEFRAMES, getDisplayTicker } from '../data/instruments';
import { getAvatarInitials } from '../data/profileStorage';
import { prefetchChartWindow } from '../data/marketClient';
import { useTradingStore } from '../store/useTradingStore';

interface TopToolbarProps {
  onSnapshot: (mode: 'download' | 'clipboard') => void;
}

const CHART_TYPES: Array<{ id: ChartType; label: string }> = [
  { id: 'bars', label: 'Bars' },
  { id: 'candles', label: 'Candles' },
  { id: 'hollow_candles', label: 'Hollow candles' },
  { id: 'line', label: 'Line' },
  { id: 'area', label: 'Area' },
  { id: 'baseline', label: 'Baseline' },
  { id: 'heikin_ashi', label: 'Heikin Ashi' },
  { id: 'renko', label: 'Renko' },
];

const LAYOUT_OPTIONS: Array<{ id: LayoutMode; label: string }> = [
  { id: '1', label: '1 chart' },
  { id: '2h', label: '2 charts — side by side' },
  { id: '2v', label: '2 charts — stacked' },
  { id: '3', label: '3 charts' },
  { id: '4', label: '4 charts' },
];

/** TradingView-style interval labels (1m, 15m, 1h, 4h, D, W, M) */
const TF_LABEL: Record<Timeframe, string> = {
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

const TF_LONG_LABEL: Record<Timeframe, string> = {
  '1m': '1 minute',
  '3m': '3 minutes',
  '5m': '5 minutes',
  '15m': '15 minutes',
  '30m': '30 minutes',
  '1H': '1 hour',
  '4H': '4 hours',
  '1D': '1 day',
  '1W': '1 week',
  '1M': '1 month',
};

const ICON = { className: 'w-[20px] h-[20px]', strokeWidth: 1.5 } as const;

function renderChartTypeIcon(ct: ChartType, className = 'w-[18px] h-[18px]') {
  switch (ct) {
    case 'bars':
      return <BarChart2 className={className} strokeWidth={1.5} />;
    case 'line':
      return <TrendingUp className={className} strokeWidth={1.5} />;
    case 'area':
      return <AreaChart className={className} strokeWidth={1.5} />;
    case 'baseline':
      return (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" className={className}>
          <path d="M2 10h16" strokeDasharray="2 2" opacity="0.55" />
          <path d="M2 13l4-6 3 4 4-6 5 8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'hollow_candles':
      return (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" className={className}>
          <path d="M6 3v3M6 14v3M14 2v3M14 13v4" strokeLinecap="round" />
          <rect x="4" y="6" width="4" height="8" rx="0.5" />
          <rect x="12" y="5" width="4" height="8" rx="0.5" fill="currentColor" fillOpacity="0.25" />
        </svg>
      );
    case 'heikin_ashi':
      return (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" className={className}>
          <path d="M6 4v12M14 3v12" strokeLinecap="round" />
          <rect x="4" y="7" width="4" height="6" rx="0.5" fill="currentColor" fillOpacity="0.35" />
          <rect x="12" y="5" width="4" height="7" rx="0.5" fill="currentColor" fillOpacity="0.85" />
        </svg>
      );
    case 'renko':
      return (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" className={className}>
          <rect x="3" y="11" width="4.5" height="5" rx="0.5" />
          <rect x="7.5" y="7" width="4.5" height="5" rx="0.5" fill="currentColor" fillOpacity="0.3" />
          <rect x="12" y="3" width="4.5" height="5" rx="0.5" />
        </svg>
      );
    case 'candles':
    default:
      return <CandlestickChart className={className} strokeWidth={1.5} />;
  }
}

export const TopToolbar: React.FC<TopToolbarProps> = ({ onSnapshot }) => {
  const panes = useTradingStore((s) => s.panes);
  const activePaneId = useTradingStore((s) => s.activePaneId);
  const favoriteTimeframes = useTradingStore((s) => s.favoriteTimeframes);
  const favoriteChartTypes = useTradingStore((s) => s.favoriteChartTypes);
  const layoutMode = useTradingStore((s) => s.layoutMode);
  const syncSymbol = useTradingStore((s) => s.syncSymbol);
  const syncCrosshair = useTradingStore((s) => s.syncCrosshair);
  const syncTime = useTradingStore((s) => s.syncTime);
  const syncDrawings = useTradingStore((s) => s.syncDrawings);
  const replayActive = useTradingStore((s) => s.replayActive);
  const blindMode = useTradingStore((s) => s.blindMode);
  const blindRevealed = useTradingStore((s) => s.blindRevealed);
  const canUndo = useTradingStore((s) => s.undoStack.length > 0);
  const canRedo = useTradingStore((s) => s.redoStack.length > 0);
  const rightSidebarOpen = useTradingStore((s) => s.rightSidebarOpen);
  const orderPanelOpen = useTradingStore((s) => s.orderPanelOpen);
  const serverDatasets = useTradingStore((s) => s.serverDatasets);
  const demoModeEnabled = useTradingStore((s) => s.demoModeEnabled);

  const setActiveModal = useTradingStore((s) => s.setActiveModal);
  const setPaneTimeframe = useTradingStore((s) => s.setPaneTimeframe);
  const toggleFavoriteTimeframe = useTradingStore((s) => s.toggleFavoriteTimeframe);
  const toggleFavoriteChartType = useTradingStore((s) => s.toggleFavoriteChartType);
  const setPaneChartType = useTradingStore((s) => s.setPaneChartType);
  const togglePaneInvertJpyUsd = useTradingStore((s) => s.togglePaneInvertJpyUsd);
  const toggleReplayMode = useTradingStore((s) => s.toggleReplayMode);
  const openGoToDate = useTradingStore((s) => s.openGoToDate);
  const undo = useTradingStore((s) => s.undo);
  const redo = useTradingStore((s) => s.redo);
  const setLayoutMode = useTradingStore((s) => s.setLayoutMode);
  const toggleSyncFlag = useTradingStore((s) => s.toggleSyncFlag);
  const setRightSidebarOpen = useTradingStore((s) => s.setRightSidebarOpen);
  const setRightSidebarTab = useTradingStore((s) => s.setRightSidebarTab);
  const setOrderPanelOpen = useTradingStore((s) => s.setOrderPanelOpen);
  const workspaceView = useTradingStore((s) => s.workspaceView);
  const setWorkspaceView = useTradingStore((s) => s.setWorkspaceView);
  const activeAlertsCount = useTradingStore((s) => {
    let n = 0;
    for (const a of s.alerts) if (a.active) n++;
    return n;
  });
  const activeProfileUsername = useTradingStore((s) => s.activeProfileUsername);
  const activeProfileDisplayName = useTradingStore((s) => s.activeProfileDisplayName);
  const activeProfileAvatarColor = useTradingStore((s) => s.activeProfileAvatarColor);
  const profileSyncStatus = useTradingStore((s) => s.profileSyncStatus);
  const profileSyncError = useTradingStore((s) => s.profileSyncError);
  const showToast = useTradingStore((s) => s.showToast);

  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];
  const isBlindHidden = replayActive && blindMode && !blindRevealed;
  const displayTicker = isBlindHidden
    ? 'Hidden'
    : activePane
    ? getDisplayTicker(activePane.symbol, activePane.invertJpyUsd).replace('/', '')
    : '—';

  const syncedRealCount = INSTRUMENT_LIST.filter(
    (inst) => (serverDatasets[inst.id]?.barCount ?? 0) > 0
  ).length;

  const [openMenu, setOpenMenu] = useState<null | 'tf' | 'chartType' | 'layout' | 'camera' | 'mobileMore'>(null);
  const [isFullscreen, setIsFullscreen] = useState(() => Boolean(typeof document !== 'undefined' && document.fullscreenElement));
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (e: PointerEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('pointerdown', onDocClick);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('pointerdown', onDocClick);
      document.removeEventListener('fullscreenchange', onFsChange);
    };
  }, []);

  useEffect(() => {
    if (!openMenu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpenMenu(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [openMenu]);

  const handleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement
        .requestFullscreen?.()
        .then(() => setIsFullscreen(true))
        .catch(() => {});
    } else {
      document
        .exitFullscreen?.()
        .then(() => setIsFullscreen(false))
        .catch(() => {});
    }
  };

  const handleOpenSymbolSearch = () => {
    if (isBlindHidden) {
      showToast('Blind Mode active — click Reveal on the Replay bar to view or switch symbols');
      return;
    }
    setActiveModal('symbol_search');
  };

  if (!activePane) return null;

  const favTfs = TIMEFRAMES.filter((tf) => favoriteTimeframes.includes(tf));
  const activeIsFav = favoriteTimeframes.includes(activePane.timeframe);
  const favChartTypes = CHART_TYPES.filter((ct) => favoriteChartTypes.includes(ct.id));
  const activeChartTypeIsFav = favoriteChartTypes.includes(activePane.chartType);

  const renderTfRow = (tf: Timeframe) => (
    <div key={tf} className="tv-menu-item group">
      <button
        type="button"
        onPointerEnter={() => {
          if (!replayActive && tf !== activePane.timeframe) {
            prefetchChartWindow(activePane.symbol, tf);
          }
        }}
        onFocus={() => {
          if (!replayActive && tf !== activePane.timeframe) {
            prefetchChartWindow(activePane.symbol, tf);
          }
        }}
        onClick={() => {
          setPaneTimeframe(activePane.id, tf);
          setOpenMenu(null);
        }}
        className={`flex-1 text-left h-full ${
          activePane.timeframe === tf ? 'text-[#2962FF]' : 'text-[#DBDBDB]'
        }`}
      >
        {TF_LONG_LABEL[tf]}
      </button>
      <button
        type="button"
        onClick={() => toggleFavoriteTimeframe(tf)}
        aria-label={`Pin ${tf}`}
        className={`p-1 sm:p-0.5 ${
          favoriteTimeframes.includes(tf)
            ? 'text-[#F7A600]'
            : 'text-[#9598A1] opacity-70 sm:opacity-0 sm:group-hover:opacity-100 hover:text-[#DBDBDB]'
        }`}
      >
        <Star
          className={`w-4 h-4 ${favoriteTimeframes.includes(tf) ? 'fill-[#F7A600]' : ''}`}
          strokeWidth={1.5}
        />
      </button>
    </div>
  );

  if (workspaceView === 'notebook') {
    return (
      <header
        ref={barRef}
        className="h-[44px] sm:h-[40px] shrink-0 bg-[#111318] border-b border-white/[0.07] flex items-center justify-between px-2.5 sm:px-3 gap-2 select-none z-[40] w-full"
      >
        {/* Left: Profile & Studio Brand */}
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setActiveModal('profile')}
            className="inline-flex items-center gap-1.5 px-1.5 py-1 rounded-lg hover:bg-white/[0.06] text-[12px] font-medium text-[#E2E8F0] transition-colors min-w-0"
            title="Profile & Cloud Sync"
          >
            <span
              className="w-[22px] h-[22px] rounded-full flex items-center justify-center text-[10px] font-bold text-white shrink-0"
              style={{
                backgroundColor: activeProfileUsername ? activeProfileAvatarColor : '#2A2E39',
              }}
            >
              {activeProfileUsername ? (
                getAvatarInitials(activeProfileDisplayName || activeProfileUsername)
              ) : (
                <User className="w-3 h-3 text-[#CBD5E1]" strokeWidth={1.75} />
              )}
            </span>
            <span className="truncate max-w-[110px]">
              {activeProfileUsername ? `@${activeProfileUsername}` : 'Playbook'}
            </span>
          </button>
        </div>

        {/* Right: Clean View Switcher */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div
            role="group"
            aria-label="Workspace view mode"
            className="inline-flex items-center p-0.5 rounded-lg bg-[#191C23] border border-white/[0.08]"
          >
            {(
              [
                { id: 'chart', label: 'Chart', icon: <CandlestickChart className="w-3.5 h-3.5" /> },
                { id: 'split', label: 'Split', icon: <Columns2 className="w-3.5 h-3.5" /> },
                { id: 'notebook', label: 'Notebook', icon: <NotebookPen className="w-3.5 h-3.5" /> },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                data-testid={`workspace-mode-${item.id}`}
                onClick={() => setWorkspaceView(item.id)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11.5px] font-medium transition-colors ${
                  item.id === 'split' ? 'hidden sm:inline-flex' : ''
                } ${
                  workspaceView === item.id
                    ? 'bg-[#2962FF] text-white shadow-[0_1px_6px_rgba(41,98,255,0.45)]'
                    : 'text-[#9598A1] hover:text-white'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </div>
      </header>
    );
  }

  return (
    <header
      ref={barRef}
      className="h-[44px] sm:h-[38px] shrink-0 bg-[#0F0F0F] flex items-center justify-between pl-1 pr-1 sm:pr-1.5 gap-0.5 sm:gap-1 select-none z-[40] w-full overflow-visible"
    >
      {/* Left cluster */}
      <div className="flex items-center flex-1 min-w-0 h-full gap-0 sm:gap-0.5">
        {/* Team Profile Switcher & Live Sync Status Pill (on < 440px accessible inside mobile More menu) */}
        <button
          type="button"
          data-testid="toolbar-profile-btn"
          onClick={() => setActiveModal('profile')}
          title={
            activeProfileUsername
              ? `@${activeProfileUsername} — ${
                  profileSyncStatus === 'synced_server'
                    ? 'Synced to server'
                    : profileSyncStatus === 'saving'
                    ? 'Saving changes...'
                    : profileSyncStatus === 'error'
                    ? `Sync error: ${profileSyncError || 'click to view'}`
                    : 'Saved in this browser'
                }`
              : 'Pick your username to load & auto-save all settings'
          }
          aria-label="Profile Switcher"
          className="tv-btn hidden min-[440px]:inline-flex shrink-0 !px-1.5 sm:!px-2 gap-1.5"
        >
          <span
            className="relative w-[22px] h-[22px] rounded-full flex items-center justify-center text-[10px] font-bold text-white shrink-0"
            style={{
              backgroundColor: activeProfileUsername ? activeProfileAvatarColor : '#2E2E2E',
            }}
          >
            {activeProfileUsername ? (
              getAvatarInitials(activeProfileDisplayName || activeProfileUsername)
            ) : (
              <User className="w-3.5 h-3.5 text-[#DBDBDB]" strokeWidth={1.75} />
            )}
            {activeProfileUsername && (
              <span
                className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-[#0F0F0F] ${
                  profileSyncStatus === 'synced_server'
                    ? 'bg-[#089981]'
                    : profileSyncStatus === 'saving'
                    ? 'bg-[#2962FF] animate-pulse'
                    : profileSyncStatus === 'error'
                    ? 'bg-[#F23645]'
                    : 'bg-[#9598A1]'
                }`}
              />
            )}
          </span>
          <span className="hidden sm:inline text-[12.5px] font-medium text-[#DBDBDB] max-w-[92px] truncate">
            {activeProfileUsername ? `@${activeProfileUsername}` : 'Profile'}
          </span>
          {activeProfileUsername && profileSyncStatus === 'saving' && (
            <Loader2 className="hidden md:inline w-3 h-3 text-[#7CA8FF] animate-spin shrink-0" />
          )}
          {activeProfileUsername && profileSyncStatus === 'synced_server' && (
            <Cloud className="hidden md:inline w-3.5 h-3.5 text-[#089981] shrink-0" />
          )}
          {activeProfileUsername && profileSyncStatus === 'error' && (
            <CloudOff className="hidden md:inline w-3.5 h-3.5 text-[#F23645] shrink-0" />
          )}
        </button>

        <div className="tv-sep hidden sm:block" />

        {/* Symbol search */}
        <button
          type="button"
          data-testid="toolbar-symbol-btn"
          onClick={handleOpenSymbolSearch}
          title={isBlindHidden ? 'Symbol hidden during Blind Mode' : 'Symbol Search (Ctrl+K)'}
          className={`tv-btn min-w-0 shrink !px-1.5 sm:!px-2.5 max-w-[112px] sm:max-w-none !gap-1 sm:!gap-1.5 ${isBlindHidden ? '!text-[#F7A600]' : ''}`}
        >
          {isBlindHidden ? (
            <EyeOff className="w-[16px] h-[16px] sm:w-[18px] sm:h-[18px] shrink-0" strokeWidth={1.5} />
          ) : (
            <Search className="w-[16px] h-[16px] sm:w-[18px] sm:h-[18px] text-[#DBDBDB] shrink-0" strokeWidth={1.5} />
          )}
          <span className="font-semibold text-[12.5px] sm:text-[14px] text-[#F2F2F2] uppercase truncate">{displayTicker}</span>
        </button>

        {!isBlindHidden && activePane.symbol === 'USDJPY' && (
          <button
            type="button"
            onClick={() => togglePaneInvertJpyUsd(activePane.id)}
            title="Invert USD/JPY to JPY/USD"
            className={`tv-btn hidden sm:inline-flex shrink-0 !text-[13px] ${
              activePane.invertJpyUsd ? '!text-[#2962FF]' : ''
            }`}
          >
            <ArrowLeftRight className="w-4 h-4" strokeWidth={1.5} />
            <span>Invert</span>
          </button>
        )}

        <div className="tv-sep hidden sm:block" />

        {/* Intervals */}
        <div className="flex items-center h-full shrink-0">
          <div className="hidden xl:flex items-center h-full">
            {favTfs.map((tf) => (
              <button
                key={tf}
                type="button"
                onPointerEnter={() => {
                  if (!replayActive && tf !== activePane.timeframe) {
                    prefetchChartWindow(activePane.symbol, tf);
                  }
                }}
                onFocus={() => {
                  if (!replayActive && tf !== activePane.timeframe) {
                    prefetchChartWindow(activePane.symbol, tf);
                  }
                }}
                onClick={() => setPaneTimeframe(activePane.id, tf)}
                title={TF_LONG_LABEL[tf]}
                className={`tv-btn !px-[5px] !text-[13px] ${
                  activePane.timeframe === tf ? '!text-[#2962FF]' : ''
                }`}
              >
                {TF_LABEL[tf]}
              </button>
            ))}
          </div>

          <div className="relative h-full flex items-center">
            <button
              type="button"
              onClick={() => setOpenMenu(openMenu === 'tf' ? null : 'tf')}
              aria-label="Select Timeframe"
              className={`tv-btn !px-1 sm:!px-1.5 !gap-0.5 sm:!gap-1 ${openMenu === 'tf' ? 'bg-[#2E2E2E]' : ''}`}
            >
              <span className={`text-[13px] sm:text-[14px] text-[#2962FF] ${activeIsFav ? 'xl:hidden' : ''}`}>
                {TF_LABEL[activePane.timeframe]}
              </span>
              <ChevronDown className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#DBDBDB]" strokeWidth={1.5} />
            </button>

            {openMenu === 'tf' && (
              <div className="tv-menu absolute top-full left-0 mt-1 w-56 z-50">
                <div className="tv-menu-title">Minutes</div>
                {(['1m', '3m', '5m', '15m', '30m'] as Timeframe[]).map(renderTfRow)}
                <div className="tv-menu-title">Hours</div>
                {(['1H', '4H'] as Timeframe[]).map(renderTfRow)}
                <div className="tv-menu-title">Days</div>
                {(['1D', '1W', '1M'] as Timeframe[]).map(renderTfRow)}
              </div>
            )}
          </div>
        </div>

        <div className="tv-sep hidden sm:block" />

        {/* Chart style (pinned favorites + dropdown with star toggles like TradingView) */}
        <div className="hidden sm:flex items-center h-full shrink-0">
          <div className="hidden lg:flex items-center h-full">
            {favChartTypes.map((ct) => (
              <button
                key={ct.id}
                type="button"
                data-testid={`fav-chart-type-${ct.id}`}
                onClick={() => setPaneChartType(activePane.id, ct.id)}
                title={ct.label}
                aria-label={ct.label}
                className={`tv-btn tv-btn-icon !w-[32px] ${
                  activePane.chartType === ct.id ? '!text-[#2962FF]' : ''
                }`}
              >
                {renderChartTypeIcon(ct.id, 'w-[19px] h-[19px]')}
              </button>
            ))}
          </div>

          <div className="relative h-full flex items-center">
            <button
              type="button"
              data-testid="toolbar-chart-type-btn"
              onClick={() => setOpenMenu(openMenu === 'chartType' ? null : 'chartType')}
              title="Chart type"
              aria-label="Chart Type"
              className={`tv-btn !px-1.5 ${openMenu === 'chartType' ? 'bg-[#2E2E2E]' : ''}`}
            >
              <span className={activeChartTypeIsFav ? 'lg:hidden' : 'inline-flex items-center text-[#2962FF]'}>
                {renderChartTypeIcon(activePane.chartType, 'w-[19px] h-[19px]')}
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-[#DBDBDB]" strokeWidth={1.5} />
            </button>

            {openMenu === 'chartType' && (
              <div
                data-testid="chart-type-menu"
                className="tv-menu absolute top-full left-0 mt-1 w-56 z-50"
              >
                {CHART_TYPES.map((ct) => {
                  const isFav = favoriteChartTypes.includes(ct.id);
                  return (
                    <div key={ct.id} className="tv-menu-item group">
                      <button
                        type="button"
                        onClick={() => {
                          setPaneChartType(activePane.id, ct.id);
                          setOpenMenu(null);
                        }}
                        className={`flex-1 text-left h-full flex items-center gap-2.5 ${
                          activePane.chartType === ct.id ? 'text-[#2962FF]' : 'text-[#DBDBDB]'
                        }`}
                      >
                        {renderChartTypeIcon(ct.id, 'w-[17px] h-[17px] shrink-0')}
                        <span>{ct.label}</span>
                      </button>
                      <button
                        type="button"
                        data-testid={`star-chart-type-${ct.id}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleFavoriteChartType(ct.id);
                        }}
                        title={isFav ? `Remove ${ct.label} from favorites` : `Add ${ct.label} to favorites`}
                        aria-label={`Favorite ${ct.label}`}
                        className={`p-1 sm:p-0.5 shrink-0 transition-opacity ${
                          isFav
                            ? 'text-[#F7A600] opacity-100'
                            : 'text-[#9598A1] opacity-70 sm:opacity-0 sm:group-hover:opacity-100 hover:text-[#DBDBDB]'
                        }`}
                      >
                        <Star
                          className={`w-4 h-4 ${isFav ? 'fill-[#F7A600]' : ''}`}
                          strokeWidth={1.5}
                        />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="tv-sep hidden sm:block" />

        {/* Indicators */}
        <button
          type="button"
          onClick={() => setActiveModal('indicators')}
          title="Indicators, metrics, and strategies"
          aria-label="Indicators"
          className="tv-btn shrink-0 !w-[32px] sm:!w-[34px] lg:!w-auto !px-0 lg:!px-2"
        >
          <Activity {...ICON} />
          <span className="hidden lg:inline">Indicators</span>
        </button>

        <div className="tv-sep hidden sm:block" />

        {/* Alert (TradingView Signature Button) */}
        <button
          type="button"
          data-testid="toolbar-alert-btn"
          onClick={() => {
            setRightSidebarTab('alerts');
            setRightSidebarOpen(true);
          }}
          title="Create or manage price alerts (Alt+A)"
          aria-label="Price Alerts"
          className="tv-btn hidden sm:inline-flex shrink-0 relative"
        >
          <Bell className="w-[18px] h-[18px]" strokeWidth={1.5} />
          <span className="hidden xl:inline">Alert</span>
          {activeAlertsCount > 0 && (
            <span className="min-w-[15px] h-[15px] px-1 rounded-full bg-[#F7A600] text-[#0F0F0F] text-[10px] font-semibold tabular-nums flex items-center justify-center leading-none">
              {activeAlertsCount}
            </span>
          )}
        </button>

        <div className="tv-sep hidden sm:block" />

        {/* Replay */}
        <button
          type="button"
          data-testid="toolbar-replay-btn"
          onClick={toggleReplayMode}
          title="Bar Replay"
          className={`tv-btn shrink-0 !w-[32px] sm:!w-[34px] lg:!w-auto !px-0 lg:!px-2 ${replayActive ? '!text-[#2962FF]' : ''}`}
        >
          <Rewind {...ICON} />
          <span className="hidden lg:inline">Replay</span>
        </button>

        {!isBlindHidden && (
          <button
            type="button"
            data-testid="toolbar-goto-date-btn"
            onClick={openGoToDate}
            title="Go to (Alt+G)"
            aria-label="Go to Date"
            className="tv-btn tv-btn-icon hidden sm:inline-flex shrink-0"
          >
            <Calendar className="w-[18px] h-[18px]" strokeWidth={1.5} />
          </button>
        )}

        <div className="tv-sep hidden lg:block" />

        <button
          type="button"
          onClick={undo}
          disabled={!canUndo}
          title="Undo (Ctrl+Z)"
          aria-label="Undo"
          className="tv-btn tv-btn-icon hidden lg:inline-flex shrink-0"
        >
          <Undo2 {...ICON} />
        </button>
        <button
          type="button"
          onClick={redo}
          disabled={!canRedo}
          title="Redo (Ctrl+Y)"
          aria-label="Redo"
          className="tv-btn tv-btn-icon hidden lg:inline-flex shrink-0"
        >
          <Redo2 {...ICON} />
        </button>
      </div>

      {/* Right cluster */}
      <div className="flex items-center h-full shrink-0 gap-1">
        {/* Compact mobile Notebook toggle (< sm) so Symbol ticker never crushes to "B..." */}
        <button
          type="button"
          data-testid="workspace-mode-mobile-toggle"
          onClick={() => setWorkspaceView(workspaceView === 'chart' ? 'notebook' : 'chart')}
          title={workspaceView === 'chart' ? 'Open Studio Notebook' : 'Back to Chart'}
          aria-label={workspaceView === 'chart' ? 'Open Studio Notebook' : 'Back to Chart'}
          className={`sm:hidden tv-btn tv-btn-icon !w-[32px] ${
            workspaceView !== 'chart' ? '!bg-[#2962FF] !text-white' : ''
          }`}
        >
          {workspaceView === 'chart' ? (
            <NotebookPen className="w-[17px] h-[17px]" strokeWidth={1.75} />
          ) : (
            <CandlestickChart className="w-[17px] h-[17px]" strokeWidth={1.75} />
          )}
        </button>

        {/* Desktop & Tablet Obsidian Studio Workspace Switcher: Chart | Split | Notebook */}
        <div
          role="group"
          aria-label="Workspace view mode"
          className="hidden sm:inline-flex items-center p-0.5 rounded-lg bg-[#14161B] border border-white/[0.08] mr-0.5"
        >
          {(
            [
              {
                id: 'chart',
                label: 'Chart',
                title: 'Chart View',
                icon: <CandlestickChart className="w-3.5 h-3.5" strokeWidth={1.75} />,
              },
              {
                id: 'split',
                label: 'Split',
                title: 'Split View — Chart + Studio Notebook (Alt+N)',
                icon: <Columns2 className="w-3.5 h-3.5" strokeWidth={1.75} />,
              },
              {
                id: 'notebook',
                label: 'Notebook',
                title: 'Studio Playbook & Whiteboard (Alt+N)',
                icon: <NotebookPen className="w-3.5 h-3.5" strokeWidth={1.75} />,
              },
            ] as const
          ).map((item) => {
            const active = workspaceView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`workspace-mode-${item.id}`}
                onClick={() => setWorkspaceView(item.id)}
                title={item.title}
                className={`inline-flex items-center gap-1 px-1.5 lg:px-2 py-1 rounded-md text-[11.5px] font-medium transition-colors ${
                  active
                    ? 'bg-[#2962FF] text-white shadow-[0_1px_6px_rgba(41,98,255,0.45)]'
                    : 'text-[#9598A1] hover:text-[#F1F5F9] hover:bg-white/[0.05]'
                }`}
              >
                {item.icon}
                <span className="hidden lg:inline">{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="relative hidden sm:flex items-center h-full">
          <button
            type="button"
            onClick={() => setOpenMenu(openMenu === 'layout' ? null : 'layout')}
            title="Select layout"
            aria-label="Multi-Chart Layout"
            className={`tv-btn tv-btn-icon ${
              layoutMode !== '1' ? '!text-[#2962FF]' : ''
            } ${openMenu === 'layout' ? 'bg-[#2E2E2E]' : ''}`}
          >
            <LayoutGrid {...ICON} />
          </button>

          {openMenu === 'layout' && (
            <div className="tv-menu absolute top-full right-0 mt-1 w-60 z-50">
              <div className="tv-menu-title">Layout</div>
              {LAYOUT_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setLayoutMode(opt.id);
                    setOpenMenu(null);
                  }}
                  className={`tv-menu-item ${
                    layoutMode === opt.id ? 'text-[#2962FF]' : 'text-[#DBDBDB]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
              <div className="h-px bg-[#2E2E2E] my-1.5" />
              <div className="tv-menu-title">Sync in layout</div>
              {(
                [
                  ['syncSymbol', 'Symbol', syncSymbol],
                  ['syncCrosshair', 'Crosshair', syncCrosshair],
                  ['syncTime', 'Time', syncTime],
                  ['syncDrawings', 'Drawings', syncDrawings],
                ] as const
              ).map(([key, label, checked]) => (
                <label key={key} className="tv-menu-item cursor-pointer justify-between">
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleSyncFlag(key)}
                    className="accent-[#2962FF] w-4 h-4"
                  />
                </label>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          data-testid="toolbar-data-btn"
          onClick={() => setActiveModal('data_manager')}
          title={`Market data (${syncedRealCount}/${INSTRUMENT_LIST.length} synced${
            demoModeEnabled ? ', demo mode on' : ''
          })`}
          aria-label="Open Market Data Manager"
          className={`tv-btn tv-btn-icon hidden sm:inline-flex ${demoModeEnabled ? '!text-[#F7A600]' : ''}`}
        >
          <Database className="w-[18px] h-[18px]" strokeWidth={1.5} />
        </button>

        <button
          type="button"
          data-testid="toolbar-shortcuts-btn"
          onClick={() => setActiveModal('shortcuts')}
          title="Keyboard shortcuts (?)"
          aria-label="Keyboard Shortcuts"
          className="tv-btn tv-btn-icon hidden xl:inline-flex"
        >
          <HelpCircle className="w-[18px] h-[18px]" strokeWidth={1.5} />
        </button>

        <button
          type="button"
          onClick={() => setActiveModal('settings')}
          title="Settings"
          aria-label="Chart Settings"
          className="tv-btn tv-btn-icon hidden min-[350px]:inline-flex !w-[32px] sm:!w-[34px]"
        >
          <Settings {...ICON} />
        </button>

        <button
          type="button"
          onClick={handleFullscreen}
          title="Fullscreen mode"
          aria-label="Toggle Fullscreen"
          className="tv-btn tv-btn-icon hidden sm:inline-flex"
        >
          {isFullscreen ? <Minimize {...ICON} /> : <Maximize {...ICON} />}
        </button>

        <div className="relative hidden sm:flex items-center h-full">
          <button
            type="button"
            onClick={() => setOpenMenu(openMenu === 'camera' ? null : 'camera')}
            title="Take a snapshot"
            aria-label="Take Chart Snapshot"
            className={`tv-btn tv-btn-icon ${openMenu === 'camera' ? 'bg-[#2E2E2E]' : ''}`}
          >
            <Camera {...ICON} />
          </button>

          {openMenu === 'camera' && (
            <div className="tv-menu absolute top-full right-0 mt-1 w-56 z-50">
              <button
                type="button"
                onClick={() => {
                  onSnapshot('download');
                  setOpenMenu(null);
                }}
                className="tv-menu-item"
              >
                Download image
              </button>
              <button
                type="button"
                onClick={() => {
                  onSnapshot('clipboard');
                  setOpenMenu(null);
                }}
                className="tv-menu-item"
              >
                Copy image
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          data-testid="toolbar-trade-btn"
          onClick={() => setOrderPanelOpen(!orderPanelOpen)}
          className={`ml-0.5 sm:ml-1.5 h-[28px] sm:h-[30px] px-2 sm:px-3.5 rounded-md text-[12.5px] sm:text-[14px] font-medium whitespace-nowrap transition-colors ${
            orderPanelOpen
              ? 'bg-[#1E53E5] text-white'
              : 'bg-[#2962FF] text-white hover:bg-[#1E53E5]'
          }`}
        >
          Trade
        </button>

        <button
          type="button"
          onClick={() => setRightSidebarOpen(!rightSidebarOpen)}
          title="Toggle watchlist"
          aria-label="Toggle Right Sidebar"
          className={`tv-btn tv-btn-icon !w-[32px] sm:!w-[34px] md:hidden relative ${rightSidebarOpen ? '!text-[#2962FF]' : ''}`}
        >
          <PanelRight {...ICON} />
          {activeAlertsCount > 0 && (
            <span className="sm:hidden absolute top-1.5 right-1 w-2 h-2 rounded-full bg-[#F7A600]" />
          )}
        </button>

        {/* Mobile Quick Actions Overflow Menu */}
        <div className="relative sm:hidden flex items-center h-full">
          <button
            type="button"
            onClick={() => setOpenMenu(openMenu === 'mobileMore' ? null : 'mobileMore')}
            aria-label="More Actions"
            className={`tv-btn tv-btn-icon !w-[30px] relative ${openMenu === 'mobileMore' ? 'bg-[#2E2E2E]' : ''}`}
          >
            <MoreVertical className="w-[18px] h-[18px]" strokeWidth={1.6} />
            {activeProfileUsername && profileSyncStatus === 'error' && (
              <span className="min-[440px]:hidden absolute top-1.5 right-1 w-2 h-2 rounded-full bg-[#F23645]" />
            )}
          </button>

          {openMenu === 'mobileMore' && (
            <div className="tv-menu absolute top-full right-0 mt-1 w-52 z-50">
              <button
                type="button"
                onClick={() => {
                  setOpenMenu(null);
                  setActiveModal('profile');
                }}
                className="tv-menu-item"
              >
                <User className="w-4 h-4 text-[#2962FF]" />
                <span>{activeProfileUsername ? `@${activeProfileUsername}` : 'Team Profile'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpenMenu(null);
                  setActiveModal('settings');
                }}
                className="tv-menu-item"
              >
                <Settings className="w-4 h-4 text-[#9598A1]" />
                <span>Chart Settings</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpenMenu(null);
                  setRightSidebarTab('alerts');
                  setRightSidebarOpen(true);
                }}
                className="tv-menu-item justify-between"
              >
                <span className="flex items-center gap-2.5">
                  <Bell className="w-4 h-4 text-[#F7A600]" />
                  <span>Price Alerts</span>
                </span>
                {activeAlertsCount > 0 && (
                  <span className="text-[11px] text-[#F7A600] font-semibold">{activeAlertsCount}</span>
                )}
              </button>
              {!isBlindHidden && (
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    openGoToDate();
                  }}
                  className="tv-menu-item"
                >
                  <Calendar className="w-4 h-4 text-[#9598A1]" />
                  <span>Go to Date</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setOpenMenu(null);
                  onSnapshot('download');
                }}
                className="tv-menu-item"
              >
                <Camera className="w-4 h-4 text-[#9598A1]" />
                <span>Download Snapshot</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpenMenu(null);
                  setActiveModal('data_manager');
                }}
                className="tv-menu-item"
              >
                <Database className="w-4 h-4 text-[#089981]" />
                <span>Market Data</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpenMenu(null);
                  setActiveModal('shortcuts');
                }}
                className="tv-menu-item"
              >
                <HelpCircle className="w-4 h-4 text-[#9598A1]" />
                <span>Shortcuts</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
