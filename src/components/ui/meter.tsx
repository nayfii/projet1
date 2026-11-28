import { cn } from "@/lib/utils";

/**
 * A thin meter (credits used, a share, a milestone's progress). The fill slides in once from its start
 * a beat after its card, then glides to each new value; it moves with a transform (no layout), and its
 * rounded end keeps its shape. `value` is 0 → 1; a value above 0 always shows a sliver.
 * Decorative by default: give it a `label` when the number is not written beside it.
 */
export function Meter({
  value,
  label,
  className,
  fillClassName,
}: {
  value: number;
  label?: string;
  className?: string;
  /** The fill's colour (default: the accent). */
  fillClassName?: string;
}) {
  const ratio = Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : 0;
  const shown = ratio > 0 ? Math.max(ratio, 0.02) : 0;
  return (
    <div
      {...(label
        ? { role: "progressbar", "aria-label": label, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.round(ratio * 100) }
        : { "aria-hidden": true })}
      className={cn("h-1.5 w-full overflow-hidden rounded-full bg-muted", className)}
    >
      <div className={cn("motion-meter h-full w-full rounded-full bg-brand", fillClassName)} style={{ transform: `translateX(${(shown - 1) * 100}%)` }} />
    </div>
  );
}
