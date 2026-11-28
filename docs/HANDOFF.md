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
| Domain docs | CONSCIOUSNESS, WORKFLOWS, INTEGRATIONS, DICTATION, APPS, SECURITY, COMPLIANCE, OBSERVABILITY, DEPLOY, DESIGN, MOTION, SKILLS |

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

## Current state (2026-11-28)
- Done today: chat in the ChatGPT style with the founder's refinements (shield, Claude-style dictation, widget menu), dark levels, dictation recalibration, workflows editor redone with 9 bugs fixed, Plugins setup from our console, the Motion design system. All tests green (unit 441, integration 319, e2e 180).
- Master protocol V2 received: Missions 01–05 in progress (audits by parallel agents: architecture map, feature matrix, functional audit, performance baseline; Mission 05 safety net: integration tests added to CI, test strategy, dependency register, this handoff).

## Next exact action
Read the four audit documents, write docs/MASTER_PLAN.md (30 missions with dependencies, acceptance, performance and rollback criteria), then start the first missions in dependency order (security foundations → data → intelligence engine), each with its baseline, tests and a log entry.
