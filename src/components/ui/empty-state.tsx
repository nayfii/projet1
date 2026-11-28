import * as React from "react";
import { cn } from "@/lib/utils";

/** Nothing here yet: a short explanation and the obvious next step. It fades in where it replaces content. */
function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("motion-fade glass-subtle flex flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-14 text-center", className)}>
      {icon ? (
        <div className="glass-standard mb-4 flex size-11 items-center justify-center rounded-full border text-muted-foreground [&_svg]:size-5">
          {icon}
        </div>
      ) : null}
      <p className="text-[15px] font-medium">{title}</p>
      {description ? <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export { EmptyState };
