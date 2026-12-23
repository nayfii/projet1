# Status

Last update: Studio, the rebuilt Scale — Overview, Tasks, Roadmap, Knowledge (2026-11-11).
Legend: **done** · **partial** · **not started** · **known issue**

---

## 4.1 Multi-model chat
| Feature | Status |
|---|---|
| Provider interface (one adapter per provider) | **done** (Step 2): `src/modules/providers/types.ts`, adapters wrap the Vercel AI SDK v7; stateless (OpenAI `store: false`), fixed provider URLs |
| OpenAI adapter | **done and tested with the real API** (GPT-6 Luna). GPT-6.1 Sol is refused by OpenAI on the current account ("no credits remaining", see Known issues) |
| Anthropic adapter | **done, not tested with the real API**: no Anthropic key in this environment (unit-tested through the shared adapter code) |
| Google (Gemini) adapter | **done, not tested with the real API**: no Gemini key in this environment |
| Streaming | **done**: NDJSON stream from `POST /api/chat`; the answer keeps being written and saved if the browser reloads or closes; the Stop button stops it on the server, even when clicked before the first word (fixed in Step 3) |
| Clean errors (missing key, invalid key, rate limit, provider out of credit, provider down, unknown model, too long, content filter) | **done**: translated, model-specific messages with "Try with another model"; provider error bodies are never logged or shown |
| Markdown rendering | **done** (raw HTML never rendered; code blocks with copy) |
| Persistent history | **done** |
| Search across conversations | **done**: full text, accent-insensitive (`search_conversations`), highlighted excerpts, Ctrl K; only conversations the user takes part in |
| Organisation by client | **done**: link a conversation to a client (header), client name in the sidebar, conversations listed on the client page, "New conversation" from a client |
| Copy / regenerate | **done**: copy (Markdown), regenerate, regenerate with another model; the replaced answer is hidden from the timeline and from the AI context |
| File attachments | **done**: PDF, DOCX, XLSX, CSV, TXT, MD (text extracted on our server, 40,000 characters max per file, "partly read" shown) and PNG/JPEG/WEBP/GIF images (sent to the model as images). 10 MB and 5 files per message. Private storage bucket. No OCR: scanned PDFs have no text (the user is warned) |
| Clear model labels | **done**: "Claude · Sonnet 5.5" on every answer, with a muted per-provider colour; tiers (Fast / Balanced / Most capable) in the picker |
| Switch model mid-conversation ("Continue with Claude") | **done**: the platform rebuilds the same context for any model (single context builder, unit test); each answer's header names its model (the "Continued with…" banner was removed on 2026-11-06) |
| Auto mode (Smart Router) with one-line reason | **done** (rule-based v1): classifies quick / writing / analysis / code / long content / image (French and English cues), picks among allowed and configured models by tier, strengths and cost; shows e.g. "Auto: writing, quality first" |
| Company admin: allowed models and default model | **done** (`/admin/models`, "models" scope): allowed models, default model, Auto on/off; enforced by the server and in SQL |
| AI Clarification (system prompt behaviour) | **done**: rules in `src/modules/conversations/system-prompt.ts`; observed with the real GPT-6 Luna (asked "Which client and which service…?" before drafting a proposal) |

## 4.2 Two memories and Source Proof
| Feature | Status |
|---|---|
| Company memory | **done** (Step 3): one per company, created automatically; `/memory` → "Mémoire de l'entreprise" |
| Client memory (one per client) | **done**: created with each client; reached from `/memory` or from the client page |
| Client visibility Open / Restricted | **done** (Step 1) |
| Client assignments | **done** (Step 1) |
| Permission categories (read / write per memory) | **done** (`/admin/permissions`, "permissions" scope): automatic groups "Tout le monde" and "Direction", custom groups (e.g. "Finance") with members, read / write per memory. Enforced in SQL (`private.user_space_right`); a restricted client's memory also requires access to the client |
| Deliberate memory entries (from chat, document, approved AI suggestion) | **done**: "Nouvelle entrée"; "Enregistrer en mémoire" on any message (reread and edit before saving); "Proposer des entrées de mémoire" in a conversation (the AI proposes, the person approves, edits or rejects each one); documents uploaded to a memory. Nothing is captured silently |
| Entries editable / deletable, with source, author, date | **done**: source shown on each entry (manual, from a conversation, approved AI suggestion, general learning), author, date, "edited by"; edit and delete for people who can write; activity log entries (no content) |
| Promotion of general learnings to company memory (AI proposes, human approves) | **done**: "Proposer pour la mémoire de l'entreprise" on a client entry; the AI rewrites it without client details, or proposes nothing; the proposal waits in the company memory's Suggestions tab, visible only to people who can write there, who approve (after editing if needed) or reject |
| Document upload: PDF, DOCX, TXT, MD, CSV, XLSX | **done**: up to 20 MB; read on our server; status shown (reading, ready with number of passages, partly read, no readable text, failed); original downloadable; also available at the onboarding "first document" step. No OCR: scanned PDFs have no text |
| Chunking + embeddings (pgvector) | **done**: passages of about 1,100 characters with overlap, exact position and page kept; embeddings `vector(1536)` with an HNSW index; embeddings provider configurable (OpenAI `text-embedding-3-small` by default, or Google). **Tested with simulated embeddings only**: the current OpenAI account refuses embeddings (see Known issues) |
| Permission-filtered retrieval | **done**: hybrid search (meaning + exact words, `match_memory`) only inside the memories the user may read, computed on the server, then re-checked row by row by RLS. If embeddings are unavailable, search falls back to exact words and the document shows "Recherche par mots uniquement" |
| Source Proof (document / entry, exact passage, date, clickable) | **done**: numbered citations in the answer, "Sources" cards under it (title, origin, page, date); a click opens the exact passage, then the document with the passage highlighted, or the entry in its memory. Stored per answer; hidden from anyone who later loses access to that memory |
| "I don't know" when memory does not support an internal rule | **done** (system prompt rule, `KNOWLEDGE_RULES`); not yet observed with a real model (simulated provider only for memory questions) |

## 4.3 Hide
| Feature | Status |
|---|---|
| Mode control above the input (Automatic, Documents, Manual, combinable) | **done, redesigned with the founder** (clickable mock-up validated): one "Masquage auto" switch in the input's toolbar (on by default); what looks sensitive is **red** (the AI would see it), a click strikes it through in **green** (protected) and back; a bar above the input says what is protected or still visible, with "Tout protéger". Documents follow the same rule; Manual is no longer a separate mode (the click always works) |
| Automatic mode (typed message) | **done**: detected items arrive green (protected); a click leaves one visible (red) and stays in automatic mode. Detection on our server while typing and again at send time (the server decides, never the browser); only the company's categories are highlighted |
| Documents mode (attachments) | **done**: the file chip says "3 protégés" or "2 à vérifier"; a click opens a preview of the file's text with the same red / green click. Memory passages are masked when auto-protect is on. **Images cannot be masked** ("image non masquable" on the chip) |
| Manual mode (red highlights, click to blur, free selection) | **done**: with auto-protect off everything detected arrives red, a click protects it, "Protéger « … »" protects any selected passage, and red items are confirmed before sending ("Protéger et envoyer" / "Envoyer tel quel"); the check waits for detection of the exact text being sent. The sent message shows protected values struck in green |
| Pattern detection with checksums (IBAN, cards, emails, phones, amounts) | **done**: IBAN with country length + mod 97, cards with Luhn and card prefixes, emails, phones with libphonenumber (French, British, American formats + any international number), amounts in French and English formats |
| Company lists (client names, employee names, custom terms) | **done**: ignoring accents and case (a term with a very short word, like "Client A", must match its capitals so "le client a payé" is not masked); a restricted client is masked for people without access as a plain "sensitive term", so its existence is not revealed |
| Local NER for person names | **done, as a local library plus rules** (not a machine-learning model): compromise (English names, MIT licence) + French rules (titles M./Mme/Maître…, a list of about 600 common French and English first names, capitalised surnames, particles, surnames in capitals) + employees' names. Nothing leaves our servers for detection. Recall is imperfect: uncommon names without a title can be missed |
| Reversible pseudonymisation, server-side mapping per conversation | **done**: stable placeholders per conversation ([IBAN_1], [CLIENT_1]…), values encrypted with AES-256-GCM in `hide_mappings` (no user can read the table), real values put back while the answer streams. The person can open "Voir ce que l'IA a reçu" under each message. Verified with the real GPT-6 Luna: it keeps placeholders exactly |
| Admin settings: default mode, custom sensitive terms | **done** (`/admin/hide`, "hide" scope): "Masquage automatique par défaut" (on by default), categories it protects (amounts off by default), custom terms (client, project, file, other), visible to Hide admins only |
| Metadata-only masking event logging | **done**: one activity-log entry per message with masking (counts per category, modes); custom terms are logged by category, never by value |

## 4.4 Collaboration
| Feature | Status |
|---|---|
| Group conversation ("Add" button) | **done** (Step 5): "Ajouter" in the conversation header invites active colleagues (only those with access to the conversation's client). Any participant can invite and leave; the person responsible transfers instead of leaving. A group conversation cannot be linked to a client one of its participants cannot access |
| Real-time updates, presence, authorship | **done**: messages and answers appear live for everyone (Supabase Realtime, RLS applies to each person); avatars with a green dot for who is here; "Nathalie écrit…"; colleagues' messages on the left with their name; a conversation appears in the sidebar as soon as someone adds you |
| AI answers only when mentioned (@Claude, @ChatGPT, @Gemini, @AI) | **done**: "@" opens a menu (@IA = the selected model or Auto, @Claude, @ChatGPT, @Gemini, only allowed providers; keyboard or click); without a mention the message is simply posted, at no cost. The mention is decided on the server. Hide never masks the mention itself |
| History on join (from arrival by default) + "Share history" selector | **done**: by default "À partir de maintenant"; or "Toute la conversation"; or a chosen message on a timeline. Nobody can share more than they see. Enforced in SQL for messages, files, cited sources, stored files and search. **The conversation's title is visible to everyone who joins** (the dialog shows it, with a hint to rename); with Hide on it keeps placeholders, never the protected values (2026-11-29) |
| AI context = history visible to all + intersection of permissions, with indicator | **done**: the AI gets only the messages every current participant can see and only the memories all of them may read (`conversation_shared_spaces`); "Contexte limité à ce que tout le monde ici peut voir" under the answer when that removed something. Placeholders are restored only if the model was shown them |
| Conversation transfer (ownership change, logged) | **done, changed at Step 12 (CLAUDE.md §11): a transfer forks the conversation.** "Transférer…" (person responsible only); the recipient gets the conversation with its whole history and continues it; the sender keeps a private copy of everything written up to the transfer (files and Hide values copied too) and lands in it; neither sees the other's branch afterwards; other participants stay on the original; logged without content |
| Smart Handover (conversation, restricted client, project) | **done for conversations and restricted clients** (no "project" object, open question 2): the AI drafts summary, decisions, useful documents, remaining tasks and next actions (through Hide, real values restored for the recipient); the recipient finds it at the top of the conversation or client page and can edit it; only the recipient can read it. If the AI fails, the transfer still happens and the recipient writes the file. **Before sharing history or transferring, the app warns when the shared messages cite a memory the recipient cannot read** ("Ajouter quand même" / "Transférer quand même") |
| Client transfer (restricted client) | **done**: "Transférer ce client" on the client page for an assigned employee; the assignment and the sender's conversations about that client move to the recipient (open question 3), the sender loses all access; logged |
| Who Can Help (expertise, suggestions, invite button, opt-out) | **done**: colleagues with declared expertise who did not opt out are listed to the AI (names masked by Hide); when the answer names one, an "Inviter Nathalie Durand" button opens the Add dialog with her preselected. Never based on private conversations; people already in the conversation are not suggested. With a real model the suggestion depends on the model following the rule (tested with the simulated provider only) |

## 4.5 Confronter
| Feature | Status |
|---|---|
| Parallel answers from allowed models | **done** (Step 6): a "Confronter" button on every question and answer; one model per allowed and configured provider (ChatGPT, Claude, Gemini, balanced tier first), at least two needed; all answer in parallel with the same context. **Tested with the simulated provider only**: the current OpenAI account refuses GPT-6.1 Sol and there are no Claude or Gemini keys, so a real confrontation is not possible yet |
| Cross-critique | **done**: each model critiques the others' answers (errors, weak reasoning, claims to check) |
| Synthesis (agreements, divergences, errors, claims to verify, recommended answer) | **done**: written by the model of the company default's provider; shown as four short lists and the recommended answer, with tabs for the answers and the critiques; live progress while it runs; saved with the conversation, visible live to the other participants of a group conversation. The recommended answer becomes the conversation's answer (copy, save to memory, Source Proof) |
| Hide + permission rules applied | **done**: same path as a normal answer (Hide masking and restoring, permission-filtered memory, group rules); the critiques and the synthesis only see what the models wrote |
| Credit cost shown before running, counted against quota | **done**: the confirmation shows the models, the judge, the estimated credits, "about N times a normal question" and the credits left; refused before any call if the quota is blocked or too low; every call is charged as "confronter" with real token counts |

## 4.6 Turn into a tool
| Feature | Status |
|---|---|
| Extraction of a tool from a conversation | **done** (Step 6): conversation menu "…" → "Transformer en outil"; the AI drafts name, description, department, form fields, instructions, output format and memory scope from the conversation as the models saw it (Hide placeholders kept); a warning if the draft still contains something specific to the conversation |
| Review and edit by the creator | **done**: full editor (fields with type and "required", instructions, model, memory used, result format, attached files allowed); the creator can edit or delete it later from its page |
| Visibility: me / team / company | **done**: "Moi seul(e)", "Mon équipe" (needs a team: Administration → Employees now has a Team field), "Toute l'entreprise". Personal tools stay invisible to everyone else, Owner included |
| Company-wide publication with Admin approval | **done**: waits in Administration → Agents et outils until an Owner or an Admin with the "agents" scope approves or rejects it; published directly when its creator may approve; editing an approved tool asks for approval again |
| Tools run as a simple form from the library | **done**: the form starts a conversation whose first message is the filled form; the tool's instructions (masked by Hide when auto-protect is on), models, memory scope, output format and attachment rule apply; it then continues as a normal conversation. A "client" field offers only the person's clients and links the conversation to it |

## 4.7 Agent library by department
| Feature | Status |
|---|---|
| Shared agent/tool framework | **done** (Step 6): one `agents` table for tools and built-in agents (instructions, form, allowed models, capabilities, memory scope, output format, visibility, roles); every write goes through checked SQL functions; the database refuses a conversation started from a tool the person may not use |
| Library organised by department | **done**: Marketing, Ventes, Comptabilité, Finance, RH, Juridique, Service client, Direction (and Général); the 16 launch agents are live (14 in Step 7, the two video agents in Step 8) |
| Company customisation (instructions, tone, defaults, memory) and enable per role | **done** (Step 7): Administration → Agents et outils → "Adapter" on each built-in agent (company instructions, tone, model, memory), an on/off switch and the roles allowed; company tools are enabled per role since Step 6 |
| Launch agents defined in code | **done** (Step 7): `src/modules/agents/builtins.ts` (instructions in English, labels and options in French and English); the server keeps the database rows identical to the code; companies cannot change them, only adapt them |
| Forms with files | **done** (Step 7): "files" fields (PDF, Word, Excel, CSV, text, images; 5 files, 10 MB each) go with the first message as attachments, read on our servers and protected by Hide like any attachment |
| Exports | **done** (Step 7): every finished AI answer can be downloaded as Word (.docx) or PDF; answers with a table (or a chart) also as Excel (.xlsx, numbers as numbers, one sheet per table) and CSV (";" and UTF-8 for French Excel). Built on our server from the answer; nothing is sent elsewhere |
| Charts in answers | **done** (Step 7): the finance and dashboard agents write a small chart description; the conversation draws it (line or bar, up to 3 series), with values on hover, a legend and "Voir les données" (the same numbers as a table). Exported as its table |
| Marketing — Motion Design (HyperFrames → MP4) | **done** (Step 8): brief + logo/images + format (16:9, 9:16, 1:1) + duration (6–30 s) → the AI writes a HyperFrames composition (HTML, CSS, GSAP); the conversation plays a preview (isolated from the page, nothing loaded from outside); "Fabriquer la vidéo" shows the cost in video credits, then the worker renders the MP4 (1920×1080, 1080×1920 or 1080×1080) to play and download. Fonts: Inter only; images: only the attached ones |
| Marketing — Video Editor (clips + brief → MP4, 16:9 / 9:16 / 1:1) | **done** (Step 8): up to 5 clips (MP4, MOV, WebM, 200 MB each) + brief + formats + texts → the AI writes an edit plan (cuts in order, on-screen texts, formats, fill or bars) shown as a readable list; the person ticks the formats and makes the videos; FFmpeg cuts, reframes, adds the texts and encodes one MP4 per format. The AI never sees or hears the clips: it only gets their name, length and size, and says so. No music, transitions or automatic subtitles from speech yet (start simple) |
| Sales — Proposal Writer | **done**: client + needs (+ offer, budget, timing) → proposal draft with [à compléter] where facts are missing; uses company and client memory; Word/PDF export |
| Sales — Meeting Prep | **done**: client + goal → brief from client memory (with Source Proof), history, talking points, questions |
| Accounting — Invoice Intake (CSV / XLSX export) | **done**: invoices (PDF, images, text) → one table (supplier, number, dates, amounts, VAT, currency, category), "?" when unreadable, totals, list of values to check; CSV/Excel export; "draft" notice. Scanned PDFs are not read (no OCR); photos of invoices go to the model as images |
| Accounting — Payment Reminders | **done**: unpaid invoices (typed or a file) + stage (first, second, final) → one e-mail draft per client, escalating tone; never sent; "draft" notice |
| Finance — Cash-Flow Forecast (table + chart) | **done**: bank exports + balance + recurring items + horizon (3, 6, 12 months) → monthly table, line chart, assumptions, low months; "draft" notice |
| Finance — Margin Analysis | **done**: data files or pasted figures + dimension (product, client, project) → margin table with total, bar chart, commentary, recommendations; "draft" notice |
| HR — Job Posting Writer | **done**: role + context (+ contract, place, salary) → posting draft, inclusive wording, no discriminatory criteria |
| HR — Application Review Assistant (no scoring / ranking / rejection, notice) | **done**: criteria written by the employer + applications → one structured summary per application (evidence per criterion, interview questions). Never a score, ranking, shortlist or verdict, no comparison between candidates, personal characteristics ignored; ends with "a person decides"; uses no memory; notice on the form and in the conversation (EU AI Act high-risk) |
| Legal — Contract Review ("not legal advice" notice) | **done**: contract + our side + points of attention → summary, key clauses table, risks with quotes, missing clauses, questions for a lawyer; notice + closing reminder |
| Legal — Template Drafter ("not legal advice" notice) | **done**: document type (CGV, NDA, CGU, services agreement, other) + parties and specifics → draft with [à compléter]; notice + closing reminder |
| Customer Service — Email Responder | **done**: e-mail received (+ client, what to answer) → reply draft in the company's tone, using memory; never sent; "draft" notice |
| Customer Service — Feedback Synthesis | **done**: reviews or e-mails (files or pasted) → themes table (mentions, sentiment, quote), recommended actions |
| Management — Meeting Minutes (incl. audio file) | **partial**: notes or transcript (typed or a file) → minutes, decisions, actions table (owner, due date), open questions. **Audio files are not accepted yet** (open question 8: needs a speech-to-text provider) |
| Management — Weekly Dashboard | **done**: data files + indicators → indicators table, chart, highlights, risks, priorities; "?" when a figure is missing |
| Render worker container (Chromium, FFmpeg, HyperFrames) + DB job queue | **done** (Step 8; image built on GitHub since Step 9): `worker/` (Node 22, HyperFrames 0.8.134, FFmpeg, Chromium headless shell, Inter font) with a Postgres queue (`render_jobs`): reservation, claim with SKIP LOCKED, heartbeat and progress, cancel, retries (3), stuck jobs re-queued after 3 minutes, failure releases the credits. Tested by running the worker directly on Node 22 in this container (real renders in the e2e tests). The Docker image cannot be built in this environment (network policy), so GitHub builds it at every change (`.github/workflows/worker-image.yml`, first build 2026-10-21: FFmpeg 5.1, Node 22, Inter font and Chrome headless shell present). Not yet hosted, and no full render run inside the container yet |
| Dedicated video / motion credit quota | **done** (Step 8): video credits per plan (`plans.video_credits`) + video grants by our team, reserved when a render is asked, charged for the seconds really produced (never more than reserved), released on failure or cancel; 80 % warning under the button, hard stop at 100 % (logged in the activity log). Rates per second of video are set by our team (Platform → Modèles et tarifs), nothing hardcoded |

## 4.8 Company admin console
| Feature | Status |
|---|---|
| Employees: invite, deactivate, roles, expertise | **done** (Step 1) |
| Permissions: memory categories, client visibility and assignments | **done**: client visibility and assignments (Step 1), memory groups and rights (Step 3, `/admin/permissions`) |
| Models: enable / disable, default, Auto mode | **done** (Step 2) |
| Agents and tools: enable per role, approve company-wide tools | **done** (Steps 6–7): pending tools with their full content to review, approve / reject, roles per shared tool, delete; built-in agents switched on/off, roles, and "Adapter" (instructions, tone, model, memory) |
| Hide policies | **done** (Step 4, `/admin/hide`) |
| Overview | **done** (Step 9, `/admin`): seats, clients, AI credits and video credits this month, and a "À faire" list: tools waiting for approval, AI or video credits at 80 % or used up, people close to their personal limit, all seats taken ("Rien à signaler" otherwise). Each item links to the page that solves it |
| Usage dashboards (real provider data; costs labelled as estimates) | **done** (Steps 2 and 9, `/admin/usage`): AI credits used with a meter against the month's limit, AI requests, active people, estimated cost (labelled), credits per day (chart with its data table), by feature, by person (with personal limit), by model (with Auto), video credits and renders kept apart from AI credits, tokens counted by the providers; month picker (12 months) |
| Quotas | **done** (Step 2, `/admin/quotas`): company credits this month, default limit per person, personal limits per member; video credits used / limit / reserved (Step 8) |
| Activity log | **done** (Step 9): filters by type (access and team, clients, memory and rights, protection, shared conversations, agents and tools, AI and quotas, video), by person and by period (7 / 30 / 90 days / all), 50 events per page with "older" / "newest". Events recorded: sign-ins, invitations, member changes, client creation / visibility / access, model settings, quota changes, blocked AI requests (Step 2), memory entries and documents added / edited / deleted, memory groups and rights (Step 3), masking events (counts per category), Hide settings and sensitive terms (Step 4), people added to or leaving a conversation, history shared, conversation and client transfers (Step 5), tools and agents (Steps 6–7), video renders and blocked renders (Step 8) |

## 4.9 Platform admin console
| Feature | Status |
|---|---|
| Company list, create / suspend | **done** (Step 1) |
| Plans and seats | **done** (Step 1): seat limit enforced on invitations |
| Quotas and credits per company | **done** (Step 2): credits used / limit this month per company, "Add credits" for the month (AI credits or video credits, Step 8). Video credit rates per second: Platform → Modèles et tarifs |
| Plan prices (for our margins) | **done** (Step 9): monthly price per seat and currency (€ or $) on each plan, set by our team; nothing is billed from it |
| Usage and estimated AI cost per company (margin view) | **done** (Step 9, `/platform/usage`): per company and per month: seats, AI requests (errors), AI credits, video credits, estimated AI cost in $, revenue (active seats today × price per seat), estimated margin and margin rate (red when negative); totals; exchange rate $ → € set by our team (margins shown as "—" until it is set for euro plans). Company detail (`/platform/companies/[id]`): estimated cost per day, by model, by feature, video; **never per person, never content** |
| Provider health | **done** (Step 9, `/platform/health`): per provider over 24 h, from our own requests: requests, error rate (refusals by safety filters and too-long requests do not count against the provider), average response time, last success, most frequent error; status Opérationnel / Perturbé / En panne / Pas de trafic / Non configuré; "Tester maintenant" sends a tiny request without customer data with the provider's cheapest model and logs the outcome (platform log). Render queue: waiting, rendering, finished in 24 h, "Bloqué" when videos wait more than 3 minutes or a render stops sending its heartbeat. Document search (embeddings) configured or not |
| Platform audit log | **done** (Step 1) |
| No access to customer content (DB policies + server + tests) | **done** (Step 9: the margin view, company detail and provider health return totals only; tests check the columns returned and that no person appears). **Done** for Step 1–8 tables (conversations, messages, attachments, usage rows, quotas, memory entries, documents, passages, suggestions, sources, Hide mappings, sensitive terms, Hide settings: zero rows, tested); every new content table must be added to the test list |
| Model catalogue, price estimates, credit rates | **done** (Step 2, `/platform/models`): editable, nothing hardcoded; default prices are placeholders to verify |

## 4.10 Onboarding
| Feature | Status |
|---|---|
| Create account → company → profile → invite → first client → first document → first conversation, skippable steps | **done**: the "first document" step adds a document to the company memory (Step 3); every step can be skipped |

## Foundations (sections 2, 3, 5, 7, 8)
| Feature | Status |
|---|---|
| Next.js + TypeScript + Tailwind + shadcn/ui project | **done** (Next.js 16.4, React 19.3, Tailwind 4.3). shadcn/ui components written by hand in the same style: the shadcn registry is blocked from this cloud session |
| Design system and app shell | **done** (v1): tokens in `src/app/globals.css`, components in `src/components/ui`, shell in `src/components/shell`. Light and dark (system). Product name and accent colour are placeholders |
| i18n French / English, browser default, per-user switch | **done**: `messages/fr.json` + `en.json`, lint rule against hardcoded JSX text, test that both files have the same keys |
| Supabase local + migrations + RLS on every tenant table | **done** for Step 1 tables (`supabase/migrations/20261018000001_foundation.sql`); a test fails if any public table lacks RLS |
| Authentication: email + magic link, Google | partial: magic link **done and tested end to end**; Google sign-in implemented but **not tested** (needs a Google OAuth client) |
| Server-side authorisation helpers | **done** (`src/lib/auth/guards.ts`), plus RPC checks and RLS in the database |
| Three spaces (platform admin, company admin, member app) | **done**: `/platform`, `/admin`, member app at `/` |
| Quotas per company and per user (80 % warning, 100 % stop) | **done** (Step 2): checked on the server before every AI call (hard stop, logged), warning banner from 80 %, monthly reset (UTC) |
| Configurable plans, quotas, credit costs (no hardcoded prices) | **done**: plans, credit rates per model and price estimates are edited by the platform admin; usage rows keep the rates in force at the time |
| Isolation tests (companies, clients, group intersection, platform admin) | partial: 111 integration tests (Steps 1–4: private conversations, restricted clients, unforgeable AI answers, usage and sources, storage, quotas, model settings, memory rights by every route including AI retrieval and search, Hide mappings and terms, platform admin); group intersection in Step 5 |
| Model-independent knowledge: single context builder, stateless providers, identical context across models (test) | **done** for chat history, attachments and memory passages (retrieved once per message, before the model is chosen, so every model receives the same passages); context budget = smallest window among the company's models, capped at 60,000 estimated tokens |
| Usage logging from real provider token counts | **done**: one metadata-only row per AI call (tokens, cached tokens, credits, estimated cost, model, status). Only a stopped answer (or one cut by an error) without provider counts is estimated, and flagged as such |

---

## Development environment (checked at Step 0)

This project is currently developed in a **Claude Code cloud session** (Linux container), not on the founder's Mac.

| Tool | Status |
|---|---|
| Node.js | 22.22.0 ✓ |
| Package manager | pnpm 10.28.0 ✓ (chosen); npm, yarn, bun also present |
| Docker | 29.8.2 ✓ (daemon started manually in the session) |
| Supabase CLI | 2.121.0 ✓ (installed at Step 0 via npm) |
| Supabase local images | ✓ pulled from Docker Hub (`pnpm db:start` sets `SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io`; GitHub's registry is blocked here) |
| git | 2.43.0 ✓ (repository initialised at Step 0, **no remote yet**) |
| FFmpeg / Chromium | present ✓ (useful for Step 8 tests) |

**Network policy of the cloud session** (affects development and tests here, not production):

| Host | Reachable |
|---|---|
| api.anthropic.com | yes |
| generativelanguage.googleapis.com (Gemini) | yes |
| api.openai.com | yes (allowed since Step 2; an OpenAI key is configured in this environment) |
| *.supabase.co (hosted Supabase) | **no — blocked** |
| huggingface.co (local NER model download) | **no — blocked** |
| cdn.jsdelivr.net (GSAP for HyperFrames previews) | **no — blocked** |
| github.com release downloads | **no — blocked** |
| registry.npmjs.org, Docker Hub, fonts.googleapis.com | yes |

---

## Step 11 — Art direction and avatars (2026-10-30)

Founder's brief: a near-black, ultra-minimal premium interface; 3D characters for the AI assistants, visible and alive in
the chat; personal 3D avatars made from a photo with one standardized prompt; the avatar moment added to the existing
onboarding without rebuilding it. Details: `docs/DESIGN.md`.

| Item | Status |
|---|---|
| Near-black theme by default, white type, Inter (optical sizes), pastel lavender accent and pastel family, pill buttons, radii, motion, reduced motion | **done** |
| Light theme kept as a per-device choice (account menu → Apparence: Sombre, Clair, Comme l'appareil) | **done** |
| Logo integrated (existing mark kept, pastel orb) | **done** — the product name stays "Workspace" until the name is confirmed (the framing page notes "Cendr") |
| 3D characters for ChatGPT, Claude, Gemini and Auto, one recipe, recognizable at 24 px | **done** (rendered by our script; can be replaced by image-model renders later with the same face boxes) |
| Live faces: blink, think, talk, smile; only the assistant at work moves | **done** |
| Avatars next to each answer, presence column on wide screens, header stack on small ones, picker on the empty conversation, model picker, "@" menu | **done** |
| Confronter shown as a round table (each assistant thinks, critiques, then the judge writes) | **done** |
| Colleagues' avatars in group conversations | **done** |
| Personal 3D avatar from a photo: upload, generation, reveal, keep / retry / cancel, back to initials | **done** in test mode; **not verified against the real image model** (no OpenAI credit) |
| Standardized prompt (likeness, style, framing, light, background), versioned | **done** — to be checked by eye on the first real avatars |
| Photo privacy: re-encoded in the browser (EXIF and location dropped), never stored, private bucket, colleagues only, server-only avatar URL | **done**, tested |
| Credits per avatar and estimated cost set by our team; 6 per person per day | **done** |
| Avatar step in onboarding (owner, skippable) and on the welcome screen (invited colleagues, made while they fill in the rest) | **done** |
| "Use my photo as it is" | **not started** (marked *Bientôt*) |
| Voice and lip-sync | **not started** (no voice feature yet) |
| Deleting an account removes its avatar files | **not started** — there is no account deletion flow yet (ROADMAP, "Before a first paying customer" §7); a generated image not kept stays as *pending* until the next creation or "Use my initials" |

**Known issue found and fixed at Step 11:** Turbopack's file-system cache served an old compile of `globals.css`
(stale design tokens in dev and in a production build). The cache is now off for dev and builds (`next.config.ts`);
builds take a little longer but always use the current styles.

## Step 12 — Clients, permissions, collaboration, personal memory, dictation (2026-11-02)

Built from the founder's framing decisions (CLAUDE.md §11).

| Item | Status |
|---|---|
| **Manager role**: the Owner names a Manager (Employés → ⋯ → Nommer manager, team chosen in the same dialog); a Manager gives the members of their own team access to the restricted clients they follow ("Gérer l'accès" on the client page), and never reads conversations | **done**, enforced in the database (client assignment policies) and tested |
| Everyone creates open clients; restricted clients only by the Owner, client Admins and Managers (the creator keeps access) | **done**, enforced in the database |
| "Clients" in the sidebar: recent clients, "+" to add in place, "Tous les clients" (search on the Clients page) | **done** |
| Client space: "En bref" (short summary made only from what the viewer may open, cached per person, refresh button), key information, memory and documents, "Mes conversations", "Partagées avec moi", "Nouvelle conversation" | **done** (with the simulated AI; the summary goes through Hide) |
| In a chat, a named client that is not linked: "Rattacher à … ?" (or "Créer le client « … » ?") with a light animation | **done** (detection runs in the browser; nothing is sent anywhere) |
| "Rattacher à un client" menu (founder's request, 2026-11-02): the clients (search field when the list is long), then **"+ Nouveau client"** when the conversation is not linked — the client is created and the conversation linked in one step, on the server — or **"Détacher de …"** when it is | **done**, tested in the browser (a bug where an existing conversation was not linked after creating its client is fixed) |
| Archive first, then permanent deletion by the Owner only, after retyping the client's name; the client's document files are removed too | **done** (Clients et accès → Archivés → Supprimer définitivement) |
| Conversations private by default; Owner and Admins never read them | **done** (since Step 2), re-tested |
| Participant rights: read only, participate, manage participants (click the people in the conversation header) | **done**, enforced in the database (a reader cannot post or attach files) |
| Natural mentions in group conversations ("bonjour chat, …" becomes "@ChatGPT"); the AI still answers only when mentioned | **done** |
| Transfer = fork (see 4.4) | **done**, tested in the database and in two browsers |
| An employee who leaves: their conversations stay closed unless they transfer them first | **done** by design (nobody else can open a private conversation); no special departure screen |
| **Personal memory** ("Ce que l'IA sait de moi" on the profile page): up to 50 notes, used only for that person, only when they are alone with the AI, masked by Hide, never visible to anyone else | **done** (simple version, as chosen) |
| **Client memory fed automatically**: after an answer in a conversation linked to a client, the AI adds the useful facts to that client's memory if the person may write there; a toast offers "Annuler"; each entry shows "Ajouté automatiquement depuis une conversation", its author and date; per conversation "Ne pas alimenter la mémoire" (⋯ menu); company switch (Administration → Modèles → Fonctionnalités de l'IA) | **done** with the simulated AI; **quality with real models not verified yet** (no provider credit) |
| **Voice dictation**: microphone in the chat; click, speak, click to stop; the text lands in the message box to be read before sending; Hide masks it then; 5 minutes per recording; credits per minute set by our team; company switch | **done** in test mode (Chromium's fake microphone); **not verified against OpenAI's real transcription model** (no OpenAI credit). The voice reaches OpenAI unmasked (docs/SECURITY.md) |
| Who Can Help also uses authorship of shared memory entries | **partial**: still based on declared expertise only; using memory authorship needs a reordering of how colleagues are chosen, planned with Step 13 |
| Support access by consent (our team asks for one conversation; the owner approves by e-mail; read-only, time-limited, logged) | **not started**: built with our back-office (second round). Awaiting the founder's confirmation that the e-mail goes to the conversation's owner |
| Product name "Cendr" in the interface | **not started** (Step 13) |

## Step 13 — Applis and launch choices (2026-11-03)

| Item | Status |
|---|---|
| Name **Cendr** in the app, e-mails and exports | **done** |
| **Applis** replaces the Library (`/apps`, old links redirect): "Découvrir" with a shelf per department, search, "Les plus utilisées" in the company (counts only), "Vos applis" (each person's stars), "Fait par votre équipe" badge | **done** |
| An app from the chat: "Applis" button next to the paperclip, or "/" at the start of a message (arrows, Enter, Esc); a conversation linked to a client opens the app with that client already chosen | **done** |
| Our console → **Applis**: switch for the video apps ("Bientôt" for customers until the render worker is hosted), switch for the Application Review Assistant (hidden for everyone until a lawyer has reviewed it), our own apps added for every customer (create, edit, switch off, delete) | **done**; both switches are **off** by default |
| **Sign-up by our invitation only**: creating one's own company is refused by the database unless our team opens it (Platform → Entreprises → "Inscription libre", off by default); someone signed in without an invitation sees "Cendr est sur invitation" | **done** |
| **Customers see credits only**: estimated costs removed from the company usage page and from the database answers customers can read | **done** |
| **Shorter onboarding**: name, company, avatar, then straight into the first conversation; inviting the team, the first client and the first document become a "Pour bien démarrer" list on the home page (each opens its own short screen and returns home); invited employees go straight to the chat after their welcome screen | **done** |
| **Hide**: one visible switch; a small menu next to it with the three modes (the message, attached files, Manual) | **done** |
| **Natural mentions**, typed or dictated: "Coucou Claude, …" becomes "@Claude" and Claude answers (alone too; the model picker follows); in a group "Coucou Olivier, …" becomes "@Olivier", highlighted, with a "vous mentionne" badge and a notice; colleagues are in the "@" menu | **done** |
| **Chat à trois**: my messages on the right; the AI's answers in a bubble on the left; each colleague's bubble in their own soft colour | **done** |
| **Automatic titles** written by a fast model after the first answer, then every third question if the subject changed; a title renamed by hand stays | **done** (with the test provider; a real model gives real titles). With Hide on (2026-11-29), the provisional and the AI title keep the placeholders ("Virement sur [IBAN_1]"); any conversation length (bounded read) |
| **Web search** for ChatGPT, Claude and Gemini (each provider's own search), pages cited under the answer, "Recherche sur internet…" while it searches; credits per search set in our console (Plateforme → Modèles, default 10 credits, estimated $0.01); company switch (Administration → Modèles) | **done, not tried with the real providers yet** (needs the keys online). For Claude, web search must be switched on in the Claude Console (organisation settings) |
| **PDF from the chat**: the AI writes the full document and says it can be downloaded; a "Télécharger le PDF" button appears under the answer when the question asked for a PDF (Word and Excel stay in the download menu) | **done** |
| **Who Can Help** also uses the company memory entries a colleague wrote (only those the person may read, in a private conversation; titles masked by Hide like memory passages) | **done** |

### Sign-in with a password (2026-11-04)

| Item | Status |
|---|---|
| Sign-in page: e-mail and password, "Mot de passe oublié ?", and the e-mail link kept below ("Recevoir mon lien") for the first sign-in or without a password yet | **done** |
| "Forgot password": a link by e-mail (same answer whether the account exists or not), then "Nouveau mot de passe" and straight into the app; the old password stops working | **done** |
| Create or change the password: Profile → Mot de passe (the current one asked when there is one, except right after an e-mail link); optional on invited colleagues' welcome screen; a discreet reminder on the home page until it is created | **done** |
| A link sign-in no longer erases a password chosen in Cendr (it still clears any password set elsewhere, the earlier protection) | **done** |
| Rules: at least 10 characters with letters and digits, also on the Auth server (`supabase/config.toml`, pushed online with the next database update) | **done** |
| Tests: unit 262, integration 209, end to end 117 (8 new in `password.spec.ts`: our team sets its password from the console, gives the console to a new address and takes it back; first sign-in by link then a password, wrong password and unknown address with the same message, a link sign-in keeps the password, changing asks for the current one, "forgot password" to the end, same answer for an unknown address) | **done** |
| **Our team, from our console** (Plateforme → Équipe): give the console to an address ("Donner l'accès"; at once if the person already has an account, otherwise at their first sign-in with that address), see who has it, take it back, cancel an invitation; no more hosting setting for each new member. A warning shows when a member of our team also belongs to a company | **done** |
| Our team sets its own password from the console's account menu (Mot de passe) | **done** |
| **Our team member who also belongs to a company** (founder's case, 2026-11-09: his console account had accepted a company invitation, so every sign-in opened that company and the console seemed gone): a sign-in without a precise page now opens our console; the company space's account menu shows **Console Cendr** to our team only (the console itself still has no link to a company space). Tested end to end (`password.spec.ts`) | **done** |
| Online, without our own mail server, Supabase sends its default "reset password" e-mail: the link must be opened in the browser that asked for it (like the sign-in links today) | known limit |

### Liquid Glass experiment v18 (2026-11-04/05) — branch `experiment/liquid-glass-v18`, not merged

| Item | Status |
|---|---|
| Interfaces: **Clair** and **Sombre** are plain (white, black) with glass; **Système** follows the device; **Atmosphère** sets the glass over a living background in six palettes (Midnight Aurora, Solar Ember, Lagon, Orchidée, Nacre, Pêche); Settings → Apparence with a live preview of each palette | **done** (founder's review of 2026-11-04) |
| **Waylume** background added to Atmosphère (the founder's export from the Waylume studio, kept verbatim, loaded only when chosen); its licence for commercial use is **to be confirmed by the founder** | **done**, checked in the app and its Settings tile |
| Backgrounds redone: a WebGL shader, smooth at any size (the SVG version looked pixelated), visible calm motion at 30 fps, still on request / reduced motion / hidden tab / low-power device; a CSS gradient without WebGL; a veil keeps text readable | **done**; colours and motion checked on screenshots and two moments of each scene, **not yet seen on the founder's screen** |
| Liquid Glass with glisse on the sidebar, chat composer, sign-in and onboarding panes, home tiles, key figures, the sidebar lens; menus and dialogs are frosted glass ready at once | **done**; bending in Chromium browsers only (Safari and Firefox: frost and lit rim) |
| First click after sign-in: glisse's lens is computed only once the page is quiet (no movement, scroll or key), as a layer behind the content; measured on the production build: no blocking task during the first second | **done** |
| Sidebar collapse: one layout, then a slide (no per-frame layout); collapse button centred on the header line | **done** |
| Glass lens in the sidebar: lifts when a row is pressed, follows press-and-drag across rows and conversations, opens the row it is released on | **done**, checked in a browser |
| Avatars: transparent PNG on a glass bead, black in dark interfaces, white in light ones; new personal avatars generated as transparent PNG; existing ones keep their old background until regenerated | **done** |
| Performance | Measured here only without a graphics chip (software rendering): such a device is recognised before the first paint (still background, unbent glass). **Not measured on a real computer yet** |
| Tests | type check, lint, build, unit 262, integration 209, end to end 117/117 (below) | **done** |
| Undo | The experiment lives on its own branch; the customers' version is untouched until it is merged | — |

### Tests (Liquid Glass fixes, 2026-11-05)

| Suite | Result |
|---|---|
| Type check, lint, production build | pass |
| Unit (`pnpm test`; the robots are checked as PNG with transparency) | 262 passed |
| Integration (`pnpm test:integration`) | 209 passed |
| End to end (`playwright test`, production build, simulated AI) | 117 passed in one run |

### Speed, light theme and UI audit (2026-11-03)

| Item | Status |
|---|---|
| **Instant feedback on every click**: a loading shape appears at once (app, administration, our console) instead of a frozen screen while the next page is prepared | **done** |
| **Fewer round trips per page**: the session is checked locally when Supabase uses signing keys (no call to the Auth server on every page, twice); chat, client and home pages load their data in parallel; the conversation and the client are read once per page | **done** |
| **Pages seen less than 30 s ago come back instantly** (the browser keeps them; any change made in the app refreshes them) | **done** |
| Measured locally (database on the same machine, so already fast): 0.1 to 0.6 s per page before and after. The gains are online, where each trip to the database or Auth costs more; **not measured online yet** | — |
| **Light theme**: pastel icons and letters were almost invisible on white (Applis, our console's shortcuts): they now use a deeper version of each colour; every main screen checked in both themes, on a computer and a phone | **done** |
| **Audit fixes**: the company usage page no longer mentions estimated costs and hides empty rows; title-writing appears as its own line in usage; the launch switches' explanation follows their state; on a phone the chat header keeps room for the title | **done** |

## Cendr V1.1 (started 2026-11-13, preview branch `preview/audit-securite-perf-visuel`)

Initial map: everything listed in this file below is in place and tested (chat, Consciousness with company,
client and personal memory, Hide, collaboration, apps, consoles, Studio, dictation). Missing for V1.1: two-
step sign-in, compliance dossier, team and project memory (projects did not exist), knowledge import with
a privacy filter, integrations, workflows, instant dictation, monitoring and alerting, backups and restore.

| Lot | Status |
|---|---|
| 1. Two-step sign-in (TOTP): required for our team, offered to everyone, enforced in the database | **done**: tests `mfa.test.ts` (5), `totp.test.ts` (3), `e2e/two-step.spec.ts` (2); consoles, Studio and releases e2e pass with our team's account passing it |
| 1. Compliance readiness dossier | **done as a working file**: `docs/COMPLIANCE.md` (asset and sub-processor inventory, data flows, risk register, controls matrix, ISO 27001 Annex A and SOC 2 correspondence, GDPR obligations, incident procedure, backups, retention, missing steps). Not a certification |
| 2. Consciousness: team and project memory, measured with / without | **done**: a memory per team (members and Owner; follows the person when they change team) and per project (alone, or for a client: then only those who may open the client); "Projets" section and "Nouveau projet" in Conscience; team and project memories in "Save to memory", Source Proof, the Admin permissions page and the history-sharing warning. Tests: `team-project-memory.test.ts` (13: access, other team, other company, our team, change of team, client's project, creation refused, archive, what reaches the AI, group intersection, warning), `consciousness-eval.test.ts` (measured: 17/17 facts reached the model at 4 levels, 0 leaks over 24 questions incl. 7 probes, ~90 tokens added on average, p95 130 ms, replaced and deleted facts handled; simulated index, see `docs/CONSCIOUSNESS.md` §8c). Not done: automatic learning still feeds client memory only; real-model comparison not run (the OpenAI key here answers "quota exceeded") |
| 3. Knowledge import with privacy filter | **done**: "Enrichir mes connaissances" (Conscience, Profil → Conscience, home page until a first import, and a link on onboarding's company step). ChatGPT (`conversations*.json`, the branch last seen), Claude (`conversations.json` both variants, projects' description and instructions; projects' documents left out), Gemini (Google Takeout activity, JSON or HTML, prompts grouped by day), Perplexity (thread exports in Markdown or PDF) and loose files (Markdown, text, HTML, CSV, PDF, Word). The archive is read in the browser (streamed ZIP, limits on size, count and ratio, dangerous paths and nested archives skipped) and never stored; the server receives only the person's own words in batches of 5, drops private topics and secrets without AI, masks identifiers, asks the company's model, checks every proposal again; the person ticks, edits and places each one (personal ticked by default; shared and doubtful ones unticked). Real progress, pause, resume by dropping the same file again, duplicates set aside, history with counts, deletion of an import and of what it added. Video slot with a placeholder (`IMPORT_TUTORIAL_VIDEO_URL`). Tests: unit 17 (formats, hostile archives, zip bomb, filter), integration 10 (nothing private reaches the model, masked client names, RLS: own only, rights on saving, duplicates, resume, deletion), e2e 4. Not done: imports for a whole organisation by Admins; the export formats are not documented by the providers (built from observed exports; a provider change may need an update); word lists cannot catch every private matter (said on the page) |
| Found while testing lot 3 | Our console's "Inscription libre" switch took 7 to 12 s to come back with the 721 companies left in the local test database: each row of the companies list prefetched its page (now off), and the page itself lists every company (to look at in lot 8). The Conscience activity and the entry badges had no label for imported knowledge (added). On a database without the V1.1 migration (a preview), "Enrichir mes connaissances" says it is coming instead of failing |
| 4. Integrations | **done (layer, catalogue, actions); not yet connected to real accounts**: one central layer (`src/modules/integrations`, `docs/INTEGRATIONS.md`) for Google Workspace (Gmail, Calendar, Drive / Docs / Sheets), Microsoft 365 (Outlook, calendar, OneDrive / SharePoint, Teams), Slack, Notion, Canva; HubSpot shown "Bientôt". OAuth 2.0 with PKCE where supported, one-time state bound to the person, code exchanged on our server, tokens sealed (AES-256-GCM) in a table nobody signed in can read, refresh, "Vérifier", "Reconnecter", "Révoquer" (provider asked to cancel where it can), permissions asked per app, personal or company connections, company switch per provider, write actions logged without content. Page "Intégrations" (from Applis); "Depuis une application" in a memory's Documents tab (Drive, OneDrive, Notion → the memory, same rights and quota as an upload). Tests: unit 12 (every request's shape, PKCE RFC vector, sealing), integration 10 (OAuth flow with Google simulated, state replay and theft refused, rights, refresh refused → reconnect, switch off, revocation, audit). **Blocked by the founder / our team**: no provider is registered yet (Google Cloud, Microsoft Entra, Slack, Notion, Canva developer accounts and their verification), and `INTEGRATIONS_ENCRYPTION_KEY` is not set: until then the catalogue says so and nothing connects. Chat "consult" (the AI fetching from an app during an answer) is not built; workflows use the actions in lot 5 |
| 4b. Plugins: set up from our console, one-click for customers (2026-11-28) | **done; still needs each provider registered once by our team**. Founder's request ("brancher Canva, Slack… facilement"). **Our console → Workspace → Plugins** (`/platform/plugins`, platform admins with two-step sign-in): one card per provider (Google Workspace, Microsoft 365, Slack, Notion, Canva) with its state, the numbered steps in plain French, the exact redirect address and the permissions to declare (copy buttons), a link to the developer portal, "Client ID" / "Client secret" fields (the secret is sealed on our server, never sent back: the card shows "enregistré le …"), "Vérifier" (complete app, key, https address, and the provider's token endpoint asked with a made-up code: accepts / refuses the app / refuses the address / no answer) and "Retirer". New table `integration_provider_apps` (RLS, no policy, no grant for anyone signed in, our team included; service role behind the platform-admin check; changes in our platform activity log without values). Our console's app takes precedence; the environment variables stay a fallback. **Customers**: the page is called "Plugins" (left menu next to Applis, and from Applis), a grid of cards with the provider's logo (one colour, theme tokens), one line of what Cendr does, the state; "Connecter" goes straight to the provider when there is nothing to choose, otherwise a short dialog (apps, and for the Owner / "models" Admins, for whom); back with a toast; connected cards show the account, "Vérifier", "Déconnecter"; a provider not set up says "Bientôt disponible" (no dead button); details (capabilities, limits, colleagues' connections) in a dialog. Tests: unit 21 new (`integrations-setup.test.ts`: precedence, the check's classification and request shape, steps in both languages, address warnings, pasted values, separate sealing key), integration 12 new (`integrations-provider-apps.test.ts`: our team only, the table closed to Owner, member and our team, secret never returned, audit without values, console over environment and back, unreadable secret, Vérifier, customers' page), e2e `integrations.spec.ts` rewritten (2: customers' cards and details; our console saves a made-up Slack app → the Owner's "Connecter" reaches Slack's consent address with it → refusal message → company switch → removal). **Still needed (founder / our team)**: `INTEGRATIONS_ENCRYPTION_KEY` once in Vercel (a "Générer une clé" button helps), `NEXT_PUBLIC_APP_URL` in https, then registering Cendr with each provider (Google and Canva also review the app before opening it to everyone). Not tested against the real providers (no registered app yet); the menu uses the key icon until the shell gets a plug icon |
| 5–6. Workflows (engine, editor, copilot, Play/Pause, templates) | **done**: `docs/WORKFLOWS.md`. Editor (React Flow, MIT): library by family, canvas (drag and drop, links, zoom, fit, multi-selection, arrange, duplicate, delete, undo/redo, problems on the steps), settings with variables, Cendr AI copilot that really edits the graph (checked changes, undo, confirmation for actions writing outside), test mode (draft, actions shown never sent), Play with a one-time warning, Pause, versions frozen at Play, autosave without overwrite. Engine: queue, lease, steps recorded before acting, interrupted actions never repeated, retries for reads and AI only, timeouts, limits, delays in the queue, idempotency, runs with the author's rights re-checked each time (paused if the author leaves), Hide on AI steps. Triggers: manual, schedule, new e-mail (Gmail/Outlook), authenticated webhook. 37 node types (6 "Bientôt"), 10 templates, "Workflows" in the menu. Tests: unit 13, integration 12, e2e 4. Needs: the clock every 5 minutes (GitHub secret `CRON_SECRET` + variable `APP_URL`, or Vercel Pro); real apps once lot 4's providers are registered |
| 7. Instant dictation | **done, measured with a simulated model** (`docs/DICTATION.md`): the bar shows at the click (grey until the microphone listens); the first part can end after 1.2 s (was 2.5 s) at a 380 ms pause; parts are transcribed side by side as soon as recorded; the server runs its checks side by side and writes usage after answering (`Server-Timing` with durations); on Stop the text lands at once (our own rules) and the polished version replaces it only if the box is untouched; 45 s limit and one retry per part; "no microphone" message. Measured in a real browser with a synthetic voice and a simulated model at 800 ms: Stop → text 1.70 s → 0.85 s; first words 5.32 s → 2.72 s when the person pauses early (3.40 → 3.20 s with long first phrases); 0 failures. Tests: unit 2 new, integration `dictation-route.test.ts` (5), e2e `dictation.spec.ts` (9: opening, refused and missing microphone, live words, editing, dictating again, polish only on untouched text, cut network and recovery, Stop during transcription, phone), benchmark `dictation-speed.spec.ts` (on demand). **Not measured**: the real model's speed and accuracy (FR, EN, mixed, noise, real phone): the OpenAI key here has no credit. Live streaming (Realtime API) evaluated and not adopted: not compatible with Vercel functions without handing temporary OpenAI keys to browsers |
| Architecture review (2026-11-20) | Asked by the founder after the fast V1.1 work: the whole V1.1 diff reviewed (280 files). Fixed: (1) **any member who could see a company workflow could turn it on, run it live with its author's connections, pause it or get its webhook secret** (the server checked visibility, not the right to edit); (2) **a run always used its author's rights**, so an Admin editing a company workflow could read, through a test, a restricted client's memory the author could open: tests now run with the tester's rights and a workflow runs with the rights of whoever turned it on; (3) variables were lost when a run resumed after a wait; (4) the app file picker could read a company mailbox, calendar or Slack: documents only now; (5) the dictation level meter forced a style recalculation 16 times a second (screen lag); (6) our console's Opérations panel showed internal codes. Kept as it was after checking: an OAuth state used by someone else is burnt (safer). Next.js 16.4.2 → 16.4.5 (moderate advisories fixed); Hono (moderate, inside the video studio tools, not served by the app) and uuid (via exceljs, not reachable) remain. Tests: 4 new integration tests (rights, tester's rights, Play takes authorship, variables after a wait); unit 396, integration 306, e2e of the touched areas 29 |
| Production database (2026-11-20) | On the founder's decision, the V1.1 migrations were applied to the production database from the preview branch (database workflow, run 44744727375): additive only; two-step sign-in switched on in Supabase Auth. Consequence accepted: our console needs two-step sign-in, which only the preview (V1.1) can ask for, so the console is used from the preview until V1.1 is launched |
| 7. Dictation, second correction (2026-11-28) | The founder's real dictation printed the model's hint ("Context: ### Vocabulary: Cendr, … ### Hello comment ça va? Hello comment ça va?"): `gpt-4o-transcribe` copied our hint (product words + previous text) into the text, and the language was forced to the interface's (English) while he spoke French. Now only the audio is sent (no hint, no language: detected); copied instructions are removed and a part repeating the end of the previous one loses the repeat. Tests: unit 2 new (seen echo, overlaps). **To confirm by the founder with the real model** |
| Chat redesign "like ChatGPT" (2026-11-28) | On the founder's request ("reprends le design de ChatGPT"; scope chosen: the whole chat; theme: follows the computer). **Done**: Clair / Sombre / Système are now flat neutral greys (white #fff or dark grey #212121 for the conversation, #f9f9f9 / #181818 for the menu, #f4f4f4 / #303030 for the person's bubbles), no glass, no bending, no sheen (Atmosphère keeps them); the default theme follows the computer. Menu flush with the left edge, full height, section titles in normal case, larger rows, the fold button next to the logo. Conversation: the model picker at the top left ("Auto ⌄", logos kept), the title quiet next to it (hidden on a phone, still in "⋯ → Renommer"), no line under the header; the person's messages in a round grey bubble; answers as free text with a smaller model label and the Auto reason (§4.1 kept). Message box: round, "+" menu (attach a file, Applis, create an image: the image tool then shows as a pill), the Hide switch kept visible (§11), microphone and round send button on the right. New conversation: the question and the message box in the middle of the screen, three ideas below (the logo row above was removed: the picker at the top does it). Dictation bar: waveform across the box, ✕ cancel, ✓ finish and transcribe, ↑ send directly. Notifications now at the top centre (they covered the message box's buttons). Other pages take the same flat greys (cards, menus, dialogs). Not copied: ChatGPT's logo, icons or name. Tests: unit 399, integration 306; end to end, full suite: 151 passed on the first run, 7 failed (3 tests written for the removed logo row or the old image button, now updated; 2 caught by faster pages: a note still on screen, a page reloaded before its rename was saved; 1 by React's hidden streamed copy; 2 video tests because the local video worker pointed to a browser path that no longer exists here); after the fixes every affected file passes in full (54 tests in 7 files, the launch scenario's 15 steps and the real MP4 included). The companies-list test of our console failed once while other tests created companies at the same time and passed alone |
| Chat, second round (2026-11-28) | After the founder's review. **Done**: Hide is one shield button (green when on, plain when off) with its modes in the small menu; dictation shows a small calm wave (it no longer follows the voice) and writes the words right in the message box while the person talks, like Claude; the menu is a floating widget again with its round arrow (the model picker stays at the top left). Dictation recalibrated against invented phrases ("…ça va ? Hallo."): a part with almost no speech is not sent (speech time measured against the loudest voice heard), a few words in another language than the rest are left out, more silence phrases in German, Spanish, Italian, Portuguese, Dutch, Russian and Japanese are filtered, and once the first words say the language clearly the next parts name it to the model. **To confirm by the founder with the real model** (the OpenAI key here has no credit) |
| Dark levels (2026-11-28) | The founder's brief applied to Clair/Sombre through the tokens (CLAUDE.md §14): page #09090B, menu #101012, cards/fields #18181B, menus/dialogs #222225, hover #2C2C30, lines #38383D; Clair mirrored. Text WCAG AA on every level. The few colours written by hand (our console's tool tiles, the favourites star) now use tokens; the ones left are media (black behind videos and images, white behind the two-step QR code) |
| Motion design system (2026-11-28) | **Done** (docs/MOTION.md, CLAUDE.md §14, our console → Motion): tokens (durations 100–700 ms, ease-out/in-out/drawer curves, stagger, rise, press and pop scales) in CSS and `src/lib/motion.ts`; CSS entrances that need no JavaScript; `AnimatedNumber` (NumberFlow 0.6.2, MIT), `Swap`, `Glide` tabs, `Meter`; shared components on the tokens (buttons, menus from their trigger, selects, tooltips, dialogs, sheets, checkboxes, skeletons). Applied: pages come in block by block, numbers roll on every dashboard, cards lift, tabs glide, lists add and remove smoothly, sources and images pop in, charts draw once, the model name slides when it changes, the sidebar selection glides. Reduced motion: everything still and visible. Measured: no layout shift on the main pages, nothing hidden when JavaScript is slow. Skills (MIT) installed: Emil Kowalski's motion skills and motion-ref; motion-ui-skill read but not installed (self-updating scripts). Left out on purpose: the chat's message list, typing-driven filters, drag-and-drop lists, ⌘K |
| Workflows editor redone (2026-11-28) | On the founder's report ("things on top of each other, not smooth, the chat not in the right place, it must really work"). **Done**: a top bar (name, status, save state, undo/redo, problems, Tester, Play — or Pause and "Mettre à jour" once on), the canvas, one panel on the right with three tabs (Réglages / Cendr AI / Exécutions; Cendr AI docked with its input at the bottom), the step library as a drawer on the left; sheets on a phone; short opacity/transform animations. Real bugs fixed: steps inserted on top of others, links that could not be selected or deleted (and loops accepted), the Cendr AI conversation and a running test lost when switching tabs, two autosaves racing (false "modified elsewhere", Test/Play on an older draft), undo recorded twice, a broken message, no way to apply changes to an active workflow without Pause/Play, removing a middle step broke the chain, stale "Appliquer", run history not refreshed, a delete action without a button. Tests: unit 441 (new `workflows-editor.test.ts`), integration workflows 17/17, e2e `workflows.spec.ts` 6/6 twice |
| 7. Dictation, correction (2026-11-17) | After the founder's report (slower, "big bug", on the preview), the riskiest lot 7 changes were taken back: a dictation could stay stuck on "Transcription…" when a browser refused a new recorder or never handed a part over (now: a part is registered only once recording started, and given up 4 s after being stopped); parts back to 2.5 s / 450 ms pause (first part 1.2 s), transcribed in turn with the previous text as a hint; the text lands once (polished within 3 s, our rules otherwise), no later swap. Measured (simulated model): first words 2.77 s (was 5.32 s before lot 7), Stop → text 1.66 s. **Still to confirm with the founder on his device, with the real model** |
| Found while testing lot 7 | Emptying the message box could bring an older draft back (the draft came back the first time the box was empty); now a draft only comes back if the person has not written in the box yet. The polished dictation could replace the text after the person had typed after it (their caret would have jumped); now only an untouched box is changed |
| 8. Performance | **done, measured** (`e2e/perf.spec.ts`, real browser, local database with 895 test companies; medians of 3 loads). Conversation of 600 messages: usable 2.97 s → 0.65 s, main thread blocked 1.69 s → 0.06 s, 25,549 → 1,963 page elements (opens on its latest 40 messages; "Afficher les messages précédents" draws 60 more, nothing fetched again). Our console's companies list (895): usable 2.49 s → 0.47 s, blocked 12.5 s → 0.67 s, "Inscription libre" switch 8.0 s → 0.9 s (50 rows at a time, search over all). Real-time updates in a conversation now read only the new messages (they re-read the whole conversation). Missing index on Source Proof by conversation added. Unchanged and already fast: chat home 0.19–0.24 s, Conscience 0.15–0.18 s, workflow of 50 steps 0.33 s. Checked: indexes of the V1.1 tables match the engine's queries. Tests: `e2e/long-pages.spec.ts` (3, incl. 11 main pages without sideways scrolling on a phone). Not done: real-visitor measurements; JavaScript size (1.6 MB decoded on the chat page) not reduced |
| 8. Observability | **done** (`docs/OBSERVABILITY.md`): structured logs without content (`src/lib/log.ts`, keys carrying content dropped), `/api/health` (site + database), `.github/workflows/uptime.yml` (every 10 min, a failed run e-mails an alert), our console → Santé → **Opérations** (workflows' clock, queue, failures and their most frequent code, stuck runs, imports, connected apps to reconnect, response times p50/p95 by feature: counts only, platform admins only). Tests: unit `log.test.ts` (4), integration `operations.test.ts` (5), e2e `operations.spec.ts` (2). Not in place: an error-tracking service and longer log retention (paid services, founder's decision) |
| 8. Deployment readiness | **prepared, not deployed** (`docs/DEPLOY.md` part 6): settings to add, backup first (Supabase Pro: founder's decision), launch order, rollback (Vercel Instant Rollback; migrations only add), access kept by invitation. Tests: `env-example.test.ts` (every setting the code reads is documented, no secret value), `migrations-safety.test.ts` (17 checks: V1.1 migrations destroy no data). Production unchanged: V1.1 is on the preview branch only |
| Found in lot 8 | **Blocking bug fixed**: the site's front gate answered "not signed in" to the workflows' clock and to outside webhooks (they come without a session), so schedules, e-mail triggers and webhooks would never have run in production; the integration tests called the handlers directly and missed it. Now `/api/cron/` and `/api/workflows/hooks/` reach their own secret checks; e2e `operations.spec.ts` checks it through the real site. **Test robustness**: right after a navigation, React 19.2 can briefly keep the server's streamed copy of a page in a hidden block (`S:0`) next to the copy it shows; invisible to people, but a test looking for "one element" anywhere in the document can see two. Tests now look inside the page shown (`main`). **Regression from lot 1 fixed**: since two-step sign-in, our team member who also owns a company landed in that company after the code instead of our console (founder's request of 2026-11-09); the two-step page now sends our team to `/platform`. **Known limit**: our console's lists (companies, usage, credits per company) return at most 1,000 companies (the database API's `max_rows`); server-side pages are needed before that size |
| V1.1 test campaign (lot 8) | Unit 396, integration 302 (23 files; also after a reset of the local database: the 42 migrations apply from scratch), end to end: full suite 186 tests, 150 passed on the first run; the 7 failures were 3 tests caught by React's hidden streamed copy, 1 test written before two-step sign-in (and the real regression above), 2 needing the local video worker, 1 dictation test hit by an older draft coming back (draft now forgotten as soon as the person empties the box). After the fixes, every affected file passes in full, the launch scenario's 15 steps included with the worker: 178 pass, 8 skipped by design (on-demand measurements, real-AI tests) |

**Before production**: the founder sets up two-step sign-in at the next sign-in to our console (required);
TOTP is enabled in `supabase/config.toml`, pushed to the hosted project by the production deploy.

## Audit: security, smoothness, visual clarity (2026-11-11, preview branch `preview/audit-securite-perf-visuel`)

Not published to production: the branch gives a Vercel preview for the founder to check first.

| Area | Status |
|---|---|
| Security | **2 fixes**: a link written by the AI can no longer carry a restored protected value in its address (planted-instruction leak); customers can no longer read our dollar price per model from the API. 3 points noted (sign-in links create empty accounts; 2 dependency advisories not exploitable; inline scripts allowed by the CSP). Details: `docs/SECURITY.md` §5, audit of 2026-11-11 |
| Smoothness: typing in a conversation | **fixed**: the input grew by measuring itself, which made the whole page lay itself out twice per key (now sized by CSS in browsers that support it); the closed "Add colleagues" dialog rebuilt its whole timeline on every key (now built only when open). JS per key down to a few milliseconds in the profile |
| Smoothness: Studio menu fold | **fixed**: the menu no longer animates its width (the page laid itself out on every frame); the page slides into place once (transform) |
| Smoothness: other | avatars grow by scale instead of size (Confronter, assistant choice); Studio cards and rows animate only what changes (no `transition-all`); dialogs no longer blur the whole screen behind them; the reading position is saved once scrolling pauses |
| Smoothness: tried and dropped | drawing answers only when they come on screen (`content-visibility`): opening an 80-message conversation got faster (1.8 s → 1.3 s, CPU slowed ×4) but scrolling dropped more frames; scrolling won |
| Visual: same left edge on every page | **done**: pages of one space (app, company admin, our console) start at the same place; forms are narrower but no longer centred differently, so titles stop jumping between pages |
| Visual: Workspace (our console) | **done**: home shortcuts in two groups (Actions; Our services, opening in a new tab) instead of 15 large tiles; companies table with a search, a tinted header, figures and dates on one line, e-mails cut with the full address on hover, an explained "Add credits" button; models table on one line per model; Providers figures emphasised |
| Visual: light theme | **done**: secondary text and lines a step darker (they were too pale on white); still neutral black and white |
| Visual: app | Applis in two columns (no empty third column); client cards say who uses the client; Conscience side column and the admin "To do" in cards; profile cards evenly spaced |
| Tests | type check, lint, unit 321/321, integration 239/239, production build: pass. End to end (simulated AI): the specs of the touched screens, 9 files (consoles, Studio, chat, chat UX, collaboration, memory, Hide, foundation, Step 13): pass; one memory test locator made to look at the visible copy only, like its neighbours |
| Liquid Glass in the preview (founder, 2026-11-11) | **done**: the Liquid Glass branch is merged into this preview, so it has the glass, the Atmosphère/Clair/Sombre themes and the backgrounds together with the audit's fixes. Studio wears the glass frame and folds its menu exactly like the app |
| Hover in the menus | **done**: a light glass pill glides to the row under the mouse in the app's, our console's and Studio's menus (transform and opacity only; measured while gliding over the rows: 0 dropped frames, 1 to 5 layouts in total) |
| Reactivating a company | **fixed**: the database and the button worked, but someone left on the "Accès en pause" screen stayed there after reactivation, even when reloading. The screen now checks again on every visit and sends them back to their space (e2e test: suspend, pause screen, reactivate, reload, back in) |
| Not done in this pass | the other e2e files (agents, video, launch scenario…), not touched by these changes; the database change (prices hidden from customers) reaches production only when the branch is merged and deployed: a preview that uses the production database runs without it, and the code works with or without it |

## Studio — building and running Cendr (founder's request, 2026-11-11; replaces Scale)

| Item | Status |
|---|---|
| Two spaces, "Workspace" (our console) and "Studio", with the same switch at the top of both menus; each comes back to its last page; a soft transition; old `/scale` links lead to Studio | **done**; the console's pages, menus, data and permissions are unchanged (its title now reads "Workspace") |
| Overview: date and greeting, "Voici ce qui compte aujourd'hui", four numbers counted from the records (high priorities waiting, done this week, next milestone, roadmap progress) with empty states, today's focus (3 to 5 tasks chosen from Tasks: late, today, high priority, in progress, soon) with a checkbox, what comes next (from the Roadmap, with progress), quick actions | **done** |
| Tasks: High / Medium / Low groups (drag and drop between and inside them), To do / In progress / Done, list by default, board (drag between columns), history of done tasks, filters (priority, status, due date, category) and search, title-only quick add (Enter keeps the field ready), side panel (status, priority, due date, category, milestone, description, linked documents) | **done** |
| Roadmap: timeline by month (default), quarter or year, one line per category, milestone cards with progress from their tasks ("1/2"), drag to change the date (tasks keep theirs; Alt + arrows with the keyboard), "To schedule" tray (drop on the timeline to date), chronological list, archive and delete | **done** |
| Knowledge: big search (titles, text, categories, tags; forgives typos; passage shown), 8 starting categories you can rename, re-icon, delete or add to, category cards (count, last change), pinned and recently opened documents, document list per category, archive | **done** |
| Editor: headings, text, bullets, numbers, checklists, collapsible blocks, quotes, callouts, tables, images (upload or paste), links, separators, hypothesis / fact / decision; "/" menu; bold, italic and links from a bar on selected text (⌘B, ⌘I, ⌘K); links to other documents with "[[" (shown with their current title; "Mentioned in" on the other side); tags; autosave with "Saved"; no overwrite of a newer version; export Markdown / Word / PDF; pin, move, duplicate, archive, delete with confirmation | **done** |
| Links: a task or a milestone ↔ its documents (both ways), a task ↔ its milestone, progress and Overview updated at once | **done** |
| ⌘K: search tasks, milestones and documents (typed results), create, go to a section; C for a new task; G then O / T / R / K | **done** |
| Old Scale data | **carried over** by the migration: 10 projects and 2 objectives → milestones with their tasks; tests, decisions, weekly reviews, indicators and simulations → Knowledge documents; documents → categories. Nothing deleted. Not shown any more (kept in the database): sub-task links, estimates, dependencies, comments and attachments of the old items, links to customer companies |
| Tests | unit 16 (`tests/unit/studio.test.ts`), integration 8 (`tests/integration/studio.test.ts`: access for our team only, every table, search with typos, mentions, own visits, rules), end to end 14 (`e2e/studio.spec.ts`: console unchanged and switch, empty states, milestone and tasks, drag of priority, panel and linked document, focus → milestone progress, roadmap drag and drop, Knowledge search with a typo, category and document link, ⌘K, reload, board and history, phone, outsider refused) |
| Known limits | Drag and drop needs a mouse (on touch screens and with the keyboard, the panel and the menus do the same). Formatting inside text is limited to bold, italic and links. Changes made by another team member show when the tab comes back into focus (no live updates). Duplicating a document does not copy its images. |

## Dictation like Wispr Flow (founder's request, 2026-11-10)

We keep OpenAI's transcription (Wispr Flow's API is not open to new customers and its price is not public) and bring its comfort to Cendr.

| Item | Status |
|---|---|
| Cleanup: hesitations ("euh", "hum", "um"…) and words said twice removed (not "nous nous", "vous vous"), punctuation, the speaker's own corrections applied ("non pardon…"), nothing added, answered or translated; "Voir l'original" puts the transcript back | **done**: our rules always; then a fast OpenAI model the company allows (the voice already went to OpenAI). Its version is used only if it stays close in length, otherwise our rules' version. **Tried with the real model (GPT-6 Luna) on 2026-11-10**, 9 dictations in French and English: hesitations gone, punctuation added, corrections applied ("3 000 €, non pardon, 3 500 €" → "3 500 €"; "pour Martin Dupont, enfin pour sa société" → "pour la société de Martin Dupont" after one prompt fix), [CLIENT_1] / [IBAN_1] kept, a dictated question left unanswered; 1–3 s, about 270 + 130 tokens. In test mode only our rules run |
| Text appearing while speaking | **done**: the recording is cut at the person's pauses and each part transcribed at once; the text so far shows under the message box (and under app fields); at the end only the last part remains, so the text arrives faster on long dictations |
| Real transcription | **known issue (account)**: on 2026-11-10 OpenAI refuses every audio model with this key ("no credits remaining": `gpt-4o-transcribe`, `gpt-4o-mini-transcribe`, `whisper-1`, and voice generation) and GPT-6.1 Sol, while GPT-6 Luna answers. So real dictation does not work with this key until the account has paid credit; the parts, the vocabulary hint and the live text are tested with Chromium's fake microphone only |
| Our words recognised | **done**: Cendr, Consciousness, Confronter, Hide, Albert, Applis, Studio, ChatGPT, Claude, Gemini given to the transcription model as a hint, with what was already said in the same recording (continuity between parts). **Never client names** (Hide protects them) |
| Push-to-talk | **done** in the chat: hold **Ctrl + Maj + Espace** to talk, release to get the text; a quick press keeps the microphone on until the next press; Échap cancels. Shown in the microphone's tooltip. Works only while Cendr's tab is in front (a browser cannot listen to the keyboard elsewhere; that needs a desktop app) |
| Robustness | **done**: a part that fails is retried once; if one is still missing the text lands in the box to be read (never sent unread) with a warning; quota or switch-off stops the recording and keeps what was written; silent parts are not sent (cost, and models invent text on silence); known artefacts ("Sous-titres réalisés par la communauté d'Amara.org") dropped |
| Cost | Each part costs at least one second of dictation; cleanup adds a small model request (tokens counted under "Dictée vocale") |
| Tests | unit 9 new (`tests/unit/dictation.test.ts`: cleanup rules, artefacts, hints, model answer accepted or not, cutting at pauses); end to end 3 new (`e2e/chat-ux.spec.ts`: cleanup and "Voir l'original", hold-to-talk with live text, quick press and Échap) |

## Cendr Consciousness — memory shared across models (2026-11-06)

Design, threat model, permission matrix and measured performance: `docs/CONSCIOUSNESS.md`.

**2026-12-23 — founder's request** ("il faut vraiment que ça soit comme une IA en elle-même qui gère la donnée"; "quand
je dis c'est une IA, c'est dans le fond, pas forcément la forme"). Done on the preview branch: Conscience is one box one
talks to; it files, corrects, forgets once confirmed; it reads each memory again by itself, puts together what says the
same thing, updates what was replaced, retires what is past its date, says what is missing, and shows each change with its
reason and "Annuler". This lifts the earlier rule "nothing is merged without a person" within those limits. Not done or
not proven: **answers and tidying were tested with a simulated AI only** (no provider credit here); the two database
updates (`20261201400001`, `20261201500001`) are not on the hosted database yet — until then the preview works as before
the upkeep; facts are not drawn from uploaded documents by themselves (question open to the founder). The upkeep uses a
few credits of the person whose activity triggers it.

| Feature | Status |
|---|---|
| Learning on our server after each answer (no longer from the browser) | **done**: one job per answer (`memory_jobs`, idempotent, 3 attempts, retried on the person's next turn or "Réessayer"), run with the asker's own session (RLS) |
| Rules on what becomes a fact | **done**: the model proposes candidate facts; deterministic rules decide: personal facts stay private, the assistant's own claims and figures or names the person never wrote go to confirmation, the same fact again only confirms it, a new value replaces the older one (history kept) |
| Versioned facts | **done**: kind (decision, commitment, fact, contact, preference, procedure, note), subject key, active / superseded with the link to the replacement, effective and expiry dates, structured values. "Corriger" writes a new version; "Oublier" removes what an answer taught and brings the previous version back |
| Context Gateway (what any model receives) | **done**: authorised memories only (group: intersection), minus the memories the company keeps away from that provider; the client's key facts always given (max 8); search on current facts only (max 6); conflicts flagged; the person's own not-yet-learned words (to them only); waits up to 2.5 s for a learning still running elsewhere. No context cache: rights are re-checked on every request |
| Cross-model continuity | **done and tested** (integration + browser, simulated provider): a fact told to Claude in an Atlas conversation reaches a colleague's new Gemini conversation, with its source and date |
| Truthful indicators under answers | **done**: "N mémoires utilisées" (the trace saved with the answer: exactly what the model received; "Pourquoi ce contexte ?" lists them with source and date), "Apprentissage…", "N faits appris" / "N à confirmer" from the job's real state, with Oublier / Corriger / Confirmer. Nothing is shown when nothing happened |
| Conversation learning switch | **done**: "Apprend / Privé" in the chat header (the conversation's owner); "don't learn from this message" in the database (`set_message_learning`), used by the rules |
| Client living brief | **done**: "Ce que Cendr sait sur <client>" on the client page (decisions, commitments and dates, figures, contacts, preferences, recent changes with the old value), and "Continuer avec Claude / ChatGPT / Gemini" |
| Consciousness hub (`/memory`, now "Conscience") | **done**: real counts, what waits for confirmation, access requests to decide, recent learning, own requests, governance links |
| Temporary access and access requests | **done**: "Demander l'accès" from a link to a client (the page reveals nothing, even for an unknown id); decided by the Owner, client Admins or the requester's manager (if they can open the client), for 7/30 days or without end; expiry needs no job (checked at read time) |
| Provider restrictions per memory | **done**: Admins with the permissions scope choose which models may receive a memory; the person is told when an answer was made without it |
| Rights for the interface | **done**: `client_permissions()` (same predicates as the database policies) |
| Team memory (a space per team) | **not started** (designed in `docs/CONSCIOUSNESS.md` §9) |
| Sharing a single fact with someone outside a client | **not started** (temporary access to the whole client is built) |
| Extraction quality with real models | **checked with ChatGPT (gpt-6-luna) on 2026-11-07**, `e2e/consciousness-real.spec.ts` (run with `E2E_REAL_AI=1`): facts learned, recalled by a colleague in a new conversation with sources, nothing made up (no SIRET), budget replaced. The run found and fixed 4 problems (see "Quick fixes, 2026-11-07"). **Claude and Gemini not run here** (no key in this environment) |

## Chat at ChatGPT level (2026-11-06)

| Feature | Status |
|---|---|
| Sidebar: rename, pin, archive, delete from a discreet menu | **done**: pins and archives are per person; "Épinglées" section, "Archivées (n)" list |
| Answer status in the sidebar | **done**: a live mark while an answer is being written (also after leaving the conversation: the server keeps writing; also from another device), a dot once it is ready |
| Edit an earlier prompt and run it again | **done**: the message and what follows are set aside on the server (with what was learned from them); refused if a colleague wrote after it |
| Copy own message, copy answer, copy code | **done** |
| Ready-to-send blocks (email, message, LinkedIn post, prompt, text) | **done**: cards to edit and copy, one rule in the system prompt for every model; most answers have none |
| No more "Continued with…" banners | **done**: each answer's header names its model |
| Jump to the latest message; reading position kept; drafts kept per conversation | **done** (drafts in this browser's storage, reading position for the tab) |
| Paste files and screenshots into the input | **done** |
| Keyboard: Esc stops the answer, Ctrl/Cmd+Shift+O new conversation, Ctrl K search | **done** |
| Resuming the live text of an answer started before a reload | **partial**: the answer is finished and saved by the server and appears when done (no word-by-word replay) |

## Dictation and Applis (2026-11-06)

| Feature | Status |
|---|---|
| Dictation bar | **done**: live voice level, time, Annuler, Stop (the text goes into the input to be read; never sent), "Envoyer directement" |
| Dictation while switching tab, window or application | **done within the browser's limits**: the recording continues (the browser keeps the microphone; the tab title shows "● Dictée en cours"). It stops if the tab is closed or the person leaves the conversation in Cendr. Dictating into other applications needs a desktop app (not built). Mobile browsers may pause the microphone when the app goes to the background |
| Applis: one page | **done**: "Accès rapide" (favourites, then recently used), search, departments, shelves; optional form fields folded under "N options de plus" |

## Refinement brief (2026-11-07): workspace, logos, neutral themes, Apps

| Feature | Status |
|---|---|
| "Qui ?" when adding colleagues | **done**: a searchable list (first name, last name or e-mail; case and accents ignored), several people, each once, chips to remove, ↑ ↓ Entrée Échap, empty state, 80 shown at once with "refine the search" beyond. The transfer dialog got the same search |
| Providers' logos instead of the robots | **done**: OpenAI, Claude and Gemini logos (LobeHub Icons, MIT; trademarks of their owners) on a neutral disc everywhere a model is shown (answers, picker, @ menu, Confronter, client brief, memory rules, next to model names); "Auto" is a plain sparkle; a thin ring breathes while a model works. Robot images and their generator removed |
| Thinking column beside the chat | **removed**: the conversation is centred; who is answering is shown under each answer, as before |
| Double-click to rename | **done**: double-click the title in the chat header, Entrée saves, Échap cancels, a click elsewhere saves; the sidebar updates at once; a hidden button does the same from the keyboard |
| Workspace on the right (artifacts) | **done**: any model can write a document, a spreadsheet, a presentation or a code file in an `artifact-…` block (the instruction is in the system prompt for every provider); it opens on the right (resizable on a large screen, full screen on a phone): page view, slides one by one, table, code; versions (the AI's and edits by hand), "Modifier" (a person's edit is posted to the conversation without an AI answer, masked by Hide like any message, so the next answer starts from it), downloads PDF / Word / Markdown, Excel / CSV, or the code file, built on our server. Ordinary answers, short tables and images stay in the conversation. **Tested with the simulated provider**; real models were told the format but not run on it here (no credit left on this environment's OpenAI account) |
| Microphone in long app fields | **done**: every long text field of an app's form (e.g. Préparation de rendez-vous → Objectif) has the chat's dictation; the text is added after what is there, never sent automatically; off when the company switched dictation off |
| "@Albert" (meetings) | **done**: in any conversation, "@Albert …" answers that message with Meeting Prep's instructions, or Meeting Minutes' for minutes, summaries and action items (same engine, history and permissions as the apps; refused if the person may not use them). In the "@" menu alone or in a group |
| "/" shortcuts | **done**: "/" lists "Créer ici" (document, presentation, spreadsheet, image) before the apps; a shortcut puts a starting sentence in the input (or turns Image on) |
| Light and Dark themes | **done on main**: neutral tokens (white / true black, greys, no blue or violet cast); the accent is monochrome (black on light, white on dark); avatars of initials and models use theme tokens; decorative tints (colleagues' bubbles, client summary) only in expressive themes |
| Apps audit | **recommendations written** (`docs/APPS.md`); nothing deleted or hidden in this step |
| Languages | **checked**: no interface text hard-coded in the code (lint rule + search). "Le PDF est un document test." in Consciousness → Recent activity is the title of a memory entry (content in the language of its source), not interface text; it is not translated on purpose |
| Composer in a narrow column | **done**: with the workspace open (or a small window) the composer's labels ("Auto", "Masquage auto") give way to icons, so the send button never slides under the workspace (found by the browser test) |
| Resizable sidebar | **done on the Liquid Glass branch**: drag the expanded menu's edge (224–420 px), arrows from the keyboard, double-click to restore; kept in a cookie and applied before the first paint; collapse button and phone drawer as before. Main has no collapsible sidebar yet (it comes with the Liquid Glass design) |
| Glass Clear / Atmosphère colours (Liquid Glass branch) | **done**: surfaces carry no colour and the accent is monochrome (composer halo, Protect, send button, switches) except in Atmosphère with the tinted glass, the only place for expressive colour; the "Verre" choice is shown in Atmosphère only; Sombre on true black, Clair on neutral white. Two leaks found and fixed: colour fringes at glass edges, and a reddish rim line in every theme (the glass library could not read oklch() colours). Checked on screenshots of Transparent, Teinté, Sombre and Clair |
| Waylume animation (Liquid Glass branch) | **fixed**: the smoothness check added on 2026-11-07 froze the scene on computers that could not keep 45 frames a second. It now never freezes it: after 6 s below 30 frames a second it only draws it lighter. Checked: after 25 s the scene is still moving at full quality |
| Launch scenario with the render worker | **14/14** including a real MP4 (the local worker needs `HYPERFRAMES_BROWSER_PATH` pointing to the headless Chromium in this environment) |

## Quick fixes (2026-11-07): images, glass, dictation, speed, real-model test

| Feature | Status |
|---|---|
| Images in the chat (ChatGPT's image model, `chatgpt-image-latest`, configurable with `CHAT_IMAGE_MODEL`) | **done**: "Image" button in the input (or a request such as "crée une image de…", "change le fond de cette photo"): creates an image from a description, or changes an attached photo; shown in the answer, downloadable, kept like an attached file; credits per image set in our console (Modèles → Images, placeholder 60 credits / $0.06 estimate, to check on OpenAI's pricing page); a company can switch it off (Administration → Modèles). Regenerate and Confronter are not offered on an image answer. **Tested with the simulated provider only**: this environment's OpenAI account has no image credit |
| Dictation display | **done**: while recording, the bar takes the whole toolbar line (no overlap with the buttons, aligned) |
| Glass: "Transparent" (default) or "Teinté violet" | **done on the Liquid Glass branch**: Apparence → Verre; neutral glass with no colour cast by default |
| Speed: long conversations | **done**: typing no longer redraws every message (memoised timeline and Markdown). Measured in a 40-exchange conversation (headless browser, software graphics): typing a sentence 0.64 s, 0 long task (was about 3 s with long tasks) |
| Speed: animated backgrounds (Liquid Glass branch) | **done**: Waylume capped at 60 frames a second (120 Hz screens drew twice as often), and the page's frame rate is watched while it moves: below smooth, the scene gets lighter, then still, for the session; big glass panes no longer use the lens filter over a moving background; our own WebGL backgrounds at half resolution (Aurora: 8 → 56 frames a second in the same test). Waylume Nuit stays heavy on weak graphics chips: there it now ends up still rather than slowing the chat |
| Consciousness with a real model (ChatGPT) | **done**: 4 problems found by the real model, fixed and covered by unit tests: (1) a client's contact person was kept private (the instruction "about the person" was ambiguous); (2) a contact's key was built from the Hide placeholder ("person_1"), which another conversation could have replaced; (3) an answer restating the memory to a colleague produced "à confirmer" duplicates; (4) a new budget written with the old value next to it ("18 000 € au lieu de 15 000 €") went to confirmation. Also: a key fact that replaced an older value now says so to the model, so it says "the budget changed" rather than calling its earlier answer a mistake (unit-tested; the real-model check of this last point was cut short when the environment's OpenAI account ran out of credit) |

## Liquid Glass experiment (branch `experiment/liquid-glass-v18`)

| Feature | Status |
|---|---|
| Second Waylume background "Waylume Nuit" (founder's export, verbatim) | **done**: Apparence → Atmosphère → Waylume Nuit; loaded only when chosen |
| Lighter rendering on weaker computers | **done**: no graphics chip → still frame; a struggling chip → half resolution (a quarter of the pixels) and flat glass; "Fond animé" off → still |
| Waylume licence for commercial use | **to confirm by the founder** |

## Tests (2026-11-06: Consciousness, chat, dictation, Applis)
| Suite | Result |
|---|---|
| Type check, lint | pass |
| Unit (Vitest) | 269 pass (incl. `tests/unit/learning.test.ts`: rules for facts, grounding, supersession) |
| Integration (real local database, real users and RLS) | 229 pass, incl. `tests/integration/consciousness.test.ts` (20 acceptance tests; the extraction model is **mocked**) |
| Context Gateway timing (local database, simulated embeddings, 20 runs) | p50 89 ms, p95 111 ms (target p95 < 300 ms; the embeddings provider's network time is not included) |
| End to end (browser, simulated provider) | `e2e/consciousness.spec.ts` (Claude → colleague's Gemini, with sources; budget replaced), `e2e/chat-ux.spec.ts` (5 steps). Whole suite on the Liquid Glass branch (main merged in): 126 tests; the first run had 3 failures (two ambiguous test locators, and one real bug: the sidebar's "…" menu was not clickable under the glass styles), fixed, and the affected files then passed in full |

## Our console: versions, preview, Debug with Claude Code (2026-11-02)

Founder's request: see a boss's and an employee's view of the version that runs, launch new versions from the
console for every company, numbered v1.1, v1.2… and shown in the console and the customers' app; a Debug part with
Claude Code. Recorded in CLAUDE.md §11.

| Item | Status |
|---|---|
| Version number (`release.json`, v1.0 today) shown in the account menu of the app and of our console, and at `/api/version` | **done** |
| **Versions** page (Plateforme → Versions): live version, the changes the next launch will publish, "Lancer la v1.x" with confirmation, recent launches, history | **done**; launching needs the GitHub setup (DEPLOY.md, part 5), **not tried online yet** |
| Launch workflow (`.github/workflows/release.yml`): next version written and tagged, database updated, then the production branch moved (Vercel publishes the site for every company), release notes, then the check | **written, not run yet** (needs the setup); the render worker is not part of it until it is hosted |
| **Aperçu** page: the live version opened by a demo boss and a demo employee of a fictional company; 12 screens checked (errors, sign-in, the employee refused from Administration) with captures; "Vérifier maintenant"; history | **done**; the check itself ran for real against the local server (12/12) and is tested end to end; online it runs after each launch once set up |
| **Debug** page: request → Claude Code (GitHub Actions, `claude-code-action`) prepares a branch with the checks → pull request → Accepter / Refuser in the console → leaves with the next launch | **written, not run yet**: needs the GitHub token and a Claude key or subscription token |
| Rollback to a previous version from the console | **not started** (Vercel's "Instant Rollback" can bring the site back; database changes stay) |

**Important change of habit:** once the setup is done, my own work is no longer published by itself: it appears in
"Prochaine version" and goes live when the founder clicks "Lancer".

## Connecting the real AIs (2026-11-02)

- **"Tester chaque modèle"** (Platform → État des fournisseurs): tries every enabled chat model, the search index model,
  the dictation model and the avatar image model for real, one line each, with the reason in plain words. **done**
- **Out-of-credit errors recognised for every provider** (Anthropic answers 400, Google 403 "billing", some 402): shown
  as "compte du fournisseur sans crédit" instead of "demande refusée". **done**, unit-tested.
- **First real run (2026-11-02, from our work environment, OpenAI key only):** every OpenAI model name is recognised;
  GPT-6 Luna answers; GPT-6.1 Sol, GPT-6 Astra and the embeddings model fail for **lack of credit** on the OpenAI account;
  the dictation (`gpt-4o-transcribe`) and avatar (`gpt-image-1.5`) models are available to the key. Claude and Gemini:
  no key yet. **To do by the founder:** credit on OpenAI, Anthropic and Google keys with billing, all three in Vercel
  (`docs/DEPLOY.md`, Partie 4), then "Tester chaque modèle" online.
- Documents added while embeddings were unavailable stay searchable by their words only (no automatic re-indexing yet).
- **Fixed (founder's report, 2026-11-03):** in test mode the provider health page showed every provider as working, Gemini included without a key. It now says "Mode test", counts only real keys, and turns the live tests off.

## Tests (Step 13, chat improvements, speed and light theme)

| Suite | Result |
|---|---|
| Unit (`pnpm test`) | 259 passed (new: colleague mentions, automatic titles, web search and PDF rules, the test model's search, the robots' face) |
| Integration (`pnpm test:integration`) | 207 passed (`step13.test.ts`, 8: invitation-only sign-up, credits only, launch switches, our team's apps, favourites and most used apps, automatic titles, web search switch and rate) |
| End to end (`npx playwright test`, test provider, render worker running) | 109 passed: last full run 102 passed with 3 failures caused by test expectations (fixed), then the three files concerned run again: 37/37. New: `step13.spec.ts` (9: onboarding and checklist, our console's Applis, Applis and favourites, "/" in the chat, "Coucou Claude" with web search and title, PDF, Hide menu, robots, invitation only) and the colleague mention in `collab.spec.ts`. The group chat and Hide screens were also checked in the light theme (`E2E_THEME=light`) |
| Type check, lint, production build | OK |

**Found and fixed by these runs:** pages now show a loading shape at once, after which a page can no longer answer "404": a conversation or client the person may not open answered "not found" with the wrong code (200). The proxy now answers a real 404 before the page starts (no data was shown either way). The first automatic title kept the provisional one (the start of the first message): fixed.

## Tests (Step 12)

| Suite | Result |
|---|---|
| Unit (`pnpm test`) | 238 passed (9 new: client detection, natural mentions, dictation recordings and credits) |
| Integration (`pnpm test:integration`) | 196 passed (12 in `step12.test.ts`: clients for everyone, deletion rules and files, Manager scope and team rule, Managers never read conversations, participant rights, transfer fork, personal memory privacy, automatic memory authorship and access, company switches, dictation rates) |
| End to end (`npx playwright test`, test provider, render worker running) | 93 passed (6 new in `step12.spec.ts`: client from the sidebar, link suggestion, automatic memory with Undo, dictation with a fake microphone, personal notes, admin switches, deletion for good); older specs updated for the sidebar clients and the transfer fork |
| Type check, lint, production build | OK |

**Bug found and fixed by the tests:** after transferring a *group* conversation, the sender was sent to an empty page
instead of their copy (a live "participants changed" update fired on the old page). Fixed in `chat-view.tsx`.

## Tests (Step 11)

| Suite | Result |
|---|---|
| Unit (`pnpm test`) | 229 passed (6 new: characters, prompt rules, photo checks, avatar URLs) |
| Integration (`pnpm test:integration`) | 185 passed (5 new: the avatar URL is server-only and ours only, colleagues only, the bucket is closed to signed-in people, the rate is for our team only) |
| End to end (`npx playwright test`, test provider, render worker running) | 87 passed (4 new: the avatar moment in onboarding, privacy between companies, the assistants in the chat, back to initials), including the launch scenario of CLAUDE.md §10 and real MP4s |
| Type check, lint, production build | OK |

Screenshots for the founder: `docs/screenshots/step-11/`.

## Tests (Step 10)

| Suite | Command | Result |
|---|---|---|
| Unit (Steps 1–9, and the security fixes: placeholders written by people made inert, answers restoring only what the model was shown, values already protected replaced in the instructions, redirects resolved like the browser does) | `pnpm test` | 223 passed |
| Integration (Steps 1–9; 6 new from the security review: unconfirmed accounts cannot take an invitation, a deactivated employee cannot hand a client over, handovers and AI suggestions disappear with the access, pending suggestions stay private to their proposer, seats cannot be exceeded by reactivation, server-only functions stay closed, passwords cleared by the server only) | `pnpm test:integration` | 179 passed |
| End to end in Chromium (test provider, render worker running) | `npx playwright test` with `node worker/dist/index.js` | 83 passed, including the **launch scenario of CLAUDE.md §10** (`e2e/launch.spec.ts`, 15 steps in 14 tests, five people in five browsers, a real MP4), run again on a database rebuilt from the migrations |
| Real model | `pnpm test:smoke` | not run (founder decision: real-model tests once keys and credit exist) |
| Database rebuilt from the migrations | `pnpm db:reset`, then all integration and e2e tests | OK |
| Type check (app and worker), lint, production build | `pnpm typecheck`, `pnpm lint`, `pnpm build` | OK |
| Worker Docker image | `.github/workflows/worker-image.yml` (built on GitHub's machines) | builds; tools checked inside; a render inside the container is still to try once it is hosted |

**Launch scenario (CLAUDE.md §10), automated with the simulated AI:** 1. our team creates a plan, the Owner signs up and gets it · 2–3. Olivier and Nathalie (finance) join, Client A restricted to Olivier, Client B open · 4. the Owner adds a Client A document and memory entry · 5. Olivier asks ChatGPT, Source Proof shows the contract passage · 6. Claude continues with the whole conversation · 7. an IBAN and a client name reach the model as placeholders, Olivier sees the real values · 8. a finance question suggests Nathalie · 9. Nathalie added from a chosen message, `@Claude` uses only what both can access, and typing `[IBAN_1]` does not give her Olivier's IBAN · 10. Confronter (three answers, critiques, synthesis) · 11. a conversation becomes a tool, the Owner publishes it, a member finds it · 12. Proposal Writer, then Motion Design renders a real MP4 · 13. Client A handed to Nathalie with a Smart Handover, Olivier loses access · 14. Marc (no access) and Olivier get nothing of Client A by page, file link, API, AI or search · 15. the Owner sees usage and the activity log; our team sees the company's usage and margin but no conversation.

Screenshots for the founder: `docs/screenshots/step-10/` (launch scenario), `docs/screenshots/step-9/` (consoles), `docs/screenshots/step-8/` (videos); automated runs, simulated AI texts marked "[TEST]".

**HyperFrames check (BUILD_STEPS Step 8), 2026-10-20:** packages `hyperframes`, `@hyperframes/producer`, `core`, `engine`, `player` 0.8.134 (published 2026-10-05; 0.8.181 the latest that day, the project releases several times a day), licence **Apache-2.0** (LICENSE file in the packages; commercial use, modification and redistribution allowed, with the notice kept). Read: the packages' READMEs, the core documentation (composition rules, common mistakes, template). Requirements: Node ≥ 22, Chrome headless shell, FFmpeg. Findings: the producer README is behind its code (`executeRenderJob(job, projectDir, outputPath, onProgress)`); the engine starts Chromium with `--no-sandbox`; the player supports an opaque-origin sandbox, which we use. All HyperFrames packages are pinned to 0.8.134 (npm overrides) so a release cannot change the renderer silently. **GSAP** (required by HyperFrames compositions) is version 3.15.0 under GSAP's "Standard No Charge" licence: free, including commercially, **except** in tools that let users build visual animations without code in competition with Webflow — see open question 13.

## Known issues

- **Code location:** the code is on GitHub (`nayfii/projet1`, branch `claude/amazing-davinci-5th459`), not merged into the main branch yet.
- **Hands-on testing:** until now the app ran only inside this container. Test deployment under way (2026-10-21, `docs/DEPLOY.md`): Supabase project in Frankfurt created by the founder, the 12 migrations applied by `.github/workflows/deploy-database.yml` (this environment cannot reach Supabase or Vercel directly); Vercel project created (Hobby, production branch `claude/amazing-davinci-5th459`, address `projet1-taupe-nu.vercel.app`), simulated AI for the first checks. The founder signed in online on 2026-10-21. Without our own mail server, Supabase's free plan refuses our email templates: its default emails are used (English, the link must be opened in the browser that asked for it, 2 emails per hour, team members only).
- **Online, videos stay "En attente"** until the render worker is hosted (open question 14). Video clips above 50 MB are refused on Supabase's free plan (storage limit), although the app accepts up to 200 MB.
- Google sign-in is untested (needs a Google OAuth client). The button stays hidden until `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED=true`.
- Emails go to the local test inbox (Mailpit). Production needs an SMTP provider; Supabase's default limit of 2 emails/hour must then be raised.
- No ownership transfer (Owner → someone else) and no company switcher for people in several companies (the database supports several memberships, the UI uses the first active one).
- A platform admin who is also a member of a company sees that company's content as a member. Our team should use separate accounts.
- The accent colour is a placeholder until the branding is chosen (the name, Cendr, is in place).
- **Hide is a safety net, not a guarantee.** Detection relies on rules, checksums and the company's lists: uncommon names without a title, client names not entered in the app, data inside images and anything a person turns off are sent as typed. Never present it as 100 % detection.
- **Hide needs `HIDE_ENCRYPTION_KEY` on the server.** Without it, messages with protection on are refused with a clear message (nothing is sent unmasked). Losing or changing the key makes earlier placeholders impossible to restore in old conversations.
- With Hide on, some answers are less precise: the AI does not know who [PERSON_1] or [CLIENT_1] is (by design), and amounts become [AMOUNT_1] if the company turns amounts on.
- Someone can test whether a word is a sensitive term by typing it and seeing it masked. This is inherent to any masking tool; the list itself stays hidden.
- **Embeddings refused by the current OpenAI account** (HTTP 429 "no credits remaining"). Memory still works: entries and documents are saved and found by their exact words ("Recherche par mots uniquement" on documents), but search by meaning only starts once the account has credit, or once embeddings are switched to Google (`EMBEDDINGS_PROVIDER=google` with a Gemini key). Documents read while embeddings were unavailable (or before a change of embeddings provider) are not re-indexed automatically yet: they are found by their words only until they are deleted and added again.
- **Memory is sent in clear to the embeddings provider** (documents, entries, and each question to search them). Hide will not apply there (see open question 5).
- Promotion relies on a person: the AI is asked to remove client details, but the approver must reread the proposal before approving it.
- Memory answers (citations, "I don't know") are tested with the simulated provider only; to check with a real model once the OpenAI account has credit or Claude/Gemini keys exist.
- Scanned PDFs and images inside documents are not read (no OCR). DOCX reading is still not covered by an automated test.
- **OpenAI account:** GPT-6.1 Sol answers "no credits remaining" (HTTP 429 `insufficient_quota`) while GPT-6 Luna works. Until the billing of that OpenAI account is fixed (or a Claude/Gemini key is added), Auto sends writing and analysis questions to GPT-6.1 Sol and the user sees "the provider account is out of credit". Workaround: disallow GPT-6.1 Sol in Administration → Models.
- **Claude and Gemini are untested with the real APIs** (no keys here). The code path is shared with OpenAI, but a first real call should be checked as soon as keys exist (`pnpm test:smoke`).
- **Model prices are placeholders** taken from third-party price lists (October 2026); they drive cost *estimates* only. The platform admin must check them against the official pricing pages (Platform console → Models and pricing). Gemini models use Google's `-latest` aliases, whose price can change silently.
- Quotas are checked before each request: several requests sent at the same moment can go slightly over a limit.
- Context budget uses an estimate of 3.5 characters per token; providers bill with their own counts.
- DOCX text extraction (mammoth) is not covered by an automated test yet (PDF, XLSX and text are).
- The Owner cannot read employees' private conversations (see decisions below), unless someone adds them to a conversation.
- **Collaboration (Step 5):**
  - real time and presence were tested on the local Supabase only; they need Realtime enabled on the hosted project (the migration adds the tables to the publication and the channel policies);
  - sharing history or transferring a conversation shows earlier AI answers as they were written: an answer that used a memory the recipient cannot read can carry its content. The app warns when such an answer **cites** that memory, but cannot detect an answer that used it without citing it, nor what people typed themselves;
  - the conversation's title (by default the start of the first message) is visible to everyone who joins;
  - transferring a client moves only the sender's own conversations about it; conversations about that client where the sender was only a participant lose the sender;
  - a participant who is not responsible for the conversation cannot rename it, link it to a client or delete it; their model choice is used for their own "@IA" but not saved for the conversation;
  - the Smart Handover is drafted from at most the last 24,000 characters of the conversation (or, for a client, its memory entries, document names and the last messages of the sender's conversations about it).
- Ad-hoc decisions taken in Step 1, to confirm:
  - only the Owner and Admins with the "clients" scope create clients (members cannot);
  - an Admin with the "clients" scope sees the name of restricted clients in order to manage them (their memory will stay restricted);
  - the Owner always has access to every client, including restricted ones ("full control").
- Ad-hoc decisions taken in Step 2, to confirm:
  - conversations are private to their participants: the Owner and Admins see usage figures, never the content of employees' conversations;
  - a conversation linked to a restricted client disappears for a participant who loses access to that client (and comes back if access is restored);
  - only our team (platform admin) raises a company's monthly credit limit ("Add credits" for the month); company admins set limits per person;
  - default credit rate: 1 credit ≈ 0.001 USD of estimated provider cost; the DEMO plan has 100,000 credits per month;
  - closing the tab or reloading does not stop an answer (it is completed, saved and charged); the Stop button stops it and only what was written is charged (estimated);
  - Auto mode prefers Claude for writing, GPT for reasoning and code, Gemini for long documents and images, and the cheapest suitable model for quick questions;
  - company admins see the *estimated* AI cost in US dollars (CLAUDE.md §4.8), which reveals our approximate cost to customers: to confirm commercially;
  - the person who started a conversation can delete it permanently (with its files);
  - images are sent to the AI provider as images: Hide (Step 4) will not be able to mask text inside images.
- Ad-hoc decisions taken in Step 4, to confirm:
  - **decided by the founder**: auto-protect on by default; red = visible to the AI, green struck = protected; a click switches an item, also in automatic mode;
  - amounts not masked by default (open question 4), and categories the company turned off are not highlighted at all;
  - employees can turn auto-protect off for a conversation (no locked policy yet); a choice made on a value (protect / leave visible) is remembered while the page is open;
  - with Automatic on, the person's own name and the linked client's name are also masked in the instructions sent to the AI;
  - memory passages are masked in Documents mode; the question used for the search by meaning is sent in its masked form; memory documents themselves are indexed unmasked (open question 5);
  - the person who typed a message, and anyone who can see it, sees the real values (open question 6, relevant for group conversations in Step 5);
  - a click protects or leaves visible every occurrence of the same value, in the message and in its files;
  - a general learning proposed by the AI is dropped if it still contains a placeholder (it points at something specific).
- **Confronter and tools (Step 6):**
  - Confronter has only been run with the simulated provider; with the current keys (OpenAI only, GPT-6.1 Sol refused) the button explains that two different AIs are needed;
  - the credit estimate is rough (expected answer lengths, about 3.5 characters per token); the real cost is what the providers report;
  - stopping a confrontation takes effect between its stages (answers, critiques, synthesis), not in the middle of one;
  - a tool's draft is only as good as the AI's extraction: the creator must reread it, and the approver must read it before publishing it to everyone;
  - a tool run sends its first message automatically only when auto-protect is on; otherwise the filled form waits in the input so the person can protect what they want;
- **Agents, exports and charts (Step 7):**
  - **the OpenAI account is out of credit** (HTTP 429 "insufficient_quota" since the Step 7 agent tests): until it is topped up, every real AI answer fails with "the provider account is out of credit". 7 of the 28 real agent examples could not run;
  - agents were tested for real with GPT-6 Luna only; Claude and Gemini answers to the agents are untested (no keys);
  - the agents' answers are only as good as the files they read: scanned PDFs are not read (no OCR), photos are sent to the model as images (Hide cannot mask text inside images), long files are cut (the AI is told it only has the first part, and the file is marked as such);
  - charts are drawn only when the AI writes a valid chart description; otherwise the answer shows the table and the description as text. The AI could put numbers in a chart that differ from its table: the instructions forbid it, a person must check;
  - the PDF export uses standard fonts: characters outside Western European languages (e.g. emoji, Asian scripts) are dropped from the PDF (Word keeps them);
  - exports contain the real values the person sees (not the placeholders sent to the AI);
  - the Application Review Assistant's rules are instructions to the model: tested for real on one French and one English example (two applications each): no score, ranking or preference, but a model can still fail; the notice tells the employer a person decides;
  - Motion Design and Video Editor come with the render worker in Step 8.
- **Video agents and the render worker (Step 8):**
  - the worker's Docker image cannot be built in this environment (network policy); GitHub builds it at every change and checks the tools inside (since Step 9). The same code, run directly on Node 22 here, made every video of the tests; a render inside the container itself is still to try once it is hosted;
  - the worker needs its own server (a few CPU cores and 4 GB of memory to start) in the EU, with access to Supabase only; it uses the Supabase service key, kept away from the rendering process (see SECURITY.md);
  - HyperFrames starts Chromium without its own sandbox: AI-written code runs as a separate user without the keys, behind a policy that blocks any request outside the job folder;
  - the AI cannot see or hear the Video Editor's clips (only name, length, size): edits like "keep the best moments" are a guess, and the AI says so. No speech-to-text subtitles (open question 8), no music, no transitions;
  - reframing to 9:16 or 1:1 crops the centre of the picture ("fill") or adds bars ("pad"); it does not follow the subject;
  - a Motion Design composition renders in its own format only; another format means asking the AI for another composition;
  - rendering takes time: about 12 s for 4 s of motion in Full HD and 7 s for a 6-second edit in three formats on this machine; one render at a time per worker;
  - video uploads have no progress bar yet (the button shows "Envoi des fichiers… 1/2");
  - duration and size of clips are read by the browser, or from the file's header for MP4/MOV; the worker measures the real files again before cutting;
  - video agents were only tested with the simulated AI (real-model tests at the end).
- Ad-hoc decisions taken in Step 8, to confirm:
  - starting rates: Motion Design 10 video credits per second, Video Editor 4 per second and per format; the demo plan has 2,000 video credits a month (for example 13 animations of 15 s, or 8 one-minute edits in one format);
  - video credits are counted per company (no personal video limit); any participant who can see the answer can make the video;
  - videos can only be made from the two video agents' conversations, while the person may still use the agent;
  - only the person who asked for a render can cancel it; videos are kept until the conversation is deleted;
  - compositions use the Inter font only and only images attached to the conversation (nothing from the internet).
- Ad-hoc decisions taken in Step 7, to confirm:
  - the launch agents are the same for every company, written by our team; a company adapts them (adds instructions, tone, model, memory, roles, on/off) but cannot rewrite their base instructions, so the legal and hiring safeguards always stay;
  - the agents use the company memory (and the client's memory when a client is chosen), except the Application Review Assistant, which uses no memory;
  - a run's files count as the attachments of its first message (5 files, 10 MB each);
  - exports are offered on every finished AI answer (not only the agents'); spreadsheets only when the answer has a table or a chart;
  - CSV uses ";" for French and "," for English; a cell starting with "=", "+", "-" or "@" that is not a number gets a leading apostrophe so a spreadsheet never runs it as a formula.
- Ad-hoc decisions taken in Step 6, to confirm:
  - Confronter uses one model per provider (balanced tier first) and lets the company default's provider write the synthesis; it is refused if the estimate exceeds the credits left this month;
  - the confrontation is placed at the end of the conversation (with the question it confronts shown above it) and its recommended answer becomes the AI's answer for what follows;
  - any participant can confront a question in a group conversation, if everyone there can see that question;
  - "Model" in a tool means: the person's choice, Auto, or one fixed model; "Mon équipe" uses the team set by an Admin on the employee;
  - an Owner or an Admin with the "agents" scope publishes company-wide directly; any approved tool is enabled for every role until an Admin unticks one;
  - Admins with the "agents" scope see team and company tools (to approve them and set roles), never personal ones.
- Ad-hoc decisions taken in Step 5, to confirm:
  - any participant can add colleagues and share up to the history they see themselves; only the person responsible transfers, renames, links to a client or deletes;
  - in a group, people can talk without credits; only messages that mention the AI count against the quota;
  - "@IA" answers with the model selected by the person who wrote it (or Auto); "@Claude" uses the company's balanced Claude model when allowed;
  - the AI context in a group starts at the most recent "joined from" point among current participants, so adding someone with no history also narrows what the AI sees for everyone;
  - Who Can Help suggests only colleagues who are not in the conversation yet and, for a client conversation, who can access that client;
  - an employee assigned to a restricted client can hand it over to any active colleague (the Owner and client admins keep their access anyway);
  - the handover file stays attached to the conversation or client; a later transfer creates a new file for the new recipient.
- Ad-hoc decisions taken in Step 3, to confirm:
  - default rights: everyone reads the company memory, the Owner and Admins write in it; everyone who has access to a client reads and writes that client's memory; the Owner can always read and write every memory;
  - a conversation linked to a client searches the company memory and that client's memory only (no mixing of clients); a conversation without a client searches the company memory and every client memory the person can read;
  - "Proposer des entrées de mémoire" saves approved entries into the linked client's memory, otherwise into the company memory;
  - anyone who can read a client memory can ask for a promotion; only people who can write in the company memory see and approve it;
  - deleting an entry or a document does not change past answers: their Source Proof keeps the passage that was cited, still only for people who can read that memory;
  - an Admin without access to a restricted client sees it as "Client restreint (nom masqué)" on the rights page, and can still set its rights;
  - documents up to 20 MB, the first 400,000 characters are read and indexed; up to 6 passages of 1,600 characters are given to the AI per question;
  - search by meaning (embeddings) consumes credits like any AI call.
- **Admin consoles (Step 9):**
  - margins are **estimates**: AI cost comes from our price tables (placeholders to check) and the tokens returned by the providers, not from their invoices; revenue uses **today's** active seats and the plan's price per seat, so a past month is shown with today's seat count;
  - the $ → € exchange rate is typed by our team (no automatic rate feed);
  - provider health is computed from our own customers' requests: a provider nobody used in 24 hours shows "Pas de trafic" until someone tests it; providers do not send us their status;
  - "Tester maintenant" costs us a few tokens per click (not counted to any company);
  - the activity log has 50 events per page and no export yet.
- **Security review (Step 10):** 16 findings, 14 fixed with tests, 2 accepted or open (SECURITY.md §5); remaining hardening before real customers in SECURITY.md risks 22–25. No external audit yet.
- **E-mail confirmation is now required** (it was off): new accounts confirm from their mailbox. On the hosted project this goes out with the next database update; Supabase's default "Confirm your signup" e-mail then replaces the magic link for a first sign-in.

## Founder decisions (Step 7 report, 2026-10-20)

- **Application Review Assistant — legal review on hold.** The agent stays as built (no scores, rankings or decisions; notice shown). The legal review it needs before being sold for recruitment (EU AI Act, high risk) is parked until the founder reopens it.
- **Real-model tests deferred to the end.** The OpenAI account will be topped up once the platform is finished; the 7 agent examples not run yet (and Claude/Gemini once keys exist) are rerun then with `pnpm test:smoke`.
- **Hands-on access in Step 10.** The founder gets a working online platform once Step 10's deployment is done and the accounts listed there are created.

## Founder requests (product framing, 2026-10-30)

- **Business plan, pricing and plans: handled by the founder, separately.** Claude does not work on them for now (2026-10-30). On the framing page, the plans, credit wording, cost display and plan placement are marked "later, handled separately" and left out of the count.
- **Product name: "Cendr"** — noted by the founder on the framing page (claude.ai artifact "Cadrage de la plateforme"). Not applied in the app yet; CLAUDE.md still says "working name: TBD" until the framing review.
- **Applications: our own agent store, in the style of Canva's "Apps" panel** (corrected 2026-10-30). The founder does not mean an integration with Canva: he means a section in the left sidebar like Canva's "Apps" (tabs "Discover" and "Your apps", categories, most used), filled with our agents (Motion Design, Video Editor and the other agents, plus tools made by the team), which can also be called from the chat (e.g. `@Motion Design`). No third-party integration, so CLAUDE.md §6 is unchanged; it would replace or reshape the current Library (§4.7). The founder says the agentic part is a complement, not the core of the project. **Not built.** Details on the framing page; CLAUDE.md is updated after the framing review, with his approval.

- **Clients, permissions and collaboration (2026-10-30).** The founder set the principles: conversations private by default, client memory shared by access and separate from conversations, three modes (private, collaborative, transfer), roles and permissions applied by the system, memory layers (personal, client, company, conversations). Most of it already exists (Steps 3–5). Proposed next build: a "Clients" section in the sidebar (recent clients, search, add), the client space (summary, my conversations, shared with me, new conversation), privacy and client markers on conversations, one "Share / Transfer" entry, stronger confirmations. **Eight security decisions are waiting on the framing page** (participant rights incl. read-only, a Manager role, departures, admin reading, contributions to client memory, personal memory, deleting clients, the client summary), plus "who can create a client". Read-only participants and personal memory are in CLAUDE.md §6 (not at launch): they move into scope only if the founder confirms them there.

- **Voice dictation (2026-10-30, "très important").** A microphone in the chat: the person speaks, the text appears in the input, they read it and send it. The founder wants OpenAI's transcription model (the AI SDK supports `gpt-4o-transcribe`). Privacy point to document: the voice reaches OpenAI before Hide can mask anything (Hide then masks the written text as usual before it goes to the chat model); a company setting will switch dictation off. Model and timing are on the framing page (recommended: OpenAI, built with Step 12).

- **Our own back-office — second round (2026-11-01).** After V1, an internal interface for our team to run the business: support (SAV) for our customers' platforms, and growth and scale tools (accounts follow-up, activation, usage trends, retention). It will extend or sit beside the platform console. Constraint to keep: support never opens customer content unless the customer grants explicit, time-limited, logged access (CLAUDE.md §3). Not started; to design with the founder after V1.

## Founder decisions — framing (2026-11-01)

The founder answered the 72 points of the framing page (60 as recommended) and clarified the transfer in the conversation. The result is written into **CLAUDE.md §11** (which now wins over older sections). Built next: Step 12 (clients, permissions and collaboration, personal memory, voice dictation) and Step 13 (Applications, our console's app catalogue, launch choices: invitation-only sign-up, credits only, video and Application Review hidden, onboarding checklist, Hide switch, name "Cendr").

## Open questions for the founder

**Step 12:** (a) support access by consent — confirm that the authorization e-mail goes to the conversation's owner (built with the back-office); (b) dictation costs 2 credits per minute and automatic client memory runs one small AI task per answer in a linked conversation: starting values, adjustable in our console.


The founder asked to proceed ("je suis prêt à construire le tout") without answering these yet: the proposals below are applied as **defaults** and can be changed.


1. **Permission categories** — *applied in Step 3 as proposed below.* Proposed meaning: named groups of people (e.g. "All employees", "Management", "Finance") that are granted read and/or write on each memory. Defaults: everyone reads company memory, Owner + Admins write it; anyone with access to a client reads and writes its memory. To confirm.
2. **"Project"** — *applied in Step 5 as proposed below.* It appears in Smart Handover ("a conversation, a restricted client or a project is transferred") but no project object exists elsewhere in the spec. Proposal: no "project" object at launch; handover for conversations and clients only. To confirm.
3. **Client transfer** — *applied in Step 5 as proposed below.* When Client A moves from Olivier to Nathalie, what happens to Olivier's conversations linked to Client A? Proposal: they move to Nathalie together with the client (Olivier loses them too), and the Smart Handover summarises them. To confirm.
4. **Hide and amounts** — *applied in Step 4 as proposed below (switch in Administration → Protection).* masking every amount breaks finance questions (the model cannot compute on `[AMOUNT_1]`). Proposal: amounts are a category the company can switch off, off by default in Automatic mode. To confirm.
5. **Embeddings and sensitive data** — *now concrete (Step 3 is built this way; since Step 4 the question is masked, the documents are not).* documents saved to memory are sent in clear to the embeddings provider (OpenAI or Google) to build the search index; Hide does not apply there (masking would break search). Alternative: a local embeddings model (data stays on our servers, lower search quality, more server cost). Decision needed before real customer data.
6. **Who sees real values in a group chat** — *applied in Step 5 as proposed below.* Proposal: every participant who can see a message sees the real values typed in it (they were shared by a colleague); the AI only ever sees placeholders. To confirm.
7. **Gemini terms** — the free tier of the Gemini API allows Google to use data to improve its products. The production key must be on a paid (billing-enabled) Google project, or on Vertex AI in an EU region.
8. **Meeting Minutes with audio** — *not built yet (Step 7 accepts notes and transcripts only).* Needs a speech-to-text model (e.g. OpenAI or Gemini audio input), which is another data flow to document, and costs credits per minute of audio. To confirm before building it.
9. **Knowledge export** — a company could export its whole memory (entries + documents) in open formats, which proves it is not locked in. Not in the launch spec; to confirm whether to add it.
10. **AI provider keys (Step 2)** — to test Claude and Gemini for real, the platform needs an Anthropic API key and a Gemini API key from a billing-enabled Google project (`ANTHROPIC_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`). The current OpenAI account needs credit: GPT-6.1 Sol is refused with "no credits remaining".
11. **Value of a credit** — proposal: 1 credit ≈ 0.001 USD of estimated AI cost (so 100,000 credits ≈ 100 USD of AI per month). The number of credits per plan and per seat should be decided together with the price (€30–40 per user per month).
12. **Showing the estimated AI cost to customers** — *decided (2026-11-01): credits only.* Estimated costs stay in our console (Step 13).
13. **GSAP licence (Motion Design)** — HyperFrames compositions are animated with GSAP, whose free licence excludes "tools that allow users to build visual animations without code" competing with Webflow's animation features. Our agent generates animations from a brief, which may fall in that grey zone. Options: ask Webflow for written consent, have a lawyer read the licence, or switch compositions to CSS animations (HyperFrames supports other animation drivers; CLAUDE.md names GSAP, so switching needs your approval). Decision needed before selling Motion Design.
14. **Render worker hosting** — the worker needs an always-on EU server (or container service) with FFmpeg and Chromium, separate from the app. To choose at Step 10 with the rest of the hosting.
15. **Test deployment accounts (Step 9)** — to click-test online, the founder creates a Supabase project (Frankfurt) and a Vercel project (Frankfurt), then adds the keys in GitHub and Vercel settings, following `docs/DEPLOY.md`. Both free plans are enough for testing; Vercel's free plan is for non-commercial use, so a paid plan (or another EU host) is needed before selling. Optional: Resend (with a domain) to email people other than the founder.
