-- Direct uploads (docs/DEPLOY.md "Taille des envois", docs/SECURITY.md "Direct uploads", 2026-12-01).
-- Chat attachments, memory documents and Studio images no longer pass through our functions (Vercel refuses a request
-- body above about 4.5 MB): our server checks the person's right and the file's announced name and size, opens a ticket
-- for one object at a path it chooses and returns a signed upload URL for that path; the browser sends the file straight
-- to the private bucket; our server then confirms the ticket (folder, stored size and type, first bytes, text) and writes
-- the row, or removes the object. Tickets never confirmed are swept by our clock (`sweepUploads`).
-- Safe on production data: one new table (empty), one storage policy narrowed (who may write into a conversation's
-- folder: a participant who may post, as the attachments' own row already required). No row is written or removed.
-- Tests: tests/integration/direct-uploads.test.ts.

-- ─── 1. Upload tickets ───────────────────────────────────────────────────────────────────────────────────────
-- One row per signed upload URL our server made: which object (bucket, path chosen by our server), for whom, for what
-- (a conversation, a memory space or a Studio document), the announced name, size and type. Read and written by our
-- server only (service role: src/modules/uploads/server/tickets.ts); people have no access at all, so nobody can open,
-- confirm or sweep a ticket by hand. A ticket is claimed once by its confirmation (`claimed_at`), marked `confirmed_at`
-- when the object was accepted, and deleted by the sweep a day later, after removing its object if nothing registered it
-- (a signed upload URL lives two hours: an object sent again with it after a refusal is removed by the sweep too).
-- No foreign keys on purpose: a ticket outlives a deleted account, company or conversation until the sweep removes the
-- object it may have left; rows hold no content (a file name for a day at most).
create table public.upload_tickets (
  id uuid primary key default gen_random_uuid(),
  bucket text not null check (bucket in ('chat-attachments', 'memory-documents', 'scale-files')),
  path text not null unique check (char_length(path) between 3 and 300),
  target_id uuid not null,
  user_id uuid not null,
  filename text not null check (char_length(filename) between 1 and 255),
  size_bytes bigint not null check (size_bytes > 0),
  content_type text not null check (char_length(content_type) between 3 and 100),
  claimed_at timestamptz,
  confirmed_at timestamptz,
  created_at timestamptz not null default now()
);

comment on table public.upload_tickets is
  'Direct uploads: one signed upload URL made by our server (service role only). Swept a day after it was opened.';

create index upload_tickets_user_created_idx on public.upload_tickets (user_id, created_at);
create index upload_tickets_created_idx on public.upload_tickets (created_at);

alter table public.upload_tickets enable row level security;
-- No policy: neither anonymous visitors nor signed-in people read or write tickets; our server's key does.
revoke all on table public.upload_tickets from public, anon, authenticated;
grant select, insert, update, delete on table public.upload_tickets to service_role;

-- ─── 2. Writing into a conversation's folder needs the right to post there ───────────────────────────────────
-- The storage policy allowed any participant, including one who may only read; the attachment's row already required
-- the right to post (`attachments_insert`: `private.can_post_in_conversation`). A signed upload URL is made with the
-- person's own session, so the storage checks this policy again before signing: it now asks the same right as the row.
-- Our own server's copies (forks) and the images the image model makes are written with the service role, unaffected.
drop policy chat_attachments_insert on storage.objects;
create policy chat_attachments_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'chat-attachments' and private.can_post_in_conversation(private.try_uuid((storage.foldername(name))[1])));
