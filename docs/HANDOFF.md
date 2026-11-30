# Handoff — start here in a new session

Updated 2026-11-30. Read this, then CLAUDE.md, then docs/MASTER_PLAN.md (the 30 missions and their state).
Do not reread the whole repository: docs/ARCHITECTURE.md maps it.

## Where things are
| Topic | Source of truth |
|---|---|
| Product decisions | CLAUDE.md (§11–§15 override earlier sections) |
| What is expected and its real state | docs/FEATURE_MATRIX.md (requirements) · docs/FUNCTIONAL_AUDIT.md (tested in a browser) |
| Missions, order, acceptance criteria | docs/MASTER_PLAN.md |
| Architecture, modules, engines that already exist | docs/ARCHITECTURE.md |
| Performance baseline and budgets | docs/PERFORMANCE_BASELINE.md |
| Tests: what exists, where it runs, gaps | docs/TEST_STRATEGY.md |
| External services, keys, founder decisions | docs/DEPENDENCIES_AND_BLOCKERS.md |
| Day-by-day work log | docs/DEVELOPMENT_LOG.md |
| Detailed status per feature (history) | docs/STATUS.md |
| Domain docs | CONSCIOUSNESS, WORKFLOWS, INTEGRATIONS, DICTATION, MEETINGS, APPS, SECURITY, COMPLIANCE, OBSERVABILITY, DEPLOY, DESIGN, MOTION, SKILLS |

## Branches and environments
- Work and push only on `preview/audit-securite-perf-visuel` (Vercel preview). Never push to `main` or production. No pull request unless asked.
- Production serves branch `claude/amazing-davinci-5th459` (pre-V1.1 code); its database already has the V1.1 migrations up to 2026-11-20. `main` is stale (Step 1).

## Restore the local environment (the container can restart and lose processes)
1. `nohup dockerd &` then wait for `docker info`; `pnpm db:start` (Supabase CLI 2.121.0 in /usr/local/bin; reinstall it there if missing).
2. `.env.local` must exist (local URL and keys from `supabase status`, `DATABASE_URL`, a random `HIDE_ENCRYPTION_KEY`, `PLATFORM_ADMIN_EMAILS=platform@demo.local`); recreate it if missing.
3. `npm ci --prefix worker --ignore-scripts` if `worker/node_modules` is missing; `node worker/build.mjs` builds the worker.
4. `pnpm build`, then `AI_FAKE_PROVIDER=true CRON_SECRET=e2e-cron-secret PORT=3000 pnpm start`.
5. Render worker: `cd worker && SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SECRET_KEY=<from .env.local> HYPERFRAMES_BROWSER_PATH=$(find /opt/pw-browsers -name chrome-headless-shell -type f | head -1) node dist/index.js`.
6. Playwright: `PLAYWRIGHT_CHROMIUM_PATH=/opt/pw-browsers/chromium npx playwright test --trace off`.

## Current state (2026-11-30, evening)
- Done and pushed on `preview/audit-securite-perf-visuel`:
  - Missions 01–05, 06, 07 (both parts: export and deletion of an account and a company), 08, 09, 10, 11–13 (Consciousness 2.0), 14, 15, 16 (chat parity: blocks, typed parts, page split, diagrams, formulas, quizzes, forms, calculators, timelines, comparisons, live apps, artifact editing, versions, PowerPoint; 17.1 read aloud with device voices, 17.2 scheduled tasks from the chat, 17.3 a workflow from the conversation, 17.4 deep research with a budget per research set in our console), 18 and 20, 22 (workflow guided mode, cost per run) (plugins), 21, 24–25 steps A and B (Cendr Meeting), 26 (the home page as a daily view), 27 (light mode), 27c (the motion pass with the motion skills: 22 findings fixed, the right panel slides in from its edge, new loop and soft-press tokens, `e2e/motion.spec.ts`; docs/MOTION_AUDIT.md, PERFORMANCE_BASELINE §7.19), 28 pass 1 + follow-ups, 28 pass 2, 28 pass 3 (page reads in SQL functions: the home in 11 database requests instead of 30, a conversation's timeline in one request; migration 20261130700001, `tests/integration/page-reads.test.ts`; PERFORMANCE_BASELINE §7.20), 27b (accessibility and automated visual checks: `tests/unit/contrast.test.ts` computes 934 colour pairs from the tokens, all at WCAG AA; `e2e/accessibility.spec.ts` runs axe on 35 page states and the keyboard journeys; `e2e/visual.spec.ts` keeps 15 Linux Chromium snapshots; docs/ACCESSIBILITY.md, PERFORMANCE_BASELINE §7.22). 28 pass 4 (an answer's Markdown read once when drawn, the table check runs when the export menu opens; `chat_page_data` and `my_session_context`, security invoker, built from each module's own SQL function — `company_model_rules`, `clients_list`, `memory_owner_names`, `hide_settings`; migrations 20261130800001–2; `tests/integration/chat-session-reads.test.ts`, `tests/unit/message-render.test.ts`; PERFORMANCE_BASELINE §7.21).
- Tests on d842c2f (merge of 26 and 15.3): unit 1,031; integration 533 passed / 6 skipped; typecheck, lint, build clean; e2e home, interactive-blocks, chat, chat-ux, answer-blocks, study-blocks, csp, data-rights, artifact-edit: 71/71.
- Full e2e on ce6672a (all merges up to workflows from the chat, render worker running): 257 passed, 3 failed, 24 skipped, 6 did not run. The 3 failures were all environmental and are fixed or explained: the meeting video import needed a rebuilt local worker (`node worker/build.mjs`; the old build predated Meeting); our console's team list stopped at 1,000 rows (1,132 test team members locally) — now read page by page; the exchange-rate save redraws the whole usage table, several seconds with thousands of local test companies — the spec waits up to 30 s, and the table is to be read page by page (28 pass 2). Rerun: meetings 13/13, consoles 8/8, password + resilience 25 passed.
- Full e2e on 4f079da (Missions 23 and 28 pass 2 merged, render worker running): 271 passed, 1 failed, 24 skipped. The failure was the launch spec's step 15 looking for its company in our console's usage table, which now shows 50 rows at a time: it now uses the table's search. The launch spec then failed once more at a step whose output was not kept, and passed 14/14 three times in a row after that.
- Merge of 27c (6e27895): typecheck, lint, unit 1,130, integration 578 / 6 skipped, build clean. The agent's e2e on the same code: 175 passed, 1 skipped by design; 6 specs that sign in as our team account (chat 288, consoles 85/127/148/165, foundation 128) were not run while Mission 28 pass 3 held that account's two-step factor: run them in the next full e2e.
- Merge of 28 pass 3 (f9f3e8e) + reduced-motion fix (429262d): typecheck, lint, unit 1,132, integration 588 / 6 skipped, build clean; `e2e/motion.spec.ts` 5/5 in a row (it had failed once: with reduced motion the panel's 1 ms cycle could paint its transparent first frame; the panel now has no entrance at all with reduced motion). Full e2e on 429262d (render worker running): 273 passed, 0 failed, 24 skipped by design (18.5 min), including the 6 team-account specs the motion pass could not run. CI green on 9389c91.
- Merge of 27b (187bbe0): typecheck, lint, unit 1,256, integration 588 / 6 skipped, build clean; e2e accessibility, visual, motion, chat-ux and hide 36/36 on the merged build. (A first run failed 5 specs because an old server of an earlier build still held port 3000 and served pages without their styles: stop every `next start` of the main tree before restarting it.) The agent's e2e on the same code: chat, chat-ux, home, consoles, studio, workflows, motion, hide 74/74.
- Merge of 28 pass 4 (22a0544): typecheck, lint, unit 1,262, integration 597 / 6 skipped, build clean. The agent's e2e after merging 27b: 84 tests passed (chat, chat-ux, answer-blocks, interactive-blocks, collab, home, hide, data-rights, visual, accessibility, long-pages), no snapshot changed.
- Full e2e on 22a0544 (27b and 28 pass 4 merged, render worker running): 287 passed, 0 failed, 24 skipped by design (19.8 min), including the new accessibility and visual specs. CI green on bcaae5e.
- Decisions taken at the merges (technical, documented):
  - Home, after pass 3: server time back near the old page, warm first paint +17 % (within the 20 % rule); cold first paint still +37–42 % over the old page. The gap comes after the HTML is complete (five sections to draw, 334 KB of HTML against 241 KB), not from the reads: accepted as new content (PERFORMANCE_BASELINE §7.20). If one read of a home section fails, that whole section now shows empty (logged).
  - Our team gets nothing from `company_plan` (narrower than the plans policy, never wider).
  - 27b: `@axe-core/playwright` 4.14.0 is MPL-2.0, allowed as a dev-only test tool (never shipped; DEPENDENCIES_AND_BLOCKERS). Clair status colours darker (warning #975300, error #c51e21, success #037441), delete buttons in Sombre with a near-black label (`--destructive-foreground`), Pêche accent 0.54, secondary text at full strength in 17 places, an "Aller au contenu" link on the first Tab, every dialog gives the focus back where it was.
  - The home's first paint is 34–46 % slower than the old greeting-and-tiles page (about 20 reads instead of 8); every absolute budget holds. Accepted as new content, not a slower existing feature; fewer round trips planned in Mission 28 pass 2 (PERFORMANCE_BASELINE §7.13).
  - `pnpm-workspace.yaml` overrides `image-size` to 2.0.4 (pptxgenjs declares 1.x, never imports it).
- Known issues:
  - `e2e/global-setup.ts` deletes the two-step factor of our shared team account `platform@demo.local`, so two agents running e2e at once can break each other's console specs. Since 2026-11-30, `E2E_KEEP_TEAM_FACTOR=1` keeps that factor and its stored secret: use it for any run beside another one. The secret is stored in `/tmp/cendr-e2e/two-step-secrets.json` (`e2e/two-step-secrets.ts`; override with `E2E_TWO_STEP_SECRETS`), shared by every worktree on the machine and no longer in `test-results/`, which Playwright empties at each run (an agent lost the secret that way). One team account per run remains for Mission 29.
  - Specs that follow e-mail links go to localhost:3000; on another port, map it in Chromium.
- Agent work runs in git worktrees under `.claude/worktrees/` (ignored by git). Reset each new worktree to the branch head first (they are created at an old commit). Merge with `--no-ff` after its checks; run the checks on the merged tree.

## Next exact action
1. Merge each agent branch when it reports. Run typecheck, lint, unit, integration, build and full e2e. Push, then watch CI.
2. In progress (agents, in worktrees, since 2026-11-30 night, base 4d13ac5): Mission 29 part 1, the scenarios as end-to-end stories (A, I, K, O in part, M as an opt-in load check), an e2e workflow on GitHub Actions run on demand only, one team account per run (port 3900, migrations from 20261201000001); Mission 29 part 2, the pre-launch security review (definer functions, routes and server actions, service-role calls, AI paths, Hide, headers, dependencies) with COMPLIANCE.md's enterprise gaps (migrations from 20261201100001; no e2e). Merged 2026-11-30: Mission 28 pass 4 (conversation rendering, the chat screen's data and the session context in one request each), Mission 27b (accessibility and visual checks; to ask the founder: field outlines are below 3:1 against their surfaces, darker outlines would change §14), Mission 28 pass 3 (page reads in SQL functions), Mission 27c (motion pass; small visible changes to confirm with the founder: the phone menu's veil without blur in Clair and Sombre, a few timings rounded to tokens), Mission 23 (agent engine: autonomy levels, budgets, the run's report) and Mission 28 pass 2 (blocks no longer drawn twice when a conversation opens, newest 100 messages with "load older", console lists paged on the server, appearance cookies written by the browser). 17.5 (code execution) waits for the founder's choice.
3. Remaining, in plan order:
   - 19 is blocked by the OAuth apps;
   - Meeting C (blocked);
   - 28 leftovers: the sidebar fold, the workflow editor on a slow device (CPU 4×), low-end first visits (not measured in pass 4: the machine was loaded); the member pages embed about 160 KB of the client message catalogue (109 KB at pass 1: an i18n split to plan); what remains of a conversation render on the server is React SSR (~30 ms), the answers' Markdown (~14 ms for 10), 13 database requests (18–20 ms), Radix (7–8 ms);
   - 29, 30;
