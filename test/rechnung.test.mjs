// Rechenkern: Ausgleich und Kasse über die Jahre, Plan gegen Ist, Regeln. Zahlen frei erfunden (keine Firmendaten im Repo).
import { test } from "node:test";
import assert from "node:assert/strict";
import { rechne, vorkommen, planKandidaten, regelPasst, zuordnungAusRegel, regelnAnwenden, monatPlus, rhythmusText, euro } from "../public/lib/rechnung.js";

const START = { startdatum: "2030-01-01", bankAb: "2030-06-01", bisJahr: 2032, kasse: [{ bez: "Konto", betrag: 10000 }, { bez: "Abzug", betrag: -1000 }], guthaben: { R: 0, K: 0 } };
const serie = (id, ziel, betrag, von, bis, extra = {}) => ({ id, bez: id, ziel, betrag, von, bis, tag: 1, ...extra });
const posten = (id, ziel, betrag, datum, extra = {}) => ({ id, bez: id, ziel, betrag, datum, status: "geplant", ...extra });
const u = (id, tag, betrag, name = "Gegen", zweck = "") => ({ id, buchungstag: tag, betrag: betrag.toFixed(2), gegenpartei: { name, iban: null }, verwendungszweck: zweck });
const j = (r, y) => r.jahre.find((x) => x.jahr === y);
const e = (c) => euro(c);

test("Hilfen: Monate, Vorkommen, Rhythmus", () => {
  assert.equal(monatPlus("2030-12", 1), "2031-01");
  assert.equal(monatPlus("2030-01", -1), "2029-12");
  const v = vorkommen(serie("g", "K", 100, "2030-11", "2031-02", { tag: 28, ausnahmen: { "2031-01": "entfaellt" } }), "2035-12");
  assert.deepEqual(v.map((x) => [x.monat, x.datum, x.status]), [
    ["2030-11", "2030-11-28", "geplant"], ["2030-12", "2030-12-28", "geplant"], ["2031-01", "2031-01-28", "entfaellt"], ["2031-02", "2031-02-28", "geplant"]]);
  assert.equal(vorkommen(serie("o", "K", 1, "2032-11", null), "2032-12").length, 2);  // offen: bis Planende
  assert.equal(rhythmusText({ von: "2030-05", bis: null }), "monatlich · 05/2030–offen");
  assert.equal(rhythmusText({ datum: "2031" }), "einmalig · 2031");
  assert.equal(rhythmusText({ datum: "2031-03-04" }), "einmalig · 04.03.2031");
});

test("Nur Plan: Kasse, Ausgleich mit Übertrag und Verteilung wie in der Excel-Logik", () => {
  const d = {
    start: START, heute: "2030-01-15",
    serien: [serie("gehalt", "K", 1000, "2030-01", "2032-12")],                      // 12.000 je Jahr
    posten: [posten("prov30", "einnahme", 50000, "2030"), posten("prov31", "einnahme", 40000, "2031"),
      posten("uhr", "R", 30000, "2030-03-01"), posten("kauf", "R", 20000, "2031"), posten("stb", "firma", 2000, "2031")],
  };
  const r = rechne(d);
  assert.deepEqual(r.jahre.map((x) => x.jahr), [2030, 2031, 2032]);
  const a = j(r, 2030), b = j(r, 2031), c = j(r, 2032);
  assert.deepEqual([e(a.kasseAnfang), e(a.einnahmen), e(a.entR), e(a.entK), e(a.kasseEnde), e(a.dEnde)], [9000, 50000, 30000, 12000, 17000, 18000]);
  // Verteilung 2030: Budget 50.000, Rückstand vorher 0 -> je 25.000
  assert.deepEqual([e(a.budget), e(a.sollR), e(a.sollK), e(a.freiR), e(a.freiK)], [50000, 25000, 25000, -5000, 13000]);
  assert.deepEqual([e(b.kosten), e(b.kasseEnde), e(b.dEnde)], [2000, 23000, 26000]);
  // 2031: Budget 38.000, K liegt 18.000 zurück -> K 28.000, R 10.000
  assert.deepEqual([e(b.budget), e(b.sollK), e(b.sollR), e(b.freiK), e(b.freiR)], [38000, 28000, 10000, 16000, -10000]);
  // 2032: keine Einnahmen; K entnimmt weiter, Rückstand sinkt; Kasse 11.000 < Rückstand 14.000 -> Warnung
  assert.deepEqual([e(c.kasseEnde), e(c.dEnde), e(c.sollR), e(c.sollK)], [11000, 14000, 0, 0]);
  assert.deepEqual(c.warnungen.map((w) => [w.art, e(w.betrag)]), [["ausgleich", 3000]]);
  assert.deepEqual(a.warnungen, []);
});

test("Verteilung: Rückstand größer als das Budget geht ganz an den, der zurückliegt", () => {
  const d = { start: { ...START, guthaben: { R: 0, K: 30000 } }, heute: "2030-01-15", serien: [], posten: [posten("p", "einnahme", 10000, "2030")] };
  const a = j(rechne(d), 2030);
  assert.equal(e(a.dAnfang), 30000);                 // Startguthaben K
  assert.deepEqual([e(a.sollK), e(a.sollR)], [10000, 0]);
  const d2 = { start: { ...START, guthaben: { R: 5000, K: 0 } }, heute: "2030-01-15", serien: [], posten: [posten("p", "einnahme", 1000, "2030")] };
  const b = j(rechne(d2), 2030);
  assert.deepEqual([e(b.dAnfang), e(b.sollR), e(b.sollK)], [-5000, 1000, 0]);
});

test("Stichtag: Plan davor gilt als geschehen; „nur Jahr“ erledigt = Jahresanfang, geplant = Jahresende", () => {
  const d = {
    start: START, heute: "2030-06-10",
    serien: [serie("rate", "K", 300, "2030-04", "2030-08")],
    posten: [posten("alt", "R", 5000, "2030", { status: "erledigt" }), posten("neu", "R", 7000, "2030")],
    umsaetze: [], zuordnungen: {},
  };
  const r = rechne(d);
  const arten = r.eintraege.map((x) => `${x.ref}:${x.art}`);
  assert.deepEqual(arten, ["p:alt:historisch", "s:rate:2030-04:historisch", "s:rate:2030-05:historisch",
    "s:rate:2030-06:plan", "s:rate:2030-07:plan", "s:rate:2030-08:plan", "p:neu:plan"]);
  assert.equal(r.eintraege.find((x) => x.ref === "p:neu").datum, "2030-12-31");
  assert.equal(r.eintraege.find((x) => x.ref === "p:alt").datum, "2030-01-01");
  // Stand heute zählt nur Gebuchtes und Geschehenes
  assert.deepEqual([e(r.heute.entR), e(r.heute.entK), e(r.heute.kasse), e(r.heute.d)], [5000, 600, 3400, 4400]);
});

test("Ist ab Stichtag: verknüpfte Buchung ersetzt den Plan, Rest zählt bis zum Folgemonat, Überfälliges ist offen", () => {
  const S = [serie("gehalt", "K", 3000, "2030-06", "2030-12", { tag: 28 })];
  const umsaetze = [u("b1", "2030-06-28", -2000, "K Gehalt"), u("b2", "2030-07-10", -700, "Finanzamt"), u("b3", "2030-07-28", -2000, "K Gehalt")];
  const zuordnungen = {
    b1: { teile: [{ ziel: "K", betrag: -2000 }], plan: ["s:gehalt:2030-06"] },
    b2: { teile: [{ ziel: "K", betrag: -700 }], plan: ["s:gehalt:2030-06"] },
    b3: { teile: [{ ziel: "K", betrag: -2000 }], plan: ["s:gehalt:2030-07"] },
  };
  // 15.07.: Juni hat 2.700 gebucht (Rest 300 zählt noch, Vormonat), Juli 2.000 gebucht (Rest 1.000)
  let r = rechne({ start: START, heute: "2030-07-30", serien: S, posten: [], umsaetze, zuordnungen });
  const zeilen = (rr, m) => rr.eintraege.filter((x) => x.datum.startsWith(m)).map((x) => `${x.art}:${e(x.wert)}`).sort();
  assert.deepEqual(zeilen(r, "2030-06"), ["bank:2000", "rest:300"]);
  assert.deepEqual(zeilen(r, "2030-07"), ["bank:2000", "bank:700", "rest:1000"]);
  assert.deepEqual(zeilen(r, "2030-08"), ["plan:3000"]);
  // im August ist der Juni-Rest überfällig und entfällt; der Juli-Rest zählt noch (Vormonat)
  r = rechne({ start: START, heute: "2030-08-20", serien: S, posten: [], umsaetze, zuordnungen });
  assert.deepEqual(zeilen(r, "2030-06"), ["bank:2000"]);
  assert.deepEqual(zeilen(r, "2030-07"), ["bank:2000", "bank:700", "rest:1000"]);
  // im September ist auch der Juli-Rest weg
  r = rechne({ start: START, heute: "2030-09-02", serien: S, posten: [], umsaetze, zuordnungen });
  assert.deepEqual(zeilen(r, "2030-07"), ["bank:2000", "bank:700"]);
  // August ohne Buchung: im September noch Plan (Vormonat), im Oktober offen und nicht mehr gezählt
  assert.deepEqual(zeilen(r, "2030-08"), ["plan:3000"]);
  r = rechne({ start: START, heute: "2030-10-01", serien: S, posten: [], umsaetze, zuordnungen });
  assert.deepEqual(zeilen(r, "2030-08"), []);
  assert.deepEqual(r.offen.map((o) => o.ref), ["s:gehalt:2030-08"]);
});

test("erledigt ohne Buchung zählt als Ist, entfällt zählt nicht", () => {
  const S = [serie("rate", "K", 100, "2030-06", "2030-09", { ausnahmen: { "2030-07": "erledigt", "2030-08": "entfaellt" } })];
  const r = rechne({ start: START, heute: "2030-12-01", serien: S, posten: [posten("x", "R", 50, "2030-06-15", { status: "erledigt" })] });
  assert.deepEqual(r.eintraege.map((x) => `${x.ref}:${x.art}`), ["p:x:manuell", "s:rate:2030-07:manuell"]);
  assert.deepEqual(r.entfallen.map((x) => x.ref), ["s:rate:2030-08"]);
  assert.deepEqual(r.offen.map((x) => x.ref), ["s:rate:2030-06", "s:rate:2030-09"]);
});

test("Bankbuchungen: Eingang, Archiv, neutral, Aufteilung, Rückzahlung, Abgleich", () => {
  const umsaetze = [
    u("alt", "2030-05-30", -99), u("prov", "2030-06-03", 20000, "Kunde"), u("mix", "2030-06-05", -1000, "Händler"),
    u("rueck", "2030-06-06", 300, "R privat"), u("dopp", "2030-06-07", -400, "Finanzamt"), u("neu", "2030-06-08", -50, "Bank")];
  const zuordnungen = {
    prov: { teile: [{ ziel: "einnahme", betrag: 20000 }] },
    mix: { teile: [{ ziel: "R", betrag: -600 }, { ziel: "firma", betrag: -400 }] },
    rueck: { teile: [{ ziel: "R", betrag: 300 }] },
    dopp: { teile: [{ ziel: "neutral", betrag: -400 }] },
    alt: { teile: [{ ziel: "R", betrag: -99 }] },   // vor dem Stichtag: zählt nicht
  };
  const r = rechne({ start: START, heute: "2030-06-10", serien: [], posten: [], umsaetze, zuordnungen, saldo: { betrag: "27000.00", stichtag: "2030-06-09" } });
  assert.deepEqual(r.eingang.map((x) => x.id), ["neu"]);
  assert.deepEqual(r.archiv.map((x) => x.id), ["alt"]);
  assert.deepEqual(r.neutral.map((x) => x.id), ["dopp"]);
  const a = j(r, 2030);
  assert.deepEqual([e(a.einnahmen), e(a.kosten), e(a.entR), e(a.entK)], [20000, 400, 300, 0]);
  assert.equal(e(r.heute.kasse), 9000 + 20000 - 400 - 300);
  // Abgleich: Konto vor dem Stichtag = 27.000 - (20.000 - 1.000 + 300 - 400 - 50) = 8.150; Startwerte sagen 9.000
  assert.deepEqual([e(r.abgleich.kontoVorAb), e(r.abgleich.kasseVorAb), e(r.abgleich.startDifferenz)], [8150, 9000, -850]);
  assert.deepEqual([e(r.abgleich.offeneBuchungen), e(r.abgleich.neutraleBuchungen)], [-50, -400]);
  assert.equal(e(r.abgleich.differenz), 27000 - 28300);
  assert.equal(r.abgleich.lueckenhaft, false);
  assert.equal(r.abgleich.differenz, r.abgleich.startDifferenz + r.abgleich.offeneBuchungen + r.abgleich.neutraleBuchungen - r.abgleich.manuellAb);
});

test("Regeln: Treffer, Richtung, Verknüpfung mit dem ältesten offenen Monat, keine Doppelverknüpfung", () => {
  const regel = { id: "r1", feld: "gegenpartei", text: "leasing", richtung: "ausgang", ziel: "K", bez: "Rate", mindertGewinn: null, serie: "rate" };
  const d = { start: START, serien: [serie("rate", "K", 289.50, "2030-06", "2030-12")], posten: [], zuordnungen: {} };
  assert.equal(regelPasst(regel, u("x", "2030-06-01", -289.50, "MUSTER LEASING GMBH")), true);
  assert.equal(regelPasst(regel, u("x", "2030-06-01", 289.50, "Muster Leasing")), false);       // Eingang
  assert.equal(regelPasst({ ...regel, feld: "zweck" }, u("x", "2030-06-01", -1, "Muster Leasing", "Vertrag")), false);
  assert.equal(regelPasst({ ...regel, aktiv: false }, u("x", "2030-06-01", -1, "Muster Leasing")), false);
  // Juni-Rate wird erst am 2. Juli abgebucht: verknüpft mit Juni (ältester offener Monat)
  const z = zuordnungAusRegel(d, regel, u("j1", "2030-07-02", -289.50, "Muster Leasing"));
  assert.deepEqual(z, { teile: [{ ziel: "K", betrag: -289.50, bez: "Rate", mindertGewinn: null }], plan: ["s:rate:2030-06"], auto: true, regel: "r1" });
  const neu = regelnAnwenden(d, [regel], [u("j1", "2030-07-02", -289.50, "Muster Leasing"), u("j2", "2030-07-30", -289.50, "Muster Leasing"), u("n", "2030-07-03", -5, "Bäcker")]);
  assert.deepEqual(Object.keys(neu), ["j1", "j2"]);
  assert.deepEqual([neu.j1.plan, neu.j2.plan], [["s:rate:2030-06"], ["s:rate:2030-07"]]);
  const k = planKandidaten({ ...d, zuordnungen: neu }, u("j3", "2030-08-01", -289.50), "K");
  assert.deepEqual(k.filter((x) => !x.belegt).map((x) => x.ref), ["s:rate:2030-08", "s:rate:2030-09"]);
});

test("Verknüpfen mit „erledigt“: Buchung ersetzt den Planbetrag, Vorschlag nach nächstem Betrag", async () => {
  const { planVorschlag } = await import("../public/lib/rechnung.js");
  const start = { ...START, bankAb: "2030-01-01" };
  const pl = [posten("uhr", "R", 20000, "2030", { status: "erledigt" }), posten("stuhl", "R", 7000, "2030", { status: "erledigt" }),
    posten("lampe", "R", 9000, "2030", { status: "entfaellt" })];
  const kauf = u("k1", "2030-03-10", -19950, "Juwelier");
  const kand = planKandidaten({ start, serien: [], posten: pl, zuordnungen: {} }, kauf, "R");
  assert.deepEqual(kand.map((k) => k.ref).sort(), ["p:stuhl", "p:uhr"]);       // entfällt nicht, erledigt schon
  assert.equal(planVorschlag(kand, -1995000, "R"), "p:uhr");
  assert.equal(planVorschlag(kand, -700000, "R"), "p:stuhl");
  assert.equal(planVorschlag(kand, -100, "R"), "");                           // nichts in der Nähe
  assert.equal(planVorschlag([{ ref: "p:prov", betrag: 1, belegt: false }], 999999, "einnahme"), "p:prov");
  // ohne Verknüpfung zählt „erledigt“ zusätzlich zur Buchung (doppelt) – mit Verknüpfung nur die Buchung
  const ohne = rechne({ start, heute: "2030-04-01", serien: [], posten: pl, umsaetze: [kauf], zuordnungen: { k1: { teile: [{ ziel: "R", betrag: -19950 }] } } });
  assert.equal(e(j(ohne, 2030).entR), 19950 + 20000 + 7000);
  const mit = rechne({ start, heute: "2030-04-01", serien: [], posten: pl, umsaetze: [kauf], zuordnungen: { k1: { teile: [{ ziel: "R", betrag: -19950 }], plan: ["p:uhr"] } } });
  assert.equal(e(j(mit, 2030).entR), 19950 + 7000);
  assert.deepEqual(mit.eintraege.filter((x) => x.ziel === "R").map((x) => x.art).sort(), ["bank", "manuell"]);
});
