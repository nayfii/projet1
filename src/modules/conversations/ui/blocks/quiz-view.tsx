"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { CheckIcon, ListChecksIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { RESULT_LIMITS } from "../../blocks/result";
import { choiceLetter, clip, isRight, quizAnswers, quizState, scoreQuiz, type Quiz } from "../../blocks/study";
import { BlockResultsContext } from "./block-results";
import type { BlockViewProps } from "./lazy-block";

type Saving = "idle" | "saving" | "saved" | "failed";

/**
 * A quiz / QCM in an answer (docs/CHAT_PARITY.md CP-11, step 15.2): one choice per question (or several, said so),
 * native radio buttons and checkboxes (the keyboard works as everywhere), "Valider" once every question is answered,
 * then each question says whether it was right, with the expected answer and the explanation, and the score is
 * announced (`aria-live`). The answers and the score are posted to the conversation as the person's message (the
 * chat's post turn, masked by Hide): the next model reads the score, whichever it is, and after a reload the quiz
 * shows the same answers again. The correct answers are in the page: self-study, not an exam (said under the title).
 */
export default function QuizView({ data }: BlockViewProps<Quiz>) {
  const t = useTranslations("chat.blocks.quiz");
  const id = React.useId();
  const results = React.useContext(BlockResultsContext);
  const posted = results?.latest("quiz", data.key) ?? null;
  const restored = React.useMemo(() => (posted ? quizAnswers(data, posted.state) : null), [posted, data]);
  const [answers, setAnswers] = React.useState<number[][]>(() => restored ?? data.questions.map(() => []));
  const [checked, setChecked] = React.useState(restored !== null);
  const [saving, setSaving] = React.useState<Saving>(restored ? "saved" : "idle");
  const title = data.title || t("label");
  const total = data.questions.length;
  const score = scoreQuiz(data, answers);
  const complete = answers.every((chosen) => chosen.length > 0);
  const canPost = Boolean(results && !results.readOnly);

  function choose(question: number, choice: number) {
    const multiple = data.questions[question].answers.length > 1;
    setAnswers((all) =>
      all.map((chosen, i) => {
        if (i !== question) return chosen;
        if (!multiple) return [choice];
        return chosen.includes(choice) ? chosen.filter((c) => c !== choice) : [...chosen, choice].sort((a, b) => a - b);
      }),
    );
  }

  async function save() {
    if (!results || !canPost) return;
    setSaving("saving");
    const describe = (q: number, chosen: number[]) => (chosen.length ? chosen.map((c) => `${choiceLetter(c)}. ${clip(data.questions[q].choices[c], 80)}`).join(" + ") : t("none"));
    let details = "";
    for (const [i, q] of data.questions.entries()) {
      const line = t("detail", {
        number: i + 1,
        question: clip(q.question, 160),
        answer: describe(i, answers[i]),
        verdict: isRight(q, answers[i]) ? t("verdictRight") : t("verdictWrong", { expected: describe(i, q.answers) }),
      });
      if (details.length + line.length + 1 > RESULT_LIMITS.details) break;
      details += `${details ? "\n" : ""}${line}`;
    }
    const ok = await results.post(t("posted", { title }), {
      of: "quiz",
      key: data.key,
      title: clip(title, RESULT_LIMITS.title),
      summary: t("summary", { score, total }),
      details,
      state: quizState(data, answers),
    });
    setSaving(ok ? "saved" : "failed");
  }

  function check() {
    setChecked(true);
    void save();
  }

  function retry() {
    setAnswers(data.questions.map(() => []));
    setChecked(false);
    setSaving("idle");
  }

  return (
    <section aria-labelledby={`${id}-title`} data-testid="quiz" className="my-4 rounded-xl border bg-card p-4 sm:p-5">
      <header className="flex items-start gap-2">
        <ListChecksIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0">
          <h3 id={`${id}-title`} className="m-0 text-[15px] font-semibold leading-snug">
            {title}
          </h3>
          <p className="m-0 text-xs text-muted-foreground">{t("selfStudy")}</p>
        </div>
      </header>
      <ol className="mb-0 mt-4 flex list-none flex-col gap-5 p-0">
        {data.questions.map((q, i) => {
          const multiple = q.answers.length > 1;
          const right = isRight(q, answers[i]);
          return (
            <li key={i} className="my-0">
              <fieldset disabled={checked} className="min-w-0">
                <legend className="text-[14px] font-medium leading-snug">
                  <span className="sr-only">{`${t("question", { number: i + 1, total })}. `}</span>
                  <span aria-hidden className="text-muted-foreground tabular-nums">
                    {`${i + 1}. `}
                  </span>
                  {q.question}
                </legend>
                {multiple ? <p className="mb-0 mt-0.5 text-xs text-muted-foreground">{t("several")}</p> : null}
                <div className="mt-2 grid gap-1.5">
                  {q.choices.map((choice, j) => {
                    const chosen = answers[i].includes(j);
                    const expected = q.answers.includes(j);
                    return (
                      <label
                        key={j}
                        className={cn(
                          "flex items-start gap-3 rounded-lg border px-3 py-2 text-[14px] leading-snug transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                          !checked && "cursor-pointer hover:bg-accent",
                          !checked && chosen && "border-foreground/40 bg-accent",
                          checked && expected && "border-success/50 bg-success-soft",
                          checked && chosen && !expected && "border-destructive/50 bg-destructive-soft",
                        )}
                      >
                        <input
                          type={multiple ? "checkbox" : "radio"}
                          name={`${id}-q${i}`}
                          checked={chosen}
                          onChange={() => choose(i, j)}
                          className="mt-0.5 size-4 shrink-0 accent-[var(--brand)]"
                        />
                        <span className="min-w-0 flex-1 break-words">
                          <span className="text-muted-foreground">{`${choiceLetter(j)}.`}</span> {choice}
                        </span>
                        {checked && expected ? <CheckIcon aria-hidden className="motion-pop mt-0.5 size-4 shrink-0 text-success" /> : null}
                        {checked && chosen && !expected ? <XIcon aria-hidden className="motion-pop mt-0.5 size-4 shrink-0 text-destructive" /> : null}
                      </label>
                    );
                  })}
                </div>
                {checked ? (
                  <p className="motion-fade mb-0 mt-2 text-[13px] leading-relaxed">
                    <span className={cn("font-medium", right ? "text-success" : "text-destructive")}>{right ? t("correct") : t("incorrect")}</span>
                    {right ? null : <span> — {t("expected", { answer: q.answers.map(choiceLetter).join(", ") })}</span>}
                    {q.explanation ? <span className="text-muted-foreground"> · {q.explanation}</span> : null}
                  </p>
                ) : null}
              </fieldset>
            </li>
          );
        })}
      </ol>
      <footer className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2">
        {/* One button, its action changing: the keyboard stays where it was after "Valider". */}
        <Button
          size="sm"
          variant={checked ? "outline" : "default"}
          disabled={!checked && (!complete || Boolean(results?.busy))}
          onClick={checked ? retry : check}
        >
          {checked ? t("retry") : t("check")}
        </Button>
        <p role="status" aria-live="polite" className="m-0 text-[15px] font-semibold tabular-nums" data-testid="quiz-score">
          {checked ? t("score", { score, total }) : ""}
        </p>
        {!checked && !complete ? <span className="text-xs text-muted-foreground">{t("answerAll")}</span> : null}
        {checked && canPost && saving !== "idle" ? (
          <span className={cn("text-xs", saving === "failed" ? "text-destructive" : "text-muted-foreground")}>
            {saving === "saved" ? t("saved") : saving === "saving" ? t("saving") : t("notSaved")}
          </span>
        ) : null}
        {checked && saving === "failed" ? (
          <Button size="sm" variant="ghost" disabled={Boolean(results?.busy)} onClick={() => void save()}>
            {t("saveAgain")}
          </Button>
        ) : null}
        {results?.readOnly ? <span className="text-xs text-muted-foreground">{t("readOnly")}</span> : null}
      </footer>
    </section>
  );
}
