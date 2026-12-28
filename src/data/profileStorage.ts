import type {
  OrderPanelPrefs,
  UserProfileData,
  UserProfileSummary,
} from './types';
import type { StorageLike } from './browserStorage';
import {
  decompressNotebookPages,
  sanitizeNotebookPagesForSync,
} from './notebookTemplates';

export const ACTIVE_PROFILE_STORAGE_KEY = 'quantreplay:active_profile:v1';
export const PROFILES_INDEX_STORAGE_KEY = 'quantreplay:profiles_index:v1';
export const PROFILE_KEY_PREFIX = 'quantreplay:profile:';
const MAX_PROFILE_LOCAL_CHARS = 2_400_000;

export const DEFAULT_ORDER_PANEL_PREFS: OrderPanelPrefs = {
  sizeMode: 'lots',
  riskValue: 1,
  tpEnabled: true,
  slEnabled: true,
  tpPips: 40,
  slPips: 20,
  tag: 'A+ Setup',
  oneClickTrading: true,
  leverage: 500,
  autoBreakEvenEnabled: false,
  autoBreakEvenTriggerPips: 15,
  autoBreakEvenOffsetPips: 0,
  trailingStopEnabled: false,
  trailingStopPips: 15,
  confirmClose: false,
};

const AVATAR_PALETTE = [
  '#2962FF',
  '#089981',
  '#F7A600',
  '#AB47BC',
  '#EC407A',
  '#26C6DA',
  '#FF7043',
  '#66BB6A',
  '#5C6BC0',
  '#26A69A',
];

function getStorage(override?: StorageLike | null): StorageLike | null {
  if (override !== undefined) return override;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Restricted storage context
  }
  return null;
}

/**
 * Normalizes a raw user-typed handle into a safe lowercase filename/key slug:
 * `a-z`, `0-9`, `-`, `_`, max 24 chars.
 */
export function normalizeUsername(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^@+/, '')
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 24);
  return cleaned;
}

export function isValidUsername(raw: string): boolean {
  const norm = normalizeUsername(raw);
  return norm.length >= 2 && norm.length <= 24 && /^[a-z0-9][a-z0-9_-]*$/.test(norm);
}

export function getAvatarColor(username: string): string {
  const norm = normalizeUsername(username) || 'user';
  let hash = 0;
  for (let i = 0; i < norm.length; i++) {
    hash = (hash * 31 + norm.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

export function getAvatarInitials(name: string): string {
  const trimmed = name.trim().replace(/^@+/, '');
  if (!trimmed) return '?';
  const parts = trimmed.split(/[\s_-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return trimmed.slice(0, 2).toUpperCase();
}

export function getActiveUsername(storageOverride?: StorageLike | null): string | null {
  const storage = getStorage(storageOverride);
  if (!storage) return null;
  try {
    const raw = storage.getItem(ACTIVE_PROFILE_STORAGE_KEY);
    if (!raw) return null;
    const norm = normalizeUsername(raw);
    return isValidUsername(norm) ? norm : null;
  } catch {
    return null;
  }
}

export function setActiveUsername(
  username: string | null,
  storageOverride?: StorageLike | null
): void {
  const storage = getStorage(storageOverride);
  if (!storage) return;
  try {
    if (!username) {
      storage.removeItem(ACTIVE_PROFILE_STORAGE_KEY);
      return;
    }
    const norm = normalizeUsername(username);
    if (isValidUsername(norm)) {
      storage.setItem(ACTIVE_PROFILE_STORAGE_KEY, norm);
    }
  } catch {
    // Ignore storage errors
  }
}

export function getUsernameFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('user') ?? params.get('profile');
    if (!raw) return null;
    const norm = normalizeUsername(raw);
    return isValidUsername(norm) ? norm : null;
  } catch {
    return null;
  }
}

export function updateUrlUsername(username: string | null): void {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  try {
    const url = new URL(window.location.href);
    if (username && isValidUsername(username)) {
      url.searchParams.set('user', normalizeUsername(username));
    } else {
      url.searchParams.delete('user');
      url.searchParams.delete('profile');
    }
    window.history.replaceState(null, '', url.toString());
  } catch {
    // Ignore URL update errors
  }
}

export function buildProfileShareUrl(username: string): string {
  const norm = normalizeUsername(username);
  if (typeof window === 'undefined') return `?user=${encodeURIComponent(norm)}`;
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('user', norm);
    url.searchParams.delete('profile');
    return url.toString();
  } catch {
    return `?user=${encodeURIComponent(norm)}`;
  }
}

function getProfileStorageKey(username: string): string {
  return `${PROFILE_KEY_PREFIX}${normalizeUsername(username)}:v1`;
}

export function listLocalProfileSummaries(
  storageOverride?: StorageLike | null
): UserProfileSummary[] {
  const storage = getStorage(storageOverride);
  if (!storage) return [];
  try {
    const raw = storage.getItem(PROFILES_INDEX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is UserProfileSummary =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as UserProfileSummary).username === 'string' &&
          isValidUsername((item as UserProfileSummary).username)
      )
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  } catch {
    return [];
  }
}

function upsertLocalProfileIndex(
  summary: UserProfileSummary,
  storageOverride?: StorageLike | null
): void {
  const storage = getStorage(storageOverride);
  if (!storage) return;
  try {
    const current = listLocalProfileSummaries(storage).filter(
      (s) => s.username !== summary.username
    );
    current.unshift(summary);
    storage.setItem(PROFILES_INDEX_STORAGE_KEY, JSON.stringify(current.slice(0, 64)));
  } catch {
    // Ignore quota errors
  }
}

export function saveLocalProfile(
  profile: UserProfileData,
  storageOverride?: StorageLike | null
): boolean {
  const storage = getStorage(storageOverride);
  if (!storage) return false;
  const norm = normalizeUsername(profile.username);
  if (!isValidUsername(norm)) return false;

  const normalizedProfile: UserProfileData = {
    ...profile,
    version: 2,
    username: norm,
    displayName: profile.displayName?.trim() || norm,
    avatarColor: profile.avatarColor || getAvatarColor(norm),
  };

  const summary: UserProfileSummary = {
    username: norm,
    displayName: normalizedProfile.displayName,
    avatarColor: normalizedProfile.avatarColor,
    updatedAt: normalizedProfile.updatedAt,
    source: 'local',
  };

  try {
    const serialized = JSON.stringify(normalizedProfile);
    if (serialized.length <= MAX_PROFILE_LOCAL_CHARS) {
      storage.setItem(getProfileStorageKey(norm), serialized);
      upsertLocalProfileIndex(summary, storage);
      return true;
    }

    // Compact large trade/run/order history if near localStorage limit while keeping all settings & drawings
    const compact: UserProfileData = {
      ...normalizedProfile,
      closedTrades: normalizedProfile.closedTrades.slice(0, 200),
      orderHistory: Array.isArray(normalizedProfile.orderHistory)
        ? normalizedProfile.orderHistory.slice(0, 150)
        : [],
      savedRuns: normalizedProfile.savedRuns.slice(0, 10),
    };
    const compactSerialized = JSON.stringify(compact);
    if (compactSerialized.length <= MAX_PROFILE_LOCAL_CHARS) {
      storage.setItem(getProfileStorageKey(norm), compactSerialized);
      upsertLocalProfileIndex(summary, storage);
      return true;
    }

    // Ultra-compact fallback: preserve settings, indicators, templates, and drawings.
    // Full notebookPages are always stored safely in IndexedDB (100+ MB capacity), so if
    // large notes push localStorage past its ~5 MB quota, omit them ONLY from the localStorage mirror.
    const minimal: UserProfileData = {
      ...compact,
      closedTrades: compact.closedTrades.slice(0, 50),
      orderHistory: [],
      savedRuns: compact.savedRuns.slice(0, 3),
    };
    const minimalSerialized = JSON.stringify(minimal);
    if (minimalSerialized.length <= MAX_PROFILE_LOCAL_CHARS) {
      storage.setItem(getProfileStorageKey(norm), minimalSerialized);
      upsertLocalProfileIndex(summary, storage);
      return true;
    }

    const { notebookPages: _omitNotesForLs, ...withoutHeavyNotes } = minimal;
    const idbBackedMirror = {
      ...withoutHeavyNotes,
      notebookStoredInIdb: true,
    };
    const mirrorSerialized = JSON.stringify(idbBackedMirror);
    if (mirrorSerialized.length <= MAX_PROFILE_LOCAL_CHARS) {
      storage.setItem(getProfileStorageKey(norm), mirrorSerialized);
      upsertLocalProfileIndex(summary, storage);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function loadLocalProfile(
  username: string,
  storageOverride?: StorageLike | null
): UserProfileData | null {
  const storage = getStorage(storageOverride);
  if (!storage) return null;
  const norm = normalizeUsername(username);
  if (!isValidUsername(norm)) return null;
  try {
    const raw = storage.getItem(getProfileStorageKey(norm));
    if (!raw) return null;
    return validateProfilePayload(JSON.parse(raw), norm);
  } catch {
    return null;
  }
}

export function deleteLocalProfile(
  username: string,
  storageOverride?: StorageLike | null
): void {
  const storage = getStorage(storageOverride);
  if (!storage) return;
  const norm = normalizeUsername(username);
  if (!isValidUsername(norm)) return;
  try {
    storage.removeItem(getProfileStorageKey(norm));
    const nextIndex = listLocalProfileSummaries(storage).filter((s) => s.username !== norm);
    storage.setItem(PROFILES_INDEX_STORAGE_KEY, JSON.stringify(nextIndex));
  } catch {
    // Ignore errors
  }
}

export function validateProfilePayload(
  raw: unknown,
  fallbackUsername?: string
): UserProfileData | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<UserProfileData> & {
    notebookPagesCompressed?: unknown;
    notebookStoredInIdb?: unknown;
  };
  const uname = normalizeUsername(String(obj.username ?? fallbackUsername ?? ''));
  if (!isValidUsername(uname)) return null;
  if (!Array.isArray(obj.panes) || obj.panes.length === 0) return null;

  const {
    notebookPagesCompressed,
    notebookStoredInIdb: _dropIdbFlag,
    ...cleanRest
  } = obj;

  const resolvedNotebookPages = Array.isArray(obj.notebookPages)
    ? sanitizeNotebookPagesForSync(obj.notebookPages)
    : decompressNotebookPages(notebookPagesCompressed);

  return {
    ...(cleanRest as UserProfileData),
    version: 2,
    username: uname,
    displayName: typeof obj.displayName === 'string' && obj.displayName.trim() ? obj.displayName.trim() : uname,
    avatarColor:
      typeof obj.avatarColor === 'string' && obj.avatarColor.startsWith('#')
        ? obj.avatarColor
        : getAvatarColor(uname),
    updatedAt: typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : Date.now(),
    orderPanelPrefs: {
      ...DEFAULT_ORDER_PANEL_PREFS,
      ...(obj.orderPanelPrefs && typeof obj.orderPanelPrefs === 'object' && !Array.isArray(obj.orderPanelPrefs)
        ? obj.orderPanelPrefs
        : {}),
    },
    alerts: Array.isArray(obj.alerts) ? obj.alerts : [],
    drawings: Array.isArray(obj.drawings) ? obj.drawings : [],
    drawingTemplates: Array.isArray(obj.drawingTemplates) ? obj.drawingTemplates : [],
    chartTemplates: Array.isArray(obj.chartTemplates) ? obj.chartTemplates : [],
    positions: Array.isArray(obj.positions) ? obj.positions : [],
    pendingOrders: Array.isArray(obj.pendingOrders) ? obj.pendingOrders : [],
    closedTrades: Array.isArray(obj.closedTrades) ? obj.closedTrades : [],
    savedRuns: Array.isArray(obj.savedRuns) ? obj.savedRuns : [],
    replayedWindows: Array.isArray(obj.replayedWindows) ? obj.replayedWindows : [],
    checklistItems: Array.isArray(obj.checklistItems) ? obj.checklistItems : [],
    selectedChecklistIds: Array.isArray(obj.selectedChecklistIds) ? obj.selectedChecklistIds : [],
    ...(resolvedNotebookPages
      ? { notebookPages: resolvedNotebookPages }
      : {}),
    ...(typeof obj.activeNotebookPageId === 'string' || obj.activeNotebookPageId === null
      ? { activeNotebookPageId: obj.activeNotebookPageId }
      : {}),
  };
}

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`).join(',')}}`;
}

/**
 * Deterministic fingerprint of a profile ignoring `updatedAt` and object key order
 * (Postgres `jsonb` reorders keys), so we skip redundant remote writes.
 */
export function computeProfileContentSignature(profile: UserProfileData): string {
  const { updatedAt: _drop, ...stable } = profile;
  const str = canonicalStringify(stable);
  let h1 = 0x811c9dc5;
  let h2 = 0xdeadbeef;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ ch, 0x85ebca6b);
  }
  return `${str.length}:${(h1 >>> 0).toString(16)}:${(h2 >>> 0).toString(16)}`;
}
