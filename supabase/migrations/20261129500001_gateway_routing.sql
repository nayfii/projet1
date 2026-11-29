-- Missions 09 (Model Gateway) and 10 (routing and token optimisation). Additive only.
-- 1. Observed latency and outages per model, for the router (server only) and our console (platform admins).
-- 2. Failover: a company may let an explicit model choice be answered by another allowed model.
-- 3. Conversation summaries beyond the model's budget: stored by our server, deleted when what they cover changes.
-- 4. Credit budget per app (a company's adaptation of a built-in app).
-- 5. Usage: the summary's own feature.

-- ─── 1. Model health ─────────────────────────────────────────────────────────

-- The health windows read the most recent usage rows of every company.
create index if not exists usage_events_created on public.usage_events (created_at desc);

-- Errors that say a provider could not serve the request (another model might have): docs/ARCHITECTURE.md §A3.
create function private.is_outage(p_code text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_code in ('unavailable', 'timeout', 'rate_limited', 'provider_quota', 'auth_failed', 'model_not_found', 'missing_key'), false)
$$;

-- Recent counts per text model, every company together: requests, successes, outages, median time to the first
-- character. Read by our server only (the router's view, cached in memory); counts and times, no content.
create function public.model_health_snapshot(p_minutes integer default 15)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'model_id', h.model_id, 'provider', h.provider, 'requests', h.requests, 'ok', h.ok, 'outages', h.outages,
      'first_token_p50_ms', h.first_token_p50_ms, 'last_ok_at', h.last_ok_at, 'last_outage_at', h.last_outage_at) order by h.model_id), '[]'::jsonb)
  from (
    select u.model_id, u.provider::text as provider,
      count(*) as requests,
      count(*) filter (where u.status = 'ok') as ok,
      count(*) filter (where u.status = 'error' and private.is_outage(u.error_code)) as outages,
      round(percentile_cont(0.5) within group (order by u.first_token_ms)::numeric) as first_token_p50_ms,
      max(u.created_at) filter (where u.status = 'ok') as last_ok_at,
      max(u.created_at) filter (where u.status = 'error' and private.is_outage(u.error_code)) as last_outage_at
    from public.usage_events u
    where u.created_at >= now() - make_interval(mins => least(greatest(coalesce(p_minutes, 15), 1), 1440))
      and u.model_id is not null
      and u.feature not in ('embedding', 'avatar', 'image', 'dictation', 'render')
    group by u.model_id, u.provider
  ) h
$$;
revoke all on function public.model_health_snapshot(integer) from public, anon, authenticated;
grant execute on function public.model_health_snapshot(integer) to service_role;

-- Same function as 20261027000001_admin_consoles.sql, plus 'models': each text model over the period
-- (requests, errors, outages, first character and total time). Platform admins only; counts and times only.
create or replace function public.platform_provider_health(p_hours integer default 24)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_since timestamptz;
  v_result jsonb;
begin
  if not private.is_platform_admin() then perform private.fail('forbidden'); end if;
  if p_hours is null or p_hours < 1 or p_hours > 720 then perform private.fail('validation'); end if;
  v_since := now() - make_interval(hours => p_hours);
  select jsonb_build_object(
    'providers', coalesce((select jsonb_agg(r order by r.provider) from (
        select e.provider::text as provider,
               count(*) as requests,
               count(*) filter (where e.status = 'error') as errors,
               -- Errors that say something about the provider itself (a refused or too-long request does not).
               count(*) filter (where e.status = 'error' and coalesce(e.error_code, '') not in ('content_filtered', 'context_too_long')) as service_errors,
               (select e2.error_code from public.usage_events e2
                 where e2.provider = e.provider and e2.status = 'error' and e2.created_at >= v_since
                   and e2.error_code is not null and e2.error_code not in ('content_filtered', 'context_too_long')
                 group by e2.error_code order by count(*) desc limit 1) as top_error,
               round(avg(e.latency_ms) filter (where e.status = 'ok' and e.latency_ms is not null)) as avg_latency_ms,
               max(e.created_at) filter (where e.status = 'ok') as last_ok_at,
               max(e.created_at) filter (where e.status = 'error') as last_error_at,
               count(*) filter (where e.status = 'error' and coalesce(e.error_code, '') not in ('content_filtered', 'context_too_long')
                                  and e.created_at >= now() - interval '1 hour') as errors_last_hour,
               count(*) filter (where e.status = 'ok' and e.created_at >= now() - interval '1 hour') as ok_last_hour
        from public.usage_events e
        where e.created_at >= v_since and e.provider is not null
        group by e.provider) r), '[]'),
    'models', coalesce((select jsonb_agg(m order by m.provider, m.model_id) from (
        select e.model_id, e.provider::text as provider,
               count(*) as requests,
               count(*) filter (where e.status = 'error') as errors,
               count(*) filter (where e.status = 'error' and private.is_outage(e.error_code)) as outages,
               round(percentile_cont(0.5) within group (order by e.first_token_ms)::numeric) as first_token_p50_ms,
               round(percentile_cont(0.95) within group (order by e.first_token_ms)::numeric) as first_token_p95_ms,
               round(percentile_cont(0.5) within group (order by e.latency_ms) filter (where e.status = 'ok')::numeric) as latency_p50_ms,
               sum(e.cached_input_tokens) as cached_input_tokens,
               sum(e.input_tokens) as input_tokens,
               max(e.created_at) filter (where e.status = 'ok') as last_ok_at,
               max(e.created_at) filter (where e.status = 'error' and private.is_outage(e.error_code)) as last_outage_at
        from public.usage_events e
        where e.created_at >= v_since and e.model_id is not null
          and e.feature not in ('embedding', 'avatar', 'image', 'dictation', 'render')
        group by e.model_id, e.provider) m), '[]'),
    'render', jsonb_build_object(
        'queued', (select count(*) from public.render_jobs where status = 'queued'),
        'running', (select count(*) from public.render_jobs where status = 'running'),
        'oldest_queued_at', (select min(created_at) from public.render_jobs where status = 'queued'),
        'last_heartbeat_at', (select max(heartbeat_at) from public.render_jobs),
        'succeeded', (select count(*) from public.render_jobs where status = 'succeeded' and finished_at >= v_since),
        'failed', (select count(*) from public.render_jobs where status = 'failed' and finished_at >= v_since),
        'last_succeeded_at', (select max(finished_at) from public.render_jobs where status = 'succeeded'))
  ) into v_result;
  return v_result;
end;
$$;

-- ─── 2. Failover for an explicit choice (Administration → Modèles) ───────────

alter table public.company_ai_settings add column if not exists model_fallback_enabled boolean not null default false;

drop function public.admin_set_ai_features(uuid, boolean, boolean, boolean, boolean);
create function public.admin_set_ai_features(
  p_company uuid,
  p_auto_client_memory boolean default null,
  p_dictation_enabled boolean default null,
  p_web_search boolean default null,
  p_image_generation boolean default null,
  p_model_fallback boolean default null
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_admin_scope(p_company, 'models') then perform private.fail('forbidden'); end if;
  insert into public.company_ai_settings (company_id, auto_client_memory, dictation_enabled, web_search_enabled, image_generation_enabled, model_fallback_enabled, updated_by)
  values (p_company, coalesce(p_auto_client_memory, true), coalesce(p_dictation_enabled, true), coalesce(p_web_search, true),
          coalesce(p_image_generation, true), coalesce(p_model_fallback, false), (select auth.uid()))
  on conflict (company_id) do update set
    auto_client_memory = coalesce(p_auto_client_memory, public.company_ai_settings.auto_client_memory),
    dictation_enabled = coalesce(p_dictation_enabled, public.company_ai_settings.dictation_enabled),
    web_search_enabled = coalesce(p_web_search, public.company_ai_settings.web_search_enabled),
    image_generation_enabled = coalesce(p_image_generation, public.company_ai_settings.image_generation_enabled),
    model_fallback_enabled = coalesce(p_model_fallback, public.company_ai_settings.model_fallback_enabled),
    updated_by = excluded.updated_by;
  perform private.log_event('company', p_company, 'ai.features_updated', 'company', p_company::text,
    jsonb_strip_nulls(jsonb_build_object('auto_client_memory', p_auto_client_memory, 'dictation', p_dictation_enabled,
      'web_search', p_web_search, 'image_generation', p_image_generation, 'model_fallback', p_model_fallback)));
end;
$$;
revoke execute on function public.admin_set_ai_features(uuid, boolean, boolean, boolean, boolean, boolean) from public, anon;
grant execute on function public.admin_set_ai_features(uuid, boolean, boolean, boolean, boolean, boolean) to authenticated;

-- ─── 3. Conversation summaries ───────────────────────────────────────────────

-- The earlier part of a long conversation, summarised by a light model (Hide's placeholders, never real
-- values). Written and read by our server only (no client policy): a participant can neither forge one nor
-- read one made for another set of participants. Covers seq from_seq..through_seq.
create table public.conversation_summaries (
  conversation_id uuid primary key references public.conversations (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  from_seq integer not null check (from_seq >= 1),
  through_seq integer not null,
  message_count integer not null check (message_count >= 0),
  content text not null check (length(content) <= 20000),
  model_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (through_seq >= from_seq)
);
alter table public.conversation_summaries enable row level security;

-- What a summary covers, as it is now: ids, statuses and a hash of each message's text (no content).
create function private.summary_fingerprint(p_conversation uuid, p_from integer, p_through integer) returns text
language sql stable security definer set search_path = '' as $$
  select md5(coalesce(string_agg(m.id::text || ':' || m.status || ':' || md5(coalesce(m.masked_content, '') || '|' || m.content), ',' order by m.seq), ''))
  from public.messages m
  where m.conversation_id = p_conversation and m.seq between p_from and p_through and m.superseded_at is null
$$;

create function public.conversation_summary_fingerprint(p_conversation uuid, p_from integer, p_through integer) returns text
language sql stable security definer set search_path = '' as $$
  select private.summary_fingerprint(p_conversation, p_from, p_through)
$$;

-- Saved only if nothing it covers changed since it was read (the fingerprint taken before reading), and never
-- replacing a summary that covers more of the same shared history.
create function public.save_conversation_summary(
  p_conversation uuid, p_from integer, p_through integer, p_count integer, p_fingerprint text, p_content text, p_model text
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid;
begin
  if p_from is null or p_through is null or p_through < p_from or p_content is null or length(p_content) > 20000 then perform private.fail('validation'); end if;
  select company_id into v_company from public.conversations where id = p_conversation;
  if v_company is null then return false; end if;
  if private.summary_fingerprint(p_conversation, p_from, p_through) is distinct from p_fingerprint then return false; end if;
  insert into public.conversation_summaries (conversation_id, company_id, from_seq, through_seq, message_count, content, model_id)
  values (p_conversation, v_company, p_from, p_through, greatest(coalesce(p_count, 0), 0), p_content, p_model)
  on conflict (conversation_id) do update set
    from_seq = excluded.from_seq, through_seq = excluded.through_seq, message_count = excluded.message_count,
    content = excluded.content, model_id = excluded.model_id, updated_at = now()
  where public.conversation_summaries.from_seq <> excluded.from_seq
     or public.conversation_summaries.through_seq <= excluded.through_seq;
  return true;
end;
$$;
revoke all on function public.conversation_summary_fingerprint(uuid, integer, integer), public.save_conversation_summary(uuid, integer, integer, integer, text, text, text) from public, anon, authenticated;
grant execute on function public.conversation_summary_fingerprint(uuid, integer, integer), public.save_conversation_summary(uuid, integer, integer, integer, text, text, text) to service_role;

-- A message a summary covers is edited, replaced or deleted: the summary goes (it would carry the old text).
create function private.drop_stale_summary() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.conversation_summaries s where s.conversation_id = old.conversation_id and old.seq <= s.through_seq;
  return null;
end;
$$;
create trigger messages_drop_stale_summary
  after update of content, masked_content, superseded_at, status on public.messages
  for each row when (old.content is distinct from new.content or old.masked_content is distinct from new.masked_content
                     or old.superseded_at is distinct from new.superseded_at or old.status is distinct from new.status)
  execute function private.drop_stale_summary();
create trigger messages_drop_stale_summary_on_delete
  after delete on public.messages
  for each row execute function private.drop_stale_summary();

-- ─── 4. Credit budget per app ────────────────────────────────────────────────

-- Credits one answer of the app may use at most (null: no budget beyond the quotas).
alter table public.company_agent_settings add column if not exists credit_budget numeric check (credit_budget is null or (credit_budget > 0 and credit_budget <= 100000));

-- Same function as 20261024000001_confronter_tools.sql, plus the credit budget.
create or replace function public.admin_set_agent_settings(p_company uuid, p_agent uuid, p_settings jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_budget numeric := nullif(p_settings->>'credit_budget', '')::numeric;
begin
  if not private.has_admin_scope(p_company, 'agents') then perform private.fail('forbidden'); end if;
  if not exists (select 1 from public.agents where id = p_agent and company_id is null) then perform private.fail('not_found'); end if;
  if v_budget is not null and (v_budget <= 0 or v_budget > 100000) then perform private.fail('validation'); end if;
  insert into public.company_agent_settings (company_id, agent_id, enabled, enabled_roles, instructions_addition, tone, default_model, memory_scope, credit_budget, updated_by)
  values (p_company, p_agent, coalesce((p_settings->>'enabled')::boolean, true),
    coalesce(array(select jsonb_array_elements_text(p_settings->'enabled_roles'))::public.company_role[], '{owner,admin,member}'),
    coalesce(p_settings->>'instructions_addition', ''), coalesce(p_settings->>'tone', ''), nullif(p_settings->>'default_model', ''),
    nullif(p_settings->>'memory_scope', ''), v_budget, (select auth.uid()))
  on conflict (company_id, agent_id) do update set
    enabled = excluded.enabled, enabled_roles = excluded.enabled_roles, instructions_addition = excluded.instructions_addition,
    tone = excluded.tone, default_model = excluded.default_model, memory_scope = excluded.memory_scope,
    credit_budget = excluded.credit_budget, updated_by = excluded.updated_by, updated_at = now();
  perform private.log_event('company', p_company, 'agent.settings_updated', 'agent', p_agent::text, '{}');
end;
$$;

-- ─── 5. Usage feature for the summaries ──────────────────────────────────────

alter table public.usage_events drop constraint usage_events_feature_check;
alter table public.usage_events add constraint usage_events_feature_check
  check (feature in ('chat', 'memory', 'confronter', 'agent', 'embedding', 'handover', 'router', 'render', 'avatar', 'client_summary', 'dictation', 'title', 'image', 'workflow', 'summary'));
