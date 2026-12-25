import { Timeframe } from '../data/types';

export const INTERVAL_DISPLAY_LABEL: Record<Timeframe, string> = {
  '1m': '1 minute',
  '3m': '3 minutes',
  '5m': '5 minutes',
  '15m': '15 minutes',
  '30m': '30 minutes',
  '1H': '1 hour',
  '4H': '4 hours',
  '1D': '1 day',
  '1W': '1 week',
  '1M': '1 month',
};

const EXACT_MAP: Record<string, Timeframe> = {
  '1': '1m',
  '1m': '1m',
  '1min': '1m',
  '3': '3m',
  '3m': '3m',
  '3min': '3m',
  '5': '5m',
  '5m': '5m',
  '5min': '5m',
  '15': '15m',
  '15m': '15m',
  '15min': '15m',
  '30': '30m',
  '30m': '30m',
  '30min': '30m',
  '60': '1H',
  '60m': '1H',
  '1h': '1H',
  'h': '1H',
  '1hr': '1H',
  '1hour': '1H',
  '240': '4H',
  '240m': '4H',
  '4h': '4H',
  '4hr': '4H',
  '4hour': '4H',
  'd': '1D',
  '1d': '1D',
  'day': '1D',
  'daily': '1D',
  'w': '1W',
  '1w': '1W',
  'wk': '1W',
  'week': '1W',
  'weekly': '1W',
  'm': '1M',
  '1mo': '1M',
  'mo': '1M',
  'month': '1M',
  'monthly': '1M',
};

/**
 * Parses TradingView-style typed interval strings (e.g. "15", "60", "4h", "240", "D", "W", "1M").
 * Note: bare "M" or "1M" (uppercase) maps to 1 Month, matching TradingView; lowercase "m" maps to 1 Month if bare,
 * while "1m"/"5m"/"15m" map to minutes.
 */
export function parseTradingViewInterval(raw: string): Timeframe | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed === '1M') return '1M';
  const lower = trimmed.toLowerCase();
  return EXACT_MAP[lower] ?? null;
}

export function isQuickIntervalStartKey(e: KeyboardEvent): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
  const k = e.key;
  if (/^[0-9]$/.test(k)) return true;
  return k === 'd' || k === 'D' || k === 'w' || k === 'W' || k === 'm' || k === 'M' || k === 'h' || k === 'H';
}
