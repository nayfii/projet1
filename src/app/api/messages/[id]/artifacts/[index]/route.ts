import { getLocale, getTranslations } from "next-intl/server";
import { memberOrNull } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { htmlArtifactDocument } from "@/modules/artifacts/html";
import { artifactsIn, codeExtension, slidesOf } from "@/modules/artifacts/parse";
import { tablesOf } from "@/modules/exports/blocks";
import { fileBlocks } from "@/modules/exports/server/blocks";
import { toCsv, toDocx, toHtml, toPdf, toPptx, toXlsx } from "@/modules/exports/server/render";
import { logEvent } from "@/lib/log";
import { rateLimitedResponse, takeRateLimit } from "@/modules/usage/server/rate-limit";

export const runtime = "nodejs";

const TYPES = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
  csv: "text/csv; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  md: "text/markdown; charset=utf-8",
  code: "text/plain; charset=utf-8",
  html: "text/html; charset=utf-8",
} as const;
type Format = keyof typeof TYPES;

/** Which downloads each kind of artifact offers (PowerPoint for slides and a web page for documents since 16.4). */
const ALLOWED: Record<string, Format[]> = {
  document: ["pdf", "docx", "html", "md"],
  slides: ["pptx", "pdf", "md"],
  sheet: ["xlsx", "csv"],
  code: ["code"],
  html: ["html"],
};

/**
 * Downloads one artifact (the n-th of a message, by the AI or a person's edit) as PDF, Word, Excel,
 * CSV, PowerPoint, Markdown, its code file or an HTML page. RLS decides whether the person may read the message; the
 * file is built on our server from the artifact only. An app's page goes through the one preparation of AI-written
 * documents and keeps the no-network policy inside it (`artifacts/html.ts`); a document's page is built from its
 * blocks, escaped, with a policy that loads and runs nothing (`toHtml`). Always a download, never shown on our site.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/messages/[id]/artifacts/[index]">) {
  const member = await memberOrNull();
  if (!member) return Response.json({ error: "forbidden" }, { status: 403 });
  const { id, index } = await ctx.params;
  const format = new URL(request.url).searchParams.get("format") as Format | null;
  const n = Number(index);
  if (!format || !(format in TYPES) || !/^[0-9a-f-]{36}$/i.test(id) || !Number.isInteger(n) || n < 0 || n > 50) {
    return Response.json({ error: "validation" }, { status: 400 });
  }

  const supabase = await createClient();
  const { data: message } = await supabase.from("messages").select("content").eq("id", id).maybeSingle();
  const artifact = message ? artifactsIn(message.content)[n] : undefined;
  if (!artifact) return Response.json({ error: "not_found" }, { status: 404 });
  if (!ALLOWED[artifact.kind].includes(format)) return Response.json({ error: "validation" }, { status: 400 });

  // Files are built on our server (no AI, no credits): bounded per person like the other requests that make it work.
  const rate = await takeRateLimit("export", { companyId: member.active.companyId, userId: member.user.id }, supabase);
  if (!rate.ok) return rateLimitedResponse(rate.retryAfter);

  const [t, locale] = await Promise.all([getTranslations("exports"), getLocale()]);
  const base = (artifact.title.normalize("NFD").replace(/\p{M}+/gu, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "document").toLowerCase();
  const title = artifact.title || base;
  // Read as Markdown only for the files built from it (an app's page or a code file is sent as written).
  const asWritten = format === "md" || format === "code" || format === "pptx" || (format === "html" && artifact.kind === "html");
  const blocks = asWritten ? [] : fileBlocks(artifact.body);
  let body: Buffer | string;
  let extension: string = format;
  try {
    if (format === "docx") body = await toDocx(artifact.title, blocks);
    else if (format === "pdf") body = await toPdf(artifact.title, blocks, { slides: artifact.kind === "slides" });
    else if (format === "pptx") body = await toPptx(title, slidesOf(artifact.body).map((slide) => fileBlocks(slide)));
    else if (format === "md") body = `${artifact.body}\n`;
    else if (format === "code") {
      body = `${artifact.body}\n`;
      extension = codeExtension(artifact.lang);
    } else if (format === "html" && artifact.kind === "html") {
      const page = htmlArtifactDocument(artifact.body, { download: true });
      if (page === null) return Response.json({ error: "too_large" }, { status: 413 });
      body = page;
    } else if (format === "html") body = toHtml(title, blocks, locale === "fr" ? "fr" : "en");
    else {
      if (tablesOf(blocks).length === 0) return Response.json({ error: "no_table" }, { status: 404 });
      body = format === "csv" ? toCsv(blocks, locale === "fr" ? ";" : ",") : await toXlsx(blocks, (i) => t("sheet", { number: i + 1 }));
    }
  } catch {
    // A file that cannot be made says so (the panel shows "not downloaded"); the artifact itself is untouched.
    logEvent("warn", "export.failed", { format, kind: artifact.kind });
    return Response.json({ error: "export_failed" }, { status: 500 });
  }
  return new Response(new Uint8Array(typeof body === "string" ? Buffer.from(body, "utf8") : body), {
    headers: {
      "Content-Type": TYPES[format],
      "Content-Disposition": `attachment; filename="${base}.${extension}"`,
      "Cache-Control": "no-store",
    },
  });
}
