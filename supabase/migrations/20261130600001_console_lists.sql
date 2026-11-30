-- Mission 28 pass 2 (docs/PERFORMANCE_BASELINE.md §7.18): our console's companies list is read page by page with
-- its search on the server, instead of every company sent to the browser. Additive: no table changes, no data.
--
-- 1. platform_companies_page: one page of platform_list_companies() (the one source of the list, called as is),
--    filtered by name or Owner e-mail, newest first, with the number of matching companies. Security invoker:
--    platform_list_companies() checks that the caller is our team.
-- 2. platform_company_credits_of: this month's credits of the companies given (the page shown), the query of
--    platform_company_credits() moved here unchanged; platform_company_credits() now calls it for every company.
--    Reading the credits of 4,000 companies took ~680 ms locally (one quota check per company); a page needs 50.
-- Metadata only (names, plans, counts, credits): no conversation, document or memory content, as before.

create function public.platform_companies_page(p_query text default null, p_limit integer default 50, p_offset integer default 0)
returns table (
  id uuid,
  name text,
  status public.company_status,
  plan_id uuid,
  plan_name text,
  seat_limit integer,
  active_seats bigint,
  pending_invitations bigint,
  owner_email text,
  created_at timestamptz,
  deletion_due_at timestamptz,
  total bigint
)
language sql
stable
set search_path = ''
as $$
  with needle as (
    select nullif(btrim(coalesce(p_query, '')), '') as q
  ), pattern as (
    -- The person's text, matched literally (LIKE's wildcards and escape character escaped).
    select '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%' as p, q from needle
  )
  select l.id, l.name, l.status, l.plan_id, l.plan_name, l.seat_limit, l.active_seats, l.pending_invitations,
         l.owner_email, l.created_at, l.deletion_due_at, count(*) over () as total
  from public.platform_list_companies() l, pattern
  where pattern.q is null or l.name ilike pattern.p or l.owner_email ilike pattern.p
  order by l.created_at desc, l.id
  limit least(greatest(coalesce(p_limit, 50), 1), 1000)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

revoke all on function public.platform_companies_page(text, integer, integer) from public, anon;
grant execute on function public.platform_companies_page(text, integer, integer) to authenticated;

create function public.platform_company_credits_of(p_companies uuid[])
returns table (company_id uuid, credit_limit numeric, credits_used numeric, granted numeric, requests bigint, estimated_cost_usd numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_platform_admin() then perform private.fail('forbidden'); end if;
  return query
  select c.id, q.company_limit, q.company_used,
    coalesce((select sum(g.credits) from public.credit_grants g
              where g.company_id = c.id and g.period_start = private.period_start() and g.pool = 'standard'), 0),
    (select count(*) from public.usage_events u where u.company_id = c.id and u.created_at >= private.period_start()),
    coalesce((select sum(u.estimated_cost_usd) from public.usage_events u where u.company_id = c.id and u.created_at >= private.period_start()), 0)
  from public.companies c
  cross join lateral private.quota_status(c.id, null) q
  where p_companies is null or c.id = any(p_companies);
end;
$$;

revoke all on function public.platform_company_credits_of(uuid[]) from public, anon;
grant execute on function public.platform_company_credits_of(uuid[]) to authenticated;

create or replace function public.platform_company_credits()
returns table (company_id uuid, credit_limit numeric, credits_used numeric, granted numeric, requests bigint, estimated_cost_usd numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return query select * from public.platform_company_credits_of(null);
end;
$$;
