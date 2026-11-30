import { isObject, list, parseJsonBlock, text } from "./json";

/**
 * Timelines in answers (docs/CHAT_PARITY.md CP-15, step 15.3): a ```timeline block holding JSON — dated events in
 * order —, checked here by hand with bounds (pure and light: the chat's first load reads every answer's blocks).
 *
 *     ```timeline
 *     {"title": "Projet Atlas", "events": [
 *       {"date": "2026-01-15", "title": "Lancement", "text": "Réunion avec le client"},
 *       {"date": "Mars 2026", "title": "Première livraison"}
 *     ]}
 *     ```
 *
 * A date is written as the model wrote it; an ISO date (2026-01-15, 2026-01) is shown in the person's language.
 */

export const TIMELINE_LIMITS = { events: 40, title: 120, date: 40, event: 120, text: 400 } as const;

export type TimelineEvent = { date: string; title: string; text: string };
export type Timeline = { title: string; events: TimelineEvent[] };

/** An ISO day or month (2026-01-15, 2026-01), read as a date in the view. */
export const ISO_DATE = /^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/;

/** A ```timeline block's inside, checked (null: it stays code). */
export function readTimeline(inner: string): Timeline | null {
  const value = parseJsonBlock(inner);
  const items = value && list(value.events, TIMELINE_LIMITS.events);
  const title = value && text(value.title, TIMELINE_LIMITS.title, false);
  if (!items || title == null) return null;
  const events: TimelineEvent[] = [];
  for (const item of items) {
    if (!isObject(item)) return null;
    const date = text(item.date, TIMELINE_LIMITS.date);
    const name = text(item.title, TIMELINE_LIMITS.event);
    const about = text(item.text, TIMELINE_LIMITS.text, false);
    if (date === null || name === null || about === null) return null;
    events.push({ date, title: name, text: about });
  }
  return { title, events };
}

/** A timeline in the exports: one line per event, its date first. */
export const timelineAsMarkdown = (timeline: Timeline) => timeline.events.map((e) => `- **${e.date}** — ${e.title}${e.text ? ` — ${e.text}` : ""}`).join("\n");
