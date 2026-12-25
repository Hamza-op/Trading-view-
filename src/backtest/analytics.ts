import { ClosedTrade } from '../data/types';

export interface EquityPoint {
  index: number;
  time: number;
  equity: number;
  drawdownUsd: number;
  drawdownPct: number;
}

export interface BreakdownRow {
  key: string;
  trades: number;
  wins: number;
  winRate: number;
  netPnlUsd: number;
  avgR: number;
}

export interface RDistributionBucket {
  label: string;
  minR: number;
  maxR: number;
  count: number;
  isPositive: boolean;
}

export interface PerformanceAnalytics {
  totalTrades: number;
  wins: number;
  losses: number;
  breakevens: number;
  netProfitUsd: number;
  netProfitPct: number;
  netR: number;
  winRatePct: number;
  profitFactor: number;
  expectancyUsd: number;
  expectancyR: number;
  maxDrawdownUsd: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  avgWinUsd: number;
  avgLossUsd: number;
  avgRR: number;
  longestWinStreak: number;
  longestLossStreak: number;
  equityCurve: EquityPoint[];
  rDistribution: RDistributionBucket[];
  bySymbol: BreakdownRow[];
  byTimeframe: BreakdownRow[];
  byDayOfWeek: BreakdownRow[];
  bySession: BreakdownRow[];
  byTag: BreakdownRow[];
  byHour: BreakdownRow[];
  byDirection: BreakdownRow[];
  byChecklist: BreakdownRow[];
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function buildBreakdown(
  trades: ClosedTrade[],
  keyFn: (t: ClosedTrade) => string
): BreakdownRow[] {
  const map = new Map<string, { trades: number; wins: number; netPnlUsd: number; sumR: number }>();
  for (const t of trades) {
    const k = keyFn(t);
    const cur = map.get(k) || { trades: 0, wins: 0, netPnlUsd: 0, sumR: 0 };
    cur.trades += 1;
    if (t.pnlUsd > 0) cur.wins += 1;
    cur.netPnlUsd += t.pnlUsd;
    cur.sumR += t.rMultiple;
    map.set(k, cur);
  }
  return Array.from(map.entries()).map(([key, v]) => ({
    key,
    trades: v.trades,
    wins: v.wins,
    winRate: v.trades > 0 ? Number(((v.wins / v.trades) * 100).toFixed(1)) : 0,
    netPnlUsd: Number(v.netPnlUsd.toFixed(2)),
    avgR: v.trades > 0 ? Number((v.sumR / v.trades).toFixed(2)) : 0,
  }));
}

function buildMultiKeyBreakdown(
  trades: ClosedTrade[],
  keysFn: (t: ClosedTrade) => string[]
): BreakdownRow[] {
  const map = new Map<string, { trades: number; wins: number; netPnlUsd: number; sumR: number }>();
  for (const t of trades) {
    const keys = keysFn(t);
    const effectiveKeys = keys.length > 0 ? keys : ['Untagged'];
    for (const k of effectiveKeys) {
      const cur = map.get(k) || { trades: 0, wins: 0, netPnlUsd: 0, sumR: 0 };
      cur.trades += 1;
      if (t.pnlUsd > 0) cur.wins += 1;
      cur.netPnlUsd += t.pnlUsd;
      cur.sumR += t.rMultiple;
      map.set(k, cur);
    }
  }
  return Array.from(map.entries())
    .map(([key, v]) => ({
      key,
      trades: v.trades,
      wins: v.wins,
      winRate: v.trades > 0 ? Number(((v.wins / v.trades) * 100).toFixed(1)) : 0,
      netPnlUsd: Number(v.netPnlUsd.toFixed(2)),
      avgR: v.trades > 0 ? Number((v.sumR / v.trades).toFixed(2)) : 0,
    }))
    .sort((a, b) => b.trades - a.trades);
}

function buildRDistribution(trades: ClosedTrade[]): RDistributionBucket[] {
  const buckets: RDistributionBucket[] = [
    { label: '<-2R', minR: -Infinity, maxR: -2, count: 0, isPositive: false },
    { label: '-2..-1R', minR: -2, maxR: -1, count: 0, isPositive: false },
    { label: '-1..0R', minR: -1, maxR: 0, count: 0, isPositive: false },
    { label: '0..1R', minR: 0, maxR: 1, count: 0, isPositive: true },
    { label: '1..2R', minR: 1, maxR: 2, count: 0, isPositive: true },
    { label: '2..3R', minR: 2, maxR: 3, count: 0, isPositive: true },
    { label: '>=3R', minR: 3, maxR: Infinity, count: 0, isPositive: true },
  ];
  for (const t of trades) {
    const r = t.rMultiple;
    for (const b of buckets) {
      if (r >= b.minR && r < b.maxR) {
        b.count++;
        break;
      }
    }
  }
  return buckets;
}

export function computePerformanceAnalytics(
  trades: ClosedTrade[],
  startingBalance: number
): PerformanceAnalytics {
  const sorted = [...trades].sort(
    (a, b) => (Number.isFinite(a.exitTime) ? a.exitTime : 0) - (Number.isFinite(b.exitTime) ? b.exitTime : 0)
  );
  const safeStart = Number.isFinite(startingBalance) ? Math.max(1, startingBalance) : 10000;

  let equity = safeStart;
  let peak = safeStart;
  let maxDdUsd = 0;
  let maxDdPct = 0;

  let wins = 0;
  let losses = 0;
  let breakevens = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let sumR = 0;
  let curWinStreak = 0;
  let curLossStreak = 0;
  let longestWinStreak = 0;
  let longestLossStreak = 0;

  const returnsPct: number[] = [];
  const equityCurve: EquityPoint[] = [
    {
      index: 0,
      time: Number.isFinite(sorted[0]?.entryTime) ? sorted[0].entryTime : Math.floor(Date.now() / 1000),
      equity: safeStart,
      drawdownUsd: 0,
      drawdownPct: 0,
    },
  ];

  for (let i = 0; i < sorted.length; i++) {
    const t = sorted[i];
    const pnl = Number.isFinite(t.pnlUsd) ? t.pnlUsd : 0;
    const rMult = Number.isFinite(t.rMultiple) ? t.rMultiple : 0;
    const prevEquity = Math.max(1, equity);
    equity += pnl;
    returnsPct.push(pnl / prevEquity);

    if (equity > peak) peak = equity;
    const ddUsd = Math.max(0, peak - equity);
    const ddPct = peak > 0 ? (ddUsd / peak) * 100 : 0;
    if (ddUsd > maxDdUsd) maxDdUsd = ddUsd;
    if (ddPct > maxDdPct) maxDdPct = ddPct;

    equityCurve.push({
      index: i + 1,
      time: Number.isFinite(t.exitTime) ? t.exitTime : 0,
      equity: Number(equity.toFixed(2)),
      drawdownUsd: Number(ddUsd.toFixed(2)),
      drawdownPct: Number(ddPct.toFixed(2)),
    });

    sumR += rMult;

    if (pnl > 0) {
      wins++;
      grossProfit += pnl;
      curWinStreak++;
      curLossStreak = 0;
      if (curWinStreak > longestWinStreak) longestWinStreak = curWinStreak;
    } else if (pnl < 0) {
      losses++;
      grossLoss += Math.abs(pnl);
      curLossStreak++;
      curWinStreak = 0;
      if (curLossStreak > longestLossStreak) longestLossStreak = curLossStreak;
    } else {
      breakevens++;
      curWinStreak = 0;
      curLossStreak = 0;
    }
  }

  const totalTrades = sorted.length;
  const netProfitUsd = Number((equity - safeStart).toFixed(2));
  const netProfitPct = Number(((netProfitUsd / safeStart) * 100).toFixed(2));
  const netR = Number(sumR.toFixed(2));
  const winRatePct = totalTrades > 0 ? Number(((wins / totalTrades) * 100).toFixed(1)) : 0;
  const profitFactor =
    grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? 99.99 : 0;
  const avgWinUsd = wins > 0 ? Number((grossProfit / wins).toFixed(2)) : 0;
  const avgLossUsd = losses > 0 ? Number((grossLoss / losses).toFixed(2)) : 0;
  const avgRR = avgLossUsd > 0 ? Number((avgWinUsd / avgLossUsd).toFixed(2)) : avgWinUsd > 0 ? 9.99 : 0;
  const expectancyUsd = totalTrades > 0 ? Number((netProfitUsd / totalTrades).toFixed(2)) : 0;
  const expectancyR = totalTrades > 0 ? Number((sumR / totalTrades).toFixed(2)) : 0;

  let sharpeRatio = 0;
  if (returnsPct.length >= 2) {
    const mean = returnsPct.reduce((a, b) => a + b, 0) / returnsPct.length;
    const variance =
      returnsPct.reduce((acc, r) => acc + (r - mean) * (r - mean), 0) / (returnsPct.length - 1);
    const std = Math.sqrt(variance);
    const rawSharpe = std > 1e-9 ? (mean / std) * Math.sqrt(Math.min(252, returnsPct.length)) : 0;
    sharpeRatio = Number.isFinite(rawSharpe) ? Number(rawSharpe.toFixed(2)) : 0;
  }

  return {
    totalTrades,
    wins,
    losses,
    breakevens,
    netProfitUsd,
    netProfitPct,
    netR,
    winRatePct,
    profitFactor,
    expectancyUsd,
    expectancyR,
    maxDrawdownUsd: Number(maxDdUsd.toFixed(2)),
    maxDrawdownPct: Number(maxDdPct.toFixed(2)),
    sharpeRatio,
    avgWinUsd,
    avgLossUsd,
    avgRR,
    longestWinStreak,
    longestLossStreak,
    equityCurve,
    rDistribution: buildRDistribution(sorted),
    bySymbol: buildBreakdown(sorted, (t) => t.symbol),
    byTimeframe: buildBreakdown(sorted, (t) => t.timeframe),
    byDayOfWeek: buildBreakdown(sorted, (t) =>
      Number.isFinite(t.entryTime) ? (DAY_NAMES[new Date(t.entryTime * 1000).getUTCDay()] ?? 'Unknown') : 'Unknown'
    ),
    bySession: buildBreakdown(sorted, (t) => t.session),
    byTag: buildMultiKeyBreakdown(sorted, (t) => t.tags ?? []),
    byHour: buildBreakdown(sorted, (t) => {
      if (!Number.isFinite(t.entryTime)) return 'Unknown';
      const h = new Date(t.entryTime * 1000).getUTCHours();
      return `${String(h).padStart(2, '0')}:00 UTC`;
    }).sort((a, b) => a.key.localeCompare(b.key)),
    byDirection: buildBreakdown(sorted, (t) => (t.side === 'buy' ? 'Long' : 'Short')),
    byChecklist: buildMultiKeyBreakdown(sorted, (t) =>
      t.checklist && t.checklist.length > 0 ? t.checklist : ['No Checklist']
    ),
  };
}
