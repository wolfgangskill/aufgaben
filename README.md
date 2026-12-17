# Aufgaben-App

Persönliche Aufgabenliste und Notizen als Web-App (PWA). Jede Aufgabe und jede Notiz gehört zu genau einer Area.

- `docs/` – die Web-App (reines HTML/CSS/JavaScript, ohne Build). Wird über GitHub Pages ausgeliefert.
- `supabase/01_schema.sql` – Datenbank-Tabellen für Areas und Aufgaben samt Zugriffsregeln (Supabase / PostgreSQL).
- `supabase/02_notes.sql` – Tabelle für Notizen (nach 01 ausführen).
- `supabase/03_search.sql` – Suche über Aufgaben und Notizen (deutscher Wortstamm plus Wortteil).
- `supabase/04_tags.sql` – Tags für Aufgaben und Notizen, Suche kennt Tags.
- `supabase/05_pin.sql` – Notizen anheften.
- `supabase/06_links.sql` – Verknüpfung zwischen Notizen und Aufgaben.
- `supabase/07_attachments.sql` – Anhänge und Bilder bei Notizen (privater Speicher, 20 MB je Datei).
- `supabase/08_projects.sql` – Projekte (PARA) mit Archiv; Aufgaben und Notizen können einem Projekt zugeordnet werden.
- `supabase/09_resources.sql` – Ressourcen (PARA) mit Archiv, ohne Area; Notizen können einer Ressource zugeordnet werden.
- `supabase/10_task_details.sql` – Details an Aufgaben (mehrzeiliger Text), Suche findet sie mit.
- `supabase/11_area_or_resource.sql` – Jede Aufgabe und Notiz gehört zu genau einer Area ODER einer Ressource (Prüfregel in der Datenbank).
- `supabase/12_repeat.sql` – Wiederkehrende Aufgaben (Spalten `repeat_unit`, `repeat_every`).
- `supabase/13_push.sql` – Morgen-Übersicht als Mitteilung (Tabellen `push_subscriptions`, `push_log`, Zeitplan 07:30 deutsche Zeit). Dazu die Edge Function `daily-digest` und die Secrets `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`.
- `supabase/14_digest_retry.sql` – Zeitplan der Morgen-Übersicht: alle 30 Minuten von 05:00 bis 08:30 UTC; die Funktion `daily-digest` sendet nur zwischen 07:30 und 09:30 deutscher Zeit und versucht es bei einem Fehler erneut.
- `supabase/15_next_task.sql` – Spalte `next_task_id`: beim Abhaken einer wiederkehrenden Aufgabe merkt sich die erledigte die neu angelegte nächste; beim Wiedereröffnen fragt die App, ob die nächste entfernt werden soll (keine Doppelten).
- `supabase/functions/capture/` – kleine Funktion für die Schnellerfassung (Kurzbefehle). Ohne Angabe einer Area landet der Eintrag in der Ausweich-Area „Unsortiert“ (wird bei Bedarf angelegt); eine unbekannte Area gibt weiter einen Fehler.

Die App hat unten in der Seitenleiste den Knopf „💾 Sichern“: er speichert alle Daten als eine JSON-Datei auf dem Gerät (`aufgaben-sicherung-*.json`, steht in `.gitignore`). Hochgeladene Dateien sind nicht enthalten.

Die Daten liegen in einer privaten Supabase-Datenbank hinter einer Anmeldung.
In diesem Repository stehen keine Geheimnisse. Der öffentliche Schlüssel in `docs/config.js`
ist für den Einsatz im Browser gedacht.

Lokal starten: `python3 -m http.server 8080 --directory docs` und dann `http://localhost:8080` öffnen.
