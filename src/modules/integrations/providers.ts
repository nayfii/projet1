/**
 * The integrations catalogue (CLAUDE.md §12): one definition per provider, used by the catalogue screen,
 * the OAuth flow, the actions, the workflows and the chat. No secret here: each provider's app (client id
 * and secret) is entered by our team in our console (Workspace → Plugins, sealed in the database), with
 * the environment as a fallback (see `.env.example` and server/clients.ts).
 *
 * Permissions are asked per app (least privilege): connecting Google Calendar alone never asks for Gmail.
 * Every capability listed is implemented against the provider's official API (server/executors.ts);
 * what an API does not allow is stated as a limitation, never simulated.
 *
 * Each capability is a **descriptor** of the one tool registry (Mission 18, `capabilities.ts`): what it
 * reads or changes, read or write, what a write does outside (`sensitivity`), what its result looks like
 * (`output`), and who may use it through a company connection in the chat (`shared`). Its input schema is
 * kept with its executor (`server/inputs.ts`), so the validation and what a model is told are one schema.
 * Workflows, the chat and the Plugins page all read these descriptors.
 */

export const PROVIDER_IDS = [
  "google",
  "microsoft",
  "slack",
  "notion",
  "canva",
  "hubspot",
  "pipedrive",
  "salesforce",
  "asana",
  "trello",
  "dropbox",
  "zoom",
  "figma",
  // Test only: a simulated provider the automated tests can connect (`server/simulated.ts`). It exists only
  // when the whole app runs in test mode on a local machine (`simulatedIntegrationsEnabled`); otherwise it is
  // never listed, never "ready" and cannot be used.
  "simulated",
] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

/** Where a capability is used; "meeting": from a meeting's page (its follow-up sent through the person's mailbox, Mission 25). */
/** `home`: the person's own mail and calendar read for their home page's briefing (Mission 26). */
export type CapabilityUse = "chat" | "memory" | "workflow" | "meeting" | "home";

/** What a write does outside Cendr (workflows say it before Play; the chat always asks before any write). */
export type Sensitivity = "external_message" | "publish" | "modify";

/** What a capability reads or changes, named in plain words on the Plugins page (`integrations.data.*`). */
export type DataKind = "email" | "calendar" | "files" | "messages" | "pages" | "designs" | "memory" | "workflows" | "conversations";

/**
 * The shape of a capability's result, so the chat can quote it and cite it without knowing each provider:
 * a list of items (the fields of each item that hold its title, date, text, link and id), one document
 * (`name` + `text`), or the receipt of a write (`id`, `link`).
 */
export type CapabilityOutput =
  | { kind: "list"; title: string; date?: string; text?: string; meta?: string; link?: string; id?: string }
  | { kind: "document" }
  | { kind: "receipt" };

export type Capability = {
  id: string;
  app: string;
  kind: "read" | "write";
  /** Where Cendr uses it. */
  uses: CapabilityUse[];
  data: DataKind;
  /** Writes that reach people or change data elsewhere; null for reads and for writes that send nothing (a draft). */
  sensitivity: Sensitivity | null;
  output: CapabilityOutput;
  /**
   * In the chat, a company connection (made by the Owner for everyone) may serve it to any member. False:
   * only the person's own connection — a company mailbox or calendar stays inside the workflows it serves.
   */
  shared: boolean;
};

export type IntegrationApp = { id: string; scopes: string[] };

export type OAuthConfig = {
  authorizeUrl: string;
  tokenUrl: string;
  revokeUrl?: string;
  pkce: boolean;
  /** How the client authenticates at the token endpoint. */
  clientAuth: "body" | "basic";
  tokenBody: "form" | "json";
  scopeSeparator: " " | ",";
  /** The authorize parameter the scopes go in (Slack's bot scopes: "scope"). */
  scopeParam: "scope" | "user_scope" | null;
  extraParams?: Record<string, string>;
};

/** The catalogue's sections (Plugins page). */
export const PLUGIN_CATEGORIES = ["mail_calendar", "communication", "documents", "design", "crm", "projects", "meetings", "test"] as const;
export type PluginCategory = (typeof PLUGIN_CATEGORIES)[number];

export type ProviderDef = {
  id: ProviderId;
  name: string;
  /** "soon": shown "Bientôt" only (nothing built). "test": the simulated provider of the automated tests. */
  status: "available" | "soon" | "test";
  category: PluginCategory;
  /** Environment variables that may hold the OAuth client (fallback: our console's Plugins page comes first); null: none read. */
  env: { clientId: string; clientSecret: string } | null;
  oauth: OAuthConfig | null;
  baseScopes: string[];
  apps: IntegrationApp[];
  capabilities: Capability[];
};

// Descriptor helpers: a read never has a sensitivity; a write says what it does outside (or null: a draft).
const read = (id: string, app: string, uses: CapabilityUse[], data: DataKind, output: CapabilityOutput, shared: boolean): Capability => ({ id, app, kind: "read", uses, data, sensitivity: null, output, shared });
const write = (id: string, app: string, uses: CapabilityUse[], data: DataKind, sensitivity: Sensitivity | null, shared: boolean): Capability => ({ id, app, kind: "write", uses, data, sensitivity, output: { kind: "receipt" }, shared });

const MAILS: CapabilityOutput = { kind: "list", title: "subject", date: "date", text: "snippet", meta: "from", link: "link", id: "id" };
const EVENTS: CapabilityOutput = { kind: "list", title: "title", date: "start", link: "link", id: "id" };
const FILES: CapabilityOutput = { kind: "list", title: "name", date: "modifiedAt", meta: "kind", link: "link", id: "id" };
const DOCUMENT: CapabilityOutput = { kind: "document" };

/** A catalogue entry not built yet: shown "Bientôt" only, never a button. */
const soon = (id: ProviderId, name: string, category: PluginCategory): ProviderDef => ({
  id,
  name,
  status: "soon",
  category,
  env: null,
  oauth: null,
  baseScopes: [],
  apps: [{ id, scopes: [] }],
  capabilities: [],
});

export const PROVIDERS: Record<ProviderId, ProviderDef> = {
  google: {
    id: "google",
    name: "Google Workspace",
    status: "available",
    category: "mail_calendar",
    env: { clientId: "GOOGLE_OAUTH_CLIENT_ID", clientSecret: "GOOGLE_OAUTH_CLIENT_SECRET" },
    oauth: {
      authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
      tokenUrl: "https://oauth2.googleapis.com/token",
      revokeUrl: "https://oauth2.googleapis.com/revoke",
      pkce: true,
      clientAuth: "body",
      tokenBody: "form",
      scopeSeparator: " ",
      scopeParam: "scope",
      // A refresh token, and the consent screen each time (so a reconnection gets a new refresh token).
      extraParams: { access_type: "offline", prompt: "consent", include_granted_scopes: "true" },
    },
    baseScopes: ["openid", "email", "profile"],
    apps: [
      { id: "gmail", scopes: ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.compose"] },
      { id: "calendar", scopes: ["https://www.googleapis.com/auth/calendar.events"] },
      // Docs and Sheets are read through Drive (export as text / CSV).
      { id: "drive", scopes: ["https://www.googleapis.com/auth/drive.readonly"] },
    ],
    capabilities: [
      read("gmail.search", "gmail", ["chat", "workflow", "home"], "email", MAILS, false),
      write("gmail.draft", "gmail", ["chat", "workflow", "meeting"], "email", null, false),
      write("gmail.send", "gmail", ["chat", "workflow", "meeting"], "email", "external_message", false),
      read("calendar.events", "calendar", ["chat", "workflow", "home"], "calendar", EVENTS, false),
      write("calendar.create_event", "calendar", ["chat", "workflow"], "calendar", "external_message", false),
      read("drive.search", "drive", ["chat", "memory", "workflow"], "files", FILES, true),
      read("drive.read", "drive", ["chat", "memory", "workflow"], "files", DOCUMENT, true),
    ],
  },
  microsoft: {
    id: "microsoft",
    name: "Microsoft 365",
    status: "available",
    category: "mail_calendar",
    env: { clientId: "MICROSOFT_OAUTH_CLIENT_ID", clientSecret: "MICROSOFT_OAUTH_CLIENT_SECRET" },
    oauth: {
      authorizeUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
      tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
      pkce: true,
      clientAuth: "body",
      tokenBody: "form",
      scopeSeparator: " ",
      scopeParam: "scope",
      extraParams: { response_mode: "query", prompt: "select_account" },
    },
    baseScopes: ["openid", "email", "profile", "offline_access", "User.Read"],
    apps: [
      { id: "outlook", scopes: ["Mail.ReadWrite", "Mail.Send"] },
      { id: "outlook_calendar", scopes: ["Calendars.ReadWrite"] },
      // OneDrive and the SharePoint files the person can open; Word, Excel and PowerPoint files are files there.
      { id: "onedrive", scopes: ["Files.Read.All"] },
      { id: "teams", scopes: ["Team.ReadBasic.All", "Channel.ReadBasic.All", "ChannelMessage.Send"] },
    ],
    capabilities: [
      read("outlook.search", "outlook", ["chat", "workflow", "home"], "email", MAILS, false),
      write("outlook.draft", "outlook", ["chat", "workflow", "meeting"], "email", null, false),
      write("outlook.send", "outlook", ["chat", "workflow", "meeting"], "email", "external_message", false),
      read("outlook_calendar.events", "outlook_calendar", ["chat", "workflow", "home"], "calendar", EVENTS, false),
      write("outlook_calendar.create_event", "outlook_calendar", ["chat", "workflow"], "calendar", "external_message", false),
      read("onedrive.search", "onedrive", ["chat", "memory", "workflow"], "files", FILES, true),
      read("onedrive.read", "onedrive", ["chat", "memory", "workflow"], "files", DOCUMENT, true),
      read("teams.channels", "teams", ["chat", "workflow"], "messages", { kind: "list", title: "channel", meta: "team", id: "channelId" }, true),
      write("teams.post", "teams", ["chat", "workflow"], "messages", "publish", true),
    ],
  },
  slack: {
    id: "slack",
    name: "Slack",
    status: "available",
    category: "communication",
    env: { clientId: "SLACK_OAUTH_CLIENT_ID", clientSecret: "SLACK_OAUTH_CLIENT_SECRET" },
    oauth: {
      authorizeUrl: "https://slack.com/oauth/v2/authorize",
      tokenUrl: "https://slack.com/api/oauth.v2.access",
      revokeUrl: "https://slack.com/api/auth.revoke",
      pkce: false,
      clientAuth: "body",
      tokenBody: "form",
      scopeSeparator: ",",
      scopeParam: "scope",
    },
    baseScopes: [],
    apps: [{ id: "slack", scopes: ["channels:read", "channels:history", "chat:write"] }],
    capabilities: [
      read("slack.channels", "slack", ["chat", "workflow"], "messages", { kind: "list", title: "name", id: "id" }, true),
      read("slack.read", "slack", ["chat", "workflow"], "messages", { kind: "list", title: "user", text: "text", date: "ts", id: "ts" }, true),
      write("slack.post", "slack", ["chat", "workflow"], "messages", "publish", true),
    ],
  },
  notion: {
    id: "notion",
    name: "Notion",
    status: "available",
    category: "documents",
    env: { clientId: "NOTION_OAUTH_CLIENT_ID", clientSecret: "NOTION_OAUTH_CLIENT_SECRET" },
    oauth: {
      authorizeUrl: "https://api.notion.com/v1/oauth/authorize",
      tokenUrl: "https://api.notion.com/v1/oauth/token",
      revokeUrl: "https://api.notion.com/v1/oauth/revoke",
      pkce: false,
      clientAuth: "basic",
      tokenBody: "json",
      scopeSeparator: " ",
      // Notion has no scopes: the person picks the pages the integration may reach.
      scopeParam: null,
      extraParams: { owner: "user" },
    },
    baseScopes: [],
    apps: [{ id: "notion", scopes: [] }],
    capabilities: [
      read("notion.search", "notion", ["chat", "memory", "workflow"], "pages", FILES, true),
      read("notion.read", "notion", ["chat", "memory", "workflow"], "pages", DOCUMENT, true),
      write("notion.create_page", "notion", ["chat", "workflow"], "pages", "modify", true),
    ],
  },
  canva: {
    id: "canva",
    name: "Canva",
    status: "available",
    category: "design",
    env: { clientId: "CANVA_OAUTH_CLIENT_ID", clientSecret: "CANVA_OAUTH_CLIENT_SECRET" },
    oauth: {
      authorizeUrl: "https://www.canva.com/api/oauth/authorize",
      tokenUrl: "https://api.canva.com/rest/v1/oauth/token",
      revokeUrl: "https://api.canva.com/rest/v1/oauth/revoke",
      pkce: true,
      clientAuth: "basic",
      tokenBody: "form",
      scopeSeparator: " ",
      scopeParam: "scope",
    },
    baseScopes: ["profile:read"],
    apps: [{ id: "canva", scopes: ["design:meta:read", "design:content:read", "design:content:write"] }],
    capabilities: [
      read("canva.designs", "canva", ["chat", "workflow"], "designs", { kind: "list", title: "title", date: "updatedAt", link: "link", id: "id" }, true),
      write("canva.create", "canva", ["chat", "workflow"], "designs", null, true),
      read("canva.export", "canva", ["workflow"], "designs", { kind: "receipt" }, true),
    ],
  },
  hubspot: soon("hubspot", "HubSpot", "crm"),
  pipedrive: soon("pipedrive", "Pipedrive", "crm"),
  salesforce: soon("salesforce", "Salesforce", "crm"),
  asana: soon("asana", "Asana", "projects"),
  trello: soon("trello", "Trello", "projects"),
  dropbox: soon("dropbox", "Dropbox", "documents"),
  zoom: soon("zoom", "Zoom", "meetings"),
  figma: soon("figma", "Figma", "design"),
  simulated: {
    id: "simulated",
    name: "Applis de test",
    status: "test",
    category: "test",
    env: null,
    // Never sent anywhere: the connect route answers for this provider itself (test mode only).
    oauth: {
      authorizeUrl: "https://simulated.invalid/authorize",
      tokenUrl: "https://simulated.invalid/token",
      pkce: true,
      clientAuth: "body",
      tokenBody: "form",
      scopeSeparator: " ",
      scopeParam: "scope",
    },
    baseScopes: [],
    apps: [
      { id: "sim_mail", scopes: ["mail.read", "mail.send"] },
      { id: "sim_files", scopes: ["files.read"] },
      { id: "sim_chat", scopes: ["chat.read", "chat.write"] },
    ],
    capabilities: [
      read("sim_mail.search", "sim_mail", ["chat", "home"], "email", MAILS, false),
      write("sim_mail.send", "sim_mail", ["chat", "meeting"], "email", "external_message", false),
      read("sim_files.search", "sim_files", ["chat"], "files", FILES, true),
      read("sim_files.read", "sim_files", ["chat"], "files", DOCUMENT, true),
      read("sim_chat.channels", "sim_chat", ["chat"], "messages", { kind: "list", title: "name", id: "id" }, true),
      write("sim_chat.post", "sim_chat", ["chat"], "messages", "publish", true),
    ],
  },
};

export const PROVIDER_LIST: ProviderDef[] = PROVIDER_IDS.map((id) => PROVIDERS[id]);

export function isProviderId(value: string): value is ProviderId {
  return (PROVIDER_IDS as readonly string[]).includes(value);
}

/** The permissions asked for the chosen apps (always the base ones, then each app's), without repeats. */
export function scopesFor(provider: ProviderDef, apps: string[]): string[] {
  const chosen = provider.apps.filter((a) => apps.includes(a.id));
  return [...new Set([...provider.baseScopes, ...chosen.flatMap((a) => a.scopes)])];
}

export function capability(provider: ProviderDef, id: string): Capability | undefined {
  return provider.capabilities.find((c) => c.id === id);
}
