/**
 * FF14 convention:
 * 0 deg = North (0, -1)
 * 90 deg = East (1, 0)
 * 180 deg = South (0, 1)
 * 270 deg = West (-1, 0)
 */
export function degToRadFF14(deg: number): number {
  return ((deg - 90) * Math.PI) / 180;
}

export function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number): { x: number; y: number } {
  const rad = degToRadFF14(angleDeg);
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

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

export function describeArcPath(
  cx: number,
  cy: number,
  radius: number,
  startAngleDeg: number,
  endAngleDeg: number
): string {
  const start = polarToCartesian(cx, cy, radius, startAngleDeg);
  const end = polarToCartesian(cx, cy, radius, endAngleDeg);
  const sweep = (((endAngleDeg - startAngleDeg) % 360) + 360) % 360;
  const largeArc = sweep > 180 ? 1 : 0;
  return `M ${start.x} ${start.y} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x} ${end.y}`;
}

export function angleBetweenPoints(x1: number, y1: number, x2: number, y2: number): number {
  const rad = Math.atan2(y2 - y1, x2 - x1);
  return ((rad * 180) / Math.PI + 90 + 360) % 360;
}
