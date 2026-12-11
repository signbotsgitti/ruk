-- =====================================================================
-- RuK – tägliche Abholung beim Bank-Hub (Stand 1, 2026-12-11). Mehrfach ausführbar.
-- Ruft jeden Morgen um 05:47 UTC (06:47 Uhr Winterzeit, 07:47 Uhr Sommerzeit) die Edge Function ruk-abholen auf,
-- also gut eine Stunde nach dem Abruf des Bank-Hubs (04:23 UTC). Das Geheimnis für die Kopfzeile liest der Auftrag
-- erst beim Lauf aus ruk_konfig; im Auftrag selbst steht es nicht.
-- Setzt das RuK-Schema voraus (2026-12-11-ruk-schema.sql).
-- =====================================================================
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'ruk-abholen',
  '47 5 * * *',
  $auftrag$
  select net.http_post(
    url := 'https://onxycnqqpagczkeucfmn.supabase.co/functions/v1/ruk-abholen',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-ruk-cron', (select cron_geheim from public.ruk_konfig where id = 1)),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000)
  $auftrag$
);
