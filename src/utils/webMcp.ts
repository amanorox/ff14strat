/**
 * WebMCP (Web Model Context Protocol) browser compatibility adapter.
 *
 * Supports both:
 * 1. Latest W3C Draft (`window.toolManager`, Dec 2026 spec with `naturalLanguageProperties`
 *    and enum-based `ToolAnnotations`: `effectHint`, `outputTrustHint`, `audienceHint`).
 * 2. Current Chrome Origin Trial / flag implementation (`document.modelContext`,
 *    flat tool shape with boolean hints: `readOnlyHint`, `consequentialHint`,
 *    `untrustedContentHint`, `debugging`).
 *
 * On unsupported browsers (such as Firefox or Safari, or Chrome without WebMCP enabled),
 * all helpers safely no-op without throwing errors or unhandled promise rejections.
 */

export type WebMcpBackendKind = 'toolManager' | 'modelContext' | 'none';

export type WebMcpEffectHint = 'unknown' | 'none' | 'modifies' | 'consequential';
export type WebMcpOutputTrustHint = 'unknown' | 'trusted' | 'untrusted';
export type WebMcpAudienceHint = 'unknown' | 'user' | 'developer';

export type JsonSchemaObject = Record<string, unknown>;

export interface WebMcpExecuteContext {
  signal?: AbortSignal;
}

export interface WebMcpToolDefinition {
  /** Tool identifier (1..128 chars, ASCII alphanumeric, '_', '-', '.'). */
  name: string;
  /** Human-readable label shown in browser/agent UIs. */
  title: string;
  /** Concise natural-language description for agents. */
  description: string;
  /** JSON Schema describing the input object. */
  inputSchema: JsonSchemaObject;
  /** JSON Schema describing the JSON-serializable return value. */
  outputSchema: JsonSchemaObject;
  /** Side-effect classification for agent safety prompts. */
  effectHint: WebMcpEffectHint;
  /** Output trustworthiness hint (set 'untrusted' when returning user-authored content). */
  outputTrustHint: WebMcpOutputTrustHint;
  /** Target audience ('user' for normal tools, 'developer' for diagnostics). */
  audienceHint?: WebMcpAudienceHint;
  /** Tool execution callback returning a JSON-serializable object. */
  execute: (
    input: Record<string, unknown>,
    context: WebMcpExecuteContext
  ) => unknown | Promise<unknown>;
}

/** W3C Draft (Dec 2026) `window.toolManager` shape. */
interface NativeToolManagerTool {
  name: string;
  naturalLanguageProperties: {
    title?: string;
    description: string;
    inputSchema: JsonSchemaObject;
    outputSchema: JsonSchemaObject;
    annotations?: {
      effectHint?: WebMcpEffectHint;
      outputTrustHint?: WebMcpOutputTrustHint;
      audienceHint?: WebMcpAudienceHint;
    };
  };
  execute: (
    inputObject: unknown,
    options?: { signal?: AbortSignal }
  ) => Promise<unknown>;
}

interface NativeToolManager {
  registerTool: (
    tool: NativeToolManagerTool,
    options?: { signal?: AbortSignal }
  ) => Promise<void> | void;
  waitForToolsUntil?: (promise: Promise<unknown>) => void;
}

/** Chrome Origin Trial (Chrome 150-160+) `document.modelContext` shape. */
interface NativeModelContextTool {
  name: string;
  title?: string;
  description: string;
  inputSchema?: JsonSchemaObject;
  outputSchema?: JsonSchemaObject;
  annotations?: {
    readOnlyHint?: boolean;
    consequentialHint?: boolean;
    untrustedContentHint?: boolean;
    debugging?: boolean;
  };
  execute: (
    inputObject: unknown,
    options?: { signal?: AbortSignal }
  ) => Promise<unknown>;
}

interface NativeModelContext {
  registerTool: (
    tool: NativeModelContextTool,
    options?: { signal?: AbortSignal }
  ) => Promise<void> | void;
  waitForToolsUntil?: (promise: Promise<unknown>) => void;
}

type ResolvedBackend =
  | { kind: 'toolManager'; api: NativeToolManager }
  | { kind: 'modelContext'; api: NativeModelContext }
  | { kind: 'none' };

export interface WebMcpRegistrationHandle {
  supported: boolean;
  backend: WebMcpBackendKind;
  /** Resolves once all registration attempts settle (never rejects). */
  ready: Promise<{ registered: string[]; failed: string[] }>;
  /** Safely unregisters all tools registered by this handle. */
  dispose: () => void;
}

function getWindowToolManager(): NativeToolManager | null {
  try {
    if (typeof window === 'undefined') return null;
    const candidate = (window as Window & { toolManager?: unknown }).toolManager;
    if (
      candidate !== null &&
      typeof candidate === 'object' &&
      typeof (candidate as Partial<NativeToolManager>).registerTool === 'function'
    ) {
      return candidate as NativeToolManager;
    }
  } catch {
    // Ignore SecurityError / restricted getter errors on unsupported or sandboxed contexts
  }
  return null;
}

function getDocumentModelContext(): NativeModelContext | null {
  try {
    if (typeof document === 'undefined') return null;
    const candidate = (document as Document & { modelContext?: unknown }).modelContext;
    if (
      candidate !== null &&
      typeof candidate === 'object' &&
      typeof (candidate as Partial<NativeModelContext>).registerTool === 'function'
    ) {
      return candidate as NativeModelContext;
    }
  } catch {
    // Ignore restricted getter errors
  }
  return null;
}

function resolveWebMcpBackend(): ResolvedBackend {
  const toolManager = getWindowToolManager();
  if (toolManager) {
    return { kind: 'toolManager', api: toolManager };
  }
  const modelContext = getDocumentModelContext();
  if (modelContext) {
    return { kind: 'modelContext', api: modelContext };
  }
  return { kind: 'none' };
}

/**
 * Detects which WebMCP browser API is available in the current environment.
 * Always returns `'none'` on unsupported browsers (e.g., Firefox, Safari) without throwing.
 */
export function detectWebMcpBackend(): WebMcpBackendKind {
  return resolveWebMcpBackend().kind;
}

function normalizeInputObject(raw: unknown): Record<string, unknown> {
  if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('{')) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        // Fallback to empty object
      }
    }
  }
  return {};
}

function wrapExecute(
  tool: WebMcpToolDefinition
): (inputObject: unknown, options?: { signal?: AbortSignal }) => Promise<unknown> {
  return async (inputObject: unknown, options?: { signal?: AbortSignal }) => {
    const signal = options?.signal;
    if (signal?.aborted) {
      throw new DOMException('Tool execution was aborted.', 'AbortError');
    }
    const normalizedInput = normalizeInputObject(inputObject);
    return await tool.execute(normalizedInput, { signal });
  };
}

function toToolManagerTool(tool: WebMcpToolDefinition): NativeToolManagerTool {
  return {
    name: tool.name,
    naturalLanguageProperties: {
      title: tool.title,
      description: tool.description,
      inputSchema: tool.inputSchema,
      outputSchema: tool.outputSchema,
      annotations: {
        effectHint: tool.effectHint,
        outputTrustHint: tool.outputTrustHint,
        audienceHint: tool.audienceHint ?? 'user',
      },
    },
    execute: wrapExecute(tool),
  };
}

function toModelContextTool(
  tool: WebMcpToolDefinition,
  includeOutputSchema: boolean
): NativeModelContextTool {
  const payload: NativeModelContextTool = {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: tool.inputSchema,
    annotations: {
      readOnlyHint: tool.effectHint === 'none',
      consequentialHint: tool.effectHint === 'consequential',
      untrustedContentHint: tool.outputTrustHint === 'untrusted',
      debugging: tool.audienceHint === 'developer',
    },
    execute: wrapExecute(tool),
  };
  if (includeOutputSchema) {
    payload.outputSchema = tool.outputSchema;
  }
  return payload;
}

/**
 * Registers a list of tools with the browser's WebMCP API if available.
 * Safe to call unconditionally in React effects across all browsers (including Firefox).
 */
export function registerWebMcpTools(tools: WebMcpToolDefinition[]): WebMcpRegistrationHandle {
  const backend = resolveWebMcpBackend();
  if (backend.kind === 'none') {
    return {
      supported: false,
      backend: 'none',
      ready: Promise.resolve({ registered: [], failed: [] }),
      dispose: () => {},
    };
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const registerOptions = controller ? { signal: controller.signal } : undefined;

  const ready = (async (): Promise<{ registered: string[]; failed: string[] }> => {
    const registered: string[] = [];
    const failed: string[] = [];

    for (const tool of tools) {
      if (controller?.signal.aborted) break;
      try {
        if (backend.kind === 'toolManager') {
          await Promise.resolve(
            backend.api.registerTool(toToolManagerTool(tool), registerOptions)
          );
          registered.push(tool.name);
        } else {
          try {
            await Promise.resolve(
              backend.api.registerTool(toModelContextTool(tool, true), registerOptions)
            );
            registered.push(tool.name);
          } catch {
            // Fallback for Chrome 151-158 before outputSchema support was added in Chrome 159
            if (controller?.signal.aborted) break;
            await Promise.resolve(
              backend.api.registerTool(toModelContextTool(tool, false), registerOptions)
            );
            registered.push(tool.name);
          }
        }
      } catch {
        failed.push(tool.name);
      }
    }

    return { registered, failed };
  })();

  // Signal async tool readiness to browser agents (Chrome 160+ / W3C Draft)
  try {
    if (typeof backend.api.waitForToolsUntil === 'function') {
      backend.api.waitForToolsUntil(ready);
    }
  } catch {
    // Ignore waitForToolsUntil incompatibilities
  }

  return {
    supported: true,
    backend: backend.kind,
    ready,
    dispose: () => {
      try {
        controller?.abort();
      } catch {
        // Ignore abort errors on cleanup
      }
    },
  };
}
