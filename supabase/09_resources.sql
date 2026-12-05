-- ============================================================
-- Teil 9: Ressourcen (PARA: "Resources") mit Archiv
-- Wird einmal im Supabase "SQL Editor" ausgeführt.
-- Eine Ressource ist eine Wissenssammlung (zum Beispiel "Design-Trends") und gehört zu KEINER Area.
-- Notizen können optional einer Ressource zugeordnet werden (die Notiz selbst behält ihre Pflicht-Area).
-- ============================================================

create table resources (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name        text not null check (length(trim(name)) between 1 and 120),
  description text check (description is null or length(description) <= 500),
  folder      text check (folder is null or length(folder) <= 500),
  archived_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create trigger resources_set_updated_at
  before update on resources
  for each row execute function set_updated_at();

alter table resources enable row level security;

create policy "Eigene Ressourcen" on resources
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on resources from anon;
revoke truncate, references, trigger on resources from authenticated;
grant select, insert, update, delete on resources to authenticated;
grant select, insert, update, delete on resources to service_role;

-- Wird eine Ressource gelöscht, bleiben die Notizen erhalten (nur die Zuordnung entfällt).
alter table notes add column resource_id uuid references resources(id) on delete set null;
create index notes_resource_idx on notes (resource_id) where resource_id is not null;
