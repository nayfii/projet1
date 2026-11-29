-- Mission 28 (pass 2): the memory and client rights checks, same rules, as PL/pgSQL.
--
-- Before PostgreSQL 18, a SQL function that cannot be inlined (these are SECURITY DEFINER) is planned again at
-- every call. These checks run once per memory (and once per row in the memories' and documents' policies):
-- about 0.5 ms each, so a person's memories in a company with 1,000 clients took 1.1 s on every chat turn.
-- PL/pgSQL keeps each statement's plan for the session. The bodies below are the same queries, unchanged
-- (copied from the live definitions: 20261020000001_memory.sql, 20261114000002_team_project_memory.sql and
-- their later replacements); only the language changes. Signatures, volatility, SECURITY DEFINER and the empty
-- search_path are kept, so grants and policies that call them are untouched.

create or replace function private.user_has_client_access(p_client uuid, p_user uuid)
returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return exists (
    select 1
    from public.clients cl
    join public.company_members m on m.company_id = cl.company_id
    join public.companies c on c.id = cl.company_id
    where cl.id = p_client and m.user_id = p_user and m.status = 'active' and c.status = 'active'
      and (m.role = 'owner' or cl.visibility = 'open'
           or exists (select 1 from public.client_assignments a
                      where a.client_id = cl.id and a.user_id = m.user_id and (a.expires_at is null or a.expires_at > now())))
  );
end;
$$;

create or replace function private.user_has_project_access(p_project uuid, p_user uuid)
returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return exists (
    select 1
    from public.projects p
    join public.companies c on c.id = p.company_id and c.status = 'active'
    join public.company_members m on m.company_id = p.company_id and m.user_id = p_user and m.status = 'active'
    where p.id = p_project
      and (p.client_id is null or private.user_has_client_access(p.client_id, p_user))
  );
end;
$$;

create or replace function private.user_in_category(p_category uuid, p_user uuid)
returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return exists (
    select 1
    from public.permission_categories pc
    join public.company_members m on m.company_id = pc.company_id and m.user_id = p_user and m.status = 'active'
    where pc.id = p_category
      and (pc.system_key = 'everyone'
           or (pc.system_key = 'management' and m.role in ('owner', 'admin'))
           or exists (select 1 from public.permission_category_members cm where cm.category_id = pc.id and cm.user_id = p_user))
  );
end;
$$;

create or replace function private.user_space_right(p_space uuid, p_user uuid, p_write boolean)
returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return exists (
    select 1
    from public.memory_spaces s
    join public.companies c on c.id = s.company_id and c.status = 'active'
    join public.company_members m on m.company_id = s.company_id and m.user_id = p_user and m.status = 'active'
    where s.id = p_space
      and (
        m.role = 'owner'
        or (s.kind = 'team' and m.team_id is not null and m.team_id = s.team_id)
        or (
          (s.kind = 'company'
            or (s.kind = 'client' and private.user_has_client_access(s.client_id, p_user))
            or (s.kind = 'project' and private.user_has_project_access(s.project_id, p_user)))
          and exists (
            select 1 from public.memory_space_grants g
            where g.space_id = s.id
              and (case when p_write then g.can_write else g.can_read end)
              and private.user_in_category(g.category_id, p_user)
          )
        )
      )
  );
end;
$$;

create or replace function private.can_read_space(p_space uuid)
returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return private.user_space_right(p_space, (select auth.uid()), false);
end;
$$;

create or replace function private.can_write_space(p_space uuid)
returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return private.user_space_right(p_space, (select auth.uid()), true);
end;
$$;
