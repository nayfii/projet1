-- Mission 06 (risk R8, docs/ARCHITECTURE.md §A6.2): one token refresh at a time per connection.
--
-- Providers that rotate refresh tokens (Microsoft, Notion, Canva: each refresh token works once) refuse
-- the second of two simultaneous refreshes; the loser used to mark a working connection "expired".
-- A short lease on the connection's token row now decides who refreshes: the holder refreshes and saves
-- the new tokens (which clears the lease); the others wait and reuse those tokens
-- (src/modules/integrations/server/access.ts). A lease left by an executor that died runs out by itself.
--
-- Additive only: one nullable column and two functions. Service role only, like the tokens themselves
-- (no signed-in person reads or writes integration_tokens).

alter table public.integration_tokens add column refresh_lease_until timestamptz;
comment on column public.integration_tokens.refresh_lease_until is
  'A token refresh in progress until then (one at a time per connection); null when none.';

-- True when the caller now holds the lease (no lease, or the previous one ran out). Two callers at the
-- same moment: the row lock serialises the updates and the second sees the first one's lease.
create function public.integration_claim_refresh(p_connection uuid, p_seconds integer default 30)
returns boolean
language plpgsql security invoker set search_path = '' as $$
begin
  update public.integration_tokens
     set refresh_lease_until = now() + make_interval(secs => least(greatest(coalesce(p_seconds, 30), 1), 120))
   where connection_id = p_connection
     and (refresh_lease_until is null or refresh_lease_until <= now());
  return found;
end;
$$;

-- The holder gives the lease back when its refresh failed (a saved refresh clears it with the tokens).
create function public.integration_release_refresh(p_connection uuid)
returns void
language sql security invoker set search_path = '' as $$
  update public.integration_tokens set refresh_lease_until = null where connection_id = p_connection;
$$;

revoke all on function public.integration_claim_refresh(uuid, integer), public.integration_release_refresh(uuid) from public, anon, authenticated;
grant execute on function public.integration_claim_refresh(uuid, integer), public.integration_release_refresh(uuid) to service_role;
