import type { Json } from "@/lib/supabase/database.types";
import type messages from "../../../messages/fr.json";

export type ActivityKey = keyof typeof messages.activity.actions;

/** Audit action codes we know how to describe. Unknown codes fall back to "other". */
const KNOWN = new Set<string>([
  "company_created",
  "company_updated",
  "invitation_created",
  "invitation_revoked",
  "invitation_accepted",
  "member_updated",
  "auth_sign_in",
  "client_created",
  "client_visibility_changed",
  "client_archived",
  "client_restored",
  "client_deleted",
  "client_assigned",
  "client_unassigned",
  "plan_created",
  "plan_updated",
  "plan_deleted",
  "platform_admin_granted",
  "models_updated",
  "quota_default_updated",
  "quota_member_updated",
  "ai_request_blocked",
  "model_created",
  "model_updated",
  "model_deleted",
  "credits_granted",
  "memory_entry_created",
  "memory_entry_updated",
  "memory_entry_deleted",
  "memory_document_added",
  "memory_document_deleted",
  "memory_suggestion_approved",
  "memory_suggestion_rejected",
  "memory_care_undone",
  "permissions_category_saved",
  "permissions_category_deleted",
  "permissions_grants_updated",
  "hide_masked",
  "hide_settings_updated",
  "hide_term_added",
  "hide_term_removed",
  "conversation_participant_added",
  "conversation_participant_left",
  "conversation_history_shared",
  "conversation_transferred",
  "conversation_participant_role",
  "conversation_participant_removed",
  "ai_features_updated",
  "client_transferred",
  "agent_created",
  "agent_updated",
  "agent_approved",
  "agent_rejected",
  "agent_roles_updated",
  "agent_deleted",
  "agent_settings_updated",
  // Mission 23: the highest autonomy level per role (levels only).
  "agent_autonomy_updated",
  "member_team_changed",
  "render_requested",
  "render_completed",
  "render_failed",
  "render_rate_changed",
  "provider_tested",
  "integration_app_saved",
  "integration_app_removed",
  "settings_exchange_rate",
  "settings_dictation_rate",
  "release_launched",
  "check_requested",
  "fix_requested",
  "fix_accepted",
  "fix_rejected",
  // Our console (Journal): our team and the platform's settings.
  "platform_admin_joined",
  "platform_admin_invited",
  "platform_admin_invite_cancelled",
  "platform_admin_removed",
  "app_saved",
  "app_deleted",
  "settings_signup",
  "settings_apps",
  "settings_web_search_rate",
  "settings_avatar_rate",
  "settings_image_rate",
  "settings_research_rate",
  "settings_agent_run_rate",
  // Workflows (Mission 21): turned on, paused, deleted, webhook secret, approvals — ids only, never content.
  "workflow_activated",
  "workflow_paused",
  "workflow_deleted",
  "workflow_webhook_secret",
  "workflow_approval_requested",
  "workflow_approval_approved",
  "workflow_approval_refused",
  "workflow_approval_expired",
  // Cendr Meeting (Missions 24–25): created, linked, shared, deleted, opened by a colleague, its kind
  // changed — ids only, never content.
  "meeting_created",
  "meeting_linked",
  "meeting_shared",
  "meeting_deleted",
  "meeting_viewed",
  "meeting_type_changed",
  // Data export and deletion (Mission 07 part 2): counts and kinds only, never content.
  "account_deleted",
  "company_deletion_scheduled",
  "company_deletion_cancelled",
  "data_export_requested",
  "conversation_owner_left",
  "company_purged",
  "settings_deletion_grace",
]);

type EventLike = { action: string; target_id: string | null; metadata: Json };

export function describeEvent(
  event: EventLike,
  names: { people?: Map<string, string>; clientNames?: Map<string, string>; hideCategory?: (category: string) => string },
): { key: ActivityKey; values: Record<string, string | number> } {
  const key = event.action.replace(/\./g, "_");
  const meta = (event.metadata && typeof event.metadata === "object" && !Array.isArray(event.metadata) ? event.metadata : {}) as Record<string, Json>;
  const client = (event.target_id && names.clientNames?.get(event.target_id)) || "—";
  const person =
    (typeof meta.user_id === "string" && names.people?.get(meta.user_id)) ||
    (event.target_id && names.people?.get(event.target_id)) ||
    "—";
  // Hide events carry counts per category only, never values.
  const counts = (meta.counts && typeof meta.counts === "object" && !Array.isArray(meta.counts) ? meta.counts : {}) as Record<string, Json>;
  const hideCategory = names.hideCategory ?? ((c: string) => c);
  return {
    key: KNOWN.has(key) ? (key as ActivityKey) : "other",
    values: {
      client,
      person,
      from: String(meta.from ?? ""),
      to: String(meta.to ?? ""),
      role: String(meta.role ?? ""),
      reason: String(meta.reason ?? ""),
      kind: String(meta.kind ?? meta.source_type ?? ""),
      code: event.action,
      count: Object.values(counts).reduce<number>((n, v) => n + Number(v ?? 0), 0),
      categories: Object.keys(counts).map(hideCategory).join(", "),
      category: typeof meta.category === "string" ? hideCategory(meta.category) : "",
      visibility: String(meta.visibility ?? ""),
      credits: typeof meta.credits === "number" ? meta.credits : typeof meta.credits_per_second === "number" ? meta.credits_per_second : 0,
      provider: event.target_id ?? "",
      ok: meta.ok === true ? "yes" : "no",
      rate: typeof meta.usd_to_eur === "number" ? meta.usd_to_eur : 0,
      version: String(meta.version ?? ""),
      open: meta.open === true ? "yes" : "no",
    },
  };
}
