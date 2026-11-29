"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { ChevronLeftIcon, ChevronRightIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Markdown } from "@/modules/conversations/ui/markdown";

/**
 * Presenting a deck (docs/CHAT_PARITY.md CP-24, step 16.4): one slide over the whole screen (full screen where the
 * browser allows it, else over the page), its text sized to the slide; → ↓ Space Page Down move on, ← ↑ Page Up back,
 * Home and End, Escape leaves (focus goes back to the "Présenter" button). Loaded the first time a deck is presented.
 * Slides change at once: a step people repeat gets no animation; the screen itself fades in.
 */
export default function SlidesPresenter({ slides, start, title, onClose }: { slides: string[]; start: number; title: string; onClose: (at: number) => void }) {
  const t = useTranslations("artifacts");
  const [at, setAt] = React.useState(start);
  const screen = React.useRef<HTMLDivElement>(null);
  const atRef = React.useRef(at);
  React.useEffect(() => {
    atRef.current = at;
  });
  const close = React.useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    onClose(atRef.current);
  }, [onClose]);

  React.useEffect(() => {
    const el = screen.current;
    el?.focus();
    // Full screen when the browser allows it; leaving it (Escape, the browser's own control) ends the presentation.
    el?.requestFullscreen?.().catch(() => undefined);
    const onFullscreen = () => {
      if (!document.fullscreenElement) onClose(atRef.current);
    };
    // Before the page's own keys (the workspace closes on Escape on a small screen).
    const onKey = (e: KeyboardEvent) => {
      const move: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, PageDown: 1, " ": 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1 };
      if (e.key === "Escape") close();
      else if (e.key in move) setAt((i) => Math.max(0, Math.min(slides.length - 1, i + move[e.key])));
      else if (e.key === "Home") setAt(0);
      else if (e.key === "End") setAt(slides.length - 1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener("fullscreenchange", onFullscreen);
    window.addEventListener("keydown", onKey, { capture: true });
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreen);
      window.removeEventListener("keydown", onKey, { capture: true });
    };
  }, [close, onClose, slides.length]);

  return createPortal(
    <div
      ref={screen}
      role="dialog"
      aria-modal="true"
      aria-label={t("presenting", { title })}
      tabIndex={-1}
      data-testid="slides-presenter"
      className="motion-fade fixed inset-0 z-[70] flex flex-col items-center justify-center gap-4 bg-background p-4 outline-none sm:p-8"
    >
      <div className="@container aspect-video w-[min(100%,calc((100dvh-6rem)*16/9))] overflow-hidden rounded-xl border bg-card">
        <div className="h-full overflow-hidden px-[6cqw] py-[4.5cqw] [&_h1]:mb-[2cqw] [&_h1]:text-[4.6cqw] [&_h2]:text-[3.4cqw] [&_li]:my-[0.6cqw]" aria-live="polite">
          <Markdown className="text-[2.4cqw] leading-snug">{slides[at] ?? ""}</Markdown>
        </div>
      </div>
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Button variant="ghost" size="icon-sm" aria-label={t("previousSlide")} disabled={at === 0} onClick={() => setAt((i) => Math.max(0, i - 1))}>
          <ChevronLeftIcon />
        </Button>
        <span className="tabular-nums">{t("slideOf", { index: at + 1, total: slides.length })}</span>
        <Button variant="ghost" size="icon-sm" aria-label={t("nextSlide")} disabled={at >= slides.length - 1} onClick={() => setAt((i) => Math.min(slides.length - 1, i + 1))}>
          <ChevronRightIcon />
        </Button>
        <Button variant="ghost" size="sm" onClick={close}>
          <XIcon />
          {t("stopPresenting")}
        </Button>
      </div>
    </div>,
    document.body,
  );
}
