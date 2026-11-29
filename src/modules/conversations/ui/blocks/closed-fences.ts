import { fenceClosed } from "../../blocks/registry";

type HastNode = {
  type: string;
  tagName?: string;
  position?: { start: { offset?: number }; end: { offset?: number } };
  data?: Record<string, unknown>;
  children?: HastNode[];
};

/**
 * Rehype plugin of the chat's Markdown: marks each code block (`pre`) with whether its closing fence is written yet
 * (`data.closed`), from the answer's own text, so a block still being written is not drawn by an entry that waits
 * for its end (`blocks/registry.ts`, `whileWriting`).
 */
export function rehypeClosedFences() {
  return (tree: HastNode, file: { value?: unknown }) => {
    const source = typeof file.value === "string" ? file.value : String(file.value ?? "");
    const walk = (node: HastNode) => {
      for (const child of node.children ?? []) {
        if (child.type !== "element") continue;
        if (child.tagName === "pre") {
          const start = child.position?.start.offset;
          const end = child.position?.end.offset;
          if (start !== undefined && end !== undefined) child.data = { ...child.data, closed: fenceClosed(source, start, end) };
        } else walk(child);
      }
    };
    walk(tree);
  };
}

/** What the plugin wrote on a `pre` element: true / false, or undefined when the text gave no positions. */
export const fenceIsClosed = (node: { data?: unknown } | undefined): boolean | undefined => {
  const closed = (node?.data as { closed?: unknown } | undefined)?.closed;
  return typeof closed === "boolean" ? closed : undefined;
};
