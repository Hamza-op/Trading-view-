import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { INSTRUMENTS, pipsToPrice } from './data/instruments';
import { startLiveFeedClient } from './data/liveFeedClient';
import { useTradingStore } from './store/useTradingStore';
import { ChartViewport } from './chart/ChartViewport';
import { isQuickIntervalStartKey } from './chart/intervalParser';
import { TopToolbar } from './components/TopToolbar';
import { QuickTimeframeStrip } from './components/QuickTimeframeStrip';
import { LeftDrawingToolbar } from './components/LeftDrawingToolbar';
import { FloatingFavoritesBar } from './components/FloatingFavoritesBar';
import { FloatingPropertiesBar } from './components/FloatingPropertiesBar';
import { RightToolRail } from './components/RightToolRail';
import { ReplayBar } from './components/ReplayBar';
import { ConfirmDialog } from './components/ConfirmDialog';
import { ErrorBoundary } from './components/ErrorBoundary';
import { BottomDrawer } from './components/BottomDrawer';
import { lazyWithRetry } from './utils/lazyWithRetry';

// Lazy-load secondary panels & modals with retry + stale-deploy chunk recovery
const OrderPanel = lazyWithRetry(() =>
  import('./components/OrderPanel').then((m) => ({ default: m.OrderPanel }))
);
const RightSidebar = lazyWithRetry(() =>
  import('./components/RightSidebar').then((m) => ({ default: m.RightSidebar }))
);
const Modals = lazyWithRetry(() =>
  import('./components/Modals').then((m) => ({ default: m.Modals }))
);
const DataManagerModal = lazyWithRetry(() =>
  import('./components/DataManagerModal').then((m) => ({ default: m.DataManagerModal }))
);
const DrawingSettingsModal = lazyWithRetry(() =>
  import('./components/DrawingSettingsModal').then((m) => ({ default: m.DrawingSettingsModal }))
);
const ShortcutsModal = lazyWithRetry(() =>
  import('./components/ShortcutsModal').then((m) => ({ default: m.ShortcutsModal }))
);
const CommandPalette = lazyWithRetry(() =>
  import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette }))
);
const QuickIntervalModal = lazyWithRetry(() =>
  import('./components/QuickIntervalModal').then((m) => ({ default: m.QuickIntervalModal }))
);
const ProfileModal = lazyWithRetry(() =>
  import('./components/ProfileModal').then((m) => ({ default: m.ProfileModal }))
);
const NotebookStudio = lazyWithRetry(() =>
  import('./components/notebook/NotebookStudio').then((m) => ({ default: m.NotebookStudio }))
);
import type { CapturedCandleClip } from './data/types';

export default function App() {
  const layoutMode = useTradingStore((s) => s.layoutMode);
  const panes = useTradingStore((s) => s.panes);
  const activePaneId = useTradingStore((s) => s.activePaneId);
  const maximizedPaneId = useTradingStore((s) => s.maximizedPaneId);
  const toastMessage = useTradingStore((s) => s.toastMessage);
  const toastTone = useTradingStore((s) => s.toastTone);
  const activeModal = useTradingStore((s) => s.activeModal);
  const editingDrawingSettingsId = useTradingStore((s) => s.editingDrawingSettingsId);
  const orderPanelOpen = useTradingStore((s) => s.orderPanelOpen);
  const rightSidebarOpen = useTradingStore((s) => s.rightSidebarOpen);
  const workspaceView = useTradingStore((s) => s.workspaceView);
  const splitRatio = useTradingStore((s) => s.splitRatio);
  const setSplitRatio = useTradingStore((s) => s.setSplitRatio);

  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [quickIntervalValue, setQuickIntervalValue] = useState<string | null>(null);
  const splitRowRef = useRef<HTMLDivElement | null>(null);

  const hydrateFromIndexedDB = useTradingStore((s) => s.hydrateFromIndexedDB);
  const showToast = useTradingStore((s) => s.showToast);
  const dismissToast = useTradingStore((s) => s.dismissToast);
  const setActiveModal = useTradingStore((s) => s.setActiveModal);
  const removeAllIndicators = useTradingStore((s) => s.removeAllIndicators);

  const captureCallbacksRef = useRef<Record<string, () => string | null>>({});
  const candleExtractorsRef = useRef<Record<string, () => CapturedCandleClip | null>>({});
  const commandPaletteOpenRef = useRef(commandPaletteOpen);
  const quickIntervalValueRef = useRef(quickIntervalValue);
  commandPaletteOpenRef.current = commandPaletteOpen;
  quickIntervalValueRef.current = quickIntervalValue;

  const registerCapture = useCallback((paneId: string, fn: () => string | null) => {
    captureCallbacksRef.current[paneId] = fn;
  }, []);

  const registerCandleExtractor = useCallback(
    (paneId: string, fn: () => CapturedCandleClip | null) => {
      candleExtractorsRef.current[paneId] = fn;
    },
    []
  );

  const extractActiveChartCandles = useCallback((): CapturedCandleClip | null => {
    const st = useTradingStore.getState();
    const id = st.activePaneId;
    const validIds = new Set(st.panes.map((p) => p.id));
    for (const key of Object.keys(candleExtractorsRef.current)) {
      if (!validIds.has(key)) delete candleExtractorsRef.current[key];
    }
    const fn = candleExtractorsRef.current[id] ?? Object.values(candleExtractorsRef.current)[0];
    return fn ? fn() : null;
  }, []);

  const handleStartSplitResize = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      const onMove = (ev: PointerEvent) => {
        const rect = splitRowRef.current?.getBoundingClientRect();
        if (!rect || rect.width < 200) return;
        const ratio = (ev.clientX - rect.left) / rect.width;
        setSplitRatio(ratio);
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [setSplitRatio]
  );

  const captureActiveChart = useCallback((): string | null => {
    const st = useTradingStore.getState();
    const id = st.activePaneId;
    const validIds = new Set(st.panes.map((p) => p.id));
    for (const key of Object.keys(captureCallbacksRef.current)) {
      if (!validIds.has(key)) delete captureCallbacksRef.current[key];
    }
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
        const st = useTradingStore.getState();
        const activePane = st.panes.find((p) => p.id === st.activePaneId) ?? st.panes[0];
        if (!activePane) return;
        const isBlindHidden = st.replayActive && st.blindMode && !st.blindRevealed;
        const fileSymbol = isBlindHidden ? 'BLIND_SESSION' : activePane.symbol.replace(':', '_');
        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = `${fileSymbol}_${activePane.timeframe}_${Date.now()}.png`;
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
    [captureActiveChart, showToast]
  );

  // Hydrate IndexedDB, connect live market feed stream, & handle responsive sidebar on mobile
  useEffect(() => {
    void hydrateFromIndexedDB();
    const stopLiveFeed = startLiveFeedClient(
      (ticks) => useTradingStore.getState().applyLiveTicks(ticks),
      (connected) => useTradingStore.getState().setWsConnected(connected),
      () => {
        const st = useTradingStore.getState();
        const paneCount =
          st.layoutMode === '1'
            ? 1
            : st.layoutMode === '2h' || st.layoutMode === '2v'
            ? 2
            : st.layoutMode === '3'
            ? 3
            : 4;
        const visible = st.panes.slice(0, paneCount);
        const activePane =
          visible.find((p) => p.id === st.activePaneId) ??
          st.panes.find((p) => p.id === st.activePaneId) ??
          visible[0];
        const ordered: (typeof visible)[number]['symbol'][] = [];
        const seen = new Set<string>();
        const push = (sym: (typeof visible)[number]['symbol']) => {
          if (!seen.has(sym)) {
            seen.add(sym);
            ordered.push(sym);
          }
        };
        if (activePane) push(activePane.symbol);
        for (const p of visible) push(p.symbol);
        return ordered;
      }
    );
    if (typeof window === 'undefined') {
      return () => stopLiveFeed();
    }
    const mq = window.matchMedia('(max-width: 767px)');
    const coarseMq = window.matchMedia('(pointer: coarse)');
    const handleViewport = (matches: boolean) => {
      if (matches) {
        useTradingStore.getState().setRightSidebarOpen(false);
      }
    };
    // On mobile phones (including Chrome "Desktop site" mode where width is ~980px),
    // start with the right sidebar closed so the chart is never crushed on touch screens.
    handleViewport(mq.matches || (coarseMq.matches && window.innerWidth <= 1180));
    const onChange = (e: MediaQueryListEvent) => handleViewport(e.matches);
    mq.addEventListener('change', onChange);
    return () => {
      stopLiveFeed();
      mq.removeEventListener('change', onChange);
    };
  }, [hydrateFromIndexedDB]);

  // Global Keyboard Shortcuts (Space/Arrows drive replay when active)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      const target = e.target as HTMLElement | null;
      const isEditable =
        target != null &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          Boolean(
            target.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="textbox"]')
          ));

      const st = useTradingStore.getState();
      const isPaletteOpen = commandPaletteOpenRef.current;
      const isQuickIntervalOpen = quickIntervalValueRef.current != null;
      const hasOverlayOpen =
        isPaletteOpen ||
        isQuickIntervalOpen ||
        Boolean(st.confirmDialog) ||
        Boolean(st.editingDrawingSettingsId) ||
        Boolean(st.activeModal);

      // Esc closes dialogs/modals or resets tool to crosshair
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        if (isPaletteOpen) {
          e.preventDefault();
          setCommandPaletteOpen(false);
          return;
        }
        if (isQuickIntervalOpen) {
          e.preventDefault();
          setQuickIntervalValue(null);
          return;
        }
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
        if (st.candleCaptureRequest?.active) {
          e.preventDefault();
          st.cancelCandleCapture();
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
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        if (st.confirmDialog) return;
        e.preventDefault();
        if (st.replayActive && st.blindMode && !st.blindRevealed) {
          st.showToast('Blind Mode active — reveal session before switching symbols');
          return;
        }
        st.setActiveModal('symbol_search');
        return;
      }

      // Ctrl+/ / Cmd+/ -> Keyboard Shortcuts (official TradingView shortcut!)
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === '/' || e.code === 'Slash')) {
        if (st.confirmDialog) return;
        e.preventDefault();
        st.setActiveModal(st.activeModal === 'shortcuts' ? null : 'shortcuts');
        return;
      }

      // Ctrl+S / Cmd+S -> Save Workspace & Layout immediately (blocks browser Save Page dialog)
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        st.saveWorkspaceNow();
        return;
      }

      // Ctrl+Alt+S -> Download PNG chart snapshot (official TradingView shortcut!)
      if ((e.ctrlKey || e.metaKey) && e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSnapshot('download');
        return;
      }

      // Ctrl+Shift+C -> Copy chart snapshot image to clipboard
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'c') {
        if (!isEditable) {
          e.preventDefault();
          void handleSnapshot('clipboard');
          return;
        }
      }

      // Ctrl+Shift+I -> Open Indicators & Strategies modal
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'i') {
        if (st.confirmDialog) return;
        e.preventDefault();
        st.setActiveModal(st.activeModal === 'indicators' ? null : 'indicators');
        return;
      }

      // Ctrl+Shift+P -> Command Palette
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p') {
        if (st.confirmDialog) return;
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
        return;
      }

      // Alt+N -> Toggle Chart / Split / Studio Notebook view
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        const nextView =
          st.workspaceView === 'chart'
            ? 'split'
            : st.workspaceView === 'split'
            ? 'notebook'
            : 'chart';
        st.setWorkspaceView(nextView);
        return;
      }

      const insideNotebook =
        st.workspaceView === 'notebook' ||
        Boolean(target?.closest?.('[data-notebook-studio="true"]'));
      if (isEditable || hasOverlayOpen || insideNotebook) return;

      // Ctrl+Alt+H -> Hide / Show all drawings (official TradingView shortcut!)
      if ((e.ctrlKey || e.metaKey) && e.altKey && !e.shiftKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        const next = !st.hideDrawings;
        st.setVisibilityFlags({ hideDrawings: next });
        st.showToast(next ? 'All drawings hidden' : 'All drawings visible');
        return;
      }

      // Ctrl+Alt+I -> Hide / Show all indicators
      if ((e.ctrlKey || e.metaKey) && e.altKey && !e.shiftKey && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        const next = !st.hideIndicators;
        st.setVisibilityFlags({ hideIndicators: next });
        st.showToast(next ? 'All indicators hidden' : 'All indicators visible');
        return;
      }

      // Ctrl+Alt+L -> Lock / Unlock selected (or all) drawings
      if ((e.ctrlKey || e.metaKey) && e.altKey && !e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        st.toggleLockSelectedOrAllDrawings();
        return;
      }

      // Ctrl+A -> Select all drawings on active chart
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        st.selectAllDrawingsForActiveSymbol();
        return;
      }

      // Ctrl+C / Ctrl+V -> Copy & Paste selected drawing(s)
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'c') {
        if (st.selectedDrawingIds.length > 0 || st.selectedDrawingId) {
          e.preventDefault();
          st.copySelectedDrawings();
          return;
        }
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'v') {
        if (st.drawingClipboard.length > 0) {
          e.preventDefault();
          st.pasteDrawings();
          return;
        }
      }

      // Tab / Shift+Tab -> Cycle active pane in multi-chart layouts (official TradingView shortcut!)
      if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey && st.layoutMode !== '1') {
        e.preventDefault();
        st.cycleActivePane(e.shiftKey ? -1 : 1);
        return;
      }

      // Alt+Enter -> Toggle Maximize / Restore active chart pane (official TradingView shortcut!)
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'Enter') {
        e.preventDefault();
        st.toggleMaximizePane(st.activePaneId);
        return;
      }

      // / -> Command Palette (when not typing in an input or modal)
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setCommandPaletteOpen(true);
        return;
      }

      // , (Comma) -> Open Quick Interval Switcher (official TradingView shortcut!)
      if (e.key === ',' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setQuickIntervalValue('');
        return;
      }

      // Alt+Shift+... TradingView Scale, Replay, Reset & Jump Shortcuts
      if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey) {
        const k = e.key.toLowerCase();
        const pane = st.panes.find((p) => p.id === st.activePaneId) ?? st.panes[0];
        if (!pane) return;
        if (k === 'l') {
          e.preventDefault();
          const nextMode = pane.priceScaleMode === 'logarithmic' ? 'normal' : 'logarithmic';
          st.setPanePriceScaleMode(pane.id, nextMode);
          st.showToast(nextMode === 'logarithmic' ? 'Logarithmic scale ON' : 'Regular price scale');
          return;
        }
        if (k === 'p') {
          e.preventDefault();
          const nextMode = pane.priceScaleMode === 'percentage' ? 'normal' : 'percentage';
          st.setPanePriceScaleMode(pane.id, nextMode);
          st.showToast(nextMode === 'percentage' ? 'Percentage scale ON' : 'Regular price scale');
          return;
        }
        if (k === 'r') {
          e.preventDefault();
          st.setActiveTool('rectangle');
          return;
        }
        if (k === 'b') {
          e.preventDefault();
          st.toggleReplayMode();
          return;
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          st.dispatchChartNav('jump_first');
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          st.dispatchChartNav('jump_last');
          return;
        }
      }

      // Shift+F -> Maximize / Restore active chart pane in split layout
      if (e.shiftKey && e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        st.toggleMaximizePane(st.activePaneId);
        return;
      }

      // Shift+R -> Reset chart view & fit latest
      if (e.shiftKey && e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        st.triggerResetChart();
        return;
      }

      // Shift+S -> Instant PNG chart snapshot download
      if (e.shiftKey && e.key.toLowerCase() === 's' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        void handleSnapshot('download');
        return;
      }

      // TradingView Quick Type-to-Switch Interval (typing digits / d / w / m / h on chart)
      if (isQuickIntervalStartKey(e)) {
        e.preventDefault();
        setQuickIntervalValue(e.key);
        return;
      }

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
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        st.undo();
        return;
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        ((e.key.toLowerCase() === 'y' && !e.shiftKey) || (e.shiftKey && e.key.toLowerCase() === 'z'))
      ) {
        e.preventDefault();
        st.redo();
        return;
      }

      // Clone selected drawing(s) (Ctrl+D / Cmd+D)
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'd') {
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

      // TradingView Drawing & Panel Hotkeys: Alt+T/H/J/V/C/F/R/P/L/S/N/B/M/I/D/W/G/A
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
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
          n: 'note',
          b: 'brush',
        };
        if (altToolMap[k]) {
          e.preventDefault();
          st.setActiveTool(altToolMap[k]);
          return;
        }
        if (k === 'm') {
          e.preventDefault();
          st.cycleMagnetMode();
          return;
        }
        if (k === 'i') {
          e.preventDefault();
          st.togglePaneInvertScale(st.activePaneId);
          return;
        }
        if (k === 'd') {
          e.preventDefault();
          if (st.rightSidebarOpen && st.rightSidebarTab === 'data_window') {
            st.setRightSidebarOpen(false);
          } else {
            st.setRightSidebarTab('data_window');
            st.setRightSidebarOpen(true);
          }
          return;
        }
        if (k === 'w') {
          e.preventDefault();
          if (st.rightSidebarOpen && st.rightSidebarTab === 'watchlist') {
            st.setRightSidebarOpen(false);
          } else {
            st.setRightSidebarTab('watchlist');
            st.setRightSidebarOpen(true);
          }
          return;
        }
        if (k === 'g') {
          e.preventDefault();
          if (st.replayActive && st.blindMode && !st.blindRevealed) {
            st.showToast('Blind Mode active — date picker is hidden until revealed');
            return;
          }
          st.openGoToDate();
          return;
        }
        if (k === 'a') {
          e.preventDefault();
          st.setRightSidebarTab('alerts');
          st.setRightSidebarOpen(true);
          return;
        }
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

      // Bar Replay playback hotkeys (Space / Shift+↓ = Play/Pause, → / Shift+→ = Step Forward, ← = Step Back / Rewind)
      if (st.replayActive) {
        if (
          e.code === 'Space' ||
          (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'ArrowDown')
        ) {
          e.preventDefault();
          st.setReplayPlaying(!st.replayPlaying);
          return;
        }
        if (e.key === 'ArrowRight' && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          void st.stepReplayForward();
          return;
        }
        if (e.key === 'ArrowLeft' && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          void st.stepReplayBackward(e.shiftKey ? 5 : 1);
          return;
        }
      }

      // Chart Zoom & Navigation Shortcuts (Ctrl+Arrows, +/-, End, Arrow scroll, Drawing Nudge, Watchlist Space/Up/Down)
      // Ctrl+ArrowUp / Ctrl+ArrowDown or + / - -> Horizontal Zoom In / Out
      if (
        ((e.ctrlKey || e.metaKey) && !e.altKey && e.key === 'ArrowUp') ||
        (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === '+' || e.key === '='))
      ) {
        e.preventDefault();
        st.dispatchChartNav('zoom_in');
        return;
      }
      if (
        ((e.ctrlKey || e.metaKey) && !e.altKey && e.key === 'ArrowDown') ||
        (!e.ctrlKey && !e.metaKey && !e.altKey && e.key === '-')
      ) {
        e.preventDefault();
        st.dispatchChartNav('zoom_out');
        return;
      }
      // Ctrl+ArrowLeft / Ctrl+ArrowRight -> Jump Further Left / Right
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        st.dispatchChartNav('jump_left');
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key === 'ArrowRight') {
        e.preventDefault();
        st.dispatchChartNav('jump_right');
        return;
      }
      // End key -> Jump to latest bar
      if (e.key === 'End' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        st.dispatchChartNav('jump_last');
        return;
      }

      const hasSelectedDrawings =
        st.selectedDrawingIds.length > 0 || Boolean(st.selectedDrawingId);

      // Nudge selected drawing(s) with Arrow keys (Shift = 5x)
      if (
        hasSelectedDrawings &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        (e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight' ||
          e.key === 'ArrowUp' ||
          e.key === 'ArrowDown')
      ) {
        e.preventDefault();
        const mult = e.shiftKey ? 5 : 1;
        if (e.key === 'ArrowLeft') st.nudgeSelectedDrawings(-mult, 0);
        else if (e.key === 'ArrowRight') st.nudgeSelectedDrawings(mult, 0);
        else if (e.key === 'ArrowUp') st.nudgeSelectedDrawings(0, mult);
        else if (e.key === 'ArrowDown') st.nudgeSelectedDrawings(0, -mult);
        return;
      }

      // Scroll chart Left / Right with Arrow keys (when not in Replay & no drawing selected)
      if (!st.replayActive && !hasSelectedDrawings && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          st.dispatchChartNav('scroll_left');
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          st.dispatchChartNav('scroll_right');
          return;
        }
        // Watchlist quick-cycle: Space / ArrowDown = next symbol, Shift+Space / ArrowUp = prev symbol
        if (e.code === 'Space' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const dir = e.key === 'ArrowUp' || (e.code === 'Space' && e.shiftKey) ? -1 : 1;
          st.cycleWatchlistSymbol(dir);
          return;
        }
      }

      // Quick Order Hotkeys: B (Buy), S (Sell) using active real/replay chart price
      if (
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey &&
        (e.key.toLowerCase() === 'b' || e.key.toLowerCase() === 's')
      ) {
        e.preventDefault();
        const side = e.key.toLowerCase() === 'b' ? 'buy' : 'sell';
        const pane = st.panes.find((p) => p.id === st.activePaneId) ?? st.panes[0];
        if (!pane) return;
        const spec = INSTRUMENTS[pane.symbol];
        if (!spec) return;
        const isBlindHidden = st.replayActive && st.blindMode && !st.blindRevealed;
        const activeQuote = st.activePrices[pane.symbol];
        if (!activeQuote || !Number.isFinite(activeQuote.price) || activeQuote.price <= 0) {
          st.showToast(
            isBlindHidden
              ? 'No market data loaded for active session yet'
              : `No market data loaded for ${spec.ticker} yet`
          );
          return;
        }
        const prefs = st.orderPanelPrefs;
        const lotsForSym = st.quickOrderLotsBySymbol[pane.symbol] ?? 0.1;
        const mode = prefs.sizeMode ?? (st.quickOrderMode === 'risk' ? 'risk_pct' : 'lots');
        const roundedEntry = Number(activeQuote.price.toFixed(spec.decimals));

        const slDist = pipsToPrice(Math.max(0, prefs.slPips || 0), pane.symbol);
        const tpDist = pipsToPrice(Math.max(0, prefs.tpPips || 0), pane.symbol);
        const sl =
          prefs.slEnabled && slDist > 0
            ? Number(
                Math.max(
                  spec.tickSize,
                  side === 'buy' ? roundedEntry - slDist : roundedEntry + slDist
                ).toFixed(spec.decimals)
              )
            : null;
        const tp =
          prefs.tpEnabled && tpDist > 0
            ? Number(
                Math.max(
                  spec.tickSize,
                  side === 'buy' ? roundedEntry + tpDist : roundedEntry - tpDist
                ).toFixed(spec.decimals)
              )
            : null;

        if (prefs.oneClickTrading === false) {
          st.openOrderTicketWithDraft({
            symbol: pane.symbol,
            side,
            type: 'market',
            entryPrice: roundedEntry,
            stopLoss: sl,
            takeProfit: tp,
            lots: mode === 'lots' ? lotsForSym : undefined,
          });
          return;
        }

        if (mode === 'risk_pct' || mode === 'risk_usd') {
          const riskSl =
            sl ??
            Number(
              Math.max(
                spec.tickSize,
                side === 'buy'
                  ? roundedEntry - pipsToPrice(Math.max(1, prefs.slPips || 20), pane.symbol)
                  : roundedEntry + pipsToPrice(Math.max(1, prefs.slPips || 20), pane.symbol)
              ).toFixed(spec.decimals)
            );
          st.placeOrder({
            symbol: pane.symbol,
            side,
            type: 'market',
            entryPrice: roundedEntry,
            stopLoss: riskSl,
            takeProfit: tp,
            riskMode: mode === 'risk_usd' ? 'fixed' : 'percent',
            riskValue: prefs.riskValue > 0 ? prefs.riskValue : mode === 'risk_usd' ? 100 : 1,
            timeframe: pane.timeframe,
            tag: prefs.tag?.trim() || 'Hotkey Entry',
            source: 'Hotkey Entry',
            entryScreenshot: captureActiveChart() ?? undefined,
            checklist: st.selectedChecklistIds,
          });
        } else {
          st.placeOrder({
            symbol: pane.symbol,
            side,
            type: 'market',
            entryPrice: roundedEntry,
            stopLoss: sl,
            takeProfit: tp,
            lots: lotsForSym,
            timeframe: pane.timeframe,
            tag: prefs.tag?.trim() || 'Hotkey Entry',
            source: 'Hotkey Entry',
            entryScreenshot: captureActiveChart() ?? undefined,
            checklist: st.selectedChecklistIds,
          });
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [captureActiveChart, handleSnapshot]);

  // Visible panes according to split layout (or single maximized pane)
  const baseVisiblePanes =
    layoutMode === '1'
      ? panes.slice(0, 1)
      : layoutMode === '2h' || layoutMode === '2v'
      ? panes.slice(0, 2)
      : layoutMode === '3'
      ? panes.slice(0, 3)
      : panes.slice(0, 4);

  const maximizedPane =
    maximizedPaneId && layoutMode !== '1'
      ? baseVisiblePanes.find((p) => p.id === maximizedPaneId) ?? null
      : null;

  const visiblePanes = maximizedPane ? [maximizedPane] : baseVisiblePanes;

  const gridClass = maximizedPane
    ? 'grid-cols-1 grid-rows-1'
    : layoutMode === '1'
    ? 'grid-cols-1 grid-rows-1'
    : layoutMode === '2h'
    ? 'grid-cols-1 md:grid-cols-2 grid-rows-2 md:grid-rows-1'
    : layoutMode === '2v'
    ? 'grid-cols-1 grid-rows-2'
    : layoutMode === '3'
    ? 'grid-cols-1 md:grid-cols-2 grid-rows-3 md:grid-rows-2'
    : 'grid-cols-1 md:grid-cols-2 grid-rows-4 md:grid-rows-2';

  return (
    <ErrorBoundary scope="QuantReplay Workspace">
    <div className="h-[100dvh] w-full flex flex-col overflow-hidden bg-[#2E2E2E] text-[#DBDBDB] gap-[2px] md:gap-[4px]">
      {/* Top Toolbar */}
      <TopToolbar onSnapshot={handleSnapshot} />

      {/* Main Workspace Row */}
      <div className="flex-1 flex min-h-0 min-w-0 relative gap-[4px]">
        {/* Left Drawing Toolbar (hidden in full-screen Notebook mode and on mobile Split mode) */}
        {workspaceView !== 'notebook' && (
          <div className={workspaceView === 'split' ? 'hidden md:flex shrink-0' : 'flex shrink-0'}>
            <LeftDrawingToolbar />
          </div>
        )}

        {/* Center Workspace: Chart-only | Resizable Split (Chart + Studio Notebook) | Full Studio Notebook */}
        <div
          ref={splitRowRef}
          className={`flex-1 flex min-w-0 min-h-0 relative ${
            workspaceView === 'split' ? 'flex-col md:flex-row' : 'flex-row'
          }`}
        >
          {/* Live Chart Column */}
          {workspaceView !== 'notebook' && (
            <main
              style={
                workspaceView === 'split'
                  ? { flexBasis: `${Math.round(splitRatio * 100)}%` }
                  : undefined
              }
              className={`flex flex-col min-w-0 min-h-0 relative gap-[2px] md:gap-[4px] ${
                workspaceView === 'split'
                  ? 'h-[46%] md:h-full md:shrink-0 md:grow-0'
                  : 'flex-1'
              }`}
            >
              <QuickTimeframeStrip />
              <div className={`flex-1 min-h-0 grid gap-[3px] bg-[#2E2E2E] ${gridClass}`}>
                {visiblePanes.map((pane, idx) => (
                  <div
                    key={pane.id}
                    className={`flex min-w-0 min-h-0 ${
                      layoutMode === '3' && idx === 0 ? 'md:row-span-2' : ''
                    }`}
                  >
                    <ErrorBoundary
                      scope={`Chart (${pane.symbol})`}
                      compact
                      onResetExtra={removeAllIndicators}
                      resetExtraLabel="Clear Indicators & Retry"
                    >
                      <ChartViewport
                        pane={pane}
                        isActive={pane.id === activePaneId}
                        onRegisterCapture={registerCapture}
                        onRegisterCandleExtractor={registerCandleExtractor}
                      />
                    </ErrorBoundary>
                  </div>
                ))}
              </div>

              {/* Collapsible Bottom Analytics / Trading Panel / Journal / Runs / Strategy Drawer */}
              {workspaceView === 'chart' && (
                <ErrorBoundary scope="Bottom Drawer" compact>
                  <BottomDrawer />
                </ErrorBoundary>
              )}
            </main>
          )}

          {/* Draggable Split Resize Divider */}
          {workspaceView === 'split' && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize Chart and Studio Notebook split"
              onPointerDown={handleStartSplitResize}
              className="hidden md:flex w-[6px] shrink-0 cursor-col-resize bg-[#0F1115] hover:bg-[#2962FF]/45 active:bg-[#2962FF]/70 items-center justify-center transition-colors group z-20"
            >
              <div className="w-[2px] h-10 rounded-full bg-white/15 group-hover:bg-[#7CA8FF]" />
            </div>
          )}

          {/* Studio Notebook (Notion + Whiteboard + Exact Candle Boards) */}
          {workspaceView !== 'chart' && (
            <section
              aria-label="Studio Notebook"
              className={`flex-1 flex min-w-0 min-h-0 ${
                workspaceView === 'split'
                  ? 'h-[54%] md:h-full border-t md:border-t-0 md:border-l border-white/[0.08]'
                  : 'h-full'
              }`}
            >
              <ErrorBoundary scope="Studio Notebook" compact>
                <Suspense
                  fallback={
                    <div className="flex-1 flex items-center justify-center bg-[#0F1115] text-[12.5px] text-[#8B909B]">
                      Loading Studio Playbook...
                    </div>
                  }
                >
                  <NotebookStudio onExtractVisibleCandles={extractActiveChartCandles} />
                </Suspense>
              </ErrorBoundary>
            </section>
          )}
        </div>

        {/* Docked TradingView Order Panel (never obscures price axis or on-chart pills!) */}
        {workspaceView === 'chart' && orderPanelOpen && (
          <ErrorBoundary scope="Order Panel" compact>
            <Suspense fallback={null}>
              <OrderPanel onCaptureScreenshot={captureActiveChart} />
            </Suspense>
          </ErrorBoundary>
        )}

        {/* Collapsible Right Sidebar (Watchlist / Alerts / Object Tree / Data Window) */}
        {workspaceView === 'chart' && rightSidebarOpen && (
          <ErrorBoundary scope="Right Sidebar" compact>
            <Suspense fallback={null}>
              <RightSidebar />
            </Suspense>
          </ErrorBoundary>
        )}

        {/* Far-Right Vertical Tool Rail */}
        <RightToolRail />
      </div>

      {/* Floating Overlays & Modals */}
      {workspaceView !== 'notebook' && <FloatingFavoritesBar />}
      <FloatingPropertiesBar />
      <ReplayBar />
      <ErrorBoundary scope="Modal Dialog" compact onResetExtra={() => setActiveModal(null)} resetExtraLabel="Close Modal">
        {activeModal &&
          activeModal !== 'data_manager' &&
          activeModal !== 'shortcuts' &&
          activeModal !== 'profile' && (
            <Suspense fallback={null}>
              <Modals />
            </Suspense>
          )}
        {activeModal === 'profile' && (
          <Suspense fallback={null}>
            <ProfileModal onClose={() => setActiveModal(null)} />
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
        {commandPaletteOpen && (
          <Suspense fallback={null}>
            <CommandPalette
              onClose={() => setCommandPaletteOpen(false)}
              onSnapshot={handleSnapshot}
              onResetChartView={() => useTradingStore.getState().triggerResetChart()}
              onToggleMaximizePane={() => {
                const st = useTradingStore.getState();
                st.toggleMaximizePane(st.activePaneId);
              }}
            />
          </Suspense>
        )}
        {quickIntervalValue != null && (
          <Suspense fallback={null}>
            <QuickIntervalModal
              value={quickIntervalValue}
              onChange={setQuickIntervalValue}
              onSubmit={(tf) => {
                const st = useTradingStore.getState();
                st.setPaneTimeframe(st.activePaneId, tf);
                st.showToast(`Timeframe switched to ${tf}`);
              }}
              onClose={() => setQuickIntervalValue(null)}
            />
          </Suspense>
        )}
      </ErrorBoundary>
      <ConfirmDialog />

      {/* Toast Notification */}
      {toastMessage && (
        <div
          role="status"
          className={`fixed top-[50px] left-1/2 -translate-x-1/2 sm:top-auto sm:translate-x-0 sm:bottom-12 sm:left-16 z-[65] max-w-[92vw] bg-[#1E1E1E]/95 border text-[#DBDBDB] px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-md shadow-[0_4px_16px_rgba(0,0,0,0.5)] text-[12px] sm:text-[13px] flex items-center gap-2 ${
            toastTone === 'success'
              ? 'border-[#089981]/60'
              : toastTone === 'error'
              ? 'border-[#F23645]/60'
              : toastTone === 'warning'
              ? 'border-[#F7A600]/60'
              : 'border-[#2E2E2E]'
          }`}
        >
          {toastTone === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-[#089981] shrink-0" />
          ) : toastTone === 'error' ? (
            <AlertCircle className="w-4 h-4 text-[#F23645] shrink-0" />
          ) : toastTone === 'warning' ? (
            <AlertTriangle className="w-4 h-4 text-[#F7A600] shrink-0" />
          ) : (
            <Info className="w-4 h-4 text-[#7CA8FF] shrink-0" />
          )}
          <span className="leading-snug">{toastMessage}</span>
          <button
            type="button"
            onClick={dismissToast}
            aria-label="Dismiss notification"
            className="p-0.5 -mr-1 text-[#9598A1] hover:text-[#F2F2F2] shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
    </ErrorBoundary>
  );
}
