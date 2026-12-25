import { validateStrategyJson } from '../engine/validation';
import { StrategyPlan } from '../types/strategy';

export const DATA_QUERY_PARAM = 'data';

export type ResolveDataUrlResult =
  | { ok: true; url: string }
  | { ok: false; error: string };

export type FetchRemoteStrategyResult =
  | { ok: true; plan: StrategyPlan; resolvedUrl: string }
  | { ok: false; error: string; resolvedUrl?: string };

/**
 * URL クエリ文字列から `data` パラメータを取得する（未指定・空白のみなら null）。
 */
export function getDataUrlParam(search: string = window.location.search): string | null {
  const params = new URLSearchParams(search);
  const raw = params.get(DATA_QUERY_PARAM);
  if (!raw) return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * 現在のブラウザ URL から `data` クエリパラメータをリロードなしで取り除く。
 */
export function removeDataUrlParam(): void {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(DATA_QUERY_PARAM)) return;
    url.searchParams.delete(DATA_QUERY_PARAM);
    window.history.replaceState(null, '', url.toString());
  } catch {
    // ignore history API errors
  }
}

/**
 * 指定された URL を現在ページのオリジン基準で解決し、http/https スキームのみ許可する。
 */
export function resolveDataUrl(
  rawUrl: string,
  baseHref: string = window.location.href
): ResolveDataUrlResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: 'data パラメータが空です。' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed, baseHref);
  } catch {
    return { ok: false, error: '無効な URL 形式です。' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: 'http:// または https://（もしくは同一サイト内の相対パス）の URL を指定してください。',
    };
  }

  return { ok: true, url: parsed.toString() };
}

/**
 * 外部 URL からストラテジー JSON を fetch し、スキーマ検証して返す。
 */
export async function fetchRemoteStrategy(
  rawUrl: string,
  signal?: AbortSignal
): Promise<FetchRemoteStrategyResult> {
  const resolved = resolveDataUrl(rawUrl);
  if (!resolved.ok) {
    return { ok: false, error: resolved.error };
  }

  let response: Response;
  try {
    // CORS プリフライトを避けるためカスタムヘッダーは付与しない
    response = await fetch(resolved.url, { signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return {
      ok: false,
      resolvedUrl: resolved.url,
      error:
        '取得に失敗しました（CORS 制限・Mixed Content・ネットワークエラー・URL 誤りの可能性があります）。',
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      resolvedUrl: resolved.url,
      error: `HTTP エラー (${response.status}${response.statusText ? ` ${response.statusText}` : ''}) により取得できませんでした。`,
    };
  }

  let text: string;
  try {
    text = await response.text();
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return {
      ok: false,
      resolvedUrl: resolved.url,
      error: 'レスポンス本文の読み込みに失敗しました。',
    };
  }

  const validated = validateStrategyJson(text);
  if (!validated.valid || !validated.plan) {
    return {
      ok: false,
      resolvedUrl: resolved.url,
      error: `JSON 検証エラー: ${validated.errors[0] ?? '不正な形式です。'}`,
    };
  }

  return {
    ok: true,
    plan: validated.plan,
    resolvedUrl: resolved.url,
  };
}
