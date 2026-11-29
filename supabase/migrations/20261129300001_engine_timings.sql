-- Mission 08 (Cendr Intelligence Engine): how long each request waits for its first character, and the
-- stage timings of a chat turn (docs/OBSERVABILITY.md "Stage timings"). Numbers only, never content.
-- Additive: two nullable columns, and our team's operations function extended with them (same keys kept).

-- From the start of the model call to its first character (null: nothing was written, or an older row).
alter table public.usage_events add column if not exists first_token_ms integer check (first_token_ms is null or first_token_ms >= 0);
-- A chat turn's stages in milliseconds ({"scope": 12, "intent": 1, …}): written by our server only.
alter table public.usage_events add column if not exists stages jsonb check (stages is null or jsonb_typeof(stages) = 'object');

-- Same function as 20261118000001_operations.sql, plus: first-token times per feature, and the latency by
-- stage of chat turns. Platform admins only; counts and times only.
create or replace function public.platform_operations_health(p_hours integer default 24)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_since timestamptz;
begin
  if not private.is_platform_admin() then perform private.fail('forbidden'); end if;
  if p_hours is null or p_hours < 1 or p_hours > 720 then perform private.fail('validation'); end if;
  v_since := now() - make_interval(hours => p_hours);
  return jsonb_build_object(
    'clock', (select jsonb_build_object('at', h.at, 'detail', h.detail) from public.platform_heartbeats h where h.name = 'workflows.tick'),
    'workflows', jsonb_build_object(
      'active', (select count(*) from public.workflows w where w.status = 'active'),
      'queued', (select count(*) from public.workflow_runs r where r.status = 'queued'),
      'waiting', (select count(*) from public.workflow_runs r where r.status = 'waiting'),
      'running', (select count(*) from public.workflow_runs r where r.status = 'running'),
      'stuck', (select count(*) from public.workflow_runs r where r.status = 'running' and r.lease_until < now() - interval '5 minutes'),
      'oldest_queued_at', (select min(r.created_at) from public.workflow_runs r where r.status = 'queued'),
      'succeeded', (select count(*) from public.workflow_runs r where r.status = 'succeeded' and r.created_at >= v_since),
      'failed', (select count(*) from public.workflow_runs r where r.status = 'failed' and r.created_at >= v_since),
      'top_error', (select r.error_code from public.workflow_runs r where r.status = 'failed' and r.created_at >= v_since and r.error_code is not null
                    group by r.error_code order by count(*) desc limit 1)
    ),
    'imports', jsonb_build_object(
      'analyzing', (select count(*) from public.knowledge_imports k where k.status = 'analyzing'),
      'started', (select count(*) from public.knowledge_imports k where k.created_at >= v_since),
      'done', (select count(*) from public.knowledge_imports k where k.status = 'done' and k.created_at >= v_since),
      'stalled', (select count(*) from public.knowledge_imports k where k.status = 'analyzing' and k.updated_at < now() - interval '1 hour')
    ),
    'integrations', coalesce((select jsonb_agg(x order by x.provider) from (
        select c.provider,
          count(*) filter (where c.status = 'active') as active,
          count(*) filter (where c.status in ('expired', 'error')) as needs_reconnect,
          count(*) filter (where c.status = 'revoked') as revoked
        from public.integration_connections c group by c.provider) x), '[]'::jsonb),
    'latency', coalesce((select jsonb_agg(l order by l.feature) from (
        select u.feature,
          count(*) as requests,
          count(*) filter (where u.status <> 'ok') as errors,
          round(percentile_cont(0.5) within group (order by u.latency_ms)::numeric) as p50_ms,
          round(percentile_cont(0.95) within group (order by u.latency_ms)::numeric) as p95_ms,
          round(percentile_cont(0.5) within group (order by u.first_token_ms)::numeric) as first_token_p50_ms,
          round(percentile_cont(0.95) within group (order by u.first_token_ms)::numeric) as first_token_p95_ms
        from public.usage_events u
        where u.created_at >= v_since and u.latency_ms is not null
        group by u.feature) l), '[]'::jsonb),
    -- Chat turns: each stage's duration (scope → intent → model → context → tools → execution), the time to
    -- the first character the person sees, and the whole turn until the answer is written.
    'stages', coalesce((select jsonb_agg(jsonb_build_object('stage', s.stage, 'requests', s.requests, 'p50_ms', s.p50_ms, 'p95_ms', s.p95_ms) order by s.ord) from (
        select k.ord, k.stage,
          count(*) as requests,
          round(percentile_cont(0.5) within group (order by (u.stages ->> k.stage)::numeric)::numeric) as p50_ms,
          round(percentile_cont(0.95) within group (order by (u.stages ->> k.stage)::numeric)::numeric) as p95_ms
        from public.usage_events u
        cross join (values (1, 'scope'), (2, 'intent'), (3, 'model'), (4, 'context'), (5, 'tools'), (6, 'first_token'), (7, 'execution'), (8, 'total')) as k(ord, stage)
        where u.created_at >= v_since and u.feature = 'chat' and u.stages is not null and jsonb_typeof(u.stages -> k.stage) = 'number'
        group by k.ord, k.stage) s), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.platform_operations_health(integer) from public, anon;
grant execute on function public.platform_operations_health(integer) to authenticated;
