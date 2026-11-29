import { PageSkeleton } from "@/components/ui/page-skeleton";

/**
 * One of our console's slow pages (its data takes ≈ 160–200 ms on the server locally): its shape streams
 * first on a direct visit. Fast pages have no `loading.tsx` (a Suspense fallback makes React hold the page
 * ≥ 300 ms); between pages, components/shell/navigation-pending.tsx shows a skeleton after 150 ms.
 */
export default function Loading() {
  return <PageSkeleton />;
}
