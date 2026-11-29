import { getAppContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { EXPORT_LINK_SECONDS } from "@/modules/lifecycle/rules";
import { toExportView } from "@/modules/lifecycle/export-view";

/**
 * Downloads one part of the person's own export (`?part=N`): RLS shows the row to the person who asked only,
 * the storage rule lets only them sign its file while it is ready, and the signed link lives 60 seconds.
 * Nobody else — a colleague, the company's Owner, our team — can open it.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/exports/[id]/download">) {
  const app = await getAppContext();
  if (!app || app.twoStep) return Response.json({ error: "forbidden" }, { status: 403 });
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return Response.json({ error: "not_found" }, { status: 404 });
  const part = Math.max(1, Math.floor(Number(new URL(request.url).searchParams.get("part") ?? "1")) || 1);
  const supabase = await createClient();
  const { data } = await supabase.from("data_exports").select("id, kind, status, created_at, expires_at, files, error_code").eq("id", id).eq("user_id", app.user.id).maybeSingle();
  const view = data ? toExportView(data) : null;
  const file = (Array.isArray(data?.files) ? (data.files as { path?: unknown }[]) : [])[part - 1];
  if (!view || view.status !== "ready" || typeof file?.path !== "string") return Response.json({ error: "not_found" }, { status: 404 });
  const name = `cendr-export-${view.kind}-${view.createdAt.slice(0, 10)}${view.parts.length > 1 ? `-part-${part}` : ""}.zip`;
  const { data: signed } = await supabase.storage.from("data-exports").createSignedUrl(file.path, EXPORT_LINK_SECONDS, { download: name });
  if (!signed?.signedUrl) return Response.json({ error: "not_found" }, { status: 404 });
  return new Response(null, { status: 303, headers: { Location: signed.signedUrl, "Cache-Control": "no-store" } });
}
