import { execSync } from "node:child_process";
import pg from "pg";
import { forgetTwoStepSecret } from "./two-step-secrets";

/**
 * The run's own team account (e2e/global-setup.ts) leaves our team when the run ends, so the local console's team
 * list does not grow by one account per run. Its user stays (what it created keeps its author). A reused account
 * (`E2E_TEAM_EMAIL`) is left as it is.
 */
export default async function teardown() {
  const team = process.env.E2E_TEAM_EMAIL;
  if (!team || process.env.E2E_TEAM_CREATED !== "1") return;
  const status = JSON.parse(execSync("supabase status -o json", { stdio: ["ignore", "pipe", "ignore"] }).toString()) as { DB_URL: string };
  const db = new pg.Client({ connectionString: status.DB_URL });
  await db.connect();
  try {
    await db.query("delete from public.platform_admins where user_id in (select id from auth.users where email = $1)", [team]);
  } finally {
    await db.end();
  }
  forgetTwoStepSecret(team);
}
