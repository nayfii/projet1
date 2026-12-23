"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { CheckIcon, SparklesIcon, XIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import { Spinner } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import { useActionTransition } from "@/lib/action-client";
import { decideSuggestionAction } from "../server/actions";

/** A proposed entry the person may correct, approve or refuse (a memory's page, and "Proposer pour la mémoire" in the chat). */
export function SuggestionCard({
  suggestion,
  canWrite,
  onDecided,
}: {
  suggestion: { id: string; kind?: "new_entry" | "promotion"; title: string; content: string; proposer?: string | null };
  canWrite: boolean;
  onDecided?: (approved: boolean) => void;
}) {
  const t = useTranslations("memory");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [title, setTitle] = React.useState(suggestion.title);
  const [content, setContent] = React.useState(suggestion.content);
  const [busy, startBusy] = useActionTransition();
  const [done, setDone] = React.useState<null | "approved" | "rejected">(null);

  const decide = (approve: boolean) =>
    startBusy(async () => {
      const result = await decideSuggestionAction({ suggestionId: suggestion.id, approve, title, content });
      if (!result.ok) {
        toast.error(tErrors(result.error));
        return;
      }
      setDone(approve ? "approved" : "rejected");
      toast.success(approve ? t("suggestionApproved") : t("suggestionRejected"));
      onDecided?.(approve);
      router.refresh();
    });

  return (
    <Card className={cn("space-y-3 p-4", done && "opacity-60")}>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Badge variant="brand">
          <SparklesIcon />
          {suggestion.kind === "promotion" ? t("kindPromotion") : t("kindNewEntry")}
        </Badge>
        {suggestion.proposer ? <span>{t("requestedBy", { name: suggestion.proposer })}</span> : null}
      </div>
      {canWrite && !done ? (
        <>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} aria-label={t("entryTitle")} />
          <Textarea value={content} onChange={(e) => setContent(e.target.value)} rows={4} maxLength={20000} aria-label={t("entryContent")} />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => decide(false)}>
              <XIcon />
              {t("reject")}
            </Button>
            <Button size="sm" disabled={busy || !title.trim() || !content.trim()} onClick={() => decide(true)}>
              {busy ? <Spinner /> : <CheckIcon />}
              {t("approve")}
            </Button>
          </div>
        </>
      ) : (
        <div>
          <p className="text-sm font-medium">{title}</p>
          <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{content}</p>
          {done ? <p className="mt-2 text-xs text-muted-foreground">{done === "approved" ? t("suggestionApproved") : t("suggestionRejected")}</p> : null}
        </div>
      )}
    </Card>
  );
}
