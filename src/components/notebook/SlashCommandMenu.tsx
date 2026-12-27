import React, { useEffect, useMemo, useState } from 'react';
import {
  CandlestickChart,
  CheckSquare,
  ChevronRight,
  Code2,
  Columns2,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  MessageSquareQuote,
  Minus,
  Palette,
  Quote,
  Table2,
  TrendingUp,
  Type,
} from 'lucide-react';
import type { NotebookBlockType } from '../../data/notebookTypes';

export interface SlashCommandItem {
  type: NotebookBlockType;
  label: string;
  description: string;
  group: 'Trading & Visuals' | 'Basic Blocks' | 'Structured Blocks';
  keywords: string[];
  icon: React.ReactNode;
}

export const SLASH_COMMANDS: SlashCommandItem[] = [
  {
    type: 'candle_board',
    label: 'Chart Candle Board',
    description: 'Capture exact real OHLC candles from chart & draw annotations on top',
    group: 'Trading & Visuals',
    keywords: ['candle', 'chart', 'ohlc', 'example', 'capture', 'setup', 'real'],
    icon: <CandlestickChart className="w-4 h-4 text-[#10B981]" />,
  },
  {
    type: 'whiteboard',
    label: 'Logic Whiteboard',
    description: 'Excalidraw-style canvas for diagrams, ideal candles & dropped clips',
    group: 'Trading & Visuals',
    keywords: ['draw', 'canvas', 'whiteboard', 'sketch', 'excalidraw', 'diagram'],
    icon: <Palette className="w-4 h-4 text-[#AB47BC]" />,
  },
  {
    type: 'trade_embed',
    label: 'Link Journal Trade',
    description: 'Embed a real closed trade from your Trade Journal with PnL & R-multiple',
    group: 'Trading & Visuals',
    keywords: ['trade', 'journal', 'pnl', 'position', 'review'],
    icon: <TrendingUp className="w-4 h-4 text-[#7CA8FF]" />,
  },
  {
    type: 'paragraph',
    label: 'Text',
    description: 'Plain paragraph text',
    group: 'Basic Blocks',
    keywords: ['text', 'p', 'paragraph'],
    icon: <Type className="w-4 h-4 text-[#94A3B8]" />,
  },
  {
    type: 'heading1',
    label: 'Heading 1',
    description: 'Large section title (#)',
    group: 'Basic Blocks',
    keywords: ['h1', 'heading', 'title'],
    icon: <Heading1 className="w-4 h-4 text-[#E2E8F0]" />,
  },
  {
    type: 'heading2',
    label: 'Heading 2',
    description: 'Medium section heading (##)',
    group: 'Basic Blocks',
    keywords: ['h2', 'heading', 'subtitle'],
    icon: <Heading2 className="w-4 h-4 text-[#E2E8F0]" />,
  },
  {
    type: 'heading3',
    label: 'Heading 3',
    description: 'Small sub-heading (###)',
    group: 'Basic Blocks',
    keywords: ['h3', 'heading', 'small'],
    icon: <Heading3 className="w-4 h-4 text-[#E2E8F0]" />,
  },
  {
    type: 'todo',
    label: 'To-Do Checklist',
    description: 'Interactive rule or pre-trade checkbox ([])',
    group: 'Basic Blocks',
    keywords: ['todo', 'check', 'checkbox', 'checklist', 'task'],
    icon: <CheckSquare className="w-4 h-4 text-[#34D399]" />,
  },
  {
    type: 'bullet_list',
    label: 'Bulleted List',
    description: 'Simple bullet point (-)',
    group: 'Basic Blocks',
    keywords: ['bullet', 'list', 'ul'],
    icon: <List className="w-4 h-4 text-[#94A3B8]" />,
  },
  {
    type: 'numbered_list',
    label: 'Numbered List',
    description: 'Ordered step-by-step list (1.)',
    group: 'Basic Blocks',
    keywords: ['number', 'numbered', 'ol', 'steps'],
    icon: <ListOrdered className="w-4 h-4 text-[#94A3B8]" />,
  },
  {
    type: 'toggle',
    label: 'Toggle List',
    description: 'Collapsible accordion for drills, answers, or deep rules',
    group: 'Structured Blocks',
    keywords: ['toggle', 'collapse', 'accordion', 'hide'],
    icon: <ChevronRight className="w-4 h-4 text-[#7CA8FF]" />,
  },
  {
    type: 'callout',
    label: 'Callout Box',
    description: 'Highlighted thesis, bullish/bearish rule, or risk warning',
    group: 'Structured Blocks',
    keywords: ['callout', 'alert', 'info', 'warning', 'note', 'box'],
    icon: <MessageSquareQuote className="w-4 h-4 text-[#F7A600]" />,
  },
  {
    type: 'table',
    label: 'Table',
    description: 'Dynamic Notion table for risk matrices & confluences',
    group: 'Structured Blocks',
    keywords: ['table', 'grid', 'matrix', 'columns', 'rows'],
    icon: <Table2 className="w-4 h-4 text-[#26C6DA]" />,
  },
  {
    type: 'columns',
    label: '2-Column Layout',
    description: 'Side-by-side blocks (e.g., Entry Rules | Invalidation)',
    group: 'Structured Blocks',
    keywords: ['columns', '2col', 'split', 'side'],
    icon: <Columns2 className="w-4 h-4 text-[#94A3B8]" />,
  },
  {
    type: 'quote',
    label: 'Quote / Trading Rule',
    description: 'Accent-bordered principle or psychology reminder (>)',
    group: 'Structured Blocks',
    keywords: ['quote', 'rule', 'psychology'],
    icon: <Quote className="w-4 h-4 text-[#94A3B8]" />,
  },
  {
    type: 'code',
    label: 'Code / Formula',
    description: 'Monospace Pine / logic pseudocode snippet with copy',
    group: 'Structured Blocks',
    keywords: ['code', 'pine', 'formula', 'script', 'logic'],
    icon: <Code2 className="w-4 h-4 text-[#7CA8FF]" />,
  },
  {
    type: 'divider',
    label: 'Divider',
    description: 'Clean hairline visual separator (---)',
    group: 'Structured Blocks',
    keywords: ['divider', 'line', 'hr', 'separator'],
    icon: <Minus className="w-4 h-4 text-[#64748B]" />,
  },
];

interface SlashCommandMenuProps {
  query: string;
  onSelect: (type: NotebookBlockType) => void;
  onClose: () => void;
}

export const SlashCommandMenu: React.FC<SlashCommandMenuProps> = ({
  query,
  onSelect,
  onClose,
}) => {
  const [activeIndex, setActiveIndex] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return SLASH_COMMANDS;
    return SLASH_COMMANDS.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.keywords.some((k) => k.includes(q))
    );
  }, [query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((i) => (filtered.length > 0 ? (i + 1) % filtered.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((i) =>
          filtered.length > 0 ? (i - 1 + filtered.length) % filtered.length : 0
        );
      } else if (e.key === 'Enter' && filtered[activeIndex]) {
        e.preventDefault();
        onSelect(filtered[activeIndex].type);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [filtered, activeIndex, onSelect, onClose]);

  const groups: Array<SlashCommandItem['group']> = [
    'Trading & Visuals',
    'Basic Blocks',
    'Structured Blocks',
  ];

  return (
    <div
      onMouseDown={(e) => e.preventDefault()}
      className="z-50 w-[min(320px,calc(100vw-28px))] max-h-[min(340px,50vh)] overflow-y-auto overscroll-contain rounded-xl bg-[#14161B] border border-white/[0.12] shadow-[0_18px_48px_rgba(0,0,0,0.75)] py-1.5"
    >
      <div className="px-3 py-1 flex items-center justify-between border-b border-white/[0.06] mb-1">
        <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[#6B7280]">
          Insert Block {query ? `· "${query}"` : ''}
        </span>
        <span className="text-[10px] text-[#6B7280]">↑↓ Enter</span>
      </div>

      {filtered.length === 0 ? (
        <div className="px-3 py-4 text-[12px] text-[#6B7280] text-center">
          No blocks matching &ldquo;{query}&rdquo;
        </div>
      ) : (
        groups.map((grp) => {
          const items = filtered.filter((i) => i.group === grp);
          if (items.length === 0) return null;
          return (
            <div key={grp} className="mb-1">
              <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                {grp}
              </div>
              {items.map((item) => {
                const flatIdx = filtered.indexOf(item);
                const isActive = flatIdx === activeIndex;
                return (
                  <button
                    key={item.type}
                    type="button"
                    onMouseEnter={() => setActiveIndex(flatIdx)}
                    onClick={() => onSelect(item.type)}
                    className={`w-full flex items-center gap-2.5 px-3 py-1.5 text-left transition-colors ${
                      isActive ? 'bg-[#2962FF]/20 text-white' : 'text-[#CBD5E1] hover:bg-white/[0.05]'
                    }`}
                  >
                    <span className="w-7 h-7 rounded-lg bg-[#191C23] border border-white/[0.08] flex items-center justify-center shrink-0">
                      {item.icon}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[12.5px] font-semibold leading-tight text-[#F1F5F9]">
                        {item.label}
                      </div>
                      <div className="text-[10.5px] text-[#8B909B] truncate">
                        {item.description}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          );
        })
      )}
    </div>
  );
};
