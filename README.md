# RuK – Ausgleich zwischen R und K

Installierbare App fürs Handy (PWA) für die kleine GmbH von R und K: Einmal im Jahr kommt eine Provision, beide
entnehmen über das Jahr (Gehalt, Käufe, Raten). Die App ordnet die Kontoumsätze den Partnern zu, rechnet den Ausgleich
über die Jahre fort und plant, wie künftige Provisionen verteilt werden – nach dem Muster der Excel „Aufstellung RuK“.

- **App:** https://signbotsgitti.github.io/ruk/
- **Kontoumsätze:** kommen aus dem [Bank-Hub](https://github.com/signbotsgitti/bankhub) über dessen Abholstelle
  `bankhub-lieferung` (Empfänger „RuK“, nur das Konto mit der Endung 0015).
- **Daten:** Supabase-Projekt der Hausputz-/Portfolio-App, alle Namen beginnen mit `ruk_`. Alles verschlüsselt.

## So rechnet die App

| Begriff | Bedeutung |
|---|---|
| Einnahme | Geld kommt herein (Provision). Erhöht die Kasse. |
| Gemeinsame Kosten | Gehen vor der Verteilung ab, zählen für niemanden. |
| Entnahme R / K | Alles, was einem Partner zugerechnet wird (Gehalt brutto, Käufe, Raten, Versicherung …). |
| Zählt nicht | Bankbuchung ohne Wirkung (z. B. schon in den Startwerten enthalten). |
| Ausgleich | Summe der Entnahmen R minus Summe der Entnahmen K (abzüglich Startguthaben), fortgeschrieben über alle Jahre. |
| Anteil eines Jahres | Was nach den gemeinsamen Kosten von den Einnahmen bleibt, je zur Hälfte, plus/minus Ausgleich des Rückstands aus dem Vorjahr. |

**Plan gegen Ist** (Stichtag „Bankdaten ab“, eingestellt in den Startwerten):

- Plan-Posten **vor** dem Stichtag gelten als geschehen (wie bisher in der Excel).
- **Ab** dem Stichtag zählen die zugeordneten Bankbuchungen. Ein Plan-Posten zählt, solange er aussteht (laufender
  Monat und Vormonat); danach steht er unter „nicht im Konto gefunden“ und zählt nicht mehr.
- Ist eine Buchung mit einem Plan-Posten **verknüpft**, zählt die Buchung; vom Plan zählt nur der Rest (z. B. Lohnsteuer,
  die im Folgemonat abgeht), längstens bis Ende des Folgemonats.
- „erledigt“ zählt den Planbetrag ohne Bankbuchung; „entfällt“ zählt gar nicht.
- Einmalige Posten mit „nur Jahr bekannt“: erledigt = Jahresanfang, geplant = spätestens Jahresende.

- Buchungen lassen sich auch mit Posten verknüpfen, die auf „erledigt“ stehen (z. B. aus der Excel übernommene Käufe):
  Die Buchung ersetzt dann den Planbetrag. Die App schlägt den freien Posten mit dem nächsten Betrag vor.

Die Markierung „mindert Gewinn“ je Posten ergibt eine grobe Gewinnschätzung je Jahr. Kein Steuerrat.

**Kasse gegen Kontostand:** Die Übersicht vergleicht die Kasse laut App mit dem Kontostand laut Bank und zerlegt eine
Differenz (Startwerte gegen Konto am Vortag von „Bankdaten ab“, offene Buchungen, „zählt nicht“, „erledigt“ ohne
Buchung). Ein Knopf gleicht den Kassen-Startwert an den Kontostand an (doppelte Nachfrage, Protokoll).

**Sicherung:** „Sicherung herunterladen“ speichert Startwerte, Planung, Regeln und Zuordnungen als lesbares JSON
(`ruk-sicherung/1`). Dieselbe Datei unter „Importieren oder wiederherstellen“ setzt genau diese Teile auf den Stand der
Sicherung zurück; Bankbuchungen und Protokoll bleiben. Startdaten (`ruk-import/1`) werden dagegen hinzugefügt.

## Sicherheit

- **Zwei Zugänge, ein Datenschlüssel.** R und K haben je ein eigenes Kennwort (20 Zeichen, von der App erzeugt).
  Daraus entstehen ein Token für die Datenbank und eine Hülle für den gemeinsamen Datenschlüssel (AES-256-GCM). Den
  Datenschlüssel gibt es in der Datenbank nur zweimal verschlüsselt: mit dem Kennwort von R und mit dem von K.
- **Einladung:** Wer angemeldet ist, erzeugt einen Link mit Einladungscode (7 Tage gültig). Der Code verschlüsselt eine
  Kopie des Datenschlüssels; beim Annehmen entsteht das eigene Kennwort. Kennwort vergessen → neu einladen lassen.
  Verlieren beide ihr Kennwort, sind die Daten nicht mehr lesbar.
- **Bankumsätze:** Die Edge Function `ruk-abholen` verschlüsselt jeden Umsatz sofort mit dem öffentlichen Schlüssel der
  App (Verfahren `h1` des Bank-Hubs). Den privaten Schlüssel gibt es nur mit dem Datenschlüssel verschlüsselt.
  Übernommen wird nur das Konto mit der eingestellten Endung; weitere Konten verwirft die Function.
- **Zugangscode beim Bank-Hub:** liegt im Klartext in `ruk_konfig` (die Function braucht ihn jeden Morgen ohne Kennwort),
  keine Funktion gibt ihn zurück.
- Tabellen mit Row Level Security ohne Policies; Zugriff nur über `ruk_api_*` (security definer, mit Token).
  `ruk_dienst_*` nur für die Edge Function.
- Jeder Eintrag ist an seine Kennung gebunden (Zusatzdaten der Verschlüsselung). Startwerte und Einnahmen ändern nur mit
  doppelter Nachfrage; diese Änderungen, Einladungen und Löschungen stehen im Protokoll (nur anhängen).
- Im Repository stehen keine Zahlen der Firma. Die Startdaten kommen als Importdatei in die App.

## Aufbau

| Teil | Datei |
|---|---|
| Datenbank | `supabase/2026-12-11-ruk-schema.sql` (mehrfach ausführbar) |
| Zeitplan | `supabase/2026-12-11-ruk-zeitplan.sql` – täglich 05:47 UTC, eine gute Stunde nach dem Bank-Hub |
| Edge Function | `supabase/functions/ruk-abholen` – Logik in `_shared/abholen.js` |
| App | `public/` – `app.js` (Steuerung), `ansichten.js`, `lib/rechnung.js` (Rechenkern), `lib/daten.js`, `lib/schluessel.js`, `lib/hybrid.js` (Kopie aus dem Bank-Hub) |
| Tests | `npm test` – Datenbank auf PGlite, Rechenkern, Abholung mit nachgebautem Bank-Hub, Verschlüsselung |
| Dev-Server | `npm run dev` – App mit PGlite und erfundenen Buchungen, Einrichtungscode `DEV-CODE` |

## Einrichten

1. Datenbank: `supabase/2026-12-11-ruk-schema.sql` und `…-zeitplan.sql` im SQL-Editor ausführen.
2. Einrichtungscode setzen (einmalig, nur der Hash wird gespeichert):
   `update public.ruk_konfig set einrichtung_hash = public.ruk_hash('<Code>');`
3. Edge Function `ruk-abholen` einspielen (`verify_jwt = false`, die Function prüft selbst).
4. GitHub Pages: Settings → Pages → Source „GitHub Actions“. Jeder Push auf `main` testet und veröffentlicht.
5. App öffnen → Einrichtungscode, Rolle K → Kennwort sicher ablegen → Startdaten importieren.
6. Bank-Hub: Empfänger „RuK“ anlegen, **nur** das Konto …0015 wählen, Zugangscode in der App unter
   Einstellungen → Bank-Hub eintragen.
7. R einladen (Einstellungen → Zugänge).

Optional spielt der Workflow auch Datenbank und Edge Function ein, wenn das Repository das Secret
`SUPABASE_ACCESS_TOKEN` hat.
