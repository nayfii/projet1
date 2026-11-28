# Development log

Newest first. One entry per significant piece of work: what, why, files, tests, performance, problems, next.
Details stay in the domain docs and docs/STATUS.md; this is the chronological trail.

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
