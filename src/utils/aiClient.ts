import { validateStrategyPlanDetailed } from '../engine/validation';
import { StrategyPlan } from '../types/strategy';
import { AiImageAttachment } from './aiImage';
import {
  buildNewGenerationUserPrompt,
  buildRefineUserPrompt,
  buildRepairPrompt,
  getSystemPrompt,
  restorePlanAssets,
  stripPlanForPrompt,
} from './aiPrompt';
import { AiSettings, getEffectiveBaseUrl } from './aiSettings';

export type AiGenerationMode = 'new' | 'refine';

export type AiProgressPhase = 'requesting' | 'validating' | 'retrying' | 'done';

export interface AiProgressEvent {
  phase: AiProgressPhase;
  attempt: number;
  maxAttempts: number;
  message: string;
  lastErrors?: string[];
}

export interface AiGenerationResult {
  plan: StrategyPlan;
  warnings: string[];
  rawJson: string;
  attempts: number;
  modelUsed: string;
}

interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  images?: AiImageAttachment[];
}

export class AiClientError extends Error {
  readonly status?: number;
  readonly retryable: boolean;

  constructor(message: string, options?: { status?: number; retryable?: boolean }) {
    super(message);
    this.name = 'AiClientError';
    this.status = options?.status;
    this.retryable = options?.retryable ?? false;
  }
}

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const text = await response.text();
    if (!text) return `HTTP ${response.status} ${response.statusText}`;
    try {
      const json = JSON.parse(text) as {
        error?: { message?: string; status?: string } | string;
        message?: string;
      };
      if (typeof json.error === 'string') return json.error;
      if (json.error?.message) return json.error.message;
      if (json.message) return json.message;
    } catch {
      // Plain text error body
    }
    return text.slice(0, 300);
  } catch {
    return `HTTP ${response.status} ${response.statusText}`;
  }
}

function buildHttpError(
  status: number,
  rawDetail: string,
  provider: AiSettings['provider']
): AiClientError {
  if (status === 401 || status === 403) {
    return new AiClientError(
      `認証エラー (HTTP ${status}): APIキーが無効か、このモデルへのアクセス権限がありません。詳細: ${rawDetail}`,
      { status, retryable: false }
    );
  }
  if (status === 404) {
    return new AiClientError(
      `エンドポイントまたはモデルが見つかりません (HTTP 404): モデル名やベースURLを確認してください。詳細: ${rawDetail}`,
      { status, retryable: false }
    );
  }
  if (status === 429) {
    const hint =
      provider === 'gemini'
        ? 'Google Gemini の無料枠レート制限（1分/1日あたりの回数上限）に達した可能性があります。数十秒待つか、別モデル（例: gemini-2.5-flash-lite）をお試しください。'
        : 'APIのレート制限または利用上限に達しました。しばらく待ってから再度お試しください。';
    return new AiClientError(`レート制限 (HTTP 429): ${hint} (${rawDetail})`, {
      status,
      retryable: false,
    });
  }
  return new AiClientError(`APIエラー (HTTP ${status}): ${rawDetail}`, {
    status,
    retryable: false,
  });
}

function wrapFetchError(err: unknown, provider: AiSettings['provider']): AiClientError {
  if (err instanceof AiClientError) return err;
  if (err instanceof DOMException && err.name === 'AbortError') {
    return new AiClientError('AI生成をキャンセルしました。', { retryable: false });
  }
  if (err instanceof TypeError) {
    const corsHint =
      provider === 'openai_compatible'
        ? 'ベースURLの誤り、または接続先サーバーのCORS設定が許可されていない可能性があります。'
        : 'ネットワーク接続またはブラウザ拡張機能・CORS制限を確認してください。';
    return new AiClientError(`通信エラー: APIへ接続できませんでした。${corsHint}`, {
      retryable: false,
    });
  }
  return new AiClientError(err instanceof Error ? err.message : String(err), {
    retryable: false,
  });
}

async function callGemini(
  settings: AiSettings,
  systemPrompt: string,
  messages: ChatMessage[],
  signal?: AbortSignal,
  jsonMode = true
): Promise<string> {
  const model = settings.model.trim();
  const apiKey = settings.apiKey.trim();
  if (!apiKey) {
    throw new AiClientError('Google Gemini APIキーが設定されていません。');
  }
  if (!model) {
    throw new AiClientError('モデル名が設定されていません。');
  }

  const normalizedModel = model.replace(/^models\//, '');
  const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(normalizedModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const contents = messages.map((msg) => {
    const parts: Array<Record<string, unknown>> = [{ text: msg.text }];
    if (msg.images && msg.images.length > 0) {
      for (const img of msg.images) {
        parts.push({
          inline_data: {
            mime_type: img.mimeType,
            data: img.base64,
          },
        });
      }
    }
    return {
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts,
    };
  });

  const generationConfig: Record<string, unknown> = {
    temperature: 0.2,
  };
  if (jsonMode) {
    generationConfig.responseMimeType = 'application/json';
  }

  const body = {
    system_instruction: {
      parts: [{ text: systemPrompt }],
    },
    contents,
    generationConfig,
  };

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    throw wrapFetchError(err, settings.provider);
  }

  if (!res.ok) {
    const detail = await parseErrorMessage(res);
    // Fallback once if responseMimeType is rejected by a specific model
    if (jsonMode && res.status === 400 && /response.?mime|json/i.test(detail)) {
      return callGemini(settings, systemPrompt, messages, signal, false);
    }
    throw buildHttpError(res.status, detail, settings.provider);
  }

  const data = (await res.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{ text?: string; thought?: boolean }>;
      };
      finishReason?: string;
    }>;
    promptFeedback?: { blockReason?: string };
  };

  const candidate = data.candidates?.[0];
  if (!candidate) {
    const blockReason = data.promptFeedback?.blockReason;
    throw new AiClientError(
      blockReason
        ? `モデルが応答をブロックしました（理由: ${blockReason}）。入力表現を変えてお試しください。`
        : 'AIから応答候補が返されませんでした。'
    );
  }

  const parts = candidate.content?.parts ?? [];
  // Exclude thinking-only parts when using Gemini 2.5 reasoning models
  const nonThoughtTexts = parts
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text as string);
  const combined = (
    nonThoughtTexts.length > 0
      ? nonThoughtTexts
      : parts.filter((p) => typeof p.text === 'string').map((p) => p.text as string)
  ).join('\n');

  if (!combined.trim()) {
    throw new AiClientError(
      candidate.finishReason === 'MAX_TOKENS'
        ? '出力が最大トークン数に達して途中で途切れました。ギミックを短く分割してお試しください。'
        : 'AIからの応答テキストが空でした。'
    );
  }

  return combined;
}

async function callOpenAiCompatible(
  settings: AiSettings,
  systemPrompt: string,
  messages: ChatMessage[],
  signal?: AbortSignal,
  useJsonFormat = true
): Promise<string> {
  const model = settings.model.trim();
  const baseUrl = getEffectiveBaseUrl(settings);
  const apiKey = settings.apiKey.trim();

  if (settings.provider === 'openai' && !apiKey) {
    throw new AiClientError('OpenAI APIキーが設定されていません。');
  }
  if (!baseUrl) {
    throw new AiClientError('ベースURLが設定されていません。');
  }
  if (!model) {
    throw new AiClientError('モデル名が設定されていません。');
  }

  const url = `${baseUrl}/chat/completions`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const formattedMessages: Array<Record<string, unknown>> = [
    { role: 'system', content: systemPrompt },
    ...messages.map((msg) => {
      if (msg.role === 'user' && msg.images && msg.images.length > 0) {
        const content: Array<Record<string, unknown>> = [{ type: 'text', text: msg.text }];
        for (const img of msg.images) {
          content.push({
            type: 'image_url',
            image_url: { url: img.dataUrl },
          });
        }
        return { role: 'user', content };
      }
      return { role: msg.role, content: msg.text };
    }),
  ];

  const payload: Record<string, unknown> = {
    model,
    messages: formattedMessages,
    temperature: 0.2,
  };
  if (useJsonFormat) {
    payload.response_format = { type: 'json_object' };
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal,
    });
  } catch (err) {
    throw wrapFetchError(err, settings.provider);
  }

  if (!res.ok) {
    const detail = await parseErrorMessage(res);
    // Many OpenAI-compatible endpoints / free models reject response_format: json_object
    if (useJsonFormat && (res.status === 400 || res.status === 422)) {
      return callOpenAiCompatible(settings, systemPrompt, messages, signal, false);
    }
    throw buildHttpError(res.status, detail, settings.provider);
  }

  const data = (await res.json()) as {
    choices?: Array<{
      message?: { content?: string | Array<{ type?: string; text?: string }> };
      finish_reason?: string;
    }>;
  };

  const rawContent = data.choices?.[0]?.message?.content;
  let text = '';
  if (typeof rawContent === 'string') {
    text = rawContent;
  } else if (Array.isArray(rawContent)) {
    text = rawContent
      .filter((part) => typeof part.text === 'string')
      .map((part) => part.text as string)
      .join('\n');
  }

  if (!text.trim()) {
    throw new AiClientError(
      data.choices?.[0]?.finish_reason === 'length'
        ? '出力が最大トークン数に達して途中で途切れました。'
        : 'AIからの応答テキストが空でした。'
    );
  }

  return text;
}

async function sendCompletion(
  settings: AiSettings,
  systemPrompt: string,
  messages: ChatMessage[],
  signal?: AbortSignal,
  jsonMode = true
): Promise<string> {
  if (settings.provider === 'gemini') {
    return callGemini(settings, systemPrompt, messages, signal, jsonMode);
  }
  return callOpenAiCompatible(settings, systemPrompt, messages, signal, jsonMode);
}

/**
 * Fetches available models dynamically from the configured provider API.
 */
export async function fetchAvailableModels(
  settings: AiSettings,
  signal?: AbortSignal
): Promise<string[]> {
  if (settings.provider === 'gemini') {
    const apiKey = settings.apiKey.trim();
    if (!apiKey) {
      throw new AiClientError('モデル一覧を取得するには Gemini APIキーを入力してください。');
    }
    let res: Response;
    try {
      res = await fetch(`${GEMINI_API_BASE}/models?key=${encodeURIComponent(apiKey)}`, {
        method: 'GET',
        signal,
      });
    } catch (err) {
      throw wrapFetchError(err, settings.provider);
    }
    if (!res.ok) {
      throw buildHttpError(res.status, await parseErrorMessage(res), settings.provider);
    }
    const json = (await res.json()) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    };
    const names = (json.models ?? [])
      .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
      .map((m) => (m.name ?? '').replace(/^models\//, ''))
      .filter((name) => name.length > 0 && name.includes('gemini'));
    return Array.from(new Set(names)).sort();
  }

  const baseUrl = getEffectiveBaseUrl(settings);
  const apiKey = settings.apiKey.trim();
  if (settings.provider === 'openai' && !apiKey) {
    throw new AiClientError('モデル一覧を取得するには OpenAI APIキーを入力してください。');
  }
  if (!baseUrl) {
    throw new AiClientError('ベースURLを入力してください。');
  }

  const headers: Record<string, string> = {};
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  let res: Response;
  try {
    res = await fetch(`${baseUrl}/models`, {
      method: 'GET',
      headers,
      signal,
    });
  } catch (err) {
    throw wrapFetchError(err, settings.provider);
  }
  if (!res.ok) {
    throw buildHttpError(res.status, await parseErrorMessage(res), settings.provider);
  }
  const json = (await res.json()) as { data?: Array<{ id?: string }> };
  const ids = (json.data ?? [])
    .map((m) => m.id ?? '')
    .filter((id) => id.length > 0);
  return Array.from(new Set(ids)).sort();
}

/**
 * Lightweight connection check against the selected provider & model.
 */
export async function testAiConnection(
  settings: AiSettings,
  signal?: AbortSignal
): Promise<string> {
  const reply = await sendCompletion(
    settings,
    'Reply with a compact JSON object {"ok": true}.',
    [{ role: 'user', text: 'Ping. Return {"ok": true}.' }],
    signal,
    true
  );
  if (!reply.trim()) {
    throw new AiClientError('応答が空でした。');
  }
  return `接続成功 (${settings.model.trim()})`;
}

export interface GenerateStrategyOptions {
  settings: AiSettings;
  mode: AiGenerationMode;
  prompt: string;
  images: AiImageAttachment[];
  currentPlan?: StrategyPlan;
  maxRepairRetries?: number;
  signal?: AbortSignal;
  onProgress?: (event: AiProgressEvent) => void;
}

/**
 * End-to-end StrategyPlan generation with detailed validation and up to `maxRepairRetries`
 * automatic self-repair loops when fatal schema/reference errors are detected.
 */
export async function generateStrategyWithAi(
  options: GenerateStrategyOptions
): Promise<AiGenerationResult> {
  const {
    settings,
    mode,
    prompt,
    images,
    currentPlan,
    maxRepairRetries = 2,
    signal,
    onProgress,
  } = options;

  const maxAttempts = 1 + Math.max(0, maxRepairRetries);
  const systemPrompt = getSystemPrompt();

  let savedBg: string | undefined;
  let savedBgOpacity: number | undefined;
  let initialUserText: string;

  if (mode === 'refine' && currentPlan) {
    const stripped = stripPlanForPrompt(currentPlan);
    savedBg = stripped.savedBackgroundImage;
    savedBgOpacity = stripped.savedBackgroundOpacity;
    initialUserText = buildRefineUserPrompt(
      stripped.strippedPlan,
      prompt,
      images.length,
      Boolean(savedBg)
    );
  } else {
    initialUserText = buildNewGenerationUserPrompt(prompt, images.length);
  }

  const messages: ChatMessage[] = [
    {
      role: 'user',
      text: initialUserText,
      images: images.length > 0 ? images : undefined,
    },
  ];

  let lastErrors: string[] = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (signal?.aborted) {
      throw new AiClientError('AI生成をキャンセルしました。');
    }

    onProgress?.({
      phase: attempt === 1 ? 'requesting' : 'retrying',
      attempt,
      maxAttempts,
      message:
        attempt === 1
          ? `AI（${settings.model}）へリクエスト送信中...`
          : `整合性エラーを検出したため自動修復中... (${attempt - 1}/${maxRepairRetries})`,
      lastErrors: attempt > 1 ? lastErrors : undefined,
    });

    const rawResponse = await sendCompletion(settings, systemPrompt, messages, signal, true);

    onProgress?.({
      phase: 'validating',
      attempt,
      maxAttempts,
      message: '生成されたJSONと座標・ID整合性を検証中...',
    });

    const validation = validateStrategyPlanDetailed(rawResponse);
    if (validation.valid && validation.plan) {
      const restoredPlan = restorePlanAssets(validation.plan, savedBg, savedBgOpacity);
      onProgress?.({
        phase: 'done',
        attempt,
        maxAttempts,
        message: '検証に合格しました。内容を確認して適用できます。',
      });
      return {
        plan: restoredPlan,
        warnings: validation.warnings,
        rawJson: JSON.stringify(restoredPlan, null, 2),
        attempts: attempt,
        modelUsed: settings.model.trim(),
      };
    }

    lastErrors = validation.errors;
    if (attempt < maxAttempts) {
      // Append previous output & concrete validation errors for self-repair
      const truncatedPrev =
        (validation.extractedJson || rawResponse).slice(0, 24000);
      messages.push({ role: 'assistant', text: truncatedPrev });
      messages.push({ role: 'user', text: buildRepairPrompt(validation.errors) });
    }
  }

  throw new AiClientError(
    `自動修復リトライ（${maxRepairRetries}回）後も有効なJSONを生成できませんでした:\n${lastErrors
      .slice(0, 8)
      .map((e) => `・${e}`)
      .join('\n')}`
  );
}
