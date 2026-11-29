import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyShiftConstraint,
  CanvasMapper,
  computeResizedDrawingPoints,
  getDrawingAnchors,
  hitTestDrawing,
  snapPointToOHLCWithMeta,
} from './math';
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

test('rectangle exposes 4 corner anchors and resizes all 4 corners cleanly', () => {
  const mapper = makeMapper();
  const t0 = mapper.candles[2].time;
  const t1 = mapper.candles[8].time;
  const rect = makeDrawing('rectangle', [
    { time: t0, price: 160 },
    { time: t1, price: 140 },
  ]);

  const anchors = getDrawingAnchors(rect, mapper);
  assert.equal(anchors.length, 4);
  assert.deepEqual(anchors[2], { x: anchors[1].x, y: anchors[0].y });
  assert.deepEqual(anchors[3], { x: anchors[0].x, y: anchors[1].y });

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

  // Hit-testing corners yields diagonal resize cursors
  const hitCorner0 = hitTestDrawing(rect, anchors[0], mapper);
  assert.equal(hitCorner0.hit, true);
  assert.equal(hitCorner0.anchorIndex, 0);
  assert.equal(hitCorner0.cursor, 'nwse-resize');

  const hitCorner2 = hitTestDrawing(rect, anchors[2], mapper);
  assert.equal(hitCorner2.hit, true);
  assert.equal(hitCorner2.anchorIndex, 2);
  assert.equal(hitCorner2.cursor, 'nesw-resize');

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

function t8Or(candles: Candle[], idx: number): number {
  return candles[idx].time;
}
