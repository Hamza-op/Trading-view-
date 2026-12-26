import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CloudOff,
  Copy,
  Download,
  HardDrive,
  Link2,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
  User,
  UserPlus,
  Users,
} from 'lucide-react';
import { useTradingStore } from '../store/useTradingStore';
import {
  buildProfileShareUrl,
  getAvatarColor,
  getAvatarInitials,
  isValidUsername,
  normalizeUsername,
} from '../data/profileStorage';
import { isSupabaseConfigured } from '../data/profileSyncManager';
import {
  StudioModal,
  StudioModalBackdrop,
  StudioModalHeader,
} from './ui/StudioModal';

function formatRelativeTime(ts: number | null): string {
  if (!ts || !Number.isFinite(ts) || ts <= 0) return 'Not saved yet';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 15) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const days = Math.floor(hr / 24);
  return `${days}d ago`;
}

export const ProfileModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const activeUsername = useTradingStore((s) => s.activeProfileUsername);
  const activeDisplayName = useTradingStore((s) => s.activeProfileDisplayName);
  const activeAvatarColor = useTradingStore((s) => s.activeProfileAvatarColor);
  const syncStatus = useTradingStore((s) => s.profileSyncStatus);
  const syncError = useTradingStore((s) => s.profileSyncError);
  const lastSavedAt = useTradingStore((s) => s.profileLastSavedAt);
  const knownProfiles = useTradingStore((s) => s.knownProfiles);

  const switchProfile = useTradingStore((s) => s.switchProfile);
  const refreshKnownProfiles = useTradingStore((s) => s.refreshKnownProfiles);
  const syncActiveProfileNow = useTradingStore((s) => s.syncActiveProfileNow);
  const copySettingsFromProfile = useTradingStore((s) => s.copySettingsFromProfile);
  const exportActiveProfileJson = useTradingStore((s) => s.exportActiveProfileJson);
  const importProfileJson = useTradingStore((s) => s.importProfileJson);
  const deleteUserProfile = useTradingStore((s) => s.deleteUserProfile);
  const requestConfirm = useTradingStore((s) => s.requestConfirm);
  const showToast = useTradingStore((s) => s.showToast);

  const [usernameInput, setUsernameInput] = useState('');
  const [seedFromCurrent, setSeedFromCurrent] = useState(true);
  const [busyUser, setBusyUser] = useState<string | null>(null);
  const [refreshingList, setRefreshingList] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setRefreshingList(true);
    void refreshKnownProfiles().finally(() => setRefreshingList(false));
  }, [refreshKnownProfiles]);

  const normalizedDraft = normalizeUsername(usernameInput);
  const draftValid = isValidUsername(normalizedDraft);
  const existingMatch = knownProfiles.find((p) => p.username === normalizedDraft);

  const handleSubmitUsername = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftValid) {
      showToast('Enter 2–24 characters (letters, numbers, - or _)', 'warning');
      return;
    }
    setBusyUser(normalizedDraft);
    try {
      const ok = await switchProfile(normalizedDraft, {
        displayName: usernameInput.trim().replace(/^@+/, ''),
        seedFromCurrent: existingMatch ? undefined : seedFromCurrent,
      });
      if (ok) {
        setUsernameInput('');
        onClose();
      }
    } finally {
      setBusyUser(null);
    }
  };

  const handleSelectProfile = async (uname: string) => {
    setBusyUser(uname);
    try {
      const ok = await switchProfile(uname);
      if (ok) onClose();
    } finally {
      setBusyUser(null);
    }
  };

  const handleCopyShareLink = async (uname: string) => {
    const link = buildProfileShareUrl(uname);
    try {
      await navigator.clipboard.writeText(link);
      showToast(`Copied direct link for @${uname}`, 'success');
    } catch {
      showToast(link, 'info');
    }
  };

  const handleExportJson = () => {
    const json = exportActiveProfileJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `quantreplay-profile-${activeUsername || 'guest'}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Profile JSON exported', 'success');
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        void importProfileJson(reader.result);
      }
    };
    reader.onerror = () => {
      showToast('Failed to read profile JSON file', 'error');
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <StudioModalBackdrop onClose={onClose}>
      <StudioModal
        size="lg"
        ariaLabel="Profiles"
        testId="profile-modal"
      >
        <StudioModalHeader
          icon={<Users className="w-4 h-4" strokeWidth={1.85} />}
          accent="blue"
          title="Profiles"
          badge={`${knownProfiles.length} saved`}
          onClose={onClose}
          closeAriaLabel="Close Profiles"
        />

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 pb-[max(16px,env(safe-area-inset-bottom))]">
          {/* Active Profile Summary Banner */}
          <div className="rounded-xl bg-[#0E1015] border border-white/[0.07] p-3.5 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className="w-9 h-9 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0 shadow-inner"
                style={{ backgroundColor: activeUsername ? activeAvatarColor : '#3D3D3D' }}
              >
                {activeUsername ? (
                  getAvatarInitials(activeDisplayName || activeUsername)
                ) : (
                  <User className="w-4 h-4 text-[#9598A1]" />
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[13px] font-semibold text-[#F2F2F2] truncate">
                    {activeUsername ? `@${activeUsername}` : 'Guest (No profile selected)'}
                  </span>
                  {activeUsername && (
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium ${
                        syncStatus === 'synced_server'
                          ? 'bg-[#2962FF]/15 text-[#60A5FA]'
                          : syncStatus === 'saving'
                          ? 'bg-[#2962FF]/15 text-[#7CA8FF]'
                          : syncStatus === 'error'
                          ? 'bg-[#F23645]/15 text-[#F23645]'
                          : 'bg-[#2E2E2E] text-[#9598A1]'
                      }`}
                    >
                      {syncStatus === 'saving' && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
                      {syncStatus === 'synced_server' && <HardDrive className="w-2.5 h-2.5" />}
                      {syncStatus === 'error' && <CloudOff className="w-2.5 h-2.5" />}
                      {syncStatus === 'synced_server'
                        ? 'Synced to Server'
                        : syncStatus === 'saving'
                        ? 'Saving...'
                        : syncStatus === 'error'
                        ? 'Sync Error'
                        : 'Saved in Browser'}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-[#9598A1] mt-0.5">
                  {activeUsername
                    ? syncStatus === 'synced_server'
                      ? `Auto-saves all settings, drawings, alerts & trades · ${formatRelativeTime(lastSavedAt)}`
                      : `Stored in this browser${lastSavedAt ? ` · ${formatRelativeTime(lastSavedAt)}` : ''}`
                    : 'Enter a username below to keep separate settings, drawings & trades'}
                </div>
                {syncError && (
                  <div className="text-[11px] text-[#F23645] mt-1">{syncError}</div>
                )}
              </div>
            </div>

            {activeUsername && (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void syncActiveProfileNow({ force: true })}
                  disabled={syncStatus === 'saving'}
                  title="Save now (Ctrl+S)"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white font-medium text-[11px] disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${syncStatus === 'saving' ? 'animate-spin' : ''}`}
                  />
                  <span>Save Now</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyShareLink(activeUsername)}
                  title={`Copy direct link (?user=${activeUsername})`}
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded bg-[#2E2E2E] hover:bg-[#3A3A3A] text-[#DBDBDB] text-[11px]"
                >
                  <Link2 className="w-3 h-3" />
                  <span className="hidden sm:inline">Copy Link</span>
                </button>
              </div>
            )}
          </div>

          {/* Enter / Create Username Form */}
          <form onSubmit={(e) => void handleSubmitUsername(e)} className="space-y-2">
            <label className="block text-[11px] font-semibold text-[#9598A1]">
              Create or Switch Profile
            </label>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9598A1] font-semibold">
                  @
                </span>
                <input
                  type="text"
                  autoFocus
                  data-testid="profile-username-input"
                  value={usernameInput}
                  onChange={(e) => setUsernameInput(e.target.value)}
                  placeholder="e.g. hamza, ali, sara..."
                  maxLength={24}
                  className="w-full bg-[#0F0F0F] border border-[#2E2E2E] focus:border-[#2962FF] rounded pl-7 pr-3 py-2 text-xs text-[#F2F2F2] placeholder:text-[#9598A1] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                data-testid="profile-submit-btn"
                disabled={!draftValid || busyUser !== null}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white font-semibold text-xs disabled:opacity-40 shrink-0"
              >
                {busyUser === normalizedDraft ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <UserPlus className="w-3.5 h-3.5" />
                )}
                <span>{existingMatch ? 'Load Profile' : 'Use Username'}</span>
              </button>
            </div>
            {draftValid && !existingMatch && (
              <label className="flex items-center gap-2 text-[11px] text-[#9598A1] cursor-pointer pt-0.5">
                <input
                  type="checkbox"
                  checked={seedFromCurrent}
                  onChange={(e) => setSeedFromCurrent(e.target.checked)}
                  className="accent-[#2962FF]"
                />
                <span>
                  Keep current chart settings &amp; drawings for <strong className="text-[#DBDBDB]">@{normalizedDraft}</strong> (uncheck to start fresh)
                </span>
              </label>
            )}
          </form>

          {/* Saved Profiles List */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-[#9598A1]">
                Saved Profiles ({knownProfiles.length})
              </span>
              <button
                type="button"
                onClick={() => {
                  setRefreshingList(true);
                  void refreshKnownProfiles().finally(() => setRefreshingList(false));
                }}
                className="inline-flex items-center gap-1 text-[11px] text-[#7CA8FF] hover:underline"
              >
                <RefreshCw className={`w-3 h-3 ${refreshingList ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>

            {knownProfiles.length === 0 ? (
              <div className="rounded-md bg-[#0F0F0F] border border-dashed border-[#2E2E2E] p-5 text-center text-[#9598A1] text-xs">
                No profiles saved yet. Type a username above to create your workspace — every setting auto-saves locally.
              </div>
            ) : (
              <div className="space-y-1.5 max-h-64 overflow-y-auto pr-0.5">
                {knownProfiles.map((p) => {
                  const isCurrent = p.username === activeUsername;
                  const isBusy = busyUser === p.username;
                  return (
                    <div
                      key={p.username}
                      data-testid={`profile-row-${p.username}`}
                      className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-md border transition-colors ${
                        isCurrent
                          ? 'bg-[#2962FF]/12 border-[#2962FF]/50'
                          : 'bg-[#0F0F0F] border-[#2E2E2E] hover:border-[#3D3D3D]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void handleSelectProfile(p.username)}
                        disabled={busyUser !== null}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                      >
                        <div
                          className="w-7 h-7 rounded-full flex items-center justify-center text-white text-[11px] font-bold shrink-0"
                          style={{ backgroundColor: p.avatarColor || getAvatarColor(p.username) }}
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            getAvatarInitials(p.displayName || p.username)
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-[#F2F2F2] truncate text-xs">
                              @{p.username}
                            </span>
                            {isCurrent && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-[#2962FF] text-white font-medium">
                                <Check className="w-2.5 h-2.5" /> Active
                              </span>
                            )}
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#1E1E1E] border border-[#2E2E2E] text-[#9598A1]">
                              {p.source === 'both'
                                ? 'Local + Server'
                                : p.source === 'server'
                                ? 'Server'
                                : 'Local'}
                            </span>
                          </div>
                          <div className="text-[10.5px] text-[#9598A1]">
                            {formatRelativeTime(p.updatedAt)}
                          </div>
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        {!isCurrent && (
                          <button
                            type="button"
                            onClick={() => void copySettingsFromProfile(p.username, 'settings_only')}
                            title={`Copy @${p.username}'s chart settings, indicators & layout into your workspace`}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#2E2E2E] hover:bg-[#3A3A3A] text-[#DBDBDB] text-[10.5px] font-medium"
                          >
                            <Copy className="w-3 h-3" />
                            <span className="hidden sm:inline">Copy Settings</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleCopyShareLink(p.username)}
                          title={`Copy direct link (?user=${p.username})`}
                          aria-label={`Copy link for ${p.username}`}
                          className="p-1.5 rounded text-[#9598A1] hover:text-[#DBDBDB] hover:bg-[#2E2E2E]"
                        >
                          <Link2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            requestConfirm({
                              title: `Remove profile @${p.username}?`,
                              message:
                                'This removes the saved profile from this browser (and local server if running).',
                              confirmLabel: 'Remove',
                              danger: true,
                              onConfirm: () => void deleteUserProfile(p.username),
                            })
                          }
                          title={`Remove @${p.username}`}
                          aria-label={`Delete profile ${p.username}`}
                          className="p-1.5 rounded text-[#9598A1] hover:text-[#F23645] hover:bg-[#2E2E2E]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* JSON Backup Footer */}
          <div className="border-t border-[#2E2E2E] pt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleExportJson}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#0F0F0F] hover:bg-[#2E2E2E] border border-[#2E2E2E] text-[#DBDBDB] text-[11px]"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export JSON</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#0F0F0F] hover:bg-[#2E2E2E] border border-[#2E2E2E] text-[#DBDBDB] text-[11px]"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Import JSON</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleImportFile}
                className="hidden"
              />
            </div>
            <span className="text-[11px] text-[#9598A1]">
              {isSupabaseConfigured()
                ? 'Supabase cloud sync enabled'
                : 'Browser + local server storage'}
            </span>
          </div>
        </div>
      </StudioModal>
    </StudioModalBackdrop>
  );
};
