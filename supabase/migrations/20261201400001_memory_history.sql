-- Conscience, flaw hunt (docs/CONSCIOUSNESS.md §11): a memory's history when versions are deleted, and what waits for
-- a person. The app works with and without this migration (nothing in it is new to the code).

-- 1. The version before came back in a BEFORE trigger, which failed as soon as a version and the one it had replaced
--    were deleted by the same command: a client, project or team with a single replaced fact could not be deleted for
--    good, nor an earlier message edited after two values of one fact. It is now done once the rows are gone, so only
--    what remains is touched.
--    Deleting a version that had itself been replaced brought the oldest value back beside the current one: what it
--    had replaced now points to the version that remains.
create index if not exists memory_entries_superseded_by on public.memory_entries (superseded_by) where superseded_by is not null;

drop trigger if exists memory_entries_restore_previous on public.memory_entries;
create or replace function private.memory_entries_restore_previous() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_next uuid := old.superseded_by;
  v_after uuid;
begin
  -- Nothing left that this version had replaced: the usual case, and a whole memory deleted at once.
  if not exists (select 1 from public.memory_entries where superseded_by = old.id) then return null; end if;
  -- The version that came after it, past those deleted by the same command.
  for i in 1..200 loop
    select d.superseded_by into v_after from deleted_entries d where d.id = v_next;
    exit when not found;
    v_next := v_after;
  end loop;
  if v_next is not null and exists (select 1 from public.memory_entries where id = v_next) then
    update public.memory_entries set superseded_by = v_next where superseded_by = old.id and status = 'superseded';
  else
    update public.memory_entries set status = 'active', superseded_by = null, superseded_at = null
     where superseded_by = old.id and status = 'superseded';
  end if;
  return null;
end $$;
-- Its name sorts before the foreign key's own trigger ("RI_…"), which empties `superseded_by`: triggers of one event run
-- in name order.
create trigger "A_memory_entries_restore_previous" after delete on public.memory_entries
  referencing old table as deleted_entries
  for each row execute function private.memory_entries_restore_previous();

-- 2. Two people (or two clicks) answering one proposal at the same moment wrote the fact twice.
CREATE OR REPLACE FUNCTION public.decide_memory_suggestion(p_suggestion uuid, p_approve boolean, p_title text DEFAULT NULL::text, p_content text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_s public.memory_suggestions;
  v_entry uuid;
  v_previous uuid;
begin
  -- Locked: two answers at the same moment never write the fact twice.
  select * into v_s from public.memory_suggestions where id = p_suggestion for update;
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
$function$;

-- 3. "To confirm" counted proposals this person cannot answer: a colleague's, or their own in a memory they may only read.
CREATE OR REPLACE FUNCTION public.memory_control_center(p_company uuid, p_stale jsonb DEFAULT '{}'::jsonb, p_model text DEFAULT NULL::text, p_limit integer DEFAULT 12)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := (select auth.uid());
  v_spaces uuid[];
  v_stale jsonb := coalesce(p_stale, '{}'::jsonb);
  v_limit integer := least(greatest(coalesce(p_limit, 12), 1), 50);
  v_levels jsonb;
  v_attention jsonb;
begin
  if v_user is null or not private.is_company_member(p_company) then return null; end if;
  select coalesce(array_agg(s.id), '{}') into v_spaces
    from public.memory_spaces s
    left join public.projects p on p.id = s.project_id
   where s.company_id = p_company and private.can_read_space(s.id) and p.archived_at is null;

  with sp as (
    select s.id, s.kind::text as kind from public.memory_spaces s where s.id = any (v_spaces)
  ),
  facts as (
    select e.space_id, count(*) as n,
           count(*) filter (where private.memory_is_stale(e, v_stale)) as stale,
           count(*) filter (where p_model is not null and (e.embedding_model is null or e.embedding_model < p_model or e.embedding_model > p_model)) as reindex
      from public.memory_entries e
     where e.space_id = any (v_spaces) and e.status = 'active' and (e.expires_at is null or e.expires_at > now())
     group by e.space_id
  ),
  docs as (
    select d.space_id, count(*) as n from public.documents d where d.space_id = any (v_spaces) group by d.space_id
  ),
  passages as (
    select c.space_id, count(*) as n
      from public.document_chunks c join public.documents d on d.id = c.document_id and d.status = 'ready'
     where p_model is not null and c.space_id = any (v_spaces)
       and (c.embedding_model is null or c.embedding_model < p_model or c.embedding_model > p_model)
     group by c.space_id
  ),
  proposals as (
    -- Only what this person can answer: a promotion, or their own proposal, in a memory they may write in.
    select g.space_id, count(*) as n
      from public.memory_suggestions g
     where g.space_id = any (v_spaces) and g.status = 'pending' and (g.kind = 'promotion' or g.proposed_by = v_user) and private.can_write_space(g.space_id)
     group by g.space_id
  ),
  flags as (
    select f.space_id, count(*) filter (where f.kind = 'contradiction') as contradictions, count(*) filter (where f.kind = 'duplicate') as duplicates
      from public.memory_flags f
      join public.memory_entries a on a.id = f.entry_a and a.status = 'active'
      join public.memory_entries b on b.id = f.entry_b and b.status = 'active'
     where f.space_id = any (v_spaces) and f.status = 'open'
     group by f.space_id
  ),
  levels as (
    select sp.kind as level, count(*) as memories,
           coalesce(sum(facts.n), 0) as facts, coalesce(sum(docs.n), 0) as documents, coalesce(sum(proposals.n), 0) as to_confirm,
           coalesce(sum(flags.contradictions), 0) as contradictions, coalesce(sum(flags.duplicates), 0) as duplicates,
           coalesce(sum(facts.stale), 0) as stale,
           case when p_model is null then null else coalesce(sum(facts.reindex), 0) + coalesce(sum(passages.n), 0) end as to_reindex
      from sp
      left join facts on facts.space_id = sp.id
      left join docs on docs.space_id = sp.id
      left join passages on passages.space_id = sp.id
      left join proposals on proposals.space_id = sp.id
      left join flags on flags.space_id = sp.id
     group by sp.kind
    union all
    select 'personal', 1, count(*), 0, 0, 0, 0, 0, case when p_model is null then null else 0 end
      from public.personal_memory n
     where n.company_id = p_company and n.user_id = v_user
  )
  select coalesce(jsonb_agg(to_jsonb(levels)), '[]'::jsonb) into v_levels from levels;

  with items as (
    (select f.kind as item, f.id as flag_id, f.reason, f.space_id, private.can_write_space(f.space_id) as can_write,
            a.id as a_id, a.title as a_title, left(a.content, 600) as a_content, a.kind as a_kind,
            greatest(a.updated_at, coalesce(a.confirmed_at, a.updated_at)) as a_date,
            b.id as b_id, b.title as b_title, left(b.content, 600) as b_content, b.kind as b_kind,
            greatest(b.updated_at, coalesce(b.confirmed_at, b.updated_at)) as b_date
       from public.memory_flags f
       join public.memory_entries a on a.id = f.entry_a and a.status = 'active'
       join public.memory_entries b on b.id = f.entry_b and b.status = 'active'
      where f.space_id = any (v_spaces) and f.status = 'open'
      order by (f.kind = 'contradiction') desc, f.detected_at desc
      limit v_limit)
    union all
    (select 'stale', null::uuid, e.kind, e.space_id, private.can_write_space(e.space_id),
            e.id, e.title, left(e.content, 600), e.kind, greatest(e.updated_at, coalesce(e.confirmed_at, e.updated_at)),
            null::uuid, null::text, null::text, null::text, null::timestamptz
       from public.memory_entries e
      where e.space_id = any (v_spaces) and e.status = 'active' and private.memory_is_stale(e, v_stale)
      order by greatest(e.updated_at, coalesce(e.confirmed_at, e.updated_at))
      limit v_limit)
  )
  select coalesce(jsonb_agg(to_jsonb(items)), '[]'::jsonb) into v_attention from items;

  return jsonb_build_object(
    'levels', v_levels,
    'attention', v_attention,
    'last_run_at', (select max(m.last_run_at) from public.memory_maintenance m where m.name in ('memory.scan', 'memory.reindex', 'memory.expire'))
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.memory_decisions_waiting(p_company uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'proposals', (select count(*) from public.memory_suggestions where company_id = p_company and status = 'pending' and private.can_write_space(space_id)),
    'access_requests', (select count(*) from public.client_access_requests
                        where company_id = p_company and status = 'pending' and requester_id <> (select auth.uid())));
$function$;

-- 4. An answer kept the name of the memories left out of it, and everyone who later joined the conversation received it,
--    including people who may not know that client exists. Only the memory's id and kind stay (the name is looked up
--    with the reader's own rights); the names already written are removed.
update public.messages m
   set context_meta = jsonb_set(m.context_meta, '{memory,blocked}',
         (select jsonb_agg(b - 'clientName') from jsonb_array_elements(m.context_meta -> 'memory' -> 'blocked') b))
 where m.context_meta @? '$.memory.blocked[*].clientName';
