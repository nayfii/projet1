-- Conscience looks after the memories by itself (docs/CONSCIOUSNESS.md §12): when a memory is read again, what was
-- done in it and why, how a person takes it back, and what Conscience would like to know. The app works without this
-- migration (nothing is read again then).
--
-- Everything goes through the functions below, with the person's own session: each checks that they may write in that
-- memory. Our team reaches none of it (`can_read_space` is false for them). Nothing is ever deleted by Conscience:
-- an entry becomes history, and comes back in one click.

create table public.memory_care (
  space_id uuid primary key,
  company_id uuid not null,
  /** When the last reading began: what changed since is what makes the next one due. */
  last_at timestamptz,
  started_at timestamptz,
  locked_until timestamptz,
  /** What it would like to know: [{ id, question, start, status: "open" | "closed" }]. */
  gaps jsonb not null default '[]'::jsonb check (jsonb_typeof(gaps) = 'array' and length(gaps::text) <= 20000),
  foreign key (space_id, company_id) references public.memory_spaces (id, company_id) on delete cascade
);

create table public.memory_care_log (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null,
  company_id uuid not null,
  action text not null check (action in ('merged', 'replaced', 'combined', 'expired')),
  /** The entry that became history, and the one that says it now (none for an entry past its date). The line goes with either. */
  entry_id uuid not null references public.memory_entries (id) on delete cascade,
  kept_id uuid references public.memory_entries (id) on delete cascade,
  why text not null default '' check (length(why) <= 300),
  created_at timestamptz not null default now(),
  undone_at timestamptz,
  undone_by uuid references public.profiles (id) on delete set null,
  foreign key (space_id, company_id) references public.memory_spaces (id, company_id) on delete cascade
);
create index memory_care_log_recent on public.memory_care_log (company_id, created_at desc);
create index memory_care_log_space on public.memory_care_log (space_id);
create index memory_care_log_entry on public.memory_care_log (entry_id);
create index memory_care_log_kept on public.memory_care_log (kept_id) where kept_id is not null;
create index memory_care_log_undone_by on public.memory_care_log (undone_by) where undone_by is not null;

alter table public.memory_care enable row level security;
alter table public.memory_care_log enable row level security;
revoke all on public.memory_care, public.memory_care_log from anon, authenticated;
grant select on public.memory_care, public.memory_care_log to authenticated;
create policy memory_care_select on public.memory_care for select to authenticated using (private.can_read_space(space_id));
create policy memory_care_log_select on public.memory_care_log for select to authenticated using (private.can_read_space(space_id));

-- One memory to read again, among those this person may write in: the one asked for, or the one that changed most.
-- Due after five changes (half an hour apart at least) or any change half a day later; never in a company that switched
-- automatic learning off, nor for an archived client or project. Taken for ten minutes: one reading at a time.
create or replace function public.claim_memory_care(p_company uuid, p_space uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_space uuid;
  v_row record;
begin
  if not private.is_company_member(p_company) then return null; end if;
  if exists (select 1 from public.company_ai_settings s where s.company_id = p_company and not s.auto_client_memory) then return null; end if;
  for v_row in
    select s.id from public.memory_spaces s
      left join public.memory_care c on c.space_id = s.id
      left join public.clients cl on cl.id = s.client_id
      left join public.projects p on p.id = s.project_id
      left join public.clients pc on pc.id = p.client_id
      cross join lateral (
        select count(*) as facts, count(*) filter (where c.last_at is null or greatest(e.created_at, e.updated_at) > c.last_at) as changed
          from public.memory_entries e where e.space_id = s.id and e.status = 'active') n
     where s.company_id = p_company and (p_space is null or s.id = p_space)
       and cl.archived_at is null and p.archived_at is null and pc.archived_at is null
       and (c.locked_until is null or c.locked_until < now())
       and n.facts >= 3 and n.changed > 0
       and (c.last_at is null or (n.changed >= 5 and c.last_at < now() - interval '30 minutes') or c.last_at < now() - interval '12 hours')
     order by n.changed desc, s.id
     limit 50
  loop
    if private.can_write_space(v_row.id) then
      insert into public.memory_care as m (space_id, company_id, started_at, locked_until)
      values (v_row.id, p_company, now(), now() + interval '10 minutes')
      on conflict (space_id) do update set started_at = excluded.started_at, locked_until = excluded.locked_until
       where m.locked_until is null or m.locked_until < now()
      returning m.space_id into v_space;
      if v_space is not null then return v_space; end if;
    end if;
  end loop;
  return null;
end $$;

-- The reading is over. One that failed is tried again in half an hour.
create or replace function public.finish_memory_care(p_space uuid, p_ok boolean, p_gaps jsonb default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_write_space(p_space) then perform private.fail('not_found'); end if;
  update public.memory_care c
     set last_at = case when p_ok then c.started_at else c.last_at end,
         locked_until = case when p_ok then null else now() + interval '30 minutes' end,
         gaps = coalesce(p_gaps, c.gaps)
   where c.space_id = p_space and c.locked_until > now();
end $$;

-- What Conscience does alone: an entry becomes history (replaced by another of the same memory, or past its date), with
-- the reason. The flags it settles close with nobody's name.
create or replace function public.apply_memory_care(p_action text, p_old uuid, p_new uuid, p_why text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v public.memory_entries;
  v_id uuid;
begin
  if p_action not in ('merged', 'replaced', 'combined', 'expired') or (p_action = 'expired') <> (p_new is null) then perform private.fail('validation'); end if;
  select * into v from public.memory_entries where id = p_old for update;
  if v.id is null or not private.can_write_space(v.space_id) then perform private.fail('not_found'); end if;
  if p_action = 'expired' then
    if v.status <> 'active' then perform private.fail('validation'); end if;
    update public.memory_entries set expires_at = now() where id = v.id;
  else
    perform private.supersede_entry(p_old, p_new);
  end if;
  update public.memory_flags f
     set status = 'resolved', decided_at = now(),
         resolution = case when p_new is not null and p_new = f.entry_a then 'kept_a' when p_new is not null and p_new = f.entry_b then 'kept_b' else 'gone' end
   where f.status = 'open' and (f.entry_a = p_old or f.entry_b = p_old);
  insert into public.memory_care_log (space_id, company_id, action, entry_id, kept_id, why)
  values (v.space_id, v.company_id, p_action, p_old, p_new, left(coalesce(p_why, ''), 300))
  returning id into v_id;
  return v_id;
end $$;

-- "Annuler": the entry is current again and Conscience never brings the two together a second time.
create or replace function public.undo_memory_care(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v public.memory_care_log;
  v_from uuid[];
begin
  select * into v from public.memory_care_log where id = p_id for update;
  if v.id is null or not private.can_write_space(v.space_id) then perform private.fail('not_found'); end if;
  if v.undone_at is not null then perform private.fail('already_decided'); end if;
  if v.action = 'combined' then
    v_from := array(select l.entry_id from public.memory_care_log l where l.kept_id = v.kept_id and l.action = 'combined');
    -- What was written from them goes; the trigger brings them back.
    delete from public.memory_entries where id = v.kept_id;
  else
    v_from := array[v.entry_id, v.kept_id];
    update public.memory_entries set status = 'active', superseded_by = null, superseded_at = null, expires_at = null,
           confirmed_at = now(), confirmed_by = (select auth.uid())
     where id = v.entry_id and (status = 'expired' or (status = 'superseded' and superseded_by = v.kept_id));
    if not found then perform private.fail('validation'); end if;
    update public.memory_care_log set undone_at = now(), undone_by = (select auth.uid()) where id = v.id;
  end if;
  insert into public.memory_flags as f (space_id, company_id, kind, reason, entry_a, entry_b, status, resolution, decided_by, decided_at)
  select v.space_id, v.company_id, 'duplicate', 'same_content', a.id, b.id, 'dismissed', 'both', (select auth.uid()), now()
    from unnest(v_from) a(id) join unnest(v_from) b(id) on a.id < b.id
  on conflict (entry_a, entry_b) do update
     set status = 'dismissed', resolution = 'both', decided_by = excluded.decided_by, decided_at = excluded.decided_at;
  perform private.log_event('company', v.company_id, 'memory.care_undone', 'memory_space', v.space_id::text, jsonb_build_object('action', v.action));
end $$;

-- In doubt: two entries a person must choose between, asked once.
create or replace function public.flag_memory_pair(p_a uuid, p_b uuid, p_kind text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_a public.memory_entries;
  v_b public.memory_entries;
begin
  if p_kind not in ('contradiction', 'duplicate') then perform private.fail('validation'); end if;
  select * into v_a from public.memory_entries where id = least(p_a, p_b);
  select * into v_b from public.memory_entries where id = greatest(p_a, p_b);
  if v_a.id is null or v_b.id is null or v_a.id = v_b.id or v_a.space_id <> v_b.space_id or not private.can_write_space(v_a.space_id) then
    perform private.fail('not_found');
  end if;
  if v_a.status <> 'active' or v_b.status <> 'active' then return false; end if;
  insert into public.memory_flags (space_id, company_id, kind, reason, entry_a, entry_b)
  values (v_a.space_id, v_a.company_id, p_kind, case p_kind when 'duplicate' then 'same_content' else 'similar_values' end, v_a.id, v_b.id)
  on conflict (entry_a, entry_b) do nothing;
  return found;
end $$;

-- A question answered, or not worth asking: it is not asked again.
create or replace function public.close_memory_gap(p_space uuid, p_id text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_write_space(p_space) then perform private.fail('not_found'); end if;
  update public.memory_care c
     set gaps = (select coalesce(jsonb_agg(case when g->>'id' = p_id then g || '{"status": "closed"}'::jsonb else g end order by n), '[]'::jsonb)
                   from jsonb_array_elements(c.gaps) with ordinality x(g, n))
   where c.space_id = p_space;
end $$;

revoke all on function public.claim_memory_care(uuid, uuid), public.finish_memory_care(uuid, boolean, jsonb), public.apply_memory_care(text, uuid, uuid, text),
  public.undo_memory_care(uuid), public.flag_memory_pair(uuid, uuid, text), public.close_memory_gap(uuid, text) from public, anon;
grant execute on function public.claim_memory_care(uuid, uuid), public.finish_memory_care(uuid, boolean, jsonb), public.apply_memory_care(text, uuid, uuid, text),
  public.undo_memory_care(uuid), public.flag_memory_pair(uuid, uuid, text), public.close_memory_gap(uuid, text) to authenticated;
