"use client";

import { z } from "zod";

/**
 * Settings of shared libraries in the browser, applied once when the app's first scripts run.
 * Our Content Security Policy refuses `eval` (src/lib/csp.ts): zod is told not to try compiling its
 * parsers with `new Function` (it parses the same way without), so the policy has nothing to refuse.
 * The server (where no policy applies) keeps zod as it was.
 */
if (typeof window !== "undefined") z.config({ jitless: true });

export function BrowserConfig() {
  return null;
}
