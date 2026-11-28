import { cn } from "@/lib/utils";

/** The shape of something being prepared: a soft light passes over it (still for reduced motion). */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("motion-shimmer rounded-md bg-muted", className)} {...props} />;
}

export { Skeleton };
