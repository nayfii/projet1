/**
 * Provider interface. The platform builds the whole context (system prompt, authorised history,
 * attachments) and hands it to a stateless adapter: providers keep nothing between requests.
 * Adding a provider = one adapter implementing ChatProvider + rows in the ai_models catalogue.
 */

export const PROVIDER_IDS = ["openai", "anthropic", "google"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image"; data: Uint8Array; mediaType: string };

export type ChatMessage = {
  role: "user" | "assistant";
  content: ContentPart[];
  /**
   * The prompt up to the end of this message is the same at the next turn (the history before the new
   * question): a provider that caches prompts only at explicit marks (Anthropic) puts one here. Providers
   * that cache prefixes on their own (OpenAI, Gemini) ignore it (Mission 10, R7).
   */
  cacheMark?: boolean;
};

/**
 * A tool our platform offers a model and runs itself, on our server (Mission 18: the person's connected
 * apps). The model only asks; `run` decides, checks the rights, calls the app and returns what the model
 * reads back — already masked by Hide and delimited as data. A write is never run here: it becomes a card
 * the person confirms. The same definition every turn (the list of what is relevant goes with the
 * person's message), so providers' prompt caches keep working.
 */
export type ChatTool = { name: string; description: string; /** JSON Schema of the input. */ parameters: Record<string, unknown> };
export type ChatToolCall = { id: string; name: string; input: unknown };
export type ChatTools = {
  definitions: ChatTool[];
  /** Never throws: a refusal or a failure is a text the model reads. */
  run: (call: ChatToolCall, signal: AbortSignal) => Promise<string>;
  /** Model steps at most for one answer (each round of tool calls is one more step). */
  maxSteps: number;
  /**
   * Checked after each step that called a tool, with the tokens counted so far for this answer (every step) and
   * the last step's: true ends the answer there, before another step is sent. The engine sets it from the call's
   * credit budget (Mission 23: a loop of tool calls never goes past its run's budget).
   */
  stopAfter?: (usage: { total: ChatUsage; last: ChatUsage; steps: number }) => boolean;
};

export type ChatRequest = {
  /** Model name sent to the provider API (ai_models.api_model_id). */
  apiModelId: string;
  system: string;
  messages: ChatMessage[];
  maxOutputTokens: number;
  /** The model may search the web (news, prices, recent facts) with its provider's own search tool. */
  webSearch?: boolean;
  /** `system` is the same from one turn to the next (no per-turn context in it): marked for explicit caches. */
  cacheSystem?: boolean;
  /** Tools our server runs (the connected apps), offered with the provider's own web search when both apply. */
  tools?: ChatTools;
};

/** Token counts returned by the provider. */
export type ChatUsage = {
  inputTokens: number;
  outputTokens: number;
  /** Part of inputTokens read from the provider's short-lived prompt cache. */
  cachedInputTokens: number;
  /**
   * Part of inputTokens written to the provider's cache (Anthropic bills them a little above ordinary input).
   * Logged only: our price table has no rate for it, so they are charged as ordinary input (an estimate).
   */
  cacheWriteInputTokens?: number;
};

export const PROVIDER_ERROR_CODES = [
  "missing_key",
  "auth_failed",
  "rate_limited",
  /** The provider account itself is out of credits or billing is not set up (not a temporary limit). */
  "provider_quota",
  "unavailable",
  "model_not_found",
  "context_too_long",
  "content_filtered",
  "invalid_request",
  "unknown",
  /**
   * Ours, not a provider's: the answer would exceed (or reached) the credit budget of the app or run that
   * asked for it (`usage/budget.ts`). Listed here so an answer can explain it like any other failure.
   */
  "budget_exceeded",
] as const;
export type ProviderErrorCode = (typeof PROVIDER_ERROR_CODES)[number];

export type ProviderError = {
  code: ProviderErrorCode;
  /** True when trying again later (or with another model) may work. */
  retryable: boolean;
  /** HTTP status from the provider, for metadata-only logs. Never the response body. */
  status?: number;
};

export type ChatEvent =
  | { type: "text"; delta: string }
  | { type: "usage"; usage: ChatUsage }
  /** `finishReason` "length": the answer stopped at `maxOutputTokens`. */
  | { type: "done"; finishReason: string }
  /** The model ran a web search (counted in credits). */
  | { type: "web_search" }
  /** A web page the answer relies on. */
  | { type: "web_source"; url: string; title: string | null }
  /** The model asked one of our tools (`ChatRequest.tools`); `tool_result` when our server answered it. */
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | { type: "tool_result"; id: string; name: string }
  | { type: "error"; error: ProviderError };

export interface ChatProvider {
  id: ProviderId;
  /** False when the API key is missing: the model picker shows the model as unavailable. */
  isConfigured(): boolean;
  /** Streams events. Never throws: failures arrive as an "error" event. Ends silently on abort. */
  stream(request: ChatRequest, signal: AbortSignal): AsyncIterable<ChatEvent>;
}

/** Brand names shown to users next to each model ("ChatGPT · GPT-6.1 Sol"). */
export const PROVIDER_BRANDS: Record<ProviderId, string> = {
  openai: "ChatGPT",
  anthropic: "Claude",
  google: "Gemini",
};
