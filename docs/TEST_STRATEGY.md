# Test strategy

Last verified 2026-11-28 (Mission 05 of the master protocol V2); scenario stories, on-demand e2e in CI and the
team account per run added 2026-12-01 (Mission 29 part 1). The one place that says which tests exist,
where they run, what they prove and what is still missing. Rules: CLAUDE.md §9 (end-of-step routine), §14
(motion definition of done), §15 (development protocol).

## Layers in place

| Layer | Where | Count (2026-11-28) | What it proves | Runs |
|---|---|---|---|---|
| Types | `pnpm typecheck` (Next typegen + tsc, worker tsc) | whole repo | API shapes, i18n keys used exist (next-intl typed keys) | CI on every push |
| Lint | `pnpm lint` (ESLint 9, incl. a rule list of files allowed to use the service role) | whole repo | code rules, no service role outside allowed files | CI on every push |
| Unit | `tests/unit` (Vitest, `pnpm test`) | 33 files, 441 tests | pure logic: Hide detection and masking, routing, dictation cleanup and segments, workflows editor/ops/history, integrations setup, motion helpers, env documented (`env-example.test.ts`), migrations destroy no data (`migrations-safety.test.ts`), logs carry no content (`log.test.ts`) | CI on every push |
| Integration | `tests/integration` (Vitest against the local Supabase stack, `pnpm test:integration`) | 24 files, 319 tests | the database's rules for real: isolation between companies and clients, permission intersection in group conversations, our team's lack of content access, memory scopes, workflows rights and engine, integrations (OAuth simulated, sealed tokens, provider apps), operations, dictation route | **CI on every push since 2026-11-28** (job `database`); locally before each push |
| End to end | `e2e/` (Playwright, Chromium, `AI_FAKE_PROVIDER=true`, local stack, production build, local render worker) | 56 spec files (2026-12-01) incl. the scenario stories below; counts of the last full run in docs/DEVELOPMENT_LOG.md | real journeys in a browser, incl. the launch scenario's 15 steps (`launch.spec.ts`), the scenario stories A, I, K, O (`scenario-*.spec.ts`) and a real MP4 | locally before each release (~20 min); **in CI on demand since 2026-12-01**: `.github/workflows/e2e.yml` « End-to-end (on demand) » (Actions → Run workflow; `workflow_dispatch` only, never on a push or a schedule) |
| On demand | `PERF_BASELINE=1`, `LOAD_TEST=1` (`load.spec.ts`, scenario M), `DESIGN_SHOTS=…`, `dictation-speed.spec.ts`, `consciousness-real.spec.ts`, `tests/smoke` (real provider calls) | — | measurements, captures, real-AI checks | by hand |
| Dependencies | `pnpm audit --prod --audit-level high` | — | no high/critical advisory in production dependencies | CI on every push |
| Contrast (since 2026-11-30, Mission 27b) | `tests/unit/contrast.test.ts` | 934 pairs from the tokens | WCAG AA contrast of every text token on every surface level (Clair, Sombre, Système), Atmosphère's glass over its palettes, focus ring and switch at 3:1 | CI on every push (unit) |
| Accessibility (Mission 27b) | `e2e/accessibility.spec.ts` (`@axe-core/playwright`, dev only, MPL-2.0) | 8 tests: 67 axe audits on 35 page states + keyboard journeys | WCAG 2.2 A/AA rules (serious and critical fail) in Sombre and Clair, computer and phone; tab order, visible focus, Escape gives the focus back, no trap (docs/ACCESSIBILITY.md) | locally before a release, with the e2e |
| Visual snapshots (Mission 27b) | `e2e/visual.spec.ts`, baselines in `e2e/visual.spec.ts-snapshots/` | 6 tests, 15 images | key pages stay as they were, Sombre/Clair, computer/phone (Linux Chromium baselines; update with `--update-snapshots`, look at the images, commit them) | locally before a release, with the e2e |

## The product's scenarios A–O (Mission 29, 2026-12-01)
Each scenario that can run without outside services is one readable story with the simulated provider; the others
say what blocks them (docs/FEATURE_MATRIX.md §24, docs/DEPENDENCIES_AND_BLOCKERS.md). Inventory first, so nothing is
written twice: a scenario already told by an existing spec keeps it.

| Scenario | The story that proves it | Other coverage | Not proved (why) |
|---|---|---|---|
| 00 Launch (CLAUDE.md §10) | `launch.spec.ts` (15 steps) | — | real providers; MP4 needs the worker |
| A Multi-LLM document continuity | **`scenario-a.spec.ts`** (new) | chat, chat-ux, study-blocks, launch 6; i:chat scenario A | real models (credit) |
| B Consciousness recall, nothing leaked | `consciousness.spec.ts` | i:consciousness, -eval, -2 | real embeddings |
| C QCM from a PDF | `study-blocks.spec.ts` | i:chat scenario C | real models |
| D Document editing, undo, export | `artifact-edit.spec.ts` « scenario D » | chat-ux | real models |
| E Workflow from one sentence | `workflows-chat.spec.ts` (guided mode) | i:workflow-chat | a real OAuth app for the missing connection |
| F Meeting import, then reuse | `meetings.spec.ts` | i:meetings, meetings-intelligence | memory from meetings (founder, DEP #12) |
| G Daily dashboard from connected tools | — (blocked) | home.spec (Cendr's own sources), i:home (simulated mailbox) | OAuth apps (DEP #6) |
| H Agent drafts an e-mail, a person approves | `agent-engine.spec.ts` « scenario H » | i:agent-engine | a real mailbox (OAuth apps) |
| I Failure recovery | **`scenario-i.spec.ts`** (new, chaos-style) | chat, resilience, gateway, dictation, meetings; i:render, data-lifecycle | a worker killed mid-render (integration only) |
| J Deletion propagates | `data-rights.spec.ts` | i:data-lifecycle, data-rights, consciousness-2 | — |
| K Confidential conversation, no collective memory | **`scenario-k.spec.ts`** (new) | i:chat scenario K, i:consciousness, step12, memory | — |
| L Cost protection on an agent loop | `agent-engine.spec.ts` « scenario L » | i:agent-engine, u:engine | real token counts |
| M Fluidity under load | **`load.spec.ts`** (new, `LOAD_TEST=1`) | perf-baseline, perf (one person) | a budget for concurrency; production hosting |
| N Connect once, use everywhere | `plugins-chat.spec.ts`, `integrations.spec.ts` (simulated apps) | i:chat-plugins | real providers (OAuth apps) |
| O Meeting → CRM → e-mail → dashboard → proposal → artifact | **`scenario-o.spec.ts`** (new: meeting → actions → follow-up → proposal → artifact) | meetings, agents | CRM (no CRM plugin), dashboard sources (OAuth apps) |

## How to run everything locally
See docs/HANDOFF.md ("Restore the local environment"). Then: `pnpm typecheck && pnpm lint && pnpm test && pnpm test:integration && pnpm build`, start the build with `AI_FAKE_PROVIDER=true CRON_SECRET=e2e-cron-secret PORT=3000 pnpm start`, start the render worker, and `PLAYWRIGHT_CHROMIUM_PATH=/opt/pw-browsers/chromium npx playwright test --trace off`.

## Known test behaviours (do not "fix" by weakening a test)
- React 19.2 may keep a hidden streamed copy of a page (`S:0`) for a moment: look inside `getByRole("main")`.
- Magic links point to `NEXT_PUBLIC_APP_URL` (localhost:3000). Since 2026-11-29 `signIn` (`e2e/helpers.ts`) follows them at the test's own address (Playwright's `baseURL`, e.g. `E2E_BASE_URL=http://localhost:3100`): the link's origin is rewritten and the auth server's redirect back to :3000 is followed by request, never through a server on :3000. Specs using `signInHere` / `followLinksHere` reroute the same way; other links opened by hand in a spec still point at :3000 (see `e2e/workflows.spec.ts`).
- Cendr Meeting (2026-11-29): `e2e/meetings.spec.ts` shortens recorded parts to 2.5 s (`window.__cendrMeetingPartMs`, read by the recorder only when set) and starts the built render worker itself for the video import (`WORKER_QUEUES=meetings`; skipped when `worker/dist` is missing). `tests/integration/meetings.test.ts` drives a 60-part recording through the real parts route and the browser's sending queue over a network that drops requests and answers.
- Cendr Meeting step B (2026-11-29): in test mode the simulated transcription separates speakers ("A" then "B" by part), so recorded passages carry "Personne 1 / Personne 2" and real times (no "≈"); the simulated model writes follow-ups, briefs and comparisons from the minutes it is given ([TEST]). `e2e/meetings.spec.ts` connects the simulated mailbox when the server has `INTEGRATIONS_ENCRYPTION_KEY` (otherwise that test is skipped, saying why).
- Faster pages expose races in tests (a note still on screen, a reload before a save finished): wait for the state, never add sleeps.
- Our team's test account (Mission 29, 2026-12-01): each run makes its own, `team-<run>@demo.local` (`e2e/global-setup.ts`, added to `platform_admins` as our console's Équipe page does), and the specs sign in with `TEAM` from `e2e/helpers.ts`; `e2e/global-teardown.ts` takes its access back. Runs side by side no longer reset each other's two-step factor. `E2E_TEAM_EMAIL=<address>` reuses an existing account (e.g. `platform@demo.local`), whose factor is then set up afresh unless `E2E_KEEP_TEAM_FACTOR=1`. The two-step secrets file is updated per address, never emptied.
- Playwright's offline mode (`context.setOffline`) never cuts a response already flowing, only the requests that follow: `scenario-i.spec.ts` (`allowStreamCut`) makes the chat's response fail in the page the way Chromium fails a reset connection, then goes offline.
- `E2E_NO_RENDER_WORKER=1` (the CI workflow without its `render_worker` input): the MP4 parts of `video.spec.ts` and `launch.spec.ts` step 12 skip, saying why; what comes before them still runs. `scenario-i.spec.ts`'s « no render worker » story needs the opposite: it skips, saying why, when a render worker polls this machine's queue (it would take the job).
- Simulated provider markers added for the stories: `[[fail-mid:<code>(@provider)]]` (a provider cut off after its first words), `[[files]]` (the attached files the model received from the whole conversation), `[[proposal]]` (an app's proposal written as a document artifact).
- Running on another port than 3000 (e-mail links point to :3000): a temporary Playwright config with `--host-resolver-rules=MAP localhost:3000 127.0.0.1:<port>` sends Chromium's requests for :3000 to the server under test (checked with the build's own `_buildManifest.js`); specs whose `test.use` sets its own `launchOptions` do not get it, they use `signIn`'s rewriting.
- `load.spec.ts` writes its raw numbers to `$LOAD_OUT` (default: the system's temporary folder, `cendr-e2e/`): Playwright empties `test-results/` at the start of each run.

## Gaps (planned in docs/MASTER_PLAN.md)
| Gap | Why it matters | Plan |
|---|---|---|
| End to end in CI | regressions in journeys are caught only before a release | **On demand since 2026-12-01** (`e2e.yml`, Mission 29); not run on GitHub yet; no nightly run (it would spend CI minutes every day: a founder's choice) |
| Performance regression gate | fluidity is non-negotiable (master protocol rule 3) | Mission 04/28: budgets in docs/PERFORMANCE_BASELINE.md, an on-demand spec comparing against them before each release |
| Accessibility beyond automation | screen readers, zoom 200 %, Atmosphère on real screens | by hand (docs/ACCESSIBILITY.md §5); best-practice advice listed there |
| AI evaluations with real models | the fake provider proves plumbing, not quality | Missions 10–15: evaluation sets (Consciousness with/without already exists simulated in `consciousness-eval.test.ts`) once provider credit exists |
| API contract tests | server actions and routes are typed but not contract-tested | add where an external caller exists (webhooks, cron, integrations callbacks) |
| Real integrations | OAuth flows are simulated | Mission 19: one real test per provider once its app is registered |
