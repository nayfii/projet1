/**
 * Fenced blocks of a Markdown text (```lang … ```), found line by line: the one scanner of the artifact parser
 * (`artifacts/parse.ts`) and of the message parts (`conversations/parts.ts`). A fence opens with three or more
 * backticks or tildes and closes with a line of the same character, at least as long, holding nothing else; the
 * inside of a block is never read as another block (an example of a block shown in a code block is code). Lines
 * are read trimmed — indentation and list or quote marks are not interpreted —, the tolerance the artifact parser
 * always had.
 */
export type Fence = {
  /** The first word after the opening fence ("" when there is none). */
  lang: string;
  /** The rest of the opening line, after the language (e.g. ` title="…"`). */
  info: string;
  /** The text between the fences, lines joined with "\n" (no final newline). */
  inner: string;
  /** Offsets in the text: from the start of the opening line to the end of the closing one (or of the text). */
  start: number;
  end: number;
  /** False for a block still being written: it runs to the end of the text. */
  closed: boolean;
};

const OPEN = /^(`{3,}|~{3,})\s*([^\s`]*)(.*)$/;

export function fencesIn(markdown: string): Fence[] {
  const fences: Fence[] = [];
  const lines = markdown.split("\n");
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  const bare = (i: number) => lines[i].replace(/\r$/, "").trim();
  for (let i = 0; i < lines.length; i++) {
    const open = OPEN.exec(bare(i));
    // A backtick fence's info string holds no backtick (CommonMark): "```a``" is inline code, not a block.
    if (!open || (open[1][0] === "`" && open[3].includes("`"))) continue;
    const closing = new RegExp(`^${open[1][0] === "`" ? "`" : "~"}{${open[1].length},}\\s*$`);
    let j = i + 1;
    while (j < lines.length && !closing.test(bare(j))) j++;
    const closed = j < lines.length;
    const inner = lines
      .slice(i + 1, closed ? j : lines.length)
      .map((l) => l.replace(/\r$/, ""))
      .join("\n");
    fences.push({
      lang: open[2],
      info: open[3],
      inner: closed ? inner : inner.replace(/\n$/, ""),
      start: starts[i],
      end: closed ? starts[j] + lines[j].replace(/\r$/, "").length : markdown.length,
      closed,
    });
    if (!closed) break; // the rest of the text is inside it
    i = j;
  }
  return fences;
}

/**
 * Whether the fenced block found at [start, end) of `source` (a Markdown parser's positions) has its closing
 * fence. A block still being written runs to the end of the text without one. Indentation and quote marks before
 * the fences are ignored. A display formula (`$$` on its own lines, 15.1) is closed the same way.
 */
export function fenceClosed(source: string, start: number, end: number): boolean {
  const lines = source.slice(start, end).replace(/\s+$/, "").split("\n");
  if (lines.length < 2) return false;
  const bare = (line: string) => line.replace(/^(?:[ \t]*>)*[ \t]*/, "");
  const open = /^(`{3,}|~{3,}|\${2,})/.exec(bare(lines[0]))?.[1];
  const close = /^(`{3,}|~{3,}|\${2,})\s*$/.exec(bare(lines[lines.length - 1]))?.[1];
  return Boolean(open && close && close[0] === open[0] && close.length >= open.length);
}
