import type { ExportKind } from "./export-format";

/** What a page shows of an export: its state, its parts, when it expires (pure: shared by our server and the page). */
export type ExportView = {
  id: string;
  kind: ExportKind;
  status: "running" | "ready" | "failed" | "expired";
  createdAt: string;
  expiresAt: string | null;
  parts: { index: number; size: number }[];
  error: string | null;
};

export function toExportView(
  row: { id: string; kind: string; status: string; created_at: string; expires_at: string | null; files: unknown; error_code: string | null },
  now = Date.now(),
): ExportView {
  const files = Array.isArray(row.files) ? (row.files as { size?: unknown }[]) : [];
  const expired = row.status === "ready" && row.expires_at !== null && Date.parse(row.expires_at) <= now;
  return {
    id: row.id,
    kind: row.kind === "company" ? "company" : "personal",
    status: expired ? "expired" : (row.status as ExportView["status"]),
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    parts: expired ? [] : files.map((f, i) => ({ index: i + 1, size: Number(f.size ?? 0) })),
    error: row.error_code,
  };
}
