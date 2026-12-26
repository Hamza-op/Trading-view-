import React from 'react';

const CHUNK_RELOAD_KEY = 'quantreplay:chunk_reload_at';
const CHUNK_RELOAD_COOLDOWN_MS = 30_000;

export function isChunkLoadError(error: unknown): boolean {
  const msg =
    error instanceof Error
      ? `${error.name} ${error.message}`
      : typeof error === 'string'
      ? error
      : String(error ?? '');
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError|Loading chunk \S+ failed|Unable to preload CSS/i.test(
    msg
  );
}

/**
 * Triggers a single guarded page reload when a stale deployment causes a missing
 * hashed chunk on GitHub Pages. Returns true if a reload was initiated.
 */
export function tryRecoverFromChunkError(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const lastReload = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0');
    const now = Date.now();
    if (Number.isFinite(lastReload) && now - lastReload < CHUNK_RELOAD_COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
  } catch {
    // Ignore private-mode storage failures
  }
  window.location.reload();
  return true;
}

export function clearChunkReloadGuard(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(CHUNK_RELOAD_KEY);
  } catch {
    // Ignore
  }
}

/**
 * Resilient React.lazy wrapper that retries transient mobile network hiccups
 * and auto-recovers once from stale GitHub Pages chunk hashes after a redeploy.
 */
export function lazyWithRetry<T extends React.ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
  retries = 2,
  baseDelayMs = 350
): React.LazyExoticComponent<T> {
  return React.lazy(async () => {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const mod = await importer();
        return mod;
      } catch (err) {
        lastError = err;
        if (!isChunkLoadError(err)) {
          throw err;
        }
        if (attempt < retries) {
          await new Promise((resolve) => setTimeout(resolve, baseDelayMs * (attempt + 1)));
        }
      }
    }
    if (isChunkLoadError(lastError) && tryRecoverFromChunkError()) {
      // Keep Suspense fallback mounted while browser reloads fresh index.html
      return new Promise<{ default: T }>(() => {});
    }
    throw lastError;
  });
}
