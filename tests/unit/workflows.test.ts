import { describe, expect, it } from "vitest";
import { compare, fill, fillText, nextRun, sensitivities, validateGraph, type WfGraph } from "@/modules/workflows/graph";
import { applyOps, compactGraph, opsAreSensitive } from "@/modules/workflows/ops";
import { TEMPLATES } from "@/modules/workflows/templates";

const g = (nodes: [string, string, Record<string, unknown>?][], edges: [string, string, string?][]): WfGraph => ({
  nodes: nodes.map(([id, type, config], i) => ({ id, type, position: { x: 0, y: i * 100 }, config: config ?? {} })),
  edges: edges.map(([source, target, handle], i) => ({ id: `e${i}`, source, target, handle: handle ?? "out" })),
});

describe("graph checks", () => {
  it("every template is one trigger, reached steps, no loop; only the person's choices are missing", () => {
    for (const tpl of TEMPLATES) {
      for (const lang of ["fr", "en"] as const) {
        const issues = validateGraph(tpl.graph(lang));
        const structural = issues.filter((i) => !(i.code === "missing_field" && ["connection", "to", "space", "parent", "channel"].includes(i.field ?? "")));
        expect(structural, `${tpl.key} ${lang}`).toEqual([]);
      }
    }
  });

  it("finds a missing trigger, two triggers, a cycle, an unreachable step, a wrong exit, a missing setting", () => {
    expect(validateGraph(g([["a", "ai.generate", { prompt: "x" }]], [])).map((i) => i.code)).toContain("no_trigger");
    expect(validateGraph(g([["t", "trigger.manual"], ["u", "trigger.webhook"]], [])).map((i) => i.code)).toContain("two_triggers");
    const loop = g([["t", "trigger.manual"], ["a", "logic.set", { name: "x" }], ["b", "logic.set", { name: "y" }]], [["t", "a"], ["a", "b"], ["b", "a"]]);
    expect(validateGraph(loop).map((i) => i.code)).toContain("cycle");
    expect(validateGraph(g([["t", "trigger.manual"], ["a", "logic.set", { name: "x" }]], [])).map((i) => i.code)).toContain("unreachable");
    expect(validateGraph(g([["t", "trigger.manual"], ["a", "logic.set", { name: "x" }]], [["t", "a", "true"]])).map((i) => i.code)).toContain("bad_handle");
    expect(validateGraph(g([["t", "trigger.manual"], ["a", "ai.generate"]], [["t", "a"]]))).toContainEqual({ node: "a", code: "missing_field", field: "prompt" });
  });

  it("refuses a connection the author cannot use", () => {
    const graph = g([["t", "trigger.manual"], ["a", "action.slack_post", { connection: "c1", channel: "x", text: "y" }]], [["t", "a"]]);
    expect(validateGraph(graph, () => false)).toContainEqual({ node: "a", code: "bad_connection", field: "connection" });
    expect(validateGraph(graph, () => true)).toEqual([]);
  });

  it("lists what turning it on may do, for the warning", () => {
    const graph = g([["t", "trigger.manual"], ["a", "action.email_send"], ["b", "action.memory_entry"], ["c", "action.email_draft"]], [["t", "a"], ["a", "b"], ["b", "c"]]);
    expect(sensitivities(graph).sort()).toEqual(["external_message", "modify"]);
  });
});

describe("variables and conditions", () => {
  const scope = { trigger: { text: "Bonjour", from: "a@b.test" }, steps: { n2: { items: [{ id: 1 }, { id: 2 }], label: "chaud", count: 3 } }, vars: { client: "Atlas" }, loop: { item: { name: "x" }, index: 0 } };
  it("fills {{variables}}, keeping a whole list as a list", () => {
    expect(fillText("De {{trigger.from}} pour {{vars.client}} : {{trigger.text}}", scope)).toBe("De a@b.test pour Atlas : Bonjour");
    expect(fill("{{steps.n2.items}}", scope)).toEqual([{ id: 1 }, { id: 2 }]);
    expect(fillText("{{steps.n2.items.1.id}} / {{loop.item.name}} / {{missing.path}}", scope)).toBe("2 / x / ");
  });
  it("compares as people expect (case, numbers, emptiness)", () => {
    expect(compare("Chaud", "equals", "chaud")).toBe(true);
    expect(compare("Le client est prioritaire", "contains", "PRIORITAIRE")).toBe(true);
    expect(compare("12,5", "greater", "9")).toBe(true);
    expect(compare("", "is_empty", "")).toBe(true);
    expect(compare("[]", "not_empty", "")).toBe(false);
  });
});

describe("schedule", () => {
  const at = new Date("2026-11-12T10:00:00Z"); // Thursday, 11:00 in Paris
  it("daily at 08:00 Paris time is tomorrow 07:00 UTC in winter", () => {
    expect(nextRun({ frequency: "daily", time: "08:00" }, at).toISOString()).toBe("2026-11-13T07:00:00.000Z");
  });
  it("weekdays skip the weekend; weekly picks the day; hourly the next full hour", () => {
    expect(nextRun({ frequency: "weekdays", time: "08:00" }, new Date("2026-11-13T10:00:00Z")).toISOString()).toBe("2026-11-16T07:00:00.000Z");
    expect(nextRun({ frequency: "weekly", weekday: "1", time: "09:00" }, at).toISOString()).toBe("2026-11-16T08:00:00.000Z");
    expect(nextRun({ frequency: "hourly" }, new Date("2026-11-12T10:20:00Z")).toISOString()).toBe("2026-11-12T11:00:00.000Z");
  });
  it("follows summer time", () => {
    expect(nextRun({ frequency: "daily", time: "08:00" }, new Date("2027-06-01T12:00:00Z")).toISOString()).toBe("2027-06-02T06:00:00.000Z");
  });
});

describe("copilot changes", () => {
  const base = g([["n1", "trigger.manual"], ["n2", "ai.summarize", { input: "{{trigger.text}}" }], ["n3", "action.email_draft"]], [["n1", "n2"], ["n2", "n3"]]);
  it("inserts a step after another, between it and what followed", () => {
    const { graph, applied } = applyOps(base, [{ op: "add_node", type: "ai.classify", after: "n2", config: { input: "x", labels: ["a"] } }]);
    expect(applied).toBe(1);
    const added = graph.nodes.find((n) => n.type === "ai.classify")!;
    expect(graph.edges.map((e) => `${e.source}>${e.target}`).sort()).toEqual(["n1>n2", `n2>${added.id}`, `${added.id}>n3`].sort());
    expect(validateGraph(graph).filter((i) => i.code !== "missing_field")).toEqual([]);
  });
  it("removes a step and joins its neighbours; refuses the trigger, unknown types, a second trigger", () => {
    const removed = applyOps(base, [{ op: "remove_node", id: "n2" }]).graph;
    expect(removed.edges.map((e) => `${e.source}>${e.target}`)).toEqual(["n1>n3"]);
    expect(applyOps(base, [{ op: "remove_node", id: "n1" }, { op: "add_node", type: "evil.exec", config: {} }, { op: "add_node", type: "trigger.webhook", config: {} }]).rejected).toBe(3);
  });
  it("changes settings and type within the same family only, dropping unknown settings", () => {
    const { graph } = applyOps(base, [{ op: "update_node", id: "n2", type: "ai.generate", config: { prompt: "p", secret: "x" } }]);
    expect(graph.nodes.find((n) => n.id === "n2")).toMatchObject({ type: "ai.generate", config: { prompt: "p" } });
    expect(graph.nodes.find((n) => n.id === "n2")!.config).not.toHaveProperty("secret");
    expect(applyOps(base, [{ op: "update_node", id: "n2", type: "action.email_send", config: {} }]).rejected).toBe(1);
  });
  it("flags changes that touch an action writing outside, and shows the model a short view", () => {
    expect(opsAreSensitive(base, [{ op: "add_node", type: "action.slack_post", config: {} }])).toBe(true);
    expect(opsAreSensitive(base, [{ op: "update_node", id: "n2", config: { length: "short" } }])).toBe(false);
    const long = g([["n1", "trigger.manual", { sample: "x".repeat(1000) }]], []);
    expect(String(compactGraph(long).nodes[0].config.sample).length).toBeLessThan(260);
  });
});

// ─── Mission 21: approvals, parallel branches, error policies, run settings ───────────────────────

describe("error policies and exits", () => {
  it("a step's exits follow its error policy; the older checkbox reads as “continue”", async () => {
    const { errorPolicy, handlesOf } = await import("@/modules/workflows/nodes");
    expect(handlesOf({ type: "ai.generate", config: {} })).toEqual(["out"]);
    expect(handlesOf({ type: "ai.generate", config: { on_error: "branch" } })).toEqual(["out", "error"]);
    // Only steps that can fail without stopping the run have one.
    expect(handlesOf({ type: "ai.decide", config: { on_error: "branch" } })).toEqual(["true", "false"]);
    expect(handlesOf({ type: "logic.parallel" })).toEqual(["b1", "b2", "b3"]);
    expect(errorPolicy({ continue_on_error: true })).toBe("continue");
    expect(errorPolicy({ on_error: "nonsense" })).toBe("stop");
  });

  it("an “error” link is valid only while the step follows its error branch", () => {
    const graph = g([["t", "trigger.manual"], ["a", "ai.generate", { prompt: "x", on_error: "branch" }], ["b", "logic.set", { name: "b" }]], [["t", "a"], ["a", "b", "error"]]);
    expect(validateGraph(graph).filter((i) => i.code === "bad_handle")).toEqual([]);
    const off = { ...graph, nodes: graph.nodes.map((n) => (n.id === "a" ? { ...n, config: { prompt: "x" } } : n)) };
    expect(validateGraph(off)).toContainEqual({ node: "a", code: "bad_handle" });
  });

  it("turning the error branch off removes its links (editor and copilot alike)", async () => {
    const { setStepConfig } = await import("@/modules/workflows/editing");
    const graph = g([["t", "trigger.manual"], ["a", "ai.generate", { prompt: "x", on_error: "branch" }], ["b", "logic.set", { name: "b" }], ["c", "logic.set", { name: "c" }]], [["t", "a"], ["a", "b"], ["a", "c", "error"]]);
    const edited = setStepConfig(graph, "a", { prompt: "x", on_error: "stop" });
    expect(edited.edges.map((e) => `${e.source}>${e.target}:${e.handle}`)).toEqual(["t>a:out", "a>b:out"]);
    const viaCopilot = applyOps(graph, [{ op: "update_node", id: "a", config: { on_error: "continue" } }]).graph;
    expect(viaCopilot.edges.some((e) => e.handle === "error")).toBe(false);
    expect(viaCopilot.nodes.find((n) => n.id === "a")!.config.on_error).toBe("continue");
  });
});

describe("parallel branches in the editor", () => {
  it("a split needs two linked branches; a join two inputs", () => {
    const one = g([["t", "trigger.manual"], ["p", "logic.parallel"], ["a", "logic.set", { name: "a" }]], [["t", "p"], ["p", "a", "b1"]]);
    expect(validateGraph(one)).toContainEqual({ node: "p", code: "few_branches" });
    const two = g(
      [["t", "trigger.manual"], ["p", "logic.parallel"], ["a", "logic.set", { name: "a" }], ["b", "logic.set", { name: "b" }], ["j", "logic.join"]],
      [["t", "p"], ["p", "a", "b1"], ["p", "b", "b2"], ["a", "j"], ["b", "j"]],
    );
    expect(validateGraph(two)).toEqual([]);
    expect(validateGraph({ ...two, edges: two.edges.filter((e) => !(e.source === "b" && e.target === "j")) })).toContainEqual({ node: "j", code: "few_inputs" });
  });

  it("a step added after each branch gets its own column (no step lands on another)", () => {
    let graph = g([["t", "trigger.manual"], ["p", "logic.parallel"]], [["t", "p"]]);
    for (const handle of ["b1", "b2", "b3"]) graph = applyOps(graph, [{ op: "add_node", type: "logic.set", config: { name: handle }, after: "p", handle }]).graph;
    const xs = graph.nodes.filter((n) => n.type === "logic.set").map((n) => n.position.x);
    expect(new Set(xs).size).toBe(3);
    expect(graph.edges.filter((e) => e.source === "p").map((e) => e.handle).sort()).toEqual(["b1", "b2", "b3"]);
  });
});

describe("run settings", () => {
  it("are kept by the copilot's changes, compared by “Mettre à jour”, and cleaned when emptied", async () => {
    const { sameSteps, setRunSettings } = await import("@/modules/workflows/editing");
    const base = g([["t", "trigger.manual"], ["a", "logic.set", { name: "a" }]], [["t", "a"]]);
    const limited = setRunSettings(base, { budget: 5, approveSensitive: true });
    expect(limited.settings).toEqual({ budget: 5, approveSensitive: true });
    expect(applyOps(limited, [{ op: "update_node", id: "a", config: { value: "x" } }]).graph.settings).toEqual({ budget: 5, approveSensitive: true });
    expect(sameSteps(base, limited)).toBe(false);
    expect(sameSteps(limited, setRunSettings(limited, {}))).toBe(true);
    const cleared = setRunSettings(limited, { budget: undefined, approveSensitive: false });
    expect(cleared.settings).toBeUndefined();
    expect(sameSteps(base, cleared)).toBe(true);
  });

  it("the steps a run may take never exceed the engine's limit", async () => {
    const { maxStepsOf } = await import("@/modules/workflows/graph");
    expect(maxStepsOf({ nodes: [], edges: [] })).toBe(400);
    expect(maxStepsOf({ nodes: [], edges: [], settings: { maxSteps: 12 } })).toBe(12);
  });
});

describe("approval previews", () => {
  const graph = g(
    [
      ["t", "trigger.manual"],
      ["ok", "logic.approval"],
      ["ai", "ai.generate", { prompt: "x" }],
      ["mail", "action.email_send", { connection: "c1", to: "{{trigger.to}}", subject: "Devis {{vars.client}}", body: "{{steps.ai.text}}" }],
      ["slack", "action.slack_post", { connection: "c2", channel: "C1", text: "Envoyé à {{trigger.to}}" }],
    ],
    [["t", "ok"], ["ok", "ai"], ["ai", "mail"], ["ok", "slack"]],
  );

  it("shows the first action of each path after the approval, with the values known now", async () => {
    const { nextActions, previewAction } = await import("@/modules/workflows/approval");
    const actions = nextActions(graph, "ok");
    expect(actions.map((n) => n.id).sort()).toEqual(["mail", "slack"]);
    const scope = { trigger: { to: "lea@client.test" }, steps: {}, vars: { client: "Atlas" } };
    const mail = previewAction(graph.nodes.find((n) => n.id === "mail")!, scope);
    // The connection is not shown; a value from a step not run yet stays a variable.
    expect(mail.fields).toEqual([
      { key: "to", value: "lea@client.test" },
      { key: "subject", value: "Devis Atlas" },
      { key: "body", value: "{{steps.ai.text}}" },
    ]);
  });

  it("answers within 1 to 168 hours (24 by default), and reads back only well-formed previews", async () => {
    const { approvalHours, readPreview } = await import("@/modules/workflows/approval");
    expect([approvalHours({}), approvalHours({ expires: 2 }), approvalHours({ expires: 9999 }), approvalHours({ expires: -1 })]).toEqual([24, 2, 168, 24]);
    const read = readPreview([{ node: "m", type: "action.email_send", fields: [{ key: "to", value: "a@b.test", spans: [{ start: 0, end: 8, category: "email" }, { start: 5, end: 99, category: "email" }] }] }, { bad: true }, "x"]);
    expect(read).toEqual([{ node: "m", type: "action.email_send", fields: [{ key: "to", value: "a@b.test", spans: [{ start: 0, end: 8, category: "email" }] }] }]);
  });

  it("fills what it knows and keeps the rest written as a variable", async () => {
    const { fillKnown } = await import("@/modules/workflows/graph");
    expect(fillKnown("{{trigger.a}} / {{steps.done.text}} / {{steps.later.text}} / {{vars.x}}", { trigger: { a: 1 }, steps: { done: { text: "ok" } }, vars: {} })).toBe("1 / ok / {{steps.later.text}} / ");
  });
});
