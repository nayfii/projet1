"use server";

import { memberOrNull } from "@/lib/auth/guards";
import { appsBriefing, briefingView, type AppsBriefingView } from "@/modules/integrations/server/briefing";

/**
 * "Agenda et e-mails" for the home page (Mission 26), asked by the page once it is shown when the person has a
 * mailbox or a calendar to read (otherwise the page draws it at once: `settledAppsBriefing`): read through the
 * integration door (`appsBriefing`), so a slow provider never holds the page's document. Their own session decides
 * everything; nothing is stored.
 */
export async function loadAppsBriefingAction(): Promise<AppsBriefingView | null> {
  const ctx = await memberOrNull();
  if (!ctx) return null;
  return briefingView(await appsBriefing(ctx));
}
