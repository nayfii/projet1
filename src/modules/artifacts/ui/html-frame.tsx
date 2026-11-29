"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

/**
 * An HTML artifact (an app, a site, a dashboard, a prototype) running in its frame:
 * - `sandbox="allow-scripts"` and nothing else: an opaque origin, so its code reaches neither this page, nor our
 *   site's cookies, storage or session; no pop-up, no navigation of the page, no form, no download, no dialog;
 * - its document comes from our route with its own policy (`/api/messages/[id]/artifacts/[index]/frame`,
 *   `artifactFramePolicy`): nothing can leave it — the shown content carries values Hide restored;
 * - no referrer; the page listens to no message from it.
 * Mounted only while its preview is shown (the panel unmounts it when the person switches to the code or closes).
 */
export function HtmlFrame({ messageId, index, title }: { messageId: string; index: number; title: string }) {
  const t = useTranslations("artifacts");
  const src = `/api/messages/${messageId}/artifacts/${index}/frame`;
  const [loaded, setLoaded] = React.useState<string | null>(null);
  const ready = loaded === src;
  return (
    <div className={cn("relative h-full min-h-80 w-full", !ready && "motion-shimmer bg-muted/40")}>
      <iframe
        key={src}
        src={src}
        title={t("frameTitle", { title })}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(src)}
        data-testid="artifact-frame"
        className={cn("absolute inset-0 block h-full w-full border-0 bg-[var(--frame-canvas)]", ready ? "motion-fade" : "opacity-0")}
      />
    </div>
  );
}
