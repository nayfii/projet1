# Handoff — start here in a new session

Updated 2026-11-28. Read this, then CLAUDE.md, then docs/MASTER_PLAN.md (the 30 missions and their state).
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

## Current state (2026-11-29, night)
- Done and pushed on `preview/audit-securite-perf-visuel` (CI green up to a03c18b; 3905394 running):
  - Missions 01–05, 06, 07 (part 2 2026-11-29: export my data, the company's export, delete my account, delete the company after a grace period; migration 20261129960001), 08, 09, 10, 11–13 (Consciousness 2.0), 18 and 20 (plugins in the chat, catalogue), 21, 27 (light mode), 28 pass 1 + follow-ups;
  - Cendr Meeting steps A and B (24–25; migration 20261129950001): speakers, report templates per kind, actions, follow-up e-mail, next meeting, comparison, the "meeting finished" workflow trigger;
  - chat parity 14.1, 14.2, 14.3 (the chat page split into header, composer, timeline and workspace: 94 components drawn per key instead of 249), 15.1, 15.2 and all of 16 (16.1 sandboxed HTML apps; 16.2 the chat edits the open document or a passage; 16.3 restore, undo, compare; 16.4 PowerPoint, web page, present mode);
  - memory rights checks in PL/pgSQL (14× faster), restricted memories never embedded at save time.
- Tests on the 16.2–16.4 merge (eb04c40, same tree as the agent's): unit 938; integration 483 passed / 6 skipped and e2e 58 (the agent's run on an identical tree); typecheck, lint, build clean.
- `pnpm-workspace.yaml` overrides `image-size` to 2.0.4: pptxgenjs declares 1.x (two high advisories) but never imports it; the CI audit fails on high advisories.
- Agent work runs in git worktrees under `.claude/worktrees/` (ignored by git). Check each new worktree's base commit: they have been created at an old commit; reset to the branch head before work starts. Merge each branch with `--no-ff` after its checks, then run the checks on the merged tree.
- In progress (agents, in worktrees):
  - Chat parity 15.3: forms, calculators, timelines, comparators (port 3700).
  - Mission 26: the home page (Today, needs your attention, continue working, briefing from real sources only) (port 3900).

- Known e2e interference between parallel runs: `e2e/global-setup.ts` deletes the two-step factor of our shared team account `platform@demo.local`, so two agents running e2e at once can break each other's console specs. Agents use a copy of the setup without that reset. Fix in Mission 29 (one team account per run).

## Next exact action
1. Merge each agent branch when it reports. Run typecheck, lint, unit, integration, build and full e2e. Push, then watch CI.
2. Then:
   - 17 (deep research, reading aloud, scheduled tasks from the chat; code execution waits for the founder's choice).
3. Remaining, in plan order:
   - 19 is blocked by the OAuth apps;
   - 22–23;
   - Meeting C (blocked);
   - 27b and 27c (accessibility, the global motion pass with the skills);
   - 28 pass 2 (task list: slow-profile first visits, fewer messages per conversation page, console lists);
   - 29, 30;
