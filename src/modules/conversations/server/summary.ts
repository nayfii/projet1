import "server-only";
import type { MemberContext } from "@/lib/auth/guards";
import type { UserClient } from "@/lib/supabase/server";
import { logEvent } from "@/lib/log";
import { PLACEHOLDER_PATTERN } from "@/modules/hide/categories";
import { neutralizePlaceholders } from "@/modules/hide/mask";
import type { CatalogModel } from "@/modules/providers/catalog";
import { CALL_TIMEOUT_MS, callModel } from "@/modules/providers/server/call-model";
import { getCompanyModels } from "@/modules/providers/server/models";
import type { ProviderId } from "@/modules/providers/types";
import { getMyQuota } from "@/modules/usage/server/quota";
import {
  SUMMARY_INPUT_CHARS,
  SUMMARY_MAX_OUTPUT_TOKENS,
  SUMMARY_SYSTEM,
  summaryRequest,
  summaryWork,
  type ConversationSummary,
} from "../summary";
import { saveConversationSummary, summaryFingerprint } from "./assistant-writer";

/** Characters of one attached document's text given to the summary. */
const SUMMARY_DOCUMENT_CHARS = 1_500;
/** The summary the model writes is kept to this many characters. */
const SUMMARY_KEPT_CHARS = 6_000;

/**
 * Brings a conversation's summary up to the first message the model received in full (`keepFromSeq`), after
 * the answer is streamed (`after()`: it never delays a turn). One light-model call of the provider that
 * answered — the conversation goes to no provider that had not received it already — charged to the person
 * as "summary", only if their credits allow. Reads with the person's session (RLS), over the history every
 * participant shares (`contextFrom`), oldest first, at most `SUMMARY_INPUT_CHARS` characters per call (later
 * turns take the rest). Saved only if nothing it covers changed while it was written (fingerprints taken
 * before and after; the database checks again on save).
 */
export async function refreshConversationSummary(
  supabase: UserClient,
  ctx: MemberContext,
  p: { conversationId: string; contextFrom: number; keepFromSeq: number; current: ConversationSummary | null; provider: ProviderId },
): Promise<"saved" | "skipped" | "failed"> {
  const work = summaryWork(p.current, p.contextFrom, p.keepFromSeq);
  if (!work) return "skipped";
  const companyId = ctx.active.companyId;
  const models = await getCompanyModels(companyId);
  const model = lightModelOf(models.allowed.filter((m) => models.configured.has(m.provider)), p.provider);
  if (!model) return "skipped";

  const before = await summaryFingerprint(p.conversationId, work.fromSeq, work.throughSeq);
  if (before === null) return "failed";
  const { data: rows, error } = await supabase
    .from("messages")
    .select("seq, author_type, content, masked_content, status, attachments:conversation_attachments!conversation_attachments_message_id_conversation_id_fkey(filename, kind, masked_text, extracted_text)")
    .eq("conversation_id", p.conversationId)
    .is("superseded_at", null)
    .gt("seq", work.afterSeq)
    .lte("seq", work.throughSeq)
    .order("seq", { ascending: true })
    .limit(400);
  if (error || !rows?.length) return "failed";

  // Oldest first, until the input bound: what the chat model would have received of each message (masked text).
  const messages: { author: "person" | "assistant"; text: string }[] = [];
  let chars = 0;
  let through = work.afterSeq;
  let count = 0;
  let full = false;
  for (const r of rows) {
    const usable = r.author_type === "user" || ((r.status === "complete" || r.status === "stopped") && r.content);
    through = r.seq;
    if (!usable) continue;
    const files = ((r.attachments ?? []) as { filename: string; kind: string; masked_text: string | null; extracted_text: string | null }[]).map((a) =>
      a.kind === "document"
        ? `[File "${a.filename}": ${(a.masked_text ?? neutralizePlaceholders(a.extracted_text ?? "")).slice(0, SUMMARY_DOCUMENT_CHARS)}]`
        : `[${a.kind === "image" ? "Image" : "Video"} "${a.filename}"]`,
    );
    const text = [r.masked_content ?? r.content, ...files].filter(Boolean).join("\n");
    messages.push({ author: r.author_type === "assistant" ? "assistant" : "person", text });
    count += 1;
    chars += text.length;
    if (chars >= SUMMARY_INPUT_CHARS) {
      full = true;
      break;
    }
  }
  if (messages.length === 0) return "skipped";
  // Everything up to the target was read (replaced answers in between are not messages any more).
  if (!full && rows.length < 400) through = work.throughSeq;
  const covered = await summaryFingerprint(p.conversationId, work.fromSeq, through);
  if (covered === null) return "failed";

  const previous = p.current && p.current.fromSeq === work.fromSeq ? p.current : null;
  const request = summaryRequest(previous?.content ?? null, messages);
  const result = await callModel({
    gate: {
      models,
      choice: model.id,
      route: { text: "", imageCount: 0, attachmentChars: 0, historyTokens: Math.ceil(request.length / 3.5) },
      quota: getMyQuota(companyId).then((q) => q?.state ?? null),
      first: "quota",
    },
    // A summary is never worth another provider: it waits for the next turn.
    fallback: null,
    system: SUMMARY_SYSTEM,
    messages: [{ role: "user", content: [{ type: "text", text: request }] }],
    maxOutputTokens: SUMMARY_MAX_OUTPUT_TOKENS,
    charge: { companyId, userId: ctx.user.id, feature: "summary", conversationId: p.conversationId },
    timeoutMs: CALL_TIMEOUT_MS.task,
  });
  if (result.status !== "ok" || !result.text.trim()) return result.status === "refused" ? "skipped" : "failed";

  // Nothing it covers changed meanwhile (else it would carry an old text): the same fingerprint before and after.
  const after = await summaryFingerprint(p.conversationId, work.fromSeq, work.throughSeq);
  if (after !== before) return "skipped";
  // Only placeholders the model was shown stay; anything else shaped like one is made inert (Hide).
  const shown = new Set([...request.matchAll(PLACEHOLDER_PATTERN)].map((m) => m[0]));
  const content = neutralizePlaceholders(result.text.trim(), shown).slice(0, SUMMARY_KEPT_CHARS);
  const saved = await saveConversationSummary(p.conversationId, {
    fromSeq: work.fromSeq,
    throughSeq: through,
    messageCount: (previous?.messageCount ?? 0) + count,
    content,
    fingerprint: covered,
    modelId: result.model?.id ?? model.id,
  });
  logEvent("info", "chat.summary", { status: saved ? "saved" : "skipped", messages: count, through_seq: through, chars: content.length });
  return saved ? "saved" : "skipped";
}

/** The cheapest light model of `provider` (else its cheapest model): the conversation stays with that provider. */
export function lightModelOf(models: CatalogModel[], provider: ProviderId): CatalogModel | null {
  const own = models.filter((m) => m.provider === provider);
  const cost = (m: CatalogModel) => 4 * m.pricing.inputCreditsPerMtok + m.pricing.outputCreditsPerMtok;
  const sorted = [...own].sort((a, b) => Number(b.tier === "fast") - Number(a.tier === "fast") || cost(a) - cost(b) || a.sortOrder - b.sortOrder);
  return sorted[0] ?? null;
}
