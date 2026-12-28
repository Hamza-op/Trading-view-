import type {
  UserProfileData,
  UserProfileSummary,
} from './types';
import { persistence } from './db';
import { requestPersistentBrowserStorage } from './browserStorage';
import { isStaticHostingMode } from './marketClient';
import {
  NOTEBOOK_COMPRESS_THRESHOLD_CHARS,
  compressNotebookPages,
  decompressNotebookPages,
} from './notebookTemplates';
import {
  computeProfileContentSignature,
  deleteLocalProfile,
  getAvatarColor,
  isValidUsername,
  listLocalProfileSummaries,
  loadLocalProfile,
  normalizeUsername,
  saveLocalProfile,
  validateProfilePayload,
} from './profileStorage';

export interface SupabaseProfileConfig {
  url: string;
  apiKey: string;
}

interface SupabaseProfileRow {
  username: string;
  display_name?: string;
  avatar_color?: string;
  version?: number;
  updated_at: number | string;
  settings?: Record<string, unknown> | null;
  profile_state?: SupabaseProfileStateRow | SupabaseProfileStateRow[] | null;
}

interface SupabaseProfileStateRow {
  username?: string;
  drawings?: unknown[];
  positions?: unknown[];
  pending_orders?: unknown[];
  closed_trades?: unknown[];
  order_history?: unknown[];
  saved_runs?: unknown[];
  updated_at?: number | string;
}

const KEEPALIVE_MAX_BYTES = 60_000;
const CONFLICT_MESSAGE = 'Newer profile exists on server — refresh to avoid overwriting';

const lastSyncedSignatureCache = new Map<string, string>();

let serverApiAvailable: boolean | null = null;
let serverApiCheckedAt = 0;
const SERVER_RETRY_MS = 30_000;

let supabaseConfigOverride: SupabaseProfileConfig | null | undefined = undefined;
let warnedSecretKey = false;

/**
 * Overrides Supabase config for unit tests. Pass `undefined` to restore env lookup.
 */
export function setSupabaseConfigOverride(config: SupabaseProfileConfig | null | undefined): void {
  supabaseConfigOverride = config;
}

/**
 * Clears in-memory sync signature and Express availability caches (useful for tests).
 */
export function resetProfileSyncCaches(): void {
  lastSyncedSignatureCache.clear();
  serverApiAvailable = null;
  serverApiCheckedAt = 0;
  warnedSecretKey = false;
}

export function getSupabaseConfig(): SupabaseProfileConfig | null {
  if (supabaseConfigOverride !== undefined) {
    return supabaseConfigOverride;
  }

  let envUrl = '';
  let envPublishableKey = '';
  let envAnonKey = '';

  try {
    const metaEnv = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;
    if (metaEnv) {
      envUrl = metaEnv.VITE_SUPABASE_URL ?? '';
      envPublishableKey = metaEnv.VITE_SUPABASE_PUBLISHABLE_KEY ?? '';
      envAnonKey = metaEnv.VITE_SUPABASE_ANON_KEY ?? '';
    }
  } catch {
    // Non-Vite runtime without import.meta.env
  }

  if (!envUrl && typeof process !== 'undefined' && process.env) {
    envUrl = process.env.VITE_SUPABASE_URL ?? '';
    envPublishableKey = envPublishableKey || process.env.VITE_SUPABASE_PUBLISHABLE_KEY || '';
    envAnonKey = envAnonKey || process.env.VITE_SUPABASE_ANON_KEY || '';
  }

  const url = envUrl.trim().replace(/\/+$/, '');
  const apiKey = (envPublishableKey || envAnonKey).trim();
  if (!url || !apiKey) return null;

  // Guard against accidentally shipping a Supabase secret/service_role key in frontend env vars.
  if (apiKey.startsWith('sb_secret_')) {
    if (!warnedSecretKey) {
      warnedSecretKey = true;
      console.error(
        '[QuantReplay] Refusing to use a Supabase secret key in browser code. Use VITE_SUPABASE_PUBLISHABLE_KEY instead.'
      );
    }
    return null;
  }

  return { url, apiKey };
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseConfig() !== null;
}

/**
 * Builds PostgREST headers using ONLY `apikey` (never `Authorization: Bearer`)
 * so modern `sb_publishable_*` keys work without triggering JWT verification failures.
 */
function buildSupabaseHeaders(
  apiKey: string,
  extra?: Record<string, string>
): Record<string, string> {
  return {
    apikey: apiKey,
    ...extra,
  };
}

function canUseKeepalive(body: string, requested?: boolean): boolean {
  if (!requested) return false;
  try {
    return new TextEncoder().encode(body).byteLength <= KEEPALIVE_MAX_BYTES;
  } catch {
    return body.length <= KEEPALIVE_MAX_BYTES;
  }
}

export function splitProfileForSupabase(profile: UserProfileData): {
  profileRow: {
    username: string;
    display_name: string;
    avatar_color: string;
    version: number;
    updated_at: number;
    settings: Record<string, unknown>;
  };
  stateRow: {
    username: string;
    drawings: UserProfileData['drawings'];
    positions: UserProfileData['positions'];
    pending_orders: UserProfileData['pendingOrders'];
    closed_trades: UserProfileData['closedTrades'];
    order_history: NonNullable<UserProfileData['orderHistory']>;
    saved_runs: UserProfileData['savedRuns'];
    updated_at: number;
  };
} {
  const norm = normalizeUsername(profile.username);
  const updatedAt = Number.isFinite(profile.updatedAt) ? Math.max(0, Math.trunc(profile.updatedAt)) : Date.now();
  const {
    username: _username,
    displayName,
    avatarColor,
    version,
    updatedAt: _updatedAt,
    drawings,
    positions,
    pendingOrders,
    closedTrades,
    orderHistory,
    savedRuns,
    ...settings
  } = profile;

  const settingsObj: Record<string, unknown> = { ...(settings as Record<string, unknown>) };
  if (Array.isArray(profile.notebookPages) && profile.notebookPages.length > 0) {
    try {
      const rawLen = JSON.stringify(profile.notebookPages).length;
      if (rawLen >= NOTEBOOK_COMPRESS_THRESHOLD_CHARS) {
        settingsObj.notebookPagesCompressed = compressNotebookPages(profile.notebookPages);
        delete settingsObj.notebookPages;
      }
    } catch {
      // Keep raw notebookPages if compression unexpectedly fails
    }
  }

  return {
    profileRow: {
      username: norm,
      display_name: displayName?.trim() || norm,
      avatar_color: avatarColor || getAvatarColor(norm),
      version: Number.isFinite(version) && version >= 1 ? Math.trunc(version) : 2,
      updated_at: updatedAt,
      settings: settingsObj,
    },
    stateRow: {
      username: norm,
      drawings: Array.isArray(drawings) ? drawings : [],
      positions: Array.isArray(positions) ? positions : [],
      pending_orders: Array.isArray(pendingOrders) ? pendingOrders : [],
      closed_trades: Array.isArray(closedTrades) ? closedTrades : [],
      order_history: Array.isArray(orderHistory) ? orderHistory : [],
      saved_runs: Array.isArray(savedRuns) ? savedRuns : [],
      updated_at: updatedAt,
    },
  };
}

export function mergeProfileFromSupabase(
  row: SupabaseProfileRow,
  fallbackUsername?: string
): UserProfileData | null {
  if (!row || typeof row !== 'object') return null;
  const stateRaw = Array.isArray(row.profile_state)
    ? row.profile_state[0]
    : row.profile_state;
  const rawSettingsObj =
    row.settings && typeof row.settings === 'object' && !Array.isArray(row.settings)
      ? row.settings
      : {};
  const { notebookPagesCompressed, ...settingsObj } = rawSettingsObj;
  const decompressedNotebook =
    !Array.isArray(settingsObj.notebookPages) && notebookPagesCompressed
      ? decompressNotebookPages(notebookPagesCompressed)
      : null;
  const parsedUpdatedAt = Number(row.updated_at);

  const candidate = {
    ...settingsObj,
    ...(decompressedNotebook ? { notebookPages: decompressedNotebook } : {}),
    version: typeof row.version === 'number' ? row.version : 2,
    username: row.username ?? fallbackUsername ?? '',
    displayName: row.display_name,
    avatarColor: row.avatar_color,
    updatedAt: Number.isFinite(parsedUpdatedAt) ? parsedUpdatedAt : Date.now(),
    drawings: Array.isArray(stateRaw?.drawings) ? stateRaw.drawings : [],
    positions: Array.isArray(stateRaw?.positions) ? stateRaw.positions : [],
    pendingOrders: Array.isArray(stateRaw?.pending_orders) ? stateRaw.pending_orders : [],
    closedTrades: Array.isArray(stateRaw?.closed_trades) ? stateRaw.closed_trades : [],
    orderHistory: Array.isArray(stateRaw?.order_history) ? stateRaw.order_history : [],
    savedRuns: Array.isArray(stateRaw?.saved_runs) ? stateRaw.saved_runs : [],
  };

  return validateProfilePayload(candidate, fallbackUsername);
}

async function listSupabaseProfiles(config: SupabaseProfileConfig): Promise<{
  profiles: UserProfileSummary[];
  ok: boolean;
}> {
  const endpoint =
    `${config.url}/rest/v1/profiles` +
    `?select=username,display_name,avatar_color,updated_at&order=updated_at.desc`;
  const res = await fetch(endpoint, {
    method: 'GET',
    headers: buildSupabaseHeaders(config.apiKey),
    cache: 'no-store',
  });
  if (!res.ok) {
    return { profiles: [], ok: false };
  }
  const rows = (await res.json()) as SupabaseProfileRow[];
  if (!Array.isArray(rows)) {
    return { profiles: [], ok: false };
  }
  const profiles: UserProfileSummary[] = [];
  for (const row of rows) {
    const norm = normalizeUsername(String(row.username ?? ''));
    if (!isValidUsername(norm)) continue;
    const updatedAt = Number(row.updated_at);
    profiles.push({
      username: norm,
      displayName: row.display_name?.trim() || norm,
      avatarColor: row.avatar_color || getAvatarColor(norm),
      updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
      source: 'server',
    });
  }
  return { profiles, ok: true };
}

async function loadSupabaseProfile(
  config: SupabaseProfileConfig,
  username: string
): Promise<UserProfileData | null> {
  const norm = normalizeUsername(username);
  const select =
    'username,display_name,avatar_color,version,updated_at,settings,' +
    'profile_state(drawings,positions,pending_orders,closed_trades,order_history,saved_runs,updated_at)';
  const endpoint =
    `${config.url}/rest/v1/profiles` +
    `?username=eq.${encodeURIComponent(norm)}&select=${encodeURIComponent(select)}`;
  const res = await fetch(endpoint, {
    method: 'GET',
    headers: buildSupabaseHeaders(config.apiKey),
    cache: 'no-store',
  });
  if (!res.ok) return null;
  const rows = (await res.json()) as SupabaseProfileRow[];
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return mergeProfileFromSupabase(rows[0], norm);
}

async function syncProfileToSupabase(
  config: SupabaseProfileConfig,
  profile: UserProfileData,
  options?: { force?: boolean; keepalive?: boolean }
): Promise<{
  status: 'synced_server' | 'error';
  message?: string;
}> {
  const norm = normalizeUsername(profile.username);
  const { profileRow, stateRow } = splitProfileForSupabase(profile);
  const profileBody = JSON.stringify(profileRow);
  const stateBody = JSON.stringify(stateRow);
  const profileKeepalive = canUseKeepalive(profileBody, options?.keepalive);
  const stateKeepalive = canUseKeepalive(stateBody, options?.keepalive);
  const encodedUser = encodeURIComponent(norm);

  if (options?.force) {
    const upsertProfileRes = await fetch(
      `${config.url}/rest/v1/profiles?on_conflict=username`,
      {
        method: 'POST',
        headers: buildSupabaseHeaders(config.apiKey, {
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal',
        }),
        body: profileBody,
        keepalive: profileKeepalive,
      }
    );
    if (!upsertProfileRes.ok) {
      return {
        status: 'error',
        message: `Supabase profile save failed (HTTP ${upsertProfileRes.status})`,
      };
    }
  } else {
    // Optimistic concurrency check on updated_at (epoch ms)
    const checkRes = await fetch(
      `${config.url}/rest/v1/profiles?username=eq.${encodedUser}&select=updated_at`,
      {
        method: 'GET',
        headers: buildSupabaseHeaders(config.apiKey),
        cache: 'no-store',
      }
    );
    if (!checkRes.ok) {
      return {
        status: 'error',
        message: `Supabase check failed (HTTP ${checkRes.status})`,
      };
    }
    const existingRows = (await checkRes.json()) as Array<{ updated_at: number | string }>;
    if (Array.isArray(existingRows) && existingRows.length > 0) {
      const serverUpdatedAt = Number(existingRows[0].updated_at);
      if (Number.isFinite(serverUpdatedAt) && serverUpdatedAt > profileRow.updated_at) {
        return { status: 'error', message: CONFLICT_MESSAGE };
      }

      const patchRes = await fetch(
        `${config.url}/rest/v1/profiles?username=eq.${encodedUser}&updated_at=lte.${profileRow.updated_at}`,
        {
          method: 'PATCH',
          headers: buildSupabaseHeaders(config.apiKey, {
            'Content-Type': 'application/json',
            Prefer: 'return=representation',
          }),
          body: profileBody,
          keepalive: profileKeepalive,
        }
      );
      if (!patchRes.ok) {
        return {
          status: 'error',
          message: `Supabase profile update failed (HTTP ${patchRes.status})`,
        };
      }
      const updatedRows = (await patchRes.json()) as unknown[];
      if (!Array.isArray(updatedRows) || updatedRows.length === 0) {
        return { status: 'error', message: CONFLICT_MESSAGE };
      }
    } else {
      const insertRes = await fetch(`${config.url}/rest/v1/profiles`, {
        method: 'POST',
        headers: buildSupabaseHeaders(config.apiKey, {
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        }),
        body: profileBody,
        keepalive: profileKeepalive,
      });
      if (insertRes.status === 409) {
        // Another client created the profile between GET and POST — retry conditional PATCH.
        const retryPatch = await fetch(
          `${config.url}/rest/v1/profiles?username=eq.${encodedUser}&updated_at=lte.${profileRow.updated_at}`,
          {
            method: 'PATCH',
            headers: buildSupabaseHeaders(config.apiKey, {
              'Content-Type': 'application/json',
              Prefer: 'return=representation',
            }),
            body: profileBody,
            keepalive: profileKeepalive,
          }
        );
        if (!retryPatch.ok) {
          return {
            status: 'error',
            message: `Supabase profile update failed (HTTP ${retryPatch.status})`,
          };
        }
        const retryRows = (await retryPatch.json()) as unknown[];
        if (!Array.isArray(retryRows) || retryRows.length === 0) {
          return { status: 'error', message: CONFLICT_MESSAGE };
        }
      } else if (!insertRes.ok) {
        return {
          status: 'error',
          message: `Supabase profile insert failed (HTTP ${insertRes.status})`,
        };
      }
    }
  }

  const upsertStateRes = await fetch(
    `${config.url}/rest/v1/profile_state?on_conflict=username`,
    {
      method: 'POST',
      headers: buildSupabaseHeaders(config.apiKey, {
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      }),
      body: stateBody,
      keepalive: stateKeepalive,
    }
  );
  if (!upsertStateRes.ok) {
    return {
      status: 'error',
      message: `Supabase profile state save failed (HTTP ${upsertStateRes.status})`,
    };
  }

  return { status: 'synced_server' };
}

async function deleteSupabaseProfile(
  config: SupabaseProfileConfig,
  username: string
): Promise<boolean> {
  const norm = normalizeUsername(username);
  // Deleting from public.profiles cascades automatically to public.profile_state.
  const res = await fetch(
    `${config.url}/rest/v1/profiles?username=eq.${encodeURIComponent(norm)}`,
    {
      method: 'DELETE',
      headers: buildSupabaseHeaders(config.apiKey),
    }
  );
  return res.ok;
}

async function checkServerProfilesApi(): Promise<boolean> {
  if (isStaticHostingMode()) {
    serverApiAvailable = false;
    return false;
  }
  if (serverApiAvailable === true) return true;
  if (serverApiAvailable === false && Date.now() - serverApiCheckedAt < SERVER_RETRY_MS) {
    return false;
  }
  serverApiCheckedAt = Date.now();
  try {
    const res = await fetch('/api/profiles', { cache: 'no-store' });
    const ct = res.headers.get('content-type') || '';
    serverApiAvailable = res.ok && ct.includes('application/json');
    return serverApiAvailable;
  } catch {
    serverApiAvailable = false;
    return false;
  }
}

export async function listAllAvailableProfiles(): Promise<{
  profiles: UserProfileSummary[];
  serverAvailable: boolean;
}> {
  const byName = new Map<string, UserProfileSummary>();

  // 1. Local localStorage + IndexedDB profiles
  const localIndex = listLocalProfileSummaries();
  for (const item of localIndex) {
    byName.set(item.username, { ...item, source: 'local' });
  }
  try {
    const idbProfiles = await persistence.listProfiles();
    for (const p of idbProfiles) {
      const norm = normalizeUsername(p.username);
      if (!isValidUsername(norm)) continue;
      const existing = byName.get(norm);
      if (!existing || (p.updatedAt ?? 0) >= existing.updatedAt) {
        byName.set(norm, {
          username: norm,
          displayName: p.displayName || norm,
          avatarColor: p.avatarColor || getAvatarColor(norm),
          updatedAt: p.updatedAt ?? 0,
          source: 'local',
        });
      }
    }
  } catch {
    // Ignore IDB errors
  }

  // 2. Supabase cloud profiles (preferred when configured)
  const supabaseConfig = getSupabaseConfig();
  let remoteOk = false;
  if (supabaseConfig) {
    try {
      const res = await listSupabaseProfiles(supabaseConfig);
      if (res.ok) {
        remoteOk = true;
        for (const sp of res.profiles) {
          const prev = byName.get(sp.username);
          const pickRemoteMeta = !prev || sp.updatedAt >= prev.updatedAt;
          byName.set(sp.username, {
            username: sp.username,
            displayName: pickRemoteMeta
              ? sp.displayName || prev?.displayName || sp.username
              : prev.displayName || sp.displayName || sp.username,
            avatarColor: pickRemoteMeta
              ? sp.avatarColor || prev?.avatarColor || getAvatarColor(sp.username)
              : prev.avatarColor || sp.avatarColor || getAvatarColor(sp.username),
            updatedAt: Math.max(sp.updatedAt ?? 0, prev?.updatedAt ?? 0),
            source: prev ? 'both' : 'server',
          });
        }
      }
    } catch {
      // Offline / unreachable; fall back to local Express API below
    }
  }

  // 3. Local Express server profiles (self-hosted/dev fallback)
  let serverOk = remoteOk;
  if (!remoteOk && (await checkServerProfilesApi())) {
    serverOk = true;
    try {
      const res = await fetch('/api/profiles', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as { profiles?: UserProfileSummary[] };
        for (const sp of data.profiles ?? []) {
          const norm = normalizeUsername(sp.username);
          if (!isValidUsername(norm)) continue;
          const prev = byName.get(norm);
          byName.set(norm, {
            username: norm,
            displayName: sp.displayName || prev?.displayName || norm,
            avatarColor: sp.avatarColor || prev?.avatarColor || getAvatarColor(norm),
            updatedAt: Math.max(sp.updatedAt ?? 0, prev?.updatedAt ?? 0),
            source: prev ? 'both' : 'server',
          });
        }
      }
    } catch {
      // Ignore server errors
    }
  }

  const profiles = Array.from(byName.values()).sort((a, b) => {
    if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
    return a.username.localeCompare(b.username);
  });

  return { profiles, serverAvailable: serverOk };
}

/**
 * Loads the freshest copy of `username` across localStorage, IndexedDB,
 * Supabase cloud sync (when configured), and the local Express server fallback.
 */
export async function loadFreshestProfile(
  username: string
): Promise<{
  profile: UserProfileData | null;
  source: 'local' | 'server' | null;
}> {
  const norm = normalizeUsername(username);
  if (!isValidUsername(norm)) {
    return { profile: null, source: null };
  }

  const localLs = loadLocalProfile(norm);
  let localIdb: UserProfileData | null = null;
  try {
    const rawIdb = await persistence.loadProfile(norm);
    localIdb = rawIdb ? validateProfilePayload(rawIdb, norm) : null;
  } catch {
    localIdb = null;
  }

  let best: UserProfileData | null =
    localLs && localIdb
      ? localIdb.updatedAt >= localLs.updatedAt
        ? localIdb
        : !localLs.notebookPages && localIdb.notebookPages
          ? { ...localLs, notebookPages: localIdb.notebookPages }
          : localLs
      : localLs ?? localIdb;
  let bestSource: 'local' | 'server' | null = best ? 'local' : null;

  // Check Supabase cloud profiles first
  const supabaseConfig = getSupabaseConfig();
  let supabaseChecked = false;
  if (supabaseConfig) {
    try {
      const remoteProfile = await loadSupabaseProfile(supabaseConfig, norm);
      supabaseChecked = true;
      if (remoteProfile && (!best || remoteProfile.updatedAt > best.updatedAt)) {
        best = remoteProfile;
        bestSource = 'server';
      }
      if (remoteProfile) {
        const sSig = computeProfileContentSignature(remoteProfile);
        if (best === remoteProfile || (best && computeProfileContentSignature(best) === sSig)) {
          lastSyncedSignatureCache.set(norm, sSig);
        }
      }
    } catch {
      // Offline / network error; fall back to local Express server
    }
  }

  // Fallback to local Express server when Supabase is not configured or unreachable
  if (!supabaseChecked && (await checkServerProfilesApi())) {
    try {
      const res = await fetch(`/api/profiles/${encodeURIComponent(norm)}`, { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as { profile?: unknown };
        const serverProfile = validateProfilePayload(data.profile, norm);
        if (serverProfile && (!best || serverProfile.updatedAt > best.updatedAt)) {
          best = serverProfile;
          bestSource = 'server';
        }
        if (serverProfile) {
          const sSig = computeProfileContentSignature(serverProfile);
          if (best === serverProfile || (best && computeProfileContentSignature(best) === sSig)) {
            lastSyncedSignatureCache.set(norm, sSig);
          }
        }
      }
    } catch {
      // Ignore server errors
    }
  }

  if (best) {
    saveLocalProfile(best);
    void persistence.saveProfile(norm, best);
  }

  return { profile: best, source: bestSource };
}

/**
 * Persists a profile immediately to browser localStorage + IndexedDB (full extended storage).
 * Returns whether localStorage accepted the payload (IndexedDB always writes the full profile).
 */
export function saveProfileLocally(profile: UserProfileData): boolean {
  void requestPersistentBrowserStorage();
  const lsOk = saveLocalProfile(profile);
  void persistence.saveProfile(profile.username, profile);
  return lsOk;
}

const syncQueues = new Map<string, Promise<unknown>>();

function runSerialized<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = syncQueues.get(key) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  syncQueues.set(key, next);
  void next.finally(() => {
    if (syncQueues.get(key) === next) {
      syncQueues.delete(key);
    }
  });
  return next;
}

/**
 * Awaits any in-flight remote sync for a username so switching profiles back-and-forth
 * never reads stale state while an older PUT/PATCH is still completing.
 */
export async function awaitPendingProfileSync(username: string): Promise<void> {
  const norm = normalizeUsername(username);
  if (!isValidUsername(norm)) return;
  const pending = syncQueues.get(norm);
  if (pending) {
    await pending.catch(() => {});
  }
}

/**
 * Syncs a profile to Supabase (when configured) or falls back to the local Express server.
 * Operations are serialized per username with optimistic concurrency on `updated_at`.
 * Skips redundant writes when content hasn't changed (unless `force` is true).
 */
export function syncProfileRemotely(
  profile: UserProfileData,
  options?: { force?: boolean; keepalive?: boolean }
): Promise<{
  status: 'local' | 'synced_server' | 'error';
  message?: string;
}> {
  const norm = normalizeUsername(profile.username);
  if (!isValidUsername(norm)) {
    return Promise.resolve({ status: 'local' });
  }

  return runSerialized(norm, async () => {
    const sig = computeProfileContentSignature(profile);
    const unchanged = !options?.force && lastSyncedSignatureCache.get(norm) === sig;

    const supabaseConfig = getSupabaseConfig();
    if (supabaseConfig) {
      if (unchanged) {
        return { status: 'synced_server' as const };
      }
      try {
        const res = await syncProfileToSupabase(supabaseConfig, profile, options);
        if (res.status === 'synced_server') {
          lastSyncedSignatureCache.set(norm, sig);
        }
        return res;
      } catch {
        // Network error talking to Supabase — try local Express server fallback before staying local
      }
    }

    if (await checkServerProfilesApi()) {
      if (unchanged) {
        return { status: 'synced_server' as const };
      }
      try {
        const query = options?.force ? '?force=1' : '';
        const body = JSON.stringify(profile);
        const res = await fetch(`/api/profiles/${encodeURIComponent(norm)}${query}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body,
          keepalive: canUseKeepalive(body, options?.keepalive),
        });
        if (res.ok) {
          lastSyncedSignatureCache.set(norm, sig);
          return { status: 'synced_server' as const };
        }
        if (res.status === 409) {
          return {
            status: 'error' as const,
            message: CONFLICT_MESSAGE,
          };
        }
      } catch {
        // Server offline; stay saved locally
      }
    }

    return { status: 'local' as const };
  });
}

export async function removeProfileLocally(username: string): Promise<void> {
  const norm = normalizeUsername(username);
  deleteLocalProfile(norm);
  await persistence.deleteProfile(norm);

  const supabaseConfig = getSupabaseConfig();
  if (supabaseConfig && isValidUsername(norm)) {
    try {
      await deleteSupabaseProfile(supabaseConfig, norm);
    } catch {
      // Ignore offline Supabase delete errors
    }
  }

  if (await checkServerProfilesApi()) {
    try {
      await fetch(`/api/profiles/${encodeURIComponent(norm)}`, { method: 'DELETE' });
    } catch {
      // Ignore offline server delete errors
    }
  }
  lastSyncedSignatureCache.delete(norm);
}
