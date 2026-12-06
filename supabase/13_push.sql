-- ============================================================
-- Teil 13: Morgen-Übersicht als Mitteilung (Web-Push) um 07:30 Uhr deutscher Zeit
-- Wird einmal im Supabase "SQL Editor" ausgeführt. Die Edge Function "daily-digest" muss vorhanden sein.
-- push_subscriptions: ein Eintrag je Gerät, das Mitteilungen erlaubt hat (legt die App an).
-- push_log: merkt sich, für welchen Tag die Übersicht schon verschickt wurde (nie doppelt).
-- Der Zeitplan ruft die Funktion zweimal täglich auf (05:30 und 06:30 UTC); die Funktion schickt nur,
-- wenn es in Deutschland gerade 07 Uhr ist. So stimmt es im Sommer und im Winter.
-- ============================================================

create table push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  device     text check (device is null or length(device) <= 200),
  created_at timestamptz not null default now()
);

alter table push_subscriptions enable row level security;

create policy "Eigene Geräte" on push_subscriptions
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on push_subscriptions from anon;
revoke truncate, references, trigger on push_subscriptions from authenticated;
grant select, insert, update, delete on push_subscriptions to authenticated;
grant select, insert, update, delete on push_subscriptions to service_role;

create table push_log (
  user_id uuid not null references auth.users(id) on delete cascade,
  day     date not null,
  primary key (user_id, day)
);

alter table push_log enable row level security;   -- keine Regel: nur die Funktion (service_role) darf zugreifen
revoke all on push_log from anon, authenticated;
grant select, insert, delete on push_log to service_role;

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule('daily-digest-0530', '30 5 * * *', $$select net.http_post(
  url := 'https://tcomtfatamjlwiwwlpgu.supabase.co/functions/v1/daily-digest',
  headers := '{"Content-Type": "application/json"}'::jsonb, body := '{}'::jsonb)$$);
select cron.schedule('daily-digest-0630', '30 6 * * *', $$select net.http_post(
  url := 'https://tcomtfatamjlwiwwlpgu.supabase.co/functions/v1/daily-digest',
  headers := '{"Content-Type": "application/json"}'::jsonb, body := '{}'::jsonb)$$);
