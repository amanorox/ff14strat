export type AiProviderType = 'gemini' | 'openai' | 'openai_compatible';

export interface AiProviderModelDefaults {
  gemini: string;
  openai: string;
  openai_compatible: string;
}

export interface AiSettings {
  provider: AiProviderType;
  apiKey: string;
  model: string;
  baseUrl: string;
  persistApiKey: boolean;
  modelsByProvider: AiProviderModelDefaults;
}

export interface CompatibleEndpointPreset {
  id: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  requiresApiKey: boolean;
  note: string;
}

const CONFIG_STORAGE_KEY = 'ff14strategy_ai_config_v1';
const API_KEY_STORAGE_KEY = 'ff14strategy_ai_apikey_v1';

export const OPENAI_DEFAULT_BASE_URL = 'https://api.openai.com/v1';

export const DEFAULT_MODELS: AiProviderModelDefaults = {
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4.1-mini',
  openai_compatible: 'google/gemini-2.5-flash',
};

export const SUGGESTED_MODELS: Record<AiProviderType, string[]> = {
  gemini: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'],
  openai: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o-mini', 'gpt-4o'],
  openai_compatible: [
    'google/gemini-2.5-flash',
    'meta-llama/llama-3.3-70b-instruct:free',
    'qwen/qwen2.5-vl-72b-instruct:free',
    'llama-3.3-70b-versatile',
  ],
};

export const COMPATIBLE_PRESETS: CompatibleEndpointPreset[] = [
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemini-2.5-flash',
    requiresApiKey: true,
    note: '無料枠モデル（:free）を含む複数プロバイダーを利用可能',
  },
  {
    id: 'groq',
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    requiresApiKey: true,
    note: '高速推論・無料枠あり（一部モデルは画像入力非対応）',
  },
  {
    id: 'ollama',
    label: 'Ollama (ローカル)',
    baseUrl: 'http://localhost:11434/v1',
    defaultModel: 'qwen2.5:14b',
    requiresApiKey: false,
    note: 'APIキー不要。ブラウザ利用時は OLLAMA_ORIGINS 設定が必要な場合があります',
  },
  {
    id: 'lmstudio',
    label: 'LM Studio (ローカル)',
    baseUrl: 'http://localhost:1234/v1',
    defaultModel: 'local-model',
    requiresApiKey: false,
    note: 'APIキー不要。LM Studio 側の CORS を有効にして使用します',
  },
];

interface StoredAiConfig {
  provider: AiProviderType;
  model: string;
  baseUrl: string;
  persistApiKey: boolean;
  modelsByProvider?: Partial<AiProviderModelDefaults>;
}

export function getDefaultAiSettings(): AiSettings {
  return {
    provider: 'gemini',
    apiKey: '',
    model: DEFAULT_MODELS.gemini,
    baseUrl: COMPATIBLE_PRESETS[0].baseUrl,
    persistApiKey: false,
    modelsByProvider: { ...DEFAULT_MODELS },
  };
}

function isValidProvider(value: unknown): value is AiProviderType {
  return value === 'gemini' || value === 'openai' || value === 'openai_compatible';
}

export function loadAiSettings(): AiSettings {
  const defaults = getDefaultAiSettings();
  let config: Partial<StoredAiConfig> = {};

  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredAiConfig>;
      if (parsed && typeof parsed === 'object') {
        config = parsed;
      }
    }
  } catch {
    // Ignore malformed config
  }

  const provider: AiProviderType = isValidProvider(config.provider)
    ? config.provider
    : defaults.provider;
  const persistApiKey = Boolean(config.persistApiKey);
  const modelsByProvider: AiProviderModelDefaults = {
    gemini: config.modelsByProvider?.gemini || DEFAULT_MODELS.gemini,
    openai: config.modelsByProvider?.openai || DEFAULT_MODELS.openai,
    openai_compatible:
      config.modelsByProvider?.openai_compatible || DEFAULT_MODELS.openai_compatible,
  };
  const model =
    typeof config.model === 'string' && config.model.trim()
      ? config.model.trim()
      : modelsByProvider[provider];
  const baseUrl =
    typeof config.baseUrl === 'string' && config.baseUrl.trim()
      ? config.baseUrl.trim()
      : defaults.baseUrl;

  let apiKey = '';
  try {
    if (persistApiKey) {
      apiKey = localStorage.getItem(API_KEY_STORAGE_KEY) || '';
    } else {
      apiKey = sessionStorage.getItem(API_KEY_STORAGE_KEY) || '';
    }
  } catch {
    // Storage access unavailable
  }

  return {
    provider,
    apiKey,
    model,
    baseUrl,
    persistApiKey,
    modelsByProvider,
  };
}

export function saveAiSettings(settings: AiSettings): void {
  const modelsByProvider: AiProviderModelDefaults = {
    ...settings.modelsByProvider,
    [settings.provider]: settings.model.trim() || DEFAULT_MODELS[settings.provider],
  };

  const config: StoredAiConfig = {
    provider: settings.provider,
    model: settings.model.trim() || DEFAULT_MODELS[settings.provider],
    baseUrl: settings.baseUrl.trim() || COMPATIBLE_PRESETS[0].baseUrl,
    persistApiKey: settings.persistApiKey,
    modelsByProvider,
  };

  try {
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }

  const trimmedKey = settings.apiKey.trim();
  try {
    if (settings.persistApiKey) {
      if (trimmedKey) {
        localStorage.setItem(API_KEY_STORAGE_KEY, trimmedKey);
      } else {
        localStorage.removeItem(API_KEY_STORAGE_KEY);
      }
      sessionStorage.removeItem(API_KEY_STORAGE_KEY);
    } else {
      if (trimmedKey) {
        sessionStorage.setItem(API_KEY_STORAGE_KEY, trimmedKey);
      } else {
        sessionStorage.removeItem(API_KEY_STORAGE_KEY);
      }
      // Ensure no leftover key remains in localStorage when persistence is disabled
      localStorage.removeItem(API_KEY_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access errors
  }
}

export function clearStoredApiKey(): void {
  try {
    sessionStorage.removeItem(API_KEY_STORAGE_KEY);
    localStorage.removeItem(API_KEY_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export function getEffectiveBaseUrl(settings: AiSettings): string {
  const raw =
    settings.provider === 'openai'
      ? OPENAI_DEFAULT_BASE_URL
      : settings.baseUrl.trim() || COMPATIBLE_PRESETS[0].baseUrl;
  return raw.replace(/\/+$/, '');
}

export function isAiReady(settings: AiSettings): boolean {
  if (!settings.model.trim()) return false;
  if (settings.provider === 'openai_compatible') {
    return settings.baseUrl.trim().length > 0;
  }
  return settings.apiKey.trim().length > 0;
}
