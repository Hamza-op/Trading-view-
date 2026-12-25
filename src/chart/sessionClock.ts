
export interface SessionStatus {
  session: 'Asian' | 'London' | 'New York' | 'LDN+NY' | 'Off-Session';
  shortLabel: string;
  color: string;
  isKillzone: boolean;
  remainingMinutes: number;
  remainingText: string;
}

const lonFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const nyFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/New_York',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function localMinutes(date: Date, fmt: Intl.DateTimeFormat): number {
  const parts = fmt.formatToParts(date);
  const hh = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
  const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return hh * 60 + mm;
}

function formatDurationMinutes(mins: number): string {
  const clamped = Math.max(0, Math.round(mins));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  if (h <= 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

/**
 * Computes DST-aware active trading session (London / NY / Overlap / Asian / Off)
 * plus time remaining in the active session window. Works identically for live & Bar Replay timestamps.
 */
export function getSessionStatus(timestampSec: number): SessionStatus {
  const safeTs = Number.isFinite(timestampSec) ? timestampSec : Math.floor(Date.now() / 1000);
  const date = new Date(safeTs * 1000);
  const lonMins = localMinutes(date, lonFormatter);
  const nyMins = localMinutes(date, nyFormatter);
  const utcMins = date.getUTCHours() * 60 + date.getUTCMinutes();

  const inLondon = lonMins >= 8 * 60 && lonMins < 16 * 60 + 30;
  const inNy = nyMins >= 8 * 60 && nyMins < 17 * 60;

  if (inLondon && inNy) {
    const rem = Math.min(16 * 60 + 30 - lonMins, 17 * 60 - nyMins);
    return {
      session: 'LDN+NY',
      shortLabel: 'LDN+NY',
      color: '#089981',
      isKillzone: true,
      remainingMinutes: rem,
      remainingText: formatDurationMinutes(rem),
    };
  }

  if (inNy) {
    const rem = 17 * 60 - nyMins;
    return {
      session: 'New York',
      shortLabel: 'NY',
      color: '#089981',
      isKillzone: true,
      remainingMinutes: rem,
      remainingText: formatDurationMinutes(rem),
    };
  }
  if (inLondon) {
    const rem = 16 * 60 + 30 - lonMins;
    return {
      session: 'London',
      shortLabel: 'LDN',
      color: '#2962FF',
      isKillzone: true,
      remainingMinutes: rem,
      remainingText: formatDurationMinutes(rem),
    };
  }
  if (utcMins >= 0 && utcMins < 8 * 60) {
    const untilUtc8 = 8 * 60 - utcMins;
    const untilLonOpen = lonMins < 8 * 60 ? 8 * 60 - lonMins : untilUtc8;
    const rem = Math.min(untilUtc8, untilLonOpen);
    return {
      session: 'Asian',
      shortLabel: 'ASIA',
      color: '#AB47BC',
      isKillzone: false,
      remainingMinutes: rem,
      remainingText: formatDurationMinutes(rem),
    };
  }

  // Off-session: countdown until Asian open (00:00 UTC)
  const rem = 24 * 60 - utcMins;
  return {
    session: 'Off-Session',
    shortLabel: 'OFF',
    color: '#787B86',
    isKillzone: false,
    remainingMinutes: rem,
    remainingText: formatDurationMinutes(rem),
  };
}
