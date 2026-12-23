"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { memberOrNull } from "@/lib/auth/guards";
import { toErrorCode, type ActionResult } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { takeRateLimit } from "@/modules/usage/server/rate-limit";
import { MAX_HISTORY_TURNS, MAX_MESSAGE_CHARS, type ConscienceError, type ConscienceExchange, type ConscienceOutcome, type ConscienceTurn } from "../assistant";
import { parseCandidateFacts } from "../learning";
import { converse, fileFact, forgetEntries, KNOWN_FACTS } from "./assistant";
import { careForMemory } from "./care";
import { knownFacts } from "./learning";
import { listMemorySpaces } from "./queries";

/** Conscience, the memory you talk to (docs/CONSCIOUSNESS.md §11). The discussion itself is never stored. */

const exchange = z.object({ message: z.string().max(MAX_MESSAGE_CHARS), reply: z.string().max(MAX_MESSAGE_CHARS).nullable(), read: z.array(z.uuid()).max(2000) });

export async function askConscienceAction(input: { message: string; history: ConscienceExchange[] }): Promise<{ ok: true; turn: ConscienceTurn } | { ok: false; error: ConscienceError }> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ message: z.string().trim().min(1).max(MAX_MESSAGE_CHARS), history: z.array(exchange).max(MAX_HISTORY_TURNS) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  // The same limit as a chat message: it asks a model the same way.
  const limit = await takeRateLimit("chat", { companyId: ctx.active.companyId, userId: ctx.user.id }, supabase);
  if (!limit.ok) return { ok: false, error: "rate_limited" };
  const result = await converse(supabase, ctx, parsed.data);
  if (result.ok && result.turn.outcomes.some((o) => ["filed", "personal", "known", "conflict", "confirm"].includes(o.type))) revalidatePath("/memory");
  // What was just filed may change what the memory says elsewhere: read again afterwards, when enough changed.
  const filed = result.ok ? result.turn.outcomes.find((o) => o.type === "filed") : undefined;
  if (filed?.type === "filed") after(() => careForMemory(supabase, ctx, { spaceId: filed.where.spaceId }));
  return result;
}

/** The person chose where a fact goes ("Où dois-je le ranger ?"): their choice, their rights. */
export async function fileInMemoryAction(input: { spaceId: string; draft: { title: string; content: string; kind: string; key: string } }): Promise<ActionResult<{ outcome: ConscienceOutcome }>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z
    .object({
      spaceId: z.uuid(),
      draft: z.object({ title: z.string().trim().min(1).max(200), content: z.string().trim().min(1).max(2000), kind: z.string().max(20), key: z.string().min(1).max(120) }),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const space = (await listMemorySpaces(ctx)).find((s) => s.spaceId === parsed.data.spaceId);
  if (!space || !space.canWrite) return { ok: false, error: "forbidden" };
  const [fact] = parseCandidateFacts(JSON.stringify([{ ...parsed.data.draft, stated_by: "user", about: "client", confidence: 1 }]));
  if (!fact) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const outcome = await fileFact(supabase, ctx, { space, fact, known: await knownFacts(supabase, space.spaceId, { limit: KNOWN_FACTS, keys: [fact.key] }), replaces: null, sure: true });
  revalidatePath("/memory");
  return { ok: true, data: { outcome } };
}

/** "Oublier": what the person confirmed, earlier versions included. RLS refuses what they may not erase. */
export async function forgetEntriesAction(input: { entryIds: string[] }): Promise<ActionResult<{ forgotten: number }>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ entryIds: z.array(z.uuid()).min(1).max(20) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const forgotten = await forgetEntries(await createClient(), parsed.data.entryIds);
  revalidatePath("/memory");
  return forgotten > 0 ? { ok: true, data: { forgotten } } : { ok: false, error: "not_found" };
}

/**
 * Called once the Conscience page is shown: the memory that changed most is read again if one is due, after the reply
 * (docs/CONSCIOUSNESS.md §12). An action rather than the page's own `after`: there, the person's session is gone.
 */
export async function careForMemoriesAction(): Promise<void> {
  const ctx = await memberOrNull();
  if (!ctx) return;
  const supabase = await createClient();
  after(() => careForMemory(supabase, ctx));
}

/** "Annuler" on something Conscience did by itself: the entry is current again, and it will not do it a second time. */
export async function undoCareAction(input: { id: string }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ id: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const { error } = await (await createClient()).rpc("undo_memory_care", { p_id: parsed.data.id });
  if (error) return { ok: false, error: toErrorCode(error) };
  revalidatePath("/memory");
  return { ok: true };
}

/** A question of Conscience answered, or not worth asking: it does not ask it again. */
export async function closeGapAction(input: { spaceId: string; id: string }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ spaceId: z.uuid(), id: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const { error } = await (await createClient()).rpc("close_memory_gap", { p_space: parsed.data.spaceId, p_id: parsed.data.id });
  if (error) return { ok: false, error: toErrorCode(error) };
  revalidatePath("/memory");
  return { ok: true };
}
