"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { LayersIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RESULT_LIMITS } from "../../blocks/result";
import { clip, flashcardsKnown, flashcardsState, type Flashcards } from "../../blocks/study";
import { BlockResultsContext } from "./block-results";
import type { BlockViewProps } from "./lazy-block";

type Saving = "idle" | "saving" | "saved" | "failed";

/**
 * Flashcards in an answer (docs/CHAT_PARITY.md CP-12, step 15.2): one card at a time; the card turns over (a click,
 * Space or Enter: it is a button) with the motion system's flip (`.motion-flip`: transform only, still with reduced
 * motion), then "Je savais" or "À revoir". At the end, "7 / 10 known" is announced and posted to the conversation as
 * the person's message (the chat's post turn, masked by Hide); after a reload the summary is there again, and the
 * cards to review can be gone through again.
 */
export default function FlashcardsView({ data }: BlockViewProps<Flashcards>) {
  const t = useTranslations("chat.blocks.flashcards");
  const id = React.useId();
  const results = React.useContext(BlockResultsContext);
  const posted = results?.latest("flashcards", data.key) ?? null;
  const restored = React.useMemo(() => (posted ? flashcardsKnown(data, posted.state) : null), [posted, data]);
  const all = React.useMemo(() => data.cards.map((_, i) => i), [data]);
  const [order, setOrder] = React.useState<number[]>(all);
  const [position, setPosition] = React.useState(restored ? all.length : 0);
  const [flipped, setFlipped] = React.useState(false);
  const [known, setKnown] = React.useState<boolean[]>(() => restored ?? data.cards.map(() => false));
  const [saving, setSaving] = React.useState<Saving>(restored ? "saved" : "idle");
  const card = React.useRef<HTMLButtonElement>(null);
  const again = React.useRef<HTMLButtonElement>(null);
  const moved = React.useRef(false);
  const title = data.title || t("label");
  const done = position >= order.length;
  const current = done ? null : data.cards[order[position]];
  const knownCount = known.filter(Boolean).length;
  const toReview = all.filter((i) => !known[i]);
  const canPost = Boolean(results && !results.readOnly);

  // The keyboard follows the cards: on the next card, or on the summary once the last one is answered.
  React.useEffect(() => {
    if (!moved.current) return;
    (done ? again.current : card.current)?.focus();
  }, [position, done]);

  async function save(finalKnown: boolean[]) {
    if (!results || !canPost) return;
    setSaving("saving");
    let details = "";
    for (const [i, c] of data.cards.entries()) {
      const line = t("detail", { number: i + 1, front: clip(c.front, 160), verdict: finalKnown[i] ? t("verdictKnown") : t("verdictReview") });
      if (details.length + line.length + 1 > RESULT_LIMITS.details) break;
      details += `${details ? "\n" : ""}${line}`;
    }
    const total = data.cards.length;
    const ok = await results.post(t("posted", { title }), {
      of: "flashcards",
      key: data.key,
      title: clip(title, RESULT_LIMITS.title),
      summary: t("summary", { known: finalKnown.filter(Boolean).length, total }),
      details,
      state: flashcardsState(data, finalKnown),
    });
    setSaving(ok ? "saved" : "failed");
  }

  function answer(knew: boolean) {
    const next = known.map((value, i) => (i === order[position] ? knew : value));
    setKnown(next);
    setFlipped(false);
    moved.current = true;
    setPosition((p) => p + 1);
    if (position + 1 >= order.length) void save(next);
  }

  function restart(cards: number[]) {
    setOrder(cards);
    setPosition(0);
    setFlipped(false);
    setSaving("idle");
    moved.current = true;
  }

  return (
    <section aria-labelledby={`${id}-title`} data-testid="flashcards" className="my-4 rounded-xl border bg-card p-4 sm:p-5">
      <header className="flex items-start gap-2">
        <LayersIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <h3 id={`${id}-title`} className="m-0 min-w-0 flex-1 text-[15px] font-semibold leading-snug">
          {title}
        </h3>
        {current ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{t("card", { number: position + 1, total: order.length })}</span> : null}
      </header>
      {current ? (
        <>
          {/* A new card comes in (fade); the same card turns over (flip). */}
          <button
            key={`${position}-${order[position]}`}
            ref={card}
            type="button"
            aria-describedby={`${id}-hint`}
            data-flipped={flipped || undefined}
            onClick={() => setFlipped((f) => !f)}
            className="motion-flip motion-fade mt-4 block w-full rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <span data-card className="grid min-h-40">
              <span data-face="front" aria-hidden={flipped || undefined} className="flex items-center justify-center rounded-xl border bg-muted/60 px-5 py-6 text-center text-[16px] font-medium leading-snug [grid-area:1/1]">
                <span className="sr-only">{`${t("front")}. `}</span>
                {current.front}
              </span>
              <span data-face="back" aria-hidden={!flipped || undefined} className="flex items-center justify-center rounded-xl border bg-accent px-5 py-6 text-center text-[15px] leading-relaxed [grid-area:1/1]">
                <span className="sr-only">{`${t("back")}. `}</span>
                {current.back}
              </span>
            </span>
          </button>
          <p id={`${id}-hint`} className="mb-0 mt-2 text-xs text-muted-foreground">
            {t("flipHint")}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={!flipped} onClick={() => answer(false)}>
              {t("review")}
            </Button>
            <Button size="sm" disabled={!flipped} onClick={() => answer(true)}>
              {t("known")}
            </Button>
          </div>
        </>
      ) : (
        <div className="motion-fade mt-3 flex flex-wrap items-center gap-2">
          {toReview.length ? (
            <Button ref={again} size="sm" onClick={() => restart(toReview)}>
              {t("againReview")}
            </Button>
          ) : null}
          <Button ref={toReview.length ? undefined : again} size="sm" variant="outline" onClick={() => restart(all)}>
            {t("again")}
          </Button>
          {canPost && saving !== "idle" ? (
            <span className={saving === "failed" ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
              {saving === "saved" ? t("saved") : saving === "saving" ? t("saving") : t("notSaved")}
            </span>
          ) : null}
          {saving === "failed" ? (
            <Button size="sm" variant="ghost" disabled={Boolean(results?.busy)} onClick={() => void save(known)}>
              {t("saveAgain")}
            </Button>
          ) : null}
        </div>
      )}
      <p role="status" aria-live="polite" data-testid="flashcards-score" className={done ? "mb-0 mt-3 text-[15px] font-semibold tabular-nums" : "sr-only"}>
        {done ? t("done", { known: knownCount, review: data.cards.length - knownCount }) : ""}
      </p>
    </section>
  );
}
