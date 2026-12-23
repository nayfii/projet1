import Link from "next/link";
import { ChevronRightIcon } from "lucide-react";

const ROW = "flex w-full items-center gap-3 px-5 py-3.5 text-left text-[14px] transition-colors hover:bg-accent [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground";

/** One memory that opens its page. */
export function MemoryRow({ href, icon, title, note }: { href: string; icon: React.ReactNode; title: string; note: string }) {
  return (
    <Link href={href} className={ROW}>
      {icon}
      <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{note}</span>
      <ChevronRightIcon />
    </Link>
  );
}

/** Several memories, facts or settings folded into one line, opened in place. */
export function Fold({ icon, title, note, testId, children }: { icon: React.ReactNode; title: string; note: string; testId: string; children: React.ReactNode }) {
  return (
    <details className="group" data-testid={testId}>
      <summary className={`${ROW} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>
        {icon}
        <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{note}</span>
        <ChevronRightIcon className="transition-transform group-open:rotate-90" />
      </summary>
      {children}
    </details>
  );
}
