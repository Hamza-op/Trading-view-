import React, { useEffect, useMemo, useState } from 'react';
import { Sliders, X } from 'lucide-react';
import { OrderSide, OrderType } from '../data/types';
import {
  INSTRUMENTS,
  calculatePositionSize,
  formatPrice,
  pipsToPrice,
} from '../data/instruments';
import { getChartCandles } from '../data/historicalGenerator';
import { useTradingStore } from '../store/useTradingStore';

interface OrderPanelProps {
  onCaptureScreenshot?: () => string | null;
}

export const OrderPanel: React.FC<OrderPanelProps> = ({ onCaptureScreenshot }) => {
  const open = useTradingStore((s) => s.orderPanelOpen);
  const panes = useTradingStore((s) => s.panes);
  const activePaneId = useTradingStore((s) => s.activePaneId);
  const balance = useTradingStore((s) => s.balance);
  const startingBalance = useTradingStore((s) => s.startingBalance);
  const frictions = useTradingStore((s) => s.frictions);
  const replayActive = useTradingStore((s) => s.replayActive);
  const replayTimestamp = useTradingStore((s) => s.replayTimestamp);
  const customDatasets = useTradingStore((s) => s.customDatasets);
  const liveTicks = useTradingStore((s) => s.liveTicks);
  const liveStreamEnabled = useTradingStore((s) => s.liveStreamEnabled);
  const positions = useTradingStore((s) => s.positions);

  const setOrderPanelOpen = useTradingStore((s) => s.setOrderPanelOpen);
  const placeOrder = useTradingStore((s) => s.placeOrder);
  const setStartingBalance = useTradingStore((s) => s.setStartingBalance);
  const updateFriction = useTradingStore((s) => s.updateFriction);
  const flattenAllPositions = useTradingStore((s) => s.flattenAllPositions);

  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];
  const spec = INSTRUMENTS[activePane.symbol];
  const friction = frictions[activePane.symbol];

  const currentPrice = useMemo(() => {
    if (!replayActive && liveStreamEnabled && liveTicks[activePane.symbol]) {
      return liveTicks[activePane.symbol]!.price;
    }
    const candles = getChartCandles(
      activePane.symbol,
      activePane.timeframe,
      replayActive ? replayTimestamp : null,
      customDatasets[activePane.symbol]
    );
    return candles[candles.length - 1]?.close ?? spec.basePrice;
  }, [
    activePane.symbol,
    activePane.timeframe,
    replayActive,
    replayTimestamp,
    customDatasets,
    liveTicks,
    liveStreamEnabled,
    spec.basePrice,
  ]);

  const [orderType, setOrderType] = useState<OrderType>('market');
  const [side, setSide] = useState<OrderSide>('buy');
  const [riskMode, setRiskMode] = useState<'percent' | 'fixed'>('percent');
  const [riskValue, setRiskValue] = useState<number>(1);
  const [slPips, setSlPips] = useState<number>(20);
  const [tpPips, setTpPips] = useState<number>(40);
  const [entryPriceInput, setEntryPriceInput] = useState<string>('');
  const [tag, setTag] = useState<string>('A+ Setup');
  const [showFriction, setShowFriction] = useState(false);

  // Keep limit/stop entry default aligned when switching symbols
  useEffect(() => {
    setEntryPriceInput(currentPrice.toFixed(spec.decimals));
  }, [activePane.symbol]);

  const effectiveEntry =
    orderType === 'market' ? currentPrice : Number(entryPriceInput) || currentPrice;

  const stopLossPrice =
    slPips > 0
      ? Number(
          (
            effectiveEntry + (side === 'buy' ? -1 : 1) * pipsToPrice(slPips, activePane.symbol)
          ).toFixed(spec.decimals)
        )
      : null;

  const takeProfitPrice =
    tpPips > 0
      ? Number(
          (
            effectiveEntry + (side === 'buy' ? 1 : -1) * pipsToPrice(tpPips, activePane.symbol)
          ).toFixed(spec.decimals)
        )
      : null;

  const sizing = useMemo(() => {
    if (stopLossPrice == null) {
      return { lots: 0.1, riskUsd: 0, stopDistancePips: 0, pipValuePerLotUsd: 0 };
    }
    return calculatePositionSize({
      symbol: activePane.symbol,
      accountBalance: balance,
      riskMode,
      riskValue,
      entryPrice: effectiveEntry,
      stopLossPrice,
    });
  }, [activePane.symbol, balance, riskMode, riskValue, effectiveEntry, stopLossPrice]);

  if (!open) return null;

  const halfSpread = pipsToPrice(friction.spreadPips / 2, activePane.symbol);
  const bidPrice = currentPrice - halfSpread;
  const askPrice = currentPrice + halfSpread;
  const rrRatio = slPips > 0 && tpPips > 0 ? (tpPips / slPips).toFixed(2) : '—';

  const handleSubmit = (execSide: OrderSide) => {
    const sl =
      slPips > 0
        ? Number(
            (
              effectiveEntry + (execSide === 'buy' ? -1 : 1) * pipsToPrice(slPips, activePane.symbol)
            ).toFixed(spec.decimals)
          )
        : null;
    const tp =
      tpPips > 0
        ? Number(
            (
              effectiveEntry + (execSide === 'buy' ? 1 : -1) * pipsToPrice(tpPips, activePane.symbol)
            ).toFixed(spec.decimals)
          )
        : null;

    const shot = onCaptureScreenshot?.() ?? undefined;
    placeOrder({
      symbol: activePane.symbol,
      side: execSide,
      type: orderType,
      entryPrice: orderType === 'market' ? currentPrice : effectiveEntry,
      stopLoss: sl,
      takeProfit: tp,
      lots: sizing.lots,
      timeframe: activePane.timeframe,
      tag: tag.trim() || undefined,
      entryScreenshot: shot,
    });
  };

  return (
    <div
      data-testid="order-panel"
      className="fixed top-[50px] right-4 lg:right-[288px] z-30 w-[290px] bg-[#1E222D] border border-[#2A2E39] rounded-md shadow-2xl text-xs select-none overflow-hidden"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-[#2A2E39] bg-[#131722]/60">
        <div>
          <span className="font-semibold text-[#D1D4DC]">{spec.ticker}</span>
          <span className="text-[#787B86] ml-1.5 text-[11px]">Order Ticket</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setShowFriction(!showFriction)}
            title="Configure Spread, Commission & Slippage"
            aria-label="Friction Settings"
            className={`p-1 rounded hover:bg-[#2A2E39] ${
              showFriction ? 'text-[#2962FF]' : 'text-[#787B86]'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setOrderPanelOpen(false)}
            aria-label="Close Order Panel"
            className="p-1 rounded hover:bg-[#2A2E39] text-[#787B86] hover:text-[#D1D4DC]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="p-3 space-y-3">
        {/* Order Type Segmented Control */}
        <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#131722] rounded">
          {(['market', 'limit', 'stop'] as OrderType[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => {
                setOrderType(t);
                if (t !== 'market') setEntryPriceInput(currentPrice.toFixed(spec.decimals));
              }}
              className={`py-1 rounded text-[11px] font-medium capitalize transition-colors ${
                orderType === t ? 'bg-[#2962FF] text-white' : 'text-[#787B86] hover:text-[#D1D4DC]'
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        {/* Side & Instant Bid/Ask Buttons */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setSide('sell')}
            className={`p-2 rounded border text-left transition-colors ${
              side === 'sell'
                ? 'border-[#EF5350] bg-[#EF5350]/15'
                : 'border-[#2A2E39] bg-[#131722] hover:border-[#EF5350]/50'
            }`}
          >
            <div className="text-[10px] text-[#EF5350] font-semibold">SELL (BID)</div>
            <div className="font-mono text-sm font-semibold text-[#D1D4DC] tabular-nums">
              {formatPrice(bidPrice, activePane.symbol)}
            </div>
          </button>
          <button
            type="button"
            onClick={() => setSide('buy')}
            className={`p-2 rounded border text-left transition-colors ${
              side === 'buy'
                ? 'border-[#26A69A] bg-[#26A69A]/15'
                : 'border-[#2A2E39] bg-[#131722] hover:border-[#26A69A]/50'
            }`}
          >
            <div className="text-[10px] text-[#26A69A] font-semibold">BUY (ASK)</div>
            <div className="font-mono text-sm font-semibold text-[#D1D4DC] tabular-nums">
              {formatPrice(askPrice, activePane.symbol)}
            </div>
          </button>
        </div>

        {/* Limit / Stop Entry Price */}
        {orderType !== 'market' && (
          <label className="block">
            <span className="text-[11px] text-[#787B86]">Trigger Entry Price</span>
            <input
              type="number"
              step={spec.tickSize}
              value={entryPriceInput}
              onChange={(e) => setEntryPriceInput(e.target.value)}
              className="mt-1 w-full bg-[#131722] border border-[#2A2E39] rounded px-2 py-1.5 font-mono text-xs text-[#D1D4DC] tabular-nums"
            />
          </label>
        )}

        {/* Auto Position Size Calculator */}
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="text-[11px] text-[#787B86]">Account ($)</span>
            <input
              type="number"
              min={100}
              step={500}
              value={startingBalance}
              onChange={(e) => setStartingBalance(Number(e.target.value))}
              className="mt-1 w-full bg-[#131722] border border-[#2A2E39] rounded px-2 py-1 font-mono text-xs text-[#D1D4DC] tabular-nums"
            />
          </label>
          <div>
            <div className="flex items-center justify-between text-[11px] text-[#787B86]">
              <span>Risk</span>
              <button
                type="button"
                onClick={() => setRiskMode(riskMode === 'percent' ? 'fixed' : 'percent')}
                className="text-[#2962FF] hover:underline font-mono text-[10px]"
              >
                {riskMode === 'percent' ? '% Bal' : '$ Fixed'}
              </button>
            </div>
            <input
              type="number"
              min={0.1}
              step={riskMode === 'percent' ? 0.25 : 25}
              value={riskValue}
              onChange={(e) => setRiskValue(Math.max(0.01, Number(e.target.value)))}
              className="mt-1 w-full bg-[#131722] border border-[#2A2E39] rounded px-2 py-1 font-mono text-xs text-[#D1D4DC] tabular-nums"
            />
          </div>
        </div>

        {/* Stop Loss & Take Profit in Pips */}
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="text-[11px] text-[#EF5350]">Stop Loss (pips)</span>
            <input
              type="number"
              min={0}
              step={1}
              value={slPips}
              onChange={(e) => setSlPips(Math.max(0, Number(e.target.value)))}
              className="mt-1 w-full bg-[#131722] border border-[#2A2E39] rounded px-2 py-1 font-mono text-xs text-[#D1D4DC] tabular-nums"
            />
          </label>
          <label className="block">
            <span className="text-[11px] text-[#26A69A]">Take Profit (pips)</span>
            <input
              type="number"
              min={0}
              step={1}
              value={tpPips}
              onChange={(e) => setTpPips(Math.max(0, Number(e.target.value)))}
              className="mt-1 w-full bg-[#131722] border border-[#2A2E39] rounded px-2 py-1 font-mono text-xs text-[#D1D4DC] tabular-nums"
            />
          </label>
        </div>

        {/* Computed Risk Summary */}
        <div className="bg-[#131722] border border-[#2A2E39] rounded p-2 space-y-1 font-mono text-[11px] tabular-nums">
          <div className="flex justify-between">
            <span className="text-[#787B86]">Auto Size</span>
            <span className="text-[#D1D4DC] font-semibold">{sizing.lots.toFixed(2)} lots</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#787B86]">Risk Amount</span>
            <span className="text-[#EF5350]">-${sizing.riskUsd.toFixed(2)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#787B86]">Target R:R</span>
            <span className="text-[#26A69A]">1 : {rrRatio}</span>
          </div>
        </div>

        {/* Setup Tag */}
        <label className="block">
          <span className="text-[11px] text-[#787B86]">Journal Setup Tag</span>
          <input
            type="text"
            value={tag}
            onChange={(e) => setTag(e.target.value)}
            placeholder="e.g. A+ Setup, OB Retest..."
            className="mt-1 w-full bg-[#131722] border border-[#2A2E39] rounded px-2 py-1 text-xs text-[#D1D4DC]"
          />
        </label>

        {/* Friction Settings Collapsible */}
        {showFriction && (
          <div className="border-t border-[#2A2E39] pt-2 space-y-2">
            <div className="text-[11px] font-semibold text-[#787B86]">
              Market Friction ({spec.ticker})
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              <label className="block">
                <span className="text-[10px] text-[#787B86]">Spread (p)</span>
                <input
                  type="number"
                  step={0.1}
                  min={0}
                  value={friction.spreadPips}
                  onChange={(e) =>
                    updateFriction(activePane.symbol, { spreadPips: Math.max(0, Number(e.target.value)) })
                  }
                  className="mt-0.5 w-full bg-[#131722] border border-[#2A2E39] rounded px-1.5 py-1 font-mono text-[11px]"
                />
              </label>
              <label className="block">
                <span className="text-[10px] text-[#787B86]">Comm $/L</span>
                <input
                  type="number"
                  step={0.5}
                  min={0}
                  value={friction.commissionPerLot}
                  onChange={(e) =>
                    updateFriction(activePane.symbol, {
                      commissionPerLot: Math.max(0, Number(e.target.value)),
                    })
                  }
                  className="mt-0.5 w-full bg-[#131722] border border-[#2A2E39] rounded px-1.5 py-1 font-mono text-[11px]"
                />
              </label>
              <label className="block">
                <span className="text-[10px] text-[#787B86]">Slip (p)</span>
                <input
                  type="number"
                  step={0.1}
                  min={0}
                  value={friction.slippagePips}
                  onChange={(e) =>
                    updateFriction(activePane.symbol, {
                      slippagePips: Math.max(0, Number(e.target.value)),
                    })
                  }
                  className="mt-0.5 w-full bg-[#131722] border border-[#2A2E39] rounded px-1.5 py-1 font-mono text-[11px]"
                />
              </label>
            </div>
          </div>
        )}

        {/* Submit CTA */}
        <button
          type="button"
          onClick={() => handleSubmit(side)}
          className={`w-full py-2 rounded font-semibold text-white text-xs transition-colors ${
            side === 'buy'
              ? 'bg-[#26A69A] hover:bg-[#22958A]'
              : 'bg-[#EF5350] hover:bg-[#DC4340]'
          }`}
        >
          {side === 'buy' ? 'Buy' : 'Sell'} {sizing.lots.toFixed(2)} {spec.ticker}{' '}
          {orderType.toUpperCase()}
        </button>

        {positions.length > 0 && (
          <button
            type="button"
            onClick={flattenAllPositions}
            className="w-full py-1.5 rounded border border-[#EF5350]/50 text-[#EF5350] hover:bg-[#EF5350]/15 text-[11px] font-medium"
          >
            Flatten All ({positions.length})
          </button>
        )}
      </div>
    </div>
  );
};
