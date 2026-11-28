# Integrations (V1.1)

One central layer (`src/modules/integrations`) connects the business apps a company uses. A connection
serves, within the person's and the company's rights: **the chat and Consciousness** (read documents
into a memory: "Depuis une application" in a memory's Documents tab) and **workflows** (lot 5).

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
| Catalogue | `providers.ts` | One definition per provider: apps, permissions per app (least privilege), capabilities (read / write, used by chat, Conscience or workflows) |
| OAuth 2.0 | `server/oauth.ts`, `/api/integrations/[provider]/connect` and `/callback` | Authorization code with **PKCE (S256)** where the provider supports it (Google, Microsoft, Canva); a one-time `state` kept on our server for 10 minutes and bound to the person and company; the code is exchanged on our server; no secret ever reaches the browser |
| Tokens | `integration_tokens` (service role only) | Sealed with AES-256-GCM, key derived from `INTEGRATIONS_ENCRYPTION_KEY` (separate from Hide's key). Refreshed before expiry, one refresh at a time per connection (a lease: the others wait and reuse the new tokens, so rotating refresh tokens are never sent twice); only the provider's refusal marks the connection "À reconnecter" — a timeout or a network failure does not. Every outbound token and app request has a time limit (`server/http.ts`: 10 s / 20 s) |
| Rights | `server/access.ts`, RLS on `integration_connections` | Personal connection: used by its owner only. Company connection: made by the Owner or an Admin with the **"models"** scope (AI and tools settings), used by members. Owner / those Admins see every connection's metadata, can switch a provider off for the company and revoke any connection; they never use a personal one. Our team sees nothing |
| Actions | `server/executors.ts` | Official REST APIs only (no SDK), inputs validated, provider errors turned into codes (never the provider's message, which may quote content) |
| Audit | `audit_log` | Connected, revoked, settings changed, each **write** action used or failed: provider, capability, ids — never the content |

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

1. Add its definition to `providers.ts` (apps, scopes, capabilities, OAuth endpoints), and its portal
   and number of steps to `setup.ts` (texts `platformPlugins.steps.<provider>.s1…` and
   `integrations.provider.<provider>.tagline`, logo in `ui/provider-logo.tsx`).
2. Add its account lookup to `server/oauth.ts` and its capabilities to `server/executors.ts`.
3. Add its texts (`integrations.provider.*`, `capability.*`, `access.*`) in French and English.
4. Add unit tests for its requests; document it here.

## Environment (set by our team, never in code)

`INTEGRATIONS_ENCRYPTION_KEY` (32+ characters): required, in the hosting's variables (it seals tokens and
the secrets saved in our console). Each provider's app is entered in **our console → Plugins**; the
former `<PROVIDER>_OAUTH_CLIENT_ID` / `<PROVIDER>_OAUTH_CLIENT_SECRET` variables (see `.env.example`) still
work as a fallback, and our console's app takes precedence over them. Without any app for a provider, its
card says "Bientôt disponible" and nothing can be connected; nothing is simulated.
