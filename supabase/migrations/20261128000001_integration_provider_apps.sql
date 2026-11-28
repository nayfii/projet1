-- Plugins (CLAUDE.md §12, V1.1): the OAuth app our team registers with each provider (Google Workspace,
-- Microsoft 365, Slack, Notion, Canva), now entered in our console (Workspace → Plugins) instead of the
-- hosting's environment variables, which stay a fallback. A provider set up here takes precedence.
--
-- - One row per provider: the app's client id (public by nature: it appears in the consent address)
--   and its client secret, SEALED by our server (AES-256-GCM, key derived from INTEGRATIONS_ENCRYPTION_KEY,
--   which lives outside the database) before it reaches this table. The secret never goes back to a
--   browser; the console shows only the date it was saved.
-- - No signed-in person reads or writes this table, our team included: only our server (service role),
--   after checking that the caller is a platform admin (src/modules/integrations/server/provider-apps.ts).
--   The OAuth routes read it on our server to talk to the provider; nothing of it is sent to customers.
-- - Changes are written to our platform activity log (provider and what changed, never a value).

create table public.integration_provider_apps (
  provider text primary key check (provider ~ '^[a-z][a-z0-9_]{1,30}$'),
  client_id text not null check (length(client_id) between 1 and 300),
  -- Sealed by our server ("v1.<iv>.<tag>.<body>"), never the secret itself.
  client_secret text not null check (client_secret like 'v1.%' and length(client_secret) <= 4000),
  secret_updated_at timestamptz not null default now(),
  -- The last "Vérifier" from our console: an outcome code only, never the provider's answer.
  checked_at timestamptz,
  check_result text check (check_result in ('ok', 'client_refused', 'redirect_refused', 'unreachable', 'unexpected')),
  updated_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.integration_provider_apps is
  'OAuth apps registered by our team per provider (Plugins). Service role only; client_secret sealed by the server.';
create trigger integration_provider_apps_updated_at before update on public.integration_provider_apps
  for each row execute function private.touch_updated_at();
alter table public.integration_provider_apps enable row level security;
-- No policy on purpose: signed-in people (customers and our team alike) get nothing, whatever they ask.
revoke all on public.integration_provider_apps from anon, authenticated;
