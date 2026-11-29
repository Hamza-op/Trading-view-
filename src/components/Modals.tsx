import React, { useEffect, useState } from 'react';
import {
  Check,
  Database,
  Download,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { AssetClass, SymbolId, TimezoneId } from '../data/types';
import { INSTRUMENT_LIST, INSTRUMENTS } from '../data/instruments';
import { exportCandlesToCsv, parseHistoricalData } from '../data/csvParser';
import { PLUGGABLE_CONNECTORS, binanceDataFeed } from '../data/dataFeedAdapter';
import { getChartCandles } from '../data/historicalGenerator';
import { getHistoryChunkStats } from '../data/db';
import { TIMEZONES } from '../chart/transforms';
import { INDICATOR_CATALOG } from '../indicators/catalog';
import { useTradingStore } from '../store/useTradingStore';

export const Modals: React.FC = () => {
  const activeModal = useTradingStore((s) => s.activeModal);
  const setActiveModal = useTradingStore((s) => s.setActiveModal);

  if (!activeModal) return null;

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setActiveModal(null);
      }}
      className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
    >
      {activeModal === 'symbol_search' && <SymbolSearchModal onClose={() => setActiveModal(null)} />}
      {activeModal === 'indicators' && <IndicatorsModal onClose={() => setActiveModal(null)} />}
      {activeModal === 'settings' && <ChartSettingsModal onClose={() => setActiveModal(null)} />}
      {activeModal === 'data_importer' && <DataImporterModal onClose={() => setActiveModal(null)} />}
    </div>
  );
};

const SymbolSearchModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'All' | AssetClass>('All');
  const activePaneId = useTradingStore((s) => s.activePaneId);
  const panes = useTradingStore((s) => s.panes);
  const setPaneSymbol = useTradingStore((s) => s.setPaneSymbol);
  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];

  const filtered = INSTRUMENT_LIST.filter((inst) => {
    if (filter !== 'All' && inst.assetClass !== filter) return false;
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      inst.id.toLowerCase().includes(q) ||
      inst.ticker.toLowerCase().includes(q) ||
      inst.displayName.toLowerCase().includes(q) ||
      inst.description.toLowerCase().includes(q)
    );
  });

  return (
    <div
      role="dialog"
      aria-label="Symbol Search"
      className="w-full max-w-xl bg-[#1E222D] border border-[#2A2E39] rounded-md shadow-2xl overflow-hidden"
    >
      <div className="flex items-center justify-between px-4 py-3 border-b border-[#2A2E39]">
        <h2 className="text-sm font-semibold text-[#D1D4DC]">Symbol Search</h2>
        <button type="button" onClick={onClose} aria-label="Close Symbol Search" className="text-[#787B86] hover:text-[#D1D4DC]">
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-3 border-b border-[#2A2E39] space-y-2.5">
        <div className="relative">
          <Search className="w-4 h-4 text-[#787B86] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search XAUUSD, BTCUSD, USTEC, DE30, EURUSD, USDJPY..."
            className="w-full bg-[#131722] border border-[#2A2E39] rounded pl-9 pr-3 py-2 text-xs text-[#D1D4DC] focus:outline-none focus:border-[#2962FF]"
          />
        </div>
        <div className="flex items-center gap-1 flex-wrap">
          {(['All', 'Forex', 'Metals', 'Indices', 'Crypto'] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setFilter(cat)}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                filter === cat
                  ? 'bg-[#2962FF] text-white'
                  : 'bg-[#131722] text-[#787B86] hover:text-[#D1D4DC]'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      <div className="max-h-80 overflow-y-auto divide-y divide-[#2A2E39]/60">
        {filtered.map((inst) => (
          <button
            key={inst.id}
            type="button"
            onClick={() => {
              setPaneSymbol(activePane.id, inst.id);
              onClose();
            }}
            className={`w-full flex items-center justify-between px-4 py-2.5 text-left hover:bg-[#2A2E39]/70 transition-colors ${
              activePane.symbol === inst.id ? 'bg-[#2962FF]/15' : ''
            }`}
          >
            <div>
              <div className="text-xs font-semibold text-[#D1D4DC]">
                {inst.ticker}{' '}
                <span className="font-mono text-[11px] font-normal text-[#787B86] ml-1">
                  {inst.id}
                </span>
              </div>
              <div className="text-[11px] text-[#787B86]">{inst.description}</div>
            </div>
            <div className="text-right text-[11px] text-[#787B86] font-mono shrink-0 ml-3">
              <div>{inst.assetClass}</div>
              <div className="text-[10px]">{inst.exchange}</div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
};

const IndicatorsModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<'library' | 'active'>('library');
  const indicators = useTradingStore((s) => s.indicators);
  const addIndicator = useTradingStore((s) => s.addIndicator);
  const removeIndicator = useTradingStore((s) => s.removeIndicator);
  const updateIndicator = useTradingStore((s) => s.updateIndicator);

  const filtered = INDICATOR_CATALOG.filter(
    (item) =>
      !query.trim() ||
      item.name.toLowerCase().includes(query.toLowerCase()) ||
      item.category.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div
      role="dialog"
      aria-label="Technical Indicators"
      className="w-full max-w-2xl bg-[#1E222D] border border-[#2A2E39] rounded-md shadow-2xl overflow-hidden"
    >
      <div className="flex items-center justify-between px-4 py-3 border-b border-[#2A2E39]">
        <div className="flex items-center gap-4">
          <h2 className="text-sm font-semibold text-[#D1D4DC]">Indicators &amp; Technicals</h2>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setTab('library')}
              className={`px-2.5 py-1 rounded text-xs font-medium ${
                tab === 'library' ? 'bg-[#2962FF] text-white' : 'text-[#787B86] hover:text-[#D1D4DC]'
              }`}
            >
              Library ({INDICATOR_CATALOG.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('active')}
              className={`px-2.5 py-1 rounded text-xs font-medium ${
                tab === 'active' ? 'bg-[#2962FF] text-white' : 'text-[#787B86] hover:text-[#D1D4DC]'
              }`}
            >
              Active Settings ({indicators.length})
            </button>
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close Indicators" className="text-[#787B86] hover:text-[#D1D4DC]">
          <X className="w-4 h-4" />
        </button>
      </div>

      {tab === 'library' ? (
        <>
          <div className="p-3 border-b border-[#2A2E39] space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-[#787B86] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search MSNR, SMC, ICT, CRT, LIT, EMA, VWAP, Sessions, BOS/CHoCH, RSI, MACD..."
                className="w-full bg-[#131722] border border-[#2A2E39] rounded pl-9 pr-3 py-2 text-xs text-[#D1D4DC] focus:outline-none focus:border-[#2962FF]"
              />
            </div>

            {/* One-Click Price Action Strategy Overlays (MSNR / SMC / ICT / CRT / LIT) */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[#787B86] mr-1">
                Price Action Stack:
              </span>
              {(
                [
                  { type: 'msnr', label: 'MSNR' },
                  { type: 'smc_zones', label: 'SMC OB/FVG' },
                  { type: 'ict_concepts', label: 'ICT OTE/PO3' },
                  { type: 'crt_ranges', label: 'CRT Range' },
                  { type: 'lit_inducement', label: 'LIT IDM' },
                ] as const
              ).map((pa) => {
                const existing = indicators.find((i) => i.type === pa.type);
                return (
                  <button
                    key={pa.type}
                    type="button"
                    onClick={() => (existing ? removeIndicator(existing.id) : addIndicator(pa.type))}
                    className={`px-2 py-1 rounded text-[11px] font-mono font-medium border transition-colors ${
                      existing
                        ? 'bg-[#2962FF]/20 border-[#2962FF] text-[#D1D4DC]'
                        : 'bg-[#131722] border-[#2A2E39] text-[#787B86] hover:text-[#D1D4DC] hover:border-[#787B86]'
                    }`}
                  >
                    {existing ? '✓ ' : '+ '}
                    {pa.label}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  const types = ['msnr', 'smc_zones', 'ict_concepts', 'crt_ranges', 'lit_inducement'] as const;
                  for (const t of types) {
                    if (!indicators.some((i) => i.type === t)) addIndicator(t);
                  }
                }}
                className="ml-auto px-2 py-1 rounded bg-[#26A69A]/15 hover:bg-[#26A69A]/25 border border-[#26A69A]/50 text-[#26A69A] text-[11px] font-semibold"
              >
                + All 5 Mix
              </button>
            </div>
          </div>

          <div className="max-h-96 overflow-y-auto divide-y divide-[#2A2E39]/60">
            {filtered.map((item) => (
              <div
                key={item.type}
                className="flex items-center justify-between px-4 py-2.5 hover:bg-[#2A2E39]/50"
              >
                <div className="min-w-0 pr-3">
                  <div className="text-xs font-semibold text-[#D1D4DC]">{item.name}</div>
                  <div className="text-[11px] text-[#787B86]">
                    {item.category} · {item.pane === 'overlay' ? 'Chart Overlay' : 'Sub-Pane'} ·{' '}
                    {item.description}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => addIndicator(item.type)}
                  className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white text-xs font-medium shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className="max-h-96 overflow-y-auto p-4 space-y-3">
          {indicators.length === 0 ? (
            <div className="text-center text-xs text-[#787B86] py-8">
              No indicators active. Switch to Library to add overlays or sub-pane oscillators.
            </div>
          ) : (
            indicators.map((ind) => (
              <div
                key={ind.id}
                className="bg-[#131722] border border-[#2A2E39] rounded p-3 space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#D1D4DC]">
                    {ind.name} ({ind.pane})
                  </span>
                  <button
                    type="button"
                    onClick={() => removeIndicator(ind.id)}
                    aria-label={`Delete ${ind.name}`}
                    className="p-1 text-[#787B86] hover:text-[#EF5350]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex flex-wrap gap-3">
                  {Object.entries(ind.params).map(([key, val]) => (
                    <label key={key} className="flex items-center gap-1.5 text-[11px] text-[#787B86]">
                      <span>{key}</span>
                      {typeof val === 'boolean' ? (
                        <input
                          type="checkbox"
                          checked={val}
                          onChange={(e) =>
                            updateIndicator(ind.id, {
                              params: { ...ind.params, [key]: e.target.checked },
                            })
                          }
                          className="accent-[#2962FF]"
                        />
                      ) : typeof val === 'string' ? (
                        <select
                          value={val}
                          onChange={(e) =>
                            updateIndicator(ind.id, {
                              params: { ...ind.params, [key]: e.target.value },
                            })
                          }
                          className="bg-[#1E222D] border border-[#2A2E39] rounded px-1.5 py-0.5 text-[#D1D4DC]"
                        >
                          <option value="standard">standard</option>
                          <option value="fibonacci">fibonacci</option>
                        </select>
                      ) : (
                        <input
                          type="number"
                          step={val < 1 ? 0.01 : 1}
                          value={val}
                          onChange={(e) =>
                            updateIndicator(ind.id, {
                              params: { ...ind.params, [key]: Number(e.target.value) },
                            })
                          }
                          className="w-16 bg-[#1E222D] border border-[#2A2E39] rounded px-1.5 py-0.5 font-mono text-[#D1D4DC]"
                        />
                      )}
                    </label>
                  ))}

                  {Object.entries(ind.colors).map(([ckey, cval]) => (
                    <label key={ckey} className="flex items-center gap-1 text-[11px] text-[#787B86]">
                      <span>{ckey}</span>
                      <input
                        type="color"
                        value={cval.startsWith('#') ? cval : '#2962FF'}
                        onChange={(e) =>
                          updateIndicator(ind.id, {
                            colors: { ...ind.colors, [ckey]: e.target.value },
                          })
                        }
                        className="w-5 h-5 bg-transparent border border-[#2A2E39] rounded cursor-pointer"
                      />
                    </label>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};

const ChartSettingsModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const settings = useTradingStore((s) => s.chartSettings);
  const updateChartSettings = useTradingStore((s) => s.updateChartSettings);

  return (
    <div
      role="dialog"
      aria-label="Chart Settings"
      className="w-full max-w-lg bg-[#1E222D] border border-[#2A2E39] rounded-md shadow-2xl overflow-hidden text-xs"
    >
      <div className="flex items-center justify-between px-4 py-3 border-b border-[#2A2E39]">
        <h2 className="text-sm font-semibold text-[#D1D4DC]">Chart Settings</h2>
        <button type="button" onClick={onClose} aria-label="Close Settings" className="text-[#787B86] hover:text-[#D1D4DC]">
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-4 space-y-4 max-h-[75vh] overflow-y-auto">
        <div>
          <div className="text-[11px] font-semibold text-[#787B86] mb-2">Symbol &amp; Candles</div>
          <div className="grid grid-cols-2 gap-3">
            {(
              [
                ['bullColor', 'Bullish Body'],
                ['bearColor', 'Bearish Body'],
                ['wickBullColor', 'Bullish Wick'],
                ['wickBearColor', 'Bearish Wick'],
                ['backgroundColor', 'Canvas Background'],
                ['gridColor', 'Grid Lines'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex items-center justify-between bg-[#131722] border border-[#2A2E39] rounded px-2.5 py-1.5">
                <span className="text-[#D1D4DC]">{label}</span>
                <input
                  type="color"
                  value={settings[key]}
                  onChange={(e) => updateChartSettings({ [key]: e.target.value })}
                  className="w-6 h-5 bg-transparent cursor-pointer"
                />
              </label>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-[11px] font-semibold text-[#787B86]">Canvas &amp; Scales</div>
          {(
            [
              ['showGrid', 'Show Chart Gridlines'],
              ['showWatermark', 'Show Symbol Watermark'],
              ['showSessionBreaks', 'Show Daily Session Breaks'],
              ['showBidAsk', 'Show Bid / Ask Price Lines'],
              ['showCountdown', 'Show Countdown to Bar Close'],
            ] as const
          ).map(([key, label]) => (
            <label
              key={key}
              className="flex items-center justify-between px-2 py-1 hover:bg-[#2A2E39]/40 rounded cursor-pointer"
            >
              <span className="text-[#D1D4DC]">{label}</span>
              <input
                type="checkbox"
                checked={settings[key]}
                onChange={(e) => updateChartSettings({ [key]: e.target.checked })}
                className="accent-[#2962FF]"
              />
            </label>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="text-[11px] text-[#787B86]">Chart Timezone</span>
            <select
              value={settings.timezone}
              onChange={(e) => updateChartSettings({ timezone: e.target.value as TimezoneId })}
              className="mt-1 w-full bg-[#131722] border border-[#2A2E39] rounded px-2 py-1.5 text-xs text-[#D1D4DC]"
            >
              {TIMEZONES.map((tz) => (
                <option key={tz.id} value={tz.id}>
                  {tz.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-[11px] text-[#787B86]">Renko Brick Size (0 = Auto ATR)</span>
            <input
              type="number"
              min={0}
              step={0.5}
              value={settings.renkoBrickSize}
              onChange={(e) => updateChartSettings({ renkoBrickSize: Math.max(0, Number(e.target.value)) })}
              className="mt-1 w-full bg-[#131722] border border-[#2A2E39] rounded px-2 py-1.5 font-mono text-xs text-[#D1D4DC]"
            />
          </label>
        </div>
      </div>

      <div className="flex justify-end px-4 py-2.5 border-t border-[#2A2E39]">
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-1.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white font-semibold text-xs"
        >
          Done
        </button>
      </div>
    </div>
  );
};

const DataImporterModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const panes = useTradingStore((s) => s.panes);
  const activePaneId = useTradingStore((s) => s.activePaneId);
  const customDatasets = useTradingStore((s) => s.customDatasets);
  const setCustomDataset = useTradingStore((s) => s.setCustomDataset);
  const clearCustomDataset = useTradingStore((s) => s.clearCustomDataset);
  const showToast = useTradingStore((s) => s.showToast);
  const marketDbSync = useTradingStore((s) => s.marketDbSync);
  const syncAllMarketsToDB = useTradingStore((s) => s.syncAllMarketsToDB);

  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];
  const [targetSymbol, setTargetSymbol] = useState<SymbolId>(activePane.symbol);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fetchingBinance, setFetchingBinance] = useState(false);
  const [idbStats, setIdbStats] = useState<{ count: number; totalBytes: number }>({ count: 0, totalBytes: 0 });

  useEffect(() => {
    void getHistoryChunkStats().then(setIdbStats);
  }, [marketDbSync.completedSymbols, marketDbSync.status]);

  const handleFile = async (file: File) => {
    setErrorMsg(null);
    setStatusMsg(null);
    const text = await file.text();
    const parsed = parseHistoricalData(text);
    if (parsed.error || parsed.candles.length === 0) {
      setErrorMsg(parsed.error || 'Could not parse file.');
      return;
    }
    setCustomDataset(targetSymbol, parsed.candles);
    setStatusMsg(
      `Loaded ${parsed.candles.length.toLocaleString()} bars (${parsed.format}) into ${INSTRUMENTS[targetSymbol].ticker} & saved to IndexedDB.`
    );
  };

  const handleExportCurrentCsv = () => {
    const candles = getChartCandles(activePane.symbol, activePane.timeframe, null, customDatasets[activePane.symbol]);
    const csv = exportCandlesToCsv(candles);
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activePane.symbol.replace(':', '_')}_${activePane.timeframe}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePullBinanceLive = async () => {
    setFetchingBinance(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const candles = await binanceDataFeed.fetchHistorical('BTCUSD', activePane.timeframe);
      setCustomDataset('BTCUSD', candles);
      setStatusMsg(`Fetched ${candles.length} live BTCUSDT candles from Binance API.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach Binance API in this environment.');
    } finally {
      setFetchingBinance(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Historical Data Importer and Connectors"
      className="w-full max-w-2xl bg-[#1E222D] border border-[#2A2E39] rounded-md shadow-2xl overflow-hidden text-xs"
    >
      <div className="flex items-center justify-between px-4 py-3 border-b border-[#2A2E39]">
        <h2 className="text-sm font-semibold text-[#D1D4DC]">
          Historical Data Importer &amp; Feed Connectors
        </h2>
        <button type="button" onClick={onClose} aria-label="Close Data Importer" className="text-[#787B86] hover:text-[#D1D4DC]">
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-4 space-y-4 max-h-[78vh] overflow-y-auto">
        {/* All-Markets 3-Year Local Database (IndexedDB Zero-Delay Cache) */}
        <div
          data-testid="all-markets-db-panel"
          className="bg-[#131722] border border-[#2A2E39] rounded-md p-3 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#D1D4DC]">
                <Database className="w-3.5 h-3.5 text-[#2962FF]" />
                <span>All-Markets 3-Year Local Database (IndexedDB)</span>
              </div>
              <div className="text-[11px] text-[#787B86] mt-0.5">
                {marketDbSync.status === 'syncing'
                  ? `Downloading ${marketDbSync.currentSymbol ?? ''} (${marketDbSync.completedSymbols}/${marketDbSync.totalSymbols})...`
                  : `${marketDbSync.completedSymbols}/${marketDbSync.totalSymbols} markets cached · ${idbStats.count} chunks (${(
                      idbStats.totalBytes /
                      (1024 * 1024)
                    ).toFixed(2)} MB) · Zero-delay replay`}
              </div>
            </div>
            <button
              type="button"
              data-testid="sync-all-markets-btn"
              disabled={marketDbSync.status === 'syncing'}
              onClick={() => void syncAllMarketsToDB(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white text-[11px] font-semibold disabled:opacity-50 transition-colors"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${marketDbSync.status === 'syncing' ? 'animate-spin' : ''}`}
              />
              <span>
                {marketDbSync.status === 'syncing'
                  ? `Downloading (${marketDbSync.completedSymbols}/${marketDbSync.totalSymbols})`
                  : 'Download & Save All 6 Markets to DB'}
              </span>
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
            {INSTRUMENT_LIST.map((inst) => {
              const meta = marketDbSync.markets[inst.id];
              const isCurrent = marketDbSync.status === 'syncing' && marketDbSync.currentSymbol === inst.id;
              return (
                <div
                  key={inst.id}
                  data-testid={`db-market-${inst.id}`}
                  className="flex flex-col justify-between bg-[#1E222D] border border-[#2A2E39] rounded px-2 py-1.5"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-semibold text-[#D1D4DC]">{inst.ticker}</span>
                    <span
                      className={`text-[10px] font-mono ${
                        isCurrent
                          ? 'text-[#2962FF]'
                          : meta
                          ? 'text-[#26A69A]'
                          : 'text-[#787B86]'
                      }`}
                    >
                      {isCurrent
                        ? 'Syncing...'
                        : meta
                        ? meta.source === 'binance'
                          ? 'Binance DB'
                          : meta.source === 'yahoo'
                          ? 'Market DB'
                          : 'Local DB'
                        : 'Pending'}
                    </span>
                  </div>
                  <div className="text-[10px] font-mono text-[#787B86] tabular-nums mt-0.5">
                    {meta
                      ? `${meta.dailyCount}D + ${meta.hourlyCount.toLocaleString()}H bars`
                      : 'Not cached yet'}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* CSV / JSON Uploader */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[#787B86]">Target Symbol:</span>
              <select
                value={targetSymbol}
                onChange={(e) => setTargetSymbol(e.target.value as SymbolId)}
                className="bg-[#131722] border border-[#2A2E39] rounded px-2 py-1 text-xs text-[#D1D4DC]"
              >
                {INSTRUMENT_LIST.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.ticker} ({i.id})
                  </option>
                ))}
              </select>
              {customDatasets[targetSymbol] && (
                <button
                  type="button"
                  onClick={() => clearCustomDataset(targetSymbol)}
                  className="px-2 py-1 rounded bg-[#2A2E39] text-[#EF5350] text-[11px]"
                >
                  Restore Built-In Data
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={handleExportCurrentCsv}
              className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#2A2E39] hover:bg-[#363A45] text-[#D1D4DC] text-[11px]"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Current CSV</span>
            </button>
          </div>

          <label
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f) void handleFile(f);
            }}
            className="flex flex-col items-center justify-center border-2 border-dashed border-[#2A2E39] hover:border-[#2962FF] rounded-md p-6 bg-[#131722]/70 cursor-pointer transition-colors"
          >
            <Upload className="w-6 h-6 text-[#2962FF] mb-2" />
            <span className="font-medium text-[#D1D4DC]">
              Drop CSV or JSON file here, or click to browse
            </span>
            <span className="text-[11px] text-[#787B86] mt-1">
              Supports TradingView CSV, OANDA v20 JSON/CSV, and MT4/MT5 OHLCV exports
            </span>
            <input
              type="file"
              accept=".csv,.json,.txt"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFile(f);
              }}
              className="hidden"
            />
          </label>

          {statusMsg && (
            <div className="flex items-center gap-1.5 text-[#26A69A] bg-[#26A69A]/10 border border-[#26A69A]/30 rounded px-3 py-1.5">
              <Check className="w-4 h-4 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}
          {errorMsg && (
            <div className="text-[#EF5350] bg-[#EF5350]/10 border border-[#EF5350]/30 rounded px-3 py-1.5">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Pluggable DataFeedAdapter Connectors */}
        <div className="border-t border-[#2A2E39] pt-3 space-y-2">
          <div className="text-[11px] font-semibold text-[#787B86]">
            Pluggable DataFeedAdapter Connectors
          </div>
          <div className="space-y-2">
            {PLUGGABLE_CONNECTORS.map((conn) => (
              <div
                key={conn.provider}
                className="flex items-center justify-between gap-3 bg-[#131722] border border-[#2A2E39] rounded p-2.5"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-[#D1D4DC]">{conn.name}</div>
                  <div className="text-[11px] text-[#787B86]">{conn.description}</div>
                  <div className="text-[10px] font-mono text-[#787B86] mt-0.5 truncate">
                    {conn.supportedSymbols.join(' · ')}
                  </div>
                </div>
                {conn.provider === 'binance' ? (
                  <button
                    type="button"
                    disabled={fetchingBinance}
                    onClick={handlePullBinanceLive}
                    className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white text-[11px] font-medium shrink-0 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${fetchingBinance ? 'animate-spin' : ''}`} />
                    <span>Sync BTCUSD</span>
                  </button>
                ) : conn.provider === 'builtin' ? (
                  <span className="text-[11px] font-mono text-[#26A69A] shrink-0">Active</span>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      showToast(
                        `${conn.name} adapter interface is wired in src/data/dataFeedAdapter.ts — supply credentials via backend proxy env vars.`
                      )
                    }
                    className="px-2.5 py-1 rounded bg-[#2A2E39] text-[#D1D4DC] hover:bg-[#363A45] text-[11px] shrink-0"
                  >
                    Adapter Ready
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
