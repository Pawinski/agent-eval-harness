/**
 * OpenAI provider - direct OpenAI API access via official SDK.
 */

import OpenAI from "openai";
import {
  ProviderError,
  RateLimitExhaustedError,
  DEFAULT_RETRY_DELAYS,
  type ChatMessage,
  type LlmCompletionRequest,
  type LlmCompletionResponse,
  type LlmCallMeta,
} from "../client.js";
import {
  registerProvider,
  type LlmProvider,
  type ProviderInfo,
  type ProviderOptions,
} from "../provider.js";

const OPENAI_INFO: ProviderInfo = {
  type: "openai",
  name: "OpenAI",
  requiresApiKey: true,
  baseUrl: "https://api.openai.com/v1",
};

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stubReply(messages: ChatMessage[]): string {
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const hint = lastUser?.content ?? "";
  if (/final answer/i.test(hint) || /answer:/i.test(hint)) {
    return "Thought: dry-run stub\nAction: finish\nAction Input: stub\nObservation: n/a\nFinal Answer: stub";
  }
  return "Thought: dry-run\nFinal Answer: stub";
}

export class OpenAIProvider implements LlmProvider {
  readonly info = OPENAI_INFO;
  private readonly client: OpenAI | null;
  private readonly apiKey: string | undefined;
  private readonly defaultModel: string;
  private readonly defaultMaxTokens: number;
  private readonly dryRun: boolean;
  private readonly retryDelays: number[];
  private readonly preRetryCheck?: () => Promise<void> | void;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: ProviderOptions = {}) {
    this.apiKey = options.apiKey ?? process.env.OPENAI_API_KEY;
    this.defaultModel = options.model ?? process.env.OPENAI_MODEL ?? "gpt-4o-mini";
    this.defaultMaxTokens = options.maxTokens ?? 512;
    this.dryRun = options.dryRun ?? !this.apiKey;
    this.retryDelays = options.retryConfig?.delays ?? DEFAULT_RETRY_DELAYS;
    this.preRetryCheck = options.retryConfig?.preRetryCheck;
    this.sleep = options.retryConfig?.sleep ?? defaultSleep;

    if (this.apiKey && !this.dryRun) {
      this.client = new OpenAI({
        apiKey: this.apiKey,
        baseURL: options.baseUrl ?? process.env.OPENAI_BASE_URL,
      });
    } else {
      this.client = null;
    }
  }

  get modelId(): string {
    return this.defaultModel;
  }

  get isDryRun(): boolean {
    return this.dryRun;
  }

  async complete(req: LlmCompletionRequest): Promise<LlmCompletionResponse> {
    const model = req.model ?? this.defaultModel;

    if (this.dryRun || !this.client) {
      return {
        content: stubReply(req.messages),
        model: `${model}#dry-run`,
        usage: { promptTokens: 0, completionTokens: 0 },
      };
    }

    return this.doRequestWithRetry(req, model);
  }

  private async doRequestWithRetry(
    req: LlmCompletionRequest,
    model: string,
  ): Promise<LlmCompletionResponse> {
    let retries = 0;

    while (true) {
      try {
        const result = await this.doRequest(req, model);
        if (retries > 0) {
          result._meta = { ...result._meta, retries };
        }
        return result;
      } catch (err) {
        const isRateLimit =
          err instanceof OpenAI.RateLimitError ||
          (err instanceof Error && err.message.includes("429"));

        if (isRateLimit) {
          if (retries >= this.retryDelays.length) {
            throw new RateLimitExhaustedError(model, retries);
          }

          if (this.preRetryCheck) {
            await this.preRetryCheck();
          }

          const delay = this.retryDelays[retries];
          await this.sleep(delay);
          retries++;
          continue;
        }
        throw err;
      }
    }
  }

  private async doRequest(
    req: LlmCompletionRequest,
    model: string,
  ): Promise<LlmCompletionResponse> {
    if (!this.client) {
      throw new Error("OPENAI_API_KEY is required for OpenAI API calls");
    }

    const messages = req.messages.map((m) => ({
      role: m.role as "system" | "user" | "assistant",
      content: m.content,
      ...(m.name ? { name: m.name } : {}),
    }));

    try {
      const response = await this.client.chat.completions.create({
        model,
        messages,
        temperature: req.temperature ?? 0,
        max_tokens: req.maxTokens ?? this.defaultMaxTokens,
      });

      const choice = response.choices[0];
      if (!choice) {
        throw new ProviderError("provider_error: empty_choices", { code: "empty_choices" });
      }

      const content = choice.message?.content ?? "";
      const usage = response.usage;

      if (!usage) {
        throw new ProviderError("provider_error: missing_usage", { code: "missing_usage" });
      }

      const cachedTokens =
        (usage as { prompt_tokens_details?: { cached_tokens?: number } }).prompt_tokens_details
          ?.cached_tokens ?? undefined;

      const _meta: LlmCallMeta = { temperatureSent: true };

      return {
        content,
        model: response.model ?? model,
        usage: {
          promptTokens: usage.prompt_tokens,
          completionTokens: usage.completion_tokens,
          ...(cachedTokens !== undefined ? { cachedTokens } : {}),
        },
        raw: response,
        _meta,
      };
    } catch (err) {
      if (err instanceof OpenAI.APIError) {
        throw new ProviderError(`provider_error: ${err.code ?? err.type ?? "unknown"}`, {
          code: err.code ?? undefined,
          type: err.type ?? undefined,
        });
      }
      throw err;
    }
  }
}

export function createOpenAIProvider(options: ProviderOptions = {}): LlmProvider {
  return new OpenAIProvider(options);
}

registerProvider("openai", createOpenAIProvider, ["gpt", "o1", "o3"]);

