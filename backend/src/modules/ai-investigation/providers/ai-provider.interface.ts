export const AI_PROVIDER_TOKEN = Symbol('AI_PROVIDER_TOKEN');

export interface AiStructuredRequest {
  systemInstruction: string;
  input: string;
  responseSchema: Record<string, unknown>;
  model?: string;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  timeoutMs?: number;
  maxRetries?: number;
}

export interface AiStructuredResponse<T = Record<string, unknown>> {
  data: T;
  rawText: string;
  provider: string;
  model: string;
  inputTokensEstimate: number;
  outputTokensEstimate: number;
  durationMs: number;
  attempts: number;
}

export class AiProviderError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly retryable: boolean,
    public readonly httpStatus = 502,
  ) {
    super(message);
    this.name = 'AiProviderError';
  }
}

export interface AiProvider {
  readonly providerName: string;
  readonly defaultModel: string;
  isConfigured(): boolean;
  generateStructured<T = Record<string, unknown>>(
    request: AiStructuredRequest,
  ): Promise<AiStructuredResponse<T>>;
}
