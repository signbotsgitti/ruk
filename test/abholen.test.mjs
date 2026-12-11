// Abholung beim Bank-Hub: Anmeldung, Filter auf das RuK-Konto, Verschlüsselung, Marke, Fehler.
import { test } from "node:test";
import assert from "node:assert/strict";
import { freshDb, rpc, tok, blob } from "./_pg.mjs";
import { abholHandler } from "../supabase/functions/_shared/abholen.js";
import { schluesselpaar, importierePrivat, entschluessler } from "../public/lib/hybrid.js";
import { readFileSync } from "node:fs";

const HUB = "https://hub.test/functions/v1/bankhub-lieferung";
const CODE = "bhl_" + "x".repeat(43);
const RUK = { konto_id: "KONTO-RUK", iban: "DE12 7015 0000 0000 0000 15".replace(/ /g, ""), name: "RuK GmbH", bank: "Stadtsparkasse München",
  saldo: { betrag: "60123.45", waehrung: "EUR", art: "CLBD", stichtag: "2026-12-10", abgerufen_am: "2026-12-11T04:23:41.000Z" } };
const PRIVAT = { konto_id: "KONTO-PRIVAT", iban: "DE89370400440532013000", name: "Privat", bank: "Commerzbank", saldo: null };
const umsatz = (lfd, konto, betrag, tag = "2026-12-05") => ({ lfd, id: `u${lfd}-1`, konto_id: konto, iban: "x", buchungstag: tag, valuta: tag,
  betrag, waehrung: "EUR", richtung: betrag.startsWith("-") ? "ausgang" : "eingang", gegenpartei: { name: "Gegen " + lfd, iban: null },
  verwendungszweck: "Zweck " + lfd, buchungsart: null, roh: {} });

function pgliteDb(db) {
  const eins = async (q, p = []) => (await db.query(q, p)).rows[0]?.r ?? null;
  return {
    lesen: () => eins("select public.ruk_dienst_lesen() as r"),
    stapel: (p) => eins("select public.ruk_dienst_stapel($1::jsonb) as r", [JSON.stringify(p)]),
    ende: (p) => eins("select public.ruk_dienst_ende($1::jsonb) as r", [JSON.stringify(p)]),
    rolle: (t) => eins("select public.ruk_dienst_rolle($1) as r", [t]),
  };
}

/** Bank-Hub zum Nachspielen: liefert die Umsätze seitenweise ab Marke. */
function fakeHub(konten, umsaetze, { status = 200, seite = 2 } = {}) {
  const aufrufe = [];
  const fetch = async (url, opt) => {
    const u = new URL(url);
    aufrufe.push({ nach: Number(u.searchParams.get("nach")), code: opt.headers["x-bankhub-code"] });
    if (status !== 200) return new Response(JSON.stringify({ fehler: "kaputt" }), { status });
    const nach = Number(u.searchParams.get("nach"));
    const rest = umsaetze.filter((x) => x.lfd > nach);
    const teil = rest.slice(0, seite);
    return new Response(JSON.stringify({ schnittstelle: "bankhub-lieferung/1", empfaenger: "RuK", stand: "", konten, umsaetze: teil,
      weiter: teil.length ? teil[teil.length - 1].lfd : nach, mehr: rest.length > teil.length }), { status: 200 });
  };
  return { fetch, aufrufe };
}

async function aufbau() {
  const db = await freshDb();
  const paar = await schluesselpaar();
  await db.exec("update public.ruk_konfig set einrichtung_hash = public.ruk_hash('C')");
  await rpc(db, "ruk_api_einrichten", { p_code: "C", p_rolle: "K", p_token: tok("a"), p_schluessel: blob(), p_oeffentlich: paar.oeffentlich, p_privat_enc: blob() });
  const lies = entschluessler(await importierePrivat(paar.privat));
  return { db, lies };
}
const anfrage = (kopf = {}, methode = "POST") => new Request("https://x/functions/v1/ruk-abholen", { method: methode, headers: kopf });

test("Ohne Anmeldung, mit falschem Token oder ohne Code: abgelehnt", async () => {
  const { db } = await aufbau();
  const hub = fakeHub([RUK], []);
  const h = abholHandler({ db: pgliteDb(db), fetch: hub.fetch, hubUrl: HUB, herkunft: [] });
  assert.equal((await h(anfrage())).status, 401);
  assert.equal((await h(anfrage({ "x-ruk-token": tok("b") }))).status, 401);
  assert.equal((await h(anfrage({ "x-ruk-cron": "falsch" }))).status, 401);
  assert.equal((await h(anfrage({}, "GET"))).status, 405);
  const r = await h(anfrage({ "x-ruk-token": tok("a") }));
  assert.equal(r.status, 412);
  assert.match((await r.json()).fehler, /Zugangscode/);
  assert.equal(hub.aufrufe.length, 0);
});

test("Holt seitenweise ab, nur das RuK-Konto, verschlüsselt, Marke rückt vor", async () => {
  const { db, lies } = await aufbau();
  await rpc(db, "ruk_api_bankhub", { p_token: tok("a"), p_hub_code: CODE });
  const liste = [umsatz(3, "KONTO-RUK", "-199.00"), umsatz(4, "KONTO-PRIVAT", "-99.00"), umsatz(5, "KONTO-RUK", "12345.00"), umsatz(7, "KONTO-RUK", "-1500.00")];
  const hub = fakeHub([RUK, PRIVAT], liste);
  const h = abholHandler({ db: pgliteDb(db), fetch: hub.fetch, hubUrl: HUB, herkunft: [] });
  const r = await h(anfrage({ "x-ruk-token": tok("a") }));
  const body = await r.json();
  assert.equal(r.status, 200, JSON.stringify(body));
  assert.equal(body.neu, 3);
  assert.equal(body.verworfen, 1);
  assert.equal(body.wer, "K");
  assert.match(body.hinweis, /1 weiteres Konto/);
  assert.deepEqual(hub.aufrufe.map((a) => a.nach), [0, 4]);           // zwei Seiten
  assert.ok(hub.aufrufe.every((a) => a.code === CODE));

  const l = await rpc(db, "ruk_api_laden", { p_token: tok("a") });
  assert.deepEqual(l.umsaetze.map((u) => u.id), ["u3-1", "u5-1", "u7-1"]);
  const alles = JSON.stringify(l);
  assert.ok(!alles.includes("Gegen 3") && !alles.includes("60123.45"), "nichts im Klartext");
  const u5 = JSON.parse(await lies("ruk-umsatz", l.umsaetze[1].daten));
  assert.equal(u5.betrag, "12345.00");
  const konten = JSON.parse(await lies("ruk-konten", l.konfig.konten_enc));
  assert.deepEqual(konten.map((k) => k.konto_id), ["KONTO-RUK"]);
  assert.equal(konten[0].saldo.betrag, "60123.45");
  assert.equal((await rpc(db, "ruk_dienst_lesen")).marke, 7);

  // zweiter Lauf über den Zeitplan: nichts Neues, beginnt bei der Marke
  const geheim = (await rpc(db, "ruk_dienst_lesen")).cron_geheim;
  const r2 = await h(anfrage({ "x-ruk-cron": geheim }));
  const b2 = await r2.json();
  assert.equal(r2.status, 200);
  assert.equal(b2.neu, 0);
  assert.equal(b2.wer, "zeitplan");
  assert.equal(hub.aufrufe.at(-1).nach, 7);
});

test("Kein Konto mit der Endung: Fehler, nichts gespeichert, Marke bleibt", async () => {
  const { db } = await aufbau();
  await rpc(db, "ruk_api_bankhub", { p_token: tok("a"), p_hub_code: CODE });
  const hub = fakeHub([PRIVAT], [umsatz(3, "KONTO-PRIVAT", "-1.00")]);
  const h = abholHandler({ db: pgliteDb(db), fetch: hub.fetch, hubUrl: HUB, herkunft: [] });
  const r = await h(anfrage({ "x-ruk-token": tok("a") }));
  assert.equal(r.status, 502);
  assert.match((await r.json()).fehler, /Endung 0015/);
  const l = await rpc(db, "ruk_api_laden", { p_token: tok("a") });
  assert.equal(l.umsaetze.length, 0);
  assert.match(l.konfig.abhol_fehler, /Endung 0015/);
  assert.equal((await rpc(db, "ruk_dienst_lesen")).marke, 0);
});

test("Bank-Hub lehnt den Code ab: verständlicher Fehler", async () => {
  const { db } = await aufbau();
  await rpc(db, "ruk_api_bankhub", { p_token: tok("a"), p_hub_code: CODE });
  const h = abholHandler({ db: pgliteDb(db), fetch: fakeHub([RUK], [], { status: 401 }).fetch, hubUrl: HUB, herkunft: [] });
  const r = await h(anfrage({ "x-ruk-token": tok("a") }));
  assert.equal(r.status, 502);
  assert.match((await r.json()).fehler, /lehnt den Zugangscode ab/);
});

test("CORS nur für die eigene Adresse", async () => {
  const { db } = await aufbau();
  const h = abholHandler({ db: pgliteDb(db), fetch: fakeHub([RUK], []).fetch, hubUrl: HUB, herkunft: ["https://signbotsgitti.github.io"] });
  let r = await h(new Request("https://x/", { method: "OPTIONS", headers: { origin: "https://signbotsgitti.github.io" } }));
  assert.equal(r.status, 204);
  assert.equal(r.headers.get("access-control-allow-origin"), "https://signbotsgitti.github.io");
  assert.match(r.headers.get("access-control-allow-headers"), /x-ruk-token/);
  r = await h(new Request("https://x/", { method: "OPTIONS", headers: { origin: "https://boese.example" } }));
  assert.equal(r.headers.get("access-control-allow-origin"), null);
});

test("hybrid.js ist in App und Edge Function gleich (und gleich dem Bank-Hub-Verfahren)", () => {
  const a = readFileSync(new URL("../public/lib/hybrid.js", import.meta.url), "utf8");
  const b = readFileSync(new URL("../supabase/functions/_shared/hybrid.js", import.meta.url), "utf8");
  assert.equal(a, b);
});
