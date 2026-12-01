/**
 * The message namespaces (messages/*.json) that client components use, per part of the app. Each part's
 * layout gives its client components only these (`clientMessages`, src/i18n/client-messages.ts), instead of
 * the whole catalogue in every page's HTML (PERFORMANCE_BASELINE §4 item 7: 212 KB of `fr.json` in each
 * page before). A nested provider replaces its parent's messages, it does not add to them: each list holds
 * everything the components below that layout need.
 *
 * Except a few parts of the member app ("member/home", "member/memory", "member/profile"; PERFORMANCE_BASELINE
 * §7.25): they add their own namespaces to the member layout's (`MessagesScope`, src/i18n/messages-scope.tsx, in
 * the part's layout; the home's in its page) instead of the layout carrying them on every page. Only namespaces the
 * chat does not use are split off this way: a part's messages travel again with each visit to that part from
 * another one, and the chat (entered from everywhere, with the largest list) keeps its messages in the frame, sent
 * once. A part's list never repeats its frame's namespaces.
 *
 * A dotted name gives one part of a namespace ("studio.spaces"). `tests/unit/client-messages.test.ts`
 * follows every page's imports and fails when a client component uses a namespace its part does not
 * give (it would show a missing translation), or when a part gives one nobody uses.
 */
export const CLIENT_NAMESPACES = {
  /** The root layout's own client components (notifications) and the error page. */
  root: ["system"],
  /** Sign-in, password, invitation, two-step and "suspended" screens (the sign-in frame). */
  auth: ["auth", "errors", "invite", "password", "shell", "twoStep"],
  /** The member app (its menu, chat, clients, Réunions, Applis, Plugins, Workflows), except what the parts below add. */
  member: [
    "apps",
    "artifacts",
    "chat",
    "clients",
    "collaboration",
    "common",
    "confronter",
    "consciousness",
    "dictation",
    "errors",
    "exports",
    "hide",
    "integrations",
    "meetings",
    "memory",
    "quota",
    "render",
    // Deep research's dialog and progress (CHAT_PARITY 17.4), loaded with them.
    "research",
    "sources",
    "tools",
    "workflows",
  ],
  /** The home page's "Aujourd'hui" and "Agenda et e-mails" (its other sections are server components). */
  "member/home": ["home.apps", "home.today"],
  /** Conscience: the knowledge import ("Enrichir mes connaissances"). */
  "member/memory": ["knowledgeImport"],
  /** The profile: appearance, avatar, password, two-step sign-in, personal memory, the person's data. */
  "member/profile": ["appearance", "auth", "avatar", "dataRights", "password", "personalMemory", "profile", "shell", "twoStep"],
  /** The company administration. */
  admin: [
    "activity",
    "aiFeatures",
    "chat",
    "clients",
    "common",
    "company",
    "dataRights",
    "errors",
    "hide",
    "hideAdmin",
    // The kinds of meeting, named in the Meeting Minutes app's adaptations (Mission 25).
    "meetings.type",
    "members",
    "modelSettings",
    "permissions",
    "quotas",
    "roles",
    "scopes",
    "tools",
  ],
  /** Onboarding (the first steps of a new company). */
  onboarding: ["auth", "avatar", "clients", "common", "company", "errors", "knowledgeImport", "members", "memory", "onboarding", "password", "profile", "scopes", "shell"],
  /** Our console (Workspace). */
  platform: [
    "appearance",
    "auth",
    "chat",
    "common",
    "errors",
    "members",
    "motionPreview",
    "password",
    "platform",
    "platformApps",
    "platformHealth",
    "platformModels",
    "platformPlugins",
    "platformReleases",
    "platformTeam",
    "platformUsage",
    "scopes",
    "studio.spaces",
    "tools",
    "twoStep",
  ],
  /** Studio (our team's space). */
  studio: ["common", "exports", "studio"],
} as const satisfies Record<string, readonly string[]>;

export type ClientArea = keyof typeof CLIENT_NAMESPACES;

/** The part whose messages a part adds to ("member/home" → "member"), or none for a part with its own provider. */
export const parentArea = (area: ClientArea): ClientArea | null => (area.includes("/") ? (area.split("/")[0] as ClientArea) : null);

type Messages = { [key: string]: string | Messages };

/** The parts of `all` named by `paths` ("chat", "studio.spaces"), in the same nesting. */
export function pickMessages(all: Messages, paths: readonly string[]): Messages {
  const out: Messages = {};
  for (const path of paths) {
    const keys = path.split(".");
    let source: string | Messages | undefined = all;
    for (const key of keys) source = typeof source === "object" ? source[key] : undefined;
    if (source === undefined) continue;
    let target = out;
    for (const key of keys.slice(0, -1)) {
      const next: string | Messages | undefined = target[key];
      target = (typeof next === "object" ? next : (target[key] = {})) as Messages;
    }
    target[keys[keys.length - 1]] = source;
  }
  return out;
}
