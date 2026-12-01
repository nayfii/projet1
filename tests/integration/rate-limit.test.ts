import { beforeAll, describe, expect, it, vi } from "vitest";
import { formRequest } from "../helpers/http";
import { addMember, anonClient, createCompany, createUser, sql, type TestUser } from "../helpers/supabase";

/**
 * Mission 06: per-person rate limits on the AI routes (docs/SECURITY.md §1 "Rate limits"), against the
 * real database: one counter per person and kind of request, counted with the person's own session,
 * the same limits on every route that shares a kind, a clear refusal (429, seconds to wait), the first
 * refusal of a window in the company's activity log (no content), nothing reaching a provider.
 */
vi.stubEnv("AI_FAKE_PROVIDER", "true");
const state = vi.hoisted(() => ({ member: null as null | Record<string, unknown>, client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => state.client }));
vi.mock("@/lib/auth/guards", () => ({ memberOrNull: async () => state.member }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: () => undefined }));

const { RATE_LIMITS } = await import("@/modules/usage/rate-limits");
const { takeRateLimit } = await import("@/modules/usage/server/rate-limit");
const { POST: dictation } = await import("@/app/api/dictation/route");
const { POST: clean } = await import("@/app/api/dictation/clean/route");
const { POST: detect } = await import("@/app/api/hide/detect/route");
const { runWorkflowAction } = await import("@/modules/workflows/server/actions");
const { copilotAction } = await import("@/modules/workflows/server/copilot");

let owner: TestUser, alice: TestUser, bob: TestUser;
let company: string;

const who = (user: TestUser) => ({ companyId: company, userId: user.id });
function as(user: TestUser) {
  state.member = { user: { id: user.id, email: user.email }, active: { companyId: company, role: "member", adminScopes: [] }, profile: { fullName: null } };
  state.client = user.client;
}
/** Not across a window's end: the counts below all fall in the same minute. */
async function sameWindow() {
  if (new Date().getSeconds() >= 57) await new Promise((r) => setTimeout(r, 4000));
}
/** The person's `bucket` already full for the current window (as if they had just sent that many). */
async function fill(user: TestUser, bucket: keyof typeof RATE_LIMITS) {
  const { max, windowSeconds } = RATE_LIMITS[bucket];
  await sql(
    `insert into public.rate_limit_counters (user_id, bucket, window_start, hits)
     values ($1, $2, to_timestamp(floor(extract(epoch from now()) / $3) * $3), $4)
     on conflict (user_id, bucket) do update set window_start = excluded.window_start, hits = excluded.hits`,
    [user.id, bucket, windowSeconds, max],
  );
}
const blockedLog = (user: TestUser) =>
  sql<{ n: number }>("select count(*)::int as n from public.audit_log where company_id = $1 and actor_id = $2 and action = 'ai.request_blocked' and metadata->>'reason' = 'rate_limited'", [company, user.id]);

beforeAll(async () => {
  [owner, alice, bob] = await Promise.all([createUser("rl-owner"), createUser("rl-alice"), createUser("rl-bob")]);
  company = await createCompany(owner, "Cadence Co");
  await addMember(owner, company, alice);
  await addMember(owner, company, bob);
});

describe("the shared limiter", () => {
  it("lets a person through up to the limit, then refuses with the seconds to wait; logs the first refusal once", async () => {
    await sameWindow();
    const { max, windowSeconds } = RATE_LIMITS.copilot;
    for (let i = 0; i < max; i++) expect(await takeRateLimit("copilot", who(alice), alice.client)).toEqual({ ok: true });
    const refused = await takeRateLimit("copilot", who(alice), alice.client);
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.retryAfter).toBeGreaterThanOrEqual(1);
    expect(refused.retryAfter).toBeLessThanOrEqual(windowSeconds);
    expect(await takeRateLimit("copilot", who(alice), alice.client)).toMatchObject({ ok: false });
    expect((await blockedLog(alice))[0].n).toBe(1);
  });

  it("counts each person and each kind of request apart", async () => {
    await sameWindow();
    await fill(alice, "workflow_run");
    expect(await takeRateLimit("workflow_run", who(alice), alice.client)).toMatchObject({ ok: false });
    expect(await takeRateLimit("workflow_run", who(bob), bob.client)).toEqual({ ok: true });
    expect(await takeRateLimit("hide_detect", who(alice), alice.client)).toEqual({ ok: true });
  });

  it("starts again in a new window, in place (one row per person and kind)", async () => {
    await sql("update public.rate_limit_counters set window_start = window_start - interval '1 hour' where user_id = $1 and bucket = 'workflow_run'", [alice.id]);
    expect(await takeRateLimit("workflow_run", who(alice), alice.client)).toEqual({ ok: true });
    const rows = await sql<{ hits: number }>("select hits from public.rate_limit_counters where user_id = $1 and bucket = 'workflow_run'", [alice.id]);
    expect(rows).toEqual([{ hits: 1 }]);
  });

  it("only counts for the signed-in person; nobody reads the counters", async () => {
    const { error } = await anonClient().rpc("take_rate_limit", { p_bucket: "chat", p_max: 1, p_window_seconds: 60 });
    expect(error).not.toBeNull();
    const { data, error: readError } = await alice.client.from("rate_limit_counters").select("*");
    expect(readError !== null || (data ?? []).length === 0).toBe(true);
  });
});

describe("the AI routes refuse clearly once the limit is reached", () => {
  it("dictation (both routes share one count): 429 with Retry-After, before any audio is read", async () => {
    await sameWindow();
    as(bob);
    await fill(bob, "dictation");
    const form = new FormData();
    form.append("audio", new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3])], { type: "audio/webm" }), "d.webm");
    const refused = await dictation(await formRequest("http://localhost/api/dictation", form));
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect(await refused.json()).toMatchObject({ ok: false, error: "rate_limited" });
    const cleaned = await clean(new Request("http://localhost/api/dictation/clean", { method: "POST", body: JSON.stringify({ text: "euh le devis est prêt", locale: "fr" }) }));
    expect(cleaned.status).toBe(429);
    const usage = await sql("select id from public.usage_events where user_id = $1 and feature = 'dictation'", [bob.id]);
    expect(usage).toEqual([]);
  });

  it("chat (messages, Regenerate, apps, images, Confronter): 429 before anything is saved or sent", async () => {
    await sameWindow();
    as(bob);
    const { POST: chat } = await import("@/app/api/chat/route");
    const { data: conversation } = await bob.client.from("conversations").insert({ company_id: company }).select("id").single();
    await fill(bob, "chat");
    const refused = await chat(new Request("http://localhost/api/chat", { method: "POST", body: JSON.stringify({ conversationId: conversation!.id, modelChoice: "auto", message: { content: "Bonjour", attachmentIds: [] } }) }));
    expect(refused.status).toBe(429);
    const body = (await refused.json()) as { error: string; retryAfter: number };
    expect(body.error).toBe("rate_limited");
    expect(body.retryAfter).toBe(Number(refused.headers.get("retry-after")));
    expect(await sql("select id from public.messages where conversation_id = $1", [conversation!.id])).toEqual([]);
  });

  it("Hide's live detection", async () => {
    await sameWindow();
    as(bob);
    await fill(bob, "hide_detect");
    const refused = await detect(new Request("http://localhost/api/hide/detect", { method: "POST", body: JSON.stringify({ text: "FR76 3000 6000 0112 3456 7890 189" }) }));
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ error: "rate_limited" });
  });

  it("a workflow's test run and the copilot: the action answers rate_limited with the seconds", async () => {
    await sameWindow();
    as(bob);
    const [{ id: workflow }] = await sql<{ id: string }>("insert into public.workflows (company_id, owner_id, name) values ($1, $2, 'Cadence') returning id", [company, bob.id]);
    await fill(bob, "workflow_run");
    const run = await runWorkflowAction({ id: workflow, mode: "test" });
    expect(run).toMatchObject({ ok: false, error: "rate_limited" });
    expect(Number((run as { fields?: { retryAfter?: string } }).fields?.retryAfter)).toBeGreaterThanOrEqual(1);
    expect(await sql("select id from public.workflow_runs where workflow_id = $1", [workflow])).toEqual([]);
    await fill(bob, "copilot");
    expect(await copilotAction({ workflowId: workflow, graph: { nodes: [], edges: [] }, message: "Ajoute une étape" })).toMatchObject({ ok: false, error: "rate_limited" });
  });
});
