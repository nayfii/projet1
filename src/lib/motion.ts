import type { Transition, Variants } from "motion/react";

/**
 * Cendr's motion tokens for JavaScript (motion/react), the same values as the CSS variables in
 * src/app/appearance.css (docs/MOTION.md). Every animation in the product uses these: never a
 * duration, a curve or a spring written by hand in a component.
 *
 * Rules of thumb: ease-out for what enters or answers the person; nothing bounces; most UI motion is
 * under 300 ms; numbers and charts may take up to a second; only transform and opacity are animated.
 */
export const DURATION = {
  /** Press feedback, toggles. */
  instant: 0.1,
  /** Hovers, small state changes, tooltips. */
  micro: 0.15,
  /** Dropdowns, popovers, switching a view. */
  standard: 0.2,
  /** Dialogs, layout changes, a card expanding. */
  complex: 0.3,
  /** A page's sections coming in, once. */
  entrance: 0.42,
  /** Numbers rolling, bars and lines drawing. */
  data: 0.7,
} as const;

export const EASE = {
  out: [0.23, 1, 0.32, 1],
  inOut: [0.77, 0, 0.175, 1],
  drawer: [0.32, 0.72, 0, 1],
} as const satisfies Record<string, [number, number, number, number]>;

/** Springs without bounce: for layout moves and things the person drags or that follow a choice. */
export const SPRING = {
  /** A selection pill or indicator gliding to its new place. */
  glide: { type: "spring", duration: 0.3, bounce: 0 },
  /** A card or a row taking its new place in a list. */
  layout: { type: "spring", duration: 0.35, bounce: 0 },
} as const satisfies Record<string, Transition>;

/** Between items coming in one after another (seconds), and the most items worth waiting for. */
export const STAGGER = 0.04;
export const STAGGER_MAX_ITEMS = 8;
/** How far things travel when they come in (px). */
export const RISE = 6;

export const TRANSITION = {
  micro: { duration: DURATION.micro, ease: EASE.out },
  standard: { duration: DURATION.standard, ease: EASE.out },
  complex: { duration: DURATION.complex, ease: EASE.out },
  entrance: { duration: DURATION.entrance, ease: EASE.out },
  data: { duration: DURATION.data, ease: EASE.out },
} as const satisfies Record<string, Transition>;

/** Presets (variants "hidden" → "shown"; "exit" when it leaves). */
export const PRESET = {
  /** Comes in: fades and rises a few pixels. The default entrance. */
  fadeUp: {
    hidden: { opacity: 0, y: RISE },
    shown: { opacity: 1, y: 0, transition: TRANSITION.entrance },
    exit: { opacity: 0, y: -RISE / 2, transition: TRANSITION.micro },
  },
  /** Fades only (text that replaces text, content inside a panel). */
  fade: {
    hidden: { opacity: 0 },
    shown: { opacity: 1, transition: TRANSITION.standard },
    exit: { opacity: 0, transition: TRANSITION.micro },
  },
  /** A small surface appearing where it was asked for (a card created, a chip added). */
  pop: {
    hidden: { opacity: 0, scale: 0.97 },
    shown: { opacity: 1, scale: 1, transition: TRANSITION.standard },
    exit: { opacity: 0, scale: 0.97, transition: TRANSITION.micro },
  },
  /** A label that changes (a model's name, a status): the new one slides up softly. */
  swap: {
    hidden: { opacity: 0, y: 4, filter: "blur(2px)" },
    shown: { opacity: 1, y: 0, filter: "blur(0px)", transition: TRANSITION.standard },
    exit: { opacity: 0, y: -4, filter: "blur(2px)", transition: TRANSITION.micro },
  },
} as const satisfies Record<string, Variants>;

/**
 * How many steps each item of a group waits: the gaps shrink (40, 35, 30… ms), so the group reads as one
 * wave rather than a metronome; from the eighth item on, everything comes together (175 ms). The same
 * ladder as `.motion-stagger` and `.motion-page` in globals.css.
 */
const LADDER = [0, 1, 1.875, 2.625, 3.25, 3.75, 4.125, 4.375] as const;

/** The delay (seconds) of the item at `index` in a staggered group. */
export function staggerDelay(index: number, step: number = STAGGER): number {
  return LADDER[Math.max(0, Math.min(index, STAGGER_MAX_ITEMS - 1))] * step;
}
