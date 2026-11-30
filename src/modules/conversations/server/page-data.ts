import "server-only";
import type { MemberContext } from "@/lib/auth/guards";
import { fakeProviderEnabled } from "@/lib/env";
import { clientsFrom } from "@/modules/clients/server/queries";
import { canRestrictClients } from "@/lib/auth/context";
import { defaultChoice, getCompanyModels, modelRulesFrom } from "@/modules/providers/server/models";
import { quotaFrom } from "@/modules/usage/server/quota";
import type { PickerModel } from "../ui/model-picker";
import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/database.types";
import { memorySpacesFrom, ownerNamesFrom } from "@/modules/memory/server/retrieval";
import { memoryLabel } from "@/modules/memory/labels";
import { hideSettingsFrom } from "@/modules/hide/server/masker";
import { hasScope } from "@/lib/auth/context";
import { logEvent } from "@/lib/log";
import { readCatalog } from "@/modules/providers/server/catalog-store";

/** `chat_page_data`'s answer: each part is one module's function, read with that module's mapper. */
type ChatPageRows = {
  models: Json;
  clients: Json;
  quota: Json;
  spaces: Json;
  owner_names: Json;
  hide: Json;
  team_id: string | null;
  features: { dictation_enabled: boolean; image_generation_enabled: boolean } | null;
};

/**
 * What the chat screen needs besides the conversation itself: one request (SQL `chat_page_data`, Mission 28 pass 4 —
 * docs/ARCHITECTURE.md §A1.12), made of the modules' own functions — the company's model rules (`company_model_rules`),
 * its clients (`clients_list`), the person's credits (`my_quota_status`) and memories (`my_memory_spaces`, with the
 * names of their team and project memories: `memory_owner_names`), the Hide settings (`hide_settings`) — and the
 * screen's own two (the person's team, the company's dictation and image switches). Read with the person's session:
 * RLS decides every row, as for the requests it replaced. The model catalogue is our server's (no customer data).
 */
export async function getChatPageData(ctx: MemberContext) {
  const companyId = ctx.active.companyId;
  const supabase = await createClient();
  // The catalogue (React-cached, then taken by getCompanyModels) is read beside the company's data, as before.
  const [{ data, error }, tMemory] = await Promise.all([supabase.rpc("chat_page_data", { p_company: companyId }), getTranslations("memory"), readCatalog()]);
  // A failed read shows the screen without its lists, as each request failing did before (logged).
  if (error) logEvent("warn", "chat.page_data_failed", { code: error.code ?? "error" });
  const rows = (data ?? null) as ChatPageRows | null;
  const [models, clients, spaces] = [getCompanyModels(companyId, modelRulesFrom(rows?.models)), clientsFrom(rows?.clients), memorySpacesFrom(rows?.spaces)];
  // The membership already holds the company's deletion date (no read of the company for it).
  const quota = quotaFrom(rows?.quota, ctx.active.deletionDueAt ?? null);
  const hide = hideSettingsFrom(rows?.hide);
  const clientName = new Map(clients.map((c) => [c.id, c.name]));
  const ownerNames = ownerNamesFrom(
    spaces.filter((sp) => sp.kind === "team" || sp.kind === "project"),
    rows?.owner_names,
  );
  const company = await models;
  const picker: PickerModel[] = company.allowed.map((m) => ({
    id: m.id,
    provider: m.provider,
    label: m.label,
    tier: m.tier,
    available: company.configured.has(m.provider),
  }));
  return {
    models: picker,
    autoEnabled: company.autoEnabled,
    defaultChoice: defaultChoice(company),
    // Only clients the user can work on (an Admin may see restricted clients' names without access).
    clients: clients
      .filter((c) => c.visibility === "open" || ctx.active.role === "owner" || c.assignees.some((a) => a.userId === ctx.user.id))
      .map((c) => ({ id: c.id, name: c.name, restricted: c.visibility === "restricted" })),
    quota: quota?.state ?? null,
    // Memories this person can write into ("Save to memory").
    memoryTargets: spaces
      .filter((sp) => sp.canWrite && (sp.kind !== "client" || clientName.has(sp.clientId!)))
      .map((sp) => ({
        spaceId: sp.spaceId,
        clientId: sp.clientId,
        label:
          sp.kind === "client"
            ? tMemory("clientMemoryNamed", { client: clientName.get(sp.clientId!) ?? "" })
            : memoryLabel(sp.kind, ownerNames.get(sp.spaceId) ?? null, tMemory),
      })),
    fakeMode: fakeProviderEnabled(),
    // Hide: the company's default modes and the categories Automatic masks.
    hide,
    me: { id: ctx.user.id, name: ctx.profile.fullName },
    canRestrictClients: canRestrictClients(ctx.active),
    // Voice dictation (the company can switch it off).
    dictation: rows?.features?.dictation_enabled ?? true,
    // Images in the chat (ChatGPT's image model; the company can switch it off).
    images: rows?.features?.image_generation_enabled ?? true,
    // "Turn into a tool": what the tool editor needs.
    toolEditor: { models: picker, autoEnabled: company.autoEnabled, hasTeam: Boolean(rows?.team_id), canApprove: hasScope(ctx.active, "agents") },
  };
}
