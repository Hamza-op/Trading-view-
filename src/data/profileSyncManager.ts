import type {
  GitHubSyncConfig,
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
import {
  fetchGitHubProfile,
  listGitHubProfiles,
  loadGitHubSyncConfig,
  saveGitHubProfile,
} from './githubSync';

const githubShaCache = new Map<string, string>();
const lastSyncedSignatureCache = new Map<string, string>();

function makeProfileCacheKey(cfg: GitHubSyncConfig, username: string): string {
  const owner = (cfg.owner || '').trim().toLowerCase();
  const repo = (cfg.repo || '').trim().toLowerCase();
  const branch = (cfg.branch || 'profiles-data').trim().toLowerCase();
  return `${owner}/${repo}@${branch}:${username}`;
}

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

export async function listAllAvailableProfiles(
  ghConfig?: GitHubSyncConfig
): Promise<{
  profiles: UserProfileSummary[];
  serverAvailable: boolean;
  githubError?: string;
}> {
  const cfg = ghConfig ?? loadGitHubSyncConfig();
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

  // 3. GitHub repo `profiles-data` branch (public read works with zero token!)
  let githubError: string | undefined;
  if (cfg.owner.trim() && cfg.repo.trim()) {
    const ghList = await listGitHubProfiles(cfg);
    if (ghList.error) {
      githubError = ghList.error;
    }
    for (const entry of ghList.entries) {
      if (entry.sha) githubShaCache.set(makeProfileCacheKey(cfg, entry.username), entry.sha);
      const prev = byName.get(entry.username);
      byName.set(entry.username, {
        username: entry.username,
        displayName: prev?.displayName || entry.username,
        avatarColor: prev?.avatarColor || getAvatarColor(entry.username),
        updatedAt: prev?.updatedAt ?? 0,
        source: prev ? 'both' : 'github',
      });
    }
  }

  const profiles = Array.from(byName.values()).sort((a, b) => {
    if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
    return a.username.localeCompare(b.username);
  });

  return { profiles, serverAvailable: serverOk, githubError };
}

/**
 * Loads the freshest copy of `username` across LocalStorage, IndexedDB, local Express server, and GitHub.
 */
export async function loadFreshestProfile(
  username: string,
  ghConfig?: GitHubSyncConfig
): Promise<{
  profile: UserProfileData | null;
  source: 'local' | 'server' | 'github' | null;
  githubError?: string;
}> {
  const norm = normalizeUsername(username);
  if (!isValidUsername(norm)) {
    return { profile: null, source: null };
  }
  const cfg = ghConfig ?? loadGitHubSyncConfig();
  const cacheKey = makeProfileCacheKey(cfg, norm);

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
  let bestSource: 'local' | 'server' | 'github' | null = best ? 'local' : null;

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
      }
    } catch {
      // Ignore server errors
    }
  }

  // Check GitHub `profiles-data` branch
  let githubError: string | undefined;
  if (cfg.owner.trim() && cfg.repo.trim()) {
    try {
      const ghRes = await fetchGitHubProfile(cfg, norm);
      if (ghRes) {
        if (ghRes.sha) githubShaCache.set(cacheKey, ghRes.sha);
        if (!best || ghRes.profile.updatedAt > best.updatedAt) {
          best = ghRes.profile;
          bestSource = 'github';
        }
    // Record remote content signature if content matches or remote won
    if (best === ghRes.profile) {
      lastSyncedSignatureCache.set(cacheKey, computeProfileContentSignature(ghRes.profile));
    } else if (best) {
      const ghSig = computeProfileContentSignature(ghRes.profile);
      const localSig = computeProfileContentSignature(best);
      if (ghSig === localSig) {
        lastSyncedSignatureCache.set(cacheKey, ghSig);
      }
    }
      }
    } catch (err) {
      githubError = err instanceof Error ? err.message : 'GitHub fetch failed';
    }
  }

  if (best) {
    saveLocalProfile(best);
    void persistence.saveProfile(norm, best);
  }

  return { profile: best, source: bestSource, githubError };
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
 * never reads stale remote state while an older PUT is still completing.
 */
export async function awaitPendingProfileSync(
  username: string,
  ghConfig?: GitHubSyncConfig
): Promise<void> {
  const norm = normalizeUsername(username);
  if (!isValidUsername(norm)) return;
  const cfg = ghConfig ?? loadGitHubSyncConfig();
  const pending = syncQueues.get(makeProfileCacheKey(cfg, norm));
  if (pending) {
    await pending.catch(() => {});
  }
}

/**
 * Syncs a profile to the active remote target (GitHub repo if token configured, and/or local Express server).
 * Serialized per profile so concurrent auto-saves never cause GitHub 409 SHA races.
 * Skips redundant remote writes when content hasn't actually changed (unless `force` is true).
 */
export function syncProfileRemotely(
  profile: UserProfileData,
  options?: { ghConfig?: GitHubSyncConfig; force?: boolean; keepalive?: boolean }
): Promise<{
  status: 'local' | 'synced_github' | 'synced_server' | 'error';
  message?: string;
}> {
  const norm = normalizeUsername(profile.username);
  if (!isValidUsername(norm)) {
    return Promise.resolve({ status: 'local' });
  }
  const cfg = options?.ghConfig ?? loadGitHubSyncConfig();
  const cacheKey = makeProfileCacheKey(cfg, norm);

  return runSerialized(cacheKey, async () => {
    const sig = computeProfileContentSignature(profile);
    const unchanged = !options?.force && lastSyncedSignatureCache.get(cacheKey) === sig;

    let syncedServer = false;
    let serverError: string | undefined;
    if (await checkServerProfilesApi()) {
      try {
        const query = options?.force ? '?force=1' : '';
        const res = await fetch(`/api/profiles/${encodeURIComponent(norm)}${query}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(profile),
          keepalive: Boolean(options?.keepalive),
        });
        if (res.ok) {
          syncedServer = true;
        } else if (res.status === 409) {
          serverError = 'Newer profile exists on server — refresh to avoid overwriting';
        }
      } catch {
        // Server offline; continue to GitHub/local
      }
    }

    const canPushGitHub = Boolean(
      cfg.owner.trim() && cfg.repo.trim() && cfg.token.trim() && (cfg.autoSync || options?.force)
    );

    if (canPushGitHub) {
      if (unchanged) {
        return { status: 'synced_github' as const };
      }
      try {
        const { sha } = await saveGitHubProfile(cfg, profile, githubShaCache.get(cacheKey));
        if (sha) githubShaCache.set(cacheKey, sha);
        lastSyncedSignatureCache.set(cacheKey, sig);
        return { status: 'synced_github' as const };
      } catch (err) {
        return {
          status: 'error' as const,
          message: err instanceof Error ? err.message : 'GitHub sync failed',
        };
      }
    }

    if (syncedServer) {
      lastSyncedSignatureCache.set(cacheKey, sig);
      return { status: 'synced_server' as const };
    }

    if (serverError) {
      return { status: 'error' as const, message: serverError };
    }

    return { status: 'local' as const };
  });
}

export async function removeProfileLocally(username: string): Promise<void> {
  const norm = normalizeUsername(username);
  deleteLocalProfile(norm);
  await persistence.deleteProfile(norm);
  // Also delete from local Express server when available so it doesn't resurrect on refresh
  if (await checkServerProfilesApi()) {
    try {
      await fetch(`/api/profiles/${encodeURIComponent(norm)}`, { method: 'DELETE' });
    } catch {
      // Ignore offline server delete errors
    }
  }
  const suffix = `:${norm}`;
  for (const k of Array.from(githubShaCache.keys())) {
    if (k.endsWith(suffix)) githubShaCache.delete(k);
  }
  for (const k of Array.from(lastSyncedSignatureCache.keys())) {
    if (k.endsWith(suffix)) lastSyncedSignatureCache.delete(k);
  }
}
