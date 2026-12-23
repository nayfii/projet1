import "server-only";
import { z } from "zod";
import type { MemberContext } from "@/lib/auth/guards";
import { startStageClock, type StageClock } from "@/lib/stage-clock";
import { createClient, type UserClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/database.types";
import { resolveLocale } from "@/i18n/request";
import type { CatalogModel } from "@/modules/providers/catalog";
import { CALL_TIMEOUT_MS, callModel, gateModelCall, type ModelCallResult, type ModelFallback } from "@/modules/providers/server/call-model";
import { getCompanyModels, resolveFallback, type CompanyModels, type FailedAttempt } from "@/modules/providers/server/models";
import { nextTier, tierOf, type RouterInput, type RoutingDecision } from "@/modules/providers/router";
import { MODEL_CHOICE_AUTO } from "@/modules/providers/catalog";
import { CreditBudget } from "@/modules/usage/budget";
import { estimateTokens } from "@/modules/providers/tokens";
import type { ProviderError } from "@/modules/providers/types";
import { getMyQuota } from "@/modules/usage/server/quota";
import { logBlockedRequest, recordUsage } from "@/modules/usage/server/record";
import { postedResult, RESULT_KEY, RESULT_LIMITS, RESULT_OF, RESULT_STATE } from "../blocks/result";
import { FORM_RESULT } from "../blocks/form";
import { buildChatContext, contextBudget, IMAGE_LOOKBACK_MESSAGES, type HistoryAttachment, type HistoryMessage } from "../context";
import { HISTORY_MAX_CHARS, modelChars, readNewestFirst, type HistoryWindow, type PageQuery } from "../history-window";
import { buildSystemPrompt, buildTurnContext, PLACEHOLDER_EXAMPLE_RULES, shownPlaceholders as placeholdersShownIn } from "../system-prompt";
import type { ChatRequestError, ChatStreamEvent, RoutingInfo, StreamModel } from "../stream-events";
import { usableSummary, type ConversationSummary } from "../summary";
import {
  createAssistantMessage,
  finishAssistantMessage,
  isStopRequested,
  readConversationSummary,
  saveGeneratedImage,
  saveMessageSources,
  supersedeMessage,
  switchAssistantModel,
} from "./assistant-writer";
import { refreshConversationSummary } from "./summary";
import { buildMemoryContext, type MemoryContext, type MemoryTrace } from "@/modules/memory/server/gateway";
import { meetingKnowledge, readMeetingLink, type MeetingLink } from "@/modules/meetings/server/chat-context";
import { careForMemory } from "@/modules/memory/server/care";
import { enqueueLearning, runPendingLearning } from "@/modules/memory/server/learning";
import { citedPositions, toSourceProofs } from "@/modules/memory/citations";
import type { KnowledgePassage } from "@/modules/memory/types";
import { HIDE_MODES, isHideMode, MAX_BLUR_CHARS, totalCount, type HideMode } from "@/modules/hide/categories";
import { autoSpans, neutralizePlaceholders, type StreamRestorer } from "@/modules/hide/mask";
import { hideConfigured } from "@/modules/hide/server/crypto";
import { createConversationMasker, getHideSettings, loadDetectionLists, type Masker } from "@/modules/hide/server/masker";
import { logMaskingEvent, saveAttachmentMasks, saveMessageMask } from "@/modules/hide/server/store";
import { maskPassages, maskTurn } from "@/modules/hide/server/turn";
import { modelForProvider, parseMention, suggestedColleagues } from "@/modules/collaboration/mentions";
import { currentFacts, conversationScope, myMemorySpaces, type MemorySpace } from "@/modules/memory/server/retrieval";
import type { SuggestedColleague, WebSource } from "../stream-events";
import { planConfrontation, type ConfrontPlan } from "@/modules/confronter/server/plan";
import { runConfrontation } from "@/modules/confronter/server/run";
import { resolveRunAgent, type RunAgent } from "@/modules/agents/server/queries";
import { outputFormatInstruction } from "@/modules/agents/definitions";
import { levelInstruction, runPolicy, type AutonomyLevel } from "@/modules/agents/autonomy";
import type { AgentRunReport } from "@/modules/agents/run-report";
import { imageIntent, type ImageIntent } from "@/modules/images/intent";
import { generateChatImage } from "@/modules/images/server/generate";
import { chatImageModel } from "@/lib/env";
import { agentRunRate, imageRate } from "@/modules/usage/server/record";
import { assistantMention } from "@/modules/agents/named-assistants";
import { APP_RULES, appendTurnSection, planChatPlugins, readChatConnections, type ChatConnection, type ChatPluginTurn } from "@/modules/integrations/server/chat-tools";
import type { AppActivity, PluginSource } from "@/modules/integrations/chat";
import type { AutoCategory } from "@/modules/hide/categories";
import { MAX_PASSAGE_CHARS, withSelection } from "@/modules/artifacts/edit";
import { openedArtifact, passageComposer, selectionTurn, turnArtifact, type ArtifactTurn } from "@/modules/artifacts/server/chat-turn";
// Deep research (CHAT_PARITY 17.4): its own turn kind, prepared by the same stages as an answer.
import { RESEARCH_LIMITS, researchCredits, type ResearchCost, type ResearchPlan } from "@/modules/research/types";
import { quoteResearch } from "@/modules/research/server/quote";
import { runResearch } from "@/modules/research/server/run";
import { takeRateLimit } from "@/modules/usage/server/rate-limit";

const MODEL_CHOICE = /^[a-z0-9][a-z0-9._-]{1,62}$/;

export const chatRequestSchema = z
  .object({
    conversationId: z.uuid(),
    modelChoice: z.string().regex(MODEL_CHOICE).optional(),
    message: z
      .object({
        content: z.string().max(100_000),
        attachmentIds: z.array(z.uuid()).max(5).default([]),
      })
      .optional(),
    regenerate: z.object({ messageId: z.uuid() }).optional(),
    // Confronter: the question (a person's message) the models answer, critique and synthesise.
    confront: z.object({ messageId: z.uuid() }).optional(),
    // The "Image" button: this message asks for an image (otherwise detected from the text).
    image: z.boolean().optional(),
    // Posted without an AI answer (a person saving their own edit of an artifact): masked and kept
    // like any message, so the next answer works on the edited version.
    silent: z.boolean().optional(),
    // A block's result (a quiz's answers and score, a computation — CHAT_PARITY CP-02), posted without an AI
    // answer: written by our server as a ```result block after the person's line (`message.content`), then masked
    // and kept like any message; whichever model answers next reads it as one compact text (`context.ts`). A filled
    // form (`of: "form"`, 15.3) is the one result the AI answers, like a typed message (in a group: when mentioned).
    // Its fields were checked in the page; here, the result's own bounds (anything a person types, they could write).
    result: z
      .object({
        of: z.string().regex(RESULT_OF),
        key: z.string().regex(RESULT_KEY).optional(),
        title: z.string().max(RESULT_LIMITS.title).optional(),
        summary: z.string().trim().min(1).max(RESULT_LIMITS.summary),
        details: z.string().max(RESULT_LIMITS.details).optional(),
        // What the block needs to show the same answers again (15.2); never given to a model.
        state: z.string().regex(RESULT_STATE).optional(),
      })
      .optional(),
    // The artifact open in the workspace (CHAT_PARITY 16.2): the version shown, by where it is written (the n-th
    // artifact of a message); a passage selected in it by its place in the artifact's text. Checked against the
    // history this person sees (`artifacts/server/chat-turn.ts`); ignored when it is not there.
    artifact: z
      .object({
        messageId: z.uuid(),
        index: z.number().int().min(0).max(50),
        selection: z
          .object({ start: z.number().int().min(0), end: z.number().int().min(1) })
          .refine((s) => s.end > s.start && s.end - s.start <= MAX_PASSAGE_CHARS)
          .optional(),
      })
      .optional(),
    // "Recherche approfondie" (CHAT_PARITY 17.4): the plan the person read and edited (its title, one line per search). The
    // message is the question; the searches run after it is saved and masked, each line masked like the message.
    research: z
      .object({
        title: z.string().trim().min(1).max(RESEARCH_LIMITS.titleChars),
        steps: z.array(z.string().trim().min(1).max(RESEARCH_LIMITS.stepChars)).min(RESEARCH_LIMITS.minSteps).max(RESEARCH_LIMITS.maxSteps),
        // The model the plan's dialog named and priced (Auto may route the same question elsewhere a moment later); the
        // company's rules are checked again by the gate.
        model: z.string().regex(MODEL_CHOICE).optional(),
      })
      .optional(),
    // Hide: modes for this message and, in Manual mode, the values blurred or left visible.
    hide: z
      .object({
        modes: z.array(z.enum(HIDE_MODES)).max(3),
        blur: z.array(z.string().min(1).max(MAX_BLUR_CHARS)).max(100).default([]),
        unblur: z.array(z.string().min(1).max(MAX_BLUR_CHARS)).max(100).default([]),
      })
      .optional(),
  })
  .refine((v) => [v.message, v.regenerate, v.confront].filter(Boolean).length === 1)
  .refine((v) => !v.silent || Boolean(v.message))
  .refine((v) => !v.result || (Boolean(v.message) && (v.silent === true || v.result.of === FORM_RESULT)))
  .refine((v) => !v.artifact || (Boolean(v.message) && !v.silent))
  .refine((v) => !v.research || (Boolean(v.message) && !v.silent && !v.result && !v.artifact && !v.image));

export type ChatRequestInput = z.infer<typeof chatRequestSchema>;

/** What the turn does once prepared (the turn's log line, docs/OBSERVABILITY.md). */
export type TurnKind = "answer" | "confront" | "image" | "post" | "research";

type Prepared =
  /** `retryAfter`: rate_limited, the seconds to wait (the route answers 429 with them). */
  | { ok: false; error: ChatRequestError; status: number; retryAfter?: number }
  /** `afterwards`: work that runs once the answer is streamed and saved (learning), never delaying it. */
  | { ok: true; kind: TurnKind; run: () => AsyncGenerator<ChatStreamEvent>; afterwards?: () => Promise<void> };

type AttachmentRow = {
  id: string;
  filename: string;
  kind: string;
  mime_type: string;
  storage_path: string;
  extracted_text: string | null;
  text_truncated: boolean;
  masked_text: string | null;
  media: Json;
  generated: boolean;
};

type Refusal = Extract<Prepared, { ok: false }>;
const fail = (error: ChatRequestError, status: number): Refusal => ({ ok: false, error, status });

/** A personal note, shaped like a memory passage so Hide masks it the same way (never shown as a source). */
const PERSONAL_NOTE = {
  sourceType: "memory_entry" as const,
  documentId: null,
  spaceId: "personal",
  spaceKind: "company" as const,
  clientName: null,
  title: "",
  page: null,
  charStart: null,
  charEnd: null,
  sourceDate: null,
};

/**
 * A read started before the stage that needs it (independent reads run side by side: R6). Its failure
 * surfaces where it is awaited, never as an unhandled rejection when the turn is refused first.
 */
function ahead<T>(work: PromiseLike<T>): Promise<T> {
  const promise = Promise.resolve(work);
  promise.catch(() => undefined);
  return promise;
}

/** The most recent window of a conversation's messages, with their files (R2), up to `uptoSeq` when given. */
function readHistoryWindow(supabase: UserClient, conversationId: string, uptoSeq: number | null) {
  return readNewestFirst(
    ({ before, limit }: PageQuery) => {
      let query = supabase
        .from("messages")
        .select(
          "id, seq, author_type, author_id, content, masked_content, hide_modes, status, superseded_at, model_id, routing, attachments:conversation_attachments!conversation_attachments_message_id_conversation_id_fkey(id, filename, kind, mime_type, storage_path, extracted_text, text_truncated, masked_text, media, generated)",
        )
        .eq("conversation_id", conversationId)
        .is("superseded_at", null);
      if (uptoSeq !== null) query = query.lte("seq", uptoSeq);
      if (before !== null) query = query.lt("seq", before);
      return query.order("seq", { ascending: false }).limit(limit);
    },
    { maxChars: HISTORY_MAX_CHARS, charsOf: modelChars, mustReach: (r) => r.author_type === "user" },
  );
}
type HistoryRow = Awaited<ReturnType<typeof readHistoryWindow>>["rows"][number];

const PENDING_ATTACHMENT_FIELDS = "id, filename, kind, mime_type, storage_path, extracted_text, text_truncated, masked_text, media, generated";

/**
 * Everything that can be refused is checked here, before anything is saved or sent to a provider:
 * conversation access (RLS), model rules, quotas. Then `run` streams the answer and records usage.
 *
 * The turn runs as named stages (Cendr Intelligence Engine, Mission 08; docs/ARCHITECTURE.md §A2.1), each
 * timed on `clock` (docs/OBSERVABILITY.md "Stage timings"): scope → intent → model → context → tools here,
 * then execution, usage, verification and memory in `runTurn`. Deterministic rules first: images, apps and
 * "@Albert", Confronter and the web-search switch are decided by rules, never by a model.
 */
export async function prepareChatTurn(ctx: MemberContext, request: ChatRequestInput, options: { clock?: StageClock } = {}): Promise<Prepared> {
  const clock = options.clock ?? startStageClock();
  // A block's result is posted as the person's message: its block is written here from the checked fields, so the
  // stored text is always one the parts reader accepts. From here on it is an ordinary message (Hide included).
  let input: ChatRequestInput =
    request.result && request.message ? { ...request, message: { ...request.message, content: postedResult(request.message.content, request.result) } } : request;

  const scope = await turnScope(ctx, input);
  clock.end("scope");
  if (!scope.ok) return scope;

  // CHAT_PARITY 16.2 — the artifact open in the workspace, when this person sees it here; a passage selected in it is
  // written into their message (our server's block), so Hide masks it with what they typed. Regenerate reads it there.
  let workspace: ArtifactTurn | null = input.message && input.artifact ? openedArtifact(scope.latest.rows, scope.contextFrom, input.artifact) : null;
  if (workspace?.selection && input.message) input = { ...input, message: { ...input.message, content: withSelection(input.message.content, workspace.selection) } };

  const intent = await turnIntent(input, scope);
  clock.end("intent");
  if (!intent.ok) return intent;

  const model = await turnModel(ctx, input, scope, intent);
  clock.end("model");
  if (!model.ok) return model;

  const context = await turnContext(ctx, input, scope, intent, model, clock);
  if ("ok" in context) {
    // Refused, or done here (an image, a message posted without an answer): no tools, no model context.
    clock.end("context");
    return context;
  }
  clock.end("context");

  if (input.regenerate) workspace = selectionTurn(scope.latest.rows, scope.contextFrom, model.lastUser?.content);
  const prepared = await turnTools(ctx, scope, intent, model, context, clock, workspace);
  clock.end("tools");
  return prepared;
}

// ─── Stage 1 · scope: who asks, in which conversation, with whom ─────────────

type TurnScope = {
  ok: true;
  supabase: UserClient;
  companyId: string;
  conversation: { id: string; company_id: string; client_id: string | null; model_choice: string; agent_id: string | null; agent_autonomy: string | null };
  /** The app (tool or agent) this turn runs with, or the one "@Albert" brings. */
  agent: RunAgent | null;
  named: ReturnType<typeof assistantMention>;
  participants: { user_id: string; visible_from_seq: number }[];
  group: boolean;
  /** The most recent window of the conversation (R2). */
  latest: HistoryWindow<HistoryRow>;
  /** How many older messages were neither read nor summarised (the model is told): counted while the turn is prepared. */
  unreadCount: Promise<number>;
  /** The conversation's summary this turn may use (Mission 10): made for the same shared history. */
  summary: Promise<ConversationSummary | null>;
  /** The stored summary as it is (refreshed after the answer when it is missing or late). */
  storedSummary: Promise<ConversationSummary | null>;
  /** First message the history may start with: the shared history (a group's), after the summary. */
  contextFrom: number;
  // Reads started here for the stages that need them (side by side, R6).
  models: Promise<CompanyModels>;
  aiSwitches: Promise<{ image_generation_enabled: boolean; web_search_enabled: boolean } | null>;
  pendingAttachments: Promise<AttachmentRow[] | null>;
  /** Hide's lists (clients, terms, people), read ahead when the new message will be masked. */
  detectionLists: Promise<Awaited<ReturnType<typeof loadDetectionLists>>> | null;
  /** Cendr Meeting: the meeting this conversation asks about (its transcript is a source), read ahead. */
  meeting: Promise<MeetingLink | null>;
  /** Connected apps this person may use in the chat (Mission 18), read ahead; [] when the turn cannot answer with them. */
  pluginConnections: Promise<ChatConnection[]>;
  facts: Promise<
    [
      Awaited<ReturnType<typeof readCompany>>,
      { data: { name: string; sector: string | null; description: string | null } | null },
      Awaited<ReturnType<typeof resolveLocale>>,
      Awaited<ReturnType<typeof getHideSettings>>,
    ]
  >;
};

function readCompany(supabase: UserClient, companyId: string) {
  return supabase.from("companies").select("name, industry, description").eq("id", companyId).single();
}

/** Scope: the conversation (RLS: participant and client access), its app, its participants and their group rules, its recent history. */
async function turnScope(ctx: MemberContext, input: ChatRequestInput): Promise<TurnScope | Refusal> {
  const supabase = await createClient();
  const companyId = ctx.active.companyId;
  // Independent reads, side by side: each one is used only if the conversation is this person's.
  const conversationRead = supabase.from("conversations").select("id, company_id, client_id, model_choice, agent_id, agent_autonomy").eq("id", input.conversationId).maybeSingle();
  const participantsRead = ahead(supabase.from("conversation_participants").select("user_id, visible_from_seq").eq("conversation_id", input.conversationId));
  const windowRead = ahead(readHistoryWindow(supabase, input.conversationId, null));
  const models = ahead(getCompanyModels(companyId));
  const aiSwitches = ahead(
    supabase
      .from("company_ai_settings")
      .select("image_generation_enabled, web_search_enabled")
      .eq("company_id", companyId)
      .maybeSingle()
      .then((r) => r.data ?? null),
  );
  const ids = input.message?.attachmentIds ?? [];
  const pendingAttachments = ahead(
    ids.length > 0
      ? supabase
          .from("conversation_attachments")
          .select(PENDING_ATTACHMENT_FIELDS)
          .eq("conversation_id", input.conversationId)
          .eq("uploaded_by", ctx.user.id)
          .is("message_id", null)
          .in("id", ids)
          .then((r) => (r.data ?? []) as AttachmentRow[])
      : Promise.resolve(null),
  );

  // A new message is masked with the company's lists unless its Hide modes are all off (R6: read ahead).
  const detectionLists = input.message && (input.hide ? input.hide.modes.length > 0 : true) ? ahead(loadDetectionLists(supabase, ctx)) : null;

  // The conversation's summary, read by our server (no client may read or write it), used only once the
  // person's own session has shown they may read this conversation (just below).
  const storedSummary = ahead(readConversationSummary(input.conversationId).catch(() => null));
  // A conversation about a meeting (its own session: the meeting's read rule, the group's intersection).
  const meeting = ahead(readMeetingLink(supabase, input.conversationId).catch(() => null));
  // Connected apps (Mission 18): only an answer to a message or Regenerate may use them.
  const pluginConnections = ahead(input.confront || input.silent || input.image || input.research ? Promise.resolve([]) : readChatConnections(supabase, ctx).catch(() => []));

  const { data: conversation } = await conversationRead;
  if (!conversation || conversation.company_id !== companyId) return fail("not_found", 404);
  // Facts for the model's instructions, read while the rest of the turn is checked.
  const facts: TurnScope["facts"] = ahead(
    Promise.all([
      readCompany(supabase, companyId),
      conversation.client_id
        ? supabase.from("clients").select("name, sector, description").eq("id", conversation.client_id).maybeSingle()
        : Promise.resolve({ data: null }),
      resolveLocale(),
      getHideSettings(supabase, companyId),
    ]),
  );
  // A conversation started from a tool or agent runs with its instructions, models and memory scope,
  // only while this person may still use it (CLAUDE.md §4.6, §4.7), at the level chosen for it — never above the
  // highest this person may use (Mission 23).
  let agent = conversation.agent_id ? await resolveRunAgent(supabase, ctx, conversation.agent_id, { chosen: conversation.agent_autonomy }) : null;
  if (conversation.agent_id && !agent) return fail("forbidden", 403);
  // "@Albert …" in an ordinary conversation: this message is answered with the instructions of the app
  // Albert brings (meeting prep or minutes), if this person may use it; nothing else changes.
  const named = !agent && input.message ? assistantMention(input.message.content) : null;
  if (named) {
    const { data: builtin } = await supabase.from("agents").select("id").eq("builtin_key", named.builtinKey).is("company_id", null).maybeSingle();
    agent = builtin ? await resolveRunAgent(supabase, ctx, builtin.id) : null;
    if (!agent) return fail("forbidden", 403);
  }

  // Group conversation: several participants (CLAUDE.md §4.4).
  const { data: participantRows } = await participantsRead;
  const participants = participantRows ?? [];
  const group = participants.length > 1;

  // The most recent history only, bounded in messages and characters (R2: an unranged read returned
  // the 1,000 oldest rows). Confronter on an older question reads the window that ends with it.
  let latest = await windowRead;
  if (input.confront && !latest.rows.some((r) => r.id === input.confront!.messageId)) {
    const { data: asked } = await supabase
      .from("messages")
      .select("seq")
      .eq("id", input.confront.messageId)
      .eq("conversation_id", conversation.id)
      .is("superseded_at", null)
      .maybeSingle();
    if (asked) latest = await readHistoryWindow(supabase, conversation.id, asked.seq);
  }
  const visible = latest.rows;
  // Group rule: the AI uses only the history every current participant can see; a summary made for that
  // same shared history stands for its older part.
  const contextFrom = group ? Math.max(...participants.map((p) => p.visible_from_seq)) : 1;
  const newestSeq = visible.at(-1)?.seq ?? 0;
  const summary = ahead(storedSummary.then((s) => usableSummary(s, contextFrom, newestSeq)));
  const unreadCount =
    latest.complete || visible.length === 0
      ? Promise.resolve(0)
      : summary.then((s) => {
          const from = s ? s.throughSeq + 1 : contextFrom;
          return from >= visible[0].seq ? 0 : countOlder(supabase, conversation.id, visible[0].seq, from);
        }).catch(() => 0);

  return { ok: true, supabase, companyId, conversation, agent, named, participants, group, latest, unreadCount, summary, storedSummary, contextFrom, models, aiSwitches, pendingAttachments, detectionLists, meeting, pluginConnections, facts };
}

// ─── Stage 2 · intent: what is asked, decided by rules ───────────────────────

type TurnIntent = {
  ok: true;
  /** The history the answer builds on (grows with the person's message once it is saved). */
  base: HistoryRow[];
  /** Regenerate: the answer being replaced. */
  target: HistoryRow | null;
  pending: AttachmentRow[];
  /** The person's message, with placeholder-shaped text made inert (only our masker writes placeholders). */
  newText: string;
  mention: ReturnType<typeof parseMention> | null;
  /** In a group, the AI answers only when mentioned. */
  aiRequested: boolean;
  imageTurn: { intent: ImageIntent; sources: { bucket: string; path: string }[] } | null;
  /** The person's readable memories, read ahead when an answer will use them (group rule, an app's scope, the gateway). */
  memorySpaces: Promise<MemorySpace[]> | null;
};

/** Intent: a new message, Regenerate or Confronter; a mention; an image request. */
async function turnIntent(input: ChatRequestInput, scope: TurnScope): Promise<TurnIntent | Refusal> {
  const { agent, group, named } = scope;
  const visible = scope.latest.rows;
  // What is being answered: a new message, or the same question again (Regenerate).
  let base = visible;
  let target: HistoryRow | null = null;
  let pending: AttachmentRow[] = [];
  // Placeholder-shaped text typed by a person is made inert: only our masker writes placeholders.
  const newText = neutralizePlaceholders(input.message?.content.trim() ?? "");
  if (input.confront) {
    const question = visible.find((r) => r.id === input.confront!.messageId);
    if (!question || question.author_type !== "user" || !question.content.trim()) return fail("not_found", 404);
    base = visible.filter((r) => r.seq <= question.seq && r.status !== "streaming");
  } else if (input.regenerate) {
    target = visible.find((r) => r.id === input.regenerate!.messageId) ?? null;
    if (!target || target.author_type !== "assistant" || visible.at(-1)?.id !== target.id || target.status === "streaming") {
      return fail("nothing_to_regenerate", 409);
    }
    base = visible.filter((r) => r.seq < target!.seq);
    if (!base.some((r) => r.author_type === "user")) return fail("nothing_to_regenerate", 409);
  } else {
    const ids = input.message!.attachmentIds;
    if (ids.length > 0) {
      pending = (await scope.pendingAttachments) ?? [];
      if (pending.length !== ids.length) return fail("attachment_invalid", 400);
      if (agent && !agent.tools.includes("attachments")) return fail("attachment_invalid", 400);
    }
    if (!newText && pending.length === 0) return fail("validation", 400);
  }

  // In a group, the AI answers only when mentioned (@Claude, @ChatGPT, @Gemini, @IA); Regenerate is
  // an explicit request too. Otherwise the message is simply posted for the others. Alone with the AI,
  // naming an assistant ("Coucou @Claude, …") hands that turn to it.
  const mention = input.message ? parseMention(newText) : null;
  // "Modifier ce passage" in the workspace (16.2) asks the AI too.
  // A deep research is an explicit request too (CHAT_PARITY 17.4).
  const aiRequested =
    !input.silent && (!group || Boolean(input.regenerate) || Boolean(input.confront) || Boolean(input.research) || mention !== null || named !== null || Boolean(input.artifact?.selection));

  // Images: a request for an image (or the "Image" button) goes to ChatGPT's image model. A change
  // ("ajoute un chapeau") applies to the photo attached, else to the conversation's last image.
  let imageTurn: TurnIntent["imageTurn"] = null;
  // A filled form (CHAT_PARITY 15.3) is never a request for an image, whatever its fields say.
  if (input.message && aiRequested && !agent && !input.result && !input.research) {
    const attached = pending.filter((a) => a.kind === "image");
    const lastImage = attached.length
      ? null
      : ([...visible].reverse().find((r) => r.author_type === "assistant" && ((r.attachments ?? []) as AttachmentRow[]).some((a) => a.kind === "image" && a.generated)) ?? null);
    const lastImageFile = lastImage ? ((lastImage.attachments ?? []) as AttachmentRow[]).find((a) => a.kind === "image" && a.generated) : undefined;
    const intent = imageIntent(newText, { hasImage: attached.length > 0 || Boolean(lastImageFile), forced: input.image });
    if (intent) {
      const features = await scope.aiSwitches;
      if (features?.image_generation_enabled === false) {
        if (input.image) return fail("images_disabled", 403);
      } else {
        const sources = intent === "edit" ? (attached.length ? attached : lastImageFile ? [lastImageFile] : []) : attached;
        imageTurn = { intent, sources: sources.slice(0, 4).map((a) => ({ bucket: "chat-attachments", path: a.storage_path })) };
      }
    }
  }
  // Read now, used in the context stage (R6): only when an answer (not an image) will look at memory.
  const memorySpaces = aiRequested && !imageTurn && (agent?.memoryScope !== "none" || group) ? ahead(myMemorySpaces(scope.supabase, scope.companyId)) : null;
  return { ok: true, base, target, pending, newText, mention, aiRequested, imageTurn, memorySpaces };
}

// ─── Stage 3 · model: which model answers, and may it be paid for ────────────

type TurnModel = {
  ok: true;
  models: CompanyModels;
  /** The person's last message in the history the answer builds on. */
  lastUser: HistoryRow | undefined;
  routedText: string;
  /** The engine's gate passed: model and routing (null for an image, Confronter, or a message posted without an answer). */
  resolution: { model: CatalogModel; routing: RoutingDecision | null } | null;
  /** The choice and the router's input, for a failover during the answer (Mission 09). */
  choice: string;
  route: RouterInput | null;
  /** Confronter: one model per allowed provider; the cost is estimated and checked before any call. */
  confrontation: Extract<ConfrontPlan, { ok: true }> | null;
  /** The conversation's model choice saved (started here, awaited before the turn runs). */
  choiceSaved: Promise<unknown>;
  /** Deep research (CHAT_PARITY 17.4): the plan, its light model and its cost, checked before anything is saved. */
  research: { plan: ResearchPlan; light: CatalogModel; cost: ResearchCost } | null;
};

/** Model: the mentioned provider, else the explicit choice, else the conversation's; Auto routes with simple rules. Quotas before any call. */
async function turnModel(ctx: MemberContext, input: ChatRequestInput, scope: TurnScope, intent: TurnIntent): Promise<TurnModel | Refusal> {
  const { companyId, agent, conversation, supabase } = scope;
  const { base, mention, pending, newText, aiRequested, imageTurn } = intent;
  // The company is being deleted (its Owner scheduled it): no AI meanwhile, said plainly (the credits are at 0 too).
  if ((input.confront || imageTurn || aiRequested) && ctx.active.deletionDueAt) return fail("company_deleting", 423);
  // The credits are read while the model rules are (the engine's gate reads both side by side).
  const quota = !input.confront && (imageTurn || aiRequested) ? ahead(getMyQuota(companyId)) : null;
  const models = await scope.models;
  let choice = input.modelChoice ?? conversation.model_choice;
  if (agent?.allowedModels.length && !agent.allowedModels.includes(choice)) {
    choice = agent.defaultModel && agent.allowedModels.includes(agent.defaultModel) ? agent.defaultModel : agent.allowedModels[0];
  }
  if (mention && mention !== "selected") {
    const mentioned = modelForProvider(mention, models.allowed, models.configured);
    if (!mentioned || (agent?.allowedModels.length && !agent.allowedModels.includes(mentioned.id))) return fail("model_not_allowed", 409);
    choice = mentioned.id;
  }
  // A deep research runs with the model its plan's dialog named and priced.
  if (input.research?.model) choice = input.research.model;
  const lastUser = [...base].reverse().find((r) => r.author_type === "user");
  const routedText = input.message ? newText : (lastUser?.content ?? "");
  const routedAttachments = (input.message ? pending : (lastUser?.attachments ?? [])) as AttachmentRow[];
  let resolution: TurnModel["resolution"] = null;
  let confrontation: TurnModel["confrontation"] = null;
  let route: RouterInput | null = null;
  if (input.confront) {
    const plan = await planConfrontation(companyId, historyCharsOf(base), models);
    if (!plan.ok) {
      if (plan.reason === "not_enough_models") return fail("confront_unavailable", 409);
      await logBlockedRequest(companyId, ctx.user.id, plan.reason);
      return fail(plan.reason === "quota_user" ? "quota_exceeded_user" : "quota_exceeded_company", 402);
    }
    if (!plan.enough) return fail("confront_too_expensive", 402);
    confrontation = plan;
  } else if (imageTurn) {
    // No chat model for an image: only the quota is checked before the image model is called.
    const read = await quota!;
    if (!read) return fail("server_error", 500);
    if (read.state.state === "blocked") {
      const reason = read.state.scope === "user" ? "quota_user" : "quota_company";
      await logBlockedRequest(companyId, ctx.user.id, reason);
      return fail(reason === "quota_user" ? "quota_exceeded_user" : "quota_exceeded_company", 402);
    }
  } else if (aiRequested) {
    // Regenerate of an answer Auto gave: one tier up (Mission 10) — the person was not satisfied with it.
    const replaced = intent.target?.routing && intent.target.model_id ? models.catalog.find((m) => m.id === intent.target!.model_id) : undefined;
    route = {
      text: routedText,
      imageCount: routedAttachments.filter((a) => a.kind === "image").length,
      attachmentChars: routedAttachments.reduce((n, a) => n + (a.extracted_text?.length ?? 0), 0),
      historyTokens: base.reduce((n, r) => n + estimateTokens(r.content), 0),
      ...(input.regenerate && choice === MODEL_CHOICE_AUTO && replaced ? { escalate: nextTier(tierOf(replaced)) } : {}),
    };
    // The engine's gate: the model rules first (as always for the chat), then the credits — hard stop at 100 %.
    const gate = await gateModelCall({
      models,
      choice,
      route,
      quota: quota!.then((q) => q?.state ?? null),
      first: "model",
    });
    if (!gate.ok) {
      if (gate.error === "quota_unavailable") return fail("server_error", 500);
      if (gate.error === "quota_blocked") {
        const reason = gate.scope === "user" ? "quota_user" : "quota_company";
        await logBlockedRequest(companyId, ctx.user.id, reason);
        return fail(reason === "quota_user" ? "quota_exceeded_user" : "quota_exceeded_company", 402);
      }
      if (gate.error === "model_not_allowed" || gate.error === "auto_disabled") await logBlockedRequest(companyId, ctx.user.id, gate.error);
      // No memory policy is passed to the chat's gate (its Context Gateway leaves such memories out): never "provider_restricted".
      // The chat's budget is checked inside the call (an app's), never by the gate: "budget_exceeded" cannot come here.
      const error = gate.error === "provider_restricted" || gate.error === "budget_exceeded" ? "no_model_available" : gate.error;
      return fail(error, error === "missing_key" || error === "no_model_available" ? 503 : 409);
    }
    resolution = { model: gate.model, routing: gate.routing };
  }

  // Deep research: its own limit per person, web search on, and its estimate within the credits left (as Confronter).
  let research: TurnModel["research"] = null;
  if (input.research && resolution) {
    const rate = await takeRateLimit("research", { companyId, userId: ctx.user.id }, supabase);
    if (!rate.ok) return { ...fail("rate_limited", 429), retryAfter: rate.retryAfter };
    // Not in an app's conversation (its instructions and models are its own; the composer does not offer it there).
    if (agent || (await scope.aiSwitches)?.web_search_enabled === false) return fail("research_unavailable", 409);
    const quote = await quoteResearch({ companyId, models, chosen: resolution.model, historyChars: historyCharsOf(base) + newText.length });
    if (!quote.ok) {
      await logBlockedRequest(companyId, ctx.user.id, quote.reason);
      return fail(quote.reason === "quota_user" ? "quota_exceeded_user" : "quota_exceeded_company", 402);
    }
    if (researchCredits(quote.cost, input.research.steps.length) > quote.remaining) return fail("research_too_expensive", 402);
    research = { plan: { title: input.research.title, steps: input.research.steps }, light: quote.light, cost: quote.cost };
  }

  const choiceSaved =
    input.modelChoice && input.modelChoice !== conversation.model_choice
      ? ahead(supabase.from("conversations").update({ model_choice: input.modelChoice }).eq("id", conversation.id))
      : Promise.resolve(null);
  return { ok: true, models, lastUser, routedText, resolution, confrontation, choiceSaved, choice, route, research };
}

// ─── Stage 4 · context: Hide, the person's message, history, memory ──────────

type TurnContext = {
  base: HistoryRow[];
  masker: Masker | null;
  hideModes: HideMode[];
  /** The person's Manual choices for this message (blurred, left visible): a research's plan lines follow them too. */
  hideChoices: { blur: string[]; unblur: string[] };
  /** The company's automatic categories (Hide): what an app's result is masked for, like a document. */
  autoCategories: ReadonlySet<AutoCategory>;
  userMessage: Extract<ChatStreamEvent, { type: "meta" }>["userMessage"];
  company: { name: string; industry: string | null | undefined; description: string | null | undefined };
  client: { name: string; sector: string | null; description: string | null } | null;
  userName: string | null;
  toolInstructions: string | null | undefined;
  locale: "fr" | "en";
  colleagues: { userId: string; name: string; expertise: string[]; wrote: string[] }[];
  colleaguesForPrompt: { name: string; expertise: string[]; wrote: string[] }[];
  contextFrom: number;
  historyLimited: boolean;
  memoryLimited: boolean;
  history: HistoryMessage[];
  /** The summary given before the history (null: none usable). */
  summary: ConversationSummary | null;
  memory: MemoryContext | null;
  knowledge: KnowledgePassage[];
  promptKnowledge: KnowledgePassage[];
  promptPersonal: string[];
  promptRecent: string[];
};

/**
 * Context: Hide masks on our server before anything is saved or sent; the person's message is saved
 * (their session: RLS proves they may write); then the group rules, the history, the memory through the
 * Context Gateway (permission-filtered first), personal notes. An image or a message posted without an
 * answer ends here.
 */
async function turnContext(
  ctx: MemberContext,
  input: ChatRequestInput,
  scope: TurnScope,
  intent: TurnIntent,
  model: TurnModel,
  clock: StageClock,
): Promise<TurnContext | Prepared> {
  const { supabase, companyId, conversation, participants, group, agent, latest } = scope;
  const visible = latest.rows;
  const { pending, newText, aiRequested, imageTurn } = intent;
  const { lastUser, routedText, resolution, confrontation } = model;
  let base = intent.base;

  const [companyRes, clientRes, locale, hideSettings] = await scope.facts;

  // Hide: masking happens here, on our server, before anything is saved or sent. A new message uses
  // the modes chosen above the input (company defaults otherwise); Regenerate reuses the question's.
  const hideModes: HideMode[] = input.message
    ? [...new Set(input.hide?.modes ?? hideSettings.defaultModes)]
    : (lastUser?.hide_modes ?? []).filter(isHideMode);
  const autoCategories = new Set(hideSettings.autoCategories);
  // Whatever Hide protected in this conversation stays protected, also when it was said before the window read.
  const surelyMasked = hideModes.length > 0 || base.some((r) => r.masked_content !== null);
  // Who Can Help: colleagues with declared expertise who did not opt out (never from private
  // conversations), and the company memory entries they wrote that the person may read (solo
  // conversations only: a group would need every participant's access). In a group, message authors
  // are named too. Names are masked like other names; entry titles like memory passages.
  // Read while the conversation's masker is prepared.
  const [masking, [{ data: memberRows }, { data: authorRows }, { data: memoryAuthorship }]] = await Promise.all([
    (async (): Promise<{ masker: Masker | null } | Refusal> => {
      const needed = surelyMasked || (!latest.complete && visible.length > 0 && (await hasMaskedBefore(supabase, conversation.id, visible[0].seq)));
      if (!needed) return { masker: null };
      if (!hideConfigured()) return fail("hide_unavailable", 503);
      return { masker: await createConversationMasker(conversation.id, await (scope.detectionLists ?? loadDetectionLists(supabase, ctx))) };
    })(),
    Promise.all([
      aiRequested
        ? supabase
            .from("company_members")
            .select("user_id, expertise, status, who_can_help_opt_out, profile:profiles!company_members_user_id_fkey(full_name)")
            .eq("company_id", companyId)
        : Promise.resolve({ data: [] }),
      group
        ? supabase.from("profiles").select("id, full_name").in("id", [...new Set(base.map((r) => r.author_id).filter((id): id is string => Boolean(id)).concat(ctx.user.id))])
        : Promise.resolve({ data: [] }),
      aiRequested && !group
        ? currentFacts(supabase.from("memory_entries").select("author_id, title, space:memory_spaces!inner(kind)").eq("company_id", companyId))
            .eq("space.kind", "company")
            .not("author_id", "is", null)
            // Put together by Conscience: nobody wrote it.
            .is("source_ref->from", null)
            .order("updated_at", { ascending: false })
            .limit(200)
        : Promise.resolve({ data: [] }),
    ]),
  ]);
  if ("ok" in masking) return masking;
  const masker = masking.masker;
  const wroteBy = new Map<string, string[]>();
  for (const e of memoryAuthorship ?? []) {
    const list = wroteBy.get(e.author_id!) ?? [];
    if (list.length < 3) wroteBy.set(e.author_id!, [...list, e.title]);
  }
  // People already in the conversation are not suggested: they are here.
  const participantIds = new Set(participants.map((p) => p.user_id));
  const colleagues = (memberRows ?? [])
    .filter(
      (m) =>
        m.status === "active" &&
        !m.who_can_help_opt_out &&
        !participantIds.has(m.user_id) &&
        m.user_id !== ctx.user.id &&
        (m.expertise.length > 0 || wroteBy.has(m.user_id)) &&
        m.profile?.full_name,
    )
    .slice(0, 15)
    .map((m) => ({ userId: m.user_id, name: m.profile!.full_name!, expertise: m.expertise, wrote: wroteBy.get(m.user_id) ?? [] }));
  const authors = (authorRows ?? []).map((a) => ({ id: a.id, name: a.full_name?.trim() || "?" }));
  const inert = (text: string | null | undefined) => (text ? neutralizePlaceholders(text) : (text ?? null));
  const facts = {
    userName: inert(ctx.profile.fullName),
    companyDescription: inert(companyRes.data?.description),
    client: clientRes.data ? { name: neutralizePlaceholders(clientRes.data.name), sector: inert(clientRes.data.sector), description: inert(clientRes.data.description) } : null,
    people: [...colleagues.map((c) => neutralizePlaceholders(c.name)), ...authors.map((a) => neutralizePlaceholders(a.name))],
    toolInstructions: inert(agent?.instructions),
  };
  const turn = masker
    ? await maskTurn(masker, {
        modes: hideModes,
        autoCategories,
        choices: { blur: input.hide?.blur ?? [], unblur: input.hide?.unblur ?? [] },
        text: input.message ? newText : null,
        attachments: pending.map((a) => ({ ...a, extracted_text: inert(a.extracted_text) })),
        facts,
      })
    : null;
  const maskedFacts = turn?.facts ?? facts;
  // Whatever is already protected in this conversation (by any mode) stays protected in the instructions.
  const shield = (text: string | null | undefined) => (text && masker ? masker.protect(text) : (text ?? null));
  const promptFacts = masker
    ? {
        ...maskedFacts,
        userName: shield(maskedFacts.userName),
        companyDescription: shield(maskedFacts.companyDescription),
        client: maskedFacts.client
          ? { name: shield(maskedFacts.client.name)!, sector: shield(maskedFacts.client.sector), description: shield(maskedFacts.client.description) }
          : null,
        toolInstructions: shield(maskedFacts.toolInstructions),
      }
    : maskedFacts;

  // Save the user's message with their own session (RLS proves they may write here).
  let userMessage: TurnContext["userMessage"] = null;
  if (input.message) {
    const { data, error } = await supabase
      .from("messages")
      .insert({ conversation_id: conversation.id, content: newText })
      .select("id, seq")
      .single();
    if (error || !data) return fail("server_error", 500);
    if (pending.length > 0) {
      const { error: linkError } = await supabase
        .from("conversation_attachments")
        .update({ message_id: data.id })
        .in(
          "id",
          pending.map((a) => a.id),
        );
      if (linkError) return fail("server_error", 500);
    }
    const counts = turn && totalCount(turn.counts) > 0 ? turn.counts : null;
    if (hideModes.length > 0) {
      // What the model receives is stored by the server only, never by the browser. Three independent writes, side by side.
      await Promise.all([
        saveMessageMask(data.id, { maskedContent: turn?.message ?? null, modes: hideModes, counts, spans: turn?.messageSpans.length ? turn.messageSpans : null }),
        turn?.attachments.length ? saveAttachmentMasks(turn.attachments) : Promise.resolve(),
        counts ? logMaskingEvent({ companyId, userId: ctx.user.id, conversationId: conversation.id, counts, modes: hideModes }) : Promise.resolve(),
      ]);
    }
    const maskedAttachments = new Map((turn?.attachments ?? []).map((a) => [a.id, a.maskedText]));
    userMessage = { id: data.id, seq: data.seq, masked: counts ? { content: turn?.message ?? null, counts, spans: turn?.messageSpans ?? [] } : null };
    base = [
      ...base,
      {
        id: data.id,
        seq: data.seq,
        author_type: "user",
        author_id: ctx.user.id,
        content: newText,
        masked_content: turn?.message ?? null,
        hide_modes: hideModes,
        status: "complete",
        superseded_at: null,
        model_id: null,
        routing: null,
        attachments: pending.map((a) => ({ ...a, masked_text: maskedAttachments.get(a.id) ?? null })),
      },
    ];
  }

  if (imageTurn) {
    await model.choiceSaved;
    const posted = userMessage!;
    // What the image model reads: the message as Hide masked it (placeholders, never real values).
    const prompt = turn?.message ?? newText;
    const job = imageTurn;
    return {
      ok: true,
      kind: "image",
      run: () => runImageTurn({ supabase, ctx, conversationId: conversation.id, prompt, sources: job.sources, userMessage: posted, locale, clock }),
    };
  }

  if (!aiRequested || (!resolution && !confrontation)) {
    await model.choiceSaved;
    const posted = userMessage!;
    return {
      ok: true,
      kind: "post",
      run: async function* () {
        yield { type: "posted", userMessage: posted };
      },
    };
  }

  // Group rule: the AI uses only the history every current participant can see…
  const contextFrom = scope.contextFrom;
  const sharedBase = base.filter((r) => r.seq >= contextFrom);
  const historyLimited = sharedBase.length < base.length;
  // …and a summary made for that shared history stands for its older part (Mission 10): the history given
  // starts after it, so the prompt's beginning stays the same from one turn to the next until it is refreshed.
  const stored = await scope.summary;
  const newestSeq = base.at(-1)?.seq;
  const summary = stored && newestSeq !== undefined && stored.throughSeq < newestSeq ? stored : null;
  const historyBase = summary ? sharedBase.filter((r) => r.seq > summary.throughSeq) : sharedBase;
  const people = promptFacts.people;
  // The person's readable memories, read once (started in the intent stage) for the group rule, a tool's scope and the gateway.
  const spaces: Promise<MemorySpace[]> | null = intent.memorySpaces;
  // Context Gateway: memory filtered by permissions (and provider rules) before any model sees it.
  // The search by meaning uses the masked question: the embeddings provider gets no more than the chat model.
  const embeddingQuery = input.message ? (turn?.message ?? newText) : (lastUser?.masked_content ?? routedText);
  const providers = confrontation
    ? [...new Set([...confrontation.models.map((m) => m.provider), confrontation.judge.provider])]
    : [resolution!.model.provider];
  // Titles of the company memory entries colleagues wrote: masked like memory passages, and left out like them when the
  // company keeps its memory away from one of these providers.
  const titlesAllowed = colleagues.some((c) => c.wrote.length > 0) && !(await spaces)?.some((s) => s.kind === "company" && s.blockedProviders.some((p) => (providers as string[]).includes(p)));
  if (!titlesAllowed) for (const c of colleagues) c.wrote = [];
  const wroteTitles = colleagues.flatMap((c) => c.wrote);
  const maskWrote = masker !== null && (hideModes.includes("automatic") || hideModes.includes("documents")) && wroteTitles.length > 0;
  const authorLabel = new Map(authors.map((a, i) => [a.id, people[colleagues.length + i] ?? a.name]));

  // Side by side (R6): the masked titles, the history (with recent images), the memory, the personal notes.
  // Masking calls keep their order (titles, then passages, then notes): placeholders are numbered in it.
  const [maskedWrote, history, gathered, personalRows] = await Promise.all([
    maskWrote
      ? masker!.mask(wroteTitles.map((text) => ({ text, spans: autoSpans(masker!.detect(text), autoCategories) }))).then((rows) => rows.map((r) => r.masked))
      : Promise.resolve(wroteTitles.map((t) => neutralizePlaceholders(t))),
    toHistory(supabase, historyBase, group ? authorLabel : null),
    (async () => {
      // …and only the memories every participant may read (intersection of their permissions).
      let restrictTo: Set<string> | undefined;
      let memoryLimited = false;
      if (group) {
        const [{ data: shared }, mineAll] = await Promise.all([supabase.rpc("conversation_shared_spaces", { p_conversation: conversation.id }), spaces!]);
        restrictTo = new Set((shared ?? []) as string[]);
        const mine = conversationScope(mineAll, conversation.client_id);
        memoryLimited = mine.some((space) => !restrictTo!.has(space.spaceId));
      }
      // A tool may use only the company memory, or no memory at all.
      if (agent?.memoryScope === "company") {
        const companySpaces = (await spaces!).filter((space) => space.kind === "company").map((space) => space.spaceId);
        restrictTo = new Set(companySpaces.filter((id) => !restrictTo || restrictTo.has(id)));
      }
      const [memory, meeting] = await Promise.all([
        agent?.memoryScope === "none"
          ? null
          : buildMemoryContext(supabase, ctx, {
              conversationId: conversation.id,
              clientId: conversation.client_id,
              query: routedText,
              embeddingQuery,
              restrictTo,
              providers,
              ownRecent: !group && agent?.memoryScope !== "company",
              spaces: spaces ?? undefined,
            }),
        // Cendr Meeting: the meeting's transcript and report, when everyone here may read it.
        meetingKnowledge(supabase, scope.meeting, routedText),
      ]);
      return { memory, memoryLimited: memoryLimited || meeting.limited, meetingPassages: meeting.passages };
    })(),
    // Personal memory: this person's own notes, only when they are alone with the AI.
    group
      ? Promise.resolve([] as string[])
      : supabase
          .from("personal_memory")
          .select("content")
          .eq("company_id", companyId)
          .eq("user_id", ctx.user.id)
          .order("created_at")
          .limit(50)
          .then((r) => (r.data ?? []).map((n) => neutralizePlaceholders(n.content))),
  ]);
  let wroteCursor = 0;
  const colleaguesForPrompt = colleagues.map((c, i) => {
    const wrote = maskedWrote.slice(wroteCursor, wroteCursor + c.wrote.length);
    wroteCursor += c.wrote.length;
    return { name: people[i] ?? c.name, expertise: c.expertise, wrote };
  });
  const { memory, memoryLimited, meetingPassages } = gathered;
  // The meeting asked about comes first, then the memory; numbered [S1]… in this order.
  const knowledge = meetingPassages.length
    ? [...meetingPassages, ...(memory?.passages ?? [])].map((p, i) => ({ ...p, position: i + 1 }))
    : (memory?.passages ?? []);
  // Documents and notes are written by people too: placeholder-shaped text in them is made inert.
  const inertKnowledge = knowledge.map((p) => ({
    ...p,
    content: neutralizePlaceholders(p.content),
    title: neutralizePlaceholders(p.title),
    ...(p.replaced ? { replaced: { ...p.replaced, content: neutralizePlaceholders(p.replaced.content) } } : {}),
  }));
  const promptKnowledge = masker
    ? (await maskPassages(masker, inertKnowledge, hideModes, autoCategories)).map((p) => ({
        ...p,
        content: masker!.protect(p.content),
        title: masker!.protect(p.title),
        clientName: p.clientName ? masker!.protect(p.clientName) : p.clientName,
        ...(p.replaced ? { replaced: { ...p.replaced, content: masker!.protect(p.replaced.content) } } : {}),
      }))
    : inertKnowledge;
  // Personal notes are masked like memory.
  const personalNotes = personalRows;
  const promptPersonal =
    masker && personalNotes.length
      ? (
          await maskPassages(
            masker,
            personalNotes.map((content, i) => ({ ...PERSONAL_NOTE, position: i + 1, id: `personal-${i}`, content })),
            hideModes,
            autoCategories,
          )
        ).map((p) => masker!.protect(p.content))
      : personalNotes;
  // Hot memory: the person's own recent words about this client (not learned yet), masked like memory.
  const recentNotes = (memory?.recent ?? []).map((text) => neutralizePlaceholders(text));
  const promptRecent =
    masker && recentNotes.length
      ? (
          await maskPassages(
            masker,
            recentNotes.map((content, i) => ({ ...PERSONAL_NOTE, position: i + 1, id: `recent-${i}`, content })),
            hideModes,
            autoCategories,
          )
        ).map((p) => masker!.protect(p.content))
      : recentNotes;
  return {
    base,
    masker,
    hideModes,
    hideChoices: { blur: input.hide?.blur ?? [], unblur: input.hide?.unblur ?? [] },
    autoCategories,
    userMessage,
    company: { name: companyRes.data?.name ?? ctx.active.companyName, industry: companyRes.data?.industry, description: promptFacts.companyDescription },
    client: promptFacts.client,
    userName: promptFacts.userName,
    toolInstructions: promptFacts.toolInstructions,
    locale,
    colleagues,
    colleaguesForPrompt,
    contextFrom,
    historyLimited,
    memoryLimited,
    history,
    summary,
    memory,
    knowledge,
    promptKnowledge,
    promptPersonal,
    promptRecent,
  };
}

// ─── Stage 5 · tools: what the model may use, and the prompt built with it ───

/**
 * Tools: the provider's own web search (on unless the company switched it off) and an app's instructions
 * and output format. Then the system prompt and the history within the smallest allowed context window.
 */
async function turnTools(
  ctx: MemberContext,
  scope: TurnScope,
  intent: TurnIntent,
  model: TurnModel,
  context: TurnContext,
  clock: StageClock,
  workspace: ArtifactTurn | null,
): Promise<Prepared> {
  const { supabase, conversation, agent, group } = scope;
  const { target } = intent;
  const { models, lastUser, resolution, confrontation } = model;
  const { masker, memory, knowledge, userMessage, colleagues, contextFrom, historyLimited, memoryLimited } = context;
  // Web search (news, prices, recent facts): on unless the company switched it off.
  const webSearch = (await scope.aiSwitches)?.web_search_enabled ?? true;
  // Connected apps (Mission 18): the person's usable connections, and what this message may need of them
  // (described in the per-turn context). Not in Confronter. An app's conversation (Mission 23): only the kinds its
  // tools name, at its autonomy level (`agents/autonomy.ts`); an app without such tools gets none.
  const agentPolicy = agent ? runPolicy(agent.autonomy, agent.appTools) : null;
  const plugins: ChatPluginTurn | null =
    (!agent || agentPolicy!.kinds.length > 0) && !confrontation && !model.research && resolution
      ? planChatPlugins({
          ctx,
          supabase,
          conversationId: conversation.id,
          connections: await scope.pluginConnections,
          group,
          text: model.routedText,
          masker,
          hideModes: context.hideModes,
          autoCategories: context.autoCategories,
          policy: agentPolicy,
        })
      : null;
  const tool = agent
    ? { name: agent.name, instructions: context.toolInstructions ?? agent.instructions, format: outputFormatInstruction(agent.outputFormat), autonomy: levelInstruction(agent.autonomy) }
    : null;
  const promptInput = {
    personal: context.promptPersonal,
    recent: context.promptRecent,
    company: context.company,
    client: context.client,
    user: { name: context.userName },
    locale: context.locale,
    today: new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date()),
    knowledge: context.promptKnowledge,
    protectedValues: masker !== null,
    colleagues: context.colleaguesForPrompt,
    group,
    webSearch,
    tool,
  };
  // R7: the system prompt holds only what stays the same from one turn to the next; this turn's passages,
  // colleagues and "left out" note go with the person's new message, after the history (`context.ts`).
  const system = buildSystemPrompt(promptInput);
  // 16.2: the artifact open in the workspace, in this turn's context; a selected passage comes back alone and is put in place.
  const protect = masker ? (text: string) => masker.protect(text) : null;
  const openArtifact = workspace && !confrontation ? turnArtifact(workspace, protect) : null;
  // Older messages than the window read are left out like those the budget drops, and counted the same way.
  const [omittedBefore] = await Promise.all([scope.unreadCount, model.choiceSaved]);
  const built = buildChatContext({
    system,
    history: context.history,
    budgetTokens: contextBudget(models.allowed),
    omittedBefore,
    summary: context.summary?.content ?? null,
    turn: (omittedMessages) =>
      appendTurnSection(buildTurnContext({ ...promptInput, omittedMessages, summarised: Boolean(context.summary), artifact: openArtifact }), plugins?.section ?? null),
  });
  // In a group, only values the model was shown are put back: a placeholder it invents can never
  // reveal a value from history that some participants cannot see.
  const shownPlaceholders = group ? contextPlaceholders(built) : undefined;

  if (confrontation) {
    const question = lastUser!;
    // The question must be part of what everyone here can see (a group may have joined later).
    if (question.seq < contextFrom) return fail("confront_unavailable", 409);
    return {
      ok: true,
      kind: "confront",
      run: () =>
        runConfrontation({
          ctx,
          conversationId: conversation.id,
          question: { id: question.id, text: question.masked_content ?? question.content, excerpt: question.content.slice(0, 200) },
          models: confrontation.models,
          judge: confrontation.judge,
          context: built,
          knowledge,
          restore: (text) => {
            if (!masker) return text;
            const restorer = masker.restorer(shownPlaceholders);
            return restorer.push(text) + restorer.flush();
          },
          contextLimited: group && (historyLimited || memoryLimited),
          memory: memory?.trace ?? null,
        }),
    };
  }

  const { model: chosen, routing } = resolution!;
  const routingInfo: RoutingInfo | null = routing ? toRoutingInfo(routing) : null;

  // Deep research (CHAT_PARITY 17.4): the same context (Hide, the group's shared history, the permitted memory), then
  // the searches and the report instead of one answer.
  if (model.research) {
    // The person's question, as saved and masked in the context stage.
    const question = [...context.base].reverse().find((r) => r.author_type === "user")!;
    const research = model.research;
    return {
      ok: true,
      kind: "research",
      run: () =>
        runResearch({
          ctx,
          conversationId: conversation.id,
          question: question.masked_content ?? question.content,
          plan: research.plan,
          hide: { masker, modes: context.hideModes, autoCategories: context.autoCategories, blur: context.hideChoices.blur, unblur: context.hideChoices.unblur },
          model: chosen,
          routing: routingInfo,
          light: research.light,
          context: built,
          knowledge,
          shownPlaceholders,
          contextLimited: group && (historyLimited || memoryLimited),
          memory: memory?.trace ?? null,
          cost: research.cost,
          locale: context.locale,
        }),
    };
  }
  // Failover (Mission 09): when the model has an outage before writing anything, Auto answers with another
  // allowed model, an explicit choice only if the company allows it — within the app's own models, and never
  // with a provider a memory given here is kept away from.
  const fallbackModels = agent?.allowedModels.length ? { ...models, allowed: models.allowed.filter((m) => agent.allowedModels.includes(m.id)) } : models;
  const avoid = memory?.avoid ?? [];
  const route = model.route;
  const fallback: ModelFallback | null = route ? { next: (failed: FailedAttempt[]) => resolveFallback(model.choice, fallbackModels, route, failed, avoid) } : null;
  // An app's credit budget per answer (Mission 10; Administration → Agents et outils): checked before sending. A run
  // that may loop through connected apps always has one (Mission 23): the company's, else our team's default.
  const runCredits = agent?.creditBudget ?? (agent && plugins ? (await agentRunRate().catch(() => ({ credits: 0 }))).credits : 0);
  const budget = runCredits > 0 ? new CreditBudget(runCredits) : null;
  const agentRun = agent ? { level: agent.autonomy, maxCalls: agentPolicy!.calls, budget: budget?.limit ?? null } : null;
  // After the answer: learning, then the conversation's summary when part of it was left out (never delays it).
  let learningJob: string | null = null;
  let answeredBy: CatalogModel | null = null;
  const summaryNeeded = built.omittedMessages > 0 && built.foldFromSeq !== null;

  return {
    ok: true,
    kind: "answer",
    afterwards: async () => {
      try {
        const taught = await runPendingLearning(supabase, ctx, learningJob);
        // Conscience reads that memory again when enough changed in it (docs/CONSCIOUSNESS.md §12).
        if (taught?.spaceId && taught.learned > 0) await careForMemory(supabase, ctx, { spaceId: taught.spaceId });
      } catch {
        // Learning never breaks a turn; the job is retried on a later turn.
      }
      if (summaryNeeded && answeredBy) {
        try {
          await refreshConversationSummary(supabase, ctx, {
            conversationId: conversation.id,
            contextFrom,
            keepFromSeq: built.foldFromSeq!,
            current: await scope.storedSummary,
            provider: answeredBy.provider,
          });
        } catch {
          // A summary is an optimisation: the next turn tries again.
        }
      }
    },
    run: () =>
      runTurn({
        memory: memory?.trace ?? null,
        onLearningQueued: (jobId) => {
          learningJob = jobId;
        },
        onAnswered: (answered) => {
          answeredBy = answered;
        },
        supabase,
        ctx,
        conversationId: conversation.id,
        model: chosen,
        routing: routingInfo,
        context: built,
        knowledge,
        userMessage,
        target: target ? { id: target.id, complete: target.status === "complete" } : null,
        restorer: masker?.restorer(shownPlaceholders) ?? null,
        shownPlaceholders,
        contextLimited: group && (historyLimited || memoryLimited),
        colleagues: colleagues.map((c) => ({ userId: c.userId, name: c.name })),
        webSearch,
        plugins,
        clock,
        fallback,
        budget,
        agentRun,
        compose: workspace ? passageComposer(workspace, protect) : null,
      }),
  };
}

/** Characters of history a turn sends (messages and their files' text), as `history-chars.ts` counts them. */
function historyCharsOf(rows: HistoryRow[]): number {
  return rows.reduce((n, r) => n + r.content.length + ((r.attachments ?? []) as AttachmentRow[]).reduce((m, a) => m + (a.extracted_text?.length ?? 0), 0), 0);
}

/** The routing decision as stored with the answer and shown in its reason line. */
function toRoutingInfo(routing: RoutingDecision): RoutingInfo {
  return { mode: "auto", task: routing.task, basis: routing.basis, tier: routing.tier };
}

// ─── Stages 6–9 · execution, usage, verification, memory ─────────────────────

async function* runTurn(p: {
  /** Context Gateway trace: exactly what memory the model received (ids only). */
  memory: MemoryTrace | null;
  onLearningQueued: (jobId: string) => void;
  /** The model that wrote a complete answer (after a failover: the one that stood in). */
  onAnswered: (model: CatalogModel) => void;
  supabase: UserClient;
  ctx: MemberContext;
  conversationId: string;
  model: CatalogModel;
  routing: RoutingInfo | null;
  context: ReturnType<typeof buildChatContext>;
  knowledge: KnowledgePassage[];
  userMessage: Extract<ChatStreamEvent, { type: "meta" }>["userMessage"];
  target: { id: string; complete: boolean } | null;
  /** Hide: puts real values back in place of placeholders as the answer streams. */
  restorer: StreamRestorer | null;
  /** Group conversations: the placeholders the model was shown (the only ones restored). */
  shownPlaceholders?: ReadonlySet<string>;
  contextLimited: boolean;
  /** Who Can Help: colleagues the answer may suggest (real names). */
  colleagues: SuggestedColleague[];
  /** The model may search the web with its provider's tool (each search costs credits). */
  webSearch: boolean;
  /** The person's connected apps for this answer (Mission 18); null: none. */
  plugins: ChatPluginTurn | null;
  /** The turn's stage clock (started when the request arrived). */
  clock: StageClock;
  /** Who answers if the model has an outage before writing anything (Mission 09); null: nobody. */
  fallback: ModelFallback | null;
  /** The app's credit budget for this answer (Mission 10); null: none. */
  budget: CreditBudget | null;
  /** An app's run (Mission 23): its level, call limit and budget, for the report kept with the answer; null: not an app. */
  agentRun: { level: AutonomyLevel; maxCalls: number; budget: number | null } | null;
  /** A selected passage the answer rewrote, put back into its artifact (16.2): the answer as stored then; null: as written. */
  compose: ((shown: string, model: string) => { shown: string; model: string } | null) | null;
}): AsyncGenerator<ChatStreamEvent> {
  const started = Date.now();
  // Execution: the answer row, then the model's stream through the engine.
  // A failed or stopped answer is replaced right away; a good one only once the new one succeeds.
  if (p.target && !p.target.complete) await supersedeMessage(p.target.id, p.conversationId);

  let assistant: { id: string; seq: number };
  try {
    assistant = await createAssistantMessage({
      conversationId: p.conversationId,
      model: p.model,
      routing: p.routing as Json | null,
      contextMeta: contextMeta(p.context.omittedMessages, p.contextLimited, [], [], p.memory, null),
    });
  } catch {
    yield { type: "error", code: "server_error", retryable: true };
    return;
  }

  // Connected apps: a write proposed during the answer hangs on it; a group's new placeholders join its restorer.
  p.plugins?.attach({ messageId: assistant.id, restorer: p.restorer, shown: p.shownPlaceholders });

  // The model and reason the answer shows; both change if another model stands in (failover).
  let shownModel: StreamModel = { id: p.model.id, provider: p.model.provider, label: p.model.label };
  let routing = p.routing;
  let standIn: FallbackMeta | null = null;
  yield {
    type: "meta",
    conversationId: p.conversationId,
    userMessage: p.userMessage,
    assistantMessage: assistant,
    model: shownModel,
    routing,
    replaces: p.target?.id ?? null,
    omittedMessages: p.context.omittedMessages,
    contextLimited: p.contextLimited,
  };

  // `text` is what the model wrote (with placeholders); `shown` has the real values restored.
  let shown = "";
  let searches = 0;
  const webSources: WebSource[] = [];
  // What each app call is about (shown while it runs), by call id.
  const appCalls = new Map<string, AppActivity>();
  // The answer is written to the end even if the browser goes away (reload, closed tab):
  // only the Stop button stops it, through a flag checked every second.
  const stop = new AbortController();
  const watcher = setInterval(() => {
    if (stop.signal.aborted) return;
    isStopRequested(assistant.id)
      .then((requested) => requested && stop.abort())
      // A failed check is retried a second later; it must never crash the server.
      .catch(() => {});
  }, 1000);
  // The engine charges the answer when its stream ends (real counts; else estimated, so stopping an answer
  // is never a way around the quota), with the turn's stage timings so far.
  const call = callModel({
    stream: true,
    model: p.model,
    autoRouted: Boolean(p.routing),
    system: p.context.system,
    // R7: the system prompt is the same at every turn, the history ends with a mark (`context.ts`).
    cacheSystem: true,
    messages: p.context.messages,
    maxOutputTokens: Math.min(p.model.maxOutputTokens, 16_000),
    webSearch: p.webSearch,
    ...(p.plugins ? { tools: p.plugins.tools } : {}),
    charge: { companyId: p.ctx.active.companyId, userId: p.ctx.user.id, feature: "chat", conversationId: p.conversationId, messageId: assistant.id },
    signal: stop.signal,
    timeoutMs: CALL_TIMEOUT_MS.answer,
    estimate: { inputTokens: p.context.estimatedTokens, when: "partial" },
    startedAt: started,
    stages: () => {
      p.clock.end("execution");
      return p.clock.snapshot();
    },
    fallback: p.fallback,
    budget: p.budget,
  });
  let result: ModelCallResult;
  try {
    for (;;) {
      const next = await call.next();
      if (next.done) {
        result = next.value;
        break;
      }
      const event = next.value;
      if (event.type === "text") {
        p.clock.point("first_token");
        const out = p.restorer ? p.restorer.push(event.delta) : event.delta;
        if (out) {
          shown += out;
          yield { type: "delta", text: out };
        }
      } else if (event.type === "web_search") {
        searches += 1;
        if (searches === 1) yield { type: "searching" };
      } else if (event.type === "tool_call") {
        const activity = p.plugins?.activity(event.input) ?? null;
        if (activity) {
          appCalls.set(event.id, activity);
          yield { type: "app", ...activity };
        }
      } else if (event.type === "tool_result") {
        const activity = appCalls.get(event.id);
        if (activity) yield { type: "app", ...activity, status: "done" };
      } else if (event.type === "fallback") {
        // Another model stands in (nothing was written yet): the answer says so, under it and in its header.
        // The model the answer was meant for stays the first one, whatever the number of switches.
        const meant: FallbackMeta = standIn ?? { provider: event.from.provider, model_id: event.from.id, label: event.from.label, code: event.code };
        standIn = { ...meant, code: event.code };
        shownModel = { id: event.to.id, provider: event.to.provider, label: event.to.label, fallbackFrom: { provider: meant.provider, label: meant.label } };
        routing = event.routing ? toRoutingInfo(event.routing) : null;
        await switchAssistantModel(assistant.id, {
          model: event.to,
          routing: routing as Json | null,
          contextMeta: contextMeta(p.context.omittedMessages, p.contextLimited, [], [], p.memory, standIn),
        });
        yield {
          type: "meta",
          conversationId: p.conversationId,
          userMessage: null,
          assistantMessage: assistant,
          model: shownModel,
          routing,
          replaces: null,
          omittedMessages: p.context.omittedMessages,
          contextLimited: p.contextLimited,
        };
      } else if (event.type === "web_source" && /^https?:\/\//i.test(event.url) && webSources.length < 8 && !webSources.some((w) => w.url === event.url)) {
        webSources.push({ url: event.url.slice(0, 2000), title: event.title?.slice(0, 300) ?? null });
      }
    }
  } finally {
    clearInterval(watcher);
  }
  p.clock.end("usage");
  const text = result.text;
  const providerError: ProviderError | null = result.error;
  const usage = result.providerUsage;
  const rest = p.restorer?.flush();
  if (rest) {
    shown += rest;
    yield { type: "delta", text: rest };
  }
  // In a group, placeholders the model was not shown are stored inert too, so a later turn cannot revive them.
  const written = p.shownPlaceholders ? neutralizePlaceholders(text, p.shownPlaceholders) : text;
  // 16.2: a rewritten passage goes back into its artifact, written in full — a new version like any other.
  const composed = !providerError && p.compose ? p.compose(shown, written) : null;
  if (composed) shown = composed.shown;
  const modelText = composed?.model ?? written;
  const masked = p.restorer && shown !== modelText ? modelText : null;
  const suggested = suggestedColleagues(shown, p.colleagues).map((c) => ({ userId: c.userId, name: c.name }));

  const aborted = result.status === "aborted";
  // The app's budget: refused before anything was sent, the answer stopped where the budget ran out, or a loop of
  // app calls stopped before a step that would have gone past it (Mission 23).
  const overBudget =
    (result.status === "refused" && result.refusal?.error === "budget_exceeded") ||
    (result.status === "ok" && ((result.budgetCapped && result.finishReason === "length") || result.budgetStopped));
  const status = providerError || overBudget ? "error" : aborted ? "stopped" : "complete";
  const errorCode = providerError?.code ?? (overBudget ? "budget_exceeded" : null);

  // Verification: Source Proof — the passages the answer actually cited. Saved first: other participants
  // reload the answer when it is marked finished (real time), and must find its sources by then.
  const sources = toSourceProofs(p.knowledge, citedPositions(text, p.knowledge.length));
  // What the answer read from connected apps (cited items marked), and the writes it proposed (cards).
  const pluginSources = p.plugins?.sources(text) ?? [];
  const pluginActions = p.plugins?.actions() ?? [];
  // An app's run (Mission 23): what it did, in words under the answer (codes here), and why it stopped early.
  const agentRun: AgentRunReport | null = p.agentRun
    ? {
        level: p.agentRun.level,
        calls: p.plugins?.log() ?? [],
        maxCalls: p.agentRun.maxCalls,
        credits: Math.round(result.credits * 10_000) / 10_000,
        budget: p.agentRun.budget,
        stopped: overBudget ? "budget" : p.plugins?.limitReached() ? "steps" : null,
      }
    : null;
  if (sources.length > 0) await saveMessageSources(assistant.id, p.conversationId, sources);
  await finishAssistantMessage(assistant.id, {
    content: shown,
    maskedContent: masked,
    contextMeta: contextMeta(p.context.omittedMessages, p.contextLimited, suggested, webSources, p.memory, standIn, pluginSources, agentRun),
    status,
    errorCode,
    inputTokens: usage?.inputTokens ?? null,
    outputTokens: usage?.outputTokens ?? null,
  });
  if (status === "complete" && p.target?.complete) await supersedeMessage(p.target.id, p.conversationId);
  p.clock.end("verification");

  if (providerError) {
    yield { type: "error", code: providerError.code, retryable: providerError.retryable };
    return;
  }
  if (result.status === "refused") {
    yield { type: "error", code: "budget_exceeded", retryable: false };
    return;
  }
  if (aborted) return;
  if (status === "complete" && result.model) p.onAnswered(result.model);
  // Memory update: learning queued now (the next model, in any conversation, waits for it), run after the stream.
  // Not when the answer read a person's own app (their mailbox, their agenda): that never feeds shared memory.
  const learningJob = status === "complete" && !p.plugins?.usedPersonal() ? await enqueueLearning(p.supabase, assistant.id) : null;
  if (learningJob) p.onLearningQueued(learningJob);
  p.clock.end("memory");
  const quota = await getMyQuota(p.ctx.active.companyId);
  p.clock.end("usage");
  yield {
    type: "done",
    credits: result.credits,
    quota: quota?.state ?? null,
    sources,
    masked,
    suggestedColleagues: suggested,
    webSources,
    memory: p.memory,
    learningJobId: learningJob,
    ...(pluginSources.length ? { pluginSources } : {}),
    ...(pluginActions.length ? { pluginActions } : {}),
    ...(agentRun ? { agentRun } : {}),
    ...(composed ? { content: shown } : {}),
  };
  // The answer is kept (what was written), and says it stopped at the app's budget.
  if (overBudget) yield { type: "error", code: "budget_exceeded", retryable: false };
}

/**
 * An image turn: ChatGPT's image model makes (or changes) one image, stored as the answer's file.
 * Charged at our team's rate per image; a refused or failed image is not charged.
 */
async function* runImageTurn(p: {
  supabase: UserClient;
  ctx: MemberContext;
  conversationId: string;
  prompt: string;
  sources: { bucket: string; path: string }[];
  userMessage: NonNullable<Extract<ChatStreamEvent, { type: "meta" }>["userMessage"]>;
  locale: "fr" | "en";
  /** The turn's stage clock: execution (the image model), verification (the file stored), usage. */
  clock: StageClock;
}): AsyncGenerator<ChatStreamEvent> {
  const started = Date.now();
  const apiModelId = chatImageModel();
  const model = { id: "chatgpt-image", provider: "openai", apiModelId, label: "Images" } as CatalogModel;
  let assistant: { id: string; seq: number };
  try {
    assistant = await createAssistantMessage({ conversationId: p.conversationId, model, routing: null, contextMeta: { image: true } });
  } catch {
    yield { type: "error", code: "server_error", retryable: true };
    return;
  }
  yield {
    type: "meta",
    conversationId: p.conversationId,
    userMessage: p.userMessage,
    assistantMessage: assistant,
    model: { id: model.id, provider: "openai", label: model.label },
    routing: null,
    replaces: null,
    omittedMessages: 0,
    contextLimited: false,
  };
  yield { type: "imaging" };

  const inputs = (
    await Promise.all(
      p.sources.map(async (source) => {
        const { data } = await p.supabase.storage.from(source.bucket).download(source.path);
        return data ? [new Uint8Array(await data.arrayBuffer())] : [];
      }),
    )
  ).flat();
  // Any failure ends the answer as failed (never left "in progress").
  const result = await generateChatImage({ prompt: p.prompt, images: inputs }).catch(() => ({ ok: false as const, error: { code: "unknown" as const, retryable: true } }));
  p.clock.end("execution");
  const usageBase = {
    companyId: p.ctx.active.companyId,
    userId: p.ctx.user.id,
    feature: "image" as const,
    conversationId: p.conversationId,
    messageId: assistant.id,
    provider: "openai" as const,
    modelId: model.id,
    apiModelId,
    autoRouted: false,
    inputTokens: 0,
    outputTokens: 0,
    cachedInputTokens: 0,
    tokensEstimated: false,
    latencyMs: 0,
  };
  if (!result.ok) {
    await finishAssistantMessage(assistant.id, { content: "", status: "error", errorCode: result.error.code, inputTokens: null, outputTokens: null });
    await recordUsage({ ...usageBase, credits: 0, estimatedCostUsd: 0, status: "error", errorCode: result.error.code, latencyMs: Date.now() - started, stages: p.clock.snapshot() });
    p.clock.end("usage");
    yield { type: "error", code: result.error.code, retryable: result.error.retryable };
    return;
  }

  const file = await saveGeneratedImage({
    conversationId: p.conversationId,
    messageId: assistant.id,
    userId: p.ctx.user.id,
    bytes: result.image.bytes,
    mediaType: result.image.mediaType,
  });
  if (!file) {
    await finishAssistantMessage(assistant.id, { content: "", status: "error", errorCode: "server_error", inputTokens: null, outputTokens: null });
    yield { type: "error", code: "server_error", retryable: true };
    return;
  }
  const caption = result.image.test
    ? p.locale === "fr" ? "[TEST] Image simulée (mode test)." : "[TEST] Simulated image (test mode)."
    : p.locale === "fr" ? "Voici l'image." : "Here is the image.";
  await finishAssistantMessage(assistant.id, { content: caption, status: "complete", errorCode: null, inputTokens: null, outputTokens: null });
  p.clock.end("verification");
  const rate = await imageRate();
  await recordUsage({ ...usageBase, credits: rate.credits, estimatedCostUsd: rate.costUsd, status: "ok", errorCode: null, latencyMs: Date.now() - started, stages: p.clock.snapshot() });
  yield { type: "delta", text: caption };
  const quota = await getMyQuota(p.ctx.active.companyId);
  p.clock.end("usage");
  yield {
    type: "done",
    credits: rate.credits,
    quota: quota?.state ?? null,
    sources: [],
    masked: null,
    suggestedColleagues: [],
    webSources: [],
    memory: null,
    learningJobId: null,
    images: [file],
  };
}

/** A message older than `seq` was masked by Hide (the conversation masker is then needed). */
async function hasMaskedBefore(supabase: UserClient, conversationId: string, seq: number): Promise<boolean> {
  const { data } = await supabase
    .from("messages")
    .select("id")
    .eq("conversation_id", conversationId)
    .is("superseded_at", null)
    .lt("seq", seq)
    .not("masked_content", "is", null)
    .limit(1);
  return Boolean(data?.length);
}

/**
 * Messages older than `seq` the model could have been given (from `fromSeq`: a group's shared history).
 * Counted by an RPC that checks access once: through the table every row pays the row-level checks.
 */
async function countOlder(supabase: UserClient, conversationId: string, seq: number, fromSeq: number): Promise<number> {
  const { data } = await supabase.rpc("conversation_older_messages", { p_conversation: conversationId, p_before: seq, p_from: fromSeq });
  return data ?? 0;
}

/** The placeholders the model was shown in this turn's context, without the examples of our own rules (`shownPlaceholders`). */
function contextPlaceholders(context: ReturnType<typeof buildChatContext>): Set<string> {
  const texts = [context.system, ...context.messages.flatMap((m) => m.content.flatMap((part) => (part.type === "text" ? [part.text] : [])))];
  return placeholdersShownIn(texts, [...PLACEHOLDER_EXAMPLE_RULES, APP_RULES]);
}

/** The model an answer was meant for, when another stood in (failover): shown under the answer. */
type FallbackMeta = { provider: CatalogModel["provider"]; model_id: string; label: string; code: string };

function contextMeta(
  omitted: number,
  limited: boolean,
  suggested: SuggestedColleague[],
  web: WebSource[],
  memory: MemoryTrace | null,
  fallbackFrom: FallbackMeta | null,
  apps: PluginSource[] = [],
  agentRun: AgentRunReport | null = null,
): Json | null {
  const meta: Record<string, Json> = {};
  // An app's run (Mission 23): its level, its calls in codes, its credits and why it stopped (never content).
  if (agentRun) meta.agent_run = agentRun as unknown as Json;
  if (fallbackFrom) meta.fallback_from = fallbackFrom;
  if (memory && (memory.used.length || memory.recent || memory.blocked.length || memory.pending)) meta.memory = memory as unknown as Json;
  if (omitted) meta.omitted_messages = omitted;
  if (limited) meta.context_limited = true;
  if (suggested.length) meta.suggested_colleagues = suggested;
  if (web.length) meta.web_sources = web;
  // What was read from connected apps, as shown to the participants (titles, dates, links, a short excerpt).
  if (apps.length) meta.app_sources = apps as unknown as Json;
  return Object.keys(meta).length ? meta : null;
}

/**
 * Turns stored messages into context messages; images are re-sent only for recent messages. In a
 * group, people's messages start with their (masked) name so the model knows who said what.
 */
async function toHistory(
  supabase: UserClient,
  rows: { seq?: number; author_type: string; author_id?: string | null; content: string; masked_content?: string | null; status: string; attachments?: unknown }[],
  authorLabel: Map<string, string> | null,
): Promise<HistoryMessage[]> {
  const usable = rows.filter(
    (r) => r.author_type === "user" || (r.status === "complete" && r.content) || (r.status === "stopped" && r.content),
  );
  const firstImageIndex = Math.max(usable.length - IMAGE_LOOKBACK_MESSAGES, 0);
  return Promise.all(
    usable.map(async (r, index) => {
      const attachments: HistoryAttachment[] = await Promise.all(
        ((r.attachments ?? []) as AttachmentRow[]).map(async (a) => {
          if (a.kind === "video") return { filename: a.filename, kind: "video" as const, media: (a.media as HistoryAttachment["media"]) ?? null };
          // An image the assistant made: chat models get a note, not the picture (they cannot take images in their own turns).
          if (r.author_type === "assistant") return { filename: a.filename, kind: "document" as const, text: "[An image was created and shown to the person here.]", truncated: false };
          if (a.kind !== "image") {
            // Hide: the masked text when Documents mode masked something in this file.
            return { filename: a.filename, kind: "document" as const, text: a.masked_text ?? (a.extracted_text && neutralizePlaceholders(a.extracted_text)), truncated: a.text_truncated };
          }
          let image: HistoryAttachment["image"] = null;
          if (index >= firstImageIndex) {
            const { data } = await supabase.storage.from("chat-attachments").download(a.storage_path);
            if (data) image = { data: new Uint8Array(await data.arrayBuffer()), mediaType: a.mime_type };
          }
          return { filename: a.filename, kind: "image" as const, image };
        }),
      );
      // Hide: models always receive the masked version of earlier messages.
      const body = r.masked_content ?? r.content;
      const label = authorLabel && r.author_type === "user" && r.author_id ? authorLabel.get(r.author_id) : null;
      return { role: r.author_type === "assistant" ? ("assistant" as const) : ("user" as const), text: label ? `${label}: ${body}` : body, attachments, seq: r.seq };
    }),
  );
}
