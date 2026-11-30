/**
 * Error codes shared by the database (raised by RPCs through private.fail) and the app.
 * Each code has a translation under "errors" in messages/*.json.
 */
export const ERROR_CODES = [
  "not_authenticated",
  "forbidden",
  "owner_only",
  "owner_protected",
  "already_member",
  "already_in_company",
  "seat_limit_reached",
  "invalid_email",
  "invalid_scopes",
  "invitation_invalid",
  "invitation_wrong_email",
  "company_suspended",
  "cannot_deactivate_self",
  "not_found",
  "validation",
  "email_send_failed",
  "email_rate_limited",
  "email_not_authorized",
  "invalid_models",
  "system_category",
  "category_exists",
  "already_decided",
  "term_exists",
  "no_client_access",
  "owner_must_transfer",
  "not_restricted",
  "no_team",
  "video_quota_exceeded",
  "render_in_progress",
  "render_invalid",
  "render_missing_file",
  "archive_first",
  "name_mismatch",
  "manager_needs_team",
  "busy",
  "dictation_disabled",
  "test_mode",
  "invite_only",
  "invalid_credentials",
  "weak_password",
  "password_mismatch",
  "wrong_password",
  "same_password",
  "conflict",
  "rate_limited",
  // Cendr Meeting (Mission 24).
  "meeting_not_recording",
  "meeting_empty",
  "meeting_too_long",
  "upload_failed",
  // Data export and deletion (Mission 07 part 2).
  "export_running",
  "email_mismatch",
  "sole_owner",
  "two_step_required",
  "two_step_invalid",
  "company_name_mismatch",
  "deletion_scheduled",
  "grace_over",
  "company_deleting",
  // A person's own lists (personal memory notes, the home page's to-dos, Mission 26).
  "limit_reached",
  // Mission 23: a person asked for a higher autonomy level than they may use; a company above the app's ceiling.
  "autonomy_too_high",
  "autonomy_above_cap",
  "unknown",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export function toErrorCode(error: { message?: string; code?: string } | null | undefined): ErrorCode {
  if (!error) return "unknown";
  const message = error.message ?? "";
  if ((ERROR_CODES as readonly string[]).includes(message)) return message as ErrorCode;
  // A Manager always leads a team (check constraint company_members_manager_team).
  if (error.code === "23514" && message.includes("company_members_manager_team")) return "manager_needs_team";
  // 42501 = insufficient privilege, raised by RLS "with check" violations.
  if (error.code === "42501") return "forbidden";
  return "unknown";
}

export type ActionResult<T = undefined> =
  | { ok: true; data?: T }
  | { ok: false; error: ErrorCode; fields?: Record<string, string> };
