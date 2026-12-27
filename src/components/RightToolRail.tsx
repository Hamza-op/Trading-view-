import React from 'react';
import {
  Activity,
  ArrowUpDown,
  BarChart3,
  Bell,
  BookOpen,
  Code2,
  Database,
  FileSpreadsheet,
  Layers,
  List,
  NotebookPen,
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
  const serverDatasets = useTradingStore((s) => s.serverDatasets);
  const positionsCount = useTradingStore((s) => s.positions.length + s.pendingOrders.length);
  const activeAlertsCount = useTradingStore((s) => s.alerts.filter((a) => a.active).length);
  const savedRunsCount = useTradingStore((s) => s.savedRuns.length);

  const setRightSidebarOpen = useTradingStore((s) => s.setRightSidebarOpen);
  const setRightSidebarTab = useTradingStore((s) => s.setRightSidebarTab);
  const setOrderPanelOpen = useTradingStore((s) => s.setOrderPanelOpen);
  const setBottomDrawerOpen = useTradingStore((s) => s.setBottomDrawerOpen);
  const setBottomDrawerTab = useTradingStore((s) => s.setBottomDrawerTab);
  const setActiveModal = useTradingStore((s) => s.setActiveModal);
  const workspaceView = useTradingStore((s) => s.workspaceView);
  const setWorkspaceView = useTradingStore((s) => s.setWorkspaceView);

  const syncedRealCount = Object.values(serverDatasets).filter((d) => (d?.barCount ?? 0) > 0).length;

  const toggleRightTab = (tab: 'watchlist' | 'alerts' | 'object_tree' | 'data_window') => {
    if (rightSidebarOpen && rightSidebarTab === tab) {
      setRightSidebarOpen(false);
    } else {
      setRightSidebarTab(tab);
      setRightSidebarOpen(true);
    }
  };

  const toggleBottomTab = (tab: 'positions' | 'journal' | 'analytics' | 'runs' | 'strategy') => {
    if (bottomDrawerOpen && bottomDrawerTab === tab) {
      setBottomDrawerOpen(false);
    } else {
      setBottomDrawerTab(tab);
      setBottomDrawerOpen(true);
    }
  };

  const railBtn = (active: boolean) =>
    `relative w-9 h-9 rounded flex items-center justify-center transition-colors shrink-0 ${
      active
        ? 'text-[#2962FF] bg-[#2E2E2E]'
        : 'text-[#DBDBDB] hover:bg-[#2E2E2E] hover:text-[#F2F2F2]'
    }`;

  const iconProps = { className: 'w-[19px] h-[19px]', strokeWidth: 1.5 } as const;

  return (
    <aside
      aria-label="Right Tool Rail"
      className="hidden md:flex w-[45px] shrink-0 bg-[#0F0F0F] flex-col items-center py-1.5 gap-1 select-none z-20"
    >
      {/* Primary Right-Sidebar Panels */}
      <button
        type="button"
        onClick={() => toggleRightTab('watchlist')}
        title="Watchlist and details"
        aria-label="Watchlist and details"
        className={railBtn(rightSidebarOpen && rightSidebarTab === 'watchlist')}
      >
        <List {...iconProps} />
      </button>

      <button
        type="button"
        onClick={() => toggleRightTab('alerts')}
        title="Alerts (Alt+A)"
        aria-label="Price alerts"
        className={railBtn(rightSidebarOpen && rightSidebarTab === 'alerts')}
      >
        <Bell {...iconProps} />
        {activeAlertsCount > 0 && (
          <span className="absolute top-1 right-1 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[#F7A600] text-[#0F0F0F] text-[10px] font-semibold tabular-nums flex items-center justify-center leading-none">
            {activeAlertsCount}
          </span>
        )}
      </button>

      <button
        type="button"
        onClick={() => toggleRightTab('object_tree')}
        title="Object tree"
        aria-label="Object tree"
        className={railBtn(rightSidebarOpen && rightSidebarTab === 'object_tree')}
      >
        <Layers {...iconProps} />
      </button>

      <button
        type="button"
        onClick={() => toggleRightTab('data_window')}
        title="Data window"
        aria-label="Data window"
        className={railBtn(rightSidebarOpen && rightSidebarTab === 'data_window')}
      >
        <FileSpreadsheet {...iconProps} />
      </button>

      <div className="w-6 h-px bg-[#2E2E2E] my-1 shrink-0" />

      {/* Trading & Strategy Tools */}
      <button
        type="button"
        onClick={() => setOrderPanelOpen(!orderPanelOpen)}
        title="Order panel"
        aria-label="Order panel"
        className={railBtn(orderPanelOpen)}
      >
        <ArrowUpDown {...iconProps} />
      </button>

      <button
        type="button"
        onClick={() => toggleBottomTab('positions')}
        title="Trading panel"
        aria-label="Trading panel"
        className={railBtn(bottomDrawerOpen && bottomDrawerTab === 'positions')}
      >
        <TrendingUp {...iconProps} />
        {positionsCount > 0 && (
          <span className="absolute top-1 right-1 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[#2962FF] text-white text-[10px] font-medium tabular-nums flex items-center justify-center leading-none">
            {positionsCount}
          </span>
        )}
      </button>

      <button
        type="button"
        onClick={() => toggleBottomTab('strategy')}
        title="Strategy Tester"
        aria-label="Strategy Tester"
        className={railBtn(bottomDrawerOpen && bottomDrawerTab === 'strategy')}
      >
        <Code2 {...iconProps} />
      </button>

      <button
        type="button"
        onClick={() => toggleBottomTab('journal')}
        title="Trade Journal"
        aria-label="Trade Journal"
        className={railBtn(bottomDrawerOpen && bottomDrawerTab === 'journal')}
      >
        <BookOpen {...iconProps} />
      </button>

      <button
        type="button"
        onClick={() => toggleBottomTab('analytics')}
        title="Performance Summary"
        aria-label="Performance Summary"
        className={railBtn(bottomDrawerOpen && bottomDrawerTab === 'analytics')}
      >
        <BarChart3 {...iconProps} />
        {savedRunsCount > 0 && <span className="sr-only">{savedRunsCount} saved runs</span>}
      </button>

      <button
        type="button"
        onClick={() => setWorkspaceView(workspaceView === 'chart' ? 'split' : 'chart')}
        title="Studio Notebook & Playbook (Alt+N)"
        aria-label="Studio Notebook"
        className={railBtn(workspaceView !== 'chart')}
      >
        <NotebookPen {...iconProps} />
      </button>

      <div className="w-6 h-px bg-[#2E2E2E] my-1 shrink-0" />

      {/* Indicators & Market Data */}
      <button
        type="button"
        onClick={() => setActiveModal('indicators')}
        title="Indicators, metrics, and strategies"
        aria-label="Indicators library"
        className={railBtn(false)}
      >
        <Activity {...iconProps} />
      </button>

      <button
        type="button"
        onClick={() => setActiveModal('data_manager')}
        title={`Market data (${syncedRealCount} synced)`}
        aria-label="Market Data Manager"
        className={railBtn(false)}
      >
        <Database {...iconProps} />
      </button>

      {/* Bottom Settings Trigger */}
      <div className="mt-auto pt-1.5 border-t border-[#2E2E2E] w-full flex flex-col items-center">
        <button
          type="button"
          onClick={() => setActiveModal('settings')}
          title="Chart settings"
          aria-label="Chart settings"
          className={railBtn(false)}
        >
          <Settings {...iconProps} />
        </button>
      </div>
    </aside>
  );
};
