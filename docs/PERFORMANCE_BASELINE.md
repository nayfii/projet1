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

### 3.8 Tokens and prompt caching (Missions 09–10, 2026-11-29)

A fixed set of chat turns through the real turn (database, RLS, memory with 8 entries, Who Can Help) with the
simulated provider, before (commit 58b20ce) and after Missions 09–10, same machine:
`MEASURE_TOKENS=1 MEASURE_OUT=<file> npx vitest run --project integration tests/integration/token-measure.test.ts`
(`MEASURE_SCENARIOS=new,30` to alternate quick runs). Scenarios: 8 new client-linked conversations (one question
each); a conversation of 30 messages, then 8 questions; 600 and 1,200 messages (more than one turn reads: 500
messages), then 8 questions. Input tokens are estimated like the simulated provider (3.5 characters a token).
The simulated provider has **no real cache**: the harness computes two simulated ones from what was sent —
"automatic" (OpenAI / Gemini: the longest prefix already sent by the same company, from 1,024 tokens, steps of
128) and "marks" (Anthropic: a prefix ending at a cache mark of an earlier request). They measure how
cache-friendly the order is, not a bill; real cached counts come from the providers (`cached_input_tokens`, our
console's per-model card) once real keys are used. **Answer quality cannot be measured without real keys.**

| 8 answers per scenario | Input tokens per answer (median) | Read from cache, automatic (% of input after the first answer) | Read from cache, Anthropic marks | Input not read from cache, total (marks; summaries included) | Summary calls (their input) |
|---|---:|---:|---:|---:|---:|
| New conversations — before → after | 2,324 → 2,469 | 91.6 → 91.4 % (across conversations) | 0 → 65 % | 18,555 → 8,508 | 0 |
| 30 messages | 5,004 → 5,149 | 55.4 → 80.8 % | 0 → 82.7 % | 40,225 → 9,524 (−76 %) | 0 |
| 600 messages | 40,718 → 32,459 | 5.2 → 86.1 % | 0 → 86.3 % | 325,695 → 88,628 (−73 %) | 0 → 1 (18,202) |
| 1,200 messages | 40,919 → 34,292 | 5.2 → 37.0 % | 0 → 37.3 % | 327,303 → 260,484 (−20 %) | 0 → 4 (74,308) |

- The stable system prompt is now cached from the second turn; before, the passages in it changed at every turn
  and only its first ~2,000 tokens could be reused. Each answer carries ~145 tokens more (the section that says
  what the turn's context is, and its title line). Output unchanged (simulated answers).
- Long conversations: the summary folds the oldest 40 % of what was given, so the history after it fits with
  room and the prompt's beginning stays the same for many turns. With 1,200 messages the summary first catches
  up (4 background calls of ≤ 60,000 characters in these 8 turns), so the gain starts later; the summaries' input
  is counted in the total above.
- Time to first token, server side (`stages.first_token`), alternated runs (3 × new and 30, 2 × 600 and 1,200;
  medians of the runs' medians), load average 2–3: new 169 → 157 ms, 30 messages 202 → 195 ms, 600 messages
  714 → 717 ms, 1,200 messages 1,165 → 1,155 ms — unchanged within noise (the simulated provider has no
  prefill time, so a real cache's speed-up does not show here). The 600 / 1,200-message times are the
  `messages` RLS cost per row (R6, Mission 28), the same before and after.
- In the browser (`e2e/perf-baseline.spec.ts`, "data:" and "streaming:", desktop, `PERF_RUNS=3`, alternated
  twice; production builds of 58b20ce and of the whole tree with these missions — which also holds the parallel
  front-end work, so only the time to first token is read here): new chat 196 / 232 → 213 / 245 ms, conversation
  of 600 messages 400 / 364 → 378 / 345 ms — within noise and inside the budgets (≤ 300 ms; 600 messages ≤ 400 ms).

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

## 7. After Mission 28 pass 1 (2026-11-29)

Hotspots 1–7 of §4 fixed one by one, each measured with `e2e/perf-baseline.spec.ts` on this machine (4 vCPU,
SwiftShader, shared with two other agents' builds and test runs: load average 1.3–9 during the runs, recorded
per step in the JSON). Each step was a production build of **HEAD + the hotspots done so far** (cumulative),
measured back to back with a build of HEAD on the same port (`next start` :3950, `AI_FAKE_PROVIDER=true`),
5 runs, medians (p90 where noted). HEAD moved during the work (`fd79a71` → `58b20ce`, Mission 08: server-side
only, none of these files): steps 1–3 are compared with `fd79a71`, steps 4–7 and the final pass with
`58b20ce`. The final pass (§7.8) is the whole spec, after then before, alternated.

### 7.1 Item 1 — composer menus (model picker, "+", Hide modes)

*Change*: `modal={false}` on the three `DropdownMenu`s (`model-picker.tsx`, the "+" menu in `chat-view.tsx`,
`hide-composer.tsx`). A modal Radix menu sets `pointer-events: none` on `<body>`, which restyled the whole
conversation on open. Keyboard and focus are unchanged (focus moves into the menu, arrows, Escape gives it back
to the trigger, Tab does not leave the menu); a click outside closes the menu and also reaches what it clicked.

| Interactions, conversation of 30 messages (Event Timing max / input → next frame, median) | Before (`fd79a71`) | After step 1 |
|---|---:|---:|
| Model picker, desktop | 88 / 76 ms | **40 / 25 ms** |
| "+" menu, desktop | 88 / 72 ms | **24 / 16 ms** |
| Hide modes menu, desktop | 48 / 44 ms | **24 / 15 ms** |
| Model picker, CPU 4× + Fast 3G | 304 / 298 ms | **80 / 77 ms** |
| "+" menu, low-end | 224 / 227 ms | **80 / 105 ms** |
| Hide modes menu, low-end | 248 / 246 ms | **72 / 80 ms** |

Low-end long frame of the model picker's pointerdown: 336 ms (forced style + layout 228 ms) → 122 ms (25 ms).
The other interactions (search dialog, sidebar fold, typing, tab switch, theme) did not move beyond noise.

### 7.2 Item 2 — streaming

*Change* (`chat-view.tsx`, `message-item.tsx`): (a) the answer's words are gathered and drawn at most once per
animation frame, inside the frame (`flushSync` in `requestAnimationFrame`); a slow device gets as much free time
again as a draw cost before the next one (the text still flows, the page stays responsive); any other event
draws what is waiting first, so the text is complete before the answer changes state; (b) each message is a
memoised `TimelineRow` with stable props (the message object is replaced only when it changes, the actions
object never; the files list stays the same while only text changes), so only the live answer is drawn again;
(c) "an answer is being written" reaches the Confronter buttons through a context (`TimelineBusyContext`), so
the start and end of an answer redraw those buttons, not every message; (d) the stick-to-bottom no longer reads
layout (item 5: the scroller is anchored by CSS). Finished answers' Markdown was already memoised: with (b) they
are not even visited. Same text, same order, same look.

| Streamed answer (~540 characters), median | HEAD | After step 2 (back to back, `fd79a71`) | After step 5 (+ item 5, `58b20ce`) |
|---|---:|---:|---:|
| Desktop, 30 messages: frames busy > 16.7 ms | 51.9 % (55.3 % on `58b20ce`) | **3.6 %** | **3.4 %** |
| … frames busy > 8.33 ms | 53.1 % | 18.0 % | 29.8 % |
| … main thread busy (script ms) | 79.7 % (712) | 45.4 % (283) | 48.6 % (288) |
| … missed 60 Hz vsync / worst frame | 7.8 % / 66 ms | 2.2 % / 54 ms | 0 % / 30 ms |
| Desktop, 600 messages: frames > 16.7 ms / missed vsync / worst | 45.1 % / 23.9 % / 100 ms | 2.3 % / 2.3 % / 51 ms | 5.4 % / 1.1 % / 49 ms |
| Desktop, new chat: frames > 16.7 ms | 3.6 % | 0 % | 4.7 % |
| Low-end, 30 messages: long tasks during the answer | 847 ms (901 on `58b20ce`) | 605 ms | **435 ms** |
| … worst frame / long-frame blocking | 368 ms / 646 ms | 323 ms / 400 ms | 180 ms / — |
| … visible text updates per second | 7.1 | 11.4 | 13.2 |
| … frames busy > 16.7 ms | 18.9 % (22.8 %) | 26.5 % | 28.2 % |
| Time to first token, desktop 30 messages | 309 ms | 307 ms | 277 ms (244 on `58b20ce`) |

The low-end share of frames over 16.7 ms rises because frames that used to be skipped are now drawn (54 → 67
frames per answer): each draw costs ~40 ms at 4× CPU; the long tasks, the worst frame and the clumped text are
what improved. Target of the mission (desktop ≤ 25 % with 30 messages): met.

### 7.3 Item 3 — the 300 ms wait on first visits

*Change*: the five area `loading.tsx` (member app, chat, admin, our console, Studio) are gone. Both shells
(`app-shell.tsx`, Studio's `shell.tsx`) sit in `NavigationProvider` (`components/shell/navigation-pending.tsx`):
after a click on a link to another page, the menu marks that page at once (`useShownPathname`: current row,
selection lens, highlighted conversation or client — drawn one task after the click, so the link's request
starts first), and the page area (`NavigationPending`) keeps the page that was there until the link has waited
150 ms (`--dur-micro`); then the same skeleton as before fades in, in its place, so a slow network never looks
frozen. (A first version cleared the wait with a state update during render: during the navigation's
transition that update kept the skeleton from ever showing; it is cleared from a timer now.) Server time per
route was measured first (full document, owner's session, median of 5, HEAD): member pages and admin
27–83 ms, Studio 50–65 ms; conversations 175 ms (30 messages) and 257 ms (600, 1 MB of HTML), our console's
home 174 ms, companies 194 ms, usage 160 ms. Those keep a narrow `loading.tsx` (`chat/[id]`,
`platform/(home)` — the console home moved into a route group, same address —, `platform/companies`,
`platform/usage`): without it their cold-load FCP rose to 304–492 ms (budget 300).

| Desktop, click → content visible, first visit (median) | HEAD (`fd79a71`) | After step 3 | Final build |
|---|---:|---:|---:|
| Home → Conscience | 374 | 113 | 129 |
| → Applis · → Plugins · → Workflows · → Clients | 352 · 338 · 344 · 330 | 89 · 69 · 71 · 51 | 109 · 71 · 72 · 61 |
| → New chat | 354 | 110 | 92 |
| → Conversation (30) · (600) | 476 · 430 | 353 · 333 (no loading file) | 419 · 366 (narrow loading file) |
| Home → Admin overview · → Admin usage | 351 · 350 | 94 · 77 | 114 · 90 |
| → Studio overview | 266 | 146 | 166 |
| Revisits (< 30 s) | 30–50 | unchanged | unchanged |

Skeleton seen on desktop first visits: 1 → 0 (fast pages no longer flash it); on the low-end profile it still
shows on every first visit (the network takes > 150 ms), with content at about the same time (network-bound:
Conscience 983 → 857 ms, conversation of 30: 1 785 → 1 500 ms). No full reload. Fewer prefetches: without a
loading boundary Next.js no longer prefetches each linked dynamic page's loading state, so a cold load
transfers less JavaScript (admin pages 380 → 286 KB, member pages −15 KB).

### 7.4 Item 4 — page entrance and LCP

*Change* (`globals.css`, docs/MOTION.md principle 6): the largest text of a page is never faded in. In
`.motion-page`, the page's header (`<header>`, the block holding the `<h1>`, and a line set right under the
header) only rises 6 px (`motion-rise`); the blocks below keep rise + fade; the member home's tiles (they hold
its largest text) rise in turn without fading (`.motion-stagger-rise`).

| Desktop cold load LCP (median; with reduced motion in brackets, HEAD) | HEAD (`58b20ce`) | After step 4 |
|---|---:|---:|
| Member home | 900 (248) | **212** |
| Conscience | 1 020 (580) | **264** |
| Clients | 648 (204) | **200** |
| Workflows home | 444 | **212** |
| Admin overview · Admin usage | 620 · 864 (188) | **200 · 216** |
| Studio overview | 632 | **256** |
| Applis | 716 (248) | 524 (then the hint line under the header joined the rule) |

LCP now equals FCP on these pages, and the normal and reduced-motion loads give the same LCP. Not covered:
Plugins (its LCP is the long footer note at the bottom, 656–688 ms) and our console's home (an alert in a block
below the header, 960–1 000 ms): both under the 1.0 s budget, left for pass 2.

### 7.5 Item 5 — a conversation opens on its newest message

*Change* (`chat-view.tsx`): the scroller is `flex-direction: column-reverse` (its scroll origin is the end), so
the server's HTML opens at the newest message, with no scroll after hydration; a short conversation still starts
at the top (an auto margin); scrolled up, the browser's scroll anchoring keeps what the person reads in place
while an answer grows (checked in Chromium; Safari has no scroll anchoring: a small layout effect does it there).
A conversation received with a handover file still opens at the top (normal flow). "Jump to the latest" and the
reading position kept per tab (now the distance from the newest message) follow. It opens on the latest 20
messages instead of 40 ("Afficher les messages précédents" unchanged; `e2e/long-pages.spec.ts` updated). The
messages the conversation opened with no longer fade in (only new ones do: principle 6).

| Cold load, conversation of 30 messages (median) | HEAD (`58b20ce`) | After step 5 | Final build |
|---|---:|---:|---:|
| Low-end LCP | **7 964 ms** | **2 492 ms** | 2 020 ms |
| Desktop LCP · TBT | 1 012 · 223 ms | 1 112 · 166 ms (messages still faded) | 656 · 122 ms |
| 600 messages, desktop LCP · TBT | 1 196 · 264 ms | 900 · 159 ms | 528 · 148 ms |

A variant without the conversation's `loading.tsx` gave FCP = LCP 268 ms (30 messages) and 400 ms (600), TBT 0,
navigation 344 ms: better overall, but the 600-message FCP breaks the 300 ms budget, because the page sends all
loaded messages (up to 1 000, ~1 MB of HTML for 600) to the browser although it draws 20. Next step (pass 2):
send the newest ~100 to the page and fetch older ones on "Afficher les messages précédents"; then drop that
`loading.tsx`.

### 7.6 Item 6 — code loaded too early

*Change*: the Supabase browser client is imported inside the effects that use it
(`use-my-conversations-realtime.ts`, mounted by every member page; `use-conversation-realtime.ts`;
`upload-video.ts`); zod is no longer in the chat's first load: the chart check is hand-written (same rules,
`chart-spec.ts`), the Video Editor's plan and its zod check load with `React.lazy` when an answer holds one
(`render/ui/edit-plan-block.tsx`), the render panel with `next/dynamic` (video agents only), the "Turn into a
tool" dialog on its first opening, and the chat reads the tool-run key from `agents/ui/run-storage.ts` instead
of importing the whole run form.

| First-load JavaScript, build (raw / gzip KB) | HEAD (`58b20ce`) | After |
|---|---:|---:|
| Member home, Clients, Applis, Plugins, Workflows | 1 183–1 208 / 352–360 | 935–960 / **289–297** |
| Conscience · a client's page · a workflow | 1 368 / 415 · 1 406 / 421 · 1 432 / 429 | 1 120 / 352 · 1 153 / 357 · 1 184 / 366 |
| Chat (`/chat`, `/chat/[id]`) | 1 763 / 540 | 1 478 / **464** |
| Profile (two-step set-up keeps Supabase) · admin · our console · Studio | — | +1–2 KB gzip (NavigationPending) |
| Shared by all routes | 750 / 228 | 750 / 228 |

The Supabase chunk is still downloaded on member pages, once they are usable (it is what real time needs), so
the JavaScript transferred in a cold load drops less than the first load (chat 566 → 539 KB).

### 7.7 Item 7 — the message catalogue in every page

*Change*: each part of the app gives its client components only the namespaces they use
(`src/i18n/client-namespaces.ts`, `clientMessages()` in each layout: root, sign-in frame, member app,
administration, onboarding, our console, Studio; a nested provider replaces its parent's messages, so each list
holds everything its part needs). `tests/unit/client-messages.test.ts` follows every page's and layout's imports
(static and `import()`, not into server actions), collects `useTranslations("…")` in client code and fails when
a part lacks a namespace (a missing translation) or gives one nobody uses; it also checks every screen is
covered by a provider. Server components still read the whole catalogue (nothing of it is sent).

| Messages given to client components (JSON characters, `fr.json` of this tree) | Before | After |
|---|---:|---:|
| Sign-in, invitation, two-step, password, "suspended" | 190 420 (the whole catalogue) | 8 383 |
| Member app | 190 420 | 109 351 |
| Administration · onboarding · our console · Studio | 190 420 | 52 712 · 35 130 · 70 880 · 14 356 |
| Root (notifications, error page) | — | 339 |

| Cold load (median) | HEAD (`58b20ce`) | After |
|---|---:|---:|
| Sign-in: HTML transferred (decoded) | 69 KB (230 KB) | **12 KB (42 KB)** |
| Member pages: HTML transferred | 77–84 KB | 51–56 KB |
| Conversation (30 · 600 messages) | 86 · 111 KB | 60 · 84 KB |
| Admin overview · usage | 74 · 84 KB | 29 · 36 KB |
| Console home · Studio overview | 80 · 73 KB | 44 · 18 KB |
| Low-end FCP (every page) | 1.58–1.71 s | 1.58–1.72 s (unchanged) |

The low-end FCP does not move: it is three round trips of 562 ms (document, stylesheet, then the first
paint), not the document's size. On a real 3G/4G link the smaller documents count; here only the bytes show.

### 7.8 Final pass: the whole spec, HEAD (`58b20ce`) → HEAD + pass 1

Production builds of `58b20ce` and of `58b20ce` + these changes (the version of `navigation-pending.tsx`
before the last fix, which only moved its state clearing to a timer), `next start` on the same port, whole spec,
5 runs, after then before. The local data had grown during the day (the spec's owner: ~30 conversations in the
menu; 1,321 companies), so these runs are compared with each other, not with §3. The CPU-throttled parts of the
"after" pass ran at load average 5–8 (another agent's work), the "before" pass at 1.6–4.4: the low-end rows were
measured again alternated at load 1.2–2.7 (below). Values: before → after, medians.

| Page | LCP desktop | FCP desktop | TBT desktop | LCP low-end | Usable low-end | TBT low-end | JS transferred (KB) | HTML (KB) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Sign-in | 236 → 164 | 144 → 104 | 0 → 0 | 1 824 → 1 808 | 1 582 → 1 555 | 89 → 126 | 259 → 259 | 69 → 12 |
| Member home | 896 → 204 | 216 → 204 | 17 → 0 | 2 336 → 1 696 | 1 651 → 1 667 | 259 → 303 | 373 → 358 | 79 → 53 |
| New chat | 264 → 196 | 264 → 196 | 57 → 0 | 1 672 → 1 688 | 1 684 → 1 667 | 533 → 463 | 566 → 539 | 79 → 53 |
| Conversation (30 messages) | 1 200 → 308 | 340 → 292 | 243 → 141 | 7 884 → 2 020 | 2 002 → 1 959 | 1 598 → 494 | 566 → 539 | 86 → 60 |
| Conversation (600 messages) | 1 244 → 532 | 248 → 212 | 282 → 151 | 2 516 → 2 016 | 2 079 → 1 978 | 1 446 → 752 | 566 → 539 | 111 → 84 |
| Conscience | 1 044 → 200 | 248 → 200 | 19 → 0 | 2 420 → 1 684 | 1 945 → 1 643 | 404 → 272 | 437 → 422 | 84 → 55 |
| Clients | 384 → 160 | 232 → 160 | 2 → 0 | 1 880 → 1 656 | 1 708 → 1 626 | 359 → 242 | 379 → 364 | 77 → 51 |
| Applis | 708 → 188 | 216 → 188 | 0 → 0 | 1 868 → 1 684 | 1 688 → 1 655 | 279 → 296 | 377 → 362 | 82 → 56 |
| Plugins | 680 → 664 | 196 → 180 | 0 → 0 | 1 840 → 1 844 | 1 677 → 1 617 | 347 → 221 | 385 → 370 | 79 → 53 |
| Workflows home | 612 → 168 | 208 → 140 | 0 → 0 | 1 840 → 1 684 | 1 679 → 1 640 | 320 → 221 | 383 → 368 | 77 → 51 |
| Workflow editor (template) | 588 → 192 | 316 → 192 | 39 → 0 | 1 960 → 1 684 | 6 909 → 6 079 | 517 → 416 | 454 → 439 | 81 → 54 |
| Workflow editor (50 steps) | 596 → 192 | 268 → 192 | 111 → 19 | 1 960 → 1 720 | 7 274 → 6 379 | 889 → 766 | 454 → 439 | 81 → 55 |
| Admin overview | 580 → 152 | 160 → 152 | 0 → 0 | 2 348 → 1 652 | 1 894 → 1 624 | 107 → 95 | 379 → 287 | 74 → 29 |
| Admin usage | 672 → 192 | 160 → 192 | 0 → 0 | 2 372 → 1 688 | 1 902 → 1 645 | 109 → 198 | 393 → 300 | 84 → 36 |
| Console home | 1 048 → 992 | 180 → 144 | 0 → 0 | 2 388 → 2 420 | 1 867 → 1 883 | 94 → 114 | 373 → 288 | 80 → 44 |
| Console companies | 1 516 → 1 588 | 136 → 132 | 861 → 857 | 2 672 → 2 664 | 2 165 → 2 085 | 4 133 → 4 099 | 387 → 301 | 133 → 96 |
| Studio overview | 300 → 564 | 184 → 132 | 0 → 0 | 1 876 → 1 904 | 1 635 → 1 615 | 156 → 234 | 386 → 397 | 73 → 18 |

| Interaction (Event Timing max; input → next frame) | Desktop | Low-end |
|---|---:|---:|
| Model picker (open) | 72 → 32; 64 → 23 | 344 → 144; 347 → 128 |
| “+” menu (open) | 64 → 24; 56 → 18 | 288 → 112; 288 → 116 |
| Hide modes menu (open) | 64 → 24; 56 → 17 | 312 → 72; 319 → 68 |
| Search dialog (open) | 56 → 56; 50 → 52 | 232 → 280; 236 → 275 |
| Sidebar fold | 48 → 40; 40 → 28 | 152 → 128; 148 → 130 |
| Typing 100 characters (message box) | 18.8 → 18.4 (key p90) | 33.8 → 34.6 (key median) |
| Conscience tab switch | 24 → 24; 16 → 17 | 72 → 48; 65 → 41 |
| Theme toggle (Sombre) | 48 → 56; 39 → 43 | 192 → 168; 181 → 148 |

| Streaming (median of 5 answers) | Desktop, 30 messages | Low-end, 30 messages |
|---|---:|---:|
| Time to first token (ms) | 294 → 278 | 798 → 728 |
| Visible text updates / s | 47.1 → 61.4 | 6.5 → 13.3 |
| Main thread busy (%) | 84.1 → 48.2 | 86.4 → 78.0 |
| Script (ms) | 710 → 267 | 929 → 524 |
| Missed 60 Hz vsync (%) | 16.0 → 0.0 | 16.0 → 21.4 |
| Frames busy > 8.33 ms (%) | 54.8 → 30.1 | 50.0 → 53.5 |
| Frames busy > 16.7 ms (%) | 51.4 → 3.5 | 27.5 → 37.3 |
| Worst frame (ms) | 83 → 34 | 480 → 199 |
| Long tasks during the answer (ms) | 52 → 0 | 1 050 → 543 |
| Conversation of 600 messages, desktop: TTFT · frames > 16.7 ms · missed vsync · long tasks | 431 → 510 · 41.1 → 9.3 % · 26.8 → 2.1 % · 67 → 0 ms | |
| New chat (no history), desktop: TTFT · frames > 16.7 ms · missed vsync · long tasks | 265 → 292 · 6.0 → 5.8 % · 0.0 → 1.2 % · 0 → 0 ms | |

| Animation (frames) | Desktop: missed vsync · busy > 8.33 ms | Low-end: busy > 16.7 ms |
|---|---:|---:|
| Idle conversation (1 s, reference) | 0.0 → 0.0 % · 0.0 → 0.0 % | 0.0 → 0.0 % |
| Sidebar fold / unfold (600 ms each) | 0.0 → 0.0 % · 4.5 → 2.6 % | 31.0 → 31.6 % |
| Page entrance: Conscience → Home (click to content + 600 ms) | 0.0 → 0.0 % · 4.9 → 2.5 % | 13.0 → 32.0 % |
| Workflow canvas, 50 steps: pan 320 px + 12 wheel zooms | 0.0 → 0.0 % · 0.0 → 0.9 % | 36.1 → 36.5 % |
| AnimatedNumber change (click + 900 ms) | 0.0 → 0.0 % · 0.0 → 0.0 % | 5.0 → 18.0 % |

| Memory (desktop, after GC) | Before | After |
|---|---:|---:|
| home loaded: heap MB · DOM nodes · listeners | 8.1 · 707 · 468 | 7.8 · 703 · 470 |
| 10 pages: heap MB · DOM nodes · listeners | 14 · 1115 · 538 | 13.6 · 1109 · 537 |
| 30 pages: heap MB · DOM nodes · listeners | 15 · 1115 · 538 | 14.6 · 1109 · 537 |
| Heap desktop, before → after 5 answers (MB) | 15 → 19.7 | 13.3 → 17.3 |
| Heap lowend, before → after 5 answers (MB) | 16.6 → 21.1 | 13.5 → 17.5 |

Load average (1 min) during the runs: before 0.78–6.16, after 1.2–8.33.


**Low-end, alternated re-run** (`58b20ce` → after, same half hour, load 1.2–2.7):

| CPU 4× + Fast 3G | Before | After |
|---|---:|---:|
| Streaming, 30 messages: long tasks during the answer | 742 ms | **413 ms** |
| … worst frame · script | 365 ms · 708 ms | **166 ms · 397 ms** |
| … text updates per second | 8.8 | 12.9 |
| … frames busy > 16.7 ms · missed vsync | 18.5 % · 11.9 % | 20.3 % · 13.4 % (within noise) |
| Menus: model picker · "+" · Hide modes (Event Timing) | 360 · 296 · 272 ms | **112 · 80 · 72 ms** |
| Search dialog · sidebar fold · typing (key median) · tab switch · theme | 216 · 160 · 35.7 · 64 · 192 ms | 216 · 160 · 32.5 · 64 · 208 ms |
| Animations, frames busy > 16.7 ms: sidebar fold · page entrance · canvas · AnimatedNumber | 13.6 · 12.2 · 35.1 · 3.3 % | 9.3 · 8.7 · 32.9 · 6.3 % |

**Navigation, alternated re-run with the final `navigation-pending.tsx`** (`58b20ce` → after, load 2–3):

| Click → content visible (median) | Desktop, first visit | Desktop, revisit | Low-end, first visit | Low-end, revisit |
|---|---:|---:|---:|---:|
| Home → Conscience | 362 → **148** | 48 → 40 | 916 → 870 | 275 → 202 |
| → Applis · → Plugins · → Workflows | 351 · 91 · 346 → **96 · 75 · 74** | 43 · 38 · 45 → 50 · 38 · 34 | 781 · 720 · 710 → 845 · 774 · 764 | 288 · 205 · 232 → 230 · 202 · 180 |
| → Clients · → New chat | 333 · 346 → **60 · 103** | 43 · 38 → 39 · 47 | 677 · 811 → 764 · 886 | 174 · 352 → 212 · 194 |
| → Conversation (30) · (600) | 419 · 483 → 464 · 366 | 166 · 201 → **117 · 104** | 1 553 · 1 715 → **1 338 · 1 251** | 921 · 1 092 → **643 · 677** |
| Home → Admin overview · → Admin usage | 351 · 345 → **104 · 89** | — | 690 · 790 → **904** · 835 | — |
| Console home → Companies · → Studio | 1 395 · 214 → 1 355 · 199 | 822 · 126 → 749 · 131 | 5 400 · 847 → 5 084 · 843 | 3 607 · 729 → 3 374 · 791 |

Skeleton seen on desktop first visits: 5/5 → 0/5 on the fast pages; on the slow profile still 5/5 (no frozen
screen). **The cost on the slow profile**: first visits to the fast pages arrive 50–90 ms later (+6 to +13 %),
and the one crossing from the member app into the administration +31 % (690 → 904 ms). A probe of
Home → Clients at CPU 4× shows why: the request and its answer are the same (≈ 15 → 605 ms), but a
`loading.tsx` let Next.js commit the new page's frame (its segment, a crossed layout, Next's scroll check) at
~50 ms, while the network was busy; without it all of that is committed with the page when it arrives
(one ~95 ms frame instead of < 50 ms). Marking the menu at once and starting the request before drawing it
recovered part of it (the menu: 10–15 ms; the request had started 45 ms late). By §5's rule the +31 % on
entering the administration was blocking: fixed with a route group (§7.10).

**Budgets (§5)**, after: cold-load LCP ≤ 1.0 s on every page except our console's companies list (1.6 s; 1.5 s
before: hotspot 9, render-bound, the list grew to 1,321 companies); FCP ≤ 300 ms everywhere; TBT ≤ 50 ms on
every page but the conversations (141 / 151 ms, budget 150: the 600-message one is at the limit; 243 / 282 ms
before) and the companies list (857 ms, 861 before); CLS: 0.16 on the 600-message conversation on the desktop
(fixed since, §7.9); low-end LCP ≤ 2.8 s and usable ≤ 2.2 s everywhere (conversations 2.0 s, were 7.9 s); low-end TBT
over 100 ms on most pages before and after (this machine's state that day: before 89–1 598, after 95–766 ms);
JavaScript and HTML within budget (sign-in JavaScript 259 KB, unchanged and over its 240 KB); interactions,
typing, animation frames, streaming (desktop ≤ 60 % → 3.5 %; long tasks 0) and memory within budget; time to
first token: 278 ms (30 messages), 292 ms (new chat); 600 messages 510 ms in this pass (431 before; 407 / 374 in
the stage-5 pair): over the 400 ms budget before and after — the server reads the conversation (R6), nothing
here changed on the server.

**Not achieved / open** (after §7.9–7.10): (1) low-end first visits to the fast member pages: +6 to +13 %
(under §5's 20 %; entering the administration is fixed, §7.10); (2) the layout shift of the 600-message conversation is fixed (§7.9); (3) the conversation page still sends up to 1,000 messages to draw
20 (its `loading.tsx` stays for that reason, §7.5); (4) Plugins' and the console home's LCP; (5) hotspots 8–10.

### 7.9 The layout shift on the 600-message conversation (CLS 0.16)

*Diagnosis* (a probe recording `layout-shift` sources and the scroller's geometry every frame, desktop cold
load): one shift of 0.159 about 0.9–1.9 s after load, its sources the last answer and the question above it,
moving into view from above. The last answer's Markdown grew from 381 to 452 px after hydration: it holds a
ready-to-send e-mail card (the spec's prompt asks for one, `[[email]]`), whose text field was sized by a
layout effect (`el.style.height = scrollHeight`) after the page was drawn. In a column-reverse scroller the
newest message's growth moves everything above it (before, in normal flow, the same growth was below the
first paint's view and the jump to the bottom came after it). *Fix* (`markdown.tsx`, `CopyBlock`): the field is
sized by CSS, `field-sizing: content`, already in the server's HTML; the measuring effect stays only for
browsers without `field-sizing` (as the message box does). Probe after: no layout shift at all on that page
(before: 0.159 on every load).

### 7.10 Entering the administration on the slow profile

*Why* (§7.8: +31 %): with `admin/loading.tsx`, Next.js prefetched the administration's frame (its layout, the
menu) with the link and committed it at the click, while the network worked; without it, that frame is drawn
with the page when it arrives. A loading boundary above the administration's layout would not help: the frame
is below it, so it is still drawn at the end (measured: 855–906 ms, no better). *Change*: the administration's
layout moved up into a route group, `src/app/(administration)/layout.tsx`, with
`src/app/(administration)/loading.tsx` (the page skeleton) right inside it; the pages are unchanged in
`src/app/(administration)/admin/…` (same addresses). Entering from the member app commits the frame and the
skeleton at once, as before; moving between administration pages stays inside that boundary (the `admin`
segment does not change), so it shows no fallback and keeps no 300 ms wait.

| Click → content visible (median of 5, alternated, load 1.1–2.9) | HEAD (`58b20ce`) | Pass 1 | Pass 1 + route group |
|---|---:|---:|---:|
| Low-end, Home → Admin overview (entering) | 690 | 920 | **690** |
| Low-end, → Admin usage (inside) | 790 | 787 | 804 |
| Desktop, → Admin usage (inside) | 345 | 89 | **87** (skeleton 0/5) |
| Desktop, Home → Admin overview (entering) | 351 | 121 | 363 (as HEAD: the crossing shows the frame and waits for React's reveal) |
| Other steps (both profiles) | — | — | unchanged within noise |

The crossing on the desktop goes back to HEAD's time (the price of drawing the frame early); everything inside
the administration keeps pass 1's gain. A probe of the same click at CPU 4× (warm code): HEAD 682–773 ms,
pass 1 871–929 ms, the route group 685–720 ms.

### 7.11 The rights of each memory on every chat turn (2026-11-29, pass 2)

*Why*: `my_memory_spaces` (read once per chat turn, once per Conscience page) checks read and write rights per
memory through `private.user_space_right` and its helpers (`user_has_client_access`, `user_has_project_access`,
`user_in_category`, `can_read_space`, `can_write_space`). They were `language sql` + `security definer`, which
PostgreSQL 17 cannot inline and plans again at every call: about 0.55 ms per check, two checks per memory. The
same functions guard the memories' and documents' row policies. *Change*: the same queries, character for
character (checked against the live definitions), in PL/pgSQL, which keeps each statement's plan for the
connection (`supabase/migrations/20261129640001_rights_plan_cache.sql`; signatures, volatility, `security
definer` and the empty search path unchanged).

| Local database, company with 1,006 memories, as its owner | Before | After |
|---|---:|---:|
| `my_memory_spaces` (3 calls, the first of a connection includes planning) | 1,054 / 1,231 ms | 85 / 75 / 73 ms |
| Read check alone over the 1,006 memories | 583 ms | — |

Tests: the whole integration suite (436 passed, 5 skipped) on the new functions, the isolation suites included.


### 7.12 The chat page split (CHAT_PARITY 14.3, 2026-11-29)

*Change*: `chat-view.tsx` split into the page and four memoised parts (header, timeline, composer, workspace;
ARCHITECTURE §A1.9). The message box's state lives in the composer, so typing no longer draws the page, its header,
its dialogs or the workspace panel. *Method*: production builds of `cb7d79a` (before) and of the split, `next start`
on :3700 with `AI_FAKE_PROVIDER=true`, the same accounts (`PERF_STATE_DIR` then `PERF_REUSE_STATE`), runs alternated
before → after → before → after; this 4-vCPU machine shared with other agents' builds and tests (1-minute load
average noted per row). `perf-baseline.spec.ts` with `-g "data:|interactions —|streaming an answer — desktop"`
(5 runs each), plus three probes kept outside the repository: components drawn per commit (a stand-in for React
DevTools: a hook installed before React that walks only what each commit drew), main-thread time per key typed (CDP
`Performance.getMetrics`), and every frame of a streamed answer with its time.

| Typing 100 characters in the conversation of 30 messages (median of 5 runs) | Before (pass 1 · pass 2) | After (pass 1 · pass 2) |
|---|---:|---:|
| Desktop: key → next frame, median · p90 (budget p90 ≤ 20 ms) | 11.3 · 18.2 / 11.6 · 18.2 | 11.6 · 18.3 / 12.0 · 18.8 |
| Low-end: key → next frame, median (budget ≤ 35 ms) · p90 | 30.3 · 46.7 / 42.2 · 54.2 | 25.3 · 35.7 / 31.7 · 43.2 |
| Low-end: long tasks while typing (median) · frames busy > 8.33 ms | 53 ms · 44.9 % / 105 ms · 49.0 % | 0 ms · 40.2 % / 0 ms · 44.6 % |
| DOM mutations per key (both profiles) | 5.1 | 5.1 |
| Load average (1 min) | 1.2–4.7 / 1.2–2.9 | 1.0–3.3 / 0.8–3.4 |

| Per key typed (probes, 40–60 keys, 40 ms apart) | Before | After |
|---|---:|---:|
| React components drawn: conversation of 30 messages · with a document open in the workspace | 249 · 311 | 94 · 96 |
| … of which header · rest of the page (dialogs, banners) · workspace · timeline | 89 · 73 · 0 / 61.5 · 0 | 1 (the client suggestion) · 0 · 0 · 0 |
| Commits per key (the text, then the caret) | 2 | 2 |
| Script time per key, desktop · CPU 4× (CDP; load 1.8–3.6) | 4.4 · 25.9 ms | 2.8 · 13.1 ms (second pass 2.7 · 13.6) |
| Main-thread task time per key, desktop · CPU 4× | 9.9 · 50.4 ms | 8.3 · 35.6 ms (8.1 · 35.0) |

Desktop typing sits at the 60 Hz floor of this headless Chromium (software rendering): the work saved per key does
not show in "key → next frame" there; it shows at CPU 4× (−8 to −10 ms median) and in the script time.

| Interactions (Event Timing max; input → next frame), medians | Before (pass 1 · 2) | After (pass 1 · 2) |
|---|---:|---:|
| Desktop: model picker · "+" · Hide modes · search · sidebar fold | 32/22 · 24/19 · 24/17 · 40/29 · 32/27 / 24/19 · 24/16 · 24/15 · 40/33 · 32/28 | 32/21 · 24/17 · 24/16 · 56/44 · 40/27 / 32/21 · 24/17 · 24/17 · 64/65 · 40/39 |
| Low-end: model picker · "+" · Hide modes · search · sidebar fold | 80 · 72 · 64 · 144 · 184 / 96 · 104 · 72 · 248 · 152 | 136 · 64 · 72 · 192 · 128 / 120 · 88 · 96 · 216 · 128 |
| Model picker, 15 openings in a row (probe), desktop · CPU 4× (median / p90) | 24 / 40 · 104 / 152 | 24 / 40 · 104 / 136 (second pass 32 / 48 · 88 / 120) |

The low-end model picker of the spec (its first measured interaction after the page opens) and the search dialog
(the sidebar's, not touched here) moved in both directions between passes; 15 openings in a row show no change.
Budgets (100 ms desktop, 400 ms low end) hold everywhere.

| Streaming an answer, desktop (median of 5 answers) | Before (3 passes) | After (3 passes) |
|---|---:|---:|
| Script during the answer (ms) | 268 / 248 / 246 | 180 / 201 / 148 |
| DOM mutations during the answer | 280 / 280 / 279 | 143 / 143 / 145 |
| Frames busy > 16.7 ms (budget ≤ 60 %) · long tasks | 3.7 / 2.6 / 2.5 % · 0 ms | 5.0 / 2.6 / 1.3 % · 0 ms |
| Worst frame (median of the 5 answers' worst) · load | 26.6 / 26.6 / 37 ms · 1.2–4.7 | 49.5 / 40.8 / 25 ms · 0.5–3.4 |
| Time to first token (passes 1–2) | 194 / 179 ms | 196 / 191 ms |

The worst frame is the answer's end in both builds (a probe over 16 answers each: before 12–32 ms, after 14–36 ms,
medians 22 and 22); the first answer after opening a conversation has a ≈ 70 ms frame in both. Fewer mutations and
less script: the header and the composer are no longer drawn on each word.

| Code (build) | Before | After |
|---|---:|---:|
| `/chat`, `/chat/[id]` first load, gzip | 479.2 KB (490,724 B) | 480.2 KB (491,737 B): +0.99 KB |
| Shared by all routes · `/memory/[spaceId]` | 228.0 · 361.6 KB | 228.0 · 361.6 KB |
| `/chat` on the tree merged with the preview branch (`1f52928`) · shared | 479.2 KB (490,657 B) · 228.7 KB | 480.1 KB (491,671 B): +0.99 KB · 228.7 KB |

A first version of the split added 1.8 KB: the bundler (Turbopack) groups a route's modules into chunks in the order
it meets them, and importing the parts in another order split one chat chunk in two (+0.8 KB gzip, the memory page's
code then shared with `/memory/[spaceId]`). Importing the timeline, then the header, then the composer keeps the 29
chunks as they were; the rest is the parts' props and boundaries (+1.0 KB gzip, +2.5 KB raw).

### 7.13 The home page's daily view (Mission 26, 2026-11-29)

*What changed*: the member home went from a greeting, the setup steps and four static tiles (about 8 database reads)
to a daily view: "Aujourd'hui", "À regarder", "Reprendre", "Agenda et e-mails" and shortcuts (for an Owner on a busy
day about 25 reads; fewer for a Member: no administration "À faire", no plugin requests). Each card streams in its
own Suspense boundary; "Agenda et e-mails" is asked after the page is shown (a server action), so a slow mailbox
never holds the document.

*Method*: `e2e/home-perf.spec.ts` (`HOME_PERF=1`), a fresh Owner with the same seeded busy day each run
(`e2e/home-seed.ts`: 6 clients, 3 meetings with 6 actions, 4 memory tasks and deadlines, a workflow waiting for
approval and one failed, an expired connection, a confirmation card, 2 failed documents, 10 conversations). Server:
GET / with the Owner's cookies, 15 runs after 3 warm-ups (first byte, last byte = every streamed section done).
Browser: 7 cold loads (cache off), desktop 1440×900. Production builds on :3900 (`AI_FAKE_PROVIDER=true`), the
baseline build (`1b2a386`) and Mission 26's final build measured alternately (A2 → B2 → A3); 1-minute load average
beside each (the machine is shared with other agents' builds and tests).

| Home, busy day, Owner (median; p90 for LCP) | Before (B2, load 2.7–2.9) | After (A2, load 5.1–5.4) | After (A3, load 1.6) | Budget |
|---|---:|---:|---:|---|
| Server: first byte | 54 ms | 79 ms | 73 ms | — |
| Server: last byte (every section) | 61 ms | 108 ms | 114 ms | — |
| Cold: TTFB | 57 ms | 83 ms | 79 ms | — |
| Cold: document complete | 66 ms | 115 ms | 129 ms | — |
| Cold: FCP | 148 ms | 220 ms | 212 ms | ≤ 300 ms ✓ |
| Cold: LCP (p90) | 148 (184) ms | 220 (484) ms | 260 (500) ms | ≤ 1.0 s ✓ |
| Cold: CLS | 0 | 0 | 0 | ≤ 0.02 ✓ |
| JS transferred (cold, incl. prefetch) | 393.6 KB | 398.6 KB | 398.6 KB | ≤ 425 KB ✓ |
| First-load JS of `/` (build, gzip) | 287.8 KB | 292.5 KB | 292.5 KB | +4.7 KB, under the 5 KB noise floor |
| HTML transferred | 63 KB | 76 KB | 77 KB | ≤ 105 KB ✓ |
| LCP element | a tile's description | the briefing line | the briefing line | — |

Other routes' first-load JS unchanged (`/meetings`, `/workflows`, `/apps`, `/clients`, `/memory`); `/chat` +0.9 KB
comes from the preview branch's chat split merged in, not from this mission.

*Reading it*: every budget holds, but FCP and LCP medians are **+43–76 % over the old page** (over the 20 % rule of
§5): on this machine the first paint follows the whole streamed document (FCP ≈ document complete + 80–100 ms, before
and after), so it moves with the last section. Per-source timings (temporary instrumentation, removed): each read
takes 13–18 ms alone but 40–70 ms when some twenty start together — they queue on the local database's connections.
Three changes measured here cut that: (1) the page awaits the member layout's own reads (same requests, React cache)
before its sections start, so the frame is not queued behind them; (2) "Aujourd'hui" and "À regarder" (the briefing
line, the page's largest text) read first, "Reprendre" and favourites after (`afterEssentials`); and (3) "Agenda et
e-mails" leaves the document entirely (an external mailbox can take a second). First measures without them, under a
similar load: last byte 116–156 ms, FCP 232–264 ms, LCP 284–356 ms. **Not done** (decided against for now): one SQL
function per section would turn ~12 reads into one or two but would copy each module's query in SQL (CLAUDE.md §15.2,
no duplicates); the place to win next is the database's per-request cost (`private.check_request` and RLS per read,
§4 R6), not the home.

*Animations*: the two columns rise once (`.motion-stagger-rise`, no fade); streamed content replaces its skeleton
(which appears only after 150 ms) without a fade, because the largest text is streamed (MOTION principle 6); a tick,
an added to-do or a refresh keeps the same elements (no entrance replayed). CLS 0 in every run.

**Round 2 (2026-11-30): is it the measuring, and what the server still costs.** The 20 % rule is not met; asked to
check whether `next start` serving the stylesheet from the same busy process explains it, and to cut the server's
cost, with the same method and a **warm** variant (one visit first in the same context, then 7 measured visits with
the static files in the HTTP cache: what a person who comes back every morning sees).

*Changes measured (built, not by guess)*: the page waits only for what its frame draws (no up-front wait on the
layout's reads; they are shared through React `cache`); the layout awaits its seven inputs together instead of one
after another; no section waits for another (`afterEssentials` removed; the shortcuts drawn at once, only the
favourites stream); inside a section every read starts at once (the colleagues' names beside the tasks, "Reprendre"'s
reads beside the conversations); the checklist reuses the shared members and clients reads (2 requests fewer for an
Owner).

| Home, busy day, Owner (median) | Before (`1b2a386`), load 5.0–5.2 | Round 2, load 3.0–3.7 | Round 2 again, load 3.9–4.0 | Round 2 + the page awaiting the layout's reads, load 4.2–4.7 |
|---|---:|---:|---:|---:|
| Server first byte / last byte | 62 / 70 ms | 85 / 102 ms | 105 / 123 ms | 108 / 161 ms |
| Cold: TTFB · document complete · stylesheet received | 60 · 75 · 93 ms | 112 · 124 · 156 ms | 99 · 151 · 148 ms | 92 · 130 · 139 ms |
| Cold: FCP · LCP (p90) | 200 · 200 (284) | 268 · 280 (536) | 268 · 516 (632) | 244 · 292 (584) |
| Warm: TTFB · document complete · stylesheet ready | 62 · 77 · 82 ms | 93 · 136 · 114 ms | 97 · 132 · 115 ms | 99 · 138 · 118 ms |
| Warm: FCP · LCP (p90) | 140 · 140 (160) | 196 · 268 (532) | 204 · 208 (516) | 188 · 472 (656) |
| CLS · HTML · JS transferred cold | 0 · 63 KB · 393.6 KB | 0 · 74 KB · 398.6 KB | 0 · 74 KB · 398.6 KB | 0 · 75 KB · 398.6 KB |

*What it shows*:
1. **Not a measuring artifact.** With the stylesheet and scripts already cached (warm), the first paint still comes
   about 60 ms after the document is complete, before and after; FCP follows the server's last byte, not the
   stylesheet. Warm FCP is +40–46 % (140 → 196–204 ms), cold +34 % (200 → 268 ms) — measured with the baseline under
   a *higher* load than the new page.
2. **The server is the cost.** Last byte 70 → 102–123 ms. A probe through PostgREST on this machine: one read
   ~2.8 ms alone, 5 at once 7 ms, 10 at once 12 ms, 20 at once 31 ms (a read with RLS on `memory_entries`: 3.5 ms
   alone, 29 ms × 20). The home makes ~20 reads for an Owner on a busy day (Today 6, À regarder ~10 with the
   administration's "À faire", Reprendre 4, favourites 1–4) against ~8 before: their queueing (~30 ms) plus drawing
   the five sections (the page's HTML 241 → 319 KB decoded) is the difference.
3. **Awaiting the layout's reads up front does not help** (last column: same or worse at a similar load); dropped.
4. **LCP varies widely** (p90 500–650 ms) because the largest text is the streamed briefing line: when the scripts are
   cached, hydration runs early and the line's paint can wait behind it.

*Where it stands*: every budget of §5 holds (FCP ≤ 300 ms, LCP ≤ 1.0 s, CLS 0, JS ≤ 425 KB, HTML ≤ 105 KB); the
20 % rule on FCP and LCP medians does not, cold or warm. Getting there would need far fewer round trips: one SQL
function per section (security invoker, so RLS still decides) would turn ~20 reads into ~3, but copies each module's
query in SQL (CLAUDE.md §15.2). **Decision (2026-11-30, at the merge)**: accepted as an explained exception to the
20 % rule. That rule guards an existing feature against getting slower; here the old page drew a greeting and four tiles
and the new one draws five sections of new content, while every absolute budget of §5 holds (first paint ≤ 300 ms, LCP
≤ 1.0 s, CLS 0, JS and HTML). Follow-up in Mission 28 pass 2: fewer round trips for the home, through one query per
section that the modules then use themselves (a single source, nothing copied), measured against this section's table.

### 7.14 Forms, calculators, timelines and comparisons in answers (CHAT_PARITY 15.3, 2026-11-30)

*Method*: production builds of the starting tree (`22bc33f`) and of the step, first-load chunks of
`.next/diagnostics/route-bundle-stats.json` gzipped at level 6 (the same script for both; it reads 479.0 KB for the
start where §7.12 reads 480.1 KB on another tree); tokens with `tests/integration/token-measure.test.ts`
(`MEASURE_TOKENS=1 MEASURE_SCENARIOS=new`, simulated provider, 3.5 characters a token), once with the new rules and
once with them taken out of `buildSystemPrompt` (local change, not committed); the calculator's frame in
`e2e/interactive-blocks.spec.ts` (one key typed through the browser's own editing, the result read in the next
`requestAnimationFrame`).

| Code (build) | Before | After |
|---|---:|---:|
| `/chat`, `/chat/[id]` first load, gzip | 490,530 B (479.0 KB) | 491,320 B (479.8 KB): +790 B |
| Shared by all routes | 233,721 B | 233,721 B |
| On demand: form · calculator (with its parser) · timeline · comparison | — | 2.8 · 3.5 · 1.4 · 1.8 KB gzip |

A first version with the four blocks' full checks in the registry (first load) measured +1,976 B; their checks now
run in the views and in our server's exports, the first load only seeing JSON with its lists (+1,121 B with the
comparison still checked there, +790 B without). Each lazy view costs about 120 B raw of loader in the first load.

| Tokens, new conversations (8 questions) | Before | After |
|---|---:|---:|
| Input per answer (median) | 2,917 | 3,124 (+207 on every answer: `INTERACTIVE_RULES`, 722 characters) |
| Cached prefix, breakpoints (median) · share | 2,043 · 70.0 % | 2,250 · 71.9 % |

| Calculator | Measure | Budget |
|---|---:|---:|
| One key typed → its results changed before the next frame (e2e, desktop, 3 runs) | yes; 5.2–14.2 ms to that frame | one frame |
| 1,000 recomputations of 12 chained results (unit, Node) | < 1 ms each | — |

### 7.15 Read aloud and deep research (CHAT_PARITY 17.1 and 17.4, 2026-11-30)

*Method*: production builds of the starting tree (`f5e0b25`, built again from a clean copy: its `/chat` first load
reads 492,446 B both times) and of each step of the change; first-load chunks of `.next/diagnostics/route-bundle-stats.json`
gzipped at level 6 (§7.14's script), the first load's modules compared one by one (each Turbopack module factory parsed
with acorn) to find what moved; on-demand chunks found by a string only they hold. Times: a local spec (not committed:
`next start` on :3700, simulated provider, desktop Chromium) measuring in the page the click on "Envoyer" → the answer's
first words, 8 ordinary turns after a warm-up, the starting build (:3701) and the change (:3700) alternated three times;
the research's click on "Lancer" → the first progress line drawn, in `e2e/research.spec.ts` (in-page clock).
Load average 2–4 during the runs (another agent's work on the same machine): differences under ~20 ms are noise.

| Code (build, gzip 6) | Before | After |
|---|---:|---:|
| `/chat`, `/chat/[id]` first load | 492,446 B | 492,578 B: **+132 B** |
| Shared by all routes | 234,194 B | 233,937 B (−257 B: modules regrouped) |
| On demand: read-aloud player (with `speech.ts`) · research plan dialog · research progress · Confronter's dialog | — | 3,017 B (2.9 KB) · 2,506 B · 1,104 B · 1,588 B |

How the +132 B was reached (each build measured): the first version imported `exports/blocks.ts` (`markdownToBlocks`,
already in the first load) from the read-aloud chunk; Turbopack then split the hoisted Markdown group in five modules
(the `react-markdown` / `remark` / registry group: 153.6 K characters became 32.9 K + 56.0 K + 49.9 K + 10.4 K + …) —
**+4,507 B**. The blocks are now computed by `message-item.tsx` on the click and handed to the player (`speech.ts` only
imports types): **+1,276 B**, the rest being the features' own code in the first load (the "+" menu item and its pill,
`send`'s research path and its progress events, the answer's read-aloud button and lazy loaders, the research error
lines) plus the estimate dialog shared by Confronter and the research (a module of its own once two chunks use it) and
a new icon (Telescope, 0.65 K characters). With the globe icon already in the first load (the web pages under an
answer) and **Confronter's dialog loaded on first use** (it was in every chat's first load; now `React.lazy`, kept
mounted once opened so it still closes with its motion): **+132 B** for both features. Rule kept in ARCHITECTURE §A1.9:
never import a first-load module from a lazy chunk without measuring.

| Time (simulated provider) | Before | After | Budget |
|---|---:|---:|---:|
| Ordinary turn, click → first words (median of 8; three alternated pairs) | 112 · 127 · 115 ms | 99 · 97 · 114 ms | ≤ 300 ms (time to first token) |
| Ordinary turn, same, earlier passes on a quieter machine (load 0.5) | 98 · 96 · 114 ms | — | |
| Research, click on "Lancer" → first progress line drawn (5 runs) | — | 125 · 147 · 242 · 257 · 158 ms | ≤ 300 ms |
| Research turn, our server before `meta` (`chat.turn` stages scope + intent + model + context + tools, 6 turns) | — | 84–184 ms (median 133) | |

Nothing was added to ordinary turns: the research's reads (its limit, the quote's credits and rates) run only when a
request carries `research`; an answer's actions gain one button (no work until clicked). The first progress line
comes right after `meta` (before any model call); the plan's dialog and the progress' chunks are fetched when the person
chooses "Recherche approfondie", so the first progress line does not wait for a chunk.

### 7.16 Workflows from the chat and guided mode (CHAT_PARITY 17.2, 17.3, Mission 22, 2026-11-30)

*Method*: production builds of the starting tree (`f5e0b25`) and of the change, first-load chunks of
`.next/diagnostics/route-bundle-stats.json` gzipped at level 6 (the §7.14 script); lazy chunks found by their test
ids. Cold loads with `e2e/perf-baseline.spec.ts` (desktop, `PERF_RUNS=5`, `PERF_ONLY_PAGES`), both builds served at the
same time (:3801 the start, :3800 the change) and **alternated three times** (15 samples per side and page), on a
shared machine (load 3.3–6.2 during the passes: another agent's work). A single unalternated pass after the change
(load 3.4, against 0.5 for the "before" pass) had read the editor 124 ms slower: load, not the change, as the
alternated passes show.

| Code (build) | Before | After |
|---|---:|---:|
| `/chat`, `/chat/[id]` first load, gzip | 492,447 B | 493,087 B: **+640 B** (budget +1 KB): the one regular expression (`schedule-offer.tsx`), its loader, the header's "1 tâche planifiée", the "⋯" item, the posted answer's line, the real-time flag |
| `/workflows/[id]` (the editor) first load, gzip | 384,577 B | 386,576 B: +1,999 B (guided mode's wiring in the copilot panel, the estimate's hook and line, the conversation setting) |
| `/workflows` first load, gzip | 369,491 B | 369,676 B: +185 B ("Décrire en une phrase") |
| On demand: the "Planifier" card (detector, card, estimate line) · guided mode's checklist | — | 6.1 KB · 2.1 KB gzip (the card read the graph module for its time zone at first: 11.0 KB; the zone now has its own file) |

| Cold load, desktop (median / p90, 15 samples each) | Before | After |
|---|---:|---:|
| Workflow editor (template): usable · TTFB · FCP | 446 / 583 · 76 / 102 · 212 / 320 ms | 450 / 508 · 78 / 98 · 220 / 284 ms |
| Workflow editor (50 steps): usable · TBT | 526 / 598 · 36 / 78 ms | 527 / 604 · 34 / 73 ms |
| Workflows home: usable | 186 / 335 ms | 178 / 224 ms |
| JS transferred, editor | 482.0 KB | 483.9 KB |
| Conversation (30 messages): usable · TTFB | 639 / 760 · 71 / 152 ms | 523 / 642 · 73 / 84 ms |
| New chat: usable | 212 / 296 ms | 197 / 279 ms |

No regression beyond noise. A chat turn is unchanged on our server (`chat-service.ts` untouched); the conversation
page reads one more indexed query in parallel (`scheduledTasksFor`, `workflows_conversation` partial index), not
visible in TTFB. The estimate is asked of our server only while it is shown (Exécutions tab, guided checklist, the
card), half a second after the last change that can change it.

### 7.17 The agent engine (Mission 23, 2026-11-30)

*Method*: production builds of the starting tree (`44fa8b4`) and of the change, first-load chunks of
`.next/diagnostics/route-bundle-stats.json` gzipped at level 6 (the §7.14 method; script kept outside the repository);
the run report's lazy chunk found by its test id. Cold loads and one streamed answer with a probe written for this
mission (not committed: `e2e/perf-baseline.spec.ts`'s readiness check timed out on both builds on this machine, the
same way, so its numbers could not be taken): one browser with the perf spec's seeded owner, the HTTP cache cleared
before each load, "usable" = navigation start → `main textarea` (new chat) or `main article` (30 messages) visible,
TTFB / FCP / DOMContentLoaded from the Navigation Timing entry; the answer = "Envoyer" → the first "[TEST]" text, then
the end, in an ordinary conversation (no app). Both builds served at once (:3711 the start, :3700 the change) and
**alternated, the order flipped each round** — 24 samples per side and page, three passes, on a shared machine (load
6.0–7.6: another agent's work). A first pass without the flip (16 samples, load 5.6) read the 30-message conversation
230 ms slower after the change and the new chat 54 ms faster: order and load, not the change, as the flipped passes show.

| Code (build) | Before | After |
|---|---:|---:|
| `/chat`, `/chat/[id]` first load, gzip | 492,087 B | 492,197 B: **+110 B** (budget +1 KB): the report's loader under an answer and the `agentRun` it carries |
| `/apps/[id]` first load, gzip | 366,087 B | 366,892 B: +805 B (the run form's level and connected apps, the editor's app tools) |
| `/admin/agents` first load, gzip | 300,796 B | 301,732 B: +936 B (the autonomy fields and the team tool's dialog) |
| `/`, `/apps` first load, gzip | 299,435 · 298,230 B | 299,449 · 298,244 B (+14 B each) |
| On demand: the run's report under an answer | — | 1.5 KB gzip |

| Desktop, median / p90 (24 samples each) | Before | After |
|---|---:|---:|
| New chat: usable · TTFB · FCP | 269 / 330 · 86 / 130 · 206 / 278 ms | 258 / 372 · 83 / 126 · 212 / 327 ms |
| Conversation (30 messages): usable · TTFB · FCP | 730 / 1,175 · 105 / 335 · 306 / 546 ms | 684 / 1,106 · 101 / 142 · 300 / 437 ms |
| An ordinary answer (no app): first text · end | 343 / 420 · 652 / 741 ms | 347 / 413 · 659 / 776 ms |
| JS transferred, new chat | 494,176 B | 494,282 B |

No regression beyond noise. **Ordinary chat turns** (no app) are unchanged on our server: the conversation's read
takes one more column (`agent_autonomy`), the plugin planner gets no policy (its word-based selection as before), the
engine passes the tools through untouched when there is no budget (unit-tested), and nothing new is awaited. **An
app's turn** reads its company settings row alongside the app (one query, side by side) and, only when it may call
connected apps without a company budget, our team's default budget (one small read); its loop adds one stop condition
evaluated between steps (arithmetic on the step's token counts). The admin's page and the app's page grow by under
1 KB each; nothing of the engine loads with the chat unless an answer has a run report.

### 7.18 Mission 28 pass 2 (2026-11-30)

*Method*: production builds of the starting tree (`44fa8b4`, `next start` on :3801) and of each step (:3800),
`AI_FAKE_PROVIDER=true`, on this 4-vCPU machine shared with another agent's builds and tests (1-minute load average
beside each row). Cold loads with `e2e/perf-baseline.spec.ts` (5 runs, the same accounts through `PERF_STATE_DIR` /
`PERF_REUSE_STATE`, `PERF_ONLY_PAGES`), the two builds alternated (start → step → start → step). Probes kept outside
the repository (deleted at the end): **kept elements** (an init script marks every element with a `data-testid` the
browser parses from the server's HTML, while the document is still loading; 1.5 s after the load, the probe counts
which of the page's messages, blocks and message box are still those elements); JavaScript per conversation (Resource
Timing, cache off); **server time** (`fetch` with the session's cookies, first and last byte, 7–15 runs per page, the
two servers alternated request by request); our console's usage page (open it, change the exchange rate, click →
saved notice, long tasks after the click); Long Animation Frames with their scripts; the database API's requests per
page render (Kong's log). The home page's old version (`1b2a386`, §7.13) was built again and served on :3802 for item 4.

**1. Answer blocks were mounted twice when a conversation opened.** Two causes, found with the kept-elements probe
and a React DevTools-style hook (which context providers changed in each commit, which Suspense boundaries left the
dehydrated state):
- *The conversation's `loading.tsx`.* It put the page in a Suspense boundary that React 19.2's server renderer
  reveals in batches (about 300 ms after its fallback). When the page's code ran first — a reload, its scripts
  cached — hydration found that boundary still pending; the layout then changed a context (the sidebar's chat list
  marking the conversation as seen, motion's presence) and React gave up on the pending boundary and drew the whole
  page again on the client: every message, block and the message box were new elements.
- *Each lazy block view had its own Suspense boundary.* A view whose code had not arrived when hydration reached it
  left that boundary waiting (dehydrated); the same context changes made React draw it again: the server's elements
  removed, the placeholder, then a new view about half a second later. Text typed into the server's form was lost
  (React keeps a value typed before hydration in the element, but the element was replaced).

*Fix*: the conversation's `loading.tsx` is removed (the page is in the shell: nothing is revealed late; between pages
`NavigationPending` shows the chat's skeleton after 150 ms, as for the other pages). The views are declared with
`next/dynamic`, so the server's HTML asks for the code of the kinds it shows (a preload link, those kinds only), and
a block drawn by the server has no boundary of its own: if its code is still on its way when the page is hydrated,
the suspension reaches the root, where React simply waits (nothing hydrated yet, so no context can change), then
hydrates the block in its own elements. Formulas (KaTeX, 76 KB gzip) and the Video Editor's plan (zod) are too heavy to
wait for: the server draws their placeholder and the page draws them once, after hydration. Blocks that appear later
(a new answer, earlier messages shown) keep their boundary and placeholder. The form and the calculator take what was
typed before their code ran as their own values. A first attempt (the views' code sent with every conversation page,
as client references given to the chat) held the blocks in place too but cost +13 KB gzip on every conversation,
blocks or not: dropped.

| Server elements still in the page after hydration (4 opens each, load 2.7–4.1) | Start | After |
|---|---:|---:|
| Conversation with a form, a calculator and a quiz: reload | 0 of 7 (the whole page drawn again) | **7 of 7** |
| … opened in a new tab | 4 of 7 (the 3 blocks drawn again; once 0 of 7) | **7 of 7** |
| Conversation without blocks: reload · new tab | 0 of 3 · 3 of 3 | **3 of 3 · 3 of 3** |
| e2e: a form typed into the moment the server's page shows it (≈ 200–700 ms after the click) | its element replaced, text gone | element, text and value kept |

| JavaScript per conversation, cold (incl. prefetch; load 3.7–6.9) | Start | After |
|---|---:|---:|
| Without blocks · with a form · with a quiz and a calculator | 588.3 · 591.5 · 594.5 KB | 588.5 · 591.7 · 594.8 KB |
| `/chat/[id]` first load (build, gzip) | 492,079 B | 492,279 B (+200 B); 493,627 B on the tree merged with Mission 23 |

| Desktop cold load, item 1 alone (median of 5, two alternated pairs, load 3.0–5.2) | Start | After |
|---|---:|---:|
| Conversation (30 messages): TBT · LCP | 164–175 · 300–712 ms | **0 · 276–316 ms** |
| Conversation (600 messages): TBT · LCP · FCP | 129–176 · 536–568 · 200–244 ms | **0–1** · 388–452 · 388–452 ms |

The TBT was the whole page drawn a second time. Without the loading file the first paint is the page itself (FCP =
LCP); with up to 1,000 messages sent, the 600-message conversation's FCP was over the 300 ms budget: item 2.

**2. The conversation page sent up to 1,000 messages to draw 20.** It now sends the newest 100 (`TIMELINE_PAGE`,
`conversations/server/queries.ts`); the timeline draws 20, then 60 more per click, and once those are all shown the same
button ("Charger les messages précédents") loads the 100 before them (`loadEarlierMessagesAction`, as often as asked),
with their sources, learning and app actions. Rights: read with the person's session (RLS: in a group, never before
the history a participant was given; the count of older ones by `conversation_older_messages`, which stops there too);
integration test `timeline-pages` (a group participant added from the 150th of 250 messages pages to the 150th and no
further; a colleague outside the conversation, another company and our team get nothing) and `data-lifecycle` (pages
through 1,500 messages to the first, sources of an earlier page included). The reading position: the scroller is
anchored to its end, so messages added above do not move (e2e `long-pages`: the oldest message shown stays within
1 px; the loaded messages do not replay an entrance; the button keeps the keyboard, a spinner while it loads). Server:
the conversation and its messages are read together, the older-message count beside the sources, learning and app
actions, and the reads that need only the address (handover, meeting, scheduled tasks) start first.

| Cold load, median of 5 (two alternated pairs) | Start | After (items 1 + 2) |
|---|---:|---:|
| Desktop, 30 messages: FCP · LCP · TBT (load 5.2–8.6) | 360–408 · 680–724 · 180–213 ms | 272–396 · **272–396** · **0–36** ms |
| Desktop, 600 messages: FCP · LCP · TBT | 280–288 · 668–1,052 · 207–225 ms | 296–396 · **296–396** · **0–56** ms |
| Desktop, 600 messages: HTML transferred · decoded | 96 · 897–903 KB | **76 · 491–498 KB** |
| Low-end (CPU 4×, Fast 3G), 30 · 600 messages: LCP (load 5–7) | 2,164 · 2,048 ms | **1,704 · 1,808 ms** |
| … TBT | 1,316 · 1,276 ms | **722 · 696 ms** |
| … FCP | 1,676 · 1,688 ms | 1,704 · 1,708 ms (network-bound, §7.7) |
| Server, last byte (15 alternated requests, load 5–6): 30 · 600 messages | 223 · 333 ms | 215 · **207 ms** |

The start's FCP was the skeleton of the loading file; the page's content came with its LCP. Now the first paint is
the content: FCP is about the start's (within the load's noise: under 300 ms in the quieter pair, 396 ms at load 8.6),
and the content arrives 40–60 % sooner.

**3. Our console's long lists.** The usage table drew every company (4,293 local test companies), the companies
list sent every company and read every company's credits (`platform_company_credits`: one quota check per company,
≈ 700 ms in the database), the team page every member (1,164 test accounts), the audit read every member to name 100
events' authors, and one company's page read every company to find it. Now: companies and their search come a page at
a time from the database (`platform_companies_page`, a page of `platform_list_companies` — the list's one source —
with the number of matches; credits of the rows shown only, `platform_company_credits_of`; migration
`20261130600001`, additive, team only, metadata only, integration test `console-lists`); the usage totals still count
every company but the table shows 50 rows (costliest first, searched by name) and its pages are read side by side
(`readPagesAtOnce`); the team page shows 50 at a time, newest first, searched; the audit reads the people its events
name; a company's page reads that company only. One shared search and "Afficher plus" (`components/ui/list-controls.tsx`,
kept in the address: `q`, `shown`; rows added fade in; the button keeps the keyboard). With the list fast, the 50
companies rows' plan menus (256 local test plans each) were hydrated in one 2-second task (Long Animation Frames: React's
scheduler, Radix's `SelectItem`): each row shows a stand-in with the trigger's look and mounts its menu, opened, on first
use (hotspot 9).

| Our console, server (7 alternated requests, load 2.1–3.6) | Start | After |
|---|---:|---:|
| Usage: last byte · HTML | 887 ms · 10.8 MB | **204 ms · 281 KB** |
| Companies | 4,034 ms · 2.3 MB | **118 ms · 369 KB** |
| Team | 160 ms · 2.3 MB | **78 ms · 225 KB** |
| Audit | 67 ms | 58 ms |
| One company's page | 423 ms | **113 ms** |

| Browser, desktop (load 1.6–2.1) | Start | After |
|---|---:|---:|
| Usage: page usable (4 runs) | 2.6–3.6 s | **0.45–0.57 s** |
| Usage: click "Enregistrer" (exchange rate) → saved notice | 9.8–14.6 s | **0.43–0.48 s** |
| … long tasks after the click | 740–1,006 ms | **0** |
| Companies, cold (median of 5, two pairs): usable · TBT · HTML | 4,043–4,207 ms · 0 · 289 KB | **441–455 ms · 0 · 56 KB** |
| Companies: long frames ≥ 100 ms on opening (Long Animation Frames) | one of 108 ms | none (1.8–2.2 s before the plan stand-in) |

**4. The home page: fewer round trips — not done.** Measured against the old page (built again, alternated with the
start, `e2e/home-perf.spec.ts`, load 1.2–2.7):

| Home, busy day, Owner (median) | Old page (`1b2a386`) | Now | Gap |
|---|---:|---:|---:|
| Server: first · last byte | 52–56 · 60–63 ms | 93–97 · 125–128 ms | +100 % last byte |
| Cold: FCP · LCP | 144–152 · 144–152 ms | 232 · 232–240 ms | **+53–61 %** |
| Warm: FCP · LCP | 116–124 · 124–128 ms | 164–168 · 484–492 ms | +35–41 % FCP |
| Database API requests per render (Kong's log, the perf owner) | 12 | 31 | |

The 31 requests (frame 12, then "Aujourd'hui" 6, "À regarder" ~12 for an Owner, "Reprendre" 3, favourites 1) all start
together and queue on the local API's database pool (10 connections); each section is one round trip, so only fewer
requests shorten the page. Getting back within +20 % needs about half of them gone: one SQL function per module read
(the modules' own loaders then calling it: a single source), composed into one function per section — about ten
functions with their RLS and isolation tests. That did not fit in this pass beside items 1–3 and 5; it is the next
step (MASTER_PLAN §28).

**5. Hotspots 8–10 and the slow profile.** Done:
- *Theme (hotspot 8)*: the theme, background and motion choices are kept in cookies written by the browser (like the
  sidebar and the glass tone); the server action that saved them redrew the whole app (`revalidatePath("/", "layout")`)
  and emptied the router's cache. Clair ↔ Sombre (4 toggles, load 2.7–5.3): one request of 196 KB after each click →
  **none**; the choice still survives a reload.
- *Largest text never faded*: `.motion-rise` on a page block that may hold the page's largest text (MOTION.md): our
  console home's alerts — cold LCP 1,472–1,512 → **920–976 ms** (two alternated pairs, load 1.4–2.6); the companies list
  (with its content, 516–544 ms in the final pass); Plugins' closing note (in this database the Plugins page's LCP was already its FCP,
  172–204 ms, start and after).
- *Console companies list (hotspot 9)*: above (item 3).
Not done: the sidebar fold (hotspot 8, the attribute on `<html>` and its layout reads), the workflow editor on a slow
device (hotspot 10), and the low-end first visits to the fast member pages (+6 to +13 % since pass 1, §7.8).

**Final pass** (the tree merged with Mission 23, start → after, one alternated pair, load 0.7–2.1; desktop):

| | Start | After |
|---|---:|---:|
| Cold, conversation 30 · 600 messages: LCP · TBT | 372 · 576 ms · 162 · 166 ms | **328 · 368 ms · 0 · 0** |
| Cold, conversation 600 messages: FCP · HTML | 224 ms · 97 KB | 368 ms · **78 KB** (FCP is the content now: = LCP) |
| Cold, console companies: usable · LCP · HTML | 4,201 · 164 (skeleton) ms · 295 KB | **440 · 516 ms · 58 KB** |
| Cold, console home: LCP | 1,532 ms | **956 ms** |
| Cold, member home · Plugins · new chat: LCP | 268 · 180 · 184 ms | 368 · 192 · 204 ms (unchanged code; noise) |
| Navigation, first visit → conversation 30 · 600 messages | 389 · 361 ms | 373 · **226 ms** |
| Navigation, our console home → companies: first visit · revisit | 6,298 · 1,739 ms | **363 · 88 ms** |
| Home page (home-perf, merged build): server last byte · cold FCP · warm FCP | — | 113 · 220 · 156 ms (as before: item 4) |

**Decision at the merge (2026-11-30): the conversation's first paint.** The 600-message conversation's FCP went 224 →
368 ms in the final pass (over the 300 ms budget and the 20 % rule) because the first paint is no longer a skeleton: it
is the conversation itself, which arrives 36–60 % sooner (LCP 576 → 368 ms; 30 messages 372 → 328 ms) with no second
drawing of the page (TBT 166 → 0 ms). FCP counts any pixel, and the pixel it used to count was a placeholder; what a
person waits for, the messages, came later before. Accepted as an improvement, not a regression. Putting a loading
boundary back would bring back the double drawing that lost a form's text (item 1). Next step, measured against this
table: the conversation page's server time (R6: fewer and parallel reads before the first byte) to bring the content
itself under 300 ms.

**Budgets (§5)** on the pages measured here: conversations' desktop LCP 272–396 ms and TBT 0–56 ms (budget 150),
low-end LCP ≤ 1.81 s; CLS 0 (one sample of 0.01); JavaScript within budget (+200 B on the chat); console companies TBT
0 (budget 250). **Open: the conversations' FCP.** Without the loading file the first paint is the conversation itself,
after the page's whole server time (≈ 200 ms: the layout's reads, then the conversation's): FCP = LCP = 272–396 ms in
the alternated pairs and 328 · 368 ms (30 · 600 messages) in the quiet final pass, over the 300 ms budget; the start
painted its skeleton at 224–408 ms and its content at 372–1,052 ms. By §5's letter the 600-message FCP is a
regression (224 → 368 ms in the final pass) although the content arrives sooner; putting a loading boundary back
brings the whole-page redraw back (item 1). The way down is the conversation page's server time (R6, the `messages`
row checks; its remaining round trips), not a skeleton. The home page stays the documented exception of §7.13 (item 4).

### 7.19 Mission 27c — the motion pass (2026-11-30)

*Method*: production builds of the starting tree (`6769192`) and of the pass, `AI_FAKE_PROVIDER=true`, on this 4-vCPU
machine shared with another agent's builds and tests (1-minute load average beside each block). Code: first-load chunks
of `.next/diagnostics/route-bundle-stats.json` and the stylesheets, gzipped at level 6 (script kept outside the
repository). `e2e/perf-baseline.spec.ts`, desktop profile, 5 runs, the same accounts for both builds (`PERF_STATE_DIR` /
`PERF_REUSE_STATE`), the relevant parts only (cold loads of the member home, new chat and both conversations; streaming;
frame budget during animations): the two runs were not alternated and the start ran at a higher load, so they read as
"no regression", not as gains. `e2e/home-perf.spec.ts` (`HOME_PERF=1`): three alternated pairs (start on :3701, after
on :3700; the third pair in reverse order). The right panel: a probe outside the repository (frame intervals by
`requestAnimationFrame` and long tasks from the click to 600 ms later, 5 openings, desktop and with the CPU slowed 4×).

| Code (build, gzip) | Start | After |
|---|---:|---:|
| Shared by all routes | 233,643 B | 233,643 B (0) |
| `/chat`, `/chat/[id]` first load | 494,767 B | 494,832 B (+65 B) |
| Member home · Conscience · our console's home | 300,967 · 364,309 · 292,204 B | 301,025 · 364,367 · 292,245 B (+41–58 B) |
| Workflow editor | 387,366 B | 387,410 B (+44 B); 435,691 B (+47 KB) with gliding tabs, reverted (MOTION_AUDIT O2) |
| Stylesheets | 37,307 B | 37,251 B (−56 B) |

| Desktop cold load, median of 5 (start load 3.3–4.6, after 1.8–1.9): FCP = LCP · CLS · TBT | Start | After |
|---|---:|---:|
| Member home | 308 · 0 · 0 ms | 252 · 0 · 0 ms |
| New chat | 256 · 0 · 0 ms | 176 · 0 · 0 ms |
| Conversation (30 messages) | 392 · 0 · 14 ms | 288 · 0 · 6 ms |
| Conversation (600 messages) | 392 · 0 · 9 ms | 316 · 0 · 0 ms |

The LCP elements are the same on both builds (the same paragraph on the home, the new chat's heading, the conversation's
last answer).

| Home page (home-perf), medians of 7 per run, 3 alternated pairs (load 3.6–7.4) | Start | After |
|---|---:|---:|
| Cold FCP | 248 · 248 · 300 ms | 292 · 296 · 240 ms |
| Cold LCP | 548 · 496 · 488 ms | 572 · 500 · 500 ms |
| Warm FCP | 208 · 192 · 192 ms | 188 · 152 · 212 ms |
| Warm LCP | 532 · 512 · 480 ms | 524 · 484 · 512 ms |
| CLS | 0 | 0 |

The home's LCP is its briefing line, a streamed section: it lands either with the first paint (≈ 210–250 ms) or with
its stream (≈ 480–560 ms), on both builds. The cold FCP's ±50 ms swings follow the order of the pair (the reversed pair
inverts them), not the build: the HTML and the stylesheets are the same within 0.1 KB, and no entrance was added there.

| Streaming an answer (desktop, 5 answers; start load ≈ 4, after ≈ 1.9) | Start | After |
|---|---:|---:|
| First token · characters per second | 199 ms · 759 | 161 ms · 759 |
| Frames · missed vsync · work over 16 ms · longest work | 80 · 1.3 % · 3.7 % · 40 ms | 77 · 0 % · 1.3 % · 23 ms |
| Long tasks | 0 | 0 |

| Frames during animations (desktop, 5 runs): missed vsync · longest interval · longest work | Start | After |
|---|---:|---:|
| Sidebar fold / unfold | 0 % · 16.8 · 13.8 ms | 0 % · 16.8 · 17.6 ms |
| Page entrance, Conscience → Home | 1.8 % · 33.3 · 39.3 ms | 0 % · 16.8 · 14.2 ms |
| Workflow canvas, 50 steps (pan, 12 zooms) | 0 % · 16.8 · 16.8 ms | 0 % · 16.8 · 9.8 ms |
| AnimatedNumber change | 0 % · 16.8 · 8.5 ms | 0 % · 16.8 · 5.1 ms |

| The right panel opening (click → +600 ms, 5 openings) | Start (no motion) | After (slides in, 220 ms) |
|---|---:|---:|
| Desktop: frames · longest frame · frames over 25 ms · long tasks | 39–41 · 17 ms · 0 · none | 39–41 · 17 ms · 0 · none |
| CPU 4× slower: longest frame · frames over 25 ms · long tasks | 33–83 ms · 1 · 3 of 5 (58–75 ms) | 33–50 ms · 1 · 2 of 5 (50–51 ms) |

The one long frame at 4× is the panel's React render on the click, there before and after; the slide runs on the
compositor (transform and opacity) and adds no frame. With reduced motion the panel is at full opacity with no
transform 30 ms after the click (`e2e/motion.spec.ts`).

**Budgets (§5)**: `/chat` +65 B (≤ 1 KB asked), the shared chunk unchanged, LCP and CLS unchanged on the chat and the
home, no long task added. The one opportunity that broke a budget (gliding workflow tabs, +47 KB on that route) was
reverted.

### 7.20 Mission 28 pass 3: the home and conversation pages' server time (2026-11-30)

*Method*: three production builds served side by side — the old home page (`1b2a386`, :3802), the starting tree
(`6769192`, :3801) and this pass (:3800) — `AI_FAKE_PROVIDER=true`, on this 4-vCPU machine shared with another agent's
builds and e2e runs until ≈ 21:00 (1-minute load average beside each row). Home: `e2e/home-perf.spec.ts` (`HOME_PERF=1`),
three rounds, the builds alternated within each round (old → start → this pass). Conversations: `e2e/perf-baseline.spec.ts`,
desktop cold loads of the member home, the new chat and the conversations of 30 and 600 messages, two alternated pairs
(start → this pass → start → this pass, the same accounts through `PERF_STATE_DIR` / `PERF_REUSE_STATE`). Probes kept
outside the repository (deleted at the end): server time with the same Owner's cookies, the three servers alternated
request by request (25 each); the database requests of one render (a logging `fetch` in a temporary build; then
`pg_stat_statements` before and after five renders); the time each read takes in the database (as the Owner, `EXPLAIN
ANALYZE`); CPU profiles of the server (`--cpu-prof`, mapped to the sources).

**What it cost, measured before changing anything.**
- *The home made 30 database requests per render for an Owner's busy day* (ctx 3, layout 3, frame 4, "Aujourd'hui" 5,
  "À regarder" 11, "Reprendre" 3, favourites 1). Each costs our server ≈ 1 ms of CPU (the HTTP call, reading the session
  cookie again — 8 ms per home render in `@supabase/ssr`'s cookie code alone —, the JSON) and the database its own setup,
  on the same 4 cores as the rendering: the server spent ≈ 145 ms of CPU per home render (profile).
- *The sections' reads started a round trip late*: the page awaited its frame's reads before returning the sections,
  so their 21 requests left ≈ 20 ms after the frame's.
- *Two reads were slow in the database, not on the wire*: the recent artifacts (62 ms: the messages policy runs two
  checks on **every** message of the six recent conversations, ≈ 85 µs a message, 630 messages here) and the company's
  plan (51 ms: the plans policy finds a member's plan by walking every company on that plan — 4,000 local test
  companies on one plan).
- *A conversation's newest 100 messages* paid the same per-message check: 106 ms for the newest 100 of 600 when the
  planner reads them with a bitmap scan (it then checks all 600 before sorting; with the index it stops at 100), then
  a second round trip for their sources, learning, app writes and the older count, and the colleagues who could join
  waited for all of it.
- *The conversation page is mostly rendering*: ≈ 200 ms of server CPU per render of the 30-message conversation (React's
  server rendering ≈ 36 ms, the Markdown of 10 answers ≈ 27 ms — of which ≈ 15 ms is the "has a table" check of each
  answer, a second full Markdown parse —, Radix ≈ 13 ms, garbage collection ≈ 21 ms, Node's streams and HTTP ≈ 27 ms);
  its reads were ready ≈ 106 ms after the request, its first byte left ≈ 140 ms later.

**What changed** (docs/ARCHITECTURE.md §A1.12; rights in docs/SECURITY.md §1 "Page reads in SQL"):
1. Each module's list is one SQL function of that module (migration `20261130700001_page_reads.sql`), returning the rows
   the request returned; the module's loader calls it and maps it with the module's mapper; the home's section functions
   (`home_today`, `home_attention`, `home_continue`, `home_setup`) call the same functions inside the database. The
   requests they replaced are deleted (no second source).
2. The home starts every section's reads right after the session's context (`preloadHome`), beside the frame's.
3. The messages policy is checked once per conversation (who may open it, from which message) for a conversation's
   page (`private.conversation_page_messages`, inside `conversation_timeline`) and for the recent artifacts; the plan is
   read after checking the membership once (`company_plan`). Security definer, each with the policy's own rule; tested
   against the requests they replace for six kinds of reader (`tests/integration/page-reads.test.ts`).
4. A conversation's timeline is one request; the page starts what needs only its address (the conversation and its
   timeline, participants, handover, meeting) before the session's context, reads the members at once and the
   conversation's client as soon as its row is back, and takes the company's deletion date from the membership (one
   read fewer, also on the new chat).
5. The sidebar's conversation list embeds the reader's own participant row (one request instead of two on every member
   page); `favoriteApps` is cached per request; the export blocks' Markdown reader is built once (−15–25 % per parse,
   exact same tree).

| Database requests per render (API log, then `pg_stat_statements`) | Old home | Start | This pass |
|---|---:|---:|---:|
| Home, Owner, busy day | 12 | 30 | **11** |
| Conversation (no client, no agent, no team memory) | — | 29–30 | **23** |
| Database time of the slowest reads, alone: artifacts · plan · newest 100 of 600 messages | — | 62 · 51 · 106 ms | **3 · 1 · 2 ms** (the whole timeline with its JSON: 12 ms) |
| Server CPU per render (profile, includes the profiler's cost): home · 30-message conversation | — | ≈ 145 · ≈ 200 ms | ≈ 79 · ≈ 160 ms |

| Home, busy day, Owner (`home-perf`, median; three rounds) | Old page (`1b2a386`) | Start (`6769192`) | This pass |
|---|---:|---:|---:|
| Load (1 min) during the rounds | 2.4 · 3.4 · 1.4 | 2.2 · 2.5 · 1.6 | 2.5 · 3.3 · 2.0 |
| Server: last byte (every section) | 86 · 94 · 57 ms | 126 · 108 · 104 ms | **81 · 75 · 79 ms** |
| Server: first byte | 74 · 80 · 49 ms | 86 · 71 · 69 ms | 72 · 68 · 70 ms |
| Cold: document complete | 91 · 59 · 66 ms | 144 · 125 · 118 ms | **84 · 82 · 74 ms** |
| Cold: FCP | 220 · 144 · 140 ms | 224 · 192 · 232 ms | 216 · 204 · 192 ms |
| Cold: LCP | 220 · 148 · 140 ms | 480 · 480 · 500 ms | **216 · 204 · 192 ms** |
| Warm: FCP | 132 · 120 · 112 ms | 228 · 152 · 144 ms | **148 · 136 · 140 ms** |
| Warm: LCP | 132 · 120 · 112 ms | 532 · 436 · 464 ms | **148 · 136 · 148 ms** |
| CLS · HTML · JS transferred (cold) | 0 · 63 KB · 393.6 KB | 0 · 79–80 KB · 391.2 KB | 0 · **76 KB** · 391.2 KB |

| Home, the probe's Owner (two long conversations too), alternated per load (load 2–4) | Old page | Start | This pass |
|---|---:|---:|---:|
| Server last byte (21 then 25 runs, load 2–3 then 1.7) | 78 · 84 ms | 155 · 147 ms | **87 · 102 ms** |
| Cold FCP · LCP (11 runs) | 172 · 172 ms | 260 · 412 ms | 244 · 244 ms |
| Warm FCP · LCP (11 runs) | 164 · 164 ms | 260 · 284 ms | 204 · 204 ms |
| Cold FCP with the page's scripts blocked (7 runs, load 3.5) | 188 ms | — | 220 ms |

*Reading it (home)*: the server is back near the old page (last byte median 79 vs 86 ms in `home-perf`, +8 % to
+39 % in the quietest rounds) with 11 requests instead of 30. The largest text (the briefing line) now comes with the
first paint: **LCP = FCP** cold and warm (−280 to −310 ms against the start). Against the old page's first paint:
**warm FCP +17 %** (median 140 vs 120 ms: within the 20 % rule), **cold FCP +42 %** (median 204 vs 144 ms; per
round −2 %, +42 %, +37 %): not within it. What remains is after the document: cold, the page paints ≈ 100–120 ms
after its HTML is complete against ≈ 75–85 ms for the old page, with or without its scripts (blocked scripts: +17 %);
it draws five sections (334 KB of HTML decoded against 241 KB) where the old page drew four tiles. That is the page's
content, not its reads — the rule this pass could act on (server time, round trips) is met; the cold first paint stays
the exception decided in §7.13, now +37–42 % instead of +53–61 %.

| Conversations, desktop cold loads (`perf-baseline`, median of 5, two alternated pairs, load 0.8–1.5) | Start | This pass |
|---|---:|---:|
| 30 messages: TTFB · FCP · LCP · TBT | 141 · 272 · 272 · 0 / 127 · 264 · 264 · 0 ms | 119 · 260 · 260 · 0 / 141 · 280 · 292 · 3 ms |
| 600 messages: TTFB · FCP · LCP · TBT | 196 · 320 · 344 · 0 / 178 · 308 · 308 · 8 ms | **138 · 300 · 300 · 0 / 133 · 252 · 304 · 15 ms** |
| Member home (the spec's Owner): FCP · LCP | 244 · 376 / 248 · 264 ms | 196 · 196 / 240 · 240 ms |
| New chat: LCP | 140 / 188 ms | 184 / 188 ms |
| HTML transferred: 30 · 600 messages | 73 · 75–76 KB | 73 · 76 KB |
| Server last byte, the probe's conversations (25 alternated, load 1.7): 30 · 600 messages | 149 · 160 ms | 144 · 152 ms |

*Reading it (conversations)*: the reads are no longer the page's cost — they are ready ≈ 55 ms after the request
instead of ≈ 106 ms (trace), and the 600-message page's first byte comes 45–58 ms sooner in the spec's fresh
conversations (where the per-message check ran over all 600 messages). In this quiet pass the content is painted at
**260–292 ms (30 messages) and 300–304 ms (600 messages)** (FCP = LCP; before 264–272 and 308–344 ms). The target —
the content under 300 ms — is met for 30 messages and reached at its edge for 600; not with a margin. The rest of the
server time is rendering (≈ 160 ms of CPU per render with the profiler: React's server rendering, the Markdown of each
answer drawn and its second parse for the "table" check, Radix, garbage collection), in UI components this pass could
not touch (the motion pass was changing them in parallel). Next, measured against this table: the "has a table" check
done once per answer instead of a second full parse in `message-item.tsx` (≈ 15 ms here), and the screen's own data
(`getChatPageData`: 9 requests) in one or two functions of their modules as done for the home.

**Not done here**: the session's context (3 requests on every page: profile, memberships, our team) as one function;
the page's own data of a conversation (above); the Markdown and Radix costs of the timeline (UI). **Budgets (§5)**:
FCP ≤ 300 ms and LCP ≤ 1.0 s hold on every page measured (the 600-message conversation at 300 ms); CLS 0; JavaScript
transferred identical before and after (home 385.0 KB in `perf-baseline`, 391.2 KB in `home-perf`; new chat 582.3 KB;
conversations 619.3 KB — already over §5's 590 KB at the start, not changed here); TBT ≤ 15 ms. The New chat's LCP moved 140 → 184 ms in one pair and
not in the other (188 / 188 ms): within the noise; its server reads one request fewer.

### 7.21 Mission 28 pass 4: the conversation page's rendering, the chat screen's data, the session's context (2026-11-30)

*Method*: production builds of the starting tree (`ef249bf`, `next start` on :3801) and of each step on :3800 (item 1;
items 1 + 2; items 1 + 2 + 3), `AI_FAKE_PROVIDER=true`, on this 4-vCPU machine shared with another agent's builds and
e2e runs (1-minute load average beside each row: it went from 0.7 to 6.8 during the pass). Probes kept outside the
repository (deleted at the end): **server CPU per render** (the server process's user + system time from `/proc`, and
its main thread's run time from `schedstat`, 10 rounds of 10 renders, the two servers alternated by round, the same
Owner's cookies); **server time** (first and last byte, 20–40 requests per server, alternated request by request);
**CPU profiles** taken through the inspector after a warm-up (30 renders of the 30-message conversation, mapped to the
sources with the build's source maps); **database API requests per render** (a preloaded `fetch` wrapper logging the
server's calls to the local API, 5 renders); the session's three reads against the new function straight on the API
(300 alternated calls). Cold loads with `e2e/perf-baseline.spec.ts` (desktop, 5 runs, `PERF_REUSE_STATE`,
`PERF_ONLY_PAGES`), the two builds alternated; the last two pairs started only once the load was under 1.5. Home with
`e2e/home-perf.spec.ts`, four rounds per build, alternated.

**What it cost, measured first** (the start, 30 warm renders of the 30-message conversation, profiler on, load ≈ 1.5):
≈ 123 ms of server CPU per render — React's server rendering ≈ 32 ms (self time in Next's runtime), the Markdown parser
≈ 23 ms, of which **≈ 12 ms was the "has a table" check** (`hasTable`: each of the 10 answers drawn parsed a second time
for the export menu, and again in the browser at hydration), the database requests ≈ 28 ms (`@supabase/ssr`'s cookie
and session code ≈ 15 ms, Node's `fetch` ≈ 13 ms, for 22 requests), Radix ≈ 9 ms, garbage collection ≈ 12 ms. Database
API requests per render: **conversation 22** (session 3, layout 2, conversation and timeline 6, the chat screen's
data 9, colleagues and tasks 2), **new chat 15**, **home 11**.

**What changed** (docs/ARCHITECTURE.md §A1.12 "Pass 4"; rights in docs/SECURITY.md §1 "Page reads in SQL"):
1. *The table check runs when the export menu is opened* (`message-item.tsx`: `ExportFormats`, drawn inside the open
   menu, calls the same `hasTable` the export route uses — the answer cannot differ). Not one extra parse per answer
   drawn, on our server or in the browser. Also: the source sheet is drawn only under an answer with sources, and
   "save to memory"'s dialog the first time it is asked for (then kept, for its closing motion). Unit test
   `message-render`: drawing an answer (table or not, finished or streaming) never runs the check.
2. *The chat screen's own data is one request*, `chat_page_data`, made of the modules' functions (each now its read's
   one source, migration `20261130800001`): conversation 22 → 15 requests, new chat 15 → 8.
3. *The session's context is one request*, `my_session_context` (migration `20261130800002`): 2 requests fewer on every
   signed-in page and action (conversation → **13**, new chat → **6**, home → **9**).

| Server CPU per render (main thread; all threads in brackets), servers alternated by round | Start | After |
|---|---:|---:|
| Item 1 alone, 30 · 600-message conversation (load 3.1–3.7) | 91.5 · 89.1 ms (128.4 · 105.8) | 90.1 · 78.4 ms (115.6 · 95.4) |
| Items 1 + 2, 30-message conversation · new chat (load 3.8–5.2) | 87.2 · 38.7 ms | 73.0 · 33.3 ms |
| All three, 30 · 600-message conversation (load 1.4–2.6) | 85.7 · 85.2 ms (114.7 · 99.8) | **71.6 · 70.7 ms** (104.4 · 79.9) |
| All three, new chat (load 3.2–3.8) | 33.9 ms (39.6) | 29.8 ms (35.5) |
| All three, home (load 0.75) | 39.1 ms (51.1) | 39.0 ms (50.7) |

| CPU profile, 30-message conversation, per render (two alternated pairs, load 1.9–2.5) | Start | After |
|---|---:|---:|
| Busy (profiler on) | 121 · 106 ms | **95 · 85 ms** |
| The "has a table" check | 12.2 · 10.9 ms | 0 |
| Markdown parser (all callers) | 21.6 · 20.8 ms | 11.6 · 11.4 ms |
| Database requests: `@supabase/ssr` + `fetch` | 27.9 · 23.4 ms | 20.2 · 18.1 ms |
| Garbage collection | 12.3 · 9.4 ms | 8.2 · 8.0 ms |
| Unchanged: the answers' own drawing (`react-markdown`, its parse included) · Radix | 13 · 8.5 ms | 14 · 7.7 ms |

| Server time, last byte (median, alternated request by request) | Start | After |
|---|---:|---:|
| 30-message conversation · 600 messages (20 each, load 2.7–3.4) | 97.6 · 102.5 ms | **78.8 · 84.5 ms** |
| New chat (20 each, load 3.0) | 51.5 ms | 43.5 ms |
| Home (20 each, load 3.0; then 40 each, load 0.7) | 50.1 · 58.3 ms | 47.2 · 59.9 ms |
| The session's reads on the database API (300 alternated) | 3.87 ms (three at once) | 3.93 ms (one function) |

The session's read is no faster on the wire (three requests at once took as long as one): what item 3 saves is our
server's CPU per request, ≈ 1 ms each — on the conversation and the new chat it is inside the rows above; on the home
it is within the noise.

On the tree merged with Mission 27b (load 1.5–2.3, 20 alternated requests, the Owner's sidebar list grown by the spec's
runs: HTML +30 KB): last byte 105.9 → **92.9 ms** (30 messages), 110.2 → **93.9 ms** (600), new chat 58.0 → 51.2 ms.

| Cold loads, desktop (`perf-baseline`, median of 5): FCP = LCP · TTFB | Start | After |
|---|---:|---:|
| The table check alone, two pairs (load 2.5–4.3): 30 messages | 396 · 272 ms | 244 · 240 ms |
| … 600 messages | 312 · 244 ms | 240 · 260 ms |
| All three, two quiet pairs (load 0.7–1.5): **30 messages** | 280 · 272 ms (TTFB 141 · 123) | **232 · 232 ms** (TTFB 113 · 106) |
| … **600 messages** | 284 (FCP 276) · 232 ms (TTFB 125 · 117) | **240 · 236 ms** (TTFB 116 · 96) |
| … new chat · member home | 180 · 144 / 200 · 204 ms | 180 · 144 / 192 · 192 ms |
| … TBT · CLS · JS transferred (conversations, new chat, home) · HTML | 0 · 0 · 619.4, 582.4, 385.1 KB · 75.8–78.4 KB | identical |

Two pairs taken while the other agent built (load 3.1–6.8) gave 260–384 ms for both builds, with no consistent
order: not used. Every run of the spec adds two conversations to the Owner's sidebar (HTML +3 KB per run): the pairs
are alternated so this drift falls on both builds.

| Home (`home-perf`, four alternated rounds, load 0.7–2.6): per round | Start | After |
|---|---:|---:|
| Server, last byte | 63.3 · 66.9 · 64.0 · 57.9 ms | 65.7 · 68.0 · 73.5 · 62.1 ms |
| Cold FCP = LCP | 180 · 164 · 172 · 172 ms | 216 · 208 · 184 · 156 ms |
| Warm FCP | 144 · 176 · 124 · 116 ms | 144 · 144 · 132 · 124 ms |

*Reading it (home)*: the only change on the home is the session's read (two requests fewer, the same database time,
the same HTML and JavaScript). The request-alternated probe gives the same server time (58.3 vs 59.9 ms, 40 each at
load 0.7) and the same CPU (39.1 vs 39.0 ms per render); `home-perf`'s rounds run one build after the other with a
fresh Owner each, and their order flips in the quietest round (156 vs 172 ms cold). Within the noise; not a
regression of the page.

*Reading it (conversations)*: the server spends ≈ 14–15 ms less of its main thread per conversation render (≈ −17 %),
the document arrives ≈ 19 ms sooner (−18 %), and in quiet conditions **the content is painted at 232 ms (30 messages)
and 236–240 ms (600 messages)** — the target (under 300 ms, with margin for 30 messages) is met for both. Budgets
(§5): FCP ≤ 300 ms and LCP ≤ 1.0 s on every page measured, CLS 0, TBT 0, JavaScript unchanged (the conversations' 619.4 KB
was already over §5's 590 KB before this pass).

**What is left on the conversation page's server** (after, profiler on): React's server rendering ≈ 30 ms, the answers'
own Markdown ≈ 14 ms for 10 answers, 13 database requests ≈ 18–20 ms, Radix ≈ 7–8 ms (≈ 90 tooltips and menus in the
20 messages drawn), garbage collection ≈ 8 ms. Also seen, not changed (outside this pass's files): every member page's
document carries the member app's client messages, ≈ 160 KB of JSON in its RSC payload (§7.7 measured 109 KB at pass 1;
the catalogue has grown) — serialised on our server and parsed in the browser on every page; the per-action tooltips
mount Radix's tooltip root, popper and slot for every message drawn (`components/ui/tooltip.tsx`).

### 7.22 Mission 27b: accessibility fixes (2026-11-30)

*Method*: production builds of the starting tree (`ef249bf`) and of the finished work, first-load chunks of
`.next/diagnostics/route-bundle-stats.json` gzipped at level 6 (the §7.14 method).

| Route, first-load JavaScript (gzip) | Start | Mission 27b |
|---|---:|---:|
| `/chat`, `/chat/[id]` | 494,853 B | 495,309 B (**+456 B**) |
| `/` (member home) | 301,018 B | 301,410 B (+392 B) |
| `/clients` | 297,975 B | 298,367 B (+392 B) |
| `/admin` | 291,478 B | 291,729 B (+251 B) |
| `/login` | 259,631 B | 259,631 B (0) |

What the bytes are: "Aller au contenu" (a link and its focus handler), the width handle's value written on the
element (no state: dragging still redraws nothing), dialogs remembering where the focus was, the "+" menu's Escape
flag, the model picker's name. No new library in any browser bundle (axe is a test tool). CSS: a few rules (status
colours, the destructive label token, two focus rules). Nothing on the chat's hot path or its streaming; no motion added.

### 7.23 Mission 29: fluidity under load — scenario M (2026-12-01)

*Method*: `e2e/load.spec.ts` (on demand: `LOAD_TEST=1`, `LOAD_USERS` = 2, 4 or 8, `LOAD_ROUNDS=3`), against this
worktree's production build on :3900 with the simulated provider (one word every 8 ms) and the shared local stack. One
company, its Owner and N members, each signed in in **their own browser context** (one Chromium). One journey = open
`/chat` (until the message box is there), send a first message (a new conversation), send a second one, open the
conversation again (until its two answers are there). « Alone »: one member, 3 journeys; « together »: the N members
start the same journey at the same instant, 3 rounds. Browser times are measured in each page (navigation timing,
then a click listener and a MutationObserver: first word drawn, answer complete); server times from the engine's
stage clock in `usage_events.stages` (request arrival → first word sent back, `first_token`; whole turn, `total`).
Machine: 4 CPUs (Xeon 2.1 GHz), 15 GB; the browsers, the Next.js server and Postgres share the CPUs (load average 12
during the 8-member rounds). Raw files: `$LOAD_OUT/load-<run>.json` (not committed: they hold local test accounts).

**Our server** (`usage_events.stages`, ms, p50 / p95; n = answers):

| Members sending at the same instant | Request → first word | Whole turn |
|---|---:|---:|
| 1 (alone, 4 runs) | 89–113 / 139–196 | 362–389 / 449–504 |
| 2 (n 12) | 156 / 365 | 433 / 701 |
| 4 (n 24) | 339 / 577 | 683 / 925 |
| 8 (two runs, n 48 each) | 684–869 / 1,580–1,587 | 1,176–1,335 / 2,063–2,212 |

**In the browsers** (ms, p50 / p95):

| | Alone | 2 together | 4 together | 8 together (two runs) |
|---|---:|---:|---:|---:|
| `/chat` opened, box ready | 194–277 / 288–365 | 371 / 411 | 712 / 872 | 1,238–1,376 / 1,577–1,671 |
| New conversation: first word | 195–265 / 247–273 | 387 / 554 | 925 / 1,159 | 1,918–2,364 / 2,401–2,652 |
| Next message: first word | 96–123 / 112–128 | 134 / 171 | 238 / 401 | 719–748 / 909–1,087 |
| Next message: complete answer | 409–427 / 410–427 | 457 / 518 | 608 / 886 | 1,232–1,312 / 1,570–1,623 |
| Conversation reopened, answers there | 212–264 / 242–566 | 325 / 541 | 565 / 798 | 1,096–1,551 / 1,437–1,911 |

*Where the time goes with 8 at once* (second 8-member run, server stages p50, alone → together): scope 46 → 278 ms,
context 40 → 299 ms, model choice 15 → 89 ms, first word 118 → 694 ms, the simulated stream 304 → 542 ms. Every stage
slows by about the same factor (5–7×) and the simulated model's own first token stays at 8–11 ms: the CPUs of this one
machine are saturated (eight browsers drawing streamed answers, the server, the database), not one query or lock. A
new conversation's first word costs about twice a next message's (one more round trip: the conversation is created,
then the message is sent).

*Reading*: up to 2 members sending at the same instant, every time stays within the single-person budgets of §5
(time to first token ≤ 300 ms: 156 ms p50 on the server, 134 ms for a next message in the browser); with 4 at once the
server's first word is ≈ 0.34 s p50, with 8 at once ≈ 0.7–0.9 s p50 and ≈ 1.6 s p95 — over the single-person budget.
Eight people of a 7–10-person company pressing « Envoyer » in the same instant is the worst case, and in production
the server functions scale out and the database is elsewhere, so these numbers do not predict production; they are a
reference for this machine class. **No budget for concurrent use exists yet**: proposed next — the same spec against
a preview deployment with the browsers on another machine, then a budget (e.g. 8 at once: first word p95 ≤ 1 s).
No product code was changed for this measure; the spec adds no dependency (Playwright only, no k6).

*The two fixes of Mission 29 part 1* (« Privé » kept from before the first message; an answer cut off by a dropped
connection read again from our server): first-load JavaScript of `/chat` and `/chat/[id]` **494,175 → 494,425 B gzip
(+250 B)** (§7.14's method: the same tree built with and without the two client files, `route-bundle-stats.json`
gzipped at level 6); `/` and `/login` unchanged. Nothing on the streaming path: the new effect runs only after a
connection dropped mid-answer (one small request every 2 s until the answer is finished), the header's switch is one
callback held in a ref.

### 7.24 Direct uploads (2026-12-01)

Chat attachments, memory documents and Studio images now go from the browser straight to storage with a signed upload
URL (docs/SECURITY.md "Direct uploads"). *Method* (§7.14's): production builds of the starting tree (`5fd01ee`) and of
the change, first-load chunks of `.next/diagnostics/route-bundle-stats.json` gzipped at level 6.

| Route (first load, gzip) | Before | After |
|---|---:|---:|
| `/chat`, `/chat/[id]` | 495,746 B | 495,743 B (−3 B) |
| `/memory/[spaceId]` · `/memory` | 372,239 · 364,751 B | 372,277 (+38 B) · 364,751 B |
| `/apps/[id]` (run form) | 369,090 B | 369,328 B (+238 B) |
| `/studio/knowledge/[id]` | 367,465 B | 367,615 B (+150 B) |
| `/clients/[id]` | 374,642 B | 374,642 B |

The upload module itself (`src/modules/uploads/ui/direct-upload.ts`, 644 B gzip) is in no route's first load: every
caller imports it when a file is sent, and it starts loading the Supabase browser client (already a lazy chunk, as for
meeting imports and video clips) while our server answers the `upload-url` step. A first version imported it
statically from the memory uploader, which the chat page also draws: +353 B gzip on `/chat`, hence the lazy imports.
On the wire, a file now makes three requests instead of one (two small JSON requests to our server, the file to the
storage). Not measured: the time from choosing a file to its confirmed chip (no before/after timing was taken; on
Vercel it adds one round trip to our server per file). `e2e/large-uploads.spec.ts` checks that a 6 MB file reaches
storage in one request and that the former routes, answered there with Vercel's 413, are never called.

### 7.25 Mission 28 pass 5: the sidebar fold, the workflow editor, low-end first visits, the member messages (2026-12-01)

*Method*: production builds of the starting tree (`71a2976`, `next start` on :4201, its own worktree) and of this pass
(:4200), `AI_FAKE_PROVIDER=true`, on this 4-vCPU machine with no other agent running (1-minute load average beside each
block; Chromium's own drawing raises it to 1–3.6 during the throttled runs). `e2e/perf-baseline.spec.ts` with the same
accounts for both builds (`PERF_STATE_DIR` / `PERF_REUSE_STATE`), each pair run back to back and the next pair in the
other order. Probes kept outside the repository (deleted at the end): **the fold** (a conversation of 30 messages, 5
folds and 5 unfolds after a warm-up, CPU 4× or not: every frame's interval and main-thread work for 600 ms after the
click, the click → next frame, Long Animation Frames with their forced style and layout, DOM mutations, CDP time by
kind, and one traced fold and unfold with every style recalculation's element count); **the workflow editor** (the
spec's 50-step workflow, its draft put back before each run: opening it with the code cached, dragging a step 240 px
in 30 moves, typing 37 characters in that step's panel; CPU 4×); **low-end first visits** (Home → Conscience, Applis,
Plugins, Clients at CPU 4× + Fast 3G, 5 rounds: click → content, the page's payload, Long Animation Frames). Fixed in
the spec on the way: the model picker's name changed in Mission 27b (`…, choisir le modèle`), so the "interactions"
part stopped at its first step; the navigation part now also records the new page's own payload (`rscKb`,
`rscDecodedKb`).

**1. The sidebar fold (hotspot 8).** *What it cost* (trace, CPU 4×, start): the click handler set `data-sidebar` on
`<html>`, which every `rail:` style and `--sidebar-w` read (`:root[data-sidebar=collapsed] …`): one style
recalculation of **1,551–1,646 elements (27 ms)**, then it read the page's new place at once (a forced layout), then
React drew the menu again (12–19 ms); during an unfold, the selection lens followed the growing row through React state
— the whole menu was drawn again on every frame (≈ 2 ms each at 4×). The panel's own width transition costs ≈ 1 ms of
layout (≈ 10 boxes) and 1–4 ms of paint a frame: not the problem. *Change* (`use-sidebar-fold.ts`, `app-shell.tsx`,
Studio's `shell.tsx`, `appearance.css`, `globals.css`, the root layout): the fold is `data-rail` on the menu's own
`<aside>` (rendered from the same cookie for the first paint, set in the click for the frame), read by the `rail:`
variant and `.shell-sidebar[data-rail]`; `<html>` no longer carries it. The page's new place is read in the next frame
(`requestAnimationFrame`, inside the layout that frame does anyway), then the page slides as before. The lens is placed
on its element, not through React state: its box is read where a size change is reported (after the frame's layout,
free) and written at the next frame's start. The chevron turns with `rail:rotate-180` (same moment). A transition for
the menu's React part (tooltips, the resize handle) was tried and dropped: it shortened the fold's click frame by
≈ 5 ms but lengthened the unfold's worst frame by ≈ 8–10 ms. Same timing and tokens; one small visible difference
(sampled every frame on both builds): while the menu unfolds, the lens now widens with its row (42 → 242 px between
60 and 610 ms), as it already narrowed with it while folding, where it used to keep the rail's 40 px until ≈ 360 ms
and widen afterwards (until ≈ 660 ms) — its state updates came too late for each frame. The panel's width transition
stays: transforms would distort its rounded corners.

| Fold probe, CPU 4× (5 folds + 5 unfolds; two alternated pairs, load 0.9–1.5; the change's first build, lens written in its frame) | Start | After |
|---|---:|---:|
| Click → next frame: fold · unfold | 75–77 · 74–79 ms | **46–52 · 50–54 ms** |
| Worst frame: fold · unfold | 63–65 · 64–66 ms | **35–41 · 36–42 ms** |
| Long animation frames (≥ 50 ms) · their forced style + layout | 1 · 27–35 ms | **0 · 0** |
| Style recalculation (CDP, per fold · unfold) | 38–39 · 47–53 ms | **15 · 28 ms** |
| Script (per fold · unfold) | 29–30 · 62–65 ms | 24–26 · 28–30 ms |
| Elements restyled by the click (trace; later, with ≈ 20 more conversations in the menu: 2,051 → 633 for an unfold) | 1,551 · 1,646 | **127 · 228** |
| Same, final build, menu with ≈ 20 more conversations (two pairs, load 1.2–1.5): click → frame fold · unfold | 84–92 · 92–109 ms | **53–55 · 67–68 ms** |
| … worst frame fold · unfold · frames > 16.7 ms in an unfold | 74–83 · 82–97 ms · 9–16 % | **42–43 · 56 ms · 7–10 %** |

| The spec (`interactions`, `frame budget`), three pairs; the last one on the final build (load 0.6–1.8) | Start | After |
|---|---:|---:|
| Low-end, sidebar fold: Event Timing · input → next frame · long frames | 72 · 80 · 80 ms · 77 · 88 · 92 ms · 1 | **56 · 56 · 56 ms · 57 · 57 · 57 ms · 0** |
| Low-end, fold / unfold frames: worst · busy > 8.33 ms · busy > 16.7 ms · missed vsync | 76–82 ms · 13–16 % · 5–9 % · 2.4–5 % | **43–54 ms · 7–11 % · 2–5 % · 2.4 %** |
| … style · script during the 5 + 5 folds | 45–56 · 43–51 ms | **18–20 · 28–32 ms** |
| Desktop, fold / unfold frames: busy > 8.33 ms · worst · style · script (last pair) | 0 % · 6.5 · 15 · 23 ms | 0 % · 4.4 · 4 · 8 ms |
| Other interactions (menus, search, typing, tab switch, theme), both profiles | — | within one 8 ms step of the start in each pair (either way), or better |

The unfold's share of frames over 8.33 ms stays at 42–50 % on both builds in the last pair: with the longer list of
conversations, each frame of an unfold lays out and paints the growing panel and its rows (≈ 3–4 ms of layout,
1–4 ms of paint at 4×). Desktop (5 + 5, four pairs): click → frame 17–20 ms on both (the 60 Hz floor), worst frame
5.5–16 → 5–9 ms, style 8–14 → 3.5–9 ms, no frame over 16.7 ms on either.

**2. The workflow editor at CPU 4× (hotspot 10).** *What it cost*: every move of a dragged step and every key typed in a
step's panel built all 50 canvas items again (new objects, so React Flow took every step and link in again and drew all
50 steps), checked the whole graph again (`validateGraph`, also on a pure move), counted each step's problems by
filtering the whole list per step, gave React Flow new handlers (each one written into its store, which asked every step
and link whether it changed) and drew Cendr AI's panel again (it was given the graph). Changing a step's settings also
made a new list of links each time. *Change* (`editor.tsx`, `canvas-items.ts`, `panels.tsx`, `estimate.tsx`,
`editing.ts`): each step and link on the canvas stays the same object while what it is made from is the same
(`itemCache`), so a drag draws one step and typing draws the edited one; the problems, the variables, the run estimate
and "the draft differs from the running version" are worked out from the steps alone (`structureCache`: the same object
while only positions change); problems are counted once; the canvas handlers keep their identity; a drag's moves update
the graph through the reducer (`preview`, unchanged undo); Cendr AI's panel is memoised and reads the graph when it
sends (`getGraph`); `setStepConfig` keeps the list of links when none goes. Same behaviour, same undo/redo, same saves
(`tests/unit/workflow-canvas-items.test.ts`, e2e `workflows`).

| Workflow editor, 50 steps, CPU 4× (3 runs each, medians; two alternated pairs per build, load 0.8–1.6) | Start | After |
|---|---:|---:|
| Dragging a step: frames busy > 16.7 ms | 37–46 % | **5–11 %** |
| … frames busy > 8.33 ms · busiest 10 % of frames | 66–73 % · 31–39 ms | 42–55 % · **15–20 ms** |
| … worst frame · script during the drag | 60–65 ms · 832–932 ms | 29–47 ms · **372–401 ms** |
| … move → next frame (median · p90) · release → next frame | 21–24 · 30–36 ms · 38–45 ms | 15.5–17 · 28–32 ms · **23–29 ms** |
| Typing in the step's panel: key → next frame (median · p90 · worst) | 35–43 · 42–55 · 52–66 ms | **19–22 · 22–35 · 27–41 ms** |
| … frames busy > 16.7 ms · script per key | 25–29 % · 30–37 ms | **6–15 % · 11–14 ms** |
| Opening, code cached (7 runs, three alternated pairs): content · TBT · longest task | 742–802 · 201–218 · 184–203 ms | 679–846 · 179–227 · 182–204 ms |

Opening is unchanged (within its 650–1,050 ms spread on both builds): the steps appear after React Flow has mounted
them hidden, measured them and drawn them again (two passes; no script stands out in a CPU profile), and on the low-end
profile the editor's code arrives over Fast 3G first (cold, usable 5.95–6.08 s → 6.01–6.19 s, TBT 137–293 → 115–244 ms,
one pair, load 0.9–3.6; budget 7.5 s). Not done: a still picture of the steps drawn by our server before the canvas is
ready (hotspot 10's other idea) — it would show steps that cannot be moved yet and needs the canvas size on the server.
The spec's canvas pan and zoom (50 steps) is unchanged (no step moves): frames over 8.33 ms 41–44 % on both builds at 4×.

**3. Low-end first visits to the fast member pages (§7.8: +6 to +13 % after pass 1's loading files went).** Measured with
the spec's low-end profile (CPU 4× + Fast 3G, first visits from the member home, two pairs) and the probe above. Today
both builds take **651–782 ms** (Conscience 774 → 782, Applis 727 → 720, Plugins 699 → 685, Workflows 685 → 685, Clients
667 → 651, new chat 721 → 716 ms; load 1.2–2.9), against 764–886 ms for the same steps in §7.8's pass-1 build and
677–916 ms for the build before it. Where the time goes (probe, 5 rounds per page, both builds): the page's payload
arrives 596–665 ms after the click — one Fast 3G round trip (562 ms) and 2.5–11.5 KB — and the content shows 65–134 ms
later: React's rendering and commit of the new page in one task of 47–78 ms at 4×, then its frame. No new cause: what
pass 1 described (without a loading file, the new page's frame is committed with the page when it arrives) is that
65–134 ms, and putting loading files back would bring back the 300 ms wait on every desktop first visit (§7.3). Not
changed.

**4. The member pages' client messages.** *Which namespaces grew* (the member list, characters of JSON in `fr.json`,
pass 1 → start): 109,351 → **162,125** (each namespace's own size below); new in the list: `meetings` +14,087 (Cendr Meeting: its pages and the chat's
meeting banner), `dataRights` +4,416 (the profile's export and deletion), `research` +2,646, `home.today` +1,236,
`home.apps` +799; grown: `integrations` +6,512, `chat` +6,455, `workflows` +5,094, `tools` +3,247, `consciousness`
+2,658, `artifacts` +2,500, `errors` +1,400, `sources` +1,324. *First attempt, measured and dropped*: each part of the
member app with its own messages added to a small frame's (chat, clients, search: 25 KB) — cold loads lost 39–40 KB of
HTML on the lighter pages (home 75 → 36 KB transferred, 320 → 185 KB decoded) but each visit from one part to another
carried that part's messages again, and the chat's are most of the catalogue: entering the new chat sent 38.5 KB
instead of 3.2 KB of payload and took **721 → 920 ms (+28 %)** on the low-end profile (Workflows +13 %, Conscience
+7 %; load 1.8–3.6). *Change kept* (`client-namespaces.ts`, `messages-scope.tsx`, `(member)/memory/layout.tsx`,
`(member)/profile/layout.tsx`, the home page; the static check `tests/unit/client-messages.test.ts` extended): the
member layout keeps every namespace the chat uses (the chat is entered from everywhere; its messages are sent once per
visit to the app), and the three parts that use namespaces the chat does not add them with `MessagesScope` (a client
provider that adds to the layout's messages, the time zone and formats inherited): the home (`home.apps`,
`home.today`), Conscience (`knowledgeImport`), the profile (`appearance`, `auth`, `avatar`, `dataRights`, `password`,
`personalMemory`, `profile`, `shell`, `twoStep`). The check now assigns each route file to its most specific part,
allows a part's pages the layout's namespaces plus its own, and fails when a part repeats one of the layout's (the
messages are added namespace by namespace) or a part's provider does not use `MessagesScope`. One mechanism: the same
table, `clientMessages()` and check.

| Member pages, client messages (JSON characters) | Start | After |
|---|---:|---:|
| Every member page (the layout) | 162,125 | **137,518** |
| + the home · Conscience · the profile (their part) | — | + 2,062 · + 8,879 · + 13,669 |

| Cold load, desktop (median of 5, one pair; then 7 runs, two more pairs for three pages; load 0.8–2.5) | Start | After |
|---|---:|---:|
| HTML transferred: member home · new chat · conversations (30 · 600) | 75.5 · 69.3 · 74.9 · 77.5 KB | **68.0 · 61.5 · 67.2 · 69.9 KB** |
| … Conscience · Clients · Applis · Plugins · Workflows · editors | 72.4 · 68.1 · 74.0 · 71.6 · 68.5 · 70.6–71.4 KB | **67.8 · 60.2 · 66.0 · 63.7 · 60.6 · 62.8–63.7 KB** |
| HTML decoded (every member page) | 271–498 KB | −20 to −30 KB each |
| FCP = LCP: member home · conversation (30) · Conscience (7 runs, two pairs) | 116–128 · 172–176 · 120–136 ms | 116–128 · 172–176 · 124–128 ms |
| TBT · CLS (every member page) | 0 · 0 | 0 · 0 |

| Navigation (median of 5, two pairs) | Start | After |
|---|---:|---:|
| Low-end, first visit: Home → Conscience (payload) | 765–774 ms (7.7 KB) | 782 ms (11.5 KB) |
| … → Home (payload) | 764–765 ms (9.6–9.8 KB) | 768 ms (10.9 KB) |
| … → new chat · Applis · Plugins · Workflows · Clients (payloads unchanged) | 661–727 ms | 651–720 ms |
| Desktop, first visit, every step · revisits | 36–152 ms · 31–72 ms | the same within 10 ms |

The first-load JavaScript of the routes moves by bytes (build, gzip): `/memory` and `/profile` +300 B (the scope),
`/workflows/[id]` +443 B (the canvas caches), `/` +101 B, the others ±13 B; the shared chunks unchanged.
The low-end FCP does not move (1.60–1.67 s on both builds: three Fast 3G round trips, §7.7).

**5. Over budget on the way (§5), not changed here.**
- *Member home, low-end usable 5.54–5.61 s* (budget 2.2 s; both builds, every run): the page's content is painted at
  1.6 s, but "Agenda et e-mails" (Mission 26) is asked by the browser once the page's script has run — 4.8 s on Fast 3G —
  and shows its loading shape until ≈ 5.5 s. By design (a slow mailbox never holds the page); a server-drawn "no
  connected app" state for people without one would end it at the first paint. To decide with the home's owner.
- *JavaScript transferred on a cold load* (budget: member pages ≤ 425 KB, workflow editor ≤ 475 KB, chat ≤ 590 KB):
  Conscience 455 KB, Workflows home 460 KB, the workflow editor 477.2 → 477.6 KB, conversations 620.5 KB — all over
  before this pass by the same amounts.
- *Low-end TBT* (budget ≤ 100 ms): the new chat 125 ms on both builds.
Everything else measured here is within §5: desktop FCP = LCP 96–184 ms, TBT 0, CLS 0 on every member page; low-end
LCP ≤ 1.7 s on the pages measured; interactions ≤ 40 ms desktop, ≤ 136 ms low-end; fold, entrance, canvas and number
frames ≤ 5 % over 8.33 ms on desktop and ≤ 5 % over 16.7 ms at low end.

### 7.26 The member home's "Agenda et e-mails" drawn with the page (2026-12-01)

§7.25 §5 left the member home over budget at low end: usable 5.54–5.61 s against 2.2 s, because "Agenda et e-mails" was
asked by the browser (a server action) once the page's script had run, 4.8 s on Fast 3G, and showed its loading shape
until then. Change (8e38e6e): what our own records already say — no provider can be connected here yet, or the person
connected none, which is everyone's case until Google's and Microsoft's apps are approved — is worked out on the server
in the card's own Suspense boundary (`settledAppsBriefing`, two database reads, no provider asked) and drawn with the
page. With a connected mailbox or calendar, the browser still asks once the page is shown, so a slow provider never
holds the page (`appsBriefing`, cut at 4 s). Files: `modules/integrations/server/briefing.ts` (plan, settled briefing,
`briefingView`), `modules/home/server/briefing-actions.ts`, `modules/home/ui/apps-briefing.tsx`, `app/(member)/page.tsx`;
`tests/integration/home.test.ts` checks both cases.

Method: two production builds side by side, 498a49f on :4201 (scratch worktree) and 8e38e6e on :3000, the same owner
account (`PERF_REUSE_STATE`), `perf-baseline.spec.ts` "cold loads — lowend" with `PERF_ONLY_PAGES="Member home"`, four
alternated pairs of 5 loads (20 per build). Load average 3.4–4.4 (the machine was busy: TBT values are higher than on a
calm machine, compare the builds with each other only).

| Member home, low end (20 loads per build) | 498a49f (before) | 8e38e6e (after) |
|---|---|---|
| Usable (median; per pair) | **5,920 ms** (5,859 · 5,959 · 5,836 · 5,925) | **2,012 ms** (2,016 · 2,009 · 2,011 · 2,013) |
| FCP · LCP (pairs 1–2) | 1,712–1,736 · 1,780–2,064 ms | 1,696–1,708 · 1,716–1,764 ms |
| TBT (median) | 169 ms | 200 ms (+18 %) |
| Longest task (median) | 152 ms | 156 ms |
| HTML transferred · JS transferred | 66–67 KB · 386 KB | 67–68 KB · 386 KB |

Usable is now within the 2.2 s budget. TBT rises by 31 ms (under the 20 % gate, explained): the card's rows are now
hydrated with the page in its own Suspense boundary, where before the skeleton was hydrated and the rows were drawn
later in a separate short task that TBT did not count. The longest task does not move. Desktop not re-measured: the page's
JavaScript is unchanged (386 KB) and the server reads are two indexed queries in a boundary that streams beside the others.

### 7.27 Lighter first loads; Conscience, the page of a memory, Plugins (2026-12-23)

**What changed.** The workflows' home no longer loads the editor (React Flow) for one helper; the chat no longer loads a
memory's page for one card; windows opened now and then bring their code when opened (`components/ui/when-opened.tsx`);
`Swap` in CSS without motion/react; zod no longer sent to every page for one setting (`components/runtime/browser-config.tsx`,
−31 KB); Conscience, a memory's page and Plugins redrawn with fewer elements.

**How.** Two production builds side by side on one machine and one database: 8547cac (before) and 8949674 (after),
alternated page by page, first visit with an empty cache. Medians of 7 (desktop) and 5 (low end: processor ÷ 4, Fast 3G,
390 px). The machine is slower than the one of §7.1–7.26: compare the two columns, not with earlier sections.

| Desktop, before → after | JavaScript (KB) | LCP (ms) | TBT (ms) | Budget |
|---|---|---|---|---|
| Home | 373.6 → **354.0** | 804 → 792 | 18 → 13 | 425 |
| Conscience | 428.3 → **374.0** | 280 → 276 | 29 → 15 | 425 |
| One memory | 462.8 → **431.4** | 820 → 296 | 23 → 25 | 425 (405 KB for the page itself; see below) |
| Workflows | 460.5 → **397.7** | 276 → 252 | 23 → 18 | 425 |
| Workflow editor | 477.7 → **473.7** | 276 → 284 | 22 → 10 | 475 |
| New chat | 583.7 → **470.0** | 272 → 260 | 34 → 18 | 590 |
| A conversation | 556.5 → **469.7** | 288 → 308 | 25 → 29 | 590 |
| Plugins | 397.1 → **365.2** | 268 → 252 | 21 → 10 | 425 |
| Meetings | 391.9 → **360.0** | 508 → 504 | 6 → 5 | 425 |
| Profile | 463.6 → **383.3** | 784 → 764 | 38 → 26 | 425 |

| Low end, before → after | JavaScript (KB) | LCP (ms) | TBT (ms) | Longest task (ms) |
|---|---|---|---|---|
| Conscience | 428.3 → 347.8 | 1,764 → 1,740 | 516 → 442 | 211 → 250 |
| Workflows | 433.3 → 371.5 | 1,724 → 1,748 | 365 → 355 | 185 → 192 |
| A conversation | 556.5 → 443.5 | 1,816 → 1,808 | 753 → 488 | 257 → 185 |
| New chat | 556.5 → 443.8 | 1,740 → 1,744 | 682 → 536 | 263 → 191 |

On desktop 26 KB of each member page (two files: a resizing panel and the animated numbers) arrive in the background about
1.7 s after the start, once the page is quiet; the page itself is what the low-end table shows. CLS 0 everywhere. No
median worse by 20 %; Conscience's longest task at low end is 18 % longer (its total blocking time is
14 % shorter). HTML +1 to +3 KB per page (new texts). Not measured again: typing, streaming, the sidebar and the canvas,
whose code did not change. The catch-up of a group conversation adds one small read (ids only) when the channel joins and
every 45 seconds while the page is shown; alone in a conversation, nothing.
