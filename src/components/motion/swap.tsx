"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Content that changes in place (a model's name, a status, a label): the old one leaves softly, the
 * new one comes in. Give each state its own `id`.
 *
 * In CSS (`.motion-swap-in`, `.motion-swap-out`), without motion/react: it is on the chat's header, where that library
 * would be the only reason to load 47 KB. The first content is simply there; only a change moves.
 */
export function Swap({ id, children, className }: { id: string; children: React.ReactNode; className?: string }) {
  const [state, setState] = React.useState<{ id: string; children: React.ReactNode; leaving: React.ReactNode; turn: number }>({ id, children, leaving: null, turn: 0 });
  // The latest content is kept, so what leaves is what was on screen.
  if (state.id !== id) setState({ id, children, leaving: state.children, turn: state.turn + 1 });
  else if (state.children !== children) setState({ ...state, children });
  const { leaving, turn } = state;
  return (
    <span className={cn("relative inline-block max-w-full min-w-0", className)}>
      <span key={turn} className={cn("inline-block max-w-full", turn > 0 && "motion-swap-in", className)}>
        {children}
      </span>
      {leaving ? (
        <span
          key={`left-${turn}`}
          aria-hidden
          inert
          className={cn("motion-swap-out inline-block", className, "pointer-events-none absolute inset-0")}
          onAnimationEnd={(e) => {
            if (e.target === e.currentTarget) setState((s) => (s.turn === turn ? { ...s, leaving: null } : s));
          }}
        >
          {leaving}
        </span>
      ) : null}
    </span>
  );
}
