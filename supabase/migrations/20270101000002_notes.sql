-- Obsidian-style notes for MindLarp Chat.
--
-- 1. `chat.notes` stores per-user Markdown notes with folder, tags and a
--    generated full-text search vector.
-- 2. `chat.note_links` stores extracted [[wiki links]] so backlinks and the
--    graph work without scanning every note body.
-- 3. `chat.messages.note_ids` remembers which notes were attached as context
--    to a chat message (used on send and on regenerate).

create table if not exists chat.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null default 'Untitled'
    check (char_length(title) between 1 and 200),
  content text not null default ''
    check (char_length(content) <= 100000),
  folder text not null default ''
    check (char_length(folder) <= 120),
  tags text[] not null default '{}'
    check (cardinality(tags) <= 20),
  pinned boolean not null default false,
  search_vector tsvector generated always as (
    setweight(to_tsvector('simple', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(content, '')), 'B')
  ) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists notes_user_updated_idx
  on chat.notes (user_id, pinned desc, updated_at desc);
create index if not exists notes_search_idx
  on chat.notes using gin (search_vector);

create table if not exists chat.note_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  source_note_id uuid not null references chat.notes (id) on delete cascade,
  target_note_id uuid references chat.notes (id) on delete set null,
  target_title text not null
    check (char_length(target_title) between 1 and 200),
  created_at timestamptz not null default now()
);

create index if not exists note_links_source_idx
  on chat.note_links (source_note_id);
create index if not exists note_links_target_idx
  on chat.note_links (target_note_id);
create unique index if not exists note_links_source_title_idx
  on chat.note_links (source_note_id, lower(target_title));

alter table chat.messages
  add column if not exists note_ids uuid[] not null default '{}'::uuid[];
alter table chat.messages drop constraint if exists messages_note_ids_limit;
alter table chat.messages add constraint messages_note_ids_limit
  check (cardinality(note_ids) <= 8);

drop trigger if exists notes_updated_at on chat.notes;
create trigger notes_updated_at before update on chat.notes
  for each row execute function chat.set_updated_at();

-- Keep direct PostgREST inserts from bypassing the per-user note cap.
create or replace function chat.enforce_note_quota()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, chat
as $$
declare
  v_count integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 3));
  select count(*) into v_count from chat.notes where user_id = new.user_id;
  if v_count >= 500 then
    raise exception 'Note count limit exceeded' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function chat.enforce_note_quota() from public, anon, authenticated;

drop trigger if exists notes_quota on chat.notes;
create trigger notes_quota before insert on chat.notes
  for each row execute function chat.enforce_note_quota();

-- Row Level Security: notes and links are strictly owner-only.
alter table chat.notes enable row level security;
alter table chat.note_links enable row level security;

drop policy if exists notes_owner on chat.notes;
create policy notes_owner on chat.notes
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists note_links_owner on chat.note_links;
create policy note_links_owner on chat.note_links
  for all to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from chat.notes n
      where n.id = note_links.source_note_id and n.user_id = auth.uid()
    )
    and (
      target_note_id is null
      or exists (
        select 1 from chat.notes t
        where t.id = note_links.target_note_id and t.user_id = auth.uid()
      )
    )
  )
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from chat.notes n
      where n.id = note_links.source_note_id and n.user_id = auth.uid()
    )
    and (
      target_note_id is null
      or exists (
        select 1 from chat.notes t
        where t.id = note_links.target_note_id and t.user_id = auth.uid()
      )
    )
  );

-- Default privileges in chat were revoked from authenticated in
-- 20261212000000_chat_hardening.sql, so grant new tables explicitly.
grant select, insert, update, delete on table chat.notes to authenticated;
grant select, insert, update, delete on table chat.note_links to authenticated;
grant all on table chat.notes to service_role;
grant all on table chat.note_links to service_role;
