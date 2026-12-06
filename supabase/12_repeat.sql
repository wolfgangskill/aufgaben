-- ============================================================
-- Teil 12: Wiederkehrende Aufgaben
-- Wird einmal im Supabase "SQL Editor" ausgeführt.
-- repeat_unit = day | week | month | year, repeat_every = alle wie viele Einheiten (1 bis 99).
-- Beim Abhaken legt die App die nächste Aufgabe selbst an (die erledigte verliert die Wiederholung).
-- Eine wiederkehrende Aufgabe braucht ein Fälligkeitsdatum.
-- ============================================================

alter table tasks add column repeat_unit text check (repeat_unit in ('day', 'week', 'month', 'year'));
alter table tasks add column repeat_every smallint check (repeat_every between 1 and 99);
alter table tasks add constraint tasks_repeat_ok
  check ((repeat_unit is null) = (repeat_every is null) and (repeat_unit is null or due_date is not null));
