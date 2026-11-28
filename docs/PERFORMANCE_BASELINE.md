# Performance baseline (Mission 04)

The founder's rule: fluidity is non-negotiable (a 120 fps feel), a baseline is measured before any change, and a
significant regression is blocking. This page is that baseline: what was measured, how to measure it again, the
numbers, the ten main hotspots with an incremental fix each, and the budgets proposed for the Definition of Done.
**Nothing in the application was changed for it** (only `e2e/perf-baseline.spec.ts` was added).

## 1. Conditions

| | |
|---|---|
| Date | 2026-11-28, 22:32–23:15 UTC |
| Build measured | `.next` BUILD_ID `0qir8Cuyc6PQ5z9BJ2Sco`, built 21:05 UTC = commit **`0fb3792`** (committed 21:06). HEAD moved to `2d1450e` while the runs were going (light-mode tokens in `appearance.css`, `theme.ts`, three labels): those changes are **not** in the measured build |
| Server | Our own `next start` (Next.js 16.4.5, production build, gzip on) on port 3400, `AI_FAKE_PROVIDER=true`; local Supabase (Docker) on the same machine. HTTP/1.1 on localhost: no CDN, no HTTP/2, database latency ≈ 0 |
| Machine | 4 vCPU Intel Xeon @ 2.10 GHz, 16 GB, Linux VM, **no graphics chip**: Chromium draws with SwiftShader (software), so the app marks the device `data-perf="low"` (only affects Atmosphère) |
| Other load | Another agent's browser audit used the same machine (its server on :3000). 1-minute load average 1.1–3.8 at the step boundaries, up to 4.9 seen during the low-end cold loads; recorded per step in the raw results |
| Browser | Chromium 153.0.8010.12 (Playwright 1.64.1), headless, 1440×900, `fr-FR`, default theme (follows the device: light) |
| Profiles | **Desktop**: no throttling. **Low-end**: same window, CPU slowed 4× (`Emulation.setCPUThrottlingRate`) + DevTools' "Fast 3G" network (`Network.emulateNetworkConditions`: 562.5 ms round trip, 1.44 Mbit/s down, 675 kbit/s up) |
| Repetitions | 5 per measurement. Tables give **median / p90** (nearest rank: with 5 runs the p90 is the slowest run, so it carries the machine's noise) |
| Data | The spec's own owner (8 clients, 20 company-memory entries, conversations of 30 and 600 messages seeded like `e2e/perf.spec.ts`, a 50-step workflow, one from the "meeting minutes" template) and its own team account (invited in the database, two-step sign-in set up); 293 companies in the local database |
| Passes | Pass 1 (22:32–22:56): cold loads, both profiles. Pass 2 (22:56–23:15, same build and server): everything else, and the conversation of 30 messages again on the low-end profile (pass 1's copy had received the streaming test's answers; the spec now streams into a conversation of its own) |

## 2. Method (to measure again)

```bash
pnpm build                                    # or reuse .next — note its BUILD_ID
AI_FAKE_PROVIDER=true CRON_SECRET=e2e-cron-secret PORT=3400 pnpm start
PERF_BASELINE=1 E2E_BASE_URL=http://localhost:3400 PLAYWRIGHT_CHROMIUM_PATH=/opt/pw-browsers/chromium \
  PERF_OUT=perf-baseline.json npx playwright test e2e/perf-baseline.spec.ts --trace off
```

- About 40 minutes for both profiles. `PERF_RUNS` (default 5), `PERF_PROFILES` (`desktop,lowend`),
  `PERF_OUT` (default `node_modules/.cache/cendr-e2e/perf-baseline-<label>.json`), `PERF_BASELINE_LABEL`.
  To redo one part: `PERF_STATE_DIR=<dir>` saves the accounts and ids, `PERF_REUSE_STATE=<dir>` reuses them
  (with Playwright's `-g "<test name>"`), `PERF_ONLY_PAGES="Name,Name"` limits the cold loads.
- The JSON holds every sample and, per measurement, `summary` = n / median / p90 / min / max of each number.
  The tables below were made from it (pass 1 for cold loads, pass 2 for the rest).
- The standard config runs `e2e/global-setup.ts`, which resets `platform@demo.local`'s two-step sign-in. When
  other runs share the machine, use a config without `globalSetup` and with its own `outputDir` (as done here),
  and the spec's accounts only.
- Compare a change with two passes on the same machine and the same build type, ideally alternated, and record
  the load average.

**What each number is**

| Number | How |
|---|---|
| Usable | Navigation start → first frame where the page's own content (e.g. `main h1`, the message box and the last answer, the workflow's first step) is visible **and** no loading placeholder (`aria-busy`) is visible |
| TTFB, FCP, LCP, CLS | Navigation Timing `responseStart`; paint entry; last LCP candidate ≈ 1 s after the network is quiet; CLS by session window. HTTP cache cleared before each load (cold) |
| TBT | Σ (long task − 50 ms) after FCP until 1 s after the network is quiet |
| Long frames | Long Animation Frames ≥ 50 ms (blocking time, the two longest scripts, their forced style + layout) |
| JS / requests | Resource Timing of `.js` files and of all requests, **including** the chunks of links Next.js prefetches while the page loads (what a visitor really downloads) |
| Navigation | Click (event time) → first frame where the new path's content is visible without skeleton; "payload complete" = end of the longest RSC (`?_rsc=`) request after the click (on pages that prefetch their own links, it can be one of those); network quiet = last response after the click, then 500 ms of silence. A marker in `window` detects full reloads |
| Event Timing max (INP proxy) | Largest `event` entry (durationThreshold 16) with an `interactionId` during the interaction. Rounded to 8 ms and it includes waiting for the next 60 Hz frame: **16–24 ms is the floor** for anything that paints |
| Input → next frame | Input's timestamp → end of the next rendered frame (rAF, then a message posted after that frame's rendering) |
| Frames | This headless Chromium is locked to 60 Hz (rAF every 16.7 ms; `--disable-frame-rate-limit` and `--disable-gpu-vsync` change nothing), so 120 Hz cannot be observed. Per frame: *missed vsync* = interval > 25 ms; *busy* = main thread still busy from the frame's start until after its rendering (includes tasks queued behind it: an upper bound); *rAF late* = how late the frame's rAF ran (a lower bound). **> 8.33 ms = this frame could not have kept 120 Hz.** Plus CDP `Performance.getMetrics`: main thread busy % with script / style / layout |
| Memory | CDP `HeapProfiler.collectGarbage` ×2, `Runtime.getHeapUsage`, `Memory.getDOMCounters` |
| DOM mutations | MutationObserver on the whole document (React's profiler is not available in production) |

**Limits — read before comparing with real devices.** Software rendering makes raster and compositing slower
than on a real computer; the 60 Hz cap hides how a 120 Hz screen would look; localhost has no CDN, HTTP/2 or
real database latency; the simulated AI has no model latency (time to first token is our own pipeline:
checks, Hide, context, adapter); the low-end profile is an emulation (CPU slowed relative to this Xeon,
network shaped per request over HTTP/1.1); the machine was shared. Real-visitor measurements (field data) do
not exist yet.

## 3. Results

### 3.1 Bundles (build output)

From `.next/diagnostics/route-bundle-stats.json` (first-load chunks per route; gzip level 6 computed here).
No source maps in the build: chunk contents were identified from the strings inside them.

| Route | First-load JS (raw) | gzip | Chunks |
|---|---:|---:|---:|
| Shared by all 58 routes | 640 KB | 196 KB | 14 |
| `/chat`, `/chat/[id]` | 1 753 KB | 535 KB | 29 |
| `/workflows/[id]` | 1 429 KB | 427 KB | 23 |
| `/clients/[id]` | 1 402 KB | 419 KB | 24 |
| `/memory/[spaceId]` · `/memory` | 1 283 · 1 258 KB | 392 · 383 KB | 24 · 23 |
| `/workflows` · `/apps` · `/integrations` · `/clients` · `/` | 1 073–1 202 KB | 320–357 KB | 20–22 |
| `/studio` (and its pages) | 1 000–1 147 KB | 310–353 KB | 20–23 |
| `/admin/*` · `/platform/*` | 791–947 KB | 246–293 KB | 19–22 |
| `/login` | 715 KB | 221 KB | 17 |

| Largest chunks | Raw | gzip | First load of | Contents |
|---|---:|---:|---|---|
| `1lv01can-weur.js` | 252 KB | 66 KB | 17 routes (every member page) | `@supabase/supabase-js` + `@supabase/ssr` (auth, realtime, storage, PostgREST) |
| `0_dhcz-p_enbp.js` | 234 KB | 73 KB | workflow editor | `@xyflow/react` |
| `2yrg0-afy0ki8.js` | 224 KB | 70 KB | all | react-dom + scheduler |
| `0-eozhxjucuoh.js` | 176 KB | 53 KB | chat, client page | react-markdown + remark-gfm + micromark |
| `02fc899bp6q95.js` | 136 KB | 46 KB | 11 routes | `motion` (motion/react) |
| `13ibwpqf8e0ao.js` | 134 KB | 40 KB | chat | chat view and message components (our code) |
| `0yjkgzabdo736.js` | 129 KB | 35 KB | all | Next.js client runtime and router |
| `2xnt_rfoihtqz.js` | 108 KB | 31 KB | 12 routes incl. chat | `zod` v4 (chat: `markdown.tsx` → `render/edit-plan.ts`) |
| `1dl3r_r-vv-06.js` | 61 KB | 19 KB | member pages | member shell: sidebar, clients and chat lists |
| `21_rfxwbxqm5k.js` | 49 KB | 15 KB | 57 routes | `glisse` (liquid glass; also the Switch and the segmented control) |
| `1smybw3oowusw.js` | 36 KB | 11 KB | all | ambient background loader (Waylume shader glue) + appearance |
| lazy: `1zoeeny0zv-f7.js` · `2f6sgxx0iba61.js` / `2_t0wxe2krm2p.js` | 96 · 66 / 66 KB | 28 · 33 / 33 KB | on demand | HyperFrames player · Waylume shaders (Atmosphère) |

Other weight: one stylesheet for every page, 160 KB raw / 27 KB gzip. **The HTML of every page carries the
whole French message catalogue** (`messages/fr.json`, 212 KB): the sign-in page is 229 KB raw / 69 KB gzip,
with our console's and Studio's strings in it (`NextIntlClientProvider` in the root layout inherits all messages).

### 3.2 Cold loads

Median / p90 of 5 loads, ms. Left: desktop; right: low-end. CLS was **0** on every load of every page.

| Page | Usable | TTFB | FCP | LCP | TBT | Longest task | Usable | TTFB | FCP | LCP | TBT | Longest task |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Sign-in | 104 / 257 | 21 / 49 | 120 / 308 | 220 / 360 | 0 / 0 | 0 / 0 | 1 578 / 1 598 | 24 / 34 | 1 604 / 1 612 | 1 804 / 1 824 | 0 / 0 | 0 / 0 |
| Member home | 163 / 169 | 53 / 62 | 164 / 164 | 828 / 832 | 0 / 0 | 0 / 0 | 1 880 / 1 925 | 68 / 170 | 1 660 / 1 692 | 2 568 / 2 644 | 1 / 24 | 67 / 112 |
| New chat | 203 / 206 | 57 / 72 | 180 / 204 | 180 / 204 | 0 / 29 | 0 / 79 | 1 885 / 1 936 | 78 / 92 | 1 624 / 1 680 | 1 908 / 1 952 | 13 / 129 | 58 / 164 |
| Conversation (30 messages) | 474 / 747 | 64 / 144 | 264 / 356 | 804 / 1 120 | 129 / 183 | 179 / 233 | 1 982 / 2 017 | 101 / 142 | 1 644 / 1 700 | **7 624 / 7 904** | 262 / 361 | 171 / 227 |
| Conversation (600 messages) | 562 / 615 | 75 / 92 | 208 / 248 | 920 / 968 | 124 / 207 | 174 / 257 | 2 000 / 2 105 | 98 / 159 | 1 624 / 1 672 | 2 404 / 2 500 | 315 / 551 | 211 / 396 |
| Conscience | 155 / 300 | 51 / 67 | 192 / 216 | 636 / 760 | 0 / 8 | 0 / 56 | 1 906 / 1 958 | 69 / 135 | 1 620 / 1 652 | 2 380 / 2 436 | 26 / 40 | 68 / 77 |
| Clients | 149 / 259 | 42 / 55 | 136 / 272 | 556 / 612 | 0 / 0 | 0 / 52 | 1 641 / 1 915 | 60 / 65 | 1 636 / 1 660 | 1 832 / 2 376 | 14 / 33 | 64 / 83 |
| Applis | 176 / 197 | 49 / 51 | 144 / 200 | 616 / 668 | 0 / 0 | 0 / 0 | 1 890 / 1 946 | 78 / 160 | 1 604 / 1 680 | 2 388 / 2 456 | 10 / 54 | 77 / 82 |
| Plugins | 150 / 280 | 41 / 46 | 148 / 156 | 612 / 636 | 0 / 0 | 0 / 0 | 1 642 / 1 884 | 66 / 77 | 1 644 / 1 644 | 1 872 / 2 380 | 0 / 43 | 50 / 87 |
| Workflows home | 158 / 172 | 38 / 45 | 136 / 184 | 244 / 572 | 0 / 0 | 0 / 0 | 1 623 / 1 661 | 73 / 82 | 1 640 / 1 696 | 1 832 / 1 840 | 21 / 73 | 72 / 95 |
| Workflow editor (template) | 340 / 395 | 44 / 54 | 168 / 188 | 168 / 188 | 0 / 6 | 0 / 56 | **6 530 / 6 618** | 77 / 155 | 1 672 / 1 704 | 1 972 / 2 020 | 150 / 294 | 186 / 311 |
| Workflow editor (50 steps) | 388 / 428 | 40 / 48 | 184 / 196 | 184 / 408 | 2 / 10 | 52 / 60 | **7 058 / 7 091** | 106 / 154 | 1 688 / 1 928 | 2 012 / 2 196 | 483 / 638 | 330 / 394 |
| Admin overview | 119 / 390 | 32 / 35 | 132 / 148 | 180 / 824 | 0 / 0 | 0 / 0 | 1 909 / 1 957 | 58 / 70 | 1 628 / 1 664 | 2 364 / 2 404 | 0 / 0 | 0 / 66 |
| Admin usage | 187 / 409 | 39 / 54 | 168 / 188 | 212 / 860 | 0 / 0 | 0 / 0 | 1 956 / 2 014 | 46 / 171 | 1 620 / 1 664 | 2 440 / 2 540 | 39 / 147 | 73 / 134 |
| Console home | 403 / 430 | 30 / 31 | 112 / 128 | 932 / 960 | 0 / 0 | 0 / 0 | 1 914 / 1 964 | 45 / 58 | 1 612 / 1 652 | 2 448 / 2 484 | 4 / 41 | 54 / 79 |
| Console companies (293) | 434 / 459 | 31 / 36 | 128 / 132 | 932 / 972 | 224 / 284 | 274 / 334 | 1 989 / 2 058 | 52 / 73 | 1 608 / 1 620 | 2 544 / 2 632 | **1 099 / 1 207** | **1 023 / 1 149** |
| Studio overview | 217 / 426 | 56 / 76 | 208 / 260 | 296 / 948 | 0 / 0 | 0 / 0 | 1 710 / 2 011 | 60 / 102 | 1 660 / 1 700 | 1 900 / 2 484 | 7 / 105 | 76 / 130 |

Weight (identical on both profiles, medians):

| Page | JS transferred (KB) | JS decoded (KB) | JS files | HTML transferred / decoded (KB) | Requests | DOM nodes | Long frames ≥ 50 ms, desktop / low-end (blocking ms) |
|---|---:|---:|---:|---:|---:|---:|---:|
| Sign-in | 227 | 716 | 17 | 68 / 224 | 25 | 93 | 1 (0) / 1 (0) |
| Member home | 342 | 1 118 | 20 | 74 / 266 | 60 | 322 | 1 (0) / 2 (54) |
| New chat | 563 | 1 805 | 30 | 75 / 261 | 61 | 292 | 1 (0) / 4 (36) |
| Conversation (30 messages) | 563 | 1 805 | 30 | 82 / 475 | 63 | 1 541 | 2 (131) / 7 (310) |
| Conversation (600 messages) | 563 | 1 805 | 30 | 102 / 969 | 63 | 1 979 | 2 (126) / 8 (367) |
| Conscience | 406 | 1 302 | 23 | 80 / 292 | 67 | 453 | 1 (0) / 3 (78) |
| Clients | 347 | 1 130 | 22 | 72 / 260 | 55 | 372 | 0 (0) / 2 (38) |
| Applis | 345 | 1 127 | 21 | 76 / 299 | 65 | 595 | 1 (0) / 3 (63) |
| Plugins | 353 | 1 150 | 22 | 74 / 259 | 53 | 284 | 1 (0) / 2 (15) |
| Workflows home | 383 | 1 254 | 23 | 73 / 253 | 57 | 297 | 0 (0) / 2 (41) |
| Workflow editor (template) | 454 | 1 481 | 24 | 76 / 272 | 58 | 451 | 2 (0) / 4 (208) |
| Workflow editor (50 steps) | 454 | 1 481 | 24 | 77 / 280 | 58 | 1 563 | 2 (48) / 7 (590) |
| Admin overview | 348 | 1 136 | 21 | 72 / 252 | 49 | 269 | 1 (0) / 1 (8) |
| Admin usage | 392 | 1 277 | 24 | 78 / 270 | 52 | 382 | 1 (0) / 5 (74) |
| Console home | 340 | 1 065 | 22 | 78 / 286 | 57 | 435 | 1 (0) / 3 (14) |
| Console companies | 353 | 1 101 | 24 | 94 / 558 | 58 | 1 626 | 1 (230) / 5 (1 148) |
| Studio overview | 353 | 1 105 | 23 | 73 / 260 | 37 | 315 | 2 (0) / 3 (33) |

Notes. On the low-end profile FCP is ≈ 1.6 s on **every** page: three round trips of 562 ms (document, its
67–102 KB, the render-blocking stylesheet) — the network, not the page. The conversation's 7.6 s LCP is the
jump to the latest message after hydration (§4, item 5). On conversations, one 140–250 ms task (react-dom,
LoAF) hydrates the timeline on desktop; on the low-end profile the zod chunk's evaluation alone appears in long frames at 22–169 ms.

**LCP and the page entrance** (desktop, pass 2): the same cold loads with `prefers-reduced-motion: reduce`,
where the CSS entrances (opacity 0 → 1, docs/MOTION.md) do not play.

| Page | FCP | LCP | LCP with reduced motion | LCP element |
|---|---:|---:|---:|---|
| Member home | 204 / 256 | 868 / 920 | **232** / 424 | a card's description (`motion-stagger`) |
| Conscience | 184 / 216 | 636 / 796 | **276** / 400 | the page description |
| Applis | 172 / 196 | 640 / 660 | **224** / 240 | the page description |
| Clients | 152 / 188 | 220 / 628 | 164 / 404 | the page description |
| Admin overview | 144 / 156 | 180 / 876 | 204 / 452 | the page description |

### 3.3 Client-side navigation (sidebar)

Each run starts with a full load (the router's cache empty), clicks through the menu, then goes through the same
pages again at once ("revisit": pages seen < 30 s ago are kept, `staleTimes.dynamic = 30`). **No full reload in
140 navigations per profile.** Median / p90, ms from the click.

| Step | Desktop: content visible | Payload complete | Network quiet | Revisit | Low-end: content visible | Payload complete | Revisit |
|---|---:|---:|---:|---:|---:|---:|---:|
| Home → Conscience | 331 / 343 | 73 | 410 / 420 | 37 / 43 | 826 / 1 874 | 652 | 169 / 203 |
| → Applis | 332 / 357 | 455¹ | 520 / 585 | 33 / 42 | 758 / 1 328 | 1 996¹ | 164 / 266 |
| → Plugins | 329 / 335 | 40 | 329 / 335 | 32 / 39 | 705 / 1 315 | 626 | 134 / 142 |
| → Workflows | 330 / 338 | 36 | 364 / 372 | 32 / 39 | 702 / 1 520 | 636 | 152 / 243 |
| → Clients | 330 / 330 | 31 | 358 / 362 | 30 / 32 | 709 / 1 294 | 1 320¹ | 113 / 215 |
| → New chat | 334 / 342 | 58 | 334 / 342 | 33 / 35 | 830 / 2 372 | 643 | 171 / 206 |
| → Conversation (30) | 415 / 441 | 247 | 415 / 441 | 112 / 119 | 1 501 / 1 532 | 662 | 645 / 818 |
| → Conversation (600) | 368 / 382 | 183 | 368 / 382 | 140 / 156 | 1 460 / 1 504 | 770 | 970 / 1 224 |
| → Home | 43 / 48 | — | 51 / 58 | 42 / 51 | 322 / 664 | — | 679 / 704 |
| Home → Admin overview | 350 / 351 | 63 | 350 / 351 | — | 672 / 1 347 | 800 | — |
| → Admin usage | 337 / 346 | 49 | 337 / 346 | — | 778 / 1 393 | 644 | — |
| Console home → Companies | 621 / 626 | 92 | 621 / 626 | 274 / 399 | 2 535 / 3 051 | 752 | 1 543 / 1 613 |
| → Studio overview | 104 / 173 | 127 | 138 / 196 | 80 / 97 | 832 / 1 504 | 1 106 | 516 / 591 |
| → Workspace (switch) | 308 / 380 | — | 320 / 400 | 290 / 339 | 1 654 / 1 784 | — | 1 198 / 1 374 |
| → Console home | 68 / 98 | — | 81 / 103 | 58 / 62 | 404 / 476 | — | 330 / 401 |

¹ A prefetch made by the new page, not the page's own payload. The skeleton (`loading.tsx`) showed on 5/5 first
visits of every step with a skeleton; a DOM trace of Home → Conscience: skeleton at 47 ms, payload complete at
~60 ms, content at 341 ms (§4, item 3). Low-end "network quiet" after Conscience, Applis and Admin overview is
3.1–3.7 s: the 16–24 link prefetches of the new page over Fast 3G.

### 3.4 Interactions

On the conversation of 30 messages (about 1 550 elements), Conscience's company memory and Settings → Appearance.
Median / p90, ms.

| Interaction | Desktop: Event Timing max | Desktop: input → next frame | Low-end: Event Timing max | Low-end: input → next frame | Low-end: the long frame (first run) |
|---|---:|---:|---:|---:|---|
| Model picker (open) | 64 / 80 | 53 / 66 | **352 / 432** | 345 / 429 | pointerdown handler (react-dom) 336 ms, of which **forced style + layout 228 ms** |
| "+" menu (open) | 56 / 64 | 54 / 57 | **288 / 360** | 294 / 359 | pointerdown 252 ms, forced style + layout 187 ms |
| Hide modes menu (open) | 48 / 80 | 46 / 75 | **288 / 320** | 286 / 318 | pointerdown 258 ms, forced style + layout 222 ms |
| Search dialog (open) | 40 / 56 | 35 / 52 | 200 / 264 | 203 / 272 | click 51 ms + rendering |
| Sidebar fold | 32 / 40 | 25 / 33 | 136 / 200 | 134 / 206 | click 122 ms, forced style + layout 94 ms |
| Typing 100 characters (40 ms apart) | 32 / 32 | per key 11.5 (p90 17.9) | 64 / 88 | per key 30.9 (p90 44.0, max 82.3) | 5.1 DOM mutations per key (both); frames busy > 8.33 ms: 44 % (desktop 1.7 %) |
| Conscience tab switch | 24 / 24 | 15 / 19 | 64 / 104 | 47 / 137 | click 51 ms, forced style + layout 17 ms |
| Theme toggle (Clair → Sombre) | 40 / 56 | 36 / 46 | 176 / 208 | 177 / 209 | `glisse` pointerup 113 ms, forced style + layout 82 ms; then the server action: saved after 145 ms desktop / 1.18 s low-end |

Desktop pass 1 gave the same picture (menus 48–64 ms; forced style + layout 33–54 ms of each menu's
pointerdown). A probe on a conversation of 40 messages (1 975 elements) shows where forced style comes from:

| Change on the page, then one layout read | Desktop | CPU 4× |
|---|---:|---:|
| `body { pointer-events: none }` (what a modal Radix menu sets while open) | 15.2 ms | 56.6 ms |
| `html[data-sidebar]` toggled (what the sidebar fold sets) | 18.3 ms | 79.8 ms |
| `body { overflow: hidden }` (scroll lock) · `aria-hidden` on body's children | 0.2 · 0.1 ms | 0.3 · 0.1 ms |

### 3.5 Streaming an answer (simulated provider: one word every 8 ms, ~540 characters)

| Metric (median / p90 of 5 answers) | Desktop, 30 messages | Low-end, 30 messages | Desktop, 600 messages (40 shown) | Desktop, new chat |
|---|---:|---:|---:|---:|
| Time to first token (ms) | 222 / 250 | 771 / 779 | 346 / 355 | 242 / 305 |
| First → last character on screen (ms) | 701 / 707 | 460 / 596 | 714 / 752 | 723 / 763 |
| Visible text updates per second | 59.4 / 62.2 | **8.7 / 10.4** | 39.9 / 43.9 | 60.9 / 62.2 |
| Main thread busy, click → end (%) | **82.8** / 84.6 | **83.0** / 84.4 | 80.3 / 83.5 | 75.0 / 80.4 |
| … script / style / layout (ms) | 680 / 18 / 15 | 808 / 67 / 24 | 726 / 23 / 15 | 533 / 28 / 24 |
| Frames that missed a 60 Hz vsync (%) | 1.3 / 7.7 | 13.7 / 19.2 | 23.2 / 27.1 | 0.0 / 3.6 |
| Frames busy > 8.33 ms (%) | 59.3 / 60.8 | 37.7 / 40.7 | 50.7 / 52.0 | 29.3 / 54.2 |
| Frames busy > 16.7 ms (%) | **57.1** / 59.5 | 17.3 / 26.4 | 47.1 / 49.3 | **12.2** / 16.9 |
| Frames whose rAF ran > 8.33 ms late (%) | 46.9 / 59.5 | 18.5 / 20.8 | 48.6 / 49.3 | 13.4 / 18.1 |
| Worst frame (ms) | 47 / 67 | 428 / 437 | 95 / 122 | 38 / 66 |
| Long tasks during the answer (ms) | 0 / 67 | **851** / 899 | 60 / 128 | 0 / 0 |
| DOM mutations | 302 / 326 | 142 / 146 | 273 / 292 | 389 / 443 |
| Heap after GC, before → after 5 answers (MB) | 13.7 → 18.3 | 15.4 → 19.9 | 15.3 → 20.2 | 8.4 → 14.1 |

The same answer costs 12 % of frames over 16.7 ms in an empty chat and 57 % with 30 messages on screen: the
cost grows with what is already displayed. On the low-end profile the text arrives in ~9 clumps per second.

### 3.6 Frame budget during animations

| Scenario | Profile | Missed 60 Hz vsync | Frames busy > 8.33 ms | Frames busy > 16.7 ms | Busy p90 / worst (ms) | rAF late > 8.33 ms | Main thread busy % (script / style / layout ms) |
|---|---|---:|---:|---:|---:|---:|---:|
| Idle conversation (1 s, reference) | desktop | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 0.8 / 1.2 | 0.0 / 0.0 | 1.5 (5 / 0 / 0) |
| | low-end | 0.0 / 0.0 | 0.0 / 0.0 | 0.0 / 0.0 | 2.1 / 7.1 | 0.0 / 0.0 | 5.1 (16 / 0 / 0) |
| Sidebar fold / unfold (600 ms each) | desktop | 0.0 / 0.0 | 2.5 / 4.8 | 0.0 / 2.5 | 3.6 / 14.1 | 2.5 / 2.5 | 15.6 (16 / 19 / 4) |
| | low-end | 4.9 / 9.8 | 51.1 / 64.3 | 21.3 / 33.3 | 33.3 / 155.7 | 10.6 / 32.6 | 54.0 (80 / 93 / 18) |
| Page entrance: Conscience → Home (click → content + 600 ms) | desktop | 0.0 / 2.4 | 2.3 / 3.3 | 0.0 / 2.3 | 2.7 / 11.7 | 0.0 / 2.3 | 17.4 (41 / 55 / 5) |
| | low-end | 5.8 / 8.2 | 75.0 / 85.7 | 28.8 / 38.5 | 34.2 / 114.9 | 16.0 / 32.0 | 52.6 (213 / **362** / 24) |
| Workflow canvas, 50 steps: pan 320 px + 12 wheel zooms | desktop | 0.0 / 0.0 | 0.0 / 1.9 | 0.0 / 0.0 | 5.3 / 7.3 | 0.0 / 0.0 | 15.6 (66 / 11 / 6) |
| | low-end | 3.0 / 9.5 | 48.8 / 55.2 | 34.2 / 36.6 | 31.8 / 44.5 | 40.8 / 44.8 | 56.3 (**340** / 71 / 42) |
| AnimatedNumber change (click + 900 ms) | desktop | 0.0 / 0.0 | 0.0 / 1.7 | 0.0 / 0.0 | 2.5 / 4.5 | 0.0 / 1.7 | 10.4 (9 / 39 / 2) |
| | low-end | 3.4 / 3.4 | 40.0 / 41.7 | 5.0 / 10.2 | 13.1 / 59.2 | 3.4 / 6.8 | 44.1 (40 / 190 / 10) |

On desktop every animation keeps the 60 Hz frame and stays under 8.33 ms in ≥ 95 % of frames. On the low-end
profile, the sidebar fold, the page entrance and the canvas spend half of their frames over 8.33 ms.

### 3.7 Memory (desktop, after forced garbage collection)

| After | JS heap used (MB) | DOM nodes | JS event listeners | Documents |
|---|---:|---:|---:|---:|
| Home loaded | 6.4 | 439 | 415 | 1 |
| 10 pages (sidebar) | 12.5 | 849 | 488 | 1 |
| 20 pages | 13.2 | 849 | 488 | 1 |
| 30 pages | 13.4 | 849 | 488 | 1 |

No leak signal: after the first tour (code and the router's cache loaded) the heap grows 0.9 MB over 20 more
pages, with the same DOM nodes and listeners. Five streamed answers add 4.5–5.7 MB and ~600 nodes (ten new
messages on screen): about 0.9 MB per answer, to watch on long sessions, not a leak by itself.

## 4. Top 10 hotspots (ranked), each with an incremental fix

Ranked by what a person feels (frames lost on frequent actions first), then by how many pages it touches.
Each fix is small and measurable with the spec; none is a rewrite.

1. **Opening a menu in the message box costs 3–4 frames on desktop and is "poor" on the slow profile.**
   Model picker, "+" and Hide menus: input → next frame 46–54 ms desktop, 286–345 ms low-end (Event Timing
   288–352 ms, over the 200 ms "good" line). LoAF: the pointerdown handler spends 33–54 ms (desktop) /
   163–228 ms (low-end) in *forced* style and layout. The probe shows one cause: a modal Radix menu sets
   `pointer-events: none` on `<body>`, which restyles the whole page (15 / 57 ms alone on a 40-message conversation).
   *Fix:* `modal={false}` on these `DropdownMenu`s (they need no focus trap or outside-click lock), then
   re-measure; if forced layout remains, find the read (positioning after the portal mounts) with LoAF.

2. **Streaming saturates the main thread, and more so as the conversation grows.** 83 % busy, script-bound
   (680 ms of ~820 ms); 57 % of frames busy > 16.7 ms with 30 messages vs 12 % in an empty chat; 23 % missed
   vsyncs and a 95 ms worst frame with 40 messages shown; low-end: 851 ms of long tasks per answer, text in
   ~9 clumps a second. In `chat-view.tsx` every stream line calls `setMessages`, `ChatTimeline` re-renders every
   `MessageItem` (not memoised), the answer's whole Markdown is parsed again, and an effect reads
   `scrollHeight` after each update. *Fix, in this order:* (a) gather deltas in a ref and apply them once per
   animation frame; (b) `React.memo` on `MessageItem` with stable callbacks, so only the live answer renders;
   (c) keep the stick-to-bottom in that same frame (or a bottom sentinel) instead of a layout read per update;
   (d) later, memoise the finished Markdown blocks and parse only the last one.

3. **Every first visit to a page waits ~300 ms that the server does not need.** First navigations show the
   `loading.tsx` skeleton and take 329–350 ms on desktop (700–830 ms low-end) although the page's payload is
   complete after ~30–75 ms; revisits take 30–40 ms. React 19.3 reveals content that replaces a Suspense
   fallback no sooner than 300 ms after the fallback appeared (`react-dom-client.production.js`:
   `globalMostRecentFallbackTime + 300`). *Fix:* remove `loading.tsx` where the payload is usually fast (member
   pages, admin, our console), keep a skeleton only on routes measured slower; measure each route before/after.

4. **The page entrance hides the largest text, so LCP waits for the animation.** LCP 636–868 ms vs FCP
   172–204 ms on Member home, Conscience, Applis; with reduced motion LCP is 224–276 ms. The LCP element is the
   page description or a card fading from opacity 0 (`.motion-page`, `.motion-stagger`). *Fix:* let the page
   header (title and description) enter with the 6 px rise only, or not at all, and keep the opacity stagger
   for the blocks below; update docs/MOTION.md (principle 6) accordingly.

5. **A conversation opens at its oldest visible message, then jumps.** The server's HTML is at the top of the
   timeline; the scroll to the newest message is an effect that runs after hydration: LCP 804–920 ms vs FCP
   208–264 ms on desktop, **7.6 s** on the low-end profile (load ends at 6.6 s). Hydrating 30–40 answers is one
   140–250 ms task (desktop); TBT 89–129 ms desktop, 262–315 ms low-end. *Fix:* anchor the timeline to the
   bottom without JavaScript (e.g. `flex-direction: column-reverse` on the scroll container, or an inline script
   right after it), and open on the latest 20 messages instead of 40 (the "earlier messages" button exists).

6. **Member pages download code before it is needed.** The Supabase browser client (252 KB raw / 66 KB gzip)
   is in the first load of all 17 member routes for one real-time subscription
   (`use-my-conversations-realtime.ts`, mounted by the member layout); the chat also loads `zod` (108 / 31 KB)
   only because `markdown.tsx` imports the video edit-plan schema — on the slow CPU that chunk's evaluation
   alone shows up at 22–169 ms in the page's long frames. Chat: 563 KB transferred, 1.8 MB decoded, 30 files. *Fix:* `await
   import("@/lib/supabase/client")` inside the effect; load `EditPlanView` and its schema with `next/dynamic`
   only when an edit plan block appears. Expected: about 66 KB gzip out of the first load of every member page (fetched once the page is usable) and 31 KB out of the chat's.

7. **Every HTML page carries the full message catalogue.** 212 KB of `fr.json` inlined: sign-in HTML 229 KB
   raw / 69 KB gzip, other pages 72–102 KB transferred; on Fast 3G every page's FCP is ≈ 1.6 s, mostly the
   document and the stylesheet. *Fix:* give `NextIntlClientProvider` only the namespaces client components use
   (`messages={pick(messages, [...])}`), one provider per layout (auth, member, admin, console/Studio).
   Expected: most of the ~60 KB gzip per document.

8. **The shell's own controls restyle the whole document.** Sidebar fold: `html[data-sidebar]` changes and
   `use-sidebar-fold.ts` reads layout before and after (probe: 18 ms desktop / 80 ms at 4×; low-end click
   134 ms, then 51 % of frames busy > 8.33 ms during the slide). Theme toggle: `glisse`'s segmented control
   forces 82–109 ms of style and layout on pointerup (low-end), then `setAppearance` sets cookies and calls
   `revalidatePath("/", "layout")` — the whole app is rendered again and the router's cache is emptied (server
   saved after 145 ms desktop / 1.18 s low-end). *Fix:* put the fold attribute on the shell element rather than
   `<html>` and compute the slide from the known widths (no reads); write the theme cookie in the browser like
   the sidebar and glass tone already do, without the server action.

9. **Our console's companies list is heavy to draw.** TBT 224 ms desktop / 1.1 s low-end, longest task
   274 ms / 1.0 s; the client navigation takes 621 ms (2.5 s low-end) and still 274 ms (1.5 s) from the router's
   cache — render cost, not server. Each of the 50 rows mounts a Radix `Select` (with its hidden native select),
   a `Tooltip` and buttons. *Fix:* show the plan as a plain button that mounts the `Select` on first use,
   tooltips on demand, 25 rows at first.

10. **The workflow editor on a slow device.** Usable after 6.5–7.1 s on the low-end profile (0.34–0.39 s on
    desktop): steps appear only once React Flow (234 KB / 73 KB gzip) and the page's code have arrived and run;
    TBT 150–483 ms. Panning and zooming 50 steps: 49 % of frames busy > 8.33 ms, script-bound (340 ms) on the
    slow CPU, fine on desktop. *Fix:* prefetch the editor's chunk when a workflow card is hovered in the list,
    draw a static preview of the steps from their positions until the canvas is ready, and keep custom nodes
    memoised (check with the frames test).

Also seen, smaller: typing on the slow profile costs 31 ms per key (p90 44 ms) and 44 % of frames over
8.33 ms — the 2 000-line `ChatView` renders on each key (`ChatTimeline` is memoised); `glisse` (49 KB) and the
ambient loader (36 KB) are in the first load of every route although liquid glass and the moving background
belong to Atmosphère; the scheme script creates a WebGL context before the first paint once per tab (≈ 10 ms
here) to detect software rendering.

## 5. Proposed regression budgets (Definition of Done)

Measured with `e2e/perf-baseline.spec.ts` on this machine class, 5 runs, medians, compared with this baseline.
**A change is blocking** when it exceeds a budget below, or worsens a median by more than 20 %; it must be
explained when it worsens a median by more than 10 % and more than the noise floor (20 ms for times, 2 points for
frame percentages, 5 KB gzip for code). Confirm any regression with a second pass before acting on it. The
"target" column is where the fixes of §4 should take us; budgets tighten when a target is reached.

| Area | Metric (median) | Budget now (blocking) | Target |
|---|---|---|---|
| Cold load, desktop | LCP, every page in §3.2 | ≤ 1.0 s | ≤ 0.5 s |
| | FCP | ≤ 300 ms | ≤ 250 ms |
| | TBT | ≤ 50 ms; conversations ≤ 150 ms; console companies ≤ 250 ms | ≤ 50 ms everywhere |
| | CLS | ≤ 0.02 | 0 |
| Cold load, low-end | LCP | ≤ 2.8 s (conversations ≤ 8 s until item 5) | ≤ 2.5 s |
| | Usable | ≤ 2.2 s (workflow editor ≤ 7.5 s until item 10) | ≤ 2.0 s; editor ≤ 3 s |
| | TBT | ≤ 100 ms; conversations ≤ 400 ms; workflow editor ≤ 550 ms; companies ≤ 1.25 s | ≤ 200 ms everywhere |
| Code | JS transferred, cold (gzip, incl. prefetch; deterministic, so any growth over 5 KB is explained in the change) | sign-in ≤ 240 KB; member pages ≤ 425 KB; chat ≤ 590 KB; workflow editor ≤ 475 KB; admin / console / Studio ≤ 410 KB | member pages ≤ 300 KB; chat ≤ 480 KB |
| | First-load JS shared by all routes (build) | ≤ 205 KB gzip | ≤ 170 KB |
| | HTML document transferred | ≤ 105 KB | ≤ 30 KB (item 7) |
| Navigation | Content visible, first visit, desktop | ≤ 450 ms (companies ≤ 700 ms) | ≤ 150 ms (item 3) |
| | Revisit (< 30 s), desktop | ≤ 100 ms; conversations ≤ 200 ms; companies ≤ 350 ms | ≤ 100 ms everywhere |
| | Full reloads | 0 | 0 |
| Interactions | Event Timing max, desktop, every interaction in §3.4 | ≤ 100 ms | ≤ 33 ms (2 frames) |
| | Event Timing max, low-end | ≤ 400 ms | ≤ 200 ms ("good" INP) |
| | Typing, input → next frame per key | desktop p90 ≤ 20 ms; low-end median ≤ 35 ms | low-end ≤ 17 ms |
| Frames, desktop | Sidebar fold, page entrance, AnimatedNumber, canvas pan/zoom | missed vsync 0 %; frames busy > 8.33 ms ≤ 5 % | ≤ 2 % |
| Frames, low-end | Same scenarios: frames busy > 16.7 ms | ≤ 40 % | ≤ 10 % |
| Streaming, desktop | Frames busy > 16.7 ms (30 messages) | ≤ 60 % | ≤ 10 % (item 2) |
| | Long tasks during an answer | 0 ms (median) | 0 ms |
| | Time to first token (simulated provider) | ≤ 300 ms (600 messages ≤ 400 ms) | ≤ 200 ms |
| Streaming, low-end | Long tasks during an answer | ≤ 1 000 ms | ≤ 200 ms |
| Memory | Heap after 30 pages vs after 10 | ≤ 1.2× with equal DOM nodes and listeners | same |
| | Heap per streamed answer (after GC) | ≤ 1.5 MB | ≤ 1 MB |

A feature is not done until the spec has been run on the pages it touches and these budgets hold; new screens
get a row in the spec (cold load, and the interactions and animations they add).

## 6. Raw data

Pass 1 and pass 2 results (every sample, the summaries, the load average per step) were written by the spec to
the session's scratch folder and are not kept in the repository; running the commands of §2 writes the same
JSON for any later comparison.
