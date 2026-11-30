# Chat parity — what the assistants do in their own chat, and how Cendr does it natively

Written 2026-11-29 for Missions 14–17 (docs/MASTER_PLAN.md, "14–17 scope reminder"). Documents only: no code was
changed for this file. **Requirements and their real state stay in docs/FEATURE_MATRIX.md** (CHAT rows); this file adds
the comparison with the reference products, the native design for each capability and the build order. When a step
lands, update its row here and the matching CHAT row there.

**How this was checked.** Code read at the current tree: `src/modules/artifacts/*`, `conversations/*` (Markdown
renderer, chart spec, ready-to-send blocks, chat service stages, context builder, system prompt), `providers/*`
(`call-model.ts`, adapters, registry, catalogue), `images/*`, `render/*` (sandboxed Motion Design preview),
`exports/*`, `workflows/nodes.ts`, `src/lib/csp.ts`, `src/proxy.ts`, `next.config.ts`. Engines that already exist:
docs/ARCHITECTURE.md §A3 (every row below extends one of them). Budgets: docs/PERFORMANCE_BASELINE.md §5 and §7.
Reference products: web searches made on 2026-11-29; each capability cites its source (list at the end). Some vendor
help pages could not be opened from this session (help.openai.com, support.google.com and gemini.google are not on its
network allowlist): for those, the capability comes from the search results quoting the page, and the URL is given so
it can be checked. Plans, regions and age limits change what each product offers; this is not a claim about any
particular account. Reference products are named only to describe a capability: nothing of their names, logos or
interface is reused (CLAUDE.md §13).

**Legend.**
- *State in Cendr*: **Done** (works, with the file that proves it; "blocked" = the code exists, a key or credit is
  missing) · **Partial** · **Missing**.
- *Priority*: **P0** = the core of the founder's request, or needed by the acceptance scenarios A, C, D or by other
  rows: build first · **P1** = high daily value for an SME team: build in 14–17 · **P2** = valuable: in 14–17 if time
  allows · **P3** = later, kept in the plan.
- *Cost*: "no server cost" = runs in the person's browser; "server CPU" = runs in our own functions, nothing to buy;
  "paid" = a paid outside service. Every new library: licence and version checked at install (MIT / Apache-2.0 / BSD /
  ISC, pinned, at least two weeks old) and registered in docs/DEPENDENCIES_AND_BLOCKERS.md. Sizes are estimates, to be
  measured at the step.

## Summary

48 capabilities compared: **30 Done** (3 of them blocked by keys or credit), **5 Partial**, **13 Missing** (after steps 14.1, 14.2, 16.1, 15.1, 15.2, 16.2, 16.3, 16.4, 14.3, 15.3, 17.1, 17.2, 17.3 and 17.4, 2026-11-29/30; 11 / 13 / 24 when written).
Already at parity: answers in Markdown with tables and code, documents in the right panel with versions and
downloads, ready-to-send cards, image analysis, file text analysis, dictation, downloads in PDF / Word / Excel / CSV,
creating a reusable tool from a conversation, custom assistants and project spaces; image creation and web search are
built and wait for keys, deep research too (17.4); answers are read aloud with the device's own voices (17.1);
scheduled tasks and a workflow from the conversation (17.2, 17.3). When written, the largest gaps were live HTML in
the panel, diagrams, interactive components, targeted and undoable artifact editing, deep research, code execution,
reading aloud and voice, and scheduled tasks from the chat; what remains of them: code execution, voice conversation
and natural voices.

## 1. The matrix

Sources are numbered `[O…]` OpenAI (ChatGPT), `[A…]` Anthropic (Claude), `[G…]` Google (Gemini), `[P…]` Perplexity,
`[L…]` Langdock — full URLs in §4. "M" is the mission. Paths are relative to `src/modules/` unless they start with
`src/`, `docs/`, `tests/` or `e2e/`.

### A. Chat foundations (Mission 14)

| # | Capability | Reference (source) | State in Cendr (proof) | How Cendr does it natively, provider-independent | P | M | Dependency / blocker |
|---|---|---|---|---|---|---|---|
| CP-01 | Answer blocks drawn by kind (chart, card, diagram, quiz…), heavy ones loaded on demand, with a text fallback | Writing and code blocks [O2]; visuals inside answers [A2] | **Done** (14.1, 2026-11-29): one registry `conversations/blocks/registry.ts` (fence language → hand-written validator, rule while the block is written, export form) read by `conversations/ui/markdown.tsx` (views in `conversations/ui/blocks/answer-block.tsx`; closing fence marked by `ui/blocks/closed-fences.ts`) and `exports/blocks.ts`; lazy views through `ui/blocks/lazy-block.tsx` (the code meanwhile and on failure); `tests/unit/blocks.test.ts` | One registry: block language → hand-written validator (like `conversations/chart-spec.ts`, so zod stays out of the first load), lazy component, text fallback, export fallback; used by `markdown.tsx` and `exports/blocks.ts`. No library · no server cost | P0 | 14 | — |
| CP-02 | Switching model keeps what was created (artifacts, results, files) | Cendr's own promise (CLAUDE.md §4.1 "Continue with Claude"; MASTER_PLAN scenario A) | **Done** (14.2, 2026-11-29): typed parts `MessagePart` (`conversations/types.ts`) derived by `partsOf` (`conversations/parts.ts`) with the artifact parser's own fence scanner (`conversations/blocks/fences.ts`, now used by `artifacts/parse.ts`); block results (`conversations/blocks/result.ts`) posted through the chat's post turn (`result` field) and read by `context.ts` as one compact text; `tests/integration/chat.test.ts` scenario A (ChatGPT → Gemini → Claude). The blocks that post results come with 15.2 | Typed message parts (text, artifact, block and its result, web sources, attachments) derived by one pure function from the stored text, read by `context.ts`, `artifacts/parse.ts` and the exports; results (a quiz score, a computation) reach the next model, whoever it is, as compact text. No new table · no server cost | P0 | 14 | — |
| CP-03 | Chat page split into parts (composer, timeline, header, workspace) | — (maintainability: ARCHITECTURE R10) | **Done** (14.3, 2026-11-29): the page `conversations/ui/chat-view.tsx` and four memoised parts, `chat-header.tsx`, `chat-timeline.tsx`, `chat-composer.tsx`, `chat-workspace.tsx` (ARCHITECTURE §A1.9); typing draws the composer only | Split without changing behaviour, under the existing e2e suite, before adding the panel, voice and research controls | P1 | 14 | — |
| CP-04 | Very long conversations: load older messages; live text after a reload | — | **Partial**: the page shows the newest 1,000 messages (Mission 07); CHAT-12 (the answer appears when done) | "Load older" by key; replay of a streaming answer from stored progress | P3 | 14 | coordinate with Mission 28 pass 2 (the page sending ~100 messages) |

### B. Rendering inside answers (Mission 15)

| # | Capability | Reference (source) | State in Cendr (proof) | How Cendr does it natively, provider-independent | P | M | Dependency / blocker |
|---|---|---|---|---|---|---|---|
| CP-05 | Markdown, tables, code blocks with copy | Code blocks [O2]; all products | **Done**: `conversations/ui/markdown.tsx` (raw HTML never rendered; images in answers never loaded) | — | — | — | — |
| CP-06 | Syntax highlighting in code | Code blocks [O2] | **Done** (15.1, 2026-11-29): `CodeBlock` (`conversations/ui/blocks/code-block.tsx`) highlights a closed block that names its language, after the answer's end, in idle time, with highlight.js 11.12.0 (core + 25 languages, `ui/blocks/highlight.ts`, colours `--code-*` in `appearance.css`, `highlight.css`) loaded on demand (37 KB gzip); u:answer-render; e:answer-blocks | highlight.js core + ~15 common languages (BSD-3-Clause), loaded on demand, applied once the block is closed · no server cost | P1 | 15 | — |
| CP-07 | Math formulas | LaTeX rendering [A8]; `\( \)` and `\[ \]` delimiters [O12] | **Done** (15.1, 2026-11-29): `conversations/blocks/math.ts` (formulas outside code; `\(…\)`, `\[…\]` and lone `$$` lines normalised; a single `$` never maths), `ui/blocks/math-view.tsx` (remark-math 6.0.0 + KaTeX 0.18.11, `trust: false`, MathML; loaded when an answer holds `$$`, `\(` or `\[`; ```` ```math ```` too), exports as LaTeX in code; u:answer-render; e:answer-blocks. rehype-katex not used: KaTeX is called per formula and memoised by its text | remark-math + rehype-katex + KaTeX (all MIT), loaded only for an answer holding `$$`, `\(` or `\[`; single `$` off so amounts ("15 $") never turn into math; MathML output for screen readers · no server cost | P1 | 15 | — |
| CP-08 | Charts in answers | Interactive bar, line, pie, scatter charts [O3]; charts inside answers [A2]; charts from data [L2] | **Partial**: line and bar, ≤ 3 series, with a data table (`conversations/chart-spec.ts`, `conversations/ui/chart.tsx`, CHAT-20) | Same SVG renderer extended: area, stacked bar, scatter, donut ≤ 5 parts; check the chart against the answer's table (CHAT-20 gap); colours from `--chart-*` tokens. No library · no server cost | P2 | 15 | — |
| CP-09 | Diagrams and schemas: flowcharts, sequence diagrams, mind maps, org charts, Gantt, timelines | "Diagrams and flowcharts" [A1]; diagrams inside answers [A2] | **Done** (15.1, 2026-11-29): registry entry `mermaid` (`conversations/blocks/diagram.ts`: known diagram types, ≤ 20,000 characters, directives and front-matter settings removed), view `ui/blocks/diagram-view.tsx` + `ui/blocks/mermaid.ts` (Mermaid 11.17.2, strict, colours from the theme's tokens, drawn again on a theme change, SVG kept per text and colours, name for screen readers, "Voir le code", "Agrandir", SVG download); a diagram Mermaid refuses stays code; u:answer-render; e:answer-blocks, csp. Not done: PNG download, "Ouvrir à droite" | ` ```mermaid ` blocks drawn by Mermaid (MIT; it bundles DOMPurify, Apache-2.0 / MPL-2.0 dual — used under Apache-2.0), loaded on demand, `securityLevel: "strict"`; an org chart is a top-down flowchart; large diagrams open in the right panel; SVG / PNG download made in the browser · no server cost | P0 | 15 | — |
| CP-10 | A custom interactive visual made for one question | Interactive visuals in the chat [A2]; dynamic view [G9] | **Missing** | Small ` ```html ` blocks shown inline in the same sandboxed frame as CP-20 (height through the frame's message bridge); native components (CP-11 to CP-16) preferred whenever one fits · no server cost | P2 | 15 | after CP-20 |

### C. Interactive components (Mission 15)

| # | Capability | Reference (source) | State in Cendr (proof) | How Cendr does it natively, provider-independent | P | M | Dependency / blocker |
|---|---|---|---|---|---|---|---|
| CP-11 | Quiz / QCM with answers recorded and a score | Study mode quizzes [O9]; quizzes [G7], "quiz" from a Canvas document [G1] | **Done** (15.2, 2026-11-29; scenario C): registry entry `quiz` (`conversations/blocks/study.ts`: hand-written validator, ≤ 20 questions, 2–6 choices, one or several right answers, bounded texts), view `ui/blocks/quiz-view.tsx` (native radios and checkboxes, "Valider", verdicts and explanations, `aria-live` score), result posted through the chat's post turn with a `state` that shows the same answers again after a reload (`blocks/result.ts`, `ui/blocks/block-results.tsx`); u:study-blocks; i:chat scenario C; e:study-blocks, csp | ` ```quiz ` JSON checked by a hand-written validator; lazy component; the answers and the score are posted as a "post" turn (the existing `TurnKind` of `conversations/server/chat-service.ts`, as artifact edits are), with a compact result the next model reads (CP-02). No new table (RLS of `messages`) · no server cost | P0 | 15 | — |
| CP-12 | Flashcards | Flashcards [O9b]; flashcards [G7b] | **Done** (15.2, 2026-11-29): registry entry `flashcards` (≤ 40 cards), view `ui/blocks/flashcards-view.tsx` (a card that turns over: `.motion-flip`, faces swapped at once with reduced motion; "Je savais" / "À revoir"; the summary announced and posted; the cards to review again); e:study-blocks | ` ```flashcards `, same registry; the card turns with the motion tokens (transform and opacity; reduced motion → crossfade); "known / to review" posted as a result | P1 | 15 | — |
| CP-13 | Forms in the chat (collect information, then the AI continues) | "Small interactive tools" [A1]; dynamic view [G9] | **Done** (15.3, 2026-11-30): registry entry `form` (`conversations/blocks/form.ts`: the app forms' kinds text, textarea, select plus number and date, ≤ 12 fields), view `ui/blocks/form-view.tsx` (the design system's `Field`, `Input`, `Textarea`, `Select` as in the app run form; problems under each field, `aria-invalid` / `aria-describedby`, the focus on the first one, counted in a live line; values checked by `blocks/form-answers.ts`); posted as the person's message — a block result (`of: form`) the AI answers, alone or, in a group, when the line mentions it ("@IA" ticked and shown) — masked by Hide; u:interactive-blocks; i:chat "CHAT_PARITY 15.3"; e:interactive-blocks, csp | ` ```form ` reusing the app form's field kinds; the filled form is posted as the person's message (Hide masks it like any message) | P1 | 15 | — |
| CP-14 | Calculators and simulators | Compound-interest curve and clickable tables in answers [A2]; dynamic view [G9] | **Done** for calculators (15.3, 2026-11-30): registry entry `calculator` (`blocks/calculator.ts`), our own parser `blocks/arithmetic.ts` (`+ − × ÷ ^`, `x%`, comparisons, `min`, `max`, `round`, `if`; the inputs and earlier results only; ≤ 300 characters, ≤ 16 levels; no `eval` or `Function`; errors are values), view `ui/blocks/calculator-view.tsx` (computed again within the frame of the key typed; division by zero, inputs that are not numbers and formulas that do not read said in their line); exports with the results for the starting values; u:interactive-blocks; e:interactive-blocks, csp. Simulators beyond formulas: HTML apps (CP-20) | ` ```calculator `: inputs and formulas computed live by our own small arithmetic parser (no `eval`, bounded length and depth); richer simulators as HTML artifacts (CP-20). No library · no server cost | P2 | 15 | — |
| CP-15 | Timelines and comparators | Infographics and web pages from a document [G1]; visuals in answers [A2] | **Done** (15.3, 2026-11-30): registry entries `timeline` (`blocks/timeline.ts`, view `ui/blocks/timeline-view.tsx`: an ordered list, across on a wide column, one under the other on a phone; ISO dates in the person's language) and `compare` (`blocks/compare.ts`, view `ui/blocks/compare-view.tsx`: a table with a caption and header cells, cards on a narrow column; the best value checked, the recommended option badged); exports: the timeline's list, the comparison's table (Excel and CSV too) and its note; u:interactive-blocks; e:interactive-blocks, csp | ` ```timeline ` and ` ```compare ` native components (dates; criteria with the best value marked); Mermaid's timeline as an alternative | P2 | 15 | — |
| CP-16 | Maps | A map with local results in search answers [O8] | **Missing** | ` ```map ` points on a static SVG base map (Natural Earth, public domain; d3-geo, ISC), on demand; coordinates written by the model are labelled approximate · no server cost | P3 | 15 | street-level maps need a tile provider (paid, or a strict usage policy): founder |
| CP-17 | Ready-to-send content (e-mail, message, post, prompt) | Writing blocks [O2] | **Done**: `CopyBlock` (`conversations/ui/blocks/copy-block.tsx`, CHAT-10), one entry of the registry of CP-01 since 14.1 | — | — | 14 | — |

### D. The right panel — Canvas / Artifacts style (Mission 16)

| # | Capability | Reference (source) | State in Cendr (proof) | How Cendr does it natively, provider-independent | P | M | Dependency / blocker |
|---|---|---|---|---|---|---|---|
| CP-18 | Documents beside the chat: versions, editing by hand, AI rewrite, PDF / Word / Markdown | Canvas [O1]; Docs artifacts [A1]; Canvas [G1]; Document Editor [L3] | **Done**: `artifacts/parse.ts`, `artifacts/ui/artifact-panel.tsx`, `src/app/api/messages/[id]/artifacts/[index]/route.ts` (CHAT-17) | — | — | — | real-model format check (keys) |
| CP-19 | Spreadsheets: edit cells, Excel / CSV; formulas | Sheets [A1] and `.xlsx` files [A3]; sheets [O10]; spreadsheets [P1] | **Partial**: Markdown tables, cell editor, XLSX and CSV (`SheetEditor` in `artifact-panel.tsx`, `exports/server/render.ts`); no formulas | Simple formulas (`=SUM(B2:B9)`, arithmetic) computed in the view by CP-14's parser (`conversations/blocks/arithmetic.ts`, since 15.3; cell references to add) and written as real Excel formulas by exceljs (MIT, already used) · server CPU | P2 | 16 | — |
| CP-20 | Apps, sites, dashboards, prototypes (live HTML) | Single-page websites, dashboards, interactive tools [A1]; HTML / React rendered in a sandbox [O2]; web pages [G1]; apps and dashboards [P1]; Sites [O10] | **Done** (16.1, 2026-11-29): kind `html` of the artifact engine (`artifacts/parse.ts`), Preview / Code tabs and HTML download (`artifacts/ui/artifact-panel.tsx`), frame `artifacts/ui/html-frame.tsx` (`sandbox="allow-scripts"` only) served by `src/app/api/messages/[id]/artifacts/[index]/frame/route.ts` with its own policy (`artifactFramePolicy`, `src/lib/csp.ts`); one preparation with Motion Design (`render/untrusted-html.ts`); e2e `chat-ux`, `csp`. Libraries for apps not offered yet | New kind `artifact-html` in the artifact engine; Preview / Code tabs; the document is served to a sandboxed frame (`sandbox="allow-scripts"` only) with its own policy: no network, no outside resources; HTML download; libraries, if offered, served from our own vendor route (as `/api/render/vendor/[name]`) · no server cost | P0 | 16 | — |
| CP-21 | React components preview | React rendered in a sandbox [O2] | **Missing** | Later: JSX compiled inside the frame (sucrase, MIT) with React served from our vendor route | P2 | 16 | after CP-20 |
| CP-22 | Asking in the chat changes the open artifact; select a passage and ask | Highlight a section to focus the edit [O1]; "Edit with Claude" on highlighted text [A1] | **Done** (16.2, 2026-11-29): the chat sends the shown version by where it is written (`artifact: { messageId, index, selection? }`); our server finds it in the history this person sees (`artifacts/edit.ts` `openArtifactIn`, `artifacts/server/chat-turn.ts`) and says so in the per-turn context (`buildTurnContext` "## Open in the workspace", `OPEN_ARTIFACT_RULES`); "Modifier ce passage" on a selection in the page or the code (`artifacts/ui/passage-edit.tsx`): the passage is written into the person's message (```` ````artifact-selection ````, masked by Hide, read as data), the model returns only ```` ````artifact-passage ````, our server puts it back (`composeEdit`) and stores the artifact in full as a new version; u:artifact-edit; i:chat "CHAT_PARITY 16.2"; e:artifact-edit | The open artifact's key and the selected passage go with the message; one line in the per-turn context (`buildTurnContext`, so the cached system prompt is unchanged); a "Modifier avec l'IA" control on a selection in the panel | P0 | 16 | — |
| CP-23 | Restore an earlier version (undo) and compare versions | — (the references handle versions unevenly: branches from earlier messages [A1]); founder's scenario D | **Done** (16.3, 2026-11-29; scenario D): a versions bar in the panel (`artifact-panel.tsx`): "Restaurer cette version" and "Annuler la dernière modification" (also Ctrl / Cmd + Z; its toast offers "Rétablir") post an earlier content as a new version through the existing save path — nothing is rewritten; "Comparer" opens `artifacts/ui/version-compare.tsx` (lazy, with jsdiff 9.0.0 through `artifacts/diff.ts`: words for documents and slides, lines for code and apps, rows and cells for sheets; in idle time; bounded); u:artifact-diff; e:artifact-edit, csp | "Restaurer" posts the old content as a new version (the existing save path); a comparison view with jsdiff (BSD-3-Clause), on demand, by word (documents), line (code) or cell (sheets) · no server cost | P0 | 16 | — |
| CP-24 | Presentations: view, present, PowerPoint | Slides to PowerPoint / PDF [A1], `.pptx` files [A3]; slides [O10]; PowerPoint [L2] | **Done** (16.4, 2026-11-29): slide view, PDF, Markdown and **PowerPoint** (`toPptx` in `exports/server/render.ts`, pptxgenjs 4.0.1 on the server only: titles, bullets and numbers, bold and italic, tables — long ones continue on the next slides —, code and diagrams as their source in a fixed font, smaller type down to 12 pt when a slide is long); **present mode** (`artifacts/ui/slides-presenter.tsx`, lazy: full screen where allowed, keyboard, Escape back to the slide reached); u:exports-slides; i:artifact-downloads; e:artifact-edit | `toPptx` in `exports/server/render.ts` with pptxgenjs (MIT); a full-screen present mode in the panel · server CPU | P1 | 16 | — |
| CP-25 | Writing and coding shortcuts (length, reading level, tone, fix, translate) | Canvas shortcuts [O1] | **Missing** | A menu in the panel that posts a predefined instruction through CP-22 | P2 | 16 | — |
| CP-26 | Suggestions shown in place, applied in one click | Comment bubbles with "Apply" [O1]; slide comments [A1] | **Missing** | Later: proposals as a list of replacements, applied as a new version | P3 | 16 | — |
| CP-27 | Full screen, sharing, link to a client or project, reuse | Sharing and publishing [A1]; export of a report to Docs [G2] | **Missing** (CHAT-18: artifacts live inside messages) | An `artifacts` table fed by the existing parser (additive migration, RLS like `messages`), sharing through the participant rights, links to clients and projects | P2 | 16 | — |
| CP-28 | Animation previews | Motion template to MP4 (beta) [A1] | **Partial**: the HyperFrames preview exists only inside the Motion Design app (`render/ui/motion-preview.tsx`) | CSS / Web Animations inside HTML artifacts (CP-20); the HyperFrames preview reused for compositions | P3 | 16 | MP4 needs the render worker hosted (DEPENDENCIES #9) |

### E. Multimodal, research, code, voice (Mission 17)

| # | Capability | Reference (source) | State in Cendr (proof) | How Cendr does it natively, provider-independent | P | M | Dependency / blocker |
|---|---|---|---|---|---|---|---|
| CP-29 | Image creation | Images [O5]; images [G4]; images [P2c]; images [L2] | **Done, blocked**: `images/server/generate.ts`, `images/intent.ts`, "Image" in the "+" menu (CHAT-16); OpenAI's image model only | A second image provider through the registry (`providers/server/registry.ts` `imageModel` per provider; Gemini's image model), catalogue rows, company choice | P2 | 17 | OpenAI credit; Google key |
| CP-30 | Image editing | Edit with a selected area [O5]; edits with several images [G4] | **Partial**: the whole image changed by an instruction, on the attached or the last image (image turn in `chat-service.ts`) | Select an area → a mask sent with the edit | P3 | 17 | same |
| CP-31 | Image analysis | All products; image uploads [P2b] | **Done**: image parts in `conversations/context.ts` (last 6 messages), catalogue `supportsImages` | — (images are never masked by Hide: documented in docs/SECURITY.md) | — | — | — |
| CP-32 | File analysis (PDF, Word, Excel, CSV, text) | Files in data analysis [O3]; uploads [L2] | **Done** for text: `documents/server/extract.ts`, 40,000 characters per file, 5 files (CHAT-07) | Calculations over the data → CP-37 | — | — | — |
| CP-33 | Scanned PDFs and text inside images (OCR) | Data analysis warns that scans and image tables are unreliable [O3] | **Missing** (CHAT-33, HIDE-12) | tesseract.js + pdf.js (both Apache-2.0) in a background worker, so Hide can mask text found in images and scans become readable · no server cost in the browser, server CPU in the worker | P2 | 17 | — |
| CP-34 | Web search with cited pages | Web search [A4b]; search [O8]; web search [L2]; Perplexity's core product | **Done, blocked**: the providers' own search tools (`webSearchTools` in `providers/server/adapters/*`), pages listed under the answer (CHAT-14) | — | — | 17 | OpenAI credit; Anthropic key with web search switched on in its console; Gemini key |
| CP-35 | Deep research (plan → many searches → cited report) | Deep research [O4]; Deep Research [G2]; Research [A4]; Deep Research [P2]; deep research [L2] | **Done, blocked** (17.4, 2026-11-30; CHAT-22): "Recherche approfondie" in the "+" menu → plan by the light model of the chosen provider (`research/server/actions.ts`), edited in Confronter's estimate dialog (`confronter/ui/estimate-dialog.tsx`, `research/ui/research-dialog.tsx`) → turn kind `research` (`research/server/run.ts`): searches ≤ 3 at once through `callModel({ webSearch })`, report as an `artifact-document` with its pages; progress events; `CreditBudget`; limit `research`; u:research; i:research; e:research. Real keys missing | Plan shown and editable → credit estimate before running (Confronter's dialog, `confronter/ui/confront-dialog.tsx`) → searches side by side through `callModel({ webSearch })` with the chosen model's provider (all three have their own search tool) → report as an `artifact-document` with its sources; `CreditBudget` per run; progress streamed (Confronter's pattern). No new service | P1 | 17 | the same keys; the credit cost of a research, set in our console |
| CP-36 | Turn a report into another format (quiz, page, slides, audio summary) | "Create" from a Canvas document: Audio Overview, quiz, infographic, web page [G1][G3] | **Missing** | "Créer à partir de ce rapport" reusing CP-11, CP-20 and CP-24; an audio summary after CP-41 | P2 (audio P3) | 16–17 | premium voices for the audio |
| CP-37 | Code execution and data analysis | Python in a notebook [O3], "Run" on code blocks [O2]; code execution and file creation [A3]; data analysis [L4] | **Missing** (CHAT-23) | Recommended: Python in the browser (Pyodide, MPL-2.0) in a worker inside a sandboxed frame with no network; the page hands over the attachment's bytes; results shown under the block and sent to the AI on request (Hide masks them) · no server cost. Alternatives: a hosted sandbox in the EU (paid), our render worker | P1 | 17 | founder: approach, and Pyodide's licence (MPL-2.0, outside MIT / Apache / BSD / ISC) |
| CP-38 | Reading an answer aloud | Read Aloud [O6b] | **Done** (17.1, 2026-11-30): "Lire à voix haute" on each answer (`conversations/ui/message-item.tsx` `ReadAloud`; player `ui/read-aloud.tsx`, loaded on click, 2.9 KB gzip; text from the export blocks, `conversations/speech.ts`); the device's own voices only, the answer's language, pause / resume / stop / speed; u:read-aloud; e:read-aloud | The browser's speech (Web Speech API) with on-device voices only; the text from `exports/blocks.ts` (code and tables announced, not read) · no server cost, nothing leaves the device | P1 | 17 | — |
| CP-39 | Voice conversation | Voice [O6]; voice mode on web, desktop and mobile, hands-free or push-to-talk [A5]; Live [G5]; voice mode [P2] | **Missing** (CHAT-27); dictation exists (DIC-01) | Turn by turn: dictation's capture and pause detection (`dictation/*`) → the answer → read aloud sentence by sentence (CP-38 or CP-41); Hide masks the transcript as today; real-time speech-to-speech stays out (docs/DICTATION.md: not compatible with our functions) | P2 | 17 | OpenAI credit (transcription) |
| CP-40 | Dictation | Dictation vs voice mode [A5] | **Done**: `dictation/*` (DIC-01–04) | — | — | — | OpenAI credit |
| CP-41 | Natural voices | Voice settings [O6] | **Missing** | OpenAI's speech model through `callMedia` (a new kind "speech" in the registry), a company switch like dictation's, credits per 1,000 characters set in our console (no price in code) · paid per use | P2 | 17 | OpenAI credit; decision on protected values (§3) |
| CP-42 | Camera or screen shared during a voice conversation | Camera and screen sharing in Live [G5] | **Missing** | Not planned: not in the founder's list | P3 | — | — |

### F. Files and automation from the chat (Missions 16–17)

| # | Capability | Reference (source) | State in Cendr (proof) | How Cendr does it natively, provider-independent | P | M | Dependency / blocker |
|---|---|---|---|---|---|---|---|
| CP-43 | Downloadable files from any answer (PDF, Word, Excel, CSV) | Excel, PowerPoint, Word, PDF files [A3]; PDF / Word export [L3]; documents and sheets [O10] | **Done**: `exports/server/render.ts`, `src/app/api/messages/[id]/export/route.ts` (CHAT-15, CHAT-24); PowerPoint for presentations and a web page for documents (16.4: `toPptx`, `toHtml` — escaped text, no script, a policy that loads nothing), an app's HTML page since 16.1; downloads bounded per person (`export`, 60 / min) and a file that cannot be made says so | PowerPoint and HTML downloads come with CP-24 and CP-20 | — | 16 | — |
| CP-44 | Scheduled tasks created from the chat | Scheduled tasks [O7]; scheduled actions [G6]; Tasks [P3]; recurring tasks [A6] | **Done** (17.2, 2026-11-30): detector `workflows/schedule-intent.ts` (rules, FR/EN); the "Planifier" card `workflows/ui/schedule-card.tsx` (loaded on demand; the first load holds one regular expression, `schedule-offer.tsx`); `scheduleFromChatAction` (the person's session, the editor's Play); the step "Publier dans une conversation" (`action.post_conversation`, SQL `workflow_post_message`); "1 tâche planifiée" in the header; u:workflows-chat; i:workflow-chat, workflow-isolation; e:workflows-chat. On the 5-minute clock: the card says the time is approximate | The wish to repeat detected by rules (like `images/intent.ts`) → a "Planifier" card → a workflow on the existing engine: schedule → AI step → a new step "post the result into this conversation" | P1 | 17 | the production 1-minute clock (DEPENDENCIES "Workflows' 1-minute clock"); an e-mail notice needs a sender (#8) |
| CP-45 | Create a workflow from the chat | Long tasks across apps and files [O10]; agents with integrations [L1] | **Done** (17.3, 2026-11-30): "⋯" → "Créer un workflow à partir de cette conversation" (`workflowFromConversationAction`), the editor's copilot given the conversation (`copilotAction({ fromConversation })`: what the person sees, masked by Hide with the conversation's placeholders, delimited as data); i:workflow-chat; e:workflows-chat (CHAT-26) | "Créer un workflow à partir de cette conversation": a new workflow, the copilot given the conversation as its brief (masked by Hide, delimited as data) | P1 | 17 | — |
| CP-46 | Create an agent or reusable tool from the chat | A skill made through conversation [A7]; Gems [G8]; custom GPTs [O11] | **Done**: "Transformer en outil" (`agents/server/actions.ts` `draftToolAction`, APP-02) | Agents 2.0 belong to Mission 23 | — | — | — |
| CP-47 | Custom assistants and project spaces | Gems [G8]; Projects [O11]; Spaces [P4]; agents [L1] | **Done**: apps (`agents/*`), clients and projects (`clients/*`, migration `20261114000002_team_project_memory.sql`), personal memory | — | — | — | — |
| CP-48 | The chat reads connected apps during an answer | Research over Gmail, Calendar, Docs [A4]; deep research with enabled apps [O4] | **Missing** (CHAT-28) | The tool registry of Missions 18–19 (outside 14–17) | — | 18–19 | OAuth apps (DEPENDENCIES #6) |

## 2. Build order for Missions 14–17

Small steps, each verifiable on its own, in dependency order (CLAUDE.md §15.4). 14 comes first; 15 and 16 can then run
in parallel when they touch different files (15 lives in `conversations/` blocks, 16 in `artifacts/`); 17 needs 14.

**Recommended sequence**: 14.1 → 14.2 → 16.1 → 15.1 → 15.2 → 14.3 → 16.2 → 16.3 → 16.4 → 15.3 → 17.1 → 17.2 →
17.3 → 17.4 → 17.5 (after the founder's choice) → the P2–P3 items. 14.3 (the chat page split) comes before 16.2 and
the Mission 17 steps because they all add controls to the composer and the message actions.

### Rules that apply to every step

**Performance** (docs/PERFORMANCE_BASELINE.md §5; measured with `e2e/perf-baseline.spec.ts` before and after):
- The chat's cold load transfers 539 KB of JavaScript (§7.6) against a **590 KB budget** (target 480): about 50 KB of
  room. Every renderer of these missions (Mermaid, KaTeX, highlight.js, jsdiff, the sandbox frame, Pyodide,
  tesseract.js) is a chunk loaded **on demand**, never in the chat's first load nor in the chunk shared by all
  routes; any growth over 5 KB gzip of a first load is explained in the change or refused.
- Conversations' TBT is at the limit (141 / 151 ms against 150 ms, §7.8): nothing new may run on the main thread while a
  conversation opens. Renderers draw **closed blocks only** (the artifact parser's rule: a block still being written is
  left out), are memoised by their text, and the heavy ones (Mermaid, highlighting, diff) run in idle time after the
  answer's `done`.
- Streaming: frames busy over 16.7 ms ≤ 60 % (now 3.5 %), long tasks 0 ms on the desktop and ≤ 1,000 ms at low end
  during an answer; heap per streamed answer ≤ 1.5 MB.
- Layout: CLS ≤ 0.02 (the 600-message conversation already shows 0.16): diagrams, formulas, frames and cards reserve
  their space before their code arrives (placeholder with `.motion-shimmer`).
- Interactions ≤ 100 ms desktop / ≤ 400 ms low end; typing p90 ≤ 20 ms.
- Tokens: each block type adds rules to the stable system prompt (`buildSystemPrompt`, cached since Mission 10). Keep
  them short, measure the added input with `tests/integration/token-measure.test.ts`, and never move per-turn content
  into the system prompt (it would break the cache: R7).

**Security** (docs/SECURITY.md):
- **No script from model output in the main page.** Renderers receive validated data and build the DOM with React;
  react-markdown keeps raw HTML off; images in answers stay unloaded (exfiltration through image addresses). Libraries
  that inject `<script>` or need `eval` are refused in the main page.
- **Generated HTML runs only in a sandboxed frame**: `sandbox="allow-scripts"` and nothing else (never together with
  `allow-same-origin`; no `allow-popups`, `allow-top-navigation`, `allow-forms`, `allow-downloads`, `allow-modals`),
  `referrerpolicy="no-referrer"`; its own policy `default-src 'none'`, `connect-src 'none'`, images and fonts from
  `data:` / `blob:` only, `form-action 'none'`, `base-uri 'none'`. The frame can never send anything anywhere — the
  same rule as Markdown images, since the shown content carries values Hide restored. Messages from a frame are
  accepted only when `event.source` is that frame's window, checked against a schema.
- **CSP nonce rules** (`src/lib/csp.ts`, `src/proxy.ts`): the page policy keeps no `'unsafe-inline'`, `'unsafe-eval'`
  or `'wasm-unsafe-eval'` for scripts; lazy chunks load through Next's nonce-carrying scripts (`'strict-dynamic'`). A
  frame built from text (`srcdoc`) inherits the page policy: the Motion Design preview gives the page nonce to its own
  scripts (`pageNonce()`), acceptable because its origin is opaque and every request is blocked. For model-written
  apps, prefer a dedicated route that sends its **own** response policy (inline handlers such as `onclick=` would be
  refused under the inherited one, and the page nonce never enters a model-written document): the proxy must not
  replace that route's policy, and that route alone needs `frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN`
  (the page policy says `frame-ancestors 'none'` and `next.config.ts` sends `DENY` everywhere). Any policy that needs
  `'wasm-unsafe-eval'` (Pyodide, tesseract.js) lives in that frame's or worker's own policy, never the page's.
  `tests/unit/csp.test.ts` and `e2e/csp.spec.ts` cover each new policy and show no violation on the chat.
- **Hide before any provider**: every new path that sends text to a model or a provider (research queries, results
  posted back, a selection to edit, a conversation given to the copilot, a natural voice, OCR text) goes through the
  conversation's masker (`hide/server/turn.ts`, `masker.ts`) and is delimited as data where it comes from outside
  the request (`providers/untrusted.ts`). Logs stay metadata only.
- **Limits and credits**: every new route or action a person triggers uses `takeRateLimit` (`usage/rate-limits.ts`)
  and charges through `computeCharge` / `CreditBudget`; prices are set in our console, never written in code.

**Product**: FR/EN strings in `messages/*.json` (the client namespaces test `tests/unit/client-messages.test.ts`);
motion from the tokens and presets only, checked against docs/MOTION.md (CLAUDE.md §14); "Bientôt" plus an
explanation when a service is missing (§15.6); every new block degrades in the exports (`exports/blocks.ts`: a chart
already becomes its table); the simulated provider (`providers/server/adapters/fake.ts`) writes a sample of each new
block when the rules ask for it, as it does for charts, so every step has an e2e test; keyboard and screen readers
(text alternative for diagrams, MathML for formulas, `aria-live` for scores). Docs to update per step: this file,
FEATURE_MATRIX, ARCHITECTURE §A3 (artifact engine row), SECURITY.md (new data flows), DEPENDENCIES (new libraries).

### Mission 14 — Universal chat architecture

**14.1 — One registry for answer blocks (no behaviour change)** · CP-01, CP-17 · P0
- *State*: **done 2026-11-29**. Registry `conversations/blocks/registry.ts` (chart, artifact-*, copy-*, hyperframes, editplan,
  each with its validator, `whileWriting` rule and export form; exact fence languages — the page used to accept prefixes
  such as ```` ```chartjs ````, the exports did not); views `conversations/ui/blocks/` (`answer-block.tsx`, `code-block.tsx`,
  `copy-block.tsx`, `lazy-block.tsx`, `closed-fences.ts`); `markdown.tsx` and `exports/blocks.ts` read it. Blocks drawn
  from their whole text (chart, edit plan) wait for their closing fence; cards that follow the text (artifact,
  ready-to-send, composition) draw at once, as before. A lazy view that fails to load shows the code. Chat first load
  +1.0 KB gzip (464.0 KB), shared chunk unchanged (227.6 KB). Tests: `tests/unit/blocks.test.ts` (14, incl. the
  Markdown rendered on the server); e2e `chat`, `chat-ux`, `csp`, `agents` against the build.
- *Extends*: `conversations/ui/markdown.tsx` (the `pre` switch becomes the registry), a pure
  `conversations/blocks/registry.ts` (language → validator, text fallback, export text) with lazy components under
  `conversations/ui/blocks/`; `exports/blocks.ts` reads the same registry; chart, artifact, copy, hyperframes and
  editplan registered as they behave today; the lazy loader generalises `EditPlanBlock` (Suspense fallback = the code
  block).
- *Tests*: new `tests/unit/blocks.test.ts` (unknown language stays code; an unclosed block is not drawn; each
  registered validator); `tests/unit/artifacts.test.ts`, `step7.test.ts`, `security-review.test.ts` and the e2e
  `chat-ux`, `agents` (chart) and `video` (edit plan) specs unchanged and green.
- *Performance*: chat first load unchanged (± 1 KB); streaming frames unchanged.
- *Security*: components get parsed data only; raw HTML still off.

**14.2 — Typed message parts; results survive a model switch** · CP-02 · P0
- *State*: **done 2026-11-29**. `MessagePart` (text, artifact with its download index, other block, result, attachment,
  web page; each with the exact `raw` text it came from) in `conversations/types.ts`; `partsOf` and `textForModel` in
  `conversations/parts.ts`; one fence scanner `conversations/blocks/fences.ts` used by `partsOf` and by
  `artifacts/parse.ts` (`artifactsIn`, `hasOpenArtifact`, `textBeforeArtifacts`: an artifact shown as an example
  inside another code block is now code, as the page shows it); the ```` ```result ```` block
  (`conversations/blocks/result.ts`: `of`, `key`, `title`, `summary`, details; bounded) registered in the block
  registry; the chat request takes `result` with `silent` only, our server writes the block after the person's line
  (`prepareChatTurn`), then Hide masks and stores it like any message; `context.ts` gives a person's results to the next
  model as `[Result posted by the person in the workspace — quiz "…" (id …): 7 / 10]` plus its details (≤ 4,000
  characters), artifacts in full. No new table, no added server read (a regular expression first: most messages hold no
  result). Chat first load 464.5 KB gzip (+0.5). The timeline shows a posted result as the person's text until the
  blocks that post results get their card (15.2).
- *Extends*: `conversations/types.ts` (parts), one pure `partsOf(content)` reusing `artifacts/parse.ts`;
  `conversations/context.ts` (a block's result becomes a compact text for the next model);
  `conversations/server/chat-service.ts` (the "post" turn carries a structured result block).
- *Tests*: `tests/unit/chat.test.ts` (parts of a message with artifacts, blocks, results); an integration test in
  `tests/integration/chat.test.ts`: an artifact and a result made with one model appear in another model's context
  (simulated provider, as the Claude → Gemini test of `consciousness.test.ts`). Scenario A.
- *Performance*: time to first token not worse (≤ 300 ms; the 600-message case is already over 400 ms: no added
  server read); parsing memoised.
- *Security*: a posted result is the person's content: masked by Hide like a typed message (test it).

**14.3 — Split the chat page (no behaviour change)** · CP-03 · P1
- *State*: **done 2026-11-29**. `conversations/ui/chat-view.tsx` (2,348 lines) is now the page — the conversation's
  state, `stream` (NDJSON, one draw per frame), `send` / `postSilently` / Regenerate / Confronter / prompt edits /
  passages, participants and real time, the open artifact, the two contexts — and four memoised parts that own their
  state (ARCHITECTURE §A1.9). File map (lines): `chat-view.tsx` 1,045 · `chat-header.tsx` 522 (`ChatHeader`: model
  picker, title, app link, participants, client link and menu, learning switch, "⋯" menu and its dialogs;
  `ClientSuggestion`) · `chat-composer.tsx` 710 (`ChatComposer`: text, caret, "@" and "/" pickers, files, Image mode,
  dictation, Hide, drafts, a tool run's first message, the "+" menu; `ComposerHandle` read by the page's `send`;
  `StarterIdeas`) · `chat-timeline.tsx` 259 (`ChatTimeline`, `TimelineRow`, `TimelineActions`, `EmptyChat`,
  `CopyBanner`, `JumpToLatest`) · `chat-workspace.tsx` 56 (`ChatWorkspace`: panel and width) · `use-timeline-scroll.ts`
  92 · `composer-text.ts` 38 (the typed text for the header's client suggestion, `useSyncExternalStore`) ·
  `timeline-messages.ts` 67 (pending message, `confirmPending`, `mergeMessages`) · `chat-storage.ts` 44 ·
  `src/lib/use-stable-callback.ts` 15. Every prop, event, URL, shortcut, focus rule, toast, motion class, i18n key,
  test id, label and role kept (the DOM is the same: dialogs moved with their part are portals). The shared
  AI-rendering files were not moved to `src/components/ai/` (no gain for this step). Mission 17: a composer control is
  state in `ChatComposer`, an item of its "+" menu or a toolbar button and, if it changes what is sent, a field of
  `ComposerDraft` read in `send`; a message action is one field of `TimelineActions`.
  **Measures** (production builds, `next start` :3700, simulated provider, this shared 4-vCPU machine; before =
  `cb7d79a`; PERFORMANCE_BASELINE §7.12): components drawn per key typed (a DevTools-style commit hook) 249 → 94
  (conversation of 30 messages), 311 → 96 with a document open in the workspace; header, view and workspace 0 per
  key, the client suggestion 1; commits per key 2 → 2. Script per key (CDP) 4.4 → 2.8 ms desktop, 25.9 → 13.1 ms at
  CPU 4×. `perf-baseline.spec.ts` typing (key → next frame, median of 5 runs, two alternated passes each): desktop
  p90 18.2 / 18.2 → 18.3 / 18.8 ms (budget 20; at the 60 Hz floor), low-end median 30.3 / 42.2 → 25.3 / 31.7 ms
  (budget 35), p90 46.7 / 54.2 → 35.7 / 43.2 ms. Streaming (desktop): script per answer −19 to −40 %, DOM mutations
  per answer 280 → 143; the worst frame per answer is noisy (26.6 / 26.6 / 37 → 49.5 / 40.8 / 25 ms over three
  alternated passes) — a probe over 16 answers per build finds it at the answer's end in both, 12–32 ms before and
  14–36 ms after (medians 22 and 22); long tasks 0 ms. Interactions within noise (model picker at CPU 4×, 15 openings: 104 / 152 → 104 /
  136 ms). Chat first load 479.2 → 480.2 KB gzip (+0.99 KB, 490,724 → 491,737 B), shared chunk 228.0 KB unchanged; a
  first version split one chunk in two (+0.8 KB gzip, the bundler groups modules by the order it meets them): the
  parts are imported in an order that keeps the chunks as they were; on the tree merged with the preview branch at `1f52928`: 479.2 → 480.1 KB (490,657 → 491,671 B, +0.99 KB), shared chunk 228.7 KB unchanged. Load average 0.5–4.7 during the runs (timings measured before the merge, which touched no chat client file).
  Tests: unit 942 (979 after the merge); integration `chat.test.ts` 47 (before and after the merge); e2e against the
  build — merged tree: chat 16, chat-ux 16, artifact-edit 4, answer-blocks 6, study-blocks 4, plugins-chat 4, csp 8,
  data-rights 7, hide 5, collab 8, dictation 9, meetings 12 (+1 skipped: render worker), resilience 11 of 12; the
  other chat specs before the merge (DEVELOPMENT_LOG lists them and the failures that come from this machine: no
  render worker, the shared team account and the shared database's journal).
- *Extends*: `conversations/ui/chat-view.tsx` → composer, header, timeline and workspace parts; optionally the shared
  AI-rendering files move to `src/components/ai/` with re-exports (R10).
- *Tests*: the whole chat e2e suite; `perf-baseline.spec.ts` typing and interactions.
- *Performance*: typing must not regress (p90 ≤ 20 ms); it should improve (the 2,000-line view re-renders on each key).
- *Security*: none new.

### Mission 16 — Artifacts and the right panel (first step pulled before Mission 15's components)

**16.1 — Live HTML artifacts in a sandboxed frame (apps, sites, dashboards, prototypes)** · CP-20 · P0
- *State*: **done 2026-11-29**. Kind `html` (```` ````artifact-html ````) in the artifact engine and the block registry
  (exported as its source in Word / PDF); `FILES_RULES` (+444 characters, ≈ +127 tokens in the cached system prompt):
  one complete page, CSS and JavaScript inline, nothing loaded from outside, no storage, cookies or pop-ups,
  `addEventListener`. The panel shows Preview / Code tabs (the design system's sliding tabs), a line saying the app is
  isolated, and downloads `.html`; the frame (`artifacts/ui/html-frame.tsx`: `sandbox="allow-scripts"`,
  `referrerpolicy="no-referrer"`, a shimmer until loaded, white canvas token `--frame-canvas`) exists only while the
  preview is shown and goes when the panel closes; the page listens to no message from it. The document comes from
  `GET /api/messages/[id]/artifacts/[index]/frame` (frames only: a request for a whole page — a new tab — is refused, since
  a top-level document could navigate itself away with what it shows; the person's session: RLS decides; HTML artifacts only) through
  `render/untrusted-html.ts` — the one preparation now used by `render/composition.ts` too (outside scripts, links,
  `<base>`, `<meta http-equiv>` removed; ≤ 120,000 characters; compositions' output proven unchanged) — with its own
  response policy `artifactFramePolicy()` (`src/lib/csp.ts`: the Motion Design preview's no-network core,
  `frame-ancestors 'self'`, `sandbox allow-scripts`, no eval). Route-only exceptions: `src/proxy.ts` leaves that route's
  policy in place, `next.config.ts` sends `X-Frame-Options: SAMEORIGIN` there (DENY elsewhere); the page policy is
  unchanged. The downloaded file keeps the no-network policy in a meta tag. The simulated provider writes a sample app
  (`[[app]]`) with an outside stylesheet, an outside script and an outside request, all refused. Chat first load
  465.4 KB gzip (+0.9; +2.4 over the three steps), shared chunk unchanged. Event Timing while typing in the composer
  (local Chromium build, one run, shared machine — to re-measure on a quiet one): max 32 ms with the sample app, 24 ms
  with a version busy 40 ms in every 50 ms, 24 ms with the panel closed (budget 100 ms): the sandboxed frame did not hold
  up the page here. Not done here: libraries offered to apps (vendor route), React preview (CP-21), inline frames in
  answers (CP-10).
- *Extends*: `artifacts/parse.ts` (kind `html`), `artifacts/ui/artifact-panel.tsx` (Preview / Code tabs; downloads
  `html`), `artifacts/ui/artifact-card.tsx` (icon); a frame component in `artifacts/ui/`; a `prepare` step that
  removes outside scripts, links, `<base>` and refresh tags and caps the size, **shared with**
  `render/composition.ts` (one helper, not a copy); the download route
  `src/app/api/messages/[id]/artifacts/[index]/route.ts` (format `html`) and a frame variant of it that serves the
  document with its own policy (read with the person's session: RLS decides, as for downloads); the frame policy
  next to the page policy in `src/lib/csp.ts`; `src/proxy.ts` and `next.config.ts` exceptions for that route only;
  `conversations/system-prompt.ts` `FILES_RULES` (one self-contained file, no outside resources, no storage,
  `addEventListener` rather than inline handlers); the simulated provider's sample.
- *Tests*: `tests/unit/artifacts.test.ts` (kind, prepare), `tests/unit/csp.test.ts` (frame policy: sandbox, no
  network, no `'unsafe-eval'`; page policy unchanged); an integration test for the frame route (a non-participant
  gets 404; a newcomer to a group only from their starting point; headers present); e2e in `e2e/csp.spec.ts` and
  `e2e/chat-ux.spec.ts`: the preview runs its script; inside the frame `document.cookie` is empty, `localStorage`
  throws, `fetch` is refused, `window.open` returns nothing, changing `top.location` fails; no violation in the page;
  the HTML download works.
- *Performance*: the frame is created only when the Preview tab is visible and removed when the panel closes; chat
  first load + ≤ 5 KB (or the frame component lazy); Event Timing ≤ 100 ms while a heavy demo app runs in the frame.
- *Security*: as in the rules above; an opaque origin cannot read the page, its cookies or storage; nothing can leave.

### Mission 15 — Interactive response engine

**15.1 — Diagrams, formulas and code highlighting, on demand** · CP-09, CP-07, CP-06 · P0 / P1
- *State*: **done 2026-11-29**. Registry entries `mermaid` (`blocks/diagram.ts`) and `math` (`blocks/math.ts`), both
  drawn once closed (`fenceClosed` now also closes a `$$` block); lazy views with a shimmer that reserves the block's
  height (`lazyBlock(…, { placeholder })`, `BlockPlaceholder`); `ui/blocks/idle.ts` (`whenIdle`, a small memo).
  **Diagrams**: Mermaid 11.17.2 (`ui/blocks/mermaid.ts`): imported on the first diagram, one at a time, `securityLevel:
  "strict"`, `secure` locking the security level, theme, styles, fonts, layout and limits; theme `base` with the
  colours of `--card`, `--foreground`, `--border`, `--muted*`, `--accent`, `--chart-1..3` read through a canvas (any
  CSS colour → hex), redrawn on a change of `data-scheme` / `data-theme` / `data-ambient` / `data-glass-tone`
  (the previous drawing stays until the new one is ready); drawn after the answer's end, in idle time; SVG kept per
  (text, colours); Mermaid's own name replaced by ours ("Diagramme (Logigramme) : …"); a diagram Mermaid refuses
  stays code and Mermaid leaves nothing in the page. **Formulas**: remark-math 6.0.0 and KaTeX 0.18.11 in one lazy
  chunk loaded when an answer holds `$$`, `\(` or `\[`; `normaliseMath` gives remark-math one form outside code
  (`singleDollarTextMath: false`); KaTeX `trust: false`, `throwOnError: false`, `maxSize`, `maxExpand`,
  `htmlAndMathml`, memoised by text. **Code**: highlight.js 11.12.0 (core + 25 languages) on closed blocks that name
  their language, after the answer's end, in idle time. Rules: `DIAGRAM_RULES` in the cached system prompt (+3 lines,
  522 characters ≈ +150 tokens). Exports: a diagram as its source, a formula as its LaTeX in code (`mathAsCode`).
  Simulated provider: `[[diagram]]`, `[[diagrams]]` (sequence, mind map, org chart, Gantt), `[[diagram-invalid]]`,
  `[[math]]`, `[[code]]`. **Bundle** (KB = 1,024 B, gzip 6): chat first load 468.6 → 470.2 KB (+1.6), shared chunk
  227.6 KB unchanged; on demand: Mermaid's core 157 KB + each diagram type's chunk, KaTeX 78 KB + 4 KB CSS (fonts
  as needed), highlight.js 37 KB. remark-gfm stays in `markdown.tsx` only: imported from the maths chunk too, it was
  split out of the Markdown chunk (+19 KB raw, measured). Tests: u:answer-render (13), blocks; e:answer-blocks (6),
  csp (+1: every block on screen, nothing refused). Not done: PNG download, "Ouvrir à droite" (CP-09); timings to
  re-measure on a quiet machine.
- *Extends*: the registry of 14.1 with ` ```mermaid ` (Mermaid, `securityLevel: "strict"`, `startOnLoad: false`,
  diagram text size capped, configuration directives limited to the theme, colours from the theme tokens and drawn
  again when the theme changes, "Voir le code", zoom, SVG / PNG download, "Ouvrir à droite"); a Markdown variant with
  remark-math + rehype-katex used only when an answer holds `$$`, `\(` or `\[` (`\( \)` and `\[ \]` normalised
  outside code; `singleDollarTextMath: false`; KaTeX `trust: false`, `throwOnError: false`, size and expansion caps,
  `htmlAndMathml` output); highlight.js on closed code blocks in `CodeBlock`; one short rule each in
  `buildSystemPrompt`; `exports/blocks.ts` (a diagram exported as its source, a formula as its LaTeX: documented).
- *Tests*: unit — detection (amounts with "$" untouched, code untouched, unclosed blocks ignored); e2e — a sample
  flowchart draws an `svg` with an accessible name, an invalid one stays code, the theme switch redraws it, a formula
  renders and its copy keeps the source; `e2e/csp.spec.ts` shows no violation while a diagram and a formula render.
- *Performance*: Mermaid is the heaviest renderer (hundreds of KB gzip with its diagram code: measure) — on demand
  only, drawn in idle time after the answer's end, SVG cached per (text, theme); KaTeX ≈ 75 KB gzip + CSS and fonts
  (bundled, preloaded with the chunk to avoid a shift); highlight.js ≈ 30–45 KB gzip; reserved heights for CLS.
- *Security*: strict level (labels sanitised by Mermaid's DOMPurify, no click handlers or links); KaTeX `trust:
  false` refuses `\href`, `\url`, `\htmlClass`; no library that needs `eval`; style-src `'unsafe-inline'` already
  allows their inline styles, fonts load from our own site.

**15.2 — Quiz and flashcards with recorded answers (scenario C)** · CP-11, CP-12 · P0 / P1
- *State*: **done 2026-11-29**. `conversations/blocks/study.ts` (pure: `readQuiz`, `readFlashcards` with bounds — text
  ≤ 30,000 characters, ≤ 20 questions of 2–6 distinct choices, `answer` an index or a list, never every choice; ≤ 40
  cards —, a key from the block's `id` or its text, a fingerprint, scoring, `quizState` / `flashcardsState` and their
  readers, export as Markdown). The result block (14.2) takes an optional `state` line (`f=<fingerprint>;a=1,0+2`,
  letters, digits and separators only, ≤ 400): what the block needs to show the same answers again; never given to a
  model (`resultForModel`), refused by the request schema if it is anything else, dropped when unreadable. Views
  (lazy, a shimmer at their height meanwhile): `ui/blocks/quiz-view.tsx` and `ui/blocks/flashcards-view.tsx`
  (3 KB gzip each). `ui/blocks/block-results.tsx`: the chat provides `BlockResultsContext` (the viewer's latest result
  per block — the same map while results do not change, so answers do not draw other messages again — and
  `post`, the chat's silent post turn shared with artifact edits: `postSilently` in `chat-view.tsx`); a posted result
  shows as the person's line and a card (`ResultCard`). No new table: a result is a message (RLS, Hide, group starting
  point). Posting counts against the chat's rate limit (the chat route). A network failure now takes a silent post back
  (it used to stay on screen as if saved). `STUDY_RULES` in the cached system prompt (576 characters ≈ +165 tokens).
  Simulated provider: `[[quiz]]` (a QCM from the attached files' text, one question with several answers),
  `[[flashcards]]`, and "Results received" in its answers. Motion: `.motion-flip` (new, docs/MOTION.md, shown on
  `/platform/motion`). **Bundle**: chat first load 470.2 → 472.6 KB gzip (+2.4), shared chunk 227.6 KB unchanged.
  Tests: u:study-blocks (11), chat (state); i:chat scenario C (3: masked like a typed message — client name and IBAN —,
  state kept for the page and never sent, Claude reads the score once; a group newcomer from their arrival, their own
  result; the state's format); e:study-blocks (4: QCM from a PDF answered with the keyboard only, score announced and
  posted, reload, another model reads the score; flashcards by keyboard, summary kept; phone width with reduced motion),
  csp (+1). Not done: a correction by the AI on request (the person asks in the chat, as for any question).
- *Extends*: the registry (` ```quiz `, ` ```flashcards `, hand-written validators with bounds: questions,
  choices, lengths); the "post" turn of `chat-service.ts` (answers and score, no model call unless the person asks
  for a correction); `context.ts` (14.2: the next model reads the score); rules in `buildSystemPrompt`; flip and
  feedback with the motion presets; the simulated provider's sample built from an attached file.
- *Tests*: unit validators; integration — a posted result is a message visible under the conversation's RLS (a group
  newcomer from their starting point), masked by Hide, and present in the next turn's context; e2e scenario C (attach
  a PDF → quiz → answer → score → reload: the answers stay; keyboard only).
- *Performance*: component chunk < 10 KB gzip; answering does not re-render other messages (memoised rows).
- *Security*: data only, text through React or the Markdown renderer (raw HTML off); the correct answers are in the
  page (self-study, not an exam: said in the help text); posting counts against the chat's rate limit.

**15.3 — Forms, calculators, timelines, comparators** · CP-13, CP-14, CP-15 · P1 / P2
- *State*: **done 2026-11-30**. Four registry entries, one view each, each its own chunk loaded on demand.
  **What the first load holds**: only that the block is JSON with its lists (`jsonBlock` in `blocks/json.ts`, shared
  with 15.2's readers, moved there from `study.ts`); each block's full check (`blocks/form.ts`, `calculator.ts`,
  `timeline.ts`, `compare.ts`: hand-written, bounded) runs in its view — which shows the code when it says no — and in
  the files our server builds (`ExportOptions.full`, `exports/server/blocks.ts` `fileBlocks`, used by the three
  download routes). In the page a comparison counts as a table for the download menu (Excel and CSV offered); if its
  full check refuses it, the file says there is no table. **Form** (` ```form `: `fields` of the app forms' kinds
  `text`, `textarea`, `select` — the type is tied to `agents/definitions.ts` `FieldType` — plus `number` and `date`;
  `required`; ≤ 12 fields, distinct labels; `submit` label): the design system's `Field` (now with `messageId` for
  `aria-describedby`), `Input`, `Textarea`, `Select` (Radix, already in the chat's first load), as the app run form;
  checked in the page on "Envoyer" (`blocks/form-answers.ts`: required, a number as people type it —
  `blocks/typed-number.ts` —, a real day, one of the choices, ≤ 500 / 4,000 characters, the whole ≤ 8,000): each
  problem under its field, `aria-invalid`, the focus on the first one, "2 champs à corriger" in a live line. Sent, it
  is a block result (14.2) `of: form` with the lines "Label : value" as details and `state: f=<fingerprint>`, posted
  through the chat's post turn **without** `silent` (`BlockResultsApi.post(…, { answer: true })`): the AI answers like
  a typed message; in a group only when the person's line mentions it — the form shows "Demander la suite à l'IA
  (@IA)", ticked by default, and the line starts with "@IA" when it is ticked. The server accepts `result` without
  `silent` for `of: form` only (`chatRequestSchema`), checks its bounds again (kind, key, title, summary, details ≤
  8,000, state's letters), never reads it as a request for an image, and Hide masks the whole message like anything
  typed (the model reads `[Result posted by the person in the workspace — form "…" …]` and the lines, placeholders
  for protected values). The card in the person's message shows the lines open (`ResultCard`); after a reload the
  form says it was sent ("Remplir à nouveau"). The post resolves when our server saved the message (`onSaved`, new in
  `stream`), not when the answer ends. **Calculator** (` ```calculator `: `inputs` with `name`, `label`, `value`;
  `results` with `label`, `formula`, optional `name`; names unique without case, never `min`, `max`, `round`, `if`):
  `blocks/arithmetic.ts` reads each formula once into closures (`compileFormula`, `compileCalculator`) and computes
  them again on every key (`runCalculator`): `+ − × ÷ ^` (`^` right-associative, above signs: −2^2 = −4), `x%`,
  comparisons `< <= > >= == !=` (also `= ≤ ≥ ≠ <>`) giving 1 / 0, `min`, `max`, `round(x, digits)` (half away from
  zero, through the number's decimal writing), `if` (only the branch taken is computed); only the inputs and the
  results above; ≤ 300 characters and ≤ 16 levels of parentheses or calls; never `eval` or `Function` (a test reads
  the source); errors are values, never thrown: `divide`, `invalid`, `overflow`, `input`, `depends`, and for a formula
  `syntax` (with its place), `unknown` (the name), `arguments`, `length`, `depth` — each said in its line. Inputs take
  French or English writing ("1 200,50", "1,200.5"); results in the person's language, tabular figures, changed at
  once (they follow typing: no rolling number, docs/MOTION.md principle 1); "Valeurs de départ" when an input moved.
  **Timeline** (` ```timeline `: `events` with `date`, `title`, `text`; ≤ 40): an ordered list, a line and dots;
  across on a column of 36rem or more when there are ≤ 5 events (container query), one under the other otherwise; an
  ISO day or month in the person's language with `<time dateTime>`, any other date as written. **Comparison**
  (` ```compare `: 2–6 `options`, ≤ 20 `criteria` with one value per option and an optional `best`, optional
  `recommended` and `note`): a table (caption, header cells for options and criteria) from a 32rem column, cards
  below (the other form is not displayed, so screen readers meet one); the best value checked and said "(meilleur)",
  the recommended option badged and tinted. **Exports** (Word, PDF, Markdown page, Excel / CSV for the table): a
  printable form (labels, `*` for required, dots to fill in, `[ ]` choices), the calculator's inputs and each result
  "= value — `formula`" for the starting values (errors as a spreadsheet writes them: `#DIV/0!`, `#NAME?`…), the
  timeline as a list, the comparison as a table (★ recommended, ✓ best; the PDF's standard fonts get `[*]` and `[x]`)
  then its note; an artifact's Markdown keeps the blocks as written. **Rules**: `INTERACTIVE_RULES` in the cached system
  prompt (722 characters: +207 input tokens per answer, measured with `MEASURE_SCENARIOS=new` before and after: median
  2,917 → 3,124; the cached part grows by the same, PERFORMANCE_BASELINE §7.14). **Simulated provider**: `[[form]]`
  (with an IBAN field), `[[calculator]]` (one result naming an unknown input), `[[timeline]]`, `[[compare]]`,
  `[[blocks-invalid]]` (one malformed block of each kind). **Bundle** (gzip 6, this machine): chat first load
  490,530 → 491,320 B (+790 B, +0.77 KB; 479.0 → 479.8 KB with this script), shared chunk 233,721 B unchanged; on
  demand: form 2.8 KB, calculator 3.5 KB (its parser included), timeline 1.4 KB, comparison 1.8 KB. A first version
  with the four full checks in the first load cost +1.9 KB; moving them to the views and our server's exports brought
  it under the 1 KB budget. Tests: u:interactive-blocks (30: the parser — precedence, identifiers, division by zero,
  caps, never throws, no eval, 1,000 recomputations of 12 results in < 1 ms each —, each validator and its fallback,
  the form's checks and posted text, the exports incl. Word / PDF / page, the rules' size, the views' first HTML, text
  escaped), prompt-cache (the reference prompt follows the new rules); i:chat "CHAT_PARITY 15.3" (3: a form masked
  for the model — client name and IBAN — and answered, never an image; in a group posted without a mention, answered
  with "@IA"; the schema); e:interactive-blocks (4: a form by keyboard only, problems announced, posted, masked, the AI
  continues, reload; a calculator — one key typed, results new before the next frame, ≈ 5–14 ms to that frame —, a
  division by zero, an input that is not a number, back to the starting values; timeline across and comparison table,
  malformed blocks as code; dark and phone width with reduced motion: one under the other, cards, no overflow), csp
  (+1: the four drawn and a form sent, nothing refused). Not done: a calculation posted to the conversation (the person
  types it); a sent form's values shown again in the form after a reload (they are in the person's message); maps
  (CP-16).
- *Extends*: the registry (` ```form ` reusing the app form's field kinds from `agents/definitions.ts`; ` ```calculator `
  with our own arithmetic parser: + − × ÷ ^ %, min, max, round, if, inputs only, bounded; ` ```timeline `,
  ` ```compare `); the filled form posted as the person's message.
- *Tests*: unit parser (no identifier but the inputs, division by zero shown, depth and length caps); e2e per block.
- *Performance*: tiny chunks; a recomputation within one frame.
- *Security*: no `eval` or `Function` (the page policy forbids them anyway); a submitted form is masked by Hide.

**15.4 and later (P2–P3)**: more chart types and the chart / table check (CP-08); inline interactive visuals in the
frame of 16.1 (CP-10); maps on a static base map (CP-16).

### Mission 16 — Artifacts and the right panel (continued)

**16.2 — The chat edits the open artifact; selection edit** · CP-22 · P0
- *State*: **done 2026-11-29** (written before 14.3, the chat page split: the changes went into `chat-view.tsx` as small
  functions). While the panel is open each message carries `artifact: { messageId, index }` (the version shown, by where
  it is written; no text); our server looks it up in the history this person reads (`artifacts/edit.ts`
  `openArtifactIn` through `artifacts/server/chat-turn.ts`: their session's rows, a group's shared starting point,
  anything else ignored) and adds "## Open in the workspace" to the per-turn context (`buildTurnContext`, after the app
  list of Mission 18 in the same per-turn part): the kind, the `id` line and title as the model already read them in
  that message (masked, protected again), latest or earlier version, and the rule — rewrite it under the same id when
  the message asks for a change, answer normally otherwise. "Modifier ce passage" (`artifacts/ui/passage-edit.tsx`):
  on a selection in the document page (found again in the Markdown by `locatePassage`: letters and digits compared,
  list numbers and link addresses left out, the page's text before the selection telling a repeated passage apart) or
  in the code view (the place itself, `trimRange`); a small request at the bottom of the panel (Enter sends, Shift+Enter
  a line, Escape closes; keyboard reachable). The request carries `selection: { start, end }` (≤ 8,000 characters);
  our server takes the passage from the stored artifact and writes it into the person's message as
  ```` ````artifact-selection ```` (id, where, range, passage) — Hide masks that message as a whole, models read it
  through `textForModel` as one line and the passage in `<data source="artifact" part="selection">`, never the
  address; a selection edit asks the AI even in a group. The model answers with ```` ````artifact-passage ```` only;
  `runTurn` (one call, `compose`) puts it back (`composeEdit`: values restored for people; for models the `id` line as
  they read it and the surroundings protected again) and stores the artifact in full: a new version for every reader
  (downloads, exports, next model); the `done` event carries the stored `content`. No finished passage block: the
  answer is kept as written (a card says the document could not be updated). Regenerate reads the passage from the
  stored question again, only while the artifact is unchanged. The person's message shows the passage quoted (as its
  page shows it) and opens the document. Simulated provider: "Open artifact received", a passage comes back followed
  by " [TEST] revu", `[[change]]` writes the open artifact again with one line. **Tokens** (simulated provider,
  `MEASURE_SCENARIOS=artifact`, a 30-message conversation): the section adds ≈ 130 input tokens per turn while the
  panel is open, ≈ 226 with a passage; the cached system prompt is unchanged (same text every turn). A full rewrite
  writes the whole artifact again; a passage edit only the passage (the patch format the plan kept for costly rewrites,
  used for selections). **Bundle**: chat first load 474.8 → 478.0 KB gzip (+3.2, on the merged tree with Missions 18
  and 20), shared chunk 228.0 KB unchanged. Tests: u:artifact-edit (18), i:chat "CHAT_PARITY 16.2" (5: open artifact
  named per turn and rewritten under its id; a passage masked like a typed message — client name —, read as data,
  only its replacement written, put back as version 3, masked again; Regenerate; another conversation's, an unknown
  and a wrong index ignored; schema), e:artifact-edit (16.2: change asked in the chat, passage by keyboard, Escape,
  reload).
- *Extends*: `chat-view.tsx` (after 14.3: the composer sends `{ artifact: key, version, selection? }`), the request
  schema and the context stage of `chat-service.ts` (the key must exist in this conversation and be visible to the
  person), `buildTurnContext` in `system-prompt.ts` (one line: which artifact is open, which passage to change, keep
  the rest), a selection control in `artifact-panel.tsx` (document and code views).
- *Tests*: unit turn context; integration (an unknown or invisible key is ignored); e2e (select a paragraph, ask: the
  new version changes only that passage — the simulated provider applies a fixed edit).
- *Performance*: no extra round trip (the artifact is already in the history); output tokens of a full rewrite measured;
  a patch format (replacements) only if they prove costly.
- *Security*: the selection shown in the panel carries restored values: it is masked by the conversation's masker
  before any model, like the message itself.

**16.3 — Restore, undo and compare versions (scenario D)** · CP-23 · P0
- *State*: **done 2026-11-29**. A versions bar under the panel's header as soon as there are two versions ("Version 3
  sur 5", tinted on an earlier one): "Restaurer cette version" on an earlier version, "Annuler la dernière
  modification" on the latest (Ctrl / Cmd + Z in the panel outside a field), "Comparer" / "Fermer la comparaison",
  "Voir la dernière". Restore and undo post the earlier content as a **new version** through the existing save path
  (`onSave(…, restoring)` → `saveArtifactEdit`, the person's line "J'ai restauré la version 1 de « … »."; masked by Hide
  like any edit): nothing is rewritten, every version stays in the list; a version already equal to the latest only
  shows the latest. Undo means "back to the version before the latest"; its toast offers "Rétablir" (the undone version
  back, again as a new version). The comparison (`artifacts/ui/version-compare.tsx`, `React.lazy`, a shimmer
  meanwhile) loads jsdiff 9.0.0 (BSD-3-Clause) through `artifacts/diff.ts` `compareVersions`: words for documents and
  slides (`diffWordsWithSpace`: the parts give back both versions exactly), lines for code and apps, table rows matched
  by content then paired as changed rows with their cells for sheets (through `parseTables`); computed in idle time
  (`whenIdle`), ≤ 200,000 characters and jsdiff's own 1.5 s limit, else "Trop long à comparer ici"; the person picks
  the two versions; additions `<ins>` (tinted, underlined), removals `<del>` (struck), a count of each, "identical"
  said. **Bundle**: chat first load 478.0 → 478.7 KB gzip (+0.7), shared chunk 228.0 KB unchanged; the comparison
  chunk with jsdiff 4.6 KB gzip, on demand. Tests: u:artifact-diff (5: identical, words with both sides rebuilt, lines,
  sheet rows and cells and a renamed column, too long); e:artifact-edit scenario D (edit by hand, ask the AI, undo,
  redo from the toast, restore version 1, compare by default and two chosen versions, Ctrl + Z, Word and PDF of the
  latest, reload) and phone width with reduced motion; csp (+1: a passage changed and two versions compared, nothing
  refused).
- *Extends*: `artifact-panel.tsx` ("Restaurer cette version" through the existing `onSave`; a comparison view),
  jsdiff loaded on demand (words for documents, lines for code, cells for sheets through `parseTables`).
- *Tests*: unit diff mapping; e2e scenario D (edit, ask the AI, restore, compare, export).
- *Performance*: computed on demand, size-capped (long documents compared in idle time); no cost on opening the panel.
- *Security*: none new (same content, same rights).

**16.4 — PowerPoint and HTML downloads** · CP-24, CP-43 · P1
- *State*: **done 2026-11-29**. `toPptx(title, slides)` in `exports/server/render.ts` with pptxgenjs 4.0.1 (MIT; loaded by
  a dynamic import on the first PowerPoint asked for, in `serverExternalPackages` since it requires Node's `fs` and
  `https` at run time; never in a browser bundle): one 16:9 slide per slide of the artifact (`slidesOf` →
  `markdownToBlocks`, so charts become tables and diagrams their source, as in Word and PDF), the first heading as the
  slide's title, paragraphs, bullets and numbered points with bold / italic / code runs, tables as PowerPoint tables
  (repeating their header when they continue on the next slides; a second table on a slide gets its own slide), code
  in Courier New; the body's size chosen from 20 down to 12 pt by an estimate of its lines (pptxgenjs' own "shrink"
  only acts once the file is edited); an empty deck still makes one slide with its title. `toHtml(title, blocks, lang)`:
  a document as one self-contained page — its text escaped (never the model's HTML), the page's own style, a meta
  policy `default-src 'none'; style-src 'unsafe-inline'; img-src data:` (no script at all) —; an app's page stays the
  16.1 one. The download route offers `pptx` for slides and `html` for documents (`DOWNLOADS` in the panel, the route's
  `ALLOWED`), a file that cannot be made answers `export_failed` (the panel says it was not prepared), and both download
  routes (artifacts and answers) count against a new per-person limit `export` (60 / min, no credits: no AI). Present
  mode: "Présenter" under the slide (`artifacts/ui/slides-presenter.tsx`, lazy, 2.5 KB raw): the slide over the whole
  screen (full screen where the browser allows it, else above the page), its text sized to the slide (container
  units), → ↓ Space Page Down / ← ↑ Page Up / Home / End, Escape (or leaving full screen) back to the panel on the slide
  reached with the focus on "Présenter"; it takes the keys before the page (the workspace stays open on a phone); the
  screen fades in, slides change at once. **Bundle**: chat first load 478.7 → 479.2 KB gzip (+0.5), shared chunk
  228.0 KB unchanged, pptxgenjs in no browser chunk. Tests: u:exports-slides (3: a package with one slide per slide,
  bullets, bold, numbers, a table, a diagram as its source, the deck's title; long slide → smaller type, empty deck; a
  document's page escaped, no script, its policy); i:artifact-downloads (4: PowerPoint and its name, a document's page,
  formats a kind does not offer, a non-participant, the per-person limit); e:artifact-edit 16.4 (PowerPoint read back
  with fflate, present by keyboard and back, a document's page).
- *Extends*: `exports/server/render.ts` (`toPptx` with pptxgenjs: titles, points, tables; in `serverExternalPackages`
  if it reads files at run time, as pdfkit), the download route (`pptx` for slides, `html` for HTML artifacts),
  `DOWNLOADS` in `artifact-panel.tsx`; a present mode for slides.
- *Tests*: unit (the file is a ZIP with N slides, read with fflate); e2e download.
- *Performance*: server CPU only, nothing in the browser bundle.
- *Security*: the file is built from the artifact read with the person's session (RLS), as today.

**16.5 and later (P2–P3)**: full screen, writing and coding shortcuts (CP-25), simple spreadsheet formulas (CP-19),
React preview (CP-21), animation previews (CP-28), an `artifacts` table for sharing, links and reuse (CP-27, additive
migration, isolation tests by company, client and group starting point), suggestions applied in one click (CP-26).

### Mission 17 — Multimodal and research

**17.1 — Read aloud** · CP-38 · P1
- *State*: **done 2026-11-30**. "Lire à voix haute" (a speaker icon) with each complete answer's actions
  (`message-item.tsx` `ReadAloud`): nothing is prepared before the click; then the answer's blocks are read from the
  same `markdownToBlocks` as its downloads (`exports/blocks.ts`, already in the first load: called there, not from the
  player's chunk — importing it from the chunk made the bundler split the Markdown group, +4.4 KB gzip measured) and the
  player `ui/read-aloud.tsx` is loaded (`React.lazy`, 2.9 KB gzip with `conversations/speech.ts`). `speech.ts` (pure):
  headings, paragraphs, list items and quotes are read, a table is announced ("Tableau de 2 lignes et 3 colonnes."),
  a code block too, citation marks ([S1], [W2], [A1]) left out, link addresses never read; sentences cut at their end
  (not after "M.", "etc.", "e.g." or inside "3.5"), a long one at its commas then at a space (≤ 220 characters);
  the answer's language from its common words (French or English; the person's language when it cannot tell); the
  voice: `localService === true` only, the person's region first (`navigator.language`), then the system default.
  The player (`speechSynthesis`, one utterance per sentence chained on `end`, a generation number so that a cancelled
  utterance's late callbacks are ignored): pause (the sentence is cancelled and said again on resume: browsers' own
  pause is unreliable with local voices), resume, stop, speed 0.75× / 1× / 1.25× / 1.5× / 2× (the sentence starts
  again at the new speed; kept in this browser), "3/12"; one answer at a time (starting another closes the first
  player); the keyboard goes to "Mettre en pause" when it starts and back to "Lire à voix haute" when it ends or is
  stopped; a status line says "Lecture à voix haute" / "Lecture en pause" (not each sentence: it would talk over the
  voice). **No voice on the device** for the answer's language → "Aucune voix française n'est installée sur cet
  appareil. Cendr n'utilise que les voix de l'appareil : une voix en ligne enverrait le texte à l'éditeur du
  navigateur…" and nothing is spoken (the network voices the browser lists are never used). Motion: `.motion-pop`
  for the player and the notice. Tests: u:read-aloud (7: blocks read and announced, artifacts and charts as their
  export, sentences and abbreviations, long sentences, language, voice choice never a network voice); e:read-aloud
  (3, `speechSynthesis` stubbed: nothing before the click, the French device voice and never the network one listed
  first, speed 1.5× kept, pause / resume / stop with the focus back, read to the end, one answer at a time, a device
  with only a network voice gets the message). Not done: natural voices (CP-41, the founder's decision §3), reading
  while the answer is still being written, highlighting the sentence being read.
- *Extends*: `conversations/ui/message-item.tsx` (a button with the answer's actions), a small speech helper (on-device
  voices only: `localService`; the answer's language; sentence chunks; pause / stop / speed), the text from
  `exports/blocks.ts`.
- *Tests*: unit text extraction and chunking; e2e with `speechSynthesis` stubbed (states, stop, no voice available →
  a clear message, never a network voice).
- *Performance*: no work until clicked; < 3 KB.
- *Security*: nothing leaves the device; a voice that is not on the device is never used silently (it may send the text
  to the browser's maker).

**17.2 — Scheduled tasks from the chat** · CP-44 · P1
- *Extends*: a rule-based detector beside `images/intent.ts` (FR/EN: "chaque lundi", "tous les jours à 8 h", "every
  Friday"); a "Planifier" card (time in the company's time zone, the request, the model, where the result goes);
  workflow creation through the existing engine (`workflows/server/actions.ts`, `nodes.ts`); a new step "post the
  result into a conversation" (`workflows/nodes.ts`, `steps.ts`, `run-data.ts`, writing like
  `conversations/server/assistant-writer.ts` with the actor's rights); "1 tâche planifiée" in the conversation header.
- *Tests*: unit detector; integration (created with the person's rights; posting respects conversation access — a
  participant who left stops receiving; company isolation in `workflow-isolation.test.ts`); e2e (create from the chat,
  "Lancer un test" posts into the conversation).
- *Performance*: nothing added to ordinary turns (a regular expression).
- *Security*: runs as its actor (Mission 06's run data door); Hide's masker in `runAI`; approvals for sensitive steps;
  the `workflow_run` rate limit. *Blocker*: the 1-minute clock in production; until then the card says the time is
  approximate (the heartbeat's `lag_ms` shows by how much).
- **Done 2026-11-30** (docs/WORKFLOWS.md "From the chat"; migration `20261130010001_chat_workflows.sql`, additive):
  - *Detector* `workflows/schedule-intent.ts`: rules only (hourly, daily — "le matin" 08:00, "le soir" 18:00 —, Monday
    to Friday, weekly on a day; "à 8 h", "à 17 h 30", "at 5:30 pm", "à midi"); it needs a request, and leaves out
    questions about how to do it, "chaque fois que…", "tous les jours fériés", "le lundi de Pâques" in a sentence,
    "On Friday" (one Friday). Monthly and yearly: not understood (the trigger has no such frequency).
  - *In the chat*: `schedule-offer.tsx` is the only part in the first load (one regular expression on the person's
    last message, after the answer); a match loads the detector and the card. A short line ("Répéter cette demande
    chaque lundi à 08:00 ?"), then the card: when (Paris time — the company's time zone is the app's, Europe/Paris —
    and the next run), the request, the model, where the result goes (and how many others read it), the credits per
    run (estimate), the approximate time ("dernier retard mesuré : 2 min", or "l'horloge ne tourne pas encore sur ce
    site"). Keyboard: the card's first field takes the focus, then "Lancer un test" once scheduled.
  - *Creation*: `scheduleFromChatAction`, with the person's session (a participant who may write; not a reader): a
    personal workflow turned on through the editor's own Play (`server/activation.ts`, shared). No warning to confirm:
    it reads nothing of its author's own and writes nothing outside.
  - *"Publier dans une conversation"*: an action (`testRuns`: a test posts for real, marked "Test"), Cendr's own
    capability `cendr.conversation_post` (no sensitivity); written as an assistant answer with the label of the model
    that wrote it; the actor's rights checked in SQL before Hide prepares anything and again at the insert
    (`workflow_post_target`, `workflow_post_message`): a participant who left, was removed or handed the conversation
    over stops receiving at once. The text is masked with the conversation's own placeholders for later models. A
    workflow that reads its author's own data posts only where they are alone (`shared_private`, also refused in SQL).
  - *Header*: "1 tâche planifiée" (`workflows.conversation_id`, written at Play; the person's own active tasks only).
    A result arriving while the page is open comes by real time, also when one is alone (only workflow messages).
  - *Tests*: u:workflows-chat (detector FR/EN and false positives, graph, step, estimate); i:workflow-chat (created
    with the person's rights, the post masked for later models, a reader and a stranger refused, a participant who
    left stops receiving, the group rule, a test marked "Test", the header), workflow-isolation (never another
    company's conversation, nothing prepared for it); e:workflows-chat ("Lancer un test" posts into the conversation).
  - *Performance*: `/chat` first load +640 B gzip (PERFORMANCE_BASELINE §7.16); nothing added to a turn.

**17.3 — A workflow from the conversation** · CP-45 · P1
- *Extends*: the chat's "…" menu; an empty workflow created, then `workflows/server/copilot.ts` given a brief built
  from the conversation's window (`conversations/server/transcript.ts`), masked by Hide and wrapped with `asData`.
- *Tests*: integration (the copilot receives masked, delimited text); e2e (from the chat to a proposed graph).
- *Performance*: the copilot already runs in the background of the editor.
- *Security*: a new data flow (conversation → the copilot's model): a row in docs/SECURITY.md §2; the copilot's rate
  limit applies.
- **Done 2026-11-30**: "⋯" → "Créer un workflow à partir de cette conversation" (`workflowFromConversationAction`: an
  empty personal workflow named after the conversation); the editor opens with `?from=` and the docked copilot starts
  at once (the address then forgets it). Our server builds the brief: the last 12,000 characters read with the
  person's session (only what they see), as the models received them, masked again by Hide with the conversation's
  placeholders (the title too), delimited as data after the JSON with `DATA_RULE`; what the copilot writes gets the
  real values back. Without Hide's key, nothing is sent. The simulated provider proposes the request done again and
  posted back into the conversation. Tests: i:workflow-chat (masked, delimited, only what the person sees — a
  participant who joined later gives only what follows —, a stranger gets "not found"); e:workflows-chat (from the
  chat to a proposed graph). SECURITY.md §2 "Workflow from a conversation".

**17.4 — Deep research** · CP-35 · P1
- *State*: **done 2026-11-30, blocked for real providers** (keys: §3 point 1). **Entry**: "Recherche approfondie" in the
  "+" menu (`chat-composer.tsx`: a mode like Image, its pill, the question's placeholder; it fetches the dialog's and
  the progress's chunks when chosen); sending the question opens the plan's dialog instead of posting. **Plan**:
  `planResearchAction` (`research/server/actions.ts`): the person's limit `research`, the conversation by RLS, web
  search on for the company, the engine's gate (`gateModelCall`: the person's choice, Auto routed, the credits), then
  the question masked by Hide on our server (the composer's modes, the person's blurred values, the conversation's
  placeholders) and given to the light model of the chosen provider (`lightModelOf`: its `fast` model, else the chosen
  one) with `RESEARCH_PLAN_SYSTEM` (JSON: a title and 3–5 searches); `parseResearchPlan` reads JSON, a list or numbered
  lines (never empty: the question itself); the plan comes back with the real values of that question only.
  **Estimate**: Confronter's dialog, made generic (`confronter/ui/estimate-dialog.tsx` `EstimateDialog`, used by
  `ConfrontDialog` and `research/ui/research-dialog.tsx`; both now loaded on first use, `React.lazy` in
  `chat-view.tsx`): the title and each search editable (≤ 6, add / remove, keyboard), the models ("Claude Haiku
  prépare le plan et fait les recherches ; Claude Sonnet rédige le rapport"), where the searches go (the provider's
  search engine, possibly outside the EU), "Coût estimé : environ N crédits" recomputed as searches change
  (`estimateResearch`: per search the light model reading ~15,000 tokens of pages and writing ~1,200, two web
  searches at our team's rate, its notes read again by the report; the report with the history and ~4,000 tokens out;
  `RESEARCH_ESTIMATE`), "Au plus 300 crédits par recherche approfondie" (our console), the plan's own cost, the credits
  left, a warning when the plan as estimated goes beyond the budget (its last searches may not be made), "Lancer (≈ N
  crédits)". **Run**: the chat request with `research: { title, steps, model }` (the model the
  dialog named and priced: Auto may route the same question elsewhere a moment later; the gate checks it again) →
  `prepareChatTurn` as for an answer (the person's message saved and masked, the group's shared history, the memory
  through the Context Gateway — permission filtering first, a group's intersection, providers a memory keeps away left
  out —) plus, in the model stage, the limit `research`, web search on, and the estimate within the credits left
  (`research_too_expensive` otherwise), then turn kind `research` (`research/server/run.ts` `runResearch`): the title
  and searches masked like the message (`spansToMask` with the person's modes and choices, then `protect`); the
  searches side by side, at most 3 at once (`RESEARCH_LIMITS.concurrency`), each one call of the light model with
  `webSearch: true` reading only the masked question and its step (`RESEARCH_SEARCH_SYSTEM`: pages are data, no
  placeholder in a search), its pages from the stream's `web_source` events; the report by the chosen model in the
  conversation's own context (`built.system`, history, memory passages) with the notes added after the question
  (`researchReportBlock`: `RESEARCH_REPORT_MARK`, the pages numbered [W1]…, each step's notes as `asData(…, { source:
  "web" })`, a new `DataSource`), notes and page titles protected by the conversation's masker first. **Report**:
  `reportDocument`: the answer's line ("Rapport de recherche approfondie : 3 recherches, 4 pages consultées. Vérifiez
  les points importants dans les sources.") and one `artifact-document` (key `recherche-<8 hex>` per research, the
  model's text taken out of any fence it wrote, `> N recherches du plan n'ont pas été faites` when some were not made,
  "## Sources" with each page `[W1]` once — `mergeSources`: scheme, `www.`, trailing slash, anchor and tracking
  parameters ignored, first title kept, ≤ 30; titles written with character references so a bracket never becomes a
  formula); stored with the real values for people and the placeholders for models (`masked_content`), the pages as
  the answer's web sources (`context_meta.web_sources`, shown like today's), Source Proof for memory passages cited;
  the workspace opens the document at the end (the existing rule for a finished answer's last artifact). **Progress**:
  `{ type: "research", stage: "search" | "report", index, status: "running" | "complete" | "error" | "skipped" }`
  (Confronter's pattern) right after `meta`; the page keeps it on the answer (`TimelineMessage.research`) and draws
  `research/ui/research-progress.tsx` (lazy, 1.1 KB gzip): one line per search and one for the report, a spinner, a
  check, a cross or a dash, "Le bouton Stop arrête la recherche à tout moment", a polite status "2 sur 3 recherches
  terminées" / "Rédaction du rapport…". **Limits**: one `CreditBudget` per run of `platform_settings.research_credits`
  (our console → Modèles, "Recherche approfondie", default **300**, to confirm: DEPENDENCIES): a search starts only
  while the budget still holds it, the searches already running and the report's estimate (else `skipped`), every call
  through the engine's budget (refused or capped); no search done → `research_budget` or the provider's code; the
  report refused → `research_budget`. One deadline: the chat route's 270 s (`CALL_TIMEOUT_MS.answer`), searches started
  only until 90 s before it (`REPORT_MS`), each search's timeout to that point. Stop: the flag read every second aborts
  every call; the answer is "stopped", nothing more is charged than what ran (estimated when a call was cut). One usage
  row per call, feature `research` (migration `20261130410001_deep_research.sql`: the setting, `platform_set_research_rate`
  — platform admins only, logged —, the feature). No failover between providers during a research; nothing learned into
  client memory from it (web content, not the person's facts). **Simulated provider**: "Task: plan a web research." →
  a title and three searches from the question as received; "Task: search the web for one research step." → one web
  search, two pages (one shared by every step), notes quoting the step as received ("[[slow]]" in a step: ~6 s);
  "[Deep research: write the report]" → a report citing [W1]… and [S1] when memory was given. **Measures**
  (PERFORMANCE_BASELINE §7.15): chat first load +132 B gzip for both steps (Confronter's dialog now on demand), the
  first progress line 125–257 ms after "Lancer" (5 runs, load 2–4) (time-to-first-token budget 300 ms), ordinary turns unchanged.
  Tests: u:research (13), i:research (13: one usage row per call, Hide on every search, the budget stopping searches and holding nothing, `blocked_providers`, the limit, a group's intersection, the model the plan named, the console setting, web search off), e:research (3: plan by keyboard → estimate → progress → report in the workspace → PDF → reload; Stop; phone width, dark, reduced motion). Not done: research longer than the route's 300 s (Mission 21's
  engine), "create from this report" (CP-36), connected apps as sources (CP-48), a research model's own reasoning
  parameters, real providers.
- *Extends*: the "+" menu; a research turn kind in `chat-service.ts` (plan by a light model of the chosen provider,
  shown and editable; the estimate dialog of `confronter/ui/confront-dialog.tsx`; searches side by side, at most 3 at
  once, through `callModel({ webSearch: true })`; synthesis into an `artifact-document`; web sources stored as today),
  progress events in `stream-events.ts` (Confronter's progress pattern), `CreditBudget` for the run, one deadline
  inside the chat route's 300 s (longer research later on the execution engine of Mission 21, not a second runner);
  memory passages optional, through the Context Gateway (permission filtering first).
- *Tests*: unit plan and merge; integration (one usage row per call, the budget stops the run, a query never holds a
  value Hide protects, `blocked_providers` respected when memory is used); e2e with the simulated provider (plan →
  progress → report → PDF).
- *Performance*: the interface never waits (progress streamed, Stop works); the first progress line within the time to
  first token budget.
- *Security*: queries come from masked text (rule already in `WEB_SEARCH_RULES`); pages are data (`untrusted.ts`);
  a rate limit for research. *Blocker*: real keys to try it for real.

**17.5 — Code execution and data analysis (after the founder's choice)** · CP-37 · P1
- *Extends*: the registry (a runnable ` ```python ` block with "Exécuter"); recommended option: the sandboxed frame of
  16.1 with a worker started inside it, Pyodide served from our vendor route (never a CDN); the page fetches the
  attachment with the person's session and transfers the bytes; outputs (text, tables → a sheet artifact, PNG charts)
  shown under the block; "Envoyer le résultat à l'IA" posts them (14.2).
- *Tests*: unit (block detection, output caps); e2e (a pandas mean on a CSV attachment; the frame cannot fetch; an
  endless loop is stopped by the time limit).
- *Performance*: Pyodide (several MB with numpy and pandas) loads only on the first "Exécuter", then from the cache; the
  worker keeps the conversation responsive (interactions within budget while it computes); the worker ends when the
  frame closes.
- *Security*: opaque origin, no network, `'wasm-unsafe-eval'` only in the frame's policy, time and output limits;
  results sent back are masked by Hide. A worker started from our own origin is rejected: Python could reach our API
  through JavaScript.

**17.6 and later (P2–P3)**: voice conversation turn by turn (CP-39) and natural voices (CP-41, `callMedia` kind
"speech", credits from our console, a SECURITY.md row); OCR in a background worker so Hide can mask image text (CP-33);
a second image provider (CP-29) and area editing (CP-30); "create from this report" (CP-36).

## 3. What needs the founder (plain words)

1. **Real AI access.** Credit on OpenAI, a Claude key with its web search switched on, a Gemini key (already in
   DEPENDENCIES #1–3). Without them, web search, deep research, images and natural voices can only be tested with our
   simulated AI.
2. **Running code (data analysis).** Three choices: (a) free — the code runs on the employee's own computer, inside a
   locked box in the browser; its main component (Pyodide) has a licence (MPL-2.0) outside our usual list, so it needs
   your agreement, ideally after a quick look by a lawyer; (b) a paid hosted service, which must be in the EU (rule of
   CLAUDE.md §8); (c) our own render server, once it is hosted (DEPENDENCIES #9). Recommendation: (a) first.
3. **Reading aloud.** Built (17.1) with the free voices of the computer (quality depends on the device, nothing leaves
   it; without a voice installed, Cendr says so). Later, natural voices from OpenAI, paid in credits: decide whether
   protected values (names, IBANs) are read out — then they reach OpenAI — or replaced by neutral words.
4. **Deep research.** Built (17.4). Its price is a **budget per research**, set in our console (Modèles → "Recherche
   approfondie"); **default 300 credits, to confirm** (room for six searches and a report with Claude's or Gemini's
   models at today's rates — about 120 credits for three searches with a balanced model —; each call is still charged
   at its own rate and the dialog shows the estimate before running; with ChatGPT's most advanced model a plan can go
   beyond 300, and the dialog then says its last searches may not be made). It uses each AI's own search: no new supplier; the searches
   may be processed outside the EU. A dedicated search service could come later (paid; EU processing to check).
5. **Scheduled tasks.** Built (2026-11-30): they run on the workflows' clock, every 5 minutes at best, so the card says
   the time is approximate. For on-the-minute tasks, the reliable 1-minute clock (Vercel Pro or Supabase's scheduler:
   DEPENDENCIES, "Workflows' 1-minute clock"); in production the clock itself still needs its settings (#5). An
   e-mail sender if results should also arrive by e-mail (#8).
6. **Maps** (low priority). Free simple maps without streets, or street maps from a paid map provider.
7. **Created apps' address** (optional, later). Our own site is enough with the protections above; big products put
   created apps on a separate web address for extra safety — a small yearly domain cost, to decide later.

## 4. Sources

Searched on 2026-11-29. [A1] was read in full; the others were read through search results (see "How this was
checked").

**OpenAI (ChatGPT)**
- [O1] Canvas — https://help.openai.com/en/articles/9930697-what-is-the-canvas-feature-in-chatgpt-and-how-do-i-use-it
- [O2] Writing blocks and code blocks (Preview for HTML / React, Run for Python) — https://help.openai.com/en/articles/20001246-working-with-writing-blocks-and-code-blocks-in-chatgpt
- [O3] Data analysis (Python notebook, files, interactive charts, limits on scans) — https://help.openai.com/en/articles/8437071-data-analysis-with-chatgpt
- [O4] Deep research — https://help.openai.com/en/articles/10500283
- [O5] Images (create, edit with a selection) — https://help.openai.com/en/articles/9055440-editing-your-images-with-chatgpt-images · https://help.openai.com/en/articles/11084440-images-in-chatgpt
- [O6] Voice — https://help.openai.com/en/articles/8400625-voice-mode-faq · [O6b] Read Aloud — https://www.tomsguide.com/ai/chatgpt/now-chatgpt-can-read-its-replies-out-loud-heres-how
- [O7] Scheduled tasks — https://help.openai.com/articles/10291617-tasks-in-chatgpt
- [O8] Search, with a map for local results — https://help.openai.com/en/articles/9237897-chatgpt-search
- [O9] Study mode — https://openai.com/index/chatgpt-study-mode/ · [O9b] Flashcards — https://techradar.com/ai-platforms-assistants/i-thought-i-knew-dinosaurs-until-i-tried-chatgpts-new-flashcards-turns-out-i-had-a-lot-to-learn
- [O10] Documents, spreadsheets, presentations, Sites — https://openai.com/index/chatgpt-for-your-most-ambitious-work/ · https://help-lb.openai.com/en/articles/20001278-creating-and-editing-documents-spreadsheets-and-presentations-with-chatgpt-work
- [O11] Projects — https://intercom.help/openai/en/articles/10169521-projects-in-chatgpt · capabilities overview (custom GPTs) — https://help.openai.com/en/articles/9260256
- [O12] Math delimiters (community) — https://community.openai.com/t/new-feature-properly-shown-mathematical-equations/73833

**Anthropic (Claude)**
- [A1] Artifacts (types, templates, editing, sharing, storage, exports; page "updated this week") — https://support.claude.com/en/articles/9487310-what-are-artifacts-and-how-do-i-use-them
- [A2] Interactive charts, diagrams and visualizations in the chat (March 2026) — https://claude.com/blog/claude-builds-visuals
- [A3] Create and edit files (Excel, PowerPoint, Word, PDF; code execution) — https://support.claude.com/en/articles/12111783-create-and-edit-files-with-claude
- [A4] Research — https://support.claude.com/en/articles/11088861-using-research-on-claude · [A4b] Web search — https://support.claude.com/en/articles/10684626
- [A5] Voice mode and dictation — https://support.claude.com/en/articles/11101966-use-voice-mode · https://claude.com/resources/tutorials/how-to-choose-between-voice-mode-and-dictation
- [A6] Scheduled recurring tasks — https://support.claude.com/en/articles/13854387-schedule-recurring-tasks-in-claude-cowork
- [A7] A skill made through conversation — https://support.claude.com/en/articles/12599426-how-to-create-a-skill-with-claude-through-conversation
- [A8] LaTeX rendering — https://alternativeto.net/news/2024/8/anthropicai-introduces-latex-rendering-in-claude

**Google (Gemini)**
- [G1] Canvas (create from a document: Audio Overview, quiz, infographic, web page) — https://support.google.com/gemini/answer/16047321?hl=en
- [G2] Deep Research (export to Docs, Create menu) — https://support.google.com/gemini/answer/15719111
- [G3] Canvas and Audio Overview launch — https://blog.google/products/gemini/gemini-collaboration-features/
- [G4] Generate and edit images — https://support.google.com/gemini/answer/14286560
- [G5] Live (voice, camera, screen) — https://support.google.com/gemini/answer/15274899
- [G6] Scheduled actions — https://support.google.com/gemini/answer/16316416?hl=en-GB · https://blog.google/products/gemini/scheduled-actions-gemini-app/
- [G7] Study tools (quizzes, guided learning) — https://blog.google/products-and-platforms/products/gemini/new-gemini-tools-students-august-2025/ · [G7b] Flashcards — https://workspaceupdates.googleblog.com/2025/10/flashcards-in-gemini-are-now-available.html
- [G8] Gems — https://blog.google/products/gemini/google-gems-tips/ · https://blog.google/products/gemini/sharing-gems/
- [G9] Generative interfaces: dynamic view and visual layout — https://research.google/blog/generative-ui-a-rich-custom-visual-interactive-user-experience-for-any-prompt/

**Perplexity**
- [P1] Labs (reports, spreadsheets, dashboards, simple apps) — https://perplexity.ai/hub/blog/introducing-perplexity-labs · https://techcrunch.com/2025/05/29/perplexitys-new-tool-can-generate-spreadsheets-dashboards-and-more/
- [P2] Features (voice mode, file uploads, Deep Research) — https://www.perplexity.ai/help-center/en/collections/18799290-features · [P2b] Files and images — https://intercom.help/perplexity-ai/en/articles/10354939-what-s-the-difference-between-typing-a-question-and-uploading-a-file-or-image · [P2c] Images — https://intercom.help/perplexity-ai/en/articles/10354944-can-perplexity-generate-images
- [P3] Scheduled tasks — https://testingcatalog.com/perplexity-adds-scheduled-tasks-feature-for-pro-and-enterprise-users
- [P4] Spaces — https://intercom.help/perplexity-ai/en/articles/10352961-what-are-spaces

**Langdock**
- [L1] Feature overview (agents, skills, integrations) — https://docs.langdock.com/en/using-langdock/resources/feature-overview
- [L2] Chat capabilities (deep research, data analysis, images, file creation incl. Excel and PowerPoint) — https://docs.langdock.com/product/chat-tools
- [L3] Document Editor (PDF / Word export) — https://docs.langdock.com/en/using-langdock/chat/document-editor
- [L4] Data analysis — https://docs.langdock.com/en/using-langdock/guides/data-analysis.md
