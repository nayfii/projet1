"use server";

import { memberOrNull } from "@/lib/auth/guards";
import { PROVIDERS } from "@/modules/integrations/providers";
import { appsBriefing, type AppsBriefing } from "@/modules/integrations/server/briefing";

export type AppsBriefingView = Record<"calendar" | "email", AppsBriefing & { app: string | null }>;

/**
 * "Agenda et e-mails" for the home page (Mission 26), asked by the page once it is shown: the person's own mailbox
 * and calendar are read through the integration door (`appsBriefing`), so a slow provider never holds the page's
 * document. Their own session decides everything; nothing is stored.
 */
export async function loadAppsBriefingAction(): Promise<AppsBriefingView | null> {
  const ctx = await memberOrNull();
  if (!ctx) return null;
  const briefing = await appsBriefing(ctx);
  const named = (b: AppsBriefing) => ({ ...b, app: b.state === "ok" || b.state === "error" ? PROVIDERS[b.provider].name : null });
  return { calendar: named(briefing.calendar), email: named(briefing.email) };
}
