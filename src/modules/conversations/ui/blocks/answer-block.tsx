"use client";

import type * as React from "react";
import { ArtifactCard } from "@/modules/artifacts/ui/artifact-card";
import { readBlock, type BlockData, type BlockId } from "../../blocks/registry";
import { Chart } from "../chart";
import { CodeBlock, FoldedCode } from "./code-block";
import { CopyBlock } from "./copy-block";
import { lazyBlock, type BlockViewProps } from "./lazy-block";

/**
 * The view of each registered answer block (`blocks/registry.ts`). Light views are part of the chat's first load;
 * a heavy one is `lazyBlock(() => import(…))`, shown as its code until it is loaded. A view receives the data the
 * registry's validator returned, never the raw text to execute, and the code block as `children`.
 */
const VIEWS: { [K in BlockId]: React.ComponentType<BlockViewProps<BlockData[K]>> } = {
  chart: ChartView,
  artifact: ArtifactView,
  copy: CopyView,
  hyperframes: FoldedView,
  // The Video Editor's plan: its full check needs zod, which is not part of the chat's first load.
  editplan: lazyBlock(() => import("@/modules/render/ui/edit-plan-block")),
  // A block's result is posted by a person (their messages are not drawn as Markdown); one written in an answer
  // stays code. Its own card comes with the blocks that post results (CHAT_PARITY 15.2).
  result: ResultView,
};

function ResultView({ children }: BlockViewProps<BlockData["result"]>) {
  return <CodeBlock>{children}</CodeBlock>;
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
  if (!block) return <CodeBlock>{children}</CodeBlock>;
  const View = VIEWS[block.id] as React.ComponentType<BlockViewProps<unknown>>;
  return <View data={block.data}>{children}</View>;
}
