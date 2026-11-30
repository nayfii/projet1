import "server-only";
import { zipSync, type Zippable } from "fflate";
import type { UserClient } from "@/lib/supabase/server";
import { readPages } from "@/lib/supabase/pages";
import { logEvent } from "@/lib/log";
import { readAvatarFile } from "@/modules/avatars/server/store";
import type { MeetingReport } from "@/modules/meetings/rules";
import fr from "../../../../messages/fr.json";
import en from "../../../../messages/en.json";
import {
  conversationMarkdown,
  csv,
  day,
  entriesMarkdown,
  entryCost,
  json,
  meetingMarkdown,
  notesMarkdown,
  planParts,
  readme,
  safeName,
  text,
  uniquePath,
  type ExportConversation,
  type ExportEntry,
  type ExportFile,
  type ExportKind,
  type ExportLabels,
  type ExportMeeting,
  type ReadmeText,
} from "../export-format";
import { EXPORT_FILES_MAX_BYTES, EXPORT_PART_BYTES } from "../rules";

/**
 * Builds a data export (Mission 07 part 2, docs/SECURITY.md "Export and deletion") with the session of the
 * person who asked — every read goes through RLS, so the ZIP holds exactly what they may read today, nothing
 * from another company, and (for the company's export) no conversation, personal memory or meeting private to
 * someone. The only other read is the person's own avatar, through its audited store (no policy exists on that
 * bucket; it is what their profile already shows them). Written to their own folder of the `data-exports`
 * bucket, part by part (one part in memory at a time), then marked ready for 24 hours. Logs: counts only.
 */

export type ExportJob = { id: string; userId: string; companyId: string; kind: ExportKind; locale: "fr" | "en" };

type Binary = { bucket: string; source: string; path: string; size: number; avatar?: boolean };
type Locale = "fr" | "en";

const CHUNK = 100;
const chunks = <T,>(items: T[], size = CHUNK) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
const strict = { strict: true } as const;

function labelsFor(locale: Locale): ExportLabels {
  const t = (locale === "en" ? en : fr).dataExport.file;
  return { ...t, createdOn: (date: string) => t.createdOn.replace("{date}", date) };
}

const formatter = (locale: Locale) => {
  const f = new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "fr-FR", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Paris" });
  return (iso: string) => f.format(new Date(iso));
};

/** What goes into the ZIP, gathered before anything is downloaded or zipped. */
class Contents {
  private used = new Set<string>();
  readonly texts: ExportFile[] = [];
  readonly binaries: Binary[] = [];
  readonly omitted: string[] = [];
  readonly folders = new Set<string>();
  private binaryBytes = 0;

  add(file: ExportFile) {
    file.path = uniquePath(this.used, file.path);
    this.folders.add(file.path.split("/")[0]);
    this.texts.push(file);
  }

  /** An original file (a document, an attachment): included while it fits, otherwise named in the README. */
  addFile(bucket: string, source: string, path: string, size: number, options: { avatar?: boolean } = {}) {
    const wanted = uniquePath(this.used, path);
    if (entryCost(wanted, size) > EXPORT_PART_BYTES || this.binaryBytes + size > EXPORT_FILES_MAX_BYTES) {
      this.omitted.push(wanted);
      return;
    }
    this.binaryBytes += size;
    this.folders.add(wanted.split("/")[0]);
    this.binaries.push({ bucket, source, path: wanted, size, ...options });
  }

  get textBytes() {
    return this.texts.reduce((n, f) => n + entryCost(f.path, f.data.byteLength), 0);
  }
}

class ExportFailure extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

const must = <T,>(result: { data: T | null; error: { code?: string } | null }): T => {
  if (result.error) throw new ExportFailure(`read_${result.error.code ?? "failed"}`);
  return result.data as T;
};

// ─── What a person exports ──────────────────────────────────────────────────

async function personalContents(supabase: UserClient, job: ExportJob, out: Contents): Promise<void> {
  const labels = labelsFor(job.locale);
  const when = formatter(job.locale);
  const me = job.userId;

  // Profile and settings (every company the person belongs to).
  const [profile, memberships, member] = await Promise.all([
    supabase.from("profiles").select("id, email, full_name, locale, created_at, updated_at, avatar_path, password_set_at").eq("id", me).single(),
    supabase.rpc("my_memberships"),
    supabase.from("company_members").select("company_id, role, admin_scopes, status, job_title, expertise, who_can_help_opt_out, joined_at, team:teams(name)").eq("user_id", me),
  ]);
  const p = must(profile);
  const companies = new Map(must(memberships).map((m) => [m.company_id, m.company_name]));
  out.add(
    json("profile/profile.json", {
      email: p.email,
      fullName: p.full_name,
      locale: p.locale,
      createdAt: p.created_at,
      passwordSet: Boolean(p.password_set_at),
      memberships: must(member).map((m) => ({
        company: companies.get(m.company_id) ?? null,
        role: m.role,
        adminScopes: m.admin_scopes,
        status: m.status,
        jobTitle: m.job_title,
        expertise: m.expertise,
        team: (m.team as { name: string } | null)?.name ?? null,
        suggestedAsHelp: !m.who_can_help_opt_out,
        joinedAt: m.joined_at,
      })),
    }),
  );
  if (p.avatar_path) {
    const ext = p.avatar_path.slice(p.avatar_path.lastIndexOf(".") + 1) || "webp";
    out.addFile("avatars", p.avatar_path, `profile/avatar.${ext}`, 4 * 1024 * 1024, { avatar: true });
  }

  // "Ce que l'IA sait de moi".
  const notes = await readPages((a, b) => supabase.from("personal_memory").select("id, company_id, content, created_at, updated_at").eq("user_id", me).order("created_at").order("id").range(a, b), strict);
  out.add(json("personal-memory/personal-memory.json", notes.map((n) => ({ company: companies.get(n.company_id) ?? null, content: n.content, createdAt: n.created_at, updatedAt: n.updated_at }))));
  out.add(text("personal-memory/personal-memory.md", notesMarkdown(notes.map((n) => ({ content: n.content, createdAt: n.created_at })), labels, when)));

  // Their own to-dos on the home page (Mission 26): theirs only, like the notes.
  const tasks = await readPages((a, b) => supabase.from("personal_tasks").select("id, company_id, title, due_on, done_at, created_at").eq("user_id", me).order("created_at").order("id").range(a, b), strict);
  out.add(json("tasks/tasks.json", tasks.map((x) => ({ company: companies.get(x.company_id) ?? null, title: x.title, dueOn: x.due_on, doneAt: x.done_at, createdAt: x.created_at }))));
  out.add(text("tasks/tasks.md", `# ${labels.tasks}\n\n${tasks.length ? tasks.map((x) => `- [${x.done_at ? "x" : " "}] ${x.title}${x.due_on ? ` (${x.due_on})` : ""}`).join("\n") : labels.noContent}\n`));

  // Conversations they are in: what RLS shows them (their own, and in shared ones from their starting point).
  const seats = await readPages((a, b) => supabase.from("conversation_participants").select("conversation_id").eq("user_id", me).order("conversation_id").range(a, b), strict);
  const conversations: ExportConversation[] = [];
  const people = new Map<string, string | null>();
  for (const ids of chunks(seats.map((s) => s.conversation_id))) {
    const rows = must(await supabase.from("conversations").select("id, title, created_at, owner_id, client:clients(name)").in("id", ids));
    const messages = await readPages(
      (a, b) =>
        supabase
          .from("messages")
          .select("id, conversation_id, seq, author_type, author_id, content, model_label, status, created_at")
          .in("conversation_id", ids)
          .is("superseded_at", null)
          .neq("status", "streaming")
          .order("conversation_id")
          .order("seq")
          .range(a, b),
      strict,
    );
    const files = await readPages(
      (a, b) => supabase.from("conversation_attachments").select("id, conversation_id, filename, size_bytes, storage_path, bucket, uploaded_by").in("conversation_id", ids).order("id").range(a, b),
      strict,
    );
    const authors = [...new Set(messages.flatMap((m) => (m.author_id && m.author_id !== me && !people.has(m.author_id) ? [m.author_id] : [])))];
    for (const group of chunks(authors)) {
      for (const person of must(await supabase.from("profiles").select("id, full_name, email").in("id", group))) people.set(person.id, person.full_name ?? person.email);
    }
    for (const c of rows) {
      const mine = files.filter((f) => f.conversation_id === c.id && f.uploaded_by === me);
      const conversation: ExportConversation = {
        id: c.id,
        title: c.title,
        createdAt: c.created_at,
        mine: c.owner_id === me,
        client: (c.client as { name: string } | null)?.name ?? null,
        messages: messages
          .filter((m) => m.conversation_id === c.id && (m.content.trim() || m.status === "complete"))
          .map((m) => ({
            seq: m.seq,
            author: m.author_type === "assistant" ? "assistant" : m.author_id === me ? "you" : m.author_id ? "colleague" : "former",
            name: m.author_id ? (people.get(m.author_id) ?? null) : null,
            model: m.model_label,
            content: m.content,
            createdAt: m.created_at,
          })),
        files: mine.map((f) => ({ name: f.filename, size: f.size_bytes })),
      };
      conversations.push(conversation);
      const stem = `conversations/${day(c.created_at)} ${safeName(c.title, labels.untitled, 60)}`;
      out.add(text(`${stem}.md`, conversationMarkdown(conversation, labels, when)));
      for (const f of mine) out.addFile(f.bucket, f.storage_path, `conversations/files/${safeName(f.filename, "file")}`, f.size_bytes);
    }
  }
  out.add(json("conversations/conversations.json", conversations));

  // Memory entries they wrote that they can still read, documents they added that they can still open.
  const entries = await readPages(
    (a, b) => supabase.from("memory_entries").select("id, space_id, kind, status, title, content, source_type, created_at, updated_at").eq("author_id", me).order("id").range(a, b),
    strict,
  );
  const documents = await readPages(
    (a, b) => supabase.from("documents").select("id, space_id, filename, mime_type, size_bytes, storage_path, status, created_at").eq("uploaded_by", me).order("id").range(a, b),
    strict,
  );
  const spaces = await spaceNames(supabase, [...new Set([...entries.map((e) => e.space_id), ...documents.map((d) => d.space_id)])], companies, labels);
  const exported: ExportEntry[] = entries.map((e) => ({
    id: e.id,
    space: spaces.get(e.space_id) ?? labels.untitled,
    kind: e.kind,
    status: e.status,
    title: e.title,
    content: e.content,
    author: labels.you,
    createdAt: e.created_at,
    updatedAt: e.updated_at,
  }));
  out.add(json("memory/entries.json", exported));
  out.add(text("memory/entries.md", entriesMarkdown(labels.memoryEntries, exported, labels, when)));
  out.add(json("documents/documents.json", documents.map((d) => ({ name: d.filename, memory: spaces.get(d.space_id) ?? null, type: d.mime_type, size: d.size_bytes, status: d.status, addedAt: d.created_at }))));
  for (const d of documents) out.addFile("memory-documents", d.storage_path, `documents/${safeName(spaces.get(d.space_id), "memory", 50)}/${safeName(d.filename, "document")}`, d.size_bytes);

  // Their meetings, and those shared with them that they may read.
  const shared = await readPages((a, b) => supabase.from("meeting_shares").select("meeting_id").eq("user_id", me).order("meeting_id").range(a, b), strict);
  const mineMeetings = await readPages((a, b) => supabase.from("meetings").select("id").eq("created_by", me).order("id").range(a, b), strict);
  await addMeetings(supabase, out, [...new Set([...mineMeetings.map((m) => m.id), ...shared.map((s) => s.meeting_id)])], me, labels, when);

  // Their tools and workflows.
  const [tools, workflows] = await Promise.all([
    readPages(
      (a, b) =>
        supabase
          .from("agents")
          .select("id, company_id, kind, department, name, description, instructions, input_fields, output_format, memory_scope, visibility, publication, created_at, updated_at")
          .eq("created_by", me)
          .order("id")
          .range(a, b),
      strict,
    ),
    readPages((a, b) => supabase.from("workflows").select("id, company_id, name, description, scope, status, draft, created_at, updated_at").eq("owner_id", me).order("id").range(a, b), strict),
  ]);
  out.add(json("tools/tools.json", tools.map(({ company_id, ...t }) => ({ company: companies.get(company_id ?? "") ?? null, ...t }))));
  out.add(json("tools/workflows.json", workflows.map(({ company_id, ...w }) => ({ company: companies.get(company_id) ?? null, ...w }))));

  // Their own usage, in credits (never a cost).
  await addUsage(supabase, out, { userId: me }, companies, labels, job.locale);
}

/** Readable names of memories (the company's, a client's, a team's, a project's), with the person's rights. */
async function spaceNames(supabase: UserClient, ids: string[], companies: Map<string, string>, labels: ExportLabels): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const group of chunks(ids)) {
    const rows = must(await supabase.from("memory_spaces").select("id, kind, company_id, client:clients(name), team:teams(name), project:projects(name)").in("id", group));
    for (const s of rows) {
      const named = (s.client as { name: string } | null)?.name ?? (s.team as { name: string } | null)?.name ?? (s.project as { name: string } | null)?.name;
      names.set(s.id, named ?? companies.get(s.company_id) ?? labels.untitled);
    }
  }
  return names;
}

async function addMeetings(supabase: UserClient, out: Contents, ids: string[], me: string | null, labels: ExportLabels, when: (iso: string) => string) {
  const meetings: ExportMeeting[] = [];
  for (const group of chunks(ids)) {
    const rows = must(
      await supabase.from("meetings").select("id, title, started_at, duration_ms, created_by, status, report, meeting_type, client:clients(name), project:projects(name)").in("id", group).order("started_at"),
    );
    const segments = await readPages(
      (a, b) => supabase.from("meeting_segments").select("id, meeting_id, part_seq, idx, start_ms, speaker, content").in("meeting_id", group).order("meeting_id").order("part_seq").order("idx").order("id").range(a, b),
      strict,
    );
    const actions = await readPages(
      (a, b) => supabase.from("meeting_actions").select("id, meeting_id, position, action, owner_label, due, done_at").in("meeting_id", group).order("meeting_id").order("position").order("id").range(a, b),
      strict,
    );
    for (const m of rows) {
      const meeting: ExportMeeting = {
        id: m.id,
        title: m.title,
        startedAt: m.started_at,
        durationMs: m.duration_ms,
        mine: me !== null && m.created_by === me,
        client: (m.client as { name: string } | null)?.name ?? (m.project as { name: string } | null)?.name ?? null,
        report: (m.report as MeetingReport | null) ?? null,
        segments: segments.filter((s) => s.meeting_id === m.id).map((s) => ({ startMs: s.start_ms ?? 0, speaker: s.speaker, content: s.content })),
        actions: actions.filter((a) => a.meeting_id === m.id).map((a) => ({ action: a.action, owner: a.owner_label, due: a.due, done: Boolean(a.done_at) })),
      };
      meetings.push(meeting);
      out.add(text(`meetings/${day(m.started_at)} ${safeName(m.title, labels.untitled, 60)}.md`, meetingMarkdown(meeting, labels, when)));
    }
  }
  out.add(json("meetings/meetings.json", meetings));
}

/** Credits by month, person (the company's export), feature and model; the rows themselves in JSON. */
async function addUsage(supabase: UserClient, out: Contents, scope: { userId?: string; companyId?: string }, companies: Map<string, string>, labels: ExportLabels, locale: Locale, people?: Map<string, string>) {
  const rows = await readPages((a, b) => {
    let q = supabase.from("usage_events").select("id, company_id, user_id, feature, model_id, credits, credit_pool, status, created_at");
    q = scope.userId ? q.eq("user_id", scope.userId) : q.eq("company_id", scope.companyId!);
    return q.order("created_at").order("id").range(a, b);
  }, strict);
  const models = new Map(must(await supabase.from("ai_models").select("id, label")).map((m) => [m.id, m.label]));
  const person = (id: string | null) => (id ? (people?.get(id) ?? labels.formerMember) : labels.formerMember);
  const totals = new Map<string, { month: string; company: string | null; person: string | null; feature: string; model: string | null; credits: number; requests: number }>();
  for (const r of rows) {
    const month = r.created_at.slice(0, 7);
    const who = people ? person(r.user_id) : null;
    const model = r.model_id ? (models.get(r.model_id) ?? r.model_id) : null;
    const key = [month, r.company_id, who, r.feature, model].join("|");
    const t = totals.get(key) ?? { month, company: companies.get(r.company_id) ?? null, person: who, feature: r.feature, model, credits: 0, requests: 0 };
    t.credits += Number(r.credits ?? 0);
    t.requests += 1;
    totals.set(key, t);
  }
  const summary = [...totals.values()].map((t) => ({ ...t, credits: Math.round(t.credits * 100) / 100 }));
  out.add(
    json("usage/usage.json", {
      byMonth: summary,
      events: rows.map((r) => ({ at: r.created_at, ...(people ? { person: person(r.user_id) } : {}), feature: r.feature, model: r.model_id ? (models.get(r.model_id) ?? null) : null, credits: Number(r.credits ?? 0), pool: r.credit_pool, status: r.status })),
    }),
  );
  const t = (locale === "en" ? en : fr).dataExport.usage;
  out.add(
    text(
      "usage/usage.csv",
      csv(
        [t.month, ...(people ? [t.person] : []), t.feature, t.model, t.requests, t.credits],
        summary.map((s) => [s.month, ...(people ? [s.person] : []), s.feature, s.model, s.requests, s.credits]),
        locale === "fr" ? ";" : ",",
      ),
    ),
  );
}

// ─── What a company exports (its Owner) ─────────────────────────────────────

async function companyContents(supabase: UserClient, job: ExportJob, out: Contents): Promise<void> {
  const labels = labelsFor(job.locale);
  const when = formatter(job.locale);
  const id = job.companyId;

  const [company, ai, allowed, hide, terms, integrations, teams, categories, categoryMembers, grants] = await Promise.all([
    supabase.from("companies").select("id, name, industry, size_range, description, website, default_locale, created_at, onboarding_completed_at").eq("id", id).single(),
    supabase.from("company_ai_settings").select("*").eq("company_id", id).maybeSingle(),
    supabase.from("company_allowed_models").select("model_id").eq("company_id", id),
    supabase.from("company_hide_settings").select("default_modes, auto_categories, updated_at").eq("company_id", id).maybeSingle(),
    readPages((a, b) => supabase.from("sensitive_terms").select("id, term, category, created_at").eq("company_id", id).order("id").range(a, b), strict),
    supabase.from("company_integration_settings").select("disabled_providers, updated_at").eq("company_id", id).maybeSingle(),
    supabase.from("teams").select("id, name, created_at").eq("company_id", id).order("name"),
    supabase.from("permission_categories").select("id, name, description, system_key, created_at").eq("company_id", id).order("name"),
    readPages((a, b) => supabase.from("permission_category_members").select("category_id, user_id, added_at").eq("company_id", id).order("category_id").order("user_id").range(a, b), strict),
    readPages((a, b) => supabase.from("memory_space_grants").select("space_id, category_id, can_read, can_write").eq("company_id", id).order("space_id").order("category_id").range(a, b), strict),
  ]);
  const c = must(company);
  const companies = new Map([[c.id, c.name]]);

  // Members (no password, no secret: what the administration shows).
  const members = await readPages(
    (a, b) =>
      supabase
        .from("company_members")
        .select("user_id, role, admin_scopes, status, job_title, expertise, team_id, joined_at, deactivated_at, profile:profiles!company_members_user_id_fkey(full_name, email)")
        .eq("company_id", id)
        .order("user_id")
        .range(a, b),
    strict,
  );
  const people = new Map(members.map((m) => [m.user_id, (m.profile as { full_name: string | null; email: string } | null)?.full_name ?? (m.profile as { email: string } | null)?.email ?? labels.formerMember]));
  const teamNames = new Map(must(teams).map((t) => [t.id, t.name]));
  const categoryNames = new Map(must(categories).map((k) => [k.id, k.name]));

  out.add(
    json("company/company.json", {
      company: c,
      ai: must(ai),
      allowedModels: must(allowed).map((m) => m.model_id),
      hide: must(hide),
      sensitiveTerms: terms,
      plugins: must(integrations),
      teams: must(teams),
      permissionCategories: must(categories).map((k) => ({ ...k, members: categoryMembers.filter((m) => m.category_id === k.id).map((m) => people.get(m.user_id) ?? labels.formerMember) })),
    }),
  );
  out.add(
    json(
      "members/members.json",
      members.map((m) => ({
        name: (m.profile as { full_name: string | null } | null)?.full_name ?? null,
        email: (m.profile as { email: string } | null)?.email ?? null,
        role: m.role,
        adminScopes: m.admin_scopes,
        status: m.status,
        jobTitle: m.job_title,
        expertise: m.expertise,
        team: m.team_id ? (teamNames.get(m.team_id) ?? null) : null,
        joinedAt: m.joined_at,
        deactivatedAt: m.deactivated_at,
      })),
    ),
  );
  const t = (job.locale === "en" ? en : fr).dataExport.tables;
  out.add(
    text(
      "members/members.csv",
      csv(
        [t.name, t.email, t.role, t.status, t.jobTitle, t.team, t.joinedAt],
        members.map((m) => [
          (m.profile as { full_name: string | null } | null)?.full_name ?? "",
          (m.profile as { email: string } | null)?.email ?? "",
          m.role,
          m.status,
          m.job_title ?? "",
          m.team_id ? (teamNames.get(m.team_id) ?? "") : "",
          day(m.joined_at),
        ]),
        job.locale === "fr" ? ";" : ",",
      ),
    ),
  );

  // Clients and projects, with who is assigned to the restricted ones.
  const [clients, assignments, projects] = await Promise.all([
    readPages((a, b) => supabase.from("clients").select("id, name, visibility, sector, description, created_at, archived_at").eq("company_id", id).order("id").range(a, b), strict),
    readPages((a, b) => supabase.from("client_assignments").select("client_id, user_id, assigned_at, expires_at").eq("company_id", id).order("client_id").order("user_id").range(a, b), strict),
    readPages((a, b) => supabase.from("projects").select("id, client_id, name, description, created_at, archived_at").eq("company_id", id).order("id").range(a, b), strict),
  ]);
  const clientNames = new Map(clients.map((k) => [k.id, k.name]));
  out.add(
    json("clients/clients.json", {
      clients: clients.map((k) => ({ ...k, assigned: assignments.filter((a) => a.client_id === k.id).map((a) => ({ person: people.get(a.user_id) ?? labels.formerMember, since: a.assigned_at, until: a.expires_at })) })),
      projects: projects.map(({ client_id, ...p }) => ({ ...p, client: client_id ? (clientNames.get(client_id) ?? null) : null })),
    }),
  );
  out.add(
    text(
      "clients/clients.csv",
      csv(
        [t.name, t.visibility, t.sector, t.createdAt, t.archived],
        clients.map((k) => [k.name, k.visibility === "restricted" ? labels.restricted : labels.open, k.sector ?? "", day(k.created_at), k.archived_at ? day(k.archived_at) : ""]),
        job.locale === "fr" ? ";" : ",",
      ),
    ),
  );

  // Company memory and every shared memory (clients, teams, projects) the Owner may read; their documents.
  const spaceRows = must(await supabase.from("memory_spaces").select("id, kind, client_id, team_id, project_id, blocked_providers").eq("company_id", id));
  const spaceLabel = (s: (typeof spaceRows)[number]) =>
    s.client_id ? (clientNames.get(s.client_id) ?? labels.client) : s.team_id ? (teamNames.get(s.team_id) ?? s.kind) : s.project_id ? (projects.find((p) => p.id === s.project_id)?.name ?? s.kind) : c.name;
  const spaces = new Map(spaceRows.map((s) => [s.id, spaceLabel(s)]));
  out.add(
    json(
      "memory/memories.json",
      spaceRows.map((s) => ({
        id: s.id,
        kind: s.kind,
        name: spaces.get(s.id),
        keptAwayFrom: s.blocked_providers,
        access: grants.filter((g) => g.space_id === s.id).map((g) => ({ category: categoryNames.get(g.category_id) ?? null, read: g.can_read, write: g.can_write })),
      })),
    ),
  );
  const entries = await readPages(
    (a, b) => supabase.from("memory_entries").select("id, space_id, kind, status, title, content, source_type, author_id, created_at, updated_at, expires_at").eq("company_id", id).order("id").range(a, b),
    strict,
  );
  const exported: ExportEntry[] = entries.map((e) => ({
    id: e.id,
    space: spaces.get(e.space_id) ?? labels.untitled,
    kind: e.kind,
    status: e.status,
    title: e.title,
    content: e.content,
    author: e.author_id ? (people.get(e.author_id) ?? labels.formerMember) : null,
    createdAt: e.created_at,
    updatedAt: e.updated_at,
  }));
  out.add(json("memory/entries.json", exported));
  out.add(text("memory/entries.md", entriesMarkdown(labels.memoryEntries, exported, labels, when)));
  const documents = await readPages(
    (a, b) => supabase.from("documents").select("id, space_id, filename, mime_type, size_bytes, storage_path, status, uploaded_by, created_at").eq("company_id", id).order("id").range(a, b),
    strict,
  );
  out.add(
    json(
      "documents/documents.json",
      documents.map((d) => ({ name: d.filename, memory: spaces.get(d.space_id) ?? null, type: d.mime_type, size: d.size_bytes, status: d.status, addedBy: d.uploaded_by ? (people.get(d.uploaded_by) ?? labels.formerMember) : labels.formerMember, addedAt: d.created_at })),
    ),
  );
  for (const d of documents) out.addFile("memory-documents", d.storage_path, `documents/${safeName(spaces.get(d.space_id), "memory", 50)}/${safeName(d.filename, "document")}`, d.size_bytes);

  // Meetings linked to a client or a project (company work); never one private to someone.
  const linked = await readPages(
    (a, b) => supabase.from("meetings").select("id").eq("company_id", id).or("client_id.not.is.null,project_id.not.is.null").order("id").range(a, b),
    strict,
  );
  await addMeetings(supabase, out, linked.map((m) => m.id), null, labels, when);

  // Tools (the team's and the company's; the Owner's own), apps settings, workflows (the company's, the Owner's).
  const [tools, appSettings, workflows] = await Promise.all([
    readPages(
      (a, b) =>
        supabase
          .from("agents")
          .select("id, kind, department, name, description, instructions, input_fields, output_format, memory_scope, visibility, publication, team_id, created_by, created_at, updated_at")
          .eq("company_id", id)
          .or(`visibility.in.(team,company),created_by.eq.${job.userId}`)
          .order("id")
          .range(a, b),
      strict,
    ),
    readPages(
      (a, b) =>
        supabase.from("company_agent_settings").select("agent_id, enabled, enabled_roles, instructions_addition, tone, default_model, memory_scope, credit_budget, variants, updated_at").eq("company_id", id).order("agent_id").range(a, b),
      strict,
    ),
    readPages(
      (a, b) =>
        supabase
          .from("workflows")
          .select("id, name, description, scope, status, owner_id, draft, created_at, updated_at")
          .eq("company_id", id)
          .or(`scope.eq.company,owner_id.eq.${job.userId}`)
          .order("id")
          .range(a, b),
      strict,
    ),
  ]);
  out.add(
    json(
      "tools/tools.json",
      tools.map(({ created_by, team_id, ...k }) => ({ ...k, team: team_id ? (teamNames.get(team_id) ?? null) : null, author: created_by ? (people.get(created_by) ?? labels.formerMember) : labels.formerMember })),
    ),
  );
  out.add(json("tools/apps-settings.json", appSettings));
  out.add(json("tools/workflows.json", workflows.map(({ owner_id, ...w }) => ({ ...w, author: people.get(owner_id) ?? labels.formerMember }))));

  await addUsage(supabase, out, { companyId: id }, companies, labels, job.locale, people);

  // The activity log: what happened, who did it, never content (it holds none).
  const activity = await readPages(
    (a, b) => supabase.from("audit_log").select("id, created_at, action, actor_id, target_type, target_id, metadata").eq("company_id", id).eq("scope", "company").order("created_at").order("id").range(a, b),
    strict,
  );
  out.add(json("activity/activity.json", activity.map(({ actor_id, ...e }) => ({ ...e, by: actor_id ? (people.get(actor_id) ?? labels.formerMember) : null }))));
  out.add(
    text(
      "activity/activity.csv",
      csv(
        [t.date, t.person, t.action, t.target],
        activity.map((e) => [e.created_at, e.actor_id ? (people.get(e.actor_id) ?? labels.formerMember) : "", e.action, e.target_type ?? ""]),
        job.locale === "fr" ? ";" : ",",
      ),
    ),
  );
}

// ─── Writing ───────────────────────────────────────────────────────────────────

async function readBinary(supabase: UserClient, b: Binary): Promise<Uint8Array | null> {
  if (b.avatar) {
    const blob = await readAvatarFile(b.source);
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  }
  const { data, error } = await supabase.storage.from(b.bucket).download(b.source);
  if (error || !data) return null;
  return new Uint8Array(await data.arrayBuffer());
}

const readmeFor = (locale: Locale, kind: ExportKind): ReadmeText => {
  const t = (locale === "en" ? en : fr).dataExport.readme;
  return { ...t, intro: kind === "company" ? t.introCompany : t.introPersonal, parts: t.parts };
};

/**
 * Builds the export, uploads it part by part to the person's folder and marks it ready; on any failure,
 * marks it failed (its partial files are queued for removal). Never throws.
 */
export async function buildExport(supabase: UserClient, job: ExportJob): Promise<"ready" | "failed"> {
  const started = Date.now();
  const out = new Contents();
  try {
    if (job.kind === "company") await companyContents(supabase, job, out);
    else await personalContents(supabase, job, out);

    // Parts planned on declared sizes (README room kept in the first); the first part is written last, so its
    // README names every file that could not be included, those that failed to download too.
    const parts = planParts(out.textBytes + 32_768, out.binaries, EXPORT_PART_BYTES);
    const written: { path: string; size: number }[] = [];
    let total = 0;
    for (let i = parts.length - 1; i >= 0; i--) {
      const entries: Zippable = {};
      for (const b of parts[i]) {
        const bytes = await readBinary(supabase, b);
        if (!bytes) {
          out.omitted.push(b.path);
          continue;
        }
        entries[b.path] = [bytes, { level: 0 }];
      }
      if (i === 0) {
        const generatedAt = new Date().toISOString().slice(0, 16).replace("T", " ");
        const readmeText = readme({ generatedAt, fr: readmeFor("fr", job.kind), en: readmeFor("en", job.kind), parts: [...out.folders].sort(), omitted: out.omitted, partCount: parts.length });
        entries["README.md"] = [text("README.md", readmeText).data, { level: 6 }];
        for (const f of out.texts) entries[f.path] = [f.data, { level: 6 }];
      }
      const zip = zipSync(entries);
      const path = `${job.userId}/${job.id}/part-${i + 1}.zip`;
      const { error } = await supabase.storage.from("data-exports").upload(path, zip, { contentType: "application/zip", upsert: false });
      if (error) throw new ExportFailure("upload_failed");
      written.unshift({ path, size: zip.byteLength });
      total += zip.byteLength;
    }
    const { error } = await supabase.rpc("finish_data_export", { p_export: job.id, p_files: written, p_size: total });
    if (error) throw new ExportFailure(`finish_${error.code ?? "failed"}`);
    logEvent("info", "lifecycle.export_ready", { kind: job.kind, parts: written.length, bytes: total, files: out.binaries.length, omitted: out.omitted.length, ms: Date.now() - started });
    return "ready";
  } catch (error) {
    const code = error instanceof ExportFailure ? error.code : error instanceof Error && error.message === "page_read_failed" ? "read_failed" : "build_failed";
    logEvent("warn", "lifecycle.export_failed", { kind: job.kind, code, ms: Date.now() - started });
    await supabase.rpc("fail_data_export", { p_export: job.id, p_code: code });
    return "failed";
  }
}
