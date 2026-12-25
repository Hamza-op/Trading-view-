import {
  OptimizationRow,
  RunStrategyOptions,
  optimizeStrategyParams,
  runAutomatedStrategy,
} from './strategyRunner';
import { StrategyBacktestResult } from '../data/types';

export type StrategyWorkerRequest =
  | {
      id: number;
      mode: 'run';
      options: RunStrategyOptions;
    }
  | {
      id: number;
      mode: 'optimize';
      options: RunStrategyOptions;
    };

export type StrategyWorkerResponse =
  | {
      id: number;
      mode: 'run';
      result: StrategyBacktestResult;
      error?: string;
    }
  | {
      id: number;
      mode: 'optimize';
      rows: OptimizationRow[];
      error?: string;
    };

self.onmessage = (event: MessageEvent<StrategyWorkerRequest>) => {
  const req = event.data;
  if (!req || !req.options) return;
  try {
    if (req.mode === 'run') {
      const { result, error } = runAutomatedStrategy(req.options);
      const response: StrategyWorkerResponse = {
        id: req.id,
        mode: 'run',
        result,
        error,
      };
      self.postMessage(response);
    } else {
      const rows = optimizeStrategyParams(req.options);
      const response: StrategyWorkerResponse = {
        id: req.id,
        mode: 'optimize',
        rows,
      };
      self.postMessage(response);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (req.mode === 'run') {
      self.postMessage({
        id: req.id,
        mode: 'run',
        result: {
          strategyId: req.options?.strategy?.id ?? 'unknown',
          strategyName: req.options?.strategy?.name ?? 'Unknown',
          symbol: req.options?.symbol ?? 'BTCUSD',
          timeframe: req.options?.timeframe ?? '15m',
          trades: [],
          markers: [],
          connectors: [],
          runAt: Date.now(),
        },
        error: `Worker runtime error: ${msg}`,
      } satisfies StrategyWorkerResponse);
    } else {
      self.postMessage({
        id: req.id,
        mode: 'optimize',
        rows: [],
        error: `Worker optimize error: ${msg}`,
      } satisfies StrategyWorkerResponse);
    }
  }
};
