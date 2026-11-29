import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { isNetworkError, reportConnectionLost } from "./action-client";

/** The file name a download route gives (`Content-Disposition`), or null. */
export function fileNameFrom(disposition: string | null): string | null {
  if (!disposition) return null;
  const encoded = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(disposition)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded.trim().replace(/^"|"$/g, ""));
    } catch {
      // Badly encoded: the plain name below, if any.
    }
  }
  return /filename\s*=\s*"([^"]+)"/.exec(disposition)?.[1] ?? /filename\s*=\s*([^;\s]+)/.exec(disposition)?.[1] ?? null;
}

/**
 * Downloads a file made by one of our routes (exports). A plain `<a download>` would save the
 * route's error as a file ("export.json") and say nothing; here the file is saved only when it was
 * made, and otherwise the person is told why (nothing to export, failed, connection lost).
 */
export function useDownload() {
  const t = useTranslations("exports");
  return React.useCallback(
    async (url: string): Promise<boolean> => {
      let response: Response;
      try {
        response = await fetch(url, { cache: "no-store" });
      } catch (error) {
        if (isNetworkError(error)) reportConnectionLost({ description: t("notDownloaded") });
        else toast.error(t("failed"));
        return false;
      }
      if (!response.ok) {
        const code = ((await response.json().catch(() => null)) as { error?: string } | null)?.error;
        toast.error(code === "no_table" ? t("noTable") : code === "rate_limited" ? t("tooMany") : t("failed"));
        return false;
      }
      const blob = await response.blob();
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href;
      link.download = fileNameFrom(response.headers.get("Content-Disposition")) ?? "download";
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(href), 30_000);
      return true;
    },
    [t],
  );
}
