import { afterEach, describe, expect, it, vi } from "vitest";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import { CAPABILITIES, capabilityDescriptor, chatCapabilities, CENDR_CAPABILITIES, sensitivityOf } from "@/modules/integrations/capabilities";
import { citedApps, MAX_OFFERED, selectCapabilities } from "@/modules/integrations/chat";
import { PROVIDER_LIST, PROVIDERS } from "@/modules/integrations/providers";
import { CAPABILITY_INPUTS, checkInput, toolSignature } from "@/modules/integrations/server/inputs";
import { EXECUTORS } from "@/modules/integrations/server/executors";
import { APP_TOOL_DEFINITION, appendTurnSection, appSection, formatResult, offersFor, type ChatConnection } from "@/modules/integrations/server/chat-tools";
import { simulatedIntegrationsEnabled } from "@/lib/env";
import { NODES } from "@/modules/workflows/nodes";
import { TOOL_CAPABILITIES } from "@/modules/agents/definitions";
import { appToolKinds } from "@/modules/agents/autonomy";
import { TURN_CONTEXT_TITLE } from "@/modules/conversations/system-prompt";
import { createAiSdkProvider } from "@/modules/providers/server/ai-sdk-adapter";
import type { ChatEvent, ChatTools } from "@/modules/providers/types";
import { estimateTokens } from "@/modules/providers/tokens";

/**
 * Mission 18 — one tool registry for apps, connected apps and workflow nodes, and the chat's dynamic
 * selection. Pure rules; the rights, Hide and the database are covered by tests/integration/chat-plugins.test.ts.
 */

afterEach(() => vi.unstubAllEnvs());

describe("one registry", () => {
  it("every connected-app capability has one input schema and one executor; nothing else runs", () => {
    for (const p of PROVIDER_LIST) {
      for (const c of p.capabilities) {
        expect(CAPABILITY_INPUTS[c.id], c.id).toBeDefined();
        expect(EXECUTORS[p.id]?.run[c.id], c.id).toBeTypeOf("function");
        expect(c.id.startsWith(`${c.app}.`), c.id).toBe(true);
        expect(p.apps.some((a) => a.id === c.app), c.id).toBe(true);
        // A read never has a sensitivity; a write that sends nothing (a draft) may have none.
        if (c.kind === "read") expect(c.sensitivity).toBeNull();
      }
    }
    const integrationIds = PROVIDER_LIST.flatMap((p) => p.capabilities.map((c) => c.id));
    expect(Object.keys(CAPABILITY_INPUTS).sort()).toEqual([...integrationIds].sort());
    expect(new Set(CAPABILITIES.map((c) => c.id)).size).toBe(CAPABILITIES.length);
  });

  it("workflow nodes read their sensitivity from the registry: the same values as before, never written by hand", () => {
    const sensitive = Object.fromEntries(NODES.filter((n) => n.sensitivity).map((n) => [n.type, n.sensitivity]));
    expect(sensitive).toEqual({
      "action.email_send": "external_message",
      "action.slack_post": "publish",
      "action.teams_post": "publish",
      "action.notion_page": "modify",
      "action.calendar_event": "external_message",
      "action.memory_entry": "modify",
    });
    for (const node of NODES) {
      for (const id of [...Object.values(node.capabilities ?? {}), ...(node.capability ? [node.capability] : [])]) {
        const d = capabilityDescriptor(id);
        expect(d, `${node.type} → ${id}`).toBeDefined();
        // A node that sends through Gmail or Outlook does the same either way.
        expect(sensitivityOf([id]) ?? null, `${node.type} → ${id}`).toEqual(node.sensitivity ?? null);
        // Reads feed triggers and app steps; writes feed actions.
        expect(d!.kind === "write", `${node.type} → ${id}`).toBe(node.category === "action");
        if (d!.provider !== "cendr") expect(d!.uses).toContain("workflow");
      }
    }
  });

  it("an app's tools are registered capabilities too: Cendr's own, or connected apps' by kind of data (Mission 23)", () => {
    for (const tool of TOOL_CAPABILITIES) {
      if (!tool.startsWith("apps.")) {
        expect(CENDR_CAPABILITIES.find((c) => c.id === `cendr.${tool}`)?.usesApp, tool).toBe(true);
        continue;
      }
      // Each kind reaches capabilities the chat may offer: at least a read, from a provider that is built.
      const kind = appToolKinds([tool])[0];
      const reached = chatCapabilities().filter((c) => c.data === kind);
      expect(reached.some((c) => c.kind === "read"), tool).toBe(true);
    }
  });

  it("the chat may offer reads and writes of the built providers only; catalogue entries beyond P0 have none", () => {
    expect(chatCapabilities().every((c) => c.provider !== "cendr" && c.uses.includes("chat"))).toBe(true);
    for (const p of PROVIDER_LIST.filter((p) => p.status === "soon")) {
      expect(p.capabilities, p.id).toEqual([]);
      expect(p.oauth, p.id).toBeNull();
    }
    // A company mailbox or calendar stays inside the workflows it serves.
    expect(chatCapabilities().filter((c) => c.shared && (c.data === "email" || c.data === "calendar"))).toEqual([]);
  });
});

describe("input schemas", () => {
  it("one schema validates the call and tells a model how to make it, in one compact line", () => {
    expect(toolSignature("gmail.search")).toBe("{query?: string ≤200 (words to search; empty: the latest), limit?: integer 1–25}");
    expect(toolSignature("slack.post")).toBe("{channel: string ≤50 (channel id), text: string ≤30000}");
    expect(toolSignature("gmail.send")).toBe("{to: email[] (recipients' e-mail addresses), subject: string ≤250, body: string ≤20000 (plain text)}");
    expect(toolSignature("canva.create")).toContain('type?: "doc"|"presentation"|"whiteboard"');
    expect(checkInput("slack.post", { channel: "C1" })).toEqual({ ok: false, fields: ["text"] });
    expect(checkInput("gmail.search", {})).toEqual({ ok: true, value: { query: "", limit: 10 } });
  });
});

describe("dynamic selection", () => {
  const all = chatCapabilities();
  const ids = (text: string) => selectCapabilities(text, all);

  it("offers what the message points at: reads always, writes only when it asks to send, post or create", () => {
    expect(ids("Résume mes derniers e-mails")).toEqual(expect.arrayContaining(["gmail.search", "outlook.search"]));
    expect(ids("Résume mes derniers e-mails")).not.toContain("gmail.send");
    expect(ids("Envoie un mail à Paul pour confirmer")).toEqual(expect.arrayContaining(["gmail.send", "gmail.draft"]));
    expect(ids("Qu'est-ce que j'ai à l'agenda demain ?")).toEqual(expect.arrayContaining(["calendar.events", "outlook_calendar.events"]));
    expect(ids("Publie le compte rendu sur #general")).toEqual(expect.arrayContaining(["slack.post"]));
    expect(ids("Cherche le contrat dans Notion")).toContain("notion.search");
  });

  it("offers nothing for a message that needs no app, and never more than a few", () => {
    expect(ids("Bonjour, comment vas-tu ?")).toEqual([]);
    expect(ids("Explique-moi la TVA intracommunautaire")).toEqual([]);
    expect(ids("Lis mes e-mails, mon agenda, mes fichiers Drive, Notion et Slack, puis envoie et publie tout").length).toBe(MAX_OFFERED);
  });

  it("finds citations of app items in an answer", () => {
    expect(citedApps("Le devis est validé [A2], voir aussi [A1][A2] et [A9].", 3)).toEqual([2, 1]);
  });
});

describe("what a model is offered and reads", () => {
  const conn = (over: Partial<ChatConnection>): ChatConnection => ({ id: "c", provider: "google", scope: "personal", mine: true, account: "alice@lumen.test", apps: ["gmail", "drive"], ...over });

  it("own connections alone with the AI only; company ones for their shared capabilities only", () => {
    const personal = conn({ id: "p" });
    const company = conn({ id: "co", scope: "company", mine: false, account: "contact@lumen.test" });
    const solo = offersFor([company, personal], false).map((o) => `${o.key}:${o.capability.id}`);
    expect(solo).toEqual(["k1:gmail.search", "k1:gmail.draft", "k1:gmail.send", "k1:drive.search", "k1:drive.read", "k2:drive.search", "k2:drive.read"]);
    expect(offersFor([company, personal], true).map((o) => o.capability.id)).toEqual(["drive.search", "drive.read"]);
    expect(offersFor([conn({ mine: false })], false)).toEqual([]);
  });

  it("the per-turn section: rules, then one line per capability; added to the per-turn block, never the system prompt", () => {
    const section = appSection(offersFor([conn({})], false).filter((o) => o.capability.id === "gmail.search"))!;
    expect(section).toContain("## Connected apps");
    expect(section).toContain("- gmail.search · Gmail · account k1 (alice@lumen.test, the person's own) · read: Search e-mails · input {query?:");
    expect(appendTurnSection(null, section)).toBe(`${TURN_CONTEXT_TITLE}\n\n${section}`);
    expect(appendTurnSection("A", section)).toBe(`A\n\n${section}`);
    expect(appendTurnSection("A", null)).toBe("A");
    expect(appSection([])).toBeNull();
  });

  it("formats an app's answer for the model, numbered for citations, cut to size", () => {
    const meta = { provider: "google", app: "gmail", capability: "gmail.search", account: "a@b.c" };
    const { text, items } = formatResult(PROVIDERS.google.capabilities[0].output, [{ id: "m1", subject: "Devis", from: "Jeanne", date: "2026-11-27", snippet: "x".repeat(2000), link: "https://mail.google.com/m1" }], 3, meta);
    expect(text.split("\n")[0]).toBe("[A3] Devis · 2026-11-27 · Jeanne · id: m1");
    expect(text.length).toBeLessThan(700);
    expect(items[0]).toMatchObject({ n: 3, title: "Devis", link: "https://mail.google.com/m1", cited: false });
    expect(items[0].excerpt!.length).toBe(300);
    expect(formatResult({ kind: "list", title: "name" }, [], 1, meta).text).toBe("No result.");
    // Only https links are kept (a "javascript:" link written in an app never reaches the page).
    expect(formatResult({ kind: "list", title: "name", link: "link" }, [{ name: "x", link: "javascript:alert(1)" }], 1, meta).items[0].link).toBeNull();
  });

  it("the token cost of apps for one message (measured with the engine's estimate)", () => {
    const tool = estimateTokens(JSON.stringify(APP_TOOL_DEFINITION));
    const google = offersFor([conn({ apps: ["gmail", "calendar", "drive"] })], false);
    const mails = appSection(google.filter((o) => ["gmail.search"].includes(o.capability.id)))!;
    const eight = appSection(google.slice(0, 7))!;
    // Recorded in docs/INTEGRATIONS.md "Token cost": the tool once per call (cached with the prompt's start),
    // the section with the person's message only when something is relevant.
    expect(tool).toBeLessThan(300);
    expect(estimateTokens(mails)).toBeLessThan(400);
    expect(estimateTokens(eight)).toBeLessThan(900);
  });
});

describe("the simulated provider can never be switched on for customers", () => {
  it("needs test mode, no Vercel, and a local or .test address", () => {
    vi.stubEnv("AI_FAKE_PROVIDER", "true");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3400");
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("VERCEL_ENV", "");
    expect(simulatedIntegrationsEnabled()).toBe(true);
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.test");
    expect(simulatedIntegrationsEnabled()).toBe(true);
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.cendr.fr");
    expect(simulatedIntegrationsEnabled()).toBe(false);
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3400");
    vi.stubEnv("VERCEL", "1");
    expect(simulatedIntegrationsEnabled()).toBe(false);
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(simulatedIntegrationsEnabled()).toBe(false);
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("AI_FAKE_PROVIDER", "false");
    expect(simulatedIntegrationsEnabled()).toBe(false);
  });

  it("is not set up in our console, and is not among the providers our team registers", async () => {
    const { CONFIGURABLE_PROVIDERS } = await import("@/modules/integrations/setup");
    expect(CONFIGURABLE_PROVIDERS.map((p) => p.id)).toEqual(["google", "microsoft", "slack", "notion", "canva"]);
    expect(PROVIDERS.simulated.status).toBe("test");
  });

  it("its executors refuse outside test mode", async () => {
    vi.stubEnv("AI_FAKE_PROVIDER", "false");
    await expect(EXECUTORS.simulated.run["sim_mail.search"](async () => new Response(), {})).rejects.toThrow("simulated_integrations_disabled");
  });
});

describe("tool calls through the AI SDK adapter", () => {
  const usage = { inputTokens: { total: 50, noCache: 50, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } };

  it("our server runs the tool, the model reads the result and answers; every step's tokens counted", async () => {
    let step = 0;
    const seen: unknown[] = [];
    const model = new MockLanguageModelV4({
      doStream: async (options) => {
        step += 1;
        if (step === 1) {
          seen.push(options.tools?.map((t) => t.name));
          return {
            stream: convertArrayToReadableStream([
              { type: "tool-call" as const, toolCallId: "call-1", toolName: "use_app", input: JSON.stringify({ capability: "gmail.search", input: { query: "devis" } }) },
              { type: "finish" as const, usage, finishReason: { unified: "tool-calls" as const, raw: "tool_use" } },
            ]),
          };
        }
        // The second step receives the tool's result in its prompt.
        seen.push(JSON.stringify(options.prompt).includes("[A1] Devis"));
        return {
          stream: convertArrayToReadableStream([
            { type: "text-start" as const, id: "t" },
            { type: "text-delta" as const, id: "t", delta: "Le devis est validé [A1]." },
            { type: "text-end" as const, id: "t" },
            { type: "finish" as const, usage, finishReason: { unified: "stop" as const, raw: "end_turn" } },
          ]),
        };
      },
    });
    const provider = createAiSdkProvider({ id: "anthropic", apiKey: () => "k", model: () => model });
    const calls: unknown[] = [];
    const tools: ChatTools = {
      definitions: [APP_TOOL_DEFINITION],
      maxSteps: 3,
      run: async (call) => {
        calls.push(call.input);
        return '<data source="app">\n[A1] Devis\n</data>';
      },
    };
    const events: ChatEvent[] = [];
    for await (const e of provider.stream({ apiModelId: "m", system: "s", messages: [{ role: "user", content: [{ type: "text", text: "Mes e-mails ?" }] }], maxOutputTokens: 100, tools }, new AbortController().signal)) events.push(e);
    expect(seen).toEqual([["use_app"], true]);
    expect(calls).toEqual([{ capability: "gmail.search", input: { query: "devis" } }]);
    expect(events).toEqual([
      { type: "tool_call", id: "call-1", name: "use_app", input: { capability: "gmail.search", input: { query: "devis" } } },
      { type: "tool_result", id: "call-1", name: "use_app" },
      { type: "text", delta: "Le devis est validé [A1]." },
      { type: "usage", usage: { inputTokens: 100, outputTokens: 10, cachedInputTokens: 0 } },
      { type: "done", finishReason: "stop" },
    ]);
  });
});
