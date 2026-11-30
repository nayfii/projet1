import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import { fenceClosed } from "@/modules/conversations/blocks/fences";
import { mathAsCode } from "@/modules/conversations/blocks/math";
import { exportForm, readBlock, TABLE_LANGUAGES, type ExportOptions } from "@/modules/conversations/blocks/registry";

/**
 * An AI answer (Markdown) as simple blocks, the common ground of the Word, PDF, CSV and Excel exports.
 * Citation marks ([S1]) are dropped. Fenced blocks of a registered language take their export form from the
 * answer blocks' registry (`conversations/blocks/registry.ts`): a chart becomes the table of its data, an
 * artifact block (````artifact-sheet …) its content as the artifact's own export reads it, a diagram its source, a
 * formula its LaTeX, a form a printable form, a timeline its list, a comparison its table, a calculator its inputs and
 * formulas (with their results when our server builds the file: `server/blocks.ts`); the others stay code.
 */

export type Inline = { text: string; bold?: boolean; italic?: boolean; code?: boolean };
export type Block =
  | { type: "heading"; level: number; inlines: Inline[] }
  | { type: "paragraph"; inlines: Inline[] }
  | { type: "list"; ordered: boolean; items: Inline[][] }
  | { type: "table"; header: string[]; rows: string[][] }
  | { type: "code"; text: string }
  | { type: "quote"; inlines: Inline[] }
  | { type: "rule" };

type Node = {
  type: string;
  value?: string;
  depth?: number;
  ordered?: boolean;
  lang?: string | null;
  meta?: string | null;
  position?: { start: { offset?: number }; end: { offset?: number } };
  children?: Node[];
};

const CITATION = /\s?\[S\d{1,2}\]/g;

function inlines(node: Node, style: Omit<Inline, "text"> = {}): Inline[] {
  switch (node.type) {
    case "text":
      return [{ text: (node.value ?? "").replace(CITATION, ""), ...style }];
    case "inlineCode":
      return [{ text: node.value ?? "", ...style, code: true }];
    case "strong":
      return (node.children ?? []).flatMap((c) => inlines(c, { ...style, bold: true }));
    case "emphasis":
      return (node.children ?? []).flatMap((c) => inlines(c, { ...style, italic: true }));
    case "break":
      return [{ text: "\n", ...style }];
    default:
      return (node.children ?? []).flatMap((c) => inlines(c, style));
  }
}

export const plain = (parts: Inline[]) => parts.map((p) => p.text).join("").trim();

/** A fenced block: its form from the answer blocks' registry, or its code. */
function codeBlocks(node: Node, source: string, options: ExportOptions): Block[] {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  const closed = start !== undefined && end !== undefined ? fenceClosed(source, start, end) : undefined;
  const block = readBlock(node.lang, node.value ?? "", { closed, info: node.meta ?? "" });
  const form = block ? exportForm(block, options) : { as: "code" as const, text: node.value ?? "" };
  switch (form.as) {
    case "code":
      return [{ type: "code", text: form.text }];
    case "table":
      return [
        ...(form.title ? [{ type: "paragraph" as const, inlines: [{ text: form.title, bold: true }] }] : []),
        { type: "table", header: form.header, rows: form.rows },
        ...(form.note ? [{ type: "paragraph" as const, inlines: [{ text: form.note }] }] : []),
      ];
    case "markdown": {
      const content = markdownToBlocks(form.body, options);
      const titled = !form.title || content[0]?.type === "heading";
      return titled ? content : [{ type: "heading", level: 2, inlines: [{ text: form.title }] }, ...content];
    }
  }
}

function toBlocks(node: Node, source: string, options: ExportOptions): Block[] {
  switch (node.type) {
    case "heading":
      return [{ type: "heading", level: node.depth ?? 1, inlines: inlines(node) }];
    case "paragraph":
      return [{ type: "paragraph", inlines: inlines(node) }];
    case "list":
      return [
        {
          type: "list",
          ordered: Boolean(node.ordered),
          // A list item's paragraphs are joined; nested lists are flattened into the item.
          items: (node.children ?? []).map((item) => (item.children ?? []).flatMap((c, i) => [...(i > 0 ? [{ text: " " }] : []), ...inlines(c)])),
        },
      ];
    case "table": {
      const [head, ...rows] = (node.children ?? []).map((row) => (row.children ?? []).map((cell) => plain(inlines(cell))));
      return head ? [{ type: "table", header: head, rows }] : [];
    }
    case "code":
      return codeBlocks(node, source, options);
    case "blockquote":
      return [{ type: "quote", inlines: (node.children ?? []).flatMap((c) => inlines(c)) }];
    case "thematicBreak":
      return [{ type: "rule" }];
    default:
      return (node.children ?? []).flatMap((c) => toBlocks(c, source, options));
  }
}

/** The Markdown reader, built once (each answer drawn reads its own: a processor per call cost 15–25 % of a parse). */
const reader = unified().use(remarkParse).use(remarkGfm).freeze();

export function markdownToBlocks(answer: string, options: ExportOptions = {}): Block[] {
  // A formula ($$…$$, \(…\), \[…\]) goes into the file as its LaTeX, in code: Word and PDF draw no formula, and its
  // text would otherwise lose its backslashes and underscores to Markdown.
  const markdown = mathAsCode(answer);
  const tree = reader.parse(markdown) as Node;
  return (tree.children ?? []).flatMap((c) => toBlocks(c, markdown, options)).filter((b) => !(b.type === "paragraph" && !plain(b.inlines)));
}

export const tablesOf = (blocks: Block[]) => blocks.filter((b): b is Extract<Block, { type: "table" }> => b.type === "table");

/**
 * Whether an answer has a table (or a chart) to export as CSV or Excel: exactly what the export
 * route finds (a quick look first, the full reading only when a table may be there).
 */
const TABLE_BLOCK = new RegExp(`\`\`\`(?:${TABLE_LANGUAGES.join("|")})\\s*\\n`);

export function hasTable(markdown: string): boolean {
  if (!/^\s*\|.+\|\s*\n\s*\|[\s:|-]+\|/m.test(markdown) && !TABLE_BLOCK.test(markdown)) return false;
  return tablesOf(markdownToBlocks(markdown)).length > 0;
}

/** A number as it should go into a spreadsheet cell ("1 234,50 €" → 1234.5), or null if it is text. */
export function cellNumber(value: string): number | null {
  const v = value.replace(/[\s  ]/g, "").replace(/[€$£%]$/, "").replace(/^[€$£]/, "");
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (/^-?\d{1,3}(\.\d{3})*,\d+$/.test(v) || /^-?\d+,\d+$/.test(v)) return Number(v.replace(/\./g, "").replace(",", "."));
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(v)) return Number(v.replace(/,/g, ""));
  return null;
}
