"use client";

/**
 * Settings of shared libraries in the browser, applied once when the app's first scripts run.
 * Our Content Security Policy refuses `eval` (src/lib/csp.ts): zod is told not to try compiling its
 * parsers with `new Function` (it parses the same way without), so the policy has nothing to refuse.
 * The server (where no policy applies) keeps zod as it was.
 *
 * Written on the object zod shares between its copies (what `z.config` writes to), whichever loads first: importing
 * zod here sent its 31 KB to every page (tests/unit/browser-config.test.ts checks zod still reads it).
 */
export function configureZod(scope: { __zod_globalConfig?: { jitless?: boolean } }) {
  (scope.__zod_globalConfig ??= {}).jitless = true;
}

if (typeof window !== "undefined") configureZod(globalThis as Parameters<typeof configureZod>[0]);

export function BrowserConfig() {
  return null;
}
