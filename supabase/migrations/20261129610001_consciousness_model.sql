-- Missions 11–13, Consciousness 2.0 — part 1 (Mission 11): the data model (docs/CONSCIOUSNESS.md §10).
--
-- Already there since 2026-11-06 (kept as they are): kinds (fact, decision, commitment, preference,
-- contact, procedure, note — the "category" of an entry), a stable subject key, versions by supersession
-- (status, superseded_by, superseded_at), confidence (0–1), the date a fact became true (effective_at),
-- "valid until" (expires_at), the last time it was stated again (confirmed_at), structured attributes.
--
-- Added here:
-- 1. Two kinds: task (something to do, with an owner, a due date, done or not) and deadline (what must
--    happen by when). Suggestions accept them too.
-- 2. A third state, expired: a fact whose "valid until" date has passed is history. It was already never
--    given to a model (match_memory and the brief filter on the date); the state makes it explicit for the
--    learning, the conflict flags, the counts and the history. Moving the date later (or removing it)
--    makes the fact current again; a date already past makes it expired at once.
-- 3. Freshness: who last confirmed a fact (confirmed_by), with "Still true" (confirm) and "No longer true"
--    (expire, reversible) for the people who may write the memory.
-- 4. History of edits: the previous title, text and kind of an entry are kept each time someone edits it
--    (memory_entry_versions, readable by whoever may read the memory, deleted with the entry).
-- 5. scanned_at: when our maintenance last compared the entry with its neighbours (duplicates,
--    contradictions); reset when its text or state changes.
--
-- Additive only: two kinds and one state added to checks (widened, never narrowed), three nullable columns,
-- one table, triggers and functions. Nothing is deleted or rewritten by this migration.

-- ─── 1. Kinds: tasks and deadlines ──────────────────────────────────────────
alter table public.memory_entries drop constraint memory_entries_kind_check;
alter table public.memory_entries add constraint memory_entries_kind_check
  check (kind in ('fact', 'decision', 'commitment', 'preference', 'contact', 'procedure', 'note', 'task', 'deadline'));
alter table public.memory_suggestions drop constraint memory_suggestions_fact_kind_check;
alter table public.memory_suggestions add constraint memory_suggestions_fact_kind_check
  check (fact_kind in ('fact', 'decision', 'commitment', 'preference', 'contact', 'procedure', 'note', 'task', 'deadline'));

-- ─── 2. Expired: past its "valid until" date, kept as history ───────────────
alter table public.memory_entries drop constraint memory_entries_status_check;
alter table public.memory_entries add constraint memory_entries_status_check
  check (status in ('active', 'superseded', 'expired'));

-- ─── 3. Freshness ───────────────────────────────────────────────────────────
alter table public.memory_entries
  add column confirmed_by uuid references public.profiles (id) on delete set null,
  add column scanned_at timestamptz;
comment on column public.memory_entries.confirmed_by is 'Who last said the fact is still true (with confirmed_at).';
comment on column public.memory_entries.scanned_at is
  'When our maintenance last compared this entry with its neighbours (duplicates, contradictions). Null: to do.';

-- Expiry follows "valid until" in both directions; a changed text or state is compared again by the maintenance.
create function private.memory_entries_state() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status = 'expired' and (new.expires_at is null or new.expires_at > now()) then
    new.status := 'active';
  elsif new.status = 'active' and new.expires_at is not null and new.expires_at <= now() then
    new.status := 'expired';
  end if;
  if tg_op = 'UPDATE' then
    if new.title is distinct from old.title or new.content is distinct from old.content or new.status is distinct from old.status then
      new.scanned_at := null;
    end if;
  end if;
  return new;
end;
$$;
create trigger memory_entries_state before insert or update of title, content, status, expires_at on public.memory_entries
  for each row execute function private.memory_entries_state();

-- Due dates reached since: the maintenance moves them to expired in bounded batches (match_memory and the
-- brief already leave them out meanwhile). Entries not compared yet: the maintenance's queue.
create index memory_entries_expiry on public.memory_entries (expires_at) where status = 'active' and expires_at is not null;
create index memory_entries_unscanned on public.memory_entries (updated_at) where status = 'active' and scanned_at is null;

-- "Still true": a person who may write the memory confirms a current fact.
create function public.confirm_memory_entry(p_entry uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v public.memory_entries;
begin
  select * into v from public.memory_entries where id = p_entry for update;
  if v.id is null or not private.can_write_space(v.space_id) then perform private.fail('not_found'); end if;
  if v.status <> 'active' then perform private.fail('validation'); end if;
  update public.memory_entries set confirmed_at = now(), confirmed_by = (select auth.uid()) where id = v.id;
  perform private.log_event('company', v.company_id, 'memory.entry_confirmed', 'memory_space', v.space_id::text, '{}'::jsonb);
end;
$$;

-- "No longer true" (p_expired = true): valid until now, kept as history, never given to a model again.
-- Undo (false): current again. Writers of the memory only.
create function public.set_memory_entry_expired(p_entry uuid, p_expired boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v public.memory_entries;
begin
  select * into v from public.memory_entries where id = p_entry for update;
  if v.id is null or not private.can_write_space(v.space_id) then perform private.fail('not_found'); end if;
  if p_expired then
    if v.status <> 'active' then perform private.fail('validation'); end if;
    update public.memory_entries set expires_at = now() where id = v.id;
  else
    if v.status <> 'expired' then perform private.fail('validation'); end if;
    update public.memory_entries set expires_at = null where id = v.id;
  end if;
  perform private.log_event('company', v.company_id, case when p_expired then 'memory.entry_expired' else 'memory.entry_restored' end,
    'memory_space', v.space_id::text, '{}'::jsonb);
end;
$$;

revoke all on function public.confirm_memory_entry(uuid), public.set_memory_entry_expired(uuid, boolean) from public, anon;
grant execute on function public.confirm_memory_entry(uuid), public.set_memory_entry_expired(uuid, boolean) to authenticated;
revoke all on function private.memory_entries_state() from public, anon, authenticated;

-- ─── 4. History of edits ────────────────────────────────────────────────────
create table public.memory_entry_versions (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references public.memory_entries (id) on delete cascade,
  space_id uuid not null,
  company_id uuid not null,
  -- The text as it was before the edit.
  title text not null,
  content text not null,
  kind text not null,
  -- Who replaced it, and when.
  edited_by uuid references public.profiles (id) on delete set null,
  replaced_at timestamptz not null default now(),
  foreign key (space_id, company_id) references public.memory_spaces (id, company_id) on delete cascade
);
comment on table public.memory_entry_versions is
  'Earlier texts of a memory entry, one per edit. Read with the same rights as the memory; deleted with the entry.';
create index memory_entry_versions_entry on public.memory_entry_versions (entry_id, replaced_at desc);

alter table public.memory_entry_versions enable row level security;
revoke all on public.memory_entry_versions from anon, authenticated;
grant select on public.memory_entry_versions to authenticated;
create policy memory_entry_versions_select on public.memory_entry_versions
  for select to authenticated using (private.can_read_space(space_id));

create function private.memory_entries_keep_version() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.title is distinct from old.title or new.content is distinct from old.content or new.kind is distinct from old.kind then
    insert into public.memory_entry_versions (entry_id, space_id, company_id, title, content, kind, edited_by)
    values (old.id, old.space_id, old.company_id, old.title, old.content, old.kind, (select auth.uid()));
  end if;
  return new;
end;
$$;
create trigger memory_entries_keep_version after update of title, content, kind on public.memory_entries
  for each row execute function private.memory_entries_keep_version();
revoke all on function private.memory_entries_keep_version() from public, anon, authenticated;
