"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { SearchIcon } from "lucide-react";
import { useActionTransition } from "@/lib/action-client";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { Spinner } from "./form";
import { Input } from "./input";

/**
 * A long list our server reads page by page (our console's companies, usage, team: Mission 28 pass 2). Its search
 * and "Afficher plus" are kept in the address (`q`, `shown`), so the server sends only the rows shown — thousands of
 * rows drawn at once took seconds to draw again after any change. Labels come from the page (server translations).
 */
function useListParams() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  // The network-safe transition (src/lib/action-client.ts): a dropped connection is said, the list stays as it was.
  const [pending, startTransition] = useActionTransition();
  const go = (change: (next: URLSearchParams) => void, mode: "push" | "replace") => {
    const next = new URLSearchParams(params);
    change(next);
    const url = next.size ? `${pathname}?${next}` : pathname;
    startTransition(() => (mode === "push" ? router.push(url, { scroll: false }) : router.replace(url, { scroll: false })));
  };
  return { go, pending };
}

/** The list's search: sent to the server a quarter of a second after the last key (the list then shows what matches). */
export function ListSearch({ value, label, className }: { value: string; label: string; className?: string }) {
  const { go, pending } = useListParams();
  const [text, setText] = React.useState(value);
  const latest = React.useRef(go);
  React.useEffect(() => {
    latest.current = go;
  });
  React.useEffect(() => {
    const q = text.trim();
    if (q === value) return;
    const timer = window.setTimeout(
      () =>
        latest.current((next) => {
          if (q) next.set("q", q);
          else next.delete("q");
          next.delete("shown");
        }, "replace"),
      250,
    );
    return () => window.clearTimeout(timer);
  }, [text, value]);
  return (
    <div className={cn("relative max-w-sm", className)}>
      <SearchIcon aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={label} aria-label={label} className="pl-9 pr-9" />
      {pending ? <Spinner className="absolute top-1/2 right-3 -translate-y-1/2 text-muted-foreground" /> : null}
    </div>
  );
}

/** Under a list that has more rows: how many are shown, and a button for the next `step` (the button keeps the keyboard). */
export function ListMore({ shown, step, summary, label, className }: { shown: number; step: number; summary: string; label: string; className?: string }) {
  const { go, pending } = useListParams();
  return (
    <div className={cn("flex items-center justify-between gap-3 border-t px-4 py-2.5 text-[13px] text-muted-foreground", className)}>
      <span>{summary}</span>
      <Button
        variant="ghost"
        size="sm"
        aria-busy={pending || undefined}
        onClick={() => {
          if (!pending) go((next) => next.set("shown", String(shown + step)), "push");
        }}
      >
        {pending ? <Spinner /> : null}
        {label}
      </Button>
    </div>
  );
}
