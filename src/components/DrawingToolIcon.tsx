import React from 'react';
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  Brush,
  Calendar,
  Circle,
  Compass,
  Crosshair,
  Eraser,
  Flag,
  GitFork,
  Grid,
  Highlighter,
  MessageSquare,
  Minus,
  MousePointer2,
  MoveDiagonal,
  MoveHorizontal,
  MoveVertical,
  PenTool,
  Plus,
  Ruler,
  SlidersHorizontal,
  Square,
  StickyNote,
  Tag,
  TrendingDown,
  TrendingUp,
  Triangle,
  Type,
  Waves,
  ZoomIn,
} from 'lucide-react';
import { DrawingToolId } from '../data/types';

interface Props {
  tool: DrawingToolId;
  className?: string;
}

export const DrawingToolIcon: React.FC<Props> = ({ tool, className = 'w-4 h-4' }) => {
  switch (tool) {
    // Cursors
    case 'crosshair':
      return <Crosshair className={className} strokeWidth={1.7} />;
    case 'dot':
      return <Circle className={`${className} scale-50 fill-current`} strokeWidth={2} />;
    case 'arrow_cursor':
      return <MousePointer2 className={className} strokeWidth={1.7} />;
    case 'eraser':
      return <Eraser className={className} strokeWidth={1.7} />;

    // Trend Line Tools
    case 'trend_line':
    case 'ray':
    case 'extended_line':
      return <MoveDiagonal className={className} strokeWidth={1.7} />;
    case 'info_line':
      return <TrendingUp className={className} strokeWidth={1.7} />;
    case 'trend_angle':
      return <Compass className={className} strokeWidth={1.7} />;
    case 'horizontal_line':
      return <Minus className={className} strokeWidth={2} />;
    case 'horizontal_ray':
      return <MoveHorizontal className={className} strokeWidth={1.7} />;
    case 'vertical_line':
      return <MoveVertical className={className} strokeWidth={1.7} />;
    case 'cross_line':
      return <Plus className={className} strokeWidth={1.7} />;
    case 'parallel_channel':
    case 'flat_channel':
    case 'disjoint_channel':
      return <SlidersHorizontal className={className} strokeWidth={1.7} />;
    case 'pitchfork':
    case 'schiff_pitchfork':
    case 'mod_schiff_pitchfork':
      return <GitFork className={className} strokeWidth={1.7} />;

    // Fib & Gann
    case 'fib_retracement':
    case 'fib_extension':
    case 'fib_channel':
      return <SlidersHorizontal className={className} strokeWidth={1.7} />;
    case 'fib_time_zone':
    case 'fib_speed_fan':
    case 'gann_box':
    case 'gann_fan':
      return <Grid className={className} strokeWidth={1.7} />;

    // Patterns & Cycles
    case 'xabcd_pattern':
    case 'abcd_pattern':
    case 'head_shoulders':
    case 'triangle_pattern':
      return <Activity className={className} strokeWidth={1.7} />;
    case 'elliott_impulse':
    case 'elliott_correction':
    case 'cyclic_lines':
    case 'time_cycles':
      return <Waves className={className} strokeWidth={1.7} />;

    // Forecasting, Measurement & Volume
    case 'long_position':
      return <TrendingUp className={`${className} text-[#089981]`} strokeWidth={1.8} />;
    case 'short_position':
      return <TrendingDown className={`${className} text-[#F23645]`} strokeWidth={1.8} />;
    case 'frvp':
      return <BarChart3 className={className} strokeWidth={1.7} />;
    case 'anchored_vwap':
      return <Activity className={className} strokeWidth={1.7} />;
    case 'price_range':
    case 'date_price_range':
    case 'measure':
      return <Ruler className={className} strokeWidth={1.7} />;
    case 'date_range':
      return <Calendar className={className} strokeWidth={1.7} />;
    case 'bars_pattern':
    case 'ghost_feed':
      return <BarChart3 className={className} strokeWidth={1.7} />;

    // Shapes & Brushes
    case 'rectangle':
    case 'rotated_rectangle':
      return <Square className={className} strokeWidth={1.7} />;
    case 'circle':
    case 'ellipse':
      return <Circle className={className} strokeWidth={1.7} />;
    case 'triangle':
      return <Triangle className={className} strokeWidth={1.7} />;
    case 'arrow':
    case 'arrow_marker':
      return <ArrowUpRight className={className} strokeWidth={1.8} />;
    case 'brush':
      return <Brush className={className} strokeWidth={1.7} />;
    case 'highlighter':
      return <Highlighter className={className} strokeWidth={1.7} />;
    case 'path':
    case 'polyline':
    case 'curve':
    case 'arc':
      return <PenTool className={className} strokeWidth={1.7} />;

    // Annotations
    case 'text':
    case 'anchored_text':
      return <Type className={className} strokeWidth={1.7} />;
    case 'note':
    case 'price_note':
      return <StickyNote className={className} strokeWidth={1.7} />;
    case 'callout':
    case 'signpost':
      return <MessageSquare className={className} strokeWidth={1.7} />;
    case 'price_label':
      return <Tag className={className} strokeWidth={1.7} />;
    case 'flag_mark':
      return <Flag className={className} strokeWidth={1.7} />;

    case 'zoom_in':
      return <ZoomIn className={className} strokeWidth={1.7} />;
    default:
      return <MoveDiagonal className={className} strokeWidth={1.7} />;
  }
};
