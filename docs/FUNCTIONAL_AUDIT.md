# Functional Reality Audit (Mission 03)

**Date:** 2026-11-28 · **Method:** every page and control exercised in a real browser (Playwright/Chromium, French UI) as an Owner, three employees and our team, on a fresh company created for this audit ("Atelier Audit m03mx0xxxd5"). Persistence checked by reloading; console and network watched on every step; offline behaviour simulated with the browser's offline mode; phone width 390×844.

**Evidence folder:** `/tmp/claude-0/-home-user-projet1/2e9ce526-0714-543e-ae39-45e59057a676/scratchpad/m03/` — screenshots in `shots/` (named below), raw step results in `res-*.json`, page inventories in `crawl-*.json`, the throwaway scripts beside them. The folder is temporary (it can be cleared).

## What was tested, exactly

| Item | Value |
|---|---|
| Running app | production build (`next start`) at http://localhost:3000, built **21:05 UTC from commit 0fb3792**. HEAD is now 2fc1619: commits made by other missions after the build (e54d892 Mission 01, 2fc1619 Mission 27…) are **not** in what was tested. Three labels found below are already fixed in HEAD (marked "fixed in HEAD"). |
| AI | `AI_FAKE_PROVIDER=true`: every answer is simulated and labelled "[TEST]" ("Mode test : les réponses sont simulées…"). This is the test setup, not a bug. "works (fake AI)" means the whole path works up to the model, which was simulated. |
| Database / mail / video | local Supabase (docker), local Mailpit inbox, local render worker. |
| Not configured here | GitHub link (Versions, Aperçu, Debug), any Plugins provider app and `INTEGRATIONS_ENCRYPTION_KEY`, Google sign-in, real AI keys, workflow clock (cron), real embeddings (`fake-embedding`). |
| Shared local data | the local database is polluted by earlier automated runs (≈284 companies, 67 "team" accounts, dozens of test offers, Studio items with run ids, three "Appli Cendr mx0…" apps of ours shown to every company, test rows in Aperçu). Treated as environment, not product, unless the product logic itself is at fault. |

## Summary

**177 controls checked** (rows A1–Q8 below).

| Status | Count | Meaning |
|---|---:|---|
| works | 112 | does what it says, persists after reload |
| works (fake AI) | 32 | the full path works; the model part was simulated |
| broken | 13 | visible but wrong (error, wrong result, misleading label or number) |
| broken (silent) | 8 | fails without telling the person, or wipes what they typed |
| Bientôt | 5 | clearly marked "Bientôt" placeholder (fine) |
| blocked | 7 | needs an external dependency (GitHub link, provider apps, OAuth client, hosted worker, real keys) |
| not tested | — | listed separately in section S with the reason |
| dead / UI only | **0** | no button that does nothing and no screen without a backend was found |

The good news first: **no dead button and no fake screen was found.** Every control either worked end to end, was honestly marked "Bientôt", or was disabled with a plain explanation of what is missing (GitHub, provider registration). Placeholders and demo data reachable in production are clearly labelled (see section R). The problems are concentrated in three places: a spreadsheet export that is offered but fails, what happens when the network drops, and a few wrong labels or numbers.

### The 15 most important problems (ranked by user impact)

| # | Problem | How to reproduce | Most likely file |
|---|---|---|---|
| 1 | **"Tableau Excel (.xlsx)" and "Tableau CSV" in an answer's Exporter menu fail** whenever the table sits in a spreadsheet artifact (which is how the AI is told to write spreadsheets). The browser gets a failed download named `export.json`; the server answers `404 {"error":"no_table"}`; nothing tells the person. — **Fixed 2026-11-28 (commit pending)**: the answer export reads artifact blocks like the artifact export (`markdownToBlocks`, `hasTable` agrees); the menu downloads through `useDownload` and says why when there is no file. Tests: unit `step7.test.ts` "finds the table of a spreadsheet artifact…", e2e `resilience.spec.ts` "a spreadsheet answer exports from its Exporter menu…". | Chat → ask for a spreadsheet (test mode: type "Fais un tableau des ventes [[sheet]]") → hover the answer → Exporter → "Tableau CSV" (or Excel). The same table exports fine from the artifact panel (Ouvrir → Télécharger → Excel). | `src/modules/exports/blocks.ts` (`hasTable()` also matches tables inside fenced blocks) vs `src/app/api/messages/[id]/export/route.ts` (`markdownToBlocks` does not see them); the menu is a plain `<a download>`, so an error becomes a file. |
| 2 | **A network drop while saving a form wipes the whole screen** ("Un problème est survenu — Réessayer") and **loses what was typed**: new client, profile, memory entry, Hide settings were checked (other forms built the same way are likely affected). — **Fixed 2026-11-28 (commit pending)**: one shared mechanism, `src/lib/action-client.ts` (`useActionTransition`, `useFormAction`, `runAction`) applied to every client component (54 files); the Toaster shows "Connexion perdue, réessayez." and the fields keep what was typed. Tests: unit `action-client.test.ts` (no client component uses React's `useTransition`/`useActionState` directly), e2e `resilience.spec.ts` "a network drop while saving keeps the form and what was typed…". | Open "Nouveau client", type a name, switch the browser offline, "Créer le client" → full-page error, the dialog and the name are gone. | Server actions called from client components (awaited, or as `useActionState` form actions) with no network-error handling → the rejection reaches the root boundary `src/app/error.tsx`. Seen in `new-client-dialog.tsx`, `profile-forms.tsx`, `entry-dialog.tsx`, `hide-settings.tsx`. |
| 3 | **The first message of a new conversation, sent while the connection drops, does nothing and says nothing.** The text stays in the box, no error, an uncaught `TypeError: Failed to fetch` in the console. (In an existing conversation the same case is handled well: "Une erreur s'est produite. Votre message n'a pas été perdu : réessayez.") — **Fixed 2026-11-28 (commit pending)**: "Une erreur s'est produite. Votre message n'a pas été perdu : réessayez." and the text stays. Test: e2e `resilience.spec.ts` "the first message of a new conversation, sent offline…". | /chat (new conversation) → type → go offline → Envoyer. | `src/modules/conversations/ui/chat-view.tsx`: `ensureConversation()` awaits `createConversationAction` without `try/catch`; the rejection escapes `send()` (called with `void`). |
| 4 | **Optimistic changes silently lost**: renaming a conversation from the sidebar and starring an app show success, then come back after a reload when the save failed. — **Fixed 2026-11-28 (commit pending)**: rolled back with "Le nouveau nom n'a pas été enregistré…" / "L'accès rapide n'a pas été enregistré." (also pin, archive, feed memory, client link). Test: e2e `resilience.spec.ts` "offline, a renamed conversation and a starred app come back…". | Offline → sidebar ⋯ → Renommer → new title (shown) → back online, reload → old title. Same with the star on /apps. | `src/modules/conversations/ui/chat-sidebar.tsx` (`ConversationRow` rename), `src/modules/agents/ui/apps-browser.tsx` (favourite) — no rollback, no toast on failure. |
| 5 | **Conversation titles keep sensitive values in clear.** With Hide on, a first message containing an IBAN or a name becomes the title (sidebar, header, search, and visible to anyone added later). Known and documented in STATUS, and warned in the "Ajouter" dialog, but it is a hole in Hide that a customer will notice. — **Fixed 2026-11-29 (Mission 06, commit pending)**: with Hide on, the provisional title is made from what the model received (database trigger on the masked copy; the browser waits for it too), the AI title keeps the placeholders it was shown ("Virement de 1 200 € sur [IBAN_1] pour [PERSON_1]"), an older title is protected again before a model reads it; the messages still show the real values. Tests: integration `hide-titles.test.ts`, e2e `hide.spec.ts`. | Hide on → new chat → "Virement … sur FR76 3000 6000 0112 3456 7890 189 pour Jean Dupont" → title shows the IBAN. | Provisional title = start of first message (database default) and `src/modules/conversations/server/title-actions.ts` (restores real values into the stored title). |
| 6 | **Four pages scroll sideways on a phone** (390 px): company Usage ("Par modèle" table, 490 px), company Agents (role checkboxes, 424 px), our Fournisseurs (operations cards, 478 px), our Plugins (redirect address, 573 px). — **Fixed 2026-11-28 (commit pending)**: grid children may shrink (`min-w-0`), tables scroll inside their card, the role checkboxes wrap. Test: e2e `long-pages.spec.ts` "on a phone, the main pages fit… (company administration and our console included)", now at 390 px and measured against the layout width. | Open them at 390×844. | `src/app/(administration)/admin/usage/page.tsx`, `src/modules/agents/ui/admin-agents.tsx`, `src/modules/platform/ui/operations-panel.tsx`, `src/modules/integrations/ui/plugins-setup.tsx`. |
| 7 | **Our console's Journal is not readable**: raw codes "action : platform_admin.joined / platform_admin.invited / platform_admin.invite_cancelled", and **no line says who did it**. — **Fixed 2026-11-28 (commit pending)**: readable labels for every platform action and the actor's name or e-mail (our team only). Tests: unit `admin-consoles.test.ts` "our console's Journal", e2e `resilience.spec.ts` "our console: the Journal says who did what…". | Our console → Journal. | `src/app/platform/audit/page.tsx` (no actor rendered); `messages/fr.json` / `en.json` `activity.actions` lack those keys. |
| 8 | **The running site is older than the code**: three labels that promise too much are still shown ("Agents et outils (bientôt)" in the admin-rights dialog although it works; Meeting Minutes "Notes, transcription ou audio" although audio is not accepted; Plugins details listing "chat" among uses). Fixed in HEAD (e54d892) but not rebuilt/deployed. | Admin → Employés → ⋯ → Nommer administrateur; /apps; /integrations → Détails. | Rebuild/redeploy; process: the running build should be rebuilt after each mission that changes labels. |
| 9 | **Aperçu shows "Tout est bon" for a check that looked at 0 screens** ("0 sur 0 écrans OK", green). The rows come from tests, but the page would say the same for a real empty run. — **Fixed 2026-11-28 (commit pending)**: an empty check is "Non vérifié" (`checkOutcome`), and the script records it as failed. Tests: unit `releases.test.ts` "Aperçu (the check of the live version)", e2e `resilience.spec.ts` "our console: … an empty check is 'not checked'…". | Our console → Aperçu. | `src/app/platform/preview/page.tsx` (badge from `status` only) and `scripts/verify/check.mjs` (`[].every(...)` is `true` → "passed"). |
| 10 | **"Personnes actives 4 — sur 3 dans l'équipe"** on the boss's Usage page after an employee is deactivated (active people include the deactivated one; the team count does not). — **Fixed 2026-11-28 (commit pending)**: counted on one population (`activePeople`): the team's people who used the AI, "plus N qui n'ont plus accès" apart. Test: unit `admin-consoles.test.ts` "active people on the Usage page". | Deactivate someone who used the AI this month → Administration → Utilisation. | `src/app/(administration)/admin/usage/page.tsx` (`totals.active_users` vs `activeMembers`). |
| 11 | **A console error on every client page**: next-intl `ENVIRONMENT_FALLBACK` (relative date formatted without `now`/time zone) — risk of a date that differs between server and browser. — **Fixed 2026-11-28 (commit pending)**: an explicit `now` (`useNow`) on the client page, the Plugins list and the memory hub. Test: e2e `resilience.spec.ts` "the client page formats its dates without next-intl's environment fallback". | Open any /clients/<id>, watch the console. | `src/modules/clients/ui/client-summary.tsx:73`; same pattern in `src/modules/integrations/ui/catalog.tsx:203` (only shown once a plugin is connected, not observed). |
| 12 | **"Ajouter" in a brand-new empty chat creates an empty "Sans titre" conversation** that stays in the history after "Annuler". — **Fixed 2026-11-28 (commit pending)**: the conversation is created only when colleagues are actually added. Test: e2e `resilience.spec.ts` "'Ajouter' in an empty chat leaves nothing behind…". | /chat (nothing typed) → Ajouter → Annuler → reload: "Sans titre" in Récentes. | `src/modules/conversations/ui/chat-view.tsx` (conversation created before the dialog). |
| 13 | **Adding people to a restricted-client conversation**: the dialog says "Aucun collègue ne peut rejoindre cette conversation pour le moment" but still shows the rights, the history choices and a greyed "Ajouter", without saying why (the client is restricted). — **Fixed 2026-11-28 (commit pending)**: only the reason (restricted client) and who can grant access (Owner, or an Admin/Manager who manages client access, from the client's page → Gérer les accès). Test: e2e `resilience.spec.ts` "a restricted client's conversation explains who could join…". | Conversation linked to a restricted client → Ajouter. | `src/modules/collaboration/ui/people.tsx` (empty state `noColleagues`). |
| 14 | **Deactivating an employee is one click with no confirmation** (it is reversible with "Réactiver l'accès", but it cuts the person off at once). — **Fixed 2026-11-28 (commit pending)**: confirmation in the product's dialog, saying it is reversible. Test: e2e `resilience.spec.ts` "deactivating an employee asks first…". | Administration → Employés → ⋯ → Désactiver l'accès. | `src/modules/organizations/ui/members-manager.tsx`. |
| 15 | **Soft 404**: a memory space the person may not open shows "Page introuvable" but answers HTTP 200 (no content leaks). — **Fixed 2026-11-28 (commit pending)**: the proxy answers a real 404 before the page streams, as for conversations and clients. Test: e2e `resilience.spec.ts` "a memory Olivier may not open is a real 404…". | Employee without access opens `/memory/<restricted client space id>`. | `src/app/(member)/memory/[spaceId]/page.tsx` calls `notFound()` after `src/app/(member)/loading.tsx` has already started the response. |

Smaller observations (not in the top 15): Studio asks for deletions with the browser's native grey "confirm" box instead of the product's dialogs (**Fixed 2026-11-28 (commit pending)**: `ConfirmDialog` / `useConfirm`, test e2e `resilience.spec.ts` "our console: … Studio confirms in its own dialog"); app forms disable "Lancer" without saying which required field is missing (the "*" is the only hint) (**Fixed 2026-11-28 (commit pending)**: "À remplir pour lancer : …" beside the button, test e2e `resilience.spec.ts` "an app says which required field is missing…"); `/onboarding/welcome` stays reachable after joining (shows the welcome form again); the Studio section names are in English in the French UI (by design, §11).

### Fixes (2026-11-28, commit pending)

Problems 1, 2, 3, 4, 6, 7, 9, 10, 11, 12, 13, 14 and 15 and the two smaller observations on Studio and app forms are fixed (marked in the table above and in the rows below). Not fixed here: **5** (Hide and conversation titles — fixed since in Mission 06, 2026-11-29) and **8** (a rebuild of the running site, not a code change). Found while fixing 12: with the colleague list open, the first click on "Annuler" or "Ajouter" only folded the list and the button moved away; the list now folds once the press is over (`colleague-picker.tsx`). Tests: unit `action-client.test.ts`, `step7.test.ts`, `admin-consoles.test.ts`, `releases.test.ts`; e2e `resilience.spec.ts` (12 tests) and `long-pages.spec.ts`, run against a development server with the simulated AI. Shared pieces added (docs/ARCHITECTURE.md §A1.4): `src/lib/action-client.ts`, `src/lib/download.ts`, `src/components/ui/confirm-dialog.tsx`.

---

## A. Sign-in, invitation, onboarding

| # | Control | Role | Steps | Expected | Actual | Status | Evidence | Likely cause |
|---|---|---|---|---|---|---|---|---|
| A1 | Magic-link sign-in | Owner, employees, our team | /login → e-mail → "Recevoir mon lien" → link from the mailbox | Signed in | Signed in; a new address lands on /onboarding | works | setup-log.json, onb-01-name-company.png | — |
| A2 | Two-step sign-in (our team) | our team | first sign-in: QR + code; later sign-ins: code | Required for our team | Set up, then asked at each sign-in | works | setup.js run | — |
| A3 | Password sign-in, wrong password | employee | /login → e-mail + "Mot de passe" → "Se connecter" | Error if wrong, in if right | "E-mail ou mot de passe incorrect"; right password (+ code when two-step is on) signs in | works | auth-02, profile-11 | — |
| A4 | Forgot password | employee | /forgot-password → mail "Nouveau mot de passe" → /reset-password → new password | Reset, signed in | Done, lands on Accueil | works | res-auth.json | — |
| A5 | Google sign-in | all | — | — | Button hidden (`NEXT_PUBLIC_GOOGLE_AUTH_ENABLED` off) | blocked | — | needs a Google OAuth client |
| A6 | "Créons votre espace" (name + company) | Owner | new address → link | Company created | Created → avatar step | works | onb-01, onb-02 | — |
| A7 | Avatar step: Importer une photo / Plus tard | Owner | upload PNG / skip | 3D avatar / skip | Test avatar ("Mode test : un avatar de démonstration…"); skip works | works (fake AI) | onb-02, profile-08-avatar-upload.png | — |
| A8 | "Utiliser ma photo telle quelle" | Owner | — | — | Marked "Bientôt" | Bientôt | onb-02 | — |
| A9 | "Présentez votre entreprise" (Passer / Continuer) | Owner | Continuer | Saved, first conversation | Lands on /chat "Que puis-je faire pour vous ?" | works | onb-03, onb-04 | — |
| A10 | Invite step | Owner | /onboarding?step=invite → 3 addresses → Envoyer | 3 e-mails | "E-mail envoyé" ×3, mails received | works | onb-05-invites-sent.png | — |
| A11 | Join by invitation | 3 employees | link → "Accepter l'invitation" → name, expertise → Continuer | First conversation | Done for all three | works | onb-06-member-first-chat.png | — |
| A12 | Home checklist "Pour bien démarrer" | Owner | Accueil | Links to the missing steps | Password, client, document, import links; disappears when done | works | p1-owner-desktop-root.png, extras2-06 | — |
| A13 | /onboarding/welcome after joining | employee | open the URL | Redirect | Welcome form shown again (not submitted) | works | extras-05 | minor: `src/app/onboarding/welcome/page.tsx` |

## B. Chat (composer, answers, exports, search)

| # | Control | Role | Steps | Expected | Actual | Status | Evidence | Likely cause |
|---|---|---|---|---|---|---|---|---|
| B1 | Send → streamed answer, logo, model label, Auto reason | Owner, employees | /chat → type → Envoyer | Answer with "who answered and why" | "Claude · Sonnet 5.5 — Auto : rédaction, priorité à la qualité" + "[TEST] Simulated answer…" | works (fake AI) | chatA-01 | — |
| B2 | History and automatic title persist | Owner | reload | Same messages, title in Récentes | 1 question + 1 answer; title "[TEST] Bonjour, donne-moi…" | works (fake AI) | chatA-03 | — |
| B3 | Model picker | Owner | "Choisir le modèle" | Auto + allowed models | Auto + 9 models (3 per provider) | works | chatA-04 | — |
| B4 | Switch model mid-conversation | Owner | pick Sonnet → send | Context kept | Claude received the 3 earlier messages | works (fake AI) | chatA-05 | — |
| B5 | Copier | Owner | hover → Copier | Text in clipboard | Clipboard filled; icon turns to ✓ | works | chatA-07 | — |
| B6 | Régénérer | Owner | Régénérer | Answer replaced | Replaced, count unchanged | works (fake AI) | chatA-08 | — |
| B7 | Edit a question | Owner | Modifier → change → Renvoyer | Rest replaced | New question and answer, kept after reload | works | chatB-15 | — |
| B8 | "Essayer avec…" | employee | menu → Claude Haiku | Answer by that model | Replaced by Claude Haiku | works (fake AI) | misc-02 | — |
| B9 | Arrêter | Owner | long answer ("[[slow]]") → Arrêter | Partial kept | "Réponse interrompue", kept after reload | works | chatC-33 | — |
| B10 | Provider error | Owner | "[[fail:rate_limited]]" | Clear message | "ChatGPT reçoit trop de demandes en ce moment" | works | chatC-32 | — |
| B11 | "+" menu | Owner, employee | + | Attach / Applis / Image | "Joindre un fichier · Applis · Créer ou modifier une image" | works | chatA-11 | — |
| B12 | Attach a file | Owner | + → Joindre → .txt → send | Chip, file read | Chip on the message, answer | works (fake AI) | chatB-16 | — |
| B13 | "/" commands | Owner | "/", "/prop" + Entrée, "/document" | Shortcuts and apps | /document /presentation /tableau /image + apps; "/prop" opens Proposition commerciale; "/document" inserts "Rédige un document : " | works | chatA-13, apps-10 | — |
| B14 | Image mode | Owner | + → Créer une image → prompt | Image | "[TEST] Image simulée (mode test)" + Télécharger | works (fake AI) | chatA-14 | — |
| B15 | Exporter → Word, PDF | Owner | answer → Exporter | Files | PDF 1.9 KB, DOCX 9.9 KB | works | chatA-09 | — |
| B16 | Exporter → "Tableau Excel / CSV" on a spreadsheet answer | Owner | "[[sheet]]" answer → Exporter → Tableau CSV | .csv / .xlsx | Failed download `export.json`; API `404 {"error":"no_table"}`; no message | broken (silent) → fixed 2026-11-28 (commit pending) | extras2-04, csv.js output | `exports/blocks.ts` `hasTable` vs export route |
| B17 | Exporter → Excel for an app table | employee | Saisie de factures → Exporter → Excel | .xlsx | 6.6 KB .xlsx | works (fake AI) | apps-06 | — |
| B18 | Artifact card → workspace panel → Télécharger | Owner | "[[invoice]]" → Ouvrir → Télécharger | Panel, files | Panel opens; PDF / Word / Markdown; PDF downloaded | works (fake AI) | chatC-28/29/30 | — |
| B19 | Artifact edit → new version | Owner | panel → Modifier → Enregistrer | Version 2 | "version 2 · modifiée à la main", kept after reload | works | extras2-03 | — |
| B20 | Presentation and spreadsheet artifacts | Owner | "[[slides]] [[sheet]]" | Cards; sheet exports | Both cards; sheet panel exports Excel and CSV | works (fake AI) | chatC-31, sheet-artifact-panel.png | — |
| B21 | Copy block for an e-mail | employee | "[[email]]" | "Copier" in the block | Present | works (fake AI) | fresh2-03 | — |
| B22 | Web search with sources | employee | "[[web]]" | Sources | "Sources sur internet · example.com" | works (fake AI) | fresh2-04 | — |
| B23 | Starter ideas | employee | click an idea | Fills the box | Filled | works | fresh2-02 | — |
| B24 | Search ⌘K | Owner | Ctrl K → "Espagne" → result | Finds titles and message text | Found from message text; opens it; hint under 2 letters; empty state | works | memory2-19 | — |
| B25 | Sidebar row ⋯ (Renommer, Épingler, Archiver, Supprimer) | employee | Épingler, Archiver | Applied | Pinned section; "Conversation archivée. Annuler" | works | misc-03 | — |
| B26 | Delete a conversation | Owner | ⋯ → Supprimer → confirm | Gone | Gone; old address 404 | works | chatC-37 | — |
| B27 | "Ajouter" in a brand-new empty chat | employee | /chat → Ajouter → Annuler | Nothing created | Empty "Sans titre" conversation stays | broken → fixed 2026-11-28 (commit pending) | fresh2-01 | `chat-view.tsx` |
| B28 | Dicter without a microphone | employee | Dicter | Clear message | "Aucun micro n'a été trouvé. Branchez-en un, puis réessayez." | works | misc-01 | — |
| B29 | Dicter with a (fake) microphone | employee | Dicter → "Terminer et transcrire" | Text in the box | "Ceci est une dictée de démonstration (mode test)." + "Texte mis au propre" | works (fake AI) | dictation-recording.png | real transcription needs a funded OpenAI account |
| B30 | Quotas in the chat (80 % warning, 100 % stop) | employee | personal limit 70 cr (84 %), then 3 cr | Warning, then stop | "Vous avez utilisé 84 % de vos crédits IA ce mois-ci"; "Vous avez atteint votre limite…", box blocked; the boss's "À faire" lists the person | works | quota-soft-warning.png, admin3-16 | — |

## C. Hide

| # | Control | Role | Steps | Expected | Actual | Status | Evidence | Likely cause |
|---|---|---|---|---|---|---|---|---|
| C1 | Detection while typing | Owner | type IBAN, name, e-mail, phone, amount | Highlighted | IBAN, person, e-mail, phone highlighted; amount not (off by default, documented) | works | chatB-17a-hide-typing.png | — |
| C2 | Placeholders to the model, real values to people | Owner | send | Model gets placeholders | "4 éléments protégés · Voir ce que l'IA a reçu" → "[IBAN_1] pour [PERSON_1], [EMAIL_1], [PHONE_1]"; answer shown with real values | works | chatB-18 | — |
| C3 | "Ce que Hide protège" menu | Owner, phone | click | Modes | Message / Fichiers joints / Manuel | works | chatB-19, mobile-05 | — |
| C4 | Company sensitive term | Owner → employee | Administration → Protection → "Projet Phénix" → employee types it | Masked | Model received "[PROJECT_1]" | works | admin2-08b | — |
| C5 | Conversation title | Owner | Hide on, first message with an IBAN | No sensitive value in the title | Title shows the IBAN in clear (header, Récentes) | broken → fixed 2026-11-29 (Mission 06) | chatB-20 (header text) | database default title + `title-actions.ts` |
| C6 | Hide settings save (categories, default) | Owner | switch → Enregistrer | Saved | Saved (offline case: see Q) | works | admin, offline-06 | — |

## D. Conversation tools (memory proposals, tools, Confronter)

| # | Control | Role | Steps | Expected | Actual | Status | Evidence | Likely cause |
|---|---|---|---|---|---|---|---|---|
| D1 | Conversation ⋯ menu | Owner | ⋯ | — | Proposer des entrées de mémoire / Ne pas alimenter la mémoire du client / Transformer en outil / Renommer / Transférer… / Supprimer | works | chatB-21 | — |
| D2 | Renommer | Owner | ⋯ → Renommer | Kept | Header and sidebar after reload | works | chatB-22 | — |
| D3 | Proposer des entrées → Approuver | Owner | ⋯ → Proposer → Approuver | Entry added | "Ajouté à la mémoire." | works (fake AI) | chatC-36 | — |
| D4 | "Enregistrer en mémoire" on an answer | Owner | button → memory → Enregistrer | Saved with source | "Entrée enregistrée en mémoire." | works | chatB-24 | — |
| D5 | Transformer en outil (just me) | Owner | ⋯ → draft → "Enregistrer l'outil" | Tool page | /apps/<id>, "Outil enregistré." | works (fake AI) | chatB-25/26 | — |
| D6 | Tool for the whole company → approval | employee → Owner | "Toute l'entreprise" → "Enregistrer et demander la validation" → Administration → Valider | Pending, then approved | "En attente de validation"; "À valider (1)" → "Outil validé pour toute l'entreprise."; "Mon équipe" greyed (no team) | works (fake AI) | extras2-02 | — |
| D7 | Confronter | Owner | answer → Confronter → "Lancer (≈ 105 crédits)" | 3 answers, critiques, synthesis | Agreement, divergences, errors, to verify, recommended answer | works (fake AI) | chatC-27 | — |

## E. Collaboration

| # | Control | Role | Steps | Expected | Actual | Status | Evidence | Likely cause |
|---|---|---|---|---|---|---|---|---|
| E1 | "Ajouter des collègues" dialog | Owner | header Ajouter | Rights + history | Lecture seule / Participe / Gère; À partir de maintenant / Toute la conversation / from a message; title warning | works | collab-01 | — |
| E2 | Real time | employee → Owner | employee writes | Appears live | Appears without reload | works | collab-04 | — |
| E3 | AI only when mentioned; "hello chat" → @IA | employee, Owner | plain message / "@IA …" / "hello chat, …" | Only mentions answered | No answer to the plain message; the two others answered | works (fake AI) | collab-05/06 | — |
| E4 | People panel | Owner | header avatars | Rights per person | "Responsable", rights | works | collab-07 | — |
| E5 | Share the whole history | Owner → employee | "Toute la conversation" | Earlier messages visible | Earlier question and answer visible | works | memory2-20 | — |
| E6 | Read-only participant | Owner → employee | "Lecture seule" | Cannot write | "Vous êtes en lecture seule dans cette conversation." | works | extras2-01 | — |
| E7 | Add someone to a restricted-client conversation | Owner | Ajouter | Reason explained | "Aucun collègue ne peut rejoindre…" plus rights/history and a greyed button, no reason | broken → fixed 2026-11-28 (commit pending) | collab-08 | `collaboration/ui/people.tsx` |
| E8 | Who Can Help | Owner | finance question | Suggest Nathalie + invite | "You can ask Nathalie…" + "Inviter Nathalie Audit" → prefilled dialog | works (fake AI) | collab-09/10 | — |
| E9 | Transférer la conversation (fork + handover) | Owner → employee | ⋯ → Transférer… | Sender keeps a copy, recipient gets it with a handover | Sender moved to a copy; recipient sees "Dossier de passation" | works (fake AI) | collab-11/12 | — |
| E10 | Transférer un client (dialog) | assigned employee | client page → Transférer | Eligible recipients | Dialog with recipients (completion covered by e2e launch.spec, not repeated) | works | extras-03 | — |

## F. Clients

| # | Control | Role | Steps | Expected | Actual | Status | Evidence | Likely cause |
|---|---|---|---|---|---|---|---|---|
| F1 | New restricted client (sidebar +) | Owner | + → name → Restreint → Créer | Created | Toast, sidebar, page | works | clients-01 | — |
| F2 | Employee creates a client | employee | + | Open only | No "Restreint"; created | works | clients-08 | — |
| F3 | Client space | Owner | open | Summary, key info, my / shared conversations, new conversation | All present | works (fake AI) | clients-02/06 | — |
| F4 | Gérer les accès | Owner | tick an employee | "1 personne a accès" | Kept after reload | works | clients-04 | — |
| F5 | New conversation from the client; automatic learning | Owner | Nouvelle conversation → budget + decision | Linked, facts learned | "2 faits appris"; budget and decision on the client page | works (fake AI) | clients-05/06 | — |
| F6 | Restricted client hidden from others | employee | list, direct URL | Hidden, 404 | Hidden, 404 | works | clients-07 | — |
| F7 | Suggest linking when a client is named | Owner | type "…Client Beta Audit" | Suggestion | "Rattacher à Client Beta Audit ?" | works | extras-02 | — |
| F8 | Archive / restore / delete forever | Owner | Administration → Clients → ⋯ → Archiver → Supprimer définitivement | Reversible; delete needs the name | Delete enabled only after typing the name; gone after reload | works | admin-04 | — |
| F9 | Client page console | all | open a client | No error | `ENVIRONMENT_FALLBACK` console error each time | broken → fixed 2026-11-28 (commit pending) | clients-06 errors | `client-summary.tsx:73` |

## G. Conscience (memory) and import

| # | Control | Role | Steps | Expected | Actual | Status | Evidence | Likely cause |
|---|---|---|---|---|---|---|---|---|
| G1 | Hub | Owner, employee | /memory | — | Figures, À confirmer, projects, client memories, activity; "Gouvernance" for the Owner only | works | memory-10, p1-*-memory.png | — |
| G2 | New entry | Owner | Nouvelle entrée → Enregistrer | Kept | Kept after reload | works | memory-02 | — |
| G3 | Edit / delete an entry | Owner | Actions sur l'entrée → Modifier / Supprimer | Kept / gone | Both | works | memory2-13/14 | — |
| G4 | Upload a document | Owner | Documents → Ajouter un document (.md) | Indexed | "Prêt · 1 passage" | works | memory-05 | — |
| G5 | Document page, original download | Owner | open | Text, download | Text shown; "Télécharger l'original" | works | memory-06 | — |
| G6 | "Depuis une application" | Owner | — | — | Needs a connected plugin | blocked | — | no provider registered |
| G7 | Source Proof | Owner | question about a stored rule | Source, exact passage, date, open | "Sources 1 …"; "Passage exact transmis à l'IA", date; "Ouvrir dans la mémoire" → the entry | works (fake AI) | memory-07 | — |
| G8 | New project | Owner | Nouveau projet | Listed | Listed | works | memory-08 | — |
| G9 | "Ce que l'IA sait de moi" | Owner | Ajouter | Kept | Kept after reload | works | memory2-15 | — |
| G10 | Promote a client fact | Owner | client memory → ⋯ → Proposer pour la mémoire de l'entreprise | Queued for approval | "Enseignement général proposé…" | works (fake AI) | extras-07 | — |
| G11 | Import from ChatGPT | Owner | /memory/import → ChatGPT → conversations.json → Analyser → "Enregistrer 2 connaissances" | Reviewed, saved | Recognised, review, saved | works (fake AI) | memory2-17/18 | — |
| G12 | Tutorial video | — | — | — | "Tutoriel vidéo bientôt disponible" | Bientôt | p1-owner-desktop-memory_import.png | — |

## H. Applis (agents, tools, video)

| # | Control | Role | Steps | Expected | Actual | Status | Evidence | Likely cause |
|---|---|---|---|---|---|---|---|---|
| H1 | Catalogue, search, department filter | employee | /apps | — | 9 departments, search, filter | works | apps-04 | — |
| H2 | Favourites ("Accès rapide") | employee | ☆ | Kept | Kept after reload | works | apps-03 | — |
| H3 | Required fields | employee | Proposition commerciale without a client | Blocked with a reason | "Lancer" greyed, no message | works → improved 2026-11-28 (commit pending) | apps-05 | minor UX |
| H4 | Agent with a file (Saisie de factures) | employee | file → Lancer | Table, notice, export | "Brouillon à vérifier par une personne", Excel export | works (fake AI) | apps-06 | — |
| H5 | Legal notice | employee | Relecture de contrat | Notice | "Ceci n'est pas un conseil juridique…" | works | apps-07 | — |
| H6 | Application Review Assistant hidden | employee | /apps | Not listed | Not listed | works | apps-08 | — |
| H7 | Video apps while switched off | employee | /apps | Bientôt | "Bientôt" badges, not clickable | Bientôt | apps-01 | — |
| H8 | Motion design → MP4 | employee | brief, format, duration → Lancer → "Fabriquer la vidéo" | MP4 | Preview, "60 crédits vidéo", MP4 (134 KB) downloaded | works (fake AI) | video-03/04 | production needs the hosted worker |
| H9 | Applis from the chat | employee | + → Applis | Picker | List | works | apps-09 | — |
| H10 | Meeting Minutes card | employee | /apps | True description | Says "audio", which is not accepted | broken | p1-owner-desktop-apps.png | fixed in HEAD e54d892, not in the running build |
| H11 | Disable an agent / "Adapter" | Owner | switch, Adapter | Hidden for employees | Hidden; adapt dialog opens | works | admin-12 | — |

## I. Plugins

| # | Control | Role | Steps | Expected | Actual | Status | Evidence | Likely cause |
|---|---|---|---|---|---|---|---|---|
| I1 | Customer catalogue | employee | /integrations | State per provider | Google, Microsoft, Slack, Notion, Canva "Bientôt disponible"; HubSpot "Bientôt" | Bientôt | p1-*-integrations.png | — |
| I2 | Détails | employee | Détails | Capabilities | Opens; lists "chat" among uses | broken | extras-04 | fixed in HEAD e54d892 |
| I3 | Connecter | all | — | OAuth | No provider app registered, `INTEGRATIONS_ENCRYPTION_KEY` unset | blocked | — | our team: register providers |

## J. Workflows

| # | Control | Role | Steps | Expected | Actual | Status | Evidence | Likely cause |
|---|---|---|---|---|---|---|---|---|
| J1 | Nouveau workflow / from a template | Owner | template → Créer | Editor | Editor with 4 steps | works | wf-01/02 | — |
| J2 | Cendr AI copilot | Owner | "Ajoute une étape qui génère un e-mail…" | Step added | "Modifications appliquées au workflow." | works (fake AI) | wf-03 | — |
| J3 | Autosave | Owner | reload | Kept | Kept | works | wfdup.js | — |
| J4 | Test run | Owner | Exécutions → Lancer un test | Run detail | "Réussi 0,2 s", action "Simulé (non envoyé)" | works (fake AI) | wf-05 | — |
| J5 | Play (with a problem, then fixed) / warning / Pause | Owner | Play | Blocked until fixed; warning; Actif | "À corriger avant Play"; then "Activer ce workflow ?" → Actif | works | wf-06, extras2-05 | — |
| J6 | "Bientôt" steps | Owner | library | Marked | 6 steps marked Bientôt | Bientôt | wf library | — |
| J7 | Schedules and connected-app actions for real | — | — | — | No plugins; local workflow clock "En retard" on our Fournisseurs page | blocked | platform-07 | cron + provider apps |

## K. Profile and settings

| # | Control | Role | Steps | Expected | Actual | Status | Evidence | Likely cause |
|---|---|---|---|---|---|---|---|---|
| K1 | Account menu | employee | avatar menu | — | Mon profil, Apparence, Français/English, Se déconnecter, "Version v1.0" | works | profile-01 | — |
| K2 | Name | employee | Enregistrer | Kept, sidebar updated | Both | works | profile-02, lang.js | — |
| K3 | Job title, expertise | employee | Enregistrer | Kept | Kept | works | profile-03 | — |
| K4 | Language FR ↔ EN | employee | profile select; account menu | Whole UI switches | English everywhere checked; back to French | works | lang-en-chat.png | — |
| K5 | Theme (Clair, Sombre, Atmosphère) | employee | radio | Kept on this device | Kept after reload | works | profile-07-dark-*.png, profile-07-atmosphere-chat.png | — |
| K6 | Two-step activation | employee | Activer → code | "Activée" | "Activée" + Désactiver | works | profile-09 | — |
| K7 | Create password, sign out, sign in by password | employee | — | — | All three | works | profile-10/11 | — |
| K8 | Avatar | employee | Importer une photo | 3D avatar | Test avatar, "C'est moi ! / Réessayer" | works (fake AI) | profile-08 | — |

## L. Company administration (Owner)

| # | Control | Role | Steps | Expected | Actual | Status | Evidence | Likely cause |
|---|---|---|---|---|---|---|---|---|
| L1 | Vue d'ensemble | Owner | /admin | — | Seats, clients, credits, video credits, "À faire" | works | p1-owner-desktop-admin.png | — |
| L2 | Inviter | Owner | Inviter → address → Envoyer | E-mail, pending | Mail received; pending line with "Annuler" | works | admin-01 | — |
| L3 | Employee ⋯ menu | Owner | ⋯ | — | Modifier le poste…, Nommer administrateur, Nommer manager, Désactiver / Réactiver l'accès | works | admin-02 | — |
| L4 | Nommer administrateur (scopes) | Owner | ⋯ → scopes → Enregistrer | Admin with chosen scopes | Done (employee reaches /admin); dialog says "Agents et outils (bientôt)" although it works | broken | admin2-03b | fixed in HEAD e54d892 |
| L5 | Désactiver l'accès | Owner | ⋯ → Désactiver | Confirmed | Immediate, no confirmation; employee sees /suspended "Accès en pause"; "Réactiver" offered | broken → fixed 2026-11-28 (commit pending) | admin2-14b, admin3-15 | `members-manager.tsx` |
| L6 | Droits sur les mémoires: groups, access | Owner | Nouveau groupe; Modifier l'accès | Kept | Group listed; read/write grid | works | admin-05/06 | — |
| L7 | Modèles: disable one | Owner | switch off Gemini Pro → Enregistrer | Gone for employees | Gone from the employee's picker | works | admin-07 | — |
| L8 | Protection (Hide): terms | Owner | add a term | Masked | See C4 | works | admin2-08b | — |
| L9 | Utilisation | Owner | /admin/usage | Real figures | Credits, requests, by person/feature/model; "Personnes actives 4 — sur 3 dans l'équipe" after a deactivation | broken → fixed 2026-11-28 (commit pending) | mob-owner-mobile-admin_usage.png | `admin/usage/page.tsx` |
| L10 | Quotas (company, per person) | Owner | limit → save; "Revenir à la limite par défaut" | Applied | Applied; empty field uses the browser's "required" bubble | works | quota2.js output | — |
| L11 | Profil de l'entreprise | Owner | sector → Enregistrer | Kept | Kept | works | admin-09 | — |
| L12 | Journal d'activité | Owner | /admin/activity | Who did what, no content | Readable lines (models changed, quotas, transfers…) | works | admin-11 | — |
| L13 | Agents et outils: validate a company tool | Owner | À valider → Valider | Approved | See D6 | works | extras2-02 | — |
| L14 | Employees cannot open administration | employee | /admin/* | Redirect | Redirected to Accueil | works | p1-olivier-desktop-admin*.png | — |

## M. Our console (Workspace)

| # | Control | Role | Steps | Expected | Actual | Status | Evidence | Likely cause |
|---|---|---|---|---|---|---|---|---|
| M1 | Accueil | our team | /platform | Alerts from records | "Clé manquante : Claude, Gemini", "4 entreprises à plus de 80 %", "8 erreurs d'IA aujourd'hui", service links | works | p1-platform-desktop-platform.png | — |
| M2 | Entreprises: search, detail | our team | search → open | Totals only | Totals, by model, no content | works | platform-01 | — |
| M3 | Ajouter des crédits | our team | 5 000 credits | Owner sees them | "5 000 crédits supplémentaires…" on the Owner's Quotas | works | platform-03 | — |
| M4 | Suspendre / Réactiver | our team | Suspendre, then Réactiver | Owner blocked, then back | /suspended "Accès en pause", then /chat | works | platform-04 | — |
| M5 | Nouvelle entreprise | our team | name, owner e-mail, offer → Créer | Owner invited | "Entreprise créée…", e-mail received | works | platform-05 | — |
| M6 | No access to customer content | our team | customer conversation, client, document, export API | Refused | 404 / redirect / 403 | works | platform-02, access.js output | — |
| M7 | Offres: list, Modifier l'offre | our team | open dialog | — | Opens (not saved) | works | platform-06 | — |
| M8 | Équipe: Donner l'accès | our team | address → Donner l'accès | Access at first sign-in | "Invitation enregistrée…", listed | works | platform-11 | — |
| M9 | Versions → Lancer | our team | — | — | Disabled: "GitHub n'est pas encore relié à la console", with steps | blocked | p1-platform-desktop-platform_releases.png | `GITHUB_RELEASE_TOKEN` |
| M10 | Aperçu → Vérifier maintenant | our team | — | — | Disabled (GitHub) | blocked | p1-platform-desktop-platform_preview.png | — |
| M11 | Aperçu history | our team | /platform/preview | True status | "Tout est bon · 0 sur 0 écrans OK" (green) | broken → fixed 2026-11-28 (commit pending) | p1-platform-desktop-platform_preview.png | `preview/page.tsx`, `scripts/verify/check.mjs` |
| M12 | Debug → Envoyer à Claude Code | our team | — | — | Disabled (GitHub + Claude Code key); earlier requests "Non partie" | blocked | p1-platform-desktop-platform_debug.png | — |
| M13 | Motion | our team | Rejouer, numbers, window | — | All play; sample figures labelled "(exemple)" | works | platform-12 | — |
| M14 | Consommation et marges | our team | /platform/usage | Estimates labelled | Estimated cost, "Pas de prix", margin needs the exchange rate | works | platform-08 | — |
| M15 | Fournisseurs → Tester chaque modèle | our team | — | — | "Mode test activé (AI_FAKE_PROVIDER)… les tests sont désactivés" | works | platform-07 | test mode |
| M16 | Plugins: Générer une clé | our team | click | Key | Key generated in the browser; Enregistrer / Vérifier greyed until filled | works | platform-plugins-generate-key.png | — |
| M17 | Applis (ours): switches, Nouvelle appli | our team | dialog | — | Opens (not saved) | works | platform-09 | — |
| M18 | Journal | our team | /platform/audit | Readable, who did it | Raw codes "action : platform_admin.joined…"; no actor on any line | broken → fixed 2026-11-28 (commit pending) | platform-audit-log.png | `platform/audit/page.tsx`, `messages/*.json` |
| M19 | Account menu | our team | menu | — | Mot de passe, Apparence, FR/EN, Se déconnecter | works | platform-13 | — |

## N. Studio

| # | Control | Role | Steps | Expected | Actual | Status | Evidence | Likely cause |
|---|---|---|---|---|---|---|---|---|
| N1 | Overview | our team | /studio | Figures from records | Date, 4 indicators, focus, next, quick actions | works | studio-01 | — |
| N2 | Tasks: quick add | our team | "Ajouter — Priorité moyenne" → Entrée | Kept | Kept after reload | works | studio-02 | — |
| N3 | Side panel (status, description) | our team | edit | Kept | Kept after reload | works | studio-03 | — |
| N4 | Board, History, filters, search | our team | tabs, filters | — | All work | works | studio-04/05 | — |
| N5 | Roadmap: new milestone, views | our team | Nouveau jalon | Listed | "Jalon ajouté."; month/quarter/year/list | works | studio-06 | — |
| N6 | Knowledge: new document, title and body autosave | our team | Nouveau document → type in the body | Saved | Title and body kept after reload | works | studio4.js output | — |
| N7 | Typo-tolerant, accent-tolerant search | our team | "corps redige audt" | Found | Found with its text | works | studio4.js output | — |
| N8 | Exporter a document | our team | Exporter → Markdown | File | m03-doc-audit.md | works | studio2-10b | — |
| N9 | Archiver a document | our team | ⋯ → Archiver | Reversible | "Archivé. Annuler" | works | studio2-11 | — |
| N10 | ⌘K | our team | Ctrl K | Results | Milestone and document found | works | studio-09 | — |
| N11 | Delete a task, a milestone, a document | our team | panel ⋯ → Supprimer | Styled confirmation like the rest of the product | Works, but asks with the browser's own grey "confirm" box | works → improved 2026-11-28 (commit pending) | studio-delete-task.png, studiodel2.js output | minor: `window.confirm` in `src/modules/studio/ui/panel.tsx` and the document page |

## O. Access spot checks

| # | Control | Role | Steps | Expected | Actual | Status | Evidence | Likely cause |
|---|---|---|---|---|---|---|---|---|
| O1 | Restricted client's conversation, export, attachment | employee without access | direct URLs / API | Refused | 404 everywhere | works | access.js output | — |
| O2 | Same as our team | our team | direct URLs / API | Refused | 403 / 404 / redirect | works | access.js output | — |
| O3 | Restricted memory space page | employee without access | /memory/<id> | 404 | "Page introuvable" shown but HTTP 200 | broken → fixed 2026-11-28 (commit pending) | access2.js output | `memory/[spaceId]/page.tsx` |

## P. Phone (390×844)

| # | Control | Role | Steps | Expected | Actual | Status | Evidence | Likely cause |
|---|---|---|---|---|---|---|---|---|
| P1 | Menu button and navigation | employee | ☰ → Applis | Menu closes, page opens | Yes | works | mobile-01-menu-open.png | — |
| P2 | Chat on touch: send, answer actions | employee | tap | Visible actions | Answer and question actions visible | works (fake AI) | mobile-02/03 | — |
| P3 | Model picker, "+", Hide menu, transfer dialog | employee | tap | Fit the screen | All fit (dialog 358 px wide) | works | mobile-04/05/06 | — |
| P4 | 36 main pages (customers, administration, our console, Studio) | Owner, our team | load at 390 px | No sideways scroll | 32 fit (a client page is 1 px wider, invisible) | works | crawl-mob-*.json | — |
| P5 | Horizontal scroll | Owner, our team | /admin/usage, /admin/agents, /platform/health, /platform/plugins | No sideways scroll | 490 / 424 / 478 / 573 px wide | broken → fixed 2026-11-28 (commit pending) | overflow-_admin_usage.png etc. | see problem 6 |

## Q. Silent errors (network cut while acting)

| # | Control | Role | Steps | Expected | Actual | Status | Evidence | Likely cause |
|---|---|---|---|---|---|---|---|---|
| Q1 | First message of a new conversation | Owner | /chat → type → offline → Envoyer | "Réessayez" message | Nothing; text stays; uncaught `TypeError: Failed to fetch` | broken (silent) → fixed 2026-11-28 (commit pending) | offline-01-send-message-while-offline.png | `chat-view.tsx` `ensureConversation()` |
| Q1b | Message in an existing conversation | Owner | offline → Envoyer | "Réessayez" message | "Une erreur s'est produite. Votre message n'a pas été perdu : réessayez." | works | offline-existing-conversation-send.png | — |
| Q2 | Rename a conversation (sidebar) | Owner | offline → Renommer | Error, old title back | New title shown, no error; lost after reload | broken (silent) → fixed 2026-11-28 (commit pending) | offline-05-…png, offline-09 | `chat-sidebar.tsx` |
| Q3 | Star an app | Owner | offline → ☆ | Error | Star shown; lost after reload | broken (silent) → fixed 2026-11-28 (commit pending) | offline-07-…png, offline-09 | `apps-browser.tsx` |
| Q4 | New client | Owner | offline → Créer le client | Error in the dialog | Whole screen "Un problème est survenu"; name lost | broken (silent) → fixed 2026-11-28 (commit pending) | offline-02-new-client-while-offline.png | no try/catch → `src/app/error.tsx` |
| Q5 | Profile save | Owner | offline → Enregistrer | Error in the form | Whole screen replaced | broken (silent) → fixed 2026-11-28 (commit pending) | offline-03-… | same |
| Q6 | Memory entry | Owner | offline → Enregistrer | Error in the dialog | Whole screen replaced; text lost | broken (silent) → fixed 2026-11-28 (commit pending) | offline-04-… | same |
| Q7 | Hide settings | Owner | offline → Enregistrer | Error | Whole screen replaced; setting not saved | broken (silent) → fixed 2026-11-28 (commit pending) | offline-06-… | same |
| Q8 | Navigate while offline | Owner | click a menu link | Browser offline page | Browser's offline page (expected without an offline mode) | works | offline-08-… | — |

(Server-side failures are generally well handled: provider errors, quotas and permission refusals all show clear French messages — B10, B30, F6.)

## R. Fake, demo and placeholder content

Code paths reachable in production were searched for "demo/démo", "fake", "mock", "placeholder", "lorem", "TODO", "Coming soon/Bientôt" and sample numbers.

| Where | What | Verdict |
|---|---|---|
| Every AI answer, image, avatar, dictation, embeddings | Simulated only when `AI_FAKE_PROVIDER=true`; always labelled ("[TEST]", "Mode test…", "Avatar de démonstration", "dictée de démonstration (mode test)") | legitimate (test mode, clearly labelled) |
| "Bientôt" | Avatar "photo telle quelle", video apps (until the worker is hosted), plugins not set up, HubSpot, 6 workflow steps, tutorial video, admin agents not yet built | legitimate (clearly marked, never clickable) |
| Our console Motion page | Charts "Crédits par jour (exemple)", "Demandes par semaine (exemple)" | legitimate (labelled examples, our team only) |
| Our console Aperçu | "gérant et employée de démo" of our fictional company "Démo — vérification" | legitimate (by design, §11) |
| Offer "Démo / Demo" | From `supabase/seed.sql` (local only) | environment, not production |
| Studio indicators | Counted from records; nothing invented | legitimate |
| Usage and margins | Provider figures; costs labelled "Estimation"; model prices are placeholders (documented) | legitimate (labelled) |
| Aperçu "Tout est bon · 0 sur 0 écrans" | Green status for an empty check | **misleading** (problem 9) |
| Three labels in the running build | "Agents et outils (bientôt)", Meeting Minutes "audio", Plugins "chat" | **misleading** (fixed in HEAD, problem 8) |
| `TODO`, `lorem`, `mock` | None in application code | clean |
| Missing translations | No `MISSING_MESSAGE` on any page; fr.json and en.json have the same 3,458 keys | clean (except the untranslated journal codes, problem 7) |

## S. Not tested, not built, and why

| Item | Why |
|---|---|
| Real answers from ChatGPT, Claude, Gemini; real transcription; real embeddings | Test environment (`AI_FAKE_PROVIDER=true`); STATUS also records the OpenAI account as out of credit and no Claude/Gemini keys. |
| Google sign-in | Needs a Google OAuth client (button hidden). |
| Plugins connections (Google, Microsoft, Slack, Notion, Canva) and workflow actions on them | No provider app registered, `INTEGRATIONS_ENCRYPTION_KEY` unset. |
| Versions "Lancer", Aperçu "Vérifier maintenant", Debug | GitHub not linked (`GITHUB_RELEASE_TOKEN`, Claude Code key). |
| Workflow schedules | No clock (cron) locally ("Horloge des workflows : En retard"). |
| Video rendering in production | Render worker not hosted (works locally, H8). |
| Plan assignment from the company list, editing model prices, editing offers, saving our own apps, toggling the platform switches | Not changed to avoid disturbing the shared local data used by parallel missions (covered by e2e `launch.spec.ts`, `consoles.spec.ts`). |
| Drag and drop (tasks, roadmap dates), Manager role, the per-memory model allow-list, "Ne pas alimenter la mémoire" | Not exercised in this pass (drag and drop is covered by `studio.spec.ts`). |
| Support access by consent (§11), team memory, account deletion | Not built (STATUS: not started); no UI pretends otherwise. |
| Production sign-up rule (invitation only) | Local database has `open_signup = true` for the tests. |
| Light mode by depth (Mission 27, commit 2fc1619) and other changes after 21:05 | Not in the running build. |
