-- Missions 18 and 20 (docs/INTEGRATIONS.md): connected apps in the chat, and the Plugins catalogue's approvals.
-- Additive only: two new tables and two functions; nothing existing is changed or dropped.
--
-- 1. chat_plugin_actions — a WRITE the AI proposed in a conversation (send an e-mail, post a message,
--    create a page). Nothing runs when the AI proposes it: the person who asked sees a card with exactly
--    what will be sent and confirms or cancels it (the workflow approvals' pattern). Readable by that
--    person only (not the Owner, not the other participants, not our team), while they may still open the
--    conversation. Written by our server only (service role, `integrations/server/store.ts`).
-- 2. integration_requests — a member asks the Owner to allow a plugin the company switched off. The
--    Owner, or an Admin with the "models" scope, allows it (the plugin is switched on for the company) or
--    declines. Ids and provider names only: no content.

-- ─── 1. Writes proposed in the chat, waiting for the person's confirmation ───────────────────────
create table public.chat_plugin_actions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  -- The answer that proposed it (the card is shown under it).
  message_id uuid not null references public.messages (id) on delete cascade,
  requester_id uuid not null references public.profiles (id) on delete cascade,
  connection_id uuid not null references public.integration_connections (id) on delete cascade,
  provider text not null check (provider ~ '^[a-z][a-z0-9_]{1,30}$'),
  capability text not null check (capability ~ '^[a-z][a-z0-9_]{1,30}\.[a-z][a-z0-9_]{1,40}$'),
  -- Exactly what will be sent (validated against the capability's schema before it is stored), and where
  -- Hide finds sensitive values in it (the card blurs them until clicked).
  input jsonb not null check (pg_column_size(input) <= 100000),
  spans jsonb not null default '{}' check (pg_column_size(spans) <= 20000),
  status text not null default 'pending' check (status in ('pending', 'running', 'done', 'failed', 'cancelled', 'expired')),
  -- The provider's receipt (an id, a link) once done; an error code if it failed. Never content.
  result jsonb check (result is null or pg_column_size(result) <= 4000),
  error text check (length(error) <= 60),
  expires_at timestamptz not null default now() + interval '24 hours',
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index chat_plugin_actions_message on public.chat_plugin_actions (conversation_id, message_id);
create index chat_plugin_actions_pending on public.chat_plugin_actions (requester_id, created_at desc) where status = 'pending';

alter table public.chat_plugin_actions enable row level security;
revoke all on public.chat_plugin_actions from anon, authenticated;
grant select on public.chat_plugin_actions to authenticated;
create policy chat_plugin_actions_read on public.chat_plugin_actions for select to authenticated using (
  requester_id = (select auth.uid())
  and private.is_company_member(company_id)
  and private.can_access_conversation(conversation_id)
);

-- ─── 2. Requests to allow a plugin ──────────────────────────────────────────────────────────────
create table public.integration_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  provider text not null check (provider ~ '^[a-z][a-z0-9_]{1,30}$'),
  requested_by uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  decided_by uuid references public.profiles (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index integration_requests_one_pending on public.integration_requests (company_id, provider, requested_by) where status = 'pending';
create index integration_requests_company on public.integration_requests (company_id, status, created_at desc);

alter table public.integration_requests enable row level security;
revoke all on public.integration_requests from anon, authenticated;
grant select on public.integration_requests to authenticated;
-- The person who asked, and the people who decide (Owner, "models" Admins). Not our team.
create policy integration_requests_read on public.integration_requests for select to authenticated using (
  private.is_company_member(company_id)
  and (requested_by = (select auth.uid()) or private.has_admin_scope(company_id, 'models'))
);

-- A member asks for a plugin their company switched off (once at a time). Logged without content.
create function public.request_integration(p_company uuid, p_provider text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if not private.is_company_member(p_company) then perform private.fail('forbidden'); end if;
  if p_provider is null or p_provider !~ '^[a-z][a-z0-9_]{1,30}$' then perform private.fail('validation'); end if;
  if not exists (
    select 1 from public.company_integration_settings s where s.company_id = p_company and p_provider = any (s.disabled_providers)
  ) then
    perform private.fail('not_disabled');
  end if;
  select r.id into v_id from public.integration_requests r
   where r.company_id = p_company and r.provider = p_provider and r.requested_by = (select auth.uid()) and r.status = 'pending';
  if v_id is not null then return v_id; end if;
  insert into public.integration_requests (company_id, provider, requested_by) values (p_company, p_provider, (select auth.uid()))
  returning id into v_id;
  insert into public.audit_log (scope, company_id, actor_id, action, target_type, target_id, metadata)
    values ('company', p_company, (select auth.uid()), 'integration.requested', 'integration', null, jsonb_build_object('provider', p_provider));
  return v_id;
end;
$$;
revoke all on function public.request_integration(uuid, text) from public, anon;
grant execute on function public.request_integration(uuid, text) to authenticated;

-- The Owner or a "models" Admin answers. Allowing switches the plugin on for the whole company and answers
-- every pending request for it; declining answers this one. `changed` is false when it was already answered.
create function public.decide_integration_request(p_request uuid, p_approve boolean)
returns table (provider text, status text, changed boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v public.integration_requests;
begin
  select * into v from public.integration_requests r where r.id = p_request for update;
  if not found or not private.has_admin_scope(v.company_id, 'models') then perform private.fail('not_found'); end if;
  if v.status <> 'pending' then
    return query select v.provider, v.status, false;
    return;
  end if;
  if p_approve then
    update public.company_integration_settings s
       set disabled_providers = array_remove(s.disabled_providers, v.provider), updated_by = (select auth.uid()), updated_at = now()
     where s.company_id = v.company_id;
    update public.integration_requests r
       set status = 'approved', decided_by = (select auth.uid()), decided_at = now()
     where r.company_id = v.company_id and r.provider = v.provider and r.status = 'pending';
  else
    update public.integration_requests r set status = 'declined', decided_by = (select auth.uid()), decided_at = now() where r.id = v.id;
  end if;
  insert into public.audit_log (scope, company_id, actor_id, action, target_type, target_id, metadata)
    values ('company', v.company_id, (select auth.uid()), case when p_approve then 'integration.request_approved' else 'integration.request_declined' end,
            'integration', null, jsonb_build_object('provider', v.provider));
  return query select v.provider, case when p_approve then 'approved' else 'declined' end, true;
end;
$$;
revoke all on function public.decide_integration_request(uuid, boolean) from public, anon;
grant execute on function public.decide_integration_request(uuid, boolean) to authenticated;
