-- ============================================================
-- Teil 5: Verknüpfung Notiz <-> Aufgabe
--   Eine Notiz kann mit mehreren Aufgaben verbunden sein und eine Aufgabe mit mehreren Notizen.
--   Wird eines von beiden gelöscht, verschwindet nur die Verknüpfung, nie das andere.
-- Wird einmal im Supabase "SQL Editor" ausgeführt (nach 01 bis 05).
-- ============================================================

create table note_tasks (
  note_id    uuid not null references notes(id) on delete cascade,
  task_id    uuid not null references tasks(id) on delete cascade,
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (note_id, task_id)
);
create index note_tasks_task_idx on note_tasks (task_id);

alter table note_tasks enable row level security;

create policy "Eigene Verknüpfungen" on note_tasks
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Rechte: so wenig wie nötig (Supabase vergibt von selbst mehr, das entziehen wir wieder)
revoke all on note_tasks from anon;
grant select, insert, delete on note_tasks to authenticated;
revoke truncate, references, trigger on note_tasks from authenticated;
grant select, insert, update, delete on note_tasks to service_role;
