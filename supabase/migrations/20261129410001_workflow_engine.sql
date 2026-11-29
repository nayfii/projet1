-- Mission 21 — workflow execution engine (docs/WORKFLOWS.md "Engine"): approvals (a person in the loop),
-- parallel branches, a credit budget per run, and the chain of workflows that started a run (so "start
-- another workflow" can never loop). Additive only: new columns with defaults, one new table, one new
-- function, one check widened.

-- ─── Runs: credits spent so far, and where a chained run comes from ─────────────────────────────────
-- `credits_used`: what the run's AI steps and searches have cost (the per-run budget reads it on resume).
-- `parent_run_id` / `chain`: the run that started this one and the workflows above it, oldest first.
-- Written by our server only (never taken from a run's input, which a webhook caller controls).
alter table public.workflow_runs add column credits_used numeric not null default 0 check (credits_used >= 0);
alter table public.workflow_runs add column parent_run_id uuid references public.workflow_runs (id) on delete set null;
alter table public.workflow_runs add column chain uuid[] not null default '{}' check (cardinality(chain) <= 10);

-- ─── Steps: "waiting" (a delay or an approval in progress) ───────────────────────────────────────────
alter table public.workflow_run_steps drop constraint workflow_run_steps_status_check;
alter table public.workflow_run_steps add constraint workflow_run_steps_status_check
  check (status in ('running', 'waiting', 'succeeded', 'failed', 'skipped', 'simulated'));

-- ─── Approvals: a run waits for a person's yes or no ─────────────────────────────────────────────────
-- Asked of the person whose rights the run uses (who turned the workflow on): only they may see what the
-- next action will send. `preview` is what will happen (the next action's inputs, with the spans Hide
-- detects); it holds what the run's steps already hold, for the same person.
create table public.workflow_approvals (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.workflow_runs (id) on delete cascade,
  workflow_id uuid not null references public.workflows (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  node_id text not null check (length(node_id) <= 60),
  iteration integer not null default 0,
  approver_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'refused', 'expired', 'cancelled')),
  message text not null default '' check (length(message) <= 2000),
  preview jsonb not null default '[]' check (pg_column_size(preview) <= 100000),
  expires_at timestamptz not null,
  decided_at timestamptz,
  decided_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (run_id, node_id, iteration)
);
create index workflow_approvals_pending on public.workflow_approvals (approver_id, created_at desc) where status = 'pending';
create index workflow_approvals_run on public.workflow_approvals (run_id);

alter table public.workflow_approvals enable row level security;
revoke all on public.workflow_approvals from anon, authenticated;
grant select on public.workflow_approvals to authenticated;
-- Only the person asked, while an active member of an active company. Nobody else in the company (the
-- Owner included) and not our team: a preview may hold what that person alone may read.
create policy workflow_approvals_read on public.workflow_approvals for select to authenticated using (
  approver_id = (select auth.uid()) and private.is_company_member(company_id)
);

-- The decision, with the person's own session: only the person asked, only once, only before it expires.
-- The run goes back to the queue (our server resumes it at once; the clock otherwise). Logged without
-- content: which run and step, and the decision. `changed` is false when it had already been answered.
create function public.decide_workflow_approval(p_approval uuid, p_approve boolean)
returns table (run_id uuid, status text, changed boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v public.workflow_approvals;
  v_status text;
begin
  select * into v from public.workflow_approvals a where a.id = p_approval and a.approver_id = (select auth.uid()) for update;
  if not found or not private.is_company_member(v.company_id) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v.status <> 'pending' then
    return query select v.run_id, v.status, false;
    return;
  end if;
  v_status := case when v.expires_at <= now() then 'expired' when p_approve then 'approved' else 'refused' end;
  update public.workflow_approvals a
    set status = v_status,
        decided_at = case when v_status = 'expired' then null else now() end,
        decided_by = case when v_status = 'expired' then null else (select auth.uid()) end
    where a.id = v.id;
  update public.workflow_runs r set status = 'queued', resume_at = null, lease_until = null
    where r.id = v.run_id and r.status = 'waiting';
  insert into public.audit_log (scope, company_id, actor_id, action, target_type, target_id, metadata)
    values ('company', v.company_id, case when v_status = 'expired' then null else (select auth.uid()) end,
            'workflow.approval_' || v_status, 'workflow', v.workflow_id::text,
            jsonb_build_object('run', v.run_id, 'node', v.node_id));
  return query select v.run_id, v_status, true;
end;
$$;
revoke all on function public.decide_workflow_approval(uuid, boolean) from public, anon;
grant execute on function public.decide_workflow_approval(uuid, boolean) to authenticated;
