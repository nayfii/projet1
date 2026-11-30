# Workflows (V1.1)

Automations made of steps — a trigger, AI steps, connected apps, logic and actions — built on a canvas
or with the Cendr AI copilot (`src/modules/workflows`, pages `/workflows` and `/workflows/[id]`).

## Model

| Piece | Where | What |
|---|---|---|
| Node catalogue | `nodes.ts` | 38 node types in 5 families (trigger, AI, connected apps, logic, actions; 4 "Bientôt"; "Publier dans une conversation" since 2026-11-30) with their settings, exits, the app capability they need and what they may do when on (`sensitivity`). `handlesOf(node)` gives a step's exits as configured (an error branch adds "Erreur"): every rule about links goes through it. Types not built yet are shown "Bientôt" and cannot be added |
| Graph | `graph.ts` | Validation (one trigger, every step reached, no cycle, real exits, required settings, usable connections, a split with two branches, a join with two inputs), variables `{{trigger.x}}`, `{{steps.<id>.x}}`, `{{vars.x}}`, `{{loop.item}}`, comparisons, the next time of a schedule (Europe/Paris, summer time included). `settings` (optional): the workflow's run settings — budget per run in credits, most steps, approval of each sensitive action — frozen with the version at Play; a value out of range is dropped, never a reason to refuse the workflow |
| Draft / versions | `workflows.draft` (+ `draft_revision`), `workflow_versions` | The editor autosaves the draft (a stale revision is refused: no silent overwrite). **Play** freezes the draft into a new immutable version; runs always use the version they started with. Editing never changes the active version |
| Engine | `server/engine.ts` | Runs are rows in a queue (`workflow_runs`); one executor at a time holds a run (lease, 5 min); each step is recorded **before** it acts (`workflow_run_steps`); a run that resumes never repeats a step already done, and an **action found "running" from an interrupted attempt fails as "interrupted" instead of being repeated** (an e-mail is never sent twice). Reads and AI steps are retried twice on provider errors; actions are not. 60 s per step, 400 steps per run (a workflow may set fewer), 50 loop items, 24 h delays and up to 7-day approvals (the run waits in the queue, not in memory), up to 3 branches at the same time and 3 steps acting at once per run, 3 levels of "start another workflow" and never a loop, a credit budget per run, a run that runs out of time goes back to the queue and resumes. Mission 21 below |
| Rights | `server/runtime.ts`, `server/run-data.ts`, `server/steps.ts` | A workflow **runs with the rights of the person who turned it on** (Play makes them its author), also when nobody is signed in; a **test runs with the rights of the person testing** (they see its results). Only the author, or for a company workflow the Owner or an Admin with the "models" scope, may turn it on, pause it, run it, test it, delete it or get its webhook secret: seeing a company workflow is not enough (review of 2026-11-20). Then at each run our server checks that the author is still an active member of an active company (otherwise the run fails and the workflow is paused), their credits (`workflow_quota_status`), the memories they may read or write (`workflow_match_memory`, `workflow_add_memory_entry`, `workflow_member_spaces`: the same SQL rule as everywhere) and the connections they may use (`runCapability`). Every read and write of a run goes through its data door, bound to the run's company and actor (below, "Rights of a run"). AI steps go through Hide (placeholders to the model, real values back), read what comes from the run as data (`fillForModel`, docs/SECURITY.md) and count as usage "workflow"; a person's test and manual runs, and the copilot, are rate-limited (docs/SECURITY.md) |
| Triggers | `server/engine.ts` (`tick`, `startWorkflowsForMeeting`), `/api/cron/workflows`, `/api/workflows/hooks/[id]` | Manual; scheduled (hourly, daily, weekdays, weekly); new e-mail (Gmail / Outlook, polled every 5 min, each message once, the first look only notes what is there); authenticated webhook (`Authorization: Bearer <secret>`, secret stored as SHA-256 and shown once, `Idempotency-Key`, 60 calls per hour); **"Une réunion est terminée"** (Mission 25: the first report of one of the author's own meetings, optionally one kind of meeting; once per meeting, started at once; `{{trigger.title}}`, `summary`, `decisions`, `actions`, `questions`, `client`, `link` — never the transcript; docs/MEETINGS.md §11.3). Document, Slack-message and calendar triggers: "Bientôt" |
| Play / Pause | `server/actions.ts`, `server/activation.ts` | Play validates on our server (with the author's connections and the conversations a step posts into; one path shared with the chat's "Planifier"), and freezes the version; when the workflow may write outside (send e-mails or invitations, post, create or change data), the person confirms once, knowing what — and the same dialog offers "Me demander de valider chaque action sensible avant qu'elle parte" (the workflow's `approveSensitive` setting, saved before the version is made). Pause stops new automatic runs and cancels the queued and waiting ones, and withdraws what they asked for approval; what was already done stays done |
| Test mode | `runWorkflowAction(mode: "test")` | Runs the **draft** with test data: reads and AI for real (credits, shown on the run), **actions only shown** ("Simulé (non envoyé)" with what would have been sent) — except "Publier dans une conversation", which posts for real into a conversation the tester takes part in, marked "Test" (nothing leaves Cendr), delays skipped, approvals not asked (the step shows what would be asked, as the person would see it), each step's input/output and duration visible |
| Copilot | `server/copilot.ts`, `ops.ts` | The model sees a compact view (types, links, short settings; no secret, no run data), the node types, the person's connections, memories and workflows (ids and names). It answers with structured changes (`add_node`, `update_node`, `remove_node`, `connect`, `disconnect`), checked and applied to a copy on our server; the editor applies them with undo, and **asks first when a change touches an action that writes outside**. Two ways in since 2026-11-30: **guided mode** (`guided`: the first request is one sentence describing the whole workflow) and **from a conversation** (`fromConversation`: the conversation as its brief — what the person sees, masked by Hide, delimited as data; below) |
| Templates | `templates.ts` | 10 real graphs (e-mail digest, weekly update, meeting minutes, document analysis, prospecting, lead triage, priority alert, week preparation, content, client file). The person chooses connections, recipients and memories; Play says what is missing |
| Editor | `ui/editor.tsx`, `editing.ts`, `history.ts`, `draft-saver.ts` | React Flow (MIT). Layout and behaviour below. Pure rules (add after a step, remove, link, arrange, undo, autosave) are plain functions tested in `tests/unit/workflows-editor.test.ts` |

## The editor (redesign of 2026-11-28)

- **Top bar**: back, name, status (Actif / En pause), save state ("Brouillon enregistré", "Réessayer" after a failed save, "Recharger" after a conflict), undo / redo, the problems to fix (a menu: a problem opens its step), **Tester**, **Play** — or, while on, **Pause** and **Mettre à jour** when the draft differs from the version that runs —, the panel switch, and "…" (Organiser, delete the workflow after a confirmation).
- **Canvas** in the middle: "+ Ajouter une étape" (top left), zoom / fit / Organiser (bottom right), a minimap from 9 steps. A "+" under each exit of a step (on hover or selection) adds a step right after it; the steps below move down a row, so no step lands on another (the copilot's additions follow the same rule, `ops.ts`). A selected link shows a button to remove it; links are drawn handle to handle, never into the trigger, never twice, never in a loop. Removing a step in the middle of a chain keeps its neighbours linked.
- **One side panel** (right, 360–384 px): **Réglages** of the selected step, **Cendr AI** (the conversation scrolls, the box stays at the bottom; nothing floats over the canvas) and **Exécutions** (test data, "Lancer un test", the run step by step — a step opens on the canvas —, recent runs). The three stay mounted: switching tabs never loses the conversation or stops following a test. Each step shows its last result on the canvas.
- **Mission 21 in the editor**: the library's Logique family has "Demander une validation", "En parallèle" (exits Branche 1–3; a step added after a branch goes under its exit) and "Rejoindre les branches" ("toutes les branches" / "la première arrivée"); each step that may fail has "Si cette étape échoue" (Arrêter / Continuer / Suivre la branche « Erreur », which adds an "Erreur" exit; turning it off removes that exit's links), with what is retried said under it; the trigger's settings end with "Chaque exécution" (budget per run in credits, most steps, approve each sensitive action), also reached from "…" → "Limites et validation". The run's panel shows its credits, a waiting run's approval card (to the person asked) or what it waits for, and the split and join in words ("Branche 1, Branche 2 en même temps", "Arrivées : …"). The canvas marks a waiting step with an hourglass; while a run waits, the panel asks our server every 5 s instead of 0.9 s.
- **Library**: a drawer over the left of the canvas (never over the panel), by family, with search; a click adds the step after the chosen one, a drag places it; a trigger replaces the trigger.
- **Sizes**: from 1024 px the panel sits beside the canvas; below, the panel and the library are full sheets over the canvas (one at a time), and a "Cendr AI" button stays on the canvas when the panel is closed. Nothing overlaps at 1280 px.
- **Motion**: 150–200 ms, opacity and transform only, no bounce; none when the device asks for less motion.
- **Autosave**: one save at a time, always the latest version (`draft-saver.ts`); Test and Play wait for it, so they never run an older draft; leaving the editor saves what is pending.

## Mission 21 — the execution engine (2026-11-29)

Extends the engine above (one engine: the same queue, lease, record-before-act, retries, timeouts and
idempotency). Migration `20261129410001_workflow_engine.sql` (additive): `workflow_runs.credits_used`,
`parent_run_id`, `chain`; step status `waiting`; table `workflow_approvals`; function `decide_workflow_approval`.

### Approvals (a person in the loop)

| Piece | What |
|---|---|
| The step | "Demander une validation" (`logic.approval`: a message, a time to answer — 1 to 168 h, 24 by default). Or, per workflow, **every sensitive action** (sending e-mails or invitations, posting on Slack/Teams, writing to Notion or the Conscience — the nodes with a `sensitivity`) waits for one (`settings.approveSensitive`; the automatic approval is recorded as step `<action>~ok`, shown on its action) |
| Who is asked | **The person whose rights the run uses** (who turned the workflow on). Only they may see what the next action will send: asking a colleague or the Owner could show them a memory they may not read (§4.2 hard rule), so there is no other approver |
| What they see | The message, then **what will happen**: the first action on each path after the approval (3 at most) with the values it will receive — as far as the run knows them (a value from a step not run yet stays `{{steps.x.y}}`, shown "rempli plus tard"); connections and memory ids are not shown. **Hide** (our server, the company's lists and the patterns: IBAN, card, e-mail, phone, names, clients, custom terms; amounts left visible, as in AI steps) marks the sensitive passages: they are blurred until clicked |
| How they are told | **In the app only**: "À valider" at the top of the Workflows page (`pendingApprovals`, reusable by the home's Attention Center, Mission 26) and the card in the editor's run panel. **No e-mail**: Cendr sends no e-mail of its own (Supabase's SMTP only sends sign-in mails); the card says so. Needs a transactional sender (docs/DEPENDENCIES_AND_BLOCKERS.md #8) |
| How it waits | Like a delay: recorded `waiting` **before** anything is asked, then asked once (a resumed run finds the same request); the run is `waiting` in the queue until the answer or the expiry (`resume_at` = expiry, so the clock stops it in time even if nobody answers) |
| The answer | `decide_workflow_approval` with the person's own session: only them, once, before it expires (after: "expired", nothing changes); the run goes back to the queue and our server resumes it at once (`after`). **Approved**: the run goes on. **Refused** or **expired**: the run stops there, `cancelled` (`approval_refused` / `approval_expired`), nothing sent. An answer given while the run was still busy elsewhere (another branch) is seen when the run parks, and it goes on at once |
| Pause, end | Pause withdraws the requests of the runs it cancels; a run that ends (any status) withdraws what it still asked; a branch that lost an "any" race withdraws its request |
| Test mode | Nobody is asked: the step is "Simulé" with what would be asked, and the test goes on |
| Privacy | RLS: a request is readable by the person asked only (not the Owner, not our team), while an active member. The activity log has `workflow.approval_requested` (by the engine), `_approved` / `_refused` (by the person), `_expired` — run and step ids only, never the message or the preview (a new "Workflows" filter in the company's activity log, which also names the older workflow events) |

### Parallel branches

"En parallèle" (`logic.parallel`) runs each of its linked exits (Branche 1–3) **at the same time**; at most
3 steps of a run act at once, however many branches are open (`WORKFLOW_LIMITS.parallelSteps`, a semaphore
around each step's work). Each step of each branch is recorded as usual. A branch ends at "Rejoindre les
branches" (`logic.join`); once every branch has ended, the join runs once (its output: `mode`, `arrived`,
`first`) and the run goes on after it.
- **Toutes les branches** (default): waits for every branch; a branch stopped by a filter simply does not arrive.
- **La première arrivée**: the first branch to arrive wins; the others stop **before their next step** (a
  step under way finishes — an action is never cut in the middle), and what they waited for (a delay, an
  approval) is withdrawn. On resume, the losing branches only replay what they had done.
- **Failures** follow each step's error policy: "Arrêter" stops the other branches before their next step,
  then the run fails; "Continuer" and "Erreur" stay inside their branch.
- A branch that waits (delay, approval) parks the run until the earliest of its waits; on resume the branches
  done are reused, never redone.
- A join reached outside parallel branches (paths meeting after a condition) simply lets the paths meet.

### Error policy per step

Steps that may fail without stopping the run (AI except "Décider", app reads, actions except "Lancer un
autre workflow") have **"Si cette étape échoue"**: *Arrêter le workflow* (default), *Continuer avec l'étape
suivante*, or *Suivre la branche « Erreur »* (an extra exit). `{{steps.<id>.error}}` says why. Retries are
automatic and unchanged: reads and AI twice on provider errors, actions never. A failed step the run went
past is never tried again when the run resumes. The older `continue_on_error` reads as "Continuer". A
budget stop is never absorbed by a policy.

### Budgets and loop protection

| Limit | Where | Stop reason |
|---|---|---|
| Credit budget per run | `settings.budget` (credits; empty: only the author's credits). The engine's shared credit budget (`usage/budget.ts`, Mission 10): each AI call is planned against what is left (refused before sending if it cannot fit, its answer capped), charged with the real usage; a memory search's embedding is charged too. Kept on the run (`credits_used`): a resumed run goes on counting. Shown on the run | `budget_exceeded` — "Budget de cette exécution atteint : arrêtée avant l'étape suivante." |
| Steps per run | `settings.maxSteps` (1–400; the engine's 400 otherwise) | `max_steps` |
| Loops through "Lancer un autre workflow" | The chain of workflows above a run is **written by our server** (`workflow_runs.chain`, `parent_run_id`), never read from the run's input (a webhook caller writes that: the old `__depth` input could be forged). A workflow already in the chain — the run's own included — is never started again (A → B → A) | `workflow_loop` — "Boucle évitée : ce workflow a déjà été lancé plus haut dans la chaîne." |
| Depth | 3 levels | `chain_depth` |
| Inside a loop | a step that starts a workflow starts it once per item (the idempotency key now includes the item; it started only once before) | — |

## From the chat, guided mode and the cost of a run (CHAT_PARITY 17.2 and 17.3, Mission 22 — 2026-11-30)

The same engine, copilot, Play and runner: nothing here is a second implementation. Migration
`20261130010001_chat_workflows.sql` (additive): `workflows.conversation_id`, functions `workflow_post_target`,
`workflow_post_message` (service role only).

### Scheduled tasks from the chat (17.2)

| Piece | Where | What |
|---|---|---|
| The wish to repeat | `schedule-intent.ts` (`scheduleIntent`) | Rules only, like `images/intent.ts`: "chaque lundi à 8 h", "tous les jours", "du lundi au vendredi", "toutes les heures", "chaque matin" (08:00) / "soir" (18:00), "every Friday at 5:30 pm", "on Mondays", "daily"… → frequency, time, weekday and the request without them. Needs a request ("résume", "envoie-moi", "can you"…); a question about how to do it, "chaque fois que…", "tous les jours fériés", "le lundi de Pâques" in a normal sentence, "On Friday" (one Friday) are not scheduled tasks. Monthly and yearly: not understood (the schedule trigger has no such frequency) |
| In the chat | `ui/schedule-offer.tsx` (first load: one regular expression on the person's last message), `ui/schedule-card.tsx` (loaded only when that expression matches) | A line "Répéter cette demande chaque lundi à 08:00 ?" above the message box; opened, the **"Planifier" card**: when (frequency, day, time — **Paris time, the company's time zone**, the app's own, `WORKFLOW_TIME_ZONE`; the next run), the request (editable), the model (the conversation's, else the company's default), where the result goes ("Dans cette conversation", and how many other participants read it), the **estimated credits per run**, and that the **time is approximate**: the clock passes about every 5 minutes (the heartbeat's `lag_ms`, "dernier retard mesuré : N min"), or "ne tourne pas encore sur ce site" when it has not run for an hour. Put away ("Pas maintenant") or once scheduled, it is not offered again for that message in this tab |
| Creation | `server/chat-actions.ts` `scheduleFromChatAction`, `chat-task.ts` | With the person's session: the conversation must be one they take part in and may write in (not read-only). A **personal** workflow — schedule → "Générer un texte" (the request) → "Publier dans une conversation" — inserted under RLS, then **turned on through the same Play** (`server/activation.ts`: checked, frozen as a version, `workflow.activated` logged). No warning to confirm: it reads nothing of its author's own and writes nothing outside Cendr. `workflow_run` rate limit (20 / min). The card then offers **"Lancer un test"** (a test run: the post arrives at once, marked "Test") and "Voir le workflow" |
| "Publier dans une conversation" | `nodes.ts` (`action.post_conversation`, `testRuns`), capability `cendr.conversation_post` (no sensitivity), `steps.ts`, `runtime.ts` `postToConversation`, `run-data.ts` `postTarget` / `postMessage` | Posts the step's text as an **answer of the assistant**, like `conversations/server/assistant-writer.ts` (`author_type` assistant, the label of the model that wrote it, `context_meta.workflow` = workflow, run, name, test), **for the run's actor**: our SQL checks, before anything is prepared and again at the insert, that the conversation is of the run's company, that the actor takes part in it and may write (not a reader), may still see its client, and is an active member of an active company. **A participant who left** (or was removed, or handed the conversation over: a transfer forks it) **stops receiving at once** (`conversation_unavailable`, nothing posted); Play says so too (`bad_conversation`). Hide: the participants read the real values; the text is masked with the **conversation's own placeholders** for later models (`masked_content`, as a chat answer); without Hide's key nothing is posted (`hide_unavailable`). An action: never retried, never repeated after an interruption |
| Group rule | `graph.ts` `readsPrivateData`, `activation.ts`, SQL | A workflow that reads its author's own data — the Conscience, a connected app, their e-mails or meeting reports, or started by another workflow — posts **only where its author is the only participant** (`shared_private` at Play and at each run, and refused by the database): in a shared conversation the others would read what only the author may (CLAUDE.md §4.4). A task that only writes from its request posts in a group like a person's own message |
| Header | `server/queries.ts` `scheduledTasksFor`, `chat-header.tsx` | "1 tâche planifiée" (a link to the workflow, or the list when several): the person's own **active** workflows whose version posts here (`workflows.conversation_id`, written by our server at Play). Others — the Owner included — never see a colleague's task there |
| Results while the page is open | `use-conversation-realtime.ts` | A posted result arrives by real time also in a conversation one is alone in (only messages with `context_meta.workflow`: ordinary turns unchanged); a test's result is loaded by the card |

### A workflow from the conversation (17.3)

"⋯" → **"Créer un workflow à partir de cette conversation"** (`workflowFromConversationAction`): an empty personal
workflow named after the conversation; the editor opens with `?from=<conversation>` and Cendr AI starts at once
(`copilotAction({ fromConversation })`, the address then forgets it). Our server builds the brief: the end of the
conversation (12,000 characters, `conversations/server/transcript.ts`) **read with the person's own session** (only
what they see: messages from their arrival, replaced answers left out), as the models received it, **masked again by
Hide** with the conversation's placeholders (the company's automatic categories: anything said with Hide off is
masked now), its title masked too, and **delimited as data** (`asData`, source `conversation`) after the copilot's
JSON, with `DATA_RULE`. What the copilot writes gets the real values back (the workflow is the person's). The
copilot's own rate limit applies. A person who takes no part in the conversation gets "not found".

### Guided mode (Mission 22)

Workflows → **"Décrire en une phrase"**: a new workflow opens in the editor in guided mode (`?guided=1`). The docked
Cendr AI (the same panel, the same copilot) shows the five steps and examples; the first sentence goes with
`guided: true` (the copilot builds the whole workflow, changing the trigger when the sentence says when) and names the
workflow. Once the proposal is applied, the **checklist** (`ui/guided.tsx`, loaded with guided mode only) says:
what it will do (the steps in order, a click opens one), the **missing connections** ("Chercher des e-mails :
connectez Gmail ou Outlook" — "Ouvrir Plugins"), other problems, **"Tester"** (test mode as above: AI and reads for
real, actions only shown; a sample text when the start is manual) and **"Activer"** (the editor's Play: refused with
the problems while something is missing; **the existing warning** first when it may act outside). Nothing acts on an
outside system before "Activer" (integration test: no version, no real run, nothing written, nothing logged).

### The cost of a run (Mission 22)

`cost.ts` `estimateRun` (pure), `server/pricing.ts` `estimateFor`, `estimateRunAction`; shown in the Exécutions panel,
the guided checklist and the "Planifier" card ("Environ 0,32 crédit par exécution (estimation) · au plus 1,5"). Each
AI step priced with **the catalogue's credits per million tokens** (`ai_models`, set in our console: the same
`computeCharge` that charges a real run) for the model it would use — its own, else the company's default or Auto's
choice for its text (`resolveModel`, "Auto choisit le modèle…: le coût réel peut varier"); a memory search with the
embeddings model's price. **No price in the code**: the token counts are the assumptions (`COST_ASSUMPTIONS`: 3.5
characters a token, 180 for a step's instructions, 400 per value put in a text — 4,000 at most —, a typical answer per
kind, 3,000 at most, 5 loop items — the loop's limit at most). The bound is capped by the workflow's budget per run.
Workflows started by this one are not counted (said so).

## Rights and isolation (RLS)

A personal workflow is its author's: colleagues do not see it; the Owner and Admins with the "models"
scope see that it exists (governance) but **not its runs**. A company workflow is seen by members and
edited by its author and those governors; it still runs with its author's rights. Status, versions,
runs and steps are written only by our server. Tests: `tests/integration/workflows.test.ts`.

### Rights of a run (Mission 06, risk R5 of docs/ARCHITECTURE.md §A6.2, 2026-11-29)

A run has no signed-in session (schedule, webhook, e-mail), so our server acts for its actor with its own
key, which ignores row-level security. Until 2026-11-29 every query of the engine had to remember the
company filter itself, and the runtime handed the service-role client to code written for a session
(`getCompanyModels`, `indexEntry`, cast to `UserClient`). Now a forgotten filter cannot become a read or a
write in another company:

| Layer | What it guarantees |
|---|---|
| `server/run-data.ts` — **the run's data door** | The only runtime file that holds the service-role client. `openRunData(company, actor)` checks the actor is an active member of an active company and returns an object whose every method is bound to that company and that person: a step never chooses either. Memory content is read and written through `SECURITY DEFINER` functions that take the company and the actor and check the actor's rights in SQL — `workflow_match_memory` (the memories searched are computed there from `private.user_space_right`; a step cannot pass a memory id), `workflow_add_memory_entry` (a memory of this company the actor may write in, for a workflow of this company) — beside the existing `workflow_quota_status` and `workflow_member_spaces`. Every other row (model rules, the index of an entry the run added, the workflow a step starts) is filtered there by the bound company. "Start another workflow" queues the run in the bound company, never the target's |
| `server/steps.ts` — what each step does | Receives the run's actor (`actor.data`) and no database client; lint forbids it (and every workflows file but the door, the queue and `control.ts`) to import the service-role client, and forbids a cast to `UserClient` anywhere in the module. Integrations keep their single door (`runCapability`: the connection must belong to this company and person) |
| `server/engine.ts` — the queue | Keeps the service-role client for its own rows (runs, steps, the workflow being run) and now reads the workflow with the run's company and the version with the run's workflow: a run queued for another company than its workflow's does nothing |
| `providers/server/models.ts` | `getCompanyModels(company, rows?)` takes the two rows the door read instead of a client |

**Why this design** (the smallest change with a structural guarantee): minting a session token for the
actor would have kept RLS for runs, but needs the project's JWT secret (absent with Supabase's signing
keys), would have to forge the two-step level and is a larger change; moving every read into SQL would
duplicate the integrations' door. Binding the company and actor once, in one file, and reading content
only through functions that check the actor in SQL, closes the hole where it was — a step's query — and
keeps everything else as it was. Behaviour unchanged except: a workflow's memory search is now charged
its embedding like the chat's (it was recorded at 0 credits).

Tests: `tests/integration/workflow-isolation.test.ts` tries every step that reads or writes data against
another company (its client memory and conversation, its connected app, its workflows; a run queued for
another company; the SQL functions given another company or person; people calling them) — each gets
nothing — and checks an AI step reads the memory as data.

## The clock

`/api/cron/workflows` is protected by `CRON_SECRET`. Vercel's Hobby plan allows one cron a day:
`vercel.json` keeps a daily safety net, and `.github/workflows/workflows-tick.yml` calls it every
5 minutes (needs the `CRON_SECRET` secret and the `APP_URL` variable in GitHub; scheduled GitHub
workflows run from the default branch and may be delayed). On Vercel Pro, a `*/5 * * * *` cron in
`vercel.json` replaces the GitHub workflow.

**Each call (Mission 21)**: up to 50 due workflows (schedules, e-mail polls) and up to 50 due runs (a delay
ended, an approval expired, queued, or left by an interrupted executor), **five at a time**, within the call's
own deadline (250 s of the route's 300 s; a run started late gets only the time left, then goes back to the
queue; nothing new starts in the last 30 s — counted as `deferred`). Before: ≤ 10 runs one after another. The
heartbeat (`workflows.tick`, our console → Opérations) now records `due`, `deferred`, and **how late** the due
items were when found: `lag_ms` (the latest) and `lag_avg_ms` — with a 5-minute clock, up to ~5 min is expected.
What does not depend on the clock: manual runs, tests, webhooks and approval answers start at once (`after`).
What does: schedules, e-mail triggers, the end of a delay, an approval's expiry. A 1-minute clock is a hosting
choice (docs/DEPENDENCIES_AND_BLOCKERS.md, "Workflows' clock").

## Limits (V1.1)

- Triggers on new documents, Slack messages and calendar events, and CRM actions: "Bientôt".
- E-mail triggers poll (every 5 minutes at best), they do not receive push notifications.
- Loops run their "Chaque" branch item by item (parallel branches: "En parallèle", up to 3).
- Approvals are asked in the app only (no e-mail sender yet) and only of the person whose rights the run uses.
- A loop between workflows through outside systems (a workflow's e-mail triggering another's e-mail trigger) is not detected; only "Lancer un autre workflow" chains are.
- The copilot works on the draft open in the editor; it does not read run data. From a conversation it reads its
  last 12,000 characters (masked), not the whole conversation.
- Scheduled tasks run on the 5-minute clock (approximate time, said on the card); a 1-minute clock is a hosting choice
  (docs/DEPENDENCIES_AND_BLOCKERS.md). Results arrive in the conversation only (no e-mail: no sender, #8).
- The cost estimate is an estimate: what a step reads is only known when it runs.
