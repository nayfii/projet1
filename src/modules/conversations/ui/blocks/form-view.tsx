"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { CheckIcon, ClipboardListIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Spinner } from "@/components/ui/form";
import { Input, Textarea } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Swap } from "@/components/motion/swap";
import { cn } from "@/lib/utils";
import { filledCount, formDetails, formProblems, type FieldProblem } from "../../blocks/form-answers";
import { FORM_RESULT, readForm, type Form, type FormField } from "../../blocks/form";
import type { JsonBlock } from "../../blocks/json";
import { RESULT_LIMITS } from "../../blocks/result";
import { clip } from "../../blocks/study";
import { BlockResultsContext } from "./block-results";
import type { BlockViewProps } from "./lazy-block";

type Sending = "idle" | "sending" | "sent" | "failed";

/**
 * A form in an answer (docs/CHAT_PARITY.md CP-13, step 15.3): the app forms' fields (the design system's `Field`,
 * `Input`, `Textarea`, `Select`, as in `agents/ui/run-form.tsx`) plus number and date. Fully keyboard-operable:
 * native inputs, labels tied to their controls, problems shown under each field once the person tries to send
 * (`aria-invalid`, `aria-describedby`; the focus goes to the first one and the footer announces how many). Sent, the
 * filled form becomes the person's next message (a block result: "Label : value" lines, masked by Hide like anything
 * they type) and the AI continues; in a group, only when the line mentions it ("@IA", ticked by default and shown).
 * After a reload the form says it was sent and can be filled in again. A form that does not read (`readForm`, the
 * full check: the first load only saw JSON with fields) shows as its code.
 */
export default function FormBlock({ data, children }: BlockViewProps<JsonBlock>) {
  const form = React.useMemo(() => readForm(data.text), [data.text]);
  return form ? <FormView data={form} /> : <>{children}</>;
}

function FormView({ data }: { data: Form }) {
  const t = useTranslations("chat.blocks.form");
  const id = React.useId();
  const results = React.useContext(BlockResultsContext);
  const posted = results?.latest(FORM_RESULT, data.key) ?? null;
  const sentBefore = posted?.state === `f=${data.fingerprint}`;
  const [values, setValues] = React.useState<string[]>(() => data.fields.map(() => ""));
  const [tried, setTried] = React.useState(false);
  const [sending, setSending] = React.useState<Sending>(sentBefore ? "sent" : "idle");
  const [mention, setMention] = React.useState(true);
  const controls = React.useRef<(HTMLElement | null)[]>([]);
  const again = React.useRef<HTMLButtonElement>(null);
  const justSent = React.useRef(false);
  const title = data.title || t("label");
  const problems = formProblems(data, values);
  const wrong = problems.filter(Boolean).length;
  const canSend = Boolean(results && !results.readOnly);
  const group = Boolean(results?.group);
  const words = { line: (label: string, value: string) => t("line", { label, value }), empty: t("empty") };
  const tooLong = !wrong && formDetails(data, values, words) === null;

  async function send(event: React.FormEvent) {
    event.preventDefault();
    setTried(true);
    const first = problems.findIndex(Boolean);
    if (first >= 0) return controls.current[first]?.focus();
    const details = formDetails(data, values, words);
    if (!results || !canSend || details === null) return;
    setSending("sending");
    const intro = `${group && mention ? `${t("mention")} ` : ""}${t("posted", { title })}`;
    const ok = await results.post(
      intro,
      { of: FORM_RESULT, key: data.key, title: clip(title, RESULT_LIMITS.title), summary: t("summary", { filled: filledCount(values), total: data.fields.length }), details, state: `f=${data.fingerprint}` },
      { answer: true },
    );
    justSent.current = ok;
    setSending(ok ? "sent" : "failed");
  }

  function fillAgain() {
    setSending("idle");
    setTried(false);
    // The first field takes the keyboard again once the form is back.
    requestAnimationFrame(() => controls.current[0]?.focus());
  }

  // A conversation opened from our server shows this form before its code runs: what was typed in it meanwhile is
  // kept as the form's own values (PERFORMANCE_BASELINE §7.18), not wiped by the first change drawn.
  React.useLayoutEffect(() => {
    const typed = controls.current.map((el) => (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : ""));
    if (typed.some(Boolean)) setValues((all) => all.map((v, i) => typed[i] || v));
  }, []);

  // Once sent from here, the keyboard goes to "Remplir à nouveau" (the form it was in is gone).
  React.useEffect(() => {
    if (sending !== "sent" || !justSent.current) return;
    justSent.current = false;
    again.current?.focus();
  }, [sending]);

  const status =
    sending === "sending"
      ? t("sending")
      : sending === "failed"
        ? t("notSent")
        : tried && wrong
          ? t("toFix", { count: wrong })
          : tried && tooLong
            ? t("tooLong", { max: RESULT_LIMITS.details })
            : "";

  return (
    <section aria-labelledby={`${id}-title`} data-testid="answer-form" className="motion-fade my-4 rounded-xl border bg-card p-4 sm:p-5">
      <header className="flex items-start gap-2">
        <ClipboardListIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <h3 id={`${id}-title`} className="m-0 min-w-0 text-[15px] font-semibold leading-snug">
          {title}
        </h3>
      </header>
      {sending === "sent" ? (
        <div className="motion-fade mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
          <p role="status" className="m-0 flex items-center gap-1.5 text-[14px] text-muted-foreground">
            <CheckIcon aria-hidden className="motion-pop size-4 text-success" />
            {t("sent")}
          </p>
          {canSend ? (
            <Button ref={again} size="sm" variant="outline" onClick={fillAgain}>
              {t("again")}
            </Button>
          ) : null}
        </div>
      ) : (
        <form noValidate onSubmit={(e) => void send(e)} className="mt-4 grid gap-4">
          <fieldset disabled={!canSend || sending === "sending"} className="m-0 grid min-w-0 gap-4 border-0 p-0">
            {data.fields.map((field, i) => (
              <FormFieldControl
                key={i}
                id={`${id}-f${i}`}
                field={field}
                value={values[i]}
                problem={tried ? problems[i] : null}
                control={(element) => {
                  controls.current[i] = element;
                }}
                onChange={(value) => setValues((all) => all.map((v, j) => (j === i ? value : v)))}
              />
            ))}
          </fieldset>
          {group && canSend ? (
            <label className="flex items-center gap-2 text-[13px] text-muted-foreground has-[:focus-visible]:text-foreground">
              <input type="checkbox" checked={mention} onChange={(e) => setMention(e.target.checked)} className="size-4 accent-[var(--brand)]" />
              {t("mentionLabel", { mention: t("mention") })}
            </label>
          ) : null}
          <footer className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button type="submit" size="sm" variant="brand" disabled={!canSend || sending === "sending" || Boolean(results?.busy)}>
              {sending === "sending" ? <Spinner /> : null}
              {data.submit || t("submit")}
            </Button>
            <p role="status" aria-live="polite" className={cn("m-0 text-xs", sending === "failed" || (tried && (wrong || tooLong)) ? "text-destructive" : "text-muted-foreground")}>
              <Swap id={status || "none"}>{status}</Swap>
            </p>
            {!results ? <span className="text-xs text-muted-foreground">{t("outside")}</span> : results.readOnly ? <span className="text-xs text-muted-foreground">{t("readOnly")}</span> : null}
          </footer>
        </form>
      )}
    </section>
  );
}

/** One field: its label (" *" when required), its control, and what is wrong with it once the person tried to send. */
function FormFieldControl({
  id,
  field,
  value,
  problem,
  control,
  onChange,
}: {
  id: string;
  field: FormField;
  value: string;
  problem: FieldProblem | null;
  control: (element: HTMLElement | null) => void;
  onChange: (value: string) => void;
}) {
  const t = useTranslations("chat.blocks.form");
  const message = `${id}-problem`;
  const shared = {
    id,
    "aria-invalid": problem ? true : undefined,
    "aria-describedby": problem ? message : undefined,
    "aria-required": field.required || undefined,
  } as const;
  return (
    <Field
      label={field.required ? `${field.label} *` : field.label}
      htmlFor={id}
      messageId={message}
      error={problem ? <span className="motion-fade">{t(`problem.${problem}`)}</span> : null}
    >
      {field.type === "textarea" ? (
        <Textarea ref={control} {...shared} rows={4} value={value} onChange={(e) => onChange(e.target.value)} />
      ) : field.type === "select" ? (
        <Select value={value} onValueChange={onChange}>
          <SelectTrigger ref={control} {...shared} className={cn(problem && "border-destructive")}>
            <SelectValue placeholder={t("choose")} />
          </SelectTrigger>
          <SelectContent>
            {field.options.map((option) => (
              <SelectItem key={option} value={option}>
                {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <Input
          ref={control}
          {...shared}
          type={field.type === "date" ? "date" : "text"}
          inputMode={field.type === "number" ? "decimal" : undefined}
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={field.type === "number" || field.type === "date" ? "max-w-60" : undefined}
        />
      )}
    </Field>
  );
}
