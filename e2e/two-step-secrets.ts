import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/**
 * Where the e2e runs keep the two-step secrets of the accounts they enrolled (our team's test account of each run,
 * e2e/global-setup.ts). Outside `test-results/`, which Playwright empties at the start of every run, and shared by
 * every checkout on this machine (git worktrees included), like the local database the factor lives in: entries are
 * kept per address, so runs side by side never remove each other's. Local test accounts only.
 */
export const TWO_STEP_SECRETS = process.env.E2E_TWO_STEP_SECRETS ?? join(tmpdir(), "cendr-e2e", "two-step-secrets.json");

export function readTwoStepSecrets(): Record<string, string> {
  try {
    return existsSync(TWO_STEP_SECRETS) ? (JSON.parse(readFileSync(TWO_STEP_SECRETS, "utf8")) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** Read again right before writing: another run may have added its own address meanwhile. */
function write(update: (all: Record<string, string>) => Record<string, string>) {
  mkdirSync(dirname(TWO_STEP_SECRETS), { recursive: true });
  writeFileSync(TWO_STEP_SECRETS, JSON.stringify(update(readTwoStepSecrets())));
}

export function rememberTwoStepSecret(email: string, secret: string) {
  write((all) => ({ ...all, [email]: secret }));
}

export function forgetTwoStepSecret(email: string) {
  write((all) => Object.fromEntries(Object.entries(all).filter(([address]) => address !== email)));
}
