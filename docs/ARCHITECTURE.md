# Architecture

**Last verified 2026-11-28** by reading the code of branch `preview/audit-securite-perf-visuel` (commit `fb03aca`): Mission 01 (repository discovery) and the architecture half of Mission 04 (architecture review).

- **Part A (§A1–§A6)** is the system as it is today: map, request lifecycles, the shared engines that already exist (**§A3 is the anti-duplication reference**: extend what it lists, never build a second one), dependencies, environments, review.
- **Part B (§1–§25)** is the design reference and the step-by-step implementation notes, kept for their detail and corrected where they had gone stale (marked *Corrected 2026-11-28*). Section numbers are unchanged because code and other documents cite them (e.g. `eslint.config.mjs` cites §5).
- Product decisions: `CLAUDE.md` (§11–§15 win). Feature state: `docs/STATUS.md`. Tests: `docs/TEST_STRATEGY.md`. External services and blockers: `docs/DEPENDENCIES_AND_BLOCKERS.md`. Domain detail: `docs/CONSCIOUSNESS.md`, `WORKFLOWS.md`, `INTEGRATIONS.md`, `DICTATION.md`, `SECURITY.md`, `OBSERVABILITY.md`, `DEPLOY.md`, `DESIGN.md`, `MOTION.md`.

---

# Part A — The system as it is (2026-11-28)

## A1. Map

### A1.1 Top-level layout

| Path | What it holds |
|---|---|
| `src/app/` | Next.js 16 App Router (React 19.3): 59 pages, 31 API route handlers (the artifact frame and Cendr Meeting's two pages and four routes added 2026-11-29); since Mission 28 no area `loading.tsx` (both shells show a skeleton after 150 ms of waiting, `components/shell/navigation-pending.tsx`), narrow ones on the slow routes (a conversation, our console's home in the `platform/(home)` group, companies, usage) and one for entering the company administration (its layout moved up to the `(administration)` route group, `src/app/(administration)/layout.tsx`, above the `admin` segment: same addresses; admin → admin navigations stay inside the boundary) (§A1.3). Cache Components off; `experimental.staleTimes.dynamic = 30` |
| `src/modules/` | 26 domain modules (Cendr Meeting and the home page's daily view added 2026-11-29), ≈45,000 lines (§A1.2) |
| `src/lib/`, `src/components/` | cross-cutting helpers, design system and shell (§A1.4) |
| `src/proxy.ts` | Next 16 "middleware": refreshes the Supabase session (`getClaims`), sends signed-out visitors to `/login` (401 JSON on `/api/*`), real 404 for a conversation, a client or a memory the person cannot open. Public prefixes: `/login`, `/forgot-password`, `/auth/`, `/invite/`, `/api/version`, `/api/health`, `/api/cron/`, `/api/workflows/hooks/`. **Not** the authorisation layer |
| `src/i18n/`, `messages/` | next-intl without locale in the URL; `fr.json` / `en.json` (≈200 KB each, identical keys checked by a unit test) |
| `supabase/` | 43 migrations (§A1.6), `config.toml` (local stack; `max_rows = 1000`, TOTP on, e-mail confirmation on), `seed.sql` (DEMO), `templates/` (bilingual auth e-mails). There is **no** `supabase/tests/` (pgTAP) folder: database rules are tested by Vitest integration tests |
| `worker/` | render worker, its own `package.json`, `Dockerfile`, esbuild bundle (§A1.5) |
| `tests/` | Vitest projects: `unit` (33 files), `integration` (24, against the local Supabase), `smoke` (2, real providers) |
| `e2e/` | Playwright (35 files: launch scenario, every area, `perf.spec.ts`, `long-pages.spec.ts`, `dictation-speed.spec.ts`) |
| `scripts/` | `copy-vendor.mjs` (GSAP, HyperFrames runtime, Inter → `.vendor/` before dev/build), `release/{bump,version}.mjs`, `verify/check.mjs` (live check with demo accounts), `supabase-production-config.mjs` |
| `.github/workflows/` | 8 workflows (§A1.7) |
| `.claude/skills/` | motion skills (licences in `docs/SKILLS.md`) |
| `next.config.ts` | security headers (`X-Frame-Options: DENY`, `SAMEORIGIN` for the artifact frame route only, 2026-11-29) + HSTS; the CSP itself is sent by the proxy (`lib/csp.ts`), `serverExternalPackages: ["pdfkit"]`, `/scale/*` → `/studio/*` redirects, vendor files traced for `/api/render/vendor/[name]` |
| `vercel.json` | region `fra1`; cron `GET /api/cron/workflows` daily at 06:00 UTC |
| `release.json`, `CHANGELOG.md` | running version (v1.0, 2026-11-02), written only by the launch workflow |

### A1.2 Modules (`src/modules/*`)

There is **no `index.ts`** in any module: other modules and pages import files directly (566 cross-module imports). The real rule, followed everywhere: pure files (types, rules, parsers) and `ui/*` are importable from anywhere; `server/*` files are `server-only` and imported by server code only; service-role access only from the 15 lint-allowlisted files (§5).

| Module | Responsibility | Main entry points | Tables owned | Called by |
|---|---|---|---|---|
| `identity` | Sign-in (password, e-mail link; Google hidden), two-step (TOTP), profile, locale, our team's bootstrap at sign-in | `server/actions.ts`, `password-actions.ts`, `two-step.ts`, `after-sign-in.ts` (service role); `/auth/*`, `(auth)/*` | `profiles` | auth pages, shell, organizations |
| `organizations` | Companies, memberships, roles (Owner / Admin / Manager / Member), 10 admin scopes, teams, invitations, onboarding | `server/actions.ts`, `queries.ts`, `invitation-email.ts` (service role), `scopes.ts` | `companies`, `company_members`, `teams`, `invitations` | admin, onboarding, `lib/auth`, platform |
| `clients` | Clients, open / restricted, assignments, archive and delete, client space "En bref", client mention detection | `server/actions.ts`, `queries.ts` (`getClientById`, cached), `summary.ts` (1 AI call), `purge-files.ts` (service role), `detect.ts` | `clients`, `client_assignments`, `client_summaries`, `client_access_requests` | member pages, admin, conversations, agents |
| `conversations` | **Chat orchestration** (`prepareChatTurn` → `runTurn`), context builder, system prompt, NDJSON stream, answer persistence, automatic titles, search, the chat UI; also hosts shared AI-rendering UI (Markdown, charts, model picker, provider marks) used by 8 modules | `POST /api/chat`, `/api/chat/stop`, `/api/conversations/[id]/attachments`, `/api/attachments/[id]`, `/api/messages/[id]/export`; `server/chat-service.ts`, `assistant-writer.ts` (service role), `actions.ts`, `title-actions.ts`, `queries.ts`, `page-data.ts`; `context.ts`, `system-prompt.ts`; the chat page `ui/chat-view.tsx` and its parts `chat-header.tsx`, `chat-timeline.tsx`, `chat-composer.tsx`, `chat-workspace.tsx` (§A1.9) | `conversations`, `conversation_participants`, `messages`, `conversation_attachments`, `message_sources` (written only by `assistant-writer.ts`) | member pages, API; agents, confronter, collaboration, render, exports, artifacts, clients, platform (UI reuse) |
| `collaboration` | Group conversations, mentions, participant rights, history sharing, transfer = fork, Smart Handover, Who Can Help, real-time hooks | `server/actions.ts`, `handover.ts` (1 AI call), `fork.ts` (service role), `mentions.ts`, `rights.ts`, `ui/use-conversation-realtime.ts` | `handovers` | conversations, member pages |
| `confronter` | Up to 3 models answer, critique each other, one synthesis | enters through `prepareChatTurn({ confront })`; `server/plan.ts`, `run.ts` (its own provider loop) | `messages.confrontation` (column) | conversations |
| `research` | Deep research (CHAT_PARITY 17.4): the plan by the light model of the chosen provider (edited by the person), searches side by side through the engine's web search, the report as an `artifact-document` with its pages | `server/actions.ts` (`planResearchAction`: 1 AI call), enters through `prepareChatTurn({ research })` → `server/run.ts` (`runResearch`: one call per search, one for the report, through `callModel`), `server/quote.ts` (estimate, budget), pure `plan.ts`, `prompts.ts`, `types.ts`; `ui/research-dialog.tsx`, `ui/research-progress.tsx` (both on demand) | – (`platform_settings.research_credits`; usage feature `research`) | conversations |
| `memory` | Five memory levels (company, client, team, project, personal), permission categories, document ingestion and passages, retrieval, **Context Gateway**, **learning** (Cendr Consciousness), suggestions and promotion, Source Proof, Consciousness hub; also `runMemoryTask`, the generic one-shot AI task runner | `/api/memory/[spaceId]/documents`, `/api/documents/[id]/file`; `server/gateway.ts` (`buildMemoryContext`), `retrieval.ts`, `learning.ts`, `indexer.ts`, `ai-tasks.ts`, `actions.ts`, `consciousness-actions.ts`, `personal-actions.ts`, `project-actions.ts`, `permissions.ts`, `knowledge.ts`; rules in `learning.ts`, `chunking.ts`, `citations.ts` | `memory_spaces`, `memory_entries`, `memory_suggestions`, `memory_space_grants`, `permission_categories`, `permission_category_members`, `documents`, `document_chunks`, `personal_memory`, `memory_jobs`, `projects` | conversations (11 imports), workflows, knowledge-import, collaboration, confronter, clients, pages |
| `documents` | File types, magic bytes, text extraction (PDF `unpdf`, DOCX `mammoth`, XLSX `exceljs`, text encodings) | `file-types.ts`, `server/extract.ts` | – | memory, conversations, integrations, knowledge-import, agents |
| `knowledge-import` | Import from ChatGPT, Claude, Gemini, Perplexity exports and loose files with a privacy filter | `/api/knowledge-import/extract`; `server/actions.ts`; browser-side `archive.ts`, `adapters.ts`; `privacy.ts`, `analysis.ts` | `knowledge_imports`, `knowledge_import_items` | member pages |
| `lifecycle` | Data lifecycle (Mission 07): documents whose reading was interrupted read again, answers left "streaming" stored as stopped, retention rules already decided, each a bounded batch on our clock; **part 2**: a person's and a company's data exported (built with the person's own session) and deleted (an account; a company after its grace period), stored files of deleted rows removed | `rules.ts` (durations, export and purge limits), `server/maintenance.ts` (service role: `recoverStuckDocuments`, `runMaintenance`), `export-format.ts` + `export-view.ts` (pure: the ZIP's files, README, parts), `server/exports.ts` (`buildExport`, user session), `server/actions.ts` (delete my account, schedule / cancel the company's deletion), `server/erasure.ts` (service role, final batches only: `finishAccountErasure`, `purgeDeletedCompanies`, `drainStoragePurge`, `sweepDataExports`), `server/queries.ts`; `/api/exports`, `/api/exports/[id]/download`; `ui/data-export-card.tsx`, `delete-account.tsx`, `company-deletion.tsx`, `deletion-banner.tsx` | `data_exports`, `storage_purge_queue`, bucket `data-exports` (+ `companies.deletion_*`, `platform_settings.company_deletion_grace_days`; RPCs `claim_stale_documents`, `lifecycle_*`, `request_data_export`, `finish_data_export`, `erase_my_account`, `schedule_company_deletion`, `company_purge_step`) | `/api/cron/workflows`, memory space page, profile, Administration → Entreprise, member and admin layouts (banner), our console (Entreprises) |
| `hide` | Sensitive-data detection on our server, placeholders, encrypted mapping vault, streaming restore | `/api/hide/detect`; `server/turn.ts` (`maskTurn`, `maskPassages`), `masker.ts` (conversation and ephemeral maskers, `conversationValues`), `store.ts` (service role), `crypto.ts`; pure `detect.ts`, `mask.ts` (`StreamRestorer`, `neutralizePlaceholders`), `detectors/*` | `company_hide_settings`, `hide_mappings`, `sensitive_terms` (+ `messages.masked_content`, `hide_*` columns) | conversations (8), memory, knowledge-import, collaboration, agents, clients, workflows, admin |
| `providers` | Provider interface and adapters, model catalogue, company model rules, Smart Router, embeddings | `types.ts`, `server/registry.ts`, `ai-sdk-adapter.ts`, `adapters/{openai,anthropic,google,fake}.ts`, `server/models.ts` (`getCompanyModels`, `resolveModel`), `router.ts`, `server/catalog-store.ts` (service role), `server/embeddings.ts`, `errors.ts`, `tokens.ts` | `ai_models`, `company_ai_settings`, `company_allowed_models` | conversations, confronter, memory, workflows, platform, agents, usage, collaboration, avatars, images |
| `usage` | Credits, quotas (80 % / 100 %), usage records, dashboards | `credits.ts` (`computeCharge`), `quota.ts`, `server/quota.ts` (`getMyQuota`), `server/record.ts` (`recordUsage`, `logBlockedRequest`, rates; service role) | `usage_events`, `member_quotas`, `credit_grants` | conversations, confronter, memory, workflows, render, platform, admin, API |
| `agents` | Applis: 16 built-in agents (14 text, 2 video), team tools, "Turn into a tool", company adaptations, favourites, "@Albert"; **the agent engine** (Mission 23, 2026-11-30): autonomy levels, connected-app tools by kind of data, a budget per run, the run report | `server/actions.ts` (`startRunAction` with the run's level, `saveAgentAutonomyAction`…), `queries.ts` (`resolveRunAgent`: the level a turn uses), `builtin-sync.ts` (service role), `builtins.ts`, `definitions.ts`, `autonomy.ts` (pure: levels, ceiling, maximum per role, write mode, the model's line), `run-report.ts` (pure), `ui/run-autonomy.tsx`, `ui/autonomy-fields.tsx`, `ui/agent-run-report.tsx` (on demand), `named-assistants.ts` | `agents`, `company_agent_settings` (+ `autonomy`), `app_favorites` (+ `conversations.agent_autonomy`) | conversations, member pages, admin, platform |
| `artifacts` | Documents, sheets, slides, code and live HTML apps (since 2026-11-29) written by any model as fenced `artifact-<kind>` blocks, versions by id, workspace on the right, downloads | `parse.ts`, `html.ts`, `ui/artifact-{workspace,panel,card}.tsx`, `ui/html-frame.tsx`, `/api/messages/[id]/artifacts/[index]` (reuses `exports`), `/api/messages/[id]/artifacts/[index]/frame` (an app's document for its sandboxed frame) | – (inside `messages`) | conversations |
| `exports` | Markdown → blocks → Word, PDF, Excel, CSV | `blocks.ts`, `server/render.ts` | – | export, artifact and Studio routes |
| `render` | Motion Design compositions, Video Editor plans, render requests, preview, rates | `server/actions.ts` (`enqueue_render_job`), `admin-actions.ts`, `composition.ts`, `edit-plan.ts`, `formats.ts`; `/api/render-jobs`, `/api/render-jobs/[id]/video`, `/api/conversations/[id]/videos`, `/api/render/vendor/[name]` | `render_jobs`, `render_rates` | conversations, agents, platform; the worker bundles its pure files |
| `dictation` | Voice dictation: parts at pauses, transcription, cleanup | `/api/dictation`, `/api/dictation/clean`; `server/transcribe.ts` (AI SDK directly), `segments.ts`, `cleanup.ts`, `ui/dictation-button.tsx` | – (`company_ai_settings.dictation_enabled`, rates in `platform_settings`) | conversations, agents, platform |
| `meetings` | Cendr Meeting (Missions 24–25, steps A and B, docs/MEETINGS.md): record (parts kept on the device, sending queue), import (transcripts; audio and video via the render worker's FFmpeg), background transcription with speakers and report (Meeting Minutes app's instructions + the kind of meeting's template, Hide), link and share, questions in the chat (passages + Source Proof), deletion; step B: speakers corrected by the creator, kinds of meeting, actions with owner and state, follow-up e-mail / next meeting / comparison from the reports, "Envoyer" as a confirmation card, workflow trigger, view audit | `/api/meetings/[id]` (status), `…/parts`, `…/finish`, `…/import`; `server/actions.ts`, `intelligence-actions.ts` (step B), `queries.ts`, `jobs.ts` (`runMeetingJobs`: `after()` and the clock), `job-data.ts` (service role), `chat-context.ts` (`meetingKnowledge`); pure `rules.ts`, `intelligence.ts`, `upload-queue.ts`, `media.ts`; `ui/recorder.ts`, `ui/part-store.ts` (IndexedDB) | `meetings` (+ `meeting_type`, `speaker_source`), `meeting_parts`, `meeting_segments`, `meeting_shares`, `meeting_actions`, `meeting_outputs` (+ `conversations.meeting_id`, `message_sources.meeting_*`, `chat_plugin_actions.meeting_id`, `company_agent_settings.variants`), bucket `meeting-media` | member pages, conversations (chat turn, Source Proof), agents (Meeting Minutes / Meeting Prep instructions and adaptations), integrations (`meeting-writes.ts`: cards on a meeting), workflows (`startWorkflowsForMeeting`), lifecycle, cron, render worker |
| `images` | Image requests in the chat (intent, ChatGPT image model) | `intent.ts`, `server/generate.ts` (AI SDK directly) | – | conversations |
| `avatars` | Personal 3D avatars, assistants' marks | `/api/avatars/generate`, `/api/avatars/[userId]`; `server/generate.ts` (AI SDK directly), `store.ts` (service role) | `profiles.avatar_*` columns, bucket `avatars` | organizations, memory, conversations, onboarding |
| `integrations` | Plugins: catalogue, the one tool registry, OAuth 2.0 + PKCE, sealed tokens, the single door for actions, provider apps set up from our console, connected apps in the chat (reads, writes confirmed), requests to allow a plugin | `/api/integrations/[provider]/connect`, `…/callback`; `server/access.ts` (`runCapability`), `oauth.ts`, `store.ts` (service role), `crypto.ts`, `executors.ts`, `inputs.ts`, `chat-tools.ts`, `chat-actions.ts`, `meeting-writes.ts` (Mission 25: writes asked from a meeting, as cards), `simulated.ts` (tests), `provider-apps.ts`, `provider-app-actions.ts`; `providers.ts`, `capabilities.ts`, `chat.ts`, `setup.ts` | `integration_connections`, `integration_tokens`, `integration_oauth_states`, `integration_provider_apps`, `company_integration_settings`, `chat_plugin_actions`, `integration_requests` | workflows, chat, meetings, member pages, platform, memory (file picker) |
| `workflows` | AI workflows: graph, node catalogue, copilot, Play / Pause / versions, execution engine; guided mode and the cost estimate per run (Mission 22); scheduled tasks and workflows from the chat (CHAT_PARITY 17.2, 17.3) | `/api/cron/workflows`, `/api/workflows/hooks/[id]`; `server/engine.ts`, `run-data.ts`, `control.ts` (service role), `runtime.ts`, `steps.ts`, `actions.ts`, `activation.ts` (Play, shared), `chat-actions.ts`, `copilot.ts`, `pricing.ts`; `graph.ts`, `nodes.ts`, `ops.ts`, `templates.ts`, `cost.ts`, `schedule-intent.ts`, `chat-task.ts`, `ui/editor.tsx`, `ui/guided.tsx`, `ui/schedule-offer.tsx` (in the chat's first load), `ui/schedule-card.tsx` | `workflows` (+ `conversation_id`), `workflow_versions`, `workflow_runs`, `workflow_run_steps`, `workflow_approvals`; writes assistant `messages` through `workflow_post_message` | member pages (chat included), API |
| `audit` | Activity log categories, descriptions, queries | `categories.ts`, `describe.ts`, `server/queries.ts` | `audit_log` (written by triggers and RPCs) | admin, platform |
| `platform` | Our console (Workspace): companies, plans, models and prices, health, operations, versions / preview / Debug (GitHub), team, apps, plugins, motion page | `server/actions.ts`, `app-actions.ts`, `release-actions.ts`, `github.ts`, `model-check.ts`, `operations.ts` (service role); `health.ts`, `margin.ts`, `releases.ts` | `plans`, `platform_settings`, `platform_admins`, `platform_admin_invites`, `platform_check_runs`, `platform_fix_requests`, `platform_heartbeats` | platform pages, `/api/health` |
| `studio` | Our team's Studio: Overview, Tasks, Roadmap, Knowledge | `server/actions.ts`, `queries.ts`, `logic/*`, `ui/store.tsx`; `/api/studio/*` | `scale_categories`, `scale_tasks`, `scale_milestones`, `scale_documents`, `scale_task_documents`, `scale_milestone_documents`, `scale_document_visits` (+19 legacy `scale_*` tables no code reads, §A4.2) | studio pages |
| `home` | The member home page's daily view (Mission 26, §A1.10): "Aujourd'hui", "À regarder", "Reprendre", "Agenda et e-mails", shortcuts — composed from the modules that own each list, read with the person's session, no model call | `rules.ts` (pure: days in Paris, whose task, order, briefing counts, mixing recent work), `server/daily.ts` (`loadToday`, `loadAttention`, `loadContinue`, `afterEssentials`, React-cached per request), `server/task-actions.ts` (a person's own to-dos), `ui/sections.tsx` (server sections streamed by `src/app/(member)/page.tsx`), `ui/today-list.tsx` and `ui/apps-briefing.tsx` (the client parts; the latter asks `server/briefing-actions.ts` once the page is shown) | `personal_tasks` | the member home page |
| `uploads` | Direct uploads (2026-12-01, docs/SECURITY.md "Direct uploads"): a file goes from the browser straight to its private bucket with a signed upload URL our server makes after the right check, then our server confirms the stored object; shared by chat attachments (and an app's run form), memory documents and Studio images | `rules.ts` (limits, `UploadTicket`), `server/tickets.ts` (service role: open, claim once, discard, mark confirmed, `sweepUploads`), `server/stored.ts` (the stored object read with the person's session: size, type, first bytes by `Range` — `readObjectHead`, also used by the meeting import and the video clips' routes —, download), `server/http.ts` (the two JSON bodies), `ui/direct-upload.ts` (`uploadThrough`, `sendToStorage`; loaded when a file is sent) | `upload_tickets` | conversations (`…/attachments/upload-url`, `…/confirm`, `server/attachment-upload.ts`), memory (`…/documents/upload-url`, `…/confirm`, `server/document-upload.ts`), studio (`startImageUpload`, `confirmImageUpload`), agents (run form), lifecycle (sweep) |

### A1.3 Route groups and guards

| Group | Pages | Layout guard | Inside |
|---|---|---|---|
| `(auth)/` login, forgot-password, reset-password | 3 | none (public) | – |
| `auth/` callback, confirm, signout, two-step | 1 page + handlers | public prefix | two-step needs a session |
| `invite/[token]` | 1 | public; `getAppContext()` | acceptance RPC checks the signed-in e-mail |
| `onboarding/` | 2 | none | `requireUser()` / `requireMember()` per page |
| `(member)/` home, chat, clients, memory (+ import, documents), apps, integrations (Plugins), workflows, profile | 15 | `requireMember()` | server actions `memberOrNull()`; RLS on every read |
| `admin/` | 11 | `requireCompanyAdmin()` | every page `requireScope(<scope>)` |
| `platform/` (Workspace) | 17 | `requirePlatformAdmin()` (two-step passed: `aal2`) | actions `platformAdminOrNull()` |
| `studio/` | 6 | `requirePlatformAdmin()` | actions `platformAdminOrNull()` |
| `suspended/` | 1 | – | – |
| `api/` | 27 handlers | proxy: 401 without a session, except `/api/version`, `/api/health`, `/api/cron/` (`CRON_SECRET`), `/api/workflows/hooks/` (per-workflow secret) | every handler `memberOrNull()` or `platformAdminOrNull()` first |

`src/lib/auth/context.ts` `getAppContext` (React `cache`): claims, then one request, `my_session_context` (the profile, `my_memberships`, whether the person is in our team; Mission 28 pass 4, §A1.12); a person with a verified second factor and an `aal1` session gets `mfa_required` from the database (`private.check_request`, run before every PostgREST request) and is sent to `/auth/two-step`.

### A1.4 `src/lib` and `src/components`

| Path | Role |
|---|---|
| `lib/auth/{context,guards}.ts` | request context and the guards above |
| `lib/auth/secrets.ts` | `sameSecret` (constant time, both sides hashed) and `cronAuthorization` (`Bearer <CRON_SECRET>`): every route of our clock and the workflows' webhooks (2026-12-01, P4) |
| `lib/upload-size.ts` | `refuseUploadSize`: a form's declared size checked before it is read (411 without one, 413 above the route's limit plus 64 KB); every route that parses a form uses it (2026-12-01, P6, a unit test checks) |
| `lib/supabase/server.ts`, `client.ts`, `admin.ts`, `database.types.ts` | user-JWT server client (default), browser client, service-role client (lint allowlist), generated types (`pnpm db:types`) |
| `lib/env.ts`, `public-env.ts` | lazy zod-checked server settings and getters (keys, models, secrets); browser-safe values |
| `lib/log.ts` | `logEvent`: one JSON line, keys that carry content dropped, strings cut at 120 characters |
| `lib/errors.ts`, `safe-redirect.ts`, `version.ts`, `search.ts`, `utils.ts` | action results and DB error codes; same-origin redirects; `APP_VERSION`; accent-free matching for pickers; `cn()` |
| `lib/csp.ts`, `components/runtime/browser-config.tsx` | the Content Security Policy with a nonce per response (sent by `proxy.ts`), `pageNonce()` for frames built from text; zod told not to probe `eval` in the browser (2026-11-29) |
| `lib/motion.ts`, `lib/theme.ts`, `lib/ambient/` | motion tokens for motion/react; themes; Atmosphère background renderer and palettes |
| `lib/action-client.ts` | server actions when the connection drops (2026-11-28): `useActionTransition()` (for `useTransition`), `useFormAction()` (for `useActionState`, keeps the typed fields), `runAction()` (an action awaited elsewhere); the Toaster says "Connexion perdue, réessayez" and also catches network failures nobody handled. Client components never use React's two hooks directly (unit test `action-client.test.ts`) |
| `lib/download.ts` | `useDownload()`: files from our routes (exports) saved only when made; otherwise a message (nothing to export, failed, connection lost), never an error saved as a file |
| `components/ui/` | 25 primitives on `radix-ui` (shadcn-style, hand-written): button, dialog, confirm dialog (`ConfirmDialog`, `useConfirm()` instead of `window.confirm`), dropdown, select, sheet, tooltip, switch, checkbox, skeleton, page header and skeleton, empty state, coming-soon, meter, liquid glass (`glisse`)… |
| `components/shell/` | `AppShell` (floating menu, account menu, `spaceSwitch` slot), hover pill, ambient background |
| `components/motion/` | `AnimatedNumber` (NumberFlow), `Swap`, `Glide`, `MotionProvider` |
| `components/appearance/`, `ambient/`, `brand/` | theme provider and settings, performance guard; the two Waylume WebGL scenes; logo |
| `src/app/appearance.css`, `globals.css` | design and motion tokens (surfaces by level, CLAUDE.md §14), Tailwind 4 base |

### A1.5 Render worker (`worker/`)

Node 22 process, own dependencies (`@hyperframes/producer` 0.8.134 pinned with overrides, `@supabase/supabase-js` 2.118.0, GSAP, zod), bundled with esbuild together with `src/modules/render/{composition,edit-plan,formats}.ts`. `src/index.ts` polls `render_claim_job` every `RENDER_POLL_MS` (2 s), runs `render-child.ts` in a separate process group with no keys and an unprivileged user, validates and uploads outputs, reports progress / success / failure through RPCs. Details §10. **Not hosted anywhere yet** (videos stay "Bientôt" for customers).

### A1.6 Database (`supabase/migrations`)

43 migrations (2026-10-18 → 2026-11-28, ≈7,400 lines): 85 tables (26 `scale_*`), RLS enabled on every table (Studio's in a loop), 127 policies, ≈100 public RPCs and 74 `private.*` helpers, 7 private buckets (`chat-attachments`, `memory-documents`, `render-media`, `render-outputs`, `avatars`, `platform-checks`, `scale-files`).

| Migrations | Cover |
|---|---|
| `20261018`–`20261028` | foundation (identity, companies, roles, invitations, clients, audit), chat and usage, memory and pgvector, Hide, collaboration, Confronter and tools, render queue, Claude catalogue, admin consoles, security review |
| `20261030`–`20261104` | avatars; manager role, clients and participant rights, client summaries, AI feature switches, dictation; releases and checks; platform dashboard, credits only, Applis, invite-only, automatic titles, web search; passwords; platform team |
| `20261106`–`20261112` | Consciousness (versioned facts, `memory_jobs`, provider policy), chat UX, images; Scale then Studio; security audit (dollar prices hidden) |
| `20261113`–`20261128` (V1.1) | MFA, memory kinds, team and project memory, history sources kinds, knowledge import, integrations, workflows, operations, integration provider apps |

**Pattern** (keep it for every new table):
1. Every tenant table carries `company_id`; client content carries `client_id` or a `space_id` that resolves to it.
2. Policies call `private.*` helpers: `SECURITY DEFINER`, `STABLE`, `search_path = ''`, executable by `authenticated` only — `is_company_member`, `member_role`, `is_company_owner`, `has_admin_scope`, `is_manager`, `manages_member`, `has_client_access` / `user_has_client_access`, `user_has_project_access`, `can_read_space` / `can_write_space` / `user_space_right`, `can_access_conversation`, `can_post_in_conversation`, `can_manage_participants`, `visible_from_seq`, `can_see_agent`, `can_use_agent`, `can_see_workflow`, `can_edit_workflow`, `is_platform_admin` (needs `aal2`), `mfa_satisfied`, `check_request`.
3. Checked writes go through `SECURITY DEFINER` RPCs that check the caller first and raise stable codes (`private.fail('seat_limit_reached')`, translated in `messages/*.json → errors`); direct table writes are revoked or limited by column grants (users insert only `messages(conversation_id, content)`).
4. Server-only tables have RLS on and no policy (`hide_mappings`, `integration_tokens`, `integration_oauth_states`, `integration_provider_apps`, `platform_heartbeats`); only the service-role modules touch them.
5. Two-step: `pgrst.db_pre_request = private.check_request` for the API, restrictive policies for Realtime and Storage.
6. Our team reads metadata through `platform_*` functions only; no content policy mentions the platform admin.
7. Audit by triggers (clients, assignments, plans, memory, documents, sensitive terms, models) and inside RPCs.

Tests: `tests/integration/isolation.test.ts` (RLS on every table, cross-company), `security-review.test.ts`, one file per domain; in CI since 2026-11-28 (job `database`).

### A1.7 GitHub workflows

| Workflow | Trigger | Does |
|---|---|---|
| `ci.yml` | push (not `production`), pull request | job `checks`: type check (app + worker), lint, unit tests (with FFmpeg), `pnpm audit --prod --audit-level high`; job `database`: Supabase CLI 2.121.0 stack, every migration from scratch, integration tests. **Not run in CI: `pnpm build`, e2e** |
| `deploy-database.yml` | push to `claude/amazing-davinci-5th459` touching `supabase/**`; manual; called by `release.yml` | `supabase db push` to the production project, then `supabase config push` when `APP_URL` is set; stands down once a `production` branch exists |
| `release.yml` | manual (console "Lancer") | prepare (bump `release.json` + `CHANGELOG.md` on the source branch) → database → publish (move `production`) → verify |
| `verify.yml` | manual / called | waits for `/api/version`, then `scripts/verify/check.mjs` (Playwright as the demo boss and employee), captures to `platform-checks` |
| `claude-fix.yml` | manual (console Debug) | `anthropics/claude-code-action@v1` on its own branch, type check + lint + unit tests, pull request (draft when failing) |
| `uptime.yml` | every 10 min | `/api/health` three tries; needs variable `APP_URL` |
| `workflows-tick.yml` | every 5 min | `GET /api/cron/workflows` with `CRON_SECRET`; needs `APP_URL` |
| `worker-image.yml` | push to the development branch touching `worker/**` or `src/modules/render/**` | builds the worker image and checks its tools (not published) |

Scheduled workflows run only from the repository's default branch, `main`, which is still at Step 1 (2026-10-18) and has no workflow files: **uptime and the workflows' clock do not run today**.

### A1.8 `package.json` scripts

| Script | Does |
|---|---|
| `dev`, `build`, `start` | `copy-vendor.mjs` then `next dev` / `next build`; `next start` |
| `typecheck` | `next typegen && tsc --noEmit && tsc -p worker` |
| `lint` | ESLint 9 (no literal strings in JSX, service-role import allowlist) |
| `test`, `test:integration`, `test:all`, `test:smoke` | Vitest projects unit / integration / both / smoke (real providers) |
| `db:start`, `db:stop`, `db:reset`, `db:types` | local Supabase (without studio, imgproxy, edge-runtime, logflare, vector, supavisor, postgres-meta), reset with migrations + seed, generate `database.types.ts` |
| `check` | typecheck, lint, unit + integration, build (the end-of-step routine) |

### A1.9 The chat page (`conversations/ui`, split in CHAT_PARITY 14.3, 2026-11-29)

One page, `ChatView` (`chat-view.tsx`), and four memoised parts that own their own state. Each part receives stable
callbacks (`useStableCallback`, `src/lib/use-stable-callback.ts`: one identity, the latest render's function), so a
part is drawn again only when what it shows changes: typing draws the composer only, a streamed word the answer only.

| File | Owns | Talks to the page through |
|---|---|---|
| `chat-view.tsx` | the conversation: id, title, client, model, messages, the answer being streamed (`stream`: NDJSON events, one draw per frame; `onSaved` once our server saved the person's message), sending (`send`, `postSilently` — silent, or answered for a filled form since 15.3 —, Regenerate, Confronter, edits of earlier prompts, passages; `refreshTitle` after an answer), participants and real time, the open artifact, the two contexts (`ArtifactsContext`, `BlockResultsContext` with `group`), the people and Confronter dialogs | — |
| `chat-header.tsx` | `ChatHeader`: model picker, title, app link, participants, the client link and its menu, "teaches the client's memory", the "⋯" menu and its dialogs (rename, delete, leave, transfer, "Turn into a tool", memory suggestions, new client); `ClientSuggestion` | props and callbacks (`onModelChange`, `onTitle`, `onClientChange`, `onTransferred`…); the typed text through `composerText` |
| `chat-timeline.tsx` | `ChatTimeline` and `TimelineRow` (the messages and their actions, `TimelineActions`; windowed: 20 then 60 more of the 100 the page sends, then the 100 before them on request, `TimelineActions.loadEarlier`), `EmptyChat`, `CopyBanner`, `JumpToLatest` | `TimelineActions` (one stable object); scrolling in `use-timeline-scroll.ts` (anchored to the newest message, reading position per tab) |
| `chat-composer.tsx` | `ChatComposer`: the text, caret, "@" mentions, "/" apps and shortcuts, files, Image mode, dictation, Hide (`useHideComposer`), the draft kept in this browser, a tool run's first message; the "+" menu; `StarterIdeas` | `onSend` (the page's `send`), and a handle (`ComposerHandle`: `draft()` = what a message sent now takes, `clear`, `restore`, `fill`); the text for the header through `composerText` (`composer-text.ts`, a small store read with `useSyncExternalStore`) |
| `chat-workspace.tsx` | `ChatWorkspace`: the open artifact's panel and the column's width (kept on the device) | `onVersion`, `onClose`, `onSave`, `onEditPassage` |

Pure helpers: `timeline-messages.ts` (the pending message, `confirmPending`, `mergeMessages`), `chat-storage.ts`
(drafts and reading positions in the browser's storage). Adding a composer control (Mission 17): state in
`ChatComposer`, an item in its "+" menu or a button in its toolbar, a field in `ComposerDraft` when it changes what
is sent, read in `send`. Adding a message action: a field in `TimelineActions`, passed down in `TimelineRow` to
`message-item.tsx`. The import order of the parts in `chat-view.tsx` is kept on purpose (the bundler groups the
chat's modules into chunks by the order it meets them).

Mission 17 (2026-11-30) followed this: **deep research** is a composer mode ("+" menu item and pill, `researchMode` in
`ComposerDraft`), read in `send` — which opens the plan's dialog instead of posting, then sends the question with
`research: { title, steps, model }` once the person runs it (`runResearch` in `chat-view.tsx`); its progress events are
kept on the answer being written (`TimelineMessage.research`) and drawn by `message-item.tsx` (lazy
`research/ui/research-progress.tsx`). **Read aloud** is a message action inside `message-item.tsx` (`ReadAloud`: the
answer's blocks computed on click, then the lazy player `ui/read-aloud.tsx`). The dialogs shown before a costly request
(Confronter's and the research plan's, one `confronter/ui/estimate-dialog.tsx`) are loaded the first time one is asked
for and then kept mounted (their closing motion). A module the chat's first load already holds must not be imported
from a lazy chunk without measuring: Turbopack then splits the hoisted group it belongs to (importing
`exports/blocks.ts` from the read-aloud chunk cost +4.4 KB gzip on the first load; PERFORMANCE_BASELINE §7.15).

Workflows in the chat (CHAT_PARITY 17.2 and 17.3, 2026-11-30), kept apart from the four parts: `chat-view.tsx` draws
`ScheduleOffer` (`workflows/ui/schedule-offer.tsx`) above the composer for the person's last message once the answer
is done — one regular expression; on a match it loads the detector and the "Planifier" card on demand — and keeps the
conversation's scheduled tasks (`tasks`, from the page: `workflows/server/queries.ts` `scheduledTasksFor`) for the
header ("1 tâche planifiée"); a test's posted result is merged by id (`onPosted`, `loadTimelineMessagesAction`), and
real time now passes `fromWorkflow` so a scheduled result also arrives in a conversation one is alone in (other
messages: unchanged). `chat-header.tsx` has the "⋯" item "Créer un workflow à partir de cette conversation"
(`workflows/server/chat-actions.ts`), `message-item.tsx` the line "Tâche planifiée · …" on a posted answer
(`TimelineMessage.scheduled`, from `context_meta.workflow`) and no Regenerate for it.

Opening a conversation (Mission 28 pass 2, 2026-11-30; PERFORMANCE_BASELINE §7.18):
- **No `loading.tsx` for `chat/[id]`.** Its Suspense boundary was revealed late by React's server renderer; a reload
  (code cached) hydrated before the reveal, and a context changed by the layout (the sidebar marking the conversation
  as seen) made React draw the whole page again. The page is in the shell; between pages `NavigationPending` shows the
  chat's skeleton after 150 ms. Do not put a Suspense boundary between the layout and `ChatView`.
- **Blocks drawn by our server are hydrated in place** (`ui/blocks/lazy-block.tsx`): views declared with
  `lazyBlock(dynamic(() => import(…)), …)` in `answer-block.tsx` (the HTML preloads the kinds it shows); a block drawn by
  the server has no boundary of its own, so a view still loading holds the root's hydration instead of being drawn a
  second time; `heavy` views (KaTeX, the Video Editor's zod plan) are drawn after hydration only; blocks that appear
  later keep their boundary. The form and the calculator adopt values typed before their code ran.
- **The newest 100 messages** (`TIMELINE_PAGE`, `server/queries.ts` `loadTimeline`); older pages through
  `loadEarlierMessagesAction` → `getEarlierTimelineMessages` (RLS and `conversation_older_messages`: never before the
  history a group participant was given). `ChatView` keeps `olderNotLoaded`; prepending keeps the reading position (the
  scroller is anchored to its end).
- **The page's reads** (Mission 28 pass 3, §A1.12): the timeline is one request, `conversation_timeline` (the page of
  messages with authors and attachments, their sources, learning and app writes, the older count; the first-paint,
  real-time and earlier-page reads all go through it), beside the conversation's row. What needs only the address
  (the row and timeline — already started by the title's `generateMetadata` —, participants, handover, meeting)
  starts before the session's context; once it is known, the screen's data (`getChatPageData`: one request,
  `chat_page_data`, since pass 4 — §A1.12; the credits with the membership's deletion date: no read of the company) and
  the scheduled tasks; the colleagues who could join read the
  members at once and the conversation's client as soon as its row is back (`conversationClientId`), not after the
  whole timeline. The sidebar's list is one request (§A1.12).

### A1.10 The home page's daily view (Mission 26, 2026-11-29)

`src/app/(member)/page.tsx` draws the greeting, the date and the setup steps (checklist, password, import) at once,
then five cards: **Aujourd'hui** (`TodayList`, client), **À regarder**, **Reprendre** and **Raccourcis** each stream in
their own Suspense boundary (`home/ui/sections.tsx`), so the page never waits for its slowest part; **Agenda et
e-mails** (`AppsBriefingCard`, client) is asked once the page is shown (`loadAppsBriefingAction`), so a mailbox or a
calendar answering slowly never holds the page's document. A one-line briefing under the greeting is counted from
the same lists (`briefingCounts`, React-cached loaders: no second read).

- **Order of the reads** (measured, PERFORMANCE_BASELINE §7.13, §7.20). The page waits only for what its frame draws
  (the greeting's translations, the checklist and the import card: `loadSetup`); the layout's own reads are shared
  through React `cache` (`recentConversations`, `listClientsLite`, `companyMembers` for the checklist, "Aujourd'hui"
  and the administration's "À faire"), never awaited twice. Right after the session's context the page starts every
  section's reads (`preloadHome`: Today, Attention, Continue and the favourite apps, the same React-cached loaders the
  sections then take), so none waits for the frame's reads. **Each section is one request** (Mission 28 pass 3,
  §A1.12): `home_today`, `home_attention`, `home_setup`, and `home_continue` once the layout's conversation list is
  back (it needs their ids). An Owner's busy day: 11 database requests per render (30–31 before pass 3, 12 for the old
  page of four tiles).

- **Sources, no copies.** Each list comes from the module that owns it (§A3 "Daily view"); the home adds no second
  query for anything a module already reads. Since pass 3 a module's list is its SQL function (§A1.12), which the home's
  section function calls inside the database; the home then reads each part with the module's own mapper. Ticking a meeting's action calls the meetings' own action
  (`setActionDoneAction`, which now also refreshes `/`). The administration's "À faire" became a pure rule
  (`organizations/company-todos.ts`) used by `/admin` and by the home (`organizations/server/company-todos.ts` reads
  only what the person's scopes show there). The member layout and the home share `recentConversations` and
  `listClientsLite` (React `cache`) and the "recent clients first" rule (`clients` `recentClientsFirst`).
- **Rights.** Every list is read with the person's session (RLS), in their company, bounded (10–40 rows per source,
  30 items in "Aujourd'hui", 8 in "À regarder", 6 in "Reprendre"). No service role for a list. The one exception is
  the integration door itself: "Agenda et e-mails" reads the person's **own** mailbox and calendar through
  `runCapability` (tokens are server-only, as for every plugin read), only capabilities registered with
  `uses: "home"`, only connections they own, nothing stored, nothing sent to a model, 4 s at most per provider.
- **Whose task.** A memory task or deadline concerns a person when it names them (full name, or first name when no
  active colleague shares it — Cendr Meeting's rule) or when they wrote it and it names nobody (`home/rules.ts`
  `concernsMe`). Days are counted in Paris (`dayOf`), like the workflows' schedules.
- **A person's own to-dos: `personal_tasks`** (migration `20261129972601_home_today.sql`). *Why a table:* the
  customers' app had no task object — a meeting's action belongs to a meeting (its readers), a memory task to a
  memory (everyone with its rights reads it), Studio's tasks to our team (customers never touch Studio's tables);
  a to-do a person writes for themselves is none of those. *How small:* title (1–300), optional day, done or not;
  RLS for its owner only (no Admin, Owner or our team), the owner set by the session (no `user_id` grant), 200 open
  per person, gone with the account or the company, in "Exporter mes données" (`tasks/`). No sharing, no
  assignment: anything shared belongs in a memory or a meeting.
- **No AI summary on the home** (HOME-07): the lists already say what matters, a summary per person per day would
  cost credits for everyone and restate them, and it would need a background job per reader (our clock runs once a
  day in production). The page therefore never calls a model, so there is nothing to pre-compute or cache; the
  briefing line is counted, always true. If the founder wants a written summary later: compute it in the background
  per reader (Hide masking, `call-model.ts`, credits), cache it with the lists' newest change as its key.

### A1.11 Our console's long lists (Mission 28 pass 2, 2026-11-30)

Companies, usage and team are read **page by page on the server** with their search (PERFORMANCE_BASELINE §7.18):
- `platform/server/queries.ts`: `CONSOLE_PAGE` (50), `shownOf` / `queryOf` (the address's `shown` and `q`);
  `listCompaniesForPlatform({ query, limit })` → SQL `platform_companies_page` (a page of `platform_list_companies`, the
  list's one source, with the number of matches; security invoker: the inner function checks our team);
  `getCompanyForPlatform`, `getUsageOverview(from, to, companyId?)`; `usage/server/queries.ts`
  `getPlatformCompanyCredits(ids?)` → `platform_company_credits_of` for the rows shown (`platform_company_credits` calls
  it for every company). Migration `20261130600001_console_lists.sql`.
- The usage totals count every company (the table shows 50, costliest first); its pages are read side by side
  (`lib/supabase/pages.ts` `readPagesAtOnce`, for a query asked with `count: "exact"`). The team page reads every member
  (a few in production) and sends 50, newest first.
- `components/ui/list-controls.tsx`: `ListSearch` (debounced, `q` in the address) and `ListMore` (`shown` + 50), on the
  network-safe transition. A new long console list uses them, never a client-side filter over every row.
- The companies rows' plan menu is a stand-in with the trigger's look (`SELECT_TRIGGER_CLASS`) until used.

### A1.12 Page reads in SQL (Mission 28 pass 3, 2026-11-30)

The home page and a conversation page made 30–31 and 29–30 database requests per render; each costs our server ~1 ms of
CPU (the HTTP call, the session cookie read, the JSON) and the database its own setup, all on the same 4 cores as the
rendering (PERFORMANCE_BASELINE §7.20). Migration `20261130700001_page_reads.sql`:

- **A module's list = one SQL function of that module**, returning the rows as the API did (same columns and nested
  objects), and **one mapper** in the module that both paths use: `meetings` `meetings_list` → `listMeetings` /
  `meetingSummariesFrom`, `meeting_actions_of_mine` → `myMeetingActions` / `myMeetingActionsFrom`; `memory`
  `memory_todos_for` (`todoWord` keeps the name to letters) → `memoryTodosFrom`, `my_failed_documents` →
  `failedDocumentsFrom`, `my_recent_documents` → `recentDocumentsFrom`, `memory_decisions_waiting` →
  `decisionsWaitingFrom`; `workflows` `workflow_approvals_pending` → `pendingApprovals` / `approvalsFrom`,
  `my_workflow_problem_runs` → `workflowProblemsFrom`; `integrations` `my_pending_plugin_actions` →
  `myPendingPluginActions` / `pendingPluginActionsFrom`, `my_connection_problems` → `connectionProblemsFrom`,
  `plugin_requests_pending`; `organizations` `company_plan` → `getCompanyPlan` / `companyPlanFrom`,
  `company_todo_reads` → `loadCompanyTodos` (with `usage` `memberCreditsFrom` and `quotaFrom`, shared with
  `getMemberCredits` and `getMyQuota`); `knowledge-import` `has_imported`; `conversations` `recent_artifact_messages`
  → `recentArtifactMessages` / `artifactMessagesFrom`, `conversation_timeline` → `loadTimeline`. The request each
  replaced is gone; a function read only by the home has no TypeScript wrapper, only its mapper.
- **A section = one function that calls the modules' functions** (`home_today`, `home_attention`, `home_continue`,
  `home_setup`, `home/server/daily.ts`). The bounds (20 actions, 40 memory tasks, 10 cards, 3 failed documents, 4
  meetings and documents, 6 artifact messages) are the section function's arguments to the modules'. A section that
  fails shows without its lists (logged `home.source_failed`), as one source did before.
- **Rights.** Security invoker (RLS decides) except three definer functions that check the caller's rights once with the
  policy's own rule instead of on every row (docs/SECURITY.md §1 "Page reads in SQL"). Tests:
  `tests/integration/page-reads.test.ts`.
- **The conversations list** (`listConversations`, the sidebar's and the home's): the reader's own participant row
  (pins, archive) is embedded (`mine:conversation_participants`, filtered on their id): one request instead of two on
  every member page.
- **Also**: `favoriteApps` is React-cached (the home starts it early); `exports/blocks.ts` builds its Markdown reader
  once (a processor per answer cost 15–25 % of each parse).
- **Pass 4 (2026-11-30)** — migrations `20261130800001_chat_page_reads.sql` and `20261130800002_session_context.sql`,
  same rules (PERFORMANCE_BASELINE §7.21):
  - **The chat screen's own data** (`getChatPageData`, new chat and conversation pages): one request,
    `chat_page_data`, instead of 9–12. It puts together the modules' functions, each now the one source of its read and
    called by its module's loader with its mapper: `providers` `company_model_rules` → `getCompanyModels`' own read /
    `modelRulesFrom` (one request instead of two, also on every chat turn); `clients` `clients_list` → `listClients` /
    `clientsFrom` (1,000 clients at most, as the API returned); `memory` `memory_owner_names` → `ownerNamesOf` /
    `ownerNamesFrom` (one request instead of up to three), `my_memory_spaces` → `memorySpacesFrom` (shared with
    `myMemorySpaces`); `hide` `hide_settings` → `getHideSettings` / `hideSettingsFrom`; `usage` `my_quota_status` →
    `quotaFrom`; plus the screen's own two reads (the person's team, the company's dictation and image switches). The
    credits' own check refusing the caller gives no credits (caught inside, as a failed request did before); the whole
    read failing shows the screen without its lists (logged `chat.page_data_failed`). The model catalogue stays our
    server's read (no customer data, React-cached). Conversation page: 22 → 13 database requests per render; new chat
    15 → 6.
  - **The session's context** (`getAppContext`, every signed-in page and action): one request, `my_session_context`,
    instead of three (the profile, `my_memberships`, our team's row).
  - **The answers' table check** (`message-item.tsx`): the export menu reads an answer for a table (`hasTable`) when it
    is opened, not for every answer each time the timeline is drawn (a second full Markdown reading per answer). The
    source sheet is drawn only under an answer with sources; "save to memory"'s dialog the first time it is asked for.

## A2. Request lifecycles (as the code runs them)

### A2.1 A chat message — `POST /api/chat` (`src/app/api/chat/route.ts`)

Since Mission 08 (2026-11-29) the turn runs as **named stages** (`chat-service.ts`: `turnScope` → `turnIntent` → `turnModel` → `turnContext` → `turnTools`, then `runTurn`), each timed on a stage clock started when the request arrives (`lib/stage-clock.ts`; docs/OBSERVABILITY.md "Stage timings"), and every model call goes through the engine (`providers/server/call-model.ts`, §A3). Behaviour unchanged; independent reads now run side by side (R6). Stage column = the name in the logs and in our console.

| # | Stage | Step | Code | When |
|---|---|---|---|---|
| 0 | – | While typing: detection for Manual highlights and counts | `POST /api/hide/detect` | sync, 0 AI |
| 1 | scope | Session and company context; rate limit counted while the body is read | `proxy.ts` → `memberOrNull()` → `getAppContext()` (claims + 1 read, `my_session_context`; MFA pre-request check on every API call); `takeRateLimit` | sync |
| 2 | scope | Started side by side: conversation (user JWT, RLS: participant + client access), participants, the **most recent window** of messages with their attachments' text (newest first, then put back in order: ≤ 500 messages, ≈ 240,000 characters, `history-window.ts`; older ones counted for the model's note — Mission 07, R2), the company's model rules, its AI switches (images, web search: one read), the pending attachments; once the conversation is known: company, client, locale, Hide settings. Then app run (`resolveRunAgent`) or "@Albert" (`assistantMention`) | `turnScope` | sync |
| 3 | intent | What is answered (new message, Regenerate, Confronter), attachments checked, mention (`parseMention`), AI requested (group rule), image intent (rules) | `turnIntent` | sync |
| 4 | model | Mention / choice / app's models → the engine's gate `gateModelCall` (`resolveModel(Avoiding)`; Auto → `routeRequest`: rules, no AI, tiers light → medium → advanced with escalation, models reported down skipped — Missions 09–10) with the quota (`my_quota_status`) read side by side; model refusal first, then credits; blocked → 402 + `logBlockedRequest`. Regenerate of an Auto answer asks one tier up. Confronter → `planConfrontation` (estimate, reuses the rules read). The conversation's model choice saved (awaited before the turn runs) | `turnModel`, `providers/server/{call-model,models,health}.ts`, `router.ts`, `usage/server/quota.ts` | sync |
| 5 | context | Hide: conversation masker (lists + decrypted mappings; "masked before the window" checked only when needed) ∥ Who Can Help reads (members, authors, company-memory authorship); `maskTurn` (message, files, prompt facts), placeholders numbered by `hide_assign_placeholders` | `turnContext`, `hide/server/{masker,turn,store}.ts` | sync |
| 6 | context | Save the person's message (user JWT), link files, store masked copy, attachment masks and audit `hide.masked` (three writes side by side); image → step 12b, group without mention → event `posted`, **end** | `turnContext` | sync |
| 7 | context | Side by side: Who Can Help titles masked, history (images of the last 6 messages), memory (group: `conversation_shared_spaces` ∥ `my_memory_spaces`, read once for the group rule, an app's scope and the gateway), personal notes (solo only). Masking calls keep their order (titles → passages → notes) | `turnContext` | sync |
| 8 | context | Consciousness read: readable spaces → scope → provider policy (`blocked_providers`) → owners' names ∥ question embedding (masked) ∥ wait for a running learning in this client's memory (**up to 2.5 s, only when the question needs the memory**: not for "merci", "ok") → client brief → `match_memory` (vector + full text, RRF) → conflicts, ∥ own recent messages (their jobs read side by side) → trace. Then placeholders neutralised, passages masked, personal notes masked | `memory/server/gateway.ts` `buildMemoryContext`, `retrieval.ts` | sync |
| 9 | tools | Web search switch (company), **connected apps** (Mission 18: the person's usable connections read ahead in the scope stage → `planChatPlugins`: offers by rights, `selectCapabilities` by the message; the one stable tool `use_app`, the relevant capabilities appended to this turn's context, never the system prompt; an app's run — Mission 23 — only the kinds its tools name, at its autonomy level, its level's line in the app's block, its budget per run with the loop's stop), app instructions and output format, app credit budget (`company_agent_settings.credit_budget`); **the stable system prompt** (`buildSystemPrompt`: rules, company and client profile, app, personal notes) and **this turn's context** (`buildTurnContext`: passages, recent words, colleagues, "left out" note, in a group who asks) placed with the new message after the history; the conversation's summary first when one is usable (`conversation_summaries`, read by our server in the scope stage); budget = smallest allowed window, cap 60,000 estimated tokens, oldest dropped; one cache mark at the end of the history (Mission 10, R7) | `turnTools`, `system-prompt.ts`, `context.ts`, `summary.ts`, `integrations/server/chat-tools.ts` | sync |
| 10 | execution | Answer row created (service role), `meta` event, the engine's `callModel` (stream): registry adapter (AI SDK `streamText`; provider web search tool; **our tools** — `use_app` runs on our server through `runCapability` (reads: Hide-masked, delimited, cited `[A1]`; writes: stored as proposals the person confirms), up to 4 calls then the answer, event `app` while an app is read, no failover once a tool ran; Anthropic cache marks on the system prompt and the history's end), abort = Stop flag read every second **or the 270 s timeout** (the signal reaches the SDK); an outage before the first character (or an open circuit) → **failover** (Mission 09): the next model `resolveFallback` allows (Auto always, an explicit choice if the company allows it, within the app's models, never a provider a memory given is kept away from), the answer row switched (`switchAssistantModel`) and a second `meta` event with `model.fallbackFrom`; deltas through `StreamRestorer`; `first_token` noted | `runTurn`, `call-model.ts`, `models.ts` `resolveFallback`, `assistant-writer.ts` | streamed |
| 11 | usage | At the end of each attempt the engine writes its usage row once (real token counts incl. `cached_input_tokens`, else the estimate; web searches charged; `first_token_ms`, `stages`), one `ai.call` log line (with cached and cache-written tokens), and the attempt's outcome to the model's circuit; an app's budget is charged | `call-model.ts` `settle`, `usage/server/record.ts`, `providers/server/health.ts` | end of stream |
| 12 | verification · memory · usage | Source Proof (`citedPositions` → `saveMessageSources`), answer saved, Regenerate's old answer superseded; learning job queued (`enqueue_memory_job`); quota re-read, `done` event; the route writes the `chat.turn` log line | `runTurn`, `route.ts` | end of stream |
| 12b | execution | Image turn: `generateChatImage` → registry `imageModel` through the engine's `callMedia` (180 s timeout that aborts), file stored, usage at our team's image rate | `runImageTurn`, `images/server/generate.ts` | streamed |
| 12c | execution | Research turn (CHAT_PARITY 17.4): in the model stage also the limit `research`, web search on, and the estimate within the credits left (`research/server/quote.ts`); the context stage as for an answer; then `runResearch`: the plan's lines masked like the message, searches ≤ 3 at once (the light model, `webSearch: true`, masked question and line only), the report by the chosen model in `built` plus the notes as data; one `CreditBudget` (`platform_settings.research_credits`), one deadline (270 s, searches until 90 s before it), Stop every second; events `research`; usage rows feature `research`; no learning | `research/server/run.ts`, `call-model.ts` | streamed |
| 13 | – | Learning: `runPendingLearning` → `runLearningJob` (claim, the exchange to the answer's model through `runMemoryTask` → engine, rules, insert or supersede facts, embed each fact, suggestions for claims), then up to 2 of the person's stale jobs | `memory/server/learning.ts` | **deferred** (`after()`, same function, `maxDuration = 300`) |
| 13b | – | Summary (Mission 10), only when messages were left out: the oldest part of the shared history up to `foldFromSeq` (40 % into what was given) summarised by the light model of the provider that answered (≤ 60,000 characters per call, oldest first; one call), fingerprints before and after, saved by our server (`save_conversation_summary` re-checks), charged as "summary"; deleted by a trigger when a message it covers changes | `conversations/server/summary.ts`, `summary.ts`, migration `20261129500001` | **deferred** (`after()`) |
| 14 | – | Browser after `done`: title (`refreshTitleAction`: 1st question, then every 3rd), learning status polling (`memory-line.tsx`), Realtime reload for other participants | `title-actions.ts`, `collaboration/ui/use-conversation-realtime.ts` | deferred (browser) |

AI calls: deep research **1 plan call** (when the dialog opens) **+ 1 per search (≤ 6) + 1 report** (+1 embedding); ordinary answer **1 embedding + 1 chat** (+ up to 3 provider web searches; + 1–2 more chat attempts only when a provider is down: failover), then deferred **1 learning call + 1 embedding per fact learned** (client-linked conversations with write right and learning on), **1 summary call** when messages were left out and the summary is missing or behind, and **1 title call** on the 1st and every 3rd question. Group message without mention: 0. Confronter: up to 3 answers + 3 critiques + 1 synthesis = **7** (+1 embedding). Image turn: 1 image call, no chat model, no memory. Same entry for Regenerate, agent runs, "@Albert", images and silent posts (artifact edits; block results since 14.2, written into the message by `prepareChatTurn`).

### A2.2 A workflow run

| # | Step | Code | When |
|---|---|---|---|
| 1 | Triggers: manual / test (`workflows/server/actions.ts` → `enqueueRun` + `after(executeRun)`); webhook (`/api/workflows/hooks/[id]`, secret checked by SHA-256, idempotency key); schedule and new e-mail found by `tick()` from `GET /api/cron/workflows` (`CRON_SECRET`; GitHub every 5 min, Vercel daily); "start another workflow" (follow list) | `engine.ts:47-80, 492-564` | deferred |
| 2 | Queue row `workflow_runs` (`queued`, unique idempotency key) | `enqueueRun` | – |
| 3 | Lease: optimistic update on `attempt`, 5 min lease, `resume_at` for waits | `claim()` `engine.ts:83` | – |
| 4 | Actor: the tester (test) or whoever turned it on (live), active member of an active company, else paused | `runtime.ts` `actorFor` | – |
| 5 | Graph: frozen `workflow_versions` (live) or the run's draft (test), zod-checked | `executeRun` | – |
| 6 | Steps: each recorded **before** acting (`workflow_run_steps`); done steps reused on resume; an action found "running" fails as interrupted; reads and AI retried twice; error policy per step (stop / continue / "Erreur" exit); "En parallèle" walks its branches concurrently (≤ 3 steps acting at once, a semaphore), "Rejoindre" once they end (all / first); approvals and delays park the run `waiting` until the answer, the delay's end or the expiry; credit budget per run (`CreditBudget`, `credits_used`) and steps per run; "start another workflow" refused when the target is in the run's server-written `chain`; 240 s budget (or the clock's deadline) then back in the queue — Mission 21 | `walk`, `runParallel`, `runNode`, `approval`, `park`, `record` | – |
| 7 | AI nodes → `runAI` (the engine's gate: quota via `workflow_quota_status` and model rules read side by side; ephemeral Hide masker; `callModel` with a 55 s timeout that aborts the request; usage "workflow"); memory search → `searchMemory` (`workflow_member_spaces` + `match_memory`); app reads / actions → `runCapability`; memory writes → `addMemoryEntry`; a post into a conversation → `postToConversation` (`workflow_post_target` then `workflow_post_message`: the actor's rights in SQL; the text masked with the conversation's placeholders; refused where others read when the run carries its actor's own data); test mode simulates actions, except a post into a conversation (`testRuns`: posted, marked "Test") | `engine.ts` `execute`, `runtime.ts`, `steps.ts` | – |
| 8 | Finish: status (refused/expired approvals end `cancelled`), pending approvals withdrawn, `workflow.run_finished` log; the clock's call handles ≤ 50 due workflows and ≤ 50 due runs, 5 at a time, and records `lag_ms` / `lag_avg_ms` / `deferred` in its heartbeat (`platform_heartbeats`) | `finish()`, `tick()`, `cron/workflows/route.ts` | – |

All deferred, with the service role — since 2026-11-29 only through the run's data door (`run-data.ts`, bound to the run's company and actor; memory content through `workflow_match_memory` / `workflow_add_memory_entry`, which check the actor in SQL); step code in `steps.ts` has no database client. AI calls: 1 per AI node (+ retries), 1 embedding per memory search; the editor's copilot is 1 call per request (`copilot.ts` → `runMemoryTask`).

### A2.3 An integration call

| # | Step | Code |
|---|---|---|
| 1 | Connect: availability (built, app set up in our console or the environment, company switch) → one-time state + PKCE verifier sealed in `integration_oauth_states` → provider consent | `GET /api/integrations/[provider]/connect`, `access.ts` `providerAvailability`, `provider-apps.ts`, `store.ts` |
| 2 | Callback: state taken once (≤ 10 min, bound to person and company) → code exchanged on our server → account → tokens sealed (AES-256-GCM, key `INTEGRATIONS_ENCRYPTION_KEY`, purpose "tokens") → `integration.connected` in the activity log | `…/callback/route.ts`, `oauth.ts` `exchangeCode`, `store.ts` `saveConnection` |
| 3 | Use: `runCapability` = the only door: connection usable by this person, capability's app granted, executor; refresh when < 60 s left or on 401; official API call; `markUsed`; write actions logged (ids only); `integration.call` log line | `access.ts:59-120`, `executors.ts` |
| 4 | Revoke: provider revocation where offered, tokens deleted, connection row kept as history | `actions.ts`, `oauth.ts` `revokeTokens` |

Synchronous inside the caller (file picker in a memory, workflow step, e-mail trigger poll, the chat's `use_app` tool). 0 AI calls of its own. **In the chat** (Mission 18): the model's `use_app` call → `chat-tools.ts` (rights: own connection alone with the AI only, company ones for shared capabilities; the company's switch; rate limit `plugin`) → `runCapability` (step 3) → the result cut, inert, masked by Hide, protected, `asData` → the model; a write → `chat_plugin_actions` (pending) → the person's "Confirmer" → `decidePluginActionAction` (atomic claim) → `runCapability`. Detail: docs/INTEGRATIONS.md "In the chat".

### A2.4 Dictation

Browser `dictation/ui/dictation-button.tsx` records with `MediaRecorder`; `segments.ts` cuts parts at pauses; parts are sent one after another (a promise chain). Each part → `POST /api/dictation`: member, company switch, size and duration, magic bytes and quota (checked in parallel) → `transcribeSpeech` (AI SDK `transcribe`, OpenAI `DICTATION_MODEL` reached through the registry and called through the engine's `callMedia` since Mission 08, 90 s timeout, **audio only** since 2026-11-28) → text returned; usage written in `after()`; `Server-Timing` header. On Stop the text lands at once (`tidyDictation`, our rules), then `POST /api/dictation/clean` (≥ 4 words) → `runMemoryTask` with a fast OpenAI model; the polished text replaces the box only if it arrives within 3 s and the box is untouched. AI calls: **1 per part + at most 1 cleanup**. Nothing stored but usage.

### A2.5 Knowledge import

Browser: `archive.ts` reads the export (streamed ZIP with `fflate`, limits, nested archives skipped) and `adapters.ts` keeps only the person's own words; PDF / Word items go through `POST /api/knowledge-import/extract` (read in memory, not stored). Server actions (`knowledge-import/server/actions.ts`): `startImportAction` (hashes, resume) → per batch of 5 `analyzeImportBatchAction`: privacy filter without AI (`privacy.ts`) → ephemeral Hide masker → `runMemoryTask` → `analysis.ts` → second check (`checkProposal`) → duplicates → pending items → review → `applyImportAction` (memory entries `source_type = 'import'` + `indexEntry`, or personal notes) → `finishAnalysisAction`. Synchronous actions driven by the browser, no queue. AI calls: **1 per batch + 1 embedding per saved entry**.

### A2.6 Render job

The answer holds a ` ```hyperframes ` composition or an ` ```editplan `; `RenderPanel` shows the sandboxed preview (`render/ui/motion-preview.tsx`, vendor files from `/api/render/vendor/[name]`). "Render" → `render/server/actions.ts` → `enqueue_render_job` (person's session: access, agent usable, files of the same conversation, formats, video credits reserved under a lock) → worker `render_claim_job` (`FOR UPDATE SKIP LOCKED`, stale after 3 min, 3 attempts) → child render → `render_job_progress` (heartbeat, cancel) → outputs checked by the parent → `render-outputs` → `render_job_succeeded` (credits ≤ reservation, usage in the video pool) or `render_job_failed`. The browser polls `/api/render-jobs` every 2 s. Deferred (worker). AI calls: **0** (the composition was written by the chat answer).

### A2.7 Memory document ingestion

Since 2026-12-01 a direct upload (`uploads` module): `POST /api/memory/[spaceId]/documents/upload-url` (rights, quota, extension, announced size → ticket and a signed upload URL made with the user's JWT) → the browser sends the file to `memory-documents` → `POST …/documents/confirm` (ticket claimed once, rights and quota again, stored size and type, first bytes by `Range`, the file read from storage) → row `processing` (`memory/server/document-upload.ts`, shared with the former `POST /api/memory/[spaceId]/documents`, kept one version) → response; then `after(processDocument)`: extract (≤ 400,000 characters) → `chunkText` → `embedTexts` in batches of 96 → passages inserted with the user's JWT; without embeddings the document is still ready (`words_only:<code>`). AI calls: ⌈passages / 96⌉ embedding calls. *Recovery (Mission 07, 2026-11-29):* a document still `processing` ten minutes after its reading started was interrupted; `claim_stale_documents` (lease, `FOR UPDATE SKIP LOCKED`, 3 attempts, then `failed` / `processing_interrupted`) lets `lifecycle/server/maintenance.ts` read it again with the service role (partial passages removed first, embeddings charged to the uploader), from the clock (`/api/cron/workflows`) and when the memory's page is opened (`after()`).

## A3. Shared engines that already exist (anti-duplication reference)

Map of the master protocol's concepts to the code. **Extend the "Base" column; never start a parallel implementation.**

| Concept | Exists? | Base (files) | Missing today |
|---|---|---|---|
| **Cendr Intelligence Engine** (orchestration) | yes (Mission 08) | **One door to a model**: `providers/server/call-model.ts` — `gateModelCall` (company rules via `resolveModelAvoiding`, Auto, memory provider policy, credits; read side by side; which refusal wins is the caller's: the chat names the model first, background tasks the credits) and `callModel` (registry adapter, streamed or not, a timeout whose signal reaches the SDK, the caller's Stop, errors mapped, usage written **once** — real counts, else the caller's estimate policy —, `first_token_ms`, stage timings, one `ai.call` log line); `callMedia` for speech and images (registry `transcriptionModel` / `imageModel`, timeout that aborts, errors mapped, log line; usage at their own rates by the caller). **Where each path enters**: chat answers — `chat-service.ts` named stages `turnScope` → `turnIntent` → `turnModel` (gate) → `turnContext` → `turnTools`, then `runTurn` → `callModel` (stream, 270 s); Confronter — `confronter/server/run.ts` `call` → `callModel` (one 270 s deadline for the run, estimate "always"); one-shot tasks — `memory/server/ai-tasks.ts` `runMemoryTask` → `callModel({ gate })` (credits first; 120 s, titles and dictation cleanup 30 s), used by titles, learning, summaries, handovers, suggestions, promotion, import, dictation cleanup, tool drafts, workflow copilot; workflow AI steps — `workflows/server/runtime.ts` `runAI` → `gateModelCall`, Hide's ephemeral masker, `callModel` (55 s, under the step's 60 s); dictation — `dictation/server/transcribe.ts` → `callMedia` (90 s); chat images — `images/server/generate.ts` → `callMedia` (180 s); avatars — `avatars/server/generate.ts` → `callMedia` (120 s). Embeddings keep their own path (`providers/server/embeddings.ts`, `memory/server/indexer.ts`). Hide stays with each caller (it decides what is masked, saved, restored) | a verification stage beyond Source Proof; agents (Mission 23) to enter through the same door (meetings entered it in Mission 24: transcription through `callMedia`, the report through `callModel` with its gate; Mission 25: speaker separation through `callMedia`, follow-up / next meeting / comparison through `runMemoryTask`); failover (Mission 09) |
| **Model Gateway / provider registry** | yes (Mission 09) | `providers/types.ts` (`ChatProvider`; `cacheSystem` / `cacheMark`), `server/registry.ts`, `server/ai-sdk-adapter.ts` (cache marks for providers that need them), `server/adapters/*`, catalogue `ai_models` (tier, context window, max output, images, strengths, order, USD and credit prices — all editable in our console, `platform/ui/models-manager.tsx`) via `server/catalog-store.ts`, company rules `server/models.ts` (`fallbackEnabled`, `health`), errors `errors.ts`, embeddings `server/embeddings.ts`. **Health** (Mission 09): `providers/health.ts` (outage codes, circuit per model, view) + `server/health.ts` (this server's circuits, the database's counts `model_health_snapshot` read in the background every 30 s, never on a turn's path); our console's per-model card (`platform_provider_health` → `models`, `platform/ui/model-health-panel.tsx`). **Failover**: `call-model.ts` (an outage before the first character or an open circuit → the caller's `fallback`; ≤ 3 models, one deadline, one usage row per attempt), `models.ts` `resolveFallback` (Auto always, an explicit choice if `company_ai_settings.model_fallback_enabled`; never a failed provider or one a memory is kept away from; one tier up after a light model) | embeddings keep their own path; workflow AI steps (`workflows/server/runtime.ts` `runAI`) call a gated model without failover yet (patch in docs/DEVELOPMENT_LOG.md "Missions 09–10"); a first-token watchdog (a stalled provider still waits for the timeout) |
| **Smart Router** | yes (rules, Mission 10) | `providers/router.ts`: tiers — deterministic (the turn's rules; media to their own models) → light → medium → advanced (`routingPreference`), escalation one tier up for a complex or multi-part request, a simple question in a long conversation, a retry (Regenerate of an Auto answer, a light model that failed: `escalate`); models down skipped, observed speed preferred when speed decides (`health`); reason codes in `messages.routing` (`task`, `basis`, `tier`), each true of the model picked (unit test) | cost targets per company (the founder's "Auto for profitability" is still to discuss, CLAUDE.md §11) |
| **Token optimisation** | yes (Mission 10) | `conversations/context.ts` (budget, oldest dropped, images of the last 6 messages, documents shortened; **order** system → summary → history → this turn's context + the new message; one cache mark at the history's end), `system-prompt.ts` (`buildSystemPrompt` stable, `buildTurnContext` per turn), Anthropic marks (`adapters/anthropic.ts` `cacheMark`), passage caps (6 × 1,600 chars; brief 8 × 400), `gateway.ts` `needsSearch`, cached tokens recorded (`usage_events.cached_input_tokens`; written ones logged), **summary** of what the budget leaves out (`conversations/summary.ts`, `server/summary.ts`, `conversation_summaries`), **credit budgets** (`usage/budget.ts` `CreditBudget`, `callModel({ budget })`; apps: `company_agent_settings.credit_budget`) | cache-write tokens charged as ordinary input (no rate in the catalogue); per-workflow-run budget wiring (workflows module, patch in the development log) |
| **Consciousness** | yes (2.0: Missions 11–13) | write: `memory/server/learning.ts` + rules `memory/learning.ts` (`planWrite`: confirm / supersede / **conflict**) + comparisons `memory/compare.ts` (shared with maintenance and rerank) + queue `memory_jobs` (`enqueue_memory_job`, `claim_memory_job`, `finish_memory_job`) + `indexer.ts`; manual and suggestions `memory/server/actions.ts`; contradictions decided by `decide_memory_conflict`; **upkeep by a model** since 2026-12-23 (`memory/care.ts` pure rules, `server/care.ts`, `claim_memory_care`, `memory_care_log`; CONSCIOUSNESS §12); import `knowledge-import`. Data: kinds incl. task/deadline, states active / superseded / **expired**, freshness `memory/freshness.ts` (+ SQL `private.memory_is_stale`), edit history `memory_entry_versions`. Retrieve: `memory/server/gateway.ts` (brief ∥ search ∥ recent words) + `retrieval.ts` (`my_memory_spaces`, `match_memory` hybrid with words by prefix and what matched) + deterministic rerank `memory/rerank.ts` (`PassageWhy` kept in `message_sources.why`). Maintain: on the clock, `lifecycle/server/maintenance.ts` (`expireMemory`, `scanMemoryFlags` → `memory_flags` classified by `memory/maintenance-rules.ts`, `reindexMemory`; lease `memory_maintenance`), `supersede_memory_entry`, `resolve_memory_flag`, conflicts flagged at read, forget / undo (`consciousness-actions.ts`), provider policy `memory_spaces.blocked_providers` (chat: gateway; one-shot tasks and workflows: `providers/server/models.ts` `resolveModelAvoiding`), current facts only `retrieval.ts` `currentFacts`; hub and Control Center `knowledge.ts` (`memory_control_center`), `memory/ui/control-center.tsx`. Detail `docs/CONSCIOUSNESS.md` §10 | relations between facts; learning into team/project memory (not a founder decision); quality on real embeddings (credit) |
| **Tool registry** | yes (Mission 18) | **One registry of capability descriptors**: `integrations/capabilities.ts` (`CAPABILITIES`: the connected apps' from `providers.ts` + Cendr's own `cendr.memory_search`, `cendr.memory_write`, `cendr.run_workflow`, `cendr.attachments`; id, provider, app, read/write, data, sensitivity, output shape, uses, `shared`) + one input schema per capability `integrations/server/inputs.ts` (zod: executors validate, `toolSignature` tells a model) + executors `server/executors.ts`. Read by workflow nodes (`workflows/nodes.ts`: a node names its capabilities; its sensitivity is theirs), apps (`agents/definitions.ts` `TOOL_CAPABILITIES` = `cendr.*`), the chat (`server/chat-tools.ts`: one stable tool `use_app`, dynamic selection `chat.ts` `selectCapabilities`, results through `runCapability`, writes confirmed by the person), meetings (`server/meeting-writes.ts`: capabilities with the use "meeting" — mail drafts and sends, a CRM's later — proposed as the same confirmation cards, Mission 25) and the Plugins page (permissions in plain words). Model tool calls: `ChatRequest.tools` (`providers/types.ts`), run by the AI SDK adapter's loop, passed on by the engine | connected apps in apps/agents: done (Mission 23, row below); providers' own tools stay in the adapters (web search) |
| **Agent engine** (Mission 23, 2026-11-30) | yes | **Not a second agent system: the apps framework extended.** An agent is an app (`agents` row: instructions, form, models, memory scope, output format — unchanged) **plus** its tools from the one registry (`agents.tools`: `attachments` and `apps.<kind>` — e-mail, calendar, files, messages, pages, designs: whichever provider is connected), a **budget per run** (`CreditBudget`: the company's `credit_budget`, else our team's `platform_settings.agent_run_credits` for a run that may loop through apps) and an **autonomy level** (`agents/autonomy.ts`: observe, recommend, draft, execute_with_approval, execute). Who sets it: the app's default (`agents.autonomy`), its ceiling at launch (`autonomyCap` = SQL `private.agent_autonomy_cap`: legal, accounting, finance, e-mail or calendar → execute_with_approval at most), the company's maximum per role (`company_agent_settings.autonomy`, RPC `admin_set_agent_autonomy`, "agents" scope), the person lowering it for a run (`conversations.agent_autonomy`, guard `conversation_autonomy_guard` + `private.agent_autonomy_max`; our server takes the lower of the two again on every turn, `effectiveLevel`). **Runs where apps already run**: the chat turn (`chat-service.ts`: `resolveRunAgent(…, { chosen })`, `runPolicy` → `planChatPlugins({ policy })`, the level's line in the app's block of the stable system prompt); the same `use_app` tool, single door (`runCapability`), Hide, `asData`, group rules and cards (`chat_plugin_actions`): a write below execute_with_approval is refused (nothing stored), at it a card (conversation and the home's "Aujourd'hui", unchanged), at execute run at once unless it reaches people outside (`writeMode`). **Loops**: `AGENT_LIMITS.callsPerRun` calls, then refused; the engine (`call-model.ts`) adds `ChatTools.stopAfter` from the call's budget (AI SDK `stopWhen`, the simulated provider alike): the loop ends before a step that would go past it (`budgetStopped`). **Visibility**: `messages.context_meta.agent_run` (`run-report.ts`: level, calls in codes, credits, budget, why it stopped), shown under the answer (`agents/ui/agent-run-report.tsx`, lazy) with the apps' sources and the cards | an app run from a workflow ("Lancer une appli" node, APP-18); an agent builder from one sentence (APP-16); agent test runs (APP-17); lowering the level inside a running conversation (only when it starts: the form); real external writes need the OAuth apps (Mission 19) |
| **Artifact engine** | yes | `artifacts/parse.ts` (fenced `artifact-<kind>` blocks, versions by id), `ui/artifact-workspace.tsx`, `artifact-panel.tsx`, downloads `/api/messages/[id]/artifacts/[index]` → `exports`; charts `conversations/chart-spec.ts` + `ui/chart.tsx`; compositions and edit plans in `render`. **Answer blocks registry** (CHAT_PARITY 14.1): `conversations/blocks/registry.ts` (fence language → hand-written validator, `whileWriting` rule, export form; pure, no zod), views `conversations/ui/blocks/answer-block.tsx` (heavy views `lazyBlock(dynamic(() => import(…)))`, the code meanwhile and on failure; a block drawn by our server is hydrated in place, §A1.9), closing fences marked by `ui/blocks/closed-fences.ts`; read by `markdown.tsx` and `exports/blocks.ts` — a new kind of block is one entry and one view. **Live HTML artifacts** (CHAT_PARITY 16.1): kind `html`; one preparation of AI-written documents `render/untrusted-html.ts` (`prepareUntrustedHtml`, `selfContainedPolicy`) shared by `render/composition.ts` and `artifacts/html.ts`; the frame `artifacts/ui/html-frame.tsx` and its route `/api/messages/[id]/artifacts/[index]/frame` (own policy `artifactFramePolicy`). **Message parts** (CHAT_PARITY 14.2): `conversations/parts.ts` `partsOf` (text, artifacts, blocks, block results, files, web pages; derived from the stored text, nothing stored) and `textForModel` (read by `context.ts`: a person's block results as one compact text), on one fence scanner `conversations/blocks/fences.ts` shared with `artifacts/parse.ts`; block results `conversations/blocks/result.ts`, posted through the chat's post turn (`chatRequestSchema.result`, written by `prepareChatTurn`). **Diagrams, formulas, code** (CHAT_PARITY 15.1): registry entries `mermaid` (`conversations/blocks/diagram.ts`) and `math` (`conversations/blocks/math.ts`: formulas outside code, `normaliseMath`, `mathAsCode` for the exports); lazy views with a placeholder that holds their place (`lazyBlock(…, { placeholder })`); Mermaid behind `ui/blocks/mermaid.ts` (one door: configuration, theme colours, queue, cache), KaTeX and remark-math behind `ui/blocks/math-view.tsx` (loaded by `markdown.tsx` when an answer holds a formula), highlight.js behind `ui/blocks/highlight.ts` (loaded by `CodeBlock`); heavy drawing waits for the answer's end and idle time (`ui/blocks/idle.ts`). **Interactive blocks** (CHAT_PARITY 15.2): registry entries `quiz` and `flashcards` (`conversations/blocks/study.ts`); what a person does with them is a block result (14.2) with a `state` for the page, posted through `BlockResultsContext` (`ui/blocks/block-results.tsx`, provided by `chat-view.tsx`: the viewer's latest result per block, and `post` = the chat's silent post turn `postSilently`, shared with artifact edits); posted results drawn as cards in the person's messages (`ResultCard`) — a new interactive block is one registry entry, one view, and `results.post(…)`. **The chat edits the open artifact** (CHAT_PARITY 16.2): `artifacts/edit.ts` (pure: `ArtifactRef` = a version by where it is written, `openArtifactIn`, the selection block ```` ````artifact-selection ```` written by our server into the person's message — `serializeSelection`, `readSelection`, `selectionIn`, `selectionForModel` read by `textForModel` as data —, the model's ```` ````artifact-passage ````, `composeEdit`, and in the page `locatePassage` / `trimRange`); `artifacts/server/chat-turn.ts` (`openedArtifact`, `selectionTurn` for Regenerate, `turnArtifact` for `buildTurnContext`'s "Open in the workspace" section, `passageComposer` called by `runTurn` once the answer is written; the `done` event then carries the stored `content`); registry entries `selection` and `passage`; panel control `artifacts/ui/passage-edit.tsx` (`usePassageSelection`, `PassageButton`, `PassagePrompt`, `PassageQuote` in the person's message). **Versions** (CHAT_PARITY 16.3): restore and undo are the person's edit path with `restoring` (`onSave` → `chat-view.tsx` `saveArtifactEdit`): a new version, nothing rewritten; comparison `artifacts/diff.ts` (`compareVersions` on jsdiff: words, lines, table rows and cells) behind the lazy `artifacts/ui/version-compare.tsx`. **Downloads** (CHAT_PARITY 16.4): every file is built by `exports/server/render.ts` from `markdownToBlocks` (one model of blocks for Word, PDF, Excel, CSV, PowerPoint `toPptx` — pptxgenjs, dynamic import, `serverExternalPackages` — and a document's web page `toHtml`); both download routes count against the per-person limit `export`; present mode `artifacts/ui/slides-presenter.tsx` (lazy). **Forms, calculators, timelines, comparisons** (CHAT_PARITY 15.3): registry entries `form`, `calculator`, `timeline`, `compare` whose first-load reader only sees JSON with its lists (`blocks/json.ts` `jsonBlock`, the JSON helpers shared with `study.ts`); their full checks (`blocks/form.ts`, `calculator.ts`, `timeline.ts`, `compare.ts`) run in their lazy views (`ui/blocks/form-view.tsx`, `calculator-view.tsx`, `timeline-view.tsx`, `compare-view.tsx`: the code when they say no) and in the files our server builds (`ExportOptions.full` → `exports/server/blocks.ts` `fileBlocks`, used by the download routes; a comparison exports as a table with a note, `ExportForm.note`) — a block whose check is heavy follows this pattern. **The calculators' arithmetic parser** `conversations/blocks/arithmetic.ts` (closures, never `eval`; names given, caps, errors as values) — the one to reuse for spreadsheet formulas (CP-19); numbers as people type them `blocks/typed-number.ts`. A filled form is a block result **answered by the AI** (`of: form`, `BlockResultsApi.post(…, { answer: true })` → `chat-view.tsx` `postSilently(…, silent = false)`; `chatRequestSchema` allows it for forms only), checked in the page by `blocks/form-answers.ts` | – |
| **Data export and deletion** (Mission 07 part 2) | yes | `lifecycle/*` (§A1.2): exports with the person's session, account erasure (`erase_my_account`), company purge in bounded steps on our clock, one queue of stored files to remove (`storage_purge_queue`, `drainStoragePurge`) — reuse it for any deletion that leaves files | ownership transfer; deletion from the "Accès en pause" screen (DEPENDENCIES #14) |
| **Daily view / Command Center** (Mission 26) | yes | `home/*` (§A1.10): one list per section from the module that owns each source, each a SQL function of its module called by the section's function (§A1.12) and read with the module's mapper — `meetings` `meeting_actions_of_mine` / `meetings_list` (and `setActionDoneAction` to tick), `memory` `memory_todos_for` / `my_failed_documents` / `my_recent_documents` / `memory_decisions_waiting`, `workflows` `workflow_approvals_pending` / `my_workflow_problem_runs`, `integrations` `my_pending_plugin_actions` / `my_connection_problems` / `plugin_requests_pending` / `appsBriefing` (mail and calendar through `runCapability`, capabilities whose `uses` has "home"), `organizations` `company_todo_reads` and `company-todos.ts` (the administration's "À faire", shared with `/admin`), `knowledge-import` `has_imported`, `agents` `favoriteApps`, `conversations` `recentConversations` (shared with the member layout) / `recent_artifact_messages`, `clients` `recentClientsFirst` | an AI summary (not built, deliberately: §A1.10); mail and calendar for real need the OAuth apps (Mission 19) |
| **Execution engine** | yes (workflows) + 2 specialised queues | `workflows/server/engine.ts` (queue, lease, record-before-act, retries, tick), `runtime.ts`, `control.ts`, `graph.ts`; Play in one place, `activation.ts` (the editor and the chat's "Planifier", 2026-11-30); the cost of a run `workflows/cost.ts` + `server/pricing.ts` (Mission 22: reuse it for any "what will this cost" before a run); render worker; learning jobs | one durable job runner for all deferred work (§A6 R3); the clock also runs the data lifecycle sweeps (`lifecycle/server/maintenance.ts`, Mission 07) |
| **Integration framework** | yes | `integrations/*`: catalogue `providers.ts` (categories, descriptors), registry `capabilities.ts`, input schemas `server/inputs.ts`, OAuth `oauth.ts`, sealed store `store.ts` + `crypto.ts`, single door `access.ts` `runCapability` (one refresh at a time: `refreshOnce`), timeouts `http.ts`, executors, apps from our console `provider-apps.ts`, `setup.ts`, the chat's tools `server/chat-tools.ts` + confirmations `server/chat-actions.ts`, the test-only simulated provider `server/simulated.ts`. Detail `docs/INTEGRATIONS.md` | real providers (Mission 19: OAuth apps) |
| **Permission engine** | yes (database-centred) | RLS + `private.*` helpers (§A1.6), RPCs with `private.fail`, guards `lib/auth/guards.ts`, scopes `organizations/scopes.ts`, group intersection `conversation_shared_spaces`, sessionless re-checks `workflow_member_spaces` / `workflow_quota_status` / `workflow_match_memory` / `workflow_add_memory_entry` (through `workflows/server/run-data.ts` only), integrations rules `integrations/server/access.ts` | – (extend the helpers; never re-implement rights in TS when a helper exists) |
| **Event system / queues** | partial | Postgres tables as queues (`render_jobs`, `workflow_runs`, `memory_jobs`; Cendr Meeting's leases on `meetings` and `meeting_parts`, `meeting_claim_*`), `after()` for deferred work, Supabase Realtime (Postgres Changes + Presence, `collaboration/ui/use-*-realtime.ts`), audit triggers, `platform_heartbeats` | a shared job table and claim function; a reliable clock (§A6 R3) |
| **Observability** | yes (no error tracking) | `lib/log.ts`, `/api/health`, `uptime.yml`, `platform/server/operations.ts` + `platform_operations_health` (Opérations panel), `platform/health.ts`, `usage_events.latency_ms`, `Server-Timing` (dictation), `audit_log`. Detail `docs/OBSERVABILITY.md` | request correlation id, error tracking (paid, founder's decision). *Done in Mission 08:* time to first token per model call (`usage_events.first_token_ms`), chat-turn stage timings (`usage_events.stages`, `chat.turn` and `ai.call` log lines, Opérations panel "temps par étape") |
| **Design system** | yes | tokens `src/app/appearance.css` + `globals.css`, `components/ui/*`, `components/shell/*`, `components/appearance/*`, `lib/theme.ts`, `docs/DESIGN.md`; shared AI rendering in `conversations/ui/{markdown,chart,model-picker,provider-mark}.tsx` | those four AI-rendering files still live in a feature module (§A6 R10) |
| **Motion system** | yes | CSS `--dur-* --ease-* --stagger --rise` in `appearance.css`, `src/lib/motion.ts`, `src/components/motion/*`, utilities `.motion-*`, `docs/MOTION.md`, console page `/platform/motion` | – |
| **Performance infrastructure** | partial | `NavigationPending` (skeleton after 150 ms, replaced the area `loading.tsx` in Mission 28), per-area client messages (`src/i18n/client-namespaces.ts`; three member parts add theirs with `src/i18n/messages-scope.tsx`), `staleTimes`, `WhenOpened` (`components/ui/when-opened.tsx`: a window's code comes the first time it opens), React `cache()` (`getAppContext`, `getConversation`, `getClientById`, `readCatalog`), windowed message list, Realtime reading only new messages, `e2e/perf.spec.ts`, `long-pages.spec.ts`, `dictation-speed.spec.ts`, `components/appearance/performance-guard.ts`, `components/ambient/frame-cap.ts` | budgets in CI, real-user measurements, chat-turn timings |
| Masking (Hide) — also shared | yes | `hide/server/turn.ts`, `masker.ts` (`createConversationMasker`, `createEphemeralMasker`, `conversationValues`), `hide/mask.ts` | – (every new AI path must use it) |
| Usage, credits, quotas — also shared | yes | `usage/credits.ts` `computeCharge`, `usage/server/quota.ts` `getMyQuota`, `usage/server/record.ts` `recordUsage` | – |
| Estimate before a costly request — also shared (2026-11-30) | yes | `confronter/ui/estimate-dialog.tsx` (`EstimateDialog`: what will happen, the estimated credits, what is left, nothing sent before "Lancer"), used by Confronter and deep research; estimates from `computeCharge` and our team's rates (`CONFRONT_ESTIMATE`, `RESEARCH_ESTIMATE`); a run's limit through `usage/budget.ts` `CreditBudget`; a workflow run's estimate (Mission 22, shown inline, no dialog: nothing runs on showing it) from `workflows/cost.ts` + `server/pricing.ts`, the same `computeCharge` with the catalogue's prices | – |
| Rate limits — also shared (2026-11-29) | yes | `usage/rate-limits.ts` (limits per kind; `data_export` 5 / h and `data_deletion` 10 / h since Mission 07 part 2; `research` 30 / h since CHAT_PARITY 17.4; `knowledge_import` 60 / 10 min since 2026-12-01), `usage/server/rate-limit.ts` `takeRateLimit` / `rateLimitedResponse` / `rateLimitedResult`, SQL `take_rate_limit` (accepts the names of `RATE_LIMITS` only since 2026-12-01: a new kind needs its migration, `tests/unit/prelaunch-hardening.test.ts` fails until then) | – (every new AI route or action a person triggers uses it) |
| Direct uploads — also shared (2026-12-01) | yes | `src/modules/uploads`: `ui/direct-upload.ts` `uploadThrough(base, file)` (`<base>/upload-url` → storage → `<base>/confirm`) and `sendToStorage`; `server/tickets.ts` `openUpload` / `claimUpload` / `discardUpload` / `confirmUpload` / `sweepUploads` (in `runMaintenance`); `server/stored.ts` `inspectUpload` / `downloadUpload` / `readObjectHead` (the first bytes of any stored object, by `Range`: also the meeting import's and the video clips' check). Meeting imports and video clips keep their own older direct path otherwise (the person's session writes, a route confirms) | – (any new file people add above a few MB goes through it: a function never receives the file) |
| Content from outside a request (prompt injection) — also shared (2026-11-29) | yes | `providers/untrusted.ts` (`asData`, `DATA_RULE`), `runMemoryTask({ data })`, workflows `fillForModel`, the conversation given to the workflow copilot (`copilot.ts` `conversationBrief`, 17.3) | handover, suggestions, promotion, tool drafts not yet delimited |
| Content Security Policy (2026-11-29) | yes | `lib/csp.ts` (page policy, nonce; `artifactFramePolicy` for HTML artifacts' frames), `proxy.ts` (per response; leaves the frame route's own policy), root layout (theme script), `render/untrusted-html.ts` (`selfContainedPolicy`: the no-network core of the Motion Design preview, the worker's render and the artifact frame), `render/composition.ts` (preview frame) | – |

## A4. Dependencies

### A4.1 Runtime dependencies (`package.json`; usage counted by import)

| Package | Version | Purpose | Used in |
|---|---|---|---|
| `next`, `react`, `react-dom` | 16.4.5, 19.3.0 | framework | everywhere |
| `ai` | 7.0.143 | Vercel AI SDK core (`streamText`, `embedMany`, `transcribe`, `generateImage`) | 11 files |
| `@ai-sdk/openai`, `@ai-sdk/anthropic`, `@ai-sdk/google` | 4.0.96, 4.0.82, 4.0.99 | provider adapters, embeddings, transcription, images | adapters, embeddings, dictation, images, avatars |
| `@supabase/supabase-js`, `@supabase/ssr` | ^2.118, ^0.12.7 | database, auth, storage, realtime clients | `lib/supabase`, realtime hooks |
| `zod` | ^4.6.7 | validation | 46 files |
| `next-intl` | ^4.14.9 | i18n | ≈200 files |
| `radix-ui`, `class-variance-authority`, `clsx`, `tailwind-merge` | – | UI primitives, variants, class merging | `components/ui`, `lib/utils.ts` |
| `lucide-react` | ^1.59 | icons | 124 files |
| `motion` | ^14.3 | motion/react | 22 files |
| `@number-flow/react` | 0.6.2 | `AnimatedNumber` | `components/motion` |
| `sonner` | ^2.0.8 | toasts | 59 files |
| `glisse` | 0.5.0 | Liquid Glass (Atmosphère) | `components/ui/liquid-glass.tsx` |
| `@fontsource-variable/inter`, `geist` | 5.3.0, ^1.8 | Inter (app, motion preview), Geist Mono | `app/layout.tsx`, vendor copy |
| `react-markdown`, `remark-gfm` | 10.1.0, 4.0.1 | answers' Markdown | `conversations/ui/markdown.tsx` |
| `mermaid` | 11.17.2 | diagrams in answers, loaded on demand (CHAT_PARITY 15.1) | `conversations/ui/blocks/mermaid.ts` |
| `katex`, `remark-math` | 0.18.11, 6.0.0 | formulas in answers, loaded on demand | `conversations/ui/blocks/math-view.tsx` |
| `highlight.js` | 11.12.0 | code highlighting in answers, loaded on demand | `conversations/ui/blocks/highlight.ts` |
| `unified`, `remark-parse` | 11 | Markdown → export blocks | `exports/blocks.ts` |
| `docx`, `pdfkit`, `exceljs` | 9.8.1, 0.20.2, 4.4.0 | Word, PDF, Excel exports; XLSX reading | `exports`, `documents` |
| `unpdf`, `mammoth` | 1.9.0, 1.13.0 | PDF and DOCX text extraction | `documents/server/extract.ts` |
| `fflate` | 0.8.3 | ZIP reading in the browser | `knowledge-import/archive.ts` |
| `compromise`, `libphonenumber-js` | 14.19.0, 1.13.15 | person names (English), phone numbers (Hide) | `hide/detectors` |
| `@xyflow/react` | 12.12.0 | workflow editor canvas | `workflows/ui` |
| `@hyperframes/core`, `@hyperframes/player`, `gsap` | 0.8.134, 3.15.0 | Motion Design runtime (vendored), preview player, animation (licence: open question 13) | `render`, `scripts/copy-vendor.mjs` |
| `server-only` | – | server boundary | 73 files |

Every runtime dependency is used. Dev: TypeScript 5, ESLint 9 + `eslint-config-next`, Tailwind 4 (`@tailwindcss/turbopack`, `tw-animate-css`), Vitest 5, Playwright 1.64, `pg` + `dotenv` (tests). Ranges (`^`) are pinned by `pnpm-lock.yaml` (installs must use `--frozen-lockfile`, as CI does). Worker: `@hyperframes/producer` 0.8.134, `@supabase/supabase-js` 2.118.0, esbuild 0.25.12. The dependency register with licences lives in `docs/DEPENDENCIES_AND_BLOCKERS.md`.

### A4.2 Duplicated and dead code found

| Finding | Evidence | Recommendation |
|---|---|---|
| ~~The "one AI call" pipeline written 4 times~~ — **merged (Mission 08)** | was `chat-service.ts` `runTurn`, `memory/server/ai-tasks.ts`, `workflows/server/runtime.ts`, `confronter/server/run.ts` (`call`) | all four call `providers/server/call-model.ts` (§A3, §A6 R4) |
| Two image generators | `images/server/generate.ts`, `avatars/server/generate.ts` (same AI SDK call, different options) | since Mission 08 both reach the model through the registry (`imageModel`) and call it through `callMedia` (one timeout, error mapping and log line); the options stay per feature |
| Two AES-256-GCM sealing modules (same HKDF + GCM + base64url format, different keys) | `hide/server/crypto.ts`, `integrations/server/crypto.ts` | one `lib/crypto` primitive with per-purpose keys; keep both key variables |
| Three readers of a client's facts with different filters | `clients/server/summary.ts:27` (no `status = 'active'`: superseded facts reach "En bref"), `collaboration/server/handover.ts:76` (same), `memory/server/knowledge.ts`, `memory/server/gateway.ts` `clientBrief` (active, not expired) | one "current facts of a space" query in `memory/server/retrieval.ts` |
| Two logging styles | `lib/log.ts` `logEvent` (7 files) vs raw `console.warn/error(JSON…)` (19 lines: `identity/server/*`, `assistant-writer.ts`, `builtin-sync.ts`…) | migrate to `logEvent` |
| Accent folding re-implemented | `normalize("NFD"/"NFKD")` in 19 files besides `lib/search.ts` `searchKey` and `hide/normalize.ts` | use `searchKey` for new code |
| Two Waylume WebGL scenes, 974 generated lines each (44 lines differ), plus a third ambient renderer | `components/ambient/Waylume{,Night}Background.tsx`, `lib/ambient/renderer.ts` + `shell/ambient-canvas.tsx` | founder's verbatim exports: keep; one engine with two palettes when next touched |
| Unused files and exports | `components/ui/separator.tsx`; `memory/server/consciousness-actions.ts` `setMessageLearningAction` (server action, no caller); `hide/spans.ts` `countByCategory`; `workflows/graph.ts` `variablesIn`; `studio/logic/dates.ts` `inWeek`, `minDate`, `maxDate`, `monthGrid`, `monthOf`, `weekDays`; `studio/ui/primitives.tsx` `SectionTitle`; `lib/motion.ts` `staggerDelay`; `render/types.ts` `ACTIVE_STATUSES`; `render/formats.ts` `MAX_VIDEOS_PER_RUN` | delete when the file is next touched (no behaviour change) |
| Dead schema | 19 legacy `scale_*` tables (projects, objectives, tests, decisions, weekly reviews, weeks, metrics, measurements, observations, simulations, saved views, settings, comments, activity, company links, attachments, dependencies) read by no code, kept on purpose by `20261111000001_studio.sql` | keep until the founder agrees to archive them (irreversible decision) |
| Legitimately separate (not duplicates) | `lib/search.ts` vs `studio/logic/search.ts` (typo tolerance); `providers/ui/provider-logo.tsx` → `conversations/ui/provider-mark.tsx` → `avatars/ui/assistant-avatar.tsx` (layers); `integrations/ui/provider-logo.tsx` (app logos) | do not add a third |

### A4.3 External services and settings

| Service | Used for | Settings (`.env.example`, GitHub, Supabase) |
|---|---|---|
| Supabase (Frankfurt) | Postgres + pgvector, Auth (links, passwords, TOTP; Google hidden), Storage, Realtime | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `DATABASE_URL` (tests); GitHub secrets `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF`, `SUPABASE_DB_PASSWORD` |
| OpenAI | chat (Responses API, `store: false`), embeddings (default), transcription, dictation cleanup, chat images, avatars, web search | `OPENAI_API_KEY`, `EMBEDDINGS_PROVIDER`, `EMBEDDINGS_MODEL`, `DICTATION_MODEL`, `CHAT_IMAGE_MODEL`, `AVATAR_IMAGE_MODEL` |
| Anthropic | Claude chat and web search; Claude Code in `claude-fix.yml` | `ANTHROPIC_API_KEY` (Vercel); GitHub `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN` |
| Google AI | Gemini chat, Google Search grounding, optional embeddings | `GOOGLE_GENERATIVE_AI_API_KEY` |
| Google Workspace, Microsoft 365 (Graph), Slack, Notion, Canva | Plugins (OAuth) | `INTEGRATIONS_ENCRYPTION_KEY`; apps in our console (`integration_provider_apps`) or `*_OAUTH_CLIENT_ID` / `_SECRET` fallbacks |
| Vercel (`fra1`) | hosting, daily cron | every app setting; `CRON_SECRET`; reads `VERCEL_GIT_COMMIT_SHA` / `_REF` for `/api/version` |
| GitHub | CI, launches, live check, Debug, uptime, workflows' clock; API from our console | `GITHUB_RELEASE_TOKEN`, `GITHUB_REPOSITORY`, `RELEASE_SOURCE_BRANCH`, `RELEASE_BRANCH` (Vercel); secrets `RELEASE_TOKEN`, `CRON_SECRET`, `APP_URL`; variable `APP_URL` |
| SMTP (not chosen) | Supabase Auth e-mails (links, invitations) | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_SENDER` |
| Google sign-in (hidden) | Supabase Auth provider | `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED`, `SUPABASE_AUTH_GOOGLE_CLIENT_ID`, `SUPABASE_AUTH_GOOGLE_SECRET` |
| Container host (not chosen) | render worker | `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `RENDER_POLL_MS`, `RENDER_JOB_TIMEOUT_MS`, `FFMPEG_PATH`, `FFPROBE_PATH`, `CAPTION_FONT_FILE`, `RENDER_CHILD_UID` / `GID` / `HOME` |
| App secrets and switches | Hide vault, our team's bootstrap, URLs, tests | `HIDE_ENCRYPTION_KEY`, `PLATFORM_ADMIN_EMAILS`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_DEFAULT_LOCALE`, `IMPORT_TUTORIAL_VIDEO_URL`; tests only `AI_FAKE_PROVIDER`, `DICTATION_FAKE_LATENCY_MS` |

`tests/unit/env-example.test.ts` checks that every setting the code reads is documented. What is missing or unpaid: `docs/DEPENDENCIES_AND_BLOCKERS.md`.

## A5. Environments

| Environment | App | Database | Code | AI | Verified from |
|---|---|---|---|---|---|
| Local | `pnpm dev`, or `pnpm build` + `AI_FAKE_PROVIDER=true CRON_SECRET=… pnpm start` | Supabase CLI 2.121.0 in Docker (`pnpm db:start`), Mailpit inbox, `pnpm db:reset` applies the 43 migrations + DEMO seed | any branch | simulated (`AI_FAKE_PROVIDER`) or real keys in `.env.local` | `package.json`, `docs/HANDOFF.md` |
| CI | GitHub runner | local stack inside the runner (job `database`) | every push except `production` | simulated | `ci.yml` |
| Preview | Vercel preview of `preview/audit-securite-perf-visuel` | **the production Supabase project** (features needing a missing migration say "Bientôt disponible") | V1.1 | Vercel's settings for previews — unknown from the repository | `docs/DEPLOY.md` part 6 |
| Production | Vercel `fra1` (free Hobby plan per `DEPLOY.md`; only a daily cron) | Supabase Frankfurt, free plan (no backups); migrations up to `20261118000001_operations` applied (from the preview, 2026-11-20); `20261128000001_integration_provider_apps` not applied | branch `claude/amazing-davinci-5th459` at `ed74360` (2026-11-11, pre-V1.1, 33 migrations); no `production` branch yet (no launch done) | OpenAI key without credit; Anthropic and Google keys absent | `git`, `docs/HANDOFF.md`, `docs/DEPENDENCIES_AND_BLOCKERS.md` |
| Render worker | not hosted | – | – | – | `docs/DEPLOY.md` |

Unknown from the repository: the Vercel settings per environment (which keys previews get), custom domain, whether Realtime is enabled on the hosted project, SMTP. `main` is the default branch and stale (Step 1), so scheduled workflows do not run (§A1.7). The repository is public (`docs/DEPENDENCIES_AND_BLOCKERS.md` #10).

## A6. Architecture review

### A6.1 Strengths to preserve

| Strength | Where | Why it matters |
|---|---|---|
| Authorisation in the database, two barriers | RLS on all 85 tables, `private.*` helpers, checked RPCs, user-JWT client by default, service role in 15 allowlisted files | tenant isolation holds even for direct API calls with the public key; tested in CI |
| The platform owns the context; providers are stateless readers | one context builder and system prompt (`context.ts`, `system-prompt.ts`), adapters with fixed base URLs, `store: false`, error logging off | "Continue with Claude", Auto and Confronter are cheap; a new provider = one adapter + catalogue rows |
| Permission filtering before retrieval, in one gateway | `memory/server/gateway.ts` (scope, group intersection, provider policy, trace) | CLAUDE.md §4.2's hard rule has one home for chat |
| Hide as a server pipeline | `hide/server/turn.ts`, `hide/mask.ts` (`neutralizePlaceholders`, `StreamRestorer`, restore only placeholders shown) | closed the leak classes found in the security reviews (#2, #17) |
| Answers and usage cannot be forged | `assistant-writer.ts`, `usage/server/record.ts`, column grants | billing and Source Proof integrity |
| Work survives the browser; learning never delays the answer | `after()` in `api/chat/route.ts`, Stop flag, `afterwards` | fluidity and no lost answers |
| Workflow safety | record-before-act, idempotency keys, no retry of actions, versions frozen at Play (`engine.ts`) | no e-mail sent twice |
| One door for external actions | `integrations/server/access.ts` `runCapability`, sealed tokens, one-time bound OAuth states | every app call is checked and logged in one place |
| Pure logic apart from I/O | `router.ts`, `hide/mask.ts`, `memory/learning.ts`, `workflows/graph.ts`, `studio/logic/*` | 441 fast unit tests |
| Observability without content | `lib/log.ts` key filter, metadata-only audit | logs cannot leak prompts |

### A6.2 Risks and weaknesses (ranked)

| # | Severity · area | Finding | Evidence | Incremental improvement |
|---|---|---|---|---|
| R1 | **High** · security (Consciousness) · **done (Mission 06 part 1)** | The per-memory provider policy (`blocked_providers`, "keep this memory away from provider X") is enforced only in the chat gateway and partly in learning. Client "En bref", client handover, promotion and the workflow memory search send memory content to whatever model they resolve | enforced: `gateway.ts:73`, `learning.ts:106`; not checked: `clients/server/summary.ts:27→74`, `collaboration/server/handover.ts:76→122`, `memory/server/actions.ts:241`, `workflows/server/runtime.ts:109-141` (→ `runAI`) | give `runMemoryTask` / `runAI` the spaces whose content they send and let them choose a model whose provider no space blocks (or refuse); filter `status = 'active'` there too; add the cases to `tests/integration/consciousness.test.ts` |
| R2 | **High** · correctness, scalability · **done (Mission 07 part 1)** | Every turn reads the whole conversation with every attachment's extracted text, without a range; the API caps responses at 1,000 rows (oldest first), so beyond 1,000 messages the model loses the **most recent** history and Regenerate cannot find the last answer | `chat-service.ts:145-152`, `supabase/config.toml:18`; same read in `title-actions.ts:27-32` | done: one window reader (`conversations/history-window.ts` `readNewestFirst`: newest first in one request, ≤ 500 messages, trimmed to ≈ 240,000 characters, a person's message always included) used by the chat turn, Confronter's estimate, tool drafts, handovers and memory suggestions (`server/transcript.ts`); older messages counted (`omittedBefore`, RPC `conversation_older_messages`: access checked once) and announced to the model; Hide's "already protected" check looks past the window. Page: newest 100 messages (Mission 28 pass 2; it was 1,000), older ones loaded page by page on request, sources and learning read by pages. Lists past 1,000 rows on hot paths read by pages (`lib/supabase/pages.ts` `readPages`: Hide's lists, `my_memory_spaces`, conversation files) or bounded (a memory page: 500 newest + true count). Test: `tests/integration/data-lifecycle.test.ts` (1,500 messages). Left: `title-actions.ts` (Mission 06 file), summary of older messages (Mission 10), `.in()` filters with 1,000+ ids (`retrieval.ts` probes, `fork.ts`), `conversation_shared_spaces` past 1,000 memories |
| R3 | **High** · reliability, scalability · **partly done (Mission 07 part 1)** | No durable runner for deferred work. The workflows' clock depends on GitHub's cron (which runs only from `main`, without the file) or Vercel's daily cron; a tick runs ≤ 10 runs one after another (≤ 50 due workflows). Document ingestion in `after()` has no recovery (stays "processing" if the function dies). Learning retries only on the same person's next turn. Retention is lazy (import proposals purged only when their owner opens the page; workflow runs never) | `workflows-tick.yml`, `vercel.json`, `engine.ts:503, 519-531`; `api/memory/[spaceId]/documents/route.ts:57`; `learning.ts:217-235`; `knowledge-import/server/queries.ts:41-42` | generalise `render_claim_job`'s `FOR UPDATE SKIP LOCKED` pattern into one job table drained by the existing `/api/cron/workflows`; add stale-document, learning-retry and retention sweeps to `tick()`; a minute clock (Vercel Pro cron or `pg_cron` + `pg_net`); *done 2026-11-29:* stale-document recovery (lease + claim, clock and page fallback), interrupted answers stored as stopped, retention sweeps already decided (import proposals 30 days, OAuth states 10 minutes) in bounded batches on the existing clock (`lifecycle/server/maintenance.ts`, migrations `20261129200001`/`…0002`). *Mission 21 (2026-11-29):* the clock's call runs due runs in concurrent batches (≤ 50, 5 at a time, within its own deadline; was ≤ 10 one after another) and records how late they were (`lag_ms`, `lag_avg_ms`); what a 1-minute clock needs is in docs/DEPENDENCIES_AND_BLOCKERS.md. Left: the minute clock (founder's hosting choice), learning retries in the background (they need the person's session), one shared job table |
| R4 | Medium-high · coupling, cost · **done (Mission 08, 2026-11-29)** | The AI-call pipeline is copied 4 times; transcription, chat images and avatars call the AI SDK outside the registry (embeddings have their own path in `providers/server/embeddings.ts`); timeouts differ (none in `runMemoryTask` and `runAI`; the engine's `withTimeout` only races, the stream keeps running and spending) | §A4.2; `ai-tasks.ts:41`, `runtime.ts:76`, `engine.ts:335` | done: one engine, `providers/server/call-model.ts` (`gateModelCall` + `callModel` + `callMedia`, §A3); the 4 copies (chat `runTurn`, `runMemoryTask`, workflow `runAI`, Confronter's `call`) call it; transcription, chat images and avatars reach their models through the registry and are called through `callMedia`. Timeouts now abort the request (the signal reaches the SDK): chat and Confronter 270 s, tasks 120 s (titles, dictation cleanup 30 s), workflow AI steps 55 s (under the step's 60 s, so `withTimeout` no longer fires for them), dictation 90 s, images 180 s, avatars 120 s. Behaviour otherwise identical (same models, usage rows, errors) — proved by the existing integration tests plus `tests/unit/engine.test.ts` and `tests/integration/engine.test.ts`. Changes on purpose: a timeout is a retryable `unavailable` error recorded as `timeout` in usage; the chat's usage row is written at the end of the stream (before Source Proof is saved, so a failure there can no longer leave an answer uncharged); a dictation or avatar failure records the mapped provider code instead of the SDK's error name. Left: embeddings keep their own path (`embeddings.ts`, `indexer.ts`) |
| R5 | Medium · multi-tenancy · **done (Mission 06 part 2, 2026-11-29: run data door bound to one company and actor, content through SQL functions that take the actor, no cast left; docs/WORKFLOWS.md "Rights of a run")** | Workflows run entirely with the service role; rights are re-implemented in TS + two RPCs; service-role clients are cast into code written for RLS-bound clients | `engine.ts`, `runtime.ts:62` (`getCompanyModels(…, admin as unknown as UserClient)`), `runtime.ts:163` (`indexEntry(admin as unknown as UserClient, …)`) | route actor reads through `SECURITY DEFINER` functions taking `p_user` (like `workflow_member_spaces`), forbid the cast by lint, add a second-company test per node type |
| R6 | Medium · fluidity · **partly done (Mission 08, 2026-11-29)** | Before the first token of a client-linked answer: up to 2.5 s waiting for another conversation's learning, and ≈25–35 sequential database round trips (`my_memory_spaces` up to 3×, own recent messages n+1). No time-to-first-token metric exists (`latency_ms` is the total) | `gateway.ts:30, 117-126, 219-250`; `chat-service.ts:475, 480` + `gateway.ts:70` | measure first (phase timings via `logEvent`, TTFT in `usage_events`), `cache()` on `myMemorySpaces`, wait only when the person's own earlier message is still being learned *Measured 2026-11-29 (Mission 07):* every read of `messages` evaluates the policy functions `can_access_conversation` and `visible_from_seq` for **every row of the conversation** (bitmap scan, then sort; ≈ 0.1 ms per row locally: ≈ 110 ms for 740 messages, even with `limit 200`), so the page and each turn pay it once per query on the table; a policy shape that checks access once per query (e.g. `conversation_id in (select …)`), or reads through checked RPCs, is the lever (Mission 28) *Done 2026-11-29 (Mission 08):* measured first — every chat turn records its stage timings and the time to first character (`usage_events.stages`, `first_token_ms`, `chat.turn` log line, Opérations panel); then independent reads run side by side (conversation, participants, history window, model rules, AI switches, attachments, company/client facts, Hide lists and Who Can Help, the readable memories read once instead of up to 3×, history ∥ memory ∥ personal notes, own recent messages' jobs, the embedding's usage row written while the search runs), and the 2.5 s wait for another conversation's learning happens only when the question needs the memory (not for "merci"). Time to first token, server side, alternated builds on the same machine (medians, 10–15 answers each): new chat 218 → 165 ms, 30 messages 228 → 183 ms, 600 messages 342 → 247 ms; in the browser 252 → 195, 282 → 234, 410 → 308 ms. Stage medians now: `scope` 33–50 ms (116 ms with 600 messages), `model` ≈ 10, `context` 100–110, then ≈ 15 ms to the first character (simulated provider). Left: the `messages` RLS cost per row (the window read makes most of a 600-message turn's `scope` stage: Mission 28), `match_memory` (≈ 45–60 ms locally, Missions 13/28), prompt caching (R7, done in Mission 10). *Mission 10 (2026-11-29):* the turn adds one read, side by side in the `scope` stage (the conversation's summary, by our server), and the router reads model health from memory (never awaited); time to first token unchanged (alternated runs, docs/PERFORMANCE_BASELINE.md §3.8) |
| R7 | Medium · cost · **done (Mission 10, 2026-11-29)** | No prompt caching: no Anthropic cache breakpoints; per-turn passages and colleagues are in the system prompt, which changes every turn and breaks providers' prefix caches for the whole history | `system-prompt.ts:136-161`; no `cacheControl` in `providers/` | done: the system prompt holds only what stays the same (`buildSystemPrompt`); this turn's passages, recent words, colleagues, "left out" note and, in a group, who asks come with the person's new message after the history (`buildTurnContext`, `context.ts`); Anthropic marks on the system prompt and the history's last message (`cacheSystem`, `cacheMark` → `cacheControl: ephemeral`), OpenAI and Gemini cache the same prefix by themselves; a summary of what the budget leaves out, folded 40 % into what was given, keeps long conversations' beginning stable between refreshes. Same information to the model (`tests/unit/prompt-cache.test.ts` against the frozen former builder), Source Proof, Hide and group rules unchanged (existing suites + `tests/integration/gateway-routing.test.ts`). Measured with the fixed set (`tests/integration/token-measure.test.ts`, simulated caches): see docs/PERFORMANCE_BASELINE.md §3.8. Left: real cached counts need real keys; cache writes are charged as ordinary input |
| R8 | Medium · reliability · **done (Mission 06 part 1)** | Token refresh without a lock: two simultaneous calls with a rotating refresh token (e.g. Microsoft) → the loser marks the connection "expired". Outbound app and token calls have no timeout | `integrations/server/access.ts:73-78, 101-104`; `executors.ts:22`, `oauth.ts:82` | refresh inside an advisory lock (store RPC) and re-read tokens; `AbortSignal.timeout` on every fetch |
| R9 | Medium · environments, security | Previews run against the production database; V1.1 migrations reached production from a preview branch; a push to the development branch touching `supabase/**` migrates production; no backups; public repository | `docs/DEPLOY.md` part 6, `deploy-database.yml` (on.push), `docs/DEPENDENCIES_AND_BLOCKERS.md` #7, #10 | a separate Supabase project (or branch) for previews; a protected GitHub "production" environment on the database workflow (SECURITY.md risk 24); backups before launch |
| R10 | Medium · coupling, maintainability · **partly done (Mission 08, 2026-11-29)** | `prepareChatTurn` is one ≈560-line function (agents, "@Albert", images, Confronter, Hide, Who Can Help, groups, memory, personal notes); `chat-view.tsx` is 2,061 lines; shared AI-rendering UI lives in `conversations/ui` and is imported by 8 modules; the documented `index.ts` rule never existed | `chat-service.ts:114-630`, `conversations/ui/chat-view.tsx`; §A1.2 | split into named phases inside the same file, behaviour unchanged, under the existing tests; move `markdown`, `chart`, `provider-mark`, `model-picker` to `src/components/ai/` with re-exports *Done 2026-11-29 (Mission 08):* `prepareChatTurn` is now an orchestrator of named stages in the same file — `turnScope`, `turnIntent`, `turnModel`, `turnContext`, `turnTools` — then `runTurn` (execution, usage, verification, memory), each timed; behaviour unchanged under the existing tests. *Done 2026-11-29 (CHAT_PARITY 14.3):* `chat-view.tsx` (2,348 lines) split into the page and four memoised parts, behaviour unchanged (§A1.9). Left: moving the shared AI-rendering UI to `src/components/ai/` (not done in 14.3: the split did not need it, and a move with re-exports would only rename imports) |
| R11 | Low-medium · scalability | One service-role query per second per streaming answer (Stop flag); Realtime uses Postgres Changes with RLS (evaluated per subscriber, Supabase's known scaling limit) | `chat-service.ts:694-700`, `assistant-writer.ts:102`; `collaboration/ui/use-conversation-realtime.ts` | Stop via a Realtime broadcast or a slower check; Broadcast for new-message signals when groups grow |
| R12 | Low · payload | The root `NextIntlClientProvider` gets every message (next-intl v4 passes them all by default): ≈200 KB of JSON in each full page load | `src/app/layout.tsx:101`, `messages/*.json` | pass only the namespaces client components use (measure first: `docs/PERFORMANCE_BASELINE.md`) |
| R13 | Low · data hygiene | Duplicates and dead code | §A4.2 | as listed there, only when the files are touched |

Already documented elsewhere and not repeated here: quota race between simultaneous requests, no per-user rate limit, CSP with inline scripts, prompt injection, memory sent unmasked to the embeddings provider (`docs/SECURITY.md` §4).

---

# Part B — Design reference and implementation notes (Steps 1–13, V1.1)

---

## 1. Overview

A **modular monolith**: one Next.js application (UI + server) on top of one Supabase project (Postgres, Auth, Storage, Realtime), plus one separate **render worker** container for video. No microservices.

```
 Browser ──HTTPS──► Next.js app (EU)  ──► Supabase (EU): Postgres + pgvector, Auth, Storage, Realtime
                       │    │
                       │    └──► AI providers (OpenAI, Anthropic, Google) — only masked / authorised content
                       │
                       └──► render_jobs table ◄── Render worker container (EU): Chromium + FFmpeg + HyperFrames
```

Guiding rules:
- The **platform owns** conversations, memory, permissions and context. Providers are stateless adapters.
- **Two barriers** for every access: server-side authorisation in code, then Row Level Security (RLS) in Postgres.
- The browser never holds a provider key or the Supabase service key.
- Logs and analytics hold **metadata only** (counts, categories, ids), never prompt content or masked values.

### 1.1 Model-independent knowledge (core differentiator)

The company's and clients' knowledge lives **outside every LLM**, in our database. Models are interchangeable readers that receive the same authorised information at each request and keep nothing.

1. **Single source of truth in our database:** company memory, client memories, documents (original file + extracted text), conversations, company tone and instructions, agents and tools.
2. **Stateless providers:** no provider-side memory, threads, assistants, projects, uploaded files or vector stores. Every request is self-contained; `store: false` (or equivalent) wherever the API offers it. Short-lived prompt caching is allowed (performance only, not a knowledge store).
3. **One context builder for all models:** the same retrieval, the same selection of passages, the same system prompt, whichever model answers. Only the wire format differs per adapter. The context budget fits the smallest context window among the company's allowed models, so no model gets more or less knowledge. A test asserts that the context built for a given question is identical across providers.
4. **The search index is derived and rebuildable:** embeddings are computed from the text we keep; the embedding model is stored on each row, so the index can be regenerated with another provider or a local model without losing anything.
5. **Switching or losing a provider loses nothing:** removing an adapter removes a reader, never knowledge.

---

## 2. Repository layout

*Corrected 2026-11-28:* see **§A1.1**. The original plan differed from what was built: the member area is `src/app/(member)/` (not `(app)/`), modules have no `index.ts` and no `schema.ts`, and there is no `supabase/tests/` pgTAP folder (database rules are tested by `tests/integration/*`).

---

## 3. Modules

*Corrected 2026-11-28:* the module table (24 modules, entry points, tables, callers) is **§A1.2**; it replaces the table that was here, which listed 17 modules. Detail per module stays in the implementation notes below (§13–§25) and in the domain documents (`docs/CONSCIOUSNESS.md`, `WORKFLOWS.md`, `INTEGRATIONS.md`, `DICTATION.md`, `APPS.md`).

Rule as practised (the planned "import only through `index.ts`" was never implemented): pure files and `ui/*` may be imported by any module; `server/*` files are `server-only` and imported by server code; data a module owns is written through that module's server files or its SQL functions; the service role only from the files allowlisted in `eslint.config.mjs` (§5).

---

## 4. Data model

Conventions: UUID primary keys, `created_at` / `updated_at` timestamps, soft delete (`deleted_at`) only where useful.
**Every tenant table carries `company_id`** (denormalised even when derivable) so every RLS policy can filter on it directly.
Tables that hold client-specific content also carry **`client_id`** (nullable when the row is not client-specific).

### 4.1 Identity, companies, roles

| Table | Key columns | company_id | client_id |
|---|---|---|---|
| `profiles` | `id` (= auth user id), `full_name`, `avatar_url`, `locale` | – | – |
| `platform_admins` | `user_id` | – | – |
| `plans` | `name`, `monthly_credits`, `video_credits`, `max_seats`, `features` (json), `price_label` (display only, no hardcoded price) | – | – |
| `companies` | `name`, `plan_id`, `status` (active / suspended), `settings` (json: default model, allowed models, Auto mode, Hide defaults) | (is the tenant) | – |
| `company_members` | `user_id`, `role` (owner / admin / member), `admin_scopes` (text[]), `status` (active / deactivated), `job_title`, `team_id`, `expertise` (text[]), `who_can_help_opt_out` | ✓ | – |
| `teams` | `name` (used for "my team" visibility and as department grouping) | ✓ | – |
| `invitations` | `email`, `role`, `token_hash`, `invited_by`, `expires_at`, `accepted_at` | ✓ | – |

Admin delegation: an Admin's powers are the `admin_scopes` granted by the Owner, e.g. `members`, `clients`, `permissions`, `models`, `agents`, `hide`, `usage`, `quotas`, `activity`. The Owner implicitly has all scopes.

### 4.2 Clients and memory

| Table | Key columns | company_id | client_id |
|---|---|---|---|
| `clients` | `name`, `visibility` (open / restricted), `sector`, `archived_at` | ✓ | (is the client) |
| `client_assignments` | `user_id`, `assigned_by` | ✓ | ✓ |
| `memory_spaces` | `kind` (company / client / team / project) — exactly one company space per company, one space per client, per team (`team_id`) and per project (`project_id`), created by triggers | ✓ | ✓ (null for company, team and project spaces) |
| `projects` | `name`, `description`, `client_id` (optional), `created_by`, `archived_at` — V1.1; visible to every member, or for a client's project to those who may open the client | ✓ | ✓ (optional) |
| `permission_categories` | `name`, `description`, `system_key` (everyone / management: automatic groups) | ✓ | – |
| `permission_category_members` | `category_id`, `user_id` | ✓ | – |
| `memory_space_grants` | `space_id`, `category_id`, `can_read`, `can_write` | ✓ | via space |
| `memory_entries` | `space_id`, `title`, `content`, `source_type` (manual / chat / ai_suggestion / promotion), `source_ref` (json), `author_id`, `updated_by`, `embedding vector`, `embedding_model` | ✓ | via space |
| `memory_suggestions` | `space_id` (target), `kind` (new_entry / promotion), `title`, `content`, `source_space_id`, `source_ref`, `status` (pending / approved / rejected), `proposed_by`, `decided_by`, `entry_id` | ✓ | via space |
| `documents` | `space_id`, `filename`, `mime_type`, `size_bytes`, `storage_path`, `status` (processing / ready / failed), `error_code`, `extracted_text`, `text_truncated`, `page_count`, `chunk_count`, `uploaded_by` | ✓ | via space |
| `document_chunks` | `document_id`, `space_id`, `chunk_index`, `content`, `page`, `char_start`, `char_end`, `embedding vector`, `embedding_model` | ✓ | via space |
| `message_sources` | `message_id`, `position` (the n of [Sn]), `source_type` (document_chunk / memory_entry), `space_id`, `document_id` / `chunk_id` / `entry_id`, `title`, `excerpt` (copy), `page`, `char_start`, `char_end`, `source_date` | ✓ | via space |

As built in Step 3: conversation attachments stay in `conversation_attachments` (Step 2); `documents` holds memory documents only. Entries do not use a "document" source type: a document stays a document and is cited as such.

Embeddings: one fixed dimension per deployment (planned **1536**: OpenAI `text-embedding-3-small` natively, Google Gemini embeddings with `output_dimensionality = 1536`). The model used is stored on each row so a re-embedding job can migrate later. HNSW index on `embedding`.

### 4.3 Conversations and collaboration

| Table | Key columns | company_id | client_id |
|---|---|---|---|
| `conversations` | `owner_id`, `title` (first message by default), `model_choice` ('auto' or a model id), `is_group`, `last_seq`, `last_message_at` (*Step 4 adds Hide modes*) | ✓ | ✓ (optional link to a client) |
| `conversation_participants` | `user_id`, `role` (owner / participant), `visible_from_seq`, `added_by`, `joined_at`, `left_at` | ✓ | – |
| `messages` | `seq` (per conversation, set by trigger), `author_type` (user / assistant), `author_id`, `content` (as typed, real values), `model_content` (masked version, Step 4), `provider`, `model_id`, `api_model_id`, `model_label` (snapshot), `routing` (Auto reason as codes), `status` (streaming / complete / error / stopped), `error_code`, `superseded_at` (Regenerate), `stop_requested_at` (Stop button), `context_meta`, token counts. *Planned for Step 5: `mentions`, `context_limited`. `client_id` is read from the conversation, not copied.* | ✓ | – |
| `message_sources` | `message_id`, `source_type` (document_chunk / memory_entry), `source_id`, `excerpt`, `source_date` — Source Proof | ✓ | ✓ |
| `conversation_attachments` | `conversation_id`, `message_id` (null until sent), `uploaded_by`, `filename`, `mime_type`, `size_bytes`, `storage_path`, `kind` (image / document), `extracted_text`, `text_truncated` — *built in Step 2 instead of `message_attachments` → `documents`: chat files are not memory documents; Step 3 can copy one into memory* | ✓ | – |
| ~~`transfers`~~ | *Corrected 2026-11-28: never created.* A transfer is `conversations.forked_from` / `transferred_to` / `transferred_at` / `received_from` (§23) plus `audit_log` entries; a client transfer moves `client_assignments` | – | – |
| `handovers` | `subject_type`, `subject_id`, `content` (editable Markdown), `status` (draft / final), `edited_by` | ✓ | ✓ |

### 4.4 Hide

| Table | Key columns | company_id |
|---|---|---|
| `company_hide_settings` | `default_modes` (automatic / documents / manual), `auto_categories` | ✓ (primary key) |
| `hide_mappings` | `conversation_id`, `category`, `placeholder` (e.g. `[IBAN_1]`), `value_hash` (HMAC, stable reuse), `value_ciphertext` (AES-256-GCM, app-level key) | ✓ |
| `sensitive_terms` | `term`, `category` (client / project / file / term), `created_by` | ✓ |
| `messages` (+ columns) | `masked_content` (what the model received or wrote), `hide_modes`, `hide_counts` (category → count) | ✓ |
| `conversation_attachments` (+ column) | `masked_text` | ✓ |

As built in Step 4: there is no separate `hide_events` table; masking events go to `audit_log` (`hide.masked`, counts per category only).

`hide_mappings` has RLS enabled with **no policy for authenticated users**: only the server (service role, inside the `hide` module) can read it.

### 4.5 Agents, tools, Confronter (as built in Step 6)

| Table | Key columns | company_id |
|---|---|---|
| `agents` | tools made by employees and built-in agents (`company_id` null, `builtin_key`): `kind` (agent / tool), `department`, `name`, `description`, `instructions`, `input_fields` (form), `allowed_models`, `default_model`, `tools` (capabilities, e.g. attachments), `memory_scope`, `output_format`, `visibility` (private / team / company), `team_id`, `publication` (none / pending / approved / rejected), `enabled_roles`, `created_by`, `source_conversation_id`, `decided_by` | ✓ (null for built-ins) |
| `company_agent_settings` | a company's adaptation of a **built-in** agent: `enabled`, `enabled_roles`, `instructions_addition`, `tone`, `default_model`, `memory_scope`; since Mission 23 also `autonomy` (the highest level per role), the only column read for a **team tool** (its row holds nothing else) | ✓ |
| `conversations.agent_id` | a conversation started from a tool or agent ("a run"); `conversations.agent_autonomy` (Mission 23): the level the person chose for it, never above their maximum | ✓ |
| `messages.confrontation` | a confrontation: models, judge, each model's answer and critique, the synthesis, credits | ✓ |

A run is a conversation: its first message is the filled form, so Hide, memory permissions, Source Proof, usage and quotas apply without a separate runner. Built-in agents (Step 7) are rows of `agents` defined in code and kept identical to it by the server (§18). Approval history lives in `audit_log` (`agent.created`, `agent.approved`, `agent.rejected`…).

**Agent engine (Mission 23, 2026-11-30): what was extended, and why.** The master protocol's "Agents 2.0" asked for
goals, tools, permissions, memory, budget, autonomy and approvals. Each already had an owner, so each was extended in
place instead of a parallel agent runtime: the `agents` row and `definitions.ts` (one framework for tools and agents,
CLAUDE.md §4.6) carry the tools and the default level; the one tool registry (Mission 18) gives the tools — an app names
kinds of data, never providers, so Gmail and Outlook count the same; the chat turn already runs an app (`resolveRunAgent`),
Hide, the memory scope, the group intersection and Source Proof, so a run stays a conversation; `planChatPlugins` already
ran a bounded tool loop with confirmation cards, so the level only decides what a write becomes there (no second
approval store, no second inbox: cards appear in the conversation and the home's "Aujourd'hui" as before); the engine
already had `CreditBudget`, so the loop's stop is one more condition in `callModel`. New: one pure file of rules
(`autonomy.ts`), one pure report shape (`run-report.ts`), three columns, five SQL functions and a trigger
(`20261130500001_agent_engine.sql`), and the small UI pieces (run form, administration, the report).

### 4.6 Usage, quotas, pricing, audit, render

| Table | Key columns | company_id |
|---|---|---|
| `ai_models` | catalogue (built in Step 2): `id`, `provider`, `api_model_id`, `label`, `tier`, `context_window`, `max_output_tokens`, `supports_images`, `strengths` (router), USD price **estimates** and credit rates per million input / output / cached tokens, `is_enabled`, `default_allowed`. *Replaces the planned `model_pricing` + `credit_rules`: each usage row stores the credits and estimated cost computed at that moment, so history never changes. Video and Confronter rules come in Steps 6 and 8.* | – |
| `company_ai_settings` | `auto_enabled`, `default_model_id` (null = Auto), `default_user_monthly_credits` | ✓ |
| `company_allowed_models` | `model_id` (rows created from `default_allowed` models when the company is created) | ✓ |
| `usage_events` | `user_id`, `feature` (chat / confronter / agent / embedding / handover / router / render), `conversation_id`, `message_id`, `provider`, `model_id`, `api_model_id`, `auto_routed`, `input_tokens`, `output_tokens`, `cached_input_tokens` (from the provider response), `tokens_estimated`, `credits`, `estimated_cost_usd`, `credit_pool` (standard / video), `status`, `error_code`, `latency_ms`. **No content.** | ✓ |
| `member_quotas` | personal monthly credit limit overriding the company default (*replaces the planned `quotas` table: the company limit is the plan's monthly credits + grants*) | ✓ |
| `credit_grants` | extra credits for one month, granted by the platform admin | ✓ |
| `audit_log` | `actor_id`, `action`, `target_type`, `target_id`, `metadata` (no content), `scope` (company / platform) | ✓ (null for platform events) |
| `plans` (Step 9 columns) | `monthly_price_per_seat`, `price_currency` (EUR / USD): for our margin view only, nothing is billed from them | – |
| `platform_settings` | single row: `usd_to_eur` (exchange rate typed by our team), written only through `platform_set_exchange_rate` (logged) | – |
| `render_jobs` | `kind` (motion / video_edit), `status` (queued / running / succeeded / failed / cancelled), `progress`, `input` (composition or edit plan), `output_paths`, `error`, `attempts`, `locked_by`, `heartbeat_at`, `credits_reserved`, `credits_charged` | ✓ |

### 4.7 Tables added since Step 9

*Added 2026-11-28.* The 85 tables and the module that owns each are listed in **§A1.2** (column detail: the migrations and `src/lib/supabase/database.types.ts`). Since the tables above: `client_summaries`, `client_access_requests`, `personal_memory`, `memory_jobs`, `projects`, `app_favorites`, `render_rates`, `knowledge_imports`, `knowledge_import_items`, the five `integration_*` / `company_integration_settings` tables, the four `workflow*` tables, `platform_admin_invites`, `platform_check_runs`, `platform_fix_requests`, `platform_heartbeats`, and Studio's `scale_*` tables. Mission 26 (2026-11-29): `personal_tasks` (§A1.10).

---

## 5. RLS strategy

1. **RLS is enabled on every table** in `public`. *Corrected 2026-11-28:* the check is the integration test `tests/integration/isolation.test.ts`, run in CI (job `database`) since 2026-11-28.
2. Policies call a small set of `SECURITY DEFINER`, `STABLE` helper functions in the `private` schema (fixed `search_path = ''`). *Corrected 2026-11-28 to the names that exist* (full list §A1.6):
   - `private.is_company_member(company_id)`, `private.member_role(…)`, `private.is_company_owner(…)`, `private.has_admin_scope(company_id, scope)`, `private.is_manager(…)`, `private.manages_member(…)`
   - `private.has_client_access(client_id)` — Owner, or Open client, or assigned on a Restricted client (assignments may expire)
   - `private.can_read_space(space_id)`, `private.can_write_space(space_id)` (through `private.user_space_right`) — see §7
   - `private.can_access_conversation(conversation_id)`, `private.can_post_in_conversation(…)`, `private.can_manage_participants(…)` and `private.visible_from_seq(conversation_id)`
   - `private.is_platform_admin()` — true only in a session that passed two-step sign-in (`aal2`)
3. Typical policies:
   - Company metadata (`companies`, `company_members`, `teams`): members read, Owner / scoped Admin write.
   - `clients`: read if `has_client_access`, write if Owner / Admin with `clients` scope.
   - `memory_entries`, `document_chunks`, `documents` (memory scope): read if `can_read_space`, write if `can_write_space`; conversation attachments: participants only.
   - `messages`: participant **and** `seq >= visible_from_seq` for that participant.
   - `hide_mappings`: no policy → invisible to every user role.
   - `usage_events`, `audit_log`: company admins with the right scope; members see their own usage.
4. **Platform admin isolation:** platform admins are not members of any company, and **no content-table policy mentions `is_platform_admin()`**. The platform console reads only plan, company, seat, usage-aggregate and audit data, through dedicated views / `SECURITY DEFINER` functions that return non-content columns only. Integration tests (*corrected 2026-11-28: not pgTAP*) assert that a platform admin reads zero rows from every content table (`clients`, `conversations`, `messages`, `documents`, `document_chunks`, `memory_entries`, `memory_suggestions`, `handovers`, `agent_runs`, `confronter_runs`, `tools` content).
   Honest limit: anyone with direct database credentials (service role, our infrastructure) can technically read data. The guarantee is enforced in application code and policies, not cryptographically. This will be stated in `docs/SECURITY.md`.
5. **Service role** (bypasses RLS) is used only in a few audited server modules: Hide vault, usage logging (`usage/server/record.ts`, built), AI answers (`conversations/server/assistant-writer.ts`, built), audit writes, invitation emails, platform aggregates, the render worker, personal avatars (`avatars/server/store.ts`, Step 11), the files of a forked conversation (`collaboration/server/fork.ts`, Step 12) the document files of a client the Owner deleted for good (`clients/server/purge-files.ts`, Step 12) and the model catalogue with our dollar prices (`providers/server/catalog-store.ts`, security audit of 2026-11-11: customers may read every column of `ai_models` except the three `*_usd_per_mtok` prices; the server reads the full rows for the model picker, credit charging of embeddings and our console's Models page). It is wrapped in one helper marked `server-only`; a lint rule forbids importing it elsewhere. *Updated 2026-11-28:* the allowlist in `eslint.config.mjs` now holds 15 files: besides those above, `identity/server/after-sign-in.ts`, `organizations/server/invitation-email.ts`, `hide/server/store.ts`, `agents/server/builtin-sync.ts`, `integrations/server/store.ts` (OAuth states, sealed tokens, provider apps), `workflows/server/{engine,runtime,control}.ts` (sessionless runs, §A6 R5) and `platform/server/operations.ts` (health, heartbeats). *Updated 2026-11-29 (Mission 07):* `lifecycle/server/maintenance.ts` (documents whose reading was interrupted, retention sweeps; called by the clock, reads no content for anyone). *Updated 2026-11-29 (Mission 07 part 2):* `lifecycle/server/erasure.ts` — the final deletion batches only: files the database queued with the rows that led to them, the auth account that `erase_my_account` just emptied with the person's own session, a company whose Owner scheduled its deletion and whose grace period is over (`company_purge_step` refuses any other); reads no content (exports are built with the person's session, `lifecycle/server/exports.ts`). *Updated 2026-11-29 (Mission 24):* `meetings/server/job-data.ts` (Cendr Meeting's background work: bound to one meeting, its company and its creator; transcription parts, transcript, report, files; decides no rights — `private.can_read_meeting` does). *Updated 2026-12-01 (direct uploads):* `uploads/server/tickets.ts` — the upload tickets (a table people cannot reach), the removal of a refused object at its own ticket's path, and the clock's sweep of objects never registered; decides no rights (the routes check them with the person's session, and the signed upload URL is made with that session too); reads no file. Since 2026-12-23 also `conversations/server/transcript.ts`: which providers may not receive a transcript whose answers used a memory (provider rules only, no content read).
6. Server code uses the **user's JWT** client by default, so RLS applies even to server reads.

---

## 6. Provider interface

*Corrected 2026-11-28* to the interface in `src/modules/providers/types.ts` (there is no `complete()`: one-shot tasks stream and collect, `memory/server/ai-tasks.ts`; embeddings are functions in `providers/server/embeddings.ts`, not an interface):

```ts
type ProviderId = 'openai' | 'anthropic' | 'google'

interface ChatProvider {
  id: ProviderId
  isConfigured(): boolean                       // key present?
  stream(req: ChatRequest, signal: AbortSignal): AsyncIterable<ChatEvent>   // never throws
}

type ChatRequest = {
  apiModelId: string                             // ai_models.api_model_id
  system: string                                 // the stable part only (Mission 10)
  cacheSystem?: boolean                          // stable from turn to turn: cache mark where a provider needs one
  messages: { role: 'user' | 'assistant'; content: ({ type: 'text'; text: string } | { type: 'image'; data: Uint8Array; mediaType: string })[]; cacheMark?: boolean }[]
  maxOutputTokens: number
  webSearch?: boolean                            // the provider's own web search tool
}

type ChatEvent =
  | { type: 'text'; delta: string }
  | { type: 'usage'; usage: { inputTokens: number; outputTokens: number; cachedInputTokens: number; cacheWriteInputTokens?: number } }  // real provider counts
  | { type: 'done'; finishReason: string }
  | { type: 'web_search' }                       // counted in credits
  | { type: 'web_source'; url: string; title: string | null }
  | { type: 'error'; error: ProviderError }

type ProviderError = {
  code: 'missing_key' | 'auth_failed' | 'rate_limited' | 'provider_quota' | 'unavailable' | 'model_not_found'
      | 'context_too_long' | 'content_filtered' | 'invalid_request' | 'unknown'
      | 'budget_exceeded'                       // ours: an app's credit budget (Mission 10)
  retryable: boolean
  status?: number        // HTTP status only: provider error bodies can contain the prompt and are never kept
}
```

Outside this interface (to bring under it, §A6 R4): transcription (`dictation/server/transcribe.ts`), chat images (`images/server/generate.ts`) and avatars (`avatars/server/generate.ts`) call `@ai-sdk/openai` directly.

- Adapters wrap the **Vercel AI SDK** (`@ai-sdk/openai`, `@ai-sdk/anthropic`, `@ai-sdk/google`). Adding a provider = one adapter file + catalogue rows.
- The **conversation is rebuilt by the platform on every request** (system prompt + authorised history + retrieved context + masked user message). This is what makes "Continue with Claude" trivial: the new model receives the same platform-built context.
- **Smart Router (rule-based; tiers since Mission 10):** classifies the request (short question, writing, analysis / reasoning, long document, code, image input), aims at a tier (light → medium → advanced, one up for complex or multi-part requests, long conversations and retries) and chooses among the company's allowed models by tier, strength, cost, then observed speed when speed decides; models reported down are skipped (Mission 09). It returns `{ model, task, basis, tier }`; the reason is shown in one line under the answer and is true of the model picked.
- **Failover (Mission 09):** an outage before the first character (provider down, overloaded, out of credit, key refused, model gone) or an open circuit → another allowed model answers (Auto always; an explicit choice only when the company allows it), with a one-line note under the answer.
- **AI Clarification** is a section of the platform system prompt: ask one short question only when indispensable information is missing.
- Every call writes a `usage_events` row from the provider's real token counts. Quotas are checked **before** the call (hard stop at 100 %, warning at 80 %).

---

## 7. Memory and permission model

**Spaces.** One company memory space per company, one client memory space per client.

**Who can read / write a space** (`can_read_space`, `can_write_space`):

| | Read | Write |
|---|---|---|
| Owner | always | always |
| Company space | members of a permission category granted `can_read` (default: "All employees") | categories granted `can_write` (default: "Management" = Owner + Admins) |
| Client space | requires client access (Open → every member; Restricted → assigned members), **and**, if the space has read grants, membership of one of those categories | requires client access **and** a category granted `can_write` (default: everyone with client access) |

Permission categories are plain named groups, so new rules (e.g. "Finance can read every client's financial notes") are new grants, not new code.

**Entries are deliberate:** created from a chat ("Save to memory"), from an uploaded document, or from an AI suggestion the user approves. Each entry keeps source, author and date; editable and deletable by writers.

**Promotion:** the AI may propose turning a client-memory learning into a company-memory entry. The proposal is stored in `memory_suggestions`, rewritten to remove client-identifying data, and only a user who can write the company space approves it.

**Retrieval (hard rule):**
1. Server computes the **allowed space ids** for the request (single user: their readable spaces; group: intersection, §9).
2. Vector + keyword search runs **with those ids as a mandatory filter**, through the user's JWT (RLS = second barrier).
3. Only the filtered chunks / entries reach the prompt. Each one used becomes a `message_sources` row → **Source Proof** (document or entry, exact passage, date, link that opens the passage).
4. If no source supports a claim about an internal rule, the system prompt instructs the model to say it does not know.

---

## 8. Hide pipeline

Runs **entirely on our server**. No unmasked text is ever sent to an external AI for detection.

```
typed message / attachments / retrieved excerpts
        │
        ▼
 1. Detectors (server)
    • patterns + checksums: IBAN (mod-97), card numbers (Luhn), emails, phone numbers (libphonenumber),
      amounts (FR and EN formats), optionally SIREN/SIRET (Luhn)
    • company lists: client names, employee names, custom sensitive terms (accent- and case-insensitive)
    • person names: compromise (English) + French rules (titles, ~600 first names, surnames) + employees' names
      (corrected 2026-11-28: no ONNX NER model was added, §15)
        │
        ▼
 2. Merge overlapping spans, apply the active modes (Automatic / Documents / Manual choices)
        │
        ▼
 3. Pseudonymise: value → stable placeholder per conversation ([CLIENT_1], [IBAN_1], [PERSON_2]…)
    mapping stored in hide_mappings (encrypted value + HMAC for reuse), server-only
        │
        ▼
 4. Provider receives masked text only (+ instruction to keep placeholders verbatim)
        │
        ▼
 5. Answer streamed back: placeholders restored on the fly for users allowed to see the conversation;
    stored message keeps placeholders; history re-sent to models in masked form
        │
        ▼
 6. audit_log "hide.masked": counts per category only (corrected 2026-11-28: there is no hide_events table)
```

- **Manual mode:** the input calls `POST /api/hide/detect` (our server) to get spans; the UI underlines them in red; the user clicks to blur / unblur and can select any passage to blur. The final choice is sent with the message.
- **Documents mode:** attachments are scanned at upload; excerpts are masked before inclusion in any prompt.
- Applies to every AI path: chat, Confronter, agents, tools, handovers, memory suggestions.
- Recall is imperfect; the UI never claims 100 % detection.

---

## 9. Group conversations

- **Add** button → invite company members (any participant can; for a conversation about a client, only people with access to it). Each participant row has `visible_from_seq` (default: the next message after joining). The inviter picks "from now", "the whole conversation" or a message on the timeline; nobody can share more than they see (`add_conversation_participants`, `share_conversation_history`). History on join covers messages, attachments, cited sources, stored files and search (RLS).
- Realtime: Supabase Realtime **Postgres Changes** on `messages` and `conversation_participants` (RLS applies, so each user only receives what they may see; the browser then reloads those messages through a server action) and a **Presence** channel per conversation (`conversation:<id>`, private, authorised through `realtime.messages` policies) for "who is here" and "is typing". An event can be lost for good (a phone asleep, a dropped connection, the live service restarting): since 2026-12-23 `use-conversation-realtime.ts` **catches up** in a group — when the channel joins, the network is back, the page is shown again and every 45 s, it reads the ids after the last message shown (RLS) and hands them to the same path (`shownOf`, `mergeMessages`). A second subscription adds a conversation to the sidebar when someone adds you.
- The AI answers **only when mentioned** (`@Claude`, `@ChatGPT`, `@Gemini`, `@AI`/`@IA`). Mention parsing is server-side (`collaboration/mentions.ts`); without a mention the message is posted (NDJSON `posted` event) and nothing is sent to a provider.
- **AI context rule:**
  - history = messages with `seq >= max(visible_from_seq of all current participants)`; people's messages are labelled with their (masked) names;
  - memory / documents = **intersection** of the readable spaces of all current participants (`conversation_shared_spaces`, passed to `retrievePassages` as `restrictTo`);
  - if that removed history or memories the person who mentioned the AI could see, the answer carries `context_meta.context_limited` → indicator "Contexte limité à ce que tout le monde ici peut voir";
  - Hide restores only placeholders present in the context the model received.
- **Transfer:** confirmation dialog → `transfer_conversation` (owner changes, recipient sees the whole history, sender's participant row removed, `handovers` + `audit_log` rows). A restricted client is transferred with `transfer_client` (assignment and the sender's own conversations about it move). The Smart Handover is drafted by the AI before the RPC (`collaboration/server/handover.ts`) and is readable and editable by the recipient only. Before sharing history or transferring, `history_unreadable_sources` lists memories cited in the shared messages that a recipient cannot read, and the dialog warns.
- **Who Can Help:** candidates come only from declared `expertise` (members who did not opt out, not already in the conversation); never from private conversations. Their names (masked by Hide) and expertise go into the system prompt; when the answer names one, `context_meta.suggested_colleagues` drives an "Inviter …" button. (Authorship of memory entries is not used yet.)

---

## 10. Render worker (as built in Step 8)

- **Queue in Postgres** (`render_jobs`, migration `20261025000001_render.sql`): the app asks for a render with `enqueue_render_job` (the person's session): access to the answer, the agent (Motion Design or Video Editor, still usable), every file named by the job must be an attachment of the same conversation, formats and duration checked, video credits reserved under a lock on the company (one reservation at a time). The worker (service role only) calls `render_claim_job` (stuck jobs re-queued after 3 minutes of silence, failed after 3 attempts; oldest queued job taken with `FOR UPDATE SKIP LOCKED`; file locations resolved in SQL from the job's own conversation), `render_job_progress` (heartbeat; returns false when cancelled), `render_job_succeeded` (outputs must be in the job's own folder; credits charged for the seconds produced, at most the reservation; usage row in the video pool) and `render_job_failed` (retry or stop; credits released).
- **Video credits**: `plans.video_credits` + `credit_grants` with `pool = 'video'`; `private.video_quota_status` = limit, used (usage rows of the video pool), reserved (jobs waiting or running). Rates per second of video in `render_rates`, set by the platform admin (`platform_set_render_rate`).
- **Storage**: `render-media` (video clips, 200 MB, uploaded by the browser with the person's session into the conversation's folder, then checked and registered by `POST /api/conversations/[id]/videos`) and `render-outputs` (MP4s, written by the worker; readable by the people who can see the job; signed links through `GET /api/render-jobs/[id]/video`).
- **Worker** (`/worker`, Node 22, its own `package.json` with HyperFrames pinned to 0.8.134 through npm overrides, bundled with esbuild together with `src/modules/render/{composition,edit-plan,formats}.ts`): `src/index.ts` claims a job, downloads its files, writes `job.json`, starts `src/render-child.ts` in a separate process with a minimal environment (no keys, no database address) and, in the container, as the unprivileged `render` user; reads progress lines; uploads `out/*.mp4`; reports. Logs are JSON lines with ids, codes and timings only. `Dockerfile`: Debian bookworm slim, FFmpeg, Inter font, Chromium headless shell (downloaded by Puppeteer at build time into `/opt/puppeteer`).
- **Motion Design**: the model writes a HyperFrames composition in a ```hyperframes block (rules in `agents/builtins.ts`). `inspectComposition` checks size (one of 1920×1080, 1080×1920, 1080×1080), declared duration (≤ 60 s), timeline registration, and lists the images used (`assets/<name>`). `prepareComposition` removes outside scripts, links, base URLs and refresh tags, then puts first in the page a Content-Security-Policy (preview: nothing from outside at all; worker: only the job folder), the Inter font and GSAP. **Preview**: `@hyperframes/player` with `sandbox-origin="opaque"` (the iframe has no access to the page) and a `srcdoc` with GSAP, the HyperFrames runtime, the font and the images inlined (served by `/api/render/vendor/[name]` and `/api/attachments/[id]`). **Render**: `@hyperframes/producer` (`createRenderJob` + `executeRenderJob`) in the child process; ffprobe measures the result.
- **Video Editor**: the model writes an edit plan in an ```editplan block (zod schema: segments, captions, formats, fit). The worker measures the clips with ffprobe, fits the plan to their real length (`fitPlanToClips`), wraps each caption for the format and writes it to a file, then runs FFmpeg with arguments built by `ffmpegArgs` (argument list, no shell; captions read with `textfile=` and `expansion=none`, so their text never enters the filter graph): trim, scale and crop (or pad), 30 fps, concatenation with sound (silence for clips without sound), captions, H.264 + AAC, faststart.
- **What the model knows of a clip**: `[Video "name": 12.4 s, 1920×1080. Its pictures and sound are not available to you.]` — the duration and size read by the browser (`<video>` metadata, or the MP4/MOV header with `mp4-info.ts` when the browser cannot decode the codec).

---

## 11. Cross-cutting

- **i18n:** `next-intl`, `messages/fr.json` + `messages/en.json`, no hardcoded UI strings (lint check). Locale: user preference → cookie → browser `Accept-Language`. AI answers in the user's language.
- **Design system:** CSS variables for tokens (neutral palette + one accent), typography scale, spacing, radius, motion; shadcn/ui primitives restyled; Motion for subtle animation; polished empty / loading / error states. *Updated 2026-11-28:* tokens in `src/app/appearance.css` (surfaces by level, CLAUDE.md §14) and `globals.css`; motion tokens and components per `docs/MOTION.md`; inventory in §A1.4 and §A3.
- **Errors:** typed domain errors mapped to friendly translated messages; provider errors normalised (§6).
- **Testing:** Vitest (unit: Hide detectors, router, permissions logic), integration tests against local Supabase with several real users' JWTs (*corrected 2026-11-28:* they also cover RLS; there are no pgTAP tests), Playwright for the launch scenario and every area. A clearly-labelled **fake provider** exists for automated tests only; real-key smoke tests run when keys are configured. Where each suite runs: `docs/TEST_STRATEGY.md`.
- **Hosting:** EU regions only (app, database, storage, worker). *Updated 2026-11-28:* Vercel `fra1` and Supabase Frankfurt; the worker is not hosted yet (§A5).

---

## 12. Implementation notes (Step 1)

- **Rendering model.** Next.js 16 ships "Cache Components" switched on in new projects. It is **off** here: nearly every screen is per-user and permission-filtered, so pages render at request time (the previous model). To revisit when Next.js makes it mandatory.
- **`src/proxy.ts`** (Next.js 16's new name for middleware) refreshes the Supabase session (`getClaims`), sends signed-out visitors to `/login` (401 JSON for `/api/*`), and answers a real 404 for a conversation, a client or a memory space the person may not open (the same RLS read as the page; needed because pages stream behind their loading shape, after which the status cannot change). It is **not** the authorisation layer: pages, actions and RLS still check everything.
- **Speed**: no area `loading.tsx` (since Mission 28: a Suspense fallback made React hold every first visit ≥ 300 ms; narrow ones stay on slow routes and above the administration's layout, see §A1 row `src/app/`); both shells keep the page that was there until a link has waited 150 ms, then show the loading shape (`components/shell/navigation-pending.tsx`); each part of the app sends its client components only the messages they use (`src/i18n/client-namespaces.ts`, checked by `tests/unit/client-messages.test.ts`); inside the member app, the home, Conscience and the profile add their own namespaces to the member layout's with `MessagesScope` (`src/i18n/messages-scope.tsx`, in `(member)/memory/layout.tsx`, `(member)/profile/layout.tsx` and the home page), so the other member pages do not carry them — only namespaces the chat does not use are split off, because a part's messages travel again with each visit to it from another part (PERFORMANCE_BASELINE §7.25); pages load their data in parallel; `getConversation` and `getClientById` are cached per request; `experimental.staleTimes.dynamic = 30` keeps pages seen in the last 30 s in the browser.
- **Authorisation layers.** (1) `src/lib/auth/guards.ts` in every page and server action (`requireMember`, `requireCompanyAdmin`, `requireScope`, `requirePlatformAdmin`); (2) `SECURITY DEFINER` RPCs that re-check roles (`create_company`, `create_invitation`, `accept_invitation`, `admin_update_member`, `update_my_member_card`, `platform_*`); (3) RLS on every table. Direct writes to members, invitations, companies' platform fields and the audit log are revoked from API roles, and so is `TRUNCATE`.
- **Database errors** are raised as stable codes (`private.fail('seat_limit_reached')`) and translated in `messages/*.json` → `errors`. Unknown database messages are never shown to users.
- **Sign-in emails** link to `/auth/confirm?token_hash=…` (works even when the link is opened in another browser). Templates are bilingual: `supabase/templates/`.
- **Invitations**: only a SHA-256 hash of the token is stored. The email is sent by Supabase Auth (an "invite" email for new addresses, a sign-in link for existing accounts), and the inviter can copy the link if sending fails. Acceptance requires the signed-in email to match the invitation. Seat limits are enforced at invitation time.
- **Activity log**: written by database triggers (clients, assignments, plans) and by the RPCs, so a change is logged whatever path made it. Only ids and settings are stored; names are resolved at display time from what the viewer may already see.
- **Service-role client** (`src/lib/supabase/admin.ts`): a lint rule restricts its import to the audited files (sign-in bootstrap of platform admins, invitation emails).
- **i18n**: `next-intl` without locale in the URL; `react/jsx-no-literals` blocks hardcoded text in JSX; a unit test checks that `fr.json` and `en.json` have identical keys.
- **UI kit**: shadcn/ui-style components written by hand on `radix-ui` (the shadcn registry is unreachable from the development container).

---

## 13. Implementation notes (Step 2)

- **Module map.** `providers` (types, catalogue, router, error mapping, AI SDK adapters, registry, company model settings), `conversations` (system prompt, context builder, chat service, queries, actions, UI), `usage` (credits, quotas, usage recording, dashboards), `documents/file-types` + `documents/server/extract` (attachment text extraction, reused in Step 3).
- **Chat request flow** (`POST /api/chat` → `prepareChatTurn` → `runTurn`): (1) active member; (2) conversation read with the user's JWT (RLS = participant + client access); (3) model resolved (`resolveModel`: allowed + enabled + key present; Auto → `routeRequest`); (4) quota checked with `my_quota_status` (blocked → 402 + activity log entry); (5) user message inserted with the user's JWT; (6) history + attachments loaded, system prompt and context built **once, independently of the model**; (7) assistant message created by the server, provider stream forwarded as NDJSON; (8) answer saved, usage row written, quota re-read. Errors before step 5 return JSON and save nothing.
- **Answers survive the browser.** The provider call is not tied to the HTTP request: reloading or closing the tab does not stop it (`after()` keeps the work alive on serverless hosts, `maxDuration = 300`). The Stop button calls `POST /api/chat/stop`, which sets `messages.stop_requested_at`; the running turn checks it every second. A page opened while an answer is still being written refreshes every 3 seconds until it is done; answers stuck in "streaming" for more than 5 minutes are shown as stopped.
- **Who writes what.** Users insert only `messages(conversation_id, content)` and attachments (column grants + RLS). AI answers, `superseded_at`, `stop_requested_at` and usage rows are written by two audited service-role modules: `conversations/server/assistant-writer.ts` and `usage/server/record.ts` (lint allowlist). So a user can neither fake an answer from "Claude" nor fake or erase usage.
- **Context builder** (`conversations/context.ts`): newest message always included (documents shortened if needed), then older messages until the budget is reached; consecutive same-role turns merged; images re-sent only for the last 6 messages; budget = smallest (context window − max output) among the company's allowed models, capped at 60,000 estimated tokens.
- **Smart Router v1** (`providers/router.ts`): deterministic rules on French and English cues → task (quick, writing, analysis, code, long content, image) → preferred tier and strength → score = tier fit + strength − relative cost. Returns codes (`task`, `basis`) stored on the message and translated in the UI.
- **Credits** (`usage/credits.ts`): `(input − cached) × input rate + cached × cached rate + output × output rate`, per million tokens, from the catalogue at request time; same formula in USD for the estimate. Stopped answers without provider counts are estimated from text length (`tokens_estimated = true`).
- **Quotas** (`private.quota_status`): company limit = plan monthly credits + credit grants of the month; personal limit = member override, else company default; month in UTC. Warning ≥ 80 %, stop ≥ 100 % (`usage/quota.ts`).
- **Search** (`search_conversations`, security invoker so RLS applies): GIN index on `to_tsvector('simple', unaccent(content))`, title match, highlights marked with U+0002/U+0003 and rendered as `<mark>` without HTML injection.
- **Attachments**: `POST /api/conversations/[id]/attachments` checks extension, size (10 MB) and magic bytes, extracts text on our server (unpdf, mammoth, exceljs, UTF-8/Windows-1252), stores the file with the user's JWT in the private `chat-attachments` bucket (path `<conversation_id>/<uuid>.<ext>`, Storage RLS = participants). *Since 2026-12-01* the file goes straight to the bucket (`…/attachments/upload-url`, then `…/confirm`: the same checks on the stored object, the text read from storage; `uploads` module), Storage RLS = participants who may post. Downloads go through `GET /api/attachments/[id]` (RLS check, 60-second signed link).
- **Test provider**: `AI_FAKE_PROVIDER=true` replaces every provider with a simulated one whose answers start with "[TEST]" and the UI shows a test-mode notice; `[[fail:<code>@<provider>]]` and `[[slow]]` in a message simulate failures and slow answers. Real providers: `pnpm test:smoke`.
- **AI SDK v7** notes: `instructions` (not `system`), `result.stream` (not `fullStream`), images as `file` parts, usage in `inputTokenDetails` / `outputTokenDetails`. The SDK's default `onError` logs the full error (which can include the prompt): it is replaced by a no-op. Provider base URLs are set explicitly so a `*_BASE_URL` variable on the host can never redirect customer data.

## 14. Implementation notes (Step 3)

- **Module map.** `memory` (chunking, keywords, citations, retrieval, indexer, actions, AI tasks, permissions, UI), `providers/server/embeddings.ts` (embeddings provider, batches of 96, simulated in test mode), `documents/server/extract.ts` (shared with attachments, now returns page offsets).
- **Spaces and rights.** Triggers create the company space with the groups "everyone" (read) and "management" (read + write), and one space per client with "everyone" (read + write). `private.user_space_right(space, user, write)`: the Owner always; otherwise company membership (company space) or client access (client space), **and** membership of a group granted that right. `my_memory_spaces` returns the readable spaces with `can_write` and counts. Admin RPCs (`admin_save_category`, `admin_delete_category`, `admin_set_space_grants`) require the "permissions" scope and are logged.
- **Ingestion.** `POST /api/memory/[spaceId]/documents` checks rights, quota, extension, size and magic bytes, stores the file with the user's JWT, inserts the `documents` row (status processing) and returns; `after()` then reads the text (400,000 characters max), splits it into passages (`chunkText`: about 1,100 characters, 150 overlap, cut at paragraph or sentence ends, exact `char_start` / `char_end` and page), embeds them and inserts the passages with the user's JWT. Without embeddings the document is still ready (`error_code = words_only:<code>`). Entries are embedded when saved or edited (title + content).
- **Retrieval** (`retrievePassages`, called once per message before the model is chosen): readable spaces → `conversationScope` (linked conversation: company + that client; otherwise company + every readable client) → nothing to search means no embeddings call → question embedded → `match_memory` (security invoker): vector search (cosine, similarity ≥ 0.25, only vectors from the current embeddings model) and full-text search (`simple` + unaccent), fused by reciprocal rank (k = 60), at most 6 results → passages truncated to 1,600 characters and numbered [S1]…[Sn] in the system prompt with origin and date.
- **Source Proof.** The model is asked to cite with [Sn]; after the answer, `citedPositions` keeps only the numbers really cited and present, and the service-role writer stores them in `message_sources` (excerpt copied). The UI turns [Sn] into badges; "Sources" cards open a side panel with the exact passage, then `/memory/documents/[id]?from=&to=` with the passage highlighted, or the entry in its memory.
- **AI tasks** (`runMemoryTask`: quota check, model resolution, usage row with feature "memory"): extract entries from a conversation (JSON, at most 5, saved as pending suggestions in the linked client's memory or the company memory) and generalise a client entry (JSON `{general, title, content}`; nothing proposed when `general` is false). Approval goes through `decide_memory_suggestion`, which re-checks write rights and creates the entry with source `ai_suggestion` or `promotion`.
- **Test mode.** With `AI_FAKE_PROVIDER=true`, embeddings are a deterministic hashed bag of words (`fake-embedding`), the simulated chat model cites [S1] when passages are present and answers the memory tasks in JSON.

## 15. Implementation notes (Step 4)

- **Module map** (`src/modules/hide`): `categories.ts` (modes, categories, placeholders), `normalize.ts` (accent- and case-folding with a map back to the original text), `detectors/` (patterns with checksums, phones, company lists, person names), `detect.ts`, `spans.ts` (overlaps: longest, then most specific), `mask.ts` (what to mask for given modes, placeholders, restoring, `StreamRestorer`), `server/` (crypto, the audited service-role `store.ts`, `masker.ts`, `turn.ts`, admin actions), `ui/` (mode control, Manual overlay, "what the AI received"). The browser imports only the pure parts.
- **Detection** runs only on our server: `POST /api/hide/detect` while typing (positions and categories only, for Manual highlights and the count), and again inside `prepareChatTurn` when the message is sent. The browser sends its choices (modes, values blurred or left visible), never a masked text.
- **Person names**: no ML model (the model hub is blocked here and a model would add a heavy runtime). compromise for English names, plus French rules (titles, ~600 first names, capitalised surnames, particles, surnames in capitals) and the employees' names. An ONNX NER model could be added behind the same function later.
- **Turn flow** (`prepareChatTurn`): settings and modes → `createConversationMasker` (loads lists through `store.ts`, decrypts the conversation's mappings) → `maskTurn` (message: Automatic + Manual; files: Documents; person and client names and descriptions in the instructions: Automatic) → one `hide_assign_placeholders` call gives new values their numbers under an advisory lock → user message inserted with the user's JWT, then `masked_content`, `hide_modes`, `hide_counts` and attachments' `masked_text` written by the service role → audit entry with counts → memory search (keywords on the real text, embeddings on the masked text) → `maskPassages` (Documents) → history built from `masked_content ?? content` → the answer streams through `StreamRestorer` (placeholders that arrive in pieces are held back), `content` stores the restored answer and `masked_content` what the model wrote.
- **System prompt**: a "Protected values" section asks the model to keep placeholders exactly and never guess the values (checked with the real GPT-6 Luna in `pnpm test:smoke`).
- **Memory tasks**: suggestions read `masked_content` and their output is restored with the conversation's values; promotion masks the client note with an in-memory masker and drops any proposal that still contains a placeholder.
- **Key**: `HIDE_ENCRYPTION_KEY` (≥ 32 characters); HKDF derives one key for AES-256-GCM and one for the HMAC. Without it, a message with protection on is refused (`hide_unavailable`) before anything is saved or sent.
- **Experience v2 (validated with the founder on a clickable mock-up).** One "Masquage auto" switch; red = visible to the AI, green struck = protected; a click switches an item (value-based: every occurrence, message and files). The browser sends `modes` = `["automatic","manual"]` (switch on) or `["manual"]` (off) plus the values protected / left visible; files follow the same `spansToMask` rule as the message; memory passages are masked when `automatic` is on. The attachment upload returns the file's text and detected spans for the preview. The server stores `messages.hide_spans` (positions of protected values in what was typed, service role only) so the sent message shows them struck in green. Without auto-protect, `needsConfirmation` awaits detection of the exact text before sending.

## 16. Implementation notes (Step 5)

- **Module map** (`src/modules/collaboration`): `mentions.ts` (mention parsing, the model for "@Claude", Who Can Help name matching), `handover-sections.ts`, `server/` (`handover.ts` drafts with Hide, `actions.ts`, `queries.ts`), `ui/` (participants bar, Add dialog with the history timeline and warnings, transfer dialog, handover card, mention menu, the two real-time hooks).
- **Migration** `20261023000001_collaboration.sql`: Realtime publication and channel policies; `handovers` (recipient-only RLS, update limited to `sections` and `edited_at`); RPCs for adding, sharing history, leaving, transferring a conversation or a client, the shared memories and the history warning; a trigger refusing to link a group conversation to a client one participant cannot access; history-on-join policies for attachments, sources and stored files.
- **Turn flow additions** (`prepareChatTurn`): participants → mention → if not mentioned in a group, the message is saved and the turn ends; otherwise the model (mentioned provider, else the person's choice), quota, Hide (colleagues' and authors' names masked), shared history and shared memories, then the answer as before. `context_meta` stores `context_limited` and `suggested_colleagues`. Sources are saved before the answer is marked finished, so colleagues reloading it in real time see them.
- **Browser merge rules** (`chat-view.tsx`): the stream's own messages win over real-time reloads; reloaded ids that come back empty are removed (an answer replaced by Regenerate); a group conversation keeps a stable page key so a server refresh never resets what is being typed.

## 17. Implementation notes (Step 6)

- **Confronter** (`src/modules/confronter`): `prompts.ts` (who takes part, who writes the synthesis, the credit estimate, the critique and synthesis prompts, reading the judge's JSON), `server/plan.ts` (models, estimate and credits left, checked again when it runs), `server/run.ts` (the three stages, usage per call as "confronter", Stop between stages), `ui/` (confirmation dialog, result card). It enters through `prepareChatTurn` with `confront: { messageId }`, so the context is built exactly as for a normal answer (history up to the question, Hide, permission-filtered memory, group rules); NDJSON events `confront` (progress) and `confrontation` (result) are added to the chat stream.
- **Tools and agents** (`src/modules/agents`): `definitions.ts` (departments, field types, formats, memory scopes, the form → first message, the launch list), `prompts.ts` ("Turn into a tool"), `server/queries.ts` (library, admin lists, `resolveRunAgent`), `server/actions.ts` (draft, save, approve, roles, delete, start a run), `ui/` (editor, "Turn into a tool" dialog, run form, admin page). SQL: `save_tool`, `decide_tool`, `set_tool_roles`, `delete_tool`, `admin_set_agent_settings`, `admin_set_member_team`; `private.can_see_agent` (RLS) and `private.can_use_agent` (checked by a trigger when a run's conversation is created).
- **A run in `prepareChatTurn`**: the conversation's agent is resolved with the person's session (null → refused); its instructions (plus the company's adaptations) are a prompt fact masked by Hide; models outside its list are replaced by its default; memory scope "none" skips retrieval and "company" narrows it to the company memory (intersected with the group rule); attachments are refused unless allowed.
- **Applis (Step 13)**: `/apps` (`apps-browser.tsx`: Découvrir by department, most used, Vos applis = favourites in `app_favorites`), the picker in the chat (`app-picker.tsx`: "Applis" button or "/" at the start of a message). Launch switches in `platform_settings` (`video_apps_enabled`, `app_review_enabled`), read through `app_availability()`; `queries.ts` marks video apps "soon" and hides the Application Review Assistant while they are off. Apps our team adds for every customer are `agents` rows with `company_id` null and a `platform_` key, written by `platform_save_app` / `platform_delete_app` (Platform → Applis).
- **Starting a run**: an app's page (`/apps/[id]`) calls `startRunAction`, which creates the conversation (linked to the client chosen in the form) and returns the first message; the conversation screen reads it from `sessionStorage` (`useSyncExternalStore`, so nothing differs between server and browser rendering) and sends it when auto-protect is on.
- **Guard**: a unit test checks that "use server" files export only functions (Next.js only refuses other exports at run time).

## 18. Implementation notes (Step 7)

- **Launch agents** (`src/modules/agents/builtins.ts`): the 14 text agents of CLAUDE.md §4.7 (the video agents come with the render worker, Step 8). Each has a form (with "files" fields when it reads documents), instructions written for the model in English (the model answers in the person's language), an output format, a memory scope, capabilities and a notice (`legal`, `hiring`, `draft`). Shared rule blocks: `DRAFT_RULES` (work only from what was given, write [to complete], never send, pay or sign), `LEGAL_RULES` (not legal advice, closing reminder), `CHART_INSTRUCTION`.
- **Sync** (`agents/server/builtin-sync.ts`, audited service-role module in the lint allowlist): `ensureBuiltinAgents()` upserts the rows by `builtin_key` once per server process (before the library, an agent page or the admin list is read). Users have no write grant on `agents`; companies adapt a built-in through `admin_set_agent_settings` only, which is appended after the base instructions ("Company adaptations").
- **Translations**: names, descriptions, field labels and options of built-ins come from `messages/*.json` (`tools.launch.<key>`), through `agents/labels.ts` (`agentText`); the English text in the database is a fallback. The first message of a run is composed on the server with the translated labels, as plain text ("Label : value").
- **Files in a run**: the run form starts the conversation, uploads each file to `/api/conversations/[id]/attachments` (same checks and Hide as the chat), and hands the message and the attachments to the conversation screen through `sessionStorage`.
- **Charts** (`conversations/chart-spec.ts`, `conversations/ui/chart.tsx`): the model writes a fenced block with the language `chart` holding a small JSON description (line or bar, ≤ 3 series, ≤ 24 labels), validated with zod; the Markdown renderer draws it as SVG (2 px lines, rounded bars, recessive grid, legend for several series, crosshair and tooltip, "Voir les données" table). Series colours `--chart-1..3` in `globals.css`, light and dark, checked for colour-blind separation with the dataviz validator. An invalid block stays shown as code.
- **Exports** (`src/modules/exports`): `blocks.ts` turns the answer's Markdown (remark + GFM) into simple blocks (headings, paragraphs, lists, tables, quotes, code; citation marks dropped; a chart becomes its table); `server/render.ts` writes Word (`docx`), PDF (`pdfkit`, standard fonts, listed in `serverExternalPackages`), CSV (BOM, ";" in French, formulas neutralised) and Excel (`exceljs`, numbers as numbers via `cellNumber`, which reads French and English formats). Route `GET /api/messages/[id]/export?format=docx|pdf|xlsx|csv`: the message is read with the person's session, so RLS decides (participants only, from their starting point in a group); AI answers only.
- **Test provider**: when the instructions ask for a Markdown table or a chart, the simulated answer adds a sample table and chart, so exports and charts are tested end to end. `tests/smoke/agents.test.ts` runs each agent with a realistic French and English example against a real model (same system prompt and first message as the app; files given as their extracted text) and saves the answers in `smoke-results/agent-runs/` (not `test-results/`, which Playwright empties).

## 19. Implementation notes (Step 8)

- **Module map** (`src/modules/render`): `formats.ts` (formats, limits, credits rule, video file checks), `composition.ts`, `edit-plan.ts`, `mp4-info.ts`, `vendor.ts`, `types.ts`, `server/actions.ts` (ask for a render, cancel), `server/admin-actions.ts` (rates), `ui/` (render panel, preview, edit plan view, rates form, video upload). Routes: `api/render-jobs` (jobs of an answer + rates + credits left), `api/render-jobs/[id]/video`, `api/conversations/[id]/videos`, `api/render/vendor/[name]`.
- **In the conversation**: the chat page passes the agent's render kind; `MessageItem` shows `RenderPanel` under a finished answer that holds a composition or a plan; the Markdown renderer folds the composition's code and shows the plan as a list. The panel polls every 2 s while a render waits or runs.
- **Run form**: a `videos` field type (Video Editor only; company tools cannot use it) sends clips to `render-media` before the first message; they are attachments of kind `video` (column `bucket`, `media`).
- **Test provider**: writes a small valid composition (format and duration from the form, the attached logo) or an edit plan over the attached clips, so the e2e tests make real videos.
- **Activity log**: `render.requested`, `render.completed`, `render.failed` (metadata only), refusals for lack of video credits as `ai.request_blocked` (`quota_video`), rate changes and video grants on the platform log.

## 20. Implementation notes (Step 9)

- **Database** (`20261027000001_admin_consoles.sql`): `company_usage_summary` v2 (AI credits only in the totals, plus active people, by feature, by day; video credits and renders apart), `platform_usage_overview` (one row per company: plan price, active seats, requests, errors, AI and video credits, estimated cost), `platform_company_usage` (per day, model, feature, video; no person), `platform_provider_health` (per provider over N hours; "service errors" exclude `content_filtered` and `context_too_long`; render queue counts and heartbeat), `platform_log_provider_test`, `platform_set_exchange_rate`. All are SECURITY DEFINER with the caller checked first (`has_admin_scope(…, 'usage')` or `is_platform_admin()`).
- **Company console**: overview "À faire" list computed on the server from the same functions as the pages it links to (`/admin`); usage dashboard reuses the answer chart component (`Chart`) and two small shared pieces (`usage/ui/stat.tsx`, `usage/ui/usage-table.tsx`); months are calendar months in UTC (`usage/period.ts`), like credits. Activity log filters are URL parameters (`category`, `actor`, `period`, `before`) turned into `action like 'prefix%'` filters (`audit/categories.ts`), keyset paging on `created_at`.
- **Platform console**: margins computed in `platform/margin.ts` (pure, unit-tested): revenue = active seats × price per seat; cost converted with our exchange rate, "—" when a conversion is missing rather than a wrong figure. Provider status in `platform/health.ts` (pure, unit-tested): not configured → no traffic → down (only errors in the last hour) → degraded (errors in the last hour or > 5 % over 24 h) → operational; a live test newer than the last real request wins. "Tester maintenant" (`testProviderAction`) streams a 256-token answer from the provider's cheapest enabled model with a fixed prompt and logs only ok / code / latency.

## 21. Implementation notes (Step 10)

- **Launch scenario** as one end-to-end test (`e2e/launch.spec.ts`): five browser contexts (our team, Owner, Olivier, Nathalie, Marc), the 15 steps of CLAUDE.md §10 in order.
- **Placeholders** (Hide): only our masker writes `[CATEGORY_N]`. Anything else that reaches the model — typed messages, file text, memory passages, client facts, tool instructions — goes through `neutralizePlaceholders` first (same length, `[IBAN 1]`), so it can never be restored. In a group, the restorer is built with the placeholders present in the context sent to the model and makes all others inert; the stored model text keeps only those. AI tasks (tool drafts, memory suggestions, handovers) restore only placeholders found in the transcript they sent (`conversationValues(id, shown)`), itself read with the person's rights. Every value already protected in a conversation is replaced in facts and passages too (`protectValues`).
- **Worker**: the parent never trusts the renderer's report: outputs are read from fixed names in the job folder (no links, inside the folder, size cap), measured by the parent (`readMp4Media`), after the folder has been taken back from the render user; the renderer runs in its own process group, killed at the end; a composition or plan longer than what was reserved is refused before rendering.
- **HTTP**: a Content Security Policy in `next.config.ts` (network limited to our site and the Supabase project; inline scripts still allowed), HSTS; images in Markdown answers are not loaded.
- **Auth**: e-mail confirmation required; invitations need a confirmed address (SQL); `afterSignIn` clears any password through `clear_user_password` (service role only; the product signs in by e-mail link only). Links asked for in the same browser carry "pkce_" tokens: `/auth/confirm` hands them to Supabase's verify endpoint, which returns to `/auth/callback` with a code.
- **Database** (`20261028000001_security_review.sql`): handovers and suggestions follow access; pending AI suggestions private to their proposer; client transfer by active members with access only; seat limit trigger; function rights re-closed after blanket grants.

## 22. Implementation notes (Step 11 — art direction and avatars)

- **Theme.** `globals.css` tokens: near-black by default, a light theme behind `<html data-theme="light">` (or `"system"`), chosen per device in the account menu (cookie `theme`, read by the root layout, so there is no flash). Inter with optical sizes (`@fontsource-variable/inter`, self-hosted). Details and rules in `docs/DESIGN.md`. *Corrected 2026-11-28:* the default now follows the computer (CLAUDE.md §13); Clair, Sombre and Atmosphère stay available per device; Clair / Sombre are flat neutral surfaces by level, with their tokens in `src/app/appearance.css` (CLAUDE.md §14); glass belongs to Atmosphère only.
- **Models' marks** (`modules/avatars/ui/assistant-avatar.tsx`, `modules/providers/ui/provider-logo.tsx`): the providers' own logos on a neutral disc (since 2026-11-07, replacing the 3D robots).
- **Chat.** `MessageItem` derives the state of a live answer (thinking before the first words, writing while they stream): the model's mark shows a thin breathing ring meanwhile. No column beside the thread (removed 2026-11-07).
- **Personal avatars.** `POST /api/avatars/generate` (member of an active company): file checks by magic bytes, 6 per person per 24 h, quota check, OpenAI image edit with the fixed prompt (`prompt.ts`, versioned) through the AI SDK, then the result is stored as *pending* by the audited `avatars/server/store.ts`. Server actions keep it (`avatar_url` = `/api/avatars/<user>?v=<file>`), discard it, or go back to initials. `GET /api/avatars/<user>` checks visibility through the `profiles` policy, then streams the file (cacheable: the URL changes with the file). Usage feature `avatar`; credits and estimated cost per creation in `platform_settings` (Platform → Modèles et tarifs).
- **Onboarding (Step 13).** Name and company (or an Owner invitation from our team), avatar, company profile, then straight into the first conversation; inviting the team, the first client and the first document are a checklist on the home page (`/onboarding?step=invite|client|document`, each returning home). Self-serve company creation is closed unless our team opens sign-up (`signup_open()`). The avatar step is skippable; invited colleagues get the same studio on their welcome screen, so the image is made while they fill in the rest.

## 23. Implementation notes (Step 12 — clients, permissions, collaboration, personal memory, dictation)

- **Migrations** `20261101000001_manager_role.sql` … `20261102000001_dictation.sql`.
- **Manager role** (`company_role` value `manager`, always with a team: check `company_members_manager_team`). `private.is_manager`, `private.manages_member(company, user)` (same team, active, never the Owner). Client assignments: client Admins for anyone, Managers for their own team on clients they can open themselves. Managers get no content right: conversations stay participant-only.
- **Clients.** Insert open by any member; restricted by the Owner, the `clients` scope or a Manager; a trigger assigns the creator of a restricted client who would otherwise lose it (the app chooses the id so the insert needs no `RETURNING`). No delete policy: `delete_client(client, name)` (Owner, archived first, name retyped) returns the document paths, removed by the audited `clients/server/purge-files.ts`. Sidebar section `clients/ui/clients-sidebar.tsx`; client space `app/(member)/clients/[id]` with "En bref" (`clients/server/summary.ts`, cached in `client_summaries` per reader with a fingerprint of the material); mention detection `clients/detect.ts` (pure, in the browser).
- **Participant rights.** `conversation_participants.role` ∈ owner / manager (manages participants) / participant / reader. `private.can_post_in_conversation` gates `messages` and attachment inserts; `private.can_manage_participants` gates `add_conversation_participants(…, p_role)`, `share_conversation_history`, `set_participant_role`, `remove_conversation_participant`.
- **Transfer = fork.** `transfer_conversation` creates the sender's copy (`forked_from`, `transferred_to`, `transferred_at`), copies the visible messages and their sources (returns the id map), hands the original to the recipient (`received_from`) and returns `{handover, copy, messages}`; `collaboration/server/fork.ts` (audited) then copies the stored files and re-keys the Hide values for the copy. The UI moves the sender to the copy (`CopyBanner`).
- **Personal memory.** `personal_memory` (own rows only, 50 per person), managed on the profile page; `chat-service.ts` adds it to the system prompt ("About the person you help") only outside groups, masked with Hide.
- **Automatic client memory.** After the `done` event of an answer in a linked conversation, the browser calls `autoClientMemoryAction` (company switch `company_ai_settings.auto_client_memory`, conversation switch `conversations.feed_memory`, write right on the client memory, once per answer via `source_ref.message_id`); entries are `source_type = 'auto'`; `undoAutoMemoryAction` removes them. *Corrected 2026-11-28:* replaced by Cendr Consciousness learning (2026-11-06): `autoClientMemoryAction` no longer exists; the server queues a `memory_jobs` row at the end of the answer (`enqueue_memory_job`, same switches and write right) and runs it in `after()` with the person's session (`memory/server/learning.ts`, §A2.1 step 13, `docs/CONSCIOUSNESS.md` §3); undo and forget are in `memory/server/consciousness-actions.ts`.
- **Dictation.** `POST /api/dictation` (member, company switch `dictation_enabled`, ≤ 12 MB, ≤ 5 min, magic bytes: WebM, Ogg, MP4, WAV, MP3; quota check) → `dictation/server/transcribe.ts` (AI SDK `transcribe`, `DICTATION_MODEL`, default `gpt-4o-transcribe`; fixed text in test mode) → text returned, nothing stored; usage feature `dictation`, credits per minute from `platform_settings` (read by the audited `usage/server/record.ts`). UI `dictation/ui/dictation-button.tsx` (MediaRecorder, timer, cancel, stop).
- **Dictation, Wispr-like (2026-11-10).** The microphone samples the voice level every 60 ms (`dictation/segments.ts`: a part ends at a pause of 450 ms once it is 2.5 s long, at a 150 ms pause after 15 s, always at 22 s; silent parts are not sent) and rotates `MediaRecorder`s on the same stream. Parts are transcribed one after another with `context` = the last 600 characters already transcribed; `transcribe.ts` passes `prompt` = product vocabulary + that context (`dictation/cleanup.ts → transcriptionPrompt`). *Corrected 2026-11-28:* since the founder's report of that day, each part sends **only the audio** (no hint, no previous text; the language is detected, then named once the first words make it clear: `transcribe.ts`); parts are still transcribed one after another (`s.chain` in `dictation/ui/dictation-button.tsx`), and the polished version is used only if it arrives within 3 s; current timings in `docs/DICTATION.md`. The text so far is shown under the field (`onLive`, `LiveDictation`). At the end `POST /api/dictation/clean` (member, company switch, ≤ 12,000 characters) runs `tidyDictation` (hesitations, words said twice except "nous nous", "vous vous"…, capitals) and, with ≥ 4 words and ≤ 8,000 characters, a fast OpenAI model the company allows through `runMemoryTask(feature: "dictation")` with `cleanupSystem`; `acceptCleanup` keeps its version only between 0.45× and 1.3× the length. The client falls back to `tidyDictation` after 25 s. "Voir l'original" swaps the text back (`onReplace`). Known transcription artefacts on silence (subtitle credits) are dropped (`isPhantomTranscript`). Push-to-talk in the chat composer: hold Ctrl + Shift + Space (window listener, `useEffectEvent`); a press shorter than 400 ms leaves the microphone on until the next press; Échap cancels.
- **Company switches** `admin_set_ai_features` ("models" scope), shown on Administration → Modèles.

## 24. Implementation notes (our console: versions, preview, Debug)

- **Version** in `release.json` (`src/lib/version.ts`: `APP_VERSION`, `nextVersion`), written only by the launch workflow (`scripts/release/bump.mjs`, which also updates `CHANGELOG.md`); shown in the account menu (`ShellLabels.version`) and served by the public `/api/version` (version, date, deployed commit and branch).
- **GitHub** from the console: `modules/platform/server/github.ts` (token `GITHUB_RELEASE_TOKEN`, server only): dispatch workflows, list runs, compare branches, releases, Claude Code pull requests (merge = squash into the development branch, or close). Actions in `release-actions.ts`, platform admins only, logged with `platform_log_release_event` / `platform_create_fix_request` (no text in the log).
- **Branches**: development `RELEASE_SOURCE_BRANCH` (our work and accepted Claude Code changes), production `RELEASE_BRANCH` (Vercel's production branch, moved only by launches). `deploy-database.yml` is also a reusable workflow called by `release.yml`; on pushes to the development branch it stands down once a production branch exists.
- **Workflows**: `release.yml` (prepare → database → publish → verify), `verify.yml` (waits for `/api/version`, then `scripts/verify/check.mjs` with Playwright), `claude-fix.yml` (`anthropics/claude-code-action@v1` with limited tools, then type check, lint and unit tests, commit, pull request; a draft when the checks fail).
- **Check data**: `platform_check_runs` (+ bucket `platform-checks`), demo company via `platform_seed_demo_company` (service role only; demo accounts only; `companies.is_demo`). Pages: `/platform/releases`, `/platform/preview`, `/platform/debug`; pure status helpers in `modules/platform/releases.ts`.
- **Migration** `20261102000002_releases_checks.sql`.

## 25. Implementation notes (Studio, 2026-11-11; formerly Scale)

- **Spaces.** Our console (`/platform`, called Workspace) and Studio (`/studio`) show the same `SpaceSwitch` (`modules/studio/ui/spaces.tsx`) under the logo: `AppShell` takes an optional `spaceSwitch` slot (only the console passes it). Each space remembers its last page in `localStorage` (`RememberSpacePath`); arriving in a space plays `animate-space-in`. Old `/scale/*` addresses redirect (`next.config.ts`).
- **Routes.** `app/studio/layout.tsx` (`requirePlatformAdmin`, one snapshot, `StudioProvider` + `StudioShell`), pages `/studio`, `/studio/tasks`, `/studio/roadmap`, `/studio/knowledge`, `/studio/knowledge/c/[id]` (`none`, `archived` are pseudo-categories), `/studio/knowledge/[id]`. API: `/api/studio/image?path=` (short signed link to `scale-files`), `/api/studio/documents/[id]/export?format=md|docx|pdf`.
- **Data** (`supabase/migrations/20261111000001_studio.sql`; tables keep their `scale_` names): `scale_categories` (8 starting ones with a `key`, named in the reader's language until renamed; custom ones with a `name`), `scale_tasks` (statuses `todo | in_progress | done` + legacy `cancelled`, priorities `high | medium | low`, `category_id`, `milestone_id`), `scale_milestones` (no project needed; `status`, `category_id`, `archived_at`), `scale_documents` (`category_id`, `tags`, `is_pinned`, `body_text` kept by a trigger from the blocks), `scale_task_documents`, `scale_milestone_documents`, `scale_document_visits` (each person's own "recently opened"). RPCs `studio_search_documents` (pg_trgm `word_similarity` + `unaccent`, security invoker) and `studio_document_mentions`. The migration carried the old Scale over once (`legacy_project_id`, `legacy_objective_id`, `legacy_ref` keep the trace) and left every old table and column in place.
- **One copy of each record.** `ui/store.tsx` holds the snapshot (`server/queries.ts`); every section reads it; actions update the screen first, then call `server/actions.ts` (zod, `platformAdminOrNull`), and roll back with a "Retry" toast on failure. Done tasks get `completed_at` (this week's count); done milestones get `achieved_date`. Documents: `saveDocument` uses `updated_at` as a version (conflict = nothing written), autosave after 0.8 s, local draft kept in the browser.
- **Pure logic** in `logic/`: `plan.ts` (focus, indicators, progress, filters, order), `timeline.ts` (range, positions, month ticks, line packing), `search.ts` (accent-free, Damerau–Levenshtein typo tolerance, snippets), `inline.ts` (`**bold**`, `*italic*`, `[label](url)`, `[[doc:<id>]]`), `blocks.ts` (blocks incl. toggle, callout, image; Markdown export), `dates.ts`. Unit tests: `tests/unit/studio.test.ts`.
- **UI.** `shell.tsx` (collapsible menu, ⌘K, C, G + letter), `overview.tsx`, `tasks.tsx` (HTML drag and drop between priority groups and board columns), `roadmap.tsx` (pointer drag on cards, HTML drop from "To schedule", Alt + arrows), `knowledge.tsx`, `editor.tsx` + `block-editor.tsx`, `panel.tsx` (`?open=task:<id>` / `milestone:<id>` through the History API), `command.tsx`, `create.tsx`, `pickers.tsx`.
