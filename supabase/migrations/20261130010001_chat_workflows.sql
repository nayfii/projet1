-- Workflows from the chat (docs/CHAT_PARITY.md 17.2 and 17.3, docs/WORKFLOWS.md "From the chat"). Additive only.
--
-- 1. "Publier dans une conversation": a workflow posts its result into a conversation, as an answer of the
--    assistant. A run has no session, so our server writes the message for the run's actor (who turned the
--    workflow on, or who tests it), through functions that check the actor's rights HERE, in SQL, at each post:
--    the conversation belongs to the run's company, the actor takes part in it and may write there (not
--    read-only), may still see its client, and is an active member of an active company. A participant who
--    left, was removed, or handed the conversation over (a transfer forks it) stops receiving at once.
--    A workflow that reads its author's own data (the Conscience, a connected app, their e-mails or meetings)
--    posts only where its author is the only participant: the others would read what only the author may
--    (CLAUDE.md §4.4, the rule of group conversations) — the engine says so, the database refuses it too.
-- 2. workflows.conversation_id: the conversation an active workflow posts into, written by our server when the
--    workflow is turned on (Play), so the conversation's header can say "1 tâche planifiée" with a link.

alter table public.workflows add column conversation_id uuid;
alter table public.workflows add constraint workflows_conversation_fk
  foreign key (conversation_id, company_id) references public.conversations (id, company_id) on delete set null (conversation_id);
create index workflows_conversation on public.workflows (conversation_id) where conversation_id is not null;
-- Signed-in people cannot write it (their column grants are name, description, draft, draft_revision).

-- May the actor post into this conversation now, and how many others take part in it?
create function public.workflow_post_target(p_company uuid, p_user uuid, p_conversation uuid)
returns table (allowed boolean, others integer)
language sql stable security definer set search_path = '' as $$
  select
    exists (
      select 1
      from public.conversations cv
      join public.conversation_participants p on p.conversation_id = cv.id and p.user_id = p_user and p.role <> 'reader'
      join public.company_members m on m.company_id = cv.company_id and m.user_id = p_user and m.status = 'active'
      join public.companies c on c.id = cv.company_id and c.status = 'active'
      where cv.id = p_conversation
        and cv.company_id = p_company
        and (cv.client_id is null or private.user_has_client_access(cv.client_id, p_user))
    ),
    (select count(*)::integer from public.conversation_participants p
      where p.conversation_id = p_conversation and p.company_id = p_company and p.user_id <> p_user);
$$;

-- The post itself: the same checks, then the assistant's message (what Hide masked kept for later models).
-- `p_model`: the catalogue id of the model that wrote it (its label is shown); `p_private`: the run read the
-- actor's own data. Returns the message's id.
create function public.workflow_post_message(
  p_company uuid,
  p_user uuid,
  p_conversation uuid,
  p_workflow uuid,
  p_run uuid,
  p_content text,
  p_masked text,
  p_model text,
  p_test boolean,
  p_private boolean
)
returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_allowed boolean;
  v_others integer;
  v_name text;
  v_model public.ai_models;
  v_id uuid;
begin
  select t.allowed, t.others into v_allowed, v_others from public.workflow_post_target(p_company, p_user, p_conversation) t;
  if not coalesce(v_allowed, false) then perform private.fail('forbidden'); end if;
  if coalesce(p_private, true) and v_others > 0 then perform private.fail('shared_private'); end if;
  select w.name into v_name from public.workflows w where w.id = p_workflow and w.company_id = p_company;
  if v_name is null then perform private.fail('forbidden'); end if;
  if p_model is not null then select * into v_model from public.ai_models where id = p_model; end if;
  insert into public.messages (conversation_id, author_type, author_id, content, masked_content, provider, model_id, api_model_id, model_label, status, context_meta)
  values (
    p_conversation, 'assistant', null, left(coalesce(p_content, ''), 100000), nullif(left(coalesce(p_masked, ''), 100000), ''),
    v_model.provider, v_model.id, v_model.api_model_id, v_model.label, 'complete',
    jsonb_build_object('workflow', jsonb_build_object('id', p_workflow, 'run', p_run, 'name', left(v_name, 120), 'test', coalesce(p_test, false)))
  )
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.workflow_post_target(uuid, uuid, uuid),
  public.workflow_post_message(uuid, uuid, uuid, uuid, uuid, text, text, text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.workflow_post_target(uuid, uuid, uuid),
  public.workflow_post_message(uuid, uuid, uuid, uuid, uuid, text, text, text, boolean, boolean) to service_role;
