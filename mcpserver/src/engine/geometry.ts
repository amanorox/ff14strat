import type { ArenaShape } from '../types/strategy.js';

/**
 * FF14 / SVG coordinate convention:
 * - Origin (0, 0) = Arena center
 * - +X = East, -X = West
 * - -Y = North, +Y = South
 * - Angles: 0 deg = North (0, -1), clockwise (90 = East, 180 = South, 270 = West)
 */
export function degToRadFF14(deg: number): number {
  return ((deg - 90) * Math.PI) / 180;
}

export function normalizeAngle(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function polarToCartesian(
  cx: number,
  cy: number,
  r: number,
  angleDeg: number
): { x: number; y: number } {
  const rad = degToRadFF14(angleDeg);
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

export function angleBetweenPoints(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const rad = Math.atan2(y2 - y1, x2 - x1);
  return ((rad * 180) / Math.PI + 90 + 360) % 360;
}

export function shortestAngleDiff(a: number, b: number): number {
  return ((((b - a) % 360) + 540) % 360) - 180;
}

export function isInsideArena(
  x: number,
  y: number,
  shape: ArenaShape,
  radius: number,
  tolerance = 0.5
): boolean {
  if (shape === 'circle') {
    return Math.hypot(x, y) <= radius + tolerance;
  }
  return Math.abs(x) <= radius + tolerance && Math.abs(y) <= radius + tolerance;
}

/**
 * Hit-testing helpers for FF14 AoE shapes (all in world meters).
 */
export function isPointInCircle(
  px: number,
  py: number,
  cx: number,
  cy: number,
  radius: number,
  tolerance = 0
): boolean {
  return Math.hypot(px - cx, py - cy) <= radius + tolerance;
}

export function isPointInDonut(
  px: number,
  py: number,
  cx: number,
  cy: number,
  innerRadius: number,
  outerRadius: number,
  tolerance = 0
): boolean {
  const d = Math.hypot(px - cx, py - cy);
  return d >= innerRadius - tolerance && d <= outerRadius + tolerance;
}

export function isPointInCone(
  px: number,
  py: number,
  cx: number,
  cy: number,
  radius: number,
  centerAngleDeg: number,
  spreadAngleDeg: number,
  tolerance = 0
): boolean {
  const d = Math.hypot(px - cx, py - cy);
  if (d > radius + tolerance) return false;
  if (d < 1e-6) return true;
  const ptAngle = angleBetweenPoints(cx, cy, px, py);
  const diff = Math.abs(shortestAngleDiff(centerAngleDeg, ptAngle));
  return diff <= spreadAngleDeg / 2 + 0.25;
}

export function isPointInLineAoe(
  px: number,
  py: number,
  ox: number,
  oy: number,
  angleDeg: number,
  width: number,
  length: number,
  tolerance = 0
): boolean {
  const rad = degToRadFF14(angleDeg);
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const dx = px - ox;
  const dy = py - oy;
  const along = dx * ux + dy * uy;
  const perp = Math.abs(-dx * uy + dy * ux);
  return along >= -tolerance && along <= length + tolerance && perp <= width / 2 + tolerance;
}

export function isPointInCrossAoe(
  px: number,
  py: number,
  cx: number,
  cy: number,
  angleDeg: number,
  width: number,
  length: number,
  tolerance = 0
): boolean {
  const halfLen = length / 2;
  const halfW = width / 2;
  const checkBar = (barAngle: number): boolean => {
    const rad = degToRadFF14(barAngle);
    const ux = Math.cos(rad);
    const uy = Math.sin(rad);
    const dx = px - cx;
    const dy = py - cy;
    const along = Math.abs(dx * ux + dy * uy);
    const perp = Math.abs(-dx * uy + dy * ux);
    return along <= halfLen + tolerance && perp <= halfW + tolerance;
  };
  return checkBar(angleDeg) || checkBar(angleDeg + 90);
}

/**
 * SVG path helpers (used by standalone SVG preview renderer).
 */
export function describeConePath(
  cx: number,
  cy: number,
  radius: number,
  centerAngleDeg: number,
  spreadAngleDeg: number
): string {
  const clampedSpread = Math.max(1, Math.min(359.9, spreadAngleDeg));
  const startAngle = centerAngleDeg - clampedSpread / 2;
  const endAngle = centerAngleDeg + clampedSpread / 2;
  const start = polarToCartesian(cx, cy, radius, startAngle);
  const end = polarToCartesian(cx, cy, radius, endAngle);
  const largeArc = clampedSpread > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${start.x} ${start.y} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x} ${end.y} Z`;
}

export function describeDonutPath(
  cx: number,
  cy: number,
  innerR: number,
  outerR: number
): string {
  const rOut = Math.max(outerR, innerR + 0.1);
  const rIn = Math.max(0.1, innerR);
  return [
    `M ${cx - rOut} ${cy}`,
    `a ${rOut} ${rOut} 0 1 0 ${rOut * 2} 0`,
    `a ${rOut} ${rOut} 0 1 0 ${-rOut * 2} 0`,
    `M ${cx - rIn} ${cy}`,
    `a ${rIn} ${rIn} 0 1 1 ${rIn * 2} 0`,
    `a ${rIn} ${rIn} 0 1 1 ${-rIn * 2} 0`,
    'Z',
  ].join(' ');
}

export interface KnockbackCalculationInput {
  px: number;
  py: number;
  sx: number;
  sy: number;
  distance: number;
  direction?: 'radial' | 'linear';
  angleDeg?: number;
  arenaShape?: ArenaShape;
  arenaRadius?: number;
}

export interface KnockbackCalculationResult {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  pushAngleDeg: number;
  distance: number;
  fallsOffArena: boolean;
}

export function calculateKnockbackLanding(
  input: KnockbackCalculationInput
): KnockbackCalculationResult {
  const direction = input.direction ?? 'radial';
  let pushAngleDeg: number;
  if (direction === 'linear') {
    pushAngleDeg = normalizeAngle(input.angleDeg ?? 180);
  } else {
    const distFromSource = Math.hypot(input.px - input.sx, input.py - input.sy);
    if (distFromSource < 1e-6) {
      pushAngleDeg = normalizeAngle(input.angleDeg ?? 180);
    } else {
      pushAngleDeg = angleBetweenPoints(input.sx, input.sy, input.px, input.py);
    }
  }

  const dest = polarToCartesian(input.px, input.py, input.distance, pushAngleDeg);
  const arenaShape = input.arenaShape ?? 'circle';
  const arenaRadius = input.arenaRadius ?? 20;
  const fallsOffArena = !isInsideArena(dest.x, dest.y, arenaShape, arenaRadius, 0);

  return {
    startX: round2(input.px),
    startY: round2(input.py),
    endX: round2(dest.x),
    endY: round2(dest.y),
    pushAngleDeg: round2(pushAngleDeg),
    distance: round2(input.distance),
    fallsOffArena,
  };
}

export type FormationKind =
  | 'clock8'
  | 'light_parties'
  | 'pairs'
  | 'grid4x4'
  | 'boss_uptime'
  | 'line_spread';

export interface FormationOptions {
  formation: FormationKind;
  radius?: number;
  cx?: number;
  cy?: number;
  startAngleDeg?: number;
  actorIds?: string[];
  /** Used by light_parties: 'east_west' (default) or 'north_south' */
  splitAxis?: 'east_west' | 'north_south';
  /** Spread radius inside a stack group (default 1.5m) */
  groupSpread?: number;
  /** Used by line_spread: direction angle in degrees (default 90 = East) */
  lineAngleDeg?: number;
  /** Used by line_spread: total width/span of the line in meters (default 12) */
  span?: number;
}

export function calculateFormationPositions(
  opts: FormationOptions
): Record<string, { x: number; y: number; note?: string }> {
  const cx = opts.cx ?? 0;
  const cy = opts.cy ?? 0;

  switch (opts.formation) {
    case 'clock8': {
      const r = opts.radius ?? 14.5;
      const startAngle = opts.startAngleDeg ?? 0;
      const defaultOrder = ['MT', 'D4', 'ST', 'D2', 'H2', 'D1', 'H1', 'D3'];
      const ids = opts.actorIds && opts.actorIds.length > 0 ? opts.actorIds : defaultOrder;
      const stepDeg = 360 / ids.length;
      const out: Record<string, { x: number; y: number; note?: string }> = {};
      ids.forEach((id, i) => {
        const ang = normalizeAngle(startAngle + i * stepDeg);
        const pt = polarToCartesian(cx, cy, r, ang);
        out[id] = { x: round2(pt.x), y: round2(pt.y), note: `${round2(ang)}°` };
      });
      return out;
    }

    case 'light_parties': {
      const r = opts.radius ?? 10;
      const spread = opts.groupSpread ?? 1.4;
      const axis = opts.splitAxis ?? 'east_west';
      const mtCenter = axis === 'east_west' ? { x: cx - r, y: cy } : { x: cx, y: cy - r };
      const stCenter = axis === 'east_west' ? { x: cx + r, y: cy } : { x: cx, y: cy + r };
      const offsets = [
        { dx: 0, dy: -spread },
        { dx: -spread, dy: 0 },
        { dx: spread, dy: 0 },
        { dx: 0, dy: spread },
      ];
      const mtGroup = ['MT', 'H1', 'D1', 'D3'];
      const stGroup = ['ST', 'H2', 'D2', 'D4'];
      const out: Record<string, { x: number; y: number; note?: string }> = {};
      mtGroup.forEach((id, i) => {
        out[id] = {
          x: round2(mtCenter.x + offsets[i].dx),
          y: round2(mtCenter.y + offsets[i].dy),
          note: 'MT組',
        };
      });
      stGroup.forEach((id, i) => {
        out[id] = {
          x: round2(stCenter.x + offsets[i].dx),
          y: round2(stCenter.y + offsets[i].dy),
          note: 'ST組',
        };
      });
      return out;
    }

    case 'pairs': {
      const r = opts.radius ?? 11;
      const spread = opts.groupSpread ?? 1.2;
      const startAngle = opts.startAngleDeg ?? 0;
      const pairGroups: Array<[string, string]> = [
        ['MT', 'D3'],
        ['ST', 'D4'],
        ['H2', 'D2'],
        ['H1', 'D1'],
      ];
      const out: Record<string, { x: number; y: number; note?: string }> = {};
      pairGroups.forEach(([a, b], idx) => {
        const ang = normalizeAngle(startAngle + idx * 90);
        const center = polarToCartesian(cx, cy, r, ang);
        const p1 = polarToCartesian(center.x, center.y, spread / 2, ang - 90);
        const p2 = polarToCartesian(center.x, center.y, spread / 2, ang + 90);
        out[a] = { x: round2(p1.x), y: round2(p1.y), note: `Pair ${idx + 1} (${round2(ang)}°)` };
        out[b] = { x: round2(p2.x), y: round2(p2.y), note: `Pair ${idx + 1} (${round2(ang)}°)` };
      });
      return out;
    }

    case 'grid4x4': {
      const r = opts.radius ?? 20;
      const cellSize = (r * 2) / 4;
      const centers = [-1.5, -0.5, 0.5, 1.5].map((k) => k * cellSize);
      const colLabels = ['W2', 'W1', 'E1', 'E2'];
      const rowLabels = ['N2', 'N1', 'S1', 'S2'];
      const out: Record<string, { x: number; y: number; note?: string }> = {};
      for (let row = 0; row < 4; row++) {
        for (let col = 0; col < 4; col++) {
          const key = `r${row}c${col}`;
          out[key] = {
            x: round2(cx + centers[col]),
            y: round2(cy + centers[row]),
            note: `${rowLabels[row]}-${colLabels[col]}`,
          };
        }
      }
      return out;
    }

    case 'boss_uptime': {
      const r = opts.radius ?? 6;
      const scale = r / 6;
      return {
        BOSS: { x: round2(cx), y: round2(cy), note: '中央・北向き(0°)' },
        MT: { x: round2(cx), y: round2(cy - 6 * scale), note: '北（正面）' },
        ST: { x: round2(cx + 5.5 * scale), y: round2(cy + 2 * scale), note: '東側面寄り' },
        H1: { x: round2(cx - 5.5 * scale), y: round2(cy + 4 * scale), note: '南西' },
        H2: { x: round2(cx + 5.5 * scale), y: round2(cy + 5 * scale), note: '南東' },
        D1: { x: round2(cx - 3.2 * scale), y: round2(cy + 6.2 * scale), note: '背面西寄り' },
        D2: { x: round2(cx + 3.2 * scale), y: round2(cy + 6.2 * scale), note: '背面東寄り' },
        D3: { x: round2(cx - 7.5 * scale), y: round2(cy + 1 * scale), note: '西遠隔' },
        D4: { x: round2(cx + 7.5 * scale), y: round2(cy + 1 * scale), note: '東遠隔' },
      };
    }

    case 'line_spread': {
      const ids =
        opts.actorIds && opts.actorIds.length > 0
          ? opts.actorIds
          : ['MT', 'D1', 'D2', 'ST'];
      const lineAngle = normalizeAngle(opts.lineAngleDeg ?? 90);
      const span = opts.span ?? 12;
      const out: Record<string, { x: number; y: number; note?: string }> = {};
      const count = ids.length;
      ids.forEach((id, idx) => {
        const offset = count === 1 ? 0 : -span / 2 + (span * idx) / (count - 1);
        const pt =
          offset >= 0
            ? polarToCartesian(cx, cy, offset, lineAngle)
            : polarToCartesian(cx, cy, -offset, lineAngle + 180);
        out[id] = {
          x: round2(pt.x),
          y: round2(pt.y),
          note: `index ${idx + 1}/${count}`,
        };
      });
      return out;
    }
  }
}
