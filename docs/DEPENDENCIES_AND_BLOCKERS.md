# External dependencies and blockers

Last verified 2026-11-28 (workflow rows 2026-11-29, Mission 21). The one register of what Cendr needs from outside (services, accounts, keys,
decisions), what it unlocks and what the founder has to do. Secrets go only in Vercel, GitHub secrets, Supabase
settings or our console's Plugins page — never in the chat or the repository. Settings are documented in
`.env.example` (checked by `tests/unit/env-example.test.ts`).

## Needed now (blocks testing or launching what is already built)

| # | Service / decision | Unlocks | Status | What the founder does | Settings |
|---|---|---|---|---|---|
| 1 | **OpenAI credit** | real chat answers with ChatGPT models, dictation and **meeting transcription with speakers** (`gpt-4o-transcribe-diarize`, Mission 25; Cendr Meeting keeps recordings and says what is missing until then), images, embeddings (default provider), avatar | key present, **no credit** ("quota exceeded") | add credit on platform.openai.com (billing) | `OPENAI_API_KEY`, `MEETING_TRANSCRIPTION_MODEL` |
| 2 | **Anthropic key** | Claude models for real | absent | create a key on console.anthropic.com, put it in Vercel | `ANTHROPIC_API_KEY` |
| 3 | **Google AI (Gemini) key** | Gemini models for real | absent | create a key on aistudio.google.com, put it in Vercel | `GOOGLE_GENERATIVE_AI_API_KEY` |
| 4 | **Database update of the production base** | Plugins setup (`integration_provider_apps`) and anything added since 2026-11-20 | migration ready, not applied | say "yes" to run the database workflow (additive only) | — |
| 5 | **Settings in Vercel** | workflows' clock (`CRON_SECRET` + GitHub variable `APP_URL`), plugins (`INTEGRATIONS_ENCRYPTION_KEY`, our console generates it), exact site address | missing | paste them in Vercel → Settings → Environment variables | `CRON_SECRET`, `NEXT_PUBLIC_APP_URL`, `INTEGRATIONS_ENCRYPTION_KEY` |
| 6 | **OAuth apps** for Google, Microsoft, Slack, Notion, Canva | Plugins for real: the chat reading apps and proposing writes (Mission 18, built and tested with a simulated provider), workflows, imports | none registered | follow our console → Plugins, provider by provider (what to register per provider: docs/INTEGRATIONS.md "What the founder must register"); Google (restricted scopes: verification and security assessment) and Canva review apps before public use; Microsoft Teams may need each customer's tenant admin consent. Then one real test per provider (Mission 19) | entered in our console (or the env fallbacks) |
| 7 | **Supabase Pro (backups)** | daily backups and point-in-time restore | free plan: no backups | upgrade the project (paid) | — |
| 8 | **E-mail sending (SMTP)** | invitations, support-access requests, alerts to customers; **workflow approval notices** (Mission 21: today in the app only — "À valider" — because our server sends no e-mail of its own; Supabase's SMTP only sends sign-in mails, so a transactional sender must also be wired into our server) | not configured | choose a sender (e.g. Resend, Postmark, Brevo) and give its SMTP settings | `SMTP_*` |
| 9 | **Render worker hosting (EU)** | Motion Design and Video Editor for customers (shown "Bientôt" until then); **Cendr Meeting's video and long-audio imports** (FFmpeg extracts and cuts the audio; such imports wait, and say so, until then; `WORKER_QUEUES` lets one worker serve meetings only) | runs locally only | choose an EU container host (paid) | worker env (`SUPABASE_URL`, `SUPABASE_SECRET_KEY`) |
| 10 | **Repository private** | protects the code (no secret found in history) | public | GitHub → Settings → Change visibility | — |
| 11 | **Launch V1.1** (and refresh `main`) | production gets everything built since 2026-11-13 | production serves pre-V1.1 code | press "Lancer" in our console once 1–5 are done | `GITHUB_RELEASE_TOKEN` (exists?) |
| 12 | **Meetings: retention and consent** (founder decisions, Mission 24 step B — still open after step B, 2026-11-29) | how long recordings and transcripts are kept (today: until the meeting is deleted); the consent text shown before recording (today: one reminder line, "Prévenez les personnes présentes…") and whether consent is recorded; whether linked meetings may feed collective memory (today: never); **whether a meeting may feed the person's own personal memory** ("what the AI knows about me"; today: never); whether recordings need encryption beyond the storage's own disk-level encryption at rest (today: none on top) | – | decide each point; nothing of it is built until then | – |
| 13 | **Meetings: which speech model after 2027-02-26** (Mission 25) | speaker separation ("Personne 1 / Personne 2") once OpenAI retires `gpt-4o-transcribe` and `gpt-4o-transcribe-diarize` (announced for 2027-02-26); the replacement OpenAI recommends documents no speaker separation yet | today: `gpt-4o-transcribe-diarize` by default (unverified: no credit) | before February 2027: keep OpenAI without speakers (people name passages by hand, which works today), or choose a service that separates speakers with EU processing (Speechmatics, Deepgram EU, Gladia, AssemblyAI EU — a new data processor, paid). No voice biometrics in any case | `MEETING_TRANSCRIPTION_MODEL` |

## Needed later (by mission, asked only when the mission starts)

| Mission | Need | Options to compare when we get there |
|---|---|---|
| 17 Research | web search provider beyond the models' own tools | provider tools first (OpenAI/Anthropic/Gemini web search), then a search API |
| 17 Code execution | an isolated sandbox for running generated code | (a) in the person's browser with Pyodide — free, nothing leaves the device, but its licence (MPL-2.0) is outside our MIT/Apache/BSD/ISC rule: needs the founder's OK (recommended in docs/CHAT_PARITY.md CP-37); (b) a hosted sandbox in the EU (paid, e.g. E2B, Vercel Sandbox); (c) our render worker once hosted. Never in the main app |
| 19 Integrations at scale | a managed integration layer for P1–P3 apps | keep our framework for P0; evaluate Nango / Composio / Pipedream / MCP servers for the long tail (cost, EU data, security) |
| 24 Meetings (step A, built) | nothing new: OpenAI credit (#1) for real transcription, the worker hosted (#9) for video imports; **no new package** (recording: the browser's MediaRecorder and IndexedDB; FFmpeg already in the worker's image) | – |
| 24 Meetings online | joining Meet / Teams / Zoom calls | official APIs (transcripts after the call) first; a meeting-bot service (e.g. Recall.ai) only if needed, with consent rules |
| 25 Speaker separation | diarization | **built 2026-11-29** with OpenAI's `gpt-4o-transcribe-diarize` (no new package, no new processor: the AI SDK already supports it); quality to check with credit (#1); the model's retirement: #13 |
| 25 CRM update from a meeting | a CRM plugin (HubSpot, Pipedrive, Salesforce: "Bientôt") | once a CRM is connected (OAuth app, Mission 19 pattern), one capability marked `uses: "meeting"` makes it appear as a confirmation card on meetings; nothing else to build |
| 21/30 Workflows' 1-minute clock | schedules, e-mail triggers, the end of a delay and an approval's expiry handled within a minute (manual runs, tests, webhooks and approval answers already start at once) | today: GitHub Actions every 5 min at best (often later; runs from the default branch only) + Vercel's daily safety net. Options, no code change needed beyond a schedule: (a) **Vercel Pro** cron `* * * * *` on `/api/cron/workflows` (paid plan; the route already handles a call in ≤ 250 s, 5 runs at a time); (b) **Supabase `pg_cron` + `pg_net`** calling the route every minute with `Authorization: Bearer <CRON_SECRET>` (the secret kept in Supabase Vault; available on the current plan; a migration to add once the production address is fixed); (c) an external uptime/cron service (another processor of a secret). The heartbeat's `lag_ms` (our console → Opérations data) shows how late the clock is today |
| 17 Reading aloud | natural voices (today: the device's own voices, free, nothing leaves the device) | OpenAI voices: decide whether protected values (names, IBAN…) are read out — which sends them to OpenAI — or replaced by neutral words |
| 17 Deep research | a credit price per research | set in our console (Plans); needs the provider keys (#1–3) |
| 28/61 Error tracking | front and back errors with correlation | Sentry (EU region) or equivalent — paid beyond the free tier |
| 11–13 Consciousness quality | answer quality and search by meaning measured with real models (the benchmark exists: `EVAL_REAL_EMBEDDINGS=1` on `tests/integration/consciousness-eval.test.ts`) | OpenAI credit (#1), or `EMBEDDINGS_PROVIDER=google` + key (#3). (The save-time gap is closed: a memory kept away from the embeddings provider is never sent to it and is found by its words only.) Still open with CON-31: cloud vs local embeddings |
| 16 Created apps' own address (optional) | HTML artifacts (apps, sites, dashboards, prototypes) run since 2026-11-29 in a frame served by our own site, sandboxed (opaque origin, no network: docs/SECURITY.md); no library was added for it | keep our site (enough with the sandbox and policies) or serve the frames from a separate web address, as the big products do, for one more barrier against browser flaws — a small yearly domain cost; founder's decision, later (CHAT_PARITY §3 point 7) |

## Libraries added for the chat (licences checked at install)

Runtime libraries added since 2026-11-29 for chat parity (docs/CHAT_PARITY.md). Each is pinned, at least two weeks old
on the day it was added, and loaded on demand in the person's browser only (never in the chat's first load, nothing sent
anywhere). Transitive packages added with them: 102, all MIT, ISC, BSD-3-Clause or Apache-2.0, except `dompurify`
(MPL-2.0 OR Apache-2.0, used under Apache-2.0) and `robust-predicates` (Unlicense: public domain).

| Library | Version (published) | Licence | Purpose | Notes |
|---|---|---|---|---|
| `mermaid` | 11.17.2 (2026-08-25) | MIT | diagrams in answers (15.1) | 11.x kept on purpose: 12.x adds `elkjs` (EPL-2.0 OR GPL-3.0), outside our licence rule. Its sanitiser `dompurify` is pinned to 3.4.18 (2026-11-14) by an override in `pnpm-workspace.yaml`: 3.5.0, which Mermaid's range would take, was 7 days old |
| `katex` | 0.18.11 (2026-10-01) | MIT | formulas in answers (15.1) | moved from 0.16.47 the same day for advisory GHSA-238p-pmpm-9mq7 (low: an existing prototype pollution could bypass `trust`). Mermaid keeps its own 0.16 copy for maths inside diagrams (lazy, rarely used); revisit when Mermaid moves to 0.18 |
| `remark-math` | 6.0.0 (2023-09-19) | MIT | reads `$$…$$` in answers for KaTeX (15.1) | with `micromark-extension-math` 3.1.0 and `mdast-util-math` 3.0.0 (MIT) |
| `highlight.js` | 11.12.0 (2026-08-12) | BSD-3-Clause | code highlighting in answers (15.1) | core and 25 languages only |
| `diff` (jsdiff) | 9.0.0 (2026-04-13) | BSD-3-Clause | comparing two versions of an artifact (16.3): by word, line and table row | no dependency; loaded with the comparison view only (4.6 KB gzip with it), computed in idle time with jsdiff's own time limit |
| `pptxgenjs` | 4.0.1 (2025-06-26) | MIT | PowerPoint downloads of presentations (16.4) | **on our server only** (dynamic import in `exports/server/render.ts`, `serverExternalPackages`; in no browser bundle). Declares `image-size` ^1.2.1 (MIT), whose 1.x releases carry two high denial-of-service advisories; pptxgenjs never imports it (it reads images only through `require('sizeof')`, and Cendr passes it no images), and `pnpm-workspace.yaml` overrides it to the patched 2.0.4 (MIT, 2026-09-14) so the CI audit stays clean. Also brings `https` 1.0.0 (ISC): an empty placeholder package (its tarball holds only `package.json`; Node's own `https` module is what pptxgenjs loads). `jszip` 3.10.2 (MIT OR GPL-3.0, used under MIT) was already installed |

Quizzes and flashcards (15.2) added no library. The chat editing the open artifact (16.2) added none. Cendr Meeting step B
(Mission 25) added **no package** either (speaker separation through the AI SDK's OpenAI provider already installed).

Missions 18 and 20 (2026-11-29) added **no package**: tool calls use the AI SDK already installed (`ai` 7.0.143:
`tool`, `jsonSchema`, `stepCountIs`), input schemas zod's own `toJSONSchema`. The e2e of plugins in the chat needs
`INTEGRATIONS_ENCRYPTION_KEY` on the local test server (a throwaway value, never a real one).

## Rules
- Never simulate a missing service in production: the feature says "Bientôt" or explains what is missing.
- Each new dependency: licence checked (MIT/Apache/BSD/ISC), version pinned and at least two weeks old, purpose written here.
