-- Mission 06, part 2 — security foundations (docs/MASTER_PLAN.md, docs/SECURITY.md). Additive only.
--
-- 1. Workflows (risk R5, docs/ARCHITECTURE.md §A6.2): a run has no signed-in session, so our server
--    acts for its actor. Content is now read and written through functions that take the company and
--    the actor and check the actor's rights here, in SQL: the run never hands a memory id to a search,
--    and an entry can only go into a memory of the run's company that the actor may write in.
-- 2. Per-person rate limits on the AI routes: one counter per person and kind of request.
-- 3. Hide and conversation titles (functional audit, item 5): when Hide masked the first message, the
--    provisional title is taken from what the model received, never from the real values.

-- ─── 1. Workflow content, with the actor's rights ───────────────────────────
-- "Recherche dans Consciousness": the memories searched are the actor's readable memories of this
-- company, computed here (the caller cannot choose them); replaced and expired facts are left out by
-- match_memory. Each row carries its memory's provider policy (ids only), for the run's later AI steps.
create function public.workflow_match_memory(
  p_company uuid,
  p_user uuid,
  p_keywords text,
  p_embedding extensions.vector(1536) default null,
  p_limit integer default 5,
  p_embedding_model text default null
)
returns table (space_id uuid, title text, content text, source_date timestamptz, blocked_providers text[])
language sql stable security definer set search_path = '' as $$
  select m.space_id, m.title, m.content, m.source_date, coalesce(s.blocked_providers::text[], '{}')
  from public.match_memory(
         array(select x.id from public.memory_spaces x where x.company_id = p_company and private.user_space_right(x.id, p_user, false)),
         p_keywords, p_embedding, least(greatest(coalesce(p_limit, 5), 1), 10), 0.25, p_embedding_model
       ) m
  join public.memory_spaces s on s.id = m.space_id and s.company_id = p_company
  order by m.score desc;
$$;

-- "Ajouter à la Conscience": only into a memory of this company that the actor may write in, for a
-- workflow of this company. The entry's company comes from its memory (trigger), its author is the actor.
create function public.workflow_add_memory_entry(
  p_company uuid,
  p_user uuid,
  p_space uuid,
  p_title text,
  p_content text,
  p_workflow uuid,
  p_run uuid
)
returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if not exists (select 1 from public.memory_spaces s where s.id = p_space and s.company_id = p_company)
     or not exists (select 1 from public.workflows w where w.id = p_workflow and w.company_id = p_company)
     or not private.user_space_right(p_space, p_user, true) then
    perform private.fail('forbidden');
  end if;
  insert into public.memory_entries (space_id, title, content, author_id, source_type, source_ref)
  values (p_space, left(coalesce(p_title, ''), 200), left(coalesce(p_content, ''), 20000), p_user, 'workflow',
          jsonb_build_object('workflow_id', p_workflow, 'run_id', p_run))
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.workflow_match_memory(uuid, uuid, text, extensions.vector, integer, text),
  public.workflow_add_memory_entry(uuid, uuid, uuid, text, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.workflow_match_memory(uuid, uuid, text, extensions.vector, integer, text),
  public.workflow_add_memory_entry(uuid, uuid, uuid, text, text, uuid, uuid) to service_role;

-- ─── 2. Rate limits (per person, per kind of request) ───────────────────────
-- One row per person and kind: the current window and how many requests it holds (rewritten in place
-- when a new window starts, so nothing piles up). Nobody reads it but the function below.
create table public.rate_limit_counters (
  user_id uuid not null references public.profiles (id) on delete cascade,
  bucket text not null check (bucket ~ '^[a-z_]{1,40}$'),
  window_start timestamptz not null,
  hits integer not null default 0,
  primary key (user_id, bucket)
);
alter table public.rate_limit_counters enable row level security;
revoke all on public.rate_limit_counters from anon, authenticated;

-- Counts one request of the signed-in person (their own token says who: nobody counts for someone
-- else) and says whether it fits in the window, else how many seconds until the next one, and whether
-- this is the window's first refusal (logged once, not once per request). The limits are our server's
-- (src/modules/usage/rate-limits.ts); a person calling this directly only adds to their own count.
create function public.take_rate_limit(p_bucket text, p_max integer, p_window_seconds integer)
returns table (allowed boolean, retry_after integer, first_refusal boolean)
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_window integer := least(greatest(coalesce(p_window_seconds, 60), 1), 86400);
  v_start timestamptz := to_timestamp(floor(extract(epoch from now()) / v_window) * v_window);
  v_hits integer;
begin
  if v_user is null then perform private.fail('not_authenticated'); end if;
  insert into public.rate_limit_counters as c (user_id, bucket, window_start, hits)
  values (v_user, p_bucket, v_start, 1)
  on conflict (user_id, bucket) do update
    set hits = case when c.window_start = excluded.window_start then c.hits + 1 else 1 end,
        window_start = excluded.window_start
  returning c.hits into v_hits;
  allowed := v_hits <= greatest(coalesce(p_max, 1), 1);
  retry_after := case when allowed then 0
                      else greatest(ceil(extract(epoch from (v_start + make_interval(secs => v_window) - now())))::integer, 1) end;
  first_refusal := v_hits = greatest(coalesce(p_max, 1), 1) + 1;
  return next;
end;
$$;
revoke all on function public.take_rate_limit(text, integer, integer) from public, anon;
grant execute on function public.take_rate_limit(text, integer, integer) to authenticated, service_role;

-- ─── 3. Hide and the provisional title ──────────────────────────────────────
-- The first message sets the provisional title (messages_before_insert, from what the person typed).
-- When Hide masked that message, our server then stores what the model received (masked_content): the
-- provisional title is replaced by the same words with placeholders ("Virement sur [IBAN_1]…"), so a
-- protected value never sits in the title (sidebar, search, people added later, AI tasks that read it).
-- Only a title still equal to the one this very message gave is replaced (not an AI or renamed title).
create function private.title_from_masked_message() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.author_type = 'user' and new.masked_content is not null and new.masked_content is distinct from old.masked_content then
    update public.conversations c
       set title = nullif(left(regexp_replace(trim(new.masked_content), '\s+', ' ', 'g'), 80), '')
     where c.id = new.conversation_id
       and c.title_auto
       and c.title = nullif(left(regexp_replace(trim(new.content), '\s+', ' ', 'g'), 80), '');
  end if;
  return null;
end;
$$;
create trigger messages_masked_title after update of masked_content on public.messages
  for each row execute function private.title_from_masked_message();
revoke all on function private.title_from_masked_message() from public, anon, authenticated;
