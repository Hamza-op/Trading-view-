import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import type {
  CapturedCandleClip,
  NotebookBlock,
  NotebookBlockType,
  NotebookPage,
  NotebookTemplateId,
} from './notebookTypes';
import type { Candle } from './types';

export const MAX_CAPTURED_CANDLES = 1000;
export const MAX_NOTEBOOK_PAGES_SYNC = 1000;
export const MAX_NOTEBOOK_SYNC_CHARS = 25_000_000; // ~25 MB raw (~3 MB gzipped for cloud sync)
export const NOTEBOOK_COMPRESS_THRESHOLD_CHARS = 96_000;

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
      headers: ['Column 1', 'Column 2', 'Column 3'],
      rows: [
        ['', '', ''],
        ['', '', ''],
      ],
    };
  } else if (type === 'columns') {
    base.columns = [
      [createBlock('paragraph', { content: '' })],
      [createBlock('paragraph', { content: '' })],
    ];
  } else if (type === 'candle_board') {
    base.candleBoard = {
      title: '',
      caption: '',
      height: 400,
      clip: null,
      shapes: [],
    };
  } else if (type === 'whiteboard') {
    base.whiteboard = {
      title: '',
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
      title: 'Setup Playbook',
      icon: '🎯',
      coverAccent: PAGE_COVER_ACCENTS[0],
      tags: ['Playbook', 'MSNR'],
      favorite: false,
      createdAt: now,
      updatedAt: now,
      blocks: [
        createBlock('callout', {
          calloutTone: 'info',
          calloutIcon: '🎯',
          content: 'HTF Narrative: Mark 4H key level → refine on 1H / 15m → execute on clean confirmation.',
        }),
        createBlock('heading2', { content: 'Pre-Trade Checklist' }),
        createBlock('todo', { content: '4H fresh MSNR key level marked' }),
        createBlock('todo', { content: '1H / 15m refinement aligned near HTF level' }),
        createBlock('todo', { content: 'Clear room to opposing target (≥ 1:2 R:R)' }),
        createBlock('heading2', { content: 'Chart Example' }),
        createBlock('candle_board', {
          candleBoard: { title: 'Setup Example', caption: '', height: 400, clip: null, shapes: [] },
        }),
        createBlock('paragraph', { content: '' }),
      ],
    };
  }
  if (templateId === 'trade_case_study') {
    return {
      id: nextNotebookId('page'),
      parentId,
      title: 'Trade Case Study',
      icon: '📊',
      coverAccent: PAGE_COVER_ACCENTS[1],
      tags: ['Review', 'Journal'],
      favorite: false,
      createdAt: now,
      updatedAt: now,
      blocks: [
        createBlock('trade_embed'),
        createBlock('table', {
          table: {
            headers: ['Timeframe', 'Key Level', 'Notes'],
            rows: [
              ['4H (HTF)', '', ''],
              ['1H (MTF)', '', ''],
              ['15m / 5m (LTF)', '', ''],
            ],
          },
        }),
        createBlock('candle_board', {
          candleBoard: { title: 'Execution Snapshot', caption: '', height: 400, clip: null, shapes: [] },
        }),
        createBlock('heading3', { content: 'Key Lesson' }),
        createBlock('paragraph', { content: '' }),
      ],
    };
  }
  if (templateId === 'logic_whiteboard') {
    return {
      id: nextNotebookId('page'),
      parentId,
      title: 'Market Logic Whiteboard',
      icon: '🎨',
      coverAccent: PAGE_COVER_ACCENTS[4],
      tags: ['Whiteboard'],
      favorite: false,
      createdAt: now,
      updatedAt: now,
      blocks: [
        createBlock('whiteboard', {
          whiteboard: { title: 'Structure & Refinement Model', height: 520, showGrid: true, shapes: [], candleCards: [] },
        }),
        createBlock('paragraph', { content: '' }),
      ],
    };
  }
  if (templateId === 'weekly_review') {
    return {
      id: nextNotebookId('page'),
      parentId,
      title: 'Weekly Review',
      icon: '🧠',
      coverAccent: PAGE_COVER_ACCENTS[3],
      tags: ['Weekly', 'Psychology'],
      favorite: false,
      createdAt: now,
      updatedAt: now,
      blocks: [
        createBlock('table', {
          table: {
            headers: ['Metric', 'Target', 'Actual'],
            rows: [
              ['Trades Taken', '', ''],
              ['Rule Adherence %', '100%', ''],
              ['Net R-Multiple', '', ''],
            ],
          },
        }),
        createBlock('heading2', { content: 'What Worked Well' }),
        createBlock('bullet_list', { content: '' }),
        createBlock('heading2', { content: 'Focus for Next Week' }),
        createBlock('todo', { content: '' }),
      ],
    };
  }
  return {
    id: nextNotebookId('page'),
    parentId,
    title: '',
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
  return [createPageFromTemplate('blank')];
}

/**
 * Removes legacy auto-seeded example pages only if they are still untouched
 * (no captured chart clips, no drawings, and matching original demo copy).
 */
export function isUntouchedLegacyExamplePage(page: NotebookPage): boolean {
  const hasAnyUserCanvasData = page.blocks.some(
    (b) =>
      Boolean(b.candleBoard?.clip) ||
      (b.candleBoard?.shapes?.length ?? 0) > 0 ||
      (b.whiteboard?.shapes?.length ?? 0) > 0 ||
      (b.whiteboard?.candleCards?.length ?? 0) > 0
  );
  if (hasAnyUserCanvasData) return false;

  if (
    page.title === 'A+ Liquidity Sweep Setup Playbook' &&
    page.blocks.some((b) =>
      b.content.includes('Core Thesis: Wait for external liquidity sweep into an HTF POI')
    )
  ) {
    return true;
  }

  if (
    page.title === 'Market Logic & Structure Whiteboard' &&
    page.blocks.some((b) =>
      b.content.includes('Sketch schematic market models with Ideal Candles')
    )
  ) {
    return true;
  }

  return false;
}

export function stripUntouchedLegacyExamplePages(pages: NotebookPage[]): NotebookPage[] {
  const cleaned = pages.filter((p) => !isUntouchedLegacyExamplePage(p));
  return cleaned.length > 0 ? cleaned : createInitialNotebookPages();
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
          .slice(0, 64)
      : [],
    importedLines: Array.isArray(clip.importedLines) ? clip.importedLines.slice(0, 128) : undefined,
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
      height: Math.max(240, Math.min(960, Number(out.candleBoard.height) || 400)),
      clip: sanitizeCapturedClip(out.candleBoard.clip),
      shapes: Array.isArray(out.candleBoard.shapes) ? out.candleBoard.shapes.slice(0, 2000) : [],
    };
  }
  if (out.whiteboard) {
    out.whiteboard = {
      ...out.whiteboard,
      title: typeof out.whiteboard.title === 'string' ? out.whiteboard.title : 'Logic Whiteboard',
      height: Math.max(280, Math.min(1200, Number(out.whiteboard.height) || 460)),
      showGrid: out.whiteboard.showGrid !== false,
      shapes: Array.isArray(out.whiteboard.shapes) ? out.whiteboard.shapes.slice(0, 2500) : [],
      candleCards: Array.isArray(out.whiteboard.candleCards)
        ? out.whiteboard.candleCards
            .map((card) => {
              const cleanClip = sanitizeCapturedClip(card?.clip);
              if (!cleanClip) return null;
              return { ...card, clip: cleanClip };
            })
            .filter((c): c is NonNullable<typeof c> => c !== null)
            .slice(0, 32)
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
 * Sanitizes notebook pages with extended limits (up to 1,000 pages / 25 MB raw)
 * so heavy journaling, candle clips, and whiteboards are never blocked or silently lost.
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
      title: typeof p.title === 'string' ? p.title.slice(0, 240) : 'Untitled Page',
      icon: typeof p.icon === 'string' && p.icon.trim() ? p.icon.slice(0, 8) : '📄',
      coverAccent:
        typeof p.coverAccent === 'string' && p.coverAccent ? p.coverAccent : PAGE_COVER_ACCENTS[0],
      tags: Array.isArray(p.tags)
        ? p.tags
            .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
            .map((t) => t.trim().slice(0, 40))
            .slice(0, 20)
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

  // Only enforce the generous 25 MB raw guardrail (~3 MB compressed) if truly exceeded
  try {
    const serialized = JSON.stringify(cleaned);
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
  } catch {
    // Ignore stringify check errors
  }

  return cleaned;
}

function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
    binary += String.fromCharCode.apply(null, Array.from(slice));
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

const NB_GZ_PREFIX = 'nbgz1:';

/**
 * Losslessly gzip-compresses NotebookPage[] into a compact base64 string (~75-88% smaller)
 * so large multi-megabyte notebooks sync seamlessly to Supabase JSONB & Express servers.
 */
export function compressNotebookPages(pages: NotebookPage[]): string {
  const json = JSON.stringify(pages);
  const compressed = gzipSync(strToU8(json), { level: 6 });
  return `${NB_GZ_PREFIX}${uint8ToBase64(compressed)}`;
}

/**
 * Losslessly decompresses a compressed notebook payload produced by `compressNotebookPages`.
 */
export function decompressNotebookPages(encoded: unknown): NotebookPage[] | null {
  if (typeof encoded !== 'string' || !encoded.startsWith(NB_GZ_PREFIX)) return null;
  try {
    const bytes = base64ToUint8(encoded.slice(NB_GZ_PREFIX.length));
    const json = strFromU8(gunzipSync(bytes));
    const parsed = JSON.parse(json) as unknown;
    return Array.isArray(parsed) ? sanitizeNotebookPagesForSync(parsed) : null;
  } catch {
    return null;
  }
}

export function estimateNotebookBytes(pages: NotebookPage[]): number {
  try {
    return JSON.stringify(pages).length;
  } catch {
    return 0;
  }
}

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10_240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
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
