import React, { useState, useRef, useEffect } from 'react';
import {
  Activity,
  ArrowLeftRight,
  Calendar,
  Camera,
  CandlestickChart,
  ChevronDown,
  CloudCheck,
  Database,
  LayoutGrid,
  Maximize2,
  Menu,
  Minimize2,
  PanelRight,
  Redo2,
  Rewind,
  Search,
  Settings,
  Star,
  Undo2,
} from 'lucide-react';
import { ChartType, LayoutMode, Timeframe } from '../data/types';
import { TIMEFRAMES, getDisplayTicker } from '../data/instruments';
import { useTradingStore } from '../store/useTradingStore';

interface TopToolbarProps {
  onSnapshot: (mode: 'download' | 'clipboard') => void;
}

const CHART_TYPES: Array<{ id: ChartType; label: string }> = [
  { id: 'candles', label: 'Candles' },
  { id: 'hollow_candles', label: 'Hollow candles' },
  { id: 'heikin_ashi', label: 'Heikin Ashi' },
  { id: 'bars', label: 'Bars' },
  { id: 'line', label: 'Line' },
  { id: 'area', label: 'Area' },
  { id: 'baseline', label: 'Baseline' },
  { id: 'renko', label: 'Renko' },
];

const LAYOUT_OPTIONS: Array<{ id: LayoutMode; label: string; desc: string }> = [
  { id: '1', label: '1 Chart', desc: 'Single Fullscreen' },
  { id: '2h', label: '2 Split Vertical', desc: 'HTF Left / LTF Right' },
  { id: '2v', label: '2 Split Horizontal', desc: 'Top / Bottom' },
  { id: '3', label: '3 Charts', desc: '1 Large Left + 2 Right' },
  { id: '4', label: '4 Charts Grid', desc: '2×2 Multi-Symbol Grid' },
];

export const TopToolbar: React.FC<TopToolbarProps> = ({ onSnapshot }) => {
  const panes = useTradingStore((s) => s.panes);
  const activePaneId = useTradingStore((s) => s.activePaneId);
  const favoriteTimeframes = useTradingStore((s) => s.favoriteTimeframes);
  const layoutMode = useTradingStore((s) => s.layoutMode);
  const syncSymbol = useTradingStore((s) => s.syncSymbol);
  const syncCrosshair = useTradingStore((s) => s.syncCrosshair);
  const syncTime = useTradingStore((s) => s.syncTime);
  const syncDrawings = useTradingStore((s) => s.syncDrawings);
  const replayActive = useTradingStore((s) => s.replayActive);
  const undoStack = useTradingStore((s) => s.undoStack);
  const redoStack = useTradingStore((s) => s.redoStack);
  const rightSidebarOpen = useTradingStore((s) => s.rightSidebarOpen);
  const orderPanelOpen = useTradingStore((s) => s.orderPanelOpen);
  const marketDbSync = useTradingStore((s) => s.marketDbSync);

  const setActiveModal = useTradingStore((s) => s.setActiveModal);
  const setPaneTimeframe = useTradingStore((s) => s.setPaneTimeframe);
  const toggleFavoriteTimeframe = useTradingStore((s) => s.toggleFavoriteTimeframe);
  const setPaneChartType = useTradingStore((s) => s.setPaneChartType);
  const togglePaneInvertJpyUsd = useTradingStore((s) => s.togglePaneInvertJpyUsd);
  const toggleReplayMode = useTradingStore((s) => s.toggleReplayMode);
  const openGoToDate = useTradingStore((s) => s.openGoToDate);
  const undo = useTradingStore((s) => s.undo);
  const redo = useTradingStore((s) => s.redo);
  const setLayoutMode = useTradingStore((s) => s.setLayoutMode);
  const toggleSyncFlag = useTradingStore((s) => s.toggleSyncFlag);
  const setRightSidebarOpen = useTradingStore((s) => s.setRightSidebarOpen);
  const setOrderPanelOpen = useTradingStore((s) => s.setOrderPanelOpen);

  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];
  const displayTicker = getDisplayTicker(activePane.symbol, activePane.invertJpyUsd);

  const [openMenu, setOpenMenu] = useState<null | 'tf' | 'chartType' | 'layout' | 'camera'>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const handleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen?.().then(() => setIsFullscreen(false)).catch(() => {});
    }
  };

  return (
    <header
      ref={barRef}
      className="h-[38px] shrink-0 bg-[#131722] flex items-center justify-between px-1.5 sm:px-2 gap-1 select-none z-30"
    >
      {/* Left Cluster: Menu, Symbol Search, Timeframe, Chart Style, Indicators, Replay, Go to Date, Undo/Redo */}
      <div className="flex items-center gap-0.5 min-w-0">
        {/* TradingView-style Main Menu Trigger */}
        <button
          type="button"
          onClick={() => setActiveModal('settings')}
          title="Workspace Settings & Preferences"
          aria-label="Workspace menu"
          className="hidden sm:inline-flex w-8 h-8 rounded hover:bg-[#2A2E39] items-center justify-center text-[#D1D4DC] shrink-0 transition-colors"
        >
          <Menu className="w-[17px] h-[17px]" strokeWidth={1.75} />
        </button>

        {/* Symbol Search Trigger */}
        <button
          type="button"
          onClick={() => setActiveModal('symbol_search')}
          title="Symbol Search (Ctrl+K)"
          className="flex items-center gap-1.5 px-2 sm:px-2.5 h-8 rounded hover:bg-[#2A2E39] text-[#F0F3FA] font-semibold text-[13px] tracking-tight whitespace-nowrap shrink-0 transition-colors"
        >
          <Search className="w-3.5 h-3.5 text-[#D1D4DC] shrink-0" strokeWidth={2} />
          <span>{displayTicker}</span>
        </button>

        {/* USD/JPY <-> JPY/USD One-Click Invert Toggle */}
        {activePane.symbol === 'USDJPY' && (
          <button
            type="button"
            onClick={() => togglePaneInvertJpyUsd(activePane.id)}
            title="Invert USD/JPY to JPY/USD"
            className={`hidden sm:flex items-center gap-1 px-2 h-7 rounded text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
              activePane.invertJpyUsd
                ? 'bg-[#2962FF] text-white'
                : 'bg-[#2A2E39]/70 text-[#D1D4DC] hover:bg-[#2A2E39]'
            }`}
          >
            <ArrowLeftRight className="w-3 h-3" />
            <span>{activePane.invertJpyUsd ? 'JPY/USD' : 'Invert'}</span>
          </button>
        )}

        <div className="hidden sm:block w-px h-[22px] bg-[#2A2E39] mx-1 shrink-0" />

        {/* Favorite Timeframes Strip */}
        <div className="flex items-center gap-0.5 shrink-0">
          <div className="hidden md:flex items-center gap-0.5">
            {TIMEFRAMES.filter((tf) => favoriteTimeframes.includes(tf)).map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => setPaneTimeframe(activePane.id, tf)}
                className={`px-2 h-8 rounded text-[13px] font-medium whitespace-nowrap transition-colors ${
                  activePane.timeframe === tf
                    ? 'text-[#2962FF] bg-[#2962FF]/12 font-semibold'
                    : 'text-[#D1D4DC] hover:bg-[#2A2E39] hover:text-white'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>

          {/* All Timeframes Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu(openMenu === 'tf' ? null : 'tf')}
              aria-label="Select Timeframe"
              className="flex items-center gap-0.5 px-1.5 h-8 rounded hover:bg-[#2A2E39] text-[#D1D4DC] text-[13px] font-medium whitespace-nowrap transition-colors"
            >
              <span
                className={`text-[#2962FF] font-semibold mr-0.5 ${
                  favoriteTimeframes.includes(activePane.timeframe) ? 'md:hidden' : ''
                }`}
              >
                {activePane.timeframe}
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-[#787B86]" />
            </button>

            {openMenu === 'tf' && (
              <div className="fixed mt-1 w-44 bg-[#1E222D] border border-[#2A2E39] rounded-md shadow-2xl py-1 z-50">
                <div className="px-3 py-1 text-[10px] font-semibold text-[#787B86] uppercase tracking-wider">
                  Minutes &amp; Hours
                </div>
                {(['1m', '3m', '5m', '15m', '1H', '4H'] as Timeframe[]).map((tf) => (
                  <div
                    key={tf}
                    className="flex items-center justify-between px-3 py-1.5 hover:bg-[#2A2E39] text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setPaneTimeframe(activePane.id, tf);
                        setOpenMenu(null);
                      }}
                      className={`flex-1 text-left ${
                        activePane.timeframe === tf ? 'text-[#2962FF] font-semibold' : 'text-[#D1D4DC]'
                      }`}
                    >
                      {tf}
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleFavoriteTimeframe(tf)}
                      aria-label={`Pin ${tf}`}
                      className="p-0.5 text-[#787B86] hover:text-[#FBC02D]"
                    >
                      <Star
                        className={`w-3.5 h-3.5 ${
                          favoriteTimeframes.includes(tf) ? 'fill-[#FBC02D] text-[#FBC02D]' : ''
                        }`}
                      />
                    </button>
                  </div>
                ))}
                <div className="border-t border-[#2A2E39] my-1" />
                <div className="px-3 py-1 text-[10px] font-semibold text-[#787B86] uppercase tracking-wider">
                  Days &amp; Months
                </div>
                {(['1D', '1W', '1M'] as Timeframe[]).map((tf) => (
                  <div
                    key={tf}
                    className="flex items-center justify-between px-3 py-1.5 hover:bg-[#2A2E39] text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setPaneTimeframe(activePane.id, tf);
                        setOpenMenu(null);
                      }}
                      className={`flex-1 text-left ${
                        activePane.timeframe === tf ? 'text-[#2962FF] font-semibold' : 'text-[#D1D4DC]'
                      }`}
                    >
                      {tf}
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleFavoriteTimeframe(tf)}
                      aria-label={`Pin ${tf}`}
                      className="p-0.5 text-[#787B86] hover:text-[#FBC02D]"
                    >
                      <Star
                        className={`w-3.5 h-3.5 ${
                          favoriteTimeframes.includes(tf) ? 'fill-[#FBC02D] text-[#FBC02D]' : ''
                        }`}
                      />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="hidden sm:block w-px h-[22px] bg-[#2A2E39] mx-1 shrink-0" />

        {/* Chart Style (Candlestick Icon + Chevron matching TradingView) */}
        <div className="relative hidden sm:block shrink-0">
          <button
            type="button"
            onClick={() => setOpenMenu(openMenu === 'chartType' ? null : 'chartType')}
            title="Chart Style"
            aria-label="Chart Type"
            className="flex items-center gap-0.5 px-2 h-8 rounded hover:bg-[#2A2E39] text-[#D1D4DC] hover:text-white text-[13px] whitespace-nowrap transition-colors"
          >
            <CandlestickChart className="w-[18px] h-[18px]" strokeWidth={1.65} />
            <ChevronDown className="w-3 h-3 text-[#787B86]" />
          </button>

          {openMenu === 'chartType' && (
            <div className="fixed mt-1 w-44 bg-[#1E222D] border border-[#2A2E39] rounded-md shadow-2xl py-1 z-50">
              {CHART_TYPES.map((ct) => (
                <button
                  key={ct.id}
                  type="button"
                  onClick={() => {
                    setPaneChartType(activePane.id, ct.id);
                    setOpenMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 text-xs hover:bg-[#2A2E39] transition-colors ${
                    activePane.chartType === ct.id
                      ? 'text-[#2962FF] font-semibold bg-[#2962FF]/10'
                      : 'text-[#D1D4DC]'
                  }`}
                >
                  {ct.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="hidden sm:block w-px h-[22px] bg-[#2A2E39] mx-1 shrink-0" />

        {/* Indicators Modal Trigger */}
        <button
          type="button"
          onClick={() => setActiveModal('indicators')}
          title="Indicators, metrics, and strategies (MSNR / SMC / ICT / CRT / LIT)"
          aria-label="Indicators"
          className="flex items-center gap-1.5 px-2 sm:px-2.5 h-8 rounded hover:bg-[#2A2E39] text-[#D1D4DC] hover:text-white text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors"
        >
          <Activity className="w-[17px] h-[17px]" strokeWidth={1.7} />
          <span className="hidden md:inline">Indicators</span>
        </button>

        <div className="hidden sm:block w-px h-[22px] bg-[#2A2E39] mx-1 shrink-0" />

        {/* Bar Replay Toggle (TradingView Iconic Double-Chevron Rewind << Replay) */}
        <button
          type="button"
          data-testid="toolbar-replay-btn"
          onClick={toggleReplayMode}
          title="Bar Replay (Rewind up to 3 Years)"
          className={`flex items-center gap-1.5 px-2 sm:px-2.5 h-8 rounded text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors ${
            replayActive
              ? 'bg-[#2962FF] text-white'
              : 'hover:bg-[#2A2E39] text-[#D1D4DC] hover:text-white'
          }`}
        >
          <Rewind className="w-[16px] h-[16px]" strokeWidth={1.8} />
          <span className="hidden sm:inline">Replay</span>
        </button>

        {/* Direct Go to Date (3Y Rewind Picker — 1 tap on mobile & desktop) */}
        <button
          type="button"
          data-testid="toolbar-goto-date-btn"
          onClick={openGoToDate}
          title="Go to Past Date (Rewind up to 3 Years · Alt+G)"
          aria-label="Go to Date"
          className="flex items-center gap-1 px-1.5 sm:px-2 h-8 rounded hover:bg-[#2A2E39] text-[#D1D4DC] hover:text-white text-[12px] whitespace-nowrap shrink-0 transition-colors"
        >
          <Calendar className="w-[15px] h-[15px]" strokeWidth={1.75} />
          <span className="hidden xl:inline">Go to</span>
        </button>

        <div className="hidden lg:block w-px h-[22px] bg-[#2A2E39] mx-1 shrink-0" />

        {/* Undo / Redo */}
        <button
          type="button"
          onClick={undo}
          disabled={undoStack.length === 0}
          title="Undo (Ctrl+Z)"
          aria-label="Undo"
          className="hidden lg:inline-flex w-8 h-8 items-center justify-center rounded hover:bg-[#2A2E39] text-[#D1D4DC] disabled:opacity-30 shrink-0 transition-colors"
        >
          <Undo2 className="w-[16px] h-[16px]" strokeWidth={1.65} />
        </button>
        <button
          type="button"
          onClick={redo}
          disabled={redoStack.length === 0}
          title="Redo (Ctrl+Y)"
          aria-label="Redo"
          className="hidden lg:inline-flex w-8 h-8 items-center justify-center rounded hover:bg-[#2A2E39] text-[#D1D4DC] disabled:opacity-30 shrink-0 transition-colors"
        >
          <Redo2 className="w-[16px] h-[16px]" strokeWidth={1.65} />
        </button>
      </div>

      {/* Right Cluster (Exact TradingView Layout: Multi-Chart, Save/DB, Search, Settings, Fullscreen, Camera, Trade) */}
      <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
        {/* Multi-Chart Split Layout */}
        <div className="relative hidden sm:block">
          <button
            type="button"
            onClick={() => setOpenMenu(openMenu === 'layout' ? null : 'layout')}
            title="Layout setup & sync"
            aria-label="Multi-Chart Layout"
            className={`w-8 h-8 rounded flex items-center justify-center hover:bg-[#2A2E39] transition-colors ${
              layoutMode !== '1' ? 'text-[#2962FF]' : 'text-[#D1D4DC] hover:text-white'
            }`}
          >
            <LayoutGrid className="w-[17px] h-[17px]" strokeWidth={1.65} />
          </button>

          {openMenu === 'layout' && (
            <div className="fixed right-24 mt-1 w-60 bg-[#1E222D] border border-[#2A2E39] rounded-md shadow-2xl p-2 z-50">
              <div className="text-[11px] font-semibold text-[#787B86] px-2 py-1">Chart Grid Layout</div>
              <div className="space-y-0.5">
                {LAYOUT_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setLayoutMode(opt.id);
                      setOpenMenu(null);
                    }}
                    className={`w-full flex items-center justify-between px-2 py-1.5 rounded text-xs ${
                      layoutMode === opt.id
                        ? 'bg-[#2962FF] text-white'
                        : 'text-[#D1D4DC] hover:bg-[#2A2E39]'
                    }`}
                  >
                    <span className="font-medium">{opt.label}</span>
                    <span className="text-[10px] opacity-75">{opt.desc}</span>
                  </button>
                ))}
              </div>

              <div className="border-t border-[#2A2E39] my-2" />
              <div className="text-[11px] font-semibold text-[#787B86] px-2 py-1">Sync in Layout</div>
              {(
                [
                  ['syncSymbol', 'Symbol Sync', syncSymbol],
                  ['syncCrosshair', 'Crosshair Sync', syncCrosshair],
                  ['syncTime', 'Time Range Sync', syncTime],
                  ['syncDrawings', 'Drawing Sync', syncDrawings],
                ] as const
              ).map(([key, label, checked]) => (
                <label
                  key={key}
                  className="flex items-center justify-between px-2 py-1 text-xs text-[#D1D4DC] hover:bg-[#2A2E39] rounded cursor-pointer"
                >
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleSyncFlag(key)}
                    className="accent-[#2962FF]"
                  />
                </label>
              ))}
            </div>
          )}
        </div>

        {/* Local 3Y Database & Save Status (TradingView "Save" slot) */}
        <button
          type="button"
          data-testid="db-sync-button"
          data-sync-status={marketDbSync.status}
          data-sync-count={marketDbSync.completedSymbols}
          onClick={() => setActiveModal('data_importer')}
          title={
            marketDbSync.status === 'syncing'
              ? `Downloading all 6 markets to IndexedDB (${marketDbSync.completedSymbols}/${marketDbSync.totalSymbols})...`
              : marketDbSync.status === 'ready'
              ? `All ${marketDbSync.totalSymbols} markets cached locally in IndexedDB (${marketDbSync.totalBarsSaved.toLocaleString()} bars)`
              : 'Historical Data Database, Importer & Connectors'
          }
          aria-label="Import Historical Data"
          className="relative flex items-center gap-1.5 px-2 h-8 rounded hover:bg-[#2A2E39] text-[#D1D4DC] hover:text-white text-[13px] font-medium whitespace-nowrap transition-colors"
        >
          {marketDbSync.status === 'ready' ? (
            <CloudCheck className="w-[17px] h-[17px] text-[#26A69A]" strokeWidth={1.75} />
          ) : (
            <Database
              className={`w-[16px] h-[16px] ${
                marketDbSync.status === 'syncing' ? 'text-[#2962FF]' : ''
              }`}
              strokeWidth={1.7}
            />
          )}
          <span className="hidden lg:inline">
            {marketDbSync.status === 'syncing'
              ? `DB ${marketDbSync.completedSymbols}/${marketDbSync.totalSymbols}`
              : 'Saved'}
          </span>
        </button>

        <div className="hidden sm:block w-px h-[22px] bg-[#2A2E39] mx-0.5 shrink-0" />

        {/* Quick Search */}
        <button
          type="button"
          onClick={() => setActiveModal('symbol_search')}
          title="Quick Search (Ctrl+K)"
          aria-label="Quick Search"
          className="hidden xl:inline-flex w-8 h-8 rounded items-center justify-center hover:bg-[#2A2E39] text-[#D1D4DC] hover:text-white transition-colors"
        >
          <Search className="w-[17px] h-[17px]" strokeWidth={1.65} />
        </button>

        {/* Chart Settings */}
        <button
          type="button"
          onClick={() => setActiveModal('settings')}
          title="Chart Settings"
          aria-label="Chart Settings"
          className="w-8 h-8 rounded flex items-center justify-center hover:bg-[#2A2E39] text-[#D1D4DC] hover:text-white transition-colors"
        >
          <Settings className="w-[17px] h-[17px]" strokeWidth={1.65} />
        </button>

        {/* Fullscreen */}
        <button
          type="button"
          onClick={handleFullscreen}
          title="Fullscreen mode"
          aria-label="Toggle Fullscreen"
          className="hidden sm:inline-flex w-8 h-8 rounded items-center justify-center hover:bg-[#2A2E39] text-[#D1D4DC] hover:text-white transition-colors"
        >
          {isFullscreen ? (
            <Minimize2 className="w-[17px] h-[17px]" strokeWidth={1.65} />
          ) : (
            <Maximize2 className="w-[17px] h-[17px]" strokeWidth={1.65} />
          )}
        </button>

        {/* Camera Snapshot Menu */}
        <div className="relative hidden sm:block">
          <button
            type="button"
            onClick={() => setOpenMenu(openMenu === 'camera' ? null : 'camera')}
            title="Take a snapshot"
            aria-label="Take Chart Snapshot"
            className="w-8 h-8 rounded flex items-center justify-center hover:bg-[#2A2E39] text-[#D1D4DC] hover:text-white transition-colors"
          >
            <Camera className="w-[17px] h-[17px]" strokeWidth={1.65} />
          </button>

          {openMenu === 'camera' && (
            <div className="fixed right-16 mt-1 w-48 bg-[#1E222D] border border-[#2A2E39] rounded-md shadow-2xl py-1 z-50 text-xs">
              <button
                type="button"
                onClick={() => {
                  onSnapshot('download');
                  setOpenMenu(null);
                }}
                className="w-full text-left px-3 py-1.5 hover:bg-[#2A2E39] text-[#D1D4DC]"
              >
                Download Chart PNG
              </button>
              <button
                type="button"
                onClick={() => {
                  onSnapshot('clipboard');
                  setOpenMenu(null);
                }}
                className="w-full text-left px-3 py-1.5 hover:bg-[#2A2E39] text-[#D1D4DC]"
              >
                Copy Snapshot to Clipboard
              </button>
            </div>
          )}
        </div>

        {/* TradingView "Trade" Pill Action Button */}
        <button
          type="button"
          onClick={() => setOrderPanelOpen(!orderPanelOpen)}
          className={`flex items-center justify-center px-3 h-7 rounded-full text-[12px] font-semibold whitespace-nowrap ml-1 transition-colors ${
            orderPanelOpen
              ? 'bg-[#2962FF] text-white'
              : 'bg-[#2A2E39] text-[#F0F3FA] hover:bg-[#363A45]'
          }`}
        >
          Trade
        </button>

        {/* Mobile-only Right Sidebar Toggle (Desktop uses the Far-Right Tool Rail) */}
        <button
          type="button"
          onClick={() => setRightSidebarOpen(!rightSidebarOpen)}
          title="Toggle Watchlist & Details"
          aria-label="Toggle Right Sidebar"
          className={`md:hidden w-8 h-8 rounded flex items-center justify-center hover:bg-[#2A2E39] ${
            rightSidebarOpen ? 'text-[#2962FF]' : 'text-[#D1D4DC]'
          }`}
        >
          <PanelRight className="w-[17px] h-[17px]" strokeWidth={1.65} />
        </button>
      </div>
    </header>
  );
};
