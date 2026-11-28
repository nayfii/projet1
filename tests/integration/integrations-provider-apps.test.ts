import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createCompany, createUser, makePlatformAdmin, sql, type TestUser } from "../helpers/supabase";
import type { MemberContext } from "@/lib/auth/guards";

/**
 * Plugins (CLAUDE.md §12): the OAuth app our team registers with each provider, entered in our console
 * and kept in `integration_provider_apps`, against the real database and RLS.
 *
 * - Nobody signed in reads or writes the table, our team included; only our server does, for platform
 *   admins (the guard below answers from the real `platform_admins` table).
 * - The secret is sealed before it is written and never comes back from the server.
 * - Our console's app takes precedence over the environment's; removing it falls back to the environment.
 *
 * Providers simulated at the network level: Slack's token endpoint for "Vérifier". Notion and Canva are
 * used for the precedence (no network needed: the connect route only builds the consent address).
 * Company "Prisme": Owner and a member. Our team: Pat.
 */

const KEY = "provider-apps-test-key-0123456789-abcdef";
vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", KEY);
vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.test");
vi.stubEnv("NOTION_OAUTH_CLIENT_ID", "notion-from-env");
vi.stubEnv("NOTION_OAUTH_CLIENT_SECRET", "notion-env-secret");
vi.stubEnv("SLACK_OAUTH_CLIENT_ID", "");
vi.stubEnv("SLACK_OAUTH_CLIENT_SECRET", "");
vi.stubEnv("CANVA_OAUTH_CLIENT_ID", "");
vi.stubEnv("CANVA_OAUTH_CLIENT_SECRET", "");

const state = vi.hoisted(() => ({
  user: null as null | { id: string; email: string },
  member: null as null | Record<string, unknown>,
  client: null as unknown,
  slackAnswer: { ok: false, error: "invalid_code" } as Record<string, unknown>,
  slackStatus: 200,
  tokenRequests: [] as { url: string; body: string; headers: Record<string, string> }[],
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => state.client }));
vi.mock("@/lib/auth/guards", async () => {
  const { sql: query } = await import("../helpers/supabase");
  return {
    memberOrNull: async () => state.member,
    // As the real guard: our team only (the platform_admins table), never a customer.
    platformAdminOrNull: async () => {
      if (!state.user) return null;
      const rows = await query("select 1 from public.platform_admins where user_id = $1", [state.user.id]);
      return rows.length ? { user: state.user, isPlatformAdmin: true, profile: { fullName: null } } : null;
    },
  };
});

const realFetch = globalThis.fetch;

const { saveProviderAppAction, removeProviderAppAction, checkProviderAppAction } = await import("@/modules/integrations/server/provider-app-actions");
const { pluginsSetupOverview } = await import("@/modules/integrations/server/provider-apps");
const { oauthClientFor } = await import("@/modules/integrations/server/clients");
const { providerAvailability } = await import("@/modules/integrations/server/access");
const { GET: connect } = await import("@/app/api/integrations/[provider]/connect/route");

let owner: TestUser, member: TestUser, pat: TestUser;
let company: string;
const TOUCHED = ["slack", "notion", "canva"];

function as(user: TestUser, role: "owner" | "member" = "member") {
  state.user = { id: user.id, email: user.email };
  state.member = { user: { id: user.id, email: user.email }, active: { companyId: company, role, adminScopes: [] }, profile: { fullName: null } } as unknown as Record<string, unknown>;
  state.client = user.client;
}

const params = (provider: string) => ({ params: Promise.resolve({ provider }) }) as never;
const rows = () => sql<{ provider: string; client_id: string; client_secret: string; check_result: string | null }>("select provider, client_id, client_secret, check_result from public.integration_provider_apps order by provider");

/** Where the connect button sends the Owner for a single-app provider (the consent address, or back with an error). */
async function consentFor(provider: string) {
  as(owner, "owner");
  const res = await connect(new Request(`https://app.test/api/integrations/${provider}/connect?scope=personal`), params(provider));
  return new URL(res.headers.get("location")!);
}

beforeAll(async () => {
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("https://slack.com/api/oauth.v2.access")) {
      state.tokenRequests.push({ url, body: String(init?.body ?? ""), headers: (init?.headers ?? {}) as Record<string, string> });
      return new Response(JSON.stringify(state.slackAnswer), { status: state.slackStatus, headers: { "Content-Type": "application/json" } });
    }
    return realFetch(input, init);
  });
  await sql("delete from public.integration_provider_apps where provider = any($1)", [TOUCHED]);
  [owner, member, pat] = await Promise.all([createUser("pa-owner", "Owner"), createUser("pa-member", "Member"), createUser("pa-pat", "Pat")]);
  company = await createCompany(owner, "Prisme");
  await makePlatformAdmin(pat);
});

afterAll(async () => {
  await sql("delete from public.integration_provider_apps where provider = any($1)", [TOUCHED]);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("our team saves a provider's app from our console", () => {
  it("refuses customers (Owner, member) and saves for our team, the secret sealed", async () => {
    as(owner, "owner");
    expect(await saveProviderAppAction({ provider: "slack", clientId: "111.222", clientSecret: "slack-secret-value" })).toEqual({ ok: false, error: "forbidden" });
    as(member);
    expect(await saveProviderAppAction({ provider: "slack", clientId: "111.222", clientSecret: "slack-secret-value" })).toEqual({ ok: false, error: "forbidden" });
    expect(await rows()).toEqual([]);

    as(pat);
    expect(await saveProviderAppAction({ provider: "slack", clientId: "111.222", clientSecret: "slack-secret-value" })).toEqual({ ok: true });
    const [row] = await rows();
    expect(row).toMatchObject({ provider: "slack", client_id: "111.222" });
    expect(row.client_secret).toMatch(/^v1\./);
    expect(row.client_secret).not.toContain("slack-secret-value");
  });

  it("validates what is pasted: a known provider, a client id without spaces, a secret the first time", async () => {
    as(pat);
    expect(await saveProviderAppAction({ provider: "hubspot", clientId: "x", clientSecret: "y" })).toEqual({ ok: false, error: "validation" });
    expect(await saveProviderAppAction({ provider: "slack", clientId: "has space", clientSecret: "y" })).toEqual({ ok: false, error: "validation" });
    expect(await saveProviderAppAction({ provider: "canva", clientId: "OC-canva" })).toEqual({ ok: false, error: "secret_required" });
    // An existing app keeps its secret when the field is left empty.
    const before = (await rows())[0].client_secret;
    expect(await saveProviderAppAction({ provider: "slack", clientId: "111.222", clientSecret: "" })).toEqual({ ok: true });
    expect((await rows())[0].client_secret).toBe(before);
  });

  it("is a table nobody signed in can read or write, our team included", async () => {
    for (const user of [owner, member, pat]) {
      const read = await user.client.from("integration_provider_apps").select("*");
      expect(read.data ?? []).toEqual([]);
      expect(read.error?.code).toBe("42501");
      const insert = await user.client.from("integration_provider_apps").insert({ provider: "canva", client_id: "x", client_secret: "v1.a.b.c" });
      expect(insert.error).not.toBeNull();
      const update = await user.client.from("integration_provider_apps").update({ client_id: "stolen" }).eq("provider", "slack");
      expect(update.error).not.toBeNull();
      await user.client.from("integration_provider_apps").delete().eq("provider", "slack");
    }
    expect((await rows()).map((r) => [r.provider, r.client_id])).toEqual([["slack", "111.222"]]);
  });

  it("shows our team the client id and the date only: the secret never comes back", async () => {
    as(owner, "owner");
    expect(await pluginsSetupOverview()).toBeNull();
    as(pat);
    const overview = (await pluginsSetupOverview())!;
    const slack = overview.providers.find((p) => p.id === "slack")!;
    expect(slack).toMatchObject({ source: "console", redirectUri: "https://app.test/api/integrations/slack/callback", saved: { clientId: "111.222", unreadable: false } });
    expect(slack.scopes).toEqual(["channels:read", "channels:history", "chat:write"]);
    const sealed = (await rows())[0].client_secret;
    const sent = JSON.stringify(overview);
    expect(sent).not.toContain("slack-secret-value");
    expect(sent).not.toContain(sealed);
    expect(overview.providers.map((p) => p.id)).toEqual(["google", "microsoft", "slack", "notion", "canva"]);
  });

  it("logs each change in our platform log, without any value", async () => {
    const logs = await sql<{ action: string; target_id: string; metadata: Record<string, unknown> }>(
      "select action, target_id, metadata from public.audit_log where scope = 'platform' and target_type = 'integration_provider' and actor_id = $1 order by id",
      [pat.id],
    );
    expect(logs.map((l) => l.action)).toEqual(["integration_app.saved", "integration_app.saved"]);
    expect(logs[0]).toMatchObject({ target_id: "slack", metadata: { provider: "slack", created: true, secret_changed: true } });
    expect(logs[1].metadata).toMatchObject({ created: false, secret_changed: false, client_id_changed: false });
    expect(JSON.stringify(logs)).not.toMatch(/slack-secret-value|111\.222/);
  });
});

describe("customers connect with our console's app", () => {
  it("a provider set up only in our console is ready for customers, with its client id at the consent screen", async () => {
    const slack = (await providerAvailability(company)).find((a) => a.id === "slack")!;
    expect(slack).toMatchObject({ ready: true, reason: null });
    const to = await consentFor("slack");
    expect(to.origin + to.pathname).toBe("https://slack.com/oauth/v2/authorize");
    expect(to.searchParams.get("client_id")).toBe("111.222");
    expect(to.toString()).not.toContain("slack-secret-value");
  });

  it("our console's app takes precedence over the environment's; removing it falls back to the environment", async () => {
    expect((await consentFor("notion")).searchParams.get("client_id")).toBe("notion-from-env");
    as(pat);
    expect(await saveProviderAppAction({ provider: "notion", clientId: "notion-from-console", clientSecret: "notion-console-secret" })).toEqual({ ok: true });
    expect(await oauthClientFor("notion")).toEqual({ clientId: "notion-from-console", clientSecret: "notion-console-secret", source: "console" });
    expect((await consentFor("notion")).searchParams.get("client_id")).toBe("notion-from-console");

    as(owner, "owner");
    expect(await removeProviderAppAction({ provider: "notion" })).toEqual({ ok: false, error: "forbidden" });
    as(pat);
    expect(await removeProviderAppAction({ provider: "notion" })).toEqual({ ok: true });
    expect(await removeProviderAppAction({ provider: "notion" })).toEqual({ ok: false, error: "not_found" });
    expect((await consentFor("notion")).searchParams.get("client_id")).toBe("notion-from-env");
    expect((await oauthClientFor("notion"))?.source).toBe("env");
  });

  it("a provider set up nowhere stays closed (no consent address)", async () => {
    expect((await providerAvailability(company)).find((a) => a.id === "canva")).toMatchObject({ ready: false, reason: "not_configured" });
    expect((await consentFor("canva")).search).toBe("?error=not_configured");
  });

  it("a secret sealed with another key is unreadable: that app is not used, our console says so", async () => {
    as(pat);
    vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", "another-key-entirely-0123456789-abcdefgh");
    try {
      expect(await oauthClientFor("slack")).toBeNull();
      const slack = (await pluginsSetupOverview())!.providers.find((p) => p.id === "slack")!;
      expect(slack).toMatchObject({ source: null, saved: { unreadable: true } });
    } finally {
      vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", KEY);
    }
    expect((await oauthClientFor("slack"))?.clientId).toBe("111.222");
  });
});

describe("Vérifier, without anyone's account", () => {
  it("asks the token endpoint with our app and reads only the outcome", async () => {
    as(member);
    expect(await checkProviderAppAction({ provider: "slack" })).toEqual({ ok: false, error: "forbidden" });

    as(pat);
    state.tokenRequests = [];
    state.slackAnswer = { ok: false, error: "invalid_code" };
    const ok = await checkProviderAppAction({ provider: "slack" });
    expect(ok).toEqual({ ok: true, data: { source: "console", keyConfigured: true, appUrlIssue: null, endpoint: "ok" } });
    expect(state.tokenRequests).toHaveLength(1);
    const body = new URLSearchParams(state.tokenRequests[0].body);
    expect(body.get("client_id")).toBe("111.222");
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("redirect_uri")).toBe("https://app.test/api/integrations/slack/callback");
    expect((await rows())[0].check_result).toBe("ok");

    state.slackAnswer = { ok: false, error: "bad_client_secret" };
    expect(await checkProviderAppAction({ provider: "slack" })).toMatchObject({ ok: true, data: { endpoint: "client_refused" } });
    expect((await rows())[0].check_result).toBe("client_refused");
    state.slackAnswer = { ok: false, error: "invalid_code" };
  });

  it("says when nothing is set up rather than pretending", async () => {
    as(pat);
    const before = state.tokenRequests.length;
    expect(await checkProviderAppAction({ provider: "canva" })).toMatchObject({ ok: true, data: { source: null, endpoint: null } });
    expect(state.tokenRequests.length).toBe(before);
  });
});

describe("the customers' page", () => {
  it("shows a provider our team set up as ready to connect, and nothing of its app", async () => {
    const { integrationsPageData } = await import("@/modules/integrations/server/queries");
    as(owner, "owner");
    const data = await integrationsPageData(state.member as unknown as MemberContext);
    expect(data.availability.find((a) => a.id === "slack")).toMatchObject({ ready: true });
    expect(JSON.stringify(data)).not.toMatch(/111\.222|slack-secret-value|v1\./);
  });
});
