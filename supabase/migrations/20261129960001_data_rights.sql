-- Mission 07 part 2 (docs/MASTER_PLAN.md §07, docs/SECURITY.md "Export and deletion"): a person's and a
-- company's data, exported and deleted.
--
-- 1. A person can be deleted while what belongs to the company stays: a document, a conversation file or a
--    shared meeting keeps its row with its author emptied ("Ancien membre"), instead of blocking the deletion
--    (documents) or taking the shared content with it (conversation files, shared meetings).
-- 2. Stored files to remove (`storage_purge_queue`): written in the same transaction as the rows that led to
--    them, so a deletion never leaves a file nobody can reach; our server removes them right away, and our
--    clock again for anything left (src/modules/lifecycle/server/erasure.ts).
-- 3. Exports (`data_exports`, bucket `data-exports`): asked by the person with their own session, built with
--    it (RLS decides what is in it), kept 24 hours, readable by the person who asked only.
-- 4. Company deletion: scheduled by the Owner (name retyped), reversible during a grace period our team sets
--    (default 30 days); meanwhile the company's AI is stopped (no credits) and its connected apps too; then
--    our clock deletes it in bounded batches (`company_purge_step`).
-- 5. Account deletion (`erase_my_account`): the person's own account only (auth.uid()), never an Owner's.
--
-- Additive: two tables, one bucket, columns, functions, policies. Two foreign keys are replaced in this file
-- (same names, ON DELETE SET NULL instead of CASCADE) and three columns become nullable; three functions are
-- replaced with one more column returned. Nothing is deleted by this migration.

-- ─── 1. A person can go, the company's content stays ─────────────────────────
alter table public.documents alter column uploaded_by drop not null;

alter table public.conversation_attachments alter column uploaded_by drop not null;
alter table public.conversation_attachments drop constraint conversation_attachments_uploaded_by_fkey;
alter table public.conversation_attachments add constraint conversation_attachments_uploaded_by_fkey
  foreign key (uploaded_by) references public.profiles (id) on delete set null;

alter table public.meetings alter column created_by drop not null;
alter table public.meetings drop constraint meetings_created_by_fkey;
alter table public.meetings add constraint meetings_created_by_fkey
  foreign key (created_by) references public.profiles (id) on delete set null;

comment on column public.meetings.created_by is
  'Its creator (null: a former member; a meeting shared or linked when its creator deleted their account stays, read-only).';

-- ─── 2. Files to remove ─────────────────────────────────────────────────────
create table public.storage_purge_queue (
  bucket text not null check (bucket ~ '^[a-z0-9-]{1,63}$'),
  name text not null check (length(name) between 1 and 1024),
  reason text not null check (reason in ('account', 'company', 'export')),
  attempts smallint not null default 0,
  created_at timestamptz not null default now(),
  primary key (bucket, name)
);
comment on table public.storage_purge_queue is
  'Stored files whose rows were deleted (an account, a company, an expired export): removed by our server. Server only.';
create index storage_purge_queue_created on public.storage_purge_queue (created_at);
alter table public.storage_purge_queue enable row level security;
revoke all on public.storage_purge_queue from anon, authenticated;

-- ─── 3. Exports ─────────────────────────────────────────────────────────────
create table public.data_exports (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('personal', 'company')),
  status text not null default 'running' check (status in ('running', 'ready', 'failed', 'expired')),
  -- The ZIP parts: [{ "path": "<user>/<export>/part-1.zip", "size": 123 }].
  files jsonb not null default '[]'::jsonb check (jsonb_typeof(files) = 'array'),
  size_bytes bigint check (size_bytes >= 0),
  error_code text check (length(error_code) <= 60),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  expires_at timestamptz
);
comment on table public.data_exports is
  'A person''s or a company''s export (ZIP). Readable by the person who asked only; never by our team.';
create index data_exports_user on public.data_exports (user_id, created_at desc);
create index data_exports_company on public.data_exports (company_id);
create index data_exports_running on public.data_exports (created_at) where status = 'running';
create index data_exports_ready on public.data_exports (expires_at) where status = 'ready';
-- One export of each kind at a time per person.
create unique index data_exports_one_running on public.data_exports (user_id, kind) where status = 'running';

alter table public.data_exports enable row level security;
revoke all on public.data_exports from anon, authenticated;
grant select on public.data_exports to authenticated;
create policy data_exports_own on public.data_exports for select to authenticated
  using (user_id = (select auth.uid()));

-- How long a finished export can be downloaded (founder decision to confirm: DEPENDENCIES_AND_BLOCKERS).
create function private.export_keep_hours() returns integer
language sql immutable set search_path = '' as $$ select 24 $$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('data-exports', 'data-exports', false, 52428800, array['application/zip'])
on conflict (id) do nothing;

-- Files live at "<user>/<export>/part-N.zip": written by the person while their export runs, read by them
-- while it is ready and not expired (a short signed link made with their session). Nobody else, our team included.
create policy data_exports_files_select on storage.objects for select to authenticated
  using (
    bucket_id = 'data-exports'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (
      select 1 from public.data_exports e
       where e.id = private.try_uuid((storage.foldername(name))[2]) and e.user_id = (select auth.uid())
         and (e.status = 'running' or (e.status = 'ready' and e.expires_at > now()))
    )
  );
create policy data_exports_files_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'data-exports'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (
      select 1 from public.data_exports e
       where e.id = private.try_uuid((storage.foldername(name))[2]) and e.user_id = (select auth.uid()) and e.status = 'running'
    )
  );

-- Asks for an export: an active member of an active company (the company's: its Owner only), one of each
-- kind at a time. Returns its id; the person's own session then builds it.
create function public.request_data_export(p_company uuid, p_kind text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if (select auth.uid()) is null then perform private.fail('not_authenticated'); end if;
  if p_kind is null or p_kind not in ('personal', 'company') then perform private.fail('validation'); end if;
  if not private.is_company_member(p_company) then perform private.fail('forbidden'); end if;
  if p_kind = 'company' and not private.is_company_owner(p_company) then perform private.fail('owner_only'); end if;
  begin
    insert into public.data_exports (company_id, user_id, kind) values (p_company, (select auth.uid()), p_kind)
    returning id into v_id;
  exception when unique_violation then
    perform private.fail('export_running');
  end;
  perform private.log_event('company', p_company, 'data.export_requested', 'data_export', v_id::text, jsonb_build_object('kind', p_kind));
  return v_id;
end;
$$;

-- The person's own export is written: its parts must be in its own folder. Ready for 24 hours.
create function public.finish_data_export(p_export uuid, p_files jsonb, p_size bigint) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.data_exports;
  v_expires timestamptz := now() + make_interval(hours => private.export_keep_hours());
begin
  select * into v_row from public.data_exports where id = p_export and user_id = (select auth.uid()) for update;
  if v_row.id is null then perform private.fail('not_found'); end if;
  if v_row.status <> 'running' then perform private.fail('conflict'); end if;
  if jsonb_typeof(p_files) is distinct from 'array' or jsonb_array_length(p_files) not between 1 and 50 then perform private.fail('validation'); end if;
  if exists (
    select 1 from jsonb_array_elements(p_files) f
     where not exists (
       select 1 from storage.objects o
        where o.bucket_id = 'data-exports' and o.name = f ->> 'path'
          and split_part(o.name, '/', 1) = v_row.user_id::text and split_part(o.name, '/', 2) = v_row.id::text)
  ) then
    perform private.fail('not_found');
  end if;
  update public.data_exports
     set status = 'ready', files = p_files, size_bytes = greatest(coalesce(p_size, 0), 0), finished_at = now(), expires_at = v_expires, error_code = null
   where id = p_export;
  return v_expires;
end;
$$;

-- The person's own export could not be built: failed, its partial files queued for removal.
create function public.fail_data_export(p_export uuid, p_code text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.data_exports;
  v_n integer;
begin
  select * into v_row from public.data_exports where id = p_export and user_id = (select auth.uid()) for update;
  if v_row.id is null or v_row.status <> 'running' then return; end if;
  update public.data_exports set status = 'failed', error_code = left(coalesce(p_code, 'unknown'), 60), finished_at = now() where id = p_export;
  with queued as (
    insert into public.storage_purge_queue (bucket, name, reason)
    select o.bucket_id, o.name, 'export' from storage.objects o
     where o.bucket_id = 'data-exports' and split_part(o.name, '/', 1) = v_row.user_id::text and split_part(o.name, '/', 2) = v_row.id::text
    on conflict do nothing returning 1
  ) select count(*) into v_n from queued;
end;
$$;

-- Our clock: exports still "running" past their lease (the server that built them stopped) are failed;
-- ready ones past their 24 hours expire. Their files are queued for removal either way.
create function public.lifecycle_data_exports(p_stale_minutes integer default 20, p_limit integer default 200)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_ids uuid[];
  v_n integer;
begin
  with stale as (
    update public.data_exports e set status = 'failed', error_code = 'interrupted', finished_at = now()
     where e.id in (
       select x.id from public.data_exports x
        where x.status = 'running' and x.created_at < now() - make_interval(mins => greatest(coalesce(p_stale_minutes, 20), 5))
        order by x.created_at limit least(greatest(coalesce(p_limit, 200), 1), 1000))
    returning e.id
  ), expired as (
    update public.data_exports e set status = 'expired', files = '[]'::jsonb
     where e.id in (
       select x.id from public.data_exports x
        where x.status = 'ready' and x.expires_at <= now()
        order by x.expires_at limit least(greatest(coalesce(p_limit, 200), 1), 1000))
    returning e.id
  )
  select array_agg(id) into v_ids from (select id from stale union all select id from expired) t;
  if v_ids is null then return 0; end if;
  with queued as (
    insert into public.storage_purge_queue (bucket, name, reason)
    select o.bucket_id, o.name, 'export' from storage.objects o
     where o.bucket_id = 'data-exports' and split_part(o.name, '/', 2) = any (array(select unnest(v_ids)::text))
    on conflict do nothing returning 1
  ) select count(*) into v_n from queued;
  return coalesce(array_length(v_ids, 1), 0);
end;
$$;

revoke all on function private.export_keep_hours() from public, anon, authenticated;
revoke all on function public.request_data_export(uuid, text), public.finish_data_export(uuid, jsonb, bigint),
  public.fail_data_export(uuid, text), public.lifecycle_data_exports(integer, integer) from public, anon, authenticated;
grant execute on function public.request_data_export(uuid, text), public.finish_data_export(uuid, jsonb, bigint),
  public.fail_data_export(uuid, text) to authenticated;
grant execute on function public.lifecycle_data_exports(integer, integer) to service_role;

-- ─── 4. Company deletion ────────────────────────────────────────────────────
alter table public.companies
  add column deletion_requested_at timestamptz,
  add column deletion_due_at timestamptz,
  add column deletion_requested_by uuid references public.profiles (id) on delete set null;
comment on column public.companies.deletion_due_at is
  'Deletion scheduled by the Owner: reversible until then; afterwards our clock deletes everything. Null: not scheduled.';
create index companies_deletion_due on public.companies (deletion_due_at) where deletion_due_at is not null;

alter table public.platform_settings
  add column company_deletion_grace_days integer not null default 30 check (company_deletion_grace_days between 1 and 365);
comment on column public.platform_settings.company_deletion_grace_days is
  'Days between an Owner scheduling the company''s deletion and our clock deleting it (founder decision to confirm).';

create function private.company_deleting(p_company uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.companies c where c.id = p_company and c.deletion_due_at is not null);
$$;

-- The grace period, for the Owner's dialog (a number, nothing else from our settings).
create function public.company_deletion_grace_days() returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce((select s.company_deletion_grace_days from public.platform_settings s where s.id), 30);
$$;

create function public.schedule_company_deletion(p_company uuid, p_confirm_name text) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_company public.companies;
  v_due timestamptz;
  v_days integer := public.company_deletion_grace_days();
begin
  if not private.is_company_owner(p_company) then perform private.fail('owner_only'); end if;
  select * into v_company from public.companies where id = p_company for update;
  if lower(btrim(coalesce(p_confirm_name, ''))) <> lower(btrim(v_company.name)) then perform private.fail('company_name_mismatch'); end if;
  if v_company.deletion_due_at is not null then perform private.fail('deletion_scheduled'); end if;
  v_due := now() + make_interval(days => v_days);
  update public.companies
     set deletion_requested_at = now(), deletion_due_at = v_due, deletion_requested_by = (select auth.uid())
   where id = p_company;
  perform private.log_event('company', p_company, 'company.deletion_scheduled', 'company', p_company::text,
    jsonb_build_object('due_at', v_due, 'days', v_days));
  return v_due;
end;
$$;

create function public.cancel_company_deletion(p_company uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_due timestamptz;
begin
  if not private.is_company_owner(p_company) then perform private.fail('owner_only'); end if;
  select deletion_due_at into v_due from public.companies where id = p_company for update;
  if v_due is null then perform private.fail('not_found'); end if;
  if v_due <= now() then perform private.fail('grace_over'); end if;
  update public.companies set deletion_requested_at = null, deletion_due_at = null, deletion_requested_by = null where id = p_company;
  perform private.log_event('company', p_company, 'company.deletion_cancelled', 'company', p_company::text, '{}'::jsonb);
end;
$$;

create function public.platform_set_deletion_grace(p_days integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_platform_admin() then perform private.fail('forbidden'); end if;
  if p_days is null or p_days not between 1 and 365 then perform private.fail('validation'); end if;
  update public.platform_settings set company_deletion_grace_days = p_days, updated_by = (select auth.uid()), updated_at = now() where id;
  perform private.log_event('platform', null, 'settings.deletion_grace', 'platform_settings', 'company_deletion_grace_days', jsonb_build_object('days', p_days));
end;
$$;

revoke all on function private.company_deleting(uuid) from public, anon, authenticated;
revoke all on function public.company_deletion_grace_days(), public.schedule_company_deletion(uuid, text),
  public.cancel_company_deletion(uuid), public.platform_set_deletion_grace(integer) from public, anon, authenticated;
grant execute on function public.company_deletion_grace_days(), public.schedule_company_deletion(uuid, text),
  public.cancel_company_deletion(uuid), public.platform_set_deletion_grace(integer) to authenticated;

-- The people of a company being deleted see it (the app says why the AI stopped): one more column.
drop function public.my_memberships();
create function public.my_memberships()
returns table (company_id uuid, company_name text, company_status public.company_status, role public.company_role,
  admin_scopes text[], member_status public.member_status, onboarding_completed_at timestamptz, deletion_due_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select c.id, c.name, c.status, m.role, m.admin_scopes, m.status, c.onboarding_completed_at, c.deletion_due_at
  from public.company_members m join public.companies c on c.id = m.company_id
  where m.user_id = (select auth.uid())
  order by m.joined_at;
$$;
revoke all on function public.my_memberships() from public, anon;
grant execute on function public.my_memberships() to authenticated, service_role;

-- During the grace period the company has no credits: every AI path stops (chat, apps, tasks, workflows,
-- meetings, dictation, documents' index) — the app says why. Same signatures.
create or replace function public.my_quota_status(p_company uuid)
returns table (period_start timestamptz, company_limit numeric, company_used numeric, user_limit numeric, user_used numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_company_member(p_company) then perform private.fail('forbidden'); end if;
  return query
  select q.period_start, case when private.company_deleting(p_company) then 0::numeric else q.company_limit end,
         q.company_used, q.user_limit, q.user_used
    from private.quota_status(p_company, (select auth.uid())) q;
end;
$$;

create or replace function public.workflow_quota_status(p_company uuid, p_user uuid)
returns table (period_start timestamptz, company_limit numeric, company_used numeric, user_limit numeric, user_used numeric)
language sql stable security definer set search_path = '' as $$
  select q.period_start, case when private.company_deleting(p_company) then 0::numeric else q.company_limit end,
         q.company_used, q.user_limit, q.user_used
    from private.quota_status(p_company, p_user) q;
$$;

-- Our console: the state and the date only.
drop function public.platform_list_companies();
create function public.platform_list_companies()
returns table (id uuid, name text, status public.company_status, plan_id uuid, plan_name text, seat_limit integer,
  active_seats bigint, pending_invitations bigint, owner_email text, created_at timestamptz, deletion_due_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_platform_admin() then perform private.fail('forbidden'); end if;
  return query
  select c.id, c.name, c.status, c.plan_id, pl.name, pl.seat_limit,
    (select count(*) from public.company_members m where m.company_id = c.id and m.status = 'active'),
    (select count(*) from public.invitations i where i.company_id = c.id and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()),
    coalesce(
      (select p.email from public.company_members m join public.profiles p on p.id = m.user_id where m.company_id = c.id and m.role = 'owner'),
      (select i.email from public.invitations i where i.company_id = c.id and i.role = 'owner' and i.accepted_at is null and i.revoked_at is null order by i.created_at desc limit 1)
    ),
    c.created_at, c.deletion_due_at
  from public.companies c
  left join public.plans pl on pl.id = c.plan_id
  order by c.created_at desc;
end;
$$;
revoke all on function public.platform_list_companies() from public, anon;
grant execute on function public.platform_list_companies() to authenticated, service_role;

-- ─── 5. Account deletion ────────────────────────────────────────────────────
-- The signed-in person's own account (never anyone else's: auth.uid()), after they retyped their e-mail.
-- An Owner cannot: the company would have nobody to run it (they delete the company first; their account
-- goes with it at the end of the grace period). What is only theirs goes now; what belongs to the company
-- stays with an empty author ("Ancien membre"): their entries in shared memories, documents, messages in
-- group conversations. Their files are queued (our server removes them, then the account itself).
create function public.erase_my_account(p_confirm_email text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_email text;
  v_private uuid[];
  v_meetings_gone uuid[];
  v_meetings_kept uuid[];
  v_conv record;
  v_heir uuid;
  v_owner uuid;
  v_counts jsonb;
  v_n integer;
  v_company uuid;
  v_files jsonb;
begin
  if v_user is null then perform private.fail('not_authenticated'); end if;
  select u.email into v_email from auth.users u where u.id = v_user;
  if lower(btrim(coalesce(p_confirm_email, ''))) <> lower(btrim(coalesce(v_email, ''))) then perform private.fail('email_mismatch'); end if;
  if exists (select 1 from public.company_members m where m.user_id = v_user and m.role = 'owner') then perform private.fail('sole_owner'); end if;
  -- Our team's accounts are managed from our console (Équipe), never from here.
  if exists (select 1 from public.platform_admins a where a.user_id = v_user) then perform private.fail('forbidden'); end if;

  -- What goes: conversations nobody else is in, meetings neither shared nor linked.
  v_private := array(
    select c.id from public.conversations c
     where c.owner_id = v_user
       and not exists (select 1 from public.conversation_participants p where p.conversation_id = c.id and p.user_id <> v_user));
  v_meetings_gone := array(
    select mt.id from public.meetings mt
     where mt.created_by = v_user and mt.client_id is null and mt.project_id is null
       and not exists (select 1 from public.meeting_shares s where s.meeting_id = mt.id));
  v_meetings_kept := array(select mt.id from public.meetings mt where mt.created_by = v_user and not (mt.id = any (v_meetings_gone)));

  v_counts := jsonb_build_object(
    'conversations', coalesce(array_length(v_private, 1), 0),
    'meetings', coalesce(array_length(v_meetings_gone, 1), 0),
    'meetings_kept', coalesce(array_length(v_meetings_kept, 1), 0),
    'notes', (select count(*) from public.personal_memory n where n.user_id = v_user),
    'connections', (select count(*) from public.integration_connections ic where ic.owner_id = v_user),
    'workflows', (select count(*) from public.workflows w where w.owner_id = v_user and w.scope = 'personal'),
    'tools', (select count(*) from public.agents a where a.created_by = v_user and a.visibility = 'private'));

  -- Files first, in the same transaction as their rows: the avatar, exports, the private conversations'
  -- files, every meeting recording (a shared meeting keeps its transcript and report, not the voice).
  with queued as (
    insert into public.storage_purge_queue (bucket, name, reason)
    select o.bucket_id, o.name, 'account' from storage.objects o
     where (o.bucket_id in ('avatars', 'data-exports') and split_part(o.name, '/', 1) = v_user::text)
        or (o.bucket_id in ('chat-attachments', 'render-media', 'render-outputs') and split_part(o.name, '/', 1) = any (array(select unnest(v_private)::text)))
        or (o.bucket_id = 'meeting-media' and split_part(o.name, '/', 1) = any (array(select unnest(v_meetings_gone || v_meetings_kept)::text)))
    on conflict do nothing returning bucket, name
  ) select coalesce(jsonb_agg(jsonb_build_object('bucket', bucket, 'name', name)), '[]'::jsonb) into v_files from queued;

  -- One line per company in its activity log (counts only), written while the person is still a member.
  for v_company in select m.company_id from public.company_members m where m.user_id = v_user loop
    perform private.log_event('company', v_company, 'account.deleted', 'member', null, v_counts);
  end loop;

  with gone as (delete from public.conversations c where c.id = any (v_private) returning 1) select count(*) into v_n from gone;

  -- Group conversations they were responsible for: handed to a colleague already in them (an active one
  -- first, a manager before a participant before a reader, the earliest), who keeps their own starting point.
  for v_conv in
    select c.id, c.company_id from public.conversations c where c.owner_id = v_user
  loop
    select p.user_id into v_heir
      from public.conversation_participants p
      left join public.company_members m on m.company_id = v_conv.company_id and m.user_id = p.user_id
     where p.conversation_id = v_conv.id and p.user_id <> v_user
     order by (m.status = 'active') desc nulls last,
              case p.role when 'manager' then 0 when 'participant' then 1 else 2 end, p.joined_at, p.user_id
     limit 1;
    if v_heir is null then
      with gone as (delete from public.conversations c where c.id = v_conv.id returning 1) select count(*) into v_n from gone;
      continue;
    end if;
    update public.conversations set owner_id = v_heir where id = v_conv.id;
    update public.conversation_participants set role = 'owner' where conversation_id = v_conv.id and user_id = v_heir;
    perform private.log_event('company', v_conv.company_id, 'conversation.owner_left', 'conversation', v_conv.id::text, jsonb_build_object('user_id', v_heir));
  end loop;

  -- Meetings: the private ones go; shared or linked ones stay without their recording.
  with gone as (delete from public.meetings mt where mt.id = any (v_meetings_gone) returning 1) select count(*) into v_n from gone;
  with gone as (delete from public.meeting_parts pt where pt.meeting_id = any (v_meetings_kept) returning 1) select count(*) into v_n from gone;
  update public.meetings set source_path = null where id = any (v_meetings_kept) and source_path is not null;

  -- Workflows: personal ones go; the company's they ran are handed to its Owner, paused (playing one again
  -- makes the person who plays it its author, with the usual warning).
  with gone as (delete from public.workflows w where w.owner_id = v_user and w.scope = 'personal' returning 1) select count(*) into v_n from gone;
  for v_conv in select w.id, w.company_id from public.workflows w where w.owner_id = v_user loop
    select m.user_id into v_owner from public.company_members m where m.company_id = v_conv.company_id and m.role = 'owner';
    if v_owner is null then
      with gone as (delete from public.workflows w where w.id = v_conv.id returning 1) select count(*) into v_n from gone;
    else
      update public.workflows set owner_id = v_owner, status = 'paused', next_run_at = null where id = v_conv.id;
      perform private.log_event('company', v_conv.company_id, 'workflow.paused', 'workflow', v_conv.id::text, jsonb_build_object('reason', 'author_left'));
    end if;
  end loop;

  -- Tools only they could see; connected accounts (their tokens go with them); invitations to their address.
  with gone as (delete from public.agents a where a.created_by = v_user and a.visibility = 'private' and a.company_id is not null returning 1) select count(*) into v_n from gone;
  with gone as (delete from public.integration_connections ic where ic.owner_id = v_user returning 1) select count(*) into v_n from gone;
  with gone as (delete from public.invitations i where i.accepted_by = v_user or lower(i.email) = lower(v_email) returning 1) select count(*) into v_n from gone;

  -- The rest of what is theirs alone (personal memory, imports, favourites, quotas, assignments, shares,
  -- outputs, requests, rate counters…) goes with the profile when our server deletes the account; authors
  -- of shared content are emptied by the foreign keys (ON DELETE SET NULL).
  return jsonb_build_object('counts', v_counts, 'files', v_files);
end;
$$;

revoke all on function public.erase_my_account(text) from public, anon, authenticated;
grant execute on function public.erase_my_account(text) to authenticated;

-- ─── 6. Company purge (our clock, after the grace period) ────────────────────
create function public.company_purge_due(p_limit integer default 5) returns table (id uuid)
language sql stable security definer set search_path = '' as $$
  select c.id from public.companies c
   where c.deletion_due_at is not null and c.deletion_due_at <= now()
   order by c.deletion_due_at
   limit least(greatest(coalesce(p_limit, 5), 1), 50);
$$;

-- One bounded step of a due company's deletion; called again and again until it answers "done":
--   files    — its stored files queued (all of them, before any row that leads to them goes);
--   rows     — one table's rows, a batch at a time, in an order that keeps every trigger working;
--   accounts — the people who belonged to this company only: our server deletes their accounts;
--   done     — the company row itself (what is left cascades) and a line in our log (no name, no content).
create function public.company_purge_step(p_company uuid, p_limit integer default 2000) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 2000), 1), 10000);
  v_due timestamptz;
  v_n integer;
  v_table text;
  v_users uuid[];
begin
  select c.deletion_due_at into v_due from public.companies c where c.id = p_company;
  if not found then return jsonb_build_object('phase', 'done', 'count', 0); end if;
  if v_due is null or v_due > now() then perform private.fail('not_due'); end if;
  -- Past its date, the company is closed while it goes: its people see the "paused" screen and RLS gives them
  -- nothing more (no row or file added behind the purge).
  update public.companies set status = 'suspended' where id = p_company and status <> 'suspended';

  with picked as (
    select o.bucket_id as bucket, o.name from storage.objects o
      join public.conversations c on c.id::text = split_part(o.name, '/', 1) and c.company_id = p_company
     where o.bucket_id in ('chat-attachments', 'render-media', 'render-outputs')
    union all
    select o.bucket_id, o.name from storage.objects o
      join public.memory_spaces s on s.id::text = split_part(o.name, '/', 1) and s.company_id = p_company
     where o.bucket_id = 'memory-documents'
    union all
    select o.bucket_id, o.name from storage.objects o
      join public.meetings m on m.id::text = split_part(o.name, '/', 1) and m.company_id = p_company
     where o.bucket_id = 'meeting-media'
    union all
    select o.bucket_id, o.name from storage.objects o
      join public.data_exports e on e.id::text = split_part(o.name, '/', 2) and e.company_id = p_company
     where o.bucket_id = 'data-exports'
  ), fresh as (
    select p.bucket, p.name from picked p
     where not exists (select 1 from public.storage_purge_queue q where q.bucket = p.bucket and q.name = p.name)
     limit v_limit
  ), queued as (
    insert into public.storage_purge_queue (bucket, name, reason) select bucket, name, 'company' from fresh
    on conflict do nothing returning 1
  ) select count(*) into v_n from queued;
  if v_n > 0 then return jsonb_build_object('phase', 'files', 'count', v_n); end if;

  -- A fact replaced by another is restored when that one goes (a trigger): links cut first, so a batch
  -- never changes a row it is deleting.
  update public.memory_entries set superseded_by = null
   where company_id = p_company and superseded_by is not null;

  foreach v_table in array array[
    'message_sources', 'messages', 'conversation_attachments', 'hide_mappings', 'chat_plugin_actions',
    'conversation_summaries', 'memory_jobs', 'render_jobs', 'conversations',
    'knowledge_import_items', 'knowledge_imports', 'document_chunks', 'memory_entry_versions', 'memory_flags',
    'memory_suggestions', 'memory_entries', 'documents',
    'meeting_segments', 'meeting_parts', 'meeting_actions', 'meeting_outputs', 'meeting_shares', 'meetings',
    'workflow_run_steps', 'workflow_approvals', 'workflow_runs', 'workflow_versions', 'workflows',
    'usage_events', 'integration_oauth_states', 'integration_connections', 'integration_requests',
    'client_assignments', 'client_access_requests', 'client_summaries', 'clients', 'sensitive_terms',
    'data_exports', 'audit_log']
  loop
    execute format(
      'with gone as (delete from public.%1$I where ctid = any (array(select ctid from public.%1$I where company_id = $1 limit $2)) returning 1) select count(*)::integer from gone',
      v_table) into v_n using p_company, v_limit;
    if v_n > 0 then return jsonb_build_object('phase', 'rows', 'table', v_table, 'count', v_n); end if;
  end loop;

  v_users := array(
    select m.user_id from public.company_members m
     where m.company_id = p_company
       and not exists (select 1 from public.company_members o where o.user_id = m.user_id and o.company_id <> p_company)
       and not exists (select 1 from public.platform_admins a where a.user_id = m.user_id));
  if coalesce(array_length(v_users, 1), 0) > 0 then
    with queued as (
      insert into public.storage_purge_queue (bucket, name, reason)
      select o.bucket_id, o.name, 'company' from storage.objects o
       where o.bucket_id in ('avatars', 'data-exports') and split_part(o.name, '/', 1) = any (array(select unnest(v_users)::text))
      on conflict do nothing returning 1
    ) select count(*) into v_n from queued;
    return jsonb_build_object('phase', 'accounts', 'users', to_jsonb(v_users));
  end if;

  with gone as (delete from public.companies c where c.id = p_company returning 1) select count(*) into v_n from gone;
  perform private.log_event('platform', null, 'company.purged', 'company', p_company::text, '{}'::jsonb);
  return jsonb_build_object('phase', 'done', 'count', v_n);
end;
$$;

revoke all on function public.company_purge_due(integer), public.company_purge_step(uuid, integer) from public, anon, authenticated;
grant execute on function public.company_purge_due(integer), public.company_purge_step(uuid, integer) to service_role;
