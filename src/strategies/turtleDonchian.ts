import {
  Candle,
  StrategyOverlayPoint,
  StrategyOverlaySeries,
  SymbolId,
  Timeframe,
} from '../data/types';
import { calcATR, calcDonchianChannel, calcSMA } from '../indicators/calculations';

export const TURTLE_STRATEGY_ID = 'turtle_donchian_breakout';

export interface TurtleConfig {
  entryPeriod: number;
  exitPeriod: number;
  smaPeriod: number;
  atrPeriod: number;
  atrMult: number;
  longOnly: boolean;
  useAtrTrail: boolean;
  riskPct: number;
}

export interface TurtleMarketPreset {
  symbol: SymbolId;
  label: string;
  rationale: string;
  recommendedTimeframe: Timeframe;
  config: TurtleConfig;
}

export interface TurtleIndicators {
  entryUpper: Array<number | null>;
  entryLower: Array<number | null>;
  exitUpper: Array<number | null>;
  exitLower: Array<number | null>;
  sma: Array<number | null>;
  atr: Array<number | null>;
}

export interface TurtleSignal {
  index: number;
  time: number;
  kind: 'LONG' | 'SHORT' | 'EXIT';
  side: 'long' | 'short';
  price: number;
  stopPrice?: number;
  reason?: 'stop_hit' | 'donchian_exit';
}

export interface TurtleEngineResult {
  config: TurtleConfig;
  indicators: TurtleIndicators;
  trailingStop: Array<number | null>;
  trailingStopSide: Array<'long' | 'short' | null>;
  signals: TurtleSignal[];
}

export const DEFAULT_TURTLE_CONFIG: TurtleConfig = {
  entryPeriod: 20,
  exitPeriod: 10,
  smaPeriod: 200,
  atrPeriod: 14,
  atrMult: 2.0,
  longOnly: false,
  useAtrTrail: true,
  riskPct: 1.0,
};

export const TURTLE_MARKET_PRESETS: Record<SymbolId, TurtleMarketPreset> = {
  'OANDA:XAUUSD': {
    symbol: 'OANDA:XAUUSD',
    label: 'Gold (XAU/USD) · 20/15 Hybrid ATR Trail',
    rationale:
      '20-bar breakout + 15-bar exit with 2.0x ATR lock captures strong gold macro swings across 1D/4H/1H/15m.',
    recommendedTimeframe: '1D',
    config: {
      entryPeriod: 20,
      exitPeriod: 15,
      smaPeriod: 200,
      atrPeriod: 14,
      atrMult: 2.0,
      longOnly: false,
      useAtrTrail: true,
      riskPct: 1.0,
    },
  },
  XAGUSD: {
    symbol: 'XAGUSD',
    label: 'Silver (XAG/USD) · 55/20 Long-Only System-2',
    rationale:
      'Long-Only 55/20 Donchian breakout rides silver bull-market surges while filtering counter-trend chop.',
    recommendedTimeframe: '4H',
    config: {
      entryPeriod: 55,
      exitPeriod: 20,
      smaPeriod: 200,
      atrPeriod: 14,
      atrMult: 2.0,
      longOnly: true,
      useAtrTrail: false,
      riskPct: 1.0,
    },
  },
  USOIL: {
    symbol: 'USOIL',
    label: 'WTI Crude Oil (USOIL) · 55/20 System-2 Turtle',
    rationale:
      'System-2 55/20 Donchian channel with 2.0x initial ATR stop filters intraday oil whipsaws and rides energy trend legs.',
    recommendedTimeframe: '15m',
    config: {
      entryPeriod: 55,
      exitPeriod: 20,
      smaPeriod: 200,
      atrPeriod: 14,
      atrMult: 2.0,
      longOnly: false,
      useAtrTrail: false,
      riskPct: 1.0,
    },
  },
  BTCUSD: {
    symbol: 'BTCUSD',
    label: 'Bitcoin (BTC/USDT) · 20/10 Classic Hybrid',
    rationale:
      '20-bar breakout + 10-bar exit with 2.0x ATR lock rides explosive crypto trends while cutting parabolic reversals early.',
    recommendedTimeframe: '4H',
    config: {
      entryPeriod: 20,
      exitPeriod: 10,
      smaPeriod: 200,
      atrPeriod: 14,
      atrMult: 2.0,
      longOnly: false,
      useAtrTrail: true,
      riskPct: 1.0,
    },
  },
  USTEC: {
    symbol: 'USTEC',
    label: 'NAS100 (USTEC) · 55/20 Long-Only Turtle',
    rationale:
      'Long-Only Mode avoids US tech bull-market short squeezes; 55/20 Donchian trail with 2.0x initial ATR stop lets secular trends run.',
    recommendedTimeframe: '1D',
    config: {
      entryPeriod: 55,
      exitPeriod: 20,
      smaPeriod: 200,
      atrPeriod: 14,
      atrMult: 2.0,
      longOnly: true,
      useAtrTrail: false,
      riskPct: 1.0,
    },
  },
  US500: {
    symbol: 'US500',
    label: 'S&P 500 (US500) · 55/20 Long-Only Turtle',
    rationale:
      'Long-Only Mode aligns with US large-cap secular drift using 55/20 Donchian breakouts.',
    recommendedTimeframe: '15m',
    config: {
      entryPeriod: 55,
      exitPeriod: 20,
      smaPeriod: 200,
      atrPeriod: 14,
      atrMult: 2.0,
      longOnly: true,
      useAtrTrail: false,
      riskPct: 1.0,
    },
  },
  US30: {
    symbol: 'US30',
    label: 'Dow Jones 30 (US30) · 20/15 Hybrid ATR Trail',
    rationale:
      '20/15 Donchian breakout with 2.0x ATR lock captures intraday NY session Dow swings cleanly.',
    recommendedTimeframe: '15m',
    config: {
      entryPeriod: 20,
      exitPeriod: 15,
      smaPeriod: 200,
      atrPeriod: 14,
      atrMult: 2.0,
      longOnly: false,
      useAtrTrail: true,
      riskPct: 1.0,
    },
  },
  DE30: {
    symbol: 'DE30',
    label: 'DAX 40 (DE40) · 20/15 Long-Only Hybrid',
    rationale:
      'Long-Only Mode filters counter-trend index shorts while 20/15 + 2.0x ATR trail locks European session breakouts.',
    recommendedTimeframe: '15m',
    config: {
      entryPeriod: 20,
      exitPeriod: 15,
      smaPeriod: 200,
      atrPeriod: 14,
      atrMult: 2.0,
      longOnly: true,
      useAtrTrail: true,
      riskPct: 1.0,
    },
  },
  UK100: {
    symbol: 'UK100',
    label: 'FTSE 100 (UK100) · 30/20 Wide 3.0x ATR Turtle',
    rationale:
      '30/20 breakout with wide 3.0x ATR stop absorbs London index stop-sweeps and holds directional swings.',
    recommendedTimeframe: '1H',
    config: {
      entryPeriod: 30,
      exitPeriod: 20,
      smaPeriod: 200,
      atrPeriod: 14,
      atrMult: 3.0,
      longOnly: false,
      useAtrTrail: false,
      riskPct: 1.0,
    },
  },
  SPY: {
    symbol: 'SPY',
    label: 'SPDR S&P 500 ETF (SPY) · 20/10 2.5x ATR Donchian',
    rationale: '20/10 Donchian breakout with 2.5x initial ATR stop captures clean US cash-session ETF momentum.',
    recommendedTimeframe: '15m',
    config: {
      entryPeriod: 20,
      exitPeriod: 10,
      smaPeriod: 200,
      atrPeriod: 14,
      atrMult: 2.5,
      longOnly: false,
      useAtrTrail: false,
      riskPct: 1.0,
    },
  },
  VOO: {
    symbol: 'VOO',
    label: 'Vanguard S&P 500 ETF (VOO) · 20/10 2.5x ATR Donchian',
    rationale: '20/10 Donchian breakout with 2.5x initial ATR stop tracks S&P 500 ETF cash-session swings.',
    recommendedTimeframe: '15m',
    config: {
      entryPeriod: 20,
      exitPeriod: 10,
      smaPeriod: 200,
      atrPeriod: 14,
      atrMult: 2.5,
      longOnly: false,
      useAtrTrail: false,
      riskPct: 1.0,
    },
  },
  DIA: {
    symbol: 'DIA',
    label: 'SPDR Dow Jones ETF (DIA) · 20/15 Long-Only Hybrid',
    rationale: 'Long-Only 20/15 breakout with 2.0x ATR lock rides multi-session Dow 30 ETF swings.',
    recommendedTimeframe: '4H',
    config: {
      entryPeriod: 20,
      exitPeriod: 15,
      smaPeriod: 200,
      atrPeriod: 14,
      atrMult: 2.0,
      longOnly: true,
      useAtrTrail: true,
      riskPct: 1.0,
    },
  },
  AGG: {
    symbol: 'AGG',
    label: 'US Aggregate Bond ETF (AGG) · 55/20 Long-Only Macro',
    rationale: 'Long-Only 55/20 System-2 channel captures sustained fixed-income rate rallies cleanly.',
    recommendedTimeframe: '1D',
    config: {
      entryPeriod: 55,
      exitPeriod: 20,
      smaPeriod: 200,
      atrPeriod: 14,
      atrMult: 2.0,
      longOnly: true,
      useAtrTrail: false,
      riskPct: 1.0,
    },
  },
  EURUSD: {
    symbol: 'EURUSD',
    label: 'EUR/USD · 30/20 Wide 3.0x ATR Turtle',
    rationale:
      '30/20 channel with wider 3.0x initial ATR stop and Donchian trail absorbs FX stop-hunts without choking range expansions.',
    recommendedTimeframe: '4H',
    config: {
      entryPeriod: 30,
      exitPeriod: 20,
      smaPeriod: 200,
      atrPeriod: 14,
      atrMult: 3.0,
      longOnly: false,
      useAtrTrail: false,
      riskPct: 1.0,
    },
  },
  USDJPY: {
    symbol: 'USDJPY',
    label: 'USD/JPY · 55/20 System-2 Donchian Trail',
    rationale:
      '55-bar System-2 breakout with 20-bar Donchian trail avoids JPY mean-reversion whipsaws and stays in multi-week carry trends.',
    recommendedTimeframe: '1H',
    config: {
      entryPeriod: 55,
      exitPeriod: 20,
      smaPeriod: 200,
      atrPeriod: 14,
      atrMult: 2.0,
      longOnly: false,
      useAtrTrail: false,
      riskPct: 1.0,
    },
  },
  NZDUSD: {
    symbol: 'NZDUSD',
    label: 'NZD/USD · 20/10 2.5x ATR Donchian',
    rationale: '20/10 FX breakout with 2.5x ATR buffer handles commodity-currency swings cleanly.',
    recommendedTimeframe: '4H',
    config: {
      entryPeriod: 20,
      exitPeriod: 10,
      smaPeriod: 200,
      atrPeriod: 14,
      atrMult: 2.5,
      longOnly: false,
      useAtrTrail: false,
      riskPct: 1.0,
    },
  },
  USDCAD: {
    symbol: 'USDCAD',
    label: 'USD/CAD · 55/20 System-2 Donchian',
    rationale: 'System-2 55/20 breakout with 2.0x initial ATR stop filters oil-driven FX noise.',
    recommendedTimeframe: '1H',
    config: {
      entryPeriod: 55,
      exitPeriod: 20,
      smaPeriod: 200,
      atrPeriod: 14,
      atrMult: 2.0,
      longOnly: false,
      useAtrTrail: false,
      riskPct: 1.0,
    },
  },
  USDCHF: {
    symbol: 'USDCHF',
    label: 'USD/CHF · 55/20 System-2 Donchian',
    rationale: 'System-2 55/20 FX breakout avoids safe-haven stop sweeps and holds sustained trends.',
    recommendedTimeframe: '1H',
    config: {
      entryPeriod: 55,
      exitPeriod: 20,
      smaPeriod: 200,
      atrPeriod: 14,
      atrMult: 2.0,
      longOnly: false,
      useAtrTrail: false,
      riskPct: 1.0,
    },
  },
  EURGBP: {
    symbol: 'EURGBP',
    label: 'EUR/GBP · 20/10 Hybrid ATR Trail',
    rationale: '20/10 daily breakout with 2.0x ATR lock captures clean European cross macro moves.',
    recommendedTimeframe: '1D',
    config: {
      entryPeriod: 20,
      exitPeriod: 10,
      smaPeriod: 200,
      atrPeriod: 14,
      atrMult: 2.0,
      longOnly: false,
      useAtrTrail: true,
      riskPct: 1.0,
    },
  },
};

export function getTurtleMarketPreset(symbol: SymbolId): TurtleMarketPreset {
  return TURTLE_MARKET_PRESETS[symbol];
}

export function turtleConfigToParamMap(config: TurtleConfig): Record<string, number> {
  return {
    entryPeriod: config.entryPeriod,
    exitPeriod: config.exitPeriod,
    smaPeriod: config.smaPeriod,
    atrPeriod: config.atrPeriod,
    atrMult: config.atrMult,
    longOnly: config.longOnly ? 1 : 0,
    useAtrTrail: config.useAtrTrail ? 1 : 0,
    riskPct: config.riskPct,
  };
}

function sanitizeConfig(cfg: TurtleConfig): TurtleConfig {
  return {
    entryPeriod: Number.isFinite(cfg.entryPeriod) ? Math.max(2, Math.round(cfg.entryPeriod)) : 20,
    exitPeriod: Number.isFinite(cfg.exitPeriod) ? Math.max(2, Math.round(cfg.exitPeriod)) : 10,
    smaPeriod: Number.isFinite(cfg.smaPeriod) ? Math.max(2, Math.round(cfg.smaPeriod)) : 200,
    atrPeriod: Number.isFinite(cfg.atrPeriod) ? Math.max(2, Math.round(cfg.atrPeriod)) : 14,
    atrMult: Number.isFinite(cfg.atrMult) ? Math.max(0.25, cfg.atrMult) : 2.0,
    longOnly: Boolean(cfg.longOnly),
    useAtrTrail: Boolean(cfg.useAtrTrail),
    riskPct: Number.isFinite(cfg.riskPct) ? Math.max(0.1, cfg.riskPct) : 1.0,
  };
}

export function paramMapToTurtleConfig(
  params: Partial<Record<string, number>>,
  symbol?: SymbolId
): TurtleConfig {
  const base = symbol ? getTurtleMarketPreset(symbol).config : DEFAULT_TURTLE_CONFIG;
  return sanitizeConfig({
    entryPeriod: Number.isFinite(params.entryPeriod) ? params.entryPeriod! : base.entryPeriod,
    exitPeriod: Number.isFinite(params.exitPeriod) ? params.exitPeriod! : base.exitPeriod,
    smaPeriod: Number.isFinite(params.smaPeriod) ? params.smaPeriod! : base.smaPeriod,
    atrPeriod: Number.isFinite(params.atrPeriod) ? params.atrPeriod! : base.atrPeriod,
    atrMult: Number.isFinite(params.atrMult) ? params.atrMult! : base.atrMult,
    longOnly: Number.isFinite(params.longOnly) ? params.longOnly! >= 0.5 : base.longOnly,
    useAtrTrail: Number.isFinite(params.useAtrTrail) ? params.useAtrTrail! >= 0.5 : base.useAtrTrail,
    riskPct: Number.isFinite(params.riskPct) ? params.riskPct! : base.riskPct,
  });
}

export function calcTurtleIndicators(
  candles: Candle[],
  config: Pick<TurtleConfig, 'entryPeriod' | 'exitPeriod' | 'smaPeriod' | 'atrPeriod'>
): TurtleIndicators {
  const closes = candles.map((c) => c.close);
  const entry = calcDonchianChannel(candles, config.entryPeriod, true);
  const exit = calcDonchianChannel(candles, config.exitPeriod, true);
  const sma = calcSMA(closes, config.smaPeriod);
  const atr = calcATR(candles, config.atrPeriod);
  return {
    entryUpper: entry.upper,
    entryLower: entry.lower,
    exitUpper: exit.upper,
    exitLower: exit.lower,
    sma,
    atr,
  };
}

export function computeNextTurtleTrailingStop(
  side: 'long' | 'short',
  prevStop: number,
  close: number,
  atr: number,
  exitUpper: number,
  exitLower: number,
  atrMult: number,
  useAtrTrail: boolean
): number {
  if (side === 'long') {
    const atrCandidate = useAtrTrail ? close - atrMult * atr : -Infinity;
    return Math.max(prevStop, atrCandidate, exitLower);
  }
  const atrCandidate = useAtrTrail ? close + atrMult * atr : Infinity;
  return Math.min(prevStop, atrCandidate, exitUpper);
}

/**
 * Pure, non-repainting Volatility-Adjusted Donchian Breakout (Turtle Trend) signal engine.
 * - Evaluates resting stops intrabar BEFORE updating stops on candle close (zero look-ahead).
 * - Enforces one active position at a time with no same-bar re-entry.
 */
export function runTurtleSignalEngine(
  candles: Candle[],
  options?: Partial<TurtleConfig> & { symbol?: SymbolId }
): TurtleEngineResult {
  const base = options?.symbol ? getTurtleMarketPreset(options.symbol).config : DEFAULT_TURTLE_CONFIG;
  const config = sanitizeConfig({
    entryPeriod: options?.entryPeriod ?? base.entryPeriod,
    exitPeriod: options?.exitPeriod ?? base.exitPeriod,
    smaPeriod: options?.smaPeriod ?? base.smaPeriod,
    atrPeriod: options?.atrPeriod ?? base.atrPeriod,
    atrMult: options?.atrMult ?? base.atrMult,
    longOnly: options?.longOnly ?? base.longOnly,
    useAtrTrail: options?.useAtrTrail ?? base.useAtrTrail,
    riskPct: options?.riskPct ?? base.riskPct,
  });

  const indicators = calcTurtleIndicators(candles, config);
  const trailingStop: Array<number | null> = new Array(candles.length).fill(null);
  const trailingStopSide: Array<'long' | 'short' | null> = new Array(candles.length).fill(null);
  const signals: TurtleSignal[] = [];

  let activeSide: 'long' | 'short' | null = null;
  let activeStop: number | null = null;

  for (let i = 0; i < candles.length; i++) {
    const bar = candles[i];
    let exitedThisBar = false;

    // 1. Check resting stop from previous bar BEFORE close-based stop ratchet
    if (activeSide != null && activeStop != null) {
      trailingStop[i] = activeStop;
      trailingStopSide[i] = activeSide;

      const hit = activeSide === 'long' ? bar.low <= activeStop : bar.high >= activeStop;
      if (hit) {
        const fillPrice =
          activeSide === 'long'
            ? Math.min(bar.open, activeStop)
            : Math.max(bar.open, activeStop);
        signals.push({
          index: i,
          time: bar.time,
          kind: 'EXIT',
          side: activeSide,
          price: fillPrice,
          reason: 'stop_hit',
        });
        activeSide = null;
        activeStop = null;
        exitedThisBar = true;
      }
    }

    const u = indicators.entryUpper[i];
    const l = indicators.entryLower[i];
    const exU = indicators.exitUpper[i];
    const exL = indicators.exitLower[i];
    const trend = indicators.sma[i];
    const curAtr = indicators.atr[i];
    if (u == null || l == null || exU == null || exL == null || trend == null || curAtr == null) {
      continue;
    }

    // 2. Trail active stop on candle close (or exit cleanly if close already crossed candidate)
    if (activeSide != null && activeStop != null) {
      const nextStop = computeNextTurtleTrailingStop(
        activeSide,
        activeStop,
        bar.close,
        curAtr,
        exU,
        exL,
        config.atrMult,
        config.useAtrTrail
      );
      if (
        (activeSide === 'long' && bar.close <= nextStop) ||
        (activeSide === 'short' && bar.close >= nextStop)
      ) {
        signals.push({
          index: i,
          time: bar.time,
          kind: 'EXIT',
          side: activeSide,
          price: bar.close,
          reason: 'donchian_exit',
        });
        activeSide = null;
        activeStop = null;
      } else {
        activeStop = nextStop;
        trailingStop[i] = activeStop;
        trailingStopSide[i] = activeSide;
      }
      continue;
    }

    if (exitedThisBar) continue;

    // 3. Entry strictly on candle close (one active position at a time)
    if (bar.close > u && bar.close > trend) {
      activeSide = 'long';
      activeStop = bar.close - config.atrMult * curAtr;
      trailingStop[i] = activeStop;
      trailingStopSide[i] = 'long';
      signals.push({
        index: i,
        time: bar.time,
        kind: 'LONG',
        side: 'long',
        price: bar.close,
        stopPrice: activeStop,
      });
    } else if (!config.longOnly && bar.close < l && bar.close < trend) {
      activeSide = 'short';
      activeStop = bar.close + config.atrMult * curAtr;
      trailingStop[i] = activeStop;
      trailingStopSide[i] = 'short';
      signals.push({
        index: i,
        time: bar.time,
        kind: 'SHORT',
        side: 'short',
        price: bar.close,
        stopPrice: activeStop,
      });
    }
  }

  return {
    config,
    indicators,
    trailingStop,
    trailingStopSide,
    signals,
  };
}

export function buildTurtleChartOverlays(
  candles: Candle[],
  indicators: TurtleIndicators,
  trailingStop: Array<number | null>,
  trailingStopSide: Array<'long' | 'short' | null>,
  config: Pick<TurtleConfig, 'entryPeriod' | 'smaPeriod'>
): StrategyOverlaySeries[] {
  const dcUpperData: StrategyOverlayPoint[] = [];
  const dcLowerData: StrategyOverlayPoint[] = [];
  const smaData: StrategyOverlayPoint[] = [];
  const stopData: StrategyOverlayPoint[] = [];
  let hasOpenStop = false;

  for (let i = 0; i < candles.length; i++) {
    const t = candles[i].time;
    const u = indicators.entryUpper[i];
    const l = indicators.entryLower[i];
    const s = indicators.sma[i];
    const st = trailingStop[i];
    const stSide = trailingStopSide[i];

    if (u != null && Number.isFinite(u)) {
      dcUpperData.push({ time: t, value: u });
    }
    if (l != null && Number.isFinite(l)) {
      dcLowerData.push({ time: t, value: l });
    }
    if (s != null && Number.isFinite(s)) {
      smaData.push({ time: t, value: s });
    }
    if (st != null && Number.isFinite(st)) {
      hasOpenStop = true;
      stopData.push({
        time: t,
        value: st,
        color: stSide === 'short' ? '#F23645' : '#089981',
      });
    } else {
      // WhitespaceData point creates a clean visual gap between separate trades
      stopData.push({ time: t });
    }
  }

  return [
    {
      id: 'turtle_dc_upper',
      label: `Donchian Upper (${config.entryPeriod})`,
      color: 'rgba(38, 166, 154, 0.45)',
      lineWidth: 1,
      lineStyle: 'solid',
      data: dcUpperData,
    },
    {
      id: 'turtle_dc_lower',
      label: `Donchian Lower (${config.entryPeriod})`,
      color: 'rgba(239, 83, 80, 0.45)',
      lineWidth: 1,
      lineStyle: 'solid',
      data: dcLowerData,
    },
    {
      id: 'turtle_sma_200',
      label: `SMA ${config.smaPeriod}`,
      color: '#FBC02D',
      lineWidth: 2,
      lineStyle: 'dashed',
      data: smaData,
    },
    {
      id: 'turtle_trailing_stop',
      label: 'Trailing Stop',
      color: '#FF9800',
      lineWidth: 2,
      lineStyle: 'solid',
      data: hasOpenStop ? stopData : [],
    },
  ];
}
