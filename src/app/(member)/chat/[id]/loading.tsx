import { ChatSkeleton } from "@/components/ui/page-skeleton";

/**
 * A conversation's data is the slowest of the member pages (≈ 175–260 ms on the server locally, and its
 * size grows with the conversation): its shape streams first on a direct visit, so the page is never
 * blank. Other member pages answer in under 100 ms and have no `loading.tsx` (a Suspense fallback makes
 * React hold the page ≥ 300 ms; between pages, components/shell/navigation-pending.tsx shows a skeleton
 * after 150 ms instead). Measured in docs/PERFORMANCE_BASELINE.md (Mission 28).
 */
export default function Loading() {
  return <ChatSkeleton />;
}
