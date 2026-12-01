/**
 * Upload routes read a request's declared size before its body (docs/SECURITY.md "Pre-launch review", P6): a form is
 * only parsed when it says how long it is and that length fits the route's file limit plus the form's envelope (its
 * boundaries, part headers and small fields). Browsers always declare the length of a form they send; a body without
 * one (sent in chunks) is refused rather than read to its end.
 */
export const MULTIPART_ENVELOPE_BYTES = 64 * 1024;

export type UploadSizeVerdict = "ok" | "length_required" | "too_large";

export function declaredUploadSize(request: Request, maxFileBytes: number): UploadSizeVerdict {
  const raw = request.headers.get("content-length")?.trim();
  if (!raw || !/^\d{1,15}$/.test(raw)) return "length_required";
  return Number(raw) > maxFileBytes + MULTIPART_ENVELOPE_BYTES ? "too_large" : "ok";
}

/**
 * The refusal to answer before reading the body, or null when the body may be read: 411 `length_required` without a
 * declared length, 413 with the route's own code when it is too long. `extra` keeps the route's answer shape.
 */
export function refuseUploadSize(request: Request, maxFileBytes: number, tooLarge: string, extra: Record<string, unknown> = {}): Response | null {
  const verdict = declaredUploadSize(request, maxFileBytes);
  if (verdict === "ok") return null;
  return Response.json(
    { ...extra, error: verdict === "too_large" ? tooLarge : "length_required" },
    { status: verdict === "too_large" ? 413 : 411, headers: { "Cache-Control": "no-store" } },
  );
}
