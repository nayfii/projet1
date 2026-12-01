# Observability (V1.1, phase 10)

What we can see of the platform in operation, without ever seeing what customers wrote.

## What exists

| Need | How | Where |
|---|---|---|
| Structured logs | One JSON line per event (`src/lib/log.ts`): level, event, short codes, numbers, ids, time. Keys that usually carry content or personal data (`content`, `text`, `prompt`, `message`, `email`, `name`, `token`…) are dropped whatever the caller passes; strings are cut at 120 characters (unit test `tests/unit/log.test.ts`) | Vercel → project → **Logs** (and any log drain added there) |
| Liveness | `GET /api/health`: 200 `{status:"ok", version, checks:{database:{ok, ms}}}` when the site and the database answer within 3 s, otherwise 503. Public, no data | Any uptime service; `.github/workflows/uptime.yml` |
| Alerts | `.github/workflows/uptime.yml` checks `/api/health` every 10 minutes (3 tries). A failed run is an alert: GitHub e-mails it to whoever watches the repository's Actions. Needs the repository variable `APP_URL` | GitHub → Actions |
| Workflow runs | Each finished run logs `workflow.run_finished` (run, workflow, status, mode, trigger, error code, duration). Each clock run logs `cron.tick` (counts, duration) and is recorded in `platform_heartbeats` | Logs; our console → **Santé → Opérations** |
| Workflows' clock | Last run, schedules started, runs executed. "En retard" after 15 minutes, "Jamais lancée" when it never ran (then `CRON_SECRET` / `APP_URL` are missing) | Our console → Santé → Opérations |
| Execution queue | Active workflows, waiting runs, failures over 24 h, most frequent error code, stuck runs (executor vanished; they are resumed at the clock's next run), oldest waiting run | Same |
| Knowledge imports | In progress, started and finished over 24 h, stopped for more than an hour | Same |
| Connected apps | Per service: active connections, to reconnect (expired or refused), revoked. Each call to an app logs `integration.call` (service, capability, read/write, outcome, duration) | Same, and Logs |
| Latencies | Per feature (chat, dictation, memory, workflow…): requests, errors, median and 95th percentile over 24 h, from `usage_events.latency_ms`; since Mission 08 also the median time to the model's first character (`usage_events.first_token_ms`, written by the engine for every model call) | Same |
| Model health (Mission 09) | Each text model over 24 h: requests, outages (the errors that make Auto and the failover choose another model), first character (median / 95th percentile), median duration, share of input read from the providers' cache, status (operational / disturbed / down); from `usage_events` (`platform_provider_health` → `models`). The router reads the same counts over 15 minutes (`model_health_snapshot`, every 30 s in the background) plus each server's own circuit per model | Our console → Santé → "Par modèle (24 heures)" |
| Chat turn stages (Mission 08) | Each chat answer's stages, timed from the moment the request arrives: median and 95th percentile per stage over 24 h, from `usage_events.stages` (see "Stage timings" below); every turn also writes one `chat.turn` log line with all stages | Our console → Santé → Opérations → "Réponses du chat : temps par étape"; Logs |
| AI providers | Per provider: requests, error rate, average latency, last success, live test (existed before V1.1) | Our console → Santé |
| Dictation | `Server-Timing` (checks, model, total) on each part; `cendr:dictation:*` timing marks in the browser (docs/DICTATION.md) | Browser developer tools |
| Deployments | Versions page (v1.0, v1.1…), the version check with demo accounts, Vercel's deployment history | Our console → Versions / Aperçu; Vercel |
| Audit | Sign-ins, permission changes, transfers, masking events (metadata), blocked requests, integration writes; our team's actions | Company → Journal d'activité; our console → Journal |

Our team's indicators come from `platform_operations_health` (a database function for platform admins
only, tested: `tests/integration/operations.test.ts`). It returns counts, codes and times. It never
returns a workflow's name or data, a document, a message or a person's name. Company Owners and members
cannot call it. Nobody signed in can read `platform_heartbeats`; only our server writes it.

## Events logged

| Event | Level | Fields |
|---|---|---|
| `cron.tick` | info | scheduled, emails, executed, ms |
| `cron.refused` | warn | configured |
| `cron.heartbeat_failed` | error | — |
| `workflow.run_finished` | info / warn (failed) | run, workflow, status, mode, trigger, code, ms |
| `webhook.refused` | warn | workflow, code |
| `integration.call` | info / warn | provider, capability, kind, outcome, ms |
| `rate_limit.refused` | info | bucket, user (the first refusal of a window; also in the company's activity log as a blocked request) |
| `rate_limit.unavailable` | warn | bucket, code (the counter could not be read; the request went on) |
| `rate_limit.unknown_bucket` | error | bucket (the database does not know this kind of request: `RATE_LIMITS` changed without its migration; the request went on unlimited — fix at once) |
| `health.database_down` | error | ms |
| `ai.call` | info / warn (error) | feature, provider, model (catalogue id), status (`ok`, `error`, `aborted`, `refused` for a credit budget), code (provider error code, `timeout`, `budget_exceeded`), stream_ms, first_token_ms, in_tokens, out_tokens, cached_tokens, cache_write_tokens (Anthropic, when reported), estimated, searches — one line per model call through the engine (`providers/server/call-model.ts`), **one per attempt** when a failover tried several models (Mission 09); media calls (speech, images) add `kind` and have no token counts |
| `chat.summary` | info | status (`saved`, `skipped`), messages, through_seq, chars — a conversation's summary refreshed after an answer (Mission 10) |
| `chat.turn` | info / warn (error) | kind (`answer`, `confront`, `image`, `post`, `refused`), status (`ok`, `error`, `stopped`, `posted`, `refused`), code, provider, auto, and the stage timings `scope_ms`, `intent_ms`, `model_ms`, `context_ms`, `tools_ms`, `first_token_ms`, `execution_ms`, `verification_ms`, `usage_ms`, `memory_ms`, `total_ms` (only the stages the turn went through) |

These come in addition to the older error lines (database insert failures with their codes, sign-in
failures with their codes). None of them contains a prompt, an answer, a document or a masked value.

## Stage timings (Mission 08)

A chat turn (`POST /api/chat`) runs as named stages, one after the other, timed by a stage clock
(`src/lib/stage-clock.ts`) started when the request arrives. The durations add up to the total; the first
character is a moment, not a stage. Codes and numbers only.

| Stage | What it covers (code) |
|---|---|
| `scope` | Sign-in check and rate limit (route), the conversation (RLS), its app or "@Albert", participants and group rules, the recent history window (`turnScope`) |
| `intent` | What is asked, by rules: new message, Regenerate or Confronter, attachments, mention, image request (`turnIntent`) |
| `model` | The model (mention, choice, app's models, Auto) and the credits — the engine's gate; Confronter's plan (`turnModel`) |
| `context` | Hide (masker, masking), Who Can Help, the person's message saved, group intersection, history, memory through the Context Gateway, personal notes (`turnContext`) |
| `tools` | Web search switch, app instructions and format, the system prompt and the budgeted context (`turnTools`) |
| `first_token` | Moment the model's first character reached our server and was sent on (what the person waits for, minus the network and the browser) |
| `execution` | The answer row, then the model's stream until its end (`runTurn` → `callModel`) |
| `usage` | The usage row and the quota re-read for the browser |
| `verification` | Source Proof (passages the answer cited) and the answer stored |
| `memory` | Learning queued (the learning itself runs after the answer, `after()`) |
| `total` | Request arrival → the moment the line or row was written |

Where they go: the answer's usage row keeps `scope` → `execution`, `first_token` and `total` (as known when
the engine charges the answer, at the end of its stream) in `usage_events.stages`; the `chat.turn` log line
has every stage, including the three after the answer. Our console's Opérations panel shows the median and
95th percentile of each stored stage for chat answers (`platform_operations_health` → `stages`). Images,
Confronter and messages posted without an answer log their own `chat.turn` line (kind); only answers are
aggregated in the panel.

## Not in place (and why)

- **An error-tracking service** (Sentry or similar): it needs an account, a data-processing agreement and
  an EU region. That is the founder's decision (CLAUDE.md §9: paid services). Until then: Vercel logs and
  the uptime alert.
- **Log retention and search**: Vercel keeps logs for a limited time that depends on the plan. Longer
  retention needs a log drain to an EU service, also a decision.
- **Paging**: alerts go by e-mail (GitHub). There is no phone paging.
- **Real-user performance**: page speed is measured in tests (`e2e/perf.spec.ts`, docs/STATUS.md), not
  collected from real visitors. Server-side, the chat's time to first character is now recorded for every
  answer (stage timings above); the browser's part (rendering) is not collected.
- **A request correlation id** across log lines: the `chat.turn` and `ai.call` lines of one turn are not
  linked by an id yet.
