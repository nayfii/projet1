/**
 * Diagrams in answers (docs/CHAT_PARITY.md CP-09, step 15.1): a ```mermaid block — flowchart, sequence diagram, mind
 * map, org chart (a top-down flowchart), Gantt, timeline… — drawn by Mermaid in the page, loaded on demand
 * (`ui/blocks/diagram-view.tsx`). This is the block's validator, pure and light (the chat's first load):
 *
 * - bounded size (Mermaid parses the text on the main thread);
 * - configuration removed: `%%{init: …}%%` directives and a front matter's settings could change how Mermaid runs
 *   (its security level, its theme, styles). Only the front matter's title is kept, for the diagram's name. Our view
 *   sets the configuration (strict security level, the theme's colours); Mermaid also refuses those keys from a
 *   diagram (`secure`) — a second barrier;
 * - a known diagram type on the first line, else the block stays code (Mermaid's full parse runs in the view: a
 *   diagram it refuses stays code too).
 */

export const DIAGRAM_LIMIT = 20_000;

/** Diagram types by their first word; each kind names the diagram for screen readers. */
const TYPES: Record<string, DiagramKind> = {
  flowchart: "flowchart",
  graph: "flowchart",
  sequencediagram: "sequence",
  mindmap: "mindmap",
  gantt: "gantt",
  timeline: "timeline",
  classdiagram: "class",
  statediagram: "state",
  "statediagram-v2": "state",
  erdiagram: "er",
  journey: "journey",
  pie: "pie",
  quadrantchart: "quadrant",
  gitgraph: "git",
  "xychart-beta": "chart",
  "sankey-beta": "chart",
  "block-beta": "other",
  requirementdiagram: "other",
  kanban: "other",
};
export const DIAGRAM_KINDS = ["flowchart", "sequence", "mindmap", "gantt", "timeline", "class", "state", "er", "journey", "pie", "quadrant", "git", "chart", "other"] as const;
export type DiagramKind = (typeof DIAGRAM_KINDS)[number];

export type Diagram = {
  /** The diagram's text as Mermaid will read it (directives and front matter removed). */
  text: string;
  kind: DiagramKind;
  /** Its own title, when it gives one (`accTitle:`, a Gantt's or timeline's `title`, the front matter's). */
  title: string | null;
};

/** The drawing's height before it is drawn (px): what its placeholder reserves, so that nothing moves when it arrives. */
export const estimateDiagramHeight = (diagram: Diagram) => Math.min(420, Math.max(180, diagram.text.split("\n").length * 30));

const DIRECTIVE = /%%\{[\s\S]*?\}%%/g;
const FRONT_MATTER = /^\s*---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/;

/** A ```mermaid block's inside, checked (null: it stays code). */
export function readDiagram(inner: string): Diagram | null {
  if (!inner.trim() || inner.length > DIAGRAM_LIMIT) return null;
  let text = inner.replace(/\r\n/g, "\n");
  let title: string | null = null;
  const front = FRONT_MATTER.exec(text);
  if (front) {
    title = /^title:\s*(.+)$/m.exec(front[1])?.[1].trim().replace(/^["']|["']$/g, "") || null;
    text = text.slice(front[0].length);
  }
  text = text.replace(DIRECTIVE, "");
  const lines = text.split("\n");
  const first = lines.findIndex((line) => line.trim() && !line.trim().startsWith("%%"));
  if (first < 0) return null;
  const word = lines[first].trim().split(/[\s;{]/)[0].toLowerCase();
  const kind = TYPES[word];
  if (!kind) return null;
  const own = /^\s*(?:accTitle\s*:|title\s+)(.+)$/m.exec(lines.slice(first + 1).join("\n"))?.[1].trim();
  return { text: lines.slice(first).join("\n").trim(), kind, title: (own || title)?.slice(0, 120) ?? null };
}
