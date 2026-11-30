-- Mission 23 (docs/ARCHITECTURE.md §A3 "Agent engine"): an app (agent or team tool) is its instructions, form,
-- models, memory scope and output format as before, plus the connected apps it may use (from the one tool
-- registry), a credit budget per run and an AUTONOMY LEVEL:
--   observe < recommend < draft < execute_with_approval < execute
-- Additive only: columns with defaults, one widened check, functions and triggers; nothing dropped or rewritten.
--
-- Who sets the level:
--   * every app has a default (`agents.autonomy`; built-ins from the code, team tools by rule: draft, or
--     execute_with_approval when the tool may write somewhere);
--   * every app has a ceiling nobody can pass at launch (`private.agent_autonomy_cap`): anything legal,
--     accounting or finance, and anything that can send e-mails or invitations, stops at execute_with_approval;
--   * the company sets the maximum per role (`company_agent_settings.autonomy`, "agents" scope, never above the
--     ceiling);
--   * the person may lower it for a run (`conversations.agent_autonomy`), never raise it (checked here, on every
--     write of that column, and again by our server on every turn).

-- ─── 1. Levels ────────────────────────────────────────────────────────────────
create function private.agent_autonomy_rank(p_level text) returns int
language sql immutable set search_path = '' as $$
  select case p_level
    when 'observe' then 1 when 'recommend' then 2 when 'draft' then 3
    when 'execute_with_approval' then 4 when 'execute' then 5 end;
$$;

-- ─── 2. What an app may use, and its default level ───────────────────────────
-- Connected apps by what they hold (the registry's data kinds): an app names the kinds, never a provider.
alter table public.agents drop constraint agents_tools_check;
alter table public.agents add constraint agents_tools_check check (
  tools <@ array['attachments', 'apps.email', 'apps.calendar', 'apps.files', 'apps.messages', 'apps.pages', 'apps.designs']::text[]
);

alter table public.agents add column autonomy text not null default 'draft'
  check (private.agent_autonomy_rank(autonomy) is not null);
comment on column public.agents.autonomy is
  'Mission 23: the app''s default autonomy level (built-ins: written from the code; team tools: draft, or execute_with_approval when it may write in a connected app). Never above private.agent_autonomy_cap.';

-- The ceiling at launch (CLAUDE.md §4.7, §12): legal, accounting and finance apps, and apps that may send e-mails
-- or invitations to people (mail and calendar writes reach people outside), never run above execute_with_approval.
create function private.agent_autonomy_cap(p_department text, p_tools text[]) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_department in ('legal', 'accounting', 'finance') or coalesce(p_tools, '{}') && array['apps.email', 'apps.calendar']::text[]
      then 'execute_with_approval'
    else 'execute' end;
$$;

-- A team tool's default level follows its tools: it may write somewhere (every connected kind but files can) →
-- each write a card the person confirms; otherwise drafts only. Built-ins keep what the code wrote.
create function private.agents_autonomy_default() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.company_id is not null then
    new.autonomy := case when exists (select 1 from unnest(new.tools) t where t like 'apps.%' and t <> 'apps.files')
      then 'execute_with_approval' else 'draft' end;
  end if;
  if private.agent_autonomy_rank(new.autonomy) > private.agent_autonomy_rank(private.agent_autonomy_cap(new.department, new.tools)) then
    new.autonomy := private.agent_autonomy_cap(new.department, new.tools);
  end if;
  return new;
end;
$$;
create trigger agents_autonomy_default before insert or update of tools, department, autonomy on public.agents
  for each row execute function private.agents_autonomy_default();
-- Existing team tools: their tools have not changed (attachments at most), so draft, the column's default.

-- ─── 3. The company's maximum per role ───────────────────────────────────────
alter table public.company_agent_settings add column autonomy jsonb not null default '{}'
  check (jsonb_typeof(autonomy) = 'object' and pg_column_size(autonomy) <= 400);
comment on column public.company_agent_settings.autonomy is
  'Mission 23: the highest autonomy level per role ({"member": "draft", ...}); a role left out keeps the app''s default. Never above the app''s ceiling.';

-- The highest level the CALLER may run this app at in this company: the company's choice for their role, else the
-- app's default, never above the ceiling. Null when they are not a member.
create function private.agent_autonomy_max(p_agent uuid, p_company uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when private.agent_autonomy_rank(coalesce(s.autonomy ->> (private.member_role(p_company))::text, a.autonomy))
       > private.agent_autonomy_rank(private.agent_autonomy_cap(a.department, a.tools))
      then private.agent_autonomy_cap(a.department, a.tools)
    else coalesce(s.autonomy ->> (private.member_role(p_company))::text, a.autonomy) end
  from public.agents a
  left join public.company_agent_settings s on s.agent_id = a.id and s.company_id = p_company
  where a.id = p_agent and private.is_company_member(p_company) and (a.company_id is null or a.company_id = p_company);
$$;

-- An Admin with the "agents" scope sets the maximum per role, for a built-in app or a team tool shared beyond its
-- creator (a private tool stays private). Each level must be known and within the app's ceiling. Logged (levels
-- only).
create function public.admin_set_agent_autonomy(p_company uuid, p_agent uuid, p_levels jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_agent public.agents;
  v_cap text;
  v_levels jsonb := '{}';
  e record;
begin
  if not private.has_admin_scope(p_company, 'agents') then perform private.fail('forbidden'); end if;
  select * into v_agent from public.agents a
   where a.id = p_agent and (a.company_id is null or (a.company_id = p_company and a.visibility <> 'private'));
  if v_agent.id is null then perform private.fail('not_found'); end if;
  if p_levels is null or jsonb_typeof(p_levels) <> 'object' then perform private.fail('validation'); end if;
  v_cap := private.agent_autonomy_cap(v_agent.department, v_agent.tools);
  for e in select key, value from jsonb_each(p_levels) loop
    if e.key not in ('owner', 'admin', 'manager', 'member') or jsonb_typeof(e.value) <> 'string'
       or private.agent_autonomy_rank(e.value #>> '{}') is null then
      perform private.fail('validation');
    end if;
    if private.agent_autonomy_rank(e.value #>> '{}') > private.agent_autonomy_rank(v_cap) then perform private.fail('autonomy_above_cap'); end if;
    v_levels := v_levels || jsonb_build_object(e.key, e.value #>> '{}');
  end loop;
  insert into public.company_agent_settings as cas (company_id, agent_id, autonomy, updated_by)
  values (p_company, p_agent, v_levels, (select auth.uid()))
  on conflict (company_id, agent_id) do update set autonomy = excluded.autonomy, updated_by = excluded.updated_by, updated_at = now();
  perform private.log_event('company', p_company, 'agent.autonomy_updated', 'agent', p_agent::text, jsonb_build_object('levels', v_levels));
end;
$$;
revoke all on function public.admin_set_agent_autonomy(uuid, uuid, jsonb) from public, anon;
grant execute on function public.admin_set_agent_autonomy(uuid, uuid, jsonb) to authenticated;

-- ─── 4. The person's level for a run: lower only ─────────────────────────────
alter table public.conversations add column agent_autonomy text
  check (agent_autonomy is null or private.agent_autonomy_rank(agent_autonomy) is not null);
comment on column public.conversations.agent_autonomy is
  'Mission 23: the autonomy level the person chose for this app''s conversation (null: the highest they may use). Never above private.agent_autonomy_max for them; our server takes the lower of the two on every turn.';
grant select (agent_autonomy), insert (agent_autonomy), update (agent_autonomy) on public.conversations to authenticated;

create function private.conversation_autonomy_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_max text;
begin
  if new.agent_autonomy is null then return new; end if;
  -- Our server (service role: forks, transfers) copies what was already allowed.
  if (select auth.uid()) is null then return new; end if;
  if new.agent_id is null then perform private.fail('validation'); end if;
  v_max := private.agent_autonomy_max(new.agent_id, new.company_id);
  if v_max is null or private.agent_autonomy_rank(new.agent_autonomy) > private.agent_autonomy_rank(v_max) then
    perform private.fail('autonomy_too_high');
  end if;
  return new;
end;
$$;
create trigger conversations_autonomy_guard before insert or update of agent_autonomy on public.conversations
  for each row execute function private.conversation_autonomy_guard();

-- ─── 5. Our team's default budget per run of an app that uses connected apps ──
-- A run that may call tools in a loop always has a budget: the company's for the app, else this one (credits;
-- a founder decision to confirm, docs/DEPENDENCIES_AND_BLOCKERS.md). The run stops before going past it.
alter table public.platform_settings
  add column agent_run_credits numeric(10, 2) not null default 300 check (agent_run_credits > 0);

create function public.platform_set_agent_run_rate(p_credits numeric) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_platform_admin() then perform private.fail('forbidden'); end if;
  if p_credits is null or p_credits <= 0 or p_credits > 100000 then perform private.fail('validation'); end if;
  update public.platform_settings set agent_run_credits = p_credits, updated_by = (select auth.uid()), updated_at = now() where id;
  perform private.log_event('platform', null, 'settings.agent_run_rate', 'platform_settings', 'agent_run',
    jsonb_build_object('credits', p_credits));
end;
$$;
revoke execute on function public.platform_set_agent_run_rate(numeric) from public, anon;
grant execute on function public.platform_set_agent_run_rate(numeric) to authenticated;
