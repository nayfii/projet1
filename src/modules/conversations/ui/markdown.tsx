"use client";

import * as React from "react";
import ReactMarkdown, { type Components, type Options } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";
import { linkAppCitations, linkCitations } from "@/modules/memory/citations";
import { MAY_HOLD_MATH } from "../blocks/math";
import { AnswerBlockView } from "./blocks/answer-block";
import { fenceIsClosed, rehypeClosedFences } from "./blocks/closed-fences";

const REMARK_PLUGINS = [remarkGfm];
const REHYPE_PLUGINS = [rehypeClosedFences];

type MathSupport = import("./blocks/math-view").MathSupport & { remarkPlugins: NonNullable<Options["remarkPlugins"]> };
let mathSupport: MathSupport | null = null;
let loadingMath: Promise<MathSupport> | null = null;

/**
 * Formulas (CHAT_PARITY CP-07): the maths reader and KaTeX are loaded the first time an answer holds `$$`, `\(` or `\[`
 * (`blocks/math.ts`), then kept; until they are there, the answer shows the formula's text.
 */
function useMathSupport(wanted: boolean): MathSupport | null {
  const [, setLoaded] = React.useState(false);
  React.useEffect(() => {
    if (!wanted || mathSupport) return;
    let active = true;
    (loadingMath ??= import("./blocks/math-view").then((m) => (mathSupport = { ...m.mathSupport, remarkPlugins: [...REMARK_PLUGINS, m.mathSupport.remarkPlugin] }))).then(
      () => active && setLoaded(true),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [wanted]);
  return wanted ? mathSupport : null;
}

/**
 * AI answers rendered as Markdown. Raw HTML in the text is never rendered (react-markdown's default),
 * so a model cannot inject markup or scripts into the page. Fenced blocks of a registered language (a chart,
 * an artifact, a ready-to-send card, a diagram…) are drawn by their view (`blocks/registry.ts`,
 * `ui/blocks/answer-block.tsx`); formulas by KaTeX once loaded (`useMathSupport`).
 */
function MarkdownView({ children, className, onCite, onCiteApp }: { children: string; className?: string; onCite?: (position: number) => void; onCiteApp?: (n: number) => void }) {
  // "[S1]" citations become small badges that open the Source Proof; "[A1]" ones the item read from an app.
  const sourced = onCite ? linkCitations(children) : children;
  const cited = onCiteApp ? linkAppCitations(sourced) : sourced;
  const math = useMathSupport(MAY_HOLD_MATH.test(cited));
  const content = math ? math.normalise(cited) : cited;
  const withCitations = React.useMemo<Components>(
    () => ({
      ...components,
      a: ({ href, title, children: label }) => {
        const app = href?.match(/^#app-(\d+)$/);
        if (app && onCiteApp) {
          return (
            <button type="button" onClick={() => onCiteApp(Number(app[1]))} className="mx-0.5 inline-flex h-4 min-w-4 -translate-y-px items-center justify-center rounded bg-muted px-1 align-middle text-[10px] font-semibold leading-none text-foreground hover:bg-accent">
              {`A${app[1]}`}
            </button>
          );
        }
        const cite = href?.match(/^#source-(\d+)$/);
        if (cite && onCite) {
          return (
            <button
              type="button"
              onClick={() => onCite(Number(cite[1]))}
              className="mx-0.5 inline-flex h-4 min-w-4 -translate-y-px items-center justify-center rounded bg-brand-soft px-1 align-middle text-[10px] font-semibold leading-none text-brand hover:bg-brand hover:text-brand-foreground"
            >
              {cite[1]}
            </button>
          );
        }
        return components.a ? (components.a as (p: { href?: string; title?: string; children?: React.ReactNode }) => React.ReactNode)({ href, title, children: label }) : null;
      },
    }),
    [onCite, onCiteApp],
  );
  const withMath = React.useMemo<Components>(() => (math ? { ...withCitations, ...math.components } : withCitations), [math, withCitations]);
  return (
    <div className={cn("markdown text-[15px] leading-7", className)}>
      <ReactMarkdown remarkPlugins={math ? math.remarkPlugins : REMARK_PLUGINS} rehypePlugins={REHYPE_PLUGINS} components={withMath}>
        {content}
      </ReactMarkdown>
    </div>
  );
}

/**
 * Memoised: an answer is parsed again only when its text changes (not when the person types, or when
 * another answer streams). Parsing Markdown is the costliest part of drawing a conversation.
 */
export const Markdown = React.memo(MarkdownView);

/** The fence language of a `<code>` element ("language-chart" → "chart"). */
const languageOf = (className: unknown) => /(?:^|[\s,])language-(\S+?)(?=$|[\s,])/.exec(String(className ?? ""))?.[1] ?? null;

const components: Components = {
  // Images in an answer are never loaded: a planted instruction could otherwise make the AI write an
  // image whose address carries restored values to an outside server. Its description is shown instead.
  img: ({ alt }) => (alt ? <span className="italic text-muted-foreground">{alt}</span> : null),
  a: ({ href, title, children }) => (
    <a href={href} title={title} target="_blank" rel="noopener noreferrer nofollow">
      {children}
    </a>
  ),
  pre: ({ children, node }) => {
    const code = node?.children[0];
    const element = code?.type === "element" && code.tagName === "code" ? code : null;
    const text = element ? element.children.map((c) => (c.type === "text" ? c.value : "")).join("") : "";
    const info = (element?.data as { meta?: string } | undefined)?.meta ?? "";
    return (
      <AnswerBlockView lang={languageOf(element?.properties.className)} text={text} info={info} closed={fenceIsClosed(node)}>
        {children}
      </AnswerBlockView>
    );
  },
  table: ({ children }) => (
    <div className="my-4 overflow-x-auto rounded-lg border">
      <table>{children}</table>
    </div>
  ),
};
