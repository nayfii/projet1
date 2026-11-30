import "server-only";
import type { MemberContext } from "@/lib/auth/guards";
import type { Json } from "@/lib/supabase/database.types";
import type { CatalogModel } from "@/modules/providers/catalog";
import { CALL_TIMEOUT_MS, callModel, type ModelCallResult } from "@/modules/providers/server/call-model";
import { estimateTokens } from "@/modules/providers/tokens";
import type { ChatMessage, ProviderErrorCode } from "@/modules/providers/types";
import { CreditBudget } from "@/modules/usage/budget";
import { getMyQuota } from "@/modules/usage/server/quota";
import { citedPositions, toSourceProofs } from "@/modules/memory/citations";
import type { KnowledgePassage, MemoryTrace } from "@/modules/memory/types";
import { PLACEHOLDER_PATTERN, type AutoCategory, type HideMode } from "@/modules/hide/categories";
import { neutralizePlaceholders, spansToMask } from "@/modules/hide/mask";
import type { Masker } from "@/modules/hide/server/masker";
import type { BuiltContext } from "@/modules/conversations/context";
import type { ChatStreamEvent, RoutingInfo, WebSource } from "@/modules/conversations/stream-events";
import { createAssistantMessage, finishAssistantMessage, isStopRequested, saveMessageSources } from "@/modules/conversations/server/assistant-writer";
import { mergeSources, reportDocument, reportIntro, reportKey, unwrapReport } from "../plan";
import { RESEARCH_SEARCH_SYSTEM, researchReportBlock, researchSearchPrompt, type StepNotes } from "../prompts";
import { RESEARCH_LIMITS, type ResearchCost, type ResearchPlan } from "../types";

/** Time kept for the report at the end of the run's one deadline (the searches stop starting before it). */
const REPORT_MS = 90_000;
/** A search is not started when less than this is left before the searches' deadline. */
const MIN_SEARCH_MS = 15_000;

/** Why a research ended without a report: a provider's code, or ours. */
type ResearchErrorCode = ProviderErrorCode | "server_error" | "research_budget" | "research_failed";

type StepResult = { status: "complete" | "error" | "aborted"; text: string; sources: WebSource[]; code: string | null; credits: number; input: number; output: number };

/**
 * Runs a deep research (docs/CHAT_PARITY.md 17.4) on a question `prepareChatTurn` already authorised and prepared:
 * conversation access, Hide (the person's message masked and saved), the memory through the Context Gateway (permission
 * filtering first, a group's shared spaces only, providers a memory keeps away left out), the model rules and the
 * credits. Here:
 *
 * 1. the plan's title and searches, as the person edited them, are masked like their message (`masker`) — no search
 *    ever holds a value Hide protects;
 * 2. the searches run side by side, at most `RESEARCH_LIMITS.concurrency` at once, each one call of the light model with
 *    its provider's own web search (`callModel({ webSearch: true })`), reading only the masked question and its step;
 * 3. the chosen model writes the report in the conversation's own context (`context`: the chat's stable system prompt,
 *    the shared history, the permitted memory), the notes added after the question as data (`asData`, source "web");
 * 4. the report is stored as an `artifact-document` (the workspace opens it), its pages as the answer's web sources.
 *
 * One usage row per model call (feature "research"). One `CreditBudget` for the whole run (our team's limit per
 * research): a search starts only while the budget still holds it and the report's estimate, the report is refused if
 * it cannot fit. One deadline inside the chat route's 300 s. Stop (the flag read every second) aborts every call.
 */
export async function* runResearch(p: {
  ctx: MemberContext;
  conversationId: string;
  /** The person's question as the models read it (masked). */
  question: string;
  plan: ResearchPlan;
  hide: { masker: Masker | null; modes: HideMode[]; autoCategories: ReadonlySet<AutoCategory>; blur: string[]; unblur: string[] };
  model: CatalogModel;
  routing: RoutingInfo | null;
  light: CatalogModel;
  context: BuiltContext;
  knowledge: KnowledgePassage[];
  /** Group conversations: the placeholders the models were shown (the only ones restored). */
  shownPlaceholders?: ReadonlySet<string>;
  contextLimited: boolean;
  memory: MemoryTrace | null;
  cost: ResearchCost;
  locale: "fr" | "en";
}): AsyncGenerator<ChatStreamEvent> {
  const started = Date.now();
  const deadline = started + CALL_TIMEOUT_MS.answer;
  const searchDeadline = deadline - REPORT_MS;
  const meta: Record<string, Json> = { research: { steps: p.plan.steps.length } };
  if (p.contextLimited) meta.context_limited = true;
  if (p.memory && (p.memory.used.length || p.memory.blocked.length)) meta.memory = p.memory as unknown as Json;
  if (p.context.omittedMessages) meta.omitted_messages = p.context.omittedMessages;

  let message: { id: string; seq: number };
  try {
    message = await createAssistantMessage({ conversationId: p.conversationId, model: p.model, routing: p.routing as Json | null, contextMeta: meta });
  } catch {
    yield { type: "error", code: "server_error", retryable: true };
    return;
  }
  yield {
    type: "meta",
    conversationId: p.conversationId,
    userMessage: null,
    assistantMessage: message,
    model: { id: p.model.id, provider: p.model.provider, label: p.model.label },
    routing: p.routing,
    replaces: null,
    omittedMessages: p.context.omittedMessages,
    contextLimited: p.contextLimited,
  };

  // A research that ends without a report: the answer says why (its code), what was used is already counted.
  const fail = async (code: ResearchErrorCode | "stopped", tokens: { input: number; output: number } | null = null): Promise<ChatStreamEvent[]> => {
    const stopped = code === "stopped";
    await finishAssistantMessage(message.id, { content: "", contextMeta: meta, status: stopped ? "stopped" : "error", errorCode: stopped ? null : code, inputTokens: tokens?.input ?? null, outputTokens: tokens?.output ?? null });
    return stopped ? [] : [{ type: "error", code, retryable: code !== "research_budget" }];
  };

  // 1. The plan as the models will read it: masked like the person's message (their modes and choices).
  let title: string;
  let steps: string[];
  try {
    const texts = [p.plan.title, ...p.plan.steps].map((t) => neutralizePlaceholders(t));
    const masker = p.hide.masker;
    const masked = masker
      ? (await masker.mask(texts.map((text) => ({ text, spans: spansToMask(text, masker.detect(text), p.hide.autoCategories, { modes: p.hide.modes, blur: p.hide.blur, unblur: p.hide.unblur }) })))).map((r) => masker.protect(r.masked))
      : texts;
    [title, ...steps] = masked;
  } catch {
    for (const event of await fail("server_error")) yield event;
    return;
  }
  const seen = placeholdersIn([p.question, ...steps]);

  // Stop: the flag read every second, as for an answer; it aborts every call of the run.
  const stop = new AbortController();
  const watcher = setInterval(() => {
    if (!stop.signal.aborted) isStopRequested(message.id).then((requested) => requested && stop.abort()).catch(() => {});
  }, 1000);
  const budget = new CreditBudget(p.cost.budget);
  const charge = { companyId: p.ctx.active.companyId, userId: p.ctx.user.id, feature: "research" as const, conversationId: p.conversationId, messageId: message.id };
  let inputTokens = 0;
  let outputTokens = 0;

  const search = async (step: string): Promise<StepResult> => {
    const prompt = researchSearchPrompt(p.question, step);
    const messages: ChatMessage[] = [{ role: "user", content: [{ type: "text", text: prompt }] }];
    const sources: WebSource[] = [];
    const call = callModel({
      stream: true,
      model: p.light,
      system: RESEARCH_SEARCH_SYSTEM,
      messages,
      maxOutputTokens: Math.min(p.light.maxOutputTokens, 1_500),
      webSearch: true,
      charge,
      signal: stop.signal,
      timeoutMs: Math.max(1, searchDeadline - Date.now()),
      // Without provider counts (stopped, failed mid-way), tokens are estimated: stopping is never free.
      estimate: { inputTokens: () => estimateTokens(RESEARCH_SEARCH_SYSTEM) + estimateTokens(prompt), when: "always" },
      fallback: null,
      budget,
    });
    let result: ModelCallResult;
    for (;;) {
      const next = await call.next();
      if (next.done) {
        result = next.value;
        break;
      }
      if (next.value.type === "web_source") sources.push({ url: next.value.url, title: next.value.title });
    }
    inputTokens += result.counted.inputTokens;
    outputTokens += result.counted.outputTokens;
    const status = result.status === "ok" && result.text.trim() ? "complete" : result.status === "aborted" ? "aborted" : "error";
    const code = result.status === "refused" ? "research_budget" : (result.error?.code ?? null);
    return { status, text: result.text.trim(), sources, code, credits: result.credits, input: result.counted.inputTokens, output: result.counted.outputTokens };
  };

  // 2. The searches, side by side, at most `concurrency` at once; one that no longer fits (budget, time) is not made.
  const results: (StepResult | null)[] = steps.map(() => null);
  const skipped = new Set<number>();
  let skippedForBudget = 0;
  try {
    yield* searches();
    yield* finish();
  } finally {
    clearInterval(watcher);
  }

  async function* searches(): AsyncGenerator<ChatStreamEvent> {
    const running = new Map<number, Promise<{ i: number; r: StepResult }>>();
    let nextStep = 0;
    let reserved = 0;
    while (nextStep < steps.length || running.size > 0) {
      while (running.size < RESEARCH_LIMITS.concurrency && nextStep < steps.length) {
        const i = nextStep++;
        const fits = budget.left - reserved >= p.cost.perStep + p.cost.base;
        const inTime = searchDeadline - Date.now() >= MIN_SEARCH_MS;
        if (stop.signal.aborted || !fits || !inTime) {
          skipped.add(i);
          if (!fits) skippedForBudget += 1;
          yield { type: "research", stage: "search", index: i, status: "skipped" };
          continue;
        }
        reserved += p.cost.perStep;
        yield { type: "research", stage: "search", index: i, status: "running" };
        running.set(
          i,
          search(steps[i]).catch((): StepResult => ({ status: "error", text: "", sources: [], code: "research_failed", credits: 0, input: 0, output: 0 })).then((r) => {
            reserved -= p.cost.perStep;
            return { i, r };
          }),
        );
      }
      if (running.size === 0) break;
      const { i, r } = await Promise.race(running.values());
      running.delete(i);
      results[i] = r;
      yield { type: "research", stage: "search", index: i, status: r.status === "complete" ? "complete" : "error" };
    }
  }

  async function* finish(): AsyncGenerator<ChatStreamEvent> {
    const done = results.filter((r): r is StepResult => r?.status === "complete");
    const searchCredits = results.reduce((n, r) => n + (r?.credits ?? 0), 0);
    const tokens = () => ({ input: inputTokens, output: outputTokens });
    if (stop.signal.aborted) {
      for (const event of await fail("stopped", tokens())) yield event;
      return;
    }
    if (done.length === 0) {
      // Nothing to write a report from: the first provider error says why (out of credit, no key…), else the budget.
      const failed = (results.find((r) => r && r.code)?.code as ResearchErrorCode | undefined) ?? (skippedForBudget > 0 ? "research_budget" : "research_failed");
      for (const event of await fail(failed, tokens())) yield event;
      return;
    }

    // 3. The report, in the conversation's own context, the notes after the question.
    yield { type: "research", stage: "report", index: 0, status: "running" };
    const merged = mergeSources(results.map((r) => (r?.status === "complete" ? r.sources : null)));
    const protect = p.hide.masker ? (text: string) => p.hide.masker!.protect(text) : (text: string) => text;
    const notes: StepNotes[] = steps.map((step, i) => {
      const r = results[i];
      return {
        step,
        // What the pages said may hold a value protected here: protected before any model reads it again.
        notes: r?.status === "complete" ? protect(neutralizePlaceholders(r.text, seen)) : null,
        status: r?.status === "complete" ? "complete" : skipped.has(i) ? "skipped" : "error",
        sources: merged.byStep[i] ?? [],
      };
    });
    const maskedSources = merged.sources.map((s) => ({ url: s.url, title: s.title ? protect(s.title) : null }));
    const block = researchReportBlock({ title, steps: notes, sources: maskedSources });
    const last = p.context.messages.at(-1);
    const messages: ChatMessage[] =
      last && last.role === "user"
        ? [...p.context.messages.slice(0, -1), { ...last, content: [...last.content, { type: "text", text: `\n\n${block}` }] }]
        : [...p.context.messages, { role: "user", content: [{ type: "text", text: block }] }];
    const report = await callModel({
      model: p.model,
      system: p.context.system,
      cacheSystem: true,
      messages,
      maxOutputTokens: Math.min(p.model.maxOutputTokens, 8_000),
      charge,
      signal: stop.signal,
      timeoutMs: Math.max(1, deadline - Date.now()),
      estimate: { inputTokens: () => p.context.estimatedTokens + estimateTokens(block), when: "always" },
      fallback: null,
      budget,
    });
    inputTokens += report.counted.inputTokens;
    outputTokens += report.counted.outputTokens;
    const credits = Math.round((searchCredits + report.credits) * 100) / 100;
    if (report.status === "aborted" || stop.signal.aborted) {
      for (const event of await fail("stopped", tokens())) yield event;
      return;
    }
    if (report.status !== "ok" || !report.text.trim()) {
      yield { type: "research", stage: "report", index: 0, status: "error" };
      for (const event of await fail(report.status === "refused" ? "research_budget" : (report.error?.code ?? "research_failed"), tokens())) yield event;
      return;
    }

    // 4. The document: as the models will read it again (placeholders), and as people read it (values restored).
    const body = unwrapReport(report.text);
    const key = reportKey(message.id);
    const intro = reportIntro(p.locale, done.length, merged.sources.length);
    const notSearched = steps.length - done.length;
    const modelContent = `${intro}\n\n${reportDocument({ key, title, body, sources: maskedSources, notSearched, locale: p.locale })}`;
    // In a group only what the models were shown is put back, with the values of this research's own plan.
    const only = p.shownPlaceholders ? new Set([...p.shownPlaceholders, ...placeholdersIn([title, ...steps])]) : undefined;
    const restore = (text: string) => {
      if (!p.hide.masker) return text;
      const restorer = p.hide.masker.restorer(only);
      return restorer.push(text) + restorer.flush();
    };
    const shown = `${intro}\n\n${reportDocument({ key, title: neutralizePlaceholders(p.plan.title), body: restore(body), sources: merged.sources, notSearched, locale: p.locale })}`;
    const masked = shown !== modelContent ? modelContent : null;
    const sources = toSourceProofs(p.knowledge, citedPositions(body, p.knowledge.length));
    if (sources.length > 0) await saveMessageSources(message.id, p.conversationId, sources);
    meta.research = { steps: steps.length, searched: done.length, skipped: skipped.size };
    if (merged.sources.length) meta.web_sources = merged.sources as unknown as Json;
    await finishAssistantMessage(message.id, { content: shown, maskedContent: masked, contextMeta: meta, status: "complete", errorCode: null, inputTokens, outputTokens });
    yield { type: "research", stage: "report", index: 0, status: "complete" };
    yield { type: "delta", text: shown };
    const quota = await getMyQuota(p.ctx.active.companyId);
    yield { type: "done", credits, quota: quota?.state ?? null, sources, masked, suggestedColleagues: [], webSources: merged.sources, memory: p.memory, learningJobId: null };
  }
}

function placeholdersIn(texts: string[]): Set<string> {
  return new Set(texts.flatMap((t) => [...t.matchAll(PLACEHOLDER_PATTERN)].map((m) => m[0])));
}
