# Master plan — the 30 missions (master protocol V2)

Started 2026-11-28. The founder's programme to take Cendr from "looks finished" to "really works, tested, fast,
secure". Permanent rules: CLAUDE.md §15. Inputs: docs/ARCHITECTURE.md (map, engines that exist, risks R1–R13),
docs/FEATURE_MATRIX.md (352 requirements and their real state), docs/FUNCTIONAL_AUDIT.md (browser), 
docs/PERFORMANCE_BASELINE.md (budgets), docs/DEPENDENCIES_AND_BLOCKERS.md (what the founder must provide).
Mission numbers below are the founder's; docs/FEATURE_MATRIX.md used a provisional numbering, mapped at the end.

**Every mission follows** inspect → understand → check existing (ARCHITECTURE §A3) → deduplicate → plan → risks →
baseline → implement → review → test → fix → retest → performance → document → commit → update this file.
**Common acceptance for all missions**: CLAUDE.md §15 definition of done; unit + integration green in CI; the
affected e2e specs green locally; no regression beyond the budgets of docs/PERFORMANCE_BASELINE.md; FR/EN; no secret.
**Common rollback**: each mission lands as small commits on the preview branch (Vercel preview, revert by commit);
database changes are additive migrations only (`migrations-safety.test.ts`); production moves only by "Lancer".

## Status board

| # | Mission | Depends on | Status | Main inputs |
|---|---|---|---|---|
| 01 | Repository discovery | — | **Done 2026-11-28** | docs/ARCHITECTURE.md Part A |
| 02 | Previous roadmap recovery | 01 | **Done 2026-11-28** | docs/FEATURE_MATRIX.md (352 rows) |
| 03 | Functional reality audit | 01 | **Done 2026-11-28** (177 controls, 0 dead, 21 problems; fixes in progress) | docs/FUNCTIONAL_AUDIT.md |
| 04 | Architecture & performance review | 01 | **Done 2026-11-28** (baseline and blocking budgets; raw results in docs/perf/) | ARCHITECTURE §A6, PERFORMANCE_BASELINE |
| 05 | Development safety net | 01 | **Done 2026-11-28** (CI runs integration; e2e in CI planned in 29) | TEST_STRATEGY, HANDOFF, DEPENDENCIES |
| 06 | Security foundations | 03–05 | **Done 2026-11-29** (part 1 2026-11-28: R1, R8; part 2: R5, rate limits, nonce CSP, data delimiting, Hide titles). Left: repository public, deploy protection (R9) | R1, R5, R8, SECURITY.md §4 |
| 07 | Data architecture & lifecycle | 06 | **Done 2026-11-29** (part 1: bounded reads, stuck documents, deletion propagation, retention on the clock; part 2: "Exporter mes données", the company's export, account deletion, company deletion after a grace period — SEC-19, scenario J). Left: founder decisions (DEPENDENCIES #14), the durable minute clock, durations still to decide | R2, R3, matrix (retention, deletion, export) |
| 08 | Cendr Intelligence Engine | 07 | **Done 2026-11-29** (one engine for every model call, named and timed chat stages, time to first token −20 to −28 %) | R4, R10, A2.1 |
| 09 | Model gateway | 08 | **Done 2026-11-29** (observed health per model, circuits, failover with a note under the answer; workflow AI steps fail over too, same rules) | A3 Model Gateway |
| 10 | Intelligent routing & token optimisation | 09 | **Done 2026-11-29** (stable prompt + Anthropic marks, tiers with escalation, summary of long conversations, credit budgets; quality needs real keys) | R6, R7 |
| 11 | Consciousness data model | 07 | **Done 2026-11-29** (kinds task/deadline, expired state, freshness and confirmation, edit history; "category" = the existing kind) | CONSCIOUSNESS.md §10 |
| 12 | Consciousness write & maintenance | 11, 08 | **Done 2026-11-29** (contradictions to a person, never overwritten; on the clock: expiry, duplicate/contradiction flags, re-indexing). Left: relations; quality with real models (credit) | matrix CON-14/17/20 |
| 13 | Consciousness retrieval & controls | 11, 12 | **Done 2026-11-29** (words by prefix, deterministic rerank, "why" in Source Proof, Control Center; measured on the simulated index). Left: real-embeddings benchmark (credit) | matrix CON-19/22/24 |
| 14 | Universal chat architecture | 08, 09 | **Done 2026-11-29** (14.1 block registry, 14.2 typed parts that survive a model switch, 14.3 the chat page split: 94 components drawn per key instead of 249) | R2, R10, CHAT_PARITY.md |
| 15 | Interactive response engine | 14 | **Done 2026-11-30** (15.1 diagrams, formulas, highlighted code; 15.2 quizzes and flashcards; 15.3 forms, calculators, timelines, comparisons). Left (P2–P3): more chart types, inline visuals, maps (founder: map provider) | matrix CHAT rows, CHAT_PARITY.md |
| 16 | Artifacts & right panel | 14 | **Done 2026-11-29** (16.1 live HTML apps in a sandboxed frame; 16.2 the chat edits the open document or a selected passage; 16.3 restore, undo, compare; 16.4 PowerPoint and web-page downloads, present mode). Left: selection edit in spreadsheets and slides, PowerPoint speaker notes and images, real-model checks (credit) | `artifacts/*`, CHAT_PARITY.md |
| 17 | Multimodal & research | 14, 09 | **Partly done 2026-11-30** (17.1 read aloud with device voices; 17.2 scheduled tasks from the chat; 17.3 a workflow from the conversation; 17.4 deep research with a budget per research). Left: 17.5 code execution (founder's choice), natural voices and voice conversation, OCR, a second image provider; real-model checks (credit) | DEPENDENCIES (search, sandbox), CHAT_PARITY.md |
| 18 | Universal integration framework | 06 | **Done 2026-11-29** (one tool registry; the chat reads connected apps and proposes writes the person confirms; dynamic selection; simulated test provider). Real providers: Mission 19 | R8, `integrations/*`, INTEGRATIONS.md |
| 19 | Priority integrations (P0) | 18 + OAuth apps | Blocked by OAuth apps | DEPENDENCIES #6 |
| 20 | Integration marketplace | 18 | **Done 2026-11-29** (catalogue by category, permissions in plain words, statuses incl. last sync and "En attente de validation", requests to the Owner, entries beyond P0 "Bientôt" only) | INTEGRATIONS.md |
| 21 | Workflow execution engine | 07, 18 | **Done 2026-11-29** (approvals, parallel branches, error policy per step, budget and steps per run, chains that cannot loop, the clock in concurrent batches with lag). Left: e-mail notices (sender), the 1-minute clock (hosting) | R3, R5, WORKFLOWS.md |
| 22 | Workflow builder & copilot | 21 | **Done 2026-11-30** (editor redone 2026-11-28; guided mode — one sentence, the proposal, missing connections with Plugins, Tester, Activer with the warning — in the same editor and copilot; cost estimate per run in credits from the catalogue; with CHAT_PARITY 17.2 and 17.3: scheduled tasks and a workflow from the chat). Left: real-model quality of the proposals (credit), connecting a missing app needs OAuth apps (DEP #6) | WORKFLOWS.md |
| 23 | Agent engine | 08, 18, 21 | **Done 2026-11-30** (the apps framework extended: tools from the one registry by kind of data, five autonomy levels with a ceiling, the company's maximum per role and the person lowering only, a budget per run and a call limit that stop a loop, the run's report under each answer; scenarios H and L with the simulated provider). Left: a "Lancer une appli" workflow node (APP-18), a builder from one sentence (APP-16), test runs (APP-17), real apps (OAuth apps, DEP #6), defaults to confirm (DEP #15) | matrix AGT rows |
| 24 | Cendr Meeting capture | 07, 06 | **Step A done 2026-11-29** (record / import, background transcription and report, link, chat with Source Proof, rights, deletion; docs/MEETINGS.md). Left: real-model checks (OpenAI credit), the worker hosted for video imports; step B | dictation pipeline to reuse |
| 25 | Cendr Meeting intelligence | 24, 12 | **Step B done 2026-11-29** (speakers with manual correction, report templates per kind, actions with owner and state, follow-up draft sent only through a confirmation card, next meeting's brief, comparison, workflow trigger, access audit; docs/MEETINGS.md §11). Left: founder decisions (retention, consent, memory from meetings — DEP #12), real-model checks (OpenAI credit), CRM (needs a CRM plugin), step C | Meeting Minutes app to reuse |
| 26 | Daily intelligence & home | 12, 18, 21 | **Done 2026-11-29** (HOME-01–07: Today, À regarder, Reprendre, Agenda et e-mails, shortcuts by role; every list from its own module with the person's session, streamed, no model call). Left: scenario G's real mail and calendar (OAuth apps, DEPENDENCIES #6), PM tools | home page, Studio overview patterns |
| 27 | Design system & light mode | — | **Light mode done 2026-11-28** (pulled forward); **motion pass (27c) done 2026-11-30** (docs/MOTION_AUDIT.md: 22 findings fixed, 2 opportunities taken); **accessibility and visual checks (27b) done 2026-11-30** (docs/ACCESSIBILITY.md: contrast computed from the tokens, 934 pairs at AA; axe on 35 page states, 44 critical and 47 serious findings fixed; keyboard journeys; 15 visual snapshots). Open: field outlines below 3:1 (founder decision), Atmosphère's moving background measured by hand only | CLAUDE.md §14, MOTION.md, ACCESSIBILITY.md |
| 28 | Performance, fluidity & cost | 04 | Continuous (gate in every mission) + dedicated pass. **Pass 1 done 2026-11-29** (hotspots 1–7 of PERFORMANCE_BASELINE, measured: §7). **Pass 2 done 2026-11-30, except the home page's round trips** (blocks hydrated once, conversation pages of 100 messages, console lists by page, theme and LCP fixes: §7.18). **Pass 3 done 2026-11-30** (home 30 → 11 database requests, server back near the old page, warm first paint +17 %, cold +37–42 % — the page's own content; conversations' reads in one request, content painted at 260–304 ms: §7.20) | PERFORMANCE_BASELINE |
| 29 | End-to-end & enterprise readiness | most | Planned | scenarios A–O |
| 30 | Final reconciliation & release | all | Planned | founder's "Lancer" |

**Order changes (documented)**: 2026-11-29 — account/company export and deletion (Mission 07 part 2) moved after Missions 08 and 28 (quick wins): less visible to users, still required before launch (GDPR rights). Mission 27 (light mode) is pulled forward — independent, small, explicitly
requested. Mission 06 absorbs the high-severity security findings of the audit (R1, R5, R8) before any new
feature. Mission 07 absorbs R2 (1,000-message truncation: a correctness bug) and R3 (no durable runner).

## Missions

### 06 — Security foundations
- **Objective**: no leak between companies, clients, memories or providers by any route; secrets and tokens safe.
- **Current state**: RLS everywhere, 74 `private.*` helpers, isolation tests in CI. Gaps: R1 provider exclusion (`blocked_providers`) enforced only in chat (client "En bref", handover, promotion, workflow memory search send memory to any model, incl. superseded facts); R5 workflows run with the service role with rights re-checked in TypeScript; R8 token refresh without a lock, outbound calls without timeouts; no per-user rate limit; CSP allows inline scripts; prompt-injection defences on fetched content; repository public.
- **Plan**: (a) one shared "memory for a model" filter used by every path that sends memory to a model (provider policy + superseded facts) with tests per path; (b) workflow runtime: scoped client per run (or RPCs that take the actor) and a test that a missing company filter cannot leak; (c) refresh lock (row lock or advisory lock) + timeouts on outbound calls; (d) per-user rate limits on AI routes; (e) nonce-based CSP; (f) fetched content always wrapped as data in prompts.
- **Acceptance**: integration tests proving each path refuses a blocked provider; workflow isolation test; concurrent-refresh test; rate-limit test; CSP without `unsafe-inline` on pages (styles excepted if needed). **Performance**: no added round trip on the chat's hot path beyond 1 query. **Rollback**: per commit.
- **Part 1 — done 2026-11-28**: (a) one "memory for a model" rule on every path (R1); (c) one token refresh at a time + timeouts on outbound calls (R8). See docs/DEVELOPMENT_LOG.md.
- **Part 2 — done 2026-11-29** (acceptance met): (b) **R5**: a run's data door bound to one company and one actor (`workflows/server/run-data.ts`; content through `workflow_match_memory` / `workflow_add_memory_entry`, which check the actor in SQL), step code without a database client (`steps.ts`, lint), no service-role cast left — `tests/integration/workflow-isolation.test.ts`, design in docs/WORKFLOWS.md "Rights of a run"; (d) per-person rate limits on the chat, dictation, workflow runs, the copilot and Hide's detection (`usage/rate-limits.ts`, `take_rate_limit`; 429 + "Réessayez dans N s") — `tests/integration/rate-limit.test.ts`; on the chat path the count runs while the body is read (one query in parallel); (e) nonce-based CSP from the proxy, no `'unsafe-inline'` for scripts, Motion preview and zod adapted — `tests/unit/csp.test.ts`, `e2e/csp.spec.ts` (production build: no violation on sign-in, chat, workflow editor, our console); (f) content from outside the request delimited as data (`providers/untrusted.ts`) in the chat prompt, attachments, knowledge import, workflow AI steps, client brief and learning — `tests/unit/untrusted.test.ts`; Hide and titles (functional audit item 5): provisional title from the masked message, AI title keeps placeholders, old titles protected before a model reads them, bounded read — `tests/integration/hide-titles.test.ts`. Migration `20261129100001_security_foundations.sql` (additive).
- **Left**: data delimiting in the handover, suggestions, promotion and tool drafts (files of Mission 07's part 1; do when next touched); rate limits on the knowledge import's batches (by design); repository public and deploy-workflow protection (R9, founder's settings); the remaining risks of docs/SECURITY.md §4.

### 07 — Data architecture & lifecycle
- **Objective**: data correct at any size, deferred work reliable, retention/deletion/export real.
- **Current state**: R2 each turn reads the whole conversation (API cap 1,000 rows, oldest first → newest lost); R3 no durable runner (GitHub cron only from `main`, Vercel daily), documents stuck "processing", lazy retention; deletion of a memory entry leaves Source Proof copies; no account export/deletion; 19 legacy Studio tables unread.
- **Plan**: bounded context read (latest N + summary, see 10) and pagination everywhere a list can exceed 1,000; one job runner (Vercel cron every minute on Pro, or Supabase `pg_cron` + `pg_net` calling our cron route) shared by workflows, memory jobs, retention, stuck-document recovery; deletion propagation (Source Proof, index, caches) with a test; data export and account deletion for a person and a company.
- **Acceptance**: a 1,500-message conversation answers with its latest messages; a stuck document recovers; a deleted fact can no longer be retrieved or shown (scenario J). **Depends on founder**: Vercel Pro or pg_cron choice (DEPENDENCIES).
- **Part 1 — done 2026-11-29** (acceptance met, `tests/integration/data-lifecycle.test.ts`): (a) R2: one window reader, newest first (`conversations/history-window.ts`: ≤ 500 messages, ≈ 240,000 characters, a person's message always included), used by the chat turn, Regenerate, Confronter's estimate, tool drafts, handovers and memory suggestions; older messages counted and announced to the model; the page shows the newest 1,000 and counts the rest; lists past 1,000 rows on hot paths read by pages (`lib/supabase/pages.ts`: Hide's lists, `my_memory_spaces`, conversation files, Source Proof and learning of a page) or bounded (a memory page: 500 newest + true count). (b) R3: documents stuck "processing" claimed again after a 10-minute lease (3 attempts, then failed), from the clock and on the memory page; answers left "streaming" stored as stopped (Regenerate works); retention already decided applied in bounded batches (import proposals 30 days, OAuth states 10 minutes) — `lifecycle/server/maintenance.ts` on `/api/cron/workflows`. (c) Deletion of an entry or document removes its Source Proof quotes (shown "Source supprimée"), the briefs made from it, copies in approved suggestions and import proposals, and its index (triggers; `CONSCIOUSNESS.md` §4b). Migrations `20261129200001_data_lifecycle.sql`, `20261129200002_lifecycle_sweeps.sql`, `20261129200003_history_counts.sql` (additive). Performance: time to first token not worse (server-side, ~800 messages 382 → 344 ms; 30 messages equal); page render unchanged within noise.
- **Part 2 — done 2026-11-29** (acceptance met for SEC-19 and scenario J, `tests/integration/data-rights.test.ts`; docs/SECURITY.md "Export and deletion"): (1) **"Exporter mes données"** (profile → Vos données): a ZIP built in the background (`after()`) **with the person's own session** (RLS decides; reads all-or-nothing, `readPages({ strict })`) — profile, personal memory, conversations from their starting point, entries they wrote and still read, documents they added and still open (files), their meetings and those shared with them, tools, workflows, usage in credits; JSON + Markdown/CSV + a README in French and English naming any file left out; parts of 45 MB; private bucket `data-exports`, readable by the requester only, 24 hours, 60-second links made on click; 5 per hour, one at a time (`lifecycle/server/exports.ts`, `/api/exports`, `/api/exports/[id]/download`, `lifecycle/export-format.ts`). (2) **The company's export** (Administration → Entreprise, Owner only): settings, members, clients, every shared memory and its documents, linked meetings, tools, apps settings, workflows, usage, activity — never a conversation, personal memory or private meeting. Our console can neither ask for nor read one. (3) **"Supprimer mon compte"**: e-mail retyped, a fresh code with two-step sign-in, the only Owner refused; `erase_my_account` (their own session) deletes what is only theirs, hands group conversations to a participant and the company's workflows to the Owner (paused), keeps shared content with an empty author ("Ancien membre"), queues their files; then `lifecycle/server/erasure.ts` (service role, final batch) removes the files and the auth account. (4) **"Supprimer l'entreprise"**: name retyped + code; scheduled after a grace period our team sets (30 days by default), reversible by the Owner; meanwhile no AI (the chat says why; no credits elsewhere) and no connected app, a banner on every page; then our clock (`purgeDeletedCompanies` → `company_purge_step`) deletes files, rows by batches, the accounts that belonged to it only, the company. One queue of files to remove (`storage_purge_queue`) drained by our server and the clock. Migration `20261129960001_data_rights.sql` (additive; two foreign keys replaced by `ON DELETE SET NULL` so shared content survives its author). Founder decisions defaulted: DEPENDENCIES #14.
- **Left / later**: the founder's decisions (#14: grace period, private conversations of a departing person, whether an Owner may delete an employee's account, link lifetime, ownership transfer, accounts deleted with their only company, recordings of shared meetings); "Supprimer mon compte" for a deactivated person (the "Accès en pause" screen offers nothing yet); company ownership transfer (not built); the durable minute clock (founder's hosting choice, DEPENDENCIES); learning retries in the background (they run with the person's session); summary of messages older than the window (Mission 10); "load older" on a conversation page past 1,000 messages (Mission 14); `title-actions.ts` still reads the whole conversation (Mission 06 file); `.in()` filters with 1,000+ ids (`retrieval.ts` probes, `fork.ts`) and `conversation_shared_spaces` past 1,000 memories; durations still to decide (audit log, usage events, workflow runs, screenshots).

### 08 — Cendr Intelligence Engine
- **Objective**: one orchestration layer used by chat, agents, workflows, meetings — not a new LLM.
- **Current state**: `prepareChatTurn` (~560 lines) + `runTurn`; the AI-call sequence copied 4× (chat, `runMemoryTask`, workflow `runAI`, Confronter); transcription, images and avatars outside the registry; timeouts differ.
- **Plan**: extract (not rewrite) a single `callModel` (registry, Hide, usage, timeout, abort, errors) and make the 4 copies use it; split `prepareChatTurn` into named stages (auth/scope → intent → context → tools → model → execution → verification → usage → memory update) with timings logged (no content); deterministic rules first, light model only where needed.
- **Acceptance**: same answers and tests as before; each stage's duration visible in the operations panel; agents and workflows call the same engine. **Performance**: time to first token not worse than baseline.
- **Done 2026-11-29** (acceptance met): (1) **one engine**, `providers/server/call-model.ts` — `gateModelCall` (company rules through `resolveModelAvoiding`, Auto, memory provider policy, credits, read side by side; the caller says which refusal wins), `callModel` (registry adapter, streamed or not, a timeout whose signal reaches the SDK, the caller's Stop, provider errors mapped, the usage row written once with `first_token_ms` and stage timings, one `ai.call` log line) and `callMedia` (speech and images through the registry: `transcriptionModel`, `imageModel`). The four copies call it: chat `runTurn` (stream, 270 s), `runMemoryTask` (gate + call: 120 s, titles and dictation cleanup 30 s — the ten one-shot features, the workflow copilot included), workflow `runAI` (gate, Hide's ephemeral masker, call: 55 s, under the step's 60 s), Confronter's `call` (one 270 s deadline per run); dictation, chat images and avatars go through `callMedia`. Apps and "@Albert" already entered through the chat turn; agents (23) and meetings (24–25) will enter through the same door. (2) **Named stages**: `prepareChatTurn` orchestrates `turnScope` → `turnIntent` → `turnModel` → `turnContext` → `turnTools`, then `runTurn` (execution, usage, verification, memory), each timed on a stage clock started when the request arrives (`lib/stage-clock.ts`); one `chat.turn` log line per turn (codes and numbers); `usage_events.stages` + `first_token_ms` (migration `20261129300001_engine_timings.sql`, additive) and the Opérations panel's "Réponses du chat : temps par étape" (`platform_operations_health` → `stages`, plus the first character per feature). (3) **R6**: independent reads side by side (scope, model and context stages; readable memories read once; Hide lists read ahead; history ∥ memory ∥ personal notes; the embedding's usage row written while the search runs) and the 2.5 s wait for another conversation's learning only when the question needs the memory. Time to first token (alternated builds, same machine, medians): server new chat 218 → 165 ms, 30 messages 228 → 183, 600 messages 342 → 247; browser (`perf-baseline.spec.ts`) 252 → 195, 282 → 234, 410 → 308 — inside the budgets (≤ 300; 600 messages ≤ 400) again. Tests: `tests/unit/engine.test.ts` (18: timeout really aborts, a provider that ignores the signal, usage once also when the reader leaves, Stop, errors mapped, estimate policies, web search charge, gate precedence and policy, media calls, stage clock), `tests/integration/engine.test.ts` (7: stages in the usage row and the log line, refused and posted turns, the operations function, Confronter's 7 calls = 7 usage rows, one task = one row, a greeting does not wait while a question does); the existing suites unchanged and green.
- **Left**: a verification stage beyond Source Proof (claims checked) and a light model only where needed (Mission 10); failover (Mission 09); embeddings still on their own path; a correlation id between the `chat.turn` and `ai.call` lines; the `messages` RLS cost per row in the `scope` stage of long conversations (Mission 28) and `match_memory`'s ≈ 50 ms (Missions 13/28); prompt caching (R7, Mission 10).

### 09 — Model gateway
- **Current state**: provider adapters, `ai_models` catalogue, prices; no observed latency, no failover, some calls bypass it.
- **Plan**: capabilities and prices editable in our console (exists partly), observed latency and error rate per model from usage events, failover on provider outage (respecting the company's allowed models), every AI call through it.
- **Acceptance**: a provider outage switches Auto to another allowed model with a visible note (scenario I).
- **Done 2026-11-29** (acceptance met with the simulated provider's failure switch): (1) **observed health** — `model_health_snapshot` (requests, successes, outages, median first character per model over 15 min; our server only), read in the background every 30 s (`providers/server/health.ts`; never on a turn's path) and combined with a **circuit per model** in each server (3 outages in 2 min → skipped for 1 min, then one trial); our console's per-model card (24 h: requests, outages, first character p50/p95, median duration, share read from cache, status) from `platform_provider_health` → `models`. (2) **Failover** in the engine (`call-model.ts`): an outage (`unavailable`, `timeout`, `rate_limited`, `provider_quota`, `auth_failed`, `model_not_found`, `missing_key`) before the first character, or an open circuit → the caller's `fallback`; `resolveFallback` (Auto always; an explicit choice only with the company's new switch "Relais si le modèle choisi est indisponible", Administration → Modèles; never a provider that failed, never one a memory given is kept away from — the gateway's `avoid`; within an app's models; one tier up after a light model); ≤ 3 models, one deadline, one usage row per attempt (a failed one is free); the chat switches the answer row and sends a second `meta` with `model.fallbackFrom`; a one-line note under the answer, also after a reload ("Claude Sonnet 5.5 indisponible : réponse par ChatGPT GPT-6.1 Sol."). Gated one-shot tasks (`runMemoryTask`) fail over by the same rules; Confronter does not (it compares providers). (3) **Capabilities and prices** were already editable in our console; the missing piece was the order (Auto's tie-break): added. Tests: `tests/unit/engine.test.ts` (+10), `tests/unit/gateway-routing.test.ts`, `tests/integration/gateway-routing.test.ts`, `e2e/gateway.spec.ts`. Migration `20261129500001_gateway_routing.sql` (additive).
- **Left**: workflow AI steps (`workflows/server/runtime.ts` `runAI`, workflows agent's file) call a gated model without failover — 2-line patch in DEVELOPMENT_LOG; a first-token watchdog (a provider that accepts the request and never writes still waits for the 270 s timeout); embeddings keep their own path.

### 10 — Intelligent routing & token optimisation
- **Current state**: rule-based router; no prompt caching (R7: per-turn passages in the system prompt break prefix caches); waits up to 2.5 s and 25–35 DB round trips before the first token (R6; since Mission 08 the wait applies only when the question needs the memory, independent reads run side by side and every turn's stages are measured).
- **Plan**: stable system prefix + per-turn context moved after the history; Anthropic cache breakpoints / OpenAI automatic caching; conversation summarisation beyond a window; parallel DB reads; tiered routing with escalation; token budgets per agent/workflow.
- **Acceptance**: measured before/after on a fixed set: tokens in/out, cache hit rate, time to first token, cost per turn; quality unchanged on the eval set.
- **Done 2026-11-29** (measured on the fixed set, docs/PERFORMANCE_BASELINE.md §3.8; quality cannot be measured without real keys): (1) **R7** — the system prompt holds only what stays the same (`buildSystemPrompt`); this turn's passages, recent words, colleagues, "left out" note and, in a group, who asks go with the person's new message after the history (`buildTurnContext`, `context.ts`); Anthropic cache marks on the system prompt and the history's end; cached tokens recorded (written ones logged). The model receives the same information (`tests/unit/prompt-cache.test.ts` against the frozen former builder); Source Proof, Hide and group rules unchanged (all suites). (2) **Tiers** light → medium → advanced (deterministic rules and media models before them), escalation for complex or multi-part requests, simple questions in long conversations, Regenerate of an Auto answer and a light model that failed; reason codes (`complex`, `long_history`, `retry`) true of the model picked; still rules only. (3) **Summary** of what the budget leaves out (`conversation_summaries`, our server only): one light-model call of the provider that answered, after the answer (`after()`), folding the oldest 40 % of what was given, fingerprinted, deleted by a trigger when a message it covers changes, never used for a newcomer to a group. (4) **Credit budgets** (`usage/budget.ts` `CreditBudget`, `callModel({ budget })`: refused before sending, answer capped, real usage charged): per app answer (`company_agent_settings.credit_budget`, Administration → Agents et outils → Adapter) and per workflow run (wired by Mission 21 on the same object). (5) Measured: uncached input over 8 answers −76 % (30 messages), −73 % (600), −20 % (1,200, summary catching up); input per answer +3 % short conversations, −16 to −18 % long ones; time to first token unchanged.
- **Left**: quality on real models (keys); cache-write tokens priced as ordinary input; Auto "for profitability" (founder, CLAUDE.md §11).

### 11–13 — Consciousness (data model; write & maintenance; retrieval & controls)
- **Current state**: personal/team/client/project/company scopes exist with RLS and tests; automatic learning feeds client memory only; no maintenance engine (re-embedding, consolidation, obsolescence), no rerank, deletion not propagated, measured only with a simulated index.
- **Plan**: confidence, freshness, category and history on entries (additive columns); write engine extended to decisions/tasks/deadlines with contradiction flags (never silent overwrite); maintenance jobs on the runner of 07 (re-embed on model change, dedupe, retention); hybrid retrieval (lexical + vector) with a cheap rerank; "why was this used" in Source Proof; Control Center on the existing Conscience page.
- **Acceptance**: benchmark with/without on real models once credit exists (blocked: OpenAI credit); non-leak tests per scope; scenario B and J.
- **Done 2026-11-29** (docs/CONSCIOUSNESS.md §10; migrations `20261129610001_consciousness_model.sql`, `20261129620001_consciousness_maintenance.sql`, `20261129630001_consciousness_retrieval.sql`, additive): (11) kinds task/deadline, a third state "expired" (past valid-until: history, restorable), freshness per kind (`freshness.ts`), "Still true" / "No longer true", earlier texts of edited entries; (12) the learning tells a contradiction from an update (an older value, another key of the same family, another decision) and proposes it to the person with the fact it contradicts (replace / both / keep), never overwrites; a short value-less change is no longer taken for a repeat; on the clock: expiry, duplicate and contradiction flags for a writer to resolve, re-indexing with the configured embeddings model (bounded, charged, skips memories kept away from the provider); (13) words matched by prefix, a deterministic rerank (coverage, freshness, confidence, variety; no model call), brief ∥ search ∥ recent words, "why this source" kept with Source Proof, Control Center on the Conscience page (one SQL call; the page now checks rights twice as before, not three times). Measured (simulated index, same data, before = the previous code in a worktree, 3 alternated runs): harder set recall@1 0.63 → 1.00, MRR 0.81 → 1.00 (without the rerank 0.75–0.88); original eval set unchanged (17/17 reached the model, same ranks); 0 leaks everywhere; gateway retrieval p50 152 → 131 ms, p95 213 → 169 ms (eval set) and p50 109 → 72 ms (client conversation): time to first token not worse. Tests: unit `memory-maintenance` (18), `memory-rerank` (8); integration `consciousness-2` (18), `consciousness-eval` (4, ranks + harder set); e2e `consciousness.spec.ts` and `memory.spec.ts` extended (Control Center, why); full runs in docs/DEVELOPMENT_LOG.md.
- **Left**: quality with real embeddings and models (OpenAI credit; `EVAL_REAL_EMBEDDINGS=1`), relations between facts, learning into team/project memory (not decided), founder decision on embedding memories kept away from the embeddings provider (DEPENDENCIES), `my_memory_spaces` ≈ 1 ms per memory for the rights check (a 1,000-client company: ≈ 1 s per call, on the chat path once per turn) — Mission 28.

### 14 — Universal chat architecture
- **Plan**: canonical message format independent of providers (exists in part: `conversations/context.ts`), bounded context (07), model switch keeps artifacts, tool results and attachments (scenario A); split `chat-view.tsx` into components without changing behaviour.
### 14–17 scope reminder (founder, 2026-11-29): **everything the assistants can do inside their own chat**
Not only quizzes: every in-chat capability of ChatGPT, Claude and Gemini (and Perplexity, Langdock) must exist in
Cendr's chat, natively (independent of the model chosen): documents, spreadsheets, presentations, apps, sites and
dashboards created in the right panel (Canvas / Artifacts style), diagrams and schemas (flowcharts, sequence
diagrams, mind maps, org charts), math formulas, tables, code with preview, interactive quizzes / flashcards / forms /
calculators / simulators / charts / timelines / comparators / maps, app prototypes and animation previews, image
creation and editing, file and image analysis, web and deep research, code execution, voice conversation and reading
aloud, downloadable files, scheduled tasks, creating workflows and agents from the chat. Start with the parity matrix
(FEATURE_MATRIX "Chat" + a dedicated table: capability · reference product · state in Cendr · how Cendr does it
natively · priority), then build by priority. Already there: right panel with documents, spreadsheets, presentations,
code and versions; charts; image generation; web search; attachments; PDF/DOCX/XLSX/CSV exports. Missing today:
diagrams, math formulas, interactive components, selection edit, undo/diff, deep research, code execution, voice
conversation, reading aloud, scheduled tasks.
**Parity matrix and build order (2026-11-29): docs/CHAT_PARITY.md** — 48 capabilities compared with their sources,
the native design of each, priorities P0–P3, steps 14.1–17.5 with tests, performance and security points.

### 15 — Interactive response engine
- **Plan**: a registry of native components (quiz/QCM, flashcards, form, calculator/simulator, chart, timeline, comparison table) rendered from schema-validated structured output; sandboxed iframe for custom code only; loaded on demand.
- **Acceptance**: scenario C (QCM from a PDF with answers recorded and a score).
### 16 — Artifacts & right panel
- **Current state**: artifacts open on the right, versions, edit by hand, new version by the AI.
- **Plan**: edit-by-chat targets the open artifact; selection edit; undo/redo; diff between versions; export (exists for some types); link to client/project. **Acceptance**: scenario D.
### 17 — Multimodal & research
- **Plan**: provider web search (exists) → deep research mode; code execution in a hosted sandbox (dependency); text-to-speech; audio files for Meeting Minutes. Each limited by what keys exist.

### 18 — Universal integration framework
- **Current state**: one framework (`runCapability`), OAuth + PKCE, sealed tokens, our console setup; chat cannot use connections; three separate tool lists.
- **Plan**: one tool registry (apps, integrations, workflow nodes share capability descriptors) with dynamic selection (only relevant tools sent to a model); chat tools for read/search capabilities with confirmation for writes; refresh lock (06).
- **Done 2026-11-29** (docs/INTEGRATIONS.md "In the chat", "Testing without real providers"; migration `20261129800001_chat_plugins.sql`, additive): (1) **one registry** — `integrations/capabilities.ts` (descriptors: id, provider, app, read/write, data, sensitivity, output shape, uses, `shared` for company connections in the chat; Cendr's own `cendr.*`), one zod input schema per capability `server/inputs.ts` (executors validate with it, the model is told it); workflow nodes read their sensitivity from it (unchanged values, tested), apps' tools are `cendr.*` capabilities. (2) **Dynamic selection** — one stable tool `use_app` (≈ 252 tokens, cached with the prompt's start), the capabilities this message needs in the per-turn block (`selectCapabilities`: the person's usable connections × the company's switches × the message; ≈ 266 tokens of rules + ≈ 50 per capability, nothing when no app is relevant); system prompt unchanged. (3) **Chat tools** through the engine (`ChatRequest.tools`, AI SDK adapter's loop, engine events, no failover once a tool ran): reads through `runCapability`, cut, made inert, masked by Hide, kept protected, delimited as data, cited `[A1]` (Source Proof-style list under the answer); **writes** stored as proposals (`chat_plugin_actions`) and run only when their requester confirms the card (atomic, once, 24 h; workflow approvals' pattern, Hide's blurred values shared); own connections never in groups, company ones for shared capabilities only; no learning from a person's own app; `plugin` rate limit; metadata-only logs. (4) R8 lease on every call (tested). (5) **Simulated provider** "Applis de test" for tests only (`AI_FAKE_PROVIDER`, not on Vercel, local or `.test` address). Tests: unit `tool-registry` (16) + engine (+2); integration `chat-plugins` (12); e2e `plugins-chat` (4). Chat first load 469.29 → 469.62 KB gzip (473.36 → 473.80 on the tree merged with chat parity 15.1–15.2), shared chunk 227.58 unchanged.
- **Left**: real providers (Mission 19: the founder's OAuth apps); connected apps inside apps/agents (Mission 23); deeper relevance (a model-free selection may miss an unusual wording: the model can ask for the full list).
### 19 — Priority integrations (P0)
- **Blocked** until the founder registers the OAuth apps (Google, Microsoft, Slack, Notion, Canva); then one real test per provider. Meet/Zoom follow Meeting (24).
### 20 — Integration marketplace
- **Current state**: Plugins page with statuses "Bientôt disponible"/connected/reconnect, our console setup. **Plan**: categories, permissions shown, last sync, admin approval state; catalogue entries beyond P0 shown "Bientôt" only.
- **Done 2026-11-29** (docs/INTEGRATIONS.md "The catalogue"): categories; permissions in plain words from the descriptors (read / write "toujours après votre confirmation"); states Bientôt disponible (not built / not set up by our team / no key), Prêt à connecter, Connecté with the last synchronisation, À reconnecter, Désactivé par votre entreprise, En attente de validation; members ask the Owner to allow a switched-off plugin and the Owner or "models" Admins answer at the top of the page (`integration_requests`, `request_integration`, `decide_integration_request`; tests in `chat-plugins.test.ts`); 8 entries beyond P0 (HubSpot, Pipedrive, Salesforce, Asana, Trello, Dropbox, Zoom, Figma) "Bientôt" only. Our console's setup page unchanged. Left: a company option "new plugins off until allowed" (not asked), activity log wording for integration events (they show as "other" today, as before).

### 21 — Workflow execution engine
- **Current state (before)**: real engine (queue, lease, steps recorded, retries, timeouts, idempotency); clock not running in production (R3); service role (R5, done in 06).
- **Plan**: runner of 07; approval step (human-in-the-loop); parallel branches; budgets; per-step test with I/O (exists in test mode).
- **Done 2026-11-29** (the same engine extended, never a second one; docs/WORKFLOWS.md "Mission 21"; migration `20261129410001_workflow_engine.sql`, additive):
  (1) **Approvals** — "Demander une validation" and, per workflow, every sensitive action (offered in the Play dialog):
  the run parks `waiting` like a delay (recorded before asking; asked once), the person whose rights the run uses
  sees the message and the next action's inputs with Hide's sensitive passages blurred, in "À valider" (Workflows
  page) and in the editor; approve → goes on at once, refuse / expiry (1–168 h, 24 by default) → `cancelled`,
  nothing sent; `decide_workflow_approval` with the person's session (only them, once, in time); RLS: the person
  asked only; audit `workflow.approval_*` without content (a "Workflows" filter in the activity log). **No e-mail**
  (no sender: DEPENDENCIES #8), said on the card. (2) **Parallel branches** — "En parallèle" (3 exits) and
  "Rejoindre les branches" (all / first; the losers stop before their next step, their waits withdrawn), ≤ 3 steps
  acting at once per run, failures by the step's policy, waiting branches resume without redoing done ones.
  (3) **Budgets and loops** — credit budget per run through the engine's shared `CreditBudget` (Mission 10,
  `callModel({ budget })`: refused before sending, answer capped, real usage charged; embeddings charged too; kept on
  `credits_used`), steps per run; "start another workflow" with server-written ancestry (`chain`, `parent_run_id`):
  never A → B → A, depth 3 — the old `__depth` came from the run's input, which a webhook caller could forge; a
  loop now starts a workflow once per item (it started once). (4) **Clock** — ≤ 50 due runs, 5 at a time, within
  the call's deadline (was ≤ 10 one after another); heartbeat `lag_ms`, `lag_avg_ms`, `due`, `deferred`; the
  1-minute clock options documented (DEPENDENCIES "Workflows' 1-minute clock"). (5) **Error policy per step** —
  stop / continue / "Erreur" exit (`{{steps.x.error}}`), automatic retries unchanged, a failed step the run went
  past never retried on resume. Editor: the three nodes, "Si cette étape échoue", "Chaque exécution" under the
  trigger ("…" → "Limites et validation"), the run's credits, approval card, waiting state, branches in words.
- **Tests**: `tests/integration/workflow-engine.test.ts` (20), `tests/unit/workflows.test.ts` (+12), e2e
  `workflows.spec.ts` (+3: approve / refuse / "À valider", parallel branches, loop stopped; 9/9).
- **Left**: e-mail notice of an approval (needs a sender), the home's Attention Center listing approvals (26, the
  query `pendingApprovals` is ready), the 1-minute clock (hosting choice), loops through outside systems (a
  workflow's e-mail triggering another's), approvers other than the run's actor (would need a content-access rule).
### 22 — Workflow builder & copilot
- **Current state**: editor redone 2026-11-28 (one panel, copilot docked, 9 bugs fixed). **Plan**: Guided mode (sentence → proposed workflow → missing connections → test → activate), cost estimate per run. **Acceptance**: scenario E.
- **Done 2026-11-30** (with CHAT_PARITY 17.2 and 17.3, the same engine, copilot, Play and runner; docs/WORKFLOWS.md
  "From the chat, guided mode and the cost of a run"; migration `20261130010001_chat_workflows.sql`, additive):
  (1) **Guided mode** — Workflows → "Décrire en une phrase" opens a new workflow in the existing editor; the docked
  copilot takes one sentence (`guided`), proposes the whole graph (changes that write outside still wait for
  "Appliquer"), names the workflow, then a checklist (`ui/guided.tsx`, loaded with guided mode only): the steps in
  words, the **missing connections** with "Ouvrir Plugins", other problems, **"Tester"** (test mode: AI and reads for
  real, actions only shown) and **"Activer"** (the editor's Play: refused while something is missing, the existing
  warning first when it may act outside). Nothing is on, no version, no real run before "Activer".
  (2) **Cost estimate per run** — `cost.ts` (pure) + `server/pricing.ts`: each AI step priced with the catalogue's
  credits per million tokens for the model the company's rules would use (Auto's choice for its text), a memory
  search with the embeddings price; typical and at most (token counts assumed, written in `COST_ASSUMPTIONS`; no
  price in code), capped by the budget per run; labelled "estimation"; in the Exécutions panel, the guided checklist
  and the chat's "Planifier" card.
  (3) **From the chat** (17.2, 17.3): the "Planifier" card and the step "Publier dans une conversation"; "Créer un
  workflow à partir de cette conversation" with the conversation as the copilot's brief (masked, delimited).
  (4) Play is now one shared path (`server/activation.ts`) for the editor and the chat; it also checks the
  conversations a step posts into and the group rule (a workflow reading its author's own data posts only where
  they are alone).
- **Tests**: unit `workflows-chat.test.ts` (37: detector FR/EN and false positives, graph, step, estimate);
  integration `workflow-chat.test.ts` (10), `workflow-isolation.test.ts` (+2); e2e `workflows-chat.spec.ts` (4).
- **Measures** (PERFORMANCE_BASELINE §7.16): `/chat` first load +640 B gzip; the editor's first load +1,999 B gzip,
  its cold load unchanged within noise (alternated passes).
- **Left**: the quality of real models' proposals and of the estimate's assumptions (credit), adding a missing
  connection for real (OAuth apps, DEP #6), the 1-minute clock (hosting), monthly schedules (the trigger has none).
### 23 — Agent engine
- **Plan**: agents = apps + tools + memory scope + budget + autonomy level (Observe/Recommend/Draft/Execute with approval/Execute) on the engine of 08 and the registry of 18; approval inbox. **Acceptance**: scenario H and L (loop stopped by budget).
- **Done 2026-11-30** (docs/ARCHITECTURE.md §A3 "Agent engine" and Part B §4.5 for what was extended and why; migration
  `20261130500001_agent_engine.sql`, additive): **no second agent system** — an app (built-in agent or team tool) keeps
  its instructions, form, models, memory scope and output format, and gains:
  (1) **tools from the one registry** — `agents.tools` names kinds of data (`apps.email`, `apps.calendar`, `apps.files`,
  `apps.messages`, `apps.pages`, `apps.designs`, besides `attachments`), whatever provider is connected; Meeting Prep reads
  agenda, mail and files, Email Responder mail, Proposal Writer and Weekly Dashboard files; team tools tick them in the
  editor ("Applis connectées"). (2) **Autonomy levels** (`agents/autonomy.ts`): Observer, Recommander, Brouillon (writes
  refused, nothing stored), Exécuter avec validation (every write a card — Mission 18's — in the conversation and the
  home's "Aujourd'hui", no new inbox), Exécuter (writes run at once through the single door, except e-mails and
  invitations: still a card). **Who sets it**: the app's default (built-ins Brouillon, the e-mail reply and team tools
  that may write Exécuter avec validation), its ceiling at launch (legal, accounting, finance, e-mail or calendar: never
  above Exécuter avec validation), the company's maximum per role (Administration → Agents et outils: "Adapter" for
  built-ins, "Autonomie" for shared team tools), the person lowering it in the run form, never raising it (SQL guard on
  `conversations.agent_autonomy` and our server on every turn). The Application Review Assistant stays hidden.
  (3) **Budget per run** (`CreditBudget`): the company's, else our team's `agent_run_credits` (300, console → Modèles)
  for a run that may loop; **loops bounded** by 6 app calls and by the budget — the engine stops before the step that
  would go past it (`ChatTools.stopAfter`, AI SDK `stopWhen`; the answer is kept, charged, and says why).
  (4) **Visibility**: each answer keeps its run report (`context_meta.agent_run`), shown under it in words (level, each
  call and its outcome, actions out of the limit, credits out of the budget, why it stopped) with the apps' sources and
  the cards. (5) **Safety**: the chat turn's own Hide, rights, memory scope, group intersection (personal connections
  never in a group), `asData` for what apps return; the level's line in the app's block of the stable system prompt.
- **Tests**: unit `agent-engine.test.ts` (level resolution: ceiling, company maximum per role, person lowering only;
  write modes; report; stop conditions), `engine.test.ts` (+3: a loop stops before the step past its budget),
  `tool-registry.test.ts` (apps' tools are registry kinds); integration `agent-engine.test.ts` (11: defaults and ceiling,
  company maximum, a person cannot raise a level by the form, the database or a turn; a write at Draft never runs; at
  Exécuter avec validation a card that runs only once confirmed and is listed in "Aujourd'hui"; at Exécuter a channel
  post runs at once; call limit; budget stop; group intersection; company isolation; our team reads nothing); e2e
  `agent-engine.spec.ts` (5: the app made from a conversation with its connected apps, the administration's levels,
  scenario H, scenario L with the call limit and the budget).
- **Measures** (PERFORMANCE_BASELINE §7.17): `/chat` first load +110 B gzip (budget +1 KB); the run report 1.5 KB gzip on
  demand; ordinary chat turns unchanged (one more column read with the conversation).
- **Left**: a "Lancer une appli" workflow node with its call-graph check (APP-18), an agent builder from one sentence
  (APP-16), agent test runs (APP-17), lowering the level inside a running conversation (only when starting it), real
  reads and writes (OAuth apps, DEP #6), the defaults to confirm (DEP #15).

### 24–25 — Cendr Meeting (founder's decision 2026-11-29: a first version, then the rest — nothing dropped)
Reuses dictation's capture and transcription, the Meeting Minutes app, clients/projects, memory and the chat.
- **Step A — first version (≈1 day)**: new top-level section "Réunions"; record an in-person meeting (start / pause /
  resume / end, visible recording indicator, audio sent in parts as it goes so nothing is lost if the network drops or
  the tab closes) or import an audio or video file (FFmpeg extracts the audio) or an existing transcript; transcription
  in the background (never blocks navigation); summary, decisions, action items, open questions; link to a client or
  project; ask questions about the meeting in the chat with links to the transcript passages; access rights and
  deletion. Acceptance: scenario F with the fake provider; a 60-minute recording survives a network drop.
- **Step A — done 2026-11-29** (docs/MEETINGS.md): section "Réunions"; recording in parts of about a minute kept on the
  device (IndexedDB) and sent through a queue that waits for the network (idempotent parts route), resumable after a
  closed tab; import of audio, video (FFmpeg in the render worker) and transcripts (.txt, .md, .vtt, .srt, .docx);
  transcription and report in the background on database leases (`after()`, our clock, a page following it), the
  report from the Meeting Minutes app's instructions with the transcript masked by Hide; link to a client or project
  (rights follow it), share; questions in the chat with Source Proof to the transcript passage; deletion with its
  quotes and files. Tests: integration 14 (a 60-minute recording through a network losing requests and answers;
  rights incl. our team), unit 20, e2e 8 (network cut, closed tab, worker import). Not verified with the real
  transcription model (no OpenAI credit); video imports wait for the worker's hosting.
- **Step B — the scope**:
  1. Speaker separation ("Personne 1 / Personne 2") with manual correction and participant names (no voice biometrics).
  2. Report templates per meeting type (sales, client, internal, brainstorming, interview, strategy, project follow-up).
  3. Enrich Consciousness from meetings in the right scope (confidential meetings never feed collective memory), follow-up e-mail draft, prepare the next meeting, compare meetings, turn decisions into tasks (Home, Mission 26), CRM update and workflows from a meeting (Missions 18–22).
  4. Retention policy, consent information for participants, encryption at rest of recordings, audit of access.
- **Step B — done 2026-11-29** (docs/MEETINGS.md §11; migration `20261129950001_meetings_intelligence.sql`, additive):
  (1) speakers from OpenAI's speaker-separating transcription model through `callMedia` (default
  `MEETING_TRANSCRIPTION_MODEL=gpt-4o-transcribe-diarize`; real times; labels per part of about a minute) and from
  WebVTT voices; the creator assigns a passage and renames a speaker everywhere; no voice biometrics; simulated in
  test mode. (2) Seven kinds of meeting, their instructions with the Meeting Minutes app's (`variants`), the company's
  own per kind in the app's adaptations (`company_agent_settings.variants`, same function and audit); changing the
  kind rewrites a ready report, charged. (3) Follow-up e-mail draft, the next meeting's brief (Meeting Prep's
  instructions) and comparisons of 2–5 meetings — from the reports, masked by Hide, charged as "meeting",
  rate-limited (`meeting_ai`), kept per person (`meeting_outputs`); "Envoyer" only as Mission 18's confirmation card
  through the person's own mailbox (`chat_plugin_actions` may hang on a meeting); actions with owner (colleagues who
  may read the meeting) and done state, kept across a rewrite, "Mes actions de réunions" (data ready for Mission 26);
  workflow trigger "Une réunion est terminée" (the creator's workflows, once per meeting, the report only); CRM:
  ready to plug in (a capability marked `uses: "meeting"`), nothing built — no CRM plugin yet. (4) Access audit
  (`meeting.viewed`, `meeting.type_changed`); encryption at rest documented as it is (the storage's disk-level).
  Tests: integration 15 (`meetings-intelligence.test.ts`), unit 14, e2e meetings 13 (+5). Bundle: /chat and the
  shared chunk unchanged; the meeting page +14 KB gzip (its own route).
  **Not built, founder decisions** (DEPENDENCIES #12): retention, consent text and record, meetings feeding shared
  memory, meetings feeding the person's own personal memory. Not verified: real separation and reports (OpenAI
  credit). OpenAI retires both transcription models on 2027-02-26 (replacement without speaker separation so far).
- **Step C — online meetings (blocked by external services, keep in the plan)**: Google Meet, Microsoft Teams, Zoom —
  first the official APIs (transcripts and recordings after the call, through the Plugins framework), then a
  meeting-bot service only if needed (e.g. Recall.ai; consent and platform rules checked first). Needs the founder's
  OAuth apps / service account (docs/DEPENDENCIES_AND_BLOCKERS.md, "Needed later").
- Acceptance of the whole: scenario O (meeting → transcript → decisions → tasks → memory → client → follow-up e-mail
  → dashboard → proposal in the panel).

### 26 — Daily intelligence & home
- **Plan**: keep the home's checklist and tiles; add Today (manual tasks + tasks from meetings/workflows/agents with their source), Attention Center (approvals, blocked workflows, expired connections), Continue Working; briefing from real sources only (calendar/mail once connected); snapshots computed in the background, never LLM calls on open. **Acceptance**: scenario G (needs integrations).
- **Done 2026-11-29** (docs/ARCHITECTURE.md §A1.10, FEATURE_MATRIX HOME-01–07): the greeting, date and setup steps
  stay; five cards stream on their own (`home/ui/sections.tsx`): **Aujourd'hui** — a person's own to-dos (new minimal
  table `personal_tasks`, owner-only, why in ARCHITECTURE §A1.10), their meetings' actions (ticked with the meetings'
  own action), tasks and deadlines from the memories they may read that name them, workflow approvals and
  confirmation cards waiting for them, each with its source and link, ordered by urgency; **À regarder** — failed or
  limit-stopped workflows they own, expired connections, failed documents, credits, memory decisions waiting, and the
  administration's "À faire" by scope (one shared rule with `/admin`); **Reprendre** — recent conversations (the
  sidebar's own read), meetings, documents, artifacts (in a group, only what they may see) and clients; **Agenda et
  e-mails** — the person's own connected mailbox and calendar through the integration door, or why not yet (honest
  "Pas encore disponible" in production); **Raccourcis** by role and favourite apps. A one-line briefing is counted
  from the lists. **No AI summary** (decided: the lists already say it; no model call on open, nothing to
  pre-compute). Migration `20261129972601_home_today.sql` (additive). Tests: `tests/unit/home.test.ts`,
  `tests/integration/home.test.ts` (each section shows only what the person may see; another company and our team
  get nothing), `e2e/home.spec.ts`; measures: PERFORMANCE_BASELINE §7.13.
- **Left**: real Google / Microsoft mail and calendar (OAuth apps, DEPENDENCIES #6; the calendar path has no simulated
  provider, so it is untested until then); PM tools (none connectable: "Bientôt"); ticking a memory task from the home
  (it opens its memory); an AI-written summary if the founder wants one (background, per reader, credits).

### 27 — Design system & light mode (pulled forward)
- **Objective**: in Clair, a light-grey background and whiter foreground surfaces, each nested level distinct (founder, master protocol Part XII), without touching Sombre.
- **Plan**: redefine the Clair levels in `appearance.css` only (tokens), check every page in light and dark at desktop and phone widths, contrast AA; then axe checks and visual snapshots on key pages (TEST_STRATEGY gaps).
- **Acceptance**: screenshots before/after; contrast measured; e2e green. **Performance**: CSS only.

### 28 — Performance, fluidity & cost
- Continuous gate in each mission + a dedicated pass on the top hotspots of PERFORMANCE_BASELINE (JS on the chat page, i18n payload R12, Stop-flag polling R11, time to first token R6), error tracking and correlation ids (dependency: an EU error tracker).
- **Pass 1 — done 2026-11-29** (PERFORMANCE_BASELINE §7, DEVELOPMENT_LOG): (1) composer menus non-modal (Event Timing 88 → 24–40 ms desktop, 304 → 72–80 ms at CPU 4×); (2) streaming drawn once per frame, memoised rows, "busy" by context (desktop frames over 16.7 ms with 30 messages 52–55 % → 3–4 %, target ≤ 25 %; long tasks at CPU 4× 901 → 435 ms); (3) area `loading.tsx` replaced by `NavigationPending` (skeleton after 150 ms), narrow `loading.tsx` kept on the slow routes (conversation, console home, companies, usage) and the administration's layout moved into a route group so entering it draws its frame at once (CPU 4× 920 → 690 ms, as before) — desktop first visits 330–374 → 51–166 ms; (4) the largest text of a page is never faded in (LCP = FCP on home, Conscience, Clients, Workflows, admin, Studio: 444–1 020 → 200–264 ms); (5) conversations anchored to their newest message by CSS, 20 messages, no fade on opening (CPU 4× LCP 7.96 → 2.49 s; the e-mail card's field sized by CSS: no layout shift); (6) Supabase client and zod out of first loads (member pages −63 KB gzip, chat −76 KB); (7) messages per part of the app with a static check (sign-in 8 KB of the 190 KB catalogue, member app 109 KB).
- **Pass 2 — done 2026-11-30 except item 4** (PERFORMANCE_BASELINE §7.18, DEVELOPMENT_LOG): (1) answer blocks drawn by our server are hydrated in place, never mounted twice — the conversation's `loading.tsx` removed (a late-revealed boundary made a reload draw the whole page again: 0 of 7 server elements kept → 7 of 7), block views by `next/dynamic` with no boundary of their own when drawn by the server, the form and calculator keep what was typed before their code ran (new e2e); (2) a conversation page sends its newest 100 messages, "Charger les messages précédents" loads the 100 before them (RLS and group history kept; integration tests `timeline-pages`, `data-lifecycle`): desktop LCP 668–1,052 → 296–396 ms and TBT 207–225 → 0–56 ms with 600 messages, low-end LCP 2.05–2.16 → 1.70–1.81 s; (3) our console's companies, usage and team read page by page with their search on the server (migration `20261130600001`: `platform_companies_page`, `platform_company_credits_of`; integration test `console-lists`): usage 10.8 MB → 281 KB and saving the exchange rate 9.8–14.6 s → 0.45 s, companies 4.0 s → 0.12 s on the server, a company's page 423 → 113 ms; plan menus mounted on first use (hotspot 9); (5) theme choices kept by the browser (no server action redrawing the app: hotspot 8, theme part), the console home's alerts and Plugins' note never faded (console home LCP 1.5 → 0.95 s).
- **Pass 2 — left**: the conversations' FCP (now the content itself, 328–368 ms in a quiet pass: over the 300 ms budget; the server time, R6) — **(4) the home page's round trips** — measured against the old page built again: 31 database requests vs 12, server last byte 125 vs 61 ms, cold FCP +53–61 %, warm +35–41 % (all budgets of §5 hold); next step: one SQL function per module read, used by the module itself, composed into one function per home section (about ten functions with RLS and isolation tests). Also left: the sidebar fold (hotspot 8), the workflow editor at CPU 4× (hotspot 10), low-end first visits to the fast member pages (+6–13 %), R6 (`messages` RLS per row), R11, error tracking.
- **Pass 3 — done 2026-11-30** (PERFORMANCE_BASELINE §7.20, ARCHITECTURE §A1.12, SECURITY §1 "Page reads in SQL", DEVELOPMENT_LOG): each module's list read by the home is one SQL function of that module (migration `20261130700001_page_reads.sql`: 16 module functions and 4 section functions, security invoker but for three definer functions that re-check the policy's own rule once — a conversation's page of messages, the recent artifacts, the company's plan), used by the module's loader and composed into one function per home section; the home starts every section's reads beside its frame; a conversation's timeline is one request, its address-only reads start before the session's context, its colleagues once its row is back; the sidebar's list embeds the reader's participant row. Measured against the old page and the start (three builds alternated): home 30 → **11** database requests (old page 12), server last byte 104–126 → **75–81 ms** (old 57–94), cold LCP 480–500 → **192–216 ms** (= FCP), warm FCP **+17 %** over the old page (within the 20 % rule), cold FCP **+37–42 %** (was +53–61 %: what remains is painting five sections, ≈ 100–120 ms after the document, with or without scripts — the page's content, not its reads; the §7.13 exception stands, narrowed). Conversations: reads ready ≈ 55 ms after the request instead of ≈ 106, 600 messages' first byte −45–58 ms in fresh conversations, content painted at **260–292 ms (30)** and **300–304 ms (600)** in a quiet pass (before 264–272 and 308–344): under 300 ms for 30 messages, at its edge for 600. Tests: `page-reads` (10, every function against the request it replaced for six kinds of reader), the existing suites through the new functions.
- **Pass 3 — left**: the conversation page's server time is now its rendering (≈ 160 ms of server CPU per render: React, the Markdown of each answer and its second parse for the "has a table" check, Radix — UI components, untouched while the motion pass ran); the chat screen's own data (`getChatPageData`, 9 requests) in one or two module functions; the session's context (3 requests on every page) as one function. Also left from pass 2: hotspots 8 (sidebar fold) and 10, low-end first visits, R11, error tracking.

### 29 — End-to-end & enterprise readiness
- Scenarios A–O as e2e specs (with the fake provider) plus real-AI runs when keys exist; e2e in CI on demand/nightly; security review; compliance gaps documented (never claimed).
### 30 — Final reconciliation & release
- Compare FEATURE_MATRIX, this plan and the founder's protocol; no false status; release notes; founder presses "Lancer" (needs DEPENDENCIES items 1–7).

## Provisional numbering in FEATURE_MATRIX.md → this plan
Matrix 06→06, 07→07, 08→14, 09→09, 10→08, 11→10, 12→11/12, 13→13, 14→12/13, 15→13, 16→15, 17→17, 18→16,
19→18/19, 20→20, 21→22, 22→21, 23→23, 24→24, 25→25, 26→26, 27→27, 28→28, 29→29, 30→30.
