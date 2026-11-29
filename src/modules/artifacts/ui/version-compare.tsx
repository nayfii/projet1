"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { whenIdle } from "@/modules/conversations/ui/blocks/idle";
import { compareVersions, type TableChange, type VersionDiff } from "../diff";
import type { ArtifactVersion } from "../parse";

/**
 * Two versions of an artifact side by side in time (docs/CHAT_PARITY.md CP-23, step 16.3): what was added and what was
 * removed, by word, line or cell. Loaded on demand with jsdiff (`../diff.ts`), computed in idle time; the person picks
 * the two versions. Added text is underlined and tinted, removed text struck through (`<ins>` / `<del>` for screen
 * readers), with a count of each.
 */
export default function VersionCompare({ versions, initial }: { versions: ArtifactVersion[]; initial: { from: number; to: number } }) {
  const t = useTranslations("artifacts");
  const [from, setFrom] = React.useState(initial.from);
  const [to, setTo] = React.useState(initial.to);
  const before = versions.find((v) => v.version === from) ?? versions[0];
  const after = versions.find((v) => v.version === to) ?? versions.at(-1)!;
  const key = `${before.messageId}:${before.index}>${after.messageId}:${after.index}`;
  const [result, setResult] = React.useState<{ key: string; diff: VersionDiff } | null>(null);
  const kind = after.kind;
  const [a, b] = [before.body, after.body];
  React.useEffect(() => whenIdle(() => setResult({ key, diff: compareVersions(kind, a, b) })), [key, kind, a, b]);
  const diff = result?.key === key ? result.diff : null;

  const picker = (label: string, value: number, onChange: (v: number) => void) => (
    <label className="flex items-center gap-1.5">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-8 rounded-md border bg-background px-2 text-xs text-foreground">
        {versions.map((v) => (
          <option key={v.version} value={v.version}>
            {t("versionShort", { version: v.version })}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div data-testid="version-compare" className="space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
        {picker(t("compareFrom"), from, setFrom)}
        {picker(t("compareTo"), to, setTo)}
        {diff && (diff.as === "text" || diff.as === "table") ? (
          <span className="ml-auto tabular-nums" role="status">
            {diff.as === "text"
              ? t("compareCounts", { unit: diff.unit, added: diff.added, removed: diff.removed })
              : t("compareRows", { added: diff.added, removed: diff.removed, changed: diff.changed })}
          </span>
        ) : null}
      </div>
      {!diff ? (
        <div aria-busy="true" aria-label={t("comparing")} className="motion-shimmer h-40 rounded-xl bg-muted/40" />
      ) : diff.as === "same" ? (
        <p className="motion-fade py-8 text-center text-sm text-muted-foreground">{t("compareSame")}</p>
      ) : diff.as === "too_large" ? (
        <p className="motion-fade py-8 text-center text-sm text-muted-foreground">{t("compareTooLarge")}</p>
      ) : diff.as === "text" ? (
        <div
          className={cn(
            "motion-fade rounded-xl border bg-card p-4 break-words whitespace-pre-wrap sm:p-6",
            diff.unit === "line" ? "font-mono text-[13px] leading-6" : "text-sm leading-7",
          )}
        >
          {diff.parts.map((part, i) =>
            part.change === "added" ? (
              <ins key={i} className="rounded-sm bg-success-soft text-success underline decoration-success/50 underline-offset-2">
                {part.value}
              </ins>
            ) : part.change === "removed" ? (
              <del key={i} className="rounded-sm bg-destructive-soft text-destructive line-through">
                {part.value}
              </del>
            ) : (
              <span key={i}>{part.value}</span>
            ),
          )}
        </div>
      ) : (
        <div className="motion-fade space-y-6">
          {diff.tables.map((table, i) => (
            <TableDiff key={i} table={table} />
          ))}
        </div>
      )}
    </div>
  );
}

function Cell({ before, after, header = false }: { before: string; after: string; header?: boolean }) {
  const Tag = header ? "th" : "td";
  return (
    <Tag className={cn("border-b px-3 py-1.5 text-left align-top", header && "font-medium")}>
      {before === after ? (
        before
      ) : (
        <>
          {before ? <del className="rounded-sm bg-destructive-soft text-destructive line-through">{before}</del> : null}
          {before && after ? " " : null}
          {after ? <ins className="rounded-sm bg-success-soft text-success no-underline">{after}</ins> : null}
        </>
      )}
    </Tag>
  );
}

function TableDiff({ table }: { table: TableChange }) {
  const t = useTranslations("artifacts");
  return (
    <div className="overflow-auto rounded-lg border">
      <table className="w-full border-collapse text-sm">
        <thead className="bg-muted">
          <tr>
            {table.header.map((c, i) => (
              <Cell key={i} before={c.before} after={c.after} header />
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, r) => (
            <tr
              key={r}
              aria-label={row.change === "same" ? undefined : t(`rowChange.${row.change}`)}
              className={cn(row.change === "added" && "bg-success-soft", row.change === "removed" && "bg-destructive-soft")}
            >
              {row.cells.map((c, i) => (
                <Cell key={i} before={c.before} after={c.after} />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
