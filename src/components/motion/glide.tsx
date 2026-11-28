"use client";

import * as React from "react";
import { LayoutGroup, motion } from "motion/react";
import { cn } from "@/lib/utils";
import { SPRING } from "@/lib/motion";

/**
 * A selection that glides between options (tabs, segmented controls). Wrap the options in
 * <GlideGroup>, and render <GlideIndicator> inside the selected option. The options' container needs
 * `isolate` and each option `relative`: the indicator then passes behind every label, never over one.
 * Each group glides on its own, however many are on the page. Still for people who ask for less motion
 * (MotionProvider).
 *
 * Only for options whose label keeps its colour family when selected (muted → foreground): a pill that
 * inverts the label (white on black) would show the new label before the pill reaches it.
 */
export function GlideGroup({ children }: { children: React.ReactNode }) {
  const id = React.useId();
  return <LayoutGroup id={id}>{children}</LayoutGroup>;
}

export function GlideIndicator({ className }: { className?: string }) {
  return <motion.span aria-hidden layoutId="glide-indicator" transition={SPRING.glide} className={cn("absolute inset-0 -z-10 rounded-[inherit]", className)} />;
}
