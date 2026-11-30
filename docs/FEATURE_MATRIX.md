# Feature matrix — what is expected, and its real state

Last verified 2026-11-28 (Mission 02 "Previous Roadmap Recovery", master protocol V2). **The single source for
"what is expected and its real state".** History per feature stays in `docs/STATUS.md`; browser-tested results are
in `docs/FUNCTIONAL_AUDIT.md` (Mission 03), measurements in `docs/PERFORMANCE_BASELINE.md` (Mission 04).

**How this was checked.** Sources read: CLAUDE.md §1–§14 (later sections win), docs/STATUS.md (all 760 lines),
ROADMAP, RAPPORT_V1.1, BUILD_STEPS, CONSCIOUSNESS, WORKFLOWS, INTEGRATIONS, DICTATION, APPS, COMPLIANCE, SECURITY,
DESIGN, MOTION, DEPLOY, OBSERVABILITY, SKILLS, the 164 commit subjects (`git log`), the founder's master prompt V2
(as condensed in the mission brief; the full prompt and its list of 30 missions are not in the repository).
Each status was checked against the code (modules, migrations, routes) and the test files that cover it. The unit
suite was re-run for this matrix (**441/441 pass**); integration (24 files) and end-to-end (31 specs) were **not**
re-run here (other agents use the local stack): their counts come from `docs/TEST_STRATEGY.md` (319 and 180).
**Every AI behaviour marked "tested" was tested with the simulated provider (`AI_FAKE_PROVIDER`)** unless the row
says otherwise: the OpenAI key here has no credit, there is no Anthropic or Gemini key, no OAuth app is registered,
the render worker is not hosted and there is no SMTP.

## Legend

**Status** (exactly one per row):
`Functional and tested` (automated tests cover it; simulated AI unless said) · `Functional but not tested` ·
`Partially functional` · `UI only` · `Broken` · `Not implemented` · `Blocked by external dependency` (the code may
exist; what is missing is a service, account, key, paid plan or founder/legal decision) · `Requires optimization` ·
`Requires architectural improvement`.

**Source**: `§n` CLAUDE.md section · `ST <part>` docs/STATUS.md · `OQn` STATUS "Open questions" n · `MP <part>`
master prompt V2 · `RAP` RAPPORT_V1.1 · `RM` ROADMAP · `SEC` SECURITY.md (risk n / finding n) · `CMP` COMPLIANCE ·
`CON.md`, `WF.md`, `INT.md`, `DIC.md`, `OBS.md`, `DEP` (DEPLOY), `DB` (DEPENDENCIES_AND_BLOCKERS) · `c:` commit.

**Evidence**: paths are relative to `src/modules/` unless they start with `src/`, `supabase/`, `.github/`,
`worker/`, `docs/`. Tests: `u:` tests/unit, `i:` tests/integration, `e:` e2e (file name without suffix).

**Mission** — *provisional numbering*: the master prompt's list of missions 01–30 was not available to this
mission. The numbers below are inferred from the master prompt's order and from the numbers already used in
`docs/TEST_STRATEGY.md` and `docs/DEPENDENCIES_AND_BLOCKERS.md` (04/28 performance, 05/29 tests, 10–15 AI,
17 research and code execution, 19 integrations, 24–25 meetings, 27 design and accessibility, 28 error tracking).
**Realign this column with `docs/MASTER_PLAN.md` once it exists.** `—` = nothing to do; `TBD` = no mission fits.

| # | Mission (provisional) | # | Mission (provisional) |
|---|---|---|---|
| 01 | Architecture map | 16 | Next-gen chat: parity benchmark, interactive responses |
| 02 | Previous roadmap recovery (this file) | 17 | Chat tools: research, code execution, multimodal, scheduled tasks |
| 03 | Functional audit in a browser | 18 | Artifacts 2.0 |
| 04 | Performance baseline | 19 | Integrations framework and P0 catalogue, tool registry |
| 05 | Safety net: tests in CI, test strategy, registers, handoff | 20 | Integrations P1–P3, marketplace, managed layers |
| 06 | Security hardening | 21 | Workflow builder 2.0 (guided + advanced, copilot) |
| 07 | Data lifecycle and privacy (retention, deletion, export) | 22 | Workflow engine durability, templates |
| 08 | Canonical conversation format, model continuity | 23 | Agents 2.0 |
| 09 | Model registry and economic monitoring | 24 | Cendr Meeting: capture, online meetings, consent |
| 10 | Cendr Intelligence Engine | 25 | Cendr Meeting: transcription, diarization, workspace, follow-ups |
| 11 | Routing tiers, escalation, token optimisation | 26 | Home and Daily Intelligence |
| 12 | Consciousness: Memory Write engine, scopes | 27 | Design: Light-mode hierarchy, accessibility, visual regression |
| 13 | Consciousness: Retrieval engine | 28 | Performance engine and observability |
| 14 | Consciousness: Maintenance engine, Control Center | 29 | End-to-end scenarios A–O, real-AI runs, tests in CI |
| 15 | Consciousness: import, benchmark with real models | 30 | Production readiness and launch |

---

## Summary

### Counts per status (all 352 rows below, scenarios and pending decisions included; recounted 2026-11-30)

| Status | Rows |
|---|---|
| Functional and tested | 183 |
| Functional but not tested | 13 |
| Partially functional | 45 |
| UI only | 0 |
| Broken | 0 |
| Not implemented | 47 |
| Blocked by external dependency | 50 |
| Requires optimization | 10 |
| Requires architectural improvement | 4 |

Counted by script from the tables (one status per row); Mission 27b (2026-11-30) then moved DES-02 (from "Functional but
not tested"), DES-10 and DES-11 (from "Not implemented") to "Functional and tested". "UI only" and "Broken" are 0 by code reading; the browser
audit (docs/FUNCTIONAL_AUDIT.md, Mission 03) is the place where a row can move to "Broken".

"Functional and tested" is mostly V1/V1.1 scope (CLAUDE.md §4–§14). Almost everything the master prompt V2 adds is
"Not implemented" or "Partially functional": that is the expected starting point, not a regression.

### Top 15 gaps, by importance

1. **V1.1 is not in production** (OPS-01–05). Production serves the pre-V1.1 branch; launching needs the founder's
   backup decision (Supabase Pro), settings in Vercel/GitHub, the pending database update, then "Lancer".
2. **No AI feature has been verified with real providers since 2026-11-10** (MOD-02–04, CON-13, DIC-02, CHAT-14,
   CHAT-16, CONF-01, ONB-03, APP-06). OpenAI has no credit, Claude and Gemini have never been called. Every "tested"
   AI row proves the plumbing with the simulated provider, not the quality.
3. **No explicit Cendr Intelligence Engine** (ENG-01–07). The orchestration exists implicitly in one 976-line
   function (`conversations/server/chat-service.ts` → `prepareChatTurn`), which agents, workflows and meetings
   cannot reuse; there is no intent/scope stage on the server and no verification stage.
4. **Consciousness 2.0 is half there** (CON-14, CON-17–22, CON-29). No maintenance engine, no re-embedding, no
   deletion propagation, automatic learning feeds client memory only, no rerank, no real-model benchmark.
5. **Data lifecycle / GDPR rights missing** (SEC-18–20, CON-21, SCN-J). No retention durations or purges, no
   account export or deletion, no backups; deleting a memory entry leaves Source Proof copies.
6. **Integrations are built but nothing is connected** (INT-04–10, INT-17–18, CHAT-28). No OAuth app is
   registered; only workflows and memory import use connections; no tool registry, so the chat cannot use apps
   (while the Plugins dialog says "chat").
7. **Cendr Meeting steps A and B built 2026-11-29** (MEET-01, 03, 04, 06, 07, 08, 09, 10, 11; docs/MEETINGS.md). Real
   transcription and speaker separation need OpenAI credit (MEET-05, 06), video imports the worker hosted; memory from
   meetings, consent and retention wait for the founder (DEP #12); a CRM update waits for a CRM plugin.
8. **Security hardening before real customers** (SEC-07–10, SEC-12, SEC-26, HIDE-11). No per-user rate limits,
   CSP with `'unsafe-inline'`, unprotected deploy workflow, no secret scanning, file parsing not isolated,
   repository reported public.
9. **Agents 2.0 absent** (APP-14–18, SCN-H). Agents are prompt + form apps; no tools, triggers, budgets,
   autonomy levels or approval flow.
10. **Workflows 2.0 gaps** (WF-06, WF-11). Approvals, parallel branches and budgets since Mission 21; guided mode,
    the cost estimate per run and workflows from the chat (scheduled tasks, a workflow from a conversation) since
    2026-11-30 (WF-10, WF-05, CHAT-25, CHAT-26); no HTTP/code nodes; in production the clock (`CRON_SECRET`/`APP_URL`)
    is missing so schedules — scheduled tasks from the chat included — and e-mail triggers would not run.
11. **Interactive responses and Artifacts 2.0** (CHAT-18–21, SCN-D). Diagrams, formulas, QCM/quiz and flashcards exist since
    2026-11-29 (CHAT-19, SCN-C), and forms, calculators, timelines and comparisons since CHAT_PARITY 15.3; no maps;
    artifact selection edit, undo/redo and diff came with 16.2–16.3; no sharing or comments.
12. **Home & Daily Intelligence** (HOME-02–07, SCN-G): built 2026-11-29 (Mission 26) from Cendr's own sources; mail and calendar wait for the OAuth apps.
13. **Performance engine** (PERF-02, PERF-03, PERF-06, PERF-07). No web vitals or TTFT, no regression gate,
    1.6 MB of JavaScript on the chat page, nothing measured online.
14. **Observability** (OBS-03, OBS-04). No correlation ids across request → model → job → audit; no error
    tracking service.
15. **Light-mode hierarchy contradicts V2** (DES-03): in Clair the page, cards and popovers are all `#FFFFFF`.
    (Automated accessibility and visual regression checks exist since Mission 27b: DES-02, DES-10, DES-11.)

### Blocked by external dependencies (what is needed from the founder)

| Service / decision | What the founder provides | Unblocks (rows) |
|---|---|---|
| OpenAI billing | credit on the existing key | MOD-02, CON-13 (default embeddings), DIC-02, CHAT-16, ONB-03, CON-24, APP-06, DEV-07 |
| Anthropic | `ANTHROPIC_API_KEY` (and web search enabled in the Claude Console) | MOD-03, CHAT-14, CONF-01 |
| Google Gemini | key from a billing-enabled project (or Vertex AI in an EU region, OQ7) | MOD-04, CHAT-14, CONF-01, CON-13 (alternative) |
| Provider EU residency / terms | decision and contracts per provider | MOD-23 |
| OAuth apps: Google Cloud (+ verification and security assessment for Gmail/Drive), Microsoft Entra, Slack, Notion, Canva (review) | registration in our console → Plugins | INT-04, INT-06, INT-08–10, WF-06 (e-mail trigger) |
| Vercel/GitHub settings | `INTEGRATIONS_ENCRYPTION_KEY`, `NEXT_PUBLIC_APP_URL` (https), `CRON_SECRET` (Vercel + GitHub), `APP_URL` (GitHub variable) | INT-20, WF-06, OBS-02, OPS-03 |
| Production database update + launch | "yes" to the database workflow; merge and "Lancer"; release tokens (`GITHUB_RELEASE_TOKEN`, `RELEASE_TOKEN`) | OPS-01, OPS-02, PLAT-09 |
| Claude Code Debug | GitHub token + Claude key or subscription token | PLAT-11 |
| Supabase Pro | paid plan (daily backups, PITR, clips > 50 MB) | SEC-20, OPS-08, VID-03 |
| Vercel Pro (or another EU host) | paid plan (commercial use, 5-minute cron) | OPS-04, WF-06 |
| E-mail sender (SMTP) and domain | Resend / Postmark / Brevo settings | OPS-05, COL-11, ONB-07 |
| Render worker hosting (EU) | an always-on container host (OQ14) | VID-01–03 |
| Google sign-in | Google OAuth client | ONB-08 |
| Error tracking and log retention | Sentry EU (or equivalent), log drain (paid) | OBS-04, OBS-05 |
| Secret scanning | paid GitHub plan or a free scanner chosen | SEC-10 |
| GitHub hygiene | repository private, protected "production" environment, two-step on all founder accounts | SEC-09, SEC-26 |
| Legal | DPAs, records of processing, DPIA, transfers, ToS/privacy, pentest, EU AI Act review (Application Review), GSAP licence (Motion Design), Waylume licence, retention durations | SEC-18, SEC-22, SEC-23, APP-08, VID-02, DES-05 |
| Product decisions | embeddings local vs cloud (OQ5), Auto for profitability, plans/pricing (V1.2), apps audit, confirmations of applied defaults | CON-31, MOD-12, DEC-01–07, APP-13 |
| Assets | tutorial video for the import | ONB-05 |
| Later (by mission) | meeting APIs or a meeting-bot service, diarization, code sandbox (E2B / Vercel Sandbox), managed integrations layer | MEET-02, MEET-06, CHAT-23, INT-15 |

### Where the docs said "done" but the code or tests do not support it

1. **Workflow node count.** STATUS (V1.1 lots 5–6) and RAPPORT §F: "37 node types (6 Bientôt)". `workflows/nodes.ts`
   has **33 types, 4 "Bientôt"** (29 usable), unchanged since commit c8bb3ea.
2. **Meeting Minutes and audio.** The app's description says "Notes, transcription ou audio" (`messages/fr.json`,
   `en.json`, `agents/builtins.ts`) but audio files are refused (STATUS itself says partial).
3. **Plugins "used by chat".** `integrations/providers.ts` marks Gmail/Outlook search, calendars, Drive/OneDrive
   search and read with `uses: ["chat", …]` and the customers' details dialog prints "· chat"; no code path in the
   chat calls an integration (STATUS lot 4: "Chat consult is not built").
   *Resolved 2026-11-29 (Mission 18):* the chat now reads connected apps (CHAT-28).
4. **Re-indexing.** CONSCIOUSNESS.md §2: "a provider change re-indexes". The code stores `embedding_model` and
   filters on it in `match_memory`; there is no re-embedding job (STATUS Known issues says so).
5. **"agents" admin scope shown as coming soon.** STATUS says the agents scope works (Steps 6–7) and it does
   (`/admin/agents`, SQL policies), but `organizations/scopes.ts` leaves "agents" out of `AVAILABLE_SCOPES`, so the
   invite form and the scopes dialog label it "(bientôt)".
6. **STATUS contradicts itself.** "Team memory — not started" (Consciousness section) vs V1.1 lot 2 done; "Who Can
   Help uses memory authorship — partial" (Step 12) vs done (Step 13); Smart Handover "no project object" although
   projects exist since V1.1; header "Last update 2026-11-11" while rows go to 2026-11-28.
7. **Stale documents.** ROADMAP.md (2026-10-25) still lists the product framing as "to do"; DESIGN.md §0 gives dark
   values `#212121/#181818/#303030` while `src/app/appearance.css` uses the §14 levels `#09090B…#2C2C30`; RAPPORT
   and COMPLIANCE quote 396 unit / 302 integration tests (now 441 unit, verified; 319 integration per TEST_STRATEGY).
8. **"Advanced settings" (§11).** CLAUDE.md §11 moves Manual mode, categories, permission groups, teams and agent
   adaptation into advanced settings; STATUS reports the Hide menu as done, but no advanced-settings area exists.

No row was found where a feature reported "done" is broken in code; the discrepancies above are claims (docs or
labels) that go further than the implementation.

---

## 1. Chat (CHAT)

Parity with ChatGPT, Claude, Gemini, Perplexity and Langdock, capability by capability, and the build order of
Missions 14–17: **docs/CHAT_PARITY.md** (2026-11-29). The statuses below stay the source of truth.

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| CHAT-01 | Streaming answers that survive reload/close; Stop works on the server | §4.1; ST 4.1; c:c91a38f | Functional and tested | `src/app/api/chat`, `conversations/server/chat-service.ts`; e:chat (leave while writing, Stop, Stop before first word) | No word-by-word replay after reload (CHAT-12) | — | — | — |
| CHAT-02 | Markdown rendering without raw HTML; code blocks with copy, highlighted; formulas | §4.1; CHAT_PARITY CP-06, CP-07 | Functional and tested | `conversations/ui/markdown.tsx`; fenced blocks through the answer blocks' registry `conversations/blocks/registry.ts` (14.1); code highlighted by highlight.js and formulas drawn by KaTeX (with MathML), both loaded on demand (15.1: `ui/blocks/code-block.tsx`, `highlight.ts`, `blocks/math.ts`, `ui/blocks/math-view.tsx`); u:security-review, blocks, answer-render; e:chat, answer-blocks | A single `$` is never maths (by design); KaTeX's fonts load on first use | — | — | — |
| CHAT-03 | Persistent history; rename, pin, archive, delete; live answer status in the sidebar | §4.1; ST Chat at ChatGPT level | Functional and tested | `conversations/ui/chat-sidebar.tsx`; e:chat-ux (sidebar, double-click rename) | — | — | — | — |
| CHAT-04 | Search across own conversations (full text, accents ignored, Ctrl K) | §4.1 | Functional and tested | `search_conversations`; i:chat, collaboration; e:chat | No search by meaning over conversations | — | Reuse the memory index pattern | 13 |
| CHAT-05 | Organise by client: link, detach, create the client from the header | §4.1; §11 Clients; ST Step 12 | Functional and tested | e:chat, step12 | No link to a project (CLI-07) | — | — | — |
| CHAT-06 | Copy, regenerate, regenerate with another model | §4.1 | Functional and tested | e:chat "copy, regenerate…" | — | — | — | — |
| CHAT-07 | File attachments (PDF, DOCX, XLSX, CSV, TXT, MD, images), 10 MB × 5 | §4.1; ST 4.1 | Functional and tested | `documents/server/extract.ts`, `src/app/api/conversations/[id]/attachments`; e:chat attachments | DOCX extraction has no test; 40,000 characters per file; no OCR (CHAT-33) | — | Add a DOCX fixture test | 29 |
| CHAT-08 | Clear model label on every answer (provider logo, Auto reason) | §4.1; §11 (2026-11-07); §13 | Functional and tested | `providers/ui/provider-logo.tsx`, `conversations/ui/message-item.tsx`; e:step13, chat | — | — | — | — |
| CHAT-09 | Edit an earlier prompt and run it again | ST Chat at ChatGPT level; MP Chat | Functional and tested | e:chat-ux "an earlier prompt is edited…" | Refused once a colleague wrote after it (by design) | — | — | — |
| CHAT-10 | Ready-to-send blocks (e-mail, message, post, prompt) | ST Chat at ChatGPT level | Functional and tested | `conversations/ui/blocks/copy-block.tsx`, one entry of the block registry (14.1); u:blocks; e:chat-ux "an email asked for comes as a card" | — | — | — | — |
| CHAT-11 | Drafts per conversation, jump to latest, reading position, paste files, keyboard shortcuts | ST Chat at ChatGPT level | Functional and tested | e:chat-ux "a draft stays…" | Drafts live in the browser only | — | — | — |
| CHAT-12 | Resume the live text of an answer after a reload | ST Chat at ChatGPT level (partial) | Partially functional | the server finishes and saves; the answer appears when done | No word-by-word replay | — | Persist stream progress and resume through the NDJSON stream | 16 |
| CHAT-13 | Automatic conversation titles | ST Step 13 | Functional and tested | `conversations/titles.ts`; i:step13; e:step13 | Real-model titles never seen | OpenAI credit | — | 29 |
| CHAT-14 | Web search with cited pages (OpenAI, Anthropic, Google tools), company switch, credits | ST Step 13; MP Chat tools | Blocked by external dependency | web search in `chat-service.ts`; u:chat; i:step13 | Never run with real providers; Claude needs web search enabled in its Console | OpenAI credit, Anthropic and Gemini keys | `pnpm test:smoke` + one real search per provider | 17 |
| CHAT-15 | PDF from the chat (download button under the answer) | ST Step 13 | Functional and tested | e:step13 "a PDF asked in the chat…" | Non-Western glyphs dropped (APP-10) | — | — | — |
| CHAT-16 | Image creation and photo editing in the chat | ST Quick fixes 2026-11-07; MP Multimodal | Blocked by external dependency | `images/server/generate.ts`, `images/intent.ts`; u:images; e:chat-ux | Simulated only; price placeholder (60 credits) | OpenAI image credit | Real run, then price check | 17 |
| CHAT-17 | Artifacts workspace (document, sheet, slides, code, live HTML app since 16.1): versions, edit by hand, exports | §11 (2026-11-07); ST Refinement brief | Functional and tested | `artifacts/parse.ts`, `artifacts/ui/*`, `src/app/api/messages/[id]/artifacts/[index]`; u:artifacts; e:chat-ux (document, slides, sheet); since CHAT_PARITY 16.4 PowerPoint for presentations, a web page for documents and a present mode (`exports/server/render.ts` `toPptx` / `toHtml`, `ui/slides-presenter.tsx`; u:exports-slides; i:artifact-downloads; e:artifact-edit) | Real models were told the format but never run on it; no speaker notes or images in PowerPoint | Provider credit | Real-model format check | 18 |
| CHAT-18 | Artifacts 2.0: edit-by-chat on the existing artifact, selection edit, undo/redo, diff, export, share, comments, fullscreen, reuse, link to client/project | MP Next-gen chat | Partially functional | versions + "Modifier" + AI rewrite under the same id (`artifacts/ui/artifact-panel.tsx`); exports; **edit-by-chat on the open artifact and selection edit** (CHAT_PARITY 16.2: the open version named in the per-turn context; "Modifier ce passage" — the passage masked by Hide in the person's message, read as data, only the replacement written by the model and put back as a new version by our server; `artifacts/edit.ts`, `artifacts/server/chat-turn.ts`, `artifacts/ui/passage-edit.tsx`; u:artifact-edit; i:chat; e:artifact-edit); **restore, undo / redo and compare** (16.3: earlier content posted as a new version, never rewritten; Ctrl / Cmd + Z; comparison by word, line or cell with jsdiff on demand, `artifacts/diff.ts`, `ui/version-compare.tsx`; u:artifact-diff; e:artifact-edit scenario D, csp) | No share, comments, desktop fullscreen, reuse, links; artifacts live inside messages (no own table); selection edit in sheets and slides (document and code views only); undo is "back to the version before the latest" (a second undo toggles, the list keeps every version) | — | `artifacts` table fed by the existing parser; share through participant rights | 18 |
| CHAT-19 | Interactive responses from schema-validated structured output (QCM, quiz, flashcards, forms, calculators, simulators, diagrams, timelines, maps) | MP Next-gen chat | Partially functional | the block registry exists (`conversations/blocks/registry.ts`, 14.1: language → hand-written validator, rule while written, export form; views loaded on demand with the code as fallback); u:blocks. Registered today: charts (CHAT-20), artifacts, ready blocks (CHAT-10), compositions, edit plans; **diagrams** (15.1: ```` ```mermaid ````, Mermaid strict, flowcharts, sequence diagrams, mind maps, org charts, Gantt, timelines; `ui/blocks/diagram-view.tsx`; u:answer-render; e:answer-blocks, csp); **QCM / quiz and flashcards** (15.2: ```` ```quiz ````, ```` ```flashcards ````, `blocks/study.ts`, `ui/blocks/quiz-view.tsx`, `flashcards-view.tsx`; answers posted as the person's message through the chat's post turn, masked by Hide, read by the next model, shown again after a reload; u:study-blocks; i:chat scenario C; e:study-blocks, csp); **forms, calculators, timelines and comparisons** (15.3: ```` ```form ````, ```` ```calculator ````, ```` ```timeline ````, ```` ```compare ````; JSON seen in the first load, checked in full in each lazy view (`blocks/form.ts`, `calculator.ts`, `timeline.ts`, `compare.ts`; code when it does not read); a filled form posted as the person's message — a block result the AI answers (alone; in a group when the line mentions it, "@IA" ticked by default and shown), masked by Hide —; calculators computed by our own parser `blocks/arithmetic.ts` (no eval; inputs and earlier results only; length and nesting caps; division by zero and inputs that are not numbers shown in their line); exports: a printable form, the calculator with its results for its starting values, the timeline's list, the comparison's table (Excel and CSV too); u:interactive-blocks; i:chat "CHAT_PARITY 15.3"; e:interactive-blocks, csp) | Simulators beyond formulas (HTML apps, CHAT-21), maps; a calculation is not posted to the conversation (the person types it); after a reload a sent form says it was sent but does not show its values again (they are in the person's message) | — | Maps (CP-16, founder for street maps) | 15 |
| CHAT-20 | Charts in answers from validated JSON (line/bar, ≤ 3 series, data table) | §4.7; ST 4.7 | Functional and tested | `conversations/chart-spec.ts`, `ui/chart.tsx`, registry entry `chart` (drawn once its block is closed, 14.1); u:step7, blocks; e:agents (cash-flow chart) | The model could chart numbers that differ from its table | — | Cross-check chart vs table | 16 |
| CHAT-21 | Sandboxed custom code in answers (prototypes, simulators) | MP Next-gen chat | Functional and tested | HTML artifacts (apps, sites, dashboards, prototypes, simulators) in the workspace, CHAT_PARITY 16.1: `artifacts/ui/html-frame.tsx` (`sandbox="allow-scripts"`), route `src/app/api/messages/[id]/artifacts/[index]/frame/route.ts` with its own policy (`artifactFramePolicy`: opaque origin, no network, framed by our pages only), one preparation with Motion Design (`render/untrusted-html.ts`); u:artifacts, csp; i:artifact-frame (participants only, group starting point, frames only, headers); e:chat-ux (runs, code tab, download, frame removed), csp (no cookie, storage, request, pop-up or parent access; its own navigation away refused by the page's policy; its address opened in a tab refused; nothing else refused in the page) | Simulated provider only; no libraries offered to apps (charts must be drawn by hand); no React preview (CP-21); not inline in answers (CP-10); Event Timing with a busy app measured once locally (≤ 32 ms), not on a quiet machine nor other browsers | Provider credit (real-model check) | Vendor route for a few libraries; React preview; inline frames | 16 |
| CHAT-22 | Deep research | MP Chat tools; CHAT_PARITY CP-35 (17.4, 2026-11-30) | Blocked by external dependency | "Recherche approfondie" in the "+" menu: plan by the light model of the chosen provider (`research/server/actions.ts` `planResearchAction`, Hide on the question), edited in Confronter's estimate dialog (`confronter/ui/estimate-dialog.tsx`, `research/ui/research-dialog.tsx`), run as the chat's turn kind `research` (`chat-service.ts` → `research/server/run.ts`: plan lines masked like the message, ≤ 3 searches at once through `callModel({ webSearch })`, report in the conversation's own context, `artifact-document` with its pages), progress events `research` (`stream-events.ts`), one `CreditBudget` per run (our console: `platform_settings.research_credits`, default 300 to confirm), per-person limit `research` (30 / h); u:research; i:research (usage rows, budget, Hide, `blocked_providers`, limit, group intersection, model named by the plan, console setting, web search off); e:research | Simulated provider only; no failover between providers during a research; nothing learned into client memory from it; no "create from this report" (CP-36) | OpenAI credit, Anthropic key with web search on, Gemini key (DB #1–3); the founder's price (DB "Needed later") | One real research per provider with the keys | 17 |
| CHAT-23 | Code execution | MP Chat tools | Not implemented | — | Needs an isolated sandbox, never the app | Hosted sandbox (E2B / Vercel Sandbox) or our worker | Results returned as files/artifacts | 17 |
| CHAT-24 | Downloadable files from any answer (Word, PDF, Excel, CSV) | §4.7; ST 4.7 Exports | Functional and tested | `exports/server/render.ts`, `src/app/api/messages/[id]/export`; u:step7; e:agents, chat-ux; per-person limit `export` 60 / min since CHAT_PARITY 16.4 (i:artifact-downloads) | PDF standard fonts | — | — | — |
| CHAT-25 | Scheduled tasks created from the chat | MP Chat tools | Functional and tested | CHAT_PARITY 17.2 (2026-11-30): rule-based detector `workflows/schedule-intent.ts` (FR/EN), the "Planifier" card `workflows/ui/schedule-card.tsx` (loaded on demand: time in Paris time, request, model, where the result goes, credits per run, approximate time with the clock's measured delay), `scheduleFromChatAction` (the person's session, the editor's Play), the step "Publier dans une conversation" (SQL `workflow_post_message`: the actor's rights at each post), "1 tâche planifiée" in the header; u:workflows-chat; i:workflow-chat, workflow-isolation; e:workflows-chat | Runs on the 5-minute clock (time approximate, said on the card); results in the conversation only (no e-mail) | Production clock (WF-06); a 1-minute clock (hosting); an e-mail sender for notices (DEP #8) | — | 17 |
| CHAT-26 | Create workflows and agents from the chat | MP Chat tools; MP Agents 2.0 | Functional and tested | "Transformer en outil" (APP-02); CHAT_PARITY 17.3 (2026-11-30): "Créer un workflow à partir de cette conversation" → an empty workflow whose copilot is given the conversation (what the person sees, masked by Hide with the conversation's placeholders, delimited as data; `copilotAction({ fromConversation })`); i:workflow-chat; e:workflows-chat | Simulated AI only; the brief is the conversation's last 12,000 characters | Provider credit | — | 17 |
| CHAT-27 | Voice conversation and text-to-speech | MP Multimodal; CHAT_PARITY CP-38 (17.1, 2026-11-30), CP-39, CP-41 | Partially functional | **Read aloud** done: "Lire à voix haute" on each answer (`conversations/ui/message-item.tsx` `ReadAloud`, player `ui/read-aloud.tsx` loaded on click, text `conversations/speech.ts` from the export blocks): the device's own voices only (`localService`), the answer's language, sentence by sentence, pause / resume / stop / speed, a clear message when the device has no voice; u:read-aloud; e:read-aloud (speech stubbed) | No voice conversation (CP-39); no natural voices (CP-41); voice quality depends on the device | OpenAI credit and the founder's decision on protected values for natural voices (DB "Needed later"); Realtime incompatible with Vercel functions (DIC.md) | Voice turn by turn on dictation + read aloud; natural voices through `callMedia` | 17 |
| CHAT-28 | The chat consults connected apps during an answer | ST V1.1 lot 4; MP Integrations | Functional and tested (simulated provider); blocked for real providers | *Updated 2026-11-29 (Mission 18):* one stable tool `use_app` through the engine (`providers/server/call-model.ts`, AI SDK adapter loop), capabilities relevant to the message in the per-turn context, reads through `runCapability`, results masked by Hide and delimited as data, cited [A1] under the answer; writes proposed and confirmed by the person (`integrations/server/{chat-tools,chat-actions}.ts`); i:chat-plugins, u:tool-registry, e:plugins-chat | Not run against a real provider; not in apps/agents (Mission 23) | OAuth apps (INT-04–10) | — | 19 |
| CHAT-29 | Benchmark parity vs ChatGPT, Claude, Gemini, Perplexity, Langdock, Dust | MP Next-gen chat | Not implemented | — | No checklist, no measured comparison | — | Parity checklist + scored test set | 16 |
| CHAT-30 | AI Clarification: one short question when indispensable information is missing | §4.1 | Functional but not tested | rules in `conversations/system-prompt.ts`; observed once with GPT-6 Luna | No automated evaluation; Claude/Gemini behaviour unknown | Provider credit | Eval set of ambiguous prompts | 10 |
| CHAT-31 | "I don't know" when memory does not support an internal rule | §4.2 | Functional but not tested | `KNOWLEDGE_RULES` in the system prompt | Simulated provider only | Provider credit | Add to the real Consciousness eval | 15 |
| CHAT-32 | ChatGPT-like chat layout (flat greys, picker top-left, grey bubbles, round composer with "+") | §13 | Functional and tested | docs/DESIGN.md §0, `conversations/ui/chat-view.tsx`; e: full suite updated 2026-11-28 | — | — | — | — |
| CHAT-33 | OCR for scanned PDFs and text in images | ST Known issues; RM Next | Not implemented | the person is warned "no readable text" | Scanned invoices/contracts unreadable; Hide cannot mask image text | Local OCR engine | OCR in the worker, then Hide | 17 |
| CHAT-34 | "/" shortcuts (Créer ici) and the Applis button in the composer | §11 Applications; ST Refinement brief | Functional and tested | e:chat-ux "'/' offers…", step13 | — | — | — | — |
| CHAT-35 | Long conversations open on the latest 20 messages (40 until Mission 28), anchored to the newest one from the first paint | ST V1.1 lot 8 | Functional and tested | e:long-pages, perf (on demand) | — | — | — | — |

## 2. Models, routing and Intelligence Engine (MOD, ENG)

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| ENG-01 | Central orchestration pipeline (intent, scope, context, tools, format, routing, permissions, verification, memory update) | MP Intelligence Engine | Requires architectural improvement | `prepareChatTurn` (976 lines, `conversations/server/chat-service.ts`) chains auth → mentions → model → Hide → Who Can Help → Context Gateway → stream → sources → learning job | Implicit, sequential, chat-only: agents, workflows and meetings cannot reuse it; no stage trace | — | Extract the existing stages behind one `engine.run(turn)` without changing behaviour (tests stay green), then add stages | 10 |
| ENG-02 | Intent detection | MP Intelligence Engine | Partially functional | `providers/router.ts` `classifyTask` (regex), `images/intent.ts`, natural mentions | No clarify/act/answer intents; FR/EN cues only | — | Deterministic first, light model only when ambiguous | 10 |
| ENG-03 | Scope / client / project detection | MP Intelligence Engine | Partially functional | `clients/detect.ts` (browser) suggests linking; the conversation's link sets the scope | Not on the server; no project detection | — | Server-side detection that suggests, never widens rights | 10 |
| ENG-04 | Tool and response-format selection | MP Intelligence Engine | Partially functional | web search switch, image tool, artifact and ready-block instructions in the system prompt; *2026-11-29 (Mission 18):* connected apps selected by rules from the message, the person's connections and the company's switches (`integrations/chat.ts` `selectCapabilities`) | The model alone picks the format | — | Engine stage choosing format from intent | 10 |
| ENG-05 | Verification stage (claims vs sources, figures vs tables) | MP Intelligence Engine | Not implemented | Source Proof citations only | — | — | Post-answer check of cited passages and internal-rule claims | 10 |
| ENG-06 | Memory update stage | MP Intelligence Engine | Functional and tested | `enqueue_memory_job` after the stream; i:consciousness | Client scope only (CON-18) | — | — | 12 |
| ENG-07 | Not one LLM call per step; latency budget per stage | MP Intelligence Engine | Partially functional | deterministic routing, permissions and Hide; one model call + one learning call per answer | No per-stage timings or TTFT | — | Stage timings in `Server-Timing` (OBS-06) | 10 |
| MOD-01 | Provider interface, one adapter per provider, stateless, fixed URLs | §4.1; §8 | Functional and tested | `providers/types.ts`, `providers/server/ai-sdk-adapter.ts`, `adapters/*`; u:ai-sdk-adapter | — | — | — | — |
| MOD-02 | OpenAI adapter against the real API | ST 4.1; ST Connecting the real AIs | Blocked by external dependency | worked with GPT-6 Luna (until 2026-11-10) | Account out of credit; GPT-6.1 Sol, embeddings, audio refused | OpenAI billing | Top up, `pnpm test:smoke`, "Tester chaque modèle" | 29 |
| MOD-03 | Anthropic (Claude) adapter against the real API | ST 4.1; OQ10 | Blocked by external dependency | `adapters/anthropic.ts`, unit-tested through shared code | Never called for real | `ANTHROPIC_API_KEY` | Same as MOD-02 | 29 |
| MOD-04 | Google (Gemini) adapter against the real API | ST 4.1; OQ7; OQ10 | Blocked by external dependency | `adapters/google.ts` | Never called; the free tier lets Google use data | Gemini key on a billing project or Vertex EU | Same as MOD-02 | 29 |
| MOD-05 | Clean, translated provider errors (incl. out of credit for each provider) | §4.1; ST Connecting the real AIs | Functional and tested | `providers/errors.ts`; u:ai-sdk-adapter; e:chat "a provider failure is explained" | — | — | — | — |
| MOD-06 | Auto mode (rule-based) with a truthful one-line reason | §4.1 | Functional and tested | `providers/router.ts`; u:chat (routeRequest); e:chat | Regex cues, no learning from outcomes | — | See MOD-11 | 11 |
| MOD-07 | Manual choice respected; a mention picks the provider | MP Intelligence Engine | Functional and tested | model selection in `chat-service.ts`; e:chat, step13 (natural mention) | — | — | — | — |
| MOD-08 | Company admin: allowed models, default, Auto on/off (enforced in SQL) | §4.1; §4.8 | Functional and tested | `/admin/models`; e:chat "the admin restricts models…" | — | — | — | — |
| MOD-09 | Model registry with capabilities and prices | MP Models; §5 | Partially functional | `ai_models` (tier, context window, max output, images, strengths, 6 price columns) editable at `/platform/models`; `providers/catalog.ts` | No tool/reasoning/caching/structured-output flags; prices are placeholders to check | Official price pages (our team) | Capability columns; price check | 09 |
| MOD-10 | Observed latency per model fed into the registry and routing | MP Models | Not implemented | `usage_events.latency_ms`; p50/p95 per feature (Opérations); average per provider (Santé) | Router ignores it; no TTFT | — | Nightly aggregate per model; router tie-break on p95 | 09 |
| MOD-11 | Routing tiers (deterministic, light, medium, advanced, specialised) and escalation | MP Models | Partially functional | 3 tiers (fast, balanced, advanced); long analysis → advanced | No light classifier, no escalation on refusal/failure/low confidence, no specialised tier | Real models to calibrate | Keep the deterministic pass; add escalation rules | 11 |
| MOD-12 | Auto tuned for profitability, explanation still truthful | §11 Still to discuss | Not implemented | — | Founder decision pending | Founder | Cost-weighted scoring behind a platform setting | 11 |
| MOD-13 | Prompt caching | MP Token optimisation | Requires optimization | cached input tokens counted (`cachedInputTokens`, cached prices) | No Anthropic cache breakpoints; prompt order not designed for hits; hit rate not shown | — | Stable prefix first; cache breakpoints; report hit rate | 11 |
| MOD-14 | History compression / summarisation | MP Token optimisation | Not implemented | oldest messages dropped beyond ~60k estimated tokens (`conversations/context.ts`) | Early context lost silently | — | Rolling summary per conversation, provider-independent | 08 |
| MOD-15 | Token budgets | MP Token optimisation | Partially functional | context budget = smallest window among the company's models, capped at 60k; monthly quotas | No per-feature/agent/workflow budget; 3.5 characters per token estimate | — | Budget object carried by the engine | 10 |
| MOD-16 | Reasoning effort control | MP Token optimisation | Not implemented | — | — | Provider support per model | Capability flag + effort by tier | 11 |
| MOD-17 | Economic monitoring per user, company, model, feature (credits, estimated cost, margin) | MP Economic monitoring; §4.8; §4.9 | Functional and tested | `usage_events`; `/admin/usage`, `/platform/usage`; e:consoles | — | — | — | — |
| MOD-18 | Cost per conversation, agent, workflow, meeting, Consciousness, embeddings; cache hit rate; cost alerts | MP Economic monitoring | Partially functional | feature codes (memory, embedding, workflow, dictation…) and `conversation_id` on usage rows | No agent/workflow ids, no per-conversation view, no hit rate, no anomaly alert | — | Add ids to usage rows; views in our console | 09 |
| MOD-19 | Budgets and alerts: 80 % warning, 100 % stop per company and person | §5 | Functional and tested | `usage/server/quota.ts`; i:chat; e:chat "quotas: hard stop…" | Simultaneous requests can exceed slightly | — | Reserve-then-settle, as video credits do | 09 |
| MOD-20 | Loop protection | MP Economic monitoring; SCN-L | Partially functional | workflows: steps per run (workflow setting, ≤ 400), 50 loop items, 60 s per step, credit budget per run, chains of "Lancer un autre workflow" with server-written ancestry (never A → B → A; depth 3; the forgeable `__depth` input no longer read) (Mission 21) | No agent loops exist yet | — | Same budget object for agents (23) | 23 |
| MOD-21 | Canonical, provider-independent conversation format (switch models without loss) | §4.1; §8; MP Chat | Functional and tested | single context builder `conversations/context.ts`; typed parts derived from the stored text (`conversations/parts.ts` `partsOf`, `MessagePart` in `types.ts`, CHAT_PARITY 14.2): text, artifacts, blocks, block results, files, web pages; u:chat (parts), blocks; i:consciousness (Claude → Gemini), chat (scenario A: an artifact and a posted result reach Gemini and Claude, masked by Hide); e:chat, launch step 6 | No versioned schema (parts are derived, nothing new is stored); no tool calls (the chat has none) | — | Tool-call parts with the tool registry (Missions 18–19) | 14 |
| MOD-22 | "Tester chaque modèle" from our console | ST Connecting the real AIs | Functional but not tested | `platform/server/model-check.ts`; honest test mode | One real run (2026-11-02, OpenAI only) | Provider keys | — | 29 |
| MOD-23 | EU data residency with AI providers | §8 Hosting | Blocked by external dependency | SECURITY §2: none configured, never claimed | Data may be processed outside the EU | Provider options and contracts | Document per provider once configured | 30 |

## 3. Consciousness (CON)

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| CON-01 | Company memory | §4.2 | Functional and tested | `memory/*`; i:memory; e:memory | — | — | — | — |
| CON-02 | Client memory, one per client | §4.2 | Functional and tested | i:memory, consciousness; e:memory | — | — | — | — |
| CON-03 | Personal memory ("Ce que l'IA sait de moi", ≤ 50 notes, solo chats only, private) | §11 Memory layers | Functional and tested | `memory/ui/personal-memory.tsx`; i:step12; e:step12 | Typed by the person only; no automatic preference learning | — | Personal scope in the Write engine (CON-17) | 12 |
| CON-04 | Team memory (one per team) | §12; ST V1.1 lot 2 | Functional and tested | migrations `20261114*`; i:team-project-memory | Fed deliberately only; STATUS still has a "not started" row | — | — | 12 |
| CON-05 | Project memory (alone or for a client) | §12; ST V1.1 lot 2 | Functional and tested | `projects` table; i:team-project-memory; e:memory "a project for Client A…" | No project members; no project workspace (CLI-06) | — | — | 12 |
| CON-06 | Client visibility Open/Restricted, assignments, temporary access, access requests | §4.2; ST Consciousness | Functional and tested | `has_client_access`, `client_access_requests`; i:consciousness, isolation | — | — | — | — |
| CON-07 | Permission categories (read / write per memory) | §4.2 | Functional and tested | `/admin/permissions`, `private.user_space_right`; i:memory; e:memory | — | — | — | — |
| CON-08 | Permission filtering before anything reaches a model; group intersection | §4.2 hard rule; §4.4 | Functional and tested | `memory/server/gateway.ts`, `conversation_shared_spaces`; i:memory, collaboration, consciousness-eval (0 leaks / 24) | — | — | — | — |
| CON-09 | Provider restrictions per memory | ST Consciousness | Functional and tested | `memory/ui/provider-policy.tsx`; i:consciousness | Per memory only (CON-33) | — | — | — |
| CON-10 | Deliberate entries; editable/deletable; source, author, date | §4.2 | Functional and tested | e:memory "an answer can be saved…" | — | — | — | — |
| CON-11 | Promotion of general learnings to company memory, human approval | §4.2 | Functional and tested | e:memory "a general learning is promoted…" | The approver must reread | — | — | — |
| CON-12 | Documents (PDF, DOCX, TXT, MD, CSV, XLSX): chunking, embeddings, status | §4.2 | Functional and tested | `memory/chunking.ts`, `memory/server/indexer.ts`; i:memory; e:memory | Simulated embeddings; DOCX reading untested; 400,000 characters max | Embeddings (CON-13) | — | 13 |
| CON-13 | Search by meaning with real embeddings | §4.2; ST Known issues | Blocked by external dependency | falls back to words ("Recherche par mots uniquement") | OpenAI embeddings refused (429) | OpenAI credit, or `EMBEDDINGS_PROVIDER=google` + key | `EVAL_REAL_EMBEDDINGS=1` eval | 15 |
| CON-14 | Re-index documents after embeddings were unavailable or the provider changed | ST Known issues; ST Connecting the real AIs | Functional and tested (2026-11-29) | `lifecycle/server/maintenance.ts` `reindexMemory` (SQL `memory_reindex_candidates` / `memory_reindex_store`, lease, 3 × 96 per pass, charged like indexing, 60-min pause on provider failure; skips memories kept away from the embeddings provider; clears "words only"); i:consciousness-2 | Real-provider run blocked (OpenAI credit); saving also skips memories kept away from the provider (2026-11-29, i:consciousness-2, i:workflows) | OpenAI credit or Google key | — | 12 |
| CON-15 | Source Proof: document or entry, exact passage, date, clickable | §4.2 | Functional and tested | `memory/ui/source-proof.tsx`, `message_sources`; e:memory, launch step 5 | — | — | — | — |
| CON-16 | Automatic client memory (server job, deterministic rules, versioned facts, supersession, confirm/correct/forget, undo, switches) | §11 Memory layers; ST Consciousness | Functional and tested | `memory/server/learning.ts`, `memory/learning.ts`, `memory_jobs`; u:learning; i:consciousness (extraction mocked); e:consciousness, step12; real ChatGPT run 2026-11-07 | Claude/Gemini extraction never run | Provider credit | — | 12 |
| CON-17 | Memory Write engine 2.0 (facts, decisions, preferences, tasks, deadlines, relations; source, confidence, freshness, history, duplicates, contradictions) for every scope | MP Consciousness 2.0 | Functional and tested (2026-11-29; relations not built) | kinds + task/deadline (`done`), freshness (`freshness.ts`, confirmed_by, "Still true"/"No longer true"), expired state, edit history (`memory_entry_versions`), contradictions proposed with `conflicts_with` (`planWrite`, `decide_memory_conflict`), duplicates confirmed; u:memory-maintenance; i:consciousness-2 (CONSCIOUSNESS.md §10) | Relations between facts not built; automatic learning stays client-only (founder rule) | — | Relation table if a feature needs it | 12 |
| CON-18 | Automatic learning into personal, team and project memory | ST V1.1 lot 2 "Not done"; CON.md §9 | Not implemented | — | Company memory stays human-approved (§4.2) | — | Same job; scope chosen by rules (preferences → personal) | 12 |
| CON-19 | Retrieval engine 2.0 (hybrid, lexical, semantic, metadata, rerank, temporal, permission-aware, compression, sources) | MP Consciousness 2.0 | Functional and tested (2026-11-29, simulated index) | `match_memory` (meaning + words by prefix, what matched, freshness, confidence), deterministic rerank `rerank.ts` (no model call), current facts only, permission-aware before the rerank, why kept with Source Proof; gateway stages side by side; u:memory-rerank; i:consciousness-2, consciousness-eval (ranks) | No metadata/date filters from the question, no compression; semantic quality unmeasured | Real embeddings | Filters from the engine's scope detection | 13 |
| CON-20 | Maintenance engine (consolidation, dedupe, obsolescence, re-embedding, retention, deletion propagation) | MP Consciousness 2.0 | Functional and tested (2026-11-29) | on the clock (`runMaintenance`): expiry → history, duplicate and contradiction flags for a person (`memory_flags`, `maintenance-rules.ts`), re-indexing, flags closed; deletion propagation (Mission 07); i:consciousness-2 | No automatic merge by design (a person decides); the clock itself every 5 min at best (DEPENDENCIES) | Scheduler choice (founder) | — | 12 |
| CON-21 | Deletion propagates to Source Proof copies, handovers, client summaries, embeddings | SEC risk 11; MP SCN-J | Functional and tested (2026-11-29) | triggers `memory_entries_copies_removed` / `documents_copies_removed`: quotes emptied and shown "Source supprimée", briefs dropped, approved-suggestion and import copies emptied, index removed (CONSCIOUSNESS.md §4b); i:data-lifecycle | Delivered answer text and handover files stay by design; account/company erasure is Mission 07 part 2 | — | — | 07 |
| CON-22 | Consciousness Control Center | MP Consciousness 2.0 | Functional and tested (2026-11-29) | Conscience page "Santé de la mémoire": per level the viewer may read, real counts (facts, documents, to confirm, contradictions, duplicates, stale, to re-index), last maintenance, items to settle with their choices (`memory_control_center`, `control-center.tsx`); per-entry freshness and earlier versions on the memory page; i:consciousness-2 | No export (CON-32) | — | — | 13 |
| CON-23 | Import from ChatGPT, Claude, Gemini, Perplexity exports with a privacy filter | §12; ST V1.1 lot 3 | Functional and tested | `knowledge-import/*`; u:knowledge-import; i:knowledge-import; e:knowledge-import | Export formats undocumented by providers; no organisation-wide import | Recent real exports | — | 15 |
| CON-24 | Benchmark with / without memory | §12; MP Consciousness 2.0 | Partially functional | i:consciousness-eval (17/17 facts, 0 leaks; 2026-11-29: ranks and a harder set — recall@1 0.63 → 1.00, MRR 0.81 → 1.00 with the rerank; synonyms 0/2; simulated index; before/after in CONSCIOUSNESS.md §10.6) | No real-model answer-quality comparison; synonyms need real embeddings | Provider and embeddings credit | Same file with `EVAL_REAL_EMBEDDINGS=1` | 15 |
| CON-25 | Context Gateway p95 < 300 ms | CON.md §8 | Functional and tested | 2026-11-29 (stages side by side): client conversation p50 108–115 → 69–96 ms, p95 134–154 → 89–133 ms; eval set medians p50 152 → 131, p95 213 → 169 ms (local, alternated with the previous code) | Embeddings network time excluded; not measured online; `my_memory_spaces` ≈ 1 ms per memory (1 s for 1,000 clients) | — | Measure online; Mission 28 for the rights check | 28 |
| CON-26 | Truthful memory indicators (used, learning, learned, to confirm) | ST Consciousness | Functional and tested | `memory/ui/memory-line.tsx`; e:consciousness | — | — | — | — |
| CON-27 | Learning switches (conversation "Privé", per message, company) | §11; ST Consciousness | Functional and tested | `set_message_learning`; i:consciousness, step12 | — | — | — | — |
| CON-28 | Client living brief and "En bref" built only from what the viewer may open | §11 Clients; ST Step 12 | Functional and tested | `clients/server/summary.ts`, `client_summaries`; i:step12 | Simulated AI only | Provider credit | — | 29 |
| CON-29 | Learning retries in the background (not only on the next turn) | CON.md §9 | Requires architectural improvement | retried on the next turn or "Réessayer" | Lost if the person never comes back | — | Move to the workflow queue/cron (same lease pattern) | 14 |
| CON-30 | Share one fact with someone outside a client | ST Consciousness ("not started") | Not implemented | whole-client temporary access exists | — | — | Fact-level grant checked by the gateway | 14 |
| CON-31 | Embeddings: cloud provider vs local model for sensitive memory | OQ5; SEC risk 10 | Blocked by external dependency | memory sent in clear to the embeddings provider (documented) | Decision needed before real customer data | Founder decision | — | 07 |
| CON-32 | Company knowledge export in open formats | OQ9; RM Next | Not implemented | — | To confirm | Founder | ZIP of entries (Markdown/CSV) and original documents | 07 |
| CON-33 | Provider rules per sensitivity level | CON.md §9 | Not implemented | — | — | — | — | 14 |

## 4. Hide (HIDE)

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| HIDE-01 | One visible switch; the three modes in a small menu | §4.3; §11 Launch choices; §13 | Functional and tested | `hide/ui/hide-composer.tsx`; e:step13 "Hide: one switch…", hide | — | — | — | — |
| HIDE-02 | Pattern detection with checksums (IBAN mod 97, Luhn cards, e-mails, phones, amounts) | §4.3 | Functional and tested | `hide/detectors/patterns.ts`, `phone.ts`; u:hide | Recall imperfect (never claim 100 %) | — | — | — |
| HIDE-03 | Company lists (clients, employees, custom terms); a restricted client masked as a plain term | §4.3 | Functional and tested | `hide/detectors/lists.ts`; u:hide; i:hide | — | — | — | — |
| HIDE-04 | Local person-name detection | §4.3 | Functional and tested | `hide/detectors/person.ts` (compromise + French rules + first names) | Rules, not an ML model (model download blocked here); uncommon names missed | — | Measure recall; optional local NER model in the worker | 06 |
| HIDE-05 | Documents mode (attachments and memory passages masked, preview) | §4.3 | Functional and tested | e:hide | Images cannot be masked (HIDE-12) | — | — | — |
| HIDE-06 | Manual mode (red highlights, click to protect, free selection, confirmation) | §4.3 | Functional and tested | e:hide | — | — | — | — |
| HIDE-07 | Reversible pseudonymisation, encrypted mapping per conversation | §4.3 | Functional and tested | `hide/server/store.ts`, `crypto.ts`, `hide_mappings`; i:hide; e:launch step 7 | Key loss or rotation breaks old placeholders (SEC-25) | — | — | — |
| HIDE-08 | Admin: default mode, categories, custom sensitive terms | §4.3; §4.8 | Functional and tested | `/admin/hide`; i:hide | Employees can switch it off per conversation (no locked policy) | — | Optional "locked" company policy | 06 |
| HIDE-09 | Masking events logged as metadata only | §4.3 | Functional and tested | audit entries (counts per category); i:hide | — | — | — | — |
| HIDE-10 | Placeholder hardening (typed placeholders inert, only shown ones restored, never inside link addresses) | SEC findings 2, 17 | Functional and tested | `hide/mask.ts`; u:security-review; e:launch step 9 | — | — | — | — |
| HIDE-11 | Rate limit on live detection (`/api/hide/detect`) | SEC risk 23; finding 16 | Not implemented | signed-in and size-limited only | Sensitive list can be probed | — | Per-user token bucket (SEC-07) | 06 |
| HIDE-12 | Mask text inside images and scanned documents | ST Known issues | Not implemented | chip "image non masquable" | Images reach providers as they are | OCR (CHAT-33) | OCR then mask, or block images in a strict mode | 17 |
| HIDE-13 | Hide on workflows' AI steps and on knowledge import | §12; RAP B | Functional and tested | `workflows/server/runtime.ts`, `knowledge-import/privacy.ts`; i:workflows, knowledge-import | — | — | — | — |
| HIDE-14 | "Advanced settings" area holding Manual mode, categories, permission groups, teams, agent adaptation | §11 Launch choices | Partially functional | Hide modes in a small menu | The rest stays on separate admin pages; no advanced area | — | Group them under "Réglages avancés" | 27 |

## 5. Collaboration (COL)

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| COL-01 | Group conversation ("Ajouter"), real time, presence, authorship | §4.4 | Functional and tested | `collaboration/*`, Supabase Realtime; i:collaboration; e:collab (two browsers) | Realtime on the hosted project never checked | Hosted Realtime | Check in Aperçu after launch (OPS-10) | 30 |
| COL-02 | The AI answers only when mentioned; natural mentions; colleague mentions | §4.4; §11 | Functional and tested | `collaboration/mentions.ts`; u:natural-mentions; e:collab, step13 | — | — | — | — |
| COL-03 | History on join (from arrival) + "Share history" timeline selector | §4.4 | Functional and tested | i:collaboration; e:collab | The title is visible to people who join | — | — | — |
| COL-04 | AI context = history all can see + intersection of permissions, with indicator | §4.4; §10 step 9 | Functional and tested | `conversation_shared_spaces`; e:collab "@Claude answers with only what both can access" | — | — | — | — |
| COL-05 | Participant rights: read only, participate, manage participants | §11 Conversations | Functional and tested | `collaboration/rights.ts`; i:step12 | — | — | — | — |
| COL-06 | Transfer = fork (the sender keeps a copy up to the transfer) | §11 Conversations | Functional and tested | `collaboration/server/fork.ts`; i:step12; e:collab | — | — | — | — |
| COL-07 | Smart Handover for a conversation, a restricted client, a project | §4.4 | Partially functional | `collaboration/server/handover.ts`; e:collab, launch step 13 | Projects exist since V1.1 but cannot be transferred or handed over | — | Project transfer reusing `transfer_client` + the handover draft | TBD |
| COL-08 | Client transfer with loss of access | §4.4; §10 step 13 | Functional and tested | `transfer_client`; e:collab, launch | Only the sender's own conversations move | — | — | — |
| COL-09 | Who Can Help (declared expertise + shared memory authorship, opt-out, invite button) | §4.4; §11 | Functional and tested | `chat-service.ts`; u:chat; e:collab, launch step 8 | Depends on the model following the rule (simulated only) | Provider credit | — | 29 |
| COL-10 | Warn when shared history cites a memory the recipient cannot read | ST 4.4; SEC risk 15 | Partially functional | `history_unreadable_sources`; i:collaboration | Cannot see uncited use of that memory | — | Warn from the saved memory trace (`context_meta.memory`), not only citations | 13 |
| COL-11 | Support access by consent (one conversation, owner approves by e-mail, read-only, time-limited, logged) | §11 Conversations; ST Step 12 | Not implemented | — | Waits for the back-office and SMTP; owner-recipient to confirm | SMTP; founder | Grant table + RLS policy + audit; e-mail through SMTP | 30 |
| COL-12 | Departing employee: transfer first, otherwise conversations stay closed | §11 Conversations | Partially functional | by design (private conversations) | No departure screen | — | Deactivation dialog listing their conversations to transfer | TBD |
| COL-13 | Owner transfer; company switcher for people in several companies | ST Known issues; RM Next | Not implemented | the database allows several memberships; the UI uses the first | — | — | Account-menu switcher; ownership transfer function | TBD |

## 6. Confronter (CONF)

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| CONF-01 | Parallel answers from allowed models, cross-critique, synthesis | §4.5 | Blocked by external dependency | `confronter/server/*`; u:confronter; e:confronter, launch step 10 (simulated) | A real confrontation needs at least two providers with credit | Anthropic/Gemini keys, OpenAI credit | Real run | 29 |
| CONF-02 | Hide and permission rules apply | §4.5 | Functional and tested | same path as chat (`prepareChatTurn`); i:agents | Data flow three times wider (SEC risk 18) | — | — | — |
| CONF-03 | Credit cost shown before running, counted against the quota | §4.5 | Functional and tested | `confronter/server/plan.ts`; e:confronter | Rough estimate | — | — | — |
| CONF-04 | Confronter on a tool's answer uses only the tool's allowed models | SEC finding 15 (accepted) | Partially functional | uses the company's models | Accepted for now | — | Intersect with the tool's models | 23 |
| CONF-05 | Stop inside a stage | ST Known issues | Requires optimization | stops between stages only | — | — | Abort signal per call | 16 |

## 7. Tools, Apps and agents (APP)

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| APP-01 | Shared agent/tool framework (instructions, form, models, memory scope, output, visibility, roles) | §4.6; §4.7 | Functional and tested | `agents` table, `agents/definitions.ts`; i:agents; since Mission 23 also its connected-app tools, default level and budget per run (APP-14) | — | — | — | 23 |
| APP-02 | Turn into a tool: extraction, editor, visibility me/team/company, Admin approval | §4.6 | Functional and tested | `agents/ui/turn-into-tool-dialog.tsx`, `tool-editor.tsx`; e:tools, launch step 11 | Draft quality depends on the AI | — | — | — |
| APP-03 | Applis store (Discover by department, most used, Your apps, "Fait par votre équipe") | §11 Applications | Functional and tested | `/apps`, `agents/ui/apps-browser.tsx`; i:step13; e:step13 | — | — | — | — |
| APP-04 | An app from the chat (Applis button, "/"), client preselected | §11 Applications | Functional and tested | `agents/ui/app-picker.tsx`; e:step13 | — | — | — | — |
| APP-05 | Our team adds apps for every customer; launch switches | §11 | Functional and tested | `/platform/apps`; i:step13; e:step13 | — | — | — | — |
| APP-06 | 14 text launch agents with French and English examples | §4.7; BUILD Step 7 | Functional and tested | `agents/builtins.ts`; u:step7; e:agents | Only GPT-6 Luna tested for real; 7 of 28 real examples not run; Claude/Gemini never | Provider credit and keys | `pnpm test:smoke` agents | 29 |
| APP-07 | Company adapts agents (instructions, tone, model, memory) and enables them per role | §4.7 | Functional and tested | `/admin/agents`; e:agents "the Owner adapts an agent" | The "agents" admin scope is labelled "(bientôt)" in the invite form and scopes dialog (`organizations/scopes.ts`) although it works | — | Add "agents" to `AVAILABLE_SCOPES` + a test | TBD |
| APP-08 | Application Review Assistant: no score/ranking, notice; hidden until a lawyer reviews it | §4.7; §11 | Blocked by external dependency | switch in `/platform/apps` (off); e:agents "Application Review is hidden…" | Legal review parked by the founder | Lawyer (EU AI Act) | — | 30 |
| APP-09 | Drafts only; "not legal advice" notices; nothing sent or paid | §4.7 | Functional and tested | `agents/ui/agent-notice.tsx`; u:step7; e:agents | Instructions to a model, not a guarantee — since Mission 23 also enforced for connected apps: legal, accounting and finance apps never above "Exécuter avec validation" (every write a card), the built-ins at "Brouillon" (writes refused) (APP-15) | — | — | — |
| APP-10 | Agent exports (CSV/XLSX/DOCX/PDF, formulas neutralised) | §4.7 | Functional and tested | `exports/server/render.ts`; u:step7; e:agents | PDF drops non-Western characters | — | Embed a Unicode font in PDFs | 18 |
| APP-11 | "@Albert", the meetings specialist | §11 (2026-11-07) | Functional and tested | `agents/named-assistants.ts`; e:chat-ux "@Albert…" | — | — | Entry point of Cendr Meeting | 25 |
| APP-12 | Meeting Minutes from notes, transcript or audio | §4.7; OQ8 | Partially functional | text and files in the app; **audio through Cendr Meeting** (its report runs the app's instructions) | The app's own form still refuses audio (the label says "ou audio") | Speech-to-text | Point the app's audio to Réunions | 25 |
| APP-13 | Apps audit decisions (merge Template Drafter into "/document", one Finance entry, Core first) | docs/APPS.md "To decide" | Not implemented | recommendations only | — | Founder decision | — | TBD |
| APP-14 | Agents 2.0: instructions, goals, routing, tools, permissions, memory, budget, history, triggers | MP Agents 2.0 | Partially functional | **Mission 23 (2026-11-30)**: the apps framework extended, not a second system — an app = instructions, form, models, memory scope, output (as before) + **tools from the one registry** (`agents.tools`: `attachments`, `apps.email|calendar|files|messages|pages|designs`; Meeting Prep reads agenda, mail and files, Email Responder mail, Proposal Writer and Weekly Dashboard files; team tools tick them in the editor) + **a budget per run** (`CreditBudget`: the company's, else our team's `agent_run_credits`, 300) + **an autonomy level** (APP-15); runs in the chat turn with the same `use_app` tool, single door, Hide, `asData`, group rules; **history**: each answer keeps its run report (`context_meta.agent_run`: level, calls in words, credits, why it stopped), shown under it; routing = the app's models and Auto as before; `agents/autonomy.ts`, `run-report.ts`, `ui/agent-run-report.tsx`; migration `20261130500001_agent_engine.sql`; u:agent-engine, engine; i:agent-engine; e:agent-engine | No triggers (an app is started by a person; workflows cover schedules), no goals beyond instructions, no run from a workflow (APP-18); real reads and writes need the OAuth apps | OAuth apps (DEP #6) for real apps; DEP #15 (defaults to confirm) | "Lancer une appli" node (APP-18) | 23 |
| APP-15 | Autonomy levels (Observe, Recommend, Draft, Execute with approval, Execute automatically) | MP Agents 2.0 | Functional and tested | **Mission 23 (2026-11-30)**: Observer (reads, reports), Recommander (proposes what to do), Brouillon (drafts only: writes refused, nothing stored), Exécuter avec validation (every write a card, in the conversation and the home's "Aujourd'hui"), Exécuter (writes run at once through the single door, except e-mails and invitations: still a card at launch). Default per app (built-ins "Brouillon", the e-mail reply "Exécuter avec validation", a team tool that may write "Exécuter avec validation"), ceiling at launch (legal, accounting, finance, e-mail or calendar: "Exécuter avec validation" at most), the company's maximum per role (Administration → Agents et outils: "Adapter" for built-ins, "Autonomie" for shared team tools; "agents" scope), the person lowers it in the run form, never raises it (SQL guard + server on every turn); the level's line in the app's block of the stable system prompt; a loop bounded by 6 calls and by the budget (the engine stops before the step that would pass it) | Lowering inside a running conversation has no control (only when starting it); the Execute level is useful only with real connected apps (DEP #6) | DEP #6, DEP #15 | — | 23 |
| APP-16 | Agent builder from natural language | MP Agents 2.0 | Partially functional | Turn into a tool (from a conversation); since Mission 23 its editor also picks the connected apps the tool may use | Not from one sentence | — | Reuse the extraction prompt with a sentence | 23 |
| APP-17 | Agent testing | MP Agents 2.0 | Not implemented | — (Mission 23: each run reports what it did, in words; no fixture-based test mode yet) | — | — | Test runs with fixtures, like workflow test mode | 23 |
| APP-18 | Agent ↔ workflow without loops | MP Agents 2.0 | Not implemented (left by Mission 23) | `action.run_workflow` (depth 3) | Apps cannot be called from workflows | — | "Run app" node + call-graph cycle check | 23 |

## 8. Video and render (VID)

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| VID-01 | Render worker container (Chromium, FFmpeg, HyperFrames) with a database job queue | §4.7; §8 | Blocked by external dependency | `worker/`, `render_jobs`; i:render; e:video (local worker, real MP4); `.github/workflows/worker-image.yml` | Not hosted; never rendered inside the container; online videos stay "En attente" | EU container host (OQ14) | Host it, then run e:video against it | 30 |
| VID-02 | Motion Design (brief → HyperFrames → preview → MP4) | §4.7 | Blocked by external dependency | `render/composition.ts`, `render/ui/motion-preview.tsx`; e:video, launch step 12 | "Bientôt" for customers; GSAP licence open (OQ13) | Worker hosting; GSAP licence decision | — | 30 |
| VID-03 | Video Editor (clips + brief → edit plan → MP4 in 16:9 / 9:16 / 1:1) | §4.7 | Blocked by external dependency | `render/edit-plan.ts`; u:render; e:video | The AI cannot see or hear clips; clips > 50 MB refused on Supabase's free plan | Worker hosting; Supabase plan | — | 30 |
| VID-04 | Dedicated video credit quota | §4.7; §5 | Functional and tested | `plans.video_credits`; i:render | — | — | — | — |
| VID-05 | Upload progress, subtitles from speech, music, transitions, subject-following reframing | ST Step 8 notes | Not implemented | — | — | Speech-to-text | — | TBD |

## 9. Workflows (WF)

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| WF-01 | Durable engine: queue, lease, steps recorded before acting, interrupted actions never repeated, retries for reads/AI, timeouts, limits, idempotency, delays in the queue | §12; MP Workflow 2.0 | Functional and tested | `workflows/server/engine.ts` (Mission 21: approvals, parallel branches, error policies, budgets, chain ancestry, the clock in concurrent batches); u:workflows; i:workflows, workflow-engine; e:workflows | The clock runs every 5 min at best (WF-06) | — | — | — |
| WF-02 | Editor (library, canvas, links, undo/redo, problems, autosave without overwrite, side panel) | §12; ST Workflows editor redone | Functional and tested | `workflows/ui/*`, `editing.ts`, `history.ts`, `draft-saver.ts`; guided mode and the estimate in the same editor (Mission 22); u:workflows-editor; e:workflows, workflows-chat | `nodes.ts` has 38 node types (4 "Bientôt"), "Publier dans une conversation" included (2026-11-30) | — | — | 21 |
| WF-03 | Cendr AI copilot editing the graph with checked, reversible operations | §12; MP Workflow 2.0 | Functional and tested | `workflows/server/copilot.ts`, `ops.ts`; guided mode's first sentence (`guided`) and a conversation as its brief (`fromConversation`, 17.3) through the same action and rate limit; i:workflows, workflow-chat; e:workflows, workflows-chat | Simulated AI only | Provider credit | — | 21 |
| WF-04 | Play / Pause, one-time warning for outside actions, versions frozen at Play | §12 | Functional and tested | `workflows/server/actions.ts`, `workflow_versions`; i:workflows | — | — | — | — |
| WF-05 | Test mode (draft, actions shown never sent, per-step input/output and duration) | §12; MP Workflow 2.0 | Functional and tested | `runWorkflowAction(mode: "test")`; **cost estimate per run** before running (Mission 22, `workflows/cost.ts`, `server/pricing.ts`: the catalogue's credit prices for the models the steps would use, typical and at most, labelled as an estimate) in the Exécutions panel, guided mode and the "Planifier" card; "Publier dans une conversation" posts for real in a test, marked "Test"; u:workflows-chat; i:workflow-chat; e:workflows, workflows-chat | Token counts assumed (what a step reads is known only when it runs) | — | — | 22 |
| WF-06 | Triggers: manual, schedule, new e-mail, authenticated webhook (in production) | §12 | Blocked by external dependency | `/api/cron/workflows`, `/api/workflows/hooks/[id]`; i:workflows; e:operations (front gate) | The clock needs `CRON_SECRET` + `APP_URL` (or Vercel Pro); e-mail needs OAuth apps | Vercel/GitHub settings, OAuth apps | — | 30 |
| WF-07 | Triggers on a new document, Slack message, calendar event | ST V1.1 lots 5–6; WF.md Limits | Not implemented | "Bientôt" nodes | — | OAuth apps | — | 22 |
| WF-08 | Rights: runs as whoever turned it on, tests as the tester, governance by Owner/"models" Admins | §12; ST Architecture review | Functional and tested | `workflows/server/runtime.ts`; i:workflows (rights tests) | — | — | — | — |
| WF-09 | Templates: weekly marketing report, daily e-mail digest, lead follow-up, meeting prep, meeting minutes, tasks from Slack, CRM update, ad campaign analysis, competitive watch, client onboarding | MP Workflow 2.0; §12 | Partially functional | 10 templates in `workflows/templates.ts` (e-mail digest, weekly report, meeting minutes, lead triage, client info…) | Missing: meeting prep, tasks from Slack, CRM update, ad campaign analysis, competitive watch | Slack trigger, CRM | Add as their nodes appear | 22 |
| WF-10 | Guided mode: a workflow from one sentence, for beginners | MP Workflow 2.0; SCN-E | Functional and tested | Mission 22 (2026-11-30): Workflows → "Décrire en une phrase" → the editor in guided mode (the docked copilot): one sentence → proposed graph → checklist (steps in words, missing connections with "Ouvrir Plugins", estimate) → "Tester" (test mode) → "Activer" (Play with its warning); `workflows/ui/guided.tsx`; i:workflow-chat (never on before Activer); e:workflows-chat | Simulated AI only (a real model's proposals not judged) | Provider credit | — | 22 |
| WF-11 | Advanced mode: expressions, mapping, HTTP/API calls, outgoing webhooks, isolated code, error handling | MP Workflow 2.0 | Partially functional | conditions, branches, loops, variables `{{…}}`, sub-workflow (depth 3, no loop), parallel branches; **error policy per step** (stop / continue / "Erreur" branch, `{{steps.x.error}}`; Mission 21, i:workflow-engine) | No HTTP node, mapping or code node | Sandbox for code | HTTP node with allow-listed hosts and SSRF guard | 22 |
| WF-12 | Parallel branches | MP Workflow 2.0 | Functional and tested | "En parallèle" (up to 3 branches at once, 3 steps acting at once per run) + "Rejoindre les branches" (all / first, the others stop before their next step); each branch's steps recorded; failures follow the step's error policy; a waiting branch resumes (Mission 21); i:workflow-engine; e:workflows | — | — | — | — |
| WF-13 | Human-in-the-loop approval step | MP Workflow 2.0; SCN-H | Functional and tested | "Demander une validation" and, per workflow, every sensitive action (Play dialog); asked of the person whose rights the run uses, with the next action's inputs (Hide blurs sensitive passages), "À valider" on the Workflows page and in the editor, expiry 1–168 h, refused/expired = stopped; RLS: the person asked only; audit without content (Mission 21); i:workflow-engine; e:workflows | In-app only: no e-mail | Transactional e-mail sender (DEP #8) | E-mail notice once a sender exists; home Attention Center (26) | 26 |
| WF-14 | Budget per workflow / run | MP Workflow 2.0 | Functional and tested | credit budget per run (`settings.budget`, the engine's shared `CreditBudget`: refused before sending, answer capped, real usage charged, kept across resumes on `workflow_runs.credits_used`, shown on the run) and steps per run (`settings.maxSteps`) (Mission 21); i:workflow-engine | No monthly budget per workflow | — | — | — |
| WF-15 | CRM update actions | §12; ST V1.1 lot 4 (HubSpot "Bientôt") | Not implemented | `action.crm_update` "soon" | — | CRM OAuth app | — | 20 |
| WF-16 | E-mail triggers by push instead of polling | WF.md Limits | Requires optimization | polled every 5 minutes | Up to 5 minutes late | Gmail push / Graph subscriptions | — | 22 |

## 10. Integrations / Plugins (INT)

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| INT-01 | Framework: OAuth 2.0 + PKCE, one-time state, sealed tokens, refresh, verify, reconnect, revoke, personal/company connections, company switch, write audit | §12; ST V1.1 lot 4 | Functional and tested | `integrations/server/*`; u:integrations; i:integrations (Google simulated) | Never run against a real provider | OAuth apps | — | 19 |
| INT-02 | Standard connector contract (auth, capabilities, read/write/search, triggers, permissions, rate limits, errors, health, audit, refresh, disconnect, deletion) | MP Integrations | Partially functional | `integrations/providers.ts` + `server/executors.ts` | No trigger contract (only e-mail polling), no rate-limit/backoff per connector, no health per connection beyond "Vérifier", no deletion of fetched data | — | A typed `Connector` contract; backoff | 19 |
| INT-03 | Plugins set up from our console; one-click connect for customers | ST 4b (2026-11-28) | Functional and tested | `/platform/plugins`, `integration_provider_apps`; u:integrations-setup; i:integrations-provider-apps; e:integrations | Key icon until the shell has a plug icon | — | — | — |
| INT-04 | Google Workspace: Gmail, Calendar, Drive / Docs / Sheets | §12; MP P0 | Blocked by external dependency | capabilities in `providers.ts`; request shapes unit-tested | Gmail/Drive are restricted scopes: Google verification and security assessment | Google Cloud app | — | 19 |
| INT-05 | Google Tasks, Slides (write), Meet | MP P0 | Not implemented | Slides read as text only | — | Same Google app | Scopes + executors | 19 |
| INT-06 | Microsoft 365: Outlook, calendar, OneDrive / SharePoint, Teams post | §12; MP P0 | Blocked by external dependency | `providers.ts` (microsoft) | Teams needs tenant admin consent | Microsoft Entra app | — | 19 |
| INT-07 | Word / Excel / PowerPoint editing, Teams meetings | MP P0 | Not implemented | PowerPoint not read | — | Entra app | — | 19 |
| INT-08 | Slack: channels, read, post | §12 | Blocked by external dependency | `providers.ts` (slack); u:integrations | Public channels where the app was added only | Slack app + distribution | — | 19 |
| INT-09 | Notion: search, read, create a page | §12 | Blocked by external dependency | `providers.ts` (notion); u:integrations | Nested databases not read | Notion public integration | — | 19 |
| INT-10 | Canva: list designs, create a blank one, export | §12 | Blocked by external dependency | `providers.ts` (canva); u:integrations | The API cannot write content into a design | Canva app review | — | 19 |
| INT-11 | Zoom | MP P0 | Not implemented | — | — | Zoom app | Same contract | 24 |
| INT-12 | P1: marketing/agency, project management, CRM/sales (HubSpot "Bientôt") | MP P1 | Not implemented | HubSpot card "Bientôt" | — | Provider apps | Evaluate managed layers first (INT-15) | 20 |
| INT-13 | P2: finance, cloud/dev, data/BI, support | MP P2 | Not implemented | — | — | — | — | 20 |
| INT-14 | P3: HR, automation, custom MCP / REST / webhooks | MP P3 | Not implemented | inbound workflow webhooks only | — | — | Custom REST connector (allow-listed host) and an MCP client | 20 |
| INT-15 | Evaluate MCP, Nango, Composio, Pipedream | MP Integrations | Not implemented | DB "Needed later" | — | Cost, EU data and security review | Written comparison before P1 | 20 |
| INT-16 | Marketplace statuses (Available, Connected, Requires configuration, Needs admin approval, Expired, Coming soon) | MP Integrations | Functional and tested | *Updated 2026-11-29 (Mission 20):* catalogue by category (`integrations/ui/catalog.tsx`): Bientôt disponible (not built / not set up / no key), Prêt à connecter, Connecté with last synchronisation, À reconnecter, Désactivé par votre entreprise, En attente de validation; requests to the Owner (`integration_requests`); permissions in plain words; entries beyond P0 "Bientôt" only; i:chat-plugins, e:plugins-chat, e:integrations | Real providers not set up ("Bientôt") | OAuth apps | — | 20 |
| INT-17 | Connect once, use everywhere (chat, agents, workflows, Consciousness, Meeting, clients, projects, dashboard, artifacts) | MP Integrations; SCN-N | Partially functional | used by workflows, "Depuis une application" (memory) and, since 2026-11-29, the chat (reads, writes confirmed) and meetings (a follow-up sent through the person's own mailbox, confirmed on a card) | Agents, home, artifacts do not use connections yet | OAuth apps | Same registry in Missions 23, 24–26 | 19 |
| INT-18 | Central tool registry with dynamic tool selection | MP Integrations | Functional and tested | *Done 2026-11-29 (Mission 18):* `integrations/capabilities.ts` (descriptors for connected apps and Cendr's own), `server/inputs.ts` (one schema: validation + what a model is told), read by workflow nodes (sensitivity), apps (`cendr.*`), the chat (dynamic selection) and the Plugins page; u:tool-registry | — | — | — | 18 |
| INT-19 | Least privilege, confirmation for sensitive actions, prompt-injection defences on tool output | MP Integrations | Functional and tested | scopes per app; Play warning; documents-only file picker; *2026-11-29:* in-chat confirmation of every write (requester only, once, 24 h), app output masked by Hide and delimited as data (planted instruction kept inside the data block), own connections never in groups, company mailbox never served in the chat; i:chat-plugins | Models can still be misled by what they read (SECURITY §4) | — | — | 18 |
| INT-20 | Encryption key and https app address for integrations | DEP Partie 6 | Blocked by external dependency | our console generates a key | `INTEGRATIONS_ENCRYPTION_KEY`, `NEXT_PUBLIC_APP_URL` not set in Vercel | Founder | — | 30 |

## 11. Meeting (MEET)

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| MEET-01 | "Cendr Meeting" top-level section | MP Cendr Meeting | Functional and tested | "Réunions" in the member menu; list, record, import, meeting page (`src/app/(member)/meetings/`, `modules/meetings/`); e:meetings, i:meetings | — | — | Done 2026-11-29 (step A, docs/MEETINGS.md) | 24 |
| MEET-02 | Online meeting integrations (Meet, Teams, Zoom) | MP Cendr Meeting | Not implemented | — | — | OAuth apps; maybe a meeting-bot service | Official post-call transcript APIs first | 24 |
| MEET-03 | In-person recording (start, pause, resume, end) with visible indicator and consent | MP Cendr Meeting | Functional and tested | parts of ~1 min cut at pauses (dictation's cutter), kept in IndexedDB, sent through `upload-queue.ts` (idempotent `…/parts` route); indicator with words and time (`role=status`); resumable after a closed tab; e:meetings (network cut, closed tab), i:meetings (60 parts through a lossy network), u:meetings | Consent: a reminder line only, no record (step B, founder's text) | — | Consent record and retention in step B | 24 |
| MEET-04 | Import audio, video, transcripts | MP Cendr Meeting | Functional and tested | transcripts (.txt, .md, .vtt, .srt, .docx) read on our server; short audio transcribed as one part; video and long audio: FFmpeg in the render worker (`media.ts`, `worker/src/index.ts`); e:meetings (subtitles; video through the real worker), u:meetings (FFmpeg), i:meetings | Video and long audio wait in production until the worker is hosted (DEP #9) | Render worker hosting | — | 24 |
| MEET-05 | Transcription of long recordings | MP Cendr Meeting; OQ8 | Blocked by external dependency | parts transcribed in the background as they arrive (database leases, `after()`, the clock, a page following it) through `callMedia`; test mode simulated and marked; i:meetings (60-minute recording), e:meetings | Not verified with the real model: the OpenAI key has no credit (DEP #1); without a key the meeting says so | OpenAI credit | — | 24 |
| MEET-06 | Diarization with manual speaker correction | MP Cendr Meeting | Partially functional | "Personne 1 / Personne 2" from OpenAI's `gpt-4o-transcribe-diarize` through `callMedia` (real times), WebVTT voices on import, the creator assigns a passage and renames a speaker everywhere (`set_meeting_speaker`, `rename_meeting_speaker`); no voice biometrics; i:meetings-intelligence, u:meetings-intelligence, e:meetings | Real separation unverified (no OpenAI credit); labels per part of ~1 min (a voice may change number between parts); the model is retired by OpenAI on 2027-02-26 | OpenAI credit | Done 2026-11-29 (step B, docs/MEETINGS.md §11.1) | 25 |
| MEET-07 | Summary, decisions, action items, deadlines, open questions | MP Cendr Meeting; §4.7 | Functional and tested | report from the Meeting Minutes app's instructions (+ company adaptations), transcript masked by Hide, stored as data (decisions, actions with owner and due date, questions); i:meetings (Hide: IBAN and client name never sent, restored), e:meetings | Real-model quality untested (no credit); tasks and memory from decisions: step B / Mission 26 | Speech-to-text | Write them to Consciousness (CON-17) in step B | 24 |
| MEET-08 | Meeting workspace with a chat linking to transcript passages | MP Cendr Meeting | Functional and tested | "Poser une question" opens a conversation linked to the meeting; its transcript and report are passages of the answer (full-text search, Hide like memory), Source Proof opens `#segment-<id>`; group rule (every participant must read the meeting); i:meetings, e:meetings | — | — | — | 24 |
| MEET-09 | Templates per meeting type | MP Cendr Meeting | Functional and tested | 7 kinds; instructions with the Meeting Minutes app's (`variants`), the company's own per kind in the app's adaptations (`company_agent_settings.variants`); changing the kind rewrites the report, charged; i:meetings-intelligence, e:meetings | Quality with real models untested (credit) | — | Done 2026-11-29 (§11.2) | 25 |
| MEET-10 | Link a meeting to a client or project | MP Cendr Meeting | Functional and tested | `link_meeting` (clients and projects the creator may open); rights follow it (a restricted client gates everyone); i:meetings, e:meetings | — | — | — | 24 |
| MEET-11 | Follow-up e-mail and CRM update | MP Cendr Meeting; SCN-O | Partially functional | follow-up draft from the report (Hide, credits, the person's own), "Envoyer" only as Mission 18's confirmation card through the person's own mailbox (`meeting-writes.ts`); next meeting's brief (Meeting Prep's instructions); comparison of meetings; actions with owner and state, "Mes actions de réunions"; workflow trigger "Une réunion est terminée"; i:meetings-intelligence, e:meetings | No CRM plugin: the update is ready to plug in (a capability marked `uses: "meeting"`), nothing built | OAuth apps (real mailboxes), a CRM plugin | Done 2026-11-29 except CRM (§11.3–11.5) | 25 |
| MEET-12 | Recording consent, retention, deletion, access control | MP Cendr Meeting | Partially functional | access in SQL (private unless shared or linked; our team none) and deletion (rows, files, quotes, outputs, comparisons; orphan files swept) tested (i:meetings, i:meetings-intelligence, e:meetings); access audit: `meeting.viewed` (colleagues, once an hour), `meeting.type_changed`, next to created / linked / shared / deleted | No retention period, no consent record, no encryption beyond the storage's disk-level one | Founder decisions (DEP #12) | Waits for the founder | 24–25 |
| MEET-13 | Meeting Prep brief from client memory, history and questions | §4.7 | Functional and tested | builtin `meeting_prep`; e:agents (library), chat-ux (@Albert) | — | — | — | — |

## 12. Home and Daily Intelligence (HOME)

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| HOME-01 | Home: greeting, setup checklist, tiles, import card, password reminder | §11 Launch choices | Functional and tested | `src/app/(member)/page.tsx` (Mission 26: greeting + date, checklist, password reminder and import card kept; the four tiles became the Raccourcis card, same titles); e:step13 (checklist), e:home (new company) | — | — | Command Center shell done (Mission 26) | 26 |
| HOME-02 | Command Center and Daily Briefing from real sources | MP Home | Partially functional | `home/ui/sections.tsx` `BriefingLine` (one sentence counted from the lists: to do, late, waiting, to look at — no model), `integrations/server/briefing.ts` `appsBriefing` (today's events and latest e-mails from the person's own connected Google / Microsoft account through `runCapability`, capabilities with `uses: "home"`, 4 s cap; asked by `home/ui/apps-briefing.tsx` once the page is shown); i:home (the simulated mailbox), e:home (the honest "Pas encore disponible") | Real mail and calendar wait for the OAuth apps; the calendar path has no simulated provider (untested until a real account); no AI-written summary (decided: §A1.10) | Connected mail/calendar (INT-04, INT-06), DEPENDENCIES #6 | One real test per provider once registered (Mission 19) | 26 |
| HOME-03 | Today: smart to-do merging manual, projects, meetings, e-mails, PM tools, workflows, agents (with source; suggested vs confirmed) | MP Home | Partially functional | `home/server/daily.ts` `loadToday` + `home/ui/today-list.tsx`: a person's own to-dos (`personal_tasks`, add / tick / delete), meetings' actions (`myMeetingActions`, ticked with `setActionDoneAction`), tasks and deadlines from the memories they may read that concern them (`memoryTodosFor` + `concernsMe`), workflow approvals (`pendingApprovals`), confirmation cards (`myPendingPluginActions`); each with its source and link, ordered by urgency; i:home, e:home, u:home | Not merged: e-mails (needs a mailbox, #6), PM tools (Asana, Trello: "Bientôt"), agents (they create no task); a memory task is not ticked from the home (opens its memory); learned vs written tasks not told apart | OAuth apps (#6) for e-mails | A capability `uses: "home"` per PM tool when one is connected | 26 |
| HOME-04 | Attention Center | MP Home | Functional and tested | "À regarder": failed or limit-stopped workflows I own (`myWorkflowProblems`), expired or broken connections I own, documents that failed, credits at 80 % / 100 %, memory proposals and client access requests waiting for me, plugin requests (deciders), the administration's "À faire" by scope (`organizations/company-todos.ts`, shared with `/admin`); i:home, e:home | Approvals and confirmation cards are listed once, in "Aujourd'hui" (they are things to do) | — | — | 26 |
| HOME-05 | Continue Working | MP Home | Functional and tested | "Reprendre": recent conversations (the sidebar's `recentConversations`, shared), meetings, documents I added, artifacts from my recent conversations (group: only what I may see), recent clients (`recentClientsFirst`, shared with the sidebar); i:home, e:home | Documents are "added by me", not "opened by me" (no open history for customers) | — | — | 26 |
| HOME-06 | Smart Shortcuts and personalisation by role | MP Home | Functional and tested | "Raccourcis": ask, record a meeting, Conscience, clients ("Accès aux clients" for a Manager), Applis, invite ("members" scope), Administration (Owner/Admin); favourite apps (`favoriteApps`, the Applis page's rules); e:home | — | — | — | 26 |
| HOME-07 | Pre-computed snapshots, stale-while-revalidate, never dozens of LLM calls per open | MP Home | Functional and tested | No model call on open (no AI summary, docs/ARCHITECTURE.md §A1.10); five sections streamed in their own Suspense boundaries, every source bounded, read once per request (React cache); measured: docs/PERFORMANCE_BASELINE.md §7.12 | No snapshot table: nothing costly to pre-compute while no model is called | — | If an AI summary is wanted: background, per reader, Hide, credits, cached on the lists' newest change | 26 |

## 13. Clients and projects (CLI)

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| CLI-01 | Everyone creates open clients; restricted only by Owner, Admins, Managers | §11 Clients | Functional and tested | i:step12; e:step12 | — | — | — | — |
| CLI-02 | "Clients" in the sidebar (recent, search, add) | §11 Clients | Functional and tested | `clients/ui/clients-sidebar.tsx`; e:step12 | — | — | — | — |
| CLI-03 | Client space (En bref, key information, memory, my conversations, shared with me, new conversation) | §11 Clients | Functional and tested | `src/app/(member)/clients/[id]`; e:step12 | — | — | — | — |
| CLI-04 | Suggest linking a client named in a chat (or creating it) | §11 Clients | Functional and tested | `clients/detect.ts`; u:client-detect; e:step12 | — | — | — | — |
| CLI-05 | Archive first; permanent deletion by the Owner after retyping the name | §11 Clients | Functional and tested | `clients/server/purge-files.ts`; i:step12; e:step12 | — (Source Proof copies removed with the memory since 2026-11-29, CON-21) | — | — | — |
| CLI-06 | Projects as workspaces (conversations, files, tasks, meetings, artifacts) | MP Clients & projects; SCN-O | Not implemented | projects exist only as memory spaces | — | — | Project page reusing the client-space layout | TBD |
| CLI-07 | Link conversations, artifacts and workflows to a project | MP Clients & projects | Not implemented | conversations link to clients only | — | — | `project_id` on conversations with the same RLS as client links | TBD |
| CLI-08 | Manager role manages team members' client access, never content | §11 Roles | Functional and tested | i:step12 | — | — | — | — |

## 14. Company admin console (ADM)

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| ADM-01 | Employees: invite, deactivate, roles, expertise, team, Manager | §4.8; §11 Roles | Functional and tested | `/admin/members`; e:foundation, step12 | — | — | — | — |
| ADM-02 | Permissions: memory categories, client visibility, assignments | §4.8 | Functional and tested | `/admin/permissions`, `/admin/clients`; e:memory | — | — | — | — |
| ADM-03 | Models and AI feature switches (Auto, web search, images, dictation, automatic memory) | §4.8; §11 | Functional and tested | `/admin/models`, `providers/ui/ai-features.tsx`; e:step12 (switches) | — | — | — | — |
| ADM-04 | Agents and tools: roles, approvals, adaptation | §4.8 | Functional and tested | `/admin/agents`; e:agents, tools | Scope label "(bientôt)" (APP-07) | — | — | — |
| ADM-05 | Usage shown in credits only | §4.8; §11 Launch choices | Functional and tested | `/admin/usage`; i:step13; e:consoles | — | — | — | — |
| ADM-06 | Quotas per company and person (80 % / 100 %) | §4.8; §5 | Functional and tested | `/admin/quotas`; e:chat | Overshoot with simultaneous requests (MOD-19) | — | — | 09 |
| ADM-07 | Activity log (filters by type, person, period; 50 per page) | §4.8 | Partially functional | `/admin/activity`; e:consoles | No export | — | CSV export (metadata only) | 30 |
| ADM-08 | Overview "À faire" | ST Step 9 | Functional and tested | `/admin`; e:consoles | — | — | — | — |
| ADM-09 | Ten delegable Admin scopes, ready-made profiles as shortcuts | §11 Roles | Partially functional | `organizations/scopes.ts` (10 scopes) | No ready-made profiles; "agents" labelled "(bientôt)" | — | Profiles as preset scope sets | TBD |

## 15. Platform console and Studio (PLAT)

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| PLAT-01 | Companies: list, create, suspend, reactivate | §4.9 | Functional and tested | `/platform/companies`; e:consoles | Usage lists capped at 1,000 rows by the database API | — | Server-side pagination | 28 |
| PLAT-02 | Plans, seats, prices (nothing hardcoded) | §4.9; §5 | Functional and tested | `/platform/plans`; e:consoles | — | — | — | — |
| PLAT-03 | Credits per company, "Add credits" | §4.9 | Functional and tested | e:consoles | — | — | — | — |
| PLAT-04 | Usage, estimated AI cost and margin per company | §4.9 | Functional and tested | `/platform/usage`, `platform/margin.ts`; i:admin-consoles; e:consoles | Revenue uses today's seats; exchange rate typed by hand; prices are placeholders | — | — | 09 |
| PLAT-05 | Provider health, live test, render queue state | §4.9 | Functional and tested | `/platform/health`; e:consoles "provider health in test mode" | — | — | — | — |
| PLAT-06 | Platform audit log | §4.9 | Functional and tested | `/platform/audit`; e:consoles | No export | — | — | — |
| PLAT-07 | No access to customer content (database, server, tests) | §3; §4.9 | Functional and tested | i:isolation, admin-consoles; e:consoles, launch step 15 | Every new content table must join the test list | — | — | 06 |
| PLAT-08 | Our team: console access management; two-step sign-in required | ST Sign-in; §12 | Functional and tested | `/platform/team`; e:password, two-step | — | — | — | — |
| PLAT-09 | Versions v1.x shown; "Lancer" (database, then site) | §11 Our console | Blocked by external dependency | `/platform/releases`, `.github/workflows/release.yml`; i:console-releases; e:console-releases | Never run online | GitHub release tokens | — | 30 |
| PLAT-10 | Aperçu: post-launch check as a demo boss and employee | §11 Our console | Functional and tested | `.github/workflows/verify.yml`; ran locally (12/12); e:console-releases | Not run online | Launch | — | 30 |
| PLAT-11 | Debug: request → Claude Code branch → accept / refuse | §11 Our console | Blocked by external dependency | `/platform/debug`, `.github/workflows/claude-fix.yml` | Never run | GitHub token, Claude key or subscription token | — | 30 |
| PLAT-12 | Rollback from our console | ST Our console | Not implemented | Vercel Instant Rollback by hand | — | — | Console button calling Vercel's API | 30 |
| PLAT-13 | Opérations panel (clock, queue, imports, connections, p50/p95) | ST V1.1 lot 8 | Functional and tested | `platform/server/operations.ts`; i:operations; e:operations | — | — | — | — |
| PLAT-14 | Motion reference page | §14 | Functional but not tested | `/platform/motion`, `platform/ui/motion-preview.tsx` | No test | — | — | 27 |
| PLAT-15 | Studio: Overview, Tasks, Roadmap, Knowledge, links, ⌘K | §11 Studio | Functional and tested | `studio/*`; u:studio; i:studio; e:studio | Drag needs a mouse; no live updates between team members | — | — | — |
| PLAT-16 | Back-office: support (SAV) and growth tools for our team | §6; ST Founder requests (2026-11-01) | Not implemented | — | Second round, after V1 | — | — | TBD |

## 16. Onboarding and sign-in (ONB)

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| ONB-01 | Sign-up by our invitation only | §11 Launch choices | Functional and tested | `create_company` refusal; i:step13; e:step13 | Sign-in links create empty accounts (accepted, SEC finding 19) | — | — | — |
| ONB-02 | Short onboarding (name, company, avatar → first conversation) + checklist | §11; §4.10 | Functional and tested | `organizations/ui/onboarding-wizard.tsx`; e:step13, foundation | — | — | — | — |
| ONB-03 | Personal 3D avatar from a photo (standard prompt, photo never stored) | §11 Art direction | Blocked by external dependency | `avatars/*`; u:avatars; i:avatars; e:avatars | Never generated with the real image model | OpenAI image credit | Check the first real avatars by eye | 29 |
| ONB-04 | "Use my photo as it is" | ST Step 11 | Not implemented | marked "Bientôt" | — | — | — | TBD |
| ONB-05 | Knowledge import offered in onboarding, with a tutorial video slot | §12 | Partially functional | `knowledge-import/ui/tutorial-video.tsx` placeholder | No video yet | Video asset, `IMPORT_TUTORIAL_VIDEO_URL` | — | 15 |
| ONB-06 | Invited colleague's welcome screen, then the chat | §11 | Functional and tested | `/onboarding/welcome`; e:step13 | — | — | — | — |
| ONB-07 | Password sign-in, forgot password, change password | ST Sign-in with a password | Functional and tested | `identity/*`; u:password; e:password | Online, the reset link must open in the same browser (Supabase default e-mail) | SMTP | — | 30 |
| ONB-08 | Google sign-in | §8; BUILD Step 1 | Blocked by external dependency | implemented; hidden behind `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED` | Never tested | Google OAuth client | — | 30 |

## 17. Dictation (DIC)

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| DIC-01 | Microphone in the chat and long app fields; text lands in the box to be read; company switch; credits per minute | §11 Voice dictation | Functional and tested | `dictation/*`, `/api/dictation`; u:dictation; i:dictation-route; e:dictation, chat-ux, step12 | The voice reaches OpenAI unmasked (documented) | — | — | — |
| DIC-02 | Real transcription speed and accuracy (FR, EN, mixed, noise, real phone); founder's fixes confirmed | ST V1.1 lot 7 "Not measured"; ST 2026-11-17 and 2026-11-28 corrections | Blocked by external dependency | simulated model: first words 2.77 s, Stop → text 1.66 s | Founder's real use found the prompt echo and the forced language (fixed, to confirm) | OpenAI credit; founder's device | Founder retest; read `cendr:dictation:*` marks | 29 |
| DIC-03 | Cleanup (hesitations, repeats, self-corrections) and polish; "Voir l'original" | ST Dictation like Wispr Flow | Functional and tested | `dictation/cleanup.ts`; u:dictation; e:chat-ux | Polish tried for real on 9 dictations only (2026-11-10) | — | — | — |
| DIC-04 | Push-to-talk (Ctrl + Maj + Espace), Échap | ST Dictation like Wispr Flow | Functional and tested | e:chat-ux | Cendr's tab must be in front | — | — | — |
| DIC-05 | Live text while speaking; never stuck on "Transcription…" | ST V1.1 lot 7 corrections | Functional and tested | `dictation/segments.ts`; u:dictation, dictation-languages; e:dictation | Real Safari/iPhone not checked | — | — | 29 |
| DIC-06 | Live streaming transcription (Realtime API) | DIC.md | Not implemented | evaluated, not adopted | Needs WebSockets or temporary keys in browsers | — | Revisit with a WebSocket-capable host | TBD |
| DIC-07 | Dictation into other applications (desktop app) | ST Dictation and Applis | Not implemented | — | — | Desktop app | — | TBD |

## 18. Design, Motion, Light mode (DES)

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| DES-01 | Small design system (tokens, shared components) reused everywhere | §7; §14 | Functional but not tested | `src/app/appearance.css`, `src/components/ui` | No visual regression | — | — | 27 |
| DES-02 | Sombre surfaces by level (#09090B … #38383D), tokens only, text WCAG AA | §14 | Functional and tested | level tokens in `src/app/appearance.css`; u:contrast (Mission 27b: 934 pairs computed from the tokens as the browser cascades them — every text token on every level in Clair, Sombre and Système, filled buttons, notices, code, focus ring and switch at 3:1, Atmosphère's glass over its palettes' colours; the §14 levels asserted; 38 below AA before, 0 after: Clair status colours, the destructive button's label, Pêche's accent); docs/ACCESSIBILITY.md §2 | Field outlines (`--line`) below 3:1, a founder's decision (docs/ACCESSIBILITY.md §2.3); Atmosphère's moving light under cards and the menu cannot be measured | — | — | 27 |
| DES-03 | Light-mode hierarchy: light-grey page, whiter foreground surfaces, every nested level distinct | MP Design (to record in CLAUDE.md: it changes §14's Clair mirror) | Requires optimization | Clair: page `#FFFFFF`, cards `#FFFFFF`, popovers `#FFFFFF`, menu `#F7F7F8` | Levels 0, 2 and 3 identical: contradicts V2 | Founder approval of the §14 change | e.g. page #F4F4F5, menu #EDEDEF, cards #FFFFFF, popovers #FFFFFF with hairline + shadow; contrast test | 27 |
| DES-04 | Default theme follows the computer; Clair / Sombre / Atmosphère per device | §13 | Functional and tested | `src/lib/theme.ts`; e: runs with `E2E_THEME=light` | — | — | — | — |
| DES-05 | Atmosphère themes, Liquid Glass, Waylume backgrounds | §11; ST Liquid Glass | Functional but not tested | `src/components/ambient/*`, `src/components/ui/liquid-glass.tsx` | Not measured on real hardware; Waylume commercial licence unconfirmed | Founder (licence) | — | 27 |
| DES-06 | Motion system (tokens, presets, components, docs, console page) | §14 | Functional and tested | `src/lib/motion.ts`, `src/components/motion/*`, tokens and utilities in `src/app/appearance.css` / `globals.css` (loop tokens and `.motion-pulse` since Mission 27c), docs/MOTION.md, `/platform/motion`; e:motion (the right panel's entrance, reduced motion: there at once and in place, loops still, a tab's content without entrance) | CLS asserted by the perf specs (0), not in e2e; feel judged on captures and frame measures, not on real phones; Atmosphère's glass not re-measured in Mission 27c | — | — | 27 |
| DES-07 | Motion definition of done applied to every new feature | §14 rule 4 | Partially functional | applied list in docs/MOTION.md §12; whole-app audit with the installed motion skills, 22 findings fixed (docs/MOTION_AUDIT.md, Mission 27c, 2026-11-30) | Needs review in every mission; no lint rule against hand-written durations in components | — | Checklist in each mission's acceptance criteria; a lint rule for `duration-[0-9]`/`ease-in` classes | 27 |
| DES-08 | Providers' logos; nothing of ChatGPT's branding copied | §11; §13 | Functional and tested | `providers/ui/provider-logo.tsx`; e:step13 | — | — | — | — |
| DES-09 | French and English, browser default, per-user switch, no hardcoded strings | §2 | Functional and tested | `messages/*.json`; u:i18n; lint rule | — | — | — | — |
| DES-10 | Accessibility checked automatically (WCAG AA, keyboard, focus) | §14; MP Design | Functional and tested | e:accessibility (Mission 27b: axe-core's WCAG 2.2 A/AA rules on 35 page states — sign-in, onboarding, home, chat with blocks, right panel, menus and search open, clients, Conscience, workflows, apps, profile, administration, our console, Studio — in Sombre and Clair, computer and phone; serious and critical fail: 44 critical and 47 serious found, 0 left; keyboard journeys: tab order, visible focus, "Aller au contenu", Escape gives the focus back, no trap); `@axe-core/playwright` dev dependency (MPL-2.0); docs/ACCESSIBILITY.md | Screen readers, zoom 200 %, real devices by hand; best-practice advice left (heading order in answer blocks, a hidden h1 on two pages, menus outside landmarks) | — | — | 27 |
| DES-11 | Visual regression in light and dark | docs/TEST_STRATEGY.md gaps | Functional and tested | e:visual (Mission 27b: 15 `toHaveScreenshot` images — sign-in, home, chat, a conversation with blocks, the right panel, clients, a client space, profile, admin overview — Sombre/Clair, computer/phone; fresh company with fixed names, dates and the address masked, 1 % tolerance; Linux Chromium baselines); `e2e/zz-design-shots.spec.ts` captures on demand | Our console and Studio not photographed (data shared by every run); another OS or browser needs its own baselines | — | — | 27 |
| DES-12 | Phone width without sideways scrolling | §7 | Functional and tested | e:long-pages (11 pages) | — | — | — | — |
| DES-13 | Final branding (accent) | ST Known issues | Partially functional | monochrome accent (§11) | Branding not chosen | Founder | — | TBD |

## 19. Performance (PERF)

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| PERF-01 | Measured baseline on heavy pages | §12; MP Performance | Partially functional | e:perf (`PERF_BENCH=1`, local database, medians of 3) | Local only; formal baseline being written (Mission 04) | — | — | 04 |
| PERF-02 | INP, LCP, CLS, TBT, re-renders, memory, bundles, TTFT, streaming speed | MP Performance | Not implemented | "usable" time and main-thread blocking measured; CLS checked for motion | No web vitals, TTFT or streaming metrics | — | web-vitals in the perf spec; TTFT from usage latency | 28 |
| PERF-03 | Performance regression gate in the Definition of Done | MP Performance | Not implemented | — | — | — | Budgets file + spec before each release | 28 |
| PERF-04 | Long conversations, console lists, real-time diffs optimised | ST V1.1 lot 8 | Functional and tested | e:long-pages, perf; 600 messages usable in 0.65 s | — | — | — | — |
| PERF-05 | Typing stays smooth in long conversations | ST Audit 2026-11-11; Quick fixes 2026-11-07 | Functional but not tested | memoised timeline, CSS-sized input; measured once by profile | No automated check | — | Add to the perf spec | 28 |
| PERF-06 | Chat page JavaScript size (1.6 MB decoded) | ST V1.1 lot 8; RAP H | Requires optimization | — | Not reduced | — | Bundle analysis; lazy-load React Flow, charts, exports, editor | 28 |
| PERF-07 | Online and real-visitor measurements | ST lot 8; ST Speed audit ("not measured online") | Not implemented | — | Only local measurements | Production | Content-free web-vitals beacon | 28 |
| PERF-08 | "120 fps feel": animations within the frame budget on real devices | MP Performance; §14 | Functional but not tested | 0 dropped frames measured on menus (software rendering) | No real device | Real device | — | 28 |

## 20. Security and compliance (SEC)

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| SEC-01 | Row Level Security on every table; a test fails otherwise | §8 | Functional and tested | i:isolation | — | — | — | — |
| SEC-02 | Server-side authorisation on every route and action | §8 | Functional and tested | `src/lib/auth/guards.ts`; u:server-actions | — | — | — | — |
| SEC-03 | Isolation tests: companies, clients, group intersection, platform admin | §8; §10 step 14 | Functional and tested | i:isolation, memory, collaboration, security-review; e:launch step 14 | — | — | — | — |
| SEC-04 | Two-step sign-in (TOTP): required for our team, offered to all, enforced in the database | §12 | Functional and tested | migration `20261113000001_mfa.sql`; i:mfa; u:totp; e:two-step | Lost-factor recovery by hand | — | — | — |
| SEC-05 | E-mail confirmation; invitations need a confirmed address | SEC finding 1 | Functional and tested | i:security-review | — | — | — | — |
| SEC-06 | Session cookies hardened (HttpOnly not set by Supabase's defaults) | CMP §6 | Requires optimization | Supabase defaults | Readable by scripts | — | Review in the external audit | 06 |
| SEC-07 | Per-user rate limits on API routes | SEC risks 3, 23 | Not implemented | monthly quotas; webhooks 60/hour | — | — | Token bucket (Postgres or edge) | 06 |
| SEC-08 | Nonce-based CSP (no `'unsafe-inline'`) | SEC risk 22; finding 21 | Requires optimization | `next.config.ts` CSP with `'unsafe-inline'` | — | — | Next.js nonce middleware | 06 |
| SEC-09 | Protected deploy workflow (GitHub environment, reviewer, pinned actions) | SEC risk 24 | Not implemented | — | Anyone with write access can change the production database | Founder's GitHub settings | — | 06 |
| SEC-10 | Secret scanning | CMP §15.3 | Blocked by external dependency | — | — | Paid plan or a free scanner chosen | gitleaks in CI | 06 |
| SEC-11 | Dependency audit in CI | CMP §13 | Functional and tested | `.github/workflows/ci.yml` (`pnpm audit --prod --audit-level high`) | 2 moderate, not exploitable | — | — | — |
| SEC-12 | Isolated file parsing / antivirus | SEC risk 6; CMP R12 | Not implemented | size and magic-byte checks | Parsers run in the app's functions | — | Parse in the worker | 06 |
| SEC-13 | SSRF: provider and integration hosts fixed | SEC §1 Secrets | Functional but not tested | hard-coded base URLs | No SSRF test; the future HTTP node (WF-11) needs a guard | — | Allow-list test | 06 |
| SEC-14 | Webhook and OAuth security (hashed secret, idempotency key, state replay/theft refused, PKCE) | §12 | Functional and tested | i:integrations, workflows; e:operations | — | — | — | — |
| SEC-15 | Prompt-injection defences (images not loaded, no restored values in links, passages labelled as data) | SEC findings 4, 17; CON.md §6 | Functional and tested | u:security-review; i:consciousness (planted instruction); *2026-11-29:* connector content delimited as data in the chat, i:chat-plugins (planted instruction in an e-mail) | — | — | — | 18 |
| SEC-16 | Sandbox for AI-written code (opaque-origin preview; renderer as an unprivileged user) | §4.7; SEC §1 | Functional and tested | `render/*`, `worker/`; u:render | Chromium without its own sandbox; worker holds the service key (SEC-24) | — | — | — |
| SEC-17 | Audit log and logs carry metadata only | §4.8; §8 | Functional and tested | `audit/*`, `src/lib/log.ts`; u:log | — | — | — | — |
| SEC-18 | Retention durations and purge jobs | CMP §11 | Blocked by external dependency | the rules already decided run on the clock in bounded batches (import proposals 30 days, OAuth states 10 minutes; `lifecycle/server/maintenance.ts`, 2026-11-29) | Durations to decide with legal advice (audit log, usage events, workflow runs, screenshots) | Founder + lawyer | Add each decided duration as one more sweep | 07 |
| SEC-19 | Account export and deletion (GDPR Art. 15–22), avatar files removed | CMP §15.5; ST Step 11; RM #7 | Functional and tested (2026-11-29) | "Exporter mes données" and the company's export (Owner only): built in the background with the person's own session (RLS decides), JSON + Markdown/CSV + a README in French and English, private bucket readable by the requester only, 24 h, 60-second links, 5 per hour (`lifecycle/server/exports.ts`, `/api/exports`, `/api/exports/[id]/download`); "Supprimer mon compte": e-mail retyped, fresh second-step code, the only Owner refused, personal data and files (avatar included) removed, shared content kept as "Ancien membre", group conversations handed over (`erase_my_account`, `lifecycle/server/erasure.ts`); "Supprimer l'entreprise": name retyped, grace period set by our team (30 days), reversible, AI and plugins stopped meanwhile, then deleted by our clock with its Storage files and the accounts that belonged to it only (`company_purge_step`); our console sees the state and the date only; i:data-rights; u:data-export-format; e:data-rights | No ownership transfer (the only Owner deletes the company to leave); a deactivated person cannot reach "Supprimer mon compte"; meeting audio not in exports; nothing claims GDPR compliance | Founder decisions (DEPENDENCIES #14) | Confirm the defaults | 07 |
| SEC-20 | Backups and a recorded restore test | CMP §10; DEP Partie 6 | Blocked by external dependency | free plan: no backups | — | Supabase Pro | Record a restore test | 30 |
| SEC-21 | Compliance readiness (ISO 27001, SOC 2, GDPR) prepared, never claimed | §12 | Partially functional | docs/COMPLIANCE.md (inventory, risks, controls, mappings) | Organisational steps; SOC 2 observation window not started | Founder, lawyer | — | 30 |
| SEC-22 | DPAs, records of processing, DPIA, transfer mechanisms, policies, terms and privacy policy | CMP §15.6–8; RM #5 | Blocked by external dependency | — | — | Lawyer | — | 30 |
| SEC-23 | External penetration test | CMP §15.10; SEC §6 | Blocked by external dependency | — | — | Pentest provider | — | 30 |
| SEC-24 | Render worker: scoped role instead of the service key; isolation per render | SEC risks 19–20 | Requires architectural improvement | separate user, blocking policy | — | Hosting | — | 30 |
| SEC-25 | `HIDE_ENCRYPTION_KEY` management (rotation, loss) | SEC risk 13 | Requires optimization | key outside the database | Losing it breaks old placeholders | — | Key versions in `hide_mappings` | 06 |
| SEC-26 | Founder accounts with two-step sign-in; repository private | CMP §15.9; DB #10 | Blocked by external dependency | — | Repository reported public (DB #10, not re-checked here) | Founder | — | 06 |
| SEC-27 | A member of our team who also belongs to a company sees its content as a member | ST Known issues | Requires architectural improvement | warning on the Équipe page | Relies on separate accounts | — | Refuse company membership for platform admins | 06 |

## 21. Observability (OBS)

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| OBS-01 | Structured logs without content | §8; ST V1.1 lot 8 | Functional and tested | `src/lib/log.ts`; u:log | — | — | — | — |
| OBS-02 | `/api/health` and an uptime alert every 10 minutes | ST V1.1 lot 8 | Blocked by external dependency | `.github/workflows/uptime.yml`; e:operations | Needs the `APP_URL` variable and the default branch | Founder's GitHub settings | — | 30 |
| OBS-03 | Correlation ids across request, model call, job and audit | MP Observability | Not implemented | `logEvent` has no request id | — | — | Request id from the proxy, passed to logs, usage rows and jobs | 28 |
| OBS-04 | Error-tracking service (EU region) | OBS.md "Not in place" | Blocked by external dependency | — | — | Sentry EU or equivalent (paid) | — | 28 |
| OBS-05 | Log retention, log drain, paging | OBS.md "Not in place" | Blocked by external dependency | Vercel logs; GitHub e-mails | — | Paid log drain | — | 28 |
| OBS-06 | `Server-Timing` and timing marks | ST V1.1 lot 7 | Functional and tested | `dictation/timing.ts`; i:dictation-route | Dictation only | — | Extend to the chat route (TTFT, stages) | 28 |

## 22. Deployment and operations (OPS)

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| OPS-01 | V1.1 in production (today: preview branch only; production serves pre-V1.1 code) | ST V1.1; RAP J; docs/HANDOFF.md | Blocked by external dependency | DEP Partie 6 | — | Backup decision, settings, merge, "Lancer" | — | 30 |
| OPS-02 | Production database update for the migrations after 2026-11-20 (`integration_provider_apps`) | DB #4 | Blocked by external dependency | migration ready, additive | — | Founder's "yes" | — | 30 |
| OPS-03 | Settings: `CRON_SECRET`, `APP_URL`, `NEXT_PUBLIC_APP_URL`, `INTEGRATIONS_ENCRYPTION_KEY` | DEP Partie 6 | Blocked by external dependency | `.env.example`; u:env-example | — | Founder in Vercel / GitHub | — | 30 |
| OPS-04 | Paid hosting for commercial use (Vercel Pro or another EU host, Supabase Pro) | RM #3; OQ15 | Blocked by external dependency | free plans today | Vercel Hobby is non-commercial | Founder (paid) | — | 30 |
| OPS-05 | Own e-mail sender and domain | RM Partial; ST Known issues | Blocked by external dependency | Supabase default mailer (2 per hour, team members only) | Invitations to others, resets, support e-mails | SMTP provider | — | 30 |
| OPS-06 | Migrations additive and checked | DEP Partie 6 | Functional and tested | u:migrations-safety (17 checks) | — | — | — | — |
| OPS-07 | Every setting documented; no secret in the repository | §9 rule 3 | Functional and tested | u:env-example | — | — | — | — |
| OPS-08 | Rollback (site: Vercel Instant Rollback; database: backup) | DEP Partie 6 | Partially functional | documented | Database rollback needs backups (SEC-20) | Supabase Pro | — | 30 |
| OPS-09 | Branch hygiene (`main` stale since Step 1; production on `claude/amazing-davinci-5th459`; work on the preview branch) | docs/HANDOFF.md; DEP | Requires optimization | — | GitHub's scheduled workflows run from the default branch only | Founder decision | Make the production branch the default; refresh `main` | 30 |
| OPS-10 | Real time enabled on the hosted project | ST Known issues (Step 5) | Functional but not tested | the migration adds the publication and policies | Never checked online | — | Add to the Aperçu checks | 30 |

## 23. Development process (DEV)

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| DEV-01 | End-of-step routine (type check, lint, tests, build) + STATUS + French report | §9 rule 5 | Functional and tested | `.github/workflows/ci.yml`; unit 441/441 re-run on 2026-11-28 | — | — | — | 05 |
| DEV-02 | Integration tests in CI | docs/TEST_STRATEGY.md | Functional but not tested | `ci.yml` job `database` (uncommitted change of 2026-11-28) | Not yet run on GitHub | — | — | 05 |
| DEV-03 | End-to-end tests in CI (nightly or on demand) | docs/TEST_STRATEGY.md gaps | Not implemented | local only (~11 minutes) | — | — | — | 29 |
| DEV-04 | Handoff, test strategy, dependency and blocker registers | MP Development system | Partially functional | docs/HANDOFF.md, TEST_STRATEGY.md, DEPENDENCIES_AND_BLOCKERS.md (new, uncommitted) | No register of library licences (only skills in SKILLS.md) | — | Licence list generated from the lockfile | 05 |
| DEV-05 | Mission plan with acceptance, performance and rollback criteria | MP Development system; docs/HANDOFF.md | Not implemented | docs/MASTER_PLAN.md referenced, not written | — | — | — | 05 |
| DEV-06 | Documentation accurate and consistent | §9 rule 4 | Requires optimization | see "Where the docs said done…" | STATUS header and rows contradict; ROADMAP and DESIGN §0 stale | — | Rebuild ROADMAP from this matrix; fix the STATUS rows | 02 |
| DEV-07 | Real-model runs at the end (`pnpm test:smoke`, `E2E_REAL_AI=1`) | ST Founder decisions (Step 7) | Blocked by external dependency | `tests/smoke/providers.test.ts`, e:consciousness-real | — | Provider credit and keys | — | 29 |
| DEV-08 | Agent skills installed only after a licence check | ST; docs/SKILLS.md | Functional but not tested | `skills-lock.json`, docs/SKILLS.md | Process, no automated check | — | — | — |

## 24. End-to-end scenarios (SCN)

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| SCN-00 | Launch scenario of CLAUDE.md §10 (15 steps) | §10 | Functional and tested | e:launch (14 tests, five browsers, real MP4 with the local worker) | Simulated AI; video needs the local worker | Real providers, hosted worker | — | 29 |
| SCN-A | Multi-LLM document continuity | MP Scenario A | Partially functional | model switch + attachments + artifacts (e:chat, chat-ux, launch step 6); i:chat scenario A (ChatGPT's document and a posted quiz result in Gemini's and Claude's context, simulated provider, 14.2) | Real providers never; no artifact store | MOD-02–04 | — | 29 |
| SCN-B | Consciousness: a decision recalled, nothing leaked | MP Scenario B | Functional and tested | i:consciousness, consciousness-eval, consciousness-2 (2026-11-29: a decision, a task and a deadline learned and recalled for a colleague on the client, never for others; a contradiction waits for the person; a chat turn saves why its source was used); e:consciousness | Simulated index and model | Real embeddings | — | 15 |
| SCN-C | QCM generated from a PDF | MP Scenario C | Functional and tested | CHAT_PARITY 15.2: the PDF through the attachments, the QCM as a ```` ```quiz ```` block, the answers and score posted as the person's message; e:study-blocks (keyboard only, reload, another model reads the score); i:chat scenario C | Simulated provider only (real models were told the format but never run on it) | Provider credit | Real-model format check | 15 |
| SCN-D | Document editing with undo and export | MP Scenario D | Functional and tested | artifact versions and exports (e:chat-ux); CHAT_PARITY 16.3: e:artifact-edit "scenario D" (edit by hand, ask the AI, undo, redo, restore, compare, Word and PDF of the latest, reload), with the simulated provider | Real models never run on it (provider credit) | Provider credit | Real-model run | 18 |
| SCN-E | A beginner builds a workflow from one sentence | MP Scenario E | Functional and tested | guided mode (WF-10): e:workflows-chat (a sentence → the graph → the missing connection with the way to Plugins; another sentence → Tester → Activer with the warning; nothing on before), i:workflow-chat | Simulated AI only; a missing connection can only be added with a real OAuth app | Provider credit, OAuth apps (DEP #6) | — | 22 |
| SCN-F | Meeting import, then reuse | MP Scenario F | Partially functional | steps A and B with the simulated provider: record or import → transcript with speakers → report by kind → actions → follow-up, brief, comparison → link → questions in the chat with Source Proof → delete (e:meetings, i:meetings, i:meetings-intelligence) | Saving to memory from a meeting: founder decision (DEP #12); real transcription needs credit | Speech-to-text | — | 25 |
| SCN-G | Daily dashboard from connected mail, calendar, PM tool | MP Scenario G | Blocked by external dependency | The home's daily view works from Cendr's own sources (HOME-02–07); its mail and calendar part is built (`appsBriefing`) and tested with the simulated mailbox (i:home) | Real Google / Microsoft accounts; no PM tool plugin | HOME-02, INT-04/06, OAuth apps (#6) | One real run per provider once registered | 26 |
| SCN-H | An agent drafts an e-mail, a person approves, it is sent | MP Scenario H | Functional and tested | Mission 23: an app at "Exécuter avec validation" (the e-mail reply's default, a team tool that writes) prepares the e-mail through the person's connected mailbox; it becomes a card (conversation and "Aujourd'hui"), sent only when they confirm, once; at "Brouillon" the same request is refused; i:agent-engine; e:agent-engine "scenario H" (simulated mailbox) | Simulated provider only: a real send needs the OAuth apps; no e-mail notice of a waiting card (no sender, DEP #8) | OAuth apps (#6) | One real run per provider once registered | 23 |
| SCN-I | Failure recovery | MP Scenario I | Partially functional | answers survive reloads; interrupted workflow actions never repeated; learning retried; provider errors explained | No cross-feature failure scenario | — | Chaos-style e2e (provider down, network cut, worker restart) | 29 |
| SCN-J | Privacy deletion propagates everywhere | MP Scenario J | Functional and tested (2026-11-29) | a deleted entry or document can no longer be found, given to a model or shown (i:data-lifecycle); since 2026-11-29 also its "why" under past answers, its duplicate/contradiction flags and its earlier versions (i:consciousness-2); since Mission 07 part 2 a deleted **account** (its private conversations, notes, unshared meetings, recordings, files) and a deleted **company** (every row and stored file) can no longer be found by search, given as a source or put in an AI context (i:data-rights; e:data-rights) | Delivered answer text and handover files stay by design; shared content of a deleted person stays as the company's ("Ancien membre") | — | — | 07 |
| SCN-K | A confidential conversation never feeds collective memory | MP Scenario K | Functional and tested | "Privé" switch, per-message exclusion, personal facts kept private, company memory human-approved; i:consciousness, step12 | Not one automated story yet | — | Assemble as one e2e | 29 |
| SCN-L | Cost protection on an agent loop | MP Scenario L | Functional and tested | Mission 23: a run is bounded by 6 app calls (one more is refused, the report says "Arrêtée à 6 actions") and by its credit budget: the engine stops the loop before the step that would go past it (AI SDK `stopWhen`, `ChatTools.stopAfter`), what ran is charged and kept, the answer says why; u:engine "tool loop stops before the step"; i:agent-engine "limits of a run"; e:agent-engine "scenario L" | Measured with the simulated provider and the catalogue's prices; real token counts per step come from the providers (untested without keys) | Provider credit | — | 23 |
| SCN-M | Fluidity under load | MP Scenario M | Partially functional | e:perf (895 companies, 600 messages) | No concurrent-user load test | — | Load test with k6 or Playwright workers | 28 |
| SCN-N | Connect once, use everywhere | MP Scenario N | Partially functional | workflows, memory import and the chat use connections (simulated provider tested end to end) | Agents/home do not; nothing real connected | OAuth apps | INT-17 | 19 |
| SCN-O | Meeting → CRM → e-mail → dashboard → proposal → artifact | MP Scenario O | Not implemented | Proposal Writer and artifacts exist | Meeting, CRM and dashboard missing | OAuth apps, CRM | — | 29 |

## 25. Pending founder confirmations (DEC)

Defaults applied in earlier steps and still waiting for the founder's confirmation (STATUS "Open questions" and
"Ad-hoc decisions … to confirm"). Decisions already covered by a row above are not repeated: embeddings (CON-31),
knowledge export (CON-32), Auto profitability (MOD-12), Application Review (APP-08), GSAP and render hosting
(VID-01–02), Waylume (DES-05), retention (SEC-18), apps audit (APP-13).

| ID | Requirement | Source | Status | Evidence | Gaps / problems | Dependencies | Proposed solution | Mission |
|---|---|---|---|---|---|---|---|---|
| DEC-01 | Permission categories and their defaults (everyone reads company memory; Owner/Admins write) | OQ1 | Blocked by external dependency | applied in Step 3 | To confirm | Founder | — | TBD |
| DEC-02 | Client transfer moves the sender's conversations about that client | OQ3 | Blocked by external dependency | applied in Step 5 | To confirm | Founder | — | TBD |
| DEC-03 | Amounts not masked by default | OQ4 | Blocked by external dependency | applied in Step 4 | To confirm | Founder | — | TBD |
| DEC-04 | Every participant who can see a message sees its real values | OQ6 | Blocked by external dependency | applied in Step 5 | To confirm | Founder | — | TBD |
| DEC-05 | Ad-hoc defaults of Steps 1–8 (e.g. Owner sees every client; video rates 10 and 4 credits per second; Confronter one model per provider; images sent as images) | ST "Ad-hoc decisions … to confirm" | Blocked by external dependency | applied | Some superseded by §11 (members now create clients) | Founder | Review list once, archive what §11 replaced | TBD |
| DEC-06 | Support-access e-mail goes to the conversation's owner; dictation 2 credits/minute; automatic memory cost | ST Open questions Step 12 (a), (b) | Blocked by external dependency | defaults applied | To confirm | Founder | — | TBD |
| DEC-07 | Credit value, plans and pricing (V1.2, out of V1.1 scope) | OQ11; §11 Still to discuss; §12 Out of scope | Blocked by external dependency | configurable by our team; nothing hardcoded | Handled by the founder separately | Founder | — | TBD |
