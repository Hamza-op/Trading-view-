import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  GripVertical,
  Plus,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  CalloutTone,
  CapturedCandleClip,
  NotebookBlock,
  NotebookBlockType,
} from '../../data/notebookTypes';
import type { ClosedTrade } from '../../data/types';
import { createBlock, nextNotebookId } from '../../data/notebookTemplates';
import { INSTRUMENTS, formatPrice } from '../../data/instruments';
import { SlashCommandMenu } from './SlashCommandMenu';
import { CandleBoardBlock } from './CandleBoardBlock';
import { WhiteboardBlock } from './WhiteboardBlock';

const CALLOUT_STYLES: Record<
  CalloutTone,
  { bg: string; border: string; icon: string; badge: string }
> = {
  info: {
    bg: 'bg-[#2962FF]/[0.09]',
    border: 'border-[#2962FF]/35',
    icon: '💡',
    badge: 'text-[#93C5FD]',
  },
  bullish: {
    bg: 'bg-[#089981]/[0.11]',
    border: 'border-[#089981]/40',
    icon: '⚡',
    badge: 'text-[#34D399]',
  },
  bearish: {
    bg: 'bg-[#F23645]/[0.11]',
    border: 'border-[#F23645]/40',
    icon: '⚠️',
    badge: 'text-[#F87171]',
  },
  warning: {
    bg: 'bg-[#F7A600]/[0.10]',
    border: 'border-[#F7A600]/40',
    icon: '🔥',
    badge: 'text-[#FCD34D]',
  },
  neutral: {
    bg: 'bg-[#191C23]',
    border: 'border-white/[0.10]',
    icon: '📌',
    badge: 'text-[#CBD5E1]',
  },
};

const AutoTextarea: React.FC<{
  value: string;
  onChange: (v: string) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  placeholder?: string;
  className?: string;
  inputRef?: (el: HTMLTextAreaElement | null) => void;
}> = ({ value, onChange, onKeyDown, placeholder, className = '', inputRef }) => {
  const localRef = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    const el = localRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(24, el.scrollHeight)}px`;
  }, [value]);

  return (
    <textarea
      ref={(el) => {
        localRef.current = el;
        inputRef?.(el);
      }}
      rows={1}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={onKeyDown}
      placeholder={placeholder}
      className={`w-full resize-none overflow-hidden bg-transparent outline-none ${className}`}
    />
  );
};

interface BlockEditorProps {
  pageId: string;
  blocks: NotebookBlock[];
  closedTrades: ClosedTrade[];
  onInsertBlock: (block: NotebookBlock, afterBlockId?: string | null) => void;
  onUpdateBlock: (blockId: string, updater: (b: NotebookBlock) => NotebookBlock) => void;
  onDeleteBlock: (blockId: string) => void;
  onMoveBlock: (fromId: string, toId: string) => void;
  onPickCandlesForBlock: (blockId: string, mode: 'replace_block' | 'whiteboard' | 'new_block') => void;
  onCaptureVisibleForBlock: (blockId: string, mode: 'replace_block' | 'whiteboard' | 'new_block') => void;
  onJumpToChart: (clip: CapturedCandleClip) => void;
}

export const BlockEditor: React.FC<BlockEditorProps> = ({
  blocks,
  closedTrades,
  onInsertBlock,
  onUpdateBlock,
  onDeleteBlock,
  onMoveBlock,
  onPickCandlesForBlock,
  onCaptureVisibleForBlock,
  onJumpToChart,
}) => {
  const [slashState, setSlashState] = useState<{
    blockId: string;
    query: string;
    mode: 'replace' | 'insert_after';
  } | null>(null);
  const [openMenuBlockId, setOpenMenuBlockId] = useState<string | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [copiedCodeId, setCopiedCodeId] = useState<string | null>(null);
  const blockInputsRef = useRef<Record<string, HTMLTextAreaElement | null>>({});

  useEffect(() => {
    if (!openMenuBlockId) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('[data-block-menu="true"]')) {
        setOpenMenuBlockId(null);
      }
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [openMenuBlockId]);

  const focusBlock = (blockId: string, toStart = false) => {
    setTimeout(() => {
      const el = blockInputsRef.current[blockId];
      if (el) {
        el.focus();
        const pos = toStart ? 0 : el.value.length;
        el.setSelectionRange(pos, pos);
      }
    }, 15);
  };

  const handleSlashSelect = (type: NotebookBlockType) => {
    if (!slashState) return;
    const { blockId, mode } = slashState;
    setSlashState(null);
    if (mode === 'insert_after') {
      const nb = createBlock(type);
      onInsertBlock(nb, blockId);
      focusBlock(nb.id);
      return;
    }
    // Replace current block with selected type
    onUpdateBlock(blockId, (old) => {
      const fresh = createBlock(type);
      const cleanedText = old.content.startsWith('/') ? '' : old.content;
      return {
        ...fresh,
        id: old.id,
        content: type === 'divider' ? '' : cleanedText,
      };
    });
    focusBlock(blockId);
  };

  const handleTextChange = (block: NotebookBlock, nextVal: string) => {
    // Live Slash Command detection
    if (nextVal.startsWith('/')) {
      setSlashState({ blockId: block.id, query: nextVal.slice(1), mode: 'replace' });
    } else if (slashState?.blockId === block.id && slashState.mode === 'replace') {
      setSlashState(null);
    }

    // Notion-style Markdown prefix shortcuts on space
    if (block.type === 'paragraph') {
      if (nextVal === '# ') {
        onUpdateBlock(block.id, (b) => ({ ...b, type: 'heading1', content: '' }));
        return;
      }
      if (nextVal === '## ') {
        onUpdateBlock(block.id, (b) => ({ ...b, type: 'heading2', content: '' }));
        return;
      }
      if (nextVal === '### ') {
        onUpdateBlock(block.id, (b) => ({ ...b, type: 'heading3', content: '' }));
        return;
      }
      if (nextVal === '- ' || nextVal === '* ') {
        onUpdateBlock(block.id, (b) => ({ ...b, type: 'bullet_list', content: '' }));
        return;
      }
      if (nextVal === '1. ') {
        onUpdateBlock(block.id, (b) => ({ ...b, type: 'numbered_list', content: '' }));
        return;
      }
      if (nextVal === '[] ' || nextVal === '[ ] ') {
        onUpdateBlock(block.id, (b) => ({ ...b, type: 'todo', checked: false, content: '' }));
        return;
      }
      if (nextVal === '> ') {
        onUpdateBlock(block.id, (b) => ({ ...b, type: 'quote', content: '' }));
        return;
      }
      if (nextVal === '---') {
        onUpdateBlock(block.id, (b) => ({ ...b, type: 'divider', content: '' }));
        const nextP = createBlock('paragraph');
        onInsertBlock(nextP, block.id);
        focusBlock(nextP.id);
        return;
      }
      if (nextVal === '```') {
        onUpdateBlock(block.id, (b) => ({
          ...createBlock('code'),
          id: b.id,
          content: '',
        }));
        return;
      }
    }

    onUpdateBlock(block.id, (b) => ({ ...b, content: nextVal }));
  };

  const handleTextKeyDown = (
    block: NotebookBlock,
    blockIdx: number,
    e: React.KeyboardEvent<HTMLTextAreaElement>
  ) => {
    if (slashState && slashState.blockId === block.id) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === 'Escape') {
        return; // Handled by SlashCommandMenu
      }
    }
    const ta = e.currentTarget;
    if (e.key === 'ArrowUp' && ta.selectionStart === 0 && ta.selectionEnd === 0 && blockIdx > 0) {
      for (let i = blockIdx - 1; i >= 0; i--) {
        if (blockInputsRef.current[blocks[i].id]) {
          e.preventDefault();
          focusBlock(blocks[i].id, false);
          return;
        }
      }
    } else if (
      e.key === 'ArrowDown' &&
      ta.selectionStart === ta.value.length &&
      ta.selectionEnd === ta.value.length &&
      blockIdx < blocks.length - 1
    ) {
      for (let i = blockIdx + 1; i < blocks.length; i++) {
        if (blockInputsRef.current[blocks[i].id]) {
          e.preventDefault();
          focusBlock(blocks[i].id, true);
          return;
        }
      }
    } else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const continueType: NotebookBlockType =
        block.type === 'bullet_list' || block.type === 'numbered_list' || block.type === 'todo'
          ? block.type
          : 'paragraph';
      // Pressing Enter on an empty list/todo item exits the list back to paragraph
      if (
        (block.type === 'bullet_list' || block.type === 'numbered_list' || block.type === 'todo') &&
        block.content.trim() === ''
      ) {
        onUpdateBlock(block.id, (b) => ({ ...b, type: 'paragraph' }));
        return;
      }
      const next = createBlock(continueType);
      onInsertBlock(next, block.id);
      focusBlock(next.id);
    } else if (e.key === 'Backspace' && block.content === '' && blocks.length > 1) {
      e.preventDefault();
      const prev = blocks[blockIdx - 1];
      onDeleteBlock(block.id);
      if (prev) focusBlock(prev.id);
    }
  };

  // Compute running numbered-list indices
  let numberedCounter = 0;

  return (
    <div data-block-editor="true" className="space-y-1.5 pb-16">
      {blocks.map((block, idx) => {
        if (block.type === 'numbered_list') {
          numberedCounter += 1;
        } else {
          numberedCounter = 0;
        }
        const currentNumber = numberedCounter;
        const isSlashTarget = slashState?.blockId === block.id;
        const isDragOver = dragOverId === block.id && draggedId !== block.id;

        return (
          <div
            key={block.id}
            draggable
            onDragStart={(e) => {
              // Avoid starting drag while user selects text inside inputs/canvas
              const tag = (e.target as HTMLElement).tagName;
              if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'CANVAS') {
                e.preventDefault();
                return;
              }
              setDraggedId(block.id);
              e.dataTransfer.effectAllowed = 'move';
            }}
            onDragOver={(e) => {
              if (!draggedId || draggedId === block.id) return;
              e.preventDefault();
              setDragOverId(block.id);
            }}
            onDragLeave={() => {
              if (dragOverId === block.id) setDragOverId(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (draggedId && draggedId !== block.id) {
                onMoveBlock(draggedId, block.id);
              }
              setDraggedId(null);
              setDragOverId(null);
            }}
            onDragEnd={() => {
              setDraggedId(null);
              setDragOverId(null);
            }}
            className={`group relative flex items-start gap-1 rounded-lg transition-colors ${
              isDragOver ? 'border-t-2 border-[#2962FF]' : ''
            }`}
          >
            {/* Left Notion Gutter (+ Insert & ⋮⋮ Handle / Block Menu — desktop hover only so mobile has 100% width) */}
            <div className="hidden sm:flex items-center gap-0.5 pt-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0 select-none">
              <button
                type="button"
                onClick={() =>
                  setSlashState((cur) =>
                    cur?.blockId === block.id && cur.mode === 'insert_after'
                      ? null
                      : { blockId: block.id, query: '', mode: 'insert_after' }
                  )
                }
                title="Insert block below"
                className="w-5 h-5 rounded hover:bg-white/10 text-[#6B7280] hover:text-[#E2E8F0] flex items-center justify-center"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              <div className="relative" data-block-menu="true">
                <button
                  type="button"
                  onClick={() =>
                    setOpenMenuBlockId((cur) => (cur === block.id ? null : block.id))
                  }
                  title="Drag to reorder or click for block actions"
                  className="w-5 h-5 rounded hover:bg-white/10 text-[#6B7280] hover:text-[#E2E8F0] flex items-center justify-center cursor-grab active:cursor-grabbing"
                >
                  <GripVertical className="w-3.5 h-3.5" />
                </button>

                {openMenuBlockId === block.id && (
                  <div className="absolute left-0 top-full mt-1 z-40 w-[160px] rounded-xl bg-[#14161B] border border-white/[0.12] shadow-[0_12px_32px_rgba(0,0,0,0.75)] py-1 text-[11.5px]">
                    <button
                      type="button"
                      onClick={() => {
                        if (idx > 0) onMoveBlock(block.id, blocks[idx - 1].id);
                        setOpenMenuBlockId(null);
                      }}
                      disabled={idx === 0}
                      className="w-full flex items-center gap-2 px-3 py-1.5 text-[#CBD5E1] hover:bg-white/[0.06] disabled:opacity-35"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                      Move Up
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (idx < blocks.length - 1) onMoveBlock(block.id, blocks[idx + 1].id);
                        setOpenMenuBlockId(null);
                      }}
                      disabled={idx === blocks.length - 1}
                      className="w-full flex items-center gap-2 px-3 py-1.5 text-[#CBD5E1] hover:bg-white/[0.06] disabled:opacity-35"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                      Move Down
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const clone: NotebookBlock = {
                          ...JSON.parse(JSON.stringify(block)),
                          id: nextNotebookId('blk'),
                        };
                        onInsertBlock(clone, block.id);
                        setOpenMenuBlockId(null);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-1.5 text-[#CBD5E1] hover:bg-white/[0.06]"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Duplicate
                    </button>
                    <div className="h-px bg-white/[0.07] my-1" />
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteBlock(block.id);
                        setOpenMenuBlockId(null);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-1.5 text-[#F87171] hover:bg-[#F23645]/15"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete Block
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Block Body */}
            <div className="flex-1 min-w-0 relative">
              {(block.type === 'candle_board' ||
                block.type === 'whiteboard' ||
                block.type === 'table' ||
                block.type === 'divider' ||
                block.type === 'columns' ||
                block.type === 'trade_embed') && (
                <div className="sm:hidden flex items-center justify-end gap-1 mb-1">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => {
                      if (idx > 0) onMoveBlock(block.id, blocks[idx - 1].id);
                    }}
                    aria-label="Move block up"
                    className="p-1 rounded-md bg-white/[0.04] text-[#8B909B] hover:text-white disabled:opacity-30"
                  >
                    <ArrowUp className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === blocks.length - 1}
                    onClick={() => {
                      if (idx < blocks.length - 1) onMoveBlock(block.id, blocks[idx + 1].id);
                    }}
                    aria-label="Move block down"
                    className="p-1 rounded-md bg-white/[0.04] text-[#8B909B] hover:text-white disabled:opacity-30"
                  >
                    <ArrowDown className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteBlock(block.id)}
                    aria-label="Delete block"
                    className="p-1 rounded-md bg-white/[0.04] text-[#F87171] hover:bg-[#F23645]/15"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              )}

              {block.type === 'heading1' && (
                <AutoTextarea
                  value={block.content}
                  onChange={(v) => handleTextChange(block, v)}
                  onKeyDown={(e) => handleTextKeyDown(block, idx, e)}
                  placeholder="Heading 1"
                  className="text-[24px] font-bold tracking-tight text-[#F8FAFC] placeholder-[#4B5563] leading-snug py-1"
                  inputRef={(el) => {
                    blockInputsRef.current[block.id] = el;
                  }}
                />
              )}

              {block.type === 'heading2' && (
                <AutoTextarea
                  value={block.content}
                  onChange={(v) => handleTextChange(block, v)}
                  onKeyDown={(e) => handleTextKeyDown(block, idx, e)}
                  placeholder="Heading 2"
                  className="text-[18px] font-semibold tracking-tight text-[#F1F5F9] placeholder-[#4B5563] leading-snug pt-2 pb-0.5"
                  inputRef={(el) => {
                    blockInputsRef.current[block.id] = el;
                  }}
                />
              )}

              {block.type === 'heading3' && (
                <AutoTextarea
                  value={block.content}
                  onChange={(v) => handleTextChange(block, v)}
                  onKeyDown={(e) => handleTextKeyDown(block, idx, e)}
                  placeholder="Heading 3"
                  className="text-[15px] font-semibold text-[#E2E8F0] placeholder-[#4B5563] leading-snug pt-1.5 pb-0.5"
                  inputRef={(el) => {
                    blockInputsRef.current[block.id] = el;
                  }}
                />
              )}

              {block.type === 'paragraph' && (
                <AutoTextarea
                  value={block.content}
                  onChange={(v) => handleTextChange(block, v)}
                  onKeyDown={(e) => handleTextKeyDown(block, idx, e)}
                  placeholder="Type '/' for commands, or start writing..."
                  className="text-[13.5px] text-[#D1D5DB] placeholder-[#4B5563] leading-relaxed py-0.5"
                  inputRef={(el) => {
                    blockInputsRef.current[block.id] = el;
                  }}
                />
              )}

              {block.type === 'bullet_list' && (
                <div className="flex items-start gap-2.5 pl-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#7CA8FF] mt-2.5 shrink-0" />
                  <AutoTextarea
                    value={block.content}
                    onChange={(v) => handleTextChange(block, v)}
                    onKeyDown={(e) => handleTextKeyDown(block, idx, e)}
                    placeholder="List item..."
                    className="text-[13.5px] text-[#D1D5DB] placeholder-[#4B5563] leading-relaxed py-0.5"
                    inputRef={(el) => {
                      blockInputsRef.current[block.id] = el;
                    }}
                  />
                </div>
              )}

              {block.type === 'numbered_list' && (
                <div className="flex items-start gap-2 pl-1">
                  <span className="text-[12.5px] font-semibold text-[#7CA8FF] tabular-nums mt-1 min-w-[18px] shrink-0">
                    {currentNumber}.
                  </span>
                  <AutoTextarea
                    value={block.content}
                    onChange={(v) => handleTextChange(block, v)}
                    onKeyDown={(e) => handleTextKeyDown(block, idx, e)}
                    placeholder="Step..."
                    className="text-[13.5px] text-[#D1D5DB] placeholder-[#4B5563] leading-relaxed py-0.5"
                    inputRef={(el) => {
                      blockInputsRef.current[block.id] = el;
                    }}
                  />
                </div>
              )}

              {block.type === 'todo' && (
                <div className="flex items-start gap-2.5 pl-0.5">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateBlock(block.id, (b) => ({ ...b, checked: !b.checked }))
                    }
                    className={`mt-1 w-4 h-4 rounded border flex items-center justify-center transition-colors shrink-0 ${
                      block.checked
                        ? 'bg-[#089981] border-[#089981] text-white'
                        : 'border-white/25 hover:border-[#2962FF]'
                    }`}
                  >
                    {block.checked && <Check className="w-3 h-3" strokeWidth={2.5} />}
                  </button>
                  <AutoTextarea
                    value={block.content}
                    onChange={(v) => handleTextChange(block, v)}
                    onKeyDown={(e) => handleTextKeyDown(block, idx, e)}
                    placeholder="Checklist rule..."
                    className={`text-[13.5px] leading-relaxed py-0.5 ${
                      block.checked ? 'line-through text-[#6B7280]' : 'text-[#E2E8F0]'
                    } placeholder-[#4B5563]`}
                    inputRef={(el) => {
                      blockInputsRef.current[block.id] = el;
                    }}
                  />
                </div>
              )}

              {block.type === 'toggle' && (
                <div className="rounded-lg bg-[#14161B] border border-white/[0.07] px-3 py-2">
                  <div className="flex items-start gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateBlock(block.id, (b) => ({ ...b, collapsed: !b.collapsed }))
                      }
                      className="mt-0.5 p-0.5 rounded hover:bg-white/10 text-[#94A3B8] shrink-0"
                    >
                      {block.collapsed ? (
                        <ChevronRight className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </button>
                    <AutoTextarea
                      value={block.content}
                      onChange={(v) => handleTextChange(block, v)}
                      placeholder="Toggle heading..."
                      className="text-[13.5px] font-semibold text-[#F1F5F9] placeholder-[#64748B]"
                      inputRef={(el) => {
                        blockInputsRef.current[block.id] = el;
                      }}
                    />
                  </div>
                  {!block.collapsed && (
                    <div className="pl-7 pt-1.5">
                      <AutoTextarea
                        value={block.toggleBody ?? ''}
                        onChange={(v) =>
                          onUpdateBlock(block.id, (b) => ({ ...b, toggleBody: v }))
                        }
                        placeholder="Write hidden notes, drill answer, or detailed rules..."
                        className="text-[13px] text-[#94A3B8] placeholder-[#525866] leading-relaxed"
                      />
                    </div>
                  )}
                </div>
              )}

              {block.type === 'callout' && (() => {
                const tone = block.calloutTone ?? 'info';
                const sty = CALLOUT_STYLES[tone];
                const tones: CalloutTone[] = ['info', 'bullish', 'bearish', 'warning', 'neutral'];
                const cycleTone = () => {
                  const next = tones[(tones.indexOf(tone) + 1) % tones.length];
                  onUpdateBlock(block.id, (b) => ({
                    ...b,
                    calloutTone: next,
                    calloutIcon: CALLOUT_STYLES[next].icon,
                  }));
                };
                return (
                  <div className={`rounded-xl border px-3.5 py-2.5 ${sty.bg} ${sty.border}`}>
                    <div className="flex items-start gap-2.5">
                      <button
                        type="button"
                        onClick={cycleTone}
                        title={`Callout style: ${tone} (click to cycle)`}
                        className="text-[16px] leading-none mt-0.5 shrink-0 hover:scale-110 transition-transform"
                      >
                        {block.calloutIcon || sty.icon}
                      </button>
                      <AutoTextarea
                        value={block.content}
                        onChange={(v) => handleTextChange(block, v)}
                        placeholder="Write callout note, core thesis, or warning..."
                        className="text-[13px] text-[#E2E8F0] placeholder-[#64748B] leading-relaxed"
                        inputRef={(el) => {
                          blockInputsRef.current[block.id] = el;
                        }}
                      />
                    </div>
                  </div>
                );
              })()}

              {block.type === 'quote' && (
                <div className="border-l-[3px] border-[#2962FF] pl-3.5 py-1 bg-white/[0.02] rounded-r-lg">
                  <AutoTextarea
                    value={block.content}
                    onChange={(v) => handleTextChange(block, v)}
                    onKeyDown={(e) => handleTextKeyDown(block, idx, e)}
                    placeholder="Trading principle or quote..."
                    className="text-[14px] italic text-[#CBD5E1] placeholder-[#525866] leading-relaxed"
                    inputRef={(el) => {
                      blockInputsRef.current[block.id] = el;
                    }}
                  />
                </div>
              )}

              {block.type === 'code' && (
                <div className="rounded-xl bg-[#0B0D11] border border-white/[0.08] overflow-hidden">
                  <div className="flex items-center justify-between px-3 py-1.5 bg-[#14161B] border-b border-white/[0.06] text-[10.5px]">
                    <input
                      type="text"
                      value={block.codeLanguage ?? 'logic'}
                      onChange={(e) =>
                        onUpdateBlock(block.id, (b) => ({ ...b, codeLanguage: e.target.value }))
                      }
                      className="bg-transparent text-[#7CA8FF] font-semibold uppercase tracking-wider outline-none w-28"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(block.content).catch(() => {});
                        setCopiedCodeId(block.id);
                        setTimeout(() => setCopiedCodeId(null), 1500);
                      }}
                      className="inline-flex items-center gap-1 text-[#94A3B8] hover:text-white"
                    >
                      {copiedCodeId === block.id ? (
                        <>
                          <Check className="w-3 h-3 text-[#34D399]" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                  <div className="p-3">
                    <AutoTextarea
                      value={block.content}
                      onChange={(v) => onUpdateBlock(block.id, (b) => ({ ...b, content: v }))}
                      placeholder="Write code or formula..."
                      className="font-mono text-[12px] text-[#E2E8F0] placeholder-[#4B5563] leading-relaxed"
                      inputRef={(el) => {
                        blockInputsRef.current[block.id] = el;
                      }}
                    />
                  </div>
                </div>
              )}

              {block.type === 'divider' && (
                <div className="py-3">
                  <div className="h-px w-full bg-white/[0.09]" />
                </div>
              )}

              {block.type === 'table' && block.table && (
                <div className="rounded-xl border border-white/[0.09] bg-[#14161B] overflow-x-auto">
                  <table className="w-full border-collapse text-[12px]">
                    <thead>
                      <tr className="bg-[#191C23] border-b border-white/[0.08]">
                        {block.table.headers.map((h, ci) => (
                          <th key={ci} className="p-0 border-r border-white/[0.06] last:border-r-0">
                            <input
                              type="text"
                              value={h}
                              onChange={(e) =>
                                onUpdateBlock(block.id, (b) => {
                                  if (!b.table) return b;
                                  const headers = [...b.table.headers];
                                  headers[ci] = e.target.value;
                                  return { ...b, table: { ...b.table, headers } };
                                })
                              }
                              className="w-full px-2.5 py-2 bg-transparent font-semibold text-[#F1F5F9] outline-none"
                            />
                          </th>
                        ))}
                        <th className="w-8 p-1 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateBlock(block.id, (b) => {
                                if (!b.table) return b;
                                return {
                                  ...b,
                                  table: {
                                    headers: [...b.table.headers, `Col ${b.table.headers.length + 1}`],
                                    rows: b.table.rows.map((r) => [...r, '']),
                                  },
                                };
                              })
                            }
                            title="Add column"
                            className="p-1 rounded hover:bg-white/10 text-[#94A3B8] hover:text-white"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {block.table.rows.map((row, ri) => (
                        <tr
                          key={ri}
                          className="border-b border-white/[0.06] last:border-b-0 hover:bg-white/[0.02]"
                        >
                          {block.table!.headers.map((_, ci) => (
                            <td
                              key={ci}
                              className="p-0 border-r border-white/[0.06] last:border-r-0"
                            >
                              <input
                                type="text"
                                value={row[ci] ?? ''}
                                onChange={(e) =>
                                  onUpdateBlock(block.id, (b) => {
                                    if (!b.table) return b;
                                    const rows = b.table.rows.map((r, rIdx) => {
                                      if (rIdx !== ri) return r;
                                      const copy = [...r];
                                      copy[ci] = e.target.value;
                                      return copy;
                                    });
                                    return { ...b, table: { ...b.table, rows } };
                                  })
                                }
                                className="w-full px-2.5 py-1.5 bg-transparent text-[#CBD5E1] outline-none"
                              />
                            </td>
                          ))}
                          <td className="w-8 p-1 text-center">
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateBlock(block.id, (b) => {
                                  if (!b.table || b.table.rows.length <= 1) return b;
                                  return {
                                    ...b,
                                    table: {
                                      ...b.table,
                                      rows: b.table.rows.filter((_, rIdx) => rIdx !== ri),
                                    },
                                  };
                                })
                              }
                              title="Remove row"
                              className="p-1 rounded hover:bg-[#F23645]/15 text-[#64748B] hover:text-[#F87171]"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="px-2.5 py-1.5 bg-[#121419] border-t border-white/[0.06] flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateBlock(block.id, (b) => {
                          if (!b.table) return b;
                          return {
                            ...b,
                            table: {
                              ...b.table,
                              rows: [...b.table.rows, b.table.headers.map(() => '')],
                            },
                          };
                        })
                      }
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#7CA8FF] hover:text-white"
                    >
                      <Plus className="w-3 h-3" />
                      Add Row
                    </button>
                    {block.table.headers.length > 2 && (
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateBlock(block.id, (b) => {
                            if (!b.table || b.table.headers.length <= 2) return b;
                            return {
                              ...b,
                              table: {
                                headers: b.table.headers.slice(0, -1),
                                rows: b.table.rows.map((r) => r.slice(0, -1)),
                              },
                            };
                          })
                        }
                        className="text-[10.5px] text-[#64748B] hover:text-[#F87171]"
                      >
                        Remove Last Col
                      </button>
                    )}
                  </div>
                </div>
              )}

              {block.type === 'columns' && block.columns && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {[0, 1].map((colIdx) => (
                    <div
                      key={colIdx}
                      className="rounded-xl bg-[#14161B] border border-white/[0.07] p-3 space-y-1.5"
                    >
                      {block.columns![colIdx as 0 | 1].map((child) => (
                        <div key={child.id} className="flex items-start gap-1.5">
                          {child.type === 'bullet_list' && (
                            <span className="w-1.5 h-1.5 rounded-full bg-[#7CA8FF] mt-2 shrink-0" />
                          )}
                          <AutoTextarea
                            value={child.content}
                            onChange={(v) =>
                              onUpdateBlock(block.id, (b) => {
                                if (!b.columns) return b;
                                const nextCols: [NotebookBlock[], NotebookBlock[]] = [
                                  [...b.columns[0]],
                                  [...b.columns[1]],
                                ];
                                nextCols[colIdx as 0 | 1] = nextCols[colIdx as 0 | 1].map((c) =>
                                  c.id === child.id ? { ...c, content: v } : c
                                );
                                return { ...b, columns: nextCols };
                              })
                            }
                            placeholder={
                              child.type === 'heading3' ? 'Column heading...' : 'Write point...'
                            }
                            className={
                              child.type === 'heading3'
                                ? 'text-[13.5px] font-semibold text-[#F1F5F9]'
                                : 'text-[12.5px] text-[#CBD5E1]'
                            }
                          />
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateBlock(block.id, (b) => {
                            if (!b.columns) return b;
                            const nextCols: [NotebookBlock[], NotebookBlock[]] = [
                              [...b.columns[0]],
                              [...b.columns[1]],
                            ];
                            nextCols[colIdx as 0 | 1].push(createBlock('bullet_list'));
                            return { ...b, columns: nextCols };
                          })
                        }
                        className="inline-flex items-center gap-1 text-[11px] text-[#7CA8FF] hover:text-white pt-1"
                      >
                        <Plus className="w-3 h-3" />
                        Add point
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {block.type === 'candle_board' && (
                <div className="my-1">
                  <CandleBoardBlock
                    block={block}
                    onChange={(updater) => onUpdateBlock(block.id, updater)}
                    onPickCandlesFromChart={() => onPickCandlesForBlock(block.id, 'replace_block')}
                    onCaptureVisibleCandles={() =>
                      onCaptureVisibleForBlock(block.id, 'replace_block')
                    }
                    onJumpToChart={onJumpToChart}
                  />
                </div>
              )}

              {block.type === 'whiteboard' && (
                <div className="my-1">
                  <WhiteboardBlock
                    block={block}
                    onChange={(updater) => onUpdateBlock(block.id, updater)}
                    onDropChartCandles={() => onPickCandlesForBlock(block.id, 'whiteboard')}
                    onDropVisibleCandles={() => onCaptureVisibleForBlock(block.id, 'whiteboard')}
                    onJumpToChart={onJumpToChart}
                  />
                </div>
              )}

              {block.type === 'trade_embed' && (
                <div className="rounded-xl bg-[#14161B] border border-white/[0.09] p-3">
                  {block.tradeEmbed ? (() => {
                    const t = block.tradeEmbed;
                    const isWin = t.pnlUsd >= 0;
                    const ticker = INSTRUMENTS[t.symbol]?.ticker ?? t.symbol;
                    return (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <span
                            className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                              t.side === 'buy'
                                ? 'bg-[#089981]/18 text-[#34D399]'
                                : 'bg-[#F23645]/18 text-[#F87171]'
                            }`}
                          >
                            {t.side === 'buy' ? (
                              <TrendingUp className="w-4 h-4" />
                            ) : (
                              <TrendingDown className="w-4 h-4" />
                            )}
                          </span>
                          <div>
                            <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#F1F5F9]">
                              <span>{t.side.toUpperCase()} {ticker}</span>
                              {t.timeframe && (
                                <span className="text-[11px] text-[#8B909B] font-normal">
                                  · {t.timeframe}
                                </span>
                              )}
                              {t.tag && (
                                <span className="px-1.5 py-0.5 rounded bg-[#2962FF]/15 text-[#93C5FD] text-[10px]">
                                  {t.tag}
                                </span>
                              )}
                            </div>
                            <div className="text-[11.5px] text-[#8B909B] tabular-nums">
                              Entry {formatPrice(t.entryPrice, t.symbol)} → Exit{' '}
                              {formatPrice(t.exitPrice, t.symbol)}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-3">
                          <div className="text-right tabular-nums">
                            <div
                              className={`text-[13.5px] font-bold ${
                                isWin ? 'text-[#34D399]' : 'text-[#F87171]'
                              }`}
                            >
                              {isWin ? '+' : ''}${t.pnlUsd.toFixed(2)}
                            </div>
                            {t.rMultiple != null && (
                              <div className="text-[11px] text-[#94A3B8]">
                                {t.rMultiple >= 0 ? '+' : ''}
                                {t.rMultiple.toFixed(2)}R
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateBlock(block.id, (b) => ({ ...b, tradeEmbed: undefined }))
                            }
                            className="text-[11px] text-[#8B909B] hover:text-white px-2 py-1 rounded bg-white/5"
                          >
                            Change
                          </button>
                        </div>
                      </div>
                    );
                  })() : (
                    <div>
                      <div className="text-[12px] font-semibold text-[#E2E8F0] mb-2">
                        Link a Closed Trade from Your Journal
                      </div>
                      {closedTrades.length === 0 ? (
                        <div className="text-[11.5px] text-[#64748B]">
                          No closed trades in your current session yet. Close a replay or paper trade to embed it here.
                        </div>
                      ) : (
                        <div className="max-h-[160px] overflow-y-auto space-y-1">
                          {closedTrades.slice(0, 12).map((tr) => (
                            <button
                              key={tr.id}
                              type="button"
                              onClick={() =>
                                onUpdateBlock(block.id, (b) => ({
                                  ...b,
                                  tradeEmbed: {
                                    tradeId: tr.id,
                                    symbol: tr.symbol,
                                    side: tr.side,
                                    entryPrice: tr.entryPrice,
                                    exitPrice: tr.exitPrice,
                                    pnlUsd: tr.pnlUsd,
                                    rMultiple: tr.rMultiple,
                                    timeframe: tr.timeframe,
                                    tag: tr.tags?.[0],
                                    closedAt: tr.exitTime,
                                    note: tr.notes,
                                  },
                                }))
                              }
                              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[#0F1115] hover:bg-[#191C23] border border-white/[0.06] text-[12px]"
                            >
                              <span className="font-semibold text-[#E2E8F0]">
                                {tr.side.toUpperCase()} {INSTRUMENTS[tr.symbol]?.ticker ?? tr.symbol}
                                {tr.tags?.[0] ? ` · ${tr.tags[0]}` : ''}
                              </span>
                              <span
                                className={`font-bold tabular-nums ${
                                  tr.pnlUsd >= 0 ? 'text-[#34D399]' : 'text-[#F87171]'
                                }`}
                              >
                                {tr.pnlUsd >= 0 ? '+' : ''}${tr.pnlUsd.toFixed(2)}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Anchored Slash Command Popover */}
              {isSlashTarget && (
                <div className="absolute left-0 top-full mt-1 z-50">
                  <SlashCommandMenu
                    query={slashState.query}
                    onSelect={handleSlashSelect}
                    onClose={() => setSlashState(null)}
                  />
                </div>
              )}
            </div>
          </div>
        );
      })}

      {/* Quick Bottom Insert Strip */}
      <div className="pt-4 pl-0 sm:pl-11 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            const lastId = blocks[blocks.length - 1]?.id;
            if (lastId) {
              setSlashState({ blockId: lastId, query: '', mode: 'insert_after' });
            }
          }}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-[11.5px] font-medium text-[#CBD5E1] hover:text-white transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          Add Block
        </button>
        <button
          type="button"
          onClick={() => {
            const nb = createBlock('todo');
            onInsertBlock(nb, blocks[blocks.length - 1]?.id ?? null);
            focusBlock(nb.id);
          }}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] text-[11.5px] font-medium text-[#CBD5E1] hover:text-white transition-colors"
        >
          <Check className="w-3 h-3 text-[#34D399]" />
          Checklist
        </button>
        <button
          type="button"
          onClick={() => {
            const nb = createBlock('callout');
            onInsertBlock(nb, blocks[blocks.length - 1]?.id ?? null);
            focusBlock(nb.id);
          }}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] text-[11.5px] font-medium text-[#CBD5E1] hover:text-white transition-colors"
        >
          Callout
        </button>
        <button
          type="button"
          onClick={() => onPickCandlesForBlock(blocks[blocks.length - 1]?.id ?? '', 'new_block')}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#089981]/15 hover:bg-[#089981]/25 border border-[#089981]/35 text-[11.5px] font-semibold text-[#34D399] transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          Real Chart Candles
        </button>
        <button
          type="button"
          onClick={() => {
            onInsertBlock(createBlock('whiteboard'), blocks[blocks.length - 1]?.id ?? null);
          }}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#AB47BC]/15 hover:bg-[#AB47BC]/25 border border-[#AB47BC]/35 text-[11.5px] font-semibold text-[#E879F9] transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          Whiteboard
        </button>
      </div>
    </div>
  );
};
