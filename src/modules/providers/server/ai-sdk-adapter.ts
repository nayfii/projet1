import "server-only";
import { jsonSchema, stepCountIs, streamText, tool, type JSONSchema7, type LanguageModel, type ModelMessage, type StopCondition, type SystemModelMessage, type ToolSet } from "ai";
import { normalizeProviderError } from "../errors";
import type { ChatEvent, ChatMessage, ChatProvider, ChatRequest, ChatTools, ChatUsage, ProviderId } from "../types";

type ProviderOptions = Parameters<typeof streamText>[0]["providerOptions"];

/**
 * Wraps one Vercel AI SDK provider in our ChatProvider interface. The adapters only translate
 * the wire format: the content they receive is already built (and, later, masked) by the platform.
 */
export function createAiSdkProvider(options: {
  id: ProviderId;
  apiKey: () => string | undefined;
  model: (apiModelId: string, apiKey: string) => LanguageModel;
  providerOptions?: ProviderOptions;
  /** The provider's own web search tool (run by the provider, results cited as sources). */
  webSearchTools?: (apiKey: string) => ToolSet;
  /**
   * Providers that cache a prompt only where they are told to (Anthropic): the options put on the system
   * prompt and on the messages the platform marks as a stable prefix (`cacheSystem`, `cacheMark`, R7).
   * Absent: the provider caches prefixes by itself (OpenAI, Gemini) and the marks are ignored.
   */
  cacheMark?: NonNullable<ProviderOptions>;
}): ChatProvider {
  return {
    id: options.id,
    isConfigured: () => Boolean(options.apiKey()),
    async *stream(request: ChatRequest, signal: AbortSignal): AsyncIterable<ChatEvent> {
      const apiKey = options.apiKey();
      if (!apiKey) {
        yield { type: "error", error: { code: "missing_key", retryable: false } };
        return;
      }
      let failed = false;
      try {
        const tools: ToolSet = {
          ...(request.webSearch && options.webSearchTools ? options.webSearchTools(apiKey) : {}),
          ...(request.tools ? ourTools(request.tools, signal) : {}),
        };
        const result = streamText({
          model: options.model(request.apiModelId, apiKey),
          instructions: options.cacheMark && request.cacheSystem ? markedSystem(request.system, options.cacheMark) : request.system,
          messages: toModelMessages(request.messages, options.cacheMark),
          maxOutputTokens: request.maxOutputTokens,
          abortSignal: signal,
          maxRetries: 1,
          providerOptions: options.providerOptions,
          tools: Object.keys(tools).length > 0 ? tools : undefined,
          // Our tools need a step after their results (the answer); without them, one step as before. A run with
          // a budget also stops once the next step would go past it (Mission 23, `stopAfter`).
          ...(request.tools ? { stopWhen: stopConditions(request.tools) } : {}),
          // The SDK's default handler logs the full error, which can include the prompt. Never log it.
          onError: () => {},
        });
        for await (const part of result.stream) {
          if (part.type === "text-delta") {
            if (part.text) yield { type: "text", delta: part.text };
          } else if (part.type === "tool-call" && part.providerExecuted) {
            yield { type: "web_search" };
          } else if (part.type === "tool-call") {
            yield { type: "tool_call", id: part.toolCallId, name: part.toolName, input: part.input };
          } else if ((part.type === "tool-result" || part.type === "tool-error") && !part.providerExecuted) {
            yield { type: "tool_result", id: part.toolCallId, name: part.toolName };
          } else if (part.type === "source" && part.sourceType === "url") {
            yield { type: "web_source", url: part.url, title: part.title ?? null };
          } else if (part.type === "finish") {
            const usage = part.totalUsage;
            const input = usage.inputTokens ?? 0;
            const cached = usage.inputTokenDetails?.cacheReadTokens ?? 0;
            const written = usage.inputTokenDetails?.cacheWriteTokens ?? 0;
            yield {
              type: "usage",
              usage: {
                inputTokens: input,
                outputTokens: usage.outputTokens ?? 0,
                cachedInputTokens: Math.min(cached, input),
                ...(written > 0 ? { cacheWriteInputTokens: Math.min(written, input) } : {}),
              },
            };
            // A provider's safety filter declined (Claude: stop_reason "refusal", HTTP 200): say so instead
            // of showing an empty or cut answer as if it were complete. The tokens used are still counted.
            if (part.finishReason === "content-filter") {
              yield { type: "error", error: { code: "content_filtered", retryable: false } };
              return;
            }
            yield { type: "done", finishReason: part.finishReason };
          } else if (part.type === "error") {
            failed = true;
            yield { type: "error", error: normalizeProviderError(part.error) };
            return;
          } else if (part.type === "abort") {
            return;
          }
        }
      } catch (error) {
        if (signal.aborted || failed) return;
        yield { type: "error", error: normalizeProviderError(error) };
      }
    },
  };
}

/**
 * Our tools for the SDK: their definitions, and `execute` handing each call to our server's `run` (which
 * never throws). The SDK sends the result back to the model and asks it again, up to `maxSteps`.
 */
function ourTools(tools: ChatTools, signal: AbortSignal): ToolSet {
  return Object.fromEntries(
    tools.definitions.map((d) => [
      d.name,
      tool({
        description: d.description,
        inputSchema: jsonSchema(d.parameters as JSONSchema7),
        execute: async (input: unknown, { toolCallId, abortSignal }) => tools.run({ id: toolCallId, name: d.name, input }, abortSignal ?? signal),
      }),
    ]),
  );
}

type StepUsage = { inputTokens: number | undefined; outputTokens: number | undefined; inputTokenDetails?: { cacheReadTokens?: number | undefined } };

/** The tokens of a step as our engine counts them. */
function stepUsage(u: StepUsage | undefined): ChatUsage {
  const input = u?.inputTokens ?? 0;
  return { inputTokens: input, outputTokens: u?.outputTokens ?? 0, cachedInputTokens: Math.min(u?.inputTokenDetails?.cacheReadTokens ?? 0, input) };
}

/** The step limit, and the caller's own stop after each step (a run's budget), with the tokens counted so far. */
export function stopConditions(tools: ChatTools): StopCondition<ToolSet>[] {
  const steps = stepCountIs(Math.max(1, tools.maxSteps));
  if (!tools.stopAfter) return [steps];
  const stopAfter = tools.stopAfter;
  return [
    steps,
    ({ steps: done }) => {
      const each = done.map((s) => stepUsage(s.usage as StepUsage));
      const total = each.reduce((a, b) => ({ inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens, cachedInputTokens: a.cachedInputTokens + b.cachedInputTokens }), {
        inputTokens: 0,
        outputTokens: 0,
        cachedInputTokens: 0,
      });
      return stopAfter({ total, last: each.at(-1) ?? total, steps: done.length });
    },
  ];
}

function markedSystem(system: string, mark: NonNullable<ProviderOptions>): SystemModelMessage {
  return { role: "system", content: system, providerOptions: mark };
}

/** A cache mark goes on the message (the SDK puts it on its last block): the prefix up to there is stable. */
function toModelMessages(messages: ChatMessage[], mark?: NonNullable<ProviderOptions>): ModelMessage[] {
  return messages.map((m) => {
    const marked = mark && m.cacheMark ? { providerOptions: mark } : {};
    if (m.role === "assistant") {
      return { role: "assistant", content: m.content.map((p) => (p.type === "text" ? p.text : "")).join(""), ...marked };
    }
    return {
      role: "user",
      content: m.content.map((p) =>
        p.type === "text"
          ? { type: "text" as const, text: p.text }
          : { type: "file" as const, data: { type: "data" as const, data: p.data }, mediaType: p.mediaType },
      ),
      ...marked,
    };
  });
}
