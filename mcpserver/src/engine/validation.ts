import type {
  ActorDefinition,
  AnnotationShapeKind,
  ArenaPattern,
  CanvasAnnotation,
  MechanicEvent,
  MechanicType,
  StrategyPlan,
  TimelineStep,
} from '../types/strategy.js';
import {
  angleBetweenPoints,
  isInsideArena,
  isPointInCircle,
  isPointInCone,
  isPointInCrossAoe,
  isPointInDonut,
  isPointInLineAoe,
  round2,
} from './geometry.js';
import { evaluateFrame, type EvaluatedActor } from './interpolate.js';

export interface GeometryIssue {
  severity: 'warning' | 'info';
  category:
    | 'spread_overlap'
    | 'aoe_hit'
    | 'stack_missing'
    | 'tower_count'
    | 'tether_stretch'
    | 'moving_at_resolve'
    | 'out_of_bounds';
  time: number;
  mechanicId?: string;
  actorIds?: string[];
  message: string;
}

export interface DetailedValidationResult {
  valid: boolean;
  plan?: StrategyPlan;
  errors: string[];
  warnings: string[];
  geometryIssues: GeometryIssue[];
  extractedJson?: string;
}

const VALID_PATTERNS: ReadonlySet<ArenaPattern> = new Set([
  'none',
  'grid',
  'rings',
  'tiles4x4',
  'radial8',
]);

const VALID_MECHANIC_TYPES: ReadonlySet<MechanicType> = new Set([
  'cast',
  'aoe_circle',
  'aoe_donut',
  'aoe_cone',
  'aoe_line',
  'aoe_cross',
  'stack',
  'tower',
  'tether',
  'knockback',
  'debuff',
  'head_marker',
]);

const VALID_ANNOTATION_SHAPES: ReadonlySet<AnnotationShapeKind> = new Set([
  'circle',
  'triangle',
  'square',
  'arrow',
  'line',
  'diamond',
  'cross',
]);

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function extractJsonString(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const fenceMatch = trimmed.match(/```(?:json|JSON)?\s*\n?([\s\S]*?)```/);
  if (fenceMatch && fenceMatch[1].trim().startsWith('{')) {
    return fenceMatch[1].trim();
  }

  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    return trimmed;
  }

  const startIdx = trimmed.indexOf('{');
  if (startIdx === -1) return trimmed;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = startIdx; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return trimmed.slice(startIdx, i + 1);
      }
    }
  }

  const endIdx = trimmed.lastIndexOf('}');
  if (endIdx > startIdx) {
    return trimmed.slice(startIdx, endIdx + 1);
  }
  return trimmed;
}

function resolvePoint(
  actors: Record<string, EvaluatedActor>,
  actorId?: string,
  x?: number,
  y?: number
): { x: number; y: number; visible: boolean } | null {
  if (actorId) {
    const a = actors[actorId];
    if (!a) return null;
    return { x: a.x, y: a.y, visible: a.visible };
  }
  if (isFiniteNumber(x) && isFiniteNumber(y)) {
    return { x, y, visible: true };
  }
  return null;
}

/**
 * Evaluates mechanic resolve frames to detect geometric and timing mistakes
 * common in AI-generated FF14 strategy timelines.
 */
export function auditStrategyGeometry(plan: StrategyPlan): GeometryIssue[] {
  const issues: GeometryIssue[] = [];
  const playerIds = new Set(
    plan.actors.filter((a) => a.kind === 'player').map((a) => a.id)
  );

  const visiblePlayers = (actors: Record<string, EvaluatedActor>): EvaluatedActor[] =>
    Object.values(actors).filter((a) => a.def.kind === 'player' && a.visible);

  for (const mech of plan.mechanics) {
    if (
      mech.type === 'cast' ||
      mech.type === 'debuff' ||
      mech.type === 'head_marker' ||
      mech.type === 'knockback'
    ) {
      continue;
    }

    const evalTime = mech.resolveTime ?? mech.endTime;
    const frame = evaluateFrame(plan, evalTime);
    const players = visiblePlayers(frame.actors);

    switch (mech.type) {
      case 'aoe_circle': {
        const origin = resolvePoint(frame.actors, mech.targetActorId, mech.x, mech.y);
        if (!origin || !origin.visible) break;
        const isPersonalSpread = Boolean(
          mech.targetActorId && playerIds.has(mech.targetActorId)
        );
        for (const p of players) {
          if (isPersonalSpread && p.def.id === mech.targetActorId) continue;
          const dist = Math.hypot(p.x - origin.x, p.y - origin.y);
          if (dist < mech.radius - 0.15) {
            issues.push({
              severity: 'warning',
              category: isPersonalSpread ? 'spread_overlap' : 'aoe_hit',
              time: round2(evalTime),
              mechanicId: mech.id,
              actorIds: isPersonalSpread && mech.targetActorId
                ? [mech.targetActorId, p.def.id]
                : [p.def.id],
              message: isPersonalSpread
                ? `${evalTime.toFixed(1)}s: 散開AoE「${mech.id}」(${mech.targetActorId}, 半径${mech.radius}m)に ${p.def.id} が巻き込まれています（距離 ${round2(dist)}m）。`
                : `${evalTime.toFixed(1)}s: 円形AoE「${mech.id}」(半径${mech.radius}m)の範囲内に ${p.def.id} がいます（距離 ${round2(dist)}m）。`,
            });
          }
        }
        break;
      }

      case 'aoe_donut': {
        const origin = resolvePoint(frame.actors, mech.targetActorId, mech.x, mech.y);
        if (!origin || !origin.visible) break;
        for (const p of players) {
          if (
            isPointInDonut(
              p.x,
              p.y,
              origin.x,
              origin.y,
              mech.innerRadius,
              mech.outerRadius,
              -0.15
            )
          ) {
            const dist = Math.hypot(p.x - origin.x, p.y - origin.y);
            issues.push({
              severity: 'warning',
              category: 'aoe_hit',
              time: round2(evalTime),
              mechanicId: mech.id,
              actorIds: [p.def.id],
              message: `${evalTime.toFixed(1)}s: ドーナツAoE「${mech.id}」(${mech.innerRadius}m〜${mech.outerRadius}m)に ${p.def.id} が被弾しています（距離 ${round2(dist)}m）。`,
            });
          }
        }
        break;
      }

      case 'aoe_cone': {
        const origin = resolvePoint(frame.actors, mech.sourceActorId, mech.x, mech.y);
        if (!origin || !origin.visible) break;
        const sourceFacing = mech.sourceActorId
          ? frame.actors[mech.sourceActorId]?.facing ?? 0
          : 0;
        const centerAngle = mech.useSourceFacing
          ? sourceFacing + (mech.angle ?? 0)
          : (mech.angle ?? 0);
        for (const p of players) {
          if (
            isPointInCone(
              p.x,
              p.y,
              origin.x,
              origin.y,
              mech.radius,
              centerAngle,
              mech.spreadAngle,
              -0.15
            )
          ) {
            issues.push({
              severity: 'warning',
              category: 'aoe_hit',
              time: round2(evalTime),
              mechanicId: mech.id,
              actorIds: [p.def.id],
              message: `${evalTime.toFixed(1)}s: 扇形AoE「${mech.id}」(中心角${round2(((centerAngle % 360) + 360) % 360)}°, 幅${mech.spreadAngle}°)の範囲内に ${p.def.id} がいます。`,
            });
          }
        }
        break;
      }

      case 'aoe_line': {
        const origin = resolvePoint(frame.actors, mech.sourceActorId, mech.x, mech.y);
        if (!origin || !origin.visible) break;
        let lineAngle = mech.angle ?? 0;
        if (mech.targetActorId && frame.actors[mech.targetActorId]) {
          const t = frame.actors[mech.targetActorId];
          lineAngle = angleBetweenPoints(origin.x, origin.y, t.x, t.y);
        }
        for (const p of players) {
          if (mech.targetActorId && p.def.id === mech.targetActorId) continue;
          if (
            isPointInLineAoe(
              p.x,
              p.y,
              origin.x,
              origin.y,
              lineAngle,
              mech.width,
              mech.length,
              -0.15
            )
          ) {
            issues.push({
              severity: 'warning',
              category: 'aoe_hit',
              time: round2(evalTime),
              mechanicId: mech.id,
              actorIds: [p.def.id],
              message: `${evalTime.toFixed(1)}s: 直線AoE「${mech.id}」の範囲内に ${p.def.id} が巻き込まれています。`,
            });
          }
        }
        break;
      }

      case 'aoe_cross': {
        const origin = resolvePoint(frame.actors, mech.targetActorId, mech.x, mech.y);
        if (!origin || !origin.visible) break;
        const crossAngle = mech.angle ?? 0;
        for (const p of players) {
          if (
            isPointInCrossAoe(
              p.x,
              p.y,
              origin.x,
              origin.y,
              crossAngle,
              mech.width,
              mech.length,
              -0.15
            )
          ) {
            issues.push({
              severity: 'warning',
              category: 'aoe_hit',
              time: round2(evalTime),
              mechanicId: mech.id,
              actorIds: [p.def.id],
              message: `${evalTime.toFixed(1)}s: 十字/X字AoE「${mech.id}」の範囲内に ${p.def.id} がいます。`,
            });
          }
        }
        break;
      }

      case 'stack': {
        const origin = resolvePoint(frame.actors, mech.targetActorId, mech.x, mech.y);
        if (!origin || !origin.visible) break;
        const expected = (mech.relatedActorIds ?? []).filter((id) => playerIds.has(id));
        if (expected.length > 0) {
          const missing: string[] = [];
          for (const id of expected) {
            const a = frame.actors[id];
            if (
              !a ||
              !a.visible ||
              !isPointInCircle(a.x, a.y, origin.x, origin.y, mech.radius, 0.1)
            ) {
              missing.push(id);
            }
          }
          if (missing.length > 0) {
            issues.push({
              severity: 'warning',
              category: 'stack_missing',
              time: round2(evalTime),
              mechanicId: mech.id,
              actorIds: missing,
              message: `${evalTime.toFixed(1)}s: 頭割り「${mech.id}」(半径${mech.radius}m)の範囲外に担当メンバー ${missing.join(', ')} がいます。`,
            });
          }
        } else {
          const inside = players.filter((p) =>
            isPointInCircle(p.x, p.y, origin.x, origin.y, mech.radius, 0.1)
          );
          if (inside.length < 2) {
            issues.push({
              severity: 'warning',
              category: 'stack_missing',
              time: round2(evalTime),
              mechanicId: mech.id,
              message: `${evalTime.toFixed(1)}s: 頭割り「${mech.id}」の範囲内にプレイヤーが ${inside.length} 人しかいません。`,
            });
          }
        }
        break;
      }

      case 'tower': {
        const required = mech.requiredCount ?? 1;
        const inside = players.filter((p) =>
          isPointInCircle(p.x, p.y, mech.x, mech.y, mech.radius, 0.3)
        );
        if (inside.length < required) {
          issues.push({
            severity: 'warning',
            category: 'tower_count',
            time: round2(evalTime),
            mechanicId: mech.id,
            actorIds: mech.relatedActorIds,
            message: `${evalTime.toFixed(1)}s: 塔「${mech.id}」(${mech.x}, ${mech.y}, 半径${mech.radius}m)の人数が不足しています（現在 ${inside.length}/${required} 人）。`,
          });
        }
        break;
      }

      case 'tether': {
        if (mech.style !== 'stretch') break;
        const from = resolvePoint(frame.actors, mech.fromActorId, mech.fromX, mech.fromY);
        const to = resolvePoint(frame.actors, mech.toActorId, mech.toX, mech.toY);
        if (!from || !to) break;
        const dist = Math.hypot(to.x - from.x, to.y - from.y);
        const safeDist = mech.safeDistance ?? 14;
        if (dist < safeDist) {
          issues.push({
            severity: 'warning',
            category: 'tether_stretch',
            time: round2(evalTime),
            mechanicId: mech.id,
            actorIds: [mech.fromActorId, mech.toActorId].filter(
              (v): v is string => Boolean(v)
            ),
            message: `${evalTime.toFixed(1)}s: 線伸ばし「${mech.id}」の距離が ${round2(dist)}m で、安全距離 ${safeDist}m に達していません。`,
          });
        }
        break;
      }
    }

    // Check if players are mid-movement at resolveTime (missing hold step)
    if (mech.resolveTime !== undefined) {
      const checkActors =
        mech.relatedActorIds && mech.relatedActorIds.length > 0
          ? mech.relatedActorIds.filter((id) => playerIds.has(id))
          : [];
      const movingActors = checkActors.filter((id) => frame.actors[id]?.isMoving);
      if (movingActors.length > 0) {
        issues.push({
          severity: 'info',
          category: 'moving_at_resolve',
          time: round2(evalTime),
          mechanicId: mech.id,
          actorIds: movingActors,
          message: `${evalTime.toFixed(1)}s: 「${mech.id}」の着弾時に ${movingActors.join(', ')} が移動中です。着弾まで待機ステップを挟むと見やすくなります。`,
        });
      }
    }
  }

  // Sample midpoints between consecutive steps to catch curved/corner clipping out of arena
  const sortedSteps = [...plan.steps].sort((a, b) => a.time - b.time);
  for (let i = 0; i < sortedSteps.length - 1; i++) {
    const a = sortedSteps[i];
    const b = sortedSteps[i + 1];
    if (b.easing === 'none' || b.time - a.time < 0.1) continue;
    const midTime = (a.time + b.time) / 2;
    const midFrame = evaluateFrame(plan, midTime);
    for (const p of visiblePlayers(midFrame.actors)) {
      if (!isInsideArena(p.x, p.y, plan.arena.shape, plan.arena.radius, 0.5)) {
        issues.push({
          severity: 'warning',
          category: 'out_of_bounds',
          time: round2(midTime),
          actorIds: [p.def.id],
          message: `${midTime.toFixed(1)}s: ステップ「${a.title}」→「${b.title}」の移動中、${p.def.id} (${round2(p.x)}, ${round2(p.y)}) がアリーナ外に出ています。`,
        });
      }
    }
  }

  return issues;
}

export function validateStrategyPlanDetailed(
  raw: string,
  options?: { checkGeometry?: boolean }
): DetailedValidationResult {
  const checkGeometry = options?.checkGeometry ?? true;
  const extractedJson = extractJsonString(raw);
  let parsed: unknown;
  try {
    parsed = JSON.parse(extractedJson);
  } catch (err) {
    return {
      valid: false,
      errors: [`JSON構文エラー: ${(err as Error).message}`],
      warnings: [],
      geometryIssues: [],
      extractedJson,
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      valid: false,
      errors: ['ルートはJSONオブジェクトである必要があります。'],
      warnings: [],
      geometryIssues: [],
      extractedJson,
    };
  }

  const obj = parsed as Record<string, unknown>;
  const errors: string[] = [];
  const warnings: string[] = [];

  if (obj.version !== '1.0') {
    warnings.push('`version` が "1.0" ではなかったため、"1.0" として補完しました。');
    obj.version = '1.0';
  }

  if (!isNonEmptyString(obj.title)) {
    errors.push('`title`（空でない文字列）が必要です。');
  }
  if (!isFiniteNumber(obj.duration) || obj.duration <= 0) {
    errors.push('`duration`（正の数値・秒）が必要です。');
  }

  let arenaShape: 'circle' | 'square' = 'circle';
  let arenaRadius = 20;
  if (!obj.arena || typeof obj.arena !== 'object' || Array.isArray(obj.arena)) {
    errors.push('`arena` オブジェクトが必要です。');
  } else {
    const arena = obj.arena as Record<string, unknown>;
    if (arena.shape !== 'circle' && arena.shape !== 'square') {
      errors.push('`arena.shape` は "circle" または "square" である必要があります。');
    } else {
      arenaShape = arena.shape;
    }
    if (!isFiniteNumber(arena.radius) || arena.radius <= 0) {
      errors.push('`arena.radius`（正の数値）が必要です。');
    } else {
      arenaRadius = arena.radius;
    }
    if (typeof arena.pattern !== 'string' || !VALID_PATTERNS.has(arena.pattern as ArenaPattern)) {
      arena.pattern = arenaShape === 'circle' ? 'radial8' : 'tiles4x4';
      warnings.push(
        `\`arena.pattern\` が未指定または不正だったため "${arena.pattern}" を補完しました。`
      );
    }
    if (!Array.isArray(arena.markers)) {
      errors.push('`arena.markers`（配列）が必要です。');
    } else {
      const markerIds = new Set<string>();
      arena.markers.forEach((mk, idx) => {
        if (!mk || typeof mk !== 'object' || Array.isArray(mk)) {
          errors.push(`arena.markers[${idx}] はオブジェクトである必要があります。`);
          return;
        }
        const m = mk as Record<string, unknown>;
        if (!isNonEmptyString(m.id)) {
          errors.push(`arena.markers[${idx}].id（文字列）が必要です。`);
        } else if (markerIds.has(m.id)) {
          warnings.push(`フィールドマーカーID "${m.id}" が重複しています。`);
        } else {
          markerIds.add(m.id);
        }
        if (!isNonEmptyString(m.label)) {
          errors.push(`arena.markers[${idx}].label（文字列）が必要です。`);
        }
        if (!isFiniteNumber(m.x) || !isFiniteNumber(m.y)) {
          errors.push(`arena.markers[${idx}] の座標 (x, y) は数値である必要があります。`);
        }
        if (m.shape !== 'circle' && m.shape !== 'square') {
          m.shape = 'circle';
        }
        if (!isNonEmptyString(m.color)) {
          m.color = '#ef4444';
        }
      });
    }
  }

  const actorIds = new Set<string>();
  const playerActorIds = new Set<string>();
  if (!Array.isArray(obj.actors) || obj.actors.length === 0) {
    errors.push('`actors` は1件以上のアクターを含む配列である必要があります。');
  } else {
    obj.actors.forEach((rawActor, idx) => {
      if (!rawActor || typeof rawActor !== 'object' || Array.isArray(rawActor)) {
        errors.push(`actors[${idx}] はオブジェクトである必要があります。`);
        return;
      }
      const a = rawActor as Record<string, unknown>;
      if (!isNonEmptyString(a.id)) {
        errors.push(`actors[${idx}].id（文字列）が必要です。`);
        return;
      }
      if (actorIds.has(a.id)) {
        errors.push(`actors[].id "${a.id}" が重複しています。`);
      } else {
        actorIds.add(a.id);
      }
      if (!isNonEmptyString(a.name)) {
        a.name = a.id;
      }
      if (a.kind !== 'player' && a.kind !== 'boss') {
        errors.push(`actors["${a.id}"].kind は "player" または "boss" である必要があります。`);
      } else if (a.kind === 'player') {
        playerActorIds.add(a.id);
      }
    });
  }

  const duration = isFiniteNumber(obj.duration) ? obj.duration : 0;

  if (!Array.isArray(obj.steps) || obj.steps.length === 0) {
    errors.push('`steps` は1つ以上のキーフレームを含む配列である必要があります。');
  } else {
    const stepIds = new Set<string>();
    let outOfBoundsCount = 0;

    obj.steps.forEach((rawStep, idx) => {
      if (!rawStep || typeof rawStep !== 'object' || Array.isArray(rawStep)) {
        errors.push(`steps[${idx}] はオブジェクトである必要があります。`);
        return;
      }
      const s = rawStep as Record<string, unknown>;
      if (!isNonEmptyString(s.id)) {
        errors.push(`steps[${idx}].id（文字列）が必要です。`);
      } else if (stepIds.has(s.id)) {
        warnings.push(`ステップID "${s.id}" が重複しています。`);
      } else {
        stepIds.add(s.id);
      }
      if (!isFiniteNumber(s.time) || s.time < 0) {
        errors.push(`steps[${idx}].time は 0 以上の数値である必要があります。`);
      } else if (duration > 0 && s.time > duration + 0.001) {
        warnings.push(
          `ステップ "${String(s.id ?? idx)}" の時刻 (${s.time}s) が duration (${duration}s) を超えています。`
        );
      }
      if (!isNonEmptyString(s.title)) {
        errors.push(`steps[${idx}].title（文字列）が必要です。`);
      }
      if (!s.actors || typeof s.actors !== 'object' || Array.isArray(s.actors)) {
        errors.push(`steps[${idx}].actors（アクター座標マップ）が必要です。`);
      } else {
        for (const [actorId, rawPose] of Object.entries(s.actors as Record<string, unknown>)) {
          if (actorIds.size > 0 && !actorIds.has(actorId)) {
            errors.push(`steps[${idx}].actors に未定義のアクターID "${actorId}" が含まれています。`);
            continue;
          }
          if (!rawPose || typeof rawPose !== 'object' || Array.isArray(rawPose)) {
            errors.push(`steps[${idx}].actors["${actorId}"] は座標オブジェクトである必要があります。`);
            continue;
          }
          const pose = rawPose as Record<string, unknown>;
          if (!isFiniteNumber(pose.x) || !isFiniteNumber(pose.y)) {
            errors.push(
              `steps[${idx}].actors["${actorId}"] の座標 (x, y) は数値である必要があります。`
            );
            continue;
          }
          if (playerActorIds.has(actorId) && pose.visible !== false) {
            if (!isInsideArena(pose.x, pose.y, arenaShape, arenaRadius, 0.5)) {
              outOfBoundsCount += 1;
            }
          }
        }
      }
    });

    if (outOfBoundsCount > 0) {
      warnings.push(
        `アリーナ外（半径 ${arenaRadius}m 超）に配置されたプレイヤー座標が ${outOfBoundsCount} 箇所あります。`
      );
    }

    const validTimes = (obj.steps as Array<Record<string, unknown>>)
      .map((s) => s.time)
      .filter(isFiniteNumber);
    if (validTimes.length > 0 && Math.min(...validTimes) > 0) {
      warnings.push('最初のステップの時刻が 0 秒ではありません（time: 0 の初期配置を推奨）。');
    }
  }

  if (!Array.isArray(obj.mechanics)) {
    errors.push('`mechanics`（配列）が必要です。');
  } else {
    const mechanicIds = new Set<string>();
    const checkActorRef = (
      mechLabel: string,
      field: string,
      value: unknown,
      required: boolean
    ) => {
      if (value === undefined || value === null || value === '') {
        if (required) {
          errors.push(`${mechLabel} に必須フィールド \`${field}\` がありません。`);
        }
        return false;
      }
      if (typeof value !== 'string') {
        errors.push(`${mechLabel}.${field} は文字列である必要があります。`);
        return false;
      }
      if (actorIds.size > 0 && !actorIds.has(value)) {
        errors.push(`${mechLabel}.${field} に未定義のアクターID "${value}" が指定されています。`);
        return false;
      }
      return true;
    };

    obj.mechanics.forEach((rawMech, idx) => {
      if (!rawMech || typeof rawMech !== 'object' || Array.isArray(rawMech)) {
        errors.push(`mechanics[${idx}] はオブジェクトである必要があります。`);
        return;
      }
      const m = rawMech as Record<string, unknown>;
      const mechLabel = `mechanics[${idx}]${isNonEmptyString(m.id) ? `("${m.id}")` : ''}`;

      if (!isNonEmptyString(m.id)) {
        errors.push(`${mechLabel}.id（文字列）が必要です。`);
      } else if (mechanicIds.has(m.id)) {
        warnings.push(`ギミックID "${m.id}" が重複しています。`);
      } else {
        mechanicIds.add(m.id);
      }

      if (typeof m.type !== 'string' || !VALID_MECHANIC_TYPES.has(m.type as MechanicType)) {
        errors.push(`${mechLabel}.type "${String(m.type)}" は未対応の種別です。`);
        return;
      }

      if (!isFiniteNumber(m.startTime) || m.startTime < 0) {
        errors.push(`${mechLabel}.startTime は 0 以上の数値である必要があります。`);
      }
      if (!isFiniteNumber(m.endTime) || m.endTime < 0) {
        errors.push(`${mechLabel}.endTime は 0 以上の数値である必要があります。`);
      }
      if (isFiniteNumber(m.startTime) && isFiniteNumber(m.endTime) && m.startTime > m.endTime) {
        errors.push(
          `${mechLabel} は startTime (${m.startTime}) <= endTime (${m.endTime}) である必要があります。`
        );
      }
      if (isFiniteNumber(m.endTime) && duration > 0 && m.endTime > duration + 0.001) {
        warnings.push(
          `${mechLabel} の endTime (${m.endTime}s) が duration (${duration}s) を超えています。`
        );
      }
      if (
        m.resolveTime !== undefined &&
        isFiniteNumber(m.startTime) &&
        isFiniteNumber(m.endTime) &&
        (!isFiniteNumber(m.resolveTime) ||
          m.resolveTime < m.startTime ||
          m.resolveTime > m.endTime)
      ) {
        warnings.push(
          `${mechLabel} の resolveTime (${String(m.resolveTime)}) が startTime〜endTime の範囲外です。`
        );
      }

      if (m.relatedActorIds !== undefined) {
        if (!Array.isArray(m.relatedActorIds)) {
          errors.push(`${mechLabel}.relatedActorIds は文字列配列である必要があります。`);
        } else {
          for (const rid of m.relatedActorIds) {
            if (typeof rid !== 'string' || (actorIds.size > 0 && !actorIds.has(rid))) {
              errors.push(
                `${mechLabel}.relatedActorIds に未定義のアクターID "${String(rid)}" が含まれています。`
              );
            }
          }
        }
      }

      const hasCoords = isFiniteNumber(m.x) && isFiniteNumber(m.y);
      const type = m.type as MechanicType;
      switch (type) {
        case 'cast':
          checkActorRef(mechLabel, 'actorId', m.actorId, true);
          if (!isNonEmptyString(m.castName)) {
            errors.push(`${mechLabel}.castName（文字列）が必要です。`);
          }
          break;
        case 'aoe_circle':
        case 'stack':
          if (!isFiniteNumber(m.radius) || m.radius <= 0) {
            errors.push(`${mechLabel}.radius（正の数値）が必要です。`);
          }
          if (m.targetActorId !== undefined) {
            checkActorRef(mechLabel, 'targetActorId', m.targetActorId, true);
          } else if (!hasCoords) {
            errors.push(`${mechLabel} には targetActorId または (x, y) 座標が必要です。`);
          }
          break;
        case 'aoe_donut':
          if (!isFiniteNumber(m.innerRadius) || m.innerRadius < 0) {
            errors.push(`${mechLabel}.innerRadius（0以上の数値）が必要です。`);
          }
          if (
            !isFiniteNumber(m.outerRadius) ||
            (isFiniteNumber(m.innerRadius) && m.outerRadius <= m.innerRadius)
          ) {
            errors.push(`${mechLabel}.outerRadius は innerRadius より大きい数値が必要です。`);
          }
          if (m.targetActorId !== undefined) {
            checkActorRef(mechLabel, 'targetActorId', m.targetActorId, true);
          } else if (!hasCoords) {
            errors.push(`${mechLabel} には targetActorId または (x, y) 座標が必要です。`);
          }
          break;
        case 'aoe_cone':
          if (!isFiniteNumber(m.radius) || m.radius <= 0) {
            errors.push(`${mechLabel}.radius（正の数値）が必要です。`);
          }
          if (!isFiniteNumber(m.spreadAngle) || m.spreadAngle <= 0) {
            errors.push(`${mechLabel}.spreadAngle（正の数値）が必要です。`);
          }
          if (m.sourceActorId !== undefined) {
            checkActorRef(mechLabel, 'sourceActorId', m.sourceActorId, true);
          } else if (!hasCoords) {
            errors.push(`${mechLabel} には sourceActorId または (x, y) 座標が必要です。`);
          }
          break;
        case 'aoe_line':
          if (!isFiniteNumber(m.width) || m.width <= 0) {
            errors.push(`${mechLabel}.width（正の数値）が必要です。`);
          }
          if (!isFiniteNumber(m.length) || m.length <= 0) {
            errors.push(`${mechLabel}.length（正の数値）が必要です。`);
          }
          if (m.sourceActorId !== undefined) {
            checkActorRef(mechLabel, 'sourceActorId', m.sourceActorId, true);
          } else if (!hasCoords) {
            errors.push(`${mechLabel} には sourceActorId または (x, y) 座標が必要です。`);
          }
          if (m.targetActorId !== undefined) {
            checkActorRef(mechLabel, 'targetActorId', m.targetActorId, true);
          }
          break;
        case 'aoe_cross':
          if (!isFiniteNumber(m.width) || m.width <= 0) {
            errors.push(`${mechLabel}.width（正の数値）が必要です。`);
          }
          if (!isFiniteNumber(m.length) || m.length <= 0) {
            errors.push(`${mechLabel}.length（正の数値）が必要です。`);
          }
          if (m.targetActorId !== undefined) {
            checkActorRef(mechLabel, 'targetActorId', m.targetActorId, true);
          } else if (!hasCoords) {
            errors.push(`${mechLabel} には targetActorId または (x, y) 座標が必要です。`);
          }
          break;
        case 'tower':
          if (!hasCoords) {
            errors.push(`${mechLabel} には (x, y) 座標が必要です。`);
          }
          if (!isFiniteNumber(m.radius) || m.radius <= 0) {
            errors.push(`${mechLabel}.radius（正の数値）が必要です。`);
          }
          break;
        case 'tether': {
          const hasFromCoords = isFiniteNumber(m.fromX) && isFiniteNumber(m.fromY);
          const hasToCoords = isFiniteNumber(m.toX) && isFiniteNumber(m.toY);
          if (m.fromActorId !== undefined) {
            checkActorRef(mechLabel, 'fromActorId', m.fromActorId, true);
          } else if (!hasFromCoords) {
            errors.push(`${mechLabel} には fromActorId または (fromX, fromY) が必要です。`);
          }
          if (m.toActorId !== undefined) {
            checkActorRef(mechLabel, 'toActorId', m.toActorId, true);
          } else if (!hasToCoords) {
            errors.push(`${mechLabel} には toActorId または (toX, toY) が必要です。`);
          }
          break;
        }
        case 'knockback':
          if (!isFiniteNumber(m.distance) || m.distance <= 0) {
            errors.push(`${mechLabel}.distance（正の数値）が必要です。`);
          }
          if (m.sourceActorId !== undefined) {
            checkActorRef(mechLabel, 'sourceActorId', m.sourceActorId, true);
          } else if (!hasCoords) {
            errors.push(`${mechLabel} には sourceActorId または (x, y) 座標が必要です。`);
          }
          break;
        case 'debuff':
          checkActorRef(mechLabel, 'actorId', m.actorId, true);
          if (!isNonEmptyString(m.name)) {
            errors.push(`${mechLabel}.name（文字列）が必要です。`);
          }
          if (!isNonEmptyString(m.shortLabel)) {
            errors.push(`${mechLabel}.shortLabel（文字列）が必要です。`);
          }
          break;
        case 'head_marker':
          checkActorRef(mechLabel, 'actorId', m.actorId, true);
          if (!isNonEmptyString(m.markerText)) {
            errors.push(`${mechLabel}.markerText（文字列）が必要です。`);
          }
          break;
      }
    });
  }

  if (obj.annotations !== undefined) {
    if (!Array.isArray(obj.annotations)) {
      errors.push('`annotations` は配列である必要があります。');
    } else {
      const annIds = new Set<string>();
      obj.annotations.forEach((rawAnn, idx) => {
        if (!rawAnn || typeof rawAnn !== 'object' || Array.isArray(rawAnn)) {
          errors.push(`annotations[${idx}] はオブジェクトである必要があります。`);
          return;
        }
        const a = rawAnn as Record<string, unknown>;
        if (!isNonEmptyString(a.id)) {
          errors.push(`annotations[${idx}].id（文字列）が必要です。`);
        } else if (annIds.has(a.id)) {
          warnings.push(`注釈ID "${a.id}" が重複しています。`);
        } else {
          annIds.add(a.id);
        }
        if (!isFiniteNumber(a.x) || !isFiniteNumber(a.y)) {
          errors.push(`annotations[${idx}] の座標 (x, y) は数値である必要があります。`);
        }
        if (!isFiniteNumber(a.rotation)) {
          a.rotation = 0;
        }
        if (!isNonEmptyString(a.color)) {
          a.color = '#f8fafc';
        }
        if (
          a.startTime !== undefined &&
          a.endTime !== undefined &&
          isFiniteNumber(a.startTime) &&
          isFiniteNumber(a.endTime) &&
          a.startTime > a.endTime
        ) {
          warnings.push(
            `annotations[${idx}]("${String(a.id)}") は startTime (${a.startTime}) <= endTime (${a.endTime}) を推奨します。`
          );
        }
        if (a.kind === 'shape') {
          if (
            typeof a.shape !== 'string' ||
            !VALID_ANNOTATION_SHAPES.has(a.shape as AnnotationShapeKind)
          ) {
            errors.push(`annotations[${idx}].shape "${String(a.shape)}" は未対応の図形種別です。`);
          }
          if (
            !isFiniteNumber(a.width) ||
            a.width <= 0 ||
            !isFiniteNumber(a.height) ||
            a.height <= 0
          ) {
            errors.push(`annotations[${idx}] の width / height は正の数値である必要があります。`);
          }
        } else if (a.kind === 'text') {
          if (!isNonEmptyString(a.text)) {
            errors.push(`annotations[${idx}].text（文字列）が必要です。`);
          }
          if (!isNonEmptyString(a.fontFamily)) {
            a.fontFamily = "'Yu Gothic UI', 'Meiryo', 'Hiragino Sans', sans-serif";
          }
          if (!isFiniteNumber(a.fontSize) || a.fontSize <= 0) {
            a.fontSize = 18;
          }
        } else {
          errors.push(`annotations[${idx}].kind は "shape" または "text" である必要があります。`);
        }
      });
    }
  }

  if (errors.length > 0) {
    return {
      valid: false,
      errors,
      warnings,
      geometryIssues: [],
      extractedJson,
    };
  }

  const normalizedPlan: StrategyPlan = {
    version: '1.0',
    title: String(obj.title).trim(),
    description: typeof obj.description === 'string' ? obj.description : undefined,
    duration: obj.duration as number,
    arena: obj.arena as StrategyPlan['arena'],
    actors: obj.actors as ActorDefinition[],
    steps: [...(obj.steps as TimelineStep[])].sort((a, b) => a.time - b.time),
    mechanics: obj.mechanics as MechanicEvent[],
    annotations: obj.annotations as CanvasAnnotation[] | undefined,
  };

  const geometryIssues = checkGeometry ? auditStrategyGeometry(normalizedPlan) : [];

  return {
    valid: true,
    plan: normalizedPlan,
    errors: [],
    warnings,
    geometryIssues,
    extractedJson,
  };
}
