"use client";

import * as React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { fold } from "../../compare";

export type MemoryLink = { spaceId: string; name: string; items: number; readOnly: boolean; restricted: boolean };

/** With more memories than this, a field finds one by its name; at most this many times ten are drawn. */
const SEARCH_FROM = 8;
const DRAWN = 80;

/** The memories of one kind, inside their line of "Ce que je sais". */
export function MemoryLinks({ memories, searchLabel }: { memories: MemoryLink[]; searchLabel: string }) {
  const t = useTranslations("consciousness.hub");
  const tMemory = useTranslations("memory");
  const [filter, setFilter] = React.useState("");
  const found = filter.trim() ? memories.filter((m) => fold(m.name).includes(fold(filter.trim()))) : memories;
  return (
    <div className="space-y-1 px-2 pb-2">
      {memories.length > SEARCH_FROM ? <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={searchLabel} aria-label={searchLabel} className="mx-2 mb-1.5 h-9 w-[calc(100%-1rem)] text-[13px]" /> : null}
      <ul>
        {found.slice(0, DRAWN).map((m) => (
          <li key={m.spaceId}>
            <Link href={`/memory/${m.spaceId}`} className="flex items-center gap-3 rounded-lg px-3 py-2 pl-9 text-[14px] transition-colors hover:bg-accent">
              <span className="min-w-0 flex-1 truncate">{m.name}</span>
              {m.restricted ? <Badge variant="outline">{t("restrictedModels")}</Badge> : null}
              {m.readOnly ? <Badge variant="outline">{tMemory("readOnly")}</Badge> : null}
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{t("items", { count: m.items })}</span>
            </Link>
          </li>
        ))}
      </ul>
      {found.length > DRAWN ? <p className="px-3 pl-9 text-xs text-muted-foreground">{t("refine", { count: found.length - DRAWN })}</p> : null}
      {found.length === 0 ? <p className="px-3 py-2 pl-9 text-[13px] text-muted-foreground">{t("noMatch")}</p> : null}
    </div>
  );
}
