import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Cpu, Gauge, Play, Sparkles, Zap } from 'lucide-react';
import {
  DataSwitchSource,
  getEngineStats,
  runRustEngineBenchmark,
  subscribeEngineStats,
} from '../engine/rustDataEngine';

interface BenchmarkResult {
  barCount: number;
  rustMs: number;
  jsMs: number;
  speedup: number;
  rustReady: boolean;
}

const SOURCE_SHORT: Record<DataSwitchSource, string> = {
  ram: 'RAM',
  idb: 'IDB',
  static: 'SNAP',
  network: 'NET',
  wasm: 'WASM',
  none: '',
};

const SOURCE_LONG: Record<DataSwitchSource, string> = {
  ram: 'L1 RAM Cache',
  idb: 'L2 IndexedDB Binary',
  static: 'Static Snapshot',
  network: 'Live Network',
  wasm: 'Rust WASM',
  none: 'Idle',
};

const KERNEL_BADGES = ['Sanitize', 'O(N+M) Merge', 'UTC Agg', 'Heikin Ashi', 'SMA/EMA/ATR/RSI'];

function formatLatency(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  if (ms < 1) return `${ms.toFixed(2)}ms`;
  if (ms < 10) return `${ms.toFixed(1)}ms`;
  return `${Math.round(ms)}ms`;
}

export const EngineHudPill: React.FC = () => {
  const stats = useSyncExternalStore(subscribeEngineStats, getEngineStats, getEngineStats);
  const [open, setOpen] = useState(false);
  const [bench, setBench] = useState<BenchmarkResult | null>(null);
  const [runningBench, setRunningBench] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const totalSwitches = stats.cacheHits + stats.cacheMisses;
  const hitRate = totalSwitches > 0 ? Math.round((stats.cacheHits / totalSwitches) * 100) : 100;
  const sourceTag = SOURCE_SHORT[stats.lastSwitchSource];
  const isUltraFast = stats.lastSwitchMs > 0 && stats.lastSwitchMs <= 12;

  const handleRunBenchmark = () => {
    setRunningBench(true);
    // Defer by a frame so the button shows active state cleanly before running the sync benchmark
    window.setTimeout(() => {
      const result = runRustEngineBenchmark(20_000);
      setBench(result);
      setRunningBench(false);
    }, 16);
  };

  return (
    <div ref={wrapRef} className="relative inline-flex items-center mr-1">
      <button
        type="button"
        data-testid="wasm-hud-pill"
        onClick={() => setOpen((v) => !v)}
        title={
          stats.ready
            ? `Rust WebAssembly Data Engine active (v${stats.version}) — click for live telemetry & benchmark`
            : 'Data Engine Telemetry — click for live stats & benchmark'
        }
        className={`inline-flex items-center gap-1 px-2 h-6 rounded-full border text-[11px] font-medium tabular-nums whitespace-nowrap transition-all active:scale-95 ${
          stats.ready
            ? open
              ? 'bg-[#089981]/20 border-[#089981]/60 text-[#34D399] shadow-[0_0_12px_rgba(8,153,129,0.28)]'
              : 'bg-[#161B1A] hover:bg-[#1B2422] border-[#089981]/35 text-[#34D399]'
            : 'bg-[#1E1E1E] hover:bg-[#2E2E2E] border-[#2E2E2E] text-[#9598A1]'
        }`}
      >
        <Zap
          className={`w-3 h-3 shrink-0 ${
            stats.ready ? 'text-[#34D399] fill-[#34D399]/30' : 'text-[#9598A1]'
          }`}
          strokeWidth={2}
        />
        <span className="font-semibold tracking-tight">
          {stats.ready ? 'RUST' : 'JS'}
        </span>
        {stats.lastSwitchMs > 0 && (
          <span className={isUltraFast ? 'text-[#A7F3D0]' : 'text-[#DBDBDB]'}>
            {formatLatency(stats.lastSwitchMs)}
          </span>
        )}
        {sourceTag && (
          <span className="hidden lg:inline px-1 py-px rounded bg-white/8 text-[9.5px] uppercase tracking-wider text-[#9598A1]">
            {sourceTag}
          </span>
        )}
      </button>

      {open && (
        <div
          data-testid="wasm-hud-popover"
          className="tv-menu fixed sm:absolute bottom-[46px] sm:bottom-full right-2 sm:right-0 sm:mb-2 w-[min(308px,92vw)] p-3 z-[70] text-[12px]"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 pb-2 mb-2.5 border-b border-white/10">
            <div className="flex items-center gap-1.5 min-w-0">
              <div
                className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 ${
                  stats.ready
                    ? 'bg-[#089981]/20 text-[#34D399] border border-[#089981]/40'
                    : 'bg-[#2E2E2E] text-[#9598A1]'
                }`}
              >
                <Cpu className="w-3.5 h-3.5" strokeWidth={1.8} />
              </div>
              <div className="min-w-0">
                <div className="text-[12.5px] font-semibold text-[#F2F2F2] leading-tight truncate">
                  Rust WASM Engine
                </div>
                <div className="text-[10.5px] text-[#9598A1] leading-tight">
                  {stats.ready
                    ? `wasm32 · v${stats.version} · zero-copy f64`
                    : 'JS fallback mode'}
                </div>
              </div>
            </div>
            <span
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold tracking-wide ${
                stats.ready
                  ? 'bg-[#089981]/20 text-[#34D399] border border-[#089981]/35'
                  : 'bg-[#2E2E2E] text-[#9598A1]'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  stats.ready ? 'bg-[#34D399] animate-pulse' : 'bg-[#9598A1]'
                }`}
              />
              {stats.ready ? 'ACTIVE' : 'FALLBACK'}
            </span>
          </div>

          {/* 2x2 Telemetry Grid */}
          <div className="grid grid-cols-2 gap-1.5 mb-2.5">
            <div className="rounded-md bg-white/[0.03] border border-white/[0.06] px-2 py-1.5">
              <div className="text-[10px] text-[#9598A1]">Last Switch</div>
              <div className="text-[13px] font-semibold text-[#F2F2F2] tabular-nums">
                {formatLatency(stats.lastSwitchMs)}
              </div>
              <div className="text-[10px] text-[#7CA8FF] truncate">
                {SOURCE_LONG[stats.lastSwitchSource]}
              </div>
            </div>
            <div className="rounded-md bg-white/[0.03] border border-white/[0.06] px-2 py-1.5">
              <div className="text-[10px] text-[#9598A1]">Cache Hit Rate</div>
              <div className="text-[13px] font-semibold text-[#34D399] tabular-nums">
                {hitRate}%
              </div>
              <div className="text-[10px] text-[#9598A1] tabular-nums">
                {stats.cacheHits} hits · {stats.prefetchedCount} prewarmed
              </div>
            </div>
            <div className="rounded-md bg-white/[0.03] border border-white/[0.06] px-2 py-1.5">
              <div className="text-[10px] text-[#9598A1]">WASM Boot</div>
              <div className="text-[12.5px] font-semibold text-[#DBDBDB] tabular-nums">
                {stats.ready ? formatLatency(stats.loadTimeMs) : '—'}
              </div>
            </div>
            <div className="rounded-md bg-white/[0.03] border border-white/[0.06] px-2 py-1.5">
              <div className="text-[10px] text-[#9598A1]">Rust Kernels Run</div>
              <div className="text-[12.5px] font-semibold text-[#DBDBDB] tabular-nums">
                {stats.opsCount.toLocaleString()} ops
              </div>
            </div>
          </div>

          {/* Active Kernels */}
          <div className="flex flex-wrap gap-1 mb-2.5">
            {KERNEL_BADGES.map((k) => (
              <span
                key={k}
                className="px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.07] text-[10px] text-[#B2B5BE]"
              >
                {k}
              </span>
            ))}
          </div>

          {/* Interactive 20k-bar Rust vs JS Benchmark */}
          <button
            type="button"
            data-testid="run-wasm-benchmark-btn"
            disabled={runningBench}
            onClick={handleRunBenchmark}
            className="w-full h-8 rounded-md bg-[#2962FF] hover:bg-[#1E53E5] active:scale-[0.98] disabled:opacity-60 text-white font-medium text-[12px] flex items-center justify-center gap-1.5 transition-all shadow-[0_2px_10px_rgba(41,98,255,0.35)]"
          >
            {runningBench ? (
              <Gauge className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current" />
            )}
            <span>{runningBench ? 'Running 20,000-bar test...' : 'Run 20k-Bar Rust vs JS Benchmark'}</span>
          </button>

          {bench && (
            <div
              data-testid="wasm-benchmark-result"
              className="mt-2.5 rounded-md bg-[#0E1318] border border-white/10 p-2 space-y-1.5"
            >
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#9598A1] flex items-center gap-1">
                  <Sparkles className="w-3 h-3 text-[#34D399]" />
                  {bench.barCount.toLocaleString()} bars (Agg + HA + ATR)
                </span>
                <span className="px-1.5 py-0.5 rounded bg-[#089981]/20 text-[#34D399] font-semibold tabular-nums">
                  {bench.rustReady ? `${bench.speedup}x faster` : 'JS mode'}
                </span>
              </div>

              <div className="space-y-1 text-[11px] tabular-nums">
                <div>
                  <div className="flex justify-between mb-0.5">
                    <span className="text-[#34D399] font-medium">Rust WASM</span>
                    <span className="text-[#F2F2F2]">{bench.rustMs.toFixed(2)} ms</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#089981] to-[#34D399] transition-all duration-300"
                      style={{
                        width: `${Math.max(8, Math.min(100, (bench.rustMs / Math.max(bench.jsMs, bench.rustMs, 0.01)) * 100))}%`,
                      }}
                    />
                  </div>
                </div>
                <div>
                  <div className="flex justify-between mb-0.5">
                    <span className="text-[#9598A1]">JS Objects</span>
                    <span className="text-[#B2B5BE]">{bench.jsMs.toFixed(2)} ms</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#787B86] transition-all duration-300"
                      style={{
                        width: `${Math.max(8, Math.min(100, (bench.jsMs / Math.max(bench.jsMs, bench.rustMs, 0.01)) * 100))}%`,
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
