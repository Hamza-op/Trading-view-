import type {
  ChartPaneState,
  ChartSettings,
  ChartTemplate,
  ChartType,
  ChecklistItem,
  ClosedTrade,
  DrawingObject,
  DrawingStyle,
  DrawingTemplate,
  DrawingToolId,
  IndicatorInstance,
  InstrumentFriction,
  LayoutMode,
  MagnetMode,
  OpenPosition,
  PendingOrder,
  ReplayStepSize,
  ReplayedWindow,
  SavedRun,
  SymbolId,
  Timeframe,
} from './types';

export const WORKSPACE_STORAGE_KEY = 'quantreplay:workspace:v1';
export const CORE_BACKUP_STORAGE_KEY = 'quantreplay:core_backup:v1';
const MAX_LOCAL_BACKUP_CHARS = 2_500_000; // ~2.5 MB safety cap so localStorage never overflows

export interface PersistedWorkspaceSnapshot {
  version: 1;
  updatedAt: number;
  demoModeEnabled: boolean;
  layoutMode: LayoutMode;
  panes: ChartPaneState[];
  activePaneId: string;
  syncSymbol: boolean;
  syncCrosshair: boolean;
  syncTime: boolean;
  syncDrawings: boolean;
  magnetMode: MagnetMode;
  stayInDrawingMode: boolean;
  lockAllDrawings: boolean;
  hideDrawings: boolean;
  hideIndicators: boolean;
  hidePositions: boolean;
  showFavoritesBar: boolean;
  replayActive: boolean;
  replayTimestamp: number | null;
  replayStartTs: number | null;
  replayBarCount: number;
  replaySpeed: number;
  replayStepSize: ReplayStepSize;
  blindMode: boolean;
  blindRevealed: boolean;
  frictions: Record<SymbolId, InstrumentFriction>;
  selectedChecklistIds: string[];
  rightSidebarOpen: boolean;
  rightSidebarTab: 'watchlist' | 'alerts' | 'object_tree' | 'data_window';
  bottomDrawerOpen: boolean;
  bottomDrawerTab: 'positions' | 'journal' | 'analytics' | 'runs' | 'strategy';
  bottomDrawerHeight: number;
  orderPanelOpen: boolean;
}

export interface LocalCoreBackup {
  version: 1;
  updatedAt: number;
  activeSessionId?: string;
  drawings?: DrawingObject[];
  drawingTemplates?: DrawingTemplate[];
  toolDefaultStyles?: Partial<Record<DrawingToolId, Partial<DrawingStyle>>>;
  toolDefaultVisibility?: Partial<Record<DrawingToolId, Timeframe[]>>;
  startingBalance?: number;
  balance?: number;
  positions?: OpenPosition[];
  pendingOrders?: PendingOrder[];
  closedTrades?: ClosedTrade[];
  savedRuns?: SavedRun[];
  replayedWindows?: ReplayedWindow[];
  chartSettings?: ChartSettings;
  chartTemplates?: ChartTemplate[];
  defaultChartTemplateId?: string | null;
  favoriteTimeframes?: Timeframe[];
  favoriteChartTypes?: ChartType[];
  favoriteTools?: DrawingToolId[];
  indicators?: IndicatorInstance[];
  checklistItems?: ChecklistItem[];
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getBrowserStorage(storageOverride?: StorageLike | null): StorageLike | null {
  if (storageOverride !== undefined) return storageOverride;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Blocked in restricted iframe/privacy contexts
  }
  return null;
}

export function extractWorkspaceSnapshot(
  state: Omit<PersistedWorkspaceSnapshot, 'version' | 'updatedAt'>,
  now = Date.now()
): PersistedWorkspaceSnapshot {
  return {
    version: 1,
    updatedAt: now,
    demoModeEnabled: Boolean(state.demoModeEnabled),
    layoutMode: state.layoutMode,
    panes: state.panes.map((p) => ({ ...p })),
    activePaneId: state.activePaneId,
    syncSymbol: Boolean(state.syncSymbol),
    syncCrosshair: Boolean(state.syncCrosshair),
    syncTime: Boolean(state.syncTime),
    syncDrawings: Boolean(state.syncDrawings),
    magnetMode: state.magnetMode,
    stayInDrawingMode: Boolean(state.stayInDrawingMode),
    lockAllDrawings: Boolean(state.lockAllDrawings),
    hideDrawings: Boolean(state.hideDrawings),
    hideIndicators: Boolean(state.hideIndicators),
    hidePositions: Boolean(state.hidePositions),
    showFavoritesBar: Boolean(state.showFavoritesBar),
    replayActive: Boolean(state.replayActive),
    replayTimestamp: state.replayTimestamp ?? null,
    replayStartTs: state.replayStartTs ?? null,
    replayBarCount: Number.isFinite(state.replayBarCount) ? state.replayBarCount : 0,
    replaySpeed: Number.isFinite(state.replaySpeed) ? state.replaySpeed : 2,
    replayStepSize: state.replayStepSize,
    blindMode: Boolean(state.blindMode),
    blindRevealed: Boolean(state.blindRevealed),
    frictions: state.frictions,
    selectedChecklistIds: [...state.selectedChecklistIds],
    rightSidebarOpen: Boolean(state.rightSidebarOpen),
    rightSidebarTab: state.rightSidebarTab,
    bottomDrawerOpen: Boolean(state.bottomDrawerOpen),
    bottomDrawerTab: state.bottomDrawerTab,
    bottomDrawerHeight: Number.isFinite(state.bottomDrawerHeight)
      ? Math.max(180, Math.min(560, state.bottomDrawerHeight))
      : 290,
    orderPanelOpen: Boolean(state.orderPanelOpen),
  };
}

export function hasWorkspaceChanged(
  prev: Omit<PersistedWorkspaceSnapshot, 'version' | 'updatedAt'>,
  next: Omit<PersistedWorkspaceSnapshot, 'version' | 'updatedAt'>
): boolean {
  return (
    prev.demoModeEnabled !== next.demoModeEnabled ||
    prev.layoutMode !== next.layoutMode ||
    prev.panes !== next.panes ||
    prev.activePaneId !== next.activePaneId ||
    prev.syncSymbol !== next.syncSymbol ||
    prev.syncCrosshair !== next.syncCrosshair ||
    prev.syncTime !== next.syncTime ||
    prev.syncDrawings !== next.syncDrawings ||
    prev.magnetMode !== next.magnetMode ||
    prev.stayInDrawingMode !== next.stayInDrawingMode ||
    prev.lockAllDrawings !== next.lockAllDrawings ||
    prev.hideDrawings !== next.hideDrawings ||
    prev.hideIndicators !== next.hideIndicators ||
    prev.hidePositions !== next.hidePositions ||
    prev.showFavoritesBar !== next.showFavoritesBar ||
    prev.replayActive !== next.replayActive ||
    prev.replayTimestamp !== next.replayTimestamp ||
    prev.replayStartTs !== next.replayStartTs ||
    prev.replayBarCount !== next.replayBarCount ||
    prev.replaySpeed !== next.replaySpeed ||
    prev.replayStepSize !== next.replayStepSize ||
    prev.blindMode !== next.blindMode ||
    prev.blindRevealed !== next.blindRevealed ||
    prev.frictions !== next.frictions ||
    prev.selectedChecklistIds !== next.selectedChecklistIds ||
    prev.rightSidebarOpen !== next.rightSidebarOpen ||
    prev.rightSidebarTab !== next.rightSidebarTab ||
    prev.bottomDrawerOpen !== next.bottomDrawerOpen ||
    prev.bottomDrawerTab !== next.bottomDrawerTab ||
    prev.bottomDrawerHeight !== next.bottomDrawerHeight ||
    prev.orderPanelOpen !== next.orderPanelOpen
  );
}

export function saveLocalWorkspaceSnapshot(
  snapshot: PersistedWorkspaceSnapshot,
  storageOverride?: StorageLike | null
): boolean {
  const storage = getBrowserStorage(storageOverride);
  if (!storage) return false;
  try {
    storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(snapshot));
    return true;
  } catch {
    return false;
  }
}

export function loadLocalWorkspaceSnapshot(
  storageOverride?: StorageLike | null
): PersistedWorkspaceSnapshot | null {
  const storage = getBrowserStorage(storageOverride);
  if (!storage) return null;
  try {
    const raw = storage.getItem(WORKSPACE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedWorkspaceSnapshot> | null;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.panes) || parsed.panes.length === 0) {
      return null;
    }
    return parsed as PersistedWorkspaceSnapshot;
  } catch {
    return null;
  }
}

export function saveLocalCoreBackup(
  backup: Omit<LocalCoreBackup, 'version' | 'updatedAt'>,
  storageOverride?: StorageLike | null,
  now = Date.now()
): boolean {
  const storage = getBrowserStorage(storageOverride);
  if (!storage) return false;
  try {
    const payload: LocalCoreBackup = {
      version: 1,
      updatedAt: now,
      ...backup,
    };
    const serialized = JSON.stringify(payload);
    if (serialized.length <= MAX_LOCAL_BACKUP_CHARS) {
      storage.setItem(CORE_BACKUP_STORAGE_KEY, serialized);
      return true;
    }
    // If savedRuns/history makes payload too large for localStorage, keep essential live session + drawings
    const compact: LocalCoreBackup = {
      version: 1,
      updatedAt: now,
      activeSessionId: backup.activeSessionId,
      drawings: backup.drawings,
      drawingTemplates: backup.drawingTemplates,
      startingBalance: backup.startingBalance,
      balance: backup.balance,
      positions: backup.positions,
      pendingOrders: backup.pendingOrders,
      closedTrades: backup.closedTrades?.slice(0, 300),
      chartSettings: backup.chartSettings,
      favoriteTimeframes: backup.favoriteTimeframes,
      favoriteChartTypes: backup.favoriteChartTypes,
      favoriteTools: backup.favoriteTools,
      indicators: backup.indicators,
      checklistItems: backup.checklistItems,
    };
    const compactSerialized = JSON.stringify(compact);
    if (compactSerialized.length <= MAX_LOCAL_BACKUP_CHARS) {
      storage.setItem(CORE_BACKUP_STORAGE_KEY, compactSerialized);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function loadLocalCoreBackup(
  storageOverride?: StorageLike | null
): LocalCoreBackup | null {
  const storage = getBrowserStorage(storageOverride);
  if (!storage) return null;
  try {
    const raw = storage.getItem(CORE_BACKUP_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalCoreBackup> | null;
    if (!parsed || parsed.version !== 1) return null;
    return parsed as LocalCoreBackup;
  } catch {
    return null;
  }
}

/**
 * Picks the freshest workspace snapshot between localStorage and IndexedDB.
 */
export function selectNewestWorkspaceSnapshot(
  localSnap: PersistedWorkspaceSnapshot | null,
  idbSnap: PersistedWorkspaceSnapshot | null
): PersistedWorkspaceSnapshot | null {
  if (!localSnap) return idbSnap;
  if (!idbSnap) return localSnap;
  return (idbSnap.updatedAt ?? 0) > (localSnap.updatedAt ?? 0) ? idbSnap : localSnap;
}

/**
 * Requests browser persistent storage so IndexedDB and localStorage are protected
 * from automatic eviction until the user explicitly clears site data.
 */
let persistRequested = false;
export async function requestPersistentBrowserStorage(): Promise<boolean> {
  if (persistRequested) return true;
  persistRequested = true;
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.storage &&
      typeof navigator.storage.persist === 'function'
    ) {
      const already =
        typeof navigator.storage.persisted === 'function'
          ? await navigator.storage.persisted()
          : false;
      if (already) return true;
      return await navigator.storage.persist();
    }
  } catch {
    // Ignore if unsupported
  }
  return false;
}
