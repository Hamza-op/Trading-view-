import React from 'react';
import { DrawingToolId } from '../data/types';

interface Props {
  tool: DrawingToolId;
  className?: string;
}

const Svg: React.FC<{ className?: string; children: React.ReactNode }> = ({
  className = 'w-[22px] h-[22px]',
  children,
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 28 28"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.35}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
  >
    {children}
  </svg>
);

/** Classic TradingView hollow anchor node */
const Node: React.FC<{ cx: number; cy: number; r?: number }> = ({ cx, cy, r = 2 }) => (
  <circle cx={cx} cy={cy} r={r} fill="none" stroke="currentColor" strokeWidth={1.35} />
);

/**
 * Pixel-crisp 28x28 TradingView-identical vector SVG icons for all drawing tools.
 */
export const DrawingToolIcon: React.FC<Props> = ({ tool, className = 'w-[22px] h-[22px]' }) => {
  switch (tool) {
    // ── Cursors ────────────────────────────────────────────────────────────────
    case 'crosshair':
      return (
        <Svg className={className}>
          <path d="M14 4v7M14 17v7M4 14h7M17 14h7" />
          <circle cx={14} cy={14} r={1.15} fill="currentColor" stroke="none" />
        </Svg>
      );

    case 'dot':
      return (
        <Svg className={className}>
          <circle cx={14} cy={14} r={2.8} fill="currentColor" stroke="none" />
        </Svg>
      );

    case 'arrow_cursor':
      return (
        <Svg className={className}>
          <path d="M9.5 5.5v15l3.8-3.6 3 5.2 2-1.1-3-5.2 5.2-.4z" />
        </Svg>
      );

    case 'eraser':
      return (
        <Svg className={className}>
          <path d="M6.5 18.2l8.3-8.3a1.6 1.6 0 0 1 2.26 0l4.14 4.14a1.6 1.6 0 0 1 0 2.26l-5.2 5.2H9.8l-3.3-3.3z" />
          <path d="M12.2 12.5l6.3 6.3" />
          <path d="M6 21.5h16" />
        </Svg>
      );

    // ── Trend Line Tools ───────────────────────────────────────────────────────
    case 'trend_line':
      return (
        <Svg className={className}>
          <path d="M8.5 19.5L19.5 8.5" />
          <Node cx={7} cy={21} />
          <Node cx={21} cy={7} />
        </Svg>
      );

    case 'ray':
      return (
        <Svg className={className}>
          <path d="M8.5 19.5L13 15M16 12l7-7" />
          <Node cx={7} cy={21} />
          <Node cx={14.5} cy={13.5} />
        </Svg>
      );

    case 'info_line':
      return (
        <Svg className={className}>
          <path d="M8 20L19.5 8.5" />
          <Node cx={6.5} cy={21.5} />
          <Node cx={21} cy={7} />
          <rect x={14.5} y={16.5} width={8.5} height={5.5} rx={1.1} strokeWidth={1.2} />
          <path d="M16.8 19.25h4" strokeWidth={1.15} />
        </Svg>
      );

    case 'extended_line':
      return (
        <Svg className={className}>
          <path d="M4.5 23.5L8.5 19.5M11.5 16.5l5-5M19.5 8.5l4-4" />
          <Node cx={10} cy={18} />
          <Node cx={18} cy={10} />
        </Svg>
      );

    case 'trend_angle':
      return (
        <Svg className={className}>
          <path d="M8 19.5L19.5 8" />
          <path d="M8.5 21H23" strokeDasharray="2 2" />
          <path d="M14.5 21a7.5 7.5 0 0 0-2.2-5.3" />
          <Node cx={6.5} cy={21} />
          <Node cx={21} cy={6.5} />
        </Svg>
      );

    case 'horizontal_line':
      return (
        <Svg className={className}>
          <path d="M3.5 14h8.3M16.2 14h8.3" />
          <Node cx={14} cy={14} />
        </Svg>
      );

    case 'horizontal_ray':
      return (
        <Svg className={className}>
          <path d="M9.2 14h15.3" />
          <Node cx={7} cy={14} />
        </Svg>
      );

    case 'vertical_line':
      return (
        <Svg className={className}>
          <path d="M14 3.5v8.3M14 16.2v8.3" />
          <Node cx={14} cy={14} />
        </Svg>
      );

    case 'cross_line':
      return (
        <Svg className={className}>
          <path d="M3.5 14h8.3M16.2 14h8.3M14 3.5v8.3M14 16.2v8.3" />
          <Node cx={14} cy={14} />
        </Svg>
      );

    case 'parallel_channel':
      return (
        <Svg className={className}>
          <path d="M4.5 16.5l1.2-.9M9.1 13.1l9.8-7.2M22.2 3.5l1.3-.9" />
          <path d="M5.5 21.5l8-5.9M16.8 13.1l6.7-5" strokeDasharray="2 2" strokeWidth={1.1} />
          <path d="M7 24l6.3-4.6M16.7 16.9L24 11.5" />
          <Node cx={7.5} cy={14.3} r={1.8} />
          <Node cx={20.5} cy={4.7} r={1.8} />
          <Node cx={15} cy={18.2} r={1.8} />
        </Svg>
      );

    case 'flat_channel':
      return (
        <Svg className={className}>
          <path d="M4.5 8h7.7M15.8 8h7.7" />
          <path d="M7.8 20.5l12.4-6" />
          <Node cx={14} cy={8} r={1.8} />
          <Node cx={6} cy={21.4} r={1.8} />
          <Node cx={22} cy={13.6} r={1.8} />
        </Svg>
      );

    case 'disjoint_channel':
      return (
        <Svg className={className}>
          <path d="M7.8 7.5l12.4 3" />
          <path d="M7.8 20.5l12.4-4" />
          <Node cx={6} cy={7} r={1.8} />
          <Node cx={22} cy={11} r={1.8} />
          <Node cx={6} cy={21} r={1.8} />
          <Node cx={22} cy={16} r={1.8} />
        </Svg>
      );

    case 'pitchfork':
      return (
        <Svg className={className}>
          <path d="M7.6 19.6L22.5 5.5" />
          <path d="M12.2 10.6L17.4 15.8" strokeDasharray="2 1.8" strokeWidth={1.1} />
          <path d="M12.1 8.5L18.5 3" />
          <path d="M19.8 15.8L25 10.8" />
          <Node cx={6.2} cy={21} r={1.8} />
          <Node cx={10.8} cy={9.6} r={1.8} />
          <Node cx={18.5} cy={17.2} r={1.8} />
        </Svg>
      );

    case 'schiff_pitchfork':
      return (
        <Svg className={className}>
          <path d="M6.2 19.2v-5.5" strokeDasharray="1.8 1.6" strokeWidth={1.1} />
          <path d="M6.2 13.7L22.5 5" />
          <path d="M12.2 8.2L19 4.5" />
          <path d="M19.2 16.5L24.8 13.5" />
          <path d="M11.6 10.5l5.4 5.2" strokeDasharray="1.8 1.6" strokeWidth={1.1} />
          <Node cx={6.2} cy={21} r={1.8} />
          <Node cx={10.8} cy={9} r={1.8} />
          <Node cx={18} cy={17.2} r={1.8} />
        </Svg>
      );

    case 'mod_schiff_pitchfork':
      return (
        <Svg className={className}>
          <path d="M7.4 19.5l3-8.7" strokeDasharray="1.8 1.6" strokeWidth={1.1} />
          <path d="M8.8 15.2L23 6.5" />
          <path d="M12.4 8.2L19.8 3.7" />
          <path d="M19.6 16.5L25 13.2" />
          <Node cx={6.2} cy={21} r={1.8} />
          <Node cx={11} cy={9.2} r={1.8} />
          <Node cx={18.2} cy={17.4} r={1.8} />
        </Svg>
      );

    case 'regression_trend':
      return (
        <Svg className={className}>
          <path d="M4.5 14.2L20.5 5.2" />
          <path d="M6 19.2L22 10.2" strokeDasharray="2 1.8" strokeWidth={1.1} />
          <path d="M7.5 23.8L23.5 14.8" />
          <path d="M5.5 15.5l1.5 6.8M21 6.5l1.5 6.8" strokeDasharray="1.5 1.5" strokeWidth={1} />
          <Node cx={6.5} cy={19} r={1.7} />
          <Node cx={21.5} cy={10.5} r={1.7} />
        </Svg>
      );

    case 'inside_pitchfork':
      return (
        <Svg className={className}>
          <path d="M12.2 14.2L24 5.5" />
          <path d="M7.2 17.8l10.2-7.5" strokeDasharray="1.8 1.6" strokeWidth={1.1} />
          <path d="M10.4 9.2L22.2 3.2" />
          <path d="M17.8 18.2L25 12.8" />
          <path d="M10.8 10.8l6.2 6.6" strokeDasharray="1.6 1.5" strokeWidth={1.05} />
          <Node cx={6.2} cy={21} r={1.7} />
          <Node cx={10.2} cy={9.6} r={1.7} />
          <Node cx={17.4} cy={18.2} r={1.7} />
        </Svg>
      );

    // ── Fib & Gann Tools ───────────────────────────────────────────────────────
    case 'fib_retracement':
      return (
        <Svg className={className}>
          <path d="M4 6.5h4.2M12.2 6.5H24" />
          <path d="M4 11.5h20" />
          <path d="M4 16.5h20" />
          <path d="M4 21.5h11.8M19.8 21.5H24" />
          <Node cx={10.2} cy={6.5} r={1.8} />
          <Node cx={17.8} cy={21.5} r={1.8} />
        </Svg>
      );

    case 'fib_extension':
      return (
        <Svg className={className}>
          <path d="M6.8 18.8L10.8 9.2M12.4 9.2l2.6 5.2" />
          <path d="M17.8 7h6.2M17.8 11.5h6.2M17.8 16h6.2M15.8 21h8.2" />
          <Node cx={6} cy={20.5} r={1.7} />
          <Node cx={11.5} cy={7.5} r={1.7} />
          <Node cx={15.8} cy={16} r={1.7} />
        </Svg>
      );

    case 'fib_channel':
      return (
        <Svg className={className}>
          <path d="M4.5 14.5l1.5-1M9.2 11.4l9.6-6.2M22 3.1l1.5-1" />
          <path d="M5 19.5l18.5-12" strokeWidth={1.15} />
          <path d="M6 24l6.2-4M15.4 17.9L24 12.3" />
          <Node cx={7.6} cy={12.4} r={1.7} />
          <Node cx={20.4} cy={4.1} r={1.7} />
          <Node cx={13.8} cy={18.9} r={1.7} />
        </Svg>
      );

    case 'fib_time_zone':
      return (
        <Svg className={className}>
          <path d="M5.5 4.5v12.8M5.5 21.3v2.2" />
          <path d="M9.5 4.5v19" />
          <path d="M14.5 4.5v4.3M14.5 12.8v10.7" />
          <path d="M21.5 4.5v19" />
          <Node cx={5.5} cy={19.3} r={1.8} />
          <Node cx={14.5} cy={10.8} r={1.8} />
        </Svg>
      );

    case 'fib_speed_fan':
      return (
        <Svg className={className}>
          <path d="M7.5 20.2L22 5.5" />
          <path d="M7.8 20.6L23 11.5" />
          <path d="M8 21.1L23 18" />
          <path d="M6 6.5h15v15" strokeDasharray="2 2" strokeWidth={1.1} />
          <Node cx={6} cy={21.5} r={1.8} />
          <Node cx={21} cy={6.5} r={1.8} />
        </Svg>
      );

    case 'gann_box':
      return (
        <Svg className={className}>
          <rect x={5.5} y={5.5} width={17} height={17} />
          <path d="M5.5 14h17M14 5.5v17M5.5 22.5L22.5 5.5" strokeWidth={1.1} />
          <Node cx={5.5} cy={22.5} r={1.7} />
          <Node cx={22.5} cy={5.5} r={1.7} />
        </Svg>
      );

    case 'gann_fan':
      return (
        <Svg className={className}>
          <path d="M7.4 20.2L11 5M7.7 20.5L17.5 5M7.9 20.8L23 8.5M8.1 21.2L23 15.5M8.2 21.6H23.5" />
          <Node cx={6.2} cy={21.6} r={1.8} />
        </Svg>
      );

    case 'trend_fib_time':
      return (
        <Svg className={className}>
          <path d="M5 5v18M11 5v18M17 5v18M23 5v18" strokeWidth={1.15} />
          <path d="M6.4 18.2L10.1 10.6M12.2 10.6l3.9 5.6" strokeDasharray="1.8 1.5" strokeWidth={1.1} />
          <Node cx={5.6} cy={19.4} r={1.6} />
          <Node cx={11} cy={9.4} r={1.6} />
          <Node cx={17} cy={17.2} r={1.6} />
        </Svg>
      );

    case 'fib_circles':
      return (
        <Svg className={className}>
          <circle cx={14} cy={14} r={9.2} strokeWidth={1.1} />
          <circle cx={14} cy={14} r={5.4} />
          <path d="M14 14l4-4" strokeDasharray="1.6 1.4" strokeWidth={1.1} />
          <Node cx={14} cy={14} r={1.6} />
          <Node cx={19.2} cy={8.8} r={1.6} />
        </Svg>
      );

    case 'fib_spiral':
      return (
        <Svg className={className}>
          <path d="M14 14c0-1.6 1.3-2.9 2.9-2.9 2.4 0 4.3 2 4.3 4.4 0 3.7-3 6.7-6.8 6.7-5 0-9-4.1-9-9.1 0-4.2 2.8-7.8 6.8-8.8" />
          <Node cx={14} cy={14} r={1.6} />
          <Node cx={19.6} cy={11.8} r={1.6} />
        </Svg>
      );

    case 'fib_speed_arcs':
      return (
        <Svg className={className}>
          <path d="M8.5 19.5L19.5 8.5" strokeDasharray="2 1.8" strokeWidth={1.1} />
          <path d="M12.5 19.5a7 7 0 0 0 7-7" strokeWidth={1.2} />
          <path d="M9.5 19.5a10 10 0 0 0 10-10" strokeWidth={1.2} />
          <path d="M6.5 19.5a13 13 0 0 0 13-13" strokeWidth={1.1} />
          <Node cx={7.2} cy={20.8} r={1.6} />
          <Node cx={20.8} cy={7.2} r={1.6} />
        </Svg>
      );

    case 'fib_wedge':
      return (
        <Svg className={className}>
          <path d="M7 20.5L11.5 5.5M7 20.5L23 15.5" />
          <path d="M9.8 11.4a9.5 9.5 0 0 1 6.7 6" strokeWidth={1.15} />
          <path d="M11 7.6a13.4 13.4 0 0 1 9.5 8.5" strokeWidth={1.1} />
          <Node cx={6.4} cy={21.6} r={1.6} />
          <Node cx={11.6} cy={5.4} r={1.6} />
          <Node cx={23.2} cy={15.6} r={1.6} />
        </Svg>
      );

    case 'pitchfan':
      return (
        <Svg className={className}>
          <path d="M7.2 19.8L22.5 6" />
          <path d="M7.6 19.2L12.5 5.5" />
          <path d="M8 20.2L23.5 14.5" />
          <path d="M11.6 9.8l7.2 7.2" strokeDasharray="1.8 1.6" strokeWidth={1.1} />
          <Node cx={6.2} cy={21} r={1.6} />
          <Node cx={10.8} cy={8.8} r={1.6} />
          <Node cx={19.4} cy={17.4} r={1.6} />
        </Svg>
      );

    case 'gann_square_fixed':
      return (
        <Svg className={className}>
          <rect x={5.5} y={5.5} width={17} height={17} />
          <path d="M5.5 22.5L22.5 5.5M5.5 14h17M14 5.5v17" strokeWidth={1.05} />
          <path d="M5.5 5.5L22.5 22.5" strokeWidth={1} strokeDasharray="1.8 1.8" />
          <circle cx={14} cy={14} r={2} fill="currentColor" stroke="none" />
          <Node cx={5.5} cy={22.5} r={1.6} />
          <Node cx={22.5} cy={5.5} r={1.6} />
        </Svg>
      );

    case 'gann_square':
      return (
        <Svg className={className}>
          <rect x={5.5} y={5.5} width={17} height={17} />
          <path d="M5.5 22.5L22.5 5.5M5.5 14h17M14 5.5v17" strokeWidth={1.05} />
          <path d="M5.5 22.5a17 17 0 0 1 17-17" strokeWidth={1.1} />
          <Node cx={5.5} cy={22.5} r={1.6} />
          <Node cx={22.5} cy={5.5} r={1.6} />
        </Svg>
      );

    // ── Patterns & Cycles ──────────────────────────────────────────────────────
    case 'xabcd_pattern':
      return (
        <Svg className={className}>
          <path d="M5.5 18.8L9 9.5M10.4 9.5l3 6.2M14.8 15.7l3.2-5.4M19.4 10.3l3.1 8.4" />
          <path d="M6.4 19.6l6.2-2.2M10.4 8.5l7.2 1.2" strokeDasharray="1.8 1.6" strokeWidth={1} />
          <Node cx={4.8} cy={20.3} r={1.6} />
          <Node cx={9.6} cy={8} r={1.6} />
          <Node cx={14.1} cy={17.1} r={1.6} />
          <Node cx={18.7} cy={8.9} r={1.6} />
          <Node cx={23.2} cy={20.2} r={1.6} />
        </Svg>
      );

    case 'abcd_pattern':
      return (
        <Svg className={className}>
          <path d="M6.2 18.5L10.4 9.4M12 9.4l3.4 6.6M17 16l4.6-8.2" />
          <path d="M7 19.2l7.8-1.8M12 8.2l8.5-1.5" strokeDasharray="1.8 1.6" strokeWidth={1} />
          <Node cx={5.4} cy={20} r={1.7} />
          <Node cx={11.1} cy={8} r={1.7} />
          <Node cx={16.1} cy={17.4} r={1.7} />
          <Node cx={22.4} cy={6.4} r={1.7} />
        </Svg>
      );

    case 'head_shoulders':
      return (
        <Svg className={className}>
          <path d="M4.5 20.5L7.5 13l3 5 3.5-11 3.5 11 3-5 3 7.5" />
          <path d="M4.5 18h19" strokeDasharray="2 2" strokeWidth={1.1} />
          <Node cx={14} cy={7} r={1.6} />
        </Svg>
      );

    case 'triangle_pattern':
      return (
        <Svg className={className}>
          <path d="M6.4 18.8L10.3 8.5M11.6 8.5l4.4 8.5M17.3 17l4.2-5" />
          <path d="M11.8 7.6L22.5 11M6.6 19.8L22.5 12" strokeWidth={1.05} />
          <Node cx={5.6} cy={20.2} r={1.6} />
          <Node cx={10.9} cy={7.2} r={1.6} />
          <Node cx={16.6} cy={18.2} r={1.6} />
          <Node cx={22.5} cy={11.2} r={1.6} />
        </Svg>
      );

    case 'elliott_impulse':
      return (
        <Svg className={className}>
          <path d="M4.5 21.5l4-6.5 2.5 3 4.5-9.5 3 4.5 5-7.5" />
          <Node cx={8.5} cy={15} r={1.4} />
          <Node cx={15.5} cy={8.5} r={1.4} />
          <Node cx={23.5} cy={5.5} r={1.4} />
        </Svg>
      );

    case 'elliott_correction':
      return (
        <Svg className={className}>
          <path d="M5.5 9l5.5 7.5 4.5-5.5 6.5 9.5" />
          <Node cx={11} cy={16.5} r={1.6} />
          <Node cx={15.5} cy={11} r={1.6} />
          <Node cx={22} cy={20.5} r={1.6} />
        </Svg>
      );

    case 'cyclic_lines':
      return (
        <Svg className={className}>
          <path d="M6 4.5v13.7M6 21.8v1.7M12 4.5v5.7M12 13.8v9.7M18 4.5v19M24 4.5v19" />
          <Node cx={6} cy={20} r={1.7} />
          <Node cx={12} cy={12} r={1.7} />
        </Svg>
      );

    case 'time_cycles':
      return (
        <Svg className={className}>
          <path d="M4.5 20a4.75 4.75 0 0 1 9.5 0a4.75 4.75 0 0 1 9.5 0" />
          <path d="M3.5 20h21" strokeDasharray="2 2" strokeWidth={1.1} />
          <Node cx={4.5} cy={20} r={1.7} />
          <Node cx={14} cy={20} r={1.7} />
        </Svg>
      );

    case 'cypher_pattern':
      return (
        <Svg className={className}>
          <path d="M5.2 19.2L9.2 11.2M10.4 11.2l3 4.8M14.6 15.8l3.5-8.5M19.2 7.5l3.8 9.2" />
          <path d="M6.2 19.6l11.6-12.5" strokeDasharray="1.8 1.5" strokeWidth={1} />
          <Node cx={4.6} cy={20.5} r={1.55} />
          <Node cx={9.8} cy={9.8} r={1.55} />
          <Node cx={14} cy={17.2} r={1.55} />
          <Node cx={18.6} cy={6} r={1.55} />
          <Node cx={23.4} cy={18.1} r={1.55} />
        </Svg>
      );

    case 'three_drives':
      return (
        <Svg className={className}>
          <path d="M4 21l3-6.5 2.4 3 3.4-7.2 2.4 3L19 5.5l2.5 5" />
          <path d="M7 14.5l12-9" strokeDasharray="1.7 1.5" strokeWidth={1} />
          <Node cx={7} cy={14.5} r={1.45} />
          <Node cx={12.8} cy={10.3} r={1.45} />
          <Node cx={19} cy={5.5} r={1.45} />
        </Svg>
      );

    case 'elliott_triangle':
      return (
        <Svg className={className}>
          <path d="M5 20.5l4-13 4.2 10.5 3.8-7.5 3.2 5.2 3-2.4" />
          <path d="M9 7.5l14.2 5.8M5 20.5l18.2-7.2" strokeDasharray="1.8 1.5" strokeWidth={1} />
          <Node cx={9} cy={7.5} r={1.4} />
          <Node cx={13.2} cy={18} r={1.4} />
          <Node cx={20.2} cy={15.7} r={1.4} />
        </Svg>
      );

    case 'elliott_double_combo':
      return (
        <Svg className={className}>
          <path d="M5 9l5.5 9 4.5-6.5 7.5 8.5" />
          <Node cx={5} cy={9} r={1.5} />
          <Node cx={10.5} cy={18} r={1.5} />
          <Node cx={15} cy={11.5} r={1.5} />
          <Node cx={22.5} cy={20} r={1.5} />
        </Svg>
      );

    case 'elliott_triple_combo':
      return (
        <Svg className={className}>
          <path d="M4.2 10l3.6 7 3.4-5.2 3.8 6.8 3.6-5.6 5 7" />
          <Node cx={7.8} cy={17} r={1.35} />
          <Node cx={11.2} cy={11.8} r={1.35} />
          <Node cx={15} cy={18.6} r={1.35} />
          <Node cx={18.6} cy={13} r={1.35} />
          <Node cx={23.6} cy={20} r={1.35} />
        </Svg>
      );

    case 'sine_line':
      return (
        <Svg className={className}>
          <path d="M3.5 14h21" strokeDasharray="2 2" strokeWidth={1.05} />
          <path d="M4 14c2-7 4.5-7 6.5 0s4.5 7 6.5 0 4.5-7 6.5 0" />
          <Node cx={7.25} cy={8.7} r={1.5} />
          <Node cx={13.75} cy={19.3} r={1.5} />
        </Svg>
      );

    // ── Forecasting, Measurement & Volume ──────────────────────────────────────
    case 'long_position':
      return (
        <Svg className={className}>
          <rect x={5.5} y={5.5} width={17} height={10.5} fill="currentColor" fillOpacity={0.14} />
          <rect x={5.5} y={16} width={17} height={6.5} />
          <path d="M7.5 16h15" />
          <Node cx={5.5} cy={16} r={1.8} />
          <Node cx={14} cy={5.5} r={1.6} />
          <Node cx={14} cy={22.5} r={1.6} />
        </Svg>
      );

    case 'short_position':
      return (
        <Svg className={className}>
          <rect x={5.5} y={5.5} width={17} height={6.5} />
          <rect x={5.5} y={12} width={17} height={10.5} fill="currentColor" fillOpacity={0.14} />
          <path d="M7.5 12h15" />
          <Node cx={5.5} cy={12} r={1.8} />
          <Node cx={14} cy={5.5} r={1.6} />
          <Node cx={14} cy={22.5} r={1.6} />
        </Svg>
      );

    case 'bars_pattern':
      return (
        <Svg className={className}>
          <path d="M7 11v10M5.5 14H7M7 18h1.5" />
          <path d="M12 7v11M10.5 10H12M12 15h1.5" />
          <path d="M17 10v10M15.5 13H17M17 17h1.5" strokeDasharray="2 1.5" />
          <path d="M22 6v11M20.5 9H22M22 14h1.5" strokeDasharray="2 1.5" />
        </Svg>
      );

    case 'ghost_feed':
      return (
        <Svg className={className}>
          <path d="M6.5 12v9M10.5 8v10" />
          <path d="M15.5 11v9M19.5 7v10M23 12v8" strokeDasharray="2 2" />
        </Svg>
      );

    case 'price_range':
      return (
        <Svg className={className}>
          <path d="M5.5 6h17M5.5 22h17" />
          <path d="M14 7.5v13M11.2 10.5L14 7.5l2.8 3M11.2 17.5L14 20.5l2.8-3" />
        </Svg>
      );

    case 'date_range':
      return (
        <Svg className={className}>
          <path d="M6 5.5v17M22 5.5v17" />
          <path d="M7.5 14h13M10.5 11.2L7.5 14l3 2.8M17.5 11.2L20.5 14l-3 2.8" />
        </Svg>
      );

    case 'date_price_range':
      return (
        <Svg className={className}>
          <rect x={5.5} y={5.5} width={17} height={17} fill="currentColor" fillOpacity={0.08} />
          <path d="M14 8.2v11.6M11.8 10.4L14 8.2l2.2 2.2M8.2 14h11.6M17.6 11.8L19.8 14l-2.2 2.2" />
        </Svg>
      );

    case 'anchored_vwap':
      return (
        <Svg className={className}>
          <path d="M8.5 19.2c3.2-1 5.2-6 8.2-6.5 2.4-.4 4.2-2.6 6.8-5.7" />
          <path d="M6.5 5v12.5" strokeDasharray="2 2" strokeWidth={1.1} />
          <Node cx={6.5} cy={19.5} r={1.9} />
        </Svg>
      );

    case 'frvp':
      return (
        <Svg className={className}>
          <path d="M5.5 5v18M22.5 5v18" strokeWidth={1.1} strokeDasharray="2 2" />
          <path d="M5.5 8h6M5.5 11h11M5.5 14h15.5M5.5 17h10M5.5 20h5" strokeWidth={1.7} />
        </Svg>
      );

    case 'forecast':
      return (
        <Svg className={className}>
          <rect x={6.5} y={6.5} width={15} height={15} fill="currentColor" fillOpacity={0.08} strokeDasharray="2 1.8" strokeWidth={1.05} />
          <path d="M7.5 19.5L20 7.5" />
          <path d="M14.5 7.5H20v5.5" />
          <Node cx={6.5} cy={20.5} r={1.65} />
          <Node cx={21.5} cy={6.5} r={1.65} />
        </Svg>
      );

    case 'projection':
      return (
        <Svg className={className}>
          <path d="M6.5 18.5L13 8.5l8.5 7z" fill="currentColor" fillOpacity={0.12} />
          <path d="M6.5 18.5L21.5 15.5" strokeDasharray="1.8 1.6" strokeWidth={1.1} />
          <Node cx={6.5} cy={18.5} r={1.65} />
          <Node cx={13} cy={8.5} r={1.65} />
          <Node cx={21.5} cy={15.5} r={1.65} />
        </Svg>
      );

    case 'anchored_volume_profile':
      return (
        <Svg className={className}>
          <path d="M6.5 5v13.5" strokeWidth={1.25} />
          <path d="M6.5 7.5h7M6.5 10.5h12.5M6.5 13.5h16M6.5 16.5h10.5" strokeWidth={1.7} />
          <Node cx={6.5} cy={20.5} r={1.8} />
        </Svg>
      );

    case 'measure':
      return (
        <Svg className={className}>
          <path d="M17.7 4.7l5.6 5.6-13 13-5.6-5.6 13-13z" />
          <path d="M14.7 7.7l2.1 2.1M11.9 10.5l1.6 1.6M9.1 13.3l2.1 2.1" />
        </Svg>
      );

    // ── Geometric Shapes & Brushes ─────────────────────────────────────────────
    case 'rectangle':
      return (
        <Svg className={className}>
          <path d="M7.5 8.5h15v9M20.5 19.5h-15v-9" />
          <Node cx={5.5} cy={8.5} r={1.9} />
          <Node cx={22.5} cy={19.5} r={1.9} />
        </Svg>
      );

    case 'rotated_rectangle':
      return (
        <Svg className={className}>
          <path d="M7.8 13.8l7.5-7.5 5.4 5.4-7.5 7.5z" />
          <Node cx={6.5} cy={15.1} r={1.7} />
          <Node cx={15.3} cy={6.3} r={1.7} />
          <Node cx={13.2} cy={19.2} r={1.7} />
        </Svg>
      );

    case 'brush':
      return (
        <Svg className={className}>
          <path d="M21.8 6.2a2.1 2.1 0 0 1 0 3l-8.4 8.4-3-3 8.4-8.4a2.1 2.1 0 0 1 3 0z" />
          <path d="M10.4 14.6c-1.8.4-2.8 1.6-3.1 3.5-.2 1.2-.9 2-1.8 2.4 1.8.6 4.4.4 5.8-1 .8-.8 1.2-1.9 1.1-2.9" />
        </Svg>
      );

    case 'highlighter':
      return (
        <Svg className={className}>
          <path d="M15.8 5.8l6.4 6.4-8.2 8.2-4.2-1.1-2.2-2.2-1.1-4.2 9.3-7.1z" />
          <path d="M5.5 22.5h9" strokeWidth={1.8} />
        </Svg>
      );

    case 'arrow':
      return (
        <Svg className={className}>
          <path d="M7.2 20.8L20.8 7.2M14.5 7.2h6.3v6.3" />
        </Svg>
      );

    case 'arrow_marker':
      return (
        <Svg className={className}>
          <path d="M6.5 21.5L18.5 9.5" strokeWidth={2.2} />
          <path d="M13 6.5l8.5 0 0 8.5z" fill="currentColor" stroke="none" />
        </Svg>
      );

    case 'arrow_mark_up':
      return (
        <Svg className={className}>
          <path d="M14 5.5l6.5 7.5h-4v9.5h-5V13h-4L14 5.5z" fill="currentColor" fillOpacity={0.22} />
        </Svg>
      );

    case 'arrow_mark_down':
      return (
        <Svg className={className}>
          <path d="M14 22.5l6.5-7.5h-4V5.5h-5V15h-4L14 22.5z" fill="currentColor" fillOpacity={0.22} />
        </Svg>
      );

    case 'path':
      return (
        <Svg className={className}>
          <path d="M6.2 18.8L10.3 11.4M12.2 11.4l3.5 4.2M17.5 15.6l4.7-7.8M18.3 8.4l3.9-.6.5 3.9" />
          <Node cx={5.4} cy={20.2} r={1.6} />
          <Node cx={11.1} cy={10} r={1.6} />
          <Node cx={16.6} cy={16.8} r={1.6} />
        </Svg>
      );

    case 'circle':
      return (
        <Svg className={className}>
          <circle cx={14} cy={14} r={8.2} />
          <Node cx={14} cy={14} r={1.6} />
          <Node cx={20} cy={8.4} r={1.6} />
        </Svg>
      );

    case 'ellipse':
      return (
        <Svg className={className}>
          <ellipse cx={14} cy={14} rx={9.5} ry={5.8} />
          <Node cx={4.5} cy={14} r={1.6} />
          <Node cx={23.5} cy={14} r={1.6} />
        </Svg>
      );

    case 'triangle':
      return (
        <Svg className={className}>
          <path d="M13.1 8L6.6 19.3M7.5 21h13M21.4 19.3L14.9 8" />
          <Node cx={14} cy={6.4} r={1.7} />
          <Node cx={5.8} cy={21} r={1.7} />
          <Node cx={22.2} cy={21} r={1.7} />
        </Svg>
      );

    case 'curve':
      return (
        <Svg className={className}>
          <path d="M6.5 19.2Q14 5.5 21.5 19.2" />
          <Node cx={5.5} cy={20.5} r={1.7} />
          <Node cx={22.5} cy={20.5} r={1.7} />
        </Svg>
      );

    case 'double_curve':
      return (
        <Svg className={className}>
          <path d="M5.5 20C9 6.5 19 21.5 22.5 8" />
          <Node cx={5.2} cy={21} r={1.55} />
          <Node cx={10.2} cy={9.5} r={1.4} />
          <Node cx={17.8} cy={18.5} r={1.4} />
          <Node cx={22.8} cy={7} r={1.55} />
        </Svg>
      );

    case 'arc':
      return (
        <Svg className={className}>
          <path d="M5.5 18.5a8.5 8.5 0 0 1 17 0" />
          <path d="M7.2 18.5h13.6" strokeDasharray="2 2" strokeWidth={1.1} />
          <Node cx={5.5} cy={18.5} r={1.7} />
          <Node cx={22.5} cy={18.5} r={1.7} />
        </Svg>
      );

    case 'polyline':
      return (
        <Svg className={className}>
          <path d="M6.3 17.8L10 10M11.6 10l4.6 7.8M17.8 17.8L21.7 9.8" />
          <Node cx={5.5} cy={19.3} r={1.6} />
          <Node cx={10.8} cy={8.5} r={1.6} />
          <Node cx={17} cy={19.3} r={1.6} />
          <Node cx={22.5} cy={8.3} r={1.6} />
        </Svg>
      );

    // ── Annotation Tools ───────────────────────────────────────────────────────
    case 'text':
      return (
        <Svg className={className}>
          <path d="M7.5 9V6.5h13V9M14 6.5v15M11 21.5h6" strokeWidth={1.5} />
        </Svg>
      );

    case 'anchored_text':
      return (
        <Svg className={className}>
          <path d="M6.5 8.5V6.5h11v2M12 6.5v13M9.5 19.5h5" strokeWidth={1.45} />
          <circle cx={20.5} cy={19.5} r={2.3} />
          <path d="M20.5 14.5v2.7" />
        </Svg>
      );

    case 'note':
      return (
        <Svg className={className}>
          <path d="M6.5 5.5h15v12.5l-4.5 4.5H6.5v-17z" />
          <path d="M17 22.5V18h4.5M10 10.5h8M10 14h5.5" />
        </Svg>
      );

    case 'price_note':
      return (
        <Svg className={className}>
          <path d="M6.8 20.2L12.5 14.5" />
          <rect x={11.5} y={6.5} width={11} height={8} rx={1.5} />
          <path d="M14.5 10.5h5" />
          <Node cx={5.5} cy={21.5} r={1.7} />
        </Svg>
      );

    case 'callout':
      return (
        <Svg className={className}>
          <path d="M6 6.5h16a1.5 1.5 0 0 1 1.5 1.5v8.5a1.5 1.5 0 0 1-1.5 1.5h-9.2L8.5 22v-4H6a1.5 1.5 0 0 1-1.5-1.5V8A1.5 1.5 0 0 1 6 6.5z" />
          <path d="M9 11h10M9 14.2h6.5" />
        </Svg>
      );

    case 'price_label':
      return (
        <Svg className={className}>
          <path d="M6 14l4.5-4.5H22a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H10.5L6 14z" />
          <circle cx={11} cy={14} r={1.2} fill="currentColor" stroke="none" />
          <path d="M14.5 14h5" />
        </Svg>
      );

    case 'flag_mark':
      return (
        <Svg className={className}>
          <path d="M8.5 22.5v-17l12.5 4.2-12.5 4.5" />
        </Svg>
      );

    case 'signpost':
      return (
        <Svg className={className}>
          <path d="M14 5.5v17M7.5 8h11.5l3 2.8-3 2.8H7.5V8z" />
        </Svg>
      );

    case 'pin':
      return (
        <Svg className={className}>
          <path d="M14 23s6.5-5.6 6.5-10.5a6.5 6.5 0 1 0-13 0C7.5 17.4 14 23 14 23z" />
          <circle cx={14} cy={12.2} r={2.4} />
        </Svg>
      );

    case 'comment':
      return (
        <Svg className={className}>
          <path d="M6.5 6.5h15a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H11l-4.5 4V8.5a2 2 0 0 1 2-2z" />
          <circle cx={10.5} cy={12.5} r={1} fill="currentColor" stroke="none" />
          <circle cx={14} cy={12.5} r={1} fill="currentColor" stroke="none" />
          <circle cx={17.5} cy={12.5} r={1} fill="currentColor" stroke="none" />
        </Svg>
      );

    // ── Zoom In ────────────────────────────────────────────────────────────────
    case 'zoom_in':
      return (
        <Svg className={className}>
          <circle cx={12.5} cy={12.5} r={6.5} />
          <path d="M17.3 17.3l5.2 5.2M12.5 9.5v6M9.5 12.5h6" />
        </Svg>
      );

    default:
      return (
        <Svg className={className}>
          <path d="M8.5 19.5L19.5 8.5" />
          <Node cx={7} cy={21} />
          <Node cx={21} cy={7} />
        </Svg>
      );
  }
};

/** Matching 28x28 TradingView utility icons for the left drawing toolbar */
export const TvUtilityIcon: React.FC<{
  name: 'magnet' | 'stay_draw' | 'lock' | 'unlock' | 'eye' | 'eye_off' | 'sync' | 'trash';
  className?: string;
}> = ({ name, className = 'w-[22px] h-[22px]' }) => {
  switch (name) {
    case 'magnet':
      return (
        <Svg className={className}>
          <path d="M8.5 6.5v8a5.5 5.5 0 0 0 11 0v-8h-3v8a2.5 2.5 0 0 1-5 0v-8h-3z" />
          <path d="M8.5 9.5h3M16.5 9.5h3" />
        </Svg>
      );
    case 'stay_draw':
      return (
        <Svg className={className}>
          <path d="M16.8 6.2l3.5 3.5-9.8 9.8-4 1 1-4 9.3-10.3z" />
          <rect x={15.5} y={16.5} width={6.5} height={5} rx={1} strokeWidth={1.2} />
          <path d="M17.2 16.5v-1.3a1.55 1.55 0 0 1 3.1 0v1.3" strokeWidth={1.2} />
        </Svg>
      );
    case 'lock':
      return (
        <Svg className={className}>
          <rect x={7.5} y={12.5} width={13} height={9.5} rx={1.6} />
          <path d="M10.5 12.5V9.5a3.5 3.5 0 0 1 7 0v3" />
          <circle cx={14} cy={17.2} r={1.1} fill="currentColor" stroke="none" />
        </Svg>
      );
    case 'unlock':
      return (
        <Svg className={className}>
          <rect x={7.5} y={12.5} width={13} height={9.5} rx={1.6} />
          <path d="M10.5 12.5V9.5a3.5 3.5 0 0 1 6.8-1.1" />
          <circle cx={14} cy={17.2} r={1.1} fill="currentColor" stroke="none" />
        </Svg>
      );
    case 'eye':
      return (
        <Svg className={className}>
          <path d="M4.5 14s3.6-5.8 9.5-5.8 9.5 5.8 9.5 5.8-3.6 5.8-9.5 5.8S4.5 14 4.5 14z" />
          <circle cx={14} cy={14} r={2.6} />
        </Svg>
      );
    case 'eye_off':
      return (
        <Svg className={className}>
          <path d="M6.2 9.8C4.9 11.4 4.5 14 4.5 14s3.6 5.8 9.5 5.8c1.9 0 3.6-.5 5-1.3M21.8 16.5c1.1-1.3 1.7-2.5 1.7-2.5s-3.6-5.8-9.5-5.8c-1 0-2 .2-2.9.4" />
          <path d="M5.5 5.5l17 17" />
        </Svg>
      );
    case 'sync':
      return (
        <Svg className={className}>
          <path d="M11.5 16.5l5-5" />
          <path d="M14.5 9.5l2-2a3.2 3.2 0 1 1 4.5 4.5l-2 2M13.5 18.5l-2 2a3.2 3.2 0 0 1-4.5-4.5l2-2" />
        </Svg>
      );
    case 'trash':
      return (
        <Svg className={className}>
          <path d="M6.5 8.5h15M11 8.5V6.5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M8.5 8.5l1 13a1.2 1.2 0 0 0 1.2 1h6.6a1.2 1.2 0 0 0 1.2-1l1-13M12 12v7M16 12v7" />
        </Svg>
      );
  }
};
