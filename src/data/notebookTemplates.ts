import type {
  CapturedCandleClip,
  NotebookBlock,
  NotebookBlockType,
  NotebookPage,
  NotebookTemplateId,
} from './notebookTypes';
import type { Candle } from './types';

export const MAX_CAPTURED_CANDLES = 250;
export const MAX_NOTEBOOK_PAGES_SYNC = 40;
export const MAX_NOTEBOOK_SYNC_CHARS = 480_000;

export const PAGE_COVER_ACCENTS = [
  'linear-gradient(135deg, rgba(41,98,255,0.28) 0%, rgba(15,17,21,0.0) 70%)',
  'linear-gradient(135deg, rgba(8,153,129,0.28) 0%, rgba(15,17,21,0.0) 70%)',
  'linear-gradient(135deg, rgba(242,54,69,0.24) 0%, rgba(15,17,21,0.0) 70%)',
  'linear-gradient(135deg, rgba(247,166,0,0.24) 0%, rgba(15,17,21,0.0) 70%)',
  'linear-gradient(135deg, rgba(171,71,188,0.26) 0%, rgba(15,17,21,0.0) 70%)',
  'linear-gradient(135deg, rgba(38,198,218,0.24) 0%, rgba(15,17,21,0.0) 70%)',
] as const;

export const NOTEBOOK_TEMPLATES: Array<{
  id: NotebookTemplateId;
  name: string;
  icon: string;
  description: string;
  tags: string[];
}> = [
  {
    id: 'setup_playbook',
    name: 'A+ Setup Playbook',
    icon: '🎯',
    description: 'HTF narrative, liquidity checklist, real candle example board, invalidation rules & risk matrix.',
    tags: ['Playbook', 'Setup'],
  },
  {
    id: 'trade_case_study',
    name: 'Trade Case Study',
    icon: '📊',
    description: 'Post-mortem template with execution table, real chart candle breakdown & lessons learned.',
    tags: ['Review', 'Case Study'],
  },
  {
    id: 'logic_whiteboard',
    name: 'Market Logic Whiteboard',
    icon: '🎨',
    description: 'Full-width Excalidraw-style canvas to sketch structure models & drop multiple live candle clips.',
    tags: ['Whiteboard', 'Model'],
  },
  {
    id: 'weekly_review',
    name: 'Weekly Review & Psychology',
    icon: '🧠',
    description: 'Weekly KPI table, recurring mistakes toggle list, rules callout & next-week action items.',
    tags: ['Psychology', 'Weekly'],
  },
  {
    id: 'blank',
    name: 'Blank Page',
    icon: '📄',
    description: 'Clean Obsidian Studio Notion page — type / anywhere to insert blocks, candles, or canvases.',
    tags: ['Notes'],
  },
];

let uidCounter = 1;
export function nextNotebookId(prefix = 'nb'): string {
  uidCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${uidCounter.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function createBlock(
  type: NotebookBlockType,
  overrides: Partial<NotebookBlock> = {}
): NotebookBlock {
  const base: NotebookBlock = {
    id: nextNotebookId('blk'),
    type,
    content: '',
  };

  if (type === 'todo') {
    base.checked = false;
  } else if (type === 'toggle') {
    base.collapsed = false;
    base.toggleBody = '';
  } else if (type === 'callout') {
    base.calloutTone = 'info';
    base.calloutIcon = '💡';
  } else if (type === 'code') {
    base.codeLanguage = 'logic';
  } else if (type === 'table') {
    base.table = {
      headers: ['Confluence', 'Condition', 'Weight'],
      rows: [
        ['HTF Bias', 'Daily / 4H structure aligned', 'High'],
        ['Liquidity Sweep', 'Prior session high/low raided', 'High'],
        ['Displacement + FVG', 'Strong body close leaving imbalance', 'Required'],
      ],
    };
  } else if (type === 'columns') {
    base.columns = [
      [createBlock('heading3', { content: 'Entry Criteria' }), createBlock('bullet_list', { content: 'Liquidity sweep confirmed' })],
      [createBlock('heading3', { content: 'Invalidation' }), createBlock('bullet_list', { content: 'Close beyond protected swing' })],
    ];
  } else if (type === 'candle_board') {
    base.candleBoard = {
      title: 'Real Chart Example',
      caption: 'Click "Pick Exact Candles" or "Capture Visible" to drop live OHLC bars from the chart, then draw zones, arrows & step pins directly on top.',
      height: 400,
      clip: null,
      shapes: [],
    };
  } else if (type === 'whiteboard') {
    base.whiteboard = {
      title: 'Market Logic Whiteboard',
      height: 460,
      showGrid: true,
      shapes: [],
      candleCards: [],
    };
  }

  return { ...base, ...overrides };
}

export function createPageFromTemplate(
  templateId: NotebookTemplateId = 'blank',
  parentId: string | null = null
): NotebookPage {
  const now = Date.now();
  if (templateId === 'setup_playbook') {
    return {
      id: nextNotebookId('page'),
      parentId,
      title: 'A+ Liquidity Sweep Setup Playbook',
      icon: '🎯',
      coverAccent: PAGE_COVER_ACCENTS[1],
      tags: ['Playbook', 'SMC', 'A+ Setup'],
      favorite: false,
      createdAt: now,
      updatedAt: now,
      blocks: [
        createBlock('callout', {
          calloutTone: 'bullish',
          calloutIcon: '⚡',
          content: 'Core Thesis: Wait for external liquidity sweep into an HTF POI, confirm displacement with an FVG/OB, then enter on the retracement with stops beyond the sweep.',
        }),
        createBlock('heading2', { content: '1. Pre-Trade Checklist' }),
        createBlock('todo', { content: 'HTF (4H / 1H) directional bias & draw on liquidity clearly marked', checked: true }),
        createBlock('todo', { content: 'Session killzone active (London Open or NY AM 08:30–11:00 EST)', checked: false }),
        createBlock('todo', { content: 'Clean inducement / swing sweep before entry candle closes', checked: false }),
        createBlock('todo', { content: 'Minimum 2.0R to opposing liquidity pool', checked: false }),
        createBlock('heading2', { content: '2. Real Market Candle Example' }),
        createBlock('candle_board', {
          candleBoard: {
            title: 'Real Setup Example (Capture from Chart)',
            caption: 'Use "Select Exact Candles" to brush over a real setup on the chart, then annotate Sweep, BOS, FVG & Entry steps directly on the candles.',
            height: 420,
            clip: null,
            shapes: [],
          },
        }),
        createBlock('heading2', { content: '3. Execution & Risk Matrix' }),
        createBlock('table', {
          table: {
            headers: ['Parameter', 'Rule', 'Notes'],
            rows: [
              ['Risk per Trade', '0.5% – 1.0%', 'Cut to 0.5% after 2 consecutive losses'],
              ['Entry Trigger', '50% CE of FVG or OB open', 'Limit order only after body displacement'],
              ['Stop Loss', 'Beyond sweep wick + spread buffer', 'Never widen SL after entry'],
              ['Take Profit', 'External Swing High/Low (2R–3R)', 'Partial 50% at 1.5R, trail to BE'],
            ],
          },
        }),
        createBlock('toggle', {
          content: 'Invalidation & No-Trade Conditions (Click to expand)',
          collapsed: false,
          toggleBody: 'Skip trade if high-impact Red Folder news (CPI/NFP/FOMC) is within 15 minutes, if HTF structure is ranging inside equilibrium, or if displacement candle has >50% opposing wick.',
        }),
      ],
    };
  }

  if (templateId === 'trade_case_study') {
    return {
      id: nextNotebookId('page'),
      parentId,
      title: 'Trade Case Study — Execution Breakdown',
      icon: '📊',
      coverAccent: PAGE_COVER_ACCENTS[0],
      tags: ['Review', 'Case Study'],
      favorite: false,
      createdAt: now,
      updatedAt: now,
      blocks: [
        createBlock('table', {
          table: {
            headers: ['Symbol', 'Session', 'Direction', 'Result (R)', 'Execution Grade'],
            rows: [['OANDA:XAUUSD', 'NY AM', 'LONG', '+2.4R', 'A']],
          },
        }),
        createBlock('heading2', { content: 'Exact Chart Breakdown' }),
        createBlock('candle_board', {
          candleBoard: {
            title: 'Entry & Management Candles',
            caption: 'Capture the exact candles from your chart and add numbered step pins (①②③) to walk through your reasoning.',
            height: 420,
            clip: null,
            shapes: [],
          },
        }),
        createBlock('columns', {
          columns: [
            [
              createBlock('heading3', { content: 'What Went Right' }),
              createBlock('bullet_list', { content: 'Waited patiently for sweep + candle close' }),
              createBlock('bullet_list', { content: 'Followed pre-defined TP without early exit' }),
            ],
            [
              createBlock('heading3', { content: 'What To Improve' }),
              createBlock('bullet_list', { content: 'Check DXY / SMT divergence earlier on 15m' }),
            ],
          ],
        }),
        createBlock('quote', {
          content: 'A good trade is defined by process fidelity, not by the random outcome of a single sample.',
        }),
      ],
    };
  }

  if (templateId === 'logic_whiteboard') {
    return {
      id: nextNotebookId('page'),
      parentId,
      title: 'Market Logic & Structure Whiteboard',
      icon: '🎨',
      coverAccent: PAGE_COVER_ACCENTS[4],
      tags: ['Whiteboard', 'Logic'],
      favorite: false,
      createdAt: now,
      updatedAt: now,
      blocks: [
        createBlock('callout', {
          calloutTone: 'info',
          calloutIcon: '✏️',
          content: 'Sketch schematic market models with Ideal Candles, FVG zones, arrows, and step badges — or drop multiple real chart candle clips directly onto the board for side-by-side comparison.',
        }),
        createBlock('whiteboard', {
          whiteboard: {
            title: 'Strategy Logic Canvas',
            height: 540,
            showGrid: true,
            shapes: [],
            candleCards: [],
          },
        }),
        createBlock('heading3', { content: 'Logic Notes' }),
        createBlock('paragraph', { content: 'Type / to add checklists, tables, or another candle board below...' }),
      ],
    };
  }

  if (templateId === 'weekly_review') {
    return {
      id: nextNotebookId('page'),
      parentId,
      title: 'Weekly Performance & Psychology Review',
      icon: '🧠',
      coverAccent: PAGE_COVER_ACCENTS[3],
      tags: ['Weekly', 'Psychology'],
      favorite: false,
      createdAt: now,
      updatedAt: now,
      blocks: [
        createBlock('table', {
          table: {
            headers: ['Metric', 'This Week', 'Target', 'Status'],
            rows: [
              ['Total Trades', '0', '5 – 12', 'On Track'],
              ['Win Rate', '—', '>= 45%', '—'],
              ['Net R-Multiple', '0.0R', '+4.0R', '—'],
              ['Rule Adherence', '100%', '>= 95%', 'Strong'],
            ],
          },
        }),
        createBlock('heading2', { content: 'Key Mistakes & Fixes' }),
        createBlock('toggle', {
          content: 'Mistake #1 — Entering before displacement candle closes',
          collapsed: false,
          toggleBody: 'Fix: Keep candle countdown timer visible and never place market orders mid-candle.',
        }),
        createBlock('heading2', { content: 'Next Week Action Plan' }),
        createBlock('todo', { content: 'Review A+ Playbook 15 minutes before NY Open', checked: false }),
        createBlock('todo', { content: 'Capture every winning & losing setup as a real candle board', checked: false }),
      ],
    };
  }

  return {
    id: nextNotebookId('page'),
    parentId,
    title: 'Untitled Page',
    icon: '📄',
    coverAccent: PAGE_COVER_ACCENTS[0],
    tags: [],
    favorite: false,
    createdAt: now,
    updatedAt: now,
    blocks: [createBlock('paragraph', { content: '' })],
  };
}

export function createInitialNotebookPages(): NotebookPage[] {
  const playbook = createPageFromTemplate('setup_playbook');
  playbook.favorite = true;
  const whiteboard = createPageFromTemplate('logic_whiteboard', playbook.id);
  return [playbook, whiteboard];
}

function roundPrice(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Number(v.toFixed(6));
}

export function sanitizeCandlesForClip(raw: Candle[]): Candle[] {
  if (!Array.isArray(raw)) return [];
  const valid: Candle[] = [];
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (
      !c ||
      !Number.isFinite(c.time) ||
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close)
    ) {
      continue;
    }
    const o = roundPrice(c.open);
    const cl = roundPrice(c.close);
    const h = roundPrice(Math.max(c.high, o, cl));
    const l = roundPrice(Math.min(c.low, o, cl));
    valid.push({
      time: Math.trunc(c.time),
      open: o,
      high: h,
      low: l,
      close: cl,
      volume: Number.isFinite(c.volume) ? Math.max(0, Math.round(c.volume * 100) / 100) : 0,
    });
  }
  valid.sort((a, b) => a.time - b.time);
  // Keep at most MAX_CAPTURED_CANDLES (most recent bars if oversized)
  return valid.length > MAX_CAPTURED_CANDLES
    ? valid.slice(valid.length - MAX_CAPTURED_CANDLES)
    : valid;
}

export function sanitizeCapturedClip(clip: CapturedCandleClip | null | undefined): CapturedCandleClip | null {
  if (!clip || typeof clip !== 'object') return null;
  const candles = sanitizeCandlesForClip(clip.candles);
  if (candles.length === 0) return null;
  const maxIdx = candles.length - 1;
  const trimStart = Math.max(0, Math.min(maxIdx, Math.trunc(clip.trimStart ?? 0)));
  const trimEnd = Math.max(trimStart, Math.min(maxIdx, Math.trunc(clip.trimEnd ?? maxIdx)));
  const replayIndex =
    clip.replayIndex != null && Number.isFinite(clip.replayIndex)
      ? Math.max(trimStart, Math.min(trimEnd, Math.trunc(clip.replayIndex)))
      : null;

  return {
    ...clip,
    id: typeof clip.id === 'string' && clip.id ? clip.id : nextNotebookId('clip'),
    candles,
    trimStart,
    trimEnd,
    replayIndex,
    upColor: typeof clip.upColor === 'string' && clip.upColor ? clip.upColor : '#089981',
    downColor: typeof clip.downColor === 'string' && clip.downColor ? clip.downColor : '#F23645',
    showGrid: clip.showGrid !== false,
    showPriceAxis: clip.showPriceAxis !== false,
    showTimeAxis: clip.showTimeAxis !== false,
    spotlightCandles: Array.isArray(clip.spotlightCandles)
      ? clip.spotlightCandles
          .filter((s) => s && Number.isFinite(s.index) && s.index >= 0 && s.index <= maxIdx)
          .slice(0, 24)
      : [],
    importedLines: Array.isArray(clip.importedLines) ? clip.importedLines.slice(0, 32) : undefined,
  };
}

function sanitizeBlock(raw: NotebookBlock): NotebookBlock {
  const out: NotebookBlock = {
    ...raw,
    id: typeof raw.id === 'string' && raw.id ? raw.id : nextNotebookId('blk'),
    content: typeof raw.content === 'string' ? raw.content : '',
  };
  if (out.candleBoard) {
    out.candleBoard = {
      ...out.candleBoard,
      title: typeof out.candleBoard.title === 'string' ? out.candleBoard.title : 'Chart Example',
      height: Math.max(240, Math.min(840, Number(out.candleBoard.height) || 400)),
      clip: sanitizeCapturedClip(out.candleBoard.clip),
      shapes: Array.isArray(out.candleBoard.shapes) ? out.candleBoard.shapes.slice(0, 300) : [],
    };
  }
  if (out.whiteboard) {
    out.whiteboard = {
      ...out.whiteboard,
      title: typeof out.whiteboard.title === 'string' ? out.whiteboard.title : 'Logic Whiteboard',
      height: Math.max(280, Math.min(960, Number(out.whiteboard.height) || 460)),
      showGrid: out.whiteboard.showGrid !== false,
      shapes: Array.isArray(out.whiteboard.shapes) ? out.whiteboard.shapes.slice(0, 400) : [],
      candleCards: Array.isArray(out.whiteboard.candleCards)
        ? out.whiteboard.candleCards
            .map((card) => {
              const cleanClip = sanitizeCapturedClip(card?.clip);
              if (!cleanClip) return null;
              return { ...card, clip: cleanClip };
            })
            .filter((c): c is NonNullable<typeof c> => c !== null)
            .slice(0, 8)
        : [],
    };
  }
  if (out.columns && Array.isArray(out.columns) && out.columns.length === 2) {
    out.columns = [
      (out.columns[0] || []).map(sanitizeBlock),
      (out.columns[1] || []).map(sanitizeBlock),
    ];
  }
  return out;
}

/**
 * Sanitizes notebook pages and enforces compact size bounds so localStorage and
 * Supabase JSONB profile sync stay fast and never overflow storage quotas.
 */
export function sanitizeNotebookPagesForSync(pages: unknown): NotebookPage[] {
  if (!Array.isArray(pages)) return [];
  const cleaned: NotebookPage[] = [];
  const seenIds = new Set<string>();

  for (const item of pages) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Partial<NotebookPage>;
    const id = typeof p.id === 'string' && p.id.trim() ? p.id.trim() : nextNotebookId('page');
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const blocks = Array.isArray(p.blocks) ? p.blocks.map((b) => sanitizeBlock(b as NotebookBlock)) : [];
    cleaned.push({
      id,
      parentId: typeof p.parentId === 'string' && p.parentId.trim() ? p.parentId.trim() : null,
      title: typeof p.title === 'string' ? p.title.slice(0, 140) : 'Untitled Page',
      icon: typeof p.icon === 'string' && p.icon.trim() ? p.icon.slice(0, 8) : '📄',
      coverAccent:
        typeof p.coverAccent === 'string' && p.coverAccent ? p.coverAccent : PAGE_COVER_ACCENTS[0],
      tags: Array.isArray(p.tags)
        ? p.tags
            .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
            .map((t) => t.trim().slice(0, 28))
            .slice(0, 8)
        : [],
      favorite: Boolean(p.favorite),
      createdAt: Number.isFinite(p.createdAt) ? Number(p.createdAt) : Date.now(),
      updatedAt: Number.isFinite(p.updatedAt) ? Number(p.updatedAt) : Date.now(),
      blocks: blocks.length > 0 ? blocks : [createBlock('paragraph')],
    });
    if (cleaned.length >= MAX_NOTEBOOK_PAGES_SYNC) break;
  }

  // Repair orphan parentIds
  for (const p of cleaned) {
    if (p.parentId && (!seenIds.has(p.parentId) || p.parentId === p.id)) {
      p.parentId = null;
    }
  }

  // Enforce JSON payload cap for safe cloud/local profile sync
  try {
    let serialized = JSON.stringify(cleaned);
    if (serialized.length > MAX_NOTEBOOK_SYNC_CHARS) {
      const sortedByRecency = [...cleaned].sort((a, b) => b.updatedAt - a.updatedAt);
      const bounded: NotebookPage[] = [];
      let used = 2;
      for (const page of sortedByRecency) {
        const chunkLen = JSON.stringify(page).length + 1;
        if (used + chunkLen > MAX_NOTEBOOK_SYNC_CHARS && bounded.length > 0) break;
        bounded.push(page);
        used += chunkLen;
      }
      return bounded;
    }
    void serialized;
  } catch {
    // Ignore stringify check errors
  }

  return cleaned;
}

export function stripInlineHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(div|p|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

export function extractPageSearchText(page: NotebookPage): string {
  const parts: string[] = [page.title, ...page.tags];
  const visit = (blocks: NotebookBlock[]) => {
    for (const b of blocks) {
      if (b.content) parts.push(stripInlineHtml(b.content));
      if (b.toggleBody) parts.push(b.toggleBody);
      if (b.table) {
        parts.push(...b.table.headers);
        for (const r of b.table.rows) parts.push(...r);
      }
      if (b.candleBoard) {
        parts.push(b.candleBoard.title);
        if (b.candleBoard.caption) parts.push(b.candleBoard.caption);
        if (b.candleBoard.clip) {
          parts.push(b.candleBoard.clip.symbol, b.candleBoard.clip.timeframe);
          for (const sp of b.candleBoard.clip.spotlightCandles) parts.push(sp.label);
        }
        for (const sh of b.candleBoard.shapes) if (sh.text) parts.push(sh.text);
      }
      if (b.whiteboard) {
        parts.push(b.whiteboard.title);
        for (const sh of b.whiteboard.shapes) if (sh.text) parts.push(sh.text);
      }
      if (b.tradeEmbed) {
        parts.push(b.tradeEmbed.symbol, b.tradeEmbed.tag ?? '', b.tradeEmbed.note ?? '');
      }
      if (b.columns) {
        visit(b.columns[0]);
        visit(b.columns[1]);
      }
    }
  };
  visit(page.blocks);
  return parts.join(' ').toLowerCase();
}

export function exportPageToMarkdown(page: NotebookPage): string {
  const lines: string[] = [];
  lines.push(`# ${page.icon} ${page.title}`);
  if (page.tags.length > 0) {
    lines.push(`> Tags: ${page.tags.map((t) => `\`${t}\``).join(' ')}`);
  }
  lines.push('');

  const renderBlocks = (blocks: NotebookBlock[], indent = '') => {
    let numIdx = 0;
    for (const b of blocks) {
      if (b.type !== 'numbered_list') numIdx = 0;
      const text = stripInlineHtml(b.content);
      switch (b.type) {
        case 'heading1':
          lines.push(`${indent}# ${text}`, '');
          break;
        case 'heading2':
          lines.push(`${indent}## ${text}`, '');
          break;
        case 'heading3':
          lines.push(`${indent}### ${text}`, '');
          break;
        case 'paragraph':
          lines.push(`${indent}${text}`, '');
          break;
        case 'bullet_list':
          lines.push(`${indent}- ${text}`);
          break;
        case 'numbered_list':
          numIdx += 1;
          lines.push(`${indent}${numIdx}. ${text}`);
          break;
        case 'todo':
          lines.push(`${indent}- [${b.checked ? 'x' : ' '}] ${text}`);
          break;
        case 'quote':
          lines.push(`${indent}> ${text}`, '');
          break;
        case 'callout':
          lines.push(`${indent}> ${b.calloutIcon || '💡'} **${(b.calloutTone || 'info').toUpperCase()}**: ${text}`, '');
          break;
        case 'toggle':
          lines.push(`${indent}<details><summary>${text || 'Toggle'}</summary>`, '');
          if (b.toggleBody) lines.push(`${indent}${b.toggleBody}`, '');
          lines.push(`${indent}</details>`, '');
          break;
        case 'code':
          lines.push(`${indent}\`\`\`${b.codeLanguage || ''}`, b.content, `${indent}\`\`\``, '');
          break;
        case 'divider':
          lines.push(`${indent}---`, '');
          break;
        case 'table':
          if (b.table && b.table.headers.length > 0) {
            lines.push(`${indent}| ${b.table.headers.join(' | ')} |`);
            lines.push(`${indent}| ${b.table.headers.map(() => '---').join(' | ')} |`);
            for (const row of b.table.rows) {
              lines.push(`${indent}| ${b.table.headers.map((_, ci) => row[ci] ?? '').join(' | ')} |`);
            }
            lines.push('');
          }
          break;
        case 'columns':
          if (b.columns) {
            renderBlocks(b.columns[0], indent);
            renderBlocks(b.columns[1], indent);
          }
          break;
        case 'candle_board':
          if (b.candleBoard) {
            const clip = b.candleBoard.clip;
            lines.push(`${indent}### 📈 ${b.candleBoard.title}`);
            if (clip && clip.candles.length > 0) {
              const slice = clip.candles.slice(clip.trimStart, clip.trimEnd + 1);
              const first = slice[0];
              const last = slice[slice.length - 1];
              const hi = Math.max(...slice.map((c) => c.high));
              const lo = Math.min(...slice.map((c) => c.low));
              const fromIso = new Date(first.time * 1000).toISOString().slice(0, 16).replace('T', ' ');
              const toIso = new Date(last.time * 1000).toISOString().slice(0, 16).replace('T', ' ');
              lines.push(
                `${indent}- **Instrument:** ${clip.symbol} (${clip.timeframe}) · **Bars:** ${slice.length} · **Window:** ${fromIso} → ${toIso} UTC`
              );
              lines.push(`${indent}- **Range:** High \`${hi}\` / Low \`${lo}\` · Open \`${first.open}\` → Close \`${last.close}\``);
              if (clip.spotlightCandles.length > 0) {
                lines.push(`${indent}- **Key Candles:** ${clip.spotlightCandles.map((s) => `#${s.index + 1} ${s.label}`).join(' · ')}`);
              }
              const textNotes = b.candleBoard.shapes.filter((s) => s.text).map((s) => s.text!);
              if (textNotes.length > 0) {
                lines.push(`${indent}- **Canvas Annotations:** ${textNotes.join(' · ')}`);
              }
            }
            if (b.candleBoard.caption) lines.push(`${indent}_${b.candleBoard.caption}_`);
            lines.push('');
          }
          break;
        case 'whiteboard':
          if (b.whiteboard) {
            lines.push(`${indent}### 🎨 ${b.whiteboard.title}`);
            lines.push(
              `${indent}- ${b.whiteboard.shapes.length} drawn elements · ${b.whiteboard.candleCards.length} embedded real candle clips`
            );
            lines.push('');
          }
          break;
        case 'trade_embed':
          if (b.tradeEmbed) {
            const t = b.tradeEmbed;
            lines.push(
              `${indent}> **Trade:** ${t.side.toUpperCase()} ${t.symbol} · Entry \`${t.entryPrice}\` → Exit \`${t.exitPrice}\` · PnL \`${t.pnlUsd >= 0 ? '+' : ''}$${t.pnlUsd.toFixed(2)}\`${t.rMultiple != null ? ` (${t.rMultiple >= 0 ? '+' : ''}${t.rMultiple.toFixed(2)}R)` : ''}`,
              ''
            );
          }
          break;
      }
    }
  };

  renderBlocks(page.blocks);
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
