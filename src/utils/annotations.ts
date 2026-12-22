import {
  AnnotationShapeKind,
  CanvasAnnotation,
  ShapeAnnotation,
  TextAnnotation,
} from '../types/strategy';

export type PlacementTool =
  | null
  | { kind: 'shape'; shape: AnnotationShapeKind }
  | { kind: 'text' };

export const ANNOTATION_SHAPE_OPTIONS: Array<{
  shape: AnnotationShapeKind;
  label: string;
  shortLabel: string;
}> = [
  { shape: 'circle', label: '円 (○)', shortLabel: '○' },
  { shape: 'triangle', label: '三角 (△)', shortLabel: '△' },
  { shape: 'square', label: '四角 (□)', shortLabel: '□' },
  { shape: 'arrow', label: '矢印 (↑)', shortLabel: '→' },
  { shape: 'line', label: '直線 (│)', shortLabel: '／' },
  { shape: 'diamond', label: 'ひし形 (◇)', shortLabel: '◇' },
  { shape: 'cross', label: 'バツ (✕)', shortLabel: '✕' },
];

export const ANNOTATION_FONT_OPTIONS: Array<{
  label: string;
  value: string;
}> = [
  { label: 'ゴシック体 (標準)', value: "'Yu Gothic UI', 'Meiryo', 'Hiragino Sans', sans-serif" },
  { label: '明朝体 (セリフ)', value: "'Yu Mincho', 'MS PMincho', 'Hiragino Mincho ProN', serif" },
  {
    label: '丸ゴシック',
    value: "'Hiragino Maru Gothic ProN', 'HGMaruGothicMPRO', ui-rounded, sans-serif",
  },
  { label: '等幅 (モノスペース)', value: "'Consolas', 'MS Gothic', ui-monospace, monospace" },
  { label: '太字インパクト', value: "'Impact', 'Arial Black', 'Yu Gothic UI', sans-serif" },
  { label: '手書き風', value: "'Segoe Print', 'Comic Sans MS', cursive" },
];

export const ANNOTATION_COLOR_PRESETS = [
  '#f8fafc', // white
  '#facc15', // yellow
  '#fb923c', // orange
  '#f43f5e', // rose/red
  '#38bdf8', // sky
  '#22c55e', // green
  '#c084fc', // purple
  '#f472b6', // pink
];

export function createDefaultShapeAnnotation(
  shape: AnnotationShapeKind,
  x = 0,
  y = 0
): ShapeAnnotation {
  const id = `shape-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  const isLinear = shape === 'arrow' || shape === 'line';
  return {
    id,
    kind: 'shape',
    shape,
    x: Math.round(x * 10) / 10,
    y: Math.round(y * 10) / 10,
    width: isLinear ? 2.4 : 5,
    height: isLinear ? 8 : 5,
    rotation: shape === 'arrow' ? 90 : 0, // arrow defaults to pointing East (→)
    color: shape === 'cross' ? '#f43f5e' : '#38bdf8',
    fillColor: shape === 'cross' ? '#f43f5e' : '#38bdf8',
    fillOpacity: shape === 'arrow' ? 0.85 : isLinear || shape === 'cross' ? 0 : 0.18,
    strokeWidth: 0.35,
    opacity: 1,
    dashed: false,
  };
}

export function createDefaultTextAnnotation(x = 0, y = 0): TextAnnotation {
  const id = `text-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  return {
    id,
    kind: 'text',
    x: Math.round(x * 10) / 10,
    y: Math.round(y * 10) / 10,
    rotation: 0,
    text: 'テキスト',
    fontFamily: ANNOTATION_FONT_OPTIONS[0].value,
    fontSize: 18,
    fontWeight: 'bold',
    color: '#f8fafc',
    backgroundColor: '#0f172a',
    backgroundOpacity: 0.72,
    opacity: 1,
  };
}

export function isAnnotationVisibleAt(ann: CanvasAnnotation, time: number): boolean {
  if (ann.startTime !== undefined && time < ann.startTime - 1e-6) return false;
  if (ann.endTime !== undefined && time > ann.endTime + 1e-6) return false;
  return true;
}

/**
 * Estimate SVG world-unit bounding box (width, height) for a TextAnnotation.
 */
export function estimateTextBox(ann: TextAnnotation): {
  width: number;
  height: number;
  lineHeight: number;
  svgFontSize: number;
  lines: string[];
} {
  const svgFontSize = Math.max(0.6, ann.fontSize * 0.1);
  const lineHeight = svgFontSize * 1.25;
  const rawLines = (ann.text || ' ').split('\n');
  const lines = rawLines.length > 0 ? rawLines : [' '];

  let maxUnits = 1;
  for (const line of lines) {
    let units = 0;
    for (const ch of line) {
      // CJK / full-width chars are roughly 1.0em, ASCII chars ~0.6em
      units += ch.charCodeAt(0) > 0xff ? 1.02 : 0.62;
    }
    if (units > maxUnits) maxUnits = units;
  }

  const padX = svgFontSize * 0.55;
  const padY = svgFontSize * 0.35;
  const width = Math.max(svgFontSize * 1.8, maxUnits * svgFontSize + padX * 2);
  const height = Math.max(lineHeight + padY * 2, lines.length * lineHeight + padY * 2);
  return { width, height, lineHeight, svgFontSize, lines };
}
