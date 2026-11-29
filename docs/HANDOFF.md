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

## Current state (2026-11-29, midday)
- Done and pushed on `preview/audit-securite-perf-visuel` (CI green up to 969b292; 4cec0ef and 1125c73 pushed after): Missions 01–05, 06, 07 part 1, 08, 09, 10, 21, 27 (light mode), 28 pass 1 (hotspots 1–7, measured in PERFORMANCE_BASELINE §7). Our console's company lists read page by page past 1,000 rows.
- Tests on the combined tree: unit 755, integration 415 passed / 5 skipped; e2e full run 197 passed before the last two fixes (console companies count, chat-ux answers counted inside `<main>`).
- In progress (agents):
  - Mission 28 follow-up: a loading boundary above the admin layout only (route group), because entering the administration was +31 % slower on the slow profile; the CLS 0.16 on the 600-message conversation.
  - Missions 11–13, Consciousness 2.0: data model, write engine with contradictions, maintenance jobs, hybrid retrieval, Control Center. It holds heavy test runs until it is told "machine free".
  - The chat parity matrix (`docs/CHAT_PARITY.md`, documents only) that orders Missions 14–17.

## Next exact action
1. When the Mission 28 follow-up reports: rebuild, run the full e2e, commit, push, watch CI.
2. Then tell the Consciousness agent "machine free".
3. When the parity matrix is in, start Mission 14 (canonical message format, split of `chat-view.tsx` without behaviour change), then 15–17 by the matrix's priorities.
4. Remaining, in plan order:
   - Missions 18 and 20 (plugins in the chat, catalogue); 19 is blocked by the OAuth apps;
   - 22–23 (guided workflows, agents 2.0);
   - 24–25 Meeting A, then B: speaker separation, templates, memory, follow-up e-mail, CRM, consent. C is blocked by external access;
   - 26 (home), 27b (accessibility, visual checks), 28 pass 2 (hotspots 8–10), 29 (scenarios), 30 (release);
   - 07 part 2 (export and account deletion) after 08 and 28.
