# Development log

Newest first. One entry per significant piece of work: what, why, files, tests, performance, problems, next.
Details stay in the domain docs and docs/STATUS.md; this is the chronological trail.


## 2026-11-29 — Founder decision: Cendr Meeting in steps
- A first version first (record in person or import audio/video/transcript → transcription → summary, decisions, tasks → client link → chat about the meeting), then speaker separation, templates per meeting type, Consciousness/e-mail/tasks/CRM links, retention and consent, and online meetings (Meet/Teams/Zoom) once the external access exists. Written in docs/MASTER_PLAN.md (Missions 24–25, steps A, B, C) so nothing is dropped.
## 2026-11-28 — Mission 06 (part 1): security foundations, risks R1 and R8
- **R1 (high), provider policy of memories on every path**: one shared rule, `resolveModelAvoiding` (`providers/server/models.ts`), used by `runMemoryTask` (`blockedProviders`) and the workflows' `runAI`; client brief, client handover, promotion and workflow AI steps after a memory search (and the runs they start) now avoid providers a memory is kept away from, or refuse with `provider_restricted` (FR/EN messages) and send nothing; unchanged when nothing is blocked. Superseded and expired facts no longer reach the brief, the handover or the promotion (`currentFacts`, `memory/server/retrieval.ts`).
- **R8 (medium), integration tokens**: one refresh at a time per connection (lease, additive migration `20261128000002_integration_refresh_lock.sql`; `refreshOnce` in `integrations/server/access.ts`); only a provider refusal marks "expired"; every outbound token and app request bounded in time (`integrations/server/http.ts`: 10 s / 20 s); a revoked connection stays revoked.
- **Tests**: `tests/integration/provider-policy.test.ts` (13: each path uses another provider or refuses, never the blocked one, asserted on the provider called and `usage_events`; superseded facts absent), 2 refresh tests in `tests/integration/integrations.test.ts` (two simultaneous calls with a rotating refresh token → one refresh, both succeed, connection active; a timeout never marks it expired), unit tests for the resolver and the timeout helper. Final run: tsc and lint clean, unit 633 (34 files, including tests added in parallel by the UI work), integration 334 (25 files), all green. Mutation checks: the new tests fail with the rule, the filter or the lease disabled.
- **Left**: the transfer dialog does not yet show the specific message (`collaboration.transferDoneRestricted`, key added; the action returns `aiSkipped: "provider_restricted"`); it shows the generic "AI could not prepare the handover" until wired.

## 2026-11-28 — Master protocol V2: Missions 01–05 started
- **What**: four read-only audits launched in parallel (architecture map → docs/ARCHITECTURE.md; requirements and real state → docs/FEATURE_MATRIX.md; browser walk-through → docs/FUNCTIONAL_AUDIT.md; performance baseline → docs/PERFORMANCE_BASELINE.md). Mission 05: CI now runs the integration suite against a local Supabase stack (job `database`); docs/TEST_STRATEGY.md, docs/DEPENDENCIES_AND_BLOCKERS.md, docs/HANDOFF.md and this log created; CLAUDE.md §15 holds the permanent protocol rules.
- **Why**: the founder's master protocol V2 (preserve, no duplicates, fluidity, missions in order, honest status).
- **Next**: docs/MASTER_PLAN.md from the audits, then Mission 06.

## 2026-11-28 — Chat, design, workflows, plugins, motion (before the protocol)
- Chat in the ChatGPT style, then refined (shield toggle, Claude-style dictation written in the box, widget menu, model picker at the top); dark levels (#09090B → #2C2C30, lines #38383D) and their light mirror; dictation recalibrated against invented phrases (speech time per part, stray other-language parts, language named once known).
- Workflows editor redone (one right panel with Réglages / Cendr AI / Exécutions; library drawer) with 9 real bugs fixed (overlapping steps, undeletable links, lost copilot conversation, racing autosaves, double undo, applying changes to an active workflow…).
- Plugins: provider apps set up from our console (table `integration_provider_apps`, sealed secrets), one-click connection for customers.
- Motion design system: tokens, presets, CSS utilities, AnimatedNumber (NumberFlow), Swap, Glide, Meter; applied across the product; our console → Motion; docs/MOTION.md; CLAUDE.md §14.
- Tests: unit 441, integration 319, e2e 180 (+10 on demand); CI green; Vercel preview built.
