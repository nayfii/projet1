"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { CodeBlock } from "./code-block";

/** A block's view: its data (from the registry's validator) and the code as written (its text fallback). */
export type BlockViewProps<D> = { data: D; children: React.ReactNode };

/**
 * A block view loaded on demand (`React.lazy`): its code, and what it needs (zod, a parser, a library), stays out
 * of the chat's first load. Until it is there, the block shows as its code — or, with `placeholder`, as a shape that
 * holds its place (a diagram, a formula: no layout shift when it is drawn). If it cannot be loaded or fails, it shows
 * as its code. The loaded view receives the code block as `children`, to show while its data is not usable.
 */
export function lazyBlock<D>(
  load: () => Promise<{ default: React.ComponentType<BlockViewProps<D>> }>,
  options: { placeholder?: (data: D) => React.ReactNode } = {},
): React.ComponentType<BlockViewProps<D>> {
  const View = React.lazy(load);
  function LazyBlockView({ data, children }: BlockViewProps<D>) {
    const code = <CodeBlock>{children}</CodeBlock>;
    return (
      <ShowCodeOnError code={code}>
        <React.Suspense fallback={options.placeholder ? options.placeholder(data) : code}>
          <View data={data}>{code}</View>
        </React.Suspense>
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
