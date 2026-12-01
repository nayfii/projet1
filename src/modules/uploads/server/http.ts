import "server-only";
import { z } from "zod";
import { rateLimitedResponse } from "@/modules/usage/server/rate-limit";
import type { OpenResult } from "./tickets";

/** The two small JSON bodies of a direct upload's routes (`../rules.ts`) and their answers. Never a file. */

const startSchema = z.object({
  /** The file's name as the person chose it: its extension decides the type; the name is shown, never trusted. */
  name: z.string().min(1).max(1000),
  /** Announced size in bytes: checked against the app's limit now, against the stored object at confirmation. */
  size: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
});
const confirmSchema = z.object({ uploadId: z.uuid() });

export const uploadJson = (body: Record<string, unknown>, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function readUploadStart(request: Request): Promise<{ name: string; size: number } | null> {
  const parsed = startSchema.safeParse(await request.json().catch(() => null));
  return parsed.success ? parsed.data : null;
}

export async function readUploadConfirm(request: Request): Promise<{ uploadId: string } | null> {
  const parsed = confirmSchema.safeParse(await request.json().catch(() => null));
  return parsed.success ? parsed.data : null;
}

/** The ticket for the browser, or the refusal: 429 with the seconds to wait, 403 when the storage refused to sign. */
export function ticketResponse(opened: OpenResult): Response {
  if (opened.ok) return uploadJson(opened.ticket);
  if (opened.error === "rate_limited") return rateLimitedResponse(opened.retryAfter);
  return uploadJson({ error: opened.error }, opened.error === "forbidden" ? 403 : 500);
}
