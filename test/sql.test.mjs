// Datenbank: Einrichten, Anmelden, Einladen, Speichern mit Versionsprüfung, Protokoll, Bank-Hub, Rechte.
import { test } from "node:test";
import assert from "node:assert/strict";
import { freshDb, rpc, tok, blob, OEFF } from "./_pg.mjs";

async function eingerichtet() {
  const db = await freshDb();
  await db.exec("update public.ruk_konfig set einrichtung_hash = public.ruk_hash('CODE-123')");
  await rpc(db, "ruk_api_einrichten", { p_code: "CODE-123", p_rolle: "K", p_token: tok("a"), p_schluessel: blob("dk-K"),
    p_oeffentlich: OEFF, p_privat_enc: blob("privat") });
  return db;
}
const fehler = async (p, status) => {
  await assert.rejects(p, (e) => { assert.equal(e.status, status, e.message); return true; });
};

test("Einrichten nur mit Code und nur einmal", async () => {
  const db = await freshDb();
  assert.deepEqual(await rpc(db, "ruk_api_status"), { eingerichtet: false });
  const args = { p_rolle: "K", p_token: tok("a"), p_schluessel: blob(), p_oeffentlich: OEFF, p_privat_enc: blob() };
  await fehler(rpc(db, "ruk_api_einrichten", { p_code: "egal", ...args }), 401);     // noch kein Code hinterlegt
  await db.exec("update public.ruk_konfig set einrichtung_hash = public.ruk_hash('CODE-123')");
  await fehler(rpc(db, "ruk_api_einrichten", { p_code: "falsch", ...args }), 401);
  await fehler(rpc(db, "ruk_api_einrichten", { p_code: "CODE-123", ...args, p_rolle: "X" }), 400);
  assert.deepEqual(await rpc(db, "ruk_api_einrichten", { p_code: "CODE-123", ...args }), { rolle: "K" });
  assert.deepEqual(await rpc(db, "ruk_api_status"), { eingerichtet: true });
  await fehler(rpc(db, "ruk_api_einrichten", { p_code: "CODE-123", ...args, p_rolle: "R", p_token: tok("b") }), 403);
  const k = (await db.query("select einrichtung_hash, oeffentlich from public.ruk_konfig")).rows[0];
  assert.equal(k.einrichtung_hash, null);
  assert.equal(k.oeffentlich, OEFF);
});

test("Laden mit Token, falsches Token abgelehnt", async () => {
  const db = await eingerichtet();
  const r = await rpc(db, "ruk_api_laden", { p_token: tok("a") });
  assert.equal(r.rolle, "K");
  assert.equal(r.schluessel, blob("dk-K"));
  assert.equal(r.konfig.oeffentlich, OEFF);
  assert.equal(r.konfig.konto_endung, "0015");
  assert.equal(r.konfig.hub_code_gesetzt, false);
  assert.deepEqual(r.personen.map((p) => [p.rolle, p.aktiv]), [["K", true], ["R", false]]);
  assert.deepEqual(r.eintraege, []);
  await fehler(rpc(db, "ruk_api_laden", { p_token: tok("b") }), 401);
  await fehler(rpc(db, "ruk_api_laden", { p_token: "kein-token" }), 401);
});

test("Speichern: anlegen, ändern, Versionskonflikt ohne Teilwirkung, löschen", async () => {
  const db = await eingerichtet();
  const t = tok("a");
  let r = await rpc(db, "ruk_api_speichern", { p_token: t, p_aenderungen: [
    { id: "serie:abc", inhalt: blob(1), version: 0 }, { id: "einst:start", inhalt: blob(2), version: 0 }] });
  assert.deepEqual(r.versionen, [{ id: "serie:abc", version: 1 }, { id: "einst:start", version: 1 }]);
  r = await rpc(db, "ruk_api_speichern", { p_token: t, p_aenderungen: [{ id: "serie:abc", inhalt: blob(3), version: 1 }] });
  assert.deepEqual(r.versionen, [{ id: "serie:abc", version: 2 }]);
  // veraltete Version beim zweiten Eintrag: auch der erste darf nicht geschrieben werden
  await assert.rejects(rpc(db, "ruk_api_speichern", { p_token: t, p_aenderungen: [
    { id: "einst:start", inhalt: blob(4), version: 1 }, { id: "serie:abc", inhalt: blob(5), version: 1 }] }),
  (e) => e.status === 409 && e.detail === "serie:abc");
  const l = await rpc(db, "ruk_api_laden", { p_token: t });
  assert.deepEqual(l.eintraege.map((e) => [e.id, e.inhalt, e.version, e.von]),
    [["einst:start", blob(2), 1, "K"], ["serie:abc", blob(3), 2, "K"]]);
  // schon vorhanden, aber als neu (0) gemeldet: Konflikt
  await fehler(rpc(db, "ruk_api_speichern", { p_token: t, p_aenderungen: [{ id: "serie:abc", inhalt: blob(6), version: 0 }] }), 409);
  r = await rpc(db, "ruk_api_speichern", { p_token: t, p_aenderungen: [{ id: "serie:abc", inhalt: null, version: 2 }] });
  assert.deepEqual(r.versionen, [{ id: "serie:abc", version: 0 }]);
  await fehler(rpc(db, "ruk_api_speichern", { p_token: t, p_aenderungen: [{ id: "Böse id", inhalt: blob(), version: 0 }] }), 400);
  await fehler(rpc(db, "ruk_api_speichern", { p_token: t, p_aenderungen: [{ id: "serie:x", inhalt: "klartext", version: 0 }] }), 400);
  await fehler(rpc(db, "ruk_api_speichern", { p_token: t, p_aenderungen: {} }), 400);
  await fehler(rpc(db, "ruk_api_speichern", { p_token: tok("c"), p_aenderungen: [] }), 401);
});

test("Einladen, annehmen, neues Kennwort ersetzt das alte erst beim Annehmen", async () => {
  const db = await eingerichtet();
  const k = tok("a");
  await fehler(rpc(db, "ruk_api_einladen", { p_token: k, p_rolle: "K", p_einladung: tok("e"), p_schluessel: blob() }), 403);
  const ein = await rpc(db, "ruk_api_einladen", { p_token: k, p_rolle: "R", p_einladung: tok("e"), p_schluessel: blob("dk-inv") });
  assert.equal(ein.rolle, "R");
  let l = await rpc(db, "ruk_api_laden", { p_token: k });
  assert.ok(l.personen.find((p) => p.rolle === "R").einladung_bis);
  const e = await rpc(db, "ruk_api_einladung", { p_einladung: tok("e") });
  assert.deepEqual([e.rolle, e.schluessel, e.von], ["R", blob("dk-inv"), "K"]);
  await fehler(rpc(db, "ruk_api_einladung", { p_einladung: tok("f") }), 401);
  await fehler(rpc(db, "ruk_api_einladung_annehmen", { p_einladung: tok("e"), p_token: k, p_schluessel: blob() }), 400); // Token von K
  await rpc(db, "ruk_api_einladung_annehmen", { p_einladung: tok("e"), p_token: tok("b"), p_schluessel: blob("dk-R") });
  l = await rpc(db, "ruk_api_laden", { p_token: tok("b") });
  assert.equal(l.rolle, "R");
  assert.equal(l.schluessel, blob("dk-R"));
  await fehler(rpc(db, "ruk_api_einladung", { p_einladung: tok("e") }), 401);   // verbraucht

  // R lädt K neu ein (Kennwort vergessen): altes Kennwort von K gilt bis zum Annehmen
  await rpc(db, "ruk_api_einladen", { p_token: tok("b"), p_rolle: "K", p_einladung: tok("9"), p_schluessel: blob() });
  assert.equal((await rpc(db, "ruk_api_laden", { p_token: k })).rolle, "K");
  await rpc(db, "ruk_api_einladung_annehmen", { p_einladung: tok("9"), p_token: tok("8"), p_schluessel: blob("neu") });
  await fehler(rpc(db, "ruk_api_laden", { p_token: k }), 401);
  assert.equal((await rpc(db, "ruk_api_laden", { p_token: tok("8") })).rolle, "K");

  // abgelaufen und zurückgezogen
  await rpc(db, "ruk_api_einladen", { p_token: tok("8"), p_rolle: "R", p_einladung: tok("7"), p_schluessel: blob() });
  await db.exec("update public.ruk_personen set einladung_bis = now() - interval '1 minute' where rolle = 'R'");
  await fehler(rpc(db, "ruk_api_einladung", { p_einladung: tok("7") }), 410);
  await fehler(rpc(db, "ruk_api_einladung_annehmen", { p_einladung: tok("7"), p_token: tok("6"), p_schluessel: blob() }), 410);
  await rpc(db, "ruk_api_einladung_zurueck", { p_token: tok("8"), p_rolle: "R" });
  await fehler(rpc(db, "ruk_api_einladung", { p_einladung: tok("7") }), 401);
  assert.equal((await rpc(db, "ruk_api_laden", { p_token: tok("b") })).rolle, "R"); // R weiter mit altem Kennwort
});

test("Protokoll wird nur angehängt und kommt neueste zuerst", async () => {
  const db = await eingerichtet();
  await rpc(db, "ruk_api_protokoll", { p_token: tok("a"), p_inhalt: blob("p1") });
  await rpc(db, "ruk_api_protokoll", { p_token: tok("a"), p_inhalt: blob("p2") });
  await fehler(rpc(db, "ruk_api_protokoll", { p_token: tok("a"), p_inhalt: "klartext" }), 400);
  const l = await rpc(db, "ruk_api_laden", { p_token: tok("a") });
  assert.deepEqual(l.protokoll.map((p) => [p.rolle, p.inhalt]), [["K", blob("p2")], ["K", blob("p1")]]);
});

test("Bank-Hub-Code: Format, nie zurückgegeben, Marke beginnt neu", async () => {
  const db = await eingerichtet();
  const code = "bhl_" + "Ab1_-".repeat(9).slice(0, 43);
  await fehler(rpc(db, "ruk_api_bankhub", { p_token: tok("a"), p_hub_code: "bhl_kurz" }), 400);
  await fehler(rpc(db, "ruk_api_bankhub", { p_token: tok("a"), p_konto_endung: "15" }), 400);
  await db.exec("update public.ruk_konfig set marke = 77");
  await rpc(db, "ruk_api_bankhub", { p_token: tok("a"), p_hub_code: code });
  const l = await rpc(db, "ruk_api_laden", { p_token: tok("a") });
  assert.equal(l.konfig.hub_code_gesetzt, true);
  assert.equal(l.konfig.hub_code_von, "K");
  assert.ok(!JSON.stringify(l).includes(code), "Code darf nicht zurückkommen");
  const d = await rpc(db, "ruk_dienst_lesen");
  assert.equal(d.hub_code, code);
  assert.equal(d.marke, 0);
  assert.match(d.cron_geheim, /^[0-9a-f]{64}$/);
  await db.exec("update public.ruk_konfig set marke = 12");
  await rpc(db, "ruk_api_bankhub", { p_token: tok("a"), p_konto_endung: "0015" });   // gleiche Endung: Marke bleibt
  assert.equal((await rpc(db, "ruk_dienst_lesen")).marke, 12);
  await rpc(db, "ruk_api_bankhub", { p_token: tok("a"), p_konto_endung: "4711" });   // andere Endung: von vorn
  assert.equal((await rpc(db, "ruk_dienst_lesen")).konto_endung, "4711");
  assert.equal((await rpc(db, "ruk_dienst_lesen")).marke, 0);
  assert.equal((await rpc(db, "ruk_dienst_lesen")).hub_code, code);  // bleibt
});

test("Dienst: Stapel ohne Dubletten, Marke nur vorwärts, Ende mit und ohne Fehler", async () => {
  const db = await eingerichtet();
  const u = (id, lfd, tag) => ({ id, lfd, tag, daten: "h1.QUJD" });
  assert.deepEqual(await rpc(db, "ruk_dienst_stapel", { p: { umsaetze: [u("a-1", 5, "2026-12-01"), u("b-1", 6, "2026-12-02")], marke: 6 } }), { neu: 2 });
  assert.deepEqual(await rpc(db, "ruk_dienst_stapel", { p: { umsaetze: [u("b-1", 6, "2026-12-02"), u("c-1", 7, "2026-12-03")], marke: 3 } }), { neu: 1 });
  assert.equal((await rpc(db, "ruk_dienst_lesen")).marke, 6);
  await rpc(db, "ruk_dienst_ende", { p: { konten_enc: "h1.S09O", hinweis: "Hinweis" } });
  let l = await rpc(db, "ruk_api_laden", { p_token: tok("a") });
  assert.equal(l.umsaetze.length, 3);
  assert.deepEqual(l.umsaetze.map((x) => x.id), ["a-1", "b-1", "c-1"]);
  assert.equal(l.konfig.konten_enc, "h1.S09O");
  assert.ok(l.konfig.abgeholt_am);
  const vorher = l.konfig.abgeholt_am;
  await rpc(db, "ruk_dienst_ende", { p: { fehler: "Bank-Hub 500" } });
  l = await rpc(db, "ruk_api_laden", { p_token: tok("a") });
  assert.equal(l.konfig.abhol_fehler, "Bank-Hub 500");
  assert.equal(l.konfig.konten_enc, "h1.S09O");
  assert.equal(l.konfig.abgeholt_am, vorher);
  assert.equal(l.konfig.abhol_hinweis, "Hinweis");
  assert.equal(await rpc(db, "ruk_dienst_rolle", { p_token: tok("a") }), "K");
  assert.equal(await rpc(db, "ruk_dienst_rolle", { p_token: tok("0") }), null);
});

test("Rechte: anon kommt nur über ruk_api_* an die Daten", async () => {
  const db = await eingerichtet();
  await db.exec("set role anon");
  try {
    assert.deepEqual((await db.query("select public.ruk_api_status() as r")).rows[0].r, { eingerichtet: true });
    for (const q of ["select * from public.ruk_konfig", "select * from public.ruk_personen", "select * from public.ruk_eintraege",
      "select * from public.ruk_umsaetze", "select * from public.ruk_protokoll", "select public.ruk_dienst_lesen()",
      "select public.ruk_dienst_stapel('{}'::jsonb)", "select public.ruk_dienst_ende('{}'::jsonb)",
      "select public.ruk_dienst_rolle('x')", "select public.ruk_pruefe('x')"]) {
      await assert.rejects(db.query(q), /permission denied/i, q);
    }
    const l = (await db.query("select public.ruk_api_laden($1) as r", [tok("a")])).rows[0].r;
    assert.equal(l.rolle, "K");
  } finally { await db.exec("reset role"); }
});

test("Schema ist mehrfach ausführbar und behält die Daten", async () => {
  const db = await eingerichtet();
  await rpc(db, "ruk_api_speichern", { p_token: tok("a"), p_aenderungen: [{ id: "serie:x", inhalt: blob(), version: 0 }] });
  const { readFileSync } = await import("node:fs");
  const { SCHEMA } = await import("./_pg.mjs");
  await db.exec(readFileSync(SCHEMA, "utf8"));
  const l = await rpc(db, "ruk_api_laden", { p_token: tok("a") });
  assert.equal(l.eintraege.length, 1);
  assert.equal(l.konfig.oeffentlich, OEFF);
});
