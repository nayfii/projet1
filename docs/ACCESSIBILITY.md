# Accessibility

Mission 27b, 2026-11-30 (docs/MASTER_PLAN.md §27; FEATURE_MATRIX DES-02, DES-10, DES-11). What is checked
automatically, how, what was found and fixed, what is left and what only a person can check. The bar is **WCAG 2.2
level AA**. Nothing here is a conformance claim: automated tools find part of the problems, not all of them
(CLAUDE.md §8: never claim what has not been verified).

## 1. What runs, and where

| Check | Where | What it proves | Runs |
|---|---|---|---|
| Contrast from the tokens | `tests/unit/contrast.test.ts` (helper `tests/helpers/contrast.ts`) | every text token on every surface level, filled buttons, notices, code, the focus ring and the switch reach AA; Atmosphère's glass over its palettes' own colours | `pnpm test`, CI on every push |
| axe on the key pages | `e2e/accessibility.spec.ts` (helper `e2e/a11y-helpers.ts`, `@axe-core/playwright`) | WCAG 2.0 / 2.1 / 2.2 A and AA rules on 35 page states, Sombre and Clair, computer and phone width (67 audits); serious and critical violations fail | e2e, locally before a release |
| Keyboard journeys | same spec, `keyboard:` tests | sign-in by keyboard; the chat's tab order and visible focus; "Aller au contenu"; menus and dialogs closed with Escape give the focus back; a message sent by keyboard; no keyboard trap | e2e |
| Visual snapshots | `e2e/visual.spec.ts`, baselines in `e2e/visual.spec.ts-snapshots/` | 15 images of key pages stay as they were (Sombre / Clair, computer / phone) | e2e |
| Reduced motion | `e2e/motion.spec.ts` (Mission 27c) | everything still, nothing hidden | e2e |

Run them against a production build (docs/HANDOFF.md "Restore the local environment"):

```
E2E_BASE_URL=http://localhost:3000 PLAYWRIGHT_CHROMIUM_PATH=/opt/pw-browsers/chromium \
  npx playwright test e2e/accessibility.spec.ts e2e/visual.spec.ts --trace off
```

- `E2E_A11Y_REPORT=<file>` writes every finding (default `test-results/a11y-report.json`).
- `E2E_A11Y_BEST_PRACTICE=1` also records axe's best-practice rules (advice beyond WCAG, never failing; §3.3).
- `E2E_A11Y_RECORD_ONLY=1` records without failing: a first survey of a new page.
- Our team's pages sign in as `platform@demo.local`: beside another run, add `E2E_KEEP_TEAM_FACTOR=1` (HANDOFF).

**Visual snapshots — updating them.** After an intended visual change, run the spec with `--update-snapshots`
(same command), **look at every new image**, then commit them with the change. The baselines are **Linux Chromium**
images (`…-chromium-linux.png`, Playwright's Chromium at `/opt/pw-browsers/chromium`, 1280 × 720 and 390 × 780, device
scale 1): another system or browser draws text differently and needs its own baselines. Each run creates a fresh
company with fixed names ("Claire Martin", "Atelier Lumière", "Client Horizon"); the simulated model writes the same
answers; contexts use reduced motion and Playwright stops what still moves; masked: the home's date, every `<time>`,
the account's address in the menu and on the profile, "Client depuis …". Tolerance: 1 % of pixels
(`maxDiffPixelRatio: 0.01`) with Playwright's colour threshold. 15 PNG, 1.1 MB in all. Pages whose data is shared by
every run (our console, Studio) are audited by axe but not photographed: their lists change with every test company.

## 2. Contrast from the tokens

### 2.1 Method

The test reads `src/app/appearance.css` the way the browser cascades it on `<html>` (selectors on `:root` /
`html`, by specificity then order, for `data-theme`, `data-scheme`, `data-glass-tone`, `data-ambient`), resolves
`var()`, `calc()` and `color-mix()` (sRGB, OKLab, OKLCH, premultiplied alpha), converts hex, `rgb()` and `oklch()` to
sRGB (clipped like a screen), paints translucent layers over what is under them and computes WCAG 2.2 ratios.
Atmosphère's palettes come from `paletteStyles()` (`src/lib/ambient/css.ts`), the CSS the root layout writes.

**Rules applied.** Text: 4.5:1 (1.4.3), everywhere: no token relies on the large-text 3:1 allowance. The focus ring,
the switch that is on and the departments' / providers' icons: 3:1 (1.4.11). A token changed in `appearance.css`
is checked at the next `pnpm test`.

### 2.2 Clair and Sombre (and Système, which shows one or the other)

Surfaces (CLAUDE.md §14, unchanged and asserted by the test): page, menu, a menu row under the mouse and the current
one, cards / fields / message box / bubble, popovers / dialogs, hover (level 4), chips (`--muted`) on the page and in
a card, secondary buttons. Text tokens: `--foreground`, `--muted-foreground`, `--brand`, `--destructive`, `--success`,
`--warning`, the menu's section titles (85 % of the secondary text). Also: text on filled buttons (primary, brand,
destructive, at rest and under the mouse), card / popover / secondary / accent / avatar text, each status colour and
the text on its notice fill over the page, a card and a popover, the eight code colours in a code block and on a card,
the focus ring on every level, the switch, the four pastel inks on their tint.

**934 pairs** (310 in Clair and Sombre, 624 in Atmosphère, §2.4). **38 were below AA before this mission, 0 after.**

| Found | Ratio before | Fix (tokens only) | After (worst case) |
|---|---|---|---|
| Clair `--warning` as text, on every level and on its notice | 3.28–4.06 | `oklch(0.6 0.14 70)` → `oklch(0.51 0.14 70)` (#b46e00 → #975300) | 4.76 (on its notice over the page) |
| Clair `--destructive` on hover and on its notice | 4.10–4.49 | `oklch(0.56 0.2 27)` → `oklch(0.53 0.2 27)` (#d02c2a → #c51e21) | 4.66 |
| Clair `--success` on hover and on its notice | 4.15–4.37 | `oklch(0.52 0.12 155)` → `oklch(0.49 0.12 155)` (#187c49 → #037441) | 4.72 |
| The destructive button's label in Sombre (and dark Atmosphère): white on light red | 2.76 (3.34 under the mouse) | new token `--destructive-foreground`: near-black in dark interfaces, white in light ones; `button.tsx` uses it instead of `text-white` | 7.2 |
| Atmosphère Pêche, tinted glass: the accent as text on its lightest glass | 4.34 | accent `oklch(0.56 0.16 40)` → `oklch(0.54 0.16 40)` (`lib/ambient/css.ts`) | 4.73 |

The notices' soft fills keep their earlier tone (only the text darkened). **No surface of §14 was changed**: none
fails AA as a background for text.

**Faded secondary text.** `text-muted-foreground/80` (and /70) used for real text falls under 4.5:1 on some levels
(Clair page 4.32, menu 4.47; Sombre popover 4.49, hover 4.04). The token stays; the 17 places where such faded text
was readable content now use the token at full strength (sidebar links, "Ctrl K", the message box's note, sources'
dates, Studio's hints, placeholders of the shared field and of two search boxes). Left faded on purpose: decorative
icons (`aria-hidden`), a disabled menu row ("Bientôt": inactive controls are exempt), the dictation wave.

### 2.3 Not text: lines and field outlines

`--line` (#38383D Sombre, #E4E4E7 Clair) is below 3:1 against its surfaces (Sombre 1.2–1.7, Clair 1.1–1.3). As a
separator it is decoration, outside 1.4.11. **As a field's outline it is the founder's decision to take**: our fields
are also identified by their visible label, their fill and their placeholder, and show a 3:1 ring (`--ring`) when
they have the focus, so we do not treat it as a failure; a stricter reading of 1.4.11 would want field borders at 3:1
(about #5F5F66 on Sombre's cards, #8E8E96 on white). Not changed: it would change every field's look (§14).

### 2.4 Atmosphère: what can and cannot be checked

Atmosphère is glass over a background drawn by the graphics chip (folds of light that move). **Checked** for the eight
palettes × both glass tones: text, secondary text and the accent on every glass level (subtle, standard, elevated,
solid) over the palette's own base and deep colours (the background under most of the screen, and the stand-in
gradient before the canvas draws); popovers and dialogs (the most opaque glass) over every colour of the palette;
filled buttons.

**Not checked automatically**: the moving light itself under a card, the menu or plain text. Its brightest bands pass
under the glass, mostly at the edges of the screen where the reading veil fades out. Computed worst case with the
clear glass, a card directly over a palette's brightest colour — under the veil at full strength / without it:
Solar Ember (#ecbc5c) text 4.0 / 2.6 and secondary text 2.2 / 1.4; Orchidée secondary 3.6 / 2.5; Waylume 3.5 / 2.4;
Lagon 4.1 / 2.9; Midnight Aurora 5.0 / 3.8; the light palettes (Nacre, Pêche) stay ≥ 5:1. The tinted glass is firmer (Solar
Ember's secondary text 4.2 under the veil). Real values depend on the frame (the canvas blurs and moves) and are not measured.
Popovers and dialogs stay ≥ 6:1 over every colour without the veil (asserted). Atmosphère is an expressive choice a
person makes per device; Clair and Sombre (and Système, the default) are the accessible interfaces. To be checked by
eye on real screens (§5).

## 3. axe on the key pages

### 3.1 Pages (35 states, 67 audits)

Sign-in (computer, phone), onboarding (name and company, avatar, company profile), home (computer, phone), the chat:
a new conversation, a conversation with answer blocks (code, formulas, quiz, comparison, timeline, calculator, form,
diagram; computer and phone), the right panel open (an invoice), the model picker open, the "+" menu open, the search
dialog open; clients, a client space (computer, phone), Conscience, workflows and the workflow editor, apps, profile
and appearance; the company administration: overview (computer, phone), usage, activity, employees; our console: home
(computer, phone), companies, usage, provider health; Studio: overview, tasks, knowledge. Each in Sombre and Clair
(the onboarding's later steps in Clair).

### 3.2 Found and fixed (WCAG rules)

Before: **44 critical and 47 serious** (page × rule) on the first survey; after: **0**. By cause:

| Rule (impact) | Where | Fix |
|---|---|---|
| `aria-required-attr` (critical), 42 pages | the menu's width handle: a focusable `separator` without `aria-valuenow` | `aria-valuemin/max/now` (the width in px, written on the element while dragging: no re-render) — `components/shell/app-shell.tsx` |
| `button-name` (critical), chat on a phone | "Ajouter" (invite) lost its label on a phone (`hidden sm:inline`) | `sr-only sm:not-sr-only` — `collaboration/ui/people.tsx`; same pattern fixed on the learning switch (`chat-header.tsx`) and the handover's "Modifier" (`handover-card.tsx`) |
| `color-contrast` (serious), 19 pages | Clair `--warning` (console home, provider health, Studio, workflow editor); faded secondary text in the menu, the composer's note, Studio's quick add | tokens (§2.2); faded text at full strength |
| `label-content-name-mismatch` (serious), 12 pages | the model picker showed "Auto" but was named "Choisir le modèle" (2.5.3) | named "Auto, choisir le modèle" / "Claude …, choisir le modèle" (`modelPickerNamed`) — `conversations/ui/model-picker.tsx` |
| `scrollable-region-focusable` (serious), 4 pages | a long code block could not be scrolled by keyboard | `tabIndex={0}` on the block — `conversations/ui/blocks/code-block.tsx` |
| `target-size` (serious), 12 pages | Hide's modes arrow was 20 × 32 px (2.5.8 asks 24 × 24) | 24 px wide — `hide/ui/hide-composer.tsx` |
| (found reading the code, then audited) | the search dialog's field had only a placeholder | `aria-label` — `conversations/ui/chat-sidebar.tsx` |

### 3.3 Left (advice beyond WCAG; `E2E_A11Y_BEST_PRACTICE=1`)

All moderate, axe's best-practice rules, not WCAG failures:

| Rule | Where | Why it stays |
|---|---|---|
| `heading-order` | a conversation with answer blocks: a block's title is an `h3` under the conversation's `h1` | the interactive blocks' titles are `h3` (`conversations/ui/blocks/*-view.tsx`) whatever the answer's own Markdown headings; giving them the right level needs the answer's outline: a later pass |
| `page-has-heading-one` | a conversation on a phone (the title is the header's, hidden for room), the workflow editor (its name is a field) | both pages have a visible title; an `h1` hidden for screen readers can come with the next pass on those headers |
| `region` | Radix menus (rendered at the end of the page, outside landmarks, by design) and the phone's top bar (logo) | the menus are `role="menu"` dialogs of their trigger; the top bar could become a `<header>` |
| `landmark-unique` | fixed: the desktop menu is a named landmark ("Menu") | — |

## 4. Keyboard

**Checked by the spec**: sign-in (the field has the focus on arrival; Tab goes round the language switch, the password,
both buttons and back, every stop visible; the link is sent with the keyboard only); the chat (first stop "Aller au
contenu", then the menu, then the conversation; every stop shows the focus; Enter on "Aller au contenu" lands on the
conversation's first control; the model picker and the "+" menu open with Enter, move with the arrows, close with
Escape and give the focus back to their button; search opened with Ctrl K closes with Escape and gives it back to the
message box; a message is written and sent with the keyboard); no trap on the workflow editor (canvas steps are stops,
the copilot's field comes after them), a client space and the employees page.

**Fixed for it**: "Aller au contenu" (new: `components/shell/skip-link.tsx`, in the member, administration, console
and Studio shells; hidden until it has the focus; `<main>` is its target); dialogs give the focus back where it was
when they opened (`components/ui/dialog.tsx`: Radix only knew its own trigger, so search opened with Ctrl K left the
keyboard on the page; the search field no longer uses `autoFocus`, the dialog focuses it); the "+" menu closed with
Escape returns to "+" (a choice still returns to the text); the menu's width handle and the workflow canvas show the
focus ring at full strength (`appearance.css`, `workflows/ui/editor.css`).

**Not detected automatically** (the spec sees an outline or a ring on the focused element itself): fields that show
the focus by their border (`focus-visible:border-ring`, the workflow name, the copilot's box) — checked by eye, ring
colour ≥ 3:1; a date field's calendar button (drawn by the browser).

## 5. What only a person can check

Screen readers (NVDA, VoiceOver, TalkBack): the reading order of answers being written, live regions, the Hide switch
and its menu, the workflow canvas. Zoom to 200 % and text spacing (1.4.10, 1.4.12). Atmosphère over the moving
background on real screens (§2.4). Speech input. Captions and transcripts of videos made by the video apps. Cognitive
load and plain language of error messages. The founder's decision on field outlines (§2.3).

## 6. Dependencies

`@axe-core/playwright` 4.14.0 (2026-10-15) and `axe-core` 4.14.0 (2026-10-05, already in the tree through ESLint's
`jsx-a11y` plugin): **MPL-2.0**, development only, never shipped to people's browsers (docs/DEPENDENCIES_AND_BLOCKERS.md).
Playwright's own `toHaveScreenshot` for snapshots (Apache-2.0, already installed).
