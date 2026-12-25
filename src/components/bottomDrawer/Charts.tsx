import React, { useMemo } from 'react';
import { SavedRun } from '../../data/types';
import {
  computePerformanceAnalytics,
  EquityPoint,
  RDistributionBucket,
} from '../../backtest/analytics';

export const JOURNAL_PRESET_TAGS = [
  'A+ Setup',
  'HTF Aligned',
  'Liquidity Sweep',
  'OB Retest',
  'MSNR Level',
  'CRT Sweep',
  'Killzone',
];

export const MISTAKE_TAGS = [
  'Early Exit',
  'FOMO',
  'Moved SL',
  'Over-sized',
  'Ignored HTF',
  'Chased Entry',
];

export function formatDuration(sec?: number): string {
  if (sec == null || sec < 0) return '—';
  if (sec < 60) return `${Math.round(sec)}s`;
  const mins = Math.floor(sec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remM = mins % 60;
  if (hrs < 24) return `${hrs}h ${remM}m`;
  const days = Math.floor(hrs / 24);
  return `${days}d ${hrs % 24}h`;
}

function safeMinMax(values: number[], seed?: number): [number, number] {
  let min = seed != null && Number.isFinite(seed) ? seed : Infinity;
  let max = seed != null && Number.isFinite(seed) ? seed : -Infinity;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  return [min, max];
}

export const EquityChartSvg: React.FC<{ curve: EquityPoint[]; startingBalance: number; title?: string }> = ({
  curve,
  startingBalance,
  title = 'Equity Curve',
}) => {
  if (curve.length < 2) {
    return (
      <div className="h-32 flex items-center justify-center text-xs text-[#9598A1] border border-[#2E2E2E] rounded bg-[#0F0F0F]">
        Execute trades or run a strategy to plot your equity curve.
      </div>
    );
  }

  const safeStart = Number.isFinite(startingBalance) ? startingBalance : 0;
  const W = 520;
  const H = 128;
  const pad = 12;
  const equities = curve.map((p) => (Number.isFinite(p.equity) ? p.equity : safeStart));
  const [minEq, maxEq] = safeMinMax(equities, safeStart);
  const span = Math.max(1, maxEq - minEq);

  const xAt = (i: number) => pad + (i / (curve.length - 1)) * (W - pad * 2);
  const yAt = (eq: number) => H - pad - ((eq - minEq) / span) * (H - pad * 2);
  const baseY = yAt(safeStart);

  const eqLine = equities
    .map((eq, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(eq).toFixed(1)}`)
    .join(' ');
  const eqArea = `${eqLine} L ${xAt(equities.length - 1).toFixed(1)} ${H - pad} L ${xAt(0).toFixed(1)} ${H - pad} Z`;

  const finalEq = equities[equities.length - 1];
  const isProfit = finalEq >= safeStart;

  return (
    <div className="border border-[#2E2E2E] rounded bg-[#0F0F0F] p-2">
      <div className="flex items-center justify-between text-[11px] mb-1">
        <span className="text-[#9598A1] font-medium">{title}</span>
        <span className={`font-mono font-semibold tabular-nums ${isProfit ? 'text-[#089981]' : 'text-[#F23645]'}`}>
          ${finalEq.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-28 block">
        <line
          x1={pad}
          y1={baseY}
          x2={W - pad}
          y2={baseY}
          stroke="#2E2E2E"
          strokeDasharray="4 4"
          strokeWidth="1"
        />
        <path d={eqArea} fill={isProfit ? 'rgba(38, 166, 154, 0.16)' : 'rgba(239, 83, 80, 0.14)'} />
        <path
          d={eqLine}
          fill="none"
          stroke={isProfit ? '#089981' : '#F23645'}
          strokeWidth="2"
        />
      </svg>
    </div>
  );
};

export const DrawdownChartSvg: React.FC<{ curve: EquityPoint[] }> = ({ curve }) => {
  if (curve.length < 2) {
    return (
      <div className="h-32 flex items-center justify-center text-xs text-[#9598A1] border border-[#2E2E2E] rounded bg-[#0F0F0F]">
        Drawdown curve appears after closed trades.
      </div>
    );
  }

  const W = 520;
  const H = 128;
  const pad = 12;
  const dds = curve.map((p) => (Number.isFinite(p.drawdownPct) ? Math.max(0, p.drawdownPct) : 0));
  const [, actualMaxDd] = safeMinMax(dds, 0);
  const scaleMaxDd = Math.max(1, actualMaxDd);
  const xAt = (i: number) => pad + (i / (dds.length - 1)) * (W - pad * 2);
  const yAt = (dd: number) => pad + (dd / scaleMaxDd) * (H - pad * 2);

  const ddLine = dds
    .map((dd, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(dd).toFixed(1)}`)
    .join(' ');
  const ddArea = `M ${xAt(0).toFixed(1)} ${pad} ${ddLine.slice(1)} L ${xAt(dds.length - 1).toFixed(1)} ${pad} Z`;

  return (
    <div className="border border-[#2E2E2E] rounded bg-[#0F0F0F] p-2">
      <div className="flex items-center justify-between text-[11px] mb-1">
        <span className="text-[#9598A1] font-medium">Drawdown Curve (%)</span>
        <span className="font-mono font-semibold tabular-nums text-[#F23645]">
          Max -{actualMaxDd.toFixed(2)}%
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-28 block">
        <line x1={pad} y1={pad} x2={W - pad} y2={pad} stroke="#2E2E2E" strokeWidth="1" />
        <path d={ddArea} fill="rgba(239, 83, 80, 0.22)" />
        <path d={ddLine} fill="none" stroke="#F23645" strokeWidth="1.8" />
      </svg>
    </div>
  );
};

export const RHistogramSvg: React.FC<{ buckets: RDistributionBucket[] }> = ({ buckets }) => {
  let maxCount = 1;
  let total = 0;
  for (const b of buckets) {
    const c = Number.isFinite(b.count) ? Math.max(0, b.count) : 0;
    if (c > maxCount) maxCount = c;
    total += c;
  }

  if (total === 0) {
    return (
      <div className="h-32 flex items-center justify-center text-xs text-[#9598A1] border border-[#2E2E2E] rounded bg-[#0F0F0F]">
        R-multiple histogram appears after closed trades.
      </div>
    );
  }

  return (
    <div className="border border-[#2E2E2E] rounded bg-[#0F0F0F] p-2">
      <div className="flex items-center justify-between text-[11px] mb-1.5">
        <span className="text-[#9598A1] font-medium">R-Multiple Distribution</span>
        <span className="font-mono text-[10px] text-[#9598A1]">{total} trades</span>
      </div>
      <div className="grid grid-cols-7 gap-1.5 items-end h-24 pt-2">
        {buckets.map((b) => {
          const pct = Math.round((b.count / maxCount) * 100);
          return (
            <div key={b.label} className="flex flex-col items-center h-full justify-end gap-1">
              <span className="text-[10px] font-mono text-[#DBDBDB] tabular-nums">
                {b.count > 0 ? b.count : ''}
              </span>
              <div className="w-full flex-1 flex items-end">
                <div
                  style={{ height: `${Math.max(b.count > 0 ? 8 : 2, pct)}%` }}
                  className={`w-full rounded-t ${
                    b.count === 0
                      ? 'bg-[#2E2E2E]/50'
                      : b.isPositive
                      ? 'bg-[#089981]/85'
                      : 'bg-[#F23645]/85'
                  }`}
                />
              </div>
              <span className="text-[10px] font-mono text-[#9598A1] whitespace-nowrap">{b.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const RunCompareSvg: React.FC<{ runA: SavedRun; runB: SavedRun }> = ({ runA, runB }) => {
  const curveA = useMemo(
    () => computePerformanceAnalytics(runA.trades, runA.startingBalance).equityCurve,
    [runA]
  );
  const curveB = useMemo(
    () => computePerformanceAnalytics(runB.trades, runB.startingBalance).equityCurve,
    [runB]
  );

  // Normalize to % return from starting balance so runs with different balances compare cleanly
  const startA = Number.isFinite(runA.startingBalance) && runA.startingBalance > 0 ? runA.startingBalance : 1;
  const startB = Number.isFinite(runB.startingBalance) && runB.startingBalance > 0 ? runB.startingBalance : 1;
  const pctA = curveA.map((p) => (Number.isFinite(p.equity) ? ((p.equity - startA) / startA) * 100 : 0));
  const pctB = curveB.map((p) => (Number.isFinite(p.equity) ? ((p.equity - startB) / startB) * 100 : 0));

  const [minA, maxA] = safeMinMax(pctA, 0);
  const [minB, maxB] = safeMinMax(pctB, 0);
  const minV = Math.min(minA, minB);
  const maxV = Math.max(maxA, maxB);
  const span = Math.max(0.5, maxV - minV);
  const maxLen = Math.max(2, pctA.length, pctB.length);
  const W = 600;
  const H = 140;
  const pad = 12;

  const xAt = (i: number, len: number) =>
    pad + (len <= 1 ? 0 : (i / (len - 1)) * (W - pad * 2));
  const yAt = (v: number) => H - pad - ((v - minV) / span) * (H - pad * 2);

  const pathA = pctA
    .map((v, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i, maxLen).toFixed(1)} ${yAt(v).toFixed(1)}`)
    .join(' ');
  const pathB = pctB
    .map((v, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i, maxLen).toFixed(1)} ${yAt(v).toFixed(1)}`)
    .join(' ');

  return (
    <div className="border border-[#2E2E2E] rounded bg-[#0F0F0F] p-2.5 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="font-semibold text-[#DBDBDB]">Overlaid Equity Comparison (% Return)</span>
        <div className="flex items-center gap-3 font-mono text-[10px]">
          <span className="flex items-center gap-1 text-[#2962FF]">
            <span className="w-2.5 h-0.5 bg-[#2962FF] inline-block" />
            {runA.name}
          </span>
          <span className="flex items-center gap-1 text-[#089981]">
            <span className="w-2.5 h-0.5 bg-[#089981] inline-block" />
            {runB.name}
          </span>
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-32 block">
        <line
          x1={pad}
          y1={yAt(0)}
          x2={W - pad}
          y2={yAt(0)}
          stroke="#2E2E2E"
          strokeDasharray="4 4"
          strokeWidth="1"
        />
        {pctA.length >= 2 && <path d={pathA} fill="none" stroke="#2962FF" strokeWidth="2" />}
        {pctB.length >= 2 && <path d={pathB} fill="none" stroke="#089981" strokeWidth="2" />}
      </svg>
    </div>
  );
};

