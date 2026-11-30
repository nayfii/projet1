"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Spinner } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { setAgentRunRateAction, setResearchRateAction } from "../server/app-actions";
import { useActionTransition } from "@/lib/action-client";

/**
 * Platform admin: a budget in credits for one piece of work, whose calls keep their own rates — one deep research
 * in all (CHAT_PARITY 17.4), or one run of an app that may loop through connected apps when its company set none
 * (`agent_run`, Mission 23). One form for both: only its words and its action differ.
 */
const KINDS = {
  research: { id: "research", save: setResearchRateAction, keys: { title: "researchRateTitle", hint: "researchRateHint", credits: "researchRateCredits", save: "researchRateSave", saved: "researchRateSaved" } },
  agent_run: { id: "agent-run", save: setAgentRunRateAction, keys: { title: "agentRunRateTitle", hint: "agentRunRateHint", credits: "agentRunRateCredits", save: "agentRunRateSave", saved: "agentRunRateSaved" } },
} as const;

export function ResearchRateForm({ credits, kind = "research" }: { credits: number; kind?: keyof typeof KINDS }) {
  const t = useTranslations("platformModels");
  const tErrors = useTranslations("errors");
  const [saving, startSaving] = useActionTransition();
  const { id, save, keys } = KINDS[kind];
  return (
    <section className="space-y-3 rounded-xl border bg-card p-5" aria-labelledby={`${id}-rate`}>
      <div>
        <h2 id={`${id}-rate`} className="text-[15px] font-medium">
          {t(keys.title)}
        </h2>
        <p className="mt-1 text-[13px] text-muted-foreground">{t(keys.hint)}</p>
      </div>
      <form
        className="flex flex-wrap items-end gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          startSaving(async () => {
            const result = await save({ credits: Number(form.get("credits")) });
            if (result.ok) toast.success(t(keys.saved));
            else toast.error(tErrors(result.error));
          });
        }}
      >
        <Field label={t(keys.credits)} htmlFor={`${id}-credits`}>
          <Input id={`${id}-credits`} name="credits" type="number" min={1} step="1" defaultValue={credits} required className="w-40" />
        </Field>
        <Button type="submit" variant="outline" disabled={saving}>
          {saving ? <Spinner /> : null}
          {t(keys.save)}
        </Button>
      </form>
    </section>
  );
}
