-- Missions 11–13, Consciousness 2.0 — part 3 (Mission 13): retrieval and controls (docs/CONSCIOUSNESS.md §10).
--
-- 1. match_memory (hybrid: meaning + exact words, fused by reciprocal rank, current facts only — unchanged)
--    also says what matched and what our server's deterministic rerank weighs, in the same call: rank by
--    meaning, rank by words, similarity, kind, subject key, confidence, origin, freshness (last change or
--    confirmation) and "valid until". With p_prefix, words also match their longer forms ("rapport" finds
--    "rapports", "renouvellement" finds "renouvelé"): the words part catches plurals and verb forms.
--    Callers that do not ask keep the former behaviour; up to 50 results (the rerank's pool).
-- 2. Source Proof keeps why each passage was given (message_sources.why: how it matched, the question's
--    words found in it, its freshness and confidence). A deletion empties it with the quote.
-- 3. The Control Center of the Conscience page: per level of memory the viewer may read, real counts —
--    current facts, documents, proposals to confirm, open contradictions and duplicates, facts not
--    confirmed for long (stale) or overdue tasks, entries waiting for re-indexing — and when our
--    maintenance last ran. Nothing about a memory the viewer may not read; our team gets nothing.
--
-- Additive only: one nullable column; match_memory dropped and created again in this file with the same
-- arguments plus one with a default (callers unchanged) and more columns; functions.

-- ─── 1. Hybrid retrieval with what matched ──────────────────────────────────
drop function public.match_memory(uuid[], text, extensions.vector, integer, double precision, text);
create function public.match_memory(
  p_space_ids uuid[],
  p_keywords text,
  p_embedding extensions.vector(1536) default null,
  p_limit integer default 6,
  p_min_similarity double precision default 0.25,
  p_embedding_model text default null,
  p_prefix boolean default false
)
returns table (
  source_type text, id uuid, document_id uuid, space_id uuid, title text, content text,
  page integer, char_start integer, char_end integer, source_date timestamptz, score double precision,
  meaning_rank integer, words_rank integer, similarity double precision,
  kind text, subject_key text, confidence real, origin text, fresh_at timestamptz, valid_until timestamptz
)
language sql stable security invoker set search_path = '' as $$
  with q as (
    select case
             when coalesce(p_prefix, false) then (
               select to_tsquery('simple', string_agg(case when w ~ '^[0-9]+$' then w else left(w, 7) || ':*' end, ' | '))
                 from (select distinct w
                         from regexp_split_to_table(lower(private.unaccent_immutable(coalesce(p_keywords, ''))), '[^a-z0-9]+') w
                        where (length(w) >= 3 or w ~ '[0-9]') and w <> 'or') words)
             else websearch_to_tsquery('simple', private.unaccent_immutable(coalesce(p_keywords, '')))
           end as tsq,
           greatest(coalesce(p_limit, 6), 1) * 4 as pool
  ),
  by_meaning as (
    select hit.id, (row_number() over (order by hit.distance))::integer as rank, 1 - hit.distance as similarity
    from (
      (select ch.id, ch.embedding operator(extensions.<=>) p_embedding as distance
       from public.document_chunks ch
       where p_embedding is not null and ch.space_id = any (p_space_ids) and ch.embedding is not null
         and (p_embedding_model is null or ch.embedding_model = p_embedding_model)
       order by distance limit (select pool from q))
      union all
      (select e.id, e.embedding operator(extensions.<=>) p_embedding
       from public.memory_entries e
       where p_embedding is not null and e.space_id = any (p_space_ids) and e.embedding is not null
         and e.status = 'active' and (e.expires_at is null or e.expires_at > now())
         and (p_embedding_model is null or e.embedding_model = p_embedding_model)
       order by 2 limit (select pool from q))
    ) hit
    where 1 - hit.distance >= p_min_similarity
  ),
  by_words as (
    select hit.id, (row_number() over (order by hit.rank_value desc))::integer as rank
    from (
      (select ch.id, ts_rank(to_tsvector('simple', private.unaccent_immutable(ch.content)), q.tsq) as rank_value
       from public.document_chunks ch, q
       where q.tsq is not null and ch.space_id = any (p_space_ids)
         and to_tsvector('simple', private.unaccent_immutable(ch.content)) @@ q.tsq
       order by rank_value desc limit (select pool from q))
      union all
      (select e.id, ts_rank(to_tsvector('simple', private.unaccent_immutable(e.title || ' ' || e.content)), q.tsq)
       from public.memory_entries e, q
       where q.tsq is not null and e.space_id = any (p_space_ids)
         and e.status = 'active' and (e.expires_at is null or e.expires_at > now())
         and to_tsvector('simple', private.unaccent_immutable(e.title || ' ' || e.content)) @@ q.tsq
       order by 2 desc limit (select pool from q))
    ) hit
  ),
  fused as (
    select coalesce(m.id, w.id) as id,
           coalesce(1.0 / (60 + m.rank), 0) + coalesce(1.0 / (60 + w.rank), 0) as score,
           m.rank as meaning_rank, w.rank as words_rank, m.similarity
    from by_meaning m full join by_words w on w.id = m.id
  )
  select * from (
    select 'document_chunk'::text, ch.id, ch.document_id, ch.space_id, d.filename, ch.content, ch.page,
           ch.char_start, ch.char_end, d.created_at, f.score::double precision,
           f.meaning_rank, f.words_rank, f.similarity::double precision,
           null::text, null::text, null::real, 'document'::text, d.created_at, null::timestamptz
    from fused f
    join public.document_chunks ch on ch.id = f.id
    join public.documents d on d.id = ch.document_id and d.status = 'ready'
    union all
    select 'memory_entry', e.id, null::uuid, e.space_id, e.title, e.content, null::integer, null::integer, null::integer,
           coalesce(e.effective_at, e.updated_at), f.score::double precision,
           f.meaning_rank, f.words_rank, f.similarity::double precision,
           e.kind, e.subject_key, e.confidence, e.source_type, greatest(e.updated_at, coalesce(e.confirmed_at, e.updated_at)), e.expires_at
    from fused f
    join public.memory_entries e on e.id = f.id
  ) results
  order by 11 desc
  limit least(greatest(coalesce(p_limit, 6), 1), 50);
$$;
revoke execute on function public.match_memory(uuid[], text, extensions.vector, integer, double precision, text, boolean) from public, anon;
grant execute on function public.match_memory(uuid[], text, extensions.vector, integer, double precision, text, boolean) to authenticated, service_role;

-- ─── 2. Why a source was given, kept with Source Proof ──────────────────────
alter table public.message_sources
  add column why jsonb check (why is null or (jsonb_typeof(why) = 'object' and length(why::text) <= 2000));
comment on column public.message_sources.why is
  'Why the passage was given: how it matched, the question''s words found in it, freshness and confidence. Emptied with the quote.';

-- Deleting an entry or a document empties every copy of its text (Mission 07), the words of "why" included.
create or replace function private.memory_copies_removed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'memory_entries' then
    update public.message_sources
       set title = '', excerpt = '', why = null, removed_at = now()
     where entry_id = old.id and removed_at is null;
    update public.memory_suggestions
       set title = '—', content = '—'
     where entry_id = old.id and status = 'approved';
    update public.knowledge_import_items
       set title = '—', content = '—'
     where saved_entry_id = old.id;
  else
    update public.message_sources
       set title = '', excerpt = '', why = null, removed_at = now()
     where document_id = old.id and removed_at is null;
  end if;
  perform private.drop_client_summaries(old.space_id);
  return old;
end;
$$;
revoke all on function private.memory_copies_removed() from public, anon, authenticated;

-- ─── 3. Control Center ───────────────────────────────────────────────────────
-- Which current facts are stale: not changed nor confirmed for the number of days given per kind
-- (p_stale, e.g. {"fact": 180, "contact": 365}; a kind left out never goes stale), or tasks past their due
-- date and not done. The thresholds live in src/modules/memory/freshness.ts.
create function private.memory_is_stale(p_entry public.memory_entries, p_stale jsonb) returns boolean
language sql stable set search_path = '' as $$
  select p_entry.status = 'active'
     and (p_entry.expires_at is null or p_entry.expires_at > now())
     and (
       (p_stale ? p_entry.kind
        and greatest(p_entry.updated_at, coalesce(p_entry.confirmed_at, p_entry.updated_at))
            < now() - make_interval(days => (p_stale ->> p_entry.kind)::integer))
       or (p_entry.kind = 'task'
           and coalesce(p_entry.attributes ->> 'done', 'false') <> 'true'
           and (p_entry.attributes ->> 'due') ~ '^\d{4}-\d{2}-\d{2}$'
           and (p_entry.attributes ->> 'due') < to_char(now(), 'YYYY-MM-DD')
           and coalesce(p_entry.confirmed_at, p_entry.updated_at) < now() - interval '1 day')
     );
$$;

-- One call for the Conscience page: per level the caller may read (company, team, client, project; personal:
-- their own notes), real counts; then what needs a person (open contradictions and duplicates whose two
-- entries are current, stale facts — oldest first; at most p_limit of each, short texts of those memories
-- only); and when our maintenance last ran. The memories the caller may read are computed once, with
-- their own rights; the counts are read set by set. p_model: the configured embeddings model (null: the
-- re-indexing backlog is not counted, e.g. no embeddings provider). Nothing for a non-member.
create function public.memory_control_center(p_company uuid, p_stale jsonb default '{}'::jsonb, p_model text default null, p_limit integer default 12)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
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
    -- As the suggestions' own rule shows them: to the memory's writers, or to the person who asked.
    select g.space_id, count(*) as n
      from public.memory_suggestions g
     where g.space_id = any (v_spaces) and g.status = 'pending' and (g.proposed_by = v_user or private.can_write_space(g.space_id))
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
$$;

revoke all on function private.memory_is_stale(public.memory_entries, jsonb) from public, anon;
grant execute on function private.memory_is_stale(public.memory_entries, jsonb) to authenticated, service_role;
revoke all on function public.memory_control_center(uuid, jsonb, text, integer) from public, anon;
grant execute on function public.memory_control_center(uuid, jsonb, text, integer) to authenticated;
