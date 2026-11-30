"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Spinner } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { setResearchRateAction } from "../server/app-actions";
import { useActionTransition } from "@/lib/action-client";

/** Platform admin: the most credits one deep research may use in all (CHAT_PARITY 17.4); its calls keep their own rates. */
export function ResearchRateForm({ credits }: { credits: number }) {
  const t = useTranslations("platformModels");
  const tErrors = useTranslations("errors");
  const [saving, startSaving] = useActionTransition();
  return (
    <section className="space-y-3 rounded-xl border bg-card p-5" aria-labelledby="research-rate">
      <div>
        <h2 id="research-rate" className="text-[15px] font-medium">
          {t("researchRateTitle")}
        </h2>
        <p className="mt-1 text-[13px] text-muted-foreground">{t("researchRateHint")}</p>
      </div>
      <form
        className="flex flex-wrap items-end gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          startSaving(async () => {
            const result = await setResearchRateAction({ credits: Number(form.get("credits")) });
            if (result.ok) toast.success(t("researchRateSaved"));
            else toast.error(tErrors(result.error));
          });
        }}
      >
        <Field label={t("researchRateCredits")} htmlFor="research-credits">
          <Input id="research-credits" name="credits" type="number" min={1} step="1" defaultValue={credits} required className="w-40" />
        </Field>
        <Button type="submit" variant="outline" disabled={saving}>
          {saving ? <Spinner /> : null}
          {t("researchRateSave")}
        </Button>
      </form>
    </section>
  );
}
