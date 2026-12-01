-- Mission 29 (pre-launch security review, docs/SECURITY.md "Pre-launch review (Mission 29)"): three contained fixes.
-- Additive: one column with a default, one trigger, one function replaced with the same signature, grants narrowed.
-- No data is changed. Tests: tests/integration/prelaunch-review.test.ts.

-- ─── M29-1. The per-person rate limit could be emptied by the person ─────────────────────────────────────────
-- `take_rate_limit` is called with the person's own session (src/modules/usage/server/rate-limit.ts), and the caller
-- gives the window's length. Called directly through the database API with another length (one second), the stored
-- window "changed" and the count started again from 1: anyone could empty their own count between requests.
-- Now each counter remembers the length of its running window, and a window ends only once the LONGEST length asked
-- for it has passed: a shorter length asked by someone else never ends it early. A person calling the function
-- themselves still only adds to their own count (or makes their own window longer).
alter table public.rate_limit_counters
  add column window_seconds integer not null default 60 check (window_seconds between 1 and 86400);

create or replace function public.take_rate_limit(p_bucket text, p_max integer, p_window_seconds integer)
returns table (allowed boolean, retry_after integer, first_refusal boolean)
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_window integer := least(greatest(coalesce(p_window_seconds, 60), 1), 86400);
  v_start timestamptz := to_timestamp(floor(extract(epoch from now()) / v_window) * v_window);
  v_row public.rate_limit_counters;
begin
  if v_user is null then perform private.fail('not_authenticated'); end if;
  insert into public.rate_limit_counters as c (user_id, bucket, window_start, window_seconds, hits)
  values (v_user, p_bucket, v_start, v_window, 1)
  on conflict (user_id, bucket) do update
    set hits = case when now() < c.window_start + make_interval(secs => greatest(c.window_seconds, excluded.window_seconds))
                    then c.hits + 1 else 1 end,
        window_start = case when now() < c.window_start + make_interval(secs => greatest(c.window_seconds, excluded.window_seconds))
                            then c.window_start else excluded.window_start end,
        window_seconds = case when now() < c.window_start + make_interval(secs => greatest(c.window_seconds, excluded.window_seconds))
                              then greatest(c.window_seconds, excluded.window_seconds) else excluded.window_seconds end
  returning c.* into v_row;
  allowed := v_row.hits <= greatest(coalesce(p_max, 1), 1);
  retry_after := case when allowed then 0
                      else greatest(ceil(extract(epoch from (v_row.window_start + make_interval(secs => v_row.window_seconds) - now())))::integer, 1) end;
  first_refusal := v_row.hits = greatest(coalesce(p_max, 1), 1) + 1;
  return next;
end;
$$;
revoke all on function public.take_rate_limit(text, integer, integer) from public, anon;
grant execute on function public.take_rate_limit(text, integer, integer) to authenticated, service_role;

-- ─── M29-2. Six definer helpers of the private schema were executable by PUBLIC ──────────────────────────────
-- A function created in the private schema is executable by PUBLIC unless revoked; these six were not (their
-- migrations revoked nothing). Not reachable through the API (the private schema is not exposed, anonymous callers
-- have no usage on it), but `summary_fingerprint` and `agent_autonomy_max` read across companies without a check.
-- Trigger functions need no execute right to fire; the other two are only called by definer functions and triggers.
revoke all on function private.agent_autonomy_max(uuid, uuid) from public, anon, authenticated;
revoke all on function private.summary_fingerprint(uuid, integer, integer) from public, anon, authenticated;
revoke all on function private.conversation_autonomy_guard() from public, anon, authenticated;
revoke all on function private.drop_stale_summary() from public, anon, authenticated;
revoke all on function private.on_project_created_memory() from public, anon, authenticated;
revoke all on function private.on_team_created_memory() from public, anon, authenticated;

-- ─── M29-3. A placeholder written through the database API stayed live in a group's history ──────────────────
-- Only our masker writes placeholders ("[IBAN_1]"). Text a person writes is made inert ("[IBAN 1]") before anything
-- reads it, so that nobody can type a placeholder and get back a value they were never shown — a colleague who joined
-- a group conversation later (Step 10 finding 2). The chat does it (`neutralizePlaceholders`, src/modules/hide/mask.ts)
-- before saving a message, but a participant may also insert a message with their own session through the database
-- API: that message kept a live placeholder in the shared history, and the next answer could put back a value said
-- before the colleague arrived. Now the database makes every person's message inert as it is written, whatever the
-- door. Same categories as PLACEHOLDER_PATTERN (src/modules/hide/categories.ts; the test checks they match).
-- Fires before `messages_before_insert` (triggers of one event fire in name order), so the provisional title made
-- from the message is inert too. Our server's own rows (answers, `author_type` 'assistant') are left as written.
create function private.messages_inert_placeholders() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.author_type = 'user' and new.content ~ '\[(IBAN|CARD|EMAIL|PHONE|AMOUNT|PERSON|CLIENT|PROJECT|FILE|TERM|REDACTED)_[0-9]{1,4}\]' then
    new.content := regexp_replace(new.content, '\[(IBAN|CARD|EMAIL|PHONE|AMOUNT|PERSON|CLIENT|PROJECT|FILE|TERM|REDACTED)_([0-9]{1,4})\]', '[\1 \2]', 'g');
  end if;
  return new;
end;
$$;
revoke all on function private.messages_inert_placeholders() from public, anon, authenticated;

create trigger messages_a_inert_placeholders
  before insert on public.messages
  for each row execute function private.messages_inert_placeholders();
