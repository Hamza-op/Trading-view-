import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { PerformanceAnalytics } from '../../backtest/analytics';
import { DrawdownChartSvg, EquityChartSvg, RHistogramSvg } from './Charts';

interface AnalyticsTabProps {
  analytics: PerformanceAnalytics;
  startingBalance: number;
}

const fmtFixed = (v: number, digits = 2, infLabel = '∞'): string =>
  Number.isFinite(v) ? v.toFixed(digits) : v > 0 ? infLabel : v < 0 ? `-${infLabel}` : (0).toFixed(digits);

export const AnalyticsTab: React.FC<AnalyticsTabProps> = ({ analytics, startingBalance }) => (
  <div className="space-y-3">
    {/* Sample-Size Warning */}
    {analytics.totalTrades > 0 && analytics.totalTrades < 30 && (
      <div
        data-testid="sample-size-warning"
        className="flex items-center gap-2 px-3 py-1.5 rounded bg-[#F59E0B]/12 border border-[#F59E0B]/40 text-[#F59E0B] text-[11px]"
      >
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        <span>
          <strong>&lt; 30 trades ({analytics.totalTrades})</strong> — too few trades to trust win rate, profit factor, or expectancy statistically.
        </span>
      </div>
    )}

    {/* Top KPI Grid */}
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
      {[
        {
          label: 'Net Profit / Net R',
          value: `${analytics.netProfitUsd >= 0 ? '+' : ''}$${fmtFixed(analytics.netProfitUsd)} (${analytics.netR >= 0 ? '+' : ''}${Number.isFinite(analytics.netR) ? analytics.netR : 0}R)`,
          color: analytics.netProfitUsd >= 0 ? 'text-[#089981]' : 'text-[#F23645]',
        },
        {
          label: 'Win Rate',
          value: `${Number.isFinite(analytics.winRatePct) ? analytics.winRatePct : 0}% (${analytics.wins}W / ${analytics.losses}L)`,
          color: 'text-[#DBDBDB]',
        },
        {
          label: 'Profit Factor',
          value: fmtFixed(analytics.profitFactor),
          color: analytics.profitFactor >= 1.5 ? 'text-[#089981]' : 'text-[#DBDBDB]',
        },
        {
          label: 'Expectancy',
          value: `${analytics.expectancyR >= 0 ? '+' : ''}${Number.isFinite(analytics.expectancyR) ? analytics.expectancyR : 0}R / $${fmtFixed(analytics.expectancyUsd)}`,
          color: analytics.expectancyUsd >= 0 ? 'text-[#089981]' : 'text-[#F23645]',
        },
        {
          label: 'Max Drawdown',
          value: `-$${fmtFixed(Math.abs(analytics.maxDrawdownUsd))} (-${Math.abs(Number.isFinite(analytics.maxDrawdownPct) ? analytics.maxDrawdownPct : 0)}%)`,
          color: 'text-[#F23645]',
        },
        {
          label: 'Sharpe / Avg R:R',
          value: `${Number.isFinite(analytics.sharpeRatio) ? analytics.sharpeRatio : 0} / 1:${Number.isFinite(analytics.avgRR) ? analytics.avgRR : 0}`,
          color: 'text-[#DBDBDB]',
        },
      ].map((kpi) => (
        <div
          key={kpi.label}
          className="bg-[#0F0F0F] border border-[#2E2E2E] rounded p-2"
        >
          <div className="text-[10px] text-[#9598A1]">{kpi.label}</div>
          <div className={`font-mono text-xs font-semibold tabular-nums mt-0.5 ${kpi.color}`}>
            {kpi.value}
          </div>
        </div>
      ))}
    </div>

    {/* Equity, Drawdown & R-Histogram */}
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-2">
      <EquityChartSvg
        curve={analytics.equityCurve}
        startingBalance={startingBalance}
      />
      <DrawdownChartSvg curve={analytics.equityCurve} />
      <RHistogramSvg buckets={analytics.rDistribution} />
    </div>

    {/* Multi-Dimensional Breakdowns (All 8 Dimensions) */}
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
      {(
        [
          ['By Symbol', analytics.bySymbol],
          ['By Timeframe', analytics.byTimeframe],
          ['By Day of Week', analytics.byDayOfWeek],
          ['By Trading Session', analytics.bySession],
          ['By Setup Tag', analytics.byTag],
          ['By Hour (UTC)', analytics.byHour],
          ['By Direction', analytics.byDirection],
          ['By Plan / Checklist', analytics.byChecklist],
        ] as const
      ).map(([title, rows]) => (
        <div key={title} className="bg-[#0F0F0F] border border-[#2E2E2E] rounded p-2">
          <div className="text-[11px] font-semibold text-[#DBDBDB] mb-1.5">{title}</div>
          {rows.length === 0 ? (
            <div className="text-[10px] text-[#9598A1]">No data yet</div>
          ) : (
            <div className="space-y-1 font-mono text-[10px] tabular-nums max-h-28 overflow-y-auto">
              {rows.map((r) => (
                <div key={r.key} className="flex items-center justify-between gap-1">
                  <span className="text-[#DBDBDB] truncate max-w-[96px]">{r.key}</span>
                  <span className="text-[#9598A1]">
                    {r.trades}t · {r.winRate}%
                  </span>
                  <span className={r.netPnlUsd >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}>
                    {r.avgR >= 0 ? '+' : ''}
                    {r.avgR}R
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  </div>
);
