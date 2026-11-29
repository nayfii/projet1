# Cendr Meeting (Missions 24–25: steps A and B)

Step A built 2026-11-29: the member app's **Réunions** section: record an in-person meeting or import one; it is
transcribed and summarised in the background; people ask about it in the chat, with Source Proof back to the
passage. **Step B built 2026-11-29** (§11): speakers, report templates per kind of meeting, actions with an owner and
a state, a follow-up e-mail draft (sent only through a confirmation card), the next meeting's brief, comparisons,
the workflow trigger "Une réunion est terminée", and an access audit. Step C (online meetings) and the founder's
decisions are in docs/MASTER_PLAN.md ("24–25") and docs/DEPENDENCIES_AND_BLOCKERS.md (#12).

Code: `src/modules/meetings/` (`rules.ts`, `upload-queue.ts`, `media.ts` pure; `server/*`; `ui/*`), pages
`src/app/(member)/meetings/`, routes `src/app/api/meetings/[id]/{route,parts,finish,import}`, migration
`supabase/migrations/20261129700001_meetings.sql`, the render worker's meeting queue in `worker/src/index.ts`.

## 1. What a person does

| Action | Where | What happens |
|---|---|---|
| Record | Réunions → "Enregistrer une réunion" → "Démarrer l'enregistrement" | The meeting's page records; Pause, Reprendre, Terminer. A red dot with the words "Enregistrement en cours" and the time (never colour alone; `role="status"`, announced politely). A one-line reminder to tell the people present. |
| Import | Réunions → "Importer" | Audio, video (200 MB at most) or a transcript (.txt, .md, .vtt, .srt, .docx; 4 MB). |
| Follow | the meeting's page | Status in words (Enregistrement, Transcription with parts done / total, Compte rendu en cours, Prête, À reprendre); the page polls every 3 s while work runs, only while visible. Leaving the page never stops the work. |
| Read | the meeting's page | Report (summary, numbered decisions, actions table Action / Responsable / Échéance, open questions; "draft written by AI, review it"), then the transcript passage by passage with its time (≈ when estimated). |
| Ask | "Poser une question" | Opens the person's conversation about this meeting (or a new one linked to it and to its client). Answers cite `[S1]`…; Source Proof opens the meeting at the passage (`#segment-<id>`, marked while it is the page's target). |
| Manage (creator only) | "⋯" | Rename; link to a client or project; share with colleagues; delete; "Réessayer" after a failure. |

## 2. Recording: nothing lost on the way

- **Parts.** The browser cuts the recording into parts of about a minute at a pause (the dictation's cutter,
  `dictation/segments.ts`, with `MEETING_PART_RULES`: 45 s at least, a short pause after 70 s, 90 s at most). Each
  part is a complete Opus file (a new `MediaRecorder` per part, started before the previous one stops: no gap),
  32 kbit/s (≈ 240 KB a minute).
- **On the device first.** Inside a part, the recorder hands over a piece every 4 s (`SLICE_MS`), kept in
  IndexedDB (`ui/part-store.ts`); a finished part becomes one file there until our server acknowledges it.
  Without IndexedDB (some private windows) the same rules hold in memory for the tab's life.
- **Sending.** `upload-queue.ts`: one part at a time, oldest first; a failure (network, 5xx, 429 with its
  `Retry-After`, an expired session) waits 1, 2, 4, 8, 15, 30 s and tries again — at once when the browser goes
  back online; the parts after it wait with it, so the order is kept. A part the server refuses for good (the
  meeting was ended elsewhere, a broken file) is set aside with its reason, never retried in a loop.
- **Idempotent on the server.** `POST /api/meetings/[id]/parts` stores the file with the person's session in the
  meeting's `parts/` folder (storage rule: its creator, while recording), then `meeting_add_part` checks the stored
  object's size and registers it. A part sent again (its answer was lost) is acknowledged as it is: one row per
  number (`unique (meeting_id, seq)`), counted once in the duration.
- **End.** "Terminer" waits for the queue to be empty, then `POST …/finish` (retried offline). An end asked while
  offline is kept on the device and finished at the next visit.
- **A tab that closes.** The next visit to the meeting rebuilds the interrupted part from its pieces and sends
  what was kept ("N morceaux retrouvés sur cet appareil et envoyés"). At most the last ~4 s of the part being
  recorded can be lost if the browser is killed; closing the tab normally asks first while recording or sending.
- **Limits.** 15 minutes per part, 8 MB per part file, 4 hours per meeting (checked in SQL).

## 3. Import

- **Transcript** (`POST …/import`, multipart): read on our server (Word through the documents' reader, text and
  subtitles decoded like documents), cut into passages (`rules.ts`: subtitles keep their times, a passage ≤ 700
  characters and about a minute; plain text by lines), saved with the person's session
  (`meeting_import_transcript`). The report follows.
- **Audio or video**: the browser uploads the file to the meeting's `source/` folder with its own session (as the
  Video Editor's clips do), then `POST …/import` (JSON) checks its first bytes (`sniffAudioType`,
  `sniffVideoType`) and stored size. Short audio (≤ 24 MB and ≤ 8 minutes by the browser's measure) is
  transcribed as one part. **A video, or longer audio, waits for the render worker**: FFmpeg extracts the first
  audio track (mono 16 kHz Opus 32 kbit/s) and cuts it into 5-minute parts (`media.ts`), run as an unprivileged
  user with no keys (like the renderer); only the part files it is expected to write are read back. The worker
  is **not hosted in production yet** (docs/DEPENDENCIES_AND_BLOCKERS.md #9): such imports wait, and the page
  says so. A failed upload removes the empty meeting.

## 4. Background work

- **Queue.** The database is the queue (no new runner): leases on parts (`meeting_claim_parts`, 4 min, three tries
  each) and on meetings (`meeting_claim_work`, 5 min), `FOR UPDATE SKIP LOCKED`; picked up by `after()` once a
  part, an end, an import or a retry has answered, by our clock (`/api/cron/workflows`, with the lifecycle
  sweeps), and by a page following a meeting whose lease ran out (`GET /api/meetings/[id]`). A pass stops
  starting new work after 200 s; the next one goes on (long recordings in parts).
- **Data door.** `server/job-data.ts` is the only service-role file (lint allowlist): bound to one meeting, its
  company and its creator; it decides no rights.
- **Transcription.** Parts are transcribed while the meeting records (three side by side), each through the engine
  (`dictation/server/transcribe.ts` → `callMedia`, OpenAI's transcription model, 180 s timeout). Times inside a
  part are estimated from where each passage sits in it (`approximate`). Credits at our team's speech rate per
  minute (`dictationRate()`, `transcriptionCredits`), charged to the creator as usage feature `meeting`; the
  creator's credits are checked before each batch (`workflow_quota_status`). No key, no credit at the provider,
  a refused key: the meeting stops with that reason (nothing invented) and "Réessayer" resumes once fixed.
- **Report.** The **Meeting Minutes app's own instructions** (the synced built-in, with the company's adaptations
  — `adaptedInstructions`, shared with app runs) plus the shape we store (JSON: summary, decisions, actions with
  owner and due date, questions; `minutesSystem`), the transcript **masked by Hide** on our server (the company's
  categories, `createEphemeralMasker`; placeholders to the model, real values put back in the report), delimited
  as data (`asData(…, { source: "meeting" })` + `DATA_RULE`). One engine call (`callModel` with its gate: the
  creator's credits, the company's models — the app's own if it sets any —, failover), 120 s, charged as
  `meeting`. A transcript over 180,000 characters is shortened in its middle and the report says so.
- **Test mode** (`AI_FAKE_PROVIDER=true`): transcription returns `[TEST] (partie N) …` per part (no audio leaves),
  the report is simulated from the transcript's lines (`fake.ts`); the meeting is marked `simulated` and shows a
  "Test" badge and notice.

## 5. Rights (in SQL, migration 20261129700001)

- `private.user_can_read_meeting(meeting, user)`: an active member of the meeting's active company, who passes the
  **linked client's gate** (`user_has_client_access`) or the linked project's (`user_has_project_access`), and who
  is its creator, a colleague it was shared with, or anyone allowed on the client or project it is linked to. A
  restricted client therefore gates everyone, the creator and the colleagues it was shared with included (as a
  conversation with a client).
- Only the creator records, imports, renames, links (to a client or project they may open), shares (active
  members only), retries and deletes (`can_manage_meeting`). Parts (upload progress) are visible to the creator
  only. The audio is never readable by anyone else (storage rules: the creator's own folder).
- **Our team (platform admin): no policy anywhere** — no meeting, transcript, part, share, quote or audio, even with
  two-step sign-in (tested).
- The chat: `conversations.meeting_id` is set only at creation, by someone who may read the meeting (trigger). At
  every answer `conversation_meeting` re-checks that the asker **and every current participant** may read it;
  otherwise nothing of the meeting is given and the answer says its context was limited.
- Activity log: `meeting.created`, `meeting.linked`, `meeting.shared`, `meeting.deleted` (ids, source, minutes —
  never content).

## 6. Deletion and lifecycle (Mission 07)

- `delete_meeting` (creator): the meeting, its parts, transcript, report and shares (cascade); its quotes under past
  answers are emptied and marked removed by a trigger ("Source supprimée", as for a deleted document); the
  conversations stay (they are the people's own). Our server then removes its files (`purgeMeetingFiles`).
- The clock (`runMaintenance`): files left without a meeting (a removal that failed) are removed after an hour;
  imports whose file never arrived are marked failed after a day.
- A client deleted for good unlinks its meetings (they become private to their creator again).
- **No retention period** on recordings or transcripts yet: a founder decision (step B).

## 7. Data flows (docs/SECURITY.md §2)

The audio reaches OpenAI's transcription model **unmasked**, as with dictation (Hide cannot mask a voice). The
transcript is masked by Hide before the report's model; in the chat, its passages go through the same masking
as memory passages (the person's Hide modes). Audio stays in our private bucket (EU) until the meeting is
deleted; the worker reads it with the service key. Nothing of the meeting's content is logged.

## 8. Tests

- `tests/integration/meetings.test.ts` (14): a 60-minute recording (60 parts) sent through `UploadQueue` over a
  network that loses requests and answers — every part once, in order, the duration exact, transcribed part by
  part, the report from the app's instructions, usage without content; Hide in the report (IBAN and client name
  never sent, restored in the report); subtitle / text / Word imports and refusals; rights (the Owner, a
  colleague, another company, sharing, restricted and open clients, only the creator acts, storage); our team
  reads nothing; chat answers from the transcript with Source Proof, and nothing once a participant may not
  read it; deletion (rows, files, quotes, audit without content); the clock picks up interrupted work and orphan
  files; no key → `not_configured`, then a retry works.
- `tests/unit/meetings.test.ts` (20): cutting rules, passages and times, WebVTT/SubRip, imports, credits, report
  parsing and shortening, the simulated report, the prompt and Source Proof for a meeting passage, FFmpeg's
  extraction for real (a generated MP4), the sending queue (120 parts through a failing network, refusals,
  waking on `online`).
- `e2e/meetings.spec.ts` (8): the whole journey in Chromium with a fake microphone (parts of 2.5 s): record, a
  network cut (`setOffline`) with no part lost, pause / resume / end, report and transcript, rename, link to a
  client, ask in the chat and open the cited passage, a tab closed offline then the parts sent on the next visit,
  a subtitle import, a video import through the real worker and FFmpeg, delete, phone width.

## 9. Limits and what is not done (step A; see §11.9 for step B)

- Real transcription needs OpenAI credit (docs/DEPENDENCIES_AND_BLOCKERS.md #1): without it, recordings are kept
  and the page says what is missing.
- Video and long-audio imports need the render worker hosted (#9).
- Transcript accuracy, languages and noise are untested with the real model (as for dictation).
- Built in step B (§11): speakers, templates per kind, follow-up e-mail, next meeting, comparison, actions.
  Still not done, waiting for the founder: memory written from meetings, the consent record, a retention period,
  encryption of recordings beyond the storage's own.
- A meeting's audio cannot be played back in the app (not needed yet; the storage rules would allow its creator).

## 10. What step A prepared (used by step B)

- `meeting_segments.speaker` — now filled (§11.1).
- The report as data — its actions are now things to do (§11.3), ready for the home page (Mission 26). Feeding
  Consciousness from it waits for the founder (§11.9).
- `minutesSystem` takes the app's instructions — the kinds of meeting add theirs in the same place (§11.2).
- Still prepared, not built (founder decisions): retention as a sweep next to `sweepMeetings`; consent as a column on
  `meetings` checked before recording.

## 11. Step B (Mission 25, built 2026-11-29)

Code: `src/modules/meetings/intelligence.ts` (pure: the tasks' instructions, what the model reads, the shapes kept),
`rules.ts` (speakers, kinds of meeting, the workflow trigger's input), `server/intelligence-actions.ts` (what a person
does), `server/queries.ts`, `ui/meeting-transcript.tsx`, `ui/meeting-type.tsx`, `ui/action-items.tsx`,
`ui/meeting-follow-ups.tsx`, `ui/my-actions.tsx`; `integrations/server/meeting-writes.ts` (the card for "Envoyer");
`workflows/server/engine.ts` (`startWorkflowsForMeeting`). Migration `20261129950001_meetings_intelligence.sql`
(additive). Nothing here needed a founder decision; what does is listed in §11.9.

### 11.1 Speakers ("Personne 1 / Personne 2")

| Where they come from | How |
|---|---|
| The transcription | Meetings are transcribed with OpenAI's **`gpt-4o-transcribe-diarize`** (`MEETING_TRANSCRIPTION_MODEL`, default; `gpt-4o-transcribe` gives text without speakers), through the registry and the engine (`transcribeSpeech` → `callMedia`; the AI SDK 4.0.96 already asks for `diarized_json` with `chunking_strategy: auto` and returns each segment's speaker label). Each stretch comes with its label ("A", "B"…) and its **real time** in the part: passages are no longer "≈". Labels become "Personne 1", "Personne 2"… (`speakerNames`, by letter), stored on `meeting_segments.speaker`; `meetings.speaker_source = 'transcription'` |
| An imported file | WebVTT voices (`<v Jean Dupont>`, as Teams, Zoom and Meet export them) are the passages' speakers; a new speaker starts a new passage; `speaker_source = 'file'` |
| The person | The creator gives a passage its speaker (the name above the passage, or "+ Personne": the known names, "Nouvelle personne…", "Retirer la personne") and renames a speaker everywhere at once (the pencil beside each name above the transcript; empty = nobody). `set_meeting_speaker`, `rename_meeting_speaker`: the creator only, checked in SQL |
| Test mode | The simulated transcription says each part by "A" or "B" in turn (`simulatedPartSegments`), marked [TEST]; the page says the separation is simulated |

**Honest limits, said on the page.** Labels are per transcription request, and a recording is transcribed in parts of
about a minute: the same voice may get another number in the next part. Nothing about a voice is kept to link
parts — **no voice biometrics, ever** (OpenAI's `known_speaker_references`, voice samples of known speakers, are
deliberately not used). The page says so ("Aucune empreinte vocale…") and asks people to check and name speakers.
The report's model reads each line as `[12:04] Personne 1: …` and is told to use a name as an owner only when the
transcript makes it clear; in the chat ("Poser une question"), each passage comes with its speaker too, so "who
said…?" can be answered from the transcript. Real separation is **not verified** (no OpenAI credit). OpenAI lists both
`gpt-4o-transcribe` and `gpt-4o-transcribe-diarize` for retirement on 2027-02-26; the replacement it recommends
documents no speaker separation yet (docs/DEPENDENCIES_AND_BLOCKERS.md). Other services that separate speakers, with
an EU processing option to check: Speechmatics, Deepgram (EU endpoint), Gladia, AssemblyAI (EU endpoint) — each a new
processor; none added.

### 11.2 Report templates per kind of meeting

- Kinds: sales, client, internal, brainstorming, interview, strategy, project follow-up (`MEETING_TYPES`); none =
  a general meeting. Each kind's instructions live **with the Meeting Minutes app's** (`agents/builtins.ts`,
  `variants`), added after the app's own in `minutesSystem`. "Interview" never scores, ranks, judges or recommends
  a candidate (the page says so: a human decides).
- **The company adapts each kind where it adapts the app**: Administration → Agents et outils → Meeting Minutes →
  Adapter → "Par type de réunion" (one text per kind). Stored in the same row as the app's other adaptations,
  `company_agent_settings.variants`, through the same function (`admin_set_agent_settings`, "agents" scope; a caller
  that sends no variants keeps them) and the same audit event. No second store.
- The creator picks the kind before or after the meeting ("Type de réunion" under the title). Once the report is
  ready, changing it **writes the report again** (`set_meeting_type` → `summarizing`, our server, the Meeting Minutes
  app's models, charged to the creator as "meeting" like any report); the page asks first and says it uses credits;
  the old report stays shown until the new one is saved. Logged `meeting.type_changed` (kind, rewritten — no content).

### 11.3 Decisions → actions

- When a report is saved (`meeting_save_report`, one transaction with the report), its actions become rows of
  `meeting_actions`: the report's words for who and when (`owner_label`, `due`), an owner (`owner_id`) and a done
  state. An action is assigned at once when **exactly one** colleague who may read the meeting has that full name or
  first name; otherwise nobody. Written again (another kind), the report keeps each action still there with its owner
  and state (compared without case, accents or extra spaces); actions it no longer has go. Reports written before
  step B got their actions in the migration.
- The creator assigns an action to a colleague **who may read the meeting** (`assign_meeting_action`,
  `meeting_assignees`); the creator or the action's owner ticks it (`set_meeting_action_done`). Readable by whoever
  may read the meeting (RLS); a person who loses access loses its actions too.
- Réunions page: **"Mes actions de réunions"** — the actions assigned to me, not done, in meetings I may still read
  (`myMeetingActions`, data only: the home page, Mission 26, can list the same).
- Workflows: the trigger **"Une réunion est terminée"** (`trigger.meeting`, optionally one kind of meeting). When one
  of the author's meetings gets its first report, their active workflows with that trigger are queued **once per
  meeting** (`meeting:<id>`) and started at once; the clock picks up what is left. Only the **meeting creator's**
  workflows start (a workflow runs with its author's rights; nobody's automation reads a meeting they did not make).
  The run receives the report as text (`{{trigger.title}}`, `date`, `summary`, `decisions`, `actions`,
  `questions`, `client`, `link`), never the transcript.

### 11.4 After the meeting: follow-up e-mail, next meeting, comparison

On a meeting with a report, "Après la réunion" (whoever may read the meeting):

| | What the model reads | Instructions | Output |
|---|---|---|---|
| **E-mail de suivi** | the report and its actions' state | `followUpSystem` (+ the company's tone from the Email Responder app's adaptations, if set) | subject and body, a **draft**: the person edits, copies, keeps it ("Modifié") |
| **Préparer la prochaine réunion** | the same | the **Meeting Prep app's own instructions** (with the company's adaptations), told to keep to the minutes | where things stand, actions still due, questions to settle, what to follow up, a proposed agenda |
| **Comparer avec d'autres réunions** | 2 to 5 meetings' reports, in date order (only meetings the person may read; one they may not = nothing read, nothing sent) | `compareSystem` | decisions added / changed / dropped, actions done / open / added, questions resolved / open / added |

Every call: the reports (never the transcripts) **masked by Hide** on our server (the company's lists and categories;
one masker for all the meetings compared), delimited as data, one engine call through `runMemoryTask` →
`callModel` (the company's models, the person's credits, charged as "meeting"), rate-limited per person
(`meeting_ai`: 20 a minute); the real values are put back in what the model wrote. Results are kept per person
(`meeting_outputs`: theirs only, while they may read every meeting used; a deleted meeting takes its outputs and the
comparisons that included it). Test mode: simulated, marked [TEST] and "Test".

### 11.5 "Envoyer": through the person's mailbox, after a confirmation card

- With a connected mailbox of their **own** (Gmail, Outlook, or in test mode the simulated "Boîte mail de test"), the
  follow-up panel shows "Destinataires" and **Envoyer**, which only prepares **Mission 18's confirmation card**: the
  same row (`chat_plugin_actions`, which may now hang on a meeting instead of a chat answer), the same card (exactly
  what will be sent, sensitive values blurred until clicked), the same confirmation (`decidePluginActionAction` →
  `runCapability`, once; 24 h to decide). Nothing is ever sent automatically.
- Which capabilities: those the tool registry marks for meetings (`uses: "meeting"`: the mail drafts and sends). A
  company mailbox is never offered (as in the chat). Without a mailbox, the panel says where to connect one.
- **CRM update — ready to plug in, nothing built.** No CRM plugin exists yet (HubSpot, Pipedrive, Salesforce show
  "Bientôt"). When one is added, a capability such as "add a note to a contact" marked `uses: "meeting"` appears
  on the same path (`meetingWriteOffers` / `proposeMeetingWrite`), proposed as a card and confirmed — with no code
  specific to that CRM in Cendr Meeting.

### 11.6 Access audit

`meeting.viewed` when a colleague opens someone else's meeting (at most once an hour per person and meeting; the
creator's own visits are not logged), with `linked` only; `meeting.type_changed`; the integrations'
`integration.proposed` (with `from: "meeting"`) and `integration.used` for a follow-up sent. Next to step A's
created / linked / shared / deleted. Ids only, never content; "Réunions" filter of the company's activity log.

### 11.7 Rights (summary)

| Data | Who reads | Who writes |
|---|---|---|
| Speakers | whoever may read the meeting | its creator |
| Kind of meeting | whoever may read the meeting | its creator (rewrites the report, charged to them) |
| The company's template per kind | members (as the app's settings) | Owner, Admins with the "agents" scope |
| Actions | whoever may read the meeting | creator: assign (to people who may read it), tick; the owner: tick |
| Follow-up, brief, comparison | their author only, while they may read every meeting used | their author (only from meetings they may read) |
| A card on a meeting | its requester only, while they may read the meeting | our server, at the requester's request |
| Workflows started | the workflow's author | the meeting creator's own workflows only |

Our team (platform admin): no policy on any of these (tested). Group conversations: unchanged (a meeting's content is
given to the AI only when every participant may read it).

### 11.8 Tests

- `tests/integration/meetings-intelligence.test.ts` (15): speakers from the simulated separation with real times;
  assignment and renaming by the creator only (a colleague it is shared with, another company, our team: refused,
  nothing read); WebVTT voices; the kind's and the company's templates reach the report's model, the report is
  rewritten and charged, only the creator picks the kind, a member cannot adapt the app, a settings call without
  variants keeps them, audit without content; actions assigned by name, only to people who may read the meeting,
  ticked by creator or owner, kept across a rewrite, gone from "my actions" when access goes; follow-up masked by
  Hide (IBAN never sent, restored), charged, the author's only, edits kept; next brief with Meeting Prep's
  instructions; comparison in date order, refused before any model call for a meeting one may not read (also in
  SQL); outputs closed when access goes, deleted with a meeting; "Envoyer" offers the person's own mailbox only,
  stores the card on the meeting, sends nothing before confirmation, then once; the workflow trigger starts the
  creator's workflow once, with the report only; the view audit once, colleagues only.
- `tests/integration/meetings.test.ts` (+1, 15): a meeting's passages reach the chat with their speaker.
- `tests/unit/meetings-intelligence.test.ts` (14): speaker labels and passages, WebVTT voices, simulated separation,
  one template per kind (interview never scores), templates' order, follow-up / brief / comparison material,
  instructions and parsing, recipients, which capabilities a meeting may use, the trigger node and its input.
- `e2e/meetings.spec.ts` (+5, 13 in all): speakers renamed and assigned (keyboard included), the kind rewrites the
  report after a confirmation, an action assigned then ticked from "Mes actions", follow-up kept as edited, brief,
  comparison, "Envoyer" through the test mailbox (card, then sent), a meeting page at phone width.

### 11.9 Not built in step B (founder decisions, or next)

- **Founder decisions** (docs/DEPENDENCIES_AND_BLOCKERS.md #12): how long recordings and transcripts are kept; the
  consent text and whether consent is recorded; whether meetings feed shared memory (collective memory stays off);
  whether a meeting may feed the person's **own personal** memory (not built either).
- **Encryption at rest**: recordings sit in Supabase Storage's private bucket, encrypted at rest by the hosting
  provider (disk-level, managed by Supabase) — no application-level encryption of recordings on top. Transcripts,
  reports and outputs are database rows under the same disk-level encryption. Anything more is a founder decision.
- Real speaker separation and its quality (OpenAI credit); a replacement once OpenAI retires the model (2027-02-26).
- A CRM update (needs a CRM plugin, then one descriptor, §11.5); online meetings (step C).
- Speakers are linked across parts only by people (rename everywhere, then correct a passage).
