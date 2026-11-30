import { GRID, type WfGraph } from "./graph";
import type { ScheduleFrequency } from "./schedule-intent";

/**
 * A scheduled task made from the chat (CHAT_PARITY 17.2) is an ordinary workflow on the one engine: a schedule,
 * one AI step that does the request, and "Publier dans une conversation" for its result. Built here once, for
 * the "Planifier" card (what it shows and estimates) and for our server (what it creates): the same graph.
 */

export type ChatSchedule = { frequency: ScheduleFrequency; time: string | null; weekday: number | null };

export const TASK_REQUEST_MAX = 2000;

export function scheduleConfig(schedule: ChatSchedule): Record<string, unknown> {
  return {
    frequency: schedule.frequency,
    ...(schedule.frequency !== "hourly" ? { time: schedule.time ?? "08:00" } : {}),
    ...(schedule.frequency === "weekly" ? { weekday: String(schedule.weekday ?? 1) } : {}),
  };
}

/** `model`: a model of the company, or null for its default (Auto when it has none). */
export function scheduledTaskGraph(input: { schedule: ChatSchedule; request: string; model: string | null; conversationId: string }): WfGraph {
  return {
    nodes: [
      { id: "n1", type: "trigger.schedule", position: { x: 0, y: 0 }, config: scheduleConfig(input.schedule) },
      { id: "n2", type: "ai.generate", position: { x: 0, y: GRID.row }, config: { prompt: input.request.slice(0, TASK_REQUEST_MAX), ...(input.model ? { model: input.model } : {}) } },
      { id: "n3", type: "action.post_conversation", position: { x: 0, y: GRID.row * 2 }, config: { conversation: input.conversationId, content: "{{steps.n2.text}}" } },
    ],
    edges: [
      { id: "e-n1-n2-out", source: "n1", target: "n2", handle: "out" },
      { id: "e-n2-n3-out", source: "n2", target: "n3", handle: "out" },
    ],
  };
}

/** The workflow's name: the request's first words. */
export function taskName(request: string): string {
  const text = request.replace(/\s+/g, " ").trim();
  return text.length <= 60 ? text : `${text.slice(0, 59).replace(/\s+\S*$/, "")}…`;
}
