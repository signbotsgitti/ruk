-- =====================================================================
-- RuK – Ausgleich zwischen R und K: Ablage (Stand 1, 2026-12-11)
-- Läuft im Supabase-Projekt der Hausputz-App (dort liegen auch Tragweite und Bank-Hub).
-- Mehrfach ausführbar. Berührt nichts anderes: Alle Namen beginnen mit ruk_.
--
-- Die Datenbank sieht nur Unlesbares:
--   * Alle Einträge der App (Startwerte, Planung, Zuordnungen, Regeln, Protokoll) verschlüsselt die App mit dem
--     Datenschlüssel (AES-256-GCM, Verfahren "v1"). Den Datenschlüssel gibt es in der Datenbank nur verschlüsselt,
--     einmal je Person mit deren Kennwort.
--   * Die Umsätze vom Bank-Hub verschlüsselt die Edge Function ruk-abholen sofort mit dem öffentlichen Schlüssel
--     der App (Verfahren "h1" des Bank-Hubs). Den privaten Schlüssel gibt es nur mit dem Datenschlüssel verschlüsselt.
--   * Im Klartext stehen nur Verwaltungsangaben: wer wann etwas geändert hat, Buchungstag eines Umsatzes,
--     Endung der Kontonummer, Zeitpunkt der letzten Abholung.
--   * Der Zugangscode beim Bank-Hub liegt im Klartext in ruk_konfig: Die Edge Function braucht ihn jeden Morgen
--     ohne Kennwort. Keine Funktion gibt ihn je zurück.
--
-- Zugriff ausschließlich über ruk_api_*-Funktionen (security definer) mit dem Token einer Person.
-- Alle Tabellen haben Row Level Security ohne Policies. ruk_dienst_* sind nur für die Edge Function (Rolle postgres).
--
-- Fehler: PT400 Eingabe, PT401 Kennwort oder Einladung passt nicht, PT403 nicht erlaubt,
--         PT409 inzwischen geändert, PT410 Einladung abgelaufen, PT412 noch nicht eingerichtet, PT413 zu groß.
-- =====================================================================

create table if not exists public.ruk_konfig (
  id               smallint primary key default 1 check (id = 1),
  einrichtung_hash text,                -- SHA-256 des Einrichtungscodes; nach dem Einrichten leer
  oeffentlich      text,                -- öffentlicher Schlüssel der App (RSA-OAEP 3072, SPKI Base64)
  privat_enc       text,                -- privater Schlüssel, verschlüsselt mit dem Datenschlüssel ("v1")
  hub_code         text,                -- Zugangscode beim Bank-Hub (bhl_…), nur für die Edge Function
  hub_code_am      timestamptz,
  hub_code_von     text,
  konto_endung     text not null default '0015' check (konto_endung ~ '^[0-9]{4}$'),
  marke            bigint not null default 0,   -- Marke der Abholstelle (weiter)
  konten_enc       text,                -- Konten mit Kontostand ("h1", Kontext ruk-konten)
  abgeholt_am      timestamptz,
  abhol_fehler     text,
  abhol_hinweis    text,
  cron_geheim      text not null default replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
  eingerichtet_am  timestamptz,
  updated_at       timestamptz not null default now()
);
insert into public.ruk_konfig (id) values (1) on conflict (id) do nothing;

create table if not exists public.ruk_personen (
  rolle                text primary key check (rolle in ('R', 'K')),
  token_hash           text unique,       -- leer: noch kein Kennwort
  schluessel           text,              -- Datenschlüssel, verschlüsselt mit dem Kennwort ("v1", Fach ruk-schluessel)
  einladung_hash       text unique,
  einladung_schluessel text,
  einladung_bis        timestamptz,
  eingeladen_von       text,
  seit                 timestamptz,
  zuletzt              timestamptz
);
insert into public.ruk_personen (rolle) values ('R'), ('K') on conflict (rolle) do nothing;

-- Einträge der App. id = Art + ":" + Kennung, z. B. "einst:start", "serie:…", "posten:…", "zuo:<Umsatz-id>", "regel:…".
create table if not exists public.ruk_eintraege (
  id            text primary key check (id ~ '^[a-z]{1,12}:[A-Za-z0-9_.:-]{1,200}$'),
  inhalt        text not null,
  version       bigint not null default 1,
  geaendert_von text not null,
  geaendert_am  timestamptz not null default now()
);

create table if not exists public.ruk_umsaetze (
  id           text primary key,
  lfd          bigint not null,
  buchungstag  date not null,
  daten        text not null,               -- "h1", Kontext ruk-umsatz
  abgeholt_am  timestamptz not null default now()
);
create index if not exists ruk_umsaetze_tag on public.ruk_umsaetze (buchungstag);

-- Protokoll: nur anhängen. Wer und wann im Klartext, der Inhalt verschlüsselt.
create table if not exists public.ruk_protokoll (
  id     bigint generated always as identity primary key,
  zeit   timestamptz not null default now(),
  rolle  text not null,
  inhalt text not null
);

alter table public.ruk_konfig     enable row level security;
alter table public.ruk_personen   enable row level security;
alter table public.ruk_eintraege  enable row level security;
alter table public.ruk_umsaetze   enable row level security;
alter table public.ruk_protokoll  enable row level security;
revoke all on table public.ruk_konfig, public.ruk_personen, public.ruk_eintraege, public.ruk_umsaetze, public.ruk_protokoll
  from anon, authenticated;

-- ---------------------------------------------------------------- Hilfsfunktionen

create or replace function public.ruk_hash(p text) returns text
language sql immutable set search_path = pg_catalog as $$
  select encode(sha256(convert_to(coalesce(p, ''), 'UTF8')), 'hex')
$$;

create or replace function public.ruk_ist_token(p text) returns boolean
language sql immutable set search_path = pg_catalog as $$ select p is not null and p ~ '^[0-9a-f]{64}$' $$;

create or replace function public.ruk_ist_blob(p text, p_max int default 200000) returns boolean
language sql immutable set search_path = pg_catalog as $$ select p is not null and p ~ '^(v1|h1)\.[A-Za-z0-9+/=]+$' and length(p) <= p_max $$;

-- Prüft das Token einer Person und gibt ihre Rolle zurück. Wirft PT401.
create or replace function public.ruk_pruefe(p_token text) returns text
language plpgsql stable security definer set search_path = public as $$
declare r text;
begin
  if not public.ruk_ist_token(p_token) then raise exception 'Kennwort passt nicht' using errcode = 'PT401'; end if;
  select rolle into r from public.ruk_personen where token_hash = public.ruk_hash(p_token);
  if r is null then raise exception 'Kennwort passt nicht' using errcode = 'PT401'; end if;
  return r;
end $$;

-- ---------------------------------------------------------------- Für die App (ohne Kennwort)

-- Ist die App eingerichtet? Mehr verrät sie ohne Kennwort nicht.
create or replace function public.ruk_api_status() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('eingerichtet', exists (select 1 from public.ruk_personen where token_hash is not null))
$$;

-- Einrichten: nur mit dem Einrichtungscode und nur, solange noch niemand ein Kennwort hat.
create or replace function public.ruk_api_einrichten(p_code text, p_rolle text, p_token text, p_schluessel text,
                                                     p_oeffentlich text, p_privat_enc text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare h text;
begin
  if p_rolle not in ('R', 'K') then raise exception 'Rolle unbekannt' using errcode = 'PT400'; end if;
  if not public.ruk_ist_token(p_token) then raise exception 'Token ungültig' using errcode = 'PT400'; end if;
  if not public.ruk_ist_blob(p_schluessel, 1000) or not public.ruk_ist_blob(p_privat_enc, 10000) then
    raise exception 'Schlüssel ungültig' using errcode = 'PT400';
  end if;
  if p_oeffentlich is null or p_oeffentlich !~ '^[A-Za-z0-9+/=]+$' or length(p_oeffentlich) not between 300 and 1000 then
    raise exception 'Öffentlicher Schlüssel ungültig' using errcode = 'PT400';
  end if;
  perform 1 from public.ruk_konfig where id = 1 for update;
  if exists (select 1 from public.ruk_personen where token_hash is not null) then
    raise exception 'Schon eingerichtet' using errcode = 'PT403';
  end if;
  select einrichtung_hash into h from public.ruk_konfig where id = 1;
  if h is null or p_code is null or h <> public.ruk_hash(p_code) then
    raise exception 'Einrichtungscode passt nicht' using errcode = 'PT401';
  end if;
  update public.ruk_personen set token_hash = public.ruk_hash(p_token), schluessel = p_schluessel,
    seit = now(), zuletzt = now(), einladung_hash = null, einladung_schluessel = null, einladung_bis = null
    where rolle = p_rolle;
  update public.ruk_konfig set oeffentlich = p_oeffentlich, privat_enc = p_privat_enc, einrichtung_hash = null,
    eingerichtet_am = now(), updated_at = now() where id = 1;
  return jsonb_build_object('rolle', p_rolle);
end $$;

-- Einladung lesen (mit dem Token aus dem Einladungscode): liefert den Datenschlüssel, verschlüsselt mit dem Code.
create or replace function public.ruk_api_einladung(p_einladung text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p public.ruk_personen;
begin
  if not public.ruk_ist_token(p_einladung) then raise exception 'Einladung ungültig' using errcode = 'PT401'; end if;
  select * into p from public.ruk_personen where einladung_hash = public.ruk_hash(p_einladung);
  if not found then raise exception 'Einladung ungültig' using errcode = 'PT401'; end if;
  if p.einladung_bis < now() then raise exception 'Einladung abgelaufen' using errcode = 'PT410'; end if;
  return jsonb_build_object('rolle', p.rolle, 'schluessel', p.einladung_schluessel, 'bis', p.einladung_bis,
                            'von', p.eingeladen_von);
end $$;

-- Einladung annehmen: neues Kennwort (Token) und Datenschlüssel, verschlüsselt mit dem neuen Kennwort.
-- Ein früheres Kennwort dieser Person gilt danach nicht mehr.
create or replace function public.ruk_api_einladung_annehmen(p_einladung text, p_token text, p_schluessel text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.ruk_personen;
begin
  if not public.ruk_ist_token(p_einladung) then raise exception 'Einladung ungültig' using errcode = 'PT401'; end if;
  if not public.ruk_ist_token(p_token) then raise exception 'Token ungültig' using errcode = 'PT400'; end if;
  if not public.ruk_ist_blob(p_schluessel, 1000) then raise exception 'Schlüssel ungültig' using errcode = 'PT400'; end if;
  select * into p from public.ruk_personen where einladung_hash = public.ruk_hash(p_einladung) for update;
  if not found then raise exception 'Einladung ungültig' using errcode = 'PT401'; end if;
  if p.einladung_bis < now() then raise exception 'Einladung abgelaufen' using errcode = 'PT410'; end if;
  if exists (select 1 from public.ruk_personen where token_hash = public.ruk_hash(p_token)) then
    raise exception 'Token schon vergeben' using errcode = 'PT400';
  end if;
  update public.ruk_personen set token_hash = public.ruk_hash(p_token), schluessel = p_schluessel,
    einladung_hash = null, einladung_schluessel = null, einladung_bis = null, seit = now(), zuletzt = now()
    where rolle = p.rolle;
  return jsonb_build_object('rolle', p.rolle);
end $$;

-- ---------------------------------------------------------------- Für die App (mit Kennwort)

-- Alles laden: eigene Rolle und Schlüssel, Personen, Verwaltungsangaben, Einträge, Umsätze, Protokoll.
create or replace function public.ruk_api_laden(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ich text; k public.ruk_konfig; r jsonb;
begin
  ich := public.ruk_pruefe(p_token);
  update public.ruk_personen set zuletzt = now() where rolle = ich;
  select * into k from public.ruk_konfig where id = 1;
  select jsonb_build_object(
    'rolle', ich,
    'schluessel', (select schluessel from public.ruk_personen where rolle = ich),
    'jetzt', now(),
    'personen', (select coalesce(jsonb_agg(jsonb_build_object(
        'rolle', rolle, 'aktiv', token_hash is not null, 'seit', seit, 'zuletzt', zuletzt,
        'einladung_bis', case when einladung_hash is not null then einladung_bis end,
        'eingeladen_von', eingeladen_von) order by rolle), '[]'::jsonb) from public.ruk_personen),
    'konfig', jsonb_build_object(
        'oeffentlich', k.oeffentlich, 'privat_enc', k.privat_enc, 'konto_endung', k.konto_endung,
        'hub_code_gesetzt', k.hub_code is not null, 'hub_code_am', k.hub_code_am, 'hub_code_von', k.hub_code_von,
        'konten_enc', k.konten_enc, 'abgeholt_am', k.abgeholt_am, 'abhol_fehler', k.abhol_fehler,
        'abhol_hinweis', k.abhol_hinweis, 'eingerichtet_am', k.eingerichtet_am),
    'eintraege', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'inhalt', inhalt, 'version', version,
        'von', geaendert_von, 'am', geaendert_am) order by id), '[]'::jsonb) from public.ruk_eintraege),
    'umsaetze', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'lfd', lfd, 'tag', buchungstag, 'daten', daten)
        order by buchungstag, lfd), '[]'::jsonb) from public.ruk_umsaetze),
    'protokoll', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'zeit', zeit, 'rolle', rolle, 'inhalt', inhalt)
        order by id desc), '[]'::jsonb)
        from (select * from public.ruk_protokoll order by id desc limit 500) x)
  ) into r;
  return r;
end $$;

-- Einträge schreiben, alles oder nichts. p_aenderungen: [{id, inhalt, version}]
--   version = Stand, den die App kennt (0: neu anlegen). inhalt = null: löschen.
-- Passt ein Stand nicht mehr (jemand anderes war schneller), wird nichts geschrieben: PT409, Detail = id.
create or replace function public.ruk_api_speichern(p_token text, p_aenderungen jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ich text; a jsonb; v_id text; v_inhalt text; v_version bigint; cur bigint; neu jsonb := '[]'::jsonb;
begin
  ich := public.ruk_pruefe(p_token);
  if p_aenderungen is null or jsonb_typeof(p_aenderungen) <> 'array' then
    raise exception 'Änderungen fehlen' using errcode = 'PT400';
  end if;
  if jsonb_array_length(p_aenderungen) > 2000 then raise exception 'Zu viele Änderungen' using errcode = 'PT413'; end if;
  for a in select * from jsonb_array_elements(p_aenderungen) loop
    v_id := a->>'id';
    v_inhalt := a->>'inhalt';
    v_version := coalesce((a->>'version')::bigint, -1);
    if v_id is null or v_id !~ '^[a-z]{1,12}:[A-Za-z0-9_.:-]{1,200}$' then
      raise exception 'Kennung ungültig' using errcode = 'PT400';
    end if;
    if v_inhalt is not null and not public.ruk_ist_blob(v_inhalt) then
      raise exception 'Inhalt ungültig' using errcode = 'PT400', detail = v_id;
    end if;
    select version into cur from public.ruk_eintraege where id = v_id for update;
    if coalesce(cur, 0) <> v_version then
      raise exception 'Inzwischen geändert' using errcode = 'PT409', detail = v_id;
    end if;
    if v_inhalt is null then
      delete from public.ruk_eintraege where id = v_id;
      neu := neu || jsonb_build_object('id', v_id, 'version', 0);
    elsif cur is null then
      insert into public.ruk_eintraege (id, inhalt, version, geaendert_von) values (v_id, v_inhalt, 1, ich);
      neu := neu || jsonb_build_object('id', v_id, 'version', 1);
    else
      update public.ruk_eintraege set inhalt = v_inhalt, version = cur + 1, geaendert_von = ich, geaendert_am = now()
        where id = v_id;
      neu := neu || jsonb_build_object('id', v_id, 'version', cur + 1);
    end if;
  end loop;
  return jsonb_build_object('versionen', neu, 'von', ich, 'am', now());
end $$;

-- Protokoll: nur anhängen (Inhalt verschlüsselt). Löschen oder Ändern gibt es nicht.
create or replace function public.ruk_api_protokoll(p_token text, p_inhalt text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ich text; n bigint;
begin
  ich := public.ruk_pruefe(p_token);
  if not public.ruk_ist_blob(p_inhalt, 20000) then raise exception 'Inhalt ungültig' using errcode = 'PT400'; end if;
  insert into public.ruk_protokoll (rolle, inhalt) values (ich, p_inhalt) returning id into n;
  return jsonb_build_object('id', n);
end $$;

-- Die andere Person (oder sich selbst auf neuem Weg) einladen: Datenschlüssel, verschlüsselt mit dem Einladungscode.
-- Gilt 7 Tage. Ein bestehendes Kennwort der Person gilt weiter, bis die Einladung angenommen ist.
create or replace function public.ruk_api_einladen(p_token text, p_rolle text, p_einladung text, p_schluessel text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ich text; bis timestamptz := now() + interval '7 days';
begin
  ich := public.ruk_pruefe(p_token);
  if p_rolle not in ('R', 'K') then raise exception 'Rolle unbekannt' using errcode = 'PT400'; end if;
  if p_rolle = ich then raise exception 'Sich selbst einladen geht nicht' using errcode = 'PT403'; end if;
  if not public.ruk_ist_token(p_einladung) then raise exception 'Einladung ungültig' using errcode = 'PT400'; end if;
  if not public.ruk_ist_blob(p_schluessel, 1000) then raise exception 'Schlüssel ungültig' using errcode = 'PT400'; end if;
  update public.ruk_personen set einladung_hash = public.ruk_hash(p_einladung), einladung_schluessel = p_schluessel,
    einladung_bis = bis, eingeladen_von = ich where rolle = p_rolle;
  return jsonb_build_object('rolle', p_rolle, 'bis', bis);
end $$;

-- Offene Einladung zurückziehen.
create or replace function public.ruk_api_einladung_zurueck(p_token text, p_rolle text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ich text;
begin
  ich := public.ruk_pruefe(p_token);
  if p_rolle not in ('R', 'K') or p_rolle = ich then raise exception 'Nicht erlaubt' using errcode = 'PT403'; end if;
  update public.ruk_personen set einladung_hash = null, einladung_schluessel = null, einladung_bis = null
    where rolle = p_rolle;
  return jsonb_build_object('ok', true);
end $$;

-- Bank-Hub: Zugangscode und/oder Endung der Kontonummer setzen. Der Code wird nie zurückgegeben.
-- Neuer Code (= neuer Empfänger im Bank-Hub) oder andere Kontoendung: die Marke beginnt wieder bei 0
-- (doppelte Umsätze fängt die id ab).
create or replace function public.ruk_api_bankhub(p_token text, p_hub_code text default null, p_konto_endung text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ich text;
begin
  ich := public.ruk_pruefe(p_token);
  if p_hub_code is not null and p_hub_code !~ '^bhl_[A-Za-z0-9_-]{43}$' then
    raise exception 'Zugangscode hat das falsche Format (bhl_ und 43 Zeichen)' using errcode = 'PT400';
  end if;
  if p_konto_endung is not null and p_konto_endung !~ '^[0-9]{4}$' then
    raise exception 'Endung der Kontonummer: genau vier Ziffern' using errcode = 'PT400';
  end if;
  update public.ruk_konfig set
    hub_code     = coalesce(p_hub_code, hub_code),
    hub_code_am  = case when p_hub_code is not null then now() else hub_code_am end,
    hub_code_von = case when p_hub_code is not null then ich else hub_code_von end,
    -- neuer Code (neuer Empfänger) oder anderes Konto: von vorn abholen, sonst fehlten Umsätze
    marke        = case when p_hub_code is not null or (p_konto_endung is not null and p_konto_endung <> konto_endung)
                        then 0 else marke end,
    konto_endung = coalesce(p_konto_endung, konto_endung),
    abhol_fehler = case when p_hub_code is not null then null else abhol_fehler end,
    updated_at   = now()
    where id = 1;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- Für die Edge Function ruk-abholen (nur postgres)

create or replace function public.ruk_dienst_lesen() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('hub_code', hub_code, 'oeffentlich', oeffentlich, 'marke', marke,
                            'konto_endung', konto_endung, 'cron_geheim', cron_geheim)
  from public.ruk_konfig where id = 1
$$;

-- p: {umsaetze: [{id, lfd, tag, daten}], marke}  – speichert einen Stapel und rückt die Marke vor.
create or replace function public.ruk_dienst_stapel(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  with neu as (
    insert into public.ruk_umsaetze (id, lfd, buchungstag, daten)
    select u->>'id', (u->>'lfd')::bigint, (u->>'tag')::date, u->>'daten'
    from jsonb_array_elements(coalesce(p->'umsaetze', '[]'::jsonb)) u
    on conflict (id) do nothing
    returning 1)
  select count(*) into n from neu;
  if p ? 'marke' then
    update public.ruk_konfig set marke = greatest(marke, (p->>'marke')::bigint), updated_at = now() where id = 1;
  end if;
  return jsonb_build_object('neu', n);
end $$;

-- p: {konten_enc, fehler, hinweis} – Abschluss einer Abholung (mit oder ohne Fehler).
create or replace function public.ruk_dienst_ende(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  update public.ruk_konfig set
    konten_enc    = case when p->>'fehler' is null then coalesce(p->>'konten_enc', konten_enc) else konten_enc end,
    abgeholt_am   = case when p->>'fehler' is null then now() else abgeholt_am end,
    abhol_fehler  = p->>'fehler',
    abhol_hinweis = case when p->>'fehler' is null then p->>'hinweis' else abhol_hinweis end,
    updated_at    = now()
    where id = 1;
  return jsonb_build_object('ok', true);
end $$;

-- Rolle zum Token (für Aufrufe aus der App), null wenn unbekannt.
create or replace function public.ruk_dienst_rolle(p_token text) returns text
language sql stable security definer set search_path = public as $$
  select rolle from public.ruk_personen where public.ruk_ist_token(p_token) and token_hash = public.ruk_hash(p_token)
$$;

-- ---------------------------------------------------------------- Rechte

revoke execute on function public.ruk_pruefe(text) from public, anon, authenticated;
revoke execute on function public.ruk_dienst_lesen() from public, anon, authenticated;
revoke execute on function public.ruk_dienst_stapel(jsonb) from public, anon, authenticated;
revoke execute on function public.ruk_dienst_ende(jsonb) from public, anon, authenticated;
revoke execute on function public.ruk_dienst_rolle(text) from public, anon, authenticated;

grant execute on function public.ruk_api_status() to anon, authenticated;
grant execute on function public.ruk_api_einrichten(text, text, text, text, text, text) to anon, authenticated;
grant execute on function public.ruk_api_einladung(text) to anon, authenticated;
grant execute on function public.ruk_api_einladung_annehmen(text, text, text) to anon, authenticated;
grant execute on function public.ruk_api_laden(text) to anon, authenticated;
grant execute on function public.ruk_api_speichern(text, jsonb) to anon, authenticated;
grant execute on function public.ruk_api_protokoll(text, text) to anon, authenticated;
grant execute on function public.ruk_api_einladen(text, text, text, text) to anon, authenticated;
grant execute on function public.ruk_api_einladung_zurueck(text, text) to anon, authenticated;
grant execute on function public.ruk_api_bankhub(text, text, text) to anon, authenticated;
