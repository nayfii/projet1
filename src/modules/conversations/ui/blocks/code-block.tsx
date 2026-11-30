"use client";

import * as React from "react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { ArtifactMessageContext } from "@/modules/artifacts/ui/artifact-card";
import { whenIdle } from "./idle";

type Highlighter = typeof import("./highlight");
let highlighter: Highlighter | null = null;
let loading: Promise<Highlighter> | null = null;
const loadHighlighter = () =>
  (loading ??= import("./highlight").then((m) => {
    highlighter = m;
    return m;
  }));

/** Languages that are not code: never highlighted (nor is a block that names none). */
const PLAIN = new Set(["text", "txt", "plain", "plaintext", "output", "log", "csv", "tsv", "math", "mermaid", "result"]);

/**
 * Highlighting for a closed code block that names its language (CHAT_PARITY CP-06): once the answer is written, in idle
 * time, with the highlighter loaded on demand (`highlight.ts`); kept per text, so a block highlighted once is
 * highlighted at once when drawn again. Until then (and for an unknown language) the code is plain.
 */
function useHighlight(lang: string | null | undefined, text: string | undefined, closed: boolean | undefined): string | null {
  const live = React.useContext(ArtifactMessageContext)?.live === true;
  const wanted = Boolean(lang && text && !PLAIN.has(lang)) && closed !== false && !live;
  const [html, setHtml] = React.useState<{ key: string; html: string | null } | null>(null);
  const key = `${lang}\u0000${text}`;
  const ready = wanted && highlighter ? highlighter.highlighted(lang!, text!) : undefined;
  React.useEffect(() => {
    if (!wanted || ready !== undefined) return;
    let active = true;
    const cancel = whenIdle(() => {
      void loadHighlighter().then(
        (m) => active && setHtml({ key, html: m.highlightCode(lang!, text!) }),
        () => undefined,
      );
    });
    return () => {
      active = false;
      cancel();
    };
  }, [wanted, ready, key, lang, text]);
  if (!wanted) return null;
  if (ready !== undefined) return ready;
  return html?.key === key ? html.html : null;
}

/** A code block of an answer, with a copy button (and every block's text fallback). */
export function CodeBlock({ children, lang, text, closed }: { children: React.ReactNode; lang?: string | null; text?: string; closed?: boolean }) {
  const t = useTranslations("chat");
  const ref = React.useRef<HTMLPreElement>(null);
  const [copied, setCopied] = React.useState(false);
  const html = useHighlight(lang, text?.replace(/\n$/, ""), closed);
  return (
    <div className="group relative my-4">
      {/* Reachable with the keyboard, so a long line can be scrolled with the arrow keys (WCAG 2.1.1). */}
      <pre ref={ref} tabIndex={0} className="overflow-x-auto rounded-lg border bg-muted/60 p-4 font-mono text-[13px] leading-6">
        {html !== null ? <code className={`hljs language-${lang}`} dangerouslySetInnerHTML={{ __html: html }} /> : children}
      </pre>
      <button
        type="button"
        aria-label={t("copyCode")}
        onClick={async () => {
          await navigator.clipboard.writeText(ref.current?.innerText ?? "");
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
        className="absolute right-2 top-2 flex size-7 items-center justify-center rounded-md border bg-card text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
      >
        {copied ? <CheckIcon className="motion-pop size-3.5" /> : <CopyIcon className="size-3.5" />}
      </button>
    </div>
  );
}

/** Code kept available under the answer, folded (a Motion Design composition: its preview is what matters). */
export function FoldedCode({ children }: { children: React.ReactNode }) {
  const t = useTranslations("render");
  return (
    <details className="my-3 rounded-lg border px-3 py-2 text-[13px]">
      <summary className="cursor-pointer text-muted-foreground hover:text-foreground">{t("code")}</summary>
      <CodeBlock>{children}</CodeBlock>
    </details>
  );
}
