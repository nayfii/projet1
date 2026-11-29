"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/form";
import { useActionTransition } from "@/lib/action-client";
import { setDeletionGraceAction } from "../server/app-actions";

/** Our team's setting: days between an Owner asking for the company's deletion and the deletion itself. */
export function DeletionGrace({ days }: { days: number }) {
  const t = useTranslations("platform");
  const tErrors = useTranslations("errors");
  const [value, setValue] = React.useState(String(days));
  const [pending, start] = useActionTransition();
  const parsed = Number(value);
  const valid = Number.isInteger(parsed) && parsed >= 1 && parsed <= 365;

  return (
    <form
      className="flex flex-col gap-3 rounded-xl border px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        start(async () => {
          const result = await setDeletionGraceAction(parsed);
          if (result.ok) toast.success(t("deletionGraceSaved"));
          else toast.error(tErrors(result.error));
        });
      }}
    >
      <label htmlFor="deletion-grace" className="min-w-0">
        <span className="block text-sm font-medium">{t("deletionGrace")}</span>
        <span className="block text-[13px] text-muted-foreground">{t("deletionGraceBody")}</span>
      </label>
      <div className="flex shrink-0 items-center gap-2">
        <Input id="deletion-grace" type="number" min={1} max={365} value={value} onChange={(e) => setValue(e.target.value)} className="w-20" aria-invalid={!valid} />
        <span className="text-[13px] text-muted-foreground">{t("deletionGraceUnit")}</span>
        <Button type="submit" size="sm" variant="outline" disabled={!valid || pending || parsed === days}>
          {pending ? <Spinner /> : null}
          {t("deletionGraceSave")}
        </Button>
      </div>
    </form>
  );
}
