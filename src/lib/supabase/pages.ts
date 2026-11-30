/**
 * The database API returns at most this many rows per request (`max_rows` in supabase/config.toml,
 * the same on the hosted project). A query without a range silently stops there (docs/ARCHITECTURE.md
 * §A6 R2): any list that can grow past it is read page by page, or bounded on purpose.
 */
export const API_MAX_ROWS = 1000;

type Page<T> = PromiseLike<{ data: T[] | null; error: unknown }>;

/** A page could not be read and the caller asked for all or nothing (`strict`). */
export class PageReadError extends Error {
  readonly code: string | null;
  constructor(code: string | null) {
    super("page_read_failed");
    this.code = code;
  }
}

/**
 * Every row of a query, page after page (`range(from, to)`), up to `max` rows. The query must be
 * ordered on a unique key so that pages neither overlap nor skip a row. A failed page ends the read
 * with the rows already read, as a single unranged query returned `data ?? []` before — or, with
 * `strict` (a data export: never a silently partial file), throws `PageReadError`.
 */
export async function readPages<T>(page: (from: number, to: number) => Page<T>, options: { pageSize?: number; max?: number; strict?: boolean } = {}): Promise<T[]> {
  const size = Math.max(1, Math.min(options.pageSize ?? API_MAX_ROWS, API_MAX_ROWS));
  const max = options.max ?? Number.POSITIVE_INFINITY;
  const rows: T[] = [];
  while (rows.length < max) {
    const from = rows.length;
    const wanted = Math.min(size, max - from);
    const { data, error } = await page(from, from + wanted - 1);
    if (options.strict && (error || !data)) throw new PageReadError((error as { code?: string } | null)?.code ?? null);
    if (error || !data) break;
    rows.push(...data);
    if (data.length < wanted) break;
  }
  return rows;
}

type CountedPage<T> = PromiseLike<{ data: T[] | null; error: unknown; count?: number | null }>;

/**
 * Every row of a query asked with `count: "exact"`: the first page says how many there are, then the other pages are
 * read side by side instead of one after another (our console's usage over thousands of companies: five requests of a
 * function that reads them all, ≈ 60 ms each). Same order and contract as `readPages` (a failed page ends the read).
 */
export async function readPagesAtOnce<T>(page: (from: number, to: number) => CountedPage<T>): Promise<T[]> {
  const first = await page(0, API_MAX_ROWS - 1);
  if (first.error || !first.data) return [];
  const total = first.count ?? first.data.length;
  if (first.data.length < API_MAX_ROWS || total <= API_MAX_ROWS) return first.data;
  const starts: number[] = [];
  for (let from = API_MAX_ROWS; from < total; from += API_MAX_ROWS) starts.push(from);
  const rest = await Promise.all(starts.map((from) => page(from, from + API_MAX_ROWS - 1)));
  const rows = [...first.data];
  for (const r of rest) {
    if (r.error || !r.data) break;
    rows.push(...r.data);
  }
  return rows;
}
