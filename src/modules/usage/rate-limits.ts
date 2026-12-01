/**
 * Per-person rate limits on the requests that make an AI work (docs/SECURITY.md §1 "Rate limits").
 * Credits and quotas bound what a company spends in a month; these bound how fast ONE person may ask,
 * so a script, a stolen session or a loop cannot burn a month's credits in minutes or flood a provider.
 * Counted in the database per person and kind of request (`take_rate_limit`, fixed windows), so every
 * server instance shares the same count. Generous for someone working by hand.
 *
 * Our team changes a limit here (it goes out with the next version); the values are documented in
 * docs/SECURITY.md. One request = one call of the route or action, whatever it costs in credits.
 * Avatars keep their own daily limit (`AVATAR_DAILY_LIMIT`); deferred work our server starts by itself
 * (learning, titles, workflow schedules) is not counted against the person.
 *
 * The database accepts these names only (`take_rate_limit` refuses any other: docs/SECURITY.md "Pre-launch review", P2).
 * A new kind needs a migration that adds its name there too; `tests/unit/prelaunch-hardening.test.ts` fails until it
 * does (the limiter lets a request through when the counter answers an error, so a missing name would stop limiting).
 */
export const RATE_LIMITS = {
  /** `/api/chat`: a message, Regenerate, an app run, "@Albert", an image, a Confronter run. */
  chat: { max: 30, windowSeconds: 60 },
  /**
   * Deep research (CHAT_PARITY 17.4), on top of `chat`: each plan written (a light model) and each research run (several
   * searches and a report). A research takes minutes: thirty an hour is far more than a person asks by hand.
   */
  research: { max: 30, windowSeconds: 3600 },
  /** `/api/dictation` (one part every few seconds while speaking) and `/api/dictation/clean`. */
  dictation: { max: 120, windowSeconds: 60 },
  /** A workflow's "Lancer un test" and manual runs. */
  workflow_run: { max: 20, windowSeconds: 60 },
  /** The workflow editor's copilot. */
  copilot: { max: 20, windowSeconds: 60 },
  /**
   * Cendr Meeting: a recorded part (about one a minute; a backlog after a network cut is sent at once,
   * the browser waits when refused), starting, ending, importing or retrying a meeting.
   */
  meeting: { max: 120, windowSeconds: 60 },
  /**
   * Cendr Meeting's AI work a person asks for (Mission 25): a follow-up e-mail, the next meeting's brief, a
   * comparison, a report written again for another kind of meeting.
   */
  meeting_ai: { max: 20, windowSeconds: 60 },
  /** Live highlighting while typing (`/api/hide/detect`): no AI, but it tells whether a word is on the company's lists. */
  hide_detect: { max: 240, windowSeconds: 60 },
  /**
   * Connected apps used from the chat (Mission 18): each read the AI makes during an answer (at most 4 per
   * answer), each write proposed, and each confirmation of a write.
   */
  plugin: { max: 60, windowSeconds: 60 },
  /**
   * Files our server builds from an answer or an artifact (PDF, Word, Excel, CSV, PowerPoint, HTML: CHAT_PARITY 16.4).
   * No AI and no credits, but server time: a person downloading by hand never reaches it.
   */
  export: { max: 60, windowSeconds: 60 },
  /**
   * "Exporter mes données" and the company's export (Mission 07 part 2): each builds a ZIP of everything on our
   * server. One at a time per person and kind anyway (`request_data_export`); this bounds how often.
   */
  data_export: { max: 5, windowSeconds: 3600 },
  /** Deleting one's account, scheduling or cancelling the company's deletion (each attempt checks an e-mail or a name, and a code). */
  data_deletion: { max: 10, windowSeconds: 3600 },
  /**
   * Knowledge import: each PDF or Word file of an export read on our server (`/api/knowledge-import/extract`: CPU, no
   * AI). An export sends at most `IMPORT_LIMITS.binaries` (20) such files: three whole imports in ten minutes still pass.
   */
  knowledge_import: { max: 60, windowSeconds: 600 },
} as const satisfies Record<string, { max: number; windowSeconds: number }>;

export type RateBucket = keyof typeof RATE_LIMITS;

/** What a refused request answers (HTTP 429): the code and the seconds to wait. */
export type RateLimited = { error: "rate_limited"; retryAfter: number };
