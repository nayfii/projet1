"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { CheckIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cancelClientAccessAction, decideConflictAction } from "../server/consciousness-actions";
import { runAction } from "@/lib/action-client";

type Conflict = { title: string; content: string; sameSubject: boolean };

/**
 * A learned fact that contradicts a current one (Consciousness 2.0): both are shown, and the person
 * decides — the new one replaces the old (kept as history), both stay (two different subjects), or the
 * current one stays. Nothing was overwritten before this choice.
 */
export function ConflictChoice({ suggestionId, conflict, onDecided }: { suggestionId: string; conflict: Conflict; onDecided: () => void }) {
  const t = useTranslations("consciousness");
  const tErrors = useTranslations("errors");
  const decide = async (choice: "replace" | "both" | "keep") => {
    const result = await runAction(() => decideConflictAction({ suggestionId, choice }));
    if (!result) return;
    if (!result.ok) return void toast.error(tErrors(result.error));
    toast.success(t(`conflictDone.${choice}`));
    onDecided();
  };
  return (
    <div className="space-y-2" data-testid="conflict-choice">
      <p className="rounded-lg border bg-card px-3 py-2 text-xs text-muted-foreground">
        {t("conflictWith")} <span className="text-foreground">{conflict.content}</span>
      </p>
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" onClick={() => void decide("replace")}>
          <CheckIcon className="size-3.5" />
          {t("conflictReplace")}
        </Button>
        {!conflict.sameSubject ? (
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => void decide("both")}>
            {t("conflictBoth")}
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => void decide("keep")}>
          {t("conflictKeep")}
        </Button>
      </div>
    </div>
  );
}

type Request = {
  id: string;
  reason: string | null;
  duration_days: number | null;
  status: string;
  created_at: string;
  expires_at: string | null;
  client: { name: string } | null;
  requester: { full_name: string | null; email: string } | null;
};

/** The person's own requests and their outcome. */
export function MyAccessRequests({ requests }: { requests: Request[] }) {
  const t = useTranslations("consciousness.access");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  if (requests.length === 0) return null;
  return (
    <ul className="space-y-1.5">
      {requests.map((r) => (
        <li key={r.id} className="flex items-center gap-2 text-[13px]">
          <span className="min-w-0 flex-1 truncate">{r.client?.name ?? t("restrictedClient")}</span>
          <span className="text-xs text-muted-foreground">{t(`status.${r.status as "pending"}`)}</span>
          {r.status === "pending" ? (
            <Button
              size="sm"
              variant="ghost"
              className="h-6 px-1.5 text-xs"
              onClick={async () => {
                const result = await runAction(() => cancelClientAccessAction({ requestId: r.id }));
                if (!result) return;
                if (!result.ok) return void toast.error(tErrors(result.error));
                router.refresh();
              }}
            >
              {t("cancel")}
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
