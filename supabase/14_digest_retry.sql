-- ============================================================
-- Teil 14: Morgen-Übersicht mit zweitem Versuch
-- Wird einmal im Supabase "SQL Editor" ausgeführt (nach 13). Die Edge Function "daily-digest" muss in der neuen Fassung
-- veröffentlicht sein (sie schickt nur zwischen 07:30 und 09:30 Uhr deutscher Zeit und gibt den Tag frei, wenn der Versand scheitert).
-- Statt zwei Aufrufen am Tag (05:30 und 06:30 UTC) gibt es jetzt alle 30 Minuten einen Aufruf von 05:00 bis 08:30 UTC.
-- Das deckt Sommer- und Winterzeit ab; die Funktion entscheidet selbst, ob sie senden darf.
-- ============================================================

select cron.unschedule('daily-digest-0530');
select cron.unschedule('daily-digest-0630');

select cron.schedule('daily-digest-retry', '0,30 5-8 * * *', $$select net.http_post(
  url := 'https://tcomtfatamjlwiwwlpgu.supabase.co/functions/v1/daily-digest',
  headers := '{"Content-Type": "application/json"}'::jsonb, body := '{}'::jsonb)$$);
