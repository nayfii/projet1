"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { CodeBlock } from "./code-block";

/** A block's view: its data (from the registry's validator) and the code as written (its text fallback). */
export type BlockViewProps<D> = { data: D; children: React.ReactNode };

/** False on the server and while the page's own HTML is hydrated; true once the page runs. */
const subscribeNever = () => () => undefined;
const useAfterHydration = () =>
  React.useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );

/**
 * A block view loaded on demand: its code, and what it needs (zod, a parser, a library), stays out of the chat's first
 * load. `View` is made with `next/dynamic(() => import(…))` where it is declared (`answer-block.tsx`), so that a page
 * drawn by our server asks for the code of the blocks it shows (a preload link in its HTML, for those kinds only).
 * Until it is there, a block mounted in the page shows as its code — or, with `placeholder`, as a shape that holds its
 * place (a diagram, a formula: no layout shift when it is drawn). If it cannot be loaded or fails, it shows as its
 * code. The loaded view receives the code block as `children`, to show while its data is not usable.
 *
 * A block of a conversation opened from our server is drawn **once** (PERFORMANCE_BASELINE §7.18). With a Suspense
 * boundary of its own, a view whose code was not there yet when the page's HTML was hydrated left that boundary
 * waiting, and any context that changed above it meanwhile (the menu marking the conversation as seen, an
 * animation's presence) made React give up and draw it again: the server's elements removed, the placeholder, then a
 * new view half a second later — a form typed into lost its text. So:
 * - a block drawn by the server has no boundary of its own: if its code is still on its way when the page is
 *   hydrated, the page's hydration waits for it (the code was asked for with the HTML; the page has no boundary
 *   above the chat, so nothing is drawn twice), then the block keeps the server's elements;
 * - a block that appears later (a new answer, earlier messages shown) has its boundary and placeholder, as before;
 * - a `heavy` view (KaTeX, zod: too large to hold the page for) is never drawn by the server: the page and its
 *   hydration show the placeholder, then the view is drawn once the page runs.
 * Which of these a block uses is chosen when it appears: never switched under the person.
 */
export function lazyBlock<D>(View: React.ComponentType<BlockViewProps<D>>, options: { placeholder?: (data: D) => React.ReactNode; heavy?: boolean } = {}): React.ComponentType<BlockViewProps<D>> {
  function LazyBlockView({ data, children }: BlockViewProps<D>) {
    const running = useAfterHydration();
    const [ownBoundary] = React.useState(() => running || Boolean(options.heavy));
    const code = <CodeBlock>{children}</CodeBlock>;
    const fallback = options.placeholder ? options.placeholder(data) : code;
    return (
      <ShowCodeOnError code={code}>
        {!ownBoundary ? (
          <View data={data}>{code}</View>
        ) : (
          <React.Suspense fallback={fallback}>{options.heavy && !running ? fallback : <View data={data}>{code}</View>}</React.Suspense>
        )}
      </ShowCodeOnError>
    );
  }
  return LazyBlockView;
}

/** The shape of a block being drawn: its reserved height, a soft light passing over it (still with reduced motion). */
export function BlockPlaceholder({ height, label, className }: { height: number; label: string; className?: string }) {
  return (
    <div role="status" aria-label={label} className={cn("motion-shimmer my-4 rounded-lg bg-muted", className)} style={{ height }}>
      <span className="sr-only">{label}</span>
    </div>
  );
}

/** The code instead of a view that failed (its file could not be loaded, or it threw while drawing). */
class ShowCodeOnError extends React.Component<{ code: React.ReactNode; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.code : this.props.children;
  }
}
