-- Pin the trigger function's object lookup path.
-- It only updates NEW.updated_at and needs no caller-controlled schemas.
alter function chat.set_updated_at()
  set search_path = pg_catalog, chat;
