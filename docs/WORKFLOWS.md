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
| Rights | `server/runtime.ts` | A workflow **runs with the rights of the person who turned it on** (Play makes them its author), also when nobody is signed in; a **test runs with the rights of the person testing** (they see its results). Only the author, or for a company workflow the Owner or an Admin with the "models" scope, may turn it on, pause it, run it, test it, delete it or get its webhook secret: seeing a company workflow is not enough (review of 2026-11-20). Then at each run our server checks that the author is still an active member of an active company (otherwise the run fails and the workflow is paused), their credits (`workflow_quota_status`), the memories they may read or write (`workflow_member_spaces`, the same SQL rule as everywhere) and the connections they may use (`runCapability`). AI steps go through Hide (placeholders to the model, real values back) and count as usage "workflow" |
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
