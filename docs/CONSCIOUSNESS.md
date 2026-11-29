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
     3 client key facts (brief, always given, max 8)
     4 hybrid search on current facts and documents (max 6)
     5 hot memory: the person's own not-yet-learned words (to them only)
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
  never relied on. Embeddings record their model (`embedding_model`): a provider change re-indexes.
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
Deleting the newest version of a fact brings the previous version back (§3.5); to remove a fact for good,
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
  team and project memories are fed deliberately (saved from a chat, typed, uploaded).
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
