import { GoogleGenAI } from '@google/genai';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../../config/app.config.js';
import {
  AiProvider,
  AiProviderError,
  AiStructuredRequest,
  AiStructuredResponse,
} from './ai-provider.interface.js';

export type GeminiInteractionClient = {
  interactions: {
    create: (params: Record<string, unknown>) => Promise<{
      output_text?: string;
      steps?: Array<{
        type?: string;
        content?: Array<{ type?: string; text?: string }>;
      }>;
      outputs?: Array<{ type?: string; text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number; total_tokens?: number };
    }>;
  };
};

function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (typeof timer.unref === 'function') timer.unref();
  });
}

function extractStatusCode(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as {
    status?: unknown;
    statusCode?: unknown;
    code?: unknown;
    response?: { status?: unknown };
  };
  for (const candidate of [e.status, e.statusCode, e.response?.status]) {
    if (typeof candidate === 'number' && candidate >= 100 && candidate <= 599) {
      return candidate;
    }
  }
  return undefined;
}

function extractErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.trim()) return msg.trim();
  }
  return 'Unknown AI provider error';
}

export function classifyGeminiError(err: unknown): AiProviderError {
  if (err instanceof AiProviderError) return err;

  const status = extractStatusCode(err);
  const rawMessage = extractErrorMessage(err);
  const lower = rawMessage.toLowerCase();

  if (lower.includes('timeout') || lower.includes('timed out') || lower.includes('aborted')) {
    return new AiProviderError(
      'AI_TIMEOUT',
      'The AI provider request timed out before completing root cause analysis. Retry the investigation.',
      true,
      504,
    );
  }

  if (status === 429 || lower.includes('rate limit') || lower.includes('quota') || lower.includes('resource_exhausted')) {
    return new AiProviderError(
      'AI_RATE_LIMITED',
      'The AI provider rate limit or quota was exceeded. Wait a moment and retry, or check your Gemini API plan quota.',
      true,
      429,
    );
  }

  if (
    status === 400 ||
    status === 401 ||
    status === 403 ||
    lower.includes('api key') ||
    lower.includes('invalid_argument') ||
    lower.includes('permission_denied') ||
    lower.includes('unauthenticated')
  ) {
    return new AiProviderError(
      'AI_AUTH_OR_CONFIG_ERROR',
      'The AI provider rejected the request credentials or configuration. Verify GEMINI_API_KEY in Settings > Secrets and AI_MODEL configuration.',
      false,
      status === 400 ? 400 : 502,
    );
  }

  if (status === 404 || lower.includes('not found') || lower.includes('model')) {
    return new AiProviderError(
      'AI_MODEL_NOT_FOUND',
      'The configured AI model is unavailable or invalid. Verify AI_MODEL on the backend server.',
      false,
      502,
    );
  }

  if (status && status >= 500) {
    return new AiProviderError(
      'AI_UPSTREAM_ERROR',
      'The AI provider encountered a temporary upstream error. Please retry the investigation.',
      true,
      502,
    );
  }

  if (
    lower.includes('econnreset') ||
    lower.includes('enotfound') ||
    lower.includes('fetch failed') ||
    lower.includes('network')
  ) {
    return new AiProviderError(
      'AI_NETWORK_ERROR',
      'Unable to reach the AI provider over the network. Please retry shortly.',
      true,
      502,
    );
  }

  return new AiProviderError(
    'AI_PROVIDER_ERROR',
    `AI analysis failed: ${rawMessage.slice(0, 240)}`,
    false,
    502,
  );
}

@Injectable()
export class GeminiAiProvider implements AiProvider {
  private readonly logger = new Logger(GeminiAiProvider.name);
  readonly providerName = 'gemini';
  readonly defaultModel: string;
  private readonly apiKey?: string;
  private readonly defaultTimeoutMs: number;
  private readonly defaultMaxRetries: number;
  private readonly defaultThinkingLevel: 'minimal' | 'low' | 'medium' | 'high';
  private client: GeminiInteractionClient | null = null;
  private readonly backoffBaseMs: number;

  constructor(
    private readonly configService: ConfigService,
    injectedClient?: GeminiInteractionClient,
    backoffBaseMs = 400,
  ) {
    const appConfig = this.configService.getOrThrow<AppConfig>('app');
    this.apiKey = appConfig.geminiApiKey;
    this.defaultModel = appConfig.aiModel || 'gemini-helium';
    this.defaultTimeoutMs = appConfig.aiRequestTimeoutMs ?? 30_000;
    this.defaultMaxRetries = appConfig.aiMaxRetries ?? 2;
    this.defaultThinkingLevel = appConfig.aiThinkingLevel ?? 'medium';
    this.backoffBaseMs = backoffBaseMs;
    if (injectedClient) {
      this.client = injectedClient;
    }
  }

  isConfigured(): boolean {
    return Boolean(this.client || (this.apiKey && this.apiKey.length > 0));
  }

  private getClient(): GeminiInteractionClient {
    if (this.client) return this.client;
    if (!this.apiKey) {
      throw new AiProviderError(
        'AI_NOT_CONFIGURED',
        'GEMINI_API_KEY is not configured on the backend server. Add it in Settings > Secrets to run AI root cause analysis.',
        false,
        503,
      );
    }
    this.client = new GoogleGenAI({
      apiKey: this.apiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
      },
    }) as unknown as GeminiInteractionClient;
    return this.client;
  }

  private async runWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error(`Request timed out after ${timeoutMs}ms`)),
            timeoutMs,
          );
          if (typeof timer.unref === 'function') timer.unref();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async generateStructured<T = Record<string, unknown>>(
    request: AiStructuredRequest,
  ): Promise<AiStructuredResponse<T>> {
    const client = this.getClient();
    const model = request.model || this.defaultModel;
    const timeoutMs = request.timeoutMs ?? this.defaultTimeoutMs;
    const maxRetries = Math.max(0, Math.min(request.maxRetries ?? this.defaultMaxRetries, 5));
    const thinkingLevel = request.thinkingLevel ?? this.defaultThinkingLevel;
    const startedAt = Date.now();

    let lastError: AiProviderError | null = null;

    for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
      try {
        const interaction = await this.runWithTimeout(
          client.interactions.create({
            model,
            system_instruction: request.systemInstruction,
            input: request.input,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: request.responseSchema,
            },
            generation_config: {
              thinking_level: thinkingLevel,
            },
            store: false,
          }),
          timeoutMs,
        );

        let rawText = (interaction.output_text ?? '').trim();
        if (!rawText && Array.isArray(interaction.steps)) {
          rawText = interaction.steps
            .filter((step) => step.type === 'model_output')
            .flatMap((step) => step.content ?? [])
            .filter((part) => part.type === 'text' && typeof part.text === 'string')
            .map((part) => part.text!)
            .join('')
            .trim();
        }
        if (!rawText) {
          throw new AiProviderError(
            'AI_EMPTY_RESPONSE',
            'The AI provider returned an empty response. Retry the investigation.',
            true,
            502,
          );
        }

        let parsed: T;
        try {
          parsed = JSON.parse(rawText) as T;
        } catch {
          throw new AiProviderError(
            'AI_INVALID_JSON',
            'The AI provider returned malformed structured JSON. Retry the investigation.',
            true,
            502,
          );
        }

        const inputTokensEstimate =
          typeof interaction.usage?.input_tokens === 'number'
            ? interaction.usage.input_tokens
            : estimateTokens(`${request.systemInstruction}\n${request.input}`);
        const outputTokensEstimate =
          typeof interaction.usage?.output_tokens === 'number'
            ? interaction.usage.output_tokens
            : estimateTokens(rawText);

        return {
          data: parsed,
          rawText,
          provider: this.providerName,
          model,
          inputTokensEstimate,
          outputTokensEstimate,
          durationMs: Date.now() - startedAt,
          attempts: attempt,
        };
      } catch (err) {
        const classified = classifyGeminiError(err);
        lastError = classified;

        const canRetry = classified.retryable && attempt <= maxRetries;
        if (!canRetry) {
          throw classified;
        }

        const jitter = Math.floor(Math.random() * 120);
        const delayMs = this.backoffBaseMs * 2 ** (attempt - 1) + jitter;
        this.logger.warn(
          `Gemini request failed (attempt ${attempt}/${maxRetries + 1}, code=${classified.code}); retrying in ${delayMs}ms.`,
        );
        await sleep(delayMs);
      }
    }

    throw (
      lastError ??
      new AiProviderError('AI_PROVIDER_ERROR', 'AI analysis failed unexpectedly.', false, 502)
    );
  }
}
