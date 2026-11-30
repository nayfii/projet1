"use client";

import * as React from "react";
import { useLocale, useTranslations } from "next-intl";
import { CalculatorIcon, RotateCcwIcon, TriangleAlertIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { compileCalculator, runCalculator, type EvalError, type FormulaError, type Outcome } from "../../blocks/arithmetic";
import { readCalculator, type Calculator } from "../../blocks/calculator";
import type { JsonBlock } from "../../blocks/json";
import { readNumber } from "../../blocks/typed-number";
import type { BlockViewProps } from "./lazy-block";

/**
 * A calculator in an answer (docs/CHAT_PARITY.md CP-14, step 15.3): its inputs, then its results computed again as
 * the person types, within the same frame (the formulas are read once by our own parser, `arithmetic.ts`; each
 * computation is a few function calls). A division by zero, an input that is not a number or a formula that does not
 * read shows in its own line, never thrown. Results change at once, without animation: they follow typing
 * (docs/MOTION.md, principle 1), in tabular figures so nothing jumps. A calculator that does not read
 * (`readCalculator`, the full check: the first load only saw JSON with inputs and results) shows as its code.
 */
export default function CalculatorBlock({ data, children }: BlockViewProps<JsonBlock>) {
  const calculator = React.useMemo(() => readCalculator(data.text), [data.text]);
  return calculator ? <CalculatorView data={calculator} /> : <>{children}</>;
}

function CalculatorView({ data }: { data: Calculator }) {
  const t = useTranslations("chat.blocks.calculator");
  const locale = useLocale();
  const id = React.useId();
  const formulas = React.useMemo(() => compileCalculator(data), [data]);
  const start = React.useMemo(() => data.inputs.map((input) => String(input.value).replace(".", locale.startsWith("fr") ? "," : ".")), [data, locale]);
  const [typed, setTyped] = React.useState<string[]>(start);
  // Shown by our server's page before its code runs: what was typed meanwhile is computed, not wiped (PERFORMANCE_BASELINE §7.18).
  const fields = React.useRef<(HTMLInputElement | null)[]>([]);
  React.useLayoutEffect(() => {
    const shown = fields.current.map((field, i) => field?.value ?? start[i]);
    if (shown.some((value, i) => value !== start[i])) setTyped((all) => all.map((value, i) => shown[i] ?? value));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the calculator appears
  }, []);
  const values = typed.map((value) => readNumber(value));
  const outcomes = runCalculator(data, formulas, values);
  const changed = values.some((value, i) => value !== data.inputs[i].value);
  const number = React.useMemo(() => {
    const large = new Intl.NumberFormat(locale, { maximumFractionDigits: 4 });
    const small = new Intl.NumberFormat(locale, { maximumSignificantDigits: 4 });
    return (n: number) => (Math.abs(n) >= 1 || n === 0 ? large : small).format(n);
  }, [locale]);
  const problem = (outcome: Exclude<Outcome, { value: number }> | FormulaError): string => {
    const error: EvalError | FormulaError["error"] = outcome.error;
    switch (error) {
      case "unknown":
      case "arguments":
        return t(`problem.${error}`, { name: (outcome as { name: string }).name });
      case "syntax":
        return t("problem.syntax", { at: (outcome as { at: number }).at + 1 });
      default:
        return t(`problem.${error}`);
    }
  };
  const inputIds = data.inputs.map((_, i) => `${id}-in${i}`).join(" ");
  const title = data.title || t("label");

  return (
    <section aria-labelledby={`${id}-title`} data-testid="calculator" className="motion-fade @container my-4 rounded-xl border bg-card p-4 sm:p-5">
      <header className="flex items-start gap-2">
        <CalculatorIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <h3 id={`${id}-title`} className="m-0 min-w-0 flex-1 text-[15px] font-semibold leading-snug">
          {title}
        </h3>
        {changed ? (
          <Button size="sm" variant="ghost" className="motion-fade -my-1 h-7 px-2 text-xs text-muted-foreground" onClick={() => setTyped(start)}>
            <RotateCcwIcon />
            {t("reset")}
          </Button>
        ) : null}
      </header>
      <div className="mt-4 grid gap-3 @md:grid-cols-2">
        {data.inputs.map((input, i) => {
          const wrong = values[i] === null;
          return (
            <div key={input.name} className="grid gap-1.5">
              <Label htmlFor={`${id}-in${i}`}>{input.label}</Label>
              <Input
                ref={(field) => {
                  fields.current[i] = field;
                }}
                id={`${id}-in${i}`}
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
                value={typed[i]}
                aria-invalid={wrong || undefined}
                aria-describedby={wrong ? `${id}-in${i}-problem` : undefined}
                onChange={(e) => setTyped((all) => all.map((v, j) => (j === i ? e.target.value : v)))}
                className="tabular-nums"
              />
              {wrong ? (
                <p id={`${id}-in${i}-problem`} className="motion-fade m-0 text-[13px] text-destructive">
                  {t("notANumber")}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
      <dl className="mb-0 mt-4 grid gap-px overflow-hidden rounded-lg bg-border">
        {data.results.map((result, i) => {
          const outcome = outcomes[i];
          return (
            <div key={i} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 bg-muted/60 px-3 py-2">
              <dt className="text-[13px] text-muted-foreground">{result.label}</dt>
              <dd className="m-0 min-w-0 text-end">
                <output htmlFor={inputIds} data-testid="calculator-result" className={"value" in outcome ? "text-[15px] font-semibold tabular-nums" : "flex items-start gap-1.5 text-start text-[13px] text-destructive"}>
                  {"value" in outcome ? (
                    number(outcome.value)
                  ) : (
                    <>
                      <TriangleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                      {problem(outcome)}
                    </>
                  )}
                </output>
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}
