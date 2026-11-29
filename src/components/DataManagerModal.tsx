import React, { useEffect, useState, useRef } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  FileSpreadsheet,
  FlaskConical,
  Loader2,
  RefreshCw,
  ShieldCheck,
  X,
  XCircle,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import { DataIssueItem, SymbolId } from '../data/types';
import { INSTRUMENT_LIST } from '../data/instruments';
import {
  VerifyResponse,
  cancelServerSync,
  fetchDatasetIssues,
  triggerServerSync,
  triggerServerVerify,
} from '../data/marketClient';
import { useTradingStore } from '../store/useTradingStore';

interface SyncProgressItem {
  symbol: string;
  phase: string;
  completedSteps: number;
  totalSteps: number;
  detail: string;
}

function fmtDate(ts: number | null | undefined): string {
  if (!ts) return '—';
  return new Date(ts * 1000).toISOString().slice(0, 10);
}

function fmtRelative(ts: number | null | undefined): string {
  if (!ts) return 'Never';
  const diffSec = Math.max(0, Math.floor(Date.now() / 1000) - ts);
  if (diffSec < 60) return 'just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

export const DataManagerModal: React.FC = () => {
  const activeModal = useTradingStore((s) => s.activeModal);
  const setActiveModal = useTradingStore((s) => s.setActiveModal);
  const serverDbExists = useTradingStore((s) => s.serverDbExists);
  const serverDbBytes = useTradingStore((s) => s.serverDbBytes);
  const serverDatasets = useTradingStore((s) => s.serverDatasets);
  const serverCatalog = useTradingStore((s) => s.serverCatalog);
  const customDatasets = useTradingStore((s) => s.customDatasets);
  const demoModeEnabled = useTradingStore((s) => s.demoModeEnabled);
  const datasetsLoading = useTradingStore((s) => s.datasetsLoading);
  const datasetsError = useTradingStore((s) => s.datasetsError);
  const refreshServerDatasets = useTradingStore((s) => s.refreshServerDatasets);
  const setDemoModeEnabled = useTradingStore((s) => s.setDemoModeEnabled);
  const showToast = useTradingStore((s) => s.showToast);

  const [syncRunning, setSyncRunning] = useState(false);
  const [syncProgress, setSyncProgress] = useState<Record<string, SyncProgressItem>>({});
  const [syncError, setSyncError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyReport, setVerifyReport] = useState<VerifyResponse | null>(null);
  const [expandedIssuesSymbol, setExpandedIssuesSymbol] = useState<SymbolId | null>(null);
  const [issuesMap, setIssuesMap] = useState<Partial<Record<SymbolId, { total: number; items: DataIssueItem[]; loading: boolean }>>>({});
  const esRef = useRef<EventSource | null>(null);

  useEffect(() => {
    if (activeModal !== 'data_manager') return;
    void refreshServerDatasets();

    const es = new EventSource('/api/data/sync/stream');
    esRef.current = es;

    es.addEventListener('status', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as {
          running: boolean;
          recentEvents?: SyncProgressItem[];
        };
        setSyncRunning(Boolean(data.running));
        if (data.recentEvents) {
          const map: Record<string, SyncProgressItem> = {};
          for (const item of data.recentEvents) map[item.symbol] = item;
          setSyncProgress(map);
        }
      } catch {
        // ignore
      }
    });

    es.addEventListener('start', () => {
      setSyncRunning(true);
      setSyncError(null);
      setSyncProgress({});
    });

    es.addEventListener('progress', (ev) => {
      try {
        const item = JSON.parse((ev as MessageEvent).data) as SyncProgressItem;
        setSyncProgress((prev) => ({ ...prev, [item.symbol]: item }));
      } catch {
        // ignore
      }
    });

    es.addEventListener('complete', (ev) => {
      setSyncRunning(false);
      try {
        const summary = JSON.parse((ev as MessageEvent).data) as { anyFailed?: boolean };
        if (summary.anyFailed) {
          setSyncError('One or more symbols failed to sync (see row status below).');
        }
      } catch {
        // ignore
      }
      void refreshServerDatasets();
    });

    es.addEventListener('cancelled', () => {
      setSyncRunning(false);
      showToast('Market data sync cancelled');
    });

    es.addEventListener('error', () => {
      // SSE reconnects automatically; don't spam error state
    });

    return () => {
      es.close();
      esRef.current = null;
    };
  }, [activeModal, refreshServerDatasets, showToast]);

  if (activeModal !== 'data_manager') return null;

  const nowSec = Math.floor(Date.now() / 1000);
  const windowStartSec = nowSec - 3 * 365 * 86400;
  const windowSpanSec = Math.max(1, nowSec - windowStartSec);
  const syncedCount = Object.keys(serverDatasets).length;

  const handleSync = async (symbols?: SymbolId[]) => {
    setSyncError(null);
    try {
      await triggerServerSync({ symbols, years: 3 });
      setSyncRunning(true);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Failed to start sync');
    }
  };

  const handleCancel = async () => {
    try {
      await cancelServerSync();
    } catch {
      // ignore
    }
  };

  const handleVerify = async () => {
    setVerifying(true);
    try {
      const report = await triggerServerVerify();
      setVerifyReport(report);
      showToast(
        report.passed
          ? `DB verified: ${report.totalBars.toLocaleString()} bars, 0 violations`
          : `DB verification found ${report.totalViolations} violations`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setVerifying(false);
    }
  };

  const handleToggleIssues = async (symbol: SymbolId) => {
    if (expandedIssuesSymbol === symbol) {
      setExpandedIssuesSymbol(null);
      return;
    }
    setExpandedIssuesSymbol(symbol);
    setIssuesMap((prev) => ({
      ...prev,
      [symbol]: { total: prev[symbol]?.total ?? 0, items: prev[symbol]?.items ?? [], loading: true },
    }));
    try {
      const data = await fetchDatasetIssues(symbol, 200);
      setIssuesMap((prev) => ({
        ...prev,
        [symbol]: { total: data.total, items: data.issues, loading: false },
      }));
    } catch {
      setIssuesMap((prev) => ({
        ...prev,
        [symbol]: { total: 0, items: [], loading: false },
      }));
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="data-manager-title"
      data-testid="data-manager-modal"
      className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-3 sm:p-4"
      onClick={() => setActiveModal(null)}
    >
      <div
        className="w-full max-w-[780px] max-h-[88vh] flex flex-col bg-[#1E222D] border border-[#2A2E39] rounded-md shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#2A2E39]">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-[#26A69A]" />
            <div>
              <h2 id="data-manager-title" className="text-sm font-semibold text-[#F0F3FA]">
                Market Data Manager
              </h2>
              <p className="text-[11px] text-[#A1A7B5]">
                3-year 1-minute SQLite archive ({fmtDate(windowStartSec)} → {fmtDate(nowSec)} UTC)
                {serverDbExists && ` · ${(serverDbBytes / (1024 * 1024)).toFixed(1)} MB`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {syncRunning ? (
              <button
                type="button"
                onClick={handleCancel}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#EF5350]/15 hover:bg-[#EF5350]/25 border border-[#EF5350]/45 text-[#FF8A80] text-xs font-medium"
              >
                <XCircle className="w-3.5 h-3.5" />
                Cancel Sync
              </button>
            ) : (
              <button
                type="button"
                data-testid="data-manager-sync-btn"
                onClick={() => handleSync()}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white text-xs font-medium"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Sync new data
              </button>
            )}
            <button
              type="button"
              data-testid="data-manager-verify-btn"
              disabled={verifying || !serverDbExists}
              onClick={handleVerify}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#2A2E39] hover:bg-[#363A45] disabled:opacity-50 text-[#D1D4DC] text-xs font-medium"
            >
              {verifying ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5 text-[#26A69A]" />
              )}
              Verify
            </button>
            <button
              type="button"
              onClick={() => setActiveModal(null)}
              aria-label="Close Data Manager"
              className="p-1.5 rounded text-[#A1A7B5] hover:text-white hover:bg-[#2A2E39]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {/* Empty DB / Error Notice */}
          {datasetsError && (
            <div className="p-3 rounded bg-[#EF5350]/10 border border-[#EF5350]/40 text-xs text-[#FF8A80] flex items-center justify-between gap-2">
              <span>API Error: {datasetsError}</span>
              <button
                type="button"
                onClick={() => refreshServerDatasets()}
                className="px-2 py-1 rounded bg-[#2A2E39] hover:bg-[#363A45] text-[#F0F3FA] text-[11px]"
              >
                Retry
              </button>
            </div>
          )}

          {(!serverDbExists || syncedCount < INSTRUMENT_LIST.length) && (
            <div className="p-3 rounded bg-[#131722] border border-[#2A2E39] text-xs text-[#D1D4DC] space-y-1.5">
              <div className="flex items-center gap-2 font-semibold text-[#F0F3FA]">
                <AlertTriangle className="w-4 h-4 text-[#FBC02D] shrink-0" />
                {!serverDbExists
                  ? 'No local historical market database found yet'
                  : `${syncedCount} of ${INSTRUMENT_LIST.length} instruments synced in data/market.db`}
              </div>
              <p className="text-[11px] text-[#A1A7B5] leading-relaxed">
                Click <strong className="text-[#F0F3FA]">Sync new data</strong> above (or run{' '}
                <code className="px-1.5 py-0.5 rounded bg-[#1E222D] text-[#4FD1C5] font-mono">
                  npm run data:sync
                </code>
                ) to download 3 years of free real 1-minute history from Binance (BTCUSDT) and
                Dukascopy (XAUUSD, EURUSD, USDJPY, USTEC, DE30 — bid prices). Unsynced symbols never
                silently fabricate data.
              </p>
            </div>
          )}

          {syncError && (
            <div className="p-2.5 rounded bg-[#EF5350]/10 border border-[#EF5350]/35 text-[11px] text-[#FF8A80]">
              {syncError}
            </div>
          )}

          {verifyReport && (
            <div
              className={`p-2.5 rounded border text-xs flex items-center justify-between gap-2 ${
                verifyReport.passed
                  ? 'bg-[#26A69A]/10 border-[#26A69A]/40 text-[#4FD1C5]'
                  : 'bg-[#EF5350]/10 border-[#EF5350]/40 text-[#FF8A80]'
              }`}
            >
              <div className="flex items-center gap-2">
                {verifyReport.passed ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                )}
                <span>
                  Verification {verifyReport.passed ? 'PASSED' : 'FAILED'}:{' '}
                  {verifyReport.totalBars.toLocaleString()} total 1m bars,{' '}
                  {verifyReport.totalViolations} OHLC/timestamp violations.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setVerifyReport(null)}
                className="text-[11px] underline opacity-80 hover:opacity-100"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Per-Symbol Coverage Table */}
          <div className="border border-[#2A2E39] rounded overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#131722] border-b border-[#2A2E39] text-[10px] uppercase tracking-wider text-[#A1A7B5]">
                  <th className="py-2 px-3">Symbol</th>
                  <th className="py-2 px-2">Source</th>
                  <th className="py-2 px-2 min-w-[165px]">3Y Coverage</th>
                  <th className="py-2 px-2 text-right">1m Bars</th>
                  <th className="py-2 px-2 text-right">Issues</th>
                  <th className="py-2 px-2 text-right">Last Sync</th>
                  <th className="py-2 px-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2A2E39]/70">
                {INSTRUMENT_LIST.map((inst) => {
                  const ds = serverDatasets[inst.id];
                  const cat = serverCatalog.find((c) => c.symbol === inst.id);
                  const custom = customDatasets[inst.id];
                  const prog = syncProgress[inst.id];
                  const isExpanded = expandedIssuesSymbol === inst.id;
                  const issueData = issuesMap[inst.id];

                  const covLeftPct =
                    ds?.minTs != null
                      ? Math.max(0, Math.min(100, ((ds.minTs - windowStartSec) / windowSpanSec) * 100))
                      : 0;
                  const covRightPct =
                    ds?.maxTs != null
                      ? Math.max(covLeftPct, Math.min(100, ((ds.maxTs - windowStartSec) / windowSpanSec) * 100))
                      : 0;
                  const covWidthPct = Math.max(0, covRightPct - covLeftPct);

                  return (
                    <React.Fragment key={inst.id}>
                      <tr className="hover:bg-[#2A2E39]/30 transition-colors">
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-[#F0F3FA]">{inst.ticker}</div>
                          <div className="text-[10px] text-[#A1A7B5] font-mono">{inst.id}</div>
                        </td>
                        <td className="py-2.5 px-2">
                          {custom && custom.length > 0 ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#2962FF]/15 text-[#7CA8FF] text-[10px] font-semibold">
                              <FileSpreadsheet className="w-3 h-3" /> CSV ({custom.length.toLocaleString()})
                            </span>
                          ) : (
                            <div>
                              <span className="text-[#D1D4DC] capitalize">
                                {ds?.source ?? cat?.source ?? (inst.id === 'BTCUSD' ? 'binance' : 'dukascopy')}
                              </span>
                              <div className="text-[10px] text-[#A1A7B5] font-mono">
                                {ds?.sourceSymbol ?? cat?.sourceSymbol ?? '—'} ·{' '}
                                {ds?.priceType ?? cat?.priceType ?? 'bid'}
                              </div>
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2">
                          {ds && ds.barCount > 0 ? (
                            <div className="space-y-1">
                              <div className="h-2 w-full rounded bg-[#131722] border border-[#2A2E39] overflow-hidden relative">
                                <div
                                  style={{ left: `${covLeftPct}%`, width: `${Math.max(2, covWidthPct)}%` }}
                                  className="absolute top-0 bottom-0 bg-[#26A69A]"
                                />
                              </div>
                              <div className="text-[10px] font-mono text-[#A1A7B5] tabular-nums">
                                {fmtDate(ds.minTs)} → {fmtDate(ds.maxTs)}
                              </div>
                            </div>
                          ) : (
                            <span className="text-[11px] text-[#A1A7B5]">Not synced</span>
                          )}
                          {prog && (
                            <div
                              className={`text-[10px] mt-1 font-mono break-words whitespace-normal max-w-[200px] sm:max-w-[260px] leading-snug ${
                                prog.phase === 'error' ? 'text-[#FF8A80]' : 'text-[#4FD1C5]'
                              }`}
                            >
                              {prog.phase}: {prog.detail}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#F0F3FA]">
                          {ds ? ds.barCount.toLocaleString() : '0'}
                        </td>
                        <td className="py-2.5 px-2 text-right">
                          {ds && ds.issueCount > 0 ? (
                            <button
                              type="button"
                              onClick={() => handleToggleIssues(inst.id)}
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#FBC02D]/15 hover:bg-[#FBC02D]/25 text-[#FBC02D] font-mono text-[11px]"
                            >
                              {isExpanded ? (
                                <ChevronDown className="w-3 h-3" />
                              ) : (
                                <ChevronRight className="w-3 h-3" />
                              )}
                              {ds.issueCount}
                            </button>
                          ) : (
                            <span className="font-mono text-[#A1A7B5]">0</span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right text-[11px] text-[#A1A7B5] whitespace-nowrap">
                          {fmtRelative(ds?.syncedAt)}
                        </td>
                        <td className="py-2.5 px-2 text-right">
                          <button
                            type="button"
                            disabled={syncRunning}
                            onClick={() => handleSync([inst.id])}
                            className="px-2 py-1 rounded bg-[#2A2E39] hover:bg-[#363A45] disabled:opacity-40 text-[11px] text-[#D1D4DC]"
                          >
                            Sync
                          </button>
                        </td>
                      </tr>

                      {/* Expandable Issues Drawer */}
                      {isExpanded && (
                        <tr className="bg-[#131722]/90">
                          <td colSpan={7} className="px-4 py-2.5">
                            <div className="text-[11px] font-semibold text-[#FBC02D] mb-1.5">
                              Recorded Data Issues for {inst.ticker} (
                              {issueData?.total ?? ds?.issueCount ?? 0})
                            </div>
                            {issueData?.loading ? (
                              <div className="text-[11px] text-[#A1A7B5] flex items-center gap-1.5">
                                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading issues…
                              </div>
                            ) : issueData && issueData.items.length > 0 ? (
                              <div className="max-h-36 overflow-y-auto space-y-1 font-mono text-[10px] text-[#D1D4DC]">
                                {issueData.items.map((iss, idx) => (
                                  <div
                                    key={`${iss.ts}-${idx}`}
                                    className="flex items-start gap-2 py-0.5 border-b border-[#2A2E39]/40"
                                  >
                                    <span className="px-1 rounded bg-[#FBC02D]/15 text-[#FBC02D] uppercase shrink-0">
                                      {iss.kind}
                                    </span>
                                    <span className="text-[#A1A7B5] shrink-0">
                                      {iss.ts ? new Date(iss.ts * 1000).toISOString().slice(0, 16) : '—'}
                                    </span>
                                    <span className="truncate">{iss.detail}</span>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div className="text-[11px] text-[#A1A7B5]">No issues recorded.</div>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-t border-[#2A2E39] bg-[#131722]/70">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveModal('data_importer')}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#2A2E39] hover:bg-[#363A45] text-xs font-medium text-[#D1D4DC]"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#7CA8FF]" />
              Import CSV…
            </button>
            <button
              type="button"
              data-testid="toggle-demo-mode-btn"
              onClick={() => setDemoModeEnabled(!demoModeEnabled)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium border transition-colors ${
                demoModeEnabled
                  ? 'bg-[#FBC02D]/15 border-[#FBC02D]/50 text-[#FBC02D]'
                  : 'bg-[#1E222D] border-[#2A2E39] text-[#D1D4DC] hover:bg-[#2A2E39]'
              }`}
            >
              <FlaskConical className="w-3.5 h-3.5" />
              {demoModeEnabled ? 'Disable demo mode' : 'Use demo data'}
            </button>
          </div>
          <div className="text-[11px] text-[#A1A7B5]">
            {datasetsLoading ? 'Refreshing…' : 'Prices: Binance Spot USDT · Dukascopy Bid'}
          </div>
        </div>
      </div>
    </div>
  );
};
