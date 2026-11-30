import "server-only";
import { cache } from "react";
import type { MemberContext } from "@/lib/auth/guards";
import { hasScope } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/database.types";
import { logEvent } from "@/lib/log";
import { favoriteApps } from "@/modules/agents/server/queries";
import { artifactsIn } from "@/modules/artifacts/parse";
import { listClientsLite, recentClientsFirst } from "@/modules/clients/server/queries";
import { artifactMessagesFrom, recentConversations } from "@/modules/conversations/server/queries";
import { canGovernIntegrations } from "@/modules/integrations/server/access";
import { connectionProblemsFrom, pendingPluginActionsFrom } from "@/modules/integrations/server/queries";
import { meetingSummariesFrom, myMeetingActionsFrom } from "@/modules/meetings/server/queries";
import { decisionsWaitingFrom, failedDocumentsFrom, memoryTodosFrom, recentDocumentsFrom, todoWord } from "@/modules/memory/server/queries";
import { companyTodoScopes, loadCompanyTodos } from "@/modules/organizations/server/company-todos";
import type { CompanyTodo } from "@/modules/organizations/company-todos";
import { listMembers } from "@/modules/organizations/server/queries";
import { quotaFrom } from "@/modules/usage/server/quota";
import { approvalsFrom, workflowProblemsFrom } from "@/modules/workflows/server/queries";
import { concernsMe, HOME_LIMITS, mixRecent, readDay, sortToday, type ContinueItem, type TodayItem } from "../rules";

/**
 * The home page's daily view (Mission 26, docs/ARCHITECTURE.md §A1.10 and §A3 "Daily view"). Each section is read on
 * its own (the page streams them, so it never waits for the slowest), every list from the module that owns it, with
 * the person's own session (RLS) — no service role, no model call. A section is one request (Mission 28 pass 3): its
 * SQL function (`home_today`, `home_attention`, `home_continue`, `home_setup`; migration 20261130700001) calls each
 * module's own SQL function inside the database, and each module's mapper reads its part — the same function and
 * mapper the module uses on its own pages, nothing copied. Each loader is read once per request (React cache: the
 * briefing line reuses Today's and Attention's); a section that fails shows without its lists (logged) rather than
 * failing the page.
 */

/** The company's people, read once per request: the checklist, "Aujourd'hui" (whose task) and the administration's "À faire" share it. */
export const companyMembers = cache(listMembers);

async function safe<T>(source: string, read: Promise<T>, fallback: T): Promise<T> {
  try {
    return await read;
  } catch (error) {
    logEvent("warn", "home.source_failed", { source, code: (error as { code?: string })?.code ?? "error" });
    return fallback;
  }
}

type Parts = Partial<Record<string, Json>>;

/** One section's function: its parts by name, or null when it failed (logged; the section then shows without them). */
async function section(source: string, read: PromiseLike<{ data: Json | null; error: { code?: string } | null }>): Promise<Parts | null> {
  try {
    const { data, error } = await read;
    if (error) throw error;
    return (data ?? {}) as Parts;
  } catch (error) {
    logEvent("warn", "home.source_failed", { source, code: (error as { code?: string })?.code ?? "error" });
    return null;
  }
}

/** Most items "Aujourd'hui" holds (the first ones show, the others one click away). */
export const TODAY_MAX = 30;

/**
 * "Aujourd'hui": what is mine to do, from every source, in one order (`sortToday`). `home_today`: the person's own
 * to-dos (their table; RLS: only them), and the modules' `meeting_actions_of_mine` (20), `memory_todos_for` (40),
 * `workflow_approvals_pending` and `my_pending_plugin_actions` (10).
 */
export const loadToday = cache(async (ctx: MemberContext): Promise<TodayItem[]> => {
  const firstName = ctx.profile.fullName?.trim().split(/\s+/)[0] ?? null;
  const supabase = await createClient();
  // The colleagues' names are read beside the rest (not after: no second wait); shared, see `companyMembers`.
  const [parts, people] = await Promise.all([
    section("today", supabase.rpc("home_today", { p_company: ctx.active.companyId, p_word: todoWord(firstName) ?? undefined })),
    firstName ? safe("members", companyMembers(ctx.active.companyId), []) : Promise.resolve([]),
  ]);
  const tasks = ((parts?.tasks ?? []) as { id: string; title: string; due_on: string | null; created_at: string }[]).map(
    (t): TodayItem => ({ kind: "task", id: t.id, title: t.title, dueOn: t.due_on, createdAt: t.created_at, done: false }),
  );
  const actions = myMeetingActionsFrom(parts?.meeting_actions);
  const todos = memoryTodosFrom(parts?.memory_todos, ctx.user.id);
  const approvals = approvalsFrom(parts?.approvals);
  const cards = pendingPluginActionsFrom(parts?.plugin_cards);
  // A task naming only a first name is theirs unless a colleague has the same first name (as meetings assign).
  const colleagues = people.filter((m) => m.status === "active" && m.userId !== ctx.user.id).map((m) => m.fullName ?? "");
  const items: TodayItem[] = [
    ...tasks,
    ...actions.map((a): TodayItem => ({ kind: "meeting_action", id: a.id, title: a.action, dueText: a.due, dueOn: readDay(a.due), createdAt: a.meetingDate, meetingId: a.meetingId, meetingTitle: a.meetingTitle })),
    ...todos
      .filter((t) => concernsMe({ owner: t.owner, authoredByMe: t.authoredByMe, myName: ctx.profile.fullName, colleagueFirstNames: colleagues }))
      .map((t): TodayItem => ({ kind: "memory", id: t.id, entryKind: t.kind, title: t.title, dueOn: readDay(t.due), createdAt: t.createdAt, spaceId: t.spaceId, where: t.where })),
    ...approvals.slice(0, 10).map((a): TodayItem => ({ kind: "approval", id: a.id, title: a.workflowName, message: a.message, expiresAt: a.expiresAt, createdAt: a.createdAt, workflowId: a.workflowId })),
    ...cards.map((c): TodayItem => ({ kind: "plugin", id: c.id, capability: c.capability, provider: c.provider, expiresAt: c.expiresAt, createdAt: c.createdAt, conversationId: c.conversationId, meetingId: c.meetingId, sourceTitle: c.sourceTitle })),
  ];
  return sortToday(items, new Date()).slice(0, TODAY_MAX);
});

/** One line of "À regarder": a translation key under `home.attention` and its values, and where it is handled. */
export type AttentionItem =
  | { key: string; tone: "warning" | "info"; text: string; values: Record<string, string | number>; href: string | null }
  /** The administration's own "À faire", translated by the page with the administration's words. */
  | { key: string; tone: "warning" | "info"; todo: CompanyTodo; href: string };

/**
 * "À regarder": what is broken, late or close to a limit, for this person; for the Owner and Admins, also what their
 * scopes show on the administration. `home_attention`: their credits (`my_quota_status`), the modules'
 * `my_workflow_problem_runs`, `my_connection_problems`, `my_failed_documents` (3), `memory_decisions_waiting`, and —
 * for those who decide them — `plugin_requests_pending` and the administration's `company_todo_reads`.
 */
export const loadAttention = cache(async (ctx: MemberContext): Promise<AttentionItem[]> => {
  const scopes = companyTodoScopes(ctx);
  const supabase = await createClient();
  const read = section(
    "attention",
    supabase.rpc("home_attention", {
      p_company: ctx.active.companyId,
      p_plugin_requests: canGovernIntegrations(ctx),
      p_seats: scopes?.seats ?? false,
      p_credits: scopes?.credits ?? false,
      p_tools: scopes?.tools ?? false,
    }),
  );
  // The membership already holds the deletion date (no read of the company for it).
  const quota = read.then((parts) => quotaFrom(parts?.quota, ctx.active.deletionDueAt ?? null));
  const [parts, todos, credits] = await Promise.all([
    read,
    safe("company_todos", loadCompanyTodos(ctx, quota, companyMembers, read.then((p) => p?.company_todos ?? null)), []),
    quota,
  ]);
  const workflows = workflowProblemsFrom(parts?.workflow_runs, 3);
  const connections = connectionProblemsFrom(parts?.connections);
  const documents = failedDocumentsFrom(parts?.failed_documents);
  const decisions = decisionsWaitingFrom(parts?.decisions);
  const pluginRequests = Number(parts?.plugin_requests ?? 0);
  const items: AttentionItem[] = [];
  // Credits: the person's own limit, or the company's (once: an Admin who sees the company's "À faire" gets it there).
  const state = credits?.state;
  if (state && state.state !== "ok" && !(state.scope === "company" && todos.some((t) => t.key === "credits"))) {
    const text = state.deleting ? "deleting" : `${state.state === "blocked" ? "blocked" : "warning"}${state.scope === "user" ? "User" : "Company"}`;
    items.push({ key: "quota", tone: "warning", text: `quota.${text}`, values: { percent: Math.min(999, Math.round(state.ratio * 100)) }, href: null });
  }
  for (const w of workflows) items.push({ key: `workflow-${w.workflowId}`, tone: "warning", text: "workflowFailed", values: { name: w.name, reason: w.errorCode ?? "" }, href: `/workflows/${w.workflowId}` });
  for (const c of connections) items.push({ key: `connection-${c.id}`, tone: "warning", text: c.status === "expired" ? "connectionExpired" : "connectionError", values: { provider: c.provider }, href: "/integrations" });
  for (const d of documents) items.push({ key: `document-${d.id}`, tone: "warning", text: "documentFailed", values: { name: d.filename }, href: `/memory/${d.spaceId}` });
  if (decisions.proposals > 0) items.push({ key: "proposals", tone: "info", text: "memoryProposals", values: { count: decisions.proposals }, href: "/memory" });
  if (decisions.accessRequests > 0) items.push({ key: "access", tone: "info", text: "accessRequests", values: { count: decisions.accessRequests }, href: "/memory" });
  if (pluginRequests > 0) items.push({ key: "plugin-requests", tone: "info", text: "pluginRequests", values: { count: pluginRequests }, href: "/integrations" });
  for (const todo of todos) items.push({ key: `admin-${todo.key}`, tone: todo.tone, todo, href: todo.href });
  return items.slice(0, HOME_LIMITS.attention);
});

/**
 * "Reprendre": recent conversations (the sidebar's), meetings, documents and artifacts; the clients worked on lately.
 * `home_continue` (the modules' `meetings_list` (4), `my_recent_documents` (4) and `recent_artifact_messages` of the
 * six newest conversations) is asked once the conversations are read (the layout's read, usually done).
 */
export const loadContinue = cache(async (ctx: MemberContext): Promise<{ items: ContinueItem[]; clients: { id: string; name: string }[] }> => {
  const supabase = await createClient();
  const conversationsRead = safe("conversations", recentConversations(ctx.active.companyId, ctx.user.id), []).then((list) => list.filter((c) => !c.archivedAt));
  const [conversations, parts, clients] = await Promise.all([
    conversationsRead,
    conversationsRead.then((list) => section("continue", supabase.rpc("home_continue", { p_company: ctx.active.companyId, p_conversations: list.slice(0, 6).map((c) => c.id) }))),
    safe("clients", listClientsLite(ctx.active.companyId), []),
  ]);
  const artifacts: ContinueItem[] = [];
  const seen = new Set<string>();
  for (const m of artifactMessagesFrom(parts?.artifact_messages)) {
    // The newest version of each artifact once (an artifact written again keeps its id).
    for (const a of artifactsIn(m.content).reverse()) {
      const key = `${m.conversationId}:${a.key}`;
      if (seen.has(key)) continue;
      seen.add(key);
      artifacts.push({ kind: "artifact", id: `${m.id}:${a.key}`, title: a.title, at: m.createdAt, conversationId: m.conversationId, artifactKind: a.kind });
    }
  }
  const items = mixRecent(
    [
      ...conversations.slice(0, 6).map((c): ContinueItem => ({ kind: "conversation", id: c.id, title: c.title, at: c.lastMessageAt, clientName: c.clientName, shared: c.kind === "shared" })),
      ...meetingSummariesFrom(parts?.meetings, ctx.user.id).map((m): ContinueItem => ({ kind: "meeting", id: m.id, title: m.title, at: m.startedAt, status: m.status })),
      ...recentDocumentsFrom(parts?.documents).map((d): ContinueItem => ({ kind: "document", id: d.id, title: d.filename, at: d.at, spaceId: d.spaceId })),
      ...artifacts,
    ],
    HOME_LIMITS.continue,
  );
  return { items, clients: recentClientsFirst(clients, conversations, HOME_LIMITS.clients).map((c) => ({ id: c.id, name: c.name })) };
});

/**
 * The page's frame (CLAUDE.md §11): the setup checklist — what onboarding no longer asks, done when the company has it
 * (the Owner and Admins with the "company" scope) — and whether the company imported knowledge from former AI tools
 * (the import card). `home_setup` (an invitation waiting, a document; the knowledge import's `has_imported`); the
 * members and clients are reads the member layout and the sections already make (React cache: no second request).
 */
export const loadSetup = cache(async (ctx: MemberContext): Promise<{ imported: boolean; counts: { team: boolean; documents: boolean; clients: boolean } | null }> => {
  const companyId = ctx.active.companyId;
  const checklist = hasScope(ctx.active, "company");
  const supabase = await createClient();
  const [parts, members, clients] = await Promise.all([
    section("setup", supabase.rpc("home_setup", { p_company: companyId, p_checklist: checklist })),
    checklist ? companyMembers(companyId) : Promise.resolve([]),
    checklist ? listClientsLite(companyId) : Promise.resolve([]),
  ]);
  return {
    // Not read (a database without it): no suggestion.
    imported: parts ? parts.imported === true : true,
    counts: checklist ? { team: members.filter((m) => m.status === "active").length > 1 || parts?.invitations === true, documents: parts?.documents === true, clients: clients.length > 0 } : null,
  };
});

/**
 * Starts every section's reads at once, beside the page's frame (the sections then take the same reads through React
 * cache): measured, the sections otherwise started a round trip later, once the frame's own reads were back.
 */
export function preloadHome(ctx: MemberContext) {
  void loadToday(ctx);
  void loadAttention(ctx);
  void loadContinue(ctx);
  // The section adds its own fallback; this one only keeps a failure from going unhandled before it does.
  favoriteApps(ctx, 4).catch(() => undefined);
}
