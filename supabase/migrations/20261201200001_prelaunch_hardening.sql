-- Mission 29, pre-launch hardening (docs/SECURITY.md "Pre-launch review", proposals P1, P2 and P5, decided 2026-12-01).
-- Safe on production data: bucket settings (they apply to new uploads only; stored files stay as they are), one
-- function replaced with the same signature and result, execute rights narrowed. No row is written or removed.
-- Tests: tests/unit/prelaunch-hardening.test.ts (these lists against the app's), tests/integration/prelaunch-hardening.test.ts.

-- ─── P1. The buckets people upload to accept the app's own file types only ───────────────────────────────────
-- A participant (or a memory writer) may upload straight through the storage API with their own session: the storage
-- policies check who, and until now nothing checked what. An SVG (or HTML) uploaded that way and opened inline from the
-- storage address runs its script there. Each bucket now takes the types our own code stores in it, and never
-- image/svg+xml or text/html; the storage API refuses any other declared type, whatever the door (upload, signed
-- upload, resumable, S3). A file of another kind declared as an allowed type is kept and served as that type.
--   chat-attachments: ATTACHMENT_TYPES (src/modules/documents/file-types.ts) and the images the image model makes
--     (GENERATED_IMAGE_TYPES, src/modules/images/types.ts);
--   memory-documents: the types of DOCUMENT_EXTENSIONS (same file);
--   scale-files (Studio, our team only): STUDIO_IMAGE_TYPES (src/modules/studio/types.ts).
-- The other buckets a signed-in person can write to already had their list (meeting-media, render-media,
-- data-exports); avatars, platform-checks and render-outputs are written by our server only, also with a list.
-- Size limits restated as they were: each holds the app's own limit (MAX_ATTACHMENT_BYTES 10 MB and the generated
-- images; MAX_DOCUMENT_BYTES 20 MB; STUDIO_IMAGE_MAX_BYTES 8 MB). The unit test checks they never fall below it.
update storage.buckets
   set allowed_mime_types = array[
         'application/pdf',
         'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
         'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
         'text/csv',
         'text/plain',
         'text/markdown',
         'image/png',
         'image/jpeg',
         'image/webp',
         'image/gif'
       ],
       file_size_limit = 20971520
 where id = 'chat-attachments';

update storage.buckets
   set allowed_mime_types = array[
         'application/pdf',
         'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
         'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
         'text/csv',
         'text/plain',
         'text/markdown'
       ],
       file_size_limit = 20971520
 where id = 'memory-documents';

update storage.buckets
   set allowed_mime_types = array[
         'image/png',
         'image/jpeg',
         'image/gif',
         'image/webp'
       ],
       file_size_limit = 10485760
 where id = 'scale-files';

-- ─── P2. The rate limiter's kinds of request are bound in SQL ────────────────────────────────────────────────
-- `take_rate_limit` is called with the person's own session; any name matching the table's check created a counter row,
-- so a member could grow the table without bound (storage only). It now accepts the names of RATE_LIMITS
-- (src/modules/usage/rate-limits.ts) only and refuses any other with an error (`unknown_rate_bucket`), creating
-- nothing. Our limiter lets a request through when the counter answers an error (an outage must not stop everyone's
-- work): a kind added to RATE_LIMITS without its name here would stop being limited, so the unit test fails until
-- both lists hold the same names. Otherwise the function is the one of 20261201100001 (M29-1), unchanged.
create or replace function public.take_rate_limit(p_bucket text, p_max integer, p_window_seconds integer)
returns table (allowed boolean, retry_after integer, first_refusal boolean)
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_buckets constant text[] := array[
    'chat',
    'research',
    'dictation',
    'workflow_run',
    'copilot',
    'meeting',
    'meeting_ai',
    'hide_detect',
    'plugin',
    'export',
    'data_export',
    'data_deletion',
    'knowledge_import'
  ];
  v_window integer := least(greatest(coalesce(p_window_seconds, 60), 1), 86400);
  v_start timestamptz := to_timestamp(floor(extract(epoch from now()) / v_window) * v_window);
  v_row public.rate_limit_counters;
begin
  if v_user is null then perform private.fail('not_authenticated'); end if;
  if p_bucket is null or not (p_bucket = any (v_buckets)) then perform private.fail('unknown_rate_bucket'); end if;
  insert into public.rate_limit_counters as c (user_id, bucket, window_start, window_seconds, hits)
  values (v_user, p_bucket, v_start, v_window, 1)
  on conflict (user_id, bucket) do update
    set hits = case when now() < c.window_start + make_interval(secs => greatest(c.window_seconds, excluded.window_seconds))
                    then c.hits + 1 else 1 end,
        window_start = case when now() < c.window_start + make_interval(secs => greatest(c.window_seconds, excluded.window_seconds))
                            then c.window_start else excluded.window_start end,
        window_seconds = case when now() < c.window_start + make_interval(secs => greatest(c.window_seconds, excluded.window_seconds))
                              then greatest(c.window_seconds, excluded.window_seconds) else excluded.window_seconds end
  returning c.* into v_row;
  allowed := v_row.hits <= greatest(coalesce(p_max, 1), 1);
  retry_after := case when allowed then 0
                      else greatest(ceil(extract(epoch from (v_row.window_start + make_interval(secs => v_row.window_seconds) - now())))::integer, 1) end;
  first_refusal := v_row.hits = greatest(coalesce(p_max, 1), 1) + 1;
  return next;
end;
$$;
revoke all on function public.take_rate_limit(text, integer, integer) from public, anon;
grant execute on function public.take_rate_limit(text, integer, integer) to authenticated, service_role;

-- ─── P5. Private helpers without a caller check of their own: no longer executable by signed-in people ────────
-- These four take a company, client or person as an argument and check nothing themselves. The private schema is not
-- exposed by the API, so they were not reachable; signed-in people kept execute on them from the schema-wide grants
-- of the first migrations. Checked on 2026-12-01 (pg_depend, pg_policies, pg_views, every function body, all
-- migrations, src/): no policy, view, default or SECURITY INVOKER function calls them; their only callers are
-- SECURITY DEFINER functions owned by postgres, which run with their owner's rights:
--   init_client_memory  ← trigger private.on_client_created_memory (clients_init_memory);
--   init_company_memory ← trigger private.on_company_created_memory (companies_init_memory);
--   quota_status        ← public.my_quota_status, public.platform_company_credits_of, public.workflow_quota_status;
--   video_quota_status  ← public.my_video_credits, public.platform_company_video_credits, public.enqueue_render_job.
-- The other helpers of the same review list keep execute: can_edit_workflow and user_has_client_access are called by
-- policies (workflow_versions, workflow_runs, workflow_run_steps; projects), which run with the caller's rights.
-- Our server (service role) keeps execute. A test fails if signed-in people get it back.
revoke execute on function private.init_client_memory(uuid, uuid) from public, anon, authenticated;
revoke execute on function private.init_company_memory(uuid) from public, anon, authenticated;
revoke execute on function private.quota_status(uuid, uuid) from public, anon, authenticated;
revoke execute on function private.video_quota_status(uuid) from public, anon, authenticated;
grant execute on function private.init_client_memory(uuid, uuid), private.init_company_memory(uuid),
  private.quota_status(uuid, uuid), private.video_quota_status(uuid) to service_role;
