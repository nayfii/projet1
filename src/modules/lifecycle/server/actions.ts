"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { memberOrNull } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { toErrorCode, type ActionResult } from "@/lib/errors";
import { logEvent } from "@/lib/log";
import { confirmSecondStep } from "@/modules/identity/server/two-step";
import { rateLimitedResult, takeRateLimit } from "@/modules/usage/server/rate-limit";
import { finishAccountErasure, type QueuedFile } from "./erasure";

/**
 * "Supprimer mon compte", "Supprimer l'entreprise" and its cancellation (Mission 07 part 2, docs/SECURITY.md
 * "Export and deletion"). Each checks, on our server and with the person's own session: who they are, what they
 * retyped (their e-mail, the company's name), a fresh code when they have two-step sign-in on, a per-person
 * rate limit; the database checks the same again (`erase_my_account` works on the caller only and refuses an
 * Owner; the company's functions are the Owner's only). Our platform console has no way in: it is no member.
 */

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const codeSchema = z.string().trim().max(12).optional();

async function secondStep(code: string | undefined): Promise<ActionResult | null> {
  const result = await confirmSecondStep(code);
  if (result === "required") return { ok: false, error: "two_step_required" };
  if (result === "invalid") return { ok: false, error: "two_step_invalid" };
  return null;
}

/** The signed-in person deletes their own account, for good. */
export async function deleteMyAccountAction(input: { email: string; code?: string }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "not_authenticated" };
  const parsed = z.object({ email: z.string().max(254), code: codeSchema }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const limit = await takeRateLimit("data_deletion", { companyId: ctx.active.companyId, userId: ctx.user.id }, supabase);
  if (!limit.ok) return rateLimitedResult(limit.retryAfter);
  if (!sameText(parsed.data.email, ctx.user.email)) return { ok: false, error: "email_mismatch" };
  // The only Owner of a company cannot leave it without anybody to run it (said before the code is asked).
  if (ctx.memberships.some((m) => m.role === "owner")) return { ok: false, error: "sole_owner" };
  const refused = await secondStep(parsed.data.code);
  if (refused) return refused;

  // With the person's session: their own account only, the e-mail checked again, an Owner refused again.
  const { data, error } = await supabase.rpc("erase_my_account", { p_confirm_email: parsed.data.email });
  if (error) return { ok: false, error: toErrorCode(error) };
  const files = ((data as { files?: QueuedFile[] } | null)?.files ?? []).filter((f) => typeof f?.bucket === "string" && typeof f?.name === "string");
  // The final batch (service role, lifecycle/server/erasure.ts): the files that function queued, then the
  // account whose id is this very session's.
  const done = await finishAccountErasure(ctx.user.id, files);
  if (!done) return { ok: false, error: "unknown" };
  await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
  return { ok: true };
}

/** The Owner schedules the company's deletion (its name retyped); reversible until the date returned. */
export async function scheduleCompanyDeletionAction(input: { name: string; code?: string }): Promise<ActionResult<{ dueAt: string }>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "not_authenticated" };
  if (ctx.active.role !== "owner") return { ok: false, error: "owner_only" };
  const parsed = z.object({ name: z.string().max(200), code: codeSchema }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const limit = await takeRateLimit("data_deletion", { companyId: ctx.active.companyId, userId: ctx.user.id }, supabase);
  if (!limit.ok) return rateLimitedResult(limit.retryAfter);
  if (!sameText(parsed.data.name, ctx.active.companyName)) return { ok: false, error: "company_name_mismatch" };
  const refused = await secondStep(parsed.data.code);
  if (refused) return refused;
  const { data, error } = await supabase.rpc("schedule_company_deletion", { p_company: ctx.active.companyId, p_confirm_name: parsed.data.name });
  if (error || !data) return { ok: false, error: toErrorCode(error) };
  logEvent("info", "lifecycle.company_deletion_scheduled", { company: ctx.active.companyId });
  revalidatePath("/", "layout");
  return { ok: true, data: { dueAt: data } };
}

/** The Owner keeps the company after all (until the date). */
export async function cancelCompanyDeletionAction(): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "not_authenticated" };
  if (ctx.active.role !== "owner") return { ok: false, error: "owner_only" };
  const supabase = await createClient();
  const limit = await takeRateLimit("data_deletion", { companyId: ctx.active.companyId, userId: ctx.user.id }, supabase);
  if (!limit.ok) return rateLimitedResult(limit.retryAfter);
  const { error } = await supabase.rpc("cancel_company_deletion", { p_company: ctx.active.companyId });
  if (error) return { ok: false, error: toErrorCode(error) };
  logEvent("info", "lifecycle.company_deletion_cancelled", { company: ctx.active.companyId });
  revalidatePath("/", "layout");
  return { ok: true };
}
