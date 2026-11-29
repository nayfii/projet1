-- Mission 07 part 1 (docs/ARCHITECTURE.md §A6.2 R3): retention and recovery rules that existed but were
-- applied only when somebody opened a page are now applied by our clock as well (the cron route calls
-- src/modules/lifecycle/server/maintenance.ts), a bounded batch at a time. The durations are the ones
-- already decided (docs/COMPLIANCE.md §11); none is new:
--   • import proposals waiting for review: 30 days (knowledge-import, PENDING_DAYS);
--   • sign-in states of a connection never completed: refused after 10 minutes (integrations, STATE_TTL_MS);
--   • an answer still "streaming" long after the chat route's 300 s limit was interrupted: it is shown as
--     stopped already (conversations/server/queries.ts); it is now stored as stopped, so Regenerate works.
-- Service role only. Additive: three functions.

create function public.lifecycle_purge_import_proposals(p_days integer, p_limit integer default 500)
returns integer
language sql security invoker set search_path = '' as $$
  with gone as (
    delete from public.knowledge_import_items
     where id in (
       select i.id from public.knowledge_import_items i
        where i.status = 'pending' and i.created_at < now() - make_interval(days => greatest(coalesce(p_days, 30), 1))
        order by i.created_at
        limit least(greatest(coalesce(p_limit, 500), 0), 5000))
    returning 1)
  select count(*)::integer from gone;
$$;

create function public.lifecycle_purge_oauth_states(p_minutes integer, p_limit integer default 500)
returns integer
language sql security invoker set search_path = '' as $$
  with gone as (
    delete from public.integration_oauth_states
     where state in (
       select s.state from public.integration_oauth_states s
        where s.created_at < now() - make_interval(mins => greatest(coalesce(p_minutes, 10), 1))
        order by s.created_at
        limit least(greatest(coalesce(p_limit, 500), 0), 5000))
    returning 1)
  select count(*)::integer from gone;
$$;

create function public.lifecycle_stop_interrupted_answers(p_minutes integer, p_limit integer default 200)
returns integer
language sql security invoker set search_path = '' as $$
  with stopped as (
    update public.messages m
       set status = 'stopped'
     where m.id in (
       select x.id from public.messages x
        where x.status = 'streaming' and x.created_at < now() - make_interval(mins => greatest(coalesce(p_minutes, 10), 6))
        order by x.created_at
        limit least(greatest(coalesce(p_limit, 200), 0), 2000))
       and m.status = 'streaming'
    returning 1)
  select count(*)::integer from stopped;
$$;

revoke all on function public.lifecycle_purge_import_proposals(integer, integer), public.lifecycle_purge_oauth_states(integer, integer),
  public.lifecycle_stop_interrupted_answers(integer, integer) from public, anon, authenticated;
grant execute on function public.lifecycle_purge_import_proposals(integer, integer), public.lifecycle_purge_oauth_states(integer, integer),
  public.lifecycle_stop_interrupted_answers(integer, integer) to service_role;
