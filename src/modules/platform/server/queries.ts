import "server-only";
import { readPagesAtOnce } from "@/lib/supabase/pages";
import { createClient } from "@/lib/supabase/server";
import type { ModelTraffic, OperationsHealth, ProviderTest, ProviderTraffic, RenderQueue } from "../health";

/** Rows our console's long lists show at first, and how many more each "Afficher plus" adds (Mission 28 pass 2). */
export const CONSOLE_PAGE = 50;
/** The most rows a console list shows (the search finds the others). */
export const CONSOLE_MAX_SHOWN = 1000;

/** `?shown=` of a console list: a multiple of CONSOLE_PAGE between one page and CONSOLE_MAX_SHOWN. */
export function shownOf(value: string | string[] | undefined): number {
  const n = Number(Array.isArray(value) ? value[0] : value);
  return Number.isFinite(n) ? Math.min(CONSOLE_MAX_SHOWN, Math.max(CONSOLE_PAGE, Math.ceil(n / CONSOLE_PAGE) * CONSOLE_PAGE)) : CONSOLE_PAGE;
}

/** `?q=` of a console list: the search, trimmed and bounded. */
export function queryOf(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : (value ?? "")).trim().slice(0, 100);
}

/**
 * Company metadata only (name, plan, seats, owner email), never content: the newest first, `limit` of them, those
 * whose name or Owner e-mail holds `query`; `total` = how many match. One request: the database filters and pages
 * the list (`platform_companies_page`, over `platform_list_companies`), instead of every company sent to the page.
 */
export async function listCompaniesForPlatform({ query = "", limit = CONSOLE_PAGE }: { query?: string; limit?: number } = {}) {
  const supabase = await createClient();
  const { data } = await supabase.rpc("platform_companies_page", { p_query: query || undefined, p_limit: limit, p_offset: 0 });
  const rows = data ?? [];
  return { rows, total: Number(rows[0]?.total ?? 0) };
}

/** One company's metadata (the same function, filtered by the database's API: one row sent). */
export async function getCompanyForPlatform(companyId: string) {
  const supabase = await createClient();
  const { data } = await supabase.rpc("platform_list_companies").eq("id", companyId).maybeSingle();
  return data ?? null;
}

export async function listPlans() {
  const supabase = await createClient();
  const { data } = await supabase
    .from("plans")
    .select("id, name, description, price_label, monthly_price_per_seat, price_currency, seat_limit, monthly_credits, video_credits, is_default, is_active, created_at")
    .order("created_at");
  return data ?? [];
}

export type PlanRow = Awaited<ReturnType<typeof listPlans>>[number];

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

/**
 * Usage, estimated AI cost and plan price per company over a period (our margin view). Never content. `companyId`:
 * that company's row only (one company's page).
 */
export async function getUsageOverview(from: Date, to: Date, companyId?: string) {
  const supabase = await createClient();
  const args = { p_from: from.toISOString(), p_to: to.toISOString() };
  // One row per company: past the API's 1,000-row limit, the pages are read side by side (ordered on the company id).
  const data = companyId
    ? ((await supabase.rpc("platform_usage_overview", args).eq("company_id", companyId)).data ?? [])
    : await readPagesAtOnce((start, end) => supabase.rpc("platform_usage_overview", args, { count: "exact" }).order("company_id").range(start, end));
  return data.map((r) => ({
    companyId: r.company_id,
    name: r.name,
    status: r.status,
    planName: r.plan_name,
    pricePerSeat: r.price_per_seat === null ? null : Number(r.price_per_seat),
    currency: (r.price_currency === "USD" ? "USD" : "EUR") as "EUR" | "USD",
    seats: num(r.seats_active),
    requests: num(r.requests),
    errors: num(r.errors),
    credits: num(r.credits),
    costUsd: num(r.estimated_cost_usd),
    videoCredits: num(r.video_credits),
    renders: num(r.renders),
  }));
}

export async function getPlatformSettings() {
  const supabase = await createClient();
  const { data } = await supabase.from("platform_settings").select("usd_to_eur, updated_at").maybeSingle();
  return { usdToEur: data?.usd_to_eur === null || data?.usd_to_eur === undefined ? null : Number(data.usd_to_eur), updatedAt: data?.updated_at ?? null };
}

type Row = Record<string, string | number | null>;
const numbers = (rows: unknown) =>
  ((rows ?? []) as Row[]).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v])));

/** One company's usage for our team: per day, model and feature. Never per person, never content. */
export async function getCompanyUsageForPlatform(companyId: string, from: Date, to: Date) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_company_usage", { p_company: companyId, p_from: from.toISOString(), p_to: to.toISOString() });
  if (error || !data) return null;
  const raw = data as { totals: Row; by_model: Row[]; by_feature: Row[]; by_day: Row[]; video: Row };
  const totals = raw.totals;
  return {
    totals: { requests: num(totals.requests), errors: num(totals.errors), credits: num(totals.credits), costUsd: num(totals.estimated_cost_usd), activeUsers: num(totals.active_users) },
    byModel: numbers(raw.by_model) as { model_id: string; provider: string; requests: number; credits: number; estimated_cost_usd: number }[],
    byFeature: numbers(raw.by_feature) as { feature: string; requests: number; credits: number; estimated_cost_usd: number }[],
    byDay: numbers(raw.by_day) as { day: string; requests: number; credits: number; estimated_cost_usd: number }[],
    video: { credits: num(raw.video.credits), renders: num(raw.video.renders) },
  };
}

/** Requests, errors and speed per provider and per model over the last day, and the render queue. Metadata only. */
export async function getProviderHealth() {
  const supabase = await createClient();
  const { data } = await supabase.rpc("platform_provider_health", { p_hours: 24 });
  const raw = (data ?? { providers: [], render: {} }) as { providers: Row[]; models?: Row[]; render: Row };
  const r = raw.render;
  return {
    providers: numbers(raw.providers) as unknown as ProviderTraffic[],
    // Absent before the Mission 09 migration: an empty list.
    models: (numbers(raw.models ?? []) as unknown as ModelTraffic[]).map((m) => ({ ...m, cached_input_tokens: num(m.cached_input_tokens), input_tokens: num(m.input_tokens) })),
    render: {
      queued: num(r.queued),
      running: num(r.running),
      oldest_queued_at: (r.oldest_queued_at as string | null) ?? null,
      last_heartbeat_at: (r.last_heartbeat_at as string | null) ?? null,
      succeeded: num(r.succeeded),
      failed: num(r.failed),
      last_succeeded_at: (r.last_succeeded_at as string | null) ?? null,
    } satisfies RenderQueue,
  };
}

/** The latest live test of each provider, from the platform audit log. */
export async function getLastProviderTests(): Promise<Map<string, ProviderTest>> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("audit_log")
    .select("target_id, metadata, created_at")
    .eq("scope", "platform")
    .eq("action", "provider.tested")
    .order("created_at", { ascending: false })
    .limit(30);
  const tests = new Map<string, ProviderTest>();
  for (const e of data ?? []) {
    if (!e.target_id || tests.has(e.target_id)) continue;
    const m = (e.metadata ?? {}) as { ok?: boolean; code?: string | null; latency_ms?: number | null };
    tests.set(e.target_id, { ok: m.ok === true, code: m.code ?? null, latencyMs: m.latency_ms ?? null, at: e.created_at });
  }
  return tests;
}

/** Workflows, imports, connected apps, latencies: counts only (null on a database without V1.1 yet). */
export async function getOperationsHealth(): Promise<OperationsHealth | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_operations_health", { p_hours: 24 });
  if (error || !data) return null;
  const raw = data as unknown as OperationsHealth;
  const count = (v: unknown) => Number(v ?? 0);
  const ms = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return {
    clock: raw.clock ?? null,
    workflows: { ...raw.workflows, active: count(raw.workflows.active), queued: count(raw.workflows.queued), waiting: count(raw.workflows.waiting), running: count(raw.workflows.running), stuck: count(raw.workflows.stuck), succeeded: count(raw.workflows.succeeded), failed: count(raw.workflows.failed) },
    imports: { analyzing: count(raw.imports.analyzing), started: count(raw.imports.started), done: count(raw.imports.done), stalled: count(raw.imports.stalled) },
    integrations: (raw.integrations ?? []).map((i) => ({ provider: i.provider, active: count(i.active), needs_reconnect: count(i.needs_reconnect), revoked: count(i.revoked) })),
    latency: (raw.latency ?? []).map((l) => ({
      feature: l.feature,
      requests: count(l.requests),
      errors: count(l.errors),
      p50_ms: ms(l.p50_ms),
      p95_ms: ms(l.p95_ms),
      first_token_p50_ms: ms(l.first_token_p50_ms),
      first_token_p95_ms: ms(l.first_token_p95_ms),
    })),
    // Absent before the Mission 08 migration: an empty list.
    stages: (raw.stages ?? []).map((s) => ({ stage: s.stage, requests: count(s.requests), p50_ms: ms(s.p50_ms), p95_ms: ms(s.p95_ms) })),
  };
}
