"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { CheckIcon, Columns3Icon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { readCompare, type Comparison } from "../../blocks/compare";
import type { JsonBlock } from "../../blocks/json";
import type { BlockViewProps } from "./lazy-block";

/**
 * A comparison in an answer (docs/CHAT_PARITY.md CP-15, step 15.3): options on criteria as a table (a caption, header
 * cells for the options and the criteria), which becomes one card per option on a phone or a narrow column (container
 * query: the other form is not displayed, so screen readers meet one). The best value of a criterion carries a check
 * (and "best" for screen readers), the recommended option a badge and a light tint. Static: it fades in once. A
 * comparison that does not read (`readCompare`, the full check: the first load only saw JSON with options and
 * criteria) shows as its code.
 */
export default function CompareBlock({ data, children }: BlockViewProps<JsonBlock>) {
  const comparison = React.useMemo(() => readCompare(data.text), [data.text]);
  return comparison ? <CompareView data={comparison} /> : <>{children}</>;
}

function CompareView({ data }: { data: Comparison }) {
  const t = useTranslations("chat.blocks.compare");
  const id = React.useId();
  const title = data.title || t("label");
  const recommended = (i: number) => i === data.recommended;
  const best = <CheckIcon aria-hidden className="size-3.5 shrink-0 text-success" />;
  const bestLabel = <span className="sr-only"> ({t("best")})</span>;
  const badge = (
    <Badge variant="brand" className="font-medium">
      {t("recommended")}
    </Badge>
  );

  return (
    <section aria-labelledby={`${id}-title`} data-testid="compare" className="motion-fade @container my-4 rounded-xl border bg-card p-4 sm:p-5">
      <header className="flex items-start gap-2">
        <Columns3Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <h3 id={`${id}-title`} className="m-0 min-w-0 text-[15px] font-semibold leading-snug">
          {title}
        </h3>
      </header>
      <div className="mt-4 hidden overflow-x-auto rounded-lg border @lg:block">
        <table className="m-0 w-full text-[13px]" data-testid="compare-table">
          <caption className="sr-only">{title}</caption>
          <thead>
            <tr>
              <th scope="col" className="w-1/4">
                <span className="sr-only">{t("criterion")}</span>
              </th>
              {data.options.map((option, i) => (
                <th key={i} scope="col" className={cn("align-bottom", recommended(i) && "bg-brand-soft")}>
                  <span className="flex flex-col items-start gap-1">
                    {recommended(i) ? badge : null}
                    <span className="font-semibold text-foreground">{option}</span>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.criteria.map((criterion, r) => (
              <tr key={r}>
                <th scope="row" className="bg-transparent font-normal text-muted-foreground [tr:last-child_&]:border-b-0">
                  {criterion.label}
                </th>
                {criterion.values.map((value, i) => (
                  <td key={i} className={cn(recommended(i) && "bg-brand-soft", i === criterion.best && "font-medium")}>
                    <span className="inline-flex items-center gap-1.5 break-words">
                      {value || "—"}
                      {i === criterion.best ? (
                        <>
                          {best}
                          {bestLabel}
                        </>
                      ) : null}
                    </span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="mb-0 mt-4 grid list-none gap-3 p-0 @lg:hidden" data-testid="compare-cards">
        {data.options.map((option, i) => (
          <li key={i} className={cn("my-0 rounded-lg border px-3 py-2.5", recommended(i) && "border-foreground/25 bg-brand-soft")}>
            <p className="m-0 flex flex-wrap items-center gap-2 text-[14px] font-semibold">
              {option}
              {recommended(i) ? badge : null}
            </p>
            <dl className="mb-0 mt-2 grid gap-1.5">
              {data.criteria.map((criterion, r) => (
                <div key={r} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 text-[13px]">
                  <dt className="text-muted-foreground">{criterion.label}</dt>
                  <dd className={cn("m-0 flex items-center gap-1.5 break-words", i === criterion.best && "font-medium")}>
                    {criterion.values[i] || "—"}
                    {i === criterion.best ? (
                      <>
                        {best}
                        {bestLabel}
                      </>
                    ) : null}
                  </dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      {data.note ? <p className="m-0 mt-3 text-[13px] leading-relaxed text-muted-foreground">{data.note}</p> : null}
    </section>
  );
}
