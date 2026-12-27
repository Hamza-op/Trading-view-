import React, { useMemo, useState } from 'react';
import {
  Columns2,
  Download,
  Maximize2,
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

  const [sidebarOpen, setSidebarOpen] = useState(workspaceView === 'notebook');
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [newTagInput, setNewTagInput] = useState('');
  const [addingTag, setAddingTag] = useState(false);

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
      {/* Collapsible Left Notion Page Sidebar */}
      {sidebarOpen && (
        <div className="h-full shrink-0 z-20 max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:shadow-2xl">
          <NotebookSidebar
            pages={notebookPages}
            activePageId={activePage?.id ?? null}
            profileUsername={activeProfileUsername}
            profileSyncStatus={profileSyncStatus}
            onSelectPage={(id) => {
              setActiveNotebookPage(id);
              if (window.innerWidth < 768) setSidebarOpen(false);
            }}
            onCreatePage={(tpl, parentId) => createNotebookPage(tpl, parentId)}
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
        {/* Sticky Studio Header */}
        <div className="h-[40px] shrink-0 px-3 bg-[#14161B] border-b border-white/[0.07] flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              title={sidebarOpen ? 'Hide pages sidebar' : 'Show pages sidebar'}
              className={`p-1.5 rounded-lg transition-colors shrink-0 ${
                sidebarOpen
                  ? 'bg-[#2962FF]/15 text-[#7CA8FF]'
                  : 'text-[#9598A1] hover:text-white hover:bg-white/8'
              }`}
            >
              <PanelLeft className="w-4 h-4" />
            </button>

            {/* Breadcrumbs */}
            <div className="flex items-center gap-1 min-w-0 text-[12px] text-[#8B909B] overflow-hidden">
              {breadcrumbs.map((bc, idx) => (
                <React.Fragment key={bc.id}>
                  {idx > 0 && <span className="text-[#4B5563]">/</span>}
                  <button
                    type="button"
                    onClick={() => setActiveNotebookPage(bc.id)}
                    className={`inline-flex items-center gap-1 truncate max-w-[160px] hover:text-white ${
                      idx === breadcrumbs.length - 1 ? 'text-[#F1F5F9] font-semibold' : ''
                    }`}
                  >
                    <span>{bc.icon}</span>
                    <span className="truncate">{bc.title || 'Untitled'}</span>
                  </button>
                </React.Fragment>
              ))}
            </div>
          </div>

          {/* Right Quick Actions */}
          <div className="flex items-center gap-1 shrink-0">
            {activePage && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    startCandleCapture({
                      targetPageId: activePage.id,
                      targetBlockId: null,
                      targetMode: 'new_block',
                    })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#2962FF] hover:bg-[#1E53E5] text-white text-[11px] font-semibold shadow-[0_2px_10px_rgba(41,98,255,0.38)] transition-colors"
                  title="Drag-select exact candles on the live chart and insert into this page"
                >
                  <Scissors className="w-3 h-3" />
                  <span className="hidden sm:inline">Pick Chart Candles</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleCaptureVisibleToTarget(null, 'new_block')}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#191C23] hover:bg-[#232732] border border-white/10 text-[#E2E8F0] text-[11px] font-medium transition-colors"
                  title="1-click capture of visible chart candles into this page"
                >
                  <Sparkles className="w-3 h-3 text-[#34D399]" />
                  <span className="hidden lg:inline">Capture Visible</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    updateNotebookPage(activePage.id, { favorite: !activePage.favorite })
                  }
                  title={activePage.favorite ? 'Remove from favorites' : 'Pin to favorites'}
                  className="p-1.5 rounded-lg text-[#9598A1] hover:text-[#F7A600] hover:bg-white/8"
                >
                  <Star
                    className={`w-3.5 h-3.5 ${
                      activePage.favorite ? 'fill-[#F7A600] text-[#F7A600]' : ''
                    }`}
                  />
                </button>

                <button
                  type="button"
                  onClick={handleExportMarkdown}
                  title="Export this page as Markdown (.md)"
                  className="p-1.5 rounded-lg text-[#9598A1] hover:text-white hover:bg-white/8"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() =>
                setWorkspaceView(workspaceView === 'notebook' ? 'split' : 'notebook')
              }
              title={
                workspaceView === 'notebook'
                  ? 'Show Split View with Live Chart'
                  : 'Expand Notebook Fullscreen'
              }
              className="p-1.5 rounded-lg text-[#9598A1] hover:text-white hover:bg-white/8"
            >
              {workspaceView === 'notebook' ? (
                <Columns2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* Scrollable Page Content */}
        {activePage && (
          <div className="flex-1 overflow-y-auto">
            {/* Subtle Obsidian Cover Gradient Strip */}
            <div
              className="h-14 w-full border-b border-white/[0.04] relative group"
              style={{ background: activePage.coverAccent || PAGE_COVER_ACCENTS[0] }}
            >
              <div className="absolute right-3 bottom-2 opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1">
                {PAGE_COVER_ACCENTS.map((acc, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => updateNotebookPage(activePage.id, { coverAccent: acc })}
                    className="w-4 h-4 rounded-full border border-white/25 hover:scale-110 transition-transform"
                    style={{ background: acc }}
                    title="Change page header accent"
                  />
                ))}
              </div>
            </div>

            <div className="max-w-[920px] mx-auto px-4 sm:px-8 pt-4">
              {/* Page Icon + Editable Title */}
              <div className="flex items-center gap-3 mb-2 relative">
                <button
                  type="button"
                  onClick={() => setIconPickerOpen((v) => !v)}
                  className="text-[32px] leading-none hover:bg-white/[0.06] rounded-xl p-1.5 transition-colors shrink-0"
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

                <input
                  type="text"
                  value={activePage.title}
                  onChange={(e) =>
                    updateNotebookPage(activePage.id, { title: e.target.value })
                  }
                  placeholder="Untitled Strategy Page..."
                  className="w-full bg-transparent text-[26px] sm:text-[30px] font-bold tracking-tight text-[#F8FAFC] placeholder-[#4B5563] outline-none"
                />
              </div>

              {/* Tags Row */}
              <div className="flex flex-wrap items-center gap-1.5 mb-5 pl-1">
                {activePage.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#191C23] border border-white/[0.08] text-[11px] font-medium text-[#CBD5E1]"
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
                    placeholder="Tag name..."
                    className="w-24 px-2 py-0.5 rounded-md bg-[#14161B] border border-[#2962FF] text-[11px] text-white outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setAddingTag(true)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] text-[#64748B] hover:text-[#CBD5E1] hover:bg-white/[0.05]"
                  >
                    <Plus className="w-3 h-3" />
                    Add tag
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
