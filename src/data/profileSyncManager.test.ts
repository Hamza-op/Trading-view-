import test from 'node:test';
import assert from 'node:assert/strict';
import type { UserProfileData } from './types';
import { DEFAULT_ORDER_PANEL_PREFS } from './profileStorage';
import {
  getSupabaseConfig,
  listAllAvailableProfiles,
  loadFreshestProfile,
  mergeProfileFromSupabase,
  removeProfileLocally,
  resetProfileSyncCaches,
  setSupabaseConfigOverride,
  splitProfileForSupabase,
  syncProfileRemotely,
} from './profileSyncManager';

function makeSampleProfile(
  username: string,
  updatedAt = 1_700_000_000_000,
  overrides?: Partial<UserProfileData>
): UserProfileData {
  return {
    version: 2,
    username,
    displayName: username,
    avatarColor: '#2962FF',
    updatedAt,
    demoModeEnabled: false,
    layoutMode: '1',
    panes: [
      {
        id: 'pane-1',
        symbol: 'BTCUSD',
        timeframe: '15m',
        chartType: 'candles',
        priceScaleMode: 'normal',
        autoScale: true,
        invertJpyUsd: false,
        invertScale: false,
      },
    ],
    activePaneId: 'pane-1',
    syncSymbol: true,
    syncCrosshair: true,
    syncTime: true,
    syncDrawings: true,
    magnetMode: 'off',
    stayInDrawingMode: false,
    lockAllDrawings: false,
    hideDrawings: false,
    hideIndicators: false,
    hidePositions: false,
    showFavoritesBar: false,
    favoritesBarPos: { x: 64, y: 204 },
    rightSidebarOpen: true,
    rightSidebarTab: 'watchlist',
    bottomDrawerOpen: false,
    bottomDrawerTab: 'positions',
    bottomDrawerHeight: 290,
    orderPanelOpen: false,
    chartSettings: {} as UserProfileData['chartSettings'],
    chartTemplates: [],
    defaultChartTemplateId: null,
    favoriteTimeframes: ['15m', '1H'],
    favoriteChartTypes: ['candles'],
    favoriteTools: [],
    indicators: [],
    quickOrderLotsBySymbol: {} as UserProfileData['quickOrderLotsBySymbol'],
    quickOrderMode: 'lots',
    orderPanelPrefs: { ...DEFAULT_ORDER_PANEL_PREFS },
    frictions: {} as UserProfileData['frictions'],
    checklistItems: [],
    selectedChecklistIds: [],
    activeSessionId: 'sess-1',
    drawings: [],
    drawingTemplates: [],
    alerts: [],
    replayActive: false,
    replayTimestamp: null,
    replayStartTs: null,
    replayBarCount: 0,
    replaySpeed: 2,
    replayStepSize: 'chart',
    blindMode: false,
    blindRevealed: false,
    replayedWindows: [],
    startingBalance: 10000,
    balance: 10000,
    positions: [],
    pendingOrders: [],
    closedTrades: [],
    orderHistory: [],
    savedRuns: [],
    strategies: [],
    ...overrides,
  };
}

interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
  keepalive: boolean | undefined;
}

function normalizeHeaders(h?: HeadersInit): Record<string, string> {
  const out: Record<string, string> = {};
  if (!h) return out;
  const headers = new Headers(h);
  headers.forEach((v, k) => {
    out[k.toLowerCase()] = v;
  });
  return out;
}

function withMockFetch(
  handler: (call: RecordedCall, index: number) => Response | Promise<Response>,
  fn: (calls: RecordedCall[]) => Promise<void>
): Promise<void> {
  const originalFetch = globalThis.fetch;
  const calls: RecordedCall[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: RecordedCall = {
      url: String(input),
      method: (init?.method ?? 'GET').toUpperCase(),
      headers: normalizeHeaders(init?.headers),
      body: typeof init?.body === 'string' ? init.body : undefined,
      keepalive: init?.keepalive,
    };
    calls.push(call);
    return handler(call, calls.length - 1);
  }) as typeof fetch;

  return fn(calls).finally(() => {
    globalThis.fetch = originalFetch;
    setSupabaseConfigOverride(undefined);
    resetProfileSyncCaches();
  });
}

test('splitProfileForSupabase and mergeProfileFromSupabase roundtrip cleanly for object, array, and null profile_state', () => {
  const profile = makeSampleProfile('hamza', 1_700_000_000_500, {
    displayName: 'Hamza Trader',
    balance: 12345,
    positions: [
      {
        id: 'pos-1',
        symbol: 'BTCUSD',
        side: 'buy',
        entryPrice: 60000,
        entryTime: 1700000000,
        lots: 1,
        initialLots: 1,
        stopLoss: 59000,
        takeProfit: 62000,
        initialRiskUsd: 1000,
        commissionUsd: 5,
        timeframe: '15m',
      },
    ],
  });

  const { profileRow, stateRow } = splitProfileForSupabase(profile);
  assert.equal(profileRow.username, 'hamza');
  assert.equal(profileRow.display_name, 'Hamza Trader');
  assert.equal(profileRow.updated_at, 1_700_000_000_500);
  assert.equal('drawings' in profileRow.settings, false);
  assert.equal('positions' in profileRow.settings, false);
  assert.equal(profileRow.settings.balance, 12345);
  assert.equal(stateRow.positions.length, 1);

  const mergedObj = mergeProfileFromSupabase({ ...profileRow, profile_state: stateRow }, 'hamza');
  assert.ok(mergedObj);
  assert.equal(mergedObj.username, 'hamza');
  assert.equal(mergedObj.balance, 12345);
  assert.equal(mergedObj.positions.length, 1);

  const mergedArr = mergeProfileFromSupabase({ ...profileRow, profile_state: [stateRow] }, 'hamza');
  assert.equal(mergedArr?.positions.length, 1);

  const mergedNull = mergeProfileFromSupabase({ ...profileRow, profile_state: null }, 'hamza');
  assert.ok(mergedNull);
  assert.deepEqual(mergedNull.positions, []);
});

test('getSupabaseConfig prefers VITE_SUPABASE_PUBLISHABLE_KEY, trims trailing slash, and rejects secret keys', () => {
  const prevUrl = process.env.VITE_SUPABASE_URL;
  const prevPub = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  const prevAnon = process.env.VITE_SUPABASE_ANON_KEY;
  try {
    setSupabaseConfigOverride(undefined);
    resetProfileSyncCaches();

    process.env.VITE_SUPABASE_URL = 'https://example.supabase.co///';
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
    process.env.VITE_SUPABASE_ANON_KEY = 'legacy_anon_jwt';
    assert.deepEqual(getSupabaseConfig(), {
      url: 'https://example.supabase.co',
      apiKey: 'sb_publishable_test',
    });

    process.env.VITE_SUPABASE_PUBLISHABLE_KEY = '';
    assert.deepEqual(getSupabaseConfig(), {
      url: 'https://example.supabase.co',
      apiKey: 'legacy_anon_jwt',
    });

    process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'sb_secret_should_never_be_used';
    assert.equal(getSupabaseConfig(), null);
  } finally {
    if (prevUrl === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = prevUrl;
    if (prevPub === undefined) delete process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
    else process.env.VITE_SUPABASE_PUBLISHABLE_KEY = prevPub;
    if (prevAnon === undefined) delete process.env.VITE_SUPABASE_ANON_KEY;
    else process.env.VITE_SUPABASE_ANON_KEY = prevAnon;
    setSupabaseConfigOverride(undefined);
    resetProfileSyncCaches();
  }
});

test('Supabase requests send ONLY apikey header (never Authorization Bearer) across list, load, sync, and delete', async () => {
  const cfg = { url: 'https://proj.supabase.co', apiKey: 'sb_publishable_abc123' };
  const sample = makeSampleProfile('hamza', 2000);
  const { profileRow, stateRow } = splitProfileForSupabase(sample);

  setSupabaseConfigOverride(cfg);
  resetProfileSyncCaches();

  await withMockFetch(
    (call) => {
      assert.equal(call.headers.apikey, cfg.apiKey);
      assert.equal(call.headers.authorization, undefined, 'Must never send Authorization header');

      if (call.method === 'GET' && call.url.includes('select=username,display_name,avatar_color,updated_at&order=')) {
        return Response.json([
          { username: 'hamza', display_name: 'Hamza', avatar_color: '#2962FF', updated_at: 2000 },
        ]);
      }
      if (call.method === 'GET' && call.url.includes('profile_state')) {
        return Response.json([{ ...profileRow, profile_state: stateRow }]);
      }
      if (call.method === 'GET' && call.url.includes('select=updated_at')) {
        return Response.json([{ updated_at: 2000 }]);
      }
      if (call.method === 'PATCH' && call.url.includes('/rest/v1/profiles')) {
        return Response.json([profileRow]);
      }
      if (call.method === 'POST' && call.url.includes('/rest/v1/profile_state')) {
        return new Response(null, { status: 201 });
      }
      if (call.method === 'DELETE' && call.url.includes('/rest/v1/profiles')) {
        return new Response(null, { status: 204 });
      }
      return new Response('Unexpected call: ' + call.method + ' ' + call.url, { status: 500 });
    },
    async (calls) => {
      const list = await listAllAvailableProfiles();
      assert.equal(list.serverAvailable, true);
      assert.equal(list.profiles.length, 1);
      assert.equal(list.profiles[0].username, 'hamza');
      assert.equal(list.profiles[0].source, 'server');

      const loaded = await loadFreshestProfile('hamza');
      assert.equal(loaded.source, 'server');
      assert.equal(loaded.profile?.username, 'hamza');

      // Same content signature should skip remote write when force=false
      const skipRes = await syncProfileRemotely(makeSampleProfile('hamza', 9999), { force: false });
      assert.equal(skipRes.status, 'synced_server');
      assert.equal(calls.some((c) => c.method === 'PATCH'), false);

      // Changed content should PATCH profiles with updated_at=lte filter and upsert profile_state
      const updated = makeSampleProfile('hamza', 3000, { balance: 15000 });
      const syncRes = await syncProfileRemotely(updated, { force: false, keepalive: true });
      assert.equal(syncRes.status, 'synced_server');
      const patchCall = calls.find((c) => c.method === 'PATCH');
      assert.ok(patchCall);
      assert.ok(patchCall.url.includes('updated_at=lte.3000'));
      assert.equal(patchCall.keepalive, true);

      // DELETE cascades via profiles endpoint
      await removeProfileLocally('hamza');
      const delCall = calls.find((c) => c.method === 'DELETE');
      assert.ok(delCall);
      assert.ok(delCall.url.includes('/rest/v1/profiles?username=eq.hamza'));
    }
  );
});

test('syncProfileRemotely enforces optimistic concurrency (pre-check + empty PATCH race) and honors force=true', async () => {
  const cfg = { url: 'https://proj.supabase.co', apiKey: 'sb_publishable_abc123' };
  setSupabaseConfigOverride(cfg);
  resetProfileSyncCaches();

  await withMockFetch(
    (call) => {
      if (call.method === 'GET' && call.url.includes('select=updated_at')) {
        return Response.json([{ updated_at: 5000 }]);
      }
      if (call.method === 'POST' && call.url.includes('/rest/v1/profiles?on_conflict=username')) {
        return new Response(null, { status: 201 });
      }
      if (call.method === 'POST' && call.url.includes('/rest/v1/profile_state?on_conflict=username')) {
        return new Response(null, { status: 201 });
      }
      return new Response('unexpected', { status: 500 });
    },
    async (calls) => {
      const stale = makeSampleProfile('hamza', 2000, { balance: 5000 });
      const staleRes = await syncProfileRemotely(stale, { force: false });
      assert.equal(staleRes.status, 'error');
      assert.match(staleRes.message ?? '', /Newer profile exists/i);
      assert.equal(calls.some((c) => c.url.includes('profile_state')), false);

      const forcedRes = await syncProfileRemotely(stale, { force: true });
      assert.equal(forcedRes.status, 'synced_server');
      assert.equal(calls.filter((c) => c.method === 'POST').length, 2);
    }
  );

  // Race condition: GET sees 1000, but conditional PATCH returns [] because another tab wrote 3000 first
  setSupabaseConfigOverride(cfg);
  resetProfileSyncCaches();
  await withMockFetch(
    (call) => {
      if (call.method === 'GET') {
        return Response.json([{ updated_at: 1000 }]);
      }
      if (call.method === 'PATCH') {
        return Response.json([]);
      }
      return new Response('unexpected', { status: 500 });
    },
    async (calls) => {
      const res = await syncProfileRemotely(makeSampleProfile('hamza', 2000), { force: false });
      assert.equal(res.status, 'error');
      assert.match(res.message ?? '', /Newer profile exists/i);
      assert.equal(calls.some((c) => c.url.includes('profile_state')), false);
    }
  );
});

test('syncProfileRemotely serializes per-username writes and disables keepalive above 60KB', async () => {
  const cfg = { url: 'https://proj.supabase.co', apiKey: 'sb_publishable_abc123' };
  setSupabaseConfigOverride(cfg);
  resetProfileSyncCaches();

  const order: string[] = [];
  await withMockFetch(
    async (call) => {
      if (call.url.includes('/rest/v1/profiles?on_conflict=username')) {
        const parsed = JSON.parse(call.body ?? '{}') as { updated_at: number };
        order.push(`start-${parsed.updated_at}`);
        if (parsed.updated_at === 1000) {
          await new Promise((r) => setTimeout(r, 25));
        }
        order.push(`end-${parsed.updated_at}`);
        return new Response(null, { status: 201 });
      }
      if (call.url.includes('/rest/v1/profile_state')) {
        return new Response(null, { status: 201 });
      }
      return new Response('unexpected', { status: 500 });
    },
    async (calls) => {
      const bigNote = 'x'.repeat(65_000);
      const p1 = makeSampleProfile('hamza', 1000, { balance: 1 });
      const p2 = makeSampleProfile('hamza', 2000, {
        balance: 2,
        closedTrades: [
          {
            id: 't1',
            symbol: 'BTCUSD',
            side: 'buy',
            entryPrice: 1,
            exitPrice: 2,
            entryTime: 1,
            exitTime: 2,
            lots: 1,
            pnlUsd: 1,
            pnlPips: 1,
            rMultiple: 1,
            commissionUsd: 0,
            exitReason: 'manual',
            timeframe: '15m',
            tags: [],
            notes: bigNote,
            session: 'London',
          },
        ],
      });

      const [r1, r2] = await Promise.all([
        syncProfileRemotely(p1, { force: true, keepalive: true }),
        syncProfileRemotely(p2, { force: true, keepalive: true }),
      ]);
      assert.equal(r1.status, 'synced_server');
      assert.equal(r2.status, 'synced_server');
      assert.deepEqual(order, ['start-1000', 'end-1000', 'start-2000', 'end-2000']);

      const stateCalls = calls.filter((c) => c.url.includes('/rest/v1/profile_state'));
      assert.equal(stateCalls[0].keepalive, true);
      assert.equal(stateCalls[1].keepalive, false, 'Must disable keepalive for >60KB payloads');
    }
  );
});
