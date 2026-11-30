import "server-only";
import { cache } from "react";
import type { MemberContext } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { logEvent } from "@/lib/log";
import { artifactsIn } from "@/modules/artifacts/parse";
import { listClientsLite, recentClientsFirst } from "@/modules/clients/server/queries";
import { recentArtifactMessages, recentConversations } from "@/modules/conversations/server/queries";
import { myConnectionProblems, myPendingPluginActions, pluginRequestsToDecide } from "@/modules/integrations/server/queries";
import { listMeetings, myMeetingActions } from "@/modules/meetings/server/queries";
import { memoryDecisionsWaiting, memoryTodosFor, myFailedDocuments, myRecentDocuments } from "@/modules/memory/server/queries";
import { loadCompanyTodos } from "@/modules/organizations/server/company-todos";
import type { CompanyTodo } from "@/modules/organizations/company-todos";
import { listMembers } from "@/modules/organizations/server/queries";
import { getMyQuota } from "@/modules/usage/server/quota";
import { myWorkflowProblems, pendingApprovals } from "@/modules/workflows/server/queries";
import { concernsMe, HOME_LIMITS, mixRecent, readDay, sortToday, type ContinueItem, type TodayItem } from "../rules";

/**
 * The home page's daily view (Mission 26, docs/ARCHITECTURE.md §A3 "Daily view"). Each section is read on its
 * own (the page streams them, so it never waits for the slowest), every list from the module that owns it,
 * with the person's own session (RLS) — no service role, no model call. Each loader is read once per request
 * (React cache: the briefing line reuses Today's and Attention's), and a source that fails leaves its section
 * without it rather than failing the page.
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

/** The person's own to-dos still open (their table; RLS: only them). */
async function myTasks(ctx: MemberContext) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("personal_tasks")
    .select("id, title, due_on, created_at")
    .eq("company_id", ctx.active.companyId)
    .eq("user_id", ctx.user.id)
    .is("done_at", null)
    .order("created_at", { ascending: false })
    .limit(50);
  return (data ?? []).map((t): TodayItem => ({ kind: "task", id: t.id, title: t.title, dueOn: t.due_on, createdAt: t.created_at, done: false }));
}

/** Most items "Aujourd'hui" holds (the first ones show, the others one click away). */
export const TODAY_MAX = 30;

/** "Aujourd'hui": what is mine to do, from every source, in one order (`sortToday`). */
export const loadToday = cache(async (ctx: MemberContext): Promise<TodayItem[]> => {
  const firstName = ctx.profile.fullName?.trim().split(/\s+/)[0] ?? null;
  // The colleagues' names are read beside the rest (not after the tasks: no second wait); shared, see `companyMembers`.
  const [tasks, actions, todos, approvals, cards, people] = await Promise.all([
    safe("tasks", myTasks(ctx), []),
    safe("meeting_actions", myMeetingActions(ctx, 20), []),
    safe("memory_todos", memoryTodosFor(ctx, firstName, 40), []),
    safe("approvals", pendingApprovals(ctx), []),
    safe("plugin_cards", myPendingPluginActions(ctx, 10), []),
    firstName ? safe("members", companyMembers(ctx.active.companyId), []) : Promise.resolve([]),
  ]);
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

/** "À regarder": what is broken, late or close to a limit, for this person; for the Owner and Admins, also what their scopes show on the administration. */
export const loadAttention = cache(async (ctx: MemberContext): Promise<AttentionItem[]> => {
  const quota = safe("quota", getMyQuota(ctx.active.companyId, { deletionDueAt: ctx.active.deletionDueAt ?? null }), null);
  const [workflows, connections, documents, decisions, pluginRequests, todos, credits] = await Promise.all([
    safe("workflows", myWorkflowProblems(ctx, 3), []),
    safe("connections", myConnectionProblems(ctx), []),
    safe("documents", myFailedDocuments(ctx, 3), []),
    safe("memory_decisions", memoryDecisionsWaiting(ctx), { proposals: 0, accessRequests: 0 }),
    safe("plugin_requests", pluginRequestsToDecide(ctx), 0),
    safe("company_todos", loadCompanyTodos(ctx, quota, companyMembers), []),
    quota,
  ]);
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

/** "Reprendre": recent conversations (the sidebar's), meetings, documents and artifacts; the clients worked on lately. */
export const loadContinue = cache(async (ctx: MemberContext): Promise<{ items: ContinueItem[]; clients: { id: string; name: string }[] }> => {
  // Everything starts at once; only the artifacts wait for the conversations (the layout's read, usually done).
  const conversationsRead = safe("conversations", recentConversations(ctx.active.companyId, ctx.user.id), []).then((list) => list.filter((c) => !c.archivedAt));
  const [conversations, meetings, documents, artifactMessages, clients] = await Promise.all([
    conversationsRead,
    safe("meetings", listMeetings(ctx, 4), []),
    safe("documents", myRecentDocuments(ctx, 4), []),
    conversationsRead.then((list) => safe("artifacts", recentArtifactMessages(list.slice(0, 6).map((c) => c.id), 6), [])),
    safe("clients", listClientsLite(ctx.active.companyId), []),
  ]);
  const artifacts: ContinueItem[] = [];
  const seen = new Set<string>();
  for (const m of artifactMessages) {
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
      ...meetings.map((m): ContinueItem => ({ kind: "meeting", id: m.id, title: m.title, at: m.startedAt, status: m.status })),
      ...documents.map((d): ContinueItem => ({ kind: "document", id: d.id, title: d.filename, at: d.at, spaceId: d.spaceId })),
      ...artifacts,
    ],
    HOME_LIMITS.continue,
  );
  return { items, clients: recentClientsFirst(clients, conversations, HOME_LIMITS.clients).map((c) => ({ id: c.id, name: c.name })) };
});
