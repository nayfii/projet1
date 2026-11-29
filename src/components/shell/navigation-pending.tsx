"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { DURATION } from "@/lib/motion";
import { ChatSkeleton, PageSkeleton } from "@/components/ui/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Feedback while the next page is prepared, without a route `loading.tsx`.
 *
 * A `loading.tsx` shows its skeleton through a Suspense fallback, and React then reveals the page no
 * sooner than 300 ms after that fallback appeared, even when the server answered in 40 ms
 * (PERFORMANCE_BASELINE §4 item 3). Here (both shells):
 * - the menu marks the link's page at once (`useShownPathname`: the current row, the selection lens, the
 *   conversation or client highlighted), as the loading shape's early commit did, so that work is done
 *   while the network works, not when the page arrives;
 * - the page that was there stays until the link has waited `--dur-micro` (150 ms): a fast page simply
 *   replaces it; a slow one (a slow network) gets the same skeleton as before, fading in, in its place
 *   (the old page is unmounted then, as a loading boundary did), so the screen never looks frozen.
 *
 * Only clicks on links to another page of the app are followed (not files, new tabs, downloads, or the
 * same page with other parameters); any change of page ends the wait, and so does a 15 s safety delay
 * (the page that was there then comes back).
 */
type Pending = { from: string; to: string; late: boolean };

/** The page shown, or the one a clicked link is opening. A string: its readers draw again only when it changes. */
const ShownPathContext = React.createContext<string | null>(null);
const PendingContext = React.createContext<Pending | null>(null);

export function NavigationProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [pending, setPending] = React.useState<Pending | null>(null);

  React.useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.("a[href]");
      if (!(anchor instanceof HTMLAnchorElement) || anchor.hasAttribute("download") || (anchor.target && anchor.target !== "_self")) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
      // Files and server routes (attachments, sign-out) are not pages of the app.
      if (/^\/(api|auth)\//.test(url.pathname)) return;
      // After the click has been handled: the link starts loading the page first, then the menu is drawn.
      const next = { from: window.location.pathname, to: url.pathname, late: false };
      window.setTimeout(() => setPending(next), 0);
    };
    // Capture: seen before the link's own handler starts the navigation.
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  // The new page is there (or another one: a redirect): the wait is over, in the same render. The state is
  // cleared a task later: a state update while React prepares the new page kept the skeleton from showing.
  const waiting = pending !== null && pathname === pending.from;
  React.useEffect(() => {
    if (!pending || pathname === pending.from) return;
    const done = window.setTimeout(() => setPending((p) => (p && p.from === pending.from && p.to === pending.to ? null : p)), 0);
    return () => window.clearTimeout(done);
  }, [pathname, pending]);

  React.useEffect(() => {
    if (!pending) return;
    const late = window.setTimeout(() => setPending((p) => (p ? { ...p, late: true } : p)), DURATION.micro * 1000);
    const giveUp = window.setTimeout(() => setPending(null), 15_000);
    return () => {
      window.clearTimeout(late);
      window.clearTimeout(giveUp);
    };
    // Timers per click (a new link clicked meanwhile starts them again).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending?.to, pending?.from]);

  return (
    <ShownPathContext.Provider value={waiting ? pending.to : pathname}>
      <PendingContext.Provider value={waiting ? pending : null}>{children}</PendingContext.Provider>
    </ShownPathContext.Provider>
  );
}

/** For the shells' menus, instead of `usePathname()`: the page shown, or the one a clicked link opens. */
export function useShownPathname(): string {
  return React.useContext(ShownPathContext) ?? "";
}

/** The page area of a shell: the page, or its skeleton once a link has waited 150 ms. */
export function NavigationPending({ children, variant = "app" }: { children: React.ReactNode; variant?: "app" | "studio" }) {
  const pending = React.useContext(PendingContext);
  return pending?.late ? <PendingSkeleton to={pending.to} variant={variant} /> : <>{children}</>;
}

function PendingSkeleton({ to, variant }: { to: string; variant: "app" | "studio" }) {
  if (variant === "studio") {
    return (
      <div className="motion-fade mx-auto w-full max-w-6xl space-y-6 px-4 py-10 sm:px-8" aria-busy>
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-80" />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-28 rounded-2xl" />
          ))}
        </div>
        <Skeleton className="h-72 rounded-2xl" />
      </div>
    );
  }
  if (to === "/chat" || to.startsWith("/chat/")) {
    return (
      <div className="h-[calc(100dvh-3.5rem)] md:h-dvh">
        <ChatSkeleton fade="now" />
      </div>
    );
  }
  return <PageSkeleton fade="now" />;
}
