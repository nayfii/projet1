/**
 * Comparing two versions of an artifact (docs/CHAT_PARITY.md CP-23, step 16.3), with jsdiff (BSD-3-Clause): by word
 * for documents and slides, by line for code and apps, by cell for spreadsheets (their tables read by `parseTables`).
 * Loaded on demand only (the comparison view imports it), run in idle time, bounded: beyond `MAX_COMPARE_CHARS` or a
 * time limit, the comparison says so instead of freezing the page.
 */
import { diffArrays, diffLines, diffWordsWithSpace, type Change } from "diff";
import { parseTables, type ArtifactKind, type SheetTable } from "./parse";

/** Both versions together, at most (a longer pair is not compared in the page). */
export const MAX_COMPARE_CHARS = 200_000;
/** jsdiff gives up after this long and the view says the versions are too different to compare. */
const TIMEOUT_MS = 1_500;

export type TextPart = { value: string; change: "same" | "added" | "removed" };
export type CellPair = { before: string; after: string };
export type RowChange = { change: "same" | "added" | "removed" | "changed"; cells: CellPair[] };
export type TableChange = { header: CellPair[]; rows: RowChange[] };

export type VersionDiff =
  | { as: "same" }
  | { as: "too_large" }
  /** `added` / `removed`: words (documents) or lines (code) */
  | { as: "text"; unit: "word" | "line"; parts: TextPart[]; added: number; removed: number }
  /** `added` / `removed` / `changed`: rows */
  | { as: "table"; tables: TableChange[]; added: number; removed: number; changed: number };

const partOf = (c: Change): TextPart => ({ value: c.value, change: c.added ? "added" : c.removed ? "removed" : "same" });
const words = (text: string) => text.match(/\S+/g)?.length ?? 0;
const lines = (text: string) => text.replace(/\n$/, "").split("\n").length;

/** What changed from `before` to `after`, the way this kind of artifact reads. */
export function compareVersions(kind: ArtifactKind, before: string, after: string, timeout = TIMEOUT_MS): VersionDiff {
  if (before === after) return { as: "same" };
  if (before.length + after.length > MAX_COMPARE_CHARS) return { as: "too_large" };
  if (kind === "sheet") return compareTables(parseTables(before), parseTables(after), timeout);
  const byLine = kind === "code" || kind === "html";
  const changes = byLine
    ? diffLines(before.endsWith("\n") ? before : `${before}\n`, after.endsWith("\n") ? after : `${after}\n`, { timeout })
    : diffWordsWithSpace(before, after, { timeout });
  if (!changes) return { as: "too_large" };
  const parts = changes.map(partOf);
  const count = byLine ? lines : words;
  return {
    as: "text",
    unit: byLine ? "line" : "word",
    parts,
    added: parts.filter((p) => p.change === "added").reduce((n, p) => n + count(p.value), 0),
    removed: parts.filter((p) => p.change === "removed").reduce((n, p) => n + count(p.value), 0),
  };
}

const ROW_KEY = "\u0001";

/** Rows matched by their content; a removed row followed by an added one at the same place is one changed row. */
function compareTable(before: SheetTable | undefined, after: SheetTable | undefined, timeout: number): TableChange | null {
  const width = Math.max(before?.header.length ?? 0, after?.header.length ?? 0);
  const pad = (row: string[] | undefined) => Array.from({ length: width }, (_, i) => row?.[i] ?? "");
  const header = pad(before?.header).map((b, i) => ({ before: b, after: pad(after?.header)[i] }));
  const changes = diffArrays(
    (before?.rows ?? []).map((r) => pad(r).join(ROW_KEY)),
    (after?.rows ?? []).map((r) => pad(r).join(ROW_KEY)),
    { timeout },
  );
  if (!changes) return null;
  const rows: RowChange[] = [];
  const split = (key: string) => key.split(ROW_KEY);
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    const next = changes[i + 1];
    if (c.removed && next?.added) {
      // Rows replaced at the same place: paired one by one, the rest removed or added.
      const pairs = Math.min(c.value.length, next.value.length);
      for (let k = 0; k < pairs; k++) {
        const b = split(c.value[k]);
        const a = split(next.value[k]);
        rows.push({ change: "changed", cells: b.map((v, j) => ({ before: v, after: a[j] })) });
      }
      for (const key of c.value.slice(pairs)) rows.push({ change: "removed", cells: split(key).map((v) => ({ before: v, after: "" })) });
      for (const key of next.value.slice(pairs)) rows.push({ change: "added", cells: split(key).map((v) => ({ before: "", after: v })) });
      i++;
      continue;
    }
    for (const key of c.value) {
      const cells = split(key);
      rows.push({
        change: c.added ? "added" : c.removed ? "removed" : "same",
        cells: cells.map((v) => ({ before: c.added ? "" : v, after: c.removed ? "" : v })),
      });
    }
  }
  return { header, rows };
}

function compareTables(before: SheetTable[], after: SheetTable[], timeout: number): VersionDiff {
  const tables: TableChange[] = [];
  for (let i = 0; i < Math.max(before.length, after.length); i++) {
    const table = compareTable(before[i], after[i], timeout);
    if (!table) return { as: "too_large" };
    tables.push(table);
  }
  const rows = tables.flatMap((t) => t.rows);
  const headerChanged = tables.some((t) => t.header.some((c) => c.before !== c.after));
  const count = (change: RowChange["change"]) => rows.filter((r) => r.change === change).length;
  if (!headerChanged && rows.every((r) => r.change === "same")) return { as: "same" };
  return { as: "table", tables, added: count("added"), removed: count("removed"), changed: count("changed") };
}
