import React from 'react';
import {
  BookOpen,
  CandlestickChart,
  Cloud,
  CloudOff,
  ExternalLink,
  Loader2,
  NotebookPen,
  User,
} from 'lucide-react';
import { getAvatarInitials } from '../data/profileStorage';
import { useTradingStore } from '../store/useTradingStore';

export const WorkspaceTabBar: React.FC = () => {
  const workspaceView = useTradingStore((s) => s.workspaceView);
  const setWorkspaceView = useTradingStore((s) => s.setWorkspaceView);
  const setActiveModal = useTradingStore((s) => s.setActiveModal);
  const activeProfileUsername = useTradingStore((s) => s.activeProfileUsername);
  const activeProfileDisplayName = useTradingStore((s) => s.activeProfileDisplayName);
  const activeProfileAvatarColor = useTradingStore((s) => s.activeProfileAvatarColor);
  const profileSyncStatus = useTradingStore((s) => s.profileSyncStatus);
  const profileSyncError = useTradingStore((s) => s.profileSyncError);
  const candleCaptureRequest = useTradingStore((s) => s.candleCaptureRequest);

  const isNotebook = workspaceView === 'notebook';
  const isCheatSheet = workspaceView === 'cheatsheet';
  const isChart = !isNotebook && !isCheatSheet;

  const handleOpenInNewBrowserTab = (targetTab: 'chart' | 'notebook' | 'cheatsheet') => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (targetTab === 'notebook') {
      url.searchParams.set('tab', 'notebook');
    } else if (targetTab === 'cheatsheet') {
      url.searchParams.set('tab', 'cheatsheet');
    } else {
      url.searchParams.delete('tab');
    }
    window.open(url.toString(), '_blank', 'noopener,noreferrer');
  };

  return (
    <nav
      aria-label="Workspace tabs"
      className="h-[38px] sm:h-[36px] shrink-0 bg-[#0B0D11] border-b border-white/[0.08] flex items-center justify-between px-2 sm:px-3 select-none z-[45] w-full"
    >
      {/* Left: Clean Top-Level Tabs */}
      <div className="flex items-center h-full gap-1 min-w-0">
        <span className="hidden md:inline-flex items-center gap-1.5 mr-2.5 text-[12px] font-bold tracking-tight text-[#E2E8F0]">
          <span className="w-5 h-5 rounded-md bg-[#2962FF] text-white text-[11px] font-extrabold flex items-center justify-center shadow-[0_0_12px_rgba(41,98,255,0.45)]">
            Q
          </span>
          <span>QuantReplay</span>
        </span>

        <div role="tablist" aria-label="Main sections" className="flex items-center h-full gap-0.5">
          <button
            type="button"
            role="tab"
            aria-selected={isChart}
            data-testid="workspace-mode-chart"
            onClick={() => setWorkspaceView('chart')}
            className={`relative h-full inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 text-[12px] sm:text-[12.5px] font-semibold transition-colors ${
              isChart
                ? 'text-white bg-[#141720]/90'
                : 'text-[#8B909B] hover:text-[#E2E8F0] hover:bg-white/[0.03]'
            }`}
          >
            <CandlestickChart
              className={`w-3.5 h-3.5 ${isChart ? 'text-[#7CA8FF]' : 'text-current'}`}
              strokeWidth={1.85}
            />
            <span>Chart</span>
            {candleCaptureRequest?.active && isChart && (
              <span className="ml-0.5 w-1.5 h-1.5 rounded-full bg-[#2962FF] animate-pulse" />
            )}
            {isChart && (
              <span className="absolute bottom-0 inset-x-0 h-[2px] bg-[#2962FF]" />
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={isNotebook}
            data-testid="workspace-mode-notebook"
            onClick={() => setWorkspaceView('notebook')}
            className={`relative h-full inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 text-[12px] sm:text-[12.5px] font-semibold transition-colors ${
              isNotebook
                ? 'text-white bg-[#141720]/90'
                : 'text-[#8B909B] hover:text-[#E2E8F0] hover:bg-white/[0.03]'
            }`}
          >
            <NotebookPen
              className={`w-3.5 h-3.5 ${isNotebook ? 'text-[#7CA8FF]' : 'text-current'}`}
              strokeWidth={1.85}
            />
            <span>Notebook</span>
            {isNotebook && (
              <span className="absolute bottom-0 inset-x-0 h-[2px] bg-[#2962FF]" />
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={isCheatSheet}
            data-testid="workspace-mode-cheatsheet"
            onClick={() => setWorkspaceView('cheatsheet')}
            className={`relative h-full inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 text-[12px] sm:text-[12.5px] font-semibold transition-colors ${
              isCheatSheet
                ? 'text-white bg-[#141720]/90'
                : 'text-[#8B909B] hover:text-[#E2E8F0] hover:bg-white/[0.03]'
            }`}
          >
            <BookOpen
              className={`w-3.5 h-3.5 ${isCheatSheet ? 'text-[#34D399]' : 'text-current'}`}
              strokeWidth={1.85}
            />
            <span className="hidden sm:inline">Cheat Sheet</span>
            <span className="inline sm:hidden">Guide</span>
            {isCheatSheet && (
              <span className="absolute bottom-0 inset-x-0 h-[2px] bg-[#10B981]" />
            )}
          </button>
        </div>

        <button
          type="button"
          onClick={() =>
            handleOpenInNewBrowserTab(
              isCheatSheet ? 'cheatsheet' : isNotebook ? 'chart' : 'notebook'
            )
          }
          title={
            isCheatSheet
              ? 'Open Cheat Sheet in a new browser tab'
              : isNotebook
              ? 'Open Chart in a new browser tab'
              : 'Open Notebook in a new browser tab'
          }
          aria-label={
            isCheatSheet
              ? 'Open Cheat Sheet in a new browser tab'
              : isNotebook
              ? 'Open Chart in a new browser tab'
              : 'Open Notebook in a new browser tab'
          }
          className="ml-0.5 p-1.5 rounded-md text-[#6B7280] hover:text-[#CBD5E1] hover:bg-white/[0.05] transition-colors"
        >
          <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>
      </div>

      {/* Right: Unified Profile & Live Cloud Sync Pill */}
      <button
        type="button"
        data-testid="toolbar-profile-btn"
        onClick={() => setActiveModal('profile')}
        title={
          activeProfileUsername
            ? `@${activeProfileUsername} — ${
                profileSyncStatus === 'synced_server'
                  ? 'Synced to cloud'
                  : profileSyncStatus === 'saving'
                  ? 'Saving changes...'
                  : profileSyncStatus === 'error'
                  ? `Sync error: ${profileSyncError || 'click to view'}`
                  : 'Saved in this browser'
              }`
            : 'Pick your username to load & auto-save all settings'
        }
        aria-label="Profile Switcher"
        className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg hover:bg-white/[0.06] text-[12px] font-medium text-[#CBD5E1] transition-colors min-w-0 shrink-0"
      >
        <span
          className="relative w-[20px] h-[20px] rounded-full flex items-center justify-center text-[9.5px] font-bold text-white shrink-0"
          style={{
            backgroundColor: activeProfileUsername ? activeProfileAvatarColor : '#262A35',
          }}
        >
          {activeProfileUsername ? (
            getAvatarInitials(activeProfileDisplayName || activeProfileUsername)
          ) : (
            <User className="w-3 h-3 text-[#CBD5E1]" strokeWidth={1.8} />
          )}
          {activeProfileUsername && (
            <span
              className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-[#0B0D11] ${
                profileSyncStatus === 'synced_server'
                  ? 'bg-[#089981]'
                  : profileSyncStatus === 'saving'
                  ? 'bg-[#2962FF] animate-pulse'
                  : profileSyncStatus === 'error'
                  ? 'bg-[#F23645]'
                  : 'bg-[#9598A1]'
              }`}
            />
          )}
        </span>
        <span className="truncate max-w-[96px] sm:max-w-[140px]">
          {activeProfileUsername ? `@${activeProfileUsername}` : 'Profile'}
        </span>
        {activeProfileUsername && profileSyncStatus === 'saving' && (
          <Loader2 className="w-3 h-3 text-[#7CA8FF] animate-spin shrink-0" />
        )}
        {activeProfileUsername && profileSyncStatus === 'synced_server' && (
          <Cloud className="w-3.5 h-3.5 text-[#089981] shrink-0" />
        )}
        {activeProfileUsername && profileSyncStatus === 'error' && (
          <CloudOff className="w-3.5 h-3.5 text-[#F23645] shrink-0" />
        )}
      </button>
    </nav>
  );
};
