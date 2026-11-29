import React from 'react';
import { Database, FileSpreadsheet, FlaskConical, AlertTriangle } from 'lucide-react';
import { SymbolId } from '../data/types';
import { useTradingStore } from '../store/useTradingStore';

interface ProvenanceBadgeProps {
  symbol: SymbolId;
  compact?: boolean;
  onClick?: () => void;
}

function fmtDate(ts: number | null | undefined): string {
  if (!ts) return '—';
  return new Date(ts * 1000).toISOString().slice(0, 10);
}

export const ProvenanceBadge: React.FC<ProvenanceBadgeProps> = ({
  symbol,
  compact = false,
  onClick,
}) => {
  const customDataset = useTradingStore((s) => s.customDatasets[symbol]);
  const serverDs = useTradingStore((s) => s.serverDatasets[symbol]);
  const demoModeEnabled = useTradingStore((s) => s.demoModeEnabled);
  const setActiveModal = useTradingStore((s) => s.setActiveModal);

  const handleClick = onClick ?? (() => setActiveModal('data_manager'));

  if (customDataset && customDataset.length > 0) {
    const first = customDataset[0]?.time;
    const last = customDataset[customDataset.length - 1]?.time;
    const tooltip = `Imported CSV · ${customDataset.length.toLocaleString()} bars · ${fmtDate(first)} to ${fmtDate(last)}`;
    return (
      <button
        type="button"
        onClick={handleClick}
        title={tooltip}
        data-testid="provenance-badge"
        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#2962FF]/15 border border-[#2962FF]/45 text-[#7CA8FF] hover:bg-[#2962FF]/25 text-[10px] font-semibold tracking-wide transition-colors cursor-pointer"
      >
        <FileSpreadsheet className="w-3 h-3 shrink-0" />
        <span>{compact ? 'CSV' : 'IMPORTED CSV'}</span>
      </button>
    );
  }

  if (serverDs && serverDs.barCount > 0) {
    const srcLabel = serverDs.source === 'binance' ? 'Binance' : 'Dukascopy';
    const quoteNote = serverDs.source === 'binance' ? ' (USDT)' : '';
    const lastSyncStr = serverDs.syncedAt
      ? new Date(serverDs.syncedAt * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
      : '—';
    const tooltip = [
      `REAL · ${srcLabel} (${serverDs.sourceSymbol})`,
      `Price type: ${serverDs.priceType.toUpperCase()}`,
      `Coverage: ${fmtDate(serverDs.minTs)} -> ${fmtDate(serverDs.maxTs)}`,
      `1m bars: ${serverDs.barCount.toLocaleString()}`,
      `Last sync: ${lastSyncStr}`,
      serverDs.note,
    ]
      .filter(Boolean)
      .join('\n');

    return (
      <button
        type="button"
        onClick={handleClick}
        title={tooltip}
        data-testid="provenance-badge"
        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#26A69A]/15 border border-[#26A69A]/45 text-[#4FD1C5] hover:bg-[#26A69A]/25 text-[10px] font-semibold tracking-wide transition-colors cursor-pointer"
      >
        <Database className="w-3 h-3 shrink-0" />
        <span>{compact ? `REAL · ${srcLabel}` : `REAL · ${srcLabel} · 1m${quoteNote}`}</span>
      </button>
    );
  }

  if (demoModeEnabled) {
    return (
      <button
        type="button"
        onClick={handleClick}
        title="Synthetic demo data — generated locally for UI preview only. Do not use for real strategy research. Click to open Data Manager."
        data-testid="provenance-badge"
        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#FBC02D]/15 border border-[#FBC02D]/50 text-[#FBC02D] hover:bg-[#FBC02D]/25 text-[10px] font-semibold tracking-wide transition-colors cursor-pointer"
      >
        <FlaskConical className="w-3 h-3 shrink-0" />
        <span>{compact ? 'SYNTHETIC' : 'SYNTHETIC (demo)'}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      title="No local historical dataset synced for this instrument. Click to open Data Manager."
      data-testid="provenance-badge"
      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#EF5350]/15 border border-[#EF5350]/45 text-[#FF8A80] hover:bg-[#EF5350]/25 text-[10px] font-semibold tracking-wide transition-colors cursor-pointer"
    >
      <AlertTriangle className="w-3 h-3 shrink-0" />
      <span>{compact ? 'NO DATA' : 'NO LOCAL DATA'}</span>
    </button>
  );
};
