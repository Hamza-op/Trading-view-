import React from 'react';
import { SymbolId } from '../data/types';

interface BadgeMeta {
  short: string;
  bg: string;
  text: string;
}

const SYMBOL_BADGES: Record<SymbolId, BadgeMeta> = {
  'OANDA:XAUUSD': { short: 'Au', bg: '#D97706', text: '#FFFFFF' },
  XAGUSD: { short: 'Ag', bg: '#64748B', text: '#FFFFFF' },
  USOIL: { short: 'WTI', bg: '#334155', text: '#F8FAFC' },
  BTCUSD: { short: '₿', bg: '#F7931A', text: '#FFFFFF' },
  USTEC: { short: 'NQ', bg: '#2962FF', text: '#FFFFFF' },
  US500: { short: 'SP', bg: '#1D4ED8', text: '#FFFFFF' },
  US30: { short: 'DJ', bg: '#0F766E', text: '#FFFFFF' },
  DE30: { short: 'DE', bg: '#0284C7', text: '#FFFFFF' },
  UK100: { short: 'UK', bg: '#4338CA', text: '#FFFFFF' },
  SPY: { short: 'SPY', bg: '#15803D', text: '#FFFFFF' },
  VOO: { short: 'VOO', bg: '#991B1B', text: '#FFFFFF' },
  DIA: { short: 'DIA', bg: '#0E7490', text: '#FFFFFF' },
  AGG: { short: 'AGG', bg: '#475569', text: '#FFFFFF' },
  EURUSD: { short: '€', bg: '#2563EB', text: '#FFFFFF' },
  USDJPY: { short: '¥', bg: '#DC2626', text: '#FFFFFF' },
  NZDUSD: { short: 'NZ', bg: '#0D9488', text: '#FFFFFF' },
  USDCAD: { short: 'CA', bg: '#E11D48', text: '#FFFFFF' },
  USDCHF: { short: 'CH', bg: '#B91C1C', text: '#FFFFFF' },
  EURGBP: { short: '£', bg: '#6D28D9', text: '#FFFFFF' },
};

export const SymbolBadge: React.FC<{
  symbol: SymbolId;
  size?: 'xs' | 'sm' | 'md';
}> = ({ symbol, size = 'sm' }) => {
  const meta = SYMBOL_BADGES[symbol] ?? { short: '•', bg: '#2962FF', text: '#FFFFFF' };
  const dims =
    size === 'xs'
      ? 'w-4 h-4 text-[10px]'
      : size === 'md'
      ? 'w-6 h-6 text-[11px]'
      : 'w-[18px] h-[18px] text-[10px]';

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
