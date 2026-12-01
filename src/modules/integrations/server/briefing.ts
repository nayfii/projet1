import "server-only";
import type { MemberContext } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { logEvent } from "@/lib/log";
import { PROVIDERS, isProviderId, type DataKind, type ProviderId } from "../providers";
import { providerAvailability, runCapability } from "./access";

/**
 * The home page's "Agenda et e-mails" (Mission 26, scenario G): today's events and the latest e-mails, read
 * through the person's **own** connected mailbox and calendar (never a colleague's or the company's), through
 * the single door (`runCapability`: their connection, the company's switch, the app granted), only for the
 * capabilities registered for the home (`uses` includes "home"). Nothing is stored, nothing goes to a model.
 * Without a connected app it says why, in plain words — never invented events or e-mails.
 */

export type BriefingEntry = { id: string; title: string; at: string | null; meta: string | null; link: string | null };

export type AppsBriefing =
  /** No provider for this kind can be connected here yet (our apps wait for Google's and Microsoft's review). */
  | { state: "unavailable" }
  /** It could be connected, the person has not. */
  | { state: "not_connected" }
  | { state: "ok"; provider: ProviderId; items: BriefingEntry[] }
  | { state: "error"; provider: ProviderId; reason: "expired" | "unreachable" };

/** A slow provider never holds the home's section longer than this. */
export const BRIEFING_TIMEOUT_MS = 4_000;

type Kind = Extract<DataKind, "calendar" | "email">;

/** The read capabilities the home may use for a kind, per provider (from the one registry). */
function homeReads(kind: Kind): { provider: ProviderId; capability: string; app: string }[] {
  return Object.values(PROVIDERS).flatMap((p) => p.capabilities.filter((c) => c.kind === "read" && c.data === kind && c.uses.includes("home")).map((c) => ({ provider: p.id, capability: c.id, app: c.app })));
}

const text = (value: unknown, max: number) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);

function entries(kind: Kind, data: unknown, limit: number): BriefingEntry[] {
  if (!Array.isArray(data)) return [];
  return data.slice(0, limit).flatMap((raw): BriefingEntry[] => {
    if (!raw || typeof raw !== "object") return [];
    const r = raw as Record<string, unknown>;
    const id = text(r.id, 300);
    if (!id) return [];
    const link = text(r.link, 2000);
    return [
      kind === "calendar"
        ? { id, title: text(r.title, 200) ?? "", at: text(r.start, 40), meta: null, link: link && /^https:\/\//i.test(link) ? link : null }
        : { id, title: text(r.subject, 200) ?? "", at: text(r.date, 60), meta: text(r.from, 120), link: link && /^https:\/\//i.test(link) ? link : null },
    ];
  });
}

/** From now to the end of the day in Paris, for the calendar (a day of 23 or 25 hours ends an hour off: harmless). */
export function restOfToday(now: Date): { from: string; to: string } {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const elapsed = ((n("hour") * 60 + n("minute")) * 60 + n("second")) * 1000 + now.getMilliseconds();
  return { from: now.toISOString(), to: new Date(now.getTime() - elapsed + 86_400_000).toISOString() };
}

type Read = { provider: ProviderId; capability: string; app: string; connectionId: string };

/**
 * What our own records already say, per kind (two database reads, no provider asked): nothing to connect here
 * yet, nothing connected by this person, or the connection to read.
 */
async function briefingPlan(ctx: MemberContext): Promise<Record<Kind, Extract<AppsBriefing, { state: "unavailable" | "not_connected" }> | Read>> {
  const supabase = await createClient();
  const [availability, { data: mine }] = await Promise.all([
    providerAvailability(ctx.active.companyId),
    // The person's own active connections only (RLS also limits what they may see).
    supabase.from("integration_connections").select("id, provider, apps, status").eq("company_id", ctx.active.companyId).eq("owner_id", ctx.user.id).eq("status", "active").limit(20),
  ]);
  const ready = new Set(availability.filter((a) => a.ready).map((a) => a.id));
  const plan = (kind: Kind) => {
    const reads = homeReads(kind).filter((r) => ready.has(r.provider));
    if (reads.length === 0) return { state: "unavailable" } as const;
    const pick = reads.flatMap((r) => {
      const c = (mine ?? []).find((m) => m.provider === r.provider && isProviderId(m.provider) && m.apps.includes(r.app));
      return c ? [{ ...r, connectionId: c.id }] : [];
    })[0];
    return pick ?? ({ state: "not_connected" } as const);
  };
  return { calendar: plan("calendar"), email: plan("email") };
}

const settled = (p: AppsBriefing | Read): p is AppsBriefing => "state" in p;

/**
 * The briefing when our own records settle it (no app to read for either kind: none can be connected yet, or the
 * person connected none), so the home page draws it with its first paint; null when a mailbox or a calendar must be
 * asked, which the browser does once the page is shown (`loadAppsBriefingAction`).
 */
export async function settledAppsBriefing(ctx: MemberContext): Promise<Record<Kind, AppsBriefing> | null> {
  const plan = await briefingPlan(ctx);
  return settled(plan.calendar) && settled(plan.email) ? { calendar: plan.calendar, email: plan.email } : null;
}

export async function appsBriefing(ctx: MemberContext, limit = 5): Promise<Record<Kind, AppsBriefing>> {
  const plan = await briefingPlan(ctx);
  const now = new Date();

  const one = async (kind: Kind): Promise<AppsBriefing> => {
    const pick = plan[kind];
    if (settled(pick)) return pick;
    const input = kind === "calendar" ? { ...restOfToday(now), limit } : { query: "", limit };
    const started = performance.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const result = await Promise.race([
      runCapability(ctx, pick.connectionId, pick.capability, input),
      new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), BRIEFING_TIMEOUT_MS);
      }),
    ]).finally(() => clearTimeout(timer));
    if (result === "timeout" || !result.ok) {
      logEvent("warn", "home.briefing", { kind, provider: pick.provider, outcome: result === "timeout" ? "timeout" : result.error, ms: performance.now() - started });
      return { state: "error", provider: pick.provider, reason: result !== "timeout" && result.error === "expired" ? "expired" : "unreachable" };
    }
    return { state: "ok", provider: pick.provider, items: entries(kind, result.data, limit) };
  };

  const [calendar, email] = await Promise.all([one("calendar"), one("email")]);
  return { calendar, email };
}

export type AppsBriefingView = Record<Kind, AppsBriefing & { app: string | null }>;

/** The briefing with each app's name, as the home card shows it. */
export function briefingView(briefing: Record<Kind, AppsBriefing>): AppsBriefingView {
  const named = (b: AppsBriefing) => ({ ...b, app: b.state === "ok" || b.state === "error" ? PROVIDERS[b.provider].name : null });
  return { calendar: named(briefing.calendar), email: named(briefing.email) };
}
