import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CORE_BACKUP_STORAGE_KEY,
  WORKSPACE_STORAGE_KEY,
  extractWorkspaceSnapshot,
  hasWorkspaceChanged,
  loadLocalCoreBackup,
  loadLocalWorkspaceSnapshot,
  saveLocalCoreBackup,
  saveLocalWorkspaceSnapshot,
  selectNewestWorkspaceSnapshot,
  type StorageLike,
} from './browserStorage';
import { getDefaultFriction } from '../backtest/broker';
import type { ChartPaneState, InstrumentFriction, SymbolId } from './types';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

function makeBaseWorkspace() {
  const panes: ChartPaneState[] = [
    {
      id: 'pane-1',
      symbol: 'OANDA:XAUUSD',
      timeframe: '1H',
      chartType: 'heikin_ashi',
      priceScaleMode: 'logarithmic',
      autoScale: false,
      invertJpyUsd: false,
    },
    {
      id: 'pane-2',
      symbol: 'BTCUSD',
      timeframe: '4H',
      chartType: 'candles',
      priceScaleMode: 'normal',
      autoScale: true,
      invertJpyUsd: false,
    },
  ];
  const frictions: Record<SymbolId, InstrumentFriction> = {
    'OANDA:XAUUSD': getDefaultFriction('OANDA:XAUUSD'),
    BTCUSD: getDefaultFriction('BTCUSD'),
    USTEC: getDefaultFriction('USTEC'),
    DE30: getDefaultFriction('DE30'),
    EURUSD: getDefaultFriction('EURUSD'),
    USDJPY: getDefaultFriction('USDJPY'),
  };
  return {
    demoModeEnabled: true,
    layoutMode: '2h' as const,
    panes,
    activePaneId: 'pane-1',
    syncSymbol: false,
    syncCrosshair: true,
    syncTime: true,
    syncDrawings: true,
    magnetMode: 'weak' as const,
    stayInDrawingMode: true,
    lockAllDrawings: false,
    hideDrawings: false,
    hideIndicators: false,
    hidePositions: false,
    showFavoritesBar: true,
    replayActive: true,
    replayTimestamp: 1710000000,
    replayStartTs: 1709900000,
    replayBarCount: 42,
    replaySpeed: 5,
    replayStepSize: '15m' as const,
    blindMode: true,
    blindRevealed: false,
    frictions,
    selectedChecklistIds: ['chk_htf', 'chk_rr'],
    rightSidebarOpen: false,
    rightSidebarTab: 'object_tree' as const,
    bottomDrawerOpen: true,
    bottomDrawerTab: 'journal' as const,
    bottomDrawerHeight: 340,
    orderPanelOpen: true,
  };
}

test('workspace snapshot saves and loads cleanly across reloads', () => {
  const storage = createMemoryStorage();
  const base = makeBaseWorkspace();
  const snap = extractWorkspaceSnapshot(base, 1_700_000_000_000);

  assert.equal(saveLocalWorkspaceSnapshot(snap, storage), true);
  const loaded = loadLocalWorkspaceSnapshot(storage);
  assert.ok(loaded);
  assert.equal(loaded.version, 1);
  assert.equal(loaded.demoModeEnabled, true);
  assert.equal(loaded.layoutMode, '2h');
  assert.equal(loaded.panes[0].symbol, 'OANDA:XAUUSD');
  assert.equal(loaded.panes[0].timeframe, '1H');
  assert.equal(loaded.panes[0].chartType, 'heikin_ashi');
  assert.equal(loaded.replayActive, true);
  assert.equal(loaded.replayTimestamp, 1710000000);
  assert.equal(loaded.replaySpeed, 5);
  assert.equal(loaded.magnetMode, 'weak');
  assert.equal(loaded.showFavoritesBar, true);
  assert.equal(loaded.bottomDrawerTab, 'journal');
  assert.deepEqual(loaded.selectedChecklistIds, ['chk_htf', 'chk_rr']);
});

test('hasWorkspaceChanged detects mutations accurately and ignores identical refs', () => {
  const base = makeBaseWorkspace();
  assert.equal(hasWorkspaceChanged(base, base), false);
  assert.equal(hasWorkspaceChanged(base, { ...base, replaySpeed: 10 }), true);
  assert.equal(hasWorkspaceChanged(base, { ...base, showFavoritesBar: false }), true);
  assert.equal(hasWorkspaceChanged(base, { ...base, demoModeEnabled: false }), true);
});

test('loadLocalWorkspaceSnapshot and loadLocalCoreBackup survive corrupted JSON and quota errors', () => {
  const storage = createMemoryStorage();
  storage.setItem(WORKSPACE_STORAGE_KEY, '{invalid-json');
  storage.setItem(CORE_BACKUP_STORAGE_KEY, '{"version":999}');

  assert.equal(loadLocalWorkspaceSnapshot(storage), null);
  assert.equal(loadLocalCoreBackup(storage), null);

  const failingStorage: StorageLike = {
    getItem: () => {
      throw new Error('SecurityError');
    },
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
    removeItem: () => {},
  };
  const snap = extractWorkspaceSnapshot(makeBaseWorkspace(), 100);
  assert.equal(saveLocalWorkspaceSnapshot(snap, failingStorage), false);
  assert.equal(loadLocalWorkspaceSnapshot(failingStorage), null);
  assert.equal(saveLocalCoreBackup({ balance: 12345 }, failingStorage), false);
});

test('selectNewestWorkspaceSnapshot always picks the freshest updatedAt timestamp', () => {
  const base = makeBaseWorkspace();
  const older = extractWorkspaceSnapshot({ ...base, replaySpeed: 1 }, 1000);
  const newer = extractWorkspaceSnapshot({ ...base, replaySpeed: 10 }, 2000);

  assert.equal(selectNewestWorkspaceSnapshot(older, newer)?.replaySpeed, 10);
  assert.equal(selectNewestWorkspaceSnapshot(newer, older)?.replaySpeed, 10);
  assert.equal(selectNewestWorkspaceSnapshot(null, older)?.replaySpeed, 1);
  assert.equal(selectNewestWorkspaceSnapshot(newer, null)?.replaySpeed, 10);
});

test('saveLocalCoreBackup round-trips balance, drawings, and preferences', () => {
  const storage = createMemoryStorage();
  const ok = saveLocalCoreBackup(
    {
      activeSessionId: 'sess_42',
      startingBalance: 25000,
      balance: 26450.5,
      favoriteTimeframes: ['5m', '15m', '1H', '4H'],
      drawings: [],
    },
    storage,
    5555
  );
  assert.equal(ok, true);

  const loaded = loadLocalCoreBackup(storage);
  assert.ok(loaded);
  assert.equal(loaded.updatedAt, 5555);
  assert.equal(loaded.activeSessionId, 'sess_42');
  assert.equal(loaded.startingBalance, 25000);
  assert.equal(loaded.balance, 26450.5);
  assert.deepEqual(loaded.favoriteTimeframes, ['5m', '15m', '1H', '4H']);
});
