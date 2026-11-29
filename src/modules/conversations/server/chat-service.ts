import "server-only";
import { z } from "zod";
import type { MemberContext } from "@/lib/auth/guards";
import { createClient, type UserClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/database.types";
import { resolveLocale } from "@/i18n/request";
import type { CatalogModel } from "@/modules/providers/catalog";
import { getCompanyModels, resolveModel } from "@/modules/providers/server/models";
import { getProvider } from "@/modules/providers/server/registry";
import { estimateTokens } from "@/modules/providers/tokens";
import type { ChatUsage, ProviderError } from "@/modules/providers/types";
import { computeCharge } from "@/modules/usage/credits";
import { getMyQuota } from "@/modules/usage/server/quota";
import { logBlockedRequest, recordUsage, webSearchRate } from "@/modules/usage/server/record";
import { buildChatContext, contextBudget, IMAGE_LOOKBACK_MESSAGES, type HistoryAttachment, type HistoryMessage } from "../context";
import { HISTORY_MAX_CHARS, modelChars, readNewestFirst, type PageQuery } from "../history-window";
import { buildSystemPrompt } from "../system-prompt";
import type { ChatRequestError, ChatStreamEvent, RoutingInfo } from "../stream-events";
import { createAssistantMessage, finishAssistantMessage, isStopRequested, saveGeneratedImage, saveMessageSources, supersedeMessage } from "./assistant-writer";
import { buildMemoryContext, type MemoryTrace } from "@/modules/memory/server/gateway";
import { enqueueLearning, runPendingLearning } from "@/modules/memory/server/learning";
import { citedPositions, toSourceProofs } from "@/modules/memory/citations";
import type { KnowledgePassage } from "@/modules/memory/types";
import { HIDE_MODES, isHideMode, MAX_BLUR_CHARS, PLACEHOLDER_PATTERN, totalCount, type HideMode } from "@/modules/hide/categories";
import { autoSpans, neutralizePlaceholders, type StreamRestorer } from "@/modules/hide/mask";
import { hideConfigured } from "@/modules/hide/server/crypto";
import { createConversationMasker, getHideSettings, loadDetectionLists, type Masker } from "@/modules/hide/server/masker";
import { logMaskingEvent, saveAttachmentMasks, saveMessageMask } from "@/modules/hide/server/store";
import { maskPassages, maskTurn } from "@/modules/hide/server/turn";
import { modelForProvider, parseMention, suggestedColleagues } from "@/modules/collaboration/mentions";
import { conversationScope, myMemorySpaces } from "@/modules/memory/server/retrieval";
import type { SuggestedColleague, WebSource } from "../stream-events";
import { planConfrontation } from "@/modules/confronter/server/plan";
import { runConfrontation } from "@/modules/confronter/server/run";
import { resolveRunAgent } from "@/modules/agents/server/queries";
import { outputFormatInstruction } from "@/modules/agents/definitions";
import { imageIntent, type ImageIntent } from "@/modules/images/intent";
import { generateChatImage } from "@/modules/images/server/generate";
import { chatImageModel } from "@/lib/env";
import { imageRate } from "@/modules/usage/server/record";
import { assistantMention } from "@/modules/agents/named-assistants";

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
  .refine((v) => !v.silent || Boolean(v.message));

export type ChatRequestInput = z.infer<typeof chatRequestSchema>;

type Prepared =
  | { ok: false; error: ChatRequestError; status: number }
  /** `afterwards`: work that runs once the answer is streamed and saved (learning), never delaying it. */
  | { ok: true; run: () => AsyncGenerator<ChatStreamEvent>; afterwards?: () => Promise<void> };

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

const fail = (error: ChatRequestError, status: number): Prepared => ({ ok: false, error, status });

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
 * Everything that can be refused is checked here, before anything is saved or sent to a provider:
 * conversation access (RLS), model rules, quotas. Then `run` streams the answer and records usage.
 */
export async function prepareChatTurn(ctx: MemberContext, input: ChatRequestInput): Promise<Prepared> {
  const supabase = await createClient();
  const companyId = ctx.active.companyId;

  const { data: conversation } = await supabase
    .from("conversations")
    .select("id, company_id, client_id, model_choice, agent_id")
    .eq("id", input.conversationId)
    .maybeSingle();
  if (!conversation || conversation.company_id !== companyId) return fail("not_found", 404);
  // A conversation started from a tool or agent runs with its instructions, models and memory scope,
  // only while this person may still use it (CLAUDE.md §4.6, §4.7).
  let agent = conversation.agent_id ? await resolveRunAgent(supabase, ctx, conversation.agent_id) : null;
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
  const { data: participantRows } = await supabase
    .from("conversation_participants")
    .select("user_id, visible_from_seq")
    .eq("conversation_id", conversation.id);
  const participants = participantRows ?? [];
  const group = participants.length > 1;

  // The most recent history only, bounded in messages and characters (R2: an unranged read returned
  // the 1,000 oldest rows). Confronter on an older question reads the window that ends with it.
  const readWindow = (uptoSeq: number | null) =>
    readNewestFirst(
      ({ before, limit }: PageQuery) => {
        let query = supabase
          .from("messages")
          .select(
            "id, seq, author_type, author_id, content, masked_content, hide_modes, status, superseded_at, attachments:conversation_attachments!conversation_attachments_message_id_conversation_id_fkey(id, filename, kind, mime_type, storage_path, extracted_text, text_truncated, masked_text, media, generated)",
          )
          .eq("conversation_id", conversation.id)
          .is("superseded_at", null);
        if (uptoSeq !== null) query = query.lte("seq", uptoSeq);
        if (before !== null) query = query.lt("seq", before);
        return query.order("seq", { ascending: false }).limit(limit);
      },
      { maxChars: HISTORY_MAX_CHARS, charsOf: modelChars, mustReach: (r) => r.author_type === "user" },
    );
  let latest = await readWindow(null);
  if (input.confront && !latest.rows.some((r) => r.id === input.confront!.messageId)) {
    const { data: asked } = await supabase
      .from("messages")
      .select("seq")
      .eq("id", input.confront.messageId)
      .eq("conversation_id", conversation.id)
      .is("superseded_at", null)
      .maybeSingle();
    if (asked) latest = await readWindow(asked.seq);
  }
  const visible = latest.rows;
  // How many older messages were not read (the model is told): counted while the turn is prepared.
  const unreadCount =
    latest.complete || visible.length === 0
      ? Promise.resolve(0)
      : countOlder(supabase, conversation.id, visible[0].seq, group ? Math.max(...participants.map((p) => p.visible_from_seq)) : 1).catch(() => 0);

  // What is being answered: a new message, or the same question again (Regenerate).
  let base = visible;
  let target: (typeof visible)[number] | null = null;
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
      const { data } = await supabase
        .from("conversation_attachments")
        .select("id, filename, kind, mime_type, storage_path, extracted_text, text_truncated, masked_text, media, generated")
        .eq("conversation_id", conversation.id)
        .eq("uploaded_by", ctx.user.id)
        .is("message_id", null)
        .in("id", ids);
      pending = data ?? [];
      if (pending.length !== ids.length) return fail("attachment_invalid", 400);
      if (agent && !agent.tools.includes("attachments")) return fail("attachment_invalid", 400);
    }
    if (!newText && pending.length === 0) return fail("validation", 400);
  }

  // In a group, the AI answers only when mentioned (@Claude, @ChatGPT, @Gemini, @IA); Regenerate is
  // an explicit request too. Otherwise the message is simply posted for the others. Alone with the AI,
  // naming an assistant ("Coucou @Claude, …") hands that turn to it.
  const mention = input.message ? parseMention(newText) : null;
  const aiRequested = !input.silent && (!group || Boolean(input.regenerate) || Boolean(input.confront) || mention !== null || named !== null);

  // Images: a request for an image (or the "Image" button) goes to ChatGPT's image model. A change
  // ("ajoute un chapeau") applies to the photo attached, else to the conversation's last image.
  let imageTurn: { intent: ImageIntent; sources: { bucket: string; path: string }[] } | null = null;
  if (input.message && aiRequested && !agent) {
    const attached = pending.filter((a) => a.kind === "image");
    const lastImage = attached.length
      ? null
      : ([...visible].reverse().find((r) => r.author_type === "assistant" && ((r.attachments ?? []) as AttachmentRow[]).some((a) => a.kind === "image" && a.generated)) ?? null);
    const lastImageFile = lastImage ? ((lastImage.attachments ?? []) as AttachmentRow[]).find((a) => a.kind === "image" && a.generated) : undefined;
    const intent = imageIntent(newText, { hasImage: attached.length > 0 || Boolean(lastImageFile), forced: input.image });
    if (intent) {
      const { data: features } = await supabase.from("company_ai_settings").select("image_generation_enabled").eq("company_id", companyId).maybeSingle();
      if (features?.image_generation_enabled === false) {
        if (input.image) return fail("images_disabled", 403);
      } else {
        const sources = intent === "edit" ? (attached.length ? attached : lastImageFile ? [lastImageFile] : []) : attached;
        imageTurn = { intent, sources: sources.slice(0, 4).map((a) => ({ bucket: "chat-attachments", path: a.storage_path })) };
      }
    }
  }

  // Model: the mentioned provider, else the explicit choice, else the conversation's. Auto routes with simple rules.
  const models = await getCompanyModels(companyId);
  let choice = input.modelChoice ?? conversation.model_choice;
  if (agent?.allowedModels.length && !agent.allowedModels.includes(choice)) {
    choice = agent.defaultModel && agent.allowedModels.includes(agent.defaultModel) ? agent.defaultModel : agent.allowedModels[0];
  }
  if (mention && mention !== "selected") {
    const mentioned = modelForProvider(mention, models.allowed, models.configured);
    if (!mentioned || (agent?.allowedModels.length && !agent.allowedModels.includes(mentioned.id))) return fail("model_not_allowed", 409);
    choice = mentioned.id;
  }
  const lastUser = [...base].reverse().find((r) => r.author_type === "user");
  const routedText = input.message ? newText : (lastUser?.content ?? "");
  const routedAttachments = (input.message ? pending : (lastUser?.attachments ?? [])) as AttachmentRow[];
  let resolution: Extract<ReturnType<typeof resolveModel>, { ok: true }> | null = null;
  // Confronter: one model per allowed provider; the cost is estimated and checked before any call.
  let confrontation: Extract<Awaited<ReturnType<typeof planConfrontation>>, { ok: true }> | null = null;
  if (input.confront) {
    const historyChars = base.reduce(
      (n, r) => n + r.content.length + ((r.attachments ?? []) as AttachmentRow[]).reduce((m, a) => m + (a.extracted_text?.length ?? 0), 0),
      0,
    );
    const plan = await planConfrontation(companyId, historyChars);
    if (!plan.ok) {
      if (plan.reason === "not_enough_models") return fail("confront_unavailable", 409);
      await logBlockedRequest(companyId, ctx.user.id, plan.reason);
      return fail(plan.reason === "quota_user" ? "quota_exceeded_user" : "quota_exceeded_company", 402);
    }
    if (!plan.enough) return fail("confront_too_expensive", 402);
    confrontation = plan;
  } else if (imageTurn) {
    // No chat model for an image: only the quota is checked before the image model is called.
    const quota = await getMyQuota(companyId);
    if (!quota) return fail("server_error", 500);
    if (quota.state.state === "blocked") {
      const reason = quota.state.scope === "user" ? "quota_user" : "quota_company";
      await logBlockedRequest(companyId, ctx.user.id, reason);
      return fail(reason === "quota_user" ? "quota_exceeded_user" : "quota_exceeded_company", 402);
    }
  } else if (aiRequested) {
    const resolved = resolveModel(choice, models, {
      text: routedText,
      imageCount: routedAttachments.filter((a) => a.kind === "image").length,
      attachmentChars: routedAttachments.reduce((n, a) => n + (a.extracted_text?.length ?? 0), 0),
      historyTokens: base.reduce((n, r) => n + estimateTokens(r.content), 0),
    });
    if (!resolved.ok) {
      if (resolved.error === "model_not_allowed" || resolved.error === "auto_disabled") {
        await logBlockedRequest(companyId, ctx.user.id, resolved.error);
      }
      return fail(resolved.error, resolved.error === "missing_key" || resolved.error === "no_model_available" ? 503 : 409);
    }
    resolution = resolved;

    // Quotas are checked before any provider call: hard stop at 100 %.
    const quota = await getMyQuota(companyId);
    if (!quota) return fail("server_error", 500);
    if (quota.state.state === "blocked") {
      const reason = quota.state.scope === "user" ? "quota_user" : "quota_company";
      await logBlockedRequest(companyId, ctx.user.id, reason);
      return fail(reason === "quota_user" ? "quota_exceeded_user" : "quota_exceeded_company", 402);
    }
  }

  if (input.modelChoice && input.modelChoice !== conversation.model_choice) {
    await supabase.from("conversations").update({ model_choice: input.modelChoice }).eq("id", conversation.id);
  }

  const [companyRes, clientRes, locale, hideSettings, aiSettingsRes] = await Promise.all([
    supabase.from("companies").select("name, industry, description").eq("id", companyId).single(),
    conversation.client_id
      ? supabase.from("clients").select("name, sector, description").eq("id", conversation.client_id).maybeSingle()
      : Promise.resolve({ data: null }),
    resolveLocale(),
    getHideSettings(supabase, companyId),
    supabase.from("company_ai_settings").select("web_search_enabled").eq("company_id", companyId).maybeSingle(),
  ]);
  // Web search (news, prices, recent facts): on unless the company switched it off.
  const webSearch = aiSettingsRes.data?.web_search_enabled ?? true;

  // Hide: masking happens here, on our server, before anything is saved or sent. A new message uses
  // the modes chosen above the input (company defaults otherwise); Regenerate reuses the question's.
  const hideModes: HideMode[] = input.message
    ? [...new Set(input.hide?.modes ?? hideSettings.defaultModes)]
    : (lastUser?.hide_modes ?? []).filter(isHideMode);
  const autoCategories = new Set(hideSettings.autoCategories);
  let masker: Masker | null = null;
  // Whatever Hide protected in this conversation stays protected, also when it was said before the window read.
  if (
    hideModes.length > 0 ||
    base.some((r) => r.masked_content !== null) ||
    (!latest.complete && visible.length > 0 && (await hasMaskedBefore(supabase, conversation.id, visible[0].seq)))
  ) {
    if (!hideConfigured()) return fail("hide_unavailable", 503);
    masker = await createConversationMasker(conversation.id, await loadDetectionLists(supabase, ctx));
  }
  // Who Can Help: colleagues with declared expertise who did not opt out (never from private
  // conversations), and the company memory entries they wrote that the person may read (solo
  // conversations only: a group would need every participant's access). In a group, message authors
  // are named too. Names are masked like other names; entry titles like memory passages.
  const [{ data: memberRows }, { data: authorRows }, { data: memoryAuthorship }] = await Promise.all([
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
      ? supabase
          .from("memory_entries")
          .select("author_id, title, space:memory_spaces!inner(kind)")
          .eq("company_id", companyId)
          .eq("space.kind", "company")
          .not("author_id", "is", null)
          .order("updated_at", { ascending: false })
          .limit(200)
      : Promise.resolve({ data: [] }),
  ]);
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
  let userMessage: Extract<ChatStreamEvent, { type: "meta" }>["userMessage"] = null;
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
      // What the model receives is stored by the server only, never by the browser.
      await saveMessageMask(data.id, { maskedContent: turn?.message ?? null, modes: hideModes, counts, spans: turn?.messageSpans.length ? turn.messageSpans : null });
      if (turn?.attachments.length) await saveAttachmentMasks(turn.attachments);
      if (counts) await logMaskingEvent({ companyId, userId: ctx.user.id, conversationId: conversation.id, counts, modes: hideModes });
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
        attachments: pending.map((a) => ({ ...a, masked_text: maskedAttachments.get(a.id) ?? null })),
      },
    ];
  }

  if (imageTurn) {
    const posted = userMessage!;
    // What the image model reads: the message as Hide masked it (placeholders, never real values).
    const prompt = turn?.message ?? newText;
    const job = imageTurn;
    return {
      ok: true,
      run: () => runImageTurn({ supabase, ctx, conversationId: conversation.id, prompt, sources: job.sources, userMessage: posted, locale }),
    };
  }

  if (!aiRequested || (!resolution && !confrontation)) {
    const posted = userMessage!;
    return {
      ok: true,
      run: async function* () {
        yield { type: "posted", userMessage: posted };
      },
    };
  }

  // Group rule: the AI uses only the history every current participant can see…
  const contextFrom = group ? Math.max(...participants.map((p) => p.visible_from_seq)) : 1;
  const sharedBase = base.filter((r) => r.seq >= contextFrom);
  const historyLimited = sharedBase.length < base.length;
  const people = promptFacts.people;
  // Titles of the company memory entries colleagues wrote: masked like memory passages.
  const wroteTitles = colleagues.flatMap((c) => c.wrote);
  const maskWrote = masker !== null && (hideModes.includes("automatic") || hideModes.includes("documents")) && wroteTitles.length > 0;
  const maskedWrote = maskWrote
    ? (await masker!.mask(wroteTitles.map((text) => ({ text, spans: autoSpans(masker!.detect(text), autoCategories) })))).map((r) => r.masked)
    : wroteTitles.map((t) => neutralizePlaceholders(t));
  let wroteCursor = 0;
  const colleaguesForPrompt = colleagues.map((c, i) => {
    const wrote = maskedWrote.slice(wroteCursor, wroteCursor + c.wrote.length);
    wroteCursor += c.wrote.length;
    return { name: people[i] ?? c.name, expertise: c.expertise, wrote };
  });
  const authorLabel = new Map(authors.map((a, i) => [a.id, people[colleagues.length + i] ?? a.name]));
  const history = await toHistory(supabase, sharedBase, group ? authorLabel : null);
  // …and only the memories every participant may read (intersection of their permissions).
  let restrictTo: Set<string> | undefined;
  let memoryLimited = false;
  if (group) {
    const { data: shared } = await supabase.rpc("conversation_shared_spaces", { p_conversation: conversation.id });
    restrictTo = new Set((shared ?? []) as string[]);
    const mine = conversationScope(await myMemorySpaces(supabase, companyId), conversation.client_id);
    memoryLimited = mine.some((space) => !restrictTo!.has(space.spaceId));
  }
  // A tool may use only the company memory, or no memory at all.
  if (agent?.memoryScope === "company") {
    const companySpaces = (await myMemorySpaces(supabase, companyId)).filter((space) => space.kind === "company").map((space) => space.spaceId);
    restrictTo = new Set(companySpaces.filter((id) => !restrictTo || restrictTo.has(id)));
  }
  // Context Gateway: memory filtered by permissions (and provider rules) before any model sees it.
  // The search by meaning uses the masked question: the embeddings provider gets no more than the chat model.
  const embeddingQuery = input.message ? (turn?.message ?? newText) : (lastUser?.masked_content ?? routedText);
  const providers = confrontation
    ? [...new Set([...confrontation.models.map((m) => m.provider), confrontation.judge.provider])]
    : [resolution!.model.provider];
  const memory =
    agent?.memoryScope === "none"
      ? null
      : await buildMemoryContext(supabase, ctx, {
          conversationId: conversation.id,
          clientId: conversation.client_id,
          query: routedText,
          embeddingQuery,
          restrictTo,
          providers,
          ownRecent: !group && agent?.memoryScope !== "company",
        });
  const knowledge = memory?.passages ?? [];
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
  // Personal memory: this person's own notes, only when they are alone with the AI; masked like memory.
  const personalNotes = group
    ? []
    : ((await supabase.from("personal_memory").select("content").eq("company_id", companyId).eq("user_id", ctx.user.id).order("created_at").limit(50)).data ?? []).map((n) =>
        neutralizePlaceholders(n.content),
      );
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
  const system = buildSystemPrompt({
    personal: promptPersonal,
    recent: promptRecent,
    company: { name: companyRes.data?.name ?? ctx.active.companyName, industry: companyRes.data?.industry, description: promptFacts.companyDescription },
    client: promptFacts.client,
    user: { name: promptFacts.userName },
    locale,
    today: new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date()),
    knowledge: promptKnowledge,
    protectedValues: masker !== null,
    colleagues: colleaguesForPrompt,
    group,
    webSearch,
    tool: agent ? { name: agent.name, instructions: promptFacts.toolInstructions ?? agent.instructions, format: outputFormatInstruction(agent.outputFormat) } : null,
  });
  // Older messages than the window read are left out like those the budget drops, and counted the same way.
  const context = buildChatContext({ system, history, budgetTokens: contextBudget(models.allowed), omittedBefore: await unreadCount });
  // In a group, only values the model was shown are put back: a placeholder it invents can never
  // reveal a value from history that some participants cannot see.
  const shownPlaceholders = group ? contextPlaceholders(context) : undefined;

  if (confrontation) {
    const question = lastUser!;
    // The question must be part of what everyone here can see (a group may have joined later).
    if (question.seq < contextFrom) return fail("confront_unavailable", 409);
    return {
      ok: true,
      run: () =>
        runConfrontation({
          ctx,
          conversationId: conversation.id,
          question: { id: question.id, text: question.masked_content ?? question.content, excerpt: question.content.slice(0, 200) },
          models: confrontation.models,
          judge: confrontation.judge,
          context,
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

  const { model, routing } = resolution!;
  const routingInfo: RoutingInfo | null = routing ? { mode: "auto", task: routing.task, basis: routing.basis } : null;
  // Learning queued at the end of the answer, run once it is streamed (same session, same rights).
  let learningJob: string | null = null;

  return {
    ok: true,
    afterwards: async () => {
      try {
        await runPendingLearning(supabase, ctx, learningJob);
      } catch {
        // Learning never breaks a turn; the job is retried on a later turn.
      }
    },
    run: () =>
      runTurn({
        memory: memory?.trace ?? null,
        onLearningQueued: (jobId) => {
          learningJob = jobId;
        },
        supabase,
        ctx,
        conversationId: conversation.id,
        model,
        routing: routingInfo,
        context,
        knowledge,
        userMessage,
        target: target ? { id: target.id, complete: target.status === "complete" } : null,
        restorer: masker?.restorer(shownPlaceholders) ?? null,
        shownPlaceholders,
        contextLimited: group && (historyLimited || memoryLimited),
        colleagues: colleagues.map((c) => ({ userId: c.userId, name: c.name })),
        webSearch,
      }),
  };
}

async function* runTurn(p: {
  /** Context Gateway trace: exactly what memory the model received (ids only). */
  memory: MemoryTrace | null;
  onLearningQueued: (jobId: string) => void;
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
}): AsyncGenerator<ChatStreamEvent> {
  const started = Date.now();
  // A failed or stopped answer is replaced right away; a good one only once the new one succeeds.
  if (p.target && !p.target.complete) await supersedeMessage(p.target.id, p.conversationId);

  let assistant: { id: string; seq: number };
  try {
    assistant = await createAssistantMessage({
      conversationId: p.conversationId,
      model: p.model,
      routing: p.routing as Json | null,
      contextMeta: contextMeta(p.context.omittedMessages, p.contextLimited, [], [], p.memory),
    });
  } catch {
    yield { type: "error", code: "server_error", retryable: true };
    return;
  }

  yield {
    type: "meta",
    conversationId: p.conversationId,
    userMessage: p.userMessage,
    assistantMessage: assistant,
    model: { id: p.model.id, provider: p.model.provider, label: p.model.label },
    routing: p.routing,
    replaces: p.target?.id ?? null,
    omittedMessages: p.context.omittedMessages,
    contextLimited: p.contextLimited,
  };

  // `text` is what the model wrote (with placeholders); `shown` has the real values restored.
  let text = "";
  let shown = "";
  let usage: ChatUsage | null = null;
  let providerError: ProviderError | null = null;
  let searches = 0;
  const webSources: WebSource[] = [];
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
  const provider = getProvider(p.model.provider);
  try {
    for await (const event of provider.stream(
      {
        apiModelId: p.model.apiModelId,
        system: p.context.system,
        messages: p.context.messages,
        maxOutputTokens: Math.min(p.model.maxOutputTokens, 16_000),
        webSearch: p.webSearch,
      },
      stop.signal,
    )) {
      if (event.type === "text") {
        text += event.delta;
        const out = p.restorer ? p.restorer.push(event.delta) : event.delta;
        if (out) {
          shown += out;
          yield { type: "delta", text: out };
        }
      } else if (event.type === "usage") {
        usage = event.usage;
      } else if (event.type === "web_search") {
        searches += 1;
        if (searches === 1) yield { type: "searching" };
      } else if (event.type === "web_source") {
        if (/^https?:\/\//i.test(event.url) && webSources.length < 8 && !webSources.some((w) => w.url === event.url)) {
          webSources.push({ url: event.url.slice(0, 2000), title: event.title?.slice(0, 300) ?? null });
        }
      } else if (event.type === "error") {
        providerError = event.error;
      }
    }
  } finally {
    clearInterval(watcher);
  }
  const rest = p.restorer?.flush();
  if (rest) {
    shown += rest;
    yield { type: "delta", text: rest };
  }
  // In a group, placeholders the model was not shown are stored inert too, so a later turn cannot revive them.
  const modelText = p.shownPlaceholders ? neutralizePlaceholders(text, p.shownPlaceholders) : text;
  const masked = p.restorer && shown !== modelText ? modelText : null;
  const suggested = suggestedColleagues(shown, p.colleagues).map((c) => ({ userId: c.userId, name: c.name }));

  const aborted = stop.signal.aborted && !providerError;
  const status = providerError ? "error" : aborted ? "stopped" : "complete";
  // Real provider counts whenever they exist. Otherwise (stopped, or failed mid-answer) estimate
  // from the text, so stopping an answer is never a way around the quota.
  const tokensEstimated = !usage && (aborted || text.length > 0);
  const counted: ChatUsage = usage ?? (tokensEstimated
    ? { inputTokens: p.context.estimatedTokens, outputTokens: estimateTokens(text), cachedInputTokens: 0 }
    : { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 });
  const tokenCharge = computeCharge(p.model.pricing, counted);
  // Each web search the provider ran is charged at our team's rate, on top of the tokens.
  const searchRate = searches > 0 ? await webSearchRate() : { credits: 0, costUsd: 0 };
  const charge = {
    credits: tokenCharge.credits + searches * searchRate.credits,
    estimatedCostUsd: tokenCharge.estimatedCostUsd + searches * searchRate.costUsd,
  };

  // Source Proof: the passages the answer actually cited. Saved first: other participants reload the
  // answer when it is marked finished (real time), and must find its sources by then.
  const sources = toSourceProofs(p.knowledge, citedPositions(text, p.knowledge.length));
  if (sources.length > 0) await saveMessageSources(assistant.id, p.conversationId, sources);
  await finishAssistantMessage(assistant.id, {
    content: shown,
    maskedContent: masked,
    contextMeta: contextMeta(p.context.omittedMessages, p.contextLimited, suggested, webSources, p.memory),
    status,
    errorCode: providerError?.code ?? null,
    inputTokens: usage?.inputTokens ?? null,
    outputTokens: usage?.outputTokens ?? null,
  });
  await recordUsage({
    companyId: p.ctx.active.companyId,
    userId: p.ctx.user.id,
    feature: "chat",
    conversationId: p.conversationId,
    messageId: assistant.id,
    provider: p.model.provider,
    modelId: p.model.id,
    apiModelId: p.model.apiModelId,
    autoRouted: Boolean(p.routing),
    inputTokens: counted.inputTokens,
    outputTokens: counted.outputTokens,
    cachedInputTokens: counted.cachedInputTokens,
    tokensEstimated,
    credits: charge.credits,
    estimatedCostUsd: charge.estimatedCostUsd,
    status: providerError ? "error" : aborted ? "aborted" : "ok",
    errorCode: providerError?.code ?? null,
    latencyMs: Date.now() - started,
    webSearches: searches,
  });
  if (status === "complete" && p.target?.complete) await supersedeMessage(p.target.id, p.conversationId);

  if (providerError) {
    yield { type: "error", code: providerError.code, retryable: providerError.retryable };
    return;
  }
  if (aborted) return;
  // Learning: queued now (the next model, in any conversation, waits for it), run after the stream.
  const learningJob = status === "complete" ? await enqueueLearning(p.supabase, assistant.id) : null;
  if (learningJob) p.onLearningQueued(learningJob);
  const quota = await getMyQuota(p.ctx.active.companyId);
  yield {
    type: "done",
    credits: charge.credits,
    quota: quota?.state ?? null,
    sources,
    masked,
    suggestedColleagues: suggested,
    webSources,
    memory: p.memory,
    learningJobId: learningJob,
  };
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
    await recordUsage({ ...usageBase, credits: 0, estimatedCostUsd: 0, status: "error", errorCode: result.error.code, latencyMs: Date.now() - started });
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
  const rate = await imageRate();
  await recordUsage({ ...usageBase, credits: rate.credits, estimatedCostUsd: rate.costUsd, status: "ok", errorCode: null, latencyMs: Date.now() - started });
  yield { type: "delta", text: caption };
  const quota = await getMyQuota(p.ctx.active.companyId);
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

function contextPlaceholders(context: ReturnType<typeof buildChatContext>): Set<string> {
  const texts = [context.system, ...context.messages.flatMap((m) => m.content.flatMap((part) => (part.type === "text" ? [part.text] : [])))];
  return new Set(texts.flatMap((text) => [...text.matchAll(PLACEHOLDER_PATTERN)].map((m) => m[0])));
}

function contextMeta(omitted: number, limited: boolean, suggested: SuggestedColleague[], web: WebSource[], memory: MemoryTrace | null): Json | null {
  const meta: Record<string, Json> = {};
  if (memory && (memory.used.length || memory.recent || memory.blocked.length || memory.pending)) meta.memory = memory as unknown as Json;
  if (omitted) meta.omitted_messages = omitted;
  if (limited) meta.context_limited = true;
  if (suggested.length) meta.suggested_colleagues = suggested;
  if (web.length) meta.web_sources = web;
  return Object.keys(meta).length ? meta : null;
}

/**
 * Turns stored messages into context messages; images are re-sent only for recent messages. In a
 * group, people's messages start with their (masked) name so the model knows who said what.
 */
async function toHistory(
  supabase: UserClient,
  rows: { author_type: string; author_id?: string | null; content: string; masked_content?: string | null; status: string; attachments?: unknown }[],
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
      return { role: r.author_type === "assistant" ? ("assistant" as const) : ("user" as const), text: label ? `${label}: ${body}` : body, attachments };
    }),
  );
}
