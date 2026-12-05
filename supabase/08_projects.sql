-- ============================================================
-- Teil 8: Projekte (PARA: "Projects") mit Archiv
-- Wird einmal im Supabase "SQL Editor" ausgeführt.
-- Ein Projekt gehört zu genau einer Area. Aufgaben und Notizen können optional einem Projekt zugeordnet werden.
-- Archivieren = archived_at ist gesetzt (das Projekt verschwindet aus der Liste "Aktiv", bleibt aber erhalten).
-- ============================================================

create table projects (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  area_id     uuid not null references areas(id) on delete restrict,
  name        text not null check (length(trim(name)) between 1 and 120),
  goal        text check (goal is null or length(goal) <= 500),
  due_date    date,
  folder      text check (folder is null or length(folder) <= 500),
  archived_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index projects_area_idx on projects (area_id);

create trigger projects_set_updated_at
  before update on projects
  for each row execute function set_updated_at();

alter table projects enable row level security;

create policy "Eigene Projekte" on projects
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Nur die nötigen Rechte (Supabase vergibt sonst zusätzliche automatisch).
revoke all on projects from anon;
revoke truncate, references, trigger on projects from authenticated;
grant select, insert, update, delete on projects to authenticated;
grant select, insert, update, delete on projects to service_role;

-- Verbindung von Aufgaben und Notizen zum Projekt.
-- Wird ein Projekt gelöscht, bleiben Aufgaben und Notizen erhalten (nur die Zuordnung entfällt).
alter table tasks add column project_id uuid references projects(id) on delete set null;
alter table notes add column project_id uuid references projects(id) on delete set null;

create index tasks_project_idx on tasks (project_id) where project_id is not null;
create index notes_project_idx on notes (project_id) where project_id is not null;
