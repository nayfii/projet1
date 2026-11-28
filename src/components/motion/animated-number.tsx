"use client";

import NumberFlow, { type Format } from "@number-flow/react";
import { useLocale } from "next-intl";
import { useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { DURATION, EASE } from "@/lib/motion";

const easing = `cubic-bezier(${EASE.out.join(",")})`;
const timing = { duration: DURATION.data * 1000, easing };
const opacity = { duration: DURATION.standard * 1000, easing: "ease-out" };

/**
 * A number that rolls to its new value (credits, counts, percentages, prices): digits roll, the width
 * does not jump (tabular figures), the locale's format is kept. Still for people who ask for less motion.
 * NumberFlow (MIT, © Maxwell Barvian).
 */
export function AnimatedNumber({
  value,
  format,
  prefix,
  suffix,
  className,
}: {
  value: number;
  format?: Format;
  prefix?: string;
  suffix?: string;
  className?: string;
}) {
  const locale = useLocale();
  const reduced = useReducedMotion();
  return (
    <NumberFlow
      value={value}
      locales={locale}
      format={format}
      prefix={prefix}
      suffix={suffix}
      animated={!reduced}
      transformTiming={timing}
      spinTiming={timing}
      opacityTiming={opacity}
      willChange={false}
      className={cn("tabular-nums", className)}
    />
  );
}
