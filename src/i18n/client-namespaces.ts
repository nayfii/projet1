/**
 * The message namespaces (messages/*.json) that client components use, per part of the app. Each part's
 * layout gives its client components only these (`clientMessages`, src/i18n/client-messages.ts), instead of
 * the whole catalogue in every page's HTML (PERFORMANCE_BASELINE §4 item 7: 212 KB of `fr.json` in each
 * page before). A nested provider replaces its parent's messages, it does not add to them: each list holds
 * everything the components below that layout need.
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
  /** The member app (chat, clients, Conscience, Réunions, Applis, Plugins, Workflows, profile). */
  member: [
    "appearance",
    "apps",
    "artifacts",
    "auth",
    "avatar",
    "chat",
    "clients",
    "collaboration",
    "common",
    "confronter",
    "consciousness",
    "dataRights",
    "dictation",
    "errors",
    "exports",
    "hide",
    // The home page's "Aujourd'hui" and "Agenda et e-mails" (its other sections are server components).
    "home.apps",
    "home.today",
    "integrations",
    "knowledgeImport",
    "meetings",
    "memory",
    "password",
    "personalMemory",
    "profile",
    "quota",
    "render",
    // Deep research's dialog and progress (CHAT_PARITY 17.4), loaded with them.
    "research",
    "shell",
    "sources",
    "tools",
    "twoStep",
    "workflows",
  ],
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
