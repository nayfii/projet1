# Motion audit (Mission 27c, 2026-11-30)

The complete motion pass the founder asked for, run with the motion skills installed in `.claude/skills/`
(docs/SKILLS.md) as the method: `improve-animations` and `review-animations` for the audit, `find-animation-opportunities`
for what does not move yet, `choreograph` for groups, `animate` for each change, `animation-performance` for the
checks, `motion-ref` and `animation-vocabulary` for naming. The bar is CLAUDE.md §14 and docs/MOTION.md: tokens and
presets only; fast and quiet; ease-out; UI under 300 ms; no bounce; nothing scales from 0 (0.97 at least); only
transform and opacity; no entrance replayed on frequent actions; content never hidden while waiting for JavaScript;
reduced motion still and never broken.

**Recon.** Next.js 16 / React 19; motion/react 12 (exits, layout, springs, a few lists), CSS keyframes and
transitions for everything predetermined (`src/app/globals.css`, `src/app/appearance.css`), tw-animate-css for the
Radix overlays (dialog, menu, select, tooltip, sheet), NumberFlow behind `AnimatedNumber`, glisse for the Liquid Glass
switch and lenses. Tokens: `--dur-*`, `--ease-*`, `--stagger`, `--rise`, `--press-scale`, `--pop-scale`
(`appearance.css`) and `DURATION`/`EASE`/`SPRING`/`PRESET` (`src/lib/motion.ts`). Personality: a calm work tool
(crisp, never playful). Frequency map: 100+/day — the chat (typing, streaming, sending, the conversation list,
the composer, dictation, keyboard shortcuts, ⌘K); tens/day — menus, hovers, tabs, the sidebar fold, selections in
Studio's editor, the jump-to-latest button, workflow edits; occasional — pages opening, dialogs, sheets, the right
panel, a memory's panels, approvals; rare — onboarding, the avatar, a space switch.

Sweeps: every `transition`/`animation`/`@keyframes`, `duration-*`, `ease-*`, `delay-*`, `animate-*`
(tw-animate and Tailwind), `scale-*`/`translate-*` under `hover:`/`active:`, `motion.*`/`AnimatePresence`,
`style={{ transition … }}`, `prefers-reduced-motion`, `transform-origin`, entrances under `{open && …}`, tablists and
segmented controls, numbers shown in client components, `aria-expanded` parts.

**Counts.** 22 findings (5 high, 9 medium, 8 low): 22 fixed. 6 elements kept on purpose (documented exceptions).
Opportunities: 10 candidates gated — 2 taken (O1, O3), 1 built then reverted for its cost (O2), 7 rejected.

Status: **done** · **skipped** (with the reason) · **left** (not done in this pass).

## 1. Findings (corrective), by priority

| # | Pri. | Finding | Where | Fix | Status |
|---|---|---|---|---|---|
| A1 | High | The workflow editor's panel content fades in again on **every tab switch** (an entrance replayed on a frequent action; MOTION.md: a tab's content switches at once). | `workflows/ui/editor.tsx:851` | Remove the fade: the content switches at once (the pill keeps its colour change; O2). | done |
| A2 | High | Studio's format toolbar rises (300 ms) **every time text is selected**, keyboard selection included (tens/day, keyboard-triggered). | `studio/ui/block-editor.tsx:298` | No entrance: it is there with the selection. | done |
| A3 | High | Studio Knowledge's search results rise in **as the person types** (keyboard-driven; MOTION.md keeps typing-driven filters still). | `studio/ui/knowledge.tsx:302` | No entrance. | done |
| A4 | High | **Hand-written durations and curves** in components: `duration-150`/`duration-200`/`ease-out` and tw-animate classes on built-in timing (chat header ×2, Hide's button, 22 in the workflow editor, its panels, schedule card, settings panel and step node), `150ms ease-out` in `editor.css`, `200` ms for the canvas zooms, `320`/`340` ms settle timers for the sidebar fold. | `conversations/ui/chat-header.tsx:284,298`, `hide/ui/hide-composer.tsx:300`, `workflows/ui/{editor,panels,schedule-card,settings-panel,step-node}.tsx`, `workflows/ui/editor.css:9`, `workflows/ui/editor.tsx:77`, `components/shell/use-sidebar-fold.ts` | Tokens: Tailwind's default transition (= `--dur-micro`, `--ease-out`), `duration-[var(--dur-standard)]`, `.motion-fade`/`.motion-pop`, `DURATION.*`. | done |
| A5 | High | The "link to a client" nudge **animates `box-shadow`** (a repaint every frame; §14: only transform and opacity). | `globals.css` `@keyframes nudge`, `conversations/ui/chat-header.tsx:497` | The ring is a pseudo-element whose opacity pulses three times. | done |
| B1 | Medium | The checkbox's tick **scales from 0.75** (below the 0.97 floor) and the box presses to a hand-written 0.92; Studio's task checkbox adds its own 0.9 on top. | `components/ui/checkbox.tsx:12,17`, `studio/ui/tasks.tsx:246` | Tick pops from `--pop-scale`, press `--press-scale`; the override removed. | done |
| B2 | Medium | The **sheet's veil** runs on tw-animate's default (150 ms, built-in `ease`) while the sheet takes 300 ms on the drawer curve, and blurs the whole screen behind it in every theme (recomposited every frame while it fades; the dialog dropped its blur for that reason; §14 keeps blur for Atmosphère). | `components/ui/sheet.tsx:20` | Tokens, the sheet's timing; the veil's blur only in Atmosphère. | done |
| B3 | Medium | The **dialog's veil** uses the built-in `ease` and stays 220 ms when the dialog has left in 150 ms (two timings for one surface). | `components/ui/dialog.tsx:21` | `--ease-out`; opens with the dialog (`--dur-complex`), leaves with it (`--dur-micro`). | done |
| B4 | Medium | The sidebar's "writing" dot uses Tailwind's `animate-ping` (its own 1 s and curve; the dot grows to 2× and vanishes every second): loud, and off the system. | `conversations/ui/chat-sidebar.tsx:325` | A calm breathing pulse on the loop tokens (`.motion-pulse`). | done |
| B5 | Medium | **Loops written by hand**: the model's ring (1.8 s, built-in `ease-in-out`), the dictation wave (1.6 s, 0.2 s steps), the light over text (2.4 s), the skeleton light (1.6 s), the nudge (1.6 s); `dot-wave` is unused. | `globals.css` | Loop tokens `--dur-loop` (1.6 s), `--dur-loop-slow` (2.4 s), `--ease-loop` (sine in-out), one `motion-pulse` keyframe shared by the wave and the dot; `dot-wave` deleted. | done |
| B6 | Medium | **Shell values outside the system**: `--ease-standard` and `--dur-layout` used but undocumented, `--ease-out-soft` unused, the hover pill on `240ms cubic-bezier(0.32, 0.72, 0, 1)` (the drawer curve typed again) and 160 ms, the held lens 160 ms, the living background 600 ms, glass rows pressing to 0.985, cards to 0.99. | `appearance.css`, `globals.css` `.motion-lift`, `components/appearance/appearance-settings.tsx:139` | Tokens (`--dur-panel`, `--ease-drawer`, `--dur-micro`, `--dur-data`), a `--press-scale-soft` (0.99) for large surfaces; `--ease-standard` and `--dur-layout` documented; the unused alias removed. | done |
| B7 | Medium | The avatar's reveal **starts at scale 0.82** (below the 0.97 floor). | `globals.css` `@keyframes reveal-pop` | Starts at `--pop-scale`; keeps its rise, its light blur and its 700 ms (a rare moment). | done |
| B8 | Medium | A memory chip's "used" panel **enters twice**: the loading line comes in, then the loaded panel (a new element) comes in again. | `memory/ui/memory-line.tsx:154` | One panel that enters once; what arrives inside it fades. | done |
| B9 | Medium | The client summary's **Refresh**: the text dims, then jumps to transparent and rises in again (the entrance class is removed and re-added). | `clients/ui/client-summary.tsx:72` | One stable element: it fades in once; a refresh dims it and brings it back (opacity transition). | done |
| C1 | Low | Studio Knowledge's cards hand-roll a lift (`hover:-translate-y-px`, a shadow, no press). | `studio/ui/knowledge.tsx:119,144` | `.motion-lift`. | done |
| C2 | Low | The sidebar fold handle grows to 1.1 on hover and presses to a hand-written 0.95 (tens/day). | `components/shell/app-shell.tsx:170` | No growth on hover; press `--press-scale`. | done |
| C3 | Low | The client brief's "open with" avatars grow to 1.1 on hover and focus. | `memory/ui/client-brief.tsx:55` | `.motion-lift`. | done |
| C4 | Low | The jump-to-latest button rises (300 ms) every time the person scrolls up (tens/day). | `conversations/ui/chat-timeline.tsx:283` | `.motion-fade` (opacity, 200 ms). | done |
| C5 | Low | The workflow editor's overlays (the copilot button when the panel closes, the selection pill, the library drawer, the panel on a narrow screen, the copilot's messages) run on tw-animate with hand-written timings. | `workflows/ui/editor.tsx:760,793,806,819`, `workflows/ui/panels.tsx:241,245` | `.motion-fade`, `.motion-pop`, `animate-message-in` (like the chat), the drawers' slides on tokens. | done |
| C6 | Low | The sidebar fold's settle timers (320/340 ms) are typed by hand beside a 300 ms token. | `components/shell/use-sidebar-fold.ts` | From `DURATION.complex`. | done (with A4) |
| C7 | Low | The model ring scales to 1.06 on a built-in curve (part of B5). | `globals.css` `.assistant-ring` | Loop tokens. | done (with B5) |
| C8 | Low | The hover pill's reduced-motion rule (`120ms linear`) is typed by hand. | `appearance.css` | Token. | done (with B6) |

## 2. Kept on purpose (documented exceptions, not findings)

| What | Why it stays |
|---|---|
| `.text-shimmer` animates `background-position` (a repaint) | A light passing inside text has no composited equivalent; a short label, only while something is prepared. Added to MOTION.md's exceptions. |
| The avatar studio's photo softens with `filter` (blur 10 px, saturate) over 9 s, then a glow bursts (1.4 s) | Rare (once per avatar), one element, under 20 px; their lengths follow the avatar's preparation, not a UI budget. Added to the exceptions. |
| `animate-space-in` blurs the page area (2 px) when switching between Workspace and Studio, with the page's entrance inside | Rare (a space switch); 2 px; the `Swap` preset uses the same blur. |
| `.motion-collapse` (grid rows), `<details>` (block size), `.motion-draw` (stroke), the sidebar panel's width | Already documented exceptions (MOTION.md principle 5, §8); the sidebar's page moves with a transform (FLIP). |
| Sonner's toasts (its own 400 ms `ease`) | The skills' documented exception for toasts. |
| glisse's switch and lenses | Third-party; springs without bounce already. |

## 3. Opportunities (`find-animation-opportunities`)

Gate: frequency → purpose → speed → function. Taken:

| # | Where | Today | Purpose | Frequency | Motion | Status |
|---|---|---|---|---|---|---|
| O1 | The right panel (artifact workspace) | Appears at once beside the conversation, or over it on a phone | Spatial consistency (it comes from the edge it lives on) | Occasional | `animate-panel-in`: 24 px from the right + fade, `--dur-panel` (220 ms), `--ease-out`, once per opening. The conversation takes its new width at once (no layout animation); its content comes with it (one entrance per container); it closes at once. | done |
| O2 | The workflow editor's panel tabs (Réglages, Cendr AI, Test, Exécutions) | The pill changes colour; the content faded in on each switch (A1, fixed) | State indication | Tens/day | `GlideGroup` + `GlideIndicator` (`SPRING.glide`). | **skipped**: built and measured, the glide brought motion's layout code into the workflow editor's route (first load 387,366 → 435,691 B gzip, +47 KB) for a pill moving a few dozen pixels; reverted. A CSS-only glide would animate the pill's width (layout). The pill's colour change stays the feedback. |
| O3 | Onboarding's progress: a step's check | Appears at once | Feedback (rare: a step done) | Rare | `.motion-pop` on the check (200 ms, from 0.97). | done |

Rejected:

| Candidate | Gate that killed it |
|---|---|
| The chat's messages, streamed text, composer and dictation | Frequency (100+/day); already tuned (MOTION.md §12). |
| The workflow's save status ("Enregistrement…" → "Enregistré") with `Swap` | Frequency: it changes on every edit. |
| Studio Tasks' group counts with `AnimatedNumber` | Function: a drag-and-drop list used tens of times a day (MOTION.md keeps it still). |
| Approvals (Workflows) and plugin requests (Plugins): rows closing softly, the count rolling | Rare admin actions already confirmed by a toast; the cost (motion components and NumberFlow on two more routes) outweighs a bridge seen a few times a month. |
| New or removed rows in the sidebar's conversation list | Frequency: core navigation, 100+/day. |
| ⌘K / the search dialog | Keyboard-initiated: never animated. |
| Choice cards (a client's visibility, a participant's rights) | Function: the colour change is the feedback; occasional forms. |

## 4. Checks

- **Clair, Sombre, phone width**: before/after captures of the right panel (opening and open), the workflow editor's
  panel tabs and the phone menu sheet (kept outside the repository). The sheet's veil is tinted without blur in Clair and
  Sombre, as the dialog's.
- **Keyboard**: the artifact card opens the panel with Enter; the panel's resize handle keeps its focus ring; nothing
  animates on a keyboard action any more in Studio's editor and Knowledge search.
- **Reduced motion** (`e2e/motion.spec.ts`, Playwright `reducedMotion: "reduce"`): the panel is at full opacity with no
  transform at once (with reduced motion it has no entrance at all since 2026-11-30: a 1 ms cycle could still paint
  its transparent first frame on a busy machine); `.motion-pulse`, the nudge's ring, the model's ring and the text light run one 1 ms
  cycle and stay still and visible. With full motion the panel's animation is `panel-in` and it rests in place.
- **Performance** (docs/PERFORMANCE_BASELINE.md §7.19): transform and opacity only in everything added; the right panel's
  opening adds no frame (desktop and CPU 4×); streaming and animation frames within budget; `/chat` +65 B, shared chunk
  unchanged, chat and home LCP/CLS unchanged.
