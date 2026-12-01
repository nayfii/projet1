"use client";

import * as React from "react";
import { useAppearance } from "@/components/appearance/appearance-provider";
import { DURATION } from "@/lib/motion";

/** The fold's length (`--dur-layout`, which is `--dur-complex`), to know when it has settled. */
const FOLD_MS = DURATION.complex * 1000;

/**
 * The desktop menu folds to a rail and back without making the page lay itself out on every frame:
 * the page takes its new place once, then slides there (a transform, done by the graphics chip)
 * while the panel's own width animates on its own layer (appearance.css). Shared by the app, our
 * console and Studio, so the menu moves the same way everywhere.
 *
 * What the fold costs on a slow device (PERFORMANCE_BASELINE §7.25): the rail is the menu's own
 * attribute (`data-rail` on the `<aside>`, which the CSS and the `rail:` variant read), not one on
 * `<html>`, so a fold restyles the menu only, not every element of the page; and the page's new place
 * is read once in the next frame, inside the layout that frame does anyway (no extra layout in the click).
 * The aside must render `data-rail={collapsed ? "" : undefined}` (the first paint, from the cookie).
 */
export function useSidebarFold() {
  const { sidebar, setSidebar } = useAppearance();
  const collapsed = sidebar === "collapsed";
  const asideRef = React.useRef<HTMLElement>(null);
  const columnRef = React.useRef<HTMLDivElement>(null);

  const toggle = () => {
    const column = columnRef.current;
    const aside = asideRef.current;
    // What is on screen decides (two quick clicks before React has drawn the first one still toggle).
    const fold = aside ? !aside.hasAttribute("data-rail") : !collapsed;
    // Read while the layout is still clean, so it costs nothing: where the page starts.
    const before = column?.getBoundingClientRect().left ?? 0;
    aside?.setAttribute("data-animating", "");
    aside?.toggleAttribute("data-rail", fold);
    // Drawn in the same frame (a transition was tried: the unfold's worst frame got longer, §7.25).
    setSidebar(fold ? "collapsed" : "expanded");
    const settle = () => aside?.removeAttribute("data-animating");
    if (!column || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      window.setTimeout(settle, FOLD_MS + 20);
      return;
    }
    // Next frame, before it is drawn: the page's new place (the layout this frame needs anyway), then the
    // page is put back where it was and slides to it from the frame after.
    requestAnimationFrame(() => {
      const after = column.getBoundingClientRect().left;
      if (before === after) return;
      column.style.transition = "none";
      column.style.transform = `translate3d(${before - after}px, 0, 0)`;
      requestAnimationFrame(() => {
        column.style.transition = "transform var(--dur-layout) var(--ease-standard)";
        column.style.transform = "";
      });
    });
    // In any case, at rest after the slide (even if a busy device skipped frames).
    window.setTimeout(() => {
      column.style.transition = "";
      column.style.transform = "";
      settle();
    }, FOLD_MS + 60);
  };

  return { collapsed, toggle, asideRef, columnRef };
}
