import React from 'react';
import {
  Activity,
  ArrowUpDown,
  BarChart3,
  BookOpen,
  Code2,
  Database,
  FileSpreadsheet,
  Layers,
  List,
  Settings,
  TrendingUp,
} from 'lucide-react';
import { useTradingStore } from '../store/useTradingStore';

export const RightToolRail: React.FC = () => {
  const rightSidebarOpen = useTradingStore((s) => s.rightSidebarOpen);
  const rightSidebarTab = useTradingStore((s) => s.rightSidebarTab);
  const orderPanelOpen = useTradingStore((s) => s.orderPanelOpen);
  const bottomDrawerOpen = useTradingStore((s) => s.bottomDrawerOpen);
  const bottomDrawerTab = useTradingStore((s) => s.bottomDrawerTab);
  const marketDbSync = useTradingStore((s) => s.marketDbSync);
  const positionsCount = useTradingStore((s) => s.positions.length + s.pendingOrders.length);

  const setRightSidebarOpen = useTradingStore((s) => s.setRightSidebarOpen);
  const setRightSidebarTab = useTradingStore((s) => s.setRightSidebarTab);
  const setOrderPanelOpen = useTradingStore((s) => s.setOrderPanelOpen);
  const setBottomDrawerOpen = useTradingStore((s) => s.setBottomDrawerOpen);
  const setBottomDrawerTab = useTradingStore((s) => s.setBottomDrawerTab);
  const setActiveModal = useTradingStore((s) => s.setActiveModal);

  const toggleRightTab = (tab: 'watchlist' | 'object_tree' | 'data_window') => {
    if (rightSidebarOpen && rightSidebarTab === tab) {
      setRightSidebarOpen(false);
    } else {
      setRightSidebarTab(tab);
      setRightSidebarOpen(true);
    }
  };

  const toggleBottomTab = (tab: 'positions' | 'journal' | 'analytics' | 'strategy') => {
    if (bottomDrawerOpen && bottomDrawerTab === tab) {
      setBottomDrawerOpen(false);
    } else {
      setBottomDrawerTab(tab);
      setBottomDrawerOpen(true);
    }
  };

  const railBtn = (active: boolean) =>
    `relative w-9 h-9 rounded-md flex items-center justify-center transition-colors shrink-0 ${
      active
        ? 'text-[#2962FF] bg-[#2962FF]/15'
        : 'text-[#D1D4DC] hover:bg-[#2A2E39] hover:text-white'
    }`;

  return (
    <aside
      aria-label="Right Tool Rail"
      className="hidden md:flex w-[44px] shrink-0 bg-[#131722] flex-col items-center py-1.5 gap-1 select-none z-20"
    >
      {/* Primary Right-Sidebar Panels (Matching TradingView Far-Right Rail) */}
      <button
        type="button"
        onClick={() => toggleRightTab('watchlist')}
        title="Watchlist, details, and specs"
        aria-label="Watchlist and details"
        className={railBtn(rightSidebarOpen && rightSidebarTab === 'watchlist')}
      >
        <List className="w-[18px] h-[18px]" strokeWidth={1.65} />
      </button>

      <button
        type="button"
        onClick={() => toggleRightTab('object_tree')}
        title="Object tree"
        aria-label="Object tree"
        className={railBtn(rightSidebarOpen && rightSidebarTab === 'object_tree')}
      >
        <Layers className="w-[18px] h-[18px]" strokeWidth={1.65} />
      </button>

      <button
        type="button"
        onClick={() => toggleRightTab('data_window')}
        title="Data window"
        aria-label="Data window"
        className={railBtn(rightSidebarOpen && rightSidebarTab === 'data_window')}
      >
        <FileSpreadsheet className="w-[18px] h-[18px]" strokeWidth={1.65} />
      </button>

      <div className="w-6 h-px bg-[#2A2E39] my-1 shrink-0" />

      {/* Trading & Strategy Tools */}
      <button
        type="button"
        onClick={() => setOrderPanelOpen(!orderPanelOpen)}
        title="Order panel (DOM / Risk Calculator)"
        aria-label="Order panel"
        className={railBtn(orderPanelOpen)}
      >
        <ArrowUpDown className="w-[18px] h-[18px]" strokeWidth={1.65} />
      </button>

      <button
        type="button"
        onClick={() => toggleBottomTab('positions')}
        title="Trading panel (Positions & Orders)"
        aria-label="Trading panel"
        className={railBtn(bottomDrawerOpen && bottomDrawerTab === 'positions')}
      >
        <TrendingUp className="w-[18px] h-[18px]" strokeWidth={1.65} />
        {positionsCount > 0 && (
          <span className="absolute top-1 right-1 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[#2962FF] text-white text-[9px] font-mono font-bold flex items-center justify-center leading-none">
            {positionsCount}
          </span>
        )}
      </button>

      <button
        type="button"
        onClick={() => toggleBottomTab('strategy')}
        title="Strategy Tester & Pine Editor"
        aria-label="Strategy Tester"
        className={railBtn(bottomDrawerOpen && bottomDrawerTab === 'strategy')}
      >
        <Code2 className="w-[18px] h-[18px]" strokeWidth={1.65} />
      </button>

      <button
        type="button"
        onClick={() => toggleBottomTab('journal')}
        title="Trade Journal"
        aria-label="Trade Journal"
        className={railBtn(bottomDrawerOpen && bottomDrawerTab === 'journal')}
      >
        <BookOpen className="w-[18px] h-[18px]" strokeWidth={1.65} />
      </button>

      <button
        type="button"
        onClick={() => toggleBottomTab('analytics')}
        title="Performance Summary"
        aria-label="Performance Summary"
        className={railBtn(bottomDrawerOpen && bottomDrawerTab === 'analytics')}
      >
        <BarChart3 className="w-[18px] h-[18px]" strokeWidth={1.65} />
      </button>

      <div className="w-6 h-px bg-[#2A2E39] my-1 shrink-0" />

      {/* Indicators & Historical Data DB */}
      <button
        type="button"
        onClick={() => setActiveModal('indicators')}
        title="Indicators, metrics, and strategies"
        aria-label="Indicators library"
        className={railBtn(false)}
      >
        <Activity className="w-[18px] h-[18px]" strokeWidth={1.65} />
      </button>

      <button
        type="button"
        onClick={() => setActiveModal('data_importer')}
        title={
          marketDbSync.status === 'syncing'
            ? `Syncing all 6 markets (${marketDbSync.completedSymbols}/${marketDbSync.totalSymbols})...`
            : '3-Year Local Database & Feed Connectors'
        }
        aria-label="Local Historical Database"
        className={railBtn(false)}
      >
        <Database
          className={`w-[18px] h-[18px] ${
            marketDbSync.status === 'syncing' ? 'text-[#2962FF]' : ''
          }`}
          strokeWidth={1.65}
        />
      </button>

      {/* Bottom Settings Trigger */}
      <div className="mt-auto pt-2 border-t border-[#2A2E39] w-full flex flex-col items-center">
        <button
          type="button"
          onClick={() => setActiveModal('settings')}
          title="Chart settings"
          aria-label="Chart settings"
          className={railBtn(false)}
        >
          <Settings className="w-[18px] h-[18px]" strokeWidth={1.65} />
        </button>
      </div>
    </aside>
  );
};
