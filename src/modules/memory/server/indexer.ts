import "server-only";
import type { MemberContext } from "@/lib/auth/guards";
import { embeddingsConfig } from "@/lib/env";
import type { UserClient } from "@/lib/supabase/server";
import { toCatalogModel } from "@/modules/providers/catalog";
import { readCatalog } from "@/modules/providers/server/catalog-store";
import { embeddingModelName, embeddingsAvailable, embedTexts, toVectorLiteral } from "@/modules/providers/server/embeddings";
import { computeCharge } from "@/modules/usage/credits";
import { recordUsage } from "@/modules/usage/server/record";
import { MAX_DOCUMENT_CHARS, type AttachmentExtension } from "@/modules/documents/file-types";
import { extractDocument } from "@/modules/documents/server/extract";
import { chunkText } from "../chunking";

/**
 * Builds the search index of memory entries and documents. Runs with the user's session, so RLS
 * guarantees that only memories the user may write are indexed. Embedding calls are logged as usage.
 * One exception: a document whose reading was interrupted is read again by our maintenance (it was
 * accepted at upload with the uploader's rights) and charged to its uploader (`lifecycle/server`).
 */

/** Whom an embedding call is charged to: the person indexing (or, on a recovery, the uploader). */
export type ChargedTo = { user: { id: string }; active: { companyId: string } };

async function chargeEmbedding(ctx: ChargedTo, tokens: number, status: "ok" | "error", errorCode: string | null, started: number) {
  const config = embeddingsConfig();
  const data = (await readCatalog()).find((m) => m.provider === config.provider && m.api_model_id === config.model) ?? null;
  const charge = data ? computeCharge(toCatalogModel(data).pricing, { inputTokens: tokens, outputTokens: 0, cachedInputTokens: 0 }) : { credits: 0, estimatedCostUsd: 0 };
  await recordUsage({
    companyId: ctx.active.companyId,
    userId: ctx.user.id,
    feature: "embedding",
    conversationId: null,
    messageId: null,
    provider: config.provider,
    modelId: data?.id ?? config.model,
    apiModelId: config.model,
    autoRouted: false,
    inputTokens: tokens,
    outputTokens: 0,
    cachedInputTokens: 0,
    tokensEstimated: false,
    credits: charge.credits,
    estimatedCostUsd: charge.estimatedCostUsd,
    status,
    errorCode,
    latencyMs: Date.now() - started,
  });
}

/**
 * Re-indexing by our maintenance (Mission 12): the texts of one company and one charged person, embedded
 * with the configured model and charged like any indexing (one usage row per call, real token counts).
 */
export async function embedCharged(chargedTo: ChargedTo, texts: string[]): Promise<{ ok: true; vectors: string[] } | { ok: false; code: string }> {
  if (!embeddingsAvailable()) return { ok: false, code: "missing_key" };
  if (texts.length === 0) return { ok: true, vectors: [] };
  const started = Date.now();
  // The same text as at indexing (`indexEntry`: title and content; a passage: its content).
  const result = await embedTexts(texts);
  await chargeEmbedding(chargedTo, result.ok ? result.tokens : 0, result.ok ? "ok" : "error", result.ok ? null : result.error.code, started);
  return result.ok ? { ok: true, vectors: result.vectors.map(toVectorLiteral) } : { ok: false, code: result.error.code };
}

/** Embeds the query of a chat turn. Null when embeddings are unavailable (word search still works). */
export async function embedQuery(supabase: UserClient, ctx: MemberContext, text: string): Promise<string | null> {
  const { vector, charged } = await embedQueryCharging(supabase, ctx, text);
  await charged;
  return vector;
}

/**
 * `embedQuery` whose usage row is written while the caller goes on (Mission 08, R6: the search does not
 * wait for the bookkeeping). The caller awaits `charged` before it finishes: the call is always charged.
 */
export async function embedQueryCharging(_supabase: UserClient, ctx: MemberContext, text: string): Promise<{ vector: string | null; charged: Promise<void> }> {
  if (!embeddingsAvailable() || !text.trim()) return { vector: null, charged: Promise.resolve() };
  const started = Date.now();
  const result = await embedTexts([text.slice(0, 8000)]);
  const charged = chargeEmbedding(ctx, result.ok ? result.tokens : 0, result.ok ? "ok" : "error", result.ok ? null : result.error.code, started);
  // Surfaces where it is awaited, never as an unhandled rejection meanwhile.
  charged.catch(() => undefined);
  return { vector: result.ok ? toVectorLiteral(result.vectors[0]) : null, charged };
}

/**
 * A memory kept away from the embeddings provider (`blocked_providers`) is never sent to it, also when an
 * entry or a document is saved: its content is found by its words only (the re-indexing sweep skips it the
 * same way). Unreadable: nothing is sent.
 */
async function embeddingsKeptAway(supabase: UserClient, spaceId: string): Promise<boolean> {
  const { data, error } = await supabase.from("memory_spaces").select("blocked_providers").eq("id", spaceId).maybeSingle();
  if (error || !data) return true;
  return ((data.blocked_providers ?? []) as string[]).includes(embeddingsConfig().provider);
}

/**
 * (Re)indexes one entry after it was created or edited. Returns false if the index could not be built; true
 * also when its memory is kept away from the embeddings provider (found by its words, as its settings say).
 */
export async function indexEntry(supabase: UserClient, ctx: MemberContext, entry: { id: string; title: string; content: string }): Promise<boolean> {
  if (!embeddingsAvailable()) return false;
  const { data: row } = await supabase.from("memory_entries").select("space_id").eq("id", entry.id).maybeSingle();
  if (!row || (await embeddingsKeptAway(supabase, row.space_id))) return Boolean(row);
  const started = Date.now();
  const result = await embedTexts([`${entry.title}\n${entry.content}`]);
  await chargeEmbedding(ctx, result.ok ? result.tokens : 0, result.ok ? "ok" : "error", result.ok ? null : result.error.code, started);
  if (!result.ok) return false;
  const { error } = await supabase
    .from("memory_entries")
    .update({ embedding: toVectorLiteral(result.vectors[0]), embedding_model: embeddingModelName() })
    .eq("id", entry.id);
  return !error;
}

/**
 * Reads a stored document, splits it into passages and indexes them. Documents without embeddings
 * (no key, provider error) stay searchable by exact words and are flagged.
 */
export async function processDocument(
  supabase: UserClient,
  ctx: ChargedTo,
  document: { id: string; spaceId: string },
  bytes: Uint8Array,
  ext: AttachmentExtension,
): Promise<void> {
  const fail = (code: string) => supabase.from("documents").update({ status: "failed", error_code: code }).eq("id", document.id);
  try {
    const extracted = await extractDocument(bytes, ext, MAX_DOCUMENT_CHARS);
    if (!extracted.text) {
      await fail("no_text");
      return;
    }
    const chunks = chunkText(extracted.text, extracted.pages);

    let vectors: number[][] | null = null;
    let embedError: string | null = embeddingsAvailable() ? null : "missing_key";
    if (!embedError && (await embeddingsKeptAway(supabase, document.spaceId))) embedError = "provider_restricted";
    if (!embedError) {
      const started = Date.now();
      const result = await embedTexts(chunks.map((c) => c.content));
      await chargeEmbedding(ctx, result.ok ? result.tokens : 0, result.ok ? "ok" : "error", result.ok ? null : result.error.code, started);
      if (result.ok) vectors = result.vectors;
      else embedError = result.error.code;
    }

    const model = embeddingModelName();
    for (let i = 0; i < chunks.length; i += 100) {
      const rows = chunks.slice(i, i + 100).map((c, j) => ({
        document_id: document.id,
        space_id: document.spaceId,
        chunk_index: c.index,
        content: c.content,
        page: c.page,
        char_start: c.charStart,
        char_end: c.charEnd,
        embedding: vectors ? toVectorLiteral(vectors[i + j]) : null,
        embedding_model: vectors ? model : null,
      }));
      const { error } = await supabase.from("document_chunks").insert(rows);
      if (error) {
        await fail("processing_failed");
        return;
      }
    }
    await supabase
      .from("documents")
      .update({
        status: "ready",
        error_code: vectors ? null : `words_only:${embedError}`,
        extracted_text: extracted.text,
        text_truncated: extracted.truncated,
        page_count: extracted.pageCount,
        chunk_count: chunks.length,
      })
      .eq("id", document.id);
  } catch {
    await fail("processing_failed");
  }
}
