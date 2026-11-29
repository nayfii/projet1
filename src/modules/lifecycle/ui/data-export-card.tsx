"use client";

import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { DownloadIcon, PackageIcon, RotateCwIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/form";
import { Swap } from "@/components/motion/swap";
import { isNetworkError, reportConnectionLost } from "@/lib/action-client";
import type { ExportView } from "../export-view";

/** How often the page asks whether a running export is ready (it is built on our server meanwhile). */
const POLL_MS = 2500;

/**
 * "Exporter mes données" / "Exporter les données de l'entreprise" (Mission 07 part 2): asks for a ZIP, says while
 * it is being prepared (the person may leave: it goes on), then offers its download until it expires. Each
 * download makes a link for this person only, valid one minute.
 */
export function DataExportCard({ kind, initial }: { kind: "personal" | "company"; initial: ExportView | null }) {
  const t = useTranslations("dataRights.export");
  const tErrors = useTranslations("errors");
  const format = useFormatter();
  const [latest, setLatest] = React.useState<ExportView | null>(initial);
  const [asking, setAsking] = React.useState(false);
  const running = latest?.status === "running";

  React.useEffect(() => {
    if (!running) return;
    let stopped = false;
    const timer = window.setInterval(async () => {
      try {
        const response = await fetch(`/api/exports?kind=${kind}`, { cache: "no-store" });
        if (!response.ok || stopped) return;
        const body = (await response.json()) as { export: ExportView | null };
        if (!stopped && body.export) setLatest(body.export);
      } catch {
        // Offline for a moment: the next tick asks again.
      }
    }, POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [running, kind]);

  const start = async () => {
    setAsking(true);
    try {
      const response = await fetch("/api/exports", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind }) });
      const body = (await response.json().catch(() => null)) as { id?: string; error?: string; retryAfter?: number } | null;
      if (response.ok && body?.id) {
        setLatest({ id: body.id, kind, status: "running", createdAt: new Date().toISOString(), expiresAt: null, parts: [], error: null });
      } else if (body?.error === "rate_limited") {
        toast.error(t("rateLimited", { minutes: Math.max(1, Math.ceil((body.retryAfter ?? 60) / 60)) }));
      } else {
        toast.error(tErrors((body?.error ?? "unknown") as "unknown"));
      }
    } catch (error) {
      if (isNetworkError(error)) reportConnectionLost();
      else toast.error(tErrors("unknown"));
    } finally {
      setAsking(false);
    }
  };

  // "12 ko" / "3,4 Mo" in the person's language (the browser's own unit names).
  const size = (bytes: number) =>
    bytes < 1024 * 1024
      ? format.number(Math.max(1, Math.ceil(bytes / 1024)), { style: "unit", unit: "kilobyte", unitDisplay: "short" })
      : format.number(bytes / (1024 * 1024), { style: "unit", unit: "megabyte", unitDisplay: "short", maximumFractionDigits: bytes < 10 * 1024 * 1024 ? 1 : 0 });
  const state = latest?.status ?? "none";

  return (
    <div className="space-y-3" data-testid={`export-${kind}`}>
      <div className="space-y-1">
        <h3 className="flex items-center gap-2 text-sm font-medium">
          <PackageIcon className="size-4 text-muted-foreground" />
          {kind === "company" ? t("companyTitle") : t("personalTitle")}
        </h3>
        <p className="text-[13px] text-muted-foreground">{kind === "company" ? t("companyBody") : t("personalBody")}</p>
      </div>
      <Swap id={state} className="block">
        {latest?.status === "running" ? (
          <p role="status" className="flex items-center gap-2 text-[13px] text-muted-foreground">
            <Spinner />
            {t("running")}
          </p>
        ) : latest?.status === "ready" ? (
          <div role="status" className="space-y-2 rounded-xl bg-success-soft px-3 py-2.5 text-[13px]">
            <p className="font-medium text-success">{t("ready")}</p>
            {latest.expiresAt ? <p className="text-muted-foreground">{t("readyUntil", { date: format.dateTime(new Date(latest.expiresAt), { dateStyle: "medium", timeStyle: "short" }) })}</p> : null}
            <div className="flex flex-wrap gap-2 pt-0.5">
              {latest.parts.map((p) => (
                <Button key={p.index} asChild size="sm" variant="outline">
                  {/* A plain link: our route checks the person, then sends a one-minute link made for them. */}
                  <a href={`/api/exports/${latest.id}/download?part=${p.index}`} data-testid="export-download">
                    <DownloadIcon />
                    {latest.parts.length > 1 ? t("downloadPart", { index: p.index, size: size(p.size) }) : t("download", { size: size(p.size) })}
                  </a>
                </Button>
              ))}
            </div>
          </div>
        ) : latest?.status === "failed" ? (
          <p role="alert" className="text-[13px] text-destructive">
            {t("failed")}
          </p>
        ) : latest?.status === "expired" ? (
          <p className="text-[13px] text-muted-foreground">{t("expired")}</p>
        ) : null}
      </Swap>
      {running ? null : (
        <Button size="sm" variant="outline" onClick={start} disabled={asking}>
          {asking ? <Spinner /> : latest ? <RotateCwIcon /> : null}
          {latest ? t("again") : t("start")}
        </Button>
      )}
    </div>
  );
}
