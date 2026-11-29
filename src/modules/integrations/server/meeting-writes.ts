import "server-only";
import type { MemberContext } from "@/lib/auth/guards";
import type { UserClient } from "@/lib/supabase/server";
import { autoSpans } from "@/modules/hide/mask";
import { createEphemeralMasker, getHideSettings, loadDetectionLists } from "@/modules/hide/server/masker";
import { CAPABILITIES, type CapabilityDescriptor } from "../capabilities";
import type { PluginActionView } from "../chat";
import type { Sensitivity } from "../providers";
import { readChatConnections, toActionView, type ChatConnection } from "./chat-tools";
import { checkInput } from "./inputs";
import { insertPluginAction, logIntegration, type PluginActionRow } from "./store";

/**
 * Writes a person asks for from a meeting's page (Cendr Meeting, Mission 25): today, its follow-up e-mail
 * sent (or saved as a draft) through their own connected mailbox. Exactly the chat's path for a write
 * (docs/INTEGRATIONS.md "In the chat"): the capability's schema checks the input, Hide marks the sensitive
 * values, the write is stored as a proposal (`chat_plugin_actions`, hanging on the meeting) and nothing
 * runs until the person confirms its card (`decidePluginActionAction` → `runCapability`, once).
 *
 * Which capabilities: those whose descriptor lists the use "meeting" (`providers.ts`: the mail writes), on
 * the person's OWN connections only — a company mailbox stays inside the workflows it serves, as in the
 * chat. A CRM plugin's "update the record" capability would join the same way (one descriptor with
 * "meeting"), with no code here. Rate limit and audit: the caller's `plugin` bucket, `integration.proposed`.
 */

/** A write this person may ask for from a meeting: one capability through one of their connections. */
export type MeetingWriteOffer = {
  connectionId: string;
  provider: string;
  app: string;
  capability: string;
  account: string | null;
  sensitivity: Sensitivity | null;
};

const meetingWrites = (): CapabilityDescriptor[] => CAPABILITIES.filter((c) => c.provider !== "cendr" && c.kind === "write" && c.uses.includes("meeting"));

function offersOf(connections: ChatConnection[]): { connection: ChatConnection; capability: CapabilityDescriptor }[] {
  const writes = meetingWrites();
  return connections.flatMap((connection) =>
    // Their own connections only (a company mailbox is never offered outside its workflows).
    connection.scope !== "personal" || !connection.mine
      ? []
      : writes.filter((c) => c.provider === connection.provider && connection.apps.includes(c.app)).map((capability) => ({ connection, capability })),
  );
}

/** What this person may send from a meeting, through which account (none: no usable mailbox). */
export async function meetingWriteOffers(supabase: UserClient, ctx: MemberContext): Promise<MeetingWriteOffer[]> {
  return offersOf(await readChatConnections(supabase, ctx)).map(({ connection, capability }) => ({
    connectionId: connection.id,
    provider: connection.provider,
    app: capability.app,
    capability: capability.id,
    account: connection.account,
    sensitivity: capability.sensitivity,
  }));
}

export type MeetingWriteResult = { ok: true; action: PluginActionView } | { ok: false; error: "not_found" | "validation"; fields?: string[] };

/**
 * Stores what the person asked to send as a card on the meeting; nothing leaves before they confirm it.
 * The caller has checked, with the person's session, that they may read the meeting.
 */
export async function proposeMeetingWrite(p: {
  supabase: UserClient;
  ctx: MemberContext;
  meetingId: string;
  connectionId: string;
  capability: string;
  input: Record<string, unknown>;
}): Promise<MeetingWriteResult> {
  const offer = offersOf(await readChatConnections(p.supabase, p.ctx)).find((o) => o.connection.id === p.connectionId && o.capability.id === p.capability);
  if (!offer) return { ok: false, error: "not_found" };
  const checked = checkInput(offer.capability.id, p.input);
  if (!checked.ok) return { ok: false, error: "validation", fields: checked.fields };
  // The card blurs what Hide finds sensitive until clicked (the company's lists and categories).
  const [lists, settings] = await Promise.all([loadDetectionLists(p.supabase, p.ctx), getHideSettings(p.supabase, p.ctx.active.companyId)]);
  const masker = createEphemeralMasker(lists);
  const categories = new Set(settings.autoCategories);
  const spans: PluginActionRow["spans"] = {};
  for (const [field, value] of Object.entries(checked.value)) {
    const text = Array.isArray(value) ? value.map(String).join(", ") : typeof value === "string" ? value : null;
    if (!text) continue;
    const found = autoSpans(masker.detect(text), categories).map((s) => ({ start: s.start, end: s.end, category: s.category }));
    if (found.length) spans[field] = found;
  }
  const row = await insertPluginAction({
    companyId: p.ctx.active.companyId,
    place: { meetingId: p.meetingId },
    requesterId: p.ctx.user.id,
    connectionId: offer.connection.id,
    provider: offer.connection.provider,
    capability: offer.capability.id,
    input: checked.value,
    spans,
  });
  await logIntegration(p.ctx.active.companyId, p.ctx.user.id, "integration.proposed", offer.connection.id, { provider: offer.connection.provider, capability: offer.capability.id, from: "meeting" });
  return { ok: true, action: toActionView(row, offer.connection.account) };
}
