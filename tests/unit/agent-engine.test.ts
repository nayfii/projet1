import { describe, expect, it } from "vitest";
import {
  AGENT_LIMITS,
  AUTONOMY_LEVELS,
  appToolKinds,
  autonomyCap,
  choosableLevels,
  companyLevelsOf,
  effectiveLevel,
  levelInstruction,
  maxLevelFor,
  offersWrites,
  runPolicy,
  toolDefaultLevel,
  writeMode,
  type AutonomyLevel,
} from "@/modules/agents/autonomy";
import { agentRunOf } from "@/modules/agents/run-report";
import { BUILTIN_AGENTS } from "@/modules/agents/builtins";
import { TOOL_CAPABILITIES, toolSchema } from "@/modules/agents/definitions";
import { capabilityDescriptor } from "@/modules/integrations/capabilities";
import { appSection, offersFor, type ChatConnection } from "@/modules/integrations/server/chat-tools";
import { stopConditions } from "@/modules/providers/server/ai-sdk-adapter";

/**
 * Mission 23 — the agent engine's rules, pure: who sets the level (the app's ceiling, the company's maximum per
 * role, the person lowering it only), what a level lets a write become, the run's report as stored, and the step
 * condition a budget adds to a tool loop. The database's copy of the rules, the chat turn, Hide and the rights are
 * covered by tests/integration/agent-engine.test.ts; the budget stop in the engine by tests/unit/engine.test.ts.
 */

const app = (department: string, tools: string[]) => ({ department, tools });

describe("level resolution", () => {
  it("the ceiling: legal, accounting, finance and anything that sends e-mails or invitations stop at Execute with approval", () => {
    expect(autonomyCap(app("legal", []))).toBe("execute_with_approval");
    expect(autonomyCap(app("accounting", ["attachments"]))).toBe("execute_with_approval");
    expect(autonomyCap(app("finance", []))).toBe("execute_with_approval");
    expect(autonomyCap(app("sales", ["apps.email"]))).toBe("execute_with_approval");
    expect(autonomyCap(app("management", ["apps.calendar"]))).toBe("execute_with_approval");
    expect(autonomyCap(app("marketing", ["apps.messages", "apps.files"]))).toBe("execute");
    expect(autonomyCap(app("general", []))).toBe("execute");
  });

  it("every built-in app at launch: Draft by default, the e-mail reply as cards, never above its ceiling", () => {
    for (const a of BUILTIN_AGENTS) {
      const level = a.autonomy ?? "draft";
      const cap = autonomyCap({ department: a.department, tools: a.tools });
      expect(AUTONOMY_LEVELS.indexOf(level), a.key).toBeLessThanOrEqual(AUTONOMY_LEVELS.indexOf(cap));
      if (a.key !== "email_responder") expect(level, a.key).toBe("draft");
      // Payments, e-mails, legal or financial: never above "execute_with_approval".
      if (["legal", "accounting", "finance"].includes(a.department) || a.tools.includes("apps.email")) expect(cap, a.key).toBe("execute_with_approval");
    }
    const responder = BUILTIN_AGENTS.find((a) => a.key === "email_responder")!;
    expect(responder.autonomy).toBe("execute_with_approval");
    expect(responder.tools).toEqual(["apps.email"]);
    // Every built-in's tools are tools of the one registry.
    for (const a of BUILTIN_AGENTS) for (const tool of a.tools) expect(TOOL_CAPABILITIES as readonly string[], a.key).toContain(tool);
  });

  it("a team tool's default follows what it may do: drafts, or every write a card", () => {
    expect(toolDefaultLevel([])).toBe("draft");
    expect(toolDefaultLevel(["attachments", "apps.files"])).toBe("draft");
    expect(toolDefaultLevel(["apps.messages"])).toBe("execute_with_approval");
    expect(toolDefaultLevel(["apps.email"])).toBe("execute_with_approval");
  });

  it("the company sets the maximum per role, never above the ceiling; a role left out keeps the default", () => {
    const levels = companyLevelsOf({ owner: "execute", member: "observe", admin: "nonsense", intruder: "execute" });
    expect(levels).toEqual({ owner: "execute", member: "observe" });
    expect(maxLevelFor({ cap: "execute", defaultLevel: "draft", companyLevels: levels, role: "owner" })).toBe("execute");
    expect(maxLevelFor({ cap: "execute", defaultLevel: "draft", companyLevels: levels, role: "member" })).toBe("observe");
    expect(maxLevelFor({ cap: "execute", defaultLevel: "draft", companyLevels: levels, role: "manager" })).toBe("draft");
    // A stored value above the ceiling (written before a ceiling changed) still runs at the ceiling.
    expect(maxLevelFor({ cap: "execute_with_approval", defaultLevel: "draft", companyLevels: levels, role: "owner" })).toBe("execute_with_approval");
    expect(maxLevelFor({ cap: "execute_with_approval", defaultLevel: "execute", companyLevels: {}, role: "member" })).toBe("execute_with_approval");
    expect(maxLevelFor({ cap: "execute", defaultLevel: "draft", companyLevels: levels, role: "unknown" })).toBe("draft");
    expect(companyLevelsOf(null)).toEqual({});
    expect(companyLevelsOf(["execute"])).toEqual({});
  });

  it("the person may lower it, never raise it: a higher choice runs at their maximum", () => {
    expect(effectiveLevel("execute_with_approval", "draft")).toBe("draft");
    expect(effectiveLevel("execute_with_approval", "observe")).toBe("observe");
    expect(effectiveLevel("draft", "execute")).toBe("draft");
    expect(effectiveLevel("draft", "execute_with_approval")).toBe("draft");
    expect(effectiveLevel("recommend", null)).toBe("recommend");
    expect(effectiveLevel("recommend", "a lot")).toBe("recommend");
    expect(choosableLevels("draft")).toEqual(["observe", "recommend", "draft"]);
    expect(choosableLevels("execute")).toEqual([...AUTONOMY_LEVELS]);
  });
});

describe("what a level lets a run do", () => {
  const send = capabilityDescriptor("gmail.send")!;
  const draftMail = capabilityDescriptor("gmail.draft")!;
  const post = capabilityDescriptor("sim_chat.post")!;
  const read = capabilityDescriptor("gmail.search")!;

  it("below Execute with approval a write is refused (never stored, never run); with approval it is a card", () => {
    for (const level of ["observe", "recommend", "draft"] as AutonomyLevel[]) {
      for (const c of [send, draftMail, post]) expect(writeMode(level, c), `${level} ${c.id}`).toBe("refuse");
      expect(offersWrites(level)).toBe(false);
    }
    for (const c of [send, draftMail, post]) expect(writeMode("execute_with_approval", c)).toBe("confirm");
    expect(offersWrites("execute_with_approval")).toBe(true);
    // Reads are always allowed.
    for (const level of AUTONOMY_LEVELS) expect(writeMode(level, read)).toBe("direct");
  });

  it("Execute runs writes at once, except what reaches people outside (an e-mail, an invitation): still a card at launch", () => {
    expect(writeMode("execute", post)).toBe("direct");
    expect(writeMode("execute", draftMail)).toBe("direct");
    expect(writeMode("execute", capabilityDescriptor("notion.create_page")!)).toBe("direct");
    expect(writeMode("execute", send)).toBe("confirm");
    expect(writeMode("execute", capabilityDescriptor("calendar.create_event")!)).toBe("confirm");
  });

  it("a run's policy: only the kinds its tools name, its call limit, its level's writes", () => {
    const policy = runPolicy("draft", ["attachments", "apps.email", "apps.files"]);
    expect(policy.kinds).toEqual(["email", "files"]);
    expect(policy.calls).toBe(AGENT_LIMITS.callsPerRun);
    expect(policy.writeMode(send)).toBe("refuse");
    expect(appToolKinds(["attachments"])).toEqual([]);
  });

  it("tells the model its level in one line, the same at every turn", () => {
    for (const level of AUTONOMY_LEVELS) expect(levelInstruction(level)).toMatch(/^Autonomy level: /);
    expect(levelInstruction("draft")).toContain("never send");
    expect(levelInstruction("execute_with_approval")).toContain("confirm");
  });

  it("describes writes that run at once as such, and adds the rule only then", () => {
    const connections: ChatConnection[] = [{ id: "c1", provider: "simulated", scope: "personal", mine: true, account: "test@cendr.local", apps: ["sim_mail", "sim_chat"] }];
    const offers = offersFor(connections, false);
    const mode = (o: (typeof offers)[number]) => runPolicy("execute", ["apps.messages", "apps.email"]).writeMode(o.capability);
    const section = appSection(offers, mode)!;
    expect(section).toContain("sim_chat.post · ");
    expect(section).toMatch(/sim_chat\.post · .*publishes, runs at once/);
    expect(section).not.toMatch(/sim_mail\.send · .*runs at once/);
    expect(section).toContain('A write marked "runs at once" happens when you call it');
    // The plain chat: unchanged.
    expect(appSection(offers)).not.toContain("runs at once");
  });

  it("a team tool may name connected apps by kind; anything else is refused", () => {
    const tool = { name: "x", description: "", department: "sales", instructions: "y", input_fields: [], allowed_models: [], default_model: null, memory_scope: "none", output_format: "text" };
    expect(toolSchema.safeParse({ ...tool, tools: ["attachments", "apps.email", "apps.messages"] }).success).toBe(true);
    expect(toolSchema.safeParse({ ...tool, tools: ["gmail.send"] }).success).toBe(false);
    expect(toolSchema.safeParse({ ...tool, tools: ["apps.payments"] }).success).toBe(false);
  });
});

describe("the run's report", () => {
  it("is read back field by field; anything unexpected is dropped", () => {
    const stored = {
      agent_run: {
        level: "draft",
        calls: [
          { capability: "sim_mail.search", app: "sim_mail", kind: "read", outcome: "read", items: 2 },
          { capability: "sim_mail.send", app: "sim_mail", kind: "write", outcome: "refused_level" },
          { capability: "x", outcome: "exploded" },
          { outcome: "read" },
        ],
        maxCalls: 6,
        credits: 1.25,
        budget: 300,
        stopped: "budget",
        extra: "<script>",
      },
    };
    expect(agentRunOf(stored)).toEqual({
      level: "draft",
      calls: [
        { capability: "sim_mail.search", app: "sim_mail", kind: "read", outcome: "read", items: 2 },
        { capability: "sim_mail.send", app: "sim_mail", kind: "write", outcome: "refused_level" },
      ],
      maxCalls: 6,
      credits: 1.25,
      budget: 300,
      stopped: "budget",
    });
    expect(agentRunOf({ agent_run: { level: "boss" } })).toBeNull();
    expect(agentRunOf(null)).toBeNull();
    expect(agentRunOf({ agent_run: { level: "observe", stopped: "maybe", budget: -1 } })).toEqual({ level: "observe", calls: [], maxCalls: 0, credits: 0, budget: null, stopped: null });
  });
});

describe("a tool loop's stop conditions (AI SDK adapter)", () => {
  const step = (input: number, output: number) => ({ usage: { inputTokens: input, outputTokens: output, inputTokenDetails: { cacheReadTokens: 0 } } });
  const run = (conditions: ReturnType<typeof stopConditions>, steps: ReturnType<typeof step>[]) => conditions.some((c) => c({ steps: steps as never }) === true);

  it("stops at the step limit, and when the caller says the next step would not fit", () => {
    const seen: unknown[] = [];
    const tools = {
      definitions: [],
      run: async () => "",
      maxSteps: 3,
      stopAfter: (u: { total: { inputTokens: number }; last: { inputTokens: number }; steps: number }) => {
        seen.push(u);
        return u.total.inputTokens > 2500;
      },
    };
    const conditions = stopConditions(tools);
    expect(run(conditions, [step(1000, 20)])).toBe(false);
    expect(run(conditions, [step(1000, 20), step(1200, 20)])).toBe(false);
    expect(run(conditions, [step(1000, 20), step(1600, 20)])).toBe(true);
    expect(seen.at(-1)).toEqual({ total: { inputTokens: 2600, outputTokens: 40, cachedInputTokens: 0 }, last: { inputTokens: 1600, outputTokens: 20, cachedInputTokens: 0 }, steps: 2 });
    // The step limit alone.
    expect(run(stopConditions({ ...tools, stopAfter: undefined }), [step(1, 1), step(1, 1), step(1, 1)])).toBe(true);
    expect(stopConditions({ ...tools, stopAfter: undefined })).toHaveLength(1);
  });
});
