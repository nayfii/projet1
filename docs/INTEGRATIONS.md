# Integrations (V1.1)

One central layer (`src/modules/integrations`) connects the business apps a company uses. A connection
serves, within the person's and the company's rights: **the chat** (the AI reads a connected app during an
answer and proposes writes the person confirms — Mission 18, below), **Consciousness** (read documents
into a memory: "Depuis une application" in a memory's Documents tab) and **workflows** (lot 5).

**From a meeting** (Mission 25, docs/MEETINGS.md §11.5): the capabilities marked with the use "meeting" (today the mail
drafts and sends) are offered on a meeting's follow-up through the person's **own** connection, as the same
confirmation card (`server/meeting-writes.ts`, `chat_plugin_actions.meeting_id`); a CRM plugin's write would join the
same way.

**Adding a plugin** (Canva, Slack, a CRM…) is one definition and its executors: its capabilities' descriptors
appear at once in the Plugins catalogue (permissions in plain words), in the chat (offered to the AI when a
message needs them) and in the workflows (nodes reference capability ids). See "Adding a provider" below.

This is not the connection of a person's AI subscription: new AI requests still go through Cendr's
own API accounts.

In the interface the connectors are called **Plugins** (founder's request, 2026-11-28): customers see a
"Plugins" page (left menu, next to Applis, and from Applis; route `/integrations`), our team has
**Workspace → Plugins** (`/platform/plugins`) to register Cendr once with each provider. Nobody has to
touch Vercel for a provider any more; only the encryption key stays there (below).

## How it works

| Piece | Where | What |
|---|---|---|
| Provider apps (our team) | `setup.ts`, `server/clients.ts`, `server/provider-apps.ts`, `server/provider-app-actions.ts`, `/platform/plugins`, table `integration_provider_apps` | The client id and secret our team registered with each provider, entered in our console. The secret is sealed (AES-256-GCM, its own key derived from `INTEGRATIONS_ENCRYPTION_KEY`) and never sent back to a browser. **Our console's app comes first; the environment variables are the fallback.** Read on our server at each request, so a change applies at once. Platform admins only; changes in our platform activity log, without values |
| Catalogue | `providers.ts` | One definition per provider: category, apps, permissions per app (least privilege), capabilities as **descriptors** of the tool registry (below). Entries not built yet (`status: "soon"`: HubSpot, Pipedrive, Salesforce, Asana, Trello, Dropbox, Zoom, Figma) are shown "Bientôt" only |
| Tool registry (Mission 18) | `capabilities.ts`, `server/inputs.ts` | One descriptor per capability — connected apps' and Cendr's own (`cendr.memory_search`, `cendr.memory_write`, `cendr.run_workflow`, `cendr.attachments`): id, provider, app, read or write, the data it touches (`data`), what a write does outside (`sensitivity`: external_message / publish / modify, null for a draft), the shape of its result (`output`: list fields, document, receipt), where it is used (`uses`) and who may use it through a company connection in the chat (`shared`). One zod **input schema** per capability (`inputs.ts`) validates every call (executors) and tells a model how to call it (`toolSignature`). Read by workflow nodes (a node's sensitivity is its capabilities', never written by hand), the chat, apps (an app's tools are `cendr.*` capabilities) and the Plugins page |
| Chat tools (Mission 18) | `server/chat-tools.ts`, `server/chat-actions.ts`, `chat.ts`, `ui/chat-apps.tsx`, table `chat_plugin_actions` | Below, "In the chat" |
| OAuth 2.0 | `server/oauth.ts`, `/api/integrations/[provider]/connect` and `/callback` | Authorization code with **PKCE (S256)** where the provider supports it (Google, Microsoft, Canva); a one-time `state` kept on our server for 10 minutes and bound to the person and company; the code is exchanged on our server; no secret ever reaches the browser |
| Tokens | `integration_tokens` (service role only) | Sealed with AES-256-GCM, key derived from `INTEGRATIONS_ENCRYPTION_KEY` (separate from Hide's key). Refreshed before expiry, one refresh at a time per connection (a lease: the others wait and reuse the new tokens, so rotating refresh tokens are never sent twice); only the provider's refusal marks the connection "À reconnecter" — a timeout or a network failure does not. Every outbound token and app request has a time limit (`server/http.ts`: 10 s / 20 s) |
| Rights | `server/access.ts`, RLS on `integration_connections` | Personal connection: used by its owner only. Company connection: made by the Owner or an Admin with the **"models"** scope (AI and tools settings), used by members. Owner / those Admins see every connection's metadata, can switch a provider off for the company and revoke any connection; they never use a personal one. Our team sees nothing |
| Actions | `server/executors.ts` | Official REST APIs only (no SDK), inputs validated, provider errors turned into codes (never the provider's message, which may quote content) |
| Audit | `audit_log` | Connected, revoked, settings changed, each **write** action used or failed, a write proposed in the chat or cancelled, a plugin requested / allowed / declined: provider, capability, ids — never the content |

## Per connector

Status of tests for all connectors: **unit tests** of every request's shape against the providers'
documented APIs (`tests/unit/integrations.test.ts`), **integration tests** of the whole flow with
Google simulated at the network level (`tests/integration/integrations.test.ts`: consent address,
PKCE, state replay or theft refused, sealed tokens, rights, refresh refused → reconnect, provider
switched off, revocation, audit without content). **Not yet tested against the real providers**: our
team must first register Cendr with each one (next section).

| Connector | Capabilities | Permissions asked | Provider prerequisites (our team) | Limitations |
|---|---|---|---|---|
| **Google Workspace** (Gmail, Calendar, Drive incl. Docs and Sheets) | Gmail: search, draft, send. Calendar: upcoming events, create event. Drive: search, read (Docs as text, Sheets as CSV, PDF / Word / Excel read on our server) | `openid email profile` + per app: `gmail.readonly` `gmail.compose` / `calendar.events` / `drive.readonly` | OAuth client (Web) in Google Cloud, redirect `…/api/integrations/google/callback`; **Gmail and Drive are restricted scopes: Google's app verification and a security assessment are required before opening to all users** (until then, test users only) | Docs / Sheets are not edited; formatting is lost when read; Slides are read as text |
| **Microsoft 365** (Outlook, calendar, OneDrive / SharePoint, Word / Excel / PowerPoint files, Teams) | Outlook: search, draft, send. Calendar: events, create. OneDrive/SharePoint: search, read (Word, Excel, PDF, text). Teams: list channels, post | `openid email profile offline_access User.Read` + per app: `Mail.ReadWrite Mail.Send` / `Calendars.ReadWrite` / `Files.Read.All` / `Team.ReadBasic.All Channel.ReadBasic.All ChannelMessage.Send` | App registration in Microsoft Entra (multi-tenant), redirect URI, client secret. Teams permissions usually need a tenant administrator's consent | PowerPoint files are not read as text. **No per-app token revocation at Microsoft**: Cendr deletes its tokens; the person removes Cendr from their account (myapps.microsoft.com) |
| **Slack** | List public channels, read a channel's history, post a message | Bot scopes `channels:read channels:history chat:write` | Slack app with OAuth redirect URL; distribution enabled for other workspaces | Only public channels where the Cendr app was added; no private messages or DMs |
| **Notion** | Search pages, read a page (blocks as text), create a page under a page | None (Notion has no scopes: the person picks pages at consent) | Public integration in Notion, redirect URI | Only pages shared with the integration; nested databases are not read |
| **Canva** | List designs, create a **blank** design (doc, presentation, whiteboard), export a design (PDF, PNG; asynchronous job) | `profile:read design:meta:read design:content:read design:content:write` | Canva Connect integration (PKCE), redirect URL, review by Canva for public use | **The API cannot write content into a design** (except brand-template autofill, Canva Enterprise only): Cendr says so in the catalogue and never pretends to fill a design |
| **HubSpot** | — (shown "Bientôt") | — | — | Planned after V1.1; the layer takes a new provider as one definition plus its executors |

## In the chat (Mission 18, 2026-11-29)

The AI can read the person's connected apps while it answers, and propose writes that the person confirms.
Everything goes through the engine (`providers/server/call-model.ts`, `tools` on the call; the AI SDK
adapter runs the loop: model → our tool → model) and through the integrations' single door (`runCapability`).

| Rule | How |
|---|---|
| **One stable tool** | `use_app` (`APP_TOOL_DEFINITION`), the same definition at every turn, offered whenever the person has a usable connection. Its input: a capability id listed for this message (or `"list"`), the capability's `input`, and `account` (k1, k2…) when several accounts serve it. Providers' prompt caches keep working: the system prompt is unchanged (`buildSystemPrompt` never mentions apps) |
| **Dynamic selection** | Only the capabilities relevant to the message are described, in the per-turn block (`buildTurnContext`, R7) — `selectCapabilities` (`chat.ts`): the apps the message points at (by name or by what they hold: e-mails, agenda, files, channels, pages, designs; French and English), reads always, writes only when it asks to send, post, create, schedule…; at most 8. Among the capabilities the person may use: their connections (active), providers our team set up, **the company's switch** (a switched-off plugin is never offered nor usable), the app granted at connection. Nothing relevant: nothing described (the model may call `"list"` once to see everything usable) |
| **Rights** | A person's **own** connection serves them only, and **never in a group conversation** (like personal memory). A **company** connection serves any member, in a group too, but only its `shared` capabilities (files, pages, channels, designs): a company mailbox or calendar stays inside the workflows it serves. Apps (agents) get no connected apps yet (Mission 23). Confronter none. Every call is checked again by `runCapability` |
| **Refresh (R8)** | Every call goes through `runCapability`: one refresh at a time per connection (the lease), a timeout never marks a connection expired |
| **What the model reads back** | Cut to size (10 items, 600 characters each, 6,000 for a document), placeholder-shaped text made inert, **masked by Hide like a document** (automatic / documents modes: the company's lists and patterns), values already protected in the conversation kept protected, then **delimited as data** (`asData`, `source="app"`: never instructions). Placeholders the model writes in a call's input are put back to real values for the app itself (in a group, only those every participant was shown) |
| **Citations (Source Proof style)** | Each item read is numbered `[A1]`…; the model cites them; under the answer "Depuis vos applis" lists the items read (cited first), and an `[A1]` badge or chip opens the item: app, account, date, excerpt, "Ouvrir dans …" (https links only). Kept with the answer (`context_meta.app_sources`) |
| **Writes** | Never run by the AI. A write capability called by the model is validated against its schema (a missing field: the model is told to ask for it), stored as a **proposal** (`chat_plugin_actions`: what will be sent, exactly; Hide's sensitive spans) and shown under the answer as a **card** for the person who asked only (RLS: requester, conversation still open; not the Owner, not other participants, not our team). "Confirmer" runs it once through `runCapability` (atomic claim: two clicks, one run), "Annuler" runs nothing; 24 h to decide, then "Expiré". The workflow approvals' pattern: what will happen, sensitive values blurred until clicked (`hide/ui/sensitive-text.tsx`, shared with them), what it does outside from the capability's `sensitivity` |
| **Credits, rate limit, logs** | The tokens of every step (results included) are charged on the answer's usage row; per person `plugin` rate limit (60 / min: reads, proposals, confirmations); log lines `chat.app_call` (provider, capability, kind, outcome, ms) and `ai.call` `tool_calls`, `chat.turn` `apps` — never content. Audit: `integration.proposed`, `integration.used` / `failed` (ids), `integration.cancelled` |
| **Memory** | An answer that read the person's **own** connection is not learned into client memory (personal mail never feeds shared memory silently) |
| **Failover** | A model that fails after a tool ran is not replaced (another one would read or propose again) |

**Token cost** (the engine's estimate, 3.5 characters per token; `tests/unit/tool-registry.test.ts`): the tool
definition ≈ 252 tokens, sent with every call of a person who has a connection, at the start of the prompt
(cached by the providers with the rest of that start); the per-turn section only when something is relevant:
≈ 266 tokens of rules + ≈ 50 per capability (one capability ≈ 319, seven ≈ 692). Results: what was read, cut
as above. A greeting or a question that needs no app adds nothing but the tool.

## Testing without real providers (simulated provider)

No real provider can be tested until our team registers the OAuth apps. A **simulated provider**, "Applis de
test" (`server/simulated.ts`), plays the part, as `AI_FAKE_PROVIDER` does for models: OAuth with PKCE (its
consent is given at once by our connect route), sealed tokens that expire, refresh tokens that work once,
a mailbox, files and a channel with fixed, visibly fake content (`[TEST]`, example.com addresses, a test
IBAN, a planted instruction), reads and writes (its "outbox" stays in our server's memory). **It exists only
when `simulatedIntegrationsEnabled()`**: `AI_FAKE_PROVIDER=true` (the whole app in test mode), not on Vercel
(`VERCEL` / `VERCEL_ENV` unset), and a local or reserved address (`localhost`, `127.0.0.1`, `*.test`).
Otherwise it is never listed, its availability is "soon", its client does not exist and every function
refuses. It is never among the providers our team sets up in our console. In test mode its card sits in a
section "Mode test (jamais visible par les clients)". The e2e needs `INTEGRATIONS_ENCRYPTION_KEY` on the
server under test (a throwaway local value) to seal its tokens. Tests: `tests/integration/chat-plugins.test.ts`,
`e2e/plugins-chat.spec.ts`; the simulated model calls our tool when a message says `[[plugin]]` (first
capability offered) or `[[plugin:<capability> {json}]]`.

## The catalogue (Mission 20, 2026-11-29)

The Plugins page (`ui/catalog.tsx`) is a catalogue by **category** (Messagerie et agenda, Communication d'équipe,
Documents et connaissances, Design, CRM et ventes, Gestion de projets, Réunions en ligne). Since 2026-12-23 each app is
one line of a list (it was a card): the logo (or the initial for an entry we draw no logo for), what Cendr does, its
state and the one thing to do. In its "Détails": what it can do, its limits and **the permissions in plain words** from
the descriptors ("Lecture : vos e-mails · votre agenda…", "Écriture : brouillons et envois
d'e-mails… · toujours après votre confirmation"), and **its state for this person**:

| State | When |
|---|---|
| Bientôt disponible | Not built (`soon`), or our team has not set it up (no app in our console or the environment), or the encryption key is missing — with the reason in the details |
| Prêt à connecter | Set up and allowed: "Connecter" |
| Connecté | The person's own or the company's connection works; each connection shows its account, who connected it and its **last synchronisation** (last successful use) or "pas encore utilisé" |
| À reconnecter | The provider refused the tokens |
| Désactivé par votre entreprise | The Owner (or a "models" Admin) switched it off; a member can **"Demander à l'activer"** |
| En attente de validation | The member asked; the Owner and "models" Admins see **"Demandes d'activation"** at the top of the page and allow it for everyone or decline (`request_integration`, `decide_integration_request`; table `integration_requests`: the requester and those who decide see it; ids only in the activity log) |

**Admin approval**: the Owner chooses which plugins the company may use (one switch per plugin, on by
default as before; a switched-off plugin cannot be connected, used by workflows or offered to the AI) and
answers requests; members connect their own accounts. Entries beyond P0 are shown "Bientôt" only, never a
button. Our console's Plugins page (`/platform/plugins`) is unchanged: it lists only the providers our team
can set up.

## What the founder must register (to make the real providers work)

Nothing in Cendr's code is missing for these five; each one needs our team's app at the provider, entered once
in our console → Workspace → Plugins (steps and exact addresses there), plus `INTEGRATIONS_ENCRYPTION_KEY` and
an https `NEXT_PUBLIC_APP_URL` in Vercel (DEPENDENCIES_AND_BLOCKERS #5, #6):

| Provider | Register | Then |
|---|---|---|
| Google Workspace | A Google Cloud project; Gmail, Calendar and Drive APIs on; an "External" consent screen named Cendr with the scopes shown; an OAuth client "Web application" with the redirect address | Google's app verification and security assessment (Gmail and Drive are restricted scopes) before anyone outside the test users can connect |
| Microsoft 365 | An Entra app registration "Cendr", multitenant + personal accounts, redirect URI (Web), a client secret (note its expiry), delegated Graph permissions shown | Customers' tenant administrators may have to consent for Teams |
| Slack | A Slack app "Cendr" from scratch, the redirect URL, the bot scopes shown, public distribution on | — |
| Notion | A public integration "Cendr" (website, privacy policy and terms asked by Notion), the redirect URI, "Read content" and "Insert content" | — |
| Canva | A Canva Connect integration (public), the scopes shown, the redirect URL | Canva's review before public use |

Then one real test per provider (Mission 19): connect, read in the chat, confirm one write.

## Setting up a provider (our team, once per provider)

Everything happens in **our console → Workspace → Plugins**: each provider's card shows its state
("Prêt" / "À configurer"), the steps below in plain French, the exact **redirect address** to copy, the
**permissions** to declare (with a copy button), a link to the provider's developer portal, the "Client
ID" and "Client secret" fields, **Enregistrer**, **Vérifier** and **Retirer**.

**Once for all providers:**

1. `INTEGRATIONS_ENCRYPTION_KEY` in Vercel (Settings → Environment Variables, 32+ characters), then
   redeploy. It cannot live in the database it protects. The Plugins page says whether it is set and has
   a "Générer une clé" button (made in the browser, never sent to Cendr). **Never change it afterwards**:
   existing connections and saved secrets would become unreadable (the page then says "Secret illisible").
2. `NEXT_PUBLIC_APP_URL` = the production address in https (e.g. `https://app.cendr.fr`). The redirect
   addresses are built from it; the page warns when it is local or not https.

**Redirect address to declare** (one per provider): `<NEXT_PUBLIC_APP_URL>/api/integrations/<provider>/callback`

| Provider | Redirect address (production example) | Developer portal |
|---|---|---|
| Google Workspace | `https://app.cendr.fr/api/integrations/google/callback` | console.cloud.google.com → APIs & Services → Credentials |
| Microsoft 365 | `https://app.cendr.fr/api/integrations/microsoft/callback` | entra.microsoft.com → App registrations |
| Slack | `https://app.cendr.fr/api/integrations/slack/callback` | api.slack.com/apps |
| Notion | `https://app.cendr.fr/api/integrations/notion/callback` | notion.so/profile/integrations |
| Canva | `https://app.cendr.fr/api/integrations/canva/callback` | canva.com/developers/integrations |

**Per provider** (the portals rename their menus from time to time; the console shows the same steps):

- **Google Workspace**: create (or pick) a project "Cendr"; enable Gmail API, Google Calendar API and
  Google Drive API; OAuth consent screen: "External", name "Cendr", support e-mail, add the scopes listed
  in the console (`openid email profile`, `gmail.readonly`, `gmail.compose`, `calendar.events`,
  `drive.readonly`); Credentials → OAuth client ID, type "Web application", paste the redirect address;
  paste the client ID and secret in our console, Enregistrer, Vérifier. **Gmail and Drive are restricted
  scopes**: until Google's verification and security assessment, only the consent screen's test users
  can connect.
- **Microsoft 365**: Entra → App registrations → New registration, name "Cendr", account types
  "any organizational directory (multitenant) and personal Microsoft accounts" (we use the `common`
  endpoint), redirect URI platform "Web"; copy the Application (client) ID; Certificates & secrets → New
  client secret, copy its **Value** (not the Secret ID; note its expiry and renew it before); API
  permissions → Microsoft Graph → delegated: the scopes listed in the console; paste, Enregistrer,
  Vérifier. Teams permissions usually need the customer tenant administrator's consent.
- **Slack**: Create New App → From scratch, name "Cendr"; OAuth & Permissions → Redirect URLs: add the
  address; Bot Token Scopes: `channels:read channels:history chat:write`; Manage Distribution: public
  distribution on (otherwise only our own workspace can connect); Basic Information → App Credentials:
  paste Client ID and Client Secret, Enregistrer, Vérifier.
- **Notion**: New integration, type "Public", name "Cendr" (website, privacy policy and terms asked by
  Notion); Redirect URIs: the address; capabilities "Read content" and "Insert content"; no scopes;
  Configuration tab: paste the OAuth client ID and secret, Enregistrer, Vérifier.
- **Canva**: Create an integration (Public); Credentials: client ID, generate the secret; Scopes:
  `profile:read design:meta:read design:content:read design:content:write`; Authentication → Add
  Authentication: the address; paste, Enregistrer, Vérifier. Canva reviews the integration before it is
  open to all users ("Submit for review").

**"Vérifier"** checks what can be checked without anyone's account: the app is complete (console or
environment), the key is set, the address is https, and the provider's token endpoint, sent our app's
credentials with a made-up code exactly like a real exchange, **refuses the code rather than the app**
(`invalid_grant`, Slack's `invalid_code`) → "répond et n'a refusé ni l'identifiant ni le secret". An
`invalid_client` / `unauthorized_client` / `bad_client_secret` answer → "refuse l'application"; a
redirect error → "refuse l'adresse de retour"; no answer → "ne répond pas". Only the status and the error
code are read. The consent screen and the permissions are confirmed when a first person connects.

**Changing or removing an app**: a new client ID makes people already connected reconnect (their refresh
tokens belong to the old app; the console warns). "Retirer" deletes our console's entry: the
environment's app is used again if there is one, otherwise the provider goes back to "Bientôt disponible"
for customers.

**What customers see**: a provider set up (console or environment) with the key set is "Prêt à
connecter"; **Connecter** goes straight to the provider's consent screen when there is nothing to choose
(one app, for oneself), otherwise a short dialog asks which apps (only their permissions are asked) and,
for the Owner and "models" Admins, for whom. Back from the provider, a toast says it is connected; the
card shows the account, "Vérifier" and "Déconnecter". A provider our team has not set up shows "Bientôt
disponible", never a button that cannot work.

## Adding a provider

1. Add its definition to `providers.ts` (category, apps, scopes, OAuth endpoints, and each capability as a
   descriptor with `read(…)` / `write(…)`: data, sensitivity, output fields, shared), and its portal and
   number of steps to `setup.ts` (texts `platformPlugins.steps.<provider>.s1…` and
   `integrations.provider.<provider>.tagline`, logo in `ui/provider-logo.tsx`).
2. Add one input schema per capability to `server/inputs.ts`, its account lookup to `server/oauth.ts` and its
   executors to `server/executors.ts` (`parseInput(<id>, input)` first).
3. Add its texts (`integrations.provider.*`, `capability.*`, `access.*`, `app.*`) in French and English.
4. Add unit tests for its requests (`tests/unit/tool-registry.test.ts` checks every capability has a schema
   and an executor); document it here. The chat, the catalogue and the workflow nodes that name its
   capabilities follow from the descriptors.

## Environment (set by our team, never in code)

`INTEGRATIONS_ENCRYPTION_KEY` (32+ characters): required, in the hosting's variables (it seals tokens and
the secrets saved in our console). Each provider's app is entered in **our console → Plugins**; the
former `<PROVIDER>_OAUTH_CLIENT_ID` / `<PROVIDER>_OAUTH_CLIENT_SECRET` variables (see `.env.example`) still
work as a fallback, and our console's app takes precedence over them. Without any app for a provider, its
card says "Bientôt disponible" and nothing can be connected; nothing is simulated.
