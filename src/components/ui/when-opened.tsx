"use client";

import * as React from "react";

/**
 * A window most visits never open: its content (give it as `React.lazy`) is mounted, and its code fetched, the first
 * time `open` is true, then kept, so it closes with its animation and opens again at once.
 */
export function WhenOpened({ open, children }: { open: boolean; children: React.ReactNode }) {
  const [used, setUsed] = React.useState(open);
  if (open && !used) setUsed(true);
  return used || open ? <React.Suspense fallback={null}>{children}</React.Suspense> : null;
}
