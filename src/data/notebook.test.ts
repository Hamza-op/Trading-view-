import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CAPTURED_CANDLES,
  NOTEBOOK_COMPRESS_THRESHOLD_CHARS,
  createBlock,
  createInitialNotebookPages,
  createPageFromTemplate,
  exportPageToMarkdown,
  extractPageSearchText,
  sanitizeCandlesForClip,
  sanitizeCapturedClip,
  sanitizeNotebookPagesForSync,
  stripUntouchedLegacyExamplePages,
} from './notebookTemplates';
import {
  barPriceToScreen,
  computeCandleViewport,
  hitTestCanvasShape,
  screenToBarPrice,
  translateCanvasShape,
} from '../components/notebook/canvasEngine';
import { buildCandleClipFromRange } from '../components/notebook/CandleCaptureOverlay';
import { loadLocalProfile, saveLocalProfile, validateProfilePayload } from './profileStorage';
import { mergeProfileFromSupabase, splitProfileForSupabase } from './profileSyncManager';
import type { Candle, CanvasShape, CapturedCandleClip, UserProfileData } from './types';

function makeSampleCandles(count: number, startTs = 1700000000): Candle[] {
  const out: Candle[] = [];
  let price = 2650;
  for (let i = 0; i < count; i++) {
    const open = price;
    const delta = ((i % 5) - 2) * 2.5 + 0.8;
    const close = open + delta;
    const high = Math.max(open, close) + 1.8;
    const low = Math.min(open, close) - 1.5;
    out.push({
      time: startTs + i * 900,
      open,
      high,
      low,
      close,
      volume: 100 + i * 5,
    });
    price = close;
  }
  return out;
}

test('notebook starts completely blank without example pages and strips untouched legacy demos safely', () => {
  const initial = createInitialNotebookPages();
  assert.equal(initial.length, 1);
  assert.equal(initial[0].title, '');
  assert.equal(initial[0].blocks.length, 1);
  assert.equal(initial[0].blocks[0].type, 'paragraph');
  assert.equal(initial[0].blocks[0].content, '');

  const tbl = createBlock('table');
  assert.equal(tbl.table?.rows[0][0], '');
  const board = createBlock('candle_board');
  assert.equal(board.candleBoard?.title, '');
  assert.equal(board.candleBoard?.caption, '');

  // Untouched legacy auto-seeded example should be stripped cleanly
  const legacyDemo = createPageFromTemplate('blank');
  legacyDemo.title = 'A+ Liquidity Sweep Setup Playbook';
  legacyDemo.blocks = [
    createBlock('callout', {
      content: 'Core Thesis: Wait for external liquidity sweep into an HTF POI...',
    }),
  ];
  const userPage = createPageFromTemplate('blank');
  userPage.title = 'My Real NY Setup';
  userPage.blocks = [createBlock('paragraph', { content: 'Killzone breakout logic' })];

  const cleaned = stripUntouchedLegacyExamplePages([legacyDemo, userPage]);
  assert.equal(cleaned.length, 1);
  assert.equal(cleaned[0].title, 'My Real NY Setup');
  assert.ok(extractPageSearchText(cleaned[0]).includes('killzone'));
});

test('sanitizeCandlesForClip caps at MAX_CAPTURED_CANDLES and enforces OHLC invariants', () => {
  const raw: Candle[] = [
    ...makeSampleCandles(MAX_CAPTURED_CANDLES + 60),
    // Out-of-envelope candle should be clamped cleanly
    { time: 1700500000 + MAX_CAPTURED_CANDLES * 900, open: 100, high: 95, low: 105, close: 102, volume: -5 },
    // NaN candle should be dropped
    { time: 1700500900 + MAX_CAPTURED_CANDLES * 900, open: Number.NaN, high: 100, low: 90, close: 95, volume: 10 },
  ];
  const clean = sanitizeCandlesForClip(raw);
  assert.equal(clean.length, MAX_CAPTURED_CANDLES);
  const last = clean[clean.length - 1];
  assert.equal(last.time, 1700500000 + MAX_CAPTURED_CANDLES * 900);
  assert.equal(last.high, 102);
  assert.equal(last.low, 100);
  assert.equal(last.volume, 0);
});

test('buildCandleClipFromRange extracts exact bars and intersecting drawings', () => {
  const candles = makeSampleCandles(40);
  const fromTime = candles[10].time;
  const toTime = candles[24].time;
  const clip = buildCandleClipFromRange({
    allCandles: candles,
    fromTime,
    toTime,
    symbol: 'OANDA:XAUUSD',
    timeframe: '15m',
    upColor: '#089981',
    downColor: '#F23645',
    includeDrawings: true,
    drawings: [
      {
        id: 'h1',
        name: 'BSL Level',
        createdAt: Date.now(),
        tool: 'horizontal_line',
        symbol: 'OANDA:XAUUSD',
        points: [{ time: candles[12].time, price: candles[12].high }],
        style: {
          strokeColor: '#F7A600',
          fillColor: '#F7A600',
          fillOpacity: 0.2,
          lineWidth: 1.5,
          lineStyle: 'solid',
          fontSize: 12,
        },
        text: 'BSL',
        visible: true,
        locked: false,
        zIndex: 1,
        visibleTimeframes: ['15m'],
      },
    ],
  });

  assert.ok(clip);
  assert.equal(clip.candles.length, 15);
  assert.equal(clip.candles[0].time, fromTime);
  assert.equal(clip.candles[14].time, toTime);
  assert.equal(clip.importedLines?.length, 1);
  assert.equal(clip.importedLines?.[0].label, 'BSL');
});

test('canvasEngine barPriceToScreen <-> screenToBarPrice round-trips accurately and hit-tests shapes', () => {
  const candles = makeSampleCandles(30);
  const clip: CapturedCandleClip = {
    id: 'clip1',
    symbol: 'OANDA:XAUUSD',
    timeframe: '15m',
    capturedAt: Date.now(),
    candles,
    trimStart: 5,
    trimEnd: 24,
    replayIndex: null,
    upColor: '#089981',
    downColor: '#F23645',
    showGrid: true,
    showPriceAxis: true,
    showTimeAxis: true,
    spotlightCandles: [],
  };

  const vp = computeCandleViewport(clip, 760, 400);
  const orig = { x: 14.25, y: candles[14].high };
  const screen = barPriceToScreen(orig, vp);
  const roundTrip = screenToBarPrice(screen.x, screen.y, vp);
  assert.ok(Math.abs(roundTrip.x - orig.x) < 1e-6);
  assert.ok(Math.abs(roundTrip.y - orig.y) < 1e-4);

  const zone: CanvasShape = {
    id: 'z1',
    kind: 'zone',
    points: [
      { x: 10, y: candles[10].high },
      { x: 16, y: candles[10].low },
    ],
    color: '#10B981',
    strokeWidth: 2,
    showMidline: true,
    text: 'FVG',
  };
  const project = (pt: { x: number; y: number }) => barPriceToScreen(pt, vp);
  const midScreen = project({ x: 13, y: (candles[10].high + candles[10].low) / 2 });
  assert.equal(hitTestCanvasShape([zone], midScreen.x, midScreen.y, project)?.id, 'z1');

  const moved = translateCanvasShape(zone, 2, 1.5);
  assert.equal(moved.points[0].x, 12);
  assert.equal(moved.points[0].y, candles[10].high + 1.5);
});

test('exportPageToMarkdown includes headings, checklist, table, and captured candle clip details', () => {
  const page = createPageFromTemplate('blank');
  page.icon = '🎯';
  page.title = 'My BTC Playbook';
  const candles = makeSampleCandles(12);
  const boardBlk = createBlock('candle_board');
  assert.ok(boardBlk.candleBoard);
  boardBlk.candleBoard.title = 'BTC Sweep';
  boardBlk.candleBoard.clip = sanitizeCapturedClip({
    id: 'c1',
    symbol: 'BTCUSD',
    timeframe: '15m',
    capturedAt: Date.now(),
    candles,
    trimStart: 0,
    trimEnd: 11,
    replayIndex: null,
    upColor: '#089981',
    downColor: '#F23645',
    showGrid: true,
    showPriceAxis: true,
    showTimeAxis: true,
    spotlightCandles: [{ id: 's1', index: 4, label: 'Sweep', color: '#F7A600' }],
  });
  page.blocks = [
    createBlock('todo', { content: 'HTF bias confirmed', checked: true }),
    boardBlk,
  ];

  const md = exportPageToMarkdown(page);
  assert.ok(md.includes('# 🎯 My BTC Playbook'));
  assert.ok(md.includes('- [x] HTF bias confirmed'));
  assert.ok(md.includes('BTCUSD (15m)'));
  assert.ok(md.includes('#5 Sweep'));
});

test('notebookPages round-trip cleanly through profile validation and Supabase split/merge sync', () => {
  const page = createPageFromTemplate('setup_playbook');
  page.blocks.push(createBlock('whiteboard'));

  const baseProfile = {
    version: 2 as const,
    username: 'hamza_trader',
    displayName: 'Hamza',
    avatarColor: '#2962FF',
    updatedAt: Date.now(),
    demoModeEnabled: false,
    layoutMode: '1' as const,
    panes: [
      {
        id: 'pane-1',
        symbol: 'OANDA:XAUUSD' as const,
        timeframe: '15m' as const,
        chartType: 'candles' as const,
        priceScaleMode: 'normal' as const,
        autoScale: true,
      },
    ],
    activePaneId: 'pane-1',
    syncSymbol: true,
    syncCrosshair: true,
    syncTime: true,
    syncDrawings: true,
    magnetMode: 'off' as const,
    stayInDrawingMode: false,
    lockAllDrawings: false,
    hideDrawings: false,
    hideIndicators: false,
    hidePositions: false,
    showFavoritesBar: false,
    rightSidebarOpen: true,
    rightSidebarTab: 'watchlist' as const,
    bottomDrawerOpen: false,
    bottomDrawerTab: 'positions' as const,
    bottomDrawerHeight: 280,
    orderPanelOpen: false,
    chartSettings: {} as UserProfileData['chartSettings'],
    chartTemplates: [],
    defaultChartTemplateId: null,
    favoriteTimeframes: ['15m' as const],
    favoriteChartTypes: ['candles' as const],
    favoriteTools: [],
    indicators: [],
    quickOrderLotsBySymbol: {} as UserProfileData['quickOrderLotsBySymbol'],
    quickOrderMode: 'lots' as const,
    orderPanelPrefs: {} as UserProfileData['orderPanelPrefs'],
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
    replayStepSize: 'chart' as const,
    blindMode: false,
    blindRevealed: false,
    replayedWindows: [],
    startingBalance: 10000,
    balance: 10000,
    positions: [],
    pendingOrders: [],
    closedTrades: [],
    savedRuns: [],
    notebookPages: sanitizeNotebookPagesForSync([page]),
    activeNotebookPageId: page.id,
  };

  const validated = validateProfilePayload(baseProfile);
  assert.ok(validated);
  assert.equal(validated.notebookPages?.length, 1);

  const { profileRow, stateRow } = splitProfileForSupabase(validated);
  const merged = mergeProfileFromSupabase({
    ...profileRow,
    profile_state: stateRow,
  });
  assert.ok(merged);
  assert.equal(merged.notebookPages?.length, 1);
  assert.equal(merged.notebookPages?.[0].id, page.id);
  assert.equal(merged.activeNotebookPageId, page.id);
});

test('extended notebook storage preserves >60 pages via lossless gzip sync and never blocks localStorage past 2.4MB', () => {
  const manyPages = Array.from({ length: 65 }, (_, i) => {
    const p = createPageFromTemplate('blank');
    p.title = `Session Journal #${i + 1}`;
    p.tags = ['msnr', '4h-1h'];
    p.blocks = [
      createBlock('heading2', { content: `HTF Key Level Analysis ${i + 1}` }),
      createBlock('paragraph', {
        content: `Detailed execution breakdown for session ${i + 1}: `.repeat(45),
      }),
      createBlock('todo', { content: 'Respected 4H body-close key level', checked: i % 2 === 0 }),
    ];
    return p;
  });

  const sanitized = sanitizeNotebookPagesForSync(manyPages);
  assert.equal(sanitized.length, 65, 'Should preserve all 65 pages past the old 40-page cap');

  const rawJsonLength = JSON.stringify(sanitized).length;
  assert.ok(
    rawJsonLength > NOTEBOOK_COMPRESS_THRESHOLD_CHARS,
    `Expected raw notes (${rawJsonLength}) to exceed compression threshold (${NOTEBOOK_COMPRESS_THRESHOLD_CHARS})`
  );

  const profile: UserProfileData = {
    version: 2,
    username: 'hamza_extended',
    displayName: 'Hamza Extended',
    avatarColor: '#2962FF',
    updatedAt: Date.now(),
    demoModeEnabled: false,
    layoutMode: '1',
    panes: [
      {
        id: 'pane-1',
        symbol: 'OANDA:XAUUSD',
        timeframe: '15m',
        chartType: 'candles',
        priceScaleMode: 'normal',
        autoScale: true,
        invertJpyUsd: false,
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
    rightSidebarOpen: true,
    rightSidebarTab: 'watchlist',
    bottomDrawerOpen: false,
    bottomDrawerTab: 'positions',
    bottomDrawerHeight: 280,
    orderPanelOpen: false,
    chartSettings: {} as UserProfileData['chartSettings'],
    chartTemplates: [],
    defaultChartTemplateId: null,
    favoriteTimeframes: ['15m'],
    favoriteChartTypes: ['candles'],
    favoriteTools: [],
    indicators: [],
    quickOrderLotsBySymbol: {} as UserProfileData['quickOrderLotsBySymbol'],
    quickOrderMode: 'lots',
    orderPanelPrefs: {} as UserProfileData['orderPanelPrefs'],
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
    savedRuns: [],
    notebookPages: sanitized,
    activeNotebookPageId: sanitized[0].id,
  };

  // 1. Supabase sync compresses >96KB notebook payload transparently
  const { profileRow, stateRow } = splitProfileForSupabase(profile);
  const compressed = profileRow.settings.notebookPagesCompressed;
  assert.equal(typeof compressed, 'string');
  assert.ok((compressed as string).startsWith('nbgz1:'));
  assert.equal(profileRow.settings.notebookPages, undefined);
  assert.ok(
    (compressed as string).length < rawJsonLength * 0.4,
    `Expected strong gzip compression: ${(compressed as string).length} vs raw ${rawJsonLength}`
  );

  // 2. Supabase merge and validateProfilePayload restore all 65 pages losslessly
  const merged = mergeProfileFromSupabase({
    ...profileRow,
    profile_state: stateRow,
  });
  assert.ok(merged);
  assert.equal(merged.notebookPages?.length, 65);
  assert.equal(merged.notebookPages?.[0].title, 'Session Journal #1');
  assert.equal(merged.notebookPages?.[64].title, 'Session Journal #65');
  assert.equal(merged.notebookPages?.[64].blocks.length, 3);

  const directValidated = validateProfilePayload({
    ...profile,
    notebookPages: undefined,
    notebookPagesCompressed: compressed,
  });
  assert.ok(directValidated);
  assert.equal(directValidated.notebookPages?.length, 65);

  // 3. saveLocalProfile never blocks even if notes push total profile size beyond 2.4 MB
  const hugePages = Array.from({ length: 120 }, (_, i) => {
    const p = createPageFromTemplate('blank');
    p.title = `Heavy Replay Case Study ${i + 1}`;
    p.blocks = [
      createBlock('paragraph', {
        content: `Heavy chart study note #${i + 1} `.repeat(800),
      }),
    ];
    return p;
  });
  const hugeProfile: UserProfileData = {
    ...profile,
    notebookPages: hugePages,
  };
  assert.ok(JSON.stringify(hugeProfile).length > 2_400_000);

  const storeMap = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => storeMap.get(k) ?? null,
    setItem: (k: string, v: string) => {
      storeMap.set(k, v);
    },
    removeItem: (k: string) => {
      storeMap.delete(k);
    },
  };

  const savedOk = saveLocalProfile(hugeProfile, mockStorage);
  assert.equal(savedOk, true, 'saveLocalProfile must succeed by deferring >2.4MB notes to IndexedDB');
  const rawStored = storeMap.get('quantreplay:profile:hamza_extended:v1');
  assert.ok(rawStored);
  assert.ok(JSON.parse(rawStored).notebookStoredInIdb === true);

  const reloaded = loadLocalProfile('hamza_extended', mockStorage);
  assert.ok(reloaded);
  assert.equal(reloaded.username, 'hamza_extended');
  assert.equal(reloaded.displayName, 'Hamza Extended');
});

