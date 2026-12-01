import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { logEvent } from "@/lib/log";
import type { Database } from "@/lib/supabase/database.types";
import { isAdminScope, type AdminScope, type CompanyRole } from "@/modules/organizations/scopes";

export type Membership = {
  companyId: string;
  companyName: string;
  companyStatus: "active" | "suspended";
  role: CompanyRole;
  adminScopes: AdminScope[];
  memberStatus: "active" | "deactivated";
  onboardingCompletedAt: string | null;
  /** The Owner scheduled the company's deletion for this date (Mission 07 part 2): AI and connected apps are stopped meanwhile. */
  deletionDueAt?: string | null;
};

export type AppContext = {
  user: { id: string; email: string };
  profile: {
    fullName: string | null;
    avatarUrl: string | null;
    locale: "fr" | "en" | null;
    activeCompanyId: string | null;
    /** When the person chose a password in Cendr (null: they sign in with e-mail links). */
    passwordSetAt: string | null;
  };
  memberships: Membership[];
  /** The company the user is working in right now (active member of an active company). */
  active: Membership | null;
  /** In our team and past two-step sign-in in this session (the database gives our team's powers only then). */
  isPlatformAdmin: boolean;
  /**
   * Two-step sign-in still to do in this session: "challenge" (the person has an authenticator: enter its
   * code), "setup" (in our team without one yet: set it up). Nothing else is reachable until then.
   */
  twoStep: "challenge" | "setup" | null;
};

/** `my_session_context`'s answer: the person's own profile row, `my_memberships`' rows, and whether they are in our team. */
type SessionRows = {
  profile: { full_name: string | null; avatar_url: string | null; locale: string | null; active_company_id: string | null; password_set_at: string | null } | null;
  memberships: Database["public"]["Functions"]["my_memberships"]["Returns"];
  platform: boolean;
};

/** Everything the server needs to know about the signed-in user, loaded once per request. */
export const getAppContext = cache(async (): Promise<AppContext | null> => {
  const supabase = await createClient();
  // The signed token is verified (locally when the project uses asymmetric signing keys: no round trip
  // per page). Access itself is enforced by the queries below and by RLS.
  const { data: auth } = await supabase.auth.getClaims();
  const claims = auth?.claims;
  if (!claims?.sub) return null;
  const user = { id: claims.sub, email: typeof claims.email === "string" ? claims.email : "" };

  // One request (SQL `my_session_context`, Mission 28 pass 4): the profile, the memberships (`my_memberships`) and
  // whether the person is in our team, each read as its own request read it before (docs/SECURITY.md §1).
  const { data, error } = await supabase.rpc("my_session_context");

  // The database refuses every request of a person who set up two-step sign-in until this session passed
  // it (migration 20261113000001_mfa.sql): ask for the code before anything else.
  if (error?.message === "mfa_required") {
    return {
      user: { id: user.id, email: user.email },
      profile: { fullName: null, avatarUrl: null, locale: null, activeCompanyId: null, passwordSetAt: null },
      memberships: [],
      active: null,
      isPlatformAdmin: false,
      twoStep: "challenge",
    };
  }
  // Never silent: a database behind the code (a migration not applied where the site runs) made everyone look like a
  // stranger without a company, with nothing in the logs (DEPLOY.md « Si le site dit « Cendr est sur invitation » »).
  if (error) logEvent("error", "auth.session_context_failed", { code: error.code ?? null, missingFunction: error.code === "PGRST202" });
  const passedTwoStep = claims.aal === "aal2";
  // A failed read gives what three failed requests gave before: no profile, no membership, not our team.
  const session = (error ? null : data) as SessionRows | null;
  const profile = session?.profile ?? null;
  const inOurTeam = session?.platform === true;

  const memberships: Membership[] = (session?.memberships ?? []).map((m) => ({
    companyId: m.company_id,
    companyName: m.company_name,
    companyStatus: m.company_status,
    role: m.role,
    adminScopes: (m.admin_scopes ?? []).filter(isAdminScope),
    memberStatus: m.member_status,
    onboardingCompletedAt: m.onboarding_completed_at ?? null,
    deletionDueAt: m.deletion_due_at ?? null,
  }));

  const usable = memberships.filter((m) => m.memberStatus === "active" && m.companyStatus === "active");
  const activeId = profile?.active_company_id;
  const active = usable.find((m) => m.companyId === activeId) ?? usable[0] ?? null;

  return {
    user: { id: user.id, email: user.email ?? "" },
    profile: {
      fullName: profile?.full_name ?? null,
      avatarUrl: profile?.avatar_url ?? null,
      locale: (profile?.locale as "fr" | "en" | null) ?? null,
      activeCompanyId: activeId ?? null,
      passwordSetAt: profile?.password_set_at ?? null,
    },
    memberships,
    active,
    isPlatformAdmin: inOurTeam && passedTwoStep,
    // In our team without the code: they have no authenticator yet (with one, the request above was refused).
    twoStep: inOurTeam && !passedTwoStep ? "setup" : null,
  };
});

export function hasScope(membership: Membership | null, scope: AdminScope): boolean {
  if (!membership) return false;
  return membership.role === "owner" || (membership.role === "admin" && membership.adminScopes.includes(scope));
}

export function isCompanyAdmin(membership: Membership | null): boolean {
  return membership?.role === "owner" || membership?.role === "admin";
}

/** May make a client restricted and manage who can open it (CLAUDE.md §11): client Admins, the Owner, Managers. */
export function canRestrictClients(m: Membership): boolean {
  return m.role === "manager" || hasScope(m, "clients");
}
