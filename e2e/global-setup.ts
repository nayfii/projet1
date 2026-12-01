import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import pg from "pg";
import { createClient } from "@supabase/supabase-js";
import { forgetTwoStepSecret } from "./two-step-secrets";

/**
 * The specs sign up owners who create their own company: sign-up is opened in the local database
 * (in production it is by our team's invitation only, CLAUDE.md §11).
 *
 * Our team's test account (Mission 29): each run gets its own, `team-<run>@demo.local`, created in the local stack and
 * added to our team (`platform_admins`, as our console's Équipe page does for an existing account); it sets up two-step
 * sign-in at its first sign-in (e2e/helpers.ts `passTwoStep`). Two runs side by side (other ports, the same local
 * database) never share a two-step factor any more. The address reaches the specs in `E2E_TEAM_EMAIL` (`TEAM` in
 * e2e/helpers.ts); e2e/global-teardown.ts takes its access back at the end of the run.
 * `E2E_TEAM_EMAIL=<address>` reuses an existing account instead (e.g. `platform@demo.local`): its factor is then set
 * up afresh, unless `E2E_KEEP_TEAM_FACTOR=1` keeps it and its stored secret (a run beside another one using it).
 */
export default async function setup() {
  const reused = process.env.E2E_TEAM_EMAIL?.trim().toLowerCase() || null;
  const keepTeamFactor = process.env.E2E_KEEP_TEAM_FACTOR === "1";
  const team = reused ?? `team-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}@demo.local`;
  const status = JSON.parse(execSync("supabase status -o json", { stdio: ["ignore", "pipe", "ignore"] }).toString()) as { DB_URL: string; API_URL: string; SECRET_KEY: string };
  if (!reused) {
    const auth = createClient(status.API_URL, status.SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error } = await auth.auth.admin.createUser({ email: team, email_confirm: true });
    if (error) throw new Error(`The run's team account could not be created: ${error.message}`);
    process.env.E2E_TEAM_CREATED = "1";
  }
  process.env.E2E_TEAM_EMAIL = team;
  const db = new pg.Client({ connectionString: status.DB_URL });
  await db.connect();
  try {
    // The render worker runs next to the local stack: the video apps are open (they are "Coming soon"
    // in production until it is hosted).
    await db.query("update public.platform_settings set open_signup = true, video_apps_enabled = true where id");
    await db.query("insert into public.platform_admins (user_id) select id from auth.users where email = $1 on conflict do nothing", [team]);
    if (reused && !keepTeamFactor) {
      // A reused account sets up two-step sign-in afresh in this run.
      await db.query("delete from auth.mfa_factors where user_id in (select id from auth.users where email = $1)", [team]);
      forgetTwoStepSecret(team);
    }
  } finally {
    await db.end();
  }
}
