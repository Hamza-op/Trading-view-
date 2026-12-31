import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTradingViewInterval } from './intervalParser';
import { getSessionStatus } from './sessionClock';
import {
  classifyPinchAxis,
  classifyTouchPanAxis,
  computeChartTypeSwitchRange,
  computeResponsiveBarCount,
  computeTimeframeSwitchRange,
  mapTimeToXMonotonic,
  resolveTimeScaleRightOffsetUpdate,
  sanitizeCandlesForChart,
  scalePriceRange,
  timeToLogicalIndex,
  translatePointsPreservingSize,
} from './viewportHelpers';
import { isChunkLoadError } from '../utils/lazyWithRetry';
import { formatTickMarkInTz, toRenko } from './transforms';
import { createDrawingObject } from '../drawings/catalog';
import { hitTestDrawing } from '../drawings/math';
import {
  computeExnessBracket,
  computeOrderMarginUsd,
  detectPendingOrderType,
} from '../backtest/exnessOrderMath';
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

test('moving drawings across weekend gaps preserves exact bar width & height and unselected clicks move instead of resizing', () => {
  // Build 1H candles with a 48h weekend gap between index 3 and index 4
  const tfSec = 3600;
  const friStart = 1735916400; // Friday
  const candles = [
    { time: friStart + 0 * tfSec, open: 2600, high: 2605, low: 2595, close: 2602, volume: 10 },
    { time: friStart + 1 * tfSec, open: 2602, high: 2608, low: 2599, close: 2606, volume: 10 },
    { time: friStart + 2 * tfSec, open: 2606, high: 2610, low: 2601, close: 2604, volume: 10 },
    { time: friStart + 3 * tfSec, open: 2604, high: 2609, low: 2600, close: 2607, volume: 10 },
    // 48h weekend jump
    { time: friStart + 51 * tfSec, open: 2610, high: 2615, low: 2605, close: 2612, volume: 10 },
    { time: friStart + 52 * tfSec, open: 2612, high: 2618, low: 2608, close: 2616, volume: 10 },
    { time: friStart + 53 * tfSec, open: 2616, high: 2620, low: 2611, close: 2614, volume: 10 },
    { time: friStart + 54 * tfSec, open: 2614, high: 2619, low: 2610, close: 2617, volume: 10 },
  ];

  // Rectangle spanning bars 1..3 (width = 2 bars, height = 20 price units)
  const origPoints = [
    { time: candles[1].time, price: 2600 },
    { time: candles[3].time, price: 2620 },
  ];
  const origLogicals = origPoints.map((p) => timeToLogicalIndex(p.time, candles, tfSec));

  // Drag right by +2 bars directly across the 48-hour weekend gap (now spans bars 3..5)
  const moved = translatePointsPreservingSize(origPoints, origLogicals, 2, 2610, 2625, candles, tfSec, false);
  const movedLogicals = moved.map((p) => timeToLogicalIndex(p.time, candles, tfSec));
  assert.equal(movedLogicals[1] - movedLogicals[0], 2);
  assert.equal(moved[1].price - moved[0].price, 20);
  assert.equal(moved[0].time, candles[3].time);
  assert.equal(moved[1].time, candles[5].time);

  // Clicking on an unselected small rectangle's corner moves it (anchorIndex === -1) instead of resizing
  const rect = createDrawingObject('rectangle', 'OANDA:XAUUSD', origPoints, 1);
  const mapper = {
    width: 800,
    height: 500,
    plotWidth: 730,
    plotHeight: 470,
    symbol: 'OANDA:XAUUSD' as const,
    invertJpyUsd: false,
    candles,
    timeToX: (t: number) => 100 + timeToLogicalIndex(t, candles, tfSec) * 20,
    priceToY: (p: number) => 400 - (p - 2590) * 5,
    xToTime: (x: number) => candles[0].time + Math.round(((x - 100) / 20) * tfSec),
    yToPrice: (y: number) => 2590 + (400 - y) / 5,
  };
  const cornerX = mapper.timeToX(origPoints[0].time)!;
  const cornerY = mapper.priceToY(origPoints[0].price)!;
  const hitUnselected = hitTestDrawing(rect, { x: cornerX, y: cornerY }, mapper, 8, false);
  assert.equal(hitUnselected.hit, true);
  assert.equal(hitUnselected.anchorIndex, -1);

  const hitSelected = hitTestDrawing(rect, { x: cornerX, y: cornerY }, mapper, 8, true);
  assert.equal(hitSelected.hit, true);
  assert.equal(hitSelected.anchorIndex, 0);
});

test('drawing style changes persist per tool for new drawings and MTF timeToX stays strictly monotonic', () => {
  const st = useTradingStore.getState();
  const rect = createDrawingObject('rectangle', 'OANDA:XAUUSD', [
    { time: 1735916400, price: 2600 },
    { time: 1735920000, price: 2620 },
  ], 1);
  st.addDrawing(rect);
  st.updateDrawing(rect.id, {
    style: { ...rect.style, strokeColor: '#F23645', fillColor: '#F23645', fillOpacity: 0.3, showMidline: true },
  }, true);

  const remembered = useTradingStore.getState().toolDefaultStyles.rectangle;
  assert.equal(remembered?.strokeColor, '#F23645');
  assert.equal(remembered?.fillColor, '#F23645');
  assert.equal(remembered?.fillOpacity, 0.3);
  assert.equal(remembered?.showMidline, true);

  const nextRect = createDrawingObject(
    'rectangle',
    'OANDA:XAUUSD',
    [
      { time: 1735923600, price: 2610 },
      { time: 1735927200, price: 2630 },
    ],
    2,
    undefined,
    remembered
  );
  assert.equal(nextRect.style.strokeColor, '#F23645');
  assert.equal(nextRect.style.fillColor, '#F23645');
  assert.equal(nextRect.style.fillOpacity, 0.3);
  assert.equal(nextRect.style.showMidline, true);
  useTradingStore.getState().deleteDrawing(rect.id);

  // Cross-TF monotonic mapping: even if LWC timeScale has an offset (e.g. +500px),
  // a 15m trendline viewed on 1H across a weekend gap NEVER reverses direction (x0 < x1)
  const tfSec = 3600;
  const t0 = 1735916400;
  const h1Candles = [
    { time: t0, open: 1, high: 2, low: 1, close: 2, volume: 1 },
    { time: t0 + tfSec, open: 2, high: 3, low: 2, close: 3, volume: 1 },
    { time: t0 + 50 * tfSec, open: 3, high: 4, low: 3, close: 4, volume: 1 }, // weekend gap
  ];
  const coordMap = new Map<number, number>([
    [h1Candles[0].time, 500],
    [h1Candles[1].time, 512],
    [h1Candles[2].time, 524],
  ]);
  const lwcTimeToCoord = (t: number) => coordMap.get(t) ?? null;

  const sampleTimes = [
    t0 - 1800,           // before first bar
    t0,                  // exact bar 0
    t0 + 900,            // 15m sub-bar inside bar 0
    t0 + 2700,           // 45m sub-bar inside bar 0
    t0 + tfSec,          // exact bar 1
    t0 + tfSec + 900,    // 15m sub-bar before weekend gap
    t0 + tfSec + 2700,   // 45m sub-bar before weekend gap
    t0 + 50 * tfSec,     // exact bar 2 after weekend
    t0 + 50 * tfSec + 1800, // after last bar
  ];
  const xs = sampleTimes.map((t) => mapTimeToXMonotonic(t, h1Candles, tfSec, 12, lwcTimeToCoord));
  for (let i = 1; i < xs.length; i++) {
    assert.ok(xs[i - 1] != null && xs[i] != null, `x[${i}] should be non-null`);
    assert.ok(xs[i]! > xs[i - 1]!, `expected x[${i}] (${xs[i]}) > x[${i - 1}] (${xs[i - 1]})`);
  }
});

test('Exness order math: pending Limit/Stop detection, Price/Pips/USD/% brackets, validation & margin', () => {
  // Pending order auto-detection
  assert.equal(detectPendingOrderType('buy', 3640, 3650, 3650.25), 'limit');
  assert.equal(detectPendingOrderType('buy', 3660, 3650, 3650.25), 'stop');
  assert.equal(detectPendingOrderType('sell', 3660, 3650, 3650.25), 'limit');
  assert.equal(detectPendingOrderType('sell', 3640, 3650, 3650.25), 'stop');

  // XAUUSD: 1 lot = 100 oz, 1 pip = $0.10 => $10/pip per lot => at 0.1 lot, $1/pip
  const tpUsd = computeExnessBracket({
    kind: 'tp',
    unit: 'usd',
    value: 50,
    side: 'buy',
    entryPrice: 3650,
    lots: 0.1,
    balance: 10000,
    pipValuePerLotUsd: 10,
    symbol: 'OANDA:XAUUSD',
  });
  assert.equal(tpUsd.valid, true);
  assert.equal(tpUsd.pips, 50);
  assert.equal(tpUsd.price, 3655);
  assert.equal(tpUsd.pct, 0.5);

  // % of balance Stop Loss on Sell
  const slPct = computeExnessBracket({
    kind: 'sl',
    unit: 'pct',
    value: 1,
    side: 'sell',
    entryPrice: 3650,
    lots: 0.1,
    balance: 10000,
    pipValuePerLotUsd: 10,
    symbol: 'OANDA:XAUUSD',
  });
  assert.equal(slPct.valid, true);
  assert.equal(slPct.usd, 100);
  assert.equal(slPct.pips, 100);
  assert.equal(slPct.price, 3660);

  // Wrong-side validation: Buy SL above entry must be flagged invalid
  const invalidSl = computeExnessBracket({
    kind: 'sl',
    unit: 'price',
    value: 3665,
    side: 'buy',
    entryPrice: 3650,
    lots: 0.1,
    balance: 10000,
    pipValuePerLotUsd: 10,
    symbol: 'OANDA:XAUUSD',
  });
  assert.equal(invalidSl.valid, false);
  assert.ok(invalidSl.error?.includes('below entry'));

  // Margin at 1:500 for 0.1 lot XAUUSD @ 3650 = (0.1 * 100 * 3650) / 500 = $73.00
  assert.equal(computeOrderMarginUsd('OANDA:XAUUSD', 0.1, 3650, 500), 73);
});

test('Sandstorm default theme, matching wicks, dark/light themes, and 1-click Theme <-> Classic Blue markings', () => {
  const st = useTradingStore.getState();
  st.resetChartSettingsToOriginal();

  // Default Sandstorm theme: wicks match bodies, no grid lines, golden theme markings
  const def = useTradingStore.getState().chartSettings;
  assert.equal(def.backgroundColor, '#0D0D0D');
  assert.equal(def.bullColor, '#FF9800');
  assert.equal(def.bearColor, '#FFFFFF');
  assert.equal(def.wickBullColor, def.bullColor);
  assert.equal(def.wickBearColor, def.bearColor);
  assert.equal(def.showGrid, false);
  assert.equal(def.gridMode, 'none');
  assert.equal(def.drawingColorMode, 'theme');
  assert.equal(def.themeAccentColor, '#FFB300');

  // Add a golden trend line & rectangle
  const tl = createDrawingObject(
    'trend_line',
    'BTCUSD',
    [
      { time: 1735916400, price: 45000 },
      { time: 1735920000, price: 46000 },
    ],
    1
  );
  const rect = createDrawingObject(
    'rectangle',
    'BTCUSD',
    [
      { time: 1735916400, price: 45200 },
      { time: 1735920000, price: 45800 },
    ],
    2
  );
  assert.equal(tl.style.strokeColor, '#FFB300');
  assert.equal(rect.style.strokeColor, '#FFB300');
  st.addDrawing(tl);
  st.addDrawing(rect);

  // Switch to a light eye-care theme (Soft Mist): markings follow theme accent (#0D9488)
  st.applyChartTheme('soft_mist', { silent: true });
  const afterMist = useTradingStore.getState();
  assert.equal(afterMist.chartSettings.backgroundColor, '#EEF1F5');
  assert.equal(afterMist.chartSettings.wickBullColor, afterMist.chartSettings.bullColor);
  assert.equal(afterMist.chartSettings.wickBearColor, afterMist.chartSettings.bearColor);
  assert.equal(afterMist.chartSettings.showGrid, false);
  assert.equal(afterMist.drawings.find((d) => d.id === tl.id)?.style.strokeColor, '#0D9488');
  assert.equal(afterMist.drawings.find((d) => d.id === rect.id)?.style.fillColor, '#0D9488');

  // 1-click toggle to Classic Blue (#2962FF)
  st.toggleDrawingColorMode();
  const afterBlue = useTradingStore.getState();
  assert.equal(afterBlue.chartSettings.drawingColorMode, 'classic_blue');
  assert.equal(afterBlue.drawings.find((d) => d.id === tl.id)?.style.strokeColor, '#2962FF');
  assert.equal(afterBlue.drawings.find((d) => d.id === rect.id)?.style.strokeColor, '#2962FF');

  // Switching theme while in Classic Blue mode keeps markings blue (#2962FF)
  st.applyChartTheme('sandstorm', { silent: true });
  const afterSandBlue = useTradingStore.getState();
  assert.equal(afterSandBlue.chartSettings.backgroundColor, '#0D0D0D');
  assert.equal(afterSandBlue.drawings.find((d) => d.id === tl.id)?.style.strokeColor, '#2962FF');

  // Toggle back to Theme Color -> instantly restores Golden (#FFB300)
  st.toggleDrawingColorMode();
  const afterGold = useTradingStore.getState();
  assert.equal(afterGold.chartSettings.drawingColorMode, 'theme');
  assert.equal(afterGold.drawings.find((d) => d.id === tl.id)?.style.strokeColor, '#FFB300');

  // Cleanup
  st.deleteDrawings([tl.id, rect.id]);
  st.resetChartSettingsToOriginal();
});

test('synced lot/risk/SL/TP prefs, Exness Auto BE/Trailing Stop, and saved Order & SL/TP Hit History', () => {
  const st = useTradingStore.getState();
  st.clearOrderHistory();

  // 1. Syncing lot size & sizing mode keeps quickOrderMode & orderPanelPrefs in lockstep
  st.setQuickOrderLots('BTCUSD', 0.35);
  assert.equal(useTradingStore.getState().quickOrderLotsBySymbol.BTCUSD, 0.35);

  st.updateOrderPanelPrefs({
    sizeMode: 'risk_pct',
    riskValue: 1.5,
    slEnabled: true,
    slPips: 25,
    tpEnabled: true,
    tpPips: 50,
    oneClickTrading: true,
    leverage: 1000,
    autoBreakEvenEnabled: true,
    autoBreakEvenTriggerPips: 10,
    autoBreakEvenOffsetPips: 2,
    trailingStopEnabled: false,
  });
  assert.equal(useTradingStore.getState().quickOrderMode, 'risk');
  assert.equal(useTradingStore.getState().orderPanelPrefs.leverage, 1000);

  st.setQuickOrderMode('lots');
  assert.equal(useTradingStore.getState().orderPanelPrefs.sizeMode, 'lots');

  // 2. Place market order + trigger Auto Break-Even + trigger TP Hit on live ticks -> all saved in orderHistory
  st.updateActivePrice('BTCUSD', 50000, 1735916400);
  st.placeOrder({
    symbol: 'BTCUSD',
    side: 'buy',
    type: 'market',
    stopLoss: 49900,
    takeProfit: 50300,
    lots: 0.35,
    timeframe: '15m',
    source: 'Price Scale +',
  });

  const histAfterPlace = useTradingStore.getState().orderHistory;
  assert.equal(histAfterPlace[0].kind, 'order_placed');
  assert.equal(histAfterPlace[0].lots, 0.35);
  assert.equal(histAfterPlace[0].stopLoss, 49900);
  assert.equal(histAfterPlace[0].takeProfit, 50300);
  assert.equal(histAfterPlace[0].source, 'Price Scale +');

  // Price moves +150 -> triggers Auto Break-Even (trigger=10p, offset=2p)
  st.applyLiveTicks([
    {
      symbol: 'BTCUSD',
      price: 50150,
      prevClose: 50000,
      updatedAt: 1735916460 * 1000,
      source: 'binance',
      candle: { time: 1735916460, open: 50000, high: 50150, low: 50000, close: 50150, volume: 10 },
      isFinal: false,
    },
  ]);
  const posAfterBe = useTradingStore.getState().positions.find((p) => p.symbol === 'BTCUSD');
  assert.ok(posAfterBe, 'Position should remain open after Auto BE move');
  assert.ok(posAfterBe!.stopLoss! >= posAfterBe!.entryPrice, 'SL must move to at least breakeven');
  assert.ok(
    useTradingStore.getState().orderHistory.some((e) => e.kind === 'breakeven_triggered'),
    'Auto Break-Even event must be saved in orderHistory'
  );

  // Price hits TP @ 50350 -> logs tp_hit in orderHistory
  st.applyLiveTicks([
    {
      symbol: 'BTCUSD',
      price: 50350,
      prevClose: 50000,
      updatedAt: 1735916520 * 1000,
      source: 'binance',
      candle: { time: 1735916520, open: 50150, high: 50350, low: 50150, close: 50350, volume: 10 },
      isFinal: false,
    },
  ]);
  const tpEv = useTradingStore.getState().orderHistory.find((e) => e.kind === 'tp_hit');
  assert.ok(tpEv, 'TP Hit event must be saved in orderHistory');
  assert.ok((tpEv!.pnlUsd ?? 0) > 0, 'TP Hit should record positive P&L');

  // Cleanup
  st.clearOrderHistory();
  st.updateOrderPanelPrefs({
    autoBreakEvenEnabled: false,
    trailingStopEnabled: false,
    sizeMode: 'lots',
    leverage: 500,
  });
  st.setQuickOrderLots('BTCUSD', 0.1);
});

test('formatTickMarkInTz formats tickMarkType 0..4 accurately across UTC, Asia/Karachi, and America/New_York', () => {
  // 2026-01-15 12:30:45 UTC (winter: EST is UTC-5 => 07:30:45, PKT is UTC+5 => 17:30:45)
  const ts = Math.floor(Date.UTC(2026, 0, 15, 12, 30, 45) / 1000);

  // tickMarkType 0: Year
  assert.equal(formatTickMarkInTz(ts, 0, 'UTC'), '2026');
  assert.equal(formatTickMarkInTz(ts, 0, 'Asia/Karachi'), '2026');
  assert.equal(formatTickMarkInTz(ts, 0, 'America/New_York'), '2026');

  // tickMarkType 1: Month
  assert.equal(formatTickMarkInTz(ts, 1, 'UTC'), 'Jan');
  assert.equal(formatTickMarkInTz(ts, 1, 'Asia/Karachi'), 'Jan');
  assert.equal(formatTickMarkInTz(ts, 1, 'America/New_York'), 'Jan');

  // tickMarkType 2: DayOfMonth (and day 1 includes month name)
  assert.equal(formatTickMarkInTz(ts, 2, 'UTC'), '15');
  assert.equal(formatTickMarkInTz(ts, 2, 'Asia/Karachi'), '15');
  assert.equal(formatTickMarkInTz(ts, 2, 'America/New_York'), '15');
  const firstOfMonth = Math.floor(Date.UTC(2026, 1, 1, 12, 0, 0) / 1000);
  assert.match(formatTickMarkInTz(firstOfMonth, 2, 'UTC'), /1\s+Feb|Feb\s+1/);

  // tickMarkType 3: Time (HH:MM) — timezone offset shifts hours deterministically
  assert.equal(formatTickMarkInTz(ts, 3, 'UTC'), '12:30');
  assert.equal(formatTickMarkInTz(ts, 3, 'Asia/Karachi'), '17:30');
  assert.equal(formatTickMarkInTz(ts, 3, 'America/New_York'), '07:30');

  // tickMarkType 4: TimeWithSeconds (HH:MM:SS)
  assert.equal(formatTickMarkInTz(ts, 4, 'UTC'), '12:30:45');
  assert.equal(formatTickMarkInTz(ts, 4, 'Asia/Karachi'), '17:30:45');
  assert.equal(formatTickMarkInTz(ts, 4, 'America/New_York'), '07:30:45');

  // Non-finite timestamp safely returns empty string
  assert.equal(formatTickMarkInTz(Number.NaN, 3, 'UTC'), '');
});

test('toRenko keeps the latest 2000 bricks on long trends and caps bricks per candle', () => {
  // Trending series producing >2,200 bricks (each candle advances +10 with brickSize=1 => 10 bricks/candle * 240 = 2400 bricks)
  const start = 1_700_000_000;
  const trending = Array.from({ length: 241 }, (_, i) => {
    const p = 100 + i * 10;
    return {
      time: start + i * 60,
      open: p - 1,
      high: p + 1,
      low: p - 2,
      close: p,
      volume: 100,
    };
  });
  const bricks = toRenko(trending, 1);
  assert.equal(bricks.length, 2000, 'Should trim to MAX_RENKO_BRICKS (2000)');
  const lastCandleTime = trending[trending.length - 1].time;
  assert.ok(
    bricks[bricks.length - 1].time >= lastCandleTime,
    'Latest brick must reflect the latest candle timestamp instead of truncating in the past'
  );
  // First brick should be from later in the series (after dropping the oldest ~400 bricks)
  assert.ok(
    bricks[0].time > start + 30 * 60,
    'Oldest bricks should be discarded so recent price action is preserved'
  );
  // Strictly monotonic timestamps
  for (let i = 1; i < bricks.length; i++) {
    assert.ok(bricks[i].time > bricks[i - 1].time);
  }

  // Per-candle safety cap: single huge jump with tiny brickSize caps at MAX_BRICKS_PER_CANDLE (200)
  const jump = [
    { time: start, open: 100, high: 100, low: 100, close: 100, volume: 1 },
    { time: start + 60, open: 100, high: 10000, low: 100, close: 10000, volume: 1 },
  ];
  const capped = toRenko(jump, 0.1);
  assert.equal(capped.length, 200, 'Single candle jump should be capped at 200 bricks');
});

test('scalePriceRange with isLogScale scales geometrically around log midpoint and keeps from > 0', () => {
  // Geometric midpoint of [10, 1000] is sqrt(10 * 1000) = 100
  const logZoomIn = scalePriceRange({ from: 10, to: 1000 }, 0.5, 1e-6, true);
  assert.ok(logZoomIn);
  assert.ok(logZoomIn.from > 0);
  // Expected: exp(ln(100) ± ln(100)/2) => [10^1.5, 10^2.5] = [31.6227..., 316.227...]
  assert.ok(Math.abs(logZoomIn.from - Math.pow(10, 1.5)) < 1e-6);
  assert.ok(Math.abs(logZoomIn.to - Math.pow(10, 2.5)) < 1e-6);
  assert.ok(Math.abs(Math.sqrt(logZoomIn.from * logZoomIn.to) - 100) < 1e-6);

  const logZoomOut = scalePriceRange({ from: 10, to: 1000 }, 2, 1e-6, true);
  assert.ok(logZoomOut);
  assert.ok(logZoomOut.from > 0, 'Log zoom out must keep from strictly positive');
  // Expected: exp(ln(100) ± ln(100)*2) => [1, 10000]
  assert.ok(Math.abs(logZoomOut.from - 1) < 1e-6);
  assert.ok(Math.abs(logZoomOut.to - 10000) < 1e-6);
});

test('store addDrawing stamps paneId and jumpChartToTimestamp emits chartJumpEvent without toggling replayActive', () => {
  const st = useTradingStore.getState();
  const activePaneId = st.activePaneId;
  const activeSym = st.panes[0].symbol;

  // addDrawing stamps activePaneId when paneId is omitted
  const drw = createDrawingObject(
    'horizontal_line',
    activeSym,
    [{ time: 1735689600, price: 2500 }],
    1,
    { id: 'pane-stamp-test' }
  );
  assert.equal(drw.paneId, undefined);
  st.addDrawing(drw);
  const stored = useTradingStore.getState().drawings.find((d) => d.id === 'pane-stamp-test');
  assert.ok(stored);
  assert.equal(stored.paneId, activePaneId);

  // Explicit paneId is preserved
  const drwExplicit = createDrawingObject(
    'horizontal_line',
    activeSym,
    [{ time: 1735689600, price: 2510 }],
    2,
    { id: 'pane-stamp-explicit', paneId: 'pane_custom_2' }
  );
  st.addDrawing(drwExplicit);
  const storedExplicit = useTradingStore.getState().drawings.find((d) => d.id === 'pane-stamp-explicit');
  assert.equal(storedExplicit?.paneId, 'pane_custom_2');

  // Cleanup drawings
  st.deleteDrawings(['pane-stamp-test', 'pane-stamp-explicit']);

  // jumpChartToTimestamp increments seq and does NOT toggle replayActive
  const replayBefore = useTradingStore.getState().replayActive;
  const seqBefore = useTradingStore.getState().chartJumpEvent?.seq ?? 0;

  useTradingStore.getState().jumpChartToTimestamp(1735689600);
  const ev1 = useTradingStore.getState().chartJumpEvent;
  assert.ok(ev1);
  assert.equal(ev1.seq, seqBefore + 1);
  assert.equal(ev1.timestamp, 1735689600);
  assert.equal(ev1.paneId, activePaneId);
  assert.equal(useTradingStore.getState().replayActive, replayBefore);

  useTradingStore.getState().jumpChartToTimestamp(1735693200, 'pane_2');
  const ev2 = useTradingStore.getState().chartJumpEvent;
  assert.ok(ev2);
  assert.equal(ev2.seq, seqBefore + 2);
  assert.equal(ev2.timestamp, 1735693200);
  assert.equal(ev2.paneId, 'pane_2');
  assert.equal(useTradingStore.getState().replayActive, replayBefore);
});

test('sanitizeCandlesForChart enforces strict ascending unique timestamps and valid OHLC (zero-copy when clean)', () => {
  const clean = [
    { time: 1700000000, open: 100, high: 105, low: 98, close: 102, volume: 10 },
    { time: 1700000900, open: 102, high: 108, low: 101, close: 106, volume: 15 },
  ];
  assert.equal(sanitizeCandlesForChart(clean), clean, 'Clean arrays should return the same reference');

  const dirty = [
    { time: 1700001800, open: 105, high: 102, low: 109, close: 106, volume: -5 }, // out-of-order + inverted H/L + negative vol
    { time: 1700000900, open: 102, high: 104, low: 100, close: 103, volume: 8 },
    { time: 1700000900, open: 102, high: 106, low: 99, close: 105, volume: 12 }, // duplicate timestamp (later wins)
    { time: 1700002700, open: Number.NaN, high: 110, low: 95, close: 100, volume: 1 }, // invalid NaN
    { time: 1700003600, open: 0, high: 110, low: 95, close: 100, volume: 1 }, // non-positive price
  ];
  const fixed = sanitizeCandlesForChart(dirty);
  assert.equal(fixed.length, 2);
  assert.equal(fixed[0].time, 1700000900);
  assert.equal(fixed[0].close, 105);
  assert.equal(fixed[1].time, 1700001800);
  assert.equal(fixed[1].high, 109);
  assert.equal(fixed[1].low, 102);
  assert.equal(fixed[1].volume, 0);
});

test('computeTimeframeSwitchRange scales bar density to viewport width and preserves historical scroll focus', () => {
  const candles = Array.from({ length: 400 }, (_, i) => ({
    time: 1700000000 + i * 900,
    open: 100 + i * 0.1,
    high: 101 + i * 0.1,
    low: 99 + i * 0.1,
    close: 100.5 + i * 0.1,
    volume: 10,
  }));

  // Mobile plot width (~290px) shows ~39 crisp candles instead of cramming 110+
  const mobileBars = computeResponsiveBarCount(290, candles.length);
  const desktopBars = computeResponsiveBarCount(960, candles.length);
  assert.ok(mobileBars >= 36 && mobileBars <= 50, `Expected readable mobile bars, got ${mobileBars}`);
  assert.ok(desktopBars >= 100 && desktopBars <= 130, `Expected spacious desktop bars, got ${desktopBars}`);

  // When at latest edge, frames right edge cleanly with right offset
  const latestRange = computeTimeframeSwitchRange({
    candles,
    plotWidth: 290,
    wasAtLatestEdge: true,
    rightOffsetBars: 8,
  });
  assert.equal(latestRange.to, 408);
  assert.equal(latestRange.from, 400 - mobileBars);

  // When scrolled back to historical candle #150, switching TF centers around that timestamp
  const anchorTime = candles[150].time;
  const histRange = computeTimeframeSwitchRange({
    candles,
    plotWidth: 750,
    anchorTime,
    wasAtLatestEdge: false,
  });
  const mid = (histRange.from + histRange.to) / 2;
  assert.ok(Math.abs(mid - 150) <= 1, `Expected range centered near index 150, got ${mid}`);
});

test('isChunkLoadError identifies Vite/GitHub Pages dynamic import failures accurately', () => {
  assert.equal(
    isChunkLoadError(
      new TypeError(
        'Failed to fetch dynamically imported module: https://hamza-op.github.io/Trading-view-/assets/BottomDrawer-B0Pmww6v.js'
      )
    ),
    true
  );
  assert.equal(isChunkLoadError(new Error('Importing a module script failed.')), true);
  assert.equal(isChunkLoadError(new Error('ChunkLoadError: Loading chunk 12 failed')), true);
  assert.equal(isChunkLoadError(new Error('Cannot read properties of undefined')), false);
});

test('resolveTimeScaleRightOffsetUpdate prevents price-axis / option updates from jumping scrolled-back chart to current time', () => {
  // Touching the vertical price axis updates pane.autoScale while rightOffset is unchanged (12 -> 12):
  // MUST NOT pass rightOffset to LWC applyOptions (which would teleport to the latest bar).
  assert.deepEqual(
    resolveTimeScaleRightOffsetUpdate({
      nextRightOffset: 12,
      lastAppliedRightOffset: 12,
      visibleLogicalRange: { from: 40, to: 120 },
      totalCandles: 600,
    }),
    { shouldApplyRightOffset: false, shouldPreserveLogicalRange: false }
  );

  // User changes Right Margin setting while scrolled back in history -> apply option AND preserve range
  assert.deepEqual(
    resolveTimeScaleRightOffsetUpdate({
      nextRightOffset: 20,
      lastAppliedRightOffset: 12,
      visibleLogicalRange: { from: 40, to: 120 },
      totalCandles: 600,
    }),
    { shouldApplyRightOffset: true, shouldPreserveLogicalRange: true }
  );

  // User changes Right Margin setting while viewing latest bars -> apply option and allow live right-margin shift
  assert.deepEqual(
    resolveTimeScaleRightOffsetUpdate({
      nextRightOffset: 20,
      lastAppliedRightOffset: 12,
      visibleLogicalRange: { from: 520, to: 612 },
      totalCandles: 600,
    }),
    { shouldApplyRightOffset: true, shouldPreserveLogicalRange: false }
  );
});

test('Bar Replay scissor tool starts cleanly at current viewport without jumping back to previous backtest', async () => {
  const st = useTradingStore.getState();
  const paneId = st.activePaneId;
  const sym = st.panes.find((p) => p.id === paneId)!.symbol;

  const startSec = 1710000000;
  const bars = Array.from({ length: 3000 }, (_, i) => ({
    time: startSec + i * 60,
    open: 2000 + Math.sin(i / 25) * 15,
    high: 2002 + Math.sin(i / 25) * 15,
    low: 1998 + Math.sin(i / 25) * 15,
    close: 2001 + Math.sin(i / 25) * 15,
    volume: 50,
  }));
  st.setCustomDataset(sym, bars);
  st.setPaneTimeframe(paneId, '15m');

  if (useTradingStore.getState().replayActive) {
    useTradingStore.getState().toggleReplayMode();
  }

  // 1. Entering Replay opens scissor picking mode in-place (no timestamp cut, no jumpSeq bump)
  const seqBefore = useTradingStore.getState().replayJumpSeq;
  useTradingStore.getState().toggleReplayMode();
  let cur = useTradingStore.getState();
  assert.equal(cur.replayActive, true);
  assert.equal(cur.replayPickingBar, true);
  assert.equal(cur.replayTimestamp, null);
  assert.equal(cur.replayPreserveViewport, true);
  assert.equal(cur.replayJumpSeq, seqBefore, 'Entering scissor mode must not force a chart reload/jump');

  // 2. Cancelling scissor mode before cutting exits Replay cleanly with zero jump
  cur.setReplayPickingBar(false);
  cur = useTradingStore.getState();
  assert.equal(cur.replayActive, false);
  assert.equal(cur.replayPickingBar, false);
  assert.equal(cur.replayJumpSeq, seqBefore);

  // 3. Re-enter Replay and cut a candle with preserveViewport
  cur.toggleReplayMode();
  const cutTarget = startSec + 1200 * 60;
  await useTradingStore.getState().startReplayAtTimestamp(cutTarget, {
    alignToCandleEnd: true,
    preserveViewport: true,
  });
  cur = useTradingStore.getState();
  assert.equal(cur.replayActive, true);
  assert.equal(cur.replayPickingBar, false);
  assert.equal(cur.replayPreserveViewport, true);
  assert.ok(cur.replayTimestamp != null && cur.replayTimestamp >= cutTarget);
  const firstCutTs = cur.replayTimestamp!;

  // 4. Re-clicking Scissor button while in Replay uncovers chart in-place & cancelling restores cut
  cur.setReplayPickingBar(true);
  assert.equal(useTradingStore.getState().replayPickingBar, true);
  assert.equal(useTradingStore.getState().replayPreserveViewport, true);
  useTradingStore.getState().setReplayPickingBar(false);
  assert.equal(useTradingStore.getState().replayActive, true);
  assert.equal(useTradingStore.getState().replayPickingBar, false);
  assert.equal(useTradingStore.getState().replayTimestamp, firstCutTs);

  // 5. Exit Replay, then click Replay again -> NEVER returns to firstCutTs; opens fresh scissor tool in-place
  useTradingStore.getState().toggleReplayMode();
  assert.equal(useTradingStore.getState().replayActive, false);
  assert.equal(useTradingStore.getState().replayTimestamp, null);

  const seqAfterExit = useTradingStore.getState().replayJumpSeq;
  useTradingStore.getState().toggleReplayMode();
  cur = useTradingStore.getState();
  assert.equal(cur.replayActive, true);
  assert.equal(cur.replayPickingBar, true);
  assert.equal(cur.replayTimestamp, null, 'Clicking Replay after backtesting must not jump back to previous backtest');
  assert.equal(cur.replayStartTs, null);
  assert.equal(cur.replayJumpSeq, seqAfterExit);

  // Cleanup
  useTradingStore.getState().toggleReplayMode();
  useTradingStore.getState().clearCustomDataset(sym);
});

test('computeChartTypeSwitchRange preserves exact viewport across Candles <-> Line and Renko switches', () => {
  const start = 1735689600;
  const ohlc = Array.from({ length: 200 }, (_, i) => ({
    time: start + i * 900,
    open: 100 + i,
    high: 102 + i,
    low: 99 + i,
    close: 101 + i,
    volume: 10,
  }));

  // 1. Candles <-> Line (same bar timeline): preserves exact sub-bar logical range while scrolled back
  const scrolledRange = { from: 42.35, to: 118.75 };
  const lineRange = computeChartTypeSwitchRange(scrolledRange, ohlc, ohlc);
  assert.deepEqual(lineRange, scrolledRange);

  // 2. Candles -> Renko (different bar count, overlapping timestamps): keeps the same visible time window
  const renkoBricks = Array.from({ length: 60 }, (_, i) => ({
    time: start + i * 3000,
    open: 100 + i * 3,
    high: 103 + i * 3,
    low: 100 + i * 3,
    close: 103 + i * 3,
    volume: 30,
  }));
  const renkoRange = computeChartTypeSwitchRange({ from: 60, to: 120 }, ohlc, renkoBricks);
  assert.ok(renkoRange);
  const expectedFromTime = ohlc[60].time;
  const expectedToTime = ohlc[120].time;
  const actualFromTime = renkoBricks[Math.max(0, Math.round(renkoRange.from))].time;
  const actualToTime = renkoBricks[Math.min(renkoBricks.length - 1, Math.round(renkoRange.to))].time;
  assert.ok(Math.abs(actualFromTime - expectedFromTime) <= 3000);
  assert.ok(Math.abs(actualToTime - expectedToTime) <= 3000);

  // 3. Invalid/empty inputs return null safely
  assert.equal(computeChartTypeSwitchRange(null, ohlc, ohlc), null);
  assert.equal(computeChartTypeSwitchRange(scrolledRange, ohlc, []), null);
});
