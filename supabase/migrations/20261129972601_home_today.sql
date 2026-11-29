-- Mission 26 — daily intelligence and the home page (docs/ARCHITECTURE.md §A3 "Daily view", §26).
-- Additive only: one personal table and three partial indexes for the home's bounded lists.

-- ─── 1. A person's own to-dos ("Ajouter une tâche" on the home) ─────────────────────────────────
-- The customers' app had no task object: meetings' actions belong to a meeting, memory tasks to a memory
-- everyone with its rights reads, Studio's tasks to our team. A to-do a person writes for themselves is none
-- of those, so it gets this minimal table: personal like `personal_memory` (only its owner reads or changes
-- it — no Admin, no Owner, not our team), no sharing, no assignment. It goes with the account (profile) and
-- with the company (cascade); it is in the person's data export.
create table public.personal_tasks (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 300),
  due_on date,
  done_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index personal_tasks_open on public.personal_tasks (user_id, company_id, created_at desc) where done_at is null;
create trigger personal_tasks_updated_at before update on public.personal_tasks
  for each row execute function private.touch_updated_at();

alter table public.personal_tasks enable row level security;
revoke all on public.personal_tasks from anon, authenticated;
grant select, delete on public.personal_tasks to authenticated;
-- The owner is the session (default), never a column the person sends.
grant insert (company_id, title, due_on) on public.personal_tasks to authenticated;
grant update (title, due_on, done_at) on public.personal_tasks to authenticated;
create policy personal_tasks_own on public.personal_tasks
  for all to authenticated
  using (user_id = (select auth.uid()) and private.is_company_member(company_id))
  with check (user_id = (select auth.uid()) and private.is_company_member(company_id));

-- Bounded: 200 open to-dos per person and company (the home lists the first ones; nobody needs more here).
create function private.personal_tasks_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.personal_tasks t where t.company_id = new.company_id and t.user_id = new.user_id and t.done_at is null) >= 200 then
    perform private.fail('limit_reached');
  end if;
  return new;
end;
$$;
revoke all on function private.personal_tasks_limit() from public, anon, authenticated;
create trigger personal_tasks_limit before insert on public.personal_tasks
  for each row execute function private.personal_tasks_limit();

-- ─── 2. Indexes for the home's other lists (each bounded, read with the person's session) ──────────
-- Tasks and deadlines in the memories a person may read (Consciousness 2.0 kinds).
create index memory_entries_todo on public.memory_entries (company_id, created_at desc)
  where kind in ('task', 'deadline') and status = 'active';
-- Documents a person added whose reading failed ("À regarder").
create index documents_failed_uploader on public.documents (uploaded_by, updated_at desc) where status = 'failed';
-- The workflows a person is the author of (their failed runs).
create index workflows_owner on public.workflows (owner_id, company_id);
