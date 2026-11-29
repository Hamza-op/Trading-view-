import { StrategyBacktestResult } from '../data/types';
import {
  OptimizationRow,
  RunStrategyOptions,
  optimizeStrategyParams,
  runAutomatedStrategy,
} from './strategyRunner';
import type { StrategyWorkerRequest, StrategyWorkerResponse } from './strategyWorker';

let nextReqId = 1;

export function runStrategyInWorker(
  options: RunStrategyOptions,
  timeoutMs = 10_000
): Promise<{ result: StrategyBacktestResult; error?: string }> {
  if (typeof Worker === 'undefined') {
    return Promise.resolve(runAutomatedStrategy(options));
  }

  return new Promise((resolve) => {
    const id = nextReqId++;
    let settled = false;
    const worker = new Worker(new URL('./strategyWorker.ts', import.meta.url), {
      type: 'module',
    });

    const cleanup = () => {
      worker.terminate();
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        result: {
          strategyId: options.strategy.id,
          strategyName: options.strategy.name,
          symbol: options.symbol,
          timeframe: options.timeframe,
          trades: [],
          markers: [],
          connectors: [],
          runAt: Date.now(),
        },
        error: `Strategy execution timed out after ${(timeoutMs / 1000).toFixed(0)}s (check for infinite loops).`,
      });
    }, timeoutMs);

    worker.onmessage = (event: MessageEvent<StrategyWorkerResponse>) => {
      const msg = event.data;
      if (settled || msg.id !== id || msg.mode !== 'run') return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve({ result: msg.result, error: msg.error });
    };

    worker.onerror = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve({
        result: {
          strategyId: options.strategy.id,
          strategyName: options.strategy.name,
          symbol: options.symbol,
          timeframe: options.timeframe,
          trades: [],
          markers: [],
          connectors: [],
          runAt: Date.now(),
        },
        error: err.message || 'Strategy worker crashed.',
      });
    };

    const req: StrategyWorkerRequest = { id, mode: 'run', options };
    worker.postMessage(req);
  });
}

export function optimizeStrategyInWorker(
  options: RunStrategyOptions,
  timeoutMs = 15_000
): Promise<{ rows: OptimizationRow[]; error?: string }> {
  if (typeof Worker === 'undefined') {
    return Promise.resolve({ rows: optimizeStrategyParams(options) });
  }

  return new Promise((resolve) => {
    const id = nextReqId++;
    let settled = false;
    const worker = new Worker(new URL('./strategyWorker.ts', import.meta.url), {
      type: 'module',
    });

    const cleanup = () => {
      worker.terminate();
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        rows: [],
        error: `Optimization timed out after ${(timeoutMs / 1000).toFixed(0)}s.`,
      });
    }, timeoutMs);

    worker.onmessage = (event: MessageEvent<StrategyWorkerResponse>) => {
      const msg = event.data;
      if (settled || msg.id !== id || msg.mode !== 'optimize') return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve({ rows: msg.rows, error: msg.error });
    };

    worker.onerror = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve({ rows: [], error: err.message || 'Optimization worker crashed.' });
    };

    const req: StrategyWorkerRequest = { id, mode: 'optimize', options };
    worker.postMessage(req);
  });
}
