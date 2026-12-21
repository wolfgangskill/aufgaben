-- ============================================================
-- Teil 16: Nachmittags-Erinnerung (überfällige und dringende Aufgaben)
-- Wird einmal im Supabase "SQL Editor" ausgeführt (nach 14). Die Edge Function "daily-digest" muss in der neuen Fassung
-- (mit mode "reminder") veröffentlicht sein.
-- Ein Aufruf zu jeder vollen Stunde von 12:00 bis 19:00 UTC. Die Funktion schickt nur, wenn es in Deutschland 16, 18 oder 20 Uhr ist
-- (Sommer- und Winterzeit stimmen automatisch) und mindestens eine Aufgabe überfällig oder "Dringend" ist.
-- ============================================================

select cron.schedule('reminder-afternoon', '0 12-19 * * *', $$select net.http_post(
  url := 'https://tcomtfatamjlwiwwlpgu.supabase.co/functions/v1/daily-digest',
  headers := '{"Content-Type": "application/json"}'::jsonb, body := '{"mode": "reminder"}'::jsonb)$$);
