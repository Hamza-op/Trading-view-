import type {
  UserProfileData,
  UserProfileSummary,
} from './types';
import { persistence } from './db';
import { isStaticHostingMode } from './marketClient';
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

const lastSyncedSignatureCache = new Map<string, string>();

let serverApiAvailable: boolean | null = null;
let serverApiCheckedAt = 0;
const SERVER_RETRY_MS = 30_000;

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

  // 2. Local Express server profiles (when running self-hosted/dev)
  const serverOk = await checkServerProfilesApi();
  if (serverOk) {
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
 * Loads the freshest copy of `username` across LocalStorage, IndexedDB, and the local Express server.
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
      ? localIdb.updatedAt > localLs.updatedAt
        ? localIdb
        : localLs
      : localLs ?? localIdb;
  let bestSource: 'local' | 'server' | null = best ? 'local' : null;

  // Check local Express server
  if (await checkServerProfilesApi()) {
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
 * Persists a profile immediately to browser localStorage + IndexedDB.
 * Returns whether localStorage accepted the payload (IndexedDB always attempts full write).
 */
export function saveProfileLocally(profile: UserProfileData): boolean {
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
 * never reads stale state while an older PUT is still completing.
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
 * Syncs a profile to the local Express server when available (serialized per username).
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

    if (await checkServerProfilesApi()) {
      if (unchanged) {
        return { status: 'synced_server' as const };
      }
      try {
        const query = options?.force ? '?force=1' : '';
        const res = await fetch(`/api/profiles/${encodeURIComponent(norm)}${query}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(profile),
          keepalive: Boolean(options?.keepalive),
        });
        if (res.ok) {
          lastSyncedSignatureCache.set(norm, sig);
          return { status: 'synced_server' as const };
        }
        if (res.status === 409) {
          return {
            status: 'error' as const,
            message: 'Newer profile exists on server — refresh to avoid overwriting',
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
  if (await checkServerProfilesApi()) {
    try {
      await fetch(`/api/profiles/${encodeURIComponent(norm)}`, { method: 'DELETE' });
    } catch {
      // Ignore offline server delete errors
    }
  }
  lastSyncedSignatureCache.delete(norm);
}
