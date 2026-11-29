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

export interface PerformanceAnalytics {
  totalTrades: number;
  wins: number;
  losses: number;
  breakevens: number;
  netProfitUsd: number;
  netProfitPct: number;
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
  bySymbol: BreakdownRow[];
  byTimeframe: BreakdownRow[];
  byDayOfWeek: BreakdownRow[];
  bySession: BreakdownRow[];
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

export function computePerformanceAnalytics(
  trades: ClosedTrade[],
  startingBalance: number
): PerformanceAnalytics {
  const sorted = [...trades].sort((a, b) => a.exitTime - b.exitTime);
  const safeStart = Math.max(1, startingBalance);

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
      time: sorted[0]?.entryTime ?? Math.floor(Date.now() / 1000),
      equity: safeStart,
      drawdownUsd: 0,
      drawdownPct: 0,
    },
  ];

  for (let i = 0; i < sorted.length; i++) {
    const t = sorted[i];
    const prevEquity = Math.max(1, equity);
    equity += t.pnlUsd;
    returnsPct.push(t.pnlUsd / prevEquity);

    if (equity > peak) peak = equity;
    const ddUsd = Math.max(0, peak - equity);
    const ddPct = peak > 0 ? (ddUsd / peak) * 100 : 0;
    if (ddUsd > maxDdUsd) maxDdUsd = ddUsd;
    if (ddPct > maxDdPct) maxDdPct = ddPct;

    equityCurve.push({
      index: i + 1,
      time: t.exitTime,
      equity: Number(equity.toFixed(2)),
      drawdownUsd: Number(ddUsd.toFixed(2)),
      drawdownPct: Number(ddPct.toFixed(2)),
    });

    sumR += t.rMultiple;

    if (t.pnlUsd > 0) {
      wins++;
      grossProfit += t.pnlUsd;
      curWinStreak++;
      curLossStreak = 0;
      if (curWinStreak > longestWinStreak) longestWinStreak = curWinStreak;
    } else if (t.pnlUsd < 0) {
      losses++;
      grossLoss += Math.abs(t.pnlUsd);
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
  const winRatePct = totalTrades > 0 ? Number(((wins / totalTrades) * 100).toFixed(1)) : 0;
  const profitFactor =
    grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? 99.99 : 0;
  const avgWinUsd = wins > 0 ? Number((grossProfit / wins).toFixed(2)) : 0;
  const avgLossUsd = losses > 0 ? Number((grossLoss / losses).toFixed(2)) : 0;
  const avgRR = avgLossUsd > 0 ? Number((avgWinUsd / avgLossUsd).toFixed(2)) : avgWinUsd > 0 ? 9.99 : 0;
  const expectancyUsd = totalTrades > 0 ? Number((netProfitUsd / totalTrades).toFixed(2)) : 0;
  const expectancyR = totalTrades > 0 ? Number((sumR / totalTrades).toFixed(2)) : 0;

  // Annualized-style per-trade Sharpe Ratio approximation
  let sharpeRatio = 0;
  if (returnsPct.length >= 2) {
    const mean = returnsPct.reduce((a, b) => a + b, 0) / returnsPct.length;
    const variance =
      returnsPct.reduce((acc, r) => acc + (r - mean) * (r - mean), 0) / (returnsPct.length - 1);
    const std = Math.sqrt(variance);
    sharpeRatio = std > 1e-9 ? Number(((mean / std) * Math.sqrt(Math.min(252, returnsPct.length))).toFixed(2)) : 0;
  }

  return {
    totalTrades,
    wins,
    losses,
    breakevens,
    netProfitUsd,
    netProfitPct,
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
    bySymbol: buildBreakdown(sorted, (t) => t.symbol),
    byTimeframe: buildBreakdown(sorted, (t) => t.timeframe),
    byDayOfWeek: buildBreakdown(sorted, (t) => DAY_NAMES[new Date(t.entryTime * 1000).getUTCDay()]),
    bySession: buildBreakdown(sorted, (t) => t.session),
  };
}
