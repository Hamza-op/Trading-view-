import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Minus,
  Plus,
  Sliders,
  Trash2,
  X,
} from 'lucide-react';
import { OrderSide, OrderType } from '../data/types';
import {
  INSTRUMENTS,
  calculatePositionSize,
  formatPrice,
  pipsToPrice,
  priceToPips,
  splitTradingViewPrice,
} from '../data/instruments';
import { useTradingStore } from '../store/useTradingStore';
import { SymbolBadge } from './SymbolBadge';

interface OrderPanelProps {
  onCaptureScreenshot?: () => string | null;
}

const LOT_PRESETS = [0.01, 0.05, 0.1, 0.25, 0.5, 1];
const RISK_PCT_PRESETS = [0.25, 0.5, 1, 2];
const RISK_USD_PRESETS = [50, 100, 250, 500];
const RR_PRESETS = [1, 2, 3, 5];

export const OrderPanel: React.FC<OrderPanelProps> = ({ onCaptureScreenshot }) => {
  const open = useTradingStore((s) => s.orderPanelOpen);
  const orderDraft = useTradingStore((s) => s.orderDraft);
  const panes = useTradingStore((s) => s.panes);
  const activePaneId = useTradingStore((s) => s.activePaneId);
  const balance = useTradingStore((s) => s.balance);
  const startingBalance = useTradingStore((s) => s.startingBalance);
  const frictions = useTradingStore((s) => s.frictions);
  const replayActive = useTradingStore((s) => s.replayActive);
  const blindMode = useTradingStore((s) => s.blindMode);
  const blindRevealed = useTradingStore((s) => s.blindRevealed);
  const activePrices = useTradingStore((s) => s.activePrices);
  const liveTicks = useTradingStore((s) => s.liveTicks);
  const positions = useTradingStore((s) => s.positions);
  const quickOrderLotsBySymbol = useTradingStore((s) => s.quickOrderLotsBySymbol);
  const orderPanelPrefs = useTradingStore((s) => s.orderPanelPrefs);
  const checklistItems = useTradingStore((s) => s.checklistItems);
  const selectedChecklistIds = useTradingStore((s) => s.selectedChecklistIds);

  const setOrderPanelOpen = useTradingStore((s) => s.setOrderPanelOpen);
  const placeOrder = useTradingStore((s) => s.placeOrder);
  const setQuickOrderLots = useTradingStore((s) => s.setQuickOrderLots);
  const updateOrderPanelPrefs = useTradingStore((s) => s.updateOrderPanelPrefs);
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
  const liveTick = liveTicks[activePane.symbol];
  const hasActivePrice = activeQuote != null && Number.isFinite(activeQuote.price) && activeQuote.price > 0;
  const currentPrice = hasActivePrice ? activeQuote.price : spec.basePrice;

  const halfSpread = pipsToPrice(friction.spreadPips / 2, activePane.symbol);
  const hasLiveBbo =
    !replayActive && liveTick?.bid != null && liveTick?.ask != null && liveTick.ask >= liveTick.bid;
  const bidPrice = hasLiveBbo ? liveTick!.bid! : currentPrice - halfSpread;
  const askPrice = hasLiveBbo ? liveTick!.ask! : currentPrice + halfSpread;
  const spreadPipsLabel = hasLiveBbo
    ? ((liveTick!.ask! - liveTick!.bid!) / spec.pipSize).toFixed(1)
    : friction.spreadPips.toFixed(1);

  const [orderType, setOrderType] = useState<OrderType>('market');
  const [side, setSide] = useState<OrderSide>('buy');
  const { sizeMode, riskValue, tpEnabled, slEnabled, tpPips, slPips, tag } = orderPanelPrefs;
  const setSizeMode = (v: 'lots' | 'risk_pct' | 'risk_usd') => updateOrderPanelPrefs({ sizeMode: v });
  const setRiskValue = (v: number) => updateOrderPanelPrefs({ riskValue: v });
  const setTpEnabled = (v: boolean) => updateOrderPanelPrefs({ tpEnabled: v });
  const setSlEnabled = (v: boolean) => updateOrderPanelPrefs({ slEnabled: v });
  const setTpPips = (v: number) => updateOrderPanelPrefs({ tpPips: v });
  const setSlPips = (v: number) => updateOrderPanelPrefs({ slPips: v });
  const setTag = (v: string) => updateOrderPanelPrefs({ tag: v });

  const [tpPriceDraft, setTpPriceDraft] = useState<string | null>(null);
  const [slPriceDraft, setSlPriceDraft] = useState<string | null>(null);
  const [entryPriceInput, setEntryPriceInput] = useState<string>('');
  const [showExtras, setShowExtras] = useState(false);
  const [showFriction, setShowFriction] = useState(false);
  const [editingChecklist, setEditingChecklist] = useState(false);
  const [newChecklistLabel, setNewChecklistLabel] = useState('');

  const manualLots = quickOrderLotsBySymbol[activePane.symbol] ?? 0.1;

  // Apply external draft when triggered from chart right-click or price-axis '+' menu
  useEffect(() => {
    if (!orderDraft || orderDraft.symbol !== activePane.symbol) return;
    setSide(orderDraft.side);
    setOrderType(orderDraft.type);
    if (orderDraft.entryPrice != null && Number.isFinite(orderDraft.entryPrice)) {
      setEntryPriceInput(orderDraft.entryPrice.toFixed(spec.decimals));
    }
    if (orderDraft.lots != null && orderDraft.lots > 0) {
      setSizeMode('lots');
      setQuickOrderLots(activePane.symbol, orderDraft.lots);
    }
  }, [orderDraft, activePane.symbol, spec.decimals, setQuickOrderLots]);

  // Keep limit/stop entry default aligned when switching symbols
  useEffect(() => {
    setEntryPriceInput(currentPrice.toFixed(spec.decimals));
    setTpPriceDraft(null);
    setSlPriceDraft(null);
  }, [activePane.symbol, spec.decimals]);

  const effectiveEntry =
    orderType === 'market'
      ? side === 'buy'
        ? askPrice
        : bidPrice
      : Number(entryPriceInput) || currentPrice;

  const stopLossPrice =
    slEnabled && slPips > 0
      ? Number(
          (
            effectiveEntry + (side === 'buy' ? -1 : 1) * pipsToPrice(slPips, activePane.symbol)
          ).toFixed(spec.decimals)
        )
      : null;

  const takeProfitPrice =
    tpEnabled && tpPips > 0
      ? Number(
          (
            effectiveEntry + (side === 'buy' ? 1 : -1) * pipsToPrice(tpPips, activePane.symbol)
          ).toFixed(spec.decimals)
        )
      : null;

  const pipValuePerLotUsd = useMemo(() => {
    return calculatePositionSize({
      symbol: activePane.symbol,
      accountBalance: balance,
      riskMode: 'percent',
      riskValue: 1,
      entryPrice: effectiveEntry,
      stopLossPrice: effectiveEntry + pipsToPrice(10, activePane.symbol),
    }).pipValuePerLotUsd;
  }, [activePane.symbol, balance, effectiveEntry]);

  const effectiveLots = useMemo(() => {
    if (sizeMode === 'lots') return Math.max(spec.minLot, manualLots);
    if (stopLossPrice == null) return Math.max(spec.minLot, manualLots);
    return calculatePositionSize({
      symbol: activePane.symbol,
      accountBalance: balance,
      riskMode: sizeMode === 'risk_pct' ? 'percent' : 'fixed',
      riskValue,
      entryPrice: effectiveEntry,
      stopLossPrice,
    }).lots;
  }, [sizeMode, manualLots, spec.minLot, stopLossPrice, activePane.symbol, balance, riskValue, effectiveEntry]);

  const slUsd = slEnabled && slPips > 0 ? slPips * pipValuePerLotUsd * effectiveLots : 0;
  const tpUsd = tpEnabled && tpPips > 0 ? tpPips * pipValuePerLotUsd * effectiveLots : 0;
  const slPct = balance > 0 ? (slUsd / balance) * 100 : 0;
  const tpPct = balance > 0 ? (tpUsd / balance) * 100 : 0;
  const rrRatio = slEnabled && tpEnabled && slPips > 0 && tpPips > 0 ? (tpPips / slPips).toFixed(2) : '—';
  const estCommission = effectiveLots * friction.commissionPerLot;

  if (!open) return null;

  const bidParts = splitTradingViewPrice(bidPrice, activePane.symbol);
  const askParts = splitTradingViewPrice(askPrice, activePane.symbol);

  const handleSlPriceChange = (raw: string) => {
    setSlPriceDraft(raw);
    const trimmed = raw.trim();
    if (!trimmed) return;
    const px = Number(trimmed);
    if (!Number.isFinite(px) || px <= 0) return;
    const dist = side === 'buy' ? effectiveEntry - px : px - effectiveEntry;
    if (dist < 0) return;
    const nextPips = Math.max(0, Number(priceToPips(dist, activePane.symbol).toFixed(1)));
    setSlPips(nextPips);
  };

  const handleTpPriceChange = (raw: string) => {
    setTpPriceDraft(raw);
    const trimmed = raw.trim();
    if (!trimmed) return;
    const px = Number(trimmed);
    if (!Number.isFinite(px) || px <= 0) return;
    const dist = side === 'buy' ? px - effectiveEntry : effectiveEntry - px;
    if (dist < 0) return;
    const nextPips = Math.max(0, Number(priceToPips(dist, activePane.symbol).toFixed(1)));
    setTpPips(nextPips);
  };

  const applyRrPreset = (ratio: number) => {
    const baseSl = slPips > 0 ? slPips : 20;
    updateOrderPanelPrefs({
      slEnabled: true,
      tpEnabled: true,
      slPips: baseSl,
      tpPips: Number((baseSl * ratio).toFixed(1)),
    });
    setTpPriceDraft(null);
  };

  const handleSubmit = (execSide: OrderSide) => {
    if (!hasActivePrice) return;
    const execEntry =
      orderType === 'market' ? currentPrice : Number(entryPriceInput) || currentPrice;
    const sl =
      slEnabled && slPips > 0
        ? Number(
            (
              execEntry + (execSide === 'buy' ? -1 : 1) * pipsToPrice(slPips, activePane.symbol)
            ).toFixed(spec.decimals)
          )
        : null;
    const tp =
      tpEnabled && tpPips > 0
        ? Number(
            (
              execEntry + (execSide === 'buy' ? 1 : -1) * pipsToPrice(tpPips, activePane.symbol)
            ).toFixed(spec.decimals)
          )
        : null;

    const shot = onCaptureScreenshot?.() ?? undefined;
    placeOrder({
      symbol: activePane.symbol,
      side: execSide,
      type: orderType,
      entryPrice: execEntry,
      stopLoss: sl,
      takeProfit: tp,
      lots: effectiveLots,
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

  return (
    <>
      <div
        onClick={() => setOrderPanelOpen(false)}
        className="md:hidden fixed inset-0 bg-black/50 z-[28]"
      />
      <aside
        data-testid="order-panel"
        aria-label="Order Panel"
        className="fixed md:static right-0 top-[44px] md:top-auto bottom-0 md:bottom-auto z-30 md:z-20 w-[min(320px,92vw)] md:w-[292px] lg:w-[304px] shrink-0 overflow-y-auto bg-[#0F0F0F] border-l border-[#2E2E2E] md:border-l-0 shadow-2xl md:shadow-none text-xs select-none flex flex-col pb-[env(safe-area-inset-bottom)]"
      >
      {/* TradingView Order Panel Header */}
      <div className="h-[38px] flex items-center justify-between px-3 border-b border-[#2E2E2E] bg-[#0F0F0F] sticky top-0 z-10 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {!isBlindHidden && <SymbolBadge symbol={activePane.symbol} size="xs" />}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-[13px] text-[#F2F2F2] truncate">
                {isBlindHidden ? 'HIDDEN' : spec.ticker.replace('/', '')}
              </span>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#2962FF]/15 text-[#60A5FA] font-medium">
                Paper
              </span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => setShowFriction(!showFriction)}
            title="Spread, Commission & Slippage Settings"
            aria-label="Friction Settings"
            className={`w-7 h-7 rounded flex items-center justify-center hover:bg-[#2E2E2E] transition-colors ${
              showFriction ? 'text-[#2962FF]' : 'text-[#9598A1] hover:text-[#F2F2F2]'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setOrderPanelOpen(false)}
            aria-label="Close Order Panel"
            className="w-7 h-7 rounded flex items-center justify-center hover:bg-[#2E2E2E] text-[#9598A1] hover:text-[#F2F2F2] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="p-3 space-y-3">
        {!hasActivePrice && (
          <div className="rounded bg-[#F59E0B]/10 border border-[#F59E0B]/40 px-2.5 py-2 text-[11px] text-[#F59E0B]">
            No price data loaded for this instrument yet.
          </div>
        )}

        {/* TradingView Signature Sell (Red) / Spread / Buy (Blue) Toggle */}
        <div className="relative grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setSide('sell')}
            className={`relative px-2.5 py-2 rounded border text-left transition-all ${
              side === 'sell'
                ? 'border-[#F23645] bg-[#F23645]/15 shadow-[inset_0_0_0_1px_rgba(242,54,69,0.2)]'
                : 'border-[#2E2E2E] bg-[#131722] hover:border-[#F23645]/60'
            }`}
          >
            <div className="text-[11px] font-medium text-[#F23645] leading-none mb-1">Sell</div>
            <div className="tabular-nums text-[#F2F2F2] leading-none flex items-baseline">
              {hasActivePrice ? (
                <>
                  <span className="text-[12px] text-[#DBDBDB]">{bidParts.prefix}</span>
                  <span className="text-[16px] font-semibold">{bidParts.big}</span>
                  {bidParts.sup && <span className="text-[10px] -translate-y-1 ml-px">{bidParts.sup}</span>}
                </>
              ) : (
                <span className="text-[14px]">—</span>
              )}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setSide('buy')}
            className={`relative px-2.5 py-2 rounded border text-right transition-all ${
              side === 'buy'
                ? 'border-[#2962FF] bg-[#2962FF]/15 shadow-[inset_0_0_0_1px_rgba(41,98,255,0.2)]'
                : 'border-[#2E2E2E] bg-[#131722] hover:border-[#2962FF]/60'
            }`}
          >
            <div className="text-[11px] font-medium text-[#2962FF] leading-none mb-1">Buy</div>
            <div className="tabular-nums text-[#F2F2F2] leading-none flex items-baseline justify-end">
              {hasActivePrice ? (
                <>
                  <span className="text-[12px] text-[#DBDBDB]">{askParts.prefix}</span>
                  <span className="text-[16px] font-semibold">{askParts.big}</span>
                  {askParts.sup && <span className="text-[10px] -translate-y-1 ml-px">{askParts.sup}</span>}
                </>
              ) : (
                <span className="text-[14px]">—</span>
              )}
            </div>
          </button>

          {/* Centered Spread Pill */}
          <span
            title="Live spread (pips)"
            className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded bg-[#1E1E1E] border border-[#2E2E2E] text-[10px] tabular-nums text-[#9598A1] shadow"
          >
            {spreadPipsLabel}
          </span>
        </div>

        {/* TradingView Underline Order Type Tabs */}
        <div className="grid grid-cols-3 border-b border-[#2E2E2E]">
          {(['market', 'limit', 'stop'] as OrderType[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => {
                setOrderType(t);
                if (t !== 'market') {
                  const defaultOffset = pipsToPrice(t === 'limit' ? 10 : 10, activePane.symbol);
                  const suggested =
                    t === 'limit'
                      ? side === 'buy'
                        ? currentPrice - defaultOffset
                        : currentPrice + defaultOffset
                      : side === 'buy'
                        ? currentPrice + defaultOffset
                        : currentPrice - defaultOffset;
                  setEntryPriceInput(suggested.toFixed(spec.decimals));
                }
              }}
              className={`relative pb-2 pt-0.5 text-[12.5px] font-medium capitalize transition-colors ${
                orderType === t ? 'text-[#F2F2F2]' : 'text-[#9598A1] hover:text-[#DBDBDB]'
              }`}
            >
              {t}
              {orderType === t && (
                <span className="absolute bottom-0 left-2 right-2 h-[2px] bg-[#2962FF] rounded-t" />
              )}
            </button>
          ))}
        </div>

        {/* Price Field (for Limit & Stop) */}
        {orderType !== 'market' && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-[#9598A1]">
              <span>{orderType === 'limit' ? 'Limit Price' : 'Stop Price'}</span>
              <button
                type="button"
                onClick={() =>
                  setEntryPriceInput((side === 'buy' ? askPrice : bidPrice).toFixed(spec.decimals))
                }
                className="text-[10px] text-[#60A5FA] hover:underline"
              >
                Use {side === 'buy' ? 'Ask' : 'Bid'}
              </button>
            </div>
            <div className="flex items-center bg-[#0F0F0F] border border-[#2E2E2E] focus-within:border-[#2962FF] rounded overflow-hidden">
              <button
                type="button"
                onClick={() =>
                  setEntryPriceInput(
                    Math.max(spec.tickSize, (Number(entryPriceInput) || currentPrice) - spec.pipSize).toFixed(
                      spec.decimals
                    )
                  )
                }
                aria-label="Decrease price"
                className="px-2 py-1.5 text-[#9598A1] hover:text-[#F2F2F2] hover:bg-[#2E2E2E]"
              >
                <Minus className="w-3 h-3" />
              </button>
              <input
                type="number"
                step={spec.tickSize}
                value={entryPriceInput}
                onChange={(e) => setEntryPriceInput(e.target.value)}
                className="w-full bg-transparent px-1 py-1.5 text-center text-[12.5px] tabular-nums text-[#F2F2F2] focus:outline-none"
              />
              <button
                type="button"
                onClick={() =>
                  setEntryPriceInput(
                    ((Number(entryPriceInput) || currentPrice) + spec.pipSize).toFixed(spec.decimals)
                  )
                }
                aria-label="Increase price"
                className="px-2 py-1.5 text-[#9598A1] hover:text-[#F2F2F2] hover:bg-[#2E2E2E]"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}

        {/* Units / Lots / Risk Sizing */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-[#9598A1]">Quantity</span>
            <div className="flex items-center bg-[#0F0F0F] border border-[#2E2E2E] rounded p-0.5 text-[10px]">
              {(
                [
                  ['lots', 'Lots'],
                  ['risk_pct', 'Risk %'],
                  ['risk_usd', 'Risk $'],
                ] as const
              ).map(([m, lbl]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setSizeMode(m)}
                  className={`px-1.5 py-0.5 rounded transition-colors ${
                    sizeMode === m
                      ? 'bg-[#2962FF] text-white font-medium'
                      : 'text-[#9598A1] hover:text-[#DBDBDB]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          {sizeMode === 'lots' ? (
            <>
              <div className="flex items-center bg-[#0F0F0F] border border-[#2E2E2E] focus-within:border-[#2962FF] rounded overflow-hidden">
                <button
                  type="button"
                  onClick={() => setQuickOrderLots(activePane.symbol, manualLots - spec.lotStep * 5)}
                  aria-label="Decrease lots"
                  className="px-2 py-1.5 text-[#9598A1] hover:text-[#F2F2F2] hover:bg-[#2E2E2E]"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <input
                  type="number"
                  min={spec.minLot}
                  step={spec.lotStep}
                  value={manualLots}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v > 0) setQuickOrderLots(activePane.symbol, v);
                  }}
                  className="w-full bg-transparent px-1 py-1.5 text-center text-[12.5px] tabular-nums text-[#F2F2F2] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setQuickOrderLots(activePane.symbol, manualLots + spec.lotStep * 5)}
                  aria-label="Increase lots"
                  className="px-2 py-1.5 text-[#9598A1] hover:text-[#F2F2F2] hover:bg-[#2E2E2E]"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
              <div className="grid grid-cols-6 gap-1">
                {LOT_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setQuickOrderLots(activePane.symbol, preset)}
                    className={`py-0.5 rounded text-[10.5px] tabular-nums transition-colors ${
                      Math.abs(manualLots - preset) < 0.001
                        ? 'bg-[#2962FF]/25 text-[#60A5FA] border border-[#2962FF]/50'
                        : 'bg-[#0F0F0F] text-[#9598A1] hover:text-[#DBDBDB] border border-[#2E2E2E]'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="space-y-1.5">
              <div className="grid grid-cols-2 gap-1.5">
                <div className="bg-[#0F0F0F] border border-[#2E2E2E] focus-within:border-[#2962FF] rounded px-2 py-1">
                  <div className="text-[10px] text-[#9598A1]">
                    {sizeMode === 'risk_pct' ? 'Risk % Balance' : 'Risk Amount ($)'}
                  </div>
                  <input
                    type="number"
                    min={0.1}
                    step={sizeMode === 'risk_pct' ? 0.25 : 25}
                    value={riskValue}
                    onChange={(e) => setRiskValue(Math.max(0.01, Number(e.target.value)))}
                    className="w-full bg-transparent text-[12.5px] tabular-nums text-[#F2F2F2] focus:outline-none"
                  />
                </div>
                <div className="bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1 flex flex-col justify-center">
                  <div className="text-[10px] text-[#9598A1]">Auto Lots</div>
                  <div className="text-[12.5px] font-semibold tabular-nums text-[#F2F2F2]">
                    {effectiveLots.toFixed(2)}
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-4 gap-1">
                {(sizeMode === 'risk_pct' ? RISK_PCT_PRESETS : RISK_USD_PRESETS).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setRiskValue(preset)}
                    className={`py-0.5 rounded text-[10.5px] tabular-nums transition-colors ${
                      Math.abs(riskValue - preset) < 0.001
                        ? 'bg-[#2962FF]/25 text-[#60A5FA] border border-[#2962FF]/50'
                        : 'bg-[#0F0F0F] text-[#9598A1] hover:text-[#DBDBDB] border border-[#2E2E2E]'
                    }`}
                  >
                    {sizeMode === 'risk_pct' ? `${preset}%` : `$${preset}`}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* TradingView Exit Brackets (Independent Take Profit & Stop Loss) */}
        <div className="space-y-2 border-t border-[#2E2E2E] pt-2.5">
          {/* Take Profit */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={tpEnabled}
                  onChange={(e) => setTpEnabled(e.target.checked)}
                  className="accent-[#089981] w-3.5 h-3.5 rounded"
                />
                <span className="text-[12px] font-medium text-[#DBDBDB]">Take Profit</span>
              </label>
              {tpEnabled && tpPips > 0 && (
                <span className="text-[11px] tabular-nums text-[#089981] font-medium">
                  +${tpUsd.toFixed(2)} (+{tpPct.toFixed(2)}%)
                </span>
              )}
            </div>
            {tpEnabled && (
              <div className="space-y-1.5">
                <div className="grid grid-cols-2 gap-1.5">
                  <label className="block bg-[#0F0F0F] border border-[#2E2E2E] focus-within:border-[#089981] rounded px-2 py-1">
                    <span className="text-[9.5px] text-[#9598A1] block">Price</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={
                        tpPriceDraft !== null
                          ? tpPriceDraft
                          : takeProfitPrice != null
                          ? takeProfitPrice.toFixed(spec.decimals)
                          : ''
                      }
                      onFocus={() =>
                        setTpPriceDraft(
                          takeProfitPrice != null ? takeProfitPrice.toFixed(spec.decimals) : ''
                        )
                      }
                      onChange={(e) => handleTpPriceChange(e.target.value)}
                      onBlur={() => setTpPriceDraft(null)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                      }}
                      className="w-full bg-transparent text-[12px] tabular-nums text-[#DBDBDB] focus:outline-none"
                    />
                  </label>
                  <label className="block bg-[#0F0F0F] border border-[#2E2E2E] focus-within:border-[#089981] rounded px-2 py-1">
                    <span className="text-[9.5px] text-[#9598A1] block">Pips</span>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={tpPips}
                      onChange={(e) => {
                        setTpPriceDraft(null);
                        setTpPips(Math.max(0, Number(e.target.value)));
                      }}
                      className="w-full bg-transparent text-[12px] tabular-nums text-[#DBDBDB] focus:outline-none"
                    />
                  </label>
                </div>
                <div className="flex items-center gap-1">
                  <span className="text-[10px] text-[#787B86] mr-0.5">R:R</span>
                  {RR_PRESETS.map((r) => {
                    const active =
                      slEnabled && slPips > 0 && Math.abs(tpPips / slPips - r) < 0.05;
                    return (
                      <button
                        key={r}
                        type="button"
                        onClick={() => applyRrPreset(r)}
                        className={`flex-1 py-0.5 rounded text-[10px] tabular-nums transition-colors ${
                          active
                            ? 'bg-[#089981]/20 text-[#089981] border border-[#089981]/50 font-medium'
                            : 'bg-[#0F0F0F] text-[#9598A1] hover:text-[#DBDBDB] border border-[#2E2E2E]'
                        }`}
                      >
                        1:{r}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Stop Loss */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={slEnabled}
                  onChange={(e) => setSlEnabled(e.target.checked)}
                  className="accent-[#F23645] w-3.5 h-3.5 rounded"
                />
                <span className="text-[12px] font-medium text-[#DBDBDB]">Stop Loss</span>
              </label>
              {slEnabled && slPips > 0 && (
                <span className="text-[11px] tabular-nums text-[#F23645] font-medium">
                  -${slUsd.toFixed(2)} (-{slPct.toFixed(2)}%)
                </span>
              )}
            </div>
            {slEnabled && (
              <div className="grid grid-cols-2 gap-1.5">
                <label className="block bg-[#0F0F0F] border border-[#2E2E2E] focus-within:border-[#F23645] rounded px-2 py-1">
                  <span className="text-[9.5px] text-[#9598A1] block">Price</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={
                      slPriceDraft !== null
                        ? slPriceDraft
                        : stopLossPrice != null
                        ? stopLossPrice.toFixed(spec.decimals)
                        : ''
                    }
                    onFocus={() =>
                      setSlPriceDraft(
                        stopLossPrice != null ? stopLossPrice.toFixed(spec.decimals) : ''
                      )
                    }
                    onChange={(e) => handleSlPriceChange(e.target.value)}
                    onBlur={() => setSlPriceDraft(null)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    }}
                    className="w-full bg-transparent text-[12px] tabular-nums text-[#DBDBDB] focus:outline-none"
                  />
                </label>
                <label className="block bg-[#0F0F0F] border border-[#2E2E2E] focus-within:border-[#F23645] rounded px-2 py-1">
                  <span className="text-[9.5px] text-[#9598A1] block">Pips</span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={slPips}
                    onChange={(e) => {
                      setSlPriceDraft(null);
                      setSlPips(Math.max(0, Number(e.target.value)));
                    }}
                    className="w-full bg-transparent text-[12px] tabular-nums text-[#DBDBDB] focus:outline-none"
                  />
                </label>
              </div>
            )}
          </div>
        </div>

        {/* Primary TradingView Execution CTA */}
        <button
          type="button"
          data-testid="order-submit-btn"
          disabled={!hasActivePrice}
          onClick={() => handleSubmit(side)}
          className={`w-full py-2.5 px-3 rounded-md font-semibold text-white text-[13px] transition-colors disabled:opacity-40 shadow-sm ${
            side === 'buy'
              ? 'bg-[#2962FF] hover:bg-[#1E53E5]'
              : 'bg-[#F23645] hover:bg-[#DC303E]'
          }`}
        >
          {side === 'buy' ? 'Buy' : 'Sell'} {effectiveLots.toFixed(2)}{' '}
          {isBlindHidden ? 'HIDDEN' : spec.ticker.replace('/', '')}{' '}
          {orderType === 'market' ? 'MKT' : `${orderType.toUpperCase()} @ ${formatPrice(effectiveEntry, activePane.symbol)}`}
        </button>

        {/* Order Info Strip */}
        <div className="bg-[#0F0F0F] border border-[#2E2E2E] rounded p-2 space-y-1 text-[11px] tabular-nums">
          <div className="flex justify-between">
            <span className="text-[#9598A1]">Risk / Reward</span>
            <span className="text-[#DBDBDB] font-medium">1 : {rrRatio}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#9598A1]">Pip Value</span>
            <span className="text-[#DBDBDB]">${(pipValuePerLotUsd * effectiveLots).toFixed(2)} / pip</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#9598A1]">Est. Commission</span>
            <span className="text-[#DBDBDB]">${estCommission.toFixed(2)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#9598A1]">Account Balance</span>
            <span className="text-[#DBDBDB]">${balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </div>
        </div>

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
            className="w-full py-1.5 rounded border border-[#F23645]/40 text-[#F23645] hover:bg-[#F23645]/15 text-[11px] font-medium transition-colors"
          >
            Close All Positions ({positions.length})
          </button>
        )}

        {/* Collapsible Journal Tag & Pre-Trade Checklist */}
        <div className="border-t border-[#2E2E2E] pt-2">
          <button
            type="button"
            onClick={() => setShowExtras((v) => !v)}
            className="w-full flex items-center justify-between text-[11px] font-medium text-[#9598A1] hover:text-[#DBDBDB]"
          >
            <span className="flex items-center gap-1.5">
              <CheckSquare className="w-3.5 h-3.5 text-[#2962FF]" />
              <span>
                Setup Tag &amp; Checklist ({selectedChecklistIds.length}/{checklistItems.length})
              </span>
            </span>
            {showExtras ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          </button>

          {showExtras && (
            <div className="mt-2 space-y-2.5">
              <label className="block">
                <span className="text-[10.5px] text-[#9598A1]">Journal Setup Tag</span>
                <input
                  type="text"
                  value={tag}
                  onChange={(e) => setTag(e.target.value)}
                  placeholder="e.g. A+ Setup, OB Retest..."
                  className="mt-1 w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1 text-xs text-[#DBDBDB]"
                />
              </label>

              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] text-[#9598A1]">Pre-Trade Rules</span>
                  <button
                    type="button"
                    onClick={() => setEditingChecklist((v) => !v)}
                    className="text-[10px] text-[#60A5FA] hover:underline"
                  >
                    {editingChecklist ? 'Done' : 'Edit'}
                  </button>
                </div>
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
            </div>
          )}
        </div>

        {/* Friction & Account Balance Settings */}
        {showFriction && (
          <div className="border-t border-[#2E2E2E] pt-2.5 space-y-2">
            <div className="text-[11px] font-semibold text-[#9598A1]">
              Paper Broker Settings ({isBlindHidden ? 'Hidden' : spec.ticker})
            </div>
            <label className="block">
              <span className="text-[10px] text-[#9598A1]">Starting Account Balance ($)</span>
              <input
                type="number"
                min={100}
                step={500}
                value={startingBalance}
                onChange={(e) => setStartingBalance(Number(e.target.value))}
                className="mt-0.5 w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded px-2 py-1 text-[11px] tabular-nums text-[#DBDBDB]"
              />
            </label>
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
                  className="mt-0.5 w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded px-1.5 py-1 text-[11px] tabular-nums"
                />
              </label>
              <label className="block">
                <span className="text-[10px] text-[#9598A1]">Comm $/L</span>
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
                  className="mt-0.5 w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded px-1.5 py-1 text-[11px] tabular-nums"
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
                  className="mt-0.5 w-full bg-[#0F0F0F] border border-[#2E2E2E] rounded px-1.5 py-1 text-[11px] tabular-nums"
                />
              </label>
            </div>
          </div>
        )}
      </div>
    </aside>
    </>
  );
};
