"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { memberOrNull } from "@/lib/auth/guards";
import { toErrorCode, type ActionResult } from "@/lib/errors";

/**
 * A person's own to-dos on the home page (Mission 26, table `personal_tasks`): only their owner reads or
 * changes them (the table's policy; no colleague, Admin, Owner or our team). Every write goes through the
 * person's session; the database refuses a 201st open to-do (`limit_reached`).
 */
const id = z.uuid();
const title = z.string().trim().min(1).max(300);
const day = z.iso.date().nullable();

export async function addTaskAction(input: { title: string; dueOn?: string | null }): Promise<ActionResult<{ id: string }>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ title, dueOn: day.optional() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const { data, error } = await (await createClient())
    .from("personal_tasks")
    .insert({ company_id: ctx.active.companyId, title: parsed.data.title, due_on: parsed.data.dueOn ?? null })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: toErrorCode(error) };
  revalidatePath("/");
  return { ok: true, data: { id: data.id } };
}

/** Done, or not done again (until the next visit, a ticked to-do stays in the list, struck through). */
export async function setTaskDoneAction(input: { id: string; done: boolean }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ id, done: z.boolean() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const { data, error } = await (await createClient())
    .from("personal_tasks")
    .update({ done_at: parsed.data.done ? new Date().toISOString() : null })
    .eq("id", parsed.data.id)
    .eq("company_id", ctx.active.companyId)
    .select("id");
  if (error) return { ok: false, error: toErrorCode(error) };
  if (!data?.length) return { ok: false, error: "not_found" };
  revalidatePath("/");
  return { ok: true };
}

export async function deleteTaskAction(input: { id: string }): Promise<ActionResult> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ id }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const { data, error } = await (await createClient()).from("personal_tasks").delete().eq("id", parsed.data.id).eq("company_id", ctx.active.companyId).select("id");
  if (error) return { ok: false, error: toErrorCode(error) };
  if (!data?.length) return { ok: false, error: "not_found" };
  revalidatePath("/");
  return { ok: true };
}
