# Workflows (V1.1)

Automations made of steps — a trigger, AI steps, connected apps, logic and actions — built on a canvas
or with the Cendr AI copilot (`src/modules/workflows`, pages `/workflows` and `/workflows/[id]`).

## Model

| Piece | Where | What |
|---|---|---|
| Node catalogue | `nodes.ts` | 37 node types in 5 families (trigger, AI, connected apps, logic, actions) with their settings, exits, the app capability they need and what they may do when on (`sensitivity`). Types not built yet are shown "Bientôt" and cannot be added |
| Graph | `graph.ts` | Validation (one trigger, every step reached, no cycle, real exits, required settings, usable connections), variables `{{trigger.x}}`, `{{steps.<id>.x}}`, `{{vars.x}}`, `{{loop.item}}`, comparisons, the next time of a schedule (Europe/Paris, summer time included) |
| Draft / versions | `workflows.draft` (+ `draft_revision`), `workflow_versions` | The editor autosaves the draft (a stale revision is refused: no silent overwrite). **Play** freezes the draft into a new immutable version; runs always use the version they started with. Editing never changes the active version |
| Engine | `server/engine.ts` | Runs are rows in a queue (`workflow_runs`); one executor at a time holds a run (lease, 5 min); each step is recorded **before** it acts (`workflow_run_steps`); a run that resumes never repeats a step already done, and an **action found "running" from an interrupted attempt fails as "interrupted" instead of being repeated** (an e-mail is never sent twice). Reads and AI steps are retried twice on provider errors; actions are not. 60 s per step, 400 steps per run, 50 loop items, 24 h delays (the run waits in the queue, not in memory), 3 levels of "start another workflow", a run that runs out of time goes back to the queue and resumes |
| Rights | `server/runtime.ts`, `server/run-data.ts`, `server/steps.ts` | A workflow **runs with the rights of the person who turned it on** (Play makes them its author), also when nobody is signed in; a **test runs with the rights of the person testing** (they see its results). Only the author, or for a company workflow the Owner or an Admin with the "models" scope, may turn it on, pause it, run it, test it, delete it or get its webhook secret: seeing a company workflow is not enough (review of 2026-11-20). Then at each run our server checks that the author is still an active member of an active company (otherwise the run fails and the workflow is paused), their credits (`workflow_quota_status`), the memories they may read or write (`workflow_match_memory`, `workflow_add_memory_entry`, `workflow_member_spaces`: the same SQL rule as everywhere) and the connections they may use (`runCapability`). Every read and write of a run goes through its data door, bound to the run's company and actor (below, "Rights of a run"). AI steps go through Hide (placeholders to the model, real values back), read what comes from the run as data (`fillForModel`, docs/SECURITY.md) and count as usage "workflow"; a person's test and manual runs, and the copilot, are rate-limited (docs/SECURITY.md) |
| Triggers | `server/engine.ts` (`tick`), `/api/cron/workflows`, `/api/workflows/hooks/[id]` | Manual; scheduled (hourly, daily, weekdays, weekly); new e-mail (Gmail / Outlook, polled every 5 min, each message once, the first look only notes what is there); authenticated webhook (`Authorization: Bearer <secret>`, secret stored as SHA-256 and shown once, `Idempotency-Key`, 60 calls per hour). Document, Slack-message and calendar triggers: "Bientôt" |
| Play / Pause | `server/actions.ts` | Play validates on our server (with the author's connections); when the workflow may write outside (send e-mails or invitations, post, create or change data), the person confirms once, knowing what. Pause stops new automatic runs and cancels the queued and waiting ones; what was already done stays done |
| Test mode | `runWorkflowAction(mode: "test")` | Runs the **draft** with test data: reads and AI for real (credits), **actions only shown** ("Simulé (non envoyé)" with what would have been sent), delays skipped, each step's input/output and duration visible |
| Copilot | `server/copilot.ts`, `ops.ts` | The model sees a compact view (types, links, short settings; no secret, no run data), the node types, the person's connections, memories and workflows (ids and names). It answers with structured changes (`add_node`, `update_node`, `remove_node`, `connect`, `disconnect`), checked and applied to a copy on our server; the editor applies them with undo, and **asks first when a change touches an action that writes outside** |
| Templates | `templates.ts` | 10 real graphs (e-mail digest, weekly update, meeting minutes, document analysis, prospecting, lead triage, priority alert, week preparation, content, client file). The person chooses connections, recipients and memories; Play says what is missing |
| Editor | `ui/editor.tsx`, `editing.ts`, `history.ts`, `draft-saver.ts` | React Flow (MIT). Layout and behaviour below. Pure rules (add after a step, remove, link, arrange, undo, autosave) are plain functions tested in `tests/unit/workflows-editor.test.ts` |

## The editor (redesign of 2026-11-28)

- **Top bar**: back, name, status (Actif / En pause), save state ("Brouillon enregistré", "Réessayer" after a failed save, "Recharger" after a conflict), undo / redo, the problems to fix (a menu: a problem opens its step), **Tester**, **Play** — or, while on, **Pause** and **Mettre à jour** when the draft differs from the version that runs —, the panel switch, and "…" (Organiser, delete the workflow after a confirmation).
- **Canvas** in the middle: "+ Ajouter une étape" (top left), zoom / fit / Organiser (bottom right), a minimap from 9 steps. A "+" under each exit of a step (on hover or selection) adds a step right after it; the steps below move down a row, so no step lands on another (the copilot's additions follow the same rule, `ops.ts`). A selected link shows a button to remove it; links are drawn handle to handle, never into the trigger, never twice, never in a loop. Removing a step in the middle of a chain keeps its neighbours linked.
- **One side panel** (right, 360–384 px): **Réglages** of the selected step, **Cendr AI** (the conversation scrolls, the box stays at the bottom; nothing floats over the canvas) and **Exécutions** (test data, "Lancer un test", the run step by step — a step opens on the canvas —, recent runs). The three stay mounted: switching tabs never loses the conversation or stops following a test. Each step shows its last result on the canvas.
- **Library**: a drawer over the left of the canvas (never over the panel), by family, with search; a click adds the step after the chosen one, a drag places it; a trigger replaces the trigger.
- **Sizes**: from 1024 px the panel sits beside the canvas; below, the panel and the library are full sheets over the canvas (one at a time), and a "Cendr AI" button stays on the canvas when the panel is closed. Nothing overlaps at 1280 px.
- **Motion**: 150–200 ms, opacity and transform only, no bounce; none when the device asks for less motion.
- **Autosave**: one save at a time, always the latest version (`draft-saver.ts`); Test and Play wait for it, so they never run an older draft; leaving the editor saves what is pending.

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

## Limits (V1.1)

- Triggers on new documents, Slack messages and calendar events, and CRM actions: "Bientôt".
- E-mail triggers poll (every 5 minutes at best), they do not receive push notifications.
- Steps run one after the other (no parallel branches); loops run their "Chaque" branch item by item.
- The copilot works on the draft open in the editor; it does not read run data.
