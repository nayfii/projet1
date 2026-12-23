"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { fold } from "../../compare";
import type { Where } from "../../assistant";
import { memoryLabel } from "../../labels";

const FIRST = 4;
const MATCHES = 8;

/** A memory's name, as said everywhere ("Mémoire de l'entreprise", the client, "Équipe …", "Projet …"). */
export function useWhereLabel() {
  const t = useTranslations("consciousness");
  return (where: Pick<Where, "kind" | "name">) => memoryLabel(where.kind, where.name, t);
}

/** "Où dois-je le ranger ?": the likeliest memories as buttons, any other by typing its name. */
export function WherePicker({ choices, disabled, onPick }: { choices: Where[]; disabled?: boolean; onPick: (where: Where) => void }) {
  const t = useTranslations("consciousness.assistant");
  const label = useWhereLabel();
  const [filter, setFilter] = React.useState<string | null>(null);
  const shown =
    filter === null || !filter.trim()
      ? choices.slice(0, filter === null ? FIRST : MATCHES)
      : choices.filter((c) => fold(label(c)).includes(fold(filter.trim()))).slice(0, MATCHES);
  const chip = "rounded-full border px-3 py-1.5 text-[13px] transition-colors hover:bg-accent disabled:opacity-50";
  return (
    <div className="space-y-2" data-testid="conscience-where">
      {filter !== null ? (
        <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t("whereSearch")} aria-label={t("whereSearch")} className="h-9 max-w-72 text-[13px]" autoFocus />
      ) : null}
      <div className="flex flex-wrap gap-1.5">
        {shown.map((c) => (
          <button key={c.spaceId} type="button" disabled={disabled} onClick={() => onPick(c)} className={chip}>
            {label(c)}
          </button>
        ))}
        {filter === null && choices.length > FIRST ? (
          <button type="button" disabled={disabled} onClick={() => setFilter("")} className={`${chip} text-muted-foreground`}>
            {t("whereOther")}
          </button>
        ) : null}
        {shown.length === 0 ? <p className="text-[13px] text-muted-foreground">{t("whereNone")}</p> : null}
      </div>
    </div>
  );
}
