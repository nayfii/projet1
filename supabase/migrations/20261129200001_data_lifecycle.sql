-- Mission 07 part 1 (docs/ARCHITECTURE.md §A6.2 R2/R3, docs/CONSCIOUSNESS.md §4b): data lifecycle.
--
-- 1. Deleting a memory entry or a document removes its copies used as proof: the quote saved under past
--    answers (Source Proof, `message_sources`) loses its title and passage and is marked removed; the
--    client briefs written from that memory ("En bref", `client_summaries`) are dropped and made again
--    from what remains; the copies kept by an approved suggestion or a saved import proposal lose their
--    text. The search index goes with the row (an entry's embedding is on the entry; a document's
--    passages cascade). Done by triggers, so every way of deleting (the memory page, "Forget", undoing
--    an import, a client deleted for good) behaves the same.
-- 2. A document whose reading was interrupted (the server function stopped after the upload answered)
--    no longer stays "processing" for ever: a lease rule lets our maintenance claim it again after ten
--    minutes, three times at most, then it is marked failed (src/modules/lifecycle/server/maintenance.ts).
-- 3. Indexes for the maintenance sweeps (bounded batches from the cron route).
--
-- Additive only: two nullable or defaulted columns on documents, one on message_sources, functions,
-- triggers and partial indexes. Nothing is deleted by this migration.

-- ─── 1. Deletion reaches the copies ──────────────────────────────────────────
alter table public.message_sources add column removed_at timestamptz;
comment on column public.message_sources.removed_at is
  'The memory entry or document this quote came from was deleted: title and excerpt were emptied then.';

create index message_sources_entry on public.message_sources (entry_id) where entry_id is not null;
create index message_sources_document on public.message_sources (document_id) where document_id is not null;
create index memory_suggestions_entry on public.memory_suggestions (entry_id) where entry_id is not null;
create index knowledge_import_items_entry on public.knowledge_import_items (saved_entry_id) where saved_entry_id is not null;

-- The brief of the client whose memory this is: made again from what remains when next opened.
create function private.drop_client_summaries(p_space uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.client_summaries s
   using public.memory_spaces sp
   where sp.id = p_space and sp.client_id is not null and s.client_id = sp.client_id;
$$;

-- Before the row goes (its foreign keys still point at it): empty every copy of its text.
create function private.memory_copies_removed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'memory_entries' then
    update public.message_sources
       set title = '', excerpt = '', removed_at = now()
     where entry_id = old.id and removed_at is null;
    update public.memory_suggestions
       set title = '—', content = '—'
     where entry_id = old.id and status = 'approved';
    update public.knowledge_import_items
       set title = '—', content = '—'
     where saved_entry_id = old.id;
  else
    update public.message_sources
       set title = '', excerpt = '', removed_at = now()
     where document_id = old.id and removed_at is null;
  end if;
  perform private.drop_client_summaries(old.space_id);
  return old;
end;
$$;

create trigger memory_entries_copies_removed before delete on public.memory_entries
  for each row execute function private.memory_copies_removed();
create trigger documents_copies_removed before delete on public.documents
  for each row execute function private.memory_copies_removed();

revoke all on function private.drop_client_summaries(uuid), private.memory_copies_removed() from public, anon, authenticated;

-- ─── 2. Documents whose reading was interrupted ──────────────────────────────
alter table public.documents
  add column processing_attempts smallint not null default 0,
  add column processing_started_at timestamptz;
comment on column public.documents.processing_attempts is
  'Times our maintenance took this document again after an interrupted reading (3 at most).';
comment on column public.documents.processing_started_at is
  'When the current reading started (null: the first one, at upload). Older than the lease: abandoned.';

create index documents_processing on public.documents (created_at) where status = 'processing';

-- Documents still "processing" long after their reading started (the upload's own reading, or a
-- previous recovery): claimed for one more reading, a few at a time, never twice at once. Those already
-- tried three times are marked failed instead (the person sees it and can upload again). `p_space`:
-- only that memory (the memory page's fallback). Our server only.
create function public.claim_stale_documents(p_limit integer default 3, p_stale_minutes integer default 10, p_space uuid default null)
returns table (id uuid, space_id uuid, company_id uuid, storage_path text, uploaded_by uuid, attempts smallint)
language plpgsql security invoker set search_path = '' as $$
declare
  v_cutoff timestamptz := now() - make_interval(mins => greatest(coalesce(p_stale_minutes, 10), 1));
begin
  update public.documents d
     set status = 'failed', error_code = 'processing_interrupted'
   where d.status = 'processing' and d.processing_attempts >= 3
     and coalesce(d.processing_started_at, d.created_at) < v_cutoff
     and (p_space is null or d.space_id = p_space);
  return query
  update public.documents d
     set processing_started_at = now(), processing_attempts = d.processing_attempts + 1
   where d.id in (
     select x.id from public.documents x
      where x.status = 'processing' and x.processing_attempts < 3
        and coalesce(x.processing_started_at, x.created_at) < v_cutoff
        and (p_space is null or x.space_id = p_space)
      order by x.created_at
      limit least(greatest(coalesce(p_limit, 3), 0), 20)
      for update skip locked)
  returning d.id, d.space_id, d.company_id, d.storage_path, d.uploaded_by, d.processing_attempts;
end;
$$;

revoke all on function public.claim_stale_documents(integer, integer, uuid) from public, anon, authenticated;
grant execute on function public.claim_stale_documents(integer, integer, uuid) to service_role;

-- ─── 3. Indexes for the sweeps ───────────────────────────────────────────────
-- Answers left "streaming" by a server that stopped (a handful at most), proposals waiting for review.
create index messages_streaming on public.messages (created_at) where status = 'streaming';
create index knowledge_import_items_pending on public.knowledge_import_items (created_at) where status = 'pending';
create index integration_oauth_states_created on public.integration_oauth_states (created_at);
