-- Deep research in the chat (CHAT_PARITY 17.4, 2026-11-30): a plan the person edits, several web searches side by
-- side through the providers' own search tools, then a cited report in the workspace. Every model call is charged
-- as usual (tokens, plus each web search at our team's rate); one research may use at most `research_credits`
-- credits in all (its budget, set by our team in the console: Modèles). Additive only.

-- DEFAULT TO CONFIRM BY THE FOUNDER (docs/DEPENDENCIES_AND_BLOCKERS.md): room for six searches and a report with a
-- balanced or advanced model at the rates of 2026-11-30 (estimates ≈ 190 and ≈ 250 credits with a short history).
alter table public.platform_settings
  add column research_credits numeric(10, 2) not null default 300 check (research_credits > 0);

create function public.platform_set_research_rate(p_credits numeric) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_platform_admin() then perform private.fail('forbidden'); end if;
  if p_credits is null or p_credits <= 0 or p_credits > 100000 then perform private.fail('validation'); end if;
  update public.platform_settings set research_credits = p_credits, updated_by = (select auth.uid()), updated_at = now() where id;
  perform private.log_event('platform', null, 'settings.research_rate', 'platform_settings', 'research',
    jsonb_build_object('credits', p_credits));
end;
$$;

revoke execute on function public.platform_set_research_rate(numeric) from public, anon;
grant execute on function public.platform_set_research_rate(numeric) to authenticated;

-- The research's calls are counted under their own feature (usage pages: "Recherche approfondie").
alter table public.usage_events drop constraint usage_events_feature_check;
alter table public.usage_events add constraint usage_events_feature_check
  check (feature in ('chat', 'memory', 'confronter', 'agent', 'embedding', 'handover', 'router', 'render', 'avatar', 'client_summary', 'dictation', 'title', 'image', 'workflow', 'summary', 'meeting', 'research'));
