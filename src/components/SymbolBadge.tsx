import React from 'react';
import { SymbolId } from '../data/types';

interface BadgeMeta {
  short: string;
  bg: string;
  text: string;
}

const SYMBOL_BADGES: Record<SymbolId, BadgeMeta> = {
  'OANDA:XAUUSD': { short: 'Au', bg: '#D97706', text: '#FFFFFF' },
  BTCUSD: { short: '₿', bg: '#F7931A', text: '#FFFFFF' },
  USTEC: { short: 'NQ', bg: '#2962FF', text: '#FFFFFF' },
  DE30: { short: 'DE', bg: '#0284C7', text: '#FFFFFF' },
  EURUSD: { short: '€', bg: '#2563EB', text: '#FFFFFF' },
  USDJPY: { short: '¥', bg: '#DC2626', text: '#FFFFFF' },
};

export const SymbolBadge: React.FC<{
  symbol: SymbolId;
  size?: 'xs' | 'sm' | 'md';
}> = ({ symbol, size = 'sm' }) => {
  const meta = SYMBOL_BADGES[symbol] ?? { short: '•', bg: '#2962FF', text: '#FFFFFF' };
  const dims =
    size === 'xs'
      ? 'w-4 h-4 text-[9px]'
      : size === 'md'
      ? 'w-6 h-6 text-[11px]'
      : 'w-[18px] h-[18px] text-[9px]';

  return (
    <span
      aria-hidden="true"
      style={{ backgroundColor: meta.bg, color: meta.text }}
      className={`${dims} rounded-full inline-flex items-center justify-center font-bold leading-none shrink-0 select-none`}
    >
      {meta.short}
    </span>
  );
};
