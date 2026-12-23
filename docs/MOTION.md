# Motion

Cendr's motion system (CLAUDE.md §14): part of the design system, at the same level as colours, type, spacing and
surfaces. The bar is Linear, Raycast, Vercel and Apple: motion that is **fast, quiet and purposeful**. It confirms
what the person did, shows where something came from, or bridges a change that would otherwise jump. It is never
decoration, never slow, identical in Clair, Sombre and Atmosphère, still for people who ask for less motion.

Live reference for our team: **our console → Motion** (`/platform/motion`): every token and pattern below, played by
the shared components themselves.

## 1. Principles

1. **Should it move at all?** Something done a hundred times a day (keyboard actions, typing, a search that filters,
   switching a tab's content) does not animate. Tens of times a day: near-imperceptible (a hover, a press).
   Occasional (a page opening, a dialog, a result arriving): standard motion. Rare (onboarding, a success): a little
   more room.
2. **Name the purpose**: feedback, where it came from, a state that changed, a jump avoided. "It looks nice" is not one.
3. **Ease-out for what enters or answers, never ease-in.** Nothing bounces. Nothing scales from 0 (0.97 at least).
4. **Short.** UI motion stays under 300 ms; a page's blocks 420 ms; numbers and charts up to 700 ms.
5. **Only `transform` and `opacity` move.** Exceptions: the height of a part that opens in place, the stroke of a
   line being drawn, the light passing inside a label being prepared (`.text-shimmer`: `background-position`, a short
   label only), the avatar studio's photo softening once (`filter`, under 20 px, rare). A ring or a glow that pulses
   is its own layer whose opacity moves (`.animate-nudge`), never an animated `box-shadow`.
6. **Never hide content while waiting for JavaScript.** Entrances are CSS, play from the first paint and end visible.
   **The largest text of a page is never faded in**: the browser counts a page as drawn (LCP) only once its largest
   text is visible, so a fade on it made pages look ready 400–600 ms later than they were (PERFORMANCE_BASELINE
   §4 item 4). A page's header (its title and description) is there from the first frame and only settles from
   6 px (`motion-rise`); the blocks below keep the fade.
7. **One entrance per container.** A page brings its blocks in; a block with its own entrance is left to it.
8. **Tokens only.** No duration, curve or spring written by hand in a component.

## 2. Tokens

CSS variables in `src/app/appearance.css` (`:root`), the same values for motion/react in `src/lib/motion.ts`.
Tailwind's default transition (`transition`, `transition-colors`, `transition-transform`… without a duration) also
uses them: `--default-transition-duration: var(--dur-micro)`, `--default-transition-timing-function: var(--ease-out)`
(`src/app/globals.css`, `@theme`).

### Durations

| CSS | JS (`DURATION`) | Value | For |
|---|---|---|---|
| `--dur-instant` | `instant` | 100 ms | press feedback, toggles |
| `--dur-micro` | `micro` | 150 ms | hovers, small state changes, tooltips, exits |
| `--dur-standard` | `standard` | 200 ms | menus, popovers, a view switching, `pop`, `fade` |
| `--dur-panel` | — | 220 ms | panels, sheets' content |
| `--dur-complex` | `complex` | 300 ms | dialogs, a part opening in place, layout changes |
| `--dur-layout` | `complex` | 300 ms (`--dur-complex`) | the menu folding to a rail and back (its page slides, its lens glides) |
| `--dur-entrance` | `entrance` | 420 ms | a page's blocks coming in, once |
| `--dur-data` | `data` | 700 ms | numbers rolling, meters filling, bars and lines drawing, the living background appearing |
| `--dur-loop` | — (CSS only) | 1.6 s | one cycle of something that waits: a breathing pulse, a skeleton's light, the model's ring, the nudge |
| `--dur-loop-slow` | — (CSS only) | 2.4 s | a light passing over a label (`.text-shimmer`), the avatar studio's ring |

In Tailwind: `duration-[var(--dur-complex)]`, `ease-[var(--ease-out)]`.

### Curves

| CSS | JS (`EASE`) | Value | For |
|---|---|---|---|
| `--ease-out` | `out` | `cubic-bezier(0.23, 1, 0.32, 1)` | everything that enters or answers (default) |
| `--ease-in-out` | `inOut` | `cubic-bezier(0.77, 0, 0.175, 1)` | something moving on screen from one place to another |
| `--ease-drawer` | `drawer` | `cubic-bezier(0.32, 0.72, 0, 1)` | drawers and side sheets, the menu's hover pill |
| `--ease-standard` | — (CSS only) | `cubic-bezier(0.3, 0.6, 0.2, 1)` | the shell's moving parts: the menu folding, its lens gliding, glass rows |
| `--ease-loop` | — (CSS only) | `cubic-bezier(0.37, 0, 0.63, 1)` (sine in and out) | loops that breathe (`motion-pulse`, the model's ring, the nudge); a light that sweeps stays `linear` or `--ease-in-out` |

Loops have no JavaScript token on purpose: motion/react never animates a loop, and `motion.ts` is in the bundle every
page loads, which stays as it is.

Springs (JS only, no bounce): `SPRING.glide` (0.3 s) for a selection gliding to its option, `SPRING.layout`
(0.35 s) for items taking their new place in a list.

### Rhythm

| Token | Value | For |
|---|---|---|
| `--stagger` / `STAGGER` | 40 ms | the first gap in a group; the gaps then shrink: 40, 35, 30, 25, 20, 15, 10 ms (`staggerDelay()`), the 9th item onwards comes with the 8th (175 ms) |
| `--rise` / `RISE` | 6 px | how far an entrance travels |
| `--press-scale` | 0.97 | a pressed button, checkbox or handle |
| `--press-scale-soft` | 0.99 | a pressed large surface: a clickable card (`.motion-lift`), a glass row, a theme card |
| `--pop-scale` | 0.97 | where menus, dialogs and pops start (never 0) |

## 3. CSS utilities (`src/app/globals.css`)

CSS only, so they work in server components and from the first paint. Entrances use `animation-fill-mode:
backwards`: they hold their first frame only while they wait their turn, then release the element, so `:hover` and
`:active` transforms stay free.

| Class | What it does | Use it on |
|---|---|---|
| `.motion-page` | Its direct children come in one after another (rise + fade, 420 ms, shrinking gaps). Its header (a `<header>`, the block holding the `<h1>`, and a line set right under the header) only rises, without the fade (principle 6). Children that have their own entrance, or hold one (`:has(.motion-stagger…)`), are left to it and only inherit their place in the rhythm (`--motion-offset`). | `PageContainer` (every console, admin and member page has it), Studio's pages, a wrapper whose blocks should keep the page's rhythm |
| `.motion-enter` | One block rises and fades in, once. | a block outside a page, sign-in, onboarding steps |
| `.motion-stagger` | Its children rise in one after another. | a short grid of cards or KPI tiles whose children do not change through interaction |
| `.motion-stagger-pop` | Its children pop in one after another (scale 0.97 + fade, 200 ms). | chips and small results that arrive together: Source Proof, web sources, generated images |
| `.motion-stagger-rise` | With `.motion-stagger`: the same wave, rise only (no fade). | a grid that holds the page's largest text (the member home's tiles), principle 6 |
| `.motion-pop` | Pops in where it was asked for. | a chip, a check after "Copy", a card just created |
| `.motion-fade` | Fades in (200 ms). | content replacing content: empty states, a panel's body |
| `.motion-fade-late` | Fades in only after 150 ms. | loading skeletons: a fast page never flashes them |
| `.motion-pulse` (2026-11-30) | Breathes: its opacity rises and falls (0.35 ↔ 1) on `--dur-loop` / `--ease-loop`, for as long as it is there. Still with reduced motion (fully visible). | a small mark of something under way: the sidebar's dot while an answer is written (the dictation wave uses the same keyframe, a bar an eighth of a cycle behind the last) |
| `motion-rise` (keyframe) | Rises 6 px, no fade. | the page header inside `.motion-page` (automatic); the largest text of a page |
| `.motion-rise` (on a direct child of `.motion-page`) | That block keeps its place in the page's rhythm but only rises (no fade). | a block below the header that may be the page's largest text: Plugins' closing note, our console home's alerts (principle 6) |
| `.motion-lift` | Lifts by 1 px under the mouse (gated to devices that hover), presses to 0.99 when clicked. | clickable cards (the link or button itself) |
| `.motion-shimmer` | A soft light passes over the shape. | anything being prepared (`Skeleton` uses it; a file being read) |
| `.motion-meter` | A fill slides in from its start a beat after its card, then glides to each new value (transform). | `Meter` |
| `.motion-bar` | An SVG bar grows from its baseline (`--motion-i` 0 → 1 spreads them over 300 ms; `data-below` for negative bars). | `Chart` |
| `.motion-draw` | An SVG line draws itself once (`pathLength={1}`). | `Chart` |
| `.motion-collapse` | A part opening in place: rows `0fr → 1fr`, content fades; closed, `visibility: hidden` (out of the keyboard and screen readers). Markup: `<div class="motion-collapse" data-open?><div>…</div></div>`. | the Smart Handover file, Studio's archived milestones |
| `.motion-flip` (2026-11-29) | A card that turns over in place: its two faces share one grid cell, `data-flipped` turns it on the Y axis (transform only, `--dur-complex`, ease-out, the hidden face `backface-visibility: hidden`). With reduced motion it does not turn: the faces swap (opacity), at once. Markup: `<button class="motion-flip" data-flipped?><span data-card><span data-face="front">…</span><span data-face="back">…</span></span></button>`; the hidden face is `aria-hidden`. | flashcards in answers (CHAT_PARITY 15.2) |
| `<details>` | Opens and closes the same way where the browser can animate to its content's height (Chromium: `::details-content`, `interpolate-size`); elsewhere it simply opens. Automatic. | every `<details>` |

Older named animations are on the same tokens: `animate-message-in` (chat messages, the copilot's messages, a panel
that opens under a chip), `animate-panel-in` (a side panel coming from its edge: Studio's panel and, since 2026-11-30,
the chat's right panel, once per opening), `animate-space-in` (switching between Workspace and Studio),
`animate-reveal-pop` (the avatar appearing, from `--pop-scale`), `animate-nudge` (a ring around a suggestion that
pulses three times: a `::after` layer whose opacity moves).

## 4. JavaScript presets (`src/lib/motion.ts`)

Variants `hidden → shown`, `exit` when it leaves: `PRESET.fadeUp` (the default entrance), `PRESET.fade` (content
replacing content), `PRESET.pop` (a small surface where it was asked for), `PRESET.swap` (a label that changes in
place, with a 2 px blur). Transitions: `TRANSITION.micro | standard | complex | entrance | data`.

Use motion/react only for what CSS cannot do: exits, layout moves, springs, a selection gliding, heights to `auto`.
`MotionProvider` (root layout) sets the default transition and `reducedMotion="user"`.

## 5. Components

| Component | For |
|---|---|
| `AnimatedNumber` (`components/motion/animated-number.tsx`) | Any number people watch change: credits, counts, percentages, prices. Digits roll (700 ms) when the value changes; on first view the number is simply there (it does not count up from 0, people read it at once). Locale format (`format` = `Intl.NumberFormat` options), tabular figures, no width jump, rendered on the server (declarative shadow DOM), still with reduced motion. Works from server components: `<AnimatedNumber value={n} format={{ style: "currency", currency: "EUR" }} />`. |
| `Swap` (`components/motion/swap.tsx`) | Content that changes in place (a model's name, a status). Give each state its own `id`. In CSS (`.motion-swap-in` 200 ms, `.motion-swap-out` 150 ms), without motion/react: 47 KB less on the chat and the profile. |
| `GlideGroup` + `GlideIndicator` (`components/motion/glide.tsx`) | A tab or segmented selection that glides to its option (`layoutId`, `SPRING.glide`). The options' container takes `isolate`, each option `relative`; render the indicator inside the selected option. Only where the label keeps its colour family when selected (an inverted pill, white on black, would show the label before the pill arrives). |
| `Meter` (`components/ui/meter.tsx`) | Every thin bar: credits used, shares, progress. Transform-only (`translateX`), the rounded end keeps its shape, a value above 0 shows a sliver. |
| `Skeleton`, `PageSkeleton`, `ChatSkeleton` | Loading states (shimmer; the page skeletons fade in late). |
| `NavigationPending` (`components/shell/navigation-pending.tsx`) | Between pages, in both shells: the page that was there stays until the link has waited 150 ms (`--dur-micro`), then the skeleton fades in. Replaces route `loading.tsx` (a Suspense fallback makes React hold the next page ≥ 300 ms, PERFORMANCE_BASELINE §4 item 3). |
| `EmptyState` | Fades in (`.motion-fade`). |
| `Button`, `DropdownMenu`, `Select`, `Tooltip`, `Dialog`, `Sheet`, `Checkbox` | Already on the tokens: press, origin-aware pop from the trigger, dialogs from the centre. |

## 6. When to use what

| Situation | Use |
|---|---|
| A new page | Nothing: `PageContainer` brings its blocks in. A Studio-like page with its own frame: `.motion-page` on its root. |
| A grid of cards or KPI tiles on a page | `.motion-stagger` on the grid (it opts out of the page's entrance by itself). If it sits inside a wrapper with other blocks, give the wrapper `.motion-page` so the others still come in. |
| A clickable card | `.motion-lift` on the link/button; keep its colour hover. |
| A figure on a dashboard | `<AnimatedNumber>`; its bar: `<Meter>`. |
| A chart | Nothing: `Chart` grows its bars and draws its lines once. |
| Tabs, a segmented control | `GlideGroup` + `GlideIndicator`. The tab's content switches at once. |
| A part that opens and closes | `<details>` (automatic) or `.motion-collapse`. Rotate its chevron with `transition-transform`. |
| A list where items are added or removed by a deliberate action | motion/react: `AnimatePresence initial={false}` + `PRESET.pop` and `layout="position"` (`mode="popLayout"`, memory entries), or an exit on `height`/`padding` + opacity (`TRANSITION.complex`) so the gap closes softly (queues, Studio's focus list). |
| Chips or results that arrive with an answer | `.motion-stagger-pop` on their container. |
| A confirmation on a button ("Copied") | `.motion-pop` on the check icon. Toasts (sonner) for everything else. |
| Something being prepared | `Skeleton`/`.motion-shimmer`; text: `.text-shimmer`. |
| A small mark of something under way (a dot beside a conversation) | `.motion-pulse`. |
| A side panel that opens from its edge | `animate-panel-in` on the panel, once per opening (the page beside it takes its new width at once; its content comes with it). With reduced motion it has no entrance at all (`animation: none`), not the global 1 ms cycle. |
| A panel whose content loads after it opens | The frame enters once; the loading line and the loaded content share it, the content fades (`.motion-fade`) inside. |
| Content that replaces content | `.motion-fade`, or `PRESET.fade`. |

## 7. Accessibility

- **Reduced motion** (`prefers-reduced-motion: reduce`): every CSS animation and transition lasts 1 ms and nothing
  waits its turn (delays forced to 0), so everything is there at once, at its final place; motion/react drops
  movement and layout animations (`MotionConfig reducedMotion="user"`); `AnimatedNumber` shows the new value at once.
  Nothing is hidden or broken. Check: Playwright `reducedMotion: "reduce"`, or the system setting, then
  `/platform/motion`.
- **Hover** motion only on devices that hover (`@media (hover: hover) and (pointer: fine)`; Tailwind 4's `hover:`
  is already gated).
- A part closed with `.motion-collapse` is `visibility: hidden`: out of the tab order and of screen readers.
- Focus rings stay visible: `.motion-collapse` and `<details>` clip their content while they move; keep a few pixels
  of padding around focusable content at their edges.
- Numbers keep an accessible label (`AnimatedNumber` exposes the formatted value).

## 8. Performance

- `transform` and `opacity` only; they run on the compositor, even while the page loads. Heights only for parts that
  open in place, briefly (300 ms).
- CSS for everything predetermined (entrances, meters, charts): it stays smooth while React hydrates. motion/react
  (main thread) only for exits, layout and springs, on small sets.
- Never `transition: all`; name the properties.
- No `will-change` unless a 1 px shift or dropped frames have been seen.
- No layout shift: entrances move with transforms, skeletons keep the content's size, numbers use tabular figures.
  Measured CLS on the console home, usage, Studio, member home, Conscience, admin overview, usage and quotas: 0.
- Layout animations (`layout`) only on short lists that do not filter as people type and are not drag-and-drop
  surfaces.
- **The state a motion starts from lives on the smallest element that needs it** (2026-12-01). An attribute that CSS
  reads restyles everything under the element that carries it: the menu's fold used to be `data-sidebar` on `<html>`,
  and each fold restyled the whole page (≈ 1,600–2,050 elements, 27–34 ms of the click at CPU 4×); it is now
  `data-rail` on the menu's `<aside>` (the menu only: 130–630 elements as its lists grow, 5–15 ms). The `rail:` variant
  and `.shell-sidebar[data-rail]` read it.
- **Read layout once, in the frame that draws it.** A handler that writes, then reads a position, makes the browser lay
  the page out twice; the fold now reads the page's new place in the next `requestAnimationFrame` (the layout that
  frame does anyway), then starts the slide. Something that follows a moving element on every frame (the menu's
  selection lens) writes its style directly, not through React state, so the frame does not redraw the component.
  One visible difference came with it (small, for the founder to confirm): while the menu unfolds, the lens now widens
  with its row, as it already narrowed with it while folding; before, it kept the rail's size until the menu had
  opened, then widened (same tokens, it settles ≈ 50 ms sooner).
- The menu's own width is the one remaining width transition (`.shell-panel-frame`, 300 ms): its layout stays inside
  the panel (≈ 10 boxes a frame, ≈ 1 ms at CPU 4×); turning it into transforms would distort the panel's rounded
  corners, so it stays (PERFORMANCE_BASELINE §7.25).

## 9. Pitfalls

- **Entrances replay when an element is created.** A page's direct child that is swapped on the client (a view
  switch) comes in again: wrap the switching content in one stable `<div>` (Studio's Tasks and Roadmap do).
- **Two entrances nested** read as one block arriving twice: `.motion-page` skips blocks that hold `.motion-enter`
  or `.motion-stagger`; do not add `.motion-enter` inside a `.motion-stagger` child.
- **A transform class on a staggered child** (e.g. `-translate-x-1/2`) is overridden while it comes in: wrap it.
- **Tailwind arbitrary `animation-delay` loses to the motion utilities** (they are declared later): set a delay
  inline (`style={{ animationDelay: "var(--dur-data)" }}`).
- **A gliding indicator over the wrong label**: the container needs `isolate` and options `relative`, never
  `isolate` on the option itself.
- **A glide costs a route its weight**: `GlideGroup`/`GlideIndicator` (and any `motion.*` layout) bring motion's layout
  code into a page that does not already load it. Measured on the workflow editor: +47 KB gzip of first load for a tab
  pill (docs/MOTION_AUDIT.md O2, reverted). Check the route's first load before adding one; a colour change is enough
  feedback where the code is not already there.
- **An entrance class swapped for a state class replays**: `className={loading ? "opacity-60" : "animate-…"}` makes the
  content come in again after every refresh. Keep the entrance class constant and change opacity with a transition.
- **Glass and opacity** (Atmosphère): an ancestor with opacity < 1 cuts the backdrop blur of glass inside it while
  it fades; prefer animating the glass element itself (stagger children). Clair and Sombre have no blur.

## 10. Definition of done (every new page, feature or component)

- [ ] Uses tokens, utilities, presets and components from this file; no hand-written duration, curve or spring.
- [ ] Entrances: the page (`PageContainer` / `.motion-page`), grids (`.motion-stagger`), nothing nested twice, no
      replay on frequent actions or typing.
- [ ] Feedback: buttons press, clickable cards lift, confirmations pop, toasts for results.
- [ ] Numbers people watch change roll (`AnimatedNumber`); meters glide (`Meter`); charts grow once.
- [ ] Tabs glide; parts that open do so in place; lists that change close their gaps.
- [ ] Loading: skeleton with the content's shape, fades in late; content arrives without a layout shift.
- [ ] Empty and error states present and calm.
- [ ] Checked in Clair and Sombre (and Atmosphère if it uses glass), at phone width, with reduced motion, with the
      keyboard (focus visible, nothing animates on keyboard shortcuts), and with slow JavaScript (nothing hidden).
- [ ] No layout shift (CLS 0 on open), 60 fps on a mid-range device, no extra re-renders (CSS where possible).

## 11. Extending the system

A genuinely new pattern (not a variation of one above): add its token to `appearance.css` **and**
`src/lib/motion.ts`, its utility to `globals.css` (CSS-only, `backwards` fill, reduced motion covered by the global
rule), or its component to `src/components/motion/`; show it on `/platform/motion`; document it here. Ask first:
can an existing pattern do it? Can it be CSS? Does it survive reduced motion and slow JavaScript?

## 12. Where it is applied (2026-11-28)

- **Every page** with `PageContainer` (console, admin, member): blocks come in one after another; skeletons fade in late.
- **Dashboards**: KPI tiles stagger with rolling numbers on our console's home, Consommation, a company's usage,
  the admin overview and usage, Conscience's counts, Studio's Overview (rolling when a task is checked), the health
  cards; meters on usage, shares and quotas glide to new values; the usage chart grows.
- **Cards**: home tiles, setup checklist and import card, clients, a client's memory cards, Conscience's company
  memory, apps (Applis), Studio's indicator tiles and quick actions lift.
- **Tabs**: Studio's segmented controls (views, zoom), a memory's tabs (with rolling counts), Confronter's tabs.
- **Lists**: memory entries (pop in, leave at once, the others glide), Conscience's queues and Studio's focus list
  (rows close softly).
- **AI**: Source Proof and web sources pop in one after another, generated images pop, "used / learned" memory
  chips pop, copy checks pop, a file being read shimmers; charts in answers grow and draw once; diagrams, formulas,
  quizzes and flashcards hold their place with a shimmer while their view loads and fade in once drawn; a quiz's
  verdicts fade in and its checks pop; flashcards turn over (`.motion-flip`) and each new card fades in (2026-11-29);
  forms, calculators, timelines and comparisons fade in once drawn, a form's problems fade in under their fields and
  its "sent" check pops (2026-11-30).
- **In place**: the Smart Handover file, Studio's archived milestones, every `<details>`.
- **Sign-in and onboarding**: CSS entrances (they used to stay invisible until JavaScript arrived); a step's check pops
  in onboarding's progress (2026-11-30).
- **Mission 27c (2026-11-30, docs/MOTION_AUDIT.md)**: the chat's right panel slides in from its edge once per opening;
  the workflow editor's panel content switches at once (it faded in on every tab switch); the sidebar's "writing" dot breathes
  (`.motion-pulse`); the "link to a client" nudge pulses a ring layer; a memory chip's panel enters once, its content
  fades in inside; the client summary dims on refresh instead of coming in again; dialog and sheet veils share their
  surface's timing (the sheet's veil is tinted only in Clair and Sombre, its blur is Atmosphère's); every remaining
  hand-written duration, curve and scale is a token.

Deliberately still: a calculator's results (they follow typing: principle 1, so no `AnimatedNumber` there; tabular
figures keep them from jumping), the chat's message list, the composer and dictation (owned by the chat; already tuned),
typing-driven filters (clients, apps, tasks, Studio Knowledge's search results), Studio's format toolbar (it comes with a
text selection, often made with the keyboard), a tab's content (only the selection glides), the jump-to-latest
button (it only fades: it follows scrolling), Studio's Tasks list (drag and drop, quick add with Enter), the roadmap
timeline (drag), the command palette (⌘K), menus' items (no stagger), the apps' department filter (an inverted pill
cannot glide cleanly), the language switch (it reloads the page).
