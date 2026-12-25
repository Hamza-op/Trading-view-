import {
  DrawingCategory,
  DrawingObject,
  DrawingStyle,
  DrawingTemplate,
  DrawingToolId,
  FibLevelConfig,
  SymbolId,
} from '../data/types';
import { TIMEFRAMES } from '../data/instruments';

export interface DrawingToolDef {
  id: DrawingToolId;
  label: string;
  category: DrawingCategory;
  section?: string;
  requiredPoints: number; // 0 = cursor/instant, -1 = freehand/multi-point (double-click or Esc finishes)
  shortcut?: string;
}

export const DEFAULT_FIB_LEVELS: FibLevelConfig[] = [
  { level: 0, color: '#787B86', visible: true },
  { level: 0.236, color: '#F23645', visible: true },
  { level: 0.382, color: '#FF9800', visible: true },
  { level: 0.5, color: '#089981', visible: true },
  { level: 0.618, color: '#2962FF', visible: true },
  { level: 0.705, color: '#AB47BC', visible: true },
  { level: 0.786, color: '#26C6DA', visible: true },
  { level: 1, color: '#787B86', visible: true },
  { level: 1.272, color: '#2962FF', visible: false },
  { level: 1.618, color: '#FBC02D', visible: true },
];

export const DRAWING_GROUPS: Array<{
  category: DrawingCategory;
  label: string;
  tools: DrawingToolDef[];
}> = [
  {
    category: 'cursors',
    label: 'Cursors',
    tools: [
      { id: 'crosshair', label: 'Cross', category: 'cursors', requiredPoints: 0 },
      { id: 'dot', label: 'Dot', category: 'cursors', requiredPoints: 0 },
      { id: 'arrow_cursor', label: 'Arrow', category: 'cursors', requiredPoints: 0 },
      { id: 'eraser', label: 'Eraser', category: 'cursors', requiredPoints: 0 },
    ],
  },
  {
    category: 'trend',
    label: 'Trend Line Tools',
    tools: [
      { id: 'trend_line', label: 'Trend Line', category: 'trend', section: 'LINES', requiredPoints: 2, shortcut: 'Alt+T' },
      { id: 'ray', label: 'Ray', category: 'trend', section: 'LINES', requiredPoints: 2 },
      { id: 'info_line', label: 'Info Line', category: 'trend', section: 'LINES', requiredPoints: 2 },
      { id: 'extended_line', label: 'Extended Line', category: 'trend', section: 'LINES', requiredPoints: 2 },
      { id: 'trend_angle', label: 'Trend Angle', category: 'trend', section: 'LINES', requiredPoints: 2 },
      { id: 'horizontal_line', label: 'Horizontal Line', category: 'trend', section: 'LINES', requiredPoints: 1, shortcut: 'Alt+H' },
      { id: 'horizontal_ray', label: 'Horizontal Ray', category: 'trend', section: 'LINES', requiredPoints: 1, shortcut: 'Alt+J' },
      { id: 'vertical_line', label: 'Vertical Line', category: 'trend', section: 'LINES', requiredPoints: 1, shortcut: 'Alt+V' },
      { id: 'cross_line', label: 'Cross Line', category: 'trend', section: 'LINES', requiredPoints: 1, shortcut: 'Alt+C' },
      { id: 'parallel_channel', label: 'Parallel Channel', category: 'trend', section: 'CHANNELS', requiredPoints: 3, shortcut: 'Alt+P' },
      { id: 'regression_trend', label: 'Regression Trend', category: 'trend', section: 'CHANNELS', requiredPoints: 2 },
      { id: 'flat_channel', label: 'Flat Top/Bottom', category: 'trend', section: 'CHANNELS', requiredPoints: 3 },
      { id: 'disjoint_channel', label: 'Disjoint Channel', category: 'trend', section: 'CHANNELS', requiredPoints: 3 },
      { id: 'pitchfork', label: 'Pitchfork', category: 'trend', section: 'PITCHFORKS', requiredPoints: 3 },
      { id: 'schiff_pitchfork', label: 'Schiff Pitchfork', category: 'trend', section: 'PITCHFORKS', requiredPoints: 3 },
      { id: 'mod_schiff_pitchfork', label: 'Modified Schiff Pitchfork', category: 'trend', section: 'PITCHFORKS', requiredPoints: 3 },
      { id: 'inside_pitchfork', label: 'Inside Pitchfork', category: 'trend', section: 'PITCHFORKS', requiredPoints: 3 },
    ],
  },
  {
    category: 'fib',
    label: 'Gann and Fibonacci Tools',
    tools: [
      { id: 'fib_retracement', label: 'Fib Retracement', category: 'fib', section: 'FIBONACCI', requiredPoints: 2, shortcut: 'Alt+F' },
      { id: 'fib_extension', label: 'Trend-Based Fib Extension', category: 'fib', section: 'FIBONACCI', requiredPoints: 3 },
      { id: 'fib_channel', label: 'Fib Channel', category: 'fib', section: 'FIBONACCI', requiredPoints: 3 },
      { id: 'fib_time_zone', label: 'Fib Time Zone', category: 'fib', section: 'FIBONACCI', requiredPoints: 2 },
      { id: 'fib_speed_fan', label: 'Fib Speed Resistance Fan', category: 'fib', section: 'FIBONACCI', requiredPoints: 2 },
      { id: 'trend_fib_time', label: 'Trend-Based Fib Time', category: 'fib', section: 'FIBONACCI', requiredPoints: 3 },
      { id: 'fib_circles', label: 'Fib Circles', category: 'fib', section: 'FIBONACCI', requiredPoints: 2 },
      { id: 'fib_spiral', label: 'Fib Spiral', category: 'fib', section: 'FIBONACCI', requiredPoints: 2 },
      { id: 'fib_speed_arcs', label: 'Fib Speed Resistance Arcs', category: 'fib', section: 'FIBONACCI', requiredPoints: 2 },
      { id: 'fib_wedge', label: 'Fib Wedge', category: 'fib', section: 'FIBONACCI', requiredPoints: 3 },
      { id: 'pitchfan', label: 'Pitchfan', category: 'fib', section: 'FIBONACCI', requiredPoints: 3 },
      { id: 'gann_box', label: 'Gann Box', category: 'fib', section: 'GANN', requiredPoints: 2 },
      { id: 'gann_square_fixed', label: 'Gann Square Fixed', category: 'fib', section: 'GANN', requiredPoints: 2 },
      { id: 'gann_square', label: 'Gann Square', category: 'fib', section: 'GANN', requiredPoints: 2 },
      { id: 'gann_fan', label: 'Gann Fan', category: 'fib', section: 'GANN', requiredPoints: 2 },
    ],
  },
  {
    category: 'patterns',
    label: 'Patterns',
    tools: [
      { id: 'xabcd_pattern', label: 'XABCD Pattern', category: 'patterns', section: 'PATTERNS', requiredPoints: 5 },
      { id: 'cypher_pattern', label: 'Cypher Pattern', category: 'patterns', section: 'PATTERNS', requiredPoints: 5 },
      { id: 'head_shoulders', label: 'Head and Shoulders', category: 'patterns', section: 'PATTERNS', requiredPoints: 7 },
      { id: 'abcd_pattern', label: 'ABCD Pattern', category: 'patterns', section: 'PATTERNS', requiredPoints: 4 },
      { id: 'triangle_pattern', label: 'Triangle Pattern', category: 'patterns', section: 'PATTERNS', requiredPoints: 4 },
      { id: 'three_drives', label: 'Three Drives Pattern', category: 'patterns', section: 'PATTERNS', requiredPoints: 7 },
      { id: 'elliott_impulse', label: 'Elliott Impulse Wave (12345)', category: 'patterns', section: 'ELLIOTT WAVES', requiredPoints: 6 },
      { id: 'elliott_correction', label: 'Elliott Correction Wave (ABC)', category: 'patterns', section: 'ELLIOTT WAVES', requiredPoints: 4 },
      { id: 'elliott_triangle', label: 'Elliott Triangle Wave (ABCDE)', category: 'patterns', section: 'ELLIOTT WAVES', requiredPoints: 6 },
      { id: 'elliott_double_combo', label: 'Elliott Double Combo Wave (WXY)', category: 'patterns', section: 'ELLIOTT WAVES', requiredPoints: 4 },
      { id: 'elliott_triple_combo', label: 'Elliott Triple Combo Wave (WXYXZ)', category: 'patterns', section: 'ELLIOTT WAVES', requiredPoints: 6 },
      { id: 'cyclic_lines', label: 'Cyclic Lines', category: 'patterns', section: 'CYCLES', requiredPoints: 2 },
      { id: 'time_cycles', label: 'Time Cycles', category: 'patterns', section: 'CYCLES', requiredPoints: 2 },
      { id: 'sine_line', label: 'Sine Line', category: 'patterns', section: 'CYCLES', requiredPoints: 2 },
    ],
  },
  {
    category: 'forecasting',
    label: 'Projection & Measurement',
    tools: [
      { id: 'long_position', label: 'Long Position', category: 'forecasting', section: 'PROJECTION', requiredPoints: 1, shortcut: 'Alt+L' },
      { id: 'short_position', label: 'Short Position', category: 'forecasting', section: 'PROJECTION', requiredPoints: 1, shortcut: 'Alt+S' },
      { id: 'forecast', label: 'Forecast', category: 'forecasting', section: 'PROJECTION', requiredPoints: 2 },
      { id: 'bars_pattern', label: 'Bars Pattern', category: 'forecasting', section: 'PROJECTION', requiredPoints: 2 },
      { id: 'ghost_feed', label: 'Ghost Feed', category: 'forecasting', section: 'PROJECTION', requiredPoints: 2 },
      { id: 'projection', label: 'Projection', category: 'forecasting', section: 'PROJECTION', requiredPoints: 3 },
      { id: 'anchored_vwap', label: 'Anchored VWAP', category: 'forecasting', section: 'VOLUME-BASED', requiredPoints: 1 },
      { id: 'frvp', label: 'Fixed Range Volume Profile', category: 'forecasting', section: 'VOLUME-BASED', requiredPoints: 2 },
      { id: 'anchored_volume_profile', label: 'Anchored Volume Profile', category: 'forecasting', section: 'VOLUME-BASED', requiredPoints: 1 },
      { id: 'price_range', label: 'Price Range', category: 'forecasting', section: 'MEASURER', requiredPoints: 2 },
      { id: 'date_range', label: 'Date Range', category: 'forecasting', section: 'MEASURER', requiredPoints: 2 },
      { id: 'date_price_range', label: 'Date and Price Range', category: 'forecasting', section: 'MEASURER', requiredPoints: 2 },
    ],
  },
  {
    category: 'shapes',
    label: 'Brushes & Geometric Shapes',
    tools: [
      { id: 'brush', label: 'Brush', category: 'shapes', section: 'BRUSHES', requiredPoints: -1 },
      { id: 'highlighter', label: 'Highlighter', category: 'shapes', section: 'BRUSHES', requiredPoints: -1 },
      { id: 'arrow_marker', label: 'Arrow Marker', category: 'shapes', section: 'ARROWS', requiredPoints: 2 },
      { id: 'arrow', label: 'Arrow', category: 'shapes', section: 'ARROWS', requiredPoints: 2 },
      { id: 'arrow_mark_up', label: 'Arrow Mark Up', category: 'shapes', section: 'ARROWS', requiredPoints: 1 },
      { id: 'arrow_mark_down', label: 'Arrow Mark Down', category: 'shapes', section: 'ARROWS', requiredPoints: 1 },
      { id: 'rectangle', label: 'Rectangle (OB / FVG)', category: 'shapes', section: 'SHAPES', requiredPoints: 2, shortcut: 'Alt+R' },
      { id: 'rotated_rectangle', label: 'Rotated Rectangle', category: 'shapes', section: 'SHAPES', requiredPoints: 3 },
      { id: 'path', label: 'Path', category: 'shapes', section: 'SHAPES', requiredPoints: -1 },
      { id: 'circle', label: 'Circle', category: 'shapes', section: 'SHAPES', requiredPoints: 2 },
      { id: 'ellipse', label: 'Ellipse', category: 'shapes', section: 'SHAPES', requiredPoints: 2 },
      { id: 'polyline', label: 'Polyline', category: 'shapes', section: 'SHAPES', requiredPoints: -1 },
      { id: 'triangle', label: 'Triangle', category: 'shapes', section: 'SHAPES', requiredPoints: 3 },
      { id: 'arc', label: 'Arc', category: 'shapes', section: 'SHAPES', requiredPoints: 3 },
      { id: 'curve', label: 'Curve', category: 'shapes', section: 'SHAPES', requiredPoints: 3 },
      { id: 'double_curve', label: 'Double Curve', category: 'shapes', section: 'SHAPES', requiredPoints: 4 },
    ],
  },
  {
    category: 'annotations',
    label: 'Annotation Tools',
    tools: [
      { id: 'text', label: 'Text', category: 'annotations', section: 'TEXT', requiredPoints: 1 },
      { id: 'anchored_text', label: 'Anchored Text', category: 'annotations', section: 'TEXT', requiredPoints: 1 },
      { id: 'note', label: 'Note', category: 'annotations', section: 'TEXT', requiredPoints: 1 },
      { id: 'price_note', label: 'Price Note', category: 'annotations', section: 'TEXT', requiredPoints: 2 },
      { id: 'pin', label: 'Pin', category: 'annotations', section: 'TEXT', requiredPoints: 1 },
      { id: 'callout', label: 'Callout', category: 'annotations', section: 'TEXT', requiredPoints: 2 },
      { id: 'comment', label: 'Comment', category: 'annotations', section: 'TEXT', requiredPoints: 1 },
      { id: 'price_label', label: 'Price Label', category: 'annotations', section: 'TEXT', requiredPoints: 1 },
      { id: 'signpost', label: 'Signpost', category: 'annotations', section: 'TEXT', requiredPoints: 1 },
      { id: 'flag_mark', label: 'Flag Mark', category: 'annotations', section: 'TEXT', requiredPoints: 1 },
    ],
  },
];

export const ALL_DRAWING_TOOLS: Record<DrawingToolId, DrawingToolDef> = (() => {
  const map = {} as Record<DrawingToolId, DrawingToolDef>;
  for (const g of DRAWING_GROUPS) {
    for (const t of g.tools) map[t.id] = t;
  }
  map.measure = { id: 'measure', label: 'Measure (Ruler)', category: 'forecasting', requiredPoints: 2, shortcut: 'Shift+Click' };
  map.zoom_in = { id: 'zoom_in', label: 'Zoom In', category: 'cursors', requiredPoints: 2 };
  return map;
})();

export const DEFAULT_FAVORITE_TOOLS: DrawingToolId[] = [
  'trend_line',
  'horizontal_line',
  'fib_retracement',
  'rectangle',
  'long_position',
  'short_position',
  'frvp',
  'text',
];

export const DEFAULT_DRAWING_TEMPLATES: DrawingTemplate[] = [
  {
    id: 'tpl_bull_fvg',
    name: 'Bullish FVG',
    tool: 'rectangle',
    style: {
      strokeColor: '#089981',
      fillColor: '#089981',
      fillOpacity: 0.18,
      lineWidth: 1,
      lineStyle: 'solid',
      showMidline: true,
      extendRight: true,
    },
  },
  {
    id: 'tpl_bear_ob',
    name: 'Bearish Order Block',
    tool: 'rectangle',
    style: {
      strokeColor: '#F23645',
      fillColor: '#F23645',
      fillOpacity: 0.2,
      lineWidth: 1,
      lineStyle: 'solid',
      showMidline: true,
      extendRight: true,
    },
  },
  {
    id: 'tpl_liq_sweep',
    name: 'Liquidity Sweep',
    tool: 'horizontal_line',
    style: {
      strokeColor: '#FBC02D',
      fillColor: '#FBC02D',
      fillOpacity: 0.12,
      lineWidth: 2,
      lineStyle: 'dashed',
    },
  },
  {
    id: 'tpl_golden_pocket',
    name: 'OTE Golden Pocket Fib',
    tool: 'fib_retracement',
    style: {
      strokeColor: '#2962FF',
      fillColor: '#2962FF',
      fillOpacity: 0.12,
      lineWidth: 1,
      lineStyle: 'solid',
      showPrices: true,
      fibLevels: [
        { level: 0, color: '#787B86', visible: true },
        { level: 0.5, color: '#089981', visible: true },
        { level: 0.618, color: '#FBC02D', visible: true },
        { level: 0.705, color: '#2962FF', visible: true },
        { level: 0.786, color: '#AB47BC', visible: true },
        { level: 1, color: '#787B86', visible: true },
      ],
    },
  },
  {
    id: 'tpl_msnr_av',
    name: 'MSNR Fresh A/V Body Line',
    tool: 'horizontal_ray',
    style: {
      strokeColor: '#089981',
      fillColor: '#089981',
      fillOpacity: 0.12,
      lineWidth: 2,
      lineStyle: 'solid',
    },
  },
  {
    id: 'tpl_msnr_qml',
    name: 'MSNR Quasimodo (QML)',
    tool: 'horizontal_ray',
    style: {
      strokeColor: '#FBC02D',
      fillColor: '#FBC02D',
      fillOpacity: 0.14,
      lineWidth: 2,
      lineStyle: 'dashed',
    },
  },
  {
    id: 'tpl_crt_box',
    name: 'CRT Range Box (CRH/50%/CRL)',
    tool: 'rectangle',
    style: {
      strokeColor: '#29B6F6',
      fillColor: '#29B6F6',
      fillOpacity: 0.1,
      lineWidth: 1,
      lineStyle: 'dashed',
      showMidline: true,
      extendRight: true,
    },
  },
  {
    id: 'tpl_lit_idm',
    name: 'LIT Inducement (IDM $$$)',
    tool: 'horizontal_line',
    style: {
      strokeColor: '#FBC02D',
      fillColor: '#FBC02D',
      fillOpacity: 0.12,
      lineWidth: 1,
      lineStyle: 'dotted',
    },
  },
  {
    id: 'tpl_ict_sb_fvg',
    name: 'ICT Silver Bullet FVG',
    tool: 'rectangle',
    style: {
      strokeColor: '#AB47BC',
      fillColor: '#AB47BC',
      fillOpacity: 0.18,
      lineWidth: 1,
      lineStyle: 'solid',
      showMidline: true,
      extendRight: true,
    },
  },
];

export function createDefaultDrawingStyle(
  tool: DrawingToolId,
  accentColor = '#FFB300',
  isLightBg = false
): DrawingStyle {
  if (tool === 'brush') {
    return {
      strokeColor: accentColor,
      strokeOpacity: 1,
      showBorder: true,
      fillColor: accentColor,
      fillOpacity: 0.15,
      showFill: false,
      lineWidth: 2,
      lineStyle: 'solid',
      fontSize: 12,
    };
  }
  if (tool === 'highlighter') {
    return {
      strokeColor: '#FBC02D',
      strokeOpacity: 0.35,
      showBorder: true,
      fillColor: '#FBC02D',
      fillOpacity: 0.35,
      showFill: false,
      lineWidth: 3,
      lineStyle: 'solid',
      fontSize: 12,
    };
  }
  if (tool === 'polyline') {
    return {
      strokeColor: accentColor,
      strokeOpacity: 1,
      showBorder: true,
      fillColor: accentColor,
      fillOpacity: 0.14,
      showFill: false,
      lineWidth: 2,
      lineStyle: 'solid',
      fontSize: 12,
    };
  }
  if (tool === 'rotated_rectangle') {
    return {
      strokeColor: accentColor,
      strokeOpacity: 1,
      showBorder: true,
      fillColor: accentColor,
      fillOpacity: 0.15,
      showFill: true,
      lineWidth: 1,
      lineStyle: 'solid',
      fontSize: 12,
      textColor: isLightBg ? '#1F2937' : '#DBDBDB',
      textAlignH: 'center',
      textAlignV: 'middle',
      showMidline: false,
      midlineColor: accentColor,
      midlineOpacity: 0.85,
      midlineWidth: 1,
      midlineStyle: 'dashed',
    };
  }
  if (tool === 'rectangle') {
    return {
      strokeColor: accentColor,
      strokeOpacity: 1,
      showBorder: true,
      fillColor: accentColor,
      fillOpacity: 0.15,
      showFill: true,
      lineWidth: 1,
      lineStyle: 'solid',
      fontSize: 12,
      textColor: isLightBg ? '#1F2937' : '#DBDBDB',
      textAlignH: 'left',
      textAlignV: 'top',
      showMidline: false,
      midlineColor: accentColor,
      midlineOpacity: 0.85,
      midlineWidth: 1,
      midlineStyle: 'dashed',
      extendRight: false,
    };
  }
  if (
    tool === 'fib_retracement' ||
    tool === 'fib_extension' ||
    tool === 'fib_channel' ||
    tool === 'fib_time_zone' ||
    tool === 'trend_fib_time' ||
    tool === 'fib_circles' ||
    tool === 'fib_spiral' ||
    tool === 'fib_speed_arcs' ||
    tool === 'fib_wedge' ||
    tool === 'pitchfan' ||
    tool === 'gann_square' ||
    tool === 'gann_square_fixed' ||
    tool === 'gann_fan'
  ) {
    return {
      strokeColor: '#787B86',
      strokeOpacity: 1,
      showBorder: true,
      fillColor: accentColor,
      fillOpacity: 0.08,
      showFill: true,
      lineWidth: 1,
      lineStyle: 'solid',
      fontSize: 13,
      showPrices: true,
      showFibTrendline: true,
      fibLabelAlign: 'left',
      fibLabelPosition: 'top',
      fibPercentMode: false,
      reverseFib: false,
      fibLevels: DEFAULT_FIB_LEVELS.map((l) => ({ ...l })),
    };
  }
  if (tool === 'long_position') {
    return {
      strokeColor: '#089981',
      fillColor: '#089981',
      fillOpacity: 0.2,
      lineWidth: 1,
      lineStyle: 'solid',
      fontSize: 11,
    };
  }
  if (tool === 'short_position') {
    return {
      strokeColor: '#F23645',
      fillColor: '#F23645',
      fillOpacity: 0.2,
      lineWidth: 1,
      lineStyle: 'solid',
      fontSize: 11,
    };
  }
  if (tool === 'arrow_mark_up') {
    return {
      strokeColor: '#089981',
      fillColor: '#089981',
      fillOpacity: 0.9,
      lineWidth: 2,
      lineStyle: 'solid',
      fontSize: 12,
    };
  }
  if (tool === 'arrow_mark_down') {
    return {
      strokeColor: '#F23645',
      fillColor: '#F23645',
      fillOpacity: 0.9,
      lineWidth: 2,
      lineStyle: 'solid',
      fontSize: 12,
    };
  }
  if (tool === 'forecast' || tool === 'regression_trend') {
    return {
      strokeColor: '#2962FF',
      fillColor: '#2962FF',
      fillOpacity: 0.12,
      lineWidth: 2,
      lineStyle: 'solid',
      fontSize: 12,
      textColor: isLightBg ? '#1F2937' : '#DBDBDB',
    };
  }
  if (tool === 'anchored_vwap') {
    return {
      strokeColor: '#FBC02D',
      fillColor: '#FBC02D',
      fillOpacity: 0.12,
      lineWidth: 2,
      lineStyle: 'solid',
      fontSize: 11,
    };
  }
  return {
    strokeColor: accentColor,
    fillColor: accentColor,
    fillOpacity: 0.14,
    lineWidth: 2,
    lineStyle: 'solid',
    fontSize: 12,
    textColor: isLightBg ? '#1F2937' : '#DBDBDB',
  };
}

export function cloneDrawingStyle(style: DrawingStyle): DrawingStyle {
  return {
    ...style,
    ...(style.fibLevels ? { fibLevels: style.fibLevels.map((l) => ({ ...l })) } : {}),
  };
}

export function createDrawingObject(
  tool: DrawingToolId,
  symbol: SymbolId,
  points: DrawingObject['points'],
  zIndex: number,
  extra?: Partial<DrawingObject>,
  rememberedStyle?: Partial<DrawingStyle>,
  accentColor?: string,
  isLightBg?: boolean
): DrawingObject {
  const def = ALL_DRAWING_TOOLS[tool];
  const baseStyle = createDefaultDrawingStyle(tool, accentColor, isLightBg);
  const mergedStyle: DrawingStyle = cloneDrawingStyle({
    ...baseStyle,
    ...(rememberedStyle ?? {}),
    ...(extra?.style ?? {}),
  });
  return {
    id: `drw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    symbol,
    tool,
    name: def?.label || tool,
    points,
    text:
      tool === 'comment'
        ? 'Comment'
        : tool === 'pin'
        ? 'Pin'
        : tool === 'text' || tool === 'anchored_text' || tool === 'note' || tool === 'callout' || tool === 'signpost'
        ? 'Analysis Note'
        : undefined,
    visible: true,
    locked: false,
    zIndex,
    visibleTimeframes: [...TIMEFRAMES],
    createdAt: Date.now(),
    ...extra,
    style: mergedStyle,
  };
}
