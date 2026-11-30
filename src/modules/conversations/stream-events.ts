import type { QuotaState } from "@/modules/usage/quota";
import type { ProviderErrorCode, ProviderId } from "@/modules/providers/types";
import type { RoutingBasis, RoutingTier, TaskType } from "@/modules/providers/router";
import type { HideCounts, Span } from "@/modules/hide/categories";
import type { Confrontation, ConfrontationStage } from "@/modules/confronter/types";
import type { ResearchStepStatus } from "@/modules/research/types";
import type { MemoryTrace, SourceProof } from "@/modules/memory/types";
import type { AppActivity, PluginActionView, PluginSource } from "@/modules/integrations/chat";
import type { AgentRunReport } from "@/modules/agents/run-report";

/**
 * Wire format of POST /api/chat: one JSON object per line (NDJSON).
 * Errors found before the AI is called come back as a plain JSON body instead (ChatRequestError).
 */

/** Auto's reason, shown in one line under the model's name; `tier` since Mission 10 (absent on older answers). */
export type RoutingInfo = { mode: "auto"; task: TaskType; basis: RoutingBasis; tier?: RoutingTier };

/**
 * The model that wrote the answer. `fallbackFrom`: the model the answer was meant for, when it had an outage
 * and this one stood in (Mission 09, failover) — said under the answer. The stream then sends a second `meta`
 * event for the same answer with this model.
 */
export type StreamModel = { id: string; provider: ProviderId; label: string; fallbackFrom?: { provider: ProviderId; label: string } };

export type SuggestedColleague = { userId: string; name: string };

/** A web page an answer relies on (the provider's own web search). */
export type WebSource = { url: string; title: string | null };

export type ChatStreamEvent =
  | {
      type: "meta";
      conversationId: string;
      /** The saved user message; `masked` = what the AI received when Hide masked something. */
      userMessage: { id: string; seq: number; masked: { content: string | null; counts: HideCounts | null; spans: Span[] } | null } | null;
      assistantMessage: { id: string; seq: number };
      model: StreamModel;
      routing: RoutingInfo | null;
      /** Answer being replaced (Regenerate). */
      replaces: string | null;
      omittedMessages: number;
      /** Group conversation: the AI used only what every participant can see, and that was less. */
      contextLimited: boolean;
    }
  /** Group conversation without a mention: the message was posted, the AI does not answer. */
  | { type: "posted"; userMessage: NonNullable<Extract<ChatStreamEvent, { type: "meta" }>["userMessage"]> }
  | { type: "delta"; text: string }
  /** The model is searching the web (shown while it waits). */
  | { type: "searching" }
  /** The model is reading a connected app (Mission 18), or has just read it. */
  | ({ type: "app" } & AppActivity)
  | {
      type: "done";
      credits: number;
      quota: QuotaState | null;
      sources: SourceProof[];
      /** The answer as the model wrote it (with placeholders), when Hide restored values in it. */
      masked: string | null;
      /** Who Can Help: colleagues the answer suggests asking (Invite button). */
      suggestedColleagues: SuggestedColleague[];
      /** Web pages the answer relies on. */
      webSources: WebSource[];
      /** What memory the model received (Context Gateway trace), null when memory was not used. */
      memory: MemoryTrace | null;
      /** The learning queued for this answer (its state is shown under it), null when nothing is learned. */
      learningJobId: string | null;
      /** Images the answer made (ChatGPT's image model), shown in it. */
      images?: { id: string; filename: string }[];
      /** What the answer read from connected apps (cited items marked). */
      pluginSources?: PluginSource[];
      /** Writes the answer proposed: cards the person confirms (shown to them only). */
      pluginActions?: PluginActionView[];
      /** An app's run (Mission 23): its level, its calls in words, its credits and why it stopped early. */
      agentRun?: AgentRunReport;
      /** The answer as stored when our server rewrote it (a new passage put back into its artifact: CHAT_PARITY 16.2). */
      content?: string;
    }
  /** An image is being made (shown while it waits). */
  | { type: "imaging" }
  /** Confronter: a model started or finished a stage. */
  | { type: "confront"; stage: ConfrontationStage; modelId: string; status: "running" | "complete" | "error" }
  /** Confronter: the answers, critiques and synthesis, once done (also when some parts failed). */
  | { type: "confrontation"; confrontation: Confrontation }
  /**
   * Deep research (CHAT_PARITY 17.4), Confronter's pattern: one search of the plan (by its place in it) or the report
   * started, ended, or was not made (`skipped`: the budget or the time ran out, or Stop).
   */
  | { type: "research"; stage: "search" | "report"; index: number; status: ResearchStepStatus }
  | { type: "error"; code: ProviderErrorCode | "server_error" | "confront_failed" | "research_budget" | "research_failed"; retryable: boolean };

export const CHAT_REQUEST_ERRORS = [
  "validation",
  "not_found",
  "forbidden",
  "quota_exceeded_user",
  "quota_exceeded_company",
  "model_not_allowed",
  "auto_disabled",
  "no_model_available",
  "missing_key",
  "attachment_invalid",
  "nothing_to_regenerate",
  "hide_unavailable",
  "confront_unavailable",
  "confront_too_expensive",
  // Deep research (CHAT_PARITY 17.4): the company switched web search off; more credits than are left.
  "research_unavailable",
  "research_too_expensive",
  "images_disabled",
  "rate_limited",
  // The Owner scheduled the company's deletion (Mission 07 part 2): no AI until then.
  "company_deleting",
  "server_error",
] as const;
export type ChatRequestError = (typeof CHAT_REQUEST_ERRORS)[number];
