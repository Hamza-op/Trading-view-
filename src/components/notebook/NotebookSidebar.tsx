import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickChart,
  ChevronDown,
  ChevronRight,
  Cloud,
  Copy,
  Download,
  FilePlus2,
  HardDrive,
  LayoutTemplate,
  Plus,
  RefreshCw,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { NotebookPage, NotebookTemplateId } from '../../data/notebookTypes';
import {
  NOTEBOOK_TEMPLATES,
  estimateNotebookBytes,
  extractPageSearchText,
  formatStorageBytes,
} from '../../data/notebookTemplates';

type SidebarFilter = 'all' | 'favorites' | 'charts';

interface NotebookSidebarProps {
  pages: NotebookPage[];
  activePageId: string | null;
  profileUsername: string | null;
  profileSyncStatus: string;
  onSyncNow?: () => void;
  onSelectPage: (id: string) => void;
  onCreatePage: (templateId?: NotebookTemplateId, parentId?: string | null) => void;
  onDuplicatePage: (id: string) => void;
  onDeletePage: (id: string) => void;
  onToggleFavorite: (id: string) => void;
  onImportPages: (pages: NotebookPage[]) => void;
  onExportAllJson: () => void;
  onClose?: () => void;
}

function pageHasVisualBoard(p: NotebookPage): boolean {
  return p.blocks.some((b) => b.type === 'candle_board' || b.type === 'whiteboard');
}

export const NotebookSidebar: React.FC<NotebookSidebarProps> = ({
  pages,
  activePageId,
  profileUsername,
  profileSyncStatus,
  onSyncNow,
  onSelectPage,
  onCreatePage,
  onDuplicatePage,
  onDeletePage,
  onToggleFavorite,
  onImportPages,
  onExportAllJson,
  onClose,
}) => {
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [filter, setFilter] = useState<SidebarFilter>('all');
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const templatesRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!templatesOpen) return;
    const onDown = (e: PointerEvent) => {
      if (templatesRef.current && !templatesRef.current.contains(e.target as Node)) {
        setTemplatesOpen(false);
      }
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [templatesOpen]);

  // Cache searchable text per page only when pages change
  const searchIndex = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of pages) {
      map.set(p.id, extractPageSearchText(p));
    }
    return map;
  }, [pages]);

  const storageSummary = useMemo(() => {
    const bytes = estimateNotebookBytes(pages);
    return formatStorageBytes(bytes);
  }, [pages]);

  const searchMatches = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    if (!q) return null;
    return pages.filter((p) => (searchIndex.get(p.id) ?? '').includes(q));
  }, [pages, deferredSearch, searchIndex]);

  const filteredPages = useMemo(() => {
    if (filter === 'favorites') return pages.filter((p) => p.favorite);
    if (filter === 'charts') return pages.filter(pageHasVisualBoard);
    return pages;
  }, [pages, filter]);

  const favoritePages = useMemo(() => pages.filter((p) => p.favorite), [pages]);

  const childrenMap = useMemo(() => {
    const map = new Map<string | null, NotebookPage[]>();
    const visibleIds = new Set(filteredPages.map((p) => p.id));
    for (const p of filteredPages) {
      const key = p.parentId && visibleIds.has(p.parentId) ? p.parentId : null;
      const list = map.get(key) ?? [];
      list.push(p);
      map.set(key, list);
    }
    return map;
  }, [filteredPages]);

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.pages) ? parsed.pages : [];
        if (arr.length > 0) onImportPages(arr);
      } catch {
        // Invalid JSON ignored silently
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const renderPageNode = (page: NotebookPage, depth = 0) => {
    const kids = childrenMap.get(page.id) ?? [];
    const hasKids = kids.length > 0;
    const isExpanded = expandedIds[page.id] !== false;
    const isActive = page.id === activePageId;
    const hasChart = pageHasVisualBoard(page);

    return (
      <div key={page.id}>
        <div
          style={{ paddingLeft: `${8 + depth * 14}px` }}
          className={`group flex items-center gap-1 pr-1.5 py-1.5 rounded-lg cursor-pointer transition-colors ${
            isActive
              ? 'bg-[#2962FF]/18 text-[#F8FAFC] ring-1 ring-[#2962FF]/30'
              : 'text-[#B2B7C2] hover:bg-white/[0.05] hover:text-[#F1F5F9]'
          }`}
          onClick={() => onSelectPage(page.id)}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setExpandedIds((prev) => ({ ...prev, [page.id]: !isExpanded }));
            }}
            className={`w-4 h-4 flex items-center justify-center rounded hover:bg-white/10 shrink-0 ${
              hasKids ? 'opacity-80' : 'opacity-0 pointer-events-none'
            }`}
            aria-label="Toggle subpages"
          >
            {isExpanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          </button>

          <span className="text-[13.5px] leading-none shrink-0">{page.icon || '📄'}</span>
          <span className="text-[12.5px] font-medium truncate flex-1">{page.title || 'Untitled'}</span>

          {hasChart && (
            <CandlestickChart
              className="w-3 h-3 text-[#34D399]/75 shrink-0 group-hover:hidden"
              aria-label="Contains chart clip"
            />
          )}

          {/* Quick hover actions */}
          <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleFavorite(page.id);
              }}
              title={page.favorite ? 'Remove favorite' : 'Favorite page'}
              className="p-0.5 rounded hover:bg-white/10 text-[#9598A1] hover:text-[#F7A600]"
            >
              <Star className={`w-3 h-3 ${page.favorite ? 'fill-[#F7A600] text-[#F7A600]' : ''}`} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setExpandedIds((prev) => ({ ...prev, [page.id]: true }));
                onCreatePage('blank', page.id);
              }}
              title="Add subpage"
              className="p-0.5 rounded hover:bg-white/10 text-[#9598A1] hover:text-white"
            >
              <Plus className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDuplicatePage(page.id);
              }}
              title="Duplicate page"
              className="p-0.5 rounded hover:bg-white/10 text-[#9598A1] hover:text-white"
            >
              <Copy className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDeletePage(page.id);
              }}
              title="Delete page"
              className="p-0.5 rounded hover:bg-[#F23645]/20 text-[#9598A1] hover:text-[#F87171]"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </div>

        {hasKids && isExpanded && (
          <div>{kids.map((child) => renderPageNode(child, depth + 1))}</div>
        )}
      </div>
    );
  };

  const isSaving = profileSyncStatus === 'saving';
  const isSyncedCloud = profileSyncStatus === 'synced_server';

  return (
    <aside className="w-[252px] shrink-0 h-full bg-[#12141A] border-r border-white/[0.07] flex flex-col select-none">
      {/* Studio Notebook Title + Sync & Quick New */}
      <div className="px-3 pt-3 pb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-6 h-6 rounded-lg bg-[#2962FF]/20 border border-[#2962FF]/40 flex items-center justify-center text-[12px] font-bold text-[#7CA8FF] shrink-0">
            N
          </div>
          <div className="min-w-0">
            <div className="text-[12.5px] font-semibold text-[#F1F5F9] truncate">
              Notebook
            </div>
            <div className="text-[10px] text-[#8B909B] flex items-center gap-1 truncate">
              {profileUsername ? (
                <>
                  <Cloud
                    className={`w-2.5 h-2.5 shrink-0 ${
                      isSyncedCloud
                        ? 'text-[#10B981]'
                        : isSaving
                          ? 'text-[#60A5FA]'
                          : 'text-[#F59E0B]'
                    }`}
                  />
                  <span className="truncate">
                    @{profileUsername} · {isSaving ? 'Syncing…' : isSyncedCloud ? 'Synced' : 'Local'}
                  </span>
                </>
              ) : (
                <>
                  <HardDrive className="w-2.5 h-2.5 text-[#34D399] shrink-0" />
                  <span>Extended Local</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {profileUsername && onSyncNow && (
            <button
              type="button"
              onClick={onSyncNow}
              disabled={isSaving}
              title="Sync all notes now"
              aria-label="Sync all notes now"
              className="p-1.5 rounded-lg bg-[#191C23] hover:bg-[#232733] border border-white/10 text-[#9CA3AF] hover:text-white transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSaving ? 'animate-spin text-[#60A5FA]' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={() => onCreatePage('blank', null)}
            title="New blank page"
            aria-label="New blank page"
            className="p-1.5 rounded-lg bg-[#191C23] hover:bg-[#2962FF] border border-white/10 text-[#CBD5E1] hover:text-white transition-colors"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              title="Close pages drawer"
              aria-label="Close pages drawer"
              className="lg:hidden p-1.5 rounded-lg bg-[#191C23] hover:bg-white/10 border border-white/10 text-[#9598A1] hover:text-white transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Full-Text Search with Clear Button */}
      <div className="px-2.5 pb-2">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#6B7280] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search notes, tags, symbols..."
            className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-[#0F1115] border border-white/[0.08] text-[11.5px] text-[#F1F5F9] placeholder-[#64748B] outline-none focus:border-[#2962FF]"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-white"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Clean New Page + Templates Split Action */}
      <div ref={templatesRef} className="px-2.5 pb-2 flex items-center gap-1.5 relative">
        <button
          type="button"
          onClick={() => onCreatePage('blank', null)}
          className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#191C23] hover:bg-[#222631] border border-white/[0.08] text-[12px] font-medium text-[#E2E8F0] transition-colors"
        >
          <Plus className="w-3.5 h-3.5 text-[#7CA8FF]" />
          New Page
        </button>
        <button
          type="button"
          onClick={() => setTemplatesOpen((v) => !v)}
          title="Create from template"
          aria-label="Create from template"
          className={`px-2 py-1.5 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1 transition-colors ${
            templatesOpen
              ? 'bg-[#2962FF]/20 border-[#2962FF] text-white'
              : 'bg-[#191C23] hover:bg-[#222631] border-white/[0.08] text-[#9CA3AF] hover:text-white'
          }`}
        >
          <LayoutTemplate className="w-3.5 h-3.5" />
        </button>

        {templatesOpen && (
          <div className="absolute left-2.5 right-2.5 top-full mt-1 z-40 rounded-xl bg-[#14161B] border border-white/[0.12] shadow-[0_16px_40px_rgba(0,0,0,0.85)] p-1.5 space-y-0.5">
            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
              Starter Templates
            </div>
            {NOTEBOOK_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => {
                  onCreatePage(tpl.id, null);
                  setTemplatesOpen(false);
                }}
                className="w-full flex items-start gap-2 px-2 py-1.5 rounded-lg hover:bg-white/[0.06] text-left transition-colors"
              >
                <span className="text-[14px] leading-none mt-0.5">{tpl.icon}</span>
                <div className="min-w-0">
                  <div className="text-[11.5px] font-semibold text-[#F1F5F9] truncate">{tpl.name}</div>
                  <div className="text-[10px] text-[#8B909B] line-clamp-1">{tpl.description}</div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Quick Filter Tabs */}
      {!search && (
        <div className="px-2.5 pb-1.5 flex items-center gap-1">
          {(
            [
              ['all', `All (${pages.length})`],
              ['favorites', 'Starred'],
              ['charts', 'Charts'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={`flex-1 py-1 px-1.5 rounded-md text-[10.5px] font-medium transition-colors ${
                filter === id
                  ? 'bg-[#2962FF]/18 text-[#93C5FD] border border-[#2962FF]/35'
                  : 'text-[#787E8C] hover:text-[#CBD5E1] hover:bg-white/[0.04] border border-transparent'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {/* Scrollable Page Tree */}
      <div className="flex-1 overflow-y-auto px-2 py-1 space-y-3">
        {searchMatches ? (
          <div>
            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
              Search Results ({searchMatches.length})
            </div>
            {searchMatches.length === 0 ? (
              <div className="px-2 py-3 text-[11.5px] text-[#64748B]">No matching pages</div>
            ) : (
              searchMatches.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectPage(p.id)}
                  className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left text-[12px] ${
                    p.id === activePageId
                      ? 'bg-[#2962FF]/20 text-white font-medium'
                      : 'text-[#CBD5E1] hover:bg-white/[0.05]'
                  }`}
                >
                  <span>{p.icon}</span>
                  <span className="truncate">{p.title || 'Untitled'}</span>
                </button>
              ))
            )}
          </div>
        ) : (
          <>
            {filter === 'all' && favoritePages.length > 0 && (
              <div>
                <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                  Favorites
                </div>
                {favoritePages.map((p) => (
                  <button
                    key={`fav-${p.id}`}
                    type="button"
                    onClick={() => onSelectPage(p.id)}
                    className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left text-[12px] transition-colors ${
                      p.id === activePageId
                        ? 'bg-[#2962FF]/18 text-white font-medium'
                        : 'text-[#B2B7C2] hover:bg-white/[0.05] hover:text-white'
                    }`}
                  >
                    <span>{p.icon}</span>
                    <span className="truncate flex-1">{p.title || 'Untitled'}</span>
                    <Star className="w-3 h-3 fill-[#F7A600] text-[#F7A600] shrink-0" />
                  </button>
                ))}
              </div>
            )}

            <div>
              <div className="px-2 py-1 flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                  {filter === 'all'
                    ? `Pages (${pages.length})`
                    : filter === 'favorites'
                      ? `Starred (${filteredPages.length})`
                      : `Chart Notes (${filteredPages.length})`}
                </span>
              </div>
              {filteredPages.length === 0 ? (
                <div className="px-2 py-4 text-[11.5px] text-[#64748B] text-center">
                  No pages in this filter yet
                </div>
              ) : (
                (childrenMap.get(null) ?? []).map((rootPage) => renderPageNode(rootPage, 0))
              )}
            </div>
          </>
        )}
      </div>

      {/* Footer Extended Storage Meter + Backup Import / Export */}
      <div className="px-2.5 py-2 border-t border-white/[0.07] space-y-2">
        <div className="flex items-center justify-between px-1 text-[10px] text-[#787E8C]">
          <span className="inline-flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
            Extended Sync Ready
          </span>
          <span className="font-mono text-[#94A3B8]">{storageSummary}</span>
        </div>
        <div className="flex items-center justify-between gap-1.5">
          <button
            type="button"
            onClick={onExportAllJson}
            className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-lg bg-[#191C23] hover:bg-[#232732] border border-white/[0.08] text-[11px] font-medium text-[#CBD5E1] transition-colors"
            title="Export all Studio Notebook pages & candle clips as JSON"
          >
            <Download className="w-3 h-3" />
            Export JSON
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-lg bg-[#191C23] hover:bg-[#232732] border border-white/[0.08] text-[11px] font-medium text-[#CBD5E1] transition-colors"
            title="Import Studio Notebook pages from JSON backup"
          >
            <Upload className="w-3 h-3" />
            Import
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportFile}
            className="hidden"
          />
        </div>
      </div>
    </aside>
  );
};
