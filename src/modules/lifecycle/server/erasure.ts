import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { logEvent } from "@/lib/log";
import { EXPORT_LEASE_MINUTES, PURGE_BATCH, PURGE_PASS_MS, STORAGE_PURGE_BATCH, SWEEP_BATCH } from "../rules";

/**
 * AUDITED service-role module (docs/ARCHITECTURE.md §5): the final deletion batches of Mission 07 part 2
 * (docs/SECURITY.md "Export and deletion"). It never reads content — paths and ids only — and decides no
 * right:
 * - a person's account: only after `erase_my_account` ran with THEIR session (it works on `auth.uid()`
 *   only, after the e-mail they retyped; the server action checked their second step first), for the id that
 *   session returned;
 * - a company: only one whose Owner scheduled its deletion and whose grace period is over
 *   (`company_purge_step` refuses any other);
 * - stored files: only those the database queued in the same transaction as the rows that led to them
 *   (`storage_purge_queue`), never a path from a browser.
 * The service role is needed because no signed-in person may remove an auth account, other people's files
 * of a deleted company, or files in the avatars bucket (no policy). Logs carry counts and codes only.
 */

type Admin = ReturnType<typeof createAdminClient>;
export type QueuedFile = { bucket: string; name: string };

const missing = (code: string | undefined) => code === "PGRST202" || code === "42883" || code === "42P01" || code === "PGRST205";

/** Removes stored files, then their queue rows. A failed removal stays queued: our clock tries again. */
async function removeFiles(admin: Admin, files: QueuedFile[]): Promise<number> {
  const byBucket = new Map<string, string[]>();
  for (const f of files) byBucket.set(f.bucket, [...(byBucket.get(f.bucket) ?? []), f.name]);
  let removed = 0;
  for (const [bucket, names] of byBucket) {
    for (let i = 0; i < names.length; i += STORAGE_PURGE_BATCH) {
      const batch = names.slice(i, i + STORAGE_PURGE_BATCH);
      const { error } = await admin.storage.from(bucket).remove(batch);
      if (error) {
        logEvent("warn", "lifecycle.files_remove_failed", { bucket, count: batch.length });
        continue;
      }
      const done = await admin.from("storage_purge_queue").delete().eq("bucket", bucket).in("name", batch);
      if (done.error) logEvent("warn", "lifecycle.files_dequeue_failed", { code: done.error.code });
      removed += batch.length;
    }
  }
  return removed;
}

/** Files left in the queue (a removal that failed, a company's thousands of files): a bounded pass. */
export async function drainStoragePurge(options: { limit?: number; budgetMs?: number } = {}): Promise<number> {
  const admin = createAdminClient();
  const started = Date.now();
  let removed = 0;
  while (Date.now() - started < (options.budgetMs ?? 10_000)) {
    const { data, error } = await admin
      .from("storage_purge_queue")
      .select("bucket, name")
      .order("created_at")
      .order("name")
      .limit(options.limit ?? SWEEP_BATCH);
    if (error) {
      if (!missing(error.code)) logEvent("error", "lifecycle.files_queue_failed", { code: error.code });
      break;
    }
    if (!data?.length) break;
    const done = await removeFiles(admin, data);
    removed += done;
    // Nothing could be removed this round (the storage refuses): stop here, the clock comes back.
    if (done === 0) break;
  }
  if (removed) logEvent("info", "lifecycle.files_removed", { count: removed });
  return removed;
}

/**
 * The end of a person's own account deletion (`erase_my_account` already ran with their session and
 * returned these files): the files, then the account — its profile and everything only theirs cascade.
 */
export async function finishAccountErasure(userId: string, files: QueuedFile[]): Promise<boolean> {
  const admin = createAdminClient();
  await removeFiles(admin, files);
  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) {
    logEvent("error", "lifecycle.account_delete_failed", { status: error.status ?? null, code: error.code ?? null });
    return false;
  }
  logEvent("info", "lifecycle.account_deleted", { files: files.length });
  return true;
}

/** Exports past their lease (failed) or their 24 hours (expired); their files are queued. */
export async function sweepDataExports(): Promise<number> {
  const { data, error } = await createAdminClient().rpc("lifecycle_data_exports", { p_stale_minutes: EXPORT_LEASE_MINUTES, p_limit: SWEEP_BATCH });
  if (error) {
    if (!missing(error.code)) logEvent("error", "lifecycle.exports_sweep_failed", { code: error.code });
    return 0;
  }
  return Number(data ?? 0);
}

export type PurgeResult = { companies: number; steps: number; accounts: number };

/**
 * Companies whose grace period is over: deleted step by step (files queued, rows by batches, the people
 * who belonged to them only, the company), within a time budget; the next pass of our clock goes on where
 * this one stopped. One pass at a time (lease). `companyId`: only that one (tests).
 */
export async function purgeDeletedCompanies(options: { budgetMs?: number; batch?: number; companyId?: string } = {}): Promise<PurgeResult> {
  const admin = createAdminClient();
  const result: PurgeResult = { companies: 0, steps: 0, accounts: 0 };
  const lease = "company.purge";
  const { data: claimed, error: claimError } = await admin.rpc("memory_maintenance_claim", { p_name: lease, p_minutes: 10 });
  if (claimError) {
    if (!missing(claimError.code)) logEvent("error", "lifecycle.purge_failed", { code: claimError.code });
    return result;
  }
  if (!claimed) return result;
  const started = Date.now();
  const budget = options.budgetMs ?? PURGE_PASS_MS;
  try {
    const due = options.companyId
      ? [{ id: options.companyId }]
      : ((await admin.rpc("company_purge_due", { p_limit: 5 })).data ?? []);
    for (const { id } of due) {
      while (Date.now() - started < budget) {
        const { data, error } = await admin.rpc("company_purge_step", { p_company: id, p_limit: options.batch ?? PURGE_BATCH });
        if (error) {
          logEvent("error", "lifecycle.purge_step_failed", { code: error.code, reason: /^[a-z_]{1,40}$/.test(error.message) ? error.message : null });
          break;
        }
        result.steps++;
        const step = (data ?? {}) as { phase?: string; users?: string[] };
        if (step.phase === "accounts") {
          // People who belonged to this company only: their accounts go with it (their files are queued).
          let gone = 0;
          for (const user of step.users ?? []) {
            const { error: deleteError } = await admin.auth.admin.deleteUser(user);
            if (deleteError) logEvent("error", "lifecycle.purge_account_failed", { status: deleteError.status ?? null });
            else gone++;
          }
          result.accounts += gone;
          if (gone === 0) break;
        }
        if (step.phase === "done") {
          result.companies++;
          logEvent("info", "lifecycle.company_purged", { steps: result.steps, accounts: result.accounts });
          break;
        }
      }
      if (Date.now() - started >= budget) break;
    }
  } finally {
    await admin.rpc("memory_maintenance_finish", { p_name: lease, p_detail: result });
  }
  return result;
}
