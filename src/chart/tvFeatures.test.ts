import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTradingViewInterval } from './intervalParser';
import { getSessionStatus } from './sessionClock';
import { classifyPinchAxis, classifyTouchPanAxis, scalePriceRange } from './viewportHelpers';
import { DEFAULT_CHART_SETTINGS, useTradingStore } from '../store/useTradingStore';

test('parseTradingViewInterval parses numeric minutes, hours, and daily/weekly/monthly shortcuts', () => {
  assert.equal(parseTradingViewInterval('1'), '1m');
  assert.equal(parseTradingViewInterval('3'), '3m');
  assert.equal(parseTradingViewInterval('5m'), '5m');
  assert.equal(parseTradingViewInterval('15'), '15m');
  assert.equal(parseTradingViewInterval('30'), '30m');
  assert.equal(parseTradingViewInterval('60'), '1H');
  assert.equal(parseTradingViewInterval('1h'), '1H');
  assert.equal(parseTradingViewInterval('240'), '4H');
  assert.equal(parseTradingViewInterval('4H'), '4H');
  assert.equal(parseTradingViewInterval('d'), '1D');
  assert.equal(parseTradingViewInterval('1D'), '1D');
  assert.equal(parseTradingViewInterval('w'), '1W');
  assert.equal(parseTradingViewInterval('1M'), '1M');
  assert.equal(parseTradingViewInterval('M'), '1M');
  assert.equal(parseTradingViewInterval('999'), null);
  assert.equal(parseTradingViewInterval(''), null);
});

test('getSessionStatus returns accurate DST-aware sessions, overlap, and countdown strings', () => {
  // Winter UTC 02:00 -> Asian session (6h left until 08:00 UTC)
  const asianTs = Math.floor(Date.UTC(2026, 0, 15, 2, 0, 0) / 1000);
  const asian = getSessionStatus(asianTs);
  assert.equal(asian.session, 'Asian');
  assert.equal(asian.shortLabel, 'ASIA');
  assert.equal(asian.remainingText, '6h');

  // Winter UTC 10:00 -> London only (6h 30m left until 16:30 GMT)
  const ldnTs = Math.floor(Date.UTC(2026, 0, 15, 10, 0, 0) / 1000);
  const ldn = getSessionStatus(ldnTs);
  assert.equal(ldn.session, 'London');
  assert.equal(ldn.isKillzone, true);
  assert.equal(ldn.remainingText, '6h 30m');

  // Winter UTC 14:00 (14:00 GMT, 09:00 EST) -> London + NY Overlap (2h 30m left)
  const overlapTs = Math.floor(Date.UTC(2026, 0, 15, 14, 0, 0) / 1000);
  const overlap = getSessionStatus(overlapTs);
  assert.equal(overlap.session, 'LDN+NY');
  assert.equal(overlap.isKillzone, true);
  assert.equal(overlap.remainingText, '2h 30m');

  // Winter UTC 19:00 (14:00 EST) -> New York only (3h left until 17:00 EST)
  const nyTs = Math.floor(Date.UTC(2026, 0, 15, 19, 0, 0) / 1000);
  const ny = getSessionStatus(nyTs);
  assert.equal(ny.session, 'New York');
  assert.equal(ny.shortLabel, 'NY');
  assert.equal(ny.remainingText, '3h');

  // Winter UTC 23:00 (18:00 EST) -> Off-Session (1h until Asian open 00:00 UTC)
  const offTs = Math.floor(Date.UTC(2026, 0, 15, 23, 0, 0) / 1000);
  const off = getSessionStatus(offTs);
  assert.equal(off.session, 'Off-Session');
  assert.equal(off.remainingText, '1h');
});

test('store toggleMaximizePane and triggerResetChart update cleanly', () => {
  const st = useTradingStore.getState();
  const prevSeq = st.resetChartSeq;
  st.triggerResetChart();
  assert.equal(useTradingStore.getState().resetChartSeq, prevSeq + 1);

  st.toggleMaximizePane('pane_1');
  assert.equal(useTradingStore.getState().maximizedPaneId, 'pane_1');
  st.toggleMaximizePane('pane_1');
  assert.equal(useTradingStore.getState().maximizedPaneId, null);
});

test('chart templates: save, overwrite, apply, set default, revert to original, and delete', () => {
  const st = useTradingStore.getState();

  // Customize settings and save as new default template
  st.updateChartSettings({
    bullColor: '#00E676',
    bearColor: '#FF1744',
    backgroundColor: '#09090B',
    showGrid: false,
  });
  const tpl = st.saveChartTemplate('Gold Minimal', { setAsDefault: true });
  assert.equal(useTradingStore.getState().chartTemplates.length, 1);
  assert.equal(useTradingStore.getState().defaultChartTemplateId, tpl.id);
  assert.equal(tpl.settings.bullColor, '#00E676');

  // Case-insensitive overwrite keeps single entry
  st.updateChartSettings({ bullColor: '#22C55E' });
  const updated = st.saveChartTemplate('gold minimal');
  assert.equal(useTradingStore.getState().chartTemplates.length, 1);
  assert.equal(updated.id, tpl.id);
  assert.equal(updated.settings.bullColor, '#22C55E');

  // Revert back to original factory settings (keeps custom default template pinned)
  st.resetChartSettingsToOriginal();
  assert.equal(useTradingStore.getState().chartSettings.bullColor, DEFAULT_CHART_SETTINGS.bullColor);
  assert.equal(useTradingStore.getState().chartSettings.showGrid, DEFAULT_CHART_SETTINGS.showGrid);
  assert.equal(useTradingStore.getState().defaultChartTemplateId, tpl.id);

  // Apply custom default template back in 1 click
  st.resetChartSettingsToDefault();
  assert.equal(useTradingStore.getState().chartSettings.bullColor, '#22C55E');
  assert.equal(useTradingStore.getState().chartSettings.showGrid, false);

  // Deleting the default template clears defaultChartTemplateId cleanly
  st.deleteChartTemplate(tpl.id);
  assert.equal(useTradingStore.getState().chartTemplates.length, 0);
  assert.equal(useTradingStore.getState().defaultChartTemplateId, null);

  // Clean up to factory default
  st.resetChartSettingsToOriginal();
});

test('replay rewind: stepReplayBackward(1/5) and restartReplayToStart work across timeframes', async () => {
  const st = useTradingStore.getState();
  const paneId = st.activePaneId;
  const sym = st.panes[0].symbol;
  const startSec = 1735689600; // 2025-01-01T00:00:00Z
  const customBars = Array.from({ length: 6000 }, (_, i) => ({
    time: startSec + i * 60,
    open: 2600 + (i % 15),
    high: 2605 + (i % 15),
    low: 2595 + (i % 15),
    close: 2602 + (i % 15),
    volume: 100,
  }));

  st.setCustomDataset(sym, customBars);
  st.setPaneTimeframe(paneId, '15m');
  if (!useTradingStore.getState().replayActive) st.toggleReplayMode();
  const startTs = startSec + 2000 * 60;
  await useTradingStore.getState().startReplayAtTimestamp(startTs);
  const tsAtStart = useTradingStore.getState().replayTimestamp!;

  // Step forward 6 bars on 15m
  for (let i = 0; i < 6; i++) {
    await useTradingStore.getState().stepReplayForward();
  }
  const tsAfterFwd = useTradingStore.getState().replayTimestamp!;
  assert.ok(tsAfterFwd > tsAtStart, 'Forward stepping must advance timestamp');

  // Step back 1 bar — must NOT bump replayJumpSeq (which blanks/reloads the whole chart!)
  const jumpSeqBeforeBack = useTradingStore.getState().replayJumpSeq;
  await useTradingStore.getState().stepReplayBackward(1);
  const tsAfterBack1 = useTradingStore.getState().replayTimestamp!;
  assert.ok(tsAfterBack1 < tsAfterFwd, 'Step Back 1 bar must rewind timestamp');
  assert.equal(useTradingStore.getState().replayJumpSeq, jumpSeqBeforeBack, 'Step Back must not bump replayJumpSeq');
  assert.equal(useTradingStore.getState().replayStepEvent?.direction, 'backward');

  // Step back 5 bars
  await useTradingStore.getState().stepReplayBackward(5);
  const tsAfterBack5 = useTradingStore.getState().replayTimestamp!;
  assert.ok(tsAfterBack5 < tsAfterBack1, 'Step Back 5 bars must rewind further');

  // Step forward again and jump straight back to start bar
  await useTradingStore.getState().stepReplayForward();
  await useTradingStore.getState().restartReplayToStart();
  const tsRestarted = useTradingStore.getState().replayTimestamp!;
  assert.equal(tsRestarted, tsAtStart, 'restartReplayToStart must restore exact start timestamp');

  // Clean up
  if (useTradingStore.getState().replayActive) useTradingStore.getState().toggleReplayMode();
  useTradingStore.getState().clearCustomDataset(sym);
});

test('TradingView shortcuts store actions: copy/paste, select all, nudge, lock, invert, magnet, watchlist, nav', () => {
  const st = useTradingStore.getState();
  const paneId = st.activePaneId;
  const origSym = st.panes[0].symbol;

  // Invert price scale toggle
  assert.ok(!useTradingStore.getState().panes[0].invertScale);
  st.togglePaneInvertScale(paneId);
  assert.equal(useTradingStore.getState().panes[0].invertScale, true);
  st.togglePaneInvertScale(paneId);
  assert.equal(useTradingStore.getState().panes[0].invertScale, false);

  // Cycle magnet mode through 3 states back to starting mode
  const initialMag = useTradingStore.getState().magnetMode;
  st.cycleMagnetMode();
  assert.notEqual(useTradingStore.getState().magnetMode, initialMag);
  st.cycleMagnetMode();
  st.cycleMagnetMode();
  assert.equal(useTradingStore.getState().magnetMode, initialMag);

  // Cycle watchlist symbol forward & backward
  st.cycleWatchlistSymbol(1);
  assert.notEqual(useTradingStore.getState().panes[0].symbol, origSym);
  st.cycleWatchlistSymbol(-1);
  assert.equal(useTradingStore.getState().panes[0].symbol, origSym);

  // Dispatch chart navigation action
  st.dispatchChartNav('zoom_in');
  assert.equal(useTradingStore.getState().chartNavEvent?.action, 'zoom_in');

  // Add a drawing, select all, copy, paste, nudge, lock, delete
  const drwId = 'drw_shortcut_test_1';
  st.addDrawing({
    id: drwId,
    symbol: origSym,
    tool: 'trend_line',
    name: 'Test Line',
    points: [
      { time: 1735689600, price: 2600 },
      { time: 1735693200, price: 2610 },
    ],
    style: {
      strokeColor: '#2962FF',
      fillColor: '#2962FF',
      fillOpacity: 0.15,
      lineWidth: 2,
      lineStyle: 'solid',
      fontSize: 12,
    },
    visible: true,
    locked: false,
    visibleTimeframes: ['1m', '3m', '5m', '15m', '30m', '1H', '4H', '1D', '1W', '1M'],
    zIndex: 1,
    createdAt: Date.now(),
  });

  const selCount = useTradingStore.getState().selectAllDrawingsForActiveSymbol();
  assert.ok(selCount >= 1);
  const copiedCount = useTradingStore.getState().copySelectedDrawings();
  assert.ok(copiedCount >= 1);
  const pastedIds = useTradingStore.getState().pasteDrawings();
  assert.equal(pastedIds.length, copiedCount);

  // Nudge pasted drawing right by 1 bar and up by 2 pips
  const pastedBefore = useTradingStore.getState().drawings.find((d) => d.id === pastedIds[0])!;
  const origT0 = pastedBefore.points[0].time;
  const origP0 = pastedBefore.points[0].price;
  useTradingStore.getState().nudgeSelectedDrawings(1, 2);
  const pastedAfter = useTradingStore.getState().drawings.find((d) => d.id === pastedIds[0])!;
  assert.ok(pastedAfter.points[0].time > origT0);
  assert.ok(pastedAfter.points[0].price > origP0);

  // Lock & unlock selected
  useTradingStore.getState().toggleLockSelectedOrAllDrawings();
  assert.equal(useTradingStore.getState().drawings.find((d) => d.id === pastedIds[0])?.locked, true);
  useTradingStore.getState().toggleLockSelectedOrAllDrawings();
  assert.equal(useTradingStore.getState().drawings.find((d) => d.id === pastedIds[0])?.locked, false);

  // Clean up test drawings
  useTradingStore.getState().deleteDrawings([drwId, ...pastedIds]);
});

test('vertical price scale math, pinch/pan axis classifiers, and setPaneAutoScale sync', () => {
  // Zoom in (factor < 1) narrows range symmetrically around midpoint -> taller candles
  const zoomedIn = scalePriceRange({ from: 2000, to: 2100 }, 0.5);
  assert.ok(zoomedIn);
  assert.equal(zoomedIn.from, 2025);
  assert.equal(zoomedIn.to, 2075);

  // Zoom out (factor > 1) widens range symmetrically around midpoint -> shorter candles
  const zoomedOut = scalePriceRange({ from: 2000, to: 2100 }, 2);
  assert.ok(zoomedOut);
  assert.equal(zoomedOut.from, 1950);
  assert.equal(zoomedOut.to, 2150);

  // Invalid inputs return null safely
  assert.equal(scalePriceRange({ from: 100, to: 100 }, 0.5), null);
  assert.equal(scalePriceRange({ from: 100, to: 200 }, 0), null);

  // Vertical 2-finger pinch vs horizontal 2-finger pinch
  assert.equal(classifyPinchAxis(20, 120, 22, 160), 'vertical');
  assert.equal(classifyPinchAxis(120, 20, 160, 22), 'horizontal');
  assert.equal(classifyPinchAxis(60, 60, 62, 62), null);
  assert.equal(classifyPinchAxis(60, 60, 62, 90), 'vertical');
  assert.equal(classifyPinchAxis(60, 60, 90, 62), 'horizontal');

  // Single-finger touch pan axis lock prevents horizontal swipes from drifting vertically
  assert.equal(classifyTouchPanAxis(2, 2), null);
  assert.equal(classifyTouchPanAxis(30, 12), 'horizontal');
  assert.equal(classifyTouchPanAxis(8, 30), 'vertical');

  // Store setPaneAutoScale updates target pane cleanly
  const paneId = useTradingStore.getState().panes[0].id;
  useTradingStore.getState().setPaneAutoScale(paneId, false);
  assert.equal(useTradingStore.getState().panes[0].autoScale, false);
  useTradingStore.getState().setPaneAutoScale(paneId, true);
  assert.equal(useTradingStore.getState().panes[0].autoScale, true);
});
