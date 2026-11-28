import "server-only";

/**
 * Every outbound request to an integration provider goes through `fetchWithTimeout` (docs/ARCHITECTURE.md
 * §A6.2 R8): a provider that does not answer can no longer hold a workflow step, a chat tool or a
 * "Vérifier" open indefinitely. The limit covers the whole response, body included.
 */

/** OAuth token endpoint (code exchange, refresh, revocation, setup check) and the connected account. */
export const TOKEN_TIMEOUT_MS = 10_000;
/** One call to a connected app's API (a search, a file, a message). */
export const APP_TIMEOUT_MS = 20_000;

/** `fetch` that gives up after `ms`; a signal the caller passes is kept. Rejects with a "TimeoutError". */
export function fetchWithTimeout(input: string | URL, init: RequestInit, ms: number): Promise<Response> {
  const timeout = AbortSignal.timeout(ms);
  return fetch(input, { ...init, signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout });
}

/** The provider took too long (our limit), as opposed to refusing. */
export function isTimeout(error: unknown): boolean {
  return error instanceof Error && error.name === "TimeoutError";
}
