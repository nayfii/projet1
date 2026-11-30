-- Mission 28 pass 4 (docs/PERFORMANCE_BASELINE.md §7.21): the chat screen's own data in one request instead of 9–12.
-- Additive: functions only, no table, policy or data change.
--
-- As in 20261130700001_page_reads.sql, each read a module makes becomes one SQL function of that module, returning
-- the rows the database API returned (same columns, same nested objects); the module's own loader calls it and maps
-- it with the module's mapper, so every caller (the chat turn, the clients pages, the administration…) reads through
-- the same function, and the chat screen's function calls the same functions inside the database. One source per
-- read, nothing copied.
--
-- Rights. Every function here is SECURITY INVOKER: row-level security decides every row, as for the requests they
-- replace. The two definer functions they call (my_quota_status, my_memory_spaces) keep their own checks. Nothing
-- here returns more than the requests it replaces; our team gets nothing of a company's content.

-- ─── Providers ───────────────────────────────────────────────────────────────────────────────────────────────

-- The company's own model rules (providers/server/models.ts getCompanyModels): the models it allows and its settings
-- (null without a settings row). Members of the company only (the two tables' policies).
create function public.company_model_rules(p_company uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'allowed_ids', coalesce((select jsonb_agg(a.model_id) from public.company_allowed_models a where a.company_id = p_company), '[]'::jsonb),
    'settings', (
      select jsonb_build_object('auto_enabled', s.auto_enabled, 'default_model_id', s.default_model_id, 'model_fallback_enabled', s.model_fallback_enabled)
      from public.company_ai_settings s where s.company_id = p_company));
$$;

-- ─── Clients ─────────────────────────────────────────────────────────────────────────────────────────────────

-- The company's clients this person may see, by name, with who is assigned to each and their profile
-- (clients/server/queries.ts listClients). `p_archived`: archived clients too. At most 1,000, as the API returned.
create function public.clients_list(p_company uuid, p_archived boolean default false)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'name', c.name, 'visibility', c.visibility, 'sector', c.sector, 'description', c.description,
    'created_at', c.created_at, 'archived_at', c.archived_at,
    'assignments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', a.user_id,
        'profile', (select jsonb_build_object('full_name', p.full_name, 'email', p.email, 'avatar_url', p.avatar_url) from public.profiles p where p.id = a.user_id)))
      from public.client_assignments a where a.client_id = c.id and a.company_id = c.company_id), '[]'::jsonb)
  ) order by c.name), '[]'::jsonb)
  from (
    select * from public.clients
    where company_id = p_company and (coalesce(p_archived, false) or archived_at is null)
    order by name
    limit 1000
  ) c;
$$;

-- ─── Memory ──────────────────────────────────────────────────────────────────────────────────────────────────

-- The names of the clients, teams and projects given (memory/server/retrieval.ts ownerNamesOf: what a memory is
-- called after), those this person may see.
create function public.memory_owner_names(p_clients uuid[], p_teams uuid[], p_projects uuid[])
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name)), '[]'::jsonb)
  from (
    select c.id, c.name from public.clients c where c.id = any(p_clients)
    union all
    select t.id, t.name from public.teams t where t.id = any(p_teams)
    union all
    select p.id, p.name from public.projects p where p.id = any(p_projects)
  ) x;
$$;

-- ─── Hide ────────────────────────────────────────────────────────────────────────────────────────────────────

-- The company's Hide settings (hide/server/masker.ts getHideSettings), null without a row.
create function public.hide_settings(p_company uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object('default_modes', h.default_modes, 'auto_categories', h.auto_categories)
  from public.company_hide_settings h where h.company_id = p_company;
$$;

-- ─── Conversations: the chat screen ──────────────────────────────────────────────────────────────────────────

-- What the chat screen needs besides the conversation itself (conversations/server/page-data.ts getChatPageData):
-- the company's model rules, its clients, the person's credits (null when their own check refuses, as the page read
-- them before: a failed read showed no credits), the memories they may read with the names of their teams' and
-- projects', the Hide settings, their team, and the company's dictation and image switches.
create function public.chat_page_data(p_company uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_quota jsonb;
  v_spaces jsonb;
begin
  begin
    select to_jsonb(q) into v_quota from public.my_quota_status(p_company) q limit 1;
  exception when others then
    v_quota := null;
  end;
  select coalesce(jsonb_agg(to_jsonb(s) order by s.space_id), '[]'::jsonb) into v_spaces from public.my_memory_spaces(p_company) s;
  return jsonb_build_object(
    'models', public.company_model_rules(p_company),
    'clients', public.clients_list(p_company, false),
    'quota', v_quota,
    'spaces', v_spaces,
    -- The names of the team and project memories (the screen names a client's memory after its client).
    'owner_names', public.memory_owner_names(
      array(select distinct (e ->> 'client_id')::uuid from jsonb_array_elements(v_spaces) e where e ->> 'kind' in ('team', 'project') and e ->> 'client_id' is not null),
      array(select distinct (e ->> 'team_id')::uuid from jsonb_array_elements(v_spaces) e where e ->> 'kind' in ('team', 'project') and e ->> 'team_id' is not null),
      array(select distinct (e ->> 'project_id')::uuid from jsonb_array_elements(v_spaces) e where e ->> 'kind' in ('team', 'project') and e ->> 'project_id' is not null)),
    'hide', public.hide_settings(p_company),
    'team_id', (select m.team_id from public.company_members m where m.company_id = p_company and m.user_id = (select auth.uid())),
    'features', (
      select jsonb_build_object('dictation_enabled', s.dictation_enabled, 'image_generation_enabled', s.image_generation_enabled)
      from public.company_ai_settings s where s.company_id = p_company));
end;
$$;

-- ─── Grants: signed-in people only ───────────────────────────────────────────────────────────────────────────

revoke all on function public.company_model_rules(uuid) from public, anon;
revoke all on function public.clients_list(uuid, boolean) from public, anon;
revoke all on function public.memory_owner_names(uuid[], uuid[], uuid[]) from public, anon;
revoke all on function public.hide_settings(uuid) from public, anon;
revoke all on function public.chat_page_data(uuid) from public, anon;

grant execute on function public.company_model_rules(uuid) to authenticated;
grant execute on function public.clients_list(uuid, boolean) to authenticated;
grant execute on function public.memory_owner_names(uuid[], uuid[], uuid[]) to authenticated;
grant execute on function public.hide_settings(uuid) to authenticated;
grant execute on function public.chat_page_data(uuid) to authenticated;
