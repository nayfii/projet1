"use client";

import * as React from "react";
import { MotionConfig } from "motion/react";
import { TRANSITION } from "@/lib/motion";

/** Every motion/react animation in the app: Cendr's default transition, and still when the device asks for less motion. */
export function MotionProvider({ children }: { children: React.ReactNode }) {
  return (
    <MotionConfig reducedMotion="user" transition={TRANSITION.standard}>
      {children}
    </MotionConfig>
  );
}
