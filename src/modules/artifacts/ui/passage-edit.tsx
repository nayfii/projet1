"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { PenLineIcon, TextQuoteIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/form";
import { locatePassage, MAX_PASSAGE_CHARS, plainPassage, trimRange, type ArtifactSelection, type PassageRange } from "../edit";
import { ArtifactsContext } from "./artifact-card";

/**
 * "Modifier ce passage" (docs/CHAT_PARITY.md CP-22, step 16.2): a passage selected in the workspace's page (a document
 * drawn from its Markdown) or code view, found again in the artifact's text (`locatePassage`, `trimRange`), then a
 * short request for the AI. Nothing is sent from here: the chat sends the request with the passage's place, and our
 * server checks it against the stored artifact.
 */

/** How the view shows the artifact's text: drawn from Markdown, or as written (code). */
export type PassageMode = "markdown" | "text";

/** A selection: its place in the artifact's text (null when not found), the text the person selected, where to show the button. */
type Found = { range: PassageRange | null; text: string; top: number; left: number };

/**
 * The passage selected inside `container` (null when there is none), read a moment after the selection settles.
 * `scroller` is the panel's scrolling area, where the button is placed under the selection.
 */
export function usePassageSelection(
  container: React.RefObject<HTMLElement | null>,
  scroller: React.RefObject<HTMLElement | null>,
  body: string,
  mode: PassageMode | null,
): [Found | null, () => void] {
  const [found, setFound] = React.useState<Found | null>(null);
  React.useEffect(() => {
    if (!mode) return;
    let timer = 0;
    const read = () => {
      const el = container.current;
      const box = scroller.current;
      const selection = window.getSelection();
      if (!el || !box || !selection || selection.rangeCount === 0 || selection.isCollapsed) return setFound(null);
      const range = selection.getRangeAt(0);
      if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return setFound(null);
      const before = document.createRange();
      before.selectNodeContents(el);
      before.setEnd(range.startContainer, range.startOffset);
      const selected = range.toString();
      if (!selected.trim()) return setFound(null);
      const start = before.toString().length;
      const place = mode === "text" ? trimRange(body, { start, end: Math.min(body.length, start + selected.length) }) : locatePassage(body, selected, before.toString());
      const rect = range.getBoundingClientRect();
      const frame = box.getBoundingClientRect();
      setFound({
        range: place,
        text: mode === "text" && place ? body.slice(place.start, place.end) : selected.trim(),
        top: rect.bottom - frame.top + box.scrollTop + 6,
        left: Math.max(8, Math.min(rect.left - frame.left + box.scrollLeft, frame.width - 200)),
      });
    };
    const settle = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(read, 120);
    };
    document.addEventListener("selectionchange", settle);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("selectionchange", settle);
    };
  }, [container, scroller, body, mode]);
  const clear = React.useCallback(() => setFound(null), []);
  return [mode ? found : null, clear];
}

/** The button under a selection. It keeps the selection when pressed (no focus change on mouse down). */
export function PassageButton({ found, onPick }: { found: Found; onPick: (range: PassageRange, text: string) => void }) {
  const t = useTranslations("artifacts");
  return (
    <Button
      size="sm"
      variant="secondary"
      data-testid="edit-passage"
      className="motion-pop absolute z-10 shadow-sm"
      style={{ top: found.top, left: found.left }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        if (!found.range) return void toast.error(t("passageNotFound"));
        if (found.range.end - found.range.start > MAX_PASSAGE_CHARS) return void toast.error(t("passageTooLong", { max: MAX_PASSAGE_CHARS }));
        onPick(found.range, found.text);
      }}
    >
      <PenLineIcon />
      {t("editPassage")}
    </Button>
  );
}

/** A passage a person selected, quoted in their message; it opens its artifact in the workspace. */
export function PassageQuote({ selection }: { selection: ArtifactSelection }) {
  const t = useTranslations("artifacts");
  const api = React.useContext(ArtifactsContext);
  const versions = api?.versions.get(selection.key);
  const found = versions?.find((v) => v.messageId === selection.ref.messageId && v.index === selection.ref.index);
  const known = found ?? versions?.at(-1);
  const title = known?.title;
  const label = title ? t("passageOf", { title }) : t("selectedPassage");
  // Code is quoted as written; a document as its page shows it.
  const quoted = known?.kind === "code" || known?.kind === "html" ? selection.passage : plainPassage(selection.passage);
  const body = (
    <>
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <TextQuoteIcon className="size-3.5 shrink-0" />
        <span className="truncate">{label}</span>
      </span>
      <span className="mt-1 line-clamp-3 text-[13px] whitespace-pre-wrap text-foreground/80">{quoted}</span>
    </>
  );
  const box = "block max-w-[80%] rounded-xl border bg-card px-3 py-2 text-left";
  return api && versions?.length ? (
    <button type="button" aria-label={t("openPassage", { title: title || t("selectedPassage") })} onClick={() => api.open(selection.key, found?.version)} className={`${box} transition-colors hover:bg-accent/60`}>
      {body}
    </button>
  ) : (
    <blockquote className={box}>{body}</blockquote>
  );
}

/** The request for a picked passage, at the bottom of the panel: Enter sends, Shift+Enter adds a line, Escape closes. */
export function PassagePrompt({
  passage,
  sending,
  onSend,
  onCancel,
}: {
  passage: string;
  sending: boolean;
  onSend: (request: string) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("artifacts");
  const [request, setRequest] = React.useState("");
  return (
    <form
      data-testid="passage-prompt"
      className="motion-enter shrink-0 space-y-2 border-t bg-background p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (request.trim() && !sending) onSend(request.trim());
      }}
    >
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <TextQuoteIcon className="size-3.5" />
        {t("selectedPassage")}
      </p>
      <blockquote className="line-clamp-3 border-l-2 pl-2.5 text-xs whitespace-pre-wrap text-muted-foreground">{passage}</blockquote>
      <textarea
        autoFocus
        rows={2}
        value={request}
        disabled={sending}
        aria-label={t("passageAsk")}
        placeholder={t("passagePlaceholder")}
        onChange={(e) => setRequest(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
          }
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }}
        className="w-full resize-none rounded-lg border bg-card px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={sending}>
          {t("cancel")}
        </Button>
        <Button type="submit" size="sm" disabled={sending || !request.trim()}>
          {sending ? <Spinner /> : null}
          {t("passageSend")}
        </Button>
      </div>
    </form>
  );
}
