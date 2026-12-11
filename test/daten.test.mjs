// Eingaben prüfen, Import, Anzeige.
import { test } from "node:test";
import assert from "node:assert/strict";
import { betragAus, pruefeStart, pruefeSerie, pruefePosten, pruefeRegel, pruefeZuordnung, importLesen, eur, datumText, monatName, standardStart } from "../public/lib/daten.js";

test("Beträge: deutsche und technische Schreibweise", () => {
  assert.equal(betragAus("1.234,56"), 1234.56);
  assert.equal(betragAus("-306,00"), -306);
  assert.equal(betragAus("289.50"), 289.5);
  assert.equal(betragAus("1.234"), 1234);
  assert.equal(betragAus("12500"), 12500);
  assert.equal(betragAus(98.4), 98.4);
  assert.ok(Number.isNaN(betragAus("")));
  assert.ok(Number.isNaN(betragAus("abc")));
  assert.equal(eur(-123456), "−1.234,56 €");
  assert.equal(eur(3206462, false), "32.065 €");
  assert.equal(datumText("2026-12-01"), "01.12.2026");
  assert.equal(datumText("2027"), "2027");
  assert.equal(monatName("2026-05"), "Mai 2026");
});

test("Startwerte", () => {
  assert.deepEqual(pruefeStart({ startdatum: "2026-01-01", bankAb: "2025-12-01", bisJahr: 2030 }).fehler, ["„Bankdaten ab“ liegt vor dem Startdatum"]);
  const s = pruefeStart({ startdatum: "2026-01-01", bankAb: "2026-12-01", bisJahr: "2030", kasse: [{ bez: " Konto ", betrag: "1.000,50" }], guthaben: { R: "0", K: 250 } });
  assert.deepEqual(s.wert, { startdatum: "2026-01-01", bankAb: "2026-12-01", bisJahr: 2030, kasse: [{ bez: "Konto", betrag: 1000.5 }], guthaben: { R: 0, K: 250 } });
  const d = standardStart("2026-12-11");
  assert.equal(d.bankAb, "2026-12-01");
  assert.ok(!pruefeStart(d).fehler);
});

test("Serien, Posten, Regeln", () => {
  assert.ok(pruefeSerie({ bez: "x", ziel: "K", betrag: 1, von: "2026-05", bis: "2026-04" }).fehler.includes("Ende liegt vor dem Beginn"));
  assert.ok(pruefeSerie({ bez: "x", ziel: "K", betrag: 1, von: "2026-05", tag: 31 }).fehler.length);
  const s = pruefeSerie({ bez: "Gehalt", ziel: "K", betrag: "3.000", von: "2026-05", bis: "", tag: 28, ausnahmen: { "2026-07": "entfaellt", "x": "y" } });
  assert.deepEqual(s.wert.ausnahmen, { "2026-07": "entfaellt" });
  assert.equal(s.wert.bis, null);
  assert.ok(pruefePosten({ bez: "x", ziel: "X", betrag: 1, datum: "2026" }).fehler.includes("Zuordnung fehlt"));
  assert.equal(pruefePosten({ bez: "x", ziel: "R", betrag: 1, datum: "2026" }).wert.status, "geplant");
  assert.ok(pruefePosten({ bez: "x", ziel: "R", betrag: 0, datum: "2026-13-01" }).fehler.length === 2);
  assert.equal(pruefeRegel({ text: "Leasing", ziel: "neutral" }).wert.feld, "beides");
});

test("Zuordnung: Teile ergeben den Bankbetrag", () => {
  const u = { betrag: "-1000.00" };
  assert.ok(!pruefeZuordnung({ teile: [{ ziel: "R", betrag: -600 }, { ziel: "firma", betrag: "-400,00" }] }, u).fehler);
  assert.match(pruefeZuordnung({ teile: [{ ziel: "R", betrag: -600 }] }, u).fehler.join(), /ergeben -6/);
  assert.match(pruefeZuordnung({ teile: [{ ziel: "R", betrag: 1000 }] }, u).fehler.join(), /Vorzeichen/);
  const z = pruefeZuordnung({ teile: [{ ziel: "K", betrag: -1000 }], plan: ["s:abc:2026-12", "böse", "p:xyz"] }, u);
  assert.deepEqual(z.wert.plan, ["s:abc:2026-12", "p:xyz"]);
});

test("Import: Format, Prüfung, neue Kennungen", () => {
  assert.ok(importLesen({ format: "anders" }).fehler);
  const imp = importLesen({ format: "ruk-import/1", start: { startdatum: "2030-01-01", bankAb: "2030-06-01", bisJahr: 2032, kasse: [{ bez: "a", betrag: 5 }] },
    serien: [{ bez: "s", ziel: "K", betrag: 1, von: "2030-01" }], posten: [{ bez: "p", ziel: "einnahme", betrag: 9, datum: "2031" }], regeln: [] });
  assert.equal(imp.serien.length, 1);
  assert.match(imp.serien[0].id, /^[a-z0-9]{6,}$/);
  assert.notEqual(imp.serien[0].id, imp.posten[0].id);
  const kaputt = importLesen({ format: "ruk-import/1", posten: [{ bez: "", ziel: "R", betrag: 1, datum: "2030" }] });
  assert.deepEqual(kaputt.fehler, ["Posten 1: Bezeichnung fehlt"]);
});
