import { PageSkeleton } from "@/components/ui/page-skeleton";

/**
 * Entering the company administration from the member app (another layout, another menu): the
 * administration's frame and menu are prepared with the link, drawn at once, and this shape stands for the
 * page until it arrives, so a slow device does that work while the network is busy (PERFORMANCE_BASELINE
 * §7.10). The `(administration)` route group puts the layout above the `admin` segment (same addresses):
 * moving between administration pages stays inside this boundary, so it is not shown again and adds no
 * 300 ms wait (components/shell/navigation-pending.tsx shows the page skeleton there if a page is slow).
 */
export default function Loading() {
  return <PageSkeleton />;
}
