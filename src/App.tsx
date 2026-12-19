import React, { Suspense, lazy, useCallback, useEffect, useRef } from 'react';
import { INSTRUMENTS, pipsToPrice } from './data/instruments';
import { startLiveFeedClient } from './data/liveFeedClient';
import { useTradingStore } from './store/useTradingStore';
import { ChartViewport } from './chart/ChartViewport';
import { TopToolbar } from './components/TopToolbar';
import { LeftDrawingToolbar } from './components/LeftDrawingToolbar';
import { FloatingFavoritesBar } from './components/FloatingFavoritesBar';
import { FloatingPropertiesBar } from './components/FloatingPropertiesBar';
import { RightToolRail } from './components/RightToolRail';
import { ReplayBar } from './components/ReplayBar';
import { ConfirmDialog } from './components/ConfirmDialog';

// Lazy-load heavy panels & modals so the initial chart paints fast
const BottomDrawer = lazy(() =>
  import('./components/BottomDrawer').then((m) => ({ default: m.BottomDrawer }))
);
const OrderPanel = lazy(() =>
  import('./components/OrderPanel').then((m) => ({ default: m.OrderPanel }))
);
const RightSidebar = lazy(() =>
  import('./components/RightSidebar').then((m) => ({ default: m.RightSidebar }))
);
const Modals = lazy(() =>
  import('./components/Modals').then((m) => ({ default: m.Modals }))
);
const DataManagerModal = lazy(() =>
  import('./components/DataManagerModal').then((m) => ({ default: m.DataManagerModal }))
);
const DrawingSettingsModal = lazy(() =>
  import('./components/DrawingSettingsModal').then((m) => ({ default: m.DrawingSettingsModal }))
);
const ShortcutsModal = lazy(() =>
  import('./components/ShortcutsModal').then((m) => ({ default: m.ShortcutsModal }))
);

export default function App() {
  const layoutMode = useTradingStore((s) => s.layoutMode);
  const panes = useTradingStore((s) => s.panes);
  const activePaneId = useTradingStore((s) => s.activePaneId);
  const toastMessage = useTradingStore((s) => s.toastMessage);
  const activeModal = useTradingStore((s) => s.activeModal);
  const editingDrawingSettingsId = useTradingStore((s) => s.editingDrawingSettingsId);
  const orderPanelOpen = useTradingStore((s) => s.orderPanelOpen);
  const rightSidebarOpen = useTradingStore((s) => s.rightSidebarOpen);

  const hydrateFromIndexedDB = useTradingStore((s) => s.hydrateFromIndexedDB);
  const showToast = useTradingStore((s) => s.showToast);

  const captureCallbacksRef = useRef<Record<string, () => string | null>>({});

  const registerCapture = useCallback((paneId: string, fn: () => string | null) => {
    captureCallbacksRef.current[paneId] = fn;
  }, []);

  const captureActiveChart = useCallback((): string | null => {
    const id = useTradingStore.getState().activePaneId;
    const fn = captureCallbacksRef.current[id] ?? Object.values(captureCallbacksRef.current)[0];
    return fn ? fn() : null;
  }, []);

  const handleSnapshot = useCallback(
    async (mode: 'download' | 'clipboard') => {
      const dataUrl = captureActiveChart();
      if (!dataUrl) {
        showToast('Chart snapshot unavailable');
        return;
      }
      if (mode === 'download') {
        const a = document.createElement('a');
        const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];
        a.href = dataUrl;
        a.download = `${activePane.symbol.replace(':', '_')}_${activePane.timeframe}_${Date.now()}.png`;
        a.click();
        showToast('Chart PNG snapshot downloaded');
      } else {
        try {
          const res = await fetch(dataUrl);
          const blob = await res.blob();
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          showToast('Snapshot copied to clipboard');
        } catch {
          showToast('Clipboard blocked — downloading PNG instead');
          const a = document.createElement('a');
          a.href = dataUrl;
          a.download = `quantreplay_snapshot_${Date.now()}.png`;
          a.click();
        }
      }
    },
    [captureActiveChart, panes, activePaneId, showToast]
  );

  // Hydrate IndexedDB, connect live market feed stream, & handle responsive sidebar on mobile
  useEffect(() => {
    void hydrateFromIndexedDB();
    const stopLiveFeed = startLiveFeedClient(
      (ticks) => useTradingStore.getState().applyLiveTicks(ticks),
      (connected) => useTradingStore.getState().setWsConnected(connected),
      () => {
        const st = useTradingStore.getState();
        const activePane = st.panes.find((p) => p.id === st.activePaneId) ?? st.panes[0];
        return activePane ? [activePane.symbol] : [];
      }
    );
    if (typeof window === 'undefined') {
      return () => stopLiveFeed();
    }
    const mq = window.matchMedia('(max-width: 767px)');
    const handleViewport = (matches: boolean) => {
      if (matches) {
        useTradingStore.getState().setRightSidebarOpen(false);
      }
    };
    handleViewport(mq.matches);
    const onChange = (e: MediaQueryListEvent) => handleViewport(e.matches);
    mq.addEventListener('change', onChange);
    return () => {
      stopLiveFeed();
      mq.removeEventListener('change', onChange);
    };
  }, [hydrateFromIndexedDB]);

  // Global Keyboard Shortcuts (forward-only replay, no ArrowLeft step backward)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      const st = useTradingStore.getState();

      // Esc closes dialogs/modals or resets tool to crosshair
      if (e.key === 'Escape') {
        if (st.confirmDialog) {
          e.preventDefault();
          st.closeConfirm();
          return;
        }
        if (st.editingDrawingSettingsId) {
          e.preventDefault();
          st.setEditingDrawingSettingsId(null);
          return;
        }
        if (st.activeModal) {
          e.preventDefault();
          st.setActiveModal(null);
          return;
        }
        if (st.replayDatePickerOpen) {
          e.preventDefault();
          st.setReplayDatePickerOpen(false);
          return;
        }
        if (st.activeTool !== 'crosshair') {
          st.setActiveTool('crosshair');
        } else if (st.selectedDrawingIds.length > 0 || st.selectedDrawingId) {
          st.selectDrawings([]);
        }
        return;
      }

      // Ctrl+K / Cmd+K -> Symbol Search (respects Blind Mode lock)
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (st.replayActive && st.blindMode && !st.blindRevealed) {
          st.showToast('Blind Mode active — reveal session before switching symbols');
          return;
        }
        st.setActiveModal('symbol_search');
        return;
      }

      if (isEditable) return;

      // ? -> Keyboard Shortcuts Cheat-Sheet
      if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        st.setActiveModal(st.activeModal === 'shortcuts' ? null : 'shortcuts');
        return;
      }

      // Shift+O -> Toggle Order Ticket
      if (e.shiftKey && e.key.toLowerCase() === 'o' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        st.setOrderPanelOpen(!st.orderPanelOpen);
        return;
      }

      // Undo / Redo
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        st.undo();
        return;
      }
      if (
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z')
      ) {
        e.preventDefault();
        st.redo();
        return;
      }

      // Clone selected drawing(s) (Ctrl+D / Cmd+D)
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        const selIds =
          st.selectedDrawingIds.length > 0
            ? st.selectedDrawingIds
            : st.selectedDrawingId
            ? [st.selectedDrawingId]
            : [];
        if (selIds.length > 0) {
          e.preventDefault();
          st.duplicateDrawings(selIds);
          return;
        }
      }

      // TradingView Drawing Hotkeys: Alt+T/H/J/V/C/F/R/P/L/S
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const k = e.key.toLowerCase();
        const altToolMap: Record<string, Parameters<typeof st.setActiveTool>[0]> = {
          t: 'trend_line',
          h: 'horizontal_line',
          j: 'horizontal_ray',
          v: 'vertical_line',
          c: 'cross_line',
          f: 'fib_retracement',
          r: 'rectangle',
          p: 'parallel_channel',
          l: 'long_position',
          s: 'short_position',
        };
        if (altToolMap[k]) {
          e.preventDefault();
          st.setActiveTool(altToolMap[k]);
          return;
        }
      }
      // Go-to-Date shortcut (Alt+G)
      if (e.altKey && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        if (st.replayActive && st.blindMode && !st.blindRevealed) {
          st.showToast('Blind Mode active — date picker is hidden until revealed');
          return;
        }
        st.openGoToDate();
        return;
      }

      // Price Alerts shortcut (Alt+A)
      if (e.altKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        st.setRightSidebarTab('alerts');
        st.setRightSidebarOpen(true);
        return;
      }

      // Delete selected drawing(s)
      if (e.key === 'Delete' || e.key === 'Backspace') {
        const selIds =
          st.selectedDrawingIds.length > 0
            ? st.selectedDrawingIds
            : st.selectedDrawingId
            ? [st.selectedDrawingId]
            : [];
        if (selIds.length > 0) {
          e.preventDefault();
          st.deleteDrawings(selIds);
          return;
        }
      }

      // Bar Replay playback hotkeys (strictly forward-only — no ArrowLeft!)
      if (st.replayActive) {
        if (e.code === 'Space') {
          e.preventDefault();
          st.setReplayPlaying(!st.replayPlaying);
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          void st.stepReplayForward();
          return;
        }
      }

      // Quick Order Hotkeys: B (Buy), S (Sell) using active real/replay chart price
      if (
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        (e.key.toLowerCase() === 'b' || e.key.toLowerCase() === 's')
      ) {
        e.preventDefault();
        const side = e.key.toLowerCase() === 'b' ? 'buy' : 'sell';
        const pane = st.panes.find((p) => p.id === st.activePaneId) ?? st.panes[0];
        const activeQuote = st.activePrices[pane.symbol];
        if (!activeQuote || !Number.isFinite(activeQuote.price)) {
          st.showToast(`No market data loaded for ${INSTRUMENTS[pane.symbol].ticker} yet`);
          return;
        }
        const spec = INSTRUMENTS[pane.symbol];
        const px = activeQuote.price;
        if (st.quickOrderMode === 'risk') {
          const slDist = pipsToPrice(20, pane.symbol);
          const tpDist = pipsToPrice(40, pane.symbol);
          const sl = Number((side === 'buy' ? px - slDist : px + slDist).toFixed(spec.decimals));
          const tp = Number((side === 'buy' ? px + tpDist : px - tpDist).toFixed(spec.decimals));
          st.placeOrder({
            symbol: pane.symbol,
            side,
            type: 'market',
            entryPrice: px,
            stopLoss: sl,
            takeProfit: tp,
            riskMode: 'percent',
            riskValue: 1,
            timeframe: pane.timeframe,
            tag: 'Hotkey Entry',
            entryScreenshot: captureActiveChart() ?? undefined,
            checklist: st.selectedChecklistIds,
          });
        } else {
          const lots = st.quickOrderLotsBySymbol[pane.symbol] ?? 0.1;
          st.placeOrder({
            symbol: pane.symbol,
            side,
            type: 'market',
            entryPrice: px,
            stopLoss: null,
            takeProfit: null,
            lots,
            timeframe: pane.timeframe,
            tag: 'Hotkey Entry',
            entryScreenshot: captureActiveChart() ?? undefined,
            checklist: st.selectedChecklistIds,
          });
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [captureActiveChart]);

  // Visible panes according to split layout
  const visiblePanes =
    layoutMode === '1'
      ? panes.slice(0, 1)
      : layoutMode === '2h' || layoutMode === '2v'
      ? panes.slice(0, 2)
      : layoutMode === '3'
      ? panes.slice(0, 3)
      : panes.slice(0, 4);

  const gridClass =
    layoutMode === '1'
      ? 'grid-cols-1 grid-rows-1'
      : layoutMode === '2h'
      ? 'grid-cols-1 md:grid-cols-2 grid-rows-2 md:grid-rows-1'
      : layoutMode === '2v'
      ? 'grid-cols-1 grid-rows-2'
      : layoutMode === '3'
      ? 'grid-cols-1 md:grid-cols-2 grid-rows-3 md:grid-rows-2'
      : 'grid-cols-1 md:grid-cols-2 grid-rows-4 md:grid-rows-2';

  return (
    <div className="h-[100dvh] w-full flex flex-col overflow-hidden bg-[#2E2E2E] text-[#DBDBDB] gap-[2px] md:gap-[4px]">
      {/* Top Toolbar */}
      <TopToolbar onSnapshot={handleSnapshot} />

      {/* Main Workspace Row */}
      <div className="flex-1 flex min-h-0 min-w-0 relative gap-[4px]">
        {/* Left Drawing Toolbar */}
        <LeftDrawingToolbar />

        {/* Center Column: Charts Grid + Collapsible Bottom Drawer */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 relative gap-[4px]">
          <div className={`flex-1 min-h-0 grid gap-[3px] bg-[#2E2E2E] ${gridClass}`}>
            {visiblePanes.map((pane, idx) => (
              <div
                key={pane.id}
                className={`flex min-w-0 min-h-0 ${
                  layoutMode === '3' && idx === 0 ? 'md:row-span-2' : ''
                }`}
              >
                <ChartViewport
                  pane={pane}
                  isActive={pane.id === activePaneId}
                  onRegisterCapture={registerCapture}
                />
              </div>
            ))}
          </div>

          {/* Collapsible Bottom Analytics / Trading Panel / Journal / Runs / Strategy Drawer */}
          <Suspense fallback={<div className="h-[38px] shrink-0 bg-[#0F0F0F]" />}>
            <BottomDrawer />
          </Suspense>
        </main>

        {/* Docked TradingView Order Panel (never obscures price axis or on-chart pills!) */}
        {orderPanelOpen && (
          <Suspense fallback={null}>
            <OrderPanel onCaptureScreenshot={captureActiveChart} />
          </Suspense>
        )}

        {/* Collapsible Right Sidebar (Watchlist / Alerts / Object Tree / Data Window) */}
        {rightSidebarOpen && (
          <Suspense fallback={null}>
            <RightSidebar />
          </Suspense>
        )}

        {/* Far-Right Vertical Tool Rail */}
        <RightToolRail />
      </div>

      {/* Floating Overlays & Modals */}
      <FloatingFavoritesBar />
      <FloatingPropertiesBar />
      <ReplayBar />
      {activeModal && activeModal !== 'data_manager' && activeModal !== 'shortcuts' && (
        <Suspense fallback={null}>
          <Modals />
        </Suspense>
      )}
      {activeModal === 'data_manager' && (
        <Suspense fallback={null}>
          <DataManagerModal />
        </Suspense>
      )}
      {editingDrawingSettingsId && (
        <Suspense fallback={null}>
          <DrawingSettingsModal />
        </Suspense>
      )}
      {activeModal === 'shortcuts' && (
        <Suspense fallback={null}>
          <ShortcutsModal />
        </Suspense>
      )}
      <ConfirmDialog />

      {/* Toast Notification */}
      {toastMessage && (
        <div
          role="status"
          className="fixed top-[50px] left-1/2 -translate-x-1/2 sm:top-auto sm:translate-x-0 sm:bottom-12 sm:left-16 z-40 max-w-[92vw] bg-[#1E1E1E]/95 border border-[#2E2E2E] text-[#DBDBDB] px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-md shadow-[0_4px_16px_rgba(0,0,0,0.5)] text-[12px] sm:text-[13px] pointer-events-none"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}
