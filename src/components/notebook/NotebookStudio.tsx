import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Columns2,
  Download,
  Maximize2,
  MoreHorizontal,
  PanelLeft,
  Plus,
  Scissors,
  Sparkles,
  Star,
  Tag,
  X,
} from 'lucide-react';
import type { CapturedCandleClip } from '../../data/notebookTypes';
import {
  PAGE_COVER_ACCENTS,
  exportPageToMarkdown,
} from '../../data/notebookTemplates';
import { useTradingStore } from '../../store/useTradingStore';
import { NotebookSidebar } from './NotebookSidebar';
import { BlockEditor } from './BlockEditor';

const EMOJI_CHOICES = ['🎯', '📊', '🎨', '🧠', '⚡', '📈', '📉', '🔥', '💎', '🧭', '📚', '📄'];

interface NotebookStudioProps {
  onExtractVisibleCandles: () => CapturedCandleClip | null;
}

export const NotebookStudio: React.FC<NotebookStudioProps> = ({ onExtractVisibleCandles }) => {
  const workspaceView = useTradingStore((s) => s.workspaceView);
  const notebookPages = useTradingStore((s) => s.notebookPages);
  const activeNotebookPageId = useTradingStore((s) => s.activeNotebookPageId);
  const closedTrades = useTradingStore((s) => s.closedTrades);
  const activeProfileUsername = useTradingStore((s) => s.activeProfileUsername);
  const profileSyncStatus = useTradingStore((s) => s.profileSyncStatus);

  const setWorkspaceView = useTradingStore((s) => s.setWorkspaceView);
  const setActiveNotebookPage = useTradingStore((s) => s.setActiveNotebookPage);
  const createNotebookPage = useTradingStore((s) => s.createNotebookPage);
  const updateNotebookPage = useTradingStore((s) => s.updateNotebookPage);
  const duplicateNotebookPage = useTradingStore((s) => s.duplicateNotebookPage);
  const deleteNotebookPage = useTradingStore((s) => s.deleteNotebookPage);
  const importNotebookPages = useTradingStore((s) => s.importNotebookPages);
  const insertNotebookBlock = useTradingStore((s) => s.insertNotebookBlock);
  const updateNotebookBlock = useTradingStore((s) => s.updateNotebookBlock);
  const deleteNotebookBlock = useTradingStore((s) => s.deleteNotebookBlock);
  const moveNotebookBlock = useTradingStore((s) => s.moveNotebookBlock);
  const startCandleCapture = useTradingStore((s) => s.startCandleCapture);
  const completeCandleCapture = useTradingStore((s) => s.completeCandleCapture);
  const jumpChartToClip = useTradingStore((s) => s.jumpChartToClip);
  const showToast = useTradingStore((s) => s.showToast);

  // Only dock sidebar open automatically on desktop full-screen Notebook (never cover mobile or split!)
  const [sidebarOpen, setSidebarOpen] = useState(
    () => typeof window !== 'undefined' && window.innerWidth >= 1024 && workspaceView === 'notebook'
  );
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [candleMenuOpen, setCandleMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [newTagInput, setNewTagInput] = useState('');
  const [addingTag, setAddingTag] = useState(false);
  const headerMenusRef = useRef<HTMLDivElement | null>(null);

  // Automatically collapse sidebar when entering Split view or small screens so content is never crushed
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.innerWidth < 1024 || workspaceView === 'split') {
      setSidebarOpen(false);
    } else if (workspaceView === 'notebook') {
      setSidebarOpen(true);
    }
  }, [workspaceView]);

  // Close header popovers on outside click
  useEffect(() => {
    if (!candleMenuOpen && !moreMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (headerMenusRef.current && !headerMenusRef.current.contains(e.target as Node)) {
        setCandleMenuOpen(false);
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [candleMenuOpen, moreMenuOpen]);

  const activePage = useMemo(
    () =>
      notebookPages.find((p) => p.id === activeNotebookPageId) ?? notebookPages[0] ?? null,
    [notebookPages, activeNotebookPageId]
  );

  // Build breadcrumb path from root to active page
  const breadcrumbs = useMemo(() => {
    if (!activePage) return [];
    const trail = [activePage];
    let cur = activePage;
    let guard = 0;
    while (cur.parentId && guard < 10) {
      const parent = notebookPages.find((p) => p.id === cur.parentId);
      if (!parent) break;
      trail.unshift(parent);
      cur = parent;
      guard += 1;
    }
    return trail;
  }, [activePage, notebookPages]);

  const handleCaptureVisibleToTarget = (
    targetBlockId: string | null,
    targetMode: 'new_block' | 'replace_block' | 'whiteboard'
  ) => {
    if (!activePage) return;
    const clip = onExtractVisibleCandles();
    if (!clip) {
      showToast('No candles loaded on active chart yet — open a symbol with market data first', 'warning');
      return;
    }
    completeCandleCapture(clip, {
      targetPageId: activePage.id,
      targetBlockId,
      targetMode,
    });
  };

  const handleExportMarkdown = () => {
    if (!activePage) return;
    const md = exportPageToMarkdown(activePage);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(activePage.title || 'playbook').replace(/[^a-z0-9_-]+/gi, '_').toLowerCase()}.md`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Exported page as Markdown (.md)', 'success');
  };

  const handleExportAllJson = () => {
    const payload = JSON.stringify({ version: 1, exportedAt: Date.now(), pages: notebookPages }, null, 2);
    const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `quantreplay_playbook_backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${notebookPages.length} pages as JSON backup`, 'success');
  };

  const handleAddTag = () => {
    if (!activePage) return;
    const tag = newTagInput.trim();
    if (tag && !activePage.tags.includes(tag)) {
      updateNotebookPage(activePage.id, { tags: [...activePage.tags, tag].slice(0, 8) });
    }
    setNewTagInput('');
    setAddingTag(false);
  };

  const handleJump = (clip: CapturedCandleClip) => {
    const targetCandle = clip.candles[clip.trimEnd] ?? clip.candles[clip.candles.length - 1];
    if (!targetCandle) return;
    jumpChartToClip(clip.symbol, clip.timeframe, targetCandle.time);
  };

  return (
    <div
      data-notebook-studio="true"
      className="flex h-full w-full min-h-0 min-w-0 bg-[#0F1115] text-[#E2E8F0] overflow-hidden relative"
    >
      {/* Mobile / Overlay Drawer Backdrop */}
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="lg:hidden absolute inset-0 z-20 bg-black/60 backdrop-blur-[2px]"
        />
      )}

      {/* Collapsible Left Notion Page Sidebar */}
      {sidebarOpen && (
        <div className="h-full shrink-0 z-30 max-lg:absolute max-lg:inset-y-0 max-lg:left-0 max-lg:shadow-[12px_0_40px_rgba(0,0,0,0.75)]">
          <NotebookSidebar
            pages={notebookPages}
            activePageId={activePage?.id ?? null}
            profileUsername={activeProfileUsername}
            profileSyncStatus={profileSyncStatus}
            onClose={() => setSidebarOpen(false)}
            onSelectPage={(id) => {
              setActiveNotebookPage(id);
              if (window.innerWidth < 1024 || workspaceView === 'split') setSidebarOpen(false);
            }}
            onCreatePage={(tpl, parentId) => {
              createNotebookPage(tpl, parentId);
              if (window.innerWidth < 1024 || workspaceView === 'split') setSidebarOpen(false);
            }}
            onDuplicatePage={(id) => {
              duplicateNotebookPage(id);
              showToast('Page duplicated', 'info');
            }}
            onDeletePage={(id) => {
              deleteNotebookPage(id);
              showToast('Page deleted', 'info');
            }}
            onToggleFavorite={(id) => {
              const target = notebookPages.find((p) => p.id === id);
              if (target) updateNotebookPage(id, { favorite: !target.favorite });
            }}
            onImportPages={(imported) => {
              const count = importNotebookPages(imported, 'merge');
              showToast(`Imported ${count} notebook page${count === 1 ? '' : 's'}`, 'success');
            }}
            onExportAllJson={handleExportAllJson}
          />
        </div>
      )}

      {/* Main Document & Canvas Pane */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Clean Minimalist Notion Header Bar */}
        <div className="h-[42px] shrink-0 px-2.5 sm:px-4 bg-[#12141A] border-b border-white/[0.06] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              title={sidebarOpen ? 'Hide pages' : 'Pages & Templates'}
              className={`inline-flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-[12px] font-medium transition-colors shrink-0 ${
                sidebarOpen
                  ? 'bg-[#2962FF]/15 text-[#7CA8FF]'
                  : 'text-[#9CA3AF] hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              <PanelLeft className="w-4 h-4" />
              <span className="sm:hidden text-[11.5px]">Pages</span>
            </button>

            {/* Breadcrumbs */}
            <div className="flex items-center gap-1 min-w-0 text-[12px] text-[#8B909B] overflow-hidden">
              {breadcrumbs.map((bc, idx) => (
                <React.Fragment key={bc.id}>
                  {idx > 0 && <span className="text-[#4B5563] hidden sm:inline">/</span>}
                  <button
                    type="button"
                    onClick={() => setActiveNotebookPage(bc.id)}
                    className={`inline-flex items-center gap-1 truncate hover:text-white ${
                      idx < breadcrumbs.length - 1 ? 'hidden sm:inline-flex max-w-[120px]' : 'text-[#F1F5F9] font-medium max-w-[180px] sm:max-w-[260px]'
                    }`}
                  >
                    <span className="shrink-0">{bc.icon}</span>
                    <span className="truncate">{bc.title || 'Untitled'}</span>
                  </button>
                </React.Fragment>
              ))}
            </div>
          </div>

          {/* Right: Clean Single "+ Candles" Action + Overflow Menu */}
          <div ref={headerMenusRef} className="flex items-center gap-1.5 shrink-0 relative">
            {activePage && (
              <>
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setCandleMenuOpen((v) => !v);
                      setMoreMenuOpen(false);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#2962FF] hover:bg-[#1E53E5] text-white text-[11.5px] font-semibold shadow-[0_2px_10px_rgba(41,98,255,0.35)] transition-colors"
                  >
                    <Scissors className="w-3.5 h-3.5" />
                    <span>Candles</span>
                    <ChevronDown className="w-3 h-3 opacity-80" />
                  </button>

                  {candleMenuOpen && (
                    <div className="absolute right-0 top-full mt-1.5 z-40 w-[230px] rounded-xl bg-[#14161B] border border-white/[0.12] shadow-[0_16px_40px_rgba(0,0,0,0.8)] p-1.5 space-y-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setCandleMenuOpen(false);
                          startCandleCapture({
                            targetPageId: activePage.id,
                            targetBlockId: null,
                            targetMode: 'new_block',
                          });
                        }}
                        className="w-full flex items-start gap-2.5 px-2.5 py-2 rounded-lg hover:bg-[#2962FF]/15 text-left transition-colors"
                      >
                        <Scissors className="w-4 h-4 text-[#7CA8FF] mt-0.5 shrink-0" />
                        <div>
                          <div className="text-[12px] font-semibold text-[#F1F5F9]">
                            Pick Exact Candles
                          </div>
                          <div className="text-[10.5px] text-[#8B909B]">
                            Drag over bars on live chart
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCandleMenuOpen(false);
                          handleCaptureVisibleToTarget(null, 'new_block');
                        }}
                        className="w-full flex items-start gap-2.5 px-2.5 py-2 rounded-lg hover:bg-[#089981]/15 text-left transition-colors"
                      >
                        <Sparkles className="w-4 h-4 text-[#34D399] mt-0.5 shrink-0" />
                        <div>
                          <div className="text-[12px] font-semibold text-[#F1F5F9]">
                            Capture Visible Chart
                          </div>
                          <div className="text-[10.5px] text-[#8B909B]">
                            Instant grab of current window
                          </div>
                        </div>
                      </button>
                    </div>
                  )}
                </div>

                {/* Clean ⋯ Overflow Menu */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen((v) => !v);
                      setCandleMenuOpen(false);
                    }}
                    title="Page options"
                    aria-label="Page options"
                    className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-white hover:bg-white/[0.08] transition-colors"
                  >
                    <MoreHorizontal className="w-4 h-4" />
                  </button>

                  {moreMenuOpen && (
                    <div className="absolute right-0 top-full mt-1.5 z-40 w-[196px] rounded-xl bg-[#14161B] border border-white/[0.12] shadow-[0_16px_40px_rgba(0,0,0,0.8)] py-1 text-[12px]">
                      <button
                        type="button"
                        onClick={() => {
                          updateNotebookPage(activePage.id, { favorite: !activePage.favorite });
                          setMoreMenuOpen(false);
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 text-[#E2E8F0] hover:bg-white/[0.06]"
                      >
                        <Star
                          className={`w-3.5 h-3.5 ${
                            activePage.favorite ? 'fill-[#F7A600] text-[#F7A600]' : 'text-[#8B909B]'
                          }`}
                        />
                        {activePage.favorite ? 'Unpin Favorite' : 'Pin to Favorites'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          handleExportMarkdown();
                          setMoreMenuOpen(false);
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 text-[#E2E8F0] hover:bg-white/[0.06]"
                      >
                        <Download className="w-3.5 h-3.5 text-[#8B909B]" />
                        Export Markdown (.md)
                      </button>
                      <div className="h-px bg-white/[0.07] my-1" />
                      <button
                        type="button"
                        onClick={() => {
                          setWorkspaceView(workspaceView === 'notebook' ? 'split' : 'notebook');
                          setMoreMenuOpen(false);
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 text-[#E2E8F0] hover:bg-white/[0.06]"
                      >
                        {workspaceView === 'notebook' ? (
                          <>
                            <Columns2 className="w-3.5 h-3.5 text-[#7CA8FF]" />
                            Split with Live Chart
                          </>
                        ) : (
                          <>
                            <Maximize2 className="w-3.5 h-3.5 text-[#7CA8FF]" />
                            Fullscreen Notebook
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Scrollable Notion Document Canvas */}
        {activePage && (
          <div className="flex-1 overflow-y-auto overscroll-contain">
            {/* Slim Obsidian Cover Accent Strip */}
            <div
              className="h-8 sm:h-12 w-full border-b border-white/[0.04] relative group"
              style={{ background: activePage.coverAccent || PAGE_COVER_ACCENTS[0] }}
            >
              <div className="hidden sm:flex absolute right-4 bottom-2 opacity-0 group-hover:opacity-100 transition-opacity items-center gap-1.5">
                {PAGE_COVER_ACCENTS.map((acc, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => updateNotebookPage(activePage.id, { coverAccent: acc })}
                    className="w-3.5 h-3.5 rounded-full border border-white/25 hover:scale-110 transition-transform"
                    style={{ background: acc }}
                    title="Change page accent"
                  />
                ))}
              </div>
            </div>

            <div className="max-w-[840px] mx-auto px-3.5 sm:px-9 pt-3.5 sm:pt-5">
              {/* Page Icon + Editable Title */}
              <div className="flex items-start gap-2.5 mb-2.5 relative">
                <button
                  type="button"
                  onClick={() => setIconPickerOpen((v) => !v)}
                  className="text-[24px] sm:text-[32px] leading-none hover:bg-white/[0.06] rounded-xl p-1 transition-colors shrink-0 mt-0.5"
                  title="Change page icon"
                >
                  {activePage.icon || '📄'}
                </button>
                {iconPickerOpen && (
                  <div className="absolute left-0 top-full mt-1 z-30 p-2 rounded-xl bg-[#14161B] border border-white/[0.12] shadow-2xl grid grid-cols-6 gap-1">
                    {EMOJI_CHOICES.map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => {
                          updateNotebookPage(activePage.id, { icon: em });
                          setIconPickerOpen(false);
                        }}
                        className="w-8 h-8 rounded-lg hover:bg-white/10 text-[18px] flex items-center justify-center"
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                )}

                <textarea
                  rows={1}
                  value={activePage.title}
                  onChange={(e) => {
                    e.target.style.height = 'auto';
                    e.target.style.height = `${e.target.scrollHeight}px`;
                    updateNotebookPage(activePage.id, { title: e.target.value });
                  }}
                  ref={(el) => {
                    if (el) {
                      el.style.height = 'auto';
                      el.style.height = `${el.scrollHeight}px`;
                    }
                  }}
                  placeholder="Untitled Page"
                  className="w-full resize-none overflow-hidden bg-transparent text-[21px] sm:text-[28px] font-bold tracking-tight text-[#F8FAFC] placeholder-[#4B5563] outline-none leading-snug"
                />
              </div>

              {/* Clean Subtle Tags Row */}
              <div className="flex flex-wrap items-center gap-1.5 mb-5 pl-0.5">
                {activePage.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.07] text-[11px] font-medium text-[#9CA3AF]"
                  >
                    <Tag className="w-2.5 h-2.5 text-[#7CA8FF]" />
                    {tag}
                    <button
                      type="button"
                      onClick={() =>
                        updateNotebookPage(activePage.id, {
                          tags: activePage.tags.filter((t) => t !== tag),
                        })
                      }
                      className="text-[#64748B] hover:text-white"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </span>
                ))}

                {addingTag ? (
                  <input
                    autoFocus
                    type="text"
                    value={newTagInput}
                    onChange={(e) => setNewTagInput(e.target.value)}
                    onBlur={handleAddTag}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleAddTag();
                      if (e.key === 'Escape') {
                        setNewTagInput('');
                        setAddingTag(false);
                      }
                    }}
                    placeholder="Tag..."
                    className="w-24 px-2 py-0.5 rounded-full bg-[#14161B] border border-[#2962FF] text-[11px] text-white outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setAddingTag(true)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] text-[#64748B] hover:text-[#CBD5E1] hover:bg-white/[0.05] transition-colors"
                  >
                    <Plus className="w-3 h-3" />
                    Tag
                  </button>
                )}
              </div>

              {/* Notion Block Editor */}
              <BlockEditor
                pageId={activePage.id}
                blocks={activePage.blocks}
                closedTrades={closedTrades}
                onInsertBlock={(blk, afterId) =>
                  insertNotebookBlock(activePage.id, blk, afterId)
                }
                onUpdateBlock={(blkId, updater) =>
                  updateNotebookBlock(activePage.id, blkId, updater)
                }
                onDeleteBlock={(blkId) => deleteNotebookBlock(activePage.id, blkId)}
                onMoveBlock={(fromId, toId) => moveNotebookBlock(activePage.id, fromId, toId)}
                onPickCandlesForBlock={(blkId, mode) =>
                  startCandleCapture({
                    targetPageId: activePage.id,
                    targetBlockId: blkId || null,
                    targetMode: mode,
                  })
                }
                onCaptureVisibleForBlock={(blkId, mode) =>
                  handleCaptureVisibleToTarget(blkId || null, mode)
                }
                onJumpToChart={handleJump}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
