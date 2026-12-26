import type { GitHubSyncConfig, UserProfileData } from './types';
import type { StorageLike } from './browserStorage';
import {
  getAvatarColor,
  isValidUsername,
  normalizeUsername,
  validateProfilePayload,
} from './profileStorage';

export const GITHUB_SYNC_CONFIG_KEY = 'quantreplay:gh_sync:v1';
const TEAM_INVITE_HASH_PREFIX = 'team-sync=';
const GITHUB_API_BASE = 'https://api.github.com';
const DEFAULT_GH_OWNER = 'Hamza-op';
const DEFAULT_GH_REPO = 'Trading-view-';
const DEFAULT_GH_BRANCH = 'profiles-data';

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

export function inferDefaultGitHubRepo(): { owner: string; repo: string; branch: string } {
  if (typeof window !== 'undefined') {
    const host = window.location.hostname.toLowerCase();
    if (host.endsWith('.github.io')) {
      const owner = host.slice(0, -'.github.io'.length);
      const segments = window.location.pathname.split('/').filter(Boolean);
      const repo = segments[0] || `${owner}.github.io`;
      if (owner && repo) {
        return { owner, repo, branch: DEFAULT_GH_BRANCH };
      }
    }
  }
  return {
    owner: DEFAULT_GH_OWNER,
    repo: DEFAULT_GH_REPO,
    branch: DEFAULT_GH_BRANCH,
  };
}

export function loadGitHubSyncConfig(storageOverride?: StorageLike | null): GitHubSyncConfig {
  const defaults = inferDefaultGitHubRepo();
  const fallback: GitHubSyncConfig = {
    owner: defaults.owner,
    repo: defaults.repo,
    branch: defaults.branch,
    token: '',
    autoSync: true,
  };
  const storage = getStorage(storageOverride);
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(GITHUB_SYNC_CONFIG_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<GitHubSyncConfig>;
    return {
      owner: typeof parsed.owner === 'string' && parsed.owner.trim() ? parsed.owner.trim() : defaults.owner,
      repo: typeof parsed.repo === 'string' && parsed.repo.trim() ? parsed.repo.trim() : defaults.repo,
      branch: typeof parsed.branch === 'string' && parsed.branch.trim() ? parsed.branch.trim() : defaults.branch,
      token: typeof parsed.token === 'string' ? parsed.token.trim() : '',
      autoSync: parsed.autoSync !== false,
    };
  } catch {
    return fallback;
  }
}

export function saveGitHubSyncConfig(
  config: GitHubSyncConfig,
  storageOverride?: StorageLike | null
): void {
  const storage = getStorage(storageOverride);
  if (!storage) return;
  try {
    storage.setItem(
      GITHUB_SYNC_CONFIG_KEY,
      JSON.stringify({
        owner: config.owner.trim(),
        repo: config.repo.trim(),
        branch: config.branch.trim() || DEFAULT_GH_BRANCH,
        token: config.token.trim(),
        autoSync: Boolean(config.autoSync),
      })
    );
  } catch {
    // Ignore storage errors
  }
}

function toBase64Url(text: string): string {
  return encodeBase64Utf8(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(b64url: string): string {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return decodeBase64Utf8(padded + '='.repeat(padLen));
}

/**
 * Builds a private 1-click Team Invite URL carrying the GitHub sync config inside
 * the `#team-sync=...` hash fragment (hash fragments are never sent to web servers).
 * When a teammate clicks it once, their browser saves the config silently and wipes the hash.
 */
export function buildTeamInviteUrl(
  config: GitHubSyncConfig,
  prefillUsername?: string
): string {
  const payload: Record<string, string> = {
    o: config.owner.trim(),
    r: config.repo.trim(),
    b: config.branch.trim() || DEFAULT_GH_BRANCH,
    t: config.token.trim(),
  };
  const encoded = toBase64Url(JSON.stringify(payload));
  if (typeof window === 'undefined') {
    const qs = prefillUsername ? `?user=${encodeURIComponent(normalizeUsername(prefillUsername))}` : '';
    return `${qs}#${TEAM_INVITE_HASH_PREFIX}${encoded}`;
  }
  const url = new URL(window.location.href);
  url.searchParams.delete('profile');
  if (prefillUsername && isValidUsername(prefillUsername)) {
    url.searchParams.set('user', normalizeUsername(prefillUsername));
  } else {
    url.searchParams.delete('user');
  }
  url.hash = `${TEAM_INVITE_HASH_PREFIX}${encoded}`;
  return url.toString();
}

/**
 * Checks if the page was opened via a 1-click `#team-sync=...` invite link.
 * Saves the sync config to localStorage and immediately scrubs the hash from the URL bar.
 */
export function consumeTeamInviteFromUrl(): GitHubSyncConfig | null {
  if (typeof window === 'undefined') return null;
  try {
    const rawHash = window.location.hash.replace(/^#/, '');
    if (!rawHash) return null;

    const parts = rawHash.split('&');
    const invitePart = parts.find((p) => p.startsWith(TEAM_INVITE_HASH_PREFIX));
    if (!invitePart) return null;

    const encoded = invitePart.slice(TEAM_INVITE_HASH_PREFIX.length);
    if (!encoded) return null;

    const parsed = JSON.parse(fromBase64Url(encoded)) as Partial<{
      o: string;
      r: string;
      b: string;
      t: string;
    }>;

    const defaults = inferDefaultGitHubRepo();
    const owner = typeof parsed.o === 'string' && parsed.o.trim() ? parsed.o.trim() : defaults.owner;
    const repo = typeof parsed.r === 'string' && parsed.r.trim() ? parsed.r.trim() : defaults.repo;
    const branch = typeof parsed.b === 'string' && parsed.b.trim() ? parsed.b.trim() : defaults.branch;
    const token = typeof parsed.t === 'string' ? parsed.t.trim() : '';

    if (!owner || !repo || !token) return null;

    const config: GitHubSyncConfig = {
      owner,
      repo,
      branch,
      token,
      autoSync: true,
    };
    saveGitHubSyncConfig(config);

    // Immediately scrub the invite hash from the address bar & history
    const remainingParts = parts.filter((p) => !p.startsWith(TEAM_INVITE_HASH_PREFIX));
    const cleanUrl = new URL(window.location.href);
    cleanUrl.hash = remainingParts.length > 0 ? `#${remainingParts.join('&')}` : '';
    window.history.replaceState(null, '', cleanUrl.toString());

    return config;
  } catch {
    return null;
  }
}

/** Chunked UTF-8 safe base64 encoder (works in browser & Node without call-stack overflow). */
export function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/** Chunked UTF-8 safe base64 decoder. */
export function decodeBase64Utf8(b64: string): string {
  const clean = b64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function buildHeaders(token?: string, withJsonBody = false): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
  };
  if (token?.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }
  if (withJsonBody) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

export interface GitHubRemoteProfileEntry {
  username: string;
  sha: string;
  size: number;
}

export async function listGitHubProfiles(
  config: GitHubSyncConfig
): Promise<{ entries: GitHubRemoteProfileEntry[]; branchExists: boolean; error?: string }> {
  const owner = config.owner.trim();
  const repo = config.repo.trim();
  const branch = config.branch.trim() || DEFAULT_GH_BRANCH;
  if (!owner || !repo) {
    return { entries: [], branchExists: false, error: 'GitHub owner/repo not set' };
  }

  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
    repo
  )}/contents/profiles?ref=${encodeURIComponent(branch)}`;

  try {
    const res = await fetch(url, {
      headers: buildHeaders(config.token),
      cache: 'no-store',
    });

    if (res.status === 404) {
      return { entries: [], branchExists: false };
    }
    if (!res.ok) {
      const msg = await extractGitHubError(res);
      return { entries: [], branchExists: false, error: msg };
    }

    const data = (await res.json()) as unknown;
    if (!Array.isArray(data)) {
      return { entries: [], branchExists: true };
    }

    const entries: GitHubRemoteProfileEntry[] = [];
    for (const item of data) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as { type?: string; name?: string; sha?: string; size?: number };
      if (rec.type !== 'file' || typeof rec.name !== 'string' || !rec.name.endsWith('.json')) {
        continue;
      }
      const rawName = rec.name.slice(0, -'.json'.length);
      const norm = normalizeUsername(rawName);
      if (!isValidUsername(norm)) continue;
      entries.push({
        username: norm,
        sha: typeof rec.sha === 'string' ? rec.sha : '',
        size: typeof rec.size === 'number' ? rec.size : 0,
      });
    }
    return { entries, branchExists: true };
  } catch (err) {
    return {
      entries: [],
      branchExists: false,
      error: err instanceof Error ? err.message : 'Network error reaching GitHub',
    };
  }
}

export async function fetchGitHubProfile(
  config: GitHubSyncConfig,
  username: string
): Promise<{ profile: UserProfileData; sha: string } | null> {
  const owner = config.owner.trim();
  const repo = config.repo.trim();
  const branch = config.branch.trim() || DEFAULT_GH_BRANCH;
  const norm = normalizeUsername(username);
  if (!owner || !repo || !isValidUsername(norm)) return null;

  const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
    repo
  )}/contents/profiles/${encodeURIComponent(norm)}.json?ref=${encodeURIComponent(branch)}`;

  const res = await fetch(url, {
    headers: buildHeaders(config.token),
    cache: 'no-store',
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(await extractGitHubError(res));
  }

  const data = (await res.json()) as {
    sha?: string;
    content?: string;
    encoding?: string;
  };
  const sha = typeof data.sha === 'string' ? data.sha : '';
  let decodedText = '';

  if (typeof data.content === 'string' && data.content.trim()) {
    decodedText = decodeBase64Utf8(data.content);
  } else if (sha) {
    // Fallback for files > 1MB via Git Blob API
    const blobRes = await fetch(
      `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
        repo
      )}/git/blobs/${encodeURIComponent(sha)}`,
      {
        headers: buildHeaders(config.token),
        cache: 'no-store',
      }
    );
    if (!blobRes.ok) {
      throw new Error(await extractGitHubError(blobRes));
    }
    const blobData = (await blobRes.json()) as { content?: string };
    if (typeof blobData.content === 'string') {
      decodedText = decodeBase64Utf8(blobData.content);
    }
  }

  if (!decodedText) return null;
  const parsed = JSON.parse(decodedText) as unknown;
  const validated = validateProfilePayload(parsed, norm);
  if (!validated) return null;
  return { profile: validated, sha };
}

/**
 * Ensures the dedicated orphan `profiles-data` branch exists in the repo so profile commits
 * stay completely separate from `main` and never trigger GitHub Pages deploys.
 */
export async function ensureProfilesBranch(config: GitHubSyncConfig): Promise<void> {
  const owner = config.owner.trim();
  const repo = config.repo.trim();
  const branch = config.branch.trim() || DEFAULT_GH_BRANCH;
  if (!config.token.trim()) {
    throw new Error('GitHub token required to create profiles branch');
  }

  const refUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
    repo
  )}/git/ref/heads/${encodeURIComponent(branch)}`;
  const refCheck = await fetch(refUrl, {
    headers: buildHeaders(config.token),
    cache: 'no-store',
  });
  if (refCheck.ok) return;
  if (refCheck.status !== 404) {
    throw new Error(await extractGitHubError(refCheck));
  }

  // Create a clean orphan branch containing only `profiles/README.md`
  const readmeContent =
    '# QuantReplay Team Profiles\n\nAuto-saved user profiles (`profiles/<username>.json`). Stored on an orphan branch so commits never affect `main` or trigger GitHub Pages builds.\n';

  const blobRes = await fetch(
    `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs`,
    {
      method: 'POST',
      headers: buildHeaders(config.token, true),
      body: JSON.stringify({ content: readmeContent, encoding: 'utf-8' }),
    }
  );
  if (!blobRes.ok) throw new Error(await extractGitHubError(blobRes));
  const blob = (await blobRes.json()) as { sha: string };

  const treeRes = await fetch(
    `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees`,
    {
      method: 'POST',
      headers: buildHeaders(config.token, true),
      body: JSON.stringify({
        tree: [
          {
            path: 'profiles/README.md',
            mode: '100644',
            type: 'blob',
            sha: blob.sha,
          },
        ],
      }),
    }
  );
  if (!treeRes.ok) throw new Error(await extractGitHubError(treeRes));
  const tree = (await treeRes.json()) as { sha: string };

  const commitRes = await fetch(
    `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/commits`,
    {
      method: 'POST',
      headers: buildHeaders(config.token, true),
      body: JSON.stringify({
        message: 'chore: initialize QuantReplay team profiles branch',
        tree: tree.sha,
        parents: [],
      }),
    }
  );
  if (!commitRes.ok) throw new Error(await extractGitHubError(commitRes));
  const commit = (await commitRes.json()) as { sha: string };

  const createRefRes = await fetch(
    `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/refs`,
    {
      method: 'POST',
      headers: buildHeaders(config.token, true),
      body: JSON.stringify({
        ref: `refs/heads/${branch}`,
        sha: commit.sha,
      }),
    }
  );
  // 422 means another teammate created it concurrently — safe to proceed
  if (!createRefRes.ok && createRefRes.status !== 422) {
    throw new Error(await extractGitHubError(createRefRes));
  }
}

export async function saveGitHubProfile(
  config: GitHubSyncConfig,
  profile: UserProfileData,
  knownSha?: string | null
): Promise<{ sha: string }> {
  const owner = config.owner.trim();
  const repo = config.repo.trim();
  const branch = config.branch.trim() || DEFAULT_GH_BRANCH;
  const norm = normalizeUsername(profile.username);
  if (!owner || !repo) throw new Error('GitHub repository is not configured');
  if (!config.token.trim()) throw new Error('GitHub token is required to save profiles');
  if (!isValidUsername(norm)) throw new Error('Invalid username');

  await ensureProfilesBranch(config);

  const fileUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
    repo
  )}/contents/profiles/${encodeURIComponent(norm)}.json`;

  const payload: UserProfileData = {
    ...profile,
    version: 2,
    username: norm,
    displayName: profile.displayName?.trim() || norm,
    avatarColor: profile.avatarColor || getAvatarColor(norm),
  };
  // Compact JSON saves ~35% payload size so large histories stay well under GitHub Contents API limits
  const encodedContent = encodeBase64Utf8(JSON.stringify(payload));

  const putWithSha = async (sha?: string | null): Promise<Response> => {
    const body: Record<string, string> = {
      message: `profile(${norm}): auto-save workspace & settings`,
      content: encodedContent,
      branch,
    };
    if (sha) body.sha = sha;
    return fetch(fileUrl, {
      method: 'PUT',
      headers: buildHeaders(config.token, true),
      body: JSON.stringify(body),
    });
  };

  let shaToUse = knownSha ?? null;
  if (!shaToUse) {
    const existing = await fetch(`${fileUrl}?ref=${encodeURIComponent(branch)}`, {
      headers: buildHeaders(config.token),
      cache: 'no-store',
    });
    if (existing.ok) {
      const existingData = (await existing.json()) as { sha?: string };
      shaToUse = existingData.sha ?? null;
    }
  }

  let res = await putWithSha(shaToUse);
  // Retry once on SHA conflict (409/422) with freshly fetched SHA
  if (res.status === 409 || res.status === 422) {
    const refetch = await fetch(`${fileUrl}?ref=${encodeURIComponent(branch)}`, {
      headers: buildHeaders(config.token),
      cache: 'no-store',
    });
    if (refetch.ok) {
      const refetchData = (await refetch.json()) as { sha?: string };
      res = await putWithSha(refetchData.sha ?? null);
    }
  }

  if (!res.ok) {
    throw new Error(await extractGitHubError(res));
  }
  const result = (await res.json()) as { content?: { sha?: string } };
  return { sha: result.content?.sha ?? '' };
}

export async function testGitHubConnection(config: GitHubSyncConfig): Promise<{
  ok: boolean;
  canWrite: boolean;
  message: string;
}> {
  const owner = config.owner.trim();
  const repo = config.repo.trim();
  if (!owner || !repo) {
    return { ok: false, canWrite: false, message: 'Enter GitHub owner and repository name.' };
  }
  try {
    const res = await fetch(
      `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      {
        headers: buildHeaders(config.token),
        cache: 'no-store',
      }
    );
    if (!res.ok) {
      return { ok: false, canWrite: false, message: await extractGitHubError(res) };
    }
    const repoInfo = (await res.json()) as {
      full_name?: string;
      permissions?: { push?: boolean };
    };
    const hasToken = Boolean(config.token.trim());
    const explicitPush = repoInfo.permissions?.push;
    const canWrite = hasToken && explicitPush === true;
    if (!hasToken) {
      return {
        ok: true,
        canWrite: false,
        message: `Connected to ${repoInfo.full_name ?? `${owner}/${repo}`} (read-only — add token to auto-save).`,
      };
    }
    if (explicitPush === false) {
      return {
        ok: true,
        canWrite: false,
        message: `Token can read ${repoInfo.full_name}, but lacks Contents Write permission.`,
      };
    }
    if (explicitPush === undefined) {
      return {
        ok: true,
        canWrite: true,
        message: `Connected to ${repoInfo.full_name ?? `${owner}/${repo}`}. Click "Save & Sync" to verify Contents: Read & Write permission.`,
      };
    }
    return {
      ok: true,
      canWrite,
      message: `Connected to ${repoInfo.full_name ?? `${owner}/${repo}`} (Read & Auto-Save ready).`,
    };
  } catch (err) {
    return {
      ok: false,
      canWrite: false,
      message: err instanceof Error ? err.message : 'Failed to connect to GitHub API.',
    };
  }
}

async function extractGitHubError(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { message?: string };
    if (data?.message) {
      if (res.status === 401) return 'Invalid or expired GitHub token (401).';
      if (res.status === 403) return `GitHub permission/rate limit error: ${data.message}`;
      if (res.status === 404) return `Repository or branch not found: ${data.message}`;
      return `GitHub API (${res.status}): ${data.message}`;
    }
  } catch {
    // Fallback below
  }
  return `GitHub API error (${res.status})`;
}
