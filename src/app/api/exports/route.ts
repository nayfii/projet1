import { after } from "next/server";
import { getLocale } from "next-intl/server";
import { memberOrNull } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { toErrorCode } from "@/lib/errors";
import { rateLimitedResponse, takeRateLimit } from "@/modules/usage/server/rate-limit";
import { buildExport } from "@/modules/lifecycle/server/exports";
import { myLatestExport } from "@/modules/lifecycle/server/queries";

// The export is built after the answer, in this function (its reads use the person's session).
export const maxDuration = 300;

const kindOf = (value: unknown) => (value === "company" ? "company" : value === "personal" ? "personal" : null);

/**
 * "Exporter mes données" / "Exporter les données de l'entreprise" (Mission 07 part 2): a member asks (the
 * company's: its Owner only, checked here and in SQL), one at a time, a few per hour. The ZIP is built in the
 * background with the person's own session; the page asks for its state (GET) until it is ready.
 */
export async function POST(request: Request) {
  const member = await memberOrNull();
  if (!member) return Response.json({ error: "forbidden" }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { kind?: unknown } | null;
  const kind = kindOf(body?.kind);
  if (!kind) return Response.json({ error: "validation" }, { status: 400 });
  if (kind === "company" && member.active.role !== "owner") return Response.json({ error: "owner_only" }, { status: 403 });
  const supabase = await createClient();
  const limit = await takeRateLimit("data_export", { companyId: member.active.companyId, userId: member.user.id }, supabase);
  if (!limit.ok) return rateLimitedResponse(limit.retryAfter);
  const { data: id, error } = await supabase.rpc("request_data_export", { p_company: member.active.companyId, p_kind: kind });
  if (error || !id) {
    const code = toErrorCode(error);
    return Response.json({ error: code }, { status: code === "export_running" ? 409 : code === "owner_only" || code === "forbidden" ? 403 : 500 });
  }
  const locale = (await getLocale()) === "en" ? "en" : "fr";
  after(() => buildExport(supabase, { id, userId: member.user.id, companyId: member.active.companyId, kind, locale }));
  return Response.json({ id }, { status: 202, headers: { "Cache-Control": "no-store" } });
}

/** The person's latest export of a kind (`?kind=personal|company`): its state and parts. */
export async function GET(request: Request) {
  const member = await memberOrNull();
  if (!member) return Response.json({ error: "forbidden" }, { status: 403 });
  const kind = kindOf(new URL(request.url).searchParams.get("kind"));
  if (!kind) return Response.json({ error: "validation" }, { status: 400 });
  const latest = await myLatestExport(member.active.companyId, member.user.id, kind);
  return Response.json({ export: latest }, { headers: { "Cache-Control": "no-store" } });
}
