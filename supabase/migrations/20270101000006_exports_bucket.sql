-- ---------------------------------------------------------------------------
-- Streaming account exports (audit backlog 2027-01-01, item 6).
-- Private per-user bucket for NDJSON export archives uploaded by the server
-- and downloaded through 24-hour signed URLs. Owner-only access mirrors the
-- other chat buckets; the service role bypasses RLS for upload/signing.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public)
values ('chat-exports', 'chat-exports', false)
on conflict (id) do nothing;

create policy chat_exports_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'chat-exports'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy chat_exports_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'chat-exports'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy chat_exports_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'chat-exports'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy chat_exports_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'chat-exports'
    and (storage.foldername(name))[1] = auth.uid()::text
  );