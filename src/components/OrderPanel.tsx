import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Minus,
  Plus,
  Settings,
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
import {
  ExnessBracketUnit,
  computeExnessBracket,
  computeOrderMarginUsd,
  detectPendingOrderType,
  formatOrderVolumeUnits,
} from '../backtest/exnessOrderMath';
import { useTradingStore } from '../store/useTradingStore';
import { SymbolBadge } from './SymbolBadge';

interface OrderPanelProps {
  onCaptureScreenshot?: () => string | null;
}

const LOT_PRESETS = [0.01, 0.05, 0.1, 0.25, 0.5, 1];
const RISK_PCT_PRESETS = [0.25, 0.5, 1, 2];
const RISK_USD_PRESETS = [50, 100, 250, 500];
const RR_PRESETS = [1, 2, 3, 5];
const LEVERAGE_OPTIONS = [100, 200, 500, 1000, 2000];
const BRACKET_UNITS: Array<{ id: ExnessBracketUnit; label: string }> = [
  { id: 'price', label: 'Price' },
  { id: 'pips', label: 'Pips' },
  { id: 'usd', label: 'USD' },
  { id: 'pct', label: '%' },
];

export const OrderPanel: React.FC<OrderPanelProps> = ({ onCaptureScreenshot }) => {
  const open = useTradingStore((s) => s.orderPanelOpen);
  const orderDraft = useTradingStore((s) => s.orderDraft);
  const panes = useTradingStore((s) => s.panes);
  const activePaneId = useTradingStore((s) => s.activePaneId);
  const activeSymbol = useTradingStore((s) => (s.panes.find((p) => p.id === s.activePaneId) ?? s.panes[0])?.symbol);
  const activeQuote = useTradingStore((s) => (activeSymbol ? s.activePrices[activeSymbol] : undefined));
  const liveTick = useTradingStore((s) => (activeSymbol ? s.liveTicks[activeSymbol] : undefined));
  const balance = useTradingStore((s) => s.balance);
  const startingBalance = useTradingStore((s) => s.startingBalance);
  const frictions = useTradingStore((s) => s.frictions);
  const replayActive = useTradingStore((s) => s.replayActive);
  const blindMode = useTradingStore((s) => s.blindMode);
  const blindRevealed = useTradingStore((s) => s.blindRevealed);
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
  const openChartSettingsTab = useTradingStore((s) => s.openChartSettingsTab);

  const activePane = panes.find((p) => p.id === activePaneId) ?? panes[0];
  const spec = activePane ? INSTRUMENTS[activePane.symbol] : undefined;
  const friction = activePane ? frictions[activePane.symbol] : undefined;
  const isBlindHidden = replayActive && blindMode && !blindRevealed;

  const hasActivePrice =
    activeQuote != null && Number.isFinite(activeQuote.price) && activeQuote.price > 0;
  const currentPrice = hasActivePrice ? activeQuote.price : spec?.basePrice ?? 1;

  const halfSpread = activePane && friction ? pipsToPrice(friction.spreadPips / 2, activePane.symbol) : 0;
  const hasLiveBbo =
    !replayActive &&
    liveTick?.bid != null &&
    liveTick?.ask != null &&
    Number.isFinite(liveTick.bid) &&
    Number.isFinite(liveTick.ask) &&
    liveTick.ask >= liveTick.bid;
  const bidPrice = hasLiveBbo ? liveTick!.bid! : currentPrice - halfSpread;
  const askPrice = hasLiveBbo ? liveTick!.ask! : currentPrice + halfSpread;
  const spreadPipsLabel = spec
    ? hasLiveBbo
      ? ((liveTick!.ask! - liveTick!.bid!) / spec.pipSize).toFixed(1)
      : (friction?.spreadPips ?? 0).toFixed(1)
    : '0.0';

  // Exness 2-tab mode: Market vs Pending (auto-detects Buy/Sell Limit vs Buy/Sell Stop!)
  const [execMode, setExecMode] = useState<'market' | 'pending'>('market');
  const [side, setSide] = useState<OrderSide>('buy');
  const leverage = orderPanelPrefs.leverage ?? 500;
  const setLeverage = (v: number) => updateOrderPanelPrefs({ leverage: v });

  const { sizeMode, riskValue, tpEnabled, slEnabled, tpPips, slPips, tag } = orderPanelPrefs;
  const setSizeMode = (v: 'lots' | 'risk_pct' | 'risk_usd') => updateOrderPanelPrefs({ sizeMode: v });
  const setRiskValue = (v: number) => updateOrderPanelPrefs({ riskValue: v });
  const setTpEnabled = (v: boolean) => updateOrderPanelPrefs({ tpEnabled: v });
  const setSlEnabled = (v: boolean) => updateOrderPanelPrefs({ slEnabled: v });
  const setTpPips = (v: number) => updateOrderPanelPrefs({ tpPips: v });
  const setSlPips = (v: number) => updateOrderPanelPrefs({ slPips: v });
  const setTag = (v: string) => updateOrderPanelPrefs({ tag: v });

  // Exness inline unit selectors for TP & SL (Price | Pips | USD | %)
  const [tpUnit, setTpUnit] = useState<ExnessBracketUnit>('pips');
  const [slUnit, setSlUnit] = useState<ExnessBracketUnit>('pips');
  const [tpInput, setTpInput] = useState<string>(() => String(tpPips || 40));
  const [slInput, setSlInput] = useState<string>(() => String(slPips || 20));
  const [entryPriceInput, setEntryPriceInput] = useState<string>('');
  const prevTpPipsRef = useRef(tpPips);
  const prevSlPipsRef = useRef(slPips);
  const syncedPriceKeyRef = useRef<string | null>(null);

  // Only sync pip inputs when tpPips/slPips changes externally (so clearing input to retype never snaps back)
  useEffect(() => {
    if (prevTpPipsRef.current !== tpPips) {
      prevTpPipsRef.current = tpPips;
      if (tpUnit === 'pips' && tpPips > 0 && Number(tpInput) !== tpPips) {
        setTpInput(String(tpPips));
      }
    }
  }, [tpPips, tpUnit, tpInput]);

  useEffect(() => {
    if (prevSlPipsRef.current !== slPips) {
      prevSlPipsRef.current = slPips;
      if (slUnit === 'pips' && slPips > 0 && Number(slInput) !== slPips) {
        setSlInput(String(slPips));
      }
    }
  }, [slPips, slUnit, slInput]);

  const [showExtras, setShowExtras] = useState(false);
  const [showFriction, setShowFriction] = useState(false);
  const [editingChecklist, setEditingChecklist] = useState(false);
  const [newChecklistLabel, setNewChecklistLabel] = useState('');

  const manualLots = activePane ? quickOrderLotsBySymbol[activePane.symbol] ?? 0.1 : 0.1;

  // Apply external draft when triggered from chart right-click or price-axis '+' menu
  useEffect(() => {
    if (!activePane || !spec || !orderDraft || orderDraft.symbol !== activePane.symbol) return;
    setSide(orderDraft.side);
    setExecMode(orderDraft.type === 'market' ? 'market' : 'pending');
    if (orderDraft.entryPrice != null && Number.isFinite(orderDraft.entryPrice)) {
      setEntryPriceInput(orderDraft.entryPrice.toFixed(spec.decimals));
    }
    if (orderDraft.lots != null && orderDraft.lots > 0) {
      setSizeMode('lots');
      setQuickOrderLots(activePane.symbol, orderDraft.lots);
    }
    const basePx =
      orderDraft.entryPrice != null && Number.isFinite(orderDraft.entryPrice) && orderDraft.entryPrice > 0
        ? orderDraft.entryPrice
        : orderDraft.side === 'buy'
          ? askPrice
          : bidPrice;
    if (tpUnit === 'price') {
      const px = basePx + (orderDraft.side === 'buy' ? 1 : -1) * pipsToPrice(tpPips || 40, activePane.symbol);
      setTpInput(Math.max(spec.tickSize, px).toFixed(spec.decimals));
    }
    if (slUnit === 'price') {
      const px = basePx + (orderDraft.side === 'buy' ? -1 : 1) * pipsToPrice(slPips || 20, activePane.symbol);
      setSlInput(Math.max(spec.tickSize, px).toFixed(spec.decimals));
    }
  }, [orderDraft, activePane?.symbol, spec?.decimals, setQuickOrderLots]);

  // Reset open price & price-mode drafts cleanly when switching symbol or once real price loads
  useEffect(() => {
    if (!activePane || !spec) return;
    const syncKey = `${activePane.symbol}:${hasActivePrice ? 'live' : 'wait'}`;
    if (syncedPriceKeyRef.current === syncKey) return;
    syncedPriceKeyRef.current = syncKey;
    const defaultPending = Math.max(
      spec.tickSize,
      side === 'buy'
        ? askPrice - pipsToPrice(10, activePane.symbol)
        : bidPrice + pipsToPrice(10, activePane.symbol)
    );
    setEntryPriceInput(defaultPending.toFixed(spec.decimals));
    if (tpUnit === 'price') {
      const px =
        (side === 'buy' ? askPrice : bidPrice) +
        (side === 'buy' ? 1 : -1) * pipsToPrice(tpPips || 40, activePane.symbol);
      setTpInput(Math.max(spec.tickSize, px).toFixed(spec.decimals));
    }
    if (slUnit === 'price') {
      const px =
        (side === 'buy' ? askPrice : bidPrice) +
        (side === 'buy' ? -1 : 1) * pipsToPrice(slPips || 20, activePane.symbol);
      setSlInput(Math.max(spec.tickSize, px).toFixed(spec.decimals));
    }
  }, [activePane?.symbol, spec?.decimals, hasActivePrice]);

  const parsedOpenPrice = Number(entryPriceInput);
  const effectiveEntry =
    execMode === 'market'
      ? side === 'buy'
        ? askPrice
        : bidPrice
      : Number.isFinite(parsedOpenPrice) && parsedOpenPrice > 0
        ? parsedOpenPrice
        : side === 'buy'
          ? askPrice
          : bidPrice;

  const resolvedOrderType: OrderType =
    execMode === 'market'
      ? 'market'
      : detectPendingOrderType(side, effectiveEntry, bidPrice, askPrice);

  const pendingTypeLabel =
    resolvedOrderType === 'market'
      ? side === 'buy'
        ? 'Market Buy'
        : 'Market Sell'
      : resolvedOrderType === 'limit'
        ? side === 'buy'
          ? 'Buy Limit'
          : 'Sell Limit'
        : side === 'buy'
          ? 'Buy Stop'
          : 'Sell Stop';

  const refQuote = side === 'buy' ? askPrice : bidPrice;
  const openDistPips = activePane
    ? Number(priceToPips(effectiveEntry - refQuote, activePane.symbol).toFixed(1))
    : 0;

  const pipValuePerLotUsd = useMemo(() => {
    if (!activePane || !spec) return 10;
    return calculatePositionSize({
      symbol: activePane.symbol,
      accountBalance: balance,
      riskMode: 'percent',
      riskValue: 1,
      entryPrice: effectiveEntry,
      stopLossPrice: effectiveEntry + pipsToPrice(10, activePane.symbol),
    }).pipValuePerLotUsd;
  }, [activePane?.symbol, spec, balance, effectiveEntry]);

  // First-pass SL distance for auto-lot sizing when in Risk % or Risk $ mode
  const provisionalSlPips = useMemo(() => {
    if (!slEnabled || !activePane) return 0;
    const rawVal = Number(slInput);
    if (!Number.isFinite(rawVal) || rawVal <= 0) return 0;
    if (slUnit === 'pips') return rawVal;
    if (slUnit === 'price') {
      const dist = side === 'buy' ? effectiveEntry - rawVal : rawVal - effectiveEntry;
      return dist > 0 ? priceToPips(dist, activePane.symbol) : 0;
    }
    return slPips > 0 ? slPips : 20;
  }, [slEnabled, slInput, slUnit, side, effectiveEntry, activePane?.symbol, slPips]);

  const effectiveLots = useMemo(() => {
    const minLot = spec?.minLot ?? 0.01;
    if (!activePane || !spec) return minLot;
    if (sizeMode === 'lots') return Math.max(minLot, manualLots);
    if (provisionalSlPips <= 0) return Math.max(minLot, manualLots);
    const provisionalSlPrice =
      effectiveEntry + (side === 'buy' ? -1 : 1) * pipsToPrice(provisionalSlPips, activePane.symbol);
    return calculatePositionSize({
      symbol: activePane.symbol,
      accountBalance: balance,
      riskMode: sizeMode === 'risk_pct' ? 'percent' : 'fixed',
      riskValue,
      entryPrice: effectiveEntry,
      stopLossPrice: provisionalSlPrice,
    }).lots;
  }, [sizeMode, manualLots, spec, provisionalSlPips, activePane?.symbol, balance, riskValue, effectiveEntry, side]);

  const tpCalc = useMemo(
    () =>
      tpEnabled && activePane
        ? computeExnessBracket({
            kind: 'tp',
            unit: tpUnit,
            value: Number(tpInput),
            side,
            entryPrice: effectiveEntry,
            lots: effectiveLots,
            balance,
            pipValuePerLotUsd,
            symbol: activePane.symbol,
          })
        : { price: null, pips: 0, usd: 0, pct: 0, valid: true, error: null },
    [tpEnabled, tpUnit, tpInput, side, effectiveEntry, effectiveLots, balance, pipValuePerLotUsd, activePane?.symbol]
  );

  const slCalc = useMemo(
    () =>
      slEnabled && activePane
        ? computeExnessBracket({
            kind: 'sl',
            unit: slUnit,
            value: Number(slInput),
            side,
            entryPrice: effectiveEntry,
            lots: effectiveLots,
            balance,
            pipValuePerLotUsd,
            symbol: activePane.symbol,
          })
        : { price: null, pips: 0, usd: 0, pct: 0, valid: true, error: null },
    [slEnabled, slUnit, slInput, side, effectiveEntry, effectiveLots, balance, pipValuePerLotUsd, activePane?.symbol]
  );

  const rrRatio =
    tpEnabled && slEnabled && tpCalc.valid && slCalc.valid && slCalc.pips > 0 && tpCalc.pips > 0
      ? (tpCalc.pips / slCalc.pips).toFixed(2)
      : '—';

  const estMarginUsd = activePane
    ? computeOrderMarginUsd(activePane.symbol, effectiveLots, effectiveEntry, leverage)
    : 0;
  const usedMarginUsd = positions.reduce(
    (sum, p) => sum + computeOrderMarginUsd(p.symbol, p.lots, p.entryPrice, leverage),
    0
  );
  const freeMarginUsd = Math.max(0, balance - usedMarginUsd);
  const estCommission = friction ? effectiveLots * friction.commissionPerLot : 0;

  const canSubmit =
    Boolean(activePane && spec && friction) &&
    hasActivePrice &&
    Number.isFinite(effectiveEntry) &&
    effectiveEntry > 0 &&
    Number.isFinite(effectiveLots) &&
    effectiveLots > 0 &&
    (!tpEnabled || tpCalc.valid) &&
    (!slEnabled || slCalc.valid) &&
    (execMode === 'market' || (Number.isFinite(parsedOpenPrice) && parsedOpenPrice > 0));

  if (!open || !activePane || !spec || !friction) return null;

  const bidParts = splitTradingViewPrice(bidPrice, activePane.symbol);
  const askParts = splitTradingViewPrice(askPrice, activePane.symbol);

  const switchSide = (nextSide: OrderSide) => {
    if (nextSide === side) return;
    setSide(nextSide);
    if (execMode === 'pending') {
      // Keep the same limit/stop intent when flipping Buy <-> Sell
      const currentType = detectPendingOrderType(side, effectiveEntry, bidPrice, askPrice);
      const dist = Math.max(pipsToPrice(5, activePane.symbol), Math.abs(effectiveEntry - refQuote));
      const nextRef = nextSide === 'buy' ? askPrice : bidPrice;
      const nextOpen = Math.max(
        spec.tickSize,
        currentType === 'limit'
          ? nextSide === 'buy'
            ? nextRef - dist
            : nextRef + dist
          : nextSide === 'buy'
            ? nextRef + dist
            : nextRef - dist
      );
      setEntryPriceInput(nextOpen.toFixed(spec.decimals));
      if (tpUnit === 'price' && tpCalc.pips > 0) {
        setTpInput(Math.max(spec.tickSize, nextOpen + (nextSide === 'buy' ? 1 : -1) * pipsToPrice(tpCalc.pips, activePane.symbol)).toFixed(spec.decimals));
      }
      if (slUnit === 'price' && slCalc.pips > 0) {
        setSlInput(Math.max(spec.tickSize, nextOpen + (nextSide === 'buy' ? -1 : 1) * pipsToPrice(slCalc.pips, activePane.symbol)).toFixed(spec.decimals));
      }
    } else {
      const nextRef = nextSide === 'buy' ? askPrice : bidPrice;
      if (tpUnit === 'price' && tpCalc.pips > 0) {
        setTpInput(Math.max(spec.tickSize, nextRef + (nextSide === 'buy' ? 1 : -1) * pipsToPrice(tpCalc.pips, activePane.symbol)).toFixed(spec.decimals));
      }
      if (slUnit === 'price' && slCalc.pips > 0) {
        setSlInput(Math.max(spec.tickSize, nextRef + (nextSide === 'buy' ? -1 : 1) * pipsToPrice(slCalc.pips, activePane.symbol)).toFixed(spec.decimals));
      }
    }
  };

  const snapPendingType = (targetType: 'limit' | 'stop') => {
    const offset = pipsToPrice(10, activePane.symbol);
    const nextPrice = Math.max(
      spec.tickSize,
      targetType === 'limit'
        ? side === 'buy'
          ? askPrice - offset
          : bidPrice + offset
        : side === 'buy'
          ? askPrice + offset
          : bidPrice - offset
    );
    setEntryPriceInput(nextPrice.toFixed(spec.decimals));
  };

  const switchTpUnit = (nextUnit: ExnessBracketUnit) => {
    if (nextUnit === tpUnit) return;
    if (nextUnit === 'price') {
      const targetPx =
        tpCalc.price ??
        Number(
          (effectiveEntry + (side === 'buy' ? 1 : -1) * pipsToPrice(tpPips || 40, activePane.symbol)).toFixed(
            spec.decimals
          )
        );
      setTpInput(Math.max(spec.tickSize, targetPx).toFixed(spec.decimals));
    } else if (nextUnit === 'pips') {
      setTpInput(String(tpCalc.pips > 0 ? tpCalc.pips : tpPips || 40));
    } else if (nextUnit === 'usd') {
      setTpInput(String(tpCalc.usd > 0 ? tpCalc.usd.toFixed(2) : '100'));
    } else {
      setTpInput(String(tpCalc.pct > 0 ? tpCalc.pct.toFixed(2) : '2'));
    }
    setTpUnit(nextUnit);
  };

  const switchSlUnit = (nextUnit: ExnessBracketUnit) => {
    if (nextUnit === slUnit) return;
    if (nextUnit === 'price') {
      const stopPx =
        slCalc.price ??
        Number(
          (effectiveEntry + (side === 'buy' ? -1 : 1) * pipsToPrice(slPips || 20, activePane.symbol)).toFixed(
            spec.decimals
          )
        );
      setSlInput(Math.max(spec.tickSize, stopPx).toFixed(spec.decimals));
    } else if (nextUnit === 'pips') {
      setSlInput(String(slCalc.pips > 0 ? slCalc.pips : slPips || 20));
    } else if (nextUnit === 'usd') {
      setSlInput(String(slCalc.usd > 0 ? slCalc.usd.toFixed(2) : '50'));
    } else {
      setSlInput(String(slCalc.pct > 0 ? slCalc.pct.toFixed(2) : '1'));
    }
    setSlUnit(nextUnit);
  };

  const stepBracket = (kind: 'tp' | 'sl', dir: 1 | -1) => {
    const unit = kind === 'tp' ? tpUnit : slUnit;
    const rawParsed = Number(kind === 'tp' ? tpInput : slInput);
    const raw = Number.isFinite(rawParsed) ? rawParsed : 0;
    const step =
      unit === 'price' ? spec.pipSize : unit === 'pips' ? 5 : unit === 'usd' ? 10 : 0.25;
    const next = Math.max(unit === 'price' ? spec.tickSize : 0, raw + dir * step);
    const formatted =
      unit === 'price'
        ? next.toFixed(spec.decimals)
        : unit === 'pips'
          ? Number(next.toFixed(1)).toString()
          : Number(next.toFixed(2)).toString();
    if (kind === 'tp') {
      setTpInput(formatted);
      if (unit === 'pips') setTpPips(next);
    } else {
      setSlInput(formatted);
      if (unit === 'pips') setSlPips(next);
    }
  };

  const applyRrPreset = (ratio: number) => {
    const baseSlPips = slCalc.pips > 0 ? slCalc.pips : slPips > 0 ? slPips : 20;
    const nextTpPips = Number((baseSlPips * ratio).toFixed(1));
    updateOrderPanelPrefs({
      slEnabled: true,
      tpEnabled: true,
      slPips: baseSlPips,
      tpPips: nextTpPips,
    });
    if (!slCalc.valid || slCalc.pips <= 0) {
      if (slUnit === 'pips') {
        setSlInput(String(baseSlPips));
      } else if (slUnit === 'price') {
        const slPx = Math.max(
          spec.tickSize,
          effectiveEntry + (side === 'buy' ? -1 : 1) * pipsToPrice(baseSlPips, activePane.symbol)
        );
        setSlInput(slPx.toFixed(spec.decimals));
      } else if (slUnit === 'usd') {
        setSlInput(String(Number((baseSlPips * pipValuePerLotUsd * effectiveLots).toFixed(2))));
      } else {
        const pct = balance > 0 ? Number(((baseSlPips * pipValuePerLotUsd * effectiveLots) / balance * 100).toFixed(2)) : 1;
        setSlInput(String(pct));
      }
    }
    if (tpUnit === 'price') {
      const px = Math.max(
        spec.tickSize,
        effectiveEntry + (side === 'buy' ? 1 : -1) * pipsToPrice(nextTpPips, activePane.symbol)
      );
      setTpInput(px.toFixed(spec.decimals));
    } else if (tpUnit === 'pips') {
      setTpInput(String(nextTpPips));
    } else if (tpUnit === 'usd') {
      const usd = Number((nextTpPips * pipValuePerLotUsd * effectiveLots).toFixed(2));
      setTpInput(String(usd));
    } else {
      const pct = balance > 0 ? Number(((nextTpPips * pipValuePerLotUsd * effectiveLots) / balance * 100).toFixed(2)) : ratio;
      setTpInput(String(pct));
    }
  };

  const handleSubmit = () => {
    if (!canSubmit) return;

    // Persist active SL/TP pips so chart 1-click & quick orders stay in sync
    if (tpEnabled && tpCalc.pips > 0) setTpPips(tpCalc.pips);
    if (slEnabled && slCalc.pips > 0) setSlPips(slCalc.pips);

    const shot = onCaptureScreenshot?.() ?? undefined;
    placeOrder({
      symbol: activePane.symbol,
      side,
      type: resolvedOrderType,
      entryPrice: execMode === 'market' ? currentPrice : effectiveEntry,
      stopLoss: slEnabled && slCalc.valid ? slCalc.price : null,
      takeProfit: tpEnabled && tpCalc.valid ? tpCalc.price : null,
      lots: effectiveLots,
      timeframe: activePane.timeframe,
      tag: tag.trim() || undefined,
      source: 'Order Panel',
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
        className="fixed md:static right-0 top-[44px] md:top-auto bottom-0 md:bottom-auto z-30 md:z-20 w-[min(332px,94vw)] md:w-[306px] lg:w-[318px] shrink-0 overflow-y-auto bg-[#0F0F0F] border-l border-[#2E2E2E] md:border-l-0 shadow-2xl md:shadow-none text-xs select-none flex flex-col pb-[env(safe-area-inset-bottom)]"
      >
        {/* Header */}
        <div className="h-[38px] flex items-center justify-between px-3 border-b border-[#2E2E2E] bg-[#0F0F0F] sticky top-0 z-10 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            {!isBlindHidden && <SymbolBadge symbol={activePane.symbol} size="xs" />}
            <span className="font-semibold text-[13px] text-[#F2F2F2] truncate">
              {isBlindHidden ? 'HIDDEN' : spec.ticker.replace('/', '')}
            </span>
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#FBC02D]/15 text-[#FBC02D] font-medium">
              Demo 1:{leverage}
            </span>
          </div>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => openChartSettingsTab('trading')}
              title="One-Click, Auto Break-Even & Trailing Stop Settings"
              aria-label="Trading Execution Settings"
              className="w-7 h-7 rounded flex items-center justify-center hover:bg-[#2E2E2E] text-[#9598A1] hover:text-[#F2F2F2] transition-colors"
            >
              <Settings className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setShowFriction(!showFriction)}
              title="Leverage, Spread, Commission & Slippage Settings"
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

          {/* Exness Sell / Spread / Buy Live Quote Toggle */}
          <div className="relative grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => switchSide('sell')}
              className={`relative px-2.5 py-2 rounded-[5px] border text-left transition-all ${
                side === 'sell'
                  ? 'border-[#F23645] bg-[#F23645]/16 shadow-[inset_0_0_0_1px_rgba(242,54,69,0.22)]'
                  : 'border-[#2E2E2E] bg-[#131722] hover:border-[#F23645]/60'
              }`}
            >
              <div className="text-[11px] font-medium text-[#F23645] leading-none mb-1">Sell</div>
              <div className="tabular-nums text-[#F2F2F2] leading-none flex items-baseline">
                {hasActivePrice ? (
                  <>
                    <span className="text-[12px] text-[#DBDBDB]">{bidParts.prefix}</span>
                    <span className="text-[17px] font-semibold">{bidParts.big}</span>
                    {bidParts.sup && <span className="text-[10px] -translate-y-1 ml-px">{bidParts.sup}</span>}
                  </>
                ) : (
                  <span className="text-[14px]">—</span>
                )}
              </div>
            </button>

            <button
              type="button"
              onClick={() => switchSide('buy')}
              className={`relative px-2.5 py-2 rounded-[5px] border text-right transition-all ${
                side === 'buy'
                  ? 'border-[#2962FF] bg-[#2962FF]/16 shadow-[inset_0_0_0_1px_rgba(41,98,255,0.22)]'
                  : 'border-[#2E2E2E] bg-[#131722] hover:border-[#2962FF]/60'
              }`}
            >
              <div className="text-[11px] font-medium text-[#2962FF] leading-none mb-1">Buy</div>
              <div className="tabular-nums text-[#F2F2F2] leading-none flex items-baseline justify-end">
                {hasActivePrice ? (
                  <>
                    <span className="text-[12px] text-[#DBDBDB]">{askParts.prefix}</span>
                    <span className="text-[17px] font-semibold">{askParts.big}</span>
                    {askParts.sup && <span className="text-[10px] -translate-y-1 ml-px">{askParts.sup}</span>}
                  </>
                ) : (
                  <span className="text-[14px]">—</span>
                )}
              </div>
            </button>

            <span
              title="Live spread (pips)"
              className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded bg-[#1E1E1E] border border-[#2E2E2E] text-[10px] tabular-nums text-[#DBDBDB] shadow"
            >
              {spreadPipsLabel}
            </span>
          </div>

          {/* Exness Market / Pending Tabs */}
          <div className="grid grid-cols-2 bg-[#131722] border border-[#2E2E2E] rounded-[5px] p-0.5">
            {(['market', 'pending'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setExecMode(m);
                  if (m === 'pending') {
                    snapPendingType('limit');
                  }
                }}
                className={`py-1.5 rounded-[4px] text-[12px] font-medium capitalize transition-colors ${
                  execMode === m
                    ? 'bg-[#2A2E39] text-[#F2F2F2] shadow-sm'
                    : 'text-[#9598A1] hover:text-[#DBDBDB]'
                }`}
              >
                {m}
              </button>
            ))}
          </div>

          {/* Exness Pending Order Open Price + Auto-Detected Buy/Sell Limit or Stop */}
          {execMode === 'pending' && (
            <div className="space-y-1.5 bg-[#131722] border border-[#2E2E2E] rounded-[6px] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[#9598A1]">Open price</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => snapPendingType('limit')}
                    className={`px-2 py-0.5 rounded text-[10.5px] font-medium transition-colors ${
                      resolvedOrderType === 'limit'
                        ? side === 'buy'
                          ? 'bg-[#2962FF]/20 text-[#60A5FA] border border-[#2962FF]/50'
                          : 'bg-[#F23645]/20 text-[#FF8A80] border border-[#F23645]/50'
                        : 'bg-[#1E1E1E] text-[#9598A1] border border-[#2E2E2E] hover:text-[#DBDBDB]'
                    }`}
                  >
                    {side === 'buy' ? 'Buy Limit' : 'Sell Limit'}
                  </button>
                  <button
                    type="button"
                    onClick={() => snapPendingType('stop')}
                    className={`px-2 py-0.5 rounded text-[10.5px] font-medium transition-colors ${
                      resolvedOrderType === 'stop'
                        ? side === 'buy'
                          ? 'bg-[#2962FF]/20 text-[#60A5FA] border border-[#2962FF]/50'
                          : 'bg-[#F23645]/20 text-[#FF8A80] border border-[#F23645]/50'
                        : 'bg-[#1E1E1E] text-[#9598A1] border border-[#2E2E2E] hover:text-[#DBDBDB]'
                    }`}
                  >
                    {side === 'buy' ? 'Buy Stop' : 'Sell Stop'}
                  </button>
                </div>
              </div>

              <div className="flex items-center bg-[#0F0F0F] border border-[#363A45] focus-within:border-[#2962FF] rounded-[4px] overflow-hidden">
                <button
                  type="button"
                  onClick={() =>
                    setEntryPriceInput(
                      Math.max(spec.tickSize, effectiveEntry - spec.pipSize).toFixed(spec.decimals)
                    )
                  }
                  aria-label="Decrease open price"
                  className="px-2.5 py-1.5 text-[#9598A1] hover:text-[#F2F2F2] hover:bg-[#2E2E2E]"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <input
                  type="number"
                  step={spec.tickSize}
                  value={entryPriceInput}
                  onChange={(e) => setEntryPriceInput(e.target.value)}
                  className="w-full bg-transparent px-1 py-1.5 text-center text-[13px] tabular-nums font-medium text-[#F2F2F2] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() =>
                    setEntryPriceInput((effectiveEntry + spec.pipSize).toFixed(spec.decimals))
                  }
                  aria-label="Increase open price"
                  className="px-2.5 py-1.5 text-[#9598A1] hover:text-[#F2F2F2] hover:bg-[#2E2E2E]"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center justify-between text-[10.5px] tabular-nums">
                <span className="text-[#9598A1]">
                  {openDistPips >= 0 ? `+${openDistPips}` : openDistPips} pips from{' '}
                  {side === 'buy' ? 'Ask' : 'Bid'}
                </span>
                <span
                  className={`font-medium ${
                    side === 'buy' ? 'text-[#60A5FA]' : 'text-[#FF8A80]'
                  }`}
                >
                  {pendingTypeLabel}
                </span>
              </div>

              {/* Quick pip offset chips */}
              <div className="grid grid-cols-5 gap-1 pt-0.5">
                {[-20, -10, 0, 10, 20].map((offsetPips) => (
                  <button
                    key={offsetPips}
                    type="button"
                    onClick={() => {
                      const next = Math.max(spec.tickSize, refQuote + pipsToPrice(offsetPips, activePane.symbol));
                      setEntryPriceInput(next.toFixed(spec.decimals));
                    }}
                    className="py-0.5 rounded bg-[#0F0F0F] hover:bg-[#2E2E2E] border border-[#2E2E2E] text-[10px] tabular-nums text-[#9598A1] hover:text-[#F2F2F2]"
                  >
                    {offsetPips === 0 ? 'Mkt' : offsetPips > 0 ? `+${offsetPips}p` : `${offsetPips}p`}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Volume (Lots / Risk % / Risk $) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[#9598A1]">Volume</span>
              <div className="flex items-center bg-[#131722] border border-[#2E2E2E] rounded p-0.5 text-[10px]">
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
                <div className="flex items-center bg-[#131722] border border-[#363A45] focus-within:border-[#2962FF] rounded-[4px] overflow-hidden">
                  <button
                    type="button"
                    onClick={() =>
                      setQuickOrderLots(
                        activePane.symbol,
                        Math.max(spec.minLot, Number((manualLots - spec.lotStep * 5).toFixed(4)))
                      )
                    }
                    aria-label="Decrease lots"
                    className="px-2.5 py-1.5 text-[#9598A1] hover:text-[#F2F2F2] hover:bg-[#2E2E2E]"
                  >
                    <Minus className="w-3.5 h-3.5" />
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
                    className="w-full bg-transparent px-1 py-1.5 text-center text-[13px] tabular-nums font-medium text-[#F2F2F2] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setQuickOrderLots(
                        activePane.symbol,
                        Math.max(spec.minLot, Number((manualLots + spec.lotStep * 5).toFixed(4)))
                      )
                    }
                    aria-label="Increase lots"
                    className="px-2.5 py-1.5 text-[#9598A1] hover:text-[#F2F2F2] hover:bg-[#2E2E2E]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex items-center justify-between text-[10.5px] text-[#9598A1] tabular-nums">
                  <span>{formatOrderVolumeUnits(activePane.symbol, effectiveLots)}</span>
                  <span>Margin: ${estMarginUsd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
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
                          : 'bg-[#131722] text-[#9598A1] hover:text-[#DBDBDB] border border-[#2E2E2E]'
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
                  <div className="bg-[#131722] border border-[#363A45] focus-within:border-[#2962FF] rounded-[4px] px-2 py-1">
                    <div className="text-[10px] text-[#9598A1]">
                      {sizeMode === 'risk_pct' ? 'Risk % Balance' : 'Risk Amount ($)'}
                    </div>
                    <input
                      type="number"
                      min={0.1}
                      step={sizeMode === 'risk_pct' ? 0.25 : 25}
                      value={riskValue}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v > 0) setRiskValue(v);
                      }}
                      className="w-full bg-transparent text-[13px] tabular-nums text-[#F2F2F2] focus:outline-none"
                    />
                  </div>
                  <div className="bg-[#131722] border border-[#2E2E2E] rounded-[4px] px-2 py-1 flex flex-col justify-center">
                    <div className="text-[10px] text-[#9598A1]">Auto Lots</div>
                    <div className="text-[13px] font-semibold tabular-nums text-[#F2F2F2]">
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
                          : 'bg-[#131722] text-[#9598A1] hover:text-[#DBDBDB] border border-[#2E2E2E]'
                      }`}
                    >
                      {sizeMode === 'risk_pct' ? `${preset}%` : `$${preset}`}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Exness Take Profit & Stop Loss Brackets (Price | Pips | USD | %) */}
          <div className="space-y-2.5 border-t border-[#2E2E2E] pt-2.5">
            {/* Take Profit */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tpEnabled}
                    onChange={(e) => setTpEnabled(e.target.checked)}
                    className="accent-[#089981] w-3.5 h-3.5 rounded"
                  />
                  <span className="text-[12px] font-medium text-[#DBDBDB]">Take Profit</span>
                </label>

                {tpEnabled && (
                  <div className="flex items-center bg-[#131722] border border-[#2E2E2E] rounded p-0.5 text-[10px]">
                    {BRACKET_UNITS.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => switchTpUnit(u.id)}
                        className={`px-1.5 py-0.5 rounded transition-colors ${
                          tpUnit === u.id
                            ? 'bg-[#089981] text-white font-medium'
                            : 'text-[#9598A1] hover:text-[#DBDBDB]'
                        }`}
                      >
                        {u.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {tpEnabled && (
                <div className="space-y-1.5">
                  <div
                    className={`flex items-center bg-[#131722] border rounded-[4px] overflow-hidden ${
                      !tpCalc.valid
                        ? 'border-[#F23645]'
                        : 'border-[#363A45] focus-within:border-[#089981]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => stepBracket('tp', -1)}
                      aria-label="Decrease Take Profit"
                      className="px-2.5 py-1.5 text-[#9598A1] hover:text-[#F2F2F2] hover:bg-[#2E2E2E]"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label="Take Profit value"
                      value={tpInput}
                      onChange={(e) => {
                        setTpInput(e.target.value);
                        const num = Number(e.target.value);
                        if (tpUnit === 'pips' && Number.isFinite(num) && num >= 0) {
                          setTpPips(num);
                        }
                      }}
                      placeholder="Not set"
                      className="w-full bg-transparent px-1 py-1.5 text-center text-[12.5px] tabular-nums text-[#F2F2F2] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => stepBracket('tp', 1)}
                      aria-label="Increase Take Profit"
                      className="px-2.5 py-1.5 text-[#9598A1] hover:text-[#F2F2F2] hover:bg-[#2E2E2E]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {!tpCalc.valid && tpCalc.error ? (
                    <div className="flex items-center gap-1 text-[10.5px] text-[#F23645]">
                      <AlertCircle className="w-3 h-3 shrink-0" />
                      <span>{tpCalc.error}</span>
                    </div>
                  ) : tpCalc.price != null ? (
                    <div className="flex items-center justify-between text-[10.5px] tabular-nums text-[#089981] bg-[#089981]/8 border border-[#089981]/20 rounded px-2 py-1">
                      <span>@{tpCalc.price.toFixed(spec.decimals)}</span>
                      <span>+{tpCalc.pips.toFixed(1)}p</span>
                      <span className="font-medium">+${tpCalc.usd.toFixed(2)}</span>
                      <span>+{tpCalc.pct.toFixed(2)}%</span>
                    </div>
                  ) : null}

                  <div className="flex items-center gap-1">
                    <span className="text-[10px] text-[#9598A1] mr-0.5">R:R</span>
                    {RR_PRESETS.map((r) => {
                      const active =
                        slEnabled && slCalc.pips > 0 && Math.abs(tpCalc.pips / slCalc.pips - r) < 0.08;
                      return (
                        <button
                          key={r}
                          type="button"
                          onClick={() => applyRrPreset(r)}
                          className={`flex-1 py-0.5 rounded text-[10px] tabular-nums transition-colors ${
                            active
                              ? 'bg-[#089981]/20 text-[#089981] border border-[#089981]/50 font-medium'
                              : 'bg-[#131722] text-[#9598A1] hover:text-[#DBDBDB] border border-[#2E2E2E]'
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
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={slEnabled}
                    onChange={(e) => setSlEnabled(e.target.checked)}
                    className="accent-[#F23645] w-3.5 h-3.5 rounded"
                  />
                  <span className="text-[12px] font-medium text-[#DBDBDB]">Stop Loss</span>
                </label>

                {slEnabled && (
                  <div className="flex items-center bg-[#131722] border border-[#2E2E2E] rounded p-0.5 text-[10px]">
                    {BRACKET_UNITS.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => switchSlUnit(u.id)}
                        className={`px-1.5 py-0.5 rounded transition-colors ${
                          slUnit === u.id
                            ? 'bg-[#F23645] text-white font-medium'
                            : 'text-[#9598A1] hover:text-[#DBDBDB]'
                        }`}
                      >
                        {u.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {slEnabled && (
                <div className="space-y-1.5">
                  <div
                    className={`flex items-center bg-[#131722] border rounded-[4px] overflow-hidden ${
                      !slCalc.valid
                        ? 'border-[#F23645]'
                        : 'border-[#363A45] focus-within:border-[#F23645]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => stepBracket('sl', -1)}
                      aria-label="Decrease Stop Loss"
                      className="px-2.5 py-1.5 text-[#9598A1] hover:text-[#F2F2F2] hover:bg-[#2E2E2E]"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label="Stop Loss value"
                      value={slInput}
                      onChange={(e) => {
                        setSlInput(e.target.value);
                        const num = Number(e.target.value);
                        if (slUnit === 'pips' && Number.isFinite(num) && num >= 0) {
                          setSlPips(num);
                        }
                      }}
                      placeholder="Not set"
                      className="w-full bg-transparent px-1 py-1.5 text-center text-[12.5px] tabular-nums text-[#F2F2F2] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => stepBracket('sl', 1)}
                      aria-label="Increase Stop Loss"
                      className="px-2.5 py-1.5 text-[#9598A1] hover:text-[#F2F2F2] hover:bg-[#2E2E2E]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {!slCalc.valid && slCalc.error ? (
                    <div className="flex items-center gap-1 text-[10.5px] text-[#F23645]">
                      <AlertCircle className="w-3 h-3 shrink-0" />
                      <span>{slCalc.error}</span>
                    </div>
                  ) : slCalc.price != null ? (
                    <div className="flex items-center justify-between text-[10.5px] tabular-nums text-[#F23645] bg-[#F23645]/8 border border-[#F23645]/20 rounded px-2 py-1">
                      <span>@{slCalc.price.toFixed(spec.decimals)}</span>
                      <span>-{slCalc.pips.toFixed(1)}p</span>
                      <span className="font-medium">-${slCalc.usd.toFixed(2)}</span>
                      <span>-{slCalc.pct.toFixed(2)}%</span>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </div>

          {/* Primary Exness Confirm Order CTA */}
          <button
            type="button"
            data-testid="order-submit-btn"
            disabled={!canSubmit}
            onClick={handleSubmit}
            className={`w-full py-2.5 px-3 rounded-[5px] font-semibold text-white text-[13px] transition-colors disabled:opacity-40 shadow-sm ${
              side === 'buy'
                ? 'bg-[#2962FF] hover:bg-[#1E53E5]'
                : 'bg-[#F23645] hover:bg-[#DC303E]'
            }`}
          >
            Confirm {pendingTypeLabel} {effectiveLots.toFixed(2)} @ {formatPrice(effectiveEntry, activePane.symbol)}
          </button>

          {/* Exness Order Summary & Margin Strip */}
          <div className="bg-[#131722] border border-[#2E2E2E] rounded-[5px] p-2.5 space-y-1 text-[11px] tabular-nums">
            <div className="flex justify-between">
              <span className="text-[#9598A1]">Margin (1:{leverage})</span>
              <span className="text-[#DBDBDB]">${estMarginUsd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#9598A1]">Free Margin</span>
              <span className="text-[#DBDBDB]">${freeMarginUsd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#9598A1]">Risk / Reward</span>
              <span className="text-[#F2F2F2] font-medium">1 : {rrRatio}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#9598A1]">Pip Value</span>
              <span className="text-[#DBDBDB]">${(pipValuePerLotUsd * effectiveLots).toFixed(2)} / pip</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#9598A1]">Est. Commission</span>
              <span className="text-[#DBDBDB]">${estCommission.toFixed(2)}</span>
            </div>
            <div className="flex justify-between border-t border-[#2E2E2E] pt-1 mt-1">
              <span className="text-[#9598A1]">Demo Balance</span>
              <span className="text-[#F2F2F2] font-medium">
                ${balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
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
                    className="mt-1 w-full bg-[#131722] border border-[#2E2E2E] rounded px-2 py-1 text-xs text-[#DBDBDB]"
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
                        className="flex-1 bg-[#131722] border border-[#2E2E2E] rounded px-2 py-1 text-[11px] text-[#DBDBDB]"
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

          {/* Demo Account, Leverage & Friction Settings */}
          {showFriction && (
            <div className="border-t border-[#2E2E2E] pt-2.5 space-y-2">
              <div className="text-[11px] font-semibold text-[#9598A1]">
                Demo Broker Settings ({isBlindHidden ? 'Hidden' : spec.ticker})
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <label className="block">
                  <span className="text-[10px] text-[#9598A1]">Demo Balance ($)</span>
                  <input
                    type="number"
                    min={100}
                    step={500}
                    value={startingBalance}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v > 0) setStartingBalance(v);
                    }}
                    className="mt-0.5 w-full bg-[#131722] border border-[#2E2E2E] rounded px-2 py-1 text-[11px] tabular-nums text-[#DBDBDB]"
                  />
                </label>
                <label className="block">
                  <span className="text-[10px] text-[#9598A1]">Leverage</span>
                  <select
                    value={leverage}
                    onChange={(e) => setLeverage(Number(e.target.value))}
                    className="mt-0.5 w-full bg-[#131722] border border-[#2E2E2E] rounded px-2 py-1 text-[11px] tabular-nums text-[#DBDBDB]"
                  >
                    {LEVERAGE_OPTIONS.map((lv) => (
                      <option key={lv} value={lv}>
                        1:{lv}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <label className="block">
                  <span className="text-[10px] text-[#9598A1]">Spread (p)</span>
                  <input
                    type="number"
                    step={0.1}
                    min={0}
                    value={friction.spreadPips}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) updateFriction(activePane.symbol, { spreadPips: Math.max(0, v) });
                    }}
                    className="mt-0.5 w-full bg-[#131722] border border-[#2E2E2E] rounded px-1.5 py-1 text-[11px] tabular-nums"
                  />
                </label>
                <label className="block">
                  <span className="text-[10px] text-[#9598A1]">Comm $/L</span>
                  <input
                    type="number"
                    step={0.5}
                    min={0}
                    value={friction.commissionPerLot}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) {
                        updateFriction(activePane.symbol, { commissionPerLot: Math.max(0, v) });
                      }
                    }}
                    className="mt-0.5 w-full bg-[#131722] border border-[#2E2E2E] rounded px-1.5 py-1 text-[11px] tabular-nums"
                  />
                </label>
                <label className="block">
                  <span className="text-[10px] text-[#9598A1]">Slip (p)</span>
                  <input
                    type="number"
                    step={0.1}
                    min={0}
                    value={friction.slippagePips}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) {
                        updateFriction(activePane.symbol, { slippagePips: Math.max(0, v) });
                      }
                    }}
                    className="mt-0.5 w-full bg-[#131722] border border-[#2E2E2E] rounded px-1.5 py-1 text-[11px] tabular-nums"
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
