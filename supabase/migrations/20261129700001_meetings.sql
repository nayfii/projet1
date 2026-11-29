-- Mission 24 — Cendr Meeting, step A (docs/MEETINGS.md, docs/MASTER_PLAN.md "24–25").
--
-- A meeting is recorded in the browser (audio sent in parts as it goes) or imported (audio, video or an
-- existing transcript). Its parts are transcribed in the background, then the Meeting Minutes app's
-- instructions write its report (summary, decisions, actions, open questions) through the engine, with
-- Hide masking. People ask about it in the chat: its transcript is a source the asker may read.
--
-- Rights (checked here, in SQL; the server re-checks nothing it could get wrong):
-- * private to its creator unless shared with colleagues or linked to a client or a project;
-- * linked: everyone who may open that client (or that project) reads it; a restricted client gates
--   everyone, the creator and the colleagues it was shared with included (like a conversation);
-- * only the creator records, imports, renames, links, shares and deletes;
-- * our team (platform admin) has no policy here: no meeting content, by any route.
-- Writes go through the functions below (authenticated) or our server's background work (service role:
-- transcription, report, the render worker's audio extraction). Nothing here is written by the browser
-- directly, except the import's file into its own folder of the private bucket.
--
-- Deletion: the meeting row goes with its parts, transcript and report (cascade); its quotes under
-- past answers (Source Proof) are emptied and marked removed, like a deleted document (Mission 07); our
-- server then removes its audio files, and the clock removes any file left without a meeting.
--
-- Additive only: new tables, functions, policies and a bucket; nullable columns on conversations and
-- message_sources; checks widened and the Source Proof read policy replaced in this file.

-- ─── 1. Tables ───────────────────────────────────────────────────────────────
create table public.meetings (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  created_by uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 200),
  -- How it came in: recorded here, or imported (audio, video, an existing transcript).
  source text not null check (source in ('recording', 'audio', 'video', 'transcript')),
  -- recording: parts arriving (transcribed as they come) · uploading: an import's file on its way ·
  -- media: waiting for the render worker to extract the audio (video, long audio) · transcribing ·
  -- summarizing: the report is being written · ready · failed (error_code says why).
  status text not null check (status in ('recording', 'uploading', 'media', 'transcribing', 'summarizing', 'ready', 'failed')),
  error_code text check (length(error_code) <= 60),
  -- Linked to a client OR a project (rights follow it), or to nothing (private).
  client_id uuid references public.clients (id) on delete set null,
  project_id uuid references public.projects (id) on delete set null,
  -- The person's language when it was created: the report is written in it.
  locale text not null default 'fr' check (locale in ('fr', 'en')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  duration_ms integer not null default 0 check (duration_ms >= 0),
  -- An import: its file in the bucket, what the browser said about it (name, size, type, duration).
  source_path text check (length(source_path) <= 300),
  media jsonb check (media is null or jsonb_typeof(media) = 'object'),
  -- The report (summary, decisions, actions, questions), written by our server only.
  report jsonb check (report is null or jsonb_typeof(report) = 'object'),
  report_model text check (length(report_model) <= 100),
  reported_at timestamptz,
  -- The simulated provider made the transcript and the report (tests): shown as such, never as real.
  simulated boolean not null default false,
  -- Our server's lease on the meeting's next step (report, finishing), and how many times it tried.
  job_locked_at timestamptz,
  job_attempts smallint not null default 0,
  -- The render worker's lease on an import's audio extraction.
  media_worker text check (length(media_worker) <= 200),
  media_locked_at timestamptz,
  media_attempts smallint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, company_id),
  check (client_id is null or project_id is null)
);
create index meetings_company on public.meetings (company_id, created_at desc);
create index meetings_creator on public.meetings (created_by, created_at desc);
create index meetings_client on public.meetings (client_id) where client_id is not null;
create index meetings_project on public.meetings (project_id) where project_id is not null;
create index meetings_work on public.meetings (status, job_locked_at) where status in ('recording', 'transcribing', 'summarizing');
create index meetings_media on public.meetings (media_locked_at) where status = 'media';
create trigger meetings_updated_at before update on public.meetings
  for each row execute function private.touch_updated_at();

comment on table public.meetings is
  'Cendr Meeting (Mission 24): a recorded or imported meeting. Private to its creator unless shared or linked.';

-- One recorded part (about a minute of audio cut at a pause) or the audio of an import. A part is
-- registered once its file is in the bucket; sending it again is harmless (same number).
create table public.meeting_parts (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null,
  company_id uuid not null,
  seq integer not null check (seq between 0 and 9999),
  duration_ms integer not null check (duration_ms between 0 and 900000),
  size_bytes integer not null check (size_bytes between 1 and 26214400),
  mime_type text not null check (mime_type in ('audio/webm', 'audio/ogg', 'audio/mp4', 'audio/wav', 'audio/mpeg')),
  storage_path text not null check (length(storage_path) <= 300),
  created_at timestamptz not null default now(),
  -- Transcription (our server): claimed under a lease, three tries at most, then the meeting fails.
  claimed_at timestamptz,
  attempts smallint not null default 0,
  transcribed_at timestamptz,
  error_code text check (length(error_code) <= 60),
  unique (meeting_id, seq),
  foreign key (meeting_id, company_id) references public.meetings (id, company_id) on delete cascade
);
create index meeting_parts_pending on public.meeting_parts (meeting_id, seq) where transcribed_at is null;

-- The transcript, passage by passage (a part gives one or a few; an imported transcript its cues or
-- paragraphs). Ordered by (part_seq, idx). Times are exact for subtitles, estimated within a part
-- otherwise (`approximate`). `speaker` is left empty in step A (speaker separation is step B).
create table public.meeting_segments (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null,
  company_id uuid not null,
  part_seq integer not null default 0 check (part_seq between 0 and 9999),
  idx smallint not null check (idx between 0 and 30000),
  start_ms integer check (start_ms >= 0),
  end_ms integer check (end_ms >= 0),
  approximate boolean not null default false,
  speaker text check (length(speaker) <= 80),
  content text not null check (length(content) between 1 and 4000),
  created_at timestamptz not null default now(),
  unique (meeting_id, part_seq, idx),
  foreign key (meeting_id, company_id) references public.meetings (id, company_id) on delete cascade
);
create index meeting_segments_words on public.meeting_segments
  using gin (to_tsvector('simple', private.unaccent_immutable(content)));

-- Colleagues the creator shared the meeting with (read only).
create table public.meeting_shares (
  meeting_id uuid not null,
  company_id uuid not null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  shared_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (meeting_id, user_id),
  foreign key (meeting_id, company_id) references public.meetings (id, company_id) on delete cascade
);
create index meeting_shares_user on public.meeting_shares (user_id);

-- ─── 2. Rights ───────────────────────────────────────────────────────────────
-- Who may read a meeting: an active member of its active company who passes the linked client's gate
-- (or the linked project's), and who is its creator, a colleague it was shared with, or anyone allowed
-- on the client or project it is linked to.
create function private.user_can_read_meeting(p_meeting uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.meetings mt
    join public.companies c on c.id = mt.company_id and c.status = 'active'
    join public.company_members m on m.company_id = mt.company_id and m.user_id = p_user and m.status = 'active'
    where mt.id = p_meeting
      and (mt.client_id is null or private.user_has_client_access(mt.client_id, p_user))
      and (mt.project_id is null or private.user_has_project_access(mt.project_id, p_user))
      and (
        mt.created_by = p_user
        or mt.client_id is not null
        or mt.project_id is not null
        or exists (select 1 from public.meeting_shares s where s.meeting_id = mt.id and s.user_id = p_user)
      )
  );
$$;

create function private.can_read_meeting(p_meeting uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.user_can_read_meeting(p_meeting, (select auth.uid()));
$$;

-- Records, imports, renames, links, shares, deletes: its creator, while they may still read it.
create function private.can_manage_meeting(p_meeting uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.meetings mt where mt.id = p_meeting and mt.created_by = (select auth.uid()))
     and private.can_read_meeting(p_meeting);
$$;

-- The browser may put a file in the meeting's folder of the bucket: its creator, a recorded part while
-- recording ("parts/"), an import's file while it is on its way ("source/").
create function private.can_upload_meeting_media(p_meeting uuid, p_folder text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_manage_meeting(p_meeting)
     and exists (
       select 1 from public.meetings mt
       where mt.id = p_meeting
         and ((p_folder = 'parts' and mt.status = 'recording') or (p_folder = 'source' and mt.status = 'uploading'))
     );
$$;

alter table public.meetings enable row level security;
alter table public.meeting_parts enable row level security;
alter table public.meeting_segments enable row level security;
alter table public.meeting_shares enable row level security;
revoke all on public.meetings, public.meeting_parts, public.meeting_segments, public.meeting_shares from anon;
revoke insert, update, delete, truncate, trigger, references on public.meetings, public.meeting_parts, public.meeting_segments, public.meeting_shares from authenticated;

create policy meetings_select on public.meetings
  for select to authenticated using (private.can_read_meeting(id));
-- The parts (upload and transcription progress) are the creator's business only.
create policy meeting_parts_select on public.meeting_parts
  for select to authenticated using (private.can_manage_meeting(meeting_id));
create policy meeting_segments_select on public.meeting_segments
  for select to authenticated using (private.can_read_meeting(meeting_id));
create policy meeting_shares_select on public.meeting_shares
  for select to authenticated using (private.can_read_meeting(meeting_id));

-- ─── 3. What people do (their own session; rights checked here) ──────────────
create function public.create_meeting(p_company uuid, p_title text, p_source text, p_locale text default 'fr', p_media jsonb default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if not private.is_company_member(p_company) then perform private.fail('forbidden'); end if;
  if p_source not in ('recording', 'audio', 'video', 'transcript') then perform private.fail('validation'); end if;
  if length(trim(coalesce(p_title, ''))) not between 1 and 200 then perform private.fail('validation'); end if;
  if p_media is not null and (jsonb_typeof(p_media) <> 'object' or length(p_media::text) > 2000) then perform private.fail('validation'); end if;
  insert into public.meetings (company_id, created_by, title, source, status, locale, media)
  values (p_company, (select auth.uid()), trim(p_title), p_source,
          case when p_source = 'recording' then 'recording' else 'uploading' end,
          case when p_locale = 'en' then 'en' else 'fr' end, p_media)
  returning id into v_id;
  perform private.log_event('company', p_company, 'meeting.created', 'meeting', v_id::text, jsonb_build_object('source', p_source));
  return v_id;
end;
$$;

-- A recorded part whose file the browser just sent into the meeting's "parts/" folder (with its own
-- session). Checked against the stored object itself (its size); sending a part again is harmless.
-- Returns false when that part was already registered.
create function public.meeting_add_part(p_meeting uuid, p_seq integer, p_duration_ms integer, p_size integer, p_mime text, p_path text)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_meeting public.meetings;
  v_stored bigint;
  v_total bigint;
begin
  select * into v_meeting from public.meetings where id = p_meeting;
  if v_meeting.id is null or not private.can_manage_meeting(p_meeting) then perform private.fail('not_found'); end if;
  if exists (select 1 from public.meeting_parts where meeting_id = p_meeting and seq = p_seq) then return false; end if;
  if v_meeting.status <> 'recording' then perform private.fail('meeting_not_recording'); end if;
  if p_seq is null or p_seq not between 0 and 9999 or p_duration_ms is null or p_duration_ms not between 0 and 900000 then perform private.fail('validation'); end if;
  if p_mime is null or p_mime not in ('audio/webm', 'audio/ogg', 'audio/mp4', 'audio/wav', 'audio/mpeg') then perform private.fail('validation'); end if;
  if p_path is null or p_path not like p_meeting::text || '/parts/%' then perform private.fail('validation'); end if;
  select (o.metadata ->> 'size')::bigint into v_stored
    from storage.objects o where o.bucket_id = 'meeting-media' and o.name = p_path;
  if v_stored is null or v_stored <> p_size then perform private.fail('upload_failed'); end if;
  select coalesce(sum(duration_ms), 0) + p_duration_ms into v_total from public.meeting_parts where meeting_id = p_meeting;
  -- Four hours of recording at most for one meeting.
  if v_total > 14400000 then perform private.fail('meeting_too_long'); end if;
  insert into public.meeting_parts (meeting_id, company_id, seq, duration_ms, size_bytes, mime_type, storage_path)
  values (p_meeting, v_meeting.company_id, p_seq, p_duration_ms, p_size, p_mime, p_path)
  on conflict (meeting_id, seq) do nothing;
  update public.meetings set duration_ms = v_total where id = p_meeting;
  return true;
end;
$$;

-- "Terminer": every part the browser had is in (it waits for its sending queue first). The meeting
-- goes to transcription of what is left. Ending twice is harmless.
create function public.finish_meeting(p_meeting uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_meeting public.meetings;
begin
  select * into v_meeting from public.meetings where id = p_meeting for update;
  if v_meeting.id is null or not private.can_manage_meeting(p_meeting) then perform private.fail('not_found'); end if;
  if v_meeting.status <> 'recording' then return v_meeting.status; end if;
  if not exists (select 1 from public.meeting_parts where meeting_id = p_meeting) then perform private.fail('meeting_empty'); end if;
  update public.meetings
     set status = 'transcribing', ended_at = now(), job_locked_at = null, job_attempts = 0
   where id = p_meeting;
  return 'transcribing';
end;
$$;

-- An imported audio or video file the browser just put in the meeting's "source/" folder. Short audio
-- is transcribed as one part; a video, or audio too long for one transcription, waits for the render
-- worker, which extracts the audio with FFmpeg and cuts it into parts (docs/MEETINGS.md).
create function public.meeting_import_media(p_meeting uuid, p_path text, p_size bigint, p_mime text, p_duration_ms integer, p_direct boolean)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_meeting public.meetings;
  v_stored bigint;
  v_status text;
begin
  select * into v_meeting from public.meetings where id = p_meeting for update;
  if v_meeting.id is null or not private.can_manage_meeting(p_meeting) then perform private.fail('not_found'); end if;
  if v_meeting.status <> 'uploading' or v_meeting.source not in ('audio', 'video') then perform private.fail('validation'); end if;
  if p_path is null or p_path not like p_meeting::text || '/source/%' then perform private.fail('validation'); end if;
  select (o.metadata ->> 'size')::bigint into v_stored
    from storage.objects o where o.bucket_id = 'meeting-media' and o.name = p_path;
  if v_stored is null or v_stored <> p_size then perform private.fail('upload_failed'); end if;
  if p_direct and (v_meeting.source <> 'audio' or p_size > 26214400 or p_mime not in ('audio/webm', 'audio/ogg', 'audio/mp4', 'audio/wav', 'audio/mpeg')) then
    perform private.fail('validation');
  end if;
  if p_direct then
    insert into public.meeting_parts (meeting_id, company_id, seq, duration_ms, size_bytes, mime_type, storage_path)
    values (p_meeting, v_meeting.company_id, 0, least(greatest(coalesce(p_duration_ms, 0), 0), 900000), p_size, p_mime, p_path)
    on conflict (meeting_id, seq) do nothing;
    v_status := 'transcribing';
  else
    v_status := 'media';
  end if;
  update public.meetings
     set status = v_status, source_path = p_path, ended_at = now(),
         duration_ms = least(greatest(coalesce(p_duration_ms, 0), 0), 14400000), job_locked_at = null, job_attempts = 0
   where id = p_meeting;
  return v_status;
end;
$$;

-- An existing transcript (text, subtitles, Word), read and cut into passages by our server, saved with
-- the creator's session. The report follows.
create function public.meeting_import_transcript(p_meeting uuid, p_segments jsonb, p_duration_ms integer default 0)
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
  insert into public.meeting_segments (meeting_id, company_id, part_seq, idx, start_ms, end_ms, approximate, content)
  select p_meeting, v_meeting.company_id, 0, (s.ord - 1)::smallint,
         nullif(s.value ->> 'start', '')::integer, nullif(s.value ->> 'end', '')::integer, false, left(s.value ->> 'text', 4000)
    from jsonb_array_elements(p_segments) with ordinality as s(value, ord)
   where length(trim(coalesce(s.value ->> 'text', ''))) > 0
  on conflict (meeting_id, part_seq, idx) do nothing;
  get diagnostics v_count = row_count;
  if v_count = 0 then perform private.fail('meeting_empty'); end if;
  update public.meetings
     set status = 'summarizing', ended_at = now(), duration_ms = least(greatest(coalesce(p_duration_ms, 0), 0), 14400000),
         job_locked_at = null, job_attempts = 0
   where id = p_meeting;
  return v_count;
end;
$$;

create function public.rename_meeting(p_meeting uuid, p_title text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_manage_meeting(p_meeting) then perform private.fail('not_found'); end if;
  if length(trim(coalesce(p_title, ''))) not between 1 and 200 then perform private.fail('validation'); end if;
  update public.meetings set title = trim(p_title) where id = p_meeting;
end;
$$;

-- Links to a client or a project the creator may open (or unlinks): rights then follow it.
create function public.link_meeting(p_meeting uuid, p_client uuid, p_project uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_meeting public.meetings;
begin
  select * into v_meeting from public.meetings where id = p_meeting;
  if v_meeting.id is null or not private.can_manage_meeting(p_meeting) then perform private.fail('not_found'); end if;
  if p_client is not null and p_project is not null then perform private.fail('validation'); end if;
  if p_client is not null and not exists (
    select 1 from public.clients cl where cl.id = p_client and cl.company_id = v_meeting.company_id and cl.archived_at is null and private.has_client_access(cl.id)
  ) then perform private.fail('forbidden'); end if;
  if p_project is not null and not exists (
    select 1 from public.projects pr where pr.id = p_project and pr.company_id = v_meeting.company_id and pr.archived_at is null
       and private.user_has_project_access(pr.id, (select auth.uid()))
  ) then perform private.fail('forbidden'); end if;
  update public.meetings set client_id = p_client, project_id = p_project where id = p_meeting;
  perform private.log_event('company', v_meeting.company_id, 'meeting.linked', 'meeting', p_meeting::text,
    jsonb_build_object('client', p_client is not null, 'project', p_project is not null));
end;
$$;

-- Shares with these colleagues (the list replaces the previous one); active members of the company only.
create function public.share_meeting(p_meeting uuid, p_users uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_meeting public.meetings;
  v_count integer;
begin
  select * into v_meeting from public.meetings where id = p_meeting;
  if v_meeting.id is null or not private.can_manage_meeting(p_meeting) then perform private.fail('not_found'); end if;
  if coalesce(array_length(p_users, 1), 0) > 50 then perform private.fail('validation'); end if;
  if exists (
    select 1 from unnest(coalesce(p_users, '{}')) as u(id)
    where not exists (select 1 from public.company_members m where m.company_id = v_meeting.company_id and m.user_id = u.id and m.status = 'active')
  ) then perform private.fail('forbidden'); end if;
  with gone as (
    delete from public.meeting_shares s where s.meeting_id = p_meeting and not (s.user_id = any (coalesce(p_users, '{}')))
    returning 1
  ) select count(*) into v_count from gone;
  insert into public.meeting_shares (meeting_id, company_id, user_id, shared_by)
  select p_meeting, v_meeting.company_id, u.id, (select auth.uid())
    from unnest(coalesce(p_users, '{}')) as u(id)
   where u.id <> v_meeting.created_by
  on conflict (meeting_id, user_id) do nothing;
  select count(*) into v_count from public.meeting_shares where meeting_id = p_meeting;
  perform private.log_event('company', v_meeting.company_id, 'meeting.shared', 'meeting', p_meeting::text, jsonb_build_object('people', v_count));
  return v_count;
end;
$$;

-- A failed transcription or report is tried again (after a provider outage, or once a key is set).
create function public.retry_meeting(p_meeting uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_meeting public.meetings;
  v_status text;
begin
  select * into v_meeting from public.meetings where id = p_meeting for update;
  if v_meeting.id is null or not private.can_manage_meeting(p_meeting) then perform private.fail('not_found'); end if;
  if v_meeting.status not in ('failed', 'ready') then return v_meeting.status; end if;
  if v_meeting.status = 'failed' and v_meeting.error_code in ('media_failed', 'media_unreadable') then
    v_status := 'media';
  elsif exists (select 1 from public.meeting_parts where meeting_id = p_meeting and transcribed_at is null) then
    v_status := 'transcribing';
  elsif exists (select 1 from public.meeting_segments where meeting_id = p_meeting) then
    v_status := 'summarizing';
  else
    perform private.fail('meeting_empty');
  end if;
  update public.meeting_parts set attempts = 0, claimed_at = null, error_code = null
   where meeting_id = p_meeting and transcribed_at is null;
  update public.meetings
     set status = v_status, error_code = null, job_locked_at = null, job_attempts = 0,
         media_locked_at = null, media_worker = null, media_attempts = 0
   where id = p_meeting;
  return v_status;
end;
$$;

-- Deletes the meeting, its parts, transcript and report; returns its folder in the bucket so our server
-- removes the audio (the clock removes what that misses). Logged without content.
create function public.delete_meeting(p_meeting uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_meeting public.meetings;
  v_gone integer;
begin
  select * into v_meeting from public.meetings where id = p_meeting;
  if v_meeting.id is null or not private.can_manage_meeting(p_meeting) then perform private.fail('not_found'); end if;
  with gone as (delete from public.meetings where id = p_meeting returning 1) select count(*) into v_gone from gone;
  perform private.log_event('company', v_meeting.company_id, 'meeting.deleted', 'meeting', p_meeting::text,
    jsonb_build_object('source', v_meeting.source, 'minutes', round(v_meeting.duration_ms / 60000.0)));
  return p_meeting::text;
end;
$$;

-- Before the row goes (its foreign keys still point at it): every quote of it under past answers is
-- emptied and marked removed, as for a deleted memory entry or document (Mission 07).
create function private.meeting_copies_removed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.message_sources
     set title = '', excerpt = '', removed_at = now()
   where meeting_id = old.id and removed_at is null;
  return old;
end;
$$;

-- ─── 4. The chat: questions about a meeting ──────────────────────────────────
alter table public.conversations add column meeting_id uuid references public.meetings (id) on delete set null;
create index conversations_meeting on public.conversations (meeting_id) where meeting_id is not null;
comment on column public.conversations.meeting_id is
  'Questions about this meeting: its transcript is given to the AI when every participant may read it.';
grant insert (meeting_id) on public.conversations to authenticated;

create function private.conversation_meeting_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.meeting_id is not null and not exists (
    select 1 from public.meetings mt where mt.id = new.meeting_id and mt.company_id = new.company_id and private.can_read_meeting(mt.id)
  ) then
    perform private.fail('forbidden');
  end if;
  return new;
end;
$$;
create trigger conversations_meeting_guard before insert on public.conversations
  for each row execute function private.conversation_meeting_guard();

-- The meeting a conversation asks about (no row: none), and whether the caller and every current
-- participant may read it (group rule: the intersection of rights). Re-checked at every answer.
create function public.conversation_meeting(p_conversation uuid)
returns table (meeting_id uuid, readable boolean)
language sql stable security definer set search_path = '' as $$
  select cv.meeting_id,
         private.can_read_meeting(cv.meeting_id)
         and not exists (
           select 1 from public.conversation_participants p
            where p.conversation_id = cv.id and not private.user_can_read_meeting(cv.meeting_id, p.user_id)
         )
    from public.conversations cv
   where cv.id = p_conversation
     and cv.meeting_id is not null
     and private.can_access_conversation(cv.id);
$$;

-- Passages of a meeting's transcript that contain the question's words (the caller's rights apply:
-- this function runs with them). `p_keywords`: "word or word…" (memory/keywords.ts).
create function public.match_meeting_segments(p_meeting uuid, p_keywords text, p_limit integer default 8)
returns table (id uuid, part_seq integer, idx smallint, start_ms integer, end_ms integer, approximate boolean, content text, rank real)
language sql stable set search_path = '' as $$
  with q as (select websearch_to_tsquery('simple', private.unaccent_immutable(coalesce(p_keywords, ''))) as tsq)
  select s.id, s.part_seq, s.idx, s.start_ms, s.end_ms, s.approximate, s.content,
         ts_rank(to_tsvector('simple', private.unaccent_immutable(s.content)), q.tsq) as rank
    from public.meeting_segments s, q
   where s.meeting_id = p_meeting
     and to_tsvector('simple', private.unaccent_immutable(s.content)) @@ q.tsq
   order by rank desc, s.part_seq, s.idx
   limit least(greatest(coalesce(p_limit, 8), 1), 20);
$$;

-- Source Proof: an answer may cite a passage of a meeting's transcript.
alter table public.message_sources
  add column meeting_id uuid references public.meetings (id) on delete set null,
  add column meeting_segment_id uuid references public.meeting_segments (id) on delete set null,
  add column start_ms integer;
create index message_sources_meeting on public.message_sources (meeting_id) where meeting_id is not null;
alter table public.message_sources drop constraint message_sources_source_type_check;
alter table public.message_sources add constraint message_sources_source_type_check
  check (source_type in ('document_chunk', 'memory_entry', 'meeting_segment'));

-- Participants see a quote when they may still read its memory, or its meeting. A quote of a deleted
-- meeting holds nothing any more (emptied above): it stays visible as "Source supprimée".
drop policy message_sources_select on public.message_sources;
create policy message_sources_select on public.message_sources
  for select to authenticated
  using (
    private.can_access_conversation(conversation_id)
    and (
      (space_id is not null and private.can_read_space(space_id))
      or (meeting_id is not null and private.can_read_meeting(meeting_id))
      or (source_type = 'meeting_segment' and removed_at is not null and title = '' and excerpt = '')
    )
    and exists (
      select 1 from public.messages m
      where m.id = message_id and m.seq >= private.visible_from_seq(conversation_id)
    )
  );

create trigger meetings_copies_removed before delete on public.meetings
  for each row execute function private.meeting_copies_removed();

-- ─── 5. Usage: transcription and report are counted as "meeting" ────────────
alter table public.usage_events drop constraint usage_events_feature_check;
alter table public.usage_events add constraint usage_events_feature_check
  check (feature in ('chat', 'memory', 'confronter', 'agent', 'embedding', 'handover', 'router', 'render', 'avatar', 'client_summary', 'dictation', 'title', 'image', 'workflow', 'summary', 'meeting'));

-- ─── 6. Our server's background work (service role only) ────────────────────
-- Parts of one meeting to transcribe, a few at a time, never twice at once (a lease of a few minutes:
-- a server that stopped mid-way leaves them to the next pass), three tries each.
create function public.meeting_claim_parts(p_meeting uuid, p_limit integer default 3, p_lease_seconds integer default 180)
returns setof public.meeting_parts
language sql volatile security definer set search_path = '' as $$
  update public.meeting_parts p
     set claimed_at = now(), attempts = p.attempts + 1
   where p.id in (
     select x.id from public.meeting_parts x
      where x.meeting_id = p_meeting
        and x.transcribed_at is null
        and x.attempts < 3
        and (x.claimed_at is null or x.claimed_at < now() - make_interval(secs => greatest(p_lease_seconds, 30)))
      order by x.seq
      limit least(greatest(coalesce(p_limit, 3), 1), 10)
      for update skip locked
   )
  returning p.*;
$$;

-- Meetings with work for our server: parts to transcribe (also while recording), a transcript to
-- finish, a report to write. Each claimed under a lease (one server at a time), five passes at most.
create function public.meeting_claim_work(p_limit integer default 5, p_lease_seconds integer default 300, p_meeting uuid default null)
returns table (id uuid, company_id uuid, created_by uuid, status text)
language sql volatile security definer set search_path = '' as $$
  update public.meetings mt
     set job_locked_at = now(), job_attempts = mt.job_attempts + 1
   where mt.id in (
     select x.id from public.meetings x
      where (p_meeting is null or x.id = p_meeting)
        and x.status in ('recording', 'transcribing', 'summarizing')
        and x.job_attempts < 50
        and (x.job_locked_at is null or x.job_locked_at < now() - make_interval(secs => greatest(p_lease_seconds, 30)))
        and (x.status <> 'recording' or exists (
          select 1 from public.meeting_parts p where p.meeting_id = x.id and p.transcribed_at is null and p.attempts < 3
        ))
      order by x.updated_at
      limit least(greatest(coalesce(p_limit, 5), 1), 20)
      for update skip locked
   )
  returning mt.id, mt.company_id, mt.created_by, mt.status;
$$;

-- The render worker (its own container, FFmpeg): an import's audio to extract and cut into parts.
create function public.meeting_media_claim(p_worker text)
returns table (id uuid, company_id uuid, source_path text, attempts smallint)
language sql volatile security definer set search_path = '' as $$
  update public.meetings mt
     set media_worker = p_worker, media_locked_at = now(), media_attempts = mt.media_attempts + 1
   where mt.id = (
     select x.id from public.meetings x
      where x.status = 'media' and x.source_path is not null and x.media_attempts < 3
        and (x.media_locked_at is null or x.media_locked_at < now() - interval '20 minutes')
      order by x.updated_at
      limit 1
      for update skip locked
   )
  returning mt.id, mt.company_id, mt.source_path, mt.media_attempts;
$$;

-- The worker uploaded the parts it cut (`[{seq, path, size, duration_ms}]`, in the meeting's "parts/"
-- folder): they are registered and the transcription starts.
create function public.meeting_media_done(p_meeting uuid, p_worker text, p_parts jsonb)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_meeting public.meetings;
  v_count integer;
begin
  select * into v_meeting from public.meetings where id = p_meeting for update;
  if v_meeting.id is null or v_meeting.status <> 'media' or v_meeting.media_worker is distinct from p_worker then return 0; end if;
  if p_parts is null or jsonb_typeof(p_parts) <> 'array' or jsonb_array_length(p_parts) not between 1 and 2000 then perform private.fail('validation'); end if;
  insert into public.meeting_parts (meeting_id, company_id, seq, duration_ms, size_bytes, mime_type, storage_path)
  select p_meeting, v_meeting.company_id, (e ->> 'seq')::integer, least(greatest((e ->> 'duration_ms')::integer, 0), 900000),
         (e ->> 'size')::integer, 'audio/ogg', e ->> 'path'
    from jsonb_array_elements(p_parts) e
   where (e ->> 'path') like p_meeting::text || '/parts/%'
  on conflict (meeting_id, seq) do nothing;
  get diagnostics v_count = row_count;
  update public.meetings
     set status = 'transcribing', media_locked_at = null, media_worker = null,
         duration_ms = coalesce((select sum(duration_ms) from public.meeting_parts where meeting_id = p_meeting), duration_ms),
         job_locked_at = null, job_attempts = 0
   where id = p_meeting;
  return v_count;
end;
$$;

create function public.meeting_media_failed(p_meeting uuid, p_worker text, p_error text, p_retry boolean)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.meetings
     set status = case when p_retry and media_attempts < 3 then 'media' else 'failed' end,
         error_code = case when p_retry and media_attempts < 3 then null else left(coalesce(p_error, 'media_failed'), 60) end,
         media_locked_at = null, media_worker = null
   where id = p_meeting and status = 'media' and media_worker = p_worker;
end;
$$;

-- Files of the bucket whose meeting is gone (a removal that failed after a deletion), a batch at a time.
create function public.lifecycle_orphan_meeting_files(p_limit integer default 200)
returns table (name text)
language sql stable security definer set search_path = '' as $$
  select o.name from storage.objects o
   where o.bucket_id = 'meeting-media'
     and o.created_at < now() - interval '1 hour'
     and not exists (select 1 from public.meetings mt where mt.id = private.try_uuid((storage.foldername(o.name))[1]))
   order by o.created_at
   limit least(greatest(coalesce(p_limit, 200), 1), 1000);
$$;

-- An import whose file never arrived (the tab closed during the upload): failed after a day.
create function public.lifecycle_abandoned_meeting_uploads(p_hours integer default 24, p_limit integer default 200)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_count integer;
begin
  update public.meetings set status = 'failed', error_code = 'upload_abandoned'
   where id in (
     select id from public.meetings
      where status = 'uploading' and created_at < now() - make_interval(hours => greatest(p_hours, 1))
      order by created_at limit least(greatest(coalesce(p_limit, 200), 1), 1000)
   );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ─── 7. Storage: a private bucket ────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('meeting-media', 'meeting-media', false, 209715200,
        array['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/aac', 'audio/x-m4a',
              'video/mp4', 'video/quicktime', 'video/webm'])
on conflict (id) do nothing;

-- Folders: "<meeting>/parts/…" (recorded parts, cut audio) and "<meeting>/source/…" (an import's file).
-- The creator puts files there while recording or importing, and reads their own (to check an upload).
-- Nobody else reads the audio; our server and the render worker use the service role.
create policy meeting_media_select on storage.objects
  for select to authenticated
  using (bucket_id = 'meeting-media' and private.can_manage_meeting(private.try_uuid((storage.foldername(name))[1])));
create policy meeting_media_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'meeting-media'
    and private.can_upload_meeting_media(private.try_uuid((storage.foldername(name))[1]), (storage.foldername(name))[2])
  );
-- An import's file that failed its checks is removed by its uploader.
create policy meeting_media_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'meeting-media'
    and (storage.foldername(name))[2] = 'source'
    and private.can_upload_meeting_media(private.try_uuid((storage.foldername(name))[1]), 'source')
  );

-- ─── 8. Grants ───────────────────────────────────────────────────────────────
revoke all on function private.user_can_read_meeting(uuid, uuid), private.can_read_meeting(uuid), private.can_manage_meeting(uuid),
  private.can_upload_meeting_media(uuid, text), private.meeting_copies_removed(), private.conversation_meeting_guard() from public, anon;
grant execute on function private.user_can_read_meeting(uuid, uuid), private.can_read_meeting(uuid), private.can_manage_meeting(uuid),
  private.can_upload_meeting_media(uuid, text) to authenticated, service_role;
revoke all on function private.meeting_copies_removed(), private.conversation_meeting_guard() from authenticated;

revoke all on function public.create_meeting(uuid, text, text, text, jsonb), public.meeting_add_part(uuid, integer, integer, integer, text, text),
  public.finish_meeting(uuid), public.meeting_import_media(uuid, text, bigint, text, integer, boolean),
  public.meeting_import_transcript(uuid, jsonb, integer), public.rename_meeting(uuid, text), public.link_meeting(uuid, uuid, uuid),
  public.share_meeting(uuid, uuid[]), public.retry_meeting(uuid), public.delete_meeting(uuid), public.conversation_meeting(uuid),
  public.match_meeting_segments(uuid, text, integer) from public, anon;
grant execute on function public.create_meeting(uuid, text, text, text, jsonb), public.meeting_add_part(uuid, integer, integer, integer, text, text),
  public.finish_meeting(uuid), public.meeting_import_media(uuid, text, bigint, text, integer, boolean),
  public.meeting_import_transcript(uuid, jsonb, integer), public.rename_meeting(uuid, text), public.link_meeting(uuid, uuid, uuid),
  public.share_meeting(uuid, uuid[]), public.retry_meeting(uuid), public.delete_meeting(uuid), public.conversation_meeting(uuid),
  public.match_meeting_segments(uuid, text, integer) to authenticated;

revoke all on function public.meeting_claim_parts(uuid, integer, integer), public.meeting_claim_work(integer, integer, uuid),
  public.meeting_media_claim(text), public.meeting_media_done(uuid, text, jsonb), public.meeting_media_failed(uuid, text, text, boolean),
  public.lifecycle_orphan_meeting_files(integer), public.lifecycle_abandoned_meeting_uploads(integer, integer) from public, anon, authenticated;
grant execute on function public.meeting_claim_parts(uuid, integer, integer), public.meeting_claim_work(integer, integer, uuid),
  public.meeting_media_claim(text), public.meeting_media_done(uuid, text, jsonb), public.meeting_media_failed(uuid, text, text, boolean),
  public.lifecycle_orphan_meeting_files(integer), public.lifecycle_abandoned_meeting_uploads(integer, integer) to service_role;
