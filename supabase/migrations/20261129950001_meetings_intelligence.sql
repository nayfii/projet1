-- Mission 25 — Cendr Meeting, step B (docs/MEETINGS.md "Step B", docs/MASTER_PLAN.md "24–25").
--
-- What a meeting becomes once it is transcribed, without any founder decision pending:
-- 1. Speakers: "Personne 1 / Personne 2" from the transcription (or the imported file's own names), and
--    the creator's corrections — a speaker per passage, a name changed everywhere at once. Stored on
--    `meeting_segments.speaker` (step A's empty column). No voice biometrics: nothing about a voice is kept.
-- 2. Report templates per meeting type: `meetings.meeting_type`; changing it after the report writes the
--    report again (charged like any report). Companies adapt each type where they adapt the Meeting
--    Minutes app: `company_agent_settings.variants` (the same row, function and audit event as the app's).
-- 3. Actions from the report, with a done / not done state and an owner (a colleague who may read the
--    meeting): `meeting_actions`, kept in step with the report when it is written again.
-- 4. What a person makes from meetings they may read — a follow-up e-mail draft, a brief for the next
--    meeting, a comparison of meetings: `meeting_outputs`, theirs only.
-- 5. "Envoyer" a follow-up through a connected mailbox: the confirmation cards of Mission 18
--    (`chat_plugin_actions`) may now hang on a meeting instead of a chat answer. Nothing is sent before
--    the person confirms.
-- 6. Workflows: runs started by "Une réunion est terminée" (`workflow_runs.trigger = 'meeting'`).
-- 7. Access audit: `meeting.viewed` (colleagues opening a meeting, at most once an hour each), next to
--    step A's created / linked / shared / deleted. Ids only, never content.
--
-- Rights stay those of step A (`private.can_read_meeting`): the creator, colleagues it was shared with,
-- and the linked client's or project's people. Our team (platform admin) has no policy here either.
-- Additive only: new columns, tables and functions; two checks widened, one policy and four functions
-- replaced in this file; two columns of `chat_plugin_actions` may now be empty (a card on a meeting).

-- ─── 1. Speakers ──────────────────────────────────────────────────────────────
-- Where the speakers came from: the transcription's speaker separation, or the imported file's names.
-- Null: none (the person may still assign passages by hand).
alter table public.meetings add column speaker_source text check (speaker_source in ('transcription', 'file'));
comment on column public.meetings.speaker_source is
  'Speakers proposed by the transcription (per part of about a minute) or named in the imported file; null: none.';

-- A speaker for these passages of the meeting (null or empty: nobody). The creator only.
create function public.set_meeting_speaker(p_meeting uuid, p_segments uuid[], p_speaker text)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_name text := nullif(left(regexp_replace(trim(coalesce(p_speaker, '')), '[[:space:][:cntrl:]]+', ' ', 'g'), 80), '');
  v_count integer;
begin
  if not private.can_manage_meeting(p_meeting) then perform private.fail('not_found'); end if;
  if coalesce(array_length(p_segments, 1), 0) not between 1 and 500 then perform private.fail('validation'); end if;
  update public.meeting_segments set speaker = v_name where meeting_id = p_meeting and id = any (p_segments);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Renames a speaker everywhere in the meeting at once (empty: nobody); two names may become one.
create function public.rename_meeting_speaker(p_meeting uuid, p_from text, p_to text)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_to text := nullif(left(regexp_replace(trim(coalesce(p_to, '')), '[[:space:][:cntrl:]]+', ' ', 'g'), 80), '');
  v_count integer;
begin
  if not private.can_manage_meeting(p_meeting) then perform private.fail('not_found'); end if;
  if length(trim(coalesce(p_from, ''))) = 0 then perform private.fail('validation'); end if;
  update public.meeting_segments set speaker = v_to where meeting_id = p_meeting and speaker = p_from;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Same function as 20261129700001_meetings.sql, plus each passage's speaker when the file names one
-- (WebVTT voices): the meeting then says its speakers came from the file.
create or replace function public.meeting_import_transcript(p_meeting uuid, p_segments jsonb, p_duration_ms integer default 0)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_meeting public.meetings;
  v_count integer;
begin
  select * into v_meeting from public.meetings where id = p_meeting for update;
  if v_meeting.id is null or not private.can_manage_meeting(p_meeting) then perform private.fail('not_found'); end if;
  if v_meeting.status <> 'uploading' or v_meeting.source <> 'transcript' then perform private.fail('validation'); end if;
  if p_segments is null or jsonb_typeof(p_segments) <> 'array' or jsonb_array_length(p_segments) not between 1 and 30000 then perform private.fail('validation'); end if;
  insert into public.meeting_segments (meeting_id, company_id, part_seq, idx, start_ms, end_ms, approximate, speaker, content)
  select p_meeting, v_meeting.company_id, 0, (s.ord - 1)::smallint,
         nullif(s.value ->> 'start', '')::integer, nullif(s.value ->> 'end', '')::integer, false,
         nullif(left(regexp_replace(trim(coalesce(s.value ->> 'speaker', '')), '[[:space:][:cntrl:]]+', ' ', 'g'), 80), ''),
         left(s.value ->> 'text', 4000)
    from jsonb_array_elements(p_segments) with ordinality as s(value, ord)
   where length(trim(coalesce(s.value ->> 'text', ''))) > 0
  on conflict (meeting_id, part_seq, idx) do nothing;
  get diagnostics v_count = row_count;
  if v_count = 0 then perform private.fail('meeting_empty'); end if;
  update public.meetings
     set status = 'summarizing', ended_at = now(), duration_ms = least(greatest(coalesce(p_duration_ms, 0), 0), 14400000),
         job_locked_at = null, job_attempts = 0,
         speaker_source = case when exists (select 1 from public.meeting_segments s where s.meeting_id = p_meeting and s.speaker is not null) then 'file' end
   where id = p_meeting;
  return v_count;
end;
$$;

-- ─── 2. Report templates per meeting type ────────────────────────────────────
-- Null: a general meeting (the Meeting Minutes app's own instructions). The types' instructions live with
-- the app's (`agents/builtins.ts`); a company adds its own per type (`company_agent_settings.variants`).
alter table public.meetings add column meeting_type text
  check (meeting_type is null or meeting_type in ('sales', 'client', 'internal', 'brainstorming', 'interview', 'strategy', 'project_followup'));

-- The creator picks the type, before or after the meeting. A meeting whose report is ready gets it written
-- again with the new type (our server, charged to the creator like any report; the old one stays shown
-- until then). Returns the meeting's status.
create function public.set_meeting_type(p_meeting uuid, p_type text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_meeting public.meetings;
  v_status text;
begin
  select * into v_meeting from public.meetings where id = p_meeting for update;
  if v_meeting.id is null or not private.can_manage_meeting(p_meeting) then perform private.fail('not_found'); end if;
  if p_type is not null and p_type not in ('sales', 'client', 'internal', 'brainstorming', 'interview', 'strategy', 'project_followup') then
    perform private.fail('validation');
  end if;
  if v_meeting.meeting_type is not distinct from p_type then return v_meeting.status; end if;
  v_status := case
    when v_meeting.status = 'ready' and exists (select 1 from public.meeting_segments s where s.meeting_id = p_meeting) then 'summarizing'
    else v_meeting.status
  end;
  update public.meetings
     set meeting_type = p_type,
         status = v_status,
         job_locked_at = case when v_status <> v_meeting.status then null else job_locked_at end,
         job_attempts = case when v_status <> v_meeting.status then 0 else job_attempts end
   where id = p_meeting;
  perform private.log_event('company', v_meeting.company_id, 'meeting.type_changed', 'meeting', p_meeting::text,
    jsonb_build_object('type', coalesce(p_type, 'general'), 'remade', v_status <> v_meeting.status));
  return v_status;
end;
$$;

-- A company's additions per variant of a built-in app (the Meeting Minutes app: per meeting type), beside
-- its other adaptations of that app. `{"sales": "…", …}`.
alter table public.company_agent_settings add column if not exists variants jsonb not null default '{}'
  check (jsonb_typeof(variants) = 'object' and pg_column_size(variants) <= 30000);

-- Same function as 20261129500001_gateway_routing.sql, plus the variants (kept as they are when the
-- settings sent do not mention them, so an older caller never erases them).
create or replace function public.admin_set_agent_settings(p_company uuid, p_agent uuid, p_settings jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_budget numeric := nullif(p_settings->>'credit_budget', '')::numeric;
  v_variants jsonb := '{}';
  v_has_variants boolean := p_settings ? 'variants';
begin
  if not private.has_admin_scope(p_company, 'agents') then perform private.fail('forbidden'); end if;
  if not exists (select 1 from public.agents where id = p_agent and company_id is null) then perform private.fail('not_found'); end if;
  if v_budget is not null and (v_budget <= 0 or v_budget > 100000) then perform private.fail('validation'); end if;
  if v_has_variants then
    if jsonb_typeof(p_settings->'variants') <> 'object'
       or (select count(*) from jsonb_each(p_settings->'variants')) > 12
       or exists (
         select 1 from jsonb_each(p_settings->'variants') e
          where e.key !~ '^[a-z][a-z_]{1,30}$' or jsonb_typeof(e.value) <> 'string' or length(e.value #>> '{}') > 2000
       ) then
      perform private.fail('validation');
    end if;
    select coalesce(jsonb_object_agg(e.key, trim(e.value #>> '{}')), '{}') into v_variants
      from jsonb_each(p_settings->'variants') e
     where length(trim(e.value #>> '{}')) > 0;
  end if;
  insert into public.company_agent_settings as cas (company_id, agent_id, enabled, enabled_roles, instructions_addition, tone, default_model, memory_scope, credit_budget, variants, updated_by)
  values (p_company, p_agent, coalesce((p_settings->>'enabled')::boolean, true),
    coalesce(array(select jsonb_array_elements_text(p_settings->'enabled_roles'))::public.company_role[], '{owner,admin,member}'),
    coalesce(p_settings->>'instructions_addition', ''), coalesce(p_settings->>'tone', ''), nullif(p_settings->>'default_model', ''),
    nullif(p_settings->>'memory_scope', ''), v_budget, v_variants, (select auth.uid()))
  on conflict (company_id, agent_id) do update set
    enabled = excluded.enabled, enabled_roles = excluded.enabled_roles, instructions_addition = excluded.instructions_addition,
    tone = excluded.tone, default_model = excluded.default_model, memory_scope = excluded.memory_scope,
    credit_budget = excluded.credit_budget,
    variants = case when v_has_variants then excluded.variants else cas.variants end,
    updated_by = excluded.updated_by, updated_at = now();
  perform private.log_event('company', p_company, 'agent.settings_updated', 'agent', p_agent::text, '{}');
end;
$$;

-- ─── 3. Actions from the report ──────────────────────────────────────────────
-- An action's words, compared without case, accents or extra spaces: its state survives a report written again.
create function private.meeting_action_key(p_text text) returns text
language sql immutable set search_path = '' as $$
  select left(lower(private.unaccent_immutable(regexp_replace(trim(coalesce(p_text, '')), '\s+', ' ', 'g'))), 400);
$$;

create table public.meeting_actions (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null,
  company_id uuid not null,
  position smallint not null check (position between 0 and 100),
  action text not null check (length(action) between 1 and 400),
  -- The report's words for who and when (as written; null when it was not clear).
  owner_label text check (length(owner_label) <= 120),
  due text check (length(due) <= 60),
  -- The colleague it is assigned to: an active member who may read the meeting.
  owner_id uuid references public.profiles (id) on delete set null,
  done_at timestamptz,
  done_by uuid references public.profiles (id) on delete set null,
  key text not null check (length(key) <= 400),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (meeting_id, key),
  foreign key (meeting_id, company_id) references public.meetings (id, company_id) on delete cascade
);
create index meeting_actions_meeting on public.meeting_actions (meeting_id, position);
create index meeting_actions_owner on public.meeting_actions (owner_id, done_at) where owner_id is not null;
create trigger meeting_actions_updated_at before update on public.meeting_actions
  for each row execute function private.touch_updated_at();
comment on table public.meeting_actions is
  'Cendr Meeting (Mission 25): the actions of a meeting''s report, with an owner and a done state. Readable by whoever may read the meeting.';

alter table public.meeting_actions enable row level security;
revoke all on public.meeting_actions from anon;
revoke insert, update, delete, truncate, trigger, references on public.meeting_actions from authenticated;
create policy meeting_actions_select on public.meeting_actions
  for select to authenticated using (private.can_read_meeting(meeting_id));

-- The colleague an action names, when exactly one active member who may read the meeting has that full
-- name or that first name (the person can change it). Null otherwise.
create function private.meeting_owner_match(p_meeting uuid, p_company uuid, p_label text) returns uuid
language sql stable security definer set search_path = '' as $$
  select case when count(*) = 1 then min(m.user_id::text)::uuid end
    from public.company_members m
    join public.profiles p on p.id = m.user_id
   where p_label is not null and length(trim(p_label)) >= 2
     and m.company_id = p_company and m.status = 'active'
     and length(trim(coalesce(p.full_name, ''))) > 0
     and (private.meeting_action_key(p.full_name) = private.meeting_action_key(p_label)
          or split_part(private.meeting_action_key(p.full_name), ' ', 1) = private.meeting_action_key(p_label))
     and private.user_can_read_meeting(p_meeting, m.user_id);
$$;

-- Done or not done: the meeting's creator, or the colleague the action is assigned to.
create function public.set_meeting_action_done(p_action uuid, p_done boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v public.meeting_actions;
begin
  select * into v from public.meeting_actions where id = p_action for update;
  if v.id is null or not private.can_read_meeting(v.meeting_id)
     or not (private.can_manage_meeting(v.meeting_id) or v.owner_id = (select auth.uid())) then
    perform private.fail('not_found');
  end if;
  update public.meeting_actions
     set done_at = case when p_done then coalesce(done_at, now()) end,
         done_by = case when p_done then coalesce(done_by, (select auth.uid())) end
   where id = p_action;
end;
$$;

-- Assigns an action to a colleague who may read the meeting (null: nobody). The creator only.
create function public.assign_meeting_action(p_action uuid, p_owner uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v public.meeting_actions;
begin
  select * into v from public.meeting_actions where id = p_action for update;
  if v.id is null or not private.can_manage_meeting(v.meeting_id) then perform private.fail('not_found'); end if;
  if p_owner is not null and not exists (
    select 1 from public.company_members m
     where m.company_id = v.company_id and m.user_id = p_owner and m.status = 'active'
       and private.user_can_read_meeting(v.meeting_id, p_owner)
  ) then
    perform private.fail('forbidden');
  end if;
  update public.meeting_actions set owner_id = p_owner where id = p_action;
end;
$$;

-- The colleagues an action of this meeting may be assigned to (active members who may read it), for its
-- creator's choice. Names only.
create function public.meeting_assignees(p_meeting uuid)
returns table (user_id uuid, name text)
language sql stable security definer set search_path = '' as $$
  select m.user_id, coalesce(nullif(trim(p.full_name), ''), p.email)
    from public.meetings mt
    join public.company_members m on m.company_id = mt.company_id and m.status = 'active'
    join public.profiles p on p.id = m.user_id
   where mt.id = p_meeting
     and private.can_manage_meeting(p_meeting)
     and private.user_can_read_meeting(p_meeting, m.user_id)
   order by 2
   limit 500;
$$;

-- Our server saves a report (service role): the meeting is ready, and its actions follow the report — an
-- action already there keeps its owner and state, one the report no longer has goes, a new one is added
-- (assigned when its owner's name matches one colleague). `first`: the meeting's first report (workflows
-- "Une réunion est terminée" start once).
create function public.meeting_save_report(p_meeting uuid, p_report jsonb, p_model text)
returns table (saved boolean, first boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_meeting public.meetings;
  v_first boolean;
begin
  select * into v_meeting from public.meetings where id = p_meeting for update;
  if v_meeting.id is null or v_meeting.status <> 'summarizing' or p_report is null or jsonb_typeof(p_report) <> 'object' then
    return query select false, false;
    return;
  end if;
  v_first := v_meeting.reported_at is null;
  update public.meetings
     set report = p_report, report_model = left(coalesce(p_model, ''), 100), reported_at = now(),
         status = 'ready', error_code = null, job_attempts = 0
   where id = p_meeting;
  with incoming as (
    select distinct on (private.meeting_action_key(a.value ->> 'action'))
           private.meeting_action_key(a.value ->> 'action') as key,
           (a.ord - 1)::smallint as position,
           left(trim(a.value ->> 'action'), 400) as action,
           nullif(left(trim(coalesce(a.value ->> 'owner', '')), 120), '') as owner_label,
           nullif(left(trim(coalesce(a.value ->> 'due', '')), 60), '') as due
      from jsonb_array_elements(case when jsonb_typeof(p_report -> 'actions') = 'array' then p_report -> 'actions' else '[]'::jsonb end)
           with ordinality as a(value, ord)
     where jsonb_typeof(a.value) = 'object' and length(trim(coalesce(a.value ->> 'action', ''))) > 0 and a.ord <= 100
     order by private.meeting_action_key(a.value ->> 'action'), a.ord
  ), gone as (
    delete from public.meeting_actions m
     where m.meeting_id = p_meeting and not exists (select 1 from incoming i where i.key = m.key)
    returning 1
  )
  insert into public.meeting_actions (meeting_id, company_id, position, action, owner_label, due, key, owner_id)
  select p_meeting, v_meeting.company_id, i.position, i.action, i.owner_label, i.due, i.key,
         private.meeting_owner_match(p_meeting, v_meeting.company_id, i.owner_label)
    from incoming i
  on conflict (meeting_id, key) do update
    set position = excluded.position, action = excluded.action, owner_label = excluded.owner_label, due = excluded.due;
  return query select true, v_first;
end;
$$;

-- Reports written before this migration (step A) get their actions too, assigned the same way.
insert into public.meeting_actions (meeting_id, company_id, position, action, owner_label, due, key, owner_id)
select x.meeting_id, x.company_id, x.position, x.action, x.owner_label, x.due, x.key,
       private.meeting_owner_match(x.meeting_id, x.company_id, x.owner_label)
  from (
    select distinct on (mt.id, private.meeting_action_key(a.value ->> 'action'))
           mt.id as meeting_id, mt.company_id, (a.ord - 1)::smallint as position,
           left(trim(a.value ->> 'action'), 400) as action,
           nullif(left(trim(coalesce(a.value ->> 'owner', '')), 120), '') as owner_label,
           nullif(left(trim(coalesce(a.value ->> 'due', '')), 60), '') as due,
           private.meeting_action_key(a.value ->> 'action') as key
      from public.meetings mt
      cross join lateral jsonb_array_elements(case when jsonb_typeof(mt.report -> 'actions') = 'array' then mt.report -> 'actions' else '[]'::jsonb end)
           with ordinality as a(value, ord)
     where mt.report is not null and jsonb_typeof(a.value) = 'object'
       and length(trim(coalesce(a.value ->> 'action', ''))) > 0 and a.ord <= 100
     order by mt.id, private.meeting_action_key(a.value ->> 'action'), a.ord
  ) x
on conflict (meeting_id, key) do nothing;

-- ─── 4. What a person makes from meetings: follow-up, next meeting, comparison ───
create table public.meeting_outputs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('follow_up', 'next_brief', 'comparison')),
  -- The meeting it was made from (the page it is shown on), and every meeting it read (a comparison: 2 to 6).
  meeting_id uuid not null references public.meetings (id) on delete cascade,
  meeting_ids uuid[] not null check (cardinality(meeting_ids) between 1 and 6),
  content jsonb not null check (jsonb_typeof(content) = 'object' and pg_column_size(content) <= 60000),
  model text check (length(model) <= 100),
  simulated boolean not null default false,
  -- The person edited it after the AI wrote it (a follow-up e-mail).
  edited boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, kind, meeting_id)
);
create index meeting_outputs_meetings on public.meeting_outputs using gin (meeting_ids);
create trigger meeting_outputs_updated_at before update on public.meeting_outputs
  for each row execute function private.touch_updated_at();
comment on table public.meeting_outputs is
  'Cendr Meeting (Mission 25): a follow-up e-mail draft, a next-meeting brief or a comparison, made by one person from meetings they may read. Theirs only.';

alter table public.meeting_outputs enable row level security;
revoke all on public.meeting_outputs from anon;
revoke insert, update, delete, truncate, trigger, references on public.meeting_outputs from authenticated;
-- Its author only, while they may still read every meeting it was made from.
create policy meeting_outputs_select on public.meeting_outputs
  for select to authenticated using (
    user_id = (select auth.uid())
    and private.is_company_member(company_id)
    and not exists (select 1 from unnest(meeting_ids) as x(id) where not private.can_read_meeting(x.id))
  );

-- Saves (or replaces) what the person made: every meeting must be one they may read, in one company.
create function public.save_meeting_output(p_kind text, p_meetings uuid[], p_content jsonb, p_model text default null, p_simulated boolean default false, p_edited boolean default false)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
  v_id uuid;
begin
  if p_kind not in ('follow_up', 'next_brief', 'comparison') then perform private.fail('validation'); end if;
  if coalesce(array_length(p_meetings, 1), 0) not between 1 and 6
     or (p_kind = 'comparison' and array_length(p_meetings, 1) < 2)
     or (p_kind <> 'comparison' and array_length(p_meetings, 1) <> 1)
     or (select count(distinct x) from unnest(p_meetings) x) <> array_length(p_meetings, 1) then
    perform private.fail('validation');
  end if;
  if p_content is null or jsonb_typeof(p_content) <> 'object' or pg_column_size(p_content) > 60000 then perform private.fail('validation'); end if;
  select mt.company_id into v_company from public.meetings mt where mt.id = p_meetings[1];
  if v_company is null or exists (
    select 1 from unnest(p_meetings) x(id)
     where not private.can_read_meeting(x.id)
        or not exists (select 1 from public.meetings mt where mt.id = x.id and mt.company_id = v_company)
  ) then
    perform private.fail('not_found');
  end if;
  insert into public.meeting_outputs as o (company_id, user_id, kind, meeting_id, meeting_ids, content, model, simulated, edited)
  values (v_company, (select auth.uid()), p_kind, p_meetings[1], p_meetings, p_content, left(p_model, 100), coalesce(p_simulated, false), coalesce(p_edited, false))
  on conflict (user_id, kind, meeting_id) do update
    set meeting_ids = excluded.meeting_ids, content = excluded.content,
        model = coalesce(excluded.model, o.model), simulated = excluded.simulated or (excluded.edited and o.simulated), edited = excluded.edited
  returning o.id into v_id;
  return v_id;
end;
$$;

-- Same function as 20261129700001_meetings.sql (quotes under past answers emptied and marked removed),
-- plus what people made from the meeting with other meetings (comparisons started from another one).
create or replace function private.meeting_copies_removed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_gone integer;
begin
  update public.message_sources
     set title = '', excerpt = '', removed_at = now()
   where meeting_id = old.id and removed_at is null;
  with gone as (
    delete from public.meeting_outputs o where old.id = any (o.meeting_ids) and o.meeting_id <> old.id returning 1
  ) select count(*) into v_gone from gone;
  return old;
end;
$$;

-- ─── 5. "Envoyer": a confirmation card on a meeting (Mission 18's cards) ─────
-- A write the person asked for from a meeting (send its follow-up through their connected mailbox). The
-- same row, card, confirmation and single door (`runCapability`) as a write proposed in the chat; it hangs
-- on the meeting instead of an answer. Readable by its requester only, while they may read the meeting.
alter table public.chat_plugin_actions add column meeting_id uuid references public.meetings (id) on delete cascade;
alter table public.chat_plugin_actions alter column conversation_id drop not null;
alter table public.chat_plugin_actions alter column message_id drop not null;
alter table public.chat_plugin_actions add constraint chat_plugin_actions_place check (
  (conversation_id is not null and message_id is not null and meeting_id is null)
  or (meeting_id is not null and conversation_id is null and message_id is null)
);
create index chat_plugin_actions_meeting on public.chat_plugin_actions (meeting_id, created_at desc) where meeting_id is not null;

drop policy chat_plugin_actions_read on public.chat_plugin_actions;
create policy chat_plugin_actions_read on public.chat_plugin_actions for select to authenticated using (
  requester_id = (select auth.uid())
  and private.is_company_member(company_id)
  and (
    (conversation_id is not null and private.can_access_conversation(conversation_id))
    or (meeting_id is not null and private.can_read_meeting(meeting_id))
  )
);

-- ─── 6. Workflows: "Une réunion est terminée" ────────────────────────────────
alter table public.workflow_runs drop constraint workflow_runs_trigger_check;
alter table public.workflow_runs add constraint workflow_runs_trigger_check
  check (trigger in ('manual', 'schedule', 'webhook', 'email', 'workflow', 'test', 'meeting'));

-- ─── 7. Access audit ─────────────────────────────────────────────────────────
-- A colleague opened the meeting (its creator's own visits are not logged): once an hour per person and
-- meeting at most. Ids only. Returns whether a line was written.
create function public.log_meeting_view(p_meeting uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_meeting public.meetings;
begin
  select * into v_meeting from public.meetings where id = p_meeting;
  if v_meeting.id is null or not private.can_read_meeting(p_meeting) or v_meeting.created_by = (select auth.uid()) then return false; end if;
  if exists (
    select 1 from public.audit_log a
     where a.company_id = v_meeting.company_id and a.created_at > now() - interval '1 hour'
       and a.action = 'meeting.viewed' and a.target_id = p_meeting::text and a.actor_id = (select auth.uid())
  ) then
    return false;
  end if;
  perform private.log_event('company', v_meeting.company_id, 'meeting.viewed', 'meeting', p_meeting::text,
    jsonb_build_object('linked', v_meeting.client_id is not null or v_meeting.project_id is not null));
  return true;
end;
$$;

-- ─── 8. Grants ───────────────────────────────────────────────────────────────
revoke all on function private.meeting_action_key(text), private.meeting_owner_match(uuid, uuid, text) from public, anon;
grant execute on function private.meeting_action_key(text) to authenticated, service_role;
grant execute on function private.meeting_owner_match(uuid, uuid, text) to service_role;

revoke all on function public.set_meeting_speaker(uuid, uuid[], text), public.rename_meeting_speaker(uuid, text, text),
  public.set_meeting_type(uuid, text), public.set_meeting_action_done(uuid, boolean), public.assign_meeting_action(uuid, uuid),
  public.save_meeting_output(text, uuid[], jsonb, text, boolean, boolean), public.log_meeting_view(uuid), public.meeting_assignees(uuid) from public, anon;
grant execute on function public.set_meeting_speaker(uuid, uuid[], text), public.rename_meeting_speaker(uuid, text, text),
  public.set_meeting_type(uuid, text), public.set_meeting_action_done(uuid, boolean), public.assign_meeting_action(uuid, uuid),
  public.save_meeting_output(text, uuid[], jsonb, text, boolean, boolean), public.log_meeting_view(uuid), public.meeting_assignees(uuid) to authenticated;

revoke all on function public.meeting_save_report(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.meeting_save_report(uuid, jsonb, text) to service_role;
