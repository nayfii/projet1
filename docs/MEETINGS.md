# Cendr Meeting (Mission 24, step A)

Built 2026-11-29. The member app's **Réunions** section: record an in-person meeting or import one; it is
transcribed and summarised in the background; people ask about it in the chat, with Source Proof back to the
passage. Steps B and C are in docs/MASTER_PLAN.md ("24–25"); what step A prepares for them is listed at the end.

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

## 9. Limits and what is not done (step A)

- Real transcription needs OpenAI credit (docs/DEPENDENCIES_AND_BLOCKERS.md #1): without it, recordings are kept
  and the page says what is missing.
- Video and long-audio imports need the render worker hosted (#9).
- Transcript accuracy, languages and noise are untested with the real model (as for dictation).
- No speaker separation, no templates per meeting type, no memory written from meetings, no follow-up e-mail,
  no consent record, no retention period, no encryption of recordings beyond the storage's own: step B.
- A meeting's audio cannot be played back in the app (not needed yet; the storage rules would allow its creator).

## 10. Prepared for step B

- `meeting_segments.speaker` (empty today) for speaker separation and manual correction.
- The report is data (decisions and actions with owner and due date): ready to become tasks (Mission 26) and to feed
  Consciousness in the right scope (the meeting's link and rights say which).
- `minutesSystem` takes the app's instructions: templates per meeting type are other instructions in the same place.
- Retention can be a sweep next to `sweepMeetings`; consent can be a column on `meetings` checked before recording.
