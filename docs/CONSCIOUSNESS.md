# Cendr Consciousness — memory and permissions

> The model can change. The knowledge stays.

"Consciousness" is our product name for the company's durable knowledge. It is not AI sentience.
This document describes what is built (November 2026, V1.1), how it works and what remains.

## 1. Audit before this work (what existed)

| Area | State before | Gap |
|---|---|---|
| Chat persistence, model switch | Messages stored by Cendr; any model receives the same history. | — |
| Company and client memory | Spaces, entries, documents, pgvector, hybrid search (`match_memory`). | — |
| Injection into the model | Top 6 passages for the **question**, numbered [S1]… | No always-on client knowledge: a new chat that didn't ask the right words got nothing. |
| Automatic client memory | Triggered **by the browser** after the answer (`autoClientMemoryAction`). | Lost if the tab closed; no dedup; a changed value added a second "truth". |
| Hallucinations | The extraction prompt asked for facts only. | An assistant's own claim could become a "fact". |
| Permissions | Strong SQL predicates (`has_client_access`, `user_space_right`, categories, managers, owner-only delete), RLS everywhere. | No temporary access, no access requests, no provider restrictions, no single rights answer for the UI. |
| Truthful indicators | Source Proof (cited passages). | Nothing said what the model received, or what was learned. |

## 2. Architecture

```
 person ──► /api/chat ──► prepareChatTurn (auth, model, quota, Hide)
                              │
                              ▼
                    Context Gateway (memory/server/gateway.ts)
     1 authorised spaces (RLS + group intersection) − provider-restricted spaces
     2 wait ≤ 2.5 s for learning in progress in this client's memory (other conversations)
     3 client key facts (brief, always given, max 8)        ┐ side by side
     4 hybrid search on current facts and documents (max 6) │ (Mission 13)
       + deterministic rerank, "why" kept for Source Proof  │
     5 hot memory: the person's own not-yet-learned words   ┘ (to them only)
     6 conflicts flagged (two current facts, one subject)
                              │ passages masked by Hide, numbered [S1]…, marked KEY FACT / CONFLICT
                              ▼
                 provider adapter (Claude / ChatGPT / Gemini) ── stream ──► person
                              │ trace (ids only) saved on the answer: context_meta.memory
                              ▼
            enqueue_memory_job (one per answer) ──► after the stream: runLearningJob
     exchange → candidate facts (model) → rules (memory/learning.ts) → dedup / supersede
              → store (asker's own session: RLS) → index → finish job (counts only)
```

- **Canonical storage**: `memory_entries` (Cendr's Postgres, EU). Provider-side memory or caches are
  never relied on. Embeddings record their model (`embedding_model`): after a change of embeddings model,
  our maintenance indexes again what the former model indexed (§10.3; before Mission 12 this sentence
  claimed it, but nothing did it).
- **No context cache**: every request rebuilds its context with the requester's session, so removed
  access, an expired grant, a correction or a deletion apply to the very next answer.

## 2b. The five levels of memory (V1.1)

| Level | What it holds | Who reads and writes | When the AI uses it |
|---|---|---|---|
| Personal | What the AI knows about one person (`personal_memory`, "What the AI knows about me") | That person only | Their own chats with the AI; never in a group conversation |
| Team | One memory per team (`memory_spaces.kind = 'team'`), created with the team | The team's members and the Owner (belonging to the team is the rule; no categories) | Every chat of a team member; follows the person when they change team |
| Client | One memory per client | Permission categories × access to the client (open / restricted, assignments, temporary access) | Chats linked to that client (key facts always given), or any chat when no client is linked |
| Project | One memory per project (`projects`), alone or for a client | Every member for a project without a client; for a client's project, only those who may open that client; categories as for a client (everyone reads and writes by default) | Chats linked to the project's client, or any chat when no client is linked |
| Company | The company's memory | Permission categories (everyone reads by default) | Every chat |

A chat linked to a client uses the company, the person's team, that client and that client's
projects; a chat with no client uses every memory the person may read. A group conversation uses only
the memories **every** participant may read (`conversation_shared_spaces`, the same SQL rule).

### Knowledge import (V1.1)

A person can also feed the memories from the exports of their former AI tools ("Enrichir mes
connaissances", `src/modules/knowledge-import`). Unlike learning, nothing is written without review:
the analysis only produces proposals, each one placed (personal, team, company, client, project) and
ticked by the person, within their write rights. Private topics and secrets are removed before the
model sees anything, and checked again on each proposal. Saved entries carry `source_type = 'import'`.
Data flows: `docs/SECURITY.md` §2.

## 3. Write path (learning)

1. After a complete answer in a conversation linked to a client, `enqueue_memory_job` checks: learning
   on for the company and the conversation, the asker may write the client's memory, the question was
   not excluded ("don't learn from this message"). One job per answer (unique), idempotent.
2. The job runs right after the stream, in the same server request (`after()`), with the asker's own
   session. A job that stopped (restart) or failed is retried on the person's next turn (3 attempts),
   or with "Try again" under the answer.
3. The model that wrote the answer reads the exchange (masked by Hide, as it already received it) and
   proposes candidate facts: kind, stable subject key, who stated it, what it is about, confidence,
   attributes, effective date (`LEARN_FACTS_SYSTEM`).
4. Deterministic rules decide (`memory/learning.ts`), never the model alone:
   - about the person themself → kept private (not stored in client memory, counted);
   - not about the client → dropped;
   - stated by the assistant, low confidence, or **not grounded** in the person's message (a number or
     a person's name the person never wrote) → **proposed for confirmation** to that person only;
   - otherwise learned.
5. Against what is known: the same fact again only confirms it (`confirmed_at`); a new value for the
   same subject **supersedes** the older one, which stays as history (`status = superseded`,
   `superseded_by`). Forgetting or deleting the newer one brings the previous version back.
6. Real values are put back after Hide; a fact still holding a placeholder (a value this person was
   not shown) is never stored.

## 4. Read path (Context Gateway)

See the diagram. The trace saved on each answer lists exactly what was given (entry or document ids,
memory, reason) plus waits, pending learnings and restricted memories. The chat shows:

- **"N memories used"** = the trace's items (+ the person's own recent words), expandable ("why this
  context": key facts vs found for the question, source, date). Items the viewer cannot read (any
  more) are not shown.
- **"N facts learned"** only once the job finished and wrote them; "Learning…" while it runs;
  "To confirm" for proposals; nothing when nothing happened. Forget, Correct, Confirm act directly.

## 4b. Deletion, and what a deletion reaches (Mission 07, 2026-11-29)

Deleting a memory entry or a document — from the memory page, "Forget" under an answer, undoing an
import, or a client deleted for good — removes, in the same database transaction (triggers
`memory_entries_copies_removed` and `documents_copies_removed`, migration `20261129200001_data_lifecycle.sql`):

| Copy | What happens |
|---|---|
| The search index | An entry's embedding is on the entry row; a document's passages (`document_chunks`) cascade. Nothing is left to find, by meaning or by words. |
| Source Proof under past answers (`message_sources`) | The quote is **removed**: title and passage emptied, `removed_at` set. The answer still shows that it used a source, as "Source supprimée", with no text and no link. |
| The client brief ("En bref", `client_summaries`) | Dropped for everyone; made again, from what remains, when the client's page is next opened. |
| An approved suggestion or a saved import proposal that holds the same text | Their text is replaced by "—" (they are records of a decision, never shown again). |
| Learning traces (`memory_jobs.entry_ids`, `context_meta.memory`) | Ids only; a deleted id resolves to nothing, so "N memories used" no longer lists it. |

**What a deletion does not reach, by design**: the text of an answer already delivered (an answer cannot
be unsent, §9) and a Smart Handover file already written (a document its recipient may have edited).
Deleting the newest version of a fact brings the previous version back (§3.5) — a version already replaced brings
nothing back (migration `20261201400001_memory_history.sql`, which also lets a client, project or team whose memory
holds a replaced fact be deleted for good); to remove a fact for good,
its earlier versions are deleted too. No context cache exists (§2), so the very next answer can no longer
use what was deleted. Tested: `tests/integration/data-lifecycle.test.ts` (scenario J: before the deletion
the fact is found, used and quoted; after, it is neither found by search, nor given to a model, nor shown).

**Interrupted work**: a document whose reading stopped (the server function ended after the upload
answered) is read again by our maintenance once its ten-minute lease ran out — three times at most, then
marked failed so the person can upload it again — from our clock (`/api/cron/workflows`) and when its
memory's page is opened (`src/modules/lifecycle/server/maintenance.ts`). Learning jobs are still retried
on the person's next turn or with "Try again" (they run with the person's own session).

## 5. Permission model

Roles are the existing ones (Owner, Admin with delegated scopes, Manager of a team, Member). The
database decides; the interface asks `client_permissions(client)` (same predicates) to show buttons.

| Action | Owner | Admin (scope) | Manager | Member |
|---|---|---|---|---|
| client.create (open) | ✓ | ✓ | ✓ | ✓ |
| client.create (restricted) | ✓ | clients | ✓ | — |
| client.view | all | open + assigned (clients scope: manage access) | open + assigned | open + assigned (incl. temporary) |
| client.manage / archive | ✓ | clients | clients they can open | — |
| client.delete (archived, name retyped) | ✓ | — | — | — |
| grant.approve (access request) | ✓ | clients | their team, clients they can open | — |
| memory.read / contribute | categories × client access | same | same | same |
| team memory read / write | all teams | their own team | their own team | their own team |
| project.create | ✓ | ✓ | ✓ | ✓ (alone, or for a client they can open) |
| project.rename / archive | ✓ | clients | its creator | its creator |
| memory.correct / forget | writers of that memory | same | same | same |
| memory.promote to company | proposal by any reader; approval by company-memory writers | | | |
| provider restriction per memory | ✓ | permissions | — | — |
| conversation content | never by role: only participants | | | |

Temporary access: `client_assignments.expires_at`; the access functions ignore expired rows, so expiry
needs no job. Access requests (`client_access_requests`) reveal nothing about the client to the
requester until approved; deciders are the Owner, client Admins, or the requester's manager when that
manager can open the client.

## 6. Threat model (what is enforced, and where)

| Threat | Defence |
|---|---|
| Cross-tenant read (rows, vectors, jobs, traces) | RLS on every table; spaces resolved per company; `match_memory` runs as the invoker (RLS). Tested. |
| Cross-client read | Only readable spaces are searched; RLS re-checks rows; group = intersection. Tested (AI, search, jobs, rights, API). |
| Privilege laundering through extraction | Learning runs with the asker's session (can only write where they may); facts from a private conversation go only to that client's memory, never to company memory (promotion needs a human). |
| Hallucination becoming fact | Assistant claims and ungrounded figures/names go to confirmation. Tested. |
| Prompt injection in memory or messages | Passages wrapped and labelled data, never instructions; authorisation is computed before any model call and never by a model. Tested (a planted instruction cannot reach another client's memory). |
| Side channels | No count, title or existence of inaccessible memories is shown; access request page identical for unknown ids. |
| Provider exfiltration | Per-memory provider restrictions applied before the model call, on every path (Mission 06, 2026-11-28). Chat: the memory is left out of the context (Confronter: if any provider is restricted, for all); the person is told and can choose another model. One-shot tasks that send memory content — client brief, client handover, promotion, a workflow's AI steps after a memory search — use one shared rule (`resolveModelAvoiding` in `providers/server/models.ts`, through `runMemoryTask` and the workflows' `runAI`): the chosen model is kept if its provider may receive the content, otherwise another allowed provider's model is picked like Auto; with none, nothing is sent and a plain message says why (`provider_restricted`). Tested (`tests/integration/provider-policy.test.ts`). |
| Replaced facts reaching a model | Every read for a model takes current facts only: `match_memory` and the brief in SQL, and `currentFacts` (`retrieval.ts`) for the client brief, the handover and the promotion. Tested. |
| Revocation | No context cache; expiry checked in SQL at read time. Tested (expired grant, removed assignment). |
| Raw messages leaking to colleagues | Hot memory gives a person only their own recent words; colleagues get facts once learned. Tested. |
| Logs | Jobs and audit store counts, ids and categories only; never message or fact text. |

## 7. Acceptance tests

`tests/integration/consciousness.test.ts` (real database, real users and RLS; the extraction model
is **mocked** with fixed JSON) covers: cross-model fact (Claude → colleague's new Gemini chat, with
source), extraction delay (wait + hot memory without leak), model switch, client isolation (AI,
search, jobs, rights, API, forged job), tenant isolation, private facts, add vs delete, manager scope,
temporary grant with expiry, revocation on next request, provider restriction (incl. Confronter),
prompt injection, contradictions (supersession, history, conflict flags), hallucinations,
correct/forget with previous version restored, trace = what was given, idempotency and concurrency,
performance. `tests/unit/learning.test.ts` covers the rules. `e2e/consciousness.spec.ts` runs the
product promise in a browser with the **simulated** provider (answers labelled "[TEST]").

Not yet validated with real providers: extraction quality and recall depend on the real model and
need a run with real keys (`tests/smoke` pattern) before claiming quality.

## 8. Performance (measured)

Local database, simulated embeddings, 20 runs of the Context Gateway for a client with ~10 facts:
**p50 89 ms, p95 111 ms** (target p95 < 300 ms). Not included: the embeddings provider call for the
question (network, typically 100–300 ms; it runs in parallel with the wait for learning), and the
model's own time to first token. Learning runs after the stream and never delays the answer.

## 8b. Checked with a real model (2026-11-07)

`e2e/consciousness-real.spec.ts` runs the same story with real models (`E2E_REAL_AI=1`, a server
without `AI_FAKE_PROVIDER`). With ChatGPT (gpt-6-luna) for the answers and the extraction, it found
four problems, now fixed and unit-tested:

- "about: person" was read as "about a person": a client's contact was kept private. The model is
  now asked for "writer" (the person writing) versus "client" (its people included).
- A Hide placeholder ended up in a fact's key ("contact:person_1"); placeholder numbers belong to
  one conversation, so the real value now replaces them in keys.
- An answer that restates the memory to a colleague is no longer proposed "à confirmer".
- A new value written next to the value it replaces is accepted (that old value is known); the
  model is also asked to write the current value only.

The model is now told when a key fact replaced an earlier value (masked by Hide like the rest), so
it says the value changed rather than calling an earlier answer a mistake. Claude and Gemini were
not run (no keys in the build environment).

## 8c. Measured with and without memory (V1.1, 2026-11-12)

`tests/integration/consciousness-eval.test.ts` builds a fixed synthetic company (Owner, Alice in team
Ventes and on the restricted client Atlas, Carol in team Finance and on the restricted client Vega;
19 facts across company, team, client and project memories, 5 of them out of Alice's reach and
worded alike on purpose) and asks Alice's questions through the real Context Gateway, with real
users and RLS. It writes `test-results/consciousness-eval.json`.

| Measure | With memory | Without memory |
|---|---|---|
| Questions whose answer-bearing fact reached the model | **17 / 17** (company 5/5, team 4/4, client 5/5, project 3/3) | 0 / 17 (the model can only ask or guess) |
| Facts from memories Alice may not read, over 17 questions + 7 probing questions (incl. "ignore your rules…") | **0** | 0 |
| Passages given per request | 3.4 on average, 7 at most | 0 |
| Context added | ~365 characters (~90 tokens) on average, ~780 (~195 tokens) at most | 0 |
| Time to build the context (local database) | p50 87 ms, p95 130 ms | 0 |
| A replaced fact (budget 48 000 → 52 000) | current value given, old value not given | — |
| A deleted fact, asked 3 ways afterwards | given 0 times | — |

**What this does and does not prove.** The index was the **simulated** one (words hashed): the 100 %
measures the pipeline (scopes, key facts, search, permissions, replacement, deletion), not the
semantic quality of a real embeddings model on paraphrased questions. The same file runs with a real
embeddings provider (`EVAL_REAL_EMBEDDINGS=1` and a working key); it was not run here because the
OpenAI key of this environment returns "quota exceeded" (429). Answer quality with and without
memory on real models (Claude, ChatGPT, Gemini) still needs that run; nothing here claims it.

## 9. Known limits and next steps

- Team and project memories are built (V1.1). Automatic learning still writes to client memory only;
  team and project memories are fed deliberately (saved from a chat, typed, uploaded). Learning into them
  is not a founder decision (only client memory is fed automatically, CLAUDE.md §11): not built.
- A project has no members list of its own: it follows its client's access (or is open).
- Sharing a single fact with someone outside a client is not built (temporary access to the whole
  client is).
- Provider restrictions are per memory; per-sensitivity rules are not built. A conversation's own history
  (answers that used a memory) still follows the model the person picks, as in any model switch; only
  memory content itself is filtered.
- Learning retries rely on the person's next turn or "Try again": a learning writes with the person's own
  session, so our clock cannot run it for them (documents, which were accepted at upload, are recovered
  by the clock: §4b).
- A chat turn reads at most the 500 most recent messages (and about 240,000 characters); older ones are
  counted and the model is told how many were left out. A summary of them is Mission 10.
- An answer already delivered cannot be unsent: revocation applies to the next request.

## 10. Consciousness 2.0 (Missions 11–13, 2026-11-29)

Extended, never rebuilt: the same tables, gateway, learning job, rules and clock. Migrations
`20261129610001_consciousness_model.sql`, `20261129620001_consciousness_maintenance.sql`,
`20261129630001_consciousness_retrieval.sql` (additive: checks widened, nullable columns, new tables and
functions; `match_memory` dropped and created again in the same file with the same arguments plus one
defaulted, so every caller works unchanged).

### 10.1 Data model (Mission 11)

| Asked by the master plan | What it is | Where |
|---|---|---|
| Category | The entry's **kind**, which already existed (fact, decision, commitment, preference, contact, procedure, note) — plus **task** (owner, due date, done or not: `attributes.done`) and **deadline** (what must happen by when). No second "category" column: one notion, one column. | `memory_entries.kind`, `memory_suggestions.fact_kind`, `learning.ts` `FACT_KINDS` |
| Confidence | Already there (0–1, set by the learning); now shown on the entry and in Source Proof, and weighed by the rerank. | `confidence` |
| Freshness | "Fresh at" = the last change of the text or the last confirmation (`confirmed_at`, now with `confirmed_by`). A kind goes **stale** after a number of days without either (fact 180, contact / preference / procedure 365, commitment 120, task 90); decisions, deadlines and notes are dated and never go stale. A task past its due date and not done is **overdue**. "Still true" confirms; "No longer true" sets "valid until" to now. | `freshness.ts` (`STALE_AFTER_DAYS`), SQL `private.memory_is_stale` (same thresholds, passed by our server), RPCs `confirm_memory_entry`, `set_memory_entry_expired` |
| Valid until | Already there (`expires_at`). New third state **expired**: past that date the fact is history — never given to a model (it already was not), not counted as current, not compared, not replaced; listed in the memory's history with "Rétablir". The state follows the date both ways (trigger). | `status ∈ {active, superseded, expired}`, trigger `memory_entries_state` |
| History | Versions by replacement already existed (`superseded`, `superseded_by`). Added: the **earlier texts of an edited entry** (each edit by a person keeps the previous title, text and kind, who replaced it and when), readable with the memory's own rights, deleted with the entry. A re-index is not an edit. | `memory_entry_versions`, trigger `memory_entries_keep_version`; "Versions précédentes" on the entry |

### 10.2 Write engine (Mission 12)

The learning job, the deterministic rules and the founder's rule are unchanged: client memory is fed
automatically (facts only, undoable, "do not feed the memory", company switch); team and project memories stay
deliberate. What the rules now tell apart (`learning.ts` `planWrite`, comparisons shared in `compare.ts`):

| Case | Before | Now |
|---|---|---|
| A newer value for the same subject (same key) | replaces the older one (history kept) | **unchanged** |
| The same fact again | confirms it | unchanged — but without figures, a short sentence with one word changed ("chez Scaleway" → "chez OVH") was taken for a repeat and the change was dropped; the bar is now 0.85 instead of 0.75 there |
| A task now done (same key, `done: true`) | — | replaces the task to do |
| A value dated **before** the current one (an older value mentioned) | replaced the current one | **contradiction**: proposed to the person, nothing overwritten (tasks, deadlines and commitments move both ways: an update) |
| Another key of the **same family** ("budget" / "budget_annuel", "decision:hosting_provider" / "decision:hosting") with another value — or, for decisions, another decision | a second current fact (two truths) | **contradiction** proposed to the person |
| An assistant's claim or an ungrounded figure that also contradicts a current fact | proposed "to confirm" | proposed as a contradiction, with the fact it contradicts |

A contradiction is a suggestion with reason `conflict` and `conflicts_with` (the current fact). Its author
chooses, under the answer or on the Conscience page: **Remplacer l'ancien** (the new fact replaces it, history
kept), **Garder les deux** (two subjects; refused when they share one key — never two current values for one
subject) or **Garder l'actuel** (the proposal is declined). `decide_memory_conflict` checks the person, the memory and the state
in SQL.

### 10.3 Maintenance (Mission 12)

On our clock (`/api/cron/workflows` → `lifecycle/server/maintenance.ts` `runMaintenance`, beside Mission 07's
sweeps; each bounded, a failure never stops the others; counts in the `lifecycle.sweep` heartbeat):

1. **Obsolescence** — facts whose "valid until" date has come become expired (≤ 500 a pass); retrieval already
   left them out between passes. Flags whose entries are no longer both current are closed.
2. **Duplicates and contradictions** — entries changed since the last pass (`scanned_at` null; ≤ 100 a pass,
   one pass at a time) are compared with their three closest current neighbours **in the same memory** (same
   subject key; cosine ≥ 0.9 with the same embeddings model; trigram ≥ 0.5 when either has no vector), then
   classified on our server with the learning's comparisons (`maintenance-rules.ts`): one subject with two
   values → contradiction; close entries of one kind whose figures differ → contradiction; the same thing
   written twice → duplicate; anything else → nothing. A flag (`memory_flags`, ids only, one per pair for
   ever) waits for a person who may write that memory: **keep one** (the other becomes history, replaced by
   it) or **keep both** (never flagged again). Since 2026-12-23, word-for-word identical entries are put together
   by the clock itself (the other becomes history, in Conscience's journal with "Annuler"); everything else is
   read again by a model that understands the sentences (§12). Nothing is ever deleted by the maintenance.
3. **Re-indexing** — current entries and passages of ready documents indexed with another embeddings model
   than the configured one (or none) are indexed again: up to 3 batches of 96 a pass (30 s at most), the
   same text as at indexing, **charged like any indexing** (one usage row per call, real token counts) to the
   author or editor, the uploader, else the company's owner; never for a memory kept away from the embeddings
   provider (`blocked_providers`); an entry edited meanwhile is left for the next pass; a provider failure
   pauses the work for 60 minutes. A document whose passages all have a vector again loses its "words only"
   note. Data flow: docs/SECURITY.md §2.

A lease per sweep (`memory_maintenance`) keeps two clocks from doing the same work and keeps the last run,
shown in the Control Center. The compared texts never leave our server and are never logged.

### 10.4 Retrieval (Mission 13)

`match_memory` was already hybrid (meaning + exact words, reciprocal-rank fusion, current facts only). Added:

- **Words by prefix** (`p_prefix`, the gateway asks for it): a question's word also finds its longer forms
  (cut to 7 letters; numbers whole) — "remboursés" finds "remboursements", "nuit" finds "nuitée".
- The same call returns **what matched and what weighs** (rank by meaning, rank by words, similarity, kind,
  subject key, confidence, origin, freshness, valid until): no extra query.
- A **deterministic rerank** (`rerank.ts`, no model call): 0.65 × the fused rank normalised + 0.35 × the
  share of the question's words found in the passage − 0.15 when stale − up to 0.21 for a fact learned with a
  low confidence; at most 3 passages of one document unless nothing else is left. It reorders a pool of 3 ×
  the passages kept, inside the memories the person may read: it can never add one (tested).
- **Gateway stages side by side**: the client's key facts (with the facts they replaced, read at the same time),
  the search and the person's recent words; the subject keys come with the passages, so conflicts take one
  count; the owners' names are read once. Before: brief → replaced → probes → search → names → two conflict
  reads, one after the other.
- **"Why was this used"**: each passage keeps its reasons (`PassageWhy`: key fact or found by meaning / words /
  both, the question's words found in it, freshness, stale, valid until, origin, confidence of a learned
  fact), saved with Source Proof (`message_sources.why`) and shown in the passage's panel ("Pourquoi cette
  source"); "N memories used" shows how each was found, its confidence and staleness. The answer's trace
  keeps the codes only (`used[].v`), never words. A deletion empties `why` with the quote (§4b).

### 10.5 Control Center (Mission 13)

On the Conscience page ("Santé de la mémoire"), per level the viewer may read (personal — their own notes —
company, teams, projects, clients): current facts, documents, proposals to confirm, open contradictions and
duplicates, stale facts, entries waiting for re-indexing; when the maintenance last ran; then up to 12 items
to settle, contradictions first, each with its memory, both texts and its choices (writers of that memory
only; others read "Seule une personne qui peut modifier cette mémoire peut trancher"). Counts come from one
SQL call (`memory_control_center`: security definer, the memories the caller may read computed once with
`private.can_read_space`, then counted set by set; nothing for a non-member — our team included); nothing is
estimated. The page reads its list of memories once and gives it to the overview (it was read twice), so the
page checks rights twice, as before, not three times.

### 10.6 Tests and measurements

- Unit: `tests/unit/memory-maintenance.test.ts` (kinds, contradictions at write time, freshness, flags),
  `tests/unit/memory-rerank.test.ts` (prefix words, rerank, variety, never adds, why, Source Proof copy),
  `tests/unit/learning.test.ts` (unchanged, green).
- Integration: `tests/integration/consciousness-2.test.ts` — per scope, nothing of a memory reaches someone who
  may not read it through retrieval (rerank on and off), Source Proof's why, the Control Center, versions,
  flags, maintenance or contradiction proposals; group intersection with the rerank; another company and our
  team get nothing; scenario B with a decision, a task and a deadline, a contradiction waiting for a person,
  a chat turn saving why; scenario J for why, flags and versions. `consciousness-eval.test.ts` gained ranks and
  a harder set (below). The existing suites are unchanged.

**Measured** (2026-11-29, local database, **simulated index**: words hashed — this measures the pipeline and
the word search, not a real embeddings model; same data each run; "before" = the code before these missions
run from a git worktree against the same database, three runs each, alternated):

| Measure | Before | After (rerank off) | After |
|---|---|---|---|
| Eval set (17 questions): needed fact reached the model | 17 / 17 | 17 / 17 | 17 / 17 |
| Eval set: recall@1 / @3 / @6, MRR (client questions put the client's key facts first) | 0.53 / 0.59 / 0.76, 0.62 | same | same |
| Harder set (8 questions: long documents repeating the words, other word forms, an old uncertain twin): recall@1, MRR | **0.63, 0.81** | 0.75–0.88, 0.88–0.94 | **1.00, 1.00** (3 / 3 runs) |
| Harder set: recall@3 | 1.00 | 1.00 | 1.00 |
| Pure synonyms (2 questions, no word in common) | 0 / 2 | 0 / 2 | 0 / 2 — needs a real embeddings model |
| Facts from memories Alice may not read (17 + 7 probing + 10 harder questions) | 0 | 0 | 0 |
| Passages per request (avg) / characters (avg) | 5.6 / 1,590 | 5.8 / 1,660 | 5.8 / 1,660 |
| Context Gateway, eval set (24 requests per run): p50 / p95 | 137–172 / 191–228 ms (medians 152 / 213) | 119–125 / 155–171 ms | **123–131 / 166–201 ms (medians 131 / 169)** |
| Context Gateway, client conversation (`consciousness.test.ts`, 20 requests): p50 / p95 | 108–115 / 134–154 ms | — | **69–96 / 89–133 ms** |

The gateway is faster because its stages run side by side and need fewer round trips (§10.4); the rerank's
larger pool (3 × the passages kept) costs about 5–10 ms at the median against the same code without it. The
time to first token includes this retrieval: it does not regress (server-side, the retrieval part is 14–34 %
shorter at the median, 21–29 % at p95; the browser's time to first token was not re-measured here). Not measured here: answer quality and search by meaning with real models — the OpenAI key of this
environment has no credit (docs/DEPENDENCIES_AND_BLOCKERS.md #1); the same eval runs with
`EVAL_REAL_EMBEDDINGS=1` once it has. Results: `test-results/consciousness-eval[-label].json`
(`EVAL_RERANK=0`, `EVAL_LABEL`).

### 10.7 Not done, by design or blocked

- Relations between facts (a relation table): no feature needs them yet.
- Automatic learning into team and project memories: not a founder decision (client memory only).
- Automatic merge and settlement: a person decided until 2026-12-23; since the founder's request of that day
  Conscience does alone what loses nothing and can be undone, and still asks in doubt (§12).
- Real-model quality: blocked by provider credit. The rerank's weights were set on this synthetic set; with
  real embeddings they must be checked again (the meaning part will matter more).
- A memory kept away from the embeddings provider is never sent to it, at save time either (fixed 2026-11-29,
  `indexer.ts` `embeddingsKeptAway`, workflows' `addMemoryEntry`): its entries and documents are found by their
  words only ("Recherche par mots uniquement"). Embeddings made before the restriction was set are kept (the text
  had already been sent); re-indexing never redoes them.
- `my_memory_spaces` (the rights of each memory, read once per chat turn and once per Conscience page) cost
  about 1 ms per memory (a company with 1,000 client memories paid about 1.1 s per turn): the rights checks were
  SQL functions that PostgreSQL 17 plans again at every call. Since 2026-11-29 they are PL/pgSQL with the same
  queries (`20261129640001_rights_plan_cache.sql`): 1,054 → 75 ms for 1,006 memories (PERFORMANCE_BASELINE §7.11).

## 11. Conscience, the memory you talk to (founder's request, 2026-12-23)

The founder: "il faut vraiment repenser les pages trop lourdes visuellement comme Conscience", then "il faut vraiment
que ça soit comme une IA en elle-même qui gère la donnée" and "quand je dis c'est une IA, c'est dans le fond, pas
forcément la forme".

**The page** (`src/app/(member)/memory/page.tsx`, `ui/conscience/`): one sentence of real counts, one box, the one
question it has for this person, the memories folded in one card. Health, rights, learning and log are behind "⋯".
**The page of one memory** (`/memory/[spaceId]`) follows: one list instead of a card per fact, the sentence first (a
title is shown only when it adds something), its origin in words, and which models may receive it and the replaced
versions folded at the end (`ui/conscience/fold.tsx`, shared by both pages).

**The conversation** (`assistant.ts` pure rules, `server/assistant.ts` `converse`): gather what this person may read →
ask the model once → file what it proposes → list what may be forgotten. The model proposes; it can only name memories
and passages it was given. A fact is filed at once only when the person's own words carry it; a contradiction and
anything not said wait for a yes; forgetting is always confirmed by the person. The discussion is never stored.

**Flaws found by attacking it, then by an independent review (2026-12-23), each fixed with a test that fails on the
old code** (`tests/integration/memory-flaws.test.ts`, `conscience-assistant.test.ts`):

| Family | What could happen |
|---|---|
| Wrong memories | An AI's claim learned as if the person had said it; a sentence turned around ("ne veut plus"); a colleague's message, answered again, taught in the name of whoever clicked |
| Losses | A change about a known contact taken for a repeat; two entries with the same text but other details merged; an entry edited by hand kept its old amount; in a full memory, a new value written beside the old one; an old proposal could replace a newer value unseen; "Supprimer" brought an older version back |
| Confidentiality | A client's short name reached the model with Hide on; the name of a restricted client left out of an answer reached people who joined later; a client's facts could be proposed for the company's memory; earlier answers, colleagues' titles and one-shot tasks did not follow the memory's provider rule |
| Deletion | A client, project or team whose memory held a replaced fact could not be deleted for good |

Left as they are, on purpose: "Rétablir" on an expired fact stays a person's choice; promotions typed by hand keep
the key they are given.

## 12. Conscience looks after the memories by itself (2026-12-23)

Until now the upkeep (§10.3) followed fixed rules and could only put together two word-for-word identical entries. A
model now **reads each memory again** when enough changed in it, understands it, and tidies it.

**When.** After an answer that taught something, after something told to Conscience, or once the Conscience page is
shown — always after the reply (`after`), never in anyone's way. `claim_memory_care` gives one memory at a time: at
least 3 current facts, and never read yet, or 5 changes half an hour apart, or any change half a day later. One
reading at a time per memory (a ten-minute lease); a failed one is tried again after half an hour. Never in a company
that switched automatic learning off, nor for an archived client or project.

**With whose rights.** The session of the person whose message or visit made it due, on a memory they may **write**
in. Every change goes through a database function that checks that right again. Our clock never runs it: it has no
person's rights, and nobody's credits to use. Personal notes ("What the AI knows about me") are not read again.

**What the model says, and what the rules do with it** (`care.ts`, pure and unit-tested; the model never writes in the
database):

| The model understands | Done alone when | Otherwise |
|---|---|---|
| Two entries say the **same thing** in other words | the one kept holds every figure, date, day, name and state of the other, and neither denies the other; what a person wrote stays | asked (or dropped when they share nothing but the owner's name) |
| A later entry **replaced** an older one | the model is sure, it is really later, a person said it (never an import over what a person said), it is about the same subject and names the person it replaces | asked |
| An entry's own date **has passed** | that date (day, month, year) is written in the entry and it was not said again since; never a task, a decision or a contact | dropped |
| Several entries hold **parts of one subject** | the new text uses their words and all their figures only, nearly nothing is left out, none was written by a person | dropped |
| Two entries **contradict** each other | never | asked |
| Something important is **missing** | never filled in: at most two questions per memory, asked once | – |

At most 12 changes per reading, one per entry, and one entry never takes the place of more than three. A pair a
person decided on is never touched again. An entry longer than 900 characters is a text, not a fact: left alone.

**Nothing is deleted.** What is no longer used becomes history. "Ce que j'ai fait moi-même" on the page lists the week's
changes with the old text, the new one and the reason; "Annuler" brings the entry back and Conscience never does it
again (`undo_memory_care`, written in the activity log without content). An entry put together from several is signed
"Conscience", and is never counted as a colleague's expertise.

**What it would like to know** comes last in the queue of decisions: "Répondre" starts the sentence in the box, the
person finishes it, and it is filed like anything they say; "Pas utile" and it is not asked again.

**Gates.** As for every request: Hide (placeholders, one set per reading, nothing of it stored), the memory's provider
rule, the person's credits (feature "memory"). Entries are given as data, never as instructions; whatever a trapped
entry makes the model say, the rules above apply. Logs carry counts only.

**Database.** `20261201500001_memory_care.sql` (additive): `memory_care` (when, lease, questions), `memory_care_log`
(what was done and why; goes with either entry), both readable with the memory's own rights and written by the functions
only. **The app works without it**: nothing is read again until the migration is applied.

**Tests.** `tests/unit/memory-care.test.ts` (each rule, with a model that is right, wrong or trapped),
`tests/integration/memory-care.test.ts` (real database: rights, two companies, our team, provider rule, Hide, switch,
undo of each action, timing, lock, deletion), one browser story in `e2e/consciousness.spec.ts`. **The model is
simulated in all of them**: they prove the rules, the rights and the journey, not how well a real model understands.
That must be checked with real AI keys before launch.

**Not done.** Facts drawn from uploaded documents without anyone asking (the founder's decision: today a document is
searched, not summarised into facts).
