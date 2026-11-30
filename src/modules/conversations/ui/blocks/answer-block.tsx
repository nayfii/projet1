"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { TextQuoteIcon } from "lucide-react";
import { Spinner } from "@/components/ui/form";
import { ArtifactCard, ArtifactMessageContext } from "@/modules/artifacts/ui/artifact-card";
import { estimateDiagramHeight, type Diagram } from "../../blocks/diagram";
import { readBlock, type BlockData, type BlockId } from "../../blocks/registry";
import { Chart } from "../chart";
import { CodeBlock, FoldedCode } from "./code-block";
import { CopyBlock } from "./copy-block";
import { BlockPlaceholder, lazyBlock, type BlockViewProps } from "./lazy-block";

/** A diagram's place while its view loads: the height of the figure it becomes (its caption bar, then the drawing). */
function DiagramPlaceholder({ diagram }: { diagram: Diagram }) {
  const t = useTranslations("chat.blocks");
  return <BlockPlaceholder height={estimateDiagramHeight(diagram) + 37} label={t("diagram.drawing")} className="rounded-xl" />;
}
function FormulaPlaceholder() {
  const t = useTranslations("chat.blocks");
  return <BlockPlaceholder height={44} label={t("formula.drawing")} className="my-3" />;
}
/** An interactive block's place while its view loads (a quiz, flashcards, a form, a calculator…): about its height. */
function StudyPlaceholder({ height }: { height: number }) {
  const t = useTranslations("chat.blocks");
  return <BlockPlaceholder height={height} label={t("preparing")} className="rounded-xl" />;
}
/** The place of a JSON block checked in full in its view (15.3): a base height and so much per item of its lists. */
const sized = (base: number, perItem: number) =>
  function placeholder({ items }: { items: number }) {
    return <StudyPlaceholder height={base + items * perItem} />;
  };

/**
 * The view of each registered answer block (`blocks/registry.ts`). Light views are part of the chat's first load;
 * the others are `lazyBlock(dynamic(() => import(…)))`, shown as their code (or a placeholder that holds their place)
 * until they are loaded, and drawn once only when a conversation opened from our server holds them (`lazy-block.tsx`).
 * A view receives the data the registry's validator returned, never the raw text to execute, and the code
 * block as `children`.
 */
const VIEWS: { [K in BlockId]: React.ComponentType<BlockViewProps<BlockData[K]>> } = {
  chart: ChartView,
  artifact: ArtifactView,
  copy: CopyView,
  hyperframes: FoldedView,
  // The Video Editor's plan: its full check needs zod, which is not part of the chat's first load (heavy: drawn once
  // the page runs, never by the server's page — lazy-block.tsx).
  editplan: lazyBlock(dynamic(() => import("@/modules/render/ui/edit-plan-block")), { heavy: true }),
  // Diagrams (Mermaid) and formulas (KaTeX): their libraries are loaded on demand, never in the chat's first load. A
  // diagram's view is small (Mermaid itself loads when it draws); KaTeX is heavy (lazy-block.tsx).
  mermaid: lazyBlock(dynamic(() => import("./diagram-view")), { placeholder: (diagram) => <DiagramPlaceholder diagram={diagram} /> }),
  math: lazyBlock(dynamic(() => import("./math-view")), { placeholder: () => <FormulaPlaceholder />, heavy: true }),
  // Quizzes and flashcards (15.2): answered in the page, their result posted to the conversation (`block-results.tsx`).
  quiz: lazyBlock(dynamic(() => import("./quiz-view")), {
    placeholder: (quiz) => <StudyPlaceholder height={110 + quiz.questions.reduce((sum, q) => sum + 50 + q.choices.length * 42, 0)} />,
  }),
  flashcards: lazyBlock(dynamic(() => import("./flashcards-view")), { placeholder: () => <StudyPlaceholder height={290} /> }),
  // Forms, calculators, timelines and comparisons (15.3): each its own small chunk (a calculator's parser with it).
  // Each is checked in full there (the first load only sees JSON with its lists).
  form: lazyBlock(dynamic(() => import("./form-view")), { placeholder: sized(130, 80) }),
  calculator: lazyBlock(dynamic(() => import("./calculator-view")), { placeholder: sized(110, 56) }),
  timeline: lazyBlock(dynamic(() => import("./timeline-view")), { placeholder: sized(90, 64) }),
  compare: lazyBlock(dynamic(() => import("./compare-view")), { placeholder: sized(90, 36) }),
  // A block's result is posted by a person (their messages are not drawn as Markdown); one written in an answer
  // stays code. Its own card comes with the blocks that post results (CHAT_PARITY 15.2).
  result: ResultView,
  // A selected passage is in a person's message (`message-item.tsx` draws it); one written in an answer stays code.
  selection: ResultView,
  // The new passage of a selection edit (16.2): while it is written, then the artifact in full replaces it.
  passage: PassageView,
};

function ResultView({ children }: BlockViewProps<BlockData["result"] | BlockData["selection"]>) {
  return <CodeBlock>{children}</CodeBlock>;
}

/**
 * The new passage a model writes for a selected one (16.2). Once the answer is finished our server puts it back in
 * its artifact (a new version, shown as the artifact's card); it stays shown here only when that could not be done.
 */
function PassageView({ data }: BlockViewProps<BlockData["passage"]>) {
  const t = useTranslations("artifacts");
  const live = React.useContext(ArtifactMessageContext)?.live === true;
  return (
    <div data-testid="artifact-passage" className="not-prose my-3 max-w-md rounded-xl border bg-card px-3 py-2.5">
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        {live ? <Spinner className="size-3.5" /> : <TextQuoteIcon className="size-3.5" />}
        {live ? t("passageWriting") : t("passageKept")}
      </p>
      <p className="mt-1.5 line-clamp-6 text-sm whitespace-pre-wrap">{data.text}</p>
    </div>
  );
}

function ChartView({ data }: BlockViewProps<BlockData["chart"]>) {
  return <Chart spec={data} />;
}

/** An artifact (document, spreadsheet, slides, code): a card that opens it in the workspace. */
function ArtifactView({ data }: BlockViewProps<BlockData["artifact"]>) {
  return <ArtifactCard kind={data.kind} raw={data.raw} />;
}

/** Ready-to-send content (email, message, post, prompt…): a card to edit and copy. */
function CopyView({ data }: BlockViewProps<BlockData["copy"]>) {
  return <CopyBlock kind={data.kind} text={data.text} />;
}

/** Motion Design: the animation is previewed under the answer; its code stays available, folded. */
function FoldedView({ children }: BlockViewProps<BlockData["hyperframes"]>) {
  return <FoldedCode>{children}</FoldedCode>;
}

/**
 * A fenced block of an answer: its registered view when its language is known and its validator accepts it
 * (and, for blocks drawn from their whole text, once it is closed), otherwise the code block.
 */
export function AnswerBlockView({
  lang,
  text,
  info,
  closed,
  children,
}: {
  lang: string | null;
  text: string;
  info?: string;
  /** Whether the closing fence is written (undefined: not known, treated as finished). */
  closed?: boolean;
  /** The `<code>` element as the Markdown renderer made it. */
  children: React.ReactNode;
}) {
  const block = readBlock(lang, text, { closed, info });
  if (!block)
    return (
      <CodeBlock lang={lang} text={text} closed={closed}>
        {children}
      </CodeBlock>
    );
  const View = VIEWS[block.id] as React.ComponentType<BlockViewProps<unknown>>;
  return <View data={block.data}>{children}</View>;
}
