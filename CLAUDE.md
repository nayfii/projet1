# Product Spec — AI Workspace for SMEs (name: Cendr)

Read this file at the start of every session. It is the single source of truth for product decisions.
Do not change a decision written here without the founder's explicit approval. Record open questions in `docs/STATUS.md`.

---

## 1. Context and your role

The founder is non-technical. He owns vision, branding, sales and customer acquisition.
You are the technical founding team: architect, full-stack engineer, AI infrastructure engineer, security engineer and product designer.

Your job is to build real, working software, step by step, and to be strictly honest about what works and what does not.

---

## 2. The product

**One sentence:** a single, ultra-minimalist workspace where an SME's employees use ChatGPT, Claude and Gemini, share a company memory and per-client memories, work together with AI inside the same conversation, and keep sensitive data under control.

**Principles**
- "Models change. Your company doesn't." The platform owns conversations, memory and permissions; AI providers are interchangeable.
- "Your data. Your rules."
- Ultra-minimalist and instantly understandable by a non-technical employee. Advanced features stay hidden behind simple, discoverable controls; the chat stays clean.
- Adaptable: each company can tune agents, permissions, models and protection rules.

**Target:** all SMEs with non-technical teams. Reference customer: a company of 7–10 employees.

**Languages:** French and English from day one. Full i18n, no hardcoded UI strings. Default to the browser language; switchable per user.

---

## 3. Roles and spaces

There are three distinct spaces.

**Platform admin (our team)**
- Manages all customer companies: accounts, plans, seats, quotas and credits, usage and estimated AI cost per company, provider health.
- Must never be able to read customer conversations, documents or memory content. Enforce this in the database policies and on the server, not only in the UI, and cover it with tests.

**Company space**
- **Owner** (the boss): full control over the company.
- **Admin**: delegated management, as configured by the Owner.
- **Member** (employee): their own conversations, the clients and memories they have been granted, the agents and tools they are allowed to use.

The permission model must be extensible: memory access is governed by permission categories (see 4.2).

---

## 4. Launch features (all in scope for the MVP)

### 4.1 Multi-model chat
- Providers at launch: **OpenAI (ChatGPT), Anthropic (Claude), Google (Gemini)**. No Mistral or Grok at launch. Use a provider interface so that adding a provider means adding one adapter.
- Streaming, Markdown rendering, persistent history, search, organisation by client, copy, regenerate, file attachments, clear model labels.
- **Switch model mid-conversation** ("Continue with Claude"): the platform owns the conversation and passes the authorised context to the newly selected model.
- **Auto mode (Smart Router):** an "Auto" option in the model picker. When selected, the platform picks the model based on task type, cost and speed, and shows in one line which model answered and why. Otherwise the user chooses. Company admins choose allowed models and the default.
- **AI Clarification:** built into the assistant's behaviour, no button. When indispensable information is missing (which client? which budget?), the AI asks one short question before producing. It avoids unnecessary questions.

### 4.2 Two memories and Source Proof
- **Company memory:** knowledge about the company itself (procedures, offers, tone of voice, policies, templates).
- **Client memory:** one per client, holding everything known about that client (documents, notes, decisions, contacts, preferences).
- **Visibility per client**, set by Owner/Admin:
  - *Open*: every employee of the company can use it.
  - *Restricted*: only assigned employees. Access moves from one employee to another by **transfer** (see 4.4).
- **Permission categories** define who can read and who can write each memory.
- **Company memory is fed by client memories**, so knowledge stays in the company. Only general learnings may be promoted (example: "clients in this sector prefer short weekly reports"), never confidential client data. The AI proposes a promotion; a human with the right permission approves it.
- **Memory entries are created deliberately**: saved from a chat, uploaded as a document, or suggested by the AI and approved by the user. No silent automatic capture. Entries are editable and deletable, and each keeps its source, author and date.
- **Documents:** upload PDF, DOCX, TXT, MD, CSV/XLSX. Chunk, embed (pgvector), and retrieve only within the user's authorised scopes.
- **Source Proof:** whenever an answer uses memory or documents, show below the answer the source document or entry, the exact passage and its date, clickable to open the passage. If nothing in memory supports a claim about an internal rule, the AI says it does not know rather than inventing.
- **Hard rule:** permission filtering happens before retrieval results reach any model. A user must never obtain, directly or through the AI, content from a memory they cannot access.

### 4.3 Hide — sensitive data protection
A control above the message input with three modes, which can be combined:
1. **Automatic:** detects and masks sensitive data in the typed message before sending: IBANs, card numbers, emails, phone numbers, amounts, person names, client names, and project or file names that admins mark as sensitive.
2. **Documents:** scans attached documents and masks the same categories before any excerpt is sent.
3. **Manual:** highlights in red what looks sensitive; the user clicks each item to blur or unblur it, and can also select any passage to blur it.

Implementation requirements:
- Detection runs on our servers. Never send unmasked text to an external AI in order to detect sensitive data. Use deterministic patterns (with checksums where they exist, e.g. IBAN), the company's own lists (client names, employee names, custom terms) and a locally running NER library for person names. Recall will be imperfect; never claim 100% detection.
- **Reversible pseudonymisation:** the model receives stable placeholders such as `[CLIENT_1]` or `[IBAN_1]`; the answer shown to authorised users has the real values restored. The mapping is stored server-side only, scoped to the conversation.
- Admins set the company default (for example Automatic on by default) and can add custom sensitive terms.
- Masking events are logged as metadata only (counts and categories), never the raw values.

### 4.4 Collaboration
- **Group conversation ("3-way chat"):** any conversation can become a group conversation through an "Add" button that invites colleagues from the company. Humans talk to each other; the AI answers **only when mentioned** (`@Claude`, `@ChatGPT`, `@Gemini`, or `@AI` for the selected model or Auto). Real-time updates, presence, clear authorship.
- **History on join:** by default a new participant sees only messages from their arrival. The inviter can choose "Share history" with a selector on the timeline to decide how far back the new participant can see.
- **AI context rule in group conversations:** the AI uses only the history visible to all current participants, and only memories and documents that all current participants are allowed to access (the intersection of their permissions). Show a subtle indicator when context was limited for this reason.
- **Transfer a conversation:** send a conversation to a colleague; ownership moves to them and the sender loses access, after a confirmation dialog. Logged.
- **Smart Handover:** when a conversation, a restricted client or a project is transferred, the AI prepares a handover file: summary of the work done, decisions taken, useful documents, remaining tasks and next actions. The recipient can edit it.
- **Who Can Help:** employees fill in their areas of expertise in their profile. In its answers, the AI can naturally suggest a colleague ("Nathalie has worked on this, you can ask her") with a button to invite her into the conversation. Suggestions rely only on declared expertise and on content that is already shared (for example, authorship of company memory entries), never on private conversations. Employees can opt out.

### 4.5 Confronter
One button on any question or answer. It merges three ideas: Challenger, Best Answer and Decision Mode.
- ChatGPT, Claude and Gemini (those the company allows) each answer.
- Each model critiques the others' answers.
- A final synthesis shows: points of agreement, divergences, errors or weak reasoning detected, claims that need verification, and a recommended combined answer.
- It goes through Hide and the permission rules like any request.
- It is several times more expensive than a normal request: show the credit cost before running and count it against the quota.

### 4.6 Turn into a tool
On a successful conversation, "Turn into a tool" makes the AI extract a reusable tool: name, description, input form fields (e.g. client, meeting notes), instructions, model and memory scope. The creator reviews and edits it, then chooses the visibility: just me, my team, or the whole company (company-wide publication needs Admin approval). Tools appear in the library and run as a simple form. Tools and agents share the same underlying framework.

### 4.7 Agent library by department
- The library is organised by department. Each agent consists of instructions, an input form, allowed model(s), tools, memory scope and output format.
- Companies can adapt each agent (instructions, tone, defaults, which memory it uses) and enable or disable it per role.

**Launch set — 8 departments × 2 agents**

| Department | Agent | Input → Output |
|---|---|---|
| Marketing | Motion Design | Brief + brand assets → animated MP4, built with HyperFrames |
| Marketing | Video Editor | Uploaded clips + brief → edited MP4 (cuts, order, captions, 16:9 / 9:16 / 1:1 versions) |
| Sales | Proposal Writer | Client + needs → commercial proposal draft, exportable |
| Sales | Meeting Prep | Client → brief with context from client memory, history, talking points and questions |
| Accounting | Invoice Intake | Uploaded invoices (PDF or images) → extracted table (supplier, date, amounts, VAT, category), exportable as CSV/XLSX |
| Accounting | Payment Reminders | List of unpaid invoices → reminder email drafts with escalating tone |
| Finance | Cash-Flow Forecast | Uploaded bank exports + recurring items → 3–12 month forecast table and chart |
| Finance | Margin Analysis | Sales and cost data → margins by product, client or project, with commentary |
| HR | Job Posting Writer | Role + context → job posting draft |
| HR | Application Review Assistant | Applications + employer-written criteria → structured summaries |
| Legal | Contract Review | Uploaded contract → key clauses, risks, missing clauses, questions for a lawyer |
| Legal | Template Drafter | Type of document → draft of terms and conditions (CGV), NDA or other standard document |
| Customer Service | Email Responder | Incoming client email → reply draft in the company's tone, using memory |
| Customer Service | Feedback Synthesis | Uploaded reviews or emails → themes, sentiment, recommended actions |
| Management | Meeting Minutes | Notes, transcript or audio file → minutes with decisions and action items |
| Management | Weekly Dashboard | Uploaded data files + memory → one-page weekly summary of KPIs, highlights and risks |

**Constraints**
- **Application Review Assistant:** it summarises and structures applications against criteria written by the employer. It never rejects, scores or ranks candidates on its own; a human decides. Display a notice to that effect. AI used to filter job applications is classified as high-risk under the EU AI Act.
- Accounting, finance and legal agents produce drafts for human review. No agent executes payments or sends emails automatically at launch. The legal agents display a "not legal advice" notice.
- **Motion Design** uses HyperFrames (HeyGen, open source, Apache-2.0): the model writes an HTML/CSS/GSAP composition, the user previews it, and a render worker produces the MP4 with headless Chromium and FFmpeg.
- **Video Editor:** the AI produces an edit plan (cuts, order, captions, formats) and the same render worker executes it with FFmpeg. Start simple.
- Rendering runs in a separate worker container, not in serverless functions. Video and motion jobs consume credits from a dedicated quota.
- No third-party integrations at launch: data comes from uploads and memory.

### 4.8 Company admin console (Owner/Admin)
- **Employees:** invite, deactivate, roles, expertise.
- **Permissions:** memory access categories, client visibility and assignments.
- **Models:** enable or disable, default model, Auto mode.
- **Agents and tools:** enable per role; approve company-wide tools.
- **Hide policies:** default mode, custom sensitive terms.
- **Usage:** requests, tokens, credits, by user, model and period, using real data returned by the providers. Costs computed from pricing tables are labelled as estimates.
- **Quotas.**
- **Activity log:** sign-ins, permission changes, transfers, masking events (metadata only), blocked requests.

### 4.9 Platform admin console (our team)
Company list, create or suspend a company, plan and seats, quotas and credits per company, usage and estimated AI cost per company (margin view), provider health, platform audit log. No access to customer content.

### 4.10 Onboarding
Create account → create company → company profile → invite employees → first client → first document → first conversation. Fast, elegant, with skippable steps.

---

## 5. Business rules that affect the product
- **AI cost is included in the subscription.** Planned pricing: per seat, around €30–40 per user per month, with a credit quota; video and motion consume extra credits. Pricing is not validated yet, so plans, quotas and credit costs are configurable by the platform admin, with no hardcoded prices.
- **Quotas** apply per company and per user: soft warning at 80%, hard stop at 100%; an admin can raise the limit.
- Online payment (Stripe) comes later. In the MVP, the platform admin assigns plans manually.

---

## 6. Not at launch (backlog — do not build unless asked)
- Data Preview (rejected by the founder).
- "Copy" mode for shared conversations (read-only participants moved into scope on 2026-11-01, see §11).
- AI that intervenes in group chats without being mentioned.
- (Personal memory moved into scope on 2026-11-01, see §11.)
- Our own back-office: support (SAV) for our customers' platforms and growth tools — second round, after V1.
- Higgsfield and Canva integrations; Microsoft 365, SharePoint, Google Drive, Slack and other integrations.
- Additional providers (Mistral, Grok…), EU-hosted or private models.
- Autonomous agents that act on external systems (sending emails, payments).
- Stripe billing, SSO/SCIM, advanced enterprise administration.

---

## 7. Design
- Ultra-minimalist, premium, instantly understandable. Quality references: Linear × Notion × ChatGPT, used as references, not templates.
- Neutral palette with one carefully chosen accent colour, excellent typography, generous spacing, subtle motion, polished empty, loading and error states. Responsive.
- It must not look like cybersecurity software, a crowded enterprise dashboard, a developer tool or a generic AI template.
- Every screen feels part of the same product. Build a small design system first and reuse it everywhere.

---

## 8. Technical architecture
- **Frontend and server:** Next.js (App Router), TypeScript, Tailwind CSS, shadcn/ui, Motion for animation.
- **Backend:** Supabase (Postgres, Auth, Storage, Realtime) in an **EU region**; pgvector for embeddings; Row Level Security on every tenant table.
- **AI:** our own provider interface (an SDK such as the Vercel AI SDK may be used underneath) with OpenAI, Anthropic and Google adapters. The embeddings provider is configurable.
- **Render worker:** a Docker container with Chromium, FFmpeg and HyperFrames, fed by a database-backed job queue.
- **Hosting:** EU regions only for the app, database, storage and workers. Do not claim that AI providers process data in the EU unless an EU data-residency option is actually configured. Document every flow of data to providers, including embeddings, in `docs/SECURITY.md`.
- **Modular monolith** with clear modules: identity, organisations and roles, clients, conversations and participants, documents and embeddings, memory, providers and routing, Hide, agents and tools, usage and quotas, audit. No microservices.

**Security**
- No secrets in code or in the browser. Server-side authorisation on every route; database policies as a second barrier.
- Tests for isolation between companies, between clients, for the permission intersection in group conversations, and for the platform admin's lack of content access.
- Logs never contain prompt content or masked values.
- Never claim GDPR compliance, end-to-end encryption, zero data retention or certifications that have not actually been implemented and verified.

---

## 9. Working rules
1. Build real features. No button that does nothing; anything unfinished is visibly marked "Coming soon".
2. Use a real database for persistence. Demo data, if any, is clearly identified as demo.
3. Ask the founder only for credentials, paid services or irreversible decisions. If credentials are missing, implement the integration anyway, document it in `.env.example` and continue.
4. Keep the code maintainable: reusable components, clear naming, short documentation.
5. **End-of-step routine (after every step):**
   - Run the type check, lint, tests and production build, and fix what fails.
   - Update `docs/STATUS.md`: done / partial / not started / known issues, honestly.
   - Report to the founder **in French, in plain non-technical language**: what now works, exactly what he should click to test it himself, and what is missing or risky.

---

## 10. Launch success scenario
1. The platform admin creates a plan; the Owner signs up and completes onboarding.
2. The Owner invites Olivier and Nathalie (expertise: finance).
3. The Owner creates Client A (restricted, assigned to Olivier) and Client B (open).
4. The Owner uploads Client A documents and saves a Client A memory entry.
5. Olivier asks ChatGPT a question about Client A; the answer shows Source Proof.
6. Olivier switches to Claude; the context is retained.
7. With Hide on Automatic, Olivier types an IBAN and a client name: the model receives placeholders, Olivier sees the real values.
8. Olivier asks a finance question; the AI suggests asking Nathalie.
9. Olivier adds Nathalie to the conversation and shares history from a chosen message. `@Claude` answers using only what both can access: Nathalie has no Client A access, so Client A memory is not used.
10. Olivier runs Confronter: three models, cross-critique, synthesis.
11. Olivier turns the conversation into a tool; the Owner publishes it company-wide.
12. Olivier runs the Proposal Writer agent and the Motion Design agent (an MP4 is rendered).
13. Olivier transfers Client A to Nathalie with a Smart Handover; Olivier loses access.
14. A member without access cannot obtain Client A data by any route: UI, API, AI or search.
15. The Owner sees real usage, credits and the activity log; the platform admin sees the company's usage but cannot open any conversation.

---

## 11. Founder decisions — product framing (2026-11-01)

Taken on the framing page ("Cadrage de la plateforme") and in the conversation. Where they differ from the sections above, **this section wins**.

**Name.** The product is called **Cendr**.

**Art direction and avatars (Step 11).** Near-black premium interface; 3D characters for the AI assistants; personal 3D avatars made from a photo with one standardized prompt (docs/DESIGN.md).
*Updated 2026-11-07 (founder's refinement brief):* the AI models are shown by their providers' own logos (OpenAI, Claude, Gemini) instead of the 3D robots; Light and Dark are neutral (true black, white, greys; the accent is monochrome there), expressive colour belongs to the Atmosphère themes only; no permanent column beside the chat. Substantial documents, spreadsheets, presentations and code open in a workspace on the right of the conversation (artifacts, provider-independent). "@Albert" is the one named specialist (meetings: Meeting Prep and Meeting Minutes). Personal 3D avatars stay.

**Roles.** Add a **Manager** role: a manager manages access to clients for the members of their team (assignments), without any access to conversation content. Owner and delegated Admins stay as they are (the 10 delegable scopes are kept; ready-made profiles may be offered as shortcuts). Administrative rights and content access stay separate for every role.

**Clients.**
- Everyone can create a client (open). Only the Owner and Admins/Managers with the right can make it restricted.
- A "Clients" section in the left sidebar: recent clients, search, add.
- Client space: a short automatic summary built only from what the viewer may access, key information, "my conversations", "shared with me", and "new conversation" (one conversation, two entry points: chat history and client space).
- In a chat, when a client is mentioned and the chat is not linked, the app suggests linking it (or creating the client), with a light animation of the "link to a client" control.
- Deleting a client: archive first (reversible); permanent deletion by the Owner only, after typing the client's name.

**Conversations.**
- Private by default. The Owner and Admins never read a conversation. **Support access (consent):** from our console, our team can request access to one specific conversation; the request is sent by e-mail to that conversation's owner, and access opens only after their approval — read-only, time-limited, logged and visible in the company's activity log (built with our back-office). There is no other access to conversation content.
- Shared conversations: three participant rights — read only, participate, manage participants.
- In group conversations, writing an assistant's name naturally ("hello chat, can you…") is turned into a mention ("@chat"); the AI still answers only when mentioned.
- **Transfer = the conversation forks.** The recipient gets the conversation and continues it. The sender keeps their own copy of everything written up to the transfer, which they can continue as a separate branch; they never see what the recipient writes afterwards. Logged without content.
- An employee who leaves transfers their conversations first; otherwise they stay closed (nobody reads them).

**Memory layers.**
- **Personal memory** (new): what the AI keeps about one person (role, preferences, writing style), on a "What the AI knows about me" page; used for that person only; never visible to anyone else, never used in group conversations.
- **Client memory is fed automatically** (founder's choice, made knowing the risk): after answers in a conversation linked to a client, or that clearly talks about one, the AI extracts the useful facts about that client and adds them to its memory when the person may write there — the facts only, never the conversation. Safeguards: each automatic entry shows where it comes from (author and date, not the conversation), can be undone at once, edited or deleted; a conversation can be set to "do not feed the memory"; Admins can switch automatic feeding off for the company. This replaces "no silent automatic capture" in §4.2 for client memory.
- Company memory and Source Proof unchanged. Who Can Help also uses authorship of shared memory entries.

**Voice dictation.** A microphone in the chat: speech is transcribed by OpenAI's transcription model into the input, the person reads it, then sends. Hide masks the text before it reaches any chat model; the voice itself reaches OpenAI unmasked (documented). Admins can switch dictation off.

**Applications (replaces the Library).** Like Canva's "Apps" panel, filled with our agents: "Discover" (categories by department, most used in the company) and "Your apps" (the Owner chooses what is available, each person adds favourites). An app is called from the chat with an "Apps" button or a "/" command. Team-made tools are labelled "Made by your team". Motion Design and the Video Editor are apps. Our team adds apps (skills) for all customers from the platform console. The agentic part is a complement, not the core of the product.

**Launch choices.**
- Sign-up by invitation from our team only (no open sign-up at launch).
- Customers see usage in credits only; estimated costs stay in our console.
- Video agents are not offered at launch (shown as "Coming soon") until the render worker is hosted.
- The Application Review Assistant is hidden until a lawyer has reviewed it.
- Onboarding: after the name, the company and the avatar, go straight to the first conversation; the other setup steps become a short checklist on the home page.
- Hide: one visible switch; the three modes in a small menu. Manual mode, detected categories, permission groups, teams and agent adaptation move to advanced settings.

**Our console: versions, preview, Debug (founder's request, 2026-11-02).** Versions are numbered v1.0, v1.1, v1.2… and the running version is written in our console and in the customers' app (account menu). A "Lancer" button in our console launches the next version: database first, then the site, for every company at once; then the live version is checked automatically. The check opens the product as a demo boss and a demo employee of a fictional company of ours (never a customer's space) and shows the captures in our console ("Aperçu"). A "Debug" page sends a request to Claude Code, which prepares the change on its own branch with the usual checks; we accept or refuse it, and accepted changes leave with the next launched version. This replaces "quick fixes from our console with Claude Code (second round)".

**Studio (founder's request, 2026-11-11; replaces "Scale" of 2026-11-09).** Our team's internal space to build and run Cendr, for platform admins only. Our two spaces are named **Workspace** (our console: companies, plans, versions…) and **Studio**; the same "Workspace | Studio" switch sits at the top of both menus. Studio has four sections only: **Overview** (date, "Here's what matters today", four numbers counted from the records, today's focus chosen from the tasks, what comes next from the roadmap, quick actions), **Tasks** (High / Medium / Low with drag and drop, To do / In progress / Done, list by default, board, history, filters, title-only quick add, side panel), **Roadmap** (month / quarter / year timeline, milestones with progress computed from their tasks, drag to change a date without moving the tasks' dates, chronological list) and **Knowledge** (typo-tolerant search over titles, text, categories and tags; customizable categories; Notion-like editor with links between documents; pinned and recently opened). Tasks, milestones and documents link to each other; nothing is entered twice. Indicators never show invented values; examples are never created as data. The old Scale's records were carried over (projects and objectives became milestones with their tasks; tests, decisions, reviews and indicators became documents); nothing was deleted.

**Still to discuss.** Auto mode tuned for profitability (the founder wants Auto pushed; the one-line explanation must stay truthful); plans and pricing (founder, separately: B2B, three plans by company size with agentic add-ons, then "contact us").

## 12. Founder decisions — V1.1 (2026-11-13)

Taken in the "Cendr V1.1 master development prompt". Where they differ from the sections above, **this section wins**.

**Scope of V1.1** (everything except billing): security and compliance readiness (ISO/IEC 27001:2022, SOC 2 Type II, GDPR — prepared, never claimed), Consciousness verified with measured results (personal, team, client, project and company memory), import of knowledge from ChatGPT, Claude, Gemini and Perplexity exports with a strict privacy filter (onboarding and Settings → Consciousness → "Enrichir mes connaissances", with a slot for a future tutorial video), integrations (Google Workspace, Microsoft 365, Slack, Notion, Canva, extensible to CRMs), AI workflows (node editor, AI copilot that edits the graph, Play/Pause with a warning for sensitive automatic actions, real execution engine, test mode, templates), a much faster dictation, performance and observability, preparation of the Vercel production deployment.
**Changes to earlier rules.** Integrations and workflows that act on external systems (sending e-mails, Slack messages, documents) are now in scope (§4.7 "no third-party integrations" and §6 backlog items lifted), always within the workspace's permissions and only once a workflow is played. Two-step sign-in (authenticator app) is required for our team and offered to everyone.
**Out of scope (V1.2).** New credits/billing system, automatic top-ups, Stripe, new pricing, provider credit purchasing, commercial credit ledger, per-token margin logic. The current OpenAI and Anthropic connections stay as they are.
**Names.** The founder's "Platform" is the customers' app; "Scale" is now Studio (§11); both stay separate.

## 13. Founder decisions — chat design (2026-11-28)

The founder asked to take ChatGPT's design for the chat ("reprends celui de ChatGPT"). Where this differs from §7 and §11 ("near-black interface"), **this section wins**.
- The whole chat (conversation, message box, dictation bar, left menu) follows ChatGPT's layout and feel: flat neutral greys, menu flush with the left edge, model picker at the top, the person's messages in a grey bubble, answers as free text, a round message box with a "+" menu. Other pages take the same flat greys.
- The default theme follows the computer (light or dark); Clair, Sombre and Atmosphère stay available per device.
- Kept from earlier decisions: the providers' logos and the model label on each answer with the Auto reason (§4.1), the visible Hide switch (§11). Never copied: ChatGPT's logo, icons or name.

## 14. Founder decisions — dark levels and Motion Design (2026-11-28)

**Surfaces by level (Clair, Sombre).** Depth comes from the tone of each surface, not from borders, shadows or glass. Sombre: page #09090B, menu and navigation #101012, cards / containers / fields #18181B, menus / popovers / dialogs #222225, hover and active #2C2C30, lines #38383D; Clair mirrors it (white page, #F7F7F8 menu, white cards and popovers with a hairline, #EFEFF1 hover, #E4E4E7 lines). Tokens only (`src/app/appearance.css`): no colour written by hand in a component. Text stays WCAG AA on every level. Glass and Liquid Glass stay Atmosphère's. The menu is a floating widget with its round arrow; the model picker sits at the top left of the conversation.

**Motion Design is part of the design system, at the same level as colours, type, spacing and surfaces** (docs/MOTION.md). Permanent rules for every session:
1. Use the motion tokens and presets only: CSS variables (`--dur-*`, `--ease-*`, `--stagger`, `--rise`) in `appearance.css`, `src/lib/motion.ts` for motion/react, the utilities `.motion-enter`, `.motion-stagger`, `.motion-pop`, `.motion-fade`, `.motion-lift`, `.motion-shimmer`, and the components in `src/components/motion/` (`AnimatedNumber` for any number people watch change, `Swap` for content that changes in place). Never a duration, curve or spring written by hand in a component; extend the system (and docs/MOTION.md) when a genuinely new pattern is needed.
2. Every new page, feature or component: identify where motion helps (entrances, state changes, feedback, numbers, loading → content, lists that change), apply the existing patterns, and check light and dark, reduced motion (`prefers-reduced-motion`: still, never broken), keyboard focus, phone width and performance.
3. Motion is fast and quiet: ease-out for what enters or answers, never ease-in; UI motion under 300 ms (numbers and charts up to about a second); no bounce, nothing scales from 0; only transform and opacity move; no entrance replayed on frequent actions; content is never hidden while waiting for JavaScript.
4. Definition of done: a feature is not finished until its interactions, feedback, transitions, loading and empty states, accessibility and performance have been reviewed against docs/MOTION.md.
5. The motion skills in `.claude/skills/` (Emil Kowalski's `animate`, `emil-design-eng`, `choreograph`, `review-animations`, `find-animation-opportunities`, `improve-animations`, `animation-performance`, `animation-vocabulary`; `motion-ref`) guide the judgment; `docs/SKILLS.md` lists their licences.

## 15. Development protocol (founder's master protocol V2, 2026-11-28)

Cendr moves from "looks finished" to "really works, tested, fast and secure", mission by mission (docs/MASTER_PLAN.md: 30 missions). Permanent rules for every session:
1. **Preserve what works.** Study the existing code and why it was built so before changing it; improve incrementally and backward-compatibly; no major refactor without technical justification, impact analysis, tests and a rollback path. The master protocol's architectures and names are directions, not orders to rebuild.
2. **No duplicates.** Before building, check docs/ARCHITECTURE.md (engines that already exist) and docs/FEATURE_MATRIX.md; extend the existing module, never a second implementation (components, services, tables, hooks, AI engines, memory, integrations, design system).
3. **Fluidity is non-negotiable.** Measure before and after significant changes against docs/PERFORMANCE_BASELINE.md; a significant regression (navigation, interaction latency, frames, bundle size, streaming) blocks the work until fixed. AI, Consciousness, workflows, integrations, transcription and other heavy work never block the interface.
4. **One mission at a time, in dependency order**: inspect → understand → check existing → deduplicate → plan → risks → baseline → implement → review → test → fix → retest → performance → document → commit → update the plan. Limited, coherent, verifiable changes; parallel agents only on independent files.
5. **Definition of done**: front and back work with real data; permissions respected; errors, loading and empty states handled; persistence works; relevant tests pass (an external integration needs a real test once access exists — a mock is not proof); performance within budget and fluidity preserved; motion reviewed (§14); documentation updated; no secret exposed; no duplicate; no critical regression; the person can complete the whole journey.
6. **Honest status, nothing fake**: a feature that depends on a missing service says so ("Bientôt" or an explanation) and is listed in docs/DEPENDENCIES_AND_BLOCKERS.md; never a simulated "connected" or invented data.
7. **Persistent memory of the work**: at the end of each significant mission update docs/MASTER_PLAN.md, docs/DEVELOPMENT_LOG.md and docs/HANDOFF.md (state, files, decisions, tests, performance, blockers, next exact action). A new session starts with docs/HANDOFF.md.
