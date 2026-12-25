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
    let worker: Worker;
    try {
      worker = new Worker(new URL('./strategyWorker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      resolve(runAutomatedStrategy(options));
      return;
    }

    const emptyResult = (): StrategyBacktestResult => ({
      strategyId: options.strategy.id,
      strategyName: options.strategy.name,
      symbol: options.symbol,
      timeframe: options.timeframe,
      trades: [],
      markers: [],
      connectors: [],
      runAt: Date.now(),
    });

    const cleanup = () => {
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        result: emptyResult(),
        error: `Strategy execution timed out after ${(timeoutMs / 1000).toFixed(0)}s (check for infinite loops).`,
      });
    }, timeoutMs);

    worker.onmessage = (event: MessageEvent<StrategyWorkerResponse>) => {
      const msg = event.data;
      if (settled || !msg || msg.id !== id || msg.mode !== 'run') return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve({ result: msg.result, error: msg.error });
    };

    worker.onmessageerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve({
        result: emptyResult(),
        error: 'Strategy worker failed to deserialize result.',
      });
    };

    worker.onerror = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve({
        result: emptyResult(),
        error: err.message || 'Strategy worker crashed.',
      });
    };

    try {
      const req: StrategyWorkerRequest = { id, mode: 'run', options };
      worker.postMessage(req);
    } catch (err) {
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve({
        result: emptyResult(),
        error: err instanceof Error ? err.message : 'Failed to send strategy job to worker.',
      });
    }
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
    let worker: Worker;
    try {
      worker = new Worker(new URL('./strategyWorker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      resolve({ rows: optimizeStrategyParams(options) });
      return;
    }

    const cleanup = () => {
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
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
      if (settled || !msg || msg.id !== id || msg.mode !== 'optimize') return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve({ rows: msg.rows, error: msg.error });
    };

    worker.onmessageerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve({ rows: [], error: 'Optimization worker failed to deserialize result.' });
    };

    worker.onerror = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve({ rows: [], error: err.message || 'Optimization worker crashed.' });
    };

    try {
      const req: StrategyWorkerRequest = { id, mode: 'optimize', options };
      worker.postMessage(req);
    } catch (err) {
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve({
        rows: [],
        error: err instanceof Error ? err.message : 'Failed to send optimization job to worker.',
      });
    }
  });
}
