import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Where the e2e runs keep the two-step secrets of the accounts they enrolled (our team's test account
 * `platform@demo.local`). Outside `test-results/`, which Playwright empties at the start of every run, and shared by
 * every checkout on this machine (git worktrees included), like the local database the factor lives in: a run started
 * with `E2E_KEEP_TEAM_FACTOR=1` beside another one finds the secret that run enrolled. Local test accounts only.
 */
export const TWO_STEP_SECRETS = process.env.E2E_TWO_STEP_SECRETS ?? join(tmpdir(), "cendr-e2e", "two-step-secrets.json");
