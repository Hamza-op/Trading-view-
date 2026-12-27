import React, { useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Cloud,
  Copy,
  Download,
  FilePlus2,
  HardDrive,
  Plus,
  Search,
  Sparkles,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { NotebookPage, NotebookTemplateId } from '../../data/notebookTypes';
import {
  NOTEBOOK_TEMPLATES,
  extractPageSearchText,
} from '../../data/notebookTemplates';

interface NotebookSidebarProps {
  pages: NotebookPage[];
  activePageId: string | null;
  profileUsername: string | null;
  profileSyncStatus: string;
  onSelectPage: (id: string) => void;
  onCreatePage: (templateId?: NotebookTemplateId, parentId?: string | null) => void;
  onDuplicatePage: (id: string) => void;
  onDeletePage: (id: string) => void;
  onToggleFavorite: (id: string) => void;
  onImportPages: (pages: NotebookPage[]) => void;
  onExportAllJson: () => void;
  onClose?: () => void;
}

export const NotebookSidebar: React.FC<NotebookSidebarProps> = ({
  pages,
  activePageId,
  profileUsername,
  profileSyncStatus,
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
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [templateMenuOpen, setTemplateMenuOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const searchMatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return null;
    return pages.filter((p) => extractPageSearchText(p).includes(q));
  }, [pages, search]);

  const favoritePages = useMemo(() => pages.filter((p) => p.favorite), [pages]);

  const childrenMap = useMemo(() => {
    const map = new Map<string | null, NotebookPage[]>();
    for (const p of pages) {
      const key = p.parentId && pages.some((x) => x.id === p.parentId) ? p.parentId : null;
      const list = map.get(key) ?? [];
      list.push(p);
      map.set(key, list);
    }
    return map;
  }, [pages]);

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

    return (
      <div key={page.id}>
        <div
          style={{ paddingLeft: `${8 + depth * 14}px` }}
          className={`group flex items-center gap-1 pr-1.5 py-1.5 rounded-lg cursor-pointer transition-colors ${
            isActive
              ? 'bg-[#2962FF]/18 text-[#F8FAFC]'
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

  return (
    <aside className="w-[244px] shrink-0 h-full bg-[#12141A] border-r border-white/[0.07] flex flex-col select-none">
      {/* Studio Notebook Title + New Page Button */}
      <div className="px-3 pt-3 pb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-6 h-6 rounded-lg bg-[#2962FF]/20 border border-[#2962FF]/40 flex items-center justify-center text-[12px] font-bold text-[#7CA8FF] shrink-0">
            N
          </div>
          <div className="min-w-0">
            <div className="text-[12.5px] font-semibold text-[#F1F5F9] truncate">
              Studio Playbook
            </div>
            <div className="text-[10px] text-[#787E8C] flex items-center gap-1">
              {profileUsername ? (
                <>
                  <Cloud className="w-2.5 h-2.5 text-[#10B981]" />
                  <span>
                    @{profileUsername} · {profileSyncStatus === 'synced_server' ? 'Cloud' : 'Local'}
                  </span>
                </>
              ) : (
                <>
                  <HardDrive className="w-2.5 h-2.5 text-[#787E8C]" />
                  <span>IndexedDB Saved</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onCreatePage('blank', null)}
            title="New blank page"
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

      {/* Full-Text Search */}
      <div className="px-2.5 pb-2">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#6B7280] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search pages, tags, setups..."
            className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-[#0F1115] border border-white/[0.08] text-[11.5px] text-[#F1F5F9] placeholder-[#64748B] outline-none focus:border-[#2962FF]"
          />
        </div>
      </div>

      {/* Template Quick-Create */}
      <div className="px-2.5 pb-2 relative">
        <button
          type="button"
          onClick={() => setTemplateMenuOpen((v) => !v)}
          className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[#191C23] hover:bg-[#222631] border border-white/[0.08] text-[11.5px] font-medium text-[#E2E8F0] transition-colors"
        >
          <span className="inline-flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[#7CA8FF]" />
            New from Template
          </span>
          <ChevronDown className="w-3.5 h-3.5 text-[#8B909B]" />
        </button>

        {templateMenuOpen && (
          <div className="absolute left-2.5 right-2.5 top-full mt-1 z-30 rounded-xl bg-[#14161B] border border-white/[0.12] shadow-[0_14px_36px_rgba(0,0,0,0.75)] py-1">
            {NOTEBOOK_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => {
                  onCreatePage(tpl.id, null);
                  setTemplateMenuOpen(false);
                }}
                className="w-full flex items-start gap-2 px-2.5 py-2 hover:bg-[#2962FF]/15 text-left transition-colors"
              >
                <span className="text-[14px] leading-none mt-0.5">{tpl.icon}</span>
                <div className="min-w-0">
                  <div className="text-[12px] font-semibold text-[#F1F5F9] leading-tight">
                    {tpl.name}
                  </div>
                  <div className="text-[10px] text-[#8B909B] line-clamp-2 mt-0.5">
                    {tpl.description}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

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
            {favoritePages.length > 0 && (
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
                  Pages ({pages.length})
                </span>
              </div>
              {(childrenMap.get(null) ?? []).map((rootPage) => renderPageNode(rootPage, 0))}
            </div>
          </>
        )}
      </div>

      {/* Footer Backup Import / Export */}
      <div className="px-2.5 py-2 border-t border-white/[0.07] flex items-center justify-between gap-1.5">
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
    </aside>
  );
};
