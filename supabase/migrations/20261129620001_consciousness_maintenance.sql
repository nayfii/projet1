-- Missions 11–13, Consciousness 2.0 — part 2 (Mission 12): write engine and maintenance
-- (docs/CONSCIOUSNESS.md §10).
--
-- 1. A contradiction is shown to a person, never settled silently. When the learning meets a fact that
--    disagrees with a current one without being a plain update (an older value, or the same thing under
--    another subject), it proposes it with reason "conflict" and the fact it contradicts
--    (memory_suggestions.conflicts_with); approving it replaces that fact (history kept), refusing it
--    changes nothing. A newer value for the same subject still replaces the older one (unchanged rule).
-- 2. Flags our maintenance raises between two current entries of the same memory — a contradiction (two
--    values for one subject, or two close entries whose values differ) or a duplicate — for a person who
--    may write that memory to resolve: keep one (the other becomes history) or keep both. Nothing is
--    deleted or merged without that person. A flag holds ids only, is visible to whoever may read the
--    memory, and goes with either entry.
-- 3. Maintenance sweeps on our clock (/api/cron/workflows, src/modules/lifecycle/server/maintenance.ts),
--    each a bounded batch for our server only: facts past their "valid until" date become expired
--    (history); flags whose entries are no longer both current are closed; entries changed since the last
--    pass are compared with their neighbours; entries and passages indexed with another embeddings model
--    than the configured one are listed for re-indexing (and charged like any indexing). A lease keeps
--    two clocks from doing the same work; the last run is kept for the Control Center.
--
-- Additive only: one nullable column, two tables, functions. Nothing is deleted by this migration.

-- ─── 1. Contradictions proposed to a person ─────────────────────────────────
alter table public.memory_suggestions
  add column conflicts_with uuid references public.memory_entries (id) on delete set null;
comment on column public.memory_suggestions.conflicts_with is
  'The current fact this proposal contradicts (reason conflict): approving the proposal replaces it.';
grant insert (conflicts_with) on public.memory_suggestions to authenticated;

create or replace function public.decide_memory_suggestion(p_suggestion uuid, p_approve boolean, p_title text default null, p_content text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_s public.memory_suggestions;
  v_entry uuid;
  v_previous uuid;
begin
  select * into v_s from public.memory_suggestions where id = p_suggestion;
  if v_s.id is null or not private.can_write_space(v_s.space_id) then perform private.fail('forbidden'); end if;
  if v_s.status <> 'pending' then perform private.fail('already_decided'); end if;
  -- AI suggestions from a conversation are approved by the person who asked for them (never seen by others before).
  if v_s.kind = 'new_entry' and v_s.proposed_by is distinct from (select auth.uid()) then perform private.fail('forbidden'); end if;
  if not p_approve then
    update public.memory_suggestions set status = 'rejected', decided_by = (select auth.uid()), decided_at = now() where id = v_s.id;
    perform private.log_event('company', v_s.company_id, 'memory.suggestion_rejected', 'memory_space', v_s.space_id::text,
      jsonb_build_object('kind', v_s.kind));
    return null;
  end if;
  insert into public.memory_entries (space_id, title, content, source_type, source_ref, author_id, kind, subject_key, attributes)
  values (
    v_s.space_id,
    coalesce(nullif(trim(p_title), ''), v_s.title),
    coalesce(nullif(trim(p_content), ''), v_s.content),
    case v_s.kind when 'promotion' then 'promotion' else 'ai_suggestion' end,
    v_s.source_ref || jsonb_build_object('suggestion_id', v_s.id, 'proposed_by', v_s.proposed_by),
    (select auth.uid()),
    coalesce(v_s.fact_kind, 'note'),
    v_s.subject_key,
    v_s.attributes
  )
  returning id into v_entry;
  if v_s.subject_key is not null then
    select id into v_previous from public.memory_entries
     where space_id = v_s.space_id and subject_key = v_s.subject_key and status = 'active' and id <> v_entry
     order by coalesce(effective_at, created_at) desc limit 1;
    if v_previous is not null then perform private.supersede_entry(v_previous, v_entry); end if;
  end if;
  -- A contradiction the person settled in favour of the new fact: the fact it contradicts becomes history
  -- (only a current fact of the same memory; anything else is left as it is).
  if v_s.conflicts_with is not null and exists (
       select 1 from public.memory_entries e where e.id = v_s.conflicts_with and e.space_id = v_s.space_id and e.status = 'active') then
    perform private.supersede_entry(v_s.conflicts_with, v_entry);
  end if;
  update public.memory_suggestions
     set status = 'approved', decided_by = (select auth.uid()), decided_at = now(), entry_id = v_entry
   where id = v_s.id;
  perform private.log_event('company', v_s.company_id, 'memory.suggestion_approved', 'memory_space', v_s.space_id::text,
    jsonb_build_object('kind', v_s.kind));
  return v_entry;
end;
$$;

-- A contradiction proposal, decided by the person it was proposed to: 'replace' (the new fact replaces the
-- one it contradicts), 'both' (both are right: the new fact is added beside it — only when they are on two
-- different subjects) or 'keep' (the current fact stays, the proposal is refused).
create function public.decide_memory_conflict(p_suggestion uuid, p_choice text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_s public.memory_suggestions;
begin
  select * into v_s from public.memory_suggestions where id = p_suggestion for update;
  if v_s.id is null or not private.can_write_space(v_s.space_id) or v_s.proposed_by is distinct from (select auth.uid()) then
    perform private.fail('forbidden');
  end if;
  if v_s.status <> 'pending' then perform private.fail('already_decided'); end if;
  if p_choice = 'keep' then
    return public.decide_memory_suggestion(p_suggestion, false);
  elsif p_choice = 'replace' then
    return public.decide_memory_suggestion(p_suggestion, true);
  elsif p_choice = 'both' then
    -- Two values for one subject are never both current: "both" is for two subjects.
    if v_s.subject_key is not null and exists (
         select 1 from public.memory_entries e where e.space_id = v_s.space_id and e.subject_key = v_s.subject_key and e.status = 'active') then
      perform private.fail('validation');
    end if;
    update public.memory_suggestions set conflicts_with = null where id = v_s.id;
    return public.decide_memory_suggestion(p_suggestion, true);
  end if;
  perform private.fail('validation');
  return null;
end;
$$;
revoke all on function public.decide_memory_conflict(uuid, text) from public, anon;
grant execute on function public.decide_memory_conflict(uuid, text) to authenticated;

-- ─── 2. Flags between two current entries ───────────────────────────────────
create table public.memory_flags (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null,
  company_id uuid not null,
  kind text not null check (kind in ('contradiction', 'duplicate')),
  -- same_subject: two current values for one subject key; similar_values: close entries whose values
  -- differ; same_content: the same thing written twice.
  reason text not null check (reason in ('same_subject', 'similar_values', 'same_content')),
  entry_a uuid not null references public.memory_entries (id) on delete cascade,
  entry_b uuid not null references public.memory_entries (id) on delete cascade,
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  -- kept_a / kept_b: the other one became history; both: the person kept both; gone: one of them is no
  -- longer current (deleted, replaced or expired since).
  resolution text check (resolution in ('kept_a', 'kept_b', 'both', 'gone')),
  detected_at timestamptz not null default now(),
  decided_by uuid references public.profiles (id) on delete set null,
  decided_at timestamptz,
  -- One flag per pair, whatever happens to it: a pair a person kept is never flagged again.
  constraint memory_flags_pair check (entry_a < entry_b),
  constraint memory_flags_pair_unique unique (entry_a, entry_b),
  foreign key (space_id, company_id) references public.memory_spaces (id, company_id) on delete cascade
);
comment on table public.memory_flags is
  'Contradictions and duplicates found between two current entries of one memory, for a person to resolve. Ids only.';
create index memory_flags_space on public.memory_flags (space_id, status);
create index memory_flags_entry_b on public.memory_flags (entry_b);
create index memory_flags_open on public.memory_flags (detected_at) where status = 'open';

alter table public.memory_flags enable row level security;
revoke all on public.memory_flags from anon, authenticated;
grant select on public.memory_flags to authenticated;
-- Whoever may read the memory sees its flags (both entries are in that memory); only our server writes them.
create policy memory_flags_select on public.memory_flags
  for select to authenticated using (private.can_read_space(space_id));

-- Keep one entry (the other becomes history, replaced by it) or keep both. Writers of the memory only.
create function public.resolve_memory_flag(p_flag uuid, p_keep uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v public.memory_flags;
  v_other uuid;
begin
  select * into v from public.memory_flags where id = p_flag for update;
  if v.id is null or not private.can_write_space(v.space_id) then perform private.fail('not_found'); end if;
  if v.status <> 'open' then perform private.fail('already_decided'); end if;
  if p_keep is null then
    update public.memory_flags set status = 'dismissed', resolution = 'both', decided_by = (select auth.uid()), decided_at = now()
     where id = v.id;
  else
    if p_keep <> v.entry_a and p_keep <> v.entry_b then perform private.fail('validation'); end if;
    v_other := case when p_keep = v.entry_a then v.entry_b else v.entry_a end;
    -- Both must still be current and in this memory (checked there, with the write right).
    perform private.supersede_entry(v_other, p_keep);
    update public.memory_flags
       set status = 'resolved', resolution = case when p_keep = v.entry_a then 'kept_a' else 'kept_b' end,
           decided_by = (select auth.uid()), decided_at = now()
     where id = v.id;
    -- The other flags of the entry that became history are settled with it.
    update public.memory_flags set status = 'resolved', resolution = 'gone', decided_at = now()
     where status = 'open' and id <> v.id and (entry_a = v_other or entry_b = v_other);
  end if;
  perform private.log_event('company', v.company_id, 'memory.flag_resolved', 'memory_space', v.space_id::text,
    jsonb_build_object('kind', v.kind, 'kept', p_keep is not null));
end;
$$;
revoke all on function public.resolve_memory_flag(uuid, uuid) from public, anon;
grant execute on function public.resolve_memory_flag(uuid, uuid) to authenticated;

-- ─── 3. Maintenance: lease, last run, sweeps (our server only) ──────────────
create table public.memory_maintenance (
  name text primary key check (name ~ '^[a-z][a-z0-9_.-]{0,40}$'),
  -- A pass in progress (or a pause after a provider failure) until then.
  locked_until timestamptz,
  last_run_at timestamptz,
  -- Counts of the last pass (no content).
  detail jsonb not null default '{}'::jsonb
);
alter table public.memory_maintenance enable row level security;
revoke all on public.memory_maintenance from anon, authenticated;

-- Takes the lease of one sweep for p_minutes; false when another pass holds it (or a pause runs).
create function public.memory_maintenance_claim(p_name text, p_minutes integer default 10) returns boolean
language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_name text;
begin
  insert into public.memory_maintenance as m (name, locked_until)
  values (p_name, now() + make_interval(mins => greatest(coalesce(p_minutes, 10), 1)))
  on conflict (name) do update set locked_until = excluded.locked_until
   where m.locked_until is null or m.locked_until < now()
  returning m.name into v_name;
  return v_name is not null;
end;
$$;

-- Ends a pass: its counts are kept; p_pause_minutes > 0 keeps the lease that long (a provider that failed).
create function public.memory_maintenance_finish(p_name text, p_detail jsonb, p_pause_minutes integer default 0) returns void
language sql volatile security invoker set search_path = '' as $$
  update public.memory_maintenance
     set last_run_at = now(), detail = coalesce(p_detail, '{}'::jsonb),
         locked_until = case when coalesce(p_pause_minutes, 0) > 0 then now() + make_interval(mins => p_pause_minutes) else null end
   where name = p_name;
$$;

-- Facts whose "valid until" date has come: expired (history), a batch at a time.
create function public.memory_expire_due(p_limit integer default 500) returns integer
language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_count integer;
begin
  update public.memory_entries e set status = 'expired'
   where e.id in (
     select x.id from public.memory_entries x
      where x.status = 'active' and x.expires_at is not null and x.expires_at <= now()
      order by x.expires_at
      limit least(greatest(coalesce(p_limit, 500), 1), 2000)
      for update skip locked);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Open flags whose entries are no longer both current (deleted ones cascade; replaced or expired ones here).
create function public.memory_close_flags(p_limit integer default 500) returns integer
language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_count integer;
begin
  update public.memory_flags f set status = 'resolved', resolution = 'gone', decided_at = now()
   where f.id in (
     select x.id from public.memory_flags x
       join public.memory_entries a on a.id = x.entry_a
       join public.memory_entries b on b.id = x.entry_b
      where x.status = 'open' and (a.status <> 'active' or b.status <> 'active')
      limit least(greatest(coalesce(p_limit, 500), 1), 2000));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Entries changed since the last pass (a batch, marked as compared), each with its closest current
-- neighbours in the same memory: the same subject key, close in meaning (same embeddings model), or — when
-- either has no vector — close in words. Pairs already flagged (whatever their outcome) are left out. Our
-- server classifies each pair with the learning's own rules (src/modules/memory/maintenance-rules.ts).
-- p_company: only that company's entries (null: all, oldest change first).
create function public.memory_flag_candidates(p_limit integer default 100, p_min_similarity double precision default 0.9, p_company uuid default null)
returns table (
  company_id uuid, space_id uuid, a_id uuid, a_kind text, a_key text, a_title text, a_content text, a_attributes jsonb,
  b_id uuid, b_kind text, b_key text, b_title text, b_content text, b_attributes jsonb, similarity double precision
)
language plpgsql volatile security invoker set search_path = '' as $$
begin
  return query
  with picked as (
    update public.memory_entries e set scanned_at = now()
     where e.id in (
       select x.id from public.memory_entries x
        where x.status = 'active' and x.scanned_at is null and (p_company is null or x.company_id = p_company)
        order by x.updated_at
        limit least(greatest(coalesce(p_limit, 100), 1), 500)
        for update skip locked)
    returning e.id, e.company_id, e.space_id, e.kind, e.subject_key, e.title, e.content, e.attributes, e.embedding, e.embedding_model
  )
  select p.company_id, p.space_id, p.id, p.kind, p.subject_key, p.title, p.content, p.attributes,
         n.id, n.kind, n.subject_key, n.title, n.content, n.attributes, n.similarity
  from picked p
  cross join lateral (
    select o.id, o.kind, o.subject_key, o.title, o.content, o.attributes,
           case when p.embedding is not null and o.embedding is not null and o.embedding_model = p.embedding_model
                then 1 - (o.embedding operator(extensions.<=>) p.embedding)
                else extensions.similarity(o.title || ' ' || o.content, p.title || ' ' || p.content)::double precision end as similarity
    from public.memory_entries o
    where o.space_id = p.space_id and o.status = 'active' and o.id <> p.id
      and (
        (p.subject_key is not null and o.subject_key = p.subject_key)
        or (p.embedding is not null and o.embedding is not null and o.embedding_model = p.embedding_model
            and 1 - (o.embedding operator(extensions.<=>) p.embedding) >= coalesce(p_min_similarity, 0.9))
        or ((p.embedding is null or o.embedding is null or o.embedding_model is distinct from p.embedding_model)
            and extensions.similarity(o.title || ' ' || o.content, p.title || ' ' || p.content) >= 0.5)
      )
    order by (p.subject_key is not null and o.subject_key = p.subject_key) desc, 7 desc
    limit 3
  ) n
  where not exists (
    select 1 from public.memory_flags f where f.entry_a = least(p.id, n.id) and f.entry_b = greatest(p.id, n.id));
end;
$$;

-- Rows indexed with another model are found through these (written "model < x or model > x" below so
-- that the index serves the search; nearly every row has the current model).
create index memory_entries_embedding_model on public.memory_entries (embedding_model) where status = 'active';
create index document_chunks_embedding_model on public.document_chunks (embedding_model);

-- What to index again with the configured embeddings model (p_model): current entries and passages of
-- ready documents indexed with another model, or not at all. Memories that keep their content away from
-- the embeddings provider (p_provider) are left out. Each row says whom the indexing is charged to: the
-- entry's author (or last editor), the document's uploader, else the company's owner.
create function public.memory_reindex_candidates(p_model text, p_provider public.ai_provider, p_limit integer default 96, p_company uuid default null)
returns table (item text, id uuid, company_id uuid, charged_to uuid, body text, version timestamptz, document_id uuid)
language sql stable security invoker set search_path = '' as $$
  (select 'entry'::text, e.id, e.company_id,
          coalesce(e.author_id, e.updated_by,
            (select m.user_id from public.company_members m
              where m.company_id = e.company_id and m.role = 'owner' and m.status = 'active' order by m.joined_at limit 1)),
          e.title || E'\n' || e.content, e.updated_at, null::uuid
     from public.memory_entries e
     join public.memory_spaces s on s.id = e.space_id
    where e.status = 'active' and (e.embedding_model is null or e.embedding_model < p_model or e.embedding_model > p_model)
      and not (p_provider = any (s.blocked_providers)) and (p_company is null or e.company_id = p_company)
    order by e.company_id, e.updated_at
    limit least(greatest(coalesce(p_limit, 96), 1), 500))
  union all
  (select 'chunk'::text, c.id, c.company_id,
          coalesce(d.uploaded_by,
            (select m.user_id from public.company_members m
              where m.company_id = c.company_id and m.role = 'owner' and m.status = 'active' order by m.joined_at limit 1)),
          c.content, d.created_at, c.document_id
     from public.document_chunks c
     join public.documents d on d.id = c.document_id and d.status = 'ready'
     join public.memory_spaces s on s.id = c.space_id
    where (c.embedding_model is null or c.embedding_model < p_model or c.embedding_model > p_model)
      and not (p_provider = any (s.blocked_providers)) and (p_company is null or c.company_id = p_company)
    order by c.company_id, c.document_id, c.chunk_index
    limit least(greatest(coalesce(p_limit, 96), 1), 500));
$$;

-- Stores the new vectors ({id, item, v, at}); an entry edited meanwhile is left for the next pass (its
-- new text is indexed when saved). Documents whose passages all have a vector again lose their "words only" note.
create function public.memory_reindex_store(p_items jsonb, p_model text) returns integer
language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_entries integer;
  v_chunks integer;
begin
  update public.memory_entries e
     set embedding = (x.value ->> 'v')::extensions.vector, embedding_model = p_model
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) x
   where x.value ->> 'item' = 'entry' and e.id = (x.value ->> 'id')::uuid and e.updated_at = (x.value ->> 'at')::timestamptz;
  get diagnostics v_entries = row_count;
  update public.document_chunks c
     set embedding = (x.value ->> 'v')::extensions.vector, embedding_model = p_model
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) x
   where x.value ->> 'item' = 'chunk' and c.id = (x.value ->> 'id')::uuid;
  get diagnostics v_chunks = row_count;
  update public.documents d set error_code = null
   where d.error_code like 'words_only:%'
     and d.id in (select (x.value ->> 'document')::uuid from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) x
                   where x.value ->> 'item' = 'chunk')
     and not exists (select 1 from public.document_chunks c where c.document_id = d.id and c.embedding_model is distinct from p_model);
  return v_entries + v_chunks;
end;
$$;

revoke all on function public.memory_maintenance_claim(text, integer), public.memory_maintenance_finish(text, jsonb, integer),
  public.memory_expire_due(integer), public.memory_close_flags(integer), public.memory_flag_candidates(integer, double precision, uuid),
  public.memory_reindex_candidates(text, public.ai_provider, integer, uuid), public.memory_reindex_store(jsonb, text)
  from public, anon, authenticated;
grant execute on function public.memory_maintenance_claim(text, integer), public.memory_maintenance_finish(text, jsonb, integer),
  public.memory_expire_due(integer), public.memory_close_flags(integer), public.memory_flag_candidates(integer, double precision, uuid),
  public.memory_reindex_candidates(text, public.ai_provider, integer, uuid), public.memory_reindex_store(jsonb, text)
  to service_role;
