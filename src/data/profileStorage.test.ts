import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {
  DEFAULT_ORDER_PANEL_PREFS,
  computeProfileContentSignature,
  deleteLocalProfile,
  listLocalProfileSummaries,
  loadLocalProfile,
  normalizeUsername,
  saveLocalProfile,
  validateProfilePayload,
} from './profileStorage';
import type { UserProfileData } from './types';
import { registerProfilesApi } from '../../server/profilesApi';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

function makeSampleProfile(username: string, updatedAt = 1_700_000_000_000): UserProfileData {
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
  };
}

test('profileStorage normalizes usernames, saves/loads/lists/deletes cleanly, and ignores updatedAt in content signature', () => {
  const storage = createMemoryStorage();
  assert.equal(normalizeUsername(' @Hamza Trader! '), 'hamza-trader');

  const p1 = makeSampleProfile('hamza', 1000);
  const p2 = makeSampleProfile('hamza', 9999);
  assert.equal(
    computeProfileContentSignature(p1),
    computeProfileContentSignature(p2),
    'Content signature must ignore updatedAt'
  );

  assert.equal(saveLocalProfile(p1, storage), true);
  assert.equal(listLocalProfileSummaries(storage).length, 1);
  assert.equal(loadLocalProfile('hamza', storage)?.username, 'hamza');

  deleteLocalProfile('hamza', storage);
  assert.equal(loadLocalProfile('hamza', storage), null);
  assert.equal(listLocalProfileSummaries(storage).length, 0);

  assert.equal(validateProfilePayload({ username: 'ab', panes: [] }), null);
});

test('server profilesApi rejects stale overwrites with 409, accepts force=1, and deletes cleanly', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qr-profiles-test-'));
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  registerProfilesApi(app, tmpDir);

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const base = `http://127.0.0.1:${addr.port}`;

    // Save v2000
    const r1 = await fetch(`${base}/api/profiles/hamza`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makeSampleProfile('hamza', 2000)),
    });
    assert.equal(r1.status, 200);

    // Reject older v1000 without force
    const r2 = await fetch(`${base}/api/profiles/hamza`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makeSampleProfile('hamza', 1000)),
    });
    assert.equal(r2.status, 409);

    // Accept older v1000 with force=1
    const r3 = await fetch(`${base}/api/profiles/hamza?force=1`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makeSampleProfile('hamza', 1000)),
    });
    assert.equal(r3.status, 200);

    // List contains hamza
    const listRes = await fetch(`${base}/api/profiles`);
    const listJson = (await listRes.json()) as { profiles: Array<{ username: string }> };
    assert.equal(listJson.profiles.length, 1);
    assert.equal(listJson.profiles[0].username, 'hamza');

    // Delete removes hamza
    const delRes = await fetch(`${base}/api/profiles/hamza`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    const afterRes = await fetch(`${base}/api/profiles/hamza`);
    assert.equal(afterRes.status, 404);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
