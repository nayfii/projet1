-- Mission 28 pass 4 (docs/PERFORMANCE_BASELINE.md §7.21): the signed-in person's context, read on every page, in one
-- request instead of three. Additive: one function, no table, policy or data change.
--
-- src/lib/auth/context.ts getAppContext read the person's profile, their memberships (my_memberships) and whether they
-- are in our team, as three requests. This function returns the same three answers, read the same way:
--   * SECURITY INVOKER: the profile and our team's row are read under their own policies (a person reads their own
--     profile and their own row of platform_admins), exactly as the two requests did; my_memberships keeps its own
--     definer rule (the person's own memberships only, suspended companies and deactivated memberships included so
--     the app can say why);
--   * "the person" is always the session's user (auth.uid()), never an argument;
--   * two-step sign-in: the database's pre-request check refuses the call ('mfa_required') for a person who set it up
--     and has not passed it in this session, as it refused each of the three requests; the app then asks for the code;
--   * being in our team gives nothing here: the app gives our team's powers only past two-step sign-in, and the
--     database checks that again on every request (private.is_platform_admin).

create function public.my_session_context()
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'profile', (
      select jsonb_build_object('full_name', p.full_name, 'avatar_url', p.avatar_url, 'locale', p.locale,
        'active_company_id', p.active_company_id, 'password_set_at', p.password_set_at)
      from public.profiles p where p.id = (select auth.uid())),
    -- In the order my_memberships gives them (oldest membership first: the app's fallback company).
    'memberships', coalesce((
      select jsonb_agg(to_jsonb(m) - 'n' order by m.n)
      from public.my_memberships() with ordinality as m(company_id, company_name, company_status, role, admin_scopes, member_status,
        onboarding_completed_at, deletion_due_at, n)), '[]'::jsonb),
    'platform', exists (select 1 from public.platform_admins a where a.user_id = (select auth.uid())));
$$;

revoke all on function public.my_session_context() from public, anon;
grant execute on function public.my_session_context() to authenticated;
