import { Card } from "@/components/ui/card";
import { Meter } from "@/components/ui/meter";
import { cn } from "@/lib/utils";

/**
 * A key figure on a dashboard, with an optional meter (warning colour from 80 %). `value` is usually an
 * <AnimatedNumber>, so the figure rolls to its new value when the period changes.
 */
export function Stat({ label, value, hint, meter, tone }: { label: string; value: React.ReactNode; hint?: string; meter?: number; tone?: "danger" }) {
  return (
    <Card liquid className="p-5">
      <p className="text-[13px] text-muted-foreground">{label}</p>
      <p className={cn("mt-2 text-2xl font-semibold tracking-tight tabular-nums", tone === "danger" && "text-destructive")}>{value}</p>
      {meter !== undefined ? <Meter value={meter} className="mt-2" fillClassName={meter >= 0.8 ? "bg-warning" : undefined} /> : null}
      {hint ? <p className="mt-1.5 text-[13px] text-muted-foreground">{hint}</p> : null}
    </Card>
  );
}
