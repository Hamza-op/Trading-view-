import React from 'react';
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
  const datasetsLoading = useTradingStore((s) => s.datasetsLoading);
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
        className="inline-flex items-center gap-1.5 text-[12px] text-[#9598A1] hover:text-[#DBDBDB] transition-colors cursor-pointer"
      >
        <span className="w-1.5 h-1.5 rounded-full bg-[#2962FF] shrink-0" />
        <span>{compact ? 'CSV' : 'Imported CSV'}</span>
      </button>
    );
  }

  if (serverDs && serverDs.barCount > 0) {
    const srcLabel = serverDs.source === 'binance' ? 'Binance' : 'Dukascopy';
    const lastSyncStr = serverDs.syncedAt
      ? new Date(serverDs.syncedAt * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
      : '—';
    const tooltip = [
      `Real market data · ${srcLabel} (${serverDs.sourceSymbol})`,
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
        className="inline-flex items-center gap-1.5 text-[12px] text-[#9598A1] hover:text-[#DBDBDB] transition-colors cursor-pointer"
      >
        <span className="w-[7px] h-[7px] rounded-full bg-[#089981] shrink-0" />
        {!compact && <span>Market live · {srcLabel}</span>}
      </button>
    );
  }

  if (demoModeEnabled) {
    return (
      <button
        type="button"
        onClick={handleClick}
        title="Synthetic demo data — generated locally for preview only. Click to open Data Manager."
        data-testid="provenance-badge"
        className="inline-flex items-center gap-1.5 text-[12px] text-[#F7A600] hover:text-[#FFB82E] transition-colors cursor-pointer"
      >
        <span className="w-1.5 h-1.5 rounded-full bg-[#F7A600] shrink-0" />
        <span>{compact ? 'Demo' : 'Demo data (synthetic)'}</span>
      </button>
    );
  }

  if (datasetsLoading) {
    return (
      <button
        type="button"
        onClick={handleClick}
        title="Connecting to market data feed..."
        data-testid="provenance-badge"
        className="inline-flex items-center gap-1.5 text-[12px] text-[#9598A1] cursor-pointer"
      >
        <span className="w-1.5 h-1.5 rounded-full bg-[#787B86] animate-pulse shrink-0" />
        {!compact && <span>Connecting…</span>}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      title="No local historical dataset synced for this instrument. Click to open Data Manager."
      data-testid="provenance-badge"
      className="inline-flex items-center gap-1.5 text-[12px] text-[#F23645] hover:text-[#FF5C6A] transition-colors cursor-pointer"
    >
      <span className="w-1.5 h-1.5 rounded-full bg-[#F23645] shrink-0" />
      <span>{compact ? 'No data' : 'No local data'}</span>
    </button>
  );
};
