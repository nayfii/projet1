-- Mission 28 pass 3 (docs/PERFORMANCE_BASELINE.md §7.20): the home page and a conversation page read their data in
-- fewer requests. Additive: functions only, no table, policy or data change.
--
-- Each list that a module reads becomes one SQL function of that module, returning the rows as the database API
-- returned them (same columns, same nested objects): the module's own loader calls it and maps it as before, and
-- the home page's section functions call the same functions inside the database. One source per read, nothing
-- copied; a home section is one request instead of five to twelve.
--
-- Rights. Every function is SECURITY INVOKER (row-level security decides, as for the requests they replace), except
-- three that are SECURITY DEFINER because a policy's cost grows with the rows it walks, each of which checks the
-- caller's rights inside with the same rule as the policy it stands for:
--   * private.conversation_page_messages and public.recent_artifact_messages: the messages policy
--     (messages_select + messages_mfa) depends only on the conversation and the message's seq — who may open the
--     conversation, from which message (a group participant's starting point). It is checked once per
--     conversation (private.mfa_satisfied, private.can_access_conversation, private.visible_from_seq) instead of
--     once per message (≈ 85 µs a row: 106 ms for the newest 100 of 600 messages), as
--     public.conversation_older_messages already does;
--   * public.company_plan: the plans policy finds a member's plan by walking every company on that plan (≈ 25 ms with
--     4,000 companies on one plan); the company is checked once instead (an active member of it, the rule of both
--     the companies and the plans policies for members).
-- Nothing here returns more than the requests they replace; our team gets nothing of a company's content.

-- ─── Meetings ────────────────────────────────────────────────────────────────────────────────────────────────

-- The meetings this person may read in the company, newest first (meetings/server/queries.ts listMeetings).
create function public.meetings_list(p_company uuid, p_limit integer default 200)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id, 'title', m.title, 'source', m.source, 'status', m.status, 'error_code', m.error_code,
    'started_at', m.started_at, 'duration_ms', m.duration_ms, 'created_by', m.created_by,
    'meeting_type', m.meeting_type, 'reported_at', m.reported_at,
    'client', (select jsonb_build_object('name', c.name) from public.clients c where c.id = m.client_id),
    'project', (select jsonb_build_object('name', p.name) from public.projects p where p.id = m.project_id),
    'shares', coalesce((select jsonb_agg(jsonb_build_object('user_id', s.user_id)) from public.meeting_shares s where s.meeting_id = m.id), '[]'::jsonb)
  ) order by m.started_at desc), '[]'::jsonb)
  from (
    select * from public.meetings
    where company_id = p_company
    order by started_at desc
    limit least(greatest(coalesce(p_limit, 200), 1), 200)
  ) m;
$$;

-- This person's open meeting actions in the company, newest first (meetings/server/queries.ts myMeetingActions).
create function public.meeting_actions_of_mine(p_company uuid, p_limit integer default 50)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id, 'action', a.action, 'due', a.due,
    'meeting', jsonb_build_object('id', a.meeting_id, 'title', a.meeting_title, 'started_at', a.meeting_started_at, 'company_id', a.meeting_company)
  ) order by a.created_at desc), '[]'::jsonb)
  from (
    select a.id, a.action, a.due, a.created_at, m.id as meeting_id, m.title as meeting_title, m.started_at as meeting_started_at, m.company_id as meeting_company
    from public.meeting_actions a
    join public.meetings m on m.id = a.meeting_id
    where a.owner_id = (select auth.uid()) and a.done_at is null and m.company_id = p_company
    order by a.created_at desc
    limit least(greatest(coalesce(p_limit, 50), 1), 200)
  ) a;
$$;

-- ─── Memory ──────────────────────────────────────────────────────────────────────────────────────────────────

-- Current tasks and deadlines written by this person or naming `p_word` (memory/server/queries.ts memoryTodosFor,
-- which keeps the name to letters before it comes here).
create function public.memory_todos_for(p_company uuid, p_word text default null, p_limit integer default 40)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with needle as (
    select case when length(coalesce(p_word, '')) >= 2
      then '%' || replace(replace(replace(p_word, '\', '\\'), '%', '\%'), '_', '\_') || '%' end as pattern
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', e.id, 'kind', e.kind, 'title', e.title, 'attributes', e.attributes, 'author_id', e.author_id,
    'created_at', e.created_at, 'space_id', e.space_id,
    'space', (
      select jsonb_build_object(
        'kind', sp.kind,
        'client', (select jsonb_build_object('name', c.name, 'archived_at', c.archived_at) from public.clients c where c.id = sp.client_id),
        'team', (select jsonb_build_object('name', t.name) from public.teams t where t.id = sp.team_id),
        'project', (select jsonb_build_object('name', p.name, 'archived_at', p.archived_at) from public.projects p where p.id = sp.project_id))
      from public.memory_spaces sp where sp.id = e.space_id and sp.company_id = e.company_id)
  ) order by e.created_at desc), '[]'::jsonb)
  from (
    select e.* from public.memory_entries e, needle
    where e.company_id = p_company and e.kind in ('task', 'deadline') and e.status = 'active'
      and (e.author_id = (select auth.uid()) or (needle.pattern is not null and e.attributes ->> 'owner' ilike needle.pattern))
    order by e.created_at desc
    limit least(greatest(coalesce(p_limit, 40), 1), 200)
  ) e;
$$;

-- Documents this person added whose reading failed in the last 30 days (memory/server/queries.ts myFailedDocuments).
create function public.my_failed_documents(p_company uuid, p_limit integer default 5)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'filename', d.filename, 'space_id', d.space_id, 'error_code', d.error_code, 'updated_at', d.updated_at) order by d.updated_at desc), '[]'::jsonb)
  from (
    select * from public.documents
    where company_id = p_company and uploaded_by = (select auth.uid()) and status = 'failed' and updated_at >= now() - interval '30 days'
    order by updated_at desc
    limit least(greatest(coalesce(p_limit, 5), 1), 50)
  ) d;
$$;

-- The documents this person added lately that are ready (memory/server/queries.ts myRecentDocuments).
create function public.my_recent_documents(p_company uuid, p_limit integer default 4)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'filename', d.filename, 'space_id', d.space_id, 'created_at', d.created_at) order by d.created_at desc), '[]'::jsonb)
  from (
    select * from public.documents
    where company_id = p_company and uploaded_by = (select auth.uid()) and status = 'ready'
    order by created_at desc
    limit least(greatest(coalesce(p_limit, 4), 1), 50)
  ) d;
$$;

-- What the Conscience page asks this person to decide, counted (memory/server/queries.ts memoryDecisionsWaiting).
create function public.memory_decisions_waiting(p_company uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'proposals', (select count(*) from public.memory_suggestions where company_id = p_company and status = 'pending'),
    'access_requests', (select count(*) from public.client_access_requests
                        where company_id = p_company and status = 'pending' and requester_id <> (select auth.uid())));
$$;

-- ─── Workflows ───────────────────────────────────────────────────────────────────────────────────────────────

-- Live approvals waiting for this person, newest first (workflows/server/queries.ts pendingApprovals).
create function public.workflow_approvals_pending(p_company uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id, 'run_id', a.run_id, 'workflow_id', a.workflow_id, 'node_id', a.node_id, 'message', a.message,
    'preview', a.preview, 'expires_at', a.expires_at, 'created_at', a.created_at,
    'workflow', (select jsonb_build_object('name', w.name) from public.workflows w where w.id = a.workflow_id)
  ) order by a.created_at desc), '[]'::jsonb)
  from (
    select * from public.workflow_approvals
    where company_id = p_company and status = 'pending' and expires_at > now()
    order by created_at desc
    limit 50
  ) a;
$$;

-- Live runs of the last 7 days of the workflows this person wrote, newest first (workflows/server/queries.ts
-- myWorkflowProblems keeps the latest of each and the failed ones).
create function public.my_workflow_problem_runs(p_company uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'workflow_id', r.workflow_id, 'status', r.status, 'error_code', r.error_code, 'created_at', r.created_at,
    'finished_at', r.finished_at, 'workflow', jsonb_build_object('name', r.workflow_name, 'owner_id', r.workflow_owner)
  ) order by r.created_at desc), '[]'::jsonb)
  from (
    select r.workflow_id, r.status, r.error_code, r.created_at, r.finished_at, w.name as workflow_name, w.owner_id as workflow_owner
    from public.workflow_runs r
    join public.workflows w on w.id = r.workflow_id
    where r.company_id = p_company and w.owner_id = (select auth.uid()) and r.mode = 'live' and r.created_at >= now() - interval '7 days'
    order by r.created_at desc
    limit 200
  ) r;
$$;

-- ─── Integrations ────────────────────────────────────────────────────────────────────────────────────────────

-- Writes this person asked for that wait for their confirmation (integrations/server/queries.ts myPendingPluginActions).
create function public.my_pending_plugin_actions(p_company uuid, p_limit integer default 10)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id, 'provider', a.provider, 'capability', a.capability, 'expires_at', a.expires_at, 'created_at', a.created_at,
    'conversation_id', a.conversation_id, 'meeting_id', a.meeting_id,
    'conversation', (select jsonb_build_object('title', c.title) from public.conversations c where c.id = a.conversation_id),
    'meeting', (select jsonb_build_object('title', m.title) from public.meetings m where m.id = a.meeting_id)
  ) order by a.created_at desc), '[]'::jsonb)
  from (
    select * from public.chat_plugin_actions
    where company_id = p_company and requester_id = (select auth.uid()) and status = 'pending' and expires_at > now()
    order by created_at desc
    limit least(greatest(coalesce(p_limit, 10), 1), 50)
  ) a;
$$;

-- This person's own connections that need them: expired or in error (integrations/server/queries.ts myConnectionProblems).
create function public.my_connection_problems(p_company uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'provider', c.provider, 'status', c.status, 'account_label', c.account_label) order by c.updated_at desc), '[]'::jsonb)
  from (
    select * from public.integration_connections
    where company_id = p_company and owner_id = (select auth.uid()) and status in ('expired', 'error')
    order by updated_at desc
    limit 5
  ) c;
$$;

-- Requests to allow a plugin waiting for a decision (integrations/server/queries.ts pluginRequestsToDecide).
create function public.plugin_requests_pending(p_company uuid)
returns bigint
language sql
stable
set search_path = ''
as $$
  select count(*) from public.integration_requests where company_id = p_company and status = 'pending';
$$;

-- ─── Organizations ───────────────────────────────────────────────────────────────────────────────────────────

-- The company's plan (organizations/server/queries.ts getCompanyPlan). SECURITY DEFINER: see the header; the
-- caller must be an active member of the company (past two-step sign-in when they set it up).
create function public.company_plan(p_company uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('name', p.name, 'seat_limit', p.seat_limit, 'monthly_credits', p.monthly_credits, 'video_credits', p.video_credits)
  from public.companies c
  join public.plans p on p.id = c.plan_id
  where c.id = p_company and private.mfa_satisfied() and private.is_company_member(p_company);
$$;

-- What the administration's "À faire" reads for the scopes asked (organizations/server/company-todos.ts): the plan
-- (seats), the video credits and each member's credits (credits), the tools waiting for publication (tools).
create function public.company_todo_reads(p_company uuid, p_seats boolean, p_credits boolean, p_tools boolean)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'plan', case when p_seats then public.company_plan(p_company) end,
    'video', case when p_credits then (select to_jsonb(v) from public.my_video_credits(p_company) v limit 1) end,
    'member_credits', case when p_credits then (select coalesce(jsonb_agg(to_jsonb(m)), '[]'::jsonb) from public.admin_member_credits(p_company) m) else '[]'::jsonb end,
    'pending_tools', case when p_tools then (select count(*) from public.agents where company_id = p_company and visibility = 'company' and publication = 'pending') else 0 end);
$$;

-- ─── Knowledge import ────────────────────────────────────────────────────────────────────────────────────────

-- Whether this company has imported knowledge once (knowledge-import/server/queries.ts hasImported).
create function public.has_imported(p_company uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from public.knowledge_imports where company_id = p_company);
$$;

-- ─── Conversations ───────────────────────────────────────────────────────────────────────────────────────────

-- The newest answers holding an artifact in the given conversations (the person's recent ones, 8 at most;
-- conversations/server/queries.ts recentArtifactMessages). SECURITY DEFINER: see the header — each conversation is
-- checked once with the messages policy's own rule, then only its messages from the person's starting point.
create function public.recent_artifact_messages(p_conversations uuid[], p_limit integer default 6)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with allowed as (
    select c.id, private.visible_from_seq(c.id) as from_seq
    from (select distinct unnest(p_conversations[1:8]) as id) c
    where private.mfa_satisfied() and private.can_access_conversation(c.id)
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'conversation_id', m.conversation_id, 'content', m.content, 'created_at', m.created_at) order by m.created_at desc), '[]'::jsonb)
  from (
    select m.id, m.conversation_id, m.content, m.created_at
    from public.messages m
    join allowed a on a.id = m.conversation_id and m.seq >= a.from_seq
    where m.author_type = 'assistant' and m.superseded_at is null and m.content like '%```artifact-%'
    order by m.created_at desc
    limit least(greatest(coalesce(p_limit, 6), 1), 50)
  ) m;
$$;

-- A page of a conversation's messages as its reader may see them (the newest `p_limit` before `p_before`, or the
-- messages `p_ids`), newest first. SECURITY DEFINER: see the header. Not exposed by the API (private schema); it is
-- called by public.conversation_timeline, with the caller's rights.
create function private.conversation_page_messages(p_conversation uuid, p_before integer, p_ids uuid[], p_limit integer)
returns setof public.messages
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_from integer;
begin
  if not private.mfa_satisfied() or not private.can_access_conversation(p_conversation) then
    return;
  end if;
  v_from := private.visible_from_seq(p_conversation);
  return query
    select m.* from public.messages m
    where m.conversation_id = p_conversation
      and m.superseded_at is null
      and m.seq >= v_from
      and (p_ids is null or m.id = any(p_ids))
      and (p_before is null or m.seq < p_before)
    order by m.seq desc
    limit least(greatest(coalesce(p_limit, 100), 1), 1000);
end;
$$;

-- A conversation's timeline as its reader may see it (conversations/server/queries.ts loadTimeline): the page of
-- messages in order with their authors and attachments, and for those messages their sources, what each answer
-- taught a memory, the writes proposed through a connected app, and how many older messages are not loaded.
-- Security invoker: authors, attachments, sources, learning and app writes are read under their own policies.
-- `p_ids`: only these messages (real-time updates); `p_before`: the page before this seq; else the newest page,
-- whose sources, learning and writes are read from its oldest message's time on.
create function public.conversation_timeline(p_conversation uuid, p_before integer default null, p_ids uuid[] default null, p_limit integer default 100)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with page as (
    select * from private.conversation_page_messages(p_conversation, p_before, p_ids, case when p_ids is null then p_limit else 1000 end)
  ), shape as (
    select count(*) as n, min(seq) as first_seq, (array_agg(created_at order by seq))[1] as first_at, array_agg(id) as ids from page
  ), scope as (
    select
      p_ids is null and s.n = p_limit as truncated,
      s.first_seq,
      case when p_ids is null and s.n = p_limit and p_before is null then s.first_at end as since,
      case when p_ids is not null then p_ids when p_before is not null then s.ids end as only_ids
    from shape s
  )
  select jsonb_build_object(
    'messages', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', m.id, 'seq', m.seq, 'author_type', m.author_type, 'content', m.content, 'masked_content', m.masked_content,
        'hide_counts', m.hide_counts, 'hide_modes', m.hide_modes, 'hide_spans', m.hide_spans, 'status', m.status,
        'error_code', m.error_code, 'created_at', m.created_at, 'provider', m.provider, 'model_id', m.model_id,
        'model_label', m.model_label, 'routing', m.routing, 'context_meta', m.context_meta, 'confrontation', m.confrontation,
        'author', (select jsonb_build_object('id', p.id, 'full_name', p.full_name) from public.profiles p where p.id = m.author_id),
        'attachments', coalesce((
          select jsonb_agg(jsonb_build_object('id', a.id, 'filename', a.filename, 'kind', a.kind, 'text_truncated', a.text_truncated, 'generated', a.generated) order by a.created_at, a.id)
          from public.conversation_attachments a where a.message_id = m.id and a.conversation_id = m.conversation_id), '[]'::jsonb)
      ) order by m.seq), '[]'::jsonb)
      from page m),
    'sources', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'message_id', s.message_id, 'position', s.position, 'source_type', s.source_type, 'title', s.title, 'excerpt', s.excerpt,
        'page', s.page, 'source_date', s.source_date, 'space_id', s.space_id, 'document_id', s.document_id, 'entry_id', s.entry_id,
        'chunk_id', s.chunk_id, 'char_start', s.char_start, 'char_end', s.char_end, 'removed_at', s.removed_at, 'why', s.why,
        'meeting_id', s.meeting_id, 'meeting_segment_id', s.meeting_segment_id, 'start_ms', s.start_ms,
        'segment', (select jsonb_build_object('approximate', g.approximate) from public.meeting_segments g where g.id = s.meeting_segment_id),
        'space', (
          select jsonb_build_object(
            'kind', sp.kind,
            'client', (select jsonb_build_object('name', c.name) from public.clients c where c.id = sp.client_id),
            'team', (select jsonb_build_object('name', t.name) from public.teams t where t.id = sp.team_id),
            'project', (select jsonb_build_object('name', pr.name) from public.projects pr where pr.id = sp.project_id))
          from public.memory_spaces sp where sp.id = s.space_id)
      ) order by s.position, s.id), '[]'::jsonb)
      from public.message_sources s, scope
      where (select n from shape) > 0
        and s.conversation_id = p_conversation
        and (scope.only_ids is null or s.message_id = any(scope.only_ids))
        and (scope.since is null or s.created_at >= scope.since)),
    'jobs', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', j.id, 'message_id', j.message_id, 'status', j.status, 'learned', j.learned, 'confirmed', j.confirmed,
        'superseded', j.superseded, 'proposed', j.proposed, 'kept_private', j.kept_private, 'forgotten_at', j.forgotten_at
      ) order by j.id), '[]'::jsonb)
      from public.memory_jobs j, scope
      where (select n from shape) > 0
        and j.conversation_id = p_conversation
        and (scope.only_ids is null or j.message_id = any(scope.only_ids))
        and (scope.since is null or j.created_at >= scope.since)),
    'actions', (
      select coalesce(jsonb_agg(x.row order by x.created_at), '[]'::jsonb)
      from (
        select a.created_at, jsonb_build_object(
          'id', a.id, 'company_id', a.company_id, 'conversation_id', a.conversation_id, 'message_id', a.message_id,
          'requester_id', a.requester_id, 'connection_id', a.connection_id, 'provider', a.provider, 'capability', a.capability,
          'input', a.input, 'spans', a.spans, 'status', a.status, 'result', a.result, 'error', a.error,
          'expires_at', a.expires_at, 'created_at', a.created_at,
          'connection', (select jsonb_build_object('account_label', c.account_label) from public.integration_connections c where c.id = a.connection_id)) as row
        from public.chat_plugin_actions a, scope
        where (select n from shape) > 0
          and a.conversation_id = p_conversation
          and (scope.only_ids is null or a.message_id = any(scope.only_ids))
          and (scope.since is null or a.created_at >= scope.since)
        order by a.created_at
        limit 200) x),
    'older', (
      select case when scope.truncated then public.conversation_older_messages(p_conversation, scope.first_seq) else 0 end
      from scope));
$$;

-- ─── The home page's sections (home/server/daily.ts) ─────────────────────────────────────────────────────────

-- "Aujourd'hui": the person's own to-dos (the home's own read) and, from each module's function, their meeting
-- actions, the memory tasks and deadlines that may concern them, the approvals and confirmation cards waiting.
create function public.home_today(p_company uuid, p_word text default null)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'tasks', (
      select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'due_on', t.due_on, 'created_at', t.created_at) order by t.created_at desc), '[]'::jsonb)
      from (
        select * from public.personal_tasks
        where company_id = p_company and user_id = (select auth.uid()) and done_at is null
        order by created_at desc
        limit 50
      ) t),
    'meeting_actions', public.meeting_actions_of_mine(p_company, 20),
    'memory_todos', public.memory_todos_for(p_company, p_word, 40),
    'approvals', public.workflow_approvals_pending(p_company),
    'plugin_cards', public.my_pending_plugin_actions(p_company, 10));
$$;

-- "À regarder": the person's credits, their failed workflows, connections and documents, what the Conscience page
-- asks them, and — for the scopes the caller says the person's role shows — plugin requests and the administration's
-- "À faire" reads. The flags only choose what is read; each read is still under its own policy.
create function public.home_attention(p_company uuid, p_plugin_requests boolean, p_seats boolean, p_credits boolean, p_tools boolean)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'quota', (select to_jsonb(q) from public.my_quota_status(p_company) q limit 1),
    'workflow_runs', public.my_workflow_problem_runs(p_company),
    'connections', public.my_connection_problems(p_company),
    'failed_documents', public.my_failed_documents(p_company, 3),
    'decisions', public.memory_decisions_waiting(p_company),
    'plugin_requests', case when p_plugin_requests then public.plugin_requests_pending(p_company) else 0 end,
    'company_todos', case when p_seats or p_credits or p_tools then public.company_todo_reads(p_company, p_seats, p_credits, p_tools) end);
$$;

-- "Reprendre": the person's meetings and documents, and the artifacts of the conversations given (their recent ones,
-- read by the member layout).
create function public.home_continue(p_company uuid, p_conversations uuid[])
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'meetings', public.meetings_list(p_company, 4),
    'documents', public.my_recent_documents(p_company, 4),
    'artifact_messages', case when coalesce(array_length(p_conversations, 1), 0) > 0 then public.recent_artifact_messages(p_conversations, 6) else '[]'::jsonb end);
$$;

-- The setup checklist's own reads (an invitation waiting, a document) when `p_checklist`, and whether the company
-- has imported knowledge (the import card).
create function public.home_setup(p_company uuid, p_checklist boolean)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'invitations', p_checklist and exists (select 1 from public.invitations where company_id = p_company and accepted_at is null and revoked_at is null),
    'documents', p_checklist and exists (select 1 from public.documents where company_id = p_company),
    'imported', public.has_imported(p_company));
$$;

-- ─── Grants: signed-in people only ───────────────────────────────────────────────────────────────────────────

revoke all on function public.meetings_list(uuid, integer) from public, anon;
revoke all on function public.meeting_actions_of_mine(uuid, integer) from public, anon;
revoke all on function public.memory_todos_for(uuid, text, integer) from public, anon;
revoke all on function public.my_failed_documents(uuid, integer) from public, anon;
revoke all on function public.my_recent_documents(uuid, integer) from public, anon;
revoke all on function public.memory_decisions_waiting(uuid) from public, anon;
revoke all on function public.workflow_approvals_pending(uuid) from public, anon;
revoke all on function public.my_workflow_problem_runs(uuid) from public, anon;
revoke all on function public.my_pending_plugin_actions(uuid, integer) from public, anon;
revoke all on function public.my_connection_problems(uuid) from public, anon;
revoke all on function public.plugin_requests_pending(uuid) from public, anon;
revoke all on function public.company_plan(uuid) from public, anon;
revoke all on function public.company_todo_reads(uuid, boolean, boolean, boolean) from public, anon;
revoke all on function public.has_imported(uuid) from public, anon;
revoke all on function public.recent_artifact_messages(uuid[], integer) from public, anon;
revoke all on function private.conversation_page_messages(uuid, integer, uuid[], integer) from public, anon;
revoke all on function public.conversation_timeline(uuid, integer, uuid[], integer) from public, anon;
revoke all on function public.home_today(uuid, text) from public, anon;
revoke all on function public.home_attention(uuid, boolean, boolean, boolean, boolean) from public, anon;
revoke all on function public.home_continue(uuid, uuid[]) from public, anon;
revoke all on function public.home_setup(uuid, boolean) from public, anon;

grant execute on function public.meetings_list(uuid, integer) to authenticated;
grant execute on function public.meeting_actions_of_mine(uuid, integer) to authenticated;
grant execute on function public.memory_todos_for(uuid, text, integer) to authenticated;
grant execute on function public.my_failed_documents(uuid, integer) to authenticated;
grant execute on function public.my_recent_documents(uuid, integer) to authenticated;
grant execute on function public.memory_decisions_waiting(uuid) to authenticated;
grant execute on function public.workflow_approvals_pending(uuid) to authenticated;
grant execute on function public.my_workflow_problem_runs(uuid) to authenticated;
grant execute on function public.my_pending_plugin_actions(uuid, integer) to authenticated;
grant execute on function public.my_connection_problems(uuid) to authenticated;
grant execute on function public.plugin_requests_pending(uuid) to authenticated;
grant execute on function public.company_plan(uuid) to authenticated;
grant execute on function public.company_todo_reads(uuid, boolean, boolean, boolean) to authenticated;
grant execute on function public.has_imported(uuid) to authenticated;
grant execute on function public.recent_artifact_messages(uuid[], integer) to authenticated;
grant execute on function private.conversation_page_messages(uuid, integer, uuid[], integer) to authenticated;
grant execute on function public.conversation_timeline(uuid, integer, uuid[], integer) to authenticated;
grant execute on function public.home_today(uuid, text) to authenticated;
grant execute on function public.home_attention(uuid, boolean, boolean, boolean, boolean) to authenticated;
grant execute on function public.home_continue(uuid, uuid[]) to authenticated;
grant execute on function public.home_setup(uuid, boolean) to authenticated;
