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

## Current state (2026-11-29)
- Missions 01–05 done (ARCHITECTURE Part A, FEATURE_MATRIX, FUNCTIONAL_AUDIT, PERFORMANCE_BASELINE + docs/perf, CI runs integration). Mission 27 light mode done (pulled forward). The 14 functional-audit problems fixed (commit 50c3fd5: action-client, download, ConfirmDialog, resilience.spec). Mission 06 part 1 done (R1 provider policy on every path, R8 refresh lease).
- Tests at 50c3fd5: unit 633, integration 334, e2e 188 + step13 9/9; CI (checks + database) and Vercel preview green.
- In progress (agents): Mission 06 part 2 (R5 workflows data access, AI rate limits, nonce CSP, prompt-injection helper, Hide titles) and Mission 07 part 1 (R2 bounded context, stuck documents, deletion propagation, retention via cron).

## Next exact action
When both agents report: run tsc, lint, unit, integration, build, full e2e; commit each mission separately (check the commit compiles alone, see the worktree method in DEVELOPMENT_LOG), push, watch CI. Then Mission 07 part 2 (export/deletion of accounts) or Mission 08 (Intelligence Engine: one shared `callModel`, staged `prepareChatTurn`), and the performance hotspots 1–5 of PERFORMANCE_BASELINE (Mission 28 quick wins).
