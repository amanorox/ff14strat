import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  ImagePlus,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { StrategyPlan } from '../types/strategy';
import {
  AiGenerationMode,
  AiGenerationResult,
  AiProgressEvent,
  fetchAvailableModels,
  generateStrategyWithAi,
  testAiConnection,
} from '../utils/aiClient';
import {
  AiImageAttachment,
  formatByteSize,
  MAX_AI_IMAGE_DIMENSION,
  MAX_AI_IMAGES,
  prepareAiImage,
} from '../utils/aiImage';
import { SAMPLE_PROMPTS } from '../utils/aiPrompt';
import {
  AiProviderType,
  AiSettings,
  clearStoredApiKey,
  COMPATIBLE_PRESETS,
  DEFAULT_MODELS,
  isAiReady,
  loadAiSettings,
  saveAiSettings,
  SUGGESTED_MODELS,
} from '../utils/aiSettings';

interface AiGenerateModalProps {
  currentPlan: StrategyPlan;
  onApply: (plan: StrategyPlan, mode: AiGenerationMode) => void;
  onClose: () => void;
}

type ModalTab = 'generate' | 'settings';

const PROVIDER_LABELS: Record<AiProviderType, { name: string; badge: string; desc: string }> = {
  gemini: {
    name: 'Google Gemini',
    badge: '無料枠あり',
    desc: 'Google AI Studio の APIキーで利用（画像入力・JSON出力対応）',
  },
  openai: {
    name: 'OpenAI',
    badge: '標準API',
    desc: 'api.openai.com の公式エンドポイント（GPT-4.1 / 4o 系）',
  },
  openai_compatible: {
    name: 'OpenAI 互換',
    badge: 'カスタムURL',
    desc: 'OpenRouter / Groq / ローカル Ollama・LM Studio 等',
  },
};

const REFINE_QUICK_HINTS: Array<{ label: string; text: string }> = [
  {
    label: 'ロール別メモを充実',
    text: '全ステップの roleNotes を8ロール分わかりやすく充実させて',
  },
  {
    label: '着弾前の待機を延長',
    text: '着弾前の待機ステップを少し長めにして見やすくして',
  },
  {
    label: '安置・矢印の注釈を追加',
    text: '安置や移動方向がわかる図形・テキスト注釈を追加して',
  },
];

export const AiGenerateModal: React.FC<AiGenerateModalProps> = ({
  currentPlan,
  onApply,
  onClose,
}) => {
  const [settings, setSettings] = useState<AiSettings>(() => loadAiSettings());
  const [activeTab, setActiveTab] = useState<ModalTab>(() =>
    isAiReady(loadAiSettings()) ? 'generate' : 'settings'
  );

  // Settings tab states
  const [showApiKey, setShowApiKey] = useState<boolean>(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [isFetchingModels, setIsFetchingModels] = useState<boolean>(false);
  const [modelsMessage, setModelsMessage] = useState<string | null>(null);
  const [isTestingConnection, setIsTestingConnection] = useState<boolean>(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  // Generate tab states
  const [mode, setMode] = useState<AiGenerationMode>('new');
  const [promptText, setPromptText] = useState<string>('');
  const [images, setImages] = useState<AiImageAttachment[]>([]);
  const [isDraggingFiles, setIsDraggingFiles] = useState<boolean>(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [progress, setProgress] = useState<AiProgressEvent | null>(null);
  const [genError, setGenError] = useState<string | null>(null);
  const [result, setResult] = useState<AiGenerationResult | null>(null);
  const [showRawJson, setShowRawJson] = useState<boolean>(false);
  const [copiedJson, setCopiedJson] = useState<boolean>(false);

  const abortControllerRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const ready = isAiReady(settings);

  // Persist settings whenever edited
  const updateSettings = useCallback((updater: (prev: AiSettings) => AiSettings) => {
    setSettings((prev) => {
      const next = updater(prev);
      saveAiSettings(next);
      return next;
    });
    setTestResult(null);
  }, []);

  // Abort ongoing request on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  // Close modal on Escape (when not generating)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isGenerating) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isGenerating, onClose]);

  const handleAddImageFiles = useCallback(
    async (fileList: FileList | File[]) => {
      setImageError(null);
      const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
      if (files.length === 0) return;

      const remainingSlots = MAX_AI_IMAGES - images.length;
      if (remainingSlots <= 0) {
        setImageError(`画像は最大 ${MAX_AI_IMAGES} 枚まで添付できます。`);
        return;
      }

      const targetFiles = files.slice(0, remainingSlots);
      const nextAttachments: AiImageAttachment[] = [];
      for (const file of targetFiles) {
        try {
          const prepared = await prepareAiImage(
            file,
            file.name || 'pasted-image.png',
            MAX_AI_IMAGE_DIMENSION
          );
          nextAttachments.push(prepared);
        } catch (err) {
          setImageError(err instanceof Error ? err.message : '画像の処理に失敗しました。');
        }
      }

      if (nextAttachments.length > 0) {
        setImages((prev) => [...prev, ...nextAttachments].slice(0, MAX_AI_IMAGES));
      }
      if (files.length > remainingSlots) {
        setImageError(`画像は最大 ${MAX_AI_IMAGES} 枚までです（超過分は除外されました）。`);
      }
    },
    [images.length]
  );

  // Support Ctrl+V image paste anywhere inside the modal while on Generate tab
  useEffect(() => {
    if (activeTab !== 'generate') return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const imageFiles: File[] = [];
      for (const item of Array.from(items)) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) imageFiles.push(f);
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        void handleAddImageFiles(imageFiles);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [activeTab, handleAddImageFiles]);

  const handleSwitchProvider = (provider: AiProviderType) => {
    setFetchedModels([]);
    setModelsMessage(null);
    updateSettings((prev) => {
      const updatedMap = {
        ...prev.modelsByProvider,
        [prev.provider]: prev.model.trim() || DEFAULT_MODELS[prev.provider],
      };
      return {
        ...prev,
        provider,
        modelsByProvider: updatedMap,
        model: updatedMap[provider] || DEFAULT_MODELS[provider],
      };
    });
  };

  const handleFetchModels = async () => {
    setIsFetchingModels(true);
    setModelsMessage(null);
    try {
      const list = await fetchAvailableModels(settings);
      setFetchedModels(list);
      if (list.length === 0) {
        setModelsMessage('利用可能なモデルが見つかりませんでした。手動でモデル名を入力してください。');
      } else {
        setModelsMessage(`${list.length} 件のモデルを取得しました。`);
      }
    } catch (err) {
      setModelsMessage(err instanceof Error ? err.message : 'モデル一覧の取得に失敗しました。');
    } finally {
      setIsFetchingModels(false);
    }
  };

  const handleTestConnection = async () => {
    setIsTestingConnection(true);
    setTestResult(null);
    try {
      const msg = await testAiConnection(settings);
      setTestResult({ ok: true, message: msg });
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : '接続テストに失敗しました。',
      });
    } finally {
      setIsTestingConnection(false);
    }
  };

  const handleClearApiKey = () => {
    clearStoredApiKey();
    updateSettings((prev) => ({ ...prev, apiKey: '' }));
    setTestResult(null);
  };

  const handleGenerate = async () => {
    if (!ready) {
      setActiveTab('settings');
      return;
    }
    if (!promptText.trim() && images.length === 0) {
      setGenError('攻略メモ・修正指示のテキストを入力するか、散開図などの画像を添付してください。');
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsGenerating(true);
    setGenError(null);
    setResult(null);
    setShowRawJson(false);
    setProgress({
      phase: 'requesting',
      attempt: 1,
      maxAttempts: 3,
      message: 'リクエストを準備中...',
    });

    try {
      const generated = await generateStrategyWithAi({
        settings,
        mode,
        prompt: promptText,
        images,
        currentPlan: mode === 'refine' ? currentPlan : undefined,
        maxRepairRetries: 2,
        signal: controller.signal,
        onProgress: (ev) => setProgress(ev),
      });
      setResult(generated);
    } catch (err) {
      setGenError(err instanceof Error ? err.message : 'AI生成中にエラーが発生しました。');
    } finally {
      setIsGenerating(false);
      abortControllerRef.current = null;
    }
  };

  const handleCancelGenerate = () => {
    abortControllerRef.current?.abort();
  };

  const handleCopyJson = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.rawJson);
      setCopiedJson(true);
      window.setTimeout(() => setCopiedJson(false), 1800);
    } catch {
      // Clipboard write unavailable
    }
  };

  const handleCloseModal = () => {
    if (isGenerating) {
      abortControllerRef.current?.abort();
    }
    onClose();
  };

  const providerBadgeText =
    settings.provider === 'gemini'
      ? 'Gemini'
      : settings.provider === 'openai'
        ? 'OpenAI'
        : 'OpenAI互換';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-2 backdrop-blur-sm sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isGenerating) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-modal-title"
        className="flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 text-slate-100 shadow-2xl"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-violet-500/20 text-violet-300 ring-1 ring-violet-400/40">
              <Sparkles className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 id="ai-modal-title" className="truncate text-sm font-bold text-white">
                AI 自動データ作成
              </h2>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <span
                  className={`inline-block h-1.5 w-1.5 rounded-full ${
                    ready ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                />
                <span className="truncate">
                  {ready
                    ? `${providerBadgeText} / ${settings.model}`
                    : 'API設定を行ってください'}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleCloseModal}
            aria-label="閉じる"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tab Bar */}
        <div className="flex border-b border-slate-800 bg-slate-950/60 px-4 pt-2">
          <button
            type="button"
            onClick={() => setActiveTab('generate')}
            className={`flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-bold transition ${
              activeTab === 'generate'
                ? 'border-violet-400 text-violet-200'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Wand2 className="h-3.5 w-3.5" />
            生成・修正
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`relative flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-bold transition ${
              activeTab === 'settings'
                ? 'border-violet-400 text-violet-200'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <KeyRound className="h-3.5 w-3.5" />
            API設定
            {!ready && (
              <span className="ml-0.5 inline-block h-2 w-2 rounded-full bg-amber-400" />
            )}
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {activeTab === 'settings' ? (
            <div className="space-y-4">
              {/* Security & Transparency Note */}
              <div className="flex items-start gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-950/25 p-3 text-xs text-emerald-100">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                <div className="space-y-0.5 leading-relaxed">
                  <div className="font-semibold text-emerald-200">
                    ブラウザ直接通信（BYOK 方式）
                  </div>
                  <p className="text-[11px] text-emerald-100/80">
                    APIキーはお使いのブラウザから選択したAIプロバイダーへ直接送信されます。
                    本ツールのサーバーには送信・保存されず、JSON保存や共有データにも含まれません。
                  </p>
                </div>
              </div>

              {/* Provider Selector */}
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-200">
                  AI プロバイダー
                </label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {(['gemini', 'openai', 'openai_compatible'] as AiProviderType[]).map((pid) => {
                    const info = PROVIDER_LABELS[pid];
                    const selected = settings.provider === pid;
                    return (
                      <button
                        key={pid}
                        type="button"
                        onClick={() => handleSwitchProvider(pid)}
                        className={`rounded-lg border p-2.5 text-left transition ${
                          selected
                            ? 'border-violet-400 bg-violet-500/15 ring-1 ring-violet-400/40'
                            : 'border-slate-700 bg-slate-950/60 hover:border-slate-600 hover:bg-slate-800/60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-bold text-white">{info.name}</span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              pid === 'gemini'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-slate-800 text-slate-300'
                            }`}
                          >
                            {info.badge}
                          </span>
                        </div>
                        <p className="mt-1 text-[10px] leading-snug text-slate-400">{info.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Custom Base URL (OpenAI Compatible only) */}
              {settings.provider === 'openai_compatible' && (
                <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <label
                      htmlFor="ai-base-url"
                      className="text-xs font-semibold text-slate-200"
                    >
                      ベース URL（OpenAI 互換エンドポイント）
                    </label>
                    <div className="flex flex-wrap gap-1">
                      {COMPATIBLE_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() =>
                            updateSettings((prev) => ({
                              ...prev,
                              baseUrl: preset.baseUrl,
                              model: preset.defaultModel,
                              modelsByProvider: {
                                ...prev.modelsByProvider,
                                openai_compatible: preset.defaultModel,
                              },
                            }))
                          }
                          title={preset.note}
                          className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-200 transition hover:border-violet-400/50 hover:bg-slate-700"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    id="ai-base-url"
                    type="url"
                    value={settings.baseUrl}
                    onChange={(e) =>
                      updateSettings((prev) => ({ ...prev, baseUrl: e.target.value }))
                    }
                    placeholder="https://openrouter.ai/api/v1"
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-violet-400 focus:outline-none"
                  />
                  <p className="text-[10px] text-slate-400">
                    末尾の `/chat/completions` は自動付与されます。ローカル Ollama / LM Studio 利用時は APIキー空欄でも送信できます。
                  </p>
                </div>
              )}

              {/* API Key Input */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label htmlFor="ai-api-key" className="text-xs font-semibold text-slate-200">
                    API キー
                    {settings.provider === 'openai_compatible' && (
                      <span className="ml-1.5 text-[10px] font-normal text-slate-400">
                        （ローカルLLMの場合は空欄可）
                      </span>
                    )}
                  </label>
                  {settings.apiKey && (
                    <button
                      type="button"
                      onClick={handleClearApiKey}
                      className="flex items-center gap-1 text-[11px] text-rose-300 hover:text-rose-200"
                    >
                      <Trash2 className="h-3 w-3" />
                      キーを消去
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    id="ai-api-key"
                    type={showApiKey ? 'text' : 'password'}
                    autoComplete="off"
                    spellCheck={false}
                    value={settings.apiKey}
                    onChange={(e) =>
                      updateSettings((prev) => ({ ...prev, apiKey: e.target.value }))
                    }
                    placeholder={
                      settings.provider === 'gemini'
                        ? 'AIza...'
                        : settings.provider === 'openai'
                          ? 'sk-...'
                          : 'sk-or-... (ローカルは空欄可)'
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2 pr-9 pl-3 font-mono text-xs text-white placeholder-slate-500 focus:border-violet-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowApiKey((v) => !v)}
                    aria-label={showApiKey ? 'APIキーを隠す' : 'APIキーを表示'}
                    className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-white"
                  >
                    {showApiKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>

                {/* Persistence Checkbox */}
                <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-slate-800 bg-slate-950/50 p-2.5">
                  <input
                    type="checkbox"
                    checked={settings.persistApiKey}
                    onChange={(e) =>
                      updateSettings((prev) => ({ ...prev, persistApiKey: e.target.checked }))
                    }
                    className="mt-0.5 h-3.5 w-3.5 accent-violet-500"
                  />
                  <span className="text-[11px] leading-snug text-slate-300">
                    <span className="font-semibold text-white">
                      このブラウザにAPIキーを永続保存する（localStorage）
                    </span>
                    <br />
                    <span className="text-slate-400">
                      OFF（既定）の場合は現在のタブを閉じると自動で消去されます（sessionStorage）。共用PCではOFFを推奨します。
                    </span>
                  </span>
                </label>
              </div>

              {/* Model Input & Dynamic Model Discovery */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="ai-model" className="text-xs font-semibold text-slate-200">
                    モデル名
                  </label>
                  <button
                    type="button"
                    onClick={handleFetchModels}
                    disabled={isFetchingModels}
                    className="flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
                  >
                    {isFetchingModels ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3 w-3" />
                    )}
                    モデル一覧を取得
                  </button>
                </div>

                <input
                  id="ai-model"
                  type="text"
                  value={settings.model}
                  onChange={(e) =>
                    updateSettings((prev) => ({
                      ...prev,
                      model: e.target.value,
                      modelsByProvider: {
                        ...prev.modelsByProvider,
                        [prev.provider]: e.target.value,
                      },
                    }))
                  }
                  placeholder={DEFAULT_MODELS[settings.provider]}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white placeholder-slate-500 focus:border-violet-400 focus:outline-none"
                />

                {/* Dynamically Fetched Model Dropdown */}
                {fetchedModels.length > 0 && (
                  <select
                    value={fetchedModels.includes(settings.model) ? settings.model : ''}
                    onChange={(e) => {
                      if (!e.target.value) return;
                      updateSettings((prev) => ({
                        ...prev,
                        model: e.target.value,
                        modelsByProvider: {
                          ...prev.modelsByProvider,
                          [prev.provider]: e.target.value,
                        },
                      }));
                    }}
                    className="w-full rounded-lg border border-violet-500/40 bg-slate-950 px-3 py-1.5 font-mono text-xs text-violet-100 focus:border-violet-400 focus:outline-none"
                  >
                    <option value="">取得したモデル一覧から選択（{fetchedModels.length}件）...</option>
                    {fetchedModels.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                )}

                {modelsMessage && (
                  <p className="text-[11px] text-slate-300">{modelsMessage}</p>
                )}

                {/* Quick Suggested Models */}
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[10px] text-slate-400">定番候補:</span>
                  {SUGGESTED_MODELS[settings.provider].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() =>
                        updateSettings((prev) => ({
                          ...prev,
                          model: m,
                          modelsByProvider: {
                            ...prev.modelsByProvider,
                            [prev.provider]: m,
                          },
                        }))
                      }
                      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] transition ${
                        settings.model === m
                          ? 'border-violet-400 bg-violet-500/20 text-violet-200'
                          : 'border-slate-700 bg-slate-800/80 text-slate-300 hover:bg-slate-700'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              {/* Connection Test & Proceed */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3">
                <button
                  type="button"
                  onClick={handleTestConnection}
                  disabled={isTestingConnection || !ready}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {isTestingConnection ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  )}
                  接続テスト
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('generate')}
                  disabled={!ready}
                  className="flex items-center gap-1.5 rounded-lg bg-violet-500 px-4 py-1.5 text-xs font-bold text-white shadow transition hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  生成画面へ進む
                </button>
              </div>

              {testResult && (
                <div
                  className={`rounded-lg border px-3 py-2 text-xs ${
                    testResult.ok
                      ? 'border-emerald-500/40 bg-emerald-950/35 text-emerald-200'
                      : 'border-rose-500/40 bg-rose-950/35 text-rose-200'
                  }`}
                >
                  {testResult.message}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {/* Warning if API settings incomplete */}
              {!ready && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-950/35 px-3 py-2.5 text-xs text-amber-200">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
                    <span>AIを利用するには APIキーとモデルの設定が必要です。</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('settings')}
                    className="shrink-0 rounded-md bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:bg-amber-400"
                  >
                    API設定を開く
                  </button>
                </div>
              )}

              {/* Mode Switcher */}
              <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-slate-800 bg-slate-950 p-1">
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={() => {
                    setMode('new');
                    setGenError(null);
                  }}
                  className={`rounded-md px-3 py-2 text-xs font-bold transition ${
                    mode === 'new'
                      ? 'bg-violet-500 text-white shadow'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  新規作成
                </button>
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={() => {
                    setMode('refine');
                    setGenError(null);
                  }}
                  className={`rounded-md px-3 py-2 text-xs font-bold transition ${
                    mode === 'refine'
                      ? 'bg-sky-500 text-slate-950 shadow'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  現在のデータを修正
                </button>
              </div>

              {mode === 'refine' && (
                <div className="rounded-lg border border-sky-500/30 bg-sky-950/25 px-3 py-2 text-[11px] text-sky-200">
                  <span className="font-semibold">編集対象:</span> 「{currentPlan.title}」（
                  {currentPlan.duration}秒 / {currentPlan.steps.length}ステップ /{' '}
                  {currentPlan.mechanics.length}ギミック）
                  <span className="ml-1 text-sky-300/80">
                    ※現在のデータを基に指示どおり修正します（適用後も Ctrl+Z で戻せます）
                  </span>
                </div>
              )}

              {/* Prompt Textarea */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="ai-prompt" className="text-xs font-semibold text-slate-200">
                    {mode === 'new'
                      ? '攻略メモ・タイムライン・マクロ'
                      : '修正指示（どこをどう変えたいか）'}
                  </label>
                  {mode === 'new' ? (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="text-[10px] text-slate-400">記入例:</span>
                      {SAMPLE_PROMPTS.map((sample) => (
                        <button
                          key={sample.id}
                          type="button"
                          disabled={isGenerating}
                          onClick={() => setPromptText(sample.text)}
                          className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-200 transition hover:border-violet-400/50 hover:bg-slate-700 disabled:opacity-45"
                        >
                          {sample.label}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1">
                      {REFINE_QUICK_HINTS.map((hint, idx) => (
                        <button
                          key={idx}
                          type="button"
                          disabled={isGenerating}
                          onClick={() =>
                            setPromptText((prev) =>
                              prev.trim() ? `${prev}\n${hint.text}` : hint.text
                            )
                          }
                          title={hint.text}
                          className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300 transition hover:bg-slate-700 disabled:opacity-45"
                        >
                          + {hint.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <textarea
                  id="ai-prompt"
                  rows={6}
                  disabled={isGenerating}
                  value={promptText}
                  onChange={(e) => setPromptText(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !isGenerating) {
                      e.preventDefault();
                      void handleGenerate();
                    }
                  }}
                  placeholder={
                    mode === 'new'
                      ? '例: ギミック名、フィールド形状、タイムライン（0:00〜）、散開位置や頭割り・扇誘導のルールなどを自由に入力してください。散開図のスクショを Ctrl+V で貼り付けることもできます。'
                      : '例: 「H1とH2の散開位置を入れ替えて」「扇範囲の着弾を1.5秒遅らせて」「ボス詠唱バーを追加して」など'
                  }
                  className="w-full resize-y rounded-lg border border-slate-700 bg-slate-950 p-3 text-xs leading-relaxed text-white placeholder-slate-500 focus:border-violet-400 focus:outline-none disabled:opacity-60"
                />
              </div>

              {/* Multimodal Image Dropzone */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-200">
                    参考画像の添付（任意・最大 {MAX_AI_IMAGES} 枚）
                  </span>
                  <span className="text-[10px] text-slate-400">
                    長辺最大 {MAX_AI_IMAGE_DIMENSION}px へ自動リサイズ / Ctrl+V 貼付対応
                  </span>
                </div>

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (!isGenerating) setIsDraggingFiles(true);
                  }}
                  onDragLeave={() => setIsDraggingFiles(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDraggingFiles(false);
                    if (!isGenerating && e.dataTransfer.files.length > 0) {
                      void handleAddImageFiles(e.dataTransfer.files);
                    }
                  }}
                  className={`rounded-lg border border-dashed p-3 transition ${
                    isDraggingFiles
                      ? 'border-violet-400 bg-violet-500/10'
                      : 'border-slate-700 bg-slate-950/40'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[11px] text-slate-400">
                      <ImagePlus className="h-4 w-4 shrink-0 text-slate-400" />
                      <span>散開図・攻略画像・メモをドロップ、Ctrl+V で貼り付け、または選択</span>
                    </div>
                    <button
                      type="button"
                      disabled={isGenerating || images.length >= MAX_AI_IMAGES}
                      onClick={() => fileInputRef.current?.click()}
                      className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-45"
                    >
                      画像を選択
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      multiple
                      onChange={(e) => {
                        if (e.target.files) {
                          void handleAddImageFiles(e.target.files);
                        }
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                  </div>

                  {images.length > 0 && (
                    <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {images.map((img) => (
                        <div
                          key={img.id}
                          className="group relative overflow-hidden rounded-md border border-slate-700 bg-slate-900"
                        >
                          <img
                            src={img.dataUrl}
                            alt={img.name}
                            className="h-20 w-full object-cover"
                          />
                          <div className="truncate bg-slate-950/90 px-1.5 py-1 text-[10px] text-slate-300">
                            {img.width}×{img.height} ({formatByteSize(img.sizeBytes)})
                          </div>
                          {!isGenerating && (
                            <button
                              type="button"
                              onClick={() =>
                                setImages((prev) => prev.filter((item) => item.id !== img.id))
                              }
                              aria-label="画像を削除"
                              className="absolute top-1 right-1 rounded-full bg-slate-950/85 p-1 text-slate-200 opacity-90 transition hover:bg-rose-600 hover:text-white"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {imageError && <p className="text-[11px] text-rose-300">{imageError}</p>}
              </div>

              {/* Action Row */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] text-slate-400">
                  Ctrl+Enter でも実行可 / バリデーション失敗時は最大2回自動修復
                </span>
                <div className="flex items-center gap-2">
                  {isGenerating ? (
                    <button
                      type="button"
                      onClick={handleCancelGenerate}
                      className="flex items-center gap-1.5 rounded-lg border border-rose-500/50 bg-rose-500/15 px-3.5 py-2 text-xs font-bold text-rose-200 transition hover:bg-rose-500/25"
                    >
                      <X className="h-3.5 w-3.5" />
                      キャンセル
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleGenerate}
                      disabled={!ready || (!promptText.trim() && images.length === 0)}
                      className="flex items-center gap-1.5 rounded-lg bg-violet-500 px-4 py-2 text-xs font-bold text-white shadow transition hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {mode === 'new' ? 'AIで攻略データを生成' : 'AIで現在のデータを修正'}
                    </button>
                  )}
                </div>
              </div>

              {/* Live Progress Indicator */}
              {isGenerating && progress && (
                <div className="space-y-1.5 rounded-lg border border-violet-500/40 bg-violet-950/25 p-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-violet-200">
                    <Loader2 className="h-4 w-4 animate-spin text-violet-400" />
                    <span>{progress.message}</span>
                  </div>
                  {progress.lastErrors && progress.lastErrors.length > 0 && (
                    <div className="rounded bg-slate-950/70 px-2.5 py-1.5 text-[10px] text-amber-200/90">
                      <div className="mb-0.5 font-semibold">検出されたエラー（自動修復中）:</div>
                      <ul className="list-disc space-y-0.5 pl-4">
                        {progress.lastErrors.slice(0, 4).map((e, i) => (
                          <li key={i}>{e}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* Error Banner */}
              {genError && !isGenerating && (
                <div className="space-y-2 rounded-lg border border-rose-500/40 bg-rose-950/35 p-3 text-xs text-rose-200">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                    <pre className="whitespace-pre-wrap font-sans leading-relaxed">{genError}</pre>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => setActiveTab('settings')}
                      className="rounded border border-rose-400/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-medium text-rose-100 hover:bg-rose-500/25"
                    >
                      API設定を確認
                    </button>
                  </div>
                </div>
              )}

              {/* Generated Result Preview & Apply */}
              {result && !isGenerating && (
                <div className="space-y-3 rounded-xl border border-emerald-500/40 bg-emerald-950/20 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-emerald-200">
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                      <span>生成完了 — 内容を確認してキャンバスに適用できます</span>
                    </div>
                    <span className="rounded bg-slate-900/80 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                      {result.modelUsed}
                      {result.attempts > 1 ? ` (自動修復 ${result.attempts - 1}回)` : ''}
                    </span>
                  </div>

                  {/* Summary Metrics */}
                  <div className="rounded-lg border border-slate-800 bg-slate-950/80 p-3">
                    <div className="text-sm font-bold text-white">{result.plan.title}</div>
                    {result.plan.description && (
                      <p className="mt-0.5 text-[11px] text-slate-300">{result.plan.description}</p>
                    )}
                    <div className="mt-2 flex flex-wrap gap-1.5 text-[10px]">
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-200">
                        尺: {result.plan.duration}秒
                      </span>
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-200">
                        フィールド: {result.plan.arena.shape === 'circle' ? '円形' : '正方形'} (r=
                        {result.plan.arena.radius}m)
                      </span>
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-200">
                        アクター: {result.plan.actors.length}体
                      </span>
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-200">
                        ステップ: {result.plan.steps.length}件
                      </span>
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-200">
                        ギミック: {result.plan.mechanics.length}件
                      </span>
                      {(result.plan.annotations?.length ?? 0) > 0 && (
                        <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-200">
                          注釈: {result.plan.annotations?.length}件
                        </span>
                      )}
                    </div>

                    {/* Step Timeline Preview */}
                    <div className="mt-2.5 max-h-36 space-y-1 overflow-y-auto border-t border-slate-800 pt-2">
                      {result.plan.steps.map((step) => (
                        <div
                          key={step.id}
                          className="flex items-baseline gap-2 text-[11px] text-slate-300"
                        >
                          <span className="w-11 shrink-0 font-mono text-[10px] text-amber-300">
                            {step.time.toFixed(1)}s
                          </span>
                          <span className="font-semibold text-slate-100">{step.title}</span>
                          {step.description && (
                            <span className="truncate text-[10px] text-slate-400">
                              — {step.description}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Non-fatal Warnings */}
                  {result.warnings.length > 0 && (
                    <div className="rounded-lg border border-amber-500/40 bg-amber-950/35 p-2.5 text-[11px] text-amber-200">
                      <div className="mb-1 flex items-center gap-1.5 font-semibold">
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                        確認事項（{result.warnings.length}件）
                      </div>
                      <ul className="list-disc space-y-0.5 pl-4 text-[10px] text-amber-100/90">
                        {result.warnings.map((w, i) => (
                          <li key={i}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Collapsible Raw JSON Preview */}
                  <div className="rounded-lg border border-slate-800 bg-slate-950/70">
                    <div className="flex items-center justify-between px-3 py-1.5">
                      <button
                        type="button"
                        onClick={() => setShowRawJson((v) => !v)}
                        className="flex items-center gap-1 text-[11px] font-medium text-slate-300 hover:text-white"
                      >
                        {showRawJson ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" />
                        )}
                        生成された JSON を確認
                      </button>
                      <button
                        type="button"
                        onClick={handleCopyJson}
                        className="flex items-center gap-1 rounded px-2 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800 hover:text-white"
                      >
                        {copiedJson ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-400" />
                            コピー済み
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            JSONをコピー
                          </>
                        )}
                      </button>
                    </div>
                    {showRawJson && (
                      <pre className="max-h-52 overflow-auto border-t border-slate-800 p-2.5 font-mono text-[10px] leading-relaxed text-slate-300">
                        {result.rawJson}
                      </pre>
                    )}
                  </div>

                  {/* Apply Actions */}
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setResult(null)}
                      className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-700"
                    >
                      結果をクリア
                    </button>
                    <button
                      type="button"
                      onClick={() => onApply(result.plan, mode)}
                      className="flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-bold text-slate-950 shadow transition hover:bg-emerald-400"
                    >
                      <Check className="h-3.5 w-3.5" />
                      キャンバスに適用
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
