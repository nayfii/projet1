import { execSync } from "node:child_process";
import pg from "pg";

/**
 * Rows for the home page's specs (Mission 26): a busy day for one owner, written in the local database the
 * way the app writes them (a meeting's actions, a workflow waiting for its author, a confirmation card…).
 * Test data only: names say "Réunion 1", "[TEST]", example.com.
 */
export async function db<T = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  const status = JSON.parse(execSync("supabase status -o json", { stdio: ["ignore", "pipe", "ignore"] }).toString()) as { DB_URL: string };
  const client = new pg.Client({ connectionString: status.DB_URL });
  await client.connect();
  try {
    return (await client.query(text, values)).rows as T[];
  } finally {
    await client.end();
  }
}

/** A day as the home counts it (Paris), `offset` days from today. */
export function parisDay(offset = 0): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() + offset * 86_400_000));
}

/** A busy day for one owner (the same rows the home spec uses, more of them). */
export async function seedBusyDay(ownerId: string, companyId: string, scale = 1) {
  const run = Date.now().toString(36);
  const [{ id: space }] = await db<{ id: string }>("select id from public.memory_spaces where company_id = $1 and kind = 'company'", [companyId]);
  for (let i = 0; i < 6 * scale; i++) await db("insert into public.clients (company_id, name, visibility, created_by) values ($1, $2, 'open', $3)", [companyId, `Client ${i + 1}`, ownerId]);
  for (let m = 0; m < 3 * scale; m++) {
    const [{ id: meeting }] = await db<{ id: string }>(
      "insert into public.meetings (company_id, created_by, title, source, status, started_at) values ($1, $2, $3, 'transcript', 'ready', now() - ($4 || ' days')::interval) returning id",
      [companyId, ownerId, `Réunion ${m + 1}`, String(m)],
    );
    for (let a = 0; a < 2; a++) {
      await db("insert into public.meeting_actions (company_id, meeting_id, position, action, key, owner_id, owner_label, due) values ($1, $2, $3, $4, $5, $6, 'Claire', $7)", [
        companyId,
        meeting,
        a,
        `Action ${m + 1}.${a + 1}`,
        `action ${m + 1}.${a + 1}`,
        ownerId,
        a === 0 ? "vendredi" : null,
      ]);
    }
  }
  for (let i = 0; i < 4 * scale; i++) {
    await db("insert into public.memory_entries (space_id, company_id, kind, title, content, attributes, author_id, source_type) values ($1, $2, $3, $4, $5, $6, $7, 'manual')", [
      space,
      companyId,
      i % 2 ? "deadline" : "task",
      `${i % 2 ? "Échéance" : "Tâche"} ${i + 1}`,
      `${i % 2 ? "Échéance" : "Tâche"} ${i + 1} à tenir.`,
      JSON.stringify({ owner: "Claire", due: parisDay(i - 1) }),
      ownerId,
    ]);
  }
  for (let i = 0; i < 2; i++) {
    await db("insert into public.documents (space_id, company_id, filename, mime_type, size_bytes, storage_path, status, uploaded_by, error_code) values ($1, $2, $3, 'application/pdf', 1000, $4, 'failed', $5, 'unreadable')", [
      space,
      companyId,
      `Échec ${i + 1}.pdf`,
      `${space}/fail-${run}-${i}.pdf`,
      ownerId,
    ]);
  }
  const [{ id: workflow }] = await db<{ id: string }>("insert into public.workflows (company_id, owner_id, name, scope, status) values ($1, $2, 'Relance des devis', 'personal', 'active') returning id", [companyId, ownerId]);
  const [{ id: waiting }] = await db<{ id: string }>("insert into public.workflow_runs (workflow_id, company_id, mode, trigger, status, triggered_by) values ($1, $2, 'live', 'manual', 'waiting', $3) returning id", [workflow, companyId, ownerId]);
  await db("insert into public.workflow_approvals (company_id, run_id, workflow_id, node_id, approver_id, message, expires_at) values ($1, $2, $3, 'n2', $4, 'Envoyer les relances ?', now() + interval '20 hours')", [companyId, waiting, workflow, ownerId]);
  const [{ id: broken }] = await db<{ id: string }>("insert into public.workflows (company_id, owner_id, name, scope, status) values ($1, $2, 'Synthèse du lundi', 'personal', 'active') returning id", [companyId, ownerId]);
  await db("insert into public.workflow_runs (workflow_id, company_id, mode, trigger, status, triggered_by, error_code, finished_at) values ($1, $2, 'live', 'schedule', 'failed', $3, 'expired', now())", [broken, companyId, ownerId]);
  await db("insert into public.integration_connections (company_id, owner_id, provider, scope, status, apps, account_label) values ($1, $2, 'slack', 'personal', 'expired', '{slack}', 'claire@example.com')", [companyId, ownerId]);
  const [{ id: connection }] = await db<{ id: string }>(
    "insert into public.integration_connections (company_id, owner_id, provider, scope, status, apps, account_label) values ($1, $2, 'simulated', 'personal', 'active', '{sim_mail}', 'test@cendr.local') returning id",
    [companyId, ownerId],
  );
  const [{ id: firstMeeting }] = await db<{ id: string }>("select id from public.meetings where company_id = $1 order by started_at desc limit 1", [companyId]);
  await db("insert into public.chat_plugin_actions (company_id, meeting_id, requester_id, connection_id, provider, capability, input, expires_at) values ($1, $2, $3, $4, 'simulated', 'sim_mail.send', $5, now() + interval '20 hours')", [
    companyId,
    firstMeeting,
    ownerId,
    connection,
    JSON.stringify({ to: ["jeanne@example.com"], subject: "[TEST] Suite de la réunion", body: "[TEST] Bonjour" }),
  ]);
  for (let i = 0; i < 10 * scale; i++) {
    await db("insert into public.conversations (company_id, owner_id, title, last_message_at) values ($1, $2, $3, now() - ($4 || ' hours')::interval)", [companyId, ownerId, `Conversation ${i + 1}`, String(i)]);
  }
}

