import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Crosshair,
  ExternalLink,
  Layers,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Target,
  Zap,
} from 'lucide-react';
import { useTradingStore } from '../store/useTradingStore';

interface CandleSpec {
  x: number;
  o: number;
  h: number;
  l: number;
  c: number;
}

const SvgCandles: React.FC<{ candles: CandleSpec[]; w?: number }> = ({ candles, w = 10 }) => (
  <>
    {candles.map((bar, idx) => {
      const bull = bar.c < bar.o; // SVG y grows downward: smaller y = higher price
      const fill = bull ? '#F8FAFC' : '#F97316';
      const stroke = bull ? '#E2E8F0' : '#FB923C';
      const top = Math.min(bar.o, bar.c);
      const height = Math.max(2, Math.abs(bar.o - bar.c));
      return (
        <g key={idx}>
          <line x1={bar.x} y1={bar.h} x2={bar.x} y2={bar.l} stroke={stroke} strokeWidth={1.3} />
          <rect
            x={bar.x - w / 2}
            y={top}
            width={w}
            height={height}
            rx={1.2}
            fill={fill}
            stroke={stroke}
            strokeWidth={0.6}
          />
        </g>
      );
    })}
  </>
);

const LevelDiagramR: React.FC = () => (
  <svg viewBox="0 0 240 108" className="w-full h-[104px] rounded-lg bg-[#0B0E14] border border-white/[0.06]">
    {/* Shaded POI area: body close (34) to wick extreme (18) */}
    <rect x="76" y="18" width="154" height="16" fill="rgba(242,54,69,0.14)" />
    <line x1="76" y1="18" x2="230" y2="18" stroke="#F23645" strokeOpacity="0.45" strokeWidth="1" strokeDasharray="3 3" />
    <line x1="76" y1="34" x2="230" y2="34" stroke="#F23645" strokeWidth="1.6" />
    <SvgCandles
      candles={[
        { x: 30, o: 84, h: 66, l: 88, c: 68 },
        { x: 52, o: 68, h: 48, l: 72, c: 50 },
        { x: 76, o: 50, h: 18, l: 54, c: 34 }, // A-peak body close = 34, wick = 18
        { x: 98, o: 34, h: 28, l: 62, c: 58 },
        { x: 120, o: 58, h: 54, l: 80, c: 76 },
        { x: 146, o: 76, h: 52, l: 78, c: 54 },
        { x: 170, o: 54, h: 31, l: 58, c: 46 }, // First tap reaction
        { x: 192, o: 46, h: 44, l: 78, c: 74 },
      ]}
    />
    {/* Line chart A overlay */}
    <polyline points="30,68 52,50 76,34 98,58 120,76" fill="none" stroke="#38BDF8" strokeWidth="1.2" strokeDasharray="2 2" strokeOpacity="0.7" />
    <text x="226" y="30" textAnchor="end" fill="#F23645" fontSize="8.5" fontWeight="700">4H POI R (Body Close)</text>
    <text x="226" y="14" textAnchor="end" fill="#F87171" fontSize="7.5" opacity="0.8">Wick Invalidation</text>
  </svg>
);

const LevelDiagramS: React.FC = () => (
  <svg viewBox="0 0 240 108" className="w-full h-[104px] rounded-lg bg-[#0B0E14] border border-white/[0.06]">
    <rect x="76" y="74" width="154" height="16" fill="rgba(8,153,129,0.15)" />
    <line x1="76" y1="90" x2="230" y2="90" stroke="#089981" strokeOpacity="0.45" strokeWidth="1" strokeDasharray="3 3" />
    <line x1="76" y1="74" x2="230" y2="74" stroke="#089981" strokeWidth="1.6" />
    <SvgCandles
      candles={[
        { x: 30, o: 24, h: 20, l: 42, c: 40 },
        { x: 52, o: 40, h: 36, l: 62, c: 58 },
        { x: 76, o: 58, h: 54, l: 90, c: 74 }, // V-valley body close = 74, wick = 90
        { x: 98, o: 74, h: 46, l: 78, c: 48 },
        { x: 120, o: 48, h: 28, l: 52, c: 32 },
        { x: 146, o: 32, h: 30, l: 58, c: 54 },
        { x: 170, o: 54, h: 50, l: 77, c: 60 }, // First tap bounce
        { x: 192, o: 60, h: 28, l: 62, c: 32 },
      ]}
    />
    <polyline points="30,40 52,58 76,74 98,48 120,32" fill="none" stroke="#38BDF8" strokeWidth="1.2" strokeDasharray="2 2" strokeOpacity="0.7" />
    <text x="226" y="70" textAnchor="end" fill="#34D399" fontSize="8.5" fontWeight="700">4H POI S (Body Close)</text>
    <text x="226" y="101" textAnchor="end" fill="#34D399" fontSize="7.5" opacity="0.8">Wick Invalidation</text>
  </svg>
);

const LevelDiagramFlip: React.FC = () => (
  <svg viewBox="0 0 240 108" className="w-full h-[104px] rounded-lg bg-[#0B0E14] border border-white/[0.06]">
    <line x1="48" y1="54" x2="230" y2="54" stroke="#29B6F6" strokeWidth="1.5" strokeDasharray="5 3" />
    <SvgCandles
      candles={[
        { x: 26, o: 84, h: 66, l: 88, c: 68 },
        { x: 48, o: 68, h: 46, l: 72, c: 54 }, // Original R
        { x: 70, o: 54, h: 52, l: 76, c: 72 },
        { x: 94, o: 72, h: 30, l: 74, c: 34 }, // Body close strictly ABOVE 54 -> Flip!
        { x: 118, o: 34, h: 20, l: 38, c: 24 },
        { x: 142, o: 24, h: 22, l: 44, c: 40 },
        { x: 166, o: 40, h: 38, l: 57, c: 44 }, // Fresh RBS retest
        { x: 190, o: 44, h: 16, l: 46, c: 20 },
      ]}
    />
    <text x="48" y="42" textAnchor="middle" fill="#F87171" fontSize="8" fontWeight="700">R</text>
    <text x="94" y="25" textAnchor="middle" fill="#38BDF8" fontSize="7.5" fontWeight="700">Body Break</text>
    <text x="226" y="65" textAnchor="end" fill="#29B6F6" fontSize="8.5" fontWeight="700">Fresh RBS (Flipped)</text>
  </svg>
);

const LevelDiagramGap: React.FC = () => (
  <svg viewBox="0 0 240 108" className="w-full h-[104px] rounded-lg bg-[#0B0E14] border border-white/[0.06]">
    <rect x="64" y="48" width="166" height="16" fill="rgba(255,152,0,0.14)" />
    <line x1="64" y1="64" x2="230" y2="64" stroke="#FF9800" strokeWidth="1.6" />
    <SvgCandles
      candles={[
        { x: 36, o: 88, h: 72, l: 92, c: 76 },
        { x: 64, o: 76, h: 62, l: 80, c: 64 }, // Prev close = 64
        { x: 92, o: 48, h: 24, l: 50, c: 28 }, // True gap up (open 48 > prev close 64)
        { x: 118, o: 28, h: 18, l: 34, c: 22 },
        { x: 144, o: 22, h: 20, l: 46, c: 42 },
        { x: 170, o: 42, h: 40, l: 65, c: 46 }, // Fills gap & reacts at exact prev close
        { x: 196, o: 46, h: 18, l: 48, c: 22 },
      ]}
    />
    <text x="226" y="75" textAnchor="end" fill="#FF9800" fontSize="8.5" fontWeight="700">GAP Line (Prev Close)</text>
  </svg>
);

const LevelDiagramOcl: React.FC = () => (
  <svg viewBox="0 0 240 108" className="w-full h-[104px] rounded-lg bg-[#0B0E14] border border-white/[0.06]">
    <line x1="88" y1="58" x2="230" y2="58" stroke="#AB47BC" strokeWidth="1.6" />
    <line x1="88" y1="52" x2="88" y2="64" stroke="#AB47BC" strokeWidth="1.6" />
    <SvgCandles
      candles={[
        { x: 36, o: 86, h: 78, l: 92, c: 82 },
        { x: 64, o: 82, h: 56, l: 84, c: 58 }, // Momentum candle 1 close = 58
        { x: 88, o: 58, h: 22, l: 60, c: 26 }, // Momentum candle 2 continues > 1 ATR
        { x: 114, o: 26, h: 20, l: 38, c: 34 },
        { x: 140, o: 34, h: 32, l: 50, c: 46 },
        { x: 166, o: 46, h: 44, l: 59, c: 48 }, // Exact OCL tap
        { x: 192, o: 48, h: 20, l: 50, c: 24 },
      ]}
    />
    <text x="226" y="70" textAnchor="end" fill="#C084FC" fontSize="8.5" fontWeight="700">OCL (C1 Close / C2 Open)</text>
  </svg>
);

const LevelDiagramQm: React.FC = () => (
  <svg viewBox="0 0 240 108" className="w-full h-[104px] rounded-lg bg-[#0B0E14] border border-white/[0.06]">
    <line x1="50" y1="38" x2="230" y2="38" stroke="#FBC02D" strokeWidth="1.6" />
    <circle cx="50" cy="38" r="3" fill="#FBC02D" />
    <line x1="78" y1="68" x2="152" y2="68" stroke="#94A3B8" strokeOpacity="0.45" strokeWidth="1" strokeDasharray="2 2" />
    <SvgCandles
      candles={[
        { x: 28, o: 76, h: 54, l: 80, c: 56 },
        { x: 50, o: 56, h: 32, l: 60, c: 38 }, // Left Shoulder (H1)
        { x: 78, o: 38, h: 36, l: 68, c: 64 }, // Neck Low (L1)
        { x: 104, o: 64, h: 14, l: 66, c: 22 }, // Head (H2 sweeps H1)
        { x: 130, o: 22, h: 20, l: 84, c: 80 }, // Structural Break below L1!
        { x: 158, o: 80, h: 54, l: 82, c: 56 },
        { x: 184, o: 56, h: 37, l: 60, c: 50 }, // Retest at Left Shoulder (QM)
        { x: 208, o: 50, h: 48, l: 88, c: 84 },
      ]}
    />
    <text x="50" y="27" textAnchor="middle" fill="#FBC02D" fontSize="7.5" fontWeight="700">LS</text>
    <text x="104" y="11" textAnchor="middle" fill="#F87171" fontSize="7.5" fontWeight="700">Head</text>
    <text x="226" y="34" textAnchor="end" fill="#FBC02D" fontSize="8.5" fontWeight="700">QM Level</text>
  </svg>
);

const LevelDiagramStrongOb: React.FC = () => (
  <svg viewBox="0 0 240 108" className="w-full h-[104px] rounded-lg bg-[#0B0E14] border border-white/[0.06]">
    <rect x="86" y="64" width="144" height="14" fill="rgba(41,98,255,0.16)" />
    <line x1="86" y1="64" x2="230" y2="64" stroke="#2962FF" strokeWidth="1.6" />
    <line x1="24" y1="78" x2="90" y2="78" stroke="#94A3B8" strokeOpacity="0.45" strokeWidth="1" strokeDasharray="2 2" />
    <SvgCandles
      candles={[
        { x: 34, o: 54, h: 48, l: 78, c: 70 },
        { x: 60, o: 70, h: 58, l: 76, c: 64 },
        { x: 86, o: 64, h: 62, l: 92, c: 78 }, // Sweeps prior lows!
        { x: 112, o: 78, h: 28, l: 80, c: 32 }, // Strong Engulfing displacement
        { x: 140, o: 32, h: 24, l: 48, c: 44 },
        { x: 168, o: 44, h: 42, l: 66, c: 50 }, // Tap into Strong OB top
        { x: 194, o: 50, h: 20, l: 52, c: 24 },
      ]}
    />
    <text x="86" y="102" textAnchor="middle" fill="#38BDF8" fontSize="7.5" fontWeight="700">Sweep</text>
    <text x="226" y="60" textAnchor="end" fill="#60A5FA" fontSize="8.5" fontWeight="700">Strong OB</text>
  </svg>
);

const LevelDiagramFreshness: React.FC = () => (
  <svg viewBox="0 0 240 108" className="w-full h-[104px] rounded-lg bg-[#0B0E14] border border-white/[0.06]">
    {/* Fresh solid line */}
    <line x1="14" y1="26" x2="226" y2="26" stroke="#F23645" strokeWidth="1.7" />
    <text x="18" y="20" fill="#F23645" fontSize="8" fontWeight="700">FRESH (Solid) — Untouched</text>
    {/* MISS near approach */}
    <polyline points="24,52 44,32 64,48" fill="none" stroke="#FBBF24" strokeWidth="1.4" />
    <rect x="74" y="34" width="32" height="13" rx="3" fill="rgba(251,191,36,0.14)" stroke="rgba(251,191,36,0.5)" />
    <text x="90" y="43" textAnchor="middle" fill="#FBBF24" fontSize="7.5" fontWeight="700">MISS</text>
    <text x="114" y="43" fill="#94A3B8" fontSize="7.5">Reversed inches away</text>
    {/* Unfresh dashed */}
    <line x1="14" y1="70" x2="226" y2="70" stroke="#F23645" strokeOpacity="0.55" strokeWidth="1.3" strokeDasharray="3 4" />
    <text x="18" y="64" fill="#F87171" fontSize="8" opacity="0.8">UNFRESH U (Dashed) — Wick-tapped</text>
    {/* Broken */}
    <line x1="14" y1="94" x2="110" y2="94" stroke="#64748B" strokeWidth="1" strokeDasharray="2 3" />
    <text x="120" y="97" fill="#64748B" fontSize="7.8">Body break → Auto-removed / Flipped</text>
  </svg>
);

const TurtleSoupDiagramBear: React.FC = () => (
  <svg viewBox="0 0 320 144" className="w-full h-[140px] rounded-lg bg-[#0B0E14] border border-white/[0.06]">
    {/* HTF 4H POI shaded area */}
    <rect x="14" y="24" width="292" height="24" fill="rgba(242,54,69,0.13)" />
    <line x1="14" y1="24" x2="306" y2="24" stroke="#F23645" strokeOpacity="0.45" strokeWidth="1" strokeDasharray="3 3" />
    <line x1="14" y1="48" x2="306" y2="48" stroke="#F23645" strokeWidth="1.6" />
    <text x="302" y="44" textAnchor="end" fill="#F23645" fontSize="8.5" fontWeight="700">4H POI⚡ R · 3670.00</text>
    <text x="302" y="20" textAnchor="end" fill="#F87171" fontSize="7.5" opacity="0.8">4H Wick Invalidation · 3678.00</text>

    {/* LTF Sweep + Reclaim + MSS */}
    <SvgCandles
      w={12}
      candles={[
        { x: 44, o: 112, h: 92, l: 116, c: 96 },
        { x: 74, o: 96, h: 74, l: 100, c: 76 },
        { x: 104, o: 76, h: 52, l: 80, c: 54 }, // Approach from below
        { x: 138, o: 54, h: 31, l: 64, c: 58 }, // SWEEP above 48 (into shaded zone) & RECLAIM close below 48!
        { x: 172, o: 58, h: 56, l: 96, c: 92 }, // MSS close strictly below sweep bar low (64)!
        { x: 204, o: 92, h: 66, l: 94, c: 70 }, // Pullback to 15m REF
        { x: 236, o: 70, h: 68, l: 122, c: 118 }, // Target drop
      ]}
    />

    {/* Sweep extreme dot + TS ✓ pill */}
    <circle cx="138" cy="31" r="3" fill="#F43F5E" />
    <line x1="138" y1="31" x2="138" y2="17" stroke="#F43F5E" strokeWidth="1" />
    <rect x="112" y="4" width="52" height="15" rx="4" fill="#0D1017" stroke="#F43F5E" strokeWidth="1.3" />
    <text x="138" y="14.5" textAnchor="middle" fill="#F43F5E" fontSize="8.5" fontWeight="700">TS ✓ 4H</text>

    {/* Micro-MSS dashed line */}
    <line x1="126" y1="64" x2="188" y2="64" stroke="#38BDF8" strokeWidth="1.1" strokeDasharray="3 2" />
    <text x="192" y="67" fill="#38BDF8" fontSize="8" fontWeight="700">LTF MSS Close</text>

    {/* SL anchor callout */}
    <text x="64" y="34" fill="#FDA4AF" fontSize="7.8" fontWeight="600">Exact SL Wick →</text>
  </svg>
);

const TurtleSoupDiagramBull: React.FC = () => (
  <svg viewBox="0 0 320 144" className="w-full h-[140px] rounded-lg bg-[#0B0E14] border border-white/[0.06]">
    {/* HTF 4H Support POI shaded area */}
    <rect x="14" y="96" width="292" height="24" fill="rgba(8,153,129,0.14)" />
    <line x1="14" y1="120" x2="306" y2="120" stroke="#089981" strokeOpacity="0.45" strokeWidth="1" strokeDasharray="3 3" />
    <line x1="14" y1="96" x2="306" y2="96" stroke="#089981" strokeWidth="1.6" />
    <text x="302" y="92" textAnchor="end" fill="#34D399" fontSize="8.5" fontWeight="700">4H POI⚡ S · 3578.13</text>
    <text x="302" y="131" textAnchor="end" fill="#34D399" fontSize="7.5" opacity="0.8">4H Wick Invalidation · 3568.13</text>

    {/* LTF Sweep + Reclaim + MSS */}
    <SvgCandles
      w={12}
      candles={[
        { x: 44, o: 28, h: 24, l: 50, c: 46 },
        { x: 74, o: 46, h: 42, l: 70, c: 68 },
        { x: 104, o: 68, h: 64, l: 92, c: 88 }, // Approach from above
        { x: 138, o: 88, h: 80, l: 113, c: 84 }, // SWEEP below 96 & RECLAIM close above 96!
        { x: 172, o: 84, h: 48, l: 86, c: 52 }, // MSS close strictly above sweep bar high (80)!
        { x: 204, o: 52, h: 50, l: 78, c: 72 }, // Pullback to 15m REF
        { x: 236, o: 72, h: 20, l: 74, c: 24 }, // Target rally
      ]}
    />

    <circle cx="138" cy="113" r="3" fill="#10B981" />
    <line x1="138" y1="113" x2="138" y2="124" stroke="#10B981" strokeWidth="1" />
    <rect x="112" y="124" width="52" height="15" rx="4" fill="#0D1017" stroke="#10B981" strokeWidth="1.3" />
    <text x="138" y="134.5" textAnchor="middle" fill="#10B981" fontSize="8.5" fontWeight="700">TS ✓ 4H</text>

    <line x1="126" y1="80" x2="188" y2="80" stroke="#38BDF8" strokeWidth="1.1" strokeDasharray="3 2" />
    <text x="192" y="76" fill="#38BDF8" fontSize="8" fontWeight="700">LTF MSS Close</text>
    <text x="64" y="114" fill="#6EE7B7" fontSize="7.8" fontWeight="600">Exact SL Wick →</text>
  </svg>
);

const CHECKLIST_ITEMS = [
  {
    id: 'htf-bias',
    title: '1. HTF Storyline & Direction Confirmed',
    detail: 'Check 1D / 4H / 1H bias in the MSNR TOP-DOWN HUD (BULL or BEAR) and note the latest HTF POI.',
  },
  {
    id: 'htf-poi',
    title: '2. Price Reached an Active HTF POI Area',
    detail: 'Wait for price to enter the shaded 4H / 1H POI zone (POI or active-tap POI⚡). Do not chase mid-range.',
  },
  {
    id: 'ref-15m',
    title: '3. Drop to 15m — Locate Exact 15m REF Level',
    detail: 'Confirm a diamond-anchored 15m REF level (R/S, RBS/SBR, OCL, GAP, QM, or Strong OB) inside the HTF POI.',
  },
  {
    id: 'ts-confirm',
    title: '4. Turtle Soup Confirmation Printed (TS / TS ✓)',
    detail: 'Wait for sweep + reclaim close (TS) or full micro-MSS shift (TS ✓). Use exact sweepExtreme wick as SL.',
  },
  {
    id: 'rr-target',
    title: '5. Clear Room to Next Opposing Fresh Target (≥ 1:2 R:R)',
    detail: 'Target the next untouched opposing level shown in the HUD (→ xxxx.xx) with zero obstructing fresh levels.',
  },
];

export const MsnrCheatSheetPage: React.FC = () => {
  const setWorkspaceView = useTradingStore((s) => s.setWorkspaceView);
  const indicators = useTradingStore((s) => s.indicators);
  const addIndicator = useTradingStore((s) => s.addIndicator);
  const showToast = useTradingStore((s) => s.showToast);

  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const checkedCount = Object.values(checked).filter(Boolean).length;
  const hasMsnr = indicators.some((i) => i.type === 'msnr_key_levels' && i.visible);

  const handleOpenOnChart = () => {
    if (!hasMsnr) {
      addIndicator('msnr_key_levels');
      showToast('MSNR Key Levels enabled on chart (HTF → 15m Focus)');
    }
    setWorkspaceView('chart');
  };

  const handleOpenNewTab = () => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.searchParams.set('tab', 'cheatsheet');
    window.open(url.toString(), '_blank', 'noopener,noreferrer');
  };

  const scrollTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div
      data-cheatsheet-page="true"
      className="flex-1 min-h-0 h-full overflow-y-auto bg-[#0B0D11] text-[#E2E8F0]"
    >
      <div className="max-w-[1140px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-8 pb-16">
        {/* Hero Banner */}
        <header className="relative overflow-hidden rounded-2xl border border-white/[0.09] bg-gradient-to-br from-[#121722] via-[#10141D] to-[#0D1117] p-5 sm:p-7">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
            <div className="space-y-2.5 max-w-2xl">
              <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-[#089981]/15 border border-[#089981]/35 text-[#34D399] text-[11px] font-semibold">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Exact-Cent (0.00¢ Drift) · Zero-Lookahead · Live &amp; Bar Replay</span>
              </div>
              <h1 className="text-xl sm:text-2xl lg:text-[28px] font-bold tracking-tight text-white">
                MSNR Top-Down Key Levels Cheat Sheet
              </h1>
              <p className="text-[13px] sm:text-[13.5px] text-[#94A3B8] leading-relaxed">
                Complete visual playbook for the <strong className="text-[#E2E8F0]">MSNR Key Levels</strong> indicator:
                mark <strong className="text-[#E2E8F0]">1 clean HTF swing on 4H / 1D</strong>, track{' '}
                <strong className="text-[#38BDF8]">1–2 swings on 1H</strong> alongside exact 4H key levels, and strictly
                refine on <strong className="text-[#34D399]">15m / 5m</strong> only when a level aligns near HTF (zero mid-range noise).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleOpenOnChart}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#2962FF] hover:bg-[#1E53E5] text-white text-[12.5px] font-semibold transition-colors shadow-[0_6px_20px_rgba(41,98,255,0.28)]"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{hasMsnr ? 'Back to Chart' : 'Enable MSNR & Open Chart'}</span>
              </button>
              <button
                type="button"
                onClick={handleOpenNewTab}
                title="Open this Cheat Sheet in a separate browser tab alongside your chart"
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-[#181C26] hover:bg-[#1F2533] border border-white/[0.1] text-[#CBD5E1] text-[12px] font-semibold transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Pop Out Tab</span>
              </button>
            </div>
          </div>

          {/* Section Quick-Jump Strip */}
          <div className="mt-5 pt-4 border-t border-white/[0.07] flex flex-wrap gap-1.5">
            {[
              ['sec-workflow', '1. 4H → 1H → LTF Refining'],
              ['sec-levels', '2. Body Key Levels'],
              ['sec-ts', '3. Optional Turtle Soup'],
              ['sec-decoder', '4. Tags & HUD Decoder'],
              ['sec-checklist', '5. Pre-Trade Checklist'],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => scrollTo(id)}
                className="px-2.5 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.07] text-[11.5px] font-medium text-[#CBD5E1] transition-colors"
              >
                {label}
              </button>
            ))}
          </div>
        </header>

        {/* SECTION 1: 4-STEP TOP-DOWN WORKFLOW */}
        <section id="sec-workflow" className="space-y-3.5 scroll-mt-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-[#38BDF8]" />
              <h2 className="text-[15px] sm:text-[16px] font-bold text-white">
                1. The 4-Step Top-Down Refining Workflow (4H → 1H → 15m / 5m)
              </h2>
            </div>
            <span className="text-[11px] font-semibold text-[#38BDF8] bg-[#38BDF8]/10 border border-[#38BDF8]/25 px-2.5 py-0.5 rounded-full">
              Default: Auto (Optimized)
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              {
                step: 'STEP 01',
                tf: '4H / 1D',
                title: 'Mark 1 Clean HTF Swing',
                accent: '#38BDF8',
                body: 'Higher timeframes stay ultra-clean: only 1 major Bearish Key Level (A-peak) & 1 Bullish Key Level (V-valley) with shaded body↔wick areas. Calibrated swing length (1D=2, 4H=3).',
                tag: '4H KEY R · 3670.78',
              },
              {
                step: 'STEP 02',
                tf: '1H',
                title: '1–2 Swings + 4H Anchor',
                accent: '#AB47BC',
                body: 'Drop to 1H. Your exact 4H Key Levels stay projected at 0.00¢ drift while 1H marks the latest 1–2 intraday swings. Any 1H level aligning near 4H lights up as refined.',
                tag: '1H REF R · 3669.20',
              },
              {
                step: 'STEP 03',
                tf: '30m / 15m',
                title: 'Refine Near HTF Only',
                accent: '#10B981',
                body: 'If a fresh 15m/30m key level sits inside or tightly near an HTF Key Level, we take it (◆ REF). If none exists nearby, zero mid-range noise is added — the HTF Key Level stays clearly marked.',
                tag: '15m REF SBR · 3668.50',
              },
              {
                step: 'STEP 04',
                tf: '5m / 1m',
                title: 'Execute With Zero Noise',
                accent: '#F7A600',
                body: 'Sub-15m charts carry your exact 4H/1H Key Levels + 15m refinements with zero micro-chart clutter. Enter cleanly at HTF/REF reactions and target the next opposing fresh level.',
                tag: '4H BEAR → 3578.13',
              },
            ].map((card) => (
              <div
                key={card.step}
                className="rounded-xl bg-[#12151D] border border-white/[0.08] p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span
                      className="text-[10px] font-bold tracking-wider uppercase px-2 py-0.5 rounded"
                      style={{ backgroundColor: `${card.accent}1A`, color: card.accent }}
                    >
                      {card.step}
                    </span>
                    <span className="text-[10.5px] font-mono font-semibold text-[#94A3B8]">
                      {card.tf}
                    </span>
                  </div>
                  <h3 className="text-[13.5px] font-bold text-white leading-snug">{card.title}</h3>
                  <p className="text-[12px] text-[#94A3B8] leading-relaxed">{card.body}</p>
                </div>
                <div className="pt-2.5 border-t border-white/[0.06] flex items-center justify-between">
                  <span className="text-[10.5px] font-mono font-semibold text-[#E2E8F0]">
                    {card.tag}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-[#64748B]" />
                </div>
              </div>
            ))}
          </div>

          {/* Timeframe Matrix Bar */}
          <div className="rounded-xl bg-[#12151D] border border-white/[0.08] p-3.5 flex flex-wrap items-center justify-between gap-3 text-[12px]">
            <div className="flex items-center gap-2 text-[#CBD5E1]">
              <Crosshair className="w-4 h-4 text-[#34D399] shrink-0" />
              <span>
                <strong className="text-white">How Each Timeframe Behaves (Auto Optimized):</strong>
              </span>
            </div>
            <div className="flex flex-wrap gap-2 text-[11px]">
              <span className="px-2.5 py-1 rounded-lg bg-[#1A1F2B] border border-white/[0.07] text-[#CBD5E1]">
                <strong className="text-white">1D / 4H:</strong> 1 clean swing (sw=2 / 3)
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-[#1A1F2B] border border-white/[0.07] text-[#CBD5E1]">
                <strong className="text-white">1H:</strong> Exact 4H Key Levels + 1–2 swings (sw=3)
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-[#2962FF]/15 border border-[#2962FF]/35 text-[#93C5FD]">
                <strong className="text-white">15m / 30m:</strong> HTF Key Levels + <strong>REF</strong> near HTF only
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-[#1A1F2B] border border-white/[0.07] text-[#CBD5E1]">
                <strong className="text-white">5m / 1m:</strong> Projected HTF Key Levels + 15m REF (0 noise)
              </span>
            </div>
          </div>
        </section>

        {/* SECTION 2: ALL 8 BODY-BASED MSNR KEY LEVELS */}
        <section id="sec-levels" className="space-y-3.5 scroll-mt-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#FBC02D]" />
              <h2 className="text-[15px] sm:text-[16px] font-bold text-white">
                2. All 8 Body-Based MSNR Key Levels &amp; Freshness Rules
              </h2>
            </div>
            <span className="text-[11px] text-[#94A3B8]">Anchored strictly on exact candle closes/bodies</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {[
              {
                badge: 'R',
                color: '#F23645',
                title: 'Resistance — A-Shape Line-Chart Peak',
                rule: 'Exact highest candle close in the swing window (ignoring neighbor wicks). Solid line = body close; dashed outer boundary = A-turn wick high.',
                use: 'Primary HTF Bearish POI. Look for 15m REF + Bearish TS inside the shaded body↔wick zone.',
                diagram: <LevelDiagramR />,
              },
              {
                badge: 'S',
                color: '#089981',
                title: 'Support — V-Shape Line-Chart Valley',
                rule: 'Exact lowest candle close in the swing window (line-chart V trough). Solid line = body close; dashed outer boundary = V-turn wick low.',
                use: 'Primary HTF Bullish POI. Look for 15m REF + Bullish TS inside the shaded body↔wick zone.',
                diagram: <LevelDiagramS />,
              },
              {
                badge: 'RBS / SBR',
                color: '#29B6F6',
                title: 'Role-Reversal Flips (Body Close Break)',
                rule: 'When a candle body closes strictly above R (or below S/GAP), the exact original price flips polarity and resets to Fresh!',
                use: 'High-conviction continuation levels. Broken R → RBS (buy pullback); Broken S → SBR (sell pullback).',
                diagram: <LevelDiagramFlip />,
              },
              {
                badge: 'GAP',
                color: '#FF9800',
                title: 'True Price Gap Level',
                rule: 'Candle opens cleanly away from prior close with no overlap. Horizontal line sits on exact previous close with a shaded gap pocket.',
                use: 'Strong institutional imbalance magnet. If broken by a body close, flips automatically into RBS / SBR.',
                diagram: <LevelDiagramGap />,
              },
              {
                badge: 'OCL',
                color: '#AB47BC',
                title: 'Open Candle Level (2-Candle Momentum)',
                rule: 'Boundary between two consecutive strong momentum candles (≥ 40% bodies, ≥ 1 ATR combined push). Anchored at Candle 1 exact close.',
                use: 'Sharp 15m refinement entry inside an HTF POI when price snaps back to the impulse origin.',
                diagram: <LevelDiagramOcl />,
              },
              {
                badge: 'QM',
                color: '#FBC02D',
                title: 'Quasimodo (Over-Under Reversal)',
                rule: 'Head sweeps Left Shoulder liquidity, then price breaks structure past the neck. Circle anchor marks the exact Left Shoulder body level.',
                use: 'One of the highest-priority MSNR reversal setups — especially lethal when aligned with an HTF POI.',
                diagram: <LevelDiagramQm />,
              },
              {
                badge: 'Strong OB',
                color: '#2962FF',
                title: 'Sweep + Engulfing Strong Order Block',
                rule: 'Origin candle sweeps prior 3-bar high/low liquidity and is immediately engulfed by a displacement close (≥ 0.85 ATR).',
                use: 'Precision institutional order block refinement on 15m with shaded body pocket.',
                diagram: <LevelDiagramStrongOb />,
              },
              {
                badge: 'FRESH / MISS',
                color: '#FBBF24',
                title: 'Freshness Lifecycle & MISS Liquidity Tag',
                rule: 'Fresh (solid) = never tapped. MISS = price reversed inches away without touching. Unfresh U (dashed, optional) = wick-tapped once.',
                use: 'Always prioritize Fresh & MISS levels for reversals. Unfresh levels act as weaker breakout magnets.',
                diagram: <LevelDiagramFreshness />,
              },
            ].map((item) => (
              <div
                key={item.badge}
                className="rounded-xl bg-[#12151D] border border-white/[0.08] p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="px-2 py-0.5 rounded text-[10.5px] font-bold font-mono shrink-0"
                      style={{
                        backgroundColor: `${item.color}22`,
                        color: item.color,
                        border: `1px solid ${item.color}55`,
                      }}
                    >
                      {item.badge}
                    </span>
                    <h3 className="text-[13px] font-bold text-white truncate">{item.title}</h3>
                  </div>
                </div>
                {item.diagram}
                <div className="space-y-1.5 text-[12px] leading-relaxed">
                  <p className="text-[#CBD5E1]">
                    <span className="text-[#94A3B8] font-semibold">Exact Rule: </span>
                    {item.rule}
                  </p>
                  <p className="text-[#94A3B8]">
                    <span className="text-[#34D399] font-semibold">How to Trade: </span>
                    {item.use}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* SECTION 3: TURTLE SOUP (TS & TS ✓) */}
        <section id="sec-ts" className="space-y-3.5 scroll-mt-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Zap className="w-4 h-4 text-[#F43F5E]" />
              <h2 className="text-[15px] sm:text-[16px] font-bold text-white">
                3. Turtle Soup (TS / TS ✓) Liquidity Sweep Confirmation
              </h2>
            </div>
            <span className="text-[11px] font-semibold text-[#F43F5E] bg-[#F43F5E]/10 border border-[#F43F5E]/25 px-2.5 py-0.5 rounded-full">
              100% Causal · Zero Repainting
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            <div className="rounded-xl bg-[#12151D] border border-white/[0.08] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-[13.5px] font-bold text-[#FDA4AF]">
                  Bearish Turtle Soup at HTF A-Level (Sell)
                </h3>
                <span className="text-[10.5px] font-mono px-2 py-0.5 rounded bg-[#F43F5E]/15 border border-[#F43F5E]/40 text-[#F43F5E] font-bold">
                  TS ✓ 4H
                </span>
              </div>
              <TurtleSoupDiagramBear />
              <ol className="space-y-1 text-[12px] text-[#94A3B8] list-decimal list-inside">
                <li>
                  Price wicks strictly <strong className="text-white">above</strong> the exact HTF body line into the
                  shaded wick zone (<code className="text-[#F43F5E]">POI⚡</code> stays active!).
                </li>
                <li>
                  Within 1–2 candles, price <strong className="text-white">reclaims &amp; closes strictly back below</strong>{' '}
                  the level → prints <strong className="text-[#F43F5E]">TS 4H</strong>.
                </li>
                <li>
                  Next bar closes below the sweep bar&apos;s low → upgrades causally to{' '}
                  <strong className="text-[#F43F5E]">TS ✓ 4H</strong> (micro-MSS confirmed).
                </li>
              </ol>
            </div>

            <div className="rounded-xl bg-[#12151D] border border-white/[0.08] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-[13.5px] font-bold text-[#6EE7B7]">
                  Bullish Turtle Soup at HTF V-Level (Buy)
                </h3>
                <span className="text-[10.5px] font-mono px-2 py-0.5 rounded bg-[#10B981]/15 border border-[#10B981]/40 text-[#10B981] font-bold">
                  TS ✓ 4H
                </span>
              </div>
              <TurtleSoupDiagramBull />
              <ol className="space-y-1 text-[12px] text-[#94A3B8] list-decimal list-inside">
                <li>
                  Price wicks strictly <strong className="text-white">below</strong> the exact HTF V-level body line into
                  the shaded wick zone (<code className="text-[#34D399]">POI⚡</code> stays active!).
                </li>
                <li>
                  Within 1–2 candles, price <strong className="text-white">reclaims &amp; closes strictly back above</strong>{' '}
                  the level → prints <strong className="text-[#10B981]">TS 4H</strong>.
                </li>
                <li>
                  Next bar closes above the sweep bar&apos;s high → upgrades causally to{' '}
                  <strong className="text-[#10B981]">TS ✓ 4H</strong> (exact low wick = SL anchor).
                </li>
              </ol>
            </div>
          </div>

          {/* TS Signal Tiers + Breakout Filter */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="rounded-xl bg-[#12151D] border border-white/[0.08] p-3.5 space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-[#0D1017] border border-[#F43F5E]/70 text-[#F43F5E] text-[10.5px] font-bold">
                  TS
                </span>
                <span className="text-[12.5px] font-bold text-white">Early Sweep + Reclaim</span>
              </div>
              <p className="text-[11.5px] text-[#94A3B8] leading-relaxed">
                Liquidity swept and reclaimed by a candle close. Aggressive traders watch for entry; conservative
                traders wait for the checkmark.
              </p>
            </div>
            <div className="rounded-xl bg-[#12151D] border border-[#10B981]/30 p-3.5 space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-[#0D1017] border border-[#10B981] text-[#10B981] text-[10.5px] font-bold">
                  TS ✓ 4H
                </span>
                <span className="text-[12.5px] font-bold text-white">Confirmed HTF Sweep + MSS</span>
              </div>
              <p className="text-[11.5px] text-[#94A3B8] leading-relaxed">
                Highest-conviction setup: swept an HTF POI AND closed an LTF micro-MSS. Toggle{' '}
                <strong className="text-white">Require MSS (TS ✓)</strong> in settings to show only these.
              </p>
            </div>
            <div className="rounded-xl bg-[#12151D] border border-white/[0.08] p-3.5 space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-white/[0.06] border border-white/[0.12] text-[#94A3B8] text-[10.5px] font-bold">
                  NO TS
                </span>
                <span className="text-[12.5px] font-bold text-white">Clean Breakout Protection</span>
              </div>
              <p className="text-[11.5px] text-[#94A3B8] leading-relaxed">
                If price closes cleanly past the HTF invalidation wick, it&apos;s a real breakout — no false Turtle Soup
                prints and the level flips to RBS/SBR.
              </p>
            </div>
          </div>
        </section>

        {/* SECTION 4: TAGS & STORYLINE HUD DECODER */}
        <section id="sec-decoder" className="space-y-3.5 scroll-mt-4">
          <div className="flex items-center gap-2">
            <Target className="w-4 h-4 text-[#34D399]" />
            <h2 className="text-[15px] sm:text-[16px] font-bold text-white">
              4. Chart Tag &amp; Storyline HUD Decoder
            </h2>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
            {/* Left: Tag Table */}
            <div className="lg:col-span-7 rounded-xl bg-[#12151D] border border-white/[0.08] overflow-hidden">
              <div className="px-4 py-2.5 border-b border-white/[0.07] text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
                Every Right-Edge Chart Badge Explained
              </div>
              <div className="divide-y divide-white/[0.06] text-[12px]">
                {[
                  {
                    tag: '4H POI R · 3670.78',
                    color: '#F23645',
                    desc: 'Latest unbroken 4H Resistance POI with shaded body↔wick area (0.00¢ drift across all charts).',
                  },
                  {
                    tag: '4H POI⚡ R · 3670.78',
                    color: '#F43F5E',
                    desc: 'Actively tapped right now! Price entered the 4H wick zone without invalidating — watch for Turtle Soup.',
                  },
                  {
                    tag: '15m REF Strong OB · 3634.97',
                    color: '#2962FF',
                    desc: '15m refinement sitting inside an active HTF POI area (marked with a ◆ diamond anchor at origin).',
                  },
                  {
                    tag: '15m REF SBR MISS · 3649.84',
                    color: '#29B6F6',
                    desc: 'Refined 15m flip that price nearly tapped and missed — untouched resting liquidity magnet.',
                  },
                  {
                    tag: '1H R +4H · 3617.56',
                    color: '#AB47BC',
                    desc: 'Multi-timeframe confluence: 1H and 4H levels align within tight proximity (exact price untouched).',
                  },
                  {
                    tag: '4H S U · 3542.10',
                    color: '#089981',
                    desc: 'Unfresh (dashed, optional toggle): previously wick-tapped without body break — breakout magnet.',
                  },
                ].map((row) => (
                  <div key={row.tag} className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-3">
                    <span
                      className="inline-flex items-center px-2 py-0.5 rounded font-mono text-[10.5px] font-bold shrink-0 w-fit"
                      style={{
                        backgroundColor: `${row.color}18`,
                        color: row.color,
                        border: `1px solid ${row.color}45`,
                      }}
                    >
                      {row.tag}
                    </span>
                    <span className="text-[#94A3B8] text-[11.5px] leading-snug">{row.desc}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Right: Live HUD Mockup & Annotations */}
            <div className="lg:col-span-5 rounded-xl bg-[#12151D] border border-white/[0.08] p-4 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
                  Top-Right MSNR Storyline HUD
                </div>

                {/* Realistic HUD replica */}
                <div className="rounded-lg bg-[#0D0F14] border border-white/[0.12] p-3 font-sans max-w-[270px]">
                  <div className="flex items-center justify-between text-[9.5px] font-bold mb-2">
                    <span className="text-[#9598A1] tracking-wide">MSNR TOP-DOWN</span>
                    <span className="text-[#38BDF8]">HTF → 15m</span>
                  </div>
                  <div className="space-y-1.5 text-[11px]">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <span className="font-bold text-[#D1D4DC] w-7">1D</span>
                        <span className="font-bold text-[#26A69A]">BULL</span>
                      </div>
                      <span className="font-mono text-[#E5E7EB]">→ 3762.97</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <span className="font-bold text-[#D1D4DC] w-7">4H</span>
                        <span className="font-bold text-[#F23645]">BEAR</span>
                      </div>
                      <span className="font-mono text-[#E5E7EB]">→ 3578.13</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <span className="font-bold text-[#D1D4DC] w-7">15m</span>
                        <span className="font-bold text-[#26A69A]">BULL</span>
                      </div>
                      <span className="font-mono text-[#E5E7EB]">→ 3617.56</span>
                    </div>
                  </div>
                  <div className="mt-2 pt-2 border-t border-white/[0.08] flex items-center justify-between text-[10.5px]">
                    <span className="font-bold text-[#10B981]">TS ✓ 4H BULL</span>
                    <span className="font-mono text-[#D1D4DC]">SL 3574.20</span>
                  </div>
                </div>
              </div>

              <ul className="space-y-1.5 text-[11.5px] text-[#94A3B8]">
                <li>
                  <strong className="text-white">BULL / BEAR:</strong> Direction of the most recent intact reaction or
                  RBS/SBR role-reversal break on that timeframe.
                </li>
                <li>
                  <strong className="text-white">→ Price:</strong> Nearest opposing fresh key level in the storyline
                  direction (your natural take-profit magnet).
                </li>
                <li>
                  <strong className="text-[#34D399]">TS ✓ Footer:</strong> Appears automatically whenever a Turtle Soup
                  triggered in the last 30 bars, showing the exact invalidation wick as <code className="text-white">SL</code>.
                </li>
              </ul>
            </div>
          </div>
        </section>

        {/* SECTION 5: INTERACTIVE PRE-TRADE CHECKLIST & SETTINGS GUIDE */}
        <section id="sec-checklist" className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 scroll-mt-4">
          {/* Interactive 5-Point Checklist */}
          <div className="lg:col-span-7 rounded-xl bg-[#12151D] border border-white/[0.08] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#10B981]" />
                <h2 className="text-[14.5px] font-bold text-white">
                  5. Interactive Pre-Trade Execution Checklist
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded-full ${
                    checkedCount === CHECKLIST_ITEMS.length
                      ? 'bg-[#10B981]/20 text-[#34D399] border border-[#10B981]/40'
                      : 'bg-white/[0.05] text-[#94A3B8]'
                  }`}
                >
                  {checkedCount}/{CHECKLIST_ITEMS.length} Ready
                </span>
                {checkedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setChecked({})}
                    title="Reset checklist"
                    className="p-1 rounded hover:bg-white/[0.06] text-[#94A3B8] hover:text-white transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-2">
              {CHECKLIST_ITEMS.map((item) => {
                const isDone = Boolean(checked[item.id]);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setChecked((prev) => ({ ...prev, [item.id]: !prev[item.id] }))}
                    className={`w-full text-left flex items-start gap-3 p-3 rounded-lg border transition-colors ${
                      isDone
                        ? 'bg-[#089981]/12 border-[#089981]/40'
                        : 'bg-[#161A23] border-white/[0.07] hover:border-white/[0.16]'
                    }`}
                  >
                    <span
                      className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center shrink-0 border transition-colors ${
                        isDone
                          ? 'bg-[#10B981] border-[#10B981] text-[#0B0D11]'
                          : 'border-[#475569] bg-transparent'
                      }`}
                    >
                      {isDone && <Check className="w-3 h-3" strokeWidth={3} />}
                    </span>
                    <div className="min-w-0">
                      <div
                        className={`text-[12.5px] font-semibold ${
                          isDone ? 'text-[#A7F3D0] line-through' : 'text-white'
                        }`}
                      >
                        {item.title}
                      </div>
                      <div className="text-[11.5px] text-[#94A3B8] mt-0.5 leading-snug">
                        {item.detail}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Settings Quick Reference */}
          <div className="lg:col-span-5 rounded-xl bg-[#12151D] border border-white/[0.08] p-4 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[#7CA8FF]" />
                <h2 className="text-[14.5px] font-bold text-white">Recommended Settings</h2>
              </div>

              <div className="space-y-2 text-[12px]">
                {[
                  ['Workflow Mode', 'Top-Down Focus (HTF → 15m Only)', 'Switch to Full Map only when you want every historical level on screen.'],
                  ['MTF Projection', 'Auto Top-Down', 'Automatically syncs 1D/4H/1H onto 15m and 4H/1H/15m onto 5m at 0.00¢ drift.'],
                  ['HTF POI Areas', 'ON', 'Shades the exact body↔wick liquidity pocket where Turtle Soups form.'],
                  ['Turtle Soup (TS)', 'ON', 'Prints causal sweep + reclaim markers; enable Require MSS (TS ✓) for stricter filtering.'],
                  ['Show Unfresh', 'OFF (Default)', 'Keep OFF to trade only clean first-tap fresh levels; turn ON to spot breakout magnets.'],
                ].map(([setting, val, tip]) => (
                  <div
                    key={setting}
                    className="p-2.5 rounded-lg bg-[#161A23] border border-white/[0.06] space-y-0.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#CBD5E1]">{setting}</span>
                      <span className="font-mono text-[11px] font-bold text-[#38BDF8]">{val}</span>
                    </div>
                    <p className="text-[11px] text-[#94A3B8] leading-snug">{tip}</p>
                  </div>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={handleOpenOnChart}
              className="w-full py-2.5 rounded-xl bg-[#089981] hover:bg-[#067D6A] text-white text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <span>Practice This Setup in Live or Bar Replay</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};
