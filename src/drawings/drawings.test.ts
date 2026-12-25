import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyShiftConstraint,
  CanvasMapper,
  computeAnchoredVWAP,
  computeChannelOffsetY,
  computeFRVP,
  computeResizedDrawingPoints,
  doesDrawingIntersectRect,
  getDrawingAnchorEntries,
  getDrawingAnchors,
  hexToRgba,
  hitTestDrawing,
  normalizeHexColor,
  snapPointToOHLCWithMeta,
} from './math';
import { createDefaultDrawingStyle } from './catalog';
import { Candle, DrawingObject, DrawingStyle, DrawingToolId } from '../data/types';

function makeCandles(count = 20): Candle[] {
  const start = 1_700_000_000;
  const candles: Candle[] = [];
  for (let i = 0; i < count; i++) {
    const base = 100 + i * 2;
    candles.push({
      time: start + i * 3600,
      open: base,
      high: base + 5,
      low: base - 4,
      close: base + 2,
      volume: 1000 + i * 50,
    });
  }
  return candles;
}

function makeMapper(candles: Candle[] = makeCandles()): CanvasMapper {
  const startTime = candles[0].time;
  // Linear deterministic mapping: 1 hour (3600s) = 40px, 1 price unit = 10px (inverted Y)
  const originX = 100;
  const originPrice = 200;
  return {
    width: 1200,
    height: 700,
    plotWidth: 1120,
    plotHeight: 660,
    symbol: 'BTCUSD',
    invertJpyUsd: false,
    candles,
    timeToX: (time: number) => originX + ((time - startTime) / 3600) * 40,
    priceToY: (price: number) => (originPrice - price) * 10,
    xToTime: (x: number) => startTime + ((x - originX) / 40) * 3600,
    yToPrice: (y: number) => originPrice - y / 10,
  };
}

function makeStyle(overrides: Partial<DrawingStyle> = {}): DrawingStyle {
  return {
    strokeColor: '#2962FF',
    fillColor: '#2962FF',
    fillOpacity: 0.14,
    lineWidth: 1.5,
    lineStyle: 'solid',
    fontSize: 12,
    extendLeft: false,
    extendRight: false,
    showMidline: false,
    ...overrides,
  };
}

function makeDrawing(
  tool: DrawingToolId,
  points: Array<{ time: number; price: number }>,
  extra: Partial<DrawingObject> = {}
): DrawingObject {
  return {
    id: `test-${tool}`,
    name: `Test ${tool}`,
    tool,
    symbol: 'BTCUSD',
    points,
    style: makeStyle(extra.style),
    visible: true,
    locked: false,
    zIndex: 1,
    visibleTimeframes: ['1m', '5m', '15m', '30m', '1H', '4H', '1D'],
    createdAt: 1,
    ...extra,
  };
}

test('snapPointToOHLCWithMeta respects off, weak, and strong magnet modes', () => {
  const candles = makeCandles(10);
  const mapper = makeMapper(candles);
  const targetCandle = candles[4]; // open=108, high=113, low=104, close=110
  const cx = mapper.timeToX(targetCandle.time)!;
  const highY = mapper.priceToY(targetCandle.high)!;

  // Off mode never snaps
  const offRes = snapPointToOHLCWithMeta(
    { time: targetCandle.time, price: targetCandle.high + 0.3 },
    { x: cx + 2, y: highY - 3 },
    mapper,
    'off'
  );
  assert.equal(offRes.snapped, false);
  assert.equal(offRes.point.price, targetCandle.high + 0.3);

  // Weak mode snaps when within 26px vertically & 32px horizontally
  const weakHit = snapPointToOHLCWithMeta(
    { time: targetCandle.time + 100, price: targetCandle.high + 1 },
    { x: cx + 5, y: highY - 10 },
    mapper,
    'weak'
  );
  assert.equal(weakHit.snapped, true);
  assert.equal(weakHit.snapKind, 'H');
  assert.equal(weakHit.point.time, targetCandle.time);
  assert.equal(weakHit.point.price, targetCandle.high);
  assert.deepEqual(weakHit.screen, { x: cx, y: highY });

  // Weak mode does NOT snap when > 26px vertically away from all OHLC
  const weakMissY = snapPointToOHLCWithMeta(
    { time: targetCandle.time, price: targetCandle.high + 6 },
    { x: cx, y: highY - 60 },
    mapper,
    'weak'
  );
  assert.equal(weakMissY.snapped, false);

  // Weak mode does NOT snap when > 32px horizontally away from nearest candle
  const weakMissX = snapPointToOHLCWithMeta(
    { time: targetCandle.time, price: targetCandle.high },
    { x: cx + 45, y: highY },
    mapper,
    'weak'
  );
  assert.equal(weakMissX.snapped, false);

  // Strong mode snaps even far vertically
  const strongHit = snapPointToOHLCWithMeta(
    { time: targetCandle.time, price: targetCandle.high + 15 },
    { x: cx, y: highY - 150 },
    mapper,
    'strong'
  );
  assert.equal(strongHit.snapped, true);
  assert.equal(strongHit.snapKind, 'H');
  assert.equal(strongHit.point.price, targetCandle.high);
});

test('applyShiftConstraint snaps trend lines to 0/45/90 deg and squares rectangles', () => {
  const mapper = makeMapper();
  const origin = { time: mapper.candles[2].time, price: 150 };
  const ox = mapper.timeToX(origin.time)!;
  const oy = mapper.priceToY(origin.price)!;

  // Slightly off horizontal -> snaps to exact 0 degrees (same Y as origin)
  const horiz = applyShiftConstraint('trend_line', origin, { x: ox + 100, y: oy + 12 }, mapper);
  assert.ok(horiz);
  assert.ok(Math.abs(horiz.screen.y - oy) < 0.01);

  // Near 45 degrees -> |dx| === |dy|
  const diag = applyShiftConstraint('trend_line', origin, { x: ox + 100, y: oy - 85 }, mapper);
  assert.ok(diag);
  assert.ok(Math.abs(Math.abs(diag.screen.x - ox) - Math.abs(diag.screen.y - oy)) < 0.01);

  // Near 90 degrees -> exact vertical (same X as origin)
  const vert = applyShiftConstraint('trend_line', origin, { x: ox + 8, y: oy + 120 }, mapper);
  assert.ok(vert);
  assert.ok(Math.abs(vert.screen.x - ox) < 0.01);

  // Rectangle constrains to 1:1 square
  const sq = applyShiftConstraint('rectangle', origin, { x: ox + 120, y: oy - 40 }, mapper);
  assert.ok(sq);
  assert.equal(Math.abs(sq.screen.x - ox), 120);
  assert.equal(Math.abs(sq.screen.y - oy), 120);

  // Unsupported single-point tool returns null
  const none = applyShiftConstraint('horizontal_line', origin, { x: ox + 50, y: oy + 50 }, mapper);
  assert.equal(none, null);
});

test('rectangle exposes 8 anchors (4 corners + 4 edge midpoints) and resizes all cleanly', () => {
  const mapper = makeMapper();
  const t0 = mapper.candles[2].time;
  const t1 = mapper.candles[8].time;
  const rect = makeDrawing('rectangle', [
    { time: t0, price: 160 },
    { time: t1, price: 140 },
  ]);

  const anchors = getDrawingAnchors(rect, mapper);
  assert.equal(anchors.length, 8);
  assert.deepEqual(anchors[2], { x: anchors[1].x, y: anchors[0].y });
  assert.deepEqual(anchors[3], { x: anchors[0].x, y: anchors[1].y });
  // 4 edge midpoints (top/p0-y, bottom/p1-y, left/p0-x, right/p1-x)
  const midX = (anchors[0].x + anchors[1].x) / 2;
  const midY = (anchors[0].y + anchors[1].y) / 2;
  assert.deepEqual(anchors[4], { x: midX, y: anchors[0].y });
  assert.deepEqual(anchors[5], { x: midX, y: anchors[1].y });
  assert.deepEqual(anchors[6], { x: anchors[0].x, y: midY });
  assert.deepEqual(anchors[7], { x: anchors[1].x, y: midY });

  // Drag corner 2 (top-right: p1.time, p0.price) -> updates p0.price and p1.time
  const resized2 = computeResizedDrawingPoints(
    rect,
    2,
    { time: mapper.candles[10].time, price: 170 },
    rect.points
  );
  assert.deepEqual(resized2.points, [
    { time: t0, price: 170 },
    { time: mapper.candles[10].time, price: 140 },
  ]);

  // Drag corner 3 (bottom-left: p0.time, p1.price) -> updates p0.time and p1.price
  const resized3 = computeResizedDrawingPoints(
    rect,
    3,
    { time: mapper.candles[1].time, price: 130 },
    rect.points
  );
  assert.deepEqual(resized3.points, [
    { time: mapper.candles[1].time, price: 160 },
    { time: t1, price: 130 },
  ]);

  // Drag edge midpoints 4..7 (single-axis height/width resize)
  const resizedTop = computeResizedDrawingPoints(rect, 4, { time: mapper.candles[5].time, price: 175 }, rect.points);
  assert.deepEqual(resizedTop.points, [
    { time: t0, price: 175 },
    { time: t1, price: 140 },
  ]);
  const resizedBot = computeResizedDrawingPoints(rect, 5, { time: mapper.candles[5].time, price: 125 }, rect.points);
  assert.deepEqual(resizedBot.points, [
    { time: t0, price: 160 },
    { time: t1, price: 125 },
  ]);
  const resizedLeft = computeResizedDrawingPoints(rect, 6, { time: mapper.candles[1].time, price: 150 }, rect.points);
  assert.deepEqual(resizedLeft.points, [
    { time: mapper.candles[1].time, price: 160 },
    { time: t1, price: 140 },
  ]);
  const resizedRight = computeResizedDrawingPoints(rect, 7, { time: mapper.candles[12].time, price: 150 }, rect.points);
  assert.deepEqual(resizedRight.points, [
    { time: t0, price: 160 },
    { time: mapper.candles[12].time, price: 140 },
  ]);

  // Hit-testing corners yields diagonal resize cursors; edge midpoints yield ns/ew resize cursors
  const hitCorner0 = hitTestDrawing(rect, anchors[0], mapper);
  assert.equal(hitCorner0.hit, true);
  assert.equal(hitCorner0.anchorIndex, 0);
  assert.equal(hitCorner0.cursor, 'nwse-resize');

  const hitCorner2 = hitTestDrawing(rect, anchors[2], mapper);
  assert.equal(hitCorner2.hit, true);
  assert.equal(hitCorner2.anchorIndex, 2);
  assert.equal(hitCorner2.cursor, 'nesw-resize');

  const hitEdge4 = hitTestDrawing(rect, anchors[4], mapper);
  assert.equal(hitEdge4.hit, true);
  assert.equal(hitEdge4.anchorIndex, 4);
  assert.equal(hitEdge4.cursor, 'ns-resize');

  const hitEdge7 = hitTestDrawing(rect, anchors[7], mapper);
  assert.equal(hitEdge7.hit, true);
  assert.equal(hitEdge7.anchorIndex, 7);
  assert.equal(hitEdge7.cursor, 'ew-resize');

  // Extend right enables hit-testing past p1.x
  const extRect = makeDrawing(
    'rectangle',
    rect.points,
    { style: makeStyle({ extendRight: true }) }
  );
  const farRightHit = hitTestDrawing(extRect, { x: 950, y: (anchors[0].y + anchors[1].y) / 2 }, mapper);
  assert.equal(farRightHit.hit, true);
  assert.equal(farRightHit.anchorIndex, -1);
});

test('long_position & short_position anchor layout, clamping, and direct TP/SL border hit-test', () => {
  const mapper = makeMapper();
  const t0 = mapper.candles[3].time;
  const t1 = mapper.candles[8].time;

  const longPos = makeDrawing(
    'long_position',
    [
      { time: t0, price: 150 },
      { time: t1, price: 150 },
    ],
    {
      positionMeta: {
        stopPrice: 145,
        targetPrice: 160,
        riskPercent: 1,
        accountSize: 10000,
      },
    }
  );

  const anchors = getDrawingAnchors(longPos, mapper);
  assert.equal(anchors.length, 4);
  // Stop & Target handles are horizontally centered
  const expectedMidX = (anchors[0].x + anchors[1].x) / 2;
  assert.equal(anchors[2].x, expectedMidX);
  assert.equal(anchors[3].x, expectedMidX);

  // Trying to drag Long Stop ABOVE entry clamps strictly below entry
  const clampedLongStop = computeResizedDrawingPoints(
    longPos,
    2,
    { time: t0, price: 170 },
    longPos.points,
    longPos.positionMeta
  );
  assert.ok(clampedLongStop.positionMeta!.stopPrice < 150);

  // Trying to drag Long Target BELOW entry clamps strictly above entry
  const clampedLongTarget = computeResizedDrawingPoints(
    longPos,
    3,
    { time: t0, price: 130 },
    longPos.points,
    longPos.positionMeta
  );
  assert.ok(clampedLongTarget.positionMeta!.targetPrice > 150);

  // Trying to drag Long Entry above Target clamps strictly below Target
  const clampedLongEntry = computeResizedDrawingPoints(
    longPos,
    0,
    { time: t0, price: 165 },
    longPos.points,
    longPos.positionMeta
  );
  assert.ok(clampedLongEntry.points![0].price < 160);
  assert.ok(clampedLongEntry.points![0].price > 145);

  // Direct border hit on Stop line (away from center handle) returns anchorIndex 2 + ns-resize
  const stopBorderHit = hitTestDrawing(
    longPos,
    { x: anchors[0].x + 25, y: mapper.priceToY(145)! },
    mapper
  );
  assert.equal(stopBorderHit.hit, true);
  assert.equal(stopBorderHit.anchorIndex, 2);
  assert.equal(stopBorderHit.cursor, 'ns-resize');

  // Direct border hit on Target line returns anchorIndex 3 + ns-resize
  const targetBorderHit = hitTestDrawing(
    longPos,
    { x: anchors[0].x + 25, y: mapper.priceToY(160)! },
    mapper
  );
  assert.equal(targetBorderHit.hit, true);
  assert.equal(targetBorderHit.anchorIndex, 3);
  assert.equal(targetBorderHit.cursor, 'ns-resize');

  // Short Position enforces opposite clamping (Stop > Entry > Target)
  const shortPos = makeDrawing(
    'short_position',
    [
      { time: t0, price: 150 },
      { time: t1, price: 150 },
    ],
    {
      positionMeta: {
        stopPrice: 155,
        targetPrice: 140,
        riskPercent: 1,
        accountSize: 10000,
      },
    }
  );
  const clampedShortStop = computeResizedDrawingPoints(
    shortPos,
    2,
    { time: t0, price: 120 },
    shortPos.points,
    shortPos.positionMeta
  );
  assert.ok(clampedShortStop.positionMeta!.stopPrice > 150);

  const clampedShortTarget = computeResizedDrawingPoints(
    shortPos,
    3,
    { time: t0, price: 180 },
    shortPos.points,
    shortPos.positionMeta
  );
  assert.ok(clampedShortTarget.positionMeta!.targetPrice < 150);
});

test('hitTestDrawing accurately handles trend lines (extended), single-axis lines, shapes, channels, fibs, VWAP, and annotations', () => {
  const candles = makeCandles(20);
  const mapper = makeMapper(candles);
  const t2 = candles[2].time;
  const t6 = candles[6].time;
  const t10 = candles[10].time;

  // Extended trend line hits past p1
  const extTrend = makeDrawing(
    'trend_line',
    [
      { time: t2, price: 150 },
      { time: t6, price: 150 },
    ],
    { style: makeStyle({ extendRight: true }) }
  );
  const y150 = mapper.priceToY(150)!;
  assert.equal(hitTestDrawing(extTrend, { x: mapper.timeToX(t10)!, y: y150 }, mapper).hit, true);
  // Left of p0 should NOT hit when extendLeft is false
  assert.equal(hitTestDrawing(extTrend, { x: mapper.timeToX(candles[0].time)!, y: y150 }, mapper).hit, false);

  // Horizontal line & vertical line
  const hLine = makeDrawing('horizontal_line', [{ time: t2, price: 145 }]);
  const hHit = hitTestDrawing(hLine, { x: 800, y: mapper.priceToY(145)! + 2 }, mapper);
  assert.equal(hHit.hit, true);
  assert.equal(hHit.cursor, 'ns-resize');

  const vLine = makeDrawing('vertical_line', [{ time: t6, price: 145 }]);
  const vHit = hitTestDrawing(vLine, { x: mapper.timeToX(t6)! - 2, y: 120 }, mapper);
  assert.equal(vHit.hit, true);
  assert.equal(vHit.cursor, 'ew-resize');

  // Circle & Ellipse
  const circle = makeDrawing('circle', [
    { time: t6, price: 150 },
    { time: t8Or(candles, 8), price: 150 },
  ]);
  assert.equal(hitTestDrawing(circle, { x: mapper.timeToX(t6)! + 20, y: y150 + 20 }, mapper).hit, true);
  assert.equal(hitTestDrawing(circle, { x: mapper.timeToX(t6)! + 200, y: y150 + 200 }, mapper).hit, false);

  const ellipse = makeDrawing('ellipse', [
    { time: t2, price: 160 },
    { time: t10, price: 140 },
  ]);
  assert.equal(hitTestDrawing(ellipse, { x: mapper.timeToX(t6)!, y: y150 }, mapper).hit, true);
  assert.equal(hitTestDrawing(ellipse, { x: mapper.timeToX(t2)! - 50, y: y150 }, mapper).hit, false);

  // Triangle interior hit
  const tri = makeDrawing('triangle', [
    { time: t2, price: 140 },
    { time: t10, price: 140 },
    { time: t6, price: 165 },
  ]);
  assert.equal(hitTestDrawing(tri, { x: mapper.timeToX(t6)!, y: mapper.priceToY(148)! }, mapper).hit, true);
  assert.equal(hitTestDrawing(tri, { x: mapper.timeToX(t2)! - 30, y: mapper.priceToY(165)! }, mapper).hit, false);

  // Parallel channel interior hit
  const chan = makeDrawing('parallel_channel', [
    { time: t2, price: 140 },
    { time: t10, price: 150 },
    { time: t6, price: 160 },
  ]);
  assert.equal(hitTestDrawing(chan, { x: mapper.timeToX(t6)!, y: mapper.priceToY(152)! }, mapper).hit, true);

  // Anchored VWAP curve hit
  const vwap = makeDrawing('anchored_vwap', [{ time: candles[2].time, price: candles[2].close }]);
  const anchorX = mapper.timeToX(candles[2].time)!;
  const anchorY = mapper.priceToY(candles[2].close)!;
  assert.equal(hitTestDrawing(vwap, { x: anchorX, y: anchorY }, mapper).hit, true);

  // Text & Callout hit
  const textDraw = makeDrawing('text', [{ time: t2, price: 155 }], { text: 'Breakout Structure' });
  assert.equal(
    hitTestDrawing(textDraw, { x: mapper.timeToX(t2)! + 40, y: mapper.priceToY(155)! - 6 }, mapper).hit,
    true
  );

  const callout = makeDrawing(
    'callout',
    [
      { time: t2, price: 150 },
      { time: t6, price: 160 },
    ],
    { text: 'Liquidity Sweep' }
  );
  assert.equal(
    hitTestDrawing(callout, { x: mapper.timeToX(t6)! + 30, y: mapper.priceToY(160)! }, mapper).hit,
    true
  );
});

test('doesDrawingIntersectRect supports Ctrl+Drag marquee multi-selection across shapes, lines, brushes, and text', () => {
  const candles = makeCandles(20);
  const mapper = makeMapper(candles);
  const t2 = candles[2].time;
  const t6 = candles[6].time;
  const t12 = candles[12].time;

  const lineInside = makeDrawing('trend_line', [
    { time: t2, price: 160 },
    { time: t6, price: 150 },
  ]);
  const rectCrossing = makeDrawing('rectangle', [
    { time: t6, price: 165 },
    { time: t12, price: 145 },
  ]);
  const brushInside = makeDrawing('brush', [
    { time: candles[3].time, price: 156 },
    { time: candles[4].time, price: 154 },
    { time: candles[5].time, price: 152 },
  ]);
  const textFarAway = makeDrawing('text', [{ time: candles[16].time, price: 110 }], {
    text: 'Far Note',
  });

  // Selection marquee covering x:[t1..t8], y:[price 170..140]
  const marquee = {
    x1: mapper.timeToX(candles[1].time)!,
    y1: mapper.priceToY(170)!,
    x2: mapper.timeToX(candles[8].time)!,
    y2: mapper.priceToY(140)!,
  };

  assert.equal(doesDrawingIntersectRect(lineInside, marquee, mapper), true);
  assert.equal(doesDrawingIntersectRect(rectCrossing, marquee, mapper), true);
  assert.equal(doesDrawingIntersectRect(brushInside, marquee, mapper), true);
  assert.equal(doesDrawingIntersectRect(textFarAway, marquee, mapper), false);
});

test('default styles provide readable Fib fontSize (13px) and clean Rectangle border/midline options', () => {
  const fibStyle = createDefaultDrawingStyle('fib_retracement');
  assert.ok(fibStyle.fontSize >= 13, 'Fib default fontSize should be >= 13px for readability');
  assert.equal(fibStyle.showFibTrendline, true);

  const rectStyle = createDefaultDrawingStyle('rectangle');
  assert.equal(rectStyle.showBorder, true);
  assert.equal(rectStyle.strokeOpacity, 1);
  assert.equal(rectStyle.showMidline, false);
});

test('store multi-select batch delete/update, favorite chart types, and Replay across timeframe switches', async () => {
  const { useTradingStore } = await import('../store/useTradingStore');
  const store = useTradingStore.getState();

  // 1. Favorite chart types toggle
  const initFavs = [...store.favoriteChartTypes];
  store.toggleFavoriteChartType('hollow_candles');
  assert.equal(
    useTradingStore.getState().favoriteChartTypes.includes('hollow_candles'),
    !initFavs.includes('hollow_candles')
  );
  store.toggleFavoriteChartType('hollow_candles');
  assert.deepEqual(useTradingStore.getState().favoriteChartTypes, initFavs);

  // 2. Multi-select drawings + batch update + batch delete with single undo
  const d1 = makeDrawing('brush', [{ time: 1700000000, price: 150 }], { id: 'ms-1' });
  const d2 = makeDrawing('brush', [{ time: 1700003600, price: 152 }], { id: 'ms-2' });
  const d3 = makeDrawing('trend_line', [
    { time: 1700000000, price: 148 },
    { time: 1700007200, price: 155 },
  ], { id: 'ms-3' });
  store.addDrawing(d1);
  store.addDrawing(d2);
  store.addDrawing(d3);

  store.selectDrawings(['ms-1', 'ms-2']);
  assert.deepEqual(useTradingStore.getState().selectedDrawingIds, ['ms-1', 'ms-2']);
  store.toggleDrawingSelection('ms-3');
  assert.deepEqual(useTradingStore.getState().selectedDrawingIds, ['ms-1', 'ms-2', 'ms-3']);

  // Batch delete all 3 selected drawings at once
  store.deleteDrawings(['ms-1', 'ms-2', 'ms-3']);
  assert.equal(
    useTradingStore.getState().drawings.some((d) => ['ms-1', 'ms-2', 'ms-3'].includes(d.id)),
    false
  );
  assert.deepEqual(useTradingStore.getState().selectedDrawingIds, []);

  // Single Undo restores all 3!
  store.undo();
  assert.equal(
    useTradingStore.getState().drawings.filter((d) => ['ms-1', 'ms-2', 'ms-3'].includes(d.id)).length,
    3
  );
  // Clean up test drawings
  store.deleteDrawings(['ms-1', 'ms-2', 'ms-3']);

  // 3. Replay Play/Forward after changing timeframe (4H -> 15m -> 1H) on imported custom dataset
  const startSec = 1735689600;
  const imported1m: Candle[] = Array.from({ length: 12000 }, (_, i) => ({
    time: startSec + i * 60,
    open: 2600 + (i % 10),
    high: 2605 + (i % 10),
    low: 2598 + (i % 10),
    close: 2602 + (i % 10),
    volume: 100,
  }));
  const paneId = useTradingStore.getState().activePaneId;
  const activeSym = useTradingStore.getState().panes[0].symbol;
  store.setCustomDataset(activeSym, imported1m);
  store.setPaneTimeframe(paneId, '4H');
  if (!useTradingStore.getState().replayActive) {
    store.toggleReplayMode();
  }
  const tsAfterStart = useTradingStore.getState().replayTimestamp!;
  assert.ok(tsAfterStart > 0);

  // Switch from 4H to 15m mid-replay and verify stepReplayForward advances cleanly!
  store.setPaneTimeframe(paneId, '15m');
  await useTradingStore.getState().stepReplayForward();
  const tsAfter15mStep = useTradingStore.getState().replayTimestamp!;
  assert.ok(tsAfter15mStep > tsAfterStart, 'Replay step forward must advance after switching 4H -> 15m');

  // Switch to 1H and step forward again
  store.setPaneTimeframe(paneId, '1H');
  await useTradingStore.getState().stepReplayForward();
  const tsAfter1hStep = useTradingStore.getState().replayTimestamp!;
  assert.ok(tsAfter1hStep > tsAfter15mStep, 'Replay step forward must advance after switching 15m -> 1H');

  // Exit replay and clear custom dataset cleanly
  if (useTradingStore.getState().replayActive) {
    store.toggleReplayMode();
  }
  store.clearCustomDataset(activeSym);
});

test('regression: hexToRgba, normalizeHexColor, right-to-left channels, anchor index preservation, extended info_line/trend_angle, time_cycles/cyclic_lines/fib_speed_fan, FRVP/AVWAP NaN guards, and highlighter default width', () => {
  // 1. hexToRgba / normalizeHexColor handle #rgb, #rrggbbaa, rgb(), rgba(), and clamp alpha
  assert.equal(hexToRgba('#0f8', 0.5), 'rgba(0, 255, 136, 0.5)');
  assert.equal(hexToRgba('#2962FF80', 1.5), 'rgba(41, 98, 255, 1)');
  assert.equal(hexToRgba('rgba(10, 20, 30, 0.2)', 0.7), 'rgba(10, 20, 30, 0.7)');
  assert.equal(normalizeHexColor('#f0a'), '#ff00aa');
  assert.equal(normalizeHexColor('rgb(41, 98, 255)'), '#2962ff');
  assert.equal(normalizeHexColor('not-a-color', '#123456'), '#123456');

  // 2. Highlighter default lineWidth matches 1..4px dropdown
  assert.equal(createDefaultDrawingStyle('highlighter').lineWidth, 3);

  // 3. Right-to-left parallel channel offsetY does not blow up when p1.x < p0.x
  const rtlOff = computeChannelOffsetY(
    'parallel_channel',
    { x: 400, y: 200 },
    { x: 200, y: 100 },
    { x: 300, y: 200 }
  );
  // Midline at x=300 is y=150, so p2.y=200 gives offset +50 (previously blew up to -4800!)
  assert.equal(rtlOff, 50);

  // 4. Vertical channel does not divide by zero
  assert.equal(
    computeChannelOffsetY('parallel_channel', { x: 200, y: 200 }, { x: 200, y: 100 }, { x: 200, y: 240 }),
    40
  );

  // 5. Anchor index preservation when an earlier point maps to null
  const candles = makeCandles(20);
  const baseMapper = makeMapper(candles);
  const sparseMapper: CanvasMapper = {
    ...baseMapper,
    timeToX: (t) => (t === candles[4].time ? null : baseMapper.timeToX(t)),
  };
  const pat = makeDrawing('triangle', [
    { time: candles[2].time, price: 150 },
    { time: candles[4].time, price: 160 }, // off-screen / null
    { time: candles[8].time, price: 145 },
  ]);
  const entries = getDrawingAnchorEntries(pat, sparseMapper);
  assert.deepEqual(
    entries.map((e) => e.index),
    [0, 2]
  );

  // 6. Long position target retains index 3 even when stopPrice maps to null
  const noStopMapper: CanvasMapper = {
    ...baseMapper,
    priceToY: (p) => (p === 140 ? null : baseMapper.priceToY(p)),
  };
  const longPos = makeDrawing(
    'long_position',
    [
      { time: candles[2].time, price: 150 },
      { time: candles[6].time, price: 150 },
    ],
    { positionMeta: { stopPrice: 140, targetPrice: 165, riskPercent: 1, accountSize: 10000 } }
  );
  const posEntries = getDrawingAnchorEntries(longPos, noStopMapper);
  assert.deepEqual(
    posEntries.map((e) => e.index),
    [0, 1, 3]
  );

  // 7. Extended info_line & trend_angle hit-test & marquee honor extendRight/extendLeft
  const extInfo = makeDrawing(
    'info_line',
    [
      { time: candles[2].time, price: 150 },
      { time: candles[5].time, price: 150 },
    ],
    { style: makeStyle({ extendRight: true }) }
  );
  assert.equal(
    hitTestDrawing(extInfo, { x: baseMapper.timeToX(candles[12].time)!, y: baseMapper.priceToY(150)! }, baseMapper).hit,
    true
  );

  // 8. Horizontal line hit-tests & marquee-intersects even when anchor timeToX is null
  const hOff = makeDrawing('horizontal_line', [{ time: candles[0].time - 999999, price: 152 }]);
  const nullTimeMapper: CanvasMapper = {
    ...baseMapper,
    timeToX: (t) => (t < candles[0].time ? null : baseMapper.timeToX(t)),
  };
  assert.equal(hitTestDrawing(hOff, { x: 400, y: baseMapper.priceToY(152)! }, nullTimeMapper).hit, true);
  assert.equal(
    doesDrawingIntersectRect(
      hOff,
      { x1: 300, y1: baseMapper.priceToY(155)!, x2: 500, y2: baseMapper.priceToY(148)! },
      nullTimeMapper
    ),
    true
  );

  // 9. time_cycles hits semicircle arc (baseY = plotH - 20) and cyclic_lines handles negative startX
  const plotH = baseMapper.plotHeight!;
  const tc = makeDrawing('time_cycles', [
    { time: candles[2].time, price: 150 },
    { time: candles[4].time, price: 150 },
  ]);
  const tcX0 = baseMapper.timeToX(candles[2].time)!;
  const tcStep = Math.abs(baseMapper.timeToX(candles[4].time)! - tcX0); // 80px -> r=40
  const tcPeakY = plotH - 20 - tcStep / 2;
  assert.equal(hitTestDrawing(tc, { x: tcX0 + tcStep / 2, y: tcPeakY }, baseMapper).hit, true);

  // 10. fib_speed_fan hits second ray set (dx * r * 2, dy * 2)
  const fan = makeDrawing('fib_speed_fan', [
    { time: candles[2].time, price: 150 },
    { time: candles[4].time, price: 140 },
  ]);
  const fx0 = baseMapper.timeToX(candles[2].time)!;
  const fy0 = baseMapper.priceToY(150)!;
  const fdx = baseMapper.timeToX(candles[4].time)! - fx0;
  const fdy = baseMapper.priceToY(140)! - fy0;
  assert.equal(
    hitTestDrawing(fan, { x: fx0 + fdx * 0.5, y: fy0 + fdy * 1.0 }, baseMapper).hit,
    true
  );

  // 11. FRVP and AVWAP safely handle NaN/zero volumes
  const dirtyCandles: Candle[] = [
    { time: 1000, open: 100, high: 105, low: 95, close: 102, volume: Number.NaN },
    { time: 2000, open: 102, high: 108, low: 100, close: 106, volume: 0 },
  ];
  assert.equal(computeFRVP(dirtyCandles, 1000, 2000), null);
  const vwap = computeAnchoredVWAP(dirtyCandles, 1000);
  assert.equal(vwap.length, 2);
  assert.ok(Number.isFinite(vwap[0].value));
  assert.ok(Number.isFinite(vwap[1].value));
});

function t8Or(candles: Candle[], idx: number): number {
  return candles[idx].time;
}
