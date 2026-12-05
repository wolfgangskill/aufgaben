-- ============================================================
-- Teil 6: Anhänge und Bilder bei Notizen
--   attachments        = eine Zeile pro Datei (Name, Typ, Größe, Ort im Speicher)
--   Speicher "attachments" (Supabase Storage) = privat, nur für dich lesbar
-- Regeln:
--   - höchstens 20 MB pro Datei
--   - nur diese Typen: Bilder (JPEG, PNG, GIF, WebP, HEIC), PDF, Text/CSV/Markdown,
--     Word/Excel/PowerPoint, Audio (MP3, M4A, WAV, AAC)
--   - jede Datei liegt in einem Ordner mit deiner Nutzer-Nummer; fremde Ordner sind gesperrt
-- Wird einmal im Supabase "SQL Editor" ausgeführt (nach 01 bis 06).
-- ============================================================

create table attachments (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  note_id      uuid not null references notes(id) on delete cascade,
  file_name    text not null check (length(btrim(file_name)) between 1 and 200),
  mime_type    text not null,
  size_bytes   bigint not null check (size_bytes >= 0 and size_bytes <= 20971520),
  storage_path text not null unique,
  created_at   timestamptz not null default now(),
  -- Der Pfad muss mit der eigenen Nutzer-Nummer beginnen
  check (storage_path like user_id::text || '/%')
);
create index attachments_note_idx on attachments (note_id);

alter table attachments enable row level security;

create policy "Eigene Anhänge" on attachments
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on attachments from anon;
grant select, insert, delete on attachments to authenticated;
revoke truncate, references, trigger on attachments from authenticated;
grant select, insert, update, delete on attachments to service_role;

-- Privater Speicher
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'attachments', 'attachments', false, 20971520,
  array[
    'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'image/heif',
    'application/pdf', 'text/plain', 'text/markdown', 'text/csv',
    'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/wav', 'audio/x-wav', 'audio/aac'
  ]
)
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Zugriff auf die Dateien: nur im eigenen Ordner (erster Teil des Pfads = deine Nutzer-Nummer)
create policy "Eigene Dateien lesen" on storage.objects
  for select to authenticated
  using (bucket_id = 'attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "Eigene Dateien hochladen" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "Eigene Dateien löschen" on storage.objects
  for delete to authenticated
  using (bucket_id = 'attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);
