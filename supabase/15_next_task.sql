-- ============================================================
-- Teil 15: Wiederholungs-Aufgaben ohne Doppelte beim Wiedereröffnen
-- Wird einmal im Supabase "SQL Editor" ausgeführt (nach 12).
-- next_task_id: Beim Abhaken einer wiederkehrenden Aufgabe merkt sich die erledigte Aufgabe, welche die neu angelegte
-- nächste ist. Öffnet man die erledigte wieder, kann die App die nächste entfernen, damit nichts doppelt ist.
-- Wird die nächste Aufgabe gelöscht, wird die Verknüpfung von selbst leer.
-- ============================================================

alter table tasks add column next_task_id uuid references tasks(id) on delete set null;
