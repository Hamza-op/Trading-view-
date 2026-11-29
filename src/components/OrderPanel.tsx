import React, { useEffect, useMemo, useState } from 'react';
import { CheckSquare, Plus, Sliders, Trash2, X } from 'lucide-react';
import { OrderSide, OrderType } from '../data/types';
import {
  INSTRUMENTS,
  calculatePositionSize,
  formatPrice,
  pipsToPrice,
} from '../data/instruments';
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
  const blindMode = useTradingStore((s) => s.blindMode);
  const blindRevealed = useTradingStore((s) => s.blindRevealed);
  const activePrices = useTradingStore((s) => s.activePrices);
  const positions = useTradingStore((s) => s.positions);
  const checklistItems = useTradingStore((s) => s.checklistItems);
  const selectedChecklistIds = useTradingStore((s) => s.selectedChecklistIds);
  const rightSidebarOpen = useTradingStore((s) => s.rightSidebarOpen);
  const bottomDrawerOpen = useTradingStore((s) => s.bottomDrawerOpen);
  const bottomDrawerHeight = useTradingStore((s) => s.bottomDrawerHeight);

  const setOrderPanelOpen = useTradingStore((s) => s.setOrderPanelOpen);
  const placeOrder = useTradingStore((s) => s.placeOrder);
  const setStartingBalance = useTradingStore((s) => s.setStartingBalance);
  const updateFriction = useTradingStore((s) => s.updateFriction);
  const flattenAllPositions = useTradingStore((s) => s.flattenAllPositions);
  const toggleChecklistSelection = useTradingStore((s) => s.toggleChecklistSelection);
  const setChecklistItems = useTradingStore((s) => s.setChecklistItems);
  const requestConfirm = useTradingStore((s) => s.requestConfirm);

  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];
  const spec = INSTRUMENTS[activePane.symbol];
  const friction = frictions[activePane.symbol];
  const isBlindHidden = replayActive && blindMode && !blindRevealed;

  const activeQuote = activePrices[activePane.symbol];
  const hasActivePrice = activeQuote != null && Number.isFinite(activeQuote.price) && activeQuote.price > 0;
  const currentPrice = hasActivePrice ? activeQuote.price : spec.basePrice;

  const [orderType, setOrderType] = useState<OrderType>('market');
  const [side, setSide] = useState<OrderSide>('buy');
  const [riskMode, setRiskMode] = useState<'percent' | 'fixed'>('percent');
  const [riskValue, setRiskValue] = useState<number>(1);
  const [slPips, setSlPips] = useState<number>(20);
  const [tpPips, setTpPips] = useState<number>(40);
  const [entryPriceInput, setEntryPriceInput] = useState<string>('');
  const [tag, setTag] = useState<string>('A+ Setup');
  const [showFriction, setShowFriction] = useState(false);
  const [editingChecklist, setEditingChecklist] = useState(false);
  const [newChecklistLabel, setNewChecklistLabel] = useState('');

  // Keep limit/stop entry default aligned when switching symbols
  useEffect(() => {
    setEntryPriceInput(currentPrice.toFixed(spec.decimals));
  }, [activePane.symbol, currentPrice, spec.decimals]);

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
    if (!hasActivePrice) return;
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
      checklist: selectedChecklistIds,
    });
  };

  const handleAddChecklistItem = (e: React.FormEvent) => {
    e.preventDefault();
    const label = newChecklistLabel.trim();
    if (!label) return;
    setChecklistItems([...checklistItems, { id: `chk_${Date.now()}`, label }]);
    setNewChecklistLabel('');
  };

  const bottomClearance = bottomDrawerOpen
    ? bottomDrawerHeight + (replayActive ? 104 : 52)
    : replayActive
      ? 108
      : 64;

  return (
    <div
      data-testid="order-panel"
      style={{ maxHeight: `max(240px, calc(100vh - ${50 + bottomClearance}px))` }}
      className={`fixed top-[50px] right-4 ${
        rightSidebarOpen ? 'md:right-[336px] lg:right-[354px]' : 'md:right-[54px]'
      } z-30 w-[300px] overflow-y-auto bg-[#1E1E1E] border border-[#2E2E2E] rounded-md shadow-2xl text-xs select-none`}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-[#2E2E2E] bg-[#0F0F0F]/60 sticky top-0 z-10">
        <div>
          <span className="font-semibold text-[#DBDBDB]">
            {isBlindHidden ? 'Instrument: hidden' : spec.ticker}
          </span>
          <span className="text-[#9598A1] ml-1.5 text-[11px]">Order Ticket</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setShowFriction(!showFriction)}
            title="Configure Spread, Commission & Slippage"
            aria-label="Friction Settings"
            className={`p-1 rounded hover:bg-[#2E2E2E] ${
              showFriction ? 'text-[#2962FF]' : 'text-[#9598A1]'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setOrderPanelOpen(false)}
            aria-label="Close Order Panel"
            className="p-1 rounded hover:bg-[#2E2E2E] text-[#9598A1] hover:text-[#DBDBDB]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="p-3 space-y-3">
        {!hasActivePrice && (
          <div className="rounded bg-[#F59E0B]/10 border border-[#F59E0B]/40 px-2.5 py-2 text-[11px] text-[#F59E0B]">
            No price data loaded for this instrument. Sync real data in Data Manager or enable Demo Mode first.
          </div>
        )}

        {/* Order Type Segmented Control */}
        <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#0F0F0F] rounded">
          {(['market', 'limit', 'stop'] as OrderType[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => {
                setOrderType(t);
                if (t !== 'market') setEntryPriceInput(currentPrice.toFixed(spec.decimals));
              }}
              className={`py-1 rounded text-[11px] font-medium capitalize transition-colors ${
                orderType === t ? 'bg-[#2962FF] text-white' : 'text-[#9598A1] hover:text-[#DBDBDB]'
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        {/* Side & Bid/Ask Buttons */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setSide('sell')}
            className={`p-2 rounded border text-left transition-colors ${
              side === 'sell'
                ? 'border-[#F23645] bg-[#F23645]/15'
                : 'border-[#2E2E2E] bg-[#0F0F0F] hover:border-[#F23645]/50'
            }`}
          >
            <div className="text-[10px] text-[#F23645] font-semibold">SELL (BID)</div>
            <div className="font-mono text-sm font-semibold text-[#DBDBDB] tabular-nums">
              {hasActivePrice ? formatPrice(bidPrice, activePane.symbol) : '—'}
            </div>
          </button>
          <button
            type="button"
            onClick={() => setSide('buy')}
            className={`p-2 rounded border text-left transition-colors ${
              side === 'buy'
                ? 'border-[#089981] bg-[#089981]/15'
                : 'border-[#2E2E2E] bg-[#0F0F0F] hover:border-[#089981]/50'
            }`}
          >
            <div className="text-[10px] text-[#089981] font-semibold">BUY (ASK)</div>
            <div className="font-mono text-sm font-semibold text-[#DBDBDB] tabular-nums">
              {hasActivePrice ? formatPrice(askPrice, activePane.symbol) : '—'}
            </div>
          </button>
        </div>

        {/* Limit / Stop Entry Price */}
        {orderType !== 'market' && (
          <label className="block">
            <span className="text-[11px] text-[#9598A1]">Trigger Entry Price</span>
            <input
              type="number"
              step={spec.tickSize}
              value={entryPriceInput}
              onChange={(e) => setEntryPriceInput(e.target.value)}
              className="mt-1 w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1.5 font-mono text-xs text-[#DBDBDB] tabular-nums"
            />
          </label>
        )}

        {/* Auto Position Size Calculator */}
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="text-[11px] text-[#9598A1]">Account ($)</span>
            <input
              type="number"
              min={100}
              step={500}
              value={startingBalance}
              onChange={(e) => setStartingBalance(Number(e.target.value))}
              className="mt-1 w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1 font-mono text-xs text-[#DBDBDB] tabular-nums"
            />
          </label>
          <div>
            <div className="flex items-center justify-between text-[11px] text-[#9598A1]">
              <span>Risk</span>
              <button
                type="button"
                onClick={() => setRiskMode(riskMode === 'percent' ? 'fixed' : 'percent')}
                className="text-[#60A5FA] hover:underline font-mono text-[10px]"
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
              className="mt-1 w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1 font-mono text-xs text-[#DBDBDB] tabular-nums"
            />
          </div>
        </div>

        {/* Stop Loss & Take Profit in Pips */}
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="text-[11px] text-[#F23645]">Stop Loss (pips)</span>
            <input
              type="number"
              min={0}
              step={1}
              value={slPips}
              onChange={(e) => setSlPips(Math.max(0, Number(e.target.value)))}
              className="mt-1 w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1 font-mono text-xs text-[#DBDBDB] tabular-nums"
            />
          </label>
          <label className="block">
            <span className="text-[11px] text-[#089981]">Take Profit (pips)</span>
            <input
              type="number"
              min={0}
              step={1}
              value={tpPips}
              onChange={(e) => setTpPips(Math.max(0, Number(e.target.value)))}
              className="mt-1 w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1 font-mono text-xs text-[#DBDBDB] tabular-nums"
            />
          </label>
        </div>

        {/* Computed Risk Summary */}
        <div className="bg-[#0F0F0F] border border-[#2E2E2E] rounded p-2 space-y-1 font-mono text-[11px] tabular-nums">
          <div className="flex justify-between">
            <span className="text-[#9598A1]">Auto Size</span>
            <span className="text-[#DBDBDB] font-semibold">{sizing.lots.toFixed(2)} lots</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#9598A1]">Risk Amount</span>
            <span className="text-[#F23645]">-${sizing.riskUsd.toFixed(2)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#9598A1]">Target R:R</span>
            <span className="text-[#089981]">1 : {rrRatio}</span>
          </div>
        </div>

        {/* Setup Tag */}
        <label className="block">
          <span className="text-[11px] text-[#9598A1]">Journal Setup Tag</span>
          <input
            type="text"
            value={tag}
            onChange={(e) => setTag(e.target.value)}
            placeholder="e.g. A+ Setup, OB Retest..."
            className="mt-1 w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1 text-xs text-[#DBDBDB]"
          />
        </label>

        {/* Pre-Trade Checklist */}
        <div className="border-t border-[#2E2E2E] pt-2 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1 text-[11px] font-semibold text-[#DBDBDB]">
              <CheckSquare className="w-3.5 h-3.5 text-[#2962FF]" />
              <span>Pre-Trade Checklist ({selectedChecklistIds.length}/{checklistItems.length})</span>
            </span>
            <button
              type="button"
              onClick={() => setEditingChecklist((v) => !v)}
              className="text-[10px] text-[#60A5FA] hover:underline"
            >
              {editingChecklist ? 'Done' : 'Edit'}
            </button>
          </div>
          <div className="space-y-1">
            {checklistItems.map((item) => {
              const checked = selectedChecklistIds.includes(item.id);
              return (
                <div key={item.id} className="flex items-center justify-between gap-1.5">
                  <label className="flex items-center gap-1.5 text-[11px] text-[#DBDBDB] cursor-pointer flex-1 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleChecklistSelection(item.id)}
                      className="accent-[#2962FF] shrink-0"
                    />
                    <span className={`truncate ${checked ? 'text-[#089981]' : 'text-[#DBDBDB]'}`}>
                      {item.label}
                    </span>
                  </label>
                  {editingChecklist && (
                    <button
                      type="button"
                      onClick={() =>
                        setChecklistItems(checklistItems.filter((c) => c.id !== item.id))
                      }
                      aria-label={`Remove ${item.label}`}
                      className="p-0.5 text-[#9598A1] hover:text-[#F23645]"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {editingChecklist && (
            <form onSubmit={handleAddChecklistItem} className="flex items-center gap-1 pt-1">
              <input
                type="text"
                value={newChecklistLabel}
                onChange={(e) => setNewChecklistLabel(e.target.value)}
                placeholder="Add rule..."
                className="flex-1 bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1 text-[11px] text-[#DBDBDB]"
              />
              <button
                type="submit"
                aria-label="Add checklist item"
                className="p-1 rounded bg-[#2962FF] text-white hover:bg-[#1E53E5]"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </form>
          )}
        </div>

        {/* Friction Settings Collapsible */}
        {showFriction && (
          <div className="border-t border-[#2E2E2E] pt-2 space-y-2">
            <div className="text-[11px] font-semibold text-[#9598A1]">
              Market Friction ({isBlindHidden ? 'Hidden' : spec.ticker})
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              <label className="block">
                <span className="text-[10px] text-[#9598A1]">Spread (p)</span>
                <input
                  type="number"
                  step={0.1}
                  min={0}
                  value={friction.spreadPips}
                  onChange={(e) =>
                    updateFriction(activePane.symbol, { spreadPips: Math.max(0, Number(e.target.value)) })
                  }
                  className="mt-0.5 w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded px-1.5 py-1 font-mono text-[11px]"
                />
              </label>
              <label className="block">
                <span className="text-[10px] text-[#9598A1]">Comm $/L RT</span>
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
                  className="mt-0.5 w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded px-1.5 py-1 font-mono text-[11px]"
                />
              </label>
              <label className="block">
                <span className="text-[10px] text-[#9598A1]">Slip (p)</span>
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
                  className="mt-0.5 w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded px-1.5 py-1 font-mono text-[11px]"
                />
              </label>
            </div>
          </div>
        )}

        {/* Submit CTA */}
        <button
          type="button"
          data-testid="order-submit-btn"
          disabled={!hasActivePrice}
          onClick={() => handleSubmit(side)}
          className={`w-full py-2 rounded font-semibold text-white text-xs transition-colors disabled:opacity-40 ${
            side === 'buy'
              ? 'bg-[#089981] hover:bg-[#22958A]'
              : 'bg-[#F23645] hover:bg-[#DC4340]'
          }`}
        >
          {side === 'buy' ? 'Buy' : 'Sell'} {sizing.lots.toFixed(2)}{' '}
          {isBlindHidden ? 'HIDDEN' : spec.ticker} {orderType.toUpperCase()}
        </button>

        {positions.length > 0 && (
          <button
            type="button"
            onClick={() =>
              requestConfirm({
                title: 'Flatten All Positions?',
                message: `Close all ${positions.length} open position(s) at the current price and cancel pending orders?`,
                confirmLabel: 'Flatten All',
                danger: true,
                onConfirm: () => flattenAllPositions(),
              })
            }
            className="w-full py-1.5 rounded border border-[#F23645]/50 text-[#F23645] hover:bg-[#F23645]/15 text-[11px] font-medium"
          >
            Flatten All ({positions.length})
          </button>
        )}
      </div>
    </div>
  );
};
