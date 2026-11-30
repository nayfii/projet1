import { QUOTA_WARNING_RATIO } from "@/modules/usage/quota";

/**
 * The administration's "À faire" (what needs the boss's attention now: tools to approve, credits close to their
 * end, people near their limit, a full team), as data: the administration's overview and the home page
 * (Mission 26, "À regarder") show the same list from the same rule. `text` and `action` are keys under
 * `adminOverview` (messages/*.json); each caller reads only what the person's scopes already show.
 */
export type CompanyTodo = {
  key: "tools" | "credits" | "video" | "people" | "seats";
  tone: "warning" | "info";
  text: string;
  values: Record<string, number>;
  /** People near their limit (the caller formats the list in the person's language). */
  names?: string[];
  href: string;
  action: string;
};

export type CompanyTodoInput = {
  /** Company tools waiting for approval (the "agents" scope), else 0. */
  pendingTools: number;
  /** The company's credits this month (the "usage" or "quotas" scope), else null. */
  credits: { used: number; limit: number } | null;
  video: { used: number; limit: number } | null;
  /** Active colleagues at 80 % of their own limit or more (by name). */
  nearLimit: string[];
  /** The plan's seats and the active members (the "members" scope), else null. */
  seats: { limit: number | null; active: number } | null;
};

export const percentOf = (used: number, limit: number) => (limit > 0 ? Math.round((used / limit) * 100) : used > 0 ? 100 : 0);

export function companyTodos(input: CompanyTodoInput): CompanyTodo[] {
  const todos: CompanyTodo[] = [];
  if (input.pendingTools > 0) {
    todos.push({ key: "tools", tone: "info", text: "todo.tools", values: { count: input.pendingTools }, href: "/admin/agents", action: "todo.review" });
  }
  const credits = input.credits;
  if (credits && (credits.limit <= 0 || credits.used >= credits.limit * QUOTA_WARNING_RATIO)) {
    const p = percentOf(credits.used, credits.limit);
    todos.push({ key: "credits", tone: "warning", text: p >= 100 ? "todo.creditsOut" : "todo.creditsLow", values: { percent: p }, href: "/admin/quotas", action: "todo.quotas" });
  }
  const video = input.video;
  if (video && video.limit > 0 && video.used >= video.limit * QUOTA_WARNING_RATIO) {
    const p = percentOf(video.used, video.limit);
    todos.push({ key: "video", tone: "warning", text: p >= 100 ? "todo.videoOut" : "todo.videoLow", values: { percent: p }, href: "/admin/quotas", action: "todo.quotas" });
  }
  if (input.nearLimit.length > 0) {
    todos.push({ key: "people", tone: "warning", text: "todo.people", values: { count: input.nearLimit.length }, names: input.nearLimit.slice(0, 3), href: "/admin/quotas", action: "todo.quotas" });
  }
  if (input.seats?.limit && input.seats.active >= input.seats.limit) {
    todos.push({ key: "seats", tone: "info", text: "todo.seats", values: { limit: input.seats.limit }, href: "/admin/members", action: "todo.members" });
  }
  return todos;
}
