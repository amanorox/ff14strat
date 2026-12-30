import {
  getActorColor,
  type CanvasAnnotation,
  type StrategyPlan,
} from '../types/strategy.js';
import {
  angleBetweenPoints,
  describeConePath,
  describeDonutPath,
  isPointInCircle,
  polarToCartesian,
  round2,
} from './geometry.js';
import { evaluateFrame, type EvaluatedActor } from './interpolate.js';

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function isAnnotationVisibleAt(ann: CanvasAnnotation, time: number): boolean {
  if (ann.startTime !== undefined && time < ann.startTime - 1e-6) return false;
  if (ann.endTime !== undefined && time > ann.endTime + 1e-6) return false;
  return true;
}

function resolveCoord(
  actors: Record<string, EvaluatedActor>,
  actorId?: string,
  x?: number,
  y?: number
): { x: number; y: number } | null {
  if (actorId && actors[actorId]) {
    return { x: actors[actorId].x, y: actors[actorId].y };
  }
  if (typeof x === 'number' && typeof y === 'number') {
    return { x, y };
  }
  return null;
}

/**
 * Renders a lightweight, self-contained SVG preview of the arena at a specific timestamp.
 */
export function renderFrameSvg(
  plan: StrategyPlan,
  time: number,
  options?: { sizePx?: number; showCoordinates?: boolean }
): string {
  const clampedTime = Math.max(0, Math.min(plan.duration, time));
  const frame = evaluateFrame(plan, clampedTime);
  const R = plan.arena.radius;
  const pad = Math.max(5, R * 0.25);
  const sizePx = options?.sizePx ?? 720;
  const viewMin = -(R + pad);
  const viewSpan = (R + pad) * 2;
  const lines: string[] = [];

  lines.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${sizePx}" height="${sizePx}" viewBox="${viewMin} ${viewMin} ${viewSpan} ${viewSpan}" style="background:#0b1120;font-family:'Yu Gothic UI','Meiryo',sans-serif">`
  );

  // Arena base
  if (plan.arena.shape === 'circle') {
    lines.push(
      `  <circle cx="0" cy="0" r="${R}" fill="#1e293b" stroke="#64748b" stroke-width="0.35" />`
    );
  } else {
    lines.push(
      `  <rect x="${-R}" y="${-R}" width="${R * 2}" height="${R * 2}" fill="#1e293b" stroke="#64748b" stroke-width="0.35" />`
    );
  }

  // Arena floor pattern
  const pat = plan.arena.pattern;
  if (pat === 'radial8' || pat === 'rings') {
    for (const frac of [0.33, 0.66]) {
      lines.push(
        `  <circle cx="0" cy="0" r="${round2(R * frac)}" fill="none" stroke="#334155" stroke-width="0.16" stroke-dasharray="0.6 0.6" />`
      );
    }
    const rays = pat === 'radial8' ? [0, 45, 90, 135] : [0, 90];
    for (const deg of rays) {
      const p1 = polarToCartesian(0, 0, R, deg);
      const p2 = polarToCartesian(0, 0, R, deg + 180);
      lines.push(
        `  <line x1="${round2(p1.x)}" y1="${round2(p1.y)}" x2="${round2(p2.x)}" y2="${round2(p2.y)}" stroke="#334155" stroke-width="0.14" />`
      );
    }
  } else if (pat === 'tiles4x4') {
    const step = (R * 2) / 4;
    for (let i = 1; i < 4; i++) {
      const pos = round2(-R + i * step);
      lines.push(
        `  <line x1="${pos}" y1="${-R}" x2="${pos}" y2="${R}" stroke="#334155" stroke-width="0.18" />`
      );
      lines.push(
        `  <line x1="${-R}" y1="${pos}" x2="${R}" y2="${pos}" stroke="#334155" stroke-width="0.18" />`
      );
    }
  } else if (pat === 'grid') {
    for (let pos = -Math.floor(R / 5) * 5; pos <= R; pos += 5) {
      lines.push(
        `  <line x1="${pos}" y1="${-R}" x2="${pos}" y2="${R}" stroke="#334155" stroke-width="0.14" />`
      );
      lines.push(
        `  <line x1="${-R}" y1="${pos}" x2="${R}" y2="${pos}" stroke="#334155" stroke-width="0.14" />`
      );
    }
  }

  // Compass labels
  lines.push(
    `  <text x="0" y="${round2(-R - 1.4)}" fill="#94a3b8" font-size="1.6" font-weight="bold" text-anchor="middle">N (0°)</text>`,
    `  <text x="${round2(R + 1.8)}" y="0.5" fill="#94a3b8" font-size="1.4" text-anchor="middle">E</text>`,
    `  <text x="0" y="${round2(R + 2.4)}" fill="#94a3b8" font-size="1.4" text-anchor="middle">S</text>`,
    `  <text x="${round2(-R - 1.8)}" y="0.5" fill="#94a3b8" font-size="1.4" text-anchor="middle">W</text>`
  );

  // Field markers
  for (const mk of plan.arena.markers) {
    if (mk.shape === 'square') {
      lines.push(
        `  <rect x="${round2(mk.x - 1.25)}" y="${round2(mk.y - 1.25)}" width="2.5" height="2.5" rx="0.3" fill="${escapeXml(mk.color)}" fill-opacity="0.18" stroke="${escapeXml(mk.color)}" stroke-width="0.22" />`
      );
    } else {
      lines.push(
        `  <circle cx="${mk.x}" cy="${mk.y}" r="1.35" fill="${escapeXml(mk.color)}" fill-opacity="0.18" stroke="${escapeXml(mk.color)}" stroke-width="0.22" />`
      );
    }
    lines.push(
      `  <text x="${mk.x}" y="${round2(mk.y + 0.55)}" fill="${escapeXml(mk.color)}" font-size="1.5" font-weight="bold" text-anchor="middle">${escapeXml(mk.label)}</text>`
    );
  }

  // Active mechanics
  const players = Object.values(frame.actors).filter(
    (a) => a.def.kind === 'player' && a.visible
  );

  for (const { event: m, isResolving } of frame.activeMechanics) {
    const fillOpacity = isResolving ? 0.45 : 0.22;
    switch (m.type) {
      case 'aoe_circle': {
        const pt = resolveCoord(frame.actors, m.targetActorId, m.x, m.y);
        if (!pt) break;
        const color = m.color ?? '#f97316';
        lines.push(
          `  <circle cx="${round2(pt.x)}" cy="${round2(pt.y)}" r="${m.radius}" fill="${escapeXml(color)}" fill-opacity="${fillOpacity}" stroke="${escapeXml(color)}" stroke-width="0.25" />`
        );
        break;
      }
      case 'aoe_donut': {
        const pt = resolveCoord(frame.actors, m.targetActorId, m.x, m.y);
        if (!pt) break;
        const color = m.color ?? '#f97316';
        const d = describeDonutPath(round2(pt.x), round2(pt.y), m.innerRadius, m.outerRadius);
        lines.push(
          `  <path d="${d}" fill="${escapeXml(color)}" fill-opacity="${fillOpacity}" fill-rule="evenodd" stroke="${escapeXml(color)}" stroke-width="0.22" />`
        );
        break;
      }
      case 'aoe_cone': {
        const pt = resolveCoord(frame.actors, m.sourceActorId, m.x, m.y);
        if (!pt) break;
        const color = m.color ?? '#f97316';
        const facing = m.sourceActorId ? frame.actors[m.sourceActorId]?.facing ?? 0 : 0;
        const centerAngle = m.useSourceFacing ? facing + (m.angle ?? 0) : (m.angle ?? 0);
        const d = describeConePath(
          round2(pt.x),
          round2(pt.y),
          m.radius,
          centerAngle,
          m.spreadAngle
        );
        lines.push(
          `  <path d="${d}" fill="${escapeXml(color)}" fill-opacity="${fillOpacity}" stroke="${escapeXml(color)}" stroke-width="0.22" />`
        );
        break;
      }
      case 'aoe_line': {
        const pt = resolveCoord(frame.actors, m.sourceActorId, m.x, m.y);
        if (!pt) break;
        const color = m.color ?? '#f97316';
        let angle = m.angle ?? 0;
        if (m.targetActorId && frame.actors[m.targetActorId]) {
          const t = frame.actors[m.targetActorId];
          angle = angleBetweenPoints(pt.x, pt.y, t.x, t.y);
        }
        lines.push(
          `  <g transform="translate(${round2(pt.x)} ${round2(pt.y)}) rotate(${round2(angle)})">`,
          `    <rect x="${round2(-m.width / 2)}" y="${round2(-m.length)}" width="${m.width}" height="${m.length}" fill="${escapeXml(color)}" fill-opacity="${fillOpacity}" stroke="${escapeXml(color)}" stroke-width="0.22" />`,
          `  </g>`
        );
        break;
      }
      case 'aoe_cross': {
        const pt = resolveCoord(frame.actors, m.targetActorId, m.x, m.y);
        if (!pt) break;
        const color = m.color ?? '#f97316';
        const ang = m.angle ?? 0;
        lines.push(
          `  <g transform="translate(${round2(pt.x)} ${round2(pt.y)}) rotate(${round2(ang)})">`,
          `    <rect x="${round2(-m.width / 2)}" y="${round2(-m.length / 2)}" width="${m.width}" height="${m.length}" fill="${escapeXml(color)}" fill-opacity="${fillOpacity}" stroke="${escapeXml(color)}" stroke-width="0.2" />`,
          `    <rect x="${round2(-m.length / 2)}" y="${round2(-m.width / 2)}" width="${m.length}" height="${m.width}" fill="${escapeXml(color)}" fill-opacity="${fillOpacity}" stroke="${escapeXml(color)}" stroke-width="0.2" />`,
          `  </g>`
        );
        break;
      }
      case 'stack': {
        const pt = resolveCoord(frame.actors, m.targetActorId, m.x, m.y);
        if (!pt) break;
        const color = m.color ?? '#facc15';
        lines.push(
          `  <circle cx="${round2(pt.x)}" cy="${round2(pt.y)}" r="${m.radius}" fill="${escapeXml(color)}" fill-opacity="0.16" stroke="${escapeXml(color)}" stroke-width="0.3" stroke-dasharray="1.1 0.6" />`
        );
        break;
      }
      case 'tower': {
        const req = m.requiredCount ?? 1;
        const count = players.filter((p) =>
          isPointInCircle(p.x, p.y, m.x, m.y, m.radius, 0.3)
        ).length;
        const satisfied = count >= req;
        const color = satisfied ? '#38bdf8' : (m.color ?? '#f59e0b');
        lines.push(
          `  <circle cx="${m.x}" cy="${m.y}" r="${m.radius}" fill="${escapeXml(color)}" fill-opacity="0.22" stroke="${escapeXml(color)}" stroke-width="0.3" />`,
          `  <text x="${m.x}" y="${round2(m.y + 0.5)}" fill="${escapeXml(color)}" font-size="1.4" font-weight="bold" text-anchor="middle">${count}/${req}</text>`
        );
        break;
      }
      case 'tether': {
        const from = resolveCoord(frame.actors, m.fromActorId, m.fromX, m.fromY);
        const to = resolveCoord(frame.actors, m.toActorId, m.toX, m.toY);
        if (!from || !to) break;
        const dist = Math.hypot(to.x - from.x, to.y - from.y);
        const isSafe = m.style === 'stretch' && dist >= (m.safeDistance ?? 14);
        const color = isSafe
          ? '#34d399'
          : (m.color ?? (m.style === 'stretch' ? '#c084fc' : '#f43f5e'));
        const dash = m.style === 'dashed' ? ' stroke-dasharray="0.9 0.6"' : '';
        lines.push(
          `  <line x1="${round2(from.x)}" y1="${round2(from.y)}" x2="${round2(to.x)}" y2="${round2(to.y)}" stroke="${escapeXml(color)}" stroke-width="0.35"${dash} />`
        );
        break;
      }
      case 'knockback': {
        const pt = resolveCoord(frame.actors, m.sourceActorId, m.x, m.y);
        if (!pt) break;
        const color = m.color ?? '#38bdf8';
        lines.push(
          `  <circle cx="${round2(pt.x)}" cy="${round2(pt.y)}" r="2.2" fill="none" stroke="${escapeXml(color)}" stroke-width="0.3" stroke-dasharray="0.8 0.5" />`
        );
        break;
      }
      default:
        break;
    }
  }

  // Annotations
  for (const ann of plan.annotations ?? []) {
    if (!isAnnotationVisibleAt(ann, clampedTime)) continue;
    const opacity = ann.opacity ?? 1;
    if (ann.kind === 'shape') {
      const fill = ann.fillColor ?? ann.color;
      const fillOpacity = ann.fillOpacity ?? 0.18;
      const sw = ann.strokeWidth ?? 0.35;
      const dash = ann.dashed ? ' stroke-dasharray="0.9 0.6"' : '';
      lines.push(
        `  <g transform="translate(${ann.x} ${ann.y}) rotate(${ann.rotation})" opacity="${opacity}">`
      );
      if (ann.shape === 'circle') {
        lines.push(
          `    <ellipse cx="0" cy="0" rx="${round2(ann.width / 2)}" ry="${round2(ann.height / 2)}" fill="${escapeXml(fill)}" fill-opacity="${fillOpacity}" stroke="${escapeXml(ann.color)}" stroke-width="${sw}"${dash} />`
        );
      } else if (ann.shape === 'square') {
        lines.push(
          `    <rect x="${round2(-ann.width / 2)}" y="${round2(-ann.height / 2)}" width="${ann.width}" height="${ann.height}" fill="${escapeXml(fill)}" fill-opacity="${fillOpacity}" stroke="${escapeXml(ann.color)}" stroke-width="${sw}"${dash} />`
        );
      } else if (ann.shape === 'arrow') {
        const hw = round2(ann.width / 2);
        const hh = round2(ann.height / 2);
        lines.push(
          `    <line x1="0" y1="${hh}" x2="0" y2="${round2(-hh + hw)}" stroke="${escapeXml(ann.color)}" stroke-width="${sw}"${dash} />`,
          `    <polygon points="0,${-hh} ${-hw},${round2(-hh + hw * 1.4)} ${hw},${round2(-hh + hw * 1.4)}" fill="${escapeXml(fill)}" fill-opacity="${ann.fillOpacity ?? 0.85}" />`
        );
      } else if (ann.shape === 'line') {
        const hh = round2(ann.height / 2);
        lines.push(
          `    <line x1="0" y1="${hh}" x2="0" y2="${-hh}" stroke="${escapeXml(ann.color)}" stroke-width="${sw}"${dash} />`
        );
      } else if (ann.shape === 'cross') {
        const hw = round2(ann.width / 2);
        const hh = round2(ann.height / 2);
        lines.push(
          `    <line x1="${-hw}" y1="${-hh}" x2="${hw}" y2="${hh}" stroke="${escapeXml(ann.color)}" stroke-width="${sw}" />`,
          `    <line x1="${hw}" y1="${-hh}" x2="${-hw}" y2="${hh}" stroke="${escapeXml(ann.color)}" stroke-width="${sw}" />`
        );
      } else if (ann.shape === 'diamond') {
        const hw = round2(ann.width / 2);
        const hh = round2(ann.height / 2);
        lines.push(
          `    <polygon points="0,${-hh} ${hw},0 0,${hh} ${-hw},0" fill="${escapeXml(fill)}" fill-opacity="${fillOpacity}" stroke="${escapeXml(ann.color)}" stroke-width="${sw}"${dash} />`
        );
      } else if (ann.shape === 'triangle') {
        const hw = round2(ann.width / 2);
        const hh = round2(ann.height / 2);
        lines.push(
          `    <polygon points="0,${-hh} ${hw},${hh} ${-hw},${hh}" fill="${escapeXml(fill)}" fill-opacity="${fillOpacity}" stroke="${escapeXml(ann.color)}" stroke-width="${sw}"${dash} />`
        );
      }
      lines.push(`  </g>`);
    } else {
      const fs = Math.max(0.8, round2(ann.fontSize * 0.1));
      lines.push(
        `  <text x="${ann.x}" y="${ann.y}" fill="${escapeXml(ann.color)}" font-size="${fs}" font-weight="${ann.fontWeight ?? 'bold'}" text-anchor="middle" opacity="${opacity}">${escapeXml(ann.text)}</text>`
      );
    }
  }

  // Actors (bosses first, then players)
  const orderedActors = Object.values(frame.actors)
    .filter((a) => a.visible)
    .sort((a, b) => (a.def.kind === 'boss' ? -1 : 1) - (b.def.kind === 'boss' ? -1 : 1));

  for (const a of orderedActors) {
    const color = getActorColor(a.def);
    const radius = a.def.radius ?? (a.def.kind === 'boss' ? 4.0 : 1.05);
    const x = round2(a.x);
    const y = round2(a.y);

    if (a.def.kind === 'boss') {
      const tip = polarToCartesian(x, y, radius + 1.1, a.facing);
      lines.push(
        `  <circle cx="${x}" cy="${y}" r="${radius}" fill="${escapeXml(color)}" fill-opacity="0.22" stroke="${escapeXml(color)}" stroke-width="0.32" />`,
        `  <line x1="${x}" y1="${y}" x2="${round2(tip.x)}" y2="${round2(tip.y)}" stroke="${escapeXml(color)}" stroke-width="0.35" />`,
        `  <text x="${x}" y="${round2(y + 0.5)}" fill="#f8fafc" font-size="1.4" font-weight="bold" text-anchor="middle">${escapeXml(a.def.name)}</text>`
      );
    } else {
      lines.push(
        `  <circle cx="${x}" cy="${y}" r="${radius}" fill="${escapeXml(color)}" stroke="#0f172a" stroke-width="0.22" />`,
        `  <text x="${x}" y="${round2(y + 0.42)}" fill="#ffffff" font-size="1.0" font-weight="bold" text-anchor="middle">${escapeXml(a.def.id)}</text>`
      );
      if (options?.showCoordinates) {
        lines.push(
          `  <text x="${x}" y="${round2(y + radius + 1.1)}" fill="#cbd5e1" font-size="0.8" text-anchor="middle">(${x},${y})</text>`
        );
      }
      const markers = frame.headMarkersByActor[a.def.id] ?? [];
      if (markers.length > 0) {
        const hm = markers[0];
        lines.push(
          `  <text x="${x}" y="${round2(y - radius - 0.5)}" fill="${escapeXml(hm.markerColor)}" font-size="1.3" font-weight="bold" text-anchor="middle">${escapeXml(hm.markerText)}</text>`
        );
      }
    }
  }

  // Header overlay text
  const stepTitle = frame.currentStep ? ` | ${frame.currentStep.title}` : '';
  lines.push(
    `  <text x="${round2(viewMin + 1)}" y="${round2(viewMin + 2.2)}" fill="#e2e8f0" font-size="1.35" font-weight="bold">${escapeXml(plan.title)} (${clampedTime.toFixed(1)}s / ${plan.duration}s${escapeXml(stepTitle)})</text>`
  );

  lines.push('</svg>');
  return lines.join('\n');
}
