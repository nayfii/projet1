"use client";

import * as React from "react";
import { AnimatePresence, motion } from "motion/react";
import { PRESET } from "@/lib/motion";

/**
 * Content that changes in place (a model's name, a status, a label): the old one leaves softly, the
 * new one comes in. Give each state its own `id`.
 */
export function Swap({ id, children, className }: { id: string; children: React.ReactNode; className?: string }) {
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <motion.span key={id} className={className} variants={PRESET.swap} initial="hidden" animate="shown" exit="exit">
        {children}
      </motion.span>
    </AnimatePresence>
  );
}
