import { StrategyPlan } from '../types/strategy';

export interface ValidationResult {
  valid: boolean;
  plan?: StrategyPlan;
  errors: string[];
}

export function validateStrategyJson(raw: string): ValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return {
      valid: false,
      errors: [`JSON構文エラー: ${(err as Error).message}`],
    };
  }

  const errors: string[] = [];
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, errors: ['ルートはJSONオブジェクトである必要があります。'] };
  }

  const obj = parsed as Record<string, unknown>;

  if (typeof obj.title !== 'string' || obj.title.trim() === '') {
    errors.push('`title`（文字列）が必要です。');
  }
  if (typeof obj.duration !== 'number' || obj.duration <= 0) {
    errors.push('`duration`（正の数値・秒）が必要です。');
  }

  if (!obj.arena || typeof obj.arena !== 'object') {
    errors.push('`arena` オブジェクトが必要です。');
  } else {
    const arena = obj.arena as Record<string, unknown>;
    if (arena.shape !== 'circle' && arena.shape !== 'square') {
      errors.push('`arena.shape` は "circle" または "square" である必要があります。');
    }
    if (typeof arena.radius !== 'number' || arena.radius <= 0) {
      errors.push('`arena.radius`（正の数値）が必要です。');
    }
    if (!Array.isArray(arena.markers)) {
      errors.push('`arena.markers`（配列）が必要です。');
    }
  }

  if (!Array.isArray(obj.actors)) {
    errors.push('`actors`（配列）が必要です。');
  }
  if (!Array.isArray(obj.steps) || obj.steps.length === 0) {
    errors.push('`steps` は1つ以上のキーフレームを含む配列である必要があります。');
  }
  if (!Array.isArray(obj.mechanics)) {
    errors.push('`mechanics`（配列）が必要です。');
  }
  if (obj.annotations !== undefined && !Array.isArray(obj.annotations)) {
    errors.push('`annotations` は配列である必要があります。');
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    plan: obj as unknown as StrategyPlan,
    errors: [],
  };
}
