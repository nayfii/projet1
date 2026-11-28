import { afterEach, describe, expect, it, vi } from "vitest";
import fr from "../../messages/fr.json";
import en from "../../messages/en.json";
import { PROVIDERS } from "@/modules/integrations/providers";
import { appUrlIssue, cleanClientId, cleanClientSecret, CONFIGURABLE_PROVIDERS, declaredScopes, PROVIDER_SETUP } from "@/modules/integrations/setup";
import { classifyProbe, probeClient } from "@/modules/integrations/server/oauth";
import { pickClient } from "@/modules/integrations/server/clients";
import { openClientSecret, openToken, sealClientSecret, sealToken } from "@/modules/integrations/server/crypto";

/** Plugins (our console): the helpers our team's setup relies on, without a database or a network. */

const client = { clientId: "client-123", clientSecret: "secret-456" };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("which app Cendr uses", () => {
  it("takes our console's app first, then the environment's, else none", () => {
    const env = { clientId: "env-id", clientSecret: "env-secret" };
    expect(pickClient(client, env)).toEqual({ ...client, source: "console" });
    expect(pickClient(null, env)).toEqual({ ...env, source: "env" });
    expect(pickClient({ clientId: "half", clientSecret: "" }, env)).toEqual({ ...env, source: "env" });
    expect(pickClient(null, null)).toBeNull();
  });
});

describe("the setup check reads only the provider's error code", () => {
  it.each([
    [400, { error: "invalid_grant", error_description: "Bad Request" }, "ok"],
    [200, { ok: false, error: "invalid_code" }, "ok"],
    [401, { error: "invalid_client" }, "client_refused"],
    [400, { error: "unauthorized_client", error_description: "AADSTS700016: Application not found" }, "client_refused"],
    [200, { ok: false, error: "invalid_client_id" }, "client_refused"],
    [200, { ok: false, error: "bad_client_secret" }, "client_refused"],
    [401, null, "client_refused"],
    [200, { ok: false, error: "bad_redirect_uri" }, "redirect_refused"],
    [400, { error: "redirect_uri_mismatch" }, "redirect_refused"],
    [503, { error: "temporarily_unavailable" }, "unreachable"],
    [400, { error: "something_new" }, "unexpected"],
    [200, { access_token: "?" }, "unexpected"],
  ])("HTTP %i %j → %s", (status, body, expected) => {
    expect(classifyProbe(status, body)).toBe(expected);
  });

  it("sends the same request as a real exchange, with a made-up code, each provider its own way", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400, headers: { "Content-Type": "application/json" } });
    });
    expect(await probeClient(PROVIDERS.google, client, "https://app.test/api/integrations/google/callback")).toBe("ok");
    const google = new URLSearchParams(String(calls[0].init.body));
    expect(calls[0].url).toBe("https://oauth2.googleapis.com/token");
    expect(google.get("client_id")).toBe("client-123");
    expect(google.get("client_secret")).toBe("secret-456");
    expect(google.get("code")).toMatch(/^cendr-setup-check-/);
    expect(google.get("code_verifier")?.length).toBeGreaterThanOrEqual(43);
    expect(google.get("redirect_uri")).toBe("https://app.test/api/integrations/google/callback");

    await probeClient(PROVIDERS.notion, client, "https://app.test/api/integrations/notion/callback");
    const notion = calls[1];
    expect((notion.init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from("client-123:secret-456").toString("base64")}`);
    expect(JSON.parse(String(notion.init.body))).toMatchObject({ grant_type: "authorization_code" });
    expect(String(notion.init.body)).not.toContain("secret-456");
    expect(JSON.parse(String(notion.init.body)).code_verifier).toBeUndefined();
  });

  it("a provider that does not answer is 'unreachable', never 'ok'", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("fetch failed");
    });
    expect(await probeClient(PROVIDERS.slack, client, "https://app.test/cb")).toBe("unreachable");
  });
});

describe("what our console shows to register Cendr", () => {
  it("covers every provider that can be connected, with a portal and its steps in both languages", () => {
    expect(CONFIGURABLE_PROVIDERS.map((p) => p.id)).toEqual(["google", "microsoft", "slack", "notion", "canva"]);
    for (const p of CONFIGURABLE_PROVIDERS) {
      const setup = PROVIDER_SETUP[p.id]!;
      expect(setup.portalUrl).toMatch(/^https:\/\//);
      for (const messages of [fr, en]) {
        const steps = messages.platformPlugins.steps[p.id as keyof typeof messages.platformPlugins.steps] as Record<string, string>;
        expect(Object.keys(steps)).toEqual(Array.from({ length: setup.steps }, (_, i) => `s${i + 1}`));
        expect(messages.platformPlugins.portal).toHaveProperty(p.id);
        expect(messages.integrations.provider[p.id as keyof typeof messages.integrations.provider]).toHaveProperty("tagline");
      }
    }
  });

  it("lists every permission Cendr may ask, so registering once is enough", () => {
    expect(declaredScopes(PROVIDERS.google)).toEqual([
      "openid",
      "email",
      "profile",
      "https://www.googleapis.com/auth/gmail.readonly",
      "https://www.googleapis.com/auth/gmail.compose",
      "https://www.googleapis.com/auth/calendar.events",
      "https://www.googleapis.com/auth/drive.readonly",
    ]);
    expect(declaredScopes(PROVIDERS.microsoft)).toContain("ChannelMessage.Send");
    expect(declaredScopes(PROVIDERS.notion)).toEqual([]);
  });

  it("warns about an app address the providers would refuse", () => {
    expect(appUrlIssue("https://app.cendr.fr")).toBeNull();
    expect(appUrlIssue("http://localhost:3000")).toBe("local");
    expect(appUrlIssue("http://app.cendr.fr")).toBe("not_https");
    expect(appUrlIssue("not a url")).toBe("invalid");
  });

  it("accepts client ids and secrets as pasted, and refuses spaces inside or control characters", () => {
    expect(cleanClientId("  123-abc.apps.googleusercontent.com \n")).toBe("123-abc.apps.googleusercontent.com");
    expect(cleanClientId("has space")).toBeNull();
    expect(cleanClientId("")).toBeNull();
    expect(cleanClientId("x".repeat(301))).toBeNull();
    expect(cleanClientSecret(" GOCSPX-abc~def_123 ")).toBe("GOCSPX-abc~def_123");
    expect(cleanClientSecret("a\u0000b")).toBeNull();
  });
});

describe("sealing client secrets", () => {
  it("uses its own key: a sealed secret cannot be opened as a token, nor a token as a secret", () => {
    vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", "unit-test-key-0123456789-abcdefghijkl");
    const secret = sealClientSecret("GOCSPX-real-secret");
    expect(secret).toMatch(/^v1\./);
    expect(secret).not.toContain("GOCSPX");
    expect(openClientSecret(secret)).toBe("GOCSPX-real-secret");
    expect(() => openToken(secret)).toThrow();
    expect(() => openClientSecret(sealToken("access-token"))).toThrow();
  });

  it("refuses to seal without the encryption key", () => {
    vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", "");
    expect(() => sealClientSecret("x")).toThrow(/INTEGRATIONS_ENCRYPTION_KEY/);
  });
});
