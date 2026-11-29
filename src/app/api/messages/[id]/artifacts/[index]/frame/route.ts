import { memberOrNull } from "@/lib/auth/guards";
import { artifactFramePolicy } from "@/lib/csp";
import { createClient } from "@/lib/supabase/server";
import { htmlArtifactDocument } from "@/modules/artifacts/html";
import { artifactsIn } from "@/modules/artifacts/parse";

export const runtime = "nodejs";

/** Sent with the document: its own policy (left in place by src/proxy.ts) and the frame exception of next.config.ts. */
const FRAME_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "X-Frame-Options": "SAMEORIGIN",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
} as const;

/**
 * The document of an HTML artifact (the n-th artifact of a message: an app, a site, a dashboard, a prototype), for the
 * sandboxed frame of the workspace (`artifacts/ui/html-frame.tsx`). RLS decides whether the person may read the
 * message — a participant, a group newcomer from their starting point —, as for downloads. Its own policy
 * (`artifactFramePolicy`): an opaque origin even when the address is opened on its own, nothing can leave the
 * document, shown only inside our pages. No AI, no cost.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/messages/[id]/artifacts/[index]/frame">) {
  // Frames only. Opened on its own (a new tab), the document could navigate itself to another site with what it
  // shows in the address; inside our page that navigation is refused (the page's `frame-src`). Browsers say what
  // a request is for (`Sec-Fetch-Dest`); one that says nothing is let through.
  const dest = request.headers.get("sec-fetch-dest");
  if (dest && dest !== "iframe") return Response.json({ error: "frame_only" }, { status: 403 });
  const member = await memberOrNull();
  if (!member) return Response.json({ error: "forbidden" }, { status: 403 });
  const { id, index } = await ctx.params;
  const n = Number(index);
  if (!/^[0-9a-f-]{36}$/i.test(id) || !Number.isInteger(n) || n < 0 || n > 50) return Response.json({ error: "validation" }, { status: 400 });

  const supabase = await createClient();
  const { data: message } = await supabase.from("messages").select("content").eq("id", id).maybeSingle();
  const artifact = message ? artifactsIn(message.content)[n] : undefined;
  if (!artifact || artifact.kind !== "html") return Response.json({ error: "not_found" }, { status: 404 });
  const document = htmlArtifactDocument(artifact.body);
  if (document === null) return Response.json({ error: "too_large" }, { status: 413 });
  return new Response(document, { headers: { ...FRAME_HEADERS, "Content-Security-Policy": artifactFramePolicy() } });
}
