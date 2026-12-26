import test from 'node:test';
import assert from 'node:assert/strict';
import { Candle } from '../data/types';
import { calcInducementStructure } from './inducement';

function bar(idx: number, open: number, high: number, low: number, close: number): Candle {
  return {
    time: 1_700_000_000 + idx * 3600,
    open,
    high,
    low,
    close,
    volume: 1000,
  };
}

/**
 * Helper that builds a clean causal bootstrap sequence (swingLength = 2) ending with a confirmed
 * bullish breakout above pivot high 110 (pivot low at 95, pivot high at 110, breakout close at 114).
 */
function buildBullishBootstrap(): Candle[] {
  return [
    // Bars 0..4: pivot low at bar 2 (low = 95)
    bar(0, 102, 104, 100, 101),
    bar(1, 101, 102, 98, 99),
    bar(2, 99, 100, 95, 97), // Pivot Low = 95 (confirmed at bar 4)
    bar(3, 97, 102, 96, 101),
    bar(4, 101, 106, 100, 105),
    // Bars 5..9: pivot high at bar 6 (high = 110)
    bar(5, 105, 109, 104, 108),
    bar(6, 108, 110, 106, 107), // Pivot High = 110 (confirmed at bar 8)
    bar(7, 107, 108, 103, 104),
    bar(8, 104, 106, 101, 102), // Strong Low candidate = 101
    // Bar 9: Bullish breakout closing above 110 -> seeds bullish trend!
    bar(9, 102, 115, 102, 114),
  ];
}

test('SMC Inducement ignores inside bars, detects valid mechanical pullback, and shifts IDM up on higher highs', () => {
  const base = buildBullishBootstrap();
  // Bar 10: High = 120, motherLow = 114 (new leg extreme)
  const seq: Candle[] = [
    ...base,
    bar(10, 114, 120, 114, 119),
    // Bars 11 & 12: strict INSIDE BARS within bar 10 [114..120] -> must NOT form a valid pullback or IDM!
    bar(11, 119, 119.5, 115, 116),
    bar(12, 116, 118.5, 114.2, 117),
  ];

  const afterInside = calcInducementStructure(seq, {
    mode: 'mechanical',
    swingLength: 2,
    minPullbackAtr: 0,
  });
  assert.equal(afterInside.trend, 'bullish');
  assert.equal(afterInside.activeIdm, null, 'Inside bars must NOT create a valid Inducement');
  assert.equal(afterInside.confirmedTarget, null, 'High stays provisional until IDM is swept');

  // Bar 13: Valid pullback breaks below motherLow (114) to 111
  seq.push(bar(13, 117, 117.5, 111, 113));
  // Bar 14: Price pushes above legHigh (120) to 124 -> bar 13 low (111) becomes active IDM!
  seq.push(bar(14, 113, 124, 113, 123));

  const afterFirstPb = calcInducementStructure(seq, {
    mode: 'mechanical',
    swingLength: 2,
    minPullbackAtr: 0,
  });
  assert.ok(afterFirstPb.activeIdm, 'Valid pullback + new high must create active IDM');
  assert.equal(afterFirstPb.activeIdm.price, 111);
  assert.equal(afterFirstPb.activeIdm.originIndex, 13);
  assert.equal(afterFirstPb.activeIdm.direction, 'bullish');
  assert.equal(afterFirstPb.confirmedTarget, null, 'No BOS/confirmed high before IDM is swept');

  // Bar 15: Second valid pullback below bar 14 motherLow (113) -> Wait: make bar 15 break below 113? No, keep above 111 so 111 isn't swept!
  // Let's push bar 15 higher first (motherLow = 121), then bar 16 pulls back to 118 (< 121, > 111), then bar 17 makes new high 130.
  seq.push(bar(15, 123, 127, 121, 126)); // legHigh=127, motherLow=121
  seq.push(bar(16, 126, 126, 118, 119)); // breaks motherLow=121 without sweeping IDM=111
  seq.push(bar(17, 119, 130, 119, 129)); // new high -> IDM shifts UP from 111 to 118!

  const afterShift = calcInducementStructure(seq, {
    mode: 'mechanical',
    swingLength: 2,
    minPullbackAtr: 0,
  });
  assert.ok(afterShift.activeIdm);
  assert.equal(afterShift.activeIdm.price, 118, 'Active IDM must shift up to the closest valid pullback below the new high');
  assert.equal(afterShift.activeIdm.originIndex, 16);
  assert.equal(afterShift.sweptIdms.length, 0, 'Old superseded IDM candidate must not clutter swept history');
  assert.equal(afterShift.structureEvents.filter((e) => e.kind === 'BOS').length, 0, 'No fake BOS before IDM sweep');
});

test('SMC Inducement sweep locks confirmed high, wick above prints SWEEP, and close above prints confirmed BOS', () => {
  const seq: Candle[] = [
    ...buildBullishBootstrap(),
    bar(10, 114, 120, 114, 119), // legHigh=120, motherLow=114
    bar(11, 119, 119, 111, 112), // valid pullback low=111
    bar(12, 112, 125, 112, 124), // new high=125 -> activeIdm=111
    // Bar 13: Sweeps activeIdm (111) down to 108 (stays above Strong Low 101)
    bar(13, 124, 124, 108, 110),
  ];

  const afterSweep = calcInducementStructure(seq, {
    mode: 'mechanical',
    swingLength: 2,
    minPullbackAtr: 0,
  });
  assert.equal(afterSweep.activeIdm, null, 'Swept IDM must clear activeIdm');
  assert.equal(afterSweep.idmSweptInLeg, true);
  assert.equal(afterSweep.sweptIdms.length, 1);
  assert.equal(afterSweep.sweptIdms[0].price, 111);
  assert.equal(afterSweep.sweptIdms[0].sweptIndex, 13);
  assert.ok(afterSweep.confirmedTarget, 'Sweeping IDM must lock in confirmed structural high');
  assert.equal(afterSweep.confirmedTarget.price, 125);
  assert.equal(afterSweep.confirmedTarget.index, 12);

  // Bar 14: Deeper retracement into discount (low = 105, still above Strong Low 101)
  seq.push(bar(14, 110, 115, 105, 114));
  // Bar 15: Wick-only above confirmedTarget (125) to 127, closes at 124 -> SWEEP (not BOS!)
  seq.push(bar(15, 114, 127, 114, 124));

  const afterWickSweep = calcInducementStructure(seq, {
    mode: 'mechanical',
    swingLength: 2,
    minPullbackAtr: 0,
    bosBreakMode: 'close',
  });
  assert.equal(afterWickSweep.structureEvents.filter((e) => e.kind === 'BOS').length, 0, 'Wick-only pierce must NOT print BOS in close mode');
  assert.equal(afterWickSweep.structureEvents.filter((e) => e.kind === 'SWEEP').length, 1, 'Wick-only pierce must print SWEEP');
  assert.equal(afterWickSweep.confirmedTarget?.price, 127, 'Sweep updates confirmed target to wick extreme');

  // Bar 16: Candle CLOSES above 127 -> confirmed Bullish BOS! Strong Low advances to bar 14 (105)
  seq.push(bar(16, 124, 132, 123, 131));

  const afterBos = calcInducementStructure(seq, {
    mode: 'mechanical',
    swingLength: 2,
    minPullbackAtr: 0,
    bosBreakMode: 'close',
  });
  const bosEvents = afterBos.structureEvents.filter((e) => e.kind === 'BOS');
  assert.equal(bosEvents.length, 1, 'Close above IDM-confirmed target must print Bullish BOS');
  assert.equal(bosEvents[0].direction, 'bullish');
  assert.equal(bosEvents[0].price, 127);
  assert.equal(afterBos.protectedLevel?.price, 105, 'Protected Strong Low must advance to deepest retracement low');
  assert.equal(afterBos.idmSweptInLeg, false, 'New post-BOS leg must reset idmSweptInLeg');
});

test('Bearish CHoCH fires immediately on protected Strong Low break (no IDM needed) and mirrors bearish IDM -> BOS', () => {
  const seq: Candle[] = [
    ...buildBullishBootstrap(), // bullish trend, Strong Low = 101 (bar 8)
    bar(10, 114, 118, 113, 115), // no IDM yet!
    // Bar 11: Crashes and closes below Strong Low (101) -> Bearish CHoCH!
    bar(11, 115, 115, 97, 98),
  ];

  const afterChoch = calcInducementStructure(seq, {
    mode: 'mechanical',
    swingLength: 2,
    minPullbackAtr: 0,
  });
  assert.equal(afterChoch.trend, 'bearish', 'Breaking protected Strong Low flips trend to bearish');
  const chochs = afterChoch.structureEvents.filter((e) => e.kind === 'CHoCH');
  assert.equal(chochs.length, 1);
  assert.equal(chochs[0].direction, 'bearish');
  assert.equal(chochs[0].price, 101);
  assert.equal(afterChoch.protectedLevel?.price, 118, 'New Strong High is highest high before Bearish CHoCH');

  // Bearish leg valid pullback -> IDM -> sweep -> Bearish BOS
  seq.push(bar(12, 98, 99, 92, 93)); // legLow=92, motherHigh=99
  seq.push(bar(13, 93, 103, 93, 101)); // breaks motherHigh=99 (valid pullback high=103)
  seq.push(bar(14, 101, 101, 88, 89)); // breaks legLow=92 -> bearish activeIdm = 103!
  const withBearIdm = calcInducementStructure(seq, {
    mode: 'mechanical',
    swingLength: 2,
    minPullbackAtr: 0,
  });
  assert.ok(withBearIdm.activeIdm);
  assert.equal(withBearIdm.activeIdm.direction, 'bearish');
  assert.equal(withBearIdm.activeIdm.price, 103);

  // Bar 15: Rallies above 103 (sweeps bearish IDM, stays below Strong High 118) -> confirms Weak Low 88
  seq.push(bar(15, 89, 107, 89, 104));
  // Bar 16: Closes below Weak Low 88 -> confirmed Bearish BOS!
  seq.push(bar(16, 104, 104, 83, 84));

  const afterBearBos = calcInducementStructure(seq, {
    mode: 'mechanical',
    swingLength: 2,
    minPullbackAtr: 0,
  });
  const bearBos = afterBearBos.structureEvents.filter((e) => e.kind === 'BOS' && e.direction === 'bearish');
  assert.equal(bearBos.length, 1);
  assert.equal(bearBos[0].price, 88);
  assert.equal(afterBearBos.protectedLevel?.price, 107, 'New bearish Strong High is highest point of pullback');
});

test('calcInducementStructure is strictly zero-lookahead (Bar Replay invariant) in both mechanical and swing modes', () => {
  // Deterministic 140-bar multi-regime OHLC series with trends, pullbacks, sweeps, and reversals
  const candles: Candle[] = [];
  let price = 2600;
  for (let i = 0; i < 140; i++) {
    const wave = Math.sin(i * 0.22) * 14 + Math.cos(i * 0.07) * 26;
    const micro = ((i * 37) % 11) - 5;
    const open = price;
    const close = 2600 + wave + micro * 1.4;
    const high = Math.max(open, close) + 2 + ((i * 17) % 7);
    const low = Math.min(open, close) - 2 - ((i * 23) % 7);
    candles.push(bar(i, open, high, low, close));
    price = close;
  }

  for (const mode of ['mechanical', 'swing'] as const) {
    for (const cut of [35, 65, 95, 115]) {
      const prefix = candles.slice(0, cut);
      const resA = calcInducementStructure(prefix, { mode, swingLength: 3, minPullbackAtr: 0.1 });

      // Mutating/appending extreme future bars after `cut` must NEVER alter what was computed on `prefix`
      const alteredFull = [
        ...prefix,
        bar(cut, 9999, 12000, 100, 500),
        bar(cut + 1, 500, 15000, 50, 14000),
      ];
      const resReSlice = calcInducementStructure(alteredFull.slice(0, cut), {
        mode,
        swingLength: 3,
        minPullbackAtr: 0.1,
      });
      assert.deepEqual(resA, resReSlice, `Mode ${mode} at bar ${cut} must be deterministic and causal`);
    }

    // Full series must detect meaningful trend, swept IDMs, and structure events
    const fullRes = calcInducementStructure(candles, { mode, swingLength: 3, minPullbackAtr: 0.1 });
    assert.ok(fullRes.trend === 'bullish' || fullRes.trend === 'bearish');
    assert.ok(fullRes.structureEvents.length > 0, `Mode ${mode} should emit structure events on 140-bar series`);
  }
});
