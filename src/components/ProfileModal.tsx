import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Cloud,
  CloudOff,
  Copy,
  Download,
  Eye,
  EyeOff,
  GitBranch,
  HardDrive,
  Link2,
  Loader2,
  RefreshCw,
  Share2,
  Trash2,
  Upload,
  User,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useTradingStore } from '../store/useTradingStore';
import {
  buildProfileShareUrl,
  getAvatarColor,
  getAvatarInitials,
  isValidUsername,
  normalizeUsername,
} from '../data/profileStorage';
import { buildTeamInviteUrl, testGitHubConnection } from '../data/githubSync';
import {
  StudioModal,
  StudioModalBackdrop,
  StudioModalHeader,
} from './ui/StudioModal';

function formatRelativeTime(ts: number | null): string {
  if (!ts || !Number.isFinite(ts) || ts <= 0) return 'Synced on GitHub';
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
  const ghConfig = useTradingStore((s) => s.githubSyncConfig);

  const switchProfile = useTradingStore((s) => s.switchProfile);
  const refreshKnownProfiles = useTradingStore((s) => s.refreshKnownProfiles);
  const setGitHubSyncConfig = useTradingStore((s) => s.setGitHubSyncConfig);
  const syncActiveProfileNow = useTradingStore((s) => s.syncActiveProfileNow);
  const copySettingsFromProfile = useTradingStore((s) => s.copySettingsFromProfile);
  const exportActiveProfileJson = useTradingStore((s) => s.exportActiveProfileJson);
  const importProfileJson = useTradingStore((s) => s.importProfileJson);
  const deleteUserProfile = useTradingStore((s) => s.deleteUserProfile);
  const requestConfirm = useTradingStore((s) => s.requestConfirm);
  const showToast = useTradingStore((s) => s.showToast);

  const [tab, setTab] = useState<'profiles' | 'github'>('profiles');
  const [usernameInput, setUsernameInput] = useState('');
  const [seedFromCurrent, setSeedFromCurrent] = useState(true);
  const [busyUser, setBusyUser] = useState<string | null>(null);
  const [refreshingList, setRefreshingList] = useState(false);

  // GitHub Sync local draft
  const [ghOwner, setGhOwner] = useState(ghConfig.owner);
  const [ghRepo, setGhRepo] = useState(ghConfig.repo);
  const [ghBranch, setGhBranch] = useState(ghConfig.branch);
  const [ghToken, setGhToken] = useState(ghConfig.token);
  const [ghAutoSync, setGhAutoSync] = useState(ghConfig.autoSync);
  const [showToken, setShowToken] = useState(false);
  const [testingGh, setTestingGh] = useState(false);
  const [ghTestResult, setGhTestResult] = useState<{
    ok: boolean;
    canWrite: boolean;
    message: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setGhOwner(ghConfig.owner);
    setGhRepo(ghConfig.repo);
    setGhBranch(ghConfig.branch);
    setGhToken(ghConfig.token);
    setGhAutoSync(ghConfig.autoSync);
  }, [ghConfig.owner, ghConfig.repo, ghConfig.branch, ghConfig.token, ghConfig.autoSync]);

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

  const handleCopyTeamInviteLink = async (prefillUsername?: string) => {
    const cfgToShare = {
      owner: (ghOwner || ghConfig.owner).trim(),
      repo: (ghRepo || ghConfig.repo).trim(),
      branch: (ghBranch || ghConfig.branch || 'profiles-data').trim(),
      token: (ghToken || ghConfig.token).trim(),
      autoSync: true,
    };
    if (!cfgToShare.token) {
      showToast('Paste your GitHub token in the GitHub Sync tab first', 'warning');
      setTab('github');
      return;
    }
    const inviteUrl = buildTeamInviteUrl(cfgToShare, prefillUsername);
    try {
      await navigator.clipboard.writeText(inviteUrl);
      showToast(
        prefillUsername
          ? `Copied 1-click invite link for @${prefillUsername} (share privately in team chat)`
          : 'Copied 1-click Team Invite Link! Share privately in your team chat.',
        'success'
      );
    } catch {
      showToast('Clipboard blocked — copy from address bar or allow clipboard', 'warning');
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

  const handleSaveGitHubConfig = async (syncAfter: boolean) => {
    const nextCfg = {
      owner: ghOwner.trim(),
      repo: ghRepo.trim(),
      branch: ghBranch.trim() || 'profiles-data',
      token: ghToken.trim(),
      autoSync: ghAutoSync,
    };
    setGitHubSyncConfig(nextCfg);
    setTestingGh(true);
    try {
      const result = await testGitHubConnection(nextCfg);
      setGhTestResult(result);
      if (result.ok && syncAfter && activeUsername) {
        await syncActiveProfileNow({ force: true });
      } else if (result.ok) {
        showToast(result.message, 'success');
      } else {
        showToast(result.message, 'error');
      }
    } finally {
      setTestingGh(false);
    }
  };

  return (
    <StudioModalBackdrop onClose={onClose}>
      <StudioModal
        size="lg"
        ariaLabel="Team Profile Switcher"
        testId="profile-modal"
      >
        <StudioModalHeader
          icon={<Users className="w-4 h-4" strokeWidth={1.85} />}
          accent="blue"
          title="Team Profiles"
          badge={`${knownProfiles.length} profiles`}
          onClose={onClose}
          closeAriaLabel="Close Team Profiles"
        />

        {/* Studio Segmented Tab Strip */}
        <div className="flex items-center gap-1 px-4 py-2 bg-[#14161B] border-b border-white/[0.07] shrink-0">
          <button
            type="button"
            onClick={() => setTab('profiles')}
            className={`h-7 px-3 rounded-lg text-[12px] font-medium transition-all ${
              tab === 'profiles'
                ? 'bg-[#2962FF] text-white shadow-[0_1px_8px_rgba(41,98,255,0.35)]'
                : 'bg-white/[0.04] border border-white/[0.06] text-[#9EA3B0] hover:text-[#F4F5F7] hover:bg-white/[0.08]'
            }`}
          >
            Profiles ({knownProfiles.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('github')}
            className={`h-7 px-3 rounded-lg text-[12px] font-medium transition-all inline-flex items-center gap-1.5 ${
              tab === 'github'
                ? 'bg-[#2962FF] text-white shadow-[0_1px_8px_rgba(41,98,255,0.35)]'
                : 'bg-white/[0.04] border border-white/[0.06] text-[#9EA3B0] hover:text-[#F4F5F7] hover:bg-white/[0.08]'
            }`}
          >
            <GitBranch className="w-3.5 h-3.5" />
            <span>GitHub Sync</span>
            {ghConfig.token && (
              <span className="w-1.5 h-1.5 rounded-full bg-[#34D399]" />
            )}
          </button>
        </div>

        {tab === 'profiles' ? (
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
                      {activeUsername ? `@${activeUsername}` : 'Guest (No username selected)'}
                    </span>
                    {activeUsername && (
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium ${
                          syncStatus === 'synced_github'
                            ? 'bg-[#089981]/15 text-[#089981]'
                            : syncStatus === 'synced_server'
                            ? 'bg-[#2962FF]/15 text-[#60A5FA]'
                            : syncStatus === 'saving'
                            ? 'bg-[#2962FF]/15 text-[#7CA8FF]'
                            : syncStatus === 'error'
                            ? 'bg-[#F23645]/15 text-[#F23645]'
                            : 'bg-[#2E2E2E] text-[#9598A1]'
                        }`}
                      >
                        {syncStatus === 'saving' && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
                        {syncStatus === 'synced_github' && <Cloud className="w-2.5 h-2.5" />}
                        {syncStatus === 'synced_server' && <HardDrive className="w-2.5 h-2.5" />}
                        {syncStatus === 'error' && <CloudOff className="w-2.5 h-2.5" />}
                        {syncStatus === 'synced_github'
                          ? 'Synced to GitHub'
                          : syncStatus === 'synced_server'
                          ? 'Synced to Server'
                          : syncStatus === 'saving'
                          ? 'Saving...'
                          : syncStatus === 'error'
                          ? 'Sync Error'
                          : 'Saved Locally'}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[#9598A1] mt-0.5">
                    {activeUsername
                      ? syncStatus === 'synced_github' || syncStatus === 'synced_server'
                        ? lastSavedAt
                          ? `Auto-saves all settings, drawings, alerts & trades · ${formatRelativeTime(lastSavedAt)}`
                          : 'Synced — all changes auto-save'
                        : ghConfig.token
                        ? `Saved locally · ${lastSavedAt ? formatRelativeTime(lastSavedAt) : 'Sync pending'}`
                        : `This browser only${lastSavedAt ? ` · ${formatRelativeTime(lastSavedAt)}` : ''} — connect GitHub Sync for cross-device`
                      : 'Enter your username below so every setting, drawing & trade loads automatically'}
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
                    title="Save & Sync now (Ctrl+S)"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white font-medium text-[11px] disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${syncStatus === 'saving' ? 'animate-spin' : ''}`}
                    />
                    <span>Sync Now</span>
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

            {/* Enter / Create Username Form (Zero Password!) */}
            <form onSubmit={(e) => void handleSubmitUsername(e)} className="space-y-2">
              <label className="block text-[11px] font-semibold text-[#9598A1]">
                Enter Your Username (No password needed)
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

            {/* Saved Team Profiles List */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[#9598A1]">
                  Team Members ({knownProfiles.length})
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
                  <span>Refresh from GitHub</span>
                </button>
              </div>

              {knownProfiles.length === 0 ? (
                <div className="rounded-md bg-[#0F0F0F] border border-dashed border-[#2E2E2E] p-5 text-center text-[#9598A1]">
                  No profiles saved yet. Type your username above to create your workspace — every setting will auto-save.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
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
                              <span className="font-semibold text-[#F2F2F2] truncate">
                                @{p.username}
                              </span>
                              {isCurrent && (
                                <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-[#2962FF] text-white font-medium">
                                  <Check className="w-2.5 h-2.5" /> Active
                                </span>
                              )}
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#1E1E1E] border border-[#2E2E2E] text-[#9598A1]">
                                {p.source === 'both'
                                  ? 'Local + GitHub'
                                  : p.source === 'github'
                                  ? 'GitHub'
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
                                title: `Remove local profile @${p.username}?`,
                                message:
                                  'This removes the local copy stored in this browser. Any copy already synced on GitHub stays safe.',
                                confirmLabel: 'Remove Local',
                                danger: true,
                                onConfirm: () => void deleteUserProfile(p.username),
                              })
                            }
                            title={`Remove @${p.username} from this browser`}
                            aria-label={`Delete local profile ${p.username}`}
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

            {/* Quick GitHub Sync Hint + JSON Backup */}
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

              {ghConfig.token ? (
                <button
                  type="button"
                  data-testid="copy-team-invite-btn"
                  onClick={() => void handleCopyTeamInviteLink()}
                  title="Copy a 1-click private link so teammates connect GitHub sync automatically without touching any token"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#089981]/15 hover:bg-[#089981]/25 border border-[#089981]/45 text-[#26A69A] font-medium text-[11px] transition-colors"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>Copy Team Invite Link</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setTab('github')}
                  className="inline-flex items-center gap-1 text-[11px] text-[#7CA8FF] hover:underline"
                >
                  <GitBranch className="w-3.5 h-3.5" />
                  <span>Admin: Connect GitHub auto-save →</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          /* TAB 2: GITHUB REPOSITORY SYNC (Zero external clouds!) */
          <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3.5 pb-[env(safe-area-inset-bottom)]">
            <div className="rounded-md bg-[#0F0F0F] border border-[#2E2E2E] p-3 space-y-1.5 text-[11.5px] text-[#9598A1] leading-relaxed">
              <div className="font-semibold text-[#F2F2F2] flex items-center gap-1.5">
                <GitBranch className="w-3.5 h-3.5 text-[#089981]" />
                <span>Pure GitHub Storage (No external database or cloud)</span>
              </div>
              <p>
                Each teammate&apos;s settings, indicators, drawings, alerts, and trades are saved as{' '}
                <code className="px-1 py-0.5 rounded bg-[#1E1E1E] text-[#DBDBDB]">
                  profiles/&lt;username&gt;.json
                </code>{' '}
                on a separate{' '}
                <code className="px-1 py-0.5 rounded bg-[#1E1E1E] text-[#DBDBDB]">
                  {ghBranch || 'profiles-data'}
                </code>{' '}
                branch (so it never touches <code className="text-[#DBDBDB]">main</code> or retriggers GitHub Pages).
              </p>
              <p>
                <strong className="text-[#DBDBDB]">Reading</strong> works with zero setup on public repos. For{' '}
                <strong className="text-[#DBDBDB]">auto-saving</strong> from any browser, paste a GitHub Fine-Grained Token with{' '}
                <code className="px-1 py-0.5 rounded bg-[#1E1E1E] text-[#DBDBDB]">Contents: Read &amp; Write</code>{' '}
                on this repo (stored only in your browser).
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <label className="block">
                <span className="text-[11px] text-[#9598A1]">GitHub Owner</span>
                <input
                  type="text"
                  value={ghOwner}
                  onChange={(e) => setGhOwner(e.target.value)}
                  placeholder="Hamza-op"
                  className="mt-1 w-full bg-[#0F0F0F] border border-[#2E2E2E] focus:border-[#2962FF] rounded px-2.5 py-1.5 text-xs text-[#F2F2F2] focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-[11px] text-[#9598A1]">Repository</span>
                <input
                  type="text"
                  value={ghRepo}
                  onChange={(e) => setGhRepo(e.target.value)}
                  placeholder="Trading-view-"
                  className="mt-1 w-full bg-[#0F0F0F] border border-[#2E2E2E] focus:border-[#2962FF] rounded px-2.5 py-1.5 text-xs text-[#F2F2F2] focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-[11px] text-[#9598A1]">Data Branch</span>
                <input
                  type="text"
                  value={ghBranch}
                  onChange={(e) => setGhBranch(e.target.value)}
                  placeholder="profiles-data"
                  className="mt-1 w-full bg-[#0F0F0F] border border-[#2E2E2E] focus:border-[#2962FF] rounded px-2.5 py-1.5 text-xs text-[#F2F2F2] focus:outline-none"
                />
              </label>
            </div>

            <label className="block">
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-[#9598A1]">
                  GitHub Fine-Grained Token (stored locally in this browser only)
                </span>
                <a
                  href="https://github.com/settings/personal-access-tokens/new"
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11px] text-[#7CA8FF] hover:underline"
                >
                  Create token on GitHub ↗
                </a>
              </div>
              <div className="mt-1 flex items-center bg-[#0F0F0F] border border-[#2E2E2E] focus-within:border-[#2962FF] rounded overflow-hidden">
                <input
                  type={showToken ? 'text' : 'password'}
                  value={ghToken}
                  onChange={(e) => setGhToken(e.target.value)}
                  placeholder="github_pat_..."
                  autoComplete="off"
                  className="flex-1 bg-transparent px-2.5 py-1.5 text-xs text-[#F2F2F2] placeholder:text-[#9598A1] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  aria-label={showToken ? 'Hide token' : 'Show token'}
                  className="px-2.5 py-1.5 text-[#9598A1] hover:text-[#F2F2F2]"
                >
                  {showToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </label>

            <label className="flex items-center justify-between px-2.5 py-2 rounded bg-[#0F0F0F] border border-[#2E2E2E] cursor-pointer">
              <div>
                <div className="text-xs font-medium text-[#DBDBDB]">Auto-save every change to GitHub</div>
                <div className="text-[10.5px] text-[#9598A1]">
                  Batches edits automatically (~3.5s after your last change) into a clean commit
                </div>
              </div>
              <input
                type="checkbox"
                checked={ghAutoSync}
                onChange={(e) => setGhAutoSync(e.target.checked)}
                className="accent-[#2962FF] w-4 h-4"
              />
            </label>

            {ghTestResult && (
              <div
                className={`rounded-md px-3 py-2 text-[11.5px] border ${
                  ghTestResult.ok && ghTestResult.canWrite
                    ? 'bg-[#089981]/12 border-[#089981]/40 text-[#26A69A]'
                    : ghTestResult.ok
                    ? 'bg-[#F7A600]/12 border-[#F7A600]/40 text-[#F7A600]'
                    : 'bg-[#F23645]/12 border-[#F23645]/40 text-[#F23645]'
                }`}
              >
                {ghTestResult.message}
              </div>
            )}

            {/* 1-Click Team Invite Box (Teammates never touch a token!) */}
            {(ghToken.trim() || ghConfig.token) && (
              <div className="rounded-md bg-[#089981]/10 border border-[#089981]/35 p-3 flex flex-wrap items-center justify-between gap-2.5">
                <div className="space-y-0.5 min-w-0 flex-1">
                  <div className="text-xs font-semibold text-[#26A69A] flex items-center gap-1.5">
                    <Share2 className="w-3.5 h-3.5" />
                    <span>1-Click Private Team Invite Link</span>
                  </div>
                  <p className="text-[11px] text-[#9598A1] leading-snug">
                    Send this link privately in your team chat. Teammates click it once — their browser connects automatically and wipes the link, so they never see or paste a token.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyTeamInviteLink()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#089981] hover:bg-[#07806c] text-white font-semibold text-xs shrink-0 transition-colors"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>Copy Invite Link</span>
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div>
                {ghConfig.token && (
                  <button
                    type="button"
                    disabled={testingGh}
                    onClick={() => {
                      setGitHubSyncConfig({ token: '', autoSync: false });
                      setGhToken('');
                      setGhAutoSync(false);
                      setGhTestResult(null);
                      showToast('GitHub token removed from this browser', 'info');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#F23645]/12 hover:bg-[#F23645]/20 border border-[#F23645]/30 text-[#F23645] font-medium text-xs disabled:opacity-50"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Disconnect Token</span>
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={testingGh}
                  onClick={() => void handleSaveGitHubConfig(false)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#2E2E2E] hover:bg-[#3A3A3A] text-[#DBDBDB] font-medium text-xs disabled:opacity-50"
                >
                  {testingGh && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Test &amp; Save Config</span>
                </button>
                <button
                  type="button"
                  disabled={testingGh || !activeUsername}
                  onClick={() => void handleSaveGitHubConfig(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-[#2962FF] hover:bg-[#1E53E5] text-white font-semibold text-xs disabled:opacity-40"
                >
                  <Cloud className="w-3.5 h-3.5" />
                  <span>Save &amp; Sync @{activeUsername || 'user'}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </StudioModal>
    </StudioModalBackdrop>
  );
};
