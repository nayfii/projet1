import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Compares a secret someone sent with the one we expect, in constant time (docs/SECURITY.md "Pre-launch review", P4):
 * both are hashed first, so the comparison runs on two buffers of the same length and its duration depends neither on
 * where they differ nor on their lengths. Used for our clock's secret and the workflows' webhook secrets.
 */
export function sameSecret(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

/**
 * Our clock's routes (`/api/cron/*`): only a call with `Authorization: Bearer <CRON_SECRET>` may run them. Refused when
 * no secret is configured (`configured: false`, so the log tells a missing setting from a wrong caller).
 */
export function cronAuthorization(request: Request): { ok: boolean; configured: boolean } {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return { ok: false, configured: false };
  return { ok: sameSecret(request.headers.get("authorization") ?? "", `Bearer ${secret}`), configured: true };
}
