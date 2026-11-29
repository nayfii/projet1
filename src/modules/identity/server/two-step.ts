import "server-only";
import { createClient } from "@/lib/supabase/server";

/**
 * Whether the signed-in person has two-step sign-in on. A person who has it can only be here with a
 * session that passed it (the database refuses the rest), so the session's assurance level says it.
 */
export async function twoStepEnabled(): Promise<boolean> {
  const { data } = await (await createClient()).auth.getClaims();
  return data?.claims.aal === "aal2";
}

/**
 * A destructive step (deleting one's account, scheduling the company's deletion) asks a person who has
 * two-step sign-in on for a fresh code from their authenticator, checked here with their own session:
 * "none" (they have no authenticator), "ok", "required" (no code given) or "invalid".
 */
export async function confirmSecondStep(code: string | undefined): Promise<"none" | "ok" | "required" | "invalid"> {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) return "invalid";
  const factor = data?.totp.find((f) => f.status === "verified");
  if (!factor) return "none";
  if (!code || !/^\d{6}$/.test(code)) return "required";
  const verified = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
  return verified.error ? "invalid" : "ok";
}
