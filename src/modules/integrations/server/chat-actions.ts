"use server";

import { z } from "zod";
import { memberOrNull } from "@/lib/auth/guards";
import type { ActionResult } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { rateLimitedResult, takeRateLimit } from "@/modules/usage/server/rate-limit";
import type { PluginActionView } from "../chat";
import { runCapability } from "./access";
import { toActionView } from "./chat-tools";
import { cancelPluginAction, claimPluginAction, finishPluginAction, logIntegration, type PluginActionRow } from "./store";

/**
 * The person's answer to a write the AI proposed in the chat (docs/INTEGRATIONS.md "In the chat"). Only the
 * person who asked may decide (read with their session: RLS also requires that they may still open the
 * conversation), once (the claim is atomic: two clicks, two tabs, one run), before it expires (24 h).
 * "Confirmer" runs exactly what the card showed through the single door (`runCapability`: their connection,
 * the company's switch, the app granted; the write is logged with ids only); "Annuler" runs nothing.
 */
const COLUMNS = "id, company_id, conversation_id, message_id, requester_id, connection_id, provider, capability, input, spans, status, result, error, expires_at, created_at";

export async function decidePluginActionAction(input: { actionId: string; decision: "confirm" | "cancel" }): Promise<ActionResult<{ action: PluginActionView; changed: boolean }>> {
  const ctx = await memberOrNull();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z.object({ actionId: z.uuid(), decision: z.enum(["confirm", "cancel"]) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const supabase = await createClient();
  const read = async () => {
    const { data } = await supabase.from("chat_plugin_actions").select(`${COLUMNS}, connection:integration_connections(account_label)`).eq("id", parsed.data.actionId).maybeSingle();
    return data as (PluginActionRow & { connection: { account_label: string | null } | null }) | null;
  };
  const row = await read();
  if (!row || row.company_id !== ctx.active.companyId || row.requester_id !== ctx.user.id) return { ok: false, error: "not_found" };
  const account = row.connection?.account_label ?? null;
  const view = (r: PluginActionRow, changed: boolean) => ({ ok: true as const, data: { action: toActionView(r, account), changed } });
  if (row.status !== "pending") return view(row, false);
  if (Date.parse(row.expires_at) <= Date.now()) {
    await finishPluginAction(row.id, { status: "expired" });
    return view({ ...row, status: "expired" }, true);
  }
  const rate = await takeRateLimit("plugin", { companyId: ctx.active.companyId, userId: ctx.user.id }, supabase);
  if (!rate.ok) return rateLimitedResult(rate.retryAfter);

  if (parsed.data.decision === "cancel") {
    const cancelled = await cancelPluginAction(row.id, ctx.user.id);
    if (!cancelled) return view((await read()) ?? row, false);
    await logIntegration(ctx.active.companyId, ctx.user.id, "integration.cancelled", row.connection_id, { provider: row.provider, capability: row.capability });
    return view({ ...row, status: "cancelled" }, true);
  }

  const claimed = await claimPluginAction(row.id, ctx.user.id);
  if (!claimed) return view((await read()) ?? row, false);
  const result = await runCapability(ctx, claimed.connection_id, claimed.capability, claimed.input);
  if (!result.ok) {
    await finishPluginAction(claimed.id, { status: "failed", error: result.error });
    return view({ ...claimed, status: "failed", error: result.error }, true);
  }
  // The provider's receipt only (an id, a link to see it there); never what was sent.
  const data = (result.data ?? {}) as Record<string, unknown>;
  const id = typeof data.id === "string" ? data.id.slice(0, 300) : typeof data.ts === "string" ? data.ts.slice(0, 300) : null;
  const link = typeof data.link === "string" && /^https:\/\//i.test(data.link) ? data.link.slice(0, 2000) : null;
  await finishPluginAction(claimed.id, { status: "done", result: { id, link } });
  return view({ ...claimed, status: "done", result: { id, link } }, true);
}
